import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, ChevronLeft } from 'lucide-react';
import { ApiError, UNAUTHORIZED_EVENT } from '../api';
import { parseReport, type ReportBlock, type ReportSection } from '../report';
import { Progressive } from './Progressive';

const SOURCE = '/api/research/report?redact=false';

/** Owner page: the full case report, laid out to read on a phone. It reads the signed-in API, so share links never reach it. */
export function ReportView({ onBack }: { onBack: () => void }) {
  const [sections, setSections] = useState<ReportSection[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(SOURCE, { credentials: 'same-origin' })
      .then(async response => {
        if (response.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
        if (!response.ok) throw new ApiError('Не получилось собрать отчёт. Повторите попытку.', response.status);
        setSections(parseReport(await response.text()));
      })
      .catch(failure => setError((failure as Error).message));
  }, []);

  return (
    <section className="admin report">
      <button className="back-link" onClick={onBack}><ChevronLeft aria-hidden />Всё дело</button>
      <h1>Отчёт по делу</h1>
      <p className="admin-sub">Полная версия с данными живых родственников. Видна только вам. <a href={SOURCE} target="_blank" rel="noreferrer">Текст отчёта <ArrowUpRight aria-hidden /></a></p>
      {error && <p className="auth-error">{error}</p>}
      {!sections && !error && <p className="admin-note">Собираем отчёт…</p>}
      {sections?.map((section, index) => <ReportPart key={section.title} section={section} first={index < 2} />)}
    </section>
  );
}

function ReportPart({ section, first }: { section: ReportSection; first: boolean }) {
  const [open, setOpen] = useState(first);
  return (
    <details className="report-part" open={open} onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
      <summary><h2>{section.title}</h2></summary>
      {open && <div className="report-body"><Progressive items={section.blocks.map((block, index) => <Block key={index} block={block} />)} /></div>}
    </details>
  );
}

function Block({ block }: { block: ReportBlock }) {
  if (block.kind === 'heading') return <h3>{inline(block.text)}</h3>;
  if (block.kind === 'text') return <p>{inline(block.text)}</p>;
  if (block.kind === 'list') return <ul><Progressive items={block.items.map((item, index) => <li key={index}>{inline(item)}</li>)} /></ul>;
  return (
    <div className="report-table" role="table" style={{ '--columns': block.head.length } as React.CSSProperties}>
      <div className="report-row head" role="row">{block.head.map(cell => <span key={cell} role="columnheader">{cell}</span>)}</div>
      <Progressive items={block.rows.map((row, index) => (
        <div className="report-row" role="row" key={index}>{row.map((cell, column) => <span key={column} role="cell" data-label={block.head[column]}>{inline(cell)}</span>)}</div>
      ))} />
    </div>
  );
}

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s;)]+)/g).map((part, index) => {
    if (part.startsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (/^https?:\/\//.test(part)) return <a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>;
    return <Fragment key={index}>{index === 0 ? part.replace(/^_(.*)_$/, '$1') : part}</Fragment>;
  });
}
