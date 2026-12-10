// F-06-9 T4 수신 허용 목록: 실제 문자·메일 전송기가 목록 밖 주소를 거부하는지 본다.
import { describe, expect, test } from 'vitest';
import { testRecipientAllowlistFromEnv } from '../src/modules/notify/adapters/config.js';
import { SesMailTransport } from '../src/modules/notify/adapters/ses-mail-transport.js';
import { SolapiSmsTransport } from '../src/modules/notify/adapters/solapi-sms-transport.js';

const ALLOW = testRecipientAllowlistFromEnv({
  PEAKET_NOTIFY_TEST_ALLOWLIST: '010 0000 0001, ALLOWED.FAN@PEAKET.TEST',
})!;

describe('PEAKET_NOTIFY_TEST_ALLOWLIST', () => {
  test('전화번호는 숫자만, 메일은 소문자로 정규화하고 빈 값은 제한 없음이다', () => {
    expect([...ALLOW.phones]).toEqual(['01000000001']);
    expect([...ALLOW.emails]).toEqual(['allowed.fan@peaket.test']);
    expect(testRecipientAllowlistFromEnv({})).toBeUndefined();
    expect(testRecipientAllowlistFromEnv({ PEAKET_NOTIFY_TEST_ALLOWLIST: ' , ' })).toBeUndefined();
    expect(() => testRecipientAllowlistFromEnv({ PEAKET_NOTIFY_TEST_ALLOWLIST: 'not-an-email@' })).toThrow(/메일/);
    expect(() => testRecipientAllowlistFromEnv({ PEAKET_NOTIFY_TEST_ALLOWLIST: '1234' })).toThrow(/전화번호/);
  });

  test('SES는 허용된 메일만 보내고 목록 밖 주소는 영구 거절한다', async () => {
    const sent: unknown[] = [];
    const transport = new SesMailTransport({
      region: 'ap-northeast-2',
      snsTopicArn: 'arn:aws:sns:ap-northeast-2:123456789012:notify',
      from: 'no-reply@peaket.test',
      fromDomain: 'peaket.test',
      configurationSet: 'peaket-notify',
      ratePerSec: 10,
      testAllowlist: ALLOW,
      client: {
        send: async (input) => {
          sent.push(input);
          return { MessageId: 'm-1' };
        },
      },
    });
    await transport.send({ to: 'ALLOWED.FAN@peaket.test', subject: 's', body: 'b', headers: {}, messageKey: 'k-1' });
    expect(sent).toHaveLength(1);
    await expect(
      transport.send({ to: 'other@example.com', subject: 's', body: 'b', headers: {}, messageKey: 'k-2' }),
    ).rejects.toMatchObject({ kind: 'PERMANENT', message: 'test-recipient-not-allowed' });
    expect(sent).toHaveLength(1);
  });

  test('Solapi는 허용된 번호만 보내고 목록 밖 번호는 영구 거절한다', async () => {
    const sent: unknown[] = [];
    const transport = new SolapiSmsTransport({
      apiKey: 'k',
      apiSecret: 's',
      senderNumber: '0212345678',
      ratePerSec: 10,
      testAllowlist: ALLOW,
      fetch: async (url, init) => {
        sent.push({ url, init });
        return {
          status: 200,
          headers: {},
          text: async () => JSON.stringify({ messageList: [{ messageId: 'm-1', statusCode: '4000', type: 'SMS' }] }),
        };
      },
    });
    await transport.send({ to: '010-0000-0001', body: 'b', messageKey: 'k-1' });
    expect(sent).toHaveLength(1);
    await expect(transport.send({ to: '010-0000-0000', body: 'b', messageKey: 'k-2' })).rejects.toMatchObject({
      kind: 'PERMANENT',
      message: 'test-recipient-not-allowed',
    });
    expect(sent).toHaveLength(1);
  });
});
