// Whether a finished command in a background tab deserves a notification.
export const NOTIFY_AFTER = 5000;

export function shouldNotify(r: { duration: number; exitCode: number | null }): boolean {
  if (r.exitCode === 130) return false; // stopped by the user
  if (r.exitCode) return true; // failed, however quick
  return r.duration >= NOTIFY_AFTER;
}
