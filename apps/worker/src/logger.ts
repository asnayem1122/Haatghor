export function logInfo(event: string, detail: Record<string, unknown> = {}): void {
  process.stdout.write(
    `${JSON.stringify({
      level: "info",
      component: "worker",
      event,
      timestamp: new Date().toISOString(),
      ...detail,
    })}\n`,
  );
}

export function logWarn(event: string, detail: Record<string, unknown> = {}): void {
  console.warn(
    JSON.stringify({
      level: "warn",
      component: "worker",
      event,
      timestamp: new Date().toISOString(),
      ...detail,
    }),
  );
}

export function logError(event: string, detail: Record<string, unknown> = {}): void {
  console.error(
    JSON.stringify({
      level: "error",
      component: "worker",
      event,
      timestamp: new Date().toISOString(),
      ...detail,
    }),
  );
}
