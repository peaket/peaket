// 분석 수집 자리에 파일을 쓴다: 운영은 S3 버킷, local은 폴더(docs/features/analytics.md §3.2).
// 이름이 내용에서 나온다(<회차>-<SHA-256 앞 16자>.jsonl). 바뀌지 않은 회차는 같은 파일이라 마감 실행기가 다시 싣지 않는다.
import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { OpsRecordFolder, OpsRecordIntake } from '../domain/ops-record.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fileName(eventId: string, body: string): string {
  if (!UUID.test(eventId)) throw new Error('수집 파일 이름의 회차 ID가 UUID가 아니다');
  return `${eventId}-${createHash('sha256').update(body).digest('hex').slice(0, 16)}.jsonl`;
}

export class FileOpsRecordIntake implements OpsRecordIntake {
  constructor(private readonly root: string) {}

  async write(folder: OpsRecordFolder, eventId: string, body: string): Promise<void> {
    const name = fileName(eventId, body);
    await mkdir(join(this.root, folder), { recursive: true });
    // 실행기는 하위 폴더만 훑으므로 뿌리의 임시 이름에 다 쓴 뒤 옮긴다
    const unfinished = join(this.root, `.${folder}-${name}.tmp`);
    await writeFile(unfinished, body, 'utf8');
    await rename(unfinished, join(this.root, folder, name));
  }
}

export class S3OpsRecordIntake implements OpsRecordIntake {
  constructor(
    private readonly bucket: string,
    private readonly client: Pick<S3Client, 'send'>,
  ) {}

  async write(folder: OpsRecordFolder, eventId: string, body: string): Promise<void> {
    // 마감 실행기는 이 해시가 없거나 내용과 다르면 싣지 않는다
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: `${folder}/${fileName(eventId, body)}`, Body: body, ContentType: 'application/x-ndjson', ChecksumAlgorithm: 'SHA256' }));
  }
}

/** 버킷(PEAKET_ANALYTICS_INTAKE_BUCKET)이나 폴더(PEAKET_ANALYTICS_INTAKE_DIR) 가운데 꼭 하나를 고른다. 없거나 둘 다면 undefined */
export function opsRecordIntakeFromEnv(env: Readonly<Record<string, string | undefined>>): OpsRecordIntake | undefined {
  const bucket = env.PEAKET_ANALYTICS_INTAKE_BUCKET?.trim();
  const dir = env.PEAKET_ANALYTICS_INTAKE_DIR?.trim();
  if (Boolean(bucket) === Boolean(dir)) return undefined;
  if (dir) return new FileOpsRecordIntake(dir);
  const endpoint = env.PEAKET_ANALYTICS_INTAKE_S3_ENDPOINT?.trim();
  const client = new S3Client({
    region: env.AWS_REGION ?? 'ap-northeast-2',
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: 10_000, throwOnRequestTimeout: true },
    ...(endpoint ? { endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
  });
  return new S3OpsRecordIntake(bucket!, client);
}
