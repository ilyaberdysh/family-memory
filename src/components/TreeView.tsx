import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Background, ReactFlow, ReactFlowProvider, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowRight, Check, ChevronDown, Eraser, LocateFixed, Undo2 } from 'lucide-react';
import type { Provenance } from '../../shared/types';
import type { TreeApi } from '../tree-state';
import { WIDE, cardName, layoutTree, phoneShape, startPerson, type ChipNodeData, type LinesNodeData, type PersonNodeData, type Rect } from '../tree-layout';
import { usePhone, useScreenWidth } from '../use-phone';
import { SHEET_HALF } from '../use-sheet';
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
  const root = tree.people.some(person => person.id === chosen) ? chosen! : start!;

  const shape = useMemo(() => (phone ? phoneShape(screenWidth) : WIDE), [phone, screenWidth]);
  const layout = useMemo(() => layoutTree(tree, { rootId: whole ? null : root, shape, open }), [tree, whole, root, shape, open]);
  const nodes = useMemo(
    () => layout.nodes.map(node => (node.type === 'person' && (node.data as PersonNodeData).person.id === selectedId ? { ...node, data: { ...node.data, selected: true } } : node)),
    [layout, selectedId],
  );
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
  const nodeOf = (id: string) => layout.nodes.find(node => node.type === 'person' && (node.data as PersonNodeData).person.id === id);

  /** The part of the canvas that search, legend and buttons leave free. */
  const free = (card = Boolean(selectedId)) => {
    const width = host.current?.clientWidth ?? 0;
    const height = host.current?.clientHeight ?? 0;
    return phone ? { left: 10, right: width - 10, top: 58, bottom: height - (api.readOnly ? 90 : 112) } : { left: 24, right: width - (card ? 380 : 24), top: whole ? 72 : 24, bottom: height - (whole ? 76 : 24) };
  };

  /** Opens a view: as large as is comfortable to read, the root person at the bottom of a tree that does not fit. */
  const show = (duration = 400) => {
    const area = free();
    const wide = area.right - area.left;
    const tall = area.bottom - area.top;
    const all = whole && !phone;
    const { x, y, width, height } = all ? layout.all : layout.main;
    const fit = Math.min(wide / width, tall / height);
    const zoom = Math.min(1.1, wide / width, Math.max(fit, all ? 0.2 : phone ? 0.9 : 0.72));
    const scale = phone ? Math.max(Math.min(zoom, 1), 0.7) : zoom;
    const rootRect = layout.root ?? layout.main;
    const left = width * scale <= wide + 1
      ? area.left + (wide - width * scale) / 2 - x * scale
      : area.left + wide / 2 - (rootRect.x + rootRect.width / 2) * scale;
    const lowest = Math.min(y + height, rootRect.y + rootRect.height + (tall * 0.45) / scale);
    const top = height * scale <= tall ? area.top + (tall - height * scale) / 2 - y * scale : Math.min(area.bottom - lowest * scale, area.top - y * scale);
    void flow.setViewport({ x: left, y: top, zoom: scale }, { duration });
  };

  /** On a phone the card pushes the tree up, so a tree just built around this person settles once the card is gone. */
  const onClose = useRef(() => undefined as void);
  useEffect(() => { onClose.current = () => { if (phone && selectedId && selectedId === root) show(); setSelectedId(null); }; });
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

  /** Puts the person in the middle of the canvas. On a phone an open card covers the lower part. */
  const centre = (rect: Rect, covered = 0) => {
    const zoom = Math.max(flow.getZoom(), phone ? 0.9 : 0.8);
    const shift = ((host.current?.clientHeight ?? 0) * covered) / 2 / zoom;
    void flow.setCenter(rect.x + rect.width / 2, rect.y + rect.height / 2 + shift, { zoom, duration: 400 });
  };

  const buildAround = (id: string) => {
    setChosen(id);
    setWhole(false);
    setOpen(new Set());
  };
  /** Opens the card. Someone outside the drawn part gets the tree built around them. */
  const focus = (id: string) => {
    setSelectedId(id);
    const node = nodeOf(id);
    if (!node) buildAround(id);
    else if (phone) centre(rectOf(node), SHEET_HALF - 0.08);
    else reveal(rectOf(node), true);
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
  const far = () => phone && flow.getZoom() < READABLE;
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
      const node = selectedId && phone ? nodeOf(selectedId) : undefined;
      if (node) centre(rectOf(node), SHEET_HALF - 0.08);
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
      <Legend shown={shown} />
      <div className="tree-zoom">
        {away && <button className="tree-home" onClick={() => { buildAround(start!); if (!whole && root === start) show(); }} aria-label="Вернуться к началу древа"><LocateFixed aria-hidden /></button>}
        <button onClick={() => { setSelectedId(null); setWhole(!whole); setOpen(new Set()); }}>{whole ? 'Одна семья' : 'Всё древо'}</button>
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

      {selected && (
        <PersonSheet
          person={selected}
          loadDossier={api.loadDossier}
          onSelect={focus}
          onClose={close}
          onBuildAround={whole || selected.id !== root ? () => { setSelectedId(null); buildAround(selected.id); } : undefined}
          onDelete={api.readOnly ? undefined : () => { api.remove(selected.id); setSelectedId(null); }}
        />
      )}
      {api.error && <div className="tree-error" role="alert">{api.error}</div>}
    </>
  );
}

const NO_EDGES: never[] = [];

function PersonNode({ data, width, height }: NodeProps) {
  const { person, selected, compact, root } = data as PersonNodeData;
  const { name, detail } = cardName(person);
  return (
    <div className="person-card" style={{ width, height }} title={person.name} data-provenance={person.provenance} data-selected={selected} data-compact={compact} data-root={root} data-lines={!detail || (height ?? 0) >= 60 ? 3 : 2}>
      <strong>{name}</strong>
      {detail && <small>{detail}</small>}
      {person.provenance === 'document' && <span className="person-proof" role="img" aria-label="Подтверждено документом"><Check aria-hidden /></span>}
    </div>
  );
}

function ChipNode({ data, width, height }: NodeProps) {
  const { label, toggle, open } = data as ChipNodeData;
  if (!toggle) return <div className="tree-chip" style={{ width, height }} data-open>{label}</div>;
  return <button className="tree-chip" style={{ width, height }} data-open={open} aria-expanded={open}>{label}<ChevronDown aria-hidden /></button>;
}

function TitleNode({ data }: NodeProps) {
  return <div className="tree-title">{(data as { title: string }).title}</div>;
}

/** Every link of the drawn part. Confirmed links are painted last, over the shared part of a trunk. */
function LinesNode({ data }: NodeProps) {
  const { lines, width, height } = data as LinesNodeData;
  return (
    <svg className="tree-lines" width={width} height={height} aria-hidden>
      {(['hypothesis', 'told', 'document'] as const).flatMap(state => lines.filter(line => line.provenance === state).map(line => <path key={state + line.d} d={line.d} data-provenance={state} />))}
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
