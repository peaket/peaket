// 오픈 알림·취소표 알림의 대량 발송 규칙(notify §4.2·§5·§6, ADR-0557): 단계와 창, 판, 조각 시각, 문안, 보내도 되는지.
// 모두 순수 함수다. 시각은 부르는 쪽이 준다.
import { createHmac } from 'node:crypto';
import { assertVars, FanNotifyProblem, type FanNoticeKind, type SubscriptionKind, type Vars } from './fan-notify.js';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type OpenPhase = 'OPEN_EMAIL' | 'OPEN_VERIFY_PUSH' | 'OPEN_LOBBY_PUSH';
export type CancelPhase = 'CANCEL_PUSH' | 'CANCEL_EMAIL';
/** OPEN_CANCELLED_EMAIL: 오픈 전에 회차가 취소됐다는 이메일 한 통(notify §5.6) */
export type BroadcastPhase = OpenPhase | 'OPEN_CANCELLED_EMAIL' | DelayedPhase | ExtraOpenPhase | CancelPhase;
/** 관제가 오픈을 미뤘다고 바로 알리는 두 단계(ADR-0706). 옛 시각에 기다리는 사람이 있어 이메일만으로는 늦다 */
export type DelayedPhase = 'OPEN_DELAYED_PUSH' | 'OPEN_DELAYED_EMAIL';
export const DELAYED_PHASES: readonly DelayedPhase[] = ['OPEN_DELAYED_PUSH', 'OPEN_DELAYED_EMAIL'];
/** 미룬 지 이만큼 안에서만 알린다 [가정]. 발송기가 오래 멈췄다 살아나 묵은 소식을 보내지 않는다 */
export const DELAYED_NEWS_MS = 6 * HOUR;
/** 추가 오픈을 미리 알리는 두 단계(ADR-0707). 취소표 알림을 신청한 사람에게 보낸다: 그 회차의 좌석을 기다리는 사람이다 */
export type ExtraOpenPhase = 'EXTRA_OPEN_EMAIL' | 'EXTRA_OPEN_PUSH';
export const EXTRA_OPEN_PHASES: readonly ExtraOpenPhase[] = ['EXTRA_OPEN_EMAIL', 'EXTRA_OPEN_PUSH'];
const isExtraOpenPhase = (p: BroadcastPhase): p is ExtraOpenPhase => p === 'EXTRA_OPEN_EMAIL' || p === 'EXTRA_OPEN_PUSH';
/** 추가 오픈 계획이 앞을 내다보는 시간: 하루 전 이메일 + 계획 여유 */
export const EXTRA_OPEN_LOOKAHEAD_MS = DAY + 10 * MINUTE;
export const OPEN_PHASES: readonly OpenPhase[] = ['OPEN_EMAIL', 'OPEN_VERIFY_PUSH', 'OPEN_LOBBY_PUSH'];
export const CANCEL_PHASES: readonly CancelPhase[] = ['CANCEL_PUSH', 'CANCEL_EMAIL'];
export const isCancelPhase = (p: BroadcastPhase): p is CancelPhase => p === 'CANCEL_PUSH' || p === 'CANCEL_EMAIL';
export const isPushPhase = (p: BroadcastPhase): boolean => p.endsWith('_PUSH');
export const subscriptionKindOfPhase = (p: BroadcastPhase): SubscriptionKind => (isCancelPhase(p) || isExtraOpenPhase(p) ? 'CANCELLATION' : 'OPEN');
/** 낱건 작업·웹 푸시에 쓰는 알림 종류 */
export const noticeKindOfPhase = (p: BroadcastPhase): FanNoticeKind => (isCancelPhase(p) || isExtraOpenPhase(p) ? 'CANCELLATION_ALERT' : p === 'OPEN_VERIFY_PUSH' ? 'OPEN_VERIFY' : 'OPEN_LOBBY');

