// F-04-9 부하 시험 기록 → 리플레이 파일 변환(LCH-215). 정본: docs/features/forensic-replay.md §4.2·§4.3·§5.4 '바꾸는 규칙',
// docs/verification.md §2.5 '기록 형식'. 계획 docs/review/plans/F-04-9.md §17.3.
// 입력은 실행 하나의 시험 기록 NDJSON이고, 결과가 ok인 queue_entry·queue_admit만 QUEUE_ENTER·ADMIT 사건으로 옮긴다(원천 SYNTHETIC).
// 기록 줄 검사는 시험 기록을 읽는 services/invariant-checker/src/records.ts와 같은 칸·값 규칙이다(모르는 종류·칸·값은 줄 번호와 함께 거절).
// 명령: node apps/forensics/scripts/loadtest-to-replay.mjs --in <ndjson> --run-id <id> --sale-start <ISO> --seats <n>
//   [--sections <n>] [--event <UUID>] [--bot-tiers <json>] --out <경로.arrow>
// 성공하면 끝 코드 0과 요약 JSON 한 줄, 인자·입력 오류나 출력 파일이 이미 있으면 끝 코드 2이고 파일을 쓰지 않는다.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  EVENT_KIND,
  LOBBY_MS,
  MAX_SEATS,
  MAX_WINDOW_MS,
  MIN_SEATS,
  SCHEMA_NAME,
  makeColumns,
} from '../src/entities/replay/model/events.ts';
import { encodeReplayFile } from '../src/features/scenario/model/replay-file.ts';

/** 기록 줄이 형식에 맞지 않는다. line은 1부터 센 입력 줄 번호다. */
export class LoadtestRecordError extends Error {
  /**
   * @param {number} line
   * @param {string} reason
   */
  constructor(line, reason) {
    super(`줄 ${line}: ${reason}`);
    this.name = 'LoadtestRecordError';
    this.line = line;
    this.reason = reason;
  }
}

// 기록 형식(docs/verification.md §2.5)의 칸 꼴: UUID, 오프셋이 있는 ISO 8601, 출력 가능 ASCII 1~200자, 실행 ID.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const REF = /^[\x21-\x7e]{1,200}$/;
const RUN_ID = /^[A-Za-z0-9._-]{1,64}$/;
const RESULTS = new Set(['ok', 'fail', 'unknown']);
const PGS = new Set(['TOSS', 'PORTONE', 'SIMULATOR']);
const MAX_LATENCY_MS = 65_535; // latency_ms는 uint16(정본 §4.2)
const MAX_SECTIONS = 65_535; // section은 uint16(정본 §4.2)

/** docs/verification.md §2.5 '기록 형식'의 종류별 칸(kind 빼고) */
const FIELDS = {
  queue_entry: ['event_id', 'account_ref', 'request_id', 'result', 'seq', 'generation', 'started_at', 'ended_at'],
  queue_admit: ['event_id', 'account_ref', 'request_id', 'result', 'seq', 'generation', 'started_at', 'ended_at'],
  queue_serving: ['event_id', 'serving', 'observed_at'],
  pg_charge: ['pg', 'payment_ref', 'order_ref', 'amount', 'status', 'approved_at', 'canceled_amount'],
};
const QUEUE_KIND = { queue_entry: EVENT_KIND.QUEUE_ENTER, queue_admit: EVENT_KIND.ADMIT };

const isIso = (value) => typeof value === 'string' && ISO.test(value) && !Number.isNaN(Date.parse(value));

/**
 * 변환 인자를 검사해 쓰기 좋은 꼴로 돌려준다. 틀리면 RangeError.
 * @param {{ runId: string, saleStart: string, seatCount: number, sectionCount?: number, eventId?: string, botTiers?: Map<string, number> }} opts
 */
function checkedOptions(opts) {
  const { runId, saleStart, seatCount, sectionCount = 1, eventId, botTiers } = opts ?? {};
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) throw new RangeError('실행 ID는 영문·숫자·._- 1~64자다');
  if (!isIso(saleStart)) throw new RangeError('판매 시작 시각은 오프셋이 있는 ISO 8601이다');
  if (!Number.isInteger(seatCount) || seatCount < MIN_SEATS || seatCount > MAX_SEATS) {
    throw new RangeError(`좌석 수는 ${MIN_SEATS}~${MAX_SEATS} 정수다`);
  }
  if (!Number.isInteger(sectionCount) || sectionCount < 1 || sectionCount > MAX_SECTIONS) {
    throw new RangeError(`구역 수는 1~${MAX_SECTIONS} 정수다`);
  }
  if (eventId !== undefined && (typeof eventId !== 'string' || !UUID.test(eventId))) throw new RangeError('회차는 UUID다');
  const tiers = new Map();
  if (botTiers !== undefined) {
    if (!(botTiers instanceof Map)) throw new RangeError('봇 등급 지도는 Map이다');
    for (const [account, tier] of botTiers) {
      if (typeof account !== 'string' || !REF.test(account)) throw new RangeError('봇 등급 지도의 계정 가명이 1~200자 출력 가능 ASCII가 아니다');
      if (!Number.isInteger(tier) || tier < 1 || tier > 3) throw new RangeError(`봇 등급은 1~3 정수다: ${account}`);
      tiers.set(account, tier);
    }
  }
  return { runId, saleMs: Date.parse(saleStart), seatCount, sectionCount, eventId: eventId?.toLowerCase(), tiers };
}

