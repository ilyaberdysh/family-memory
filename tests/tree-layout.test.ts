import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Person, Provenance, Relation, Tree } from '../shared/types.js';
import { WIDE, cardName, kinship, layoutTree, lineage, opening, phoneShape, shortName, type ChipNodeData, type LinesNodeData, type PersonNodeData, type TreeLayout } from '../src/tree-layout.js';

const person = (id: string, extra: Partial<Person> = {}): Person => ({ id, name: `Тест ${id}`, provenance: 'told', createdAt: '2030-01-01T00:00:00Z', ...extra });
const link = (type: Relation['type'], fromId: string, toId: string, provenance: Provenance = 'told'): Relation => ({ id: `${type}-${fromId}-${toId}`, type, fromId, toId, provenance });

const people = (layout: TreeLayout) => layout.nodes.filter(node => node.type === 'person').map(node => (node.data as PersonNodeData).person.id);
const chips = (layout: TreeLayout) => layout.nodes.filter(node => node.type === 'chip').map(node => node.data as ChipNodeData);
const lines = (layout: TreeLayout) => layout.nodes.flatMap(node => (node.type === 'lines' ? (node.data as LinesNodeData).lines : []));

function overlaps(layout: TreeLayout): string[] {
  const boxes = layout.nodes.filter(node => node.type !== 'lines');
  return boxes.flatMap((a, index) => boxes.slice(index + 1).filter(b =>
    a.position.x < b.position.x + b.width! && b.position.x < a.position.x + a.width! &&
    a.position.y < b.position.y + b.height! && b.position.y < a.position.y + a.height!).map(b => `${a.id} / ${b.id}`));
}

/** Root with two parents, four grandparents and older generations; the oldest father has seven children. */
const family: Tree = {
  people: ['me', 'brother', 'dad', 'mum', 'dd', 'dm', 'md', 'mm', 'ddd', 'ddm', 'old', 's1', 's2', 's3', 's4', 's5', 's6', 'far'].map(id => person(id, { sex: ['mum', 'dm', 'mm', 'ddm'].includes(id) ? 'female' : 'male' })),
  relations: [
    link('parent', 'dad', 'me'), link('parent', 'mum', 'me'), link('parent', 'dad', 'brother', 'hypothesis'), link('parent', 'mum', 'brother'),
    link('parent', 'dd', 'dad'), link('parent', 'dm', 'dad'), link('parent', 'md', 'mum'), link('parent', 'mm', 'mum'),
    link('parent', 'ddd', 'dd'), link('parent', 'ddm', 'dd'), link('parent', 'old', 'ddm'),
    ...['s1', 's2', 's3', 's4', 's5', 's6'].map(id => link('parent', 'old', id)),
  ],
};

test('the default phone tree fits the width of the screen at full size', () => {
  for (const width of [375, 390, 402, 430]) {
    const layout = layoutTree(family, { rootId: 'me', shape: phoneShape(width) });
    assert.ok(layout.main.width <= width, `${layout.main.width} on ${width}`);
    assert.ok(layout.main.height > layout.main.width, 'it grows in height');
    assert.deepEqual(overlaps(layout), []);
  }
});

test('parents stand side by side above their child, and both sides are named', () => {
  for (const shape of [phoneShape(375), phoneShape(430), WIDE]) {
    const layout = layoutTree(family, { rootId: 'me', shape });
    const at = (id: string) => layout.nodes.find(node => node.id === id)!.position;
    for (const [child, father, mother] of [['me', 'dad', 'mum'], ['dad', 'dd', 'dm'], ['mum', 'md', 'mm'], ['dd', 'ddd', 'ddm']]) {
      assert.equal(at(father).y, at(mother).y, 'one row');
      assert.ok(at(father).x < at(mother).x && at(father).y < at(child).y);
    }
    const data = layout.nodes.find(node => node.type === 'lines')!.data as LinesNodeData;
    assert.deepEqual(data.sides.map(side => side.title).sort(), ['Мамина линия', 'Папина линия']);
  }
});

test('kinship comes from links alone and stays silent when they do not tell', () => {
  const tree: Tree = {
    people: [...family.people, person('unclear'), person('uncle', { sex: 'male' }), person('inlaw', { sex: 'female' })],
    relations: [...family.relations, link('parent', 'unclear', 'mm'), link('parent', 'dd', 'uncle'), link('spouse', 'uncle', 'inlaw')],
  };
  const words = kinship(tree, 'me');
  assert.deepEqual(['dad', 'mm', 'ddm', 'old', 's1', 'brother', 'uncle'].map(id => words.get(id)), ['папа', 'бабушка', 'прабабушка', 'прапрадедушка', 'двоюродный прадедушка', 'брат', 'дядя']);
  for (const id of ['me', 'unclear', 'inlaw', 'far']) assert.equal(words.get(id), undefined, id);
});

