// F-06-8 RECLASS 남은 몫 kind 예매 확정 한 줄기(T2, 계획 docs/review/plans/F-06-8.md §15, 무대 설계 F-06-1.md §12.4, ADR-0421). 실제 데모 무대(lane4-demo)를
// 쓰므로 Docker 잠금 안의 무대 창에서만 돌린다(F-06-1 계획 §12.10). 무대가 없으면 before가 준비 단계에서 까닭을 적고 멈춘다(건너뛰지 않는다).
// 준비: 무대 다시 세우기(F-06-1 계획 §12.4), tools/web-checks Playwright 설치(Docker 밖). 무대 창의 차례는 F-06-1 → F-06-8 → F-06-9 B다.
// 실행: PEAKET_NOTIFY_STAGE_KEEP=1 node --test --test-concurrency=1 --test-timeout=1800000 tools/local/e2e/notify-f068.e2e.mjs
//       (세 파일을 이어 돌린 뒤) node tools/local/e2e/notify-stage.mjs restore
// 흐름: 지민 계정에 시험 구독 하나를 넣고 → 시연 S1로 실제 예매를 확정해(대기열·홀드·결제 시뮬레이터·발권) → purchase Outbox가 trade.orders에 Avro로 내고
//       → core 알림 소비자(peaket.core-svc-notify.<환경>)가 풀어 → 파일 대역 메일 한 줄과 구독마다 웹 푸시 봉투 하나 → Chromium 웹 앱 푸시 워커가 알림을 띄운다.
// - N-T25 ①: Outbox CONFIRMED 값이 Confluent Avro(0 + 고정 스키마 ID)이고, core 보류 표에 그 주문 사건이 없으며, 5분 [가정] 안에 지민 주소로 메일 한 줄·구독마다 봉투 하나
// - N-T25 ②: 그 봉투는 데모 VAPID 키로 서명되고 구독 키로 풀리며 좌석 번호·예매번호 전체·이름·전화번호가 없고, Chromium 푸시 워커가 그 제목으로 알림을 띄운다
// - N-T27 ③: 예매 확정 vars는 일곱 키이고 bookingNoLast4가 purchase 예매번호(KST 날짜 + 5자리)의 끝 넷이다
// - N-T28 ①: 파일 대역 메일 html·text에 판매자 7항목·중개자 고지·미성년자 고지·취소·환불 안내가 있고 외부 이미지·스크립트가 없으며 발송 기록 판이 v1이다
// 판정 값은 정본(notify §4.8·§4.9)의 문안과 데모 시드(deploy/envs/demo/seed/base.yaml)의 판매자·공연 값에서 가져온다. 제품 코드의 상수를 가져오지 않는다.
// 기다림은 조건을 다시 묻는 것뿐이고 한도는 5분 [가정](notify §4.8 '발송 밀림 허용')이다. 한도를 넘으면 보류 표·Outbox·작업·무대 진단을 실패 글에 싣는다(§15.9).
// 덧씌우기 문자 모드는 'solapi-sim'이다: 이 주문의 알림톡을 F-06-9 갈래 B가 같은 창에서 보므로(F-06-9 계획 B-1) 확정 전에 흉내 서버를 켜 둔다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContract, readSeed } from '../demo-auth.mjs';
import {
  applyNotifyStage,
  assertNotifyStageReady,
  decryptAes128gcm,
  deliverToChromium,
  demoSqlJson,
  fanRequest,
  keepNotifyStage,
  newPushSubscription,
  registerPushSubscription,
  stageDiagnostics,
  verifyVapid,
  waitFor,
} from './notify-stage.mjs';
import { databaseNow, demoFanSession, heldOrderEvents, orderItems, orderOutboxEvents, orderSeatLabels, s1ConfirmedOrder } from './notify-booking-order.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** 사건이 메일·봉투로 나오기까지 기다리는 한도(notify §4.8 '발송 밀림 허용은 확정 뒤 5분 [가정]') */
const WAIT_MS = 5 * 60 * 1000;
/** 데모 VAPID 봉투의 aud: 구독 주소(fcm.googleapis.com)의 출처(RFC 8292) */
const FCM_ORIGIN = 'https://fcm.googleapis.com';
/** 로컬·합본 무대의 고정 스키마 번호 표(ADR-0357 결정 4, 계약 생성물) */
const LOCAL_SCHEMA_IDS = JSON.parse(readFileSync(join(REPO, 'packages', 'contracts', 'src', 'gen', 'avro', 'local-schema-ids.json'), 'utf8'));
const ORDER_SUBJECT = 'trade.orders-peaket.trade.OrderEvent';
/** notify §4.8 '변수(허용 목록)'·§4.9.1 '변수와 작업': notification_job.vars에 넣는 일곱 키 */
const BOOKING_VARS = ['productionName', 'eventStartsAt', 'venueName', 'seatSummary', 'amount', 'bookingNoLast4', 'orderId'];
/** notify §4.8 '문안'의 고정 문장(FR-053·POL-037). {상호}는 판매자 상호 */
const intermediaryNotice = (legalName) => `판매자: ${legalName}. PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다.`;
const MINOR_NOTICE = '만 19세 미만 미성년자가 법정대리인(부모 등)의 동의 없이 결제하면, 미성년자 본인이나 법정대리인이 이 계약을 취소할 수 있습니다.';
const CANCEL_REFUND_NOTICE = '공연일 10일 이내 취소 시 기준에 따른 공제 후 환불됩니다.';

