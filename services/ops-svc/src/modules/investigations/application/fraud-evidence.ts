// F-04-14 증거 묶음·외부 게시물 응용 서비스(동결 로컬, LCH-290·LCH-300).
// 정본: docs/features/forensic-replay.md §6.7.6~§6.7.8, docs/api/openapi.yaml 태그 investigations.
import { ProblemError } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import type { ApprovalReauthVerifier } from '../../payouts/index.js';
import { activeMembers, nextSeqOf, type FraudCaseRecord } from '../domain/investigation.js';
import {
  DAY,
  EVIDENCE_CAPTURE_MAX_BYTES,
  authoritySelection,
  canonicalJson,
  complaintPacket,
  custodyRowHash,
  disposeAfterMs,
  maskCapture,
  promoterCsv,
  sha256Hex,
  validateExternalPost,
  verifyCustodyChain,
  type DataRequestScope,
  type EvidenceBundleRecord,
  type EvidenceExportKind,
  type EvidenceExportRecord,
  type EvidenceHoldReason,
  type ExternalPostRecord,
  type MaskRegion,
} from '../domain/fraud-evidence.js';
import type {
  EvidenceDataRequests,
  EvidenceInventory,
  EvidenceObjectStore,
  EvidenceSubmissionBuilder,
  ExternalPostCaptures,
  FraudAlerts,
  FraudCompensationCases,
  FraudEventInfo,
  FraudEvidenceStore,
  FraudInquiryReports,
  FraudSeatDirectory,
  IdempotentWrite,
  InvestigationAccessLog,
  InvestigationStore,
  MalwareScanner,
} from '../domain/ports.js';
import { toProblemError } from './problem-answer.js';
import { allItems, withCursorProblem } from './list-pages.js';
import { postsOf, replayOf } from './evidence-store-reads.js';
import { summaryView, bundleView } from './evidence-views.js';
import { createdCustody, custodyInput, EvidenceTrail } from './evidence-trail.js';
import { EvidenceIntegrity } from './evidence-integrity.js';
import { EvidenceHolds } from './evidence-holds.js';
import { EvidenceExports } from './evidence-exports.js';
import { EvidenceBuilder } from './evidence-builder.js';
import { iso } from './iso.js';

