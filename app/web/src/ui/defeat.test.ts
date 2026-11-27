import { describe, expect, it } from 'vitest';
import { canEnterAs, fallenMine } from './defeat';

const c = (id: number, isPlayer: boolean, alive: boolean) => ({ id, isPlayer, alive, name: `国${id}` });

describe('負けの画面', () => {
  it('開き直して最初に届いた一覧で、自分の国が滅んでいれば出す (前の一覧がなくても)', () => {
    expect(fallenMine([c(1, false, true), c(2, true, false)])?.name).toBe('国2');
  });
  it('自分の国が生きている・国がまだない・ほかの国が滅んだだけなら出さない', () => {
    expect(fallenMine([c(1, true, true), c(2, false, false)])).toBeUndefined();
    expect(fallenMine([c(1, false, true)])).toBeUndefined();
  });
  it('つないだときの「滅んだ自分の国」の知らせでは遊ぶ画面へ戻らない。建て直した新しい国 (一覧にまだない) なら移る', () => {
    const list = [c(2, true, false), c(3, false, true)];
    expect(canEnterAs(list, 2)).toBe(false);
    expect(canEnterAs(list, 9)).toBe(true);
    expect(canEnterAs(list, 3)).toBe(true);
  });
});
