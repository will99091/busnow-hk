import { AlertTriangle, Clock, X } from 'lucide-react';
import type { OperatorCode, TrafficAlert } from '../types';
import { RouteBadge } from './RouteBadge';

interface TrafficAlertModalProps {
  payload: {
    route: string;
    co: OperatorCode[];
    destZh: string;
    alerts: TrafficAlert[];
  } | null;
  onClose: () => void;
}

export function TrafficAlertModal({ payload, onClose }: TrafficAlertModalProps) {
  if (!payload) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 backdrop-blur-xs sm:items-center"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-700/80 dark:bg-[#1C1C1E]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 px-5 py-4 dark:border-zinc-700/70">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-zinc-950 dark:text-white">沿途交通／塞車注意</h3>
              <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                往 {payload.destZh}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 pb-safe space-y-3.5">
          <div className="flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50 p-3 dark:border-zinc-700/70 dark:bg-zinc-900/70">
            <RouteBadge route={payload.route} co={payload.co} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-zinc-950 dark:text-white">
                往 {payload.destZh}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                共 {payload.alerts.length} 則相關交通提示
              </p>
            </div>
          </div>

          {payload.alerts.map((alert) => {
            const isIncident = alert.severity === 'incident';
            return (
              <article
                key={alert.id}
                className={`rounded-2xl border p-3.5 ${
                  isIncident
                    ? 'border-red-500/35 bg-red-500/[0.07] dark:border-red-400/30 dark:bg-red-500/[0.1]'
                    : 'border-amber-500/30 bg-amber-500/[0.07] dark:border-amber-400/25 dark:bg-amber-500/[0.1]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      isIncident
                        ? 'bg-red-500/20 text-red-800 dark:text-red-300'
                        : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {alert.matchedReason}
                  </span>
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    {alert.source}
                  </span>
                </div>

              <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-zinc-900 dark:text-zinc-100">
                {alert.detailZh}
              </p>

                {alert.updatedAt && (
                  <div className="mt-2.5 flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <Clock className="h-3 w-3" />
                    <span>更新時間：{alert.updatedAt}</span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
