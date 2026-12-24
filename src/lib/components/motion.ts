/** Durações curtas; respeita a preferência do sistema sem atrasar a ação. */
export function motionDuration(): number {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 0
    : 180;
}
