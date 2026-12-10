// gw-fan 좌석 델타 WebSocket 핸드셰이크 확인 kind 시험(BUILD_ORDER HOT-415, 기능 F-09-9 계획 §4.2·§5.2, 시험 S-T44 ①~⑤, docs/security/asvs/seat-hold.md 4.4.2·4.4.3).
// 정본: docs/features/seat-hold.md S-T44 행·§7, docs/infra.md §4.1 '입장 토큰 확인'(차례 ①~⑧, 401 본문)과 그 아래 '좌석 델타 WebSocket'(ⓐ Origin 403 → ⓑ 팬 토큰 typ →
// ⓒ 하위 프로토콜의 입장 토큰 401, ⑨ 회차는 보지 않음), docs/frontend.md §4.4.1(하위 프로토콜 peaket.seats.v1, peaket.auth.<토큰>), ADR-0429 결정 2~6.
// 값(출처·하위 프로토콜·앞말·401 본문·WWW-Authenticate·403 본문·typ·aud·발급자·쿠키·스코프)은 정본에서 그대로 적는다(Lua·cluster.mjs·정의에서 가져오지 않는다).
// '대역 백엔드에 닿지 않음'은 101이 아니고 대역이 101에 싣는 x-e2e-echo 머리도 대역 JSON 본문도 없음으로 본다(대역 약속은 tools/local/gateway-echo.mjs 머리 주석).
// 거절·통과가 있었다는 것과 그 줄에 토큰 글이 없다는 것은 접근 로그의 그 경로 줄로 본다(줄은 연결이 끝날 때 남는다. 손님은 101을 받자마자 닫는다).
// 실행(저장소 뿌리, Docker 차례 잠금을 잡고): PEAKET_GATEWAY_BASE_PORT=<시작 포트> PEAKET_CLUSTER=<이름> node tools/local/cluster.mjs up →
//   PEAKET_CLUSTER=<이름> node tools/local/cluster.mjs gateways → PEAKET_CLUSTER=<이름> node --test tools/local/e2e/gateway-seats-stream.e2e.mjs
//   (PEAKET_CLUSTER는 같은 값. exp 경계 시험이 kind 노드 시계를 docker exec로 읽는다)
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { CLUSTER } from '../cluster.mjs';
import { accessLog, accessToken, admissionToken, echoed, edge, loadContract, upgrade, upgradeEchoed, waitLogLine } from './gateway-client.mjs';

// ---- 정본 값 ----
/** 팬 화면 출처(ADR-0429 결정 3 wsOrigin, ASVS seat-hold 4.4.2) */
const WWW = 'https://www.peaket.example';
const PARTNER = 'https://partner.peaket.example';
/** 하위 프로토콜(docs/frontend.md §4.4.1) */
const SEATS_PROTOCOL = 'peaket.seats.v1';
const AUTH_PREFIX = 'peaket.auth.';
/** 입장 토큰 거절(docs/infra.md §4.1 '입장 토큰 확인': purchase-svc와 같은 본문) */
const INVALID_BODY = { type: 'https://peaket.example/problems/admission-token-invalid', title: '입장 확인이 끝났습니다', status: 401 };
const INVALID_CHALLENGE = 'Cookie realm="peaket"';
/** 게이트웨이 403(docs/infra.md §4.1 '게이트웨이 오류의 Problem') */
const FORBIDDEN_BODY = { type: 'about:blank', title: 'Forbidden', status: 403 };
const ISSUER = 'https://queue.peaket.example';
/** 팬 액세스 쿠키와 구매 경로 스코프(docs/infra.md §4.1 '토큰 확인과 인가', authz-matrix '구매 경로') */
const FAN_COOKIE = '__Secure-peaket_at';
const BUY_SCOPE = 'ticket:buy';
/** RFC 6455 §1.3 */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const RUN = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const EVENT = `e2e-ws-${RUN}`;
let c;
let n = 0;
const nextSub = () => `ws-${RUN}-${++n}`;
const nextIp = () => `203.0.113.${1 + (n++ % 250)}`;
const streamPath = (event) => `/v1/events/${event}/seats/stream`;

