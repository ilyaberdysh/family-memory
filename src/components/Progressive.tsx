import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePhone } from '../use-phone';

const STEP = 40;

/** On a phone hundreds of rows are drawn in portions as the reader scrolls. A computer draws them all, so page search works. */
export function Progressive({ items }: { items: ReactNode[] }) {
  const phone = usePhone();
  const [shown, setShown] = useState(STEP);
  const more = useRef<HTMLButtonElement>(null);
  const rest = phone ? items.length - shown : 0;

  useEffect(() => {
    if (rest <= 0 || !more.current) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setShown(count => count + STEP); }, { rootMargin: '1200px' });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [rest]);

  return (
    <>
      {rest > 0 ? items.slice(0, shown) : items}
      {rest > 0 && <button ref={more} className="show-rest" onClick={() => setShown(count => count + STEP)}>Показать ещё {rest}</button>}
    </>
  );
}
