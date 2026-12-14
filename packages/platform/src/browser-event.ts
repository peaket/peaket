// 브라우저 오류 사건을 허용 칸만으로 새로 만든다(docs/observability.md §11 '브라우저 사건은 허용 칸만으로 다시 만든다', OPS-070, V-T39 ②,
// FIX-sentry-frame-url-2026-12-14, 시험 F0112U ①~③).
// - 브라우저(packages/telemetry의 beforeSend)와 수집기(services/telemetry-ingest)가 같은 함수를 부른다. 브라우저는 자기 출처와 경로 틀을 넘기고,
//   수집기는 둘 다 모른 채 부른다. 두 번 걸어도 결과가 같다.
// - 받은 객체에서 칸을 지우지 않고 아는 칸만 옮긴다. SDK의 다음 판이나 공개 입력이 더한 칸은 안쪽 칸까지 나가지 않는다.
// - 브라우저 묶음에 들어가므로 Node 모듈과 환경 변수를 쓰지 않는다(플랫폼 package.json의 `./browser-event` 하위 경로).
import { maskPiiText, withPiiTextLimit } from './pii-text.js';

export interface BrowserEventRules {
  /** 화면의 출처(예: https://www.peaket.example). 모르면 화면 주소를 출처만 남긴다 */
  origin?: string;
  /** 경로 틀 목록(예: /events/[id]) */
  routes?: readonly string[];
}

type Json = Record<string, unknown>;

// --- 주소 ---

/** 우리 주소가 아니거나 읽지 못한 주소 */
const OTHER_URL = 'app:///(other)';
const UNKNOWN_ROUTE = '(unknown)';
const APP_SCHEME = 'app://';
/** 주소가 아닌 프레임 표시(SDK와 브라우저가 쓰는 이름) */
const FRAME_MARKS: ReadonlySet<string> = new Set(['<anonymous>', '[native code]', 'native', '?']);
/** 우리 정적 파일의 경로. 파일 이름이 있어야 오류가 난 곳을 찾는다 */
const STATIC_FILE = /^\/(?:(?:_next\/static|assets|remotes)\/[\w.~@/-]+\.(?:js|mjs|wasm(?::wasm-function\[\d+\])?)|seed-color-mode\.js|sw\.js|push\/sw\.js)$/;
/** 이미 바꾼 경로 틀의 조각: [이름]이나 숫자 없는 소문자 낱말 */
const ROUTE_SEGMENT = /^(?:\[[A-Za-z]{1,40}\]|[a-z-]{1,40})$/;

/** 남길 수 있는 출처. 호스트 자리에 다른 글자(괄호·이메일·전화번호)가 든 공개 입력은 출처째 버린다 */
const WEB_ORIGIN = /^https?:\/\/(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::\d+)?$/;

const isStaticFile = (path: string): boolean => STATIC_FILE.test(path) && !path.includes('..');

const segmentsOf = (pathname: string): string[] => pathname.split('/').filter((s) => s.length > 0);

const isRoute = (path: string): boolean => path.startsWith('/') && (path === '/' || path.slice(1).split('/').every((s) => ROUTE_SEGMENT.test(s)));

function parseUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/**
 * 실제 주소를 경로 템플릿으로 바꾼다. 틀이 여럿 맞으면 고정 조각이 많은 틀을 고른다(예: /events/new가 /events/[id]보다 먼저).
 * 모르는 틀은 `(unknown)`이다. 쿼리·조각은 쓰지 않는다
 */
export function routeTemplate(url: string, routes: readonly string[]): string {
  let pathname: string;
  try {
    pathname = new URL(url, 'https://peaket.invalid/').pathname;
  } catch {
    return UNKNOWN_ROUTE;
  }
  const actual = segmentsOf(pathname);
  let best: string | undefined;
  let bestFixed = -1;
  for (const route of routes) {
    const want = segmentsOf(route);
    if (want.length !== actual.length) continue;
    let fixed = 0;
    let matches = true;
    for (let i = 0; i < want.length; i += 1) {
      const segment = want[i]!;
      if (/^\[.+\]$/.test(segment)) continue;
      if (segment !== actual[i]) {
        matches = false;
        break;
      }
      fixed += 1;
    }
    if (matches && fixed > bestFixed) {
      best = route;
      bestFixed = fixed;
    }
  }
  return best ?? UNKNOWN_ROUTE;
}

