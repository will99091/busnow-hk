import { getDisplayRouteLabel, getOperatorStyle } from '../lib/transitMeta';
import type { OperatorCode } from '../types';

interface RouteBadgeProps {
  route: string;
  co: OperatorCode[];
  size?: 'sm' | 'md' | 'lg';
}

export function RouteBadge({ route, co, size = 'md' }: RouteBadgeProps) {
  const style = getOperatorStyle(co, route);
  const display = getDisplayRouteLabel(route, co);
  const isMtr = co.includes('mtr');

  if (size === 'sm') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2 py-0.5 text-xs font-bold tracking-tight text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: style.dotColor }}
        />
        <span className="tabular-nums">{display}</span>
      </span>
    );
  }

  return (
    <div
      className={`flex shrink-0 flex-col items-start justify-center ${
        size === 'lg' ? 'min-w-[4.75rem]' : 'min-w-[4.1rem]'
      }`}
    >
      <div className="flex items-center gap-1.5">
        <span
          className={`shrink-0 rounded-full ${size === 'lg' ? 'h-5 w-1.5' : 'h-4 w-1'}`}
          style={{ backgroundColor: style.dotColor }}
        />
        <span
          className={`font-bold tracking-tight text-zinc-950 dark:text-white tabular-nums leading-none whitespace-nowrap ${
            isMtr
              ? size === 'lg'
                ? 'text-lg'
                : 'text-[0.95rem]'
              : size === 'lg'
                ? 'text-2xl'
                : 'text-[1.25rem]'
          }`}
        >
          {display}
        </span>
      </div>
      <span
        className={`mt-1 inline-flex items-center whitespace-nowrap rounded px-1.5 py-[1px] text-[0.65rem] font-semibold leading-tight ${style.bgClass} ${style.textClass}`}
      >
        {style.labelZh}
      </span>
    </div>
  );
}
