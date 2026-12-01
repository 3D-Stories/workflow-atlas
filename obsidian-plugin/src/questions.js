// Open-question counts, the same rule as nodeQuestionStats in app.js: a box's own questions
// plus those of every box on its own board, decided when the answers file holds the text.
export function questionStatsFor(node, decisions) {
  const dec = decisions || {};
  let open = 0, decided = 0;
  const walk = (n) => {
    if (!n) return;
    if (n.detail && Array.isArray(n.detail.open)) for (const q of n.detail.open) { if (dec[q]) decided++; else open++; }
    if (n.board && Array.isArray(n.board.nodes)) n.board.nodes.forEach(walk);
  };
  walk(node);
  return { open, decided, total: open + decided };
}

// The decisions of one sheet from reviews/_workflows.json. A missing or broken file means
// no decisions, as on the Atlas page.
export function decisionsFor(answersJson, sheetId) {
  try {
    const data = typeof answersJson === 'string' ? JSON.parse(answersJson) : answersJson;
    return (data && data.decisions && data.decisions[sheetId]) || {};
  } catch { return {}; }
}
