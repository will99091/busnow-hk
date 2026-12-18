import { Delete } from 'lucide-react';

interface SmartKeypadProps {
  value: string;
  validNextChars: Set<string>;
  onAppend: (char: string) => void;
  onBackspace: () => void;
  onClear: () => void;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export function SmartKeypad({
  value,
  validNextChars,
  onAppend,
  onBackspace,
  onClear,
}: SmartKeypadProps) {
  const activeLetters = LETTERS.filter((ch) => validNextChars.has(ch));
  const inactiveLetters = LETTERS.filter((ch) => !validNextChars.has(ch));
  const orderedLetters = [...activeLetters, ...inactiveLetters];

  const isDigitEnabled = (d: string) => validNextChars.size === 0 || validNextChars.has(d);

  return (
    <div className="shrink-0 border-t border-zinc-300/80 bg-[#E4E4EA]/95 px-2.5 pt-2 pb-1.5 backdrop-blur-xl dark:border-zinc-800/90 dark:bg-[#0D0D0F]/95">
      <div className="mx-auto grid max-w-lg grid-cols-12 items-start gap-2">
        {/* Left 7 columns: classic 3x4 tactile numpad using inner borders (never clipped) */}
        <div className="col-span-7 grid grid-cols-3 gap-1.5 py-0.5">
          {DIGITS.map((d) => {
            const enabled = isDigitEnabled(d);
            return (
              <button
                key={d}
                type="button"
                disabled={!enabled}
                onClick={() => onAppend(d)}
                style={{ height: 'var(--key-h)' }}
                className={`flex items-center justify-center rounded-xl border text-lg font-semibold tabular-nums transition-all active:scale-95 ${
                  enabled
                    ? 'border-zinc-300/80 bg-white text-zinc-950 shadow-xs hover:bg-zinc-50 dark:border-zinc-700/80 dark:bg-[#242426] dark:text-white dark:hover:bg-zinc-700'
                    : 'cursor-not-allowed border-transparent bg-zinc-300/45 text-zinc-400/50 dark:bg-zinc-900/60 dark:text-zinc-700'
                }`}
              >
                {d}
              </button>
            );
          })}

          <button
            type="button"
            disabled={!value}
            onClick={onClear}
            style={{ height: 'var(--key-h)' }}
            className={`flex items-center justify-center rounded-xl border text-xs font-bold transition-all active:scale-95 ${
              value
                ? 'border-zinc-300/70 bg-zinc-200/90 text-zinc-800 dark:border-zinc-700/70 dark:bg-zinc-800 dark:text-zinc-200'
                : 'cursor-not-allowed border-transparent bg-zinc-200/40 text-zinc-400/50 dark:bg-zinc-900/50 dark:text-zinc-700'
            }`}
          >
            清除
          </button>

          <button
            type="button"
            disabled={!isDigitEnabled('0')}
            onClick={() => onAppend('0')}
            style={{ height: 'var(--key-h)' }}
            className={`flex items-center justify-center rounded-xl border text-lg font-semibold tabular-nums transition-all active:scale-95 ${
              isDigitEnabled('0')
                ? 'border-zinc-200/90 bg-white text-zinc-950 shadow-xs hover:bg-zinc-50 dark:border-zinc-700/70 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700'
                : 'cursor-not-allowed border-transparent bg-zinc-200/50 text-zinc-400/50 dark:bg-zinc-900/60 dark:text-zinc-700'
            }`}
          >
            0
          </button>

          <button
            type="button"
            onClick={onBackspace}
            disabled={!value}
            aria-label="刪除"
            style={{ height: 'var(--key-h)' }}
            className={`flex items-center justify-center rounded-xl border transition-all active:scale-95 ${
              value
                ? 'border-zinc-300/70 bg-zinc-200/90 text-zinc-800 dark:border-zinc-700/70 dark:bg-zinc-800 dark:text-zinc-200'
                : 'cursor-not-allowed border-transparent bg-zinc-200/40 text-zinc-400/50 dark:bg-zinc-900/50 dark:text-zinc-700'
            }`}
          >
            <Delete className="h-5 w-5" />
          </button>
        </div>

        {/* Right 5 columns: exact 4-row matched height + inner padding + box-border so NO rounded corner is ever clipped */}
        <div
          style={{ maxHeight: 'calc(var(--key-h) * 4 + 1.125rem + 8px)' }}
          className="col-span-5 grid grid-cols-3 gap-1.5 overflow-y-auto no-scrollbar py-0.5 px-0.5"
        >
          {orderedLetters.map((ch) => {
            const enabled = validNextChars.has(ch);
            return (
              <button
                key={ch}
                type="button"
                disabled={!enabled}
                onClick={() => onAppend(ch)}
                style={{ height: 'var(--key-h)' }}
                className={`flex items-center justify-center rounded-xl border text-sm font-bold transition-all active:scale-95 ${
                  enabled
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:border-amber-400/35 dark:bg-amber-500/20 dark:text-amber-300'
                    : 'cursor-not-allowed border-transparent bg-zinc-200/40 text-zinc-400/40 dark:bg-zinc-900/50 dark:text-zinc-700'
                }`}
              >
                {ch}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