before(() => {
  c = loadContract();
});

/** 입장 토큰 시험 키가 있는 접속 정보인지(BAT-057 뒤) 보고 발급자가 정본 값인지 본다 */
function admissionReady() {
  assert.ok(c.admission, '접속 정보에 admission 칸이 없다(입장 토큰 시험 키, BAT-057): node tools/local/cluster.mjs gateways를 다시 돌린다');
  assert.equal(c.admission.issuer, ISSUER, '접속 정보의 입장 토큰 발급자');
}
/** 그 회차의 맞는 입장 토큰(지금 키). o로 키·클레임·머리를 바꾼다 */
function admission(event, o = {}) {
  admissionReady();
  return admissionToken(c, { event, sub: `acct-${RUN}`, ...o });
}

/**
 * 좌석 델타 핸드셰이크 하나. 기본은 맞는 것: Origin www, 팬 토큰(ticket:buy) 쿠키, 하위 프로토콜 `peaket.seats.v1, peaket.auth.<그 회차의 입장 토큰>`.
 * adm을 주면 그 토큰을 하위 프로토콜에 싣고, protocol을 주면 하위 프로토콜 머리 값을 통째로 그것으로 한다(배열이면 여러 줄).
 * origin·protocol이 null이면 그 머리를 보내지 않는다. fan: 'cookie'·'bearer'·'none'·{ scope }(그 스코프의 쿠키 토큰)
 */
async function connect(event, { origin = WWW, fan = 'cookie', protocol, adm, extra = {} } = {}) {
  const sub = nextSub();
  const t = adm ?? (protocol === undefined ? admission(event) : undefined);
  const proto = protocol === null ? undefined : protocol !== undefined ? protocol : `${SEATS_PROTOCOL}, ${AUTH_PREFIX}${t}`;
  const fanHeaders =
    fan === 'none'
      ? {}
      : fan === 'bearer'
        ? { authorization: `Bearer ${accessToken(c, 'gw-fan', sub, { scope: BUY_SCOPE })}` }
        : { cookie: `${FAN_COOKIE}=${accessToken(c, 'gw-fan', sub, { scope: typeof fan === 'object' ? fan.scope : BUY_SCOPE })}` };
  const headers = edge(c, nextIp(), { origin: origin === null ? undefined : origin, 'sec-websocket-protocol': proto, ...fanHeaders, ...extra });
  const res = await upgrade(c, 'api', { path: streamPath(event), headers });
  return { res, sub, token: t, proto };
}

const isEchoBody = (r) => {
  try {
    echoed(r);
    return true;
  } catch {
    return false;
  }
};
/** 대역에 닿지 않았다: 101이 아니고, 대역의 x-e2e-echo 머리도 대역 JSON 본문도 없다 */
function assertNotReached(r, label) {
  assert.notEqual(r.status, 101, `${label}: 101로 맺어졌다`);
  assert.equal(r.headers['x-e2e-echo'], undefined, `${label}: 대역 백엔드가 맺었다`);
  assert.ok(!isEchoBody(r), `${label}: 대역 백엔드에 닿았다 ${r.text.slice(0, 160)}`);
}
/** 401 admission-token-invalid(정본 본문·WWW-Authenticate)이고 대역에 닿지 않았다 */
function assertInvalid(r, label) {
  assert.equal(r.status, 401, `${label}: 상태 ${r.status} ${r.text.slice(0, 160)}`);
  assertNotReached(r, label);
  assert.match(String(r.headers['content-type'] ?? ''), /^application\/problem\+json\b/, `${label}: 형식`);
  assert.deepEqual(JSON.parse(r.text), INVALID_BODY, `${label}: 본문`);
  assert.equal(r.headers['www-authenticate'], INVALID_CHALLENGE, `${label}: WWW-Authenticate`);
}
/** 403 about:blank이고 대역에 닿지 않았다 */
function assertForbidden(r, label) {
  assert.equal(r.status, 403, `${label}: 상태 ${r.status} ${r.text.slice(0, 160)}`);
  assertNotReached(r, label);
  assert.match(String(r.headers['content-type'] ?? ''), /^application\/problem\+json\b/, `${label}: 형식`);
  assert.deepEqual(JSON.parse(r.text), FORBIDDEN_BODY, `${label}: 본문`);
}
/** 101로 맺어졌고 대역이 받은 하위 프로토콜·경로가 보낸 그대로다. 대역이 받은 요청을 돌려준다 */
function assertOpened(r, { proto, event }, label) {
  assert.equal(r.status, 101, `${label}: 상태 ${r.status} ${r.text.slice(0, 160)}`);
  const got = upgradeEchoed(r);
  assert.equal(got.method, 'GET', `${label}: 대역이 받은 메서드`);
  assert.equal(got.path, streamPath(event), `${label}: 대역이 받은 경로`);
  assert.equal(got.headers['sec-websocket-protocol'], Array.isArray(proto) ? proto.join(', ') : proto, `${label}: 대역이 받은 Sec-WebSocket-Protocol(바꾸지 않고 넘긴다)`);
  return got;
}
/** 서명 마디의 한 글자를 바꾼다 */
const flipSignature = (t) => {
  const [h, p, s] = t.split('.');
  const i = 10;
  return `${h}.${p}.${s.slice(0, i)}${s[i] === 'A' ? 'B' : 'A'}${s.slice(i + 1)}`;
};
/**
 * 값 하나가 든 접근 로그 줄이 count개 이상 보일 때까지 기다려 모두 돌려준다(조건으로 기다린다. 줄은 연결이 끝날 때 몇 초 늦게 남으므로,
 * 첫 줄에서 멈추면 늦은 줄이 검사를 빠져나간다, 리뷰 RV-08)
 */
