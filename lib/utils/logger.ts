/**
 * Logger: only outputs in development (__DEV__). No logs in production.
 * Sanitizes data to avoid logging sensitive fields or raw stack traces to external systems.
 */

const SENSITIVE_KEYS = [
  "password",
  "token",
  "accessToken",
  "refreshToken",
  "authorization",
  "apiKey",
  "api_key",
  "secret",
  "cookie",
  "session",
  "credential",
  "privateKey",
  "private_key",
];

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEYS.some((k) => lower.includes(k) || lower === k);
}

/**
 * Sanitize data for logging: redact sensitive keys, safe error serialization.
 */
export function sanitizeForLog(data: unknown): unknown {
  if (data === null || data === undefined) {
    return data;
  }
  if (data instanceof Error) {
    return {
      name: data.name,
      message: data.message,
      ...(typeof (data as any).code === "string" && {
        code: (data as any).code,
      }),
      ...(__DEV__ && data.stack && { stack: data.stack }),
    };
  }
  if (Array.isArray(data)) {
    return data.map(sanitizeForLog);
  }
  if (typeof data === "object" && data !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (isSensitiveKey(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeForLog(value);
      }
    }
    return out;
  }
  return data;
}

type LogLevel = "info" | "warn" | "error" | "debug";

interface LogEntry {
  level: LogLevel;
  message: string;
  data?: unknown;
  timestamp: Date;
}

class Logger {
  private isDevelopment = __DEV__;
  private logs: LogEntry[] = [];
  private maxLogs = 100;

  private log(level: LogLevel, message: string, data?: unknown): void {
    const sanitized = data !== undefined ? sanitizeForLog(data) : undefined;
    const entry: LogEntry = {
      level,
      message,
      data: sanitized,
      timestamp: new Date(),
    };

    if (this.isDevelopment) {
      this.logs.push(entry);
      if (this.logs.length > this.maxLogs) {
        this.logs.shift();
      }
    }

    // Console output only in development
    if (this.isDevelopment) {
      const formattedMessage = `[${entry.timestamp.toISOString()}] [${level.toUpperCase()}] ${message}`;
      switch (level) {
        case "error":
          console.error(formattedMessage, sanitized ?? "");
          break;
        case "warn":
          console.warn(formattedMessage, sanitized ?? "");
          break;
        case "debug":
          console.debug(formattedMessage, sanitized ?? "");
          break;
        default:
          console.log(formattedMessage, sanitized ?? "");
      }
    }
  }

  info(message: string, data?: unknown): void {
    this.log("info", message, data);
  }

  warn(message: string, data?: unknown): void {
    this.log("warn", message, data);
  }

  error(message: string, error?: unknown): void {
    this.log("error", message, error);
  }

  debug(message: string, data?: unknown): void {
    this.log("debug", message, data);
  }

  getLogs(): LogEntry[] {
    return [...this.logs];
  }

  clearLogs(): void {
    this.logs = [];
  }

  exportLogs(): string {
    return JSON.stringify(this.logs, null, 2);
  }
}

export const logger = new Logger();
