// 招待・端末を足すリンクを貼って入る欄 (「まだ登録されていない」・断られた画面)。
// iPhone のホーム画面に追加したアプリは Safari と保存場所が別で鍵がないので、Safari 側で出したリンクをここに貼る。
import { useState } from 'react';
import { inviteFromText } from '../store/deviceKey';

export function JoinPaste({ onJoin }: { onJoin: (token: string) => void }) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const canPaste = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';
  const go = (s: string) => {
    const t = inviteFromText(s);
    if (!t) {
      setBad(true);
      return;
    }
    setBad(false);
    onJoin(t);
  };
  return (
    <div className="join-paste">
      <label className="small" htmlFor="join-link">
        招待・端末を足すリンクを貼る
      </label>
      <div className="admin-row">
        <input
          id="join-link"
          className="admin-input wide"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setBad(false);
          }}
          onKeyDown={(e) => e.key === 'Enter' && go(text)}
          placeholder="https://…#invite=… か add_…"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
      <div className="admin-row">
        {canPaste && (
          <button
            onClick={() => {
              navigator.clipboard
                .readText()
                .then((s) => {
                  setText(s);
                  go(s);
                })
                .catch(() => undefined);
            }}
          >
            貼り付け
          </button>
        )}
        <button className="primary" disabled={!text.trim()} onClick={() => go(text)}>
          入る
        </button>
      </div>
      {bad && <p className="small warn">リンクが読めません。招待 (inv_…) か端末を足すリンク (add_…) を丸ごと貼ってください</p>}
    </div>
  );
}
