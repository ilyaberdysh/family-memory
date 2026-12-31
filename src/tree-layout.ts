import type { Node } from '@xyflow/react';
import type { Person, Provenance, Tree } from '../shared/types';
import { plural } from './plural';

/** How the same family is drawn on a phone and on a wide screen. */
export type Shape = {
  card: { width: number; height: number };
  /** Height of the small cards of brothers and sisters. */
  compact: number;
  /** Generations whose parents stand side by side. Older ones stack in a column, so the tree grows in height. */
  split: number;
  /** Generations of ancestors shown before «ещё N предков». */
  depth: number;
};

export type PersonNodeData = { person: Person; selected: boolean; compact: boolean; root: boolean };
export type ChipNodeData = { label: string; toggle?: string; open: boolean };
export type Line = { d: string; provenance: Provenance };
export type LinesNodeData = { lines: Line[]; width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };

export type TreeLayout = {
  nodes: Node[];
  /** The part to open first: the family of the root person. */
  main: Rect;
  all: Rect;
  root?: Rect;
};

type Options = {
  /** Build the tree around this person. Null draws everybody. */
  rootId: string | null;
  shape: Shape;
  /** Folded groups the reader has opened. */
  open?: ReadonlySet<string>;
};

export const WIDE: Shape = { card: { width: 208, height: 58 }, compact: 50, split: 2, depth: 6 };
const INDENT = 12;
const TRUNK = 5;
const GAP = 8;
const CHIP = 32;
const ROW = 30;
const LANES = 12;

/** Two columns of cards with two indents must fit the screen at full size. A narrow card needs a third line for the name. */
export function phoneShape(screenWidth: number): Shape {
  const lane = (Math.max(320, screenWidth) - 20 - LANES) / 2;
  const width = Math.min(200, Math.floor(lane - 2 * INDENT));
  return { card: { width, height: width < 170 ? 66 : 54 }, compact: width < 170 ? 60 : 50, split: 1, depth: 3 };
}

type Kin = { id: string; provenance: Provenance };
type Family = {
  person: Map<string, Person>;
  parents: Map<string, Kin[]>;
  children: Map<string, Kin[]>;
  partners: Map<string, (Kin | { id: string; provenance?: undefined })[]>;
};

/** Several links at once are as strong as the weakest of them. */
function weakest(list: Provenance[]): Provenance {
  if (list.includes('hypothesis')) return 'hypothesis';
  return list.length > 0 && list.every(item => item === 'document') ? 'document' : 'told';
}

function indexFamily(tree: Tree): Family {
  const person = new Map(tree.people.map(item => [item.id, item]));
  const parents: Family['parents'] = new Map();
  const children: Family['children'] = new Map();
  const partners: Family['partners'] = new Map();
  const add = <T extends { id: string }>(map: Map<string, T[]>, key: string, value: T) => {
    const list = map.get(key) ?? [];
    if (!list.some(item => item.id === value.id)) map.set(key, [...list, value]);
  };
  const known = tree.relations.filter(r => person.has(r.fromId) && person.has(r.toId) && r.fromId !== r.toId);
  for (const r of known) {
    if (r.type === 'parent') {
      add(parents, r.toId, { id: r.fromId, provenance: r.provenance });
      add(children, r.fromId, { id: r.toId, provenance: r.provenance });
    } else {
      add(partners, r.fromId, { id: r.toId, provenance: r.provenance });
      add(partners, r.toId, { id: r.fromId, provenance: r.provenance });
    }
  }
  for (const list of parents.values()) for (const a of list) for (const b of list) if (a.id !== b.id) add(partners, a.id, { id: b.id });
  const rank = (id: string) => (person.get(id)?.sex === 'female' ? 1 : 0);
  const born = (id: string) => person.get(id)?.birth?.year ?? Infinity;
  for (const list of parents.values()) list.sort((a, b) => rank(a.id) - rank(b.id));
  for (const list of children.values()) list.sort((a, b) => (born(a.id) === born(b.id) ? 0 : born(a.id) - born(b.id)));
  return { person, parents, children, partners };
}