let stage;
let fan;
let subscription;

before(
  async () => {
    // 무대 접속 정보·kubeconfig·Playwright가 없으면 여기서 그 목록으로 멈춘다(무대 없는 실패 확인의 정상 멈춤)
    assertNotifyStageReady({ browser: true });
    stage = await applyNotifyStage({ sms: 'solapi-sim' });
  },
  { timeout: 15 * 60 * 1000 },
);

after(async () => {
  // 시드 계정(지민)에 넣은 시험 구독을 지운다(S1~S9 시연이 같은 계정을 쓴다). 없거나 이미 지워져도 204다
  if (fan && subscription) {
    const r = await fanRequest({ accessToken: fan.accessToken, method: 'DELETE', path: `/v1/push-subscriptions/${encodeURIComponent(subscription.endpointHash)}` }).catch((e) => ({ status: `오류 ${e.message}` }));
    if (r.status !== 204) console.error(`시험 구독 지우기 → ${r.status}(지민 계정에 시험 구독이 남았다)`);
  }
  if (stage && !keepNotifyStage()) await stage.restore();
});

// ─── 무대 읽기 ──────────────────────────────────────────────────────────────

const uuid = (id) => String(id).replace(/[^0-9a-f-]/gi, '');
const mailKeyOf = (order, accountId) => `BOOKING_CONFIRMED:${order.id}:CONFIRMED:${accountId}:EMAIL`;
const pushKeyOf = (order, accountId, sub) => `BOOKING_CONFIRMED:${order.id}:CONFIRMED:${accountId}:WEB_PUSH:${sub.endpointHash}`;
/** 그 주문의 이메일·웹 푸시 작업 가운데 아직 남은 것(0이면 다 보냈다). 알림톡·문자는 F-06-9 B가 본다 */
const pendingJobs = (orderId) => demoSqlJson('core', `select dedup_key, channel, status, attempts from notification_job where kind = 'BOOKING_CONFIRMED' and target_id = '${uuid(orderId)}' and channel in ('EMAIL', 'WEB_PUSH')`);
/** 한국 시각 날짜 8자리(예매번호 앞부분, notify §4.9.1) */
const kstDay = (iso) => new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '');

/** 그 구독 해시로 간 봉투 가운데 그 종류인 것(구독 키로 풀어 본다) */
async function envelopesFor(sub, kind) {
  const out = [];
  for (const line of (await stage.pushLines()).filter((l) => l.endpointHash === sub.endpointHash)) {
    const plaintext = decryptAes128gcm(line.body, sub);
    const payload = JSON.parse(plaintext);
    if (payload.kind === kind) out.push({ line, plaintext, payload });
  }
  return out;
}

