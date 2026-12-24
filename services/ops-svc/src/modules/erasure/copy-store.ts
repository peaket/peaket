// 파기 기록의 불변 사본(ADR-0555, docs/security/data-classification.md '백업 보존 상한과 파기', 국외 이전 목록 국-05).
// 기록 하나가 객체 하나다: erasures/v1/<지운 날(UTC)>/<eventKey>.json. S3 Object Lock 컴플라이언스로 40일 잠그고, 잠금이 풀리면 버킷 수명 주기가 지운다.
// ops DB보다 먼저 쓰므로 ops DB에 있는 기록은 사본에도 있다. ops DB까지 옛날로 돌아가면 이 사본으로 다시 지운다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DataErased } from '@peaket/contracts/asyncapi';
import { checkErasure, type ErasureRecord, PlatformConfigError } from '@peaket/platform';
import { ERASURE_REFS_KEEP_MS, type ErasureRecordSource, type ErasureRun } from './record-store.js';

export const ERASURE_COPY_BUCKET_ENV = 'PEAKET_ERASURE_COPY_BUCKET';
export const ERASURE_COPY_S3_ENDPOINT_ENV = 'PEAKET_ERASURE_COPY_S3_ENDPOINT';
export const ERASURE_COPY_DIR_ENV = 'PEAKET_ERASURE_COPY_DIR';

const DAY = 24 * 60 * 60_000;
const RECORDS = 'erasures/v1';
const RUNS = 'erasure-runs/v1';
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** 객체를 쓰고 읽는 자리. S3와 폴더(local·ci)가 같은 이름을 쓴다 */
export interface ObjectFolder {
  put(key: string, body: string, retainUntil: Date): Promise<void>;
  /** 폴더 하나의 객체 본문들 */
  read(prefix: string): Promise<string[]>;
}

/** 계약 모양과 '다시 지울 수 있는 대상' 목록을 함께 본다 */
export function readErasure(value: unknown): ErasureRecord {
  const parsed = DataErased.safeParse(value);
  // 받은 값은 오류 글에 싣지 않는다(계정 ID가 들 수 있다)
  if (!parsed.success) throw new RangeError('파기 기록이 계약 모양이 아니다');
  checkErasure(parsed.data);
  return parsed.data;
}

export class ErasureCopies implements ErasureRecordSource {
  constructor(
    private readonly folder: ObjectFolder,
    private readonly now: () => number,
  ) {}

  async add(r: ErasureRecord): Promise<void> {
    const erasedAt = Date.parse(r.erasedAt);
    await this.folder.put(`${RECORDS}/${dayOf(erasedAt)}/${r.eventKey}.json`, JSON.stringify(r), new Date(this.now() + ERASURE_REFS_KEEP_MS));
  }

  /** 읽지 못한 사본이 하나라도 있으면 던진다. 일부만 보고 다 지웠다고 하지 않는다 */
  async list(service: string, fromMs: number): Promise<ErasureRecord[]> {
    const out: ErasureRecord[] = [];
    for (let day = Date.parse(dayOf(fromMs)); day <= this.now(); day += DAY) {
      for (const text of await this.folder.read(`${RECORDS}/${dayOf(day)}/`)) {
        let value: unknown;
        try {
          value = JSON.parse(text);
        } catch {
          throw new Error(`파기 기록 사본을 읽지 못했다(${dayOf(day)})`);
        }
        const r = readErasure(value);
        if (r.service === service && Date.parse(r.erasedAt) >= fromMs) out.push(r);
      }
    }
    return out;
  }

  async saveRun(r: ErasureRun): Promise<void> {
    await this.folder.put(`${RUNS}/${dayOf(Date.parse(r.startedAt))}/${r.id}.json`, JSON.stringify(r), new Date(this.now() + ERASURE_REFS_KEEP_MS));
  }
}

export class S3ObjectFolder implements ObjectFolder {
  readonly #client: Pick<S3Client, 'send'>;

  constructor(private readonly o: { bucket: string; endpoint?: string; client?: Pick<S3Client, 'send'> }) {
    this.#client =
      o.client ??
      new S3Client({
        region: process.env.AWS_REGION ?? 'ap-northeast-2',
        retryMode: 'standard',
        maxAttempts: 3,
        ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
      });
  }

  async put(key: string, body: string, retainUntil: Date): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({ Bucket: this.o.bucket, Key: key, Body: body, ContentType: 'application/json', ObjectLockMode: 'COMPLIANCE', ObjectLockRetainUntilDate: retainUntil, ChecksumAlgorithm: 'SHA256' }),
    );
  }

  async read(prefix: string): Promise<string[]> {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.#client.send(new ListObjectsV2Command({ Bucket: this.o.bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }));
      for (const { Key } of page.Contents ?? []) {
        const object = await this.#client.send(new GetObjectCommand({ Bucket: this.o.bucket, Key }));
        out.push((await object.Body?.transformToString('utf8')) ?? '');
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

export class DirObjectFolder implements ObjectFolder {
  constructor(private readonly dir: string) {}

  async put(key: string, body: string): Promise<void> {
    const path = join(this.dir, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body, 'utf8');
  }

  async read(prefix: string): Promise<string[]> {
    const dir = join(this.dir, prefix);
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (err) {
      if ((err as { code?: unknown }).code === 'ENOENT') return [];
      throw err;
    }
    return Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => readFile(join(dir, n), 'utf8')));
  }
}

const MOCK_ENVS: readonly string[] = ['local', 'ci'];
const OPEN_ENVS: readonly string[] = ['local', 'ci', 'demo'];

/**
 * 사본 자리를 고른다. local·ci·demo만 버킷 없이 뜬다(폴더나 사본 없음).
 * @throws PlatformConfigError 그 밖의 환경에 버킷이 없음, 흉내 S3 주소를 local·ci 밖에서 씀
 */
export function erasureCopiesFromEnv(env: Record<string, string | undefined>, now: () => number): ErasureCopies | undefined {
  const envName = env.PEAKET_ENV ?? '';
  const bucket = env[ERASURE_COPY_BUCKET_ENV]?.trim();
  const endpoint = env[ERASURE_COPY_S3_ENDPOINT_ENV]?.trim();
  if (endpoint && !MOCK_ENVS.includes(envName)) throw new PlatformConfigError(`${ERASURE_COPY_S3_ENDPOINT_ENV}는 ${MOCK_ENVS.join('·')}에서만 쓴다`);
  if (bucket) return new ErasureCopies(new S3ObjectFolder({ bucket, ...(endpoint ? { endpoint } : {}) }), now);
  if (!OPEN_ENVS.includes(envName)) throw new PlatformConfigError(`${ERASURE_COPY_BUCKET_ENV}가 없다(파기 기록 사본 버킷, S3 Object Lock)`);
  const dir = env[ERASURE_COPY_DIR_ENV]?.trim();
  return dir ? new ErasureCopies(new DirObjectFolder(dir), now) : undefined;
}
