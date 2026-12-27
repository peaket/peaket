// 감사 앵커 버킷에서 런북 앵커의 모든 판을 읽는다(ADR-0535). 권한은 읽기뿐이다:
// s3:ListBucketVersions(접두사 runbook/v1/), s3:GetObjectVersion, s3:GetObjectRetention, 버킷 키의 kms:Decrypt.
import { GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand, S3Client, type DeleteMarkerEntry, type ObjectVersion } from '@aws-sdk/client-s3';
import { RUNBOOK_ANCHOR_PREFIX, type AnchorObject, type AnchorVersion } from '../domain/anchor.js';
import type { RunbookAnchorSource } from '../domain/ports.js';

/** 앵커 한 객체의 크기 상한. 넘으면 읽지 않는다(묶음 하나는 몇 KB다) */
const MAX_OBJECT_BYTES = 1_000_000;

function anchorVersionOf(v: ObjectVersion | DeleteMarkerEntry): AnchorVersion {
  if (!v.Key || !v.VersionId || !v.LastModified) throw new Error('버킷 목록에 이름·판·시각이 없는 줄이 있다');
  return { objectKey: v.Key, versionId: v.VersionId, storedAtMs: v.LastModified.getTime() };
}

export class S3RunbookAnchorSource implements RunbookAnchorSource {
  readonly #client: Pick<S3Client, 'send'>;

  constructor(private readonly o: { readonly bucket: string; readonly endpoint?: string; readonly region?: string; readonly client?: Pick<S3Client, 'send'> }) {
    this.#client =
      o.client ??
      new S3Client({
        region: o.region ?? process.env.AWS_REGION ?? 'ap-northeast-2',
        retryMode: 'standard',
        maxAttempts: 3,
        // 체크섬은 checkStoredObject가 본문과 견준다. SDK가 먼저 던지면 고친 본문이 '읽지 못함'으로 보인다
        responseChecksumValidation: 'WHEN_REQUIRED',
        ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
        requestHandler: { connectionTimeout: 1_000, requestTimeout: 5_000, throwOnRequestTimeout: true },
      });
  }

  async listVersions(): Promise<{ versions: AnchorVersion[]; deleteMarkers: AnchorVersion[] }> {
    const versions: AnchorVersion[] = [];
    const deleteMarkers: AnchorVersion[] = [];
    let marker: { KeyMarker?: string; VersionIdMarker?: string } | undefined = {};
    while (marker) {
      const page: Awaited<ReturnType<typeof this.list>> = await this.list(marker);
      for (const v of page.Versions ?? []) versions.push(anchorVersionOf(v));
      for (const v of page.DeleteMarkers ?? []) deleteMarkers.push(anchorVersionOf(v));
      if (page.IsTruncated && !page.NextKeyMarker) throw new Error('버킷 목록의 다음 쪽 표시가 없다');
      marker = page.IsTruncated ? { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker } : undefined;
    }
    // S3는 같은 이름의 판을 새것부터 준다. 뒤집은 뒤 시각으로 안정 정렬하면 같은 초에 쓴 판도 쓴 차례다
    return { versions: versions.reverse().sort((a, b) => a.storedAtMs - b.storedAtMs), deleteMarkers };
  }

  private list(marker: { KeyMarker?: string; VersionIdMarker?: string }) {
    return this.#client.send(new ListObjectVersionsCommand({ Bucket: this.o.bucket, Prefix: RUNBOOK_ANCHOR_PREFIX, ...marker }));
  }

  async read(version: AnchorVersion): Promise<AnchorObject> {
    const target = { Bucket: this.o.bucket, Key: version.objectKey, VersionId: version.versionId };
    const head = await this.#client.send(new HeadObjectCommand({ ...target, ChecksumMode: 'ENABLED' }));
    if ((head.ContentLength ?? 0) > MAX_OBJECT_BYTES) return { body: Buffer.alloc(0) };
    const got = await this.#client.send(new GetObjectCommand(target));
    return {
      body: Buffer.from((await got.Body?.transformToByteArray()) ?? []),
      ...(head.ChecksumSHA256 ? { checksumSha256: head.ChecksumSHA256 } : {}),
      ...(head.ObjectLockMode ? { lockMode: head.ObjectLockMode } : {}),
      ...(head.ObjectLockRetainUntilDate ? { retainUntilMs: head.ObjectLockRetainUntilDate.getTime() } : {}),
    };
  }
}
