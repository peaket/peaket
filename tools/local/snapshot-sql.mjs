// 호스트 개발 스택(dev-stack.mjs)의 시드 스냅샷 복원 SQL 손질. 스냅샷은 kind 데모 무대에서 뜬 데이터만의 덤프(COPY 묶음)이고,
// 복원은 그날 마이그레이션을 마친 빈 DB에 붓는다. 그래서 스냅샷을 뜬 날과 복원하는 날이 다르면 세 가지가 부딪친다(2026-12-21):
// ① 날짜별 파티션: 덤프에는 뜬 날 무렵의 일별 파티션(outbox_p20261218 등)이 있는데 마이그레이션은 오늘부터만 만든다 → 없는 칸을 미리 만든다
// ② 마이그레이션 기록(peaket_migration): 오늘 마이그레이션이 이미 채웠고, 스냅샷 쪽이 더 옛 목록이다 → 스냅샷 행을 붓지 않는다
// ③ 마이그레이션이 미리 넣는 기준 행(product_type 등): 같은 키가 겹친다 → 스냅샷이 채울 표를 먼저 비운다
// 순수 함수만 둔다(시험이 바로 부른다). 파티션 경계는 그 칸 부모의 분할 열 종류(uuid는 UUIDv7 시각 앞자리, 그 밖은 시각)를 DB에서 보고 고른다.

const COPY_RE = /^COPY (public\.[a-z0-9_]+) [^\n]*FROM stdin;\r?\n[\s\S]*?^\\\.\r?\n?/gm;
const PART_RE = /^public\.([a-z0-9_]+)_p(\d{8})$/;
/** 스냅샷에서 붓지 않는 표(마이그레이션이 지금 판으로 채운다) */
const SKIP_TABLES = new Set(['public.peaket_migration']);
const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;

/** 'YYYYMMDD'(한국 날짜) 0시의 UTC 밀리초 */
export function kstDayStartMs(day) {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8))) - KST_OFFSET_MS;
}

/** UUIDv7 범위 경계: 앞 48비트가 밀리초 시각, 나머지는 0 */
export function uuidV7Floor(ms) {
  const h = ms.toString(16).padStart(12, '0');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-0000-0000-000000000000`;
}

/** 덤프 안 COPY 대상 표 이름(public.x)을 나온 차례대로, 겹치지 않게 */
export function copyTables(sql) {
  return [...new Set([...sql.matchAll(COPY_RE)].map((m) => m[1]))];
}

/** 이름이 '<부모>_pYYYYMMDD'인 일별 파티션 */
export function dailyPartitions(tables) {
  const out = [];
  for (const t of tables) {
    const m = PART_RE.exec(t);
    if (m) out.push({ table: t, parent: `public.${m[1]}`, day: m[2] });
  }
  return out;
}

/** 없는 일별 파티션을 만드는 DO 묶음. 부모의 분할 열 종류로 경계를 고르고, 이미 있으면 건너뛴다 */
export function partitionSql({ table, parent, day }) {
  const lo = kstDayStartMs(day);
  const hi = lo + DAY_MS;
  const iso = (ms) => new Date(ms).toISOString();
  return [
    'DO $snap$ DECLARE k text; BEGIN',
    `  IF to_regclass('${table}') IS NULL AND to_regclass('${parent}') IS NOT NULL THEN`,
    `    SELECT format_type(a.atttypid, a.atttypmod) INTO k FROM pg_partitioned_table p JOIN pg_attribute a ON a.attrelid = p.partrelid AND a.attnum = p.partattrs[0] WHERE p.partrelid = '${parent}'::regclass;`,
    `    IF k = 'uuid' THEN EXECUTE format('CREATE TABLE %s PARTITION OF %s FOR VALUES FROM (%L) TO (%L)', '${table}', '${parent}', '${uuidV7Floor(lo)}', '${uuidV7Floor(hi)}');`,
    `    ELSE EXECUTE format('CREATE TABLE %s PARTITION OF %s FOR VALUES FROM (%L) TO (%L)', '${table}', '${parent}', '${iso(lo)}', '${iso(hi)}'); END IF;`,
    '  END IF;',
    'END $snap$;',
  ].join('\n');
}

/**
 * 마이그레이션을 마친 DB에 부을 스냅샷 SQL을 만든다: 없는 일별 파티션 만들기 → 붓는 표 비우기 → 마이그레이션 기록을 뺀 덤프 본문.
 * 트리거·외래 키 검사는 끈 채로 붓는다(session_replication_role = replica, 덤프 표 차례와 상관없이 붓는다).
 */
export function prepareSnapshotSql(sql) {
  const tables = copyTables(sql).filter((t) => !SKIP_TABLES.has(t));
  const body = sql.replace(COPY_RE, (block, table) => (SKIP_TABLES.has(table) ? '' : block));
  const parts = dailyPartitions(tables).map(partitionSql);
  return [
    'SET session_replication_role = replica;',
    ...parts,
    ...(tables.length ? [`TRUNCATE ${tables.join(', ')} CASCADE;`] : []),
    body,
    'RESET session_replication_role;',
    '',
  ].join('\n');
}