/** 기다림이 한도를 넘었을 때의 실패 글(계획 §15.9): 보류 표의 그 사건·까닭, Outbox 보냄, 남은 작업, 무대 상태 */
async function bookingDiagnostics(orderId) {
  const lines = [];
  const safe = async (what, f) => {
    try {
      lines.push(`${what}: ${JSON.stringify(await f())}`);
    } catch (e) {
      lines.push(`${what}: 읽지 못함(${e.message})`);
    }
  };
  await safe('core held_event(trade.orders, 이 주문)', () => heldOrderEvents(orderId));
  await safe('purchase Outbox(trade.orders, 이 주문)', async () => (await orderOutboxEvents(orderId)).map((e) => ({ format: e.format, schemaId: e.schemaId, type: e.event?.type, sentAt: e.sentAt })));
  await safe('core notification_job(이 주문)', () => demoSqlJson('core', `select dedup_key, channel, status, attempts, next_attempt_at from notification_job where target_id = '${uuid(orderId)}'`));
  lines.push(await stageDiagnostics().catch((e) => `무대 진단 실패: ${e.message}`));
  return lines.join('\n');
}

/** 주문 회차의 공연을 시드에서 찾는다(판정 값의 출처: 공연명·장소·판매자 7항목) */
async function seedProductionOf(order) {
  const rows = await demoSqlJson('core', `select p.title, e.starts_at from event e join production p on p.id = e.production_id where e.id = '${uuid(order.event_id)}'`);
  assert.equal(rows.length, 1, `core에서 주문 회차 ${order.event_id}의 공연을 찾지 못했다`);
  const seed = readSeed();
  const production = (seed.productions ?? []).find((p) => p.title === rows[0].title);
  assert.ok(production, `시드에 공연 ${rows[0].title}이(가) 없다`);
  const promoter = (seed.promoters ?? []).find((p) => p.key === production.promoterKey);
  assert.ok(promoter, `시드에 판매자 ${production.promoterKey}이(가) 없다`);
  return { production, promoter, startsAt: rows[0].starts_at };
}

/** 한국 시각 'HH:mm'(회차 일시 표기의 꼴과 상관없이 KST 시각이 보이는지 본다, notify §4.9.2 '회차 일시는 KST') */
const kstHourMinute = (iso) => new Date(Date.parse(iso) + 9 * 60 * 60 * 1000).toISOString().slice(11, 16);

/** 전화번호 원문·국내 숫자·국내 붙임표·E.164 네 꼴(어느 꼴로 새어도 잡는다) */
function phoneForms(raw) {
  const digits = String(raw).replace(/\D/g, '');
  const national = digits.startsWith('82') ? `0${digits.slice(2)}` : digits;
  const dashed = national.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  return [...new Set([String(raw), national, dashed, `+82${national.slice(1)}`])];
}

/** 정본 seatSummary(notify §4.9.1): 등급별 'catalog 등급 이름 n매'. 등급 이름을 하나라도 못 찾으면 '좌석 {n}매'. 차례는 정본이 정하지 않아 정렬해 견준다 */
async function expectedSeatEntries(order, items) {
  const names = new Map((await demoSqlJson('core', `select pt.tier_id, pt.name from event e join price_tier pt on pt.venue_id = e.venue_id where e.id = '${uuid(order.event_id)}'`)).map((r) => [r.tier_id, r.name]));
  const counts = new Map();
  for (const i of items) counts.set(i.tier, (counts.get(i.tier) ?? 0) + 1);
  if (![...counts.keys()].every((t) => names.has(t))) return [`좌석 ${items.length}매`];
  return [...counts].map(([t, n]) => `${names.get(t)} ${n}매`).sort();
}

