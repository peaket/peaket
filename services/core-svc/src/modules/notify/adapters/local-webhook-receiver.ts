// 로컬에서 파트너 웹훅을 끝까지 보는 길(ADR-0728). 발송기는 공인 주소의 https만 받아 이 PC의 수신 서버로는 보낼 수 없다.
// 그래서 로컬만 정한 이름 하나를 이 PC의 수신 서버(tools/local/local-webhook-receiver.mjs)로 돌린다. 그 밖의 주소는 운영과 같은 규칙을 그대로 지난다.
// 운영·스테이징·데모에 이 값이 들어가면 시작하지 않는다. 사설 주소로 보내지 않는 규칙에 구멍이 생기기 때문이다.
import { dnsLookup } from './dns-lookup.js';
import type { PushLookup } from '../domain/fan-notify-ports.js';

export const LOCAL_WEBHOOK_RECEIVER_ENV = 'PEAKET_LOCAL_WEBHOOK_RECEIVER';
/** 로컬에서 웹훅 주소로 등록하는 이름: https://webhook.receiver.example/<아무 경로> */
export const LOCAL_WEBHOOK_HOST = 'webhook.receiver.example';
const LOCAL_ENVS = ['local', 'ci'];
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);
/** 주소 검사를 지나는 공인 주소. 이 주소로는 보내지 않는다(originOf가 수신 서버로 바꾼다) */
const NEVER_CONTACTED = [{ address: '1.1.1.1', family: 4 }];

/** 발송기(HttpsWebhookTransport)와 주소 등록이 함께 쓰는 이름 해석과 보내기 */
export interface LocalWebhookReceiver {
  readonly lookup: PushLookup;
  readonly originOf: (url: URL) => string;
}

/**
 * 값이 없으면 undefined다(운영과 같은 길).
 * @throws Error local·ci가 아닌데 값이 있거나, 이 PC의 http 주소가 아님
 */
export function localWebhookReceiverFromEnv(env: Record<string, string | undefined>): LocalWebhookReceiver | undefined {
  const raw = env[LOCAL_WEBHOOK_RECEIVER_ENV]?.trim();
  if (!raw) return undefined;
  if (!LOCAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new Error(`${LOCAL_WEBHOOK_RECEIVER_ENV}는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  const receiver = URL.parse(raw);
  if (receiver?.protocol !== 'http:' || !LOOPBACK.has(receiver.hostname)) throw new Error(`${LOCAL_WEBHOOK_RECEIVER_ENV}는 이 PC의 http 주소여야 한다`);
  return {
    lookup: async (hostname) => (hostname === LOCAL_WEBHOOK_HOST ? NEVER_CONTACTED : dnsLookup(hostname)),
    originOf: (url) => (url.hostname === LOCAL_WEBHOOK_HOST ? receiver.origin : url.origin),
  };
}
