// 置き場所に左右されない Codec (Q10 Cloudflare。手元の Node でも動く)。写しは自前のバイト列 (pack.ts)、
// 圧縮は CompressionStream (非同期)。同期の gzip はないので、送る 1 通は圧縮しない (wire の先頭 0)。サーバー部
import type { Codec } from './ports';
import { packWorld, unpackWorld } from './pack';

async function through(b: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const s = new Blob([b as BlobPart]).stream().pipeThrough(t);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export const gzipAsync = (b: Uint8Array) => through(b, new CompressionStream('gzip'));
export const gunzipAsync = (b: Uint8Array) => through(b, new DecompressionStream('gzip'));

export const webCodec: Codec = {
  encodeWorld: packWorld,
  decodeWorld: unpackWorld,
  gzipAsync,
};
