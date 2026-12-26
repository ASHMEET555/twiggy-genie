let offsetMs = 0;

export function commerceNow(): Date {
  return new Date(Date.now() + offsetMs);
}

export function advanceCommerceClock(ms: number): void {
  offsetMs += ms;
}

export function resetCommerceClock(): void {
  offsetMs = 0;
}

export function simulatorSeconds(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}
