let timer = null;
export function toast(msg, ms = 2400) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { el.hidden = true; }, ms);
}
