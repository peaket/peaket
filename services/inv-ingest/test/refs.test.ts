// 계정 연결 값 묶음 시험(docs/streaming.md §6.4 '계정의 연결 값', F-04-10).
import { describe, expect, test } from 'vitest';
import { BatchRefResolver, type AccountRefSource, type InvestigationRefs } from '../src/refs.js';

const refs = (n: number): InvestigationRefs => ({ accountId: `acct-${n}`, contactRefs: [`k1.contact-${n}`], deviceRefs: [`k1.device-${n}`], identityConflicts: [] });

describe('계정 연결 값', () => {
  test('ST-T21 ⑨ 계정 연결 값은 500개씩 묻고 10분 캐시·1분 뒤 다시 묻기를 따른다', async () => {
    const calls: string[][] = [];
    let fail = false;
    const source: AccountRefSource = {
      async get(ids) {
        calls.push([...ids]);
        if (fail) throw new Error('identity-svc 없음');
        return ids.map((id) => refs(Number(id.slice(5))));
      },
    };
    let now = 0;
    const r = new BatchRefResolver(source, { clock: () => now });
    const first = await r.resolve(Array.from({ length: 1200 }, (_, i) => `acct-${i}`));
    expect(calls.map((c) => c.length)).toEqual([500, 500, 200]);
    expect(first.size).toBe(1200);
    // 10분 안에는 다시 묻지 않는다
    now = 9 * 60_000;
    await r.resolve(['acct-1']);
    expect(calls).toHaveLength(3);
    // 10분이 지나면 다시 묻는다
    now = 10 * 60_000;
    await r.resolve(['acct-1']);
    expect(calls).toHaveLength(4);
    // 실패하면 캐시에 넣지 않고, 1분 안에는 다시 묻지 않는다
    fail = true;
    now = 20 * 60_000;
    const failed = await r.resolve(['acct-900']);
    expect(failed.size).toBe(0);
    const before = calls.length;
    await r.resolve(['acct-900']);
    expect(calls.length).toBe(before);
    now += 60_000;
    fail = false;
    await r.resolve(['acct-900']);
    expect(calls.length).toBe(before + 1);
  });

  test('ST-T21 ⑨ 10분이 지난 캐시 항목은 다음 조회 때 지워 메모리가 무한히 늘지 않는다', async () => {
    const calls: string[][] = [];
    const source: AccountRefSource = {
      async get(ids) {
        calls.push([...ids]);
        return ids.map((id) => refs(Number(id.slice(5))));
      },
    };
    let now = 0;
    const r = new BatchRefResolver(source, { clock: () => now });
    await r.resolve(['acct-0', 'acct-1']);
    expect(r.cacheSize).toBe(2);
    // 10분 안에는 그대로 남고 다시 묻지 않는다
    now = 9 * 60_000;
    await r.resolve(['acct-0']);
    expect(calls).toHaveLength(1);
    expect(r.cacheSize).toBe(2);
    // 10분이 지난 항목은 다음 조회 때 지운다(다시 찾지 않은 acct-1도 함께)
    now = 10 * 60_000 + 1_000;
    await r.resolve(['acct-2']);
    expect(calls.at(-1)).toEqual(['acct-2']);
    expect(r.cacheSize).toBe(1);
    // 지운 항목은 다시 묻는다
    await r.resolve(['acct-1']);
    expect(calls.at(-1)).toEqual(['acct-1']);
    expect(r.cacheSize).toBe(2);
  });

  test('ST-T21 ⑨ 다시 묻기 시각이 지난 실패 기억도 지워 메모리가 무한히 늘지 않는다', async () => {
    const calls: number[] = [];
    let fail = true;
    const source: AccountRefSource = {
      async get(ids) {
        calls.push(ids.length);
        if (fail) throw new Error('identity-svc 없음');
        return ids.map((id) => refs(Number(id.slice(5))));
      },
    };
    let now = 0;
    const r = new BatchRefResolver(source, { clock: () => now });
    await r.resolve(['acct-0', 'acct-1', 'acct-2']);
    expect(r.retrySize).toBe(3);
    // 다시 묻기 시각(1분) 전에는 묻지 않는다
    now = 59_999;
    await r.resolve(['acct-0']);
    expect(calls).toHaveLength(1);
    // 1분이 지나면 실패 기억을 지우고, 다시 찾지 않은 계정의 기억도 함께 지운다
    now = 60_000;
    fail = false;
    await r.resolve(['acct-9']);
    expect(calls).toHaveLength(2);
    expect(r.retrySize).toBe(0);
  });
});
