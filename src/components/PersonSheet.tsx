import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FileText, Network, ScanLine, Trash2, X } from 'lucide-react';
import { PROVENANCE_LABEL, type Dossier, type EvidenceStatus, type Person } from '../../shared/types';
import { useBackLayer } from '../back-layer';
import { usePhone } from '../use-phone';
import { useSheet } from '../use-sheet';
import { ScanViewer, type Scan } from './ScanViewer';

type Props = {
  person: Person;
  /** Who this is to the person in the centre of the tree. */
  kin?: string;
  loadDossier: (id: string) => Promise<Dossier>;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Rebuilds the tree around this person. Absent when it already is. */
  onBuildAround?: () => void;
  onDelete?: () => void;
};

export const STATUS_LABEL: Record<EvidenceStatus, string> = {
  hypothesis: 'гипотеза',
  'single-source': 'один источник',
  corroborated: 'подтверждено',
  'strongly-corroborated': 'надёжно',
  contradicted: 'опровергнуто',
  unresolved: 'не решено',
};
const CONFIDENCE_LABEL: Record<string, string> = { low: 'уверенность низкая', moderate: 'уверенность средняя', high: 'уверенность высокая' };
const TASK_LABEL: Record<string, string> = { 'question-for-family': 'Спросить семью', 'check-yourself': 'Проверить самому', 'archive-request-draft': 'Запрос в архив' };
const CONFLICT = /\[≠\]/;

export function PersonSheet({ person, kin, loadDossier, onSelect, onClose, onBuildAround, onDelete }: Props) {
  const [dossier, setDossier] = useState<Dossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const { detent, toggle, dismiss } = useSheet(sheet, body, phone, onClose);
  useBackLayer(true, onClose);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    body.current?.scrollTo({ top: 0 });
    sheet.current?.scrollTo({ top: 0 });
    setDossier(null);
    setError(null);
    loadDossier(person.id).then(value => { if (live) setDossier(value); }).catch(failure => { if (live) setError((failure as Error).message); });
    return () => { live = false; };
  }, [person.id, loadDossier]);

  return (
    <aside className="sheet dossier" aria-label={person.name} ref={sheet} data-detent={detent}>
      {phone && <button className="sheet-grip" onClick={toggle} aria-label={detent === 'half' ? 'Развернуть карточку' : 'Свернуть карточку'} />}
      <header className="sheet-head">
        <span className="badge" data-provenance={person.provenance}>{PROVENANCE_LABEL[person.provenance]}</span>
        {onBuildAround && <button className="ghost-button sheet-around" onClick={onBuildAround}><Network aria-hidden />Древо отсюда</button>}
        <button className="icon-button" onClick={dismiss} aria-label="Закрыть"><X aria-hidden /></button>
      </header>
      <h2>{dossier?.name ?? person.name}</h2>
      {kin && <p className="sheet-kin">{kin}</p>}
      <div className="sheet-body" ref={body}>
      {error && <p className="sheet-note">{error}</p>}
      {!dossier && !error && <div className="dossier-loading" aria-label="Загружаем"><i /><i /><i /></div>}
      {dossier && <DossierBody key={dossier.treePersonId} dossier={dossier} onSelect={onSelect} />}
      {onDelete && (
        <button className="danger-link" onClick={() => { if (confirm('Убрать «' + person.name + '» из древа? Это можно отменить.')) onDelete(); }}>
          <Trash2 aria-hidden />Убрать из древа
        </button>
      )}
      </div>
    </aside>
  );
}

