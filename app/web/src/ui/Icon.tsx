// 画面のアイコン (assets/ui/*.svg、32×32・1 色。部隊の絵と同じく CSS の mask で使う)。色は親の字の色。
// アイコンだけのボタンには title (ホバー) と data-tip (長押し、tips.ts) で名前を出す。
import { maskStyle } from './unitIcons';

const URLS = import.meta.glob('../assets/ui/*.svg', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export type IconName =
  | 'home' | 'mil' | 'dip'
  | 'resource' | 'production' | 'build' | 'research' | 'market'
  | 'army' | 'sky' | 'supply'
  | 'diplomacy' | 'log' | 'range' | 'news' | 'save' | 'code' | 'settings' | 'admin' | 'sound'
  | 'move' | 'attack' | 'hold'
  | 'land' | 'sea' | 'ledger' | 'gov' | 'away' | 'auto' | 'nations' | 'council' | 'blueprint' | 'policy';

export function iconUrl(name: IconName): string | undefined {
  const k = Object.keys(URLS).find((p) => p.endsWith(`/${name}.svg`));
  return k ? URLS[k] : undefined;
}

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <i className="ic" aria-hidden="true" style={{ ...maskStyle(iconUrl(name), 'currentColor'), width: size, height: size }} />;
}

/** アイコン + 名前。名前は .ic-label (せまい所では CSS で隠し、title / data-tip で出す) */
export function IconLabel({ name, children, size }: { name: IconName; children: React.ReactNode; size?: number }) {
  return (
    <>
      <Icon name={name} size={size} />
      <span className="ic-label">{children}</span>
    </>
  );
}
