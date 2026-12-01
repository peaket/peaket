#!/usr/bin/env node
// 스테이징 스택 정리(docs/devops.md §11 '측정 자원 TTL', D-T16, 계획 §3.3).
// 기본은 드라이런이다. `--yes`와 환경 값 `PEAKET_STAGING_CONFIRM=destroy`가 둘 다 있어야 `terraform destroy`를 부른다.
// TTL 전에는 거절하고, destroy 뒤 `peaket-portfolio` 태그가 남은 자원을 세어 하나라도 있으면 끝 코드 1이다.
// AWS 호출은 주입한 `listTagged`가 하고, 이 파일에는 AWS SDK를 넣지 않는다.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIRM_ENV = 'PEAKET_STAGING_CONFIRM';
const DEFAULT_TTL_HOURS = 6;
const TTL_TAG_KEY = 'peaket-portfolio';
const TTL_TAG_VALUE = 'true';

function toDate(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label}이 날짜가 아니다`);
  return date;
}

/**
 * 정리 계획을 세운다.
 * - `expiresAt`이 있으면 스택의 `ttl_expires_at` 출력을 쓴다.
 * - 없으면 `now` + `ttlHours`(기본 6시간)로 계산한다.
 */
export function teardownPlan({ root, now = new Date(), ttlHours = DEFAULT_TTL_HOURS, expiresAt } = {}) {
  if (!root) throw new Error('root가 필요하다');
  const nowDate = toDate(now, 'now');
  let expires;
  if (expiresAt !== undefined && expiresAt !== null && `${expiresAt}`.trim() !== '') {
    expires = toDate(expiresAt, 'expiresAt');
  } else {
    const hours = Number(ttlHours);
    if (!Number.isFinite(hours) || hours <= 0) throw new Error('ttlHours가 틀렸다');
    expires = new Date(nowDate.getTime() + hours * 60 * 60 * 1000);
  }

  const stackDir = resolve(root);
  return {
    root: stackDir,
    now: nowDate.toISOString(),
    expiresAt: expires.toISOString(),
    expired: nowDate.getTime() >= expires.getTime(),
    command: ['terraform', `-chdir=${stackDir}`, 'destroy', '-auto-approve', '-input=false'],
  };
}

/**
 * 계획을 실행한다. `run`과 `listTagged`는 주입한다(이 파일은 AWS·Terraform을 직접 부르지 않는다).
 * `confirm`이 `destroy`가 아니면 아무것도 부르지 않는다.
 */
export function runTeardown({ plan, run, listTagged, confirm } = {}) {
  if (!plan) throw new Error('plan이 필요하다');
  if (typeof run !== 'function') throw new Error('run을 주입해야 한다');
  if (!plan.expired) return { destroyed: false, leftovers: [], reason: 'TTL_NOT_EXPIRED' };
  if (confirm !== 'destroy') return { destroyed: false, leftovers: [], reason: 'CONFIRM_REQUIRED' };

  let result;
  try {
    result = run(plan.command);
  } catch (error) {
    return { destroyed: false, leftovers: [], reason: 'DESTROY_FAILED', error: error.message };
  }
  if (!result || result.status !== 0) {
    return { destroyed: false, leftovers: [], reason: 'DESTROY_FAILED' };
  }

  let leftovers = [];
  if (typeof listTagged === 'function') {
    leftovers = listTagged({ tagKey: TTL_TAG_KEY, tagValue: TTL_TAG_VALUE }) ?? [];
  }
  return {
    destroyed: true,
    leftovers,
    reason: leftovers.length === 0 ? 'OK' : 'LEFTOVERS',
  };
}

/** `aws resourcegroupstaggingapi get-resources`로 남은 자원을 센다(CLI에서만 쓴다). */
export function listTaggedViaCli() {
  const out = spawnSync(
    'aws',
    [
      'resourcegroupstaggingapi',
      'get-resources',
      '--tag-filters',
      `Key=${TTL_TAG_KEY},Values=${TTL_TAG_VALUE}`,
      '--output',
      'json',
    ],
    { encoding: 'utf8' },
  );
  if (out.status !== 0) {
    throw new Error(`남은 자원을 세지 못했다: ${out.stderr || out.error?.message || 'aws CLI 오류'}`);
  }
  const parsed = JSON.parse(out.stdout);
  return (parsed.ResourceTagMappingList ?? []).map((entry) => entry.ResourceARN);
}

function readExpiresAt(root) {
  const out = spawnSync('terraform', [`-chdir=${root}`, 'output', '-raw', 'ttl_expires_at'], {
    encoding: 'utf8',
  });
  if (out.status !== 0) return null;
  const value = (out.stdout ?? '').trim();
  return value === '' ? null : value;
}

function parseArgs(argv) {
  const args = { root: '.', now: new Date(), ttlHours: DEFAULT_TTL_HOURS, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--yes') args.yes = true;
    else if (arg === '--dry-run') args.yes = false;
    else if (arg === '--root') args.root = argv[++i];
    else if (arg === '--now') args.now = new Date(argv[++i]);
    else if (arg === '--ttl-hours') args.ttlHours = Number(argv[++i]);
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`모르는 인자다: ${arg}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (args.help) {
      console.log('사용법: node scripts/teardown.mjs [--root <스택 폴더>] [--now <ISO 시각>] [--ttl-hours 6] [--yes]');
      console.log(`실행하려면 --yes와 환경 값 ${CONFIRM_ENV}=destroy가 둘 다 필요하다.`);
      return 0;
    }
  } catch (error) {
    console.error(error.message);
    return 2;
  }

  const root = resolve(args.root);
  const read = readExpiresAt(root);
  const fromOutput = read !== null;
  const plan = teardownPlan({
    root,
    now: args.now,
    ttlHours: args.ttlHours,
    expiresAt: fromOutput ? read : undefined,
  });

  const confirmed = process.env[CONFIRM_ENV] === 'destroy';
  if (!args.yes || !confirmed) {
    console.log(`드라이런: TTL 만료 ${plan.expiresAt}(지금 ${plan.now})`);
    if (!fromOutput) console.log('참고: `terraform output ttl_expires_at`을 읽지 못해 --now·--ttl-hours로 계산했다.');
    console.log(plan.command.join(' '));
    if (!args.yes) console.log(`실행하려면 --yes와 ${CONFIRM_ENV}=destroy를 준다.`);
    else console.log(`실행하려면 환경 값 ${CONFIRM_ENV}=destroy를 준다.`);
    return 0;
  }

  if (!fromOutput) {
    console.error('TTL 만료 시각을 스택 출력에서 읽지 못해 실행하지 않는다(먼저 apply한다).');
    return 2;
  }

  const run = (command) =>
    spawnSync(command[0], command.slice(1), { stdio: 'inherit', env: process.env });
  let result;
  try {
    result = runTeardown({
      plan,
      run,
      listTagged: () => {
        try {
          return listTaggedViaCli();
        } catch (error) {
          // 세지 못하면 남은 자원이 있는 것으로 본다(보수적).
          return [{ arn: `check-failed: ${error.message}` }];
        }
      },
      confirm: 'destroy',
    });
  } catch (error) {
    console.error(error.message);
    return 2;
  }

  console.log(JSON.stringify(result, null, 2));
  return result.reason === 'OK' ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  process.exit(main());
}
