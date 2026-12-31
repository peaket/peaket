// ST-T21·I-T67 조사 적재가 identity-svc의 진짜 처리기에 계정의 연결 값을 묻는다(docs/streaming.md §6.4, ADR-0395).
// 진짜: identity의 유스케이스·gRPC 처리기, 두 쪽의 proto, 실제 gRPC 왕복. 저장소만 정한 행을 준다(그 질의는 identity-svc test-int/investigation.int.test.ts가 본다).
import { fakeClock, startGrpcServer } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { GetInvestigationRefs } from '../../identity-svc/src/modules/session/application/get-investigation-refs.js';
import type { InvestigationRefsRow } from '../../identity-svc/src/modules/session/domain/ports.js';
import { identityPackage, investigationRefHandlers } from '../../identity-svc/src/modules/session/inbound/session.grpc.js';
import { IdentityRefSource } from '../src/identity-refs.js';
import { identityRefsOf } from '../src/main.js';

const NOW = Date.parse('2026-12-31T00:00:00.000Z');
const ATTEMPTED = Date.parse('2026-12-01T08:00:00.123Z');
const [LINKED, OTHER, WITHDRAWN] = ['0193f2c0-0000-7000-8000-000000000001', '0193f2c0-0000-7000-8000-000000000002', '0193f2c0-0000-7000-8000-000000000003'];
const ROWS: InvestigationRefsRow[] = [
  { accountId: LINKED, contactRefs: [{ kind: 'PHONE', ref: 'k1.phone' }, { kind: 'EMAIL', ref: 'k1.email' }], deviceRefs: ['k1.device'], identityConflicts: [{ otherAccountId: OTHER, attemptedAt: ATTEMPTED }] },
];

let server: Awaited<ReturnType<typeof startGrpcServer>>;
let source: IdentityRefSource;
const failures: string[] = [];

beforeAll(async () => {
  const refs = new GetInvestigationRefs({ investigationRefsOf: async (ids) => ROWS.filter((r) => ids.includes(r.accountId)) }, fakeClock({ now: NOW }));
  server = await startGrpcServer({ host: '127.0.0.1', port: 0, profile: 'service', services: [{ definition: identityPackage().InvestigationRefService.service, handlers: investigationRefHandlers({ refs }, (method) => failures.push(method)) }] });
  source = new IdentityRefSource(`127.0.0.1:${server.port}`);
});
afterAll(async () => {
  source?.close();
  await server?.close();
});

test('ST-T21 ⑨-2 계정의 연락처·기기 가명과 같은 본인확인 시도를 identity-svc에서 받고, 없는 계정과 모양이 틀린 ID는 빈 값으로 채운다', async () => {
  const nothing = { contactRefs: [], deviceRefs: [], identityConflicts: [] };
  expect(await source.get([LINKED, WITHDRAWN, 'acct-legacy'])).toEqual([
    { accountId: LINKED, contactRefs: ['k1.phone', 'k1.email'], deviceRefs: ['k1.device'], identityConflicts: [{ otherAccountId: OTHER, attemptedAt: ATTEMPTED }] },
    { accountId: WITHDRAWN, ...nothing },
    { accountId: 'acct-legacy', ...nothing },
  ]);
  expect(failures).toEqual([]);
});

test('ST-T21 ⑨-3 identity-svc 주소는 local·ci에서만 비울 수 있다', () => {
  expect(identityRefsOf({ env: 'local', identityUrl: undefined })).toBeUndefined();
  expect(() => identityRefsOf({ env: 'prod', identityUrl: undefined })).toThrow('PEAKET_IDENTITY_GRPC_URL');
});

test('ST-T21 ⑨-4 identity-svc가 답하지 않으면 던져서 다시 묻게 한다', async () => {
  const gone = new IdentityRefSource('127.0.0.1:1');
  await expect(gone.get([LINKED])).rejects.toThrow();
  gone.close();
});
