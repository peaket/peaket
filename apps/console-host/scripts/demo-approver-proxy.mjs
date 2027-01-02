// 데모 승인자 도우미로 넘기는 길(로컬 데모 전용, ADR-0095 결정 4, ADR-0726 결정 7). 화면은 같은 출처만 부를 수 있어 콘솔 서버가 넘긴다.
// PEAKET_CONSOLE_DEMO=1과 PEAKET_DEMO_APPROVER_TARGET(이 PC의 주소)이 모두 있을 때만 켜진다. local·ci 밖에서는 켜지지 않는다.
import { request } from 'node:http';

export const DEMO_APPROVALS_PATH = '/demo/approvals';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** @param {Record<string, string | undefined>} env */
export function demoApproverMiddleware(env) {
  const target = env.PEAKET_DEMO_APPROVER_TARGET;
  const isLocal = env.PEAKET_ENV === undefined || env.PEAKET_ENV === 'local' || env.PEAKET_ENV === 'ci';
  if (env.PEAKET_CONSOLE_DEMO !== '1' || !target || !isLocal) return undefined;
  const to = new URL(target);
  if (to.protocol !== 'http:' || !LOOPBACK.has(to.hostname)) throw new Error('PEAKET_DEMO_APPROVER_TARGET은 이 PC의 http 주소여야 한다');
  return (req, res) => {
    const { origin, 'content-type': type } = req.headers;
    const upstream = request({ host: to.hostname, port: to.port, path: DEMO_APPROVALS_PATH, method: req.method, headers: { ...(origin ? { origin } : {}), ...(type ? { 'content-type': type } : {}) } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, { 'content-type': answer.headers['content-type'] ?? 'application/json', 'cache-control': 'no-store' });
      answer.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end('{}');
    });
    req.pipe(upstream);
  };
}
