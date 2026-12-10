// WAF 로그·CloudTrail 보안 감사 일회 진입점(F-09-6-t1, BOT-140, ADR-0441).
// 실행: node --import @peaket/platform/telemetry/register dist/jobs/security-log-scan.js
//   --source waf|cloudtrail --rules /etc/peaket/security-audit/rules.json
//   --pushgateway http://prometheus-pushgateway.observability.svc:9091 [--now 2026-12-05T12:00:00Z]
// 끝 코드: 0 성공(새 이벤트 0 포함), 1 읽기·밀기 실패, 2 설정·규칙 오류(계획 §5.3).
// AWS·Pushgateway 호출은 이 프로세스만 한다. local·ci는 이 진입점을 띄우지 않는다.
import { readFileSync } from 'node:fs';
import { CloudTrailClient } from '@aws-sdk/client-cloudtrail';
import { S3Client } from '@aws-sdk/client-s3';
import { createExternalHttpClient } from '@peaket/platform';
import {
  AuditRulesError,
  CloudTrailLookupSource,
  CloudTrailSdkClient,
  PushgatewayWriter,
  S3WafLogSource,
  S3WafLogStore,
  loadAuditRules,
  scanCloudTrail,
  scanWafLogs,
  type AuditRules,
} from '../modules/security-audit/index.js';

const log = (level: 'info' | 'warn' | 'error', fields: Record<string, unknown>, msg: string) =>
  console.log(JSON.stringify({ level, service: 'ops-svc', job: 'security-log-scan', ...fields, msg }));

interface Options {
  readonly source: 'waf' | 'cloudtrail';
  readonly rulesPath: string;
  readonly pushgateway: string;
  readonly nowMs: number;
}

class UsageError extends Error {}

/** 계획 §5.3: 규칙·설정 오류는 2, 읽기·밀기 실패는 1이다. AuditRulesError는 exitCode=2를 들고 온다. */
function isConfigError(error: unknown): boolean {
  if (error instanceof UsageError || error instanceof AuditRulesError) return true;
  return typeof error === 'object' && error !== null && (error as { exitCode?: unknown }).exitCode === 2;
}

/** Pushgateway 주소를 parseOptions에서 먼저 검증해, 실행 중 TypeError가 끝 코드 1로 새지 않게 한다. */
function parsePushgateway(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError('Pushgateway 주소가 URL이 아니다(http(s)://호스트:포트)');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UsageError('Pushgateway 주소는 http(s)여야 한다');
  if (url.pathname !== '' && url.pathname !== '/') throw new UsageError('Pushgateway 주소에 경로를 넣을 수 없다(호스트:포트까지)');
  if (url.search || url.hash || url.username || url.password) {
    throw new UsageError('Pushgateway 주소에 쿼리·조각·인증 정보를 넣을 수 없다');
  }
  return value.replace(/\/+$/, '');
}

