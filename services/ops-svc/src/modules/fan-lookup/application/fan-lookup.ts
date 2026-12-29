// 팬 조회 유스케이스(F-06-5, SCR-066). 찾기·계정 요약·가림 열람·목록 다섯을 맡는다.
// 서버가 가린 값만 돌려주고, 원문은 사유를 남긴 열람에만 싣는다. 권한은 받는 층(RolesGuard)과 여기서 두 번 본다.
// 대량 조회 점검(FR-064)은 구조화 로그 `fan-lookup`과 5분 창 경고 `fan-lookup-bulk`로 남긴다(값·계정 ID는 넣지 않는다).
import {
  BULK_LOOKUP_THRESHOLD,
  BULK_LOOKUP_WINDOW_MS,
  LOOKUP_PER_MINUTE_MAX,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  SEARCH_RESULT_MAX,
  UNMASK_DAILY_MAX,
  UNMASK_FIELDS,
  decodeCursor,
  lookupKeyOf,
  lookupValue,
  normalizeReason,
  problem,
  reasonProblem,
  searchTermOf,
  validAccountId,
  FanLookupProblem,
  type FanActor,
  type FanCase,
  type FanDetail,
  type FanLookupKey,
  type FanOrder,
  type FanOrderRefundBasis,
  type FanQueueEntry,
  type FanSearchKey,
  type FanSearchResult,
  type FanSummary,
  type FanTicket,
  type FanTransfer,
  type FanUnmasking,
  type FanPage,
  type UnmaskField,
} from '../domain/fan-lookup.js';
import type { FanAccessLog, FanAccountSource, FanCaseSource, FanLookupInput, FanLookupSignals, FanOrderSource, FanQueueSource, FanRefundSource, FanTicketSource, FanTransferSource, UnmaskDailyCounter } from '../domain/ports.js';

/** 구조화 로그에 쓰는 최소 인터페이스(플랫폼 Pino 로거). 시험은 가짜를 넣는다 */
export interface FanLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

const VIEW_ROLES: ReadonlySet<string> = new Set(['operator', 'commander', 'cs_agent', 'cs_lead']);
const CS_ROLES: ReadonlySet<string> = new Set(['cs_agent', 'cs_lead']);
const DAY_MS = 86_400_000;
/** 원천에 닿지 못했을 때의 제목. 찾기·요약·열람·목록 다섯이 같은 이름·같은 제목이다(guidelines §2 '한 묶음', openapi x-peaket-problem-types) */
const UNAVAILABLE_TITLE = '팬 조회 원천을 잠시 쓸 수 없습니다';
const unavailable = (): FanLookupProblem => problem('fan-lookup-unavailable', 503, UNAVAILABLE_TITLE, 1);

/** 권한 밖(요약·목록·건 모두). 한 이름은 한 제목이다 */
const FORBIDDEN_TITLE = '팬 조회를 볼 권한이 없습니다';
const FIELD_NOT_ON_ORDER_TITLE = '주문에는 이메일이 없습니다. 계정의 이메일은 주문 없이 열어 주세요';
const ACCESS_LOG_UNAVAILABLE_TITLE = '접속기록을 남기지 못해 원문을 주지 않습니다';

/** 목록 다섯과 환급액의 경로 끝 이름(원천 장애 경고의 lookupKind) */
type ListKind = 'orders' | 'refund-basis' | 'tickets' | 'transfers' | 'queue-entries' | 'cases';
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface FanLookupDeps {
  readonly accounts: FanAccountSource;
  readonly orders: FanOrderSource;
  readonly refunds: FanRefundSource;
  readonly tickets: FanTicketSource;
  readonly transfers: FanTransferSource;
  readonly queue: FanQueueSource;
  readonly cases: FanCaseSource;
  readonly accessLog: FanAccessLog;
  readonly clock: { now(): number };
  readonly log?: FanLog;
  readonly signals?: FanLookupSignals;
  /** 없으면 프로세스 메모리로 센다(시험·local). 운영은 Redis 공용 카운터를 넘긴다 */
  readonly unmaskDaily?: UnmaskDailyCounter;
}

