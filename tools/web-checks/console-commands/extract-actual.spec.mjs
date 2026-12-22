// F-03-8-stage T2-1~T2-7: 실제 자료 주인 넷·접속기록(ClickHouse)·S3 흉내(moto)를 켠 무대에서 SCR-032 자료 추출 요청 → commander 승인 → 제출 파일 →
// 내려받기·열람 기록 → 제출 기록, 다시 뽑기, 원천 부르는 쪽 확인을 실제로 본다(계획 docs/review/plans/F-03-8-stage.md §6·§7, 감독 결정 G-1~G-8).
// 정본: docs/features/control-tower.md §9 '자료 추출·제출 승인' ①~⑤·'자료 요청의 상태' P7·데드라인, §14 C-T17·C-T19 ①·C-T59 ⑤⑥·C-T74 ⑤·C-T77 ①·C-T78 ①②,
// ADR-0430, docs/data.md admin_data_access·provision_ledger·compliance_document, openapi DataRequest·DataRequestSubmissionCreate.
// 제출 파일 모양(BOM·머리 여덟 줄·구역·칸 이름)과 이용 제한 문구는 docs/review/plans/F-03-8-ops.md §3.6(감독 결정 O-5, 정본 §9의 [가정] 자리)에서 온다.
// 무대: console-commands/stage.mjs를 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_STAGE_EXTRACT=1로 띄운다. 이 시험은 계획 §6.1의 공개 꼴에만 기댄다:
// /stage/status의 extract 칸, POST /stage/extract/probe·/stage/extract/core/stop·/start, moto 버킷 목록(GET <s3>/<bucket>?list-type=2).
// 서버 API를 page.route로 가로채지 않는다. 픽스처(G-7)는 시험이 무대 컨테이너에 docker exec psql(identity·purchase·payment·core)·clickhouse-client(접속기록)로 넣고,
// 효과(ops data_request·compliance_document·admin_data_access·provision_ledger·audit_chain)도 psql로 읽는다. 실행마다 다른 UUID·접미사를 쓴다.
// 엔진: 화면 추출·승인(T2-1~T2-5)은 패스키 가상 인증기가 있는 Chromium만, 서버 탐침(T2-6)은 Chromium 한 엔진만, Firefox(T2-7)는 REST + 도우미 서명 재인증(G-4 (가)).
// 차례: T2-1 → T2-2 → T2-3 둘(같은 요청)만 serial. 표 잠금 탐침(T2-6 데드라인)은 다른 시험과 겹치지 않게 파일 맨 뒤에 둔다(계획 §12 4).
// 받은 제출 파일(CSV)은 Playwright 내려받기 임시 자리에서만 읽고 저장소에 남기지 않는다(문맥을 닫으면 지워진다). 비밀·패스키 키는 출력하지 않는다.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { installPasskey, reauthTokenByRest, signIn } from './accounts.mjs';
import { STAGE_URL, stageStatus } from './stage-client.mjs';
import { reauthDialog, reauthenticate } from './ui.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-8/', import.meta.url));
const API_TIMEOUT = 30_000;
/** 재인증(비밀번호·TOTP 30초 칸·패스키)을 거치는 응답 기다림 */
const REAUTH_TIMEOUT = 150_000;
/** 재인증을 여러 번 거치는 시험의 한도(같은 계정 30초 겹침 뒤 다시 하기 포함, console-close와 같은 값) */
const MULTI_REAUTH_TEST_TIMEOUT = 360_000;
/** G-5: 다시 뽑기 조건 대기 상한 9분 [가정], 5초 간격 다시 읽기. 시험 한도 11분 [가정] */
const RETRY_WAIT = 540_000;
const RETRY_INTERVAL = 5_000;
const RETRY_TEST_TIMEOUT = 660_000;
const CHROMIUM_ONLY = '패스키 가상 인증기(CDP WebAuthn)는 Chromium만';
const SERVER_ONLY = '브라우저와 상관없는 서버 확인이라 한 엔진에서만';
const FIREFOX_ONLY = 'Chromium은 같은 흐름을 화면 재인증으로 T2-1~T2-3에서 본다(G-4 (가) Firefox 몫)';
const EXTRACT_REQUIRED = 'PEAKET_CONSOLE_STAGE_EXTRACT=1 무대가 아니다';
const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
/** 정본 §9 데드라인: 자료 주인이 데드라인 안에 답하지 못하면 DEADLINE_EXCEEDED(원천 처리기의 글) */
const DEADLINE_DETAILS = '시간 안에 처리하지 못했다';
const UI_WARRANT_MISSING = '통신사실확인자료는 법원 허가서(영장)가 첨부돼야 합니다';
const UI_SHA_MISMATCH = '내려받은 제출 파일과 해시가 다릅니다';
/** -ops §3.6 머리 여덟 줄의 첫 칸(감독 결정 O-5) */
const HEAD_NAMES = ['PEAKET 수사기관·신고기관 제출 자료', '요청 ID', '요청 종류', '항목', '기간', '만든 시각', '찾지 못한 대상자 수', '이용 제한·안전조치 요청'];
/** -ops §3.6 구역 이름 → 칸 이름(이 차례, 이 글자). 이 밖의 칸은 없다(C-T74 ⑤) */
const SECTIONS = {
  통신이용자정보: ['계정 ID', '성명', '전화', '이메일', '가입 시각', '비고'],
  '예매 내역': ['계정 ID', '주문 ID', '예매번호', '회차 ID', '상태', '금액(원)', '주문 시각'],
  '구매자 정보 — 예매자': ['계정 ID', '주문 ID', '예매번호', '예매자 성명', '예매자 전화'],
  '구매자 정보 — 결제': ['주문 ID', '결제 수단', '금액(원)', '상태', '승인 시각'],
  '관련 게시물': ['계정 ID', '후기 ID', '회차 ID', '본문', '상태', '작성 시각'],
  접속기록: ['계정 ID', '접속 시각', '접속 IP', '기기 정보'],
};
/** 정본 §9 ③·C-T74 ⑤ 영장 없이 내지 않는 것과 -ops §3.6 목록 밖 칸의 낱말. 칸 이름에 하나도 없어야 한다 */
const FORBIDDEN_COLUMN_WORDS = ['그래프', '행동', 'TLS', 'JA4', '봇', '의견', '위험', '점수', '카드', '가상계좌', '결제 키', '경로'];
/** 칸 값이 수식으로 읽히는 첫 글자(ADR-0162 결정 7, -ops §3.6) */
const FORMULA_START = /^[=+\-@\t\r\0]/;

let status;
let engine;
/** @type {Record<'operator'|'commander', { context: import('@playwright/test').BrowserContext, page: import('@playwright/test').Page, errors: { text: string, url: string }[] }>} */
const who = {};

const problemType = (body) => String(body?.type ?? '').split('/').filter(Boolean).pop() ?? '';
const tag = () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const list = (page) => page.locator('section[aria-labelledby="comp-list-h"]');
const detail = (page) => page.locator('section[aria-labelledby="comp-detail-h"]');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 상태 배지(글이 정확히 그 말인 span) */
const badge = (scope, text) => scope.locator('span', { hasText: new RegExp(`^${escapeRe(text)}$`) });
const sqlText = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replaceAll("'", "''")}'`);
const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

/** 그 페이지의 쿠키로 같은 출처 API를 부른다(미리보기 서버가 실제 서비스로 넘긴다) */
async function api(page, method, path, body, headers = {}) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const r = await fetch(path, {
        method,
        credentials: 'include',
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // 글 그대로
      }
      return { status: r.status, body: parsed };
    },
    { method, path, body, headers },
  );
}

