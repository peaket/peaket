// /_t/err 봉투를 검사·가림해 Sentry로 전달한다(F-01-12-sentry, OPS-070, ADR-0439 결정 7의 후속).
// - 봉투 머리의 dsn은 절대 목적지로 쓰지 않는다. 설정한 PEAKET_SENTRY_DSN 하나로만 보낸다(위조 DSN SSRF를 막는다).
// - event 항목만 넘기고 attachment·session·replay_event·client_report·check_in·profile·log는 버린다.
// - 이벤트 본문은 플랫폼의 lockEvent(서버 가림)로 다시 가린 뒤 server_name·runtime 문맥을 지운다(브라우저 사건의 허용 문맥만 남긴다).
// - 응답은 부르는 쪽(ingest-app)이 먼저 204로 돌려주고, 전달은 큐에 넣어 비동기로 한다. 실패·시간 초과·3xx는 재시도 없이 버린다.
// - 큐 256건·동시 4건·초당 50건 [가정]·시한 5초 [가정]. 본문·주소·사용자 식별값은 로그·라벨에 남기지 않는다.
import { Buffer } from 'node:buffer';
import { isSentryDsn, lockEvent } from '@peaket/platform';

export type SentryForwardResultName = 'forwarded' | 'failed' | 'disabled' | 'invalid' | 'overflow' | 'rate_limited';

export interface SentryForwardResult {
  result: SentryForwardResultName;
  /** 실제로 네트워크 요청을 보냈는가(전달 시간 히스토그램은 보낸 사건만 잰다) */
  sent: boolean;
  durationMs: number;
}

export interface SentryForwarderOptions {
  /** PEAKET_SENTRY_DSN. 비면 전달을 끄고 네트워크 호출이 없다 */
  dsn: string | undefined;
  /** PEAKET_ENV. http:// DSN은 local·ci에서만 받는다 */
  env: string;
  /** 바깥 경계. 시험은 가짜 fetch를 넣는다. 기본은 전역 fetch */
  fetch?: typeof fetch;
  /** 시험용 시계(토큰 버킷) */
  now?: () => number;
  /** 대기 큐 상한 [가정] */
  bufferSize?: number;
  /** 동시에 보내는 수 [가정] */
  concurrency?: number;
  /** 한 요청의 시한(ms) [가정] */
  timeoutMs?: number;
}

export interface SentryForwarder {
  forward(body: string): Promise<SentryForwardResult>;
  close(): Promise<void>;
}

/** 대기 큐 상한 [가정](계획 §3.4) */
export const SENTRY_FORWARD_BUFFER = 256;
/** 동시에 보내는 수 [가정](계획 §3.4) */
export const SENTRY_FORWARD_CONCURRENCY = 4;
/** 한 요청의 시한(ms) [가정](계획 §3.4) */
export const SENTRY_FORWARD_TIMEOUT_MS = 5_000;
/** 전체 초당 전달 한도 [가정](Sentry 쿼터 보호, 계획 §3.4) */
export const SENTRY_FORWARD_PER_SECOND = 50;

interface EnvelopeItem {
  type: string;
  body: string;
}

interface ParsedEnvelope {
  header: Record<string, unknown>;
  items: EnvelopeItem[];
}

function jsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** 봉투(머리 줄, 항목 머리·본문 반복)를 바이트 경계로 나눈다. 형식이 틀리면 undefined */
function parseEnvelope(text: string): ParsedEnvelope | undefined {
  const buf = Buffer.from(text, 'utf8');
  const headEnd = buf.indexOf(0x0a);
  if (headEnd < 0) return undefined;
  const header = jsonObject(buf.subarray(0, headEnd).toString('utf8'));
  if (!header) return undefined;

  const items: EnvelopeItem[] = [];
  let pos = headEnd + 1;
  while (pos < buf.length) {
    // 항목 사이의 빈 줄은 건너뛴다(Sentry 봉투 규칙)
    if (buf[pos] === 0x0a) {
      pos += 1;
      continue;
    }
    const lineEnd = buf.indexOf(0x0a, pos);
    if (lineEnd < 0) return undefined;
    const meta = jsonObject(buf.subarray(pos, lineEnd).toString('utf8'));
    if (!meta || typeof meta.type !== 'string') return undefined;
    const length = meta.length;
    if (length !== undefined && (typeof length !== 'number' || !Number.isInteger(length) || length < 0)) return undefined;
    const start = lineEnd + 1;
    const size = typeof length === 'number' ? length : buf.length - start;
    if (start + size > buf.length) return undefined;
    items.push({ type: meta.type, body: buf.subarray(start, start + size).toString('utf8') });
    pos = start + size;
  }
  return items.length > 0 ? { header, items } : undefined;
}

