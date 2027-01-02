'use client';
// SCR-011 주문·결제의 실제 화면(d5 §5.11, docs/frontend.md §5.3, ADR-0228). 탭 저장소의 입장·홀드 값으로 홀드를 다시 읽고,
// 서버가 계산한 금액과 판매자 정보를 보인 뒤 서명한 POST /v1/orders로 주문을 만든다. 결제창(결제 시도·결제사 위젯)은 HOT-358이다.
import type { PurchaseSigner } from '@peaket/api-client/purchase';
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { contactBlockReason } from '@/entities/me';
import { useAccountContact } from '@/features/account-contact';
import type { PaymentReturnCardProps } from '@/entities/payment';
import { formatWon } from '@/entities/production';
import { ORIGINS } from '@/shared/config/origins';
import { browserClock } from '@/shared/lib/clock';
import { holdClock, purchaseClock } from '@/shared/lib/hold-clock';
import { createExpiryCheck, type PresenceHandle } from '@/features/purchase-session/controller';
import { nextTask } from '@/shared/lib/next-task';
import { CHECKOUT_GRACE_MS, clearQueueResume, clearSelectionDeadline, selectionDeadlineMs, writeSelectionDeadline } from '@/shared/lib/queue-session';
import { isTossWidgetKey } from '@/shared/lib/toss-key';
import { AppShell } from '@/widgets/app-shell';
import { buyerErrors, gradeLines, orderIdempotencyKey, orderOutcome, ORDER_CONSENT_VERSION, readCheckoutRefs, roundText, type OrderOutcome, type StoredAdmissionRef } from '../model/order';
import type { PayMethod } from '@/entities/payment-attempt';
import type { AttemptFlow, AttemptProblem, AttemptView } from '../model/attempt-flow';
import { checkoutLockWarning, loadCheckoutFraudLock, lockExpiresText } from '../model/fraud-lock';
import type { PayMode } from '../model/view';
import { CheckoutConsentProvider, PayAction, useCheckoutConsent } from './CheckoutClient';
import { CheckoutForm, type CheckoutFormData, type SellerView } from './CheckoutForm';

const VerifyIdentityButton = lazy(() => import('@/features/identity-verify').then((m) => ({ default: m.VerifyIdentityButton })));
// 예매자 휴대폰은 계정 등록 번호로 고정이다(ADR-0503). 칸과 [휴대폰 인증]은 본인확인 흐름과 같이 늦게 받는다
const ContactPhoneField = lazy(() => import('@/features/identity-verify').then((m) => ({ default: m.ContactPhoneField })));
// 만료 때만 보이는 대화상자는 첫 화면 JS에 싣지 않는다(docs/frontend.md §5.8 '결제 화면' 첫 JS 180/181kB)
const HoldExpiredDialogLazy = lazy(() => import('./HoldExpiredDialog').then((m) => ({ default: m.HoldExpiredDialog })));
const HoldExpiredDialog = ({ queueHref, seatsHref }: { queueHref: string; seatsHref?: string }) => (
  <Suspense fallback={null}>
    <HoldExpiredDialogLazy queueHref={queueHref} {...(seatsHref !== undefined ? { seatsHref } : {})} />
  </Suspense>
);

/** 만료 모달을 dim으로 닫아도 화면에 남는 안내와 이동 행동 */
function HoldExpiredNotice({ queueHref, seatsHref }: { queueHref: string; seatsHref?: string }) {
  const toSeats = seatsHref !== undefined;
  return (
    <div className="banner banner-warning" role="status">
      <i className="ic ic-clock" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 6 }}>
        <strong className="fw-b">홀드 시간이 끝났습니다</strong>
        <span>{toSeats ? '요금은 청구되지 않습니다. 남은 예매 시간 안에 좌석을 다시 고를 수 있습니다' : '요금은 청구되지 않습니다. 대기열에 다시 입장해야 합니다'}</span>
        <a className="btn btn-outline btn-sm self-start" href={toSeats ? seatsHref : queueHref}>
          {toSeats ? '좌석 다시 고르기' : '대기열로 돌아가기'}
        </a>
      </div>
    </div>
  );
}
// 결제 복귀 상태 카드는 결제창을 다녀온 뒤에만 보인다. 첫 화면(주문서)에서는 쓰지 않아 늦게 싣는다(CIFIX-WB ②)
const PaymentReturnCardLazy = lazy(() => import('@/entities/payment').then((m) => ({ default: m.PaymentReturnCard })));
const PaymentReturnCard = (props: PaymentReturnCardProps) => (
  <Suspense fallback={null}>
    <PaymentReturnCardLazy {...props} />
  </Suspense>
);

/** 끝 안내를 보이는 시간(좌석 화면과 같다) */
const LEAVE_AFTER_MS = 2500;

interface HoldSeat {
  seatId: string;
  label: string;
  tierId: string;
  tierName?: string;
  price: number;
  restrictedView?: boolean;
}
interface HoldView {
  holdId: string;
  expiresAt: string;
  seats?: HoldSeat[];
  totalAmount?: number;
  /** 예매 세션 TTL 만료 시각(ISO) */
  sessionExpiresAt?: string;
  /** 시간이 흐르지 않는다(ADR-0254, H3) */
  frozen?: boolean;
}

type Phase = 'loading' | 'ready' | 'ended' | 'failed' | 'restricted' | 'other-tab' | 'reselect';

const problemOf = (e: unknown, ApiError: typeof import('@peaket/api-client').ApiError) => (e instanceof ApiError ? { status: e.status, type: e.type, extensions: e.extensions } : {});
const TOSS_METHODS = 'co-toss-methods';
const TOSS_AGREEMENT = 'co-toss-agreement';
const METHOD_LABEL: Record<PayMethod, string> = { CARD: '신용·체크카드', EASY_PAY: '간편결제', TRANSFER: '계좌이체', VIRTUAL_ACCOUNT: '가상계좌', MOBILE: '휴대폰' };
const PAY_METHODS: readonly PayMethod[] = ['CARD', 'EASY_PAY', 'TRANSFER', 'VIRTUAL_ACCOUNT', 'MOBILE'];

/** 불러오기를 멈출 까닭 */
class LoadStop extends Error {
  readonly phase: 'ended' | 'failed';
  constructor(phase: 'ended' | 'failed') {
    super(phase);
    this.phase = phase;
  }
}

/** 판매 정지 뒤 다시 주문을 받기까지 [가정](좌석 화면과 같다) */
const PAUSED_RETRY_MS = 10_000;

