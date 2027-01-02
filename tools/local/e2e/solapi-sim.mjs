#!/usr/bin/env node
// Solapi 흉내 서버(F-06-9 계획 '2026-12-04 RECLASS 남은 몫' 갈래 B-2, ADR-0421 결정 6). 폴더 마디가 e2e라 시험 도구다.
// Node 표준 라이브러리만 쓴다. 알림 kind 무대에서는 덧씌우기(notify-stage.mjs의 문자 모드 'solapi-sim')가 이 파일을 ConfigMap으로 붙여
// 데모 core 이미지(새 이미지 받기 없음)의 node로 띄운다. 무대 없는 자기 시험은 tools/local/solapi-sim.test.mjs다.
//
// 흉내 내는 것(실제 계정 확인 전이라 응답 모양은 [가정], 계획 열린 질문 Q5)
// - POST /messages/v4/send-many/detail: `Authorization: HMAC-SHA256 apiKey=…, date=…, salt=…, signature=…`를 확인한다
//   (signature = HMAC-SHA256(API 비밀, date + salt)의 hex, date는 지금 ±15분). 틀리면 401이고 기록·보고를 남기지 않는다.
//   본문 { messages: [...], showMessageList }의 메시지마다 messageId를 만들어 기록하고 200 { groupInfo, failedMessageList: [], messageList: [{ messageId, statusCode: '2000', … }] }.
//   공식 문서(2026-12-24 확인, notify §18)를 따라 messageList는 showMessageList: true일 때만 싣고, 알림톡에 text가 있거나 변수 키가 `#{이름}` 꼴이 아니면 400으로 거절한다(거절 모양은 [가정]).
//   기록의 type은 kakaoOptions가 있으면 ATA, 없으면 본문 바이트로 SMS(90바이트 이하)·LMS다. 접수 응답에서는 채널을 바꾸지 않는다(실제 채널은 결과 보고로 정한다, notify §4.4).
// - 접수 뒤 SOLAPI_SIM_REPORT_DELAY_MS(기본 3초) 지나 결과 보고 한 번: SOLAPI_SIM_REPORT_URL로 JSON 배열 한 행
//   { messageId, groupId, type, statusCode, to, from, country, dateProcessed }와 `X-Solapi-Event-Name: SINGLE-REPORT`,
//   `X-Solapi-Signature: t=<unix 초>,v1=<hex>`(키 = SHA1(웹훅 비밀)의 소문자 hex, HMAC-SHA256은 `<t>.<원문 본문>`, notify §4.9.3).
//   흉내는 원래 비밀이 아니라 그 hex(Secrets Manager에 넣는 값과 같은 꼴)를 받아 그대로 HMAC 키로 쓴다(SHA-1을 계산하지 않는다).
//   to를 일부러 싣는다(core가 그것을 기록에 남기지 않는지 kind 시험이 본다).
//   모드: alimtalk-ok → type ATA·4000, fallback-sms(기본) → kakaoOptions.disableSms=false면 문자 type(템플릿 글에 버튼 이름·주소가 붙어 LMS로 본다 [가정])·4000, disableSms=true면 ATA·5000,
//   reject → 5000. kakaoOptions가 없는 문자는 reject만 5000이고 나머지는 그 type·4000이다.
//   by-last-digit(F-06-9-load N-T32 ⑯-s) → 받는 번호 끝자리가 fallbackLastDigits(기본 '012', 30% [notify §4.10.4])에 들면 fallback-sms처럼,
//   아니면 alimtalk-ok처럼 보고한다. 한 서버에서 대체 비율을 섞는 부하 무대용이다.
// - 고장 창(F-06-9-load, 선택 faults: [{ kind, fromMs, untilMs }], now() 기준 [fromMs, untilMs)): 'ip-denied'는 인증보다 먼저 403,
//   'daily-limit'은 인증·모양 확인 뒤 429로 답하고 기록·보고를 남기지 않는다. 응답 본문의 errorCode는 [가정]이고(실제 코드 표는 T4),
//   상태 값은 core 전송기 분류기가 읽는 값(403 = 허용 IP 거절·다시 보냄, 429 = 한도·다시 보냄, notify §10)과 같다.
// - 보고 시각을 시험이 정하기(선택 manualReports: true): 보고를 예약하지 않고 쌓아 두었다가 flushReports()가 접수 차례대로 보낸다.
//   가상 시계 시험이 '원장을 쓴 뒤 보고가 온다'는 차례를 실제 대기 없이 만든다.
// - 시험용 읽기: GET /__sim/health, GET /__sim/messages(받은 요청·거절), GET /__sim/reports(보낸 보고와 core 응답 상태),
//   POST /__sim/reports/{messageId}/resend(같은 보고 원문을 새 t로 다시 서명해 한 번 더). kind 시험은 kubectl exec로 파드 안에서 부른다(포트 전달 없음).
// 환경 값(CLI): PORT(기본 8080), SOLAPI_SIM_API_KEY·SOLAPI_SIM_API_SECRET·SOLAPI_SIM_WEBHOOK_KEY_HEX(소문자 hex 40자)·SOLAPI_SIM_REPORT_URL(필수),
//   SOLAPI_SIM_MODE(기본 fallback-sms), SOLAPI_SIM_REPORT_DELAY_MS(기본 3000), SOLAPI_SIM_FALLBACK_LAST_DIGITS(by-last-digit, 기본 012).
//   비밀 값은 로그에 남기지 않는다.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const SOLAPI_SIM_SEND_PATH = '/messages/v4/send-many/detail';
export const SOLAPI_SIM_MODES = Object.freeze(['alimtalk-ok', 'fallback-sms', 'reject', 'by-last-digit']);
/** 고장 창 종류(F-06-9-load). 상태 값은 core 전송기 분류기가 읽는 값과 같다 */
export const SOLAPI_SIM_FAULTS = Object.freeze({ 'ip-denied': 403, 'daily-limit': 429 });
/** by-last-digit 모드의 기본 대체 끝자리: 열 가운데 셋 = 30%(notify §4.10.4 '30% 문자 대체') */
export const SOLAPI_SIM_DEFAULT_FALLBACK_LAST_DIGITS = '012';
/** 요청 인증의 date 허용 폭(Solapi 안내의 15분) */
export const SOLAPI_SIM_AUTH_TOLERANCE_MS = 15 * 60 * 1000;
/** 국내 SMS 한도(이 바이트를 넘으면 LMS). 한글 등 ASCII 밖 글자는 2바이트로 센다(EUC-KR 기준) */
export const SOLAPI_SIM_SMS_MAX_BYTES = 90;
const MAX_BODY_BYTES = 256 * 1024;
const DEFAULT_REPORT_DELAY_MS = 3_000;
/** 웹훅 서명 키 꼴: SHA1(원래 비밀)의 소문자 hex 40자(notify §4.9.3) */
const WEBHOOK_KEY_HEX_RE = /^[0-9a-f]{40}$/;

