// 이벤트 루프를 오래 막는 계산을 맡는 작업 스레드(ADR-0622, HOT-210·HOT-250). 진짜 스레드로 본다.
import { describe, expect, test } from 'vitest';
import { CPU_TASK_MAX_WAITING, inlineCpuTasks, ThreadCpuTasks } from '../src/modules/catalog/adapters/cpu-tasks.js';
import { CpuTaskBusy } from '../src/modules/catalog/domain/cpu-tasks.js';
import { linesWithout } from '../src/modules/catalog/domain/sale-eligibility.js';

const enc = (s: string) => new TextEncoder().encode(s);
const source = () => new ThreadCpuTasks({ threadUrl: new URL('./fixtures/cpu-task-source.mjs', import.meta.url), timeoutMs: 25_000 });
const acting = (o: { timeoutMs?: number; heapMb?: number } = {}) => new ThreadCpuTasks({ threadUrl: new URL('./fixtures/cpu-task-behaviour.mjs', import.meta.url), timeoutMs: 25_000, ...o });

const LAYOUT = {
  canvas: { width: 100, height: 100 },
  sections: [{ sectionId: 'a', name: '가', shape: { kind: 'POLYGON', points: [[0, 0], [50, 0], [50, 50]] }, seats: [{ row: '1', number: 1, x: 10, y: 10 }, { row: '1', number: 1, x: 20, y: 10 }] }],
};

describe('작업 스레드 계산(ADR-0622)', () => {
  test('HOT-250 명단 읽기는 겹친 코드의 행도 빠짐없이 돌려주고, 그 자리에서 계산한 것과 같다', async () => {
    const file = enc('\uFEFF7k2-9qxf\r\n"ABC-1234"\n\n틀린 줄\n7K2-9QXF\nZZZ-0000');
    const before = file.slice();
    const lines = await source().memberLines(file);
    if (typeof lines === 'string') throw new Error(lines);
    expect(lines.codes).toEqual(['7K2-9QXF', 'ABC-1234', 'ZZZ-0000']);
    expect([...lines.invalidLines]).toEqual([4]);
    expect(linesWithout(lines, new Set(['ABC-1234']))).toEqual([1, 5, 6]);
    expect(lines).toEqual(await inlineCpuTasks.memberLines(file));
    // 부른 쪽이 확인 값을 만들 때 같은 바이트를 다시 읽는다
    expect(file).toEqual(before);
    expect(await source().memberLines(new Uint8Array([0xff, 0xfe, 0x0a]))).toBe('NOT_UTF8');
  });

  test('HOT-210 배치 다시 보기는 좌석 ID를 채운 JSON과 행 오류를 돌려주고, 믿을 수 없는 답은 가려낸다 [ASVS v5.0.0-1.5.2]', async () => {
    const r = await source().reviewLayout(enc(JSON.stringify(LAYOUT)));
    if (r.kind !== 'reviewed') throw new Error(r.kind);
    expect([r.seats, r.sections]).toEqual([2, 1]);
    expect(r.errors.length).toBeGreaterThan(0);
    const layout = JSON.parse(new TextDecoder().decode(r.layoutJson)) as { sections: { seats: { seatId: string }[] }[] };
    expect(layout.sections[0]!.seats.every((s) => s.seatId !== '')).toBe(true);
    expect(await inlineCpuTasks.reviewLayout(enc('{"__proto__":{"x":1},"canvas":{"width":1,"height":1},"sections":[]}'))).toEqual({ kind: 'invalid' });
    expect(await inlineCpuTasks.reviewLayout(new Uint8Array())).toEqual({ kind: 'invalid' });
    // 개수 상한이 스키마보다 먼저다
    expect(await inlineCpuTasks.reviewLayout(enc(JSON.stringify({ sections: Array.from({ length: 501 }, () => 'x') })))).toEqual({ kind: 'too-many', code: 'TOO_MANY_SECTIONS' });
  });

  test('한 번에 하나만 계산하고, 기다리는 일이 넷을 넘으면 바로 거절하며, 앞일이 끝나면 다시 받는다', async () => {
    const tasks = acting();
    const taken = Array.from({ length: 1 + CPU_TASK_MAX_WAITING }, () => tasks.reviewLayout(enc('wait:50')));
    await expect(tasks.reviewLayout(enc('ok'))).rejects.toBeInstanceOf(CpuTaskBusy);
    expect(await Promise.all(taken)).toEqual(taken.map(() => ({ kind: 'invalid' })));
    expect(await tasks.reviewLayout(enc('ok'))).toEqual({ kind: 'invalid' });
  });

  test.each([
    ['throw', 'crashed', {}],
    ['quit', 'crashed', {}],
    ['fill', 'out-of-memory', { heapMb: 16 }],
    ['hang', 'timeout', { timeoutMs: 1_500 }],
  ])('스레드가 %s이면 %s로 실패하고 다음 일은 새 스레드가 한다', async (order, reason, o) => {
    const tasks = acting(o);
    const failed = tasks.reviewLayout(enc(order));
    const next = tasks.reviewLayout(enc('ok'));
    const err = await failed.catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'CpuTaskFailed', reason });
    expect(String(err)).not.toContain('받은 자료');
    expect(await next).toEqual({ kind: 'invalid' });
  });
});
