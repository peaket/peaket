// 결제 KMS 키 받기 단위 시험(P-T78 ②③④⑤⑥, BUILD_ORDER HOT-146, ADR-0428, 계획 docs/review/plans/F-09-9.md §4.1·§5.1).
// 정본: docs/features/payment.md §2.1 '라벨 키'·§6 '필드 암호화'·P-T78, docs/security/secrets-and-keys.md '조사용 가명 키 셋'·'가상계좌 번호 필드 암호화 키',
// docs/security/asvs/payment.md 11.2.2·11.3.1·11.3.3·13.3.1·16.2.5, docs/observability.md §3 '결제 KMS 키'.
// 약속:
// - KMS는 포트(LabelMacClient·DataKeyClient)를 구현한 대역이다. GenerateMac 대역은 KMS처럼 HMAC-SHA256(뿌리 비밀, 글)을 돌려준다. 실제 KMS 흉내 서버(moto)는 test-int/payment-kms.int.test.ts가 본다.
// - 데이터 키 대역은 컨텍스트를 보지 않고 데이터 키를 준다. 그래서 다른 결제로 열기가 실패하는 것은 GCM 추가 인증 데이터 쪽 결속이다(KMS 쪽 결속은 통합 시험).
// - 시간 값은 정본에서 적는다(코드 상수를 가져오지 않는다): 라벨 키 수명 10분, 5분마다 다시 받기, 받지 못한 판만 15·30·60초. 흔들림은 random: () => 0으로 끈다.
// - 가짜 시계: setTimeout·setInterval·Date를 가짜로 하고, 라벨 키 링의 시계는 그 Date를 읽는다(타이머와 시계가 함께 간다).
import { createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { type Clock, type LabelMacClient, PlatformMetrics } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DataKeyClient } from '../src/modules/payment/adapters/kms-clients.js';
import { PayRefKeyRing } from '../src/modules/payment/adapters/pay-ref-key-ring.js';
import { PromPaymentMethodRefSignals } from '../src/modules/payment/adapters/prom-payment-method-ref-signals.js';
import type { ConfirmCard } from '../src/modules/payment/domain/payment-gateway.js';
import { paymentMethodLinkOf } from '../src/modules/payment/domain/payment-method-ref.js';
import { KmsVirtualAccountCipher, LocalVirtualAccountCipher, NoKeyVirtualAccountCipher, virtualAccountCipherFromEnv } from '../src/modules/payment/server.js';

// ── 정본 값 ─────────────────────────────────────────────────────────────────
/** secrets-and-keys '조사용 가명 키 셋': 받은 라벨 키를 믿는 시간 [가정] */
const KEY_LIFE_MS = 10 * 60_000;
/** 같은 행: 다시 받는 주기 [가정] */
const REFRESH_EVERY_MS = 5 * 60_000;
/** 같은 행: 받지 못한 판만 다시 받는 간격 [가정] */
const RETRY_MS = [15_000, 30_000, 60_000] as const;
/** payment.md §6 '필드 암호화'의 암호화 컨텍스트 용도 */
const VA_PURPOSE = 'peaket-payment-va-v1';
/** docs/observability.md §3 '결제 KMS 키': inv_ref_missing_total{service="payment-svc", label="pay", reason}의 까닭 */
const REASONS = ['NO_KEY', 'KMS_ERROR', 'THROTTLED', 'CARD_SHAPE'] as const;

const T0 = Date.parse('2026-12-04T01:00:00.000Z');
const KEY_ARN = 'arn:aws:kms:ap-northeast-2:111122223333:key/0193a000-aaaa-7000-8000-00000000c0de';
const KEY_ID = '0193a000-bbbb-7000-8000-00000000da7a';
const MRK_ID = `mrk-${'a1'.repeat(16)}`;
const ALIASES = ['alias/peaket-inv-ref-key-pay', 'arn:aws:kms:ap-northeast-2:111122223333:alias/peaket-inv-ref-key-pay'] as const;
const VA_ALIASES = ['alias/peaket-virtual-account', 'arn:aws:kms:ap-northeast-2:111122223333:alias/peaket-virtual-account'] as const;
const ENDPOINT = 'http://127.0.0.1:4566';
const ENVS = ['local', 'ci', 'demo', 'staging', 'prod', undefined] as const;
const VALUE_ENVS = ['local', 'ci', 'demo'] as const;
const NO_VALUE_ENVS = ['staging', 'prod', undefined] as const;
const ENDPOINT_ENVS = ['local', 'ci'] as const;
const NO_ENDPOINT_ENVS = ['demo', 'staging', 'prod', undefined] as const;

const CARD: ConfirmCard = { maskedNumber: '43301234****123*', bin: '433012', issuerCode: 'HYUNDAI', cardType: 'CREDIT' };
/** payment.md §2.1: BIN 6자리 | 보이는 끝자리 | 발급사 | 종류 */
const VALUE = '433012|123|HYUNDAI|CREDIT';
const PAYMENT = '0193a000-0000-7000-8000-0000000000a1';
const OTHER_PAYMENT = '0193a000-0000-7000-8000-0000000000b2';
const ACCOUNT = Array.from(randomBytes(14), (b) => String(b % 10)).join('');

const envOf = (env: string | undefined, rest: Record<string, string> = {}): Record<string, string | undefined> => ({ ...(env === undefined ? {} : { PEAKET_ENV: env }), ...rest });

