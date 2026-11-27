// Cloudflare Workers の型のうち、do.ts・worker.ts で使う所だけ (@cloudflare/workers-types を入れずに済ませる)。サーバー部
declare module '*.bin.gz' {
  /** wrangler.toml の rules (type = "Data") で読む: バイト列 */
  const data: ArrayBuffer;
  export default data;
}

/** 寝る形の WebSocket (Hibernation API) の 1 本 */
interface CfWebSocket {
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(v: unknown): void;
  deserializeAttachment(): unknown;
}
declare class WebSocketPair {
  0: CfWebSocket;
  1: CfWebSocket;
}
interface ResponseInit {
  webSocket?: CfWebSocket;
}
