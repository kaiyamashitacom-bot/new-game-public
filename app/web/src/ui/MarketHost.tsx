// 相場のパネルの窓口 (S4-11)。Worker / サーバーとのやりとりはここだけにして、App.tsx には開く・閉じるの数行だけ足す。
// 開くと { type: 'market', open: true } を送り、Worker (手元) かサーバーが 1 ゲーム日ごとに market を返す。
// 売り買いは sim の命令 buyShares・sellShares・setCapitalBlock。断られたら commandResult の理由をそのまま出す。
// 答えが 3 秒来ないとき (sim の相場が入っていない版・サーバーがまだ受けない) は、18 章の式で回した見本の数を「見本」と出す。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CountryView, UiCommand } from '../worker/protocol';
import type { SimClient } from '../store/simClient';
import type { ServerClient } from '../store/serverClient';
import { plain } from '@game/data';
import { MarketPanel } from './MarketPanel';
import { sampleMarket, type MarketView } from './market';

type Props = {
  client?: SimClient | ServerClient;
  /** 自分の国 */
  country: number;
  countries: CountryView[];
  tick: number;
  /** 帳簿のお金 (見本のときの使えるお金) */
  money?: number;
  debug?: boolean;
  onClose: () => void;
};

const KINDS = new Set(['buyShares', 'sellShares', 'setCapitalBlock']);

export function MarketHost({ client, country, countries, tick, money, debug, onClose }: Props) {
  const [live, setLive] = useState<MarketView | undefined>(undefined);
  const [late, setLate] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | undefined>();
  const pending = useRef<{ kind: string; text: string } | undefined>(undefined);
  // 見本は開いた時の世界で 1 度だけ作る (日が進むたびに作り直さない)
  const [openTick] = useState(tick);
  const sample = useMemo(
    () =>
      live || !late
        ? undefined
        : sampleMarket(
            country,
            countries.filter((c) => c.alive).map((c) => ({ id: c.id, name: c.name, color: c.color })),
            openTick,
            money ?? 24_600,
          ),
    [live, late, country, countries, openTick, money],
  );
  useEffect(() => {
    if (!client) return;
    const off = client.on((m) => {
      if (m.type === 'market') setLive(m.view.country === country ? m.view : undefined);
      else if (m.type === 'commandResult' && KINDS.has(m.kind)) {
        const p = pending.current?.kind === m.kind ? pending.current : undefined;
        pending.current = undefined;
        setResult({ ok: m.ok, text: m.ok ? (p?.text ?? '受け付けた') : `断られた: ${m.reason ?? '理由なし'}` });
      }
    });
    client.send({ type: 'market', open: true, dev: !!debug });
    const t = setTimeout(() => setLate(true), 3000);
    return () => {
      off();
      clearTimeout(t);
      client.send({ type: 'market', open: false });
    };
  }, [client, country, debug]);
  const send = useCallback(
    (cmd: UiCommand, text: string) => {
      pending.current = { kind: cmd.kind, text };
      setResult(undefined);
      client?.send({ type: 'command', cmd });
    },
    [client],
  );
  const onTrade = useCallback(
    (op: 'buy' | 'sell', share: number, count: number) => {
      if (!live) return setResult({ ok: false, text: '見本の数なので売り買いはできない (中身の入り待ち)' });
      const name = live.stocks.find((s) => s.id === share)?.name ?? '';
      send({ kind: op === 'buy' ? 'buyShares' : 'sellShares', share, count } as UiCommand, `${name}を ${count} 口${op === 'buy' ? '買った' : '売った'}`);
    },
    [live, send],
  );
  const onBlock = useCallback(
    (on: boolean) => {
      if (!live) return setResult({ ok: false, text: '見本の数なので封鎖はできない' });
      send({ kind: 'setCapitalBlock', on } as UiCommand, on ? '資本の封鎖を始めた (外国は自国の銘柄を新しく買えない)' : '資本の封鎖をやめた');
    },
    [live, send],
  );
  // 日が進んだら前の答えの字は消す (理由は押した銘柄の上に残り続けないように)
  const day = Math.floor(tick / plain.ticksPerDay);
  const dayRef = useRef(day);
  useEffect(() => {
    if (day !== dayRef.current) {
      dayRef.current = day;
      setResult(undefined);
    }
  }, [day]);
  return <MarketPanel view={live ?? sample} sample={!live && !!sample} onTrade={onTrade} onBlock={onBlock} result={result} onClose={onClose} debug={debug} />;
}
