// 팬 알림 보기: 알림함(API), 발송 기록(DB), 파일로 남은 이메일, Solapi 흉내가 받은 문자·알림톡.
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_SOLAPI_PHONES, outsideSendingRisk } from '../../local-solapi.mjs';
import { lit } from './stage.mjs';
import { waitFor } from './wait.mjs';

const MAIL_FILE = 'notification-mail.jsonl';

/**
 * Solapi 흉내. 알림이 이 PC 밖으로 나갈 수 있거나 흉내가 답하지 않으면 던진다. 흐름은 무엇을 만들기 전에 이것부터 부른다
 * @returns {Promise<{ messages: () => Promise<object[]>, resendReport: (messageId: string) => Promise<{ coreStatus: number | null }> }>}
 */
export async function connectSolapiSim(stage) {
  const env = stage.env('core');
  const risk = outsideSendingRisk(env);
  if (risk !== undefined) throw new Error(`${risk}. 'node tools/local/dev-stack.mjs up --solapi-sim'으로 서버를 다시 켜 주세요`);
  const { origin } = new URL(env.PEAKET_SOLAPI_BASE_URL);
  const send = async (method, path) => {
    const res = await fetch(`${origin}${path}`, { method, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Solapi 흉내 ${method} ${path} → ${res.status}`);
    return res.json();
  };
  const health = await send('GET', '/__sim/health').catch(() => undefined);
  if (health?.ok !== true) throw new Error("Solapi 흉내가 답하지 않습니다. 'dev-stack.mjs up --solapi-sim'으로 켰는지 봐 주세요");
  return {
    messages: async () => (await send('GET', '/__sim/messages')).messages,
    resendReport: (messageId) => send('POST', `/__sim/reports/${messageId}/resend`),
  };
}

/** 흉내가 받는 번호 하나. digits는 끝자리로 쓸 숫자들이다(끝자리가 알림톡인지 문자 대체인지를 정한다) */
export function pickPhone(digits, pickIndex = randomInt) {
  const phones = LOCAL_SOLAPI_PHONES.filter((phone) => digits.includes(phone.at(-1)));
  return phones[pickIndex(phones.length)];
}

/** 알림함의 알림(최근 순) */
export const inboxOf = async (fan) => (await fan.client.call('알림함', 'GET /v1/notifications?limit=50')).body.items;
export const unreadCountOf = async (fan) => (await fan.client.call('안 읽은 알림 수', 'GET /v1/notification-unread-count')).body.count;
export const readNotification = (fan, notificationId) => fan.client.call('알림 읽음', `POST /v1/notifications/${notificationId}/read`, { expected: [204] });

/** 그 종류들이 몇 번씩 왔는가. 오지 않은 종류는 0이다 */
export const countKinds = (items, kinds) => Object.fromEntries(kinds.map((kind) => [kind, items.filter((i) => i.kind === kind).length]));

/** 그 종류의 알림이 올 때까지 기다린다. 끝내 오지 않아도 던지지 않고 마지막에 본 알림함을 준다 */
export async function waitForNotice(fan, kind, { timeoutMs = 90_000 } = {}) {
  let items = [];
  const hasArrived = async () => (items = await inboxOf(fan)).some((i) => i.kind === kind);
  await waitFor(`${kind} 알림`, hasArrived, { timeoutMs, everyMs: 2_000 }).catch(() => undefined);
  return items;
}

/** 오픈·취소표 알림 신청 */
export const subscribe = (fan, eventId, body) => fan.client.call('알림 신청', `POST /v1/events/${eventId}/subscriptions`, { body, expected: [200, 201] });
export const unsubscribe = (fan, eventId, kind) => fan.client.call('알림 신청 지우기', `DELETE /v1/events/${eventId}/subscriptions?kind=${kind}`, { expected: [204] });

/** 발송 기록. 끝난 발송만 있다 */
export const deliveriesOf = (stage, fan, kind) =>
  stage.rows(
    'core',
    `select channel, requested_channel as "requestedChannel", status, provider_message_id as "messageId", provider_status as "providerStatus", provider_result_code as "resultCode", provider_event_id as "reportId"
       from notification_delivery where account_id = ${lit(fan.accountId)} and kind = ${lit(kind)} order by created_at`,
  );

/** 문자·알림톡 발송 기록이 바라는 모습이 될 때까지 기다린다. 되지 않아도 던지지 않고 마지막 기록을 준다 */
export async function waitForTexts(stage, fan, kind, isDone) {
  let rows = [];
  const isSettled = async () => isDone((rows = deliveriesOf(stage, fan, kind).filter((d) => d.channel !== 'EMAIL')));
  await waitFor('문자·알림톡 발송 기록', isSettled, { timeoutMs: 90_000, everyMs: 2_000 }).catch(() => undefined);
  return rows;
}

/** 파일로 남은 이메일 가운데 이 팬에게 간 것. 열쇠(messageKey)의 앞부분이 알림 종류나 발송 단계다 */
export function mailsTo(stage, fan) {
  const file = join(stage.env('core').PEAKET_NOTIFY_MAIL_DIR, MAIL_FILE);
  return existsSync(file) ? mailsIn(readFileSync(file, 'utf8'), fan.person.email) : [];
}

/** @returns {{ messageKey: string, subject: string }[]} */
export function mailsIn(ndjson, email) {
  return ndjson
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((mail) => mail.to === email);
}
