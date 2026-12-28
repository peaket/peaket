'use client';
// SCR-024 등록 규칙 목록(d5 §6.7, §3.9): 데스크톱·태블릿은 표, 휴대폰은 카드(보기만).
import { Button } from '@peaket/ds/Button';
import { kstStamp } from '@/shared/lib/kst';
import { isFormRule, summaryOf } from '../../model/form';
import type { RuleState } from '../../model/rule-state';
import type { RuleItem } from '../../model/use-policy-rules';

export interface RuleListProps {
  items: readonly RuleItem[];
  selectedId: number | null;
  stateOf: (item: RuleItem) => RuleState;
  gradeName: (gradeId: string) => string;
  onNew: () => void;
  onPick: (item: RuleItem) => void;
  onRemove: (item: RuleItem) => void;
}

const EMPTY = '등록한 규칙이 없습니다';

/** 조건 요약. 폼으로 고칠 수 없는 규칙은 요약에 다 담기지 않는 조건이 있다고 알린다 */
function summaryLine({ rule }: RuleItem, gradeName: (gradeId: string) => string): string {
  const summary = summaryOf(rule, gradeName);
  const period = rule.during ? `${kstStamp(rule.during.from)}부터${rule.during.to ? ` ${kstStamp(rule.during.to)}까지` : ''}` : null;
  return [summary, period, isFormRule(rule) ? null : '그 밖의 조건 있음'].filter(Boolean).join(' · ');
}

export function RuleList({ items, selectedId, stateOf, gradeName, onNew, onPick, onRemove }: RuleListProps) {
  const rows = items.map((item) => ({ item, name: item.rule.name, summary: summaryLine(item, gradeName), state: stateOf(item) }));
  return (
    <>
      <div className="row between" style={{ padding: '16px 16px 12px' }}>
        <h2 className="t-md fw-b" id="h-live-rules">
          등록 규칙
        </h2>
        <Button className="max-md:hidden" variant="outline" size="sm" onClick={onNew}>
          새 규칙
        </Button>
      </div>
      <div className="table-wrap table-scroll mx-4 max-md:hidden" role="region" aria-label="등록 규칙 표" tabIndex={0}>
        <table className="table dense">
          <caption className="sr-only">등록 규칙 {rows.length}개의 이름, 조건 요약, 상태, 지우기</caption>
          <thead>
            <tr>
              <th scope="col">규칙 이름</th>
              <th scope="col">조건 요약</th>
              <th scope="col">상태</th>
              <th scope="col">
                <span className="sr-only">지우기</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="muted">
                  {EMPTY}
                </td>
              </tr>
            ) : null}
            {rows.map(({ item, name, summary, state }) => (
              <tr key={item.id} className={item.id === selectedId ? 'is-selected' : undefined}>
                <td className="fw-b">
                  <button className="link-more" type="button" aria-pressed={item.id === selectedId} onClick={() => onPick(item)}>
                    {name}
                  </button>
                </td>
                <td>{summary}</td>
                <td>
                  <span className={state.badge}>{state.label}</span>
                </td>
                <td className="r">
                  <Button variant="text" size="sm" aria-label={`${name} 지우기`} onClick={() => onRemove(item)}>
                    지우기
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="col md:hidden" style={{ gap: 8, padding: '0 16px 16px' }} aria-label="등록 규칙 목록">
        {rows.length === 0 ? <li className="t-sm muted">{EMPTY}</li> : null}
        {rows.map(({ item, name, summary, state }) => (
          <li key={item.id} className="card-flat pad col" style={{ gap: 4 }}>
            <span className="fw-b">{name}</span>
            <span className="t-sm muted">{summary}</span>
            <span className={state.badge} style={{ alignSelf: 'flex-start' }}>
              {state.label}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
