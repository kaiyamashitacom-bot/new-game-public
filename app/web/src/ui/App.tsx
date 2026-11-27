// 画面のいちばん外側。地図を全面に置き、その上にパネルを重ねる。
import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPane } from './MapPane';
import { MainMenu, type MenuGroup } from './MainMenu';
import { FxOverlay } from './FxOverlay';
import { FeedbackPanel } from './FeedbackPanel';
import { handleBattles, handleLog, orderSound, resetFeedback, setLocator } from './feedback';
import { installButtonSound, play } from './sound';
import { BGM_CREDIT, BGM_SITE, installBgm } from './bgm';
import { installTips } from './tips';
import { Icon } from './Icon';
import './menu.css';
import { cellCenter } from '../map/hexMath';
import { UnitPanel } from './UnitPanel';
import { CellPanel } from './CellPanel';
import { OrderRing, type RingOrder } from './OrderRing';
import { BattlePanel } from './BattlePanel';
import { LogPanel, isMajor } from './LogPanel';
import { DefeatScreen } from './DefeatScreen';
import { canEnterAs, fallenMine } from './defeat';
import { TopBar } from './TopBar';
import { ResearchScreen, type ResearchData } from './ResearchScreen';
import { PolicyScreen, policyLine } from './PolicyScreen';
import type { PolicyView } from '@game/sim';
import { RefitSection } from './RefitSection';
import { NavalPanel, type NavalPick } from './NavalPanel';
import { SkyPanel } from './SkyPanel';
import { ArmyPanel, type ArmyTab } from './ArmyPanel';
import { SkyLayer, type SkyData } from '../map/SkyLayer';
import { StrikeAnimLayer } from '../map/StrikeAnimLayer';
import { CHUNK_STRIDE } from '../worker/protocol';
import { NavalLayer, type ShipMark, type WingMark, type ZoneMark } from '../map/NavalLayer';
import { SeaLaneLayer, airLanePoints, laneState, type LaneMark } from '../map/SeaLaneLayer';
import { SeaLanePanel, laneKey } from './SeaLanePanel';
import { AirLanePanel, airLaneKey } from './AirLanePanel';
import { SeaControlLayer } from '../map/SeaControlLayer';
import { SeaControlCard } from './SeaControlCard';
import type { SeaZoneView } from '@game/sim';
import type { DesignPreview, Edition, HistoryYear } from '@game/sim';
import { NewspaperPanel } from './NewspaperPanel';
import { MarketHost } from './MarketHost';
import { Stage5Host } from './Stage5Host';
import { ChatHost } from './ChatHost';
import { DiploHost } from './DiploHost';
import { AutoMarkLayer } from '../map/AutoMarkLayer';
import { DelegateLayer } from '../map/DelegateLayer';
import { EventLayer } from '../map/EventLayer';
import { WmdConfirm } from './WmdBox';
import { AdminScreen, RedeemRow, type AdminTab } from './AdminScreen';
/** 灰燼弾の記録 (保有・迎撃・使用) のうち「使用」(sim の newsKindOf と同じ見分け) */
const wmdUsed = (e: { kind: string; text: string }) => e.kind === 'wmd' && e.text.includes('使用');
/** 地図に印を出す世界の記録の種類 (2b) */
const EVENT_KINDS = new Set(['navalBattle', 'sunk', 'landing', 'bombing', 'missile', 'wmd']);
import { DelegateSection, type DelegateCmd } from './DelegateSection';
import { LedgerPanel, ProdTab, type LedgerTab, ResStrip, type ProdEstimate, type ProdJob } from './LedgerPanel';
import { BuildSection, type Placing } from './BuildSection';
import { sampleLedger } from './ledger';
import { SplashFrame, StartScreen, useIntro } from './StartScreen';
import { FoundScreen, type ColorChoice, type FoundingSite, type SpotCheck } from './FoundScreen';
import { MS_PER_TICK_AT_X1, type Speed } from './calendar';
import zones from '@game/data/world/zones.json';
import { found, plain, unitDefs, wmdTable, worldHeritage, worldMeta, type WorldHeritage } from '@game/data';
import type { CellRef, MapView } from '../map/MapView';
import { applyCapitalMoves, applyCountryColors, applyFoundMask, applyMap, applyOwnership, applyPlaceNames, applySupply, hexToColRow, refreshLabels } from '../map/applyMap';
import { PreviewLayer } from '../map/PreviewLayer';
import { PathLayer, type PathLine } from '../map/PathLayer';
import { LabelLayer } from '../map/LabelLayer';
import { UnitLayer, domainOfKey, type Rel, type UnitView } from '../map/UnitLayer';
import { SummaryLayer } from '../map/SummaryLayer';
import { BattleLayer } from '../map/BattleLayer';
import { InfraLayer } from '../map/InfraLayer';
import { ResourceLayer } from '../map/ResourceLayer';
import { ResourcePanel } from './ResourcePanel';
import { TroubleStrip } from './TroubleStrip';
import type { RelState } from './diplo';
import { RelationKey } from './RelationKey';
import { troublesOf, type Trouble } from './troubles';
import { PlacementLayer } from '../map/PlacementLayer';
import { DepotLayer } from '../map/DepotLayer';
import { ExclaveLayer } from '../map/ExclaveLayer';
import { DiploLayer } from '../map/DiploLayer';
import { HeritageLayer } from '../map/HeritageLayer';
import { HeritageBox, HeritageList, heritageAt } from './Heritage';
import { realSpan, setClock } from './timeText';
import { JobLayer } from '../map/JobLayer';
import { TraceBar } from './TraceBar';
import { AwaySection, type AwayTarget } from './AwaySection';
import { claimPlay } from './tabLock';
import { SimClient } from '../store/simClient';
import { ServerClient, type NetState } from '../store/serverClient';
import { readInvite } from '../store/deviceKey';
import { SettingsPanel } from './SettingsPanel';
import { JoinPaste } from './JoinPaste';
import { BuildMenu } from './BuildMenu';
import { RotateHint } from './RotateHint';
import { OrientationSetting } from './OrientationSetting';
import { traceName } from './TraceBar';

/**
 * ?server=1 でサーバーにつなぐ (段階 3a)。server=ws://… で行き先を変えられる。入り方 (Q11): 端末に残した鍵 → なければ
 * アドレスの #invite=… (招待・端末を足すリンク。読んだらアドレスから消す) → なければ開発用の ?name=… (手元だけ)
 */
const SERVER = (() => {
  const q = new URLSearchParams(location.search);
  // Cloudflare の組み立て (VITE_SERVER=same) は ?server なしでも、画面と同じ出どころの /ws につなぐ (サーバー部)
  const s = q.get('server') ?? (import.meta.env.VITE_SERVER === 'same' ? 'same' : null);
  if (!s) return undefined;
  const wsProto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = s.startsWith('ws')
    ? s
    : s === 'same'
      ? `${wsProto}://${location.host}/ws`
      : `${wsProto}://${location.hostname}:8787/ws`;
  const invite = readInvite(location.hash);
  if (invite) history.replaceState(null, '', location.pathname + location.search);
  return { url, name: q.get('name') || undefined, invite };
})();
import type { AdminStateView, DeviceView, GiftCodeView, LinkRowView, NewLinkView, PersonRowView, ToWorker, AwayOrderView, AwayStateView, BattleInfo, BattleView, BuildJobView, BuildOpt, BuildPace, DepotView, CountryView, FromWorker, LedgerView, LogView, RefitOption, SeaLaneMsg, AirLaneMsg, ShipView, WingView, ArmyUnitView, AirFightView, FormationView, OrbitView, SatPublicView, IcbmFlightView, TraceMode, TracePlan, UiCommand, UnitInfo } from '../worker/protocol';
import { bigNum } from './numText';

type MapMsg = Extract<FromWorker, { type: 'map' }>;

type Phase = 'start' | 'found' | 'play' | 'defeat';


/** はじめの持ち物の文 (STAGE1 1.5 章)。領土の広さと保護の週は data/found.json から。部隊の内わけは STAGE1 の表 */
const STARTING_KIT = `はじめの持ち物: 領土 最大 ${3 * found.radius * (found.radius + 1) + 1} マス / 首都 1・町 2 / 部隊は場所の危なさで変わる (場所を選ぶと出る) / 建国の保護 ${Math.round(found.protectionDays / 30)} か月`;


/** 開発用の道具を出すか: 開発用の画面か、URL に ?debug=1 (検証部が本番の組み立てで使う) */
const DEV_TOOLS = import.meta.env.DEV || new URLSearchParams(location.search).has('debug');
/** ギフトの欄 (S2-38) は公開の組み立て (VITE_PUBLIC=1) には入れない (検証部 G3。組み立てのときに消える形で書く) */
const GIFT_TOOLS = import.meta.env.VITE_PUBLIC !== '1';


/** 世界遺産 (S5-08) の地図の印 (場所と名前は @game/data の worldHeritage) */
const heritageMarks = () => worldHeritage.map((s) => ({ id: s.id, kind: s.kind, name: s.name, col: s.q, row: s.r }));
/** 本物の地図 (区画 25 × 25 で行 500・列 1000 以上) か。試しの小さい地図には世界遺産がない */
const isRealMap = (chunkRows: number, chunkCols: number) => chunkRows * 25 === worldMeta.height && chunkCols * 25 >= worldMeta.width;

