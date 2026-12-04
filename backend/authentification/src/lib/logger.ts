export function log(msg: string, extra: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      level: "info",
      msg,
      ...extra,
    }),
  );
}
