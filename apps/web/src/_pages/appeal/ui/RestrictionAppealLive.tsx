'use client';
// SCR-042 예매 제한 소명의 실제 화면(ADR-0213 결정 3, d5 §5.24, FR-061·POL-038).
// 흐름: GET /v1/booking-restrictions/me의 제한(사유 코드·시작·끝·소명 기한)을 읽어 사안 카드를 그리고,
// 본문은 POST /v1/appeals(kind RESTRICTION, targetId = restrictionId)로 낸다. 제출 뒤에는 201의 appealId로
// GET /v1/appeals/{appealId}를 다시 읽어 접수됨·처리 중·결과를 보인다. 이미 낸 소명이 있으면 다시 내지 않는다.
// 오류: 401 로그인, 409 기한 경과·이미 접수, 404 없는 소명, 5xx·오프라인 [다시 시도]. 기한이 지나면 제출을 막는다.
// 양도 회수(RECLAIM)는 공개 API에 소명 대상 원천이 없어 제출 폼을 두지 않는다. 주소로 찾은 지난 소명의 상태·결과만 보인다.
import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { AppealCaseCard, AppealForm } from '@peaket/ds/AppealForm';
import { dateTimeText } from '@/shared/lib/kst';
import { loginHrefAfterRefresh } from '@/shared/lib/token-refresh';
import { APPEAL_MAX_LENGTH, appealContentError } from '../model/content';
import {
  appealLiveProblem,
  appealResultBadge,
  appealResultText,
  appealReviewText,
  appealScheduleText,
  appealStatusText,
  appealSubmittedText,
  remainingHoursText,
  resolveRestrictionScreen,
  restrictionReasonText,
  restrictionScheduleText,
  type AppealLiveView,
  type BookingRestrictionLive,
} from '../model/restriction-live';
import { loadAppealTarget, submitRestrictionAppeal } from './appeal-api';

const HINT = '건강 정보 같은 민감한 내용은 적지 않아도 됩니다';
const INQUIRY_HREF = '/help/inquiries/new';
const BTN_SECONDARY = 'btn btn-secondary btn-block';

