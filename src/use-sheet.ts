import { useEffect, useRef, useState, type RefObject } from 'react';
import { project, rubberband, speedTracker, spring } from './spring';

/** Share of the tree that stays visible above a half-open card. */
export const SHEET_HALF = 0.56;

type Detent = 'half' | 'full';

/**
 * Phone bottom sheet with two stops. The sheet always has its full height and is moved with a transform;
 * at the half stop the body gets matching bottom padding, so its last line can still be scrolled into view.
 */
export function useSheet(sheet: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, enabled: boolean, onClose: () => void) {
  const [detent, setDetent] = useState<Detent>('half');
  const offset = useRef(0);
  const stop = useRef<() => void>(() => undefined);
  const target = useRef<Detent>('half');
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });

  const height = () => sheet.current?.offsetHeight ?? 0;
  const rest = (to: Detent) => (to === 'full' ? 0 : Math.max(0, height() - (sheet.current?.offsetParent?.clientHeight ?? window.innerHeight) * SHEET_HALF));
  const paint = (value: number) => {
    offset.current = value;
    if (sheet.current) sheet.current.style.transform = `translateY(${value}px)`;
  };
  const settle = (to: Detent, velocity = 0) => {
    stop.current();
    target.current = to;
    setDetent(to);
    const at = rest(to);
    body.current?.style.setProperty('--sheet-hidden', at + 'px');
    stop.current = spring(offset.current, at, velocity, paint);
  };
  const dismiss = (velocity = 0) => {
    stop.current();
    stop.current = spring(offset.current, height() + 40, velocity, paint, () => close.current());
  };

  useEffect(() => {
    const el = sheet.current;
    if (!enabled || !el) return;
    paint(height());
    settle('half');

    let mode: 'none' | 'wait' | 'sheet' | 'scroll' = 'none';
    let startX = 0;
    let startY = 0;
    let grabbed = 0;
    let onBody = false;
    let speed = speedTracker();

    const start = (event: TouchEvent) => {
      if (event.touches.length > 1) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      onBody = Boolean(body.current?.contains(event.target as Node));
      mode = (event.target as Element).closest('.scan-strip') ? 'scroll' : 'wait';
      speed = speedTracker();
      speed.add(startY);
      if (!onBody) stop.current();
      grabbed = offset.current;
    };
    const move = (event: TouchEvent) => {
      if (mode === 'none' || mode === 'scroll' || event.touches.length > 1) return;
      const touch = event.touches[0];
      const dy = touch.clientY - startY;
      if (mode === 'wait') {
        if (Math.hypot(dy, touch.clientX - startX) < 6) return;
        const atTop = (body.current?.scrollTop ?? 0) <= 0;
        if (onBody && !(atTop && (dy > 0 || target.current === 'half'))) { mode = 'scroll'; return; }
        mode = 'sheet';
        stop.current();
        startY += Math.sign(dy) * Math.min(6, Math.abs(dy));
        grabbed = offset.current;
      }
      if (event.cancelable) event.preventDefault();
      const next = grabbed + touch.clientY - startY;
      speed.add(touch.clientY);
      paint(next < 0 ? rubberband(next, height()) : next);
    };
    const end = () => {
      const was = mode;
      mode = 'none';
      if (was !== 'sheet') { if (was === 'wait' && !onBody) settle(target.current); return; }
      const velocity = speed.speed();
      const landing = offset.current + project(velocity);
      const half = rest('half');
      if (landing > half + (height() - half) * 0.4 && velocity > -50) dismiss(velocity);
      else settle(landing < half / 2 ? 'full' : 'half', velocity);
    };
    const resize = new ResizeObserver(() => settle(target.current));

    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    if (el.offsetParent) resize.observe(el.offsetParent);
    return () => {
      stop.current();
      resize.disconnect();
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      el.style.transform = '';
    };
  }, [enabled]);

  return { detent, toggle: () => settle(target.current === 'half' ? 'full' : 'half'), dismiss: () => (enabled ? dismiss() : close.current()) };
}
