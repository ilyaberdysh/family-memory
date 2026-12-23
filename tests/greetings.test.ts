import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GREETINGS, pickGreeting, resetGreeting } from '../src/greetings.js';

function memoryStore() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) };
}

test('greetings: 8–12 pairs, the main line first, short and addressed with «ты»', () => {
  assert.ok(GREETINGS.length >= 8 && GREETINGS.length <= 12);
  assert.equal(GREETINGS[0].title, 'Давай найдём твоих предков');
  for (const { title, lede } of GREETINGS) {
    assert.ok(title.length <= 40, title);
    assert.ok(lede.length <= 140, lede);
    assert.doesNotMatch(`${title} ${lede}`, /(?<![а-яё])(вы|вас|вам|ваш\S*|расскажите)(?![а-яё])/iu);
  }
});

test('a session keeps its greeting; a new session or sign-in gets a different one', () => {
  const session = memoryStore();
  const local = memoryStore();
  const first = pickGreeting(session, local, () => 0.0);
  assert.equal(pickGreeting(session, local, () => 0.99), first, 'stable within a session');
  resetGreeting(session);
  const second = pickGreeting(session, local, () => 0.0);
  assert.notEqual(second, first, 'does not repeat the previous greeting');
  assert.equal(pickGreeting(memoryStore(), memoryStore(), () => 0.95), GREETINGS[GREETINGS.length - 1]);
});

test('without storage it still returns a greeting', () => {
  assert.ok(pickGreeting(null, null, () => 0.5).title);
});
