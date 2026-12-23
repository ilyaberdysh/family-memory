export type Greeting = { title: string; lede: string };

/** The first one is the main line. Each subtitle says what happens: you tell, the agent builds and searches, you confirm. */
export const GREETINGS: Greeting[] = [
  { title: 'Давай найдём твоих предков', lede: 'Расскажи, что помнишь о семье. Я соберу древо, поищу в архивах, а ты решишь, кто из найденных — свои.' },
  { title: 'С кого начнём?', lede: 'Назови хоть одно имя: прадеда, бабушки, кого угодно. Я нарисую древо, проверю архивы и покажу находки тебе на подтверждение.' },
  { title: 'Даже одно имя — уже начало', lede: 'Напиши, что знаешь. Я разложу это по древу, поищу записи в архивах, а ты скажешь, где совпало.' },
  { title: 'Вспомним, откуда ты родом', lede: 'Деревня, фамилия, примерный год — подойдёт всё. Я соберу из этого древо и поищу в архивах, а решать будешь ты.' },
  { title: 'Кем были твои прадеды?', lede: 'Перескажи, что говорили родные. Я добавлю всех в древо, поищу в архивах и покажу находки, а ты их подтвердишь.' },
  { title: 'Твоя семья старше, чем кажется', lede: 'Начни с того, что помнишь. Я построю древо, поищу в архивах военных лет, а ты отберёшь, что подходит.' },
  { title: 'Давай восстановим твоё древо', lede: 'Пиши, как вспоминается: имена, места, годы. Я соберу древо, проверю архивы и покажу кандидатов, а ты выберешь своих.' },
  { title: 'Кто-то из твоих воевал?', lede: 'Назови имя и примерный год рождения. Я поищу в ОБД «Мемориал», добавлю человека в древо, а ты сверишь записи.' },
  { title: 'Начни с семейных историй', lede: 'Перескажи, что запомнилось. Я вытащу оттуда имена и места, соберу древо и поищу в архивах, а подтверждаешь ты.' },
  { title: 'Найдём тех, о ком давно не вспоминали', lede: 'Расскажи, что знаешь о семье. Я соберу древо и поищу в архивах. Ни одна архивная находка не попадёт в древо без тебя.' },
];

const SESSION_KEY = 'roots.greeting';
const LAST_KEY = 'roots.greeting.last';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safe<T>(work: () => T, fallback: T): T {
  try { return work(); } catch { return fallback; }
}

/**
 * One greeting per session: it stays the same across re-renders and tab switches,
 * and a new session or a new sign-in gets a different one than last time.
 */
export function pickGreeting(session: Store | null = safe(() => sessionStorage, null), local: Store | null = safe(() => localStorage, null), random = Math.random): Greeting {
  const saved = Number(safe(() => session?.getItem(SESSION_KEY), null) ?? NaN);
  if (Number.isInteger(saved) && saved >= 0 && saved < GREETINGS.length) return GREETINGS[saved];
  const last = Number(safe(() => local?.getItem(LAST_KEY), null) ?? NaN);
  let index = Math.floor(random() * GREETINGS.length);
  if (index === last) index = (index + 1) % GREETINGS.length;
  safe(() => session?.setItem(SESSION_KEY, String(index)), undefined);
  safe(() => local?.setItem(LAST_KEY, String(index)), undefined);
  return GREETINGS[index];
}

/** Called on sign-in and sign-out so the next entry shows a fresh greeting. */
export function resetGreeting(session: Store | null = safe(() => sessionStorage, null)): void {
  safe(() => session?.removeItem(SESSION_KEY), undefined);
}