const HOUR = 3_600_000;
/** 한 바퀴에 회차마다 지우는 외부 게시물 수 [가정]. 남은 것은 다음 바퀴가 지운다 */
const POST_DISPOSE_BATCH = 500;
const invalidCursor = () => new ProblemError({ type: 'invalid-cursor' });
const contentTypeOf = (key: string): string => (key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
const viewKeyOf = (postId: string): string => `captures/${postId}/view.png`;
const originalKeyOf = (postId: string, ext: 'png' | 'jpg' | 'pdf'): string => `captures/${postId}/original.${ext}`;

export interface EvidenceBundlesDeps {
  store: FraudEvidenceStore;
  cases: InvestigationStore;
  objects: EvidenceObjectStore;
  inventory: EvidenceInventory;
  dataRequests: EvidenceDataRequests;
  submission: EvidenceSubmissionBuilder;
  eventInfo: FraudEventInfo;
  captures: ExternalPostCaptures;
  scanner: MalwareScanner;
  seats: FraudSeatDirectory;
  inquiries: FraudInquiryReports;
  alerts: FraudAlerts;
  access: InvestigationAccessLog;
  now: () => number;
  reauth?: ApprovalReauthVerifier;
  audit?: { append(r: { recordType: string; recordId: string; payload: Record<string, unknown>; nowMs: number }): Promise<void> };
  disposer?: import('../domain/ports.js').EvidenceDisposer;
}

export interface ExternalPostForm {
  eventId: string;
  url: string;
  capturedAtMs: number;
  source: 'REPORT' | 'MANUAL';
  reportCaseId?: string;
  claimedSeats?: string;
  postedAtMs?: number;
  maskRegions?: readonly MaskRegion[];
  capture: { name: string; bytes: Uint8Array };
}

export class EvidenceBundles {
  // #known: 자동 생성이 이미 처리한 사건 ID와 만들거나 연 묶음 ID(같은 일을 되풀이하지 않는다).
  // #autoRetry: 자동 생성이 실패한 사건(다음 정비에서 다시 시도한다).
  // #checkedEvents: 저장소를 한 번 훑은 회차(다른 경로가 묶음을 만들었을 수 있어 그 뒤에도 다시 찾는다).
  readonly #known = new Set<string>();
  readonly #autoRetry = new Set<string>();
  readonly #checkedEvents = new Set<string>();

  readonly #trail: EvidenceTrail;
  readonly #integrity: EvidenceIntegrity;
  readonly #holds: EvidenceHolds;
  readonly #exports: EvidenceExports;
  readonly #builder: EvidenceBuilder;

  constructor(private readonly d: EvidenceBundlesDeps) {
    this.#trail = new EvidenceTrail(d);
    this.#integrity = new EvidenceIntegrity(d);
    this.#holds = new EvidenceHolds(d, this.#trail);
    this.#exports = new EvidenceExports(d, this.#trail, this.#integrity);
    this.#builder = new EvidenceBuilder(d, this.#trail);
  }

  /** 조치가 끝난 사건(ACTIONED·OBJECTED·REVERSED)에만 증거 묶음을 자동으로 만든다. 그 밖의 상태면 아무것도 하지 않는다. */
  async autoCreate(i: { caseId: string; actorId: string | null }): Promise<void> {
    const c = await this.d.cases.getCase(i.caseId);
    if (!c || (c.status !== 'ACTIONED' && c.status !== 'OBJECTED' && c.status !== 'REVERSED')) return;
    await this.#autoCreateCase(c, i.actorId);
  }

  async create(actor: { accountId: string; role: string }, caseId: string, idem: IdempotentWrite, body: { reason: string }): Promise<Record<string, unknown>> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) return replay.result as Record<string, unknown>;
    const c = await this.d.cases.getCase(caseId);
    if (!c) throw new ProblemError({ type: 'not-found', detail: '사건을 찾을 수 없습니다' });
    if (c.status !== 'ACTIONED' && c.status !== 'OBJECTED' && c.status !== 'REVERSED') throw new ProblemError({ type: 'case-not-actioned', detail: '조치한 사건만 증거 묶음을 만들 수 있습니다' });
    if (body.reason.trim() === '') throw new ProblemError({ type: 'invalid-body', detail: '사유가 필요합니다' });
    const nowMs = this.d.now();
    const bundle = await this.#newBundle(c, actor.accountId, nowMs, body.reason);
    const view = bundleView(bundle, [{ ...(await createdCustody(bundle, actor.accountId, body.reason, nowMs)) }]);
    const out = await this.d.store.putBundle(bundle, custodyInput(actor.accountId, body.reason, nowMs), { idem, result: view });
    this.#known.add(bundle.bundleId);
    await this.#trail.audit('EVIDENCE_CREATED', { bundleId: bundle.bundleId, caseId }, nowMs);
    if (out.replayed) return (out.result as Record<string, unknown>) ?? view;
    return view;
  }

  async list(_actor: { accountId: string; role: string }, q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    const page = await withCursorProblem(this.d.store.listBundles(q), invalidCursor);
    return { items: page.items.map((b) => summaryView(b)), nextCursor: page.nextCursor };
  }

  /** 사건 상세 evidenceBundleIds를 만든 순서로 준다(IR-07). 저장소가 직접 못 주면 목록을 끝까지 읽어 시각·ID로 정렬한다. */
  async listBundleIdsForCase(eventId: string, caseId: string): Promise<readonly string[]> {
    if (this.d.store.listBundleIdsForCase) return this.d.store.listBundleIdsForCase(eventId, caseId);
    const found: EvidenceBundleRecord[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 100; page += 1) {
      const r = await this.d.store.listBundles({ eventId, limit: 100, ...(cursor ? { cursor } : {}) });
      found.push(...r.items.filter((b) => b.caseId === caseId));
      if (r.nextCursor === null) break;
      cursor = r.nextCursor;
    }
    return found.sort((a, b) => a.createdAtMs - b.createdAtMs || a.bundleId.localeCompare(b.bundleId)).map((b) => b.bundleId);
  }

  async get(actor: { accountId: string; role: string }, bundleId: string): Promise<Record<string, unknown>> {
    const bundle = await this.d.store.getBundle(bundleId);
    if (!bundle) throw new ProblemError({ type: 'not-found', detail: '증거 묶음을 찾을 수 없습니다' });
    if (bundle.status === 'DISPOSED') throw new ProblemError({ type: 'evidence-disposed' });
    this.#known.add(bundle.bundleId);
    const row = await this.d.store.appendCustody(bundle.bundleId, custodyInput(actor.accountId, null, this.d.now(), 'VIEWED'));
    const custody = await this.d.store.listCustody(bundle.bundleId);
    await this.d.access.record({
      accountId: actor.accountId,
      role: actor.role,
      action: 'EVIDENCE',
      caseId: bundle.caseId,
      eventId: bundle.eventId,
      rows: Math.max(1, bundle.files.length),
      detail: { bundleId: bundle.bundleId },
      outcome: 'ALLOWED',
    });
    await this.#trail.audit('EVIDENCE_VIEWED', { bundleId: bundle.bundleId, caseId: bundle.caseId }, this.d.now());
    return bundleView(bundle, custody.length > 0 ? custody : [row]);
  }

  async holdChange(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { holdReason: EvidenceHoldReason; basis: string }): Promise<Record<string, unknown>> {
    return this.#holds.holdChange(actor, bundleId, idem, body);
  }

  async holdEndRequest(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { basis: string }): Promise<Record<string, unknown>> {
    return this.#holds.holdEndRequest(actor, bundleId, idem, body);
  }

  async holdEndConfirm(
    actor: { accountId: string; role: string; sessionId?: string },
    bundleId: string,
    idem: IdempotentWrite,
    reauthToken: string | undefined,
  ): Promise<{ bundleId: string; caseId: string; holdEndedAt: string; disposeAfter: string }> {
    return this.#holds.holdEndConfirm(actor, bundleId, idem, reauthToken);
  }

  async export(actor: { accountId: string; role: string }, bundleId: string, idem: IdempotentWrite, body: { kind: EvidenceExportKind; dataRequestId?: string; reason: string }): Promise<Record<string, unknown>> {
    return this.#exports.export(actor, bundleId, idem, body);
  }

  /** 봉인된 묶음의 관리 연속성 기록 사슬과 파일 해시를 다시 확인한다. 정비 타이머가 주기적으로 부른다. */
  async verifyDue(_nowMs: number): Promise<{ checked: number; mismatched: number }> {
    const bundles = await this.#allBundles();
    let checked = 0;
    let mismatched = 0;
    for (const bundle of bundles) {
      if (bundle.status !== 'SEALED') continue;
      checked += 1;
      if (!(await this.#integrity.verifyBundle(bundle))) mismatched += 1;
    }
    return { checked, mismatched };
  }

  async disposeDue(nowMs: number): Promise<number> {
    const due = await this.d.store.listDueForDispose(nowMs, 1000);
    let n = 0;
    for (const bundle of due) {
      try {
        if (this.d.disposer) await this.d.disposer.dispose(bundle.s3Prefix);
        else if (this.d.objects.dispose) await this.d.objects.dispose(bundle.s3Prefix);
        else throw new Error('파기 포트가 없다');
      } catch {
        await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_DISPOSE_FAILED' });
        continue;
      }
      const next: EvidenceBundleRecord = { ...bundle, status: 'DISPOSED' };
      const input = custodyInput(null, '보존 기간 만료', nowMs, 'DISPOSED');
      try {
        const ok = await this.#trail.updateWithCustody(next, input, ['SEALED']);
        if (!ok) {
          await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_DISPOSE_FAILED' });
          continue;
        }
      } catch {
        await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_DISPOSE_FAILED' });
        continue;
      }
      await this.#trail.audit('EVIDENCE_DISPOSED', { bundleId: bundle.bundleId, caseId: bundle.caseId }, nowMs);
      n += 1;
    }
    return n;
  }

  async buildDue(_nowMs: number): Promise<number> {
    for (const caseId of [...this.#autoRetry]) {
      try {
        await this.autoCreate({ caseId, actorId: null });
        this.#autoRetry.delete(caseId);
      } catch {
        // 다음 정비에 다시 시도한다
      }
    }
    const due = await this.d.store.listDueForBuild(this.d.now(), 1000);
    let n = 0;
    for (const bundle of due) {
      if (!(await this.#builder.build(bundle))) continue;
      this.#known.add(bundle.bundleId);
      n += 1;
    }
    return n;
  }

  async #allBundles(): Promise<EvidenceBundleRecord[]> {
    if (this.d.store.listAllBundles) return this.d.store.listAllBundles(1000);
    const out: EvidenceBundleRecord[] = [];
    for (const id of this.#known) {
      const b = await this.d.store.getBundle(id);
      if (b) out.push(b);
    }
    return out;
  }

  async #findBundleForCase(c: FraudCaseRecord): Promise<EvidenceBundleRecord | null> {
    for await (const b of allItems((p) => this.d.store.listBundles({ eventId: c.eventId, ...p }))) if (b.caseId === c.caseId) return b;
    return null;
  }

  async #autoCreateCase(c: FraudCaseRecord, actorId: string | null): Promise<void> {
    if (this.#known.has(c.caseId)) return;
    if (this.#checkedEvents.has(c.eventId)) {
      // 같은 회차를 이미 훑었으면 저장소에 묶음이 없다는 뜻이다. 그래도 다른 경로가 만들었을 수 있어 한 번 더 본다.
      const found = await this.#findBundleForCase(c);
      if (found) {
        this.#known.add(c.caseId);
        return;
      }
    } else {
      const found = await this.#findBundleForCase(c);
      this.#checkedEvents.add(c.eventId);
      if (found) {
        this.#known.add(c.caseId);
        return;
      }
    }
    try {
      const bundle = await this.#newBundle(c, actorId, this.d.now(), '조치한 사건의 자동 증거 묶음');
      await this.d.store.putBundle(bundle, custodyInput(actorId, '조치한 사건의 자동 증거 묶음', this.d.now()));
      this.#known.add(c.caseId);
      this.#known.add(bundle.bundleId);
      this.#autoRetry.delete(c.caseId);
    } catch (e) {
      this.#autoRetry.add(c.caseId);
      throw e;
    }
  }

  async #newBundle(c: FraudCaseRecord, actorId: string | null, nowMs: number, reason: string): Promise<EvidenceBundleRecord> {
    const snapshot = await this.d.cases.latestSnapshot(c.eventId);
    const bundleId = randomUUID();
    return {
      bundleId,
      caseId: c.caseId,
      eventId: c.eventId,
      status: 'BUILDING',
      snapshotHash: snapshot?.invHash ?? '0'.repeat(64),
      manifestSha256: null,
      queries: {},
      s3Prefix: `evidence/${c.caseId}/${bundleId}/`,
      // 새 묶음은 이의(OBJECTION) 보존으로 시작한다. 이의 기간이 끝나기 전에는 파기하지 않는다.
      holdReason: 'OBJECTION',
      holdEndRequestedBy: null,
      holdEndRequestedAtMs: null,
      holdEndBasis: null,
      holdEndConfirmedBy: null,
      holdEndedAtMs: null,
      createdBy: actorId,
      createdAtMs: nowMs,
      files: [],
    };
  }
}

export class ExternalPosts {
  constructor(private readonly d: EvidenceBundlesDeps) {}

  async register(actor: { accountId: string; role: string }, idem: IdempotentWrite, form: ExternalPostForm): Promise<Record<string, unknown>> {
    const replay = await replayOf(this.d.store, idem);
    if (replay) return replay.result as Record<string, unknown>;
    if (!Number.isFinite(form.capturedAtMs)) throw new ProblemError({ type: 'invalid-body', detail: '수집 시각이 올바르지 않습니다' });
    if (form.capture.bytes.byteLength > EVIDENCE_CAPTURE_MAX_BYTES) throw new ProblemError({ type: 'external-post-capture-too-large' });
    const valid = (() => {
      try {
        return validateExternalPost({ url: form.url, source: form.source, capture: form.capture, ...(form.maskRegions ? { maskRegions: form.maskRegions } : {}) });
      } catch (e) {
        throw toProblemError(e) as Error;
      }
    })();
    if (form.source === 'REPORT') {
      if (!form.reportCaseId) throw new ProblemError({ type: 'external-post-source-invalid', detail: '신고 건이 필요합니다' });
      const report = await this.d.inquiries.publicPost({ reportCaseId: form.reportCaseId, eventId: form.eventId });
      if (!report || report.inquiryType !== 'RESALE_POST_REPORT') throw new ProblemError({ type: 'external-post-source-invalid', detail: '되팔이 게시물 신고 건만 등록할 수 있습니다' });
    }
    const postId = randomUUID();
    const key = originalKeyOf(postId, valid.extension);
    // 캡처는 먼저 격리 구역에 넣는다. 악성 코드 검사(scanDue)가 CLEAN으로 끝나야 원본·보기용 사본을 만든다.
    await this.d.captures.putQuarantine(key, form.capture.bytes, valid.mediaType);
    const matched = form.claimedSeats
      ? await this.d.seats.match({ eventId: form.eventId, claimedSeats: form.claimedSeats }).catch(() => [])
      : [];
    const nowMs = this.d.now();
    const post: ExternalPostRecord = {
      postId,
      eventId: form.eventId,
      url: valid.url,
      site: valid.site,
      capturedAtMs: form.capturedAtMs,
      postedAtMs: form.postedAtMs ?? null,
      source: form.source,
      reportCaseId: form.reportCaseId ?? null,
      claimedSeats: form.claimedSeats ?? null,
      maskRegions: form.maskRegions ?? [],
      captureKey: key,
      captureSha256: sha256Hex(form.capture.bytes),
      scanStatus: 'PENDING',
      matchedTicketIds: matched.map((m) => m.ticketId),
      registeredBy: actor.accountId,
      createdAtMs: nowMs,
    };
    const view = this.#postView(post);
    await this.d.access.record({ accountId: actor.accountId, role: actor.role, action: 'EXTERNAL_POST', eventId: form.eventId, rows: 1, detail: { operation: 'REGISTER', postId }, outcome: 'ALLOWED' });
    const out = await this.d.store.putPost(post, { idem, result: view });
    if (out.replayed) return (out.result as Record<string, unknown>) ?? view;
    if (matched.length > 0) await this.#postMatched(post, matched);
    return view;
  }

  async list(actor: { accountId: string; role: string }, q: { eventId: string; cursor?: string; limit: number }): Promise<{ items: Record<string, unknown>[]; nextCursor: string | null }> {
    const page = await withCursorProblem(this.d.store.listPosts(q), invalidCursor);
    await this.d.access.record({ accountId: actor.accountId, role: actor.role, action: 'EXTERNAL_POST', eventId: q.eventId, rows: page.items.length, detail: { operation: 'LIST' }, outcome: 'ALLOWED' });
    return { items: page.items.map((p) => this.#postView(p)), nextCursor: page.nextCursor };
  }

  async view(actor: { accountId: string; role: string }, postId: string): Promise<{ bytes: Uint8Array; contentType: 'image/png' }> {
    const post = await this.d.store.getPost(postId);
    if (!post) throw new ProblemError({ type: 'not-found', detail: '외부 게시물을 찾을 수 없습니다' });
    if (post.scanStatus === 'PENDING') throw new ProblemError({ type: 'external-post-scan-pending' });
    if (post.scanStatus !== 'CLEAN' || post.captureKey.endsWith('.pdf')) throw new ProblemError({ type: 'external-post-view-unavailable' });
    const bytes = await this.d.captures.get(viewKeyOf(postId));
    if (!bytes) throw new ProblemError({ type: 'external-post-view-unavailable', detail: '보기용 사본이 아직 없습니다' });
    await this.d.access.record({ accountId: actor.accountId, role: actor.role, action: 'EXTERNAL_POST', eventId: post.eventId, rows: 1, detail: { operation: 'VIEW', postId }, outcome: 'ALLOWED' });
    return { bytes, contentType: 'image/png' };
  }

  /** 검사 대기인 캡처를 한 바퀴 본다. 하나가 실패해도 나머지는 보고, 실패한 것은 검사 대기에 남아 다음 바퀴에 다시 본다 */
  async scanDue(_nowMs: number): Promise<number> {
    let n = 0;
    for (const post of await this.d.store.listPendingScans(1000)) {
      try {
        if (await this.#scan(post)) n += 1;
      } catch {
        // 읽을 수 없는 그림이나 저장소의 일시 오류 하나가 뒤의 캡처를 막지 않게 한다
      }
    }
    return n;
  }

  /** 결과를 적었으면 true. '위협 있음'은 경보를 먼저 열고 적는다: 거꾸로면 경보가 실패했을 때 다시 열 기회가 없다 */
  async #scan(post: ExternalPostRecord): Promise<boolean> {
    const result = await this.d.scanner.scan({ key: post.captureKey });
    if (result === 'PENDING') return false;
    if (result === 'THREAT') {
      await this.d.alerts.raise({ eventId: post.eventId, version: 1, severity: 'SEV2', kind: 'EXTERNAL_POST_THREAT' });
      await this.d.store.updatePost({ ...post, scanStatus: 'THREAT' });
      return true;
    }
    const bytes = await this.d.captures.get(post.captureKey);
    if (!bytes) return false;
    await this.d.captures.promote(post.captureKey, bytes, contentTypeOf(post.captureKey));
    const mediaType = post.captureKey.endsWith('.pdf') ? 'application/pdf' : post.captureKey.endsWith('.jpg') ? 'image/jpeg' : 'image/png';
    if (mediaType !== 'application/pdf') {
      const masked = await maskCapture({ bytes, mediaType, regions: post.maskRegions });
      if (masked) await this.d.captures.putView(viewKeyOf(post.postId), masked);
    }
    await this.d.store.updatePost({ ...post, scanStatus: 'CLEAN' });
    return true;
  }

  /** 공연일 + 30일이 지난 회차의 쓰이지 않은 수집본을 캡처와 행까지 지운다(docs/data.md §6). 지운 수를 돌려준다 */
  async disposeDue(nowMs: number): Promise<number> {
    let n = 0;
    for (const eventId of await this.d.store.listPostEvents()) {
      // 회차 하나를 읽지 못해도 나머지는 본다(다음 정비에 다시 본다)
      const event = await this.d.eventInfo.get(eventId).catch(() => null);
      if (!event || nowMs < event.showAtMs + 30 * DAY) continue;
      for (const post of await this.d.store.listDisposablePosts(eventId, POST_DISPOSE_BATCH)) {
        try {
          // 캡처를 먼저 지운다. 거꾸로면 캡처 지우기가 실패했을 때 어느 파일인지 아는 행이 이미 없다
          await this.#disposeCapture(`captures/${post.postId}/`);
          if (await this.d.store.erasePost(post.postId, nowMs)) n += 1;
        } catch {
          await this.d.alerts.raise({ eventId, version: 1, severity: 'SEV2', kind: 'EXTERNAL_POST_DISPOSE_FAILED' });
        }
      }
    }
    return n;
  }

  async #disposeCapture(prefix: string): Promise<void> {
    if (this.d.disposer?.disposeCapture) await this.d.disposer.disposeCapture(prefix);
    else if (this.d.disposer) await this.d.disposer.dispose(prefix);
    else await this.d.captures.dispose(prefix);
  }

  async postSeatTicketIds(eventId: string): Promise<readonly string[]> {
    return [...new Set((await postsOf(this.d.store, eventId)).flatMap((p) => p.matchedTicketIds))];
  }

  async #postMatched(post: ExternalPostRecord, matched: readonly { ticketId: string; accountId: string; seatLabel: string }[]): Promise<void> {
    const accounts = [...new Set(matched.map((m) => m.accountId))];
    const status = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'OBJECTED'] as const;
    for await (const c of allItems((p) => this.d.cases.listCases({ eventId: post.eventId, status, ...p }))) {
      if (!activeMembers(c).some((m) => accounts.includes(m.accountId))) continue;
      if (c.events.some((e) => e.kind === 'POST_MATCHED' && e.detail?.postId === post.postId)) continue;
      const event = {
        seq: nextSeqOf(c),
        kind: 'POST_MATCHED',
        actorId: post.registeredBy,
        note: null,
        detail: { postId: post.postId, ticketIds: matched.map((m) => m.ticketId), signal: 'POST_MATCH' },
        occurredAtMs: this.d.now(),
      };
      await this.d.cases.updateCase({ ...c, version: c.version + 1, events: [...c.events, event] }, c.version, [event], {}).catch(() => undefined);
    }
  }

  #postView(p: ExternalPostRecord): Record<string, unknown> {
    return {
      postId: p.postId,
      eventId: p.eventId,
      url: p.url,
      site: p.site,
      capturedAt: iso(p.capturedAtMs),
      postedAt: iso(p.postedAtMs),
      maskRegions: p.maskRegions.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h })),
      source: p.source,
      captureSha256: p.captureSha256,
      scanStatus: p.scanStatus,
      matchedTicketCount: p.matchedTicketIds.length,
      viewAvailable: p.scanStatus === 'CLEAN' && !p.captureKey.endsWith('.pdf'),
      registeredBy: p.registeredBy,
      createdAt: iso(p.createdAtMs),
    };
  }
}

