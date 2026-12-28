// 입장 확정(openapi POST /v1/queues/{eventId}/admission, docs/features/queue-admission.md §6 '입장 확정의 첫 구현', FR-008, POL-002·008, ADR-0056·0104·0183).
// ① 회차 슬롯 확인(읽기만) → ② 사람 슬롯 q:adm → ③ 회차 슬롯 입장(빈자리·곧 입장) → ④ 사람 슬롯 마무리. 이름은 명세 specs/queue.qnt의 admit이다.
// ①에서 걸리는 대기표(만료·빠진 번호·차례 전)는 q:adm을 건드리지 않는다. ②가 새로 채운 값은 입장하지 않으면(SOON·장애) 지운다(ADR-0183 결정 3).
// 요청마다 표지(fresh) 하나를 만들어 q:adm 값의 표지와 새 자리의 jti로 함께 쓴다. 같은 대기표가 받은 자리는 회차 슬롯 slot_of가 가린다(결정 2).
// pid 키 전환 기간에는 ②·④와 15분 만료를 옛 pid → 새 pid 두 키에 차례로 한다(§3 'pid 키 전환 기간'의 첫 구현, BUILD_ORDER BOT-025, Q-T45).
// 추가 검증(§7, ADR-0259): 빠진 번호라도 verify가 PASSED면 받고(차례 전이면 NOT_YET), 유예는 차례와 통과 가운데 늦은 때부터 센다. BLOCKED는 410에 removeReason을 단다.
// 1인 1순번 위반(②의 DUP)으로 거절하는 대기표는 회차 슬롯에서 빠진 번호를 켜며 그 verify 칸(PASSED·VERIFYING)을 지운다(사람 슬롯이 먼저 정한다, docs/data.md §5 경합 ④).
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger } from '@peaket/platform';
import { candidateEligibilityLists, type EventSchedules, keepUntilOf, type QueueTokens, QueueStoreUnavailable, REASONS, saleEndOf, seatmapLayoutPathOf } from '../../entry/index.js';
import { QUEUE_ENTRY_RECORDER, type QueueEntryRecorder, queueEntryIdOf } from '../../entry-record/index.js';
import { type AdmitResult, ETA_MAX_AGE_MS, ETA_MAX_SEC, LOBBY_PENDING_RETRY_MS, type Precheck, TURN_GRACE_MS } from '../domain/admission.js';
import { priorityGrantUsable } from '../domain/priority-grant.js';
import { ADMISSION_COUNTS, ADMISSION_FUNNEL, ADMISSION_POLICY, ADMISSION_SIGNALS, ADMISSION_STORE, ADMISSION_TOKENS, BOOKING_RESTRICTIONS, noAdmissionCounts, noAdmissionFunnel, PRIORITY_GRANTS, PURCHASE_QUOTAS, type AdmissionCounts, type AdmissionFunnel, type AdmissionPolicy, type AdmissionSignals, type AdmissionStore, type AdmissionTokens, type BookingRestrictions, type PriorityGrantStore, type PurchaseQuotas } from '../domain/ports.js';
import { bookingRestricted } from '../domain/booking-restriction.js';
import { AdmissionError } from './admission-error.js';

export const ADMISSION_SCHEDULES = Symbol('queue.AdmissionSchedules');
export const ADMISSION_TICKETS = Symbol('queue.AdmissionTickets');

export interface ConfirmInput {
  accountId: string;
  pid: string;
  /** pid 키 전환 기간의 옛 pid(X-User-Pid-Prev). 있고 pid와 다르면 두 키에 한다 */
  pidPrev?: string;
  /** 로그인 세션(입장 토큰 sid) */
  sessionId: string;
  eventId: string;
  /** firstEtaSec·firstEtaAtMs는 관측용이라 모양을 묻지 않고 받아, 맞지 않으면 버린다(입장을 막지 않는다, ADR-0183 결정 10) */
  body: { queueTicket?: string; lobbyToken?: string; priorityGrantId?: string; firstEtaSec?: unknown; firstEtaAtMs?: unknown };
}