/** 무대 제어 서버 POST(계획 §6.1 끝점). 상태와 본문을 그대로 돌려준다(404도 단언으로 본다) */
async function stagePost(path, body = {}) {
  const r = await fetch(`${STAGE_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
}

function track(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push({ text: msg.text(), url: msg.location()?.url ?? '' });
  });
  page.on('pageerror', (err) => errors.push({ text: `pageerror: ${err.message}`, url: '' }));
  return errors;
}

/** 재인증이 인증 앱 코드 칸 경계(401)·같은 계정 30초 겹침(429)으로 한 번 더 할 때 브라우저가 남기는 자원 실패 보고 */
const REAUTH_RETRY = [
  { path: /\/v1\/ops\/auth\/reauthentications/, status: 401 },
  { path: /\/v1\/ops\/auth\/reauthentications/, status: 429 },
];

/** 콘솔 오류 0. 시험이 일부러 낸 실패 응답(경로·상태)이 남기는 'Failed to load resource' 보고만 뺀다 */
function expectNoConsoleErrors(errors, expected = []) {
  const known = (e) => e.text.startsWith('Failed to load resource') && expected.some((x) => x.path.test(e.url) && e.text.includes(`status of ${x.status}`));
  const unexpected = errors.filter((e) => !known(e)).map((e) => `${e.text} @ ${e.url}`);
  expect(unexpected, JSON.stringify(unexpected)).toEqual([]);
}

// ---------- 무대 컨테이너 도우미(잡은 Docker 자리의 이 무대 컨테이너만) ----------

function psql(db, sql) {
  return execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { encoding: 'utf8' });
}
/** -tAc 결과에서 명령 태그(INSERT 0 1 등)를 뺀 줄 */
const lines = (out) => out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !/^(INSERT|UPDATE|DELETE|BEGIN|COMMIT) ?\d*/.test(l));
const one = (db, sql) => lines(psql(db, sql))[0] ?? '';
const countOf = (db, sql) => Number(one(db, sql));

function clickhouse(sql) {
  return execFileSync('docker', ['exec', status.extract.clickhouse.containerId, 'clickhouse-client', '--query', sql], { encoding: 'utf8' });
}

/** moto 버킷의 객체 키 목록(moto는 서명을 보지 않는다, 계획 §6.1) */
async function bucketKeys() {
  const { port, bucket } = status.extract.s3;
  const r = await fetch(`http://127.0.0.1:${port}/${bucket}?list-type=2`);
  expect(r.status, `moto 버킷 목록 ${r.status}`).toBe(200);
  const xml = await r.text();
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
}

async function bucketObject(key) {
  const { port, bucket } = status.extract.s3;
  const r = await fetch(`http://127.0.0.1:${port}/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
  expect(r.status, `moto 객체 ${r.status}`).toBe(200);
  return Buffer.from(await r.arrayBuffer());
}

/** ops 관리 포트 /metrics의 ops_data_request_extract_total을 결과별로 더한 값 */
async function extractCounters() {
  const r = await fetch(`http://127.0.0.1:${status.ports.ops.managementPort}/metrics`);
  expect(r.status).toBe(200);
  const out = {};
  for (const line of (await r.text()).split('\n')) {
    const m = /^ops_data_request_extract_total\{([^}]*)\}\s+(\S+)/.exec(line);
    if (!m) continue;
    const result = /result="([^"]*)"/.exec(m[1])?.[1] ?? '';
    out[result] = (out[result] ?? 0) + Number(m[2]);
  }
  return out;
}

/** 모든 시험의 전제(H-8): core와 추출 덧붙임이 켜져 준비됐고 ops-svc가 추출 설정 일곱을 다 받았다(opsMissing 빈 목록) */
async function expectExtractStage() {
  status = await stageStatus();
  expect(status.core, CORE_REQUIRED).toEqual({ enabled: true, ready: true });
  expect(status.extract, EXTRACT_REQUIRED).toEqual({
    enabled: true,
    ready: true,
    opsMissing: [],
    purchaseGrpc: true,
    clickhouse: { containerId: expect.stringMatching(/^[0-9a-f]{12,64}$/) },
    s3: { port: expect.any(Number), bucket: expect.stringMatching(/\S/) },
    core: 'up',
  });
}

// ---------- 픽스처(G-7): 자료 주인 넷과 접속기록에 대상 T1·병합 흡수 M1·남 X ----------

const DAY = 86_400_000;
const isoOf = (ms) => new Date(ms).toISOString();
/** ClickHouse DateTime64(3) 글(컨테이너 TZ=UTC) */
const chTime = (ms) => isoOf(ms).replace('T', ' ').replace('Z', '');
const bookingNo = () => `2${String(randomBytes(6).readUIntBE(0, 6) % 1e12).padStart(12, '0')}`;

/**
 * 실행마다 새 계정 셋과 자료를 넣는다. 기간은 지난 날짜 [periodFrom, periodTo](정본 §9 ⓑ: 사건 자료에만 건다).
 * 기대 행 수(P3): 예매 내역 = T1 기간 안 둘 + M1 하나 = 3, 구매자 정보 = 예매자 칸 3 + 결제 메타 3 = 6(-ops O-7 두 원천 합), 관련 게시물 = T1 하나, 접속기록 = T1·M1 각 하나 = 2.
 * X의 값과 T1의 기간 밖 값은 어느 파일에도 없어야 한다(C-T17).
 */
