import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Person, Tree } from '../shared/types.js';
import { searchPeople } from '../src/person-search.js';
import { parseReport } from '../src/report.js';
import { layoutTree, startPerson } from '../src/tree-layout.js';

const person = (id: string, name: string, extra: Partial<Person> = {}): Person => ({ id, name, provenance: 'told', createdAt: '2030-01-01T00:00:00Z', ...extra });
const parent = (fromId: string, toId: string) => ({ id: fromId + toId, type: 'parent' as const, fromId, toId, provenance: 'told' as const });

const tree: Tree = {
  people: [
    person('a', 'Фёдор Примеров', { birth: { year: 1870, place: 'слобода Тестовая' } }),
    person('b', 'Марфа Примерова (урожд. Тестова)'),
    person('c', 'Пётр Фёдорович Примеров', { birth: { year: 1899 } }),
    person('d', 'Вера Петровна Примерова'),
    person('e', 'Иван Фёдорович Примеров'),
  ],
  relations: [parent('a', 'c'), parent('b', 'c'), parent('a', 'e'), parent('b', 'e'), parent('c', 'd')],
};

test('person search matches word starts in any order, treats ё as е and puts name matches first', () => {
  const ids = (query: string) => searchPeople(tree.people, query).map(item => item.id);
  assert.deepEqual(ids('прим фед'), ['e', 'c', 'a']);
  assert.deepEqual(ids('тестов'), ['b', 'a'], 'a maiden name ranks above a birthplace');
  assert.deepEqual(ids('1899'), ['c']);
  assert.deepEqual(ids('етров'), [], 'the middle of a word does not match');
  assert.equal(ids('').length, tree.people.length);
});

test('a phone opens the tree at the person with the most known ancestors', () => {
  assert.equal(startPerson(tree), 'd');
  assert.equal(startPerson({ people: [], relations: [] }), undefined);
  assert.equal(startPerson({ people: tree.people.slice(0, 2), relations: [parent('a', 'b'), parent('b', 'a')] }), 'a', 'a broken loop does not hang');
});

test('tree cards carry their size, so the tree can be positioned before it is measured', () => {
  for (const node of layoutTree(tree, null).nodes) assert.ok(node.width && node.height, node.id);
});

test('report parser keeps every row, escaped pipes, lists and subheadings', () => {
  const sections = parseReport([
    '# Исследование', '', '## 1. Люди', '', '| ID | Метка |', '| --- | --- |', '| P-1 | Пётр \\| Петр |', '| P-2 | — |', '',
    '## 2. Связи', '', '### R-1: А — Б', '', '- Статус: **hypothesis**', '- Нет', '', '_Примечание._',
  ].join('\n'));
  assert.deepEqual(sections, [
    { title: '1. Люди', blocks: [{ kind: 'table', head: ['ID', 'Метка'], rows: [['P-1', 'Пётр | Петр'], ['P-2', '—']] }] },
    { title: '2. Связи', blocks: [{ kind: 'heading', text: 'R-1: А — Б' }, { kind: 'list', items: ['Статус: **hypothesis**', 'Нет'] }, { kind: 'text', text: '_Примечание._' }] },
  ]);
});
