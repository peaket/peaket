// LCH-330 연구 내보내기 무대 덧붙임. 정본: docs/features/forensic-replay.md §4.1·§6.1~§6.3·§6.8, ADR-0526.
// stage.mjs가 PEAKET_CONSOLE_STAGE_RESEARCH=1일 때만 이 파일을 싣는다(꺼지면 지금 무대와 같다). 서비스 코드는 하나도 바꿔 끼우지 않는다.
// - ClickHouse 컨테이너 하나: 저장소의 브론즈 DDL·사용자 SQL·dbt 모델 SQL로 실버를 만든다. 만드는 코드는 ops 통합 시험의 silver-models.ts를 그대로 쓴다.
//   ops-svc는 정본 읽기 사용자 an_forensic_reader로만 읽는다. dbt·적재 작업자·운영 배포 나눔(ops-research)은 이 무대가 보지 않는다.
// - 회차 하나: core DB에 판매 일정(어제 오픈, 내일 판매 종료)을, 좌석맵 판 폴더에 1,200석 파일을 둔다. 사건은 아래 researchRows다.
// - 무대 계정 handler(가명정보 취급자)·inspector(부정 거래 조사관)에 지정을 붙인다. 둘 다 commander다.
// - 결과서 승인(법률 확인 31번)은 꺼진 채 시작한다. POST /stage/research/review { approved }가 ops-svc만 다시 띄워 켜고 끈다.
//   켜는 값은 이 무대의 시험 값이다. 운영의 적정성 검토가 끝났다는 뜻이 아니다.
// - 비밀번호는 로그·/stage/status에 싣지 않는다.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const RESEARCH_FLAG = 'PEAKET_CONSOLE_STAGE_RESEARCH';
/** ops 통합 시험과 같은 판(services/ops-svc/test-int/clickhouse.ts) */
const CLICKHOUSE_IMAGE = 'clickhouse/clickhouse-server:24.12';
/** 연구 원천을 읽는 정본 사용자(data/clickhouse/analytics/0001_users.sql) */
const READER = 'an_forensic_reader';
/** 이 무대의 열 허용 목록 판. 승인하면 같은 판의 결과서가 있는 것으로 둔다 */
const ALLOWLIST_VERSION = 'v1';
const SEAT_COUNT = 1_200;
const BUYERS = 60;
const HOUR = 3_600_000;

/** @param {{ coreEnabled: boolean, others: Record<string, boolean> }} flags */
export function assertResearchFlags(flags) {
  if (!flags.coreEnabled) throw new Error(`${RESEARCH_FLAG}=1은 PEAKET_CONSOLE_STAGE_CORE=1과 함께 쓴다(회차 판매 일정을 core-svc에서 읽는다)`);
  const on = Object.keys(flags.others).filter((k) => flags.others[k]);
  if (on.length > 0) throw new Error(`${RESEARCH_FLAG}=1은 다른 덧붙임과 함께 쓰지 않는다: ${on.join(', ')}`);
}

/** 적재가 만드는 회차 가명과 같은 꼴(16진수 64자) */
const refOf = (eventId, name) => createHash('sha256').update(`${eventId}:${name}`).digest('hex');

/** 좌석맵 판 파일(FileResearchSeatLayouts가 읽는 꼴). 구역 둘에 600석씩이다 */
export function seatLayout(seatIds) {
  const half = seatIds.length / 2;
  const section = (sectionId, from) => ({
    sectionId,
    tierId: 'R',
    seatIndexRange: { from, to: from + half - 1 },
    seats: seatIds.slice(from, from + half).map((seatId, i) => ({ seatId, index: from + i })),
  });
  return { layout: { layoutVersion: 1, sections: [section('A', 0), section('B', half)] } };
}

/**
 * 브론즈에 넣을 사건. 산 사람 60명이 입장해 한 자리씩 잡고, 셋에 하나는 놓치고, 나머지는 결제한다(다섯에 하나는 결제 실패).
 * 앞의 여섯은 사후 라벨이 봇이고 입장 뒤 0.1초 안에 잡는다. 그 밖은 1초 넘게 걸린다.
 * @returns {{ table: string, row: Record<string, unknown> }[]}
 */
