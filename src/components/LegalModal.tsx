import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  CheckCircle,
  LockKey,
  Scales,
  ShieldCheck,
  X,
} from '@phosphor-icons/react';
import { formatTimestamp } from '../utils/format';
import { useI18n } from '../i18n';

interface LegalModalProps {
  open: boolean;
  legalAcceptedAt?: number;
  appVersion?: string;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  legalAcceptedAt,
  appVersion,
  onClose,
}) => {
  const { lang, t } = useI18n();

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-[var(--bg-overlay)] backdrop-blur-md flex items-center justify-center p-5"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="xcast-legal-title"
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[600px] max-h-[85vh] bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[18px] shadow-[var(--shadow-float)] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[11px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <ShieldCheck size={19} weight="fill" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="xcast-legal-title"
                    className="text-[15.5px] font-semibold text-[var(--text-primary)] leading-snug truncate"
                  >
                    {t('隐私政策与合规声明', 'Privacy Policy & Compliance Notice')}
                  </h2>
                  <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5 truncate">
                    {t(
                      `XCast ${appVersion ? `v${appVersion}` : ''} 本地数据隔离承诺与使用规范`,
                      `XCast ${appVersion ? `v${appVersion}` : ''} Local Data Isolation & Usage Terms`
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                aria-label={t('关闭窗口', 'Close dialog')}
                onClick={onClose}
                className="p-1.5 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-control)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto scrollbar-stable px-6 py-5 space-y-4">
              {/* Section 1: Local privacy */}
              <section className="p-4 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
                  <ShieldCheck size={16} className="text-[var(--accent)] shrink-0" />
                  <span>{t('一、100% 本地隐私承诺', '1. 100% Local Privacy Commitment')}</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '所有下载任务记录、主播监控列表、Cookie 凭证、本地配对码与运行日志均 100% 仅存储在当前设备本地磁盘，零云端上传、零第三方统计追踪。',
                        'All download history, watchlist entries, cookies, pairing tokens, and logs stay 100% on your local disk with zero cloud uploads and zero telemetry.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '除您主动解析/下载的目标媒体站点及手动触发的更新检查外，XCast 不会向任何外部服务器发送您的个人数据或浏览记录。',
                        'Aside from media sites you explicitly inspect or download and manual update checks, XCast never transmits personal data or browsing activity.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '通过浏览器伴生扩展发送的站点临时 Cookie 仅写入本机最小权限临时文件（POSIX 权限 0600），在对应任务结束或应用退出后自动清理销毁。',
                        'Temporary cookies forwarded by the companion browser extension are written locally with strict 0600 permissions and deleted automatically when tasks end or the app exits.'
                      )}
                    </span>
                  </li>
                </ul>
              </section>

              {/* Section 2: Local bridge security */}
              <section className="p-4 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
                  <LockKey size={16} className="text-[var(--accent)] shrink-0" />
                  <span>{t('二、本地扩展桥接安全机制', '2. Local Companion Bridge Security')}</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t('本地 Bridge 服务严格仅监听回环地址 ', 'The local Bridge server binds strictly to loopback ')}
                      <code className="px-1.5 py-0.5 rounded-md bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular text-[11.5px]">
                        127.0.0.1
                      </code>
                      {t('，绝不向局域网或公网暴露任何端口。', ' and never exposes any port to your LAN or the public internet.')}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t('所有捕获写入请求均强制校验 32 位随机配对码（', 'Every capture request verifies a 32-char random pairing token (')}
                      <code className="px-1.5 py-0.5 rounded-md bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular text-[11.5px]">
                        X-XCast-Token
                      </code>
                      {t(
                        '）及浏览器扩展来源白名单，有效阻断恶意网页跨站调用。',
                        ') and an extension origin allowlist to block cross-site requests from web pages.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '您可随时在「偏好与诊断」中关闭本地 Bridge 服务，或一键重新生成 32 位配对码以使旧凭证立即失效。',
                        'You can disable the local Bridge service or rotate the 32-char pairing token at any time in Preferences.'
                      )}
                    </span>
                  </li>
                </ul>
              </section>

              {/* Section 3: Copyright & compliance */}
              <section className="p-4 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
                  <Scales size={16} className="text-[var(--accent)] shrink-0" />
                  <span>{t('三、个人合法存档与版权合规声明', '3. Personal Archiving & Copyright Compliance')}</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        'XCast 是一款中立的本地流媒体解析与离线存档工具，软件本身不提供、不内置、不托管亦不索引任何受版权保护的音视频内容。',
                        'XCast is a neutral local media inspection and archiving utility. It does not host, bundle, or index any copyrighted media content.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '请仅对您拥有合法访问权限、获得内容创作者授权或符合适用法律合理使用范围的媒体内容进行个人离线存档与研究学习。',
                        'Use XCast only for personal offline archiving and study of media you are authorized to access or permitted to save under applicable law.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      {t(
                        '禁止将本软件用于绕过 DRM 数字版权保护、未授权商业分发、侵犯他人著作权或违反目标平台服务协议的用途，相关使用责任由使用者自行承担。',
                        'Do not use this software to bypass DRM, redistribute content commercially without authorization, or violate copyright or platform terms. Users bear full responsibility for usage.'
                      )}
                    </span>
                  </li>
                </ul>
              </section>
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 bg-[var(--bg-subtle)]/70 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-[11.5px] text-[var(--text-muted)] flex items-center gap-1.5">
                {legalAcceptedAt ? (
                  <>
                    <CheckCircle size={14} weight="fill" className="text-[var(--success)] shrink-0" />
                    <span>
                      {t(
                        `已于 ${formatTimestamp(legalAcceptedAt, lang)} 确认同意`,
                        `Accepted on ${formatTimestamp(legalAcceptedAt, lang)}`
                      )}
                    </span>
                  </>
                ) : (
                  <span>{t('按 Esc 可随时关闭此声明窗口', 'Press Esc anytime to close this dialog')}</span>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="h-9 px-5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-semibold shadow-[var(--shadow-accent)] transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                {t('我已了解', 'Understood')}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
