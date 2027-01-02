'use client';
// SCR-002 회차·오픈·좌석 등급 묶음(⑪ CMP-066 RoundPicker, 등급별 가격 요약)과 예매 버튼(⑥ 알림 토글 · ⑦ 주 버튼, d5 §5.2 상태 표).
// 휴대폰·태블릿은 히어로 안 묶음 + 화면 아래 고정 띠(bar), 데스크톱은 오른쪽 고정 예매 패널(panel)이다(d5 §5.2 'lg: 2단').
// 같은 묶음을 두 곳에 그리므로(한쪽은 display:none) id에 prefix를 붙여 겹치지 않게 한다.
// 버튼 상태는 브라우저가 시각으로 고른다(BUILD_ORDER HOT-311): 서버 시각으로 보정한 시계(docs/frontend.md §3.3)로 로비 개방·이 기기의
// [로비 입장] 열리는 시각(로비 개방 + 0~60초, queue-admission §2 '로비 참가 퍼뜨리기')·오픈·판매 종료를 견주고, 다음에 바뀔 때 다시 고른다.
// 캐시 화면이라 서버는 상태를 정하지 않는다(첫 그리기는 뼈대, d5 §5.2 '로딩').
// 개인 상태(ADR-0202 결정 3, HOT-321): 들어갈 수 있거나 곧 들어갈 수 있는 상태(로비 버튼 차례 기다림·로비 열림·오픈 뒤 진입)만 팬 계정 요약으로 덮는다.
// 비로그인 [[ 로그인하고 입장 ]], 본인확인 전 [[ 휴대폰 본인확인 ]](이 화면 위 기관 창, SCR-006), 가입을 마치지 않음 [[ 가입을 마치고 입장 ]] [가정].
// 요약을 받기 전은 뼈대, 모르면(5xx) 덮지 않는다(진입 경로가 다시 막는다).
// 예매 제한(ADR-0213 결정 2): 회원 팬이면 제한 상태를 받아, 살 수 있는 때(오픈 전·로비·대기열)의 ⑦을 "예매가 제한되어 있습니다 · 소명 기한" ( 소명하기 › )로 덮는다.
// 가입 마무리·본인확인보다 먼저이고(제한된 팬은 그것을 해도 예매하지 못한다), 판매 종료·취소 회차가 제한보다 앞선다.
// 선예매·판매 정책·매진(ADR-0272, HOT-346): 판매 중에는 대기 상태 파일 구간 0으로 등급·회차 매진을 얹고([ 취소표 알림 받기 ]), 회원 팬이면 팬별 판매 자격으로
// 선예매 대상 안내와 이유 있는 비활성 버튼을 그린다. 버튼 차례는 model/cta.ts의 bookingCta가 고르고, 조각 경계에 다시 고른다.
// 오픈 뒤 [예매하기]는 사전 검증 토큰을 거친다(Preverify.tsx, ADR-0211): 유효한 토큰이 있으면 바로, 없으면 확인 뒤 대기실로 간다. 사람 확인 도구는 띄우지 않는다(ADR-0590).
import Link from 'next/link';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { RoundPicker } from '@peaket/ds/RoundPicker';
import { restrictionCta, restrictionGate } from '@/entities/booking-restriction';
import { appealHref, useBookingRestriction } from '@/entities/booking-restriction/browser';
import { useFanSession, type FanSession } from '@/entities/me';
import { formatWon } from '@/entities/production';
import { OpenAlertToggle } from '@/features/open-alert';
import { DomesticPhoneNotice } from '@/shared/i18n/DomesticPhoneNotice';
import type { Locale } from '@/shared/i18n/catalog';
import { queueRoomHref } from '@/shared/config/origins';
import { browserClock } from '@/shared/lib/clock';
import { cx } from '@/shared/lib/cx';
import { deviceId } from '@/shared/lib/device-id';
import { entryHref } from '@/shared/lib/in-app-browser';
import { lobbyUnlockDelayMs } from '@/shared/lib/lobby-unlock';
import { renderNextLink } from '@/shared/lib/next-link';
import { useStickyInset } from '@/shared/lib/sticky-inset';
import { personalCta } from '../model/personal-cta';
import { bookingCta, type CtaData, type CtaModel, type Primary } from '../model/cta';
import { bookingPhase, roundBadge, tierBadge, type BookingPhase, type DetailRound, type EventDetail } from '../model/detail';
import type { LiveSale } from '../model/live-sale';
import { eligibilityGate, needsEligibility, presaleNotice, saleBoundaryAfter, type EligibilityGate, type FanEligibilityState } from '../model/sale';
import { useDetailPersonal } from './DetailPersonal';
import { PreverifyCard, usePreverify } from './Preverify';
import { useDeniedMarker, useLiveSale, useSaleEligibility } from './sale-live';
import { needsCiConsent } from '../model/exempt-genre';
import { VerifyButtonLazy } from './VerifyButtonLazy';
import { useSelectedRound } from './round-context';

