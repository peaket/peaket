// GAT-250 F-06-6 ⑦⑧: SNS 구독 확인 보조(ADR-0420 결정 5). 서비스는 SubscribeURL을 부르지 않고, 검증된 확인 메시지일 때만
// 운영자가 `aws sns confirm-subscription`에 쓸 토픽·토큰을 운영 로그 한 줄로 남긴다.
// 정본: ADR-0420 결정 5, docs/features/notify.md §4.9.3, 계획 docs/review/plans/F-06-6.md §12.4.2·§12.6 RC-5·RC-6·§12.8 ⑦⑧.
// - 서명 문자열은 AWS 규격(구독 확인: Message·MessageId·SubscribeURL·Timestamp·Token·TopicArn·Type 차례, 이름과 값을 줄마다)이다.
//   기존 시험의 canonical 함수를 옮기지 않고 이 파일이 규격대로 따로 만든다.
// - 서명 검증·종류 분류·ProviderEvents는 진짜를 쓴다. 가짜는 경계뿐이다: SNS 인증서 해석기(이 파일이 만든 시험 키), 시계, 로그·지표 콜백, 전역 fetch(감시).
// - 시험 키쌍·토큰·계정 번호(000000000000)는 그 자리에서 만든 가짜다.
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { ProviderEvents, type ProviderEventSignals } from '../src/modules/notify/application/provider-events.js';
import { ProviderWebhookError, verifySnsNotification, type SnsVerifyOptions } from '../src/modules/notify/domain/provider-webhook.js';

const NOW = Date.parse('2026-12-04T09:00:00+09:00');
const TOPIC = 'arn:aws:sns:ap-northeast-2:000000000000:peaket-staging-notify-ses-events';
const OTHER_TOPIC = 'arn:aws:sns:ap-northeast-2:000000000000:someone-else-topic';
const CERT_HOST = 'sns.ap-northeast-2.amazonaws.com';
const CERT_URL = `https://${CERT_HOST}/SimpleNotificationService-00000000000000000000000000000000.pem`;
/** SNS가 구독 확인에 싣는 확인 토큰(가짜 16진수). 로그에 이 글자가 있는지로 토큰 노출을 본다 */
const TOKEN = '2336412f37fb687f5d51e6e2425f004aed0000000000000000000000000000000000000000000000000000000000000000';
const SUBSCRIBE_URL = `https://${CERT_HOST}/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=${TOKEN}`;

const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = signer.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

interface Confirmation {
  Type: 'SubscriptionConfirmation';
  MessageId: string;
  Token?: string;
  TopicArn: string;
  Message: string;
  SubscribeURL: string;
  Timestamp: string;
  SignatureVersion: '1' | '2';
  Signature: string;
  SigningCertURL: string;
}

/** AWS 규격의 구독 확인 서명 문자열. withToken이 거짓이면 Token 줄을 빼고 만든다(규격 밖 서명을 흉내 낼 때) */
function confirmationStringToSign(m: Confirmation, withToken = true): string {
  const fields: [string, string | undefined][] = [
    ['Message', m.Message],
    ['MessageId', m.MessageId],
    ['SubscribeURL', m.SubscribeURL],
    ['Timestamp', m.Timestamp],
    ['Token', withToken ? m.Token : undefined],
    ['TopicArn', m.TopicArn],
    ['Type', m.Type],
  ];
  return fields
    .filter((f): f is [string, string] => f[1] !== undefined)
    .map(([name, value]) => `${name}\n${value}\n`)
    .join('');
}

