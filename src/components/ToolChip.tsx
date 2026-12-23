import { Check, CircleAlert, GitBranch, PencilLine, Trash2, Unlink, UserPlus } from 'lucide-react';
import { PROVENANCE_LABEL, type Provenance } from '../../shared/types';

export type ToolPart = {
  type: string;
  toolCallId: string;
  state: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  errorText?: string;
};

const TREE_TOOLS = new Set(['add_person', 'update_person', 'link_people', 'unlink_people', 'remove_person']);
const CASE_LABEL: Record<string, string> = {
  set_research_scope: 'Записан вопрос исследования',
  inspect_research_case: 'Просмотрено дело',
  create_person_candidate: 'Добавлен кандидат в дело',
  update_person_candidate: 'Уточнён кандидат',
  record_artifact: 'Сохранён источник',
  record_evidence_claim: 'Записано утверждение',
  record_relationship_evidence: 'Записана связь в деле',
  link_candidate_to_tree_person: 'Запись связана с человеком в древе',
  record_search_attempt: 'Записан поиск',
  audit_evidence: 'Проверено дело',
  draft_research_report: 'Собран отчёт',
};

export function isToolPart(part: { type: string }): boolean {
  return part.type.startsWith('tool-');
}

export function ToolChip({ part, onOpen }: { part: ToolPart; onOpen: () => void }) {
  const name = part.type.slice(5);
  const input = part.input ?? {};
  const output = part.output ?? {};

  if (part.state === 'output-error') {
    return <span className="tool-chip error"><CircleAlert aria-hidden />Не получилось: {part.errorText}</span>;
  }
  if (part.state !== 'output-available') {
    return <span className="tool-chip pending"><span className="spinner" aria-hidden />{TREE_TOOLS.has(name) ? 'Записываю в древо…' : 'Работаю с делом…'}</span>;
  }

  let icon = <Check aria-hidden />;
  let text = CASE_LABEL[name] ?? 'Древо обновлено';
  let provenance: Provenance | undefined;
  if (name === 'add_person') {
    icon = <UserPlus aria-hidden />;
    text = String(output.name ?? input.name);
    provenance = output.provenance as Provenance;
  } else if (name === 'update_person') {
    icon = <PencilLine aria-hidden />;
    text = `Уточнено: ${output.name}`;
  } else if (name === 'link_people') {
    icon = <GitBranch aria-hidden />;
    text = output.type === 'spouse' ? `${output.from} и ${output.to} — супруги` : `${output.from} — родитель: ${output.to}`;
  } else if (name === 'unlink_people') {
    icon = <Unlink aria-hidden />;
    text = `Убрана связь: ${output.from} — ${output.to}`;
  } else if (name === 'remove_person') {
    icon = <Trash2 aria-hidden />;
    text = `Убран: ${output.removed}`;
  }

  return (
    <button type="button" className="tool-chip" data-provenance={provenance} onClick={onOpen} title="Открыть древо">
      {icon}
      <span>{text}</span>
      {provenance && <em>{PROVENANCE_LABEL[provenance]}</em>}
    </button>
  );
}
