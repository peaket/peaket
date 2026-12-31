// 월렛 카드·화면 상태의 순수 규칙(FIX-wallet-tickets, docs/frontend.md §4.2.4 '월렛 목록 세부' 상태별 카드·화면 상태, d5 §5.13, O-T52 ②~⑥).
// 저장된 스냅샷(entities/wallet) 하나를 카드 하나로, 저장 수와 받기 결과를 화면 하나로 바꾼다. 저장소·네트워크를 부르지 않아 첫 화면 묶음에 넣어도 가볍다.
// 경로 별칭 없이 읽힌다(node 시험이 바로 읽는다).
import type { WalletTicketSnapshot } from '../../entities/wallet/index.ts';

/** 받기 실패의 까닭: 끊김·시간 초과(network) · 5xx·정의 밖 상태(server) · 모양이 틀린 200(bad-response) · 앞 쪽과 같은 커서(cursor-loop) */
export type WalletSyncFailure = 'network' | 'server' | 'bad-response' | 'cursor-loop';

/** 한 번 받기의 결과(sync.ts syncWallet) */
export type WalletSyncResult =
  | { kind: 'ok'; count: number }
  | { kind: 'unavailable' }
  | { kind: 'needs-login' }
  | { kind: 'failed'; reason: WalletSyncFailure };

/** 카드 배지(frontend §4.2.4 '상태별 카드'의 글 그대로) */
export type WalletBadge = '사용 가능' | '받은 티켓' | '양도 요청 중' | '취소 접수됨' | '환급됨' | '확인 중' | '무효' | '지난 공연' | '공연 취소됨' | '일정 변경' | '입장함' | '퇴장함' | '종이 표';

export interface WalletCard {
  ticketId: string;
  eventId: string;
  /** 공연명. null이면 화면은 "공연 정보를 불러오지 못했습니다" */
  title: string | null;
  placeName: string | null;
  /** 좌석·게이트·예매번호를 한 줄로 이은 글. 아는 것이 없으면 null */
  seatText: string | null;
  /** 회차 시작(ISO). 요약을 읽었으면 요약 값, 아니면 발권 때 받은 값 */
  startsAt: string | null;
  badge: WalletBadge;
  /** 배지에 이어 적는 글(예: 19:02 동문) */
  badgeDetail?: string;
  /** 배지 아래 문장(정본의 따옴표 문장). 없으면 null */
  note: string | null;
  /** QR 자리(이 기기 키가 없으면 입장용 등록 버튼, 등록된 키가 있으면 회전 QR) */
  showQr: boolean;
  /** 매표소에서 종이 표로 받았다(ADR-0708). 화면은 QR 자리에 종이를 보이라고 안내하고, 양도 버튼을 끈다 */
  onPaper?: true;
  /** QR·등록 버튼의 대체 글. 그 표의 티켓 ID를 싣는다(§3.7) */
  qrLabel: string;
  /** 저장된 티켓 상태(돌려주기 버튼이 끝난 표를 가른다) */
  status?: string;
  /** 받은 표인가(SCR-013 돌려주기 버튼) */
  received: boolean;
  /** 받은 표의 보낸 분 가린 닉네임(없으면 '회원') */
  receivedFromNickname?: string | null;
  /** 판매자 상호. 공개 요약을 읽었을 때만 있다 */
  sellerName?: string;
  /** 입장 시작(공개 요약이 알면 그것, 없으면 null). 돌려주기 버튼 경계 */
  entryOpensAt: string | null;
  /** 진행 중인 양도 요청 ID(결제자 표). 있으면 SCR-014 ⑥로 잇는다 */
  pendingOfferId?: string;
  /** 이 표에 이어진 입장 기기 키의 keyId(ADR-0685). null은 이어진 기기 없음, 칸이 없으면 모른다 */
  admissionKeyId?: string | null;
}

export type WalletScreen = 'loading' | 'empty' | 'error' | 'list' | 'login';

