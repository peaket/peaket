// Solapi 흉내 서버(tools/local/e2e/solapi-sim.mjs)와 알림 덧씌우기 'solapi-sim' 모드의 무대 없는 자기 확인(F-06-9 계획 '2026-12-04 RECLASS 남은 몫' 갈래 B-4).
// - N-T26 ②: 흉내는 HMAC 인증이 맞는 send-many/detail만 받고, fallback-sms 모드에서 알림톡을 ATA로 접수한 뒤 문자(SMS·LMS) 대체 보고를 만든다
// - N-T29 ②: 흉내가 붙인 X-Solapi-Signature는 정본 규칙(notify §4.9.3: 키 = SHA1(비밀)의 소문자 hex, HMAC-SHA256은 `<t>.<원문 본문>`, t는 5분 안)으로 맞고
//   본문을 한 바이트 바꾸면 맞지 않는다. 서명 확인은 흉내의 서명 함수를 쓰지 않고 이 파일이 정본 글대로 따로 계산한다(계획 B-4 '짝 맞추기')
// - N-T26 ② 덧씌우기: 'solapi-sim' 모드는 core-svc에 Solapi 값을 덮고 무작위 키·비밀은 Secret 참조로만 넣으며, 흉내를 데모 core 이미지(새 이미지 받기 없음)로 띄운다
// - CIFIXQL ③(CIFIX-ql-2026-12-08 계획 3절 A-2·3): 무대·흉내는 SHA-1을 계산하지 않는다. 무대는 웹훅 키를 처음부터 소문자 hex 40자로 만들어 Secret 키 하나
//   (PEAKET_NOTIFY_SMS_WEBHOOK_SECRET)에만 두고 core와 흉내가 그 같은 키를 읽는다. 흉내는 그 hex를 그대로 HMAC 키로 쓴다. 실제 Solapi와 같은지는
//   이 파일이 정본 규칙(원래 비밀 → SHA-1 hex → HMAC)으로 따로 계산해 본다(시험 파일은 CodeQL 범위 밖)
// 요청 인증 머리(HMAC-SHA256 apiKey·date·salt·signature, signature = HMAC-SHA256(API 비밀, date + salt) hex)는 Solapi 안내대로 이 파일이 만든다.
// 실행(저장소 뿌리): node --test tools/local/solapi-sim.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_IMAGES } from './demo-objects.mjs';
import { createSolapiSim, solapiSimOptionsFromEnv, startSolapiSim } from './e2e/solapi-sim.mjs';
import { NOTIFY_STAGE, SMS_STAGE_MODES, SOLAPI_SIM, newVapidKeys, notifyStageEnv, notifyStageSecret, solapiSimObjects, withNotifyStage } from './e2e/notify-stage.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
/** 흉내의 시계(주입). 요청 date·보고 t·처리 시각이 모두 이 값에서 나온다 */
const NOW = Date.parse('2026-12-04T01:00:00.000Z');
const API_KEY = 'NCSTESTKEY0001';
const API_SECRET = 'test-api-secret-0123456789abcdef';
/** Solapi 콘솔에 넣는 원래 웹훅 비밀(시험 값) */
const WEBHOOK_ORIGINAL = Buffer.alloc(32, 7).toString('base64url');
/** Secrets Manager·무대 Secret에 넣는 값 = SHA1(원래 비밀)의 소문자 hex 40자(notify §4.9.3, 런북 F-06-6 §5 단계 4). 흉내는 이 값을 받는다 */
const WEBHOOK_KEY_HEX = createHash('sha1').update(WEBHOOK_ORIGINAL, 'utf8').digest('hex');
const SEND_PATH = '/messages/v4/send-many/detail';
/** 한글 45자 = 90바이트(SMS 끝), 46자 = 92바이트(LMS) */
const KO_90 = '가'.repeat(45);
const KO_91 = `${'가'.repeat(45)}a`;

/** Solapi 요청 인증 머리(시험이 따로 만든다) */
function authHeader(o = {}) {
  const date = o.date ?? new Date(NOW).toISOString();
  const salt = o.salt ?? randomBytes(16).toString('hex');
  const signature = createHmac('sha256', o.secret ?? API_SECRET).update(`${date}${salt}`, 'utf8').digest('hex');
  return `HMAC-SHA256 apiKey=${o.apiKey ?? API_KEY}, date=${date}, salt=${salt}, signature=${signature}`;
}

/** 알림톡 요청 한 줄. text가 없고 변수 키는 `#{이름}` 꼴이다(Solapi 공식 문서, notify §18) */
const alimtalk = (disableSms = false) => ({
  to: '01000000000',
  from: '0215440000',
  country: '82',
  kakaoOptions: { pfId: 'KA01PFTEST', templateId: 'SIMTPL1', variables: { '#{공연명}': '겨울 콘서트', '#{회차일시}': '2026-12-24 19:30' }, disableSms },
});
const plainText = (text) => ({ to: '01000000000', from: '0215440000', text, country: '82' });

/**
 * 결과 보고를 받는 core 웹훅 대역(루프백). 받은 보고(머리·원문 바이트)를 차례대로 모은다.
 * real-time: 흉내는 fetch로 보고를 보내므로 그 요청 모양(머리·원문 바이트)을 실제 HTTP로 받아 본다(빈 포트 0, 127.0.0.1, 시험마다 닫는다) F-06-9
 */
