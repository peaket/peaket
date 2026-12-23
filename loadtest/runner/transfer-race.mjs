#!/usr/bin/env node
// R-T5 양도 경합의 준비와 판정(docs/features/transfer-refund.md §11 R-T5, 시나리오 ../scenarios/transfer-race.js, 쓰는 법 loadtest/README.md '양도 경합(R-T5)').
//   seed  --dir <폴더> [--iterations 1000]          계획(plan.json), 시험 키(keys.json), 공개키 목록(jwks.json), 넣을 SQL 둘, 읽을 SQL(state.sql), 취소할 회차 목록을 만든다
//   sign  --dir <폴더> --issuer <발급자> --scan-url <스캔 주소> [--transfer-ref-secret <비밀>]   한 번만 쓰는 재인증 토큰·기기 증명을 만든다(수명 5분, 시작 직전에)
//   judge --dir <폴더>                              기록(console.ndjson)·요약(summary.json)·DB 상태(state.json)로 verdict.json을 쓴다. 통과 0, 실패·판정 못 함 1
// Docker·k6·클러스터를 부르지 않는다. 키와 토큰은 측정 무대 전용이고 폴더는 .cache 아래에 둔다.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign as signBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { branchOf, httpWinnerProblem, RACE_BRANCHES } from '../lib/transfer-race.mjs';

/** 재인증 토큰 수명 5분(transfer-refund §3.1 '한 번 쓰기'). 기기 증명의 iat 허용 창도 ±5분이다(offline-gate §6.1) */
const TOKEN_TTL_S = 300;
const GATE_ZONE = 'A';
/** 회차 취소가 없는 갈래는 한 회차에 표를 이만큼 둔다 */
const TICKETS_PER_EVENT = 100;

// ─────────── 준비 ───────────

/** 반복마다 표 한 장. 회차 취소가 끼는 갈래는 회차도 한 반복이 혼자 쓴다(취소는 그 회차의 표를 모두 끝낸다) */
export function racePlan(iterations, { uuid = randomUUID, bytes = randomBytes } = {}) {
  if (!Number.isSafeInteger(iterations) || iterations < 1) throw new Error('--iterations는 1 이상 정수다');
  let shared;
  let left = 0;
  const rows = Array.from({ length: iterations }, (_, i) => {
    const branch = branchOf(i);
    const own = RACE_BRANCHES[branch].race.includes('cancel');
    if (!own && left === 0) [shared, left] = [uuid(), TICKETS_PER_EVENT];
    if (!own) left -= 1;
    return {
      i, branch, ticketId: uuid(), eventId: own ? uuid() : shared, orderId: uuid(), seatId: uuid(), offerId: uuid(),
      gateZone: GATE_ZONE, keyId: bytes(8).toString('base64url'),
      keys: Object.fromEntries(['accept', 'reject', 'withdraw', 'return1', 'return2', 'cancel', 'scan'].map((k) => [k, uuid()])),
    };
  });
  return { iterations, accounts: { a: uuid(), b: uuid() }, sessionId: uuid(), scannerSessionId: uuid(), deviceId: uuid(), promoterId: uuid(), rows };
}

const newKey = () => {
  const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const kid = thumbprint({ x, y });
  return { kty: 'EC', crv: 'P-256', x, y, d, kid };
};
/** RFC 7638 지문(기기 원장의 credential_thumbprint와 같은 식) */
const thumbprint = ({ x, y }) => createHash('sha256').update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y })).digest('base64url');
const publicOf = ({ kty, crv, x, y }) => ({ kty, crv, x, y });

