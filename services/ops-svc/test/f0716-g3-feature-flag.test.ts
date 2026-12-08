// 명령 9 '배경 작업 멈춤'의 공연예술통합전산망 전송 대상 kopis-report(F-07-16-g3 G-3-T6, 계획 docs/review/plans/F-07-16-g3.md §2 AC-G3-01·02·§3.1,
// ADR-0445 결정 1·2, ADR-0365 결정 10·13·15, docs/features/control-tower.md §3 명령 9 '배경 작업 멈춤의 대상 이름').
// 정본 값(단언은 여기서 적는다. 코드 상수를 가져오지 않는다):
// - 명령 9 대상 kopis-report, 메시지 키 PLATFORM:FEATURE_FLAG:kopis-report, 실행 {enabled:false}·되돌리기 {enabled:true}·만료 없음, 받는 서비스 core-svc
// - 일감별 키라 묶음 키 background-jobs는 쓰지 않는다(목록 밖 → INVALID, 받는 서비스 표 밖)
// - 목록 밖은 422 invalid-command, detail은 어긋난 칸 이름 flag이고 명령·감사·설정 사건이 0건(F025-SET ③과 같은 규칙)
// 겹친 가드(접수 검사 featureOffParamsOf·checkCommandParams와 사건 꼴 settingDraftOf)를 각각 직접 보고, 바깥 HTTP로 한 번 더 본다.
// 시계는 가짜 시계, 조립은 ops-svc 메모리 조립(test/f025-setting-commands.test.ts와 같은 하네스 꼴)이다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { controlEventCodec, createService, fakeClock, type FakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  COMMAND_STORE,
  CommandInputRejected,
  MemoryCommandStore,
  checkCommandParams,
  featureOffParamsOf,
  settingDraftOf,
  settingEventKey,
  settingLedgerKindOf,
  settingReceiverOf,
} from '../src/modules/commands/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-08T01:00:00.000Z');
const MIN = 60_000;
/** ADR-0445 결정 1 */
const KOPIS_KEY = 'PLATFORM:FEATURE_FLAG:kopis-report';

interface Harness {
  readonly svc: Awaited<ReturnType<typeof createService>>;
  readonly clock: FakeClock;
  readonly identity: FakeIdentity;
  readonly audit: MemoryAuditChain;
  readonly store: MemoryCommandStore;
  post(url: string, who: Record<string, string>, body: unknown): Promise<{ readonly statusCode: number; readonly payload: string }>;
  get(url: string, who: Record<string, string>): Promise<{ readonly statusCode: number; readonly payload: string }>;
}

const opened: Harness[] = [];
afterEach(async () => {
  for (const h of opened.splice(0)) await h.svc.close();
});

async function harness(): Promise<Harness> {
  const clock = fakeClock({ now: NOW });
  const identity = new FakeIdentity();
  const audit = new MemoryAuditChain();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: audit }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const found: unknown = svc.app.get(COMMAND_STORE);
  if (!(found instanceof MemoryCommandStore)) throw new Error('메모리 조립의 명령 저장소가 아니다');
  const h: Harness = {
    svc,
    clock,
    identity,
    audit,
    store: found,
    post: (url, who, body) =>
      svc.http.inject({ method: 'POST', url, headers: { ...(url === '/v1/ops/commands' ? { 'idempotency-key': randomUUID() } : {}), ...who, 'content-type': 'application/json' }, payload: JSON.stringify(body) }),
    get: (url, who) => svc.http.inject({ method: 'GET', url, headers: who }),
  };
  opened.push(h);
  return h;
}

const json = (r: { payload: string }) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, unknown>));
const slug = (r: { payload: string }) => String(json(r).type ?? '').split('/').pop();
const idOf = (r: { payload: string }) => json(r).commandId as string;
const featureOff = (params: Record<string, unknown>) => ({ type: 'FEATURE_OFF', reason: '공연예술통합전산망 전송 멈춤', params });
const decoded = (h: { store: MemoryCommandStore }, i: number) => controlEventCodec.setting(Buffer.from(h.store.outboxSettings()[i]!.message.payload));