function reach(start: string, next: Map<string, Kin[]>): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) for (const { id } of next.get(queue.pop()!) ?? []) if (!seen.has(id)) { seen.add(id); queue.push(id); }
  seen.delete(start);
  return seen;
}

function siblingsOf(family: Family, id: string): Kin[] {
  const links = new Map<string, Provenance[]>();
  for (const parent of family.parents.get(id) ?? []) {
    for (const child of family.children.get(parent.id) ?? []) if (child.id !== id) links.set(child.id, [...(links.get(child.id) ?? []), child.provenance]);
  }
  return [...links].map(([sibling, list]) => ({ id: sibling, provenance: weakest(list) }));
}

function siblingWord(family: Family, siblings: Kin[]): [string, string, string] {
  const sexes = new Set(siblings.map(item => family.person.get(item.id)?.sex));
  if (sexes.size === 1 && sexes.has('male')) return ['брат', 'брата', 'братьев'];
  if (sexes.size === 1 && sexes.has('female')) return ['сестра', 'сестры', 'сестёр'];
  return ['брат или сестра', 'брата и сестры', 'братьев и сестёр'];
}

type Item = Rect & { key: string; type: 'person' | 'chip'; data: PersonNodeData | ChipNodeData };
/** A drawn piece of the tree. The card of its person has its top left corner at 0, 0. */
type Piece = { items: Item[]; lines: { provenance: Provenance; path: (x: number, y: number) => string }[]; box: { left: number; right: number; top: number; bottom: number } };

const empty = (): Piece => ({ items: [], lines: [], box: { left: 0, right: 0, top: 0, bottom: 0 } });

function put(piece: Piece, item: Item) {
  piece.items.push(item);
  const { box } = piece;
  box.left = Math.min(box.left, item.x);
  box.right = Math.max(box.right, item.x + item.width);
  box.top = Math.min(box.top, item.y);
  box.bottom = Math.max(box.bottom, item.y + item.height);
}

function join(piece: Piece, other: Piece, dx: number, dy: number) {
  for (const item of other.items) put(piece, { ...item, x: item.x + dx, y: item.y + dy });
  for (const line of other.lines) piece.lines.push({ ...line, path: (x, y) => line.path(x + dx, y + dy) });
}

/** From a trunk, up or down, then right to the edge of a card. */
const branch = (fromX: number, fromY: number, toX: number, toY: number) => (x: number, y: number) => {
  const turn = Math.min(6, toX - fromX, Math.abs(toY - fromY));
  return `M${fromX + x} ${fromY + y}V${toY + y - Math.sign(toY - fromY) * turn}Q${fromX + x} ${toY + y} ${fromX + x + turn} ${toY + y}H${toX + x}`;
};

/** From the bottom of a parent, across, then down to the top of the child. */
const elbow = (fromX: number, fromY: number, toX: number, toY: number) => (x: number, y: number) => {
  const middle = fromY + 11;
  const side = Math.sign(toX - fromX);
  if (Math.abs(toX - fromX) < 2) return `M${fromX + x} ${fromY + y}V${toY + y}`;
  const turn = Math.min(8, Math.abs(toX - fromX) / 2);
  return `M${fromX + x} ${fromY + y}V${middle + y - turn}Q${fromX + x} ${middle + y} ${fromX + x + side * turn} ${middle + y}H${toX + x - side * turn}Q${toX + x} ${middle + y} ${toX + x} ${middle + y + turn}V${toY + y}`;
};

class Drawing {
  readonly placed = new Set<string>();

  constructor(
    private readonly family: Family,
    private readonly shape: Shape,
    private readonly open: ReadonlySet<string>,
    private readonly everything: boolean,
    /** People other parts of the whole tree already show. */
    private readonly shown: ReadonlySet<string>,
  ) {}

