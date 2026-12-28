// 결제사 흉내 서버(@peaket/pg-simulator)를 포트를 열지 않고 어댑터에 잇는 fetch. 응답은 흉내 서버가 만든 것 그대로다.
import type { SimulatorApp } from '@peaket/pg-simulator';

export function simulatorFetch(app: SimulatorApp): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    const r = await app.inject({
      method: (init?.method ?? 'GET') as 'GET' | 'POST',
      url: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
    });
    return new Response(r.body, { status: r.statusCode, headers: { 'content-type': String(r.headers['content-type'] ?? 'application/json') } });
  }) as typeof fetch;
}
