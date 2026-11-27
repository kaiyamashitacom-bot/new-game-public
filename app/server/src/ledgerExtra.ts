// 帳簿の足しの欄 (1 人遊びの Worker の sendLedger と同じ: 政体の変わり目・研究所・作業所・自動の開拓・灰燼弾)。サーバー部。
// sim の見るための関数のいくつか (researchOf・wmdOf・autoColonizeOf) は「なければ作る」ので、step の外で呼ぶと世界の中身
// (指紋に入る) が変わり、命令の記録からの作り直しが合わなくなる。呼ぶ前になかった入れ物は、呼んだあとに消す (検証部 H1 の直しで)
import { buildingsTable, wmdTable } from '@game/data';
import {
  autoColonizeView,
  cannotBuildWmd,
  hasTech,
  labMulOf,
  wmdOf,
  wmdHeavyView,
  wmdMax,
  workshopMulOf,
  type World,
  walkClaimToday,
} from '@game/sim';

/** 見るだけ: 世界を変えずに、帳簿の足しの欄を作る */
export function peekLedgerExtra(w: World, me: number): Record<string, unknown> {
  const c = w.countries[me];
  const hadResearch = c.research !== undefined;
  const hadAuto = c.autoColonize !== undefined;
  const hadB2 = w.b2 !== undefined;
  const hadWmd = hadB2 && Object.prototype.hasOwnProperty.call(w.b2!.wmd, me);
  try {
    const out: Record<string, unknown> = {};
    const gc = c.govChange;
    if (gc && gc.until > w.tick) out.govChange = { to: gc.to, daysLeft: Math.ceil((gc.until - w.tick) / 24) };
    const DL = c.ledger;
    const fac = (
      n: number,
      count: number,
      mul: number,
      mulOf: (k: number) => number,
      t: { upkeepMoneyPerN: number; upkeepPowerPerN: number },
    ) => ({
      n,
      count,
      mul,
      nextMul: mulOf(count + 1),
      nextUpkeep: { money: t.upkeepMoneyPerN * (n + 1), power: t.upkeepPowerPerN * (n + 1) },
    });
    // 飛び地と、きょう部隊で取った空き地の数と上限 (中身 b3421fe、Worker と同じ。walkClaimToday は世界を変えない)
    out.exclave = [...(c.exclave ?? [])];
    out.walkClaim = walkClaimToday(w, me);
    out.labs = fac(DL.labs, DL.labCount, DL.labMul, labMulOf, buildingsTable.lab);
    out.workshops = fac(
      DL.workshops,
      DL.workshopCount,
      DL.workshopMul,
      workshopMulOf,
      buildingsTable.workshop,
    );
    out.auto = autoColonizeView(w, me);
    const st = wmdOf(w, me);
    const need = wmdTable.cost.production * 1000;
    out.wmd = {
      theory: hasTech(c, 'wmdTheory'),
      count: st.count,
      max: wmdMax(w, me),
      building: st.building ? Math.min(999, Math.floor((st.building.progress * 1000) / need)) : null,
      reason: cannotBuildWmd(w, me),
      lastUse: st.lastUse,
      heavy: wmdHeavyView(w, me), // 天焼弾 (11/20)
    };
    return JSON.parse(JSON.stringify(out)) as Record<string, unknown>; // 世界の物を指したまま送らない
  } finally {
    if (!hadResearch) delete c.research;
    if (!hadAuto) delete c.autoColonize;
    if (!hadB2) delete w.b2;
    else if (!hadWmd) delete w.b2!.wmd[me];
  }
}
