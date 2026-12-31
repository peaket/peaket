// 리포트 한 절의 틀과 표. 표는 좁은 화면에서 옆으로 민다.
import type { ReactNode } from 'react';
import { AskAboutButton } from '@/widgets/analysis-assistant';

export interface SectionFrameProps {
  id: string;
  title: string;
  hint?: string;
  children: ReactNode;
}

export function SectionFrame({ id, title, hint, children }: SectionFrameProps) {
  return (
    <section className="widget" aria-labelledby={id}>
      <div className="widget-head wrap">
        <h2 className="t-sm fw-b" id={id}>
          {title}
        </h2>
        {hint ? <span className="t-xs muted">{hint}</span> : null}
        <AskAboutButton title={title} />
      </div>
      <div className="widget-body">{children}</div>
    </section>
  );
}

export interface NumberTableProps {
  caption: string;
  head: readonly string[];
  /** 첫 칸은 줄의 이름이다 */
  rows: readonly (readonly ReactNode[])[];
}

export function NumberTable({ caption, head, rows }: NumberTableProps) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, ...cells], i) => (
            <tr key={i}>
              <th scope="row">{name}</th>
              {cells.map((cell, j) => (
                <td key={j} className="num">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