/** 스킴 없는 주소의 호스트가 호스트 꼴인가. 해석기는 숫자만 있는 이름도 IP 주소로 바꾸므로 글자 그대로 본다 */
function hasHostName(schemeless: string): boolean {
  const authority = /^\/\/([^/?#]*)/.exec(schemeless)?.[1] ?? '';
  const host = authority.slice(authority.lastIndexOf('@') + 1).replace(/:\d*$/, '');
  return host.includes('.') || host === 'localhost';
}

/**
 * 주소 하나를 바꾼다. 우리 정적 파일은 출처와 경로만, 화면 주소는 경로 틀(출처를 모르면 출처만), 바깥 주소는 출처만 남긴다.
 * 쿼리·조각·로그인 정보는 어느 경우에도 남지 않는다
 */
export function cleanEventUrl(url: string, rules: BrowserEventRules = {}): string {
  if (FRAME_MARKS.has(url)) return url;
  if (url.startsWith(`${APP_SCHEME}/`)) {
    const path = url.slice(APP_SCHEME.length);
    if (url === OTHER_URL || isRoute(path)) return url;
    return `${APP_SCHEME}/${UNKNOWN_ROUTE}`;
  }
  const schemeless = url.startsWith('//');
  if (schemeless && !hasHostName(url)) return OTHER_URL;
  const parsed = parseUrl(schemeless ? `https:${url}` : url);
  // blob: 주소의 origin은 안쪽 https: 출처라 프로토콜을 따로 본다
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return OTHER_URL;
  if (!WEB_ORIGIN.test(parsed.origin) || maskPiiText(parsed.origin) !== parsed.origin) return OTHER_URL;

  const isOwn = parsed.origin === rules.origin;
  if (isStaticFile(parsed.pathname) && (isOwn || rules.origin === undefined)) return `${parsed.origin}${parsed.pathname}`;
  if (!isOwn) return `${parsed.origin}/(path)`;
  const route = routeTemplate(parsed.href, rules.routes ?? []);
  return route === UNKNOWN_ROUTE ? `${APP_SCHEME}/${UNKNOWN_ROUTE}` : `${APP_SCHEME}${route}`;
}

// --- 글 ---

/**
 * 글 속 주소. 작은따옴표는 주소에 그대로 들어갈 수 있어(`/search/O'Brien?…`) 뒤에 글자가 이어지면 주소로 본다.
 * ① `스킴://…`·`//…` ② 글머리나 빈칸·따옴표·괄호·`=`·`,`·`:` 뒤의 `/…`(빗금 둘은 ①이 잡는다). 스킴은 31자까지만 찾는다(길이에 비례하게)
 */
const URL_CHARS = String.raw`(?:[^\s"<>\x60']|'(?=[\p{L}\p{N}%]))`;
const TEXT_URL = new RegExp(String.raw`(?:[A-Za-z][A-Za-z0-9+.-]{0,30}:)?\/\/${URL_CHARS}+|(^|[\s"'\x60(\[{=,:])(\/(?!\/)${URL_CHARS}*)`, 'gu');
/** 글로 돌려주는 끝 글자. 닫는 괄호는 주소 안에 여는 짝이 없을 때만 돌려준다 */
const TRAILING_MARKS = new Set(['.', ',', ';', ':', '!', '?', "'"]);
const CLOSING_PAIRS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };
/** 상대 주소에 남기는 조각: 빈 조각, 이미 바꾼 [이름], v1 같은 판, _t 같은 짧은 낱말, 영문 낱말(이은 낱말마다 20자 미만) */
const FIXED_SEGMENT = /^(?:|\[[A-Za-z]{1,40}\]|v\d{1,2}|_[a-z]{1,10}|[A-Za-z]{1,19}(?:[-_][A-Za-z]{1,19})*)$/;
const SIGNED_TOKEN = /eyJ[\w-]*(?:\.[\w-]*){2,4}/g;
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi;
const ULID = /(^|[^0-9A-Za-z])[0-7][0-9A-HJKMNP-TV-Z]{25}(?![0-9A-Za-z])/gi;

const countOf = (text: string, char: string): number => text.split(char).length - 1;

/** 주소 뒤에 붙은 문장 부호를 떼어 [주소, 부호]로 나눈다 */
function splitTrailingMarks(run: string): [string, string] {
  // 짝 없는 닫는 괄호의 수. 떼면서 줄인다(한 글자마다 다시 세면 괄호만 긴 글에서 길이의 제곱이 된다)
  const unpaired = new Map(Object.entries(CLOSING_PAIRS).map(([close, open]) => [close, countOf(run, close) - countOf(run, open)]));
  let end = run.length;
  for (; end > 0; end -= 1) {
    const last = run[end - 1]!;
    if (TRAILING_MARKS.has(last)) continue;
    const left = unpaired.get(last) ?? 0;
    if (left <= 0) break;
    unpaired.set(last, left - 1);
  }
  return [run.slice(0, end), run.slice(end)];
}

function cleanRelativePath(path: string): string {
  const pathname = path.replace(/[?#].*$/su, '');
  if (isStaticFile(pathname)) return pathname;
  return pathname.split('/').map((s) => (FIXED_SEGMENT.test(s) ? s : '[id]')).join('/');
}

function cleanTextUrls(text: string, rules: BrowserEventRules): string {
  return text.replace(TEXT_URL, (run: string, before: string | undefined, relative: string | undefined, offset: number) => {
    const [url, marks] = splitTrailingMarks(relative ?? run);
    if (relative !== undefined) return `${before ?? ''}${cleanRelativePath(url)}${marks}`;
    // 앞 글자가 스킴 글자면 한 칸 띄운다. 붙여 두면 다시 걸 때 `aapp://`처럼 다른 스킴으로 읽힌다
    const gap = offset > 0 && /[A-Za-z0-9+.-]/.test(text[offset - 1]!) ? ' ' : '';
    return `${gap}${cleanEventUrl(url, rules)}${marks}`;
  });
}

/**
 * 글 하나를 바꾼다: 자르기 → 주소 → 서명 토큰·ID → 개인정보 꼴 → 잘렸으면 끝 토막 버리기(docs/observability.md §7 '오류 수집 가림 꼴').
 * 주소를 먼저 바꾼다. 개인정보 꼴을 먼저 걸면 로그인 정보나 쿼리 속 이메일이 지워지며 주소가 깨져 나머지가 남는다
 */
export function cleanEventText(text: string, rules: BrowserEventRules = {}): string {
  return withPiiTextLimit(text, (head) => maskPiiText(cleanTextUrls(head, rules).replace(SIGNED_TOKEN, '[REDACTED]').replace(UUID, '[ID]').replace(ULID, '$1[ID]')));
}

// --- 칸 ---

/** 예외·프레임의 상한(SDK의 상한과 같다). 넘으면 뒤쪽을 남긴다: 잡힌 오류와 오류가 난 줄이 맨 뒤에 있다 */
const MAX_EXCEPTIONS = 6;
const MAX_FRAMES = 50;
const MAX_CONTEXT_TEXT = 100;

const HEX_32 = /^[0-9a-f]{32}$/;
const HEX_16 = /^[0-9a-f]{16}$/;
const FUNCTION_NAME = /^[\w $.<>[\]#*/-]{1,200}$/;
const ERROR_NAME = /^[\w$.-]{1,100}$/;
const MECHANISM_NAME = /^[\w.[\]-]{1,100}$/;
const SDK_TEXT = /^[\w.+-]{1,100}$/;
/** 커밋 SHA 40자나 배포 ID(docs/observability.md §11 '설정값 칸') */
const RELEASE = /^(?:[0-9a-f]{40}|dpl-[a-z0-9]{1,40})$/;
/** 로그 가명 accountRef(16바이트 base64url, pseudonym.ts) */
const ACCOUNT_REF = /^[A-Za-z0-9_-]{22}$/;
const LEVELS = ['fatal', 'error', 'warning', 'log', 'info', 'debug'];
/** config.ts PEAKET_ENVS와 옛 이름 production. config.ts는 서버 모듈이라 가져오지 않는다(같은지는 시험 F0112U ③이 본다) */
const ENVIRONMENTS = ['local', 'ci', 'demo', 'staging', 'prod', 'production'];

const isRecord = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);
const recordOf = (v: unknown): Json => (isRecord(v) ? v : {});

/** 값이 없는 칸을 뺀다 */
const compact = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
/** 남은 칸이 없으면 칸째 뺀다 */
const nonEmpty = (o: Json): Json | undefined => (Object.keys(o).length > 0 ? o : undefined);

const matching = (v: unknown, pattern: RegExp): string | undefined => (typeof v === 'string' && pattern.test(v) ? v : undefined);
const oneOf = (v: unknown, allowed: readonly string[]): string | undefined => (typeof v === 'string' && allowed.includes(v) ? v : undefined);
const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const count = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
/** 이름 칸: 꼴이 맞아도 글 규칙에 걸리면(예: 전화번호) 받지 않는다 */
const nameOf = (v: unknown, pattern: RegExp): string | undefined => {
  const name = matching(v, pattern);
  return name !== undefined && cleanEventText(name) === name ? name : undefined;
};

/** 프레임 하나. 이름 칸이 있는데 꼴이 틀리면 SDK가 모르는 함수에 쓰는 `?`로 바꾼다 */
function frameOf(frame: Json, rules: BrowserEventRules): Json {
  return compact({
    filename: typeof frame.filename === 'string' ? cleanEventUrl(frame.filename, rules) : undefined,
    function: frame.function === undefined ? undefined : (nameOf(frame.function, FUNCTION_NAME) ?? '?'),
    lineno: count(frame.lineno),
    colno: count(frame.colno),
    in_app: flag(frame.in_app),
  });
}

function mechanismOf(mechanism: Json): Json | undefined {
  return nonEmpty(
    compact({
      type: nameOf(mechanism.type, MECHANISM_NAME),
      handled: flag(mechanism.handled),
      synthetic: flag(mechanism.synthetic),
      source: nameOf(mechanism.source, MECHANISM_NAME),
      exception_id: count(mechanism.exception_id),
      parent_id: count(mechanism.parent_id),
      is_exception_group: flag(mechanism.is_exception_group),
    }),
  );
}

function exceptionOf(value: Json, textOf: (v: unknown) => string | undefined, rules: BrowserEventRules): Json {
  const frames = recordOf(value.stacktrace).frames;
  return compact({
    type: value.type === undefined ? undefined : (nameOf(value.type, ERROR_NAME) ?? 'Error'),
    value: textOf(value.value),
    mechanism: mechanismOf(recordOf(value.mechanism)),
    stacktrace: Array.isArray(frames) ? { frames: frames.filter(isRecord).slice(-MAX_FRAMES).map((f) => frameOf(f, rules)) } : undefined,
  });
}

/** SDK가 글 대신 쓰는 객체 꼴 message는 세 칸만 */
function messageObjectOf(message: Json, textOf: (v: unknown) => string | undefined): Json | undefined {
  return nonEmpty(
    compact({
      message: textOf(message.message),
      formatted: textOf(message.formatted),
      params: Array.isArray(message.params) ? message.params.map(textOf).filter((p) => p !== undefined) : undefined,
    }),
  );
}

function contextsOf(contexts: Json): Json {
  // 글 규칙을 건 뒤의 길이를 본다. 먼저 자르면 잘린 이메일·전화번호가 꼴에 맞지 않아 남는다
  const shortText = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const text = cleanEventText(v);
    return text.length <= MAX_CONTEXT_TEXT ? text : undefined;
  };
  const describe = (v: unknown): Json | undefined => {
    const c = recordOf(v);
    return nonEmpty(compact({ name: shortText(c.name), version: shortText(c.version), family: shortText(c.family), model: shortText(c.model), brand: shortText(c.brand) }));
  };
  const trace = recordOf(contexts.trace);
  return compact({
    browser: describe(contexts.browser),
    os: describe(contexts.os),
    device: describe(contexts.device),
    trace: nonEmpty(compact({ trace_id: matching(trace.trace_id, HEX_32), span_id: matching(trace.span_id, HEX_16), parent_span_id: matching(trace.parent_span_id, HEX_16) })),
  });
}

function tagsOf(tags: Json): Json {
  const route = tags.route;
  return compact({
    route: route === undefined ? undefined : typeof route === 'string' && isRoute(route) ? route : UNKNOWN_ROUTE,
    browserTraceId: matching(tags.browserTraceId, HEX_32),
  });
}

/** 브라우저 오류 사건을 허용 칸만으로 새로 만든다. 받은 사건은 고치지 않고, 모양이 이상해도 던지지 않는다 */
export function rebuildBrowserEvent(event: unknown, rules: BrowserEventRules = {}): Json {
  const e = recordOf(event);
  const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? cleanEventText(v, rules) : undefined);
  const exceptions = recordOf(e.exception).values;
  const accountRef = matching(recordOf(e.user).id, ACCOUNT_REF);
  const sdk = recordOf(e.sdk);
  return compact({
    event_id: matching(e.event_id, HEX_32),
    timestamp: Number.isFinite(e.timestamp) ? e.timestamp : undefined,
    platform: oneOf(e.platform, ['javascript']),
    level: oneOf(e.level, LEVELS),
    release: matching(e.release, RELEASE),
    environment: oneOf(e.environment, ENVIRONMENTS),
    exception: Array.isArray(exceptions) ? { values: exceptions.filter(isRecord).slice(-MAX_EXCEPTIONS).map((v) => exceptionOf(v, textOf, rules)) } : undefined,
    message: isRecord(e.message) ? messageObjectOf(e.message, textOf) : textOf(e.message),
    fingerprint: Array.isArray(e.fingerprint) ? e.fingerprint.map(textOf).filter((f) => f !== undefined) : undefined,
    tags: isRecord(e.tags) ? tagsOf(e.tags) : undefined,
    user: accountRef === undefined ? undefined : { id: accountRef },
    contexts: isRecord(e.contexts) ? contextsOf(e.contexts) : undefined,
    // 받는 곳이 사용자 IP를 짐작하지 않게 한다
    sdk: compact({ name: nameOf(sdk.name, SDK_TEXT), version: nameOf(sdk.version, SDK_TEXT), settings: { infer_ip: 'never' } }),
  });
}
