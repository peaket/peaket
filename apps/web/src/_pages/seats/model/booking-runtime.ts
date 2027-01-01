// 좌석 고르기·홀드의 실행부(docs/frontend.md §3.6·§4.2.2, ADR-0225). 예매 흐름 기계에 서명한 요청의 결과를 넣고 지도 선택과 맞춘다. 화면에서 늦게 가져온다(첫 JS 예산, §5.8).
import { ApiError, FAN_OPERATIONS as OPERATIONS, retryDelayMs, type ApiClient, type Operation } from '@peaket/api-client';
import { PurchaseKeyError, type PurchaseSigner } from '@peaket/api-client/purchase';
import { createActor } from 'xstate';
import { behaviorForHold, bookingMachine, holdIdempotencyKey, holdOutcome, type BookingEvent, type BookingNotice, type FirstHoldBehavior, type SeatPick } from './booking-machine';

export interface HeldSeat {
  seatId: string;
  label: string;
  tierId: string;
  tierName?: string;
  price: number;
  /** 시야 제한 좌석에만 있다(ADR-0720) */
  restrictedView?: boolean;
}

export interface HoldResult {
  holdId: string;
  seatIds: string[];
  expiresAt: string;
  extendable?: boolean;
  seats?: HeldSeat[];
  totalAmount?: number;
  assignResult?: string;
  /** 서버가 알려 준 예매 세션 TTL 만료 시각(ISO). 연장·결제 진입 3분이 반영된다 */
  sessionExpiresAt?: string;
  /** 시간이 흐르지 않는다(결제 정지로 멈췄거나 결제 접수 뒤 묶였다). 타이머로 만료 처리하지 않는다(ADR-0254) */
  frozen?: boolean;
}

export interface HeldState extends HoldResult {
  /** 마감(받은 때 시계 + 서버 시각 기준 남은 시간). 단조 시계는 기기 절전 중 멈출 수 있어 벽시계도 함께 본다 */
  deadlineMono: number;
  deadlineWall: number;
  /** 멈춘 동안 보여 줄 남은 시간 */
  frozenLeftMs?: number;
}

/** choose: 희망 조건이 없어 보내지 않았다. wish-error: 서버가 조건을 거절했다(400·422, 지금 팔지 않는 등급) */
export type AutoFailure = 'choose' | 'unavailable' | 'no-match' | 'wish-error';

export interface Wish {
  firstTierId: string;
  secondTierId?: string;
  count: number;
  wheelchair: boolean;
  allowSplit: boolean;
}

export interface BookingDeps {
  eventId: string;
  session: PurchaseSigner;
  client: ApiClient;
  /** 지도의 고른 표시를 뒤집는다(같은 메시지가 고르기·풀기) */
  toggleOnMap(seatIndex: number): void;
  refreshToken(): Promise<'ok' | 'rejected' | 'unavailable'>;
  limit: number;
  /** 첫 직접 선택 홀드에 실을 행동 요약(openapi BehaviorSummary). 없으면 싣지 않는다 */
  behaviorSummary?(): object | undefined;
  /** 홀드를 저장한다(결제 화면이 읽는다) */
  saveHold(h: HoldResult): void;
  /** 저장한 홀드를 지운다(만료·나가기) */
  clearHold(): void;
  /** 시험에서 바꾼다 */
  now?: () => number;
  /** 시험에서 바꾼다(벽시계) */
  wall?: () => number;
  /** 시험에서 바꾼다(다시 보내기 전 기다림) */
  sleep?: (ms: number) => Promise<void>;
  /** 시험에서 바꾼다(기다림을 퍼뜨리는 0~1 난수) */
  random?: () => number;
  /** 입장 토큰(다시 읽기 GET의 머리) */
  admissionToken: string;
  /** 저장한 홀드 ID(없으면 undefined) */
  savedHoldId(): string | undefined;
  /** 저장한 홀드의 좌석 ID(첫 그림 전에 내 좌석으로 표시한다) */
  savedHoldSeatIds?(): readonly string[];
  /** 지도에 내 좌석 표시를 켜거나 끈다(새로고침으로 복원한 좌석) */
  setMineOnMap(seatIds: readonly string[], on: boolean): void;
  /** 방금 놓은 좌석을 지도에 알린다 */
  markReleasedOnMap(seats: readonly { seatId: string; untilMs: number }[]): void;
  /** 경합에서 진 좌석(409 seat-already-held)의 구역을 지도가 바로 다시 받게 한다. 지도가 옛 상태라는 신호다(ADR-0514) */
  refreshSeatsOnMap(seatIds: readonly string[]): void;
}

/** 방금 놓은 좌석을 다시 고를 수 있을 때까지(서버와 같은 30초 [가정], docs/frontend.md §4.2.2 6행) */
export const REHOLD_WAIT_MS = 30_000;
/** 다시 읽기를 일시 오류 뒤 다시 하는 횟수와 간격 [가정] */
const RESTORE_RETRIES = 3;
const RESTORE_RETRY_MS = 2_000;
/** 좌석 바꾸기를 다시 보내려고 기다리는 한도 [가정]. 넘으면 다시 보내지 않는다(ADR-0511) */
const AMEND_RESEND_WAIT_MAX_MS = 10_000;

const holdOp = OPERATIONS.createEventHold as Operation;
const leaveOp = OPERATIONS.deleteEventPurchaseSession as Operation;
const readOp = OPERATIONS.getHold as Operation;
const releaseOp = OPERATIONS.deleteHold as Operation;
const extendOp = OPERATIONS.createHoldExtension as Operation;
const amendOp = OPERATIONS.updateHoldSeats as Operation;

type Problem = Parameters<typeof holdOutcome>[0];
const problemOf = (e: unknown): Problem => (e instanceof ApiError ? { status: e.status, type: e.type, extensions: e.extensions } : {});

/** 응답의 서버 시각과 만료로 남은 시간(기기 시계가 틀려도 맞는다). Date가 없으면 기기 시계 */
export function remainingMs(expiresAt: string, serverDate: string | null, nowMs: number): number {
  const server = serverDate ? Date.parse(serverDate) : Number.NaN;
  return Date.parse(expiresAt) - (Number.isFinite(server) ? server : nowMs);
}

