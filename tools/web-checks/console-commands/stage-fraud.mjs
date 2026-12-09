// F-04-15-stage 부정 예매 승인 무대 덧붙임(계획 docs/review/plans/F-04-15-stage.md §3.3, 감독 결정 S-3·S-4·S-7).
// stage.mjs가 PEAKET_CONSOLE_STAGE_FRAUD=1일 때만 이 파일을 싣는다(꺼지면 지금 무대와 같다). 서비스 코드는 하나도 바꿔 끼우지 않는다.
// - 합본 purchase-svc에 업무 gRPC 포트를 준다. queue-svc 업무 gRPC 포트는 무대가 늘 열어 둔다.
// - ops-svc에 PEAKET_QUEUE_GRPC_URL·PEAKET_PURCHASE_GRPC_ADDR을 준다. 두 주소가 있어야 이용 제한 걸기(RESTRICT)가 조립된다
//   (services/ops-svc/src/main.ts fraudRestrictions). 내부 토큰은 base opsEnvOf가 이미 준다.
// - 무대 계정 investigator(cs_lead, 요청자)·commander2(commander, 다른 사람이 연 요약)를 더한다(S-7). commander는 기존 계정이다.
// - POST /stage/fraud/seed: node tools/local/fraud-approval-seed.mjs --apply를 자식 프로세스로 불러 ops DB에 승인 업무를,
//   identity DB에 대상 팬 계정의 account·identity_verification 행을 넣는다(계획 '감독에게' 4, M12). 이벤트는 무대 eventId 또는 본문 값이다.
//   시험마다 새 브라우저 맥락이 가상 인증기를 새로 붙이므로, 시드 때 무대 관리 계정의 패스키 서명 횟수를 0으로 맞춘다(무대 전용).
// - GET /stage/status의 fraud 칸(꺼져도 stage.mjs가 늘 낸다): { enabled, ready, purchaseGrpc, queueGrpc, accounts }.
// - 비밀(DB 주소·계정 비밀번호·TOTP 시드·패스키 개인키)은 로그·/stage/status에 싣지 않는다.
import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';

