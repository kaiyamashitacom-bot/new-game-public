// 更新の日 (S3-14、STAGE3「更新の日 (ルールの版を上げる)」)。世界は終わらないので、ルールや表を直すときはこの日に入れる。
// 手順 (サーバーが進める。sim は 2〜4 の道具):
//   1. 管理する人が予告する: 命令 announceUpdate { at } (role が admin か server のときだけ)。現実 24 時間前に全員の記録・朝刊へ
//   2. その時刻に世界を止め、まるごとの写しを取る (古い版の sim の serialize)
//   3. 新しい版の sim で写しを読む: deserialize が upgradeSave で版を 1 つずつ読み替える (足りない欄を埋めるだけ。数は変えない)
//   4. finishUpdate で世界の記録に「更新の日」を出し、指紋を取り直してから動かす (止まっていた長さは S3-02 のとおり数えない)
// - 命令の記録からの作り直しは同じルールの版の中だけ (canReplay)。版をまたぐと結果が変わりうる
// - 地図の帯を足すのもこの日 (worldgen の帯の差し込み → finishUpdate の前)
import type { SaveData } from './save';
import type { World } from './state';
import { addLog, dateText } from './world';
import { techTable } from '@game/data';
import { fixFreshNewEra } from './away/restart';

/** ルールの版 (表・決まりを変えて世界の結果が変わるたびに +1。保存の形の版 SAVE_VERSION とは別) */
export const RULES_VERSION = 40; // 40: 11/30 反乱軍をまたなくした (rebels.ts REBELS_OFF = true。安定度・植民地の反乱で立たず、今いる反乱軍は世界の 1 日に消えてマスは持ち主に戻る。版 22 と同じ)。39: 11/25 コンピューターの攻める先の選び方を、軍師 (game-ai) が本物の世界で学んだ重みに (rules.json ai.attackBrain、ai/index.ts LEARNED。攻める線は 1.5 (慎重な国 2.0) → 2.664、値打ち・守りの薄さ・相手の首都への近さを見る。前の式に 60%)。38: 11/20 首都が陥落して遷都するとき、取られた旧首都は取った国の領土になる。降伏して滅ぶときは土地が全部 首都を取った国へ (occupy.ts capitalFallen・defeatCountry annex。反乱軍は除く)。37: 11/20 天焼弾 (近未来の木のいちばん最後の研究 wmdHeavy。灰燼弾 1 発を材料に作る、爆撃機・誘導弾・大陸間弾道ミサイルで運ぶ、芯 5・輪 10・衝撃 20。wmd.json heavy)・管理する人のコード「核」に天焼弾 100 発・反乱軍を消すコード hanran。36: 11/19 灰燼弾の「2 年に 1 発」をなくした (wmd.json useEveryYears 0。爆撃機・誘導弾・大陸間弾道ミサイルとも)。35: 11/19 1 回のあげる (援助、貸したものでない) は 30 日で送りきれなくても取りやめる (aid.ts ONCE_EXPIRE_DAYS)。陸の援助の道さがしを型付き配列に (結果は同じ)。34: 11/19 世界の記録は直近 2 日 (灰燼弾の着弾は 30 日) を残し、それより古い物は国の崩壊・建国・合同・世界の始まりだけ (logprune.ts。毎日 0 時)。段階 2 の講和の条約は 1 年の不可侵が切れたら消す (diploDay)。33: 11/19 陸の部隊・鉄道移動・輸送船・艦の速さの倍率 3 → 6 (rules.json moveSpeedMul。ユーザーが世界を ×2 にしたので)。32: 11/19 同じマスに重なった自国の輸送船団は積める数を足し合わせ、どの 1 隻にもまとめて積める (naval.ts cargoPool)。31: 11/19 新時代の木を 20 → 83 節 (型・効き目)、隠しの「近未来」の木 24 節 (新時代の木を全部済ませた国だけ見える、future)。コンピューターの研究の選び方も変わる。30: 11/19 研究を 2 つ足した: 灰燼弾の貯蔵庫 (灰燼弾の持てる数 ×2)・発射炉の格納庫 (大陸間弾道ミサイルの在庫の上限 ×2)。コンピューターの研究の選び方も変わる。29: 11/19 最強のコードに補給・結束・完成 (工事をすぐ)・人口 2 倍・灰燼弾 100 発も入る (前の版の最強の命令を同じ結果で作り直すため版を上げる)。28: 11/17 版 27 の直しの前に建国して新時代に届いていた国の研究を戻す (fixFreshNewEra、更新の日に 1 度・記録に出さない)。27: 11/17 建国の追いつき・再開の持ち越しの「半分」は段の低い順で、隠しの時代の節を渡さない (建国したての国が新時代に到達していた)。26: 11/17 決まりを外した島 (walkClaimFreeIslands) は「空き地を取る」「開拓の手伝い」の行き先選び (avoidHex の候補地の区域) でも避けない。25: 11/17 グラウ山脈の浮島だけ建国の候補地のまわり 15 マスでも部隊で取れる (found.json walkClaimFreeIslands)。24: 11/17 部隊で取る土地の 1 日の上限を人の国だけ 10 倍 (開拓の手伝い・空き地を取る、found.json walkClaimPlayerMul)。23: 11/17 反乱軍を戻した (REBELS_OFF = false、版 21 までと同じ決まり)。22: 11/16 反乱軍をなくした (rebels.ts REBELS_OFF、今いる反乱軍は消してマスを持ち主に戻す)。21: 11/16 城門は同盟国の補給を通す (fort.ts wallBlocksSupply: 同盟国・通行の許可をくれた国・従属国の城門も補給の道すじが通る。壁は今までどおり誰も通さない)。20: 11/16 囲まれた飛び地への補給 (補給の道すじが同盟国・通行の許可をくれた国のマスを通る。自国の空港どうしの空の道 airlanes.ts: 港の 1/4 の太さ、制空 300 未満で切れる)。19: 11/16 STAGE5 国の歩み (方針の木 46 節、policy.ts)。18: 11/16 STAGE5 景気の波・世界の出来事・運河と海峡の封鎖 (cycle.ts・worldEvents.ts・straits.ts)。17: 11/16 STAGE6 制海権 (seacontrol.ts: 海の道の太さ・上陸の可否と倍率・艦砲射撃・輸送船団)。16: 11/16 STAGE6 最後通牒・奇襲 (人の国は猶予 3 日)・最後の総動員・従属国 (傀儡・保護国)・平和の合同 (stage6.ts ほか)。15: 11/16 STAGE6 植民地 (colony.ts)・協約連盟 (協約会議を広げた)・共同軍事演習 (exercise.ts)。14: 11/16 物資の援助 (レンドリース、S5-02) と義勇軍 (S5-03) (aid.ts)。13: 11/16 STAGE5 S5-06 政治の仕組みを 3 つ足す (連邦制・商業共和制・軍政。安定度の基準・厭戦・政変の日数・兵員・開拓・売値・取り決めの関係・建国のときの関係を政治の表から読む)・S5-08 世界遺産 (持ち主の移りの記録だけ。数には効かない)。12: 11/16 上陸がうまくいかなかった部隊は船に残る・海の上の部隊は自国の岸へ (landing.ts)、飢えで減る兵力は 10% まで (飛び地の師団が消えない)。11: 11/16 海の道の長さの上限 600 → 1500 マス。10: 11/16 海の道 (港と港を結ぶ線。敵の軍艦で細る・切れる。切れると貿易・飛び地・港どうしの補給が止まる)。9: 11/16 首都名の変更・都市の名前・自分で遷都・部隊の解散・生産の型の自動の切り替え (realm.ts)。8: 11/16 研究の節を 68 足した (コンピューターの研究の選び方が変わる)・研究の効き目をつないだ (陸の打撃と守り・掘り込み・結束・海の打撃・食料・税・兵員・人口・補給)。2: 11/13 防衛の木 (S2-40)・資源を売る・発射炉と衛星 (S2-39)。3: 11/13 飛行機の航続をなくした。4: 11/14 建物を壊すと直す工事も取りやめ。5: 11/14 空港でも飛び地が本土扱い。6: 11/14 輸送船団は 10 部隊まで (幅でなく数)。7: 11/14 空挺の降下の 20 マスをなくした

