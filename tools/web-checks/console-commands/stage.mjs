// F-03-4 실제 서버 무대(T13~T16, 계획 '감독에게' 5 (가)).
// 한 프로세스에 받는 쪽 넷(bundle의 startBundle: payment-svc·purchase-svc·admission-ctrl·queue-svc)을 띄우고,
// identity-svc(실제 프로세스, 관리 계정 commander·operator, 비밀번호·TOTP·패스키)와 ops-svc(실제 프로세스, PostgreSQL)를 띄운다.
// 콘솔은 운영 빌드(apps/console-host/dist)를 preview-server로 내고, /v1/ops는 ops-svc로, /v1/ops/auth/*는 identity-svc로 넘긴다(ops-proxy.mjs).
// - Docker 자리는 환경 값으로 정한다(F-03-5-close §4.5): PEAKET_STAGE_DOCKER_SLOT(기본 docker)의 owner.txt 첫 줄이
//   PEAKET_STAGE_DOCKER_OWNER(잡은 잠금 태그)로 시작해야 띄운다. 컨테이너는 시작할 때와 끝날 때 `docker rm -f -v`로 지운다.
// - core 켜기(PEAKET_CONSOLE_STAGE_CORE=1, F-03-5-close §4.5): 같은 PostgreSQL에 core DB·역할 로그인을 만들고 core-svc를 띄운다.
//   ops-svc에는 core 주소(gRPC·HTTP)와 무대 내부 토큰을, 미리보기에는 core 넘김(PEAKET_CORE_PROXY_TARGET)을 준다. core-svc의 웹 홈 캐시
//   무효화(POST /internal/v1/home-cache)는 무대 기록기가 받는다. 켜지 않으면 지금 무대와 같다(console-commands·console-audit).
// - 적용 확인 덧붙임(PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1, F-02-5-close 감독 결정 D-3): stage-apply.mjs를 실어 실제 Kafka·ops Outbox 릴레이·
//   실제 Prometheus·trust-svc 둘을 더하고, bundle·core에 Kafka를, ops-svc에 Prometheus 주소를 주며, 무대 계정 commander2(D-4)를 더한다.
//   제어 경로는 /stage/apply/*, 상태 칸은 /stage/status의 applyCheck다. 켜지 않으면 지금 무대와 같다(그 경로는 404, 칸은 없다).
// - 데모 켜기(PEAKET_CONSOLE_STAGE_DEMO=1, F-03-7-demo §5.1, ADR-0425): stage-demo.mjs를 실어 Kafka·ops가 읽는 토픽·데모 전용 Valkey·ops 파트너 DB 로그인을
//   더하고, ops-svc만 PEAKET_ENV=demo(명시 평문 PEAKET_KAFKA_AUTH=plaintext)로 띄운다. core 켜기와 함께만 쓰고, 적용 확인 덧붙임과 함께면 멈춘다.
//   상태 칸은 /stage/status의 demo({ enabled, ready, opsEnv })이고 꺼져도 늘 있다. 켜지 않으면 지금 무대와 같다.
// - 추출 켜기(PEAKET_CONSOLE_STAGE_EXTRACT=1, F-03-8-stage §4, 감독 결정 G-1): stage-extract.mjs를 실어 ClickHouse(접속기록)·moto(S3·KMS 흉내)를 더하고,
//   합본 purchase-svc에 업무 gRPC 포트를, ops-svc에 추출 설정(데모 값 다음에 얹음)을 준다. core 켜기와 함께만 쓰고, 적용 확인 덧붙임과 함께면 멈춘다.
//   상태 칸은 /stage/status의 extract(꺼져도 늘 있다), 끝점은 /stage/extract/probe·/stage/extract/core/stop·/start다(켜지 않으면 404).
// - 부정 예매 승인 무대(PEAKET_CONSOLE_STAGE_FRAUD=1, F-04-15-stage §3.3, 감독 결정 S-3·S-4·S-7): stage-fraud.mjs를 실어 합본 purchase-svc에
//   업무 gRPC 포트를, ops-svc에 queue·purchase 업무 주소를 주고, 무대 계정 investigator·commander2를 더한다. 적용 확인·데모·추출과 함께면 멈춘다.
//   상태 칸은 /stage/status의 fraud(꺼져도 늘 있다), 끝점은 POST /stage/fraud/seed다(켜지 않으면 404). core는 필요 없다.
// - 연구 내보내기 무대(PEAKET_CONSOLE_STAGE_RESEARCH=1, LCH-330): stage-research.mjs를 실어 ClickHouse(실버)와 좌석맵 판 폴더를 더하고, ops-svc에 연구 원천 값을,
//   미리보기에 포렌식 운영 빌드를 주며, 무대 계정 handler·inspector를 더한다. core 켜기와 함께만 쓴다. 상태 칸은 /stage/status의 research, 끝점은 POST /stage/research/review다.
// - 이 파일은 시험 도구다. 비밀번호·TOTP 시드·패스키 개인키는 임시 폴더와 이 프로세스 메모리에만 두고 로그·저장소에 남기지 않는다.
// - HTTPS 무대(PEAKET_CONSOLE_COMMANDS_HTTPS=1): 미리보기와 이 제어 서버를 같은 localhost PFX로 띄운다.
//   그래야 WebKit이 `__Host-`·Secure 쿠키를 HTTPS에서 저장한다(HTTP 무대에서 WebKit이 로그인하지 못한 한계, F-03-7 T4).
//   기본은 HTTP다. PFX·암호는 PEAKET_PREVIEW_TLS_PFX·PEAKET_PREVIEW_TLS_PFX_PASSPHRASE(없으면 .cache/peaket-tools/peaket-localhost.pfx·peaket-local).
//   이 프로세스의 HTTPS 확인 요청은 검증을 끄지 않고 그 인증서(PEM, PEAKET_PREVIEW_TLS_CA, 없으면 .cache/peaket-tools/peaket-localhost.crt)를 믿는다.
// - 단계별 준비: PostgreSQL·Valkey → 마이그레이션 → 관리 계정 시드 → bundle 넷 → identity → (core) → ops → 미리보기.
//   실행: node console-commands/stage.mjs (tools/web-checks에서). Playwright webServer가 이 명령을 띄운다.
// - T16은 ops-svc의 받는 곳 목록에 닿지 않는 주소를 더해야 하므로 POST /stage/ops/restart로 ops-svc만 다시 띄운다.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createHttpsServer, get as httpsGet } from 'node:https';
import { createHmac, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { envFileText, v1EnvFiles, v1Keys } from '../../local/v1-stage.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '..', '..', '..');
const STAGE_PORT = Number(process.env.PEAKET_CONSOLE_COMMANDS_STAGE_PORT ?? 4281);
const PREVIEW_PORT = Number(process.env.PEAKET_CONSOLE_COMMANDS_PREVIEW_PORT ?? 4280);
const HTTPS_MODE = process.env.PEAKET_CONSOLE_COMMANDS_HTTPS === '1';
const PREVIEW_ORIGIN = `${HTTPS_MODE ? 'https' : 'http'}://localhost:${PREVIEW_PORT}`;
const STAGE_ORIGIN = HTTPS_MODE ? `https://localhost:${STAGE_PORT}` : `http://127.0.0.1:${STAGE_PORT}`;
const TLS_PFX = process.env.PEAKET_PREVIEW_TLS_PFX?.trim() || (HTTPS_MODE ? join(REPO, '.cache', 'peaket-tools', 'peaket-localhost.pfx') : undefined);
const TLS_PASSPHRASE = process.env.PEAKET_PREVIEW_TLS_PFX_PASSPHRASE || (HTTPS_MODE ? 'peaket-local' : undefined);
const TLS_CA = process.env.PEAKET_PREVIEW_TLS_CA?.trim() || (HTTPS_MODE ? join(REPO, '.cache', 'peaket-tools', 'peaket-localhost.crt') : undefined);
const LOCK_ROOT = process.env.PEAKET_LOCK_ROOT ?? 'D:/ticketpass-locks';
/** 잡은 Docker 자리(lock.sh가 준 자리 이름)와 그 잠금 태그(owner.txt 첫 줄). 갈래 공용 잠금은 `lock.sh take docker <태그>`다 */
const DOCKER_SLOT = process.env.PEAKET_STAGE_DOCKER_SLOT?.trim() || 'docker';
const DOCKER_OWNER = process.env.PEAKET_STAGE_DOCKER_OWNER?.trim() ?? '';
const CONTAINER_PREFIX = 'gate-f034-';
/** core-svc를 함께 띄우나(F-03-5-close T17). 끄면 /stage/core/*·/stage/home·/stage/web-cache는 404다 */
const CORE_ENABLED = process.env.PEAKET_CONSOLE_STAGE_CORE === '1';
/** 적용 확인 덧붙임을 켜나(F-02-5-close, 기본 꺼짐). 끄면 /stage/apply/*는 404이고 /stage/status에 applyCheck가 없다 */
const APPLY_CHECK_ENABLED = process.env.PEAKET_CONSOLE_COMMANDS_APPLY_CHECK === '1';
/** 데모 모드 ops-svc를 켜나(F-03-7-demo, 기본 꺼짐). 꺼도 /stage/status의 demo 칸은 { enabled: false, ready: false, opsEnv: 'local' }이다 */
const DEMO_ENABLED = process.env.PEAKET_CONSOLE_STAGE_DEMO === '1';
/** 추출 무대를 켜나(F-03-8-stage, 기본 꺼짐). 꺼도 /stage/status의 extract 칸은 EXTRACT_OFF다 */
const EXTRACT_ENABLED = process.env.PEAKET_CONSOLE_STAGE_EXTRACT === '1';
/** 추출을 켜지 않은 무대의 extract 칸(계획 F-03-8-stage §6.1) */
const EXTRACT_OFF = Object.freeze({ enabled: false, ready: false, opsMissing: null, purchaseGrpc: false, clickhouse: null, s3: null, core: 'up' });
/** 부정 예매 승인 무대를 켜나(F-04-15-stage, 기본 꺼짐). 꺼도 /stage/status의 fraud 칸은 FRAUD_OFF다 */
const FRAUD_ENABLED = process.env.PEAKET_CONSOLE_STAGE_FRAUD === '1';
/** 부정 예매 무대를 켜지 않은 무대의 fraud 칸(계획 §3.3) */
const FRAUD_OFF = Object.freeze({ enabled: false, ready: false, purchaseGrpc: false, queueGrpc: false, accounts: [] });
/** 연구 내보내기 무대를 켜나(LCH-330, 기본 꺼짐). 켜지 않으면 /stage/status의 research 칸은 { enabled: false }다 */
const RESEARCH_ENABLED = process.env.PEAKET_CONSOLE_STAGE_RESEARCH === '1';
const ISSUER = 'https://identity.peaket.local';
const ID_PORTS = { app: 0, management: 0, grpc: 0 };
const bundlePorts = {};

const work = mkdtempSync(join(tmpdir(), 'peaket-f034-stage-'));
const logDir = join(work, 'logs');
mkdirSync(logDir, { recursive: true });
const logs = [];
const children = new Map();
let bundle;
let ops;
let opsState;
let identity;
let core;
/** core-svc 포트(app·management·grpc). core를 켜지 않으면 undefined */
let corePorts;
let coreReady = false;
let webCache;
/** core-svc가 웹 내부 끝점으로 보낸 요청 기록(무대 기록기) */
let webCacheCalls = [];
/** POST /stage/core/seed가 넣은 값(두 번째부터 같은 값을 돌려준다) */
let coreSeed;
let preview;
let postgres;
let valkey;
/** 적용 확인 덧붙임(stage-apply.mjs의 createApplyStage). 켜지 않으면 undefined */
let apply;
/** 데모 덧붙임(stage-demo.mjs의 createDemoStage). 켜지 않으면 undefined */
let demo;
/** 추출 덧붙임(stage-extract.mjs의 createExtractStage). 켜지 않으면 undefined */
let extract;
/** 부정 예매 승인 덧붙임(stage-fraud.mjs의 createFraudStage). 켜지 않으면 undefined */
let fraud;
/** 연구 내보내기 덧붙임(stage-research.mjs의 createResearchStage). 켜지 않으면 undefined */
let research;
/** core 역할 로그인 주소(멈췄다 다시 띄울 때 같은 로그인을 쓴다) */
let coreLogins;
/** 마지막으로 띄운 ops-svc에 준 PEAKET_ENV(/stage/status demo.opsEnv) */
let opsEnvName = 'local';
let ready = false;
let closing = false;
let eventId = randomUUID().toLowerCase();
let stageError;
let accounts = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(line) {
  logs.push(`[${new Date().toISOString()}] ${line}`);
  if (logs.length > 2000) logs.shift();
  process.stderr.write(`${line}\n`);
}

function docker(args, opts = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: opts.timeout ?? 120_000 }).trim();
}

