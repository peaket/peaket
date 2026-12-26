// SCR-046 승인 업무 연결 화면(F-06-3 GAT-290·GAT-300, F-07-2 AC-07·AC-08, d5 §7.7, transfer-refund §7.2, settlement §9).
// 이 파일은 목록과 상세를 읽어 놓기만 한다. 승인·반려·철회는 ApprovalDetail과 종류마다의 판단 판이 갖는다.
// 승인 값은 브라우저 저장소에 남기지 않는다.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { opsApiAvailable } from '@/shared/api';
import { approvalQuery, approvalsQuery } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { problemOf } from '../model/decision-failure';
import { approvalPageOf, approvalViewOf, errorOf, type Actor, type ApprovalView } from '../model/live';
import { ApprovalDetail } from './ApprovalDetail';
import { ApprovalCard } from './cards';
import { FraudApprovalPage } from './FraudApprovalPage';
import { PaymentToolsPanel } from './PaymentToolsPanel';
import { SettlementAdjustmentForm } from './SettlementAdjustmentForm';

function loadNoticeOf(error: unknown): string | null {
  if (!opsApiAvailable()) return '운영 API 주소가 없습니다';
  return error ? errorOf(problemOf(error), failureOf(error).status).text : null;
}

export function ConnectedPage() {
  const params = useParams();
  const [sp] = useSearchParams();
  // 새 경로(/cs/approvals/:approvalId)와 옛 링크(?approvalId=)를 모두 받는다.
  const approvalId = params.approvalId ?? sp.get('approvalId') ?? '';
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? session.session : null;
  const actor: Actor | null = me?.adminAccountId ? { accountId: me.adminAccountId, role: me.role } : null;
  const detailRead = useQuery({ ...approvalQuery(approvalId), enabled: approvalId !== '' && opsApiAvailable() });
  const listRead = useQuery({ ...approvalsQuery({ limit: 100 }), enabled: approvalId === '' && opsApiAvailable() });
  const view = useMemo<ApprovalView | null>(() => (detailRead.data ? approvalViewOf(detailRead.data) : null), [detailRead.data]);
  const items = useMemo<ApprovalView[]>(() => approvalPageOf(listRead.data).items, [listRead.data]);
  const loadNotice = loadNoticeOf(detailRead.error ?? listRead.error);

  // 부정 예매 조치는 사건 요약·대상 줄이기·판단 이유가 따로 필요해 F-04-15 화면을 그대로 쓴다.
  if (view?.kind === 'FRAUD_ACTION') return <FraudApprovalPage approvalId={view.approvalId} />;

  return (
    <main className="cs-approvals">
      <h1>승인 업무</h1>
      <p>
        판매 중지·재개 승인은 운영 명령 화면에서 합니다.{' '}
        <Link to="/commands?state=PENDING_APPROVAL" style={{ textDecoration: 'underline' }}>
          운영 명령 승인 열기
        </Link>
      </p>
      {!view && loadNotice ? <p role="status">{loadNotice}</p> : null}
      {view ? (
        // 다른 승인 업무를 열면 새로 연다: 앞 업무에 적던 사유와 열린 재인증 창이 다음 업무에 남지 않는다
        <ApprovalDetail key={view.approvalId} view={view} actor={actor} loadNotice={loadNotice} />
      ) : null}
      {approvalId !== '' && detailRead.isPending ? <p role="status">승인 업무를 불러오는 중…</p> : null}
      {approvalId === '' ? (
        <>
          {/* 정산서 수기 조정 요청은 목록 화면에서 cs_lead에게만 보인다(settlement §9) */}
          {actor?.role === 'cs_lead' ? <SettlementAdjustmentForm /> : null}
          {/* 운영 결제 도구는 목록 화면에서 operator·commander에게만 보인다(ADR-0477 결정 6) */}
          {actor?.role === 'operator' || actor?.role === 'commander' ? <PaymentToolsPanel /> : null}
          {/* 요청 카드 목록: 휴대폰 1열·태블릿 이상 2열(GAT-340, d5 §7.7 SCR-046, app/styles.css) */}
          <ul className="cs-approvals-list" data-cs-two-col>
            {items.map((row) => (
              <li key={row.approvalId}>
                <a href={`/cs/approvals/${row.approvalId}`}>{row.approvalId}</a>
                <ApprovalCard view={row} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </main>
  );
}
