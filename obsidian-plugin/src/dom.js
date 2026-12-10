// A tiny element helper. Text always goes in as textContent, never as markup.
export function h(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = String(text);
  return el;
}
export function button(label, onClick) {
  const b = h('button', 'ar-btn', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