// ── 라벨 키 계산(정본 식, secrets-and-keys '조사용 가명 키 셋'·ADR-0251) ─────────
/** KMS GenerateMac(HMAC_SHA_256)과 같은 계산: 라벨 키 = HMAC-SHA256(KMS 키 재료, "PEAKET-inv-ref-v1|pay") */
const labelKeyOf = (root: Buffer): Buffer => createHmac('sha256', root).update('PEAKET-inv-ref-v1|pay', 'utf8').digest();
const refOf = (labelKey: Buffer, version: number, value: string): string => `k${version}.${createHmac('sha256', labelKey).update(value, 'utf8').digest('base64url')}`;
/** ADR-0251 결정: 고정 문구의 invRef 앞 8자 */
const fingerprintOf = (labelKey: Buffer, version: number): string => refOf(labelKey, version, 'PEAKET-inv-ref-fingerprint-v1').slice(0, 8);

/** GenerateMac 대역(포트 LabelMacClient). 실패를 켜고 끌 수 있고 부른 키·글과 끝점을 적는다 */
function macKms() {
  const state = {
    root: randomBytes(32),
    calls: [] as string[],
    endpoints: [] as (string | undefined)[],
    fail: undefined as Error | undefined,
  };
  const client: LabelMacClient = {
    mac: async (keyId, message) => {
      state.calls.push(`${keyId}|${Buffer.from(message).toString('utf8')}`);
      if (state.fail) throw state.fail;
      return createHmac('sha256', state.root).update(message).digest();
    },
  };
  const factory = (endpoint: string | undefined): LabelMacClient => {
    state.endpoints.push(endpoint);
    return client;
  };
  return Object.assign(state, { client, factory });
}

/** GenerateDataKey·Decrypt 대역(포트 DataKeyClient). 데이터 키를 적어 두고, 돌려준 평문 배열을 남겨 지웠는지 본다 */
function dataKeyKms(o: { wrappedLength?: number } = {}) {
  const state = {
    issued: [] as { keyId: string; context: Record<string, string>; dataKey: Buffer; wrapped: Buffer; handed: Uint8Array }[],
    decrypts: [] as { keyId: string; wrapped: string; context: Record<string, string>; handed: Uint8Array }[],
    endpoints: [] as (string | undefined)[],
    failGenerate: undefined as Error | undefined,
    failDecrypt: undefined as Error | undefined,
  };
  const client: DataKeyClient = {
    generateDataKey: async (keyId, context) => {
      if (state.failGenerate) throw state.failGenerate;
      const dataKey = randomBytes(32);
      // KMS 암호문 자리. 255바이트를 넘겨 길이 2바이트(빅 엔디언)를 본다
      const wrapped = randomBytes(o.wrappedLength ?? 300);
      const handed = new Uint8Array(dataKey);
      state.issued.push({ keyId, context: { ...context }, dataKey, wrapped, handed });
      return { plaintext: handed, wrapped: new Uint8Array(wrapped) };
    },
    decrypt: async (keyId, wrapped, context) => {
      if (state.failDecrypt) throw state.failDecrypt;
      const hit = state.issued.find((i) => i.wrapped.equals(Buffer.from(wrapped)));
      if (!hit) throw Object.assign(new Error('ciphertext is invalid'), { name: 'InvalidCiphertextException' });
      const handed = new Uint8Array(hit.dataKey);
      state.decrypts.push({ keyId, wrapped: Buffer.from(wrapped).toString('hex'), context: { ...context }, handed });
      return handed;
    },
  };
  const factory = (endpoint: string | undefined): DataKeyClient => {
    state.endpoints.push(endpoint);
    return client;
  };
  return Object.assign(state, { client, factory });
}

/** 실패를 돌려받는다(거부되지 않으면 시험 실패) */
async function failureOf(p: Promise<unknown>): Promise<Error> {
  const outcome = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(outcome, '거부되어야 한다').toBeInstanceOf(Error);
  return outcome as Error;
}

/** 오류 글·이름·스택 어디에도 값이 없다 */
function expectNoSecret(err: Error, secrets: readonly string[]): void {
  const text = `${String(err)}\n${err.message}\n${err.stack ?? ''}\n${inspect(err, { depth: 6, showHidden: true })}`;
  for (const s of secrets) expect(text).not.toContain(s);
}

const metricsWithSignals = () => {
  const metrics = new PlatformMetrics('payment-svc');
  const signals = new PromPaymentMethodRefSignals().register(metrics.registry);
  return { metrics, signals };
};
async function missingCount(metrics: PlatformMetrics, reason: string): Promise<number | undefined> {
  const line = (await metrics.registry.metrics())
    .split('\n')
    .find((l) => l.startsWith('inv_ref_missing_total{') && l.includes('service="payment-svc"') && l.includes('label="pay"') && l.includes(`reason="${reason}"`));
  return line === undefined ? undefined : Number(line.slice(line.lastIndexOf(' ') + 1));
}

// ── 가짜 시계 ────────────────────────────────────────────────────────────────
/** 라벨 키 링의 시계는 가짜 Date를 읽는다(타이머를 밀면 함께 간다) */
const clock: Clock = { now: () => Date.now(), monotonicMs: () => Date.now() - T0 };
const running: { stop(): void }[] = [];

function useFakeTime(): void {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    for (const r of running.splice(0)) r.stop();
    vi.useRealTimers();
  });
}

/** 받기를 켜고 첫 받기가 끝날 때까지 민다 */
async function started(ring: PayRefKeyRing): Promise<{ stop(): void }> {
  const s = ring.start({ random: () => 0 });
  running.push(s);
  await vi.advanceTimersByTimeAsync(0);
  return s;
}

/** KMS 키 설정의 라벨 키 링과 지표 */
function kmsRing(o: { env?: string | undefined; version?: string; keyId?: string } = {}) {
  const kms = macKms();
  const env = envOf('env' in o ? o.env : 'prod', { PEAKET_INV_REF_PAY_KMS_KEY: o.keyId ?? KEY_ARN, ...(o.version === undefined ? {} : { PEAKET_INV_REF_PAY_KEY_VERSION: o.version }) });
  const { ring, warnings } = PayRefKeyRing.fromEnv(env, { clock, macClient: kms.factory });
  const { metrics, signals } = metricsWithSignals();
  const link = () => paymentMethodLinkOf(CARD, ring, (reason) => signals.missing(reason));
  return { kms, ring, warnings, metrics, link, labelKey: labelKeyOf(kms.root) };
}

