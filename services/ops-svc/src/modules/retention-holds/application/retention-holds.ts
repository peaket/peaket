// 보전 표시 유스케이스(ADR-0586). 거는 일은 한 사람이, 푸는 일은 두 사람이 한다: 풀면 기한이 지난 기록이 다음 정비에 지워지기 때문이다.
// - 지워지게 만드는 마지막 확인은 다시 인증해야 한다(작업 묶음 '승인 업무', docs/security/authz-matrix.md §6).
// - ops DB에 먼저 적고(감사 기록과 한 트랜잭션) 서비스에 보낸다. 보내지 못하면 503이고 행은 남아 정비 작업(syncPending)이 1분마다 다시 보낸다.
// - 이미 지운 기록에는 걸 수 없다고 답한다. 탈퇴해 옮겨 둔 기록에는 걸린다.
// - 누가 무엇을 봤는지 법정 접속기록에 남기고, 남기지 못하면 503으로 닫는다. 까닭 글은 접속기록·감사 기록에 싣지 않는다(사람 이름이 들 수 있다).
import { createHash } from 'node:crypto';
import { ProblemError, uuidv7, type Clock } from '@peaket/platform';
import { accessLogRetainUntil, type AdminDataAccessStore, type AuditRecord } from '../../audit/index.js';
import type { RetentionHoldAlerts, RetentionHoldQuery, RetentionHoldStore, RetentionTargets, RetentionTargetState } from '../domain/ports.js';
import {
  cleanHoldText,
  isRetentionHoldOverdue,
  RETENTION_HOLD_OPEN,
  retentionHoldYears,
  type RetentionHoldReason,
  type RetentionHoldRecord,
  type RetentionHoldStatus,
  type RetentionHoldTargetKind,
} from '../domain/retention-hold.js';

export interface RetentionHoldActor {
  readonly accountId: string;
  readonly role: string;
  /** 받는 층이 입구 규칙으로 고른 접속지 */
  readonly sourceIp: string;
}
/** 관제 재인증 토큰 확인기. 세션·작업 묶음이 다르거나 이미 쓴 토큰이면 던진다 */
export interface RetentionHoldReauth {
  verify(token: string | undefined, o: { sessionId: string; act: 'APPROVAL' }): Promise<{ accountId: string; factors: readonly string[] }>;
}
export interface RetentionHoldInput {
  readonly targetKind: RetentionHoldTargetKind;
  /** 기록의 ID나 사람이 읽는 번호 */
  readonly targetRef: string;
  readonly reason: RetentionHoldReason;
  readonly documentRef: string;
  readonly note: string;
}
export interface RetentionHoldsDeps {
  readonly store: RetentionHoldStore;
  readonly targets: RetentionTargets;
  readonly access: AdminDataAccessStore;
  readonly alerts: RetentionHoldAlerts;
  readonly reauth: RetentionHoldReauth;
  readonly clock: Clock;
}

/** 이 시간이 지나도 서비스에 닿지 못한 표시는 경보다 [가정] */
export const RETENTION_HOLD_STUCK_MS = 10 * 60_000;
export const RETENTION_HOLD_OVERDUE_ALERT = 'retention-hold-overdue';
export const RETENTION_HOLD_STUCK_ALERT = 'retention-hold-stuck';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const problem = (type: string, status: number, title: string, detail?: string): ProblemError =>
  new ProblemError({ type, status, title, ...(detail ? { detail } : {}), ...(status === 503 ? { retryAfterSeconds: 5 } : {}) });
const notFound = (): ProblemError => problem('not-found', 404, '찾을 수 없습니다');
const unavailable = (): ProblemError => problem('retention-hold-unavailable', 503, '보전 표시를 지금 반영하지 못했습니다', '적어 두었고 1분마다 다시 보냅니다. 목록에서 상태를 확인해 주세요');
const erased = (): ProblemError => problem('retention-hold-target-erased', 409, '이미 지운 기록이라 보전할 수 없습니다');
const conflict = (detail: string): ProblemError => problem('retention-hold-state-conflict', 409, '지금 상태에서는 할 수 없습니다', detail);

export class RetentionHolds {
  constructor(private readonly d: RetentionHoldsDeps) {}

