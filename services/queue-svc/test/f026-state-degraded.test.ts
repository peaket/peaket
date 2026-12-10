// F-02-6(동결 로컬) 명령 6 상태 조회 Degraded: queue-svc notice의 stateDegraded 쓰기 계약.
// 구현 전 트리에서 의미 있게 실패한다(새 종류·칸이 없어 QueueNoticeRejected).
// 정본: docs/features/control-tower.md §3 명령 6, §5 '제어 상태', docs/features/queue-admission.md §4 '폴링 힌트',
// docs/data.md §3 q:{event:E}:notice, ADR-0223 결정 8, ADR-0365 결정 2·6.
// 수치 주장 없음: 이 파일은 처리량·인원·K1/K2/K7 수치를 새로 주장하지 않는다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { saleSuspensionControlBinding } from '../src/control/control-server.js';
import { MemoryQueueNotices } from '../src/modules/sale/adapters/memory-queue-notices.js';
import { SetQueueNotice } from '../src/modules/sale/application/set-queue-notice.js';
import { QUEUE_NOTICE_FIELDS, QUEUE_NOTICE_KINDS, noticeValueOf, type QueueNoticeKind } from '../src/modules/sale/domain/queue-notice.js';
import { MemorySaleSuspensionCopies, SetSaleSuspensionCopy } from '../src/modules/sale/index.js';

const STATE_KIND = 'CONTROL_KIND_STATE_DEGRADED' as QueueNoticeKind;
const FIELDS = QUEUE_NOTICE_FIELDS as unknown as Record<string, { value: string; rev: string; cmd: string }>;
const NOW = Date.parse('2026-11-28T00:00:00.000Z');
const call = (handlers: Record<string, unknown>, request: Record<string, unknown>) =>
  new Promise<{ e: { code?: number } | null; v?: Record<string, unknown> }>((resolve) => {
    const fn = handlers.ApplyControl as (c: { request: Record<string, unknown> }, cb: (e: { code?: number } | null, v?: Record<string, unknown>) => void) => void;
    fn({ request }, (e, v) => resolve({ e, v }));
  });