function seedSubjects(label) {
  const t = tag();
  const base = Math.floor(Date.now() / DAY) * DAY;
  const from = base - 20 * DAY;
  const to = base - 2 * DAY;
  const at = { t1a: from + DAY + 3 * 3_600_000, t1b: from + 3 * DAY + 5 * 3_600_000, m1: from + 2 * DAY + 3_600_000, x: from + DAY + 4 * 3_600_000, out: from - 5 * DAY };
  const T1 = randomUUID();
  const M1 = randomUUID();
  const X = randomUUID();
  const eventId = randomUUID();
  const fx = {
    t,
    label,
    T1,
    M1,
    X,
    eventId,
    periodFrom: isoOf(from),
    periodTo: isoOf(to),
    orders: {
      t1a: { id: randomUUID(), account: T1, bookingNo: bookingNo(), at: at.t1a, amount: 55_000, buyerName: '김대상', buyerPhone: '010-5555-6666' },
      t1b: { id: randomUUID(), account: T1, bookingNo: bookingNo(), at: at.t1b, amount: 33_000, buyerName: '김대상', buyerPhone: '010-5555-6666' },
      t1out: { id: randomUUID(), account: T1, bookingNo: bookingNo(), at: at.out, amount: 22_000, buyerName: '김대상', buyerPhone: '010-5555-6666' },
      m1: { id: randomUUID(), account: M1, bookingNo: bookingNo(), at: at.m1, amount: 44_000, buyerName: '이병합', buyerPhone: '010-5555-7777' },
      x: { id: randomUUID(), account: X, bookingNo: bookingNo(), at: at.x, amount: 11_000, buyerName: `CANARY-X-${t}`, buyerPhone: '010-9999-0000' },
    },
    reviews: {
      // 수식 정화의 양성 짝(-ops §3.6): 본문이 =로 시작하면 파일 칸은 '로 시작해야 한다
      t1: { id: randomUUID(), account: T1, at: at.t1a, body: `=HYPERLINK("https://example.invalid","F038-${t}")` },
      // 기간 밖 카나리아. core는 한 회차에 계정당 후기 하나(review_event_account_uq)라 다른 회차에 둔다
      t1out: { id: randomUUID(), account: T1, event: randomUUID(), at: at.out, body: `F038-OUT-POST-${t}` },
      x: { id: randomUUID(), account: X, at: at.x, body: `CANARY-X-POST-${t}` },
    },
    logs: {
      t1: { account: T1, at: at.t1a, ip: '203.0.113.7', ua: `UA-T1-${t}` },
      m1: { account: M1, at: at.m1, ip: '203.0.113.8', ua: `UA-M1-${t}` },
      x: { account: X, at: at.x, ip: '203.0.113.99', ua: `UA-X-${t}` },
      t1out: { account: T1, at: at.out, ip: '203.0.113.50', ua: `UA-OUT-${t}` },
    },
    cardBin: '497031',
    methodRef: `pm-CANARY-${t}`,
  };

  // identity: T1(전화·이메일·예매자 성명), M1(병합 흡수, 대표 T1), X
  const acct = (id, status, mergedInto, email, phone, name, created) =>
    `(${sqlText(id)}, ${sqlText(status)}, ${sqlText(mergedInto)}, ${sqlText(email)}, ${sqlText(phone)}, ${sqlText(name)}, ${sqlText(isoOf(created))})`;
  psql(
    'identity',
    `begin;
     insert into account (id, status, merged_into_account_id, email, phone, saved_booker_name, created_at) values
       ${acct(T1, 'ACTIVE', null, `f038-${t}-t1@example.com`, `010-${String(1000 + (randomBytes(2).readUInt16BE() % 9000))}-${String(1000 + (randomBytes(2).readUInt16BE() % 9000))}`, '김대상', from - 60 * DAY)},
       ${acct(M1, 'MERGED', T1, `f038-${t}-m1@example.com`, null, null, from - 50 * DAY)},
       ${acct(X, 'ACTIVE', null, `f038-${t}-x@example.com`, null, `CANARY-X-${t}`, from - 40 * DAY)};
     insert into account_merge (id, primary_account_id, merged_account_id, merged_provider, moved_summary, requested_at, confirmed_at, completed_at)
       values ('${randomUUID()}', '${T1}', '${M1}', 'kakao', '{}'::jsonb, now(), now(), now());
     commit;`,
  );

  // purchase: 주문과 상태 이력 첫 줄
  const orderRows = Object.values(fx.orders)
    .map((o) => `('${o.id}', '${o.account}', '${o.bookingNo}', '${eventId}', 'CONFIRMED', ${o.amount}, ${sqlText(isoOf(o.at))}, ${sqlText(o.buyerName)}, ${sqlText(o.buyerPhone)}, 1, 'idem-${randomUUID()}', 'v1', 'PICK', '${randomUUID()}', 'ps-${randomUUID()}', null)`)
    .join(',\n');
  psql(
    'purchase',
    `begin;
     insert into purchase_order (id, account_id, booking_no, event_id, status, amount, created_at, buyer_name, buyer_phone,
                                 event_seq, idempotency_key, consent_version, seat_assignment, hold_id, purchase_session_id, failure_reason) values ${orderRows};
     insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at)
       select id, 1, null, status, 'T1', 'system:f038-stage', created_at from purchase_order where id in (${Object.values(fx.orders).map((o) => `'${o.id}'`).join(', ')});
     commit;`,
  );

  // payment: T1 셋(기간 밖 하나 포함)·M1·X 주문의 결제 메타. 카드 BIN·결제 수단 참조는 파일에 나오면 안 되는 카나리아다
  const payRows = Object.values(fx.orders)
    .map((o) => {
      const t0 = sqlText(isoOf(o.at + 60_000));
      return `('${randomUUID()}', '${o.id}', gen_random_uuid(), gen_random_uuid(), 1, 'TOSS', 'ref-${randomUUID()}', null, ${o.amount}, 'APPROVED', 'confirm-${randomUUID()}', ${t0}, ${t0}, ${t0}, ${t0}, null, null, null, null, ${sqlText(fx.methodRef)}, '${fx.cardBin}', null)`;
    })
    .join(',\n');
  psql(
    'payment',
    `insert into payment (id, order_id, event_id, attempt_id, attempt_no, pg, pg_payment_ref, pg_confirm_token, amount, status, idempotency_key,
                          authenticated_at, created_at, approved_at, status_changed_at, next_query_at, deposit_due_at, virtual_account_no,
                          virtual_account_bank, payment_method_ref, card_bin, pg_tx_id) values ${payRows}`,
  );

  // core: 관람 후기
  const reviewRows = Object.values(fx.reviews)
    .map((r) => `('${r.id}', '${r.event ?? eventId}', '${r.account}', '${randomUUID()}', 4, ${sqlText(r.body)}, 'VISIBLE', null, '${randomBytes(32).toString('hex')}', '***', ${sqlText(isoOf(r.at))}, ${sqlText(isoOf(r.at))}, null)`)
    .join(',\n');
  psql(
    'core',
    `insert into review (id, event_id, account_id, basis_order_id, rating, body, status, notice, content_fingerprint, author_display, created_at, updated_at, deleted_at) values ${reviewRows}`,
  );

  // 접속기록(ClickHouse, services/ops-svc/test-int/authority-extraction.int.test.ts 씨앗과 같은 칸)
  const logRows = Object.entries(fx.logs)
    .map(([k, l]) => `('${chTime(l.at)}', 'gateway', 'GW_FAN', 'CANARY-REQ-${k.toUpperCase()}-${t}', 'GET', '/CANARY-PATH-${t}', 200, 10, toIPv6OrNull('${l.ip}'), '${l.ua}', '${l.account}', '', '', '', [], '', '', 0, '', 0)`)
    .join(', ');
  clickhouse(
    `INSERT INTO access_log.access_log (ts, source, gateway, request_id, method, path, status, duration_ms, client_ip, user_agent, account_id, event, result, provider, factors, failure, act, seq, pod, is_admin) VALUES ${logRows}`,
  );

  // 픽스처가 정말 들어갔는지(양성 대조의 바탕)
  expect(countOf('identity', `select count(*) from account where id in ('${T1}', '${M1}', '${X}')`), 'identity 픽스처').toBe(3);
  expect(countOf('purchase', `select count(*) from purchase_order where event_id = '${eventId}'`), 'purchase 픽스처').toBe(5);
  expect(countOf('payment', `select count(*) from payment where payment_method_ref = ${sqlText(fx.methodRef)}`), 'payment 픽스처').toBe(5);
  expect(countOf('core', `select count(*) from review where id in (${Object.values(fx.reviews).map((r) => `'${r.id}'`).join(', ')})`), 'core 픽스처').toBe(3);
  expect(Number(clickhouse(`SELECT count() FROM access_log.access_log WHERE path = '/CANARY-PATH-${t}'`).trim()), '접속기록 픽스처').toBe(4);
  return fx;
}

// ---------- 화면·서버 도우미 ----------

async function signedIn(browser, key) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = track(page);
  await signIn(page, status.accounts[key], status.previewUrl);
  if (engine === 'chromium') await installPasskey(page, status.accounts[key]);
  return { context, page, errors };
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  engine = browser.browserType().name();
  mkdirSync(SHOT_DIR, { recursive: true });
  const [operator, commander] = await Promise.all([signedIn(browser, 'operator'), signedIn(browser, 'commander')]);
  who.operator = operator;
  who.commander = commander;
});

test.afterAll(async () => {
  await who.operator?.context.close();
  await who.commander?.context.close();
});

async function openRequests(page) {
  const requests = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/data-requests') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
  await page.goto(`${status.previewUrl}/compliance?tab=requests`);
  expect((await requests).status()).toBe(200);
}

async function openItem(page, agency) {
  await openRequests(page);
  const row = list(page).getByRole('button').filter({ hasText: agency });
  await expect(row).toHaveCount(1, { timeout: API_TIMEOUT });
  await row.click();
  await expect(detail(page)).toContainText(agency, { timeout: API_TIMEOUT });
}

/** operator 실제 REST 등록(점검표 넷 참). CDR은 courtWarrant로 허가서 칸을 정한다 */
function requestBody(fx, { kind, requester, items, subjects, courtWarrant = false }) {
  const now = Date.now();
  return {
    requester,
    agencyName: `F-03-8-stage ${fx.label} ${fx.t} ${requester === 'POLICE' ? '수사기관' : '신고기관'}`,
    kind,
    receivedAt: isoOf(now),
    dueAt: isoOf(now + 48 * 3_600_000),
    legalBasis: kind === 'REPORT' ? '공연법 제4조의3' : '통신비밀보호법 제13조',
    purpose: `F-03-8-stage ${fx.label} ${fx.t} 부정 예매 조사`,
    subjects,
    dataItems: items,
    periodFrom: fx.periodFrom,
    periodTo: fx.periodTo,
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: courtWarrant },
  };
}

async function register(page, body) {
  const created = await api(page, 'POST', '/v1/ops/compliance/data-requests', body, { 'Idempotency-Key': randomUUID() });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return { requestId: created.body.requestId, agency: body.agencyName };
}

const serverRequest = async (page, requestId) => {
  const got = await api(page, 'GET', `/v1/ops/compliance/data-requests/${requestId}`);
  expect(got.status, JSON.stringify(got.body)).toBe(200);
  return got.body;
};
const dbStatus = (requestId) => one('ops', `select status from data_request where id = '${requestId}'`);
const submissionDocs = (requestId) =>
  lines(psql('ops', `select id::text || '|' || encode(sha256, 'hex') || '|' || media_type from compliance_document where owner_kind = 'DATA_REQUEST' and owner_id = '${requestId}' and kind = 'SUBMISSION_FILE' order by uploaded_at`)).map((l) => {
    const [id, sha256, mediaType] = l.split('|');
    return { id, sha256, mediaType };
  });
