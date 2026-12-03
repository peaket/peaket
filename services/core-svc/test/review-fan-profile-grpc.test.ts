// 후기 작성자 닉네임(LCH-150 G-13, ADR-0402): identity RecipientQueryService.BatchGetNicknames 클라이언트.
// 로컬 grpc-js 서버(identity 경계 대역, 답 모양은 docs/api/proto/peaket/identity/v1/identity.proto BatchGetNicknamesResponse)로
// 칸 이름·호출자·데드라인·ACTIVE만 답하는 규칙·실패 바꾸기를 본다. 단언 값은 계획 F-07-10 '잔여 2026-12-03'의 AC-R1이다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { FanProfileUnavailable, GrpcFanProfile } from '../src/modules/review/index.js';

type Behaviour = (ids: string[]) => { error?: grpc.status; delayMs?: number; recipients?: { account_id: string; nickname: string }[] };
interface Seen {
  ids: string[];
  caller: string | undefined;
  token: string | undefined;
  /** 서버가 받은 데드라인까지 남은 ms */
  budgetMs: number;
}

let server: grpc.Server;
let port = 0;
const seen: Seen[] = [];
let behave: Behaviour = () => ({});
/** ACTIVE 계정의 닉네임(서버 대역의 원장). 여기 없는 계정은 답에 싣지 않는다(proto: ACTIVE 계정만) */
const active = new Map<string, string>();
const TOKEN = 'lch150-nick-grpc-token';

beforeAll(async () => {
  const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.identity.v1;
  server = new grpc.Server();
  server.addService(pkg.RecipientQueryService!.service, {
    BatchGetNicknames: (call: grpc.ServerUnaryCall<{ account_ids: string[] }, unknown>, cb: grpc.sendUnaryData<unknown>) => {
      const deadline = call.getDeadline();
      const deadlineMs = deadline instanceof Date ? deadline.getTime() : Number(deadline);
      const meta = (k: string) => {
        const v = call.metadata.get(k)[0];
        return typeof v === 'string' ? v : undefined;
      };
      seen.push({ ids: call.request.account_ids, caller: meta(INTERNAL_GRPC_CALLER_HEADER), token: meta(INTERNAL_GRPC_TOKEN_HEADER), budgetMs: deadlineMs - Date.now() });
      const b = behave(call.request.account_ids);
      const answer = () => {
        if (b.error !== undefined) return cb({ code: b.error, details: '시험이 넣음' } as grpc.ServiceError);
        cb(null, { recipients: b.recipients ?? call.request.account_ids.filter((id) => active.has(id)).map((id) => ({ account_id: id, nickname: active.get(id)! })) });
      };
      if (b.delayMs) setTimeout(answer, b.delayMs);
      else answer();
    },
  });
  // real-time: grpc-js에는 메모리 전송이 없어 로컬 포트로 띄운다(member-codes-grpc.test.ts와 같은 꼴) LCH-150
  port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
});
afterAll(() => {
  shared?.close();
  server?.forceShutdown();
});
beforeEach(() => {
  seen.length = 0;
  behave = () => ({});
});

/**
 * 시험 하나가 클라이언트(채널) 하나를 새로 열면 연결 맺기가 데드라인 500ms에 들어가 몰린 기계에서 흔들린다.
 * 클라이언트 하나를 열고 한 번 불러 연결을 맺어 둔 뒤 같은 것을 쓴다(연결 시간은 이 시험이 보는 값이 아니다)
 */
let shared: GrpcFanProfile | undefined;
async function client(): Promise<{ nickname: GrpcFanProfile['nickname']; close: () => void }> {
  if (!shared) {
    shared = new GrpcFanProfile(`127.0.0.1:${port}`, 'service', { internalToken: TOKEN });
    for (let i = 0; i < 5; i += 1) {
      const ok = await shared.nickname(randomUUID()).then(
        () => true,
        () => false,
      );
      if (ok) break;
    }
    seen.length = 0;
  }
  const c = shared;
  return { nickname: (id) => c.nickname(id), close: () => undefined };
}

async function unavailable(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(FanProfileUnavailable);
  return (e as FanProfileUnavailable).reason;
}

describe('후기 작성자 닉네임 클라이언트(BatchGetNicknames)', () => {
  test('LCH-150 NICK-01 ① 계정 하나를 account_ids 칸으로 보내고 호출자 core-svc·내부 토큰·데드라인 500ms 이하를 싣고, ACTIVE 닉네임을 돌려준다', async () => {
    const id = randomUUID();
    active.set(id, '김피켓');
    const c = await client();
    try {
      expect(await c.nickname(id)).toBe('김피켓');
      expect(seen).toHaveLength(1);
      expect(seen[0]!.ids).toEqual([id]);
      expect(seen[0]!.caller).toBe('core-svc');
      expect(seen[0]!.token).toBe(TOKEN);
      expect(seen[0]!.budgetMs).toBeGreaterThan(0);
      expect(seen[0]!.budgetMs).toBeLessThanOrEqual(500);
    } finally {
      c.close();
    }
  });

  test('LCH-150 NICK-01 ② 답에 그 계정 줄이 없으면(탈퇴 유예·병합·탈퇴·없는 계정) undefined다', async () => {
    const c = await client();
    try {
      expect(await c.nickname(randomUUID())).toBeUndefined();
      expect(seen).toHaveLength(1);
    } finally {
      c.close();
    }
  });

  test('LCH-150 NICK-01 ③ 다른 계정 줄이나 빈 닉네임은 쓰지 않는다', async () => {
    const id = randomUUID();
    const c = await client();
    try {
      behave = () => ({ recipients: [{ account_id: randomUUID(), nickname: '남의닉' }] });
      expect(await c.nickname(id)).toBeUndefined();
      behave = () => ({ recipients: [{ account_id: id, nickname: '   ' }] });
      expect(await c.nickname(id)).toBeUndefined();
      // 대문자로 온 같은 계정 ID는 같은 계정이다
      behave = () => ({ recipients: [{ account_id: id.toUpperCase(), nickname: '박관객' }] });
      expect(await c.nickname(id)).toBe('박관객');
    } finally {
      c.close();
    }
  });

  test('LCH-150 NICK-01 ④ gRPC 오류(PERMISSION_DENIED·UNAVAILABLE)와 데드라인 초과는 FanProfileUnavailable이다', async () => {
    const id = randomUUID();
    const c = await client();
    try {
      behave = () => ({ error: grpc.status.PERMISSION_DENIED });
      expect(await unavailable(c.nickname(id))).toBe('PERMISSION_DENIED');
      behave = () => ({ error: grpc.status.UNAVAILABLE });
      expect(await unavailable(c.nickname(id))).toBe('UNAVAILABLE');
      // real-time: 서버가 데드라인(500ms)보다 늦게 답하는 것을 실제 gRPC 데드라인으로 본다 LCH-150
      behave = () => ({ delayMs: 800 });
      expect(await unavailable(c.nickname(id))).toBe('DEADLINE_EXCEEDED');
    } finally {
      c.close();
    }
  });

  test('LCH-150 NICK-01 ⑤ UUID가 아닌 계정 ID는 identity를 부르지 않고 undefined다', async () => {
    const c = await client();
    try {
      expect(await c.nickname('not-a-uuid')).toBeUndefined();
      expect(seen).toHaveLength(0);
    } finally {
      c.close();
    }
  });
});
