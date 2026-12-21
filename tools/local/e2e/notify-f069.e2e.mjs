// F-06-9 RECLASS 남은 몫 갈래 B kind 알림톡 → 문자 대체(T2, 계획 docs/review/plans/F-06-9.md '2026-12-04 RECLASS 남은 몫' B-1~B-5,
// 무대 설계 F-06-1.md §12.4, ADR-0421 결정 6). 실제 데모 무대(lane4-demo)를 쓰므로 Docker 잠금 안의 무대 창에서만 돌린다(F-06-1 계획 §12.10).
// 무대가 없으면 before가 준비 단계에서 까닭을 적고 멈춘다(건너뛰지 않는다).
// 준비: 무대 다시 세우기(F-06-1 계획 §12.4). 무대 창의 차례는 F-06-1 → F-06-8 → F-06-9 B이고 F-06-8과 같은 S1 확정 주문을 쓴다(S1은 무대마다 한 번).
// 실행: PEAKET_NOTIFY_STAGE_KEEP=1 node --test --test-concurrency=1 --test-timeout=1800000 tools/local/e2e/notify-f069.e2e.mjs
//       (세 파일을 이어 돌린 뒤) node tools/local/e2e/notify-stage.mjs restore
// 흐름: 덧씌우기 문자 모드 'solapi-sim'이 core-svc의 실제 Solapi 전송기·결과 웹훅을 무대 안 Solapi 흉내(tools/local/e2e/solapi-sim.mjs, fallback-sms 모드)로 돌린다.
//       S1 확정 주문 → core 알림 소비자 → 알림톡 작업 → 흉내가 ATA로 접수(동기 응답) → 흉내가 서명한 SINGLE-REPORT(문자 대체)를 core 웹훅으로 → 원장·지표.
// - N-T26 ②: 알림톡 요청 하나(disableSms=false, 허용 목록 번호)가 같은 요청에서 문자로 대체되고 둘째 요청·문자 작업은 없으며 이메일·웹 푸시는 그대로 간다
// - N-T29 ⑥: 대체 보고가 core에 닿으면 배송 기록이 channel=SMS·requested_channel=ALIMTALK·DELIVERED가 되고 notify_sms_fallback_total이 그 보고만큼 오른다
// - N-T29 ③: 같은 보고를 다시 보내면 200이고 제공자 사건·배송 기록·지표가 늘지 않으며 사건 기록에 전화번호가 없다
// [가정] 계획 열린 질문 Q5: '카카오 미가입이면 접수 응답은 ATA이고 대체 확정은 결과 보고의 type(SMS·LMS)·4000으로 알린다'는 실제 Solapi로 확인하지 않은 모양이다.
//   흉내와 core 웹훅 코드(solapiActualChannelOf)가 같은 가정에서 나왔으므로 둘이 맞아도 실제 계정 모양의 증거가 아니다. 실제 모양은 T4에서 확인하고 흉내를 고친다.
// 판정 값은 정본(notify §4.4·§4.8·§4.9.3·§4.10.2·N-T26·N-T29)과 덧씌우기 값(notify-stage.mjs SOLAPI_SIM, 계획 B-1)에서 가져온다. 제품 코드의 상수를 가져오지 않는다.
// 기다림은 조건을 다시 묻는 것뿐이고 한도는 5분 [가정](notify §4.8 '발송 밀림 허용')이다. 한도를 넘으면 작업·기록·보류 표·흉내 기록·무대 진단을 실패 글에 싣는다.
// 흉내 기록은 kubectl exec로 흉내 파드 안에서 읽는다(포트 전달 없음, tools/local/README.md '이 PC로 잇는 법').
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOLAPI_SIM,
  applyNotifyStage,
  assertNotifyStageReady,
  demoSqlJson,
  deploymentLogs,
  fanRequest,
  hasNotifyStage,
  keepNotifyStage,
  kubectl,
  managementMetrics,
  newPushSubscription,
  registerPushSubscription,
  stageDiagnostics,
  waitFor,
} from './notify-stage.mjs';
import { confirmedDemoOrder, demoFanSession, heldOrderEvents, orderItems, orderSeatLabels, s1ConfirmedOrder } from './notify-booking-order.mjs';

