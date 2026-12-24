// F-04-15 SCR-071 사건 작업대 운영 연결(동결 로컬, LCH-310).
// 실제 사건·그래프·소명·조치·증거 API만 부르고, IP 원문은 화면 상태에만 둔다.
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '@peaket/api-client';
import { ensureConsoleApi } from '@/shared/api';
import { Overlay } from '@/shared/ui/Overlay';
import {
  actionDefaults,
  actionRequestBody,
  actionTargets,
  appealConfirmText,
  appealDefaults,
  appealNoticeText,
  appealResultText,
  clearanceBody,
  exportBody,
  exportContentType,
  exportFilename,
  exportIssue,
  fromLocalInput,
  holdChangeBody,
  holdChangeIssue,
  holdEndRequestBody,
  holdEndIssue,
  investigationsProblem,
  lockText,
  mapCaseDetail,
  mapGraph,
  nodeText,
  REASON_OPTIONS,
  reasonText,
  revealableNodeIds,
  statusText,
  toLocalInput,
  validateActionRequest,
  validateAppealRequest,
  validateClearance,
  validateIpReveal,
  workbenchProblem,
  type ActionRequestInput,
  type AppealRequestInput,
  type CaseDetail,
  type GraphView,
} from '../model/investigation-case';

type RevealedIp = { nodeId: string; ip: string };
type BundleDetail = { bundleId: string; data: Record<string, unknown> };
type Decision = 'ACCEPTED' | 'REJECTED';