describe('F026-STATE 상태 조회 Degraded notice 계약', () => {
  test('F026-STATE ① STATE_DEGRADED는 회차·전체 범위의 notice stateDegraded를 1과 0으로 쓰고 낮은 판은 쓰지 않는다', async () => {
    // 받는 종류·칸 이름
    expect(QUEUE_NOTICE_KINDS).toContain(STATE_KIND);
    expect(FIELDS[STATE_KIND]).toEqual({ value: 'stateDegraded', rev: 'stateDegradedRev', cmd: 'stateDegradedCmd' });
    // 바라는 상태 꼴은 하나다: {"stateDegraded": bool}. {"on": bool}은 받지 않는다(ops 제어와 같은 꼴)
    expect(noticeValueOf(STATE_KIND, '{"stateDegraded":true}')).toEqual({ value: '1' });
    expect(noticeValueOf(STATE_KIND, '{"stateDegraded":false}')).toEqual({ value: '0' });
    expect(noticeValueOf(STATE_KIND, '{"stateDegraded":1}')).toBeUndefined();
    expect(noticeValueOf(STATE_KIND, '{"on":true}')).toBeUndefined();

    const notices = new MemoryQueueNotices();
    const set = new SetQueueNotice(notices);
    const platformCommand = randomUUID();
    // 전체 범위 켜기: 판 10
    expect(await set.run({ kind: STATE_KIND, scope: 'PLATFORM', desiredStateJson: '{"stateDegraded":true}', commandId: platformCommand, version: 10 })).toBe(10);
    expect(notices.written.get('PLATFORM')).toMatchObject({
      stateDegraded: '1',
      stateDegradedRev: '10',
      stateDegradedCmd: platformCommand,
    });
    // 낮은 판 9는 쓰지 않고 지금 판 10을 돌려준다
    expect(await set.run({ kind: STATE_KIND, scope: 'PLATFORM', desiredStateJson: '{"stateDegraded":false}', commandId: randomUUID(), version: 9 })).toBe(10);
    expect(notices.written.get('PLATFORM')).toMatchObject({ stateDegraded: '1', stateDegradedRev: '10', stateDegradedCmd: platformCommand });
    // 같은 판 10도 쓰지 않는다
    expect(await set.run({ kind: STATE_KIND, scope: 'PLATFORM', desiredStateJson: '{"stateDegraded":false}', commandId: randomUUID(), version: 10 })).toBe(10);
    // 전체 범위 끄기: 판 11 → stateDegraded '0'
    expect(await set.run({ kind: STATE_KIND, scope: 'PLATFORM', desiredStateJson: '{"stateDegraded":false}', commandId: randomUUID(), version: 11 })).toBe(11);
    expect(notices.written.get('PLATFORM')).toMatchObject({ stateDegraded: '0', stateDegradedRev: '11' });

    // 회차 범위는 회차 키에 따로 쓴다
    const eventId = randomUUID();
    const eventCommand = randomUUID();
    expect(await set.run({ kind: STATE_KIND, scope: eventId, desiredStateJson: '{"stateDegraded":true}', commandId: eventCommand, version: 12 })).toBe(12);
    expect(notices.written.get(eventId)).toMatchObject({ stateDegraded: '1', stateDegradedRev: '12', stateDegradedCmd: eventCommand });
    // 끄기는 0을 쓴다(칸을 지우지 않는다: 파일 생성이 0을 읽어 힌트를 끈다)
    expect(await set.run({ kind: STATE_KIND, scope: eventId, desiredStateJson: '{"stateDegraded":false}', commandId: randomUUID(), version: 13 })).toBe(13);
    expect(notices.written.get(eventId)).toMatchObject({ stateDegraded: '0', stateDegradedRev: '13' });
  });

  test('F026-STATE ① STATE_DEGRADED는 회차 범위 글자가 틀리면 아무것도 쓰지 않는다', async () => {
    const notices = new MemoryQueueNotices();
    const set = new SetQueueNotice(notices);
    await expect(
      set.run({ kind: STATE_KIND, scope: 'NOT-A-UUID', desiredStateJson: '{"stateDegraded":true}', commandId: randomUUID(), version: 1 }),
    ).rejects.toThrow();
    expect(notices.written.size).toBe(0);
  });

  test('F026-STATE ⑤ ApplyControl이 STATE_DEGRADED를 받아 notice stateDegraded를 쓰고 틀린 꼴은 INVALID_ARGUMENT다', async () => {
    const notices = new MemoryQueueNotices();
    const binding = saleSuspensionControlBinding({
      setSuspension: new SetSaleSuspensionCopy(new MemorySaleSuspensionCopies()),
      setNotice: new SetQueueNotice(notices),
      podName: 'queue-svc-1',
      nowMs: () => NOW,
    });
    const request = (version: number, json: string) => ({
      command_id: randomUUID(),
      scope: 'PLATFORM',
      kind: 'CONTROL_KIND_STATE_DEGRADED',
      version,
      desired_state_json: json,
    });
    // 켜기: 판 3을 ack하고 stateDegraded='1'
    const on = await call(binding.handlers, request(3, '{"stateDegraded":true}'));
    expect(on.e).toBeNull();
    expect(on.v).toMatchObject({ applied_version: 3, pod_name: 'queue-svc-1' });
    expect(notices.written.get('PLATFORM')).toMatchObject({ stateDegraded: '1', stateDegradedRev: '3' });
    // 끄기(되돌리기): 새 판 4로 stateDegraded='0'
    const off = await call(binding.handlers, request(4, '{"stateDegraded":false}'));
    expect(off.e).toBeNull();
    expect(off.v).toMatchObject({ applied_version: 4 });
    expect(notices.written.get('PLATFORM')).toMatchObject({ stateDegraded: '0', stateDegradedRev: '4' });
    // 틀린 꼴({"on":true})은 INVALID_ARGUMENT(3)이고 아무것도 쓰지 않는다(ops와 같은 꼴만 받는다)
    const before = notices.written.get('PLATFORM');
    const bad = await call(binding.handlers, request(5, '{"on":true}'));
    expect(bad.e?.code).toBe(3);
    expect(notices.written.get('PLATFORM')).toEqual(before);
  });
});
