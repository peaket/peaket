// 회차 하나의 대기열을 단순하게 흉내 낸 모형. HTTP도 MSW도 모른다.
// 진입한 차례대로 순번을 주고, serving(지금 부르는 번호)은 판매 중일 때만 queueRate로 나아간다
import { createHash, randomUUID } from 'node:crypto';
import { reject } from '../shared/rejection.ts';
import { numberOf, type QueueOptions } from './options.ts';
import { createVerification } from './verification.ts';

/** 대기 상태 파일 하나가 담는 번호 수 */
export const SEGMENT_SIZE = 1000;
/** 마지막 구간 뒤 이만큼보다 먼 구간 파일은 없다(queue-admission §4) */
const FAR_SEGMENTS = 100;
const BATCH_MS = 3000;
const LATE_SHUFFLE_MS = 43_000;
const SHUFFLE_MS = 3000;
const SALE_STATUS: Record<string, string> = { 'on-sale': 'ON_SALE', paused: 'PAUSED', 'all-held': 'ALL_HELD', 'sold-out': 'SOLD_OUT', ended: 'ENDED' };

export const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export type Schedule = { openAtMs: number; lobbyOpensAtMs: number | null };
type Place = { seq: number; soonShown: boolean };
type Entry = { preverifyToken: string; seq: number; ticket?: string; publishAt?: number };
/** verifying: 새로 받은 대기표가 추가 검증을 지나야 한다 */
export type Ticket = { queueTicket: string; seq: number; verifying: boolean };
type Deps = { now: () => number; options: QueueOptions; schedule: () => Schedule | null };

export type EventQueue = ReturnType<typeof createEventQueue>;