test('the way to the root follows parent links and keeps the status of each', () => {
  const tree: Tree = { ...family, relations: family.relations.map(item => (item.id === 'parent-ddd-dd' ? { ...item, provenance: 'hypothesis' } : item)) };
  const drawn = lines(layoutTree(tree, { rootId: 'me', shape: phoneShape(430) }));
  assert.deepEqual(lineage(drawn, 'ddd', 'me'), ['ddd', 'dd', 'dad', 'me']);
  const status = (a: string, b: string) => drawn.find(line => line.ends[0] === a && line.ends[1] === b)!.provenance;
  assert.deepEqual([status('ddd', 'dd'), status('ddm', 'dd'), status('dd', 'dad')], ['hypothesis', 'told', 'told']);
  assert.equal(lineage(drawn, 'far', 'me'), null);
});

test('someone behind a button is found by opening it, in the same tree', () => {
  const options = { rootId: 'me', shape: { ...phoneShape(430), depth: 1 } };
  assert.ok(opening(family, options, 'old')!.has('older:dad'));
  const open = opening(family, options, 's3')!;
  assert.ok(people(layoutTree(family, { ...options, open })).includes('s3'), 'a button behind a button');
  assert.equal(opening(family, options, 'far'), null);
});

test('the strip names people by given name only when a patronymic tells which word it is', () => {
  const short = (name: string) => shortName(person('x', { name }));
  assert.deepEqual(['Вера (Варвара) Ивановна Примерова', 'Примеров Олег Ильич', 'Олег Примеров', 'Иван, отец Анны Ивановны'].map(short), ['Вера', 'Олег', 'Олег Примеров', 'Иван']);
});

test('brothers and sisters of the root person stand in the same row, each with their own links', () => {
  for (const shape of [phoneShape(375), phoneShape(430), WIDE]) for (const rootId of ['me', null]) {
    const layout = layoutTree(family, { rootId, shape });
    const at = (id: string) => layout.nodes.find(node => node.id === id)!;
    assert.equal(at('me').position.y, at('brother').position.y);
    assert.equal(at('me').height, at('brother').height);
    const drawn = lines(layout).filter(line => line.ends[1] === 'brother' || line.ends[1] === 'me').map(line => [...line.ends, line.provenance].join(' ')).sort();
    assert.deepEqual(drawn, ['dad brother hypothesis', 'dad me told', 'mum brother told', 'mum me told']);
    assert.ok(!chips(layout).some(chip => chip.toggle === 'siblings:me'));
  }
});

test('many brothers and sisters leave a few cards in the row and a button with the rest', () => {
  const tree: Tree = { people: [...family.people, person('wife', { sex: 'female' }), person('child')], relations: [...family.relations, link('spouse', 's1', 'wife'), link('parent', 's1', 'child'), link('parent', 'wife', 'child')] };
  for (const [shape, near] of [[phoneShape(375), 1], [phoneShape(430), 1], [WIDE, 3]] as const) {
    const closed = layoutTree(tree, { rootId: 's1', shape });
    const row = closed.nodes.find(node => node.id === 's1')!.position.y;
    const beside = (layout: TreeLayout) => layout.nodes.filter(node => /^(s[2-6]|ddm)$/.test(node.id));
    assert.equal(beside(closed).length, near);
    assert.ok(beside(closed).every(node => node.position.y === row));
    assert.ok(chips(closed).some(chip => chip.toggle === 'siblings:s1' && chip.label.includes(String(6 - near))));
    const open = layoutTree(tree, { rootId: 's1', shape, open: new Set(['siblings:s1']) });
    assert.equal(beside(open).length, 6);
    for (const layout of [closed, open]) {
      assert.deepEqual(overlaps(layout), []);
      assert.ok(people(layout).includes('wife') && people(layout).includes('child'));
      if (shape !== WIDE) assert.ok(layout.main.width <= (shape.card.width < 170 ? 375 : 430));
    }
  }
});

