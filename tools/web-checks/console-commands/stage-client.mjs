// F-03-4 실제 서버 무대의 시험 쪽 도우미(console-commands/stage.mjs가 여는 제어 HTTP).
// HTTPS 무대(PEAKET_CONSOLE_COMMANDS_HTTPS=1)는 자기 서명 localhost 인증서라, 이 파일의 요청은 검증을 끄지 않고 그 인증서(PEM)만 믿는다
// (PEAKET_PREVIEW_TLS_CA, 없으면 .cache/peaket-tools/peaket-localhost.crt. make-local-pfx.ps1·README의 openssl 절차가 PFX 옆에 남긴다).
import { existsSync, readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HTTPS = process.env.PEAKET_CONSOLE_COMMANDS_HTTPS === '1';
const STAGE_HOST = HTTPS ? 'localhost' : '127.0.0.1';
export const STAGE_URL = process.env.PEAKET_CONSOLE_COMMANDS_STAGE ?? `${HTTPS ? 'https' : 'http'}://${STAGE_HOST}:4281`;
// console-commands → web-checks → tools → 저장소 뿌리
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TLS_CA = process.env.PEAKET_PREVIEW_TLS_CA?.trim() || join(REPO, '.cache', 'peaket-tools', 'peaket-localhost.crt');

/** HTTPS 무대 인증서의 공개 인증서(PEM). 없으면 검증을 끄는 대체 길 없이 멈춘다 */
let tlsCaPem;
function tlsCa() {
  if (tlsCaPem) return tlsCaPem;
  if (!existsSync(TLS_CA)) {
    throw new Error(`HTTPS 무대의 공개 인증서(PEM)가 없다: ${TLS_CA}(make-local-pfx.ps1이나 console-commands/README.md의 openssl 절차가 PFX 옆에 peaket-localhost.crt를 남긴다. 다른 자리면 PEAKET_PREVIEW_TLS_CA)`);
  }
  tlsCaPem = readFileSync(TLS_CA);
  return tlsCaPem;
}

/** @param {string} path @param {{ method?: string, headers?: Record<string, string>, body?: string }} [init] */
async function json(path, init = {}) {
  const url = `${STAGE_URL}${path}`;
  if (!url.startsWith('https:')) {
    const r = await fetch(url, init);
    const body = await r.json().catch(() => undefined);
    if (!r.ok) throw new Error(`${path} ${r.status}: ${JSON.stringify(body)}`);
    return body;
  }
  const ca = tlsCa();
  return new Promise((resolveP, reject) => {
    const payload = init.body === undefined ? undefined : Buffer.from(init.body);
    const req = httpsRequest(
      url,
      {
        method: init.method ?? 'GET',
        headers: { ...(init.headers ?? {}), ...(payload ? { 'content-length': String(payload.length) } : {}) },
        ca,
        timeout: 120_000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = undefined;
          }
          if ((res.statusCode ?? 500) >= 200 && (res.statusCode ?? 500) < 300) resolveP(body);
          else reject(new Error(`${path} ${res.statusCode}: ${text}`));
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`${path} 시간 초과`)));
    if (payload) req.write(payload);
    req.end();
  });
}

export const stageStatus = () => json('/stage/status');
export const stageLogs = () => json('/stage/logs');
export const storesOf = (eventId, commandId) => json(`/stage/stores?event=${encodeURIComponent(eventId)}&commandId=${encodeURIComponent(commandId)}`);
export const restartOps = (body) => json('/stage/ops/restart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// F-03-5-close 무대 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)의 끝점(계획 docs/review/plans/F-03-5-close.md §4.5). core를 끄면 무대가 404를 돌려 여기서 던진다.
/** 판매 승인된 공연·승인 전 공연·홈 배너 이미지 작업을 core DB에 넣는다(두 번 불러도 같은 값) → { approvedProductionId, unapprovedProductionId, imageId } */
export const stageCoreSeed = () => json('/stage/core/seed', { method: 'POST' });
/** core-svc GET /v1/home 그대로 → { status, cacheControl, body } */
export const stageHome = () => json('/stage/home');
/**
 * core-svc가 웹 내부 끝점(POST /internal/v1/home-cache)으로 보낸 요청 기록 → { calls: [{ atMs, method, path, tokenOk }] }.
 * reset이면 먼저 기록을 비운다(비운 뒤의 기록을 돌려준다)
 * @param {{ reset?: boolean }} [o]
 */
export async function stageWebCache({ reset = false } = {}) {
  if (reset) await json('/stage/web-cache/reset', { method: 'POST' });
  return json('/stage/web-cache');
}