function freePort() {
  return new Promise((resolveP, reject) => {
    const s = createNetServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => resolveP(typeof a === 'object' && a ? a.port : 0));
    });
  });
}

function mappedPort(id, port) {
  const mapped = docker(['port', id, `${port}/tcp`]).split('\n')[0];
  return Number(mapped.slice(mapped.lastIndexOf(':') + 1));
}

function rmContainer(id) {
  if (!id) return;
  try {
    docker(['rm', '-f', '-v', id]);
  } catch {
    // 이미 없다
  }
}

async function waitFor(what, cond, timeoutMs = 120_000, intervalMs = 200) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > until) throw new Error(`${what}이(가) ${timeoutMs}ms 안에 오지 않았다`);
    await sleep(intervalMs);
  }
}

const statusOf = (url) => {
  if (!url.startsWith('https:')) return fetch(url).then((r) => r.status, () => 0);
  // 자기 서명 localhost 인증서를 쓰는 무대라 검증을 끄지 않고 그 인증서만 믿는다(CodeQL js/disabling-certificate-validation)
  const ca = tlsCa();
  return new Promise((resolveP) => {
    const req = httpsGet(url, { ca, timeout: 5_000 }, (res) => {
      res.resume();
      resolveP(res.statusCode ?? 0);
    });
    req.on('error', () => resolveP(0));
    req.on('timeout', () => req.destroy());
  });
};
const readyOf = (port) => statusOf(`http://127.0.0.1:${port}/ready`);

/** HTTPS 무대의 인증서. 시작할 때 한 번 읽어 두 서버(미리보기·제어)가 같은 PFX를 쓴다 */
function tlsOptions() {
  return { pfx: readFileSync(TLS_PFX), passphrase: TLS_PASSPHRASE || undefined };
}

/** HTTPS 무대 인증서의 공개 인증서(PEM). 확인 요청이 이것만 믿는다. 없으면 검증을 끄는 대체 길 없이 멈춘다 */
let tlsCaPem;
function tlsCa() {
  if (tlsCaPem) return tlsCaPem;
  if (!TLS_CA || !existsSync(TLS_CA)) {
    throw new Error(`HTTPS 무대의 공개 인증서(PEM)가 없다: ${TLS_CA}(make-local-pfx.ps1이나 console-commands/README.md의 openssl 절차가 PFX 옆에 peaket-localhost.crt를 남긴다. 다른 자리면 PEAKET_PREVIEW_TLS_CA)`);
  }
  tlsCaPem = readFileSync(TLS_CA);
  return tlsCaPem;
}

function assertTls() {
  if (!HTTPS_MODE) return;
  if (!TLS_PFX || !existsSync(TLS_PFX)) {
    throw new Error(`HTTPS 무대의 PFX가 없다: ${TLS_PFX}(tools/web-checks/console-commands/make-local-pfx.ps1로 만든다)`);
  }
  tlsCa();
}

/** 잡은 Docker 자리인지 본다: PEAKET_STAGE_DOCKER_SLOT 자리의 owner.txt 첫 줄이 PEAKET_STAGE_DOCKER_OWNER로 시작해야 한다 */
function assertDockerSlot() {
  if (!/^docker(?:-\d+)?$/.test(DOCKER_SLOT)) throw new Error(`PEAKET_STAGE_DOCKER_SLOT은 lock.sh의 Docker 자리 이름(docker, docker-2 등)이다: ${DOCKER_SLOT}`);
  const file = join(LOCK_ROOT, DOCKER_SLOT, 'owner.txt');
  if (!existsSync(file)) throw new Error(`Docker ${DOCKER_SLOT} 자리를 잡지 않았다. 먼저 bash ${LOCK_ROOT}/lock.sh take docker <태그>로 잡고 PEAKET_STAGE_DOCKER_OWNER=<태그>로 알린다`);
  if (!DOCKER_OWNER) throw new Error(`PEAKET_STAGE_DOCKER_OWNER가 없다. ${DOCKER_SLOT} 자리를 잡은 잠금 태그를 준다`);
  const owner = readFileSync(file, 'utf8').split(/\r?\n/)[0].trim();
  if (!owner.startsWith(DOCKER_OWNER)) throw new Error(`Docker ${DOCKER_SLOT} 자리의 주인이 ${owner}다. ${DOCKER_OWNER} 차례가 아니다`);
}

function removeStaleContainers() {
  const ids = docker(['ps', '-aq', '--filter', `name=${CONTAINER_PREFIX}`]).split(/\r?\n/).filter(Boolean);
  for (const id of ids) rmContainer(id);
}

function writeEnvFile(dir, service, values) {
  writeFileSync(join(dir, `${service}.env`), envFileText(values), 'utf8');
}

function spawnChild(name, cwd, args, env, extra = {}) {
  const outFile = join(logDir, `${name}.log`);
  const stream = [];
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env, OTEL_SERVICE_NAME: name, OTEL_TRACES_EXPORTER: 'none' },
    stdio: ['ignore', 'pipe', 'pipe'],
    ...extra,
  });
  const collect = (d) => {
    const s = String(d);
    stream.push(s);
    if (stream.length > 2000) stream.shift();
    try {
      writeFileSync(outFile, stream.join(''));
    } catch {
      // 로그 파일을 못 써도 시험은 계속한다
    }
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const entry = { name, child, output: () => stream.join(''), outFile, exited: undefined, stopping: false };
  child.once('exit', (code, signal) => {
    entry.exited = { code, signal };
    if (!closing && ready && !entry.stopping) log(`${name} 프로세스가 예기치 않게 끝났다(code=${code}, signal=${signal})`);
  });
  children.set(name, entry);
  return entry;
}

async function stopChild(name, child, timeoutMs = 15_000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill('SIGTERM');
  } catch {
    // 이미 끝났다
  }
  const until = Date.now() + timeoutMs;
  while (child.exitCode === null && child.signalCode === null && Date.now() < until) await sleep(100);
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {
      // 이미 끝났다
    }
  }
}