/**
 * 어느 채널에도 싣지 않는 값(notify §4.8 '이름·전화번호·이메일 주소·계좌번호·예매번호 전체·좌석 번호', §12).
 * 값이 비어 검사가 조용히 빠지지 않게 원천 값이 모두 글자로 있는지 먼저 단언한다(시연 S1은 예매자 '데모 지민'·'010-0000-0000'을 넣는다).
 */
function forbiddenValues({ order, items, seats, jimin }) {
  for (const [what, v] of [
    ['예매번호', order.booking_no],
    ['예매자 이름', order.buyer_name],
    ['예매자 전화번호', order.buyer_phone],
    ['계정 이름(시드 nickname)', jimin.nickname],
    ['계정 주소(시드 email)', jimin.email],
  ]) {
    assert.ok(typeof v === 'string' && v.trim() !== '', `금지 값 원천 ${what}이(가) 비었다: ${JSON.stringify(v)}`);
  }
  assert.ok(items.length > 0 && seats.length === items.length, `주문 좌석 ${items.length}개 가운데 표시 이름을 찾은 것 ${seats.length}개`);
  return [
    ['예매번호 전체', order.booking_no],
    ['예매자 이름', order.buyer_name],
    ...phoneForms(order.buyer_phone).map((v) => ['예매자 전화번호', v]),
    ['계정 이름', jimin.nickname],
    ['계정 주소', jimin.email],
    ...seats.flatMap((s) => [
      ['좌석 ID', s.seatId],
      ['좌석 표시 이름', s.label],
    ]),
  ];
}

const assertNoPersonal = (where, text, forbidden) => {
  for (const [what, value] of forbidden) assert.ok(!String(text).includes(value), `${where}에 ${what}(${value === '' ? '빈 값' : '값'})이(가) 있다`);
};

// ─── 흐름(파일 안 시험이 함께 쓴다. 먼저 부른 시험이 한 번 돌리고 다음 시험은 그 결과를 쓴다) ───

let flow;
function bookingFlow() {
  flow ??= (async () => {
    fan = await demoFanSession('jimin');
    const jimin = readSeed().accounts.find((a) => a.key === 'jimin');
    assert.ok(jimin?.email, '시드에 지민 계정 주소가 없다');
    // 구독을 넣기 전 시각: 그 뒤에 만든 주문만 이번 실행의 주문이다(인테이크는 확정 사건을 받을 때 살아 있는 구독마다 작업을 만든다)
    const since = await databaseNow('purchase');
    subscription = newPushSubscription();
    await registerPushSubscription(fan.accessToken, subscription);
    const { order, ranS1 } = await s1ConfirmedOrder({ accountId: fan.accountId, since });
    const mailKey = mailKeyOf(order, fan.accountId);
    const diagnose = () => bookingDiagnostics(order.id);
    await waitFor(async () => (await stage.mailLines()).some((l) => l.messageKey === mailKey), { what: `지민 주소의 예매 확정 메일 파일 줄(${mailKey})`, timeoutMs: WAIT_MS, diagnose });
    await waitFor(async () => (await envelopesFor(subscription, 'BOOKING_CONFIRMED')).length > 0, { what: '시험 구독의 예매 확정 웹 푸시 봉투', timeoutMs: WAIT_MS, diagnose });
    // 남은 이메일·웹 푸시 작업이 없어질 때까지(그 뒤에 줄 수를 세면 '둘째 줄 없음'을 시간이 아니라 조건으로 본다)
    await waitFor(async () => (await pendingJobs(order.id)).length === 0, { what: '그 주문의 이메일·웹 푸시 작업이 모두 끝남', timeoutMs: WAIT_MS, diagnose });
    const items = await orderItems(order.id);
    const seats = await orderSeatLabels(order, items);
    return {
      jimin,
      order,
      ranS1,
      mailKey,
      items,
      seats,
      seatEntries: await expectedSeatEntries(order, items),
      forbidden: forbiddenValues({ order, items, seats, jimin }),
      seed: await seedProductionOf(order),
      mails: (await stage.mailLines()).filter((l) => l.messageKey === mailKey),
      envelopes: await envelopesFor(subscription, 'BOOKING_CONFIRMED'),
    };
  })();
  return flow;
}

