// 답변의 그림 여덟 가지(docs/features/analytics.md §8.6.7). 색만으로 뜻을 나누지 않고 값을 글로도 적는다(NFR-020).
import type { AnalysisBlock, AnalysisTable } from '@peaket/api-client/model';
import { TimeSeriesChart } from '@peaket/ds/TimeSeriesChart';
import { cellText, unitOf } from '../model/assistant-text';
import { heatmapData, namedNumbers, sectionSeats, stageDrops, timelineData, type NamedNumber } from '../model/chart-data';

export interface AnswerTableProps {
  caption: string;
  table: AnalysisTable;
}

export function AnswerTable({ caption, table }: AnswerTableProps) {
  return (
    <div className="table-wrap table-scroll assistant-table">
      <table className="table dense">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th key={c.name} scope="col">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => {
                const column = table.columns[j]!;
                return <td key={column.name} className={column.type === 'NUMBER' ? 'num' : undefined}>{cellText(cell, unitOf(table, i, column))}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const percent = (ratio: number): string => `${(ratio * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`;

function Stats({ numbers }: { numbers: readonly NamedNumber[] }) {
  return (
    <dl className="assistant-stats">
      {numbers.map((n, i) => (
        <div key={i}>
          <dt className="t-xs muted">{n.name}</dt>
          <dd className="t-lg fw-b">{n.text}</dd>
        </div>
      ))}
    </dl>
  );
}

interface BarRow {
  name: string;
  text: string;
  ratio: number;
  note?: string;
}
function BarRows({ label, rows }: { label: string; rows: readonly BarRow[] }) {
  return (
    <ul className="assistant-bars" aria-label={label}>
      {rows.map((row, i) => (
        <li key={i}>
          <span className="row between" style={{ gap: 8 }}>
            <span className="t-sm">{row.name}</span>
            <span className="t-sm fw-b">
              {row.text}
              {row.note ? <span className="t-xs muted">{` ${row.note}`}</span> : null}
            </span>
          </span>
          <span className="assistant-bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(0, row.ratio * 100))}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Heatmap({ block, table }: { block: AnalysisBlock; table: AnalysisTable }) {
  const data = heatmapData(block, table);
  if (!data) return null;
  return (
    <div className="table-wrap table-scroll assistant-table">
      <table className="table dense assistant-heatmap">
        <caption className="sr-only">{block.title}. 진할수록 많습니다</caption>
        <thead>
          <tr>
            <th scope="col" />
            {data.times.map((time) => <th key={time} scope="col">{time}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.names.map((name, i) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {data.cells[i]!.map((cell, j) => (
                <td key={j} className="num" style={{ background: `color-mix(in srgb, var(--primary) ${Math.round(cell.strength * 45)}%, transparent)` }}>{cell.text}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface DrawingProps {
  block: AnalysisBlock;
  table: AnalysisTable;
}
function Drawing({ block, table }: DrawingProps) {
  const asTable = <AnswerTable caption={block.title} table={table} />;
  switch (block.template) {
    case 'stat':
    case 'summary': {
      const numbers = namedNumbers(block, table);
      return numbers ? <Stats numbers={numbers.slice(0, 4)} /> : asTable;
    }
    case 'bars': {
      const numbers = namedNumbers(block, table);
      if (!numbers) return asTable;
      const highest = Math.max(...numbers.map((n) => n.value ?? 0));
      return <BarRows label={block.title} rows={numbers.map((n) => ({ name: n.name, text: n.text, ratio: highest > 0 ? (n.value ?? 0) / highest : 0 }))} />;
    }
    case 'funnel': {
      const steps = stageDrops(block, table);
      return steps ? <BarRows label={block.title} rows={steps.map((s) => ({ name: s.name, text: s.text, ratio: s.share, ...(s.kept === null ? {} : { note: `앞 단계의 ${percent(s.kept)}` }) }))} /> : asTable;
    }
    case 'sections': {
      const sections = sectionSeats(block, table);
      return sections ? <BarRows label={block.title} rows={sections.map((s) => ({ name: s.name, text: `${s.sold.toLocaleString('ko-KR')}석`, ratio: s.ratio, note: `전체 ${s.total.toLocaleString('ko-KR')}석의 ${percent(s.ratio)}` }))} /> : asTable;
    }
    case 'timeline': {
      const data = timelineData(block, table);
      if (!data) return asTable;
      const [from, to] = [data.labels[0], data.labels.at(-1)];
      return <TimeSeriesChart framed={false} title={block.title} labels={data.labels} series={data.series} unit={data.unit} labelHeader="때" summary={`${block.title}. ${from}부터 ${to}까지 ${data.series.map((s) => s.label).join(', ')}의 흐름`} />;
    }
    case 'heatmap':
      return <Heatmap block={block} table={table} />;
    // 새 그림이 생긴 서버를 옛 화면이 만나도 표로는 볼 수 있다
    default:
      return asTable;
  }
}

export interface AnswerBlockProps {
  block: AnalysisBlock;
  table: AnalysisTable;
}

export function AnswerBlock({ block, table }: AnswerBlockProps) {
  const hasOwnTitle = block.template === 'timeline';
  return (
    <figure className="assistant-block">
      {hasOwnTitle ? null : <figcaption className="t-sm fw-b">{block.title}</figcaption>}
      <Drawing block={block} table={table} />
      {block.points.length > 0 ? (
        <ul className="assistant-points t-sm">
          {block.points.map((point, i) => <li key={i}>{point}</li>)}
        </ul>
      ) : null}
    </figure>
  );
}
