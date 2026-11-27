// タッチ・マウス・キーボードの操作 (Pointer Events で 1 つの書き方)
// 1 本指 / 左ドラッグ = 動かす、2 本指 / ホイール = 拡大、タップ = 選ぶ、2 回たたく = 寄る、
// 長押し・右クリック = 命令の輪、Shift + 左ドラッグ = 四角で選ぶ (dev-ui/QUESTIONS.md UQ1・UQ2 の案)

import type { Camera } from './camera';

export type MapInputHandlers = {
  onTap?: (sx: number, sy: number, e: { shift: boolean }) => void;
  onLongPress?: (sx: number, sy: number) => void;
  onBox?: (x0: number, y0: number, x1: number, y1: number, done: boolean) => void;
  /** true の間は 1 本指 / 左ドラッグで四角を描く (スマホの「範囲」ボタン) */
  boxMode?: () => boolean;
  /** true の間は 1 本指 / 左ドラッグでマスをなぞる (道路・鉄道・一括の建設)。2 本指は地図を動かす */
  traceMode?: () => boolean;
  onTrace?: (sx: number, sy: number, phase: 'start' | 'move' | 'end', e: { shift: boolean }) => void;
  onChange: () => void;
};

const TAP_MOVE = 8; // px。これより動いたらタップでなくなぞり
const TAP_TIME = 400; // ms
const LONG_TIME = 500; // ms
const DOUBLE_TIME = 300; // ms

type Pt = { x: number; y: number };

