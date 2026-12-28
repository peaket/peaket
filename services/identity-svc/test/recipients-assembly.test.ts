// F-06-1 kind 1차 창 결함 K1 재현(2026-12-04) N-T24 ④: 받는 사람 묶음 조회(BatchGetRecipients)가 쓰는 GetRecipients를
// 시작 파일(main.ts의 service.app.get(GetRecipients))과 같이 Nest 조립(AppModule memory)에서 꺼내면 세션 저장소를 읽는다.
// 1차 창에서는 GetRecipients에 Nest 주입 장식이 없어 저장소 자리에 undefined가 들어가 모든 조회가
// "Cannot read properties of undefined (reading 'recipientsOf')"로 실패했다(고침 22c5b25e9). 단위 시험 recipients.test.ts는
// 생성자로 직접 만들어 이 조립을 보지 못했다. 정본: docs/features/notify.md §2.1 E6, docs/features/identity.md §22, N-T24.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { MemorySessionStore } from '../src/modules/session/adapters/memory-session-store.js';
import { SESSION_STORE } from '../src/modules/session/domain/ports.js';
import { GetRecipients, JoseTokenSigner, TokenKeyRing } from '../src/modules/session/index.js';
import { HmacIdentityHashers } from '../src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from './support.js';

const NOW = Date.parse('2026-12-04T05:00:00.000Z');
const clock = fakeClock({ now: NOW });
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  const fan = await fanKey();
  const keys = await TokenKeyRing.fromEnv({ PEAKET_ENV: 'ci', PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk) });
  svc = await createService({
    name: 'identity-svc',
    module: AppModule.register({
      memory: true,
      session: { signer: new JoseTokenSigner(keys, ISSUER), keys, deviceRefs: testDeviceRefs(), signals: recordingSignals(), cookieDomain: 'peaket.example' },
      verification: { provider: testAgency(clock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
});
afterAll(async () => {
  await svc?.close();
});

describe('N-T24 ④ 받는 사람 묶음 조회의 Nest 조립', () => {
  test('N-T24 ④ Nest 조립에서 꺼낸 GetRecipients가 세션 저장소의 계정을 읽어 상태·이메일·전화번호를 준다(kind 1차 창 K1)', async () => {
    const store = svc.app.get<MemorySessionStore>(SESSION_STORE);
    const accountId = '01900000-0000-7000-8000-0000000000a4';
    await store.transaction((tx) => tx.createAccount({ id: accountId, email: 'k1-assembly@example.test', emailVerified: true }, NOW));
    await store.transaction((tx) => tx.completeSignup({ accountId, nickname: '조립', nicknameKey: '조립', memberCode: 'K1A-0104', consents: [], now: NOW }));
    store.setVerifiedPhone(accountId, '01055550104', NOW);

    const recipients = svc.app.get(GetRecipients);
    const rows = await recipients.run({ accountIds: [accountId, '01900000-0000-7000-8000-0000000000ff'], includeEmail: true, includePhone: true });
    expect(rows).toEqual([
      expect.objectContaining({ accountId, status: 'ACTIVE', email: 'k1-assembly@example.test', phone: '01055550104' }),
      expect.objectContaining({ accountId: '01900000-0000-7000-8000-0000000000ff', status: 'NOT_FOUND', email: null }),
    ]);
  });
});
