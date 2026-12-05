// F-03-8-stage 추출 무대 덧붙임(계획 docs/review/plans/F-03-8-stage.md §4·§6.1, 감독 결정 G-1~G-8).
// stage.mjs가 플래그 PEAKET_CONSOLE_STAGE_EXTRACT=1일 때만 이 파일을 싣는다(꺼지면 지금 무대와 같다). 서비스 코드는 하나도 바꿔 끼우지 않는다.
// - 접속기록 DB: ClickHouse 컨테이너(ops 통합 시험과 같은 판). data/clickhouse/access-log/001_access_log.sql을 단일 노드(MergeTree)로 바꿔 적용하고
//   TTL을 뗀 뒤(씨앗 파티션을 실제 시계가 지우지 않게), 002_users.sql의 모든 비밀번호 자리를 실행마다 만든 값으로 바꿔 적용한다.
//   시험은 픽스처를 docker exec clickhouse-client로 넣으므로 컨테이너 안 기본 사용자는 비밀번호 없이 둔다(포트는 127.0.0.1에만, 무대가 끝나면 지움).
//   ops-svc는 정본 자격 al_authority_reader로만 읽는다(ADR-0430). 이 차이는 README '추출 무대' 절에 적었다.
// - S3·KMS 흉내: moto 컨테이너에 버킷 하나와 KMS 키 하나를 만든다. 준비 신호가 없어 버킷 만들기가 될 때까지 조건 대기한다(ops 통합 시험 꼴).
//   SDK는 services/ops-svc의 의존에서 createRequire로 읽는다(새 패키지 없음).
// - 합본 purchase-svc에 업무 gRPC 포트를 준다(PEAKET_GRPC_HOST·PEAKET_GRPC_PORT). 운영과 같은 start()가 AuthorityDataService를 싣는다.
// - ops-svc에 추출 설정(purchase gRPC 주소·접속기록 주소와 읽기 비밀·버킷·KMS 키·S3 끝점)과 AWS 흉내 자격을 준다. identity·payment·core 주소는 무대가 이미 준다.
//   ops-svc는 PEAKET_ENV=local 그대로이고, 시작 로그의 추출 경고 줄 missing 칸(구조 칸)을 /stage/status extract.opsMissing으로 낸다.
// - 탐침(POST /stage/extract/probe): 원천 하나에 CountAuthorityRows를 한 번 부르고 gRPC 상태 이름·글·걸린 시간을 돌려준다. 호출자 머리는 ops-svc,
//   토큰 stage는 무대 내부 토큰(core는 내부 http 토큰), wrong은 실행마다 만든 다른 값이다. 클라이언트 마감은 deadlineMs(기본 15초)다.
// - core 멈춤·살림(POST /stage/extract/core/stop·/start)은 stage.mjs가 준 함수로 같은 포트·같은 로그인으로 다시 띄운다.
// - 비밀(ClickHouse 비밀번호·토큰·AWS 흉내 자격)은 로그·/stage/status에 싣지 않는다.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXTRACT_FLAG = 'PEAKET_CONSOLE_STAGE_EXTRACT';
/** ops 통합 시험과 같은 판(services/ops-svc/test-int/clickhouse.ts) */
const CLICKHOUSE_IMAGE = 'clickhouse/clickhouse-server:24.12';
/** ops 통합 시험과 같은 판(services/ops-svc/test-int/authority-extraction.int.test.ts) */
const MOTO_IMAGE = 'motoserver/moto:5.2.5';
/** 제출 파일 버킷 이름 [가정](계획 §4.2) */
const BUCKET = 'gate-extract-compliance';
const REGION = 'ap-northeast-2';
/** moto는 서명을 보지 않는다. 흉내 자격이다 */
const AWS_FAKE = 'test';
/** 탐침 기본 마감(ms, 계획 §6.1). 원천 상한(5초)보다 길어 서버가 먼저 끊는지 가른다 */
const PROBE_DEADLINE_MS = 15_000;
/** 접속기록 사용자 SQL의 비밀번호 자리(운영은 envsubst로 채운다) */
const PASSWORD_PLACEHOLDER = /\$\{(PEAKET_AL_[A-Z0-9_]+_PASSWORD)\}/g;
/** ops-svc 시작 로그의 추출 경고 줄(services/ops-svc/src/main.ts). 글이 아니라 구조 칸 missing을 읽고, 줄은 이 머리로 고른다 */
const OPS_EXTRACT_WARN_PREFIX = '수사기관 자료 추출 원천';

