// 원래 IP를 바꾼 값으로 줄이기(docs/features/forensic-replay.md §6.7.1, ADR-0668 결정 4·5, FX-T27). 실제 ClickHouse와 ops DB는 test-int가 본다.
import { describe, expect, test } from 'vitest';
import { InvestigationReducer, type FrozenVersion, type ReducedVersion, type ReduceLogLine } from '../src/reduce.js';
import { CliSnapshotHasher } from '../src/snapshot-hasher.js';

const EVENT = '11111111-1111-7111-8111-111111111111';
const KEPT_UNTIL = '2027-12-01T00:00:00.000Z';
const NOW = Date.parse('2027-01-01T00:00:00.000Z');
const DUE = { eventId: EVENT, retainUntil: '2026-12-31T00:00:00.000Z', counts: {} };

interface Raw {
  request_id: string;
  ip: string;
}

/** 표 셋만 있는 작은 저장소. 정해 둔 일에서 던지게 해 중간에 죽은 작업을 흉내 낸다 */
class Stage {
  raw: Raw[];
  behavior = 1;
  reduced: Record<string, unknown>[] = [];
  erasures: string[] = [];
  marked: ReducedVersion[] = [];
  mismatched: number[] = [];
  logs: ReduceLogLine[] = [];
  readonly tokens: string[] = [];
  readonly keys: Buffer[] = [];
  readonly sent: string[] = [];
  dieAt: 'insert' | 'mark' | 'record' | 'drop-behavior' | undefined;
  currentHash = 'a'.repeat(64);

  constructor(
    raw: Raw[],
    readonly versions: FrozenVersion[] = [{ version: 1, frozenAtMs: 5, rangeFromMs: null, prevHash: null, late: false, invHash: 'a'.repeat(64), reduced: false }],
  ) {
    this.raw = raw;
  }

  #die(at: Stage['dieAt']): void {
    if (this.dieAt === at) throw new Error(`${at}에서 죽음`);
  }

  reducer(): InvestigationReducer {
    return new InvestigationReducer({
      pageSize: 2,
      source: {
        rows: async <T>(sql: string, params: Record<string, string> = {}): Promise<T[]> => {
          this.sent.push(sql, ...Object.values(params));
          const isReduced = sql.includes('inv_request_reduced');
          if (sql.includes('count()')) {
            const ips = isReduced ? this.reduced.map((r) => r.ip_ref) : this.raw.map((r) => r.ip);
            return [{ n: ips.length, ips: new Set(ips).size }] as T[];
          }
          return this.raw.filter((r) => r.request_id > params.after!).slice(0, Number(params.limit)).map((r) => ({ ...r, event_id: EVENT, ts_ms: '1000', ingested_at_ms: '2000', ingest_rank: '9' })) as T[];
        },
        insert: async (_table, rows, token) => {
          this.tokens.push(token);
          this.reduced.push(...rows);
          this.#die('insert');
        },
      },
      purger: {
        exec: async (sql) => {
          if (sql.includes('inv_request_reduced')) this.reduced = [];
          else if (sql.includes('inv_behavior')) {
            this.#die('drop-behavior');
            this.behavior = 0;
          } else this.raw = [];
        },
      },
      ledger: {
        versionsOf: async () => this.versions.map((v) => ({ ...v, reduced: this.marked.some((m) => m.version === v.version) })),
        markReduced: async (_event, versions) => {
          this.#die('mark');
          this.marked = [...versions];
        },
        markMismatch: async (_event, version) => void this.mismatched.push(version),
      },
      hasher: {
        originalHash: async () => this.currentHash,
        reduced: async (_event, v) => ({ version: v.version, reducedHash: 'b'.repeat(64), tableHashes: {}, rowCounts: {} }),
      },
      record: async () => {
        this.#die('record');
        this.erasures.push(EVENT);
      },
      now: () => NOW,
      log: (l) => this.logs.push(l),
      newKey: () => {
        const key = Buffer.alloc(32, this.keys.length + 1);
        this.keys.push(key);
        return key;
      },
    });
  }
}

const RAW: Raw[] = [
  { request_id: 'r1', ip: '::ffff:203.0.113.7' },
  { request_id: 'r2', ip: '::ffff:203.0.113.8' },
  { request_id: 'r3', ip: '::ffff:203.0.113.7' },
];

