import type { Node } from '@xyflow/react';
import type { Person, Provenance, Tree } from '../shared/types';
import { plural } from './plural';

/** How the same family is drawn on a phone and on a wide screen. */
export type Shape = {
  card: { width: number; height: number };
  /** Height of the small cards of brothers and sisters. */
  compact: number;
  /** Generations whose ancestors spread to both sides. Older couples stand one above another, so the tree grows in height. */
  split: number;
  /** Generations of ancestors shown before «ещё N предков». */
  depth: number;
  /** Brothers and sisters of the root person shown in the same row. The rest wait behind a button. */
  beside: number;
};

export type PersonNodeData = { person: Person; selected: boolean; compact: boolean; root: boolean; /** Who this is to the root person. */ kin?: string; faded?: boolean; /** Only the given name, large: the tree is small while a long way is on the screen. */ brief?: boolean };
export type ChipNodeData = { label: string; toggle?: string; open: boolean };
/** `direct` runs from a parent to a child, `side` to brothers, sisters and buttons, `tie` joins a couple. */
export type LineKind = 'direct' | 'side' | 'tie';
export type Line = { d: string; provenance: Provenance; kind: LineKind; ends: [string, string] };
export type Side = Rect & { title: string };
export type LinesNodeData = { lines: Line[]; sides: Side[]; width: number; height: number; /** From the chosen person to the root. */ path?: string[] };
export type Rect = { x: number; y: number; width: number; height: number };

export type TreeLayout = {
  nodes: Node[];
  /** The part to open first: the family of the root person. */
  main: Rect;
  all: Rect;
  root?: Rect;
  rootId?: string;
};

type Options = {
  /** Build the tree around this person. Null draws everybody. */
  rootId: string | null;
  shape: Shape;
  /** Folded groups the reader has opened. */
  open?: ReadonlySet<string>;
};

export const WIDE: Shape = { card: { width: 200, height: 78 }, compact: 62, split: 2, depth: 6, beside: 3 };
const INDENT = 12;
const TRUNK = 5;
const GAP = 8;
const CHIP = 28;
/** Between the cards of a couple. */
const TIE = 14;
/** Room for the line of the left one of a couple beside the ancestors of the right one. */
const GUTTER = 14;
/** From a couple down to whatever stands above their child. */
const JOIN = 24;
/** The line of a couple splits here between several children. */
const FORK = 22;
const SIDE = 30;
const ANCHOR = 16;
const LANES = 20;