/**
 * 브라우저로 넘기는 값(서버 → 클라이언트, 평평한 값만). 버튼을 고르는 값(CtaData: 로그인·가입 주소와 로비 여부 hasLobby)을 넓힌다
 */
export type BookingData = CtaData &
  Pick<EventDetail, 'title' | 'status' | 'openAtMs' | 'lobbyOpensAtMs' | 'saleEndsAtMs' | 'openText' | 'delayedFromText' | 'extraOpen' | 'tiers' | 'salePhases' | 'sellerName'> & {
  /** en·ja·zh 화면의 구매 조건 알림(POL-001, docs/frontend.md §5.12) */
  domesticPhoneNotice?: string;
  /** 현재 화면 로케일. 한국어는 없다 */
  locale?: Locale;
};

interface BookingState {
  phase?: BookingPhase;
  now?: number;
  unlockAt?: number;
  /** 클라이언트가 붙은 뒤의 User-Agent. 인앱 브라우저면 대기실 대신 SCR-058을 먼저 연다 */
  ua?: string;
  /** 등급별 실시간 판매 상태(대기 상태 파일 구간 0, 오픈 뒤 진입에서만 받는다) */
  live: LiveSale;
  /** 팬별 판매 자격(회원 팬이고 끝나지 않은 PRESALE 조각이 있을 때만 받는다) */
  fan: FanEligibilityState;
  /** ⑦을 판매 자격으로 덮을 값(받는 중·자격 없음 이유) */
  eligibility: EligibilityGate;
}

const BookingContext = createContext<BookingState>({ live: { status: 'loading' }, fan: { status: 'idle' }, eligibility: null });

/** 시각이 바뀌지 않아도 이만큼마다 다시 고른다(시계 보정 표본이 늦게 와도 따라가게) [가정] */
const RECHECK_MS = 15_000;

