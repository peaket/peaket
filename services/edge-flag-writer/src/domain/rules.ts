// 함수가 강제하는 입력 규칙과, 저장된 값을 보고 무엇을 할지의 판정(ADR-0456 결정 3·4). 순수 함수만 둔다.
// 저장소 권한은 키 이름을 가르지 못하므로(같은 저장소에 서명 키가 있다) 여기서 막는 것이 전부다.
import type { RejectReason, Scope } from './contract.js';

const DAY_MS = 86_400_000;
/** sale 값의 만료 상한 [가정] */
const SALE_MAX_TTL_MS = 400 * DAY_MS;
/** 켤 때의 mode:entry 만료 상한. ops-svc의 ENTRY_DEGRADED_MAX_TTL_MS(명령 6)와 같은 값이다 */
const ENTRY_MODE_MAX_TTL_MS = DAY_MS;
/** 저장된 판에서 한 번에 올릴 수 있는 폭 [가정]. 꾸민 큰 판 하나가 회차를 판매 종료까지 막는 일을 좁힌다 */
const MAX_VERSION_STEP = 10_000;
/** 저장된 값이 없거나 읽을 수 없을 때 받는 가장 큰 판 [가정] */
const MAX_FIRST_VERSION = 1_000_000;

const SALE_KEY = /^sale:[A-Za-z0-9_-]{1,64}$/;
const MODE_KEY = 'mode:entry';

/** 확인을 마친 값. text는 받은 글이 아니라 아는 칸만으로 다시 만든 글이다 */
export interface Entry {
  text: string;
  /** mode 값에는 판이 없다 */
  version: number | null;
  expireAtMs: number;
}

export type Checked = { ok: true; key: string; entry: Entry } | { ok: false; reason: RejectReason; key: string | null };

/** 저장된 값을 본 뒤 할 일. keep은 쓰지 않아도 이미 바라는 상태인 것이다 */
export type Decision = 'put' | 'delete' | 'keep' | 'newer_stored' | 'version_jump';

type Fields = Record<string, unknown>;
const objectOf = (v: unknown): Fields | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Fields) : null);
const positiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const jsonObject = (text: string): Fields | null => {
  try {
    return objectOf(JSON.parse(text));
  } catch {
    return null;
  }
};

function saleEntry(f: Fields): Entry | null {
  const { soldOut, version, expireAtMs } = f;
  if (typeof soldOut !== 'boolean' || !positiveInt(version) || !positiveInt(expireAtMs)) return null;
  return { text: JSON.stringify({ soldOut, version, expireAtMs }), version, expireAtMs };
}
function modeEntry(f: Fields): Entry | null {
  const { on, expireAtMs } = f;
  if (typeof on !== 'boolean' || !positiveInt(expireAtMs)) return null;
  return { text: JSON.stringify({ on, expireAtMs }), version: null, expireAtMs };
}

interface ScopeRules {
  accepts(key: string): boolean;
  /** 아는 칸이 모두 맞으면 값, 아니면 null. 남는 칸은 보지 않는다 */
  read(f: Fields): Entry | null;
  columns: number;
  expiryOk(f: Fields, entry: Entry, now: number): boolean;
}
const RULES: Record<Scope, ScopeRules> = {
  sale: { accepts: (key) => SALE_KEY.test(key), read: saleEntry, columns: 3, expiryOk: (_f, e, now) => e.expireAtMs <= now + SALE_MAX_TTL_MS },
  mode: {
    accepts: (key) => key === MODE_KEY,
    read: modeEntry,
    columns: 2,
    // 끌 때는 보지 않는다. ops-svc가 만료를 지금으로 보내 함수에 닿을 때는 이미 지난 시각이다
    expiryOk: (f, e, now) => f.on === false || (e.expireAtMs > now && e.expireAtMs <= now + ENTRY_MODE_MAX_TTL_MS),
  },
};

/** 저장소를 보지 않고 가를 수 있는 것을 모두 확인한다. 거절할 때 key는 키 규칙을 지킨 것만 싣는다(로그에 남겨도 되는 글) */
export function checkRequest(scope: Scope, event: unknown, now: number): Checked {
  const reject = (reason: RejectReason, key: string | null = null): Checked => ({ ok: false, reason, key });
  const rules = RULES[scope];
  const request = objectOf(event);
  if (!request || request.schema !== 1 || typeof request.key !== 'string' || typeof request.value !== 'string') return reject('request');
  const { key, value } = request as { key: string; value: string };
  if (!rules.accepts(key)) return reject('key');
  const fields = jsonObject(value);
  const entry = fields && Object.keys(fields).length === rules.columns ? rules.read(fields) : null;
  if (!fields || !entry) return reject('value', key);
  if (!rules.expiryOk(fields, entry, now)) return reject('expiry', key);
  return { ok: true, key, entry };
}

/**
 * 저장된 글과 받은 값을 견준다.
 * 저장된 값은 남는 칸이 있어도 읽는다: 새 판의 함수가 칸을 더한 뒤 되돌렸을 때, 못 읽는 값으로 보고 큰 판을 덮지 않게 하려는 것이다.
 */
export function decide(scope: Scope, storedText: string | null, next: Entry, now: number): Decision {
  const fields = storedText === null ? null : jsonObject(storedText);
  const stored = fields ? RULES[scope].read(fields) : null;
  if (next.version !== null) {
    if (stored?.version && stored.version > next.version) return 'newer_stored';
    if (next.version > (stored?.version ? stored.version + MAX_VERSION_STEP : MAX_FIRST_VERSION)) return 'version_jump';
  }
  if (next.expireAtMs <= now) {
    // 지난 값은 엣지가 무시한다. 없던 키를 새로 만들지 않고, 저장된 값도 지났으면 자리를 돌려준다.
    // 저장된 값이 살아 있으면 지우지 않고 덮는다(늦게 온 옛 켬을 막는 판이 남아야 한다)
    if (storedText === null) return 'keep';
    if (stored && stored.expireAtMs <= now) return 'delete';
  }
  return stored?.text === next.text ? 'keep' : 'put';
}