/** 문자 본문 바이트(ASCII 1, 그 밖 2) */
export function solapiSimTextBytes(text) {
  let n = 0;
  for (const ch of String(text)) n += ch.codePointAt(0) <= 0x7f ? 1 : 2;
  return n;
}
const textTypeOf = (text) => (solapiSimTextBytes(text) <= SOLAPI_SIM_SMS_MAX_BYTES ? 'SMS' : 'LMS');

/**
 * 결과 보고 서명 머리 값(notify §4.9.3). 흉내가 쓰는 서명기다. 자기 시험은 이 함수를 쓰지 않고 정본 글대로 따로 계산한다.
 * keyHex는 SHA1(원래 비밀)의 소문자 hex 글이고 그 글을 그대로 HMAC-SHA256 키로 쓴다
 */
export function signSolapiReport(rawBody, keyHex, tSec) {
  const v1 = createHmac('sha256', String(keyHex)).update(`${tSec}.`).update(rawBody).digest('hex');
  return `t=${tSec},v1=${v1}`;
}

const sameText = (a, b) => {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
};

/** HMAC 인증 머리 확인. 맞으면 null, 틀리면 까닭(비밀 값은 싣지 않는다) */
function authProblem(header, o, nowMs) {
  const m = /^HMAC-SHA256\s+(.+)$/i.exec(String(header ?? '').trim());
  if (!m) return 'no-hmac-header';
  const p = {};
  for (const part of m[1].split(',')) {
    const at = part.indexOf('=');
    if (at > 0) p[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  if (!p.apiKey || !p.date || !p.salt || !p.signature) return 'missing-field';
  if (!sameText(p.apiKey, o.apiKey)) return 'api-key';
  const at = Date.parse(p.date);
  if (!Number.isFinite(at) || Math.abs(nowMs - at) > SOLAPI_SIM_AUTH_TOLERANCE_MS) return 'date';
  const want = createHmac('sha256', o.apiSecret).update(`${p.date}${p.salt}`, 'utf8').digest('hex');
  if (!/^[0-9a-f]{64}$/i.test(p.signature) || !sameText(p.signature.toLowerCase(), want)) return 'signature';
  return null;
}

/** 메시지 하나의 모양 문제(없으면 null) */
function messageProblem(msg) {
  if (!msg || typeof msg !== 'object') return '메시지가 객체가 아니다';
  if (typeof msg.to !== 'string' || !/^0\d{8,10}$/.test(msg.to)) return 'to는 국내 표기 숫자여야 한다';
  if (typeof msg.from !== 'string' || !/^0\d{7,10}$/.test(msg.from)) return 'from은 등록 발신번호 숫자여야 한다';
  if (msg.kakaoOptions === undefined && (typeof msg.text !== 'string' || msg.text === '')) return 'text가 없다';
  if (msg.kakaoOptions !== undefined && msg.text !== undefined) return '알림톡에는 text를 넣지 않는다';
  if (msg.country !== undefined && String(msg.country) !== '82') return 'country는 82만 받는다';
  if (msg.kakaoOptions !== undefined) {
    const k = msg.kakaoOptions;
    if (!k || typeof k !== 'object') return 'kakaoOptions가 객체가 아니다';
    if (typeof k.pfId !== 'string' || k.pfId === '') return 'kakaoOptions.pfId가 없다';
    if (typeof k.templateId !== 'string' || k.templateId === '') return 'kakaoOptions.templateId가 없다';
    if (k.variables !== undefined && (typeof k.variables !== 'object' || k.variables === null || Array.isArray(k.variables))) return 'kakaoOptions.variables가 객체가 아니다';
    if (Object.entries(k.variables ?? {}).some(([name, v]) => !/^#\{.+\}$/.test(name) || typeof v !== 'string')) return 'kakaoOptions.variables는 #{이름}: 글자 꼴이어야 한다';
    if (k.disableSms !== undefined && typeof k.disableSms !== 'boolean') return 'kakaoOptions.disableSms가 참/거짓이 아니다';
  }
  return null;
}

const json = (status, body) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });

/**
 * 흉내 서버의 처리 몸통(소켓 없이 부를 수 있다). handle({ method, url, headers, body })는 { status, headers, body(글) }를 준다.
 * @param {{ apiKey: string, apiSecret: string, webhookKeyHex: string, reportUrl: string, mode?: string, reportDelayMs?: number, now?: () => number,
 *           post?: (url: string, init: { method: 'POST', headers: Record<string, string>, body: string }) => Promise<{ status: number, text(): Promise<string> }>,
 *           extraRoute?: (req: { method: string, url: URL, body?: Buffer | string }) => { status: number, body: unknown } | undefined,
 *           fallbackLastDigits?: string, faults?: readonly { kind: string, fromMs: number, untilMs: number }[], manualReports?: boolean }} o
 */
export function createSolapiSim(o) {
  for (const k of ['apiKey', 'apiSecret', 'webhookKeyHex', 'reportUrl']) {
    if (typeof o?.[k] !== 'string' || o[k] === '') throw new Error(`Solapi 흉내 설정 ${k}가 없다`);
  }
  // 값은 싣지 않는다. 원래 비밀을 잘못 넣으면 여기서 드러난다
  if (!WEBHOOK_KEY_HEX_RE.test(o.webhookKeyHex)) throw new Error('Solapi 흉내 설정 webhookKeyHex는 원래 비밀이 아니라 SHA1(secret)의 소문자 hex 40자여야 한다(notify §4.9.3)');
  const mode = o.mode ?? 'fallback-sms';
  if (!SOLAPI_SIM_MODES.includes(mode)) throw new Error(`알 수 없는 Solapi 흉내 모드 '${mode}'(있는 것: ${SOLAPI_SIM_MODES.join('·')})`);
  const fallbackLastDigits = o.fallbackLastDigits ?? SOLAPI_SIM_DEFAULT_FALLBACK_LAST_DIGITS;
  if (typeof fallbackLastDigits !== 'string' || !/^[0-9]{0,10}$/.test(fallbackLastDigits) || new Set(fallbackLastDigits).size !== fallbackLastDigits.length) {
    throw new Error('Solapi 흉내 설정 fallbackLastDigits는 겹치지 않는 숫자 0~10개여야 한다');
  }
  const faults = (o.faults ?? []).map((f) => {
    if (!f || !Object.hasOwn(SOLAPI_SIM_FAULTS, f.kind)) throw new Error(`알 수 없는 Solapi 흉내 고장 '${f?.kind}'(있는 것: ${Object.keys(SOLAPI_SIM_FAULTS).join('·')})`);
    if (!Number.isFinite(f.fromMs) || !Number.isFinite(f.untilMs) || f.untilMs <= f.fromMs) throw new Error('Solapi 흉내 고장 창은 fromMs < untilMs인 수여야 한다');
    return { kind: f.kind, fromMs: f.fromMs, untilMs: f.untilMs };
  });
  const manualReports = o.manualReports === true;
  const now = o.now ?? Date.now;
  const delayMs = o.reportDelayMs ?? DEFAULT_REPORT_DELAY_MS;
  const post = o.post ?? ((url, init) => fetch(url, init));
  /** 받은 메시지(요청 원문 칸과 접수 응답) */
  const messages = [];
  /** 인증·모양으로 거절한 요청(까닭만) */
  const rejected = [];
  /** 보낸 보고(첫 보고·다시 보냄)와 core 응답 상태 */
  const reports = [];
  /** messageId → 첫 보고 원문(다시 보낼 때 같은 바이트를 쓴다) */
  const rawReports = new Map();
  const pending = new Set();
  /** manualReports일 때 아직 보내지 않은 보고(접수 차례) */
  const queued = [];
  let seq = 0;
  const newId = (prefix) => {
    seq += 1;
    return `${prefix}${now().toString(36)}${seq.toString(36).padStart(4, '0')}${randomBytes(5).toString('hex')}`.toUpperCase();
  };

  function reportRowOf(message) {
    const k = message.kakaoOptions;
    let type;
    let statusCode;
    if (k) {
      // by-last-digit: 끝자리가 대체 끝자리면 fallback-sms, 아니면 alimtalk-ok와 같다
      const effective = mode === 'by-last-digit' ? (fallbackLastDigits.includes(message.to.slice(-1)) ? 'fallback-sms' : 'alimtalk-ok') : mode;
      if (effective === 'alimtalk-ok') [type, statusCode] = ['ATA', '4000'];
      else if (effective === 'fallback-sms' && k.disableSms !== true) [type, statusCode] = ['LMS', '4000'];
      else [type, statusCode] = ['ATA', '5000'];
    } else {
      [type, statusCode] = [textTypeOf(message.text), mode === 'reject' ? '5000' : '4000'];
    }
    return { messageId: message.messageId, groupId: message.groupId, type, statusCode, to: message.to, from: message.from, country: '82', dateProcessed: new Date(now()).toISOString() };
  }

  /** 보고 원문 하나를 지금 시각으로 서명해 보낸다. 결과를 reports에 남긴다 */
  async function sendReport(messageId, raw, attempt) {
    const row = JSON.parse(raw)[0];
    const tSec = Math.floor(now() / 1000);
    const record = { messageId, attempt, type: row.type, statusCode: row.statusCode, to: row.to, sentAt: new Date(now()).toISOString(), coreStatus: null, coreBody: '', error: null };
    try {
      const res = await post(o.reportUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-solapi-event-name': 'SINGLE-REPORT', 'x-solapi-signature': signSolapiReport(Buffer.from(raw, 'utf8'), o.webhookKeyHex, tSec) },
        body: raw,
      });
      record.coreStatus = res.status;
      record.coreBody = String(await res.text()).slice(0, 300);
    } catch (e) {
      record.error = String(e?.message ?? e).slice(0, 300);
    }
    reports.push(record);
    return record;
  }

  function scheduleReport(message) {
    const raw = JSON.stringify([reportRowOf(message)]);
    rawReports.set(message.messageId, raw);
    if (manualReports) {
      queued.push({ messageId: message.messageId, raw });
      return;
    }
    const p = new Promise((resolve) => {
      setTimeout(() => {
        sendReport(message.messageId, raw, 'first').finally(resolve);
      }, delayMs);
    });
    pending.add(p);
    p.finally(() => pending.delete(p));
  }

  /** 지금 시각에 열린 고장 창(없으면 undefined) */
  const faultAt = (kind, at) => faults.find((f) => f.kind === kind && f.fromMs <= at && at < f.untilMs);

  function send(req) {
    // 허용 IP 거절은 계정 인증보다 앞에서 난다(문자 발송 권한 키의 공인 IP 허용 목록, notify §4.4)
    if (faultAt('ip-denied', now())) {
      rejected.push({ at: new Date(now()).toISOString(), status: SOLAPI_SIM_FAULTS['ip-denied'], reason: 'ip-denied' });
      return json(SOLAPI_SIM_FAULTS['ip-denied'], { errorCode: 'Forbidden', errorMessage: '허용되지 않은 IP에서 보낸 요청입니다' });
    }
    const problem = authProblem(req.headers?.authorization, o, now());
    if (problem) {
      rejected.push({ at: new Date(now()).toISOString(), status: 401, reason: problem });
      return json(401, { errorCode: 'InvalidAuthorization', errorMessage: `인증 머리가 맞지 않습니다(${problem})` });
    }
    let parsed;
    try {
      parsed = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body ?? ''));
    } catch {
      rejected.push({ at: new Date(now()).toISOString(), status: 400, reason: 'json' });
      return json(400, { errorCode: 'ValidationError', errorMessage: '본문이 JSON이 아닙니다' });
    }
    const list = parsed?.messages;
    if (!Array.isArray(list) || list.length === 0) {
      rejected.push({ at: new Date(now()).toISOString(), status: 400, reason: 'messages' });
      return json(400, { errorCode: 'ValidationError', errorMessage: 'messages 배열이 없습니다' });
    }
    for (const msg of list) {
      const bad = messageProblem(msg);
      if (bad) {
        rejected.push({ at: new Date(now()).toISOString(), status: 400, reason: bad });
        return json(400, { errorCode: 'ValidationError', errorMessage: bad });
      }
    }
    // 일일 한도는 인증된 계정의 요청을 접수하지 않는다(기록·보고 없음)
    if (faultAt('daily-limit', now())) {
      rejected.push({ at: new Date(now()).toISOString(), status: SOLAPI_SIM_FAULTS['daily-limit'], reason: 'daily-limit' });
      return json(SOLAPI_SIM_FAULTS['daily-limit'], { errorCode: 'TooManyRequests', errorMessage: '일일 발송 한도를 넘었습니다' });
    }
    const groupId = newId('G4V');
    const accepted = list.map((msg) => {
      const message = {
        messageId: newId('M4V'),
        groupId,
        receivedAt: new Date(now()).toISOString(),
        to: msg.to,
        from: msg.from,
        country: msg.country === undefined ? undefined : String(msg.country),
        ...(msg.text === undefined ? {} : { text: msg.text }),
        type: msg.kakaoOptions ? 'ATA' : textTypeOf(msg.text),
        ...(msg.kakaoOptions ? { kakaoOptions: structuredClone(msg.kakaoOptions) } : {}),
      };
      messages.push(message);
      scheduleReport(message);
      return message;
    });
    return json(200, {
      groupInfo: { groupId, count: { total: accepted.length, registeredSuccess: accepted.length, registeredFailed: 0 } },
      failedMessageList: [],
      ...(parsed.showMessageList === true ? { messageList: accepted.map((m) => ({ messageId: m.messageId, statusCode: '2000', statusMessage: '정상 접수' })) } : {}),
    });
  }

  async function handle(req) {
    const url = new URL(req.url ?? '/', 'http://solapi-sim.local');
    const method = String(req.method ?? 'GET').toUpperCase();
    const extra = o.extraRoute?.({ method, url, body: req.body });
    if (extra) {
      const problem = authProblem(req.headers?.authorization, o, now());
      return problem ? json(401, { errorCode: 'InvalidAuthorization', errorMessage: `인증 머리가 맞지 않습니다(${problem})` }) : json(extra.status, extra.body);
    }
    if (method === 'POST' && url.pathname === SOLAPI_SIM_SEND_PATH) return send(req);
    if (method === 'GET' && url.pathname === '/__sim/health') return json(200, { ok: true, mode });
    if (method === 'GET' && url.pathname === '/__sim/messages') return json(200, { mode, messages, rejected });
    if (method === 'GET' && url.pathname === '/__sim/reports') return json(200, { reports });
    const resend = /^\/__sim\/reports\/([A-Za-z0-9_-]{1,80})\/resend$/.exec(url.pathname);
    if (method === 'POST' && resend) {
      const raw = rawReports.get(resend[1]);
      if (!raw) return json(404, { error: `보고가 없는 메시지다: ${resend[1]}` });
      const r = await sendReport(resend[1], raw, 'resend');
      return json(200, { messageId: resend[1], coreStatus: r.coreStatus, error: r.error });
    }
    return json(404, { error: `없는 경로: ${method} ${url.pathname}` });
  }

  /** 예약된 보고를 모두 보낼 때까지 기다린다(시험이 조건으로 기다릴 때 쓴다) */
  async function settled() {
    while (pending.size > 0) await Promise.all([...pending]);
  }

  /** manualReports일 때 쌓인 보고를 접수 차례대로 지금 시각으로 서명해 하나씩 보낸다. 보낸 기록을 돌려준다 */
  async function flushReports() {
    const out = [];
    while (queued.length > 0) {
      const next = queued.shift();
      out.push(await sendReport(next.messageId, next.raw, 'first'));
    }
    return out;
  }

  return { mode, handle, settled, flushReports, messages, rejected, reports };
}