function runNode(cwd, script, env, label, args = []) {
  try {
    return execFileSync(process.execPath, [script, ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 });
  } catch (e) {
    const out = `${e?.stdout ?? ''}${e?.stderr ?? ''}`.slice(-3000);
    throw new Error(`${label} 실패: ${out}`);
  }
}



function ecJwk(kid) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, kid };
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(value) {
  let bits = 0;
  let acc = 0;
  const out = [];
  for (const ch of value.toUpperCase().replace(/=+$/, '')) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('TOTP 시드가 base32가 아니다');
    acc = (acc << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((acc >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** RFC 4226 HOTP 동적 자르기(identity-svc domain/totp.ts와 같은 규칙) */
function totpAt(seed, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(seed)).update(counter).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

const stageTotpLast = new Map();
/** 그 계정이 아직 쓰지 않은 30초 칸의 코드. 칸 앞머리 1.5초 안에서만 쓴다(서버가 지금 칸만 받는다) */
async function freshStageCode(key) {
  for (;;) {
    const now = Date.now();
    const step = Math.floor(now / 30_000);
    const into = now % 30_000;
    if (step > (stageTotpLast.get(key) ?? -1) && into < 1_500) {
      stageTotpLast.set(key, step);
      return totpAt(accounts[key].totpSeed, step);
    }
    const wait = step > (stageTotpLast.get(key) ?? -1) ? (into < 1_500 ? 100 : 30_000 - into + 150) : 30_000 - into + 150;
    await sleep(Math.max(100, wait));
  }
}

/** 브라우저 확인용 자동 로그인: identity-svc에 실제 로그인하고 Set-Cookie를 그대로 브라우저에 넘긴다(비밀은 대화에 싣지 않는다) */
async function loginAccount(key) {
  const a = accounts[key];
  const base = `http://127.0.0.1:${ID_PORTS.app}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const code = await freshStageCode(key);
    const r1 = await fetch(`${base}/v1/ops/auth/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: a.email, password: a.password }) });
    if (r1.status !== 200) throw new Error(`로그인 1단계 ${r1.status}`);
    const j1 = await r1.json();
    const r2 = await fetch(`${base}/v1/ops/auth/sessions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ loginStep: j1.loginStep, code }) });
    if (r2.status === 200) {
      const cookies = r2.headers.getSetCookie?.() ?? [];
      if (cookies.length === 0) throw new Error('로그인 쿠키가 없다');
      return cookies;
    }
    if (r2.status !== 401 || attempt === 1) throw new Error(`로그인 2단계 ${r2.status}`);
  }
  throw new Error('로그인하지 못했다');
}
function base32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function passkeyMaterial(name) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x, Buffer.from([0x22, 0x58, 0x20]), y]);
  return {
    name,
    credentialId: randomBytes(32).toString('base64url'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKeyCose: cose.toString('base64'),
    aaguid: randomUUID(),
  };
}

function buildAccounts() {
  const defs = [
    { key: 'commander', email: 'gate-f034-commander@peaket.test', displayName: 'F-03-4 commander', role: 'commander' },
    { key: 'operator', email: 'gate-f034-operator@peaket.test', displayName: 'F-03-4 operator', role: 'operator' },
    // F-03-7 T2 역할 막힘 확인용. viewer는 통보·자료 요청 목록을 부르지 않고 보안 사고 요약만 본다.
    { key: 'viewer', email: 'gate-f034-viewer@peaket.test', displayName: 'F-03-4 viewer', role: 'viewer' },
    // F-02-5-close 명령 5 두 번째 승인(감독 결정 D-4). 적용 확인 덧붙임을 켤 때만 더한다
    ...(APPLY_CHECK_ENABLED || FRAUD_ENABLED ? [{ key: 'commander2', email: 'gate-f034-commander2@peaket.test', displayName: 'F-03-4 commander2', role: 'commander' }] : []),
    // F-04-15-stage 요청자(cs_lead). 부정 예매 승인 무대를 켤 때만 더한다(감독 결정 S-7)
    ...(FRAUD_ENABLED ? [{ key: 'investigator', email: 'gate-f034-investigator@peaket.test', displayName: 'F-04-15 investigator', role: 'cs_lead' }] : []),
    // LCH-330 연구 내보내기: 가명정보 취급자와 부정 거래 조사관. 지정은 stage-research.mjs가 붙인다
    ...(RESEARCH_ENABLED
      ? [
          { key: 'handler', email: 'gate-f034-handler@peaket.test', displayName: 'LCH-330 handler', role: 'commander' },
          { key: 'inspector', email: 'gate-f034-inspector@peaket.test', displayName: 'LCH-330 inspector', role: 'commander' },
        ]
      : []),
  ];
  const out = {};
  for (const d of defs) {
    out[d.key] = {
      ...d,
      id: randomUUID(),
      password: randomBytes(18).toString('base64url'),
      totpSeed: base32(randomBytes(20)),
      passkey: passkeyMaterial(`${d.displayName} 패스키`),
    };
  }
  return out;
}

function bootstrapOf(list) {
  return {
    version: 1,
    seedFile: 'console-commands-stage',
    promoters: [],
    accounts: list.map((a) => ({
      key: a.key,
      id: a.id,
      email: a.email,
      displayName: a.displayName,
      role: a.role,
      password: a.password,
      totpSeed: a.totpSeed,
      passkeys: [{ name: a.passkey.name, credentialId: a.passkey.credentialId, publicKeyCose: a.passkey.publicKeyCose, aaguid: a.passkey.aaguid }],
    })),
  };
}

const keys = v1Keys();
let identityKeys;
const pepperKey = randomBytes(32).toString('base64');
const totpKey = randomBytes(32).toString('base64');
const internalGrpcToken = randomBytes(24).toString('base64url');
/** core를 켰을 때 core-svc·ops-svc·웹 기록기가 함께 쓰는 내부 토큰(PEAKET_INTERNAL_TOKEN, x-peaket-internal-token) */
const internalToken = randomBytes(24).toString('base64url');
/** core 역할 로그인 암호(이 무대 컨테이너 안에서만 쓴다) */
const coreLoginPassword = randomBytes(18).toString('base64url');
/** core 역할 로그인(그룹 역할에 넣는다, services/core-svc/test-int/roles.ts·tools/local/demo-objects.mjs demoCoreRolesSql과 같은 꼴) */
const CORE_LOGINS = Object.freeze({
  app: ['core_app_login', 'core_app'],
  partner: ['core_partner_login', 'core_partner'],
  ops: ['core_ops_login', 'core_ops'],
  search: ['core_search_login', 'core_search'],
  notify: ['core_notify_login', 'core_notify'],
});

function identityEnv(databaseUrl, ports) {
  return {
    PEAKET_ENV: 'local',
    PEAKET_DATABASE_URL: databaseUrl,
    PEAKET_FAN_TOKEN_KEY: JSON.stringify(identityKeys.fan),
    PEAKET_ADMIN_TOKEN_KEY: JSON.stringify(identityKeys.admin),
    PEAKET_STAFF_TOKEN_KEY: JSON.stringify(identityKeys.staff),
    PEAKET_TOKEN_ISSUER: ISSUER,
    PEAKET_ADMIN_PEPPER_KEY: pepperKey,
    PEAKET_ADMIN_TOTP_KEY: totpKey,
    PEAKET_OPS_CONSOLE_ORIGIN: PREVIEW_ORIGIN,
    PEAKET_PARTNER_CONSOLE_ORIGIN: 'https://partner.peaket.example',
    // 로그인 실패 셈·패스키 챌린지는 이 프로세스 메모리로 둔다(PEAKET_ENV=local). 받는 쪽 넷이 쓰는 Valkey의 100ms 마감과
    // 같은 Redis를 나눠 쓰면 로그인이 503 admin-login-unavailable로 흔들린다(무대 확인 2026-11-24)
    PEAKET_GRPC_HOST: '127.0.0.1',
    PEAKET_GRPC_PORT: String(ports.grpc),
    PORT: String(ports.app),
    PEAKET_MANAGEMENT_PORT: String(ports.management),
    PEAKET_LOG_LEVEL: 'warn',
    PEAKET_LOG_PSEUDONYM_KEY: randomBytes(32).toString('base64'),
    PEAKET_ADMIN_MAIL_DIR: join(work, 'mail'),
    PEAKET_INTERNAL_GRPC_TOKEN: internalGrpcToken,
  };
}

function opsEnvOf(opts = {}) {
  const admission = opts.admissionAddrs ?? [`127.0.0.1:${bundlePorts.admissionControl}`];
  return {
    PEAKET_ENV: 'local',
    PEAKET_DATABASE_URL: opts.databaseUrl,
    PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${ID_PORTS.grpc}`,
    PEAKET_IDENTITY_JWKS_URL: `http://127.0.0.1:${ID_PORTS.app}/internal/jwks/admin.json`,
    PEAKET_IDENTITY_ISSUER: ISSUER,
    PEAKET_PURCHASE_CONTROL_GRPC_ADDRS: `127.0.0.1:${bundlePorts.purchaseControl}`,
    PEAKET_QUEUE_CONTROL_GRPC_ADDRS: `127.0.0.1:${bundlePorts.queueControl}`,
    PEAKET_ADMISSION_CONTROL_GRPC_ADDRS: admission.join(','),
    PEAKET_PAYMENT_CONTROL_GRPC_ADDRS: `127.0.0.1:${bundlePorts.paymentControl}`,
    PEAKET_PAYMENT_GRPC_ADDR: `127.0.0.1:${bundlePorts.paymentGrpc}`,
    // 재인증 jti 1회용은 이 프로세스 메모리로 둔다(PEAKET_ENV=local). 받는 쪽 넷이 쓰는 Valkey의 100ms 마감과
    // 같은 Redis를 나눠 쓰면 재인증 확인이 503 reauth-unavailable로 흔들린다(무대 확인 2026-11-24)
    PORT: String(opts.port),
    PEAKET_MANAGEMENT_PORT: String(opts.managementPort),
    PEAKET_LOG_LEVEL: 'info',
    PEAKET_LOG_PSEUDONYM_KEY: randomBytes(32).toString('base64'),
    PEAKET_INTERNAL_GRPC_TOKEN: internalGrpcToken,
    // core 켜기: 홈 구성 게시(gRPC PublishHomeLayout)·배너 올리기와 core 내부 HTTP. core-svc와 같은 내부 토큰을 싣는다(다시 띄울 때도 같다)
    ...(corePorts
      ? { PEAKET_CORE_GRPC_URL: `127.0.0.1:${corePorts.grpc}`, PEAKET_CORE_HTTP_URL: `http://127.0.0.1:${corePorts.app}`, PEAKET_INTERNAL_TOKEN: internalToken }
      : {}),
    // 적용 확인 덧붙임: 적용 확인 질의 주소(PEAKET_PROMETHEUS_URL, 무대 Prometheus). 다시 띄울 때도 같다
    ...(apply ? apply.opsEnv() : {}),
    // 데모 켜기: PEAKET_ENV=demo와 데모가 요구하는 값(Kafka·명시 평문·Redis·파트너 DB). 맨 뒤에 얹어 다시 띄울 때도 같다
    ...(demo ? demo.opsEnv() : {}),
    // 추출 켜기: purchase gRPC·접속기록·제출 파일 저장소와 AWS 흉내 자격. 데모 다음에 얹어 데모의 흉내 값을 덮고, 다시 띄울 때도 같다
    ...(extract ? extract.opsEnv() : {}),
    // 부정 예매 승인: queue·purchase 업무 gRPC 주소. 다시 띄울 때도 같다(감독 결정 S-4)
    ...(fraud ? fraud.opsEnv() : {}),
    // 연구 내보내기: 실버 읽기 자격·좌석맵 판·승인한 결과서 판. 승인 여부를 바꾸고 다시 띄우면 그 값이 된다
    ...(research ? research.opsEnv() : {}),
  };
}

