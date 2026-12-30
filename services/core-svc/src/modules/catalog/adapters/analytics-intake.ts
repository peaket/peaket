// 분석 수집 자리(docs/features/analytics.md §3.2). 운영은 S3 버킷, 로컬은 폴더다. 반쯤 쓴 파일은 보이지 않는다.
import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import type { AnalyticsIntake, ReferenceFile } from '../domain/event-reference.js';

export class FolderAnalyticsIntake implements AnalyticsIntake {
  constructor(private readonly root: string) {}

  async put(file: ReferenceFile): Promise<void> {
    const target = join(this.root, file.path);
    const exists = await access(target).then(() => true, () => false);
    if (exists) return;
    await mkdir(dirname(target), { recursive: true });
    // 마감 실행기는 하위 폴더만 훑으므로 임시 파일은 뿌리에 둔다
    const draft = join(this.root, `.${basename(file.path)}.tmp`);
    await writeFile(draft, file.body, 'utf8');
    await rename(draft, target);
  }
}

const PRECONDITION_FAILED = 412;

export class S3AnalyticsIntake implements AnalyticsIntake {
  constructor(
    private readonly bucket: string,
    private readonly client: Pick<S3Client, 'send'>,
  ) {}

  async put(file: ReferenceFile): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: file.path,
          Body: file.body,
          ContentType: 'application/x-ndjson',
          IfNoneMatch: '*',
          // 마감 실행기는 이 해시가 없거나 내용과 다르면 싣지 않는다
          ChecksumAlgorithm: 'SHA256',
        }),
      );
    } catch (err) {
      // 다른 릴레이나 지난 실행이 이미 올린 파일이다
      if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === PRECONDITION_FAILED) return;
      throw err;
    }
  }
}

/** 버킷(PEAKET_ANALYTICS_INTAKE_BUCKET)이나 폴더(PEAKET_ANALYTICS_INTAKE_DIR). 둘 다 없으면 undefined, 둘 다 있으면 던진다 */
export function analyticsIntakeFromEnv(env: Readonly<Record<string, string | undefined>>): AnalyticsIntake | undefined {
  const bucket = env.PEAKET_ANALYTICS_INTAKE_BUCKET?.trim();
  const dir = env.PEAKET_ANALYTICS_INTAKE_DIR?.trim();
  if (bucket && dir) throw new Error('PEAKET_ANALYTICS_INTAKE_BUCKET과 PEAKET_ANALYTICS_INTAKE_DIR을 함께 줄 수 없다');
  if (dir) return new FolderAnalyticsIntake(dir);
  if (!bucket) return undefined;
  const endpoint = env.PEAKET_ANALYTICS_INTAKE_S3_ENDPOINT?.trim();
  const client = new S3Client({
    region: env.AWS_REGION ?? 'ap-northeast-2',
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: 10_000, throwOnRequestTimeout: true },
    ...(endpoint ? { endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
  });
  return new S3AnalyticsIntake(bucket, client);
}
