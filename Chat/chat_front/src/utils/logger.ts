export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
  ts: string;
  level: LogLevel;
  module: string;
  op: string;
  msg: string;
  ctx?: Record<string, unknown>;
  err?: string;
}

type LogSink = (record: LogRecord) => void;

let customSink: LogSink | null = null;

function formatErr(err: unknown): string | undefined {
  if (err === undefined || err === null) {
    return undefined;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function writeToRuntimeHost(record: LogRecord): void {
  if (customSink) {
    customSink(record);
    return;
  }
  const host = globalThis as unknown as Record<string, Record<string, (...args: unknown[]) => void> | undefined>;
  const writer = host['console'];
  const fn = writer?.[record.level];
  if (typeof fn === 'function') {
    const prefix = `[${record.ts}] [${record.level.toUpperCase()}] [${record.module}:${record.op}] ${record.msg}`;
    if (record.ctx || record.err) {
      fn.call(writer, prefix, { ...(record.ctx ?? {}), ...(record.err ? { err: record.err } : {}) });
    } else {
      fn.call(writer, prefix);
    }
  }
}

function emit(
  level: LogLevel,
  module: string,
  op: string,
  msg: string,
  ctx?: Record<string, unknown>,
  err?: unknown
): void {
  if ((level === 'debug' || level === 'info') && !import.meta.env.DEV) {
    return;
  }
  const record: LogRecord = {
    ts: new Date().toISOString(),
    level,
    module,
    op,
    msg,
    ctx,
    err: formatErr(err)
  };
  writeToRuntimeHost(record);
}

export function setLogSink(sink: LogSink | null): void {
  customSink = sink;
}

export const logger = {
  debug(module: string, op: string, msg: string, ctx?: Record<string, unknown>, err?: unknown): void {
    emit('debug', module, op, msg, ctx, err);
  },
  info(module: string, op: string, msg: string, ctx?: Record<string, unknown>, err?: unknown): void {
    emit('info', module, op, msg, ctx, err);
  },
  warn(module: string, op: string, msg: string, ctx?: Record<string, unknown>, err?: unknown): void {
    emit('warn', module, op, msg, ctx, err);
  },
  error(module: string, op: string, msg: string, ctx?: Record<string, unknown>, err?: unknown): void {
    emit('error', module, op, msg, ctx, err);
  }
};
