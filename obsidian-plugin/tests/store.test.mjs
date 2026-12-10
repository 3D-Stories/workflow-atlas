// DiagramStore: reads the diagram file, re-reads it on vault events and on an mtime poll,
// keeps the last good map on a bad read, and never writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DiagramStore } from '../src/store.js';

const PATH = 'Attachments/wa/workflows.json';
const ANSWERS = 'Attachments/wa/reviews/_workflows.json';
const good = (title = 'One') => JSON.stringify({ sheets: [{ id: 's1', title, schema: 2, board: { nodes: [], edges: [] } }] });
const settle = () => new Promise((r) => setImmediate(r));

function rig(files = { [PATH]: good() }) {
  const reads = [];
  const mtimes = {};
  const adapter = {
    files,
    async exists(p) { return p in files; },
    async read(p) { reads.push(p); if (!(p in files)) throw new Error('ENOENT'); return files[p]; },
    async stat(p) { return p in files ? { mtime: mtimes[p] || 1, size: files[p].length } : null; },
  };
  const handlers = new Map(); let nextRef = 0;
  const vaultEvents = {
    on(name, cb) { const ref = { id: ++nextRef, name }; handlers.set(ref, cb); return ref; },
    offref(ref) { handlers.delete(ref); },
    emit(name, ...args) { for (const [ref, cb] of handlers) if (ref.name === name) cb(...args); },
  };
  let now = 0; const timers = new Map(); let nextT = 0;
  const setTimer = (fn, ms) => { const id = ++nextT; timers.set(id, { fn, at: now + ms }); return id; };
  const clearTimer = (id) => { timers.delete(id); };
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn(); await settle(); await settle();
    }
    now = end; await settle();
  }
  const store = new DiagramStore({ adapter, vaultEvents, diagramPath: PATH, setTimer, clearTimer });
  const diagramReads = () => reads.filter((p) => p === PATH).length;
  return { store, adapter, vaultEvents, handlers, timers, advance, diagramReads, mtimes };
}

test('start reads the file once', async () => {
  const r = rig();
  await r.store.start();
  assert.equal(r.diagramReads(), 1);
  assert.equal(r.store.state.sheets[0].title, 'One');
  assert.equal(r.store.state.error, null);
  assert.equal(r.store.state.path, PATH);
});

for (const ev of ['modify', 'create', 'rename']) {
  test(`a ${ev} on the diagram path re-reads once after the debounce`, async () => {
    const r = rig();
    await r.store.start();
    r.adapter.files[PATH] = good('Two');
    r.vaultEvents.emit(ev, { path: PATH }, ev === 'rename' ? `${PATH}.tmp-abc` : undefined);
    r.vaultEvents.emit(ev, { path: PATH }, ev === 'rename' ? `${PATH}.tmp-abc` : undefined);
    await r.advance(100);
    assert.equal(r.diagramReads(), 1, 'not before the debounce');
    await r.advance(200);
    assert.equal(r.diagramReads(), 2);
    assert.equal(r.store.state.sheets[0].title, 'Two');
  });
}

test('the server temp files and other notes are ignored', async () => {
  const r = rig();
  await r.store.start();
  r.vaultEvents.emit('create', { path: `${PATH}.tmp-1234` });
  r.vaultEvents.emit('modify', { path: `${PATH}.tmp-1234` });
  r.vaultEvents.emit('modify', { path: 'Notes/Other.md' });
  await r.advance(1000);
  assert.equal(r.diagramReads(), 1);
});

test('bad JSON keeps the last good sheets and names the path and error', async () => {
  const r = rig();
  const seen = [];
  r.store.subscribe((s) => seen.push(s));
  await r.store.start();
  r.adapter.files[PATH] = '{"sheets": [';
  r.vaultEvents.emit('modify', { path: PATH });
  await r.advance(300);
  assert.equal(r.store.state.sheets[0].title, 'One');
  assert.match(r.store.state.error, new RegExp(PATH.replace(/[./]/g, '\\$&')));
  assert.match(r.store.state.error, /JSON|Unexpected|position/);
  assert.ok(seen.length >= 2, 'subscribers hear about the error');
});