// ─── 시험 ───────────────────────────────────────────────────────────────────

test('N-T25 ① kind: S1로 확정한 주문의 trade.orders는 Confluent Avro로 나가고 core 알림 소비자가 보류 없이 풀어 그 계정에 예매 확정 메일 한 줄과 구독마다 웹 푸시 하나를 5분 안에 보낸다', async () => {
  const { jimin, order, mailKey, mails, envelopes } = await bookingFlow();
  // purchase Outbox: 이 주문의 CONFIRMED 값 하나가 Confluent 꼴(0 + trade.orders OrderEvent 고정 번호)이고 릴레이가 보냈다
  const events = await orderOutboxEvents(order.id);
  const confirmed = events.filter((e) => e.event?.type === 'CONFIRMED');
  assert.equal(confirmed.length, 1, `이 주문의 trade.orders CONFIRMED 값: ${JSON.stringify(events.map((e) => ({ format: e.format, type: e.event?.type })))}`);
  assert.equal(confirmed[0].format, 'avro', 'CONFIRMED 값이 Confluent Avro가 아니다');
  assert.equal(confirmed[0].schemaId, LOCAL_SCHEMA_IDS[ORDER_SUBJECT]);
  assert.equal(confirmed[0].event.orderId, order.id);
  assert.equal(confirmed[0].event.accountId, fan.accountId);
  assert.ok(confirmed[0].sentAt, 'Outbox 릴레이가 CONFIRMED 값을 아직 보내지 않았다');
  // core 보류 표: 이 주문의 trade.orders 값도, 그 사건 키도 없다(두 소비자 그룹 모두 풀었다)
  assert.deepEqual(await heldOrderEvents(order.id), []);
  assert.deepEqual(await demoSqlJson('core', `select topic, event_key from held_event where event_key = '${uuid(confirmed[0].event.eventKey)}'`), []);
  // 메일 한 줄은 지민 주소로, 봉투는 시험 구독에 하나
  assert.equal(mails.length, 1, `예매 확정 메일 줄 수: ${mails.length}`);
  assert.equal(mails[0].to, jimin.email);
  assert.equal(envelopes.length, 1, `시험 구독의 예매 확정 봉투 수: ${envelopes.length}`);
  // 발송 기록: 이메일 하나, 웹 푸시는 구독마다 하나(시험 구독 것 포함). 중복 키 → 보냄이 5분 [가정] 이하
  const rows = await demoSqlJson(
    'core',
    `select d.dedup_key, d.channel, d.status, extract(epoch from (d.sent_at - x.created_at))::float8 as lag_seconds from notification_delivery d join notification_dedup x on x.dedup_key = d.dedup_key where d.kind = 'BOOKING_CONFIRMED' and d.target_id = '${uuid(order.id)}' and d.channel in ('EMAIL', 'WEB_PUSH')`,
  );
  const sent = rows.filter((r) => r.status === 'SENT');
  assert.deepEqual(sent.filter((r) => r.channel === 'EMAIL').map((r) => r.dedup_key), [mailKey], `발송 기록: ${JSON.stringify(rows)}`);
  const sentPush = sent.filter((r) => r.channel === 'WEB_PUSH');
  assert.deepEqual(sentPush.filter((r) => r.dedup_key === pushKeyOf(order, fan.accountId, subscription)).length, 1, `시험 구독의 웹 푸시 발송 기록: ${JSON.stringify(rows)}`);
  assert.equal(new Set(sentPush.map((r) => r.dedup_key)).size, sentPush.length, `구독 하나에 웹 푸시를 두 번 보냈다: ${JSON.stringify(sentPush)}`);
  for (const r of sent) assert.ok(Number(r.lag_seconds) <= 300, `${r.dedup_key}: 확정 사건을 받은 뒤 ${r.lag_seconds}초에 보냈다(5분 [가정] 초과)`);
});