/**
 * 좌석 고르기·홀드 실행부. XState 기계(bookingMachine)에 사건을 넣고, 서명한 API 요청·좌석 지도 표시·저장소를 잇는다.
 * 화면은 actor의 상태를 구독하고 pick·hold·extend·release·restore 같은 메서드를 부른다. 응답을 잃은 홀드는 같은 멱등 키로
 * 먼저 확인해 중복 홀드를 만들지 않는다.
 */
export function createBooking(d: BookingDeps) {
  const actor = createActor(bookingMachine, { input: { limit: d.limit } }).start();
  const indexes = new Map<string, number>();
  let idem: { key: string; seats: string } | null = null;
  let held: HeldState | null = null;
  let firstBehavior: FirstHoldBehavior | null = null;
  let autoFailure: AutoFailure | null = null;
  /** 응답을 잃은 홀드 요청(서버에 닿았을 수 있다). 다른 좌석을 잡기 전에 같은 키로 먼저 확인한다 */
  let unconfirmed: { key: string; seats: string; body: { seatIds: string[]; behavior?: object } } | null = null;
  /** 서버가 처리했는지 모른 채 끝난 바꾸기. 같은 홀드의 다음 동작 앞에 같은 본문으로 먼저 보내 맞춘다(ADR-0511) */
  let unsettled: { holdId: string; add: readonly string[]; remove: readonly string[] } | null = null;
  let restoring = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((f) => f());
  const mono = d.now ?? (() => performance.now());
  const wall = d.wall ?? (() => Date.now());
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((f) => setTimeout(f, ms)));
  const random = d.random ?? (() => Math.random());
  /** 방금 놓은 좌석 → 다시 고를 수 있는 시각 */
  const released = new Map<string, number>();
  /** 만료·해제·복원·세션 종료 때 늘려 이전 제안 요청의 늦은 응답을 버린다 */
  let generation = 0;
  let leaving: Promise<void> | null = null;
  let syncPromise: Promise<void> | null = null;
  let kickRequested = false;
  /** 바꾸는 중에 연장을 누른 홀드. 바꾸기가 끝나면 한 번 보낸다(ADR-0513) */
  let extendLater: string | null = null;

  /** 만료·그만두기·떠남: 도는 차례와 미뤄 둔 일을 모두 끝낸다 */
  const stopTurns = () => {
    generation += 1;
    kickRequested = false;
    extendLater = null;
  };

  /** 지금 이 홀드로 시작하는 요청이 아직 유효한지 보는 함수. 기다린 뒤 거짓이면 답을 버리고 다시 보내지 않는다 */
  const liveHold = (holdId: string) => {
    const gen = generation;
    return () => gen === generation && held?.holdId === holdId && actor.getSnapshot().value !== 'ended';
  };

  /** 응답 하나를 held 값으로 */
  const heldOf = (data: HoldResult, serverDate: string | null): HeldState => {
    const left = remainingMs(data.expiresAt, serverDate, wall());
    return { ...data, deadlineMono: mono() + left, deadlineWall: wall() + left, ...(data.frozen ? { frozenLeftMs: left } : {}) };
  };

  /** 놓은 좌석을 표시한다(서버의 다시 잡기 대기와 같은 30초) */
  const remember = (seatIds: readonly string[], untilMs: number) => {
    for (const id of seatIds) released.set(id, untilMs);
    d.markReleasedOnMap(seatIds.map((seatId) => ({ seatId, untilMs })));
  };

  /** 응답 홀드의 좌석을 화면 선택 모양으로 바꾼다 */
  const picksOfHold = (data: HoldResult, fallback: readonly SeatPick[]): SeatPick[] => {
    const seats = new Map((data.seats ?? []).map((s) => [s.seatId, s]));
    const ids = data.seatIds?.length > 0 ? data.seatIds : (data.seats ?? []).map((s) => s.seatId);
    return ids.map((seatId) => {
      const s = seats.get(seatId);
      const prev = fallback.find((p) => p.seatId === seatId);
      const restrictedView = s?.restrictedView ?? prev?.restrictedView;
      return { seatId, label: s?.label ?? prev?.label ?? seatId, tier: s?.tierId ?? prev?.tier ?? null, ...(restrictedView ? { restrictedView } : {}) };
    });
  };

  const sameSeatIds = (a: readonly string[], b: readonly string[]): boolean => {
    if (a.length !== b.length) return false;
    const set = new Set(a);
    return b.every((id) => set.has(id));
  };

  const mapOn = (seatId: string) => {
    const i = indexes.get(seatId);
    if (i !== undefined) d.toggleOnMap(i);
    else d.setMineOnMap([seatId], true);
  };

  const mapOff = (seatId: string) => {
    const i = indexes.get(seatId);
    if (i !== undefined) d.toggleOnMap(i);
    else d.setMineOnMap([seatId], false);
  };

  /** 고른 좌석 가운데 이 좌석들을 선택과 지도에서 뺀다 */
  const unpick = (seatIds: readonly string[]) => {
    for (const seat of actor.getSnapshot().context.picks.filter((p) => seatIds.includes(p.seatId))) {
      mapOff(seat.seatId);
      actor.send({ type: 'TOGGLE', seat });
    }
  };

  /** 화면이 지금 낙관적으로 선택한 좌석 표시만 지운다 */
  const clearSelectedMap = () => {
    for (const seatId of [...new Set(actor.getSnapshot().context.picks.map((p) => p.seatId))]) mapOff(seatId);
  };

  /**
   * 확정 좌석과 화면 선택의 차이를 메워 지도를 서버 상태와 맞춘다. 다시 켜는 좌석은 뒤집지 않고 내 좌석으로 켠다:
   * 내 홀드도 서버 변경분에는 '다른 분 선택'으로 와서, 지도가 그 좌석의 뒤집기를 무시한다
   */
  const revertMap = (confirmedPicks: readonly SeatPick[]) => {
    const desired = actor.getSnapshot().context.picks;
    const desiredIds = new Set(desired.map((p) => p.seatId));
    const confirmedIds = new Set(confirmedPicks.map((p) => p.seatId));
    for (const p of desired) if (!confirmedIds.has(p.seatId)) mapOff(p.seatId);
    const relit = confirmedPicks.map((p) => p.seatId).filter((id) => !desiredIds.has(id));
    if (relit.length > 0) d.setMineOnMap(relit, true);
  };

  /** 바꾸기·해제가 실패했다: 화면과 지도를 확정 좌석으로 되돌리고 까닭을 알린다 */
  const rollBack = (notice: BookingNotice): 'done' => {
    revertMap(actor.getSnapshot().context.heldPicks);
    actor.send({ type: 'AMEND_FAILED', notice });
    return 'done';
  };

  const applyServerHold = (data: HoldResult, date: string | null) => {
    held = heldOf(data, date);
    idem = null;
    unconfirmed = null;
    d.saveHold(data);
  };

  /**
   * 연장하거나 다시 읽은 답을 지금 홀드에 넣는다. 좌석이 확정 좌석과 다르면 만료·연장 여부·멈춤만 받는다:
   * 옛 답이거나 아직 맞추지 못한 바꾸기의 결과라서, 좌석은 바꾸기의 답으로만 고친다
   */
  const renewHeld = (data: HoldResult, date: string | null): HoldResult => {
    const next = held && !sameSeatIds(data.seatIds, held.seatIds) ? { ...data, seatIds: held.seatIds, seats: held.seats, totalAmount: held.totalAmount } : data;
    held = heldOf(next, date);
    return next;
  };

  /** 끝난 홀드를 비운다. 복원한 홀드는 indexes가 비어 있어 좌석 ID로 지도를 맞춘다 */
  const dropHeld = (seatIds: readonly string[]) => {
    if (indexes.size === 0 && seatIds.length > 0) d.setMineOnMap(seatIds, false);
    held = null;
    idem = null;
    unconfirmed = null;
    d.clearHold();
  };

  /** 서명한 요청 하나. 이름 없는 401이면 한 번 갱신하고, 그사이 끝나지 않았으면(live) 다시 보낸다 */
  async function signed(op: Operation, params: Record<string, string>, live: () => boolean): Promise<{ data: unknown; headers: Headers } | { problem: Problem } | 'ended'> {
    let refreshed = false;
    for (;;) {
      try {
        return await d.client.send(op, { params, purchase: d.session });
      } catch (e) {
        if (e instanceof PurchaseKeyError) return e.reason === 'storage' ? { problem: {} } : 'ended';
        const p = problemOf(e);
        const out = holdOutcome(p);
        if (out.type === 'REFRESH' && !refreshed) {
          refreshed = true;
          const r = await d.refreshToken();
          // 갱신의 일시 장애는 세션 끝이 아니다(M7)
          if (r === 'rejected') return 'ended';
          if (r !== 'ok' || !live()) return { problem: {} };
          continue;
        }
        // 이름 있는 401·403은 구매 세션 끝이다(M7)
        if (out.type === 'SESSION_ENDED' || out.type === 'REFRESH') return 'ended';
        return { problem: p };
      }
    }
  }

  /** GET 홀드(서명 없음). 'gone' = 없음·끝남, 'ended' = 구매 세션 끝, 'failed' = 잠시 뒤 다시 */
  async function readHold(holdId: string, live: () => boolean): Promise<{ data: HoldResult; date: string | null } | 'gone' | 'ended' | 'failed'> {
    let refreshed = false;
    for (;;) {
      try {
        const r = await d.client.send<HoldResult>(readOp, { params: { holdId }, headers: { 'X-Admission-Token': d.admissionToken } });
        return { data: r.data, date: r.headers.get('date') };
      } catch (e) {
        const p = problemOf(e);
        if (p.status === 404) return 'gone';
        if (p.status === 401 || p.status === 403) {
          if (holdOutcome(p).type === 'REFRESH' && !refreshed) {
            refreshed = true;
            const r = await d.refreshToken();
            if (r === 'ok' && live()) continue;
            return r === 'rejected' ? 'ended' : 'failed';
          }
          return 'ended';
        }
        return 'failed';
      }
    }
  }

  /** 지도에 고른 표시를 지운다(경합 패배·홀드 만료) */
  const clearMap = () => {
    clearSelectedMap();
    indexes.clear();
  };

  const send = (e: BookingEvent) => {
    if (
      e.type === 'HOLD_LOST' ||
      e.type === 'HOLD_RECENT' ||
      e.type === 'EXPIRED' ||
      e.type === 'HOLD_LIMIT' ||
      e.type === 'HOLD_DENIED' ||
      e.type === 'HOLD_FAILED' ||
      e.type === 'HOLD_PAUSED' ||
      e.type === 'HOLD_SALE_ENDED'
    ) {
      clearSelectedMap();
    }
    actor.send(e);
  };

  /** 자동 배정 홀드 요청 하나(고른 좌석 없이 희망 조건으로 첫 홀드를 보낸다) */
  async function request(body: object, idempotencyKey: string, gen: number): Promise<void> {
    let refreshed = false;
    for (;;) {
      try {
        const r = await d.client.send<HoldResult>(holdOp, { params: { eventId: d.eventId }, body, idempotencyKey, purchase: d.session });
        if (gen !== generation) return;
        applyServerHold(r.data, r.headers.get('date'));
        actor.send({ type: 'HOLD_OK', hold: r.data });
        return;
      } catch (e) {
        if (gen !== generation) return;
        if (e instanceof PurchaseKeyError) return send({ type: e.reason === 'storage' ? 'HOLD_FAILED' : 'SESSION_ENDED' });
        const problem = problemOf(e);
        const out = holdOutcome(problem);
        if (out.type === 'HOLD_RECENT') remember(out.seats, (out.availableAt && Date.parse(out.availableAt)) || wall() + REHOLD_WAIT_MS);
        if (out.type !== 'REFRESH') {
          if ((body as { auto?: unknown }).auto) autoFailure = autoFailureOf(problemOf(e));
          return send(out);
        }
        if (refreshed) return send({ type: 'SESSION_ENDED' });
        refreshed = true;
        const r2 = await d.refreshToken();
        if (gen !== generation) return;
        if (r2 !== 'ok') return send({ type: r2 === 'rejected' ? 'SESSION_ENDED' : 'HOLD_FAILED' });
      }
    }
  }

  const isHoldData = (v: unknown): v is HoldResult =>
    typeof v === 'object' && v !== null && typeof (v as { holdId?: unknown }).holdId === 'string' && Array.isArray((v as { seatIds?: unknown }).seatIds);

  async function requestCreate(body: { seatIds: string[]; behavior?: object }, key: string, picksAtStart: readonly SeatPick[], gen: number): Promise<'again' | 'done' | 'stop'> {
    let refreshed = false;
    for (;;) {
      try {
        const r = await d.client.send<HoldResult>(holdOp, { params: { eventId: d.eventId }, body, idempotencyKey: key, purchase: d.session });
        if (gen !== generation) return 'stop';
        applyServerHold(r.data, r.headers.get('date'));
        const newPicks = picksOfHold(r.data, picksAtStart);
        const now = actor.getSnapshot();
        if (now.value !== 'holding' && now.value !== 'amending') return 'stop';
        if (sameSeatIds(now.context.picks.map((p) => p.seatId), newPicks.map((p) => p.seatId))) {
          actor.send({ type: 'HOLD_OK', hold: r.data, picks: newPicks });
          return 'done';
        }
        actor.send({ type: 'HOLD_MORE', hold: r.data, heldPicks: newPicks });
        return 'again';
      } catch (e) {
        if (gen !== generation) return 'stop';
        if (e instanceof PurchaseKeyError) {
          send({ type: e.reason === 'storage' ? 'HOLD_FAILED' : 'SESSION_ENDED' });
          return 'done';
        }
        const problem = problemOf(e);
        // 답을 받지 못했다: 서버에 닿았을 수 있어 기억한다(답이 있으면 끝난 요청이다, L13)
        unconfirmed = problem.status === undefined && body.seatIds ? { key, seats: [...body.seatIds].sort().join(','), body } : null;
        const out = holdOutcome(problem);
        if (out.type === 'HOLD_RECENT') remember(out.seats, (out.availableAt && Date.parse(out.availableAt)) || wall() + REHOLD_WAIT_MS);
        if (out.type !== 'REFRESH') {
          send(out);
          if (out.type === 'HOLD_LOST') d.refreshSeatsOnMap(body.seatIds);
          return 'done';
        }
        if (refreshed) {
          send({ type: 'SESSION_ENDED' });
          return 'done';
        }
        refreshed = true;
        const r2 = await d.refreshToken();
        if (gen !== generation) return 'stop';
        if (r2 !== 'ok') {
          send({ type: r2 === 'rejected' ? 'SESSION_ENDED' : 'HOLD_FAILED' });
          return 'done';
        }
      }
    }
  }

  async function createConfirmed(picksAtStart: readonly SeatPick[], gen: number): Promise<'again' | 'done' | 'stop'> {
    if (gen !== generation) return 'stop';
    if (actor.getSnapshot().value === 'selecting') actor.send({ type: 'HOLD' });
    const s = actor.getSnapshot();
    if (s.value !== 'holding' && s.value !== 'amending') return 'stop';
    const seatIds = picksAtStart.map((p) => p.seatId).sort();
    if (seatIds.length === 0) return 'stop';
    // 앞 요청의 답을 잃었고 좌석이 달라졌으면, 서버에 잡혔는지 같은 키로 먼저 확인한다(잡혔으면 그 홀드를 잇는다, L13)
    if (unconfirmed && unconfirmed.seats !== seatIds.join(',')) {
      const prior = unconfirmed;
      try {
        const r = await d.client.send<HoldResult>(holdOp, { params: { eventId: d.eventId }, body: prior.body, idempotencyKey: prior.key, purchase: d.session });
        if (gen !== generation) return 'stop';
        unconfirmed = null;
        applyServerHold(r.data, r.headers.get('date'));
        d.setMineOnMap(r.data.seatIds, true);
        const newPicks = picksOfHold(r.data, picksAtStart);
        const now = actor.getSnapshot();
        if (now.value !== 'holding' && now.value !== 'amending') return 'stop';
        if (sameSeatIds(now.context.picks.map((p) => p.seatId), newPicks.map((p) => p.seatId))) {
          actor.send({ type: 'HOLD_OK', hold: r.data, picks: newPicks });
          return 'done';
        }
        actor.send({ type: 'HOLD_MORE', hold: r.data, heldPicks: newPicks });
        return 'again';
      } catch (e) {
        if (gen !== generation) return 'stop';
        if (problemOf(e).status === undefined) {
          send({ type: e instanceof PurchaseKeyError && e.reason !== 'storage' ? 'SESSION_ENDED' : 'HOLD_FAILED' });
          return 'done';
        }
        // 답이 왔다: 앞 요청은 잡지 못했다. 새 좌석으로 잇는다
        unconfirmed = null;
        if (holdOutcome(problemOf(e)).type === 'HOLD_LOST') d.refreshSeatsOnMap(prior.body.seatIds);
      }
    }
    idem = holdIdempotencyKey(idem, seatIds, () => crypto.randomUUID());
    const b = behaviorForHold(firstBehavior, idem.key, () => d.behaviorSummary?.());
    firstBehavior = b.first;
    return requestCreate({ seatIds, ...(b.behavior ? { behavior: b.behavior } : {}) }, idem.key, picksAtStart, gen);
  }

  type PatchOutcome =
    /** reread: 바꾸기의 답이 아니라 다시 읽은 홀드다 */
    | { kind: 'ok'; data: HoldResult; date: string | null; reread?: boolean }
    | { kind: 'released' }
    | { kind: 'ended' }
    | { kind: 'problem'; problem: Problem }
    /** 끝난 답(성공·4xx)을 듣지 못해 서버가 바꿨는지 모른다. paused = 판매 일시정지(423)로 끝났다 */
    | { kind: 'unanswered'; paused?: boolean };

  /** settling: 앞 차례에 끝난 답을 듣지 못한 바꾸기를 다시 보내 맞춘다 */
  async function patchHold(holdId: string, add: readonly string[], remove: readonly string[], live: () => boolean, settling: boolean): Promise<PatchOutcome> {
    let refreshed = false;
    let ambiguousRetried = false;
    let resent = false;
    /** 이 바꾸기를 서버가 이미 처리했을 수 있다 */
    let unsure = settling;
    const withoutAnswer = (problem: Problem): PatchOutcome => (unsure ? { kind: 'unanswered' } : { kind: 'problem', problem });
    const body = { ...(add.length > 0 ? { add } : {}), ...(remove.length > 0 ? { remove } : {}) };
    // 기다리는 사이 홀드가 끝났으면 더 보내지 않는다
    while (live()) {
      try {
        const r = (await d.client.send(amendOp, { params: { holdId }, body, purchase: d.session })) as unknown as { data?: unknown; headers: Headers };
        if (!isHoldData(r.data)) return { kind: 'released' };
        return { kind: 'ok', data: r.data, date: r.headers.get('date') };
      } catch (e) {
        if (e instanceof PurchaseKeyError) return e.reason === 'storage' ? withoutAnswer({}) : { kind: 'ended' };
        const p = problemOf(e);
        if (p.status === undefined) {
          unsure = true;
          if (ambiguousRetried) return { kind: 'unanswered' };
          ambiguousRetried = true;
          continue;
        }
        if (e instanceof ApiError && e.status >= 500) {
          // 까닭을 가르지 않고 처리됐는지 모르는 답으로 본다. 503·504만 한 번 다시 보낸다(ADR-0511)
          unsure = true;
          if (resent || (e.status !== 503 && e.status !== 504)) return { kind: 'unanswered' };
          const waitMs = retryDelayMs({ retryAfterHeader: e.retryAfter, dateHeader: e.date, body: e.body, attempt: 0, random, nowMs: wall() });
          if (waitMs > AMEND_RESEND_WAIT_MAX_MS) return { kind: 'unanswered' };
          resent = true;
          // send가 끝난 뒤라 구매 세션 잠금 밖이다(다른 탭의 서명 요청을 막지 않는다)
          await sleep(waitMs);
          continue;
        }
        // 서버가 좌석을 보기 전의 거절이라 앞서 보낸 것이 어떻게 됐는지는 아직 모른다
        if (p.status === 423 && unsure) return { kind: 'unanswered', paused: true };
        if (p.status === 401 && holdOutcome(p).type === 'REFRESH' && !refreshed) {
          refreshed = true;
          const rr = await d.refreshToken();
          if (rr === 'rejected') return { kind: 'ended' };
          if (rr === 'ok') continue;
          return withoutAnswer(p);
        }
        if (p.status === 401) return { kind: 'ended' };
        if (p.status === 403) return p.type === 'sale-policy-denied' ? { kind: 'problem', problem: p } : { kind: 'ended' };
        return { kind: 'problem', problem: p };
      }
    }
    return { kind: 'unanswered' };
  }

  async function amendConfirmed(picksAtStart: readonly SeatPick[], gen: number): Promise<'again' | 'done' | 'stop'> {
    if (gen !== generation) return 'stop';
    const snap = actor.getSnapshot();
    if (snap.value === 'held' || snap.value === 'holding') actor.send({ type: 'AMEND' });
    if (actor.getSnapshot().value !== 'amending') return 'stop';
    const h = held;
    if (!h) return 'stop';
    const desiredIds = picksAtStart.map((p) => p.seatId).sort();
    const currentSet = new Set(h.seatIds);
    const desiredSet = new Set(desiredIds);
    const settling = unsettled?.holdId === h.holdId ? unsettled : null;
    const add = settling?.add ?? desiredIds.filter((id) => !currentSet.has(id));
    const remove = settling?.remove ?? h.seatIds.filter((id) => !desiredSet.has(id)).sort();
    if (add.length === 0 && remove.length === 0) {
      const newPicks = picksOfHold(h, picksAtStart);
      const now = actor.getSnapshot();
      if (now.value === 'amending') actor.send({ type: 'AMEND_OK', hold: h, picks: newPicks });
      return 'done';
    }
    const live = liveHold(h.holdId);
    let res = await patchHold(h.holdId, add, remove, live, settling !== null);
    if (!live()) return 'stop';
    if (res.kind === 'unanswered') {
      const again = await readHold(h.holdId, live);
      if (!live()) return 'stop';
      if (again === 'failed') {
        unsettled = { holdId: h.holdId, add, remove };
        // 해제는 판매 정지 중에도 된다
        if (res.paused && actor.getSnapshot().context.picks.length === 0) return deleteConfirmed(gen);
        return rollBack({ kind: 'error' });
      }
      if (again === 'ended') res = { kind: 'ended' };
      else if (again === 'gone') res = { kind: 'problem', problem: { status: 404 } };
      else res = { kind: 'ok', ...again, reread: true };
    }
    unsettled = null;
    if (res.kind === 'ended') {
      actor.send({ type: 'SESSION_ENDED' });
      return 'done';
    }
    if (res.kind === 'released') {
      const nowDesired = actor.getSnapshot().context.picks;
      remember(h.seatIds, wall() + REHOLD_WAIT_MS);
      held = null;
      idem = null;
      unconfirmed = null;
      d.clearHold();
      if (nowDesired.length === 0) {
        send({ type: 'RELEASED' });
        return 'done';
      }
      actor.send({ type: 'RELEASED_CONTINUE', picks: nowDesired });
      return 'again';
    }
    if (res.kind === 'ok') {
      const newPicks = picksOfHold(res.data, picksAtStart);
      const newIds = res.data.seatIds ?? newPicks.map((p) => p.seatId);
      // 서버가 바꾼 좌석을 돌려주지 않았다: 같은 요청을 무한히 다시 보내지 않고 롤백한다
      if (!settling && !res.reread && sameSeatIds(newIds, h.seatIds) && !sameSeatIds(newIds, desiredIds)) return rollBack({ kind: 'error' });
      applyServerHold(res.data, res.date);
      const removedIds = h.seatIds.filter((id) => !newIds.includes(id));
      if (removedIds.length > 0) remember(removedIds, wall() + REHOLD_WAIT_MS);
      const pickedIds = () => actor.getSnapshot().context.picks.map((p) => p.seatId);
      // 다시 읽은 좌석이 선택과 다른데 그사이 선택이 그대로면 되돌린다: 이어 보내면 같은 차이를 끝없이 보내게 된다. 전체 해제는 DELETE로 잇는다
      const giveUp = res.reread && desiredIds.length > 0 && sameSeatIds(pickedIds(), desiredIds) && !sameSeatIds(newIds, desiredIds);
      // 앞에서 뺀 좌석은 되돌리며 다시 보였을 뿐이다. 선택에 두면 다시 잡기 대기(30초)에 걸려 새로 누른 좌석까지 거절된다
      if (settling && !giveUp) unpick(removedIds);
      const state = actor.getSnapshot().value;
      if (state !== 'holding' && state !== 'amending') return 'stop';
      if (sameSeatIds(pickedIds(), newIds)) {
        actor.send({ type: 'AMEND_OK', hold: res.data, picks: newPicks });
        return 'done';
      }
      actor.send({ type: 'AMEND_MORE', hold: res.data, heldPicks: newPicks });
      return giveUp ? rollBack({ kind: 'error' }) : 'again';
    }
    const p = res.problem;
    if (p.status === 404) {
      remember(h.seatIds, wall() + REHOLD_WAIT_MS);
      clearSelectedMap();
      dropHeld(h.seatIds);
      send({ type: 'HOLD_GONE' });
      return 'done';
    }
    if (settling) {
      // 앞 바꾸기가 거절됐을 뿐 지금 누른 것의 답이 아니다: 안내 없이 새 차이로 잇는다
      if (holdOutcome(p).type === 'HOLD_LOST') d.refreshSeatsOnMap(add);
      return 'again';
    }
    // 세션 끝은 patchHold가 'ended'로 이미 갈랐다. 여기 오는 401(갱신의 일시 장애)과 403(판매 정책)은 홀드가 살아 있다
    let notice: BookingNotice = { kind: 'error' };
    if (p.status === 409 && p.type === 'hold-in-payment') {
      notice = { kind: 'in-payment' };
    } else {
      const out = holdOutcome(p);
      if (out.type === 'HOLD_LOST') {
        notice = { kind: 'lost', suggested: out.suggested };
        // 이미 잡은 좌석은 지지 않았다. 더하려던 좌석만 다시 받는다
        d.refreshSeatsOnMap(add);
      } else if (out.type === 'HOLD_RECENT') {
        const until = (out.availableAt && Date.parse(out.availableAt)) || wall() + REHOLD_WAIT_MS;
        remember(out.seats, until);
        notice = { kind: 'recent', seats: out.seats, ...(out.availableAt ? { availableAt: out.availableAt } : {}) };
      } else if (out.type === 'HOLD_LIMIT') notice = { kind: 'limit' };
      else if (out.type === 'HOLD_DENIED') notice = { kind: 'sale-policy', ...(out.reason ? { reason: out.reason } : {}) };
    }
    return rollBack(notice);
  }

  async function deleteConfirmed(gen: number): Promise<'again' | 'done' | 'stop'> {
    if (gen !== generation) return 'stop';
    const snap = actor.getSnapshot();
    if (snap.value === 'held' || snap.value === 'holding') actor.send({ type: 'AMEND' });
    if (actor.getSnapshot().value !== 'amending') return 'stop';
    const h = held;
    if (!h) return 'stop';
    const live = liveHold(h.holdId);
    const r = await signed(releaseOp, { holdId: h.holdId }, live);
    if (!live()) return 'stop';
    if (r === 'ended') {
      actor.send({ type: 'SESSION_ENDED' });
      return 'done';
    }
    let p: Problem = {};
    let released: 'ok' | 'gone' | 'ended' | 'problem' = 'problem';
    if ('data' in r) released = 'ok';
    else {
      p = r.problem;
      if (p.status === 404) released = 'gone';
      else if (p.status === undefined) {
        const again = await readHold(h.holdId, live);
        if (!live()) return 'stop';
        if (again === 'ended') released = 'ended';
        // 응답 유실 뒤 서버에 홀드가 없으면 이미 풀린 것으로 본다(놓은 좌석 표시를 남긴다, L13)
        else if (again === 'gone') released = 'ok';
      }
    }
    if (released === 'ended') {
      actor.send({ type: 'SESSION_ENDED' });
      return 'done';
    }
    if (released === 'ok' || released === 'gone') {
      if (released === 'ok') remember(h.seatIds, wall() + REHOLD_WAIT_MS);
      held = null;
      idem = null;
      unconfirmed = null;
      d.clearHold();
      const nowDesired = actor.getSnapshot().context.picks;
      if (nowDesired.length === 0) {
        send({ type: released === 'ok' ? 'RELEASED' : 'HOLD_GONE' });
        return 'done';
      }
      actor.send({ type: 'RELEASED_CONTINUE', picks: nowDesired });
      return 'again';
    }
    return rollBack(p.status === 409 && p.type === 'hold-in-payment' ? { kind: 'in-payment' } : { kind: 'error' });
  }

  async function runSyncLoop(gen: number): Promise<void> {
    while (gen === generation) {
      const snap = actor.getSnapshot();
      const state = snap.value;
      if (state === 'ended' || state === 'paused' || state === 'saleEnded') return;
      const ctx = snap.context;
      const desiredIds = ctx.picks.map((p) => p.seatId);
      const confirmedIds = ctx.heldPicks.map((p) => p.seatId);
      if (sameSeatIds(desiredIds, confirmedIds)) {
        if (state === 'holding' && held) actor.send({ type: 'HOLD_OK', hold: held, picks: ctx.heldPicks });
        else if (state === 'amending' && held) actor.send({ type: 'AMEND_OK', hold: held, picks: ctx.heldPicks });
        return;
      }
      if (!held) {
        if (desiredIds.length === 0) return;
        const res = await createConfirmed(ctx.picks, gen);
        if (res === 'again') continue;
        return;
      }
      // 맞추지 못한 바꾸기가 있으면 전체 해제여도 먼저 맞춘다(ADR-0511)
      if (desiredIds.length === 0 && unsettled?.holdId !== held.holdId) {
        const res = await deleteConfirmed(gen);
        if (res === 'again') continue;
        return;
      }
      const res = await amendConfirmed(ctx.picks, gen);
      if (res === 'again') continue;
      return;
    }
  }

  function kickSync(): Promise<void> {
    kickRequested = true;
    if (!syncPromise) {
      syncPromise = (async () => {
        try {
          while (kickRequested) {
            kickRequested = false;
            await runSyncLoop(generation);
          }
        } finally {
          syncPromise = null;
          notify();
          sendLaterExtension();
        }
      })();
    }
    return syncPromise;
  }

  /** 연장 요청(서명). 두 번째는 409이고 서버가 준 만료로 맞춘다. keepNotice: 성공해도 앞 바꾸기의 안내를 지우지 않는다 */
  async function requestExtension(holdId: string, keepNotice: boolean): Promise<void> {
    const live = liveHold(holdId);
    const r = await signed(extendOp, { holdId }, live);
    if (!live()) return;
    if (r === 'ended') return send({ type: 'SESSION_ENDED' });
    if ('data' in r) {
      d.saveHold(renewHeld(r.data as HoldResult, r.headers.get('date')));
      actor.send({ type: 'EXTENDED', keepNotice });
      return notify();
    }
    const p = r.problem;
    if (p.status === 409 && p.type === 'hold-already-extended') {
      // 응답을 잃어 다시 누른 경우 등: 서버의 실제 만료를 다시 읽는다
      const again = await readHold(holdId, live);
      if (!live()) return;
      if (again !== 'gone' && again !== 'ended' && again !== 'failed') d.saveHold(renewHeld(again.data, again.date));
      actor.send({ type: 'EXTENDED', keepNotice });
      return notify();
    }
    if (p.status === 409 && p.type === 'hold-in-payment') return actor.send({ type: 'NOTICE', notice: { kind: 'in-payment' } });
    if (p.status === 404) {
      const seatIds = held?.seatIds ?? [];
      clearMap();
      remember(seatIds, wall() + REHOLD_WAIT_MS);
      dropHeld(seatIds);
      return send({ type: 'HOLD_GONE' });
    }
    actor.send({ type: 'NOTICE', notice: { kind: 'error' } });
  }

  /** 미룬 연장을 보낸다. 답을 기다리지 않아 그사이 누른 좌석의 바꾸기를 막지 않는다 */
  function sendLaterExtension() {
    const holdId = extendLater;
    extendLater = null;
    if (holdId !== null && held?.holdId === holdId && actor.getSnapshot().value === 'held') void requestExtension(holdId, true);
  }

  actor.subscribe(notify);
  return {
    actor,
    subscribe(f: () => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    held: () => held,
    autoFailure: () => autoFailure,
    /** 지도에서 방금 놓은 좌석을 눌렀을 때: 남은 다시 잡기 대기 시간만 안내한다 */
    recent(seatId: string) {
      const until = released.get(seatId);
      if (until === undefined || until <= wall()) return;
      actor.send({ type: 'NOTICE', notice: { kind: 'recent-pick', until } });
    },
    /** 지도·목록에서 누른 좌석을 즉시 홀드하거나 홀드에서 뺀다. 한도를 넘으면 지도에 표시하지 않는다 */
    async pick(seat: SeatPick, seatIndex: number): Promise<void> {
      if (restoring) return;
      const state = actor.getSnapshot().value;
      if (state === 'ended' || state === 'paused' || state === 'saleEnded') return;
      if (!indexes.has(seat.seatId)) indexes.set(seat.seatId, seatIndex);
      const picked = actor.getSnapshot().context.picks.some((p) => p.seatId === seat.seatId);
      const until = released.get(seat.seatId);
      if (!picked && until !== undefined && until > wall()) {
        actor.send({ type: 'NOTICE', notice: { kind: 'recent-pick', until } });
        return;
      }
      const before = picked;
      actor.send({ type: 'TOGGLE', seat });
      const after = actor.getSnapshot().context.picks.some((p) => p.seatId === seat.seatId);
      if (before === after) return;
      if (after) mapOn(seat.seatId);
      else mapOff(seat.seatId);
      await kickSync();
    },
    /** 요약 카드의 X: 그 좌석만 홀드에서 뺀다 */
    async removeSeat(seatId: string): Promise<void> {
      if (restoring) return;
      const seat = actor.getSnapshot().context.picks.find((p) => p.seatId === seatId);
      if (!seat) return;
      mapOff(seatId);
      actor.send({ type: 'TOGGLE', seat });
      await kickSync();
    },
    setLimit: (limit: number) => actor.send({ type: 'SET_LIMIT', limit }),
    expire() {
      // 멈춘 홀드는 서버에 살아 있다(시계로 끝내지 않는다, H3)
      if (held?.frozen) return;
      stopTurns();
      const ids = [...new Set([...(held?.seatIds ?? []), ...actor.getSnapshot().context.picks.map((p) => p.seatId)])];
      if (ids.length > 0) remember(ids, wall() + REHOLD_WAIT_MS);
      clearSelectedMap();
      indexes.clear();
      held = null;
      idem = null;
      unconfirmed = null;
      d.clearHold();
      actor.send({ type: 'EXPIRED' });
    },
    /** 새로고침·결제 화면에서 돌아옴: 저장한 홀드를 서버에서 다시 읽는다(docs/frontend.md §4.2.2 7행) */
    async restore(): Promise<void> {
      const holdId = d.savedHoldId();
      if (!holdId || actor.getSnapshot().value !== 'selecting') return;
      const initialIds = d.savedHoldSeatIds?.() ?? [];
      const clearInitialMine = () => {
        if (initialIds.length > 0) d.setMineOnMap(initialIds, false);
      };
      // 다시 읽는 동안 고른 좌석이 복원한 홀드와 어긋나지 않게 막는다(L13)
      restoring = true;
      generation += 1;
      const gen = generation;
      const live = () => gen === generation && actor.getSnapshot().value === 'selecting';
      try {
        for (let i = 0; i <= RESTORE_RETRIES; i += 1) {
          const r = await readHold(holdId, live);
          if (!live()) return;
          if (r === 'ended') {
            clearInitialMine();
            return send({ type: 'SESSION_ENDED' });
          }
          if (r === 'gone') {
            clearInitialMine();
            return d.clearHold();
          }
          if (r !== 'failed') {
            applyServerHold(r.data, r.date);
            const restored = new Set(r.data.seatIds);
            const stale = initialIds.filter((id) => !restored.has(id));
            if (stale.length > 0) d.setMineOnMap(stale, false);
            if (restored.size > 0) d.setMineOnMap(r.data.seatIds, true);
            actor.send({ type: 'RESTORE', hold: r.data, extended: r.data.extendable === false, picks: picksOfHold(r.data, []) });
            return;
          }
          if (i < RESTORE_RETRIES) await new Promise((f) => setTimeout(f, RESTORE_RETRY_MS));
          if (!live()) return;
        }
        clearInitialMine();
        actor.send({ type: 'NOTICE', notice: { kind: 'error' } });
      } finally {
        restoring = false;
      }
    },
    /** 멈춘 홀드를 다시 읽어 풀렸는지 본다(재개를 알려 주는 길이 아직 없다). 실패는 다음 차례에 다시 한다 */
    async refreshFrozen(): Promise<void> {
      const h = held;
      const st = actor.getSnapshot().value;
      if (!h?.frozen || (st !== 'held' && st !== 'amending')) return;
      const live = liveHold(h.holdId);
      const r = await readHold(h.holdId, live);
      if (!live()) return;
      if (r === 'ended') return send({ type: 'SESSION_ENDED' });
      if (r === 'gone') {
        clearSelectedMap();
        dropHeld(held?.seatIds ?? []);
        return send({ type: 'HOLD_GONE' });
      }
      if (r !== 'failed') {
        renewHeld(r.data, r.date);
        notify();
      }
    },
    /** 1회 연장. 바꾸는 중이면 끝난 뒤에 보낸다 */
    async extend(): Promise<void> {
      const state = actor.getSnapshot().value;
      if (held && state === 'amending') extendLater = held.holdId;
      else if (held && state === 'held') await requestExtension(held.holdId, false);
    },
    /** 홀드 전체 해제: 지금 고른 좌석을 모두 홀드에서 빼고 서버와 맞춘다. 자동 배정 홀드는 선택 좌석이 없어 서버 해제를 바로 보낸다 */
    async release(): Promise<void> {
      if (restoring || !held) return;
      const snap = actor.getSnapshot();
      const state = snap.value;
      if (state === 'ended' || state === 'paused' || state === 'saleEnded') return;
      if (state === 'held' && snap.context.picks.length === 0 && snap.context.heldPicks.length === 0) {
        await deleteConfirmed(generation);
        return sendLaterExtension();
      }
      for (const seat of [...snap.context.picks]) {
        mapOff(seat.seatId);
        actor.send({ type: 'TOGGLE', seat });
      }
      await kickSync();
    },
    resume: () => actor.send({ type: 'RESUME' }),
    /** 이전 호출 호환: 클릭 즉시 동기화가 기본이고, 남은 선택을 서버와 맞춘다 */
    async hold(): Promise<void> {
      if (actor.getSnapshot().value !== 'selecting') return;
      await kickSync();
    },
    /** 자동 배정 공연: 희망 조건으로 홀드를 보낸다. 실패한 뒤 다시 고른 조건으로 또 부를 수 있다. 고르는 중이 아니면(보내는 중·잡음·정지·끝) 아무것도 하지 않는다 */
    async autoHold(wish: Wish | null) {
      if (actor.getSnapshot().value !== 'selecting') return;
      autoFailure = wish ? null : 'choose';
      if (!wish) return notify();
      actor.send({ type: 'AUTO' });
      const gen = generation;
      await request({ auto: wish, clientEphemeralPublicKey: d.session.clientPublicKey }, crypto.randomUUID(), gen);
      if (gen !== generation) return;
      // 응답을 받지 못하거나 키를 쓰지 못해 실패한 때도 '배정하는 중'에 머물지 않는다
      if (actor.getSnapshot().value !== 'held' && !autoFailure) {
        autoFailure = 'unavailable';
        notify();
      }
    },
    /** 예매 그만두기: 구매 세션을 끝낸다(LEFT). 실패해도 화면은 나간다(서버는 무활동으로 끝낸다). 한 번만 보낸다 */
    async leave() {
      if (leaving) return leaving;
      stopTurns();
      leaving = (async () => {
        const call = () => d.client.send(leaveOp, { params: { eventId: d.eventId }, purchase: d.session });
        await call().catch(async (e: unknown) => {
          // 팬 쿠키가 만료됐으면 한 번 갱신하고 다시 보낸다(§4.1 '401'). 실패해도 나간다(서버는 무활동으로 끝낸다)
          if (holdOutcome(problemOf(e)).type !== 'REFRESH') return;
          if ((await d.refreshToken()) === 'ok') await call().catch(() => undefined);
        });
        d.clearHold();
        await d.session.end().catch(() => undefined);
      })();
      return leaving;
    },
    dispose: () => {
      stopTurns();
      actor.stop();
    },
  };
}

