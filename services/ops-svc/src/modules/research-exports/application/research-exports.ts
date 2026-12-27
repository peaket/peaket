// F-04-19 연구 내보내기 서비스(동결 로컬, LCH-330).
// 정본: docs/features/forensic-replay.md §6.1·§6.3·§6.4·§6.6·§8(FX-T10·T17·T21), docs/security/asvs/forensic-replay.md.
// 만들기: 지정·검토 결과서·회차 일정·시간창·보존·한도 → 이용 내역 → 감사 → 레코드.
// 받기: 레코드 → 지정·세션·fetch 가드 → 상태 → 이용 내역·감사 → 바이트.
import { randomUUID } from 'node:crypto';
import {
  RESEARCH_COLUMNS,
  RESEARCH_EXPORT_TTL_MS,
  RESEARCH_WINDOW_MS,
  checkResearchWindow,
  denialAlertDue,
  pseudonymizationLogRow,
  recentDenialCount,
  researchAuditRecord,
  researchDesignationProblem,
  researchExportSessionAllowed,
  researchFetchAllowed,
  researchFileProblem,
  researchOutputColumns,
  researchQuotaExceeded,
  type ResearchActor,
  type ResearchExportOutcome,
  type ResearchExportRecord,
  type ResearchFileProblem,
} from '../domain/research-export.js';
import type {
  PseudonymizationLog,
  ResearchAlerts,
  ResearchAuditSink,
  ResearchDesignations,
  ResearchExportBuffer,
  ResearchExportConfig,
  ResearchExportStore,
  ResearchSchedule,
  ResearchSilverSource,
} from '../domain/ports.js';

const DAY = 86_400_000;
const ALERT_WINDOW_MS = 600_000;

export class ResearchProblem extends Error {
  constructor(
    readonly type: string,
    readonly status: number,
    title: string,
    readonly retryAfter?: number,
  ) {
    super(title);
  }
}

const dependencyUnavailable = (): ResearchProblem => new ResearchProblem('dependency-unavailable', 503, '의존 서비스를 잠시 쓸 수 없습니다');
const exportNotFound = (): ResearchProblem => new ResearchProblem('not-found', 404, '찾을 수 없습니다');

export interface ResearchExportsDeps {
  store: ResearchExportStore;
  buffer: ResearchExportBuffer;
  silver: ResearchSilverSource;
  audit: ResearchAuditSink;
  log: PseudonymizationLog;
  config: ResearchExportConfig;
  alerts: ResearchAlerts;
  identity: ResearchDesignations;
  schedule: ResearchSchedule;
  now: () => number;
  /** 관제 콘솔 화면의 출처(ADR-0544). 없으면 같은 출처의 fetch만 받는다 */
  consoleOrigin?: string;
  /** 만료 정리 실패를 로그·지표로 남긴다. 없으면 stderr JSON 줄을 쓴다. */
  onCleanupError?: (e: unknown) => void;
}

export interface ResearchIdempotency {
  key: string;
  requestHash: Uint8Array;
}

interface RequestBody {
  eventId: string;
  fromMs: number;
  toMs: number;
  reason: string;
}

