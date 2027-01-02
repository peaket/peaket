// 증거 묶음 내보내기(forensic-replay §6.7.7): 공통 확인 뒤 양식 셋(AUTHORITY·PROMOTER·COMPLAINT)으로 갈린다.
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { activeMembers, type FraudClusterRecord } from '../domain/investigation.js';
import {
  DAY,
  BULK_EXPORT_ROWS,
  EXPORT_DAILY_LIMIT,
  EXPORT_VOLUME_CHECK,
  authorityPosts,
  authoritySelection,
  canonicalJson,
  complaintPacket,
  promoterCsv,
  sha256Hex,
  type DataRequestScope,
  type EvidenceBundleRecord,
  type EvidenceExportKind,
  type EvidenceExportRecord,
  type ExternalPostRecord,
  type PromoterCase,
} from '../domain/fraud-evidence.js';
import type { IdempotentWrite } from '../domain/ports.js';
import { postsOf, replayOf } from './evidence-store-reads.js';
import { exportView } from './evidence-views.js';
import { custodyInput, type EvidenceTrail } from './evidence-trail.js';
import type { EvidenceIntegrity } from './evidence-integrity.js';
import type { EvidenceBundlesDeps } from './fraud-evidence.js';

interface EvidenceExportBody {
  readonly kind: EvidenceExportKind;
  readonly dataRequestId?: string;
  readonly reason: string;
}

/** 양식과 상관없는 확인을 모두 지난 내보내기 한 건. 양식마다의 내보내기가 받는다 */
interface EvidenceExportJob {
  readonly actor: { accountId: string; role: string };
  readonly bundleId: string;
  readonly bundle: EvidenceBundleRecord;
  readonly idem: IdempotentWrite;
  readonly body: EvidenceExportBody;
  readonly nowMs: number;
  readonly posts: readonly ExternalPostRecord[];
  /** 접속기록에 실을 표시(하루 건수 확인) */
  readonly detail: Readonly<Record<string, unknown>>;
}

export class EvidenceExports {
  readonly #trail: EvidenceTrail;
  readonly #integrity: EvidenceIntegrity;

  constructor(private readonly d: Pick<EvidenceBundlesDeps, 'store' | 'cases' | 'access' | 'now' | 'dataRequests' | 'inventory' | 'submission' | 'eventInfo'>, trail: EvidenceTrail, integrity: EvidenceIntegrity) {
    this.#trail = trail;
    this.#integrity = integrity;
  }

