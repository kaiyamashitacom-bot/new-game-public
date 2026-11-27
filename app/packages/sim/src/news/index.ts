// 朝刊と留守の報告 (S3-11、GAME_RULES 19 章 ②)。AI は使わず、世界の記録の出来事に点数を付け、ひな形の見出しで並べる。
// - 1 面 世界 (見てよい出来事の点数の高い順 3〜5 本、同じ点なら新しい順) / 2 面 自国 (自国の出来事と留守の報告) /
//   3 面 友達 (渡された国の出来事) / 欄外 (件数・緊張度・戦争の数)
// - 見せる相手: all = 全員 / own = 関わる国だけ / seen = 関わる国と、そのマスが見えている国 (visible を渡したときの霧)
// - 留守が現実 1 日 (17,280 刻み) を超えたら、現実 1 日ごとの号 (最大 7 号) と、その前の「まとめの号」1 枚
// 号は sim の状態に入れない (サーバーが国ごとに作って保存する。年表から古い号も読める)
import { newspaperTable } from '@game/data';
import type { LogEntry, World } from '../state';
import { countryName, dateText } from '../world';

const N = newspaperTable;

export type NewsItem = {
  /** world.log の番号 (留守の報告は -1) */
  index: number;
  tick: number;
  kind: string;
  score: number;
  headline: string;
  text: string;
  hex: number;
  countries: number[];
};
export type Edition = {
  nation: number;
  /** この号に入る出来事の刻み (from より後、to まで) */
  from: number;
  to: number;
  kind: 'daily' | 'summary';
  masthead: string;
  /** 号の日付 (to の暦) */
  date: string;
  front: NewsItem[];
  home: NewsItem[];
  friends: NewsItem[];
  margin: { events: number; tension: number; wars: number; more: number };
};
export type EditionOptions = {
  /** 見えているマスか (霧。なければ全部見える扱い、段階 2 の手元) */
  visible?: (hex: number) => boolean;
  /** 3 面に載せる友達の国 */
  friends?: number[];
};

/** 出来事の種類 (灰燼弾は文で 3 つに分ける) */
export function newsKindOf(e: LogEntry): string {
  if (e.kind === 'wmd')
    return e.text.includes(N.kinds.wmd.match!) ? 'wmd' : e.text.includes('保有') ? 'wmdHold' : 'wmdOther';
  return e.kind;
}
/** 出来事の点数 (19 章 ②。表にない種類は 0) */
export function eventScore(e: LogEntry): number {
  return N.kinds[newsKindOf(e)]?.score ?? 0;
}
/** nation がこの出来事を見てよいか */
export function canSeeEvent(e: LogEntry, nation: number, visible?: (hex: number) => boolean): boolean {
  const a = N.kinds[newsKindOf(e)]?.audience ?? 'own';
  if (a === 'all') return true;
  if (e.countries.includes(nation)) return true;
  if (a === 'own') return false;
  return !visible || (e.hex >= 0 && visible(e.hex));
}
/** ひな形の見出し ({a}・{b} に国の名前) */
export function headlineOf(world: World, e: LogEntry): string {
  const t = N.kinds[newsKindOf(e)]?.headline ?? e.text;
  const name = (k: number) => {
    const id = e.countries[k];
    return id === undefined ? '' : id === 0 || world.countries[id] ? countryName(world, id) : '—';
  };
  return t.replace('{a}', name(0)).replace('{b}', name(1));
}
function item(world: World, e: LogEntry, index: number, score = eventScore(e)): NewsItem {
  return {
    index,
    tick: e.tick,
    kind: newsKindOf(e),
    score,
    headline: headlineOf(world, e),
    text: e.text,
    hex: e.hex,
    countries: [...e.countries],
  };
}
const byScore = (a: NewsItem, b: NewsItem) => b.score - a.score || b.tick - a.tick || b.index - a.index;

/** 2 面の点数 (自国の都市を失う 60・得る 50 など。ほかは 1 面と同じ) */
function homeScore(e: LogEntry, nation: number): number {
  const k = N.kinds[newsKindOf(e)];
  if (e.kind === 'cityCaptured') return e.countries[1] === nation ? k.homeLose! : k.homeGain!;
  return eventScore(e);
}

/** 1 号を作る (from より後、to までの出来事) */
export function buildEdition(
  world: World,
  nation: number,
  from: number,
  to: number,
  opts: EditionOptions = {},
  kind: Edition['kind'] = 'daily',
): Edition {
  const seen: NewsItem[] = [];
  const home: NewsItem[] = [];
  const friends: NewsItem[] = [];
  const fr = new Set(opts.friends ?? []);
  for (let i = 0; i < world.log.length; i++) {
    const e = world.log[i];
    if (e.tick <= from || e.tick > to) continue;
    if (!canSeeEvent(e, nation, opts.visible)) continue;
    const mine = e.countries.includes(nation);
    const aud = N.kinds[newsKindOf(e)]?.audience ?? 'own';
    if (mine) home.push(item(world, e, i, homeScore(e, nation)));
    if (aud !== 'own') seen.push(item(world, e, i));
    if (!mine && e.countries.some((c) => fr.has(c))) friends.push(item(world, e, i));
  }
  // 留守の報告 (交代のあいだの行動。S3-07・S3-08 の away)
  for (const r of world.stage3?.nations[nation]?.report ?? [])
    if (r.tick > from && r.tick <= to)
      home.push({
        index: -1,
        tick: r.tick,
        kind: 'away',
        score: N.awayReportScore,
        headline: '留守の報告',
        text: r.text,
        hex: -1,
        countries: [nation],
      });
  seen.sort(byScore);
  const front = seen.slice(0, N.frontMax);
  const inFront = new Set(front.map((x) => x.index));
  home.sort(byScore);
  const fs = friends.filter((x) => !inFront.has(x.index)).sort(byScore);
  return {
    nation,
    from,
    to,
    kind,
    masthead: N.masthead,
    date: dateText(to, false),
    front,
    home: home.slice(0, N.homeMax),
    friends: fs.slice(0, N.friendsMax),
    margin: {
      events: seen.length,
      tension: Math.floor(world.tension / 1000),
      wars: world.wars.length,
      more: Math.max(0, seen.length - front.length),
    },
  };
}

/**
 * 開いたときの号 (前に閉じた刻み from から いま to まで)。現実 1 日を超えたら 1 日ごとの号 (新しい方から最大 7 号) と、
 * それより前をまとめた号 1 枚。並びは古い順 (まとめ → 日ごと)
 */
export function buildEditions(
  world: World,
  nation: number,
  from: number,
  to: number,
  opts: EditionOptions = {},
): Edition[] {
  const day = N.realDayTicks;
  if (to - from <= day) return [buildEdition(world, nation, from, to, opts)];
  const days = Math.min(N.maxDailyEditions, Math.ceil((to - from) / day));
  const out: Edition[] = [];
  const start = Math.max(from, to - days * day);
  if (start > from) out.push(buildEdition(world, nation, from, start, opts, 'summary'));
  for (let t = start; t < to; t += day) out.push(buildEdition(world, nation, t, Math.min(to, t + day), opts));
  return out;
}