function DossierBody({ dossier, onSelect }: { dossier: Dossier; onSelect: (id: string) => void }) {
  const phone = usePhone();
  const [scan, setScan] = useState<number | null>(null);
  const scans = useMemo<Scan[]>(() => dossier.artifacts.flatMap(artifact => (artifact.mediaUrl ? [{ id: artifact.id, title: artifact.sourceTitle, url: artifact.mediaUrl }] : [])), [dossier]);
  if (dossier.redacted) return <p className="sheet-note">Данные живых родственников по этой ссылке скрыты.</p>;
  const variants = dossier.names.filter(name => name !== dossier.name);
  const open = dossier.tasks.length + dossier.openQuestions.length;
  return (
    <>
      {dossier.restricted && <p className="sheet-note">По этой ссылке видны только имя, годы и связи. Документы и заметки скрыты, чтобы не раскрыть данные живых родственников.</p>}
      {variants.length > 0 && (
        <Section title="Имена и варианты">
          <ul className="dossier-list plain">{variants.map(name => <li key={name}>{name}</li>)}</ul>
        </Section>
      )}

      {(dossier.birth.length > 0 || dossier.death.length > 0 || dossier.places.length > 0) && (
        <dl className="facts dossier-facts">
          <Values title="Рождение" values={dossier.birth} />
          <Values title="Смерть" values={dossier.death} />
          <Values title="Места" values={dossier.places} />
        </dl>
      )}

      {scans.length > 0 && (
        <div className="scan-strip" aria-label="Сканы">
          {scans.map((item, index) => (
            <button key={item.id} className="scan" onClick={() => setScan(index)} title={item.title}>
              <Thumb scan={item} />
              <span>{item.id}</span>
            </button>
          ))}
        </div>
      )}
      {scan !== null && <ScanViewer scans={scans} index={scan} onIndex={setScan} onClose={() => setScan(null)} />}

      {dossier.relations.length > 0 && (
        <Section title="Связи" count={dossier.relations.length}>
          <ul className="dossier-list">
            {dossier.relations.map(relation => (
              <li key={relation.id} className="relation-row">
                <span className="relation-kind">{relation.label}</span>
                {relation.otherTreePersonId
                  ? <button className="relation-name" onClick={() => onSelect(relation.otherTreePersonId!)}>{relation.otherName}</button>
                  : <span className="relation-name muted">{relation.otherName}</span>}
                <Status status={relation.status} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {dossier.claims.length > 0 && (
        <Section title="Утверждения" count={dossier.claims.length}>
          <ul className="dossier-list">
            <Folded items={dossier.claims} fold={phone}>{claim => (
              <li key={claim.id}>
                <details className="claim">
                  <summary>
                    <span className="claim-text">{claim.claimText}</span>
                    <span className="claim-meta"><Status status={claim.status} /><small>{CONFIDENCE_LABEL[claim.confidence]} · {claim.id}</small></span>
                  </summary>
                  {claim.rationale && <p>{claim.rationale}</p>}
                  {claim.artifactIds.length > 0 && <p className="muted">Документы: {claim.artifactIds.join(', ')}</p>}
                  {claim.nextAction && <p className="muted">Дальше: {claim.nextAction}</p>}
                </details>
              </li>
            )}</Folded>
          </ul>
        </Section>
      )}

      {dossier.artifacts.length > 0 && (
        <Section title="Документы и источники" count={dossier.artifacts.length}>
          <ul className="dossier-list">
            <Folded items={dossier.artifacts} fold={phone}>{artifact => (
              <li key={artifact.id} className="artifact">
                <div className="artifact-title">
                  <FileText aria-hidden />
                  <strong>{artifact.sourceTitle}</strong>
                </div>
                <p className="artifact-meta">
                  {[artifact.id, artifact.sourceType, artifact.repositoryOrArchive].filter(Boolean).join(' · ')}
                </p>
                {artifact.archivalReference && <p className="artifact-ref">Шифр: {artifact.archivalReference}</p>}
                <p className="artifact-meta">
                  {[artifact.recordDateAsWritten && 'дата записи: ' + artifact.recordDateAsWritten, artifact.placeAsWritten, artifact.capturedAt && 'доступ: ' + artifact.capturedAt].filter(Boolean).join(' · ')}
                </p>
                {artifact.summary && <p className="artifact-summary">{artifact.summary}</p>}
                {artifact.mediaUrl && <button className="artifact-link" onClick={() => setScan(scans.findIndex(item => item.id === artifact.id))}>Посмотреть скан <ScanLine aria-hidden /></button>}
                {artifact.url && <a className="artifact-link" href={artifact.url} target="_blank" rel="noreferrer">Открыть источник <ArrowUpRight aria-hidden /></a>}
                {!artifact.url && artifact.sourceUrlOrPath && <p className="artifact-meta">Где: {artifact.sourceUrlOrPath}</p>}
              </li>
            )}</Folded>
          </ul>
        </Section>
      )}

      {open > 0 && (
        <Section title="Открытые вопросы" count={open}>
          <ul className="dossier-list">
            {dossier.tasks.map(task => (
              <li key={task.id} className="task">
                <small>{TASK_LABEL[task.kind] ?? task.kind}</small>
                <span>{task.text}</span>
              </li>
            ))}
            {dossier.openQuestions.map(question => (
              <li key={question.claimId} className="task">
                <small>{STATUS_LABEL[question.status]} · {question.claimId}</small>
                <span>{question.text}</span>
                {question.nextAction && <span className="muted">Дальше: {question.nextAction}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {dossier.searches.total > 0 && (
        <details className="sheet-group searches">
          <summary><h3>Поиски · {dossier.searches.total}</h3></summary>
          <ul className="dossier-list plain">
            {dossier.searches.recent.map(search => (
              <li key={search.id}><span className="muted">{search.sourceOrDomain}</span> — {search.query} <small>({search.resultStatus})</small></li>
            ))}
          </ul>
        </details>
      )}

      {dossier.notes && (
        <details className="sheet-group">
          <summary><h3>Заметки</h3></summary>
          <p className="sheet-note pre">{dossier.notes}</p>
        </details>
      )}
    </>
  );
}

const FOLDED = 4;

/** On a phone a long list starts with a few items, so the next section stays within reach. */
function Folded<T>({ items, fold, children }: { items: T[]; fold: boolean; children: (item: T) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const short = fold && !open && items.length > FOLDED + 1;
  return (
    <>
      {(short ? items.slice(0, FOLDED) : items).map(children)}
      {short && <li><button className="show-rest" onClick={() => setOpen(true)}>Показать ещё {items.length - FOLDED}</button></li>}
    </>
  );
}

function Thumb({ scan }: { scan: Scan }) {
  const [failed, setFailed] = useState(false);
  return failed ? <FileText aria-hidden /> : <img src={scan.url} alt={scan.title} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="sheet-group">
      <h3>{title}{count !== undefined && <span className="count-muted"> · {count}</span>}</h3>
      {children}
    </section>
  );
}

function Values({ title, values }: { title: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <>
      <dt>{title}</dt>
      <dd>{values.map(value => <span key={value} className={CONFLICT.test(value) ? 'fact-line conflict' : 'fact-line'}>{value}</span>)}</dd>
    </>
  );
}

function Status({ status }: { status: EvidenceStatus }) {
  return <span className="status-chip" data-status={status}>{STATUS_LABEL[status]}</span>;
}