export function researchRows({ eventId, openMs, seatIds }) {
  const rows = [];
  const ref = (name) => refOf(eventId, name);
  const add = (table, record, atMs, payload) => {
    const at = new Date(openMs + atMs).toISOString().replace('T', ' ').slice(0, 23);
    rows.push({
      table,
      row: {
        event_id: eventId,
        event_key: randomUUID(),
        record,
        occurred_at: at,
        key_version: 'local-v1',
        schema_id: 1,
        payload: JSON.stringify(payload),
        kafka_topic: 'stage',
        kafka_partition: 0,
        kafka_offset: rows.length + 1,
        kafka_ts: at,
      },
    });
  };
  for (let i = 0; i < BUYERS; i += 1) {
    const bot = i < 6;
    const enteredAt = 500 + i * 100;
    const startedAt = 5_000 + i * 2_000;
    const heldAt = startedAt + (bot ? 40 + i * 5 : 1_000 + i * 150);
    const index = (i * 37) % seatIds.length;
    const seat = (atMs, type) =>
      add('brz_seat_event', 'SeatEvent', atMs, {
        seatId: seatIds[index],
        tierId: 'R',
        sectionId: index < seatIds.length / 2 ? 'A' : 'B',
        type,
        purchaseSessionId: ref(`session-${i}`),
        accountId: ref(`account-${i}`),
      });
    add('brz_queue_entry', 'QueueEntryRecord', startedAt, {
      queueEntryId: ref(`queue-${i}`),
      pid: ref(`pid-${i}`),
      enteredAt: openMs + enteredAt,
      admittedAt: openMs + startedAt,
      admissionJti: ref(`session-${i}`),
    });
    add('brz_purchase_session', 'PurchaseSessionStarted', startedAt, { purchaseSessionId: ref(`session-${i}`), admissionJti: ref(`session-${i}`), startedAt: openMs + startedAt });
    add('brz_hold_attempt', 'HoldAttempt', heldAt + 30, {
      purchaseSessionId: ref(`session-${i}`),
      mode: 'PICK',
      tierId: 'R',
      seatIds: [seatIds[index]],
      result: 'HELD',
      heldAt: openMs + heldAt,
      retryNo: 0,
      latencyMs: 30 + i,
    });
    seat(heldAt, 'HELD');
    if (i % 3 === 0) seat(heldAt + 60_000, 'EXPIRED');
    else {
      seat(heldAt + 30_000, 'PENDING');
      seat(heldAt + 35_000, i % 5 === 1 ? 'AVAILABLE' : 'SOLD');
    }
    add('brz_trust_verdict', 'TrustVerdict', 600_000 + i, { queueEntryId: ref(`queue-${i}`), category: bot ? 'LABELED_BOT' : 'LABELED_HUMAN', source: 'SAMPLE_REVIEW', shadow: false });
  }
  return rows;
}

/** 파일과 화면에 나오면 안 되는 값: 회차 가명과 좌석 ID. 원천에는 모두 있다 */
export function privateValues({ eventId, seatIds }) {
  const out = [];
  for (let i = 0; i < BUYERS; i += 1) {
    for (const kind of ['queue', 'pid', 'session', 'account']) out.push(refOf(eventId, `${kind}-${i}`));
    out.push(seatIds[(i * 37) % seatIds.length]);
  }
  return out;
}

/** ops 통합 시험의 실버 만들기(TypeScript)를 읽는다. 원본끼리 .js 이름으로 가져오므로 그 이름을 .ts로 이어 준다 */
export async function loadSilverModels(repo) {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const ours = context.parentURL?.endsWith('/ops-svc/test-int/silver-models.ts') && specifier.startsWith('.');
      return next(ours ? specifier.replace(/\.js$/, '.ts') : specifier, context);
    },
  });
  try {
    return await import(pathToFileURL(join(repo, 'services', 'ops-svc', 'test-int', 'silver-models.ts')).href);
  } finally {
    hooks.deregister();
  }
}

