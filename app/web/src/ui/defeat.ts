// 負けの画面を出すかどうか (11/16 ユーザー「直して選択画面がない」)。
// 国の一覧の isPlayer は「自分の国」(サーバーでは serverClient が welcome の国だけを true にする)。
// 滅んだ瞬間を見ていなくても (見ていない間に滅んで、開き直した・つなぎ直した)、自分の国が滅んでいれば出す
type C = { id: number; isPlayer: boolean; alive: boolean; name: string };

/** 自分の国が滅んでいれば、その国 (負けの画面に名前を出す)。生きている・国がまだないなら undefined */
export function fallenMine<T extends C>(list: readonly T[]): T | undefined {
  const mine = list.find((c) => c.isPlayer);
  return mine && !mine.alive ? mine : undefined;
}

/** 「player」(この国で遊ぶ) の知らせで遊ぶ画面へ移ってよいか。つないだときに届く「滅んだ自分の国」は除く */
export function canEnterAs(list: readonly C[], country: number): boolean {
  return list.find((c) => c.id === country)?.alive !== false;
}