export interface PageInput {
  readonly cursor?: string;
  readonly limit?: number;
}

export interface UnmaskInput {
  readonly fields: readonly UnmaskField[];
  readonly orderId?: string;
  readonly reason: string;
}

/** 해마다 같은 날을 셀 필요는 없다. KST 날짜 번호 하나로 하루를 가른다 */
export function kstDayOf(nowMs: number): number {
  return Math.floor((nowMs + KST_OFFSET_MS) / DAY_MS);
}

/** 다음 KST 날짜가 시작하는 시각(그 날짜의 00:00 KST) */
export function kstNextDayStartMs(nowMs: number): number {
  return (kstDayOf(nowMs) + 1) * DAY_MS - KST_OFFSET_MS;
}

export class FanLookup {
  readonly #d: FanLookupDeps;
  /** 관리 계정별 열람 수(대상 팬 계정·KST 날짜마다) */
  readonly #unmaskCounts = new Map<string, { day: number; count: number }>();
  /** 관리 계정별 찾기 시각(분당 상한·대량 조회 점검) */
  readonly #lookupTimes = new Map<string, number[]>();

  constructor(deps: FanLookupDeps) {
    this.#d = deps;
  }

  async find(actor: FanActor, body: Record<string, unknown>): Promise<FanSummary> {
    this.#requireView(actor);
    const key = lookupKeyOf(body);
    const value = lookupValue(body, key);
    this.#countLookup(actor, key);

    const found = await this.#d.accounts.find({ [key]: value } satisfies FanLookupInput).catch((e: unknown) => {
      this.#log('warn', { event: 'fan-lookup', actorRole: actor.role, lookupKind: key, result: 'unavailable' }, '팬 찾기 원천에 닿지 못했다');
      this.#d.signals?.lookup(actor.role, key, 'unavailable');
      throw unavailable();
    });
    if (!found) {
      this.#log('info', { event: 'fan-lookup', actorRole: actor.role, lookupKind: key, result: 'not-found' }, '팬 찾기 0건');
      this.#d.signals?.lookup(actor.role, key, 'not-found');
      throw problem('not-found', 404, '찾는 계정이 없습니다');
    }
    this.#log('info', { event: 'fan-lookup', actorRole: actor.role, lookupKind: key, result: 'found' }, '팬 찾기 1건');
    this.#d.signals?.lookup(actor.role, key, 'found');
    return found;
  }

  /**
   * 이름·전화·이메일 전체가 같은 계정을 가린 목록으로 준다(ADR-0657). 결과를 주기 전에 접속기록을 남긴다.
   * 찾은 값은 로그·접속기록·오류에 싣지 않는다. sourceIp의 규칙은 unmask와 같다
   */
  async search(actor: FanActor, body: Partial<Record<FanSearchKey, string>>, sourceIp: string): Promise<FanSearchResult> {
    this.#requireView(actor);
    const term = searchTermOf(body);
    if (sourceIp.trim() === '') {
      this.#log('error', { event: 'fan-lookup', actorRole: actor.role, lookupKind: term.by, result: 'source-ip-missing' }, '접속지를 알 수 없어 팬 찾기를 하지 않았다');
      throw problem('fan-access-log-unavailable', 503, ACCESS_LOG_UNAVAILABLE_TITLE, 1);
    }
    this.#countLookup(actor, term.by);

    const hits = await this.#d.accounts.search(term, SEARCH_RESULT_MAX + 1).catch(() => {
      this.#log('warn', { event: 'fan-lookup', actorRole: actor.role, lookupKind: term.by, result: 'unavailable' }, '팬 찾기 원천에 닿지 못했다');
      this.#d.signals?.lookup(actor.role, term.by, 'unavailable');
      throw unavailable();
    });
    const items = hits.slice(0, SEARCH_RESULT_MAX);
    try {
      await this.#d.accessLog.recordSearch({
        adminAccountId: actor.accountId,
        actorRole: actor.role,
        searchedBy: term.by,
        targetCount: items.length,
        sourceIp,
        occurredAtMs: this.#d.clock.now(),
      });
    } catch {
      this.#log('error', { event: 'fan-lookup', actorRole: actor.role, lookupKind: term.by, result: 'access-log-failed' }, '팬 찾기 접속기록을 남기지 못해 결과를 주지 않았다');
      this.#d.signals?.lookup(actor.role, term.by, 'unavailable');
      throw problem('fan-access-log-unavailable', 503, ACCESS_LOG_UNAVAILABLE_TITLE, 1);
    }
    const result = items.length === 0 ? 'not-found' : 'found';
    this.#log('info', { event: 'fan-lookup', actorRole: actor.role, lookupKind: term.by, result, count: items.length }, '이름·전화·이메일로 팬 찾기');
    this.#d.signals?.lookup(actor.role, term.by, result);
    return { items, hasMore: hits.length > SEARCH_RESULT_MAX };
  }

  async detail(actor: FanActor, accountId: string): Promise<FanDetail> {
    this.#requireView(actor);
    return (await this.#recordOf(actor, accountId)).view;
  }

  /**
   * sourceIp는 받는 층이 입구 규칙으로 고른 손님 주소다(inbound/client-ip.ts). 비면 접속기록을 온전히 남길 수 없어
   * 원천을 부르기 전에 503으로 거절한다(원문을 주기 전 접속기록은 필수, F-06-5 K3)
   */
  async unmask(actor: FanActor, accountId: string, input: UnmaskInput, sourceIp: string): Promise<FanUnmasking> {
    this.#requireView(actor);
    if (!validAccountId(accountId)) throw problem('not-found', 404, '팬 계정을 찾을 수 없습니다');
    const fields = this.#fieldsOf(input.fields);
    const reason = normalizeReason(input.reason);
    const bad = reasonProblem(reason);
    if (bad) throw bad;
    const orderId = input.orderId === undefined || input.orderId === '' ? undefined : input.orderId;
    if (orderId !== undefined && orderId.length > 64) throw problem('invalid-body', 400, '주문 ID가 올바르지 않습니다');
    // 주문에는 이메일 칸이 없다(openapi: EMAIL에 orderId면 422)
    if (orderId !== undefined && fields.includes('EMAIL')) throw problem('field-not-on-order', 422, FIELD_NOT_ON_ORDER_TITLE);
    if (sourceIp.trim() === '') {
      this.#log('error', { event: 'fan-unmask', actorRole: actor.role, result: 'source-ip-missing' }, '접속지를 알 수 없어 가림 열람을 하지 않았다');
      this.#d.signals?.unmask(actor.role, 'failed');
      throw problem('fan-access-log-unavailable', 503, ACCESS_LOG_UNAVAILABLE_TITLE, 1);
    }

    await this.#countUnmask(actor, accountId);
    const out = await this.#d.accounts.unmask({ accountId, fields, ...(orderId !== undefined ? { orderId } : {}) }).catch((e: unknown) => {
      this.#log('warn', { event: 'fan-unmask', actorRole: actor.role, result: 'unavailable' }, '가림 열람 원천에 닿지 못했다');
      this.#d.signals?.unmask(actor.role, 'failed');
      throw unavailable();
    });
    if (out.kind === 'not-found') throw problem('not-found', 404, '팬 계정을 찾을 수 없습니다');
    if (out.kind === 'order-not-found') throw problem('not-found', 404, '그 계정의 주문이 아닙니다');
    if (out.kind === 'email-not-on-order') throw problem('field-not-on-order', 422, FIELD_NOT_ON_ORDER_TITLE);
    if (out.kind === 'retention-ended') {
      this.#log('info', { event: 'fan-unmask', actorRole: actor.role, result: 'retention-ended' }, '보존 기간이 끝나 가린 값을 열지 않았다');
      this.#d.signals?.unmask(actor.role, 'retention-ended');
      throw problem('retention-ended', 410, '보관 기간이 끝났습니다');
    }

    const nowMs = this.#d.clock.now();
    try {
      await this.#d.accessLog.record({
        adminAccountId: actor.accountId,
        actorRole: actor.role,
        fanAccountId: accountId,
        fields,
        orderId: orderId ?? null,
        reason,
        targetCount: fields.length,
        sourceIp,
        occurredAtMs: nowMs,
      });
    } catch {
      this.#log('error', { event: 'fan-unmask', actorRole: actor.role, result: 'access-log-failed' }, '가림 열람 접속기록을 남기지 못해 원문을 주지 않았다');
      this.#d.signals?.unmask(actor.role, 'failed');
      throw problem('fan-access-log-unavailable', 503, ACCESS_LOG_UNAVAILABLE_TITLE, 1);
    }
    this.#log('info', { event: 'fan-unmask', actorRole: actor.role, result: 'recorded', fieldCount: fields.length, order: orderId !== undefined }, '가린 값을 열고 사유를 남겼다');
    this.#d.signals?.unmask(actor.role, 'recorded');
    return {
      name: fields.includes('NAME') ? out.name : null,
      phone: fields.includes('PHONE') ? out.phone : null,
      email: fields.includes('EMAIL') ? out.email : null,
      reason,
      unmaskedAt: new Date(nowMs).toISOString(),
    };
  }

  async orders(actor: FanActor, accountId: string, q: PageInput): Promise<FanPage<FanOrder>> {
    this.#requireCs(actor);
    const { accountIds } = await this.#recordOf(actor, accountId);
    const page = this.#pageQuery(q);
    return this.#listed(actor, 'orders', () => this.#d.orders.page(accountIds, page));
  }

  /** 승인 업무를 요청하기 전에 보일 남은 환급액. 그 팬이 결제한 주문이 아니면 없는 주문과 같은 404다 */
  async orderRefundBasis(actor: FanActor, accountId: string, orderId: string): Promise<FanOrderRefundBasis> {
    this.#requireCs(actor);
    if (!validAccountId(orderId)) throw problem('not-found', 404, '주문을 찾을 수 없습니다');
    const { accountIds } = await this.#recordOf(actor, accountId);
    const found = await this.#listed(actor, 'refund-basis', () => this.#d.refunds.refundBasis(orderId));
    if (!found || !accountIds.includes(found.payerAccountId)) throw problem('not-found', 404, '주문을 찾을 수 없습니다');
    return found.basis;
  }

  async tickets(actor: FanActor, accountId: string, q: PageInput): Promise<FanPage<FanTicket>> {
    this.#requireCs(actor);
    const { accountIds } = await this.#recordOf(actor, accountId);
    const page = this.#pageQuery(q);
    return this.#listed(actor, 'tickets', () => this.#d.tickets.page(accountIds, page));
  }

  async transfers(actor: FanActor, accountId: string, q: PageInput): Promise<FanPage<FanTransfer>> {
    this.#requireCs(actor);
    const { accountIds } = await this.#recordOf(actor, accountId);
    const page = this.#pageQuery(q);
    return this.#listed(actor, 'transfers', () => this.#d.transfers.page(accountIds, page));
  }

  /** 본인 확인을 요청한 그 계정의 건이 있어야만 연다(없거나 남의 건이면 403, 거절은 보안 로그) */
  async queueEntries(actor: FanActor, accountId: string, caseId: string | undefined, q: PageInput): Promise<FanPage<FanQueueEntry>> {
    this.#requireCs(actor);
    if (caseId === undefined || caseId.trim() === '') throw problem('invalid-query', 400, 'caseId가 필요합니다');
    const record = await this.#recordOf(actor, accountId);
    if (!record.view.selfRequestCaseIds.includes(caseId)) {
      this.#log('warn', { event: 'fan-lookup-denied', actorRole: actor.role, resource: 'queue-entries' }, '본인 확인을 요청한 건이 아니어서 대기 참여를 주지 않았다');
      this.#d.signals?.lookup(actor.role, 'memberCode', 'denied');
      throw problem('fan-queue-forbidden', 403, '본인 확인을 요청한 문의·건으로는 대기 참여를 볼 수 없습니다');
    }
    const page = this.#pageQuery(q);
    return this.#listed(actor, 'queue-entries', () => this.#d.queue.page(record.accountIds, caseId, page));
  }

  async cases(actor: FanActor, accountId: string, q: PageInput): Promise<FanPage<FanCase>> {
    this.#requireView(actor);
    const record = await this.#recordOf(actor, accountId);
    const page = this.#pageQuery(q);
    return this.#listed(actor, 'cases', () => this.#d.cases.page(record.accountIds, actor, page));
  }

  /**
   * 목록 원천 하나를 부른다. 원천이 이미 낸 팬 조회 문제(없는 계정 404·잘못된 커서 400 등)는 그대로 넘기고,
   * 그 밖의 실패(gRPC UNAVAILABLE·DEADLINE_EXCEEDED, HTTP 시간 초과·연결 거절·5xx)는 그 경로만 503 fan-lookup-unavailable이다.
   * 경고 줄은 찾기·요약과 같은 event·result·lookupKind 칸이고 계정 ID·원천 오류 글은 싣지 않는다(F-06-5 K1)
   */
  async #listed<T>(actor: FanActor, kind: ListKind, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (e) {
      if (e instanceof FanLookupProblem) throw e;
      this.#log('warn', { event: 'fan-lookup', actorRole: actor.role, lookupKind: kind, result: 'unavailable' }, '팬 목록 원천에 닿지 못했다');
      throw unavailable();
    }
  }

  async #recordOf(actor: FanActor, accountId: string) {
    if (!validAccountId(accountId)) throw problem('not-found', 404, '팬 계정을 찾을 수 없습니다');
    const record = await this.#d.accounts.detail(accountId).catch((e: unknown) => {
      this.#log('warn', { event: 'fan-lookup', actorRole: actor.role, lookupKind: 'detail', result: 'unavailable' }, '팬 계정 요약 원천에 닿지 못했다');
      throw unavailable();
    });
    if (!record) throw problem('not-found', 404, '팬 계정을 찾을 수 없습니다');
    return record;
  }

  #pageQuery(q: PageInput) {
    const limit = q.limit ?? PAGE_LIMIT_DEFAULT;
    if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_LIMIT_MAX) throw problem('invalid-query', 400, `limit은 1~${PAGE_LIMIT_MAX}입니다`);
    return { after: decodeCursor(q.cursor), limit };
  }

  #fieldsOf(raw: readonly UnmaskField[]): readonly UnmaskField[] {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > UNMASK_FIELDS.length) throw problem('invalid-body', 400, '열 칸을 하나 이상 골라 주세요');
    const seen = new Set<string>();
    for (const f of raw) {
      if (!UNMASK_FIELDS.includes(f)) throw problem('invalid-body', 400, '모르는 칸입니다');
      if (seen.has(f)) throw problem('invalid-body', 400, '같은 칸을 두 번 골랐습니다');
      seen.add(f);
    }
    return [...raw];
  }

  #requireView(actor: FanActor): void {
    if (!VIEW_ROLES.has(actor.role)) throw problem('fan-list-forbidden', 403, FORBIDDEN_TITLE);
  }

  #requireCs(actor: FanActor): void {
    if (!CS_ROLES.has(actor.role)) {
      this.#log('warn', { event: 'fan-lookup-denied', actorRole: actor.role, resource: 'cs-only-list' }, 'CS 담당자가 아니어서 팬의 상세 목록을 주지 않았다');
      throw problem('fan-list-forbidden', 403, FORBIDDEN_TITLE);
    }
  }

  /** 찾기 한도(분당)와 대량 조회 점검. 넘은 요청은 원천을 부르지 않는다 */
  #countLookup(actor: FanActor, kind: FanLookupKey | FanSearchKey): void {
    const now = this.#d.clock.now();
    const times = (this.#lookupTimes.get(actor.accountId) ?? []).filter((t) => now - t < BULK_LOOKUP_WINDOW_MS);
    times.push(now);
    this.#lookupTimes.set(actor.accountId, times);
    const lastMinute = times.filter((t) => now - t < 60_000).length;
    if (lastMinute > LOOKUP_PER_MINUTE_MAX) {
      this.#log('warn', { event: 'fan-lookup', actorRole: actor.role, lookupKind: kind, result: 'limited' }, '팬 찾기 분당 한도를 넘었다');
      this.#d.signals?.lookup(actor.role, kind, 'limited');
      throw problem('fan-lookup-limited', 429, '팬 찾기 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요', 60);
    }
    if (times.length === BULK_LOOKUP_THRESHOLD + 1) {
      this.#log('warn', { event: 'fan-lookup-bulk', actorRole: actor.role, count: times.length, windowMs: BULK_LOOKUP_WINDOW_MS }, '짧은 시간에 팬 찾기가 많았다(대량 조회 점검)');
      this.#d.signals?.bulkLookup(actor.role, times.length);
    }
  }

  /**
   * 하루 상한(계정+부른 관리 계정, KST 날짜). 공용 카운터가 있으면 모든 파드가 같은 값을 본다.
   * 공용 카운터가 실패하면 메모리로 물러나 세고 경고를 남긴다(열림). 원문을 주기 전 접속기록은 그대로 필수다.
   */
  async #countUnmask(actor: FanActor, accountId: string): Promise<void> {
    const now = this.#d.clock.now();
    const day = kstDayOf(now);
    let count: number;
    if (this.#d.unmaskDaily) {
      try {
        count = await this.#d.unmaskDaily.hit(actor.accountId, accountId, day);
      } catch {
        this.#log('warn', { event: 'fan-unmask', actorRole: actor.role, result: 'counter-unavailable' }, '공용 열람 카운터에 닿지 못해 프로세스 메모리로 센다');
        count = this.#countUnmaskInMemory(actor, accountId, day);
      }
    } else {
      count = this.#countUnmaskInMemory(actor, accountId, day);
    }
    if (count > UNMASK_DAILY_MAX) {
      const retryAfterSeconds = Math.min(86_400, Math.max(1, Math.ceil((kstNextDayStartMs(now) - now) / 1_000)));
      this.#log('warn', { event: 'fan-unmask', actorRole: actor.role, result: 'limited' }, '가림 열람 하루 한도를 넘었다');
      this.#d.signals?.unmask(actor.role, 'denied');
      throw problem('fan-unmask-limited', 429, '가린 값 열람이 하루 한도를 넘었습니다', retryAfterSeconds);
    }
  }

  #countUnmaskInMemory(actor: FanActor, accountId: string, day: number): number {
    if (this.#unmaskCounts.size > 5_000) {
      for (const [k, v] of this.#unmaskCounts) if (v.day !== day) this.#unmaskCounts.delete(k);
    }
    const key = `${actor.accountId}:${accountId}`;
    const cur = this.#unmaskCounts.get(key);
    const count = (cur && cur.day === day ? cur.count : 0) + 1;
    this.#unmaskCounts.set(key, { day, count });
    return count;
  }

  #log(level: 'info' | 'warn' | 'error', obj: object, msg: string): void {
    const logger = this.#d.log;
    if (!logger) return;
    if (level === 'info') logger.info(obj, msg);
    else if (level === 'warn') logger.warn(obj, msg);
    else logger.error(obj, msg);
  }
}