  async list(q: Omit<RetentionHoldQuery, 'statuses'> & { readonly statuses?: readonly RetentionHoldStatus[] }, actor: RetentionHoldActor): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    if (q.cursor !== undefined && !UUID.test(q.cursor)) throw problem('invalid-query', 400, '목록 조건이 올바르지 않습니다');
    const page = await this.d.store.list({ ...q, statuses: q.statuses && q.statuses.length > 0 ? q.statuses : RETENTION_HOLD_OPEN });
    await this.#recordAccess(actor, page.items.length, { work: 'HOLD_LIST', ...(q.targetKind ? { targetKind: q.targetKind } : {}), ...(q.targetId ? { targetId: q.targetId } : {}) });
    return { items: page.items.map((h) => this.#view(h)), nextCursor: page.nextCursor };
  }

  async create(input: RetentionHoldInput, actor: RetentionHoldActor, idempotencyKey: string): Promise<Record<string, unknown>> {
    const documentRef = cleanHoldText(input.documentRef);
    const note = cleanHoldText(input.note);
    const targetRef = input.targetRef.trim();
    if (!documentRef || !note) throw problem('invalid-body', 400, '요청 본문이 올바르지 않습니다', '근거 문서 번호와 까닭을 적어 주세요');
    const requestHash = createHash('sha256').update(JSON.stringify([input.targetKind, targetRef, input.reason, documentRef, note]), 'utf8').digest('hex');
    const seen = await this.d.store.findByIdempotency(actor.accountId, idempotencyKey);
    if (seen) {
      if (seen.requestHash !== requestHash) throw problem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
      return this.#view(await this.#push(seen.hold));
    }

    let target: Awaited<ReturnType<RetentionTargets['find']>>;
    try {
      target = await this.d.targets.find(input.targetKind, targetRef);
    } catch {
      // 아직 아무것도 적지 않았다
      throw problem('retention-hold-unavailable', 503, '기록을 확인하지 못해 보전 표시를 걸지 않았습니다');
    }
    if (target.state === 'NOT_FOUND' || !target.targetId) throw notFound();
    if (target.state === 'ERASED') throw erased();

    const now = this.d.clock.now();
    const hold: RetentionHoldRecord = {
      holdId: uuidv7(this.d.clock),
      targetKind: input.targetKind,
      targetId: target.targetId,
      reason: input.reason,
      documentRef,
      note,
      status: 'SETTING',
      createdBy: actor.accountId,
      createdAtMs: now,
      releaseRequestedBy: null,
      releaseRequestedAtMs: null,
      releaseNote: null,
      releaseConfirmedBy: null,
      endedAtMs: null,
      updatedAtMs: now,
      version: 1,
    };
    await this.#recordAccess(actor, 1, { work: 'HOLD_SET', holdId: hold.holdId, targetKind: hold.targetKind, targetId: hold.targetId });
    if ((await this.d.store.insert(hold, idempotencyKey, requestHash, this.#audit(hold, 'RETENTION_HOLD_SET', actor))) === 'exists') {
      // 같은 키의 요청 둘이 겹쳤으면 먼저 적은 것을 돌려준다
      const twin = await this.d.store.findByIdempotency(actor.accountId, idempotencyKey);
      if (twin && twin.requestHash === requestHash) return this.#view(await this.#push(twin.hold));
      throw problem('retention-hold-exists', 409, '이 기록에는 이미 보전 표시가 있습니다');
    }
    const pushed = await this.#push(hold);
    if (pushed.status === 'REJECTED') throw erased();
    return this.#view(pushed);
  }

  /** 풀자고 요청한다. 확인할 때까지 표시는 그대로다 */
  async requestRelease(holdId: string, rawNote: string, actor: RetentionHoldActor): Promise<Record<string, unknown>> {
    const h = await this.#get(holdId);
    const note = cleanHoldText(rawNote);
    if (!note) throw problem('invalid-body', 400, '요청 본문이 올바르지 않습니다', '푸는 까닭을 적어 주세요');
    if (h.status === 'RELEASE_REQUESTED' && h.releaseRequestedBy === actor.accountId && h.releaseNote === note) return this.#view(h);
    if (h.status !== 'ACTIVE') throw conflict('걸려 있는 표시만 풀기를 요청할 수 있습니다');
    await this.#recordAccess(actor, 1, { work: 'HOLD_RELEASE_REQUEST', holdId });
    return this.#view(await this.#change(h, { status: 'RELEASE_REQUESTED', releaseRequestedBy: actor.accountId, releaseRequestedAtMs: this.d.clock.now(), releaseNote: note }, this.#audit(h, 'RETENTION_HOLD_RELEASE_REQUESTED', actor)));
  }

  /** 풀기를 요청하지 않은 다른 사람이 확인한다. 풀면 기한이 지난 기록은 다음 정비에 지워진다 */
  async confirmRelease(holdId: string, actor: RetentionHoldActor & { readonly sessionId: string }, reauthToken: string | undefined): Promise<Record<string, unknown>> {
    const h = await this.#get(holdId);
    if (h.releaseRequestedBy === actor.accountId) throw problem('retention-hold-self-release', 403, '풀기를 요청한 사람은 확인할 수 없습니다');
    // 확인을 적은 뒤 서비스에 닿지 못했거나 이미 끝난 요청을 다시 보냈다
    if ((h.status === 'RELEASING' || h.status === 'RELEASED') && h.releaseConfirmedBy === actor.accountId) return this.#view(await this.#push(h));
    if (h.status !== 'RELEASE_REQUESTED') throw conflict('풀기를 요청한 표시만 확인할 수 있습니다');
    // 할 수 있는 확인인지 본 뒤에 쓴다. 토큰은 한 번만 쓸 수 있다
    const verified = await this.d.reauth.verify(reauthToken, { sessionId: actor.sessionId, act: 'APPROVAL' });
    if (verified.accountId !== actor.accountId || !verified.factors.includes('passkey')) throw problem('reauth-required', 403, '다시 인증해 주세요');
    await this.#recordAccess(actor, 1, { work: 'HOLD_RELEASE_CONFIRM', holdId });
    return this.#view(await this.#push(await this.#change(h, { status: 'RELEASING', releaseConfirmedBy: actor.accountId }, this.#audit(h, 'RETENTION_HOLD_RELEASE_CONFIRMED', actor))));
  }

  /** 정비 작업: 서비스에 닿지 못한 표시를 다시 보낸다. 오래 닿지 못하면 경보를 연다 */
  async syncPending(): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    for (const h of await this.#all(['SETTING', 'RELEASING'])) {
      try {
        await this.#push(h);
        await this.d.alerts.resolve({ eventKey: h.holdId, kind: RETENTION_HOLD_STUCK_ALERT, reason: '보전 표시가 서비스에 반영되었습니다' });
        sent += 1;
      } catch {
        failed += 1;
        if (this.d.clock.now() - h.updatedAtMs >= RETENTION_HOLD_STUCK_MS)
          await this.d.alerts.handle({
            eventKey: h.holdId,
            kind: RETENTION_HOLD_STUCK_ALERT,
            // 걸지 못한 채 두면 지워질 수 있다. 풀지 못한 것은 더 오래 남을 뿐이다
            severity: h.status === 'SETTING' ? 'SEV2' : 'SEV3',
            source: 'retention-holds',
            reason: h.status === 'SETTING' ? '보전 표시를 걸지 못하고 있습니다. 그동안 기한이 지나면 지워질 수 있습니다' : '확인한 보전 표시 풀기를 반영하지 못하고 있습니다',
            detail: { holdId: h.holdId, targetKind: h.targetKind },
          });
      }
    }
    return { sent, failed };
  }

  /** 정비 작업: 건 지 1년 [가정]이 지날 때마다 표시마다 한 번 알린다 */
  async remindOverdue(): Promise<number> {
    const now = this.d.clock.now();
    const overdue = (await this.#all(['ACTIVE', 'RELEASE_REQUESTED'])).filter((h) => isRetentionHoldOverdue(h, now));
    for (const h of overdue) {
      const years = retentionHoldYears(h.createdAtMs, now);
      await this.d.alerts.handle({
        eventKey: `${h.holdId}:${years}`,
        kind: RETENTION_HOLD_OVERDUE_ALERT,
        severity: 'SEV3',
        source: 'retention-holds',
        reason: `보전 표시를 건 지 ${years}년이 지났습니다. 분쟁이나 수사가 끝났으면 풀어 주세요`,
        detail: { holdId: h.holdId, targetKind: h.targetKind, documentRef: h.documentRef, years },
      });
    }
    return overdue.length;
  }

  /** 서비스에 닿지 않은 상태면 보낸다. 닿지 못하면 503이고 행은 그대로다 */
  async #push(h: RetentionHoldRecord): Promise<RetentionHoldRecord> {
    if (h.status !== 'SETTING' && h.status !== 'RELEASING') return h;
    let state: RetentionTargetState;
    try {
      state = await this.d.targets.set(h.targetKind, h.targetId, h.status === 'SETTING' ? h.reason : null);
    } catch {
      throw unavailable();
    }
    const now = this.d.clock.now();
    if (h.status === 'SETTING' && (state === 'ERASED' || state === 'NOT_FOUND')) return this.#settle(h, { status: 'REJECTED', endedAtMs: now });
    return this.#settle(h, h.status === 'SETTING' ? { status: 'ACTIVE' } : { status: 'RELEASED', endedAtMs: now });
  }

  /** 결과를 적는다. 정비 작업이나 겹친 요청이 먼저 적었으면 그 결과를 읽는다 */
  async #settle(h: RetentionHoldRecord, patch: Partial<RetentionHoldRecord>): Promise<RetentionHoldRecord> {
    const next = { ...h, ...patch, updatedAtMs: this.d.clock.now(), version: h.version + 1 };
    const audit: AuditRecord = { recordType: `RETENTION_HOLD_${next.status}`, recordId: h.holdId, payload: { targetKind: h.targetKind, targetId: h.targetId }, nowMs: next.updatedAtMs };
    if (await this.d.store.update(next, h.version, audit)) return next;
    return this.#get(h.holdId);
  }

  async #change(h: RetentionHoldRecord, patch: Partial<RetentionHoldRecord>, audit: AuditRecord): Promise<RetentionHoldRecord> {
    const next = { ...h, ...patch, updatedAtMs: this.d.clock.now(), version: h.version + 1 };
    if (!(await this.d.store.update(next, h.version, audit))) throw conflict('다른 사람이 먼저 처리했습니다');
    return next;
  }

