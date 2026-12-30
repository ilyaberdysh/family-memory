import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import { useBackLayer } from '../back-layer';
import { project, rubberband, speedTracker, spring } from '../spring';

export type Scan = { id: string; title: string; url: string };
type Props = { scans: Scan[]; index: number; onIndex: (index: number) => void; onClose: () => void };
type View = { scale: number; x: number; y: number };

const GAP = 24;
const DOUBLE_TAP_MS = 280;

/** Full-screen scans: swipe between them, pinch or double tap to zoom, pull down or Back to close. */
export function ScanViewer({ scans, index, onIndex, onClose }: Props) {
  useBackLayer(true, onClose);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ scale: 1, x: 0, y: 0 });
  const slide = useRef(0);
  const stop = useRef<() => void>(() => undefined);
  const [zoomed, setZoomed] = useState(false);
  const scan = scans[index];

  const image = () => track.current?.querySelector<HTMLImageElement>('[data-current="true"] img') ?? null;
  const paint = () => {
    const { scale, x, y } = view.current;
    const img = image();
    if (img) img.style.transform = scale === 1 && !x && !y ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
    setZoomed(scale > 1.01);
  };
  const paintSlide = (value: number) => {
    slide.current = value;
    if (track.current) track.current.style.transform = `translateX(${value}px)`;
  };
  const paintPull = (value: number) => {
    view.current = { scale: 1, x: 0, y: value };
    paint();
    root.current?.style.setProperty('--pull', String(Math.min(1, Math.abs(value) / 320)));
  };
  /** Small scans stop at 4x, large ones go to twice their real pixels. */
  const maxScale = () => {
    const img = image();
    return img?.clientWidth ? Math.max(4, (img.naturalWidth / img.clientWidth) * 2) : 4;
  };
  const limits = (scale: number) => {
    const img = image();
    const box = stage.current!;
    return {
      x: Math.max(0, ((img?.clientWidth ?? 0) * scale - box.clientWidth) / 2),
      y: Math.max(0, ((img?.clientHeight ?? 0) * scale - box.clientHeight) / 2),
    };
  };
  const clamp = (next: View): View => {
    const scale = Math.min(maxScale(), Math.max(1, next.scale));
    const bound = limits(scale);
    return { scale, x: Math.min(bound.x, Math.max(-bound.x, next.x)), y: Math.min(bound.y, Math.max(-bound.y, next.y)) };
  };
  const glide = (to: View) => {
    stop.current();
    const from = view.current;
    stop.current = spring(0, 1, 0, t => {
      view.current = { scale: from.scale + (to.scale - from.scale) * t, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      paint();
    });
  };
  /** Zoom that keeps the point under the finger in place. The point is measured from the stage centre. */
  const zoomAt = (scale: number, px: number, py: number, from = view.current): View => ({
    scale, x: px - ((px - from.x) / from.scale) * scale, y: py - ((py - from.y) / from.scale) * scale,
  });

  const step = (by: number, velocity = 0) => {
    const next = index + by;
    const width = stage.current!.clientWidth + GAP;
    stop.current();
    if (by === 0 || next < 0 || next >= scans.length) {
      stop.current = spring(slide.current, 0, velocity, paintSlide);
      return;
    }
    stop.current = spring(slide.current, -by * width, velocity, paintSlide, () => onIndex(next));
  };
  const keys = useRef(step);
  useEffect(() => { keys.current = step; });

  useEffect(() => {
    view.current = { scale: 1, x: 0, y: 0 };
    paint();
    paintSlide(0);
  }, [index]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); onClose(); }
      if (event.key === 'ArrowLeft') keys.current(-1);
      if (event.key === 'ArrowRight') keys.current(1);
      if (event.key === 'Tab') {
        const items = [...root.current!.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')];
        const at = items.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        items[(at + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stop.current();
      before?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const box = stage.current!;
    const fingers = new Map<number, { x: number; y: number }>();
    let mode: 'none' | 'wait' | 'slide' | 'pull' | 'pan' | 'pinch' = 'none';
    let start = { x: 0, y: 0, slide: 0, view: view.current, gap: 1 };
    let moved = false;
    let lastTap = { at: 0, x: 0, y: 0 };
    let speedX = speedTracker();
    let speedY = speedTracker();

    const centre = () => {
      const points = [...fingers.values()];
      const rect = box.getBoundingClientRect();
      const x = points.reduce((sum, point) => sum + point.x, 0) / points.length - rect.left - rect.width / 2;
      const y = points.reduce((sum, point) => sum + point.y, 0) / points.length - rect.top - rect.height / 2;
      return { x, y, gap: points.length > 1 ? Math.max(1, Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)) : 1 };
    };
    const begin = () => {
      stop.current();
      start = { ...centre(), slide: slide.current, view: view.current };
      speedX = speedTracker();
      speedY = speedTracker();
      mode = fingers.size > 1 ? 'pinch' : view.current.scale > 1.01 ? 'pan' : 'wait';
      if (mode === 'pinch') paintSlide(0);
    };

    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (fingers.size === 0) moved = false;
      if (fingers.size >= 2) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try { box.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
      begin();
    };
    const move = (event: PointerEvent) => {
      if (!fingers.has(event.pointerId)) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const now = centre();
      const dx = now.x - start.x;
      const dy = now.y - start.y;
      if (Math.hypot(dx, dy) > 8 || mode === 'pinch') moved = true;
      speedX.add(now.x);
      speedY.add(now.y);
      if (mode === 'wait' && Math.hypot(dx, dy) > 8) mode = Math.abs(dx) > Math.abs(dy) ? 'slide' : 'pull';
      if (mode === 'pinch') {
        const max = maxScale();
        const raw = start.view.scale * (now.gap / start.gap);
        const scale = raw < 1 ? 1 - rubberband(1 - raw, 1) : raw > max ? max + rubberband(raw - max, max) : raw;
        const zoom = zoomAt(scale, start.x, start.y, start.view);
        view.current = { scale, x: zoom.x + dx, y: zoom.y + dy };
        paint();
      } else if (mode === 'pan') {
        const free = { ...start.view, x: start.view.x + dx, y: start.view.y + dy };
        const bound = clamp(free);
        view.current = { ...free, x: bound.x + rubberband(free.x - bound.x, box.clientWidth), y: bound.y + rubberband(free.y - bound.y, box.clientHeight) };
        paint();
      } else if (mode === 'slide') {
        const next = start.slide + dx;
        const edge = (next > 0 && index === 0) || (next < 0 && index === scans.length - 1);
        paintSlide(edge ? rubberband(next, box.clientWidth) : next);
      } else if (mode === 'pull') paintPull(dy > 0 ? dy : rubberband(dy, box.clientHeight));
    };
    const up = (event: PointerEvent) => {
      if (!fingers.delete(event.pointerId)) return;
      if (fingers.size > 0) { begin(); return; }
      const vx = speedX.speed();
      const vy = speedY.speed();
      if (mode === 'slide') {
        const landing = slide.current + project(vx);
        const far = box.clientWidth / 2;
        step(event.type === 'pointercancel' ? 0 : landing < -far ? 1 : landing > far ? -1 : 0, vx);
      } else if (mode === 'pull') {
        if (event.type !== 'pointercancel' && view.current.y + project(vy) > 160 && vy > -50) onClose();
        else stop.current = spring(view.current.y, 0, vy, paintPull);
      } else if (mode === 'pinch' || (mode === 'pan' && moved)) {
        const target = mode === 'pan' ? { ...view.current, x: view.current.x + project(vx), y: view.current.y + project(vy) } : view.current;
        glide(clamp(target));
      }
      if (!moved && event.type === 'pointerup') {
        const rect = box.getBoundingClientRect();
        const x = event.clientX - rect.left - rect.width / 2;
        const y = event.clientY - rect.top - rect.height / 2;
        if (event.timeStamp - lastTap.at < DOUBLE_TAP_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) {
          glide(view.current.scale > 1.01 ? { scale: 1, x: 0, y: 0 } : clamp(zoomAt(Math.min(3, maxScale()), x, y)));
          lastTap = { at: 0, x: 0, y: 0 };
        } else lastTap = { at: event.timeStamp, x, y };
      }
      mode = 'none';
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      stop.current();
      const rect = box.getBoundingClientRect();
      const scale = Math.min(maxScale(), Math.max(1, view.current.scale * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002))));
      view.current = clamp(zoomAt(scale, event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2));
      paint();
    };
    const resize = () => { view.current = clamp(view.current); paint(); };
    const noPageZoom = (event: Event) => event.preventDefault();

    box.addEventListener('pointerdown', down);
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('wheel', wheel, { passive: false });
    box.addEventListener('gesturestart', noPageZoom);
    window.addEventListener('resize', resize);
    return () => {
      box.removeEventListener('pointerdown', down);
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
      box.removeEventListener('wheel', wheel);
      box.removeEventListener('gesturestart', noPageZoom);
      window.removeEventListener('resize', resize);
    };
  }, [index, scans.length]);

  if (!scan) return null;
  return createPortal(
    <div className="scan-viewer" ref={root} role="dialog" aria-modal="true" aria-label={'Скан: ' + scan.title} tabIndex={-1} data-zoomed={zoomed}>
      <header>
        <span className="scan-counter">{scans.length > 1 ? `${index + 1} из ${scans.length}` : scan.id}</span>
        <a href={scan.url} target="_blank" rel="noreferrer">Оригинал <ArrowUpRight aria-hidden /></a>
        <button onClick={onClose} aria-label="Закрыть скан"><X aria-hidden /></button>
      </header>
      <div className="scan-stage" ref={stage}>
        <div className="scan-track" ref={track}>
          {[-1, 0, 1].map(by => {
            const item = scans[index + by];
            return item && (
              <div key={item.id} className="scan-slide" data-current={by === 0} style={{ transform: `translateX(calc(${by * 100}% + ${by * GAP}px))` }}>
                <ScanImage scan={item} />
              </div>
            );
          })}
        </div>
      </div>
      {scans.length > 1 && (
        <>
          <button className="scan-arrow prev" onClick={() => step(-1)} disabled={index === 0} aria-label="Предыдущий скан"><ChevronLeft aria-hidden /></button>
          <button className="scan-arrow next" onClick={() => step(1)} disabled={index === scans.length - 1} aria-label="Следующий скан"><ChevronRight aria-hidden /></button>
        </>
      )}
      <footer><strong>{scan.title}</strong>{scans.length > 1 && <small>{scan.id}</small>}</footer>
    </div>,
    document.body,
  );
}

/** A PDF or a broken file cannot be drawn as an image, so it stays reachable through «Оригинал». */
function ScanImage({ scan }: { scan: Scan }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  if (state === 'failed') return <p className="scan-failed"><FileText aria-hidden />Этот файл здесь не показать. Откройте оригинал.</p>;
  return (
    <>
      {state === 'loading' && <span className="spinner" aria-label="Загружаем скан" />}
      <img src={scan.url} alt={scan.title} draggable={false} decoding="async" onLoad={() => setState('ready')} onError={() => setState('failed')} />
    </>
  );
}
