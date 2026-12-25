// 법정 원본·제출 파일 S3 저장소(운영 배선용, F-07-11). 증거 객체 저장소(S3EvidenceObjectStore)와 같은 방식으로
// 서버가 만든 키에만 쓰고, 읽기는 내려받기 경로만 한다. 버킷·KMS 키는 정본(docs/infra.md)에 아직 없어
// AppModule이 자동으로 켜지 않는다. 배포 값이 정해지면 wiring에서 이 클래스를 넘긴다.
import { DeleteObjectCommand, GetObjectCommand, ListObjectVersionsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { ComplianceDocumentBlobs, ComplianceDocumentDisposer } from '../domain/ports.js';

const RETRY = { retryMode: 'standard' as const, maxAttempts: 3 };
const isNotFound = (e: unknown): boolean => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return x?.name === 'NoSuchKey' || x?.name === 'NotFound' || x?.name === 'NoSuchBucket' || x?.$metadata?.httpStatusCode === 404;
};

export interface S3ComplianceDocumentBlobsOptions {
  bucket: string;
  region?: string;
  endpoint?: string;
  /** 있으면 SSE-KMS, 없으면 SSE-S3(AES256)로 저장한다 */
  kmsKeyId?: string;
  client?: Pick<S3Client, 'send'>;
}

export class S3ComplianceDocumentBlobs implements ComplianceDocumentBlobs, ComplianceDocumentDisposer {
  readonly #client: Pick<S3Client, 'send'>;
  readonly #bucket: string;
  readonly #kmsKeyId?: string;

  constructor(o: S3ComplianceDocumentBlobsOptions) {
    if (!o.bucket) throw new Error('법정 원본 버킷 이름이 없다');
    this.#bucket = o.bucket;
    this.#kmsKeyId = o.kmsKeyId;
    this.#client =
      o.client ??
      new S3Client({
        region: o.region ?? process.env.AWS_REGION ?? 'ap-northeast-2',
        ...RETRY,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
      });
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.#bucket,
        Key: key,
        Body: Buffer.from(bytes),
        ContentLength: bytes.byteLength,
        ContentType: 'application/octet-stream',
        ...(this.#kmsKeyId ? { ServerSideEncryption: 'aws:kms' as const, SSEKMSKeyId: this.#kmsKeyId } : { ServerSideEncryption: 'AES256' as const }),
      }),
    );
  }

  /** 판을 남기는 버킷이면 지우기만 해서는 앞 판이 남는다. 그 키의 판과 지움 표시를 모두 지운다 */
  async dispose(key: string): Promise<void> {
    let keyMarker: string | undefined;
    let versionMarker: string | undefined;
    do {
      const page = await this.#client.send(
        new ListObjectVersionsCommand({ Bucket: this.#bucket, Prefix: key, ...(keyMarker ? { KeyMarker: keyMarker } : {}), ...(versionMarker ? { VersionIdMarker: versionMarker } : {}) }),
      );
      // Prefix는 앞부분만 견준다. 같은 앞부분을 가진 다른 문서는 건드리지 않는다
      for (const v of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
        if (v.Key === key && v.VersionId) await this.#client.send(new DeleteObjectCommand({ Bucket: this.#bucket, Key: key, VersionId: v.VersionId }));
      }
      keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
      versionMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined;
    } while (keyMarker);
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      const out = await this.#client.send(new GetObjectCommand({ Bucket: this.#bucket, Key: key }));
      return out.Body ? new Uint8Array(await out.Body.transformToByteArray()) : undefined;
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  }
}
