// SCR-046 승인 업무 연결 화면(F-06-3 GAT-290·GAT-300, F-07-2 AC-07·AC-08, d5 §7.7, transfer-refund §7.2, settlement §9).
// 생성 클라이언트의 목록·상세·승인·반려·철회·세션 읽기만 쓴다. 승인 값은 브라우저 저장소에 남기지 않는다.
// 계약 조건 변경(CONTRACT_TERMS_CHANGE)은 현재 값↔바꿀 값을 보이고, 요청자가 아닌 commander만 재인증(CMP-064) 뒤 승인·반려한다.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { ensureConsoleApi } from '@/shared/api';
import { restrictionApproveBody, restrictionDecisionOf, restrictionErrorOf, restrictionRejectIssue, restrictionSummaryOf } from '../model/booking-restriction';
import { approvalBodyOf, cardActionsOf, decisionFailureOf, rejectionBodyOf } from '../model/contract-approval';
import { approvalPageOf, approvalViewOf, canAct, errorOf, evidenceOf, ifMatchOf, quorumLabel, type Actor, type ApprovalView } from '../model/live';
import { BookingRestrictionActions } from './BookingRestrictionActions';
import { BookingRestrictionCard } from './BookingRestrictionCard';
import { ApprovalCard } from './cards';
import { ContractApprovalActions } from './ContractApprovalActions';
import { FraudApprovalPage } from './FraudApprovalPage';

const ops = () => import('@peaket/api-client/endpoints/ops');
const problemOf = (e: unknown): unknown => (typeof e === 'object' && e !== null && 'problem' in e ? (e as { problem?: unknown }).problem : e);
const isContract = (view: ApprovalView | null): boolean => view?.kind === 'CONTRACT_TERMS_CHANGE';

