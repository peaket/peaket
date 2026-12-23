// 수집 버킷 읽기의 거절·실패 갈래(LCH-330-s3-intake-2026-12-24, ADR-0526, docs/features/analytics.md §3.2).
// S3가 실제로 만들기 어려운 답(해시 불일치, 읽는 사이 바뀜, 쪽 나눔, 끊김)만 대역으로 본다.
// 실제 S3 규약과 ClickHouse를 거치는 길은 services/ops-svc/test-int/fraud-summary-export.int.test.ts가 본다.
import { createHash } from 'node:crypto';
import { GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { ClickHouse } from '../src/clickhouse.js';
import { intakeFromEnv, runIntake } from '../src/intake-step.js';
import { loadIntake, REF_MAX_BYTES } from '../src/intake.js';
import { s3Intake } from '../src/s3-intake.js';

const DIR = 'ops-fraud-summary';
const LINE = `${JSON.stringify({ eventId: 'e1', reasonCategory: 'OTHER', caseCount: 1, appealRequestedAccounts: 0, appealAcceptedAccounts: 0, objectionAcceptedAccounts: 0, actionedAccounts: 0, actionedTickets: 0 })}\n`;
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('base64');

interface Stored {
  body: string | Uint8Array;
  size?: number;
  checksum?: string | null;
  error?: unknown;
}

/** 버킷 흉내. 한 쪽에 두 개씩 준다 */
function fakeS3(objects: Record<string, Stored>, o: { listError?: unknown } = {}) {
  const reads: string[] = [];
  const client = {
    async send(cmd: unknown): Promise<unknown> {
      if (cmd instanceof ListObjectsV2Command) {
        if (o.listError) throw o.listError;
        const keys = Object.keys(objects).filter((k) => k.startsWith(cmd.input.Prefix!)).sort();
        const from = Number(cmd.input.ContinuationToken ?? 0);
        return {
          Contents: keys.slice(from, from + 2).map((Key) => ({ Key, ETag: `"${sha(objects[Key]!.body)}"`, Size: objects[Key]!.size ?? Buffer.byteLength(objects[Key]!.body) })),
          IsTruncated: from + 2 < keys.length,
          NextContinuationToken: String(from + 2),
        };
      }
      if (cmd instanceof GetObjectCommand) {
        const key = cmd.input.Key!;
        reads.push(key);
        const it = objects[key]!;
        expect(cmd.input).toMatchObject({ IfMatch: `"${sha(it.body)}"`, ChecksumMode: 'ENABLED' });
        if (it.error) throw it.error;
        return { Body: { transformToByteArray: async () => Buffer.from(it.body) }, ...(it.checksum === null ? {} : { ChecksumSHA256: it.checksum ?? sha(it.body) }) };
      }
      throw new Error('읽기 말고 다른 호출을 했다');
    },
  };
  return { source: s3Intake({ bucket: 'b', client: client as never }), reads };
}

/** 적재 기록을 기억하는 ClickHouse 흉내 */
function fakeCh() {
  const log: { path: string; etag: string; result: string; reason: string }[] = [];
  const loaded: string[] = [];
  const ch: ClickHouse = {
    query: async (_sql: string, p: Record<string, string | number> = {}) => log.filter((r) => r.path.startsWith(String(p.p))) as never,
    command: async () => {},
    insertJsonEachRow: async (table, body) => {
      const lines = body.trim().split('\n');
      if (table === 'bronze.brz_intake_log') log.push(JSON.parse(body));
      else loaded.push(...lines);
      return lines.length;
    },
  };
  return { ch, log, loaded };
}

describe('수집 버킷 읽기(analytics §3.2)', () => {
  it('ASVS 5.2.1 ② 실을 수 없는 파일은 까닭마다 거절하고 나머지는 싣는다. 다시 돌리면 정해진 거절은 내려받지 않고 거절로만 알린다', async () => {
    const at = (name: string) => `${DIR}/${name}`;
    const { source, reads } = fakeS3({
      [at('')]: { body: '' }, // 콘솔이 만든 폴더 표시
      [at('a-good.jsonl')]: { body: LINE },
      [at('b-mismatch.jsonl')]: { body: LINE, checksum: sha('다른 내용') },
      [at('c-short.jsonl')]: { body: LINE, size: LINE.length + 1 },
      [at('d-no-checksum.jsonl')]: { body: LINE, checksum: null },
      [at('e-cut.jsonl')]: { body: LINE.slice(0, -1) },
      [at('f-binary.jsonl')]: { body: new Uint8Array([0xff, 0xfe, 0x0a]) },
      [at('g-huge.jsonl')]: { body: LINE, size: REF_MAX_BYTES + 1 },
      [at('h.csv')]: { body: LINE },
      [at('nested/i.jsonl')]: { body: LINE },
      [at('j-gone.jsonl')]: { body: LINE, error: { $metadata: { httpStatusCode: 404 } } },
      [at('k-replaced.jsonl')]: { body: LINE, error: { $metadata: { httpStatusCode: 412 } } },
      [`${DIR}-old/z.jsonl`]: { body: LINE }, // 이름이 비슷한 다른 접두사
      'secret/z.jsonl': { body: LINE },
    });
    const { ch, log, loaded } = fakeCh();
    const summary = (out: Awaited<ReturnType<typeof loadIntake>>) => Object.fromEntries(out.map((o) => [o.path.slice(DIR.length + 1), o.reason || o.result]));
    const first = {
      'a-good.jsonl': 'LOADED',
      'b-mismatch.jsonl': 'CHECKSUM_MISMATCH',
      'c-short.jsonl': 'CHECKSUM_MISMATCH',
      'd-no-checksum.jsonl': 'CHECKSUM_MISSING',
      'e-cut.jsonl': 'INCOMPLETE',
      'f-binary.jsonl': 'ENCODING',
      'g-huge.jsonl': 'TOO_LARGE',
      'h.csv': 'EXTENSION',
      'nested/i.jsonl': 'KEY',
      'j-gone.jsonl': 'CHANGED',
      'k-replaced.jsonl': 'CHANGED',
    };
    expect(summary(await loadIntake(ch, source))).toEqual(first);
    expect(loaded).toHaveLength(1);
    // 내려받지 않고 거절하는 것
    for (const name of ['g-huge.jsonl', 'h.csv', 'nested/i.jsonl']) expect(reads).not.toContain(at(name));

    const rows = log.length;
    reads.length = 0;
    expect(summary(await loadIntake(ch, source))).toEqual({ ...first, 'a-good.jsonl': 'ALREADY_LOADED' });
    expect(loaded).toHaveLength(1);
    // 해시 불일치는 전송 오류일 수도 있어 다시 읽어 본다
    expect(reads).toEqual(['b-mismatch.jsonl', 'c-short.jsonl', 'j-gone.jsonl', 'k-replaced.jsonl'].map(at));
    expect(log.length).toBe(rows + 2);
  });

  it('OPS-240 ⑩ 버킷이 답하지 않으면 목록이든 내용이든 UNAVAILABLE이고, 빈 수집으로 보지 않는다', async () => {
    const events: Record<string, unknown>[] = [];
    const run = (s: ReturnType<typeof fakeS3>) => runIntake(fakeCh().ch, s.source, (e) => void events.push(e));
    const timeout = Object.assign(new Error('https://bucket.example 시간 초과'), { name: 'TimeoutError' });
    expect(await run(fakeS3({}, { listError: timeout }))).toBe('UNAVAILABLE');
    expect(await run(fakeS3({}, { listError: { $metadata: { httpStatusCode: 403 } } }))).toBe('UNAVAILABLE');
    expect(await run(fakeS3({ [`${DIR}/a.jsonl`]: { body: LINE, error: timeout } }))).toBe('UNAVAILABLE');
    expect(events[0]).toMatchObject({ kind: 'intake-unavailable', error: 'TimeoutError' });
    expect(JSON.stringify(events)).not.toContain('bucket.example');

    expect(await run(fakeS3({}))).toBe('OK');
    expect(await run(fakeS3({ [`${DIR}/h.csv`]: { body: LINE } }))).toBe('REJECTED');
  });

  it('OPS-240 ⑪ 수집 자리는 하나만 받고, 운영에서 버킷이 없으면 설정 오류다', () => {
    const bucket = { PEAKET_CLOSE_INTAKE_BUCKET: 'b' };
    expect(intakeFromEnv({ PEAKET_ENV: 'prod', ...bucket }).source).toBeDefined();
    expect(intakeFromEnv({ PEAKET_ENV: 'prod' }).error).toBeDefined();
    expect(intakeFromEnv({ PEAKET_ENV: 'prod', PEAKET_CLOSE_INTAKE_DIR: '/x' }).error).toBeDefined();
    expect(intakeFromEnv({ ...bucket, PEAKET_CLOSE_INTAKE_DIR: '/x' }).error).toBeDefined();
    expect(intakeFromEnv({ PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER: 'an_intake' }).error).toBeDefined();
    expect(intakeFromEnv({ PEAKET_ENV: 'local' })).toEqual({});
  });
});