/** QR 자리가 없는 상태의 배지와 문장(frontend §4.2.4 '상태별 카드') */
const CLOSED: Readonly<Record<'TRANSFER_PENDING' | 'CANCEL_REQUESTED' | 'REFUNDED' | 'FLAGGED' | 'VOIDED', { badge: WalletBadge; note: string | null }>> = {
  TRANSFER_PENDING: { badge: '양도 요청 중', note: null },
  CANCEL_REQUESTED: { badge: '취소 접수됨', note: '입장 기록 마감 뒤 환급됩니다' },
  REFUNDED: { badge: '환급됨', note: null },
  FLAGGED: { badge: '확인 중', note: '현장에서 입장 기록을 확인하고 있습니다' },
  VOIDED: { badge: '무효', note: '쓸 수 없는 티켓입니다. 예매 내역에서 확인해 주세요' },
};

const newSchedule = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

function seatTextOf(s: WalletTicketSnapshot): string | null {
  const parts = [s.seatLabel, s.gateZone && `게이트 ${s.gateZone}`, s.bookingNumber && `예매번호 ${s.bookingNumber}`].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

const clockTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false });

const enteredTextOf = (enteredAt: string, gateZone: string | undefined): string => [clockTime.format(new Date(enteredAt)), gateZone].filter(Boolean).join(' ');

/**
 * 연기된 회차의 문장. 환급은 결제한 사람만 신청하므로 받은 표에는 새 일정만 적는다.
 * 이 표를 연기 전에 샀는지, 신청 기간이 남았는지는 목록에 없다. 금액은 예매 취소 화면이 보인다
 */
function postponedNoteOf(startsAt: string | null, received: boolean): string {
  const at = startsAt === null ? Number.NaN : Date.parse(startsAt);
  const schedule = Number.isNaN(at) ? '공연 일정이 바뀌었습니다' : `공연 일정이 ${newSchedule.format(new Date(at))}으로 바뀌었습니다`;
  return received ? schedule : `${schedule}. 바뀌기 전에 산 티켓은 신청 기간 안에 [예매 취소]에서 공제 없이 환급받을 수 있습니다`;
}

/** 입장은 공연 시작 24시간 전보다 일찍 시작하지 않는다(ADR-0543). 연기된 공연에서 그보다 이른 기록은 바뀌기 전 날짜의 것이다 */
const ENTRY_OPENS_EARLIEST_MS = 24 * 60 * 60 * 1000;

function isForThisSchedule(recordedAt: string, startsAt: string | null): boolean {
  const start = startsAt === null ? Number.NaN : Date.parse(startsAt);
  return Number.isNaN(start) || Date.parse(recordedAt) >= start - ENTRY_OPENS_EARLIEST_MS;
}

/** QR·등록 버튼 대체 글(데모가 `aria-label^="입장 QR"`로 찾는다) */
export const walletQrLabel = (ticketId: string): string => `입장 QR, 티켓 ${ticketId}, 15초마다 바뀝니다`;

/** 저장된 스냅샷 하나 → 카드. 종이 표로 받은 티켓은 게이트에서 거절될 QR을 보이지 않는다 */
export function walletCardOf(snapshot: WalletTicketSnapshot, nowMs: number): WalletCard {
  const card = phoneCardOf(snapshot, nowMs);
  if (snapshot.paperIssuedAt === undefined || !card.showQr) return card;
  return { ...card, badge: card.badge === '사용 가능' ? '종이 표' : card.badge, showQr: false, onPaper: true };
}

/**
 * 휴대폰으로 들어가는 표의 카드. ISSUED·ACTIVE만 QR 자리가 있고, 받은 표는 <받은 티켓>이다.
 * 회차 공개 요약의 공연 종료가 지난 유효 표는 <지난 공연>이고 QR 자리가 없다(종료 시각과 같으면 아직 지나지 않았다)
 */
