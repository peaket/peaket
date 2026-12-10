// F021-REV ④ 판매 제어 사본의 시험 대역(memory-sale-control-copies)이 실제 Redis 어댑터와 같은 판 비교 규칙을 지키는지 본다
// (F-02-1 OPS-300·C-T50, docs/data.md §3 s:{event:E}:ctl, ADR-0365 결정 7). 실제 Lua 규칙은 test-int/f021-sale-rev.int.test.ts가 본다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MemorySaleControlCopies } from '../src/modules/sale-control/index.js';

describe('F021-REV 메모리 사본의 판 비교 (B13·M10)', () => {
  test('F021-REV ④ 메모리 사본도 낡은 판 쓰기를 거절하고, 같은 판 재작성은 허용하며, 더 새 판은 이긴다', async () => {
    const copies = new MemorySaleControlCopies();
    const eventId = randomUUID();
    const resumeCmd = randomUUID();
    const stopCmd = randomUUID();
    const stop2Cmd = randomUUID();

    await copies.write({ eventId, suspended: false, revision: 50_001, commandId: resumeCmd });
    await copies.write({ eventId, suspended: true, revision: 50_000, commandId: stopCmd, suspensionRef: 'stale' });
    expect(copies.written.get(eventId), '낡은 쓰기가 새 사본을 덮었다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });

    // 같은 판(50,001·false) 재작성은 멱등이다. 판 칸은 남기고 값 칸을 지워 실제로 그 칸을 다시 쓰는지 본다(rev <= cur 구현은 복구하지 못한다)
    const cell = copies.written.get(eventId);
    expect(cell).toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });
    delete cell?.suspended;
    expect(copies.written.get(eventId)).toEqual({ rev: '50001', cmd: resumeCmd });
    await expect(copies.write({ eventId, suspended: false, revision: 50_001, commandId: resumeCmd })).resolves.toBeUndefined();
    expect(copies.written.get(eventId), '같은 판 재작성이 지운 칸을 복구하지 못했다').toEqual({ suspended: '0', rev: '50001', cmd: resumeCmd });

    // 반대 방향: 더 새 판(50,002·true)은 이긴다
    await copies.write({ eventId, suspended: true, revision: 50_002, commandId: stop2Cmd });
    expect(copies.written.get(eventId)).toEqual({ suspended: '1', rev: '50002', cmd: stop2Cmd });
  });
});
