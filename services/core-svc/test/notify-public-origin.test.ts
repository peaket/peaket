// 메일·알림에 나가는 주소 설정(FIX-public-origin-2026-12-25): staging·prod는 자리 표시 주소로 뜨지 않는다.
import { describe, expect, test } from 'vitest';
import { mailProviderConfigFromEnv, publicApiOriginFromEnv, publicOriginFromEnv } from '../src/modules/notify/adapters/config.js';

const SES = (domain: string) => ({ PEAKET_NOTIFY_MAIL_PROVIDER: 'ses', PEAKET_SES_REGION: 'ap-northeast-2', PEAKET_NOTIFY_MAIL_FROM: `no-reply@${domain}`, PEAKET_NOTIFY_MAIL_FROM_DOMAIN: domain, PEAKET_SES_CONFIGURATION_SET: 'peaket-notify', PEAKET_SES_SNS_TOPIC_ARN: 'arn:aws:sns:ap-northeast-2:111122223333:x', PEAKET_NOTIFY_MAIL_RATE_PER_SEC: '1' });

describe('N-T20 알림 링크의 출처', () => {
  test('N-T20 ⑥ 팬 웹과 팬 API 출처는 prod·staging에서 없거나 자리 표시면 던지고, ci에서는 기본값이다', () => {
    for (const [read, name, real, fallback] of [[publicOriginFromEnv, 'PEAKET_PUBLIC_ORIGIN', 'https://www.peaket.site', 'https://peaket.example'], [publicApiOriginFromEnv, 'PEAKET_PUBLIC_API_ORIGIN', 'https://api.peaket.site', 'https://api.peaket.example']] as const) {
      for (const PEAKET_ENV of ['staging', 'prod']) {
        expect(() => read({ PEAKET_ENV })).toThrow(name);
        expect(() => read({ PEAKET_ENV, [name]: fallback })).toThrow(name);
        expect(read({ PEAKET_ENV, [name]: real })).toBe(real);
      }
      expect(read({ PEAKET_ENV: 'ci' })).toBe(fallback);
    }
  });

  test('N-T20 ⑥ 메일 발신 도메인이 자리 표시로 남으면 prod에서 뜨지 않는다', () => {
    expect(() => mailProviderConfigFromEnv({ PEAKET_ENV: 'prod', ...SES('notify.peaket.example') })).toThrow('PEAKET_NOTIFY_MAIL_FROM_DOMAIN');
    expect(mailProviderConfigFromEnv({ PEAKET_ENV: 'prod', ...SES('notify.peaket.site') })).toMatchObject({ kind: 'ses', fromDomain: 'notify.peaket.site' });
  });
});