function phoneCardOf(snapshot: WalletTicketSnapshot, nowMs: number): WalletCard {
  const base = {
    ticketId: snapshot.ticketId,
    eventId: snapshot.eventId ?? '',
    title: snapshot.title ?? null,
    placeName: snapshot.placeName ?? null,
    seatText: seatTextOf(snapshot),
    startsAt: snapshot.startsAt ?? snapshot.eventStartsAt ?? null,
    qrLabel: walletQrLabel(snapshot.ticketId),
    ...(snapshot.status === undefined ? {} : { status: snapshot.status }),
    received: snapshot.received === true,
    ...(typeof snapshot.receivedFromNickname === 'string' ? { receivedFromNickname: snapshot.receivedFromNickname } : {}),
    ...(snapshot.sellerName === undefined ? {} : { sellerName: snapshot.sellerName }),
    entryOpensAt: snapshot.entryOpensAt ?? null,
    ...(snapshot.pendingTransfer === undefined ? {} : { pendingOfferId: snapshot.pendingTransfer.offerId }),
    ...(snapshot.admissionKeyId === undefined ? {} : { admissionKeyId: snapshot.admissionKeyId }),
  };
  const status = snapshot.status;
  if (status === 'ISSUED' || status === 'ACTIVE' || status === undefined) {
    const ended = snapshot.endsAt !== undefined && Date.parse(snapshot.endsAt) < nowMs;
    if (snapshot.eventStatus === 'CANCELLED') return { ...base, badge: '공연 취소됨', note: snapshot.received ? '환급은 결제한 분에게 갑니다' : '환급이 진행 중입니다', showQr: false };
    if (ended) return { ...base, badge: '지난 공연', note: null, showQr: false };
    // 재입장을 허용하는 회차는 나갈 때와 다시 들어갈 때도 QR을 찍으므로 들어간 뒤에도 그린다.
    // 연기된 공연도 들어갔으면 먼저 가린다. 들어간 표는 취소할 수 없다(ADR-0671 결정 7)
    const isPostponed = snapshot.eventStatus === 'POSTPONED';
    const isRecorded = (at: string | undefined): at is string => at !== undefined && (!isPostponed || isForThisSchedule(at, base.startsAt));
    if (isRecorded(snapshot.exitedAt)) return { ...base, badge: '퇴장함', note: null, showQr: true };
    if (isRecorded(snapshot.enteredAt)) return { ...base, badge: '입장함', badgeDetail: enteredTextOf(snapshot.enteredAt, snapshot.gateZone), note: null, showQr: true };
    if (isPostponed) return { ...base, badge: snapshot.received ? '받은 티켓' : '일정 변경', note: postponedNoteOf(base.startsAt, base.received), showQr: status !== undefined };
    return { ...base, badge: snapshot.received ? '받은 티켓' : '사용 가능', note: null, showQr: status !== undefined };
  }
  return { ...base, ...CLOSED[status], showQr: false };
}

/**
 * 저장된 표 수와 받기 결과 → 화면(d5 §5.13 상태 표). 갱신 뒤에도 401이면 저장된 표를 그리지 않고 로그인이다.
 * 저장된 표가 있으면 받는 중에도 그것으로 그리고, 받지 못했으면 저장된 표와 오프라인 배너다. 주소 없는 빌드(unavailable)는 저장된 표로 그린다
 */
export function walletScreenOf(i: { stored: number; sync: 'pending' | WalletSyncResult }): { screen: WalletScreen; offline: boolean } {
  const { stored, sync } = i;
  if (sync !== 'pending' && sync.kind === 'needs-login') return { screen: 'login', offline: false };
  if (stored > 0) return { screen: 'list', offline: sync !== 'pending' && sync.kind === 'failed' };
  if (sync === 'pending') return { screen: 'loading', offline: false };
  if (sync.kind === 'failed') return { screen: 'error', offline: false };
  return { screen: 'empty', offline: false };
}
