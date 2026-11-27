// メニューを 3 つにまとめる (ユーザー 11/16): 「内政」「軍事」「外交・情報」。押すと中の項目が開く。
// 置き場所は 2 つ: bar = 上の帯の下の右 (スマホ縦・PC)、round = 左下の丸いボタン (スマホ横)。中身は同じ。
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icon';

export type MenuItem = {
  key: string;
  label: string;
  icon: IconName;
  /** いま開いている・入っている */
  on?: boolean;
  /** 届いた物の数など */
  badge?: number;
  /** ホバーで出す説明 */
  hint?: string;
  onClick: () => void;
};
export type MenuGroupKey = 'home' | 'mil' | 'dip';
export type MenuGroup = { key: MenuGroupKey; label: string; icon: IconName; items: MenuItem[]; note?: string };

type Props = { groups: MenuGroup[]; variant: 'bar' | 'round' };

export function MainMenu({ groups, variant }: Props) {
  const [open, setOpen] = useState<MenuGroupKey | undefined>();
  const root = useRef<HTMLDivElement>(null);

  // 外を押したら・Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(undefined);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(undefined);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={`mm mm-${variant}`} role="group" aria-label="メニュー">
      {groups
        .filter((g) => g.items.length > 0)
        .map((g) => {
          const badge = g.items.reduce((a, it) => a + (it.badge ?? 0), 0);
          const anyOn = g.items.some((it) => it.on);
          const isOpen = open === g.key;
          return (
            <div key={g.key} className="mm-slot">
              <button
                className={`mm-group ${isOpen ? 'open' : ''} ${anyOn ? 'has-on' : ''}`}
                data-group={g.key}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                aria-label={`${g.label}${badge ? ` (届いた ${badge})` : ''}`}
                title={g.label}
                data-tip={g.label}
                onClick={() => setOpen(isOpen ? undefined : g.key)}
              >
                <Icon name={g.icon} size={22} />
                <span className="mm-name">{g.label}</span>
                {badge > 0 && !isOpen && <span className="mm-badge">{Math.min(99, badge)}</span>}
              </button>
              {isOpen && (
                <div className="mm-pop" role="menu" aria-label={g.label}>
                  <p className="mm-title">{g.label}</p>
                  {g.items.map((it) => (
                    <button
                      key={it.key}
                      role="menuitem"
                      className={`mm-item ${it.on ? 'on' : ''}`}
                      title={it.hint}
                      aria-pressed={it.on}
                      onClick={() => {
                        setOpen(undefined);
                        it.onClick();
                      }}
                    >
                      <Icon name={it.icon} size={20} />
                      <span className="mm-item-name">{it.label}</span>
                      {!!it.badge && <span className="mm-badge in">{Math.min(99, it.badge)}</span>}
                    </button>
                  ))}
                  {g.note && <p className="mm-note muted small">{g.note}</p>}
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}
