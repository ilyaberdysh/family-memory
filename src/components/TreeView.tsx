import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Background, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Node, type NodeProps, type Viewport } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowRight, Check, ChevronDown, Eraser, LocateFixed, Undo2, X } from 'lucide-react';
import type { Person, Provenance } from '../../shared/types';
import type { TreeApi } from '../tree-state';
import { useBackLayer } from '../back-layer';
import { WIDE, cardName, layoutTree, lineage, opening, phoneShape, shortName, startPerson, lifespan, type ChipNodeData, type Line, type LinesNodeData, type PersonNodeData, type Rect } from '../tree-layout';
import { usePhone, useScreenWidth } from '../use-phone';
import { PersonSearch } from './PersonSearch';
import { PersonSheet } from './PersonSheet';

type Props = { api: TreeApi; onStart: () => void };

export function TreeView({ api, onStart }: Props) {
  return (
    <section className="canvas">
      {api.tree.people.length === 0 ? <><EmptyTree onStart={onStart} /><Legend shown={STATES} /></> : (
        <ReactFlowProvider>
          <TreeCanvas api={api} />
        </ReactFlowProvider>
      )}
    </section>
  );
}

const STATES: Provenance[] = ['document', 'told', 'hypothesis'];
const STATE_LABEL: Record<Provenance, string> = { document: 'Документ', told: 'Со слов', hypothesis: 'Гипотеза' };

/** Only the states that are on the screen, drawn the way cards and lines draw them. */
function Legend({ shown }: { shown: Provenance[] }) {
  return (
    <div className="legend" aria-label="Обозначения: рамка карточки — человек, линия — родство">
      {shown.map(state => <span key={state}><i data-provenance={state}>{state === 'document' && <Check aria-hidden />}</i>{STATE_LABEL[state]}</span>)}
    </div>
  );
}

const nodeTypes = { person: PersonNode, chip: ChipNode, title: TitleNode, lines: LinesNode };

/** Below this zoom names are unreadable on a phone: a tap comes closer instead of opening a card. */
const READABLE = 0.55;
/** A long way to the root may be smaller: its cards then show given names in large type. */
const WAY = 0.34;

const rectOf = (node: Node): Rect => ({ ...node.position, width: node.width ?? 0, height: node.height ?? 0 });