/** 실제 꼴의 구독 확인(평문 Message, Token 있음). 서명은 맨 끝에 다시 건다 */
function confirmation(over: Partial<Confirmation> = {}, o: { key?: typeof signer.privateKey; withToken?: boolean } = {}): Confirmation {
  const topic = over.TopicArn ?? TOPIC;
  const m: Confirmation = {
    Type: 'SubscriptionConfirmation',
    MessageId: '165545c9-2a5c-472c-8df2-7ff2be2b3b1b',
    Token: TOKEN,
    TopicArn: topic,
    Message: `You have chosen to subscribe to the topic ${topic}.\nTo confirm the subscription, visit the SubscribeURL included in this message.`,
    SubscribeURL: SUBSCRIBE_URL,
    Timestamp: new Date(NOW - 1_000).toISOString(),
    SignatureVersion: '1',
    Signature: '',
    SigningCertURL: CERT_URL,
    ...over,
  };
  const algo = m.SignatureVersion === '1' ? 'RSA-SHA1' : 'RSA-SHA256';
  return { ...m, Signature: sign(algo, Buffer.from(confirmationStringToSign(m, o.withToken ?? true), 'utf8'), o.key ?? signer.privateKey).toString('base64') };
}

function verifyOptions(certResolver: (url: string) => Promise<string>): SnsVerifyOptions {
  return { allowedTopicArn: TOPIC, certHost: CERT_HOST, nowMs: NOW, certResolver };
}

/** 거절 값을 돌려준다. 통과하면 시험을 실패시킨다 */
const rejectionOf = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => expect.fail('거절되지 않았다'),
    (e: unknown) => e,
  );

function harness(certResolver: (url: string) => Promise<string> = async () => PEM) {
  const logs: Record<string, unknown>[] = [];
  const rejected: [string, string][] = [];
  const signals: ProviderEventSignals = {
    event: () => undefined,
    rejected: (provider, reason) => {
      rejected.push([provider, reason]);
    },
  };
  const events = new ProviderEvents({
    wiring: { ses: { allowedTopicArn: TOPIC, certHost: CERT_HOST, certResolver, now: () => NOW } },
    signals,
    clock: () => NOW,
    log: (line) => {
      logs.push(line);
    },
  });
  return { events, logs, rejected };
}

