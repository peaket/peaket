// 증거 묶음에 한 일의 기록: 관리 연속성 기록(custody)과 감사.
import { custodyRowHash, type CustodyRecord, type EvidenceBundleRecord, type EvidenceBundleStatus } from '../domain/fraud-evidence.js';
import type { IdempotentWrite } from '../domain/ports.js';
import type { EvidenceBundlesDeps } from './fraud-evidence.js';

/** 이번 쓰기가 더할 기록까지 넣은 목록. 멱등 재생이 첫 응답과 같은 줄을 돌려주게, 저장하기 전에 결과를 만든다 */
export function withNextCustody(rows: readonly CustodyRecord[], input: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>): readonly CustodyRecord[] {
  return [...rows, { ...input, seq: (rows.at(-1)?.seq ?? 0) + 1, prevHash: '', rowHash: '' } as CustodyRecord];
}

export function custodyInput(
  actorId: string | null,
  reason: string | null,
  occurredAtMs: number,
  action: CustodyRecord['action'] = 'CREATED',
  exportKind: CustodyRecord['exportKind'] = null,
  dataRequestId: string | null = null,
): Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'> {
  return { action, actorId, reason, exportKind, dataRequestId, occurredAtMs };
}

export async function createdCustody(bundle: EvidenceBundleRecord, actorId: string | null, reason: string | null, nowMs: number): Promise<CustodyRecord> {
  return { ...bundle, seq: 1, ...custodyInput(actorId, reason, nowMs), prevHash: null, rowHash: custodyRowHash({ bundleId: bundle.bundleId, seq: 1, ...custodyInput(actorId, reason, nowMs), prevHash: null }) };
}

export class EvidenceTrail {
  constructor(private readonly d: Pick<EvidenceBundlesDeps, 'store' | 'audit'>) {}

  async updateWithCustody(
    next: EvidenceBundleRecord,
    custody: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>,
    expected: readonly EvidenceBundleStatus[],
    o?: { idem?: IdempotentWrite; result?: unknown },
  ): Promise<boolean> {
    // 저장소가 묶음 갱신과 관리 연속성 기록 추가를 한 트랜잭션에 할 수 있으면 그 길을 쓴다.
    // 없으면(메모리 판 등) 갱신이 성공한 뒤에 관리 연속성 기록을 따로 남긴다.
    if (this.d.store.updateBundleWithCustody) return this.d.store.updateBundleWithCustody(next, custody, expected, o);
    if (!(await this.d.store.updateBundle(next, expected))) return false;
    await this.d.store.appendCustody(next.bundleId, custody);
    return true;
  }

  /** 제품 저장소는 putExport가 같은 트랜잭션에 EXPORTED를 넣는다. 시험 저장소처럼 빠진 경우만 덧붙인다. */
  async ensureExportCustody(bundleId: string, input: Omit<CustodyRecord, 'seq' | 'prevHash' | 'rowHash'>): Promise<void> {
    const rows = await this.d.store.listCustody(bundleId);
    const last = rows.at(-1);
    if (last?.action === 'EXPORTED' && last.exportKind === input.exportKind && last.dataRequestId === input.dataRequestId && last.reason === input.reason) return;
    await this.d.store.appendCustody(bundleId, input);
  }

  async audit(action: string, payload: Record<string, unknown>, nowMs: number): Promise<void> {
    try {
      await this.d.audit?.append({ recordType: 'ADMIN_DATA_ACCESS', recordId: String(payload.caseId ?? payload.bundleId ?? ''), payload: { action, ...payload }, nowMs });
    } catch {
      // 감사 기록 실패는 관리 연속성 기록과 별개다. 정비가 다음에 다시 남긴다.
    }
  }
}
