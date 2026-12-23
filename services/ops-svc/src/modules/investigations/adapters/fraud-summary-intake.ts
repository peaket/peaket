// 부정 예매 요약의 분석 수집 파일 쓰기(docs/features/analytics.md §3.2, ADR-0470 결정 2, ADR-0526).
// 이름은 ops-fraud-summary/<회차>-<시각>.jsonl이다. 마감 실행기(services/close-runner/src/intake.ts)가 이 이름의 폴더를 훑는다.
// 폴더 판은 임시 이름에 다 쓴 뒤 옮기고, S3 판은 객체 하나를 한 번에 올린다. 둘 다 반쯤 쓴 파일이 보이지 않는다.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { fraudSummaryJsonLines, type FraudSummaryRow } from '../domain/fraud-summary.js';
import type { FraudSummaryIntake } from '../domain/ports.js';

/** close-runner INTAKE_TARGETS의 하위 폴더 이름 */
export const FRAUD_SUMMARY_INTAKE_DIR = 'ops-fraud-summary';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fileName(eventId: string, atMs: number): string {
  if (!UUID.test(eventId)) throw new Error('수집 파일 이름의 회차 ID가 UUID가 아니다');
  return `${eventId}-${atMs}.jsonl`;
}

export class FileFraudSummaryIntake implements FraudSummaryIntake {
  constructor(private readonly root: string) {}

  async write(eventId: string, rows: readonly FraudSummaryRow[], atMs: number): Promise<void> {
    const name = fileName(eventId, atMs);
    const dir = join(this.root, FRAUD_SUMMARY_INTAKE_DIR);
    await mkdir(dir, { recursive: true });
    // 실행기는 하위 폴더만 훑으므로 임시 파일은 뿌리에 둔다
    const tmp = join(this.root, `.${FRAUD_SUMMARY_INTAKE_DIR}-${name}.tmp`);
    await writeFile(tmp, fraudSummaryJsonLines(rows), 'utf8');
    await rename(tmp, join(dir, name));
  }
}

export class S3FraudSummaryIntake implements FraudSummaryIntake {
  readonly #client: Pick<S3Client, 'send'>;

  constructor(private readonly o: { bucket: string; region?: string; endpoint?: string; client?: Pick<S3Client, 'send'> }) {
    this.#client =
      o.client ??
      new S3Client({
        region: o.region ?? 'ap-northeast-2',
        maxAttempts: 3,
        requestHandler: { connectionTimeout: 2_000, requestTimeout: 10_000, throwOnRequestTimeout: true },
        ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
      });
  }

  async write(eventId: string, rows: readonly FraudSummaryRow[], atMs: number): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.o.bucket,
        Key: `${FRAUD_SUMMARY_INTAKE_DIR}/${fileName(eventId, atMs)}`,
        Body: fraudSummaryJsonLines(rows),
        ContentType: 'application/x-ndjson',
        // 마감 실행기는 이 해시가 없거나 내용과 다르면 싣지 않는다(docs/features/analytics.md §3.2)
        ChecksumAlgorithm: 'SHA256',
      }),
    );
  }
}

/** 버킷(PEAKET_ANALYTICS_INTAKE_BUCKET)이나 폴더(PEAKET_ANALYTICS_INTAKE_DIR) 가운데 꼭 하나를 고른다. 없거나 둘 다면 undefined */
export function fraudSummaryIntakeFromEnv(env: Readonly<Record<string, string | undefined>>): FraudSummaryIntake | undefined {
  const bucket = env.PEAKET_ANALYTICS_INTAKE_BUCKET?.trim();
  const dir = env.PEAKET_ANALYTICS_INTAKE_DIR?.trim();
  if (bucket && dir) return undefined;
  if (bucket) {
    const endpoint = env.PEAKET_ANALYTICS_INTAKE_S3_ENDPOINT?.trim();
    return new S3FraudSummaryIntake({ bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) });
  }
  return dir ? new FileFraudSummaryIntake(dir) : undefined;
}