const lit = (v) => (v === null ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const hex = (b64url) => Buffer.from(b64url, 'base64url').toString('hex');
const raw = (sql) => ({ sql });
const insert = (table, rows) => {
  if (rows.length === 0) return '';
  const cols = Object.keys(rows[0]);
  return `insert into ${table} (${cols.join(', ')}) values\n${rows.map((r) => `(${cols.map((c) => (r[c]?.sql ?? lit(r[c]))).join(', ')})`).join(',\n')};\n`;
};

/** ticket DB에 넣을 표·입장 키·스캐너 기기와 배치. 공연 시작은 30일 뒤라 양도 마감·입장 동결에 걸리지 않는다 */
export function ticketSeedSql(plan, deviceKey) {
  const { a } = plan.accounts;
  const scanEvents = [...new Set(plan.rows.filter((r) => RACE_BRANCHES[r.branch].race.includes('scan')).map((r) => r.eventId))];
  return `begin;\n${[
    insert('ticket', plan.rows.map((r) => ({
      id: r.ticketId, account_id: a, payer_account_id: a, order_id: r.orderId, event_id: r.eventId, seat_id: r.seatId, gate_zone: r.gateZone, status: 'ACTIVE', issue_generation: 1,
      qr_payload: `PEAKET1:${r.ticketId}`, key_hash: createHash('sha256').update(r.ticketId).digest('hex'), event_starts_at: raw("now() + interval '30 days'"), created_at: raw('now()'),
    }))),
    // 공개키는 길이만 맞춘 값이다: 서버는 스캔을 받을 때 서명이 아니라 keyId의 유효·폐기만 본다
    insert('device_key', plan.rows.map((r) => ({ id: r.seatId, ticket_id: r.ticketId, key_id: raw(`'\\x${hex(r.keyId)}'`), public_key: raw(`'\\x02${createHash('sha256').update(r.keyId).digest('hex')}'`), account_id: a, reason: 'ISSUE', registered_at: raw('now()') }))),
    insert('scanner_device', [{ id: plan.deviceId, promoter_id: plan.promoterId, name: 'R-T5', status: 'ACTIVE', credential_type: 'DEVICE_KEY', credential_thumbprint: raw(`'\\x${hex(thumbprint(deviceKey))}'`), enrolled_by: a, enrolled_at: raw('now()') }]),
    insert('scanner_placement', scanEvents.map((e) => ({ event_id: e, scanner_device_id: plan.deviceId, gate_zone: GATE_ZONE, mode: 'IN', set_by: a, set_at: raw('now()') }))),
  ].join('')}commit;\n`;
}

/** purchase DB에 넣을 확정 주문(회차 취소 갈래만). 일괄 환불은 이 주문에서 대상 표를 고른다 */
export function purchaseSeedSql(plan) {
  const rows = plan.rows.filter((r) => RACE_BRANCHES[r.branch].race.includes('cancel'));
  const now = raw('now()');
  return `begin;\n${[
    insert('purchase_order', rows.map((r) => ({ id: r.orderId, account_id: plan.accounts.a, event_id: r.eventId, status: 'CONFIRMED', amount: 10000, event_seq: 1, idempotency_key: `r-t5-${r.orderId}`, consent_version: 'v1', seat_assignment: 'PICK', created_at: now, hold_id: r.offerId, purchase_session_id: r.orderId }))),
    insert('order_event', rows.map((r) => ({ order_id: r.orderId, seq: 1, from_status: null, to_status: 'CONFIRMED', cause: 'T8', actor: 'system:r-t5', occurred_at: now }))),
    insert('order_item', rows.map((r) => ({ order_id: r.orderId, line_no: 1, seat_id: r.seatId, tier: 'VIP', section_id: 'A', unit_price: 10000, ticket_id: r.ticketId }))),
    insert('payment_attempt', rows.map((r) => ({ id: r.orderId, order_id: r.orderId, pg: 'TOSS', status: 'ACCEPTED', created_at: now }))),
  ].join('')}commit;\n`;
}

/** 끝난 뒤 ticket DB에서 읽을 것(psql -qtA 한 줄 JSON). 표는 이 준비의 결제자로 고른다 */
export function stateSql(plan) {
  const mine = `(select id from ticket where payer_account_id = ${lit(plan.accounts.a)})`;
  const ms = (c) => `(extract(epoch from ${c}) * 1000)::float8`;
  const list = (cols, from) => `(select coalesce(json_agg(json_build_object(${cols.map(([k, v]) => `'${k}', ${v}`).join(', ')})), '[]'::json) from ${from})`;
  return `select json_build_object(
'tickets', ${list([['ticketId', 'id'], ['accountId', 'account_id'], ['status', 'status'], ['transferPending', 'transfer_pending']], `ticket where id in ${mine}`)},
'offers', ${list([['offerId', 'id'], ['ticketId', 'ticket_id'], ['status', 'status'], ['withdrawReason', 'withdraw_reason']], `transfer_offer where ticket_id in ${mine}`)},
'returns', ${list([['ticketId', 'ticket_id']], `ticket_return where ticket_id in ${mine}`)},
'scans', ${list([['ticketId', 'ticket_id'], ['result', 'result'], ['reason', 'reason'], ['scannedAtMs', ms('scanned_at_device')]], `scan_event where ticket_id in ${mine}`)},
'cancellations', ${list([['ticketId', 'ticket_id'], ['result', 'result'], ['cancelledAtMs', ms('cancelled_at')]], `ticket_cancellation where ticket_id in ${mine}`)},
'activeKeys', ${list([['ticketId', 'ticket_id'], ['accountId', 'account_id']], `device_key where revoked_at is null and ticket_id in ${mine}`)});
`;
}

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function signJwt(jwk, header, claims) {
  const head = `${b64({ alg: 'ES256', ...header })}.${b64(claims)}`;
  const key = createPrivateKey({ key: { ...publicOf(jwk), d: jwk.d }, format: 'jwk' });
  return `${head}.${signBytes('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

/** 요청마다 다른 재인증 토큰과 기기 증명을 붙인 k6 입력. 토큰은 jti를 한 번만 쓸 수 있어 나눠 쓰지 않는다 */
export function signedInput(plan, keys, { issuer, scanUrl, nowMs, recipientRef }) {
  const iat = Math.floor(nowMs / 1000);
  const reauth = (accountId, act, op) => signJwt(keys.reauth, { typ: 'reauth+jwt', kid: keys.reauth.kid }, { iss: issuer, aud: 'fan', sub: accountId, sid: plan.sessionId, act, op, jti: randomUUID(), iat, exp: iat + TOKEN_TTL_S });
  const { a, b } = plan.accounts;
  const rows = plan.rows.map((r) => {
    const { before, race } = RACE_BRANCHES[r.branch];
    const has = (action) => before.includes(action) || race.includes(action);
    return {
      ...r,
      reauth: {
        ...(has('offer') ? { offer: reauth(a, 'FAN_HIGH_RISK', 'TRANSFER_REQUEST') } : {}),
        ...(has('return1') ? { return1: reauth(b, 'FAN_SENSITIVE', 'TICKET_RETURN'), return2: reauth(b, 'FAN_SENSITIVE', 'TICKET_RETURN') } : {}),
      },
      ...(has('scan') ? { dpop: signJwt(keys.device, { typ: 'dpop+jwt', jwk: publicOf(keys.device) }, { jti: randomUUID(), htm: 'POST', htu: scanUrl, iat }) } : {}),
    };
  });
  return { accounts: plan.accounts, sessionId: plan.sessionId, scannerSessionId: plan.scannerSessionId, expiresAtMs: (iat + TOKEN_TTL_S) * 1000, ...(recipientRef ? { recipientRef } : {}), rows };
}

// ─────────── 판정 ───────────

/** 콘솔 기록에서 경합 줄만 */
export function raceRecords(text) {
  return String(text ?? '').split(/\r?\n/).flatMap((line) => {
    if (!line.startsWith('{')) return [];
    try {
      const o = JSON.parse(line);
      return o?.type === 'transfer_race' ? [o] : [];
    } catch {
      return [];
    }
  });
}

const groupBy = (list) => {
  const m = new Map();
  for (const x of list ?? []) m.set(x.ticketId, [...(m.get(x.ticketId) ?? []), x]);
  return (id) => m.get(id) ?? [];
};

/** 한 반복의 승자. verdict는 one(하나) · fail(하나가 아님) · undecided(지금 정본으로 가릴 수 없음) */
function winnerOf(r, db) {
  const offer = db.offers(r.ticketId)[0];
  const cancel = db.cancellations(r.ticketId).find((c) => c.result === 'EVENT_CANCELED');
  const scan = db.scans(r.ticketId)[0];
  const accepted = r.results.accept === 'ok';
  const one = (winner) => ({ verdict: 'one', winner });
  const fail = (why) => ({ verdict: 'fail', why });
  const undecided = (why) => ({ verdict: 'undecided', why });
  if (r.branch === 'scan-cancel') {
    if (!scan) return undecided('스캔 기록이 DB에 없다');
    if (!cancel) return undecided('회차 취소가 표를 끝내지 않았다');
    if (scan.result !== 'PASS') return scan.reason === 'TICKET_CANCELLED' ? one('cancel') : fail(`스캔이 취소가 아닌 까닭으로 거절됐다: ${scan.reason}`);
    if (scan.scannedAtMs >= cancel.cancelledAtMs) return fail('취소한 뒤에 찍은 스캔이 통과했다');
    return undecided('스캔 통과와 회차 취소가 둘 다 됐다. transfer-refund §4(하나만 성공)와 §5(회차 취소는 입장과 관계없이 환급)가 다르게 말한다');
  }
  if (r.branch === 'accept-cancel') {
    if (!cancel) return undecided('회차 취소가 표를 끝내지 않았다');
    // 겨루는 것은 양도 요청이다: 수락됐거나 EVENT_CANCELLED로 철회됐거나 하나다(§5 '진행 중인 양도 요청')
    if (accepted && offer?.status === 'ACCEPTED') return one('accept');
    if (!accepted && offer?.status === 'WITHDRAWN' && offer.withdrawReason === 'EVENT_CANCELLED') return one('cancel');
    return fail(`수락 응답(${r.results.accept})과 요청 상태(${offer?.status ?? '없음'}/${offer?.withdrawReason ?? '-'})가 맞지 않는다`);
  }
  if (r.branch === 'accept-scan') {
    if (!scan) return undecided('스캔 기록이 DB에 없다');
    const passed = scan.result === 'PASS';
    if (accepted && passed) return fail('수락과 옛 QR의 입장 스캔이 둘 다 됐다(§9 4번은 스캔이 먼저면 수락 409)');
    if (accepted) return scan.reason === 'KEY_REVOKED' ? one('accept') : fail(`스캔이 키 폐기가 아닌 까닭으로 거절됐다: ${scan.reason}`);
    return passed ? one('scan') : fail('수락도 스캔도 되지 않았다');
  }
  const wins = RACE_BRANCHES[r.branch].race.filter((a) => r.results[a] === 'ok');
  if (httpWinnerProblem(r.branch, r.results)) return fail(`이긴 동작이 ${wins.length}개다`);
  const expected = { accept: 'ACCEPTED', reject: 'REJECTED', withdraw: 'WITHDRAWN', return1: 'ACCEPTED', return2: 'ACCEPTED' }[wins[0]];
  if (offer?.status !== expected) return fail(`이긴 동작(${wins[0]})과 요청 상태(${offer?.status ?? '없음'})가 맞지 않는다`);
  if (r.branch === 'return-return' && db.returns(r.ticketId).length !== 1) return fail(`돌려주기 기록이 ${db.returns(r.ticketId).length}개다`);
  return one(wins[0]);
}

/** 한 표의 주인이 하나이고 응답으로 셈한 주인과 같은가. 문제가 없으면 null */
function ownerProblem(r, db, { a, b }) {
  const t = db.tickets(r.ticketId);
  if (t.length !== 1) return `표가 ${t.length}행이다`;
  const expected = r.results.accept === 'ok' && r.results.return1 !== 'ok' && r.results.return2 !== 'ok' ? b : a;
  if (t[0].accountId !== expected) return `보유자가 ${t[0].accountId === a ? '보낸 사람' : t[0].accountId === b ? '받은 사람' : '모르는 계정'}인데 응답으로는 ${expected === a ? '보낸 사람' : '받은 사람'}이다`;
  if (t[0].transferPending || db.offers(r.ticketId).some((o) => o.status === 'OFFERED')) return '끝난 뒤에도 양도 요청이 열려 있다';
  if (db.offers(r.ticketId).filter((o) => o.status === 'ACCEPTED').length > 1) return '수락된 요청이 둘 이상이다';
  const keys = db.activeKeys(r.ticketId);
  if (keys.length > 1) return `유효한 입장 키가 ${keys.length}개다`;
  if (keys.some((k) => k.accountId !== t[0].accountId)) return '보유자가 아닌 계정의 입장 키가 살아 있다';
  return null;
}

/**
 * 판정. '통과'는 모든 반복이 하나만 성공하고, 모든 표의 주인이 하나이고, 뜻밖 응답·놓친 반복이 0일 때뿐이다.
 * 자료가 빠졌거나 정본이 가르지 못하는 반복이 있으면 '판정 못 함'이다(통과로 세지 않는다).
 */
export function judgeTransferRace({ plan, records, state, dropped }) {
  const db = Object.fromEntries(['tickets', 'offers', 'returns', 'scans', 'cancellations', 'activeKeys'].map((k) => [k, groupBy(state[k])]));
  const branches = {};
  const errors = {};
  const examples = [];
  const owners = { checked: 0, violations: 0 };
  const seen = new Set();
  let failed = 0;
  let undecided = 0;
  let expectedLosses = 0;
  let unexpected = 0;
  // 같은 까닭은 셋까지만 남긴다. 많은 까닭 하나가 드문 까닭을 밀어내지 않게 한다
  const example = (r, why) => {
    if (examples.filter((e) => e.why === why).length < 3) examples.push({ i: r.i, branch: r.branch, ticketId: r.ticketId, why });
  };
  for (const r of records) {
    if (seen.has(r.i)) throw new Error(`같은 반복이 두 번 기록됐다: ${r.i}(다른 실행의 기록이 섞였다)`);
    seen.add(r.i);
    if (plan.rows[r.i]?.ticketId !== r.ticketId) throw new Error(`반복 ${r.i}의 표가 계획과 다르다(다른 실행의 기록이다)`);
    const b = (branches[r.branch] ??= { total: 0, one: 0, fail: 0, undecided: 0, error: 0, winners: {} });
    b.total += 1;
    expectedLosses += Object.values(r.results).filter((x) => x === 'lost').length;
    const bad = Object.entries(r.results).filter(([, x]) => x === 'error');
    unexpected += bad.length;
    for (const [action] of bad) {
      const { status, type } = r.responses[action];
      const key = `${r.branch} ${action} ${status} ${type ?? '-'}`;
      errors[key] = (errors[key] ?? 0) + 1;
    }
    owners.checked += 1;
    const owner = ownerProblem(r, db, plan.accounts);
    if (owner) {
      owners.violations += 1;
      example(r, owner);
    }
    if (bad.length > 0) {
      b.error += 1;
      continue;
    }
    const w = winnerOf(r, db);
    b[w.verdict] += 1;
    if (w.verdict === 'one') b.winners[w.winner] = (b.winners[w.winner] ?? 0) + 1;
    else example(r, w.why);
    if (w.verdict === 'fail') failed += 1;
    if (w.verdict === 'undecided') undecided += 1;
  }
  const reasons = [];
  if (owners.violations > 0) reasons.push(`주인이 하나가 아니거나 응답과 다른 표 ${owners.violations}장`);
  if (failed > 0) reasons.push(`하나만 성공하지 않은 반복 ${failed}번`);
  if (unexpected > 0) reasons.push(`뜻밖 응답 ${unexpected}건`);
  const broken = reasons.length > 0;
  if (undecided > 0) reasons.push(`정본이나 자료가 가르지 못한 반복 ${undecided}번`);
  if (records.length < plan.iterations) reasons.push(`기록이 모자란다(${records.length}/${plan.iterations})`);
  if (!Number.isFinite(dropped)) reasons.push('놓친 반복 수를 모른다(요약이 없다)');
  else if (dropped > 0) reasons.push(`놓친 반복 ${dropped}번`);
  const warnings = Object.entries(branches).filter(([, b]) => b.one > 0 && Object.keys(b.winners).length === 1).map(([name, b]) => `${name}은 ${Object.keys(b.winners)[0]}만 이겼다. 두 요청이 실제로 겹쳤는지 서버 시각으로 확인한다`);
  return { requirement: 'R-T5', verdict: broken ? '실패' : reasons.length > 0 ? '판정 못 함' : '통과', reasons, warnings, iterations: records.length, dropped: dropped ?? null, owners, expectedLosses, unexpected, errors, branches, examples };
}

// ─────────── 명령 ───────────

const readJson = (dir, name) => JSON.parse(readFileSync(join(dir, name), 'utf8'));

async function main(argv) {
  const [command, ...rest] = argv;
  const allowed = { seed: ['--dir', '--iterations'], sign: ['--dir', '--issuer', '--scan-url', '--transfer-ref-secret'], judge: ['--dir'] }[command];
  if (!allowed) throw new Error('쓰는 법: node loadtest/runner/transfer-race.mjs seed|sign|judge --dir <폴더> [...] (loadtest/README.md)');
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!allowed.includes(rest[i]) || rest[i + 1] === undefined) throw new Error(`모르는 인자이거나 값이 없다: ${rest[i]}`);
    flags[rest[i]] = rest[i + 1];
  }
  const need = (name) => flags[name] ?? (() => { throw new Error(`${name}가 필요하다`); })();
  const dir = resolve(need('--dir'));
  const write = (name, v) => writeFileSync(join(dir, name), typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  if (command === 'seed') {
    mkdirSync(dir, { recursive: true });
    const plan = racePlan(Number(flags['--iterations'] ?? 1000));
    const keys = { reauth: newKey(), device: newKey() };
    write('plan.json', plan);
    write('keys.json', keys);
    write('jwks.json', { keys: [{ ...publicOf(keys.reauth), kid: keys.reauth.kid, alg: 'ES256', use: 'sig' }] });
    write('seed-ticket.sql', ticketSeedSql(plan, keys.device));
    write('seed-purchase.sql', purchaseSeedSql(plan));
    write('state.sql', stateSql(plan));
    // 회차 취소는 purchase-svc가 그 회차의 판매 설정을 읽는다. 무대가 준비할 회차 목록이다
    write('cancel-events.txt', plan.rows.filter((r) => RACE_BRANCHES[r.branch].race.includes('cancel')).map((r) => `${r.eventId}\n`).join(''));
    console.log(`표 ${plan.rows.length}장, 회차 ${new Set(plan.rows.map((r) => r.eventId)).size}개를 ${dir}에 준비했다`);
    return 0;
  }
  if (command === 'sign') {
    const plan = readJson(dir, 'plan.json');
    const nowMs = Date.now();
    let recipientRef;
    if (flags['--transfer-ref-secret']) {
      // 참조 식을 옮겨 적지 않고 서버 원본을 쓴다(Node 24가 타입을 지우고 읽는다)
      const { signRecipientRef } = await import('../../services/ticket-svc/src/modules/ticket/domain/transfer.ts');
      recipientRef = signRecipientRef({ secret: flags['--transfer-ref-secret'], accountId: plan.accounts.b, expiresAtMs: nowMs + 10 * 60_000 });
    }
    const input = signedInput(plan, readJson(dir, 'keys.json'), { issuer: need('--issuer'), scanUrl: need('--scan-url'), nowMs, recipientRef });
    write('input.json', JSON.stringify(input));
    console.log(`${join(dir, 'input.json')}: ${new Date(input.expiresAtMs).toISOString()}까지 쓸 수 있다`);
    return 0;
  }
  const out = judgeTransferRace({
    plan: readJson(dir, 'plan.json'),
    records: raceRecords(readFileSync(join(dir, 'console.ndjson'), 'utf8')),
    state: readJson(dir, 'state.json'),
    // k6는 놓친 반복이 없으면 이 지표를 아예 싣지 않는다. 요약 파일이 있으면 0이다
    dropped: readJson(dir, 'summary.json').metrics.dropped_iterations?.values?.count ?? 0,
  });
  write('verdict.json', out);
  console.log(JSON.stringify(out, null, 2));
  return out.verdict === '통과' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e) => {
      console.error(e.message);
      process.exitCode = 2;
    },
  );
}
