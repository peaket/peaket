'use client';
// F-04-15 SCR-042 부정 예매 소명 운영 화면(동결 로컬, LCH-310).
// GET /v1/fraud-appeal-requests로 자기 요청을 찾고, POST /v1/appeals(kind FRAUD_CASE)로 낸다.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ensureBrowserApi, withFanRefresh } from '@/shared/api';
import { PageLoadingSkeleton } from '@/shared/ui/PageLoadingSkeleton';
import {
  appealContentError,
  canSeeReasonCategories,
  createFraudAppealBody,
  fraudDateText,
  fraudAppealProblem,
  fraudDeadlineText,
  fraudStatusText,
  holderTicketText,
  mapFraudLive,
  objectionText,
  priorityPurchaseRows,
  reasonLabels,
  submissionClosedText,
  submissionOf,
  type FraudLiveView,
} from '../model/fraud-live';

export function FraudAppealLive({ caseId }: { caseId: string }) {
  const [view, setView] = useState<FraudLiveView | null>(null);
  const [text, setText] = useState('');
  const [screen, setScreen] = useState<'loading' | 'ready' | 'login' | 'missing' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const nowMs = Date.now();

  const load = useCallback(async () => {
    if (!ensureBrowserApi()) {
      setScreen('error');
      setMessage('지금은 소명을 볼 수 없습니다');
      return;
    }
    try {
      // 알림 링크로 바로 들어온 사람은 액세스 토큰이 끝났을 수 있다. 한 번 갱신하고 다시 부른다(docs/frontend.md §4.1)
      const { listFraudAppealRequests, createFraudAppealRequestReceipt } = await import('@peaket/api-client/endpoints/support');
      const r = await withFanRefresh(() => listFraudAppealRequests({ limit: 100 }));
      const found = (r.data.items as unknown as Record<string, unknown>[]).find((x) => x.caseId === caseId);
      if (!found) {
        setScreen('missing');
        return;
      }
      setView(mapFraudLive(found, Date.now()));
      setScreen('ready');
      // 요청을 실제로 보였다는 기록이다(ADR-0558). 남기지 못해도 화면은 그대로 쓰고, 다음에 열 때 다시 남긴다
      void withFanRefresh(() => createFraudAppealRequestReceipt(caseId)).catch(() => undefined);
    } catch (e) {
      const p = fraudAppealProblem(e);
      if (p.kind === 'auth') setScreen('login');
      else {
        setMessage(p.message);
        setScreen('error');
      }
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async () => {
    if (!view) return;
    const issue = appealContentError(text);
    if (issue) {
      setMessage(issue);
      return;
    }
    try {
      const { createAppeal } = await import('@peaket/api-client/endpoints/support');
      // 토큰을 갱신하고 다시 보내도 같은 키라 소명이 두 건 생기지 않는다
      const idempotencyKey = crypto.randomUUID();
      await withFanRefresh(() => createAppeal(createFraudAppealBody(view, text) as never, { headers: { 'idempotency-key': idempotencyKey } } as never));
      setText('');
      await load();
    } catch (e) {
      setMessage(fraudAppealProblem(e).message);
    }
  };

  if (screen === 'login') return <p className="state">로그인한 뒤 다시 시도해 주세요. <Link href="/login">로그인</Link></p>;
  if (screen === 'missing') return <p className="state">내 소명 요청이 아닙니다.</p>;
  if (screen === 'error') return <p className="state">{message || '소명을 불러오지 못했습니다'}</p>;
  if (screen === 'loading' || !view) return <PageLoadingSkeleton label="확인 요청을 불러오는 중" lines={4} />;

  const sub = submissionOf(view, nowMs);
  const reasons = canSeeReasonCategories(view);
  const priority = priorityPurchaseRows(view, nowMs);
  const objection = objectionText(view, nowMs);

  return (
    <div className="col" style={{ gap: 20 }}>
      <header className="col" style={{ gap: 4 }}>
        <h1 className="t-xl">{view.party === 'HOLDER' ? '받은 표 확인 요청' : '예매 확인 요청'}</h1>
        <p className="t-sm muted">{view.party === 'HOLDER' ? '결제한 예매를 확인하는 과정에 이 표가 포함되었습니다. 표를 정당하게 받으셨다면 사정을 알려 주세요.' : '예매 과정을 확인하고 있습니다. 확인하려는 내용과 기한을 보고 사정을 알려 주세요.'}</p>
      </header>
      {message ? <p className="banner banner-warning" role="alert">{message}</p> : null}
      <section className="widget">
        <h2 className="t-sm fw-b">내 요청</h2>
        <p>{fraudDeadlineText(view)} · 상태 {fraudStatusText(view)}</p>
        {reasons ? (
          <div className="col" style={{ gap: 2 }}>
            <p id="appeal-reasons">확인하려는 내용</p>
            {/* 이름표마다 따로 그려야 문구집에서 찾는다(이어 붙이면 번역되지 않는다) */}
            <ul aria-labelledby="appeal-reasons">{reasonLabels(view).map((label) => <li key={label}>{label}</li>)}</ul>
          </div>
        ) : null}
        {view.party === 'HOLDER' ? (
          <div className="col" style={{ gap: 2 }}>
            <p>{holderTicketText(view)}</p>
            {view.excludedTicketIds.length > 0 ? <p>취소하지 않는 표 {view.excludedTicketIds.length}매. 그대로 입장할 수 있습니다</p> : null}
          </div>
        ) : (
          <p>
            잠긴 표 {view.lockedTicketIds.length}매 · {view.lockActive
              ? `양도 잠금${view.lockExpiresAtMs ? `(늦어도 ${fraudDateText(view.lockExpiresAtMs)}까지)` : ''}`
              : '잠금 풀림'}
          </p>
        )}
        {objection ? <p>{objection}</p> : null}
        {view.actionResult ? <p>취소된 표 {view.actionResult.cancelledTicketIds.length}매</p> : null}
        {view.actionResult?.restrictedUntilMs ? <p>이용 제한 {fraudDateText(view.actionResult.restrictedUntilMs)}까지</p> : null}
        {view.objectionNote ? <p>이의 결과 이유 {view.objectionNote}</p> : null}
      </section>
      {priority.length > 0 ? (
        <section className="widget">
          <h2 className="t-sm fw-b">우선 구매</h2>
          <ul>{priority.map((p) => <li key={p.seatLabel}>{p.seatLabel} · {p.priceText} · {p.deadlineText}</li>)}</ul>
        </section>
      ) : null}
      <section className="widget">
        <h2 className="t-sm fw-b">소명 내용</h2>
        {sub.allowed ? (
          <div className="col" style={{ gap: 8 }}>
            <textarea className="textarea" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} aria-label="소명 내용" />
            <span className="t-xs muted">{Array.from(text.trim()).length} / 2,000자</span>
            <button className="btn btn-primary" type="button" onClick={() => void submit()}>소명 제출</button>
          </div>
        ) : <p className="t-sm muted">{submissionClosedText(sub.reason)}</p>}
      </section>
      <p className="t-sm"><Link href="/my/tickets">마이 티켓</Link></p>
    </div>
  );
}