test('N-T25 ② kind: 예매 확정 웹 푸시 봉투는 데모 VAPID 키로 서명되고 풀면 좌석 번호·예매번호 전체·이름·전화번호가 없으며(메일 제목·본문도) Chromium 푸시 워커가 그 제목으로 알림을 띄운다', async () => {
  const { seed, seatEntries, forbidden, envelopes, mails } = await bookingFlow();
  assert.equal(envelopes.length, 1);
  const { line, plaintext, payload } = envelopes[0];
  verifyVapid(line.headers.authorization, { publicKey: stage.vapid.publicKey, audience: FCM_ORIGIN, subject: stage.vapid.subject, nowMs: Date.parse(line.at) });
  assert.equal(line.headers['content-encoding'], 'aes128gcm');
  // notify §4.4 '본문': 평문은 {v, kind, title, body, url, tag} JSON이고 2,048바이트 [가정] 아래, tag는 Topic과 같은 소문자 16진 32자
  assert.deepEqual(Object.keys(payload).sort(), ['body', 'kind', 'tag', 'title', 'url', 'v']);
  assert.equal(payload.v, 1);
  assert.match(payload.tag, /^[0-9a-f]{32}$/);
  assert.ok(Buffer.byteLength(plaintext, 'utf8') < 2048, `푸시 평문 ${Buffer.byteLength(plaintext, 'utf8')}바이트`);
  // notify §4.8 웹 푸시 문안: 제목 "{공연명} 예매가 확정되었습니다", 본문 "{회차 일시} · {좌석 등급} {n}매 · 티켓을 확인하세요", 누르면 /my/tickets
  assert.equal(payload.kind, 'BOOKING_CONFIRMED');
  assert.equal(payload.title, `${seed.production.title} 예매가 확정되었습니다`);
  assert.match(payload.body, / · 티켓을 확인하세요$/);
  assert.ok(payload.body.includes(kstHourMinute(seed.startsAt)), `푸시 본문에 회차 일시(KST ${kstHourMinute(seed.startsAt)})가 없다: ${payload.body}`);
  for (const entry of seatEntries) assert.ok(payload.body.includes(entry), `푸시 본문에 좌석 등급·매수 '${entry}'가 없다: ${payload.body}`);
  assert.equal(payload.url, '/my/tickets');
  // 좌석 번호·예매번호 전체·이름·전화번호·이메일 주소는 어느 채널에도 싣지 않는다(notify §4.8·§12). tag는 무작위 해시라 빼고 본다
  assertNoPersonal('웹 푸시 평문', plaintext.replace(payload.tag, ''), forbidden);
  assert.equal(mails.length, 1);
  for (const part of ['subject', 'body', 'html']) assertNoPersonal(`메일 ${part}`, mails[0][part], forbidden);
  // 꼴 검사는 푸시의 사람이 읽는 칸만 본다. 좌석 표시 꼴은 시드 좌석 ID <구역>-<줄>-<번>(demo-seed.mjs expandSeatMap), 전화번호는 휴대폰 꼴
  const shownText = [payload.title, payload.body, payload.url].join('\n');
  assert.doesNotMatch(shownText, /[A-Z]\d+-\d+-\d+/, '웹 푸시 문안에 좌석 표시(구역-줄-번)가 있다');
  assert.doesNotMatch(shownText, /(?:\+82|\b01[016789])[-\s]?\d{3,4}[-\s]?\d{4}/, '웹 푸시 문안에 전화번호 꼴이 있다');
  // Chromium 웹 앱 푸시 워커(/push/sw.js)가 그 제목·본문의 알림 하나를 띄운다
  const shown = await deliverToChromium({ origin: readContract().origins.www, plaintext });
  const same = shown.filter((n) => n.title === payload.title);
  assert.equal(same.length, 1, `푸시 워커가 띄운 알림: ${JSON.stringify(shown)}`);
  assert.equal(same[0].body, payload.body);
});