export function RestrictionAppealLive({
  id,
  restriction: initialRestriction,
  appeals: initialAppeals,
  offline,
}: {
  id: string;
  restriction: BookingRestrictionLive;
  appeals: readonly AppealLiveView[];
  offline: boolean;
}) {
  const [restriction, setRestriction] = useState(initialRestriction);
  const [appeals, setAppeals] = useState<readonly AppealLiveView[]>(initialAppeals);
  const [message, setMessage] = useState('');
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const lastAttempt = useRef<{ key: string; body: string } | null>(null);

  const screen = resolveRestrictionScreen(id, restriction, appeals, Date.now());

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const data = await loadAppealTarget();
      setRestriction(data.restriction);
      setAppeals(data.appeals);
    } catch (e) {
      const p = appealLiveProblem(e);
      if (p.kind === 'auth') setLogin(true);
      else setMessage(p.message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const submit = useCallback(
    async (text: string) => {
      if (busyRef.current) return;
      if (offline) {
        setMessage('연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요');
        return;
      }
      const issue = appealContentError(text);
      if (issue) {
        setMessage(issue);
        return;
      }
      // 화면을 오래 열어 둔 사이 기한이 지났을 수 있다. 제출 직전에 한 번 더 본다(서버도 409로 막는다)
      if (restriction.dueAtMs !== null && Date.now() > restriction.dueAtMs) {
        setMessage('기한이 지났습니다. 고객센터로 문의해 주세요');
        return;
      }
      // 같은 본문을 다시 보내면 같은 멱등 키를 쓴다(응답을 못 받고 다시 눌러도 한 번만 접수, guidelines §4)
      const body = text.trim();
      const previous = lastAttempt.current;
      const key = previous !== null && previous.body === body ? previous.key : crypto.randomUUID();
      lastAttempt.current = { key, body };
      busyRef.current = true;
      setBusy(true);
      setMessage('');
      try {
        const saved = await submitRestrictionAppeal(id, body, key);
        lastAttempt.current = null;
        setAppeals((list) => [saved, ...list.filter((a) => a.appealId !== saved.appealId)]);
      } catch (e) {
        const p = appealLiveProblem(e, 'submit');
        if (p.kind === 'auth') {
          setLogin(true);
          return;
        }
        if (p.kind === 'conflict') {
          // 기한 경과·이미 접수는 원본을 다시 읽어 상태 화면으로 바꾼다
          try {
            const data = await loadAppealTarget();
            setRestriction(data.restriction);
            setAppeals(data.appeals);
          } catch {
            // 다시 읽지 못해도 아래 안내는 남긴다
          }
        }
        setMessage(p.message);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [id, offline, restriction.dueAtMs],
  );

  if (login) {
    return (
      <p className="state">
        로그인한 뒤 다시 시도해 주세요.{' '}
        <Link href={loginHrefAfterRefresh(`/my/appeals/${encodeURIComponent(id)}`)}>로그인</Link>
      </p>
    );
  }

  const appeal = screen.mode === 'submitted' || screen.mode === 'result' || screen.mode === 'closed' ? screen.appeal : null;
  const isReclaim = appeal?.kind === 'RECLAIM';
  const title = isReclaim ? '양도 회수' : '예매 제한';
  const subtitle = isReclaim ? '양도 회수에 대해 사정을 설명합니다' : '예매 제한에 대해 사정을 설명합니다';
  const notice = message || (offline ? '연결이 끊겼습니다. 연결을 확인한 뒤 다시 시도해 주세요' : '');
  const submittedAt = appeal !== null ? appealSubmittedText(appeal.submittedAtMs) : undefined;
  // 제한이 아직 살아 있으면 제출됨·결과 화면에서도 서버가 준 사유·기한을 그대로 보인다
  // (appeal 응답의 reasonCode·dueAt은 아직 null일 수 있다, openapi Appeal [가정]).
  const inForce = screen.mode === 'empty' ? null : screen.restriction;
  const reasonCategory = inForce?.reasonText ?? (appeal?.reasonCode ? restrictionReasonText(appeal.reasonCode) : undefined);
  const deadline = inForce
    ? {
        text: inForce.dueText,
        ...(screen.mode === 'form' || screen.mode === 'overdue'
          ? { remainingText: remainingHoursText(inForce.remainingHours) }
          : {}),
      }
    : appeal?.dueAtMs
      ? { text: dateTimeText(appeal.dueAtMs) }
      : undefined;

  // 제출됨은 아래 카드가 제출 시각을 보이므로 사안 카드에는 넣지 않는다(AppealForm submitted와 같은 모양)
  const caseCard = (variant: 'restriction' | 'reclaim', showSubmitted: boolean) => (
    <AppealCaseCard
      headingId="ap-live-h"
      variant={variant}
      title={title}
      reasonCategory={reasonCategory}
      deadline={deadline}
      submittedAtText={showSubmitted && submittedAt ? `${submittedAt} 제출` : undefined}
    />
  );

  const body = (() => {
    if (screen.mode === 'form') {
      return (
        <AppealForm
          key={`${screen.restriction.restrictionId ?? id}:${screen.restriction.dueAtMs ?? ''}`}
          idPrefix="ap-live"
          variant="restriction"
          state="default"
          title="예매 제한"
          statusLabel="제한 중"
          reasonCategory={screen.restriction.reasonText}
          deadlineText={screen.restriction.dueText}
          remainingText={remainingHoursText(screen.restriction.remainingHours)}
          scheduleText={restrictionScheduleText()}
          hint={HINT}
          maxLength={APPEAL_MAX_LENGTH}
          submitLabel={busy ? '보내는 중…' : '제출'}
          onSubmit={(text) => void submit(text)}
        />
      );
    }
    if (screen.mode === 'overdue') {
      return (
        <AppealForm
          key={`${screen.restriction.restrictionId ?? id}:${screen.restriction.dueAtMs ?? ''}`}
          idPrefix="ap-live"
          variant="restriction"
          state="overdue"
          title="예매 제한"
          reasonCategory={screen.restriction.reasonText}
          deadlineText={screen.restriction.dueText}
          scheduleText={restrictionScheduleText()}
          hint={HINT}
          maxLength={APPEAL_MAX_LENGTH}
          overdue={{
            message: '기한이 지났습니다. 고객센터로 문의해 주세요',
            action: (
              <Link className="btn btn-primary btn-lg btn-block" href={INQUIRY_HREF}>
                문의하기
              </Link>
            ),
          }}
        />
      );
    }
    if (screen.mode === 'submitted') {
      return (
        <>
          {caseCard(isReclaim ? 'reclaim' : 'restriction', false)}
          <section className="card col gap-3 px-4 py-5 md:px-5 md:py-6" role="status" aria-labelledby="ap-live-done-h">
            <div className="row" style={{ gap: 12 }}>
              <span className="state-icon is-success" style={{ width: 44, height: 44 }}>
                <i className="ic ic-check-circle" aria-hidden="true" />
              </span>
              <div className="col" style={{ gap: 2 }}>
                <h2 id="ap-live-done-h" className="t-lg">
                  소명을 제출했습니다
                </h2>
                {submittedAt ? <span className="t-sm muted">{submittedAt} 제출</span> : null}
              </div>
            </div>
            <dl className="kv">
              <dt>상태</dt>
              <dd>
                <span className="badge badge-primary">{appealStatusText(screen.appeal)}</span>
              </dd>
              <dt>검토 결과</dt>
              <dd>{appealReviewText(screen.appeal)}</dd>
            </dl>
            <div className="col" style={{ gap: 4 }}>
              <span className="eyebrow">처리 일정</span>
              <p className="t-sm">{appealScheduleText(screen.appeal)}</p>
            </div>
            <button className={BTN_SECONDARY} type="button" onClick={() => void refresh()} disabled={busy}>
              상태 다시 확인
            </button>
            <Link className={BTN_SECONDARY} href={isReclaim ? '/my/tickets' : '/my/settings'}>
              {isReclaim ? '마이 티켓' : '계정 설정'}
            </Link>
          </section>
        </>
      );
    }
    if (screen.mode === 'result') {
      const badge = appealResultBadge(screen.appeal);
      const badgeClass = badge === null ? 'badge' : badge.tone === 'neutral' ? 'badge' : `badge badge-${badge.tone}`;
      const resultText = appealResultText(screen.appeal);
      return (
        <>
          {caseCard(isReclaim ? 'reclaim' : 'restriction', true)}
          <section className="card col gap-3 px-4 py-5 md:px-5 md:py-6" role="status" aria-labelledby="ap-live-res-h">
            <h2 id="ap-live-res-h" className="t-lg">
              검토 결과
            </h2>
            <dl className="kv">
              <dt>결과</dt>
              <dd>
                <span className={badgeClass}>{badge?.text ?? '검토 완료'}</span>
              </dd>
            </dl>
            {resultText ? <p className="t-sm">{resultText}</p> : null}
            {screen.appeal.resultNote ? (
              <div className="col" style={{ gap: 4 }}>
                <span className="eyebrow">검토 사유</span>
                <p className="t-sm">{screen.appeal.resultNote}</p>
              </div>
            ) : null}
            <Link className={BTN_SECONDARY} href={isReclaim ? '/my/tickets' : '/my/settings'}>
              {isReclaim ? '마이 티켓' : '계정 설정'}
            </Link>
          </section>
        </>
      );
    }
    if (screen.mode === 'closed') {
      return (
        <>
          {caseCard(isReclaim ? 'reclaim' : 'restriction', true)}
          <section className="card col gap-3 px-4 py-5 md:px-5 md:py-6" role="status" aria-labelledby="ap-live-cl-h">
            <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
              <h2 id="ap-live-cl-h" className="t-lg">
                소명을 처리하지 못했습니다
              </h2>
              <span className="badge">닫힘</span>
            </div>
            <p className="t-sm">소명 대상이 이 계정의 것이 아니거나 소명 기한이 지나 이 소명을 닫았습니다. 고객센터로 문의해 주세요</p>
            <Link className="btn btn-primary btn-lg btn-block" href={INQUIRY_HREF}>
              문의하기
            </Link>
          </section>
        </>
      );
    }
    return (
      <div className="state px-4 py-14">
        <span className="state-icon">
          <i className="ic ic-inbox" aria-hidden="true" />
        </span>
        <h2 className="t-lg">진행 중인 소명 건이 없습니다</h2>
        <p className="t-sm muted">소명 기한이 지났거나 이미 처리된 소명입니다.</p>
        <Link className="link-more" href="/my/settings">
          계정 설정
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </div>
    );
  })();

  return (
    <div className="col" style={{ gap: 20 }}>
      <header className="col" style={{ gap: 4 }}>
        <h1 className="t-xl">소명 제출</h1>
        <p className="t-sm muted">{subtitle}</p>
      </header>
      {notice ? (
        <p className="banner banner-warning" role="alert">
          {notice}
        </p>
      ) : null}
      {body}
    </div>
  );
}
