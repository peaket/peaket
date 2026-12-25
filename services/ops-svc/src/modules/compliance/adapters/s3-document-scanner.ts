// 법정 원본의 악성 코드 검사기(ADR-0579, ASVS v5.0.0-5.4.3). 파일을 직접 검사하지 않고, 저장소 쪽 검사기가 객체에 붙인 결과 태그를 읽는다.
// 후기 사진(core-svc image-worker/scan.ts)과 같은 태그다. 운영은 관리형 S3 악성 코드 검사, 로컬은 tools/local/mock-malware-scanner.mjs가 붙인다.
// 태그가 없거나 모르는 값이면 PENDING이다. 검사했는지 모르는 파일을 CLEAN으로 넘기지 않는다.
import { GetObjectTaggingCommand, S3Client } from '@aws-sdk/client-s3';
import type { ComplianceScanStatus } from '../domain/compliance-document.js';
import type { ComplianceDocumentScanner } from '../domain/ports.js';

export const MALWARE_SCAN_TAG = 'GuardDutyMalwareScanStatus';

export function scanStatusOfTag(value: string | undefined): ComplianceScanStatus {
  if (value === 'NO_THREATS_FOUND') return 'CLEAN';
  if (value === 'THREATS_FOUND') return 'THREAT';
  return 'PENDING';
}

export interface S3DocumentScannerOptions {
  readonly bucket: string;
  readonly region?: string;
  readonly endpoint?: string;
  readonly client?: Pick<S3Client, 'send'>;
}

export class S3TagDocumentScanner implements ComplianceDocumentScanner {
  readonly #client: Pick<S3Client, 'send'>;

  constructor(private readonly o: S3DocumentScannerOptions) {
    if (!o.bucket) throw new Error('법정 원본 버킷 이름이 없다');
    this.#client =
      o.client ??
      new S3Client({
        region: o.region ?? process.env.AWS_REGION ?? 'ap-northeast-2',
        retryMode: 'standard',
        maxAttempts: 3,
        ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
      });
  }

  /** 태그를 읽지 못하면 던진다(부르는 쪽이 PENDING으로 두고 다음 바퀴에 다시 본다) */
  async scan(input: { readonly key: string }): Promise<ComplianceScanStatus> {
    const out = await this.#client.send(new GetObjectTaggingCommand({ Bucket: this.o.bucket, Key: input.key }));
    return scanStatusOfTag(out.TagSet?.find((t) => t.Key === MALWARE_SCAN_TAG)?.Value);
  }
}

/** 검사기를 켜는 환경 값과, 검사할 버킷·흉내 S3 주소의 이름 */
interface ScannerEnvNames {
  readonly mode: string;
  readonly bucket: string;
  readonly endpoint: string;
}

/**
 * 켜는 값이 's3-tag'일 때만 켠다. 비우면 undefined이고 파일은 검사 대기에 머문다.
 * 운영의 태그는 돈이 드는 관리형 검사가 붙이므로 기본으로 켜지 않는다(소유자 답 다15·D25-15).
 */
function scannerFromEnv(env: Record<string, string | undefined>, names: ScannerEnvNames): S3TagDocumentScanner | undefined {
  const mode = env[names.mode]?.trim() || 'off';
  if (mode === 'off') return undefined;
  if (mode !== 's3-tag') throw new Error(`${names.mode}는 off나 s3-tag다`);
  const bucket = env[names.bucket];
  const endpoint = env[names.endpoint];
  if (!bucket) throw new Error(`${names.mode}=s3-tag에는 ${names.bucket}이 있어야 한다`);
  return new S3TagDocumentScanner({ bucket, ...(endpoint ? { endpoint } : {}) });
}

/** 법정 원본의 검사기 */
export const complianceScannerFromEnv = (env: Record<string, string | undefined>): S3TagDocumentScanner | undefined =>
  scannerFromEnv(env, { mode: 'PEAKET_COMPLIANCE_SCANNER', bucket: 'PEAKET_COMPLIANCE_BUCKET', endpoint: 'PEAKET_COMPLIANCE_S3_ENDPOINT' });

/** 조사 화면의 외부 게시물 캡처 검사기. 검사 전 캡처는 격리 버킷에만 있으므로 그 버킷의 태그를 읽는다 */
export const evidenceCaptureScannerFromEnv = (env: Record<string, string | undefined>): S3TagDocumentScanner | undefined =>
  scannerFromEnv(env, { mode: 'PEAKET_EVIDENCE_SCANNER', bucket: 'PEAKET_EVIDENCE_QUARANTINE_BUCKET', endpoint: 'PEAKET_EVIDENCE_S3_ENDPOINT' });