function previewEnv(opsPort, identityPort) {
  return {
    PEAKET_ENV: 'local',
    PEAKET_OPS_API_ORIGIN: PREVIEW_ORIGIN,
    PEAKET_OPS_PROXY_TARGET: `http://127.0.0.1:${opsPort}`,
    PEAKET_IDENTITY_PROXY_TARGET: `http://127.0.0.1:${identityPort}`,
    // core 켜기: gw-ops가 core-svc로 보내는 관제 경로(판매 승인 목록 등)를 core-svc로 넘긴다(ops-proxy.mjs isCoreOpsPath)
    ...(corePorts ? { PEAKET_CORE_PROXY_TARGET: `http://127.0.0.1:${corePorts.app}` } : {}),
    PEAKET_IDENTITY_ISSUER: ISSUER,
    ...(research ? research.previewEnv() : {}),
    ...(HTTPS_MODE ? { PEAKET_PREVIEW_TLS_PFX: TLS_PFX, PEAKET_PREVIEW_TLS_PFX_PASSPHRASE: TLS_PASSPHRASE } : {}),
  };
}

function assertBuild() {
  const need = [
    join(REPO, 'services', 'identity-svc', 'dist', 'main.js'),
    join(REPO, 'services', 'ops-svc', 'dist', 'main.js'),
    join(REPO, 'services', 'bundle', 'dist', 'bundle.js'),
    join(REPO, 'apps', 'console-host', 'dist', 'index.html'),
    ...(CORE_ENABLED ? [join(REPO, 'services', 'core-svc', 'dist', 'main.js')] : []),
    ...(apply ? apply.requiredBuild() : []),
    ...(demo ? demo.requiredBuild() : []),
    ...(extract ? extract.requiredBuild() : []),
    ...(fraud ? fraud.requiredBuild() : []),
    ...(research ? research.requiredBuild() : []),
  ];
  for (const f of need) if (!existsSync(f)) throw new Error(`빌드 산출물이 없다: ${f}(먼저 pnpm build, 그리고 PEAKET_OPS_API_ORIGIN=${PREVIEW_ORIGIN} pnpm --filter @peaket/console-host build)`);
  const assets = join(REPO, 'apps', 'console-host', 'dist', 'assets');
  const js = readdirSync(assets).filter((f) => f.endsWith('.js'));
  if (!js.some((f) => /^main\..+\.js$/.test(f))) throw new Error('apps/console-host/dist/assets/main.*.js가 없다(운영 빌드를 만든다)');
  const hasOrigin = js.some((f) => readFileSync(join(assets, f), 'utf8').includes(PREVIEW_ORIGIN));
  if (!hasOrigin) throw new Error(`콘솔 빌드의 관제 API 주소가 ${PREVIEW_ORIGIN}이 아니다(PEAKET_OPS_API_ORIGIN=${PREVIEW_ORIGIN}으로 다시 빌드한다)`);
}

async function startPostgres() {
  const name = `${CONTAINER_PREFIX}pg-${process.pid}`;
  const id = docker(['run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_PASSWORD=gate-f034', '-e', 'POSTGRES_DB=peaket', '-p', '127.0.0.1::5432', 'postgres:18-alpine']);
  const port = mappedPort(id, 5432);
  const urlOf = (db) => `postgres://postgres:gate-f034@127.0.0.1:${port}/${db}`;
  await waitFor('PostgreSQL 준비', () => {
    try {
      docker(['exec', id, 'pg_isready', '-U', 'postgres', '-d', 'peaket']);
      return true;
    } catch {
      return false;
    }
  }, 90_000, 300);
  return { id, port, urlOf, url: urlOf('peaket') };
}

async function startValkey() {
  const name = `${CONTAINER_PREFIX}redis-${process.pid}`;
  const id = docker(['run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::6379', 'valkey/valkey:8.1-alpine']);
  const port = mappedPort(id, 6379);
  await waitFor('Valkey 준비', () => {
    try {
      return docker(['exec', id, 'valkey-cli', 'ping']) === 'PONG';
    } catch {
      return false;
    }
  }, 60_000, 200);
  return { id, port, url: `redis://127.0.0.1:${port}` };
}

function createDatabases(names) {
  for (const name of names) {
    // 공식 postgres 이미지는 init 중 임시 서버를 내렸다가 다시 띄운다. pg_isready가 먼저 통과해도
    // 첫 CREATE DATABASE가 'the database system is shutting down'으로 질 수 있어 잠깐 기다리며 다시 보낸다.
    for (let attempt = 0; ; attempt += 1) {
      try {
        docker(['exec', postgres.id, 'psql', '-U', 'postgres', '-d', 'peaket', '-c', `create database ${name}`]);
        break;
      } catch (e) {
        const text = String(e?.stderr ?? e);
        if (text.includes('already exists')) break;
        if (attempt < 30 && (text.includes('shutting down') || text.includes('starting up') || text.includes('not yet accepting') || text.includes('No such file') || text.includes('connection to server'))) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
          continue;
        }
        throw e;
      }
    }
  }
}

function migrateAll(urls) {
  const jobs = [
    ['identity-svc', 'identity', urls.identity],
    ['ops-svc', 'ops', urls.ops],
    ['purchase-svc', 'purchase', urls.purchase],
    ['payment-svc', 'payment', urls.payment],
  ];
  if (urls.core) jobs.push(['core-svc', 'core', urls.core]);
  for (const [svc, label, url] of jobs) {
    log(`${label} 마이그레이션`);
    runNode(join(REPO, 'services', svc), 'scripts/migrate.mjs', { PEAKET_ENV: 'local', PEAKET_DATABASE_URL: url, PEAKET_MIGRATION_DATABASE_URL: url }, `${label} 마이그레이션`);
  }
}

/** core 마이그레이션 뒤 역할 로그인을 만든다(core-svc는 슈퍼유저·표 소유자 연결로는 시작하지 않는다, ADR-0241 결정 7). 그 주소들을 돌려준다 */
function createCoreLogins() {
  const statements = Object.values(CORE_LOGINS)
    .map(([user, role]) => `CREATE USER ${user} PASSWORD '${coreLoginPassword}' NOBYPASSRLS NOSUPERUSER; GRANT ${role} TO ${user};`)
    .join('\n');
  docker(['exec', postgres.id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'core', '-c', statements]);
  const urlOf = (user) => `postgres://${user}:${coreLoginPassword}@127.0.0.1:${postgres.port}/core`;
  return Object.fromEntries(Object.entries(CORE_LOGINS).map(([k, [user]]) => [k, urlOf(user)]));
}

function seedAccounts(identityUrl) {
  const file = join(work, 'bootstrap.json');
  writeFileSync(file, JSON.stringify(bootstrapOf(Object.values(accounts))), { mode: 0o600 });
  runNode(
    join(REPO, 'services', 'identity-svc'),
    'scripts/seed-demo.mjs',
    {
      PEAKET_ENV: 'local',
      PEAKET_DATABASE_URL: identityUrl,
      PEAKET_DEMO_BOOTSTRAP_FILE: file,
      PEAKET_ADMIN_PEPPER_KEY: pepperKey,
      PEAKET_ADMIN_TOTP_KEY: totpKey,
    },
    '관리 계정 시드',
    ['--apply'],
  );
  log(`관리 계정 ${Object.keys(accounts).length}개를 넣었다(commander·operator, 패스키 포함)`);
}

