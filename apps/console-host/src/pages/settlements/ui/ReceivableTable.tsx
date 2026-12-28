// SCR-049 ⑤ 미수금 표(F-07-15-scr049, d5 §7.10·§3.9, settlement §7, ADR-0448).
// 서버 그리기로 읽히도록 배치(useLayout)는 안에서 쓰지 않고 props로 받는다. 받은 줄을 모두 그린다(8줄 자르기 없음).
// 상태별 단추는 OPEN이 보증으로 충당·청구, BILLED가 회수 기록·손실 처리이고, 유예 전·권한 밖은 숨기지 않고 막으며 이유를 보인다.
// 휴대폰 폭에서는 동작 단추 대신 안내 카드(d5 §3.9)를 두고 표는 읽기만 한다.
import type { ConsoleLayout, ConsoleRole } from '@peaket/ds/ConsoleShell';
import { PhoneScopeCard } from '@/shared/ui/PhoneScopeCard';
import {
  RECEIVABLE_ROLE_REASON,
  formatDayKst,
  receivableActions,
  receivableCauseLabel,
  receivablePartnerLabel,
  won,
  type ReceivableActionView,
  type ReceivableRow,
} from '../model/settlement-payout';

/** 단계 칸(d5 §7.10 ⑤ 줄: 상계 → 보증 → 청구 → 손실) */
const RECEIVABLE_STATUS_LABEL: Record<string, string> = {
  OPEN: '열림',
  OFFSET: '상계',
  GUARANTEE: '보증',
  BILLED: '청구',
  CLOSED: '닫힘',
  WRITTEN_OFF: '손실',
};

export interface ReceivableTableProps {
  rows: readonly ReceivableRow[];
  role: ConsoleRole | null | undefined;
  layout: ConsoleLayout;
  now: Date;
  onAction: (row: ReceivableRow, action: ReceivableActionView) => void;
  /** 다음 쪽 커서. null·빈 값이면 [더 보기]를 두지 않는다(끝은 nextCursor null로만 판정한다) */
  nextCursor?: string | null | undefined;
  moreBusy?: boolean | undefined;
  onMore?: (() => void) | undefined;
}

function ReceivableActions({ views, onAction, row }: { views: ReceivableActionView[]; onAction: ReceivableTableProps['onAction']; row: ReceivableRow }) {
  if (views.length === 0) return null;
  const roleBlocked = views.some((view) => view.reason === 'role');
  const dueBlocked = views.find((view) => view.reason === 'not-due' && view.dueAt);
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        {views.map((view) => (
          <button
            key={view.kind}
            className={`btn btn-outline btn-sm${view.kind === 'WRITE_OFF' ? ' btn-danger' : ''}`}
            type="button"
            disabled={view.disabled}
            onClick={() => onAction(row, view)}
          >
            {view.label}
          </button>
        ))}
      </div>
      {roleBlocked ? <span className="t-xs muted">{RECEIVABLE_ROLE_REASON}</span> : null}
      {dueBlocked?.dueAt ? <span className="t-xs muted">발생 30일이 지난 {formatDayKst(dueBlocked.dueAt)}부터 할 수 있습니다</span> : null}
    </div>
  );
}

export function ReceivableTable({ rows, role, layout, now, onAction, nextCursor, moreBusy, onMore }: ReceivableTableProps) {
  const phone = layout === 'phone';
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="table-wrap table-scroll">
        <table className="table dense">
          <caption className="sr-only">미수금 목록. 원인·파트너·발생일·남은 금액·단계·동작입니다</caption>
          <thead>
            <tr>
              <th scope="col">원인</th>
              <th scope="col">파트너</th>
              <th scope="col">발생일</th>
              <th scope="col" className="r">남은 금액</th>
              <th scope="col">단계</th>
              <th scope="col">동작</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const views = receivableActions(row, role, now);
              return (
                <tr key={row.receivableId}>
                  <td>{receivableCauseLabel(row.cause)}</td>
                  <td>{receivablePartnerLabel(row)}</td>
                  <td>{formatDayKst(row.createdAt)}</td>
                  <td className="r num">{won(row.remaining)}</td>
                  <td>{RECEIVABLE_STATUS_LABEL[row.status] ?? '확인 필요'}</td>
                  <td>{phone ? null : <ReceivableActions views={views} onAction={onAction} row={row} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* [더 보기]는 읽기라 휴대폰에서도 남긴다(d5 §3.9). 동작 단추 네 개만 휴대폰에서 없앤다. */}
      {nextCursor ? (
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn btn-outline btn-sm" type="button" disabled={moreBusy === true} onClick={onMore}>
            더 보기
          </button>
        </div>
      ) : null}
      {phone ? <PhoneScopeCard title="미수금 보증 충당·청구·회수·손실" /> : null}
    </div>
  );
}