/** 홀드와 결제 초안(동의 체크)을 지운다 */
function clearDraft(eventId: string): void {
  sessionStorage.removeItem(`peaket.hold.${eventId}`);
  for (const k of Object.keys(sessionStorage)) if (k.startsWith('peaket.checkout.')) sessionStorage.removeItem(k);
}

/** 만료된 예매의 화면·탭 저장값을 지운다. 입장 값이나 재입장 대기표가 남으면 대기실이 좌석 화면으로 되돌려 보낸다 */
function clearEnded(eventId: string): void {
  clearDraft(eventId);
  try {
    sessionStorage.removeItem(`peaket.admission.${eventId}`);
  } catch {
    /* 저장소를 못 쓰면 지울 것도 없다 */
  }
  clearSelectionDeadline(eventId, sessionStorage);
  clearQueueResume(eventId, localStorage);
}

export function CheckoutLive({ eventId }: { eventId: string }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [hold, setHold] = useState<HoldView | null>(null);
  const [event, setEvent] = useState<{ title: string; line: string; sellerName: string; seller?: SellerView; sortMode: CheckoutFormData['sortMode']; perPerson: number; refundFees: CheckoutFormData['refundFees'] } | null>(null);
  const [expired, setExpired] = useState(false);
  const deadline = useRef<{ mono: number; wall: number } | null>(null);
  /** 멈춘 동안의 남은 시간(ms). 있으면 타이머가 줄지 않고 만료로 끝내지 않는다 */
  const frozenLeft = useRef<number | null>(null);
  const admission = useRef<StoredAdmissionRef | null>(null);
  const presenceStopRef = useRef<PresenceHandle | null>(null);
  /** 구매 세션 끝내기는 한 번만 보낸다(만료와 ended가 겹쳐도) */
  const endedSent = useRef(false);
  /** 예매 세션 TTL 시한(서버 보정 시각 ms). 결제 화면 진입 3분이 반영된다 */
  const sessionEndRef = useRef<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [sessionLeft, setSessionLeft] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** 홀드 만료 뒤 탭 저장값을 지운 홀드. 화면이 다시 활성화되며 효과가 다시 돌아도 한 번만 지운다 */
  const expiredCleared = useRef<string | null>(null);

  /** 홀드가 먼저 끝났을 때: 세션이 3분 안쪽이거나 끝났으면 세션을 끝내 대기열로, 아니면 좌석 화면에서 다시 고르게 한다 */
  const noteHoldExpired = useCallback(() => {
    const remaining = (sessionEndRef.current ?? 0) - browserClock().now();
    if (remaining <= CHECKOUT_GRACE_MS) {
      setPhase('ended');
      return;
    }
    setExpired(true);
    setPhase((p) => (p === 'loading' ? 'ready' : p));
  }, []);

  // 라우터 캐시가 화면을 다시 활성화하면 이전 홀드의 만료 표시·타이머가 남는다. 새 홀드 값을 읽기 전에 화면 상태를 비운다
  useLayoutEffect(() => {
    deadline.current = null;
    frozenLeft.current = null;
    admission.current = null;
    endedSent.current = false;
    sessionEndRef.current = null;
    setPhase('loading');
    setHold(null);
    setExpired(false);
    setLeft(null);
    setSessionLeft(null);
  }, [eventId, attempt]);

  useEffect(() => {
    let live = true;
    const abort = new AbortController();
    const refs = readCheckoutRefs(eventId, sessionStorage);
    if (refs.kind === 'no-admission') {
      setPhase('ended');
      return;
    }
    if (refs.kind === 'no-hold') {
      window.location.replace(`/booking/${encodeURIComponent(eventId)}/seats`);
      return;
    }
    admission.current = refs.admission;
    sessionEndRef.current = selectionDeadlineMs(eventId, refs.admission.admissionToken, sessionStorage, browserClock().now());
    let stopPresence: PresenceHandle | undefined;
    void (async () => {
      await nextTask();
      if (!live) return;
      const [{ ApiError, FAN_OPERATIONS: OPERATIONS }, api, { getEvent }, { startPurchasePresence }] = await Promise.all([import('@peaket/api-client'), import('@/shared/api'), import('@peaket/api-client/endpoints/catalog'), import('@/features/purchase-session/presence')]);
      const client = api.browserApiClient();
      if (!client) return live && setPhase('failed');
      const read = () => client.send<HoldView>(OPERATIONS.getHold, { params: { holdId: refs.holdId }, headers: { 'X-Admission-Token': refs.admission.admissionToken }, signal: abort.signal });
      const heldRes = await read().catch(async (e: unknown) => {
        // 팬 쿠키가 만료됐으면 한 번 갱신한다(이름 없는 401, §4.1). 갱신이 일시 장애면 끝난 것으로 보지 않는다
        if (orderOutcome(problemOf(e, ApiError)).kind !== 'refresh') throw e;
        const r = await api.refreshFanToken();
        if (r === 'ok') return read();
        throw new LoadStop(r === 'rejected' ? 'ended' : 'failed');
      });
      // 결제 화면 진입 3분: 세션과 현재 홀드를 3분 늘린다(세션당 1회, 두 번째 요청은 현재 홀드를 그대로 돌려준다).
      // 보조 요청이라 실패해도 원래 홀드로 화면을 연다.
      let current = heldRes;
      try {
        const { openPurchaseSession } = await import('@peaket/api-client/purchase');
        const session = await openPurchaseSession({
          admissionToken: refs.admission.admissionToken,
          ...(refs.admission.serverEcdhPublicKey ? { serverEcdhPublicKey: refs.admission.serverEcdhPublicKey } : {}),
          ...(refs.admission.purchaseSessionExpiresAt ? { purchaseSessionExpiresAt: refs.admission.purchaseSessionExpiresAt } : {}),
        });
        if (!live) return;
        stopPresence = startPurchasePresence({
          eventId,
          client,
          session,
          refreshToken: api.refreshFanToken,
          onSessionExpires: (ms) => {
            if (!live) return;
            sessionEndRef.current = ms;
            writeSelectionDeadline(eventId, refs.admission.admissionToken, ms, sessionStorage);
          },
          onEnded: () => {
            if (live) setPhase('ended');
          },
        });
        presenceStopRef.current = stopPresence;
        const graceRes = await client.send<HoldView>(OPERATIONS.createHoldCheckoutGrace as import('@peaket/api-client').Operation, {
          params: { holdId: refs.holdId },
          purchase: session,
          signal: abort.signal,
        });
        if (graceRes?.data) {
          current = graceRes;
          if (graceRes.data.sessionExpiresAt) {
            const ms = Date.parse(graceRes.data.sessionExpiresAt);
            if (Number.isFinite(ms)) {
              sessionEndRef.current = ms;
              writeSelectionDeadline(eventId, refs.admission.admissionToken, ms, sessionStorage);
            }
          }
        }
      } catch {
        // 3분 연장은 보조다(세션 끝·네트워크 오류여도 홀드 읽기 결과로 계속한다)
      }
      // 응답을 받은 때를 기준으로 마감을 잡는다(회차 요약을 기다린 시간만큼 늦지 않게)
      const remaining = Date.parse(current.data.expiresAt) - (Date.parse(current.headers.get('date') ?? '') || Date.now());
      deadline.current = { mono: performance.now() + remaining, wall: Date.now() + remaining };
      frozenLeft.current = current.data.frozen ? remaining : null;
      // 회차 요약의 오류를 홀드 오류로 읽지 않는다(404가 '홀드 없음'으로 보여 저장값을 지우면 안 된다, L13)
      const e = await getEvent(eventId, { signal: abort.signal }).then(
        (r) => r.data,
        () => {
          throw new LoadStop('failed');
        },
      );
      if (!live) return;
      const s = e.seller;
      setHold(current.data);
      setExpired(false);
      setEvent({
        title: e.title ?? '주문·결제',
        line: [roundText(e.startsAt), e.placeName].filter(Boolean).join(' · '),
        sellerName: s?.legalName ?? e.sellerName ?? '',
        // 판매자 신원정보가 없는 공연은 팔리지 않는다(ADR-0201). 비어 있으면 아래에서 실패로 본다
        ...(s ? { seller: { name: s.legalName, representative: s.representative, address: s.address, phone: s.phone, email: s.email, businessNo: s.businessRegNo, mailOrderNo: s.mailOrderReportNo ?? '' } } : {}),
        sortMode: (e.queueOrder ?? 'HYBRID') as CheckoutFormData['sortMode'],
        perPerson: e.perPersonLimit ?? 4,
        refundFees: e.refundFees ?? [],
      });
      setPhase(s ? 'ready' : 'failed');
    })().catch(async (err: unknown) => {
      if (!live || abort.signal.aborted) return;
      if (err instanceof LoadStop) return setPhase(err.phase);
      try {
        const { ApiError } = await import('@peaket/api-client');
        const out = orderOutcome(problemOf(err, ApiError));
        if (out.kind === 'hold-gone') {
          noteHoldExpired();
        } else setPhase(out.kind === 'ended' || out.kind === 'refresh' ? 'ended' : 'failed');
      } catch {
        // 코드 조각을 받지 못했다
        setPhase('failed');
      }
    });
    return () => {
      live = false;
      abort.abort();
      stopPresence?.();
      if (presenceStopRef.current === stopPresence) presenceStopRef.current = null;
    };
  }, [eventId, attempt]);

  // 홀드 타이머: 응답의 서버 시각으로 정한 마감까지(단조 시계와 벽시계 가운데 빠른 쪽, 기기가 잠들어도 늦지 않는다)
  const ready = phase === 'ready' && hold !== null;
  useEffect(() => {
    if (!ready) return;
    const tick = () => {
      if (frozenLeft.current !== null) return setLeft(frozenLeft.current);
      const d = deadline.current;
      if (!d) return;
      const ms = Math.min(d.mono - performance.now(), d.wall - Date.now());
      setLeft(ms);
      if (ms <= 0) noteHoldExpired();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [ready, noteHoldExpired]);

  // 예매 세션 TTL: 결제 화면에 머무는 동안 세션 시한이 지나면 세션을 끝낸다
  useEffect(() => {
    if (phase !== 'ready') return;
    const checkExpiry = createExpiryCheck({
      ask: async () => presenceStopRef.current?.checkNow(),
      deadline: () => sessionEndRef.current,
      now: () => browserClock().now(),
      onEnd: () => setPhase('ended'),
    });
    const tick = () => {
      const end = sessionEndRef.current;
      if (end === null) return;
      const remaining = Math.max(0, end - browserClock().now());
      setSessionLeft(remaining);
      if (remaining <= 0) checkExpiry();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [phase]);

  const endSession = useCallback((): Promise<void> => {
    if (endedSent.current) return Promise.resolve();
    endedSent.current = true;
    const adm = admission.current;
    if (!adm) return Promise.resolve();
    return (async () => {
      try {
        const [{ FAN_OPERATIONS: OPERATIONS }, { openPurchaseSession }, api] = await Promise.all([
          import('@peaket/api-client'),
          import('@peaket/api-client/purchase'),
          import('@/shared/api'),
        ]);
        const session = await openPurchaseSession(adm);
        const client = api.browserApiClient();
        try {
          if (client) await client.send(OPERATIONS.deleteEventPurchaseSession as import('@peaket/api-client').Operation, { params: { eventId }, purchase: session });
        } catch {
          // 이미 끝난 세션이거나 네트워크가 끊겼으면 아래에서 로컬 키만 지운다
        }
        await session.end().catch(() => undefined);
      } catch {
        // 닫힌 탭·이미 사라진 키는 정리할 것이 없다
      }
    })();
  }, [eventId]);

  // 홀드가 끝났으면: 세션이 남아 있으면 홀드·초안만 지우고 좌석에서 다시 고르게 두며, 세션도 끝났으면 모두 지운다
  useEffect(() => {
    if (!expired) return;
    const key = hold?.holdId ?? 'none';
    if (expiredCleared.current === key) return;
    expiredCleared.current = key;
    const remaining = (sessionEndRef.current ?? 0) - browserClock().now();
    if (remaining <= CHECKOUT_GRACE_MS) {
      void endSession();
      clearEnded(eventId);
    } else clearDraft(eventId);
  }, [expired, eventId, endSession, hold?.holdId]);

  // 구매 세션이 끝났으면 키와 저장값을 지우고 대기실로 옮긴다(docs/frontend.md §5.3 '401')
  useEffect(() => {
    if (phase !== 'ended') return;
    void endSession();
    clearEnded(eventId);
    const t = setTimeout(() => window.location.replace(`/queue/${encodeURIComponent(eventId)}`), LEAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [phase, eventId, endSession]);

  /** 서버가 준 남은 시간(ms)으로 마감을 다시 잡는다. frozen이면 그 값에서 멈추고 만료로 끝내지 않는다(H3). 값을 모르면 지금 남은 시간을 쓴다 */
  const syncDeadline = (remaining: number | undefined, frozen: boolean): void => {
    const d = deadline.current;
    const base = remaining !== undefined && Number.isFinite(remaining) ? remaining : (frozenLeft.current ?? (d ? Math.min(d.mono - performance.now(), d.wall - Date.now()) : undefined));
    if (base === undefined) return;
    frozenLeft.current = frozen ? base : null;
    deadline.current = { mono: performance.now() + base, wall: Date.now() + base };
    setLeft(base);
  };
  const seatsHref = `/booking/${encodeURIComponent(eventId)}/seats`;
  const queueHref = `/queue/${encodeURIComponent(eventId)}`;
  const eventHref = `/events/${encodeURIComponent(eventId)}`;
  const clock = left !== null ? holdClock(left) : null;
  const sessionClock = sessionLeft !== null ? purchaseClock(sessionLeft) : null;
  /** 홀드가 먼저 만료됐을 때 세션에 결제용 3분 이상이 남아 있는가(좌석으로 돌아가 다시 고를 수 있다) */
  const canRetrySeats = sessionEndRef.current !== null && sessionEndRef.current - browserClock().now() > CHECKOUT_GRACE_MS;

  const leaveCheckout = useCallback(async () => {
    presenceStopRef.current?.();
    presenceStopRef.current = null;
    await Promise.race([endSession(), new Promise<void>((resolve) => setTimeout(resolve, 800))]);
  }, [endSession]);

  const shell = (children: React.ReactNode, bottomBar?: React.ReactNode) => (
    <AppShell
      bottomBar={bottomBar ?? null}
      booking={{
        title: event?.title ?? '주문·결제',
        subtitle: event?.line ?? '',
        backHref: seatsHref,
        backLabel: '좌석 선택으로 돌아가기',
        closeHref: eventHref,
        closeLabel: '예매를 끝내고 공연 상세로 가기',
        onClose: leaveCheckout,
        confirmLeave: phase === 'ready' && !expired,
        hold: phase !== 'ready' ? null : expired ? { text: '만료', ariaLabel: '홀드 시간 끝남', tone: 'expired' } : clock ? { text: clock.text.replace('홀드 ', ''), ariaLabel: clock.ariaLabel, tone: clock.tone } : null,
        holdOnDesktop: false,
      }}
    >
      <main className="page-main" id="main" tabIndex={-1}>
        {children}
      </main>
    </AppShell>
  );

  if (phase === 'ended') {
    return shell(
      <section className="state" role="alert" style={{ padding: '96px 24px 24px' }}>
        <h1 className="sr-only">주문·결제</h1>
        <span className="state-icon">
          <i className="ic ic-clock" aria-hidden="true" />
        </span>
        <h2 className="t-lg">예매 시간이 끝났습니다</h2>
        <span className="spinner muted" aria-hidden="true" />
      </section>,
    );
  }
  if (phase === 'failed') {
    return shell(
      <section className="state" role="alert" style={{ padding: '96px 24px 24px' }}>
        <h1 className="sr-only">주문·결제</h1>
        <span className="state-icon">
          <i className="ic ic-alert" aria-hidden="true" />
        </span>
        <h2 className="t-lg">주문 정보를 불러오지 못했습니다</h2>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => {
            setPhase('loading');
            setAttempt((a) => a + 1);
          }}
        >
          다시 시도
        </button>
      </section>,
    );
  }
  if (phase === 'reselect') {
    // 앞 결제가 실패한 홀드라 같은 좌석으로 이어서 주문할 수 없다. 홀드는 이미 풀었다
    return shell(
      <section className="state" role="alert" style={{ padding: '96px 24px 24px' }}>
        <h1 className="sr-only">주문·결제</h1>
        <span className="state-icon">
          <i className="ic ic-alert" aria-hidden="true" />
        </span>
        <h2 className="t-lg">좌석을 다시 골라 주세요</h2>
        <p className="t-sm muted">앞서 결제가 실패해 이 좌석으로는 이어서 주문할 수 없습니다. 요금은 청구되지 않습니다</p>
        <a className="btn btn-primary" href={canRetrySeats && seatsHref ? seatsHref : queueHref}>
          {canRetrySeats ? '좌석 다시 고르기' : '대기열로 돌아가기'}
        </a>
      </section>,
    );
  }
  if (phase === 'restricted' || phase === 'other-tab') {
    const seatText = hold?.seats?.map((s) => s.label).join(', ') ?? '';
    return shell(
      <div className="w-full px-4 pt-5 pb-8 md:px-6 md:pt-6 md:pb-10">
        <div className="col mx-auto w-full max-w-[600px]">
          <PaymentReturnCard kind={phase} seatText={seatText} totalText={formatWon(hold?.totalAmount ?? 0)} retryHref={seatsHref} appealHref="/my/appeals" />
          {phase === 'other-tab' ? (
            <a className="link-more mt-4 self-center" href="/my/orders">
              주문 내역 보기
              <i className="ic ic-chevron-right" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>,
    );
  }
  if (phase === 'ready' && expired && !hold) {
    // 들어올 때 이미 홀드가 끝나 있었다(읽기 404)
    return (
      <>
        {shell(
          <section className="state" role="alert" style={{ padding: '96px 24px 24px' }}>
            <h1 className="sr-only">주문·결제</h1>
            <span className="state-icon">
              <i className="ic ic-clock" aria-hidden="true" />
            </span>
            <h2 className="t-lg">홀드 시간이 끝났습니다</h2>
            <p className="t-sm muted">{canRetrySeats ? '요금은 청구되지 않습니다. 남은 예매 시간 안에 좌석을 다시 고를 수 있습니다' : '요금은 청구되지 않습니다. 대기열에 다시 입장해야 합니다'}</p>
            <a className="btn btn-primary" href={canRetrySeats && seatsHref ? seatsHref : queueHref}>
              {canRetrySeats ? '좌석 다시 고르기' : '대기열로 돌아가기'}
            </a>
          </section>,
        )}
        <HoldExpiredDialog queueHref={queueHref} {...(canRetrySeats ? { seatsHref } : {})} />
      </>
    );
  }
  if (phase === 'loading' || !hold || !event) {
    return shell(
      <div className="grid flex-1 place-items-center px-4 py-16" role="status">
        <div className="col items-center" style={{ gap: 12 }}>
          <span className="spinner muted" aria-hidden="true" />
          <p className="t-sm muted">주문 정보를 불러오는 중</p>
        </div>
      </div>,
    );
  }
  return (
    <CheckoutConsentProvider key={hold.holdId} initialAgreed={false} storageKey={`peaket.checkout.${hold.holdId}`}>
      <Ready eventId={eventId} hold={hold} event={event} seatsHref={seatsHref} queueHref={queueHref} canRetrySeats={canRetrySeats} expired={expired} setExpired={setExpired} setPhase={setPhase} admission={admission.current!} syncDeadline={syncDeadline} shell={shell} clock={clock} sessionClock={sessionClock} />
    </CheckoutConsentProvider>
  );
}

interface ReadyProps {
  eventId: string;
  hold: HoldView;
  event: { title: string; line: string; sellerName: string; seller?: SellerView; sortMode: CheckoutFormData['sortMode']; perPerson: number; refundFees: CheckoutFormData['refundFees'] };
  seatsHref: string;
  queueHref: string;
  /** 홀드가 먼저 만료됐을 때 세션에 결제용 3분보다 많이 남아 좌석 화면으로 돌아갈 수 있는가 */
  canRetrySeats: boolean;
  expired: boolean;
  setExpired(v: boolean): void;
  setPhase(p: Phase): void;
  admission: StoredAdmissionRef;
  /** 서버가 준 남은 시간으로 홀드 타이머를 맞춘다(결제 일시 정지로 멈춘 시간 반영, ADR-0085) */
  syncDeadline(remainingMs: number | undefined, frozen: boolean): void;
  shell(children: React.ReactNode, bottomBar?: React.ReactNode): React.ReactElement;
  clock: ReturnType<typeof holdClock> | null;
  sessionClock?: ReturnType<typeof purchaseClock> | null;
}

function Ready({ eventId, hold, event, seatsHref, queueHref, canRetrySeats, expired, setExpired, setPhase, admission, syncDeadline, shell, clock, sessionClock }: ReadyProps) {
  const { clear } = useCheckoutConsent();
  const [name, setName] = useState('');
  // 예매자 휴대폰은 서버가 계정 등록 번호로 채운다(ADR-0503). 화면은 가린 번호를 보이거나 [휴대폰 인증]을 둔다
  const contact = useAccountContact();
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'warning' } | null>(null);
  const [blocked, setBlocked] = useState<'sale-paused' | 'sale-ended' | 'no-id' | null>(null);
  const [flowView, setFlowView] = useState<AttemptView | null>(null);
  const flow = useRef<AttemptFlow | null>(null);
  const [pendingMethod, setPendingMethod] = useState<PayMethod | null>(null);
  const pendingMethodRef = useRef<PayMethod | null>(null);
  /** 이번 화면에서 주문을 만든 뒤 결제창까지 한 번에 이어 열지 */
  const autoPayRef = useRef(false);
  // 주문을 만들었으면 새로고침해도 다시 만들지 않는다(값은 주문 ID뿐이다, docs/frontend.md §3.12)
  const orderKey = `peaket.checkout.${hold.holdId}.order`;
  const [orderId, setOrderId] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem(orderKey);
    } catch {
      return null;
    }
  });
  const idem = useRef<{ key: string; body: string } | null>(null);
  const signer = useRef<PurchaseSigner | null>(null);
  const errorTypes = useRef<{ ApiError: typeof import('@peaket/api-client').ApiError; PurchaseKeyError: typeof import('@peaket/api-client/purchase').PurchaseKeyError; PaymentWindowError: typeof import('../windows').PaymentWindowError } | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // 이 회차 양도 잠금 안내: 늦게 와도 안내만 더할 뿐 결제를 막지 않는다. 실패하면 안내 없이 둔다(d5 §5.11)
  const [found, setFound] = useState<{ lockExpiresAt: string } | null>(null);
  useEffect(() => {
    let live = true;
    void loadCheckoutFraudLock((input, init) => fetch(`${ORIGINS.api}${String(input)}`, { ...init, credentials: 'include' }), eventId).then((r) => {
      if (live && r) setFound(r);
    });
    return () => {
      live = false;
    };
  }, [eventId]);
  const lockWarningText = found ? checkoutLockWarning(lockExpiresText(found.lockExpiresAt)) : null;

  const seats = useMemo(() => hold.seats ?? [], [hold.seats]);
  const total = hold.totalAmount ?? seats.reduce((n, s) => n + s.price, 0);
  const totalText = formatWon(total);
  const seatText = seats.map((s) => s.label).join(', ');
  const hasErrors = Boolean(errors.name || errors.phone);
  const buyer = buyerErrors(name);
  const formReason = orderId ? null : (buyer.name ?? contactBlockReason(contact.state));

  const attempt = flowView?.attempt ?? null;
  const attemptState = flowView?.status ?? 'idle';
  const method = flowView?.method ?? pendingMethod;
  const windowOpened = flowView?.windowOpened ?? false;
  const allowedMethods = attempt?.allowedPayMethods;
  // 결제 전에는 표준 네 가지 수단을 보인다(가상계좌는 서버 허용 목록을 받은 뒤에만 더한다)
  const methodOptions =
    allowedMethods && allowedMethods.length > 0
      ? PAY_METHODS.filter((m) => allowedMethods.includes(m))
      : PAY_METHODS.filter((m) => m !== 'VIRTUAL_ACCOUNT');
  // 토스는 키 종류에 따라 위젯(gck)과 결제창(ck)이 다르다. 위젯 키일 때만 SDK 위젯에 수단 선택을 맡긴다
  const tossWidget = attempt?.pg === 'TOSS' && isTossWidgetKey((attempt.checkout as { clientKey?: string }).clientKey ?? '');
  const methodChosen = tossWidget ? Boolean(flowView?.windowReady) : Boolean(method && methodOptions.includes(method));
  const methodReason = methodChosen ? null : '결제수단을 골라 주세요';
  const chooseMethod = (m: PayMethod) => {
    pendingMethodRef.current = m;
    setPendingMethod(m);
    flow.current?.selectMethod(m);
  };
  // 시도가 만들어진 뒤에는 서버가 허용한 수단만 남는다. 고른 수단이 빠졌으면 지운다(사용자가 다시 골라야 결제 버튼이 켜진다)
  useEffect(() => {
    if (!attempt || (attempt.pg === 'TOSS' && isTossWidgetKey((attempt.checkout as { clientKey?: string }).clientKey ?? ''))) return;
    const allowed = attempt.allowedPayMethods && attempt.allowedPayMethods.length > 0 ? attempt.allowedPayMethods : PAY_METHODS;
    const cur = flow.current?.view().method ?? pendingMethodRef.current;
    if (!cur || allowed.includes(cur)) return;
    pendingMethodRef.current = null;
    setPendingMethod(null);
    flow.current?.selectMethod(null);
  }, [attempt]);
  // 위젯까지 그린 뒤에만 결제를 켠다(M6). 주문 뒤라도 결제창을 열기 전에 시간이 끝나면 만료로 본다
  const payable = Boolean(orderId && attempt && flowView?.windowReady);
  const mode: PayMode = orderId
    ? expired && !windowOpened
      ? 'expired'
      : attemptState === 'exceeded'
        ? 'exceeded'
        : attemptState === 'paused'
          ? 'pay-paused'
          : payable
            ? 'consent'
            : 'ordered'
    : expired
      ? 'expired'
      : blocked === 'sale-paused'
        ? 'sale-paused'
        : blocked === 'sale-ended'
          ? 'sale-ended'
          : blocked === 'no-id'
            ? 'no-id'
            : 'consent';
  const shownNotice = notice ?? flowView?.notice ?? null;

  // 주문을 만들고 돌아온 화면이면 위젯까지 준비된 뒤 결제창을 이어서 연다(위젯형은 사용자가 위젯에서 수단을 고르고 결제한다)
  useEffect(() => {
    if (!autoPayRef.current || !orderId || !flowView?.windowReady) return;
    if (tossWidget) {
      autoPayRef.current = false;
      return;
    }
    if (!methodChosen) return;
    autoPayRef.current = false;
    void flow.current?.pay();
  }, [orderId, flowView?.windowReady, flowView?.mountTry, tossWidget, methodChosen]);

  // 주문이 생기면(새로고침으로 되찾은 주문 포함) 결제 시도를 시작한다.
  // 결제 시도 흐름은 주문 뒤에만 쓰여 첫 화면 JS에 싣지 않는다(docs/frontend.md §5.8 '결제 화면' 첫 JS 180kB)
  useEffect(() => {
    if (!orderId) return;
    let live = true;
    let f: AttemptFlow | null = null;
    let off = () => {};
    // bfcache로 돌아오면 멈춘 버튼을 풀고 새 시도를 준비한다(L13)
    const onShow = (e: PageTransitionEvent) => void f?.pageShown(e.persisted);
    window.addEventListener('pageshow', onShow);
    void Promise.all([import('../model/attempt-flow'), import('@peaket/api-client'), import('@peaket/api-client/purchase'), import('../windows')]).then(
      ([{ createAttemptFlow }, { ApiError }, { PurchaseKeyError }, { PaymentWindowError }]) => {
        if (!live) return;
        errorTypes.current = { ApiError, PurchaseKeyError, PaymentWindowError };
        const flowNow = makeFlow(createAttemptFlow);
        f = flowNow;
        flow.current = flowNow;
        if (pendingMethodRef.current) flowNow.selectMethod(pendingMethodRef.current);
        off = flowNow.subscribe(() => setFlowView(flowNow.view()));
        void flowNow.start();
      },
      () => {
        if (live) setNotice({ text: '결제를 준비하지 못했습니다. 다시 시도해 주세요', tone: 'danger' });
      },
    );
    return () => {
      live = false;
      window.removeEventListener('pageshow', onShow);
      off();
      f?.dispose();
      flow.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주문 ID가 바뀔 때만 시작한다
  }, [orderId]);

  /** 결제 시도 흐름을 만든다(주문 ID가 있을 때만 부른다) */
  const makeFlow = (createAttemptFlow: typeof import('../model/attempt-flow').createAttemptFlow): AttemptFlow => {
    if (!orderId) throw new Error('order');
    return createAttemptFlow({
      orderId,
      storage: sessionStorage,
      makeKey: () => crypto.randomUUID(),
      container: { methods: `#${TOSS_METHODS}`, agreement: `#${TOSS_AGREEMENT}` },
      // 위젯 자리가 그려진 뒤에 싣는다. 탭이 숨겨지면 멈추는 requestAnimationFrame 대신 타이머를 쓴다
      afterRender: () => new Promise((resolve) => setTimeout(resolve, 30)),
      api: {
        async start(body, key) {
          const [{ openPurchaseSession }, api, { sendPaymentAttempt }] = await Promise.all([
            import('@peaket/api-client/purchase'),
            import('@/shared/api'),
            import('@/entities/payment'),
          ]);
          const client = api.browserApiClient();
          if (!client) throw new Error('api client');
          signer.current ??= await openPurchaseSession({
            admissionToken: admission.admissionToken,
            ...(admission.serverEcdhPublicKey ? { serverEcdhPublicKey: admission.serverEcdhPublicKey } : {}),
            ...(admission.purchaseSessionExpiresAt ? { purchaseSessionExpiresAt: admission.purchaseSessionExpiresAt } : {}),
          });
          const r = await sendPaymentAttempt<unknown>(client, { eventId, orderId, body, idempotencyKey: key, purchase: signer.current });
          return { data: r.data, date: r.headers.get('date') };
        },
        refresh: async () => (await import('@/shared/api')).refreshFanToken(),
        loadWindow: async (a) => (await import('../windows')).loadPaymentWindow(a),
        problem: (e): AttemptProblem => {
          const { ApiError, PurchaseKeyError } = errorTypes.current!;
          if (e instanceof PurchaseKeyError) return { keyLost: e.reason === 'storage' ? 'storage' : 'ended' };
          return e instanceof ApiError ? { status: e.status, type: e.type, extensions: e.extensions, ...(e.retryAfter !== null && Number.isFinite(Number(e.retryAfter)) ? { retryAfterSeconds: Number(e.retryAfter) } : {}) } : {};
        },
        windowFailureOf: (e) => {
          const { PaymentWindowError } = errorTypes.current!;
          return e instanceof PaymentWindowError ? e.reason : 'failed';
        },
      },
      hooks: {
        ended: () => setPhase('ended'),
        accepted: () => window.location.replace(`/booking/${encodeURIComponent(eventId)}/result?order=${encodeURIComponent(orderId)}`),
        gone: () => setExpired(true),
        deadline: syncDeadline,
        // 수집 전송은 화면 관측(RUM) 단계가 붙인다. 그때까지는 콘솔에 사건 이름만 남긴다(G-25)
        sdkLoadFailed: (pg) => console.warn('sdk_load_failed', { pg }),
      },
    });
  };

  // 판매 재개를 알려 주는 길이 아직 없어(실시간은 HOT-357) 잠시 뒤 다시 주문할 수 있게 한다. 여전히 정지면 서버가 423으로 답한다
  useEffect(() => {
    if (blocked !== 'sale-paused') return;
    const t = setTimeout(() => {
      setBlocked(null);
      setNotice(null);
      // 한꺼번에 다시 몰리지 않게 위로만 0~20% 퍼뜨린다(docs/frontend.md §4.1 '기다림')
    }, PAUSED_RETRY_MS * (1 + Math.random() * 0.2));
    return () => clearTimeout(t);
  }, [blocked]);

  /** 실패를 화면으로 옮긴다 */
  const apply = (out: OrderOutcome) => {
    switch (out.kind) {
      case 'ended':
      case 'refresh':
        return setPhase('ended');
      case 'hold-gone':
        return setExpired(true);
      case 'restricted':
        // 서버가 그 구매 세션의 홀드를 모두 풀었다(createOrder 403 booking-restricted)
        sessionStorage.removeItem(`peaket.hold.${eventId}`);
        return setPhase('restricted');
      case 'other-tab':
        // 같은 세션의 주문이면 주문 ID를 받아 잇는다(응답을 잃은 뒤 다시 누름, ADR-0255)
        if (out.orderId) {
          sessionStorage.setItem(orderKey, out.orderId);
          return setOrderId(out.orderId);
        }
        return setPhase('other-tab');
      case 'no-id':
        return setBlocked('no-id');
      case 'sale-paused':
        setNotice({ text: '판매가 잠시 멈췄습니다. 고른 좌석은 홀드 시간 동안 유지됩니다', tone: 'danger' });
        return setBlocked('sale-paused');
      case 'sale-ended':
        setNotice({ text: '판매 시간이 끝나 주문할 수 없습니다', tone: 'warning' });
        return setBlocked('sale-ended');
      case 'consent':
        clear();
        return setNotice({ text: '동의 문안이 바뀌었습니다. 내용을 다시 확인하고 동의해 주세요', tone: 'warning' });
      case 'contact':
        // 계정 등록 번호가 없다(422 contact-required): 연락처를 다시 읽고 [휴대폰 인증]을 보인다
        contact.reload();
        return setErrors((e) => ({ ...e, phone: '휴대폰 인증으로 연락처를 등록해 주세요' }));
      case 'input':
        return setNotice({ text: '입력한 내용을 확인해 주세요', tone: 'danger' });
      default:
        return setNotice({ text: '요청을 처리하지 못했습니다. 다시 시도해 주세요', tone: 'danger' });
    }
  };

  const pay = async () => {
    if (busy) return;
    if (orderId) {
      if (!methodChosen) return;
      autoPayRef.current = false;
      const f = flow.current;
      if (!f) return;
      if (flowView?.attempt && flowView.windowReady) return f.pay();
      return f.start(method ?? undefined);
    }
    if (!methodChosen || !method) return;
    setNotice(null);
    autoPayRef.current = false;
    const contactReason = contactBlockReason(contact.state);
    const errs = { ...buyerErrors(name), ...(contactReason ? { phone: contactReason } : {}) };
    setErrors(errs);
    if (errs.name || errs.phone) {
      // 오류 칸으로 초점을 옮긴다(d5 §5.11 '입력 오류'). 연락처는 입력 칸이 아니라 [휴대폰 인증] 버튼으로 간다
      requestAnimationFrame(() => (errs.name ? nameRef.current : document.querySelector<HTMLElement>('#co-phone button'))?.focus());
      return;
    }
    setBusy(true);
    try {
      const [{ ApiError, FAN_OPERATIONS: OPERATIONS }, { PurchaseKeyError, openPurchaseSession }, api, { sendOrder }] = await Promise.all([
        import('@peaket/api-client'),
        import('@peaket/api-client/purchase'),
        import('@/shared/api'),
        import('../model/order-send'),
      ]);
      const client = api.browserApiClient();
      if (!client) return apply({ kind: 'retry' });
      const body = { holdId: hold.holdId, buyer: { name: name.trim() }, consents: { provisionToSeller: true, salesTerms: true, consentVersion: ORDER_CONSENT_VERSION } };
      idem.current = orderIdempotencyKey(idem.current, JSON.stringify(body), () => crypto.randomUUID());
      try {
        signer.current ??= await openPurchaseSession({
          admissionToken: admission.admissionToken,
          ...(admission.serverEcdhPublicKey ? { serverEcdhPublicKey: admission.serverEcdhPublicKey } : {}),
          ...(admission.purchaseSessionExpiresAt ? { purchaseSessionExpiresAt: admission.purchaseSessionExpiresAt } : {}),
        });
      } catch (e) {
        return apply(e instanceof PurchaseKeyError && e.reason !== 'storage' ? { kind: 'ended' } : { kind: 'retry' });
      }
      const send = () => sendOrder<{ orderId: string; amount: number }>(client, { eventId, body, idempotencyKey: idem.current!.key, purchase: signer.current! });
      let refreshed = false;
      for (;;) {
        try {
          const r = await send();
          autoPayRef.current = true;
          setOrderId(r.data.orderId);
          sessionStorage.setItem(orderKey, r.data.orderId);
          return;
        } catch (e) {
          if (e instanceof PurchaseKeyError) return apply(e.reason === 'storage' ? { kind: 'retry' } : { kind: 'ended' });
          const out = orderOutcome(e instanceof ApiError ? { status: e.status, type: e.type, extensions: e.extensions } : {});
          if (out.kind === 'other-tab' && out.orderId) {
            const { recoverOrderedHold } = await import('../model/failed-order');
            if ((await recoverOrderedHold(client, { orderId: out.orderId, holdId: hold.holdId, purchase: signer.current! })) === 'reselect') {
              clearDraft(eventId);
              return setPhase('reselect');
            }
          }
          if (out.kind !== 'refresh' || refreshed) return apply(out);
          refreshed = true;
          const r2 = await api.refreshFanToken();
          if (r2 !== 'ok') return apply(r2 === 'rejected' ? { kind: 'ended' } : { kind: 'retry' });
        }
      }
    } catch {
      // 코드 조각을 받지 못했거나 저장소를 쓰지 못했다
      apply({ kind: 'retry' });
    } finally {
      setBusy(false);
    }
  };

  const verify = (
    <Suspense
      fallback={
        <button className="btn btn-primary btn-lg grow min-w-fit md:flex-none" type="button" aria-disabled="true">
          휴대폰 본인확인
        </button>
      }
    >
      <VerifyIdentityButton className="btn btn-primary btn-lg grow min-w-fit md:flex-none">
        <i className="ic ic-phone" aria-hidden="true" />
        휴대폰 본인확인
      </VerifyIdentityButton>
    </Suspense>
  );

  const payProps = {
    mode,
    amountText: totalText,
    holdText: clock ? clock.text.slice(clock.text.indexOf(' ') + 1) : '',
    holdAria: clock?.ariaLabel ?? '',
    ...(sessionClock ? { sessionText: sessionClock.text.slice(sessionClock.text.indexOf(' ') + 1), sessionAria: sessionClock.ariaLabel } : {}),
    onPay: () => void pay(),
    formReason,
    methodReason,
    busy: busy || (flowView?.busy ?? false),
    verify,
  };

  const data: CheckoutFormData = {
    title: event.title,
    line: event.line,
    seatText,
    seats,
    grades: gradeLines(seats),
    totalText,
    sellerName: event.sellerName,
    seller: event.seller!,
    sortMode: event.sortMode,
    perPerson: event.perPerson,
    refundFees: event.refundFees,
  };

  return (
    <>
      {shell(
        <CheckoutForm
          data={data}
          payPanel={<PayAction layout="panel" {...payProps} />}
          top={
            <>
              {hasErrors ? (
                <div className="error-summary" role="alert" aria-labelledby="err-h">
                  <strong id="err-h">결제하기 전에 {[errors.name, errors.phone].filter(Boolean).length}곳을 고쳐 주세요</strong>
                  {errors.name ? <a href="#co-name">{errors.name}</a> : null}
                  {errors.phone ? <a href="#co-phone">{errors.phone}</a> : null}
                </div>
              ) : null}
              {/* 낭독 영역은 미리 두고 안의 글만 바꾼다(새로 끼우면 읽히지 않을 수 있다, L13) */}
              <div role="alert">
                {shownNotice ? (
                  <div className={`banner banner-${shownNotice.tone}`}>
                    <i className="ic ic-alert-circle" aria-hidden="true" />
                    <div className="banner-body">{shownNotice.text}</div>
                  </div>
                ) : null}
              </div>
              {expired && (!orderId || !windowOpened) ? <HoldExpiredNotice queueHref={queueHref} {...(canRetrySeats ? { seatsHref } : {})} /> : null}
              {blocked === 'no-id' ? (
                <div className="banner banner-info" role="status">
                  <i className="ic ic-info" aria-hidden="true" />
                  <div className="banner-body col" style={{ gap: 6 }}>
                    <span>주문하려면 본인확인이 필요합니다. 확인을 마친 뒤 다시 결제해 주세요</span>
                    <button className="btn btn-outline btn-sm self-start" type="button" onClick={() => setBlocked(null)}>
                      본인확인을 마쳤습니다
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          }
          buyer={
            <>
              <div className="field">
                <label className="label" htmlFor="co-name">
                  예매자 이름 <span className="opt">(필수)</span>
                </label>
                <input ref={nameRef} className={errors.name ? 'input is-error' : 'input'} id="co-name" type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? 'co-name-e' : undefined} />
                {errors.name ? (
                  <span className="error-msg" id="co-name-e">
                    <i className="ic ic-alert-circle" aria-hidden="true" />
                    {errors.name}
                  </span>
                ) : null}
              </div>
              <Suspense fallback={<span className="hint">연락처를 확인하고 있습니다</span>}>
                <ContactPhoneField id="co-phone" label="휴대폰 번호" state={contact.state} onReload={contact.reload} error={errors.phone} disabled={busy || !!orderId} />
              </Suspense>
            </>
          }
          lockNote={
            lockWarningText ? (
              <div className="banner banner-warning" role="note">
                <i className="ic ic-lock" aria-hidden="true" />
                <div className="banner-body">{lockWarningText}</div>
              </div>
            ) : null
          }
          payment={
            <section className="col" style={{ gap: 12 }} aria-labelledby="co-pay-h">
              <h2 className="t-lg" id="co-pay-h">
                결제수단
              </h2>
              {attempt?.switched ? (
                <div className="banner banner-info" role="status">
                  <i className="ic ic-info" aria-hidden="true" />
                  <div className="banner-body">결제사 사정으로 다른 결제사로 결제합니다</div>
                </div>
              ) : null}
              {orderId && !attempt ? (
                <p className="t-sm muted" role="status">
                  결제를 준비하고 있습니다
                </p>
              ) : null}
              {tossWidget ? (
                <Fragment key={flowView?.mountTry ?? 0}>
                  <p className="t-sm muted">결제수단은 아래 토스페이먼츠 결제 위젯에서 선택합니다</p>
                  <div id={TOSS_METHODS} />
                  <div id={TOSS_AGREEMENT} />
                </Fragment>
              ) : (
                <fieldset className="col" style={{ gap: 8 }}>
                  <legend className="label" style={{ marginBottom: 6 }}>
                    결제수단 고르기 (필수)
                  </legend>
                  <div className="row wrap" role="radiogroup" aria-label="결제수단" style={{ gap: '8px 24px' }}>
                    {methodOptions.map((m) => (
                      <label className="check-row" key={m} htmlFor={`co-m-${m}`}>
                        <input className="rd" id={`co-m-${m}`} type="radio" name="co-pay-method" value={m} checked={method === m} onChange={() => chooseMethod(m)} />
                        {METHOD_LABEL[m]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {process.env.NEXT_PUBLIC_PEAKET_PG_SIMULATOR === '1' && attempt?.pg === 'SIMULATOR' ? <p className="t-sm muted">데모 결제창입니다. 실제 요금은 청구되지 않습니다</p> : null}
              {attemptState === 'unavailable' ? (
                <button className="btn btn-outline btn-sm self-start" type="button" onClick={() => void flow.current?.start(method ?? undefined)}>
                  결제 준비 다시 시도
                </button>
              ) : null}
              {flowView?.windowFailed ? (
                <button className="btn btn-outline btn-sm self-start" type="button" onClick={() => void flow.current?.retryWindow()}>
                  다시 시도
                </button>
              ) : null}
            </section>
          }
        />,
        <PayAction layout="bar" {...payProps} />,
      )}
      {expired && (!orderId || !windowOpened) ? <HoldExpiredDialog queueHref={queueHref} {...(canRetrySeats ? { seatsHref } : {})} /> : null}
    </>
  );
}
