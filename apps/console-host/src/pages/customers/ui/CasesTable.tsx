// SCR-066 문의·건 탭.
import { Link } from 'react-router';
import { kindLabel } from '@/entities/cs-case/kind-label';
import { caseStatusLabel, dueStateLabel, kstDateTime, type FanCase } from '@/features/fan-desk';
import type { FanList } from '../model/use-fan-history';
import { ListMore, ListStatus } from './ListNotes';

export function CasesTable({ list }: { list: FanList<FanCase> }) {
  const { state } = list;
  return (
    <>
      <ListStatus state={state} emptyText="문의·건이 없습니다" />
      {state.kind === 'ready' && state.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">팬이 당사자인 문의·CS 처리함 건</caption>
            <thead>
              <tr>
                <th scope="col">종류</th>
                <th scope="col">상태</th>
                <th scope="col">기한</th>
                <th scope="col">접수</th>
                <th scope="col" />
              </tr>
            </thead>
            <tbody>
              {state.items.map((c) => (
                <tr key={c.caseId}>
                  <td>{kindLabel(c.kind)}</td>
                  <td>{caseStatusLabel(c.status)}</td>
                  <td className="t-xs">{dueStateLabel(c.dueState)}</td>
                  <td className="t-xs">{kstDateTime(c.createdAt)}</td>
                  <td>
                    <Link className="btn btn-outline btn-sm" to={`/cs/inbox/${c.caseId}`}>
                      건 열기
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <ListMore list={list} />
    </>
  );
}
