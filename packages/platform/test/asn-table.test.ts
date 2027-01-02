// ASN 분류표(docs/features/bot-defense.md §3.1, B-T7): 읽기, 마지막 판 유지, 분류.
import { Registry } from '@prometheus-io/client';
import { describe, expect, test } from 'vitest';
import { asnTableGauge, asnTableStoreFromEnv, fakeClock, parseAsnTable, ReloadingAsnTable } from '../src/index.js';
import { FakeS3 } from './fake-s3.js';

const TABLE = JSON.stringify({ version: '2026-11-09', hosting: [16509, 14618], proxy: [9009] });
const table = (load: () => Promise<string | undefined>, onError?: (r: string) => void) => new ReloadingAsnTable({ load, clock: fakeClock({ now: 1 }), ...(onError ? { onError } : {}) });

describe('ASN 분류표', () => {
  test('B-T7_목록대로호스팅·프록시·그밖으로나눈다', async () => {
    const t = table(async () => TABLE);
    await t.refresh();
    expect(t.version()).toBe('2026-11-09');
    expect(t.classify(16509)).toBe('HOSTING');
    expect(t.classify(9009)).toBe('PROXY');
    expect(t.classify(4766)).toBe('OTHER');
  });

  test('B-T7③_ASN이없거나분류표를못읽었으면그밖이다', async () => {
    const empty = table(async () => undefined);
    await empty.refresh();
    expect(empty.classify(16509)).toBe('OTHER');
    const t = table(async () => TABLE);
    await t.refresh();
    expect(t.classify(0)).toBe('OTHER');
  });

  test('B-T7②_읽지못하면마지막판을쓰고_이유를알린다', async () => {
    const seen: string[] = [];
    let text = TABLE;
    const t = table(async () => text, (r) => void seen.push(r));
    await t.refresh();
    text = '{깨진';
    await t.refresh();
    expect(t.classify(16509)).toBe('HOSTING');
    expect(seen).toHaveLength(1);
  });

  test('형식이틀린파일은읽지않는다', () => {
    expect(() => parseAsnTable('{"version":"v","hosting":[-1],"proxy":[]}')).toThrow();
    expect(() => parseAsnTable('{"version":"","hosting":[],"proxy":[]}')).toThrow();
    expect(() => parseAsnTable('{"version":"v","hosting":[],"proxy":"x"}')).toThrow();
  });
});

describe('ASN 분류표의 자리(ADR-0726)', () => {
  test('B-T7 ⑨ 버킷에는 날짜 판과 지금 판을 함께 두고, 틀린 내용은 보내지 않는다', async () => {
    process.env.AWS_ACCESS_KEY_ID ??= 'test';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test';
    const s3 = await FakeS3.start();
    try {
      const store = asnTableStoreFromEnv({ PEAKET_ASN_TABLE_BUCKET: 'tables', PEAKET_ASN_TABLE_S3_ENDPOINT: s3.url })!;
      await store.write(TABLE);
      expect(s3.puts.map((p) => [p.bucket, p.key, p.body])).toEqual([['tables', 'asn-table/2026-11-09.json', TABLE], ['tables', 'asn-table/latest.json', TABLE]]);
      await expect(store.write('{}')).rejects.toThrow('version');
      expect(s3.puts).toHaveLength(2);
    } finally {
      await s3.close();
    }
  });

  test('B-T7 ⑩ 자리를 주지 않으면 분류표가 없고, 둘을 함께 주면 시작하지 않는다', () => {
    expect(asnTableStoreFromEnv({})).toBeUndefined();
    expect(() => asnTableStoreFromEnv({ PEAKET_ASN_TABLE_BUCKET: 'b', PEAKET_ASN_TABLE_FILE: '/x' })).toThrow('함께');
  });

  test('B-T7 ② 만든 때를 지표로 낸다. 읽은 판이 없으면 0이다', async () => {
    const registry = new Registry();
    let text: string | undefined;
    const t = table(async () => text);
    asnTableGauge(t, registry, 'trust-svc');
    const shown = async () => (await registry.getSingleMetric('asn_table_built_timestamp_seconds')!.get()).values[0]!.value;
    expect(await shown()).toBe(0);
    text = JSON.stringify({ ...JSON.parse(TABLE), builtAt: '2026-11-09T00:00:00Z' });
    await t.refresh();
    expect(await shown()).toBe(Date.parse('2026-11-09T00:00:00Z') / 1_000);
  });
});
