// 증거 묶음의 무결성 확인: 관리 연속성 사슬·파일 해시·쓴 기록 고정 판(forensic-replay §6.7.2).
import { ProblemError } from '@peaket/platform';
import { sha256Hex, verifyCustodyChain, type EvidenceBundleRecord } from '../domain/fraud-evidence.js';
import type { EvidenceBundlesDeps } from './fraud-evidence.js';

export class EvidenceIntegrity {
  constructor(private readonly d: Pick<EvidenceBundlesDeps, 'store' | 'cases' | 'objects' | 'alerts'>) {}

  /** 봉인할 때 적은 판 목록. 목록이 없거나 비었으면 그 회차의 마지막 판으로 본다(판이 없으면 빈 목록) */
  async snapshotVersionsOf(bundle: EvidenceBundleRecord): Promise<number[]> {
    const recorded = bundle.queries.snapshots;
    const versions = Array.isArray(recorded) ? recorded.filter((v): v is number => Number.isInteger(v)) : [];
    if (versions.length > 0) return versions;
    const latest = await this.d.cases.latestSnapshot(bundle.eventId);
    return latest ? [latest.version] : [];
  }

  /** 판 가운데 하나라도 하루 검증이 MISMATCH로 적었으면 409다 */
  async assertSnapshotsExportable(eventId: string, versions: readonly number[]): Promise<void> {
    for (const version of versions) {
      if (await this.d.cases.isSnapshotExportBlocked(eventId, version)) throw new ProblemError({ type: 'evidence-integrity-mismatch', detail: '기록 고정 판의 해시가 맞지 않습니다' });
    }
  }

  async verifyBundle(bundle: EvidenceBundleRecord): Promise<boolean> {
    const custody = await this.d.store.listCustody(bundle.bundleId);
    if (!verifyCustodyChain(custody).ok) {
      await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_CUSTODY_MISMATCH' });
      return false;
    }
    if (bundle.status !== 'SEALED') return false;
    for (const f of bundle.files) {
      const bytes = await this.d.objects.get(`${bundle.s3Prefix}${f.name}`);
      if (!bytes || sha256Hex(bytes) !== f.sha256 || bytes.byteLength !== f.sizeBytes) {
        await this.d.alerts.raise({ eventId: bundle.eventId, version: 1, severity: 'SEV2', kind: 'EVIDENCE_INTEGRITY_MISMATCH' });
        return false;
      }
    }
    return true;
  }
}