/** 조각 하나의 신청 수 [가정] */
export const CHUNK_SIZE = 500;
/** 체크포인트마다 보내는 신청 수 [가정]. 워커가 죽으면 웹 푸시가 최대 이만큼 한 번 더 갈 수 있다 */
export const CHECKPOINT_SIZE = 100;
export const CHUNK_LEASE_MS = 2 * MINUTE;
/** 남은 쓸모 기한이 이보다 짧으면 보내지 않는다 [가정] */
export const MIN_REMAINING_MS = MINUTE;
/** 계획에 넣는 신청은 이만큼 전까지 만든 것이다 [가정]. 막 커밋되는 신청을 빠뜨리지 않고, 그 뒤 신청은 낱건으로 보낸다 */
export const SETTLE_MS = 10 * SECOND;
/** 이메일 속도의 어림(초당 통수) [가정]. 창이 짧을 때 끝을 늘리는 데 쓴다. 실제 한도는 메일 전송기가 지킨다 */
export const EMAIL_PER_SECOND = 50;
/** 취소표 웹 푸시의 초당 건수 [가정] */
export const CANCEL_PUSH_PER_SECOND = 2_000;
/** 같은 회차의 취소표 차례 간격 [가정] */
export const CANCEL_ROUND_GAP_MS = 10 * MINUTE;
export const CANCEL_USEFUL_MS = 30 * MINUTE;
/** 취소표 알림을 이만큼 보내면 신청을 끝낸다 [가정] */
export const CANCEL_MAX_SENDS = 5;
/** 오픈 알림 계획이 앞을 내다보는 시간: 로비 리드 상한 60분 + 이메일 창 6시간 + 계획 여유 */
export const OPEN_LOOKAHEAD_MS = 7 * HOUR + 15 * MINUTE;

/** 발송이 보는 회차 정보 */
export interface BroadcastEvent {
  eventId: string;
  title: string;
  openAt: Date;
  startsAt: Date;
  /** 로비 셔플을 켠 공연인가. 끄면 선착순이고 로비가 없다 */
  lobbyShuffle: boolean;
  lobbyMinutes: number;
  status: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED';
  /** 판매 승인이 살아 있는가(승인 전·판매 중지면 거짓) */
  onSale: boolean;
  /** purchase-svc가 판정한 회차 판매 상태 사본(trade.seats EventSaleChanged). 아직 없으면 null */
  saleState: 'UPCOMING' | 'ON_SALE' | 'ALL_HELD' | 'SOLD_OUT' | 'ENDED' | null;
  /** 취소되지 않은 가장 늦은 추가 오픈 시각(ADR-0707). 없으면 null */
  extraOpenAt: Date | null;
}

export interface BroadcastWindow {
  start: Date;
  end: Date;
  /** 이 뒤에는 받아도 쓸모가 없다 */
  expiresAt: Date;
}

/** 로비가 5분보다 짧으면 ③을 로비 안에 담을 수 없어 선착순 공연처럼 오픈 전에 보낸다 [가정] */
const hasLobby = (e: BroadcastEvent): boolean => e.lobbyShuffle && e.lobbyMinutes >= 5;
export const lobbyOpensAt = (e: BroadcastEvent): Date => new Date(e.openAt.getTime() - (e.lobbyShuffle ? e.lobbyMinutes * MINUTE : 0));

/** 오픈 시각이나 로비 리드가 바뀌면 달라지는 판(notify §5.6) */
export const openVersionOf = (e: BroadcastEvent): string => `${e.openAt.getTime()}-${e.lobbyShuffle ? e.lobbyMinutes : 'none'}`;

/** 계획을 세우기 시작하는 시각과 원래 창(notify §5.2). ③도 오픈 시각을 넘기지 않게 기한을 오픈으로 둔다 */
function openWindowOf(phase: OpenPhase, e: BroadcastEvent): BroadcastWindow & { planAt: Date } {
  const open = e.openAt.getTime();
  const lobby = lobbyOpensAt(e).getTime();
  const at = (planAt: number, start: number, end: number, expiresAt: number) => ({ planAt: new Date(planAt), start: new Date(start), end: new Date(end), expiresAt: new Date(expiresAt) });
  if (phase === 'OPEN_EMAIL') return at(lobby - 6 * HOUR - 10 * MINUTE, lobby - 6 * HOUR, lobby - HOUR, open);
  if (phase === 'OPEN_VERIFY_PUSH') return at(lobby - 45 * MINUTE, lobby - 40 * MINUTE, lobby - 15 * MINUTE, lobby);
  if (!hasLobby(e)) return at(open - 13 * MINUTE, open - 8 * MINUTE, open - 3 * MINUTE, open);
  // 공연 상세의 [로비 입장] 버튼이 기기마다 0~60초에 열리므로 그 뒤부터 보낸다
  const start = lobby + MINUTE;
  return at(lobby - 5 * MINUTE, start, Math.min(start + 0.6 * e.lobbyMinutes * MINUTE, open - 3 * MINUTE), open);
}

/**
 * 지금 계획해야 하면 그 창, 아직 이르거나 늦었으면 null. 늦게 승인된 회차는 창을 지금부터로 당기고,
 * 이메일은 받는 수만큼 끝을 로비 개방까지 늘린다(notify §5.3 '이메일')
 */
