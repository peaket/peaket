// 회차 집계를 두는 파일 저장소(ADR-0726). 운영은 S3와 같은 규약의 버킷, 로컬은 폴더다. 쓴 파일은 덮지 않는다.
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface ArchiveStore {
  /** 없으면 undefined. 읽지 못했으면 던진다 */
  get(path: string): Promise<Uint8Array | undefined>;
  /** 이미 있으면 던진다 */
  put(path: string, body: Uint8Array): Promise<void>;
}

type Env = Readonly<Record<string, string | undefined>>;

/** 보관 자리: PEAKET_CLOSE_ARCHIVE_BUCKET(운영)이나 PEAKET_CLOSE_ARCHIVE_DIR(로컬) 가운데 하나. 운영에서 버킷이 없으면 설정 오류다 */
export function archiveStoreFromEnv(env: Env): { store?: ArchiveStore; error?: string } {
  const bucket = env.PEAKET_CLOSE_ARCHIVE_BUCKET?.trim();
  const dir = env.PEAKET_CLOSE_ARCHIVE_DIR?.trim();
  if (bucket && dir) return { error: 'PEAKET_CLOSE_ARCHIVE_BUCKET과 PEAKET_CLOSE_ARCHIVE_DIR을 함께 줄 수 없다' };
  const isLocal = env.PEAKET_ENV === undefined || env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  if (!bucket && !isLocal) return { error: 'PEAKET_CLOSE_ARCHIVE_BUCKET이 없다' };
  if (dir) return { store: folderArchive(dir) };
  if (!bucket) return {};
  const endpoint = env.PEAKET_CLOSE_ARCHIVE_S3_ENDPOINT?.trim();
  return { store: s3Archive({ bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) }) };
}

export function folderArchive(root: string): ArchiveStore {
  const base = resolve(root);
  const fileOf = (path: string): string => {
    const file = resolve(base, path);
    if (!file.startsWith(base + sep)) throw new Error('보관 폴더 밖의 경로다');
    return file;
  };
  return {
    async get(path) {
      try {
        return new Uint8Array(await readFile(fileOf(path)));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw e;
      }
    },
    async put(path, body) {
      const file = fileOf(path);
      await mkdir(dirname(file), { recursive: true });
      // 쓰다 만 파일이 남지 않게 옆에 다 쓴 뒤 제 이름을 붙인다. link는 이미 있으면 실패한다
      const draft = `${file}.${randomUUID()}.tmp`;
      await writeFile(draft, body);
      try {
        await link(draft, file);
      } finally {
        await rm(draft, { force: true });
      }
    },
  };
}

const statusOf = (e: unknown): number | undefined => (e as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;

export function s3Archive(o: { bucket: string; region?: string; endpoint?: string; client?: Pick<S3Client, 'send'> }): ArchiveStore {
  const client =
    o.client ??
    new S3Client({
      region: o.region ?? 'ap-northeast-2',
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 2_000, requestTimeout: 15_000, throwOnRequestTimeout: true },
      ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
    });
  return {
    async get(path) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: o.bucket, Key: path }));
        if (!res.Body) throw new Error('S3 답에 본문이 없다');
        return await res.Body.transformToByteArray();
      } catch (e) {
        if (statusOf(e) === 404) return undefined;
        throw e;
      }
    },
    async put(path, body) {
      await client.send(new PutObjectCommand({ Bucket: o.bucket, Key: path, Body: body, IfNoneMatch: '*', ChecksumSHA256: createHash('sha256').update(body).digest('base64') }));
    },
  };
}
