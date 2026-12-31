// 불변식 검사기(services/invariant-checker)를 켜져 있는 로컬 DB에 돌리고, 이 회차에 걸린 위반만 고른다.
// 검사기는 DB 전체를 읽는다. 소유자의 다른 시험 자료에서 나온 위반은 세지 않고 따로 알린다.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lit } from './stage.mjs';

const RESULT_LINE = /^(\w+) (PASS|FAIL|SKIPPED)/;

/** 이 회차에 딸린 ID. 위반 줄에 이 가운데 하나라도 있으면 이 회차의 위반이다 */
function ownIdsOf(stage, eventId) {
  const id = lit(eventId);
  return new Set([
    eventId,
    ...stage.rows('purchase', `select id from purchase_order where event_id = ${id}`).map((r) => r.id),
    ...stage.rows('payment', `select id, pg_payment_ref as ref from payment where event_id = ${id}`).flatMap((r) => [r.id, r.ref]),
    ...stage.rows('payment', `select id from settlement_statement where event_id = ${id}`).map((r) => r.id),
    ...stage.rows('ticket', `select id from ticket where event_id = ${id}`).map((r) => r.id),
  ]);
}

/**
 * @param {readonly object[]} ledger 결제사 흉내의 원장(simulatorOf(stage).ledger()). 이 회차의 결제만 견준다
 * @returns {Promise<{ results: Record<string, 'PASS' | 'FAIL' | 'SKIPPED'>, own: Record<string, object[]>, truncated: string[] }>} own은 이 회차의 위반
 */
export async function checkInvariants(stage, eventId, ledger) {
  const { runCli } = await import(pathToFileURL(join(stage.serverRoot, 'services', 'invariant-checker', 'dist', 'cli-main.js')).href);
  const ownIds = ownIdsOf(stage, eventId);
  const [{ pg } = {}] = stage.rows('payment', `select distinct pg from payment where event_id = ${lit(eventId)}`);
  const dir = mkdtempSync(join(tmpdir(), 'peaket-flow-'));
  try {
    const records = join(dir, 'records.ndjson');
    // 정산을 보려고 결제사 이름을 바꿔 적었으면 결제사 원장도 같은 이름으로 견준다
    writeFileSync(records, ledger.filter((r) => ownIds.has(r.payment_ref)).map((r) => `${JSON.stringify({ ...r, pg })}\n`).join(''));
    const url = (db) => `postgres://postgres:${encodeURIComponent(stage.secrets.dbPassword)}@127.0.0.1:55432/${db}`;
    const env = {
      INVARIANT_CHECK_DB_URL: url('postgres'),
      INVARIANT_PURCHASE_DB_URL: url('peaket_demo_purchase'),
      INVARIANT_PAYMENT_DB_URL: url('peaket_demo_payment'),
      INVARIANT_TICKET_DB_URL: url('peaket_demo_ticket'),
    };
    const lines = [];
    const errors = [];
    const code = await runCli(['--out', dir, '--records', records], env, { stdout: (s) => lines.push(s), stderr: (s) => errors.push(s) });
    if (code === 2) throw new Error(`불변식 검사를 하지 못했습니다: ${errors.join(' ').trim()}`);
    const results = Object.fromEntries(lines.map((l) => RESULT_LINE.exec(l)).filter(Boolean).map(([, id, result]) => [id, result]));
    return { results, ...ownViolations(readFileSync(join(dir, 'invariants-detail.ndjson'), 'utf8'), ownIds) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * 위반 줄 가운데 이 회차의 ID가 든 것만 불변식마다 모은다. 위반이 많아 줄이 잘린 불변식은 이 회차가 깨끗한지 알 수 없어 truncated에 적는다
 * @returns {{ own: Record<string, object[]>, truncated: string[] }}
 */
export function ownViolations(ndjson, ownIds) {
  const own = {};
  const truncated = [];
  for (const line of ndjson.split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (row.truncated !== undefined) truncated.push(row.id);
    else if ([...ownIds].some((id) => line.includes(id))) (own[row.id] ??= []).push(row);
  }
  return { own, truncated };
}