const utcDayStart = (nowMs: number): number => {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

const latin1 = (bytes: Uint8Array, from: number, to: number): string =>
  Buffer.from(bytes.subarray(from, to)).toString('latin1');

const snapshotOf = (record: ResearchExportRecord): ResearchExportRecord => ({ ...record, columns: [...record.columns] });

const logCleanupError = (e: unknown): void => {
  const message = e instanceof Error ? e.message : String(e);
  process.stderr.write(`${JSON.stringify({ level: 'error', service: 'ops-svc', kind: 'research_export_cleanup_error', message })}\n`);
};

/** 만들기 결과: 올릴 바이트와 줄 수, 아니면 실패 까닭 */
type BuildResult = { readonly bytes: Uint8Array; readonly rowCount: number } | { readonly failure: ResearchFileProblem | 'SILVER_ERROR' };

export class ResearchExports {
  /** 만들기 멱등 기록(같은 계정·작업·키)과 처음 202 응답 스냅샷. DB 판은 뒤 통합에서 idempotency_record로 바꾼다. */
  readonly #idem = new Map<string, { hash: string; response: ResearchExportRecord }>();
  /** 같은 계정의 만들기를 한 번에 하나씩 처리한다(한도 확인과 put 사이의 경합을 닫는다). */
  readonly #tails = new Map<string, Promise<void>>();

  constructor(private readonly d: ResearchExportsDeps) {}

  async request(actor: ResearchActor, body: RequestBody, idem?: ResearchIdempotency): Promise<ResearchExportRecord> {
    return this.#serialize(actor.accountId, () => this.#doRequest(actor, body, idem));
  }

  async #doRequest(actor: ResearchActor, body: RequestBody, idem?: ResearchIdempotency): Promise<ResearchExportRecord> {
    const now = this.d.now();
    const designations = await this.#designations(actor);
    const designation = researchDesignationProblem(designations);
    if (designation) await this.#deny(actor, body, null, now, designation, 403);

    if (actor.role !== 'commander') await this.#deny(actor, body, null, now, 'pseudonym-handler-required', 403);
    if (!this.d.config.approvedReviewVersions.includes(this.d.config.allowlistVersion)) {
      await this.#deny(actor, body, null, now, 'pseudonymization-review-pending', 403);
    }

    // 멱등 재생도 지정·역할·검토 결과서를 다시 본 뒤, 처음 저장한 202 본문(status PENDING, 처음 createdAt)을 돌려준다.
    const idemKey = idem ? `${actor.accountId}\u0000${idem.key}` : null;
    if (idemKey && idem) {
      const seen = this.#idem.get(idemKey);
      const hash = Buffer.from(idem.requestHash).toString('hex');
      if (seen) {
        if (seen.hash !== hash) throw new ResearchProblem('idempotency-key-reused', 422, '같은 멱등 키를 다른 요청에 썼습니다');
        try {
          await this.d.store.get(seen.response.exportId);
        } catch {
          throw dependencyUnavailable();
        }
        return snapshotOf(seen.response);
      }
    }

    let schedule: { opensAtMs: number; saleEndsAtMs: number } | undefined;
    try {
      schedule = await this.d.schedule.get(body.eventId);
    } catch {
      throw dependencyUnavailable();
    }
    if (!schedule) await this.#deny(actor, body, null, now, 'about:blank', 422);
    const windowProblem = checkResearchWindow({ fromMs: body.fromMs, toMs: body.toMs, saleEndsAtMs: schedule!.saleEndsAtMs, nowMs: now });
    if (windowProblem) await this.#deny(actor, body, null, now, 'about:blank', 422);

    const dayStart = utcDayStart(now);
    const dayEnd = dayStart + DAY;
    let createdToday: number;
    try {
      createdToday = await this.d.store.countCreatedBetween({ accountId: actor.accountId, fromMs: dayStart, toMs: dayEnd });
    } catch {
      throw dependencyUnavailable();
    }
    if (researchQuotaExceeded(createdToday)) {
      const retryAfter = Math.max(1, Math.ceil((dayEnd - now) / 1000));
      await this.#deny(actor, body, null, now, 'about:blank', 429, retryAfter);
    }

    const record: ResearchExportRecord = {
      exportId: randomUUID(),
      eventId: body.eventId,
      createdBy: actor.accountId,
      createdBySessionId: actor.sessionId,
      createdByRole: actor.role,
      fromMs: body.fromMs,
      toMs: body.toMs,
      reason: body.reason,
      allowlistVersion: this.d.config.allowlistVersion,
      keyVersion: this.d.config.keyVersion,
      status: 'PENDING',
      createdAtMs: now,
      readyAtMs: null,
      expiresAtMs: now + RESEARCH_EXPORT_TTL_MS,
      rowCount: 0,
      columns: researchOutputColumns(),
      failureType: null,
      saleEndsAtMs: schedule!.saleEndsAtMs,
    };

    // 이용 내역 → 감사 → 레코드. 앞 단계가 실패하면 레코드를 남기지 않는다(§8.14).
    try {
      await this.d.log.append(
        pseudonymizationLogRow({ record, saleEndsAtMs: record.saleEndsAtMs, outcome: 'REQUESTED', rowCount: 0, nowMs: now }),
      );
    } catch {
      throw dependencyUnavailable();
    }
    try {
      await this.d.audit.append(researchAuditRecord({ record, outcome: 'REQUESTED', actorRole: actor.role, nowMs: now }));
    } catch {
      throw dependencyUnavailable();
    }
    try {
      await this.d.store.put(record);
    } catch {
      throw dependencyUnavailable();
    }
    if (idemKey && idem) {
      this.#idem.set(idemKey, { hash: Buffer.from(idem.requestHash).toString('hex'), response: snapshotOf(record) });
    }
    return record;
  }

  async buildDue(nowMs: number): Promise<number> {
    const pending = await this.d.store.listPending(nowMs, 10);
    let done = 0;
    for (const record of pending) {
      const built = await this.#build(record);
      const settled = 'failure' in built ? await this.#settleFailed(record, built.failure, nowMs) : await this.#settleReady(record, built, nowMs);
      if (settled) done += 1;
    }
    // 만료 레코드 정리(IR0419-01). 실패는 숨기지 않고 남기며 다음 tick이 다시 한다.
    try {
      await this.d.store.deleteExpired?.(nowMs);
    } catch (e) {
      (this.d.onCleanupError ?? logCleanupError)(e);
    }
    return done;
  }

  /** 원천에서 파일을 만들고 모양을 본다. 원천이 던지면 SILVER_ERROR다 */
  async #build(record: ResearchExportRecord): Promise<BuildResult> {
    try {
      const out = await this.d.silver.build({ eventId: record.eventId, fromMs: record.fromMs, toMs: record.toMs });
      const problem = researchFileProblem({
        byteLength: out.bytes.byteLength,
        head: latin1(out.bytes, 0, Math.min(6, out.bytes.byteLength)),
        tail: latin1(out.bytes, Math.max(0, out.bytes.byteLength - 6), out.bytes.byteLength),
        columns: out.columns,
        rowCount: out.rowCount,
      });
      return problem ? { failure: problem } : { bytes: out.bytes, rowCount: out.rowCount };
    } catch {
      return { failure: 'SILVER_ERROR' };
    }
  }

  /** 성공 빌드도 이용 내역을 먼저 남기고 레코드를 READY로 바꾼다. 기록이 실패하면 PENDING으로 두고(false) 다음 tick이 다시 한다. */
  async #settleReady(record: ResearchExportRecord, built: { readonly bytes: Uint8Array; readonly rowCount: number }, nowMs: number): Promise<boolean> {
    const ready: ResearchExportRecord = {
      ...record,
      status: 'READY',
      readyAtMs: nowMs,
      rowCount: built.rowCount,
      columns: [...RESEARCH_COLUMNS],
      failureType: null,
    };
    try {
      await this.d.buffer.put(record.exportId, built.bytes, record.expiresAtMs);
      await this.d.log.append(
        pseudonymizationLogRow({ record: ready, saleEndsAtMs: ready.saleEndsAtMs, outcome: 'READY', rowCount: ready.rowCount, nowMs }),
      );
      await this.d.store.update(ready);
      return true;
    } catch {
      // 버퍼·이용 내역·저장 중 하나가 실패하면 레코드는 PENDING 그대로다. 다음 tick이 다시 만든다.
      return false;
    }
  }

  /** 실패도 감사·이용 내역을 먼저 남기고 레코드를 FAILED로 바꾼다. 기록이 실패하면 PENDING으로 두고(false) 다시 시도한다. */
  async #settleFailed(record: ResearchExportRecord, failure: ResearchFileProblem | 'SILVER_ERROR', nowMs: number): Promise<boolean> {
    const failed: ResearchExportRecord = { ...record, status: 'FAILED', failureType: failure };
    try {
      await this.d.log.append(
        pseudonymizationLogRow({ record: failed, saleEndsAtMs: failed.saleEndsAtMs, outcome: 'FAILED', problemType: failure, rowCount: 0, nowMs }),
      );
      await this.d.audit.append(
        researchAuditRecord({ record: failed, outcome: 'FAILED', problemType: failure, actorRole: failed.createdByRole, nowMs }),
      );
      await this.d.store.update(failed);
      return true;
    } catch {
      // 기록을 남기지 못했으므로 FAILED로 닫지 않는다. PENDING으로 남겨 다음 tick이 다시 한다.
      return false;
    }
  }

  async receive(
    actor: ResearchActor,
    exportId: string,
    fetch: { mode?: string; site?: string; origin?: string },
  ): Promise<{ record: ResearchExportRecord; bytes: Uint8Array }> {
    const now = this.d.now();
    let record: ResearchExportRecord | null;
    try {
      record = await this.d.store.get(exportId);
    } catch {
      throw dependencyUnavailable();
    }
    if (!record) throw exportNotFound();

    const designations = await this.#designations(actor);
    if (researchDesignationProblem(designations)) {
      await this.#deny(actor, record, record, now, 'pseudonym-handler-required', 403);
    }
    if (!researchExportSessionAllowed(record, actor)) {
      await this.#deny(actor, record, record, now, 'pseudonym-handler-required', 403);
    }
    if (!researchFetchAllowed(fetch, this.d.consoleOrigin)) {
      await this.#deny(actor, record, record, now, 'pseudonym-handler-required', 403);
    }

    if (now >= record.expiresAtMs) throw exportNotFound();
    if (record.status === 'PENDING') {
      const retryAfter = Math.max(1, Math.ceil((record.expiresAtMs - now) / 1000));
      throw new ResearchProblem('research-export-not-ready', 409, '연구용 내보내기를 아직 만드는 중입니다', retryAfter);
    }
    if (record.status === 'FAILED') throw exportNotFound();
    let bytes: Uint8Array | null;
    try {
      bytes = await this.d.buffer.get(record.exportId, now);
    } catch {
      throw dependencyUnavailable();
    }
    if (!bytes) throw exportNotFound();

    try {
      await this.d.log.append(
        pseudonymizationLogRow({ record, saleEndsAtMs: record.saleEndsAtMs, outcome: 'RECEIVED', rowCount: record.rowCount, nowMs: now }),
      );
      await this.d.audit.append(researchAuditRecord({ record, outcome: 'RECEIVED', actorRole: actor.role, nowMs: now }));
    } catch {
      throw dependencyUnavailable();
    }
    return { record, bytes };
  }

  /** 같은 계정의 요청을 약속 사슬로 차례대로 처리한다. 한도 확인과 저장 사이에 다른 요청이 끼어들지 않게 한다. */
  async #serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.#tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    }
  }

  /** identity가 답하지 않으면 지정이 없는 것으로 본다. 그러면 거절(403)이 기록된다(authz-matrix §2 '닫히는 쪽으로 판정한다') */
  async #designations(actor: ResearchActor): Promise<readonly string[]> {
    try {
      return await this.d.identity.designations(actor.accountId);
    } catch {
      return [];
    }
  }

  /**
   * 거절을 저장소에 남기고 이용 내역·감사·경보를 쓴 뒤 Problem을 던진다.
   * record가 없으면(만들기 전 거절) 그 요청만의 임시 레코드를 만든다. 그 레코드는 저장하지 않는다.
   */
  async #deny(
    actor: ResearchActor,
    body: { eventId: string; fromMs: number; toMs: number; reason: string },
    existing: ResearchExportRecord | null,
    nowMs: number,
    problemType: string,
    status: number,
    retryAfter?: number,
  ): Promise<never> {
    const record: ResearchExportRecord = existing ?? {
      exportId: randomUUID(),
      eventId: body.eventId,
      createdBy: actor.accountId,
      createdBySessionId: actor.sessionId,
      createdByRole: actor.role,
      fromMs: body.fromMs,
      toMs: body.toMs,
      reason: body.reason,
      allowlistVersion: this.d.config.allowlistVersion,
      keyVersion: this.d.config.keyVersion,
      status: 'FAILED',
      createdAtMs: nowMs,
      readyAtMs: null,
      expiresAtMs: nowMs,
      rowCount: 0,
      columns: researchOutputColumns(),
      failureType: null,
      saleEndsAtMs: nowMs,
    };
    try {
      await this.d.store.recordDenial({ accountId: actor.accountId, atMs: nowMs, problemType });
      const denied = await this.d.store.countDeniedSince({ accountId: actor.accountId, sinceMs: nowMs - ALERT_WINDOW_MS });
      if (denialAlertDue(denied)) {
        await this.d.alerts.raise({ kind: 'RESEARCH_EXPORT_DENIALS', accountId: actor.accountId, count: denied, atMs: nowMs, severity: 'SEV3' });
      }
      await this.d.log.append(
        pseudonymizationLogRow({ record, saleEndsAtMs: record.saleEndsAtMs, outcome: 'DENIED', problemType, rowCount: 0, nowMs }),
      );
      await this.d.audit.append(
        researchAuditRecord({ record, outcome: 'DENIED', problemType, actorRole: actor.role, nowMs }),
      );
    } catch {
      throw dependencyUnavailable();
    }
    throw new ResearchProblem(problemType, status, status === 429 ? '요청이 너무 많습니다' : '요청을 처리할 수 없습니다', retryAfter);
  }
}

export const RESEARCH_EXPORT_SWEEP_MS = 5_000;

export interface ResearchExportSweep {
  tick(): Promise<void>;
  stop(): void;
}

/** PENDING 연구 내보내기를 주기적으로 buildDue에 넘긴다. main.ts가 서비스를 만든 뒤 켠다. */
export function startResearchExportSweep(d: {
  buildDue: (nowMs: number) => Promise<number>;
  now: () => number;
  intervalMs?: number;
  onError?: (e: unknown) => void;
}): ResearchExportSweep {
  let stopped = false;
  let running = false;
  const tick = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    try {
      await d.buildDue(d.now());
    } catch (e) {
      d.onError?.(e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => {
    void tick();
  }, d.intervalMs ?? RESEARCH_EXPORT_SWEEP_MS);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    tick,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
