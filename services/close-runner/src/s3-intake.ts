// 분석 수집 버킷 읽기(docs/features/analytics.md §3.2, ADR-0526). 정한 접두사(INTAKE_TARGETS)만 목록으로 보고, 읽기만 한다.
// 파일마다 네 가지를 확인한 뒤에만 내용을 넘긴다: 목록에서 본 그 객체인지(If-Match), 길이, 쓴 쪽이 남긴 SHA-256, 마지막 줄 끝.
// S3가 답하지 않거나 거절하면 던진다. 빈 목록으로 바꾸지 않는다.
import { createHash } from 'node:crypto';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { type IntakeFile, type IntakeSource, IntakeChanged, IntakeRejected } from './intake.js';

export interface S3IntakeOptions {
  readonly bucket: string;
  readonly region?: string;
  readonly endpoint?: string;
  /** 시험용 바꿔 끼우기 */
  readonly client?: Pick<S3Client, 'send'>;
}

const statusOf = (e: unknown): number | undefined => (e as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;

export function s3Intake(o: S3IntakeOptions): IntakeSource {
  const client =
    o.client ??
    new S3Client({
      region: o.region ?? 'ap-northeast-2',
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 2_000, requestTimeout: 15_000, throwOnRequestTimeout: true },
      // 해시는 아래에서 직접 대조한다(라이브러리는 해시가 없는 객체를 그냥 넘긴다)
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
    });

  async function read(key: string, etag: string, size: number): Promise<string> {
    let bytes: Uint8Array;
    let checksum: string | undefined;
    try {
      const res = await client.send(new GetObjectCommand({ Bucket: o.bucket, Key: key, IfMatch: etag, ChecksumMode: 'ENABLED' }));
      if (!res.Body) throw new Error('S3 답에 본문이 없다');
      bytes = await res.Body.transformToByteArray();
      checksum = res.ChecksumSHA256;
    } catch (e) {
      if (statusOf(e) === 412 || statusOf(e) === 404) throw new IntakeChanged('CHANGED');
      throw e;
    }
    if (checksum === undefined) throw new IntakeRejected('CHECKSUM_MISSING');
    if (bytes.byteLength !== size || createHash('sha256').update(bytes).digest('base64') !== checksum) throw new IntakeRejected('CHECKSUM_MISMATCH');
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new IntakeRejected('ENCODING');
    }
    // 쓰는 쪽은 줄마다 줄 끝을 붙인다. 마지막 줄 끝이 없으면 쓰다 만 내용이다
    if (text !== '' && !text.endsWith('\n')) throw new IntakeRejected('INCOMPLETE');
    return text;
  }

  return {
    async list(sub) {
      const prefix = `${sub}/`;
      const files: IntakeFile[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(new ListObjectsV2Command({ Bucket: o.bucket, Prefix: prefix, ...(token === undefined ? {} : { ContinuationToken: token }) }));
        for (const item of page.Contents ?? []) {
          const key = item.Key ?? '';
          // 콘솔이 만드는 빈 폴더 표시(접두사와 같은 키)는 파일이 아니다
          if (!key.startsWith(prefix) || key === prefix) continue;
          const etag = item.ETag ?? '';
          const size = item.Size ?? 0;
          files.push({ name: key.slice(prefix.length), size, etag, read: () => read(key, etag, size) });
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token !== undefined);
      return files;
    },
  };
}