/** 保存の版ごとの読み替え: 版 v の写し → 版 v + 1 の写し。足すたびにここへ 1 つ */
const UPGRADES: Record<number, (d: SaveData) => SaveData> = {
  // 3 → 4: 段階 2b (研究・設計・海・空・灰燼弾)。国の研究は researchOf が はじめの形で作る。光鉱の在庫 0、World.b2 はなし
  3: (d) => ({
    ...d,
    version: 4,
    countries: d.countries.map((c) => (c ? { ...c, stock: { lumen: 0, ...c.stock } } : c)),
    b2: undefined,
  }),
  // 4 → 5 (11/13 防衛の木 S2-40、TO_DEV_SIM 16:3x の 3): 築城の 6 節は key のまま防衛の木へ。done はそのまま、
  // ★ の新しい節 (野戦築城) を足し、自分の道 (defense) を「済んだ順で最初の wall / flak の枝」(なければ研究中の枝) にする。
  // 前の築城の 6 節を全部済ませた国は、隠しの時代の開く時期を変えないよう新しい本線の節 (工事の段取り) も済みにする
  4: (d) => ({
    ...d,
    version: 5,
    countries: d.countries.map((c) => (c && c.research ? { ...c, research: migrateDefense(c.research) } : c)),
  }),
};

