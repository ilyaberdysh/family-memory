export type ReportBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][] };
export type ReportSection = { title: string; blocks: ReportBlock[] };

const cells = (line: string) => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));

/** Reads the Markdown the server writes for a case report: sections, subheadings, lists, tables and paragraphs. */
export function parseReport(markdown: string): ReportSection[] {
  const sections: ReportSection[] = [];
  let blocks: ReportBlock[] = [];
  let gap = false;
  for (const line of markdown.split('\n')) {
    const last = blocks.at(-1);
    if (line.startsWith('## ')) {
      blocks = [];
      sections.push({ title: line.slice(3).trim(), blocks });
    } else if (line.startsWith('### ')) blocks.push({ kind: 'heading', text: line.slice(4).trim() });
    else if (line.startsWith('|')) {
      if (/^\|[\s|:-]+\|$/.test(line)) continue;
      if (last?.kind === 'table') last.rows.push(cells(line));
      else blocks.push({ kind: 'table', head: cells(line), rows: [] });
    } else if (line.startsWith('- ')) {
      if (last?.kind === 'list') last.items.push(line.slice(2));
      else blocks.push({ kind: 'list', items: [line.slice(2)] });
    } else if (line.trim() && !line.startsWith('# ')) {
      if (last?.kind === 'list' && !gap) last.items[last.items.length - 1] += '\n' + line;
      else blocks.push({ kind: 'text', text: line.trim() });
    }
    gap = !line.trim();
  }
  return sections;
}
