// SCR-046 승인 업무 연결 화면(F-06-3 GAT-290·GAT-300, F-07-2 AC-07·AC-08, d5 §7.7, transfer-refund §7.2, settlement §9).
// 생성 클라이언트의 목록·상세·승인·반려·철회·세션 읽기만 쓴다. 승인 값은 브라우저 저장소에 남기지 않는다.
// 계약 조건 변경(CONTRACT_TERMS_CHANGE)은 현재 값↔바꿀 값을 보이고, 요청자가 아닌 commander만 재인증(CMP-064) 뒤 승인·반려한다.
// 정산서 수기 조정(SETTLEMENT_ADJUSTMENT)은 targetRef로 승인 브리프(금액 항목)를 읽고, 브리프 없이는 승인하지 않는다.
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { approvalAnswered, approvalQuery, approvalsChanged, approvalsQuery } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { promotersChanged } from '@/shared/api/promoters-query';
import { useOpsSession } from '@/shared/api/session-query';
import { OUTCOME_UNKNOWN_TEXT } from '@/shared/api/write-outcome';
import { restrictionApproveBody, restrictionDecisionOf, restrictionErrorOf, restrictionRejectIssue, restrictionSummaryOf } from '../model/booking-restriction';
import { approvalBodyOf, cardActionsOf, decisionFailureOf, rejectionBodyOf } from '../model/contract-approval';
import { paymentOpsActionsOf, paymentToolProblemOf } from '../model/payment-tools';
import {
  adjustmentApproveWhy,
  approvalPageOf,
  approvalReauthText,
  approvalViewOf,
  canAct,
  errorOf,
  evidenceOf,
  ifMatchOf,
  quorumLabel,
  settlementBriefOf,
  type Actor,
  type ApprovalView,
  type SettlementBriefState,
} from '../model/live';
import { settlementBriefQuery } from '../model/settlement-brief-query';
import { BookingRestrictionActions } from './BookingRestrictionActions';
import { BookingRestrictionCard } from './BookingRestrictionCard';
import { ApprovalCard, SettlementAdjustmentCard } from './cards';
import { ContractApprovalActions } from './ContractApprovalActions';
import { FraudApprovalPage } from './FraudApprovalPage';
import { PaymentOpsCard } from './PaymentOpsCard';
import { PaymentToolsPanel } from './PaymentToolsPanel';
import { SettlementAdjustmentForm } from './SettlementAdjustmentForm';

const ops = () => import('@peaket/api-client/endpoints/ops');
const problemOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'problem' in e ? (e as { problem?: unknown }).problem : e);
const isContract = (view: ApprovalView | null): boolean => view?.kind === 'CONTRACT_TERMS_CHANGE';
const isSettlementAdjustment = (view: ApprovalView | null): boolean => view?.kind === 'SETTLEMENT_ADJUSTMENT';
const isPaymentOps = (view: ApprovalView | null): boolean =>
  view?.kind === 'PAYMENT_REFUND_RESEND' || view?.kind === 'PAYMENT_LEDGER_CORRECTION';
/** 서버가 답하지 않았다(연결 끊김·시간 초과). 이미 처리했을 수 있다 */
const isUnheard = (e: unknown): boolean => failureOf(e).status === 0;
const slugOfProblem = (problem: unknown): string => {
  if (typeof problem !== 'object' || problem === null) return '';
  const type = (problem as { type?: unknown }).type;
  return typeof type === 'string' ? (type.split('/').pop() ?? '') : '';
};

