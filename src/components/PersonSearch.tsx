import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Person } from '../../shared/types';
import { useBackLayer } from '../back-layer';
import { searchPeople } from '../person-search';
import { lifespan } from '../tree-layout';

type Props = { people: Person[]; onSelect: (id: string) => void };

export function PersonSearch({ people, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const found = useMemo(() => (open ? searchPeople(people, query) : []), [open, people, query]);
  const close = () => { setOpen(false); setQuery(''); input.current?.blur(); };
  useBackLayer(open, close);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const choose = (id: string) => { close(); onSelect(id); };

  return (
    <div className="person-search" ref={root} data-open={open} role="search">
      <div className="person-search-field">
        <Search aria-hidden />
        <input
          ref={input}
          value={query}
          placeholder="Найти человека"
          aria-label="Найти человека в древе"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          onFocus={() => setOpen(true)}
          onChange={event => { setOpen(true); setQuery(event.target.value); }}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.stopPropagation(); close(); }
            if (event.key === 'Enter' && found[0]) choose(found[0].id);
          }}
        />
        {open && <button onClick={close} aria-label="Закрыть поиск"><X aria-hidden /></button>}
      </div>
      {open && (
        <ul className="person-search-list">
          {found.map(person => (
            <li key={person.id}>
              <button onClick={() => choose(person.id)}>
                <strong>{person.name}</strong>
                <small>{[lifespan(person), person.birth?.place].filter(Boolean).join(' · ') || 'годы неизвестны'}</small>
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="person-search-empty">Никого не нашли. Попробуйте только имя или фамилию.</li>}
        </ul>
      )}
    </div>
  );
}