/** Couples stand side by side, so two cards and two gutters must fit the screen at full size. A narrow card needs a third line for the name. */
export function phoneShape(screenWidth: number): Shape {
  const width = Math.min(200, Math.floor((Math.max(320, screenWidth) - 28 - TIE - 2 * GUTTER) / 2));
  return { card: { width, height: width < 170 ? 88 : 74 }, compact: 64, split: 0, depth: 3, beside: 1 };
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
type Point = [number, number];
/** A drawn piece of the tree. The card of its person has its top left corner at 0, 0. */
type Piece = {
  items: Item[];
  lines: { provenance: Provenance; kind: LineKind; ends: [string, string]; points: Point[] }[];
  sides: Side[];
  box: { left: number; right: number; top: number; bottom: number };
};

const empty = (): Piece => ({ items: [], lines: [], sides: [], box: { left: 0, right: 0, top: 0, bottom: 0 } });

function stretch({ box }: Piece, rect: Rect) {
  box.left = Math.min(box.left, rect.x);
  box.right = Math.max(box.right, rect.x + rect.width);
  box.top = Math.min(box.top, rect.y);
  box.bottom = Math.max(box.bottom, rect.y + rect.height);
}

function put(piece: Piece, item: Item) {
  piece.items.push(item);
  stretch(piece, item);
}

function join(piece: Piece, other: Piece, dx: number, dy: number) {
  for (const item of other.items) put(piece, { ...item, x: item.x + dx, y: item.y + dy });
  for (const side of other.sides) { const moved = { ...side, x: side.x + dx, y: side.y + dy }; piece.sides.push(moved); stretch(piece, moved); }
  for (const line of other.lines) piece.lines.push({ ...line, points: line.points.map(([x, y]) => [x + dx, y + dy]) });
}

/** Straight runs with rounded corners. */
function trace(points: Point[], dx: number, dy: number): string {
  const line = points.map(([x, y]): Point => [x + dx, y + dy]).filter(([x, y], index, all) => !index || Math.hypot(x - all[index - 1][0], y - all[index - 1][1]) > 0.5);
  const toward = ([x, y]: Point, [tx, ty]: Point, limit: number): Point => {
    const length = Math.hypot(tx - x, ty - y);
    const step = Math.min(limit, length / 2) / length;
    return [x + (tx - x) * step, y + (ty - y) * step];
  };
  return line.map((point, index) => {
    if (!index) return `M${point.join(' ')}`;
    if (index === line.length - 1) return `L${point.join(' ')}`;
    return `L${toward(point, line[index - 1], 8).join(' ')}Q${point.join(' ')} ${toward(point, line[index + 1], 8).join(' ')}`;
  }).join('');
}

/** A brother, sister or their button in the row of the root person: where the line from the parents comes down. */
type Beside = { key: string; x: number; top: number; kind: LineKind; from: Map<string, Provenance> };

class Drawing {
  readonly placed = new Set<string>();
  private rootId = '';
  private beside: Beside[] = [];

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
  private siblings(id: string, width: number, rest?: Kin[]): { piece: Piece; provenance: Provenance } | null {
    const siblings = rest ?? siblingsOf(this.family, id);
    if (!siblings.length || (this.everything && siblings.every(item => this.shown.has(item.id) || this.placed.has(item.id)))) return null;
    const piece = empty();
    const open = this.everything || this.open.has('siblings:' + id);
    const word = siblingWord(this.family, siblings);
    const title = word[2] === 'братьев' ? 'Братья' : word[2] === 'сестёр' ? 'Сёстры' : 'Братья и сёстры';
    put(piece, this.chip('siblings:' + id, open && !rest ? `${title} · ${siblings.length}` : `ещё ${plural(siblings.length, word)}`, 0, 0, width, open));
    if (open) {
      siblings.forEach((sibling, index) => {
        const y = CHIP + GAP + index * (this.shape.compact + 6);
        put(piece, this.card(sibling.id, INDENT, y, { compact: true, width: width - INDENT }));
        piece.lines.push({ provenance: sibling.provenance, kind: 'side', ends: [sibling.id, 'siblings:' + id], points: [[TRUNK, CHIP], [TRUNK, y + this.shape.compact / 2], [INDENT, y + this.shape.compact / 2]] });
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
    if (id === this.rootId && this.beside.length) return parents;
    return [...reach(id, this.family.parents)].some(other => missing(other) || siblingsOf(this.family, other).some(item => missing(item.id))) ? parents : [];
  }

  /** Buttons between a card and its parents: brothers and sisters, then older generations. Returns where the free space starts. */
  private folded(piece: Piece, id: string, anchor: number, cardTop: number, level: number, unfold: boolean): { top: number; climb: boolean } {
    const x = anchor + INDENT - 2;
    const width = this.shape.card.width - ANCHOR - INDENT + 2;
    let top = cardTop;
    const siblings = this.siblings(id, width);
    if (siblings) {
      top -= GAP + siblings.piece.box.bottom;
      join(piece, siblings.piece, x, top);
      piece.lines.push({ provenance: siblings.provenance, kind: 'side', ends: ['siblings:' + id, id], points: [[anchor, cardTop], [anchor, top + CHIP / 2], [x, top + CHIP / 2]] });
    }
    const parents = this.parentsOf(id);
    const hidden = this.olderHidden(id, level);
    if (hidden && !unfold) {
      top -= GAP + CHIP;
      put(piece, this.chip('older:' + id, `ещё ${plural(hidden, ['предок', 'предка', 'предков'])}`, x, top, width, false));
      piece.lines.push({ provenance: weakest(parents.map(item => item.provenance)), kind: 'side', ends: ['older:' + id, id], points: [[anchor, cardTop], [anchor, top + CHIP / 2], [x, top + CHIP / 2]] });
      return { top, climb: false };
    }
    return { top, climb: parents.length > 0 };
  }

  /** From a parent of the root person to each of their children in the row, every line with its own status. */
  private descend(piece: Piece, parentId: string, from: Point, bar: number, middle: number) {
    const fork = bar + FORK;
    for (const { key, x, top, kind, from: links } of this.beside) {
      const provenance = links.get(parentId);
      if (provenance) piece.lines.push({ provenance, kind, ends: kind === 'side' ? [key, parentId] : [parentId, key], points: [from, [from[0], bar], [middle, bar], [middle, fork], [x, fork], [x, top]] });
    }
  }

  private tie(piece: Piece, a: string, b: string, points: Point[]) {
    const provenance = this.family.partners.get(a)?.find(item => item.id === b)?.provenance;
    if (provenance) piece.lines.push({ provenance, kind: 'tie', ends: [a, b], points });
  }

  /** The background of everybody on the father's or the mother's side. */
  private side(piece: Piece, parentId: string, first: number, bottom: number) {
    const sex = this.family.person.get(parentId)?.sex;
    const items = piece.items.slice(first);
    if (!sex || !items.length) return;
    const left = Math.min(...items.map(item => item.x)) - 5;
    const top = Math.min(...items.map(item => item.y)) - 10;
    const side = { x: left, y: top, width: Math.max(...items.map(item => item.x + item.width)) + 5 - left, height: bottom - top, title: sex === 'male' ? 'Папина линия' : 'Мамина линия' };
    piece.sides.push(side);
    stretch(piece, side);
  }

  /**
   * The parents of a child as a couple in one row, their own parents in rows above. The ancestors of the right one
   * come first; the line of the left one passes them in a gutter, so no two lines cross.
   */
  private couple(piece: Piece, childId: string, child: { anchor: number; top: number }, left: number, floor: number, level: number, unfold = false, way?: { gutter: number; turn: number }): number {
    const { width, height } = this.shape.card;
    const parents = this.parentsOf(childId);
    if (!parents.length) return floor;
    const family = childId === this.rootId && this.beside.length > 0;
    const row = floor - JOIN - (family ? FORK : 0) - height;
    const fresh = parents.map(parent => !this.placed.has(parent.id));
    const at = (index: number) => left + index * (width + TIE);
    parents.forEach((parent, index) => {
      put(piece, this.card(parent.id, at(index), row));
      const bar = row + height + 11;
      const start: Point[] = [[at(index) + width / 2, row + height], [at(index) + width / 2, bar]];
      const end: Point[] = way
        ? [[way.gutter, bar], [way.gutter, way.turn], [child.anchor, way.turn], [child.anchor, child.top]]
        : [[child.anchor, bar], [child.anchor, child.top]];
      if (family) this.descend(piece, parent.id, start[0], bar, left + (parents.length * (width + TIE) - TIE) / 2);
      else piece.lines.push({ provenance: parent.provenance, kind: 'direct', ends: [parent.id, childId], points: [...start, ...end] });
      if (index) this.tie(piece, parents[index - 1].id, parent.id, [[at(index) - TIE, row + height / 2], [at(index), row + height / 2]]);
    });
    const above = parents.map((parent, index) => {
      if (!fresh[index]) return { id: parent.id, anchor: 0, top: row, climb: false, unfold };
      const opened = unfold || this.open.has('older:' + parent.id);
      const anchor = at(index) + ANCHOR;
      return { id: parent.id, anchor, unfold: opened, ...this.folded(piece, parent.id, anchor, row, level + 1, opened) };
    });
    const zone = Math.min(row, ...above.map(item => item.top));
    const climbers = above.filter(item => item.climb);
    const label = level === 0 ? SIDE : 0;
    let top = zone;
    for (let index = climbers.length - 1; index >= 0; index--) {
      const { id, anchor, unfold: opened } = climbers[index];
      const last = index === climbers.length - 1;
      const from = top - (last && climbers.length > 1 ? 14 : last ? 0 : GAP) - label;
      const first = piece.items.length;
      top = this.couple(piece, id, { anchor, top: row }, left + index * GUTTER, from, level + 1, opened, last ? undefined : { gutter: left + index * GUTTER + 3, turn: zone - 7 });
      if (label) { this.side(piece, id, first, from + label - 5); top -= 10; }
    }
    return top;
  }

  /** The nearest generations of a wide screen: each parent has their own ancestors right above. */
  private spread(piece: Piece, childId: string, floor: number, level: number) {
    const { width, height } = this.shape.card;
    const middle = width / 2;
    const parents = this.parentsOf(childId);
    const room = Math.max(0, ...parents.map(parent => this.siblingsHeight(parent.id)));
    const label = level === 0 ? SIDE : 0;
    const pieces = parents.map(parent => {
      const part = empty();
      const fresh = !this.placed.has(parent.id);
      put(part, this.card(parent.id, 0, 0));
      if (!fresh) return part;
      const opened = this.open.has('older:' + parent.id);
      const { top, climb } = this.folded(part, parent.id, middle, 0, level + 1, opened);
      if (!climb) return part;
      const first = part.items.length;
      const from = Math.min(top, room ? -room - GAP : 0) - label;
      this.above(part, parent.id, from, level + 1, opened);
      if (label) this.side(part, parent.id, first, from + label - 5);
      return part;
    });
    const starts: number[] = [];
    pieces.reduce((x, item) => { starts.push(x - item.box.left); return x + item.box.right - item.box.left + LANES; }, 0);
    const centre = pieces.length ? (starts[0] + starts[starts.length - 1]) / 2 : 0;
    const family = childId === this.rootId && this.beside.length > 0;
    const row = floor - JOIN - (family ? FORK : 0) - height;
    pieces.forEach((item, index) => {
      const x = starts[index] - centre;
      join(piece, item, x, row);
      const bar = row + height + 11;
      if (family) this.descend(piece, parents[index].id, [x + middle, row + height], bar, middle);
      else piece.lines.push({ provenance: parents[index].provenance, kind: 'direct', ends: [parents[index].id, childId], points: [[x + middle, row + height], [x + middle, bar], [middle, bar], [middle, 0]] });
      if (index) this.tie(piece, parents[index - 1].id, parents[index].id, [[starts[index - 1] - centre + width, row + height / 2], [x, row + height / 2]]);
    });
  }

  private above(piece: Piece, id: string, floor: number, level: number, unfold = false) {
    const { width } = this.shape.card;
    if (level < this.shape.split) this.spread(piece, id, floor, level);
    else this.couple(piece, id, { anchor: width / 2, top: 0 }, this.parentsOf(id).length > 1 ? -(width + TIE) / 2 : 0, floor, level, unfold);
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
      piece.lines.push({ provenance: weakest(children.map(item => item.provenance)), kind: 'side', ends: ['younger:' + id, id], points: [[x + TRUNK, y + height], [x + TRUNK, top + CHIP / 2], [x + INDENT, top + CHIP / 2]] });
      return top + CHIP + GAP;
    }
    for (const child of children) {
      const repeated = this.placed.has(child.id);
      put(piece, this.card(child.id, x + INDENT, top));
      piece.lines.push({ provenance: child.provenance, kind: 'direct', ends: [id, child.id], points: [[x + TRUNK, y + height], [x + TRUNK, top + height / 2], [x + INDENT, top + height / 2]] });
      top = repeated ? top + height + GAP : this.younger(piece, child.id, x + INDENT, top, level + 1, undefined, unfold);
    }
    return top;
  }

  /**
   * The brothers and sisters of the root person in the same row, the rest under a button next to them. On a wide
   * screen they stand on the left when a husband or wife takes the right. Returns how far down the right side goes.
   */
  private row(piece: Piece, id: string, married: boolean): number {
    const { width, height } = this.shape.card;
    const siblings = siblingsOf(this.family, id).filter(item => !this.everything || !this.shown.has(item.id));
    if (!siblings.length) return 0;
    const phone = this.shape.split === 0;
    const side = married && !phone ? -1 : 1;
    const at = (index: number) => side * (index + 1) * (width + TIE);
    const linksOf = (list: Kin[]) => new Map((this.family.parents.get(id) ?? []).flatMap((parent): [string, Provenance][] => {
      const links = list.flatMap(item => (this.family.parents.get(item.id) ?? []).filter(link => link.id === parent.id).map(link => link.provenance));
      return links.length ? [[parent.id, weakest(links)]] : [];
    }));
    this.beside.push({ key: id, x: width / 2, top: 0, kind: 'direct', from: new Map((this.family.parents.get(id) ?? []).map(parent => [parent.id, parent.provenance])) });
    const near = siblings.slice(0, this.shape.beside);
    near.forEach((sibling, index) => {
      put(piece, this.card(sibling.id, at(index), 0));
      this.beside.push({ key: sibling.id, x: at(index) + width / 2, top: 0, kind: 'direct', from: linksOf([sibling]) });
    });
    const rest = siblings.slice(near.length);
    const button = rest.length ? this.siblings(id, width, rest) : null;
    if (!button) return height;
    // A phone has one place beside the root person, so the button goes right under that card.
    const x = phone ? at(0) : at(near.length);
    const y = phone ? height + GAP : (height - CHIP) / 2;
    join(piece, button.piece, x, y);
    if (phone) piece.lines.push({ provenance: button.provenance, kind: 'side', ends: ['siblings:' + id, near[0].id], points: [[x + TRUNK, height], [x + TRUNK, y]] });
    else this.beside.push({ key: 'siblings:' + id, x: x + width / 2, top: y, kind: 'side', from: linksOf(rest) });
    return y + button.piece.box.bottom;
  }

  /** Ancestors above, the root person with brothers and sisters in the middle, children below. */
  around(id: string): Piece {
    const { width, height } = this.shape.card;
    const piece = empty();
    this.rootId = id;
    put(piece, this.card(id, 0, 0, { root: true }));
    const partners = this.family.partners.get(id) ?? [];
    const phone = this.shape.split === 0;
    const low = this.row(piece, id, partners.length > 0);
    // On a phone the right half belongs to a brother, sister or partner, so the ancestors start at the left edge.
    const aside = phone && (low > 0 || partners.length > 0);
    if (this.parentsOf(id).length) {
      if (aside) this.couple(piece, id, { anchor: ANCHOR, top: 0 }, 0, 0, 0);
      else this.above(piece, id, 0, 0);
    }
    const first = phone && low ? low + GAP : 0;
    partners.forEach((partner, index) => {
      const x = width + TIE;
      const y = first + index * (height + GAP);
      put(piece, this.card(partner.id, x, y));
      const drop = width - 14;
      this.tie(piece, id, partner.id, y ? [[drop, height], [drop, y + height / 2], [x, y + height / 2]] : [[width, height / 2], [x, height / 2]]);
    });
    this.younger(piece, id, 0, 0, 0, Math.max(height, partners.length ? 0 : low, first + partners.length * (height + GAP) - GAP) + GAP);
    return piece;
  }
}

/** Who everybody is to the root person, from parent links and the root's own marriages. Anything else stays without a word. */
export function kinship(tree: Tree, rootId: string): Map<string, string> {
  const family = indexFamily(tree);
  const words = new Map<string, string>([[rootId, '']]);
  const say = (id: string, male: string, female: string) => {
    const sex = family.person.get(id)?.sex;
    if (sex && !words.has(id)) words.set(id, sex === 'male' ? male : female);
  };
  const levels = (next: Map<string, Kin[]>) => {
    const seen = new Set([rootId]);
    const found: string[][] = [];
    for (let level = [rootId]; level.length;) {
      level = [...new Set(level.flatMap(id => (next.get(id) ?? []).map(item => item.id)))].filter(id => !seen.has(id));
      for (const id of level) seen.add(id);
      if (level.length) found.push(level);
    }
    return found;
  };
  const older = levels(family.parents);
  older.forEach((level, index) => {
    const great = 'пра'.repeat(Math.max(0, index - 1));
    for (const id of level) if (index === 0) say(id, 'папа', 'мама'); else say(id, great + 'дедушка', great + 'бабушка');
  });
  levels(family.children).forEach((level, index) => {
    const great = 'пра'.repeat(Math.max(0, index - 1));
    for (const id of level) if (index === 0) say(id, 'сын', 'дочь'); else say(id, great + 'внук', great + 'внучка');
  });
  for (const { id } of siblingsOf(family, rootId)) say(id, 'брат', 'сестра');
  older.forEach((level, index) => {
    const great = 'пра'.repeat(Math.max(0, index - 1));
    for (const parent of level) for (const { id } of siblingsOf(family, parent)) if (index === 0) say(id, 'дядя', 'тётя'); else say(id, `двоюродный ${great}дедушка`, `двоюродная ${great}бабушка`);
  });
  for (const partner of family.partners.get(rootId) ?? []) if (partner.provenance) say(partner.id, 'муж', 'жена');
  words.delete(rootId);
  return words;
}

/** The drawn links that lead from one person to another, or null. Marriages count only when parent links do not lead there. */
export function lineage(lines: Line[], from: string, to: string): string[] | null {
  for (const usable of [lines.filter(line => line.kind !== 'tie'), lines]) {
    const next = new Map<string, string[]>();
    for (const { ends: [a, b] } of usable) for (const [one, other] of [[a, b], [b, a]]) next.set(one, [...(next.get(one) ?? []), other]);
    const back = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) for (const other of next.get(id) ?? []) if (!back.has(other)) { back.set(other, id); queue.push(other); }
    if (!back.has(to)) continue;
    const path: string[] = [];
    for (let id: string | null = to; id !== null; id = back.get(id)!) path.unshift(id);
    return path;
  }
  return null;
}

/** The buttons to open so that this person appears in the same tree, or null when no button leads there. */
export function opening(tree: Tree, options: Options, id: string): Set<string> | null {
  const has = (layout: TreeLayout) => layout.nodes.some(node => node.type === 'person' && (node.data as PersonNodeData).person.id === id);
  const next = (open: ReadonlySet<string>) => layoutTree(tree, { ...options, open }).nodes
    .flatMap(node => (node.type === 'chip' && !(node.data as ChipNodeData).open ? [(node.data as ChipNodeData).toggle!] : []))
    .map(key => new Set([...open, key]));
  const once = next(options.open ?? new Set());
  const found = (sets: Set<string>[]) => sets.find(open => has(layoutTree(tree, { ...options, open })));
  return found(once) ?? found(once.flatMap(next)) ?? null;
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
    const drawing = new Drawing(family, parts.length ? { ...shape, split: 0 } : shape, new Set(), true, shown);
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
 * The tree grows in height, not in width. A couple always stands side by side with one line down to their child;
 * couples of older generations stand one above another. Brothers, sisters and distant generations fold into
 * buttons with a number.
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
  const lines: (Piece['lines'][number] & { x: number; y: number })[] = [];
  const sides: Side[] = [];
  const centre = rootId && family.person.has(rootId) ? rootId : startPerson(tree)!;
  const words = kinship(tree, centre);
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
      if (shape.split === 0) {
        x = rects[0].x + (rects[0].width - (box.right - box.left)) / 2 - box.left;
        y = before.y + before.height + 96 - box.top;
      } else {
        x = before.x + before.width + 72 - box.left;
        y = rects[0].y + rects[0].height - box.bottom;
      }
    }
    rects.push({ x: x + box.left, y: y + box.top, width: box.right - box.left, height: box.bottom - box.top });
    for (const item of piece.items) {
      nodes.push({ id: unique(item.key), type: item.type, position: { x: x + item.x, y: y + item.y }, width: item.width, height: item.height, data: item.type === 'person' ? { ...item.data, kin: words.get(item.key) } : item.data, zIndex: 1 });
    }
    if (title) nodes.push({ id: 'title:' + index, type: 'title', position: { x: x + box.left, y: y + box.top - 34 }, width: Math.max(shape.card.width, box.right - box.left), height: 24, data: { title } });
    for (const line of piece.lines) lines.push({ ...line, x, y });
    // In the whole tree only the first part is built around the centre, so only there the sides are his.
    if (!index) for (const side of piece.sides) sides.push({ ...side, x: x + side.x, y: y + side.y });
  });

  const left = Math.min(...rects.map(rect => rect.x));
  const top = Math.min(...rects.map((rect, index) => rect.y - (parts[index].title ? 34 : 0)));
  const all = { x: left, y: top, width: Math.max(...rects.map(rect => rect.x + rect.width)) - left, height: Math.max(...rects.map(rect => rect.y + rect.height)) - top };
  if (lines.length) {
    const data: LinesNodeData = { width: all.width, height: all.height, lines: lines.map(({ provenance, kind, ends, points, x: dx, y: dy }) => ({ provenance, kind, ends, d: trace(points, dx - left, dy - top) })), sides: sides.map(side => ({ ...side, x: side.x - left, y: side.y - top })) };
    nodes.unshift({ id: 'lines', type: 'lines', position: { x: left, y: top }, width: all.width, height: all.height, data, selectable: false, focusable: false, zIndex: 0 });
  }
  return { nodes, main: rects[0], all, root: { x: 0, y: 0, ...shape.card }, rootId: centre };
}

/** What a card says: the name without the remark in brackets at its end, and the remark only when there are no years. */
export function cardName(person: Person): { name: string; detail: string } {
  const match = /^(.+?)\s*\(([^()]*)\)\s*$/.exec(person.name);
  return { name: match?.[1] ?? person.name, detail: lifespan(person) || (match?.[2] ?? '') };
}

/** The given name alone when a patronymic shows which word it is, otherwise the name as written. */
export function shortName(person: Person): string {
  const name = cardName(person).name.replace(/\s*\([^()]*\)/g, '').split(',')[0].trim();
  const words = name.split(/\s+/);
  const patronymic = words.findIndex(word => /(вич|вна|ична|ьич)$/i.test(word));
  return patronymic > 0 ? words[patronymic - 1] : name;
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