describe('원래 IP를 바꾼 값으로 줄이기', () => {
  test('FX-T27 ①③ 옮긴 줄에는 원래 IP가 없고, 같은 IP는 같은 값이며, 원래 기록은 지워진다', async () => {
    const stage = new Stage([...RAW]);
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('REDUCED');
    expect(stage.reduced.map((r) => r.request_id)).toEqual(['r1', 'r2', 'r3']);
    const [a, b, c] = stage.reduced.map((r) => r.ip_ref);
    expect(a).toBe(c);
    expect(a).not.toBe(b);
    for (const row of stage.reduced) {
      expect(Object.keys(row)).not.toEqual(expect.arrayContaining(['ip']));
      expect(JSON.stringify(row)).not.toContain('203.0.113');
      expect(row).toMatchObject({ retain_until: KEPT_UNTIL, ts: new Date(1000).toISOString(), ingested_at: new Date(2000).toISOString(), ingest_rank: '9' });
    }
    expect([stage.raw, stage.behavior, stage.erasures, stage.marked.length]).toEqual([[], 0, [EVENT], 1]);
    expect(stage.logs).toEqual([{ kind: 'ops_event', opsEvent: 'INV_REDUCE', eventId: EVENT, rows: 3, result: 'REDUCED', at: new Date(NOW).toISOString() }]);
    // 다른 회차(다른 키)에서는 같은 IP도 다른 값이다
    const other = new Stage([...RAW]);
    other.keys.push(Buffer.alloc(1));
    await other.reducer().reduce(DUE, KEPT_UNTIL);
    expect(other.reduced[0]!.ip_ref).not.toBe(a);
  });

  test('FX-T27 ④ 키는 질의와 매개변수와 로그에 나가지 않고, 쓴 뒤 메모리에서도 지운다', async () => {
    const stage = new Stage([...RAW]);
    const used = Buffer.alloc(32, 1);
    await stage.reducer().reduce(DUE, KEPT_UNTIL);
    const seen = [...stage.sent, ...stage.tokens, JSON.stringify(stage.logs), JSON.stringify(stage.reduced)].join('\n');
    for (const text of [used.toString('hex'), used.toString('base64'), used.toString('base64url')]) expect(seen).not.toContain(text);
    expect(stage.keys[0]!.every((byte) => byte === 0)).toBe(true);
  });

  test.each(['insert', 'mark', 'record', 'drop-behavior'] as const)('FX-T27 ⑤ %s에서 죽고 다시 돌아도 끝 상태가 같고, 줄인 기록이 갖춰지기 전에 원래 기록이 사라지지 않는다', async (at) => {
    const stage = new Stage([...RAW]);
    stage.dieAt = at;
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('FAILED');
    expect(stage.raw.length === 3 || (stage.reduced.length === 3 && stage.marked.length === 1)).toBe(true);
    stage.dieAt = undefined;
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('REDUCED');
    expect([stage.raw.length, stage.behavior, stage.reduced.length, new Set(stage.reduced.map((r) => r.ip_ref)).size]).toEqual([0, 0, 3, 2]);
    // 다시 넣는 묶음이 지난 시도와 같은 표시를 쓰면 저장소가 버린다
    expect(new Set(stage.tokens).size).toBe(stage.tokens.length);
  });

  test('FX-T27 ⑤ 고정한 판이 없는 회차도 원래 요청만 지운 채 죽었으면 줄인 기록을 지우지 않는다', async () => {
    const stage = new Stage([...RAW], []);
    stage.dieAt = 'drop-behavior';
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('FAILED');
    expect(stage.raw).toHaveLength(0);
    stage.dieAt = undefined;
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('REDUCED');
    expect(stage.reduced).toHaveLength(3);
  });

  test('FX-T27 ⑥ 원래 해시가 다르면 줄이지도 지우지도 않고, 그 판을 불일치로 남긴다', async () => {
    const stage = new Stage([...RAW]);
    stage.currentHash = 'c'.repeat(64);
    expect(await stage.reducer().reduce(DUE, KEPT_UNTIL)).toBe('HASH_MISMATCH');
    expect([stage.raw.length, stage.behavior, stage.reduced.length, stage.mismatched, stage.erasures]).toEqual([3, 1, 0, [1], []]);
    expect(stage.logs[0]).toMatchObject({ result: 'HASH_MISMATCH', rows: 0 });
  });
});

describe('판 해시 계산기', () => {
  const v: FrozenVersion = { version: 2, frozenAtMs: 2_000, rangeFromMs: 1_000, prevHash: 'd'.repeat(64), late: true, invHash: 'e'.repeat(64), reduced: false };

  test('FX-T27 ⑥ 고정할 때와 같은 범위·직전 해시·늦은 적재로 다시 계산하고, 줄인 해시에는 원래 해시를 준다', async () => {
    const calls: string[][] = [];
    const hasher = new CliSnapshotHasher(async (args) => {
      calls.push([...args]);
      return JSON.stringify(args[0] === 'snapshot' ? { invHash: 'e'.repeat(64) } : { reducedHash: 'f'.repeat(64), tableHashes: { inv_step: 'x' }, rowCounts: { inv_step: 3 } });
    });
    expect(await hasher.originalHash(EVENT, v)).toBe(v.invHash);
    expect(await hasher.reduced(EVENT, v)).toEqual({ version: 2, reducedHash: 'f'.repeat(64), tableHashes: { inv_step: 'x' }, rowCounts: { inv_step: 3 } });
    const range = ['--event', EVENT, '--version', '2', '--frozen-at', new Date(2_000).toISOString(), '--range-from', new Date(1_000).toISOString()];
    expect(calls).toEqual([
      ['snapshot', ...range, '--prev-hash', v.prevHash, '--late'],
      ['reduced-snapshot', ...range, '--original-hash', v.invHash],
    ]);
    await expect(new CliSnapshotHasher(async () => '{}').originalHash(EVENT, v)).rejects.toThrow('모양');
  });
});
