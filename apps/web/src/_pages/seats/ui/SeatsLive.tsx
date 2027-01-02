'use client';
// SCR-010 좌석 선택의 실제 화면(d5 §5.10, docs/frontend.md §4.2.2·§5.2, BUILD_ORDER HOT-350 ①, ADR-0224).
// 대기실이 탭 저장소에 둔 입장 저장값을 읽어 구매 세션 키를 열고(첫 스냅샷에 임시 공개키를 싣는다), 좌석맵 Worker에 좌석맵 파일·스냅샷을 맡긴다.
// 좌석맵 패키지·서명기는 늦게 가져온다(첫 JS 예산, §5.8). 캔버스는 효과 안에서 만든다: OffscreenCanvas로 넘긴 캔버스는 다시 넘길 수 없어 다시 시도·Strict Mode마다 새로 만든다.
// 고른 좌석의 홀드·요약은 HOT-353, 접근성 목록은 HOT-354, 실시간 좌석 델타·구독·연결 배너는 HOT-357(BAT-182)에서 이었다.
// 관제 명령 7의 운영 공지는 대기 상태 파일 구간 0의 banner를 읽어 상태 배너 아래에 둔다(ADR-0437, use-seat-notice.ts).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NoticeBanner } from '@peaket/ds/NoticeBanner';
import { PriceTierLegend } from '@peaket/ds/PriceTierLegend';
import { SeatLegend, type SeatStatus } from '@peaket/ds/SeatStatusBadge';
import type { FromWorker, SeatMapClient } from '@peaket/seatmap';
import type { PurchaseSigner } from '@peaket/api-client/purchase';
import Link from 'next/link';
import { createActor } from 'xstate';
import { createExpiryCheck, type PresenceHandle } from '@/features/purchase-session/controller';
import { ORIGINS } from '@/shared/config/origins';
import { browserClock } from '@/shared/lib/clock';
import { holdClock, purchaseClock } from '@/shared/lib/hold-clock';
import { CHECKOUT_GRACE_MS, clearQueueResume, clearSelectionDeadline, selectionDeadlineMs, writeSelectionDeadline } from '@/shared/lib/queue-session';
import { useStickyInset } from '@/shared/lib/sticky-inset';
import { RestrictedViewNote } from '@/shared/ui/RestrictedViewNote';
import { AppShell } from '@/widgets/app-shell';
import { admissionExpiryMs, canPick, clearAdmission, connectionBanner, createGesture, createHoverTracker, errorPhase, readAdmission, seatmapLayoutUrl, snapshotUrl, streamUrl, tierNames, tierRank, wheelFactor, type GestureCommand, type SeatsPhase } from '../model/live';
import { defaultWish, validWish } from '../model/auto-wish';
import type { AutoFailure, Booking, HeldState, HoldResult, Wish } from '../model/booking-runtime';
import type { BookingNotice, SeatPick } from '../model/booking-machine';
import { noticeText } from '../model/hold-notice';
import { connectionEvent, connectionMachine } from '../model/connection-machine';
import type { ListSection, OpenSection } from '../model/seat-list';
import type { AutoWishFormProps } from './AutoWishForm';
import { GoneState } from './GoneState';
import { LiveSummary } from './LiveSummary';
import { NextNoticeText } from './NextNoticeText';
import { type ShownNotice, useSeatNotice } from './use-seat-notice';

type SeatListView = typeof import('./SeatList').SeatList;
/** 홀드 연장 안내를 띄우는 남은 시간(ms) */
const EXTEND_PROMPT_MS = 2 * 60_000;
// 연장 안내 대화상자는 필요할 때만 싣는다(첫 화면 JS 예산)
const ExtendPromptDialogLazy = lazy(() => import('./ExtendPromptDialog').then((m) => ({ default: m.ExtendPromptDialog })));
/** 멈춘 홀드를 다시 읽는 간격(초) [가정] */
const FROZEN_REREAD_TICKS = 10;
const SEAT_LEGEND: readonly SeatStatus[] = ['available', 'held-by-others', 'mine', 'sold', 'unavailable', 'wheelchair'];
/** [+]·[−] 배율(엔진 ZOOM_STEP과 같다. 좌석맵 패키지를 첫 묶음에 넣지 않으려고 글자로 둔다) */
const ZOOM_STEP = 1.5;
/** Retry-After가 있는 503·429를 스스로 다시 받는 횟수 [가정] */
const AUTO_RETRY_MAX = 3;
/** 일시 정지 뒤 다시 홀드를 받기까지 [가정] */
const PAUSED_RETRY_MS = 10_000;
/** 회차 요약이 오기 전의 1인 매수 한도 [가정](서버가 422로 다시 본다) */
const DEFAULT_LIMIT = 4;

const holdKey = (eventId: string) => `peaket.hold.${eventId}`;
/** 결제 화면이 홀드를 다시 읽을 값(docs/frontend.md §3.12) */
function clearHold(eventId: string): void {
  try {
    sessionStorage.removeItem(holdKey(eventId));
  } catch {
    /* 저장소를 못 쓰면 지울 것도 없다 */
  }
}

function savedHoldId(eventId: string): string | undefined {
  try {
    const v = JSON.parse(sessionStorage.getItem(holdKey(eventId)) ?? 'null') as { holdId?: unknown } | null;
    return typeof v?.holdId === 'string' && v.holdId ? v.holdId : undefined;
  } catch {
    return undefined;
  }
}

function savedHoldSeatIds(eventId: string): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(holdKey(eventId)) ?? 'null') as { holdId?: unknown; seatIds?: unknown } | null;
    if (typeof v?.holdId !== 'string' || !v.holdId || !Array.isArray(v.seatIds)) return [];
    return [...new Set(v.seatIds.filter((id): id is string => typeof id === 'string' && id.length > 0))].slice(0, 64);
  } catch {
    return [];
  }
}

function saveHold(eventId: string, h: HoldResult): void {
  try {
    sessionStorage.setItem(holdKey(eventId), JSON.stringify({ holdId: h.holdId, seatIds: h.seatIds, expiresAt: h.expiresAt }));
  } catch {
    /* 저장하지 못해도 이 화면에서 결제로 넘어간다 */
  }
}
/** 예매 시간이 끝났을 때 안내를 보이고 대기실로 옮기기까지 [가정](d5 §5.10 '버튼 없이 넘어가는 중') */
const LEAVE_AFTER_MS = 2500;

interface Head {
  title: string;
  subtitle: string;
  tiers: { tierId: string; name: string; price: number }[];
  /** 1인 매수 한도 */
  limit: number;
  /** 자동 배정 공연 */
  auto: boolean;
}
type View = Extract<FromWorker, { type: 'view' }>;

const dateText = (iso: string | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' }).format(d);
};

/** 회차 공개 요약(머리·가격표). 실패해도 좌석맵은 그린다 */
async function loadHead(eventId: string, signal: AbortSignal): Promise<Head | null> {
  try {
    const [{ ensureBrowserApi }, { getEvent }] = await Promise.all([import('@/shared/api'), import('@peaket/api-client/endpoints/catalog')]);
    if (!ensureBrowserApi()) return null;
    const { data: e } = await getEvent(eventId, { signal });
    const tiers = (e.priceTiers ?? []).flatMap((t) => (t.tierId && t.name && typeof t.price === 'number' ? [{ tierId: t.tierId, name: t.name, price: t.price }] : []));
    return { title: e.title ?? '좌석 선택', subtitle: [dateText(e.startsAt), e.placeName].filter(Boolean).join(' · '), tiers: [...tiers].sort((a, b) => b.price - a.price), limit: e.perPersonLimit ?? DEFAULT_LIMIT, auto: e.seatAssignment === 'AUTO' };
  } catch {
    return null;
  }
}