  async #get(holdId: string): Promise<RetentionHoldRecord> {
    const h = await this.d.store.find(holdId);
    if (!h) throw notFound();
    return h;
  }

  async #all(statuses: readonly RetentionHoldStatus[]): Promise<RetentionHoldRecord[]> {
    const out: RetentionHoldRecord[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.d.store.list({ statuses, limit: 100, ...(cursor ? { cursor } : {}) });
      out.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return out;
  }

  #view(h: RetentionHoldRecord): Record<string, unknown> {
    const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());
    return {
      holdId: h.holdId,
      targetKind: h.targetKind,
      targetId: h.targetId,
      reason: h.reason,
      documentRef: h.documentRef,
      note: h.note,
      status: h.status,
      createdBy: h.createdBy,
      createdAt: iso(h.createdAtMs),
      overdue: isRetentionHoldOverdue(h, this.d.clock.now()),
      releaseRequestedBy: h.releaseRequestedBy,
      releaseRequestedAt: iso(h.releaseRequestedAtMs),
      releaseNote: h.releaseNote,
      releaseConfirmedBy: h.releaseConfirmedBy,
      endedAt: iso(h.endedAtMs),
    };
  }

  #audit(h: RetentionHoldRecord, recordType: string, actor: RetentionHoldActor): AuditRecord {
    return {
      recordType,
      recordId: h.holdId,
      payload: { targetKind: h.targetKind, targetId: h.targetId, reason: h.reason, documentRef: h.documentRef, actorAdminAccountId: actor.accountId, actorRole: actor.role },
      nowMs: this.d.clock.now(),
    };
  }

  async #recordAccess(actor: RetentionHoldActor, targetCount: number, filter: Record<string, unknown>): Promise<void> {
    const closed = (): ProblemError => problem('retention-hold-access-log-unavailable', 503, '접속기록을 남기지 못해 보전 표시를 다루지 못했습니다');
    if (actor.sourceIp.trim() === '') throw closed();
    const now = this.d.clock.now();
    let result: Awaited<ReturnType<AdminDataAccessStore['record']>>;
    try {
      result = await this.d.access.record({
        id: uuidv7(this.d.clock),
        adminAccountId: actor.accountId,
        actorRole: actor.role,
        promoterId: null,
        // 가린 값을 열지는 않는다. 무엇을 했는지는 filter.work에 있다
        action: 'LIST',
        targetKind: 'RETENTION_HOLD',
        eventId: null,
        filter,
        occurredAtMs: now,
        reason: null,
        targetCount,
        format: null,
        sourceIp: actor.sourceIp,
        sourceService: 'ops-svc',
        recordedAtMs: now,
        retainUntilMs: accessLogRetainUntil(now),
      });
    } catch {
      throw closed();
    }
    if (result === 'conflict') throw closed();
  }
}
