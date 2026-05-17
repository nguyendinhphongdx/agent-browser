type Level = "debug" | "info" | "warn" | "error";

const colors: Record<Level, string> = {
  debug: "\x1b[2m",
  info: "\x1b[36m",
  warn: "\x1b[33m",
  error: "\x1b[31m",
};
const reset = "\x1b[0m";

function fmt(level: Level, msg: string, data?: unknown): string {
  const ts = new Date().toISOString().split("T")[1]?.replace("Z", "") ?? "";
  const head = `${colors[level]}[${ts} ${level.toUpperCase()}]${reset}`;
  if (data === undefined) return `${head} ${msg}`;
  return `${head} ${msg} ${JSON.stringify(data)}`;
}

export const log = {
  debug: (m: string, d?: unknown) => console.log(fmt("debug", m, d)),
  info: (m: string, d?: unknown) => console.log(fmt("info", m, d)),
  warn: (m: string, d?: unknown) => console.warn(fmt("warn", m, d)),
  error: (m: string, d?: unknown) => console.error(fmt("error", m, d)),
};
