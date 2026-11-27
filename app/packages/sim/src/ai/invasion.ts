// コンピューターの上陸を輸送船団で (NAV-05、11/12 22:23 設計部: 段階 1 の簡単な輸送 `sea` は 2b で消す)。
// - 計画 (Country.invasion): 輸送船団 1 つ・積む港のマス・上陸する浅い海のマス・上陸先の陸のマス・始めた刻み
// - 毎日 1 歩ずつ: (1) 船団が空なら 港のとなりの海へ → 港の部隊を幅 4 まで積む (2) 積んだら上陸の浅い海へ (3) 着いたら上陸 (landShip)
// - 船団が沈んだ・退いている・90 日たった・相手と戦争していない (空のとき) → 計画をやめる
// - 船団がなければ上陸しない (コンピューターは ai2b で港に輸送船団を作る)。護衛はまだ付けない
import { TERRAIN, unitDefs } from '@game/data';
import type { World } from '../state';
import { b2, type Ship } from '../state2b';
import { distance, neighbors } from '../hex';
import { orderLand, orderLoad, orderShipMove, sailable, shipDef } from '../naval';
import { TICKS_PER_DAY, atWar } from '../world';
import { seaComponents } from '../supply';

const GIVE_UP_DAYS = 90;
const nb = new Int32Array(6);

/** 船団の種類の key */
const isConvoy = (s: Ship) => unitDefs[s.type]?.key === 'convoy';

/**
 * 上陸の計画を立てる (戦略から。1 週に 1 回)。港 port の部隊で、敵 enemy の陸のマス target へ。
 * 使える輸送船団 (空・退いていない・港から海でつながる) がなければ立てない。立てたら true
 */
export function planInvasion(
  world: World,
  country: number,
  port: number,
  target: number,
  enemy: number,
): boolean {
  const c = world.countries[country];
  if (c.invasion) return false;
  const comp = seaComponents(world);
  const hx = world.map.hex;
  // 上陸する浅い海: 上陸先のとなりの浅い海で、港と同じ海 (番号の小さい順)
  neighbors(world.map, port, nb);
  const seas = new Set([...nb].filter((x) => x >= 0 && comp[x] >= 0).map((x) => comp[x]));
  neighbors(world.map, target, nb);
  const spot = [...nb]
    .filter((x) => x >= 0 && hx.terrain[x] === TERRAIN.shallowSea && seas.has(comp[x]))
    .sort((a, b) => a - b)[0];
  if (spot === undefined) return false;
  const ships = b2(world).ships.filter(
    (s) =>
      s.country === country && isConvoy(s) && !s.retreating && s.cargo.length === 0 && seas.has(comp[s.hex]),
  );
  if (!ships.length) return false;
  const ship = ships.sort(
    (a, b) => distance(world.map, a.hex, port) - distance(world.map, b.hex, port) || a.id - b.id,
  )[0];
  c.invasion = { ship: ship.id, port, spot, target, enemy, since: world.tick };
  return true;
}

/** 毎日の 1 歩 (作戦の層から)。inBattle = 戦場にいる部隊 */
export function invasionStep(world: World, country: number, inBattle: Set<number>): void {
  const c = world.countries[country];
  const p = c.invasion;
  if (!p) return;
  const s = b2(world).ships.find((x) => x.id === p.ship && x.country === country);
  const stop = () => {
    delete c.invasion;
  };
  if (!s || s.retreating) return stop();
  if (!s.cargo.length) {
    if (!atWar(world, country, p.enemy) || world.tick - p.since > GIVE_UP_DAYS * TICKS_PER_DAY) return stop();
    if (distance(world.map, s.hex, p.port) <= 1) {
      // 港の部隊を積める数まで積む (戦っていない・待っている部隊、番号の順。11/14 から部隊の数で 10)
      const room = shipDef(world, s).sea?.cargo ?? 10;
      const ids: number[] = [];
      for (const u of [...world.units.values()].sort((a, b) => a.id - b.id)) {
        if (ids.length >= room) break;
        if (u.country !== country || u.hex !== p.port || u.atSea || inBattle.has(u.id)) continue;
        if (u.order.kind !== 'idle' && u.order.kind !== 'hold') continue;
        ids.push(u.id);
      }
      if (!ids.length || orderLoad(world, country, s.id, ids, inBattle) !== null) return;
      orderShipMove(world, country, [s.id], p.spot);
      return;
    }
    if (s.order.kind === 'idle') {
      neighbors(world.map, p.port, nb);
      const by = [...nb].filter((x) => x >= 0 && sailable(world, x)).sort((a, b) => a - b)[0];
      if (by === undefined) return stop();
      if (orderShipMove(world, country, [s.id], by).length) return stop();
    }
    return;
  }
  if (s.hex === p.spot) {
    orderLand(world, country, s.id, p.target);
    return stop();
  }
  if (s.order.kind === 'idle' && orderShipMove(world, country, [s.id], p.spot).length) return stop();
}
