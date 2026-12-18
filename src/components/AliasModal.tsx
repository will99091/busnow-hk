import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { MergedStopGroup } from '../types';

interface AliasModalProps {
  group: MergedStopGroup | null;
  onClose: () => void;
  onSave: (groupKey: string, alias: string, existingAliasDocId?: string) => Promise<boolean>;
}

const PRESETS = ['屋企樓下', '公司門口', '轉車站', '地鐵站出口'];

export function AliasModal({ group, onClose, onSave }: AliasModalProps) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (group) {
      setValue(group.alias || '');
    }
  }, [group]);

  if (!group) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const ok = await onSave(group.groupKey, value, group.aliasDocId);
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 backdrop-blur-xs sm:items-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-white p-5 pb-safe shadow-2xl dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-zinc-950 dark:text-white">自訂車站別名</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          原站名：{group.primaryNameZh}
          {group.primaryNameEn ? ` (${group.primaryNameEn})` : ''}
        </p>

        <form onSubmit={handleSubmit} className="mt-4">
          <input
            type="text"
            maxLength={40}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="例如：屋企樓下、公司門口（留空回復原名）"
            autoFocus
            className="h-11 w-full rounded-2xl bg-zinc-100 px-3.5 text-sm font-semibold text-zinc-950 placeholder:font-normal placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-amber-500 dark:bg-zinc-800 dark:text-white"
          />

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setValue(preset)}
                className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="mt-5 flex gap-2">
            {group.alias && (
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    const ok = await onSave(group.groupKey, '', group.aliasDocId);
                    if (ok) onClose();
                  } finally {
                    setSaving(false);
                  }
                }}
                className="rounded-2xl bg-zinc-100 px-4 py-3 text-sm font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              >
                回復原名
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-2xl bg-zinc-950 py-3 text-sm font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-50 dark:bg-white dark:text-zinc-950"
            >
              {saving ? '儲存中…' : '儲存別名'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