async function startBundleReceivers(urls, envDir) {
  const { startBundle } = await import(pathToFileURL(join(REPO, 'services', 'bundle', 'dist', 'bundle.js')).href);
  bundlePorts.bundleManagement = await freePort();
  bundlePorts['queue-svc'] = { app: await freePort(), management: await freePort(), grpc: await freePort() };
  // 추출 켜기: 합본 purchase-svc에도 업무 gRPC 포트(AuthorityDataService)를 준다. payment·queue와 다른 빈 포트다.
  // 부정 예매 승인 무대도 같은 업무 gRPC 포트(BookingRestrictionService)를 연다(추출과 함께 쓰지 않는다)
  bundlePorts['purchase-svc'] = { app: await freePort(), management: await freePort(), ...(extract ? { grpc: await extract.purchaseGrpc() } : fraud ? { grpc: await fraud.purchaseGrpc() } : {}) };
  bundlePorts['admission-ctrl'] = { app: await freePort(), management: await freePort() };
  bundlePorts['payment-svc'] = { app: await freePort(), management: await freePort(), grpc: await freePort() };
  bundlePorts.paymentGrpc = bundlePorts['payment-svc'].grpc;
  bundlePorts.purchaseControl = await freePort();
  bundlePorts.queueControl = await freePort();
  bundlePorts.admissionControl = await freePort();
  bundlePorts.paymentControl = await freePort();

  const pgSimUrl = `http://127.0.0.1:${await freePort()}`;
  const files = v1EnvFiles({
    keys,
    queueRedisUrl: valkey.url,
    seatRedisUrl: valkey.url,
    purchaseDatabaseUrl: urls.purchase,
    paymentDatabaseUrl: urls.payment,
    seatmapDir: join(work, 'seatmaps'),
    batchResultDir: join(work, 'batch-results'),
    pgSimUrl,
    ports: bundlePorts,
    logLevel: 'info',
    // 적용 확인 덧붙임: 넷 모두 PEAKET_KAFKA_BROKERS를 받아 설정 토픽(control.settings)을 읽는다
    ...(apply ? { kafkaBrokers: apply.kafkaBrokers() } : {}),
  });
  // 받는 쪽 제어 포트(F-02-1·F-02-2). 결제사 흉내 서버 주소는 시작 검사만 지나면 되고 이 시험은 결제 승인을 부르지 않는다
  files['purchase-svc'] = {
    ...files['purchase-svc'],
    PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
    PEAKET_PURCHASE_CONTROL_GRPC_PORT: String(bundlePorts.purchaseControl),
    // 추출 켜기: 업무 gRPC(127.0.0.1만). v1-stage 값은 고치지 않고 무대가 받은 결과에 얹는다
    ...(extract ? extract.purchaseEnv() : {}),
    // 부정 예매 승인: 같은 업무 gRPC 포트(Queue·Purchase BookingRestrictionService)
    ...(fraud ? fraud.purchaseEnv() : {}),
  };
  files['queue-svc'] = { ...files['queue-svc'], PEAKET_CONTROL_GRPC_HOST: '127.0.0.1', PEAKET_QUEUE_CONTROL_GRPC_PORT: String(bundlePorts.queueControl) };
  files['admission-ctrl'] = { ...files['admission-ctrl'], PEAKET_CONTROL_GRPC_HOST: '127.0.0.1', PEAKET_ADMISSION_CONTROL_GRPC_PORT: String(bundlePorts.admissionControl) };
  files['payment-svc'] = {
    ...files['payment-svc'],
    PEAKET_CONTROL_GRPC_HOST: '127.0.0.1',
    PEAKET_PAYMENT_CONTROL_GRPC_PORT: String(bundlePorts.paymentControl),
    // 명령 6 대체 결제사 전환의 ResolvePgSwitch가 승인 상한을 답해야 한다(없으면 0이라 전환이 503)
    PEAKET_PG_APPROVAL_TPS: JSON.stringify({ TOSS: 37.9, PORTONE: 12.5 }),
  };
  mkdirSync(envDir, { recursive: true });
  for (const [service, values] of Object.entries(files)) writeEnvFile(envDir, service, values);

  const common = {
    ...process.env,
    PEAKET_ENV: 'local',
    PEAKET_POD: 'gate-f034-bundle',
    HOSTNAME: 'gate-f034-bundle',
    OTEL_TRACES_EXPORTER: 'none',
    PEAKET_INTERNAL_GRPC_TOKEN: internalGrpcToken,
  };
  let fatal;
  const sink = new Writable({
    write(chunk, _enc, cb) {
      const s = String(chunk);
      if (/error|fatal|실패/i.test(s)) log(`bundle: ${s.slice(0, 500)}`);
      cb();
    },
  });
  bundle = await startBundle({
    config: { env: 'local', services: ['payment-svc', 'purchase-svc', 'admission-ctrl', 'queue-svc'], envDir, managementPort: bundlePorts.bundleManagement },
    common,
    logDestination: sink,
    onFatal: (service, err) => {
      fatal = `${service}: ${err instanceof Error ? err.message : String(err)}`;
      log(`bundle 서비스 치명 실패 ${fatal}`);
    },
  });
  if (fatal) throw new Error(`bundle 시작 실패: ${fatal}`);
  for (const [service, p] of Object.entries(bundlePorts)) {
    if (!p || typeof p !== 'object') continue;
    await waitFor(`${service} 준비`, async () => (await readyOf(p.management)) === 200, 180_000, 300);
    log(`${service} 준비`);
  }
  await extract?.checkPurchaseGrpc();
  await fraud?.checkGrpc();
}

async function startIdentity(urls) {
  ID_PORTS.app = await freePort();
  ID_PORTS.management = await freePort();
  ID_PORTS.grpc = await freePort();
  identity = spawnChild('identity-svc', join(REPO, 'services', 'identity-svc'), ['--import', '@peaket/platform/telemetry/register', 'dist/main.js'], identityEnv(urls.identity, ID_PORTS));
  await waitFor('identity-svc 준비', async () => (await readyOf(ID_PORTS.management)) === 200, 180_000, 300);
  log(`identity-svc 준비(app ${ID_PORTS.app}, gRPC ${ID_PORTS.grpc})`);
}

/**
 * 웹 홈 캐시 무효화 끝점(apps/web POST /internal/v1/home-cache) 자리의 기록기. 실제 처리기(createHomeCacheHandler)처럼
 * POST가 아니면 405, 토큰이 다르면 401, 맞으면 204로 답하고 모든 요청을 기록한다(토큰 값은 기록하지 않고 맞았는지만 남긴다)
 */
async function startWebCacheRecorder() {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const tokenOk = req.headers['x-peaket-internal-token'] === internalToken;
      webCacheCalls.push({ atMs: Date.now(), method: req.method ?? '', path, tokenOk });
      if (webCacheCalls.length > 500) webCacheCalls.shift();
      res.writeHead(req.method !== 'POST' ? 405 : tokenOk ? 204 : 401, { 'cache-control': 'no-store' });
      res.end();
    });
  });
  await new Promise((resolveP, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveP);
  });
  const address = server.address();
  return { server, port: typeof address === 'object' && address ? address.port : 0 };
}

/** core-svc 환경 값. DB 연결 다섯은 역할 로그인이고, 이미지·좌석맵 작업자는 닿지 않는 주소다(이 무대는 부르지 않는다) */
function coreEnvOf(logins, ports) {
  return {
    PEAKET_ENV: 'local',
    PORT: String(ports.app),
    PEAKET_MANAGEMENT_PORT: String(ports.management),
    PEAKET_GRPC_HOST: '127.0.0.1',
    PEAKET_GRPC_PORT: String(ports.grpc),
    PEAKET_DATABASE_URL: logins.app,
    PEAKET_PARTNER_DATABASE_URL: logins.partner,
    PEAKET_OPS_DATABASE_URL: logins.ops,
    PEAKET_SEARCH_DATABASE_URL: logins.search,
    PEAKET_NOTIFY_DATABASE_URL: logins.notify,
    PEAKET_IDENTITY_GRPC_URL: `127.0.0.1:${ID_PORTS.grpc}`,
    PEAKET_IDENTITY_JWKS_URL: `http://127.0.0.1:${ID_PORTS.app}/internal/jwks/admin.json`,
    PEAKET_IDENTITY_ISSUER: ISSUER,
    PEAKET_IMAGE_GRPC_URL: '127.0.0.1:1',
    PEAKET_SEATMAP_GRPC_URL: '127.0.0.1:1',
    PEAKET_IMAGE_BASE_URL: 'https://img.peaket.example',
    PEAKET_IMAGE_STORE_DIR: join(work, 'core-images'),
    PEAKET_PUBLIC_FILE_DIR: join(work, 'core-public-files'),
    // 홈 캐시 무효화는 무대 기록기로 간다(웹 처리기 자리). 토큰은 ops-svc·기록기와 같다
    PEAKET_WEB_INTERNAL_URL: `http://127.0.0.1:${webCache.port}`,
    PEAKET_INTERNAL_TOKEN: internalToken,
    PEAKET_INTERNAL_GRPC_TOKEN: internalGrpcToken,
    // 이 무대가 보지 않는 배경 발송기는 끈다
    PEAKET_WEBHOOK_WORKER: 'off',
    PEAKET_NOTIFY_WORKER: 'off',
    PEAKET_INQUIRY_AUTO_CLOSE: 'off',
    PEAKET_LOG_LEVEL: 'warn',
    PEAKET_LOG_PSEUDONYM_KEY: randomBytes(32).toString('base64'),
    // 적용 확인 덧붙임: Kafka(설정 토픽 소비, 명령 9 후기 끄기의 받는 쪽)와 파드 이름
    ...(apply ? apply.coreEnv() : {}),
  };
}