/** 사건이 알림톡·보고로 나오기까지 기다리는 한도(notify §4.8 '발송 밀림 허용은 확정 뒤 5분 [가정]') */
const WAIT_MS = 5 * 60 * 1000;
/** 국내 SMS 한도(이 바이트를 넘으면 LMS, notify §4.8 '90바이트 SMS를 목표로 하고 넘으면 LMS'). 한글 등은 2바이트로 센다 */
const SMS_MAX_BYTES = 90;

let stage;
let fan;
let subscription;

before(
  async () => {
    // 무대 접속 정보·kubeconfig가 없으면 여기서 그 목록으로 멈춘다(무대 없는 실패 확인의 정상 멈춤)
    assertNotifyStageReady();
    stage = await applyNotifyStage({ sms: 'solapi-sim' });
    // 흉내 파드는 켤 때마다 새 Secret 값으로 다시 뜬다. 떠 있을 때까지 기다린다(조건 기다림, 한도 3분)
    await kubectl(['-n', SOLAPI_SIM.namespace, 'rollout', 'status', `deploy/${SOLAPI_SIM.name}`, '--timeout=180s'], { timeout: 200_000 });
  },
  { timeout: 15 * 60 * 1000 },
);

after(async () => {
  // 이 파일이 S1을 돌리며 시드 계정(지민)에 넣은 시험 구독만 지운다(S1~S9 시연이 같은 계정을 쓴다). 없거나 이미 지워져도 204다
  if (fan && subscription) {
    const r = await fanRequest({ accessToken: fan.accessToken, method: 'DELETE', path: `/v1/push-subscriptions/${encodeURIComponent(subscription.endpointHash)}` }).catch((e) => ({ status: `오류 ${e.message}` }));
    if (r.status !== 204) console.error(`시험 구독 지우기 → ${r.status}(지민 계정에 시험 구독이 남았다)`);
  }
  if (stage && !keepNotifyStage()) await stage.restore();
});

// ─── 무대 읽기 ──────────────────────────────────────────────────────────────