async function reportReceiver(status = 200) {
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, raw: Buffer.concat(chunks) });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ accepted: true, kind: 'SMS_DELIVERED' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { received, url: `http://127.0.0.1:${server.address().port}/v1/notify-webhooks/solapi`, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/**
 * 흉내와 보고 대역을 함께 띄운다. 보고는 0ms 뒤 예약되고 시험은 sim.settled()로 기다린다(고정 대기 없음).
 * real-time: 흉내의 HTTP 껍데기(본문 읽기·응답 쓰기)까지 보려고 루프백 포트를 연다(빈 포트 0, 시험마다 닫는다) F-06-9
 */
async function harness(mode = 'fallback-sms') {
  const receiver = await reportReceiver();
  // 흉내가 설정을 거절하면 보고 대역을 닫고 그 오류를 그대로 낸다(열린 포트가 시험 프로세스를 붙잡지 않게, CIFIXQL ③)
  const running = await startSolapiSim({ apiKey: API_KEY, apiSecret: API_SECRET, webhookKeyHex: WEBHOOK_KEY_HEX, reportUrl: receiver.url, mode, reportDelayMs: 0, now: () => NOW }).catch(async (e) => {
    await receiver.close();
    throw e;
  });
  const call = async (method, path, o = {}) => {
    const res = await fetch(`${running.url}${path}`, { method, headers: { 'content-type': 'application/json', ...(o.headers ?? {}) }, ...(o.body === undefined ? {} : { body: typeof o.body === 'string' ? o.body : JSON.stringify(o.body) }) });
    const text = await res.text();
    return { status: res.status, body: text === '' ? null : JSON.parse(text) };
  };
  const send = (messages, headers = { authorization: authHeader() }) => call('POST', SEND_PATH, { headers, body: { messages, showMessageList: true } });
  return {
    running,
    receiver,
    call,
    send,
    close: async () => {
      await running.sim.settled();
      await running.close();
      await receiver.close();
    },
  };
}

const reportRows = (r) => JSON.parse(r.raw.toString('utf8'));

test('N-T26 ② Solapi 흉내는 HMAC 인증이 맞는 send-many/detail만 받고 fallback-sms 모드에서 알림톡을 접수한 뒤 문자 대체 보고를 만든다', async () => {
  const h = await harness('fallback-sms');
  try {
    // 인증이 틀린 요청은 401이고 기록·보고가 없다: 머리 없음, 다른 비밀로 서명, 다른 API 키, 15분 밖 date
    const bad = [
      {},
      { authorization: authHeader({ secret: 'other-secret' }) },
      { authorization: authHeader({ apiKey: 'NCSOTHER' }) },
      { authorization: authHeader({ date: new Date(NOW - 16 * 60 * 1000).toISOString() }) },
      { authorization: authHeader({ date: new Date(NOW + 16 * 60 * 1000).toISOString() }) },
    ];
    for (const headers of bad) assert.equal((await h.send([alimtalk()], headers)).status, 401, JSON.stringify(headers));
    // 본문 모양이 틀리면 400(JSON 아님, messages 없음, 국내 표기가 아닌 to)
    assert.equal((await h.call('POST', SEND_PATH, { headers: { authorization: authHeader() }, body: 'not-json' })).status, 400);
    assert.equal((await h.call('POST', SEND_PATH, { headers: { authorization: authHeader() }, body: { message: alimtalk() } })).status, 400);
    assert.equal((await h.send([{ ...alimtalk(), to: '+821000000000' }])).status, 400);
    // 공식 규격을 어긴 알림톡도 400이다: text를 함께 넣음, 변수 키가 `#{이름}` 꼴이 아님
    assert.equal((await h.send([{ ...alimtalk(), text: '피켓: 예매 확정' }])).status, 400);
    assert.equal((await h.send([{ ...alimtalk(), kakaoOptions: { ...alimtalk().kakaoOptions, variables: { 공연명: '겨울 콘서트' } } }])).status, 400);
    let seen = (await h.call('GET', '/__sim/messages')).body;
    assert.deepEqual(seen.messages, []);
    assert.equal(seen.rejected.length, 10);
    assert.deepEqual(seen.rejected.slice(0, 5).map((r) => r.status), [401, 401, 401, 401, 401]);

    // 15분 안쪽 date(14분 전)는 받는다. 알림톡은 접수 응답에서 ATA·2000이고 messageId를 준다(채널은 결과 보고로 정한다)
    const accepted = await h.send([alimtalk()], { authorization: authHeader({ date: new Date(NOW - 14 * 60 * 1000).toISOString() }) });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.messageList.length, 1);
    const row = accepted.body.messageList[0];
    assert.equal(row.statusCode, '2000');
    assert.match(row.messageId, /^[A-Z0-9]{10,}$/);
    assert.deepEqual(accepted.body.failedMessageList, []);
    // showMessageList가 없으면 접수는 하지만 messageList를 주지 않는다
    const bare = await h.call('POST', SEND_PATH, { headers: { authorization: authHeader() }, body: { messages: [plainText('[피켓] 목록 없음')] } });
    assert.equal(bare.status, 200);
    assert.equal('messageList' in bare.body, false);
    // 같은 모드의 다른 넷: 90바이트 문자(SMS 끝)·91바이트 문자(LMS), disableSms=true(대체 금지), 알림톡 없는 문자
    const at90 = (await h.send([plainText(KO_90)])).body.messageList[0];
    const at91 = (await h.send([plainText(KO_91)])).body.messageList[0];
    const noFallback = (await h.send([alimtalk(true)])).body.messageList[0];
    const sms = (await h.send([{ to: '01000000000', from: '0215440000', text: '[피켓] 문자', country: '82' }])).body.messageList[0];
    assert.equal(new Set([row.messageId, at90.messageId, at91.messageId, noFallback.messageId, sms.messageId]).size, 5, 'messageId가 겹친다');

    // 받은 요청 기록: 원문 칸(to·from·country·text·kakaoOptions)을 그대로 남긴다(kind 시험이 disableSms·허용 목록 번호를 본다)
    seen = (await h.call('GET', '/__sim/messages')).body;
    assert.equal(seen.messages.length, 6);
    const first = seen.messages.find((m) => m.messageId === row.messageId);
    assert.deepEqual(
      { to: first.to, from: first.from, country: first.country, text: first.text, type: first.type, kakaoOptions: first.kakaoOptions },
      { to: '01000000000', from: '0215440000', country: '82', text: undefined, type: 'ATA', kakaoOptions: alimtalk().kakaoOptions },
    );

    // 접수한 메시지마다 결과 보고 하나(SINGLE-REPORT). 알림톡은 disableSms=false면 LMS(템플릿 글 + 버튼 주소)·4000, true면 ATA·5000
    await h.running.sim.settled();
    assert.equal(h.receiver.received.length, 6, `보고 수: ${h.receiver.received.length}`);
    const byId = new Map(h.receiver.received.map((r) => [reportRows(r)[0].messageId, r]));
    const expect = [
      [row.messageId, 'LMS', '4000'],
      [at90.messageId, 'SMS', '4000'],
      [at91.messageId, 'LMS', '4000'],
      [noFallback.messageId, 'ATA', '5000'],
      [sms.messageId, 'SMS', '4000'],
    ];
    for (const [id, type, statusCode] of expect) {
      const r = byId.get(id);
      assert.ok(r, `${id}의 보고가 없다`);
      assert.equal(r.method, 'POST');
      assert.equal(r.url, '/v1/notify-webhooks/solapi');
      assert.equal(r.headers['x-solapi-event-name'], 'SINGLE-REPORT');
      assert.match(String(r.headers['content-type']), /^application\/json/);
      const rows = reportRows(r);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].type, type, `${id} type`);
      assert.equal(rows[0].statusCode, statusCode, `${id} statusCode`);
      // 보고에는 to를 일부러 싣는다(core가 그것을 기록에 남기지 않는지 kind 시험이 본다). 처리 시각은 흉내 시계다
      assert.equal(rows[0].to, '01000000000');
      assert.equal(Date.parse(rows[0].dateProcessed), NOW);
    }
    // 보고 기록: 첫 보고마다 core 응답 상태를 남긴다
    const reports = (await h.call('GET', '/__sim/reports')).body.reports;
    assert.deepEqual(reports.map((r) => [r.attempt, r.coreStatus]), Array(6).fill(['first', 200]));
  } finally {
    await h.close();
  }

  // 다른 두 모드: alimtalk-ok는 ATA·4000, reject는 5000
  for (const [mode, type, statusCode] of [
    ['alimtalk-ok', 'ATA', '4000'],
    ['reject', 'ATA', '5000'],
  ]) {
    const m = await harness(mode);
    try {
      const id = (await m.send([alimtalk()])).body.messageList[0].messageId;
      await m.running.sim.settled();
      assert.equal(m.receiver.received.length, 1, mode);
      assert.deepEqual(
        (({ messageId, type: t, statusCode: c }) => ({ messageId, type: t, statusCode: c }))(reportRows(m.receiver.received[0])[0]),
        { messageId: id, type, statusCode },
        mode,
      );
    } finally {
      await m.close();
    }
  }
});

