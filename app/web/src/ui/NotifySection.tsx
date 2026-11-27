// 設定の「通知」(Q9 ブラウザ通知)。許可は押したときだけ求める。種類ごとに入・切。iPhone はホーム画面に追加してから。
import { useEffect, useState } from 'react';
import { PUSH_KINDS, currentSubscription, keyBytes, loadKinds, pushSupport, registerWorker, saveKinds, type PushKind } from '../store/push';
import type { ToWorker } from '../worker/protocol';

type Props = {
  /** サーバーの通知の鍵 (undefined = 聞いている / null = サーバーに通知の送り口がまだない) */
  pushKey?: string | null;
  /** サーバーの購読の様子 (端末の数) */
  state?: { subscribed: number; kinds: string[] };
  send: (m: ToWorker) => void;
};

export function NotifySection({ pushKey, state, send }: Props) {
  const support = pushSupport();
  const [perm, setPerm] = useState<NotificationPermission | 'none'>(() => ('Notification' in window ? Notification.permission : 'none'));
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [kinds, setKinds] = useState<PushKind[]>(loadKinds);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    send({ type: 'push', op: 'key' });
    void currentSubscription().then(setSub);
  }, [send]);

  const start = async () => {
    setBusy(true);
    setMsg('');
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p !== 'granted') {
        setMsg(p === 'denied' ? '通知が断られています。ブラウザ (iPhone は 設定 → 通知) で このサイトの通知を許してから、もう一度押してください' : '許可されませんでした');
        return;
      }
      const reg = await registerWorker();
      if (!pushKey) {
        setMsg('この端末の許可は済みました。このサーバーは通知を送らないので、いまは「試しに出す」だけです');
        return;
      }
      const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) as BufferSource }));
      send({ type: 'push', op: 'subscribe', sub: s.toJSON(), kinds });
      setSub(s);
      setMsg('通知を受けるようにしました');
    } catch (e) {
      setMsg(`通知を始められない: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => undefined);
    send({ type: 'push', op: 'unsubscribe', endpoint });
    setSub(null);
    setMsg('この端末の通知をやめました');
  };

  const toggle = (k: PushKind) => {
    const next = kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k];
    setKinds(next);
    saveKinds(next);
    if (sub) send({ type: 'push', op: 'subscribe', sub: sub.toJSON(), kinds: next });
  };

  const tryOne = async () => {
    try {
      const reg = await registerWorker();
      await reg.showNotification('嵐の環', { body: '通知の試しです。留守のあいだに攻められたら、このように知らせます', tag: 'try', icon: 'icons/icon-192.png' });
    } catch (e) {
      setMsg(`試しを出せない: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <section className="admin-sec" aria-label="通知">
      <h3>通知</h3>
      <p className="small muted">画面を閉じているあいだに起きたことを、この端末に知らせます (外のサービス・お金なし)。端末ごとに決めます</p>
      {support === 'ios' ? (
        <div className="notify-ios small">
          <p>
            <b>iPhone・iPad は「ホーム画面に追加」すると通知を受けられます</b> (iOS 16.4 以降)。
          </p>
          <ol>
            <li>Safari の下の「共有」(□ と ↑) を押す</li>
            <li>「ホーム画面に追加」→「追加」</li>
            <li>ホーム画面の「嵐の環」から開き、ここ (設定 → 通知) で「通知を受ける」を押す</li>
          </ol>
          <p className="muted">追加したアプリは Safari と保存場所が別なので、はじめは入れません。先にこの Safari で「設定 → 端末を足すリンク」を出してコピーし、アプリの最初の画面に貼って入り直してください。</p>
        </div>
      ) : support === 'insecure' ? (
        <p className="small warn">通知は https (か localhost) のページだけで使えます</p>
      ) : support === 'none' ? (
        <p className="small warn">このブラウザは通知を受けられません</p>
      ) : (
        <>
          <p className="small">
            いま: <b>{sub ? '受けている' : perm === 'granted' ? '許可は済み・まだ受けていない' : perm === 'denied' ? '断られている' : '受けていない'}</b>
            {pushKey === null && <span className="muted"> (このサーバーは通知を送らない)</span>}
            {state && state.subscribed > 0 && <span className="muted"> (サーバー: {state.subscribed} 端末で受けている)</span>}
          </p>
          <div className="admin-row">
            {sub ? (
              <button onClick={() => void stop()}>この端末の通知をやめる</button>
            ) : (
              <button className="primary" disabled={busy} onClick={() => void start()}>
                通知を受ける
              </button>
            )}
            {perm === 'granted' && (
              <button className="small-btn" onClick={() => void tryOne()}>
                試しに出す
              </button>
            )}
            {sub && (
              <button className="small-btn" onClick={() => send({ type: 'push', op: 'test' })}>
                サーバーから試しを送る
              </button>
            )}
          </div>
        </>
      )}
      {msg && <p className="small">{msg}</p>}
      <div className="notify-kinds">
        {PUSH_KINDS.map((k) => (
          <label key={k.key} className="notify-kind small">
            <input type="checkbox" checked={kinds.includes(k.key)} onChange={() => toggle(k.key)} />
            {k.name}
          </label>
        ))}
      </div>
    </section>
  );
}