const sqlText = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** 회차와 판매 일정을 넣는 core SQL. 판매 승인 흐름을 거치지 않은 시험 행이다(stage.mjs seedCore와 같은 방식) */
export function scheduleSql({ eventId, openMs }) {
  const [promoter, place, production, actor] = Array.from({ length: 4 }, () => randomUUID());
  const saleEndsAtMs = openMs + 48 * HOUR;
  const startsAtMs = openMs + 72 * HOUR;
  const at = (ms) => sqlText(new Date(ms).toISOString());
  const payload = {
    eventId, productionId: production, promoterId: promoter, rev: 1, opensAtMs: openMs, startsAtMs, saleEndsAtMs, endsAtMs: startsAtMs + 2 * HOUR,
    lobbyMinutes: 10, lobbyShuffle: true, openBatch: false, perPersonLimit: 2, salePolicy: [], eligGates: [], eligLists: [],
  };
  return `
begin;
insert into promoter (id, legal_name) values (${sqlText(promoter)}, 'LCH-330 무대 기획사');
insert into place (id, name, address, region, created_by) values (${sqlText(place)}, '피켓 아레나', '서울특별시 송파구 올림픽로 1', '서울', ${sqlText(actor)});
insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at)
  values (${sqlText(production)}, ${sqlText(promoter)}, ${sqlText(place)}, 'LCH-330 무대 공연', '콘서트', 'APPROVED', now());
insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at)
  values (${sqlText(eventId)}, ${sqlText(production)}, ${sqlText(promoter)}, ${at(openMs)}, ${at(startsAtMs)}, ${at(startsAtMs + 2 * HOUR)});
insert into event_sale_config (event_id, production_id, promoter_id, rev, payload, updated_at)
  values (${sqlText(eventId)}, ${sqlText(production)}, ${sqlText(promoter)}, 1, ${sqlText(JSON.stringify(payload))}::jsonb, now());
commit;`;
}

/**
 * 연구 내보내기 덧붙임을 만든다. 무대(stage.mjs)의 도우미를 받아 쓴다(이 파일이 stage.mjs를 가져오면 무대가 두 번 뜬다).
 * @param {{
 *   repo: string, work: string, containerPrefix: string,
 *   docker: (args: string[], opts?: { timeout?: number }) => string,
 *   log: (line: string) => void,
 *   waitFor: (what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>,
 * }} deps
 */
