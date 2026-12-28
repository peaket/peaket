// 호스트 개발 스택의 실시간 집계 저장소(ClickHouse). dev-stack.mjs가 컨테이너를 띄운 뒤 부른다.
// - 표·뷰·사용자는 운영과 같은 원본 SQL(data/clickhouse)을 한 대짜리로 바꿔 넣는다. 여러 번 돌려도 같다
// - 회차별 판매 대상 좌석 수(bronze.brz_ref_seat_map)는 운영에서는 core-svc가 수집 버킷에 쓰는 파일로 들어온다(analytics §3.2).
//   그 파일을 쓰는 코드가 아직 없어 로컬만 core DB의 좌석 표를 읽어 같은 모양의 행으로 싣는다
// - 판매 좌석과 결제 금액은 운영과 같이 ops-rt가 Kafka의 사건에서 싣는다(ADR-0645)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CLICKHOUSE_VOLUME = 'peaket-dev-clickhouse-data';
export const CLICKHOUSE_ADMIN = 'peaket_dev';

/**
 * 서버 설정 덧씌우기. 쓰지 않는 진단 기록 표를 끄고(가만히 있어도 1초마다 디스크에 쓴다) 캐시와 메모리 상한을 줄인다.
 * 서버 로그는 경고부터만 남기고, query_log는 느린 조회를 볼 때 쓰므로 사흘만 남긴다
 */
const SERVER_CONFIG = `<clickhouse>
${['metric_log', 'asynchronous_metric_log', 'trace_log', 'text_log', 'processors_profile_log', 'query_thread_log', 'query_views_log', 'query_metric_log', 'latency_log', 'error_log', 'part_log', 'asynchronous_insert_log', 'opentelemetry_span_log'].map((t) => `  <${t} remove="1"/>`).join('\n')}
  <logger><level>warning</level></logger>
  <query_log><ttl>event_date + INTERVAL 3 DAY DELETE</ttl></query_log>
  <mark_cache_size>134217728</mark_cache_size>
  <max_server_memory_usage>1073741824</max_server_memory_usage>
</clickhouse>`;

/** docker run 인자(이름 앞까지는 dev-stack.mjs의 ensureContainer가 붙인다) */
export function clickhouseRunArgs({ port, password }) {
  return [
    '-p', `127.0.0.1:${port}:8123`,
    '--memory', '1536m',
    '--ulimit', 'nofile=262144:262144',
    '-v', `${CLICKHOUSE_VOLUME}:/var/lib/clickhouse`,
    '-e', `CLICKHOUSE_USER=${CLICKHOUSE_ADMIN}`,
    '-e', `CLICKHOUSE_PASSWORD=${password}`,
    '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1',
    '-e', `PEAKET_DEV_CONFIG=${SERVER_CONFIG}`,
    '--entrypoint', 'sh',
    'clickhouse/clickhouse-server:24.12',
    '-c', 'printf "%s" "$PEAKET_DEV_CONFIG" > /etc/clickhouse-server/config.d/peaket-dev.xml && exec /entrypoint.sh',
  ];
}

/** 관리 사용자로 문장 하나를 보내는 함수를 만든다. rows는 INSERT 문장에 붙일 행이다 */
export function clickhouseClient({ url, password }) {
  return async (sql, rows) => {
    const body = rows ? `${sql} FORMAT JSONEachRow\n${rows.map((r) => JSON.stringify(r)).join('\n')}\n` : sql;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'x-clickhouse-user': CLICKHOUSE_ADMIN, 'x-clickhouse-key': password },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    // 사용자를 만드는 문장에는 비밀번호가 들어 있어 오류 글에 문장을 싣지 않는다
    if (!res.ok) throw new Error(`ClickHouse ${res.status}: ${text.split('\n')[0].replaceAll(password, '***').slice(0, 300)}`);
    return text.trim();
  };
}

/** 사용자 SQL의 비밀번호 자리를 모두 로컬 비밀번호로 채운다 */
export function fillPasswords(sql, password) {
  return sql.replace(/\$\{PEAKET_ANALYTICS_[A-Z_]+_PASSWORD\}/g, () => password.replaceAll('\\', '\\\\').replaceAll("'", "\\'"));
}

/**
 * 표·뷰·사용자·권한을 넣는다. 골드 표의 읽기 권한은 야간 집계(dbt)가 표를 만든 뒤에만 줄 수 있어 브론즈 것만 준다.
 */
export async function migrateClickhouse({ root, exec, password }) {
  const migrate = join(root, 'services', 'ops-rt', 'dist', 'migrate.js');
  if (!existsSync(migrate)) throw new Error('ops-rt의 dist가 없다. 먼저 `pnpm --filter @peaket/ops-rt build`를 한 번 돌려라');
  const { migrationStatements, statementsOf } = await import(pathToFileURL(migrate).href);
  const dir = join(root, 'data', 'clickhouse');
  const analytics = (file) => statementsOf(readFileSync(join(dir, 'analytics', file), 'utf8').replaceAll('\r\n', '\n'));

  const statements = [
    ...migrationStatements(join(dir, 'rt'), 'single'),
    ...migrationStatements(join(dir, 'bronze'), 'single'),
    ...analytics('0001_users.sql').map((s) => fillPasswords(s, password)),
    ...analytics('0002_reader_grants.sql').filter((s) => s.includes(' ON bronze.')),
  ];
  for (const s of statements) await exec(s);
}

/** 판매 승인된 회차의 구역·등급마다 판매 대상 좌석 수(판매 제외석은 뺀다). core DB에서 읽는다 */
export const SEAT_MAP_SQL = `
  select e.id::text as event_id, v.layout_version, s.section_key as section_id, x.name as section_name, s.tier_id, t.price,
         count(*)::int as seat_count, x.seat_index_from, x.seat_index_to
    from event e
    join production p on p.id = e.production_id and p.sale_review in ('APPROVED', 'SUSPENDED')
    join venue v on v.id = e.venue_id
    join seat s on s.venue_id = v.id and not s.unavailable
    join section x on x.venue_id = v.id and x.section_key = s.section_key
    join price_tier t on t.venue_id = v.id and t.tier_id = s.tier_id
   where not ((e.id::text || ':' || v.layout_version) = any($1::text[]))
   group by e.id, v.layout_version, s.section_key, x.name, s.tier_id, t.price, x.seat_index_from, x.seat_index_to
   order by e.id, s.section_key, s.tier_id`;

/**
 * 아직 싣지 않은 (회차, 좌석맵 판)의 판매 대상 좌석 수를 싣는다. 판은 한번 정해지면 좌석이 바뀌지 않아 다시 싣지 않는다
 * (같은 판을 두 번 실으면 좌석 수가 두 배로 세어진다).
 * @param {{ exec: (sql: string, rows?: object[]) => Promise<string>, queryCore: (sql: string, params: unknown[]) => Promise<object[]> }} o
 * @returns {Promise<number>} 새로 실은 (회차, 판) 수
 */
export async function syncSeatMapRefs({ exec, queryCore }) {
  const loaded = await exec("SELECT DISTINCT concat(event_id, ':', toString(layout_version)) FROM bronze.brz_ref_seat_map FORMAT TabSeparated");
  const rows = await queryCore(SEAT_MAP_SQL, [loaded === '' ? [] : loaded.split('\n')]);
  if (rows.length === 0) return 0;
  await exec('INSERT INTO bronze.brz_ref_seat_map (event_id, layout_version, section_id, section_name, tier_id, price, seat_count, seat_index_from, seat_index_to)', rows);
  return new Set(rows.map((r) => `${r.event_id}:${r.layout_version}`)).size;
}