let fetchSpy: Mock<typeof fetch>;
beforeEach(() => {
  fetchSpy = vi.fn<typeof fetch>(async () => {
    throw new Error('SubscribeURL·바깥 주소를 부르면 안 된다');
  });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GAT-250 F-06-6 SNS 구독 확인 보조(ADR-0420 결정 5)', () => {
  test('GAT-250 F-06-6 ⑦ Token을 넣은 서명 문자열(AWS 차례)·평문 Message의 실제 꼴 구독 확인을 verifySnsNotification이 SUBSCRIPTION_CONFIRMATION으로 거절하고 subscription에 토픽·토큰을 싣는다. 인증서 해석기는 SigningCertURL로만, fetch는 한 번도 불리지 않는다', async () => {
    // SNS 기본 서명 판(1, SHA1)과 토픽에 켜는 판(2, SHA256) 모두
    for (const version of ['1', '2'] as const) {
      const resolved: string[] = [];
      const err = await rejectionOf(
        verifySnsNotification(JSON.stringify(confirmation({ SignatureVersion: version })), verifyOptions(async (url) => {
          resolved.push(url);
          return PEM;
        })),
      );
      expect(err, `판 ${version}`).toBeInstanceOf(ProviderWebhookError);
      expect(err, `판 ${version}`).toMatchObject({ code: 'SUBSCRIPTION_CONFIRMATION' });
      expect(Reflect.get(Object(err), 'subscription'), `판 ${version}`).toStrictEqual({ topicArn: TOPIC, token: TOKEN });
      // 인증서는 SigningCertURL로 한 번만 받고, SubscribeURL은 어디로도 부르지 않는다
      expect(resolved, `판 ${version}`).toEqual([CERT_URL]);
    }

    // 본문에 Token이 있는데 Token 줄 없이 서명했다면 AWS 규격 서명이 아니다: 서명 불일치이고 토큰을 싣지 않는다
    const forged = await rejectionOf(verifySnsNotification(JSON.stringify(confirmation({}, { withToken: false })), verifyOptions(async () => PEM)));
    expect(forged).toBeInstanceOf(ProviderWebhookError);
    expect(forged).toMatchObject({ code: 'SIGNATURE' });
    expect(Reflect.get(Object(forged), 'subscription')).toBeUndefined();

    // Token이 없는 확인(평문 Message)은 서명이 맞으면 Message를 JSON으로 풀기 전에 구독 확인으로 거절하고, 실을 토큰이 없다
    const tokenless = await rejectionOf(verifySnsNotification(JSON.stringify(confirmation({ Token: undefined })), verifyOptions(async () => PEM)));
    expect(tokenless).toBeInstanceOf(ProviderWebhookError);
    expect(tokenless).toMatchObject({ code: 'SUBSCRIPTION_CONFIRMATION' });
    expect(Reflect.get(Object(tokenless), 'subscription')).toBeUndefined();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('GAT-250 F-06-6 ⑧ ProviderEvents.ses는 검증된 구독 확인에만 notify-sns-subscription-pending 로그 한 줄을 남기고 rejected(ses, SUBSCRIPTION_CONFIRMATION)을 부른다. 토픽·인증서 주소·시각·서명이 틀린 확인이면 어느 로그 줄에도 토큰이 없다', async () => {
    const ok = harness();
    const err = await rejectionOf(ok.events.ses(JSON.stringify(confirmation()), {}));
    expect(err).toBeInstanceOf(ProviderWebhookError);
    expect(err).toMatchObject({ code: 'SUBSCRIPTION_CONFIRMATION' });
    // 정확히 이 다섯 칸, 한 줄(운영자가 aws sns confirm-subscription에 쓴다)
    expect(ok.logs).toStrictEqual([{ level: 'warn', kind: 'notify-sns-subscription-pending', topicArn: TOPIC, token: TOKEN }]);
    expect(ok.rejected).toEqual([['ses', 'SUBSCRIPTION_CONFIRMATION']]);

    const cases: [string, Confirmation, (url: string) => Promise<string>, string][] = [
      ['다른 토픽', confirmation({ TopicArn: OTHER_TOPIC }), async () => PEM, 'TOPIC'],
      ['인증서 주소가 SNS 호스트가 아님', confirmation({ SigningCertURL: `https://${CERT_HOST}.attacker.example/SimpleNotificationService-0.pem` }), async () => PEM, 'CERT_HOST'],
      ['인증서를 읽지 못함', confirmation(), async () => Promise.reject(new Error('인증서 응답 503')), 'CERT_HOST'],
      ['남의 키로 서명', confirmation({}, { key: stranger.privateKey }), async () => PEM, 'SIGNATURE'],
      ['두 시간 전 메시지', confirmation({ Timestamp: new Date(NOW - 2 * 60 * 60 * 1_000).toISOString() }), async () => PEM, 'STALE'],
    ];
    for (const [label, message, resolver, code] of cases) {
      const h = harness(resolver);
      const e = await rejectionOf(h.events.ses(JSON.stringify(message), {}));
      expect(e, label).toBeInstanceOf(ProviderWebhookError);
      expect(e, label).toMatchObject({ code });
      expect(h.rejected, label).toEqual([['ses', code]]);
      expect(JSON.stringify(h.logs), label).not.toContain(TOKEN);
      expect(h.logs.filter((l) => l.kind === 'notify-sns-subscription-pending'), label).toEqual([]);
    }

    // Token이 없는 확인은 서명이 맞아도 남길 토큰이 없다(로그 줄 없음)
    const tokenless = harness();
    await expect(tokenless.events.ses(JSON.stringify(confirmation({ Token: undefined })), {})).rejects.toMatchObject({ code: 'SUBSCRIPTION_CONFIRMATION' });
    expect(tokenless.logs.filter((l) => l.kind === 'notify-sns-subscription-pending')).toEqual([]);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
