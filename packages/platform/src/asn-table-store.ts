// ASN 분류표를 두는 자리(docs/features/bot-defense.md §3.1, ADR-0726). 운영은 S3와 같은 규약의 버킷, 로컬은 파일 하나다.
// trust-svc의 하루 작업이 쓰고, trust-svc와 queue-svc가 시작할 때와 1시간마다 읽는다.
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Gauge, type Registry } from '@prometheus-io/client';
import { parseAsnTable, type ReloadingAsnTable } from './asn-table.js';
import { PlatformConfigError } from './config.js';

const LATEST_KEY = 'asn-table/latest.json';
const READ_TIMEOUT_MS = 15_000;

export interface AsnTableStore {
  /** 아직 판이 없으면 undefined. 읽지 못하면 던진다 */
  read(): Promise<string | undefined>;
  /** 새 판으로 바꾼다. 틀린 내용이면 쓰기 전에 던진다 */
  write(text: string): Promise<void>;
}

/** PEAKET_ASN_TABLE_BUCKET이나 PEAKET_ASN_TABLE_FILE 가운데 하나. 둘 다 없으면 undefined(모두 '그 밖'으로 본다) */
export function asnTableStoreFromEnv(env: Readonly<Record<string, string | undefined>>): AsnTableStore | undefined {
  const bucket = env.PEAKET_ASN_TABLE_BUCKET?.trim();
  const file = env.PEAKET_ASN_TABLE_FILE?.trim();
  if (bucket && file) throw new PlatformConfigError('PEAKET_ASN_TABLE_BUCKET과 PEAKET_ASN_TABLE_FILE을 함께 줄 수 없다');
  if (file) return fileAsnTableStore(file);
  if (!bucket) return undefined;
  const endpoint = env.PEAKET_ASN_TABLE_S3_ENDPOINT?.trim();
  return s3AsnTableStore({ bucket, ...(env.AWS_REGION ? { region: env.AWS_REGION } : {}), ...(endpoint ? { endpoint } : {}) });
}

export function fileAsnTableStore(file: string): AsnTableStore {
  return {
    async read() {
      try {
        return await readFile(file, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw e;
      }
    },
    async write(text) {
      parseAsnTable(text);
      // 읽는 쪽이 쓰다 만 판을 보지 않게 옆에 다 쓴 뒤 이름을 바꾼다
      const draft = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(draft, text);
        await rename(draft, file);
      } finally {
        await rm(draft, { force: true });
      }
    },
  };
}

export function s3AsnTableStore(o: { bucket: string; region?: string; endpoint?: string }): AsnTableStore {
  const client = new S3Client({
    region: o.region ?? 'ap-northeast-2',
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: READ_TIMEOUT_MS, throwOnRequestTimeout: true },
    ...(o.endpoint ? { endpoint: o.endpoint, forcePathStyle: true } : { ignoreConfiguredEndpointUrls: true }),
  });
  const put = (Key: string, Body: string) => client.send(new PutObjectCommand({ Bucket: o.bucket, Key, Body, ContentType: 'application/json' }));
  return {
    async read() {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: o.bucket, Key: LATEST_KEY }));
        return await res.Body?.transformToString('utf-8');
      } catch (e) {
        if ((e as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === 404) return undefined;
        throw e;
      }
    },
    async write(text) {
      const { version } = parseAsnTable(text);
      // 지난 판을 남겨 잘못된 판을 되돌릴 수 있게 한다
      await put(`asn-table/${encodeURIComponent(version)}.json`, text);
      await put(LATEST_KEY, text);
    },
  };
}

/** 지금 쓰는 판을 만든 때. 7일 [가정] 넘게 새 판이 없으면 경보 asn_table_stale이 울린다. 한 번도 읽지 못했으면 0이다 */
export function asnTableGauge(table: ReloadingAsnTable, registry: Registry, service: string): Gauge {
  return new Gauge({
    name: 'asn_table_built_timestamp_seconds',
    help: '지금 쓰는 ASN 분류표를 만든 때(초). 읽은 판이 없으면 0',
    labelNames: ['service'],
    registers: [registry],
    collect() {
      this.set({ service }, (table.builtAtMs() ?? 0) / 1_000);
    },
  });
}