/**
 * 기록 한 줄을 읽어 검사한다. 빈 줄이면 null.
 * @returns {null | { kind: string, eventId?: string, record: Record<string, unknown> }}
 */
function parseLine(raw, line) {
  const text = raw.trim();
  if (text === '') return null;
  const fail = (reason) => {
    throw new LoadtestRecordError(line, reason);
  };
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    fail('JSON으로 읽을 수 없다');
  }
  if (typeof record !== 'object' || record === null || Array.isArray(record)) fail('JSON 객체가 아니다');
  const { kind } = record;
  // in은 객체가 원래 가진 이름(toString·__proto__)도 통과시킨다. 자기 칸인지로 본다
  if (typeof kind !== 'string' || !Object.hasOwn(FIELDS, kind)) fail(`모르는 종류: ${String(kind)}`);
  for (const key of Object.keys(record)) if (key !== 'kind' && !FIELDS[kind].includes(key)) fail(`${kind}에 없는 칸: ${key}`);

  const uuid = (key) => (typeof record[key] === 'string' && UUID.test(record[key]) ? record[key].toLowerCase() : fail(`${key}가 UUID가 아니다`));
  const ref = (key) => (typeof record[key] === 'string' && REF.test(record[key]) ? record[key] : fail(`${key}가 1~200자 출력 가능 ASCII가 아니다`));
  const iso = (key) => (isIso(record[key]) ? record[key] : fail(`${key}가 오프셋 있는 ISO 8601 시각이 아니다`));
  const int = (key, min) => (Number.isSafeInteger(record[key]) && record[key] >= min ? record[key] : fail(`${key}가 ${min} 이상 정수가 아니다`));
  const optInt = (key) => (record[key] === undefined || record[key] === null ? null : int(key, 0));

  if (kind === 'queue_entry' || kind === 'queue_admit') {
    const result = RESULTS.has(record.result) ? record.result : fail(`result는 ok·fail·unknown 가운데 하나다: ${String(record.result)}`);
    const seq = optInt('seq');
    const generation = optInt('generation');
    if (result === 'ok' && (seq === null || generation === null)) fail('result가 ok면 seq와 generation이 있어야 한다');
    const startedMs = Date.parse(iso('started_at'));
    const endedMs = Date.parse(iso('ended_at'));
    if (endedMs < startedMs) fail('ended_at이 started_at보다 앞이다');
    return { kind, eventId: uuid('event_id'), record: { account: ref('account_ref'), requestId: ref('request_id'), result, startedMs, endedMs } };
  }
  if (kind === 'queue_serving') {
    const eventId = uuid('event_id');
    int('serving', 0);
    iso('observed_at');
    return { kind, eventId, record: {} };
  }
  if (!PGS.has(record.pg)) fail(`pg는 TOSS·PORTONE·SIMULATOR 가운데 하나다: ${String(record.pg)}`);
  const amount = int('amount', 1);
  if (int('canceled_amount', 0) > amount) fail('canceled_amount가 amount보다 크다');
  ref('payment_ref');
  ref('order_ref');
  ref('status');
  if (record.approved_at !== null) iso('approved_at');
  return { kind, record: {} };
}

/**
 * 시험 기록 줄을 리플레이 파일의 메타와 열로 바꾼다(정본 §5.4 '바꾸는 규칙').
 * - 회차가 둘 이상인데 eventId를 고르지 않으면 둘째 회차가 처음 나온 줄에서 거절한다.
 * - 사건은 끝 시각 − 판매 시작 시각이고, 끝 시각 차례(같으면 입력 줄 차례)로 놓는다.
 * - 세션 번호는 옮기는 줄의 계정만 그 사건 차례로 처음 나온 차례에 0부터 받는다.
 * @param {Iterable<string>} lines
 * @param {{ runId: string, saleStart: string, seatCount: number, sectionCount?: number, eventId?: string, botTiers?: Map<string, number> }} opts
 */
