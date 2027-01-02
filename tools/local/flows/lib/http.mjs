// 브라우저처럼 쿠키를 이어 쓰는 HTTP 클라이언트. 기대한 상태가 아니면 어느 단계가 왜 실패했는지를 던진다.
const TIMEOUT_MS = 30_000;

export class FlowHttpError extends Error {
  constructor(step, status, body, text) {
    const type = typeof body?.type === 'string' ? body.type.split('/').pop() : '';
    super([`${step} → ${status}`, type, body?.title ?? text.slice(0, 200)].filter(Boolean).join(' '));
    this.name = 'FlowHttpError';
    this.status = status;
    /** Problem 응답의 이름(예: seat-already-held) */
    this.type = type;
    this.body = body;
  }
}

/** Set-Cookie 한 줄을 읽는다. 지우는 줄(Max-Age=0이나 지난 Expires)이면 값이 undefined다 */
export function readSetCookie(line, nowMs = Date.now()) {
  const [pair, ...attributes] = line.split(';').map((s) => s.trim());
  const at = pair.indexOf('=');
  const attr = (name) => attributes.find((a) => a.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1);
  const isExpired = Number(attr('max-age') ?? 1) <= 0 || Date.parse(attr('expires') ?? '') <= nowMs;
  return { name: pair.slice(0, at), value: isExpired ? undefined : pair.slice(at + 1) };
}

export class Client {
  #cookies = new Map();
  #base;
  #origin;
  #refreshPath;

  /**
   * @param {{ base: string, origin?: string, refreshPath?: string, cookies?: Record<string, string> }} o
   *   origin은 그 화면의 출처. refreshPath를 주면 액세스 토큰이 만료됐을 때(401) 한 번 갱신하고 다시 보낸다
   */
  constructor({ base, origin, refreshPath, cookies = {} }) {
    this.#base = base;
    this.#origin = origin;
    this.#refreshPath = refreshPath;
    this.setCookies(cookies);
  }

  setCookies(cookies) {
    for (const [name, value] of Object.entries(cookies)) this.#cookies.set(name, value);
  }

  /** 브라우저에 넘길 지금 쿠키. 값은 출력하지 않는다 */
  cookieEntries() {
    return [...this.#cookies];
  }

  /**
   * @param {string} step 사람이 읽을 단계 이름
   * @param {string} request 'POST /v1/orders'
   * @param {{ body?: unknown, form?: FormData, headers?: Record<string, string>, expected?: number[] }} [o] expected를 주지 않으면 2xx만 받는다
   * @returns {Promise<{ status: number, body: any, headers: Headers }>}
   */
  async call(step, request, o = {}) {
    let answer = await this.#send(request, o);
    if (answer.status === 401 && this.#refreshPath !== undefined && !request.endsWith(this.#refreshPath) && !o.expected?.includes(401)) {
      const renewed = await this.#send(`POST ${this.#refreshPath}`, {});
      if (renewed.status < 300) answer = await this.#send(request, o);
    }
    const isExpected = o.expected ? o.expected.includes(answer.status) : answer.status >= 200 && answer.status < 300;
    if (!isExpected) throw new FlowHttpError(step, answer.status, answer.body, answer.text);
    return answer;
  }

  async #send(request, { body, form, headers = {} }) {
    const [method, path] = request.split(' ');
    const res = await fetch(`${this.#base}${path}`, {
      method,
      headers: {
        ...(this.#origin === undefined ? {} : { origin: this.#origin, 'sec-fetch-site': 'same-site' }),
        ...(this.#cookies.size === 0 ? {} : { cookie: [...this.#cookies].map(([k, v]) => `${k}=${v}`).join('; ') }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    for (const line of res.headers.getSetCookie()) {
      const { name, value } = readSetCookie(line);
      if (value === undefined) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: jsonOf(text) };
  }
}

/** JSON이 아니면(좌석 상태 바이트 등) undefined */
function jsonOf(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