/** HTTP로 띄운다. 본문은 256KiB까지 받는다. 반환 { server, sim, port, url, close() } */
export async function startSolapiSim(o) {
  const sim = createSolapiSim(o);
  const server = createServer((req, res) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) tooLarge = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      const done = (r) => {
        res.writeHead(r.status, r.headers);
        res.end(r.body);
      };
      if (tooLarge) return done(json(413, { error: '본문이 너무 큽니다' }));
      sim.handle({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }).then(done, (e) => done(json(500, { error: String(e?.message ?? e) })));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? 0, o.host ?? '127.0.0.1', resolve);
  });
  const port = server.address().port;
  return {
    server,
    sim,
    port,
    url: `http://${o.host && o.host !== '0.0.0.0' ? o.host : '127.0.0.1'}:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** 파드 환경 값에서 설정을 읽는다 */
export function solapiSimOptionsFromEnv(env = process.env) {
  const delay = env.SOLAPI_SIM_REPORT_DELAY_MS === undefined ? DEFAULT_REPORT_DELAY_MS : Number(env.SOLAPI_SIM_REPORT_DELAY_MS);
  if (!Number.isInteger(delay) || delay < 0) throw new Error('SOLAPI_SIM_REPORT_DELAY_MS는 0 이상 정수여야 한다');
  return {
    apiKey: env.SOLAPI_SIM_API_KEY ?? '',
    apiSecret: env.SOLAPI_SIM_API_SECRET ?? '',
    webhookKeyHex: env.SOLAPI_SIM_WEBHOOK_KEY_HEX ?? '',
    reportUrl: env.SOLAPI_SIM_REPORT_URL ?? '',
    mode: env.SOLAPI_SIM_MODE || 'fallback-sms',
    ...(env.SOLAPI_SIM_FALLBACK_LAST_DIGITS !== undefined ? { fallbackLastDigits: env.SOLAPI_SIM_FALLBACK_LAST_DIGITS } : {}),
    reportDelayMs: delay,
    port: Number(env.PORT || 8080),
    host: '0.0.0.0',
  };
}

/** 직접 실행인가(ConfigMap 파일은 심볼릭 링크라 실제 경로로 견준다) */
function isMain() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const opts = solapiSimOptionsFromEnv();
  const running = await startSolapiSim(opts);
  console.log(JSON.stringify({ kind: 'solapi-sim-started', port: running.port, mode: running.sim.mode, reportDelayMs: opts.reportDelayMs }));
  process.once('SIGTERM', () => {
    void running.close().then(() => process.exit(0));
  });
}
