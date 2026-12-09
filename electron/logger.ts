import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';

const MAX_LOG_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_ROTATED_FILES = 2;

export function getLogsDir(): string {
  try {
    if (app && typeof app.getPath === 'function') {
      return app.getPath('logs');
    }
  } catch {
    // Fallback when invoked outside Electron main runtime
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Logs', 'XCast');
  }
  return path.join(os.homedir(), '.xcast-downloader', 'logs');
}

function getLogFilePath(): string {
  return path.join(getLogsDir(), 'xcast.log');
}

function rotateIfNeeded(logPath: string): void {
  try {
    if (!fs.existsSync(logPath)) return;
    const stat = fs.statSync(logPath);
    if (stat.size < MAX_LOG_SIZE_BYTES) return;

    for (let i = MAX_ROTATED_FILES; i >= 1; i -= 1) {
      const target = `${logPath}.${i}`;
      const source = i === 1 ? logPath : `${logPath}.${i - 1}`;
      if (i === MAX_ROTATED_FILES && fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
      if (fs.existsSync(source)) {
        try {
          fs.renameSync(source, target);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // Never throw from logger
  }
}

function formatMeta(meta: unknown): string {
  if (meta === undefined || meta === null) return '';
  if (meta instanceof Error) {
    return ` | ${meta.name}: ${meta.message}${meta.stack ? `\n${meta.stack}` : ''}`;
  }
  if (typeof meta === 'string') {
    return ` | ${meta}`;
  }
  try {
    return ` | ${JSON.stringify(meta)}`;
  } catch {
    return ` | ${String(meta)}`;
  }
}

type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

function writeLog(level: LogLevel, scope: string, message: string, meta?: unknown): void {
  try {
    const dir = getLogsDir();
    fs.mkdirSync(dir, { recursive: true });
    const logPath = getLogFilePath();
    rotateIfNeeded(logPath);
    const line = `[${new Date().toISOString()}] [${level}] [${scope}] ${message}${formatMeta(meta)}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // Swallow disk logging failures so app operation is never disrupted
  }
}

export const logger = {
  getLogsDir,
  info(scope: string, message: string, meta?: unknown): void {
    writeLog('INFO', scope, message, meta);
  },
  warn(scope: string, message: string, meta?: unknown): void {
    writeLog('WARN', scope, message, meta);
  },
  error(scope: string, message: string, meta?: unknown): void {
    writeLog('ERROR', scope, message, meta);
  },
  debug(scope: string, message: string, meta?: unknown): void {
    if (!app?.isPackaged) {
      writeLog('DEBUG', scope, message, meta);
    }
  },
};