export function planOpenWindow(phase: OpenPhase, e: BroadcastEvent, now: Date, targets: number): BroadcastWindow | null {
  const w = openWindowOf(phase, e);
  if (now < w.planAt) return null;
  const start = Math.max(now.getTime(), w.start.getTime());
  if (phase !== 'OPEN_EMAIL') return start < w.end.getTime() ? { start: new Date(start), end: w.end, expiresAt: w.expiresAt } : null;
  const latest = Math.max(lobbyOpensAt(e).getTime(), start + MINUTE);
  const end = Math.min(latest, Math.max(w.end.getTime(), start + (targets / EMAIL_PER_SECOND) * SECOND));
  return end < lateUntil('OPEN_EMAIL', e).getTime() ? { start: new Date(start), end: new Date(end), expiresAt: w.expiresAt } : null;
}

/** 계획 뒤에 신청한 사람에게 이 단계를 보내는 마지막 시각(notify §5.6 '늦은 신청') */
export function lateUntil(phase: OpenPhase, e: BroadcastEvent): Date {
  if (phase === 'OPEN_EMAIL') return new Date(e.openAt.getTime() - 5 * MINUTE);
  return new Date(openWindowOf(phase, e).expiresAt.getTime() - MIN_REMAINING_MS);
}

export const planCancelWindow = (now: Date, targets: number): BroadcastWindow => {
  const end = now.getTime() + Math.max(MINUTE, (targets / CANCEL_PUSH_PER_SECOND) * SECOND);
  return { start: now, end: new Date(end), expiresAt: new Date(end + CANCEL_USEFUL_MS) };
};

export const planOpenCancelledWindow = (now: Date, targets: number): BroadcastWindow => {
  const end = now.getTime() + Math.max(MINUTE, (targets / EMAIL_PER_SECOND) * SECOND);
  return { start: now, end: new Date(end), expiresAt: new Date(end + DAY) };
};

/** 미룬 소식은 지금부터 되도록 짧게 보낸다. 새 오픈을 지나면 쓸모가 없다 */
export function planOpenDelayedWindow(phase: DelayedPhase, e: BroadcastEvent, now: Date, targets: number): BroadcastWindow | null {
  const perSecond = phase === 'OPEN_DELAYED_PUSH' ? CANCEL_PUSH_PER_SECOND : EMAIL_PER_SECOND;
  const last = e.openAt.getTime() - MIN_REMAINING_MS;
  if (now.getTime() >= last) return null;
  const end = Math.min(last, now.getTime() + Math.max(10 * SECOND, (targets / perSecond) * SECOND));
  return { start: now, end: new Date(end), expiresAt: e.openAt };
}

/** 추가 오픈 알림의 판. 취소하고 다른 시각으로 다시 정하면 달라진다 */
export const extraOpenVersionOf = (extraOpenAt: Date): string => String(extraOpenAt.getTime());

/** 이메일은 하루 전, 웹 푸시는 20분 전 [가정]. 늦게 정했으면 지금부터 보낸다. 아직 이르거나 쓸모가 없으면 null */
export function planExtraOpenWindow(phase: ExtraOpenPhase, extraOpenAt: Date, now: Date, targets: number): BroadcastWindow | null {
  const isPush = phase === 'EXTRA_OPEN_PUSH';
  const opens = extraOpenAt.getTime();
  const sendAt = opens - (isPush ? 20 * MINUTE : DAY);
  if (now.getTime() < sendAt - (isPush ? 5 * MINUTE : 10 * MINUTE)) return null;
  const start = Math.max(now.getTime(), sendAt);
  const last = extraOpenLateUntil(phase, extraOpenAt).getTime();
  if (start >= last) return null;
  const spreadMs = isPush ? Math.max(MINUTE, (targets / CANCEL_PUSH_PER_SECOND) * SECOND) : Math.max(HOUR, (targets / EMAIL_PER_SECOND) * SECOND);
  return { start: new Date(start), end: new Date(Math.min(last, start + spreadMs)), expiresAt: extraOpenAt };
}

/** 계획 뒤에 신청한 사람에게 이 단계를 보내는 마지막 시각. 이메일은 읽을 틈이 있어야 한다 */
export const extraOpenLateUntil = (phase: ExtraOpenPhase, extraOpenAt: Date): Date => new Date(extraOpenAt.getTime() - (phase === 'EXTRA_OPEN_PUSH' ? MIN_REMAINING_MS : 5 * MINUTE));

