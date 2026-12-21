import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Coffee,
  ExternalLink,
  Github,
  Layers,
  LogOut,
  Moon,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Sun,
  Timer,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppSettings,
  EtaDisplayMode,
  RouteVariantMode,
  ThemeMode,
  TimeFormat,
} from '../hooks/useAppSettings';
import {
  APP_NAME,
  APP_VERSION,
  BUY_ME_A_COFFEE_URL,
  GITHUB_REPO_URL,
} from '../lib/appMeta';
import { getStandaloneUrl, isEmbeddedPreview } from '../lib/firebase';

interface SettingsViewProps {
  user: User | null;
  signingIn: boolean;
  favoriteCount: number;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onNotify: (message: string, kind?: 'info' | 'success' | 'error') => void;
  onClose: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

const EDGE_ZONE_PX = 32;
const SWIPE_BACK_THRESHOLD_PX = 68;

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div
      className="grid rounded-xl bg-zinc-200/80 p-1 dark:bg-zinc-800/90"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`rounded-lg py-1.5 text-xs font-bold transition-all ${
              active
                ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-700 dark:text-white'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SettingsView({
  user,
  signingIn,
  favoriteCount,
  settings,
  onUpdateSettings,
  onNotify,
  onClose,
  onSignIn,
  onSignOut,
}: SettingsViewProps) {
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  // Left/right edge inward swipe-back gesture
  const touchStartRef = useRef<{
    x: number;
    y: number;
    edge: 'left' | 'right' | null;
    lockedHorizontal: boolean;
  } | null>(null);
  const [swipeProgress, setSwipeProgress] = useState<{
    edge: 'left' | 'right';
    distance: number;
  } | null>(null);

  const handleBack = () => {
    if (showPrivacy) setShowPrivacy(false);
    else onClose();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const vw = window.innerWidth;
    let edge: 'left' | 'right' | null = null;
    if (t.clientX <= EDGE_ZONE_PX) edge = 'left';
    else if (t.clientX >= vw - EDGE_ZONE_PX) edge = 'right';
    touchStartRef.current = { x: t.clientX, y: t.clientY, edge, lockedHorizontal: false };
    setSwipeProgress(null);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!start || !start.edge || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const inwardDist = start.edge === 'left' ? dx : -dx;
    if (!start.lockedHorizontal) {
      if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
        touchStartRef.current = null;
        setSwipeProgress(null);
        return;
      }
      if (inwardDist > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        start.lockedHorizontal = true;
      }
    }
    if (start.lockedHorizontal && inwardDist > 0) {
      setSwipeProgress({ edge: start.edge, distance: Math.min(inwardDist, 140) });
    }
  };

  const handleTouchEnd = () => {
    const prog = swipeProgress;
    touchStartRef.current = null;
    setSwipeProgress(null);
    if (prog && prog.distance >= SWIPE_BACK_THRESHOLD_PX) {
      handleBack();
    }
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const [healthRes, swReg] = await Promise.all([
        fetch(`/api/health?t=${Date.now()}`, { cache: 'no-store' }),
        'serviceWorker' in navigator
          ? navigator.serviceWorker.getRegistration().catch(() => undefined)
          : Promise.resolve(undefined),
      ]);

      let serverVersion: string | null = null;
      if (healthRes.ok) {
        const data = (await healthRes.json()) as { version?: string };
        if (typeof data?.version === 'string') serverVersion = data.version;
      } else {
        throw new Error(`HTTP ${healthRes.status}`);
      }

      let hasSwUpdate = false;
      if (swReg) {
        try {
          await swReg.update();
          hasSwUpdate = Boolean(swReg.waiting || swReg.installing);
        } catch {
          // Ignore SW update check failures on unsupported contexts
        }
      }

      const hasNewVersion = Boolean(serverVersion && serverVersion !== APP_VERSION) || hasSwUpdate;

      if (hasNewVersion) {
        onNotify(
          `發現新版本${serverVersion ? `（${serverVersion}）` : ''}，正在更新…`,
          'success'
        );
        // Only clear BusNow static asset caches — never touch Google Auth, Firestore cache, or settings
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(
            keys.filter((k) => k.startsWith('busnow-')).map((k) => caches.delete(k))
          );
        }
        setTimeout(() => {
          window.location.reload();
        }, 450);
        return;
      }

      onNotify(`已經係最新版本（${APP_VERSION}）`, 'success');
    } catch {
      onNotify('無法檢查更新，請檢查網絡連線', 'error');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleShareApp = async () => {
    const shareUrl = window.location.origin;
    const shareData = {
      title: `${APP_NAME} — 香港實時到站`,
      text: '零廣告超極速香港巴士、小巴、港鐵、輕鐵同渡輪實時到站預報，自動按定位排序最愛車站！',
      url: shareUrl,
    };

    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share(shareData);
        return;
      }
    } catch (err) {
      // User cancelled native share sheet — do not show error
      if ((err as { name?: string })?.name === 'AbortError') return;
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      onNotify('已複製分享連結', 'success');
    } catch {
      onNotify('請直接複製瀏覽器網址分享給朋友', 'info');
    }
  };

  const embedded = isEmbeddedPreview();
  const standaloneUrl = getStandaloneUrl();

  const themeOptions: { id: ThemeMode; label: string }[] = [
    { id: 'system', label: '跟隨系統' },
    { id: 'light', label: '亮色' },
    { id: 'dark', label: '暗色' },
  ];

  const timeFormatOptions: { id: TimeFormat; label: string }[] = [
    { id: '12h', label: '12 小時制' },
    { id: '24h', label: '24 小時制' },
  ];

  const etaModeOptions: { id: EtaDisplayMode; label: string }[] = [
    { id: 'countdown', label: '尚餘時間' },
    { id: 'clock', label: '到站實際時間' },
  ];

  const routeVariantModeOptions: { id: RouteVariantMode; label: string }[] = [
    { id: 'expanded', label: '分開列出' },
    { id: 'grouped', label: '合埋一行' },
  ];

  const dragOffsetX = swipeProgress
    ? (swipeProgress.edge === 'left' ? 1 : -1) * Math.round(swipeProgress.distance * 0.25)
    : 0;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{
        transform: dragOffsetX ? `translateX(${dragOffsetX}px)` : undefined,
        transition: swipeProgress ? 'none' : 'transform 180ms ease-out',
      }}
      className="absolute inset-0 z-20 flex flex-col bg-[#EBEBF0] dark:bg-black"
    >
      {/* Visual Edge Swipe-Back Indicator */}
      {swipeProgress && (
        <div
          className={`pointer-events-none fixed top-1/2 z-50 -translate-y-1/2 flex items-center gap-1 rounded-full px-3 py-2 text-xs font-bold shadow-lg transition-colors ${
            swipeProgress.edge === 'left' ? 'left-3' : 'right-3'
          } ${
            swipeProgress.distance >= SWIPE_BACK_THRESHOLD_PX
              ? 'bg-amber-500 text-zinc-950'
              : 'bg-zinc-900/90 text-white dark:bg-zinc-100 dark:text-zinc-950'
          }`}
        >
          {swipeProgress.edge === 'left' ? (
            <>
              <ChevronLeft className="h-4 w-4" />
              <span>返回</span>
            </>
          ) : (
            <>
              <span>返回</span>
              <ChevronRight className="h-4 w-4" />
            </>
          )}
        </div>
      )}

      {/* Full-Page Header */}
      <header className="shrink-0 border-b border-zinc-300/70 bg-[#EBEBF0]/92 px-3.5 pt-safe backdrop-blur-xl dark:border-zinc-800/90 dark:bg-black/92">
        <div className="mx-auto flex min-h-[3.1rem] max-w-xl items-center justify-between gap-2 py-1">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-1 rounded-full border border-zinc-300/80 bg-white px-3 py-1.5 text-xs font-bold text-zinc-800 transition-transform active:scale-95 dark:border-zinc-700 dark:bg-[#1C1C1E] dark:text-zinc-100"
          >
            <ArrowLeft className="h-4 w-4" />
            返回
          </button>

          <h2 className="text-base font-extrabold tracking-tight text-zinc-950 dark:text-white">
            {showPrivacy ? '私隱及政策條例' : '設定'}
          </h2>

          <div className="w-[62px]" aria-hidden="true" />
        </div>
      </header>

      {/* Scrollable Full-Page Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pt-3.5 pb-6">
        <div className="mx-auto max-w-xl space-y-4">
          {showPrivacy ? (
            <article className="space-y-4 rounded-3xl border border-zinc-300/80 bg-white p-5 text-sm leading-relaxed text-zinc-700 shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-300">
              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  1. 定位資料使用說明
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  你的手機 GPS 位置只會於裝置本機即時計算「你與各收藏車站之間的距離」以作由近至遠排序之用。本應用程式不會把你的實時行蹤上傳、儲存於伺服器或分享予任何第三方。
                </p>
              </div>

              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  2. 帳號登入與雲端同步資料
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  當你選擇登入 Google 帳號，系統只會安全儲存你的用戶識別碼、所收藏的車站／路線清單及自訂車站別名，並受嚴格存取權限規則保護（僅限你本人讀寫）。本應用程式不含任何第三方追蹤廣告。
                </p>
              </div>

              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  3. 本機快取與偏好設定
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  為加快街頭 4G／5G 載入速度，外觀主題、12／24 小時制、最近搜尋紀錄及快取到站資訊會儲存在你的瀏覽器本機空間；登出帳號時會自動清除所有個人快取資料。
                </p>
              </div>

              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  4. 實時數據來源與免責聲明
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  所有巴士、專線小巴、港鐵、輕鐵、渡輪班次時間均取自香港特別行政區政府「資料一線通（DATA.GOV.HK）」及相關公共交通營辦商之公開實時介面；塞車及交通消息綜合自運輸署（特別交通消息、實時道路探測器及行車時間指示系統）、香港電台及商業電台實時交通消息。到站時間、車費及塞車提示僅供參考，實際行車安排以各營辦商最新公佈為準。
                </p>
              </div>

              <div>
                <h3 className="text-base font-bold text-zinc-950 dark:text-white">
                  5. 匿名使用統計
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  為了解活躍使用情況及改善體驗，本應用程式使用 Google Analytics 4 收集匿名流量與基本功能使用統計（例如瀏覽頁數、主畫面 PWA 開啟比例）。不會上傳你的 GPS 定位座標、個人電郵或用作廣告追蹤。
                </p>
              </div>

              <div className="border-t border-zinc-200/80 pt-3 text-[11px] text-zinc-400 dark:border-zinc-700/70 dark:text-zinc-500">
                最後更新：2026 年 12 月 · 版本 {APP_VERSION}
              </div>
            </article>
          ) : (
            <>
              {/* 1. Account & Sync Card */}
              <section className="overflow-hidden rounded-3xl border border-zinc-300/80 bg-white p-4 shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  帳號與雲端同步
                </h3>

                {user ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50 p-3 dark:border-zinc-700/70 dark:bg-zinc-900/70">
                      {user.photoURL ? (
                        <img
                          src={user.photoURL}
                          alt={user.displayName || '帳戶'}
                          className="h-11 w-11 rounded-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-900 text-sm font-bold text-white dark:bg-white dark:text-zinc-950">
                          {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-zinc-950 dark:text-white">
                          {user.displayName || 'Google 用戶'}
                        </p>
                        <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                          {user.email}
                        </p>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        <Cloud className="h-3 w-3" />
                        已同步
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        await onSignOut();
                        onNotify('已登出 Google 帳號', 'info');
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-100 py-2.5 text-sm font-semibold text-zinc-700 transition-colors hover:bg-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      <LogOut className="h-4 w-4" />
                      登出 Google 帳號
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                      無需登入即可直接使用及收藏常用車站（儲存於本機）。如需換機或跨裝置雲端同步，可隨時登入 Google 帳號，系統會自動將本機最愛與別名合併同步。
                    </p>

                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={onSignIn}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-950 py-3 text-sm font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-50 dark:bg-white dark:text-zinc-950"
                    >
                      {signingIn ? '正在開啟 Google 登入…' : 'Sign in with Google'}
                    </button>

                    {embedded && (
                      <a
                        href={standaloneUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-amber-500/15 py-2.5 text-xs font-bold text-amber-800 dark:text-amber-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open in Browser to Sign In
                      </a>
                    )}
                  </div>
                )}
              </section>

              {/* 2. Display & Time Preferences */}
              <section className="space-y-4 rounded-3xl border border-zinc-300/80 bg-white p-4 shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E]">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  介面與顯示設定
                </h3>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200">
                    {settings.theme === 'light' ? (
                      <Sun className="h-3.5 w-3.5 text-amber-500" />
                    ) : (
                      <Moon className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    <span>介面外觀</span>
                  </div>
                  <SegmentedControl
                    value={settings.theme}
                    options={themeOptions}
                    onChange={(theme) => onUpdateSettings({ theme })}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200">
                    <Clock className="h-3.5 w-3.5 text-amber-500" />
                    <span>時間顯示制式</span>
                  </div>
                  <SegmentedControl
                    value={settings.timeFormat}
                    options={timeFormatOptions}
                    onChange={(timeFormat) => onUpdateSettings({ timeFormat })}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200">
                    <Timer className="h-3.5 w-3.5 text-amber-500" />
                    <span>到站時間顯示方式</span>
                  </div>
                  <SegmentedControl
                    value={settings.etaMode}
                    options={etaModeOptions}
                    onChange={(etaMode) => onUpdateSettings({ etaMode })}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200">
                    <Layers className="h-3.5 w-3.5 text-amber-500" />
                    <span>同路線多走法顯示</span>
                  </div>
                  <SegmentedControl
                    value={settings.routeVariantMode}
                    options={routeVariantModeOptions}
                    onChange={(routeVariantMode) => onUpdateSettings({ routeVariantMode })}
                  />
                  <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                    {settings.routeVariantMode === 'expanded'
                      ? '搜尋結果會分開列出每種走法，並標明經途站同班次時間。'
                      : '搜尋結果會將同起終點路線合埋一行，撳入去先再揀邊種走法。'}
                  </p>
                </div>
              </section>

              {/* 3. Share, Support, GitHub & Legal */}
              <section className="overflow-hidden rounded-3xl border border-zinc-300/80 bg-white shadow-sm divide-y divide-zinc-200/75 dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:divide-zinc-700/60">
                <button
                  type="button"
                  onClick={handleShareApp}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 select-none dark:hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                      <Share2 className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-zinc-950 dark:text-white">
                        分享此應用程式給朋友
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        一鍵傳送連結至 WhatsApp、AirDrop 或複製網址
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                </button>

                <a
                  href={BUY_ME_A_COFFEE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 select-none dark:hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/18 text-amber-600 dark:text-amber-400">
                      <Coffee className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-zinc-950 dark:text-white">
                        買杯咖啡俾我
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        覺得好用不妨請開發者飲杯咖啡支持繼續維護
                      </p>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-zinc-400" />
                </a>

                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 select-none dark:hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-200/80 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                      <Github className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-zinc-950 dark:text-white">
                        GitHub 原始碼與更新紀錄
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        查看開源專案、回報問題或提出建議
                      </p>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 shrink-0 text-zinc-400" />
                </a>

                <button
                  type="button"
                  onClick={() => setShowPrivacy(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 select-none dark:hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-zinc-950 dark:text-white">
                        私隱及政策條例
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        定位私隱保障、雲端資料存取與免責聲明
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                </button>

                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={handleCheckUpdate}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 select-none disabled:opacity-60 dark:hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
                      <RefreshCw className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-zinc-950 dark:text-white">
                        {checkingUpdate ? '正在檢查更新…' : '檢查版本更新'}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        立即檢查並載入最新版本，保留登入與最愛資料
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-zinc-200/90 bg-zinc-100 px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {APP_VERSION}
                  </span>
                </button>
              </section>

              {/* 4. iPhone Home Screen Tip */}
              <section className="rounded-3xl border border-zinc-300/80 bg-white p-4 text-xs leading-relaxed text-zinc-500 shadow-sm dark:border-zinc-700/80 dark:bg-[#1C1C1E] dark:text-zinc-400">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-zinc-800 dark:text-zinc-200">
                  <Smartphone className="h-3.5 w-3.5 text-amber-500" />
                  加入 iPhone 主畫面
                </div>
                用 iPhone Safari 開啟此網址，點按底部「分享」按鈕，選擇「加入主畫面」，即可全螢幕獨立執行。
              </section>

              {/* 5. App Version Footer */}
              <div className="pt-1 pb-2 text-center text-xs font-semibold tabular-nums text-zinc-400 dark:text-zinc-500">
                {APP_NAME} · 版本 {APP_VERSION}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
