import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { WarningCircle, X } from '@phosphor-icons/react';
import { useI18n } from '../i18n';

export interface ConfirmDialogOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  checkboxLabel?: string;
  checkboxDefaultChecked?: boolean;
}

interface ConfirmDialogProps {
  open: boolean;
  options: ConfirmDialogOptions | null;
  onCancel: () => void;
  onConfirm: (checkboxChecked: boolean) => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  options,
  onCancel,
  onConfirm,
}) => {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open && options) {
      setChecked(Boolean(options.checkboxDefaultChecked));
      const timer = window.setTimeout(() => {
        confirmBtnRef.current?.focus();
      }, 30);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, options]);

  useEffect(() => {
    if (!open || !options) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onConfirm(checked);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, options, checked, onCancel, onConfirm]);

  const isDanger = options?.tone === 'danger';

  return (
    <AnimatePresence>
      {open && options && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onCancel}
          className="fixed inset-0 z-50 bg-[var(--bg-overlay)] backdrop-blur-md flex items-center justify-center p-4"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="xcast-confirm-title"
            initial={{ opacity: 0, scale: 0.96, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[18px] shadow-[var(--shadow-float)] overflow-hidden"
          >
            <div className="p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-[12px] shrink-0 flex items-center justify-center border ${
                      isDanger
                        ? 'bg-[var(--danger-soft)] border-[var(--danger-border)] text-[var(--danger-text)]'
                        : 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                    }`}
                  >
                    <WarningCircle size={20} weight="fill" />
                  </div>
                  <div className="space-y-1">
                    <h3
                      id="xcast-confirm-title"
                      className="text-[15px] font-semibold text-[var(--text-primary)] leading-snug"
                    >
                      {options.title}
                    </h3>
                    <p className="text-[12.5px] text-[var(--text-muted)] leading-relaxed">
                      {options.description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={t('关闭弹窗', 'Close dialog')}
                  onClick={onCancel}
                  className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
                >
                  <X size={15} />
                </button>
              </div>

              {options.checkboxLabel && (
                <label className="flex items-center gap-2.5 p-3 rounded-[12px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] cursor-pointer hover:border-[var(--border-default)] transition-colors">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                    className="w-4 h-4 rounded accent-[var(--danger)] cursor-pointer"
                  />
                  <span className="text-[12.5px] text-[var(--text-secondary)]">
                    {options.checkboxLabel}
                  </span>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 bg-[var(--bg-subtle)]/70 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onCancel}
                className="h-9 px-4 rounded-full bg-[var(--bg-control)] hover:bg-[var(--bg-control-hover)] text-[12.5px] font-medium text-[var(--text-primary)] transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                {options.cancelLabel || t('取消', 'Cancel')}
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                onClick={() => onConfirm(checked)}
                className={`h-9 px-4.5 rounded-full text-[12.5px] font-semibold transition-all active:scale-[0.98] flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] ${
                  isDanger
                    ? 'bg-[var(--danger)] hover:bg-[var(--danger-hover)] text-white shadow-sm'
                    : 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] shadow-[var(--shadow-accent)]'
                }`}
              >
                <span>{options.confirmLabel || t('确认', 'Confirm')}</span>
                <kbd className="text-[10px] px-1.5 py-0.5 rounded-full font-mono-tabular bg-black/15 text-white/90">
                  ⌘↵
                </kbd>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