export function createResearchStage(deps) {
  const { repo, work, containerPrefix, docker, log, waitFor } = deps;
  const event = { eventId: randomUUID(), openMs: Date.now() - 24 * HOUR, seatIds: Array.from({ length: SEAT_COUNT }, () => randomUUID()) };
  const seatmapDir = join(work, 'research-seatmaps');
  const forensicsDist = join(repo, 'apps', 'forensics', 'dist');
  const adminPassword = randomBytes(18).toString('base64url');
  const readerPassword = randomBytes(18).toString('base64url');
  let containerId;
  let url;
  let silverReady = false;
  let approved = false;

  const psql = (postgresId, db, sql) => docker(['exec', postgresId, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, '-c', sql]);

  /** 관리 사용자로 문장 하나를 실행한다. 실패 글에는 문장을 싣지 않는다(사용자 SQL에 비밀번호가 있다) */
  async function exec(sql) {
    const res = await fetch(`${url}/`, { method: 'POST', headers: { 'x-clickhouse-user': 'peaket', 'x-clickhouse-key': adminPassword }, body: sql });
    const text = await res.text();
    if (!res.ok) throw new Error(`연구 무대 ClickHouse ${res.status} ${/\bCode:\s*\d+/.exec(text)?.[0] ?? ''}`);
    return text;
  }

  /** PostgreSQL·Valkey와 함께 띄운다. 끝나면 실버와 좌석맵 판이 준비돼 있다 */
  async function startContainers() {
    mkdirSync(seatmapDir, { recursive: true });
    writeFileSync(join(seatmapDir, `${event.eventId}.json`), JSON.stringify(seatLayout(event.seatIds)));
    containerId = docker(
      ['run', '-d', '--name', `${containerPrefix}ch-research-${process.pid}`, '-e', 'CLICKHOUSE_USER=peaket', '-e', `CLICKHOUSE_PASSWORD=${adminPassword}`, '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1', '-e', 'TZ=UTC', '-p', '127.0.0.1::8123', '--pull', 'never', CLICKHOUSE_IMAGE],
      { timeout: 120_000 },
    );
    const mapped = docker(['port', containerId, '8123/tcp']).split('\n')[0];
    url = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1).trim()}`;
    await waitFor('ClickHouse 준비(연구)', () => exec('SELECT 1').then((t) => t.trim() === '1', () => false), 120_000, 500);

    const { createBronze, buildSilver } = await loadSilverModels(repo);
    const ch = { exec };
    await createBronze(ch, { PEAKET_ANALYTICS_AN_FORENSIC_READER_PASSWORD: readerPassword });
    const byTable = Map.groupBy(researchRows(event), (r) => r.table);
    for (const [table, rows] of byTable) await exec(`INSERT INTO bronze.${table} FORMAT JSONEachRow\n${rows.map((r) => JSON.stringify(r.row)).join('\n')}`);
    await buildSilver(ch);
    // 새지 않는지 보는 시험이 헛돌지 않게, 찾을 값이 원천에 실제로 있는지 먼저 본다
    const count = Number(await exec(`SELECT count() FROM silver.slv_seat_change WHERE account_ref = '${refOf(event.eventId, 'account-0')}'`));
    if (count === 0) throw new Error('연구 무대: 실버에 사건이 없다');
    silverReady = true;
    log(`연구 무대: ClickHouse 실버 준비(회차 ${event.eventId})`);
  }

  /** 관리 계정 시드 뒤에 부른다: handler는 가명정보 취급자, inspector는 부정 거래 조사관 */
  function designate(postgresId, accounts) {
    const row = (account, kind) => `(${sqlText(randomUUID())}, ${sqlText(account.id)}, '${kind}', 'LCH-330 무대 시험 지정', ${sqlText(accounts.commander.id)}, now())`;
    psql(postgresId, 'identity', `insert into admin_designation (id, admin_account_id, kind, basis, designated_by, designated_at) values ${row(accounts.handler, 'PSEUDONYM_HANDLER')}, ${row(accounts.inspector, 'FRAUD_INVESTIGATOR')}`);
  }

  const seedSchedule = (postgresId) => void psql(postgresId, 'core', scheduleSql(event));

  function opsEnv() {
    if (!silverReady) throw new Error('연구 무대의 ClickHouse가 아직 준비되지 않았다');
    return {
      PEAKET_RESEARCH_CLICKHOUSE_URL: url,
      PEAKET_RESEARCH_CLICKHOUSE_USER: READER,
      PEAKET_RESEARCH_CLICKHOUSE_PASSWORD: readerPassword,
      PEAKET_RESEARCH_ALLOWLIST_VERSION: ALLOWLIST_VERSION,
      PEAKET_RESEARCH_APPROVED_REVIEW_VERSIONS: approved ? ALLOWLIST_VERSION : '',
      PEAKET_RESEARCH_PSEUDONYM_KEY_VERSION: 'local-v1',
      PEAKET_SEATMAP_DIR: seatmapDir,
    };
  }

  /** @param {{ opsUp: boolean }} o */
  const statusView = (o) => ({ enabled: true, ready: silverReady && o.opsUp, approved, eventId: event.eventId, privateValues: privateValues(event) });

  /** 무대 끝점. 처리했으면 참 */
  async function handle(req, res, target, h) {
    if (req.method !== 'POST' || target.pathname !== '/stage/research/review') return false;
    const body = await h.readJson(req);
    if (typeof body.approved !== 'boolean') {
      h.sendJson(res, 400, { error: 'approved는 참·거짓이다' });
      return true;
    }
    approved = body.approved;
    await h.restartOps();
    log(`연구 무대: 결과서 승인 ${approved ? '켬' : '끔'}(ops-svc 다시 띄움)`);
    h.sendJson(res, 200, { approved });
    return true;
  }

  function removeContainersSync() {
    if (!containerId) return;
    try {
      docker(['rm', '-f', '-v', containerId]);
    } catch {
      // 이미 없다
    }
    containerId = undefined;
  }

  return {
    requiredBuild: () => [join(forensicsDist, 'operating.html')],
    startContainers,
    designate,
    seedSchedule,
    opsEnv,
    previewEnv: () => ({ PEAKET_PREVIEW_FORENSICS_DIST: forensicsDist }),
    statusView,
    handle,
    removeContainersSync,
  };
}
