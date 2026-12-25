// GAT-250 F-06-6 ①~⑥: 운영 밖에서 실제 제공자(메일 ses·문자 solapi)를 쓰면 PEAKET_NOTIFY_TEST_ALLOWLIST가 그 채널을 덮어야 시작한다.
// 정본: ADR-0420 결정 1·2, ADR-0410 결정 4, docs/features/notify.md §4.4, 계획 docs/review/plans/F-06-6.md §12.4.1·§12.6 RC-1~RC-4·§12.8 ①~⑥.
// - 설정 검사·전송기 조립·fanNotifyProviders는 진짜를 쓴다. 가짜는 경계 둘뿐이다: SES SDK의 send(부르면 안 되는 것을 확인하는 감시)와 전역 fetch(Solapi).
// - 주소·번호는 예약 도메인(peaket.example)과 010-0000-00xx 꼴만 쓴다(운영 꼴 시험의 발신 도메인만 자리 표시 검사를 지나는 peaket.site다). 자격 증명 값은 가짜 글자다.
import { createHash } from 'node:crypto';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as notifyConfig from '../src/modules/notify/adapters/config.js';
import { mailTransportFromEnv, smsTransportFromEnv } from '../src/modules/notify/adapters/config.js';
import { FakeMailTransport, FakeSmsTransport } from '../src/modules/notify/adapters/fake-transports.js';
import { FileMailTransport } from '../src/modules/notify/adapters/file-mail-transport.js';
import { FileSmsTransport } from '../src/modules/notify/adapters/file-sms-transport.js';
import { SesMailTransport } from '../src/modules/notify/adapters/ses-mail-transport.js';
import { SolapiSmsTransport } from '../src/modules/notify/adapters/solapi-sms-transport.js';
import { FAN_NOTIFY_MAIL, FAN_NOTIFY_SMS, fanNotifyProviders } from '../src/modules/notify/notify.module.js';
import { vapidKeys } from './fan-notify-support.js';

type Env = Record<string, string | undefined>;

/**
 * 계획 §12.4.1의 공개 함수 둘. config.ts에 있지만 이름으로 찾아 부른다.
 * 시험을 먼저 쓸 때 정적 import가 core-svc typecheck(test 폴더 포함)를 깨지 않게 만든 방식이고,
 * 함수가 없거나 이름이 바뀌면 실행 때 'is not a function'으로 분명히 실패한다.
 * 오류 문구에 PEAKET_NOTIFY_TEST_ALLOWLIST·메일·문자를 넣지 않는다(이 오류로 '던진다' 단언이 거짓 통과하지 않게).
 */
const plannedFn = (name: string): ((env: Env) => unknown) => {
  const f: unknown = Reflect.get(notifyConfig, name);
  if (typeof f !== 'function') throw new TypeError(`config.ts의 ${name} is not a function(계획 §12.4.1, 구현 전)`);
  return (env: Env): unknown => f(env);
};
const isOperationalNotifyEnv = (env: Env): boolean => {
  const out = plannedFn('isOperationalNotifyEnv')(env);
  if (typeof out !== 'boolean') throw new TypeError(`isOperationalNotifyEnv가 참·거짓이 아닌 ${typeof out}를 돌려줬다`);
  return out;
};
const assertTestAllowlistForRealProviders = (env: Env): void => {
  plannedFn('assertTestAllowlistForRealProviders')(env);
};

/** 던진 Error를 돌려준다. 던지지 않으면 시험을 실패시킨다(단언은 바깥에서 한다) */
function errorOf(label: string, fn: () => unknown): Error {
  let thrown: unknown;
  let threw = false;
  try {
    fn();
  } catch (e) {
    threw = true;
    thrown = e;
  }
  if (!threw) expect.fail(`${label}: 던지지 않았다(허용 목록 없이 실제 제공자를 조립했다)`);
  expect(thrown, label).toBeInstanceOf(Error);
  return thrown as Error;
}