const auditCount = (recordType, recordId) => countOf('ops', `select count(*) from audit_chain where record_type = '${recordType}' and record_id = '${recordId}'`);

/** 상세에서 항목을 골라 사유를 적고 [추출 요청] → AUTHORITY_DATA 재인증(화면, Chromium 가상 인증기) → 202 */
async function extractByUi(page, account, request, labels, reason) {
  const d = detail(page);
  await expect(badge(d, '접수')).toBeVisible();
  const items = d.locator('fieldset[aria-label="추출할 자료 항목"]');
  for (const l of labels) await items.getByRole('checkbox', { name: l, exact: true }).check();
  await d.getByLabel('이 범위가 꼭 필요한 이유(사유)', { exact: true }).fill(reason);
  const extracted = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/extraction-requests`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
  await d.getByRole('button', { name: '추출 요청', exact: true }).click();
  await expect(reauthDialog(page)).toContainText('수사기관 자료 재인증');
  await reauthenticate(page, account);
  const res = await extracted;
  expect(res.status(), await res.text()).toBe(202);
  await expect(badge(d, '승인 대기')).toBeVisible({ timeout: API_TIMEOUT });
}

/** commander가 상세에서 [승인] → AUTHORITY_DATA 재인증(화면) → 200 */
async function approveByUi(page, request) {
  const d = detail(page);
  await expect(badge(d, '승인 대기')).toBeVisible();
  const approved = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/approvals`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
  await d.getByRole('button', { name: '승인', exact: true }).click();
  await expect(reauthDialog(page)).toContainText('수사기관 자료 재인증');
  await reauthenticate(page, status.accounts.commander);
  const res = await approved;
  expect(res.status(), await res.text()).toBe(200);
}

/** '지금 요청: … · 행 수 …' 줄이 서버 rowCounts를 화면 이름으로 그대로 보이는지 */
async function expectRowCountsLine(d, rowCounts) {
  const now = d.getByText(/^지금 요청:/);
  await expect(now).toBeVisible();
  const labels = { BOOKINGS: '예매 내역', BUYER_INFO: '구매자 정보', ACCESS_LOGS: '통신 접속기록', POSTS: '관련 게시물', SUBSCRIBER_INFO: '통신이용자정보' };
  for (const [k, v] of Object.entries(rowCounts)) await expect(now).toContainText(`${labels[k]} ${v}`);
}

/** 상세의 '내려받기'를 눌러 받은 파일 바이트(Playwright 임시 자리, 문맥을 닫으면 지워진다) */
async function downloadSubmission(page) {
  const d = detail(page);
  const link = d.getByRole('link', { name: '내려받기', exact: true });
  await expect(link).toHaveCount(1);
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: API_TIMEOUT }), link.click()]);
  expect(await download.failure()).toBeNull();
  return readFileSync(await download.path());
}

/** RFC 4180 꼴 CSV(따옴표 칸, CRLF)를 줄·칸으로 읽는다. 빈 줄은 [''] */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** 제출 파일을 머리·구역으로 나눈다(-ops §3.6). 모양이 어긋나면 그 자리에서 단언이 실패한다 */
function readSubmission(bytes) {
  expect([...bytes.subarray(0, 3)], '첫 세 바이트가 UTF-8 BOM이 아니다').toEqual([0xef, 0xbb, 0xbf]);
  const text = bytes.subarray(3).toString('utf8');
  expect(text.replaceAll('\r\n', '').includes('\n'), '줄 끝이 CRLF가 아닌 줄이 있다').toBe(false);
  const rows = parseCsv(text);
  expect(rows.slice(0, 8).map((r) => r[0]), '머리 여덟 줄의 첫 칸').toEqual(HEAD_NAMES);
  const head = Object.fromEntries(rows.slice(0, 8).map((r) => [r[0], r[1] ?? '']));
  expect(rows[8], '머리 뒤 빈 줄').toEqual(['']);
  const sections = {};
  let i = 9;
  while (i < rows.length) {
    const s = rows[i];
    if (s.length === 1 && s[0] === '') {
      i += 1;
      continue;
    }
    expect([s[0], s[2]], `구역 이름 줄이 아니다: ${JSON.stringify(s)}`).toEqual(['구역', '행 수']);
    const name = s[1];
    const columns = rows[i + 1];
    const body = [];
    i += 2;
    while (i < rows.length && !(rows[i].length === 1 && rows[i][0] === '')) {
      body.push(rows[i]);
      i += 1;
    }
    expect(Number(s[3]), `${name} 구역의 행 수 칸과 실제 행 수`).toBe(body.length);
    sections[name] = { columns, rows: body };
  }
  return { head, sections, cells: rows.flat(), text };
}

/** C-T74 ⑤: 칸 이름은 구역마다 -ops §3.6 목록과 글자까지 같고 금지 낱말이 없다. 수식 첫 글자 칸이 없다 */
function expectSubmissionShape(file, sectionNames) {
  expect(Object.keys(file.sections), '구역 이름과 차례').toEqual(sectionNames);
  for (const name of sectionNames) expect(file.sections[name].columns, `${name} 칸 이름`).toEqual(SECTIONS[name]);
  const columnNames = Object.values(file.sections).flatMap((s) => s.columns);
  for (const w of FORBIDDEN_COLUMN_WORDS) expect(columnNames.filter((c) => c.includes(w)), `금지 낱말 '${w}'이 든 칸`).toEqual([]);
  const bodyCells = Object.values(file.sections).flatMap((s) => s.rows.flat());
  expect(bodyCells.filter((c) => FORMULA_START.test(c)), '수식 첫 글자로 시작하는 칸').toEqual([]);
  // 이용 제한·안전조치 요청 문구(정본 §9 ④ 개인정보 보호법 제18조 제5항, C-T74 ⑤)
  expect(file.head['이용 제한·안전조치 요청']).toContain('제18조 제5항');
  expect(file.head['이용 제한·안전조치 요청']).toContain('안전');
}

const columnOf = (section, name) => section.rows.map((r) => r[section.columns.indexOf(name)]);

// ---------- T2-1 → T2-3: 같은 요청을 끝까지(Chromium) ----------

