// 관제 콘솔 더미 데이터의 공용 도구: 로컬 DB만 받는 안전장치, 결정적 ID, SQL 글자 만들기, psql 실행.
// - DB에는 docker exec psql로 닿는다. 비밀번호를 읽거나 적지 않는다.
// - 넣기는 모두 ON CONFLICT DO NOTHING이다. 이미 있는 행은 우리 것이든 남의 것이든 고치지 않는다.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const DB_CONTAINER = 'peaket-dev-postgres';
export const SERVICES = Object.freeze(['identity', 'core', 'purchase', 'payment', 'ticket', 'ops']);
/** 이 스크립트가 만든 ID의 앞 여섯 자리. 손으로 DB를 볼 때 더미인지 바로 알아보게 한다 */
export const ID_PREFIX = 'dc5eed';
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
const KST = 9 * HOUR;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
export const dbNameOf = (service) => `peaket_demo_${service}`;

/** 로컬 개발 DB 주소인가: 호스트는 이 PC, 이름은 peaket_demo_<서비스> */
export function isLocalDemoUrl(url) {
  try {
    const u = new URL(url);
    return /^postgres(ql)?:$/.test(u.protocol) && LOOPBACK.has(u.hostname) && SERVICES.map(dbNameOf).includes(u.pathname.slice(1)) && u.search === '';
  } catch {
    return false;
  }
}

/** docker port의 답(예 `127.0.0.1:55432`)이 모두 이 PC 안에서만 열린 주소인가 */
export function isLoopbackPublish(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((l) => LOOPBACK.has(l.slice(0, l.lastIndexOf(':'))));
}

/** 이 PC의 Docker 엔진과 로컬 개발 DB 컨테이너인지 확인한다. 아니면 던진다 */
export function assertLocalContainer(run = (args) => execFileSync('docker', args, { encoding: 'utf8' })) {
  const host = (process.env.DOCKER_HOST ?? '').trim() || run(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).trim();
  if (!/^(npipe|unix):/.test(host)) throw new Error('Docker가 이 PC의 엔진이 아니다. 더미 데이터는 로컬 개발 DB에만 넣는다');
  if (!isLoopbackPublish(run(['port', DB_CONTAINER, '5432/tcp']))) throw new Error(`${DB_CONTAINER}가 이 PC 안에서만 열린 DB가 아니다`);
}

const hex = (text) => createHash('sha256').update(text).digest('hex');
export const sha256Hex = (text) => hex(`peaket-console-content:${text}`);

/** 종류와 열쇠가 같으면 늘 같은 UUID */
export function uid(kind, key) {
  const h = hex(`peaket-console-content:${kind}:${key}`);
  return `${ID_PREFIX}${h.slice(0, 2)}-${h.slice(2, 6)}-4${h.slice(6, 9)}-8${h.slice(9, 12)}-${h.slice(12, 24)}`;
}

/**
 * 더미 회차 ID. purchase의 seat_hold는 회차 ID로 파티션을 나누고, 손으로 정한 ID는 dev_seed 파티션(e0000000~e00000ff)에만 들어간다.
 * 두 번째 마디 5eed가 dev-content.mjs의 회차(e0000001-0000-…)와 가른다
 */
export const eventIdOf = (n) => `e00000${n.toString(16).padStart(2, '0')}-5eed-4000-8000-${String(n).padStart(12, '0')}`;

/** 0~1 사이의 늘 같은 값(고르게 흩은 숫자가 필요할 때) */
export const rand = (key) => Number.parseInt(hex(`peaket-console-content:rand:${key}`).slice(0, 8), 16) / 0xffffffff;
export const pick = (list, key) => list[Math.floor(rand(key) * list.length) % list.length];
export const between = (key, min, max) => min + Math.floor(rand(key) * (max - min + 1));

export const iso = (ms) => new Date(ms).toISOString();
/** 한국 날짜 YYYY-MM-DD */
export const kstDate = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
/** 그 한국 날짜의 시각(ms) */
export const atKst = (date, hour = 0, minute = 0) => Date.parse(`${date}T00:00:00+09:00`) + hour * HOUR + minute * MIN;
const isWeekend = (ms) => [0, 6].includes(new Date(ms + KST).getUTCDay());
/** 주말을 건너뛴 영업일 더하기(공휴일은 보지 않는다. 신정만 뺀다) */
export function addBusinessDays(ms, n) {
  const step = n < 0 ? -DAY : DAY;
  let at = ms;
  for (let left = Math.abs(n); left > 0; ) {
    at += step;
    if (!isWeekend(at) && !kstDate(at).endsWith('-01-01')) left -= 1;
  }
  return at;
}

/** jsonb 칸에 넣을 값 */
export const json = (v) => ({ $json: v });
/** text[]·uuid[]·smallint[] 칸에 넣을 값 */
export const array = (list) => ({ $array: list });
/** 16진 글자를 bytea 칸에 넣을 값 */
export const bytes = (hexText) => ({ $bytes: hexText });