  private card(id: string, x: number, y: number, extra: { compact?: boolean; root?: boolean; width?: number } = {}): Item {
    const { width, height } = this.shape.card;
    this.placed.add(id);
    return {
      key: id, type: 'person', x, y, width: extra.width ?? width, height: extra.compact ? this.shape.compact : height,
      data: { person: this.family.person.get(id)!, selected: false, compact: Boolean(extra.compact), root: Boolean(extra.root) },
    };
  }

  private chip(toggle: string, label: string, x: number, y: number, width: number, open: boolean): Item {
    return { key: toggle, type: 'chip', x, y, width, height: CHIP, data: { label, open, ...(this.everything ? {} : { toggle }) } };
  }

  /** Brothers and sisters: a button with their number, or a column of small cards under it. */
  private siblings(id: string): { piece: Piece; provenance: Provenance } | null {
    const siblings = siblingsOf(this.family, id);
    if (!siblings.length || (this.everything && siblings.every(item => this.shown.has(item.id) || this.placed.has(item.id)))) return null;
    const { width } = this.shape.card;
    const piece = empty();
    const open = this.everything || this.open.has('siblings:' + id);
    const word = siblingWord(this.family, siblings);
    const title = word[2] === 'братьев' ? 'Братья' : word[2] === 'сестёр' ? 'Сёстры' : 'Братья и сёстры';
    put(piece, this.chip('siblings:' + id, open ? `${title} · ${siblings.length}` : `ещё ${plural(siblings.length, word)}`, 0, 0, width, open));
    if (open) {
      siblings.forEach((sibling, index) => {
        const y = CHIP + GAP + index * (this.shape.compact + 6);
        put(piece, this.card(sibling.id, INDENT, y, { compact: true, width: width - INDENT }));
        piece.lines.push({ provenance: sibling.provenance, path: branch(TRUNK, CHIP, INDENT, y + this.shape.compact / 2) });
      });
    }
    return { piece, provenance: weakest(siblings.map(item => item.provenance)) };
  }

  private siblingsHeight(id: string): number {
    const count = siblingsOf(this.family, id).filter(item => !this.everything || !this.shown.has(item.id)).length;
    if (!count) return 0;
    return this.everything || this.open.has('siblings:' + id) ? CHIP + GAP + count * (this.shape.compact + 6) - 6 : CHIP;
  }

  private olderHidden(id: string, level: number): number {
    if (this.everything || level < this.shape.depth) return 0;
    return reach(id, this.family.parents).size;
  }

  private parentsOf(id: string): Kin[] {
    const parents = this.family.parents.get(id) ?? [];
    if (!this.everything) return parents;
    const missing = (other: string) => !this.shown.has(other);
    return [...reach(id, this.family.parents)].some(other => missing(other) || siblingsOf(this.family, other).some(item => missing(item.id))) ? parents : [];
  }

  /** A person with everybody older stacked above in one column, one step to the right for each generation. */
  private column(id: string, level: number, opened = false): Piece {
    const { width, height } = this.shape.card;
    const repeated = this.placed.has(id);
    const piece = empty();
    put(piece, this.card(id, 0, 0));
    if (repeated) return piece;
    let top = -GAP;
    const siblings = this.siblings(id);
    if (siblings) {
      const size = siblings.piece.box.bottom;
      join(piece, siblings.piece, INDENT, top - size);
      piece.lines.push({ provenance: siblings.provenance, path: branch(TRUNK, 0, INDENT, top - size + CHIP / 2) });
      top -= size + GAP;
    }
    const unfold = opened || this.open.has('older:' + id);
    const hidden = this.olderHidden(id, level);
    if (hidden && !unfold) {
      put(piece, this.chip('older:' + id, `ещё ${plural(hidden, ['предок', 'предка', 'предков'])}`, INDENT, top - CHIP, width - INDENT, false));
      piece.lines.push({ provenance: weakest(this.parentsOf(id).map(item => item.provenance)), path: branch(TRUNK, 0, INDENT, top - CHIP / 2) });
      return piece;
    }
    for (const parent of this.parentsOf(id)) {
      const older = this.column(parent.id, level + 1, unfold);
      const y = top - height;
      join(piece, older, INDENT, y);
      piece.lines.push({ provenance: parent.provenance, path: branch(TRUNK, 0, INDENT, y + height / 2) });
      top = y + older.box.top - GAP;
    }
    return piece;
  }

