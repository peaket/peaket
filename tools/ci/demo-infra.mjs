#!/usr/bin/env node
// 데모 D Terraform 정적 검사기(INF-050, F-09-12, 계획 docs/review/plans/INF-050-demo-2026-12-16.md).
// Terraform을 부르지 않고 HCL을 읽는다. 검사 대상: infra/stacks/demo/ 또는 --root가 가리키는 스택 폴더.
// 지키는 것: TTL 태그·정리 막힘 금지·AWS Budgets 50·80·100% 이메일(주소는 저장소 밖)·단일 노드 k3s와
// 컨테이너 데이터 서비스(관리형 EKS·Aurora·MSK·ElastiCache 금지)·IMDSv2·암호화 gp3 루트 볼륨·80/443만 공개.
// 쓰는 법: node tools/ci/demo-infra.mjs [--root <폴더>] [--json] [--check]
// 끝 코드: 0 통과, 1 위반, 2 인자·읽기 오류.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const REQUIRED_FILES = [
  'versions.tf',
  'backend.tf',
  'providers.tf',
  'variables.tf',
  'locals.tf',
  'network.tf',
  'main.tf',
  'budgets.tf',
  'outputs.tf',
  'lock-policy.json',
  'terraform.tfvars.example',
  '.gitignore',
  'README.md',
];

const EXPECTED_POLICY = {
  terraform: '1.16.2',
  hosts: ['registry.terraform.io'],
  platforms: ['linux_amd64'],
  providers: [{ source: 'registry.terraform.io/hashicorp/aws', version: '6.74.0' }],
};

const TAG_KEYS = ['Project', 'Environment', 'ManagedBy', 'Owner', 'peaket-portfolio', 'ttl'];
const FORBIDDEN_RESOURCES = [
  'aws_eks_cluster',
  'aws_eks_node_group',
  'aws_rds_cluster',
  'aws_rds_cluster_instance',
  'aws_db_instance',
  'aws_msk_cluster',
  'aws_msk_configuration',
  'aws_elasticache_replication_group',
  'aws_elasticache_cluster',
  'aws_elasticache_serverless_cache',
];
const REQUIRED_OUTPUTS = ['ttl_expires_at', 'public_ip', 'demo_url'];
const ALLOWED_EMAIL = /@(?:example\.com|example\.test|(?:[a-z0-9-]+\.)*peaket\.example)$/i;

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

function headerOf(src, from, to) {
  const lines = src.slice(from, to).split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() !== '') return lines[i].trim();
  }
  return '';
}