export function ConnectedPage() {
  const { caseId = '' } = useParams();
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [graph, setGraph] = useState<GraphView | null>(null);
  const [bundles, setBundles] = useState<Record<string, unknown>[]>([]);
  const [bundleDetail, setBundleDetail] = useState<BundleDetail | null>(null);
  const [screen, setScreen] = useState<'loading' | 'ready' | 'forbidden' | 'config' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [graphNotice, setGraphNotice] = useState('');
  const [revealed, setRevealed] = useState<RevealedIp[] | null>(null);
  const [revealReason, setRevealReason] = useState('');
  const [selectedIp, setSelectedIp] = useState<string[]>([]);
  /** 증거 묶음마다 적는 칸: 보존 근거·자료 요청 번호·바꿀 보존 이유 */
  const [bundleInput, setBundleInput] = useState<Record<string, { basis?: string; dataRequestId?: string; holdReason?: 'DISPUTE' | 'INVESTIGATION' }>>({});
  const [bundleReason, setBundleReason] = useState('');
  const [busy, setBusy] = useState(false);
  /** 소명 요청 확인 대화상자의 입력(null이면 닫힘) */
  const [appeal, setAppeal] = useState<(AppealRequestInput & { lockExpiresAt: string; cancelUnavailable: boolean }) | null>(null);
  const [appealError, setAppealError] = useState<string | null>(null);
  const [fraudAction, setFraudAction] = useState<ActionRequestInput['fraudAction']>('CANCEL_TICKETS');
  const [actionAccounts, setActionAccounts] = useState<string[] | null>(null);
  const [restrictionEnd, setRestrictionEnd] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [opinion, setOpinion] = useState('');
  const [removal, setRemoval] = useState<string[]>([]);
  const [appealDecision, setAppealDecision] = useState<Record<string, Decision>>({});
  const [objectionDecision, setObjectionDecision] = useState<Record<string, Decision>>({});

  /**
   * 사건·그래프·증거 묶음을 읽는다. 사건 본문이 없으면 화면을 그리지 않고,
   * 그래프는 실패해도 그 자리에 안내만 남기고 나머지를 그린다.
   */
  const load = useCallback(async () => {
    if (!ensureConsoleApi()) {
      setScreen('config');
      return;
    }
    setScreen((s) => (s === 'ready' ? s : 'loading'));
    try {
      const [{ getOpsFraudCase, getOpsFraudCaseGraph, listOpsEvidenceBundles }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const [caseResult, graphResult] = await Promise.allSettled([getOpsFraudCase(caseId), getOpsFraudCaseGraph(caseId)]);
      if (caseResult.status === 'rejected') throw caseResult.reason;
      const mapped = mapCaseDetail(caseResult.value.data as unknown as Record<string, unknown>);
      setDetail(mapped);
      setOpinion(mapped.investigatorOpinion ?? '');
      if (graphResult.status === 'fulfilled') {
        setGraph(mapGraph(graphResult.value.data as unknown as Record<string, unknown>));
        setGraphNotice('');
      } else {
        setGraph(null);
        setGraphNotice(workbenchProblem(graphResult.reason));
      }
      if (mapped.eventId) {
        const b = await listOpsEvidenceBundles({ eventId: mapped.eventId, limit: 100 });
        setBundles((b.data.items as unknown as Record<string, unknown>[]).filter((x) => x.caseId === caseId));
      }
      setScreen('ready');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setScreen('forbidden');
      else {
        setMessage(workbenchProblem(e));
        setScreen('error');
      }
    }
  }, [caseId]);

  useEffect(() => {
    void load();
    setRevealed(null);
    return () => setRevealed(null);
  }, [load]);

  const openReveal = async () => {
    const issue = validateIpReveal({ nodeIds: selectedIp, reason: revealReason });
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsFraudCaseIpReveal }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await createOpsFraudCaseIpReveal(caseId, { nodeIds: selectedIp, reason: revealReason } as never);
      const items = ((r.data as unknown as { items?: RevealedIp[] }).items ?? []) as RevealedIp[];
      setRevealed(items.map((x) => ({ nodeId: x.nodeId, ip: x.ip })));
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  /**
   * 사건 고치기(메모·조사관 의견·구성원 제외·소명/이의 판단). 바꾼 칸만 본문에 싣고,
   * If-Match에 읽은 판(version)을 붙여 다른 사람이 먼저 고친 경우를 서버가 거절하게 한다.
   */
  const savePatch = async () => {
    if (!detail) return;
    const body: Record<string, unknown> = {};
    if (note.trim() !== '') body.note = note.trim();
    if (opinion !== (detail.investigatorOpinion ?? '')) body.investigatorOpinion = opinion;
    if (removal.length > 0) body.removeMembers = removal.map((accountId) => ({ accountId, reason: note.trim() || '조사관 제외' }));
    const appeals = Object.entries(appealDecision).map(([accountId, decision]) => ({ accountId, decision, reason: note.trim() || '소명 판단' }));
    const objections = Object.entries(objectionDecision).map(([accountId, decision]) => ({ accountId, decision, reason: note.trim() || '이의 판단' }));
    if (appeals.length > 0) body.appealDecisions = appeals;
    if (objections.length > 0) body.objectionDecisions = objections;
    if (Object.keys(body).length === 0) {
      setMessage('바꿀 내용을 적어 주세요');
      return;
    }
    try {
      const [{ updateOpsFraudCase }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await updateOpsFraudCase(caseId, body as never, { headers: { 'if-match': `"${detail.version}"`, 'idempotency-key': crypto.randomUUID() } } as never);
      setRemoval([]);
      setAppealDecision({});
      setObjectionDecision({});
      setNote('');
      await load();
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  /** 쓰기 하나를 보내고 다시 읽는다. 처리 중에는 다른 단추를 막아 같은 요청이 두 번 나가지 않게 한다 */
  const act = async (work: () => Promise<void>, done: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      await work();
      await load();
      setMessage(done);
      return true;
    } catch (e) {
      setMessage(workbenchProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // 소명 요청은 표 양도를 바로 잠그고 팬에게 알리므로 확인 대화상자를 거친다(d5 §7.19).
  // 사건 상세에는 입장 시작 시각이 없어 entryOpensAtMs는 null로 두고 그 조건은 서버 판정에 맡긴다
  const openAppeal = () => {
    if (!detail) return;
    setAppealError(null);
    setAppeal(appealDefaults(detail, { nowMs: Date.now(), entryOpensAtMs: null }));
  };

  const requestAppeal = async () => {
    if (!detail || !appeal) return;
    const cancelDeadlineMs = Date.parse(detail.cancelDeadlineAt);
    const issue = validateAppealRequest(detail, appeal, { nowMs: Date.now(), entryOpensAtMs: null, cancelDeadlineMs: appeal.cancelUnavailable ? Number.POSITIVE_INFINITY : cancelDeadlineMs });
    if (issue) {
      setAppealError(issue);
      return;
    }
    const sent = await act(async () => {
      const [{ createOpsFraudCaseAppealRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseAppealRequest(caseId, { accountIds: [...appeal.accountIds], reasonCategories: [...appeal.reasonCategories], dueAt: appeal.dueAt } as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    }, '소명을 요청하고 양도를 잠갔습니다.');
    if (sent) setAppeal(null);
    else setAppealError('소명을 요청하지 못했습니다. 화면 위 안내를 확인해 주세요');
  };

  /** 조치 요청(표 취소·이용 제한 걸기·풀기). 승인 업무가 생기고 다른 승인자가 확인해야 실행된다 */
  const requestAction = async () => {
    if (!detail) return;
    const targets = actionAccounts ?? actionTargets(detail, fraudAction);
    if (targets.length === 0) {
      setMessage(fraudAction === 'LIFT_RESTRICTION' ? '대상 계정을 하나 이상 골라 주세요' : '소명이 불인정됐거나 기한이 지난 계정이 없어 조치를 요청할 수 없습니다');
      return;
    }
    const input: ActionRequestInput = {
      fraudAction,
      accountIds: targets,
      reason,
      ...(fraudAction === 'RESTRICT' ? { restrictionEndsAt: fromLocalInput(restrictionEnd) || actionDefaults(detail, { nowMs: Date.now() }).restrictionEndsAt! } : {}),
    };
    const issue = validateActionRequest(detail, input, { nowMs: Date.now(), cancelDeadlineMs: Date.parse(detail.cancelDeadlineAt) });
    if (issue) {
      setMessage(issue);
      return;
    }
    await act(async () => {
      const [{ createOpsFraudCaseActionRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseActionRequest(caseId, actionRequestBody(input) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    }, '조치를 요청했습니다. 다른 승인자가 승인 업무에서 확인해야 실행됩니다.');
  };

  const closeCase = async () => {
    const issue = validateClearance({ reason, outcomeLabel: 'HUMAN' });
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsFraudCaseClearance }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseClearance(caseId, clearanceBody({ reason, outcomeLabel: 'HUMAN' }) as never, { headers: { 'if-match': `"${detail?.version ?? 1}"`, 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  const makeBundle = async () => {
    try {
      const [{ createOpsFraudCaseEvidenceBundle }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseEvidenceBundle(caseId, { reason: reason || '사건 조치 근거' } as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  const openBundle = async (bundleId: string) => {
    try {
      const [{ getOpsEvidenceBundle }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await getOpsEvidenceBundle(bundleId);
      setBundleDetail({ bundleId, data: r.data as unknown as Record<string, unknown> });
    } catch (e) {
      setMessage(workbenchProblem(e));
    }
  };

  /**
   * 증거 묶음 내보내기. 기관 제출(AUTHORITY)은 그 묶음 칸에 적은 자료 요청 번호가 있어야 하고, 서버가 준
   * Content-Disposition의 파일 이름을 먼저 쓴다(없으면 종류별 이름). blob을 만들어 브라우저 내려받기로 넘긴다.
   */
  const exportBundle = async (bundleId: string, kind: 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT') => {
    const dataRequestId = kind === 'AUTHORITY' ? bundleInput[bundleId]?.dataRequestId?.trim() || undefined : undefined;
    const issue = exportIssue(kind, bundleReason, dataRequestId);
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsEvidenceBundleExport }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await createOpsEvidenceBundleExport(bundleId, exportBody(kind, bundleReason, dataRequestId) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      const headers = r.headers as Headers;
      const disposition = headers.get('content-disposition');
      const data = r.data as unknown;
      const documentId = typeof data === 'object' && data !== null ? String((data as Record<string, unknown>).documentId ?? '') : '';
      const filename = exportFilename(kind, { 'content-disposition': disposition ?? undefined }, caseId, documentId || undefined);
      const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data)], { type: exportContentType(kind) });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setMessage(`${filename} 내려받기를 시작했습니다`);
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  /** 보존 이유 바꾸기(이의 기간 → 분쟁·수사, 한 번). 상태 판정은 서버가 다시 한다 */
  const changeHold = async (b: Record<string, unknown>) => {
    const bundleId = String(b.bundleId);
    const { basis = '', holdReason = 'DISPUTE' } = bundleInput[bundleId] ?? {};
    const issue = holdChangeIssue({ holdReason: String(b.holdReason), status: String(b.status) }, holdReason, basis);
    if (issue) {
      setMessage(issue);
      return;
    }
    const ok = await act(async () => {
      const [{ createOpsEvidenceBundleHoldChange }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsEvidenceBundleHoldChange(bundleId, holdChangeBody(holdReason, basis) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    }, '보존 이유를 바꿨습니다.');
    if (ok) editBundle(bundleId, { basis: '' });
  };

  const requestHoldEnd = async (b: Record<string, unknown>) => {
    const bundleId = String(b.bundleId);
    const basis = bundleInput[bundleId]?.basis ?? '';
    const issue = holdEndIssue({ holdReason: String(b.holdReason), status: String(b.status), holdEndRequest: b.holdEndRequest ?? null }, basis);
    if (issue) {
      setMessage(issue);
      return;
    }
    const ok = await act(async () => {
      const [{ createOpsEvidenceBundleHoldEndRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsEvidenceBundleHoldEndRequest(bundleId, holdEndRequestBody(basis) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    }, '보존 끝을 요청했습니다. 다른 사람이 확인해야 끝납니다.');
    if (ok) editBundle(bundleId, { basis: '' });
  };

  const editBundle = (bundleId: string, patch: { basis?: string; dataRequestId?: string; holdReason?: 'DISPUTE' | 'INVESTIGATION' }) => setBundleInput((prev) => ({ ...prev, [bundleId]: { ...prev[bundleId], ...patch } }));

  if (screen === 'config') return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (screen === 'forbidden') {
    return (
      <section className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-sm muted">부정 거래 조사관 지정이 있는 commander·cs_lead만 엽니다. 지정은 commander가 계정·세션에서 합니다.</p>
      </section>
    );
  }
  if (screen === 'loading') return <p className="state">불러오는 중입니다</p>;
  if (!detail) return <p className="state">{message || '사건을 찾을 수 없습니다'}</p>;

  const ipNodes = (graph?.nodes ?? []).filter((n) => n.kind === 'IP');
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>사건 작업대</h1>
        <p className="t-sm">{detail.caseId} · {statusText(detail.status)} · {reasonText(detail.reasonCategory)}</p>
        {detail.transferLocked ? <p className="banner banner-warning">양도 잠금 · {lockText(detail.members[0]?.lockExpiresAt ?? null, true)}</p> : null}
      </div>
      {message ? <p className="banner banner-warning" role="alert">{message}</p> : null}
      <section className="widget">
        <h2 className="t-sm fw-b">묶음 요약</h2>
        <p>{detail.accountCount}계정 · {detail.ticketCount}장 · 소명 {detail.appealOutcome}</p>
        <p className="t-sm muted">{detail.investigatorOpinion ?? '조사관 의견 없음'}</p>
      </section>

      <section className="widget">
        <h2 className="t-sm fw-b">연결 그래프</h2>
        {graphNotice ? <p className="banner banner-warning">{graphNotice}</p> : null}
        <p className="t-sm">{graph ? `${graph.nodes.length}개 점 · ${graph.edges.length}개 선${graph.truncated ? ' · 묶음을 나눠 보세요' : ''}` : '그래프 없음'}</p>
        <ul className="col" style={{ gap: 4 }}>
          {ipNodes.map((n) => (
            <li key={n.nodeId} className="row" style={{ gap: 8 }}>
              <label className="check-row">
                <input className="cb" type="checkbox" checked={selectedIp.includes(n.nodeId)} onChange={(e) => setSelectedIp((xs) => (e.target.checked ? [...xs, n.nodeId] : xs.filter((x) => x !== n.nodeId)))} />
                {nodeText(n)}
              </label>
            </li>
          ))}
        </ul>
        {revealed !== null && revealed.length > 0 ? (
          <div className="col" style={{ gap: 6 }}>
            <ul className="col" style={{ gap: 4 }}>
              {revealed.map((x) => <li key={x.nodeId} className="mono">{x.nodeId} · {x.ip}</li>)}
            </ul>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setRevealed(null)}>원문 숨기기</button>
          </div>
        ) : (
          <div className="col" style={{ gap: 6 }}>
            <input className="input" value={revealReason} onChange={(e) => setRevealReason(e.target.value)} placeholder="IP 원문을 여는 사유" aria-label="IP 원문 사유" />
            <button className="btn btn-secondary btn-sm" type="button" onClick={() => void openReveal()}>IP 원문 열기</button>
          </div>
        )}
        <p className="t-xs muted">{revealableNodeIds(graph ?? { nodes: [], edges: [], truncated: false }).length}개 IP 점</p>
      </section>

      <section className="widget">
        <h2 className="t-sm fw-b">계정과 사건 기록</h2>
        <ul className="col" style={{ gap: 8 }}>
          {detail.members.map((m) => (
            <li key={m.accountId} className="card-flat pad col" style={{ gap: 4 }}>
              <span>{m.label} · 표 {m.ticketCount}장 · 소명 {appealResultText(m.appealResult)} · 이의 {m.appealResult === 'REJECTED' ? '기각' : '-'}</span>
              <span className="t-xs muted">추가 {m.addedBy}{m.removed ? ' · 제외됨' : ''}</span>
              {m.appealResult === 'NOT_REQUESTED' ? null : <span className="t-xs muted">{appealNoticeText(m)}</span>}
              {!m.removed ? (
                <label className="check-row">
                  <input className="cb" type="checkbox" checked={removal.includes(m.accountId)} onChange={(e) => setRemoval((xs) => (e.target.checked ? [...xs, m.accountId] : xs.filter((x) => x !== m.accountId)))} />
                  이 계정 빼기
                </label>
              ) : null}
              {m.appealResult === 'SUBMITTED' || m.appealResult === 'PENDING' ? (
                <select className="input input-sm" value={appealDecision[m.accountId] ?? ''} onChange={(e) => setAppealDecision((xs) => ({ ...xs, [m.accountId]: e.target.value as Decision }))} aria-label={`${m.label} 소명 판단`}>
                  <option value="">소명 판단 안 함</option>
                  <option value="ACCEPTED">인정</option>
                  <option value="REJECTED">불인정</option>
                </select>
              ) : null}
              <select className="input input-sm" value={objectionDecision[m.accountId] ?? ''} onChange={(e) => setObjectionDecision((xs) => ({ ...xs, [m.accountId]: e.target.value as Decision }))} aria-label={`${m.label} 이의 판단`}>
                <option value="">이의 판단 안 함</option>
                <option value="ACCEPTED">인정</option>
                <option value="REJECTED">기각</option>
              </select>
            </li>
          ))}
        </ul>
        <div className="col" style={{ gap: 8 }}>
          <textarea className="textarea" value={opinion} onChange={(e) => setOpinion(e.target.value)} aria-label="조사관 의견" />
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="메모·판단 이유" aria-label="사건 메모" />
          <button className="btn btn-primary" type="button" onClick={() => void savePatch()}>사건 고치기</button>
        </div>
        <ul className="col" style={{ gap: 4 }}>
          {detail.events.map((e) => (
            <li key={e.seq} className="t-xs">{e.seq}. {e.kind} · {e.actorId ?? '시스템'} · {e.note ?? ''} · {e.occurredAt}</li>
          ))}
        </ul>
      </section>

      <section className="widget">
        <h2 className="t-sm fw-b">소명·조치</h2>
        <div className="col" style={{ gap: 8 }}>
          <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="메모·사유" />
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-secondary" type="button" disabled={busy || (detail.status !== 'INVESTIGATING' && detail.status !== 'APPEAL_PENDING')} onClick={openAppeal}>소명 요청</button>
            <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void closeCase()}>정상 종료</button>
          </div>
          <div className="card-flat pad col" style={{ gap: 8 }}>
            <label className="field">
              <span className="label">조치 종류</span>
              <select className="input" value={fraudAction} onChange={(e) => { setFraudAction(e.target.value as ActionRequestInput['fraudAction']); setActionAccounts(null); }}>
                <option value="CANCEL_TICKETS">표 취소와 환급</option>
                <option value="RESTRICT">이용 제한 걸기</option>
                <option value="LIFT_RESTRICTION">이용 제한 풀기</option>
              </select>
            </label>
            {fraudAction === 'RESTRICT' ? (
              <label className="field">
                <span className="label">이용 제한 끝(비우면 1년 뒤)</span>
                <input className="input" type="datetime-local" value={restrictionEnd} onChange={(e) => setRestrictionEnd(e.target.value)} />
              </label>
            ) : null}
            <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
              <legend className="label">대상 계정</legend>
              {detail.members.filter((m) => !m.removed).map((m) => {
                const allowed = actionTargets(detail, fraudAction).includes(m.accountId);
                const chosen = actionAccounts ?? actionTargets(detail, fraudAction);
                return (
                  <label key={m.accountId} className="check-row t-sm">
                    <input className="cb" type="checkbox" disabled={!allowed || busy} checked={allowed && chosen.includes(m.accountId)} onChange={(e) => setActionAccounts(e.target.checked ? [...chosen, m.accountId] : chosen.filter((x) => x !== m.accountId))} />
                    {m.label} · 표 {m.ticketCount}장 · 소명 {appealResultText(m.appealResult)}
                  </label>
                );
              })}
            </fieldset>
            <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void requestAction()}>조치 요청</button>
            <p className="t-xs muted">조치는 다른 승인자가 확인해야 실행됩니다. 표 취소와 이용 제한은 소명이 불인정됐거나, 소명 요청이 전달되고 기한이 지난 계정만 고를 수 있습니다.</p>
          </div>
          <p className="t-xs muted">사유 {reason.length}자</p>
        </div>
      </section>

      <section className="widget">
        <h2 className="t-sm fw-b">증거 묶음</h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void makeBundle()}>증거 묶음 만들기</button>
        {bundles.length > 0 ? (
          <label className="field">
            <span className="label">내보내기 사유(필수)</span>
            <input className="input" maxLength={1000} value={bundleReason} onChange={(e) => setBundleReason(e.target.value)} />
          </label>
        ) : null}
        <ul className="col" style={{ gap: 8 }}>
          {bundles.map((b) => (
            <li key={String(b.bundleId)} className="card-flat pad col" style={{ gap: 6 }}>
              <span className="mono t-xs">{String(b.bundleId)} · {String(b.status)} · {String(b.holdReason)}</span>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => void openBundle(String(b.bundleId))}>묶음 열기</button>
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => void exportBundle(String(b.bundleId), 'COMPLAINT')}>고소·고발용 요약</button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => void exportBundle(String(b.bundleId), 'PROMOTER')}>기획사 보고(회차 집계)</button>
              </div>
              <div className="row wrap" style={{ gap: 6, alignItems: 'flex-end' }}>
                <label className="field grow">
                  <span className="label">자료 요청 번호(기관 제출에 필수)</span>
                  <input className="input input-sm" value={bundleInput[String(b.bundleId)]?.dataRequestId ?? ''} onChange={(e) => editBundle(String(b.bundleId), { dataRequestId: e.target.value })} />
                </label>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => void exportBundle(String(b.bundleId), 'AUTHORITY')}>기관 제출</button>
              </div>
              <label className="field">
                <span className="label">보존 근거(5~500자, 개인정보를 적지 마세요)</span>
                <input className="input input-sm" maxLength={500} value={bundleInput[String(b.bundleId)]?.basis ?? ''} onChange={(e) => editBundle(String(b.bundleId), { basis: e.target.value })} />
              </label>
              <div className="row wrap" style={{ gap: 6 }}>
                {b.holdReason === 'OBJECTION' ? (
                  <>
                    <select className="input input-sm" aria-label="바꿀 보존 이유" value={bundleInput[String(b.bundleId)]?.holdReason ?? 'DISPUTE'} onChange={(e) => editBundle(String(b.bundleId), { holdReason: e.target.value as 'DISPUTE' | 'INVESTIGATION' })}>
                      <option value="DISPUTE">분쟁</option>
                      <option value="INVESTIGATION">수사</option>
                    </select>
                    <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => void changeHold(b)}>보존 이유 바꾸기</button>
                  </>
                ) : (
                  <button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={() => void requestHoldEnd(b)}>보존 끝 요청</button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {bundleDetail ? (
          <div className="card-flat pad col" style={{ gap: 4 }}>
            <p className="mono t-xs">{bundleDetail.bundleId}</p>
            <p className="t-sm">상태 {String(bundleDetail.data.status ?? '')} · 해시 {String(bundleDetail.data.manifestSha256 ?? '')}</p>
            <p className="t-xs">파일 {Array.isArray(bundleDetail.data.files) ? bundleDetail.data.files.length : 0}개</p>
            <ul className="col" style={{ gap: 2 }}>
              {(Array.isArray(bundleDetail.data.custody) ? bundleDetail.data.custody : []).map((c, i) => (
                <li key={i} className="t-xs">{String((c as Record<string, unknown>).kind ?? '')} · {String((c as Record<string, unknown>).actorId ?? '')}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      {appeal ? (
        <Overlay onClose={() => (busy ? undefined : setAppeal(null))}>
          <section className="dialog col" role="dialog" aria-modal="true" aria-labelledby="ap-h" aria-describedby="ap-d" style={{ gap: 12, maxWidth: 520 }}>
            <h2 className="dialog-title" id="ap-h">소명 요청 보내기</h2>
            <p className="t-sm" id="ap-d">{appealConfirmText(detail, appeal)}</p>
            <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
              <legend className="label">보낼 계정</legend>
              {detail.members.filter((m) => !m.removed).map((m) => (
                <label key={m.accountId} className="check-row t-sm">
                  <input className="cb" type="checkbox" checked={appeal.accountIds.includes(m.accountId)} onChange={(e) => setAppeal({ ...appeal, accountIds: e.target.checked ? [...appeal.accountIds, m.accountId] : appeal.accountIds.filter((x) => x !== m.accountId) })} />
                  {m.label} · 표 {m.ticketCount}장
                </label>
              ))}
            </fieldset>
            <fieldset className="col" style={{ gap: 4, border: 0, padding: 0, margin: 0 }}>
              <legend className="label">팬에게 알릴 사유 범주</legend>
              {REASON_OPTIONS.map((o) => (
                <label key={o.value} className="check-row t-sm">
                  <input className="cb" type="checkbox" checked={appeal.reasonCategories.includes(o.value)} onChange={(e) => setAppeal({ ...appeal, reasonCategories: e.target.checked ? [...appeal.reasonCategories, o.value] : appeal.reasonCategories.filter((x) => x !== o.value) })} />
                  {o.label}
                </label>
              ))}
            </fieldset>
            <label className="field">
              <span className="label">소명 기한(지금부터 24시간 이상)</span>
              <input className="input" type="datetime-local" value={toLocalInput(appeal.dueAt)} onChange={(e) => setAppeal({ ...appeal, dueAt: fromLocalInput(e.target.value) })} />
            </label>
            {appeal.cancelUnavailable ? <p className="banner banner-warning" role="note">기한이 취소 마감 6시간 전보다 늦어, 이 사건은 표 취소를 고를 수 없고 이용 제한만 남을 수 있습니다.</p> : null}
            {appealError ? <p className="error-msg" role="alert">{appealError}</p> : null}
            <div className="dialog-actions">
              <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setAppeal(null)}>보내지 않고 닫기</button>
              <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void requestAppeal()}>{busy ? '보내는 중…' : '소명을 요청하고 양도를 잠급니다'}</button>
            </div>
          </section>
        </Overlay>
      ) : null}
    </div>
  );
}
