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
                    隐私政策与合规声明
                  </h2>
                  <p className="text-[11.5px] text-[var(--text-muted)] mt-0.5 truncate">
                    XCast {appVersion ? `v${appVersion}` : ''} 本地数据隔离承诺与使用规范
                  </p>
                </div>
              </div>

              <button
                type="button"
                aria-label="关闭窗口"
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
                  <span>一、100% 本地隐私承诺</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      所有下载任务记录、主播监控列表、Cookie 凭证、本地配对码与运行日志均 100% 仅存储在当前 Mac 本机磁盘，零云端上传、零第三方统计追踪。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      除您主动解析/下载的目标媒体站点及手动触发的更新检查外，XCast 不会向任何外部服务器发送您的个人数据或浏览记录。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      通过浏览器伴生扩展发送的站点临时 Cookie 仅写入本机最小权限临时文件（POSIX 权限 0600），在对应任务结束或应用退出后自动清理销毁。
                    </span>
                  </li>
                </ul>
              </section>

              {/* Section 2: Local bridge security */}
              <section className="p-4 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
                  <LockKey size={16} className="text-[var(--accent)] shrink-0" />
                  <span>二、本地扩展桥接安全机制</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      本地 Bridge 服务严格仅监听回环地址 <code className="px-1.5 py-0.5 rounded-md bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular text-[11.5px]">127.0.0.1</code>，绝不向局域网或公网暴露任何端口。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      所有捕获写入请求均强制校验 32 位随机配对码（<code className="px-1.5 py-0.5 rounded-md bg-[var(--bg-control)] text-[var(--text-primary)] font-mono-tabular text-[11.5px]">X-XCast-Token</code>）及浏览器扩展来源白名单，有效阻断恶意网页跨站调用。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      您可随时在「设置与诊断」中关闭本地 Bridge 服务，或一键重新生成 32 位配对码以使旧凭证立即失效。
                    </span>
                  </li>
                </ul>
              </section>

              {/* Section 3: Copyright & compliance */}
              <section className="p-4 rounded-[14px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--text-primary)]">
                  <Scales size={16} className="text-[var(--accent)] shrink-0" />
                  <span>三、个人合法存档与版权合规声明</span>
                </div>
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] leading-relaxed pl-1">
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      XCast 是一款中立的本地流媒体解析与离线存档工具，软件本身不提供、不内置、不托管亦不索引任何受版权保护的音视频内容。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      请仅对您拥有合法访问权限、获得内容创作者授权或符合适用法律合理使用范围的媒体内容进行个人离线存档与研究学习。
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] mt-2 shrink-0" />
                    <span>
                      禁止将本软件用于绕过 DRM 数字版权保护、未授权商业分发、侵犯他人著作权或违反目标平台服务协议的用途，相关使用责任由使用者自行承担。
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
                    <span>已于 {formatTimestamp(legalAcceptedAt)} 确认同意</span>
                  </>
                ) : (
                  <span>按 Esc 可随时关闭此声明窗口</span>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="h-9 px-5 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] text-[12.5px] font-semibold shadow-[var(--shadow-accent)] transition-all active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]"
              >
                我已了解
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