test.describe.serial('F-03-8-stage C-T59 ⑤⑥ 공연법 요청 끝까지(실제 자료 주인 넷·moto)', () => {
  let fx;
  let request;
  /** T2-2가 받은 제출 파일의 SHA-256(T2-3이 제출 기록에 쓴다) */
  let fileSha;
  let docId;

  test('F-03-8 T2-1 C-T59 ⑤ REVISE 거부 뒤 다시 요청을 commander가 패스키로 승인하면 EXTRACTED: 행 수는 원천이 센 값, 결정 기록 REJECTED_REVISE·APPROVED, 제출 파일 하나·버킷 객체 +1, 감사 DATA_REQUEST_EXTRACTED 하나', async ({ browserName }) => {
    // skip-until: 2027-06-30 Firefox·WebKit에는 Playwright CDP WebAuthn 가상 인증기가 없다(패스키 재인증, Firefox 몫은 T2-7) F-03-8-stage
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    test.setTimeout(MULTI_REAUTH_TEST_TIMEOUT);
    await expectExtractStage();
    fx = seedSubjects('T2-1');
    const op = who.operator;
    const cmd = who.commander;
    op.errors.splice(0);
    cmd.errors.splice(0);
    const items = ['BOOKINGS', 'BUYER_INFO', 'POSTS', 'SUBSCRIBER_INFO'];
    request = await register(op.page, requestBody(fx, { kind: 'REPORT', requester: 'AGENCY', items, subjects: [{ kind: 'ACCOUNT_ID', value: fx.T1 }, { kind: 'ORDER_NUMBER', value: fx.orders.t1a.bookingNo }] }));
    const itemLabels = ['예매 내역', '구매자 정보', '관련 게시물', '통신이용자정보'];

    // ① operator 추출 요청(재인증) → 행 수는 원천이 센 값(P3)
    await openItem(op.page, request.agency);
    await extractByUi(op.page, status.accounts.operator, request, itemLabels, `F-03-8-stage T2-1 첫 요청 ${request.requestId.slice(0, 8)}`);
    const first = await serverRequest(op.page, request.requestId);
    expect(first.status).toBe('PENDING_APPROVAL');
    expect(first.extraction.rowCounts, JSON.stringify(first.extraction)).toEqual({ BOOKINGS: 3, BUYER_INFO: 6, POSTS: 1, SUBSCRIBER_INFO: expect.any(Number) });
    expect(first.extraction.rowCounts.SUBSCRIBER_INFO).toBeGreaterThanOrEqual(1);
    await expectRowCountsLine(detail(op.page), first.extraction.rowCounts);

    // ② commander '거부'(REVISE) → 접수
    await openItem(cmd.page, request.agency);
    const dc = detail(cmd.page);
    await dc.getByLabel(/^거부 사유/).fill(`F-03-8-stage T2-1 기간을 다시 보라 ${request.requestId.slice(0, 8)}`);
    const rejected = cmd.page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/rejections`) && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await dc.getByRole('button', { name: '범위를 고쳐 다시 요청', exact: true }).click();
    expect((await rejected).status()).toBe(200);
    await expect(badge(dc, '접수')).toBeVisible({ timeout: API_TIMEOUT });

    // ③ operator 다시 요청 → 승인 대기
    await openItem(op.page, request.agency);
    await extractByUi(op.page, status.accounts.operator, request, itemLabels, `F-03-8-stage T2-1 다시 요청 ${request.requestId.slice(0, 8)}`);

    // ④ commander 승인(재인증) → 제출 파일 만듦
    const keysBefore = await bucketKeys();
    await openItem(cmd.page, request.agency);
    await approveByUi(cmd.page, request);
    await expect(badge(dc, '제출 파일 만듦')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(dc.getByRole('link', { name: '내려받기', exact: true })).toHaveCount(1);

    // 서버 상세: EXTRACTED, 결정 기록(상태 이력 RECEIVED → PENDING_APPROVAL → RECEIVED → PENDING_APPROVAL → APPROVED → EXTRACTED의 사람 결정 둘)
    const got = await serverRequest(cmd.page, request.requestId);
    expect(got.status).toBe('EXTRACTED');
    expect(got.decisions.map((x) => [x.decision, x.deciderRole])).toEqual([['REJECTED_REVISE', 'commander'], ['APPROVED', 'commander']]);
    const docs = got.documents.filter((x) => x.kind === 'SUBMISSION_FILE');
    expect(docs.map((x) => x.mediaType)).toEqual(['text/csv']);
    const stored = submissionDocs(request.requestId);
    expect(stored.map((x) => x.id)).toEqual([docs[0].documentId]);
    docId = stored[0].id;
    // 화면의 SHA-256 앞 16자가 저장된 제출 파일 해시다(화면이 지어내지 않는다, M8)
    await expect(dc).toContainText(`SHA-256 ${stored[0].sha256.slice(0, 16)}…`);
    // 실제 S3 흉내에 객체가 하나 늘었다(저장소가 기본값이면 늘지 않는다, M3)
    const added = (await bucketKeys()).filter((k) => !keysBefore.includes(k));
    expect(added).toHaveLength(1);
    expect(sha256Hex(await bucketObject(added[0])), '버킷 객체와 저장된 해시').toBe(stored[0].sha256);
    expect(auditCount('DATA_REQUEST_EXTRACTED', request.requestId)).toBe(1);

    expectNoConsoleErrors(op.errors, REAUTH_RETRY);
    expectNoConsoleErrors(cmd.errors, REAUTH_RETRY);
    await cmd.page.screenshot({ path: `${SHOT_DIR}scr032-extract-extracted-chromium.png`, fullPage: true });
  });

  test('F-03-8 T2-2 C-T17·C-T74 ⑤ 제출 파일에는 승인 범위의 행만, 금지 칸 없음, 이용 제한 문구', async ({ browserName }) => {
    // skip-until: 2027-06-30 T2-1이 화면 승인(Chromium 가상 인증기)으로 만든 건을 잇는다 F-03-8-stage
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    await expectExtractStage();
    expect(request, 'T2-1이 만든 요청이 없다').toEqual({ requestId: expect.any(String), agency: expect.any(String) });
    const { page, errors } = who.commander;
    errors.splice(0);
    await openItem(page, request.agency);
    await expect(badge(detail(page), '제출 파일 만듦')).toBeVisible();
    const bytes = await downloadSubmission(page);
    fileSha = sha256Hex(bytes);
    expect(fileSha, '받은 파일과 서버 문서 해시').toBe(submissionDocs(request.requestId)[0].sha256);

    const file = readSubmission(bytes);
    expect(file.head['요청 ID']).toBe(request.requestId);
    expect(file.head['요청 종류']).toBe('REPORT');
    expect(file.head['항목']).toBe('BOOKINGS · BUYER_INFO · POSTS · SUBSCRIBER_INFO');
    expectSubmissionShape(file, ['예매 내역', '구매자 정보 — 예매자', '구매자 정보 — 결제', '관련 게시물', '통신이용자정보']);

    // 양성: 범위 안 값(T1·M1 기간 안 주문, T1 후기 — 본문은 '로 정화)
    const bookings = file.sections['예매 내역'];
    expect(columnOf(bookings, '예매번호').sort()).toEqual([fx.orders.t1a.bookingNo, fx.orders.t1b.bookingNo, fx.orders.m1.bookingNo].sort());
    expect(columnOf(file.sections['구매자 정보 — 예매자'], '주문 ID').sort()).toEqual([fx.orders.t1a.id, fx.orders.t1b.id, fx.orders.m1.id].sort());
    expect(columnOf(file.sections['구매자 정보 — 결제'], '주문 ID').sort()).toEqual([fx.orders.t1a.id, fx.orders.t1b.id, fx.orders.m1.id].sort());
    const posts = file.sections['관련 게시물'];
    expect(columnOf(posts, '후기 ID')).toEqual([fx.reviews.t1.id]);
    expect(columnOf(posts, '본문')).toEqual([`'${fx.reviews.t1.body}`]);
    expect(file.sections.통신이용자정보.rows.length).toBeGreaterThanOrEqual(1);
    expect(columnOf(file.sections.통신이용자정보, '계정 ID')).toContain(fx.T1);
    // 음성: X의 값, T1의 기간 밖 값, 카드·결제 수단 참조 카나리아가 파일 어디에도 없다(M5)
    for (const canary of [fx.X, `CANARY-X-${fx.t}`, fx.orders.x.id, fx.orders.x.bookingNo, fx.orders.t1out.id, fx.orders.t1out.bookingNo, fx.reviews.x.id, fx.reviews.t1out.id, fx.methodRef]) {
      expect(file.text.includes(canary), `파일에 범위 밖 값 ${canary}`).toBe(false);
    }
    expect(file.cells.filter((c) => c === fx.cardBin), '카드 BIN 칸').toEqual([]);
    expectNoConsoleErrors(errors);
  });

  test('F-03-8 T2-3 C-T19 ① 제출 파일 내려받기 한 번에 DATA_EXPORT 열람 기록 하나·체인 기록 하나', async ({ browserName }) => {
    // skip-until: 2027-06-30 T2-2의 내려받기를 잇는다 F-03-8-stage
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    await expectExtractStage();
    expect(fileSha, 'T2-2가 제출 파일을 받지 못했다').toMatch(/^[0-9a-f]{64}$/);
    const rows = lines(psql(
      'ops',
      `select id::text || '|' || admin_account_id::text || '|' || actor_role || '|' || coalesce(host(source_ip), '') || '|' || coalesce(format, '') || '|' || filter::text || '|' ||
              (retain_until = ((occurred_at at time zone 'UTC') + interval '2 years') at time zone 'UTC')::text
         from admin_data_access where action = 'DATA_EXPORT' and target_kind = 'DATA_REQUEST' and filter->>'requestId' = '${request.requestId}'`,
    ));
    expect(rows, '그 요청의 DATA_EXPORT 열람 기록 수').toHaveLength(1);
    const [id, adminId, role, ip, format, filterText, retainOk] = rows[0].split('|');
    expect([adminId, role, format, retainOk]).toEqual([status.accounts.commander.id, 'commander', 'CSV', 'true']);
    expect(ip, '접속지 정보').toMatch(/\S/);
    const filter = JSON.parse(filterText);
    expect(Object.keys(filter).sort()).toEqual(['documentId', 'items', 'periodFrom', 'periodTo', 'requestId']);
    expect(filter).toMatchObject({ requestId: request.requestId, documentId: docId, items: ['BOOKINGS', 'BUYER_INFO', 'POSTS', 'SUBSCRIBER_INFO'] });
    // 대상자 값(계정 ID·예매번호)은 열람 기록에 싣지 않는다
    for (const v of [fx.T1, fx.orders.t1a.bookingNo]) expect(filterText.includes(v), `열람 기록 filter에 대상자 값 ${v}`).toBe(false);
    expect(auditCount('ADMIN_DATA_ACCESS_RECORDED', id), '감사 체인의 그 행 기록').toBe(1);
  });

  test('F-03-8 T2-3 C-T59 ⑥ 다른 SHA-256은 화면이 막고 서버는 422, 맞는 값은 제출 기록과 제공 대장', async ({ browserName }) => {
    // skip-until: 2027-06-30 T2-1·T2-2가 만든 건을 잇는다 F-03-8-stage
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    await expectExtractStage();
    expect(fileSha, 'T2-2가 제출 파일을 받지 못했다').toMatch(/^[0-9a-f]{64}$/);
    const { page, errors } = who.commander;
    errors.splice(0);
    await openItem(page, request.agency);
    const d = detail(page);
    const submissions = [];
    const onRequest = (r) => {
      if (r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/submission`) && r.method() === 'POST') submissions.push(r.url());
    };
    page.on('request', onRequest);
    // 제출 일시는 KST(설정 timezoneId)로 지금 분을 적는다
    const localMinute = isoOf(Date.now() + 9 * 3_600_000).slice(0, 16);
    const submittedAt = isoOf(Date.parse(`${localMinute}:00+09:00`));
    const recipient = `F-03-8-stage T2-3 ${fx.t} 수사과`;
    const channel = '보안 메일';
    const wrong = fileSha.replace(/^./, (c) => (c === '0' ? '1' : '0'));
    try {
      await d.getByLabel('제출 일시', { exact: true }).fill(localMinute);
      await d.getByLabel('받는 기관', { exact: true }).fill(recipient);
      await d.getByLabel('낸 방법', { exact: true }).fill(channel);
      await d.getByLabel('파일 SHA-256', { exact: true }).fill(wrong);
      await d.getByRole('button', { name: '제출 기록', exact: true }).click();
      await expect(page.getByRole('alert')).toContainText(UI_SHA_MISMATCH, { timeout: API_TIMEOUT });
    } finally {
      page.off('request', onRequest);
    }
    expect(submissions, '막힌 해시로 제출 요청이 나갔다').toEqual([]);

    // 화면을 건너 직접 보내도 서버가 422로 막고 대장에 남지 않는다
    const direct = await api(page, 'POST', `/v1/ops/compliance/data-requests/${request.requestId}/submission`, { submittedAt, recipient, channel, fileSha256: wrong });
    expect(direct.status, JSON.stringify(direct.body)).toBe(422);
    expect(countOf('ops', `select count(*) from provision_ledger where request_id = '${request.requestId}'`)).toBe(0);
    expect(dbStatus(request.requestId)).toBe('EXTRACTED');

    // 맞는 값 → 200, 제출 기록됨, 제출 기록 줄, 제공 대장 한 줄
    await d.getByLabel('파일 SHA-256', { exact: true }).fill(fileSha);
    const submitted = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/submission`) && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await d.getByRole('button', { name: '제출 기록', exact: true }).click();
    const res = await submitted;
    expect(res.status(), await res.text()).toBe(200);
    await expect(badge(d, '제출 기록됨')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(d).toContainText(`제출 기록: ${recipient} · ${channel} · SHA-256 ${fileSha}`);
    const ledger = lines(psql(
      'ops',
      `select encode(file_sha256, 'hex') || '|' || recipient || '|' || channel || '|' || to_char(submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         from provision_ledger where request_id = '${request.requestId}'`,
    ));
    expect(ledger).toEqual([`${fileSha}|${recipient}|${channel}|${submittedAt}`]);
    expect(dbStatus(request.requestId)).toBe('SUBMITTED');

    expectNoConsoleErrors(errors, [{ path: new RegExp(`/v1/ops/compliance/data-requests/${request.requestId}/submission$`), status: 422 }]);
    await page.screenshot({ path: `${SHOT_DIR}scr032-extract-submitted-chromium.png`, fullPage: true });
  });
});

// ---------- T2-4: 다시 뽑기(core 멈춤 → 승인 → 살림 → 실제 주기) ----------

test('F-03-8 T2-4 C-T78 ①② 자료 주인을 멈춘 채 승인하면 APPROVED, 살리면 정비 작업이 같은 승인으로 한 번 뽑는다', async ({ browserName }) => {
  // skip-until: 2027-06-30 화면 승인(Chromium 가상 인증기) F-03-8-stage
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  test.setTimeout(RETRY_TEST_TIMEOUT);
  await expectExtractStage();
  const fx = seedSubjects('T2-4');
  const op = who.operator;
  const cmd = who.commander;
  op.errors.splice(0);
  cmd.errors.splice(0);
  const request = await register(op.page, requestBody(fx, { kind: 'REPORT', requester: 'AGENCY', items: ['POSTS'], subjects: [{ kind: 'ACCOUNT_ID', value: fx.T1 }] }));
  await openItem(op.page, request.agency);
  await extractByUi(op.page, status.accounts.operator, request, ['관련 게시물'], `F-03-8-stage T2-4 게시물만 ${request.requestId.slice(0, 8)}`);
  expect((await serverRequest(op.page, request.requestId)).extraction.rowCounts).toEqual({ POSTS: 1 });

  let stopped = false;
  try {
    // ① core를 멈춘 채 승인 → APPROVED에 남고 제출 파일·버킷 객체가 없다
    const stop = await stagePost('/stage/extract/core/stop');
    expect([stop.status, stop.body]).toEqual([200, { core: 'down' }]);
    stopped = true;
    expect((await stageStatus()).extract.core).toBe('down');
    const keysBefore = await bucketKeys();
    const countersBefore = await extractCounters();
    await openItem(cmd.page, request.agency);
    await approveByUi(cmd.page, request);
    const d = detail(cmd.page);
    await expect(badge(d, '승인됨')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(d).toContainText('승인 뒤에 제출 파일이 생깁니다.');
    await expect(d.getByRole('link', { name: '내려받기', exact: true })).toHaveCount(0);
    expect(dbStatus(request.requestId)).toBe('APPROVED');
    expect(submissionDocs(request.requestId)).toEqual([]);
    expect((await bucketKeys()).filter((k) => !keysBefore.includes(k))).toEqual([]);
    await cmd.page.screenshot({ path: `${SHOT_DIR}scr032-extract-approved-waiting-chromium.png`, fullPage: true });

    // ② core를 살리면 정비 작업이 실제 주기 뒤 같은 승인으로 한 번 뽑는다(G-5: 조건 대기, 상한 9분)
    const start = await stagePost('/stage/extract/core/start');
    expect([start.status, start.body]).toEqual([200, { core: 'up' }]);
    stopped = false;
    await expect.poll(() => dbStatus(request.requestId), { timeout: RETRY_WAIT, intervals: [RETRY_INTERVAL], message: '정비 작업이 9분 안에 EXTRACTED로 만들지 않았다' }).toBe('EXTRACTED');

    const stored = submissionDocs(request.requestId);
    expect(stored, '제출 파일 하나').toHaveLength(1);
    const added = (await bucketKeys()).filter((k) => !keysBefore.includes(k));
    expect(added, '버킷 객체 +1').toHaveLength(1);
    expect(sha256Hex(await bucketObject(added[0]))).toBe(stored[0].sha256);
    expect(auditCount('DATA_REQUEST_EXTRACTED', request.requestId)).toBe(1);
    const got = await serverRequest(cmd.page, request.requestId);
    // 같은 승인으로 뽑았다: 사람 결정은 승인 하나뿐이다
    expect(got.decisions.map((x) => [x.decision, x.deciderRole])).toEqual([['APPROVED', 'commander']]);
    const countersAfter = await extractCounters();
    expect((countersAfter['source-error'] ?? 0) - (countersBefore['source-error'] ?? 0), '원천 실패 셈').toBeGreaterThanOrEqual(1);
    expect((countersAfter.ok ?? 0) - (countersBefore.ok ?? 0), '성공 셈').toBe(1);

    // 새로 읽은 화면(승인 응답에 기대지 않는다, M8)
    await openItem(cmd.page, request.agency);
    await expect(badge(d, '제출 파일 만듦')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(d.getByRole('link', { name: '내려받기', exact: true })).toHaveCount(1);
    await expect(d).toContainText(`SHA-256 ${stored[0].sha256.slice(0, 16)}…`);
  } finally {
    // 실패해도 뒤 시험이 core 없이 돌지 않게 살린다
    if (stopped) await stagePost('/stage/extract/core/start');
  }
  expectNoConsoleErrors(op.errors, REAUTH_RETRY);
  expectNoConsoleErrors(cmd.errors, REAUTH_RETRY);
});

// ---------- T2-5: 통신사실확인자료(CDR) ----------

test('F-03-8 T2-5 C-T17 ① 통신사실확인자료: 허가서가 없으면 화면이 미리 막고(POST 0), 서버는 422·저장 없음·거부 감사 하나', async ({ browserName }) => {
  // skip-until: 2027-06-30 같은 등록 흐름의 Firefox 몫은 없다(계획 §7 표 T2-5 엔진 Chromium) F-03-8-stage
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await expectExtractStage();
  const fx = seedSubjects('T2-5a');
  const { page, errors } = who.operator;
  errors.splice(0);
  const body = requestBody(fx, { kind: 'CDR', requester: 'POLICE', items: ['ACCESS_LOGS'], subjects: [{ kind: 'ACCOUNT_ID', value: fx.T1 }], courtWarrant: false });

  await openRequests(page);
  const posts = [];
  const onRequest = (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/v1/ops/compliance/data-requests') posts.push(r.url());
  };
  page.on('request', onRequest);
  try {
    await page.getByRole('button', { name: '통보·자료 요청 등록', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '통보·자료 요청 등록' });
    await dialog.getByRole('combobox', { name: '등록 종류', exact: true }).selectOption('data');
    await dialog.getByRole('combobox', { name: '기관 종류', exact: true }).selectOption('POLICE');
    await dialog.getByLabel('기관 이름', { exact: true }).fill(body.agencyName);
    await dialog.getByRole('combobox', { name: '자료 종류', exact: true }).selectOption('CDR');
    const kstMinute = (ms) => isoOf(ms + 9 * 3_600_000).slice(0, 16);
    await dialog.getByLabel('접수 시각', { exact: true }).fill(kstMinute(Date.now()));
    await dialog.getByLabel('제출 기한', { exact: true }).fill(kstMinute(Date.now() + 48 * 3_600_000));
    await dialog.getByLabel('법적 근거', { exact: true }).fill(body.legalBasis);
    await dialog.getByLabel('요청 목적', { exact: true }).fill(body.purpose);
    await dialog.getByLabel('대상자(한 줄에 하나, 계정 ID)', { exact: true }).fill(fx.T1);
    await dialog.getByRole('checkbox', { name: 'ACCESS_LOGS', exact: true }).check();
    for (const l of ['법적 근거가 정당하다', '요청 목적과 대상이 이어져 있다', '대상 범위가 목적 안이다', '제출 기한이 적혀 있다']) await dialog.getByRole('checkbox', { name: l, exact: true }).check();
    await expect(dialog.getByRole('checkbox', { name: '법원 허가서(영장)를 첨부했다', exact: true })).not.toBeChecked();
    await dialog.getByRole('button', { name: '등록', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(UI_WARRANT_MISSING, { timeout: API_TIMEOUT });
  } finally {
    page.off('request', onRequest);
  }
  expect(posts, '막힌 등록으로 POST가 나갔다').toEqual([]);

  // 같은 본문을 REST로 보내면 422 data-request-checklist-failed, 저장 없음, 거부 감사 하나
  const refusedBefore = countOf('ops', `select count(*) from audit_chain where record_type = 'DATA_REQUEST_REFUSED'`);
  const direct = await api(page, 'POST', '/v1/ops/compliance/data-requests', body, { 'Idempotency-Key': randomUUID() });
  expect([direct.status, problemType(direct.body)], JSON.stringify(direct.body)).toEqual([422, 'data-request-checklist-failed']);
  expect(countOf('ops', `select count(*) from data_request where agency_name = ${sqlText(body.agencyName)}`)).toBe(0);
  const listed = await api(page, 'GET', '/v1/ops/compliance/data-requests');
  expect(listed.status).toBe(200);
  expect(listed.body.items.filter((x) => x.agencyName === body.agencyName)).toEqual([]);
  expect(countOf('ops', `select count(*) from audit_chain where record_type = 'DATA_REQUEST_REFUSED'`) - refusedBefore).toBe(1);
  expectNoConsoleErrors(errors, [{ path: /\/v1\/ops\/compliance\/data-requests$/, status: 422 }]);
});

test('F-03-8 T2-5 C-T17 ② 허가서 있는 통신사실확인자료의 접속기록 추출은 대상(병합 포함)·기간 줄만: 행 수 2, 파일에 일시·IP·기기 칸, X·기간 밖 줄 없음', async ({ browserName }) => {
  // skip-until: 2027-06-30 화면 추출·승인(Chromium 가상 인증기) F-03-8-stage
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  test.setTimeout(MULTI_REAUTH_TEST_TIMEOUT);
  await expectExtractStage();
  const fx = seedSubjects('T2-5b');
  const op = who.operator;
  const cmd = who.commander;
  op.errors.splice(0);
  cmd.errors.splice(0);
  const request = await register(op.page, requestBody(fx, { kind: 'CDR', requester: 'POLICE', items: ['ACCESS_LOGS'], subjects: [{ kind: 'ACCOUNT_ID', value: fx.T1 }], courtWarrant: true }));
  await openItem(op.page, request.agency);
  await extractByUi(op.page, status.accounts.operator, request, ['통신 접속기록'], `F-03-8-stage T2-5 접속기록 ${request.requestId.slice(0, 8)}`);
  const counted = await serverRequest(op.page, request.requestId);
  expect(counted.extraction.rowCounts).toEqual({ ACCESS_LOGS: 2 });
  await expectRowCountsLine(detail(op.page), counted.extraction.rowCounts);

  await openItem(cmd.page, request.agency);
  await approveByUi(cmd.page, request);
  const d = detail(cmd.page);
  await expect(badge(d, '제출 파일 만듦')).toBeVisible({ timeout: API_TIMEOUT });
  expect(dbStatus(request.requestId)).toBe('EXTRACTED');
  const bytes = await downloadSubmission(cmd.page);
  expect(sha256Hex(bytes)).toBe(submissionDocs(request.requestId)[0].sha256);
  const file = readSubmission(bytes);
  expect([file.head['요청 ID'], file.head['요청 종류'], file.head['항목']]).toEqual([request.requestId, 'CDR', 'ACCESS_LOGS']);
  expectSubmissionShape(file, ['접속기록']);
  const logs = file.sections.접속기록;
  const byAccount = Object.fromEntries(logs.rows.map((r) => [r[0], { ip: r[2], ua: r[3], at: r[1] }]));
  expect(Object.keys(byAccount).sort()).toEqual([fx.T1, fx.M1].sort());
  expect(byAccount[fx.T1]).toMatchObject({ ip: fx.logs.t1.ip, ua: fx.logs.t1.ua });
  expect(byAccount[fx.M1]).toMatchObject({ ip: fx.logs.m1.ip, ua: fx.logs.m1.ua });
  expect(Date.parse(byAccount[fx.T1].at)).toBe(fx.logs.t1.at);
  for (const canary of [fx.X, fx.logs.x.ua, fx.logs.x.ip, fx.logs.t1out.ua, `CANARY-REQ-X-${fx.t}`, `/CANARY-PATH-${fx.t}`]) {
    expect(file.text.includes(canary), `파일에 범위 밖 값 ${canary}`).toBe(false);
  }
  expectNoConsoleErrors(op.errors, REAUTH_RETRY);
  expectNoConsoleErrors(cmd.errors, REAUTH_RETRY);
});

// ---------- T2-7: Firefox(G-4 (가)) ----------

test('F-03-8 T2-7 C-T59 ⑤·C-T19 ① Firefox: EXTRACTED 건을 보고 내려받으면 열람 기록, 제출 기록', async ({ browserName }) => {
  // skip-until: 2027-06-30 이 시험은 Firefox 몫(Chromium은 같은 흐름을 화면 재인증으로 T2-1~T2-3에서 본다) F-03-8-stage
  test.skip(browserName !== 'firefox', FIREFOX_ONLY);
  test.setTimeout(MULTI_REAUTH_TEST_TIMEOUT);
  await expectExtractStage();
  const fx = seedSubjects('T2-7');
  const op = who.operator;
  const cmd = who.commander;
  op.errors.splice(0);
  cmd.errors.splice(0);
  const request = await register(op.page, requestBody(fx, { kind: 'REPORT', requester: 'AGENCY', items: ['BOOKINGS', 'POSTS'], subjects: [{ kind: 'ACCOUNT_ID', value: fx.T1 }] }));

  // 추출 요청·승인은 REST, 재인증은 시험 도우미가 무대 패스키 재료로 서명한다(서명 횟수 = 무대 상태 + 1)
  const opToken = await reauthTokenByRest(op.page, (await stageStatus()).accounts.operator, 'AUTHORITY_DATA', status.previewUrl);
  const ext = await api(op.page, 'POST', `/v1/ops/compliance/data-requests/${request.requestId}/extraction-requests`, { dataItems: ['BOOKINGS', 'POSTS'], reason: `F-03-8-stage T2-7 ${fx.t}` }, { 'X-Reauth-Token': opToken });
  expect(ext.status, JSON.stringify(ext.body)).toBe(202);
  const cmdToken = await reauthTokenByRest(cmd.page, (await stageStatus()).accounts.commander, 'AUTHORITY_DATA', status.previewUrl);
  const appr = await api(cmd.page, 'POST', `/v1/ops/compliance/data-requests/${request.requestId}/approvals`, undefined, { 'X-Reauth-Token': cmdToken });
  expect(appr.status, JSON.stringify(appr.body)).toBe(200);
  await expect.poll(() => dbStatus(request.requestId), { timeout: 60_000 }).toBe('EXTRACTED');
  const stored = submissionDocs(request.requestId);
  expect(stored).toHaveLength(1);

  // 화면: 제출 파일 만듦·행 수 → 내려받기(해시 같음) → DATA_EXPORT 하나 → 제출 기록
  const { page } = cmd;
  await openItem(page, request.agency);
  const d = detail(page);
  await expect(badge(d, '제출 파일 만듦')).toBeVisible();
  await expectRowCountsLine(d, { BOOKINGS: 3, POSTS: 1 });
  await expect(d).toContainText(`SHA-256 ${stored[0].sha256.slice(0, 16)}…`);
  const bytes = await downloadSubmission(page);
  const sha = sha256Hex(bytes);
  expect(sha).toBe(stored[0].sha256);
  const exports = lines(psql('ops', `select admin_account_id::text from admin_data_access where action = 'DATA_EXPORT' and target_kind = 'DATA_REQUEST' and filter->>'requestId' = '${request.requestId}'`));
  expect(exports).toEqual([status.accounts.commander.id]);

  const localMinute = isoOf(Date.now() + 9 * 3_600_000).slice(0, 16);
  const recipient = `F-03-8-stage T2-7 ${fx.t} 신고기관`;
  await d.getByLabel('제출 일시', { exact: true }).fill(localMinute);
  await d.getByLabel('받는 기관', { exact: true }).fill(recipient);
  await d.getByLabel('낸 방법', { exact: true }).fill('직접 전달');
  await d.getByLabel('파일 SHA-256', { exact: true }).fill(sha);
  const submitted = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/submission`) && r.request().method() === 'POST', { timeout: API_TIMEOUT });
  await d.getByRole('button', { name: '제출 기록', exact: true }).click();
  expect((await submitted).status()).toBe(200);
  await expect(badge(d, '제출 기록됨')).toBeVisible({ timeout: API_TIMEOUT });
  expect(countOf('ops', `select count(*) from provision_ledger where request_id = '${request.requestId}' and encode(file_sha256, 'hex') = '${sha}'`)).toBe(1);

  expectNoConsoleErrors(op.errors, REAUTH_RETRY);
  expectNoConsoleErrors(cmd.errors, REAUTH_RETRY);
  await page.screenshot({ path: `${SHOT_DIR}scr032-extract-firefox.png`, fullPage: true });
});

// ---------- T2-6: 서버 탐침(브라우저 없음). 표 잠금이 다른 시험과 겹치지 않게 맨 뒤 ----------

/** 원천 넷과 그 원천이 읽는 표(각 서비스 adapters/db/drizzle-authority-*.ts) */
const SOURCES = [
  { service: 'identity', db: 'identity', table: 'account' },
  { service: 'purchase', db: 'purchase', table: 'purchase_order' },
  { service: 'payment', db: 'payment', table: 'payment' },
  { service: 'core', db: 'core', table: 'review' },
];

async function probe(service, token, deadlineMs) {
  const r = await stagePost('/stage/extract/probe', { service, token, ...(deadlineMs ? { deadlineMs } : {}) });
  expect(r.status, `탐침 ${service}/${token}: ${JSON.stringify(r.body)}`).toBe(200);
  return r.body;
}

test('F-03-8 T2-6 C-T77 ① 원천 넷이 운영 시작 파일에 실려 ops 토큰만 받는다: 무대 토큰 OK, 틀린 토큰 PERMISSION_DENIED', async ({ browserName }) => {
  // skip-until: 2027-06-30 브라우저와 상관없는 서버 확인이라 한 엔진에서만 F-03-8-stage
  test.skip(browserName !== 'chromium', SERVER_ONLY);
  await expectExtractStage();
  const got = {};
  for (const { service } of SOURCES) got[service] = [(await probe(service, 'stage')).code, (await probe(service, 'wrong')).code];
  expect(got).toEqual({ identity: ['OK', 'PERMISSION_DENIED'], purchase: ['OK', 'PERMISSION_DENIED'], payment: ['OK', 'PERMISSION_DENIED'], core: ['OK', 'PERMISSION_DENIED'] });
});

test('F-03-8 T2-6 control-tower §9 데드라인 원천 표가 잠기면 DEADLINE_EXCEEDED(서버가 먼저 끊음), 잠금이 풀리면 OK', async ({ browserName }) => {
  // skip-until: 2027-06-30 브라우저와 상관없는 서버 확인이라 한 엔진에서만 F-03-8-stage
  test.skip(browserName !== 'chromium', SERVER_ONLY);
  await expectExtractStage();
  const CALL_DEADLINE = 15_000;
  const heldLocks = (db, table) =>
    countOf(db, `select count(*) from pg_locks l join pg_class c on c.oid = l.relation where l.database = (select oid from pg_database where datname = current_database()) and c.relname = '${table}' and l.mode = 'AccessExclusiveLock' and l.granted`);
  for (const { service, db, table } of SOURCES) {
    // 그 표에 ACCESS EXCLUSIVE 잠금을 12초 [가정] 쥔 세션(무대 컨테이너 안에서 떠 있다). 잠금이 잡힐 때까지 조건 대기
    execFileSync('docker', ['exec', '-d', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-c', `begin; lock table ${table} in access exclusive mode; select pg_sleep(12); commit;`]);
    await expect.poll(() => heldLocks(db, table), { timeout: 10_000, message: `${db}.${table} 잠금이 잡히지 않았다` }).toBe(1);
    const held = await probe(service, 'stage', CALL_DEADLINE);
    expect({ service, code: held.code, details: held.details }).toEqual({ service, code: 'DEADLINE_EXCEEDED', details: expect.stringContaining(DEADLINE_DETAILS) });
    // 서버(원천 상한)가 먼저 끊었다: 클라이언트 마감까지 기다린 값이 아니다(M7)
    expect(held.elapsedMs, `${service} 걸린 시간`).toBeLessThan(CALL_DEADLINE);
    await expect.poll(() => heldLocks(db, table), { timeout: 20_000, message: `${db}.${table} 잠금이 풀리지 않았다` }).toBe(0);
    expect((await probe(service, 'stage', CALL_DEADLINE)).code, `${service} 잠금 푼 뒤 대조`).toBe('OK');
  }
});