/** 200 본문(openapi AdmissionResult) */
export type ConfirmResult =
  | { status: 'ADMITTED'; admissionToken: string; purchaseSessionExpiresAt: string; serverTimeMs: number; verificationReason: null; seatmapLayoutPath?: string; serverEcdhPublicKey?: Record<string, string> }
  | { status: 'SOON'; retryAfterSeconds: number; serverTimeMs: number; verificationReason: null }
  | { status: 'NOT_YET'; retryAfterMs: number; serverTimeMs: number; verificationReason: null }
  | { status: 'VERIFYING'; verificationReason: string | null; serverTimeMs: number };

/** 입장을 가릴 대기표의 번호·세대·여정. dupPrefix는 참가 토큰만 있다 */
type Subject = { s: number; g: number; jny: string; dupPrefix?: string };

/** 번호를 정한 뒤의 단계들이 함께 읽는 값 */
interface Attempt {
  i: ConfirmInput;
  now: number;
  /** 대기표·참가 토큰 해시 */
  hash: string;
  subject: Subject;
  queueEntryId: string | undefined;
  persons: string[];
  saleEnd: number;
  keepUntil: number;
}

@Injectable()
export class ConfirmAdmission {
  /** 차례(또는 통과) 뒤 유예(기본 15분) */
  readonly #graceMs: number;

  constructor(
    @Inject(ADMISSION_STORE) private readonly store: AdmissionStore,
    @Inject(ADMISSION_SCHEDULES) private readonly schedules: EventSchedules,
    @Inject(ADMISSION_TICKETS) private readonly tickets: QueueTokens,
    @Inject(ADMISSION_TOKENS) private readonly signer: AdmissionTokens,
    @Inject(ADMISSION_SIGNALS) private readonly signals: AdmissionSignals,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(ADMISSION_POLICY) policy?: AdmissionPolicy,
    /** 우선 구매 권리 사본(GAT-135). 없으면 priorityGrantId 요청은 404로 닫는다 */
    @Optional() @Inject(PRIORITY_GRANTS) private readonly priorityGrants?: PriorityGrantStore,
    /** 예매 제한 사본(GAT-310). 없으면 제한 검사를 하지 않는다(시험 대역) */
    @Optional() @Inject(BOOKING_RESTRICTIONS) private readonly restrictions?: BookingRestrictions,
    /** 관제 1초 대기 집계(F-04-20). 결과가 정해진 뒤 세기만 한다(동기, 던지지 않음). 없으면 세지 않는다 */
    @Optional() @Inject(ADMISSION_COUNTS) private readonly counts: AdmissionCounts = noAdmissionCounts,
    /** OPS-190 사람별 대기 기록. 없으면 사건을 내지 않는다(시험 기본값) */
    @Optional() @Inject(QUEUE_ENTRY_RECORDER) private readonly entryRecord?: QueueEntryRecorder,
    /** 퍼널 단계 admitted 셈(OPS-140). 없으면 세지 않는다 */
    @Optional() @Inject(ADMISSION_FUNNEL) private readonly funnel: AdmissionFunnel = noAdmissionFunnel,
    /** purchase-svc 1인 한도 확인(선택). 조회 실패는 fail-open */
    @Optional() @Inject(PURCHASE_QUOTAS) private readonly purchaseQuotas?: PurchaseQuotas,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'warn'>,
  ) {
    const g = policy?.turnGraceMs ?? TURN_GRACE_MS;
    if (!Number.isInteger(g) || g <= 0) throw new Error(`입장 확정 유예는 양의 정수(ms)여야 한다: ${g}`);
    this.#graceMs = g;
  }

