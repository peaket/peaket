// 증거 묶음 만들기: 기록·사건·게시물을 파일로 모아 올리고 manifest와 함께 봉인한다.
import { canonicalJson, manifestOf, type EvidenceBundleRecord, type EvidenceFileRecord } from '../domain/fraud-evidence.js';
import type { EvidenceInventory } from '../domain/ports.js';
import { postsOf } from './evidence-store-reads.js';
import { custodyInput, type EvidenceTrail } from './evidence-trail.js';
import type { EvidenceBundlesDeps } from './fraud-evidence.js';
import { activeMembers } from '../domain/investigation.js';

export class EvidenceBuilder {
  readonly #trail: EvidenceTrail;

  constructor(private readonly d: Pick<EvidenceBundlesDeps, 'store' | 'cases' | 'inventory' | 'captures' | 'objects' | 'alerts' | 'now'>, trail: EvidenceTrail) {
    this.#trail = trail;
  }

  /** 봉인까지 끝냈으면 true. 원천을 못 읽거나 올린 파일이 어긋나면 false이고 다음 정비가 다시 본다 */
  async build(bundle: EvidenceBundleRecord): Promise<boolean> {
    const c = await this.d.cases.getCase(bundle.caseId);
    if (!c) return false;
    let inventory: Awaited<ReturnType<EvidenceInventory['read']>>;
    try {
      const snapshot = await this.d.cases.latestSnapshot(c.eventId);
      inventory = await this.d.inventory.read({
        eventId: c.eventId,
        accountIds: activeMembers(c).map((m) => m.accountId),
        // 사건을 연 때가 아니라 판매가 시작되기 전부터의 기록이 증거다. 회차 하나로 이미 좁혀져 있어 앞을 자르지 않는다
        fromMs: 0,
        toMs: this.d.now(),
        snapshotVersions: snapshot ? [snapshot.version] : [],
        need: 'ARROW',
      });
    } catch {
      return false;
    }
    const cluster = await this.d.cases.getCluster(c.clusterId);
    const posts = await postsOf(this.d.store, c.eventId);
    const files: { name: string; bytes: Uint8Array }[] = [];
    for (const f of inventory.files) files.push({ name: `records/${f.table}.arrow`, bytes: f.arrow });
    const caseForBundle = {
      caseId: c.caseId,
      eventId: c.eventId,
      clusterId: c.clusterId,
      status: c.status,
      reasonCategory: c.reasonCategory,
      cancelDeadlineAtMs: c.cancelDeadlineAtMs,
      appealDueAtMs: c.appealDueAtMs,
      approvalId: c.approvalId,
      outcomeLabel: c.outcomeLabel,
      version: c.version,
      createdAtMs: c.createdAtMs,
      closedAtMs: c.closedAtMs,
      members: c.members.map((m) => ({
        ticketCount: m.ticketCount,
        signals: m.signals,
        addedBy: m.addedBy,
        removedAtMs: m.removedAtMs,
        appealResult: m.appealResult,
        objectionResult: m.objectionResult,
        lockExpiresAtMs: m.lockExpiresAtMs,
      })),
      events: c.events.map((e) => ({ seq: e.seq, kind: e.kind, occurredAtMs: e.occurredAtMs })),
    };
    files.push({ name: 'case.json', bytes: Buffer.from(canonicalJson(caseForBundle), 'utf8') });
    files.push({ name: 'cluster.json', bytes: Buffer.from(canonicalJson(cluster ?? { clusterId: c.clusterId }), 'utf8') });
    files.push({ name: 'snapshots.json', bytes: Buffer.from(canonicalJson(inventory.snapshots), 'utf8') });
    files.push({ name: 'queries.json', bytes: Buffer.from(canonicalJson({ files: inventory.files.map((f) => ({ table: f.table, sql: f.sql })) }), 'utf8') });
    for (const p of posts) {
      const capture = await this.d.captures.get(p.captureKey);
      if (capture) {
        const ext = p.captureKey.endsWith('.pdf') ? 'pdf' : p.captureKey.endsWith('.jpg') ? 'jpg' : 'png';
        files.push({ name: `posts/${p.postId}/original.${ext}`, bytes: capture });
      }
      files.push({ name: `posts/${p.postId}.json`, bytes: Buffer.from(canonicalJson(p), 'utf8') });
    }
    const manifest = manifestOf({ caseId: c.caseId, eventId: c.eventId, createdAtMs: bundle.createdAtMs, files });
    for (const f of files) {
      const result = await this.d.objects.putOnce(`${bundle.s3Prefix}${f.name}`, f.bytes, 'application/octet-stream');
      if (result === 'DIFFERENT') {
        await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_OBJECT_CONFLICT' });
        return false;
      }
    }
    const manifestPut = await this.d.objects.putOnce(`${bundle.s3Prefix}manifest.json`, manifest.bytes, 'application/json');
    if (manifestPut === 'DIFFERENT') {
      await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_OBJECT_CONFLICT' });
      return false;
    }
    const listed: EvidenceFileRecord[] = [...manifest.files, { name: 'manifest.json', sha256: manifest.manifestSha256, sizeBytes: manifest.bytes.byteLength }].sort((a, b) => (a.name < b.name ? -1 : 1));
    const next: EvidenceBundleRecord = {
      ...bundle,
      status: 'SEALED',
      manifestSha256: manifest.manifestSha256,
      files: listed,
      queries: { files: inventory.files.map((f) => ({ table: f.table, sql: f.sql })), snapshots: inventory.snapshots.map((s) => s.version) },
    };
    if (!(await this.d.store.updateBundle(next, ['BUILDING']))) return false;
    await this.d.store.appendCustody(bundle.bundleId, custodyInput(null, `manifest:${manifest.manifestSha256}`, this.d.now(), 'SEALED'));
    await this.#trail.audit('EVIDENCE_SEALED', { bundleId: bundle.bundleId, caseId: bundle.caseId, manifestSha256: manifest.manifestSha256 }, this.d.now());
    return true;
  }
}
