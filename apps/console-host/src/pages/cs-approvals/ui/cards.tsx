// SCR-046 승인 업무 종류별 카드(F-06-3 GAT-290·GAT-300, d5 §7.7, settlement §9). 공통 줄은 ApprovalFacts가 그리고, 여기는 종류마다 다른 것만 둔다.
import { consoleRoleLabel } from '@peaket/ds/console-roles';
import { Link } from 'react-router';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { restrictionSummaryOf } from '../model/booking-restriction';
import { contractRowsOf } from '../model/contract-approval';
import { adjustmentReasonLabel, payeeDigestOf, reclaimAppealStatus, statementStatusLabel, type ApprovalKind, type ApprovalView, type ReclaimAppealView, type SettlementBrief, type SettlementBriefState } from '../model/live';
import { briefAllowsAdjustment } from '../model/settlement-adjustment';
import { ApprovalFacts, won } from './ApprovalFacts';
import { BookingRestrictionCard } from './BookingRestrictionCard';
import { PaymentOpsCard } from './PaymentOpsCard';

/** 승인하면 무엇이 일어나는지(transfer-refund §7.2) */
const NOTES: Partial<Record<ApprovalKind, string>> = {
  SYSTEM_FAULT_REFUND: '승인하면 공제 없이 남은 금액을 모두 환급합니다. 입장이 시작된 뒤면 입장 기록을 마감한 다음 환급합니다.',
  DISCRETIONARY_WAIVER: '승인하면 면제분만 더 환급합니다. 티켓은 취소하지 않습니다.',
  MINOR_CONTRACT_CANCEL: '승인하면 계약을 취소하고 공제 없이 전액 환급합니다. 생년월일과 본인확인 정보는 보이지 않습니다.',
};

function ReclaimAppealSummary({ appeal }: { appeal: ReclaimAppealView }) {
  return (
    <section className="card-flat pad col" style={{ gap: 6 }} aria-label="받은 분 소명">
      <h4 className="t-sm fw-b">받은 분 소명</h4>
      <p className="t-sm">{reclaimAppealStatus(appeal)}</p>
      {appeal.noticeSent && appeal.dueAt ? <p className="t-xs muted">소명 기한 {kstDateTime(appeal.dueAt)}</p> : null}
      {appeal.submittedAt ? <p className="t-xs muted">낸 때 {kstDateTime(appeal.submittedAt)}</p> : null}
      {appeal.body ? (
        <blockquote className="t-sm" style={{ whiteSpace: 'pre-wrap' }}>
          {appeal.body}
        </blockquote>
      ) : null}
      {appeal.bodyUnavailable ? (
        <p className="t-sm tx-danger" role="alert">
          소명 글을 지금 읽지 못했습니다. 다시 불러와 읽은 뒤 승인해 주세요
        </p>
      ) : null}
    </section>
  );
}

function TransferReclaimCard({ view }: { view: ApprovalView }) {
  return (
    <>
      <ApprovalFacts view={view} note="승인하면 표가 결제한 분에게 돌아갑니다. 소명 기한이 지난 뒤부터 입장이 시작되기 전까지만 승인할 수 있습니다." />
      {view.reclaimAppeal ? <ReclaimAppealSummary appeal={view.reclaimAppeal} /> : null}
    </>
  );
}

/** 지급 대상이 바뀌었는지는 화면이 알 수 없다. 승인할 때 payment-svc가 이 값을 다시 대조하고, 다르면 거절한다(settlement §5.1) */
function PayoutBatchCard({ view }: { view: ApprovalView }) {
  const digest = payeeDigestOf(view);
  return (
    <>
      <ApprovalFacts view={view} note="승인하면 파트너에게 지급이 나갑니다. 묶음에 든 정산서와 지급일은 정산 지급 화면에서 확인해 주세요." amountLabel="지급 합계">
        <dt>지급 대상 지문</dt>
        <dd title={digest ?? undefined}>{digest ? `${digest.slice(0, 8)}…${digest.slice(-8)}` : '지문 없음'}</dd>
      </ApprovalFacts>
      <p className="t-xs muted">받는 분이나 계좌가 요청 뒤에 바뀌면 이 지문이 달라져 승인되지 않습니다.</p>
      <Link className="btn btn-outline btn-sm" to="/settlements" style={{ alignSelf: 'flex-start' }}>
        정산 지급 열기
      </Link>
    </>
  );
}

/** 무엇으로 바뀌는지 모른 채 승인하지 않게 바뀔 역할을 먼저 보인다(POL-038 ⑨) */
function RoleChangeCard({ view }: { view: ApprovalView }) {
  const isGrant = view.requestedRole === 'commander';
  return (
    <ApprovalFacts view={view} target={<StaffName accountId={view.targetRef} />} note="승인하면 대상 계정의 역할이 바로 바뀝니다.">
      <dt>바뀔 역할</dt>
      <dd className="fw-b">{view.requestedRole === null ? '읽지 못했습니다' : isGrant ? '총괄 책임자 권한을 줍니다' : `총괄 책임자 권한을 거두고 ${consoleRoleLabel(view.requestedRole) ?? '다른 역할'}로 바꿉니다`}</dd>
    </ApprovalFacts>
  );
}