describe('P-T78 ② 라벨 키 pay의 수명과 받지 못한 까닭', () => {
  useFakeTime();

  test.each([
    ['받기 오류', 'KMS_ERROR', () => new Error('connect ECONNREFUSED 10.0.0.1:443')],
    ['한도 초과', 'THROTTLED', () => Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' })],
  ] as const)('P-T78 ② %s: KMS를 끊은 뒤 받은 지 10분 − 1ms까지는 같은 값, 10분 정각부터 두 칸이 비고 %s만 1 오른다(결제는 막지 않는다) [ASVS v5.0.0-16.5.2]', async (_n, reason, error) => {
    const h = kmsRing({ version: '3' });
    const refreshErrors: string[] = [];
    h.ring.onRefreshError((r) => refreshErrors.push(r));
    await started(h.ring);
    const linked = { kind: 'LINKED', paymentMethodRef: refOf(h.labelKey, 3, VALUE), cardBin: '433012' };
    expect(h.link()).toEqual(linked);

    h.kms.fail = error();
    await vi.advanceTimersByTimeAsync(KEY_LIFE_MS - 1);
    // 그사이 5분 정기 받기 하나와 15·30·60초 다시 받기 셋이 모두 실패했다
    expect(h.kms.calls).toHaveLength(5);
    expect(refreshErrors).toEqual([reason, reason, reason, reason]);
    expect(h.link()).toEqual(linked);
    for (const r of REASONS) expect(await missingCount(h.metrics, r), r).toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.link()).toEqual({ kind: 'MISSING', reason });
    expect(h.ring.ref(VALUE)).toBeUndefined();
    expect(h.ring.missingReason()).toBe(reason);
    expect(await missingCount(h.metrics, reason)).toBe(1);
    for (const r of REASONS.filter((x) => x !== reason)) expect(await missingCount(h.metrics, r), r).toBe(0);
  });

  test('P-T78 ② KMS 키 설정이 있는데 아직 받은 적이 없으면 비우고 KMS_ERROR다(NO_KEY가 아니다)', () => {
    const h = kmsRing();
    expect(h.link()).toEqual({ kind: 'MISSING', reason: 'KMS_ERROR' });
    expect(h.ring.missingReason()).toBe('KMS_ERROR');
  });

  test('P-T78 ② 라벨 키 설정이 없으면(운영) 비우고 NO_KEY다', async () => {
    const { ring } = PayRefKeyRing.fromEnv({ PEAKET_ENV: 'prod' }, { clock, macClient: macKms().factory });
    const { metrics, signals } = metricsWithSignals();
    expect(paymentMethodLinkOf(CARD, ring, (r) => signals.missing(r))).toEqual({ kind: 'MISSING', reason: 'NO_KEY' });
    expect(ring.missingReason()).toBe('NO_KEY');
    expect(await missingCount(metrics, 'NO_KEY')).toBe(1);
    expect(await missingCount(metrics, 'KMS_ERROR')).toBe(0);
  });

  test('P-T78 ② inv_ref_missing_total{service="payment-svc", label="pay"}은 NO_KEY·KMS_ERROR·THROTTLED·CARD_SHAPE를 처음부터 0으로 보이고 까닭별로 센다', async () => {
    const { metrics, signals } = metricsWithSignals();
    for (const r of REASONS) expect(await missingCount(metrics, r), r).toBe(0);
    signals.missing('THROTTLED');
    signals.missing('KMS_ERROR');
    signals.missing('KMS_ERROR');
    expect(await missingCount(metrics, 'THROTTLED')).toBe(1);
    expect(await missingCount(metrics, 'KMS_ERROR')).toBe(2);
    expect(await missingCount(metrics, 'NO_KEY')).toBe(0);
    expect(await missingCount(metrics, 'CARD_SHAPE')).toBe(0);
  });
});