/** 정본 §4.9.3 규칙으로 서명 머리를 확인한다(흉내의 서명 함수를 쓰지 않는다). 맞으면 t(초) */
function verifyBySpec(raw, header, secret, nowMs) {
  const parts = Object.fromEntries(String(header).split(',').map((p) => [p.slice(0, p.indexOf('=')).trim(), p.slice(p.indexOf('=') + 1).trim()]));
  assert.match(parts.t ?? '', /^\d+$/, 't가 unix 초가 아니다');
  assert.match(parts.v1 ?? '', /^[0-9a-f]{64}$/, 'v1이 소문자 hex 64자가 아니다');
  const t = Number(parts.t);
  assert.ok(Math.abs(nowMs - t * 1000) <= 5 * 60 * 1000, 't가 5분 밖이다');
  const key = createHash('sha1').update(secret, 'utf8').digest('hex');
  const want = createHmac('sha256', key).update(Buffer.concat([Buffer.from(`${parts.t}.`, 'utf8'), raw])).digest('hex');
  return { t, matches: want === parts.v1, v1: parts.v1 };
}

test('N-T29 ② Solapi 흉내가 붙인 X-Solapi-Signature는 정본 규칙(SHA1 키·t.본문 HMAC·5분)으로 검증되고 본문을 한 바이트 바꾸면 맞지 않는다 (CIFIXQL ③㉱: 흉내는 SHA1(원래 비밀) hex를 받는다)', async () => {
  const h = await harness('fallback-sms');
  try {
    const id = (await h.send([alimtalk()])).body.messageList[0].messageId;
    await h.running.sim.settled();
    assert.equal(h.receiver.received.length, 1);
    const report = h.receiver.received[0];
    const header = report.headers['x-solapi-signature'];
    const ok = verifyBySpec(report.raw, header, WEBHOOK_ORIGINAL, NOW);
    assert.equal(ok.matches, true, '정본 규칙으로 서명이 맞지 않는다');
    // t는 흉내 시계의 지금(초)이다
    assert.equal(ok.t, Math.floor(NOW / 1000));

    // 본문 한 바이트가 바뀌면 맞지 않는다
    const tampered = Buffer.from(report.raw);
    tampered[Math.floor(tampered.length / 2)] ^= 0x01;
    assert.equal(verifyBySpec(tampered, header, WEBHOOK_ORIGINAL, NOW).matches, false);
    // 키를 SHA1 hex가 아닌 비밀 원문으로 쓰면 맞지 않는다(흉내가 받은 hex를 다시 해시하거나 원문을 키로 쓰는 실수를 잡는다)
    const rawKey = createHmac('sha256', WEBHOOK_ORIGINAL).update(Buffer.concat([Buffer.from(`${ok.t}.`, 'utf8'), report.raw])).digest('hex');
    assert.notEqual(rawKey, ok.v1);
    // 다른 비밀로는 맞지 않는다
    assert.equal(verifyBySpec(report.raw, header, Buffer.alloc(32, 8).toString('base64url'), NOW).matches, false);
    // t가 5분 밖이 되는 시각에서는 받는 쪽이 거절한다(같은 머리, 받는 시각만 6분 뒤)
    assert.throws(() => verifyBySpec(report.raw, header, WEBHOOK_ORIGINAL, NOW + 6 * 60 * 1000), /5분/);

    // 같은 보고를 다시 보내면 원문 바이트가 같고 새로 단 서명도 정본 규칙으로 맞는다. 보고 기록에 resend가 하나 더 붙는다
    const again = await h.call('POST', `/__sim/reports/${id}/resend`);
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, { messageId: id, coreStatus: 200, error: null });
    assert.equal(h.receiver.received.length, 2);
    const second = h.receiver.received[1];
    assert.ok(second.raw.equals(report.raw), '다시 보낸 보고의 원문이 첫 보고와 다르다');
    assert.equal(second.headers['x-solapi-event-name'], 'SINGLE-REPORT');
    assert.equal(verifyBySpec(second.raw, second.headers['x-solapi-signature'], WEBHOOK_ORIGINAL, NOW).matches, true);
    const reports = (await h.call('GET', '/__sim/reports')).body.reports;
    assert.deepEqual(reports.map((r) => [r.messageId, r.attempt, r.coreStatus]), [
      [id, 'first', 200],
      [id, 'resend', 200],
    ]);
    // 보고가 없는 메시지는 404
    assert.equal((await h.call('POST', '/__sim/reports/NOPE0000000000/resend')).status, 404);
  } finally {
    await h.close();
  }
});

