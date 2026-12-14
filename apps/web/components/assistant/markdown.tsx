import { Fragment, type ReactNode } from 'react';

/**
 * Small Markdown subset for the assistant's answers (paragraphs, headings, lists, **bold**, *italic*, `code`, ---).
 * Builds React elements: model output is never injected as HTML.
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (/^-{3,}\s*$/.test(line)) { blocks.push(<hr key={i} className="my-3 border-line" />); i++; continue; }
    const h = /^(#{1,4})\s+(.*)/.exec(line);
    if (h) { blocks.push(<p key={i} className="mt-3 mb-1 font-semibold text-ink">{inline(h[2]!)}</p>); i++; continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!)) { items.push(lines[i]!.replace(/^\s*([-*•]|\d+[.)])\s+/, '')); i++; }
      const List = ordered ? 'ol' : 'ul';
      blocks.push(<List key={i} className={ordered ? 'my-2 list-decimal space-y-1 pl-5' : 'my-2 list-disc space-y-1 pl-5'}>{items.map((it, k) => <li key={k}>{inline(it)}</li>)}</List>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|\s*([-*•]|\d+[.)])\s|-{3,}\s*$)/.test(lines[i]!)) { para.push(lines[i]!); i++; }
    blocks.push(<p key={i} className="my-2 first:mt-0 last:mb-0">{para.map((p, k) => <Fragment key={k}>{k > 0 && <br />}{inline(p)}</Fragment>)}</p>);
  }
  return <div className="text-base leading-relaxed">{blocks}</div>;
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={k++} className="font-semibold">{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k++} className="num rounded bg-ink/5 px-1 py-0.5 text-[0.85em]">{t.slice(1, -1)}</code>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