/** 조각의 보낼 시각. 먼저 신청한 사람이 늘 먼저 받지 않게 발송마다 다르게 흩는다(notify §4.2) */
export function chunkSlotAt(key: string, seed: string, chunkNo: number, w: Pick<BroadcastWindow, 'start' | 'end'>): Date {
  const length = Math.max(1, w.end.getTime() - w.start.getTime());
  const digest = createHmac('sha256', Buffer.from(key, 'base64url')).update(`broadcast\u0000${seed}\u0000${chunkNo}`, 'utf8').digest();
  return new Date(w.start.getTime() + (digest.readUIntBE(0, 6) % length));
}

/** send 보내도 됨, wait 잠깐 뒤 다시 봄(남은 좌석이 모두 홀드 중), cancel 더 보내지 않음 */
export type BroadcastVerdict = 'send' | 'wait' | 'cancel';

/** 보내는 그때의 회차로 다시 본다(notify §5.6·§6 '다시 매진'). 계획 때의 판단을 믿지 않는다 */
export function broadcastVerdict(b: { phase: BroadcastPhase; version: string }, e: BroadcastEvent | undefined, now: Date): BroadcastVerdict {
  if (!e) return 'cancel';
  if (b.phase === 'OPEN_CANCELLED_EMAIL') return e.status === 'CANCELLED' ? 'send' : 'cancel';
  if (e.status === 'CANCELLED' || !e.onSale) return 'cancel';
  // 추가 오픈을 취소하거나 다른 시각으로 다시 정했으면 거둔다
  if (isExtraOpenPhase(b.phase)) return e.extraOpenAt !== null && extraOpenVersionOf(e.extraOpenAt) === b.version ? 'send' : 'cancel';
  if (!isCancelPhase(b.phase)) return openVersionOf(e) === b.version ? 'send' : 'cancel';
  // 판매 종료는 공연 시작 24시간 전이다(ADR-0064)
  if (now.getTime() >= e.startsAt.getTime() - DAY) return 'cancel';
  if (e.saleState === 'ALL_HELD') return 'wait';
  return e.saleState === 'ON_SALE' ? 'send' : 'cancel';
}

const kst = (at: Date): Date => new Date(at.getTime() + 9 * HOUR);
const two = (n: number): string => String(n).padStart(2, '0');
const clockText = (at: Date): string => `${two(kst(at).getUTCHours())}:${two(kst(at).getUTCMinutes())}`;
const dayText = (at: Date): string => `${kst(at).getUTCMonth() + 1}/${kst(at).getUTCDate()} ${clockText(at)}`;

/** 보낼지 고를 때 예정이 있는지 이미 봤다(broadcastVerdict) */
const extraOpenText = (e: BroadcastEvent): string => dayText(e.extraOpenAt ?? e.openAt);

export interface MessageOptions {
  /** 본인확인을 마쳤는가 */
  verified: boolean;
  /** 옛 일정의 ①을 이미 받은 사람인가 */
  rescheduled?: boolean;
  /** 이 알림으로 취소표 신청이 끝나는가(다섯 번째) */
  last?: boolean;
}

/** 단계별 문안(d5 §9.1 '오픈 알림 세 단계의 문안'). 공연 이름에 주소·번호 꼴이 있어 변수 검사에 걸리면 이름 없이 만든다 */
export function broadcastVars(phase: BroadcastPhase, e: BroadcastEvent, o: MessageOptions): Vars {
  const kind = noticeKindOfPhase(phase);
  const url = `/events/${e.eventId}`;
  const make = (title: string): Vars => assertVars(kind, { ...textOf(phase, title, e, o), url });
  try {
    return make(e.title.replace(/\s+/g, ' ').trim().slice(0, 100));
  } catch (err) {
    if (!(err instanceof FanNotifyProblem)) throw err;
    return make('신청하신 공연');
  }
}

