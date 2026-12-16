#!/usr/bin/env node
// 스테이징 Terraform 정적 검사기(F-09-1 계획 §5·§3.8). Terraform을 부르지 않고 HCL을 읽는다.
// 검사 대상: `infra/stacks/staging/`(기본) 또는 `--root`가 가리키는 스택 폴더. `--root`가 저장소 뿌리면
// 그 아래 `infra/stacks/staging`을 본다. 규칙 ID와 뜻은 계획 §5에 있다.
// 판·제공자·태그·MSK·브로커 수·예산처럼 계획이 값을 정한 자리는 EXPECTED_POLICY 같은 기대값과 견주고,
// 그 밖에는 블록·속성의 모양만 본다. 시험은 tools/ci/staging-infra.test.mjs에 있다.
//
// 쓰는 법: node tools/ci/staging-infra.mjs [--root <폴더>] [--json] [--check]
// 끝 코드: 0 통과, 1 위반, 2 인자·읽기 오류.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const REQUIRED_FILES = [
  'versions.tf',
  'backend.tf',
  'providers.tf',
  'variables.tf',
  'locals.tf',
  'outputs.tf',
  'budgets.tf',
  'msk.tf',
  'network.tf',
  'edge.tf',
  'dns.tf',
  'cert-manager.tf',
  'lock-policy.json',
  '.gitignore',
  'README.md',
  'scripts/teardown.mjs',
];

/**
 * 검사기가 기대하는 정책 값. lock-policy.json을 그대로 읽기만 하면 정책이 바뀌어도 통과하므로,
 * 고정한 이 기대값과 함께 견준다(다르면 LOCK-POLICY·PROVIDER-VERSION 위반).
 * 판을 올릴 때는 계획 §5와 정본 문서를 먼저 고치고 이 표를 따라 고친다.
 */
const EXPECTED_POLICY = {
  terraform: '1.16.2',
  hosts: ['registry.terraform.io'],
  platforms: ['linux_amd64'],
  providers: [
    { source: 'registry.terraform.io/hashicorp/aws', version: '6.74.0' },
    { source: 'registry.terraform.io/hashicorp/helm', version: '3.3.0' },
  ],
};

// default_tags에 있어야 하는 태그 이름(계획 §5)
const TAG_KEYS = ['Project', 'Environment', 'ManagedBy', 'Owner', 'peaket-portfolio', 'ttl'];

// MSK 설정에 적혀야 하는 항목과 값(무손실·자동 토픽 생성 금지·복제 3·min.insync 2)
const MSK_PROPERTIES = [
  'unclean.leader.election.enable',
  'auto.create.topics.enable',
  'default.replication.factor',
  'min.insync.replicas',
];
const MSK_EXPECTED = {
  'unclean.leader.election.enable': 'false',
  'auto.create.topics.enable': 'false',
  'default.replication.factor': '3',
  'min.insync.replicas': '2',
};

/** 문자열·히어도큐먼트·주석을 공백으로 바꾼 같은 길이의 문자열. 중괄호 균형을 셀 때 쓴다. */
function maskSource(src) {
  return scanSource(src, false);
}

/** 주석만 지우고 문자열은 남긴다(값을 보는 규칙에 쓴다). */
function stripComments(src) {
  return scanSource(src, true);
}

function scanSource(src, keepStrings) {
  const out = src.split('');
  let i = 0;
  const blank = (from, to) => {
    if (keepStrings) return;
    for (let k = from; k < to && k < out.length; k += 1) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '#' || (ch === '/' && next === '/')) {
      let end = src.indexOf('\n', i);
      if (end === -1) end = src.length;
      for (let k = i; k < end; k += 1) out[k] = ' ';
      i = end;
    } else if (ch === '/' && next === '*') {
      let end = src.indexOf('*/', i + 2);
      end = end === -1 ? src.length : end + 2;
      for (let k = i; k < end; k += 1) if (out[k] !== '\n') out[k] = ' ';
      i = end;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '"') {
          j += 1;
          break;
        }
        if (src[j] === '\n') break;
        j += 1;
      }
      blank(i, j);
      i = j;
    } else if (ch === '<' && next === '<') {
      let j = i + 2;
      if (src[j] === '-') j += 1;
      const tagStart = j;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j += 1;
      const tag = src.slice(tagStart, j);
      if (!tag) {
        i += 1;
        continue;
      }
      blank(i, j);
      i = j;
      while (i < src.length) {
        let lineEnd = src.indexOf('\n', i);
        if (lineEnd === -1) lineEnd = src.length;
        const line = src.slice(i, lineEnd);
        blank(i, lineEnd);
        if (line.trim() === tag) {
          i = lineEnd;
          break;
        }
        i = lineEnd + 1;
      }
    } else {
      i += 1;
    }
  }
  return out.join('');
}

