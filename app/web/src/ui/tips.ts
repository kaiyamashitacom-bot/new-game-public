// アイコンだけのボタンの名前を、指の長押しで出す (PC はホバーの title)。
// data-tip="名前" を付けた要素を長押し (0.45 秒) すると、その上に小さな札が出る。出たあと指を離しても押したことにしない。

const HOLD_MS = 450;

export function installTips(): () => void {
  let timer = 0;
  let pop: HTMLDivElement | undefined;
  let shown = false;
  let start: { x: number; y: number } | undefined;

  const hide = () => {
    clearTimeout(timer);
    timer = 0;
    pop?.remove();
    pop = undefined;
  };
  const show = (el: HTMLElement, text: string) => {
    hide();
    shown = true;
    pop = document.createElement('div');
    pop.className = 'tip-pop';
    pop.setAttribute('role', 'tooltip');
    pop.textContent = text;
    document.body.appendChild(pop);
    const r = el.getBoundingClientRect(), p = pop.getBoundingClientRect();
    const x = Math.max(6, Math.min(window.innerWidth - p.width - 6, r.left + r.width / 2 - p.width / 2));
    const above = r.top - p.height - 8;
    pop.style.left = `${x}px`;
    pop.style.top = `${above >= 6 ? above : r.bottom + 8}px`;
  };
  const onDown = (e: PointerEvent) => {
    shown = false;
    if (e.pointerType === 'mouse') return;
    const el = (e.target as HTMLElement | null)?.closest?.('[data-tip]') as HTMLElement | null;
    if (!el) return;
    start = { x: e.clientX, y: e.clientY };
    timer = window.setTimeout(() => show(el, el.dataset.tip ?? ''), HOLD_MS);
  };
  const onMove = (e: PointerEvent) => {
    if (start && !shown && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) hide();
  };
  const onUp = () => {
    clearTimeout(timer);
    if (pop) window.setTimeout(hide, 900);
    start = undefined;
  };
  // 名前が出たあとの「押した」は捨てる
  const onClick = (e: MouseEvent) => {
    if (!shown) return;
    shown = false;
    e.preventDefault();
    e.stopPropagation();
  };
  const onContext = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest?.('[data-tip]')) e.preventDefault();
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', onUp, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('contextmenu', onContext);
  return () => {
    hide();
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onUp, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('contextmenu', onContext);
  };
}