export const FRAUD_FLAG = 'PEAKET_CONSOLE_STAGE_FRAUD';
/** 이 무대가 더하는 계정 이름(/stage/status fraud.accounts, S-7) */
export const FRAUD_ACCOUNTS = Object.freeze(['investigator', 'commander2']);
const VARIANTS = ['restrict', 'cancel', 'own'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 플래그 조합을 본다. 컨테이너를 띄우기 전에 부른다(계획 §3.3). 적용 확인·데모·추출과 함께면 멈춘다.
 * @param {{ applyCheckEnabled: boolean, demoEnabled: boolean, extractEnabled: boolean }} flags
 */
export function assertFraudFlags(flags) {
  if (flags.applyCheckEnabled) throw new Error(`${FRAUD_FLAG}=1은 PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1과 함께 쓰지 않는다(계정·포트가 겹친다)`);
  if (flags.demoEnabled) throw new Error(`${FRAUD_FLAG}=1은 PEAKET_CONSOLE_STAGE_DEMO=1과 함께 쓰지 않는다(ops PEAKET_ENV가 다르다)`);
  if (flags.extractEnabled) throw new Error(`${FRAUD_FLAG}=1은 PEAKET_CONSOLE_STAGE_EXTRACT=1과 함께 쓰지 않는다(purchase gRPC 주소를 둘이 나눠 쓴다)`);
}

/**
 * 부정 예매 승인 덧붙임을 만든다. 무대(stage.mjs)의 도우미를 받아 쓴다(이 파일이 stage.mjs를 가져오면 무대가 두 번 뜬다).
 * @param {{
 *   repo: string,
 *   log: (line: string) => void,
 *   freePort: () => Promise<number>,
 *   waitFor: (what: string, cond: () => unknown, timeoutMs?: number, intervalMs?: number) => Promise<void>,
 *   docker: (args: string[], opts?: { timeout?: number }) => string,
 *   accounts: () => Record<string, { id: string }>,
 *   eventId: () => string,
 *   addresses: () => { queue: string, purchase: string },
 *   dbUrls: () => { ops: string, identity: string },
 *   identityDatabase: () => { containerId?: string },
 * }} deps
 */
export function createFraudStage(deps) {
  const { repo, log, freePort, waitFor, docker, accounts, eventId, addresses, dbUrls, identityDatabase } = deps;
  let purchaseGrpcPort = 0;
  let purchaseGrpcOpen = false;
  let queueGrpcOpen = false;

  /** 합본 purchase-svc의 업무 gRPC 포트를 정한다(payment·queue 포트와 다른 빈 포트, 추출과 같은 방식) */
  async function purchaseGrpc() {
    purchaseGrpcPort = await freePort();
    return purchaseGrpcPort;
  }

  /** 합본 purchase-svc 환경 파일에 얹을 값 */
  function purchaseEnv() {
    if (!purchaseGrpcPort) throw new Error('purchase gRPC 포트를 아직 정하지 않았다');
    return { PEAKET_GRPC_HOST: '127.0.0.1', PEAKET_GRPC_PORT: String(purchaseGrpcPort) };
  }

  const canConnect = (address) => {
    const [host, port] = address.split(':');
    return new Promise((resolveP) => {
      const s = connect({ host, port: Number(port) });
      const done = (ok) => {
        s.destroy();
        resolveP(ok);
      };
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
      s.setTimeout(3_000, () => done(false));
    });
  };

  /** 합본이 준비된 뒤: queue·purchase 업무 gRPC 포트가 실제로 열렸는지 접속으로 본다(M11) */
  async function checkGrpc() {
    const a = addresses();
    await waitFor('부정 예매 무대 gRPC 두 곳', async () => (await canConnect(a.queue)) && (await canConnect(a.purchase)), 30_000, 300);
    queueGrpcOpen = true;
    purchaseGrpcOpen = true;
    log(`부정 예매 무대: queue gRPC ${a.queue}, purchase gRPC ${a.purchase}가 열렸다`);
  }

  /** ops-svc에 얹을 두 주소. stage.mjs opsEnvOf의 맨 뒤에 얹어 POST /stage/ops/restart에도 같다 */
  function opsEnv() {
    if (!purchaseGrpcPort) throw new Error('부정 예매 무대의 purchase gRPC 포트를 아직 정하지 않았다');
    const a = addresses();
    return { PEAKET_QUEUE_GRPC_URL: a.queue, PEAKET_PURCHASE_GRPC_ADDR: a.purchase };
  }

  /** @param {{ opsUp: boolean }} o */
  function statusView(o) {
    return {
      enabled: true,
      ready: Boolean(purchaseGrpcOpen && queueGrpcOpen && o.opsUp),
      purchaseGrpc: purchaseGrpcOpen,
      queueGrpc: queueGrpcOpen,
      accounts: [...FRAUD_ACCOUNTS],
    };
  }

  /**
   * 시험마다 새 가상 인증기가 status에서 읽은 서명 횟수에서 시작한다. 지난 시험이 올려 둔 값보다 작으면
   * identity가 passkey-assertion-invalid로 거절하므로, 시드 때 무대 계정의 서명 횟수를 0으로 맞춘다(무대 전용).
   */
  function resetPasskeyCounters() {
    const ids = Object.values(accounts())
      .map((a) => a.id)
      .filter((id) => UUID_RE.test(id));
    if (ids.length === 0) return;
    const containerId = identityDatabase().containerId;
    if (!containerId) return;
    const list = ids.map((id) => `'${id}'::uuid`).join(',');
    try {
      docker(['exec', containerId, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'identity', '-c', `update admin_passkey set sign_count = 0 where admin_account_id in (${list})`]);
    } catch (e) {
      // 서명 횟수를 못 맞춰도 시드는 계속한다(다음 재인증이 거절되면 그 시험이 까닭을 보인다)
      log(`부정 예매 무대: 패스키 서명 횟수를 맞추지 못했다(${e instanceof Error ? e.message : String(e)})`);
    }
  }

  /** 시드 자식 프로세스를 부른다. 표준 출력은 시드가 낸 한 줄 JSON 하나다 */
  function runSeed(body) {
    const tag = typeof body.tag === 'string' ? body.tag : '';
    if (tag.trim() === '' || tag.length > 120) throw new Error('tag는 1~120자 글이다');
    const variants = body.variants === undefined ? [...VARIANTS] : body.variants;
    if (!Array.isArray(variants) || variants.length === 0 || variants.some((v) => !VARIANTS.includes(v))) throw new Error('variants는 restrict·cancel·own의 배열이다');
    const event = body.eventId === undefined ? eventId() : String(body.eventId);
    if (!UUID_RE.test(event)) throw new Error('eventId는 UUID다');
    const who = accounts();
    const investigator = who.investigator;
    const commander = who.commander;
    if (!investigator || !commander) throw new Error('무대 계정 investigator·commander가 없다');
    resetPasskeyCounters();
    // 무대 DB 주소(비밀번호 포함)는 자식 프로세스 환경·인자로만 넘기고 로그·상태에 싣지 않는다
    const urls = dbUrls();
    const args = [
      join(repo, 'tools', 'local', 'fraud-approval-seed.mjs'),
      '--apply',
      '--tag',
      tag,
      '--variant',
      variants.join(','),
      '--requester',
      investigator.id,
      '--owner',
      commander.id,
      '--event',
      event,
      '--identity-database-url',
      urls.identity,
    ];
    let stdout;
    try {
      stdout = execFileSync(process.execPath, args, {
        cwd: repo,
        env: { ...process.env, PEAKET_ENV: 'local', PEAKET_DATABASE_URL: urls.ops },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 120_000,
      });
    } catch (e) {
      const exitCode = typeof e?.status === 'number' ? e.status : 1;
      const err = new Error(`시드 실패(exit ${exitCode})`);
      Object.defineProperty(err, 'seedExitCode', { value: exitCode, enumerable: true });
      throw err;
    }
    const line = String(stdout).trim().split(/\r?\n/).filter((x) => x.trim() !== '').pop() ?? '';
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error('시드가 JSON 한 줄을 내지 않았다');
    }
    log(`부정 예매 무대: 시드 tag=${tag} variants=${variants.join(',')} created=${parsed.created} skipped=${parsed.skipped}`);
    return parsed;
  }

  /**
   * 무대 끝점(/stage/fraud/*). 처리했으면 참. 켜지 않은 무대는 stage.mjs가 404를 낸다.
   * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {URL} url
   * @param {{ sendJson: Function, readJson: Function }} h
   */
  async function handle(req, res, url, h) {
    if (req.method === 'POST' && url.pathname === '/stage/fraud/seed') {
      try {
        const seeded = runSeed(await h.readJson(req));
        h.sendJson(res, 200, seeded);
        return true;
      } catch (e) {
        const exitCode = e && typeof e === 'object' && 'seedExitCode' in e ? e.seedExitCode : undefined;
        log(`부정 예매 무대: 시드 실패(${e instanceof Error ? e.message : String(e)})`);
        h.sendJson(res, 500, { error: '시드 실패', ...(exitCode === undefined ? {} : { exitCode }) });
        return true;
      }
    }
    return false;
  }

  return {
    /** 무대 빌드 검사에 더할 산출물(시드 CLI가 늦게 읽는 ops 저장소·platform) */
    requiredBuild: () => [join(repo, 'services', 'ops-svc', 'dist', 'modules', 'investigations', 'index.js'), join(repo, 'packages', 'platform', 'dist', 'index.js')],
    purchaseGrpc,
    purchaseEnv,
    checkGrpc,
    opsEnv,
    statusView,
    handle,
  };
}

/** 부정 예매 무대를 켜지 않은 /stage/status fraud 칸(꺼져도 늘 있다) */
export const FRAUD_OFF = Object.freeze({ enabled: false, ready: false, purchaseGrpc: false, queueGrpc: false, accounts: [] });
