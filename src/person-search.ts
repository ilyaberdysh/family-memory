import type { Person } from '../shared/types';

const fold = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

/** Every word of the query must start a word of the name, place or years. Name matches come first. */
export function searchPeople(people: Person[], query: string): Person[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const startsIn = (text: string, word: string) => fold(text).split(/[^\p{L}\p{N}]+/u).some(part => part.startsWith(word));
  const ranked = people.flatMap(person => {
    const rest = [person.birth?.place, person.birth?.year, person.death?.place, person.death?.year].filter(Boolean).join(' ');
    if (!words.every(word => startsIn(person.name, word) || startsIn(rest, word))) return [];
    return [{ person, rank: words.every(word => startsIn(person.name, word)) ? 0 : 1 }];
  });
  return ranked.sort((a, b) => a.rank - b.rank || a.person.name.localeCompare(b.person.name, 'ru')).map(item => item.person);
}