describe('P-T78 ③ 다시 받기', () => {
  useFakeTime();

  test('P-T78 ③ 첫 받기가 실패하면 15초 − 1ms 전에는 다시 부르지 않고 15초에 부르며, 그것도 실패한 뒤 KMS가 되살아나면 다음 다시 받기(30초 뒤) 다음 승인부터 값이 실린다', async () => {
    const h = kmsRing({ version: '3' });
    h.kms.fail = new Error('connect ETIMEDOUT');
    await started(h.ring);
    expect(h.kms.calls).toEqual([`${KEY_ARN}|PEAKET-inv-ref-v1|pay`]);
    expect(h.link()).toEqual({ kind: 'MISSING', reason: 'KMS_ERROR' });

    await vi.advanceTimersByTimeAsync(RETRY_MS[0] - 1);
    expect(h.kms.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.kms.calls).toHaveLength(2);
    expect(h.link()).toEqual({ kind: 'MISSING', reason: 'KMS_ERROR' });

    h.kms.fail = undefined;
    await vi.advanceTimersByTimeAsync(RETRY_MS[1] - 1);
    expect(h.kms.calls).toHaveLength(2);
    expect(h.link()).toEqual({ kind: 'MISSING', reason: 'KMS_ERROR' });
    await vi.advanceTimersByTimeAsync(1);
    expect(h.kms.calls).toHaveLength(3);
    expect(h.link()).toEqual({ kind: 'LINKED', paymentMethodRef: refOf(h.labelKey, 3, VALUE), cardBin: '433012' });
    expect(await missingCount(h.metrics, 'KMS_ERROR')).toBe(3);
    // 받은 뒤에는 다시 받기를 멈춘다(60초 자리에 더 부르지 않는다)
    await vi.advanceTimersByTimeAsync(RETRY_MS[2]);
    expect(h.kms.calls).toHaveLength(3);
  });

  test('P-T78 ③ 받은 뒤에는 5분 − 1ms까지 다시 부르지 않고 5분에 다시 받으며, 멈추면 더 부르지 않는다', async () => {
    const h = kmsRing();
    const s = await started(h.ring);
    expect(h.kms.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS - 1);
    expect(h.kms.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.kms.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS);
    expect(h.kms.calls).toHaveLength(3);
    s.stop();
    await vi.advanceTimersByTimeAsync(3 * REFRESH_EVERY_MS);
    expect(h.kms.calls).toHaveLength(3);
  });

  test('P-T78 ③ 정기 받기로 새 라벨 키를 받으면 그 뒤 승인부터 새 값이고, 지문을 다시 알린다', async () => {
    const h = kmsRing({ version: '3' });
    const seen: string[] = [];
    h.ring.onFingerprint((version, fingerprint) => seen.push(`${version}:${fingerprint}`));
    await started(h.ring);
    const first = h.labelKey;
    expect(h.link()).toMatchObject({ paymentMethodRef: refOf(first, 3, VALUE) });
    h.kms.root = randomBytes(32);
    await vi.advanceTimersByTimeAsync(REFRESH_EVERY_MS);
    const second = labelKeyOf(h.kms.root);
    expect(h.link()).toMatchObject({ paymentMethodRef: refOf(second, 3, VALUE) });
    expect(seen).toEqual([`3:${fingerprintOf(first, 3)}`, `3:${fingerprintOf(second, 3)}`]);
  });
});