export function App() {
  const viewRef = useRef<MapView | undefined>(undefined);
  const mapRef = useRef<MapMsg | undefined>(undefined);
  const clientRef = useRef<SimClient | ServerClient | undefined>(undefined);
  const [net, setNet] = useState<NetState | undefined>();
  const labelsRef = useRef<LabelLayer | undefined>(undefined);
  const unitLayerRef = useRef<UnitLayer | undefined>(undefined);
  const unitsRef = useRef<Map<number, UnitInfo>>(new Map());
  const summaryRef = useRef<SummaryLayer | undefined>(undefined);
  const summaryData = useRef<Int32Array | undefined>(undefined);
  const countriesRef = useRef<CountryView[]>([]);
  const battleLayerRef = useRef<BattleLayer | undefined>(undefined);
  const battlesRef = useRef<BattleView[]>([]);
  const [battle, setBattle] = useState<{ id: number; info: BattleInfo | undefined } | undefined>();
  const battleIdRef = useRef<number | undefined>(undefined);
  const [countries, setCountriesState] = useState<CountryView[]>([]);
  const [selected, setSelected] = useState<CellRef | undefined>();
  const [selectedUnits, setSelectedUnits] = useState<number[]>([]);
  const [unitsVersion, setUnitsVersion] = useState(0);
  const [status, setStatus] = useState('');
  /** 同じ端末のほかのタブ: other = ほかのタブで遊んでいる (このタブは保存しない)、lost = ほかのタブに移った */
  const [tabState, setTabState] = useState<'ok' | 'other' | 'lost'>('ok');
  const onTabLost = useCallback(() => {
    setTabState('lost');
    clientRef.current?.send({ type: 'autoSave', on: false });
    clientRef.current?.send({ type: 'setSpeed', speed: 0 });
  }, []);
  useEffect(() => {
    if (SERVER) return; // サーバーでは手元に保存しないので取り合わない
    void claimPlay(false, onTabLost).then((ok) => {
      if (ok) return;
      setTabState('other');
      clientRef.current?.send({ type: 'autoSave', on: false });
    });
  }, [onTabLost]);
  const playHere = useCallback(() => {
    void claimPlay(true, onTabLost).then((ok) => {
      if (!ok) return;
      setTabState('ok');
      clientRef.current?.send({ type: 'autoSave', on: true });
      // 前のタブが書いた保存を「続きから」に出し直す (検証部 C2)
      clientRef.current?.send({ type: 'saveInfo' });
    });
  }, [onTabLost]);
  const [stats, setStats] = useState('');
  const [tick, setTick] = useState(0);
  const [speed, setSpeedState] = useState(0);
  const stepMsRef = useRef(0);
  /** 調べる用の表示 (検証部 R7)。開発用の画面ではいつも、本番では ?debug=1 か「\`」キーで出す */
  const [debugOn, setDebugOn] = useState(DEV_TOOLS);
  const viewChunksRef = useRef(0);
  const summaryCountRef = useRef(0);
  const tickRef = useRef(0);
  const [tension, setTension] = useState<number | undefined>();
  const [logOpen, setLogOpen] = useState(false);
  /** 世界遺産 (S5-08): 本物の地図か (試しの小さい地図にはない)・一覧を開いているか */
  const [heritageOn, setHeritageOn] = useState(false);
  const [heritageOpen, setHeritageOpen] = useState(false);
  const heritageLayerRef = useRef<HeritageLayer | undefined>(undefined);
  /** 世界遺産のいまの持ち主 (地図の持ち主の層。Worker でもサーバーでも地図と一緒に届く) */
  const heritageOwnerOf = useCallback((s: WorldHeritage) => {
    const v = viewRef.current;
    const at = v?.atlas.cellAt(s.q, s.r);
    return (at && v?.atlas.valuesAt(at.chunkId, at.local)?.owner) || 0;
  }, []);
  /** 自分の国の帳簿 (段階 2、S2-11) と、そのパネルを開いているか */
  const [ledger, setLedger] = useState<LedgerView | undefined>(undefined);
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>('ledger');
  const autoMarkRef = useRef<AutoMarkLayer | undefined>(undefined);
  const delegateLayerRef = useRef<DelegateLayer | undefined>(undefined);
  const delegateKeyRef = useRef('');
  // 海・空の戦いの印・爆撃の跡・荒れ地 (S2-26・S2-29)
  const eventLayerRef = useRef<EventLayer | undefined>(undefined);
  const eventsRef = useRef<{ hex: number; kind: string; tick: number }[]>([]);
  const wastesRef = useRef<{ hex: number; share: number }[]>([]);
  // 霧: 見えるマス (区画ごと) と、最後に見た敵 (S2-31)
  const fogRef = useRef(new Map<number, Uint8Array>());
  const fogOnRef = useRef(false);
  const ghostsRef = useRef(new Map<number, { u: UnitInfo; tick: number }>());
  // 灰燼弾を使う流れ (1 段目の確認 → 地図で狙う → 2 段目) と、使われたあとに一度だけ白く薄れる
  const [wmdUse, setWmdUse] = useState<{ step: 1 | 2; carrier: number; target?: number; reason?: string | null; heavy?: boolean } | undefined>();
  const wmdCarrierRef = useRef<number | undefined>(undefined);
  const wmdHeavyRef = useRef(false); // 天焼弾を使う (11/20)
  const [wmdFade, setWmdFade] = useState(0);
  /** 管理の画面 (S3-05)。サーバーの世界は adminState が届いた人 (管理する人) だけ、手元は開発用のギフトのタブだけ */
  const [adminOpen, setAdminOpen] = useState<AdminTab | undefined>();
  const [adminState, setAdminState] = useState<AdminStateView | undefined>();
  const [gifts, setGifts] = useState<GiftCodeView[] | undefined>();
  /** 管理の画面・コードの欄に出す 1 行 (サーバーの断りの理由とコードの結果だけ) */
  const [adminNote, setAdminNote] = useState('');
  /** サーバーの世界の速さ (×1 でないとき上の帯に印) */
  const [worldSpeed, setWorldSpeed] = useState(1);
  // 刻み 1 つの現実の長さ (着弾の動きの滑らかさ用。止めている手元の世界では動きも止まる)
  const msPerTickNow = SERVER ? MS_PER_TICK_AT_X1 / (worldSpeed || 1) : speed > 0 ? MS_PER_TICK_AT_X1 / speed : 1e9;
  /** 入り方 (Q11): 招待のリンクを開いて登録を押す前か / 登録した名前、遊ぶ人の一覧 (管理)、作ったリンク (鍵はこのときだけ) */
  const [joinWait, setJoinWait] = useState(!!SERVER?.invite);
  // サーバーの世界は、タイトル画面で押してからつなぎ始める (11/16 ユーザー「タイトル画面出してから押してから接続スタート」)。招待のリンクは「この端末を登録する」がその代わり
  const [titleWait, setTitleWait] = useState(!!SERVER && !SERVER.invite);
  /** 貼って入るリンク (ホーム画面のアプリ用)。「この端末を登録する」でこの鍵で入る */
  const [pastedInvite, setPastedInvite] = useState<string | undefined>();
  const pasteJoin = (t: string) => {
    setPastedInvite(t);
    setJoinWait(true);
  };
  const [registered, setRegistered] = useState<string | undefined>();
  const [people, setPeople] = useState<{ people: PersonRowView[]; links: LinkRowView[] } | undefined>();
  const [newInvite, setNewInvite] = useState<NewLinkView | undefined>();
  const [myDevices, setMyDevices] = useState<{ devices: DeviceView[]; current?: string } | undefined>();
  const [deviceLink, setDeviceLink] = useState<NewLinkView | undefined>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 建築のメニュー (11/13 00:1x)。fromMenu = なぞる形をメニューから始めた (建てたあともそのまま続ける)。lastBatch = さっきまとめて置いた物 */
  const [buildMenuOpen, setBuildMenuOpen] = useState(false);
  const fromMenuRef = useRef(false);
  /** 世界をリセットを送った時刻 (新しい世界の地図が来たら「新しい世界ができました」。来なければ断りの一言) */
  const resetSentRef = useRef(0);
  /** 画面の上に出す一言 (押すか 10 秒で消える) */
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 10000);
    return () => window.clearTimeout(t);
  }, [notice]);
  /** 押し直して外したマス (同じ指の動き・離すときに足し直さない) */
  const unpickedRef = useRef<number | undefined>(undefined);
  const [lastBatch, setLastBatch] = useState<{ name: string; key: string; hexes: number[] } | undefined>();
  const [pushKey, setPushKey] = useState<string | null | undefined>();
  const [pushState, setPushState] = useState<{ subscribed: number; kinds: string[] } | undefined>();
  /** 遊ぶ人の「コードを使う」の欄 (サーバーの世界) */
  const [redeemOpen, setRedeemOpen] = useState(false);
  const devNewsFromRef = useRef<number | undefined>(undefined);
  const [replayFrame, setReplayFrame] = useState<{ day: number; date: string; headline?: string; paused?: boolean } | undefined>();
  const [adminLog, setAdminLog] = useState<{ tick: number; nation: number; code: string; result: string }[]>([]);
  const delegatePendingRef = useRef<{ ids: number[]; cmd: DelegateCmd } | undefined>(undefined);
  /** 建設 (S2-12): 選んだマスの建てられる物と、自分の国の建設の列 */
  const [buildOpts, setBuildOpts] = useState<{ hex: number; buildings: BuildOpt[]; forts: BuildOpt[]; ammoShare?: number; tower?: { radius: number; built: boolean }; place?: { name: string; site: number; isCapital: boolean; moveBlock: string | null } } | undefined>();
  const [spawn, setSpawn] = useState<{ sites: { hex: number; name: string }[]; defaultSpawn?: number }>();
  /** 自国の補給の拠点 (補給の重ね表示のあいだだけ届く) */
  const [depots, setDepots] = useState<DepotView[]>([]);
  const depotRef = useRef<DepotLayer | undefined>(undefined);
  const exclaveRef = useRef<ExclaveLayer | undefined>(undefined);
  // 外交 (段階 4 S4-13): 画面・届いた提案の数・地図の印 (非武装の帯・組み立て中の条項のマス)・マスを選ぶ間の押し先
  const [diploOpen, setDiploOpen] = useState(false);
  const [diploCount, setDiploCount] = useState(0);
  const diploLayerRef = useRef<DiploLayer | undefined>(undefined);
  const diploPickRef = useRef<((hex: number) => void) | undefined>(undefined);
  // 海と空 (段階 2b S2-26)
  const navalLayerRef = useRef<NavalLayer | undefined>(undefined);
  const navalRef = useRef<{ ships: ShipView[]; wings: WingView[]; zones: { zone: number; control: number }[]; fights?: AirFightView[]; formations?: FormationView[]; orbit?: OrbitView; sats?: SatPublicView[]; icbms?: IcbmFlightView[]; seaZones?: SeaZoneView[] }>({ ships: [], wings: [], zones: [] });
  // 制海の重ね表示 (S6-01): 区画を自国の制海で塗る。押した区画の点と制海
  const [seaOn, setSeaOn] = useState(false);
  const seaOnRef = useRef(seaOn);
  seaOnRef.current = seaOn;
  const [seaPick, setSeaPick] = useState<number | undefined>();
  const seaLayerRef = useRef<SeaControlLayer | undefined>(undefined);
  /** 大陸間弾道ミサイルの的を地図で選んだあとの確かめ (S2-39) */
  const [icbmAsk, setIcbmAsk] = useState<{ site: number; target: number; wmd: number; heavy?: number } | undefined>();
  // 上空モード (11/13): 地上を沈めて、空域・任務の道すじ・空中戦を出す。パネルで編隊・任務
  const [skyOn, setSkyOn] = useState(false);
  // 軍隊の欄 (11/13): 開いているあいだ自国の陸の部隊の全部が armyList で届く
  const [armyOpen, setArmyOpen] = useState(false);
  const [armyUnits, setArmyUnits] = useState<ArmyUnitView[] | undefined>();
  const [armyTab, setArmyTab] = useState<ArmyTab | undefined>();
  const skyOnRef = useRef(skyOn);
  skyOnRef.current = skyOn;
  const skyLayerRef = useRef<SkyLayer | undefined>(undefined);
  /** 大陸間弾道ミサイル・灰燼弾の飛ぶ様子と着弾 (11/13) */
  const strikeAnimRef = useRef<StrikeAnimLayer | undefined>(undefined);
  const msPerTickRef = useRef(5000);
  msPerTickRef.current = msPerTickNow;
  const [naval, setNaval] = useState(navalRef.current);
  // 海の道 (11/16): 線の一覧と、押して選んだ線 (添字)
  const seaLaneLayerRef = useRef<SeaLaneLayer | undefined>(undefined);
  const lanesRef = useRef<SeaLaneMsg[]>([]);
  const [laneSel, setLaneSel] = useState<string | undefined>();
  const [lanes, setLanes] = useState<SeaLaneMsg[]>([]);
  // 空の道 (11/16。空港どうしの線。海の道と同じ層に描く)
  const airLanesRef = useRef<AirLaneMsg[]>([]);
  const [airLanes, setAirLanes] = useState<AirLaneMsg[]>([]);
  const [navalSel, setNavalSel] = useState<{ kind: 'ships' | 'wings'; ids: number[] } | undefined>();
  const [navalPick, setNavalPick] = useState<NavalPick | undefined>();
  const navalSelRef = useRef(navalSel);
  navalSelRef.current = navalSel;
  const navalPickRef = useRef(navalPick);
  navalPickRef.current = navalPick;
  const jobLayerRef = useRef<JobLayer | undefined>(undefined);
  const [buildJobs, setBuildJobs] = useState<BuildJobView[]>([]);
  /** なぞって置く (道路・鉄道・一括の防御物。S2-33) */
  const [trace, setTraceState] = useState<{ mode: TraceMode; pace: BuildPace; raw: number[]; line: boolean } | undefined>();
  const traceRef = useRef<typeof trace>(undefined);
  const [tracePlan, setTracePlan] = useState<TracePlan | undefined>();
  const placementRef = useRef<PlacementLayer | undefined>(undefined);
  const setTrace = (t: typeof trace) => {
    traceRef.current = t;
    setTraceState(t);
    if (t && t.raw.length) clientRef.current?.send({ type: 'tracePlan', mode: t.mode, hexes: t.raw, line: t.line, pace: t.pace });
    else {
      setTracePlan(undefined);
      const v = viewRef.current;
      if (v) placementRef.current?.set(v, undefined);
    }
  };
  /** 大きな建物の形の影 (22:48) */
  const [placing, setPlacingState] = useState<Placing | undefined>();
  const placingRef = useRef<Placing | undefined>(undefined);
  const setPlacing = (p: Placing | undefined) => {
    placingRef.current = p;
    setPlacingState(p);
  };
  const [buildPv, setBuildPv] = useState<{ hex: number; key: string; rot: number; ok: boolean; reason?: string } | undefined>();
  /** 生産の列と見積もり (S2-13) */
  const [prodJobs, setProdJobs] = useState<ProdJob[]>([]);
  const [prodEst, setProdEst] = useState<ProdEstimate[] | undefined>();
  /** 音と演出の設定 (11/16) */
  const [fbOpen, setFbOpen] = useState(false);
  // 長押しで名前を出す・ボタンの音・BGM (画面全体に 1 回だけ付ける)
  useEffect(() => {
    const offTips = installTips(), offSound = installButtonSound(), offBgm = installBgm();
    return () => {
      offTips();
      offSound();
      offBgm();
    };
  }, []);
  const narrow = useNarrow();
  const [unread, setUnread] = useState(0);
  /** 負けた国の名前 (負けの画面用) */
  const [fallen, setFallen] = useState<string | undefined>();
  const previewRef = useRef<PreviewLayer | undefined>(undefined);
  const pathRef = useRef<PathLayer | undefined>(undefined);
  /** 建物・防御物・産地の層 (段階 2)。地図より先に届いた分はためておく */
  const infraRef = useRef<InfraLayer | undefined>(undefined);
  const resLayerRef = useRef<ResourceLayer | undefined>(undefined);
  const infraPending = useRef<Extract<FromWorker, { type: 'infra' }>[]>([]);
  const selectedRef = useRef<number[]>([]);
  const [colorChoices, setColorChoices] = useState<ColorChoice[]>([]);
  const [takeOver, setTakeOver] = useState<number[]>([]);
  const [warBlock, setWarBlock] = useState<{ target: number; reason: string | null } | undefined>();
  /** 建国・引き継ぎのあと、国の一覧が届いたら首都へ寄る */
  const focusCountryRef = useRef(0);
  const [countryStats, setCountryStats] = useState<{ country: number; territory: number; units: number; cap: number; upkeep?: number } | undefined>();
  const [peaceOffers, setPeaceOffers] = useState<{ from: number; tick: number }[]>([]);
  const [saveInfo, setSaveInfo] = useState<{ exists: boolean; tick?: number; unreadable?: string }>({ exists: false });
  const [phase, setPhase] = useState<Phase>('start');
  const [srvIntro, skipSrvIntro] = useIntro(!!SERVER); // サーバーの入口の出だしの画面 (はじめて開いたときだけ)
  const [sites, setSites] = useState<FoundingSite[]>([]);
  const [spot, setSpot] = useState<SpotCheck>();
  const spotRef = useRef(spot);
  const [restartWait, setRestartWait] = useState<string | undefined>();
  spotRef.current = spot;
  const [log, setLog] = useState<LogView[]>([]);
  /** 次に地図を押した所へ出す命令 (パネルの「移動」「攻撃」) */
  const [orderMode, setOrderMode] = useState<'move' | 'attack' | 'awayAdvance' | 'awayArrow' | 'autoMark' | 'delegateTarget' | 'wmdTarget' | undefined>();
  /** 留守の状態 (S3-08) と、「目標へ進む」で地図を押す待ちの相手 */
  const [awayState, setAwayState] = useState<AwayStateView | undefined>();
  const awayStateRef = useRef(awayState);
  awayStateRef.current = awayState;
  // 研究の画面 (段階 2b S2-25)。開いているあいだだけ Worker が research を送る
  const [researchOpen, setResearchOpen] = useState(false);
  const [fogOn, setFogOn] = useState(true);
  // 朝刊・年表 (段階 3a S3-11・S3-13)
  const [newsOpen, setNewsOpen] = useState(false);
  // 相場 (段階 4 S4-11)
  const [marketOpen, setMarketOpen] = useState(false);
  /** 資源の場所 (11/13 00:4x ユーザーの頼み)。下のボタン「資源」 */
  const [resOpen, setResOpen] = useState(false);
  const [diploRels, setDiploRels] = useState<{ id: number; state: RelState }[]>([]);
  const [updateNotice, setUpdateNotice] = useState<{ at: number; note?: string; state: 'announced' | 'stopped' } | undefined>();
  const [editions, setEditions] = useState<Edition[] | undefined>();
  const [history, setHistory] = useState<{ world: HistoryYear[]; nation: HistoryYear[] } | undefined>();
  const [research, setResearch] = useState<ResearchData | undefined>();
  // 国の歩み (方針の木、S5-01)
  const [policy, setPolicy] = useState<PolicyView | undefined>();
  const [policyOpen, setPolicyOpen] = useState(false);
  const [designPrev, setDesignPrev] = useState<(DesignPreview & { node: string }) | undefined>();
  const [refitOpts, setRefitOpts] = useState<{ unitIds: number[]; options: RefitOption[] } | undefined>();
  const awayTargetRef = useRef<AwayTarget | undefined>(undefined);
  const [ring, setRing] = useState<{ x: number; y: number; hex: number } | undefined>();
  /** 四角で選ぶ: 描いている四角と、スマホの「範囲」ボタン */
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | undefined>();
  const [rangeMode, setRangeMode] = useState(false);
  const [supplyOn, setSupplyOn] = useState(false);
  const supplyRef = useRef(false);
  const toggleSupply = useCallback(() => {
    setSupplyOn((on) => {
      const next = !on;
      supplyRef.current = next;
      viewRef.current?.atlas.setOverlay(next ? 'supply' : 'none');
      if (!next && viewRef.current) depotRef.current?.set(viewRef.current, []);
      viewRef.current?.requestDraw();
      clientRef.current?.send({ type: 'overlay', kind: next ? 'supply' : 'none' });
      return next;
    });
  }, []);
  const rangeRef = useRef(false);
  useEffect(() => {
    rangeRef.current = rangeMode;
  }, [rangeMode]);
  const phaseRef = useRef<Phase>('start');
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const player = countries.find((c) => c.isPlayer && c.alive);

  const setCountries = useCallback((list: CountryView[]) => {
    countriesRef.current = list;
    setCountriesState(list);
  }, []);

  /** 戦場の印を地図の層に渡す */
  const pushBattles = useCallback(() => {
    const v = viewRef.current, layer = battleLayerRef.current;
    if (!v || !layer) return;
    const color = (id: number) => countriesRef.current.find((c) => c.id === id)?.color ?? 0x888888;
    layer.set(
      v,
      battlesRef.current.flatMap((b) => {
        const p = hexToColRow(v, b.hex);
        return p ? [{ id: b.id, col: p[0], row: p[1], attackerColor: color(b.attacker) }] : [];
      }),
    );
  }, []);

  /** Worker から来た部隊を地図の層に渡す */
  const pushEvents = useCallback(() => {
    const v = viewRef.current, l = eventLayerRef.current;
    if (!v || !l) return;
    const now = tickRef.current;
    eventsRef.current = eventsRef.current.filter((e) => now - e.tick < 5 * 24 && e.tick <= now + 24);
    const ws = wastesRef.current.flatMap((w) => {
      const p = hexToColRow(v, w.hex);
      return p ? [{ col: p[0], row: p[1], share: w.share }] : [];
    });
    const es = eventsRef.current.flatMap((e) => {
      const p = hexToColRow(v, e.hex);
      return p ? [{ col: p[0], row: p[1], kind: e.kind, age: Math.max(0, (now - e.tick) / 24) }] : [];
    });
    l.set(v, ws, es);
  }, []);

  const pushLanes = useCallback(() => {
    const v = viewRef.current, layer = seaLaneLayerRef.current;
    if (!v || !layer) return;
    const me = countriesRef.current.find((c) => c.isPlayer)?.id ?? 0;
    const at = (h: number) => hexToColRow(v, h);
    const marks: LaneMark[] = lanesRef.current.flatMap((l) => {
      const pts = [l.from, ...l.path, l.to].map(at).filter((p): p is [number, number] => !!p);
      if (pts.length < 2) return [];
      const marks = (l.threats ?? []).map((t) => at(t.hex)).filter((p): p is [number, number] => !!p);
      return [{ key: laneKey(l), pts, state: laneState(l.strength), mine: l.owner === me || l.partner === me, marks }];
    });
    for (const l of airLanesRef.current) {
      const a = at(l.from);
      const b = at(l.to);
      if (!a || !b) continue;
      marks.push({ key: airLaneKey(l), pts: airLanePoints(a, b, v.atlas.width.cols), state: laneState(l.strength), mine: l.owner === me, marks: [], air: true });
    }
    layer.set(v, marks);
  }, []);

  const pushNaval = useCallback(() => {
    const v = viewRef.current, layer = navalLayerRef.current;
    if (!v || !layer) return;
    const me = countriesRef.current.find((c) => c.isPlayer);
    const relOf = (id: number): Rel => (me && id === me.id ? 'self' : me?.atWarWith.includes(id) ? 'enemy' : 'other');
    const colorOf = (id: number) => countriesRef.current.find((c) => c.id === id)?.color ?? 0x888888;
    const { ships, wings, zones } = navalRef.current;
    const byHex = new Map<string, ShipMark>();
    for (const s of ships) {
      const at = hexToColRow(v, s.hex);
      if (!at) continue;
      const k = `${s.hex}/${s.country}`;
      const m = byHex.get(k);
      if (m) {
        m.ids.push(s.id);
        m.cargo += s.cargo.length;
        m.strength = Math.min(m.strength, s.strength);
        continue;
      }
      const d = unitDefs.find((x) => x.key === s.unitKey);
      const dest = s.target >= 0 ? hexToColRow(v, s.target) : undefined;
      byHex.set(k, { hex: s.hex, col: at[0], row: at[1], ids: [s.id], country: s.country, color: colorOf(s.country), rel: relOf(s.country), strength: s.strength, label: d?.short ?? '艦', moving: s.order !== 'idle', cargo: s.cargo.length, dest });
    }
    const wingBy = new Map<number, WingMark>();
    for (const w of wings) {
      if (w.carrier >= 0) continue; // 空母の上の団は艦の札に入れる (数は艦のパネルで)
      const at = hexToColRow(v, w.base);
      if (!at) continue;
      const m = wingBy.get(w.base);
      if (m) {
        m.ids.push(w.id);
        m.count++;
        m.busy ||= !!w.mission;
        continue;
      }
      wingBy.set(w.base, { hex: w.base, col: at[0], row: at[1], ids: [w.id], color: colorOf(w.country), rel: relOf(w.country), count: 1, busy: !!w.mission });
    }
    // 空域の境: 自国の任務の空域と、選んだ航空団の基地・任務の空域
    const zs = new Map<number, number | undefined>(zones.map((z) => [z.zone, z.control]));
    const sel = navalSelRef.current;
    if (sel?.kind === 'wings')
      for (const w of wings.filter((x) => sel.ids.includes(x.id))) {
        zs.set(Math.floor(w.base / CHUNK_STRIDE), zs.get(Math.floor(w.base / CHUNK_STRIDE)));
        if (w.mission) zs.set(w.mission.zone, zs.get(w.mission.zone));
      }
    // 空挺で選んだ空域 (11/14) はいちばん濃く
    const paraZone = navalPickRef.current?.kind === 'paraHex' ? navalPickRef.current.zone : undefined;
    if (paraZone !== undefined && !zs.has(paraZone)) zs.set(paraZone, undefined);
    const zoneMarks: ZoneMark[] = [];
    for (const [zone, control] of zs) {
      const a = hexToColRow(v, zone * CHUNK_STRIDE), b = hexToColRow(v, zone * CHUNK_STRIDE + 24 * 25 + 24);
      if (a && b) zoneMarks.push({ zone, c0: a[0], r0: a[1], c1: b[0], r1: b[1], control, picked: sel?.kind === 'wings' || zone === paraZone });
    }
    layer.selected = new Set(sel?.ids ?? []);
    layer.set(v, [...byHex.values()], [...wingBy.values()], zoneMarks);
  }, []);

  /** 上空モードの地図 (SkyLayer) へ: 自国の任務の空域と制空・任務の道すじ (自国と、見えている敵)・空港・空中戦 */
  const pushSky = useCallback(() => {
    const v = viewRef.current, layer = skyLayerRef.current;
    if (!v || !layer) return;
    if (!skyOnRef.current) {
      layer.set(v, false);
      return;
    }
    const me = countriesRef.current.find((c) => c.isPlayer);
    const { wings, zones, fights = [], formations = [] } = navalRef.current;
    const inFlight = new Set(formations.flatMap((f) => f.wings));
    const routes = new Map<string, SkyData['routes'][number]>();
    const bases = new Map<number, { at: [number, number]; n: number }>();
    for (const w of wings) {
      const mine = w.country === me?.id;
      if (mine && w.carrier < 0) {
        const at = hexToColRow(v, w.base);
        if (at) bases.set(w.base, { at, n: (bases.get(w.base)?.n ?? 0) + 1 });
      }
      if (!w.mission || w.base < 0) continue;
      const enemy = !!me?.atWarWith.includes(w.country);
      if (!mine && !enemy) continue;
      const from = hexToColRow(v, w.base), to = hexToColRow(v, w.mission.hex);
      if (!from || !to) continue;
      const k = `${w.base}/${w.mission.hex}/${w.mission.kind}/${w.country}`;
      const r = routes.get(k);
      if (r) r.n++;
      else routes.set(k, { from, to, kind: w.mission.kind, enemy, n: 1, flight: mine && inFlight.has(w.id) });
    }
    const fs = fights.map((f) => ({ zone: f.zone, at: hexToColRow(v, f.hex) })).filter((f): f is { zone: number; at: [number, number] } => !!f.at);
    const colorOf = (id: number) => countriesRef.current.find((c) => c.id === id)?.color ?? 0x888888;
    const sats = (navalRef.current.sats ?? []).flatMap((p) => p.sats.map((x) => ({ zone: x.zone, mine: p.country === me?.id, color: colorOf(p.country) })));
    const strikes = (navalRef.current.icbms ?? []).map((x) => ({ at: hexToColRow(v, x.target), mine: x.mine })).filter((x): x is { at: [number, number]; mine: boolean } => !!x.at);
    layer.set(v, true, { zones, fights: fs, routes: [...routes.values()], bases: [...bases.values()], color: me?.color ?? 0x7fc4e8, sats, strikes });
  }, []);
  useEffect(() => {
    pushSky();
  }, [skyOn, pushSky]);
  // 空挺の空域を選んだ・やめたら空域の枠を描き直す
  useEffect(() => {
    pushNaval();
  }, [navalPick, pushNaval]);
  // 軍隊の欄を開いた・閉じたら Worker / サーバーへ (開いているあいだだけ一覧が届く)
  useEffect(() => {
    clientRef.current?.send({ type: 'army', open: armyOpen });
    if (!armyOpen) setArmyUnits(undefined);
  }, [armyOpen]);

  const pushUnits = useCallback(() => {
    const v = viewRef.current, layer = unitLayerRef.current;
    if (!v || !layer) return;
    const list: UnitView[] = [];
    const me = countriesRef.current.find((c) => c.isPlayer);
    const battleHex = new Set(battlesRef.current.map((b) => b.hex));
    const relOf = (id: number): Rel => (me && id === me.id ? 'self' : me?.atWarWith.includes(id) ? 'enemy' : 'other');
    for (const u of unitsRef.current.values()) {
      const at = hexToColRow(v, u.hex);
      if (!at) continue;
      const nx = u.next >= 0 ? hexToColRow(v, u.next) : undefined;
      list.push({
        id: u.id,
        country: u.country,
        kind: u.type,
        col: at[0],
        row: at[1],
        toCol: nx?.[0],
        toRow: nx?.[1],
        progress: nx ? u.progress : 0,
        strength: u.strength / 100000,
        org: u.org / 100000,
        rank: u.rank,
        domain: u.atSea ? 'sea' : domainOfKey(unitDefs[u.type]?.key ?? ''),
        rel: relOf(u.country),
        supply: u.supply / 1000,
        battle: battleHex.has(u.hex) || (u.next >= 0 && battleHex.has(u.next) && u.order === 'attack'),
        retreat: u.regrouping,
        dest: u.path && u.path.length && u.order !== 'idle' && u.order !== 'hold' ? hexToColRow(v, u.path[u.path.length - 1]) : undefined,
        delegated: !!u.delegate,
        // 届いた量が 30% 未満の物と、届かない所にいる部隊の糧食の印 (DQ30)
        lack: u.parts ? [...new Set([...(u.unreached ? (['food'] as const) : []), ...(['food', 'fuel', 'ammo'] as const).filter((k) => u.parts![k] >= 0 && u.parts![k] < 300)])] : undefined,
      });
    }
    // 霧の中に入ったほかの国の部隊の「最後に見た所」(S2-31・FOG-08。30 日で消す、見えるマスになったら消す)
    const now = tickRef.current;
    for (const [id, g] of ghostsRef.current) {
      const ch = fogRef.current.get(Math.floor(g.u.hex / CHUNK_STRIDE));
      if (now - g.tick > 30 * 24 || (ch && ch[g.u.hex % CHUNK_STRIDE] > 0) || !fogOnRef.current) {
        ghostsRef.current.delete(id);
        continue;
      }
      const at = hexToColRow(v, g.u.hex);
      if (!at) continue;
      list.push({ id: -id, country: g.u.country, kind: g.u.type, col: at[0], row: at[1], strength: g.u.strength / 100000, org: g.u.org / 100000, domain: g.u.atSea ? 'sea' : domainOfKey(unitDefs[g.u.type]?.key ?? ''), rel: relOf(g.u.country), ghost: Math.floor((now - g.tick) / 24) });
    }
    layer.units = list;
    v.requestDraw();
  }, []);

  /** 選んだ部隊の進む道を地図の層に渡す */
  const pushPaths = useCallback(() => {
    const v = viewRef.current, layer = pathRef.current;
    if (!v || !layer) return;
    const lines: PathLine[] = [];
    for (const id of selectedRef.current) {
      const u = unitsRef.current.get(id);
      if (!u || !u.path || u.path.length === 0 || (u.order !== 'move' && u.order !== 'attack' && u.order !== 'sea')) continue;
      const cells = [u.hex, ...u.path].flatMap((h) => {
        const p = hexToColRow(v, h);
        return p ? [p] : [];
      });
      lines.push({ kind: u.order, cells });
    }
    layer.set(v, lines);
  }, []);

  // Worker は 1 つ。StrictMode で 2 回作られても前のを止める
  useEffect(() => {
    // タイトル画面の「はじめる」か、招待のリンクの「この端末を登録する」を押すまでつながない
    const client = SERVER ? new ServerClient(SERVER.url, { devName: SERVER.name, invite: SERVER.invite, wait: true }) : new SimClient();
    const offNet = client instanceof ServerClient ? client.onNet(setNet) : undefined;
    clientRef.current = client;
    const off = client.on((m) => {
      const v = viewRef.current;
      switch (m.type) {
        case 'map':
          mapRef.current = m;
          setCountries(m.countries);
          setStatus(
            m.reason === 'grow' ? `地図が広がった (${m.ms.toFixed(0)} ms)` : m.reason === 'load' ? '続きから読み込んだ' : `世界ができた (${m.ms.toFixed(0)} ms)`,
          );
          if (m.reason === 'load' || m.reason === 'new') {
            resetFeedback();
            // 前の世界の選択・戦場・部隊を消す (前の画面の物が残らないように)
            setSelected(undefined);
            setSelectedUnits([]);
            setBattle(undefined);
            unitsRef.current = new Map();
            battlesRef.current = [];
            infraPending.current = [];
            if (v) infraRef.current?.clear(v);
            pushUnits();
            pushBattles();
          }
          if (m.reason === 'load') {
            setLog([]);
            setPhase('play');
            // 続きからは自分の国の首都から (検証部 N11)
            const me = m.countries.find((c) => c.isPlayer && c.alive);
            if (me) focusCountryRef.current = me.id;
          }
          if (m.reason === 'new' && resetSentRef.current) {
            resetSentRef.current = 0;
            setAdminOpen(undefined);
            setAdminNote('');
            setNotice('新しい世界ができました。国を建てるところから始めます');
          }
          if (m.reason === 'new') {
            setSites(
              m.foundingSites.map((f) => {
                const z = zones.find((x) => String(x.id) === f.key);
                return { key: f.key, hex: f.hex, name: z?.name ?? `候補地 ${f.key}`, danger: z?.danger };
              }),
            );
            setSpot(undefined);
            setLog([]);
            setPhase('found');
          }
          if (v) applyMap(v, m, labelsRef.current);
          {
            // 世界遺産は本物の地図 (行 500) のときだけ。帯で東へ広がっても行の数は同じ
            const real = isRealMap(m.rows, m.columnOrder.length);
            setHeritageOn(real);
            if (v) heritageLayerRef.current?.set(v, real ? heritageMarks() : []);
          }
          if (v && m.reason === 'load' && focusCountryRef.current) {
            const me = m.countries.find((c) => c.id === focusCountryRef.current);
            const p = me && hexToColRow(v, me.capital);
            if (p) v.focusCell(p[0], p[1], 16);
            focusCountryRef.current = 0;
          }
          break;
        case 'ownership':
          if (v) applyOwnership(v, m.chunkIds, m.owner, m.controller, m.roads, m.rails);
          break;
        case 'countries': {
          const prevCountries = countriesRef.current; // 遷都の前の首都 (setCountries の前に控える)
          // 遊ぶ人の国が滅んでいたら負けの画面 (defeat.ts)。前は「前の一覧で生きていた国が今の一覧で滅んだ」ときだけで、
          // 見ていない間に滅んで開き直すと何も出なかった (11/16 ユーザー「直して選択画面がない」)
          const mineNow = fallenMine(m.countries);
          if (mineNow && phaseRef.current === 'play') {
            setFallen(mineNow.name);
            setPhase('defeat');
            phaseRef.current = 'defeat'; // 同じ知らせの続き (player など) が遊ぶ画面へ戻さないように、すぐ変える
            clientRef.current?.send({ type: 'setSpeed', speed: 0 });
          }
          setCountries(m.countries);
          if (v && focusCountryRef.current) {
            const c = m.countries.find((k) => k.id === focusCountryRef.current);
            const p = c && hexToColRow(v, c.capital);
            if (p) {
              v.focusCell(p[0], p[1], 16);
              focusCountryRef.current = 0;
            }
          }
          if (v) {
            applyCountryColors(v, m.countries);
            applyCapitalMoves(v, prevCountries, m.countries); // 遷都で首都の星を動かす (11/16)
            unitLayerRef.current?.colorsChanged();
            if (labelsRef.current && m.placeNames) applyPlaceNames(v, m.countries, labelsRef.current, m.placeNames); // 付けた地名 (11/16)
            if (labelsRef.current) refreshLabels(v, m.countries, labelsRef.current, tickRef.current);
          }
          break;
        }
        case 'log':
          handleLog(m.entries, countriesRef.current.find((c) => c.isPlayer && c.alive)?.id ?? 0, tickRef.current);
          // 灰燼弾の記録は 保有・迎撃・使用 の 3 つ。印と白く薄れるのは「使用」だけ (sim の newsKindOf と同じ見分け)
          for (const e of m.entries) if (e.hex >= 0 && EVENT_KINDS.has(e.kind) && (e.kind !== 'wmd' || wmdUsed(e))) eventsRef.current.push({ hex: e.hex, kind: e.kind, tick: e.tick });
          if (m.entries.some((e) => EVENT_KINDS.has(e.kind))) pushEvents();
          if (m.entries.some((e) => wmdUsed(e) && e.hex >= 0)) setWmdFade(Date.now());
          // 着弾の動き: 灰燼弾の使用は大きく、誘導弾・大陸間弾道ミサイルの着弾は小さく (見えている所だけ記録に来る)
          {
            const v = viewRef.current;
            if (v)
              for (const e of m.entries) {
                if (e.hex < 0 || !(wmdUsed(e) || e.kind === 'missile')) continue;
                const at = hexToColRow(v, e.hex);
                if (at) strikeAnimRef.current?.impact(v, at, wmdUsed(e));
              }
          }
          setLog((old) => [...m.entries.slice().reverse(), ...old].slice(0, 1500));
          setUnread((n) => n + m.entries.filter(isMajor).length);
          break;
        case 'units': {
          viewChunksRef.current = m.chunkIds.length;
          // 見ている区画にいたほかの国の部隊が消えた = 霧に入った (区画を見なくなっただけのときは残さない)
          const meId = countriesRef.current.find((c) => c.isPlayer)?.id;
          const viewed = new Set(m.chunkIds);
          const next = new Map(m.units.map((u) => [u.id, u]));
          if (fogOnRef.current)
            for (const u of unitsRef.current.values())
              if (u.country !== meId && !next.has(u.id) && viewed.has(Math.floor(u.hex / CHUNK_STRIDE))) ghostsRef.current.set(u.id, { u, tick: tickRef.current });
          for (const id of next.keys()) ghostsRef.current.delete(id);
          unitsRef.current = next;
          pushUnits();
          pushPaths();
          setUnitsVersion((n) => n + 1);
          break;
        }
        case 'supply':
          if (v) applySupply(v, m.chunkIds, m.values);
          break;
        case 'foundMask':
          if (v) applyFoundMask(v, m.chunkIds, m.values);
          break;
        case 'editions':
          setEditions(m.editions);
          if (m.auto && m.editions.length) setNewsOpen(true);
          break;
        case 'updateNotice':
          setUpdateNotice(m.update ?? undefined);
          break;
        case 'history':
          setHistory({ world: m.world, nation: m.nation });
          break;
        case 'fogMask':
          fogOnRef.current = m.on;
          m.chunkIds.forEach((id, k) => fogRef.current.set(id, m.values.slice(k * 625, k * 625 + 625)));
          if (v) {
            v.atlas.fog = m.on;
            applyFoundMask(v, m.chunkIds, m.values);
          }
          break;
        case 'foundCheck': {
          // 建国画面を出たあとに届いた答えは捨てる (下見の色が遊ぶ画面に薄く残らないように)
          if (phaseRef.current !== 'found') break;
          setSpot({ hex: m.hex, ok: m.ok, reason: m.reason, look: m.look, territoryCount: m.territory.length });
          if (v && infraRef.current) {
            // 建国画面の地図には、付く領土の中の産地だけ出す
            infraRef.current.depositOnly = new Set(m.ok ? m.territory : []);
            v.requestDraw();
          }
          if (v && previewRef.current) {
            const cells = (hs: number[]) => hs.flatMap((h) => {
              const p = hexToColRow(v, h);
              return p ? [p] : [];
            });
            previewRef.current.set(v, m.ok ? { territory: cells(m.territory), towns: cells(m.towns), buildings: cells((m.look?.buildings ?? []).map((b) => b.hex)), color: 0xe2b85a } : undefined);
          }
          break;
        }
        case 'foundColors':
          setColorChoices(m.choices);
          break;
        case 'takeOverCandidates':
          setTakeOver(m.countries);
          setRestartWait(m.restart ?? undefined);
          break;
        case 'countryStats':
          setCountryStats({ country: m.country, territory: m.territory, units: m.units, cap: m.cap, upkeep: m.upkeep });
          break;
        case 'peaceOffers':
          setPeaceOffers(m.offers);
          break;
        case 'warCheck':
          setWarBlock({ target: m.target, reason: m.reason });
          break;
        case 'player':
          // 建国・引き継ぎができた: 遊ぶ画面へ。つないだときに届く「滅んだ自分の国」は除く (負けの画面のまま)
          if (!canEnterAs(countriesRef.current, m.country)) break;
          if (phaseRef.current === 'found' || phaseRef.current === 'defeat') {
            focusCountryRef.current = m.country;
            setPhase('play');
          }
          break;
        case 'battles':
          handleBattles(m.battles, countriesRef.current.find((c) => c.isPlayer && c.alive)?.id ?? 0);
          battlesRef.current = m.battles;
          pushBattles();
          // 開いている戦場の数字を新しくする
          if (battleIdRef.current !== undefined) client.send({ type: 'battleInfo', id: battleIdRef.current });
          break;
        case 'battleInfo':
          if (m.info ? m.info.id === battleIdRef.current : battleIdRef.current !== undefined)
            setBattle({ id: battleIdRef.current!, info: m.info });
          break;
        case 'tick':
          setTick(m.tick);
          if (viewRef.current) strikeAnimRef.current?.setClock(viewRef.current, m.tick, msPerTickRef.current);
          // 出来事の印は日ごとに薄れる
          if (Math.floor(m.tick / 24) !== Math.floor(tickRef.current / 24)) {
            tickRef.current = m.tick;
            pushEvents();
          }
          tickRef.current = m.tick;
          setSpeedState(m.speed);
          if (m.stepMs !== undefined) stepMsRef.current = m.stepMs;
          if (m.tension !== undefined) setTension(m.tension);
          break;
        case 'unitSummary':
          summaryData.current = m.triples;
          summaryCountRef.current = m.triples.length / 3;
          if (v && summaryRef.current) summaryRef.current.set(v, m.triples);
          break;
        case 'saveInfo':
          setSaveInfo({ exists: m.exists, tick: m.tick, unreadable: m.unreadable });
          break;
        case 'saved':
          if (m.slot === 'manual' || !m.ok) setStatus(m.ok ? `保存した (${Math.round((m.bytes ?? 0) / 1024)} KB)` : `保存できない: ${m.reason ?? ''}`);
          break;
        case 'devAdvanced':
          setStatus(`開発: ${m.done} / ${m.total} 刻み (${(m.ms / 1000).toFixed(1)} 秒)`);
          // 開発用「時刻を進める」: 閉じていた扱い (留守) を戻して、そのあいだの朝刊を開く (STAGE3 3a の詰め)
          if (m.done === m.total && devNewsFromRef.current !== undefined) {
            const from = devNewsFromRef.current;
            devNewsFromRef.current = undefined;
            const me = countriesRef.current.find((c) => c.isPlayer);
            if (me) clientRef.current?.send({ type: 'command', cmd: { kind: 'setAway', nation: me.id, on: false } as UiCommand });
            clientRef.current?.send({ type: 'newspaper', from });
            setEditions(undefined);
            setNewsOpen(true);
          }
          break;
        case 'commandResult':
          if (!m.ok) play('error');
          if (m.kind === 'redeemGift') {
            const t = m.ok ? 'ギフトコードを受け付けた (次の刻みで入る)' : `コードを使えない: ${m.reason ?? ''}`;
            setStatus(t);
            setAdminNote(t);
          } else setStatus(m.ok ? '' : `命令を受けられない: ${m.reason ?? ''}`);
          // サーバーは再開の待ちを断りの理由で返す (PROTOCOL 13 章)。負けの画面に出す
          if (!m.ok && (m.kind === 'foundCountry' || m.kind === 'takeOverCountry') && m.reason?.startsWith('再開まで')) setRestartWait(m.reason);
          // 建国が断られたら (近くに新しい国ができた など)、選んでいる場所の下見を聞き直す (検証部 H2)
          if (!m.ok && m.kind === 'foundCountry' && spotRef.current) clientRef.current?.send({ type: 'foundCheck', hex: spotRef.current.hex });
          break;
        case 'ledger':
          setLedger(m.ledger);
          // 飛び地を地図に (帳簿に入っているときだけ。サーバーの帳簿に入れば同じく出る)
          if (v && m.ledger.exclave)
            exclaveRef.current?.set(
              v,
              m.ledger.exclave.map((h) => hexToColRow(v, h)).filter((p): p is [number, number] => !!p),
            );
          break;
        case 'buildOptions':
          setBuildOpts({ hex: m.hex, buildings: m.buildings, forts: m.forts, ammoShare: m.ammoShare, tower: m.tower, place: m.place });
          if (v) {
            // 監視塔を選んだら見える範囲の輪 (S2-31)
            const p = m.tower?.built ? hexToColRow(v, m.hex) : undefined;
            eventLayerRef.current?.setVision(v, p ? { col: p[0], row: p[1], radius: m.tower!.radius } : undefined);
          }
          break;
        case 'buildQueue':
          setBuildJobs(m.jobs);
          if (v)
            infraRef.current?.setPendingWalls(
              v,
              m.jobs.flatMap((j) => {
                const p = j.what === 'fort' && j.key === 'wall' ? hexToColRow(v, j.hex) : undefined;
                return p ? [p] : [];
              }),
            );
          if (v)
            jobLayerRef.current?.set(
              v,
              m.jobs.flatMap((j) => {
                const p = hexToColRow(v, j.hex);
                const q = j.hexB >= 0 ? hexToColRow(v, j.hexB) : undefined;
                return p ? [{ col: p[0], row: p[1], col2: q?.[0], row2: q?.[1], progress: (j.progress ?? 0) / 1000, waiting: j.waiting, blocked: !!j.blocked }] : [];
              }),
            );
          break;
        case 'depots':
          setDepots(m.items);
          if (v && supplyRef.current)
            depotRef.current?.set(
              v,
              m.items.flatMap((d) => {
                const p = hexToColRow(v, d.hex);
                return p ? [{ ...d, col: p[0], row: p[1] }] : [];
              }),
            );
          break;
        case 'tracePlan': {
          const t = traceRef.current;
          if (!t || JSON.stringify(t.mode) !== JSON.stringify(m.mode)) break;
          setTracePlan(m);
          if (v) {
            const bad = new Set<string>();
            const cells: [number, number][] = [];
            for (const h of m.hexes) {
              const p = hexToColRow(v, h);
              if (p) cells.push(p);
            }
            for (const h of m.bad) {
              const p = hexToColRow(v, h);
              if (p) bad.add(`${p[0]},${p[1]}`);
            }
            placementRef.current?.set(v, { cells, bad, edges: typeof m.mode === 'string' || 'line' in m.mode });
          }
          break;
        }
        case 'buildPreview': {
          setBuildPv({ hex: m.hex, key: m.key, rot: m.rot, ok: m.ok, reason: m.reason });
          if (v && previewRef.current) {
            const cells = m.cells.flatMap((h) => {
              const p = hexToColRow(v, h);
              return p ? [p] : [];
            });
            // 置けるなら金、置けないなら赤 (22:48)
            previewRef.current.set(v, { territory: cells, towns: [], color: m.ok ? 0xe2b85a : 0xe2603f });
          }
          break;
        }
        case 'armyList':
          setArmyUnits(m.units);
          break;
        case 'awayState':
          setAwayState(m.state);
          break;
        case 'research':
          setResearch({ view: m.view, designs: m.designs, models: m.models, refits: m.refits });
          break;
        case 'policy':
          setPolicy(m.view);
          break;
        case 'seaLanes':
          lanesRef.current = m.lanes;
          setLanes(m.lanes);
          pushLanes();
          break;
        case 'airLanes':
          airLanesRef.current = m.lanes;
          setAirLanes(m.lanes);
          pushLanes();
          break;
        case 'naval':
          wastesRef.current = m.wastes ?? [];
          pushEvents();
          navalRef.current = { ships: m.ships, wings: m.wings, zones: m.zones, fights: m.fights ?? [], formations: m.formations ?? [], orbit: m.orbit, sats: m.sats ?? [], icbms: m.icbms ?? [], seaZones: m.seaZones ?? [] };
          if (viewRef.current) seaLayerRef.current?.set(viewRef.current, seaOnRef.current, navalRef.current.seaZones);
          {
            // 飛ぶ様子 (発射炉 → 的)。発射炉のマスがない古い形の知らせは的だけ (弧は的の真上から)
            const v = viewRef.current;
            if (v)
              strikeAnimRef.current?.setFlights(
                v,
                (m.icbms ?? []).flatMap((x) => {
                  const to = hexToColRow(v, x.target);
                  const from = x.site !== undefined ? hexToColRow(v, x.site) : undefined;
                  return to ? [{ id: x.id, from: from ?? [to[0], to[1] - 30], to, launched: x.launched ?? x.land - 12, land: x.land, mine: x.mine, wmd: !!x.wmd }] : [];
                }),
              );
          }
          setNaval(navalRef.current);
          pushNaval();
          pushSky();
          break;
        case 'replayFrame':
          setReplayFrame((f) => (m.done ? undefined : { day: m.day, date: m.date, headline: m.headline, paused: f?.paused }));
          break;
        case 'adminLog':
          setAdminLog(m.entries);
          break;
        case 'adminState':
          // 写しの一覧は op: snapshots の答えにだけ入るので、ほかの答えでは前のを残す
          setAdminState((p) => ({ ...m.state, snapshots: m.state.snapshots ?? p?.snapshots }));
          break;
        case 'gifts':
          setGifts(m.codes);
          break;
        case 'worldSpeed':
          setWorldSpeed(m.speed);
          break;
        case 'deviceKey':
          setRegistered(m.label);
          setStatus(`「${m.label}」としてこの端末を登録した`);
          break;
        case 'people':
          setPeople({ people: m.people, links: m.links });
          break;
        case 'invite':
          setNewInvite(m.link);
          break;
        case 'devices':
          setMyDevices({ devices: m.devices, current: m.current });
          break;
        case 'deviceLink':
          setDeviceLink(m.link);
          break;
        case 'batchProgress':
          setStatus(m.left ? `まとめて送っている… 残り ${m.left}` : 'まとめて送った');
          break;
        case 'pushKey':
          setPushKey(m.key);
          break;
        case 'pushState':
          setPushState({ subscribed: m.subscribed, kinds: m.kinds });
          break;
        case 'wmdCheck':
          setWmdUse((u) => (u && u.step === 2 && u.target === m.target ? { ...u, reason: m.reason } : u));
          break;
        case 'refitOptions':
          setRefitOpts({ unitIds: m.unitIds, options: m.options });
          break;
        case 'designPreview':
          setDesignPrev({ ...m.preview, node: m.node });
          break;
        case 'prodQueue':
          setProdJobs(m.jobs);
          setSpawn({ sites: m.sites, defaultSpawn: m.defaultSpawn });
          break;
        case 'prodEstimates':
          setProdEst(m.items);
          break;
        case 'bigBuildings':
          if (v && infraRef.current)
            infraRef.current.setBig(
              v,
              m.items.map((b) => ({
                key: b.key,
                rot: b.rot,
                stopped: b.stopped,
                ...(() => {
                  // 表示の列・行に直せないマスは、taken・damage も同じく落とす (並びをそろえる)
                  const cells: [number, number][] = [], taken: boolean[] = [], damage: number[] = [];
                  b.cells.forEach((h, k) => {
                    const p = hexToColRow(v, h);
                    if (!p) return;
                    cells.push(p);
                    taken.push(!!b.taken?.[k]);
                    damage.push(b.damage?.[k] ?? 0);
                  });
                  return { cells, taken, damage };
                })(),
              })),
            );
          break;
        case 'infra':
          if (v && infraRef.current) infraRef.current.put(v, m.chunkIds, m);
          else infraPending.current.push(m);
          break;
        case 'error':
          setStatus('エラー: ' + m.message);
          setAdminNote('エラー: ' + m.message);
          break;
      }
    });
    client.send({ type: 'saveInfo' });
    // 画面を閉じる・隠れるときに自動セーブ (S1-14)
    const onHide = () => {
      if (document.visibilityState === 'hidden' && phaseRef.current === 'play') client.send({ type: 'save', slot: 'auto' });
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      off();
      offNet?.();
      client.dispose();
    };
  }, [pushUnits, pushPaths, pushBattles, setCountries]);

  const onReady = useCallback(
    (v: MapView | undefined) => {
      viewRef.current = v;
      // 演出を出す場所: マス → 画面の位置 (見えている所だけ)
      setLocator((hex) => {
        const view = viewRef.current;
        const p = view && hexToColRow(view, hex);
        if (!view || !p || view.cam.hexPx < 3) return undefined;
        const [wx, wy] = cellCenter(p[0], p[1]);
        const [x, y] = view.cam.toScreen(wx, wy);
        return x >= 0 && y >= 0 && x <= view.cam.viewW && y <= view.cam.viewH ? { x, y } : undefined;
      });
      if (!v) return;
      if (DEV_TOOLS)
        Object.assign(window, {
          __view: v,
          __map: () => mapRef.current,
          __client: () => clientRef.current,
          // 開発用: sim の ledger が入るまで、帳簿の見本を出す (S2-11 の形を見る用)
          __ledgerSample: (country: number) => setLedger(sampleLedger(country, 0)),
          // 開発用: 大陸間弾道ミサイルの飛ぶ様子と着弾の動きを見る (sim には何もしない。from・to は表示の列・行)
          __strikeDemo: (from: [number, number], to: [number, number], wmd = false, ticks = 12) => {
            const t = tickRef.current;
            strikeAnimRef.current?.setClock(v, t, msPerTickRef.current);
            strikeAnimRef.current?.setFlights(v, [{ id: -1, from, to, launched: t, land: t + ticks, mine: true, wmd }]);
          },
          __strikeImpact: (at: [number, number], big = true) => strikeAnimRef.current?.impact(v, at, big),
        });
      const labels = new LabelLayer();
      labelsRef.current = labels;
      v.addLayer(labels);
      const infra = new InfraLayer();
      infraRef.current = infra;
      infra.countryColor = (id) => countriesRef.current.find((c) => c.id === id)?.color ?? 0x888888;
      infra.onReady = () => v.requestDraw();
      v.addLayer(infra);
      const resL = new ResourceLayer(infra);
      resL.fog = () => (fogOnRef.current ? fogRef.current : undefined);
      resLayerRef.current = resL;
      v.addLayer(resL);
      for (const m of infraPending.current) infra.put(v, m.chunkIds, m);
      infraPending.current = [];
      const units = new UnitLayer(v.pixi);
      units.countryColor = (id) => countriesRef.current.find((c) => c.id === id)?.color ?? 0x888888;
      unitLayerRef.current = units;
      units.onReady = () => v.requestDraw();
      const summary = new SummaryLayer();
      summary.countryColor = units.countryColor;
      summaryRef.current = summary;
      v.addLayer(summary);
      v.addLayer(units);
      const paths = new PathLayer();
      pathRef.current = paths;
      v.addLayer(paths);
      const preview = new PreviewLayer();
      previewRef.current = preview;
      v.addLayer(preview);
      const placement = new PlacementLayer();
      placementRef.current = placement;
      v.addLayer(placement);
      const jobsL = new JobLayer();
      jobLayerRef.current = jobsL;
      v.addLayer(jobsL);
      const depotsL = new DepotLayer();
      depotRef.current = depotsL;
      v.addLayer(depotsL);
      const exL = new ExclaveLayer();
      exclaveRef.current = exL;
      v.addLayer(exL);
      const herL = new HeritageLayer(); // 世界遺産の印 (S5-08。外交の斜線の下)
      heritageLayerRef.current = herL;
      v.addLayer(herL);
      const dipL = new DiploLayer();
      diploLayerRef.current = dipL;
      v.addLayer(dipL);
      const evL = new EventLayer();
      eventLayerRef.current = evL;
      v.addLayer(evL);
      const delegL = new DelegateLayer();
      delegateLayerRef.current = delegL;
      v.addLayer(delegL);
      const autoL = new AutoMarkLayer();
      autoMarkRef.current = autoL;
      v.addLayer(autoL);
      const seaL = new SeaControlLayer(); // 制海の重ね表示 (S6-01。海の道と艦の札の下)
      seaLayerRef.current = seaL;
      v.addLayer(seaL);
      const laneL = new SeaLaneLayer(); // 海の道 (艦の札の下)
      seaLaneLayerRef.current = laneL;
      v.addLayer(laneL);
      const navalL = new NavalLayer();
      navalLayerRef.current = navalL;
      v.addLayer(navalL);
      const battles = new BattleLayer();
      battleLayerRef.current = battles;
      v.addLayer(battles);
      // 上空モード: いちばん上 (地上の物を沈めるため)
      const sky = new SkyLayer();
      skyLayerRef.current = sky;
      v.addLayer(sky);
      const strikeAnim = new StrikeAnimLayer();
      strikeAnimRef.current = strikeAnim;
      v.addLayer(strikeAnim);
      if (mapRef.current) {
        applyMap(v, mapRef.current, labels);
        const m = mapRef.current;
        if (isRealMap(m.rows, m.columnOrder.length)) herL.set(v, heritageMarks());
      }
      if (summaryData.current) summary.set(v, summaryData.current);
      pushUnits();
      pushBattles();
      pushNaval();
      pushLanes();
    },
    [pushUnits, pushBattles, pushNaval, pushLanes],
  );

  useEffect(() => {
    const t = setInterval(() => {
      const v = viewRef.current;
      if (!v) return;
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      setStats(
        [
          `版 ${__BUILD_ID__} · ${v.stats.fps} fps (描いた時だけ数える) · 1 枚 ${v.stats.frameMs.toFixed(2)} ms`,
          `マス幅 ${v.cam.hexPx.toFixed(1)} px · 読み込んだ区画 ${viewChunksRef.current} · 部隊 受け取り ${unitsRef.current.size} / 描画 ${unitLayerRef.current?.drawn ?? 0}`,
          `区画のまとめ ${summaryCountRef.current} · 1 刻み最大 ${stepMsRef.current.toFixed(1)} ms${mem ? ` · メモリ ${Math.round(mem.usedJSHeapSize / 1048576)} MB` : ''}`,
        ].join('\n'),
      );
    }, 500);
    return () => clearInterval(t);
  }, []);

  const send = useCallback((cmd: UiCommand, country?: number) => {
    orderSound(cmd.kind);
    return clientRef.current?.send({ type: 'command', cmd, country });
  }, []);
  const sendRaw = useCallback((m: ToWorker) => clientRef.current?.send(m), []);
  /** 建築のメニューを開く・閉じる (開くとマスの選択と、ほかのなぞる形をやめる) */
  const openBuildMenu = (on: boolean) => {
    setBuildMenuOpen(on);
    if (on) {
      setTrace(undefined);
      fromMenuRef.current = false;
      setSelected(undefined);
      setLedgerOpen(false);
      setLogOpen(false);
    }
  };
  /** さっきのまとめのうち、まだ建設の列にある物 */
  const batchJobs = lastBatch ? buildJobs.filter((j) => j.key === lastBatch.key && (lastBatch.hexes.includes(j.hex) || lastBatch.hexes.includes(j.hexB))) : [];
  /** 管理の画面を出せるか: サーバーは管理する人、手元は開発用の組み立て */
  const canAdmin = SERVER ? !!adminState : GIFT_TOOLS && DEV_TOOLS;
  // 建設の残り・日数の「現実 約 ○ 分」に使う、いまの刻みと 1 刻みの現実の長さ (止めているときは ×1 で)
  setClock(tick, SERVER ? MS_PER_TICK_AT_X1 / (worldSpeed || 1) : MS_PER_TICK_AT_X1 / Math.max(1, speed), player?.id ?? 0);
  const setDiploPick = useCallback((fn: ((hex: number) => void) | undefined) => {
    diploPickRef.current = fn;
  }, []);
  const setDiploMarks = useCallback((m: { dmz: number[]; territory: number[]; draftDmz: number[] }) => {
    const v = viewRef.current;
    if (!v) return;
    const cells = (hs: number[]) => hs.map((h) => hexToColRow(v, h)).filter((p): p is [number, number] => !!p);
    diploLayerRef.current?.set(v, { dmz: cells(m.dmz), territory: cells(m.territory), draftDmz: cells(m.draftDmz) });
  }, []);
  const redeemCode = useCallback((code: string, nation: number) => {
    if (SERVER) clientRef.current?.send({ type: 'redeem', code });
    else if (GIFT_TOOLS) clientRef.current?.send({ type: 'devGift', code, nation });
  }, []);
  // マスの選びを外したら監視塔の輪も消す
  useEffect(() => {
    const v = viewRef.current;
    if (v && !selected) eventLayerRef.current?.setVision(v, undefined);
  }, [selected]);
  // 自国の軍の作戦の線と矢印 (段階 3a S3-10)。いつも出す (軍は 10 まで)
  useEffect(() => {
    const v = viewRef.current, l = delegateLayerRef.current;
    if (!v || !l) return;
    const cr = (h: number) => hexToColRow(v, h);
    const ok = (p: [number, number] | undefined): p is [number, number] => !!p;
    l.setOps(
      v,
      (awayState?.armies ?? [])
        .filter((a) => a.front?.length || a.arrows?.stages.length)
        .map((a) => {
          const first = a.units.map((id) => unitsRef.current.get(id)).find((u) => u);
          return {
            line: (a.front ?? []).map(cr).filter(ok),
            start: first ? cr(first.hex) : a.front?.length ? cr(a.front[0]) : undefined,
            arrows: (a.arrows?.stages ?? []).map((st) => cr(st.target)).filter(ok),
            stage: a.arrows?.stage ?? 0,
          };
        }),
    );
  }, [awayState]);
  // 自動の開拓の印: 次に取るマスは「開拓」の欄を開いているあいだ、目印は方向を指定のあいだ (S2-35)
  useEffect(() => {
    const v = viewRef.current, l = autoMarkRef.current;
    if (!v || !l) return;
    const a = ledger?.auto;
    const show = ledgerOpen && ledgerTab === 'auto';
    const cr = (h: number) => hexToColRow(v, h);
    l.set(v, show && a ? a.next.map(cr).filter((p): p is [number, number] => !!p) : [], a && a.policy === 'toward' && a.mark >= 0 && (show || a.on) ? cr(a.mark) : undefined);
  }, [ledger, ledgerOpen, ledgerTab]);
  const askNews = useCallback((what: 'newspaper' | 'history') => clientRef.current?.send({ type: what }), []);
  const openResearch = useCallback((on: boolean) => {
    setResearchOpen(on);
    if (on) {
      setLedgerOpen(false);
      setLogOpen(false);
    }
    clientRef.current?.send({ type: 'research', open: on });
  }, []);

  /** 下のボタン「生産」(11/13 ユーザー「師団を生産する専用のタブが欲しい」): 帳簿の「生産」のタブを直接開く。もう開いていれば閉じる */
  const openArmy = useCallback(() => {
    if (armyOpen && armyTab !== 'prod') {
      setArmyOpen(false);
      return;
    }
    setArmyTab((t) => (t && t !== 'prod' ? t : 'land'));
    setArmyOpen(true);
    setLedgerOpen(false);
    setSkyOn(false);
  }, [armyOpen, armyTab]);
  // 下のボタンの「生産」は軍隊の欄の「生産」のタブを開く (11/13 ユーザー「軍隊の生産も一緒に入れて」。帳簿の生産のタブも残す)
  const openProd = useCallback(() => {
    if (armyOpen && armyTab === 'prod') {
      setArmyOpen(false);
      return;
    }
    setArmyTab('prod');
    setArmyOpen(true);
    setLedgerOpen(false);
    setLogOpen(false);
    setSkyOn(false);
    if (researchOpen) openResearch(false);
    clientRef.current?.send({ type: 'prodCheck' });
  }, [armyOpen, armyTab, researchOpen, openResearch]);

  const selectUnits = useCallback((ids: number[]) => {
    const layer = unitLayerRef.current;
    if (layer) layer.selected = new Set(ids);
    selectedRef.current = ids;
    setSelectedUnits(ids);
    pushPaths();
    setOrderMode(undefined);
    viewRef.current?.requestDraw();
  }, [pushPaths]);
  useEffect(() => {
    // 開発用: 部隊を番号で選ぶ・見えている自国の部隊 (画面の確かめ用)
    if (DEV_TOOLS) Object.assign(window, { __select: selectUnits, __units: () => [...unitsRef.current.values()], __ghosts: () => [...ghostsRef.current.values()], __drawn: () => unitLayerRef.current?.units });
  }, [selectUnits]);

  /** 選んだ部隊のうち、遊ぶ人の国の部隊 */
  const ownSelected = useCallback(() => {
    const p = countriesRef.current.find((c) => c.isPlayer);
    return selectedUnits.filter((id) => p && unitsRef.current.get(id)?.country === p.id);
  }, [selectedUnits]);

  /** 留守の指示を出す (軍か、軍に入っていない部隊ごと) */
  const sendAway = useCallback(
    (t: AwayTarget, order: AwayOrderView | null) => {
      if ('army' in t) send({ kind: 'setAwayOrder', army: t.army, order } as UiCommand);
      else for (const unit of t.units) send({ kind: 'setAwayOrder', unit, order } as UiCommand);
    },
    [send],
  );

  const issue = useCallback(
    (o: RingOrder | 'awayAdvance' | 'awayArrow' | 'autoMark' | 'delegateTarget' | 'wmdTarget', hex: number) => {
      if (o === 'wmdTarget') {
        // 灰燼弾: 狙うマスを選んだ → sim に届くかを聞いて 2 段目の確認 (S2-29)
        const c = wmdCarrierRef.current;
        if (c !== undefined) {
          const heavy = wmdHeavyRef.current;
          clientRef.current?.send({ type: 'wmdCheck', carrier: c, target: hex, heavy });
          setWmdUse({ step: 2, carrier: c, target: hex, heavy });
          const v = viewRef.current, p = v && hexToColRow(v, hex);
          const B = heavy ? wmdTable.heavy : wmdTable;
          if (v && p) eventLayerRef.current?.setRings(v, { col: p[0], row: p[1], radii: [B.coreRadius, B.ringRadius, B.shockRadius] });
        }
        setOrderMode(undefined);
        return;
      }
      if (o === 'delegateTarget') {
        // 任せる: 目標まで攻める の目標 (S2-37)
        const c = delegatePendingRef.current;
        if (c) send({ kind: 'setDelegate', target: c.ids, ...c.cmd, hex } as UiCommand);
        setOrderMode(undefined);
        return;
      }
      if (o === 'autoMark') {
        // 自動の開拓の「方向を指定」の目印 (S2-35)
        send({ kind: 'setAutoColonize', policy: 'toward', mark: hex } as UiCommand);
        setOrderMode(undefined);
        return;
      }
      if (o === 'awayArrow') {
        // 攻めの矢印を 1 段足す (3 段まで。出し直すと 1 段目から = sim の setArrows)
        const t = awayTargetRef.current;
        const a = t && 'army' in t ? awayStateRef.current?.armies.find((x) => x.id === t.army) : undefined;
        if (a) send({ kind: 'setArrows', army: a.id, stages: [...(a.arrows?.stages ?? []), { target: hex }].slice(-3) } as UiCommand);
        setOrderMode(undefined);
        return;
      }
      if (o === 'awayAdvance') {
        const t = awayTargetRef.current;
        if (t) sendAway(t, { kind: 'advance', hex });
        setOrderMode(undefined);
        return;
      }
      const ids = ownSelected();
      if (!ids.length) {
        setStatus('命令できる部隊を選んでいない (自分の国の部隊だけ)');
        return;
      }
      if (o === 'hold') send({ kind: 'hold', unitIds: ids });
      else send({ kind: o, unitIds: ids, target: hex });
      setOrderMode(undefined);
    },
    [ownSelected, send, sendAway],
  );

  const onCellTap = useCallback(
    (cell: CellRef | undefined, shift: boolean, sx: number, sy: number) => {
      const v = viewRef.current;
      if (!v) return;
      // 大きな建物を置いている途中: 選んだマスは変えず、影をそのマスへ (22:48「影を指の下に」)
      const pl = placingRef.current;
      if (pl && cell && phaseRef.current === 'play') {
        const hex = cell.chunkId * 1024 + cell.local;
        const np = { ...pl, hex };
        placingRef.current = np;
        setPlacingState(np);
        clientRef.current?.send({ type: 'buildPreview', hex, key: np.key, what: np.what, rot: np.rot });
        return;
      }
      // 外交の提案で領土・非武装の帯のマスを選んでいる間 (S4-13)
      const dp = diploPickRef.current;
      if (dp && cell && phaseRef.current === 'play') {
        dp(cell.chunkId * 1024 + cell.local);
        return;
      }
      if (phaseRef.current === 'found') {
        // 建国画面: 首都の場所を選ぶ。できるかどうかは sim の canFoundAt の答え (いまは sim 待ち)
        v.renderer.selected = cell ? [cell.col, cell.row] : [-1, -1];
        v.requestDraw();
        if (cell) clientRef.current?.send({ type: 'foundCheck', hex: cell.chunkId * 1024 + cell.local });
        else {
          setSpot(undefined);
          previewRef.current?.set(v, undefined);
        }
        return;
      }
      // 艦・航空団の行き先 (S2-26)
      if (navalPick && cell && phaseRef.current === 'play') {
        const hex = cell.chunkId * 1024 + cell.local;
        const p = navalPick;
        // 空挺 (11/14): 空域を押す → その空域へ寄る → 中のマスを押すと降りる。ほかの空域を押したら選び直し
        if (p.kind === 'paraZone' || (p.kind === 'paraHex' && Math.floor(hex / CHUNK_STRIDE) !== p.zone)) {
          const zone = Math.floor(hex / CHUNK_STRIDE);
          const mid = hexToColRow(v, zone * CHUNK_STRIDE + 12 * 25 + 12);
          if (mid) v.focusCell(mid[0], mid[1], 18);
          setNavalPick({ ...p, kind: 'paraHex', zone });
          window.setTimeout(pushNaval, 0);
          return;
        }
        if (p.kind === 'paraHex') {
          send({ kind: 'paradrop', unitIds: p.units ?? [], wingId: p.ids[0], target: hex } as UiCommand);
          setNavalPick(undefined);
          window.setTimeout(pushNaval, 0);
          return;
        }
        if (p.kind === 'shipMove') send({ kind: 'shipMove', shipIds: p.ids, target: hex });
        else if (p.kind === 'shipLand') send({ kind: 'landShip', shipId: p.ids[0], target: hex });
        else if (p.kind === 'airMission') send({ kind: 'airMission', wingIds: p.ids, mission: p.mission as 'superiority', hex });
        else if (p.kind === 'flightMission') send({ kind: 'flightMission', id: p.ids[0], mission: p.mission, hex } as UiCommand);
        // 軌道 (S2-39): 空域 = 区画の番号
        else if (p.kind === 'launchSat') send({ kind: 'launch', site: p.ids[0], payload: 'satellite', zone: Math.floor(hex / CHUNK_STRIDE) } as UiCommand);
        else if (p.kind === 'satWatch') send({ kind: 'satWatch', sat: p.ids[0], zone: Math.floor(hex / CHUNK_STRIDE) } as UiCommand);
        else if (p.kind === 'launchIcbm') setIcbmAsk({ site: p.ids[0], target: hex, wmd: ledgerRef.current?.wmd?.count ?? 0, heavy: ledgerRef.current?.wmd?.heavy?.count ?? 0 });
        else send({ kind: 'airBase', wingIds: p.ids, hex });
        setNavalPick(undefined);
        return;
      }
      if (orderMode && cell) {
        issue(orderMode, cell.chunkId * 1024 + cell.local);
        return;
      }
      // 戦場の印を押したら戦場の数字
      const bm = battleLayerRef.current?.pick(v, sx, sy);
      if (bm) {
        battleIdRef.current = bm.id;
        setBattle({ id: bm.id, info: undefined });
        clientRef.current?.send({ type: 'battleInfo', id: bm.id });
        selectUnits([]);
        setSelected(undefined);
        return;
      }
      battleIdRef.current = undefined;
      setBattle(undefined);
      // 艦の札・空港の数の丸
      const np = navalLayerRef.current?.pick(v, sx, sy);
      if (np) {
        setNavalSel(np.ships ? { kind: 'ships', ids: np.ships.ids } : { kind: 'wings', ids: np.wings!.ids });
        setNavalPick(undefined);
        selectUnits([]);
        setSelected(undefined);
        window.setTimeout(pushNaval, 0);
        return;
      }
      if (navalSelRef.current) {
        setNavalSel(undefined);
        window.setTimeout(pushNaval, 0);
      }
      // 海の道の線 (11/16): 押したら線の中身
      const lp = seaLaneLayerRef.current?.pick(v, sx, sy);
      if (lp) {
        seaLaneLayerRef.current!.picked = lp.key;
        setLaneSel(lp.key);
        selectUnits([]);
        setSelected(undefined);
        v.requestDraw();
        return;
      }
      if (seaLaneLayerRef.current?.picked) {
        seaLaneLayerRef.current.picked = '';
        setLaneSel(undefined);
        v.requestDraw();
      }
      // 制海の重ね表示のあいだは、押した区画の制海を出す (S6-01)
      if (seaOnRef.current && cell) {
        setSeaPick(cell.chunkId);
        if (seaLayerRef.current) seaLayerRef.current.picked = cell.chunkId;
        selectUnits([]);
        setSelected(undefined);
        v.requestDraw();
        return;
      }
      // 部隊が近くにあれば部隊を選ぶ。Shift なら足す
      const picked = unitLayerRef.current?.pick(v, sx, sy) ?? [];
      if (picked.length) {
        const ids = picked.map((u) => u.id);
        selectUnits(shift ? [...new Set([...selectedUnits, ...ids])] : ids);
        setSelected(undefined);
        v.renderer.selected = [-1, -1];
        v.requestDraw();
        return;
      }
      selectUnits([]);
      v.renderer.selected = cell ? [cell.col, cell.row] : [-1, -1];
      v.requestDraw();
      setSelected(cell);
    },
    [selectUnits, selectedUnits, orderMode, issue, navalPick, send, pushNaval],
  );

  const onCellLongPress = useCallback(
    (cell: CellRef | undefined, sx: number, sy: number) => {
      if (phaseRef.current !== 'play' || !cell) return;
      if (!ownSelected().length) return;
      setRing({ x: sx, y: sy, hex: cell.chunkId * 1024 + cell.local });
    },
    [ownSelected],
  );

  /** なぞる: 通ったマスを順に足す (同じマスは続けて足さない。防御物は 60 マスまで)。Shift = 始点と終点の一直線 */
  const onTrace = useCallback((sx: number, sy: number, phase: 'start' | 'move' | 'end', e: { shift: boolean }) => {
    const t = traceRef.current, v = viewRef.current;
    if (!t || !v) return;
    const cell = v.cellAtScreen(sx, sy);
    if (!cell) return;
    const h = cell.chunkId * 1024 + cell.local;
    if (phase === 'start') {
      unpickedRef.current = undefined;
      if (e.shift) setTrace({ ...t, raw: [h], line: true });
      else if (t.line) setTrace({ ...t, raw: [h], line: false });
      // 防御物・建物: もう選んだマスを押すと外す (続けて押して置くとき)
      else if (typeof t.mode === 'object' && !('line' in t.mode) && t.raw.includes(h)) {
        unpickedRef.current = h;
        setTrace({ ...t, raw: t.raw.filter((x) => x !== h) });
      }
      else if (t.raw[t.raw.length - 1] !== h) setTrace({ ...t, raw: [...t.raw, h] });
      return;
    }
    if (t.line) {
      if (t.raw[1] !== h) setTrace({ ...t, raw: [t.raw[0], h] });
      return;
    }
    if (t.raw[t.raw.length - 1] === h) return;
    // 外したマスの上で指を動かした・離したときは足し直さない
    if (unpickedRef.current === h) return;
    unpickedRef.current = undefined;
    if (typeof t.mode !== 'string' && t.raw.includes(h)) return;
    if (typeof t.mode !== 'string' && t.raw.length >= 60) return;
    setTrace({ ...t, raw: [...t.raw, h] });
  }, []);

  const onBox = useCallback(
    (x0: number, y0: number, x1: number, y1: number, done: boolean) => {
      if (phaseRef.current !== 'play') return;
      if (!done) {
        setBox({ x0, y0, x1, y1 });
        return;
      }
      setBox(undefined);
      setRangeMode(false);
      const v = viewRef.current;
      const p = countriesRef.current.find((c) => c.isPlayer);
      if (!v || !p) return;
      // 四角で選ぶのは自分の国の部隊だけ
      const ids = (unitLayerRef.current?.inBox(v, x0, y0, x1, y1) ?? []).filter((u) => u.country === p.id).map((u) => u.id);
      selectUnits(ids);
      if (ids.length) setSelected(undefined);
    },
    [selectUnits],
  );

  const onSpeed = useCallback((s: Speed) => clientRef.current?.send({ type: 'setSpeed', speed: s }), []);
  // 空白キーで止める / 動かす、Esc で命令の取り消し
  const lastSpeed = useRef<Speed>(1);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'Escape') {
        setOrderMode(undefined);
        setLogOpen(false);
        setLedgerOpen(false);
      }
      if (e.key === '`') setDebugOn((d) => !d);
      if (e.key !== ' ') return;
      e.preventDefault();
      if (speed > 0) {
        lastSpeed.current = speed as Speed;
        onSpeed(0);
      } else onSpeed(lastSpeed.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [speed, onSpeed]);

  const onViewChunks = useCallback((ids: number[], hexPx: number) => {
    clientRef.current?.send({ type: 'view', chunkIds: ids, hexPx });
  }, []);

  const newWorld = useCallback((seed: number) => {
    setStatus('世界を作っている…');
    clientRef.current?.send({ type: 'newWorld', seed });
  }, []);
  const jumpToSite = useCallback((site: FoundingSite) => {
    const v = viewRef.current;
    const p = v && hexToColRow(v, site.hex);
    if (!v || !p) return;
    v.focusCell(p[0], p[1], 14);
    v.renderer.selected = [p[0], p[1]];
    clientRef.current?.send({ type: 'foundCheck', hex: site.hex });
  }, []);

  // 建国画面の間は「建国できる所」を重ね、色の可否を聞く。出たら元に戻す
  useEffect(() => {
    const v = viewRef.current, cl = clientRef.current;
    // 建国画面では資源の産地を寄りの手前から出す (設計部 21:30「近くの資源の産地」)
    if (infraRef.current && v) {
      infraRef.current.showDeposits = phase === 'found';
      infraRef.current.depositOnly = phase === 'found' ? new Set() : undefined;
      v.requestDraw();
    }
    if (phase === 'found') {
      v?.atlas.setOverlay('found');
      cl?.send({ type: 'overlay', kind: 'found' });
      cl?.send({ type: 'foundColors' });
    } else {
      v?.atlas.setOverlay(supplyOn ? 'supply' : 'none');
      cl?.send({ type: 'overlay', kind: supplyOn ? 'supply' : 'none' });
      if (v) previewRef.current?.set(v, undefined);
    }
    if (phase === 'defeat') cl?.send({ type: 'takeOverCandidates' });
    v?.requestDraw();
    // supplyOn の切り替えは toggleSupply が受け持つ (ここでは phase の変わり目だけ見る)
  }, [phase]);

  /** 開発用: もとからある国を動かす (建国が sim に入るまでのつなぎ) */
  const devPlay = useCallback(
    (country: number) => {
      send({ kind: 'setPlayer', isPlayer: true }, country);
      setStatus('');
      selectUnits([]);
      // 国の一覧は次の刻みで届く。すぐ見せるため手元でも替える
      setCountries(countriesRef.current.map((c) => ({ ...c, isPlayer: c.id === country })));
    },
    [send, selectUnits, setCountries],
  );

  void unitsVersion; // 部隊が届いたら一覧を描き直す
  const values = selected && viewRef.current?.atlas.valuesAt(selected.chunkId, selected.local);
  // 選んだマスの国に宣戦できるか・国の数字を sim に聞く (数字はゲームの 1 日ごとに聞き直す)
  const gameDay = Math.floor(tick / plain.ticksPerDay);
  const selCountry = selected && values ? values.controller || values.owner : 0;
  // 自分の国のマスを選んだら、建てられる物を聞く (S2-12)
  const selHex = selected ? selected.chunkId * 1024 + selected.local : -1;
  const selMine = !!(player && values && values.owner === player.id && values.controller === player.id);
  useEffect(() => {
    if (selHex >= 0 && selMine) clientRef.current?.send({ type: 'buildCheck', hex: selHex });
    // マスを替えたら大きな建物の影を消す
    setBuildPv(undefined);
    placingRef.current = undefined;
    setPlacingState(undefined);
    const v = viewRef.current;
    if (v && phaseRef.current === 'play') previewRef.current?.set(v, undefined);
  }, [selHex, selMine]);
  useEffect(() => {
    if (selCountry && player && selCountry !== player.id) clientRef.current?.send({ type: 'warCheck', target: selCountry });
    if (selCountry) clientRef.current?.send({ type: 'countryStats', country: selCountry });
  }, [selCountry, player, gameDay]);

  const selUnitInfos = selectedUnits.flatMap((id) => {
    const u = unitsRef.current.get(id);
    return u ? [u] : [];
  });
  // 任せた部隊を選んだとき: 担当の範囲と、次に行く先の矢印 (S2-37)
  useEffect(() => {
    const v = viewRef.current, l = delegateLayerRef.current;
    if (!v || !l) return;
    const marks = selUnitInfos
      .filter((u) => u.delegate)
      .map((u) => {
        const home = hexToColRow(v, u.delegate!.home), from = hexToColRow(v, u.hex);
        const t = u.delegate!.planned ?? (u.path?.length ? u.path[u.path.length - 1] : undefined);
        return home && from ? { home, from, to: t !== undefined ? hexToColRow(v, t) : undefined } : undefined;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const key = JSON.stringify(marks);
    if (key === delegateKeyRef.current) return;
    delegateKeyRef.current = key;
    l.set(v, marks);
  }, [selUnitInfos]);
  const canOrder = !!player && selUnitInfos.some((u) => u.country === player.id);
  /** 建国の保護の残り (か月。22:29 から保護は 72 か月 = 2,160 日。30 日を 1 か月に数える) */
  const protectionWeeks = player && player.protectedUntilTick > tick ? Math.ceil((player.protectedUntilTick - tick) / (plain.ticksPerDay * 30)) : undefined;
  // 開発: 灰燼弾の演出を見る (11/16 ユーザー「核爆弾とかの演出を見たい」)。sim には何もしない。
  // 首都から東へ 30 マスの所へ飛ばし、着弾まで見せる。止めていても見えるように、演出の時計だけ 0.25 秒ごとに進める
  const wmdDemo = () => {
    const v = viewRef.current;
    const a = strikeAnimRef.current;
    const cap = countriesRef.current.find((c) => c.id === player?.id)?.capital;
    const from = v && cap !== undefined && cap >= 0 ? hexToColRow(v, cap) : undefined;
    if (!v || !a || !from) return;
    const to: [number, number] = [from[0] + 30, Math.max(0, from[1] - 4)];
    v.focusCell(Math.round((from[0] + to[0]) / 2), Math.round((from[1] + to[1]) / 2), 7);
    const base = 1e9; // 本当の刻みと重ならない演出だけの時計
    const step = 250;
    let k = 0;
    a.setClock(v, base, step);
    a.setFlights(v, [{ id: -2, from: [from[0], from[1]], to, launched: base, land: base + 12, mine: true, wmd: true }]);
    const timer = window.setInterval(() => {
      k++;
      a.setClock(v, base + k, step);
      if (k >= 12) {
        window.clearInterval(timer);
        a.setFlights(v, []); // 落ちた: 着弾の光と輪
        window.setTimeout(() => a.setClock(v, tickRef.current, msPerTickRef.current), 5500);
      }
    }, step);
  };
  // 困ることの札 (11/16 ユーザー「大事なことを赤で」。troubles.ts・TroubleStrip.tsx)
  const troubles = player ? troublesOf({ player: player.id, tick, ledger, countries, units: unitsRef.current.values(), log }) : [];
  const onTrouble = (t: Trouble) => {
    const v = viewRef.current;
    const go = (hex: number) => {
      const p = v && hexToColRow(v, hex);
      if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
    };
    if (t.act.kind === 'ledger') {
      setLedgerTab('ledger');
      setLedgerOpen(true);
      setLogOpen(false);
    } else if (t.act.kind === 'log') {
      setLogOpen(true);
      setLedgerOpen(false);
      setUnread(0);
    } else if (t.act.kind === 'hex') go(t.act.hex);
    else {
      const u = unitsRef.current.get(t.act.ids[0]);
      selectUnits(t.act.ids);
      if (u) go(u.hex);
    }
  };

  // ---- メニュー 3 つ (ユーザー 11/16): 内政 / 軍事 / 外交・情報。いまある項目はどれかに入る ----
  const playing = phase === 'play';
  const menuGroups: MenuGroup[] = !playing
    ? []
    : [
        {
          key: 'home',
          label: '内政',
          icon: 'home',
          items: [
            { key: 'res', label: '資源', icon: 'resource', on: resOpen, hint: '資源の産地を地図に出す・一覧', onClick: () => setResOpen((o) => !o) },
            ...(player
              ? ([
                  { key: 'prod', label: '生産', icon: 'production', on: armyOpen && armyTab === 'prod', hint: '師団・船・飛行機を作る (生産の列)', onClick: openProd },
                  { key: 'build', label: '建築', icon: 'build', on: buildMenuOpen || !!(trace && fromMenuRef.current), hint: '建てる物を選んで、まとめて置く', onClick: () => openBuildMenu(!buildMenuOpen) },
                  { key: 'research', label: '研究', icon: 'research', on: researchOpen, onClick: () => openResearch(!researchOpen) },
                  { key: 'policy', label: '国の歩み', icon: 'policy', on: policyOpen, badge: policy?.idle ? 1 : undefined, hint: '国の方針を 1 つずつ進める (日数だけで進む)', onClick: () => { if (researchOpen) openResearch(false); setPolicyOpen((o) => !o); } },
                  { key: 'market', label: '相場', icon: 'market', on: marketOpen, onClick: () => setMarketOpen((o) => !o) },
                ] as MenuGroup['items'])
              : []),
          ],
        },
        {
          key: 'mil',
          label: '軍事',
          icon: 'mil',
          items: [
            ...(player
              ? ([
                  { key: 'army', label: '軍隊', icon: 'army', on: armyOpen && armyTab !== 'prod', hint: '自国の陸・海・空の部隊の一覧', onClick: openArmy },
                  { key: 'sky', label: '上空', icon: 'sky', on: skyOn, badge: skyOn ? 0 : (naval.fights?.length ?? 0), hint: '上空モード: 空域・任務・空中戦・編隊', onClick: () => setSkyOn((o) => !o) },
                ] as MenuGroup['items'])
              : []),
            { key: 'supply', label: '補給', icon: 'supply', on: supplyOn, hint: '補給の強さを地図に重ねる', onClick: toggleSupply },
            { key: 'seaCtl', label: '制海', icon: 'sea', on: seaOn, hint: '制海を地図に重ねる (海の区画を自国の制海で塗る。押すと点と制海)', onClick: () => {
              const next = !seaOn;
              setSeaOn(next);
              setSeaPick(undefined);
              const v = viewRef.current;
              if (v && seaLayerRef.current) {
                seaLayerRef.current.picked = -1;
                seaLayerRef.current.set(v, next, navalRef.current.seaZones ?? []);
              }
            } },
          ],
        },
        {
          key: 'dip',
          label: '外交・情報',
          icon: 'dip',
          note: protectionWeeks !== undefined ? `建国の保護 残り ${protectionWeeks} か月` : undefined,
          items: [
            ...(player
              ? ([{ key: 'diplo', label: '外交', icon: 'diplomacy', on: diploOpen, badge: diploOpen ? 0 : diploCount, hint: 'ほかの国との外交・貿易', onClick: () => setDiploOpen((o) => !o) }] as MenuGroup['items'])
              : []),
            {
              key: 'log',
              label: '記録',
              icon: 'log',
              on: logOpen,
              badge: logOpen ? 0 : unread,
              hint: '世界の記録',
              onClick: () => {
                setLogOpen((o) => !o);
                setLedgerOpen(false);
                setUnread(0);
              },
            },
            ...(player
              ? ([
                  { key: 'range', label: '範囲で選ぶ', icon: 'range', on: rangeMode, hint: '地図をなぞって部隊をまとめて選ぶ', onClick: () => setRangeMode((r) => !r) },
                  { key: 'news', label: '朝刊・年表', icon: 'news', on: newsOpen, onClick: () => setNewsOpen((o) => !o) },
                ] as MenuGroup['items'])
              : []),
            // ここから下は 3 つのどれにも入らない物。いちばん近い「外交・情報」へ
            ...(!SERVER ? ([{ key: 'save', label: '保存', icon: 'save', onClick: () => clientRef.current?.send({ type: 'save', slot: 'manual' }) }] as MenuGroup['items']) : []),
            ...(SERVER && player ? ([{ key: 'code', label: 'コードを使う', icon: 'code', on: redeemOpen, onClick: () => setRedeemOpen((o) => !o) }] as MenuGroup['items']) : []),
            { key: 'sound', label: '音と演出', icon: 'sound', on: fbOpen, onClick: () => setFbOpen((o) => !o) },
            ...(SERVER ? ([{ key: 'settings', label: '設定', icon: 'settings', on: settingsOpen, onClick: () => setSettingsOpen((o) => !o) }] as MenuGroup['items']) : []),
            ...(SERVER && canAdmin ? ([{ key: 'admin', label: '管理', icon: 'admin', on: !!adminOpen, onClick: () => setAdminOpen((o) => (o ? undefined : 'world')) }] as MenuGroup['items']) : []),
          ],
        },
      ];

  return (
    <div className="app">
      <RotateHint />
      <MapPane options={{ onCellTap, onCellLongPress, onViewChunks, onBox, boxMode: () => rangeRef.current, traceMode: () => !!traceRef.current && phaseRef.current === 'play', onTrace }} onReady={onReady} />
      {box && (
        <div
          className="select-box"
          style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }}
        />
      )}
      {phase !== 'start' && (
        <div className="top-stack">
          <TopBar
            tick={tick}
            speed={speed}
            onSpeed={onSpeed}
            status={status}
            countryName={player?.name}
            countryColor={player?.color}
            flag={player?.flag}
            leader={player?.leader}
            tension={tension}
            protectionWeeks={protectionWeeks}
            // 記録・研究・朝刊・相場・設定・コード・管理・保存は、下のメニュー 3 つへまとめた (11/16)
            worldSpeed={SERVER ? worldSpeed : undefined}
            net={SERVER && net ? (updateNotice?.state === 'stopped' && net.state !== 'down' ? { ...net, state: 'stopped' } : net) : undefined}
            extra={
              phase === 'play' && ledger && ledger.country === player?.id ? (
                <>
                  <ResStrip
                    ledger={ledger}
                    narrow={narrow}
                    open={ledgerOpen}
                    onOpen={() => {
                      setLedgerOpen((o) => !o);
                      setLogOpen(false);
                    }}
                  />
                  {ledger.auto?.on && (
                    <button
                      className={`auto-badge ${ledger.auto.status && ledger.auto.status !== 'daily' ? 'stopped' : ''}`}
                      title={ledger.auto.status && ledger.auto.status !== 'daily' ? '自動開拓: 止まっている' : '自動開拓: 動いている'}
                      onClick={() => {
                        setLedgerTab('auto');
                        setLedgerOpen(true);
                        setLogOpen(false);
                      }}
                    >
                      <span className="ab-long">自動</span>開拓
                    </button>
                  )}
                </>
              ) : undefined
            }
          />
          <div className="under-bar">
            {updateNotice && (
              <div className="update-note" role="status">
                {updateNotice.state === 'stopped'
                  ? '更新のため世界を止めています。新しい版で動き出すまで待ってください (止めている間は数えません)'
                  : `更新の日: ${new Date(updateNotice.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} に世界を止めます`}
                {updateNotice.note ? `。${updateNotice.note}` : ''}
              </div>
            )}
            {debugOn && <div className="devstats">{stats}</div>}
            {phase === 'play' && player && <TroubleStrip troubles={troubles} onAct={onTrouble} />}
            {playing && (
              <div className="mm-wrap">
                <MainMenu groups={menuGroups} variant="bar" />
                {(rangeMode || supplyOn) && (
                  <div className="mm-chips">
                    {rangeMode && (
                      <button className="mm-chip" onClick={() => setRangeMode(false)} aria-label="範囲で選ぶのをやめる">
                        <Icon name="range" size={16} /> なぞって選ぶ ×
                      </button>
                    )}
                    {supplyOn && (
                      <button className="mm-chip" onClick={toggleSupply} aria-label="補給の色を消す">
                        <Icon name="supply" size={16} /> 補給の色 ×
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          {phase === 'play' && peaceOffers.length > 0 && (
            <div className="offers" role="alert">
              {peaceOffers.map((o) => (
                <div key={o.from} className="offer">
                  <p>{countries.find((c) => c.id === o.from)?.name ?? '—'}が講和を申し入れてきた。いまの支配のまま戦争を終える。</p>
                  <div className="btn-row">
                    <button onClick={() => send({ kind: 'answerPeace', from: o.from, accept: false })}>断る</button>
                    <button className="primary" onClick={() => send({ kind: 'answerPeace', from: o.from, accept: true })}>
                      受ける
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {phase === 'found' && <div className="order-hint">明るい所ならどこでも首都にできます</div>}
          {orderMode && <div className="order-hint">{orderMode === 'move' ? '移動先' : '攻撃する所'}を地図で押す (Esc でやめる)</div>}
        </div>
      )}
      {phase === 'play' && (
        // 横向きのスマホの左下の丸いボタン (見た目部 8 章)。ほかの形では CSS で隠す
        <div className="map-btns">
          <MainMenu groups={menuGroups} variant="round" />
          {rangeMode && (
            <button className="rb on" onClick={() => setRangeMode(false)} aria-label="範囲で選ぶのをやめる" data-tip="範囲で選ぶのをやめる">
              <Icon name="range" size={20} />
            </button>
          )}
        </div>
      )}
      {SERVER && (phase === 'start' || net?.auth || srvIntro || titleWait) && (
        // サーバーの入口にも起動時の絵を敷く (11/16「最初の画面ならん」: 絵がこの端末だけの画面にしかなかった)。
        // 出だしの画面 (はじめて開いたときだけ) は、つながっても 1.8 秒は見せる
        <SplashFrame intro={srvIntro} onSkip={skipSrvIntro}>
          <div className="start-card join-card">
            <h1 className="game-title">嵐の環</h1>
            {titleWait ? (
              <>
                <p className="game-sub">Stormring</p>
                <p className="muted">架空の世界。平和から始まり、やがて戦争へ。</p>
                <button
                  className="primary"
                  onClick={() => {
                    setTitleWait(false);
                    (clientRef.current as ServerClient | undefined)?.start();
                  }}
                >
                  はじめる
                </button>
                <p className="muted small bgm-credit">
                  <a href={BGM_SITE} target="_blank" rel="noopener noreferrer">
                    {BGM_CREDIT}
                  </a>
                </p>
                {/* スマホは画面の向きをここでも選べる (横に回す / 縦のまま。11/16) */}
                <OrientationSetting />
              </>
            ) : joinWait ? (
              <>
                <p>
                  <b>ようこそ。</b>
                  {(pastedInvite ?? SERVER.invite)?.startsWith('add_') ? '端末を足すリンクで来ました。' : '招待のリンクで来ました。'}
                </p>
                <ol className="join-steps small">
                  <li className="on">この端末を登録する</li>
                  <li>{(pastedInvite ?? SERVER.invite)?.startsWith('add_') ? 'いつもの国で続ける' : '国を建てる (首都の場所・名前・旗)'}</li>
                </ol>
                <p className="small muted">登録すると、この端末だけに鍵が残り、次からはそのまま入れます。合言葉はいりません。スマホと PC など、端末はあとから足せます (設定 → 端末を足すリンク)。</p>
                <button
                  className="primary"
                  onClick={() => {
                    setJoinWait(false);
                    const c = clientRef.current as ServerClient | undefined;
                    if (pastedInvite) c?.joinWith(pastedInvite);
                    else c?.start();
                    setPastedInvite(undefined);
                  }}
                >
                  この端末を登録する
                </button>
              </>
            ) : net?.auth === 'none' ? (
              <>
                <p>この端末はまだ登録されていません。</p>
                <JoinPaste onJoin={pasteJoin} />
                <p className="small join-hint">
                  <b>ホーム画面から開いたとき</b>は、Safari で入っている端末 (同じ iPhone の Safari でも) の「設定 → 端末を足すリンク」でリンクを出し、コピーしてここに貼ってください。ホーム画面のアプリは Safari と保存場所が別です。
                </p>
                <p className="small muted">管理する人からもらった招待のリンクは、開くか、ここに貼ってください。</p>
              </>
            ) : net?.auth === 'rejected' ? (
              <>
                <p className="warn">入れませんでした: {net.reason}</p>
                <JoinPaste onJoin={pasteJoin} />
                <p className="small muted">
                  リンクは 1 回きりで期限があります。端末を足すリンクは 15 分で切れるので、切れていたら、もう一度出してください (設定 → 端末を足すリンク)。この端末が外されたときは、管理する人に新しい招待のリンクをもらってください。
                </p>
              </>
            ) : (
              <>
                <p>{registered ? `「${registered}」としてこの端末を登録した。つないでいる…` : `サーバー (${SERVER.url}) につないでいる…`}</p>
                {net?.state === 'down' && <p className="warn small">{net.reason ?? 'つながらない'} (先に `cd app && npm run server`)</p>}
                {status && !registered && <p className="small">{status}</p>}
              </>
            )}
            <button onClick={() => (location.href = location.pathname + (location.search.includes('debug=1') ? '?debug=1' : ''))}>この端末だけで遊ぶ</button>
          </div>
        </SplashFrame>
      )}
      {phase === 'start' && !SERVER && (
        <StartScreen
          canContinue={saveInfo.exists && !saveInfo.unreadable}
          continueTick={saveInfo.tick}
          unreadable={saveInfo.exists ? saveInfo.unreadable : undefined}
          onNew={newWorld}
          status={status}
          onContinue={() => {
            setStatus('読み込んでいる…');
            clientRef.current?.send({ type: 'load' });
          }}
        />
      )}
      {phase === 'found' && (
        <FoundScreen
          sites={sites}
          spot={spot}
          colors={colorChoices}
          onJump={jumpToSite}
          onCancel={() => {
            setPhase('play');
            if (viewRef.current) viewRef.current.renderer.selected = [-1, -1];
          }}
          startingKit={STARTING_KIT}
          onFound={(f) => spot && send({ kind: 'foundCountry', capitalHex: spot.hex, ...f })}
        />
      )}
      {phase === 'play' && wmdUse && (
        <WmdConfirm
          step={wmdUse.step}
          reason={wmdUse.reason}
          heavy={wmdUse.heavy}
          ash={ledger?.wmd?.count ?? 0}
          heavyCount={ledger?.wmd?.heavy?.count ?? 0}
          onCancel={() => {
            setWmdUse(undefined);
            const v = viewRef.current;
            if (v) eventLayerRef.current?.setRings(v, undefined);
          }}
          onNext={(heavy) => {
            if (wmdUse.step === 1) {
              wmdCarrierRef.current = wmdUse.carrier;
              wmdHeavyRef.current = heavy;
              setWmdUse(undefined);
              setOrderMode('wmdTarget');
              setStatus(`${heavy ? '天焼弾' : '灰燼弾'}: 地図で狙うマスを押す`);
              return;
            }
            if (wmdUse.target !== undefined) send({ kind: 'launchWmd', carrierId: wmdUse.carrier, targetHex: wmdUse.target, ...(wmdUse.heavy ? { heavy: true } : {}) } as UiCommand);
            setWmdUse(undefined);
            const v = viewRef.current;
            if (v) eventLayerRef.current?.setRings(v, undefined);
          }}
        />
      )}
      {adminOpen && canAdmin && phase !== 'start' && (
        <AdminScreen
          server={!!SERVER}
          state={adminState}
          gifts={gifts}
          people={people}
          newInvite={newInvite}
          countries={countries}
          me={player?.id}
          tick={tick}
          status={adminNote}
          devLog={adminLog}
          send={sendRaw}
          onGift={redeemCode}
          onClose={() => {
            setAdminOpen(undefined);
            setAdminNote('');
          }}
          initialTab={adminOpen}
          onResetSent={() => {
            resetSentRef.current = Date.now();
            setAdminNote('世界を消している…');
            window.setTimeout(() => {
              if (resetSentRef.current && Date.now() - resetSentRef.current >= 14000) {
                resetSentRef.current = 0;
                setAdminNote('サーバーから新しい世界が届かない (サーバーがまだ世界のリセットを受け付けていないかもしれない)');
              }
            }, 15000);
          }}
        />
      )}
      {settingsOpen && SERVER && phase !== 'start' && (
        <SettingsPanel devices={myDevices} link={deviceLink} pushKey={pushKey} pushState={pushState} devLogin={!!net?.player?.startsWith('dev:')} send={sendRaw} onClose={() => setSettingsOpen(false)} />
      )}
      {notice && (
        <button className="notice-toast" role="status" onClick={() => setNotice('')}>
          {notice}
        </button>
      )}
      {buildMenuOpen && phase === 'play' && player && !trace && (
        <BuildMenu
          lastBatch={lastBatch ? { name: lastBatch.name, jobs: batchJobs } : undefined}
          onPick={(mode) => {
            setBuildMenuOpen(false);
            fromMenuRef.current = true;
            setTrace({ mode, pace: 'normal', raw: [], line: false });
          }}
          onCancelBatch={() => {
            // 取り消しも少しずつ (サーバーの上限)。1 つずつは帳簿の「建設」から
            const c = clientRef.current;
            for (const j of batchJobs) {
              const cmd = { kind: 'cancelBuild', jobId: j.id } as UiCommand;
              if (c instanceof ServerClient) c.queueCmd(cmd);
              else send(cmd);
            }
            setLastBatch(undefined);
          }}
          onClose={() => setBuildMenuOpen(false)}
        />
      )}
      {redeemOpen && SERVER && phase === 'play' && player && (
        <div className="gift-panel panel" role="dialog" aria-label="コードを使う">
          <div className="panel-head">
            <h2>コードを使う</h2>
            <button className="icon-btn" onClick={() => setRedeemOpen(false)} aria-label="閉じる">
              ×
            </button>
          </div>
          <p className="small muted">もらったギフトコードを打つと、自分の国に入る (1 つのコードは 1 回きり)</p>
          <RedeemRow onRedeem={(code) => redeemCode(code, player.id)} />
          {adminNote && <p className="small">{adminNote}</p>}
        </div>
      )}
      {wmdFade > 0 && <div key={wmdFade} className="wmd-fade" aria-hidden onAnimationEnd={() => setWmdFade(0)} />}
      {phase === 'play' && <RelationKey view={viewRef.current} me={player} rows={diploRels} />}
      {phase === 'play' && resOpen && player && (
        <ResourcePanel view={viewRef.current} layer={resLayerRef.current} player={player.id} countries={countries} tick={tick} ledger={ledger && ledger.country === player.id ? ledger : undefined} onClose={() => setResOpen(false)} />
      )}
      {phase === 'play' && player && (
        <DiploHost
          client={clientRef.current}
          me={player.id}
          countries={countries}
          tick={tick}
          msPerTick={SERVER ? MS_PER_TICK_AT_X1 / (worldSpeed || 1) : MS_PER_TICK_AT_X1 / Math.max(1, speed)}
          open={diploOpen}
          onOpen={setDiploOpen}
          onMarket={() => {
            setDiploOpen(false);
            setMarketOpen(true);
          }}
          setPick={setDiploPick}
          onMapMarks={setDiploMarks}
          onCount={setDiploCount}
          onRelations={setDiploRels}
          onJumpHex={(hex) => {
            setDiploOpen(false);
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
          }}
        />
      )}
      {SERVER && phase !== 'start' && <ChatHost client={clientRef.current} me={player?.id ?? 0} countries={countries} />}
      {phase === 'play' && player && (
        <Stage5Host
          client={clientRef.current}
          me={player.id}
          countries={countries}
          onJump={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
          }}
        />
      )}
      {phase === 'play' && marketOpen && player && (
        <MarketHost client={clientRef.current} country={player.id} countries={countries} tick={tick} money={ledger?.res.money.stock} debug={debugOn} onClose={() => setMarketOpen(false)} />
      )}
      {phase === 'play' && newsOpen && (
        <NewspaperPanel
          editions={editions}
          history={history}
          onAsk={askNews}
          onJump={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
            setNewsOpen(false);
          }}
          onClose={() => setNewsOpen(false)}
          onReplay={() => {
            setNewsOpen(false);
            setReplayFrame({ day: 0, date: '' });
            clientRef.current?.send({ type: 'replay', op: 'start' });
          }}
        />
      )}
      {phase === 'play' && replayFrame && (
        <div className="replay-bar" role="status">
          <b className="num">{replayFrame.date || '…'}</b>
          <span className="small replay-head">{replayFrame.paused ? (replayFrame.headline ?? 'この日までの大きな出来事はない') : '国境の移り変わり (早送り)'}</span>
          <button
            className="small-btn"
            onClick={() => {
              const p = !replayFrame.paused;
              setReplayFrame({ ...replayFrame, paused: p });
              clientRef.current?.send({ type: 'replay', op: p ? 'pause' : 'resume' });
            }}
          >
            {replayFrame.paused ? '続ける' : '止める'}
          </button>
          <button className="small-btn" onClick={() => clientRef.current?.send({ type: 'replay', op: 'stop' })}>
            やめる
          </button>
        </div>
      )}
      {phase === 'play' && policyOpen && (
        <PolicyScreen view={policy} onClose={() => setPolicyOpen(false)} onCommand={(cmd) => send(cmd)} status={status} />
      )}
      {phase === 'play' && researchOpen && (
        <ResearchScreen
          data={research}
          narrow={narrow}
          onClose={() => openResearch(false)}
          onCommand={(cmd) => send(cmd)}
          onDesign={(node, alloc) => clientRef.current?.send({ type: 'designPreview', node, alloc })}
          preview={designPrev}
          onDesignCommand={(cmd) => send(cmd)}
          labs={ledger?.labs ? { count: ledger.labs.count, mul: ledger.labs.mul, nextMul: ledger.labs.nextMul } : undefined}
          status={status}
        />
      )}
      {phase === 'play' && ledgerOpen && ledger && ledger.country === player?.id && (
        <LedgerPanel
          ledger={ledger}
          countryName={player?.name}
          onClose={() => setLedgerOpen(false)}
          topLine={
            policyLine(policy) && (
              <button className={`pol-line ${policy?.idle ? 'idle' : ''}`} onClick={() => setPolicyOpen(true)} title="国の歩みを開く">
                <Icon name="policy" size={16} /> {policyLine(policy)}
              </button>
            )
          }
          prod={prodJobs}
          estimates={prodEst}
          onOpenProd={() => clientRef.current?.send({ type: 'prodCheck' })}
          onQueue={(unitType, count, model) => send({ kind: 'queueProduction', unitType, count, ...(model ? { model } : {}) })}
          onEditProd={(jobId, op) => send({ kind: 'editProduction', jobId, op })}
          onChangeGov={(gov) => send({ kind: 'changeGov', gov })}
          tension={tension}
          spawn={spawn}
          onSpawn={(item, hex) => send({ kind: 'setSpawn', item, hex })}
          away={awayState}
          onAwayPolicy={(policy) => send({ kind: 'setAwayPolicy', policy } as UiCommand)}
          onAutoReply={(rules) => send({ kind: 'setAutoReply', rules } as UiCommand)}
          onDisbandArmy={(army) => send({ kind: 'disbandArmy', army } as UiCommand)}
          onDevAway={
            DEV_TOOLS && !SERVER && player
              ? (on) => {
                  send({ kind: 'setAway', nation: player.id, on } as UiCommand);
                  // 留守のふりは速く進める (設計部 3a の詰め: ×360 相当。いちばん速い ×80 に)
                  clientRef.current?.send({ type: 'setSpeed', speed: on ? 80 : 1 });
                }
              : undefined
          }
          jobs={buildJobs}
          tab={ledgerTab}
          onTab={setLedgerTab}
          onAuto={(c) => send({ kind: 'setAutoColonize', ...c } as UiCommand)}
          onWmd={(op, heavy) => send({ kind: op === 'build' ? 'buildWmd' : 'dismantleWmd', ...(heavy ? { heavy: true } : {}) } as UiCommand)}
          onSell={(res, amount) => send({ kind: 'sellResource', res, amount } as UiCommand)}
          onCmd={send}
          pickingMark={orderMode === 'autoMark'}
          onPickMark={() => setOrderMode((m) => (m === 'autoMark' ? undefined : 'autoMark'))}
          onRush={(jobId) => send({ kind: 'rushBuild', jobId })}
          onCancelJob={(jobId) => send({ kind: 'cancelBuild', jobId })}
          onJumpHex={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
          }}
          onHeritage={
            heritageOn
              ? () => {
                  setLedgerOpen(false);
                  setHeritageOpen(true);
                }
              : undefined
          }
        />
      )}
      {phase === 'play' && heritageOpen && heritageOn && (
        <HeritageList
          me={player?.id}
          countries={countries}
          ownerOf={heritageOwnerOf}
          onJump={(s) => {
            const v = viewRef.current;
            if (!v) return;
            v.focusCell(s.q, s.r, Math.max(v.cam.hexPx, 16));
            setHeritageOpen(false);
          }}
          onClose={() => setHeritageOpen(false)}
        />
      )}
      {phase === 'play' && logOpen && (
        <LogPanel
          entries={log}
          player={player?.id}
          flagOf={(id) => countries.find((c) => c.id === id)?.flag}
          onClose={() => setLogOpen(false)}
          onJump={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 14));
            // スマホでは記録が地図をおおうので閉じる
            if (window.innerWidth < 900) setLogOpen(false);
          }}
        />
      )}
      {phase === 'defeat' && (
        <DefeatScreen
          countryName={fallen ?? ''}
          wait={restartWait}
          candidates={takeOver.flatMap((id) => {
            const c = countries.find((k) => k.id === id);
            return c ? [c] : [];
          })}
          onJump={(c) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, c.capital);
            if (v && p) v.focusCell(p[0], p[1], 8);
          }}
          onTakeOver={(id) => send({ kind: 'takeOverCountry', country: id })}
          onRefound={() => {
            setSpot(undefined);
            setPhase('found');
          }}
          onNewWorld={() => {
            clientRef.current?.send({ type: 'saveInfo' });
            setPhase('start');
          }}
        />
      )}
      {phase === 'play' && seaOn && seaPick !== undefined && !logOpen && !ledgerOpen && !battle && !navalSel && !laneSel && (
        <SeaControlCard
          zone={seaPick}
          info={naval.seaZones?.find((z) => z.zone === seaPick)}
          onClose={() => {
            setSeaPick(undefined);
            if (seaLayerRef.current) seaLayerRef.current.picked = -1;
            viewRef.current?.requestDraw();
          }}
        />
      )}
      {phase === 'play' && !logOpen && !ledgerOpen && !battle && laneSel && airLanes.some((l) => airLaneKey(l) === laneSel) && (
        <AirLanePanel
          lane={airLanes.find((l) => airLaneKey(l) === laneSel)!}
          me={player?.id ?? 0}
          countries={countries}
          onClose={() => {
            if (seaLaneLayerRef.current) seaLaneLayerRef.current.picked = '';
            setLaneSel(undefined);
            viewRef.current?.requestDraw();
          }}
        />
      )}
      {phase === 'play' && !logOpen && !ledgerOpen && !battle && laneSel && lanes.some((l) => laneKey(l) === laneSel) && (
        <SeaLanePanel
          lane={lanes.find((l) => laneKey(l) === laneSel)!}
          me={player?.id ?? 0}
          countries={countries}
          onClose={() => {
            if (seaLaneLayerRef.current) seaLaneLayerRef.current.picked = '';
            setLaneSel(undefined);
            viewRef.current?.requestDraw();
          }}
        />
      )}
      {phase === 'play' && !logOpen && !ledgerOpen && battle && (
        <BattlePanel
          info={battle.info}
          countries={countries}
          onClose={() => {
            battleIdRef.current = undefined;
            setBattle(undefined);
          }}
        />
      )}
      {phase === 'play' && player && armyOpen && !skyOn && !logOpen && !ledgerOpen && !battle && (
        <ArmyPanel
          me={player}
          units={armyUnits}
          ships={naval.ships}
          wings={naval.wings}
          formations={naval.formations ?? []}
          away={awayState}
          ledger={ledger}
          place={(hex) => {
            const p = viewRef.current && hexToColRow(viewRef.current, hex);
            return p ? `マス ${p[0]},${p[1]}` : '';
          }}
          onPickUnits={(ids, hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 24));
            selectUnits(ids);
            setArmyOpen(false);
          }}
          onJump={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 16));
          }}
          onSky={() => {
            setArmyOpen(false);
            setSkyOn(true);
          }}
          onClose={() => setArmyOpen(false)}
          tab={armyTab}
          onTab={setArmyTab}
          onOpenProd={() => clientRef.current?.send({ type: 'prodCheck' })}
          prod={
            <ProdTab
              prod={prodJobs}
              estimates={prodEst}
              onQueue={(unitType, count, model) => send({ kind: 'queueProduction', unitType, count, ...(model ? { model } : {}) })}
              onEdit={(jobId, op) => send({ kind: 'editProduction', jobId, op })}
              spawn={spawn}
              onSpawn={(item, hex) => send({ kind: 'setSpawn', item, hex })}
              autoModel={ledger?.autoModel}
              onAutoModel={(on) => send({ kind: 'setAutoModel', on })}
            />
          }
        />
      )}
      {phase === 'play' && player && skyOn && !logOpen && !ledgerOpen && !battle && (
        <SkyPanel
          me={player.id}
          wings={naval.wings}
          formations={naval.formations ?? []}
          fights={naval.fights ?? []}
          countries={countries}
          place={(hex) => {
            const p = viewRef.current && hexToColRow(viewRef.current, hex);
            return p ? `マス ${p[0]},${p[1]}` : '';
          }}
          pick={navalPick}
          onPick={setNavalPick}
          onForm={(name, wingIds) => send({ kind: 'formFlight', name, wingIds } as UiCommand)}
          onDisband={(id) => send({ kind: 'disbandFlight', id } as UiCommand)}
          onStop={(ids) => {
            const w = naval.wings.find((x) => ids.includes(x.id));
            if (w) send({ kind: 'airMission', wingIds: ids, mission: 'none', hex: w.base });
          }}
          onJump={(hex) => {
            const v = viewRef.current;
            const p = v && hexToColRow(v, hex);
            if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 8));
          }}
          onClose={() => {
            setSkyOn(false);
            setNavalPick(undefined);
            setIcbmAsk(undefined);
          }}
          orbit={naval.orbit}
          sats={naval.sats}
          icbms={naval.icbms}
          tick={tick}
          msPerTick={SERVER ? MS_PER_TICK_AT_X1 / (worldSpeed || 1) : MS_PER_TICK_AT_X1 / Math.max(1, speed)}
          zonePlace={(zone) => {
            const p = viewRef.current && hexToColRow(viewRef.current, zone * CHUNK_STRIDE + 12 * 25 + 12);
            return p ? `マス ${p[0]},${p[1]} の空域` : `空域 ${zone}`;
          }}
          onAsat={(site, sat) => send({ kind: 'launch', site, payload: 'asat', sat } as UiCommand)}
          onRetire={(sat) => send({ kind: 'satRetire', sat } as UiCommand)}
          icbmAsk={icbmAsk}
          onIcbm={(load) => {
            if (icbmAsk) send({ kind: 'launch', site: icbmAsk.site, payload: 'icbm', target: icbmAsk.target, wmd: load === 'wmd', ...(load === 'heavy' ? { heavy: true } : {}) } as UiCommand);
            setIcbmAsk(undefined);
          }}
          onIcbmCancel={() => setIcbmAsk(undefined)}
        />
      )}
      {phase === 'play' && player && (naval.icbms ?? []).some((x) => !x.mine) && (
        // 狙われた国への大きな知らせ (S2-39。上空モードでなくても出す)
        <div className="icbm-alert" role="alert">
          {(naval.icbms ?? [])
            .filter((x) => !x.mine)
            .map((x) => {
              const p = viewRef.current && hexToColRow(viewRef.current, x.target);
              const ms = Math.max(0, x.land - tick) * (SERVER ? MS_PER_TICK_AT_X1 / (worldSpeed || 1) : MS_PER_TICK_AT_X1 / Math.max(1, speed));
              return (
                <button
                  key={x.id}
                  onClick={() => {
                    const v = viewRef.current;
                    if (v && p) v.focusCell(p[0], p[1], Math.max(v.cam.hexPx, 8));
                  }}
                >
                  {countries.find((c) => c.id === x.from)?.name ?? '—'} から大陸間弾道ミサイル 1 発 — 着弾まで 現実 {realSpan(ms)}
                  {p ? ` (マス ${p[0]},${p[1]})` : ''}
                </button>
              );
            })}
        </div>
      )}
      {phase === 'play' && !skyOn && !logOpen && !ledgerOpen && !battle && navalSel && (() => {
        const ships = navalSel.kind === 'ships' ? naval.ships.filter((s) => navalSel.ids.includes(s.id)) : undefined;
        const wings = navalSel.kind === 'wings' ? naval.wings.filter((w) => navalSel.ids.includes(w.id)) : undefined;
        const owner = ships?.[0]?.country ?? wings?.[0]?.country;
        const v = viewRef.current;
        const place = (hex: number) => {
          const p = v && hexToColRow(v, hex);
          return p ? `マス ${p[0]},${p[1]}` : '';
        };
        // 積める陸の部隊: 輸送船団のとなりのマスの自国の部隊 (10 部隊まで。上限は sim が確かめる)
        const convoy = ships?.find((s) => s.unitKey === 'convoy');
        const cAt = convoy && v ? hexToColRow(v, convoy.hex) : undefined;
        const near = cAt && v ? [...unitsRef.current.values()].filter((u) => u.country === player?.id && (() => { const p = hexToColRow(v, u.hex); return p && hexDist(p, cAt) === 1; })()).map((u) => u.id) : [];
        return (
          <NavalPanel
            key={`${navalSel.kind}/${navalSel.ids.join(',')}`}
            ships={ships}
            wings={wings}
            mine={owner === player?.id}
            place={place}
            zoneControl={(z) => naval.zones.find((x) => x.zone === z)?.control}
            seaAt={(h) => naval.seaZones?.find((x) => x.zone === Math.floor(h / 1024))}
            pick={navalPick}
            onPick={setNavalPick}
            loadable={near.length}
            onLoad={(shipId) => send({ kind: 'loadShip', shipId, unitIds: near.slice(0, Math.max(0, ((sh) => sh?.cargoRoom ?? 10 - (sh?.cargo.length ?? 0))(naval.ships.find((x) => x.id === shipId)))) })}
            onMerge={owner === player?.id ? (shipIds) => send({ kind: 'mergeShips', shipIds } as UiCommand) : undefined}
            onDisband={owner === player?.id ? (what, ids) => send(what === 'ships' ? { kind: 'disbandUnits', shipIds: ids } : { kind: 'disbandUnits', wingIds: ids }) : undefined}
            paraAt={owner === player?.id ? (w) => [...unitsRef.current.values()].filter((u) => u.country === player?.id && u.hex === w.base && unitDefs[u.type]?.key === 'airborne').map((u) => u.id) : undefined}
            onWmd={ledger?.wmd?.count || ledger?.wmd?.heavy?.count ? (wingId) => setWmdUse({ step: 1, carrier: wingId }) : undefined}
            onStopMission={(ids) => {
              const w = naval.wings.find((x) => ids.includes(x.id));
              if (w) send({ kind: 'airMission', wingIds: ids, mission: 'none', hex: w.base });
            }}
            onClose={() => {
              setNavalSel(undefined);
              setNavalPick(undefined);
              window.setTimeout(pushNaval, 0);
            }}
          />
        );
      })()}
      {phase === 'play' && !logOpen && !ledgerOpen && !battle && selUnitInfos.length > 0 && (
        <UnitPanel
          units={selUnitInfos}
          countries={countries}
          onClose={() => selectUnits([])}
          onSelect={canOrder ? (ids) => selectUnits(ids) : undefined}
          onMerge={canOrder ? (ids) => send({ kind: 'mergeUnits', unitIds: ids } as UiCommand) : undefined}
          onGather={canOrder ? (ids, hex) => send({ kind: 'move', unitIds: ids, target: hex }) : undefined}
          onDisband={canOrder ? (ids) => send({ kind: 'disbandUnits', unitIds: ids }) : undefined}
          orderMode={orderMode === 'awayAdvance' || orderMode === 'awayArrow' || orderMode === 'autoMark' || orderMode === 'delegateTarget' || orderMode === 'wmdTarget' ? undefined : orderMode}
          away={
            canOrder ? (
              <>
              {(() => {
                const mine = selUnitInfos.filter((u) => u.country === player?.id);
                const ids = mine.map((u) => u.id);
                const army = awayState?.armies.find((a) => (a.front?.length || a.arrows?.stages.length) && ids.some((id) => a.units.includes(id)));
                return (
                  <DelegateSection
                    units={mine}
                    blocked={army ? `「${army.name}」に作戦の線がある。作戦の線を消すと任せられる` : undefined}
                    picking={orderMode === 'delegateTarget'}
                    onSet={(c) => send({ kind: 'setDelegate', target: ids, ...c } as UiCommand)}
                    onPickTarget={(c) => {
                      delegatePendingRef.current = { ids, cmd: c };
                      setOrderMode((m) => (m === 'delegateTarget' ? undefined : 'delegateTarget'));
                    }}
                  />
                );
              })()}
              {ledger?.wmd?.count || ledger?.wmd?.heavy?.count ? (
                (() => {
                  const mb = selUnitInfos.find((u) => u.country === player?.id && unitDefs[u.type]?.missile);
                  return mb ? (
                    <div className="away-btns">
                      <button className="small-btn danger-btn" onClick={() => setWmdUse({ step: 1, carrier: mb.id })}>
                        {ledger?.wmd?.count ? '灰燼弾' : ''}{ledger?.wmd?.count && ledger?.wmd?.heavy?.count ? '・' : ''}{ledger?.wmd?.heavy?.count ? '天焼弾' : ''}を使う…
                      </button>
                    </div>
                  ) : null;
                })()
              ) : null}
              {(() => {
                // 海を渡るのは輸送船団で (NAV-05): となりのマスにいる自国の輸送船団に積む → 船を動かす → 上陸
                const v = viewRef.current;
                const mine = selUnitInfos.filter((u) => u.country === player?.id && !u.atSea);
                if (!v || !mine.length) return null;
                const near = naval.ships.filter((sh) => {
                  if (sh.country !== player?.id || sh.unitKey !== 'convoy') return false;
                  const sp = hexToColRow(v, sh.hex);
                  return !!sp && mine.some((u) => {
                    const up = hexToColRow(v, u.hex);
                    return up && hexDist(up, sp) <= 1;
                  });
                });
                return near.length ? (
                  <div className="away-btns">
                    {near.map((sh) => (
                      <button key={sh.id} className="small-btn" onClick={() => send({ kind: 'loadShip', shipId: sh.id, unitIds: mine.map((u) => u.id).slice(0, Math.max(0, sh.cargoRoom ?? 10 - sh.cargo.length)) } as UiCommand)}>
                        輸送船団に積む ({sh.cargo.length} 積み)
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="small muted sea-note">海を渡るときは、となりの海の輸送船団に積んでから船を動かし、浅い海から上陸する。</p>
                );
              })()}
              <RefitSection
                unitIds={selUnitInfos.filter((u) => u.country === player?.id).map((u) => u.id)}
                options={refitOpts}
                busy={research?.refits ?? []}
                onAsk={(unitIds) => {
                  // 改装中の部隊の進みも要るので、研究の知らせも頼む (研究の画面と同じ)
                  if (!researchOpen) clientRef.current?.send({ type: 'research', open: true });
                  clientRef.current?.send({ type: 'refitOptions', unitIds });
                }}
                onRefit={(unitIds, to) => {
                  send({ kind: 'refit', unitIds, to });
                  window.setTimeout(() => clientRef.current?.send({ type: 'refitOptions', unitIds }), 300);
                }}
              />
              <AwaySection
                unitIds={selUnitInfos.filter((u) => u.country === player?.id).map((u) => u.id)}
                state={awayState}
                picking={orderMode === 'awayAdvance'}
                onMakeArmy={(units) => send({ kind: 'setArmy', units } as UiCommand)}
                onDisband={(army) => send({ kind: 'disbandArmy', army } as UiCommand)}
                onOrder={sendAway}
                onPickAdvance={(t) => {
                  awayTargetRef.current = t;
                  setOrderMode((m) => (m === 'awayAdvance' ? undefined : 'awayAdvance'));
                }}
                pickingArrow={orderMode === 'awayArrow'}
                onPickArrow={(army) => {
                  awayTargetRef.current = { army };
                  setOrderMode((m) => (m === 'awayArrow' ? undefined : 'awayArrow'));
                }}
                onClearArrows={(army) => send({ kind: 'setArrows', army, stages: [] } as UiCommand)}
                onClearFront={(army) => send({ kind: 'setFrontLine', army, line: [] } as UiCommand)}
                onTraceLine={(t, kind) => {
                  setTrace({ mode: { line: kind, ...('army' in t ? { army: t.army } : { units: t.units }) }, pace: 'normal', raw: [], line: false });
                }}
              />
              </>
            ) : undefined
          }
          onOrder={
            canOrder
              ? (k) => {
                  if (k === 'hold') issue('hold', -1);
                  else setOrderMode((m) => (m === k ? undefined : k));
                }
              : undefined
          }
          onTrain={
            canOrder
              ? (on) => {
                  const ids = selUnitInfos.filter((u) => u.country === player?.id).map((u) => u.id);
                  if (ids.length) send({ kind: on ? 'train' : 'stopTrain', unitIds: ids });
                }
              : undefined
          }
        />
      )}
      {phase === 'play' && !logOpen && !ledgerOpen && !battle && selUnitInfos.length === 0 && selected && values && (
        <CellPanel
          col={selected.col}
          row={selected.row}
          values={values}
          countries={countries}
          player={player}
          protectionWeeks={protectionWeeks}
          warBlocked={warBlock && warBlock.target === selCountry ? warBlock.reason : null}
          stats={countryStats && countryStats.country === selCountry ? countryStats : undefined}
          onDeclareWar={(target) => send({ kind: 'declareWar', target })}
          onProposePeace={(target) => send({ kind: 'proposePeace', target })}
          onClose={() => {
            setSelected(undefined);
            if (viewRef.current) {
              viewRef.current.renderer.selected = [-1, -1];
              viewRef.current.requestDraw();
            }
          }}
          onDevPlay={DEV_TOOLS ? devPlay : undefined}
          hex={selHex}
          place={buildOpts?.hex === selHex ? buildOpts.place : undefined}
          onCmd={send}
        >
          {heritageOn && (() => {
            const s = heritageAt(selected.col, selected.row);
            return s ? <HeritageBox site={s} owner={values.owner} countries={countries} /> : null;
          })()}
          {player && supplyOn && (() => {
            const d = depots.find((x) => x.hex === selected.chunkId * 1024 + selected.local);
            return d ? (
              <div className="depot-box">
                <h3>補給の拠点</h3>
                <p className="small num">
                  糧食 {bigNum(d.food)}・燃料 {bigNum(d.fuel)}・弾薬 {bigNum(d.ammo)} <span className="muted">/ 上限 {bigNum(d.max)}</span>
                </p>
                <button className={d.priority ? 'on' : ''} aria-pressed={d.priority} onClick={() => send({ kind: 'prioritizeDepot', hex: d.hex, on: !d.priority })}>
                  {d.priority ? '優先をやめる' : 'この拠点を優先する'}
                </button>
              </div>
            ) : null;
          })()}
          {player && values.controller === player.id && values.owner === player.id && (
            <BuildSection
              key={selected.chunkId * 1024 + selected.local}
              hex={selected.chunkId * 1024 + selected.local}
              options={buildOpts}
              here={infraRef.current?.at(selected.chunkId, selected.local)}
              jobs={buildJobs}
              onBuild={(key, rot, at) => send({ kind: 'build', hex: at ?? selected.chunkId * 1024 + selected.local, building: key, rot })}
              onFort={(key, rot, at) => send({ kind: 'buildFort', hex: at ?? selected.chunkId * 1024 + selected.local, fort: key, rot })}
              onPreview={(key, what, rot) => clientRef.current?.send({ type: 'buildPreview', hex: placingRef.current?.hex ?? selected.chunkId * 1024 + selected.local, key, what, rot })}
              placing={placing}
              setPlacing={setPlacing}
              preview={buildPv}
              onPreviewEnd={() => {
                setBuildPv(undefined);
                const v = viewRef.current;
                if (v) previewRef.current?.set(v, undefined);
              }}
              onDemolish={(what) => send({ kind: 'demolish', hex: selected.chunkId * 1024 + selected.local, what })}
              onRepair={() => send({ kind: 'repair', hex: selected.chunkId * 1024 + selected.local })}
              onCancel={(jobId) => send({ kind: 'cancelBuild', jobId })}
              onTrace={(mode) => {
                setSelected(undefined);
                setTrace({ mode, pace: 'normal', raw: [], line: false });
              }}
              onAmmoShare={(permille) => {
                const hex = selected.chunkId * 1024 + selected.local;
                send({ kind: 'setAmmoShare', hex, permille });
                clientRef.current?.send({ type: 'buildCheck', hex });
              }}
              onGate={(toGate) => send(toGate ? { kind: 'convertGate', hex: selected.chunkId * 1024 + selected.local } : { kind: 'convertWall', hex: selected.chunkId * 1024 + selected.local })}
            />
          )}
        </CellPanel>
      )}
      {tabState !== 'ok' && (
        <div className="tab-note" role="alert">
          <p>{tabState === 'other' ? 'この端末の別のタブで遊んでいます。このタブは自動の保存をしません。' : '別のタブで遊び始めたので、このタブは止めました (保存しません)。'}</p>
          <button className="primary" onClick={playHere}>
            このタブで遊ぶ
          </button>
        </div>
      )}
      {trace && phase === 'play' && (
        <TraceBar
          mode={trace.mode}
          pace={trace.pace}
          cells={trace.raw.length}
          plan={tracePlan}
          onPace={(pace) => setTrace({ ...trace, pace })}
          onClear={() => setTrace({ ...trace, raw: [], line: false })}
          onClose={() => {
            setTrace(undefined);
            fromMenuRef.current = false;
          }}
          onMenu={
            fromMenuRef.current
              ? () => {
                  setTrace(undefined);
                  setBuildMenuOpen(true);
                }
              : undefined
          }
          onBuild={() => {
            const pl = tracePlan;
            if (!pl) return;
            if (typeof pl.mode === 'object' && 'line' in pl.mode && pl.mode.line === 'front') {
              if (pl.mode.army !== undefined) send({ kind: 'setFrontLine', army: pl.mode.army, line: pl.hexes.slice(0, 60) } as UiCommand);
              setTrace(undefined);
              return;
            }
            if (typeof pl.mode === 'object' && 'line' in pl.mode) {
              const m = pl.mode as { line: 'holdLine' | 'fallback'; army?: number; unit?: number; units?: number[] };
              const order: AwayOrderView = m.line === 'holdLine' ? { kind: 'holdLine', line: pl.hexes } : { kind: 'fallback', line: pl.hexes };
              sendAway(m.army !== undefined ? { army: m.army } : { units: m.units ?? (m.unit !== undefined ? [m.unit] : []) }, order);
              setTrace(undefined);
              return;
            }
            // 置けないマスは飛ばす (防御物・建物)。道路・鉄道は置ける所までの線
            const hexes = typeof pl.mode === 'string' ? pl.hexes.slice(0, pl.count + 1) : pl.hexes.filter((h) => !pl.bad.includes(h));
            clientRef.current?.send({ type: 'traceBuild', mode: pl.mode, hexes, pace: trace.pace });
            if (pl.mode === 'road' || pl.mode === 'rail' || (typeof pl.mode === 'object' && ('fort' in pl.mode || 'building' in pl.mode))) {
              const key = typeof pl.mode === 'string' ? pl.mode : 'fort' in pl.mode ? pl.mode.fort : pl.mode.building;
              setLastBatch({ name: traceName(pl.mode), key, hexes });
            }
            // メニューから始めたときは、同じ物のまま続けて置ける
            if (fromMenuRef.current) setTrace({ ...trace, raw: [], line: false });
            else setTrace(undefined);
          }}
        />
      )}
      {ring && (
        <OrderRing
          x={ring.x}
          y={ring.y}
          onClose={() => setRing(undefined)}
          onPick={(o) => {
            issue(o, ring.hex);
            setRing(undefined);
          }}
        />
      )}
      {/* 左下の記録の 3 行 (log-peek) はやめた (11/13 ユーザー「左下の字幕消して」)。記録は「記録」のボタンで見る */}
      {DEV_TOOLS && !SERVER && phase !== 'start' && (
        <div className="devtools">
          <button onClick={() => clientRef.current?.send({ type: 'devGrowMap' })}>開発: 地図を広げる</button>
          <button onClick={() => clientRef.current?.send({ type: 'devAdvance', ticks: 24 * 30 })}>開発: 30 日進める</button>
          {phase === 'play' && player && <button onClick={() => clientRef.current?.send({ type: 'devSkyDemo' })}>開発: 空の試し</button>}
          {phase === 'play' && player && <button onClick={wmdDemo}>開発: 灰燼弾の演出</button>}
          {phase === 'play' && player && (
            <button
              aria-pressed={!fogOn}
              className={fogOn ? '' : 'on'}
              onClick={() => {
                clientRef.current?.send({ type: 'fog', on: !fogOn });
                setFogOn(!fogOn);
              }}
            >
              開発: 霧を{fogOn ? '消す' : '戻す'}
            </button>
          )}
          {phase === 'play' && player && !SERVER && (
            <button
              onClick={() => {
                // 現実 1 時間 (720 刻み) を、閉じていた扱い (留守) でまとめて進め、朝刊を出す
                devNewsFromRef.current = tickRef.current;
                send({ kind: 'setAway', nation: player.id, on: true } as UiCommand);
                clientRef.current?.send({ type: 'devAdvance', ticks: 720 });
              }}
            >
              開発: 1 時間進める
            </button>
          )}
          {GIFT_TOOLS && phase === 'play' && player && !SERVER && (
            <button className={adminOpen ? 'on' : ''} aria-pressed={!!adminOpen} onClick={() => setAdminOpen((o) => (o ? undefined : 'gift'))}>
              開発: ギフト
            </button>
          )}
        </div>
      )}
      <FxOverlay />
      {fbOpen && <FeedbackPanel onClose={() => setFbOpen(false)} />}
    </div>
  );
}

/** スマホの幅か (幅 900 未満。app.css の 44px の線と同じ) */
function useNarrow(): boolean {
  const q = '(max-width: 899px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** 表示の列・行どうしの六角形の距離 (odd-r。となりの判定だけに使う) */
function hexDist(a: [number, number], b: [number, number]): number {
  const cube = ([c, r]: [number, number]) => {
    const x = c - (r - (r & 1)) / 2;
    return [x, r, -x - r];
  };
  const [ax, ay, az] = cube(a), [bx, by, bz] = cube(b);
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by), Math.abs(az - bz));
}
