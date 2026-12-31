import { useSyncExternalStore } from 'react';

const query = window.matchMedia('(max-width: 640px)');
const subscribe = (onChange: () => void) => {
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** Same breakpoint as the phone rules in styles.css. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches);
}

const onResize = (onChange: () => void) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};

export function useScreenWidth(): number {
  return useSyncExternalStore(onResize, () => document.documentElement.clientWidth);
}