/** 정산서 수기 조정. 승인의 근거인 그 정산서의 금액 항목 여섯 줄을 함께 보인다. 결제사·계좌·묶음·대사 제외 결제는 그리지 않는다 */
export function SettlementAdjustmentCard({
  view,
  brief = null,
  briefState = 'idle',
  onReloadBrief,
}: {
  view: ApprovalView;
  brief?: SettlementBrief | null;
  briefState?: SettlementBriefState;
  onReloadBrief?: (() => void) | undefined;
}) {
  // 브리프가 이 카드의 정산서와 다르면 그리지 않는다(다른 정산서 금액으로 승인·요청하는 것을 막는 두 번째 가드)
  const mismatched = brief !== null && brief.statementId !== view.targetRef;
  const shownBrief = mismatched ? null : brief;
  const shownState = mismatched && briefState === 'ready' ? 'error' : briefState;
  const gate = shownBrief ? briefAllowsAdjustment(shownBrief) : null;
  return (
    <>
      <ApprovalFacts view={view} note="승인하면 정산서의 지급액이 이 금액만큼 바뀝니다. +는 지급 늘림, −는 줄임입니다." amountLabel="조정 금액" reason={adjustmentReasonLabel(view.reasonCode)} />
      {shownBrief ? (
        <>
          <p className="t-sm">
            정산서 상태 <span className="badge">{statementStatusLabel(shownBrief.status)}</span>
          </p>
          <div className="table-wrap">
            <table className="table dense">
              <caption className="sr-only">정산서의 금액 항목</caption>
              <tbody>
                <tr>
                  <th scope="row">판매 대금</th>
                  <td>{won(shownBrief.grossAmount)}</td>
                </tr>
                <tr>
                  <th scope="row">환급</th>
                  <td>{won(shownBrief.refundAmount)}</td>
                </tr>
                <tr>
                  <th scope="row">중개수수료</th>
                  <td>{won(shownBrief.commissionAmount)}</td>
                </tr>
                <tr>
                  <th scope="row">수수료 부가세</th>
                  <td>{won(shownBrief.commissionVat)}</td>
                </tr>
                <tr>
                  <th scope="row">상계</th>
                  <td>{won(shownBrief.offsetAmount)}</td>
                </tr>
                <tr>
                  <th scope="row">지급액</th>
                  <td>{won(shownBrief.payoutAmount)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {gate && !gate.allowed ? (
            <p className="t-sm" role="status">
              {gate.text}
            </p>
          ) : null}
        </>
      ) : shownState === 'loading' ? (
        <p className="t-sm muted" role="status">
          정산서를 불러오는 중…
        </p>
      ) : shownState === 'error' ? (
        <div className="banner banner-danger" role="alert">
          <span className="banner-body">정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.</span>
          {onReloadBrief ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={onReloadBrief}>
              정산서 다시 불러오기
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** 계약 조건 변경: 현재 값과 바꿀 값을 나란히 보인다(AC-07, d5 §7.7) */
export function ContractTermsCard({ view }: { view: ApprovalView }) {
  const rows = view.contractTerms ? contractRowsOf(view.contractTerms) : null;
  return (
    <>
      <ApprovalFacts
        view={view}
        note="바뀐 값은 승인 뒤 판매 승인을 받는 공연부터 쓰고, 판매 승인 때 회차에 고정됩니다."
        target={
          <Link className="link" to={`/partners/${view.targetRef}`}>
            파트너사 열기
          </Link>
        }
      />
      {rows ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">계약 조건의 지금 값과 바꿀 값</caption>
            <thead>
              <tr>
                <th scope="col">항목</th>
                <th scope="col">지금 값</th>
                <th scope="col">바꿀 값</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  <td>{r.current}</td>
                  <td className={r.changed ? 'fw-b' : 'muted'}>{r.changed ? r.requested : '그대로'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="t-sm tx-danger" role="alert">
          계약 조건 값을 읽지 못했습니다. 목록을 새로 고친 뒤 다시 확인해 주세요.
        </p>
      )}
    </>
  );
}

export function ApprovalCard({ view }: { view: ApprovalView }) {
  switch (view.kind) {
    case 'TRANSFER_RECLAIM':
      return <TransferReclaimCard view={view} />;
    case 'PAYOUT_BATCH':
      return <PayoutBatchCard view={view} />;
    case 'COMMANDER_ROLE_CHANGE':
      return <RoleChangeCard view={view} />;
    case 'PAYMENT_REFUND_RESEND':
    case 'PAYMENT_LEDGER_CORRECTION':
      return <PaymentOpsCard view={view} />;
    case 'CONTRACT_TERMS_CHANGE':
      return <ContractTermsCard view={view} />;
    case 'BOOKING_RESTRICTION': {
      const summary = restrictionSummaryOf(view);
      return summary ? <BookingRestrictionCard view={view} summary={summary} /> : <ApprovalFacts view={view} />;
    }
    default:
      return <ApprovalFacts view={view} {...(NOTES[view.kind] ? { note: NOTES[view.kind] } : {})} />;
  }
}