  async run(i: ConfirmInput): Promise<ConfirmResult> {
    const now = this.clock.now();
    const b = i.body;
    // 예매 제한 사본(GAT-310): ACTIVE이고 끝 시각 전이면 우선 구매 입장도 포함해 입장 자리를 주지 않는다(403 booking-restricted)
    const restriction = this.restrictions ? await this.restrictions.read(i.accountId) : undefined;
    if (bookingRestricted(restriction, now)) throw new AdmissionError('BOOKING_RESTRICTED', '예매가 제한된 계정이다');
    // 1인 한도 확인: purchase-svc가 이미 한도를 채웠다고 답하면 입장 자리를 잡기 전에 409로 거절한다.
    // 조회 실패·기한 초과는 통과시킨다(좌석 홀드·Hard Sale 검증이 최종 방어선을 지킨다)
    await this.#checkPurchaseQuota(i);
    // 우선 구매 입장(GAT-135, ADR-0171): 대기 번호·셔플·15분 만료 없이 사본만 보고 새 여정으로 입장한다(판매 종료·매진 뒤에도)
    if (b.priorityGrantId) return this.#priority(i, b.priorityGrantId, now);
    const presented = b.queueTicket ?? b.lobbyToken;
    if (!presented) throw new AdmissionError('TICKET_INVALID', '대기표도 참가 토큰도 없다');
    const hash = this.tickets.hash(presented);
    // MAC·회차·계정을 먼저 보고, 일정·판매 종료를 본 뒤에 번호를 읽는다(판매 종료 뒤 참가 토큰이 NOT_YET을 끝없이 받지 않게)
    const { ticket, lobby } = this.#readPresented(i);
    // OPS-190 원장의 queueEntryId. 대기표는 진입 요청 ID(rq), 참가 토큰은 로비 참가 요청 ID(rq)로 만든다.
    // 옛 참가 토큰(rq 없음)은 원장을 찾을 수 없어 기록을 내지 않는다(배포 전환 중에만 생긴다).
    const entryRequestId = ticket?.rq ?? lobby?.rq;
    const queueEntryId = entryRequestId ? queueEntryIdOf({ eventId: i.eventId, pid: i.pid, requestId: entryRequestId }) : undefined;
    const schedule = await this.schedules.get(i.eventId);
    if (!schedule) throw new AdmissionError('NOT_FOUND', '회차 일정 사본이 없다');
    const saleEnd = saleEndOf(schedule);
    if (now >= saleEnd) throw new AdmissionError('SALE_ENDED', '판매 종료 뒤의 입장 확정');
    // 대기표는 번호·세대를 스스로 지니고, 참가 토큰은 셔플 결과에서 번호를 읽는다(ADR-0231 결정 10). 만료 때 지울 q:dup 값의 앞머리도 다르다
    let t: Subject;
    if (ticket) {
      t = { s: ticket.s, g: ticket.g, jny: ticket.jny };
    } else {
      const found = await this.#lobbySubject(i.eventId, hash, now, lobby!.jny);
      if ('status' in found) return found;
      t = found;
    }
    const keepUntil = keepUntilOf(schedule);
    // 사람 키를 부를 pid들(옛 pid부터, 교체 직전 토큰과 두 pid 토큰이 옛 키에서 만나게)
    const persons = i.pidPrev && i.pidPrev !== i.pid ? [i.pidPrev, i.pid] : [i.pid];
    const a: Attempt = { i, now, hash, subject: t, queueEntryId, persons, saleEnd, keepUntil };

    const pre = await this.store.precheck({ eventId: i.eventId, seq: t.s, gen: t.g, ticketHash: hash, graceMs: this.#graceMs });
    if (pre.kind !== 'OK') return this.#refusePrecheck(a, pre);

    // 차례가 왔다. 여기부터의 저장소 일시 장애는 차례가 온 사람의 시스템 원인 실패다(Q-T28)
    const fresh = randomUUID();
    // 이 요청이 새로 채운 q:adm의 pid들. 입장하지 않으면(SOON·장애·다른 키의 DUP) 지운다
    const claimed: string[] = [];
    try {
      await this.#claimPersons(a, fresh, claimed);
      // 입장 토큰 `lst`의 후보(eligLists와 모든 창 lists의 합). 설정이 틀리면 undefined라 싣지 않는다(ADR-0265 결정 7)
      const candidates = candidateEligibilityLists(schedule);
      const r = await this.store.admit({
        eventId: i.eventId,
        seq: t.s,
        ticketHash: hash,
        freshJti: fresh,
        ...(pre.turnAtMs !== undefined ? { turnAtMs: pre.turnAtMs } : {}),
        skipped: pre.skipped,
        keepUntilMs: keepUntil,
        soonExpireAtMs: saleEnd,
        ...(candidates && candidates.length > 0 ? { eligibility: { accountId: i.accountId, listKeys: candidates } } : {}),
      });
      if ('arrivalDelayMs' in r && r.arrivalDelayMs !== undefined) this.signals.arrivalDelay(r.arrivalDelayMs / 1000);
      if (r.kind === 'ADMITTED') {
        // 입장했으니 되돌리지 않는다: 마무리가 중간에 오류로 끝나도 이미 마무리한 키의 q:adm을 지우지 않는다(같은 대기표로 다시 오면 마무리한다)
        claimed.length = 0;
        return await this.#admitted(a, r, fresh, schedule, pre.turnAtMs);
      }
      await this.#release(i, claimed, hash, fresh, saleEnd);
      claimed.length = 0;
      return await this.#notAdmitted(a, r, pre.turnAtMs);
    } catch (e) {
      if (e instanceof QueueStoreUnavailable) {
        this.signals.turnEntryFailed('system');
        // 입장하지 않았으니 이 요청이 새로 채운 q:adm은 지운다(최선 노력)
        await this.#release(i, claimed, hash, fresh, saleEnd).catch(() => undefined);
      }
      throw e;
    }
  }

  /** 대기표나 참가 토큰을 읽고 MAC·회차·계정이 이 요청의 것인지 본다 */
  #readPresented(i: ConfirmInput) {
    const b = i.body;
    const ticket = b.queueTicket ? this.tickets.readTicket(b.queueTicket) : null;
    const lobby = b.queueTicket ? null : this.tickets.readLobby(b.lobbyToken!);
    if (b.queueTicket ? !ticket || ticket.e !== i.eventId || ticket.a !== i.accountId : !lobby || lobby.e !== i.eventId || lobby.a !== i.accountId) {
      throw new AdmissionError('TICKET_INVALID', '대기표·참가 토큰의 MAC·회차·계정이 맞지 않는다');
    }
    return { ticket, lobby };
  }

  /** 참가 토큰의 번호를 셔플 결과에서 읽는다. 셔플 결과 게시 전이면 NOT_YET 응답을 돌려준다 */
  async #lobbySubject(eventId: string, hash: string, now: number, jny: string): Promise<Subject | ConfirmResult> {
    const seat = await this.store.lobbySeat({ eventId, tokenHash: hash, nowMs: now });
    if (seat.kind === 'PENDING') return { status: 'NOT_YET', retryAfterMs: LOBBY_PENDING_RETRY_MS, serverTimeMs: now, verificationReason: null };
    if (seat.kind === 'REPAIRING') throw new AdmissionError('LOBBY_REPAIRING', '셔플 결과 키를 잃어 다시 쓰기를 기다린다');
    if (seat.kind === 'GONE') throw new AdmissionError('TICKET_INVALID', '이 회차 로비 참가자가 아니다');
    return { s: seat.seq, g: seat.gen, jny, dupPrefix: `LOBBY:${hash}:` };
  }