/** core DB·역할 로그인·core-svc를 띄운다(core 켜기). 준비되면 coreReady가 참이다 */
async function startCore() {
  coreLogins = createCoreLogins();
  webCache = await startWebCacheRecorder();
  corePorts = { app: await freePort(), management: await freePort(), grpc: await freePort() };
  mkdirSync(join(work, 'core-images'), { recursive: true });
  mkdirSync(join(work, 'core-public-files'), { recursive: true });
  await spawnCore();
}

/** core-svc 프로세스만 띄운다(로그인·웹 캐시 기록기·포트는 startCore가 한 번 만든 것). 추출 무대의 core 살림도 이 함수로 같은 포트에 띄운다 */
async function spawnCore() {
  const started = spawnChild('core-svc', join(REPO, 'services', 'core-svc'), ['--import', '@peaket/platform/telemetry/register', 'dist/main.js'], coreEnvOf(coreLogins, corePorts));
  core = started;
  await waitFor(
    'core-svc 준비',
    async () => {
      if (started.exited) throw new Error(`core-svc가 시작하다 끝났다(code=${started.exited.code}): ${started.output().slice(-1500)}`);
      return (await readyOf(corePorts.management)) === 200;
    },
    180_000,
    300,
  );
  coreReady = true;
  log(`core-svc 준비(app ${corePorts.app}, gRPC ${corePorts.grpc}, 웹 캐시 기록기 ${webCache.port})`);
}

/** 추출 무대의 core 멈춤: 프로세스를 끝내고 관리 포트가 더는 답하지 않을 때까지 기다린다 */
async function stopCore() {
  if (!core || core.exited) {
    coreReady = false;
    return;
  }
  core.stopping = true;
  coreReady = false;
  await stopChild('core-svc', core.child);
  await waitFor('core-svc 멈춤', async () => Boolean(core.exited) && (await readyOf(corePorts.management)) === 0, 30_000, 200);
}

/** 추출 무대의 core 살림: 같은 포트·같은 로그인으로 다시 띄운다(살아 있으면 그대로) */
async function restartCore() {
  if (core && !core.exited && coreReady) return;
  await spawnCore();
}

const sqlText = (s) => `'${String(s).replaceAll("'", "''")}'`;

/**
 * 홈 구성 시험 픽스처를 core DB에 넣는다(core 켜기, POST /stage/core/seed). 생성 REST가 없는 행(공연장·이미지 작업 원장)과
 * 판매 승인 흐름을 거치지 않은 공연을 마이그레이션 스키마대로 직접 넣는다(슈퍼유저, 이 무대 컨테이너만).
 * - 판매 승인된 공연: 오픈 전 회차 하나(검색 문서 UPCOMING)와 검색 읽기 모델 행(원천 함수로 계산, 앱 동기화와 같은 판 올리기)
 * - 판매 승인 전 공연(DRAFT)
 * - 홈 배너 이미지 작업: HOME_BANNER·DONE·ACCEPTED(파생본 키는 준비 위치 꼴)
 * 두 번 불러도 같은 값이다(처음 값을 기억하고, 행은 on conflict do nothing).
 */
function seedCore() {
  if (coreSeed) return coreSeed;
  const ids = {
    promoter: randomUUID(),
    place: randomUUID(),
    approved: randomUUID(),
    unapproved: randomUUID(),
    event: randomUUID(),
    image: randomUUID(),
    actor: randomUUID(),
  };
  const sql = `
begin;
insert into promoter (id, legal_name) values (${sqlText(ids.promoter)}, 'F-03-5 무대 기획사') on conflict do nothing;
insert into place (id, name, address, region, created_by) values (${sqlText(ids.place)}, '피켓 아레나', '서울특별시 송파구 올림픽로 1', '서울', ${sqlText(ids.actor)}) on conflict do nothing;
insert into production (id, promoter_id, place_id, title, genre, sale_review, sale_approved_at)
  values (${sqlText(ids.approved)}, ${sqlText(ids.promoter)}, ${sqlText(ids.place)}, 'F-03-5 무대 승인 공연', '콘서트', 'APPROVED', now()) on conflict do nothing;
insert into production (id, promoter_id, place_id, title, genre, sale_review)
  values (${sqlText(ids.unapproved)}, ${sqlText(ids.promoter)}, ${sqlText(ids.place)}, 'F-03-5 무대 승인 전 공연', '뮤지컬', 'DRAFT') on conflict do nothing;
insert into event (id, production_id, promoter_id, open_at, starts_at, ends_at)
  values (${sqlText(ids.event)}, ${sqlText(ids.approved)}, ${sqlText(ids.promoter)}, now() + interval '7 days', now() + interval '30 days', now() + interval '30 days 2 hours') on conflict do nothing;
with v as (update search_version set version = version + 1, updated_at = now() where id = 1 returning version)
insert into search_document (production_id, representative_event_id, title, genre, place_id, place_name, artist_ids, artists, aliases,
  period_start, period_end, next_open_at, next_open_event_id, sale_status, sale_ends_at, min_price, interest, poster_image_id, poster_alt, updated_version)
select s.production_id, s.representative_event_id, s.title, s.genre, s.place_id, s.place_name, s.artist_ids, s.artists, s.aliases,
  s.period_start, s.period_end, s.next_open_at, s.next_open_event_id, s.sale_status, s.sale_ends_at, s.min_price, s.interest, s.poster_image_id, s.poster_alt, v.version
  from search_document_source_at(now(), array[${sqlText(ids.approved)}]::uuid[]) s, v
on conflict (production_id) do nothing;
insert into image_job (id, source_key, kind, status, result_status, width, height, derivative_keys, created_at, updated_at)
  values (${sqlText(ids.image)}, ${sqlText(`quarantine/banner/${ids.image}/original`)}, 'HOME_BANNER', 'DONE', 'ACCEPTED', 1600, 600,
    ${sqlText(JSON.stringify([`staging/banner/${ids.image}/800.webp`, `staging/banner/${ids.image}/1600.webp`]))}::jsonb, now(), now()) on conflict do nothing;
commit;`;
  docker(['exec', postgres.id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'core', '-c', sql]);
  const docs = docker(['exec', postgres.id, 'psql', '-U', 'postgres', '-d', 'core', '-tAc', `select count(*) from search_document where production_id = ${sqlText(ids.approved)}`]).trim();
  if (docs !== '1') throw new Error(`승인 공연의 검색 문서가 생기지 않았다(${docs}). 원천 함수·search_version을 본다`);
  coreSeed = { approvedProductionId: ids.approved, unapprovedProductionId: ids.unapproved, imageId: ids.image };
  log(`core 픽스처를 넣었다(승인 공연 ${ids.approved}, 승인 전 공연 ${ids.unapproved}, 배너 이미지 ${ids.image})`);
  return coreSeed;
}

/** core-svc GET /v1/home 그대로(상태·Cache-Control·본문) */
async function coreHome() {
  const r = await fetch(`http://127.0.0.1:${corePorts.app}/v1/home`, { headers: { accept: 'application/json' } });
  const text = await r.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: r.status, cacheControl: r.headers.get('cache-control'), body };
}

async function startOps(urls, opts = {}) {
  const port = opts.port ?? (await freePort());
  const managementPort = opts.managementPort ?? (await freePort());
  const env = opsEnvOf({ databaseUrl: urls.ops, port, managementPort, ...opts });
  ops = spawnChild('ops-svc', join(REPO, 'services', 'ops-svc'), ['--import', '@peaket/platform/telemetry/register', 'dist/main.js'], env);
  opsEnvName = env.PEAKET_ENV;
  const started = ops;
  await waitFor(
    'ops-svc 준비',
    async () => {
      // 시작 실패(데모 값 빠짐 등)는 준비 한도까지 기다리지 않고 그 글로 멈춘다
      if (started.exited) throw new Error(`ops-svc가 시작하다 끝났다(code=${started.exited.code}): ${started.output().slice(-1500)}`);
      return (await readyOf(managementPort)) === 200;
    },
    180_000,
    300,
  );
  opsState = { port, managementPort };
  // 추출 켜기: 시작 로그의 추출 경고 줄(missing 칸)을 지금 읽어 둔다(뒤 로그가 많아지면 출력 앞이 밀려난다)
  extract?.noteOpsStarted(started.output());
  log(`ops-svc 준비(app ${port}, PEAKET_ENV=${opsEnvName})`);
  return opsState;
}

async function restartOps(urls, opts = {}) {
  const oldPort = opsState?.port;
  const oldManagement = opsState?.managementPort;
  if (ops) {
    await stopChild('ops-svc', ops.child);
    children.delete('ops-svc');
  }
  // 같은 포트로 다시 띄운다(미리보기 프록시 주소가 바뀌지 않게)
  const p = await startOps(urls, { ...opts, ...(oldPort ? { port: oldPort } : {}), ...(oldManagement ? { managementPort: oldManagement } : {}) });
  return p;
}