  /** 내보내기의 접속기록. 파일을 만들어 남기기 전에 부른다: 기록하지 못하면 내보내지 않는다(ADR-0578) */
  async #recordExport(actor: { accountId: string; role: string }, bundle: EvidenceBundleRecord, rows: number, body: { reason: string }, detail: Record<string, unknown>): Promise<void> {
    await this.d.access.record({ accountId: actor.accountId, role: actor.role, action: 'EVIDENCE_EXPORT', eventId: bundle.eventId, caseId: bundle.caseId, rows, reason: body.reason, detail: { ...detail, bundleId: bundle.bundleId }, outcome: 'ALLOWED' });
  }

  async export(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { kind: EvidenceExportKind; dataRequestId?: string; reason: string }): Promise<Record<string, unknown>> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) {
      const again = replay.result as Record<string, unknown>;
      const b = await this.d.store.getBundle(bundleId);
      if (b) await this.#recordExport(actor, b, Number(again.rows ?? 1), body, { replayed: true });
      return again;
    }
    if (!body || (body.kind !== 'AUTHORITY' && body.kind !== 'PROMOTER' && body.kind !== 'COMPLAINT')) throw new ProblemError({ type: 'invalid-body', detail: '내보내기 양식이 올바르지 않습니다' });
    if (typeof body.reason !== 'string' || body.reason.trim() === '') throw new ProblemError({ type: 'invalid-body', detail: '사유가 필요합니다' });
    const bundle = await this.#exportableBundle(bundleId);
    const count = await this.#exportsTodayWithinLimit(actor, bundle);
    const nowMs = this.d.now();
    // count는 이번 내보내기 앞의 수다. 이번 것까지 세어 하루 5건을 넘으면 표시한다(internal-management-plan §4.2)
    const detail = count + 1 > EXPORT_VOLUME_CHECK ? { volumeCheck: 'INV_EXPORT_VOLUME' } : {};
    const posts = await postsOf(this.d.store, bundle.eventId);
    const job: EvidenceExportJob = { actor, bundleId, bundle, idem, body, nowMs, posts, detail };
    if (body.kind === 'AUTHORITY') return this.#exportToAuthority(job);
    if (body.kind === 'PROMOTER') return this.#exportToPromoter(job);
    return this.#exportComplaint(job);
  }

  /** 내보낼 수 있는 묶음: 봉인했고, 해시가 맞고, 쓴 기록 고정 판도 어긋나지 않았다 */
  async #exportableBundle(bundleId: string): Promise<EvidenceBundleRecord> {
    const bundle = await this.d.store.getBundle(bundleId);
    if (!bundle) throw new ProblemError({ type: 'not-found', detail: '증거 묶음을 찾을 수 없습니다' });
    if (bundle.status === 'DISPOSED') throw new ProblemError({ type: 'evidence-disposed' });
    if (bundle.status !== 'SEALED') throw new ProblemError({ type: 'evidence-not-sealed', detail: '봉인한 증거 묶음만 내보낼 수 있습니다' });
    if (!(await this.#integrity.verifyBundle(bundle))) throw new ProblemError({ type: 'evidence-integrity-mismatch' });
    // 묶음이 쓴 기록 고정 판이 하루 검증에서 어긋났으면 양식과 상관없이 막는다(forensic-replay §6.7.2 '검증')
    await this.#integrity.assertSnapshotsExportable(bundle.eventId, await this.#integrity.snapshotVersionsOf(bundle));
    return bundle;
  }

  /** 오늘(UTC) 이 계정이 이미 내보낸 수. 하루 한도에 닿았으면 거절을 접속기록에 남기고 429다 */
  async #exportsTodayWithinLimit(actor: { accountId: string; role: string }, bundle: EvidenceBundleRecord): Promise<number> {
    const since = this.d.now() - (this.d.now() % DAY);
    const count = await this.d.store.exportCountSince(actor.accountId, since);
    if (count >= EXPORT_DAILY_LIMIT) {
      await this.d.access.record({ accountId: actor.accountId, role: actor.role, action: 'EVIDENCE_EXPORT', eventId: bundle.eventId, caseId: bundle.caseId, rows: 0, detail: { reason: 'export-rate-limited' }, outcome: 'DENIED' });
      throw new ProblemError({ type: 'export-rate-limited', detail: '내보내기 하루 한도를 넘었습니다' });
    }
    return count;
  }

  /** 내보내기 기록과 관리 연속성 기록을 남기고 감사에 적는다. result는 같은 멱등 키의 재생이 돌려줄 값이다 */
  async #saveExport(job: EvidenceExportJob, made: Pick<EvidenceExportRecord, 'exportId' | 'kind' | 'dataRequestId' | 'documentId' | 'sha256' | 'rows'>, resultOf: (record: EvidenceExportRecord) => Record<string, unknown>): Promise<Record<string, unknown>> {
    const { actor, bundleId, bundle, body, nowMs } = job;
    const record: EvidenceExportRecord = {
      exportId: made.exportId,
      bundleId,
      kind: made.kind,
      dataRequestId: made.dataRequestId,
      documentId: made.documentId,
      sha256: made.sha256,
      rows: made.rows,
      reason: body.reason,
      actorId: actor.accountId,
      createdAtMs: nowMs,
    };
    const result = resultOf(record);
    const custody = custodyInput(actor.accountId, body.reason, nowMs, 'EXPORTED', made.kind, made.dataRequestId);
    await this.d.store.putExport(record, custody, { idem: job.idem, result });
    await this.#trail.ensureExportCustody(bundleId, custody);
    await this.#trail.audit('EVIDENCE_EXPORTED', { bundleId, caseId: bundle.caseId, kind: made.kind, rows: made.rows }, nowMs);
    return result;
  }

  /** 접수된 기관 요청 가운데 이 회차를 승인받은 것의 범위 */
  async #approvedScopeOf(bundle: EvidenceBundleRecord, dataRequestId: string | undefined): Promise<DataRequestScope> {
    if (!dataRequestId) throw new ProblemError({ type: 'data-request-required', detail: '접수된 기관 요청 번호가 필요합니다' });
    const scope = await this.d.dataRequests.approvedScope({ dataRequestId, eventId: bundle.eventId });
    if (!scope) throw new ProblemError({ type: 'data-request-not-found', detail: '기관 요청을 찾을 수 없습니다' });
    if (scope.eventId !== bundle.eventId) throw new ProblemError({ type: 'data-request-event-mismatch' });
    if (scope.status !== 'APPROVED') throw new ProblemError({ type: 'data-request-not-approved' });
    return scope;
  }

  /** AUTHORITY: 승인된 기관 요청 범위 안의 행만 골라 제출 파일을 만들고, 그 요청에 첨부한다. */
  async #exportToAuthority(job: EvidenceExportJob): Promise<Record<string, unknown>> {
    const { actor, bundle, body, posts } = job;
    const scope = await this.#approvedScopeOf(bundle, body.dataRequestId);
    const c = await this.d.cases.getCase(bundle.caseId);
    // 요청 대상자와 이 사건의 계정이 겹치는 부분만 낸다(forensic-replay §6.7.7). 겹치는 계정이 없으면 다른 사건·회차의 요청이다
    const members = c ? activeMembers(c).map((m) => m.accountId) : [];
    const targets = scope.accountIds ? new Set(scope.accountIds) : null;
    const accountIds = targets ? members.filter((a) => targets.has(a)) : members;
    if (accountIds.length === 0) throw new ProblemError({ type: 'data-request-event-mismatch', detail: '기관 요청의 대상자가 이 사건에 없습니다' });
    const snapshot = c ? await this.d.cases.latestSnapshot(c.eventId) : null;
    // AUTHORITY는 묶음의 파일이 아니라 마지막 판의 기록을 다시 읽으므로, 읽기 전에 그 판도 본다
    if (snapshot) await this.#integrity.assertSnapshotsExportable(bundle.eventId, [snapshot.version]);
    const inventory = await this.d.inventory.read({
      eventId: bundle.eventId,
      accountIds,
      fromMs: scope.fromMs,
      toMs: scope.toMs,
      snapshotVersions: snapshot ? [snapshot.version] : [],
      need: 'ROWS',
    });
    const rows = inventory.files.flatMap((f) => f.rows);
    const selection = authoritySelection({ rows, scope: { ...scope, accountIds } });
    const built = await this.d.submission.build({ scope, rows: selection.selected, posts: authorityPosts({ posts, rows, scope, accountIds }) });
    if (built.sha256 !== sha256Hex(built.bytes) || built.rows !== selection.selected.length) throw new ProblemError({ type: 'dependency-unavailable', detail: '제출 파일을 확인하지 못했습니다' });
    const detail = { ...job.detail, dataRequestId: scope.dataRequestId, ...(built.rows > BULK_EXPORT_ROWS ? { bulk: true } : {}) };
    // 접속기록을 남기지 못하면 제출 파일을 붙이지 않는다(붙이면 요청이 EXTRACTED로 넘어가 되돌릴 수 없다)
    await this.#recordExport(actor, bundle, built.rows, body, detail);
    const attached = await this.d.dataRequests.attachSubmission({
      dataRequestId: scope.dataRequestId,
      document: { mediaType: built.mediaType, bytes: built.bytes, sha256: built.sha256, rows: built.rows },
    });
    return this.#saveExport(
      job,
      { exportId: randomUUID(), kind: 'AUTHORITY', dataRequestId: scope.dataRequestId, documentId: attached.documentId, sha256: built.sha256, rows: built.rows },
      (record) => exportView(record),
    );
  }

  /** PROMOTER: 그 회차에서 끝난 사건을 요약한 CSV다. 건수만 담고 개인정보 원문은 넣지 않는다. */
  async #exportToPromoter(job: EvidenceExportJob): Promise<Record<string, unknown>> {
    const { actor, bundle, body } = job;
    const closed = await this.d.store.listClosedCases(bundle.eventId);
    const event = await this.d.eventInfo.get(bundle.eventId);
    if (!event) throw new ProblemError({ type: 'not-found', detail: '회차를 찾을 수 없습니다' });
    const csv = promoterCsv({ eventName: event.eventName, cases: closed as unknown as PromoterCase[] });
    const bytes = Buffer.from(csv, 'utf8');
    const sha = sha256Hex(bytes);
    const rows = closed.length;
    const exportId = randomUUID();
    const detail = { ...job.detail, ...(rows > BULK_EXPORT_ROWS ? { bulk: true } : {}) };
    await this.#recordExport(actor, bundle, rows, body, detail);
    return this.#saveExport(job, { exportId, kind: 'PROMOTER', dataRequestId: null, documentId: null, sha256: sha, rows }, () => ({ kind: 'PROMOTER', exportId, rows, sha256: sha, csv }));
  }

  /** COMPLAINT: 수사기관 제출용 사건 요약 JSON이다. 묶음 manifest 해시로 증거 파일과 연결한다. */
  async #exportComplaint(job: EvidenceExportJob): Promise<Record<string, unknown>> {
    const { actor, bundle, body, posts } = job;
    const c = await this.d.cases.getCase(bundle.caseId);
    if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    const cluster = (await this.d.cases.getCluster(c.clusterId)) ?? ({
      clusterId: c.clusterId,
      eventId: c.eventId,
      generation: 1,
      scoreBand: 'HIGH',
      accountCount: activeMembers(c).length,
      purchaseCount: activeMembers(c).reduce((n, m) => n + m.ticketCount, 0),
      limitPerPerson: 4,
      sharedAttributes: [],
      signals: [],
      snapshotVersion: 1,
      createdAtMs: c.createdAtMs,
      members: [],
    } as FraudClusterRecord);
    const event = await this.d.eventInfo.get(bundle.eventId);
    if (!event) throw new ProblemError({ type: 'not-found', detail: '회차를 찾을 수 없습니다' });
    const packet = complaintPacket({ caseRecord: c, cluster, event, posts, manifestSha256: bundle.manifestSha256 ?? '' });
    const bytes = Buffer.from(canonicalJson(packet), 'utf8');
    const sha = sha256Hex(bytes);
    const exportId = randomUUID();
    await this.#recordExport(actor, bundle, 1, body, job.detail);
    return this.#saveExport(job, { exportId, kind: 'COMPLAINT', dataRequestId: null, documentId: null, sha256: sha, rows: 1 }, () => packet);
  }
}
