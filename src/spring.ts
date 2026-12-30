const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Critically damped spring from the current value at the finger's speed (px/s). Returns a stop function. */
export function spring(from: number, to: number, velocity: number, onFrame: (value: number) => void, onRest?: () => void): () => void {
  if (reduced.matches || Math.abs(from - to) < 0.5) {
    onFrame(to);
    onRest?.();
    return () => undefined;
  }
  const omega = (2 * Math.PI) / 0.36;
  const offset = from - to;
  const slope = velocity + omega * offset;
  let frame = 0;
  let start: number | null = null;
  const step = (now: number) => {
    start ??= now;
    const t = (now - start) / 1000;
    const rest = (offset + slope * t) * Math.exp(-omega * t);
    if (t > 1 || (t > 0.1 && Math.abs(rest) < 0.4)) {
      onFrame(to);
      onRest?.();
      return;
    }
    onFrame(to + rest);
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}

/** Where a flick would come to rest, as native scrolling does. */
export const project = (velocity: number) => (velocity / 1000) * (0.99 / (1 - 0.99));

export const rubberband = (over: number, size: number) => (over * size * 0.55) / (size + 0.55 * Math.abs(over));

/** Finger speed over the last 100 ms. */
export function speedTracker() {
  let points: { at: number; value: number }[] = [];
  return {
    add(value: number) {
      const at = performance.now();
      points = [...points.filter(point => at - point.at < 100), { at, value }];
    },
    speed(): number {
      const now = performance.now();
      const recent = points.filter(point => now - point.at < 100);
      if (recent.length < 2) return 0;
      const first = recent[0];
      const last = recent[recent.length - 1];
      return last.at === first.at ? 0 : ((last.value - first.value) / (last.at - first.at)) * 1000;
    },
  };
}
