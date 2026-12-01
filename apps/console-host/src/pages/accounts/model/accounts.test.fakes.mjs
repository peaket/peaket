// SCR-064 화면 시험의 REST 대역(시험 전용). 이름이 *.test.mjs로 끝나지 않아 node --test가 시험 파일로 돌리지 않는다.
// 전역 fetch 자리만 바꾸고, 본문 만들기·검사·오류 글은 진짜 모듈을 쓴다. 받은 요청의 메서드·경로·쿼리·머리·본문을 적는다.
export const ACC1 = '0190f3a1-7c2e-7a00-8000-000000000101';
export const ACC2 = '0190f3a1-7c2e-7a00-8000-000000000102';
export const ACC3 = '0190f3a1-7c2e-7a00-8000-000000000103';
export const SESSION1 = '0190f3a1-7c2e-7a00-8000-000000000201';
export const SESSION2 = '0190f3a1-7c2e-7a00-8000-000000000202';
export const APPROVAL = '0190f3a1-7c2e-7a00-8000-000000000301';
export const PROMOTER = '0190f3a1-7c2e-7a00-8000-000000000401';

export function json(status, body, headers = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

export function problem(status, type = 'about:blank', extra = {}) {
  return new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '서버 원문 제목', status, ...extra }), {
    status,
    headers: { 'content-type': 'application/problem+json; charset=utf-8' },
  });
}

/** 전역 fetch를 가로채 method·path로 답한다. install()/restore()는 시험마다 부른다 */
export function fakeRest() {
  const routes = [];
  const requests = [];
  let original;

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers ?? undefined).entries());
    const raw = typeof init.body === 'string' ? init.body : undefined;
    const req = {
      method,
      path: url.pathname,
      url,
      query: Object.fromEntries(url.searchParams.entries()),
      headers,
      raw,
      body: raw && raw.startsWith('{') ? JSON.parse(raw) : undefined,
    };
    requests.push(req);
    const hit = routes.find((r) => r.method === method && (typeof r.path === 'string' ? r.path === req.path : r.path.test(req.path)));
    if (!hit) return problem(404, 'not-found');
    return hit.handler(req);
  };

  return {
    on(method, path, handler) {
      routes.push({ method, path, handler });
    },
    sent(method, path) {
      return requests.filter((r) => r.method === method && (typeof path === 'string' ? r.path === path : path.test(r.path)));
    },
    requests,
    install() {
      original ??= globalThis.fetch;
      globalThis.fetch = fetchImpl;
    },
    restore() {
      if (original) globalThis.fetch = original;
    },
  };
}

/** 관리 계정 한 줄(openapi AdminAccount). 시험마다 필요한 칸만 덮어쓴다 */
export function account(over = {}) {
  return {
    adminAccountId: ACC1,
    emailMasked: 'mi***@peaket.example',
    displayName: '민호',
    group: 'OPS',
    role: 'operator',
    status: 'ACTIVE',
    lockKind: 'NONE',
    totpEnrolled: true,
    passkeyCount: 1,
    designations: [],
    version: 3,
    lastLoginAt: '2026-10-15T05:20:00.000Z',
    ...over,
  };
}

export function accountDetail(over = {}) {
  return {
    ...account(),
    sessions: [
      { sessionId: SESSION1, browser: 'Chrome', os: 'Windows', createdAt: '2026-10-15T05:20:00.000Z', lastActiveAt: '2026-10-15T09:58:00.000Z' },
      { sessionId: SESSION2, browser: 'Edge', os: 'Windows', createdAt: '2026-10-15T02:00:00.000Z', lastActiveAt: '2026-10-15T09:47:00.000Z' },
    ],
    ...over,
  };
}

export function permissionChange(over = {}) {
  return {
    changedAt: '2026-10-15T05:20:00.000Z',
    action: 'ROLE_CHANGED',
    fromRole: 'viewer',
    toRole: 'operator',
    actorAdminAccountId: '0190f3a1-7c2e-7a00-8000-000000000001',
    actorRole: 'commander',
    ...over,
  };
}

/** 재인증 1단계에 바로 DONE(패스키까지 확인한 토큰)으로 답한다. 토큰은 부를 때마다 새 값이다 */
export function reauthServer(api, { factors = ['password', 'totp', 'passkey'] } = {}) {
  const issued = [];
  api.on('POST', '/v1/ops/auth/reauthentications', () => {
    const token = `reauth.${issued.length + 1}.${'x'.repeat(16)}`;
    issued.push(token);
    return json(200, { next: 'DONE', reauthToken: token, factors, expiresInSeconds: 300 });
  });
  return issued;
}
