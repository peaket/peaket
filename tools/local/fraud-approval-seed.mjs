#!/usr/bin/env node
// F-04-15-stage 합성 FRAUD_ACTION 승인 업무 시드(LCH-310).
// 정본: docs/review/plans/F-04-15-stage.md §3.1~§3.2·§4.1, docs/api/openapi.yaml ApprovalRequest·FraudCaseSummary,
// docs/design/d5-screen-blueprint.md §7.7, docs/data.md fraud_case·fraud_cluster.
//
// - `syntheticFraudApprovals`는 같은 태그에 늘 같은 기록(깊이 같은 객체)을 만든다. 모든 ID는
//   sha256('peaket-fraud-seed:' + 태그 + ':' + 자리)에서 뽑은 UUID 꼴이고, 사건 의견·기록 메모는 '[합성 시드]'로 시작한다.
// - `applyFraudApprovalSeed`는 가짜 저장소(단위 시험)와 Drizzle 저장소(통합 시험·무대)에 같은 순서로 넣는다.
//   이미 있는 승인 업무는 건너뛰므로 같은 태그를 두 번 넣어도 업무·사건 수가 늘지 않는다.
// - `identitySeedRowsFor`는 승인 대상 팬 계정의 identity `account`(ACTIVE) 행과 본인확인 행을 만든다.
//   본인확인 행이 없으면 RESTRICT 실행의 SetRestrictedCiHold가 NO_VERIFICATION으로 끝난다(계획 '감독에게' 4, M12).
// - CLI는 `PEAKET_ENV`가 local·ci이고, 주소의 DB 호스트가 루프백일 때, `--apply`일 때만 DB에 닿는다.
//   `--check`는 DB에 닿지 않고 ops-svc dist도 읽지 않는다. 표준 출력은 한 줄 JSON이며 접속 주소·비밀을 싣지 않는다.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SEED_ENVS = ['local', 'ci'];
export const SEED_VARIANTS = ['restrict', 'cancel', 'own'];
const DAY_MS = 86_400_000;
const RULE_VERSION = 'stage-seed-1';
const SOURCE_RECORD_PREFIX = 'STAGE_FRAUD_SEED:';
const SYNTHETIC_PREFIX = '[합성 시드]';
/** identity account.created_at에 쓰는 고정 시각(같은 태그는 늘 같은 값). 실제 값은 시험이 보지 않는다 */
const SEED_ACCOUNT_CREATED_AT_MS = Date.parse('2026-01-01T00:00:00.000Z');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** @param {unknown} v @returns {string} */
const asString = (v) => (typeof v === 'string' ? v : '');
/** @param {string} text @returns {string} */
const hex = (text) => createHash('sha256').update(text).digest('hex');
/** @param {string} text @returns {Buffer} */
const bytes = (text) => createHash('sha256').update(text).digest();

/**
 * 태그·자리에서 뽑은 UUID 꼴 ID. 같은 태그·자리는 같고, 다른 태그는 겹치지 않는다
 * @param {string} tag @param {string} slot @returns {string}
 */
