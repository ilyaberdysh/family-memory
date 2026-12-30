import { useEffect, useRef } from 'react';

/**
 * Lets the browser's Back button or edge swipe close the top open layer (person card, scan, search)
 * instead of leaving the page. Each open layer owns one history entry with the same URL.
 */
type Layer = { close: () => void };
const layers: Layer[] = [];
const depthOf = (state: unknown) => Number((state as { rootsLayer?: number } | null)?.rootsLayer ?? 0);
let entries = depthOf(window.history.state);
let scheduled = false;

function sync() {
  scheduled = false;
  while (entries < layers.length) window.history.pushState({ rootsLayer: ++entries }, '');
  if (entries > layers.length) window.history.go(layers.length - entries);
}

/** Deferred so a layer that closes and opens in one update keeps its history entry. */
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(sync);
}

window.addEventListener('popstate', event => {
  entries = depthOf(event.state);
  while (layers.length > entries) layers.pop()!.close();
  if (entries > layers.length) schedule();
});

/** Moves to another section. An open layer's entry becomes that section, so Back returns to where the layer was opened. */
export function navigateHash(hash: string) {
  if (entries === 0) {
    window.location.hash = hash;
    return;
  }
  layers.length = 0;
  entries = 0;
  window.history.replaceState(null, '', hash ? '#' + hash : window.location.pathname + window.location.search);
}

export function useBackLayer(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const layer: Layer = { close: () => close.current() };
    layers.push(layer);
    schedule();
    return () => {
      const index = layers.indexOf(layer);
      if (index < 0) return;
      layers.splice(index, 1);
      schedule();
    };
  }, [open]);
}