test('duplicate sheet ids keep the last good sheets and name the path and id', async () => {
  const r = rig();
  await r.store.start();
  const lastGood = r.store.state.sheets;
  const [sheet] = JSON.parse(good()).sheets;
  r.adapter.files[PATH] = JSON.stringify({ sheets: [{ ...sheet, title: 'Wrong map' }, { ...sheet, title: 'Intended map' }] });
  r.vaultEvents.emit('modify', { path: PATH });
  await r.advance(300);

  assert.equal(r.store.state.sheets, lastGood);
  assert.equal(r.store.state.error, `${PATH}: duplicate sheet id: s1 — sheet ids must be unique`);

  r.adapter.files[PATH] = good('Recovered');
  await r.store.refresh();
  assert.equal(r.store.state.error, null);
  assert.equal(r.store.state.sheets[0].title, 'Recovered');
});

test('a missing file names the path and leaves no sheets', async () => {
  const r = rig({});
  await r.store.start();
  assert.deepEqual(r.store.state.sheets, []);
  assert.match(r.store.state.error, /not found/);
  assert.ok(r.store.state.error.includes(PATH));
});

test('the poll re-reads only when the mtime changes, and only with a subscriber', async () => {
  const r = rig();
  await r.store.start();
  await r.advance(10000);
  assert.equal(r.diagramReads(), 1, 'no subscriber, no poll');
  const off = r.store.subscribe(() => {});
  await r.advance(3000);
  assert.equal(r.diagramReads(), 1, 'unchanged mtime');
  r.mtimes[PATH] = 2; r.adapter.files[PATH] = good('Polled');
  await r.advance(3000);
  assert.equal(r.diagramReads(), 2);
  assert.equal(r.store.state.sheets[0].title, 'Polled');
  await r.advance(3000);
  assert.equal(r.diagramReads(), 2);
  off();
  r.mtimes[PATH] = 3;
  await r.advance(9000);
  assert.equal(r.diagramReads(), 2, 'the poll stops with the last subscriber');
});

test('stop removes every event ref and timer', async () => {
  const r = rig();
  r.store.subscribe(() => {});
  await r.store.start();
  r.vaultEvents.emit('modify', { path: PATH });
  assert.ok(r.handlers.size > 0 && r.timers.size > 0);
  r.store.stop();
  assert.equal(r.handlers.size, 0);
  assert.equal(r.timers.size, 0);
});

test('the answers file is read when present, and its absence is no error', async () => {
  const r = rig({ [PATH]: good(), [ANSWERS]: '{"decisions":{"s1":{"Q?":{"answer":"y"}}}}' });
  await r.store.start();
  assert.ok(r.store.state.answers.includes('decisions'));
  const r2 = rig();
  await r2.store.start();
  assert.equal(r2.store.state.answers, null);
  assert.equal(r2.store.state.error, null);
  r.adapter.files[ANSWERS] = '{"decisions":{}}';
  r.vaultEvents.emit('modify', { path: ANSWERS });
  await r.advance(300);
  assert.equal(r.store.state.answers, '{"decisions":{}}');
});

test('the store has no write path', async () => {
  const r = rig();
  for (const k of ['write', 'append', 'remove', 'rename', 'process', 'modify']) r.adapter[k] = () => { throw new Error(`wrote with ${k}`); };
  await r.store.start();
  r.vaultEvents.emit('modify', { path: PATH });
  await r.advance(300);
  assert.equal(r.store.state.error, null);
});

test('refresh reads again at once', async () => {
  const r = rig({});
  await r.store.start();
  assert.match(r.store.state.error, /not found/);
  r.adapter.files[PATH] = good('Back');
  await r.store.refresh();
  assert.equal(r.store.state.error, null);
  assert.equal(r.store.state.sheets[0].title, 'Back');
});

