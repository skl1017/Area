export type LogLevel = "info" | "warn" | "error";

export function log(
  msg: string,
  extra: Record<string, unknown> = {},
  level: LogLevel = "info",
): void {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      msg,
      ...extra,
    }),
  );
}
