// 시험·로컬용 이미지 작업 원장(메모리). DrizzleImageJobStore와 같은 규칙을 흉내 낸다:
// 원본 키로 멱등하고, reserve한 작업은 next_attempt_at이 비어 작업 워커가 집지 않는다.
import { uuidv7 } from '@peaket/platform';
import type { ImageJobKind, ImageJobRecord, ImageJobStore } from '../domain/image-job.js';

export class MemoryImageJobStore implements ImageJobStore {
  readonly rows = new Map<string, ImageJobRecord>();

  async enqueue(record: { sourceKey: string; kind: ImageJobKind; derivativeKeys?: string[] }, now: Date): Promise<ImageJobRecord | undefined> {
    const existing = this.rows.get(record.sourceKey);
    if (existing) return existing;
    const row: ImageJobRecord = {
      id: uuidv7({ now: () => now.getTime(), monotonicMs: () => now.getTime() }),
      sourceKey: record.sourceKey,
      kind: record.kind,
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: now,
      leaseUntil: null,
      resultStatus: null,
      width: null,
      height: null,
      derivativeKeys: record.derivativeKeys ?? [],
      rejectReason: null,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.set(record.sourceKey, row);
    return row;
  }

  async find(sourceKey: string): Promise<ImageJobRecord | undefined> {
    const row = this.rows.get(sourceKey);
    return row ? { ...row, derivativeKeys: [...row.derivativeKeys] } : undefined;
  }

  async save(record: ImageJobRecord, leaseUntil?: Date): Promise<boolean> {
    const row = this.rows.get(record.sourceKey);
    if (!row || row.id !== record.id) return false;
    // 집었던 lease가 그대로일 때만 쓴다(IR-08).
    if (leaseUntil !== undefined && row.leaseUntil?.getTime() !== leaseUntil.getTime()) return false;
    this.rows.set(record.sourceKey, { ...record, derivativeKeys: [...record.derivativeKeys] });
    return true;
  }

  async leaseDue(now: Date, limit: number, leaseMs: number): Promise<ImageJobRecord[]> {
    const due = [...this.rows.values()]
      .filter((r) => (r.status === 'PENDING' || r.status === 'SCANNING' || r.status === 'RETRYING') && r.nextAttemptAt !== null && r.nextAttemptAt <= now && (r.leaseUntil === null || r.leaseUntil < now))
      .sort((a, b) => a.nextAttemptAt!.getTime() - b.nextAttemptAt!.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
    const lease = new Date(now.getTime() + leaseMs);
    for (const row of due) {
      row.status = 'SCANNING';
      row.leaseUntil = lease;
      row.updatedAt = now;
    }
    return due.map((row) => ({ ...row, derivativeKeys: [...row.derivativeKeys] }));
  }

  /** 원본을 올리기 전에 자리만 잡는다. next_attempt_at이 비어 있어 워커가 집지 않고, activate가 채워야 집힌다 */
  async reserve(record: { id: string; sourceKey: string; kind: ImageJobKind; now: Date }): Promise<ImageJobRecord | undefined> {
    const existing = this.rows.get(record.sourceKey);
    if (existing) return existing;
    const row: ImageJobRecord = {
      id: record.id,
      sourceKey: record.sourceKey,
      kind: record.kind,
      status: 'PENDING',
      attempts: 0,
      nextAttemptAt: null,
      leaseUntil: null,
      resultStatus: null,
      width: null,
      height: null,
      derivativeKeys: [],
      rejectReason: null,
      createdAt: record.now,
      updatedAt: record.now,
    };
    this.rows.set(record.sourceKey, row);
    return { ...row, derivativeKeys: [] };
  }

  /** reserve가 잡아 둔 작업을 집을 수 있게 next_attempt_at을 채운다. 아직 자리만 잡힌 PENDING 행에만 듣는다 */
  async activate(sourceKey: string, now: Date): Promise<boolean> {
    const row = this.rows.get(sourceKey);
    if (!row || row.status !== 'PENDING' || row.nextAttemptAt !== null || row.resultStatus !== null) return false;
    row.nextAttemptAt = now;
    row.leaseUntil = null;
    row.updatedAt = now;
    return true;
  }

  async reject(sourceKey: string, reason: string, now: Date): Promise<void> {
    const row = this.rows.get(sourceKey);
    if (!row) return;
    row.status = 'DONE';
    row.nextAttemptAt = null;
    row.leaseUntil = null;
    row.resultStatus = 'REJECTED';
    row.derivativeKeys = [];
    row.rejectReason = reason;
    row.updatedAt = now;
  }
}
