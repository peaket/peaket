// F-04-15 SCR-071 사건 작업대 운영 연결(동결 로컬, LCH-310).
// 실제 사건·그래프·소명·조치·증거 API만 부르고, IP 원문은 화면 상태에만 둔다.
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '@peaket/api-client';
import { ensureConsoleApi } from '@/shared/api';
import {
  actionRequestBody,
  appealDefaults,
  clearanceBody,
  exportBody,
  exportContentType,
  exportFilename,
  exportIssue,
  holdChangeBody,
  holdChangeIssue,
  holdEndRequestBody,
  holdEndIssue,
  investigationsProblem,
  lockText,
  mapCaseDetail,
  mapGraph,
  nodeText,
  revealableNodeIds,
  statusText,
  validateActionRequest,
  validateAppealRequest,
  validateClearance,
  validateIpReveal,
  type ActionRequestInput,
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
  const [memo, setMemo] = useState('');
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
        setGraphNotice(investigationsProblem(graphResult.reason).message);
      }
      if (mapped.eventId) {
        const b = await listOpsEvidenceBundles({ eventId: mapped.eventId, limit: 100 });
        setBundles((b.data.items as unknown as Record<string, unknown>[]).filter((x) => x.caseId === caseId));
      }
      setScreen('ready');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setScreen('forbidden');
      else {
        setMessage(investigationsProblem(e).message);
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
      setMessage(investigationsProblem(e).message);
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
      setMessage(investigationsProblem(e).message);
    }
  };

  // 화면은 소명 기한의 처음 값과 검사만 하고, 실제 판정은 서버가 다시 본다.
  // 사건 상세에는 입장 시작 시각이 없어 entryOpensAtMs는 null로 두고 그 조건은 서버 판정에 맡긴다
  const requestAppeal = async () => {
    if (!detail) return;
    const defaults = appealDefaults(detail, { nowMs: Date.now(), entryOpensAtMs: null });
    const issue = validateAppealRequest(detail, defaults, { nowMs: Date.now(), entryOpensAtMs: null, cancelDeadlineMs: Date.parse(detail.cancelDeadlineAt) });
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsFraudCaseAppealRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseAppealRequest(caseId, { accountIds: defaults.accountIds, reasonCategories: defaults.reasonCategories, dueAt: defaults.dueAt } as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  /** 지금 화면은 표 취소 요청만 보낸다(이용 제한·해제는 모델에 있지만 화면 단추는 아직 없다) */
  const requestAction = async () => {
    if (!detail) return;
    const input: ActionRequestInput = { fraudAction: 'CANCEL_TICKETS', accountIds: detail.members.filter((m) => !m.removed).map((m) => m.accountId), reason };
    const issue = validateActionRequest(detail, input, { nowMs: Date.now(), cancelDeadlineMs: Date.parse(detail.cancelDeadlineAt) });
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsFraudCaseActionRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseActionRequest(caseId, actionRequestBody(input) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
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
      setMessage(investigationsProblem(e).message);
    }
  };

  const makeBundle = async () => {
    try {
      const [{ createOpsFraudCaseEvidenceBundle }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsFraudCaseEvidenceBundle(caseId, { reason: reason || '사건 조치 근거' } as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
      await load();
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  const openBundle = async (bundleId: string) => {
    try {
      const [{ getOpsEvidenceBundle }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await getOpsEvidenceBundle(bundleId);
      setBundleDetail({ bundleId, data: r.data as unknown as Record<string, unknown> });
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  /**
   * 증거 묶음 내보내기. 기관 제출(AUTHORITY)은 memo에 든 자료 요청 번호가 있어야 하고, 서버가 준
   * Content-Disposition의 파일 이름을 먼저 쓴다(없으면 종류별 이름). blob을 만들어 브라우저 내려받기로 넘긴다.
   */
  const exportBundle = async (bundleId: string, kind: 'AUTHORITY' | 'PROMOTER' | 'COMPLAINT') => {
    const issue = exportIssue(kind, reason, kind === 'AUTHORITY' ? memo : undefined);
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsEvidenceBundleExport }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      const r = await createOpsEvidenceBundleExport(bundleId, exportBody(kind, reason, kind === 'AUTHORITY' ? memo : undefined) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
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

  /**
   * 보존 이유를 분쟁(DISPUTE)으로 바꾼다. 보내기 전 검사에는 묶음의 실제 값 대신 '봉인·이의 보존'을
   * 가정한 값을 넣어 근거 길이만 걸러진다. 실제 상태 판정은 서버가 한다.
   */
  const changeHold = async (bundleId: string) => {
    const issue = holdChangeIssue({ holdReason: 'OBJECTION', status: 'SEALED' }, 'DISPUTE', memo);
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsEvidenceBundleHoldChange }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsEvidenceBundleHoldChange(bundleId, holdChangeBody('DISPUTE', memo) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  const requestHoldEnd = async (bundleId: string) => {
    const issue = holdEndIssue({ holdReason: 'DISPUTE', status: 'SEALED', holdEndRequest: null }, memo);
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const [{ createOpsEvidenceBundleHoldEndRequest }] = await Promise.all([import('@peaket/api-client/endpoints/investigations')]);
      await createOpsEvidenceBundleHoldEndRequest(bundleId, holdEndRequestBody(memo) as never, { headers: { 'idempotency-key': crypto.randomUUID() } } as never);
    } catch (e) {
      setMessage(investigationsProblem(e).message);
    }
  };

  if (screen === 'config') return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (screen === 'forbidden') return <p className="state">권한 없음(지정 없음)</p>;
  if (screen === 'loading') return <p className="state">불러오는 중입니다</p>;
  if (!detail) return <p className="state">{message || '사건을 찾을 수 없습니다'}</p>;

  const ipNodes = (graph?.nodes ?? []).filter((n) => n.kind === 'IP');
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>사건 작업대</h1>
        <p className="t-sm">{detail.caseId} · {statusText(detail.status)} · {detail.reasonCategory}</p>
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
              <span>{m.label} · 표 {m.ticketCount}장 · 소명 {m.appealResult} · 이의 {m.appealResult === 'REJECTED' ? '기각' : '-'}</span>
              <span className="t-xs muted">추가 {m.addedBy}{m.removed ? ' · 제외됨' : ''}</span>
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
          <button className="btn btn-secondary" type="button" onClick={() => void requestAppeal()}>소명 요청</button>
          <button className="btn btn-secondary" type="button" onClick={() => void requestAction()}>조치 요청</button>
          <button className="btn btn-outline" type="button" onClick={() => void closeCase()}>정상 종료</button>
          <p className="t-xs muted">사유 {reason.length}자</p>
        </div>
      </section>

      <section className="widget">
        <h2 className="t-sm fw-b">증거 묶음</h2>
        <button className="btn btn-secondary btn-sm" type="button" onClick={() => void makeBundle()}>증거 묶음 만들기</button>
        <ul className="col" style={{ gap: 8 }}>
          {bundles.map((b) => (
            <li key={String(b.bundleId)} className="card-flat pad col" style={{ gap: 6 }}>
              <span className="mono t-xs">{String(b.bundleId)} · {String(b.status)} · {String(b.holdReason)}</span>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => void openBundle(String(b.bundleId))}>묶음 열기</button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => void exportBundle(String(b.bundleId), 'COMPLAINT')}>고소·고발용 요약</button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => void changeHold(String(b.bundleId))}>보존 이유 바꾸기</button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => void requestHoldEnd(String(b.bundleId))}>보존 끝 요청</button>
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
    </div>
  );
}