test('N-T27 ③ kind: 예매 확정 작업 vars는 일곱 키이고 bookingNoLast4가 purchase 예매번호 끝 넷과 같다', async () => {
  const { order, items, seed, seatEntries } = await bookingFlow();
  // 예매번호: 한국 시각 날짜 8자리 + 5자리 일련번호(00000 아님), 날짜는 주문을 만든 날(notify §4.9.1)
  assert.match(order.booking_no, /^[0-9]{13}$/);
  assert.notEqual(order.booking_no.slice(8), '00000');
  assert.equal(order.booking_no.slice(0, 8), kstDay(order.created_at));
  // 보낸 작업 행은 지워지므로, 같은 트랜잭션에 작업의 vars를 그대로 적는 알림함 행(notify §4.11, 논리 알림 하나에 한 행)으로 본다.
  // 아직 남은 같은 주문의 작업(알림톡 등)이 있으면 그 vars도 같아야 한다
  const inbox = await demoSqlJson('core', `select vars, template_version from notification_inbox where account_id = '${uuid(fan.accountId)}' and kind = 'BOOKING_CONFIRMED' and target_ref = '${uuid(order.id)}'`);
  assert.equal(inbox.length, 1, `예매 확정 알림함 행 수: ${inbox.length}`);
  const { vars } = inbox[0];
  assert.deepEqual(Object.keys(vars).sort(), [...BOOKING_VARS].sort());
  assert.equal(vars.bookingNoLast4, order.booking_no.slice(-4));
  assert.equal(vars.orderId, order.id);
  assert.equal(vars.amount, order.amount);
  assert.equal(vars.productionName, seed.production.title);
  assert.equal(vars.venueName, seed.production.placeName);
  assert.equal(Date.parse(vars.eventStartsAt), Date.parse(seed.startsAt), `회차 일시 ${vars.eventStartsAt} ≠ core ${seed.startsAt}`);
  // seatSummary는 catalog 등급 이름과 매수(notify §4.9.1, 예 'R석 2매'). 등급 이름이 없으면 '좌석 {n}매'. 좌석 번호는 없다
  assert.deepEqual(String(vars.seatSummary).split(', ').sort(), seatEntries, `seatSummary: ${vars.seatSummary}`);
  assert.equal(seatEntries.reduce((n, e) => n + Number(/(\d+)매$/.exec(e)?.[1] ?? 0), 0), items.length, `기대 좌석 요약 ${JSON.stringify(seatEntries)}의 매수 합이 주문 좌석 수와 다르다`);
  const jobs = await demoSqlJson('core', `select channel, vars from notification_job where kind = 'BOOKING_CONFIRMED' and target_id = '${uuid(order.id)}'`);
  for (const j of jobs) assert.deepEqual(j.vars, vars, `${j.channel} 작업 vars가 알림함 vars와 다르다`);
});