/** 원천 넷의 패키지·항목·ID 칸(계약 docs/api/proto/peaket/<주인>/v1/authority_data.proto) */
const SOURCES = Object.freeze({
  identity: { owner: 'identity', item: 'AUTHORITY_DATA_ITEM_SUBSCRIBER_INFO', idField: 'account_ids', token: 'grpc' },
  purchase: { owner: 'purchase', item: 'AUTHORITY_DATA_ITEM_BOOKINGS', idField: 'account_ids', token: 'grpc' },
  payment: { owner: 'payment', item: 'AUTHORITY_DATA_ITEM_BUYER_INFO', idField: 'order_ids', token: 'grpc' },
  core: { owner: 'core', item: 'AUTHORITY_DATA_ITEM_POSTS', idField: 'account_ids', token: 'http' },
});

/**
 * 플래그 조합을 본다. 컨테이너를 띄우기 전에 부른다. 데모 켜기와 함께 쓰는 것은 막지 않는다(추출 값이 데모의 흉내 값을 덮는다)
 * @param {{ coreEnabled: boolean, applyCheckEnabled: boolean }} flags
 */
export function assertExtractFlags(flags) {
  if (!flags.coreEnabled) throw new Error('PEAKET_CONSOLE_STAGE_EXTRACT=1은 PEAKET_CONSOLE_STAGE_CORE=1과 함께 쓴다(POSTS 원천과 다시 뽑기의 멈출 원천이 core다)');
  if (flags.applyCheckEnabled) throw new Error('PEAKET_CONSOLE_STAGE_EXTRACT=1은 PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1과 함께 쓰지 않는다(무대가 무거워지고 추출 확인과 상관없다)');
}

/**
 * 접속기록 SQL 파일의 비밀번호 자리를 모두 바꾼다(services/ops-svc/test-int/access-log-users.ts와 같은 규칙).
 * 값이 없는 자리가 남거나, 파일에 없는 이름을 주거나, 바꾸지 않은 자리가 남으면 던진다(자리 글자 그대로가 비밀번호가 되지 않게)
 * @param {string} sql @param {Readonly<Record<string, string>>} passwords
 */
export function accessLogSqlWithPasswords(sql, passwords) {
  const names = new Set([...sql.matchAll(PASSWORD_PLACEHOLDER)].map((m) => m[1]));
  const unknown = Object.keys(passwords).filter((k) => !names.has(k));
  if (unknown.length > 0) throw new Error(`접속기록 사용자 SQL에 없는 비밀번호 자리: ${unknown.join(', ')}`);
  const missing = [...names].filter((n) => !passwords[n]);
  if (missing.length > 0) throw new Error(`접속기록 사용자 SQL의 비밀번호 자리에 값이 없다: ${missing.join(', ')}`);
  const out = sql.replace(PASSWORD_PLACEHOLDER, (_whole, name) => passwords[name]);
  if (/\$\{[A-Z0-9_]+\}/.test(out)) throw new Error('접속기록 사용자 SQL에 바꾸지 않은 자리가 남았다');
  return out;
}

/** 주석만인 조각을 뺀 문장 목록(ops 통합 시험과 같은 나누기) @param {string} sql */
export function sqlStatements(sql) {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.split('\n').every((l) => l.trim().startsWith('--') || l.trim() === ''));
}

/** 단일 노드 무대: 복제 엔진을 MergeTree로 바꾼다(ops 통합 시험과 같은 바꾸기) @param {string} ddl */
export function singleNodeDdl(ddl) {
  return ddl.replace(/ReplicatedMergeTree\('[^']+', '\{replica\}'\)/g, 'MergeTree()');
}

/**
 * ops-svc 출력에서 추출 경고 줄의 missing 칸을 읽는다. 줄이 없으면 [](일곱을 다 받음), 출력이 없으면 null
 * @param {string | undefined} output
 */
export function opsMissingOf(output) {
  if (output === undefined) return null;
  for (const line of output.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof o?.msg === 'string' && o.msg.startsWith(OPS_EXTRACT_WARN_PREFIX) && Array.isArray(o.missing)) return o.missing.map(String);
  }
  return [];
}