export function createEventQueue({ now, options, schedule }: Deps) {
  let nextSeq = 1001;
  let serving: number | undefined;
  let servedAt = now();
  /** 대기표나 로비 참가 토큰 → 자리(참가 토큰이 대기표 역할을 한다, queue-admission §2) */
  const places = new Map<string, Place>();
  /** 진입 요청 ID → 진입 */
  const entries = new Map<string, Entry>();
  const removed = new Set<string>();
  const happened = new Set<string>();
  let lobbyToken: string | undefined;
  let otherDeviceLeft = false;
  const verification = createVerification({ now, options });

  const saleStatus = () => SALE_STATUS[options.queue] ?? 'ON_SALE';

  /** 지금 부르는 번호까지 나아간다(일시정지·일시 매진·오픈 전에는 멈춤) */
  function advance() {
    const at = now();
    serving ??= nextSeq - 1 - numberOf(options, 'queueAhead');
    const openAt = schedule()?.openAtMs ?? 0;
    if (saleStatus() === 'ON_SALE' && at >= openAt) serving += (numberOf(options, 'queueRate') * (at - Math.max(servedAt, openAt))) / 1000;
    servedAt = at;
    return Math.max(0, Math.floor(serving));
  }

  return {
    verification,
    saleStatus,

    /** 이 까닭으로 처음 부르면 true. 한 번만 나는 혼잡·장애에 쓴다(다시 보내면 지나간다) */
    firstTime(reason: string) {
      if (happened.has(reason)) return false;
      happened.add(reason);
      return true;
    },

    /** 로비 참가 토큰. 다른 기기·다른 탭이 이미 받았으면 거절한다(pid당 1장) */
    joinLobby({ onOtherDevice, verify }: { onOtherDevice: boolean; verify: boolean }) {
      if ((onOtherDevice && !otherDeviceLeft) || lobbyToken) reject('already-waiting');
      advance();
      if (verify) verification.start('NETWORK');
      lobbyToken = `lt.${randomUUID()}`;
      places.set(lobbyToken, { seq: nextSeq++, soonShown: false });
      return lobbyToken;
    },

    /** 로비 참가 취소. 팬 쿠키로 부르므로 다른 기기의 참가 토큰도 취소한다(ADR-0060) */
    leaveLobby({ onOtherDevice }: { onOtherDevice: boolean }) {
      if (onOtherDevice && !otherDeviceLeft && !lobbyToken) {
        otherDeviceLeft = true;
        return;
      }
      if (!lobbyToken) return reject('not-found');
      places.delete(lobbyToken);
      removed.add(lobbyToken);
      lobbyToken = undefined;
    },

    /** 셔플 결과 파일 하나(SHA-256(참가 토큰) → 순번). 게시 전이면 undefined */
    shuffleResults(prefix: string): Record<string, number> | undefined {
      if (!this.shufflePublished()) return undefined;
      const results: Record<string, number> = { [sha256Hex(`decoy-${prefix}`)]: 1 };
      // missing이면 다른 기기에서 취소된 것처럼 내 토큰을 뺀다
      const mine = lobbyToken && options.queueShuffle !== 'missing' ? sha256Hex(lobbyToken) : undefined;
      if (mine?.startsWith(prefix)) results[mine] = places.get(lobbyToken!)!.seq;
      return results;
    },
    shufflePublished() {
      const open = schedule()?.openAtMs;
      if (open === undefined || options.queueShuffle === 'never') return false;
      return now() >= open + (options.queueShuffle === 'late' ? LATE_SHUFFLE_MS : SHUFFLE_MS);
    },

    /** 진입. 같은 요청 ID로 다시 오면 같은 순번을 준다. batching이면 3초 뒤 결과 파일로 순번을 알린다 */
    enter({ requestId, preverifyToken, batching, verify }: { requestId: string; preverifyToken: string; batching: boolean; verify: boolean }): Ticket | { publishAt: number; resultPrefix: string } {
      advance();
      const known = entries.get(requestId);
      if (known?.ticket) return { queueTicket: known.ticket, seq: known.seq, verifying: false };

      const entry: Entry = known ?? { preverifyToken, seq: nextSeq++, ...(batching ? { publishAt: now() + BATCH_MS } : {}) };
      entries.set(requestId, entry);
      if (entry.publishAt !== undefined && now() < entry.publishAt) return { publishAt: entry.publishAt, resultPrefix: sha256Hex(entry.preverifyToken).slice(0, 3) };

      entry.ticket = `qt.${randomUUID()}`;
      places.set(entry.ticket, { seq: entry.seq, soonShown: false });
      if (verify) verification.start('RAPID_REQUESTS');
      return { queueTicket: entry.ticket, seq: entry.seq, verifying: verify };
    },

    /** 대기 취소 */
    leave() {
      for (const token of places.keys()) removed.add(token);
      places.clear();
      entries.clear();
      lobbyToken = undefined;
    },

    /** 묶음 결과 파일 하나(SHA-256(사전 검증 토큰) → 순번) */
    batchResults(prefix: string): Record<string, number> {
      const published = [...entries.values()].filter((entry) => entry.publishAt !== undefined && now() >= entry.publishAt);
      return Object.fromEntries(published.map((entry): [string, number] => [sha256Hex(entry.preverifyToken), entry.seq]).filter(([hash]) => hash.startsWith(prefix)));
    },

    /** 대기 상태 파일에 실을 번호들 */
    segment(index: number) {
      const servingNow = advance();
      const lastSegment = Math.floor(Math.max(0, nextSeq - 2) / SEGMENT_SIZE);
      if (index > lastSegment + FAR_SEGMENTS) reject('queue-not-found');
      return { serving: servingNow, removedBitmap: removedBitmap(index, servingNow, numberOf(options, 'queueRemoved')) };
    },

    lastSeq: () => Math.max(1, nextSeq - 1),

    /** 입장 확정을 부른 대기표의 자리 */
    placeOf(token: string) {
      if (removed.has(token)) reject('queue-ticket-removed');
      return places.get(token) ?? reject('queue-ticket-invalid');
    },

    /** 차례가 올 때까지 남은 밀리초(1초~1분). 차례면 0 */
    waitMs(place: Place) {
      const left = place.seq - advance();
      if (left <= 0) return 0;
      const rate = Math.max(numberOf(options, 'queueRate'), 0.001);
      return Math.min(60_000, Math.max(1000, Math.ceil((left / rate) * 1000)));
    },
  };
}

/** 빠진 번호의 비트맵(125바이트): 이 구간에서 아직 부르지 않은 첫 번호부터 count개 */
function removedBitmap(segment: number, serving: number, count: number) {
  const bitmap = Buffer.alloc(SEGMENT_SIZE / 8);
  const firstOfSegment = segment * SEGMENT_SIZE + 1;
  const from = Math.max(serving + 1, firstOfSegment) - firstOfSegment;
  for (let bit = from; bit < Math.min(from + count, SEGMENT_SIZE); bit++) bitmap[bit >> 3]! |= 0x80 >> (bit & 7);
  return bitmap.toString('base64');
}