function parseOptions(argv: readonly string[], env: NodeJS.ProcessEnv): Options {
  let source = '';
  let rulesPath = '';
  let pushgateway = env.PEAKET_PUSHGATEWAY_URL ?? '';
  let now = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    const inline = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const next = () => {
      if (inline !== undefined) return inline;
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${name}에 값이 없다`);
      i += 1;
      return value;
    };
    if (name === '--source') source = next();
    else if (name === '--rules') rulesPath = next();
    else if (name === '--pushgateway') pushgateway = next();
    else if (name === '--now') now = next();
    else throw new UsageError(`모르는 인자 ${arg}`);
  }
  if (source !== 'waf' && source !== 'cloudtrail') throw new UsageError('--source는 waf 또는 cloudtrail이어야 한다');
  if (!rulesPath) throw new UsageError('--rules가 없다');
  if (!pushgateway) throw new UsageError('Pushgateway 주소가 없다(--pushgateway 또는 PEAKET_PUSHGATEWAY_URL)');
  const checkedPushgateway = parsePushgateway(pushgateway);
  const nowMs = now ? Date.parse(now) : Date.now();
  if (!Number.isFinite(nowMs)) throw new UsageError(`--now를 시각으로 읽지 못했다: ${now}`);
  return { source, rulesPath, pushgateway: checkedPushgateway, nowMs };
}

function readRules(path: string, env: NodeJS.ProcessEnv): AuditRules {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new UsageError(`규칙 파일을 읽지 못했다: ${path} (${error instanceof Error ? error.message : 'unknown'})`);
  }
  return loadAuditRules(raw, env);
}

async function run(options: Options, env: NodeJS.ProcessEnv): Promise<number> {
  const rules = readRules(options.rulesPath, env);
  let http: ReturnType<typeof createExternalHttpClient>;
  try {
    http = createExternalHttpClient({ provider: 'pushgateway', baseUrl: options.pushgateway, timeoutCapMs: 10_000 });
  } catch (error) {
    // Pushgateway 주소·클라이언트 설정 오류는 실행 실패(1)가 아니라 설정 오류(2)다(계획 §5.3).
    throw new UsageError(`Pushgateway 설정이 틀렸다: ${error instanceof Error ? error.message : 'unknown'}`);
  }
  const writer = new PushgatewayWriter({
    baseUrl: options.pushgateway,
    // 공용 외부 호출 클라이언트를 쓴다(ASVS 15.3.2, V-T31 ③). 어댑터는 전체 URL을 만들고, 여기서 경로만 넘긴다.
    fetch: async (url, init) => {
      const response = await http.request({ method: 'PUT', path: new URL(url).pathname, headers: init.headers, body: init.body });
      return { ok: response.ok, status: response.status };
    },
  });

  if (options.source === 'waf') {
    const bucket = env.PEAKET_WAF_LOG_BUCKET ?? '';
    if (!bucket) {
      log('error', {}, 'PEAKET_WAF_LOG_BUCKET이 없다');
      return 2;
    }
    const prefix = env.PEAKET_WAF_LOG_PREFIX ?? '';
    const region = env.PEAKET_WAF_LOG_REGION || 'ap-northeast-2';
    const store = new S3WafLogStore({ client: new S3Client({ region }), bucket });
    const outcome = await scanWafLogs({
      source: new S3WafLogSource({ store, prefix }),
      rules,
      push: (source, samples) => writer.push(source, samples),
      nowMs: options.nowMs,
    });
    log(outcome.exitCode === 0 ? 'info' : 'error', { source: 'waf', result: outcome.result }, 'WAF 로그 스캔 결과');
    if (outcome.exitCode === 0) return 0;
    if (outcome.exitCode === 2) return 2;
    return 1;
  }

  const regionsText = env.PEAKET_CLOUDTRAIL_REGIONS;
  if (!regionsText) {
    log('error', {}, 'PEAKET_CLOUDTRAIL_REGIONS가 없다');
    return 2;
  }
  const regions = regionsText
    .split(',')
    .map((region) => region.trim())
    .filter((region) => region.length > 0);
  if (regions.length === 0) {
    log('error', {}, 'PEAKET_CLOUDTRAIL_REGIONS가 비었다');
    return 2;
  }
  const clients = Object.fromEntries(
    regions.map((region) => [region, new CloudTrailSdkClient(new CloudTrailClient({ region }))]),
  );
  const outcome = await scanCloudTrail({
    source: new CloudTrailLookupSource({ clients }),
    rules,
    push: (source, samples) => writer.push(source, samples),
    nowMs: options.nowMs,
  });
  log(outcome.exitCode === 0 ? 'info' : 'error', { source: 'cloudtrail', result: outcome.result }, 'CloudTrail 감사 스캔 결과');
  if (outcome.exitCode === 0) return 0;
  if (outcome.exitCode === 2) return 2;
  return 1;
}

async function main(): Promise<number> {
  let options: Options;
  try {
    options = parseOptions(process.argv.slice(2), process.env);
  } catch (error) {
    log('error', { err: error instanceof Error ? error.message : 'unknown' }, '보안 감사 스캔 설정이 틀렸다');
    return 2;
  }
  try {
    return await run(options, process.env);
  } catch (error) {
    // 계획 §5.3: 규칙·설정 오류는 2, 그 밖의 읽기·밀기 실패는 1이다.
    // 설정 오류의 까닭은 규칙 id·환경 값 이름·파일 경로뿐이라 로그에 남긴다. 실행 오류는 이름만 남긴다.
    const config = isConfigError(error);
    const reason = config
      ? error instanceof Error
        ? error.message
        : '설정 오류'
      : error instanceof Error
        ? error.name
        : 'unknown';
    log('error', { err: reason }, config ? '보안 감사 스캔 설정·규칙이 틀렸다' : '보안 감사 스캔이 실패했다');
    return config ? 2 : 1;
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    log('error', { err: error instanceof Error ? error.name : 'unknown' }, '보안 감사 스캔이 예기치 않게 실패했다');
    process.exit(2);
  },
);