export function ConnectedPage() {
  const params = useParams();
  const [sp] = useSearchParams();
  // 새 경로(/cs/approvals/:approvalId)와 옛 링크(?approvalId=)를 모두 받는다.
  const approvalId = params.approvalId ?? sp.get('approvalId') ?? '';
  const client = useQueryClient();
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? session.session : null;
  const actor = useMemo<Actor | null>(() => (me?.adminAccountId ? { accountId: me.adminAccountId, role: me.role } : null), [me]);
  const detailRead = useQuery({ ...approvalQuery(approvalId), enabled: approvalId !== '' && opsApiAvailable() });
  const listRead = useQuery({ ...approvalsQuery({ limit: 100 }), enabled: approvalId === '' && opsApiAvailable() });
  const view = useMemo<ApprovalView | null>(() => (detailRead.data ? approvalViewOf(detailRead.data) : null), [detailRead.data]);
  const items = useMemo<ApprovalView[]>(() => approvalPageOf(listRead.data).items, [listRead.data]);
  const loadError = detailRead.error ?? listRead.error;
  const loadNotice = !opsApiAvailable() ? '운영 API 주소가 없습니다' : loadError ? errorOf(problemOf(loadError), failureOf(loadError).status).text : null;
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [reauthOpen, setReauthOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const version = view?.version ?? null;

  // 정산 조정 승인 브리프(F-06-3 S3). SETTLEMENT_ADJUSTMENT 상세에서만 targetRef로 읽는다. 정산서마다 따로 든 값이라 다른 승인의 금액이 남지 않고,
  // 다시 읽는 동안과 읽지 못한 뒤에는 앞서 받은 금액도 보이지 않는다. 실패는 카드가 문구와 [다시 불러오기]로 보인다(서버 detail 원문은 싣지 않는다)
  const briefTarget = isSettlementAdjustment(view) ? (view?.targetRef ?? '') : null;
  const briefRead = useQuery({ ...settlementBriefQuery(briefTarget ?? ''), enabled: Boolean(briefTarget) });
  const parsedBrief = briefRead.isSuccess && !briefRead.isFetching ? settlementBriefOf(briefRead.data) : null;
  const brief = parsedBrief?.statementId === briefTarget ? parsedBrief : null;
  const briefState: SettlementBriefState = briefTarget === null ? 'idle' : briefRead.isFetching ? 'loading' : brief ? 'ready' : 'error';

  const loadBrief = () => briefRead.refetch();

  /** 지금 상태를 다시 읽는다(상세와 목록, 셸의 승인 수) */
  const load = () => approvalsChanged(client);
  const tellUnheard = async () => {
    setNotice({ tone: 'bad', text: OUTCOME_UNKNOWN_TEXT });
    await load();
  };

  const permissions = useMemo(() => (view && actor ? canAct(view, actor) : { approve: false, reject: false, withdraw: false }), [view, actor]);
  const paymentActions = useMemo(
    () => (view && actor && isPaymentOps(view) ? paymentOpsActionsOf(view, actor) : { approve: false, reject: false, withdraw: false }),
    [view, actor],
  );
  // 카드 모델은 세션 응답 모양(adminAccountId)을 보므로 Actor(accountId)를 옮겨 넘긴다(요청자 본인 판정, AC-07)
  const sessionLike = useMemo(() => (actor ? { adminAccountId: actor.accountId, role: actor.role } : null), [actor]);
  // 계약 조건 변경은 서버 canApprove와 지금 세션 역할·요청자 본인을 함께 본다(AC-07). 다른 종류는 각자 화면이 맡는다
  const contractActions = useMemo(() => {
    if (!isContract(view) || !view) return null;
    // 값을 읽지 못한 요청은 승인·반려하지 않는다(무엇을 바꾸는지 보이지 않으면 판정할 수 없다)
    if (!view.contractTerms) return { canApprove: false, canReject: false, reason: '계약 조건 값을 읽지 못해 승인할 수 없습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.' };
    return cardActionsOf(view, sessionLike);
  }, [view, sessionLike]);
  // 예매 제한(BOOKING_RESTRICTION)은 전용 카드·판단 판을 쓴다(계획 F-06-4-console §2.1). 두 갈래 밖이면 null이라 generic으로 돌아간다.
  const restriction = useMemo(() => restrictionSummaryOf(view), [view]);
  const restrictionDecision = useMemo(
    () => (view && actor ? restrictionDecisionOf(view, actor) : { approve: false, reject: false, withdraw: false }),
    [view, actor],
  );
  // 브리프가 지금 승인 업무의 정산서(targetRef)와 같고 다 읽혔을 때만 승인한다(다른 ID의 금액으로 승인 금지, IR-02)
  const briefMatchesTarget = briefState === 'ready' && brief !== null && view !== null && brief.statementId === view.targetRef;

  const approve = async (reauthToken?: string) => {
    if (!view) return;
    const contract = isContract(view);
    const settlement = isSettlementAdjustment(view);
    const paymentOps = isPaymentOps(view);
    if (restriction) {
      // 예매 제한은 cs_lead만, 서버 canApprove가 참이고 열린 상태일 때만 확인한다(ADR-0422 결정 4).
      if (!restrictionDecision.approve) return;
    } else if (contract) {
      if (!view.contractTerms) return;
      if (!cardActionsOf(view, sessionLike).canApprove) return;
    } else if (settlement) {
      // 브리프를 읽지 못했거나 다른 정산서의 브리프면 무엇을 승인하는지 보이지 않으므로 승인하지 않는다(화면·코드 안전장치)
      if (brief === null || briefState !== 'ready' || brief.statementId !== view.targetRef) return;
      if (!canAct(view, actor ?? { accountId: '', role: '' }).approve) return;
    } else if (paymentOps) {
      if (!paymentActions.approve) return;
    } else if (!canAct(view, actor ?? { accountId: '', role: '' }).approve) {
      return;
    }
    if (busy) return;
    // 모든 종류의 승인은 재인증 대화상자가 준 토큰으로만 보낸다(authz-matrix §6). 토큰이 없으면 대화상자를 먼저 연다
    if (!reauthToken) {
      setReauthOpen(true);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestApproval } = await ops();
      // 생성 클라이언트가 모든 승인 경로에 If-Match(읽은 응답의 판)를 요구한다. 서버 계약 승인은 판을 보지 않지만
      // 화면은 다른 승인 종류와 같은 방식으로 ETag 판을 싣는다(1은 서버가 version을 싣지 않을 때의 기본값).
      const headers: Record<string, string> = {
        ...(ifMatchOf(version) ? { 'If-Match': ifMatchOf(version)! } : {}),
        'X-Reauth-Token': reauthToken,
      };
      const body = restriction ? restrictionApproveBody(reason) : contract ? approvalBodyOf(reason) : { ...(reason.trim() ? { reason: reason.slice(0, 1000) } : {}) };
      const out = await createOpsApprovalRequestApproval(view.approvalId, body, { headers: headers as HeadersInit });
      const updated = approvalViewOf(out.data);
      approvalAnswered(client, view.approvalId, out.data);
      if (contract) void promotersChanged(client);
      setReauthOpen(false);
      // 승인 뒤 정산서 상태·금액을 다시 읽는다
      if (settlement && view.targetRef) await loadBrief();
      const done = restriction
        ? restriction.branch === 'APPEAL'
          ? '소명을 받아들였습니다. 두 곳에 반영되면 완료됩니다.'
          : '확인했습니다. 두 곳에 반영되면 완료됩니다.'
        : contract
          ? '계약 조건 변경을 승인했습니다. 승인 뒤 판매 승인을 받는 공연부터 바뀐 값이 적용됩니다.'
          : paymentOps && updated?.status === 'FAILED'
            ? '승인했지만 실행에 실패했습니다. 결과 코드를 확인하고 원인이 고쳐졌으면 다시 승인해 주세요.'
            : '승인했습니다';
      setNotice({ tone: 'ok', text: done });
    } catch (e) {
      setReauthOpen(false);
      if (isUnheard(e)) {
        await tellUnheard();
      } else if (restriction) {
        const mapped = restrictionErrorOf(problemOf(e), (e as { status?: number }).status ?? 0);
        setNotice({ tone: 'bad', text: mapped.text });
        // 409(이미 처리·만료)·412(먼저 고침)는 서버 상태가 바뀌었으므로 다시 읽는다.
        if (mapped.kind === 'stale' || mapped.kind === 'not-pending' || mapped.kind === 'expired') await load();
      } else if (paymentOps) {
        const status = (e as { status?: number }).status ?? 0;
        const problem = problemOf(e);
        const mapped = slugOfProblem(problem) === 'approval-not-pending' ? { text: '이미 처리된 승인입니다. 목록을 새로 고쳐 확인해 주세요.', reload: true } : paymentToolProblemOf(problem, status);
        setNotice({ tone: 'bad', text: mapped.text });
        if (mapped.reload) await load();
      } else {
        const failure = contract ? decisionFailureOf(e) : { text: errorOf(problemOf(e), (e as { status?: number }).status ?? 0).text, reload: false };
        setNotice({ tone: 'bad', text: failure.text });
        // 403(권한·재인증)은 서버 상태가 그대로다. 화면도 보던 값을 바꾸지 않는다(AC-08)
        if (failure.reload) await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!view) return;
    if (busy) return;
    const contract = isContract(view);
    const settlement = isSettlementAdjustment(view);
    const paymentOps = isPaymentOps(view);
    let body: { reason: string };
    let headers: Record<string, string>;
    if (restriction) {
      // 반려도 cs_lead만. 사유는 필수라 보내기 전에 검사하고, 반려에는 재인증을 요구하지 않는다(계획 §2.1).
      if (!restrictionDecision.reject) return;
      const issue = restrictionRejectIssue(rejectReason);
      if (issue) {
        setNotice({ tone: 'bad', text: issue });
        return;
      }
      body = { reason: rejectReason.trim() };
      headers = { 'If-Match': ifMatchOf(version) ?? '"1"' };
    } else if (contract) {
      if (!view.contractTerms) return;
      if (!cardActionsOf(view, sessionLike).canReject) return;
      const parsed = rejectionBodyOf(rejectReason);
      if (!parsed) {
        setNotice({ tone: 'bad', text: '반려 사유를 1~1,000자로 적어 주세요' });
        return;
      }
      body = parsed;
      headers = { 'If-Match': ifMatchOf(version) ?? '"1"' };
    } else if (paymentOps) {
      if (!paymentActions.reject) return;
      if (!reason.trim()) {
        setNotice({ tone: 'bad', text: '반려 사유를 적어 주세요' });
        return;
      }
      body = { reason: reason.trim().slice(0, 2000) };
      headers = { 'If-Match': ifMatchOf(version) ?? '"1"' };
    } else {
      if (!canAct(view, actor ?? { accountId: '', role: '' }).reject) return;
      if (!reason.trim()) {
        setNotice({ tone: 'bad', text: '반려 사유를 적어 주세요' });
        return;
      }
      body = { reason: reason.slice(0, 2000) };
      // 반려는 어느 종류도 서버가 재인증을 요구하지 않는다(ApprovalRouter.reject는 토큰을 받지 않는다)
      headers = { 'If-Match': ifMatchOf(version) ?? '"1"' };
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestRejection } = await ops();
      await createOpsApprovalRequestRejection(view.approvalId, body, { headers: headers as HeadersInit });
      // 반려의 답에는 본문이 없다(openapi). 바뀐 상태를 다시 읽는다
      await load();
      if (contract) void promotersChanged(client);
      // 반려 뒤 정산서 상태·금액을 다시 읽는다
      if (settlement && view.targetRef) await loadBrief();
      if (restriction) {
        setNotice({ tone: 'ok', text: '반려했습니다. 예매 제한은 바뀌지 않았습니다.' });
      } else if (contract) {
        setRejectOpen(false);
        setRejectReason('');
        setNotice({ tone: 'ok', text: '계약 조건 변경을 반려했습니다. 지금 값은 그대로입니다.' });
      } else {
        setNotice({ tone: 'ok', text: '반려했습니다' });
      }
    } catch (e) {
      if (isUnheard(e)) {
        await tellUnheard();
      } else if (restriction) {
        const mapped = restrictionErrorOf(problemOf(e), (e as { status?: number }).status ?? 0);
        setNotice({ tone: 'bad', text: mapped.text });
        if (mapped.kind === 'stale' || mapped.kind === 'not-pending' || mapped.kind === 'expired') await load();
      } else if (paymentOps) {
        const status = (e as { status?: number }).status ?? 0;
        const problem = problemOf(e);
        const mapped = slugOfProblem(problem) === 'approval-not-pending' ? { text: '이미 처리된 승인입니다. 목록을 새로 고쳐 확인해 주세요.', reload: true } : paymentToolProblemOf(problem, status);
        setNotice({ tone: 'bad', text: mapped.text });
        if (mapped.reload) await load();
      } else {
        const failure = contract ? decisionFailureOf(e) : { text: errorOf(problemOf(e), (e as { status?: number }).status ?? 0).text, reload: false };
        setNotice({ tone: 'bad', text: failure.text });
        if (failure.reload) await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (!view) return;
    // 서버(ApprovalRouter.withdraw)가 정산 조정과 결제 도구 철회를 받지 않으므로 화면도 철회를 끈다
    const a = isSettlementAdjustment(view) || isPaymentOps(view) ? { ...canAct(view, actor ?? { accountId: '', role: '' }), withdraw: false } : canAct(view, actor ?? { accountId: '', role: '' });
    if (!a.withdraw) return;
    if (busy) return;
    if (!reason.trim()) {
      setNotice({ tone: 'bad', text: '철회 사유를 적어 주세요' });
      return;
    }
    setBusy(true);
    try {
      const { createOpsApprovalRequestWithdrawal } = await ops();
      const out = await createOpsApprovalRequestWithdrawal(view.approvalId, { reason: reason.slice(0, 2000) }, { headers: { 'If-Match': ifMatchOf(version) } as HeadersInit });
      approvalAnswered(client, view.approvalId, out.data);
      setNotice({ tone: 'ok', text: '철회했습니다' });
    } catch (e) {
      if (isUnheard(e)) await tellUnheard();
      else setNotice({ tone: 'bad', text: errorOf(problemOf(e), (e as { status?: number }).status ?? 0).text });
    } finally {
      setBusy(false);
    }
  };

  // 승인·반려 재인증은 d5 §7.7 ④의 대화상자(act APPROVAL) 하나를 두 분기가 함께 쓴다. 토큰은 화면 상태에만 둔다.
  const reauthDialog = <ReauthDialog open={reauthOpen} act="APPROVAL" description={approvalReauthText(view?.kind)} onClose={() => setReauthOpen(false)} onDone={(t) => void approve(t)} />;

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
      {(notice ?? loadNotice) ? <p role="status">{notice?.text ?? loadNotice}</p> : null}
      {view ? (
        <>
          {!restriction ? (
            <>
              <p>{quorumLabel(view.requiredApprovals)}</p>
              <p>{evidenceOf(view)}</p>
              {isPaymentOps(view) ? (
                <PaymentOpsCard view={view} />
              ) : isSettlementAdjustment(view) ? (
                <SettlementAdjustmentCard
                  view={view}
                  brief={brief}
                  briefState={briefState}
                  onReloadBrief={view.targetRef ? () => void loadBrief() : undefined}
                />
              ) : (
                <ApprovalCard view={view} />
              )}
            </>
          ) : (
            <BookingRestrictionCard view={view} summary={restriction} />
          )}
          {!restriction ? (
            isPaymentOps(view) ? (
              <>
                <label>
                  반려 사유
                  <textarea maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 2000))} />
                </label>
                <button type="button" disabled={busy || !paymentActions.approve} aria-describedby="po-approve-why" onClick={() => void approve()}>
                  승인
                </button>
                <button type="button" disabled={busy || !paymentActions.reject} onClick={() => void reject()}>
                  반려
                </button>
                {view.status === 'FAILED' ? (
                  <p role="status">실행에 실패했습니다. 결과 코드를 확인한 뒤 원인이 고쳐졌으면 다시 승인하면 같은 승인으로 다시 실행합니다.</p>
                ) : null}
                {view.status === 'EXECUTING' ? <p role="status">실행 중입니다. 다시 승인하면 실행 결과만 다시 확인합니다.</p> : null}
                {view.status === 'DONE' ? <p role="status">이미 처리된 승인입니다. 다시 승인할 수 없습니다.</p> : null}
                <p id="po-approve-why" className="t-xs muted">
                  승인하면 재인증 창이 열립니다. 반려는 사유를 적어야 합니다.
                </p>
              </>
            ) : isSettlementAdjustment(view) ? (
              <>
                <label>
                  반려 사유
                  <textarea maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 2000))} />
                </label>
                <button
                  type="button"
                  disabled={busy || !permissions.approve || !briefMatchesTarget}
                  aria-describedby="sa-approve-why"
                  onClick={() => void approve()}
                >
                  승인
                </button>
                <button type="button" disabled={busy || !permissions.reject} onClick={() => void reject()}>
                  반려
                </button>
                <p id="sa-approve-why" className="t-xs muted">
                  {adjustmentApproveWhy(view, actor, briefMatchesTarget)}
                </p>
              </>
            ) : contractActions ? (
              <>
                <ContractApprovalActions
                  actions={contractActions}
                  busy={busy}
                  reason={reason}
                  onReason={setReason}
                  rejectOpen={rejectOpen}
                  rejectReason={rejectReason}
                  onRejectReason={setRejectReason}
                  onApprove={() => void approve()}
                  onToggleReject={() => setRejectOpen((v) => !v)}
                  onReject={() => void reject()}
                  rejectReady={rejectionBodyOf(rejectReason) !== undefined}
                />
                {permissions.withdraw ? (
                  <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                    <button className="btn btn-outline" type="button" onClick={() => void withdraw()} disabled={busy || !reason.trim()}>
                      요청 철회
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <label className="field" style={{ maxWidth: 640 }}>
                  <span className="label">사유</span>
                  <textarea className="textarea" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 2000))} aria-describedby="ap-act-why" />
                </label>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button className="btn btn-primary" type="button" disabled={busy || !permissions.approve} aria-describedby="ap-act-why" onClick={() => void approve()}>
                    승인
                  </button>
                  <button className="btn btn-outline" type="button" disabled={busy || !permissions.reject} aria-describedby="ap-act-why" onClick={() => void reject()}>
                    반려
                  </button>
                  <button className="btn btn-outline" type="button" disabled={busy || !permissions.withdraw} aria-describedby="ap-act-why" onClick={() => void withdraw()}>
                    요청 철회
                  </button>
                </div>
                <p id="ap-act-why" className="t-xs muted">
                  승인하면 재인증 창이 열립니다. 반려와 철회는 사유를 적어야 합니다.
                </p>
              </>
            )
          ) : (
            <BookingRestrictionActions
              summary={restriction}
              decision={restrictionDecision}
              ownRequest={view?.status === 'PENDING_APPROVAL' && view.requestedBy?.adminAccountId === actor?.accountId}
              role={actor?.role ?? ''}
              busy={busy}
              reason={reason}
              rejectReason={rejectReason}
              rejectReady={restrictionRejectIssue(rejectReason) === null}
              onReason={setReason}
              onRejectReason={setRejectReason}
              onApprove={() => void approve()}
              onReject={() => void reject()}
            />
          )}
        </>
      ) : approvalId ? (
        detailRead.isPending ? <p role="status">승인 업무를 불러오는 중…</p> : null
      ) : (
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
      )}
      {reauthDialog}
    </main>
  );
}