  /** A person with parents side by side above. `room` keeps a couple's own parents on one line. */
  private fork(id: string, level: number, root = false, room = 0): Piece {
    if (level >= this.shape.split) return this.column(id, level);
    const { width, height } = this.shape.card;
    const piece = empty();
    const repeated = this.placed.has(id);
    put(piece, this.card(id, 0, 0, { root }));
    if (repeated) return piece;
    const middle = width / 2;
    const siblings = this.siblings(id);
    const space = Math.max(room, siblings?.piece.box.bottom ?? 0);
    const top = -ROW - (space ? space + GAP : 0);
    if (siblings) {
      const y = -GAP - siblings.piece.box.bottom;
      join(piece, siblings.piece, middle + INDENT - TRUNK, y);
      piece.lines.push({ provenance: siblings.provenance, path: branch(middle, 0, middle + INDENT - TRUNK, y + CHIP / 2) });
    }
    const parents = this.parentsOf(id);
    const above = Math.max(0, ...parents.map(parent => this.siblingsHeight(parent.id)));
    const pieces = parents.map(parent => this.fork(parent.id, level + 1, false, above));
    const starts: number[] = [];
    pieces.reduce((x, item) => { starts.push(x - item.box.left); return x + item.box.right - item.box.left + LANES; }, 0);
    const centre = pieces.length > 1 ? (starts[0] + starts[starts.length - 1]) / 2 + middle : (starts[0] ?? 0) + middle;
    pieces.forEach((item, index) => {
      const x = starts[index] - centre + middle;
      const y = top - height;
      join(piece, item, x, y);
      piece.lines.push({ provenance: parents[index].provenance, path: elbow(x + middle, y + height, middle, 0) });
    });
    return piece;
  }

  /** Children under a person, one step to the right for each generation. */
  private younger(piece: Piece, id: string, x: number, y: number, level: number, from = y + this.shape.card.height + GAP, opened = false): number {
    const { width, height } = this.shape.card;
    const children = this.family.children.get(id) ?? [];
    let top = from;
    const unfold = opened || this.open.has('younger:' + id);
    if (level > 0 && children.length && !this.everything && !unfold) {
      const count = reach(id, this.family.children).size;
      put(piece, this.chip('younger:' + id, `ещё ${plural(count, ['потомок', 'потомка', 'потомков'])}`, x + INDENT, top, width - INDENT, false));
      piece.lines.push({ provenance: weakest(children.map(item => item.provenance)), path: branch(x + TRUNK, y + height, x + INDENT, top + CHIP / 2) });
      return top + CHIP + GAP;
    }
    for (const child of children) {
      const repeated = this.placed.has(child.id);
      put(piece, this.card(child.id, x + INDENT, top));
      piece.lines.push({ provenance: child.provenance, path: branch(x + TRUNK, y + height, x + INDENT, top + height / 2) });
      top = repeated ? top + height + GAP : this.younger(piece, child.id, x + INDENT, top, level + 1, undefined, unfold);
    }
    return top;
  }