function textOf(phase: BroadcastPhase, title: string, e: BroadcastEvent, o: MessageOptions): { title: string; body: string } {
  const open = clockText(e.openAt);
  const lobby = lobbyOpensAt(e);
  const verify = o.verified ? '' : ' 본인확인을 마치면 들어갈 수 있습니다.';
  switch (phase) {
    case 'OPEN_EMAIL': {
      const changed = o.rescheduled ? '오픈 시각이 바뀌었습니다. ' : '';
      const early = o.verified ? '' : ' 휴대폰 본인확인을 미리 마쳐 두세요.';
      if (!e.lobbyShuffle) return { title: `[피켓] ${title} 예매가 ${dayText(e.openAt)}에 열립니다`, body: `${changed}판매는 ${open}에 시작합니다. 공연 상세에서 사람 확인을 미리 마쳐 두세요.${early}` };
      return {
        title: `[피켓] ${title} 대기실이 ${dayText(lobby)}에 열립니다`,
        body: `${changed}대기실은 ${clockText(lobby)}에 열리고, 판매는 ${open}에 시작합니다. 대기실 안에서는 순번이 랜덤으로 부여됩니다. 일찍 들어와도 유리하지 않습니다.${early}`,
      };
    }
    case 'OPEN_VERIFY_PUSH':
      return { title, body: `${e.lobbyShuffle ? `대기실은 ${clockText(lobby)}에` : `대기열은 ${open}에`} 열립니다. 휴대폰 본인확인을 마쳐야 들어갈 수 있습니다.` };
    case 'OPEN_LOBBY_PUSH':
      if (!hasLobby(e)) return { title, body: `${open} 정각에 대기열이 열립니다. 공연 상세에서 사람 확인을 미리 마쳐 두세요.${verify}` };
      return { title: `${title} 대기실이 열렸습니다`, body: `${open} 전까지 언제 들어오셔도 순서는 같습니다.${verify}` };
    case 'OPEN_DELAYED_PUSH':
      return { title: `${title} 오픈이 미뤄졌습니다`, body: `새 오픈은 ${dayText(e.openAt)}입니다.${e.lobbyShuffle ? ' 이미 대기실에 들어온 분의 추첨 자격은 그대로입니다.' : ''}` };
    case 'OPEN_DELAYED_EMAIL':
      return {
        title: `[피켓] ${title} 오픈이 ${dayText(e.openAt)}로 미뤄졌습니다`,
        body: `신청하신 회차의 새 오픈은 ${dayText(e.openAt)}입니다. 오픈 알림은 새 시각에 맞춰 다시 보냅니다.${e.lobbyShuffle ? ` 대기실은 ${clockText(lobby)}에 열립니다. 이미 대기실에 들어온 분의 추첨 자격은 그대로입니다.` : ''}`,
      };
    case 'EXTRA_OPEN_EMAIL':
      return {
        title: `[피켓] ${title} 추가 오픈은 ${extraOpenText(e)}입니다`,
        body: `신청하신 ${dayText(e.startsAt)} 회차의 좌석이 ${extraOpenText(e)}에 더 열립니다. 그 전에는 새로 들어가지 못하고 모두 대기열에서 기다리다 정각에 들어갑니다.`,
      };
    case 'EXTRA_OPEN_PUSH':
      return { title: `${title} 추가 오픈`, body: `${extraOpenText(e)}에 좌석이 더 열립니다. 지금 대기열에서 기다릴 수 있습니다.` };
    case 'OPEN_CANCELLED_EMAIL':
      return { title: `[피켓] ${title} 회차가 취소되었습니다`, body: `신청하신 ${dayText(e.startsAt)} 회차는 취소되어 오픈하지 않습니다.` };
    case 'CANCEL_PUSH':
    case 'CANCEL_EMAIL': {
      const last = o.last ? ` 취소표 알림을 ${CANCEL_MAX_SENDS}번 보내 신청을 마쳤습니다. 계속 받으려면 다시 신청해 주세요.` : '';
      return { title: `${title} 취소표가 나왔습니다`, body: `${dayText(e.startsAt)} 회차에 좌석이 돌아왔습니다. 먼저 예매하는 분이 생기면 다시 매진될 수 있습니다.${last}` };
    }
  }
}

/** 낱건 작업의 중복 키 `{단계}:{회차}:{판}:{계정}:{채널}`(notify §4.2 '조각 처리') */
export const broadcastDedupKey = (b: { phase: BroadcastPhase; eventId: string; version: string }, accountId: string, channel: 'EMAIL' | 'WEB_PUSH' | 'SMS'): string => `${b.phase}:${b.eventId}:${b.version}:${accountId}:${channel}`;

/** 그 중복 키를 만든 발송. 대량 발송이 만든 작업이 아니면 null */
export function broadcastOfDedupKey(dedupKey: string): { phase: BroadcastPhase; eventId: string; version: string } | null {
  const m = /^(OPEN_EMAIL|OPEN_VERIFY_PUSH|OPEN_LOBBY_PUSH|OPEN_CANCELLED_EMAIL|OPEN_DELAYED_PUSH|OPEN_DELAYED_EMAIL|EXTRA_OPEN_EMAIL|EXTRA_OPEN_PUSH|CANCEL_PUSH|CANCEL_EMAIL):([0-9a-f-]{36}):([^:]+):/.exec(dedupKey);
  return m ? { phase: m[1] as BroadcastPhase, eventId: m[2]!, version: m[3]! } : null;
}