function TreeCanvas({ api }: { api: TreeApi }) {
  const { tree } = api;
  const phone = usePhone();
  const screenWidth = useScreenWidth();
  const start = useMemo(() => startPerson(tree), [tree]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** On a phone the card would cover the path, so a tap shows the path and the card opens from the strip under it. */
  const [reading, setReading] = useState(false);
  const root = tree.people.some(person => person.id === chosen) ? chosen! : start!;

  const shape = useMemo(() => (phone ? phoneShape(screenWidth) : WIDE), [phone, screenWidth]);
  const layout = useMemo(() => layoutTree(tree, { rootId: whole ? null : root, shape, open }), [tree, whole, root, shape, open]);
  const lines = useMemo(() => layout.nodes.flatMap(node => (node.type === 'lines' ? (node.data as LinesNodeData).lines : [])), [layout]);
  const path = useMemo(() => (selectedId && layout.rootId && selectedId !== layout.rootId ? lineage(lines, selectedId, layout.rootId) : null), [layout, lines, selectedId]);
  const small = useStore(state => state.transform[2] < 0.75);
  const nodes = useMemo(() => {
    if (!selectedId) return layout.nodes;
    const on = path && new Set(path);
    return layout.nodes.map(node => {
      if (node.type === 'lines') return path ? { ...node, data: { ...node.data, path } } : node;
      const id = node.id.split('~')[0];
      return { ...node, data: { ...node.data, selected: id === selectedId, faded: Boolean(on) && !on!.has(id), brief: phone && small && Boolean(on?.has(id)) } };
    });
  }, [layout, path, selectedId, phone, small]);
  const shown = useMemo(() => {
    const present = new Set(layout.nodes.flatMap(node => node.type === 'person' ? [(node.data as PersonNodeData).person.provenance] : node.type === 'lines' ? (node.data as LinesNodeData).lines.map(line => line.provenance) : []));
    return STATES.filter(state => present.has(state));
  }, [layout]);
  const extent = useMemo<[[number, number], [number, number]]>(() => {
    const { x, y, width, height } = layout.all;
    return [[x - 600, y - 900], [x + width + 600, y + height + 900]];
  }, [layout]);

  const flow = useReactFlow();
  const host = useRef<HTMLDivElement>(null);
  const selected = tree.people.find(p => p.id === selectedId) ?? null;
  const kinOf = (id: string) => (nodeOf(id)?.data as PersonNodeData | undefined)?.kin;
  const nodeOf = (id: string) => layout.nodes.find(node => node.type === 'person' && (node.data as PersonNodeData).person.id === id);

  /** The part of the canvas that search, legend and buttons leave free. */
  const free = (card = Boolean(selectedId) && selectedId !== root) => {
    const width = host.current?.clientWidth ?? 0;
    const height = host.current?.clientHeight ?? 0;
    const strip = card && phone ? host.current?.parentElement?.querySelector<HTMLElement>('.path-strip') : null;
    if (strip) return { left: 10, right: width - 10, top: 16, bottom: strip.offsetTop - 14 };
    return phone ? { left: 10, right: width - 10, top: 58, bottom: height - (api.readOnly ? 90 : 112) } : { left: 24, right: width - (card ? 380 : 24), top: 72, bottom: height - (whole ? 76 : 24) };
  };

  /** Opens a view: as large as is comfortable to read, the root person at the bottom of a tree that does not fit. */
  const show = (duration = 400) => {
    const area = free();
    const wide = area.right - area.left;
    const tall = area.bottom - area.top;
    const all = whole && !phone;
    const { x, y, width, height } = all ? layout.all : layout.main;
    const fit = Math.min(wide / width, tall / height);
    const zoom = Math.min(1.1, wide / width, Math.max(fit, all ? 0.2 : phone ? 0.9 : 0.68));
    const scale = phone ? Math.max(Math.min(zoom, 1), 0.7) : zoom;
    const rootRect = layout.root ?? layout.main;
    const left = width * scale <= wide + 1
      ? area.left + (wide - width * scale) / 2 - x * scale
      : area.left + wide / 2 - (rootRect.x + rootRect.width / 2) * scale;
    const lowest = Math.min(y + height, rootRect.y + rootRect.height + (tall * 0.45) / scale);
    const top = height * scale <= tall ? area.top + (tall - height * scale) / 2 - y * scale : Math.min(area.bottom - lowest * scale, area.top - y * scale);
    void flow.setViewport({ x: left, y: top, zoom: scale }, { duration });
  };

  /** Where the canvas was before the way to a person was shown. */
  const resting = useRef<Viewport | null>(null);
  const onClose = useRef(() => undefined as void);
  useEffect(() => { onClose.current = () => {
    if (phone && resting.current) void flow.setViewport(resting.current, { duration: 400 });
    resting.current = null;
    setSelectedId(null);
    setReading(false);
  }; });
  const close = useCallback(() => onClose.current(), []);

  /** Moves the canvas as little as possible to bring this part into the free area. */
  const reveal = (rect: Rect, card?: boolean) => {
    const { x, y, zoom } = flow.getViewport();
    const area = free(card);
    const shift = (from: number, to: number, min: number, max: number) => (from < min ? min - from : to > max ? Math.max(max - to, min - from) : 0);
    const dx = shift(rect.x * zoom + x, (rect.x + rect.width) * zoom + x, area.left, area.right);
    const dy = shift(rect.y * zoom + y, (rect.y + rect.height) * zoom + y, area.top, area.bottom);
    if (dx || dy) void flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: 300 });
  };

  /** Puts the person in the middle of the canvas. */
  const centre = (rect: Rect) => {
    void flow.setCenter(rect.x + rect.width / 2, rect.y + rect.height / 2, { zoom: Math.max(flow.getZoom(), phone ? 0.9 : 0.8), duration: 400 });
  };

  /** Brings everybody between the person and the root into sight. A long way makes the tree smaller, but names stay readable. */
  const follow = (ids: string[]) => {
    const rects = ids.flatMap(id => { const node = nodeOf(id); return node ? [rectOf(node)] : []; });
    const x = Math.min(...rects.map(rect => rect.x));
    const y = Math.min(...rects.map(rect => rect.y));
    const box = { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x, height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
    const area = free(true);
    resting.current ??= flow.getViewport();
    const largest = Math.max(resting.current.zoom, READABLE);
    const zoom = Math.min(largest, Math.max(phone ? WAY : READABLE, Math.min((area.right - area.left) / box.width, (area.bottom - area.top) / box.height)));
    if (Math.abs(zoom - flow.getZoom()) < 0.001) { reveal(box, true); return; }
    // Too long even so: the chosen person stays in sight, the strip names the rest.
    const from = rects[0];
    const top = box.height * zoom > area.bottom - area.top ? area.top - from.y * zoom : (area.top + area.bottom - box.height * zoom) / 2 - y * zoom;
    void flow.setViewport({ x: (area.left + area.right) / 2 - (x + box.width / 2) * zoom, y: top, zoom }, { duration: 400 });
  };

  const buildAround = (id: string) => {
    setChosen(id);
    setWhole(false);
    setOpen(new Set());
  };
  /** Chooses a person. Someone behind a button gets it opened; someone with no way to the root gets a tree of their own. */
  const focus = (id: string) => {
    setSelectedId(id);
    setReading(false);
    if (nodeOf(id)) return;
    const wider = opening(tree, { rootId: root, shape, open }, id);
    if (wider) setOpen(wider);
    else buildAround(id);
  };

  const anchor = useRef<{ id: string; x: number; y: number; toggle: string } | null>(null);
  const toggle = (key: string) => {
    const id = key.slice(key.indexOf(':') + 1);
    const node = nodeOf(id);
    if (node) anchor.current = { id, ...node.position, toggle: key };
    setOpen(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  };

  /** From a distance a finger covers several cards: come closer to the nearest one. */
  const approach = (event: { clientX: number; clientY: number }) => {
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const nearest = layout.nodes.filter(node => node.type === 'person')
      .map(node => ({ rect: rectOf(node), distance: Math.hypot(node.position.x + (node.width ?? 0) / 2 - at.x, node.position.y + (node.height ?? 0) / 2 - at.y) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance < 60 / flow.getZoom()) centre(nearest.rect);
  };
  const far = () => phone && flow.getZoom() < (selectedId ? WAY - 0.01 : READABLE);
  const pointOf = (event: { nativeEvent: MouseEvent | TouchEvent }) => {
    const native = event.nativeEvent;
    return 'clientX' in native ? native : native.changedTouches[0];
  };

  // A new view opens at its root. An opened group leaves its person in place and only comes into sight.
  const view = [whole, root, tree.people.length, tree.relations.length, shape.split, shape.card.width].join();
  const drawn = useRef('');
  useLayoutEffect(() => {
    if (!flow.viewportInitialized) return;
    const held = anchor.current;
    anchor.current = null;
    if (drawn.current !== view) {
      const first = !drawn.current;
      drawn.current = view;
      show(first ? 0 : 400);
      return;
    }
    const node = held && nodeOf(held.id);
    if (!held || !node) return;
    const { x, y, zoom } = flow.getViewport();
    void flow.setViewport({ x: x + (held.x - node.position.x) * zoom, y: y + (held.y - node.position.y) * zoom, zoom });
    if (!open.has(held.toggle)) return;
    const others = new Set(before.current.map(item => item.id));
    const added = layout.nodes.filter(item => item.type !== 'lines' && !others.has(item.id)).map(rectOf);
    if (!added.length) return;
    const left = Math.min(...added.map(rect => rect.x));
    const top = Math.min(...added.map(rect => rect.y));
    reveal({ x: left, y: top, width: Math.max(...added.map(rect => rect.x + rect.width)) - left, height: Math.max(...added.map(rect => rect.y + rect.height)) - top });
  }, [flow, flow.viewportInitialized, view, layout]);
  // The person was chosen, or their button has just opened: show the way to the root.
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (followed.current === selectedId) return;
    if (selectedId && !nodeOf(selectedId)) return;
    followed.current = selectedId;
    if (selectedId && selectedId !== root) follow(path ?? [selectedId]);
  }, [selectedId, layout]);
  const before = useRef(layout.nodes);
  useEffect(() => { before.current = layout.nodes; }, [layout]);

  // Refit when the canvas itself changes size (rotation, window resize). On a phone the browser bars resize it
  // while the person looks at the tree, so there the same point stays in the middle.
  const refit = useRef(show);
  useEffect(() => { refit.current = show; });
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let size = { width: el.clientWidth, height: el.clientHeight };
    const observer = new ResizeObserver(() => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      if (next.width === size.width && next.height === size.height) return;
      if (!phone) refit.current(0);
      else {
        const { x, y, zoom } = flow.getViewport();
        void flow.setViewport({ x: x + (next.width - size.width) / 2, y: y + (next.height - size.height) / 2, zoom });
      }
      size = next;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [flow, phone]);

  const chosenOnPhone = phone && selected;
  const away = whole || root !== start || open.size > 0;

  return (
    <>
      <div className="flow-host" ref={host}>
      <ReactFlow
        nodes={nodes}
        edges={NO_EDGES}
        nodeTypes={nodeTypes}
        onNodeClick={(event, node) => {
          if (far()) approach(pointOf(event));
          else if (node.type === 'person') focus((node.data as PersonNodeData).person.id);
          else if (node.type === 'chip') { const key = (node.data as ChipNodeData).toggle; if (key) toggle(key); }
        }}
        onPaneClick={event => { if (far()) approach(event); else close(); }}
        nodeClickDistance={6}
        paneClickDistance={6}
        nodesDraggable={false}
        nodesConnectable={false}
        minZoom={phone ? 0.15 : 0.2}
        translateExtent={phone ? extent : undefined}
        maxZoom={1.8}
        colorMode="system"
      >
        <Background gap={22} size={1} color="var(--hairline-strong)" />
      </ReactFlow>
      </div>

      <PersonSearch people={tree.people} onSelect={focus} />
      {chosenOnPhone ? <PathStrip person={selected} kin={selected.id === root ? '' : kinOf(selected.id)} path={path} lines={lines} people={tree.people} onOpen={() => setReading(true)} onClose={close} /> : <>
      <Legend shown={shown} />
      <div className="tree-zoom">
        {away && <button className="tree-home" onClick={() => { buildAround(start!); if (!whole && root === start) show(); }} aria-label="Вернуться к началу древа"><LocateFixed aria-hidden /></button>}
        <button onClick={() => { close(); setWhole(!whole); setOpen(new Set()); }}>{whole ? 'Одна семья' : 'Всё древо'}</button>
      </div>

      {api.readOnly ? (
        <div className="tree-toolbar">
          {api.notice && <span className="read-only-pill">{api.notice}</span>}
        </div>
      ) : (
      <div className="tree-toolbar">
        <button className="ghost-button" onClick={api.undo} disabled={!tree.canUndo} title={tree.lastChange ? `Отменить: ${tree.lastChange}` : 'Нечего отменять'}>
          <Undo2 aria-hidden />Отменить
        </button>
        <button className="ghost-button" onClick={() => { if (confirm('Очистить древо целиком? Это можно отменить.')) api.reset(); }}>
          <Eraser aria-hidden />Очистить
        </button>
      </div>
      )}
      </>}

      {selected && (!phone || reading) && (
        <PersonSheet
          person={selected}
          kin={kinOf(selected.id)}
          loadDossier={api.loadDossier}
          onSelect={focus}
          onClose={phone ? () => setReading(false) : close}
          onBuildAround={whole || selected.id !== root ? () => { close(); buildAround(selected.id); } : undefined}
          onDelete={api.readOnly ? undefined : () => { api.remove(selected.id); close(); }}
        />
      )}
      {api.error && <div className="tree-error" role="alert">{api.error}</div>}
    </>
  );
}

const NO_EDGES: never[] = [];

type StripProps = { person: Person; kin?: string; path: string[] | null; lines: Line[]; people: Person[]; onOpen: () => void; onClose: () => void };

/** The chosen person and everybody between them and the root, by name. A dashed step is a guess, as in the tree. */
function PathStrip({ person, kin, path, lines, people, onOpen, onClose }: StripProps) {
  useBackLayer(true, onClose);
  const { name, detail } = cardName(person);
  // Brothers and sisters hang on their button, so one step between two people may be two lines.
  const steps: { person: Person; guess: boolean }[] = [];
  let guess = false;
  (path ?? []).forEach((id, index, ids) => {
    if (index) guess ||= between(lines, ids[index - 1], id).some(line => line.provenance === 'hypothesis');
    const item = people.find(other => other.id === id);
    if (item) { steps.push({ person: item, guess }); guess = false; }
  });
  return (
    <section className="path-strip" aria-label="Путь по древу">
      <header>
        <div><strong>{name}</strong><small>{[kin, detail].filter(Boolean).join(' · ')}</small></div>
        <button className="path-open" onClick={onOpen}>Карточка</button>
        <button className="icon-button" onClick={onClose} aria-label="Убрать путь"><X aria-hidden /></button>
      </header>
      {steps.length > 1 && (
        <ol>{steps.map((item, index) => <li key={item.person.id}>{index > 0 && <i data-guess={item.guess} role="img" aria-label={item.guess ? 'предположительно' : 'далее'} />}{shortName(item.person)}</li>)}</ol>
      )}
    </section>
  );
}

/** Roughly how many lines a name takes, to leave room for the words under it. */
function linesOf(name: string, limit: number): number {
  let count = 1;
  let used = 0;
  for (const word of name.split(' ')) {
    if (used && used + 1 + word.length > limit) { count += 1; used = word.length; } else used += (used ? 1 : 0) + word.length;
  }
  return count;
}

function PersonNode({ data, width, height }: NodeProps) {
  const { person, selected, compact, root, faded, brief } = data as PersonNodeData;
  const { name, detail } = cardName(person);
  const years = lifespan(person);
  // A small card has no room for years and a long word; the strip and the open card say it.
  const word = (data as PersonNodeData).kin;
  const kin = compact && word && (years || word.length > 8) ? undefined : word;
  const single = Boolean(kin && years) && (height ?? 0) < 88 && linesOf(name, ((width ?? 0) - 24) / 8) > 2;
  return (
    <div className="person-card" style={{ width, height }} title={person.name} data-provenance={person.provenance} data-selected={selected} data-compact={compact} data-root={root} data-faded={faded} data-brief={brief}>
      {brief ? <strong>{shortName(person)}</strong> : <>
      <strong>{name}</strong>
      {kin && <small className="person-kin" data-single={single}>{single ? `${kin} · ${years}` : kin}</small>}
      {!single && (years || (!kin && detail)) && <small>{years || detail}</small>}
      </>}
      {person.provenance === 'document' && <span className="person-proof" role="img" aria-label="Подтверждено документом"><Check aria-hidden /></span>}
    </div>
  );
}

function ChipNode({ data, width, height }: NodeProps) {
  const { label, toggle, open } = data as ChipNodeData;
  const { faded } = data as { faded?: boolean };
  if (!toggle) return <div className="tree-chip" style={{ width, height }} data-faded={faded}>{label}</div>;
  return <button className="tree-chip" style={{ width, height }} data-open={open} data-faded={faded} aria-expanded={open}>{label}{label.length < 20 && <ChevronDown aria-hidden />}</button>;
}

function TitleNode({ data }: NodeProps) {
  return <div className="tree-title">{(data as { title: string }).title}</div>;
}

const between = (lines: Line[], a: string, b: string) => lines.filter(line => line.ends.includes(a) && line.ends.includes(b));

/** Every link of the drawn part. Parent links are painted over the rest, confirmed ones over them, and the way to the chosen person on top. */
function LinesNode({ data }: NodeProps) {
  const { lines, sides, width, height, path } = data as LinesNodeData;
  const order = (line: Line) => (line.kind === 'direct' ? 3 : 0) + ['hypothesis', 'told', 'document'].indexOf(line.provenance);
  const sorted = [...lines].sort((a, b) => order(a) - order(b));
  const on = path ? path.slice(1).flatMap((id, index) => between(sorted, path[index], id)) : [];
  return (
    <svg className="tree-lines" width={width} height={height} aria-hidden>
      {sides.map(side => <g key={side.title + side.y} className="tree-side"><rect x={side.x} y={side.y} width={side.width} height={side.height} rx="18" /><text x={side.x + side.width - 14} y={side.y + side.height - 12} textAnchor="end">{side.title}</text></g>)}
      <g data-faded={Boolean(path)}>{sorted.map((line, index) => <path key={index} d={line.d} data-provenance={line.provenance} data-kind={line.kind} />)}</g>
      {on.map((line, index) => <path key={'under' + index} d={line.d} className="path-under" />)}
      {on.map((line, index) => <path key={'on' + index} d={line.d} data-provenance={line.provenance} className="path-on" />)}
    </svg>
  );
}

function EmptyTree({ onStart }: { onStart: () => void }) {
  return (
    <div className="empty">
      <GhostTree />
      <h2>Древо соберётся само</h2>
      <p>Расскажите агенту о семье, и здесь появятся люди и связи. Подтверждённое документом будет отмечено цветом, предположения — пунктиром.</p>
      <button className="primary-button" onClick={onStart}>
        Начать с агентом <ArrowRight aria-hidden />
      </button>
    </div>
  );
}

/** Three generations sketched as placeholders; no names, nothing invented. */
function GhostTree() {
  const card = (x: number, y: number, kind: 'solid' | 'dashed') => (
    <g key={`${x}-${y}`}>
      <rect className={`node ${kind}`} x={x - 44} y={y - 18} width="88" height="36" rx="10" />
      <rect className="bar" x={x - 30} y={y - 5} width="44" height="5" rx="2.5" />
      <rect className="bar" x={x - 30} y={y + 4} width="26" height="4" rx="2" />
    </g>
  );
  return (
    <svg className="ghost-tree" viewBox="0 -10 420 206" aria-hidden>
      <path className="link" d="M210 150 V122 H110 V98" />
      <path className="link" d="M210 122 H310 V98" />
      <path className="link dashed" d="M110 62 V44 H60 V30" />
      <path className="link dashed" d="M110 44 H160 V30" />
      <path className="link dashed" d="M310 62 V44 H360 V30" />
      {card(210, 168, 'solid')}
      {card(110, 80, 'solid')}
      {card(310, 80, 'solid')}
      {card(60, 14, 'dashed')}
      {card(160, 14, 'dashed')}
      {card(360, 14, 'dashed')}
    </svg>
  );
}
