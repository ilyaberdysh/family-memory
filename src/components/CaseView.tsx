import { createContext, useContext, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { ResearchCase, Tree } from '../../shared/types';
import { api } from '../api';
import { groupCase, type CasePerson } from '../case-view';
import { usePhone } from '../use-phone';
import { STATUS_LABEL } from './PersonSheet';
import { Progressive } from './Progressive';
import { ScanViewer, type Scan } from './ScanViewer';

const FIELD: Record<string, string> = {
  preferredLabel: 'Имя', livingStatus: 'Жив ли', names: 'Варианты имён', normalizedNameVariants: 'Нормализованные варианты', occupationAsWritten: 'Занятие и положение',
  birthEstimate: 'Рождение', deathEstimate: 'Смерть', placesAsWritten: 'Места', historicalJurisdictions: 'Исторические названия', registerStatus: 'Статус в реестре',
  mergeOrSplitRationale: 'Почему слит или разделён', notes: 'Заметки', sourceArtifactIds: 'Документы-источники', mergedIntoId: 'Слит с',
  sourceTitle: 'Название', sourceType: 'Тип', sourceUrlOrPath: 'Где лежит', repositoryOrArchive: 'Архив', archivalReference: 'Шифр', externalRecordId: 'Внешний номер',
  recordDateAsWritten: 'Дата записи', placeAsWritten: 'Место', languageScript: 'Язык', personIds: 'Люди', namesAsWritten: 'Имена в документе', summary: 'Сводка', rawFields: 'Поля записи',
  provenanceLevel: 'Происхождение', provenanceAsWritten: 'Происхождение в реестре', directness: 'Прямота', originality: 'Оригинальность', originalityAsWritten: 'Оригинальность в реестре', independenceGroup: 'Группа независимости',
  legibility: 'Читаемость', accessNotes: 'Доступ', sha256: 'SHA-256', relatedClaimIds: 'Утверждения', reliabilityNotes: 'Надёжность', capturedAt: 'Получено',
  claimText: 'Утверждение', subjectPersonIds: 'О ком', claimType: 'Вид', valueAsWritten: 'Значение как записано', normalizedValue: 'Значение', calendar: 'Календарь',
  artifactIds: 'Документы', supportingIndependenceGroups: 'Группы в поддержку', contradictingArtifactIds: 'Противоречащие документы', contradictsClaimIds: 'Противоречит',
  status: 'Статус', confidence: 'Уверенность', rationale: 'Обоснование', nextAction: 'Следующий шаг',
  personAId: 'Первый', relationshipType: 'Связь', personBId: 'Второй', label: 'Пометка', basis: 'Основание', householdAsWritten: 'Основание в реестре', claimIds: 'Утверждения', supportingArtifactIds: 'Документы в поддержку', independenceGroups: 'Группы независимости',
  kind: 'Вид', text: 'Текст', source: 'Файл', section: 'Раздел',
  timestamp: 'Когда', targetPersonIds: 'Кого искали', researchGoal: 'Цель', query: 'Запрос', languageLocale: 'Язык', sourceOrDomain: 'Где искали', filters: 'Фильтры',
  targetRelationship: 'Какую связь ищем', timeRange: 'Период', geographicScope: 'География', allowedSources: 'Разрешённые источники', prohibitedSources: 'Запрещённые источники', paidSourcesAllowed: 'Платные источники', thirdPartyUploadAllowed: 'Загрузка данных на чужие сайты',
  contactWithPeopleOrArchivesAllowed: 'Обращения к людям и в архивы', redactLivingPeopleInSharedReport: 'Скрывать живых в отчёте', excludeCurrentContactsAndAddresses: 'Не записывать контакты и адреса', sensitiveTopics: 'Чувствительные темы',
  resultStatus: 'Результат', resultAsWritten: 'Результат в реестре', resultCount: 'Найдено', searchedCount: 'Просмотрено', coverageNotes: 'Охват', blocker: 'Что помешало', nextStep: 'Дальше',
};
const HIDDEN_FIELDS = new Set(['id', 'stableKey', 'createdAt', 'updatedAt', 'treePersonId', 'formerTreePersonId', 'treeRelationId', 'candidateStatus', 'media', 'captchaAttempts']);
const VALUE: Record<string, string> = { living: 'жив', deceased: 'умер', unknown: 'неизвестно', parent: 'родитель', spouse: 'супруги', sibling: 'брат или сестра', other: 'другая', open: 'открыто', done: 'сделано', found: 'найдено', 'not-found-in-scope': 'не найдено', incomplete: 'не закончено', blocked: 'заблокировано', unavailable: 'недоступно', error: 'ошибка' };

type Names = (id: string) => string;

function show(key: string, value: unknown, name: Names): string {
  if (Array.isArray(value)) return value.map(item => show(key, item, name)).filter(Boolean).join('; ');
  if (value && typeof value === 'object') {
    if ('asWritten' in value) return String((value as { asWritten: string }).asWritten);
    return Object.entries(value).map(([k, v]) => (k === 'as_written' ? '' : k + ': ') + String(v)).join('; ');
  }
  if (typeof value === 'boolean') return value ? 'да' : 'нет';
  const text = String(value ?? '');
  if (/PersonIds?$|^person[AB]Id$|^personIds$|^mergedIntoId$/.test(key)) return name(text);
  if (key === 'status') return STATUS_LABEL[text as keyof typeof STATUS_LABEL] ?? VALUE[text] ?? text;
  return ['livingStatus', 'relationshipType', 'resultStatus'].includes(key) ? VALUE[text] ?? text : text;
}

/** Every filled field of a case record, so nothing stays visible only in the API. */
function Fields({ record, name }: { record: object; name: Names }) {
  return (
    <dl className="case-fields">
      {Object.entries(record).filter(([key]) => !HIDDEN_FIELDS.has(key)).map(([key, value]) => {
        const text = show(key, value, name);
        return text ? <div key={key}><dt>{FIELD[key] ?? key}</dt><dd>{text}</dd></div> : null;
      })}
    </dl>
  );
}

type Item = { id: string; media?: unknown };

const OpenScan = createContext<(id: string) => void>(() => undefined);

function Record({ item, title, name, badge, children }: { item: Item; title: string; name: Names; badge?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openScan = useContext(OpenScan);
  return (
    <details className="case-record" onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
      <summary><span>{title}</span>{badge && <span className="badge">{badge}</span>}<small>{item.id}</small><ChevronDown aria-hidden /></summary>
      {open && (
        <div className="case-body">
          {Boolean(item.media) && <button className="case-scan" onClick={() => openScan(item.id)}>Посмотреть скан</button>}
          <Fields record={item} name={name} />
          {children}
        </div>
      )}
    </details>
  );
}

const SECTIONS = [
  ['off', 'Вне древа'], ['in', 'Люди в древе'], ['artifacts', 'Документы'], ['claims', 'Утверждения'],
  ['relations', 'Связи'], ['tasks', 'Задачи'], ['searches', 'Поиски'], ['about', 'О деле'],
] as const;
type Section = (typeof SECTIONS)[number][0];

/** Owner page with the whole research case. Share links never reach it: it reads the signed-in API. */
export function CaseView({ onOpenReport }: { onOpenReport: () => void }) {
  const phone = usePhone();
  const [data, setData] = useState<{ researchCase: ResearchCase; tree: Tree } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('off');
  const [filter, setFilter] = useState('');
  const applied = useDeferredValue(filter);
  const [scan, setScan] = useState<number | null>(null);
  const scans = useMemo<Scan[]>(() => (data?.researchCase.artifacts ?? []).filter(item => item.media).map(item => ({ id: item.id, title: item.sourceTitle, url: '/api/media/' + encodeURIComponent(item.id) })), [data]);
  const openScan = useMemo(() => (id: string) => setScan(scans.findIndex(item => item.id === id)), [scans]);

  useEffect(() => {
    Promise.all([api<ResearchCase>('/api/research'), api<Tree>('/api/tree')])
      .then(([researchCase, tree]) => setData({ researchCase, tree }))
      .catch(failure => setError((failure as Error).message));
  }, []);

  const groups = useMemo(() => data && groupCase(data.researchCase, new Set(data.tree.people.map(person => person.id))), [data]);

  if (error) return <section className="admin"><p className="auth-error">{error}</p></section>;
  if (!data || !groups) return <section className="admin"><p className="admin-note">Загружаем дело…</p></section>;

  const rc = data.researchCase;
  const labels = new Map(rc.people.map(person => [person.id, person.preferredLabel]));
  const name: Names = id => labels.has(id) ? labels.get(id) + ' (' + id + ')' : id;
  const needle = applied.trim().toLowerCase();
  const match = (value: unknown) => !needle || JSON.stringify(value).toLowerCase().includes(needle);

  const count: Record<Section, number | null> = {
    off: groups.offTree.length, in: groups.inTree.length, artifacts: rc.artifacts.length, claims: rc.claims.length,
    relations: rc.relationships.length, tasks: rc.tasks?.length ?? 0, searches: rc.searches.length, about: null,
  };

  const lists = (entry: CasePerson) => ({
    artifacts: entry.artifacts.map(item => <Record key={item.id} item={item} title={item.sourceTitle} name={name} />),
    claims: entry.claims.map(item => <Record key={item.id} item={item} title={item.claimText} name={name} badge={STATUS_LABEL[item.status]} />),
    relations: entry.relations.map(item => <Record key={item.id} item={item} title={name(item.personAId) + ' — ' + (item.label ?? VALUE[item.relationshipType] ?? item.relationshipType) + ' — ' + name(item.personBId)} name={name} badge={STATUS_LABEL[item.status]} />),
    tasks: entry.tasks.map(item => <Record key={item.id} item={item} title={item.text} name={name} />),
    searches: entry.searches.map(item => <Record key={item.id} item={item} title={item.sourceOrDomain + ': ' + item.query} name={name} badge={VALUE[item.resultStatus]} />),
  });

  const person = (entry: CasePerson, unconfirmed: boolean) => {
    const parts = lists(entry);
    return (
      <Record key={entry.person.id} item={entry.person} title={entry.person.preferredLabel} name={name}
        badge={!unconfirmed ? undefined : entry.person.candidateStatus === 'rejected' ? 'отвергнут' : 'не подтверждён'}>
        {entry.merged.map(item => (
          <div className="case-merged" key={item.id}><h3>Слитый дубль этой записи ({item.id})</h3><Fields record={item} name={name} /></div>
        ))}
        {SECTIONS.map(([id, title]) => id in parts && parts[id as keyof typeof parts].length > 0 && (
          <div key={id}><h3>{title} · {parts[id as keyof typeof parts].length}</h3>{parts[id as keyof typeof parts]}</div>
        ))}
      </Record>
    );
  };

  const everything: CasePerson = { person: rc.people[0], merged: [], artifacts: rc.artifacts.filter(match), claims: rc.claims.filter(match), relations: rc.relationships.filter(match), tasks: (rc.tasks ?? []).filter(match), searches: rc.searches.filter(match) };

  return (
    <OpenScan.Provider value={openScan}>
    <section className="admin case">
      <h1>Всё дело</h1>
      <p className="admin-sub">Всё, что есть в деле, включая то, чего нет в карточках древа. Видно только вам: по семейной ссылке эта страница не открывается. <a href="#report" onClick={event => { event.preventDefault(); onOpenReport(); }}>Открыть отчётом</a></p>
      <div className="case-bar">
      {phone ? (
        <label className="case-select">
          <span className="visually-hidden">Раздел дела</span>
          <select value={section} onChange={event => { setSection(event.target.value as Section); window.scrollTo({ top: 0 }); }}>
            {SECTIONS.map(([id, title]) => <option key={id} value={id}>{title}{count[id] !== null ? ' · ' + count[id] : ''}</option>)}
          </select>
          <ChevronDown aria-hidden />
        </label>
      ) : (
      <div className="case-tabs">
        {SECTIONS.map(([id, title]) => (
          <button key={id} className="ghost-button" aria-pressed={section === id} onClick={() => setSection(id)}>{title}{count[id] !== null && <span className="count">{count[id]}</span>}</button>
        ))}
      </div>
      )}
      {section !== 'about' && <input type="search" enterKeyHint="search" autoComplete="off" className="share-input case-filter" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Найти: имя, место, шифр, слово" />}
      </div>
      {section === 'off' && <p className="admin-note">Тёзки, однофамильцы и кандидаты. Родство не доказано, поэтому в древе их нет.</p>}
      <div className="case-list" key={section}>
        {section === 'off' && <Progressive items={groups.offTree.filter(match).map(entry => person(entry, true))} />}
        {section === 'in' && <Progressive items={groups.inTree.filter(match).map(entry => person(entry, false))} />}
        {(section === 'artifacts' || section === 'claims' || section === 'relations' || section === 'tasks' || section === 'searches') && rc.people.length > 0 && <Progressive items={lists(everything)[section]} />}
        {section === 'about' && <div className="case-body"><Fields record={{ 'Вопрос исследования': rc.researchQuestion, ...rc.scope, ...rc.privacy }} name={name} /></div>}
      </div>
      {scan !== null && <ScanViewer scans={scans} index={scan} onIndex={setScan} onClose={() => setScan(null)} />}
    </section>
    </OpenScan.Provider>
  );
}
