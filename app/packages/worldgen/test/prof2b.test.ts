// 開発用 (PROF=1 のときだけ): いちばん重かった刻みの直前まで進め、国の 1 日の処理を 1 つずつ測る
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import {
  Occupancy,
  ai2bDay,
  airDay,
  deserialize,
  economyDay,
  navalDay,
  researchDay,
  serialize,
  step,
  unitsInBattles,
  countryDay,
  newChanges,
  aiOperations,
  aiResearchDay,
  aiDesignDay,
  aiRefitDay,
  aiNavyAirProduction,
  aiAirMissions,
  aiNavalMoves,
  aiWmdDay,
  airportsOf,
} from '@game/sim';
import { generateWorldFromData } from '../src/index';

const bytes = new Uint8Array(
  gunzipSync(readFileSync(fileURLToPath(new URL('../../data/world/map.bin.gz', import.meta.url)))),
);
describe.skipIf(!process.env.PROF)('開発用: 重い刻みの中身', () => {
  it('測る', () => {
    const T = Number(process.env.TICK ?? 3682);
    const w = generateWorldFromData(bytes);
    for (let t = 0; t < T; t++) step(w);
    const save = serialize(w);
    const c = T % 24;
    const out: Record<string, number> = {};
    const time = (name: string, f: (x: ReturnType<typeof deserialize>) => void) => {
      // 2 回測って 2 回目 (はじめの 1 回は JIT と表の作りで重い)
      for (let k = 0; k < 2; k++) {
        const x = deserialize(save);
        step(x); // 区画・海の表などを温める (この刻みの国の 1 日は次の刻みには来ない)
        x.tick = save.tick;
        const y = deserialize(save);
        new Occupancy(y); // マスの表を温める
        airportsOf(y, c);
        const a = performance.now();
        f(y);
        out[name] = Math.round((performance.now() - a) * 10) / 10;
      }
    };
    time('step', (x) => step(x));
    time('countryDay', (x) =>
      countryDay(x, new Occupancy(x), c, unitsInBattles(x, new Occupancy(x)), newChanges()),
    );
    time('economyDay', (x) => economyDay(x, c));
    time('researchDay', (x) => researchDay(x, c));
    time('ai2bDay', (x) => ai2bDay(x, c, unitsInBattles(x, new Occupancy(x))));
    time('navalDay', (x) => navalDay(x, c));
    time('airDay', (x) => airDay(x, c));
    time('aiResearchDay', (x) => aiResearchDay(x, c));
    time('aiDesignDay', (x) => aiDesignDay(x, c));
    time('aiRefitDay', (x) => aiRefitDay(x, c, unitsInBattles(x, new Occupancy(x))));
    time('aiNavyAirProduction', (x) => aiNavyAirProduction(x, c));
    time('aiAirMissions', (x) => aiAirMissions(x, c));
    time('aiNavalMoves', (x) => aiNavalMoves(x, c));
    time('aiWmdDay', (x) => aiWmdDay(x, c));
    time('airportsOf', (x) => airportsOf(x, c));
    time('aiOperations', (x) => aiOperations(x, new Occupancy(x), c, unitsInBattles(x, new Occupancy(x))));
    writeFileSync(process.env.OUT ?? '/dev/null', JSON.stringify({ T, c, out }) + '\n');
  }, 3_600_000);
});
