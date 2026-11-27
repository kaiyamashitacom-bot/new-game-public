// 手元のサーバーの入り口 (段階 3a)。npm run server → ws://127.0.0.1:8787/ws
//   --port 8787  --db server/data/world.sqlite  --seed 1  --admin 名前 (管理する人)  --lan (同じ家の LAN からも入れる。スマホで試す用)
// 入り方: 招待リンク + 端末の鍵 (Q11、invite.ts) と、開発用のログイン (手元だけ)。--admin を付けると、その名前の管理する人への
// 最初の招待をここに出す (管理する人の端末がまだ 1 台もないときだけ)。外への公開・通知はしない (3b: 💴 Q9・Q10・Q29)。
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { generateWorldFromData } from '@game/worldgen';
import { prepareWorld } from '@game/sim';
import { devLogin, isLoopback, isPrivateLan } from './dev/devLogin';
import type { Alarm, Clock } from './ports';
import { nodeCodec } from './codec';
import { InviteAuth } from './invite';
import { WebPush } from './push';
import { WorldRoom } from './room';
import { SqliteStore } from './store.sqlite';
import { acceptWebSocket } from './ws';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : 'true';
}

const lan = arg('lan') === 'true';
const port = Number(arg('port', '8787'));
const host = lan ? '0.0.0.0' : '127.0.0.1';
const here = dirname(fileURLToPath(import.meta.url));
const dbPath = resolve(arg('db') ?? resolve(here, '../data/world.sqlite'));
mkdirSync(dirname(dbPath), { recursive: true });

const clock: Clock = { now: () => Date.now() };
let timer: ReturnType<typeof setTimeout> | undefined;
const alarm: Alarm = {
  set(at, fn) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(fn, Math.max(0, at - Date.now()));
  },
  clear() {
    if (timer) clearTimeout(timer);
    timer = undefined;
  },
};

const mapFile = resolve(here, '../../packages/data/world/map.bin.gz');

const store = new SqliteStore(dbPath);
const accounts = new InviteAuth({ store, clock });
// ブラウザ通知 (Q9): 購読は受けるが、送るのは --push のときだけ (送り先はブラウザの通知の受け口)。--push-subject 画面の URL
const push = new WebPush({
  store,
  clock,
  subject: arg('push-subject') ?? 'https://localhost',
  fetch:
    arg('push') === 'true' ? (url, init) => fetch(url, { ...init, body: init.body as BodyInit }) : undefined,
  log: (t) => console.log(new Date().toISOString(), t),
});
const room = new WorldRoom({
  codec: nodeCodec,
  clock,
  alarm,
  store,
  auth: devLogin({ lan }),
  accounts,
  push,
  allowClaim: true,
  away: true,
  // 管理する人 (開発用のログインの名前)。--admin あきら
  admins: arg('admin') ? [`dev:${arg('admin')}`] : [],
  seed: Number(arg('seed', '1')),
  makeWorld(seed) {
    const w = generateWorldFromData(gunzipSync(readFileSync(mapFile)), seed);
    prepareWorld(w);
    return w;
  },
  log: (t) => console.log(new Date().toISOString(), t),
  // 世界の拡張 (帯を足す) はなくした (ユーザーの決定 11/16 22:2x)。grow を渡さない
});
const t0 = Date.now();
room.open();
console.log(`世界を開いた: 刻み ${room.world.tick} (${Date.now() - t0} ms)、保存 ${dbPath}`);
const first = arg('admin') ? accounts.ensureAdmin(arg('admin')!) : null;
if (first)
  console.log(
    `管理する人「${arg('admin')}」への招待 (1 回きり、${new Date(first.expiresAt).toLocaleString()} まで): 画面のアドレスの後ろに #invite=${first.token}`,
  );

/** つないでよい画面の出どころ (ほかのサイトのページから手元のサーバーに入られないように) */
function originOk(origin: string | undefined): boolean {
  if (!origin) return true; // ブラウザ以外 (試験の道具)
  try {
    const u = new URL(origin);
    return (
      u.hostname === 'localhost' ||
      isLoopback(u.hostname) ||
      u.hostname === '[::1]' ||
      (lan && isPrivateLan(u.hostname))
    );
  } catch {
    return false;
  }
}

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ tick: room.world.tick, sessions: room.sessionCount, halted: room.halted }));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('ws は /ws');
});
server.on('upgrade', (req, socket) => {
  if (req.url?.split('?')[0] !== '/ws' || !originOk(req.headers.origin)) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const remoteAddress = req.socket.remoteAddress ?? '';
  acceptWebSocket(req, socket, (conn) => room.connect(conn, { remoteAddress }));
});
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `番号 ${port} はほかが使っている (--port で替える)` : e.message);
  room.close();
  store.close();
  process.exit(1);
});
server.listen(port, host, () => console.log(`ws://${host === '0.0.0.0' ? '(LAN)' : host}:${port}/ws`));

const stop = () => {
  console.log('止める: いまの写しを書く');
  room.close();
  store.close();
  server.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