  /** Ancestors above, the couple in the middle, children below. */
  around(id: string): Piece {
    const { width, height } = this.shape.card;
    const piece = this.fork(id, 0, true);
    const partners = this.family.partners.get(id) ?? [];
    partners.forEach((partner, index) => {
      const x = width + 28;
      const y = index * (height + GAP);
      put(piece, this.card(partner.id, x, y));
      if (!partner.provenance) return;
      const path = index === 0
        ? (dx: number, dy: number) => `M${width + dx} ${height / 2 + dy}H${x + dx}`
        : branch(width + 14, height / 2, x, y + height / 2);
      piece.lines.push({ provenance: partner.provenance, path });
    });
    this.younger(piece, id, 0, 0, 0, Math.max(1, partners.length) * (height + GAP));
    return piece;
  }
}

/** Groups of people connected by any relation: the family of the start person first, then the largest. */
function branches(tree: Tree, family: Family): Person[][] {
  const start = startPerson(tree);
  const seen = new Set<string>();
  const groups: Person[][] = [];
  for (const person of tree.people) {
    if (seen.has(person.id)) continue;
    const group = new Set([person.id]);
    const queue = [person.id];
    while (queue.length) {
      const id = queue.pop()!;
      for (const map of [family.parents, family.children, family.partners]) for (const next of map.get(id) ?? []) if (!group.has(next.id)) { group.add(next.id); queue.push(next.id); }
    }
    for (const id of group) seen.add(id);
    groups.push(tree.people.filter(item => group.has(item.id)));
  }
  const own = (group: Person[]) => (group.some(item => item.id === start) ? 1 : 0);
  return groups.sort((a, b) => own(b) - own(a) || b.length - a.length);
}

type Part = { piece: Piece; title?: string };

/** Everybody: the main family, then the families its members lead to, then branches with no known link. */
function wholeTree(tree: Tree, family: Family, shape: Shape): Part[] {
  const parts: Part[] = [];
  const shown = new Set<string>();
  const draw = (id: string, title?: string) => {
    const drawing = new Drawing(family, parts.length ? { ...shape, split: 1 } : shape, new Set(), true, shown);
    parts.push({ piece: drawing.around(id), title });
    for (const placed of drawing.placed) shown.add(placed);
  };
  const single: Person[] = [];
  branches(tree, family).forEach((group, index) => {
    if (group.length === 1 && index > 0) { single.push(group[0]); return; }
    const ids = new Set(group.map(item => item.id));
    draw(startPerson({ people: group, relations: tree.relations.filter(r => ids.has(r.fromId) && ids.has(r.toId)) })!, index ? 'Отдельная ветка' : undefined);
    for (;;) {
      const left = group.filter(item => !shown.has(item.id));
      if (!left.length) break;
      const leads = (id: string) => [family.children, family.partners, family.parents].some(map => map.get(id)?.some(next => !shown.has(next.id)));
      const from = group.find(item => shown.has(item.id) && leads(item.id)) ?? left[0];
      draw(from.id, 'Семья: ' + cardName(from).name);
      if (left.every(item => !shown.has(item.id))) draw(left[0].id, 'Семья: ' + cardName(left[0]).name);
    }
  });
  if (single.length) {
    const piece = empty();
    single.forEach((person, index) => put(piece, { key: person.id, type: 'person', x: 0, y: index * (shape.card.height + GAP), ...shape.card, data: { person, selected: false, compact: false, root: false } }));
    parts.push({ piece, title: 'Пока без связей' });
  }
  return parts;
}

/**
 * The tree grows in height, not in width. Near the root person parents stand side by side; older generations
 * stack in columns, each one step to the right, so every link has its own line. Brothers, sisters and distant
 * generations fold into buttons with a number.
 */