  /** ① 확인에서 걸린 대기표의 응답이나 거절. q:adm은 건드리지 않는다 */
  async #refusePrecheck(a: Attempt, pre: Exclude<Precheck, { kind: 'OK' }>): Promise<ConfirmResult> {
    const { i, now, queueEntryId } = a;
    switch (pre.kind) {
      case 'SOLD_OUT':
        await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'SOLD_OUT' });
        throw new AdmissionError('SOLD_OUT', '매진으로 끝난 대기');
      case 'ENDED':
        await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'SALE_END' });
        throw new AdmissionError('SALE_ENDED', '판매 상태가 ENDED다');
      case 'REMOVED':
        if (pre.removeReason === 'BLOCKED') await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'BLOCKED' });
        throw new AdmissionError('REMOVED', pre.removeReason ? '이의 기각으로 끝난 대기 참여' : '빠진 번호', undefined, pre.removeReason);
      case 'VERIFYING': {
        const reason = REASONS.find((r) => r === pre.reason) ?? null;
        return { status: 'VERIFYING', verificationReason: reason, serverTimeMs: now };
      }
      case 'NOT_YET':
        return { status: 'NOT_YET', retryAfterMs: pre.retryAfterMs, serverTimeMs: now, verificationReason: null };
      case 'EXPIRED': {
        const admittedBefore = await this.#expire(a);
        await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'NO_CONFIRM', turnAtMs: pre.turnAtMs });
        this.signals.turnEntryFailed('user');
        throw new AdmissionError('EXPIRED', '차례 뒤 15분이 지났다', !admittedBefore && now < a.saleEnd);
      }
    }
  }

  /** ② 사람 슬롯. 새로 채운 pid는 claimed에 그때그때 담는다(중간에 장애가 나도 부른 쪽이 지울 수 있게) */
  async #claimPersons(a: Attempt, fresh: string, claimed: string[]): Promise<void> {
    const { i, now, hash, subject, queueEntryId, saleEnd, keepUntil } = a;
    for (const pid of a.persons) {
      const claim = await this.store.claim({ pid, eventId: i.eventId, ticketHash: hash, nonce: fresh, expireAtMs: saleEnd });
      if (claim.kind === 'DUP') {
        await this.#release(i, claimed, hash, fresh, saleEnd);
        claimed.length = 0;
        // 거절하는 이 대기표의 번호를 빠진 번호로 켜고 verify 칸(통과·추가 검증 중)을 지운다. 여기서 끊기면 503이고, 다시 오면 사람 슬롯이 또 DUP을 정한다
        await this.store.markRemoved({ eventId: i.eventId, seq: subject.s, ticketHash: hash, expireAtMs: keepUntil });
        await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'DUPLICATE' });
        this.counts.removed(i.eventId);
        throw new AdmissionError('DUPLICATE_ADMISSION', '같은 사람이 다른 대기표로 이미 입장했다');
      }
      if (claim.kind === 'NEW') claimed.push(pid);
    }
  }

  /** ④ 사람 슬롯 마무리와 입장 토큰 발급 */
  async #admitted(a: Attempt, r: Extract<AdmitResult, { kind: 'ADMITTED' }>, fresh: string, schedule: Parameters<typeof seatmapLayoutPathOf>[1], turnAtMs: number | undefined): Promise<ConfirmResult> {
    const { i, now, hash, subject, persons, saleEnd } = a;
    // ADMITTED면 q:adm을 이 요청의 표지로 다시 쓰고(없으면 되살린다) q:dup을 지운다(두 키면 둘 다)
    for (const pid of persons) await this.store.settle({ pid, eventId: i.eventId, ticketHash: hash, outcome: 'ADMITTED', nonce: fresh, expireAtMs: saleEnd });
    // 구매 세션이 끝나면 이 사람의 q:adm을 지울 수 있게 jti와 사람 슬롯을 잇는다. 보조 표라 실패해도 입장은 그대로다
    try {
      await this.store.remember({ eventId: i.eventId, jti: r.jti, ticketHash: hash, pids: persons, seq: subject.s });
    } catch {
      // 표를 못 남기면 세션 종료 뒤에도 이 사람은 이미 입장한 사람으로 남는다
    }
    // 입장 Lua가 이미 막으므로 늘 0이다. 그 확인이 빠지는 코드 퇴행을 잡는 감시다(ADR-0183 결정 7)
    if (subject.s > r.serving) this.signals.admittedBeforeTurn();
    if (r.soonWaitMs !== undefined) this.signals.soonWait(r.soonWaitMs / 1000);
    if (r.firstSlot) this.#eta(i.body, turnAtMs, now);
    // 같은 대기표의 살아 있는 자리를 다시 준 것(again)은 세지 않는다(저장소의 입장 수와 같은 규칙)
    if (!r.again) await this.#countFirstAdmission(a, r.jti, turnAtMs);
    const { token, expiresAtMs } = this.signer.sign({ jti: r.jti, accountId: i.accountId, sessionId: i.sessionId, eventId: i.eventId, jny: subject.jny, nowMs: now, ...(r.issuedAtMs !== undefined ? { firstIssuedAtMs: r.issuedAtMs } : {}), ...(r.lists && r.lists.length > 0 ? { lists: r.lists } : {}) });
    const ecdh = this.signer.serverEcdhPublicKey();
    // 입장 토큰의 exp(구매 세션이 끝나는 가장 늦은 때)를 화면이 토큰을 읽지 않고 알게 싣는다(BAS-042, ADR-0214 결정 8)
    const purchaseSessionExpiresAt = new Date(expiresAtMs).toISOString();
    const seatmapLayoutPath = seatmapLayoutPathOf(i.eventId, schedule);
    return { status: 'ADMITTED', admissionToken: token, purchaseSessionExpiresAt, serverTimeMs: now, verificationReason: null, ...(ecdh ? { serverEcdhPublicKey: ecdh } : {}), ...(seatmapLayoutPath ? { seatmapLayoutPath } : {}) };
  }

  /** 처음 정해진 입장을 관제 집계·퍼널·대기 기록에 한 번 남긴다 */
  async #countFirstAdmission(a: Attempt, jti: string, turnAtMs: number | undefined): Promise<void> {
    const { i, now, queueEntryId } = a;
    this.counts.admitted(i.eventId);
    // 퍼널 admitted: 처음 입장 확정이 저장소에 정해진 뒤 한 번(처리량 급감 경보의 분모, OPS-140)
    this.funnel.count(i.eventId, 'admitted');
    const firstEtaSec = this.#firstEtaSec(i.body);
    await this.#end(i.eventId, queueEntryId, {
      atMs: now,
      reason: null,
      admissionJti: jti,
      ...(firstEtaSec !== undefined ? { firstEtaSec } : {}),
      ...(turnAtMs !== undefined ? { turnAtMs } : {}),
    });
  }

  /** ③에서 입장하지 못한 결과의 응답이나 거절(q:adm은 부른 쪽이 이미 지웠다) */
  async #notAdmitted(a: Attempt, r: Exclude<AdmitResult, { kind: 'ADMITTED' }>, turnAtMs: number | undefined): Promise<ConfirmResult> {
    const { i, now, queueEntryId } = a;
    if (r.kind === 'SOON') {
      this.counts.soon(i.eventId);
      return { status: 'SOON', retryAfterSeconds: r.retryAfterSeconds, serverTimeMs: now, verificationReason: null };
    }
    if (r.kind === 'EXPIRED') {
      // 같은 자리를 다시 줄 수 있지만 첫 발급 + 최대 체류가 지났다: exp < iat 토큰을 내지 않고 만료로 답한다(만료 410과 같은 꼴, HOT-010 리뷰)
      const admittedBefore = await this.#expire(a);
      await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'NO_CONFIRM', ...(turnAtMs !== undefined ? { turnAtMs } : {}) });
      throw new AdmissionError('EXPIRED', '첫 발급 뒤 최대 체류가 지났다', !admittedBefore && now < a.saleEnd);
    }
    // 확인과 입장 사이에 빠진 번호가 됐거나(대기 취소·1인 1순번 위반이 통과 칸을 지움) serving이 모자라다(장애 전환으로 serving이 되돌아감)
    if (r.kind === 'REMOVED') {
      if (r.removeReason === 'BLOCKED') await this.#end(i.eventId, queueEntryId, { atMs: now, reason: 'BLOCKED', ...(turnAtMs !== undefined ? { turnAtMs } : {}) });
      throw new AdmissionError('REMOVED', '확인 뒤 빠진 번호가 됐다', undefined, r.removeReason);
    }
    return { status: 'NOT_YET', retryAfterMs: 1_000, serverTimeMs: now, verificationReason: null };
  }

  /** 사람 키마다(옛 pid부터) 만료를 남긴다. 어느 키든 전에 입장한 적이 있으면 true */
  async #expire({ i, subject, persons }: Attempt): Promise<boolean> {
    let admittedBefore = false;
    for (const pid of persons) admittedBefore = (await this.store.expire({ pid, eventId: i.eventId, seq: subject.s, gen: subject.g, ...(subject.dupPrefix ? { dupPrefix: subject.dupPrefix } : {}) })).admittedBefore || admittedBefore;
    return admittedBefore;
  }

  /** 입장 확정 전 purchase-svc 1인 한도 확인. 소진이면 409로 거절하고, 조회 실패는 경고만 남기고 통과시킨다 */
  async #checkPurchaseQuota({ accountId, eventId, pid, pidPrev }: ConfirmInput): Promise<void> {
    if (!this.purchaseQuotas) return;
    try {
      const r = await this.purchaseQuotas.check({ accountId, eventId, pids: pidPrev === undefined ? [pid] : [pid, pidPrev] });
      if (r.exhausted) throw new AdmissionError('PURCHASE_LIMIT_EXCEEDED', '이미 이 공연의 예매 한도를 채웠다');
    } catch (err) {
      if (err instanceof AdmissionError) throw err;
      this.logger?.warn(
        { dep: 'purchase-svc', errorName: err instanceof Error ? err.name : typeof err },
        '입장 확정 전 구매 한도 확인을 못 해 통과시킨다(좌석 홀드·판매 확정이 다시 막는다)',
      );
    }
  }

  /**
   * 우선 구매 입장(GAT-135, ADR-0171): 그 계정·회차의 사본이 같은 권리 ID의 OFFERED이고 만료 전일 때만 입장 토큰을 준다.
   * 대기 번호·셔플·15분 만료·판매 종료·매진을 보지 않고, 입장 자리 수에도 세지 않는다. 새 여정 ID(jny)를 만들고 클레임 prio에 권리 ID를 싣는다.
   * 결제가 실패하면 같은 권리로 다시 입장할 수 있다(한 번만 사게 하는 것은 purchase-svc가 지킨다).
   */
  async #priority(i: ConfirmInput, grantId: string, now: number): Promise<ConfirmResult> {
    const copy = this.priorityGrants ? await this.priorityGrants.get({ accountId: i.accountId, eventId: i.eventId, grantId }) : undefined;
    if (!priorityGrantUsable(copy, grantId, now)) throw new AdmissionError('PRIORITY_GRANT_NOT_FOUND', '쓸 수 있는 우선 구매 권리 사본이 없다');
    const schedule = await this.schedules.get(i.eventId);
    // 우선 구매 입장도 일반 입장과 같은 `lst` 규칙이다(GAT-135, ADR-0265 결정 7): 후보 키 가운데 이 계정이 든 키만 싣는다
    const candidates = schedule ? candidateEligibilityLists(schedule) : undefined;
    const lists = candidates && candidates.length > 0 ? await this.store.eligibilityLists({ eventId: i.eventId, accountId: i.accountId, listKeys: candidates }) : [];
    const jny = randomUUID();
    const { token, expiresAtMs } = this.signer.sign({
      jti: randomUUID(),
      accountId: i.accountId,
      sessionId: i.sessionId,
      eventId: i.eventId,
      jny,
      nowMs: now,
      ...(lists.length >= 1 && lists.length <= 10 ? { lists } : {}),
      priorityGrantId: grantId,
    });
    const seatmapLayoutPath = schedule ? seatmapLayoutPathOf(i.eventId, schedule) : undefined;
    return {
      status: 'ADMITTED',
      admissionToken: token,
      purchaseSessionExpiresAt: new Date(expiresAtMs).toISOString(),
      serverTimeMs: now,
      verificationReason: null,
      ...(seatmapLayoutPath ? { seatmapLayoutPath } : {}),
    };
  }

  /** OPS-190: 대기 기록을 한 번 낸다. 원장·텔레메트리 실패는 입장·거절 응답을 막지 않는다 */
  async #end(eventId: string, queueEntryId: string | undefined, end: { atMs: number; reason: 'NO_CONFIRM' | 'BLOCKED' | 'DUPLICATE' | 'SALE_END' | 'SOLD_OUT' | null; admissionJti?: string; firstEtaSec?: number; turnAtMs?: number }): Promise<void> {
    if (!queueEntryId || !this.entryRecord) return;
    try {
      await this.entryRecord.endOne(eventId, queueEntryId, end);
    } catch {
      // 관측은 업무 경로를 막지 않는다
    }
  }

  /** 입장 확정 요청의 firstEtaSec. 모양이 틀리면 버린다(관측용, 입장을 막지 않는다) */
  #firstEtaSec(b: ConfirmInput['body']): number | undefined {
    const sec = b.firstEtaSec;
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0 || sec > ETA_MAX_SEC) return undefined;
    return Math.round(sec);
  }

  /** 이 요청이 새로 채운 q:adm만 지운다(값이 이 요청이 채운 그대로일 때만) */
  async #release(i: ConfirmInput, pids: readonly string[], hash: string, nonce: string, saleEnd: number): Promise<void> {
    for (const pid of pids) await this.store.settle({ pid, eventId: i.eventId, ticketHash: hash, outcome: 'RELEASE', nonce, expireAtMs: saleEnd });
  }

  /** 예상 대기 오차(관측용): (차례 시각 − 처음 보인 시각) ÷ 처음 예상 대기. 범위 밖이면 버린다(ADR-0183 결정 10) */
  #eta(b: ConfirmInput['body'], turnAtMs: number | undefined, now: number): void {
    const sec = b.firstEtaSec;
    const at = b.firstEtaAtMs;
    if (turnAtMs === undefined || typeof sec !== 'number' || typeof at !== 'number') return;
    if (!Number.isFinite(sec) || sec <= 0 || sec > ETA_MAX_SEC || !Number.isFinite(at) || at > now || at < now - ETA_MAX_AGE_MS || turnAtMs < at) return;
    this.signals.etaError((turnAtMs - at) / 1000 / sec);
  }
}