describe('P-T78 ⑥ 시작 설정: 라벨 키 pay', () => {
  useFakeTime();
  const b64 = randomBytes(32).toString('base64');

  test.each(ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 키 설정(ARN)을 받아 KMS GenerateMac(그 키, "PEAKET-inv-ref-v1|pay")으로 받은 라벨 키로 값을 만든다', async (env) => {
    const h = kmsRing({ env, version: '3' });
    expect(h.warnings).toEqual([]);
    await started(h.ring);
    expect(h.kms.calls).toEqual([`${KEY_ARN}|PEAKET-inv-ref-v1|pay`]);
    expect(h.kms.endpoints.length).toBeGreaterThan(0);
    expect(new Set(h.kms.endpoints)).toEqual(new Set([undefined]));
    expect(h.ring.ref(VALUE)).toBe(refOf(h.labelKey, 3, VALUE));
  });

  test.each([KEY_ID, MRK_ID])('P-T78 ⑥ KMS 키 ID(%s)도 받는다', async (keyId) => {
    const h = kmsRing({ keyId });
    expect(h.warnings).toEqual([]);
    await started(h.ring);
    expect(h.kms.calls).toEqual([`${keyId}|PEAKET-inv-ref-v1|pay`]);
    expect(h.ring.ref(VALUE)).toBe(refOf(h.labelKey, 1, VALUE));
  });

  test.each(VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: 라벨 키 값 설정을 받고 KMS를 부르지 않는다', async (env) => {
    const kms = macKms();
    const key = randomBytes(32);
    const { ring, warnings } = PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KEY: key.toString('base64'), PEAKET_INV_REF_PAY_KEY_VERSION: '4' }), { clock, macClient: kms.factory });
    expect(warnings).toEqual([]);
    await started(ring);
    expect(ring.ref(VALUE)).toBe(refOf(key, 4, VALUE));
    expect(kms.calls).toEqual([]);
  });

  test.each(NO_VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: 라벨 키 값 설정은 시작 실패이고 글에 값이 없다 [ASVS v5.0.0-13.3.1]', (env) => {
    const err = (() => {
      try {
        PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KEY: b64 }), { clock, macClient: macKms().factory });
      } catch (e) {
        return e as Error;
      }
      return undefined;
    })();
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/PEAKET_INV_REF_PAY_KEY/);
    expectNoSecret(err!, [b64, Buffer.from(b64, 'base64').toString('hex')]);
  });

  test.each(VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 키와 값 설정이 함께 있으면 KMS를 쓴다', async (env) => {
    const kms = macKms();
    const valueKey = randomBytes(32);
    const { ring, warnings } = PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN, PEAKET_INV_REF_PAY_KEY: valueKey.toString('base64') }), { clock, macClient: kms.factory });
    expect(warnings).toEqual([]);
    await started(ring);
    expect(kms.calls).toEqual([`${KEY_ARN}|PEAKET-inv-ref-v1|pay`]);
    expect(ring.ref(VALUE)).toBe(refOf(labelKeyOf(kms.root), 1, VALUE));
    expect(ring.ref(VALUE)).not.toBe(refOf(valueKey, 1, VALUE));
  });

  // 시험 리뷰 RV-04(감독 결정 반영): payment.md §2.1 'KMS 키 설정이 있으면 값 설정보다 먼저', P-T78 ⑥ '함께 있으면 KMS를 쓴다'(환경을 가르지 않는다),
  // 공용 invRefSourcesFromEnv도 KMS 키가 있으면 값 설정을 읽지 않는다. 값 설정을 시작 실패로 막는 쪽은 정본이 정하지 않았다
  test.each(['staging', 'prod'] as const)('P-T78 ⑥ PEAKET_ENV %s: KMS 키와 값 설정이 함께 있으면 KMS를 쓰고 값 설정은 읽지 않는다(경고 없음)', async (env) => {
    const kms = macKms();
    const valueKey = randomBytes(32);
    const { ring, warnings } = PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN, PEAKET_INV_REF_PAY_KEY: valueKey.toString('base64') }), { clock, macClient: kms.factory });
    expect(warnings).toEqual([]);
    await started(ring);
    expect(kms.calls).toEqual([`${KEY_ARN}|PEAKET-inv-ref-v1|pay`]);
    expect(ring.ref(VALUE)).toBe(refOf(labelKeyOf(kms.root), 1, VALUE));
    expect(ring.ref(VALUE)).not.toBe(refOf(valueKey, 1, VALUE));
  });

  test.each(ENDPOINT_ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 흉내 서버 주소를 받아 클라이언트 공장에 넘긴다', async (env) => {
    const kms = macKms();
    const { ring } = PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN, PEAKET_KMS_ENDPOINT: ENDPOINT }), { clock, macClient: kms.factory });
    await started(ring);
    expect(kms.endpoints.length).toBeGreaterThan(0);
    expect(new Set(kms.endpoints)).toEqual(new Set([ENDPOINT]));
    expect(ring.ref(VALUE)).toBe(refOf(labelKeyOf(kms.root), 1, VALUE));
  });

  test.each(NO_ENDPOINT_ENVS)('P-T78 ⑥ PEAKET_ENV %s: PEAKET_KMS_ENDPOINT는 시작 실패다(운영 끝점)', (env) => {
    expect(() => PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN, PEAKET_KMS_ENDPOINT: ENDPOINT }), { clock, macClient: macKms().factory })).toThrow(/PEAKET_KMS_ENDPOINT/);
  });

  test.each(ALIASES.flatMap((alias) => (['ci', 'prod'] as const).map((env) => [alias, env] as const)))('P-T78 ⑥ KMS 별칭 %s(PEAKET_ENV %s)은 시작 실패다', (alias, env) => {
    const kms = macKms();
    expect(() => PayRefKeyRing.fromEnv(envOf(env, { PEAKET_INV_REF_PAY_KMS_KEY: alias }), { clock, macClient: kms.factory })).toThrow(/PEAKET_INV_REF_PAY_KMS_KEY/);
    expect(kms.calls).toEqual([]);
  });

  test('P-T78 ⑥ KMS 키 설정인데 KMS 클라이언트 공장을 주지 않으면 시작 실패다', () => {
    expect(() => PayRefKeyRing.fromEnv({ PEAKET_ENV: 'prod', PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN }, { clock })).toThrow();
    expect(() => PayRefKeyRing.fromEnv({ PEAKET_ENV: 'prod', PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN })).toThrow();
    // 같은 설정에 공장을 주면 뜬다(위 실패가 다른 까닭이 아니다)
    expect(PayRefKeyRing.fromEnv({ PEAKET_ENV: 'prod', PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN }, { clock, macClient: macKms().factory }).warnings).toEqual([]);
  });

  test.each(ENVS)('P-T78 ⑥ PEAKET_ENV %s: 두 설정이 다 없으면 경고 한 줄이고 비운 까닭이 NO_KEY다 [ASVS v5.0.0-16.5.2]', async (env) => {
    const kms = macKms();
    const { ring, warnings } = PayRefKeyRing.fromEnv(envOf(env), { clock, macClient: kms.factory });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/PEAKET_INV_REF_PAY/);
    await started(ring);
    expect(ring.ref(VALUE)).toBeUndefined();
    expect(ring.missingReason()).toBe('NO_KEY');
    expect(kms.calls).toEqual([]);
  });

  test.each(['0', '-1', '1.5', 'x'])('P-T78 ⑥ 판 %s는 시작 실패다', (version) => {
    expect(() => PayRefKeyRing.fromEnv({ PEAKET_ENV: 'prod', PEAKET_INV_REF_PAY_KMS_KEY: KEY_ARN, PEAKET_INV_REF_PAY_KEY_VERSION: version }, { clock, macClient: macKms().factory })).toThrow(/판|VERSION/);
  });

  test('P-T78 ⑥ 판 10은 값이 k10.으로 시작하고, 판을 비우면 1이다', async () => {
    const ten = kmsRing({ version: '10' });
    await started(ten.ring);
    expect(ten.ring.ref(VALUE)).toBe(refOf(ten.labelKey, 10, VALUE));
    expect(ten.ring.ref(VALUE)).toMatch(/^k10\.[A-Za-z0-9_-]{43}$/);
    const one = kmsRing({});
    await started(one.ring);
    expect(one.ring.ref(VALUE)).toBe(refOf(one.labelKey, 1, VALUE));
  });

  test.each<[string, Buffer, number]>([
    ['키 31바이트', randomBytes(31), 1],
    ['키 33바이트', randomBytes(33), 1],
    ['판 0', randomBytes(32), 0],
    ['판 1.5', randomBytes(32), 1.5],
  ])('P-T78 ⑥ 로컬 값 생성자: %s는 만들지 못한다', (_n, key, version) => {
    expect(() => new PayRefKeyRing({ key, version })).toThrow();
  });
});