const themeNow = (): 'light' | 'dark' => (document.documentElement.dataset.seedUserColorScheme === 'dark' ? 'dark' : 'light');

/** 자동 배정 공연의 진행·결과와 다시 고를 수 없는 실패(d5 §5.10 ⑦) */
function AutoState({ kind, eventId, seats }: { kind: 'assigning' | 'done' | 'expired' | 'unavailable'; eventId: string; seats: string[] }) {
  const text =
    kind === 'assigning'
      ? '좌석을 배정하는 중'
      : kind === 'done'
        ? '배정 결과'
        : kind === 'expired'
          ? '홀드 시간이 끝나 좌석이 풀렸습니다. 요금은 청구되지 않습니다'
          : '자동 좌석 배정을 지금 쓸 수 없습니다';
  return (
    <section className="state" role={kind === 'assigning' || kind === 'done' ? 'status' : 'alert'} style={{ padding: '96px 24px 24px' }}>
      <h1 className="sr-only">좌석 선택</h1>
      {kind === 'assigning' ? <span className="spinner tx-link" aria-hidden="true" /> : kind === 'done' ? null : <i className="ic ic-alert" aria-hidden="true" />}
      <h2 className="t-lg">{text}</h2>
      {kind === 'done' ? <strong className="t-xl">{seats.join(', ')}</strong> : null}
      {kind === 'assigning' || kind === 'done' ? null : (
        <Link className="btn btn-primary" href={`/events/${encodeURIComponent(eventId)}`}>
          공연 정보로 돌아가기
        </Link>
      )}
    </section>
  );
}

type AutoWishProps = AutoWishFormProps;
/** 자동 배정 결과 유형 → 안내 문구(d5 §5.10 ⑦, ADR-0043) */
const AUTO_RESULT_LABEL: Readonly<Record<string, string>> = {
  FIRST: '1순위 연석',
  FIRST_SPLIT: '1순위 분리 좌석',
  SECOND: '2순위 연석',
  SECOND_SPLIT: '2순위 분리 좌석',
};
const wonText = (n: number): string => `₩${n.toLocaleString('ko-KR')}`;

/** 자동 배정 결과 카드(CMP-057 result, d5 §5.10 ⑦): 좌석·금액·결과 유형과 결제하기·반납 */
function AutoResult({
  held,
  tiers,
  checkoutHref,
  holdText,
  notice,
  releasing,
  onRelease,
}: {
  held: HeldState;
  tiers: readonly { tierId: string; name: string }[];
  checkoutHref: string;
  holdText: string | null;
  notice: string;
  releasing: boolean;
  onRelease(): void;
}) {
  const labels = held.seats?.map((s) => s.label) ?? held.seatIds;
  const tierNameOf = (tierId: string, tierName?: string): string => tierName || tiers.find((t) => t.tierId === tierId)?.name || tierId;
  const tierNames = [...new Set((held.seats ?? []).map((s) => tierNameOf(s.tierId, s.tierName)))];
  const resultLabel = held.assignResult ? AUTO_RESULT_LABEL[held.assignResult] : undefined;
  return (
    <div className="col px-4 pt-5 pb-8 md:items-center md:px-0 md:py-10 lg:py-12">
      <h1 className="sr-only">좌석 선택</h1>
      <section className="card pad-lg col w-full md:max-w-[480px] lg:max-w-[520px]" style={{ gap: 18 }} aria-labelledby="auto-result-h" aria-live="polite">
        <div className="row between">
          <h2 className="t-lg" id="auto-result-h">
            배정 결과
          </h2>
          {resultLabel ? <span className="badge badge-primary">{resultLabel}</span> : null}
        </div>
        <div className="col" style={{ gap: 4 }}>
          {tierNames.length > 0 ? <span className="t-sm muted">{tierNames.join(' · ')}</span> : null}
          <strong className="t-xl">{labels.join(', ')}</strong>
        </div>
        <RestrictedViewNote seats={held.seats ?? []} />
        <dl className="kv">
          {held.totalAmount !== undefined ? (
            <>
              <dt>결제 금액</dt>
              <dd className="kv-total num">{wonText(held.totalAmount)}</dd>
            </>
          ) : null}
          {holdText ? (
            <>
              <dt>남은 홀드 시간</dt>
              <dd className="num">{holdText}</dd>
            </>
          ) : null}
        </dl>
        {notice ? (
          <p className="error-msg" role="alert">
            {notice}
          </p>
        ) : null}
        <div className="col gap-[18px] lg:flex-row-reverse lg:gap-2">
          <Link className="btn btn-primary btn-lg w-full lg:w-auto lg:flex-1" href={checkoutHref}>
            결제하기
          </Link>
          <button className="btn btn-secondary btn-lg w-full lg:w-auto lg:flex-1" type="button" onClick={onRelease} disabled={releasing} aria-busy={releasing}>
            {releasing ? '반납하는 중' : '반납하고 직접 고르기'}
          </button>
        </div>
      </section>
    </div>
  );
}

/** 좌석 화면 위쪽 안내 띠. 상태가 바뀌며 끼고 빠지는 요소가 지도 형제(인덱스)를 밀지 않도록 컴포넌트 하나로 묶는다(캔버스 remount 방지) */
function SeatNotices({
  liveBanner,
  liveSections,
  paused,
  saleEnded,
  notice,
}: {
  liveBanner: ReturnType<typeof connectionBanner>;
  liveSections: { visible: number; subscribed: number } | null;
  paused: boolean;
  saleEnded: boolean;
  notice: ShownNotice | null;
}) {
  return (
    <>
      {liveBanner ? (
        <NoticeBanner tone={liveBanner.tone} role="status" className="mx-4 md:mx-0">
          {liveBanner.title}
        </NoticeBanner>
      ) : null}
      {liveSections && liveSections.subscribed > 0 ? (
        <p className="sr-only" role="status">
          실시간으로 {liveSections.subscribed}개 구역의 좌석을 받고 있습니다
        </p>
      ) : null}
      {paused ? (
        <NoticeBanner tone="danger" icon="pause" role="alert" title="판매가 잠시 멈췄습니다." className="mx-4 md:mx-0">
          고른 좌석은 홀드 시간 동안 유지됩니다
        </NoticeBanner>
      ) : null}
      {saleEnded ? (
        <NoticeBanner tone="warning" icon="calendar" role="alert" className="mx-4 md:mx-0">
          판매 시간이 끝나 좌석을 새로 고를 수 없습니다. 이미 고른 좌석은 남은 시간 안에 결제할 수 있습니다
        </NoticeBanner>
      ) : null}
      {notice ? (
        <NoticeBanner tone="announce" icon="megaphone" role="status" title="운영 공지" className="mx-4 md:mx-0">
          {notice.text}
          {notice.next ? <NextNoticeText next={notice.next} /> : null}
        </NoticeBanner>
      ) : null}
    </>
  );
}

/** 희망 조건을 (다시) 골라 이어 갈 수 있는 실패인가 */
const canChooseAgain = (v: string | null): v is AutoWishFormProps['reason'] => v === 'choose' || v === 'no-match' || v === 'wish-error';

