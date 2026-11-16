/**
 * Structured JSON logger (plan §6: log JSON with request_id).
 *
 * Privacy rule (constitution P10): never log financial amounts or other
 * financial information. Callers must keep amounts out of log fields.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogFields {
  request_id?: string;
  [key: string]: unknown;
}

function emit(level: LogLevel, message: string, fields: LogFields = {}): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...fields,
  };
  const line = JSON.stringify(record);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (message: string, fields?: LogFields) => emit("debug", message, fields),
  info: (message: string, fields?: LogFields) => emit("info", message, fields),
  warn: (message: string, fields?: LogFields) => emit("warn", message, fields),
  error: (message: string, fields?: LogFields) => emit("error", message, fields),
  /** Child logger that stamps every record with the same request_id. */
  withRequest(request_id: string) {
    return {
      debug: (m: string, f: LogFields = {}) => emit("debug", m, { request_id, ...f }),
      info: (m: string, f: LogFields = {}) => emit("info", m, { request_id, ...f }),
      warn: (m: string, f: LogFields = {}) => emit("warn", m, { request_id, ...f }),
      error: (m: string, f: LogFields = {}) => emit("error", m, { request_id, ...f }),
    };
  },
};

export function newRequestId(): string {
  return crypto.randomUUID();
}
