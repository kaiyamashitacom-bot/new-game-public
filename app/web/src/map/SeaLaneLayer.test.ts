// 海の道の層: 地図を引いた (1 マスが 2px より小さい) ときも線を描く (11/16 ユーザー「航路の表示を全体で見た時も見えるようにして」)
import { describe, expect, it } from 'vitest';
import { Camera } from './camera';
import { cellCenter } from './hexMath';
import { SeaLaneLayer, type LaneMark } from './SeaLaneLayer';
import type { MapView } from './MapView';

function fakeView(hexPx: number): MapView {
  const cam = new Camera();
  cam.viewW = 1280;
  cam.viewH = 800;
  cam.worldW = 1000 * Math.sqrt(3);
  cam.scale = hexPx / Math.sqrt(3);
  cam.cx = 200;
  cam.cy = 100;
  return { cam, atlas: { width: { cols: 1000 } }, requestDraw: () => {} } as unknown as MapView;
}

const lane = (mine: boolean): LaneMark => ({
  key: mine ? 'a' : 'b',
  pts: Array.from({ length: 40 }, (_, k) => [100 + k, 60 + (mine ? 0 : 5)] as [number, number]),
  state: 'ok',
  mine,
  marks: [],
});

describe('SeaLaneLayer', () => {
  for (const hexPx of [1.3, 0.8, 16])
    it(`1 マス ${hexPx}px でも線を描き、押せる`, () => {
      const v = fakeView(hexPx);
      const l = new SeaLaneLayer();
      l.set(v, [lane(true), lane(false)]);
      l.update(v);
      const g = l.container.children[0] as unknown as { bounds: { width: number } };
      expect(g.bounds.width).toBeGreaterThan(10);
      const [x, y] = v.cam.toScreen(...cellCenter(120, 60));
      expect(l.pick(v, x, y)?.key).toBe('a');
    });
});