async function startPreview(opsPort) {
  preview = spawnChild('preview', join(REPO, 'apps', 'console-host'), ['scripts/preview-server.mjs', String(PREVIEW_PORT)], previewEnv(opsPort, ID_PORTS.app));
  await waitFor('콘솔 미리보기 서버', async () => (await statusOf(`${PREVIEW_ORIGIN}/login`)) === 200, 60_000, 200);
  log(`콘솔 미리보기 서버 준비(${PREVIEW_ORIGIN})`);
}

function storesOf(eid, commandId) {
  if (!/^[0-9a-f-]{36}$/i.test(eid)) throw new Error('event가 UUID가 아니다');
  const purchase = docker(['exec', postgres.id, 'psql', '-U', 'postgres', '-d', 'purchase', '-tAc', `select paused, paused_revision::text, paused_command_id::text from sale_control where scope = 'EVENT' and event_id = '${eid}'`]).trim();
  const payment = docker(['exec', postgres.id, 'psql', '-U', 'postgres', '-d', 'payment', '-tAc', `select active, to_pg, version::text from pg_switch where scope = '${eid}'`]).trim();
  const hash = (key) => {
    try {
      const raw = docker(['exec', valkey.id, 'valkey-cli', '--raw', 'HGETALL', key]).split(/\r?\n/);
      const out = {};
      for (let i = 0; i + 1 < raw.length; i += 2) out[raw[i]] = raw[i + 1];
      return out;
    } catch {
      return {};
    }
  };
  return {
    eventId: eid,
    commandId,
    purchase,
    payment,
    seat: hash(`s:{event:${eid}}:ctl`),
    queueNotice: hash(`q:{event:${eid}}:notice`),
    admission: hash(`q:{event:${eid}}:ctl`),
  };
}

/** identity DB에 남은 패스키 서명 횟수. 가상 인증기를 그 값에서 시작해야 서명 횟수 퇴행으로 거절되지 않는다 */
function signCountOf(accountId) {
  try {
    const out = docker(['exec', postgres.id, 'psql', '-U', 'postgres', '-d', 'identity', '-tAc', `select sign_count from admin_passkey where admin_account_id = '${accountId}' order by created_at limit 1`]).trim();
    return Number(out) || 0;
  } catch {
    return 0;
  }
}

function accountView() {
  return Object.fromEntries(
    Object.entries(accounts).map(([key, a]) => [
      key,
      {
        key,
        id: a.id,
        email: a.email,
        password: a.password,
        totpSeed: a.totpSeed,
        role: a.role,
        passkey: {
          credentialId: a.passkey.credentialId,
          privateKey: a.passkey.privateKey,
          userHandle: Buffer.from(a.id.replaceAll('-', ''), 'hex').toString('base64'),
          rpId: 'localhost',
          name: a.passkey.name,
          signCount: signCountOf(a.id),
        },
      },
    ]),
  );
}

function statusView() {
  return {
    ready,
    eventId,
    previewUrl: PREVIEW_ORIGIN,
    stageUrl: STAGE_ORIGIN,
    https: HTTPS_MODE,
    accounts: accountView(),
    ports: { identity: ID_PORTS, ops: opsState, bundle: bundlePorts, ...(corePorts ? { core: corePorts } : {}) },
    // core 켜기(F-03-5-close §4.5). 시험은 enabled·ready가 모두 참인지 보고 시작한다
    core: { enabled: CORE_ENABLED, ready: CORE_ENABLED && coreReady && !core?.exited },
    // 적용 확인 덧붙임(F-02-5-close). 켜지 않으면 이 칸이 없다
    ...(apply ? { applyCheck: apply.statusView() } : {}),
    // 데모 켜기(F-03-7-demo §5.1). 꺼져도 늘 있다. ready는 Kafka·토픽과 데모 값으로 띄운 ops-svc /ready가 모두 끝났을 때 참이다
    demo: {
      enabled: DEMO_ENABLED,
      ready: Boolean(demo?.kafkaReady() && opsState && ops && !ops.exited && opsEnvName === 'demo'),
      opsEnv: opsEnvName,
    },
    // 추출 켜기(F-03-8-stage §6.1). 꺼져도 늘 있다. ready는 두 컨테이너·표/사용자·버킷/키·purchase gRPC·ops /ready가 끝나고 opsMissing이 빈 목록일 때 참이다
    extract: extract ? extract.statusView({ opsUp: Boolean(opsState && ops && !ops.exited) }) : EXTRACT_OFF,
    // 부정 예매 승인 무대(F-04-15-stage §3.3). 꺼져도 늘 있다. ready는 ops /ready와 queue·purchase 업무 gRPC 두 곳이 열렸을 때 참이다
    fraud: fraud ? fraud.statusView({ opsUp: Boolean(opsState && ops && !ops.exited) }) : FRAUD_OFF,
    // 연구 내보내기 무대(LCH-330). 꺼져도 늘 있다
    research: research ? research.statusView({ opsUp: Boolean(opsState && ops && !ops.exited) }) : { enabled: false, ready: false },
    // 접속기록 점검 픽스처는 생성 API가 없어 시험 도구가 psql로 넣는다(잡은 Docker 자리의 이 무대 컨테이너만).
    postgres: postgres ? { containerId: postgres.id, port: postgres.port } : null,
    logs: logs.slice(-50),
  };
}

async function shutdown() {
  if (closing) return;
  closing = true;
  ready = false;
  try {
    await stopChild('preview', preview?.child);
  } catch {}
  try {
    if (ops) await stopChild('ops-svc', ops.child);
  } catch {}
  try {
    if (core) await stopChild('core-svc', core.child);
  } catch {}
  try {
    // 적용 확인 덧붙임: ops 릴레이·trust-svc 둘을 멈추고 Kafka·Prometheus 컨테이너를 지운다(docker rm -f -v)
    await apply?.close();
  } catch {}
  try {
    // 데모 켜기: Kafka·데모 Valkey 컨테이너를 지운다(docker rm -f -v)
    demo?.removeContainersSync();
  } catch {}
  try {
    // 추출 켜기: ClickHouse·moto 컨테이너를 지운다(docker rm -f -v)
    extract?.removeContainersSync();
  } catch {}
  try {
    // 연구 내보내기: ClickHouse 컨테이너를 지운다(docker rm -f -v)
    research?.removeContainersSync();
  } catch {}
  try {
    webCache?.server.close();
  } catch {}
  try {
    if (identity) await stopChild('identity-svc', identity.child);
  } catch {}
  try {
    await bundle?.close();
  } catch (e) {
    log(`bundle 닫기 실패: ${e instanceof Error ? e.message : String(e)}`);
  }
  rmContainer(postgres?.id);
  rmContainer(valkey?.id);
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  return body ? JSON.parse(body) : {};
}