describe('P-T78 ⑥ 시작 설정: 가상계좌 번호 필드 키', () => {
  const b64 = randomBytes(32).toString('base64');

  test.each(ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 키 설정을 받아 KMS 암호기를 만들고 경고가 없다', async (env) => {
    const kms = dataKeyKms();
    const { cipher, warnings } = virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID }), { dataKeyClient: kms.factory });
    expect(warnings).toEqual([]);
    expect(cipher).toBeInstanceOf(KmsVirtualAccountCipher);
    expect(cipher.ready).toBe(true);
    await cipher.seal(PAYMENT, ACCOUNT);
    expect(kms.issued.map((i) => i.keyId)).toEqual([KEY_ID]);
    expect(new Set(kms.endpoints)).toEqual(new Set([undefined]));
  });

  test.each([KEY_ARN, MRK_ID])('P-T78 ⑥ KMS 키 ARN·다중 리전 키 ID(%s)도 받는다', async (keyId) => {
    const kms = dataKeyKms();
    const { cipher } = virtualAccountCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_PAYMENT_VA_FIELD_KMS_KEY: keyId }, { dataKeyClient: kms.factory });
    await cipher.seal(PAYMENT, ACCOUNT);
    expect(kms.issued.map((i) => i.keyId)).toEqual([keyId]);
  });

  test.each(VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: 값 설정은 환경 키 암호기다', (env) => {
    const kms = dataKeyKms();
    const { cipher, warnings } = virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KEY: b64 }), { dataKeyClient: kms.factory });
    expect(warnings).toEqual([]);
    expect(cipher).toBeInstanceOf(LocalVirtualAccountCipher);
    expect(kms.endpoints).toEqual([]);
  });

  test.each(NO_VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: 값 설정은 시작 실패이고 글에 값이 없다 [ASVS v5.0.0-13.3.1]', (env) => {
    let err: Error | undefined;
    try {
      virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KEY: b64 }), { dataKeyClient: dataKeyKms().factory });
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/PEAKET_PAYMENT_VA_FIELD_KEY/);
    expectNoSecret(err!, [b64, Buffer.from(b64, 'base64').toString('hex')]);
  });

  test.each(VALUE_ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 키와 값 설정이 함께 있으면 KMS를 쓴다', async (env) => {
    const kms = dataKeyKms();
    const { cipher, warnings } = virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID, PEAKET_PAYMENT_VA_FIELD_KEY: b64 }), { dataKeyClient: kms.factory });
    expect(warnings).toEqual([]);
    expect(cipher).toBeInstanceOf(KmsVirtualAccountCipher);
    const sealed = await cipher.seal(PAYMENT, ACCOUNT);
    expect(kms.issued).toHaveLength(1);
    // 값 설정의 키로는 열리지 않는다(KMS 데이터 키로 봉했다)
    await failureOf(new LocalVirtualAccountCipher(Buffer.from(b64, 'base64')).open(PAYMENT, sealed));
  });

  // 시험 리뷰 RV-04(감독 결정 반영): payment.md §6 'KMS 키 설정이 값 설정보다 먼저', P-T78 ⑥ '함께 있으면 KMS를 쓴다'(환경을 가르지 않는다)
  test.each(['staging', 'prod'] as const)('P-T78 ⑥ PEAKET_ENV %s: KMS 키와 값 설정이 함께 있으면 KMS를 쓰고 값 설정은 읽지 않는다(경고 없음)', async (env) => {
    const kms = dataKeyKms();
    const { cipher, warnings } = virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID, PEAKET_PAYMENT_VA_FIELD_KEY: b64 }), { dataKeyClient: kms.factory });
    expect(warnings).toEqual([]);
    expect(cipher).toBeInstanceOf(KmsVirtualAccountCipher);
    const sealed = await cipher.seal(PAYMENT, ACCOUNT);
    expect(kms.issued.map((i) => i.keyId)).toEqual([KEY_ID]);
    await failureOf(new LocalVirtualAccountCipher(Buffer.from(b64, 'base64')).open(PAYMENT, sealed));
  });

  test.each(ENDPOINT_ENVS)('P-T78 ⑥ PEAKET_ENV %s: KMS 흉내 서버 주소를 클라이언트 공장에 넘긴다', async (env) => {
    const kms = dataKeyKms();
    const { cipher } = virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID, PEAKET_KMS_ENDPOINT: ENDPOINT }), { dataKeyClient: kms.factory });
    await cipher.seal(PAYMENT, ACCOUNT);
    expect(kms.endpoints.length).toBeGreaterThan(0);
    expect(new Set(kms.endpoints)).toEqual(new Set([ENDPOINT]));
  });

  test.each(NO_ENDPOINT_ENVS)('P-T78 ⑥ PEAKET_ENV %s: PEAKET_KMS_ENDPOINT는 시작 실패다(운영 끝점)', (env) => {
    expect(() => virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID, PEAKET_KMS_ENDPOINT: ENDPOINT }), { dataKeyClient: dataKeyKms().factory })).toThrow(/PEAKET_KMS_ENDPOINT/);
  });

  test.each(VA_ALIASES.flatMap((alias) => (['ci', 'prod'] as const).map((env) => [alias, env] as const)))('P-T78 ⑥ KMS 별칭 %s(PEAKET_ENV %s)은 시작 실패다', (alias, env) => {
    expect(() => virtualAccountCipherFromEnv(envOf(env, { PEAKET_PAYMENT_VA_FIELD_KMS_KEY: alias }), { dataKeyClient: dataKeyKms().factory })).toThrow(/PEAKET_PAYMENT_VA_FIELD_KMS_KEY/);
  });

  test('P-T78 ⑥ KMS 키 설정인데 데이터 키 클라이언트 공장을 주지 않으면 시작 실패다', () => {
    expect(() => virtualAccountCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID }, {})).toThrow();
    expect(() => virtualAccountCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID })).toThrow();
    expect(virtualAccountCipherFromEnv({ PEAKET_ENV: 'prod', PEAKET_PAYMENT_VA_FIELD_KMS_KEY: KEY_ID }, { dataKeyClient: dataKeyKms().factory }).warnings).toEqual([]);
  });

  test.each(ENVS)('P-T78 ⑥ PEAKET_ENV %s: 두 설정이 다 없으면 키 없는 암호기와 경고 한 줄이다', (env) => {
    const { cipher, warnings } = virtualAccountCipherFromEnv(envOf(env), { dataKeyClient: dataKeyKms().factory });
    expect(cipher).toBeInstanceOf(NoKeyVirtualAccountCipher);
    expect(cipher.ready).toBe(false);
    expect(warnings).toHaveLength(1);
  });

  test('P-T78 ⑥ KMS 암호기 생성자도 별칭 두 꼴을 받지 않는다', () => {
    const kms = dataKeyKms();
    for (const alias of VA_ALIASES) expect(() => new KmsVirtualAccountCipher(kms.client, alias), alias).toThrow();
    expect(new KmsVirtualAccountCipher(kms.client, KEY_ID).ready).toBe(true);
  });
});