export type Booking = ReturnType<typeof createBooking>;

/** 자동 배정 실패 → 화면(d5 §5.10 배정 실패·희망 조건 오류) */
export function autoFailureOf(e: { status?: number; type?: string; extensions?: Record<string, unknown> }): AutoFailure {
  if (e.type === 'auto-assign-not-supported') return 'unavailable';
  if (e.status === 409) return 'no-match';
  if (e.status === 400 || e.status === 422) return 'wish-error';
  // 등급을 바꾸면 되는 거절만 다시 고르게 한다
  if (e.type === 'sale-policy-denied' && e.extensions?.reason === 'GRADE_NOT_ON_SALE') return 'wish-error';
  return 'unavailable';
}

/** localStorage peaket.autoassign.{eventId}(v1)을 요청 모양으로. 없거나 틀리면 null */
export function readWish(eventId: string, storage: Pick<Storage, 'getItem'>): Wish | null {
  try {
    const v = JSON.parse(storage.getItem(`peaket.autoassign.${eventId}`) ?? 'null') as Partial<Wish> & { v?: number };
    if (!v || v.v !== 1 || typeof v.firstTierId !== 'string' || !Number.isInteger(v.count) || (v.count as number) < 1) return null;
    return { firstTierId: v.firstTierId, count: v.count as number, wheelchair: v.wheelchair === true, allowSplit: v.allowSplit === true, ...(typeof v.secondTierId === 'string' ? { secondTierId: v.secondTierId } : {}) };
  } catch {
    return null;
  }
}