test('N-T28 ① kind: 파일 대역 예매 확정 메일의 html·text에 판매자 7항목과 세 고지가 있고 외부 이미지·스크립트가 없으며 발송 기록 template_version이 v1이다', async () => {
  const { order, mailKey, mails, seed } = await bookingFlow();
  assert.equal(mails.length, 1);
  const mail = mails[0];
  // notify §4.8 이메일 제목
  assert.equal(mail.subject, `[피켓] ${seed.production.title} 예매가 확정되었습니다`);
  assert.equal(typeof mail.html, 'string', '메일에 HTML 본문이 없다(text+html, notify §4.9.2)');
  const squash = (s) => String(s).replace(/\s+/g, ' ');
  const entities = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const text = squash(mail.body);
  const htmlText = squash(entities(mail.html.replace(/<[^>]*>/g, ' ')));
  // notify §4.8 '이메일 본문(안)' 첫 줄들: 공연명·회차 일시(KST)·장소, 결제 금액 ₩·예매번호 끝 4자리(금액의 자릿수 쉼표는 정본이 정하지 않아 둘 다 받는다)
  const amount = new RegExp(`₩\\s?${Number(order.amount).toLocaleString('en-US').replace(/,/g, ',?')}(?![0-9])`);
  for (const [what, ok] of [
    ['공연명', text.includes(seed.production.title)],
    ['장소', text.includes(seed.production.placeName)],
    [`회차 일시(KST ${kstHourMinute(seed.startsAt)})`, text.includes(kstHourMinute(seed.startsAt))],
    [`결제 금액 ₩${order.amount}`, amount.test(text)],
    [`예매번호 끝 4자리 ${order.booking_no.slice(-4)}`, text.includes('예매번호 끝 4자리') && text.includes(order.booking_no.slice(-4))],
  ]) {
    assert.ok(ok, `text 본문에 ${what}이(가) 없다`);
  }
  // 판매자 정보 7항목(상호·대표자·주소·전화·전자우편·사업자등록번호·통신판매업 신고번호)과 세 고지(notify §4.8 '문안', §4.9.2 '법정 고지 블록')
  const p = seed.promoter;
  const required = [
    ['상호', p.legalName],
    ['대표자', p.representative],
    ['주소', p.address],
    ['전화', p.phone],
    ['전자우편', p.email],
    ['사업자등록번호', p.businessRegNo],
    ['통신판매업 신고번호', p.mailOrderReportNo],
    ['중개자 고지', intermediaryNotice(p.legalName)],
    ['미성년자 계약 취소 고지', MINOR_NOTICE],
    ['취소·환불 안내', CANCEL_REFUND_NOTICE],
  ];
  for (const [what, value] of required) {
    assert.ok(typeof value === 'string' && value !== '', `시드 판매자 ${p.key}에 ${what} 값이 없다`);
    assert.ok(text.includes(squash(value)), `text 본문에 ${what}이(가) 없다`);
    assert.ok(htmlText.includes(squash(value)), `HTML 본문에 ${what}이(가) 없다`);
  }
  // 외부 이미지·추적 픽셀·JavaScript·폼·외부 스타일 없음(notify §4.9.2 HTML 규칙)
  for (const [what, re] of [
    ['이미지', /<img\b/i],
    ['스크립트', /<script\b/i],
    ['이벤트 속성', /\son[a-z]+\s*=/i],
    ['폼', /<form\b/i],
    ['iframe', /<iframe\b/i],
    ['외부 자원(src)', /\ssrc\s*=/i],
    ['CSS url()', /url\s*\(/i],
    ['외부 스타일(link)', /<link\b/i],
  ]) {
    assert.doesNotMatch(mail.html, re, `HTML 본문에 ${what}이(가) 있다`);
  }
  // 예매 확인서 링크(/my/orders/{orderId})는 공개 출처의 절대 주소이고 text와 HTML에 같은 주소로 있다. 링크에 추적 쿼리가 없다
  const orderLink = new RegExp(`https?://[^\\s"<>]+/my/orders/${order.id}(?![\\w-])`);
  const inText = text.match(orderLink)?.[0];
  assert.ok(inText, 'text 본문에 예매 확인서 링크가 없다');
  const hrefs = [...mail.html.matchAll(/href="([^"]*)"/g)].map((m) => entities(m[1]));
  assert.ok(hrefs.includes(inText), `HTML 링크 ${JSON.stringify(hrefs)}에 text의 예매 확인서 링크 ${inText}가 없다`);
  for (const h of hrefs) assert.match(h, /^https?:\/\/[^?#\s]+$/, `HTML 링크가 절대 주소가 아니거나 쿼리가 있다: ${h}`);
  // 발송 기록의 그린 판(notify §4.9.2, 계획 B-09)
  const delivered = await demoSqlJson('core', `select status, template_version from notification_delivery where dedup_key = '${mailKey.replace(/'/g, "''")}'`);
  assert.deepEqual(delivered, [{ status: 'SENT', template_version: 'v1' }]);
});