/** 정비 타이머: 묶음 생성 → 검증 → 파기 → 외부 게시물 검사·파기를 한 바퀴씩 돌린다. 한 단계가 실패해도 다음 단계는 계속한다. */
export function startEvidenceSweep(o: { evidence: EvidenceBundles; posts: ExternalPosts; intervalMs: number; now?: () => number }): { tick(): Promise<void>; stop(): void } {
  const timer = setInterval(() => void tick(), o.intervalMs);
  timer.unref?.();
  // 검증은 묶음의 파일을 모두 다시 읽어 해시하므로 바퀴마다 하지 않고 하루 한 번만 한다(forensic-replay §6.7.2). 다시 띄우면 첫 바퀴에 한 번 한다
  let verifiedAtMs: number | undefined;
  const verifyDaily = async (now: number): Promise<void> => {
    if (verifiedAtMs !== undefined && now - verifiedAtMs < DAY) return;
    await o.evidence.verifyDue(now);
    verifiedAtMs = now;
  };
  // 게시물 파기는 회차마다 core-svc에 공연일을 묻는다. 기한이 날 단위라 한 시간에 한 번이면 된다
  let postsDisposedAtMs: number | undefined;
  const disposePostsHourly = async (now: number): Promise<void> => {
    if (postsDisposedAtMs !== undefined && now - postsDisposedAtMs < HOUR) return;
    await o.posts.disposeDue(now);
    postsDisposedAtMs = now;
  };
  async function tick(): Promise<void> {
    const now = o.now?.() ?? Date.now();
    const steps: (() => Promise<unknown>)[] = [
      () => o.evidence.buildDue(now),
      () => verifyDaily(now),
      () => o.evidence.disposeDue(now),
      () => o.posts.scanDue(now),
      () => disposePostsHourly(now),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch {
        // 한 단계의 일시 오류가 다음 단계와 프로세스를 멈추지 않게 한다(IR-07).
      }
    }
  }
  return { tick, stop: () => clearInterval(timer) };
}

export { disposeAfterMs, complaintPacket, promoterCsv, authoritySelection, maskCapture, validateExternalPost, custodyRowHash, verifyCustodyChain, sha256Hex, canonicalJson };
export type { DataRequestScope, EvidenceBundleRecord, EvidenceExportRecord, ExternalPostRecord, MaskRegion, FraudCompensationCases };