async function waitLogLines(gw, marker, count, { timeoutMs = 30_000 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const lines = (await accessLog(c, gw)).filter((l) => Object.values(l).some((v) => typeof v === 'string' && v.includes(marker)));
    if (lines.length >= count) return lines;
    if (Date.now() > until) throw new Error(`${gw}: ${marker}가 든 접근 로그 줄이 ${timeoutMs}ms 안에 ${count}개가 되지 않았다(${lines.length}개)`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
/** 접근 로그 줄에 그 토큰의 글(통째·서명 마디·본문 마디)과 하위 프로토콜 앞말이 없다 */
function assertNoTokenInLine(line, token, label) {
  const text = JSON.stringify(line);
  const [, payload, signature] = token.split('.');
  assert.ok(!text.includes(token), `${label}: 접근 로그 줄에 입장 토큰이 있다`);
  assert.ok(!text.includes(payload), `${label}: 접근 로그 줄에 입장 토큰 본문 마디가 있다`);
  assert.ok(!text.includes(signature), `${label}: 접근 로그 줄에 입장 토큰 서명 마디가 있다`);
  assert.ok(!text.includes(AUTH_PREFIX), `${label}: 접근 로그 줄에 ${AUTH_PREFIX}가 있다`);
}

// ===================== ① 맞는 핸드셰이크 =====================

test('S-T44 ① 맞는 팬 토큰(ticket:buy 쿠키)·하위 프로토콜 입장 토큰·Origin www면 101이고, 대역이 받은 Sec-WebSocket-Protocol이 보낸 값 그대로이며 그 접근 로그 줄(101)에 입장 토큰 글이 없다', async () => {
  const E = `${EVENT}-1`;
  const { res, sub, token, proto } = await connect(E);
  const got = assertOpened(res, { proto, event: E }, '쿠키 팬 토큰');
  // 101 머리: 대역이 고른 하위 프로토콜과 키에 맞는 Accept가 게이트웨이를 그대로 지난다(RFC 6455 §4.2.2)
  assert.equal(res.headers['sec-websocket-protocol'], SEATS_PROTOCOL, '101의 Sec-WebSocket-Protocol');
  assert.equal(res.headers['sec-websocket-accept'], createHash('sha1').update(`${res.key}${WS_GUID}`).digest('base64'), '101의 Sec-WebSocket-Accept');
  // 팬 토큰을 확인한 클레임이 내부 신원 머리로 넘어가고, 라우트 머리 고치기가 닿는다(그 라우트가 넘겼다)
  assert.equal(got.headers['x-user-id'], sub, '대역이 받은 X-User-Id(팬 토큰 sub)');
  assert.equal(got.headers['x-peaket-app'], 'web', '대역이 받은 x-peaket-app');
  assert.equal(got.headers.origin, WWW, '대역이 받은 Origin(realtime-gw가 다시 본다)');
  // 접근 로그: 그 경로의 101 줄이 있고 줄에 입장 토큰 글이 없다
  const lines = await waitLogLine(c, 'gw-fan', streamPath(E));
  const opened = lines.filter((l) => String(l.status) === '101');
  assert.ok(opened.length > 0, `접근 로그의 101 줄: ${JSON.stringify(lines.map((l) => l.status))}`);
  for (const l of lines) assertNoTokenInLine(l, token, '101 줄');
});

test('S-T44 ① 팬 토큰을 Bearer로 실어도 101이고, 하위 프로토콜이 두 머리 줄로 오거나 값 앞뒤에 빈칸·탭이 있거나 입장 토큰 값이 앞에 와도 101로 넘긴다(값은 바꾸지 않는다)', async () => {
  const E = `${EVENT}-1b`;
  const t = admission(E);
  {
    const { res, proto } = await connect(E, { fan: 'bearer' });
    assertOpened(res, { proto, event: E }, 'Bearer 팬 토큰');
  }
  for (const [protocol, label] of [
    [[SEATS_PROTOCOL, `${AUTH_PREFIX}${t}`], '두 머리 줄'],
    [`${SEATS_PROTOCOL},\t${AUTH_PREFIX}${t}\t`, '탭'],
    [`${SEATS_PROTOCOL} ,  ${AUTH_PREFIX}${t} `, '빈칸'],
    [`${AUTH_PREFIX}${t}, ${SEATS_PROTOCOL}`, '입장 토큰 값이 앞'],
  ]) {
    const { res } = await connect(E, { protocol });
    assert.equal(res.status, 101, `${label}: 상태 ${res.status} ${res.text.slice(0, 160)}`);
    const got = upgradeEchoed(res);
    assert.ok(got.headers['sec-websocket-protocol'].includes(`${AUTH_PREFIX}${t}`), `${label}: 대역이 받은 하위 프로토콜에 입장 토큰 값이 그대로 없다`);
  }
});

// ===================== ② Origin =====================

test('S-T44 ② [ASVS v5.0.0-4.4.2] Origin 없음·partner·끝 빗금·http·남의 사이트·null·Origin 둘(같은 값 둘, www와 partner)이면 403이고 대역에 닿지 않는다', async () => {
  const E = `${EVENT}-2`;
  admissionReady();
  for (const [origin, label] of [
    [null, 'Origin 없음'],
    [PARTNER, 'partner 출처'],
    [`${WWW}/`, '끝 빗금을 단 화면 출처'],
    [WWW.replace('https:', 'http:'), 'http 화면 출처'],
    ['https://evil.example', '남의 사이트'],
    ['null', 'null'],
    ['', '빈 값'],
    [[WWW, WWW], 'Origin 둘(같은 값)'],
    [[WWW, PARTNER], 'Origin 둘(www와 partner)'],
  ])
    assertForbidden((await connect(E, { origin })).res, label);
  // 차례: Origin(403)이 입장 토큰·팬 토큰보다 먼저다(ADR-0429 결정 3)
  assertForbidden((await connect(E, { origin: PARTNER, protocol: SEATS_PROTOCOL })).res, 'partner 출처 + 입장 토큰 없음');
  assertForbidden((await connect(E, { origin: null, protocol: SEATS_PROTOCOL, fan: 'none' })).res, 'Origin·입장 토큰·팬 토큰 모두 없음');
  // 거절은 접근 로그에 403 줄로 남는다
  const lines = await waitLogLine(c, 'gw-fan', streamPath(E));
  assert.ok(lines.some((l) => String(l.status) === '403'), `접근 로그의 403 줄: ${JSON.stringify(lines.map((l) => l.status))}`);
  assert.ok(!lines.some((l) => String(l.status) === '101'), '거절한 회차 경로에 101 줄이 있다');
});

// ===================== ③ 입장 토큰 =====================

test('S-T44 ③ [ASVS v5.0.0-4.4.3] 입장 토큰 없음·하위 프로토콜 머리 없음·peaket.auth. 값 둘·빈 토큰·서명 한 글자 바꿈·typ at+jwt·aud fan·다른 iss·끝 시각이 지난 옛 키·X-Admission-Token에만 실음은 401 admission-token-invalid이고 대역에 닿지 않으며, 그 접근 로그 줄에 토큰 글이 없다', async () => {
  const E = `${EVENT}-3`;
  const good = admission(E);
  const cases = [
    [{ protocol: SEATS_PROTOCOL }, '입장 토큰 없음'],
    [{ protocol: null }, '하위 프로토콜 머리 없음'],
    [{ protocol: `${SEATS_PROTOCOL}, ${AUTH_PREFIX}${good}, ${AUTH_PREFIX}${good}` }, 'peaket.auth. 값 둘(같은 맞는 토큰)'],
    [{ protocol: [`${SEATS_PROTOCOL}, ${AUTH_PREFIX}${good}`, `${AUTH_PREFIX}${admission(E)}`] }, 'peaket.auth. 값 둘(두 머리 줄)'],
    [{ protocol: `${SEATS_PROTOCOL}, ${AUTH_PREFIX}` }, '빈 토큰'],
    [{ adm: flipSignature(good) }, '서명 한 글자 바꿈'],
    [{ adm: admission(E, { header: { typ: 'at+jwt' } }) }, 'typ at+jwt'],
    [{ adm: admission(E, { claims: { aud: 'fan' } }) }, 'aud fan'],
    [{ adm: admission(E, { claims: { iss: c.issuer } }) }, '다른 iss(identity 발급자)'],
    [{ adm: admission(E, { key: 'expired' }) }, '끝 시각이 지난 옛 키'],
    [{ protocol: SEATS_PROTOCOL, extra: { 'x-admission-token': good } }, 'X-Admission-Token에만 맞는 토큰'],
  ];
  /** 이 시험이 실어 보낸 입장 토큰 전부(하위 프로토콜의 peaket.auth. 값과 X-Admission-Token) */
  const sent = new Set();
  for (const [o, label] of cases) {
    const r = await connect(E, o);
    for (const p of [r.proto].flat()) for (const m of String(p ?? '').matchAll(/peaket\.auth\.([^,\s]+)/g)) if (m[1].split('.').length === 3) sent.add(m[1]);
    if (typeof o.extra?.['x-admission-token'] === 'string') sent.add(o.extra['x-admission-token']);
    assertInvalid(r.res, label);
  }
  // 대조군: 같은 회차·같은 손님 꼴의 맞는 토큰은 101(위 401이 토큰 탓이다)
  const ok = await connect(E, { adm: good });
  assertOpened(ok.res, { proto: ok.proto, event: E }, '대조군');
  sent.add(good);
  assert.ok(sent.size >= 7, `실어 보낸 토큰을 ${sent.size}개만 모았다`);
  // 접근 로그: 연결마다 한 줄(401 열한 개 + 대조군 101 하나)이 모두 남을 때까지 기다린 뒤, 모든 줄에 실어 보낸 토큰 글이 없다(늦게 남는 줄이 검사를 빠져나가지 않게, 리뷰 RV-08)
  const lines = await waitLogLines('gw-fan', streamPath(E), cases.length + 1);
  assert.deepEqual(
    lines.map((l) => String(l.status)).sort(),
    [...Array(cases.length).fill('401'), '101'].sort(),
    '접근 로그 줄의 상태(연결마다 한 줄)',
  );
  for (const l of lines) for (const t of sent) assertNoTokenInLine(l, t, `${l.status} 줄`);
});

/** kind 노드 시계 − 이 PC 시계(밀리초)와 그 불확실성. 프록시는 노드와 같은 시계를 쓴다(docker exec 왕복의 가운데로 잰다, 세 번 가운데 왕복이 가장 짧은 것) */
function nodeClockOffset() {
  let best;
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    const out = execFileSync('docker', ['exec', `${CLUSTER}-control-plane`, 'date', '+%s%3N'], { encoding: 'utf8' }).trim();
    const t1 = Date.now();
    const m = { offset: Number(out) - (t0 + t1) / 2, half: (t1 - t0) / 2 };
    assert.ok(Number.isFinite(m.offset), `노드 시계를 읽지 못했다: ${out}`);
    if (!best || m.half < best.half) best = m;
  }
  return best;
}
/** 게이트웨이 시계로 한 초의 가운데(400~600ms)가 될 때까지 기다리고 그 초(S)를 돌려준다(조건으로 기다린다) */
async function midSecond(offset) {
  for (;;) {
    const g = Date.now() + offset;
    const frac = ((g % 1000) + 1000) % 1000;
    if (frac >= 400 && frac <= 600) return Math.floor(g / 1000);
    await new Promise((r) => setTimeout(r, frac < 400 ? 400 - frac : 1400 - frac));
  }
}

test('S-T44 ③ [ASVS v5.0.0-4.4.3] 입장 토큰 exp가 지금의 초면 401, 다음 초면 101이다(게이트웨이 시계로 한 초의 가운데에 보낸다)', async () => {
  const E = `${EVENT}-3e`;
  admissionReady();
  const { offset, half } = nodeClockOffset();
  // 가운데(±100ms)를 고르므로 시계 차 측정이 ±300ms 안이어야 경계를 바르게 본다
  assert.ok(half <= 300, `노드 시계 차를 ${half}ms 오차로만 쟀다(docker exec가 느리다)`);
  {
    const S = await midSecond(offset);
    const { res } = await connect(E, { adm: admission(E, { claims: { iat: S - 60, exp: S } }) });
    assertInvalid(res, 'exp = 지금의 초');
  }
  {
    const S = await midSecond(offset);
    const r = await connect(E, { adm: admission(E, { claims: { iat: S - 60, exp: S + 1 } }) });
    assertOpened(r.res, { proto: r.proto, event: E }, 'exp = 다음 초');
  }
});

// ===================== ④ 팬 토큰·ticket:buy =====================

test('S-T44 ④ 팬 토큰이 없으면 401, ticket:buy가 없는 팬 토큰(빈 스코프·다른 스코프)이면 403이고 대역에 닿지 않는다(입장 토큰·Origin은 맞다)', async () => {
  const E = `${EVENT}-4`;
  admissionReady();
  {
    const { res } = await connect(E, { fan: 'none' });
    assert.equal(res.status, 401, `팬 토큰 없음: 상태 ${res.status} ${res.text.slice(0, 160)}`);
    assertNotReached(res, '팬 토큰 없음');
  }
  for (const scope of ['', 'ticket:read']) assertForbidden((await connect(E, { fan: { scope } })).res, `스코프 ${JSON.stringify(scope)}`);
  const lines = await waitLogLine(c, 'gw-fan', streamPath(E));
  assert.ok(!lines.some((l) => String(l.status) === '101'), '거절한 회차 경로에 101 줄이 있다');
});

// ===================== ⑤ 회차 대조는 realtime-gw 몫 =====================

test('S-T44 ⑤ 주소의 회차와 입장 토큰 event가 달라도 게이트웨이는 막지 않고 101로 넘긴다(회차 대조는 realtime-gw가 맺은 뒤 4403으로 한다)', async () => {
  const A = `${EVENT}-5a`;
  const B = `${EVENT}-5b`;
  const tB = admission(B);
  const r = await connect(A, { adm: tB });
  const got = assertOpened(r.res, { proto: r.proto, event: A }, '주소 A + 토큰 event B');
  assert.ok(got.headers['sec-websocket-protocol'].endsWith(`${AUTH_PREFIX}${tB}`), '대역이 받은 하위 프로토콜에 토큰 B가 그대로 없다');
  // 앞부분만 같은 회차(e…5a와 e…5a0)도 넘긴다(⑨를 하지 않는다)
  const r2 = await connect(`${A}0`, { adm: admission(A) });
  assertOpened(r2.res, { proto: r2.proto, event: `${A}0` }, '주소 A0 + 토큰 event A');
});