/**
 * 추출 덧붙임을 만든다. 무대(stage.mjs)의 도우미를 받아 쓴다(이 파일이 stage.mjs를 가져오면 무대가 두 번 뜬다).
 * @param {{
 *   repo: string, containerPrefix: string,
 *   docker: (args: string[], opts?: { timeout?: number }) => string,
 *   log: (line: string) => void,
 *   freePort: () => Promise<number>,
 *   waitFor: (what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>,
 *   tokens: { grpc: string, http: string },
 *   addresses: () => { identity: string, purchase: string, payment: string, core: string },
 *   core: { stop: () => Promise<void>, start: () => Promise<void>, isUp: () => boolean },
 * }} deps
 */
export function createExtractStage(deps) {
  const { repo, containerPrefix, docker, log, freePort, waitFor, tokens, addresses, core } = deps;
  const ops = createRequire(join(repo, 'services', 'ops-svc', 'package.json'));
  const clickhouse = { id: undefined, port: 0, ready: false };
  const moto = { id: undefined, port: 0, ready: false, kmsKeyId: '' };
  /** 실행마다 만든 접속기록 사용자 비밀번호(상태·로그에 싣지 않는다) */
  const passwords = Object.fromEntries(
    ['PEAKET_AL_INGEST_PASSWORD', 'PEAKET_AL_ADMIN_READER_PASSWORD', 'PEAKET_AL_INVESTIGATION_PASSWORD', 'PEAKET_AL_MIGRATOR_PASSWORD', 'PEAKET_AL_AUTHORITY_READER_PASSWORD'].map((n) => [n, randomBytes(18).toString('base64url')]),
  );
  /** 탐침 wrong 토큰(실행마다, 무대 토큰과 다르다) */
  const wrongToken = randomBytes(24).toString('base64url');
  let purchaseGrpcPort = 0;
  let purchaseGrpcOpen = false;
  /** 마지막으로 뜬 ops-svc의 missing(null은 아직 안 뜸) */
  let opsMissing = null;
  /** 탐침 클라이언트 생성자(원천별, 처음 부를 때 만든다) */
  const clientCtors = new Map();

  const chExec = (sql) => docker(['exec', clickhouse.id, 'clickhouse-client', '--query', sql], { timeout: 120_000 });

  async function startClickHouse() {
    const name = `${containerPrefix}ch-extract-${process.pid}`;
    clickhouse.id = docker(['run', '-d', '--name', name, '-e', 'TZ=UTC', '-e', 'CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1', '-p', '127.0.0.1::8123', CLICKHOUSE_IMAGE], { timeout: 300_000 });
    const mapped = docker(['port', clickhouse.id, '8123/tcp']).split('\n')[0];
    clickhouse.port = Number(mapped.slice(mapped.lastIndexOf(':') + 1));
    await waitFor(
      'ClickHouse 준비(추출)',
      () => {
        try {
          return chExec('SELECT 1') === '1';
        } catch {
          return false;
        }
      },
      120_000,
      500,
    );
    const dir = join(repo, 'data', 'clickhouse', 'access-log');
    for (const s of sqlStatements(singleNodeDdl(readFileSync(join(dir, '001_access_log.sql'), 'utf8')))) chExec(s);
    // 실제 시계의 TTL이 지난 날짜 씨앗 파티션을 먼저 지우지 않게 뗀다(ops 통합 시험과 같다)
    chExec('ALTER TABLE access_log.access_log REMOVE TTL');
    for (const s of sqlStatements(accessLogSqlWithPasswords(readFileSync(join(dir, '002_users.sql'), 'utf8'), passwords))) chExec(s);
    // ops-svc와 같은 길(호스트 → 포트, 정본 사용자)로 읽을 수 있는지 본다
    const auth = `Basic ${Buffer.from(`al_authority_reader:${passwords.PEAKET_AL_AUTHORITY_READER_PASSWORD}`).toString('base64')}`;
    await waitFor(
      'ClickHouse al_authority_reader 읽기',
      async () => {
        const r = await fetch(`http://127.0.0.1:${clickhouse.port}/`, { method: 'POST', headers: { authorization: auth }, body: 'SELECT count(account_id) FROM access_log.access_log' }).catch(() => undefined);
        return r?.status === 200;
      },
      30_000,
      300,
    );
    clickhouse.ready = true;
    log(`추출 무대: ClickHouse 준비(접속기록 표·사용자 적용, 포트 ${clickhouse.port})`);
  }

  async function startMoto() {
    const name = `${containerPrefix}moto-extract-${process.pid}`;
    moto.id = docker(['run', '-d', '--name', name, '-p', '127.0.0.1::5000', MOTO_IMAGE], { timeout: 300_000 });
    const mapped = docker(['port', moto.id, '5000/tcp']).split('\n')[0];
    moto.port = Number(mapped.slice(mapped.lastIndexOf(':') + 1));
    const endpoint = `http://127.0.0.1:${moto.port}`;
    const credentials = { accessKeyId: AWS_FAKE, secretAccessKey: AWS_FAKE };
    const { S3Client, CreateBucketCommand, PutBucketPolicyCommand } = ops('@aws-sdk/client-s3');
    const { KMSClient, CreateKeyCommand } = ops('@aws-sdk/client-kms');
    const s3 = new S3Client({ endpoint, region: REGION, forcePathStyle: true, credentials });
    const kms = new KMSClient({ endpoint, region: REGION, credentials });
    try {
      // moto는 준비 신호가 없다. 버킷 만들기가 될 때까지 다시 해 본다(조건 대기)
      await waitFor(
        'moto 버킷 만들기',
        async () => {
          try {
            await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
            return true;
          } catch (e) {
            if (e?.name === 'BucketAlreadyOwnedByYou') return true;
            return false;
          }
        },
        90_000,
        300,
      );
      // 시험은 서명 없는 GET으로 버킷 목록과 객체를 읽는다(계획 §6.1). moto는 목록은 서명 없이 주지만 객체는 버킷 정책이 허락할 때만 준다.
      // 그래서 이 무대 버킷(127.0.0.1에만 연 흉내)에만 객체 읽기를 허락한다. 운영 버킷 정책·객체 잠금은 이 무대가 보지 않는다(미실행 T4)
      await s3.send(
        new PutBucketPolicyCommand({
          Bucket: BUCKET,
          Policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'GateStageUnsignedRead', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: `arn:aws:s3:::${BUCKET}/*` }] }),
        }),
      );
      const key = await kms.send(new CreateKeyCommand({ Description: 'gate-extract-compliance' }));
      moto.kmsKeyId = key.KeyMetadata?.KeyId ?? '';
      if (!moto.kmsKeyId) throw new Error('moto KMS 키를 만들지 못했다');
    } finally {
      s3.destroy();
      kms.destroy();
    }
    moto.ready = true;
    log(`추출 무대: moto 준비(버킷 ${BUCKET}, KMS 키 하나, 포트 ${moto.port})`);
  }

  /** PostgreSQL·Valkey와 함께 띄운다: ClickHouse(표·사용자)와 moto(버킷·키) */
  async function startContainers() {
    await Promise.all([startClickHouse(), startMoto()]);
  }

  /** 합본 purchase-svc의 업무 gRPC 포트를 정한다(payment·queue 포트와 다른 빈 포트) */
  async function purchaseGrpc() {
    purchaseGrpcPort = await freePort();
    return purchaseGrpcPort;
  }

  /** 합본 purchase-svc 환경 파일에 얹을 값 */
  function purchaseEnv() {
    if (!purchaseGrpcPort) throw new Error('purchase gRPC 포트를 아직 정하지 않았다');
    return { PEAKET_GRPC_HOST: '127.0.0.1', PEAKET_GRPC_PORT: String(purchaseGrpcPort) };
  }

  /** 합본이 준비된 뒤: purchase gRPC 포트가 실제로 열렸는지 접속으로 본다 */
  async function checkPurchaseGrpc() {
    purchaseGrpcOpen = await new Promise((resolveP) => {
      const s = connect({ host: '127.0.0.1', port: purchaseGrpcPort });
      const done = (ok) => {
        s.destroy();
        resolveP(ok);
      };
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
      s.setTimeout(3_000, () => done(false));
    });
    if (!purchaseGrpcOpen) throw new Error(`합본 purchase-svc gRPC 포트 ${purchaseGrpcPort}가 열리지 않았다(PEAKET_GRPC_PORT를 받지 못함)`);
    log(`추출 무대: 합본 purchase-svc gRPC 포트 ${purchaseGrpcPort}가 열렸다`);
  }

  /** ops-svc에 얹을 추출 값. stage.mjs opsEnvOf의 맨 뒤(데모 다음)에 얹어 다시 띄울 때도 같다 */
  function opsEnv() {
    if (!clickhouse.ready || !moto.ready || !purchaseGrpcPort) throw new Error('추출 덧붙임이 아직 준비되지 않았다(ClickHouse·moto·purchase gRPC)');
    return {
      PEAKET_PURCHASE_GRPC_ADDR: `127.0.0.1:${purchaseGrpcPort}`,
      PEAKET_ACCESS_LOG_CLICKHOUSE_URL: `http://127.0.0.1:${clickhouse.port}`,
      PEAKET_AL_AUTHORITY_READER_PASSWORD: passwords.PEAKET_AL_AUTHORITY_READER_PASSWORD,
      PEAKET_COMPLIANCE_BUCKET: BUCKET,
      PEAKET_COMPLIANCE_KMS_KEY_ID: moto.kmsKeyId,
      PEAKET_COMPLIANCE_S3_ENDPOINT: `http://127.0.0.1:${moto.port}`,
      AWS_ACCESS_KEY_ID: AWS_FAKE,
      AWS_SECRET_ACCESS_KEY: AWS_FAKE,
      AWS_REGION: REGION,
    };
  }

  /** ops-svc가 준비된 뒤 그 출력에서 missing을 읽어 둔다(뒤 로그가 많아 출력 앞이 밀려나기 전에) @param {string | undefined} output */
  function noteOpsStarted(output) {
    opsMissing = opsMissingOf(output);
    log(`추출 무대: ops-svc 추출 설정 빠짐 ${opsMissing === null ? '(모름)' : opsMissing.length === 0 ? '없음' : opsMissing.join(', ')}`);
  }

  /** @param {{ opsUp: boolean }} o */
  function statusView(o) {
    const containersReady = clickhouse.ready && Boolean(clickhouse.id) && moto.ready && Boolean(moto.id);
    return {
      enabled: true,
      ready: Boolean(containersReady && purchaseGrpcOpen && o.opsUp && Array.isArray(opsMissing) && opsMissing.length === 0),
      opsMissing: o.opsUp ? opsMissing : null,
      purchaseGrpc: purchaseGrpcOpen,
      clickhouse: clickhouse.id ? { containerId: clickhouse.id } : null,
      s3: moto.id ? { port: moto.port, bucket: BUCKET } : null,
      core: core.isUp() ? 'up' : 'down',
    };
  }

  async function serviceCtor(owner) {
    if (clientCtors.has(owner)) return clientCtors.get(owner);
    const grpc = ops('@grpc/grpc-js');
    const protoLoader = ops('@grpc/proto-loader');
    const contracts = await import(pathToFileURL(join(repo, 'packages', 'contracts', 'dist', 'proto', 'index.js')).href);
    const json = contracts[`${owner}V1Authoritydata`];
    if (!json) throw new Error(`계약 생성물에 ${owner}V1Authoritydata가 없다(packages/contracts 빌드)`);
    const def = protoLoader.fromJSON(json, { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
    const Ctor = grpc.loadPackageDefinition(def).peaket[owner].v1.AuthorityDataService;
    const out = { grpc, Ctor };
    clientCtors.set(owner, out);
    return out;
  }

  /**
   * 원천 하나에 CountAuthorityRows를 한 번 부른다(맡은 항목 하나, 새 UUID 하나, 기간 하루)
   * @param {{ service: string, token: string, deadlineMs?: number }} body
   */
  async function probe(body) {
    const src = SOURCES[body.service];
    if (!src) return { status: 400, body: { error: 'service는 identity·purchase·payment·core다' } };
    if (body.token !== 'stage' && body.token !== 'wrong') return { status: 400, body: { error: 'token은 stage·wrong이다' } };
    const deadlineMs = body.deadlineMs === undefined ? PROBE_DEADLINE_MS : Number(body.deadlineMs);
    if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 120_000) return { status: 400, body: { error: 'deadlineMs는 1~120000 정수다' } };
    const { grpc, Ctor } = await serviceCtor(src.owner);
    const client = new Ctor(addresses()[body.service], grpc.credentials.createInsecure());
    const md = new grpc.Metadata();
    md.set('x-peaket-internal-grpc-token', body.token === 'stage' ? tokens[src.token] : wrongToken);
    md.set('x-peaket-internal-grpc-caller', 'ops-svc');
    const to = Date.now() - 86_400_000;
    const req = {
      data_request_id: randomUUID(),
      [src.idField]: [randomUUID()],
      item: src.item,
      period_from: { seconds: Math.floor((to - 86_400_000) / 1000), nanos: 0 },
      period_to: { seconds: Math.floor(to / 1000), nanos: 0 },
    };
    const started = Date.now();
    try {
      const result = await new Promise((resolveP) => {
        client.CountAuthorityRows(req, md, { deadline: Date.now() + deadlineMs }, (e) => {
          const code = e ? e.code : grpc.status.OK;
          const name = Object.entries(grpc.status).find(([, v]) => v === code)?.[0] ?? String(code);
          resolveP({ code: name, details: e ? String(e.details ?? '') : '' });
        });
      });
      return { status: 200, body: { ...result, elapsedMs: Date.now() - started } };
    } finally {
      client.close();
    }
  }

  /**
   * 무대 끝점(/stage/extract/*). 처리했으면 참
   * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {URL} url
   * @param {{ sendJson: Function, readJson: Function }} h
   */
  async function handle(req, res, url, h) {
    if (req.method !== 'POST') return false;
    if (url.pathname === '/stage/extract/probe') {
      const r = await probe(await h.readJson(req));
      h.sendJson(res, r.status, r.body);
      return true;
    }
    if (url.pathname === '/stage/extract/core/stop') {
      await core.stop();
      log('추출 무대: core-svc를 멈췄다');
      h.sendJson(res, 200, { core: 'down' });
      return true;
    }
    if (url.pathname === '/stage/extract/core/start') {
      await core.start();
      log('추출 무대: core-svc를 다시 띄웠다(같은 포트)');
      h.sendJson(res, 200, { core: 'up' });
      return true;
    }
    return false;
  }

  function removeContainersSync() {
    for (const c of [clickhouse, moto]) {
      if (!c.id) continue;
      try {
        docker(['rm', '-f', '-v', c.id]);
      } catch {
        // 이미 없다
      }
      c.id = undefined;
      c.ready = false;
    }
  }

  return {
    /** 무대 빌드 검사에 더할 산출물(원천 둘의 시작 파일·탐침 계약 생성물) */
    requiredBuild: () => [
      join(repo, 'services', 'purchase-svc', 'dist', 'start.js'),
      join(repo, 'services', 'payment-svc', 'dist', 'start.js'),
      join(repo, 'packages', 'contracts', 'dist', 'proto', 'index.js'),
    ],
    startContainers,
    purchaseGrpc,
    purchaseEnv,
    checkPurchaseGrpc,
    opsEnv,
    noteOpsStarted,
    statusView,
    handle,
    removeContainersSync,
  };
}

/** 추출을 켜지 않은 무대의 상태 칸(계획 §6.1, 꺼져도 늘 있다) */
export const EXTRACT_OFF_STATUS = Object.freeze({ enabled: false, ready: false, opsMissing: null, purchaseGrpc: false, clickhouse: null, s3: null, core: 'up' });