/** 블록 헤더는 `{` 바로 앞의 마지막 줄이다(앞선 속성 줄·주석 줄은 헤더가 아니다). */
function headerOf(src, from, to) {
  const lines = src.slice(from, to).split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() !== '') return lines[i].trim();
  }
  return '';
}

/** [from,to) 안의 최상위 블록(header·body·경계)을 돌려준다. brace 균형은 maskSource 결과로 센다. */
function blocksIn(src, masked, from = 0, to = masked.length) {
  const result = [];
  const stack = [];
  let headerStart = from;
  for (let i = from; i < to; i += 1) {
    const ch = masked[i];
    if (ch === '{') {
      stack.push(i);
      if (stack.length === 1) {
        result.push({
          header: headerOf(src, headerStart, i),
          headerStart,
          open: i,
        });
      }
    } else if (ch === '}') {
      if (stack.length === 0) continue;
      stack.pop();
      if (stack.length === 0) {
        const block = result[result.length - 1];
        if (block) {
          block.body = src.slice(block.open + 1, i);
          block.close = i;
        }
        headerStart = i + 1;
      }
    }
  }
  return result;
}

function parseHeader(header) {
  const match = header.match(/^([A-Za-z_][\w-]*)\s*((?:"[^"]*"\s*)*)$/s);
  if (!match) return null;
  return {
    kind: match[1],
    labels: [...match[2].matchAll(/"([^"]*)"/g)].map((entry) => entry[1]),
  };
}

/** HCL 전체 해석기가 아니다. 주석·문자열을 가린 사본으로 최상위 블록의 머리와 본문만 잘라 낸다. */
function parseFile(text) {
  const masked = maskSource(text);
  return blocksIn(text, masked).map((block) => ({ ...block, ...parseHeader(block.header) }));
}

/** 특정 종류(와 이름)의 블록을 모두 고른다. `locals`처럼 이름이 없는 블록은 labels가 비어 있다. */
function selectBlocks(files, kind, type, name) {
  const found = [];
  for (const file of files) {
    for (const block of file.blocks) {
      if (!block.kind || block.kind !== kind) continue;
      if (type !== undefined && block.labels[0] !== type) continue;
      if (name !== undefined && block.labels[1] !== name) continue;
      found.push({ ...block, file: file.name });
    }
  }
  return found;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 블록 본문에서 `이름 = 값` 한 줄을 읽는다. 여러 줄짜리 값은 첫 줄만 돌려주고, 없으면 null이다. */
function attr(text, name) {
  const pattern = new RegExp(`(?:^|\\n)\\s*${escapeRegExp(name)}\\s*=\\s*([^\\n]*)`);
  const match = text.match(pattern);
  if (!match) return null;
  return match[1].trim().replace(/,$/, '');
}

/** `attr`의 값에서 따옴표를 벗긴다(따옴표가 없으면 쓴 그대로) */
function attrString(text, name) {
  const value = attr(text, name);
  if (value === null) return null;
  const quoted = value.match(/^"([^"]*)"$/);
  return quoted ? quoted[1] : value;
}

/** `attr`의 값을 수로 읽는다. 수가 아니면 null이다(문자열 `"6"`도 6으로 본다) */
function attrNumber(text, name) {
  const value = attr(text, name);
  if (value === null) return null;
  const number = Number(value.replace(/^"|"$/g, ''));
  return Number.isFinite(number) ? number : null;
}

function nestedBlocks(block) {
  const body = block.body ?? '';
  const masked = maskSource(body);
  return blocksIn(body, masked).map((nested) => ({ ...nested, ...parseHeader(nested.header) }));
}

function childBody(block, kind, type) {
  const child = nestedBlocks(block).find(
    (nested) => nested.kind === kind && (type === undefined || nested.labels[0] === type),
  );
  return child ? child.body : null;
}

function readJson(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return { error: error.message };
  }
}

function readText(path) {
  try {
    return { value: readFileSync(path, 'utf8') };
  } catch {
    return { value: null };
  }
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 저장소 뿌리를 주면 그 아래 스테이징 스택을, 스택 폴더를 주면 그 폴더를 쓴다 */
function resolveStackDir(root) {
  const nested = join(root, 'infra', 'stacks', 'staging');
  if (existsSync(nested) && statSync(nested).isDirectory()) return nested;
  return root;
}

/**
 * 스테이징 스택을 정적으로 검사한다.
 * @returns {{ok: boolean, findings: Array<{rule: string, file: string, message: string}>}}
 */
export function checkStaging({ root = process.cwd() } = {}) {
  const findings = [];
  const stackDir = resolveStackDir(resolve(root));
  if (!existsSync(stackDir) || !statSync(stackDir).isDirectory()) {
    const error = new Error(`스택 폴더가 없다: ${stackDir}`);
    error.code = 'ENOENT';
    throw error;
  }

  const add = (rule, file, message) => findings.push({ rule, file, message });

  // 필수 파일
  const missing = REQUIRED_FILES.filter((file) => !existsSync(join(stackDir, file)));
  for (const file of missing) add('STACK-MISSING', file, '필수 파일이 없다');

  const names = readdirSync(stackDir).filter((name) => name.endsWith('.tf'));
  const files = names.map((name) => {
    const text = readText(join(stackDir, name)).value ?? '';
    return { name, text, blocks: parseFile(text) };
  });
  const textOf = (name) => files.find((file) => file.name === name)?.text ?? '';

  // 판·제공자·잠금 정책
  const policyRead = readJson(join(stackDir, 'lock-policy.json'));
  const policy = policyRead.value ?? null;
  if (policyRead.error) add('LOCK-POLICY', 'lock-policy.json', `읽지 못했다: ${policyRead.error}`);

  const requiredVersion = (() => {
    for (const file of files) {
      const match = file.text.match(/required_version\s*=\s*"([^"]+)"/);
      if (match) return match[1];
    }
    return null;
  })();
  if (!requiredVersion) {
    add('TF-VERSION', 'versions.tf', 'required_version이 없다');
  } else {
    const bounds = [...requiredVersion.matchAll(/(>=|~>|=)\s*(\d+)\.(\d+)/g)].map((match) => [
      Number(match[2]),
      Number(match[3]),
    ]);
    const below = bounds.filter(([major, minor]) => major < 1 || (major === 1 && minor < 11));
    if (bounds.length === 0) add('TF-VERSION', 'versions.tf', `하한을 읽지 못했다: ${requiredVersion}`);
    else if (below.length > 0) {
      add('TF-VERSION', 'versions.tf', `1.11 아래를 허용한다: ${requiredVersion}`);
    }
  }

  // required_providers
  const declaredProviders = new Map();
  const terraformBlocks = files.flatMap((file) => file.blocks.filter((block) => block.kind === 'terraform'));
  for (const block of terraformBlocks) {
    const requiredBody = childBody(block, 'required_providers');
    if (!requiredBody) continue;
    const masked = maskSource(requiredBody);
    for (const entry of blocksIn(requiredBody, masked)) {
      const name = entry.header.match(/^([A-Za-z0-9_-]+)\s*=$/)?.[1];
      if (!name) continue;
      declaredProviders.set(name, {
        source: attrString(entry.body, 'source'),
        version: attrString(entry.body, 'version'),
      });
    }
  }
  if (declaredProviders.size === 0) {
    add('PROVIDER-VERSION', 'versions.tf', 'required_providers 선언을 읽지 못했다');
  }
  for (const [name, provider] of declaredProviders) {
    if (!provider.source || !provider.source.startsWith('registry.terraform.io/hashicorp/')) {
      add('PROVIDER-SOURCE', 'versions.tf', `${name}의 출처가 registry.terraform.io/hashicorp/가 아니다`);
    }
    if (!provider.version || !/^\d+\.\d+\.\d+$/.test(provider.version)) {
      add('PROVIDER-VERSION', 'versions.tf', `${name}의 판이 정확한 값이 아니다: ${provider.version}`);
      continue;
    }
    const policyProvider = policy?.providers?.find((entry) => entry.source === provider.source);
    if (policyProvider && policyProvider.version !== provider.version) {
      add(
        'PROVIDER-VERSION',
        'versions.tf',
        `${name}의 판(${provider.version})이 lock-policy.json(${policyProvider.version})과 다르다`,
      );
    }
  }
  for (const expected of EXPECTED_POLICY.providers) {
    const name = expected.source.split('/').pop();
    if (!declaredProviders.has(name)) {
      add('PROVIDER-VERSION', 'versions.tf', `${name} 제공자 선언이 없다`);
    }
  }

  if (policy) {
    const policyProblems = [];
    if (policy.terraform !== EXPECTED_POLICY.terraform) {
      policyProblems.push(`terraform이 ${EXPECTED_POLICY.terraform}이 아니다`);
    }
    if (!deepEqual(policy.hosts, EXPECTED_POLICY.hosts)) policyProblems.push('hosts가 규칙과 다르다');
    if (!deepEqual(policy.platforms, EXPECTED_POLICY.platforms)) {
      policyProblems.push('platforms가 linux_amd64 하나가 아니다');
    }
    const policyProviders = [...(policy.providers ?? [])].sort((a, b) => a.source.localeCompare(b.source));
    const expectedProviders = [...EXPECTED_POLICY.providers].sort((a, b) => a.source.localeCompare(b.source));
    if (!deepEqual(policyProviders, expectedProviders)) {
      policyProblems.push('providers가 aws 6.74.0·helm 3.3.0과 다르다');
    }
    for (const problem of policyProblems) add('LOCK-POLICY', 'lock-policy.json', problem);
  }

  // 잠금 파일: 판·제약이 정책과 같고, h1이 하나 이상, zh는 플랫폼 수(1)를 넘지 않는다.
  // Terraform 1.16.2의 레지스트리 잠금은 서명 체크섬 파일의 모든 플랫폼 zh를 담고,
  // 파일시스템 미러로 만든 잠금은 h1만 담는다. 그래서 'zh 정확히 하나'가 아니라 'zh 하나 이하'를 본다.
  const lockText = readText(join(stackDir, '.terraform.lock.hcl')).value;
  if (lockText === null) {
    add('LOCK-FILE', '.terraform.lock.hcl', '잠금 파일이 없다');
  } else {
    const lockBlocks = parseFile(lockText).filter((block) => block.kind === 'provider');
    for (const expected of EXPECTED_POLICY.providers) {
      const block = lockBlocks.find((entry) => entry.labels[0] === expected.source);
      if (!block) {
        add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source} 항목이 없다`);
        continue;
      }
      const version = attrString(block.body, 'version');
      const constraints = attrString(block.body, 'constraints');
      if (version !== expected.version) {
        add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}의 판이 ${expected.version}이 아니다`);
      }
      if (constraints !== expected.version) {
        add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}의 제약이 ${expected.version}이 아니다`);
      }
      const hashes = [...(block.body.matchAll(/"((?:h1|zh):[^"]+)"/g))].map((match) => match[1]);
      const h1Count = hashes.filter((hash) => hash.startsWith('h1:')).length;
      const zhCount = hashes.filter((hash) => hash.startsWith('zh:')).length;
      if (h1Count < 1) add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}에 h1 해시가 없다`);
      if (zhCount > 1) {
        add(
          'LOCK-FILE',
          '.terraform.lock.hcl',
          `${expected.source}에 zh 해시가 ${zhCount}개다(플랫폼 하나만 담아야 한다)`,
        );
      }
    }
  }

  // 상태 백엔드
  const backendFiles = files.filter((file) => file.blocks.some((block) => block.kind === 'terraform'));
  let backendFound = false;
  for (const file of backendFiles) {
    for (const block of file.blocks.filter((entry) => entry.kind === 'terraform')) {
      const backend = nestedBlocks(block).find((nested) => nested.kind === 'backend');
      if (!backend) continue;
      backendFound = true;
      if (backend.labels[0] !== 's3') add('BACKEND', file.name, 'backend가 s3가 아니다');
      if (attr(backend.body, 'use_lockfile') !== 'true') {
        add('BACKEND', file.name, 'use_lockfile = true가 없다');
      }
      if (attr(backend.body, 'encrypt') !== 'true') add('BACKEND', file.name, 'encrypt = true가 없다');
      const key = attrString(backend.body, 'key');
      if (!key || !key.startsWith('staging/')) add('BACKEND', file.name, 'key가 staging/ 아래가 아니다');
      if (attr(backend.body, 'dynamodb_table') !== null) {
        add('BACKEND', file.name, 'dynamodb_table을 쓰지 않는다(폐기 예정)');
      }
    }
  }
  if (!backendFound) add('BACKEND', 'backend.tf', 'backend "s3" 블록이 없다');

  // 태그(default_tags·common_tags)와 TTL
  const providerBlocks = selectBlocks(files, 'provider', 'aws');
  const defaultTagBodies = providerBlocks
    .map((block) => childBody(block, 'default_tags'))
    .filter((body) => body !== null);
  if (defaultTagBodies.length === 0) {
    add('TAG-DEFAULT', 'providers.tf', 'provider "aws"의 default_tags가 없다');
  }
  const localsBodies = files
    .flatMap((file) => file.blocks.filter((block) => block.kind === 'locals'))
    .map((block) => block.body);
  const tagText = [...defaultTagBodies, ...localsBodies].join('\n');
  for (const key of TAG_KEYS) {
    const pattern = new RegExp(`(?:^|[\\s{])"?${key}"?\\s*=`, 'm');
    if (!pattern.test(tagText)) add('TAG-DEFAULT', 'providers.tf', `default_tags에 ${key} 태그가 없다`);
  }

  const ttlVariable = selectBlocks(files, 'variable').find((block) => block.labels[0] === 'ttl_hours');
  if (!ttlVariable) {
    add('TAG-TTL', 'variables.tf', 'variable "ttl_hours"가 없다');
  } else if (attrNumber(ttlVariable.body, 'default') !== 6) {
    add('TAG-TTL', 'variables.tf', 'ttl_hours 기본값이 6이 아니다');
  }
  const ttlExpression = files.find((file) => /ttl_expires_at\s*=/.test(file.text));
  if (!ttlExpression) {
    add('TAG-TTL', 'locals.tf', 'ttl_expires_at을 만들지 않는다');
  } else {
    const line = ttlExpression.text.match(/ttl_expires_at\s*=\s*([^\n]+)/)?.[1] ?? '';
    if (!/timeadd\(\s*timestamp\(\s*\)/.test(line) || !/var\.ttl_hours/.test(line)) {
      add('TAG-TTL', 'locals.tf', 'ttl이 timeadd(timestamp(), var.ttl_hours)가 아니다');
    }
  }

  // 삭제를 막는 설정
  for (const file of files) {
    const code = stripComments(file.text);
    if (/prevent_destroy/.test(code) || /deletion_protection\s*=\s*true/.test(code)) {
      add('LIFECYCLE-LOCK', file.name, 'prevent_destroy·deletion_protection = true는 TTL 정리를 막는다');
    }
  }

  // 예산
  const budgets = selectBlocks(files, 'resource', 'aws_budgets_budget');
  const amounts = budgets.map((block) => attrString(block.body, 'limit_amount'));
  if (!amounts.includes('50') || !amounts.includes('100')) {
    add('BUDGET', 'budgets.tf', '50달러·100달러 예산 두 개가 아니다');
  }
  for (const block of budgets) {
    const amount = attrString(block.body, 'limit_amount');
    const children = nestedBlocks(block);
    const notifications = children
      .filter((child) => child.kind === 'notification')
      .map((child) => ({
        type: attrString(child.body, 'notification_type'),
        threshold: attrNumber(child.body, 'threshold'),
        thresholdType: attrString(child.body, 'threshold_type'),
      }));
    const actual80 = notifications.some(
      (entry) => entry.type === 'ACTUAL' && entry.threshold === 80 && entry.thresholdType === 'PERCENTAGE',
    );
    const forecast100 = notifications.some(
      (entry) => entry.type === 'FORECASTED' && entry.threshold === 100 && entry.thresholdType === 'PERCENTAGE',
    );
    if (!actual80 || !forecast100) {
      add('BUDGET', 'budgets.tf', `${amount}달러 예산에 80% 실제·100% 예측 알림이 없다`);
    }
    if (amount === '50') {
      const costFilter = children.find((child) => child.kind === 'cost_filter');
      if (!costFilter || !/user:peaket-portfolio\$true/.test(costFilter.body)) {
        add('BUDGET', 'budgets.tf', '50달러 예산에 peaket-portfolio 태그 필터가 없다');
      }
    }
  }

  // MSK 설정
  const mskConfigs = selectBlocks(files, 'resource', 'aws_msk_configuration');
  const configRule = { trading: 'MSK-CONFIG-TRADING', telemetry: 'MSK-CONFIG-TELEMETRY' };
  for (const [name, rule] of Object.entries(configRule)) {
    const config = mskConfigs.find((block) => block.labels[1] === name);
    if (!config) {
      add(rule, 'msk.tf', `aws_msk_configuration "${name}"이 없다`);
      continue;
    }
    for (const property of MSK_PROPERTIES) {
      const pattern = new RegExp(
        `(?:^|\\n)\\s*${escapeRegExp(property)}\\s*=\\s*([^\\s#]+)`,
      );
      const value = config.body.match(pattern)?.[1]?.trim() ?? null;
      if (value !== MSK_EXPECTED[property]) {
        add(rule, 'msk.tf', `${name} 설정의 ${property}가 ${MSK_EXPECTED[property]}가 아니다`);
      }
    }
  }

  const mskClusters = selectBlocks(files, 'resource', 'aws_msk_cluster');
  const clusterNames = ['trading', 'telemetry', 'observability'];
  const expectedBrokers = { trading: 6, telemetry: 3, observability: 3 };
  for (const name of clusterNames) {
    const cluster = mskClusters.find((block) => block.labels[1] === name);
    if (!cluster) {
      add('MSK-BROKERS', 'msk.tf', `aws_msk_cluster "${name}"이 없다`);
      continue;
    }
    if (attrNumber(cluster.body, 'number_of_broker_nodes') !== expectedBrokers[name]) {
      add('MSK-BROKERS', 'msk.tf', `${name}의 브로커 수가 ${expectedBrokers[name]}이 아니다`);
    }
    if (/unauthenticated\s*=\s*true/.test(cluster.body)) {
      add('MSK-AUTH', 'msk.tf', `${name}에 unauthenticated = true가 있다`);
    }
    const auth = childBody(cluster, 'client_authentication');
    if (auth === null) {
      add('MSK-AUTH', 'msk.tf', `${name}에 client_authentication이 없다`);
    } else {
      const maskedAuth = maskSource(auth);
      const saslBlock = blocksIn(auth, maskedAuth).find((entry) => parseHeader(entry.header)?.kind === 'sasl');
      if (!saslBlock || !/iam\s*=\s*true/.test(saslBlock.body)) {
        add('MSK-AUTH', 'msk.tf', `${name}에 sasl { iam = true }가 없다`);
      }
    }
    // 제공자 6.x는 `encryption_info { encryption_in_transit { ... } }`를 쓴다. 시험 나무는 평평한 꼴이라 둘 다 받는다.
    let transit = childBody(cluster, 'encryption_in_transit');
    if (transit === null) {
      const encryptionInfo = childBody(cluster, 'encryption_info');
      if (encryptionInfo !== null) transit = childBody({ body: encryptionInfo }, 'encryption_in_transit');
    }
    if (transit === null || attrString(transit, 'client_broker') !== 'TLS') {
      add('MSK-AUTH', 'msk.tf', `${name}의 client_broker가 TLS가 아니다`);
    }
  }
  const observability = mskClusters.find((block) => block.labels[1] === 'observability');
  if (observability && /configuration_info/.test(observability.body)) {
    add('MSK-OBSERVABILITY', 'msk.tf', '관측 전용 클러스터에 configuration_info가 붙었다');
  }

  // NLB 셋
  const loadBalancers = selectBlocks(files, 'resource', 'aws_lb');
  const expectedLbs = {
    fan: { internal: 'true', subnets: 'private' },
    ops: { internal: 'true', subnets: 'private' },
    scanner: { internal: 'false', subnets: 'public' },
  };
  for (const [name, expected] of Object.entries(expectedLbs)) {
    const lb = loadBalancers.find((block) => block.labels[1] === name);
    if (!lb) {
      add('NLB', 'network.tf', `aws_lb "${name}"이 없다`);
      continue;
    }
    if (attrString(lb.body, 'load_balancer_type') !== 'network') {
      add('NLB', 'network.tf', `${name}이 network 타입이 아니다`);
    }
    if (attr(lb.body, 'internal') !== expected.internal) {
      add('NLB', 'network.tf', `${name}의 internal이 ${expected.internal}이 아니다`);
    }
    if (attr(lb.body, 'enable_cross_zone_load_balancing') !== 'true') {
      add('NLB', 'network.tf', `${name}에 교차 영역 분산이 없다`);
    }
    if (attr(lb.body, 'enable_zonal_shift') !== 'true') {
      add('NLB', 'network.tf', `${name}에 영역 빼기가 없다`);
    }
    const subnets = attr(lb.body, 'subnets') ?? '';
    if (expected.subnets === 'private' && !/private_subnet_ids/.test(subnets)) {
      add('NLB', 'network.tf', `${name}이 사설 서브넷을 쓰지 않는다`);
    }
    if (expected.subnets === 'public' && !/public_subnet_ids/.test(subnets)) {
      add('NLB', 'network.tf', `${name}이 공개 서브넷을 쓰지 않는다`);
    }
  }

  // 보안 그룹 허용 목록
  const ingress = selectBlocks(files, 'resource', 'aws_vpc_security_group_ingress_rule');
  for (const rule of ingress) {
    const groupRef = attr(rule.body, 'security_group_id') ?? '';
    const group = groupRef.match(/aws_security_group\.([A-Za-z0-9_-]+)\.id/)?.[1] ?? null;
    const fromPort = attrNumber(rule.body, 'from_port');
    const toPort = attrNumber(rule.body, 'to_port');
    const cidr = attrString(rule.body, 'cidr_ipv4') ?? attrString(rule.body, 'cidr_ipv6') ?? '';
    const privateGroup = group === 'nlb_fan' || group === 'nlb_ops';
    if (fromPort !== 443 || toPort !== 443) {
      add('SG-ALLOWLIST', 'network.tf', `${group ?? '알 수 없는 그룹'}이 443 밖의 포트(${fromPort}-${toPort})를 연다`);
    }
    if (privateGroup && (cidr === '0.0.0.0/0' || cidr === '::/0')) {
      add('SG-ALLOWLIST', 'network.tf', `사설 ${group} NLB가 인터넷 전체에 열려 있다`);
    }
  }
  if (ingress.length === 0) add('SG-ALLOWLIST', 'network.tf', 'NLB 보안 그룹 허용 규칙이 없다');

  // 엣지
  const vpcOrigins = selectBlocks(files, 'resource', 'aws_cloudfront_vpc_origin');
  if (vpcOrigins.length === 0) {
    add('EDGE', 'edge.tf', 'CloudFront VPC 원본이 없다');
  } else {
    for (const origin of vpcOrigins) {
      if (!/origin_protocol_policy\s*=\s*"https-only"/.test(origin.body)) {
        add('EDGE', 'edge.tf', 'VPC 원본이 https-only가 아니다');
      }
      if (!/origin_ssl_protocols/.test(origin.body) || !/TLSv1\.2/.test(origin.body)) {
        add('EDGE', 'edge.tf', 'VPC 원본 TLS가 1.2 이상이 아니다');
      }
    }
  }
  const distributions = selectBlocks(files, 'resource', 'aws_cloudfront_distribution');
  if (distributions.length === 0) add('EDGE', 'edge.tf', 'CloudFront 배포가 없다');
  for (const distribution of distributions) {
    if (!/aliases\s*=\s*\[[^\]]*var\.domain_name/.test(distribution.body)) {
      add('EDGE', 'edge.tf', '배포 별칭에 var.domain_name이 없다');
    }
    const certificate = childBody(distribution, 'viewer_certificate');
    if (certificate === null) {
      add('EDGE', 'edge.tf', 'viewer_certificate가 없다');
    } else {
      if (attrString(certificate, 'minimum_protocol_version') !== 'TLSv1.2_2021') {
        add('EDGE', 'edge.tf', '최소 TLS가 TLSv1.2_2021이 아니다');
      }
      if (attrString(certificate, 'ssl_support_method') !== 'sni-only') {
        add('EDGE', 'edge.tf', 'ssl_support_method가 sni-only가 아니다');
      }
    }
    if (!/vpc_origin_config/.test(distribution.body)) {
      add('EDGE', 'edge.tf', '배포 원본에 vpc_origin_config가 없다');
    }
    const behavior = childBody(distribution, 'default_cache_behavior');
    if (behavior === null || !/aws_cloudfront_response_headers_policy\./.test(behavior)) {
      add('EDGE', 'edge.tf', '기본 캐시 동작에 응답 헤더 정책이 없다');
    }
  }
  const responseHeaders = selectBlocks(files, 'resource', 'aws_cloudfront_response_headers_policy');
  if (responseHeaders.length === 0) {
    add('EDGE', 'edge.tf', '응답 헤더 정책이 없다');
  } else {
    const headerText = responseHeaders.map((block) => block.body).join('\n');
    if (!/strict_transport_security[\s\S]*access_control_max_age_sec\s*=\s*31536000/.test(headerText)) {
      add('EDGE', 'edge.tf', 'HSTS max-age가 31536000이 아니다');
    }
    if (!/include_subdomains\s*=\s*true/.test(headerText)) {
      add('EDGE', 'edge.tf', 'HSTS에 includeSubdomains가 없다');
    }
    if (!/content_type_options/.test(headerText)) {
      add('EDGE', 'edge.tf', 'X-Content-Type-Options(nosniff) 정책이 없다');
    }
  }

  // DNS·ACM
  const certificateBlock = selectBlocks(files, 'resource', 'aws_acm_certificate')[0] ?? null;
  if (!certificateBlock) {
    add('DNS-ACM', 'dns.tf', 'aws_acm_certificate가 없다');
  } else {
    if (attrString(certificateBlock.body, 'provider') !== 'aws.us_east_1') {
      add('DNS-ACM', 'dns.tf', 'ACM 인증서가 us_east_1 별칭 제공자에서 만들어지지 않는다');
    }
    if (attrString(certificateBlock.body, 'validation_method') !== 'DNS') {
      add('DNS-ACM', 'dns.tf', 'ACM 검증 방식이 DNS가 아니다');
    }
  }
  if (selectBlocks(files, 'resource', 'aws_acm_certificate_validation').length === 0) {
    add('DNS-ACM', 'dns.tf', 'aws_acm_certificate_validation이 없다');
  }
  const aliasRecords = selectBlocks(files, 'resource', 'aws_route53_record').filter((block) =>
    /alias\s*\{[\s\S]*aws_cloudfront_distribution\./.test(block.body),
  );
  if (aliasRecords.length === 0) {
    add('DNS-ACM', 'dns.tf', 'CloudFront를 가리키는 Route 53 별칭 레코드가 없다');
  }

  // cert-manager
  const certManagerText = stripComments(textOf('cert-manager.tf'));
  if (!/pods\.eks\.amazonaws\.com/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'Pod Identity 신뢰 정책(pods.eks.amazonaws.com)이 없다');
  }
  if (!/sts:AssumeRole/.test(certManagerText) || !/sts:TagSession/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', '신뢰 정책의 sts:AssumeRole·sts:TagSession이 없다');
  }
  if (!/route53:ChangeResourceRecordSets/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'route53:ChangeResourceRecordSets 권한이 없다');
  }
  if (!/arn:aws:route53:::hostedzone\/\$\{var\.hosted_zone_id\}/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'ChangeResourceRecordSets가 호스팅 영역 하나로 좁혀지지 않았다');
  }
  if (!/route53:GetChange/.test(certManagerText) || !/arn:aws:route53:::change\/\*/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'route53:GetChange가 change/*로 좁혀지지 않았다');
  }
  if (/route53:\*/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'route53:* 와일드카드 권한이 있다');
  }
  if (/resources\s*=\s*\[\s*"\*"\s*\]/.test(certManagerText)) {
    add('CERT-MANAGER', 'cert-manager.tf', 'Resource "*"가 있다');
  }
  const podIdentity = selectBlocks(files, 'resource', 'aws_eks_pod_identity_association')[0] ?? null;
  if (!podIdentity) {
    add('CERT-MANAGER', 'cert-manager.tf', 'aws_eks_pod_identity_association이 없다');
  } else {
    if (attrString(podIdentity.body, 'namespace') !== 'cert-manager') {
      add('CERT-MANAGER', 'cert-manager.tf', 'Pod Identity 네임스페이스가 cert-manager가 아니다');
    }
    if (attrString(podIdentity.body, 'service_account') !== 'cert-manager') {
      add('CERT-MANAGER', 'cert-manager.tf', 'Pod Identity 서비스 계정이 cert-manager가 아니다');
    }
  }
  const helmRelease = selectBlocks(files, 'resource', 'helm_release')[0] ?? null;
  if (!helmRelease) {
    add('CERT-MANAGER', 'cert-manager.tf', 'helm_release가 없다');
  } else {
    if (attrString(helmRelease.body, 'chart') !== 'cert-manager') {
      add('CERT-MANAGER', 'cert-manager.tf', '차트가 cert-manager가 아니다');
    }
    if (attrString(helmRelease.body, 'version') !== 'v1.21.3') {
      add('CERT-MANAGER', 'cert-manager.tf', '차트 판이 v1.21.3이 아니다');
    }
    if (!/crds\.enabled[\s\S]*value\s*=\s*"true"/.test(helmRelease.body)) {
      add('CERT-MANAGER', 'cert-manager.tf', 'crds.enabled = true가 없다');
    }
  }

  // 비밀 literal
  const secretPatterns = [
    /aws_access_key_id\s*=/,
    /aws_secret_access_key\s*=/,
    /secret_key\s*=\s*"/,
    /access_key\s*=\s*"/,
    /password\s*=\s*"/,
    /token\s*=\s*"/,
  ];
  for (const file of files) {
    const code = stripComments(file.text);
    for (const pattern of secretPatterns) {
      if (pattern.test(code)) add('SECRETS', file.name, '자격 증명 literal로 보이는 값이 있다');
    }
  }

  // .gitignore
  const gitignore = readText(join(stackDir, '.gitignore')).value ?? '';
  if (!/^\.terraform\/?$/m.test(gitignore)) add('GITIGNORE', '.gitignore', '.terraform/를 막지 않는다');
  if (!/^\*\.tfstate\b/m.test(gitignore)) add('GITIGNORE', '.gitignore', '*.tfstate를 막지 않는다');
  if (!/^\*\.tfvars$/m.test(gitignore)) add('GITIGNORE', '.gitignore', '*.tfvars를 막지 않는다');

  // 정리 스크립트
  const teardown = readText(join(stackDir, 'scripts', 'teardown.mjs')).value;
  if (teardown === null) {
    add('TEARDOWN', 'scripts/teardown.mjs', '정리 스크립트가 없다');
  } else {
    if (!/--yes/.test(teardown)) add('TEARDOWN', 'scripts/teardown.mjs', '--yes 가드가 없다');
    if (!/PEAKET_STAGING_CONFIRM/.test(teardown)) {
      add('TEARDOWN', 'scripts/teardown.mjs', 'PEAKET_STAGING_CONFIRM 가드가 없다');
    }
    if (!/destroy/.test(teardown)) add('TEARDOWN', 'scripts/teardown.mjs', 'destroy를 부르지 않는다');
  }

  return { ok: findings.length === 0, findings };
}