const OLD_FORT = ['pillbox', 'wall', 'fortress', 'coastal', 'flak', 'mines'];
const BRANCH_OF: Record<string, string> = { wall: 'wall', fortress: 'wall', flak: 'air' };
function migrateDefense(r0: NonNullable<World['countries'][number]['research']>): typeof r0 {
  const r = { ...r0, done: [...r0.done], branch: { ...r0.branch } };
  for (const n of techTable.nodes) if (n.start && !r.done.includes(n.key)) r.done.push(n.key);
  if (!r.branch.defense) {
    const first = r.done.find((k) => BRANCH_OF[k]) ?? r.queue.find((k) => BRANCH_OF[k] && (r.progress[k] ?? 0) > 0);
    if (first) r.branch.defense = BRANCH_OF[first];
  }
  if (OLD_FORT.every((k) => r.done.includes(k)) && !r.done.includes('fortWorks')) r.done.push('fortWorks');
  return r;
}

/** 読める最も古い版 */
export function oldestReadableVersion(latest: number): number {
  let v = latest;
  while (UPGRADES[v - 1]) v--;
  return v;
}

/** 古い版の写しを、いまの版 (latest) まで 1 つずつ読み替える。読み替えがなければそのまま返す (deserialize が断る) */
export function upgradeSave(data: SaveData, latest: number): SaveData {
  let d = data;
  while (typeof d.version === 'number' && d.version < latest && UPGRADES[d.version])
    d = UPGRADES[d.version](d);
  return d;
}

/** 命令の記録から作り直してよいか (写しを作った sim のルールの版が、いまと同じときだけ) */
export function canReplay(data: Pick<SaveData, 'rules'>): boolean {
  return (data.rules ?? 1) === RULES_VERSION;
}

/** 予告の命令 (announceUpdate)。at = 更新の日の刻み (いまより後)。予告は世界の記録に出て、朝刊にも載る */
export function orderAnnounceUpdate(
  world: World,
  role: string | undefined,
  at: number,
  note?: string,
): string | null {
  if (role !== 'admin' && role !== 'server') return '更新の日の予告は管理する人だけ';
  if (!(Number.isInteger(at) && at > world.tick)) return '更新の日はいまより後の刻み';
  const extra = note ? ` ${String(note).slice(0, 80)}` : '';
  addLog(world, 'updateNotice', [], -1, `更新の日の予告。${dateText(at)}、世界はしばらく止まる。${extra}`);
  return null;
}

/** 世界の速さ (サーバーの管理する人が選ぶ。×1 = 現実 1 時間でゲーム 1 か月)。速さは刻みの数を変えないので、世界の中身には入れない */
export const WORLD_SPEEDS = [0.5, 1, 2, 4] as const;

/** 速さを変えた知らせの命令 (announceSpeed)。世界の記録に出て、朝刊の 1 面にも載る (role が admin か server のときだけ) */
export function orderAnnounceSpeed(world: World, role: string | undefined, speed: number): string | null {
  if (role !== 'admin' && role !== 'server') return '世界の速さは管理する人だけ';
  if (!(WORLD_SPEEDS as readonly number[]).includes(speed)) return '世界の速さは ×0.5・×1・×2・×4 のどれか';
  const hour = speed >= 1 ? `現実 1 時間でゲーム ${speed} か月` : `現実 ${1 / speed} 時間でゲーム 1 か月`;
  addLog(world, 'worldSpeed', [], -1, `世界の速さが ×${speed} になった (${hour})。`);
  return null;
}

/** 新しい版で読み込んだあとに呼ぶ: 世界の記録に「更新の日」を出す (このあとサーバーはまるごとの写しを取り直す) */
export function finishUpdate(world: World, fromRules: number): void {
  addLog(world, 'updateDay', [], -1, `更新の日。ルールの版 ${fromRules} から ${RULES_VERSION} へ。`);
  if (fromRules < 28 && RULES_VERSION >= 28) fixFreshNewEra(world); // 建国したての国の新時代を戻す (11/17、記録に出さない)
}
