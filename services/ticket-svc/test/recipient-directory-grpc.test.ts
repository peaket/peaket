// 양도 받는 사람 찾기의 identity gRPC 클라이언트(docs/features/identity.md §6.2, docs/features/transfer-refund.md §4).
// 로컬 grpc-js 서버(identity 경계 대역)에 계약(identity.proto)의 서비스 둘을 그대로 나눠 올린다:
// 회원 코드는 MemberCodeService, 휴대폰·닉네임은 RecipientQueryService. 포트 가짜로는 어느 서비스를 부르는지 볼 수 없다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { GrpcMemberCodeDirectory } from '../src/modules/ticket/adapters/identity-member-codes.js';
import { maskNickname } from '../src/modules/ticket/application/transfers.js';

const CODE = 'QZ7-4K2M';
const PHONE = '01093712468';
const ACCOUNT = '0193f2c0-0000-7000-8000-00000052b002';
const TOKEN = 'recipient-directory-token';

type Unary<Q> = (call: grpc.ServerUnaryCall<Q, unknown>, cb: grpc.sendUnaryData<unknown>) => void;
let server: grpc.Server;
let directory: GrpcMemberCodeDirectory;
let nicknames: Map<string, string>;
let nicknameError: grpc.status | undefined;
let seen: { method: string; caller: unknown; token: unknown }[];

beforeAll(async () => {
  const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  // type-escape: 동적으로 읽은 proto 패키지에는 타입이 없다(core-svc review-fan-profile-grpc.test.ts와 같은 꼴) F-05-11
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.identity.v1;
  const note = (method: string, md: grpc.Metadata): void => {
    seen.push({ method, caller: md.get(INTERNAL_GRPC_CALLER_HEADER)[0], token: md.get(INTERNAL_GRPC_TOKEN_HEADER)[0] });
  };
  const resolveCodes: Unary<{ member_codes: string[] }> = (call, cb) => {
    note('ResolveMemberCodes', call.metadata);
    cb(null, { resolved: call.request.member_codes.filter((c) => c === CODE).map((c) => ({ member_code: c, account_id: ACCOUNT })) });
  };
  const resolvePhone: Unary<{ phone_number: string }> = (call, cb) => {
    note('ResolvePhone', call.metadata);
    cb(null, call.request.phone_number === PHONE ? { found: true, account_id: ACCOUNT, nickname: '하늘바다' } : { found: false });
  };
  const batchNicknames: Unary<{ account_ids: string[] }> = (call, cb) => {
    note('BatchGetNicknames', call.metadata);
    if (nicknameError !== undefined) {
      cb({ code: nicknameError, details: '시험이 넣음' });
      return;
    }
    cb(null, { recipients: call.request.account_ids.flatMap((id) => (nicknames.has(id) ? [{ account_id: id, nickname: nicknames.get(id) }] : [])) });
  };
  server = new grpc.Server();
  server.addService(pkg.MemberCodeService!.service, { ResolveMemberCodes: resolveCodes });
  server.addService(pkg.RecipientQueryService!.service, { ResolvePhone: resolvePhone, BatchGetNicknames: batchNicknames });
  // real-time: grpc-js에는 메모리 전송이 없어 로컬 포트로 띄운다(core-svc review-fan-profile-grpc.test.ts와 같은 꼴) F-05-11
  const port = await new Promise<number>((res, rej) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
  directory = new GrpcMemberCodeDirectory(`127.0.0.1:${port}`, 'service', { internalToken: TOKEN });
});
afterAll(() => {
  directory?.close();
  server?.forceShutdown();
});
beforeEach(() => {
  seen = [];
  nicknames = new Map([[ACCOUNT, '하늘바다']]);
  nicknameError = undefined;
});

describe('F-05-11 T16 양도 받는 사람 찾기 gRPC 클라이언트', () => {
  test('F-05-11 T16 ① 회원 코드로 찾으면 그 계정의 닉네임을 함께 주고 화면에는 하***로 가린다', async () => {
    const found = await directory.resolveMemberCode(CODE);
    expect(found).toEqual({ accountId: ACCOUNT, nickname: '하늘바다' });
    expect(maskNickname(found!.nickname)).toBe('하***');
    expect(seen).toEqual([
      { method: 'ResolveMemberCodes', caller: 'ticket-svc', token: TOKEN },
      { method: 'BatchGetNicknames', caller: 'ticket-svc', token: TOKEN },
    ]);
  });

  test('F-05-11 T16 ② 없는 회원 코드는 undefined이고 닉네임을 묻지 않는다', async () => {
    expect(await directory.resolveMemberCode('HN3-8WQP')).toBeUndefined();
    expect(seen.map((s) => s.method)).toEqual(['ResolveMemberCodes']);
  });

  test('F-05-11 T16 ③ 닉네임을 못 읽어도 찾기는 되고 화면에는 회원으로 보인다', async () => {
    nicknameError = grpc.status.INTERNAL;
    const found = await directory.resolveMemberCode(CODE);
    expect(found?.accountId).toBe(ACCOUNT);
    expect(maskNickname(found!.nickname)).toBe('회원');
  });

  test('F-05-11 T16 ④ 닉네임이 없는 계정도 찾기는 되고 화면에는 회원으로 보인다', async () => {
    nicknames.clear();
    const found = await directory.resolveMemberCode(CODE);
    expect(found?.accountId).toBe(ACCOUNT);
    expect(maskNickname(found!.nickname)).toBe('회원');
  });

  test('F-05-11 T16 ⑤ 휴대폰 번호 찾기는 RecipientQueryService로 가서 계정과 닉네임을 준다', async () => {
    expect(await directory.resolvePhone(PHONE)).toEqual({ accountId: ACCOUNT, nickname: '하늘바다' });
    expect(await directory.resolvePhone('01011112222')).toBeUndefined();
    expect(seen[0]).toEqual({ method: 'ResolvePhone', caller: 'ticket-svc', token: TOKEN });
  });

  test('F-05-11 T16 ⑥ 닉네임 일괄 읽기는 있는 계정만 준다', async () => {
    const other = '0193f2c0-0000-7000-8000-00000052c003';
    expect(await directory.resolveNicknames([ACCOUNT, other])).toEqual(new Map([[ACCOUNT, '하늘바다']]));
  });
});