/** 희망 조건을 고르는 카드(d5 §5.10 ⑦ '수동 선택'). 필요한 사람만 받는다(첫 JS 예산, §5.8). 받지 못하면 그 자리에서 다시 시도한다 */
function AutoWish(props: AutoWishProps) {
  const [Form, setForm] = useState<typeof import('./AutoWishForm').AutoWishForm | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    import('./AutoWishForm').then(
      (m) => setForm(() => m.AutoWishForm),
      () => setFailed(true),
    );
  }, []);
  useEffect(load, [load]);
  if (Form) return <Form {...props} />;
  return (
    <section className="state" role={failed ? 'alert' : 'status'} style={{ padding: '96px 24px 24px' }}>
      <h1 className="sr-only">좌석 선택</h1>
      {failed ? (
        <>
          <h2 className="t-lg">희망 조건을 불러오지 못했습니다</h2>
          <button className="btn btn-primary" type="button" onClick={load}>
            다시 시도
          </button>
        </>
      ) : (
        <>
          <span className="spinner muted" aria-hidden="true" />
          <p className="t-sm muted">희망 조건을 불러오는 중</p>
        </>
      )}
    </section>
  );
}

export function SeatsLive({ eventId }: { eventId: string }) {
  const [phase, setPhase] = useState<SeatsPhase>('loading');
  /** 화면을 열 때부터 이어 갈 예매 세션이 없었다(입장 값 없음 'none' · 지난 세션이 끝남 'expired'). 예매 중 시간이 끝난 것과 글을 가른다 */
  const [staleStart, setStaleStart] = useState<'none' | 'expired' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [head, setHead] = useState<Head | null>(null);
  const [view, setView] = useState<View | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<SeatMapClient | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  // 아래 요약 띠의 실제 높이를 아래 스크롤 여백으로(docs/frontend.md §5.11 '초점이 가려지지 않게', BAT-171)
  const summaryBarRef = useStickyInset('bottom');
  const listedRef = useRef<number | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [listView, setListView] = useState<SeatListView | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [listSections, setListSections] = useState<ListSection[] | null>(null);
  const [openSection, setOpenSection] = useState<OpenSection | null>(null);
  const viewRef = useRef<View | null>(null);
  const sessionRef = useRef<PurchaseSigner | null>(null);
  const presenceStopRef = useRef<PresenceHandle | null>(null);
  const bookingRef = useRef<Booking | null>(null);
  const [restrictedViewSeats, setRestrictedViewSeats] = useState(0);
  const [booking, setBooking] = useState<{ value: string; picks: SeatPick[]; notice: BookingNotice | null; limit: number; extended: boolean } | null>(null);
  const [auto, setAuto] = useState<'assigning' | 'done' | AutoFailure | null>(null);
  /** 자동 배정 결과 반납 요청이 가는 중인가 */
  const [autoReleasing, setAutoReleasing] = useState(false);
  /** 희망 조건으로 배정을 요청한다(자동 배정 공연에서만 있다). 처음과 다시 고른 때가 같은 길이다 */
  const assignRef = useRef<((wish: Wish | null) => Promise<void>) | null>(null);
  /** 마지막으로 보낸 희망 조건(실패 뒤 카드의 처음 값) */
  const lastWishRef = useRef<Wish | null>(null);
  const [heldLeft, setHeldLeft] = useState<number | null>(null);
  const [sessionLeft, setSessionLeft] = useState<number | null>(null);
  /** 예매 세션 TTL 시한(서버 보정 시각 ms, 25분 + 연장·결제 진입 3분). 홀드와 별개로 항상 흐른다 */
  const [selectionEndsAt, setSelectionEndsAt] = useState<number | null>(null);
  const sessionEndRef = useRef<number | null>(null);
  /** 마지막으로 읽은 홀드 답의 세션 시한 */
  const heldDeadlineRef = useRef<number | null>(null);
  /** 남은 시간이 2분 이하일 때 한 번 띄우는 연장 안내 대화상자 */
  const [extendPromptOpen, setExtendPromptOpen] = useState(false);
  const extendPromptedRef = useRef<string | null>(null);
  const lastBookingValueRef = useRef<string | null>(null);
  /** 이 화면 실행이 ended·invalid로 끝났는가. 끝난 뒤 도착한 워커 메시지가 화면을 되살리지 않게 한다 */
  const endedRef = useRef(false);
  /** 좌석 연결 상태 기계의 지금 상태(배너) */
  const [connection, setConnection] = useState<{ state: string; degraded: boolean }>({ state: 'connecting', degraded: false });
  /** Worker가 알린 구독 목록(화면 낭독기용 요약) */
  const [liveSections, setLiveSections] = useState<{ visible: number; subscribed: number } | null>(null);
  /** 이번 화면에서 401로 토큰을 갱신했는가(한 번만) */
  const refreshedRef = useRef(false);
  const autoRetriesRef = useRef(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    endedRef.current = false;
    setPhase('loading');
    setStaleStart(null);
    setView(null);
    viewRef.current = null;
    setExtendPromptOpen(false);
    extendPromptedRef.current = null;
    heldDeadlineRef.current = null;
    lastBookingValueRef.current = null;
    let live = true;
    let drawn = false;
    const abort = new AbortController();
    const cleanups: Array<() => void> = [];
    // 연결 상태 기계(docs/frontend.md §3.5): Worker의 connection 알림을 넣고, ended면 까닭별 화면으로 간다
    setConnection({ state: 'connecting', degraded: false });
    setLiveSections(null);
    const connActor = createActor(connectionMachine);
    const connSub = connActor.subscribe((snap) => {
      if (!live) return;
      const state = String(snap.value);
      setConnection({ state, degraded: snap.context.degraded });
      // 4401 만료(token-expired)는 '예매 시간이 끝났습니다'(ended), 무효·권한 없음은 '세션 무효'(invalid)다(감독 결정 2026-11-20)
      if (state === 'ended') {
        endedRef.current = true;
        setPhase(snap.context.endReason === 'token-expired' ? 'ended' : 'invalid');
      }
    });
    connActor.start();
    cleanups.push(() => {
      connSub.unsubscribe();
      connActor.stop();
    });

    const start = async () => {
      const adm = readAdmission(eventId, sessionStorage);
      if (!adm) {
        endedRef.current = true;
        // 입장 값 없이 열었다(직접 주소·다른 탭에서 끝남): 예매 중에 끝난 것이 아니라 대기열부터 다시 들어간다(2026-12-21 소유자 피드백)
        if (live) setStaleStart('none');
        return setPhase('ended');
      }
      const layoutUrl = seatmapLayoutUrl(eventId, adm.seatmapLayoutPath);
      if (!ORIGINS.api) return setPhase('failed');

      // 입장 토큰을 처음 쓰기 전에 구매 세션 키를 연다(첫 스냅샷의 임시 공개키, ADR-0221 결정 3)
      const { PurchaseKeyError, openPurchaseSession } = await import('@peaket/api-client/purchase');
      let ephemeralKey: string;
      try {
        const session = await openPurchaseSession({
          admissionToken: adm.admissionToken,
          ...(adm.serverEcdhPublicKey ? { serverEcdhPublicKey: adm.serverEcdhPublicKey } : {}),
          ...(adm.purchaseSessionExpiresAt ? { purchaseSessionExpiresAt: adm.purchaseSessionExpiresAt } : {}),
        });
        sessionRef.current = session;
        ephemeralKey = session.clientPublicKey;
      } catch (e) {
        if (live) {
          const next = e instanceof PurchaseKeyError && e.reason !== 'storage' ? 'invalid' : 'failed';
          if (next === 'invalid') endedRef.current = true;
          setPhase(next);
        }
        return;
      }
      /** 서버가 준 세션 끝 시각으로 화면 시계와 탭 저장값을 맞춘다(연장·결제 진입 3분, 판매 일시정지로 돌려받은 시간) */
      const noteSessionEnd = (ms: number) => {
        if (ms === sessionEndRef.current) return;
        sessionEndRef.current = ms;
        writeSelectionDeadline(eventId, adm.admissionToken, ms, sessionStorage);
        setSelectionEndsAt(ms);
      };
      const confirmDeadline = async (session: PurchaseSigner) => {
        const [shared, { readSessionEnd }] = await Promise.all([import('@/shared/api'), import('@/features/purchase-session/presence')]);
        const client = shared.browserApiClient();
        const ms = client ? await readSessionEnd({ eventId, client, session }) : null;
        if (live && ms !== null) noteSessionEnd(ms);
      };
      const initialDeadline = selectionDeadlineMs(eventId, adm.admissionToken, sessionStorage, browserClock().now());
      sessionEndRef.current = initialDeadline;
      // 탭을 닫은 동안 판매 일시정지로 시한이 늘었을 수 있다. 끝내기 전에 서버에 한 번 묻는다(ADR-0546)
      if (initialDeadline - browserClock().now() <= CHECKOUT_GRACE_MS) await confirmDeadline(sessionRef.current!);
      if (!live) return;
      if ((sessionEndRef.current ?? 0) - browserClock().now() <= CHECKOUT_GRACE_MS) {
        endedRef.current = true;
        // 다시 들어왔을 때 지난 예매 세션이 이미 끝났거나 결제 진입 몫(3분)만 남았다. 대기실은 서버 세션 만료로 보내므로 여기 온다.
        // 이 세션을 서버에서도 끝내고 대기열로 옮기되, 방금 예매하던 시간이 끝난 것처럼 보이지 않게 다시 입장 글을 보인다(2026-12-21 소유자 피드백)
        if (live) {
          setStaleStart('expired');
          setPhase('ended');
        }
        return;
      }
      if (live) setSelectionEndsAt(sessionEndRef.current);

      // 회차 요약을 기다리지 않고 그린다(첫 그림 예산 §5.2). 오면 머리와 지도의 등급 차례·글자를 고친다
      const headLoad = loadHead(eventId, abort.signal);
      void headLoad.then((h) => live && h && setHead(h));
      // 예매 흐름(요청·기계)도 늦게 가져온다
      const [{ createBooking, readWish }, api, { createBehaviorTracker, listenBehavior }, { startPurchasePresence }] = await Promise.all([
        import('../model/booking-runtime'),
        import('@/shared/api'),
        import('@/entities/behavior-summary/tracker'),
        import('@/features/purchase-session/presence'),
      ]);
      // 행동 요약은 좌석맵을 처음 그린 때부터 잰다(좌표·본 좌석은 남기지 않는다, ADR-0171 결정 4). 첫 직접 선택 홀드에만 싣는다
      let behaviorTracker: ReturnType<typeof createBehaviorTracker> | undefined;
      const client = api.browserApiClient();
      if (!live) return;
      if (!client) return setPhase('failed');
      // 프레즌스는 서버 구매 세션이 실제로 열린 뒤(스냅샷의 첫 사용 또는 첫 홀드)에 시작한다.
      // 그 전에 PUT을 보내면 서버가 세션 없음(401 purchase-session-ended)으로 답해 화면을 종료하고 지도 캔버스를 잃는다
      let presenceStarted = false;
      const startPresenceNow = () => {
        if (!live || endedRef.current || presenceStarted) return;
        presenceStarted = true;
        const stopPresence = startPurchasePresence({
          eventId,
          client,
          session: sessionRef.current!,
          refreshToken: api.refreshFanToken,
          onSessionExpires: (ms) => {
            if (live) noteSessionEnd(ms);
          },
          onEnded: () => {
            if (!live) return;
            endedRef.current = true;
            setPhase('ended');
          },
        });
        presenceStopRef.current = stopPresence;
        cleanups.push(() => {
          stopPresence();
          if (presenceStopRef.current === stopPresence) presenceStopRef.current = null;
        });
      };
      let toggle: (seatIndex: number) => void = () => undefined;
      const b = createBooking({
        eventId,
        session: sessionRef.current!,
        client,
        toggleOnMap: (i) => toggle(i),
        refreshToken: api.refreshFanToken,
        limit: DEFAULT_LIMIT,
        behaviorSummary: () => behaviorTracker?.summary(),
        saveHold: (h) => saveHold(eventId, h),
        clearHold: () => clearHold(eventId),
        admissionToken: adm.admissionToken,
        savedHoldId: () => savedHoldId(eventId),
        savedHoldSeatIds: () => savedHoldSeatIds(eventId),
        setMineOnMap: (seatIds, on) => mapRef.current?.send({ type: 'setMine', seatIds: [...seatIds], on }),
        markReleasedOnMap: (seats) => mapRef.current?.send({ type: 'released', seats: [...seats] }),
        refreshSeatsOnMap: (seatIds) => mapRef.current?.send({ type: 'resyncSeats', seatIds: [...seatIds] }),
      });
      bookingRef.current = b;
      const sync = () => {
        const s = b.actor.getSnapshot();
        const next = String(s.value);
        lastBookingValueRef.current = next;
        setBooking({ value: next, picks: s.context.picks, notice: s.context.notice, limit: s.context.limit, extended: s.context.extended });
        if (next === 'ended') {
          endedRef.current = true;
          setPhase('ended');
        }
        // 서버가 세션 TTL(연장·결제 진입 3분 포함)을 돌려주면 화면 시계와 탭 저장값을 그 값으로 맞춘다
        const sessionExpiresAt = b.held()?.sessionExpiresAt;
        if (sessionExpiresAt) {
          const ms = Date.parse(sessionExpiresAt);
          // 같은 홀드 답을 상태가 바뀔 때마다 다시 읽는다. 그사이 서버가 늘려 준 시한을 옛 값으로 되돌리지 않게 새 답만 쓴다
          if (Number.isFinite(ms) && ms !== heldDeadlineRef.current) {
            heldDeadlineRef.current = ms;
            noteSessionEnd(ms);
          }
        }
        const f = b.autoFailure();
        if (f) setAuto(f);
      };
      const off = b.subscribe(sync);
      sync();
      cleanups.push(() => {
        off();
        b.dispose();
        bookingRef.current = null;
        assignRef.current = null;
      });
      void headLoad.then((h) => live && h && b.setLimit(h.limit));

      // 자동 배정 공연은 좌석맵이 없다(일정 사본에 판 번호가 없어 경로가 없다): 희망 조건으로 바로 홀드한다
      if (!layoutUrl) {
        const h = await headLoad;
        if (!live) return;
        if (!h?.auto) return setPhase('failed');
        setAuto('assigning');
        setPhase('ready');
        // 저장한 홀드가 있으면 다시 읽어 잇는다(새로고침, docs/frontend.md §4.2.2 7행)
        await b.restore();
        if (b.actor.getSnapshot().value === 'held') {
          startPresenceNow();
          setAuto('done');
          return;
        }
        const assign = async (wish: Wish | null) => {
          // 보내는 중에 또 눌렀으면 앞 요청에 맡긴다
          if (b.actor.getSnapshot().value !== 'selecting') return;
          lastWishRef.current = wish;
          if (wish) setAuto('assigning');
          await b.autoHold(wish);
          if (live && b.actor.getSnapshot().value === 'held') {
            startPresenceNow();
            setAuto('done');
            localStorage.removeItem(`peaket.autoassign.${eventId}`);
          }
        };
        assignRef.current = assign;
        // 이 회차의 등급·한도에 맞지 않는 저장값은 없는 것으로 본다
        const saved = readWish(eventId, localStorage);
        await assign(saved && validWish(saved, h.tiers, h.limit) ? saved : null);
        return;
      }
      const { createSeatMap } = await import('@peaket/seatmap');
      if (!live) return;

      const onMapError = (m: Extract<FromWorker, { type: 'error' }>) => {
        // 첫 그림 뒤의 메시지 오류 하나로 지도를 잃지 않는다(요청 실패만 화면을 바꾼다)
        if (drawn && !m.source) return;
        const next = errorPhase(m);
        if (next === 'refresh') {
          if (refreshedRef.current) {
            endedRef.current = true;
            return setPhase('ended');
          }
          refreshedRef.current = true;
          void (async () => {
            const { refreshFanToken } = await import('@/shared/api');
            const r = await refreshFanToken();
            if (!live) return;
            if (r === 'ok') setAttempt((a) => a + 1);
            else {
              if (r === 'rejected') endedRef.current = true;
              setPhase(r === 'rejected' ? 'ended' : 'failed');
            }
          })();
          return;
        }
        if (next === 'retry' && autoRetriesRef.current < AUTO_RETRY_MAX) {
          autoRetriesRef.current += 1;
          // 서버가 준 시각은 하한이고 위로만 흩는다(§4.1 '자동 재시도')
          const t = setTimeout(() => setAttempt((a) => a + 1), (m.retryAfter ?? 1) * 1000 * (1 + Math.random() * 0.2));
          cleanups.push(() => clearTimeout(t));
          return;
        }
        if (next === 'ended') endedRef.current = true;
        setPhase(next === 'retry' ? 'failed' : next);
      };

      let baseCursor = 'grab';
      let dragging = false;
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.className = 'block size-full touch-none';
      // 좌석맵 빈 곳은 끌어서 이동할 수 있다는 손 모양으로 시작한다(좌석 위에서 pointer로 바뀐다)
      canvas.style.cursor = baseCursor;
      const applyCursor = () => {
        canvas.style.cursor = dragging ? 'grabbing' : baseCursor;
      };
      host.appendChild(canvas);
      cleanups.push(() => canvas.remove());

      // 스트림은 첫 그림(ready) 뒤 한 번만 연다(§5.2). Worker도 두 번째 stream을 무시한다
      let streamSent = false;
      const map = createSeatMap({
        canvas,
        layoutUrl,
        snapshotUrl: snapshotUrl(ORIGINS.api, eventId),
        admission: { token: adm.admissionToken, ephemeralKey },
        mineSeatIds: savedHoldSeatIds(eventId),
        theme: themeNow(),
        createWorker: () => new Worker(new URL('../workers/seatmap.worker.ts', import.meta.url), { type: 'module' }),
        onMessage: (m) => {
          if (!live || endedRef.current) return;
          if (m.type === 'ready') {
            if (!drawn) void b.restore();
            drawn = true;
            startPresenceNow();
            setRestrictedViewSeats(m.restrictedViewSeats);
            if (!streamSent) {
              streamSent = true;
              // 숨긴 탭에서 열었으면 5초 갱신부터 멈춘다(§5.2 숨긴 탭 규칙)
              mapRef.current?.send({ type: 'visibility', visible: document.visibilityState !== 'hidden' });
              mapRef.current?.send({ type: 'stream', url: streamUrl(ORIGINS.api!, eventId), expiresAtMs: admissionExpiryMs(adm.admissionToken) });
            }
            if (!behaviorTracker) {
              behaviorTracker = createBehaviorTracker(() => performance.now());
              cleanups.push(listenBehavior(window, behaviorTracker));
            }
            setPhase('ready');
          } else if (m.type === 'connection') {
            const ev = connectionEvent(m.state, m);
            if (ev) connActor.send(ev);
          } else if (m.type === 'sections') {
            setLiveSections({ visible: m.visible.length, subscribed: m.subscribed.length });
          } else if (m.type === 'metrics') {
            // 화면 확인·측정이 읽는 값(사용자에게 보이지 않는다, §5.2 `seat_delta_e2e_ms`)
            if (m.deltaE2eMs !== undefined) hostRef.current?.setAttribute('data-delta-e2e-ms', String(Math.round(m.deltaE2eMs)));
          } else if (m.type === 'view') {
            viewRef.current = m;
            // 카메라만 바뀌면 화면을 다시 그리지 않는다(끌 때마다 전체가 다시 그려지지 않게)
            setView((v) => (v && v.level === m.level && v.zoom === m.zoom && v.maxZoom === m.maxZoom && v.selectable === m.selectable ? v : m));
          } else if (m.type === 'hover') {
            // 고를 수 있는 좌석 위는 손 모양, 좌석이 아닌 빈 곳은 끌기(grab) 모양이다(ADR-0236)
            baseCursor = m.selectable ? 'pointer' : m.overSeat ? '' : 'grab';
            applyCursor();
          } else if (m.type === 'hit' && m.seatIndex >= 0 && m.seatId && m.label) {
            if (m.selectable) void b.pick({ seatId: m.seatId, label: m.label, tier: m.tier, ...(m.restrictedView ? { restrictedView: true } : {}) }, m.seatIndex);
            else if (m.recent) b.recent(m.seatId);
          } else if (m.type === 'sectionList') setListSections(m.sections);
          else if (m.type === 'sectionState') {
            // 그사이 닫거나 다른 구역을 열었으면 늦게 온 응답은 버린다(Worker가 지금 보내는 구역과 어긋나지 않게)
            if (m.section === listedRef.current) setOpenSection({ section: m.section, baseIndex: m.baseIndex, states: m.states, seats: m.seats, tiers: m.tiers });
          } else if (m.type === 'stateChanged') {
            setOpenSection((o) => {
              if (!o || o.section !== m.section) return o;
              const states = o.states.slice();
              m.offsets.forEach((offset, i) => {
                states[offset] = m.states[i]!;
              });
              return { ...o, states };
            });
          } else if (m.type === 'error') onMapError(m);
        },
      });
      mapRef.current = map;
      toggle = (seatIndex) => map.send({ type: 'select', seatIndex });
      void headLoad.then((h) => {
        if (!live || !h || h.tiers.length === 0) return;
        const rank = tierRank(h.tiers);
        const names = tierNames(h.tiers);
        map.send({ type: 'tiers', ...(rank ? { tierRank: rank } : {}), ...(names ? { tierNames: names } : {}) });
      });
      cleanups.push(() => {
        mapRef.current = null;
        map.dispose();
        // 지도를 다시 만들면(다시 시도) 목록의 값도 새로 받는다
        listedRef.current = null;
        setListOpen(false);
        setListSections(null);
        setOpenSection(null);
      });

      const run = (c: GestureCommand) => {
        if (c.type === 'tap') map.send({ type: 'pointer', kind: 'up', x: c.x, y: c.y });
        else if (c.type === 'pan') map.send(c);
        else map.send({ type: 'zoomBy', factor: c.factor, x: c.x, y: c.y });
      };
      const gesture = createGesture();
      const at = (e: PointerEvent | WheelEvent) => {
        const r = canvas.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top] as const;
      };
      const onDown = (e: PointerEvent) => {
        // 주 버튼(터치·펜 포함)만 받는다. 오른쪽·가운데 클릭은 좌석을 고르지 않는다
        if (e.button !== 0) return;
        canvas.setPointerCapture(e.pointerId);
        gesture.down(e.pointerId, ...at(e));
      };
      // 마우스 올림 표시(ADR-0236): 누르지 않은 마우스·펜이고 좌석을 고르는 동안만 Worker에 위치를 알린다
      const pickable = () => canPick(b.actor.getSnapshot().value);
      const hover = createHoverTracker((m) => map.send({ type: 'pointer', ...m }), pickable);
      const unsubscribe = b.subscribe(() => {
        if (!pickable()) hover.stop();
      });
      cleanups.push(() => void unsubscribe());
      const onMove = (e: PointerEvent) => {
        const [x, y] = at(e);
        const commands = gesture.move(e.pointerId, x, y);
        if (!dragging && commands.some((c) => c.type === 'pan')) {
          dragging = true;
          applyCursor();
        }
        commands.forEach(run);
        hover.move(x, y, e);
      };
      const onUp = (e: PointerEvent) => {
        gesture.up(e.pointerId, ...at(e)).forEach(run);
        if (dragging) {
          dragging = false;
          applyCursor();
        }
      };
      const onCancel = (e: PointerEvent) => {
        gesture.cancel(e.pointerId);
        if (dragging) {
          dragging = false;
          applyCursor();
        }
      };
      const onLeave = () => {
        hover.stop();
        if (!dragging) canvas.style.cursor = '';
      };
      const onWheel = (e: WheelEvent) => {
        const factor = wheelFactor(e.deltaY, e.deltaMode);
        // 전체 보기에서 더 축소할 수 없으면 페이지가 스크롤되게 둔다
        if (factor < 1 && (viewRef.current?.zoom ?? 1) <= 1) return;
        e.preventDefault();
        const [x, y] = at(e);
        map.send({ type: 'zoomBy', factor, x, y, smooth: true });
      };
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp);
      canvas.addEventListener('pointercancel', onCancel);
      canvas.addEventListener('lostpointercapture', onCancel);
      canvas.addEventListener('pointerleave', onLeave);
      canvas.addEventListener('wheel', onWheel, { passive: false });

      const resize = new ResizeObserver(() => {
        if (host.clientWidth > 0 && host.clientHeight > 0) map.send({ type: 'viewport', w: host.clientWidth, h: host.clientHeight, dpr: Math.min(8, window.devicePixelRatio || 1) });
      });
      resize.observe(host);
      const themeWatch = new MutationObserver(() => map.send({ type: 'theme', theme: themeNow() }));
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-seed-user-color-scheme'] });
      cleanups.push(() => {
        resize.disconnect();
        themeWatch.disconnect();
      });
    };
    start().catch(() => live && setPhase('failed'));

    return () => {
      live = false;
      abort.abort();
      cleanups.reverse().forEach((f) => f());
    };
  }, [eventId, attempt]);

  // 숨긴 탭이면 5초 스냅샷 갱신을 멈추고, 다시 보이면 바로 한 번 받는다(§5.2 숨긴 탭 규칙)
  useEffect(() => {
    const onVisibility = () => mapRef.current?.send({ type: 'visibility', visible: document.visibilityState !== 'hidden' });
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // 예매 시간이 끝났으면 안내를 잠깐 보이고 대기실로 옮긴다(차례가 온 뒤 15분 안이면 같은 대기표로 다시 입장한다, §5.3)
  useEffect(() => {
    if (phase !== 'ended' && phase !== 'invalid') return;
    clearAdmission(eventId, sessionStorage);
    clearSelectionDeadline(eventId, sessionStorage);
    clearQueueResume(eventId, localStorage);
    clearHold(eventId);
    // 구매 세션을 서버에서도 LEFT로 끝내고 이 브라우저의 키를 지운다. 뒤로 가기로 되돌아오지 않게 지금 기록을 바꾼다
    const booking = bookingRef.current;
    if (booking) void booking.leave().catch(() => undefined);
    else void sessionRef.current?.end().catch(() => undefined);
    const t = setTimeout(() => window.location.replace(`/queue/${encodeURIComponent(eventId)}`), LEAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [phase, eventId]);

  // 예매 세션 25분 TTL: 홀드 전후 모두 흐르고, 첫 사용·연장·결제 진입 3분을 포함한 절대 시한이다. 끝나면 판매 세션도 끝낸다
  useEffect(() => {
    if (phase === 'ended' || phase === 'invalid' || selectionEndsAt === null) {
      setSessionLeft(null);
      return;
    }
    const checkExpiry = createExpiryCheck({
      ask: async () => presenceStopRef.current?.checkNow(),
      deadline: () => sessionEndRef.current,
      now: () => browserClock().now(),
      onEnd: () => {
        endedRef.current = true;
        setPhase('ended');
      },
    });
    const tick = () => {
      const left = Math.max(0, selectionEndsAt - browserClock().now());
      setSessionLeft(left);
      if (left <= 0) checkExpiry();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [eventId, phase, selectionEndsAt]);

  // 좌석 화면으로 돌아왔을 때(뒤로·앞으로 오기, bfcache 복원) 남은 세션이 결제용 3분 안쪽이면 세션을 끝낸다.
  // 홀드 응답으로 시한이 갱신되는 순간에는 발동하지 않는다(이미 좌석 화면에 들어와 있는 경우).
  useEffect(() => {
    let gone = false;
    const check = () => {
      const adm = readAdmission(eventId, sessionStorage);
      if (!adm) return;
      const deadline = selectionDeadlineMs(eventId, adm.admissionToken, sessionStorage, browserClock().now());
      sessionEndRef.current = deadline;
      if (deadline - browserClock().now() > CHECKOUT_GRACE_MS) return;
      // 화면을 떠나 있는 동안 판매 일시정지로 시한이 늘었을 수 있다. 끝내기 전에 서버에 한 번 묻는다(ADR-0546)
      void (async () => {
        await presenceStopRef.current?.checkNow();
        if (gone || (sessionEndRef.current ?? 0) - browserClock().now() > CHECKOUT_GRACE_MS) return;
        endedRef.current = true;
        setPhase('ended');
      })();
    };
    window.addEventListener('pageshow', check);
    window.addEventListener('popstate', check);
    return () => {
      gone = true;
      window.removeEventListener('pageshow', check);
      window.removeEventListener('popstate', check);
    };
  }, [eventId]);

  // 홀드 타이머: 응답의 서버 시각으로 정한 마감까지(단조 시계, 끝나면 좌석을 비운다)
  const isHeld = booking?.value === 'held' || booking?.value === 'amending';
  useEffect(() => {
    if (!isHeld) {
      setHeldLeft(null);
      return;
    }
    let frozenTicks = 0;
    const tick = () => {
      const h = bookingRef.current?.held();
      if (!h) return;
      // 기기가 잠든 사이 단조 시계가 멈출 수 있어 벽시계와 함께 보고 더 이른 쪽을 쓴다
      if (h.frozen) {
        // 멈춘 홀드는 줄어들지 않고 만료로 끝내지 않는다. 풀렸는지는 가끔 다시 읽는다(H3, ADR-0254)
        setHeldLeft(h.frozenLeftMs ?? 0);
        frozenTicks += 1;
        if (frozenTicks % FROZEN_REREAD_TICKS === 0) void bookingRef.current?.refreshFrozen();
        return;
      }
      const left = Math.min(h.deadlineMono - performance.now(), h.deadlineWall - Date.now());
      setHeldLeft(left);
      if (left <= 0) bookingRef.current?.expire();
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [isHeld]);

  // 일시 정지: 재개를 알려 주는 길이 아직 없어 잠시 뒤 다시 홀드할 수 있게 한다(서버가 여전히 423이면 돌아온다)
  const isPaused = booking?.value === 'paused';
  useEffect(() => {
    if (!isPaused) return;
    const t = setTimeout(() => bookingRef.current?.resume(), PAUSED_RETRY_MS * (1 + Math.random() * 0.2));
    return () => clearTimeout(t);
  }, [isPaused]);

  const prices = useMemo(() => new Map((head?.tiers ?? []).map((t) => [t.tierId, t.price])), [head]);
  const listTierNames = useMemo(() => new Map((head?.tiers ?? []).map((t) => [t.tierId, t.name])), [head]);
  const send = useCallback((m: Parameters<SeatMapClient['send']>[0]) => mapRef.current?.send(m), []);
  const atFit = !view || view.zoom <= 1;
  const atMax = !view || view.zoom >= view.maxZoom;
  const gone = phase === 'ended' || phase === 'invalid';
  const liveBanner = connectionBanner(connection.state, connection.degraded);
  const notice = useSeatNotice(eventId, !gone);
  const heldNow = isHeld ? (bookingRef.current?.held() ?? null) : null;
  const summaryPhase = booking?.value === 'holding' || booking?.value === 'held' || booking?.value === 'amending' || booking?.value === 'paused' || booking?.value === 'saleEnded' ? booking.value : 'selecting';
  const holdLeftNow =
    heldNow === null ? null : heldNow.frozen ? (heldNow.frozenLeftMs ?? null) : (heldLeft ?? Math.min(heldNow.deadlineMono - performance.now(), heldNow.deadlineWall - Date.now()));
  const holdTimer = holdLeftNow === null ? null : holdClock(holdLeftNow);
  const sessionTimer = sessionLeft === null ? null : purchaseClock(sessionLeft);
  const heldSeats =
    booking?.value === 'amending'
      ? booking.picks.map((p) => ({
          seatId: p.seatId,
          label: p.label,
          price: p.tier ? (prices.get(p.tier) ?? 0) : 0,
          ...(p.tier && listTierNames.get(p.tier) ? { tierName: listTierNames.get(p.tier)! } : {}),
          ...(p.restrictedView ? { restrictedView: true } : {}),
        }))
      : (heldNow?.seats ?? heldNow?.seatIds.map((seatId) => ({ seatId, label: seatId, price: 0 })) ?? []).map((seat) => ({
          seatId: seat.seatId,
          label: seat.label,
          price: seat.price,
          ...('tierName' in seat && typeof seat.tierName === 'string' && seat.tierName ? { tierName: seat.tierName } : {}),
          ...('restrictedView' in seat && seat.restrictedView ? { restrictedView: true } : {}),
        }));

  // 세션 또는 홀드 남은 시간이 2분 이하가 되면 연장할지 묻는 대화상자를 한 번 띄운다.
  const heldId = heldNow?.holdId ?? null;
  const heldFrozen = heldNow?.frozen === true;
  const holdExtended = booking?.extended === true || heldNow?.extendable === false;
  useEffect(() => {
    if (!isHeld || !heldId) return;
    if (holdExtended || heldFrozen) return;
    const nearHold = heldLeft !== null && heldLeft > 0 && heldLeft <= EXTEND_PROMPT_MS;
    const nearSession = sessionLeft !== null && sessionLeft > 0 && sessionLeft <= EXTEND_PROMPT_MS;
    if (!nearHold && !nearSession) return;
    if (extendPromptedRef.current === heldId) return;
    extendPromptedRef.current = heldId;
    setExtendPromptOpen(true);
  }, [isHeld, heldId, heldLeft, sessionLeft, holdExtended, heldFrozen]);
  useEffect(() => {
    if (!isHeld && extendPromptOpen) setExtendPromptOpen(false);
  }, [isHeld, extendPromptOpen]);
  // 목록과 가상 스크롤은 연 사람만 받는다(첫 JS 예산, §5.8). 받지 못하면 그 자리에서 다시 시도한다(지도와 고른 좌석은 그대로다)
  const loadListView = () => {
    setListFailed(false);
    import('./SeatList').then(
      (m) => setListView(() => m.SeatList),
      () => setListFailed(true),
    );
  };

  const toggleList = () => {
    if (listOpen) {
      listedRef.current = null;
      setListOpen(false);
      setOpenSection(null);
      mapRef.current?.send({ type: 'listSection', section: null });
      return;
    }
    setListOpen(true);
    if (!listView) loadListView();
    if (!listSections) mapRef.current?.send({ type: 'listSections' });
  };

  const SeatListComponent = listView;

  // 자동 배정: 배정된 동안만 요약을 보이고, 홀드가 끝나면 고를 지도가 없으니 안내로 바꾼다
  const autoView = auto === 'done' && !isHeld ? 'expired' : auto;
  // 다시 고를 수 있는 실패면 희망 조건 카드를 보인다. 고를 등급이 없으면 배정할 수 없다
  const wishInit = head && canChooseAgain(autoView) ? (lastWishRef.current ?? defaultWish(head.tiers)) : null;
  const showSummary = phase === 'ready' && booking && auto === null;
  const summary =
    showSummary && booking ? (
      <LiveSummary
        picks={booking.picks}
        prices={prices}
        limit={booking.limit}
        phase={summaryPhase}
        notice={booking.notice}
        held={summaryPhase === 'held' && heldNow ? { labels: heldNow.seats?.map((x) => x.label) ?? heldNow.seatIds, total: heldNow.totalAmount ?? 0 } : null}
        heldSeats={heldSeats}
        sessionTimer={sessionTimer}
        holdTimer={summaryPhase === 'held' || summaryPhase === 'amending' || summaryPhase === 'paused' || summaryPhase === 'saleEnded' ? holdTimer : null}
        checkoutHref={`/booking/${encodeURIComponent(eventId)}/checkout`}
        oneMinute={heldLeft !== null && heldLeft <= 60_000}
        onRelease={() => void bookingRef.current?.release()}
        onReleaseSeat={(seatId) => void bookingRef.current?.removeSeat(seatId)}
      />
    ) : null;
  const bottomBar = summary ? (
    <div ref={summaryBarRef} className="sticky bottom-0 z-10 short-screen:static lg:hidden">
      {summary}
    </div>
  ) : null;

  const leaveSeats = useCallback(async () => {
    presenceStopRef.current?.();
    presenceStopRef.current = null;
    const booking = bookingRef.current;
    if (booking) {
      await Promise.race([
        booking.leave().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 800)),
      ]);
    } else {
      await sessionRef.current?.end().catch(() => undefined);
    }
  }, []);

  return (
    <>
    <AppShell bottomBar={bottomBar} booking={{ title: head?.title ?? '좌석 선택', subtitle: head?.subtitle ?? '', closeHref: `/events/${encodeURIComponent(eventId)}`, closeLabel: '예매를 끝내고 공연 상세로 가기', onClose: leaveSeats, confirmLeave: summaryPhase !== 'selecting', hold: holdTimer, holdOnDesktop: false }}>
      <main ref={mainRef} className="page-main" id="main" tabIndex={-1}>
        {gone ? (
          <GoneState kind={phase} {...(phase === 'ended' && staleStart ? { title: staleStart === 'expired' ? '지난 예매 시간이 끝나 대기열로 다시 안내합니다' : '대기열로 안내합니다' } : {})} />
        ) : head && wishInit && canChooseAgain(autoView) ? (
          <AutoWish
            reason={autoView}
            tiers={head.tiers}
            limit={head.limit}
            initial={wishInit}
            onSubmit={(wish) => {
              // 카드가 사라지므로 초점을 본문으로 옮긴다
              mainRef.current?.focus();
              void assignRef.current?.(wish);
            }}
          />
        ) : autoView === 'done' && heldNow ? (
          <AutoResult
            held={heldNow}
            tiers={head?.tiers ?? []}
            checkoutHref={`/booking/${encodeURIComponent(eventId)}/checkout`}
            holdText={holdTimer?.text ?? null}
            notice={booking?.notice && booking.notice.kind !== 'released' ? noticeText(booking.notice, booking.limit) : ''}
            releasing={autoReleasing}
            onRelease={() => {
              const b = bookingRef.current;
              if (!b || autoReleasing) return;
              setAutoReleasing(true);
              void b
                .release()
                .then(() => {
                  if (b.actor.getSnapshot().value === 'selecting' && b.held() === null) setAuto('choose');
                })
                .finally(() => setAutoReleasing(false));
            }}
          />
        ) : autoView ? (
          <AutoState kind={canChooseAgain(autoView) ? 'unavailable' : autoView} eventId={eventId} seats={heldNow?.seats?.map((x) => x.label) ?? []} />
        ) : phase === 'failed' ? (
          <section className="state" role="alert" style={{ padding: '96px 24px 24px' }}>
            <h1 className="sr-only">좌석 선택</h1>
            <span className="state-icon">
              <i className="ic ic-alert" aria-hidden="true" />
            </span>
            <h2 className="t-lg">좌석맵을 불러오지 못했습니다</h2>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                // 지도 자리를 먼저 다시 그려야 효과가 그 자리에 캔버스를 만든다
                refreshedRef.current = false;
                autoRetriesRef.current = 0;
                setPhase('loading');
                setAttempt((a) => a + 1);
                mainRef.current?.focus();
              }}
            >
              다시 시도
            </button>
          </section>
        ) : (
          <div className="lg:mx-auto lg:grid lg:w-full lg:max-w-[1280px] lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-x-5 lg:px-8 lg:pt-6 lg:pb-8">
            <div className="col min-w-0 gap-3 pt-3 pb-4 md:gap-3.5 md:px-6 md:pt-4 md:pb-6 lg:gap-4 lg:px-0 lg:pt-0 lg:pb-0">
            <h1 className="t-xl px-4 max-lg:sr-only md:px-0">좌석 선택</h1>
            <SeatNotices
              liveBanner={liveBanner}
              liveSections={liveSections}
              paused={booking?.value === 'paused'}
              saleEnded={booking?.value === 'saleEnded'}
              notice={notice}
            />
            <div className="col gap-1.5 px-4 md:flex-row md:flex-wrap md:items-center md:gap-x-7 md:gap-y-2 md:px-0">
              {head && head.tiers.length > 0 ? <PriceTierLegend tiers={head.tiers} variant="plain" /> : null}
              <SeatLegend statuses={SEAT_LEGEND} />
            </div>
            {restrictedViewSeats > 0 ? (
              <p className="t-sm px-4 md:px-0">
                <span aria-hidden="true">▲ </span>
                시야 제한 좌석이 {restrictedViewSeats.toLocaleString('ko-KR')}석 있습니다. 세모 표시가 있는 자리는 무대 일부가 보이지 않을 수 있습니다.
              </p>
            ) : null}
            <div className="col" style={{ gap: 8 }}>
              {/* 좌석맵은 두 방향으로 미는 예외 상자다(FE-T31, docs/frontend.md §5.17 '예외 상자') */}
              <div className="relative" data-reflow-exception="">
                <div ref={hostRef} className="card-flat relative h-[420px] overflow-hidden md:h-[560px] lg:h-[600px]" />
                {listOpen ? (
                  // 지도는 밑에 그대로 둔다(크기가 0이 되면 Worker가 다시 그릴 값을 잃는다)
                  <div className="card-flat absolute inset-0 z-[2] overflow-hidden" style={{ background: 'var(--surface)' }}>
                    {SeatListComponent ? (
                      <SeatListComponent
                        sections={listSections}
                        open={openSection}
                        tierNames={listTierNames}
                        prices={prices}
                        onOpenSection={(section) => {
                          listedRef.current = section;
                          if (section === null) setOpenSection(null);
                          mapRef.current?.send({ type: 'listSection', section });
                        }}
                        onSeat={(seat, seatIndex) => void bookingRef.current?.pick(seat, seatIndex)}
                      />
                    ) : listFailed ? (
                      <div className="state h-full" role="alert">
                        <p className="t-md fw-b">좌석 목록을 불러오지 못했습니다</p>
                        <button className="btn btn-outline btn-sm" type="button" onClick={loadListView}>
                          다시 시도
                        </button>
                      </div>
                    ) : (
                      <div className="grid h-full place-items-center" role="status">
                        <span className="spinner muted" aria-hidden="true" />
                        <span className="sr-only">좌석 목록을 불러오는 중</span>
                      </div>
                    )}
                  </div>
                ) : null}
                {phase === 'loading' ? (
                  <div className="absolute inset-0 grid place-items-center" role="status">
                    <span className="spinner muted" aria-hidden="true" />
                    <span className="sr-only">좌석맵을 불러오는 중</span>
                  </div>
                ) : null}
                {listOpen ? null : (
                <div className="absolute top-2 right-2 flex flex-col-reverse items-end gap-1.5 md:top-2.5 md:right-2.5 lg:top-3 lg:right-3 lg:flex-row lg:items-center" role="group" aria-label="배치도 확대·축소">
                  <button className="btn btn-outline btn-sm" type="button" disabled={atFit} onClick={() => send({ type: 'fit' })}>
                    전체 보기
                  </button>
                  <button className="icon-btn icon-btn-sm icon-btn-outline" type="button" aria-label="축소" disabled={atFit} onClick={() => send({ type: 'zoomBy', factor: 1 / ZOOM_STEP, smooth: true })}>
                    <i className="ic ic-minus" aria-hidden="true" />
                  </button>
                  <button className="icon-btn icon-btn-sm icon-btn-outline" type="button" aria-label="확대" disabled={atMax} onClick={() => send({ type: 'zoomBy', factor: ZOOM_STEP, smooth: true })}>
                    <i className="ic ic-plus" aria-hidden="true" />
                  </button>
                </div>
                )}
              </div>
              {phase === 'ready' ? (
                <div className="row px-4 md:px-0">
                  <button className="btn btn-outline btn-sm" type="button" aria-expanded={listOpen} onClick={toggleList}>
                    {listOpen ? '지도로 보기' : '목록으로 보기'}
                  </button>
                </div>
              ) : null}
            </div>
            </div>
            {summary ? (
              <aside className="hidden lg:col-start-2 lg:sticky lg:top-20 lg:block" aria-label="선택 요약">
                {summary}
              </aside>
            ) : null}
          </div>
        )}
      </main>
    </AppShell>
    {extendPromptOpen ? (
      <Suspense fallback={null}>
        <ExtendPromptDialogLazy
          onClose={() => setExtendPromptOpen(false)}
          onExtend={() => {
            setExtendPromptOpen(false);
            void bookingRef.current?.extend();
          }}
        />
      </Suspense>
    ) : null}
    </>
  );
}
