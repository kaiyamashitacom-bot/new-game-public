// 段階 6 の外交と軍事 (design/STAGE6_DIPLO_MILITARY.md、設計部 2 代目): 最後通牒・奇襲・最後の総動員・従属国 (保護国・傀儡国)・平和の合同
import ultimatumJson from './json/stage6/ultimatum.json';
import surpriseJson from './json/stage6/surprise.json';
import mobilizeJson from './json/stage6/mobilize.json';
import vassalJson from './json/stage6/vassal.json';

export const ultimatumTable = ultimatumJson;
export const surpriseTable = surpriseJson as typeof surpriseJson & { stab: Record<string, number> };
export const mobilizeTable = mobilizeJson;
export const vassalTable = vassalJson;