function blocksIn(src, masked, from = 0, to = masked.length) {
  const result = [];
  const stack = [];
  let headerStart = from;
  for (let i = from; i < to; i += 1) {
    const ch = masked[i];
    if (ch === '{') {
      stack.push(i);
      if (stack.length === 1) {
        result.push({ header: headerOf(src, headerStart, i), headerStart, open: i });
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

function parseFile(text) {
  const masked = maskSource(text);
  return blocksIn(text, masked).map((block) => ({ ...block, ...parseHeader(block.header) }));
}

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

function attr(text, name) {
  const pattern = new RegExp(`(?:^|\\n)\\s*${escapeRegExp(name)}\\s*=\\s*([^\\n]*)`);
  const match = text.match(pattern);
  if (!match) return null;
  return match[1].trim().replace(/,$/, '');
}

function attrString(text, name) {
  const value = attr(text, name);
  if (value === null) return null;
  const quoted = value.match(/^"([^"]*)"$/);
  return quoted ? quoted[1] : value;
}

function attrNumber(text, name) {
  const value = attr(text, name);
  if (value === null) return null;
  const number = Number(value.replace(/^"|"$/g, ''));
  return Number.isFinite(number) ? number : null;
}

function nestedBlocks(block) {
  const body = block.body ?? '';
  return blocksIn(body, maskSource(body)).map((nested) => ({ ...nested, ...parseHeader(nested.header) }));
}

function childBody(block, kind, type) {
  const child = nestedBlocks(block).find(
    (nested) => nested.kind === kind && (type === undefined || nested.labels[0] === type),
  );
  return child ? child.body : null;
}

function readText(path) {
  try {
    return { value: readFileSync(path, 'utf8') };
  } catch {
    return { value: null };
  }
}

function readJson(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return { error: error.message };
  }
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function resolveStackDir(root) {
  const nested = join(root, 'infra', 'stacks', 'demo');
  if (existsSync(nested) && statSync(nested).isDirectory()) return nested;
  return root;
}

/**
 * 데모 D 스택을 정적으로 검사한다.
 * @returns {{ok: boolean, findings: Array<{rule: string, file: string, message: string}>}}
 */
export function checkDemo({ root = process.cwd() } = {}) {
  const findings = [];
  const stackDir = resolveStackDir(resolve(root));
  if (!existsSync(stackDir) || !statSync(stackDir).isDirectory()) {
    const error = new Error(`스택 폴더가 없다: ${stackDir}`);
    error.code = 'ENOENT';
    throw error;
  }
  const add = (rule, file, message) => findings.push({ rule, file, message });

  // 필수 파일
  for (const file of REQUIRED_FILES) {
    if (!existsSync(join(stackDir, file))) add('STACK-MISSING', file, '필수 파일이 없다');
  }

  const names = readdirSync(stackDir).filter((name) => name.endsWith('.tf'));
  const files = names.map((name) => {
    const text = readText(join(stackDir, name)).value ?? '';
    return { name, text, blocks: parseFile(text) };
  });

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
    const bounds = [...requiredVersion.matchAll(/(>=|~>|=)\s*(\d+)\.(\d+)/g)].map((match) => [Number(match[2]), Number(match[3])]);
    const below = bounds.filter(([major, minor]) => major < 1 || (major === 1 && minor < 11));
    if (bounds.length === 0) add('TF-VERSION', 'versions.tf', `하한을 읽지 못했다: ${requiredVersion}`);
    else if (below.length > 0) add('TF-VERSION', 'versions.tf', `1.11 아래를 허용한다: ${requiredVersion}`);
  }

  const declaredProviders = new Map();
  const terraformBlocks = files.flatMap((file) => file.blocks.filter((block) => block.kind === 'terraform'));
  for (const block of terraformBlocks) {
    const requiredBody = childBody(block, 'required_providers');
    if (!requiredBody) continue;
    for (const entry of blocksIn(requiredBody, maskSource(requiredBody))) {
      const name = entry.header.match(/^([A-Za-z0-9_-]+)\s*=$/)?.[1];
      if (!name) continue;
      declaredProviders.set(name, { source: attrString(entry.body, 'source'), version: attrString(entry.body, 'version') });
    }
  }
  if (declaredProviders.size === 0) add('PROVIDER-VERSION', 'versions.tf', 'required_providers 선언을 읽지 못했다');
  for (const [name, provider] of declaredProviders) {
    if (!provider.source || !provider.source.startsWith('registry.terraform.io/hashicorp/')) {
      add('PROVIDER-SOURCE', 'versions.tf', `${name}의 출처가 registry.terraform.io/hashicorp/가 아니다`);
    }
    if (!provider.version || !/^\d+\.\d+\.\d+$/.test(provider.version)) {
      add('PROVIDER-VERSION', 'versions.tf', `${name}의 판이 정확한 값이 아니다: ${provider.version}`);
      continue;
    }
    const expected = EXPECTED_POLICY.providers.find((entry) => entry.source === provider.source);
    if (expected && expected.version !== provider.version) {
      add('PROVIDER-VERSION', 'versions.tf', `${name}의 판(${provider.version})이 규칙(${expected.version})과 다르다`);
    }
  }
  for (const expected of EXPECTED_POLICY.providers) {
    const name = expected.source.split('/').pop();
    if (!declaredProviders.has(name)) add('PROVIDER-VERSION', 'versions.tf', `${name} 제공자 선언이 없다`);
  }
  if (policy) {
    if (policy.terraform !== EXPECTED_POLICY.terraform) add('LOCK-POLICY', 'lock-policy.json', `terraform이 ${EXPECTED_POLICY.terraform}이 아니다`);
    if (!deepEqual(policy.hosts, EXPECTED_POLICY.hosts)) add('LOCK-POLICY', 'lock-policy.json', 'hosts가 규칙과 다르다');
    if (!deepEqual(policy.platforms, EXPECTED_POLICY.platforms)) add('LOCK-POLICY', 'lock-policy.json', 'platforms가 linux_amd64 하나가 아니다');
    const expectedProviders = [...EXPECTED_POLICY.providers].sort((a, b) => a.source.localeCompare(b.source));
    const policyProviders = [...(policy.providers ?? [])].sort((a, b) => a.source.localeCompare(b.source));
    if (!deepEqual(policyProviders, expectedProviders)) add('LOCK-POLICY', 'lock-policy.json', 'providers가 aws 6.74.0과 다르다');
  }

  // 잠금 파일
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
      if (attrString(block.body, 'version') !== expected.version) add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}의 판이 ${expected.version}이 아니다`);
      if (attrString(block.body, 'constraints') !== expected.version) add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}의 제약이 ${expected.version}이 아니다`);
      const hashes = [...(block.body.matchAll(/"((?:h1|zh):[^"]+)"/g))].map((match) => match[1]);
      if (hashes.filter((hash) => hash.startsWith('h1:')).length < 1) add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}에 h1 해시가 없다`);
      if (hashes.filter((hash) => hash.startsWith('zh:')).length > 1) add('LOCK-FILE', '.terraform.lock.hcl', `${expected.source}에 zh 해시가 하나를 넘는다`);
    }
  }

  // 상태 백엔드
  let backendFound = false;
  for (const file of files) {
    for (const block of file.blocks.filter((entry) => entry.kind === 'terraform')) {
      const backend = nestedBlocks(block).find((nested) => nested.kind === 'backend');
      if (!backend) continue;
      backendFound = true;
      if (backend.labels[0] !== 's3') add('BACKEND', file.name, 'backend가 s3가 아니다');
      if (attr(backend.body, 'use_lockfile') !== 'true') add('BACKEND', file.name, 'use_lockfile = true가 없다');
      if (attr(backend.body, 'encrypt') !== 'true') add('BACKEND', file.name, 'encrypt = true가 없다');
      const key = attrString(backend.body, 'key');
      if (!key || !key.startsWith('demo/')) add('BACKEND', file.name, 'key가 demo/ 아래가 아니다');
      if (attr(backend.body, 'dynamodb_table') !== null) add('BACKEND', file.name, 'dynamodb_table을 쓰지 않는다');
    }
  }
  if (!backendFound) add('BACKEND', 'backend.tf', 'backend "s3" 블록이 없다');

  // 기본 태그·TTL
  const providerBlocks = selectBlocks(files, 'provider', 'aws');
  const defaultTagBodies = providerBlocks.map((block) => childBody(block, 'default_tags')).filter((body) => body !== null);
  if (defaultTagBodies.length === 0) add('TAG-DEFAULT', 'providers.tf', 'provider "aws"의 default_tags가 없다');
  const localsBodies = files.flatMap((file) => file.blocks.filter((block) => block.kind === 'locals')).map((block) => block.body);
  const tagText = [...defaultTagBodies, ...localsBodies].join('\n');
  for (const key of TAG_KEYS) {
    const pattern = new RegExp(`(?:^|[\\s{])"?${key}"?\\s*=`, 'm');
    if (!pattern.test(tagText)) add('TAG-DEFAULT', 'providers.tf', `default_tags에 ${key} 태그가 없다`);
  }
  if (!/Environment\s*=\s*"demo"/.test(tagText)) add('TAG-DEFAULT', 'locals.tf', 'Environment 태그 값이 demo가 아니다');
  if (!/"peaket-portfolio"\s*=\s*"true"/.test(tagText)) add('TAG-DEFAULT', 'locals.tf', 'peaket-portfolio 정리 표지가 true가 아니다');
  if (!/ttl\s*=\s*local\.ttl_expires_at/.test(tagText)) add('TAG-DEFAULT', 'locals.tf', 'ttl 태그가 local.ttl_expires_at이 아니다');

  const ttlVariable = selectBlocks(files, 'variable').find((block) => block.labels[0] === 'ttl_hours');
  if (!ttlVariable) {
    add('TAG-TTL', 'variables.tf', 'variable "ttl_hours"가 없다');
  } else {
    if (attrNumber(ttlVariable.body, 'default') !== 6) add('TAG-TTL', 'variables.tf', 'ttl_hours 기본값이 6이 아니다');
    if (!/var\.ttl_hours\s*<=\s*6/.test(ttlVariable.body)) add('TAG-TTL', 'variables.tf', 'ttl_hours 상한이 6시간이 아니다');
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

  // 정리를 막는 설정
  for (const file of files) {
    const code = stripComments(file.text);
    if (/prevent_destroy/.test(code) || /deletion_protection\s*=\s*true/.test(code)) {
      add('LIFECYCLE-LOCK', file.name, 'prevent_destroy·deletion_protection = true는 TTL 정리를 막는다');
    }
  }

  // 예산 50·80·100%와 이메일 변수(주소는 저장소 밖)
  const budgets = selectBlocks(files, 'resource', 'aws_budgets_budget');
  const budget = budgets.find((block) => block.labels[1] === 'demo');
  if (!budget) {
    add('BUDGET', 'budgets.tf', 'aws_budgets_budget "demo"가 없다');
  } else {
    if (attrString(budget.body, 'budget_type') !== 'COST') add('BUDGET', 'budgets.tf', 'budget_type이 COST가 아니다');
    if (attrString(budget.body, 'time_unit') !== 'MONTHLY') add('BUDGET', 'budgets.tf', 'time_unit이 MONTHLY가 아니다');
    const limit = attr(budget.body, 'limit_amount') ?? '';
    if (!/var\.budget_limit_usd/.test(limit)) add('BUDGET', 'budgets.tf', 'limit_amount가 var.budget_limit_usd가 아니다');
    const costFilter = nestedBlocks(budget).find((child) => child.kind === 'cost_filter');
    if (!costFilter || !/user:peaket-portfolio\$true/.test(costFilter.body)) {
      add('BUDGET', 'budgets.tf', '예산에 peaket-portfolio 태그 필터가 없다');
    }
    const notifications = nestedBlocks(budget)
      .filter((child) => child.kind === 'notification')
      .map((child) => ({
        threshold: attrNumber(child.body, 'threshold'),
        thresholdType: attrString(child.body, 'threshold_type'),
        type: attrString(child.body, 'notification_type'),
        subscribers: attr(child.body, 'subscriber_email_addresses') ?? '',
      }));
    for (const threshold of [50, 80, 100]) {
      const hit = notifications.find(
        (entry) => entry.threshold === threshold && entry.thresholdType === 'PERCENTAGE' && entry.type === 'ACTUAL' && /var\.budget_alert_emails/.test(entry.subscribers),
      );
      if (!hit) add('BUDGET', 'budgets.tf', `예산에 ${threshold}% 실제 지출 이메일 경보(var.budget_alert_emails)가 없다`);
    }
  }
  const alertEmails = selectBlocks(files, 'variable').find((block) => block.labels[0] === 'budget_alert_emails');
  if (!alertEmails) add('BUDGET', 'variables.tf', 'variable "budget_alert_emails"가 없다');
  else if (attr(alertEmails.body, 'default') !== null) add('BUDGET', 'variables.tf', 'budget_alert_emails에 기본값을 두지 않는다(실제 주소는 terraform.tfvars에만)');

  // 실제 이메일 리터럴 금지(예약 도메인 예시만 허용)
  for (const name of [...names, 'terraform.tfvars.example']) {
    const text = readText(join(stackDir, name)).value;
    if (text === null) continue;
    const code = name.endsWith('.tf') ? stripComments(text) : text;
    for (const match of code.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      if (!ALLOWED_EMAIL.test(match[0])) add('EMAIL-LITERAL', name, `실제 이메일로 보이는 값이 있다: ${match[0]}`);
    }
  }

  // 구성: 단일 노드 k3s와 컨테이너 데이터 서비스(관리형 서비스 금지)
  for (const type of FORBIDDEN_RESOURCES) {
    for (const block of selectBlocks(files, 'resource', type)) {
      add('COMPOSITION', block.file, `${type}는 데모 D 구성(단일 노드 k3s·컨테이너 데이터 서비스) 밖이다`);
    }
  }
  const instances = selectBlocks(files, 'resource', 'aws_instance');
  if (instances.length !== 1) add('COMPOSITION', 'main.tf', `aws_instance가 ${instances.length}개다(단일 노드 k3s 하나)`);
  const instanceType = selectBlocks(files, 'variable').find((block) => block.labels[0] === 'instance_type');
  if (!instanceType || !attrString(instanceType.body, 'default')) add('COMPOSITION', 'variables.tf', 'instance_type 기본값이 없다');
  if (instances.length === 1) {
    const body = instances[0].body;
    if (!/get\.k3s\.io/.test(body)) add('COMPOSITION', 'main.tf', 'k3s 설치 user_data가 없다');
    if (!selectBlocks(files, 'resource', 'aws_eip_association').length) add('COMPOSITION', 'main.tf', '탄력적 IPv4 연결이 없다');
    const imds = childBody(instances[0], 'metadata_options');
    if (imds === null) add('IMDS', 'main.tf', 'metadata_options가 없다');
    else {
      if (attrString(imds, 'http_endpoint') !== 'enabled') add('IMDS', 'main.tf', 'metadata_options http_endpoint가 enabled가 아니다');
      if (attrString(imds, 'http_tokens') !== 'required') add('IMDS', 'main.tf', 'IMDSv2(http_tokens = "required")가 아니다');
    }
    const root = childBody(instances[0], 'root_block_device');
    if (root === null) add('ROOT-VOLUME', 'main.tf', 'root_block_device가 없다');
    else {
      if (attrString(root, 'encrypted') !== 'true') add('ROOT-VOLUME', 'main.tf', '루트 볼륨이 암호화되지 않았다');
      if (attrString(root, 'volume_type') !== 'gp3') add('ROOT-VOLUME', 'main.tf', '루트 볼륨이 gp3가 아니다');
      if (attrString(root, 'delete_on_termination') !== 'true') add('ROOT-VOLUME', 'main.tf', '루트 볼륨 delete_on_termination이 true가 아니다');
    }
  }

  // 보안 그룹: 80·443만 공개
  const groups = selectBlocks(files, 'resource', 'aws_security_group');
  let httpsRule = false;
  for (const group of groups) {
    for (const ingress of nestedBlocks(group).filter((child) => child.kind === 'ingress')) {
      const from = attrNumber(ingress.body, 'from_port');
      const to = attrNumber(ingress.body, 'to_port');
      if (![80, 443].includes(from) || from !== to || attrString(ingress.body, 'protocol') !== 'tcp') {
        add('SG-ALLOWLIST', group.file, `${group.labels[1] ?? '보안 그룹'}이 80·443 밖의 포트(${from}-${to})를 연다`);
      }
      if (from === 443 && to === 443) httpsRule = true;
    }
  }
  if (groups.length === 0) add('SG-ALLOWLIST', 'network.tf', '데모 보안 그룹이 없다');
  else if (!httpsRule) add('SG-ALLOWLIST', 'network.tf', '443 HTTPS 허용 규칙이 없다');

  // 비밀 리터럴
  const secretPatterns = [/aws_access_key_id\s*=/, /aws_secret_access_key\s*=/, /secret_key\s*=\s*"/, /access_key\s*=\s*"/, /password\s*=\s*"/, /token\s*=\s*"/];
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

  // 출력
  const outputs = new Set(selectBlocks(files, 'output').map((block) => block.labels[0]));
  for (const name of REQUIRED_OUTPUTS) if (!outputs.has(name)) add('OUTPUTS', 'outputs.tf', `output ${name}이 없다`);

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
    console.log('사용법: node tools/ci/demo-infra.mjs [--root <스택 폴더>] [--json] [--check]');
    return 0;
  }
  let result;
  try {
    result = checkDemo({ root: options.root });
  } catch (error) {
    if (error.code === 'ENOENT') {
      const findings = [{ rule: 'IO', file: options.root, message: error.message }];
      if (options.json) console.log(JSON.stringify({ ok: false, findings }));
      else console.error(`막음: IO: ${options.root}: ${error.message}`);
      return 2;
    }
    throw error;
  }
  if (options.json) console.log(JSON.stringify(result));
  else if (result.ok) console.log('통과: 데모 D 스택 정적 검사');
  else for (const finding of result.findings) console.log(`막음: ${finding.rule}: ${finding.file}: ${finding.message}`);
  return result.ok ? 0 : 1;
}

const isMain = process.argv[1] && basename(process.argv[1]) === 'demo-infra.mjs';
if (isMain) {
  process.exit(main(process.argv.slice(2)));
}
