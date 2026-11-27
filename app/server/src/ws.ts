// 手元の差し口 `sockets`: node:http の上の小さな WebSocket (RFC 6455)。外の部品を足さないため自前。
// 受けるのは文字の 1 通 (JSON)、送るのはバイト列の 1 通。圧縮 (permessage-deflate) はしない (大きい物は wire.ts で gzip)。
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Conn } from './ports';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** 受ける 1 通の上限 (命令は小さい) */
const MAX_IN = 256 * 1024;

export type WsHandlers = { onMessage(text: string): void; onClose(): void };

/** http の upgrade を受けて WebSocket にする。だめなら false */
export function acceptWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  open: (conn: Conn) => WsHandlers,
): boolean {
  const key = req.headers['sec-websocket-key'];
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return false;
  }
  const accept = createHash('sha1')
    .update(key + GUID)
    .digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  let closed = false;
  const conn: Conn = {
    send(frame) {
      if (!closed) socket.write(encode(2, frame));
    },
    close(code = 1000, reason = '') {
      if (closed) return;
      const r = Buffer.from(reason, 'utf8').subarray(0, 120);
      const p = Buffer.alloc(2 + r.length);
      p.writeUInt16BE(code, 0);
      r.copy(p, 2);
      socket.write(encode(8, p));
      socket.end();
      finish();
    },
  };
  const h = open(conn);
  let buf: Buffer = Buffer.alloc(0);
  let parts: Buffer[] = [];
  let partOp = 0;
  const finish = () => {
    if (closed) return;
    closed = true;
    h.onClose();
  };
  socket.on('data', (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      const f = decode(buf);
      if (!f) break;
      buf = buf.subarray(f.size);
      if (f.len > MAX_IN) return conn.close(1009, 'too big');
      if (f.op === 8) return conn.close(1000);
      if (f.op === 9) {
        socket.write(encode(10, f.payload));
        continue;
      }
      if (f.op === 10) continue;
      if (f.op === 1 || f.op === 2) {
        partOp = f.op;
        parts = [f.payload];
      } else if (f.op === 0) parts.push(f.payload);
      else continue;
      if (f.fin) {
        const all = Buffer.concat(parts);
        parts = [];
        void partOp; // 文字もバイト列も JSON の文字として読む
        h.onMessage(all.toString('utf8'));
      }
    }
  });
  socket.on('close', finish);
  socket.on('error', finish);
  return true;
}

function encode(op: number, payload: Uint8Array): Buffer {
  const n = payload.length;
  const head = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const out = Buffer.alloc(head + n);
  out[0] = 0x80 | op;
  if (n < 126) out[1] = n;
  else if (n < 65536) {
    out[1] = 126;
    out.writeUInt16BE(n, 2);
  } else {
    out[1] = 127;
    out.writeBigUInt64BE(BigInt(n), 2);
  }
  out.set(payload, head);
  return out;
}

function decode(
  b: Buffer,
): { fin: boolean; op: number; payload: Buffer; size: number; len: number } | undefined {
  if (b.length < 2) return undefined;
  const fin = (b[0] & 0x80) !== 0;
  const op = b[0] & 0x0f;
  const masked = (b[1] & 0x80) !== 0;
  let len = b[1] & 0x7f;
  let p = 2;
  if (len === 126) {
    if (b.length < 4) return undefined;
    len = b.readUInt16BE(2);
    p = 4;
  } else if (len === 127) {
    if (b.length < 10) return undefined;
    len = Number(b.readBigUInt64BE(2));
    p = 10;
  }
  if (len > MAX_IN) return { fin, op, payload: Buffer.alloc(0), size: b.length, len };
  const maskAt = p;
  if (masked) p += 4;
  if (b.length < p + len) return undefined;
  const payload = Buffer.from(b.subarray(p, p + len));
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= b[maskAt + (i & 3)];
  return { fin, op, payload, size: p + len, len };
}