const uuid = (id) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) throw new Error(`UUID가 아니다: ${JSON.stringify(id)}`);
  return String(id);
};
const sqlText = (s) => String(s).replace(/'/g, "''");

/** E.164·하이픈 표기를 Solapi 국내 표기(숫자만, 0으로 시작)로 바꾼다. 시험 쪽 변환이다(제품 함수를 쓰지 않는다) */
function domesticOf(raw) {
  const compact = String(raw ?? '').replace(/[\s()-]/g, '');
  const digits = compact.startsWith('+82') ? `0${compact.slice(3)}` : compact;
  return /^0\d{8,10}$/.test(digits) ? digits : null;
}
/** 문자 본문 바이트(ASCII 1, 그 밖 2) */
const textBytes = (text) => [...String(text)].reduce((n, ch) => n + (ch.codePointAt(0) <= 0x7f ? 1 : 2), 0);

/** Solapi 흉내의 시험용 경로를 흉내 파드 안 node fetch로 부른다. { status, body(JSON) } */
async function simCall(method, path) {
  if (!/^\/__sim\/[A-Za-z0-9/_-]+$/.test(path) || !['GET', 'POST'].includes(method)) throw new Error(`흉내 경로가 아니다: ${method} ${path}`);
  const script = `fetch('http://127.0.0.1:${SOLAPI_SIM.port}${path}',{method:'${method}'}).then(async(r)=>process.stdout.write(JSON.stringify({status:r.status,body:await r.text()})))`;
  const out = await kubectl(['-n', SOLAPI_SIM.namespace, 'exec', `deploy/${SOLAPI_SIM.name}`, '-c', SOLAPI_SIM.container, '--', 'node', '-e', script]);
  const r = JSON.parse(out);
  return { status: r.status, body: r.body ? JSON.parse(r.body) : null };
}

/** 흉내 기록: 받은 요청·거절·보낸 보고 */
async function simState() {
  const m = await simCall('GET', '/__sim/messages');
  const r = await simCall('GET', '/__sim/reports');
  assert.equal(m.status, 200, `흉내 /__sim/messages → ${m.status}`);
  assert.equal(r.status, 200, `흉내 /__sim/reports → ${r.status}`);
  return { mode: m.body.mode, messages: m.body.messages, rejected: m.body.rejected, reports: r.body.reports };
}

/** 흉내 Deployment가 만들어진 시각(무대 시계). 이 뒤에 확정된 주문만 흉내로 알림톡이 갔다 */
async function simCreatedAt() {
  const d = JSON.parse(await kubectl(['-n', SOLAPI_SIM.namespace, 'get', 'deployment', SOLAPI_SIM.name, '-o', 'json']));
  return String(d.metadata.creationTimestamp);
}

/** 덧씌운 명세로 떠 있는 core-svc 파드(하나)의 시작 시각. 지표는 이 파드가 뜬 뒤부터 센다 */
async function stagePodStartMs() {
  const deploy = JSON.parse(await kubectl(['-n', 'core', 'get', 'deployment', 'core-svc', '-o', 'json']));
  const selector = Object.entries(deploy.spec.selector.matchLabels).map(([k, v]) => `${k}=${v}`).join(',');
  const pods = JSON.parse(await kubectl(['-n', 'core', 'get', 'pods', '-l', selector, '-o', 'json'])).items.filter(
    (p) => !p.metadata.deletionTimestamp && p.status?.phase === 'Running' && hasNotifyStage({ spec: p.spec }),
  );
  assert.equal(pods.length, 1, `덧씌운 core-svc 파드 수: ${pods.length}(데모 무대는 복제 1)`);
  return Date.parse(pods[0].status.startTime);
}

/** core 관리 포트 /metrics의 notify_sms_fallback_total 합(등록돼 있지 않으면 실패: 0을 통과로 세지 않는다) */
async function smsFallbackTotal() {
  const text = await managementMetrics({ namespace: 'core', deployment: 'core-svc', container: 'app', port: 9464 });
  assert.match(text, /^# TYPE notify_sms_fallback(?:_total)? counter$/m, 'core 지표에 notify_sms_fallback_total이 없다');
  return [...text.matchAll(/^notify_sms_fallback_total(?:\{[^}]*\})? ([0-9.e+-]+)$/gm)].reduce((n, m) => n + Number(m[1]), 0);
}

const deliveryRows = (dedupKey) =>
  demoSqlJson(
    'core',
    `select dedup_key, channel, requested_channel, status, provider_message_id, provider_status, provider_result_code, provider_event_id, provider_updated_at, template_version from notification_delivery where dedup_key = '${sqlText(dedupKey)}' order by sent_at`,
  );
const providerEventsOf = (messageId) =>
  demoSqlJson('core', `select provider, provider_event_id, provider_message_id, event_type, result_code, occurred_at, received_at, applied_at from notification_provider_event where provider_message_id = '${sqlText(messageId)}' order by received_at`);

/** 기다림이 한도를 넘었을 때의 실패 글: 그 주문의 작업·기록, 보류 표, 흉내 기록(번호 없이), 무대 상태 */
async function fallbackDiagnostics(orderId) {
  const lines = [];
  const safe = async (what, f) => {
    try {
      lines.push(`${what}: ${JSON.stringify(await f())}`);
    } catch (e) {
      lines.push(`${what}: 읽지 못함(${e.message})`);
    }
  };
  await safe('core notification_job(이 주문)', () => demoSqlJson('core', `select dedup_key, channel, status, attempts, next_attempt_at from notification_job where target_id = '${uuid(orderId)}'`));
  await safe('core notification_delivery(이 주문)', () => demoSqlJson('core', `select dedup_key, channel, requested_channel, status, provider_message_id, provider_status from notification_delivery where target_id = '${uuid(orderId)}'`));
  await safe('core held_event(trade.orders, 이 주문)', () => heldOrderEvents(orderId));
  await safe('Solapi 흉내 기록', async () => {
    const s = await simState();
    return {
      mode: s.mode,
      messages: s.messages.map((m) => ({ messageId: m.messageId, receivedAt: m.receivedAt, type: m.type, alimtalk: Boolean(m.kakaoOptions), disableSms: m.kakaoOptions?.disableSms })),
      rejected: s.rejected,
      reports: s.reports.map((r) => ({ messageId: r.messageId, attempt: r.attempt, type: r.type, statusCode: r.statusCode, coreStatus: r.coreStatus, error: r.error })),
    };
  });
  lines.push(await stageDiagnostics().catch((e) => `무대 진단 실패: ${e.message}`));
  return lines.join('\n');
}

// ─── 흐름(파일 안 시험이 함께 쓴다. 먼저 부른 시험이 한 번 돌리고 다음 시험은 그 결과를 쓴다) ───

let flow;
function fallbackFlow() {
  flow ??= (async () => {
    fan = await demoFanSession('jimin');
    // 흉내가 뜬 뒤 확정된 지민 주문만 이번 창의 주문이다. 있으면(F-06-8이 같은 창에서 S1을 돌렸다) 그대로 쓰고,
    // 없으면 시험 구독 하나를 넣고(웹 푸시가 그대로 가는지 보려고) S1을 한 번 돌린다
    const since = await simCreatedAt();
    if (!(await confirmedDemoOrder({ accountId: fan.accountId, since }))) {
      subscription = newPushSubscription();
      await registerPushSubscription(fan.accessToken, subscription);
    }
    const { order, ranS1 } = await s1ConfirmedOrder({ accountId: fan.accountId, since });
    const talkKey = `BOOKING_CONFIRMED:${uuid(order.id)}:CONFIRMED:${uuid(fan.accountId)}:ALIMTALK`;
    const mailKey = `BOOKING_CONFIRMED:${uuid(order.id)}:CONFIRMED:${uuid(fan.accountId)}:EMAIL`;
    const diagnose = () => fallbackDiagnostics(order.id);
    // 알림톡 배송 기록이 생기고 결과 보고가 붙거나(provider_status) 보내기가 끝내 실패할 때까지
    const delivery = await waitFor(async () => (await deliveryRows(talkKey)).find((r) => r.provider_status !== null || r.status !== 'SENT'), {
      what: `예매 확정 알림톡 배송 기록과 Solapi 결과 보고(${talkKey})`,
      timeoutMs: WAIT_MS,
      diagnose,
    });
    // 그 주문의 알림 작업(이메일·웹 푸시·알림톡)이 모두 끝날 때까지(남은 줄 수를 시간이 아니라 조건으로 센다)
    await waitFor(async () => (await demoSqlJson('core', `select dedup_key from notification_job where kind = 'BOOKING_CONFIRMED' and target_id = '${uuid(order.id)}'`)).length === 0, {
      what: '그 주문의 예매 확정 알림 작업이 모두 끝남',
      timeoutMs: WAIT_MS,
      diagnose,
    });
    return { order, ranS1, talkKey, mailKey, delivery, phone: domesticOf(order.buyer_phone), sim: await simState() };
  })();
  return flow;
}

// ─── 시험 ───────────────────────────────────────────────────────────────────

test('N-T26 ② kind: Solapi 흉내가 카카오 미가입으로 답하면 알림톡 요청 하나(disableSms=false, 허용 목록 번호)가 같은 요청에서 문자로 대체되고 둘째 요청은 없으며 이메일·웹 푸시는 그대로 간다', async () => {
  const { order, phone, talkKey, mailKey, delivery, sim } = await fallbackFlow();
  // S1 예매자 번호(국내 표기)가 덧씌우기 허용 목록 번호다(운영 밖 실제 제공자는 허용 목록 필수, 계획 B-1)
  assert.equal(phone, SOLAPI_SIM.allowlist, `S1 주문 예매자 번호(국내 표기 ${phone})가 덧씌우기 허용 목록과 다르다`);
  assert.equal(delivery.status, 'SENT', `알림톡 배송이 보내지지 않았다: ${JSON.stringify(delivery)}`);

  // 흉내가 받은 요청: 주문 뒤 그 번호로 온 것은 하나뿐이고(문자 둘째 요청 없음) 그 messageId가 배송 기록의 대행사 메시지 ID다
  const sinceMs = Date.parse(order.created_at);
  const toPhone = sim.messages.filter((m) => m.to === phone && Date.parse(m.receivedAt) >= sinceMs);
  assert.equal(toPhone.length, 1, `흉내가 받은 요청 수: ${toPhone.length} ${JSON.stringify(toPhone.map((m) => ({ messageId: m.messageId, type: m.type, alimtalk: Boolean(m.kakaoOptions) })))}`);
  const msg = toPhone[0];
  assert.equal(msg.messageId, delivery.provider_message_id);
  // 알림톡 요청: 접수 ATA, 대체 허용(disableSms=false), 흉내 템플릿, 등록 발신번호, 국내 번호, 템플릿 변수는 공연명·회차일시 둘(notify §4.10.2)
  assert.equal(msg.type, 'ATA');
  assert.ok(msg.kakaoOptions, '알림톡 요청에 kakaoOptions가 없다');
  assert.equal(msg.kakaoOptions.disableSms, false);
  assert.equal(msg.kakaoOptions.templateId, SOLAPI_SIM.templateId);
  assert.match(String(msg.kakaoOptions.pfId), /^\S+$/);
  assert.deepEqual(Object.keys(msg.kakaoOptions.variables ?? {}).sort(), ['공연명', '회차일시'].sort());
  assert.equal(msg.from, SOLAPI_SIM.senderNumber);
  assert.equal(msg.country, '82');
  // 문자 대체 본문(text)에 좌석·금액·예매번호·링크·번호가 없다(notify §4.8·§4.10.2, N-T26)
  const items = await orderItems(order.id);
  const forbidden = [
    ['예매번호', order.booking_no],
    ['금액', String(order.amount)],
    ['금액(쉼표)', Number(order.amount).toLocaleString('ko-KR')],
    ...items.map((i) => ['좌석 ID', i.seat_id]),
    ...(await orderSeatLabels(order, items)).map((seat) => ['좌석 표시', seat.label]),
    ['예매자 번호', phone],
    ['링크', 'http'],
    ['링크', '/my/'],
  ].filter(([, v]) => typeof v === 'string' && v !== '');
  for (const [what, v] of forbidden) assert.ok(!msg.text.includes(v), `문자 대체 본문에 ${what}이(가) 있다`);

  // 흉내가 보낸 결과 보고: 그 메시지가 같은 요청에서 문자(본문 바이트로 SMS·LMS)로 대체돼 4000
  const reports = sim.reports.filter((r) => r.messageId === msg.messageId && r.attempt === 'first');
  assert.equal(reports.length, 1, `그 메시지의 첫 보고 수: ${reports.length}`);
  assert.equal(reports[0].type, textBytes(msg.text) <= SMS_MAX_BYTES ? 'SMS' : 'LMS');
  assert.equal(reports[0].statusCode, '4000');
  // 같은 요청 대체: 그 주문의 알림톡·문자 배송은 알림톡 중복 키 하나뿐이다(문자 작업을 따로 만들지 않았다)
  const textDeliveries = await demoSqlJson(
    'core',
    `select dedup_key from notification_delivery where kind = 'BOOKING_CONFIRMED' and target_id = '${uuid(order.id)}' and (channel in ('SMS', 'ALIMTALK') or requested_channel in ('SMS', 'ALIMTALK'))`,
  );
  assert.deepEqual(textDeliveries.map((r) => r.dedup_key), [talkKey]);

  // 이메일 한 줄과 웹 푸시는 그대로 간다
  assert.equal((await stage.mailLines()).filter((l) => l.messageKey === mailKey).length, 1, '예매 확정 메일 파일 줄이 하나가 아니다');
  const others = await demoSqlJson('core', `select dedup_key, channel, status from notification_delivery where kind = 'BOOKING_CONFIRMED' and target_id = '${uuid(order.id)}' and channel in ('EMAIL', 'WEB_PUSH')`);
  assert.deepEqual(others.filter((r) => r.channel === 'EMAIL').map((r) => [r.dedup_key, r.status]), [[mailKey, 'SENT']]);
  const pushes = others.filter((r) => r.channel === 'WEB_PUSH');
  assert.ok(pushes.length >= 1, `웹 푸시 배송이 없다(확정 때 지민 구독이 있어야 한다): ${JSON.stringify(others)}`);
  const pushLines = await stage.pushLines();
  for (const p of pushes) {
    assert.equal(p.status, 'SENT', `웹 푸시 배송: ${JSON.stringify(p)}`);
    const hash = p.dedup_key.split(':WEB_PUSH:')[1];
    assert.ok(pushLines.some((l) => l.endpointHash === hash), `웹 푸시 봉투가 파일 대역에 없다: ${p.dedup_key}`);
  }

  // 번호 원문이 작업·발송 기록·core 로그에 없다(N-T26)
  const phoneForms = [...new Set([phone, `+82${phone.slice(1)}`, String(order.buyer_phone)])];
  const rows = JSON.stringify(await demoSqlJson('core', `select * from notification_delivery where target_id = '${uuid(order.id)}'`)) + JSON.stringify(await demoSqlJson('core', `select * from notification_job where target_id = '${uuid(order.id)}'`));
  const logs = await deploymentLogs({ namespace: 'core', deployment: 'core-svc', container: 'app', sinceMs });
  for (const v of phoneForms) {
    assert.ok(!rows.includes(v), '알림 작업·발송 기록에 예매자 번호 원문이 있다');
    assert.ok(!logs.includes(v), 'core-svc 로그에 예매자 번호 원문이 있다');
  }
});

test('N-T29 ⑥ kind: 흉내가 서명한 SINGLE-REPORT(문자 대체)가 core에 닿으면 배송 기록이 channel=SMS·requested_channel=ALIMTALK·DELIVERED가 되고 notify_sms_fallback_total이 하나 오른다', async () => {
  const { talkKey, delivery } = await fallbackFlow();
  const sim = await simState();
  const messageId = delivery.provider_message_id;
  const first = sim.reports.find((r) => r.messageId === messageId && r.attempt === 'first');
  assert.ok(first, `흉내가 ${messageId}의 결과 보고를 보내지 않았다`);
  assert.equal(first.coreStatus, 200, `core 웹훅 응답: ${first.coreStatus} ${first.coreBody ?? ''} ${first.error ?? ''}`);
  // 배송 기록: 실제 채널 SMS, 요청 채널과 중복 키 채널 자리는 ALIMTALK, 결과 DELIVERED(notify §4.9.3)
  assert.deepEqual(
    (({ dedup_key, channel, requested_channel, status, provider_status, provider_result_code }) => ({ dedup_key, channel, requested_channel, status, provider_status, provider_result_code }))(delivery),
    { dedup_key: talkKey, channel: 'SMS', requested_channel: 'ALIMTALK', status: 'SENT', provider_status: 'DELIVERED', provider_result_code: '4000' },
  );
  // 제공자 사건 표: 그 메시지의 SINGLE-REPORT 하나가 원장에 붙었다
  const events = await providerEventsOf(messageId);
  assert.equal(events.length, 1, `제공자 사건 수: ${JSON.stringify(events)}`);
  assert.deepEqual([events[0].provider, events[0].event_type, events[0].result_code], ['solapi', 'SINGLE-REPORT', '4000']);
  assert.ok(events[0].applied_at, '제공자 사건이 원장에 반영되지 않았다(applied_at 없음)');
  assert.equal(delivery.provider_event_id, events[0].provider_event_id);
  // 지표: 이 core 파드가 뜬 뒤 받은 알림톡 대체 보고(흉내 기록, 메시지마다 첫 보고 한 번)만큼 올랐다.
  // 흉내의 동기 응답은 늘 ATA라 워커가 세는 대체는 없다. S1 주문 하나면 1이다
  const podStart = await stagePodStartMs();
  const alimtalkIds = new Set(sim.messages.filter((m) => m.kakaoOptions).map((m) => m.messageId));
  const expected = new Set(
    sim.reports
      .filter((r) => r.attempt === 'first' && alimtalkIds.has(r.messageId) && /^(SMS|LMS)$/.test(r.type) && r.statusCode === '4000' && r.coreStatus === 200 && Date.parse(r.sentAt) >= podStart)
      .map((r) => r.messageId),
  );
  assert.ok(expected.has(messageId), '이 주문의 대체 보고가 지금 core 파드가 뜬 뒤에 받은 보고가 아니다');
  assert.equal(await smsFallbackTotal(), expected.size, `notify_sms_fallback_total ≠ 이 파드가 받은 알림톡 대체 보고 수(${expected.size})`);
});

test('N-T29 ③ kind: 같은 보고를 다시 보내면 200이고 제공자 사건·배송 기록이 늘지 않으며 사건 기록에 전화번호가 없다', async () => {
  const { talkKey, delivery, phone } = await fallbackFlow();
  assert.ok(phone, 'S1 주문에 국내 예매자 번호가 없다');
  const messageId = delivery.provider_message_id;
  const before = { events: await providerEventsOf(messageId), rows: await deliveryRows(talkKey), metric: await smsFallbackTotal() };
  assert.equal(before.events.length, 1, `다시 보내기 전 제공자 사건 수: ${before.events.length}`);
  // 흉내가 같은 보고 원문을 새 시각으로 다시 서명해 보낸다
  const r = await simCall('POST', `/__sim/reports/${messageId}/resend`);
  assert.equal(r.status, 200, `흉내 다시 보내기 → ${r.status} ${JSON.stringify(r.body)}`);
  assert.equal(r.body.coreStatus, 200, `core 웹훅 응답: ${JSON.stringify(r.body)}`);
  // 사건 표·배송 기록·지표가 그대로다
  assert.deepEqual(await providerEventsOf(messageId), before.events);
  assert.deepEqual(await deliveryRows(talkKey), before.rows);
  assert.equal(await smsFallbackTotal(), before.metric);
  // 흉내 보고에는 받는 번호(to)가 실려 있었고, 사건 표 행에는 번호가 없다(notify §4.9.3)
  const sent = (await simState()).reports.filter((x) => x.messageId === messageId);
  assert.deepEqual(sent.map((x) => [x.attempt, x.coreStatus]), [
    ['first', 200],
    ['resend', 200],
  ]);
  assert.equal(sent[0].to, phone, '흉내 보고에 받는 번호(to)가 실리지 않았다(이 시험이 보려는 것이 사라진다)');
  const raw = JSON.stringify(await demoSqlJson('core', `select * from notification_provider_event where provider_message_id = '${sqlText(messageId)}'`));
  for (const v of [phone, `82${phone.slice(1)}`]) assert.ok(!raw.includes(v), '제공자 사건 표에 받는 번호가 있다');
});