export function ConnectedPage() {
  const params = useParams();
  const [sp] = useSearchParams();
  // 새 경로(/cs/approvals/:approvalId)와 옛 링크(?approvalId=)를 모두 받는다.
  const approvalId = params.approvalId ?? sp.get('approvalId') ?? '';
  const [items, setItems] = useState<ApprovalView[]>([]);
  const [view, setView] = useState<ApprovalView | null>(null);
  const [actor, setActor] = useState<Actor | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [token, setToken] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [reauthOpen, setReauthOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const version = view?.version ?? null;

  const load = useCallback(async () => {
    if (!ensureConsoleApi()) {
      setNotice({ tone: 'bad', text: '운영 API 주소가 없습니다' });
      return;
    }
    try {
      const { getMyOpsAuthSession } = await ops();
      const session = await getMyOpsAuthSession();
      const me = session.data as { adminAccountId?: string; role?: string };
      setActor(me.adminAccountId && me.role ? { accountId: me.adminAccountId, role: me.role } : null);
      if (approvalId) {
        const { getOpsApprovalRequest } = await ops();
        const one = await getOpsApprovalRequest(approvalId);
        setView(approvalViewOf(one.data));
      } else {
        const { listOpsApprovalRequests } = await ops();
        const page = await listOpsApprovalRequests({ limit: 100 });
        setItems(approvalPageOf(page.data).items);
      }
    } catch (e) {
      setNotice({ tone: 'bad', text: errorOf(problemOf(e), (e as { status?: number }).status ?? 0).text });
    }
  }, [approvalId]);

  useEffect(() => {
    void load();
  }, [load]);

  const permissions = useMemo(() => (view && actor ? canAct(view, actor) : { approve: false, reject: false, withdraw: false }), [view, actor]);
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

  const approve = async (reauthToken?: string) => {
    if (!view) return;
    const contract = isContract(view);
    if (restriction) {
      // 예매 제한은 cs_lead만, 서버 canApprove가 참이고 열린 상태일 때만 확인한다(ADR-0422 결정 4).
      if (!restrictionDecision.approve) return;
      if (!reauthToken) {
        setReauthOpen(true);
        return;
      }
    } else if (contract) {
      if (!view.contractTerms) return;
      if (!cardActionsOf(view, sessionLike).canApprove) return;
      if (!reauthToken) {
        setReauthOpen(true);
        return;
      }
    } else if (!canAct(view, actor ?? { accountId: '', role: '' }).approve) {
      return;
    }
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestApproval } = await ops();
      // 생성 클라이언트가 모든 승인 경로에 If-Match(읽은 응답의 판)를 요구한다. 서버 계약 승인은 판을 보지 않지만
      // 화면은 다른 승인 종류와 같은 방식으로 ETag 판을 싣는다(1은 서버가 version을 싣지 않을 때의 기본값).
      const headers: Record<string, string> = {
        ...(ifMatchOf(version) ? { 'If-Match': ifMatchOf(version)! } : {}),
        ...(restriction ? { 'X-Reauth-Token': reauthToken ?? '' } : { 'X-Reauth-Token': contract ? reauthToken! : token }),
      };
      const body = restriction ? restrictionApproveBody(reason) : contract ? approvalBodyOf(reason) : { ...(reason.trim() ? { reason: reason.slice(0, 1000) } : {}) };
      const out = await createOpsApprovalRequestApproval(view.approvalId, body, { headers: headers as HeadersInit });
      setView(approvalViewOf(out.data));
      setReauthOpen(false);
      const done = restriction
        ? restriction.branch === 'APPEAL'
          ? '소명을 받아들였습니다. 두 곳에 반영되면 완료됩니다.'
          : '확인했습니다. 두 곳에 반영되면 완료됩니다.'
        : contract
          ? '계약 조건 변경을 승인했습니다. 승인 뒤 판매 승인을 받는 공연부터 바뀐 값이 적용됩니다.'
          : '승인했습니다';
      setNotice({ tone: 'ok', text: done });
    } catch (e) {
      setReauthOpen(false);
      if (restriction) {
        const mapped = restrictionErrorOf(problemOf(e), (e as { status?: number }).status ?? 0);
        setNotice({ tone: 'bad', text: mapped.text });
        // 409(이미 처리·만료)·412(먼저 고침)는 서버 상태가 바뀌었으므로 다시 읽는다.
        if (mapped.kind === 'stale' || mapped.kind === 'not-pending' || mapped.kind === 'expired') await load();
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
    } else {
      if (!canAct(view, actor ?? { accountId: '', role: '' }).reject) return;
      if (!reason.trim()) {
        setNotice({ tone: 'bad', text: '반려 사유를 적어 주세요' });
        return;
      }
      body = { reason: reason.slice(0, 2000) };
      headers = { 'If-Match': ifMatchOf(version) ?? '"1"', 'X-Reauth-Token': token };
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsApprovalRequestRejection } = await ops();
      const out = await createOpsApprovalRequestRejection(view.approvalId, body, { headers: headers as HeadersInit });
      setView(approvalViewOf(out.data));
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
      if (restriction) {
        const mapped = restrictionErrorOf(problemOf(e), (e as { status?: number }).status ?? 0);
        setNotice({ tone: 'bad', text: mapped.text });
        if (mapped.kind === 'stale' || mapped.kind === 'not-pending' || mapped.kind === 'expired') await load();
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
    const a = canAct(view, actor ?? { accountId: '', role: '' });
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
      setView(approvalViewOf(out.data));
      setNotice({ tone: 'ok', text: '철회했습니다' });
    } catch (e) {
      setNotice({ tone: 'bad', text: errorOf(problemOf(e), (e as { status?: number }).status ?? 0).text });
    } finally {
      setBusy(false);
    }
  };

  // 승인·반려 재인증은 d5 §7.7 ④의 대화상자(act APPROVAL) 하나를 두 분기가 함께 쓴다. 토큰은 화면 상태에만 둔다.
  const reauthDialog = <ReauthDialog open={reauthOpen} act="APPROVAL" onClose={() => setReauthOpen(false)} onDone={(t) => void approve(t)} />;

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
      {notice ? <p role="status">{notice.text}</p> : null}
      {view ? (
        <>
          {!restriction ? (
            <>
              <p>{quorumLabel(view.requiredApprovals)}</p>
              <p>{evidenceOf(view)}</p>
              <ApprovalCard view={view} />
            </>
          ) : (
            <BookingRestrictionCard view={view} summary={restriction} />
          )}
          {!restriction ? (
            contractActions ? (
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
                <label>
                  사유
                  <textarea maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value.slice(0, 2000))} />
                </label>
                <label>
                  재인증 토큰
                  <input value={token} onChange={(e) => setToken(e.target.value)} />
                </label>
                <button type="button" disabled={busy || !permissions.approve} onClick={() => void approve()}>
                  승인
                </button>
                <button type="button" disabled={busy || !permissions.reject} onClick={() => void reject()}>
                  반려
                </button>
                <button type="button" disabled={busy || !permissions.withdraw} onClick={() => void withdraw()}>
                  철회
                </button>
              </>
            )
          ) : (
            <BookingRestrictionActions
              summary={restriction}
              decision={restrictionDecision}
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
      ) : (
        <ul>
          {items.map((row) => (
            <li key={row.approvalId}>
              <a href={`/cs/approvals/${row.approvalId}`}>{row.approvalId}</a>
              <ApprovalCard view={row} />
            </li>
          ))}
        </ul>
      )}
      {reauthDialog}
    </main>
  );
}
