// ギフトコード (GAME_RULES 20 章、STAGE3 S3-05 の 3a)。コードの表はサーバーの保存に置く (sim の外・指紋に入らない)。
// sim はコードの文字を見ない: サーバーが確かめてから redeemGift を role 付きで命令の記録に入れる。
// 3a は開発用のログインの管理する人 (main.local.ts の --admin) で試す。本番の管理する人は Q29 のあと (3b)。

/** 管理する人だけの「最強」のコード → pack (大文字小文字は区別しない) */
export const ADMIN_PACKS: Record<string, string> = {
  SAIKYO: 'saikyo',
  SHIGEN: 'shigen',
  KENKYU: 'kenkyu',
  BUTAI: 'butai',
  MAMORI: 'mamori',
  KENSETSU: 'kensetsu',
  ANTEI: 'antei',
  KAIJO: 'kaijo',
  KENSETSUKAIJO: 'kensetsuKaijo',
  KENKYUKAIJO: 'kenkyuKaijo',
  // 11/19 ユーザー「新たなギフトコードの内容を入れて」: 補給・結束・建設の完成・人口と人手・灰燼弾 100 発、特別 = 5 つ全部
  HOKYU: 'hokyu',
  KESSOKU: 'kessoku',
  KANSEI: 'kansei',
  JINKO: 'jinko',
  KAKU: 'kaku',
  TOKUBETSU: 'tokubetsu',
  // 11/20 ユーザー「反乱軍を消すギフト」「反乱に占領された土地も」
  HANRAN: 'hanran',
  // 日本語でも打てる (11/13 ユーザーが「最強」と打って断られた)
  最強: 'saikyo',
  さいきょう: 'saikyo',
  サイキョウ: 'saikyo',
  資源: 'shigen',
  しげん: 'shigen',
  研究: 'kenkyu',
  けんきゅう: 'kenkyu',
  部隊: 'butai',
  ぶたい: 'butai',
  守り: 'mamori',
  まもり: 'mamori',
  安定: 'antei',
  あんてい: 'antei',
  安定度: 'antei',
  あんていど: 'antei',
  建設: 'kensetsu',
  けんせつ: 'kensetsu',
  建築: 'kensetsu',
  けんちく: 'kensetsu',
  解除: 'kaijo',
  かいじょ: 'kaijo',
  建設解除: 'kensetsuKaijo',
  けんせつかいじょ: 'kensetsuKaijo',
  研究解除: 'kenkyuKaijo',
  けんきゅうかいじょ: 'kenkyuKaijo',
  補給: 'hokyu',
  ほきゅう: 'hokyu',
  結束: 'kessoku',
  けっそく: 'kessoku',
  完成: 'kansei',
  かんせい: 'kansei',
  建設完成: 'kansei',
  けんせつかんせい: 'kansei',
  人口: 'jinko',
  じんこう: 'jinko',
  人手: 'jinko',
  ひとで: 'jinko',
  核: 'kaku',
  かく: 'kaku',
  核爆弾: 'kaku',
  かくばくだん: 'kaku',
  灰燼弾: 'kaku',
  かいじんだん: 'kaku',
  特別: 'tokubetsu',
  とくべつ: 'tokubetsu',
  天焼弾: 'kaku',
  てんしょうだん: 'kaku',
  水爆: 'kaku',
  すいばく: 'kaku',
  反乱: 'hanran',
  はんらん: 'hanran',
  反乱軍: 'hanran',
  はんらんぐん: 'hanran',
};

/** 配る用のコードに入れられる品 (中身のくわしい形は sim の redeemGift が決める。サーバーは品の名前と数だけ見る) */
export const FRIEND_ITEMS = new Set(['support', 'research', 'units', 'defense']);

export type FriendPack = { items: { item: string; [k: string]: unknown }[] };

export type GiftCode = {
  codeId: number;
  code: string;
  name: string;
  pack: FriendPack;
  /** 使う期限 (現実の時刻 ms)。null = なし */
  expiresAt: number | null;
  createdAt: number;
  revoked: boolean;
  used?: { player: string; country: number; at: number; tick: number };
};

/** 読みまちがえやすい字 (0 O 1 I L) を除いた 31 字 */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** 10 文字のコード (サーバーの乱数。Node・ブラウザ・Workers の crypto) */
export function newCode(): string {
  const a = new Uint32Array(10);
  globalThis.crypto.getRandomValues(a);
  return [...a].map((x) => ALPHABET[x % ALPHABET.length]).join('');
}

export function normalizeCode(s: unknown): string {
  return typeof s === 'string' ? s.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase() : '';
}

/** 品ごとの選び (sim の redeemGift と同じ。dev-sim/API_STAGE2.md 15 章)。だめなら理由 */
function checkItem(it: { item: string; [k: string]: unknown }): string | null {
  switch (it.item) {
    case 'support':
      return it.days === 30 || it.days === 60 ? null : '後押しの日数は 30 か 60';
    case 'research':
      return it.mode === 'a' || it.mode === 'b' ? null : '研究の品は a か b';
    case 'units':
      if (it.unit !== 'infantry' && it.unit !== 'mediumTank') return '部隊は 歩兵 か 中戦車';
      return it.count === 1 || it.count === 2 ? null : '部隊の数は 1 か 2';
    case 'defense':
      return typeof it.protect === 'boolean' ? null : '守りの品は protect (はい・いいえ) を選ぶ';
  }
  return '入れられない品';
}

/** 配る用の中身の確かめ (1〜4 品、知っている品だけ、同じ品は 1 つ、品ごとの選び) */
export function checkFriendPack(p: unknown): string | null {
  const items = (p as FriendPack | undefined)?.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 4) return '品は 1〜4 つ';
  const seen = new Set<string>();
  for (const it of items) {
    if (!it || typeof it.item !== 'string' || !FRIEND_ITEMS.has(it.item)) return '入れられない品';
    if (seen.has(it.item)) return '同じ品が 2 つ';
    seen.add(it.item);
    const why = checkItem(it);
    if (why) return why;
  }
  return null;
}

/** 使えるかの確かめ (ある・取り消していない・使われていない・期限の中) */
export function cannotRedeem(
  g: GiftCode | undefined,
  now: number,
): 'badCode' | 'codeUsed' | 'codeExpired' | null {
  if (!g || g.revoked) return 'badCode';
  if (g.used) return 'codeUsed';
  if (g.expiresAt !== null && now > g.expiresAt) return 'codeExpired';
  return null;
}