export function BookingProvider({ data, children }: { data: BookingData; children: ReactNode }) {
  const [state, setState] = useState<{ phase?: BookingPhase; now?: number; unlockAt?: number }>({});
  const [unlockAt, setUnlockAt] = useState<number | undefined>(undefined);
  const [ua, setUa] = useState<string | undefined>(undefined);
  const [announce, setAnnounce] = useState('');
  const prev = useRef<BookingPhase | undefined>(undefined);
  const { eventId, status, openAtMs, lobbyOpensAtMs, saleEndsAtMs, salePhases } = data;
  const session = useFanSession();
  // 상태 파일을 받을 때는 받기 운전자가 정한다(오픈 순간에는 받지 않는다, ADR-0272 결정 1)
  const live = useLiveSale(eventId, state.phase);
  // 부를지는 첫 효과 뒤의 시각으로 본다(그리는 중에 시계를 읽지 않는다)
  const fan = useSaleEligibility(eventId, state.now !== undefined && needsEligibility(salePhases, session, state.now));
  const denied = useDeniedMarker(eventId, salePhases, openAtMs);
  const eligibility = state.now === undefined ? null : eligibilityGate({ phase: state.phase, session, phases: salePhases, fan, denied, openAtMs, nowMs: state.now });

  // 인앱 브라우저 감지는 클라이언트가 붙은 뒤에만 한다(서버 첫 그리기와 하이드레이션을 맞춘다, SCR-058)
  useEffect(() => {
    setUa(navigator.userAgent);
  }, []);

  // 이 기기의 버튼이 열리면 "로비에 들어갈 수 있습니다"를 한 번 읽는다(d5 §5.2 '로비 열림, 이 기기의 버튼은 아직')
  useEffect(() => {
    if (prev.current === 'notYet' && state.phase === 'lobby') setAnnounce('로비에 들어갈 수 있습니다');
    prev.current = state.phase;
  }, [state.phase]);

  useEffect(() => {
    // 회차를 바꾸면 앞 회차의 로비 버튼 열림 시각을 버린다(ADR-0500)
    setUnlockAt(undefined);
    if (lobbyOpensAtMs === undefined) return;
    let live = true;
    void lobbyUnlockDelayMs(eventId, deviceId()).then((ms) => {
      if (live) setUnlockAt(lobbyOpensAtMs + ms);
    });
    return () => {
      live = false;
    };
  }, [eventId, lobbyOpensAtMs]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const times = { status, openAtMs, saleEndsAtMs, ...(lobbyOpensAtMs !== undefined ? { lobbyOpensAtMs } : {}) };
    const tick = () => {
      const now = browserClock().now();
      const r = bookingPhase(times, now, unlockAt);
      setState({ phase: r.phase, now, ...(unlockAt !== undefined ? { unlockAt } : {}) });
      // 판매 단계 조각 경계에도 다시 고른다(일반 예매 시작 시각에 버튼이 돌아온다, ADR-0272 결정 3 '다시 고르는 때')
      const boundary = saleBoundaryAfter(salePhases, now);
      const nextAt = r.nextAt === undefined ? boundary : boundary === undefined ? r.nextAt : Math.min(r.nextAt, boundary);
      if (nextAt !== undefined) timer = setTimeout(tick, Math.min(Math.max(nextAt - now, 0) + 50, RECHECK_MS));
    };
    tick();
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      clearTimeout(timer);
      tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [status, openAtMs, lobbyOpensAtMs, saleEndsAtMs, unlockAt, salePhases]);

  return (
    <BookingContext.Provider value={{ ...state, ua, live, fan, eligibility }}>
      {children}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </BookingContext.Provider>
  );
}

function useBooking(): BookingState {
  return useContext(BookingContext);
}

/** 예매 묶음 값: 받은 값이 없으면 고른 회차의 값(ADR-0500). 공연 상세의 서버 화면은 값을 넘기지 않는다 */
function useBookingData(given: BookingData | undefined): BookingData {
  const round = useSelectedRound();
  const data = given ?? round?.booking;
  if (!data) throw new Error('예매 묶음 값이 없다(SelectedRoundProvider 밖)');
  return data;
}