export function attachMapInput(el: HTMLElement, cam: Camera, h: MapInputHandlers): () => void {
  const pts = new Map<number, Pt>();
  let last: { x: number; y: number; d: number } | null = null;
  let down: { x: number; y: number; t: number } | null = null;
  let moved = 0;
  let vel: [number, number] = [0, 0];
  let lastMoveT = 0;
  let raf = 0;
  let longTimer = 0;
  let lastTap = { t: 0, x: 0, y: 0 };
  let box: { x0: number; y0: number } | null = null;
  let tracing = false;
  /** なぞっている途中で 2 本目の指が来たら、離すまでなぞりを止める (地図を動かすだけ) */
  let tracePaused = false;

  const pos = (e: PointerEvent | WheelEvent | MouseEvent): Pt => {
    const b = el.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const mid = () => {
    const a = [...pts.values()];
    if (a.length === 1) return { x: a[0].x, y: a[0].y, d: 0 };
    return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
  };
  const stopInertia = () => {
    cancelAnimationFrame(raf);
    vel = [0, 0];
  };
  const cancelLong = () => {
    clearTimeout(longTimer);
    longTimer = 0;
  };

  const onDown = (e: PointerEvent) => {
    if (e.button === 2) return; // 右クリックは contextmenu で
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, pos(e));
    last = mid();
    stopInertia();
    if (pts.size === 1) {
      down = { x: last.x, y: last.y, t: performance.now() };
      moved = 0;
      if (h.traceMode?.() && h.onTrace) {
        tracing = true;
        h.onTrace(last.x, last.y, 'start', { shift: e.shiftKey });
      } else if (h.onBox && ((e.shiftKey && e.pointerType === 'mouse') || h.boxMode?.())) box = { x0: last.x, y0: last.y };
      if (e.pointerType !== 'mouse' && h.onLongPress && !box && !tracing) {
        const at = { x: last.x, y: last.y };
        longTimer = window.setTimeout(() => {
          longTimer = 0;
          if (moved < TAP_MOVE && pts.size === 1) {
            down = null; // 長押しのあとはタップにしない
            h.onLongPress?.(at.x, at.y);
          }
        }, LONG_TIME);
      }
    } else {
      down = null;
      box = null;
      if (tracing) tracePaused = true;
      cancelLong();
    }
  };

  const onMove = (e: PointerEvent) => {
    if (!pts.has(e.pointerId) || !last) return;
    pts.set(e.pointerId, pos(e));
    if (pts.size > 2) return;
    const m = mid();
    const dx = m.x - last.x, dy = m.y - last.y;
    moved += Math.hypot(dx, dy);
    if (moved >= TAP_MOVE) cancelLong();
    if (box) {
      h.onBox?.(box.x0, box.y0, m.x, m.y, false);
      last = m;
      return;
    }
    if (tracing && tracePaused) {
      // 2 本指のあとは 1 本に戻っても動かさない
      if (pts.size === 1) {
        last = m;
        return;
      }
    } else if (tracing && pts.size === 1) {
      h.onTrace?.(m.x, m.y, 'move', { shift: e.shiftKey });
      last = m;
      return;
    }
    cam.panBy(dx, dy);
    if (pts.size === 2 && last.d > 0 && m.d > 0) cam.zoomAt(m.x, m.y, m.d / last.d);
    const now = performance.now();
    const dt = Math.max(1, now - lastMoveT);
    lastMoveT = now;
    vel = [dx / dt, dy / dt];
    last = m;
    h.onChange();
  };

  const onUp = (e: PointerEvent) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    cancelLong();
    if (pts.size > 0) {
      last = mid();
      return;
    }
    const now = performance.now();
    if (tracing) {
      tracing = false;
      tracePaused = false;
      if (last) h.onTrace?.(last.x, last.y, 'end', { shift: e.shiftKey });
      down = null;
      return;
    }
    if (box && last) {
      h.onBox?.(box.x0, box.y0, last.x, last.y, true);
      box = null;
    } else if (down && moved < TAP_MOVE && now - down.t < TAP_TIME) {
      const isDouble = now - lastTap.t < DOUBLE_TIME && Math.hypot(down.x - lastTap.x, down.y - lastTap.y) < 30;
      if (isDouble && e.pointerType !== 'mouse') {
        cam.zoomAt(down.x, down.y, 2);
        h.onChange();
        lastTap.t = 0;
      } else {
        h.onTap?.(down.x, down.y, { shift: e.shiftKey });
        lastTap = { t: now, x: down.x, y: down.y };
      }
    } else if (now - lastMoveT < 60 && Math.hypot(vel[0], vel[1]) > 0.05) {
      // 指を離したあと少しすべる
      const step = () => {
        vel = [vel[0] * 0.92, vel[1] * 0.92];
        cam.panBy(vel[0] * 16, vel[1] * 16);
        h.onChange();
        if (Math.hypot(vel[0], vel[1]) > 0.02) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
    down = null;
    last = null;
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = pos(e);
    // トラックパッドのつまみは ctrlKey 付きのホイールで届く
    const k = e.ctrlKey ? 0.01 : 0.0015;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    cam.zoomAt(p.x, p.y, Math.exp(-dy * k));
    h.onChange();
  };

  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    const p = pos(e);
    h.onLongPress?.(p.x, p.y);
  };

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const step = 60;
    switch (e.key) {
      case 'ArrowLeft': case 'a': cam.panBy(step, 0); break;
      case 'ArrowRight': case 'd': cam.panBy(-step, 0); break;
      case 'ArrowUp': case 'w': cam.panBy(0, step); break;
      case 'ArrowDown': case 's': cam.panBy(0, -step); break;
      case '+': case '=': cam.zoomAt(cam.viewW / 2, cam.viewH / 2, 1.25); break;
      case '-': cam.zoomAt(cam.viewW / 2, cam.viewH / 2, 0.8); break;
      default: return;
    }
    h.onChange();
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('wheel', onWheel, { passive: false });
  el.addEventListener('contextmenu', onContext);
  window.addEventListener('keydown', onKey);
  return () => {
    stopInertia();
    cancelLong();
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeEventListener('wheel', onWheel);
    el.removeEventListener('contextmenu', onContext);
    window.removeEventListener('keydown', onKey);
  };
}