export function layoutTree(tree: Tree, options: Partial<Options> | null): TreeLayout {
  const shape = options?.shape ?? WIDE;
  const rootId = options?.rootId ?? null;
  const family = indexFamily(tree);
  const zero = { x: 0, y: 0, width: 0, height: 0 };
  if (!tree.people.length) return { nodes: [], main: zero, all: zero };
  const parts: Part[] = rootId && family.person.has(rootId)
    ? [{ piece: new Drawing(family, shape, options?.open ?? new Set(), false, new Set()).around(rootId) }]
    : wholeTree(tree, family, shape);

  const nodes: Node[] = [];
  const lines: { provenance: Provenance; path: (x: number, y: number) => string; x: number; y: number }[] = [];
  const used = new Map<string, number>();
  const unique = (key: string) => {
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    return count ? `${key}~${count}` : key;
  };
  const rects: Rect[] = [];
  let x = 0;
  let y = 0;
  parts.forEach(({ piece, title }, index) => {
    const { box } = piece;
    if (index) {
      const before = rects[index - 1];
      if (shape.split === 1) {
        x = rects[0].x + (rects[0].width - (box.right - box.left)) / 2 - box.left;
        y = before.y + before.height + 96 - box.top;
      } else {
        x = before.x + before.width + 72 - box.left;
        y = rects[0].y + rects[0].height - box.bottom;
      }
    }
    rects.push({ x: x + box.left, y: y + box.top, width: box.right - box.left, height: box.bottom - box.top });
    for (const item of piece.items) {
      nodes.push({ id: unique(item.key), type: item.type, position: { x: x + item.x, y: y + item.y }, width: item.width, height: item.height, data: item.data, zIndex: 1 });
    }
    if (title) nodes.push({ id: 'title:' + index, type: 'title', position: { x: x + box.left, y: y + box.top - 34 }, width: Math.max(shape.card.width, box.right - box.left), height: 24, data: { title } });
    for (const line of piece.lines) lines.push({ ...line, x, y });
  });

  const left = Math.min(...rects.map(rect => rect.x));
  const top = Math.min(...rects.map((rect, index) => rect.y - (parts[index].title ? 34 : 0)));
  const all = { x: left, y: top, width: Math.max(...rects.map(rect => rect.x + rect.width)) - left, height: Math.max(...rects.map(rect => rect.y + rect.height)) - top };
  if (lines.length) {
    const data: LinesNodeData = { width: all.width, height: all.height, lines: lines.map(line => ({ provenance: line.provenance, d: line.path(line.x - left, line.y - top) })) };
    nodes.unshift({ id: 'lines', type: 'lines', position: { x: left, y: top }, width: all.width, height: all.height, data, selectable: false, focusable: false, zIndex: 0 });
  }
  return { nodes, main: rects[0], all, root: { x: 0, y: 0, ...shape.card } };
}

/** What a card says: the name without the remark in brackets at its end, and the remark only when there are no years. */
export function cardName(person: Person): { name: string; detail: string } {
  const match = /^(.+?)\s*\(([^()]*)\)\s*$/.exec(person.name);
  return { name: match?.[1] ?? person.name, detail: lifespan(person) || (match?.[2] ?? '') };
}

/** Where the tree opens: the person with the most known ancestors, usually the one whose family it is. */
export function startPerson(tree: Tree): string | undefined {
  const parents = new Map<string, string[]>();
  for (const relation of tree.relations) if (relation.type === 'parent') parents.set(relation.toId, [...(parents.get(relation.toId) ?? []), relation.fromId]);
  let best: { id: string; count: number } | undefined;
  for (const person of tree.people) {
    const seen = new Set<string>([person.id]);
    const queue = [person.id];
    while (queue.length) for (const parent of parents.get(queue.pop()!) ?? []) if (!seen.has(parent)) { seen.add(parent); queue.push(parent); }
    if (!best || seen.size > best.count) best = { id: person.id, count: seen.size };
  }
  return best?.id;
}

export function lifespan(person: Person): string {
  const year = (e?: Person['birth']) => (e?.year ? `${e.approximate ? '≈' : ''}${e.year}` : '');
  const birth = year(person.birth);
  const death = year(person.death);
  if (!birth && !death) return '';
  return death ? `${birth || '?'} – ${death}` : `р. ${birth}`;
}