describe('P-T78 ④ KMS 봉투의 꼴', () => {
  test('P-T78 ④ [ASVS v5.0.0-11.3.1] GenerateDataKey를 그 키·컨텍스트 {paymentId, purpose}로 부르고, 판 1 ‖ 감싼 키 길이(2바이트 빅 엔디언) ‖ KMS 암호문 ‖ IV 12 ‖ 태그 16 ‖ 암호문으로 쓴다', async () => {
    const kms = dataKeyKms({ wrappedLength: 300 });
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const sealed = await c.seal(PAYMENT, ACCOUNT);

    expect(kms.issued).toHaveLength(1);
    const issued = kms.issued[0]!;
    expect(issued.keyId).toBe(KEY_ID);
    expect(issued.context).toStrictEqual({ paymentId: PAYMENT, purpose: VA_PURPOSE });

    expect(sealed).not.toContain(ACCOUNT);
    const raw = Buffer.from(sealed, 'base64');
    expect(raw.toString('base64')).toBe(sealed);
    expect(raw.length).toBe(1 + 2 + 300 + 12 + 16 + Buffer.byteLength(ACCOUNT));
    expect(raw[0]).toBe(1);
    expect([raw[1], raw[2]]).toEqual([0x01, 0x2c]);
    expect(raw.subarray(3, 303).equals(issued.wrapped)).toBe(true);
    // 추가 인증 데이터는 컨텍스트를 키 순서로 정렬한 JSON이다(정본 문자열 그대로)
    const decipher = createDecipheriv('aes-256-gcm', issued.dataKey, raw.subarray(303, 315));
    decipher.setAAD(Buffer.from(`{"paymentId":"${PAYMENT}","purpose":"${VA_PURPOSE}"}`, 'utf8'));
    decipher.setAuthTag(raw.subarray(315, 331));
    expect(Buffer.concat([decipher.update(raw.subarray(331)), decipher.final()]).toString('utf8')).toBe(ACCOUNT);
    // 데이터 키 평문은 쓴 뒤 0으로 지운다(ADR-0428 결정 3)
    expect(Buffer.from(issued.handed).equals(Buffer.alloc(32))).toBe(true);
  });

  test('P-T78 ④ [ASVS v5.0.0-11.3.1] 열 때 같은 키·같은 감싼 키·같은 컨텍스트로 Decrypt하고 받은 데이터 키는 쓴 뒤 지운다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ARN);
    const sealed = await c.seal(PAYMENT, ACCOUNT);
    await expect(c.open(PAYMENT, sealed)).resolves.toBe(ACCOUNT);
    expect(kms.decrypts.map(({ handed: _h, ...rest }) => rest)).toEqual([{ keyId: KEY_ARN, wrapped: kms.issued[0]!.wrapped.toString('hex'), context: { paymentId: PAYMENT, purpose: VA_PURPOSE } }]);
    expect(Buffer.from(kms.decrypts[0]!.handed).equals(Buffer.alloc(32))).toBe(true);
  });

  test('P-T78 ④ 감싼 키 길이가 1바이트에 들어가도 길이 칸은 2바이트다(00 B8)', async () => {
    const kms = dataKeyKms({ wrappedLength: 184 });
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const raw = Buffer.from(await c.seal(PAYMENT, ACCOUNT), 'base64');
    expect([raw[0], raw[1], raw[2]]).toEqual([1, 0x00, 0xb8]);
    expect(raw.subarray(3, 187).equals(kms.issued[0]!.wrapped)).toBe(true);
  });
});

