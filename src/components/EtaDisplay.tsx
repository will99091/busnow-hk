import { formatSingleOperator } from '../lib/transitMeta';
import type { EtaDisplayMode, TimeFormat } from '../hooks/useAppSettings';
import type { EtaItem } from '../types';

interface EtaDisplayProps {
  etas?: EtaItem[];
  loading?: boolean;
  isJointRoute?: boolean;
  compact?: boolean;
  maxItems?: number;
  etaMode?: EtaDisplayMode;
  timeFormat?: TimeFormat;
}

function formatClockArrival(etaIso: string, timeFormat: TimeFormat): string {
  if (!etaIso) return '--';
  const ms = Date.parse(etaIso);
  if (Number.isNaN(ms)) return '--';
  const d = new Date(ms);
  return d.toLocaleTimeString('zh-HK', {
    hour: timeFormat === '24h' ? '2-digit' : 'numeric',
    minute: '2-digit',
    hour12: timeFormat === '12h',
  });
}

function formatEtaLabel(
  item: EtaItem,
  etaMode: EtaDisplayMode,
  timeFormat: TimeFormat
): { value: string; unit: string; arriving: boolean; isClock: boolean } {
  const min = item.etaMin;
  const arriving = typeof min === 'number' && Number.isFinite(min) && min <= 3;

  if (etaMode === 'clock' && item.eta) {
    const clockStr = formatClockArrival(item.eta, timeFormat);
    if (clockStr !== '--') {
      return { value: clockStr, unit: '', arriving, isClock: true };
    }
  }

  if (min === null) return { value: '--', unit: '', arriving: false, isClock: false };
  if (min <= 0) return { value: '即將到達', unit: '', arriving: true, isClock: false };
  return { value: String(min), unit: '分鐘', arriving, isClock: false };
}

export function EtaDisplay({
  etas,
  loading,
  isJointRoute,
  compact = false,
  maxItems = 3,
  etaMode = 'countdown',
  timeFormat = '12h',
}: EtaDisplayProps) {
  if (loading && (!etas || etas.length === 0)) {
    return (
      <div className="flex min-w-[5.25rem] flex-col items-end justify-center gap-1.5">
        <div className="h-6 w-16 animate-pulse rounded-md bg-zinc-200 dark:bg-zinc-700" />
        <div className="h-3.5 w-14 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
      </div>
    );
  }

  if (!etas || etas.length === 0) {
    return (
      <div className="flex min-w-[4.75rem] flex-col items-end justify-center text-right">
        <span className="text-sm font-medium text-zinc-400 dark:text-zinc-500">暫無班次</span>
      </div>
    );
  }

  const visible = etas.slice(0, maxItems);
  const first = visible[0];
  const primary = formatEtaLabel(first, etaMode, timeFormat);
  const rest = visible.slice(1);
  const remarkText = first.remark?.zh?.trim();

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {visible.map((item, idx) => {
          const fmt = formatEtaLabel(item, etaMode, timeFormat);
          return (
            <div
              key={`${item.eta}-${idx}`}
              className={`inline-flex items-baseline gap-1 rounded-lg px-2 py-1 tabular-nums ${
                idx === 0
                  ? fmt.arriving
                    ? 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
              }`}
            >
              <span className={`font-bold whitespace-nowrap ${idx === 0 ? 'text-sm' : 'text-xs'}`}>
                {fmt.value}
              </span>
              {fmt.unit && <span className="text-[0.65rem] opacity-80">{fmt.unit}</span>}
              {item.remark?.zh && (
                <span className="ml-0.5 max-w-[6.5rem] truncate text-[0.65rem] opacity-75">
                  {item.remark.zh}
                </span>
              )}
              {isJointRoute && item.co && (
                <span className="text-[0.65rem] opacity-70">{formatSingleOperator(item.co)}</span>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex min-w-[5.75rem] shrink-0 flex-col items-end justify-center text-right">
      <div className="flex items-baseline gap-1 tabular-nums">
        {!primary.isClock && primary.arriving && primary.value === '即將到達' ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-sm font-bold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            即將到達
          </span>
        ) : (
          <>
            <span
              className={`font-bold leading-none tracking-tight whitespace-nowrap ${
                primary.isClock ? 'text-[1.15rem]' : 'text-[1.45rem]'
              } ${
                primary.arriving
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-zinc-950 dark:text-white'
              }`}
            >
              {primary.value}
            </span>
            {primary.unit && (
              <span className="whitespace-nowrap text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                {primary.unit}
              </span>
            )}
          </>
        )}
      </div>

      {rest.length > 0 && (
        <div className="mt-1 flex items-center gap-1.5 text-xs font-medium text-zinc-500 tabular-nums dark:text-zinc-400">
          {rest.map((item, idx) => {
            const f = formatEtaLabel(item, etaMode, timeFormat);
            return (
              <span
                key={`${item.eta}-${idx}`}
                className="inline-flex items-center whitespace-nowrap"
              >
                {idx > 0 && <span className="mr-1.5 text-zinc-300 dark:text-zinc-600">·</span>}
                {f.isClock
                  ? f.value
                  : f.value === '即將到達'
                    ? '即將到達'
                    : `${f.value} ${f.unit}`}
              </span>
            );
          })}
        </div>
      )}

      {(remarkText || (isJointRoute && first.co)) && (
        <div className="mt-0.5 flex max-w-[8.5rem] items-center gap-1 truncate text-[0.65rem] font-medium text-zinc-400 dark:text-zinc-500">
          {isJointRoute && first.co && (
            <span className="shrink-0">{formatSingleOperator(first.co)}</span>
          )}
          {remarkText && <span className="truncate">{remarkText}</span>}
        </div>
      )}
    </div>
  );
}