export function BookingFacts({ prefix, data: given, dividers = false, className }: { prefix: string; data?: BookingData; dividers?: boolean; className?: string }) {
  const data = useBookingData(given);
  const { phase, now, live, fan } = useBooking();
  const session = useFanSession();
  const restricted = useRestrictedCta(phase, session, now);
  // 선예매 대상 안내(ADR-0272 결정 3): 판매 종료·취소·매진·예매 제한이면 보이지 않는다. 휴대폰 아래 고정 띠에는 싣지 않는다(이 묶음에만 있다)
  const closed = phase === undefined || phase === 'ended' || phase === 'cancelled' || (live.status === 'known' && (live.saleStatus === 'SOLD_OUT' || live.saleStatus === 'ENDED'));
  const presale = now === undefined || closed || restricted !== null ? null : presaleNotice({ fan, sellerName: data.sellerName, nowMs: now });
  const round = useSelectedRound();
  // 고른 회차(ADR-0500): 받는 중이면 막 고른 칩을 바로 선택 모양으로 둔다
  const chosenId = round?.chosenId;
  const rounds = data.rounds.map((r: DetailRound) => ({
    id: r.eventId,
    label: r.label,
    href: r.href,
    current: chosenId ? r.eventId === chosenId : r.current,
    ...(now !== undefined ? { status: roundBadge(r, now) } : {}),
  }));
  const badges = data.tiers.map((t) => tierBadge(phase, live, t.id));
  const gap = dividers ? 18 : 20;
  return (
    <div className={cx('col', className)} style={{ gap }}>
      {/* 회차가 많으면 쪽으로 나눠 화살표로 넘긴다: 데스크톱 고정 패널은 두 칸 네 줄, 히어로 안은 열두 개(2·3·4칸이 모두 나눠진다) */}
      <RoundPicker
        items={rounds}
        labelledBy={`${prefix}-h-round`}
        renderLink={renderNextLink}
        pageSize={dividers ? 8 : 12}
        {...(round ? { onSelect: (it: { id: string; href: string }) => round.select(it), onIntent: (it: { id: string }) => round.prefetch(it.id) } : {})}
        heading={
          <h2 className="eyebrow" id={`${prefix}-h-round`}>
            회차
          </h2>
        }
      />
      {dividers ? <div className="divider" /> : null}
      <div className="col" style={{ gap: 4 }}>
        <h2 className="eyebrow">오픈</h2>
        <p className="t-md">
          <span className="num">{data.openText}</span> KST
          {data.lobbyText ? (
            <>
              {' '}
              · 로비 <span className="num">{data.lobbyText}</span>부터
            </>
          ) : null}
        </p>
        {data.delayedFromText ? (
          <p className="t-sm" role="note">
            오픈이 미뤄졌습니다. 처음 알린 시각은 {data.delayedFromText}입니다
          </p>
        ) : null}
      </div>
      {data.extraOpen && now !== undefined && now < data.extraOpen.opensAtMs && phase !== 'cancelled' ? (
        <div className="col" style={{ gap: 4 }}>
          <h2 className="eyebrow">추가 오픈</h2>
          <p className="t-md">
            <span className="num">{data.extraOpen.text}</span> KST
          </p>
          <p className="t-sm muted">이때 좌석이 더 열립니다. {data.extraOpen.holdText}부터 새 입장을 멈추고, 대기열에서 기다리면 정각부터 차례대로 들어갑니다</p>
        </div>
      ) : null}
      {presale ? (
        <div className="col" style={{ gap: 4 }}>
          <h2 className="eyebrow">선예매</h2>
          <p className="t-md">{presale.lead}</p>
          <p className="t-sm muted">{presale.notice}</p>
        </div>
      ) : null}
      {dividers ? <div className="divider" /> : null}
      {data.tiers.length > 0 ? (
        <div className="col" style={{ gap: 2 }}>
          <h2 className="eyebrow" id={`${prefix}-h-tier`}>
            좌석 등급
          </h2>
          <ul aria-labelledby={`${prefix}-h-tier`} aria-busy={badges.every(Boolean) ? undefined : true}>
            {data.tiers.map((t, i) => {
              const badge = badges[i];
              return (
              <li key={t.id} className="row between" style={{ minHeight: 48, borderBottom: '1px solid var(--border)' }}>
                <span className="row" style={{ gap: 12 }}>
                  <strong className="t-md fw-b">{t.name}</strong> <span className="t-md num">{formatWon(t.price)}</span>
                </span>{' '}
                {!badge ? (
                  <span className="skel" style={{ width: 56, height: 22 }} />
                ) : badge.kind === 'muted' ? (
                  <span className="t-sm muted">{badge.text}</span>
                ) : (
                  <span className={badge.tone === 'primary' ? 'badge badge-primary' : 'badge'}>{badge.text}</span>
                )}
              </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** '로비 열림, 이 기기의 버튼은 아직': 비활성 "곧 들어갈 수 있습니다 · 0:42"(남은 초는 낭독하지 않는다). 열리면 BookingProvider가 [로비 입장]으로 바꾼다 */
function LobbyCountdown({ unlockAt, describedBy, className }: { unlockAt: number | undefined; describedBy: string | undefined; className: string }) {
  const [left, setLeft] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (unlockAt === undefined) return;
    const update = () => setLeft(Math.max(0, Math.ceil((unlockAt - browserClock().now()) / 1000)));
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [unlockAt]);
  return (
    <button className={cx('btn btn-primary', className)} type="button" aria-disabled="true" aria-describedby={describedBy}>
      곧 들어갈 수 있습니다
      {left !== undefined ? (
        <span aria-hidden="true">
          {' '}
          · <span className="num">{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
        </span>
      ) : null}
    </button>
  );
}

/** ⑦을 예매 제한으로 덮을 값: 받는 중이면 'loading', 제한이면 글·소명 링크, 아니면 null */
type RestrictedCta = 'loading' | { text: string; appealHref?: string } | null;

function useRestrictedCta(phase: BookingPhase | undefined, session: FanSession, now: number | undefined): RestrictedCta {
  const r = useBookingRestriction(session.status === 'member');
  // 서버 그리기와 첫 효과 전에는 시각도 단계도 없다(BookingProvider가 둘을 함께 정한다). 이때 시계를 읽으면 ISR 항목이 저장되지 않는다(isr.spec.mjs)
  if (now === undefined) return null;
  const gate = restrictionGate(phase, session, r, now);
  if (gate !== 'restricted') return gate;
  return restrictionCta(r, now, appealHref);
}

/** ⑦ 모양: 차례는 model/cta.ts(ADR-0272 결정 2·3 '차례') */
function useCta(data: BookingData): { m: CtaModel; phase: BookingPhase | undefined; unlockAt: number | undefined } {
  const { phase, now, unlockAt, ua, live, eligibility } = useBooking();
  const session = useFanSession();
  const restricted = useRestrictedCta(phase, session, now);
  const round = useSelectedRound();
  const picked = bookingCta({ phase, data, now, personal: personalCta(phase, session), restricted, eligibility, live, queueHref: entryHref(queueRoomHref(data.eventId), ua) });
  // 회차를 바꾸는 중(300ms 넘음)은 뼈대, 고른 회차가 없거나 판매 중지면 그 글이다(ADR-0500 결정 5)
  const m: CtaModel = round?.unavailable
    ? { special: 'ended', endedText: '판매가 중지된 회차입니다', meta: '판매가 중지된 회차입니다' }
    : round?.slow
      ? { special: 'load', meta: data.roundLabel }
      : picked;
  return { m, phase, unlockAt };
}

const MIN_W: Record<NonNullable<CtaModel['minW']>, string> = { 160: 'md:min-w-[160px]', 200: 'md:min-w-[200px]', 240: 'md:min-w-[240px]' };

function PrimaryButton({
  p,
  className,
  descId,
  unlockAt,
  verifyStatus = false,
  loginHref,
}: {
  p: Primary;
  className: string;
  descId: string | undefined;
  unlockAt: number | undefined;
  verifyStatus?: boolean;
  loginHref: string;
}) {
  if (p.type === 'verify') {
    // 누르면 본인확인 기관 창이 바로 열리고 결과는 이 화면 위 대화상자다(SCR-006). 아래 고정 띠는 한 줄이라 진행 글을 버튼 아래에 두지 않는다
    return (
      <VerifyButtonLazy className={cx('btn btn-primary', className)} describedBy={descId} showStatus={verifyStatus} loginHref={loginHref}>
        <i className="ic ic-phone" aria-hidden="true" />
        {p.label}
      </VerifyButtonLazy>
    );
  }
  if (p.type === 'countdown') return <LobbyCountdown unlockAt={unlockAt} describedBy={descId} className={className} />;
  if (p.type === 'enter') return <EnterButton label={p.label} className={className} />;
  if (p.type === 'lobby') return <LobbyLink href={p.href} label={p.label} className={className} />;
  if (p.type === 'link') {
    return (
      <a className={cx('btn btn-primary', className)} href={p.href} data-verify-return>
        {p.label}
      </a>
    );
  }
  return (
    <button className={cx('btn btn-primary', className)} type="button" aria-disabled="true" aria-describedby={descId}>
      {p.label}
    </button>
  );
}

function MoreLink({ more }: { more: { label: string; href: string } }) {
  return (
    <Link className="link-more" href={more.href}>
      {more.label}
      <i className="ic ic-chevron-right" aria-hidden="true" />
    </Link>
  );
}

/** 매진의 [ 취소표 알림 받기 ](ADR-0272 결정 2): 신청 상태는 그 회차의 cancellationStatus ACTIVE. 토글 규칙은 오픈 알림과 같다 */
function CancelAlertToggle({ title, className }: { title: string; className: string }) {
  const { status, alertKnown, cancelOn, setCancel } = useDetailPersonal();
  return (
    <OpenAlertToggle
      title={title}
      variant="button"
      kind="cancel"
      pressed={cancelOn}
      onToggle={setCancel}
      disabled={status !== 'guest' && !alertKnown}
      className={className}
    />
  );
}

/** ⑥ 오픈 알림 토글: 신청 상태는 서버 값(listSubscriptions). 상태를 받기 전에는 누를 수 없다 */
function AlertToggle({ title, className, iconOnlyBelowMd }: { title: string; className: string; iconOnlyBelowMd?: boolean }) {
  const { status, alertKnown, alertOn, setAlert } = useDetailPersonal();
  return (
    <OpenAlertToggle
      title={title}
      variant="button"
      kind="open"
      pressed={alertOn}
      onToggle={setAlert}
      disabled={status !== 'guest' && !alertKnown}
      {...(iconOnlyBelowMd ? { iconOnlyBelowMd } : {})}
      className={className}
    />
  );
}

/**
 * 휴대폰·태블릿 화면 아래 고정 띠(보드 SCR-002-m·t의 .bottom-bar). 데스크톱(lg)에서는 숨긴다.
 * 공연 상세 main의 끝에 둔다(R171-3). -mb-6은 main의 아래 안쪽 여백(pb-6)만큼 띠를 main 끝에 붙인다
 */
export function BookingBar({ data: given }: { data?: BookingData }) {
  const data = useBookingData(given);
  const { m, phase, unlockAt } = useCta(data);
  // 띠의 실제 높이를 아래 스크롤 여백으로(안내 글이 320 폭에서 줄을 바꾸면 띠가 96px보다 높아진다, docs/frontend.md §5.11, BAT-171)
  const barRef = useStickyInset('bottom');
  const descId = m.desc ? `bar-${phase ?? 'load'}-why` : undefined;
  let body: ReactNode;
  if (m.special === 'load') {
    body = (
      <div className="row gap-2 md:gap-3" aria-busy="true">
        <div className="col hidden min-w-0 grow gap-0.5 md:flex">
          <strong className="t-md fw-b ellipsis">{data.title}</strong>
          <span className="t-sm muted">{m.meta}</span>
        </div>
        <span className="sr-only">예매 버튼을 불러오는 중</span>
        <span className="skel h-[52px] w-[136px] flex-none md:hidden" />
        <span className="skel h-[52px] grow md:w-[240px] md:flex-none md:grow-0" />
      </div>
    );
  } else if (m.special === 'ended') {
    body = (
      <div className="row between gap-4">
        <div className="col min-w-0" style={{ gap: 2 }}>
          <strong className="t-md fw-b ellipsis hidden md:block">{data.title}</strong>
          <p className="t-md fw-b md:hidden">{m.endedText}</p>
          <span className="t-sm muted hidden md:block">{m.meta}</span>
        </div>
        {m.more ? <MoreLink more={m.more} /> : null}
      </div>
    );
  } else if (m.special === 'soldOut') {
    // 매진: [ 취소표 알림 받기 ](d5 §5.2 '매진'). 다른 회차는 위 회차 목록에서 고른다
    body = (
      <div className="row between gap-4">
        <div className="col hidden min-w-0 md:flex" style={{ gap: 2 }}>
          <strong className="t-md fw-b ellipsis">{data.title}</strong>
          <span className="t-sm muted">{m.meta}</span>
        </div>
        <div className="row grow gap-3 md:flex-none">
          <CancelAlertToggle title={data.title} className="btn-lg grow md:flex-none" />
        </div>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        {m.desc || m.meta ? (
          <div className={cx('col min-w-0 gap-0.5 md:grow', !m.desc && 'hidden md:flex')}>
            <strong className="t-md fw-b ellipsis hidden md:block">{data.title}</strong>
            {m.desc ? (
              <p className="t-sm muted text-center md:text-left" id={descId}>
                {m.desc}
              </p>
            ) : (
              <span className="t-sm muted">{m.meta}</span>
            )}
          </div>
        ) : null}
        <div className="row gap-2 md:gap-3">
          {m.alert ? <AlertToggle title={data.title} iconOnlyBelowMd={m.alert.iconOnlyBelowMd} className={cx('btn-lg', !m.primary && 'grow md:flex-none')} /> : null}
          {m.primary ? (
            <PrimaryButton
              p={m.primary}
              descId={descId}
              unlockAt={unlockAt}
              loginHref={data.loginHref}
              className={cx('btn-lg grow md:flex-none md:grow-0', m.minW ? MIN_W[m.minW] : '')}
            />
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div ref={barRef} className="bottom-bar sticky bottom-0 z-10 short-screen:static -mb-6 md:px-6 lg:hidden" data-verify-scope>
      <div className="w-full">
        <DomesticPhoneNotice text={data.domesticPhoneNotice} lang={data.locale} className="px-1 pb-1 text-center md:text-left" />
        {body}
      </div>
    </div>
  );
}

/** 데스크톱 오른쪽 고정 예매 패널의 버튼 묶음(보드 SCR-002-d aside) */
export function BookingPanelCta({ data: given }: { data?: BookingData }) {
  const data = useBookingData(given);
  const { m, phase, unlockAt } = useCta(data);
  const descId = m.desc ? `pnl-${phase ?? 'load'}-why` : undefined;
  if (m.special === 'load') {
    return (
      <div className="col" style={{ gap: 8 }} aria-busy="true">
        <span className="sr-only">예매 버튼을 불러오는 중</span>
        <span className="skel" style={{ height: 40 }} />
        <span className="skel" style={{ height: 52 }} />
      </div>
    );
  }
  if (m.special === 'ended') {
    return (
      <div className="col items-center" style={{ gap: 12 }}>
        <p className="t-md fw-b">{m.endedText}</p>
        {m.more ? <MoreLink more={m.more} /> : null}
      </div>
    );
  }
  if (m.special === 'soldOut') {
    return (
      <div className="col items-center" style={{ gap: 12 }}>
        <CancelAlertToggle title={data.title} className="btn-lg btn-block" />
      </div>
    );
  }
  return (
    <div className="col" style={{ gap: 8 }} data-verify-scope>
      <DomesticPhoneNotice text={data.domesticPhoneNotice} lang={data.locale} />
      {m.desc ? (
        <p className="t-sm muted" id={descId}>
          {m.desc}
        </p>
      ) : null}
      {m.alert ? <AlertToggle title={data.title} className="btn-block" /> : null}
      {m.primary ? <PrimaryButton p={m.primary} descId={descId} unlockAt={unlockAt} loginHref={data.loginHref} className="btn-lg btn-block" verifyStatus /> : null}
    </div>
  );
}

/** [로비 입장]. 대기실은 별도 빌드라 전체 이동이다. 일반 팬미팅이면 연계정보 동의를 먼저 확인한다(ADR-0550) */
function LobbyLink({ href, label, className }: { href: string; label: string; className: string }) {
  const { goWithConsent } = usePreverify();
  const isCiConsentNeeded = needsCiConsent(useSelectedRound()?.detail.genre);
  return (
    <a
      className={cx('btn btn-primary', className)}
      href={href}
      data-verify-return
      onClick={(e) => {
        if (!isCiConsentNeeded) return;
        e.preventDefault();
        goWithConsent(href);
      }}
    >
      {label}
    </a>
  );
}

/** 오픈 뒤 [예매하기]: 사전 검증 토큰이 유효하면 대기실로, 없으면 확인 대화상자(ADR-0211 결정 2) */
function EnterButton({ label, className }: { label: string; className: string }) {
  const { enter, view } = usePreverify();
  const busy = view.step === 'checking' || view.step === 'sending';
  return (
    <button className={cx('btn btn-primary', className)} type="button" aria-haspopup="dialog" aria-busy={busy || undefined} onClick={enter} data-verify-return>
      {label}
    </button>
  );
}

/** 선착순 공연의 오픈 전: 예매 전 확인 카드(d5 §5.2 '예매 전 확인'). 개인 상태(로그인·가입·본인확인)가 먼저다 */
export function BookingPreverifyCard({ className }: { className?: string }) {
  const { phase } = useBooking();
  const s = useFanSession();
  // 제한된 팬에게는 보이지 않는다(받아도 입장 확정이 막는다, ADR-0213 결정 2). 제한을 받는 동안도 숨긴다
  const restriction = useBookingRestriction(s.status === 'member');
  // 오픈 전 선착순은 개인 상태 버튼을 덮지 않으므로(personalCta는 들어갈 수 있는 상태만) 여기서 본인확인한 팬인지 본다
  const ready = s.status === 'member' && s.me.signupCompleted && s.me.verified && restriction.status === 'none';
  if (phase !== 'fifo' || !ready) return null;
  return <PreverifyCard {...(className ? { className } : {})} />;
}