/** 설정 DSN의 봉투 엔드포인트. 경로의 프로젝트 번호 뒤에 /envelope/을 붙인다 */
function envelopeUrl(dsn: string): string {
  const u = new URL(dsn);
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}/envelope/`;
}

/** 남기는 문맥(브라우저 beforeSend와 같은 허용 칸). 그 밖의 문맥은 지우면서 안의 값도 비밀 후보로 모은다 */
const KEPT_CONTEXTS = new Set(['browser', 'os', 'device', 'trace']);
/** 이보다 짧은 값은 글에서 지우지 않는다(흔한 짧은 글자까지 지우면 오류 글이 못 읽게 된다) */
const MIN_SECRET_LENGTH = 4;

/**
 * 지우는 칸(사용자 정보·요청·이동 기록·추가 칸·서버 이름·요청 문맥)의 글 값을 모은다.
 * 같은 값이 남는 글(message·exception value 등)에 다시 나타나면 그대로 나가지 않게 하기 위해서다(공개 입력 방어, 계획 §3.4 ③)
 */
function collectSecretStrings(event: Record<string, unknown>): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (typeof value === 'string') {
      if (value.length >= MIN_SECRET_LENGTH) found.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) walk(item, depth + 1);
    }
  };
  const user = event.user as Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(user ?? {})) if (key !== 'id') walk(value, 0);
  walk(event.request, 0);
  walk(event.breadcrumbs, 0);
  walk(event.extra, 0);
  walk(event.server_name, 0);
  for (const [key, value] of Object.entries((event.contexts ?? {}) as Record<string, unknown>)) if (!KEPT_CONTEXTS.has(key)) walk(value, 0);
  // 긴 값부터 바꿔 짧은 값이 긴 값을 먼저 쪼개지 않게 한다
  return [...found].sort((a, b) => b.length - a.length);
}

/** 글 값에서 지우는 칸의 값(비밀 후보)을 `[REDACTED]`로 바꾼다. 칸 거름 뒤 남은 글에만 건다 */
function scrubSecrets(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const secret of secrets) out = out.split(secret).join('[REDACTED]');
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, scrubSecrets(item, secrets)]));
  }
  return value;
}

/** 봉투 머리의 dsn은 버리고 설정 DSN으로 덮어쓴다. event 항목만, 서버 가림 뒤 브라우저 문맥만 남긴다 */
function rebuildEnvelope(parsed: ParsedEnvelope, dsn: string): { body: string; events: number } | undefined {
  const lines: string[] = [];
  const header = {
    event_id: parsed.header.event_id,
    sent_at: parsed.header.sent_at ?? new Date().toISOString(),
    dsn,
  };
  lines.push(JSON.stringify(header));

  let events = 0;
  for (const item of parsed.items) {
    if (item.type !== 'event') continue;
    const event = jsonObject(item.body);
    if (!event) return undefined;
    const secrets = collectSecretStrings(event);
    const locked = lockEvent(event as unknown as Parameters<typeof lockEvent>[0]) as unknown as Record<string, unknown>;
    // 브라우저 사건에는 서버 실행 환경이 없다. 서버 문맥(server_name·runtime)을 지워 beforeSend와 같은 칸만 남긴다
    delete locked.server_name;
    const contexts = locked.contexts as Record<string, unknown> | undefined;
    if (contexts) {
      delete contexts.runtime;
      locked.contexts = contexts;
    }
    // 남은 글에 지운 칸의 값이 다시 나타나면(예: message에 사용자 이메일) 가린다
    for (const key of ['exception', 'message', 'fingerprint', 'transaction', 'tags']) {
      if (key in locked) locked[key] = scrubSecrets(locked[key], secrets);
    }
    const body = JSON.stringify(locked);
    lines.push(JSON.stringify({ type: 'event', length: Buffer.byteLength(body, 'utf8') }));
    lines.push(body);
    events += 1;
  }
  return events > 0 ? { body: lines.join('\n'), events } : undefined;
}

export function createSentryForwarder(o: SentryForwarderOptions): SentryForwarder {
  const dsn = o.dsn?.trim();
  if (!dsn || !isSentryDsn(dsn, o.env)) {
    return {
      forward: async () => ({ result: dsn ? 'invalid' : 'disabled', sent: false, durationMs: 0 }),
      close: async () => {},
    };
  }

  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? (() => Date.now());
  const bufferSize = o.bufferSize ?? SENTRY_FORWARD_BUFFER;
  const concurrency = o.concurrency ?? SENTRY_FORWARD_CONCURRENCY;
  const timeoutMs = o.timeoutMs ?? SENTRY_FORWARD_TIMEOUT_MS;
  const url = envelopeUrl(dsn);
  const key = new URL(dsn).username;

  // 초당 50건 토큰 버킷 [가정]. 설정 DSN의 쿼터를 지킨다
  let tokens = SENTRY_FORWARD_PER_SECOND;
  let lastRefill = now();
  const takeToken = (): boolean => {
    const at = now();
    const elapsed = Math.max(0, at - lastRefill);
    tokens = Math.min(SENTRY_FORWARD_PER_SECOND, tokens + (elapsed / 1_000) * SENTRY_FORWARD_PER_SECOND);
    lastRefill = at;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };

  let closed = false;
  let active = 0;
  const waiting: Array<{ body: string; resolve: (r: SentryForwardResult) => void }> = [];
  const inflight = new Set<Promise<void>>();

  const send = async (body: string): Promise<Response> =>
    doFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        // DSN 공개 키는 Sentry 봉투 인증 머리에만 쓰고 로그·지표에는 남기지 않는다
        'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=peaket-telemetry-ingest/1.0`,
      },
      body,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });

  const start = (task: { body: string; resolve: (r: SentryForwardResult) => void }): void => {
    active += 1;
    const started = now();
    const run = send(task.body)
      .then(
        (res) => res.status >= 200 && res.status < 300,
        () => false,
      )
      .then((ok) => {
        task.resolve({ result: ok ? 'forwarded' : 'failed', sent: true, durationMs: Math.max(0, now() - started) });
      })
      .finally(() => {
        active -= 1;
        inflight.delete(run);
        drain();
      });
    inflight.add(run);
  };

  const drain = (): void => {
    if (closed) return;
    while (active < concurrency && waiting.length > 0) {
      const next = waiting.shift();
      if (next) start(next);
    }
  };

  return {
    async forward(body: string): Promise<SentryForwardResult> {
      if (closed) return { result: 'failed', sent: false, durationMs: 0 };
      if (!takeToken()) return { result: 'rate_limited', sent: false, durationMs: 0 };
      const parsed = parseEnvelope(body);
      if (!parsed) return { result: 'invalid', sent: false, durationMs: 0 };
      const rebuilt = rebuildEnvelope(parsed, dsn);
      if (!rebuilt) return { result: 'invalid', sent: false, durationMs: 0 };

      return new Promise<SentryForwardResult>((resolve) => {
        const task = { body: rebuilt.body, resolve };
        if (active < concurrency) start(task);
        else if (waiting.length < bufferSize) waiting.push(task);
        else resolve({ result: 'overflow', sent: false, durationMs: 0 });
      });
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      for (const task of waiting.splice(0)) task.resolve({ result: 'failed', sent: false, durationMs: 0 });
      await Promise.allSettled([...inflight]);
    },
  };
}
