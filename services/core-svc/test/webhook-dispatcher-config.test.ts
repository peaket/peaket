// 파트너 웹훅 발송 전용 파드의 설정 시험(RX-05, docs/infra.md §9 '네트워크 격리 계층', ASVS notify 13.2.2).
import { describe, expect, it } from 'vitest';
import { loadWebhookDispatcherConfig } from '../src/webhook-dispatcher/config.js';

const NOTIFY = { PEAKET_NOTIFY_DATABASE_URL: 'postgres://notify' };

describe('RX-05 core-webhook-dispatcher 설정 [ASVS v5.0.0-13.2.2]', () => {
  it('발송 원장 주소 하나로 뜨고, 없으면 뜨지 않는다', () => {
    expect(loadWebhookDispatcherConfig({ ...NOTIFY, PEAKET_ENV: 'prod', PEAKET_KAFKA_BROKERS: 'b:9098' })).toEqual({ databaseUrl: 'postgres://notify' });
    expect(() => loadWebhookDispatcherConfig({})).toThrow('PEAKET_NOTIFY_DATABASE_URL이 없다');
  });

  it('다른 DB나 Redis 주소가 있으면 뜨지 않고, 값은 글에 싣지 않는다', () => {
    const leaked = { ...NOTIFY, PEAKET_DATABASE_URL: 'postgres://core-secret', PEAKET_QUEUE_REDIS_URL: '' };
    expect(() => loadWebhookDispatcherConfig(leaked)).toThrow(/PEAKET_DATABASE_URL, PEAKET_QUEUE_REDIS_URL$/);
    expect(() => loadWebhookDispatcherConfig(leaked)).not.toThrow('core-secret');
  });
});
