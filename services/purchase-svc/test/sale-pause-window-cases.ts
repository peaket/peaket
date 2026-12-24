// 판매 일시정지 구간 기록의 저장소 계약 사례(ADR-0546). 메모리 저장소(test/sale-pause-windows.test.ts)와 실제 PostgreSQL(test-int/sale-control.int.test.ts)에 똑같이 돈다.
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { SaleControlStore } from '../src/modules/sale-control/index.js';

const T0 = Date.parse('2026-12-24T03:00:00.000Z');
const MIN = 60_000;

export function salePauseWindowCases(make: () => SaleControlStore): void {
  test('S-T46 ⑫ 풀릴 때만 끝난 구간을 더한다. 같은 상태의 새 판·낡은 판·판매 중지는 구간을 바꾸지 않고, 1시간이 지난 구간은 다음에 풀릴 때 버린다', async () => {
    const store = make();
    const eventId = randomUUID();
    let version = 0;
    const pause = (paused: boolean, atMs: number, v = ++version) => store.applyPause({ scope: { kind: 'EVENT', eventId }, paused, commandId: randomUUID(), version: v, nowMs: atMs });
    expect((await pause(true, T0)).windows).toEqual([]);
    // 정지 중 같은 상태의 새 판: 시작 시각이 그대로다
    expect(await pause(true, T0 + MIN)).toMatchObject({ changedAtMs: T0, windows: [] });
    expect((await pause(false, T0 + 3 * MIN)).windows).toEqual([[T0, T0 + 3 * MIN]]);
    // 풀린 뒤 다시 풀기와 낡은 판
    expect((await pause(false, T0 + 4 * MIN)).windows).toEqual([[T0, T0 + 3 * MIN]]);
    expect(await pause(true, T0 + 5 * MIN, 1)).toMatchObject({ changed: false, windows: [[T0, T0 + 3 * MIN]] });
    await store.apply({ eventId, suspended: true, commandId: randomUUID(), reason: '확인', nowMs: T0 + 5 * MIN });
    await pause(true, T0 + 10 * MIN);
    expect((await pause(false, T0 + 11 * MIN)).windows).toEqual([[T0, T0 + 3 * MIN], [T0 + 10 * MIN, T0 + 11 * MIN]]);
    await pause(true, T0 + 64 * MIN);
    expect((await pause(false, T0 + 65 * MIN)).windows).toEqual([[T0 + 10 * MIN, T0 + 11 * MIN], [T0 + 64 * MIN, T0 + 65 * MIN]]);
    const row = (await store.snapshot()).events.find((e) => e.eventId === eventId);
    expect(row).toMatchObject({ paused: false, suspended: true, pausedWindows: [[T0 + 10 * MIN, T0 + 11 * MIN], [T0 + 64 * MIN, T0 + 65 * MIN]] });
  });

  test('S-T46 ⑬ 전체 범위의 구간은 전체 행에만 남는다', async () => {
    const store = make();
    const at = Math.max(T0, (await store.snapshot()).platform?.pausedRevision ?? 0) + 1;
    await store.applyPause({ scope: { kind: 'PLATFORM' }, paused: true, commandId: randomUUID(), version: at, nowMs: T0 });
    const r = await store.applyPause({ scope: { kind: 'PLATFORM' }, paused: false, commandId: randomUUID(), version: at + 1, nowMs: T0 + MIN });
    expect(r.windows).toEqual([[T0, T0 + MIN]]);
    expect((await store.snapshot()).platform?.pausedWindows).toEqual([[T0, T0 + MIN]]);
  });
}
