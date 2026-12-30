'use client';
// SCR-037 배정 명단(닉네임·역할·상태·권한 유효 시간·스캔 수·예외 통과 수)과 줄마다의 [재발송]·[권한 해제]. 태블릿·데스크톱은 표, 휴대폰은 카드다.
import type { StaffRow } from '../model/live';
import type { StaffActions } from '../model/use-staff-actions';

const STATUS_BADGE: Record<string, string> = {
  '초대 중': 'badge badge-warning',
  수락: 'badge badge-success',
  해제: 'badge badge-danger',
  종료: 'badge',
  만료: 'badge',
};

function Badge({ status }: { status: string }) {
  return <span className={STATUS_BADGE[status] ?? 'badge'}>{status}</span>;
}

type RowWrites = Pick<StaffActions, 'busy' | 'resend' | 'askRevoke'>;

function RowActions({ row, actions, gap, size }: { row: StaffRow; actions: RowWrites; gap: number; size: 'btn-sm' | 'grow' }) {
  const isLocked = actions.busy !== null;
  return (
    <div className="row" style={{ gap }}>
      {row.canResend ? (
        <button className={`btn btn-outline ${size}`} type="button" disabled={isLocked} onClick={() => void actions.resend(row)}>
          재발송
        </button>
      ) : null}
      {row.canRevoke ? (
        <button className={`btn btn-danger-outline ${size}`} type="button" disabled={isLocked} aria-haspopup="dialog" onClick={() => actions.askRevoke(row)}>
          권한 해제
        </button>
      ) : null}
    </div>
  );
}

/** 매표 담당이 판 기록. 취소나 다시 뽑기가 잦으면 살펴보라고 알린다. 까닭이 있을 수 있어 잘못이라고 적지 않는다 */
function WalkupSales({ sales }: { sales: NonNullable<StaffRow['sales']> }) {
  return (
    <span className="col t-sm muted" style={{ gap: 4 }}>
      {sales.text}
      {sales.needsReview ? <span className="badge badge-warning" style={{ alignSelf: 'flex-start' }}>취소·다시 뽑기 확인 필요</span> : null}
    </span>
  );
}

export function StaffRoster({ rows, actions }: { rows: readonly StaffRow[]; actions: RowWrites }) {
  return (
    <>
      <div className="table-wrap table-scroll max-md:hidden">
        <table className="table dense">
          <caption className="sr-only">현장 스태프 배정 명단(닉네임·역할·상태·권한 유효 시간·스캔 수·예외 통과 수)</caption>
          <thead>
            <tr>
              <th scope="col">닉네임</th>
              <th scope="col">역할</th>
              <th scope="col">상태</th>
              <th scope="col">권한 유효 시간</th>
              <th scope="col" className="r">
                스캔 수
              </th>
              <th scope="col" className="r">
                예외 통과 수
              </th>
              <th scope="col">관리</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={r.nickname ? 'fw-b' : 'muted'}>{r.nickname ?? '수락 전'}</td>
                <td>
                  {r.role}
                  {r.sales ? <WalkupSales sales={r.sales} /> : null}
                </td>
                <td>
                  <Badge status={r.status} />
                </td>
                <td className="num">{r.validity || '—'}</td>
                <td className="r num">{r.counts?.scans.toLocaleString('ko-KR') ?? '—'}</td>
                <td className="r num">{r.counts?.overrides.toLocaleString('ko-KR') ?? '—'}</td>
                <td>
                  <RowActions row={r} actions={actions} gap={6} size="btn-sm" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="col md:hidden" style={{ gap: 8 }}>
        {rows.map((r) => (
          <li key={r.id} className="card col" style={{ padding: 14, gap: 8 }}>
            <div className="row between" style={{ gap: 8 }}>
              <span className={r.nickname ? 't-md fw-b' : 't-md muted'}>{r.nickname ?? '수락 전'}</span>
              <Badge status={r.status} />
            </div>
            <p className="t-sm muted">
              {r.role} · {r.validity || '유효 시간 없음'}
            </p>
            {r.counts ? (
              <p className="t-sm muted">
                스캔 {r.counts.scans.toLocaleString('ko-KR')}건 · 예외 통과 {r.counts.overrides.toLocaleString('ko-KR')}건
              </p>
            ) : null}
            {r.sales ? <WalkupSales sales={r.sales} /> : null}
            <RowActions row={r} actions={actions} gap={8} size="grow" />
          </li>
        ))}
      </ul>
    </>
  );
}
