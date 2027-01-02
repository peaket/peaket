// ASN 분류표 만들기(docs/features/bot-defense.md §3.1, B-T7, ADR-0726). 작은 고정 자료와 실제 파일로 본다. 가짜는 HTTP 답뿐이다. 바깥에서 내려받지 않는다.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeClock, fileAsnTableStore, ReloadingAsnTable } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { asnListSource, buildAsnTable, KOREAN_CARRIERS, parseAsnList } from '../src/modules/asn-table/index.js';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'asn-table-'));
  file = join(dir, 'table.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const build = (over: Partial<Parameters<typeof buildAsnTable>[0]> = {}) =>
  buildAsnTable({
    lists: { hosting: asnListSource(fixture('asn-hosting.txt')), proxy: asnListSource(fixture('asn-proxy.txt')) },
    carriers: KOREAN_CARRIERS,
    store: fileAsnTableStore(file),
    now: new Date('2027-01-02T18:00:00Z'),
    ...over,
  });
const list = (from: number, count: number) => async () => Array.from({ length: count }, (_, i) => `AS${from + i}`).join('\n');

describe('ASN 분류표 만들기', () => {
  test('B-T7 ④ 두 목록으로 만든 판을 읽는 쪽이 그대로 쓰고, 목록에 섞인 통신사는 그 밖이다', async () => {
    expect(await build()).toEqual({ version: '2027-01-02', hosting: 3, proxy: 2, carriersDropped: 1 });
    const store = fileAsnTableStore(file);
    const table = new ReloadingAsnTable({ load: () => store.read(), clock: fakeClock({ now: 1 }) });
    await table.refresh();
    expect([16509, 14618, 15169, 9009, 4766, 1].map((asn) => table.classify(asn))).toEqual(['HOSTING', 'HOSTING', 'HOSTING', 'PROXY', 'OTHER', 'OTHER']);
    expect([table.version(), table.builtAtMs()]).toEqual(['2027-01-02', Date.parse('2027-01-02T18:00:00Z')]);
    expect(readdirSync(dir)).toEqual(['table.json']);
  });

  test('B-T7 ⑤ 비었거나 깨진 목록, 앞 판보다 절반 넘게 달라진 목록은 쓰지 않아 앞 판이 남는다. 사람이 받아들이면 쓴다', async () => {
    await build({ lists: { hosting: list(1_000, 100), proxy: list(5_000, 10) } });
    const before = await readFile(file, 'utf8');
    const refused = async (hosting: () => Promise<string>) => {
      await expect(build({ lists: { hosting, proxy: list(5_000, 10) } })).rejects.toMatchObject({ name: 'AsnListRejected' });
      expect(await readFile(file, 'utf8')).toBe(before);
    };
    await refused(async () => '# 설명만 있다\n');
    await refused(async () => '<html>오류</html>');
    await refused(list(1_000, 49));
    await refused(list(1_000, 151));
    await expect(build({ lists: { hosting: async () => { throw new Error('끊김'); }, proxy: list(5_000, 10) } })).rejects.toThrow('끊김');
    expect(await readFile(file, 'utf8')).toBe(before);
    expect(await build({ lists: { hosting: list(1_000, 50), proxy: list(5_000, 15) } })).toMatchObject({ hosting: 50, proxy: 15 });
    expect(await build({ lists: { hosting: list(1_000, 200), proxy: list(5_000, 15) }, acceptLargeChange: true })).toMatchObject({ hosting: 200 });
  });

  test('B-T7 ⑥ 번호가 아닌 줄과 범위 밖 번호를 받지 않는다 [ASVS v5.0.0-2.2.1]', () => {
    expect([...parseAsnList('proxy', 'AS1\r\n4294967295 # 끝\n')]).toEqual([1, 4_294_967_295]);
    for (const bad of ['AS0', '4294967296', '-1', '1.5', 'AS12 AS13', 'ASN12']) expect(() => parseAsnList('proxy', bad), bad).toThrow('MALFORMED');
  });
});

describe('ASN 목록 받기', () => {
  const answer = (res: () => Response) => asnListSource('https://lists.example/asn.txt?v=1', (async () => res()) as typeof fetch);
  test('B-T7 ⑦ https로만 받고, 실패한 답과 너무 큰 답은 쓰지 않는다 [ASVS v5.0.0-12.3.1]', async () => {
    expect(await answer(() => new Response('AS1\n'))()).toBe('AS1\n');
    await expect(answer(() => new Response('없음', { status: 404 }))()).rejects.toThrow('HTTP 404');
    await expect(answer(() => new Response('1\n'.repeat(3_000_000)))()).rejects.toThrow('너무 크다');
    expect(() => asnListSource('http://lists.example/asn.txt')).toThrow('https');
  });

  test('B-T7 ⑧ 손으로 둔 파일이 깨졌으면 새 판을 만들지 않고 알린다', async () => {
    await writeFile(file, '{');
    await expect(build()).rejects.toThrow('JSON이 아니다');
  });
});
