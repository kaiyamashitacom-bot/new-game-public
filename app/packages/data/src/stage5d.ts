// 段階 5 の表のうち 3 つ (STAGE5_NEW_RULES 4・5・7 章、開発部 11/16): 景気の波・世界の出来事・運河と海峡の封鎖。
// 海峡・運河の場所は世界づくりの地形から world/tools/straits.mjs が見つけた world/straits.json (マス = 行 × 1000 + 列)。
import economyJson from './json/stage5/economy.json';
import eventsJson from './json/stage5/events.json';
import blockadeJson from './json/stage5/blockade.json';
import straitsJson from '../world/straits.json';

export type CycleStage = {
  key: string;
  name: string;
  below: number;
  military: number;
  stabilityDaily: number;
};
export const cycleTable = economyJson as unknown as Omit<typeof economyJson, 'stages' | 'swing'> & {
  stages: CycleStage[];
  swing: Record<string, number>;
};

export type WorldEventDef = {
  key: string;
  name: string;
  weight: Record<string, number>;
  text: string;
  /** [key, ボタンの名前, 効き目の 1 行] */
  options: [string, string, string][];
};
export const worldEventsTable = eventsJson as unknown as Omit<typeof eventsJson, 'events'> & {
  events: WorldEventDef[];
};

export const blockadeTable = blockadeJson;

export type StraitDef = {
  id: number;
  kind: 'strait' | 'canal' | 'isthmus';
  name: string;
  /** マス (行 × 1000 + 列。sim は hexAt で世界のマスに直す) */
  water: number[];
  shores: number[];
  sides: number[][];
  gain: number;
};
export const straitDefs = (straitsJson as unknown as { straits: StraitDef[] }).straits;