describe('P-T78 ⑤ 결속과 실패', () => {
  test('P-T78 ⑤ [ASVS v5.0.0-11.3.3] 다른 결제 ID로 열면 가짜 KMS가 데이터 키를 줘도 GCM이 거절하고, 글에 계좌번호·데이터 키가 없다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const sealed = await c.seal(PAYMENT, ACCOUNT);
    const err = await failureOf(c.open(OTHER_PAYMENT, sealed));
    expect(err.name).toBe('VirtualAccountCipherFailure');
    // 가짜 KMS는 데이터 키를 줬다(거절은 KMS 쪽이 아니다)
    expect(kms.decrypts).toHaveLength(1);
    const dataKey = kms.issued[0]!.dataKey;
    expectNoSecret(err, [ACCOUNT, dataKey.toString('hex'), dataKey.toString('base64')]);
  });

  test.each<[string, (raw: Buffer) => Buffer]>([
    ['암호문 한 바이트를 바꿈', (raw) => Buffer.from(raw.map((b, i) => (i === raw.length - 1 ? b ^ 0x01 : b)))],
    ['태그 한 바이트를 바꿈', (raw) => Buffer.from(raw.map((b, i) => (i === raw.length - Buffer.byteLength(ACCOUNT) - 1 ? b ^ 0x80 : b)))],
    ['판이 2', (raw) => Buffer.concat([Buffer.from([2]), raw.subarray(1)])],
    ['감싼 키 길이가 0', (raw) => Buffer.concat([Buffer.from([1, 0, 0]), raw.subarray(3 + raw.readUInt16BE(1))])],
    ['암호문이 없음(3 + 길이 + 12 + 16)', (raw) => raw.subarray(0, raw.length - Buffer.byteLength(ACCOUNT))],
    ['길이 칸이 실제보다 큼', (raw) => Buffer.concat([Buffer.from([1, 0xff, 0xff]), raw.subarray(3)])],
  ])('P-T78 ⑤ [ASVS v5.0.0-11.3.3] %s: 열지 못하고 VirtualAccountCipherFailure다', async (_n, mutate) => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const raw = Buffer.from(await c.seal(PAYMENT, ACCOUNT), 'base64');
    const err = await failureOf(c.open(PAYMENT, mutate(raw).toString('base64')));
    expect(err.name).toBe('VirtualAccountCipherFailure');
    expectNoSecret(err, [ACCOUNT]);
  });

  test('P-T78 ⑤ 경계: 한 글자 번호를 봉한 꼴(3 + 길이 + 12 + 16 + 1)은 열린다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const sealed = await c.seal(PAYMENT, '7');
    expect(Buffer.from(sealed, 'base64')).toHaveLength(3 + 300 + 12 + 16 + 1);
    await expect(c.open(PAYMENT, sealed)).resolves.toBe('7');
  });

  test('P-T78 ⑤ [ASVS v5.0.0-16.5.2] GenerateDataKey가 실패하면 봉하기가 VirtualAccountCipherFailure로 끝나고 글에 계좌번호가 없다', async () => {
    const kms = dataKeyKms();
    kms.failGenerate = Object.assign(new Error('User is not authorized to perform: kms:GenerateDataKey'), { name: 'AccessDeniedException' });
    const err = await failureOf(new KmsVirtualAccountCipher(kms.client, KEY_ID).seal(PAYMENT, ACCOUNT));
    expect(err.name).toBe('VirtualAccountCipherFailure');
    expectNoSecret(err, [ACCOUNT]);
  });

  test('P-T78 ⑤ [ASVS v5.0.0-16.5.2] Decrypt가 실패하면 열기가 VirtualAccountCipherFailure로 끝난다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const sealed = await c.seal(PAYMENT, ACCOUNT);
    kms.failDecrypt = Object.assign(new Error('Rate exceeded'), { name: 'ThrottlingException' });
    const err = await failureOf(c.open(PAYMENT, sealed));
    expect(err.name).toBe('VirtualAccountCipherFailure');
    expectNoSecret(err, [ACCOUNT, kms.issued[0]!.dataKey.toString('hex')]);
  });
});

describe('[ASVS v5.0.0-11.2.2] 교체', () => {
  useFakeTime();

  test('[ASVS v5.0.0-11.2.2] P-T78 ⑥ 라벨 키 판을 바꾸면(새 KMS 키) 앞머리가 k1 → k2이고 값이 다르다', async () => {
    const v1 = kmsRing({ version: '1', keyId: KEY_ARN });
    const v2 = kmsRing({ version: '2', keyId: KEY_ID });
    await started(v1.ring);
    await started(v2.ring);
    const a = v1.ring.ref(VALUE)!;
    const b = v2.ring.ref(VALUE)!;
    expect(a).toBe(refOf(v1.labelKey, 1, VALUE));
    expect(b).toBe(refOf(v2.labelKey, 2, VALUE));
    expect(a.slice(0, 3)).toBe('k1.');
    expect(b.slice(0, 3)).toBe('k2.');
    expect(a.slice(3)).not.toBe(b.slice(3));
  });

  test('[ASVS v5.0.0-11.2.2] P-T78 ④ 같은 번호를 두 번 봉하면 봉할 때마다 새 데이터 키를 받아 감싼 키가 다르다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    const first = Buffer.from(await c.seal(PAYMENT, ACCOUNT), 'base64');
    const second = Buffer.from(await c.seal(PAYMENT, ACCOUNT), 'base64');
    expect(kms.issued).toHaveLength(2);
    expect(first.subarray(3, 303).equals(kms.issued[0]!.wrapped)).toBe(true);
    expect(second.subarray(3, 303).equals(kms.issued[1]!.wrapped)).toBe(true);
    expect(first.subarray(3, 303).equals(second.subarray(3, 303))).toBe(false);
  });
});

describe('[ASVS v5.0.0-16.2.5] 비공개 칸', () => {
  useFakeTime();

  test('[ASVS v5.0.0-16.2.5] P-T78 ① KMS로 받은 라벨 키 링을 JSON·로그로 찍어도 라벨 키가 없다', async () => {
    const h = kmsRing();
    await started(h.ring);
    expect(h.ring.ref(VALUE)).toBeDefined();
    expect(JSON.stringify(h.ring)).toBe('"[PayRefKeyRing]"');
    expect(h.ring.toJSON()).toBe('[PayRefKeyRing]');
    const text = `${inspect(h.ring, { depth: 8, showHidden: true })}\n${JSON.stringify({ ring: h.ring })}`;
    for (const form of ['hex', 'base64', 'base64url'] as const) expect(text).not.toContain(h.labelKey.toString(form));
    expect(text).not.toContain(h.kms.root.toString('hex'));
  });

  test('[ASVS v5.0.0-16.2.5] P-T78 ④ KMS 암호기를 JSON·로그로 찍어도 데이터 키가 없다', async () => {
    const kms = dataKeyKms();
    const c = new KmsVirtualAccountCipher(kms.client, KEY_ID);
    await c.open(PAYMENT, await c.seal(PAYMENT, ACCOUNT));
    expect(JSON.stringify(c)).toBe('"[KmsVirtualAccountCipher]"');
    expect(c.toJSON()).toBe('[KmsVirtualAccountCipher]');
    const text = `${inspect(c, { depth: 8, showHidden: true })}\n${JSON.stringify({ c })}`;
    const dataKey = kms.issued[0]!.dataKey;
    for (const form of ['hex', 'base64'] as const) expect(text).not.toContain(dataKey.toString(form));
    expect(text).not.toContain(ACCOUNT);
  });
});