describe('F-07-16-g3 G-3-T6 명령 9가 kopis-report를 받고 core-svc로 보낸다(ADR-0445 결정 1·2, AC-G3-01·02)', () => {
  test('F-07-16-g3 G-3-T6 ① 접수 검사는 flag kopis-report를 받고, KOPIS-REPORT·kopis_report·background-jobs는 INVALID(까닭 flag)다 [ASVS v5.0.0-2.2.1]', () => {
    expect(featureOffParamsOf({ flag: 'kopis-report' })).toEqual({ flag: 'kopis-report' });
    expect(checkCommandParams('FEATURE_OFF', { flag: 'kopis-report' }, NOW)).toEqual({ flag: 'kopis-report' });
    // 기존 대상은 그대로 받는다
    expect(featureOffParamsOf({ flag: 'reviews' })).toEqual({ flag: 'reviews' });
    for (const flag of ['KOPIS-REPORT', 'kopis_report', 'background-jobs', 'kopis-resend', 'kopis-report ']) {
      expect(() => featureOffParamsOf({ flag }), flag).toThrow(CommandInputRejected);
      expect(() => checkCommandParams('FEATURE_OFF', { flag }, NOW), flag).toThrow('INVALID:flag');
    }
  });

  test('F-07-16-g3 G-3-T6 ② settingDraftOf: kopis-report 실행은 FEATURE_FLAG {enabled:false}·만료 없음, 되돌리기는 {enabled:true}이고, 묶음 키는 사건 꼴을 만들지 않는다', () => {
    const c = { type: 'FEATURE_OFF' as const, params: { flag: 'kopis-report' } };
    expect(settingDraftOf(c, 'APPLY')).toEqual({ kind: 'FEATURE_FLAG', scope: 'PLATFORM', target: 'kopis-report', value: { enabled: false }, expires: false });
    expect(settingDraftOf(c, 'REVERT')).toEqual({ kind: 'FEATURE_FLAG', scope: 'PLATFORM', target: 'kopis-report', value: { enabled: true }, expires: false });
    expect(settingLedgerKindOf(settingDraftOf(c, 'APPLY')!)).toBe('SETTING:FEATURE_FLAG:kopis-report');
    // 겹친 가드: 접수 검사를 지나지 않은 레거시 행도 사건 꼴 쪽에서 막는다
    expect(() => settingDraftOf({ type: 'FEATURE_OFF', params: { flag: 'background-jobs' } }, 'APPLY')).toThrow(CommandInputRejected);
  });

  test('F-07-16-g3 G-3-T6 ③ settingReceiverOf: PLATFORM:FEATURE_FLAG:kopis-report는 core-svc이고, 묶음 키·다른 표 밖 FEATURE_FLAG는 undefined다(ADR-0365 결정 10)', () => {
    expect(settingReceiverOf(KOPIS_KEY)).toBe('core-svc');
    expect(settingReceiverOf('PLATFORM:FEATURE_FLAG:reviews')).toBe('core-svc');
    for (const key of ['PLATFORM:FEATURE_FLAG:background-jobs', 'PLATFORM:FEATURE_FLAG:kopis_report', 'PLATFORM:FEATURE_FLAG:KOPIS-REPORT', 'PLATFORM:FEATURE_FLAG:wishlist']) {
      expect(settingReceiverOf(key), key).toBeUndefined();
    }
  });

  test('F-07-16-g3 G-3-T6 ④ 바깥 HTTP: 명령 9 kopis-report는 ACKED이고 Outbox 사건 키 PLATFORM:FEATURE_FLAG:kopis-report·적용 확인 행 service core-svc, 되돌리기는 {enabled:true}다', async () => {
    const h = await harness();
    const op = h.identity.ops('operator');
    h.clock.advance(1_234);
    const created = await h.post('/v1/ops/commands', op, featureOff({ flag: 'kopis-report' }));
    expect(created.statusCode, created.payload).toBe(201);
    const id = idOf(created);
    expect(json(created).state).toBe('ACKED');
    expect(json(created).expiresAt ?? null).toBeNull();
    expect(h.store.outboxSettings().map((s) => ({ topic: s.message.topic, key: s.message.key }))).toEqual([{ topic: 'control.settings', key: KOPIS_KEY }]);
    expect(decoded(h, 0)).toMatchObject({ commandId: id, key: 'FEATURE_FLAG', scope: 'PLATFORM', value: { enabled: false }, expiresAt: null, occurredAt: NOW + 1_234 });
    expect(await h.store.latestOf(id)).toMatchObject({ stage: 'ACKED', messageKey: KOPIS_KEY, service: 'core-svc', status: 'CHECKING' });

    h.clock.advance(3 * MIN);
    const r = await h.post(`/v1/ops/commands/${id}/reversions`, op, { reason: '공연예술통합전산망 전송 다시 켜기' });
    expect([r.statusCode, json(r).state], r.payload).toEqual([200, 'REVERTED']);
    expect(h.store.outboxSettings().map((s) => s.message.key)).toEqual([KOPIS_KEY, KOPIS_KEY]);
    expect(decoded(h, 1)).toMatchObject({ commandId: id, key: 'FEATURE_FLAG', value: { enabled: true }, expiresAt: null, occurredAt: NOW + 1_234 + 3 * MIN });
    expect(decoded(h, 1).eventKey).toBe(settingEventKey(id, 'FEATURE_FLAG', 'PLATFORM'));
    expect(await h.store.latestOf(id)).toMatchObject({ stage: 'REVERTED', messageKey: KOPIS_KEY, service: 'core-svc' });
  });

  test('F-07-16-g3 G-3-T6 ⑤ 바깥 HTTP: 묶음 키 background-jobs는 422 invalid-command(detail flag)이고 명령·감사·설정 사건이 0건이다', async () => {
    const h = await harness();
    const op = h.identity.ops('operator');
    const r = await h.post('/v1/ops/commands', op, featureOff({ flag: 'background-jobs' }));
    expect(r.statusCode, r.payload).toBe(422);
    expect(slug(r)).toBe('invalid-command');
    expect(json(r).detail).toBe('flag');
    expect({ commands: (await h.store.list({ limit: 10 })).items.length, audits: h.audit.entries.length, settings: h.store.outboxSettings().length }).toEqual({ commands: 0, audits: 0, settings: 0 });
  });
});
