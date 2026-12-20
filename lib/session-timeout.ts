export const IDLE_MS = 5 * 60_000;
export const IDLE_WARNING_MS = 30_000;

// Only shorten the server's window when reporting batched input.
export function activityDeadline(elapsed: unknown, now: number) {
  const age = typeof elapsed === 'number' && Number.isFinite(elapsed) ? Math.max(0, Math.floor(elapsed)) : 0;
  return now + IDLE_MS - age;
}