const ALLOWED_PHONE = '010-0000-0001';
const ALLOWED_PHONE_DIGITS = '01000000001';
const ALLOWED_MAIL = 'allowed.fan@peaket.example';
const OTHER_PHONE = '010-0000-0002';
const OTHER_MAIL = 'other.fan@peaket.example';

const SES: Env = {
  PEAKET_NOTIFY_MAIL_PROVIDER: 'ses',
  PEAKET_SES_REGION: 'ap-northeast-2',
  PEAKET_NOTIFY_MAIL_FROM: 'no-reply@notify.peaket.site',
  PEAKET_NOTIFY_MAIL_FROM_DOMAIN: 'notify.peaket.site',
  PEAKET_SES_CONFIGURATION_SET: 'peaket-notify',
  PEAKET_SES_SNS_TOPIC_ARN: 'arn:aws:sns:ap-northeast-2:000000000000:peaket-demo-notify-ses-events',
  PEAKET_NOTIFY_MAIL_RATE_PER_SEC: '1',
};
const SOLAPI: Env = {
  PEAKET_NOTIFY_SMS_PROVIDER: 'solapi',
  PEAKET_SOLAPI_API_KEY: 'test-api-key',
  PEAKET_SOLAPI_API_SECRET: 'test-api-secret',
  PEAKET_SOLAPI_SENDER_NUMBER: '02-0000-0000',
  PEAKET_NOTIFY_SMS_RATE_PER_SEC: '1',
  PEAKET_NOTIFY_SMS_WEBHOOK_SECRET: createHash('sha1').update(Buffer.alloc(32, 9).toString('base64url'), 'utf8').digest('hex'),
  PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'off',
};
const ALIMTALK: Env = {
  PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'solapi',
  PEAKET_SOLAPI_ALIMTALK_PF_ID: 'pf-test',
  PEAKET_NOTIFY_ALIMTALK_TEMPLATES: 'BOOKING_CONFIRMED=tpl-booking',
};
const SMS_OFF: Env = { PEAKET_NOTIFY_SMS_PROVIDER: 'off', PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'off' };
const allow = (value: string): Env => ({ PEAKET_NOTIFY_TEST_ALLOWLIST: value });

/** 실운영 밖(ADR-0420 결정 1): 데모 D 이미지처럼 NODE_ENV=production이어도 PEAKET_ENV가 운영 이름이 아니면 여기다 */
const NON_OPERATIONAL: readonly (readonly [string, Env])[] = [
  ['demo', { PEAKET_ENV: 'demo' }],
  ['demo+NODE_ENV=production(데모 D 이미지)', { PEAKET_ENV: 'demo', NODE_ENV: 'production' }],
  ['local', { PEAKET_ENV: 'local' }],
  ['local+NODE_ENV=production', { PEAKET_ENV: 'local', NODE_ENV: 'production' }],
  ['ci', { PEAKET_ENV: 'ci' }],
  ['test', { PEAKET_ENV: 'test' }],
  ['환경 없음+NODE_ENV=test', { NODE_ENV: 'test' }],
];
/** 위 가운데 플랫폼이 운영처럼 보지 않는 것(file·fake·미설정을 지금도 받는 환경) */
const LOCAL_LIKE = NON_OPERATIONAL.filter(([, env]) => env.NODE_ENV !== 'production');
/** 실운영(플랫폼 PRODUCTION_PEAKET_ENVS, 또는 PEAKET_ENV 없이 NODE_ENV=production) */
const OPERATIONAL: readonly (readonly [string, Env])[] = [
  ['staging', { PEAKET_ENV: 'staging' }],
  ['prod', { PEAKET_ENV: 'prod' }],
  ['production', { PEAKET_ENV: 'production' }],
  ['prod+NODE_ENV=production', { PEAKET_ENV: 'prod', NODE_ENV: 'production' }],
  ['환경 없음+NODE_ENV=production', { NODE_ENV: 'production' }],
];

