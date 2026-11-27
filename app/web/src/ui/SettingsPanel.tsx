// 設定 (サーバーの世界)。端末 (Q11): 自分の端末の一覧と「端末を足すリンクを出す」(15 分・1 回きり。前の 1 本は取り消される)。
// 通知 (Q9) は NotifySection。
import { useEffect, useState, type ReactNode } from 'react';
import { inviteLink } from '../store/deviceKey';
import type { DeviceView, NewLinkView, ToWorker } from '../worker/protocol';
import { CopyLink, realTime } from './AdminScreen';
import { OrientationSetting } from './OrientationSetting';
import { NotifySection } from './NotifySection';

type Props = {
  devices?: { devices: DeviceView[]; current?: string };
  link?: NewLinkView;
  pushKey?: string | null;
  pushState?: { subscribed: number; kinds: string[] };
  /** 開発用のログインで入っている (端末の鍵がない) */
  devLogin: boolean;
  send: (m: ToWorker) => void;
  onClose: () => void;
  children?: ReactNode;
};

export function SettingsPanel({ devices, link, pushKey, pushState, devLogin, send, onClose, children }: Props) {
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    send({ type: 'device', op: 'list' });
  }, [send]);
  const live = link && link.expiresAt > Date.now();
  return (
    <div className="news admin" role="dialog" aria-label="設定">
      <header className="news-bar">
        <button className="icon-btn" onClick={onClose} aria-label="閉じる">
          ×
        </button>
        <h2 className="admin-title">設定</h2>
      </header>
      <div className="news-body admin-body">
        <OrientationSetting />
        <section className="admin-sec" aria-label="端末">
          <h3>端末</h3>
          {devLogin ? (
            <p className="small muted">開発用のログイン (名前だけ) で入っています。端末の鍵は招待のリンクで入ったときだけ</p>
          ) : !devices ? (
            <p className="small muted">端末の一覧を聞いている…</p>
          ) : (
            <ul className="admin-list">
              {devices.devices.map((d, i) => (
                <li key={d.id}>
                  <span className="admin-snap">
                    <b>
                      端末 {i + 1}
                      {d.id === devices.current ? ' (この端末)' : ''}
                    </b>
                    <span className="small muted">
                      {d.via === 'invite' ? '招待で登録' : 'リンクで足した'}・{realTime(d.addedAt)}・最後につないだ {realTime(d.lastSeenAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h3>端末を足す</h3>
          <p className="small muted">スマホと PC など、同じ国をほかの端末でも遊べます (10 台まで)。リンクは 15 分・1 回きり。出し直すと前のリンクは使えなくなります。足したい端末でリンクを開いてください。</p>
          <div className="admin-row">
            <button
              disabled={devLogin}
              onClick={() => {
                setAsked(true);
                send({ type: 'device', op: 'addLink' });
              }}
            >
              端末を足すリンクを出す
            </button>
          </div>
          {asked && live && link && (
            <>
              <CopyLink url={inviteLink(link.token, location.href)} />
              <p className="small muted">{realTime(link.expiresAt)} まで。このリンクはいまだけ表示します (サーバーには残りません)</p>
            </>
          )}
        </section>
        <NotifySection pushKey={pushKey} state={pushState} send={send} />
        {children}
      </div>
    </div>
  );
}