test('side branches fold into a button with their number and open as a column', () => {
  const closed = layoutTree(family, { rootId: 'dd', shape: phoneShape(430) });
  assert.deepEqual(chips(closed).map(chip => chip.label), ['ещё 6 братьев', 'ещё 2 потомка']);
  assert.ok(!people(closed).includes('s1'));
  const open = layoutTree(family, { rootId: 'dd', shape: phoneShape(430), open: new Set(['siblings:ddm']) });
  const column = open.nodes.filter(node => /^s\d$/.test(node.id));
  assert.equal(column.length, 6);
  assert.equal(new Set(column.map(node => node.position.x)).size, 1, 'one under another');
  assert.deepEqual(overlaps(open), []);
});

test('older generations behind a button appear all at once', () => {
  const shape = { ...phoneShape(430), depth: 2 };
  const closed = layoutTree(family, { rootId: 'me', shape });
  assert.ok(chips(closed).some(chip => chip.label === 'ещё 3 предка' && chip.toggle === 'older:dd'));
  const open = people(layoutTree(family, { rootId: 'me', shape, open: new Set(['older:dd']) }));
  for (const id of ['ddd', 'ddm', 'old']) assert.ok(open.includes(id), id);
});

test('a document about a person never confirms a link, and a weak link stays a guess', () => {
  const tree: Tree = { people: [person('a', { provenance: 'document' }), person('b', { provenance: 'document' }), person('c')], relations: [link('parent', 'a', 'b'), link('parent', 'a', 'c', 'hypothesis')] };
  assert.deepEqual(lines(layoutTree(tree, { rootId: 'a', shape: WIDE })).map(line => line.provenance).sort(), ['hypothesis', 'told']);
  const siblings = lines(layoutTree(family, { rootId: 'me', shape: WIDE, open: new Set(['siblings:me']) }));
  assert.ok(siblings.some(line => line.provenance === 'hypothesis'), 'one guessed parent makes the brother a guess');
  const proved: Tree = { ...tree, relations: [link('parent', 'a', 'b', 'document')] };
  assert.deepEqual(lines(layoutTree(proved, { rootId: 'b', shape: WIDE })).map(line => line.provenance), ['document']);
});

test('the whole tree shows everybody: in-law families, separate branches, single people and broken loops', () => {
  const all = people(layoutTree(family, { rootId: null, shape: phoneShape(430) }));
  assert.deepEqual([...new Set(all)].sort(), family.people.map(item => item.id).sort());
  let seed = 11;
  const random = (limit: number) => { seed = (seed * 16807) % 2147483647; return seed % limit; };
  for (let round = 0; round < 150; round++) {
    const size = 1 + random(40);
    const tree: Tree = { people: Array.from({ length: size }, (_, index) => person('p' + index, { sex: random(2) ? 'male' : 'female' })), relations: [] };
    for (let index = 0; index < size; index++) {
      const [a, b] = ['p' + random(size), 'p' + random(size)];
      if (a !== b) tree.relations.push(link(random(4) ? 'parent' : 'spouse', a, b, (['told', 'document', 'hypothesis'] as const)[random(3)]));
    }
    for (const shape of [phoneShape(375), WIDE]) {
      const layout = layoutTree(tree, { rootId: null, shape });
      assert.equal(new Set(people(layout)).size, size, `round ${round}`);
      assert.equal(new Set(layout.nodes.map(node => node.id)).size, layout.nodes.length, 'node ids are unique');
      assert.deepEqual(overlaps(layout), [], `round ${round}`);
      const near = layoutTree(tree, { rootId: 'p0', shape });
      assert.deepEqual(overlaps(near), [], `near, round ${round}`);
      for (const id of [...(['parent', 'spouse'] as const)].flatMap(type => tree.relations.filter(r => r.type === type && (r.fromId === 'p0' || r.toId === 'p0')).map(r => (r.fromId === 'p0' ? r.toId : r.fromId)))) assert.ok(people(near).includes(id), 'close relatives are on the screen');
    }
  }
});

test('a card moves the remark in brackets under the name and prefers years', () => {
  assert.deepEqual(cardName(person('x', { name: 'Вера Примерова (урожд. Тестова)' })), { name: 'Вера Примерова', detail: 'урожд. Тестова' });
  assert.deepEqual(cardName(person('x', { name: 'Вера Примерова (урожд. Тестова)', birth: { year: 1900 } })), { name: 'Вера Примерова', detail: 'р. 1900' });
  assert.deepEqual(cardName(person('x', { name: 'Вера (Варвара) Примерова' })), { name: 'Вера (Варвара) Примерова', detail: '' });
});