function idOf(tag, slot) {
  const h = hex(`peaket-fraud-seed:${tag}:${slot}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * 요청·기한·마감을 UTC 15:30(KST 다음 날 00:30)으로 맞춘다. 지금보다 뒤면 하루 앞으로 당긴다
 * @param {number} nowMs @returns {number}
 */
function requestedAtMsOf(nowMs) {
  const d = new Date(nowMs);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 30, 0, 0);
  if (at > nowMs) at -= DAY_MS;
  return at;
}

/** @param {unknown} v @returns {boolean} */
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

/**
 * URL의 호스트가 루프백인가. 주소를 읽지 못하면 거짓
 * @param {unknown} url @returns {boolean}
 */
function loopbackUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** @param {string} message @returns {{ ok: false, code: 2, message: string }} */
const guardFail = (message) => ({ ok: false, code: 2, message });

/**
 * 시드 CLI의 막는 장치(계획 §3.1). 저장소를 만들기 전에 모두 판정한다.
 * identityDatabaseUrl에는 함수 인자(단위 시험)나 main이 넘긴 PEAKET_IDENTITY_DATABASE_URL 환경 값이 들어온다.
 * @param {{ env: string | undefined, databaseUrl?: string, identityDatabaseUrl?: string, argv: readonly string[] }} i
 * @returns {{ ok: true, mode: '--check' | '--apply', tag: string, variants: readonly ('restrict' | 'cancel' | 'own')[] } | { ok: false, code: 2, message: string }}
 */
export function seedGuard(i) {
  const env = i.env;
  if (env === undefined || !SEED_ENVS.includes(env)) {
    return guardFail(`PEAKET_ENV=${env === undefined ? '(없음)' : env === '' ? '(빈 값)' : env}은 시드에 쓸 수 없습니다(local·ci만)`);
  }
  const argv = Array.isArray(i.argv) ? i.argv.map(String) : [];
  /** @type {Map<string, string>} */
  const values = new Map();
  /** @type {'--check' | '--apply' | undefined} */
  let mode;
  for (let n = 0; n < argv.length; n += 1) {
    const arg = argv[n];
    if (arg !== '--check' && arg !== '--apply' && !['--tag', '--variant', '--requester', '--owner', '--event', '--identity-database-url'].includes(arg)) {
      return guardFail(`모르는 인자입니다: ${arg}`);
    }
    if (arg === '--check' || arg === '--apply') {
      if (mode !== undefined) return guardFail('--check와 --apply는 하나만 준다(같은 것을 두 번 줄 수 없다)');
      mode = arg;
      continue;
    }
    if (values.has(arg)) return guardFail(`같은 인자를 두 번 주었습니다: ${arg}`);
    const value = argv[n + 1];
    if (value === undefined) return guardFail(`${arg} 값이 없습니다`);
    values.set(arg, value);
    n += 1;
  }
  if (mode === undefined) return guardFail('--check 또는 --apply 중 하나가 필요합니다');
  const tag = values.get('--tag') ?? '';
  if (tag.trim() === '') return guardFail('--tag(합성 표시)가 필요합니다');
  const rawVariants = values.get('--variant');
  /** @type {('restrict' | 'cancel' | 'own')[]} */
  let variants = /** @type {('restrict' | 'cancel' | 'own')[]} */ ([...SEED_VARIANTS]);
  if (rawVariants !== undefined) {
    const list = rawVariants.split(',').map((x) => x.trim()).filter((x) => x !== '');
    if (list.length === 0) return guardFail('--variant에 값이 없습니다');
    for (const v of list) if (!SEED_VARIANTS.includes(v)) return guardFail(`모르는 변형입니다: ${v}(restrict·cancel·own)`);
    variants = /** @type {('restrict' | 'cancel' | 'own')[]} */ ([...new Set(list)]);
  }
  const requester = values.get('--requester');
  if (requester !== undefined && !isUuid(requester)) return guardFail('--requester는 UUID다');
  if (mode === '--apply' && requester === undefined) return guardFail('--apply에는 --requester(UUID)가 필요합니다');
  const owner = values.get('--owner');
  if (owner !== undefined && !isUuid(owner)) return guardFail('--owner는 UUID다');
  const event = values.get('--event');
  if (event !== undefined && !isUuid(event)) return guardFail('--event는 UUID다');
  const databaseUrl = i.databaseUrl;
  // IR-01: main은 PEAKET_IDENTITY_DATABASE_URL 환경 값을 identityDatabaseUrl로 넘긴다. CLI 인자와 환경 값을
  // 따로 보아, 둘 중 하나라도 원격이면 그 값을 실제로 쓰지 않더라도 멈춘다(계획 §3.1 막는 장치 ②·M10).
  const identityFromArg = values.get('--identity-database-url');
  const identityFromInput = i.identityDatabaseUrl;
  if (databaseUrl !== undefined && databaseUrl !== '' && !loopbackUrl(databaseUrl)) return guardFail('PEAKET_DATABASE_URL의 호스트가 루프백이 아니다');
  if (identityFromArg !== undefined && identityFromArg !== '' && !loopbackUrl(identityFromArg)) return guardFail('--identity-database-url의 호스트가 루프백이 아니다');
  if (identityFromInput !== undefined && identityFromInput !== '' && !loopbackUrl(identityFromInput)) return guardFail('identity DB(PEAKET_IDENTITY_DATABASE_URL)의 호스트가 루프백이 아니다');
  if (mode === '--apply' && (databaseUrl === undefined || databaseUrl === '')) return guardFail('--apply에는 PEAKET_DATABASE_URL이 필요합니다');
  return { ok: true, mode, tag, variants: Object.freeze([...variants]) };
}

/**
 * 사건 기록의 detail에 싣는 취소 대상(openapi FraudCaseSummary.targets와 같은 모양)
 * @param {string} ticketId @param {string} payerAccountId @param {string} holderAccountId
 */
function ticketTarget(ticketId, payerAccountId, holderAccountId) {
  return { ticketId, payerAccountId, holderAccountId, status: 'ISSUED', entryRecorded: false };
}

/** @param {string} accountId @param {{ ticketCount: number, signals: string[], appealResult: 'REJECTED' | 'EXPIRED' | 'ACCEPTED', appealDueAtMs: number }} o */
function memberOf(accountId, o) {
  return {
    accountId,
    ticketCount: o.ticketCount,
    signals: [...o.signals],
    addedBy: 'SYSTEM',
    removedAtMs: null,
    appealResult: o.appealResult,
    appealDueAtMs: o.appealDueAtMs,
    lockExpiresAtMs: null,
    objectionResult: 'NONE',
  };
}

/**
 * 한 변형의 묶음·사건·승인 업무를 만든다. 같은 태그·변형은 늘 같은 값이다
 * @param {string} tag @param {'restrict' | 'cancel' | 'own'} variant
 * @param {{ eventId: string, requestedAtMs: number, requesterId: string, ownerId: string, generation: number }} o
 * @returns {any}
 */
function variantRecords(tag, variant, o) {
  const generation = o.generation;
  const requestedAtMs = o.requestedAtMs;
  const clusterId = idOf(tag, `${variant}:cluster`);
  const caseId = idOf(tag, `${variant}:case`);
  const approvalId = idOf(tag, `${variant}:approval`);
  const account1 = idOf(tag, `${variant}:account:1`);
  const account2 = idOf(tag, `${variant}:account:2`);
  const account3 = idOf(tag, `${variant}:account:3`);
  const cancel = variant === 'cancel';
  const targets = cancel
    ? [
        ticketTarget(idOf(tag, `${variant}:ticket:1`), account1, account1),
        ticketTarget(idOf(tag, `${variant}:ticket:2`), account1, account1),
        ticketTarget(idOf(tag, `${variant}:ticket:3`), account2, account3),
      ]
    : [];
  const dueAtMs = requestedAtMs + (cancel ? 2 : 3) * DAY_MS;
  const cancelDeadlineAtMs = requestedAtMs + 2 * DAY_MS;
  const appealDueAtMs = requestedAtMs - DAY_MS;
  const members = [
    memberOf(account1, { ticketCount: cancel ? 2 : 0, signals: ['LINK_GRAPH'], appealResult: 'REJECTED', appealDueAtMs }),
    memberOf(account2, { ticketCount: cancel ? 1 : 0, signals: ['VELOCITY'], appealResult: 'EXPIRED', appealDueAtMs }),
    // 소명이 인정되어 조치 대상에서 빠진 계정(restrict·own). 사건에는 남아 요약의 인정 수에 센다
    ...(cancel ? [] : [memberOf(account3, { ticketCount: 0, signals: ['LINK_GRAPH'], appealResult: 'ACCEPTED', appealDueAtMs })]),
  ];
  const requestedBy = variant === 'own' ? o.ownerId : o.requesterId;
  const requesterRole = variant === 'own' ? 'commander' : 'cs_lead';
  const reason = `${SYNTHETIC_PREFIX} 같은 기기·결제 수단으로 1인 한도를 넘긴 구매가 겹칩니다`;
  const restrictionEndsAtMs = cancel ? null : requestedAtMs + 30 * DAY_MS;
  const baseEvent = {
    seq: 1,
    kind: 'CASE_OPENED',
    actorId: o.requesterId,
    note: `${SYNTHETIC_PREFIX} 무대 사건을 열었습니다`,
    detail: { source: 'STAGE_FRAUD_SEED' },
    occurredAtMs: requestedAtMs,
  };
  // 소명하지 않은 계정에는 요청이 전달됐다는 기록이 있어야 조치할 수 있다(ADR-0558). 소명을 낸 계정은 답한 것으로 본다
  const noticeEvent = {
    seq: 2,
    kind: 'APPEAL_NOTICE_DELIVERED',
    actorId: null,
    note: null,
    detail: { accountId: account2, deliveredAt: new Date(appealDueAtMs - 5 * DAY_MS).toISOString() },
    occurredAtMs: requestedAtMs,
  };
  const actionEvent = {
    seq: 3,
    kind: 'ACTION_REQUESTED',
    actorId: requestedBy,
    note: `${SYNTHETIC_PREFIX} 부정 예매 조치 승인을 요청했습니다`,
    detail: {
      approvalId,
      // IR-02: 승인 실행은 FraudApprovalRecord.eventId를 읽어 취소 대상을 정한다. 읽는 쪽은 이 사건 기록에서 찾으므로 시드도 회차 ID를 싣는다.
      eventId: o.eventId,
      action: cancel ? 'CANCEL_TICKETS' : 'RESTRICT',
      accountIds: [account1, account2],
      targets,
      restrictionEndsAt: restrictionEndsAtMs === null ? null : new Date(restrictionEndsAtMs).toISOString(),
      dueAt: new Date(dueAtMs).toISOString(),
    },
    occurredAtMs: requestedAtMs,
  };
  const approval = {
    approvalId,
    caseId,
    eventId: o.eventId,
    action: cancel ? 'CANCEL_TICKETS' : 'RESTRICT',
    accountIds: [account1, account2],
    targets,
    restrictionEndsAtMs,
    reason,
    requestedBy,
    requesterRole,
    dueAtMs,
    status: 'PENDING_APPROVAL',
    requestedAtMs,
    approverId: null,
    approvedAtMs: null,
    closeReason: null,
    approvals: [],
    variant,
  };
  const caseRecord = {
    caseId,
    eventId: o.eventId,
    clusterId,
    status: 'DECISION_PENDING',
    reasonCategory: 'LIMIT_EVASION',
    assigneeId: o.requesterId,
    cancelDeadlineAtMs,
    appealDueAtMs,
    approvalId,
    investigatorOpinion: `${SYNTHETIC_PREFIX} 같은 기기·결제 수단으로 1인 한도를 넘긴 구매가 겹칩니다`,
    outcomeLabel: null,
    version: 2,
    createdAtMs: requestedAtMs - 2 * DAY_MS,
    closedAtMs: null,
    members,
    events: [baseEvent, noticeEvent, actionEvent],
  };
  const cluster = {
    clusterId,
    eventId: o.eventId,
    generation,
    scoreBand: 'MEDIUM',
    accountCount: members.length,
    purchaseCount: 7,
    limitPerPerson: 2,
    sharedAttributes: ['DEVICE', 'PAYMENT_METHOD'],
    signals: ['LINK_GRAPH', 'VELOCITY'],
    snapshotVersion: 1,
    createdAtMs: requestedAtMs - 2 * DAY_MS,
    members: members.map((m) => ({ ...m, signals: [...m.signals] })),
  };
  return { cluster, caseRecord, approval };
}

/**
 * 합성 FRAUD_ACTION 승인 업무 기록(계획 §3.2).
 * @param {{ tag: string, eventId?: string, variants: readonly ('restrict' | 'cancel' | 'own')[], nowMs: number, requesterId: string, ownerId?: string }} i
 * @returns {{ snapshot: Record<string, unknown>, cluster: Record<string, unknown> | null, clusters: any[], cases: any[], approvals: any[], verificationAccounts: string[] }}
 */
export function syntheticFraudApprovals(i) {
  const tag = asString(i.tag);
  if (tag.trim() === '') throw new Error('태그가 필요합니다');
  if (!Number.isFinite(i.nowMs)) throw new Error('nowMs가 유한한 밀리초가 아닙니다');
  if (!isUuid(i.requesterId)) throw new Error('requesterId가 UUID가 아닙니다');
  if (i.ownerId !== undefined && !isUuid(i.ownerId)) throw new Error('ownerId가 UUID가 아닙니다');
  if (i.eventId !== undefined && !isUuid(i.eventId)) throw new Error('eventId가 UUID가 아닙니다');
  /** @type {('restrict' | 'cancel' | 'own')[]} */
  const variants = i.variants.length > 0 ? [...i.variants] : /** @type {('restrict' | 'cancel' | 'own')[]} */ ([...SEED_VARIANTS]);
  for (const v of variants) if (!SEED_VARIANTS.includes(v)) throw new Error(`모르는 변형입니다: ${v}`);
  const eventId = i.eventId ?? idOf(tag, 'event');
  const requestedAtMs = requestedAtMsOf(i.nowMs);
  const ownerId = i.ownerId ?? i.requesterId;
  // putClusters는 (회차, 판)마다 한 번만 넣는다. 태그마다 다른 판을 써서 같은 회차에 여러 태그를 넣어도 묶음이 빠지지 않게 한다
  const generation = 1 + (Number.parseInt(hex(`peaket-fraud-seed:${tag}:generation`).slice(0, 7), 16) % 1_000_000_000);
  const made = variants.map((variant) => variantRecords(tag, variant, { eventId, requestedAtMs, requesterId: i.requesterId, ownerId, generation }));
  const snapshot = {
    eventId,
    version: 1,
    frozenAtMs: i.nowMs,
    invHash: hex(`peaket-fraud-seed:${tag}:snapshot`),
    prevHash: null,
    tableHashes: {
      inv_request: hex(`peaket-fraud-seed:${tag}:inv_request`),
      inv_step: hex(`peaket-fraud-seed:${tag}:inv_step`),
      inv_behavior: hex(`peaket-fraud-seed:${tag}:inv_behavior`),
      inv_link: hex(`peaket-fraud-seed:${tag}:inv_link`),
    },
    rowCounts: { inv_request: 7, inv_step: 7, inv_behavior: 7, inv_link: 7 },
    rangeFromMs: requestedAtMs - 30 * DAY_MS,
    late: false,
    verifyStatus: null,
    verifiedAtMs: null,
  };
  const verificationAccounts = [...new Set(made.flatMap((x) => x.approval.accountIds))];
  return {
    snapshot,
    cluster: made[0]?.cluster ?? null,
    clusters: made.map((x) => x.cluster),
    cases: made.map((x) => x.caseRecord),
    approvals: made.map((x) => x.approval),
    verificationAccounts,
  };
}

/** @param {any} a @returns {{ approvalId: string, caseId: string, fraudAction: string, variant: string }} */
const approvalSummary = (a) => ({ approvalId: a.approvalId, caseId: a.caseId, fraudAction: a.action, variant: a.variant });

/**
 * 기록을 저장소에 넣는다. 이미 있는 승인 업무는 건너뛰고, 사건·묶음은 빠진 것만 넣는다(계획 §3.1).
 * @param {{ investigations: any, approvals: any, records: any, nowMs?: number }} i
 * @returns {Promise<{ created: number, skipped: number, approvals: readonly { approvalId: string, caseId: string, fraudAction: string, variant: string }[], verificationAccounts: readonly string[] }>}
 */
export async function applyFraudApprovalSeed(i) {
  const records = i.records;
  /** @type {{ approvalId: string, caseId: string, fraudAction: string, variant: string }[]} */
  const out = [];
  let created = 0;
  let skipped = 0;
  /** @type {any[]} */
  const pending = [];
  for (const a of records.approvals) {
    if (await i.approvals.get(a.approvalId)) {
      skipped += 1;
      out.push(approvalSummary(a));
    } else {
      pending.push(a);
    }
  }
  if (pending.length > 0) {
    const latest = await i.investigations.latestSnapshot(records.snapshot.eventId);
    if (!latest || latest.version < records.snapshot.version) await i.investigations.putSnapshot(records.snapshot);
    const clusters = Array.isArray(records.clusters) && records.clusters.length > 0 ? records.clusters : [records.cluster];
    await i.investigations.putClusters(records.snapshot.eventId, clusters[0].generation, clusters, RULE_VERSION);
    /** @type {any[]} */
    const cases = records.cases;
    for (const a of pending) {
      const c = cases.find((x) => x.caseId === a.caseId);
      if (!c) throw new Error(`승인 업무 ${a.approvalId}의 사건 기록이 없다`);
      let base = await i.investigations.getCase(c.caseId);
      if (!base) {
        base = { ...c, version: 1, events: c.events.slice(0, -1) };
        await i.investigations.putCase(base);
      }
      const requested = c.events[c.events.length - 1];
      const next = { ...c, version: base.version + 1, events: [...base.events, requested] };
      await i.approvals.request(a, { events: [requested], caseNext: next, expectedVersion: base.version });
      created += 1;
      out.push(approvalSummary(a));
    }
  }
  return { created, skipped, approvals: out, verificationAccounts: records.verificationAccounts };
}

/**
 * 대상 팬 계정의 identity 행(계획 §3.2 'identity 행'). 같은 태그·계정은 늘 같은 해시를 만든다.
 * @param {readonly string[]} accounts @param {string} tag
 * @returns {{ accounts: { id: string, status: 'ACTIVE', createdAtMs: number }[], verifications: { accountId: string, ciHmac: Buffer, ciHmacKeyVersion: 1, pid: Buffer, pidKeyVersion: 1, sourceRecord: string }[] }}
 */
export function identitySeedRowsFor(accounts, tag) {
  const rows = accounts.map((accountId) => ({
    accountId,
    ciHmac: bytes(`peaket-fraud-seed:${tag}:identity:ci:${accountId}`),
    ciHmacKeyVersion: /** @type {1} */ (1),
    pid: bytes(`peaket-fraud-seed:${tag}:identity:pid:${accountId}`),
    pidKeyVersion: /** @type {1} */ (1),
    sourceRecord: `${SOURCE_RECORD_PREFIX}${tag}`,
  }));
  return {
    accounts: accounts.map((id) => ({ id, status: /** @type {'ACTIVE'} */ ('ACTIVE'), createdAtMs: SEED_ACCOUNT_CREATED_AT_MS })),
    verifications: rows,
  };
}

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** tools/local에는 package.json이 없어, 의존은 ops-svc의 의존 선언 자리에서 읽는다 */
const opsRequire = () => createRequire(join(REPO, 'services', 'ops-svc', 'package.json'));

/** ops-svc dist의 Drizzle 저장소와 platform createDatabase를 CLI 적용 때만 읽는다 */
async function openOps() {
  // platform dist(데코레이터가 붙은 Nest 모듈)를 읽기 전에 reflect-metadata를 먼저 싣는다
  opsRequire()('reflect-metadata');
  const platform = await import(pathToFileURL(join(REPO, 'packages', 'platform', 'dist', 'index.js')).href);
  const investigations = await import(pathToFileURL(join(REPO, 'services', 'ops-svc', 'dist', 'modules', 'investigations', 'index.js')).href);
  return {
    createDatabase: platform.createDatabase,
    DrizzleInvestigationStore: investigations.DrizzleInvestigationStore,
    DrizzleFraudApprovalStore: investigations.DrizzleFraudApprovalStore,
  };
}

/**
 * identity DB에 account → identity_verification 행을 넣는다(외래키 순서). 둘 다 on conflict do nothing
 * @param {string} identityDatabaseUrl @param {ReturnType<typeof identitySeedRowsFor>} rows @returns {Promise<number>}
 */
async function insertIdentityRows(identityDatabaseUrl, rows) {
  const { Client } = opsRequire()('pg');
  const client = new Client({ connectionString: identityDatabaseUrl });
  await client.connect();
  try {
    await client.query('begin');
    for (const row of rows.accounts) {
      await client.query("insert into account (id, status, created_at) values ($1, 'ACTIVE', $2) on conflict do nothing", [row.id, new Date(row.createdAtMs)]);
    }
    for (const row of rows.verifications) {
      await client.query(
        'insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, verified_at, contact_verified_at, source_record) values ($1,$2,$3,$4,$5,now(),now(),$6) on conflict do nothing',
        [row.accountId, row.ciHmac, row.ciHmacKeyVersion, row.pid, row.pidKeyVersion, row.sourceRecord],
      );
    }
    await client.query('commit');
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    await client.end().catch(() => undefined);
  }
  return rows.verifications.length;
}

/** CLI. --check는 DB에 닿지 않고, --apply만 저장소를 만든다 */
async function main() {
  const argv = process.argv.slice(2);
  const guard = seedGuard({
    env: process.env.PEAKET_ENV,
    databaseUrl: process.env.PEAKET_DATABASE_URL,
    // IR-01: 실제 main이 쓰는 identity DB 환경 값도 같은 루프백 검사를 거치게 한다
    identityDatabaseUrl: process.env.PEAKET_IDENTITY_DATABASE_URL,
    argv,
  });
  if (!guard.ok) {
    process.stderr.write(`${guard.message}\n`);
    process.exitCode = 2;
    return;
  }
  /** @param {string} name @returns {string | undefined} */
  const read = (name) => {
    const n = argv.indexOf(name);
    return n >= 0 ? argv[n + 1] : undefined;
  };
  const requesterId = read('--requester');
  const ownerId = read('--owner');
  const identityDatabaseUrl = read('--identity-database-url') ?? process.env.PEAKET_IDENTITY_DATABASE_URL;
  if (guard.mode === '--check') {
    process.stdout.write(`${JSON.stringify({ ok: true, mode: guard.mode, tag: guard.tag, variants: guard.variants })}\n`);
    return;
  }
  if (!requesterId) throw new Error('--requester가 필요합니다');
  const records = syntheticFraudApprovals({
    tag: guard.tag,
    variants: guard.variants,
    nowMs: Date.now(),
    requesterId,
    ...(ownerId ? { ownerId } : {}),
    ...(read('--event') ? { eventId: read('--event') } : {}),
  });
  const { createDatabase, DrizzleInvestigationStore, DrizzleFraudApprovalStore } = await openOps();
  const database = createDatabase({ url: process.env.PEAKET_DATABASE_URL, applicationName: 'peaket-fraud-approval-seed', max: 2 });
  let applied;
  try {
    applied = await applyFraudApprovalSeed({
      investigations: new DrizzleInvestigationStore(database),
      approvals: new DrizzleFraudApprovalStore(database),
      records,
    });
  } finally {
    await database.close().catch(() => undefined);
  }
  const identityRows = identityDatabaseUrl ? await insertIdentityRows(identityDatabaseUrl, identitySeedRowsFor(records.verificationAccounts, guard.tag)) : 0;
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      mode: guard.mode,
      tag: guard.tag,
      variants: guard.variants,
      created: applied.created,
      skipped: applied.skipped,
      approvals: applied.approvals,
      verificationAccounts: applied.verificationAccounts,
      identityRows,
    })}\n`,
  );
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => {
    // 접속 주소·SQL을 표준 출력·오류에 싣지 않는다. 까닭은 운영자가 같은 명령을 다시 돌려 로그로 본다
    process.stderr.write('시드를 적용하지 못했습니다(exit 1)\n');
    process.exitCode = 1;
  });
}