// Review I9: valid JSON with a broken board must not replace the last good sheets.
test('a file with a broken board keeps the last good sheets and says why', async () => {
  const r = rig();
  await r.store.start();
  for (const bad of [
    { sheets: [{ schema: 2, id: 's1', board: { nodes: {} } }] },
    { sheets: [{ schema: 2, id: 's1', board: { nodes: [], edges: {} } }] },
    { sheets: [{ schema: 2, id: 's1', board: { nodes: [{ id: 'n', board: { nodes: 'x', edges: [] } }], edges: [] } }] },
    { sheets: [{ schema: 2, id: 's1', board: { nodes: [null], edges: [] } }] },
    { sheets: [{ schema: 2, board: { nodes: [], edges: [] } }] },
    { sheets: [null] },
    { sheets: [{ schema: 2, id: 's1', board: { nodes: [{ id: { toString: null }, title: 'Broken', x: 0, y: 0 }], edges: [] } }] },
    { sheets: [{ schema: 2, id: 's1', board: { nodes: [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }], edges: [] } }] },
  ]) {
    r.adapter.files[PATH] = JSON.stringify(bad);
    await r.store.refresh();
    assert.equal(r.store.state.sheets[0].title, 'One', JSON.stringify(bad));
    assert.ok(r.store.state.error && r.store.state.error.includes(PATH), JSON.stringify(bad));
  }
});

test('a non-object board is rejected before migration can replace it', async () => {
  const r = rig();
  await r.store.start();
  const lastGood = r.store.state.sheets;

  r.adapter.files[PATH] = '{"sheets":[{"schema":2,"id":"s1","title":"Bad board","board":false}]}';
  await r.store.refresh();

  assert.equal(r.store.state.sheets, lastGood);
  assert.ok(r.store.state.error.includes(PATH));
  assert.match(r.store.state.error, /must be \{ nodes: \[\], edges: \[\] \}/);
});

test('invalid legacy stations keep the last good sheets and name the path and error', async () => {
  const r = rig({ [PATH]: JSON.stringify({ sheets: [{ id: 's1', stations: [{ title: 'Last good station' }] }] }) });
  await r.store.start();
  const lastGood = r.store.state.sheets;
  assert.equal(r.store.state.error, null);

  for (const [stations, error] of [
    [{ title: 'Work' }, 'sheet.stations must be an array'],
    [[{}], 'stations[0].title is required (a string)'],
  ]) {
    r.adapter.files[PATH] = JSON.stringify({ sheets: [{ id: 's1', stations }] });
    r.vaultEvents.emit('modify', { path: PATH });
    await r.advance(300);
    assert.equal(r.store.state.sheets, lastGood);
    assert.equal(r.store.state.error, `${PATH}: ${error}`);
  }
});

test('a legacy station can loop back to itself', async () => {
  const legacy = { id: 'retry', stations: [{ title: 'Retry', loop: { to: 0 } }] };
  const r = rig({ [PATH]: JSON.stringify({ sheets: [legacy] }) });
  await r.store.start();

  assert.equal(r.store.state.error, null);
  const [sheet] = r.store.state.sheets;
  assert.equal(sheet.board.nodes[0].title, 'Retry');
  assert.deepEqual(sheet.board.edges, [{ id: 'lp1', from: 'n1', to: 'n1', kind: 'loop', label: 'loop' }]);

  r.adapter.files[PATH] = JSON.stringify({ sheets: [sheet] });
  await r.store.refresh();
  assert.match(r.store.state.error, /self-edge not allowed/);
});