export function convertLoadtestRecords(lines, opts) {
  const options = checkedOptions(opts);
  const skipped = { fail: 0, unknown: 0 };
  const ignored = { queue_serving: 0, pg_charge: 0, otherEvent: 0 };
  let outOfWindow = 0;
  let soleEventId;
  const moved = [];

  let line = 0;
  for (const raw of lines) {
    line += 1;
    const parsed = parseLine(raw, line);
    if (parsed === null) continue;
    if (parsed.eventId !== undefined && options.eventId === undefined) {
      if (soleEventId === undefined) soleEventId = parsed.eventId;
      else if (parsed.eventId !== soleEventId) throw new LoadtestRecordError(line, '기록에 회차가 둘 이상이다(바꿀 회차를 골라야 한다)');
    }
    if (parsed.kind === 'queue_serving' || parsed.kind === 'pg_charge') {
      ignored[parsed.kind] += 1;
      continue;
    }
    if (options.eventId !== undefined && parsed.eventId !== options.eventId) {
      ignored.otherEvent += 1;
      continue;
    }
    const { account, result, startedMs, endedMs } = parsed.record;
    if (result !== 'ok') {
      skipped[result] += 1;
      continue;
    }
    const tMs = endedMs - options.saleMs;
    if (tMs < -LOBBY_MS || tMs > MAX_WINDOW_MS) {
      outOfWindow += 1;
      continue;
    }
    moved.push({ tMs, kind: QUEUE_KIND[parsed.kind], account, latencyMs: Math.min(endedMs - startedMs, MAX_LATENCY_MS) });
  }

  // Array.prototype.sort는 안정 정렬이라 같은 시각은 입력 줄 차례를 지킨다
  moved.sort((a, b) => a.tMs - b.tMs);
  const sessionOf = new Map();
  const columns = makeColumns(moved.length);
  for (let i = 0; i < moved.length; i += 1) {
    const event = moved[i];
    let session = sessionOf.get(event.account);
    if (session === undefined) {
      session = sessionOf.size;
      sessionOf.set(event.account, session);
    }
    columns.t_ms[i] = event.tMs;
    columns.kind[i] = event.kind;
    columns.session[i] = session;
    columns.latency_ms[i] = event.latencyMs;
    columns.bot_tier[i] = options.tiers.get(event.account) ?? 0;
  }

  const eventId = options.eventId ?? soleEventId;
  const meta = {
    schema: SCHEMA_NAME,
    source: 'SYNTHETIC',
    seatCount: options.seatCount,
    sectionCount: options.sectionCount,
    saleStart: new Date(options.saleMs).toISOString(),
    loaderRunId: options.runId,
    ...(eventId === undefined ? {} : { eventId }),
  };
  // 알림 값: 옮긴 사건·세션 수, 결과가 ok가 아니어서 건너뛴 수, 다른 종류·회차라 무시한 수, 시간창 밖이라 버린 수.
  const report = { events: moved.length, sessions: sessionOf.size, skipped, ignored, outOfWindow };
  return { meta, columns, report };
}

const ARGS = {
  '--in': 'in',
  '--run-id': 'runId',
  '--sale-start': 'saleStart',
  '--seats': 'seats',
  '--sections': 'sections',
  '--event': 'event',
  '--bot-tiers': 'botTiers',
  '--out': 'out',
};
const REQUIRED = ['--in', '--run-id', '--sale-start', '--seats', '--out'];

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    const value = argv[i + 1];
    if (!Object.hasOwn(ARGS, name)) throw new RangeError(`모르는 인자: ${name}`);
    if (value === undefined || value.startsWith('--')) throw new RangeError(`${name}에 값이 없다`);
    values[ARGS[name]] = value;
  }
  for (const name of REQUIRED) if (values[ARGS[name]] === undefined) throw new RangeError(`${name}가 없다`);
  return values;
}

/** 봇 등급 지도 파일(계정 가명 → 1~3 JSON 객체)을 Map으로 읽는다. 값 검사는 변환 인자 검사가 한다 */
function readBotTiers(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new RangeError(`봇 등급 지도를 JSON으로 읽을 수 없다: ${path}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new RangeError('봇 등급 지도는 JSON 객체다');
  return new Map(Object.entries(parsed));
}

function runCli(argv) {
  const args = parseArgs(argv);
  const opts = {
    runId: args.runId,
    saleStart: args.saleStart,
    seatCount: Number(args.seats),
    ...(args.sections === undefined ? {} : { sectionCount: Number(args.sections) }),
    ...(args.event === undefined ? {} : { eventId: args.event }),
    ...(args.botTiers === undefined ? {} : { botTiers: readBotTiers(args.botTiers) }),
  };
  const text = readFileSync(args.in, 'utf8').replace(/^﻿/, '');
  const { meta, columns, report } = convertLoadtestRecords(text.split(/\r?\n/), opts);
  const bytes = encodeReplayFile(meta, columns);
  // wx: 출력 파일이 이미 있으면 덮지 않고 실패한다
  writeFileSync(args.out, bytes, { flag: 'wx' });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { loaderRunId: meta.loaderRunId, ...report, bytes: bytes.byteLength, sha256 };
}

const isCli = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isCli) {
  try {
    process.stdout.write(`${JSON.stringify(runCli(process.argv.slice(2)))}\n`);
  } catch (err) {
    const reason = err?.code === 'EEXIST' ? `출력 파일이 이미 있다: ${err.path}` : err?.code === 'ENOENT' ? `파일이 없다: ${err.path}` : err?.message ?? String(err);
    process.stderr.write(`오류: ${reason}\n`);
    process.exitCode = 2;
  }
}
