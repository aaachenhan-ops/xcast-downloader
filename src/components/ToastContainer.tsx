import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle,
  Info,
  WarningCircle,
  XCircle,
  X,
} from '@phosphor-icons/react';
import { useI18n } from '../i18n';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const TONE_STYLES: Record<
  ToastTone,
  { border: string; iconColor: string; icon: React.ReactNode }
> = {
  success: {
    border: 'border-[var(--success-border)]',
    iconColor: 'text-[var(--success)]',
    icon: <CheckCircle size={18} weight="fill" />,
  },
  info: {
    border: 'border-[var(--accent-border)]',
    iconColor: 'text-[var(--accent)]',
    icon: <Info size={18} weight="fill" />,
  },
  warning: {
    border: 'border-[var(--warning-border)]',
    iconColor: 'text-[var(--warning)]',
    icon: <WarningCircle size={18} weight="fill" />,
  },
  error: {
    border: 'border-[var(--danger-border)]',
    iconColor: 'text-[var(--danger)]',
    icon: <XCircle size={18} weight="fill" />,
  },
};

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  const { t } = useI18n();
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[348px] max-w-[calc(100vw-32px)] pointer-events-none"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const style = TONE_STYLES[toast.tone];
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.16 }}
              className={`pointer-events-auto mac-glass ${style.border} rounded-[14px] px-3.5 py-3 flex items-start gap-2.5`}
            >
              <span className={`${style.iconColor} shrink-0 mt-0.5`}>{style.icon}</span>
              <div className="flex-1 min-w-0 space-y-0.5">
                <div className="text-[12.5px] font-semibold text-[var(--text-primary)] leading-snug">
                  {toast.title}
                </div>
                {toast.description && (
                  <div className="text-[11.5px] text-[var(--text-muted)] leading-snug break-words select-text">
                    {toast.description}
                  </div>
                )}
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      onDismiss(toast.id);
                    }}
                    className="mt-1.5 inline-flex items-center text-[11.5px] font-semibold text-[var(--accent)] hover:underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] rounded"
                  >
                    {toast.actionLabel}
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label={t('关闭通知', 'Dismiss notification')}
                onClick={() => onDismiss(toast.id)}
                className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