const OPTOUT = Buffer.alloc(32, 5).toString('base64url');
const VAPID: Env = (() => {
  const keys = vapidKeys();
  return { PEAKET_VAPID_PRIVATE_KEY: keys.privateKey, PEAKET_VAPID_PUBLIC_KEY: keys.publicKey, PEAKET_VAPID_SUBJECT: 'mailto:notify@peaket.site' };
})();

const providerValue = (providers: unknown[], token: symbol): unknown => {
  for (const p of providers) {
    if (typeof p === 'object' && p !== null && 'provide' in p && p.provide === token && 'useValue' in p) return p.useValue;
  }
  return undefined;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GAT-250 F-06-6 데모 허용 목록 필수화(ADR-0420 결정 1)', () => {
  test('GAT-250 F-06-6 ① 운영 밖(데모 D의 NODE_ENV=production+전체 SES 값 포함)에서 메일이 ses인데 허용 목록이 없으면 mailTransportFromEnv가 PEAKET_NOTIFY_TEST_ALLOWLIST와 메일을 가리키며 던진다', () => {
    for (const [label, base] of NON_OPERATIONAL) {
      for (const [variant, extra] of [
        ['목록 없음', {}],
        ['빈 값', allow('')],
      ] as const) {
        const e = errorOf(`${label} ${variant}`, () => mailTransportFromEnv({ ...base, ...SES, ...extra }));
        expect(e.message, `${label} ${variant}`).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
        expect(e.message, `${label} ${variant}`).toMatch(/메일/);
      }
    }
  });

  test('GAT-250 F-06-6 ② local·ci·환경 없음(NODE_ENV=test)·데모에서 문자가 solapi(알림톡 solapi 포함)인데 허용 목록이 없으면 smsTransportFromEnv가 PEAKET_NOTIFY_TEST_ALLOWLIST와 문자를 가리키며 던진다', () => {
    for (const [label, base] of NON_OPERATIONAL) {
      const e = errorOf(label, () => smsTransportFromEnv({ ...base, ...SOLAPI }));
      expect(e.message, label).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      expect(e.message, label).toMatch(/문자/);
    }
    for (const [label, base] of [
      ['demo 알림톡 solapi', { PEAKET_ENV: 'demo' }],
      ['demo+NODE_ENV=production 알림톡 solapi', { PEAKET_ENV: 'demo', NODE_ENV: 'production' }],
    ] as const) {
      const e = errorOf(label, () => smsTransportFromEnv({ ...base, ...SOLAPI, ...ALIMTALK }));
      expect(e.message, label).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      expect(e.message, label).toMatch(/문자/);
    }
  });

  test('GAT-250 F-06-6 ③ 목록이 채널을 덮지 않거나(번호만+ses, 메일만+solapi) 빈 칸뿐이면 던지고, 오류 문구에 목록의 번호·주소가 없다', () => {
    for (const [label, base] of [
      ['demo', { PEAKET_ENV: 'demo' }],
      ['demo+NODE_ENV=production', { PEAKET_ENV: 'demo', NODE_ENV: 'production' }],
    ] as const) {
      // 번호만 있는데 메일이 ses(문자는 끔): 모든 메일이 조용히 DEAD가 되는 데모가 되지 않게 시작 전에 멈춘다
      const mail = errorOf(`${label} 번호만+ses`, () => mailTransportFromEnv({ ...base, ...SES, ...SMS_OFF, ...allow(ALLOWED_PHONE) }));
      expect(mail.message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      expect(mail.message).toMatch(/메일/);
      expect(mail.message).not.toContain(ALLOWED_PHONE);
      expect(mail.message).not.toContain(ALLOWED_PHONE_DIGITS);

      // 메일만 있는데 문자가 solapi
      const sms = errorOf(`${label} 메일만+solapi`, () => smsTransportFromEnv({ ...base, ...SOLAPI, ...allow(ALLOWED_MAIL) }));
      expect(sms.message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      expect(sms.message).toMatch(/문자/);
      expect(sms.message).not.toContain(ALLOWED_MAIL);

      // 빈 칸뿐인 목록은 없는 것과 같다
      for (const blank of [' , ', ',', '   ']) {
        expect(errorOf(`${label} 빈 칸 메일`, () => mailTransportFromEnv({ ...base, ...SES, ...allow(blank) })).message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
        expect(errorOf(`${label} 빈 칸 문자`, () => smsTransportFromEnv({ ...base, ...SOLAPI, ...allow(blank) })).message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      }
    }
  });

  test('GAT-250 F-06-6 ④ assertTestAllowlistForRealProviders는 덮으면 통과·안 덮으면 던지고, 목록이 있으면 조립된 ses·solapi 전송기가 목록 밖 수신자를 대행사 호출 전에 PERMANENT test-recipient-not-allowed로 거절한다(회귀)', async () => {
    const demo: Env = { PEAKET_ENV: 'demo' };
    // 덮으면 통과
    expect(() => assertTestAllowlistForRealProviders({ ...demo, ...SES, ...SOLAPI, ...allow(`${ALLOWED_PHONE}, ${ALLOWED_MAIL}`) })).not.toThrow();
    expect(() => assertTestAllowlistForRealProviders({ ...demo, ...SES, ...SMS_OFF, ...allow(ALLOWED_MAIL) })).not.toThrow();
    expect(() => assertTestAllowlistForRealProviders({ ...demo, ...SOLAPI, ...allow(ALLOWED_PHONE) })).not.toThrow();
    expect(() => assertTestAllowlistForRealProviders({ PEAKET_ENV: 'demo', NODE_ENV: 'production', ...SES, ...SMS_OFF, ...allow(ALLOWED_MAIL) })).not.toThrow();

    // 안 덮으면 던진다(채널 이름을 말하고 목록 값은 싣지 않는다)
    const noSms = errorOf('메일만 목록+ses+solapi', () => assertTestAllowlistForRealProviders({ ...demo, ...SES, ...SOLAPI, ...allow(ALLOWED_MAIL) }));
    expect(noSms.message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
    expect(noSms.message).toMatch(/문자/);
    expect(noSms.message).not.toContain(ALLOWED_MAIL);
    const noMail = errorOf('번호만 목록+ses+solapi', () => assertTestAllowlistForRealProviders({ ...demo, ...SES, ...SOLAPI, ...allow(ALLOWED_PHONE) }));
    expect(noMail.message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
    expect(noMail.message).toMatch(/메일/);
    expect(noMail.message).not.toContain(ALLOWED_PHONE);
    expect(noMail.message).not.toContain(ALLOWED_PHONE_DIGITS);
    expect(errorOf('목록 없음+ses+solapi', () => assertTestAllowlistForRealProviders({ ...demo, ...SES, ...SOLAPI })).message).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);

    // 회귀: 목록이 있으면 조립되고, 조립된 전송기는 목록 밖 수신자를 대행사(SES SDK·Solapi HTTP)를 부르기 전에 영구 거절한다
    const sesSend = vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(new Error('SES SDK를 부르면 안 된다'));
    const solapiFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('Solapi를 부르면 안 된다');
    });
    vi.stubGlobal('fetch', solapiFetch);
    // 만에 하나 HTTP로 나가도 바깥이 아니라 닫힌 지역 주소로 간다(운영 밖에서만 읽는 값)
    const env: Env = { ...demo, ...SES, ...SOLAPI, PEAKET_SOLAPI_BASE_URL: 'http://127.0.0.1:9', ...allow(`${ALLOWED_PHONE}, ${ALLOWED_MAIL}`) };

    const mail = mailTransportFromEnv(env);
    expect(mail).toBeInstanceOf(SesMailTransport);
    if (!(mail instanceof SesMailTransport)) return;
    expect(mail.describe()).toMatchObject({ provider: 'ses', configurationSet: 'peaket-notify', fromDomain: 'notify.peaket.site' });
    await expect(mail.send({ to: OTHER_MAIL, subject: 's', body: 'b', headers: {}, messageKey: 'k-1' })).rejects.toMatchObject({
      kind: 'PERMANENT',
      message: 'test-recipient-not-allowed',
    });

    const sms = smsTransportFromEnv(env);
    expect(sms).toBeInstanceOf(SolapiSmsTransport);
    if (!(sms instanceof SolapiSmsTransport)) return;
    expect(sms.describe()).toMatchObject({ provider: 'solapi' });
    await expect(sms.send({ to: OTHER_PHONE, body: 'b', messageKey: 'k-2' })).rejects.toMatchObject({
      kind: 'PERMANENT',
      message: 'test-recipient-not-allowed',
    });

    // 실운영(staging·prod)도 목록이 있으면 지금처럼 목록 밖 수신자를 대행사 호출 전에 거절한다(계획 §12.4.1 표, RV-R-02)
    for (const [label, op] of [
      ['prod', { PEAKET_ENV: 'prod' }],
      ['staging+NODE_ENV=production', { PEAKET_ENV: 'staging', NODE_ENV: 'production' }],
    ] as const) {
      const opEnv: Env = { ...op, ...SES, ...SOLAPI, ...allow(`${ALLOWED_PHONE}, ${ALLOWED_MAIL}`) };
      const opMail = mailTransportFromEnv(opEnv);
      expect(opMail, label).toBeInstanceOf(SesMailTransport);
      await expect(opMail?.send({ to: OTHER_MAIL, subject: 's', body: 'b', headers: {}, messageKey: `k-${label}-1` }), label).rejects.toMatchObject({
        kind: 'PERMANENT',
        message: 'test-recipient-not-allowed',
      });
      const opSms = smsTransportFromEnv(opEnv);
      expect(opSms, label).toBeInstanceOf(SolapiSmsTransport);
      await expect(opSms?.send({ to: OTHER_PHONE, body: 'b', messageKey: `k-${label}-2` }), label).rejects.toMatchObject({
        kind: 'PERMANENT',
        message: 'test-recipient-not-allowed',
      });
    }

    expect(sesSend).not.toHaveBeenCalled();
    expect(solapiFetch).not.toHaveBeenCalled();
  });

  test('GAT-250 F-06-6 ⑤ isOperationalNotifyEnv 표(계획 §12.4.1)와, 실운영·file·fake·off·미설정이 허용 목록 없이 지금처럼 조립된다(회귀)', () => {
    for (const [label, env] of OPERATIONAL) expect(isOperationalNotifyEnv(env), label).toBe(true);
    for (const [label, env] of NON_OPERATIONAL) expect(isOperationalNotifyEnv(env), label).toBe(false);
    expect(isOperationalNotifyEnv({}), '환경 없음·NODE_ENV 없음').toBe(false);
    expect(isOperationalNotifyEnv({ NODE_ENV: 'development' }), '환경 없음+NODE_ENV=development').toBe(false);

    // 실운영은 허용 목록이 선택값이다(지금 그대로): 없어도 SES·Solapi 전송기를 조립한다
    for (const [label, op] of OPERATIONAL) {
      expect(() => assertTestAllowlistForRealProviders({ ...op, ...SES, ...SOLAPI }), label).not.toThrow();
      expect(mailTransportFromEnv({ ...op, ...SES }), label).toBeInstanceOf(SesMailTransport);
      expect(smsTransportFromEnv({ ...op, ...SOLAPI }), label).toBeInstanceOf(SolapiSmsTransport);
    }

    // 운영 밖의 파일·가짜·끔·미설정은 허용 목록 없이 지금처럼 조립된다
    for (const [label, base] of LOCAL_LIKE) {
      const fakeEnv: Env = { ...base, PEAKET_NOTIFY_MAIL_PROVIDER: 'fake', PEAKET_NOTIFY_SMS_PROVIDER: 'fake' };
      const fileEnv: Env = {
        ...base,
        PEAKET_NOTIFY_MAIL_PROVIDER: 'file',
        PEAKET_NOTIFY_MAIL_DIR: 'notify-outbox/mail',
        PEAKET_NOTIFY_SMS_PROVIDER: 'file',
        PEAKET_NOTIFY_SMS_DIR: 'notify-outbox/sms',
      };
      const offEnv: Env = { ...base, ...SMS_OFF };
      for (const env of [fakeEnv, fileEnv, offEnv, base]) expect(() => assertTestAllowlistForRealProviders(env), label).not.toThrow();
      expect(mailTransportFromEnv(fakeEnv), label).toBeInstanceOf(FakeMailTransport);
      expect(smsTransportFromEnv(fakeEnv), label).toBeInstanceOf(FakeSmsTransport);
      expect(mailTransportFromEnv(fileEnv), label).toBeInstanceOf(FileMailTransport);
      expect(smsTransportFromEnv(fileEnv), label).toBeInstanceOf(FileSmsTransport);
      expect(smsTransportFromEnv(offEnv), label).toBeNull();
      expect(mailTransportFromEnv(base), label).toBeNull();
      expect(smsTransportFromEnv(base), label).toBeNull();
    }

    // 조립 전체도 그대로다: 데모 미설정(메모리 대역)과 운영 전체 값(허용 목록 없음)
    expect(() => fanNotifyProviders({ storage: 'memory', env: { PEAKET_ENV: 'demo' } })).not.toThrow();
    const prod = fanNotifyProviders({ storage: 'memory', env: { PEAKET_ENV: 'prod', ...SES, ...SOLAPI, ...VAPID, PEAKET_NOTIFY_OPTOUT_KEY: OPTOUT } });
    expect(providerValue(prod.providers, FAN_NOTIFY_MAIL)).toBeInstanceOf(SesMailTransport);
    expect(providerValue(prod.providers, FAN_NOTIFY_SMS)).toBeInstanceOf(SolapiSmsTransport);
  });

  test('GAT-250 F-06-6 ⑥ fanNotifyProviders는 전송기를 주입해도(wiring.mail·sms) 운영 밖+실제 제공자+목록 없음이면 listen() 전에 던지고, 채널을 덮는 목록을 주면 조립된다', () => {
    const demoMail: Env = { PEAKET_ENV: 'demo', ...SES };
    // 데모 D: 이미지가 NODE_ENV=production이라 운영 필수 값(VAPID·수신 거부 키·문자 provider)도 함께 준다. 빠진 것은 허용 목록뿐이다
    const demoD: Env = { PEAKET_ENV: 'demo', NODE_ENV: 'production', ...SES, ...SMS_OFF, ...VAPID, PEAKET_NOTIFY_OPTOUT_KEY: OPTOUT };
    const demoSms: Env = { PEAKET_ENV: 'demo', ...SOLAPI };
    const wiring = () => ({ mail: new FakeMailTransport(), sms: new FakeSmsTransport() });

    for (const [label, env, channel] of [
      ['demo ses', demoMail, /메일/],
      ['데모 D ses', demoD, /메일/],
      ['demo solapi', demoSms, /문자/],
    ] as const) {
      const e = errorOf(label, () => fanNotifyProviders({ storage: 'memory', wiring: wiring(), env }));
      expect(e.message, label).toMatch(/PEAKET_NOTIFY_TEST_ALLOWLIST/);
      expect(e.message, label).toMatch(channel);
    }

    // 채널을 덮는 목록을 주면 조립되고, 주입한 전송기를 그대로 쓴다
    for (const [label, env] of [
      ['demo ses+메일 목록', { ...demoMail, ...allow(ALLOWED_MAIL) }],
      ['데모 D ses+메일 목록', { ...demoD, ...allow(ALLOWED_MAIL) }],
      ['demo solapi+번호 목록', { ...demoSms, ...allow(ALLOWED_PHONE) }],
    ] as const) {
      const w = wiring();
      const { providers } = fanNotifyProviders({ storage: 'memory', wiring: w, env });
      expect(providerValue(providers, FAN_NOTIFY_MAIL), label).toBe(w.mail);
      expect(providerValue(providers, FAN_NOTIFY_SMS), label).toBe(w.sms);
    }
  });
});