function parseArgs(argv) {
  const options = { root: '.', json: false, check: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') options.root = argv[++i];
    else if (arg === '--json') options.json = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`모르는 인자다: ${arg}`);
  }
  return options;
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (options.help) {
    console.log('사용법: node tools/ci/staging-infra.mjs [--root <스택 폴더>] [--json] [--check]');
    return 0;
  }

  let result;
  try {
    result = checkStaging({ root: options.root });
  } catch (error) {
    if (error.code === 'ENOENT') {
      const findings = [{ rule: 'IO', file: options.root, message: error.message }];
      if (options.json) console.log(JSON.stringify({ ok: false, findings }));
      else console.error(`막음: IO: ${options.root}: ${error.message}`);
      return 2;
    }
    throw error;
  }

  if (options.json) {
    console.log(JSON.stringify(result));
  } else if (result.ok) {
    console.log('통과: 스테이징 스택 정적 검사');
  } else {
    for (const finding of result.findings) {
      console.log(`막음: ${finding.rule}: ${finding.file}: ${finding.message}`);
    }
  }
  return result.ok ? 0 : 1;
}

const isMain = process.argv[1] && basename(process.argv[1]) === 'staging-infra.mjs';
if (isMain) {
  process.exit(main(process.argv.slice(2)));
}