test('a legacy station loads with an algorithm name containing a space', async () => {
  const legacy = { id: 's1', stations: [{ title: 'Investigate', algorithm: 'Quick Sort' }] };
  const r = rig({ [PATH]: JSON.stringify({ sheets: [legacy] }) });
  await r.store.start();

  assert.equal(r.store.state.error, null);
  const [node] = r.store.state.sheets[0].board.nodes;
  assert.equal(node.title, 'Investigate');
  assert.equal(node.algorithm, 'Quick Sort');
});

// Review I10: a read that fails once is tried again at the next poll, even if the file did not change.
test('a failed read is retried at the next poll', async () => {
  const r = rig();
  await r.store.start();
  r.store.subscribe(() => {});
  r.mtimes[PATH] = 2; r.adapter.files[PATH] = good('Two');
  const read = r.adapter.read; let fail = true;
  r.adapter.read = async (p) => { if (p === PATH && fail) { fail = false; throw new Error('EBUSY'); } return read(p); };
  await r.advance(3000);
  assert.match(r.store.state.error, /EBUSY/);
  await r.advance(3000);
  assert.equal(r.store.state.error, null);
  assert.equal(r.store.state.sheets[0].title, 'Two');
});

// Review I11: an empty but good file is a finished read, not "not read yet".
test('the state says whether the file has been read', async () => {
  const r = rig({ [PATH]: JSON.stringify({ sheets: [] }) });
  assert.equal(r.store.state.loaded, false);
  await r.store.start();
  assert.equal(r.store.state.loaded, true);
  assert.deepEqual(r.store.state.sheets, []);
  assert.equal(r.store.state.error, null);
});

// The retry above must not redraw every open map each poll while the file stays broken.
test('a file that stays broken is reported once, not at every poll', async () => {
  for (const broken of [(r) => { r.adapter.files[PATH] = '{oops'; }, (r) => { delete r.adapter.files[PATH]; }]) {
    const r = rig();
    await r.store.start();
    let calls = 0;
    r.store.subscribe(() => { calls++; });
    r.mtimes[PATH] = 2; broken(r);
    await r.advance(3000);
    assert.equal(calls, 1);
    await r.advance(9000);
    assert.equal(calls, 1, 'the same failure is not sent again');
    r.adapter.files[PATH] = good('Fixed'); r.mtimes[PATH] = 3;
    await r.advance(3000);
    assert.equal(calls, 2);
    assert.equal(r.store.state.sheets[0].title, 'Fixed');
  }
});

// A transient failure reading the answers file keeps the answers already read.
test('a failed read of the answers file keeps the previous answers', async () => {
  const r = rig({ [PATH]: good(), [ANSWERS]: '{"decisions":{"q":1}}' });
  await r.store.start();
  assert.equal(r.store.state.answers, '{"decisions":{"q":1}}');
  const read = r.adapter.read;
  r.adapter.read = async (p) => { if (p === ANSWERS) throw new Error('EBUSY'); return read(p); };
  await r.store.refresh();
  assert.equal(r.store.state.answers, '{"decisions":{"q":1}}');
});

test('polling retries failed answers reads without publishing unchanged state', async () => {
  const initial = '{"decisions":{"s1":{"Q?":{"answer":"yes"}}}}';
  const updated = '{"decisions":{}}';
  const r = rig({ [PATH]: good(), [ANSWERS]: initial });
  await r.store.start();
  const published = [];
  r.store.subscribe((s) => published.push(s.answers));
  r.mtimes[ANSWERS] = 2;
  r.adapter.files[ANSWERS] = updated;
  const read = r.adapter.read;
  let attempts = 0;
  r.adapter.read = async (p) => {
    if (p === ANSWERS && ++attempts <= 2) throw new Error('EBUSY');
    return read(p);
  };

  await r.advance(3000);
  assert.equal(r.store.state.answers, initial);
  await r.advance(3000);
  assert.equal(r.store.state.answers, initial);
  await r.advance(3000);
  assert.equal(r.store.state.answers, updated);
  await r.advance(6000);
  assert.equal(attempts, 3);
  assert.deepEqual(published, [updated]);
});
