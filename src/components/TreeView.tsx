import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Background, Handle, Position, ReactFlow, ReactFlowProvider, useReactFlow, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowRight, Eraser, LocateFixed, Maximize, Undo2 } from 'lucide-react';
import type { TreeApi } from '../tree-state';
import { CARD, layoutTree, lifespan, startPerson, type PersonNodeData } from '../tree-layout';
import { usePhone } from '../use-phone';
import { SHEET_HALF } from '../use-sheet';
import { PersonSearch } from './PersonSearch';
import { PersonSheet } from './PersonSheet';

type Props = { api: TreeApi; onStart: () => void };

export function TreeView({ api, onStart }: Props) {
  const { tree } = api;
  return (
    <section className="canvas">
      {tree.people.length === 0 ? <EmptyTree onStart={onStart} /> : (
        <ReactFlowProvider>
          <TreeCanvas api={api} />
        </ReactFlowProvider>
      )}
      <div className="legend" aria-label="Обозначения">
        <span><i />Со слов</span>
        <span><i className="doc" />Документ</span>
        <span><i className="hyp" />Гипотеза</span>
      </div>
    </section>
  );
}

const nodeTypes = { person: PersonNode, union: UnionNode };

/** Below this zoom names are unreadable on a phone: a tap comes closer instead of opening a card. */
const READABLE = 0.45;
const PHONE_ZOOM = 0.8;

function TreeCanvas({ api }: { api: TreeApi }) {
  const { tree } = api;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const phone = usePhone();
  const layout = useMemo(() => layoutTree(tree, null), [tree]);
  const nodes = useMemo(
    () => layout.nodes.map(node => (node.id === selectedId ? { ...node, data: { ...node.data, selected: true } } : node)),
    [layout, selectedId],
  );
  const extent = useMemo<[[number, number], [number, number]]>(() => {
    const xs = layout.nodes.map(node => node.position.x);
    const ys = layout.nodes.map(node => node.position.y);
    return [[Math.min(...xs) - 1600, Math.min(...ys) - 1600], [Math.max(...xs) + CARD.width + 1600, Math.max(...ys) + CARD.height + 1600]];
  }, [layout]);
  const flow = useReactFlow();
  const selected = tree.people.find(p => p.id === selectedId) ?? null;
  const host = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setSelectedId(null), []);

  /** Puts the person in the middle of the free part of the canvas. On a phone an open card covers the lower part. */
  const centre = (id: string, options: { covered?: number; zoom?: number; duration?: number } = {}) => {
    const node = layout.nodes.find(item => item.id === id);
    if (!node) return;
    const zoom = options.zoom ?? Math.max(flow.getZoom(), PHONE_ZOOM);
    const shift = ((host.current?.clientHeight ?? 0) * (options.covered ?? 0)) / 2 / zoom;
    void flow.setCenter(node.position.x + CARD.width / 2, node.position.y + CARD.height / 2 + shift, { zoom, duration: options.duration ?? 400 });
  };
  const focus = (id: string) => {
    setSelectedId(id);
    centre(id, { covered: phone ? SHEET_HALF - 0.08 : 0 });
  };
  const showAll = () => void flow.fitView({ padding: 0.06, duration: 500 });
  const showStart = (duration = 400) => {
    const id = startPerson(tree);
    // Ancestors are above, so the person sits low on the screen.
    if (id) centre(id, { zoom: PHONE_ZOOM, covered: -0.3, duration });
  };
  /** From a distance a finger covers several cards: come closer to the nearest one. */
  const approach = (event: { clientX: number; clientY: number }) => {
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const reach = 60 / flow.getZoom();
    const nearest = layout.nodes.filter(node => node.type === 'person')
      .map(node => ({ id: node.id, distance: Math.hypot(node.position.x + CARD.width / 2 - at.x, node.position.y + CARD.height / 2 - at.y) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance < reach) centre(nearest.id);
  };
  const far = () => phone && flow.getZoom() < READABLE;
  const pointOf = (event: { nativeEvent: MouseEvent | TouchEvent }) => {
    const native = event.nativeEvent;
    return 'clientX' in native ? native : native.changedTouches[0];
  };

  // Refit when the tree grows or shrinks. Selecting a person must not move it.
  useEffect(() => {
    if (!flow.viewportInitialized) return;
    const frame = requestAnimationFrame(() => {
      if (phone && tree.people.length > 6) showStart(0);
      else void flow.fitView({ padding: 0.15, maxZoom: 1.1, duration: 400 });
    });
    return () => cancelAnimationFrame(frame);
  }, [tree.people.length, tree.relations.length, flow, phone]);

  // Refit when the canvas itself changes size (rotation, window resize). On a phone the browser bars resize it
  // while the person looks at the tree, so there the same point stays in the middle.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let size = { width: el.clientWidth, height: el.clientHeight };
    const observer = new ResizeObserver(() => {
      if (!phone) { void flow.fitView({ padding: 0.15, maxZoom: 1.1 }); return; }
      const next = { width: el.clientWidth, height: el.clientHeight };
      const { x, y, zoom } = flow.getViewport();
      void flow.setViewport({ x: x + (next.width - size.width) / 2, y: y + (next.height - size.height) / 2, zoom });
      size = next;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [flow, phone]);

  return (
    <>
      <div className="flow-host" ref={host}>
      <ReactFlow
        nodes={nodes}
        edges={layout.edges}
        nodeTypes={nodeTypes}
        onNodeClick={(event, node) => {
          if (far()) approach(pointOf(event));
          else if (node.type === 'person') { if (phone) focus(node.id); else setSelectedId(node.id); }
        }}
        onPaneClick={event => { if (far()) approach(event); else close(); }}
        nodeClickDistance={6}
        paneClickDistance={6}
        nodesDraggable={false}
        nodesConnectable={false}
        minZoom={phone ? 0.04 : 0.2}
        translateExtent={phone ? extent : undefined}
        maxZoom={1.8}
        colorMode="system"
      >
        <Background gap={22} size={1} color="var(--hairline-strong)" />
      </ReactFlow>
      </div>

      <PersonSearch people={tree.people} onSelect={focus} />
      <div className="tree-zoom">
        <button onClick={showAll} aria-label="Показать всё древо"><Maximize aria-hidden /></button>
        <button onClick={() => showStart()} aria-label="Вернуться к началу древа"><LocateFixed aria-hidden /></button>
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
          onDelete={api.readOnly ? undefined : () => { api.remove(selected.id); setSelectedId(null); }}
        />
      )}
      {api.error && <div className="tree-error" role="alert">{api.error}</div>}
    </>
  );
}

function PersonNode({ data }: NodeProps) {
  const { person, selected } = data as PersonNodeData;
  const life = lifespan(person);
  const place = person.birth?.place;
  return (
    <div className="person-card" data-provenance={person.provenance} data-selected={selected}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <strong>{person.name}</strong>
      <small>{[life, place].filter(Boolean).join(' · ') || (person.provenance === 'hypothesis' ? 'предположение' : 'годы неизвестны')}</small>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

function UnionNode() {
  return (
    <div className="union-dot">
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

function EmptyTree({ onStart }: { onStart: () => void }) {
  return (
    <div className="empty">
      <GhostTree />
      <h2>Древо соберётся само</h2>
      <p>Расскажите агенту о семье, и здесь появятся люди и связи. Найденное в документах будет отмечено сплошной линией, предположения — пунктиром.</p>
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
