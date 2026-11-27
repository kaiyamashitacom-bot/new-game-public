// Cloudflare Workers の入り口 (Q10、嵐の環)。/ws と /health を世界の DO 1 つへ渡し、ほかは画面 (Workers Static Assets、
// app/web の組み立て) を返す。画面とサーバーは同じ出どころ。置くのはユーザー本人 (HOSTING_CLOUDFLARE.md)。
// 開発用のログインは入らない。サーバー部
export { WorldDO } from './do';

type Env = {
  WORLD: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } };
  /** ほかにつないでよい画面の出どころ (カンマ区切り)。空 = 同じ出どころ (画面を同じ Worker で配る形) だけ */
  ALLOWED_ORIGINS?: string;
  /** 画面のファイル (wrangler.toml の [assets]) */
  ASSETS?: { fetch(req: Request): Promise<Response> };
};

/** 世界の DO の名前 (世界は 1 つ、Q12) */
export const WORLD_DO_NAME = 'stormring';

/** 出どころの確かめ: Origin のない要求 (ブラウザ以外) と同じ出どころはよい。ほかは ALLOWED_ORIGINS にある物だけ */
export function originAllowed(origin: string | null, allowed: string | undefined, self: string): boolean {
  if (!origin || origin === self) return true;
  return (allowed ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(origin);
}

/** 作り直す日か (2 日に 1 回: 協定世界時の 1970-01-01 からの日の数が偶数) */
export function restartDay(ms: number): boolean {
  return Math.floor(ms / 86_400_000) % 2 === 0;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname !== '/ws' && url.pathname !== '/health')
      return env.ASSETS
        ? env.ASSETS.fetch(req)
        : new Response('嵐の環 (Stormring): ws は /ws', { status: 404 });
    if (url.pathname === '/ws' && !originAllowed(req.headers.get('origin'), env.ALLOWED_ORIGINS, url.origin))
      return new Response('forbidden', { status: 403 });
    return env.WORLD.get(env.WORLD.idFromName(WORLD_DO_NAME)).fetch(req);
  },
  /**
   * 決まった時刻 (wrangler.toml の [triggers] crons、毎日 10 時 日本時間): 2 日に 1 回、世界の DO を作り直す
   * (11/19 ユーザー「毎日午前10時にサーバーを再起動させる」→「2日に1回でいいよ」)。月末をまたいでも 2 日おきになるよう、
   * 1970-01-01 からの日の数が偶数の日だけ
   */
  async scheduled(event: { scheduledTime?: number }, env: Env): Promise<void> {
    if (!restartDay(event.scheduledTime ?? Date.now())) return;
    await env.WORLD.get(env.WORLD.idFromName(WORLD_DO_NAME)).fetch(
      new Request('https://stormring.internal/restart', { method: 'POST' }),
    );
  },
};
