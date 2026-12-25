// 조립에 포트가 없을 때 쓰는 닫힌 기본값(F-07-11).
// 재인증·파일 저장·추출 원천이 없으면 통과시키지 않고 403·503·PENDING으로 닫는다. 값을 지어내지 않는다.
import { ProblemError } from '@peaket/platform';
import type { AuthorityDataCounter, AuthorityExtractor, ComplianceDocumentBlobs, ComplianceDocumentDisposer, ComplianceDocumentScanner, ComplianceReauth } from '../domain/ports.js';

const storageUnavailable = () =>
  new ProblemError({ type: 'compliance-document-storage-unavailable', status: 503, title: '법정 원본 저장소를 쓸 수 없습니다', retryAfterSeconds: 5 });

export class UnavailableComplianceReauth implements ComplianceReauth {
  async verify(): Promise<never> {
    throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
  }
}

/** 악성 코드 검사 엔진이 붙기 전의 닫힌 대역. CLEAN으로 적지 않고 PENDING으로 남긴다 */
export class PendingComplianceScanner implements ComplianceDocumentScanner {
  async scan(): Promise<'PENDING'> {
    return 'PENDING';
  }
}

/** 행 수를 셀 원천이 아직 없다. 값을 지어내지 않고 rowCounts를 뺀다 */
export class UnavailableAuthorityData implements AuthorityDataCounter {
  async countRows(): Promise<undefined> {
    return undefined;
  }
}

/** 승인된 범위를 뽑을 원천이 아직 없다. 승인 기록만 남기고 APPROVED에 머문다 */
export class UnavailableAuthorityExtractor implements AuthorityExtractor {
  async extract(): Promise<undefined> {
    return undefined;
  }
}

/** 운영 조립에서 파일 저장소를 넘기지 않았을 때. DB에 바이트를 넣지 않기 위해 닫는다 */
export class UnavailableComplianceDocumentBlobs implements ComplianceDocumentBlobs {
  async put(): Promise<never> {
    throw storageUnavailable();
  }
  async get(): Promise<never> {
    throw storageUnavailable();
  }
}

/** 단위 시험·local 메모리 조립의 파일 저장소. 프로세스가 끝나면 사라진다 */
export class MemoryComplianceDocumentBlobs implements ComplianceDocumentBlobs, ComplianceDocumentDisposer {
  readonly objects = new Map<string, Uint8Array>();

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.objects.set(key, new Uint8Array(bytes));
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    const v = this.objects.get(key);
    return v ? new Uint8Array(v) : undefined;
  }

  async dispose(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