const quote = (s) => `'${s.replaceAll("'", "''")}'`;
export function literal(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('SQL에 넣을 수 없는 숫자다');
    return String(v);
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return quote(v.toISOString());
  if (typeof v === 'string') return quote(v);
  if ('$json' in v) return quote(JSON.stringify(v.$json));
  if ('$bytes' in v) return `'\\x${v.$bytes}'`;
  if ('$array' in v) return quote(`{${v.$array.map((x) => `"${String(x).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`).join(',')}}`);
  throw new Error('SQL에 넣을 수 없는 값이다');
}

/**
 * 한 표에 넣을 행 묶음. pk는 지울 때 쓰는 열쇠 칸이다.
 * pk가 표의 기본 열쇠보다 좁으면(시각이 열쇠에 든 파티션 표) 충돌만으로는 겹침을 막지 못한다. 그런 표는 unique를 켜 이미 있는 행을 먼저 뺀다
 */
export const table = (name, rows, pk = ['id'], { unique = false } = {}) => ({ name, rows, pk: Array.isArray(pk) ? pk : [pk], unique });

/** unique를 켠 표에서 이미 있는 행을 뺀다 */
export function withoutExisting(service, t) {
  if (!t.unique || t.rows.length === 0) return t;
  const [key] = t.pk;
  const existing = new Set(query(service, `select ${key} from ${t.name} where ${key} in (${t.rows.map((r) => literal(r[key])).join(', ')})`).map(([v]) => v));
  return { ...t, rows: t.rows.filter((r) => !existing.has(r[key])) };
}

const CHUNK = 200;
/** 칸이 같은 행끼리 묶어 INSERT 문장을 만든다. 행마다 빠진 칸은 표의 기본값을 쓴다 */
export function insertSql({ name, rows }) {
  const groups = new Map();
  for (const row of rows) {
    const cols = Object.keys(row).filter((k) => row[k] !== undefined);
    const key = cols.join(',');
    if (!groups.has(key)) groups.set(key, { cols, rows: [] });
    groups.get(key).rows.push(row);
  }
  const out = [];
  for (const g of groups.values()) {
    for (let i = 0; i < g.rows.length; i += CHUNK) {
      const values = g.rows.slice(i, i + CHUNK).map((r) => `(${g.cols.map((c) => literal(r[c])).join(', ')})`);
      out.push(`insert into ${name} (${g.cols.join(', ')}) values\n${values.join(',\n')}\non conflict do nothing;`);
    }
  }
  return out.join('\n');
}

/** 외래키로 다른 표를 가리키는 표들: 부모 표 이름 → [{ child, columns, parentColumns }] */
export function foreignKeys(service) {
  const rows = query(
    service,
    `select c.confrelid::regclass, c.conrelid::regclass, (select string_agg(quote_ident(a.attname), ', ' order by k.n) from unnest(c.conkey) with ordinality k(attnum, n) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
            (select string_agg(quote_ident(a.attname), ', ' order by k.n) from unnest(c.confkey) with ordinality k(attnum, n) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
       from pg_constraint c where c.contype = 'f' and c.conparentid = 0 and c.conrelid <> c.confrelid`,
  );
  const out = new Map();
  for (const [parent, child, columns, parentColumns] of rows) out.set(parent, [...(out.get(parent) ?? []), { child, columns, parentColumns }]);
  return out;
}

/** 고른 행과, 그 행을 가리키는 행(화면에서 더미를 승인·처리하며 생긴 것)을 아래에서 위로 지우는 문장 */
function deleteTree(name, where, children, path) {
  const below = (children.get(name) ?? [])
    .filter((c) => !path.includes(c.child))
    .map((c) => deleteTree(c.child, `(${c.columns}) in (select ${c.parentColumns} from ${name} where ${where})`, children, [...path, name]));
  return [...below, `delete from ${name} where ${where};`].join('\n');
}

/** 넣은 행을 열쇠로 골라 지운다. 형 추론이 어긋나지 않게 글자로 견준다 */
export function deleteSql({ name, rows, pk }, children) {
  const out = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    const keys = rows.slice(i, i + CHUNK).map((r) => `(${pk.map((c) => literal(String(r[c]))).join(', ')})`);
    out.push(deleteTree(name, `(${pk.map((c) => `${c}::text`).join(', ')}) in (${keys.join(', ')})`, children, []));
  }
  return out.join('\n');
}

/** psql 한 번. 문장은 표준 입력으로 준다 */
export function psql(service, sql, { tuples = false } = {}) {
  if (!SERVICES.includes(service)) throw new Error(`모르는 DB다: ${service}`);
  const args = ['exec', '-i', DB_CONTAINER, 'psql', '-X', '-U', 'postgres', '-d', dbNameOf(service), '-v', 'ON_ERROR_STOP=1', ...(tuples ? ['-At', '-F', '\t'] : ['-q'])];
  const r = spawnSync('docker', args, { input: sql, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${service} DB: ${(r.stderr || r.stdout).trim().split('\n').slice(0, 6).join('\n')}`);
  return r.stdout.trim();
}

export const query = (service, sql) => {
  const out = psql(service, sql, { tuples: true });
  return out === '' ? [] : out.split('\n').map((l) => l.replace(/\r$/, '').split('\t'));
};

/** 표마다 행 수(한 번에 센다) */
export function countRows(service, names) {
  if (names.length === 0) return new Map();
  const sql = names.map((n) => `select ${literal(n)}, count(*) from ${n}`).join(' union all ');
  return new Map(query(service, sql).map(([n, c]) => [n, Number(c)]));
}