async function startController(urls) {
  const handler = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${STAGE_PORT}`);
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, ready ? 200 : 503, { ok: ready, ready });
      if (req.method === 'GET' && url.pathname === '/stage/status') return sendJson(res, 200, statusView());
      if (req.method === 'GET' && url.pathname === '/stage/stores') {
        const eid = url.searchParams.get('event') ?? '';
        return sendJson(res, 200, storesOf(eid, url.searchParams.get('commandId') ?? ''));
      }
      if (req.method === 'GET' && url.pathname === '/stage/logs') return sendJson(res, 200, { logs });
      if (req.method === 'POST' && url.pathname === '/stage/ops/restart') {
        const body = await readJson(req);
        const admission = Array.isArray(body.admissionAddrs) && body.admissionAddrs.length > 0 ? body.admissionAddrs.map(String) : undefined;
        if (body.eventId && /^[0-9a-f-]{36}$/i.test(String(body.eventId))) eventId = String(body.eventId).toLowerCase();
        await restartOps(urls, { admissionAddrs: admission });
        return sendJson(res, 200, { ok: true, ports: { app: opsState.port, management: opsState.managementPort } });
      }
      if (req.method === 'GET' && url.pathname === '/stage/login') {
        const key = url.searchParams.get('account') ?? '';
        const next = url.searchParams.get('next') ?? '/commands';
        if (!accounts[key]) return sendJson(res, 400, { error: 'account는 commander·operator다' });
        if (!next.startsWith('/') || next.startsWith('//')) return sendJson(res, 400, { error: 'next는 이 사이트의 경로다' });
        const cookies = await loginAccount(key);
        res.writeHead(302, { location: `${PREVIEW_ORIGIN}${next}`, 'set-cookie': cookies, 'cache-control': 'no-store' });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/stage/event') {
        const body = await readJson(req);
        if (!/^[0-9a-f-]{36}$/i.test(String(body.eventId ?? ''))) return sendJson(res, 400, { error: 'eventId는 UUID다' });
        eventId = String(body.eventId).toLowerCase();
        return sendJson(res, 200, { eventId });
      }
      // 적용 확인 덧붙임 끝점(/stage/apply/*, F-02-5-close). 켜지 않은 무대는 404다
      if (apply && (await apply.handle(req, res, url, { sendJson, readJson }))) return;
      // 추출 무대 끝점(/stage/extract/*, F-03-8-stage §6.1). 켜지 않은 무대는 404다
      if (extract && (await extract.handle(req, res, url, { sendJson, readJson }))) return;
      // 부정 예매 승인 무대 끝점(/stage/fraud/seed, F-04-15-stage §3.3). 켜지 않은 무대는 404다
      if (fraud && (await fraud.handle(req, res, url, { sendJson, readJson }))) return;
      // 연구 내보내기 무대 끝점(/stage/research/review, LCH-330). 켜지 않은 무대는 404다
      if (research && (await research.handle(req, res, url, { sendJson, readJson, restartOps: () => restartOps(urls) }))) return;
      // core 켜기 끝점(F-03-5-close §4.5). core를 켜지 않은 무대는 404다
      if (CORE_ENABLED && coreReady) {
        if (req.method === 'POST' && url.pathname === '/stage/core/seed') return sendJson(res, 200, seedCore());
        if (req.method === 'GET' && url.pathname === '/stage/home') return sendJson(res, 200, await coreHome());
        if (req.method === 'GET' && url.pathname === '/stage/web-cache') return sendJson(res, 200, { calls: webCacheCalls });
        if (req.method === 'POST' && url.pathname === '/stage/web-cache/reset') {
          webCacheCalls = [];
          return sendJson(res, 200, { calls: webCacheCalls });
        }
      }
      return sendJson(res, 404, { error: '없는 경로' });
    } catch (e) {
      log(`stage 요청 실패: ${e instanceof Error ? e.message : String(e)}`);
      // 응답에는 Error가 아닌 값의 원문(String(e))을 싣지 않는다(CodeQL js/stack-trace-exposure). 원문은 위 로그에만 남긴다
      return sendJson(res, 500, { error: e instanceof Error ? e.message : '알 수 없는 오류' });
    }
  };
  const server = HTTPS_MODE ? createHttpsServer(tlsOptions(), handler) : createServer(handler);
  await new Promise((resolveP, reject) => {
    server.once('error', reject);
    server.listen(STAGE_PORT, '127.0.0.1', resolveP);
  });
  return server;
}

async function main() {
  /** 무대 DB 주소(부정 예매 시드 자식 프로세스에 넘긴다). 컨테이너를 띄운 뒤 채운다 */
  let urls;
  if (DEMO_ENABLED) {
    // 플래그 조합은 Docker 자리·컨테이너보다 먼저 본다
    const { assertDemoFlags, createDemoStage } = await import('./stage-demo.mjs');
    assertDemoFlags({ coreEnabled: CORE_ENABLED, applyCheckEnabled: APPLY_CHECK_ENABLED });
    demo = createDemoStage({ repo: REPO, containerPrefix: CONTAINER_PREFIX, docker, log, freePort, waitFor });
  }
  if (EXTRACT_ENABLED) {
    // 플래그 조합은 Docker 자리·컨테이너보다 먼저 본다
    const { assertExtractFlags, createExtractStage } = await import('./stage-extract.mjs');
    assertExtractFlags({ coreEnabled: CORE_ENABLED, applyCheckEnabled: APPLY_CHECK_ENABLED });
    extract = createExtractStage({
      repo: REPO,
      containerPrefix: CONTAINER_PREFIX,
      docker,
      log,
      freePort,
      waitFor,
      tokens: { grpc: internalGrpcToken, http: internalToken },
      addresses: () => ({
        identity: `127.0.0.1:${ID_PORTS.grpc}`,
        purchase: `127.0.0.1:${bundlePorts['purchase-svc'].grpc}`,
        payment: `127.0.0.1:${bundlePorts.paymentGrpc}`,
        core: `127.0.0.1:${corePorts.grpc}`,
      }),
      core: { stop: stopCore, start: restartCore, isUp: () => Boolean(core && !core.exited && coreReady) },
    });
  }
  if (FRAUD_ENABLED) {
    // 플래그 조합은 Docker 자리·컨테이너보다 먼저 본다
    const { assertFraudFlags, createFraudStage } = await import('./stage-fraud.mjs');
    assertFraudFlags({ applyCheckEnabled: APPLY_CHECK_ENABLED, demoEnabled: DEMO_ENABLED, extractEnabled: EXTRACT_ENABLED });
    fraud = createFraudStage({
      repo: REPO,
      log,
      freePort,
      waitFor,
      docker,
      accounts: () => accounts,
      eventId: () => eventId,
      addresses: () => ({ queue: `127.0.0.1:${bundlePorts['queue-svc'].grpc}`, purchase: `127.0.0.1:${bundlePorts['purchase-svc'].grpc}` }),
      dbUrls: () => ({ ops: urls.ops, identity: urls.identity }),
      identityDatabase: () => ({ containerId: postgres?.id }),
    });
  }
  if (RESEARCH_ENABLED) {
    // 플래그 조합은 Docker 자리·컨테이너보다 먼저 본다
    const { assertResearchFlags, createResearchStage } = await import('./stage-research.mjs');
    assertResearchFlags({ coreEnabled: CORE_ENABLED, others: { applyCheck: APPLY_CHECK_ENABLED, demo: DEMO_ENABLED, extract: EXTRACT_ENABLED, fraud: FRAUD_ENABLED } });
    research = createResearchStage({ repo: REPO, work, containerPrefix: CONTAINER_PREFIX, docker, log, waitFor });
  }
  assertDockerSlot();
  assertTls();
  if (APPLY_CHECK_ENABLED) {
    const { createApplyStage } = await import('./stage-apply.mjs');
    apply = createApplyStage({ repo: REPO, work, logDir, containerPrefix: CONTAINER_PREFIX, docker, log, freePort, waitFor, statusOf, stopChild });
  }
  assertBuild();
  removeStaleContainers();
  accounts = buildAccounts();
  identityKeys = { fan: ecJwk('gate-f034-fan'), admin: ecJwk('gate-f034-admin'), staff: ecJwk('gate-f034-staff') };

  log(apply ? 'PostgreSQL·Valkey·Kafka 컨테이너를 띄운다(적용 확인 덧붙임)' : demo ? 'PostgreSQL·Valkey·Kafka·데모 Valkey 컨테이너를 띄운다(데모 켜기)' : 'PostgreSQL·Valkey 컨테이너를 띄운다');
  if (extract) log('추출 무대: ClickHouse·moto 컨테이너를 함께 띄운다(PEAKET_CONSOLE_STAGE_EXTRACT=1)');
  if (fraud) log('부정 예매 승인 무대: 계정 investigator·commander2와 queue·purchase 업무 gRPC를 쓴다(PEAKET_CONSOLE_STAGE_FRAUD=1)');
  [postgres, valkey] = await Promise.all([startPostgres(), startValkey(), apply?.startKafka(), demo?.startContainers(), extract?.startContainers(), research?.startContainers()]);
  createDatabases(['identity', 'ops', 'purchase', 'payment', ...(CORE_ENABLED ? ['core'] : [])]);
  urls = {
    identity: postgres.urlOf('identity'),
    ops: postgres.urlOf('ops'),
    purchase: postgres.urlOf('purchase'),
    payment: postgres.urlOf('payment'),
    ...(CORE_ENABLED ? { core: postgres.urlOf('core') } : {}),
  };

  migrateAll(urls);
  // 데모 켜기: 파트너 경로 로그인은 그룹 역할 ops_partner를 만드는 ops 마이그레이션 뒤에 만든다
  demo?.createPartnerLogin(postgres);
  seedAccounts(urls.identity);
  research?.designate(postgres.id, accounts);

  log('받는 쪽 넷(bundle)과 identity-svc를 띄운다');
  await Promise.all([startBundleReceivers(urls, join(work, 'bundle-env')), startIdentity(urls)]);
  if (CORE_ENABLED) {
    // core-svc는 identity gRPC(관리 계정 권한 확인)를 쓰므로 identity 뒤에, ops-svc는 core 주소를 받으므로 core 뒤에 띄운다
    log('core-svc를 띄운다(PEAKET_CONSOLE_STAGE_CORE=1)');
    await startCore();
    research?.seedSchedule(postgres.id);
  }
  if (apply) {
    // ops-svc가 적용 확인 질의 주소(PEAKET_PROMETHEUS_URL)를 받으므로 그 앞에: trust-svc 둘의 자리, 실제 Prometheus(받는 파드 모두), ops Outbox 릴레이
    log('적용 확인 덧붙임: trust-svc·Prometheus·ops 릴레이를 띄운다(PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1)');
    await apply.startProbeSide({ bundlePorts, corePorts, valkeyUrl: valkey.url, internalGrpcToken, opsDatabaseUrl: urls.ops });
  }

  log(demo ? 'ops-svc를 데모 모드(PEAKET_ENV=demo)로 띄운다(PEAKET_CONSOLE_STAGE_DEMO=1)' : 'ops-svc를 띄운다');
  await startOps(urls);
  await startPreview(opsState.port);

  // 시험마다 같은 자리(이벤트·계정)를 쓰도록 알린다
  eventId = randomUUID().toLowerCase();
  log(`무대 준비 완료(event ${eventId})`);
  const server = await startController(urls);
  ready = true;

  const bye = () => {
    void shutdown().finally(() => {
      server.close();
      process.exit(0);
    });
  };
  process.once('SIGTERM', bye);
  process.once('SIGINT', bye);
  process.once('exit', () => {
    // 비동기 정리가 못 돈 경우에도 우리 컨테이너만 지운다(남의 컨테이너는 건드리지 않는다)
    rmContainer(postgres?.id);
    rmContainer(valkey?.id);
    apply?.removeContainersSync();
    demo?.removeContainersSync();
    extract?.removeContainersSync();
    research?.removeContainersSync();
  });
}

main().catch(async (e) => {
  stageError = e;
  log(`무대를 세우지 못했다: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  await shutdown().catch(() => undefined);
  process.exitCode = 1;
});