/** 공용 차트가 그리는 core-svc pod 명세의 대표 꼴(notify-stage.test.mjs와 같은 꼴, 데모 Secret envFrom) */
function coreTemplate() {
  return {
    metadata: { labels: { 'app.kubernetes.io/name': 'core-svc' } },
    spec: {
      automountServiceAccountToken: false,
      containers: [{ name: 'app', image: 'peaket/core-svc:demo', env: [{ name: 'PEAKET_ENV', value: 'local' }], envFrom: [{ secretRef: { name: 'demo-core' } }] }],
    },
  };
}
const appEnv = (t) => t.spec.containers.find((c) => c.name === 'app').env;
const stageRef = (name, key = name) => ({ name, valueFrom: { secretKeyRef: { name: 'notify-e2e', key } } });

test('N-T26 ② 알림 덧씌우기 solapi-sim 모드는 Solapi 값을 Secret 참조로만 덮고 흉내 서버를 데모 core 이미지로 띄우며 다른 모드로 바꾸면 그 값을 남기지 않는다 (CIFIXQL ③㉮㉯)', () => {
  // core-svc에 덮는 값(계획 B-1): 문자·알림톡 solapi, 흉내 주소, 발신번호·초당 한도·템플릿 표, S1 예매자 번호 하나뿐인 허용 목록. 무작위 값 넷(core가 읽는 것)은 Secret 참조
  const env = notifyStageEnv({ sms: 'solapi-sim' });
  const byName = new Map(env.map((e) => [e.name, e]));
  const values = {
    PEAKET_NOTIFY_SMS_PROVIDER: 'solapi',
    PEAKET_NOTIFY_ALIMTALK_PROVIDER: 'solapi',
    PEAKET_SOLAPI_SENDER_NUMBER: '0215440000',
    PEAKET_NOTIFY_SMS_RATE_PER_SEC: '5',
    PEAKET_NOTIFY_ALIMTALK_TEMPLATES: 'BOOKING_CONFIRMED:ko:v1=SIMTPL1',
    PEAKET_SOLAPI_TEMPLATE_IDS: 'BOOKING_CONFIRMED:ko:v1=SIMTPL1',
    PEAKET_SOLAPI_BASE_URL: 'http://solapi-sim.core.svc.cluster.local:8080/messages/v4/send-many/detail',
    PEAKET_NOTIFY_TEST_ALLOWLIST: '01000000000',
  };
  for (const [name, value] of Object.entries(values)) assert.deepEqual(byName.get(name), { name, value }, name);
  const secretNames = ['PEAKET_SOLAPI_API_KEY', 'PEAKET_SOLAPI_API_SECRET', 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET', 'PEAKET_SOLAPI_ALIMTALK_PF_ID'];
  for (const name of secretNames) assert.deepEqual(byName.get(name), stageRef(name), `${name}는 Secret 참조여야 한다`);
  // 파일 문자 폴더는 이 모드에 없다(문자는 Solapi 전송기로 간다)
  assert.equal(byName.has('PEAKET_NOTIFY_SMS_DIR'), false);

  // 명세는 두 번 그려도 같고(무작위 값이 명세에 없다), 다른 모드로 바꾸면 Solapi 값이 남지 않는다
  const on = withNotifyStage(coreTemplate(), { sms: 'solapi-sim' });
  assert.deepEqual(withNotifyStage(coreTemplate(), { sms: 'solapi-sim' }), on);
  assert.deepEqual(withNotifyStage(on, { sms: 'file' }), withNotifyStage(coreTemplate(), { sms: 'file' }));
  assert.deepEqual(withNotifyStage(on, { sms: 'off' }), withNotifyStage(coreTemplate(), { sms: 'off' }));
  assert.equal(appEnv(withNotifyStage(on, { sms: 'off' })).some((e) => e.name.startsWith('PEAKET_SOLAPI_') || e.name === 'PEAKET_NOTIFY_TEST_ALLOWLIST'), false);

  // Secret notify-e2e: VAPID 셋 + 이 모드의 무작위 값 넷(core와 흉내가 함께 읽는 것). 웹훅 키는 소문자 hex 40자(core 설정 조건), 실행마다 다르다.
  // CIFIXQL ③㉮: 흉내 전용 원래 비밀 키(SOLAPI_SIM_WEBHOOK_SECRET)는 없다(무대는 원래 비밀을 만들지 않고 SHA-1도 계산하지 않는다)
  const data = SMS_STAGE_MODES['solapi-sim'].secretData();
  assert.deepEqual(Object.keys(data).sort(), [...secretNames].sort());
  assert.match(data.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET, /^[0-9a-f]{40}$/);
  for (const name of secretNames) assert.match(data[name], /^\S{12,}$/, name);
  assert.notDeepEqual(SMS_STAGE_MODES['solapi-sim'].secretData(), data);
  const secret = notifyStageSecret(newVapidKeys(), data);
  assert.deepEqual([secret.metadata.namespace, secret.metadata.name], [NOTIFY_STAGE.namespace, NOTIFY_STAGE.secret]);
  for (const name of secretNames) assert.equal(secret.stringData[name], data[name]);

  // 흉내 객체: ConfigMap(스크립트 원문 그대로)·Deployment·Service가 core 네임스페이스에 있다
  const objects = SMS_STAGE_MODES['solapi-sim'].objects();
  assert.deepEqual(objects.map((o) => [o.kind, o.metadata.namespace, o.metadata.name]), [
    ['ConfigMap', 'core', 'solapi-sim-script'],
    ['Deployment', 'core', 'solapi-sim'],
    ['Service', 'core', 'solapi-sim'],
  ]);
  assert.equal(objects[0].data['solapi-sim.mjs'], readFileSync(join(HERE, 'e2e', 'solapi-sim.mjs'), 'utf8'));
  const pod = objects[1].spec.template.spec;
  const sim = pod.containers[0];
  // 새 이미지를 받지 않는다: 무대에 이미 실린 데모 core 이미지(node 24)를 받지 않는 정책으로 쓴다
  assert.equal(sim.image, DEMO_IMAGES['core-svc']);
  assert.equal(sim.imagePullPolicy, 'Never');
  assert.deepEqual(sim.command, ['node', '/sim/solapi-sim.mjs']);
  assert.deepEqual(pod.volumes, [{ name: 'script', configMap: { name: 'solapi-sim-script' } }]);
  // 흉내는 core와 같은 Secret 키를 읽는다(API 키·비밀·웹훅 키). 보고는 core-svc 공개 웹훅 입구로 보낸다
  const simEnv = new Map(sim.env.map((e) => [e.name, e]));
  assert.deepEqual(simEnv.get('SOLAPI_SIM_API_KEY'), stageRef('SOLAPI_SIM_API_KEY', 'PEAKET_SOLAPI_API_KEY'));
  assert.deepEqual(simEnv.get('SOLAPI_SIM_API_SECRET'), stageRef('SOLAPI_SIM_API_SECRET', 'PEAKET_SOLAPI_API_SECRET'));
  // CIFIXQL ③㉯: 웹훅 키도 core가 읽는 키 PEAKET_NOTIFY_SMS_WEBHOOK_SECRET을 그대로 참조한다. 옛 환경 이름은 없다
  assert.deepEqual(simEnv.get('SOLAPI_SIM_WEBHOOK_KEY_HEX'), stageRef('SOLAPI_SIM_WEBHOOK_KEY_HEX', 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET'));
  assert.equal(simEnv.has('SOLAPI_SIM_WEBHOOK_SECRET'), false);
  assert.equal(simEnv.get('SOLAPI_SIM_REPORT_URL').value, 'http://core-svc.core.svc.cluster.local:8080/v1/notify-webhooks/solapi');
  assert.equal(simEnv.get('SOLAPI_SIM_MODE').value, 'fallback-sms');
  // core가 보내는 주소(PEAKET_SOLAPI_BASE_URL)는 이 Service의 이름·네임스페이스·포트와 같다
  const target = new URL(values.PEAKET_SOLAPI_BASE_URL);
  const svc = objects[2];
  assert.equal(target.hostname, `${svc.metadata.name}.${svc.metadata.namespace}.svc.cluster.local`);
  assert.equal(Number(target.port), svc.spec.ports[0].port);
  assert.deepEqual(svc.spec.selector, objects[1].spec.selector.matchLabels);
  assert.equal(sim.ports[0].containerPort, svc.spec.ports[0].targetPort);
  assert.equal(SOLAPI_SIM.port, svc.spec.ports[0].port);
  // 명세에 비밀 값이 없다
  const text = JSON.stringify(objects.slice(1));
  for (const name of secretNames) assert.ok(!text.includes(data[name]), `${name} 값이 명세에 들어갔다`);
  // 켤 때마다 파드 주석이 바뀌어 흉내가 새 Secret 값을 읽는다
  assert.notEqual(
    solapiSimObjects()[1].spec.template.metadata.annotations['peaket.dev/notify-e2e-apply'],
    solapiSimObjects()[1].spec.template.metadata.annotations['peaket.dev/notify-e2e-apply'],
  );
});

test('W4CI5 ④ CIFIXQL ③㉮㉯ 로컬 무대는 웹훅 키를 hex 40자로 만들어 Secret 키 하나에 두고 core와 흉내가 그 같은 키를 읽는다', () => {
  const data = SMS_STAGE_MODES['solapi-sim'].secretData();
  // ㉮ 웹훅 키는 처음부터 소문자 hex 40자이고, 흉내 전용 원래 비밀 키는 없다
  assert.match(data.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET, /^[0-9a-f]{40}$/);
  assert.equal('SOLAPI_SIM_WEBHOOK_SECRET' in data, false);
  const secret = notifyStageSecret(newVapidKeys(), data);
  assert.equal('SOLAPI_SIM_WEBHOOK_SECRET' in secret.stringData, false);
  assert.equal(secret.stringData.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET, data.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET);
  // ㉯ core 환경과 흉내 환경이 같은 Secret(notify-e2e)의 같은 키를 참조한다(값이 우연히 같은 것이 아니라 구조로 같다)
  const core = notifyStageEnv({ sms: 'solapi-sim' }).find((e) => e.name === 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET');
  const simEnv = SMS_STAGE_MODES['solapi-sim'].objects()[1].spec.template.spec.containers[0].env;
  const sim = simEnv.find((e) => e.name === 'SOLAPI_SIM_WEBHOOK_KEY_HEX');
  assert.deepEqual(core?.valueFrom, { secretKeyRef: { name: 'notify-e2e', key: 'PEAKET_NOTIFY_SMS_WEBHOOK_SECRET' } });
  assert.deepEqual(sim?.valueFrom, core?.valueFrom);
  // 흉내 환경의 비밀 참조는 모두 core가 읽는 키 안에 있다(흉내만 읽는 비밀 키가 없다)
  const coreKeys = new Set(notifyStageEnv({ sms: 'solapi-sim' }).flatMap((e) => (e.valueFrom?.secretKeyRef ? [e.valueFrom.secretKeyRef.key] : [])));
  for (const e of simEnv.filter((x) => x.valueFrom?.secretKeyRef)) assert.ok(coreKeys.has(e.valueFrom.secretKeyRef.key), `흉내만 읽는 Secret 키: ${e.valueFrom.secretKeyRef.key}`);
  // 실행마다 다르다
  assert.notEqual(SMS_STAGE_MODES['solapi-sim'].secretData().PEAKET_NOTIFY_SMS_WEBHOOK_SECRET, data.PEAKET_NOTIFY_SMS_WEBHOOK_SECRET);
});

test('CIFIXQL ③㉰ Solapi 흉내는 소문자 hex 40자 웹훅 키로만 만들어지고 환경 값 SOLAPI_SIM_WEBHOOK_KEY_HEX를 읽는다', () => {
  const base = { apiKey: API_KEY, apiSecret: API_SECRET, reportUrl: 'http://127.0.0.1:9/v1/notify-webhooks/solapi', reportDelayMs: 0, now: () => NOW };
  // 맞는 hex는 받는다(소켓 없이 처리 몸통만 만든다)
  assert.equal(typeof createSolapiSim({ ...base, webhookKeyHex: WEBHOOK_KEY_HEX }).handle, 'function');
  // 원래 비밀 꼴·대문자 hex·39자·41자·hex 밖 글자는 시작하지 않는다. 오류 문구에 그 값이 없다
  assert.ok(/[a-f]/.test(WEBHOOK_KEY_HEX), '대문자 사례가 소문자와 달라야 한다');
  const bad = [WEBHOOK_ORIGINAL, WEBHOOK_KEY_HEX.toUpperCase(), WEBHOOK_KEY_HEX.slice(0, 39), `${WEBHOOK_KEY_HEX}0`, `${WEBHOOK_KEY_HEX.slice(0, 39)}z`];
  for (const value of bad) {
    assert.throws(
      () => createSolapiSim({ ...base, webhookKeyHex: value }),
      (e) => e instanceof Error && !e.message.includes(value) && /webhookKeyHex/.test(e.message),
      `웹훅 키(길이 ${value.length})를 받았다`,
    );
  }
  // 빈 값, 옛 설정 이름(webhookSecret)만 준 것도 시작하지 않는다
  assert.throws(() => createSolapiSim({ ...base, webhookKeyHex: '' }), /webhookKeyHex/);
  assert.throws(() => createSolapiSim({ ...base, webhookSecret: WEBHOOK_KEY_HEX }), /webhookKeyHex/);
  // 파드 환경 값: SOLAPI_SIM_WEBHOOK_KEY_HEX를 webhookKeyHex로 읽고, 옛 이름 SOLAPI_SIM_WEBHOOK_SECRET은 읽지 않는다
  const env = { SOLAPI_SIM_API_KEY: API_KEY, SOLAPI_SIM_API_SECRET: API_SECRET, SOLAPI_SIM_REPORT_URL: base.reportUrl, SOLAPI_SIM_WEBHOOK_KEY_HEX: WEBHOOK_KEY_HEX };
  assert.equal(solapiSimOptionsFromEnv(env).webhookKeyHex, WEBHOOK_KEY_HEX);
  const { SOLAPI_SIM_WEBHOOK_KEY_HEX: _drop, ...withoutKey } = env;
  const old = solapiSimOptionsFromEnv({ ...withoutKey, SOLAPI_SIM_WEBHOOK_SECRET: WEBHOOK_KEY_HEX });
  assert.notEqual(old.webhookKeyHex, WEBHOOK_KEY_HEX);
  assert.equal('webhookSecret' in old, false);
});

// F-06-9-load(N-T32 ⑯~㉑ 부하 무대)가 넓힌 손잡이 셋. 소켓 없이 처리 몸통(handle)만 부르고, 보고는 주입한 post로 받는다.
/** 시계를 움직일 수 있는 흉내 하나와 보고 받개(post 대역) */
function loadSim(o = {}) {
  let nowMs = NOW;
  const posted = [];
  const sim = createSolapiSim({
    apiKey: API_KEY,
    apiSecret: API_SECRET,
    webhookKeyHex: WEBHOOK_KEY_HEX,
    reportUrl: 'http://127.0.0.1:9/v1/notify-webhooks/solapi',
    reportDelayMs: 0,
    now: () => nowMs,
    post: async (url, init) => {
      posted.push({ url, headers: init.headers, raw: Buffer.from(init.body, 'utf8'), at: nowMs });
      return { status: 200, text: async () => '{"accepted":true}' };
    },
    ...o,
  });
  const send = (messages, headers = { authorization: authHeader({ date: new Date(nowMs).toISOString() }) }) =>
    sim.handle({ method: 'POST', url: SEND_PATH, headers, body: Buffer.from(JSON.stringify({ messages, showMessageList: true }), 'utf8') }).then((r) => ({ status: r.status, body: JSON.parse(r.body) }));
  return { sim, posted, send, setNow: (ms) => (nowMs = ms) };
}

const toLast = (digit) => `0100000000${digit}`;

test('N-T32 ⑯-s① by-last-digit 모드는 받는 번호 끝자리 0·1·2(30%)만 문자로 대체 보고하고 나머지는 알림톡 성공으로 보고한다', async () => {
  const h = loadSim({ mode: 'by-last-digit', manualReports: true });
  const ids = new Map();
  for (let d = 0; d <= 9; d += 1) {
    const r = await h.send([{ ...alimtalk(), to: toLast(d) }]);
    assert.equal(r.status, 200);
    // 접수 응답은 모드와 상관없이 2000이고 종류를 알려 주지 않는다(실제 채널은 결과 보고로 정한다)
    assert.equal(r.body.messageList[0].statusCode, '2000');
    assert.equal('type' in r.body.messageList[0], false);
    ids.set(r.body.messageList[0].messageId, d);
  }
  // 예산 100%처럼 대체를 막은 요청(disableSms=true)은 대체 끝자리여도 ATA·5000이다
  const blocked = (await h.send([{ ...alimtalk(true), to: toLast(0) }])).body.messageList[0].messageId;
  // 알림톡이 아닌 문자는 끝자리와 상관없이 그 type·4000이다
  const plain = (await h.send([{ to: toLast(5), from: '0215440000', text: '[피켓] 문자', country: '82' }])).body.messageList[0].messageId;
  await h.sim.flushReports();
  assert.equal(h.posted.length, 12);
  const rows = new Map(h.posted.map((p) => { const row = JSON.parse(p.raw.toString('utf8'))[0]; return [row.messageId, row]; }));
  for (const [id, d] of ids) {
    const row = rows.get(id);
    assert.ok(row, `${d} 끝자리 보고가 없다`);
    assert.deepEqual([row.type, row.statusCode], d <= 2 ? ['LMS', '4000'] : ['ATA', '4000'], `끝자리 ${d}`);
  }
  assert.equal([...ids.keys()].filter((id) => rows.get(id).type === 'LMS').length, 3, '열 가운데 셋(30%)이 대체다');
  assert.deepEqual([rows.get(blocked).type, rows.get(blocked).statusCode], ['ATA', '5000']);
  assert.deepEqual([rows.get(plain).type, rows.get(plain).statusCode], ['SMS', '4000']);

  // 대체 끝자리를 바꾸거나 비울 수 있다. 겹치거나 숫자가 아닌 값은 시작하지 않는다
  const none = loadSim({ mode: 'by-last-digit', manualReports: true, fallbackLastDigits: '' });
  const id0 = (await none.send([{ ...alimtalk(), to: toLast(0) }])).body.messageList[0].messageId;
  await none.sim.flushReports();
  assert.equal(JSON.parse(none.posted[0].raw.toString('utf8'))[0].messageId, id0);
  assert.equal(JSON.parse(none.posted[0].raw.toString('utf8'))[0].type, 'ATA');
  for (const bad of ['00', '1a', '01234567890']) assert.throws(() => loadSim({ mode: 'by-last-digit', fallbackLastDigits: bad }), /fallbackLastDigits/, bad);
  // 파드 환경 값 SOLAPI_SIM_FALLBACK_LAST_DIGITS를 읽고, 없으면 옵션을 두지 않는다(기본 012)
  const env = { SOLAPI_SIM_API_KEY: API_KEY, SOLAPI_SIM_API_SECRET: API_SECRET, SOLAPI_SIM_REPORT_URL: 'http://x/y', SOLAPI_SIM_WEBHOOK_KEY_HEX: WEBHOOK_KEY_HEX, SOLAPI_SIM_MODE: 'by-last-digit' };
  assert.equal(solapiSimOptionsFromEnv({ ...env, SOLAPI_SIM_FALLBACK_LAST_DIGITS: '7' }).fallbackLastDigits, '7');
  assert.equal('fallbackLastDigits' in solapiSimOptionsFromEnv(env), false);
});

test('N-T32 ⑯-s② 고장 창: ip-denied는 인증보다 먼저 403, daily-limit은 인증 뒤 429이고 기록·보고를 남기지 않으며 창 밖에서는 접수한다', async () => {
  const MIN = 60_000;
  const h = loadSim({
    mode: 'alimtalk-ok',
    manualReports: true,
    faults: [
      { kind: 'ip-denied', fromMs: NOW + MIN, untilMs: NOW + 2 * MIN },
      { kind: 'daily-limit', fromMs: NOW + 3 * MIN, untilMs: NOW + 4 * MIN },
    ],
  });
  const msg = { ...alimtalk(), to: toLast(3) };
  // 창 앞: 접수
  assert.equal((await h.send([msg])).status, 200);
  // ip-denied 창의 시작(포함): 인증이 틀려도 403(인증보다 앞), 맞아도 403
  h.setNow(NOW + MIN);
  const ip = await h.send([msg]);
  assert.equal(ip.status, 403);
  assert.equal(ip.body.errorCode, 'Forbidden');
  assert.equal((await h.send([msg], { authorization: authHeader({ secret: 'other-secret', date: new Date(NOW + MIN).toISOString() }) })).status, 403);
  // 창의 끝(제외): 접수
  h.setNow(NOW + 2 * MIN);
  assert.equal((await h.send([msg])).status, 200);
  // daily-limit 창: 인증이 틀리면 401(인증이 앞), 맞으면 429
  h.setNow(NOW + 3 * MIN + 1);
  assert.equal((await h.send([msg], { authorization: authHeader({ secret: 'other-secret', date: new Date(NOW + 3 * MIN + 1).toISOString() }) })).status, 401);
  const daily = await h.send([msg]);
  assert.equal(daily.status, 429);
  assert.equal(daily.body.errorCode, 'TooManyRequests');
  h.setNow(NOW + 4 * MIN);
  assert.equal((await h.send([msg])).status, 200);

  // 접수한 셋만 기록·보고가 있다. 거절은 까닭과 상태만 남긴다
  assert.equal(h.sim.messages.length, 3);
  assert.deepEqual(
    h.sim.rejected.map((r) => [r.status, r.reason]),
    [
      [403, 'ip-denied'],
      [403, 'ip-denied'],
      [401, 'signature'],
      [429, 'daily-limit'],
    ],
  );
  await h.sim.flushReports();
  assert.equal(h.posted.length, 3);

  // 모르는 고장·거꾸로 된 창은 시작하지 않는다
  assert.throws(() => loadSim({ faults: [{ kind: 'quota', fromMs: NOW, untilMs: NOW + 1 }] }), /고장/);
  assert.throws(() => loadSim({ faults: [{ kind: 'ip-denied', fromMs: NOW + 1, untilMs: NOW }] }), /fromMs < untilMs/);
});

test('N-T32 ⑯-s③ manualReports는 flushReports 전에는 보고를 보내지 않고, 부르면 접수 차례대로 그때 시각으로 서명해 한 번씩 보낸다', async () => {
  const h = loadSim({ mode: 'by-last-digit', manualReports: true });
  const ids = [];
  for (const d of [1, 4, 2]) ids.push((await h.send([{ ...alimtalk(), to: toLast(d) }])).body.messageList[0].messageId);
  // 예약하지 않으므로 settled는 바로 끝나고 아무것도 보내지 않았다
  await h.sim.settled();
  assert.equal(h.posted.length, 0);
  // 보고 시각을 시험이 정한다: 접수 7초 뒤에 보낸다
  const flushAt = NOW + 7_000;
  h.setNow(flushAt);
  const records = await h.sim.flushReports();
  assert.deepEqual(records.map((r) => [r.messageId, r.attempt, r.coreStatus]), ids.map((id) => [id, 'first', 200]));
  assert.deepEqual(h.posted.map((p) => JSON.parse(p.raw.toString('utf8'))[0].messageId), ids);
  for (const p of h.posted) {
    assert.equal(p.headers['x-solapi-event-name'], 'SINGLE-REPORT');
    const v = verifyBySpec(p.raw, p.headers['x-solapi-signature'], WEBHOOK_ORIGINAL, flushAt);
    assert.equal(v.t, Math.floor(flushAt / 1000));
    assert.equal(v.matches, true);
  }
  // 두 번 부르면 더 보내지 않는다(쌓인 것만 한 번)
  assert.deepEqual(await h.sim.flushReports(), []);
  assert.equal(h.posted.length, 3);
  // 같은 원문으로 다시 보내기 경로는 그대로다
  const resent = await h.sim.handle({ method: 'POST', url: `/__sim/reports/${ids[0]}/resend`, headers: {}, body: Buffer.alloc(0) });
  assert.equal(resent.status, 200);
  assert.equal(h.posted.length, 4);
  assert.equal(h.posted[3].raw.toString('utf8'), h.posted[0].raw.toString('utf8'));
});
