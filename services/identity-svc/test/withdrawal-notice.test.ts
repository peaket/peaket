// N-T54 탈퇴 완료 통지(docs/planning/03-policies-glossary.md §1.5 ⑧, docs/features/identity.md §8, ADR-0681).
// 요청 경로와 다시 하기 고리는 메모리 저장소로, core-svc 클라이언트는 계약 설명자를 실은 진짜 gRPC 서버로 본다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { GrpcWithdrawalNotice } from '../src/modules/session/adapters/grpc-withdrawal-notice.js';
import { JoseReauthVerifier } from '../src/modules/session/adapters/jose-reauth-verifier.js';
import { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { RetryPendingWithdrawals } from '../src/modules/session/application/retry-pending-withdrawals.js';
import { WithdrawAccount } from '../src/modules/session/application/withdraw-account.js';
import type { WithdrawalNotice, WithdrawalParticipant, WithdrawalSignals } from '../src/modules/session/domain/withdrawal.js';
import { MemoryVerificationStore } from '../src/modules/verification/adapters/memory-verification-store.js';
import { VerificationEraser } from '../src/modules/verification/adapters/verification-eraser.js';
import { ISSUER, kit, newKey } from './support.js';

async function setup() {
  const clock = fakeClock({ now: Date.parse('2026-12-30T03:00:00.000Z') });
  const sessions = new MemorySessionStore();
  const k = await kit(sessions, { clock });
  const eraser = new VerificationEraser(new MemoryVerificationStore());
  const told: { accountId: string; email: string; statusWhenTold: string | undefined }[] = [];
  const control = { state: 'DONE' as 'DONE' | 'PENDING', down: false, failed: 0 };
  const notice: WithdrawalNotice = {
    withdrawn: async (i) => {
      if (control.down) throw new Error('core-svc 연결 실패');
      told.push({ ...i, statusWhenTold: sessions.accountOf(i.accountId)?.status });
    },
  };
  const participant: WithdrawalParticipant = { name: 'purchase', process: async () => (control.state === 'DONE' ? { state: 'DONE' } : { state: 'PENDING', reasons: ['DEPOSIT_CANCEL_PENDING'] }) };
  const signals: WithdrawalSignals = { participant: () => undefined, pendingOldest: () => undefined, noticeFailed: () => void (control.failed += 1) };
  const withdraw = new WithdrawAccount(sessions, new JoseReauthVerifier(k.keys, ISSUER, clock), eraser, clock, undefined, undefined, undefined, [participant], signals, notice);
  const retry = new RetryPendingWithdrawals(sessions, eraser, clock, [participant], undefined, undefined, signals, notice);
  const request = async (email: string | null) => {
    const s = await k.create.run({ idempotencyKey: newKey(), provider: 'kakao', providerUserId: `person-${email}`, email, deviceId: null });
    const { token } = await k.signer.reauth({ accountId: s.accountId, sessionId: s.sessionId, provider: 'kakao', strength: 'verified', operation: 'ACCOUNT_WITHDRAW' }, clock.now());
    return { accountId: s.accountId, result: await withdraw.run({ accountId: s.accountId, sessionId: s.sessionId, reauthToken: token, body: {} }) };
  };
  return { clock, sessions, told, control, retry, request };
}

describe('N-T54 탈퇴 완료 통지', () => {
  test('N-T54 ① 탈퇴가 끝나면 지우기 전의 이메일로 한 번 알리고, 이메일이 없으면 알리지 않는다', async () => {
    const t = await setup();
    const { accountId, result } = await t.request('gone@example.test');
    expect(result).toEqual({ outcome: 'WITHDRAWN' });
    expect(t.told).toEqual([{ accountId, email: 'gone@example.test', statusWhenTold: 'DELETED' }]);
    expect(t.sessions.accountOf(accountId)?.email).toBeNull();
    await t.request(null);
    expect(t.told).toHaveLength(1);
    expect(t.control.failed).toBe(0);
  });

  test('N-T54 ② 미룬 탈퇴는 접수 때가 아니라 다시 하기 고리가 끝냈을 때 알린다', async () => {
    const t = await setup();
    t.control.state = 'PENDING';
    const { accountId, result } = await t.request('later@example.test');
    expect(result).toEqual({ outcome: 'DEFERRED' });
    expect(t.told).toEqual([]);
    t.control.state = 'DONE';
    t.clock.advance(60_000);
    expect(await t.retry.run()).toMatchObject({ withdrawn: 1 });
    expect(t.told).toEqual([{ accountId, email: 'later@example.test', statusWhenTold: 'DELETED' }]);
  });

  test('N-T54 ③ 알리지 못해도 탈퇴는 끝나고 실패를 센다', async () => {
    const t = await setup();
    t.control.down = true;
    const { accountId, result } = await t.request('down@example.test');
    expect(result).toEqual({ outcome: 'WITHDRAWN' });
    expect(t.sessions.accountOf(accountId)?.status).toBe('DELETED');
    expect(t.control.failed).toBe(1);
  });
});

// real-time: 요청이 계약 그대로 전선을 지나는지 보려면 진짜 gRPC 서버가 필요하다 N-T54
describe('N-T54 core-svc 클라이언트', () => {
  afterEach(() => vi.unstubAllEnvs());

  test('N-T54 ④ 계정 ID와 이메일을 내부 토큰과 함께 보내고, 서버의 거절은 실패로 돌려준다', async () => {
    vi.stubEnv('PEAKET_INTERNAL_GRPC_TOKEN', 'n-t54-internal-token');
    const definition = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, defaults: true });
    const pkg = grpc.loadPackageDefinition(definition) as unknown as { peaket: { core: { v1: { WithdrawalNoticeService: grpc.ServiceClientConstructor } } } }; // type-escape: 실행 때 읽는 proto 묶음에는 타입이 없다 N-T54
    const seen: { request: object; token: unknown }[] = [];
    const server = new grpc.Server();
    server.addService(pkg.peaket.core.v1.WithdrawalNoticeService.service, {
      SendWithdrawalNotice: (call: grpc.ServerUnaryCall<{ email: string }, object>, cb: grpc.sendUnaryData<object>) => {
        seen.push({ request: { ...call.request }, token: call.metadata.get('x-peaket-internal-grpc-token')[0] });
        if (call.request.email === 'bad') cb({ code: grpc.status.INVALID_ARGUMENT, details: '이메일이 아니다' });
        else cb(null, { accepted: true });
      },
    });
    const port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
    try {
      const client = new GrpcWithdrawalNotice(`127.0.0.1:${port}`);
      await client.withdrawn({ accountId: 'a-1', email: 'gone@example.test' });
      expect(seen).toEqual([{ request: { account_id: 'a-1', email: 'gone@example.test' }, token: 'n-t54-internal-token' }]);
      await expect(client.withdrawn({ accountId: 'a-1', email: 'bad' })).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    } finally {
      server.forceShutdown();
    }
  });
});
