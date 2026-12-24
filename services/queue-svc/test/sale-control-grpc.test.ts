// 제어 gRPC ApplyControl(BAT-465 R-584, ADR-0102·0123)의 queue-svc 처리 시험.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { saleSuspensionControlBinding, suspendedOf } from '../src/control/control-server.js';
import { MemorySaleSuspensionCopies, SetSaleSuspensionCopy } from '../src/modules/sale/index.js';

const NOW = Date.parse('2026-11-14T09:00:00.000Z');

const call = (handlers: Record<string, unknown>, request: Record<string, unknown>) =>
  new Promise<{ e: { code?: number; message?: string } | null; v?: Record<string, unknown> }>((resolve) => {
    const fn = handlers.ApplyControl as (c: { request: Record<string, unknown> }, cb: (e: { code?: number; message?: string } | null, v?: Record<string, unknown>) => void) => void;
    fn({ request }, (e, v) => resolve({ e, v }));
  });

const fixture = () => {
  const copies = new MemorySaleSuspensionCopies();
  const errors: string[] = [];
  const binding = saleSuspensionControlBinding({ setSuspension: new SetSaleSuspensionCopy(copies), podName: 'queue-svc-1', nowMs: () => NOW, onError: (m) => void errors.push(m) });
  return { copies, errors, handlers: binding.handlers };
};

describe('BAT-465 제어 gRPC ApplyControl (queue-svc)', () => {
  test('R584_판매_중지를_사본에_쓰고_판_번호를_ack한다', async () => {
    const f = fixture();
    const eventId = randomUUID();
    const r = await call(f.handlers, {
      command_id: randomUUID(),
      scope: eventId,
      kind: 'CONTROL_KIND_SALE_SUSPENSION',
      version: 12,
      desired_state_json: '{"suspended":true}',
    });
    expect(r.e).toBeNull();
    expect(r.v).toMatchObject({ applied_version: 12, pod_name: 'queue-svc-1' });
    expect(f.copies.written.get(eventId)?.notice).toMatchObject({ suspended: '1', suspRev: '12' });
    expect(f.copies.written.get(eventId)?.ctl).toMatchObject({ suspended: '1', suspRev: '12' });
  });

  test('R584_모르는_종류와_모양이_틀린_요청은_거절한다', async () => {
    const f = fixture();
    // F-02-1(ADR-0365 결정 2): 명령 3(CONTROL_KIND_SALE_PAUSE)은 이제 받는다. 받지 않는 종류의 예는 명령 1로 바꾼다
    expect((await call(f.handlers, { command_id: randomUUID(), scope: randomUUID(), kind: 'CONTROL_KIND_ADMISSION_TARGET', version: 1, desired_state_json: '{}' })).e?.code).toBe(12);
    expect((await call(f.handlers, { command_id: 'x', scope: randomUUID(), kind: 'CONTROL_KIND_SALE_SUSPENSION', version: 1, desired_state_json: '{"suspended":true}' })).e?.code).toBe(3);
    expect((await call(f.handlers, { command_id: randomUUID(), scope: randomUUID(), kind: 'CONTROL_KIND_SALE_SUSPENSION', version: 1, desired_state_json: '{"paused":true}' })).e?.code).toBe(3);
    expect(suspendedOf('{"suspended":false}')).toBe(false);
    expect(f.errors.length).toBeGreaterThan(0);
  });

  test('CTLERR ① [ASVS v5.0.0-16.5.1] 저장소가 던진 안쪽 오류는 INTERNAL과 일반 문구로만 답하고, 원래 오류는 로그로 넘긴다', async () => {
    const logged: unknown[] = [];
    const inner = Object.assign(new Error('CROSSSLOT q:{event:비밀}:ctl'), { code: 'NR_CLOSED' });
    const binding = saleSuspensionControlBinding({
      setSuspension: { run: async () => Promise.reject(inner) } as never,
      podName: 'queue-svc-1',
      nowMs: () => NOW,
      onError: (_m, e) => void logged.push(e),
      preview: { run: async () => Promise.reject(inner) } as never,
    });
    const eventId = randomUUID();
    const r = await call(binding.handlers, { command_id: randomUUID(), scope: eventId, kind: 'CONTROL_KIND_SALE_SUSPENSION', version: 1, desired_state_json: '{"suspended":true}' });
    expect(r.e).toEqual({ code: 13, message: 'control-failed' });
    const p = await call({ ApplyControl: (binding.handlers as Record<string, unknown>).PreviewControl }, { kind: 'CONTROL_KIND_SALE_PAUSE', scope: eventId, keys: ['waiting'] });
    expect(p.e).toEqual({ code: 13, message: 'preview-failed' });
    expect(logged).toEqual([inner, inner]);
  });
});
