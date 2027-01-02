#!/usr/bin/env node
// 플랫폼 보안 설정 정적 검사(기능 F-09-4, 계획 docs/review/plans/F-09-4.md §3.5·§5).
// 정본: docs/infra.md §4.1·§9, docs/devops.md §8.3·§9.4·D-T30·D-T37, docs/security/secrets-and-keys.md,
// docs/security/asvs/delivery.md 3.4.1·3.4.3·3.4.4·3.4.6·13.3.4, docs/features/search.md SR-T11 ②.
// 결제 KMS 키(가상계좌 키·라벨 키 pay의 주체와 purpose)는 docs/features/payment.md P-T78 ⑦·§6 '필드 암호화', ADR-0428 결정 7(F-09-9 HOT-146).
// 실제 AWS·Terraform을 부르지 않는다. 계획 JSON·HCL·CI 워크플로와 저장소 코드만 읽는다.
// 쓰는 법: node tools/ci/platform-security.mjs <kms|iam|edge|secrets|t3|all> [--root <폴더>]
//   kms·iam·edge는 계획 JSON을, secrets는 DB 비밀 교체를, t3는 배포 직전 준비(PgBouncer·KMS·MSK·엣지·런북)를 본다.
//   all은 여기에 HCL, iac-check 워크플로, 엣지 쓰기 함수(edge-flag-writer) 검사까지 더한다.
// 위반은 `막음: <파일>: <규칙>: <설명>` 한 줄로 표준 출력에 찍는다.
// 끝 코드: 0 통과, 1 위반, 2 인자·계획·정본 읽기 오류.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { CSP } from '../../packages/config/headers/security-headers.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { root: { type: 'string', default: '.' } },
});
const command = positionals[0];
const ROOT = resolve(values.root);
// 검사는 이 목록에 '막음: …' 줄을 쌓는다. 내보내는 check* 함수는 자기가 더한 수를 돌려주고 all은 이어서 부른다.
const errors = [];

class LoadError extends Error {}

const fail = (file, rule, message) => errors.push(`막음: ${file}: ${rule}: ${message}`);
const readText = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const readPlan = (rel) => {
  try {
    return JSON.parse(readText(rel));
  } catch (error) {
    throw new LoadError(`${rel}을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
  }
};
const snake = (name) => name.replace(/-/g, '_');

const DISTRIBUTIONS = {
  www: ['www.peaket.example'],
  queue: ['queue.peaket.example'],
  'queue-files': ['queue-files.peaket.example'],
  api: ['api.peaket.example'],
  partner: ['partner.peaket.example', 'partner-api.peaket.example'],
  console: ['console.peaket.example', 'ops-api.peaket.example'],
  scanner: ['scanner.peaket.example'],
  developers: ['developers.peaket.example', 'peaket.example'],
};
const CONSOLE_HOSTS = ['console.peaket.example', 'ops-api.peaket.example'];
const KMS_KEYS = {
  'admin-totp': { spec: 'SYMMETRIC_DEFAULT', usage: 'ENCRYPT_DECRYPT', multi: true, rotation: 365, manual: null },
  'virtual-account': { spec: 'SYMMETRIC_DEFAULT', usage: 'ENCRYPT_DECRYPT', multi: true, rotation: 365, manual: null },
  'admin-password-pepper': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: 730 },
  'ci-hmac': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: null },
  'pid-hmac': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: null },
  'analytics-pseudonym': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: false, rotation: null, manual: 365 },
  'inv-ref-key-device': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: null },
  'inv-ref-key-contact': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: null },
  'inv-ref-key-pay': { spec: 'HMAC_256', usage: 'GENERATE_VERIFY_MAC', multi: true, rotation: null, manual: null },
  'shuffle-seed': { spec: 'SYMMETRIC_DEFAULT', usage: 'ENCRYPT_DECRYPT', multi: false, rotation: null, manual: null },
};

/** 키 계획의 권한 이름(infra/modules/kms/main.tf action_names와 같다). generateDataKey는 봉투 암호화(가상계좌 키·admin-totp 키, ADR-0428 결정 7·보강) */
const PRINCIPAL_KINDS = ['encrypt', 'decrypt', 'generateMac', 'verifyMac', 'generateDataKey'];
const PAYMENT_DOC = 'docs/features/payment.md';
const IDENTITY_DOC = 'docs/features/identity.md';

/** docs/features/payment.md §6 '필드 암호화'의 가상계좌 암호화 컨텍스트 purpose. 읽지 못하면 null */
function canonVaPurpose() {
  let doc;
  try {
    doc = readText(PAYMENT_DOC);
  } catch {
    return null;
  }
  const line = doc.split('\n').find((l) => l.includes('**필드 암호화**'));
  return (line && /\{paymentId, purpose: ([a-z0-9-]+)\}/.exec(line)?.[1]) ?? null;
}

/** docs/features/identity.md §6 '시드 봉투 암호화'의 admin-totp 암호화 컨텍스트 purpose. 읽지 못하면 null */
function canonTotpPurpose() {
  let doc;
  try {
    doc = readText(IDENTITY_DOC);
  } catch {
    return null;
  }
  const line = doc.split('\n').find((l) => l.includes('`totp_seed_enc`') && l.includes('GenerateDataKey'));
  return (line && /\{purpose: "([a-z0-9-]+)", accountId\}/.exec(line)?.[1]) ?? null;
}

const sameList = (actual, expected) => JSON.stringify(actual ?? []) === JSON.stringify(expected);

/**
 * 결제 KMS 키(P-T78 ⑦, ADR-0428 결정 7, docs/security/asvs/payment.md 13.3.2). 가상계좌 키는 payment-svc만 GenerateDataKey·Decrypt하고(봉투 암호화라 Encrypt 주체 없음)
 * 키 정책 조건의 purpose가 payment.md 값이다. 라벨 키 pay는 payment-svc만 GenerateMac한다. 정본을 읽지 못하면 대조할 수 없으므로 막는다
 */
function checkPaymentKmsKeys(planPath, byName) {
  const va = byName.get('virtual-account');
  if (va) {
    if (!sameList(va.principals?.generateDataKey, ['payment-svc'])) fail(planPath, 'P-T78 ⑦', 'virtual-account GenerateDataKey 주체가 payment-svc 하나가 아니다');
    if (!sameList(va.principals?.decrypt, ['payment-svc'])) fail(planPath, 'P-T78 ⑦', 'virtual-account Decrypt 주체가 payment-svc 하나가 아니다');
    for (const kind of ['encrypt', 'generateMac', 'verifyMac']) {
      if ((va.principals?.[kind] ?? []).length > 0) fail(planPath, 'P-T78 ⑦', `virtual-account에 ${kind} 주체가 있다(봉투 암호화는 GenerateDataKey·Decrypt만)`);
    }
    const purpose = canonVaPurpose();
    if (purpose === null) fail(PAYMENT_DOC, 'P-T78 ⑦', "'필드 암호화'의 {paymentId, purpose: …}를 읽지 못해 virtual-account 키 정책의 purpose를 대조하지 못했다");
    else if (va.encryptionContext !== purpose) fail(planPath, 'P-T78 ⑦', `virtual-account 키 정책의 purpose가 ${PAYMENT_DOC} §6 값이 아니다`);
  }
  // payment-svc는 다른 키로 데이터 키를 만들거나 풀지 않는다
  for (const [name, key] of byName) {
    if (name === 'virtual-account') continue;
    for (const kind of ['generateDataKey', 'decrypt']) {
      if ((key.principals?.[kind] ?? []).includes('payment-svc')) fail(planPath, 'P-T78 ⑦', `payment-svc가 ${name} 키의 ${kind} 주체다`);
    }
  }
  const pay = byName.get('inv-ref-key-pay');
  if (pay) {
    if (!sameList(pay.principals?.generateMac, ['payment-svc'])) fail(planPath, 'P-T78 ⑦', 'inv-ref-key-pay GenerateMac 주체가 payment-svc 하나가 아니다');
    for (const kind of ['encrypt', 'decrypt', 'verifyMac', 'generateDataKey']) {
      if ((pay.principals?.[kind] ?? []).length > 0) fail(planPath, 'P-T78 ⑦', `inv-ref-key-pay에 ${kind} 주체가 있다`);
    }
  }
}

/**
 * admin-totp KMS 키(F-09-9-kms, ADR-0195 결정 1·2·4, ADR-0428 보강, docs/security/asvs/auth.md 13.3.2).
 * 이 키는 결제 가상계좌 키와 별개이고 identity-svc만 GenerateDataKey·Decrypt하며 Encrypt·GenerateMac·VerifyMac 주체가 없다.
 * 키 정책 조건의 purpose는 identity.md §6 값이고, identity-svc는 결제 키에 어떤 권한도 받지 않는다. 정본을 읽지 못하면 막는다
 */
function checkAdminTotpKmsKey(planPath, byName) {
  const admin = byName.get('admin-totp');
  if (admin) {
    if (!sameList(admin.principals?.generateDataKey, ['identity-svc'])) {
      fail(planPath, 'F-09-9 KMS', 'admin-totp 키의 GenerateDataKey 주체가 identity-svc 하나가 아니다(봉투 암호화는 GenerateDataKey·Decrypt만)');
    }
    if (!sameList(admin.principals?.decrypt, ['identity-svc'])) {
      fail(planPath, 'F-09-9 KMS', 'admin-totp 키의 Decrypt 주체가 identity-svc 하나가 아니다(그 키는 identity-svc 전용이다)');
    }
    for (const kind of ['encrypt', 'generateMac', 'verifyMac']) {
      if ((admin.principals?.[kind] ?? []).length > 0) {
        fail(planPath, 'F-09-9 KMS', `admin-totp 키에 ${kind} 주체가 있다(identity-svc에 GenerateDataKey·Decrypt만)`);
      }
    }
    const purpose = canonTotpPurpose();
    if (purpose === null) {
      fail(IDENTITY_DOC, 'F-09-9 KMS', "'`totp_seed_enc`'과 GenerateDataKey가 있는 줄에서 {purpose: …, accountId}를 읽지 못해 admin-totp 키 정책의 purpose를 대조하지 못했다");
    } else if (admin.encryptionContext !== purpose) {
      fail(planPath, 'F-09-9 KMS', `admin-totp 키 정책의 purpose가 ${IDENTITY_DOC} §6 값이 아니다(admin-totp는 결제 가상계좌 키와 별개다)`);
    }
  }
  // 결제 가상계좌 키는 identity-svc에 어떤 권한도 주지 않는다(admin-totp 전용 키와 분리)
  const va = byName.get('virtual-account');
  if (va) {
    for (const kind of PRINCIPAL_KINDS) {
      if ((va.principals?.[kind] ?? []).includes('identity-svc')) {
        fail(planPath, 'F-09-9 KMS', `virtual-account 키의 ${kind} 주체에 identity-svc가 있다(admin-totp 전용 키라 결제 키에 주지 않는다)`);
      }
    }
  }
}

/**
 * KMS 키 계획(infra/modules/kms/key-plan.json)을 정본과 견준다.
 * 키 종류·용도·다중 리전·교체 주기와 주체(encrypt·decrypt·generateMac·verifyMac·generateDataKey)를 보고,
 * 결제·admin-totp 키의 암호화 컨텍스트 purpose가 기능 문서와 같은지도 본다.
 * @returns {number} 이번에 더한 문제 수
 */
export function checkKms(root = ROOT) {
  const before = errors.length;
  const planPath = 'infra/modules/kms/key-plan.json';
  const plan = readPlan(planPath);
  const keys = Array.isArray(plan.keys) ? plan.keys : [];
  if (keys.length === 0) fail(planPath, 'KMS', '키가 없다');
  const byName = new Map(keys.map((key) => [key.name, key]));
  const aliases = new Set();
  for (const [name, expected] of Object.entries(KMS_KEYS)) {
    const key = byName.get(name);
    if (!key) {
      fail(planPath, 'KMS', `${name} 키가 없다`);
      continue;
    }
    if (key.alias !== `alias/peaket-${name}`) fail(planPath, 'KMS', `${name} 별칭이 정본 꼴이 아니다`);
    if (aliases.has(key.alias)) fail(planPath, 'KMS', `${name} 별칭이 겹친다`);
    aliases.add(key.alias);
    if (key.keySpec !== expected.spec) fail(planPath, 'KMS', `${name} 키 종류가 다르다`);
    if (key.keyUsage !== expected.usage) fail(planPath, 'KMS', `${name} 키 용도가 다르다`);
    if (key.multiRegion !== expected.multi) fail(planPath, 'KMS', `${name} 다중 리전 여부가 다르다`);
    if (key.rotationDays !== expected.rotation) fail(planPath, 'KMS', `${name} 자동 교체 주기가 다르다`);
    if (key.manualRotationDays !== expected.manual) fail(planPath, 'KMS', `${name} 수동 교체 주기가 다르다`);
    if (key.deletionWindowDays !== 30) fail(planPath, 'KMS', `${name} 삭제 대기가 30일이 아니다`);
    const principals = JSON.stringify(key.principals ?? {});
    if (/"\*"|arn:aws:iam::\d+:root|kms:\*/.test(principals)) fail(planPath, 'KMS', `${name} 키 정책에 와일드카드·계정 루트 주체가 있다`);
    const verifyMac = key.principals?.verifyMac ?? [];
    if (verifyMac.length > 0 && name !== 'admin-password-pepper') fail(planPath, 'KMS', `${name}에 VerifyMac 권한이 있다`);
    if (['admin-totp', 'virtual-account', 'shuffle-seed'].includes(name) && !key.encryptionContext) fail(planPath, 'KMS', `${name}에 암호화 컨텍스트가 없다`);
    const unknownKinds = Object.keys(key.principals ?? {}).filter((kind) => !PRINCIPAL_KINDS.includes(kind));
    if (unknownKinds.length > 0) fail(planPath, 'KMS', `${name}에 모르는 권한 이름이 있다: ${unknownKinds.join(', ')}`);
  }
  checkPaymentKmsKeys(planPath, byName);
  checkAdminTotpKmsKey(planPath, byName);
  const shuffle = byName.get('shuffle-seed');
  if (shuffle) {
    if (JSON.stringify(shuffle.principals?.encrypt ?? []) !== JSON.stringify(['queue-svc'])) {
      fail(planPath, '셔플', '셔플 시드 Encrypt 주체가 queue-svc 하나가 아니다');
    }
    if (JSON.stringify(shuffle.principals?.decrypt ?? []) !== JSON.stringify(['admission-ctrl'])) {
      fail(planPath, '셔플', '셔플 시드 Decrypt 주체가 admission-ctrl 하나가 아니다');
    }
    if ((shuffle.principals?.decrypt ?? []).includes('queue-svc')) {
      fail(planPath, '셔플', 'queue-svc가 셔플 시드를 풀 수 있다');
    }
  }
  const sm = plan.secretsManager ?? {};
  if (sm.rotationDays !== 30) fail(planPath, '13.3.4', '저장소 비밀 교체 주기가 30일이 아니다');
  if (sm.maintenanceWindow !== '04:00-06:00 Asia/Seoul') fail(planPath, '13.3.4', '교체 창이 정비 시간이 아니다');
  if (sm.restartWithinDays !== 30) fail(planPath, '13.3.4', '30일 안 파드 재시작 조건이 없다');
  if (JSON.stringify(sm.exclusions ?? []) !== JSON.stringify(['onsale', 'freeze'])) fail(planPath, '13.3.4', '온세일·동결 창 제외가 없다');
  return errors.length - before;
}

/**
 * MSK IAM 계획(infra/modules/msk-iam/iam-plan.json)을 본다.
 * Pod Identity 역할과 MSK 역할을 나누고, 신뢰 정책·고정 세션 이름·토픽/그룹 권한에 와일드카드가 없는지 확인한다.
 * @returns {number} 이번에 더한 문제 수
 */
export function checkIam(root = ROOT) {
  const before = errors.length;
  const planPath = 'infra/modules/msk-iam/iam-plan.json';
  const plan = readPlan(planPath);
  const workloads = Array.isArray(plan.workloads) ? plan.workloads : [];
  if (workloads.length === 0) fail(planPath, 'D-T30 ①', '워크로드가 없다');
  const podRoles = new Set();
  const mskRoles = new Set();
  for (const workload of workloads) {
    const bad = (workload.podIdentityActions ?? []).filter((action) => /^kafka-cluster:/.test(action) || action === '*');
    if (bad.length > 0) fail(planPath, 'D-T30 ①', `${workload.name} Pod Identity 역할에 MSK 권한이 있다: ${bad.join(', ')}`);
    if (!workload.mskRole) fail(planPath, 'D-T30 ②', `${workload.name} MSK 역할이 비었다`);
    if (workload.trust?.principal !== `pod-identity:${workload.podIdentityRole}`) fail(planPath, 'D-T30 ②', `${workload.name} 신뢰 주체가 다르다`);
    if (JSON.stringify(workload.trust?.actions ?? []) !== JSON.stringify(['sts:AssumeRole'])) fail(planPath, 'D-T30 ②', `${workload.name} 신뢰 동작이 AssumeRole 하나가 아니다`);
    if (/\*|arn:aws:iam::\d+:root/.test(JSON.stringify(workload.trust ?? {}))) fail(planPath, 'D-T30 ②', `${workload.name} 신뢰 정책에 와일드카드가 있다`);
    if (workload.sessionName !== `${workload.name}-{env}`) fail(planPath, 'D-T30 ②', `${workload.name} 고정 세션 이름이 다르다`);
    if (podRoles.has(workload.podIdentityRole)) fail(planPath, 'D-T30 ③', 'Pod Identity 역할이 겹친다');
    if (mskRoles.has(workload.mskRole)) fail(planPath, 'D-T30 ③', 'MSK 전용 역할이 겹친다');
    podRoles.add(workload.podIdentityRole);
    mskRoles.add(workload.mskRole);
    for (const entries of Object.values(workload.clusters ?? {})) {
      for (const entry of entries) {
        if (entry.topic === '*') fail(planPath, 'D-T30 ③', `${workload.name} 토픽 권한에 와일드카드가 있다`);
        if ((entry.actions ?? []).includes('*')) fail(planPath, 'D-T30 ③', `${workload.name} 동작 권한에 와일드카드가 있다`);
        if (entry.group === '*') fail(planPath, 'D-T30 ③', `${workload.name} 소비자 그룹에 와일드카드가 있다`);
      }
    }
  }
  // iam-plan과 key-plan의 조사용 라벨 키 별칭·판 대조
  try {
    const kms = JSON.parse(readText('infra/modules/kms/key-plan.json'));
    for (const key of plan.invRefKeys ?? []) {
      const kmsKey = (kms.keys ?? []).find((candidate) => candidate.name === `inv-ref-key-${key.label}`);
      if (!kmsKey) {
        fail(planPath, '조사용 키', `key-plan에 inv-ref-key-${key.label}이 없다`);
        continue;
      }
      if (kmsKey.alias !== key.alias) fail(planPath, '조사용 키', `${key.label} 두 계획의 별칭이 다르다`);
      if (kmsKey.version !== key.version) fail(planPath, '조사용 키', `${key.label} 두 계획의 판이 다르다`);
      if ((key.verifyMac ?? []).length > 0) fail(planPath, '조사용 키', `${key.label}에 VerifyMac 권한이 있다`);
    }
  } catch {
    // kms 계획이 없으면 kms 검사가 따로 알린다
  }
  return errors.length - before;
}

/**
 * CloudFront·WAF 계획(infra/modules/cloudfront-waf/edge-plan.json)을 본다.
 * 배포 여덟의 호스트, 웹 ACL 규칙 차례와 Bot Control, 응답 헤더(CSP·HSTS)·TLS·캐시 키·무효화 태그가 정본과 같은지 확인한다.
 * @returns {number} 이번에 더한 문제 수
 */
export function checkEdge(root = ROOT) {
  const before = errors.length;
  const planPath = 'infra/modules/cloudfront-waf/edge-plan.json';
  const plan = readPlan(planPath);
  const distributions = Array.isArray(plan.distributions) ? plan.distributions : [];
  const behaviors = (distribution) => [distribution.defaultBehavior, ...(distribution.behaviors ?? [])];

  const queueFiles = distributions.find((d) => d.name === 'queue-files');
  if (!queueFiles) fail(planPath, 'D-T37 ①', 'queue-files 배포가 없다');
  if (queueFiles?.webAcl !== null) fail(planPath, 'D-T37 ①', 'queue-files 배포에 웹 ACL이 붙었다');
  if (distributions.find((d) => d.name === 'developers')?.webAcl !== null) fail(planPath, 'D-T37 ①', '개발자 포털 배포에 웹 ACL이 붙었다');

  const withBot = (plan.webAcls ?? []).filter((acl) => acl.rules?.some((rule) => rule.id === 'bot-control'));
  if (withBot.length !== 1) {
    fail(planPath, 'D-T37 ②', `Bot Control을 쓰는 웹 ACL이 ${withBot.length}개다`);
  } else {
    const acl = withBot[0];
    const bot = acl.rules.find((rule) => rule.id === 'bot-control');
    if (acl.name !== 'screen-partner-console') fail(planPath, 'D-T37 ②', 'Bot Control이 화면·파트너·관제 ACL에 없다');
    if (bot.action !== 'count') fail(planPath, 'D-T37 ②', 'Bot Control이 세기 모드가 아니다');
    if (bot.level !== 'common') fail(planPath, 'D-T37 ②', 'Bot Control 단계가 common이 아니다');
    if (JSON.stringify(bot.scopeDown?.hosts ?? []) !== JSON.stringify(['www.peaket.example'])) fail(planPath, 'D-T37 ②', 'Bot Control 범위 축소문 호스트가 www 하나가 아니다');
    if (JSON.stringify(bot.scopeDown?.paths ?? []) !== JSON.stringify(['/login/*'])) fail(planPath, 'D-T37 ②', 'Bot Control 범위 축소문이 로그인 시작·소셜 콜백 경로가 아니다');
  }
  if (/targeted/i.test(readText(planPath))) fail(planPath, 'D-T37 ③', 'Targeted 단계가 켜졌다');
  if (plan.logging?.dropAllowedVerdicts !== true) fail(planPath, 'D-T37 ④', '허용 판정을 버리지 않는다');
  if (plan.logging?.queryString !== 'excluded') fail(planPath, 'D-T37 ④', '쿼리 문자열을 로그에 남긴다');
  if ((plan.logging?.fields ?? []).includes('cs-uri-query')) fail(planPath, 'D-T37 ④', '로그 칸에 cs-uri-query가 있다');
  if (plan.logging?.destination !== 's3') fail(planPath, 'D-T37 ④', '접근 로그가 S3가 아니다');

  for (const acl of plan.webAcls ?? []) {
    const ids = (acl.rules ?? []).map((rule) => rule.id);
    if (ids.includes('console-allowlist')) {
      if (ids.indexOf('console-allowlist') !== 0) fail(planPath, 'D-T37 ⑤', `${acl.name} 관제 허용 IP 규칙이 맨 앞이 아니다`);
      const rule = acl.rules[0];
      if (JSON.stringify(rule.scopeDown?.hosts ?? []) !== JSON.stringify(CONSOLE_HOSTS)) fail(planPath, 'D-T37 ⑤', `${acl.name} 관제 허용 IP 규칙이 콘솔 호스트만 보지 않는다`);
      if (!Array.isArray(rule.allowlist) || rule.allowlist.length === 0) fail(planPath, 'D-T37 ⑤', `${acl.name} 관제 허용 IP 목록이 비었다`);
    }
    const ip = ids.indexOf('ip-reputation');
    const common = ids.indexOf('common');
    const rate = ids.indexOf('rate');
    if (!(ip >= 0 && common > ip && rate > common)) fail(planPath, 'D-T37 ⑤', `${acl.name} 규칙 순서가 다르다: ${ids.join(' → ')}`);
    if (ids.includes('bot-control') && ids.at(-1) !== 'bot-control') fail(planPath, 'D-T37 ⑤', `${acl.name} Bot Control이 마지막이 아니다`);
  }
  const screen = (plan.webAcls ?? []).find((acl) => acl.name === 'screen-partner-console');
  if (screen?.rules?.[0]?.id !== 'console-allowlist') fail(planPath, 'D-T37 ⑤', '화면·파트너·관제 ACL 맨 앞에 관제 허용 IP 규칙이 없다');

  for (const policy of plan.cachePolicies ?? []) {
    if (policy.cacheKey?.cookies !== 'none') fail(planPath, 'SR-T11 ②', `${policy.name} 캐시 키에 쿠키가 들어간다`);
  }

  const actual = distributions.map((distribution) => [distribution.name, distribution.hosts]);
  if (JSON.stringify([...actual].sort()) !== JSON.stringify(Object.entries(DISTRIBUTIONS).sort())) {
    fail(planPath, '3.4.4', '배포 여덟의 이름·호스트가 정본과 다르다');
  }
  const policies = new Map((plan.responseHeadersPolicies ?? []).map((policy) => [policy.name, policy]));
  for (const distribution of distributions) {
    for (const behavior of behaviors(distribution)) {
      const policy = policies.get(behavior.responseHeadersPolicy);
      if (!policy) {
        fail(planPath, '3.4.4', `${distribution.name} ${behavior.path}의 응답 헤더 정책이 없다`);
        continue;
      }
      if (JSON.stringify(policy.headers?.['X-Content-Type-Options']) !== JSON.stringify({ value: 'nosniff', override: true })) {
        fail(planPath, '3.4.4', `${policy.name}에 재정의하는 nosniff가 없다`);
      }
    }
  }

  for (const policy of plan.responseHeadersPolicies ?? []) {
    const hsts = policy.headers?.['Strict-Transport-Security'];
    const value = hsts?.value ?? '';
    const maxAge = Number(/max-age=(\d+)/.exec(value)?.[1] ?? 0);
    if (hsts?.override !== true || maxAge < 31_536_000 || !/includeSubDomains/.test(value) || /preload/.test(value)) {
      fail(planPath, '3.4.1', `${policy.name} HSTS가 정본과 다르다`);
    }
  }

  const appOwned = (plan.responseHeadersPolicies ?? []).filter((policy) => policy.appCspVariant);
  if (appOwned.length === 0) fail(planPath, '3.4.3', '앱 CSP 정책이 없다');
  for (const policy of appOwned) {
    if (policy.headers?.['Content-Security-Policy'] !== undefined) fail(planPath, '3.4.3', `${policy.name}가 앱 CSP를 덮는다`);
    const csp = CSP[policy.appCspVariant];
    if (!csp) fail(planPath, '3.4.3', `${policy.name}의 CSP 변형 ${policy.appCspVariant}이 security-headers.mjs에 없다`);
    else if (!/object-src 'none'/.test(csp) || !/base-uri 'none'/.test(csp) || !/frame-ancestors 'none'/.test(csp) || !/script-src/.test(csp)) {
      fail(planPath, '3.4.3', `${policy.name} 앱 CSP가 최소 지시자를 갖추지 못했다`);
    }
  }
  for (const policy of (plan.responseHeadersPolicies ?? []).filter((candidate) => !candidate.appCspVariant)) {
    if (!/default-src 'none'/.test(policy.headers?.['Content-Security-Policy']?.value ?? '')) fail(planPath, '3.4.3', `${policy.name} 기본 CSP에 default-src none이 없다`);
  }
  for (const policy of plan.responseHeadersPolicies ?? []) {
    const csp = policy.appCspVariant ? CSP[policy.appCspVariant] : policy.headers?.['Content-Security-Policy']?.value;
    if (policy.frameAncestors !== 'none' || !csp || !/frame-ancestors 'none'/.test(csp)) fail(planPath, '3.4.6', `${policy.name} CSP에 frame-ancestors none이 없다`);
  }

  if (plan.tls?.viewerMinimumProtocolVersion !== 'TLSv1.2_2021') fail(planPath, 'TLS', '시청자 최소 TLS가 1.2_2021이 아니다');
  if (plan.tls?.originProtocolPolicy !== 'https-only') fail(planPath, 'TLS', '원본 프로토콜이 https-only가 아니다');
  if (JSON.stringify(plan.tls?.originSslProtocols ?? []) !== JSON.stringify(['TLSv1.2'])) fail(planPath, 'TLS', '원본 TLS가 1.2만이 아니다');
  for (const name of ['queue', 'api']) {
    const distribution = distributions.find((candidate) => candidate.name === name);
    for (const behavior of behaviors(distribution ?? {})) {
      if (behavior.viewerProtocolPolicy !== 'https-only') fail(planPath, 'TLS', `${name} ${behavior.path}가 평문 API 요청을 받는다`);
    }
  }
  for (const name of ['partner', 'console']) {
    const distribution = distributions.find((candidate) => candidate.name === name);
    const apiBehavior = distribution?.behaviors?.find((behavior) => behavior.path === '/v1/*');
    if (!apiBehavior) fail(planPath, 'TLS', `${name}에 /v1/* 캐시 동작이 없다`);
    else if (apiBehavior.viewerProtocolPolicy !== 'https-only') fail(planPath, 'TLS', `${name} API 경로가 평문을 받는다`);
  }

  const originPolicies = new Map((plan.originRequestPolicies ?? []).map((policy) => [policy.name, policy]));
  for (const name of ['queue-api', 'api']) {
    const headers = originPolicies.get(name)?.headers ?? [];
    if (!headers.includes('CloudFront-Viewer-ASN')) fail(planPath, 'JA4', `${name}에 ASN 헤더가 없다`);
    if (!headers.includes('CloudFront-Viewer-JA4-Fingerprint')) fail(planPath, 'JA4', `${name}에 JA4 헤더가 없다`);
  }
  if (!(originPolicies.get('www-app')?.headers ?? []).includes('CloudFront-Viewer-ASN')) fail(planPath, 'JA4', 'www 로그인 경로에 ASN 헤더가 없다');

  if (plan.invalidation?.tagHeader !== 'x-peaket-cache-tag') fail(planPath, '무효화', '태그 헤더가 x-peaket-cache-tag가 아니다');
  if (!(plan.invalidation?.tags ?? []).includes('#event:{id}') || !(plan.invalidation?.tags ?? []).includes('#home')) fail(planPath, '무효화', '태그 무효화에 # 접두사가 없거나 태그가 빠졌다');
  if (!(plan.invalidation?.paths ?? []).some((entry) => entry.distribution === 'api' && entry.path === '/v1/search*')) fail(planPath, '무효화', '검색 경로 무효화가 없다');

  const queueFilesPlan = plan.queueFiles ?? {};
  if (queueFilesPlan.fallbackOrigin?.path !== '/queue/fallback') fail(planPath, '대기열 파일', 'S3 대체 원본 경로가 없다');
  if (JSON.stringify(queueFilesPlan.fallbackOrigin?.s3ListBucketPrefixes ?? []) !== JSON.stringify(['queue/fallback/v1/queues/'])) fail(planPath, '대기열 파일', '결과 접두사 s3:ListBucket 목록이 다르다');
  if (queueFilesPlan.errorCachingMinTtl !== 1) fail(planPath, '대기열 파일', '404 캐시 최소 TTL이 1초가 아니다');
  if (queueFilesPlan.resultHeaders?.['Access-Control-Allow-Origin'] !== 'https://www.peaket.example') fail(planPath, '대기열 파일', '결과 파일 CORS 출처가 다르다');
  if (queueFilesPlan.shuffleProof?.cacheControl !== 'public, max-age=5') fail(planPath, '대기열 파일', 'shuffle-proof 캐시가 5초가 아니다');
  if (plan.staticRetention?.days !== 30 || plan.staticRetention?.recentBuilds !== 5) fail(planPath, '대기열 파일', '정적 자산 보존이 30일·최근 5빌드가 아니다');
  return errors.length - before;
}

/**
 * 계획 JSON과 Terraform HCL의 리소스 이름이 짝을 이루는지 본다.
 * 계획에 있는 키·역할·배포·웹 ACL·응답 헤더 정책이 HCL에 실제 리소스로 있는지 확인한다(계획만 있고 만들지 않는 것을 잡는다).
 * @returns {number} 이번에 더한 문제 수
 */
export function checkHcl(root = ROOT) {
  const before = errors.length;
  const kms = readPlan('infra/modules/kms/key-plan.json');
  const iam = readPlan('infra/modules/msk-iam/iam-plan.json');
  const edge = readPlan('infra/modules/cloudfront-waf/edge-plan.json');
  const hcl = (rel) => {
    try {
      return readText(rel);
    } catch {
      fail(rel, 'HCL', 'HCL 파일을 읽지 못했다');
      return '';
    }
  };
  const kmsMain = hcl('infra/modules/kms/main.tf');
  if (kmsMain && !kmsMain.includes('jsondecode(file("${path.module}/key-plan.json"))')) fail('infra/modules/kms/main.tf', 'HCL', 'key-plan.json을 읽지 않는다');
  for (const key of kms.keys ?? []) {
    if (kmsMain && !kmsMain.includes(`resource "aws_kms_key" "${snake(key.name)}"`)) fail('infra/modules/kms/main.tf', 'HCL', `${key.name} 키 리소스가 없다`);
    if (kmsMain && !kmsMain.includes(`resource "aws_kms_alias" "${snake(key.name)}_alias"`)) fail('infra/modules/kms/main.tf', 'HCL', `${key.name} 별칭 리소스가 없다`);
  }
  const iamMain = hcl('infra/modules/msk-iam/main.tf');
  if (iamMain && !iamMain.includes('jsondecode(file("${path.module}/iam-plan.json"))')) fail('infra/modules/msk-iam/main.tf', 'HCL', 'iam-plan.json을 읽지 않는다');
  for (const workload of iam.workloads ?? []) {
    if (iamMain && !iamMain.includes(`resource "aws_iam_role" "${snake(workload.name)}_pod_identity"`)) fail('infra/modules/msk-iam/main.tf', 'HCL', `${workload.name} Pod Identity 역할이 없다`);
    if (iamMain && !iamMain.includes(`resource "aws_iam_role" "${snake(workload.name)}_msk"`)) fail('infra/modules/msk-iam/main.tf', 'HCL', `${workload.name} MSK 역할이 없다`);
  }
  const edgeMain = hcl('infra/modules/cloudfront-waf/main.tf');
  if (edgeMain && !edgeMain.includes('jsondecode(file("${path.module}/edge-plan.json"))')) fail('infra/modules/cloudfront-waf/main.tf', 'HCL', 'edge-plan.json을 읽지 않는다');
  for (const distribution of edge.distributions ?? []) {
    if (edgeMain && !edgeMain.includes(`resource "aws_cloudfront_distribution" "${snake(distribution.name)}"`)) fail('infra/modules/cloudfront-waf/main.tf', 'HCL', `${distribution.name} 배포가 없다`);
  }
  for (const acl of edge.webAcls ?? []) {
    if (edgeMain && !edgeMain.includes(`resource "aws_wafv2_web_acl" "${snake(acl.name)}"`)) fail('infra/modules/cloudfront-waf/main.tf', 'HCL', `${acl.name} 웹 ACL이 없다`);
  }
  for (const policy of edge.responseHeadersPolicies ?? []) {
    if (edgeMain && !edgeMain.includes(`resource "aws_cloudfront_response_headers_policy" "${snake(policy.name)}"`)) fail('infra/modules/cloudfront-waf/main.tf', 'HCL', `${policy.name} 응답 헤더 정책이 없다`);
  }
  return errors.length - before;
}

/**
 * iac-check 워크플로가 인프라 모듈 다섯을 terraform validate로 도는지 본다.
 * 모듈을 하나 빼거나 순회하지 않으면 계획 JSON과 HCL의 어긋남을 CI가 못 잡는다.
 * @returns {number} 이번에 더한 문제 수
 */
export function checkIacCheck(root = ROOT) {
  const before = errors.length;
  let workflow;
  try {
    workflow = readText('.github/workflows/iac-check.yml');
  } catch {
    fail('.github/workflows/iac-check.yml', 'iac-check', '워크플로를 읽지 못했다');
    return 1;
  }
  for (const module of ['infra/modules/kms', 'infra/modules/msk-iam', 'infra/modules/cloudfront-waf', 'infra/modules/db-secrets', 'infra/modules/evidence-bucket']) {
    if (!workflow.includes(module)) fail('.github/workflows/iac-check.yml', 'iac-check', `${module}를 검증하지 않는다`);
  }
  if (!/terraform\s+validate/.test(workflow)) fail('.github/workflows/iac-check.yml', 'iac-check', 'terraform validate가 없다');
  if (!(/for\s+\w+\s+in[^\n]*infra\/modules/.test(workflow) || /find\s+infra\/modules/.test(workflow))) {
    fail('.github/workflows/iac-check.yml', 'iac-check', 'infra/modules를 순회해 validate하지 않는다');
  }
  if (!/terraform\s+-chdir="\$\{?\w+\}?"\s+(init|validate)/.test(workflow)) {
    fail('.github/workflows/iac-check.yml', 'iac-check', '모듈 디렉터리에서 terraform init/validate를 부르지 않는다');
  }
  return errors.length - before;
}

const DB_NAMES = ['purchase', 'payment', 'ticket', 'ops', 'identity', 'core'];
const SECRET_ROTATION_TOKENS = [
  '04:00~06:00',
  'AWSCURRENT',
  'AWSPREVIOUS',
  'RELOAD',
  'verify-full',
  'auth_query',
  'aws-msk-iam-auth',
  'Cannot change principals during re-authentication',
  'Bot Control',
  'Targeted',
  'kms:ScheduleKeyDeletion',
  '미실행',
];

/**
 * 저장소 비밀(교대 사용자) 교체 모듈과 Helm 배포 값(F-09-4 T3)을 본다.
 * Secrets Manager·Lambda를 부르지 않고 계획 JSON·HCL·차트 값만 읽는다.
 */
export function checkSecrets(root = ROOT) {
  const before = errors.length;
  const planPath = 'infra/modules/db-secrets/secrets-plan.json';
  let plan;
  try {
    plan = readPlan(planPath);
  } catch (error) {
    fail(planPath, 'T3', `계획을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
    return errors.length - before;
  }
  if (plan.rotationDays !== 30) fail(planPath, 'D-T34', '교체 주기가 30일이 아니다');
  if (plan.maintenanceWindow !== '04:00-06:00 Asia/Seoul') fail(planPath, 'D-T34', '교체 창이 정비 시간이 아니다');
  if (plan.scheduleExpression !== 'cron(0 19 * * ? *)') fail(planPath, 'D-T34', '교체 일정이 UTC 19:00(04:00 KST)이 아니다');
  if (plan.restartWithinDays !== 30) fail(planPath, 'D-T34', '30일 안 파드 재시작 조건이 없다');
  if (JSON.stringify(plan.exclusions ?? []) !== JSON.stringify(['onsale', 'freeze'])) fail(planPath, 'D-T34', '온세일·동결 창 제외가 없다');
  if (plan.userPattern !== '<service>_app' || plan.clonePattern !== '<service>_app_clone') {
    fail(planPath, 'D-T34', '교대 사용자 이름이 <service>_app·<service>_app_clone이 아니다');
  }
  const databases = Array.isArray(plan.databases) ? plan.databases : [];
  const names = databases.map((db) => db.name);
  if (JSON.stringify([...names].sort()) !== JSON.stringify([...DB_NAMES].sort())) fail(planPath, 'D-T34', 'DB 목록이 서비스 DB 여섯과 다르다');
  const secrets = new Set();
  for (const db of databases) {
    if (!Array.isArray(db.users) || db.users.length !== 2) fail(planPath, 'D-T34', `${db.name} 교대 사용자가 둘이 아니다`);
    else if (db.users[0] !== `${db.name}_app` || db.users[1] !== `${db.name}_app_clone`) {
      fail(planPath, 'D-T34', `${db.name} 교대 사용자 이름이 다르다`);
    }
    if (secrets.has(db.secretSuffix)) fail(planPath, 'D-T34', `${db.name} 비밀 경로가 겹친다`);
    secrets.add(db.secretSuffix);
    if (!db.workloadRole?.startsWith('peaket-')) fail(planPath, 'D-T34', `${db.name} 워크로드 역할이 없다`);
  }
  const actions = plan.iam?.secretActions ?? [];
  for (const action of ['secretsmanager:GetSecretValue', 'secretsmanager:PutSecretValue', 'secretsmanager:UpdateSecretVersionStage']) {
    if (!actions.includes(action)) fail(planPath, 'D-T34', `교체 IAM에 ${action}이 없다`);
  }
  const main = readText('infra/modules/db-secrets/main.tf');
  if (!main.includes('jsondecode(file("${path.module}/secrets-plan.json"))')) fail('infra/modules/db-secrets/main.tf', 'HCL', 'secrets-plan.json을 읽지 않는다');
  for (const db of databases) {
    const resource = `resource "aws_secretsmanager_secret" "${snake(db.name)}"`;
    if (!main.includes(resource)) fail('infra/modules/db-secrets/main.tf', 'HCL', `${db.name} 비밀 리소스가 없다`);
    if (!main.includes(`resource "aws_secretsmanager_secret_rotation" "${snake(db.name)}"`)) {
      fail('infra/modules/db-secrets/main.tf', 'HCL', `${db.name} 교체 일정이 없다`);
    }
  }
  if (!main.includes('schedule_expression = local.plan.scheduleExpression')) fail('infra/modules/db-secrets/main.tf', 'HCL', '교체 일정을 계획에서 읽지 않는다');
  if (/aws_secretsmanager_secret_version/.test(main)) fail('infra/modules/db-secrets/main.tf', 'D-T34', '비밀 값(secret version)을 Terraform에 둔다');
  if (!readTextOrEmpty('infra/modules/db-secrets/outputs.tf').includes('rotation_role_arn')) fail('infra/modules/db-secrets/outputs.tf', 'HCL', '교체 역할 출력이 없다');
  return errors.length - before;
}

const readTextOrEmpty = (rel) => {
  try {
    return readText(rel);
  } catch {
    return '';
  }
};

/**
 * F-09-4 T3 배포 직전 준비: PgBouncer 차트 값·Terraform 정책·런북이 정본과 같은지 본다.
 * helm·terraform을 실행하지 않고 파일만 읽는다(렌더 검사는 tools/ci/f09-4-t3.test.mjs).
 */
export function checkT3(root = ROOT) {
  const before = errors.length;
  const chartPath = 'deploy/platform/pgbouncer/values.yaml';
  let chart;
  try {
    chart = parseYaml(readText(chartPath));
  } catch (error) {
    fail(chartPath, 'T3', `차트 값을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
    return errors.length - before;
  }
  const dataPath = 'deploy/data/peaket-data.yaml';
  let data;
  try {
    data = parseYaml(readText(dataPath));
  } catch (error) {
    fail(dataPath, 'T3', `데이터 원천을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
    return errors.length - before;
  }
  const pgb = data?.pgbouncer ?? {};
  if (chart?.replicas !== data?.aurora?.pgbouncerReplicas) fail(chartPath, 'T3', 'PgBouncer 복제 수가 데이터 원천과 다르다');
  if (chart?.pdb?.minAvailable !== 2) fail(chartPath, 'T3', 'PDB minAvailable이 2가 아니다');
  if (chart?.image?.tag !== '1.26.1') fail(chartPath, 'T3', 'PgBouncer 이미지 판이 1.26.1이 아니다');
  if (chart?.pgbouncer?.poolMode !== pgb.poolMode) fail(chartPath, 'T3', 'pool_mode가 데이터 원천과 다르다');
  for (const [key, expected] of [
    ['maxClientConn', pgb.maxClientConn],
    ['maxPreparedStatements', pgb.maxPreparedStatements],
    ['queryWaitTimeoutSeconds', pgb.queryWaitTimeoutSeconds],
    ['idleTransactionTimeoutSeconds', pgb.idleTransactionTimeoutSeconds],
    ['queryTimeoutSeconds', pgb.queryTimeoutSeconds],
    ['serverIdleTimeoutSeconds', pgb.serverIdleTimeoutSeconds],
    ['serverLifetimeSeconds', pgb.serverLifetimeSeconds],
    ['authType', pgb.authType],
    ['authFile', pgb.authFile],
    ['useAuthQuery', pgb.useAuthQuery],
  ]) {
    if (chart?.pgbouncer?.[key] !== expected) fail(chartPath, 'T3', `PgBouncer ${key}가 데이터 원천과 다르다`);
  }
  if (chart?.pgbouncer?.clientTls?.sslMode !== pgb.clientTls?.sslMode) fail(chartPath, 'T3', '클라이언트 TLS 모드가 데이터 원천과 다르다');
  if (chart?.pgbouncer?.serverTls?.sslMode !== 'verify-full') fail(chartPath, 'T3', '서버 TLS가 verify-full이 아니다');
  if (chart?.pgbouncer?.serverTls?.sslMode !== pgb.serverTls?.sslMode) fail(chartPath, 'T3', '서버 TLS 모드가 데이터 원천과 다르다');
  if (chart?.externalSecret?.refreshInterval !== '1m') fail(chartPath, 'T3', '사용자 목록을 1분마다 다시 읽지 않는다');
  const chartDbs = new Map((chart?.databases ?? []).map((db) => [db.name, db]));
  for (const name of DB_NAMES) {
    const db = chartDbs.get(name);
    if (!db) {
      fail(chartPath, 'T3', `${name} DB가 차트에 없다`);
      continue;
    }
    const pool = pgb.pools?.[name] ?? {};
    if (db.poolSize !== pool.defaultPoolSize) fail(chartPath, 'T3', `${name} poolSize가 데이터 원천과 다르다`);
    if (db.minPoolSize !== pool.minPoolSize) fail(chartPath, 'T3', `${name} minPoolSize가 데이터 원천과 다르다`);
    if (db.reservePoolSize !== pool.reservePoolSize) fail(chartPath, 'T3', `${name} reservePoolSize가 데이터 원천과 다르다`);
    if (!db.host) fail(chartPath, 'T3', `${name} 호스트가 없다`);
  }
  for (const template of ['configmap', 'deployment', 'service', 'pdb', 'externalsecret']) {
    if (!readTextOrEmpty(`deploy/platform/pgbouncer/templates/${template}.yaml`)) {
      fail('deploy/platform/pgbouncer/templates', 'T3', `${template}.yaml 템플릿이 없다`);
    }
  }
  try {
    const app = parseYaml(readText('deploy/platform/pgbouncer/application.yaml'));
    if (app?.spec?.source?.path !== 'deploy/platform/pgbouncer') fail('deploy/platform/pgbouncer/application.yaml', 'T3', 'Application 경로가 차트와 다르다');
    if (app?.spec?.destination?.namespace !== 'data') fail('deploy/platform/pgbouncer/application.yaml', 'T3', 'Application 네임스페이스가 data가 아니다');
  } catch {
    fail('deploy/platform/pgbouncer/application.yaml', 'T3', 'Application을 읽지 못했다');
  }

  // KMS HCL: provider 인자 이름과 키 정책이 계획을 읽는지.
  const kmsMain = readTextOrEmpty('infra/modules/kms/main.tf');
  if (!kmsMain.includes('customer_master_key_spec')) fail('infra/modules/kms/main.tf', 'T3', 'KMS 키 종류 인자가 없다');
  if (/\bkey_spec\s*=/.test(kmsMain)) fail('infra/modules/kms/main.tf', 'T3', 'provider에 없는 key_spec 인자를 쓴다');
  if (!/policy\s*=\s*local\.key_policies\[/.test(kmsMain)) fail('infra/modules/kms/main.tf', 'T3', '키 정책을 계획에서 읽지 않는다');
  if (!readTextOrEmpty('infra/modules/kms/outputs.tf').includes('workload_kms_policy_arns')) {
    fail('infra/modules/kms/outputs.tf', 'T3', '워크로드 KMS 정책 출력이 없다');
  }

  // MSK: MSK 전용 역할에 정책을 붙이고, 세션 이름을 출력한다.
  const iamPlan = readPlan('infra/modules/msk-iam/iam-plan.json');
  const iamMain = readTextOrEmpty('infra/modules/msk-iam/main.tf');
  const attachments = (iamMain.match(/resource "aws_iam_role_policy_attachment"/g) ?? []).length;
  if (attachments < (iamPlan.workloads ?? []).length) fail('infra/modules/msk-iam/main.tf', 'T3', 'MSK 정책을 역할에 붙이지 않는다');
  if (!readTextOrEmpty('infra/modules/msk-iam/outputs.tf').includes('msk_session_names')) {
    fail('infra/modules/msk-iam/outputs.tf', 'T3', 'MSK 고정 세션 이름 출력이 없다');
  }

  // 엣지: 원본 요청 정책·WAF 로그 필터.
  const edge = readPlan('infra/modules/cloudfront-waf/edge-plan.json');
  const edgeMain = readTextOrEmpty('infra/modules/cloudfront-waf/main.tf');
  for (const policy of edge.originRequestPolicies ?? []) {
    if (!edgeMain.includes(`resource "aws_cloudfront_origin_request_policy" "${snake(policy.name)}"`)) {
      fail('infra/modules/cloudfront-waf/main.tf', 'T3', `${policy.name} 원본 요청 정책이 없다`);
    }
  }
  if (!/resource "aws_wafv2_web_acl_logging_configuration"/.test(edgeMain)) fail('infra/modules/cloudfront-waf/main.tf', 'T3', 'WAF 로그 설정이 없다');
  if (!/logging_filter/.test(edgeMain)) fail('infra/modules/cloudfront-waf/main.tf', 'T3', 'WAF 로그 필터가 없다');
  if (!/redacted_fields\s*\{\s*query_string/.test(edgeMain)) fail('infra/modules/cloudfront-waf/main.tf', 'T3', 'WAF 로그에서 쿼리 문자열을 가리지 않는다');

  // 런북: 실제 T4 절차가 정본 값으로 적혀 있는지.
  const runbook = readTextOrEmpty('docs/runbooks/F-09-4-rotation-and-edge.md');
  if (!runbook) fail('docs/runbooks/F-09-4-rotation-and-edge.md', 'T3', 'F-09-4 런북이 없다');
  for (const token of SECRET_ROTATION_TOKENS) {
    if (!runbook.includes(token)) fail('docs/runbooks/F-09-4-rotation-and-edge.md', 'T3', `런북에 ${token}이 없다`);
  }
  return errors.length - before;
}

// 엣지 쓰기 함수와 대기열 공개 파일의 권한(ADR-0456 결정 1·5·6·7). 정본 값을 글자로 적는다
const EDGE_WRITER = 'infra/modules/edge-flag-writer';
const EDGE_WRITER_FUNCTIONS = {
  'peaket-edge-flag-writer-sale': { scope: 'sale', reservedConcurrency: 5 },
  'peaket-edge-flag-writer-mode': { scope: 'mode', reservedConcurrency: 1 },
};
const EDGE_WRITER_STORE_ACTIONS = ['DeleteKey', 'DescribeKeyValueStore', 'GetKey', 'PutKey'].map((name) => `cloudfront-keyvaluestore:${name}`);
const EDGE_WRITER_LITERAL_ACTIONS = ['logs:CreateLogStream', 'logs:PutLogEvents', 'sts:AssumeRole'];
const EDGE_WRITER_CALLERS = [
  { workload: 'queue-svc', function: 'peaket-edge-flag-writer-sale', actions: ['lambda:InvokeFunction'] },
  { workload: 'ops-svc', function: 'peaket-edge-flag-writer-mode', actions: ['lambda:InvokeFunction'] },
];
const QUEUE_FILE_KEYS = 'queue/fallback/v1/queues/*';
const QUEUE_FILE_WRITERS = [
  { workload: 'admission-ctrl', actions: ['s3:PutObject'], keyPatterns: [`${QUEUE_FILE_KEYS}/batch-results/*.json`, `${QUEUE_FILE_KEYS}/shuffle-results/*.json`] },
  { workload: 'queue-svc', actions: ['s3:PutObject'], keyPatterns: [`${QUEUE_FILE_KEYS}/segment-states/*.json`] },
];
/** 정책 문장이 동작을 읽는 자리와, 그때 열어도 되는 자원의 꼴. 다른 짝은 모두 막는다 */
const EDGE_WRITER_STATEMENTS = [
  { name: '저장소', action: /^local\.plan\.iam\.writer$/, resource: /^var\.key_value_store_arn$/ },
  { name: '로그', action: /^\["logs:CreateLogStream", "logs:PutLogEvents"\]$/, resource: /^"\$\{aws_cloudwatch_log_group\.writer\[each\.key\]\.arn\}:\*"$/ },
  { name: '부르기', action: /^c\.actions$/, resource: /^aws_lambda_alias\.writer\[c\.function\]\.arn$/ },
  { name: '파일 버킷', action: /^r\.actions$/, resource: /^\[for p in r\.keyPatterns : "\$\{var\.queue_files_bucket_arn\}\/\$\{p\}"\]$/ },
];

const sorted = (list) => [...(Array.isArray(list) ? list : [])].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 엣지 쓰기 함수 모듈(계획 JSON과 HCL)이 최소 권한 그대로인지 본다.
 * 파일이 없어도 던지지 않고 '막음'으로 남긴다(끝 코드 2는 다른 검사의 결과까지 가린다).
 */
export function checkEdgeWriter() {
  const before = errors.length;
  const planPath = `${EDGE_WRITER}/writer-plan.json`;
  let plan;
  try {
    plan = readPlan(planPath);
  } catch (error) {
    fail(planPath, 'ADR-0456', error.message);
    return errors.length - before;
  }
  const functions = Array.isArray(plan.functions) ? plan.functions : [];
  if (!same(sorted(functions.map((f) => f.name)), sorted(Object.keys(EDGE_WRITER_FUNCTIONS)))) fail(planPath, '결정 1', '함수가 sale·mode 둘이 아니다');
  for (const f of functions) {
    const want = EDGE_WRITER_FUNCTIONS[f.name];
    if (want && f.scope !== want.scope) fail(planPath, '결정 1', `${f.name}의 범위가 ${want.scope}가 아니다`);
    if (f.alias !== 'live') fail(planPath, '결정 6', `${f.name}의 별칭이 live가 아니다`);
    if (f.timeoutSeconds !== 3) fail(planPath, '결정 5', `${f.name}의 제한 시간이 3초가 아니다`);
    const concurrency = f.reservedConcurrency;
    if (!Number.isInteger(concurrency) || concurrency < 1) fail(planPath, '결정 7', `${f.name}의 평소 예약 동시성이 1보다 작다(0은 손으로 멈출 때만이다)`);
    else if (want && concurrency !== want.reservedConcurrency) fail(planPath, '결정 7', `${f.name}의 예약 동시성이 ${want.reservedConcurrency}가 아니다`);
  }
  if (!same(sorted(plan.iam?.writer), EDGE_WRITER_STORE_ACTIONS)) fail(planPath, '결정 6', '함수 역할의 저장소 동작이 정한 넷이 아니다');
  if (!same(plan.iam?.callers, EDGE_WRITER_CALLERS)) fail(planPath, '결정 6', '부르는 권한이 queue-svc의 sale 함수, ops-svc의 mode 함수 부르기 둘이 아니다');
  const writers = (Array.isArray(plan.iam?.queueFiles) ? plan.iam.queueFiles : [])
    .map((r) => ({ workload: r.workload, actions: r.actions, keyPatterns: sorted(r.keyPatterns) }))
    .sort((a, b) => String(a.workload).localeCompare(String(b.workload)));
  if (!same(writers, QUEUE_FILE_WRITERS)) fail(planPath, '결정 6', '대기열 공개 파일 버킷의 동작이나 키 꼴이 정본과 다르다');

  checkEdgeWriterHcl();
  if (!readTextOrEmpty('.github/workflows/iac-check.yml').includes(EDGE_WRITER)) fail('.github/workflows/iac-check.yml', 'iac-check', `${EDGE_WRITER}를 검증하지 않는다`);
  return errors.length - before;
}

/** HCL 블록 머리 다음의 { … } 안쪽. 문자열 안의 중괄호는 건너뛴다 */
function hclBlockBody(text, head) {
  const m = head.exec(text);
  if (!m) return null;
  const open = text.indexOf('{', m.index + m[0].length);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i += 1;
      continue;
    }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

function checkEdgeWriterHcl() {
  const texts = new Map(
    ['main.tf', 'outputs.tf', 'variables.tf', 'versions.tf'].map((file) => {
      const rel = `${EDGE_WRITER}/${file}`;
      const text = readTextOrEmpty(rel);
      if (!text) fail(rel, 'HCL', '파일이 없다');
      return [rel, text.replace(/^\s*(?:#|\/\/).*$/gm, '')];
    }),
  );
  const main = texts.get(`${EDGE_WRITER}/main.tf`);
  for (const [needed, message] of [
    ['jsondecode(file("${path.module}/writer-plan.json"))', 'writer-plan.json을 읽지 않는다'],
    ['resource "aws_lambda_alias" "writer"', '별칭이 없다'],
  ]) {
    if (!main.includes(needed)) fail(`${EDGE_WRITER}/main.tf`, 'HCL', message);
  }
  for (const [argument, column] of Object.entries({ timeout: 'timeoutSeconds', reserved_concurrent_executions: 'reservedConcurrency', PEAKET_EDGE_WRITER_SCOPE: 'scope' })) {
    if (!new RegExp(`\\b${argument}\\s*=\\s*local\\.functions\\[each\\.key\\]\\.${column}\\b`).test(main)) fail(`${EDGE_WRITER}/main.tf`, 'HCL', `${argument}를 계획의 ${column}에서 읽지 않는다`);
  }
  // 버킷만 주고 키를 빠뜨린 적용과 함수·별칭 삭제를 막는다(HOT-012 IR-04)
  const bucket = hclBlockBody(texts.get(`${EDGE_WRITER}/variables.tf`) ?? '', /variable\s+"function_bucket"\s*/);
  const condition = bucket ? (/condition\s*=\s*([^\n]+)/.exec(bucket)?.[1] ?? '') : '';
  if (!condition.includes('var.function_bucket') || !condition.includes('var.function_key')) {
    fail(`${EDGE_WRITER}/variables.tf`, 'IR-04', 'function_bucket의 validation이 버킷과 키를 한 짝으로 확인하지 않는다');
  }
  for (const [kind, name] of [
    ['aws_lambda_function', 'writer'],
    ['aws_lambda_alias', 'writer'],
  ]) {
    const block = hclBlockBody(main, new RegExp(`resource\\s+"${kind}"\\s+"${name}"\\s*`));
    if (!block || !/lifecycle\s*\{[\s\S]*?\bprevent_destroy\s*=\s*true\b/.test(block)) {
      fail(`${EDGE_WRITER}/main.tf`, 'IR-04', `${kind}.${name}의 삭제를 막지 않는다(prevent_destroy)`);
    }
  }

  const seen = new Set();
  for (const [rel, text] of texts) {
    if (/aws_iam_(?:role_)?policy_attachment|managed_policy_arns/.test(text)) fail(rel, '결정 6', '계획 밖의 정책을 역할에 붙인다');
    for (const [, action] of text.matchAll(/"((?:[a-z][a-z0-9-]*|\*):[A-Z*][A-Za-z*]*)"/g)) {
      if (!EDGE_WRITER_LITERAL_ACTIONS.includes(action)) fail(rel, '결정 6', `계획 밖의 동작 ${action}이 있다`);
    }
    // 문장마다 Resource가 하나다. Action 바로 다음 줄에 있는 것만 짝으로 읽고, 남는 것은 모르는 문장으로 막는다
    const pairs = [...text.matchAll(/\bAction\s*=\s*(.+)\r?\n\s*Resource\s*=\s*(.+)/g)];
    if (pairs.length !== [...text.matchAll(/\b(?:Not)?Resource\s*=/g)].length) fail(rel, '결정 6', '동작과 자원을 짝지을 수 없는 정책 문장이 있다');
    for (const [, action, resource] of pairs) {
      const statement = EDGE_WRITER_STATEMENTS.find((s) => s.action.test(action.trim()));
      if (!statement) fail(rel, '결정 6', `모르는 동작의 정책 문장이 있다: ${action.trim()}`);
      else if (!statement.resource.test(resource.trim())) fail(rel, '결정 6', `${statement.name} 문장의 자원이 정한 것이 아니다: ${resource.trim()}`);
      else seen.add(statement.name);
    }
  }
  for (const { name } of EDGE_WRITER_STATEMENTS) if (!seen.has(name)) fail(`${EDGE_WRITER}/main.tf`, '결정 6', `${name} 문장이 없다`);
}

function main() {
  if (!['kms', 'iam', 'edge', 'secrets', 't3', 'all'].includes(command)) {
    console.error('쓰는 법: node tools/ci/platform-security.mjs <kms|iam|edge|secrets|t3|all> [--root <폴더>]');
    process.exitCode = 2;
    return;
  }
  try {
    if (command === 'kms') checkKms();
    else if (command === 'iam') checkIam();
    else if (command === 'edge') checkEdge();
    else if (command === 'secrets') checkSecrets();
    else if (command === 't3') checkT3();
    else {
      checkKms();
      checkIam();
      checkEdge();
      checkHcl();
      checkIacCheck();
      checkSecrets();
      checkT3();
      checkEdgeWriter();
    }
  } catch (error) {
    if (error instanceof LoadError) {
      console.error(error.message);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  for (const error of errors) console.log(error);
  process.exitCode = errors.length > 0 ? 1 : 0;
}

// import.meta.url의 pathname은 Windows에서 '/D:/…' 꼴이라 앞 슬래시를 떼고 실제 경로와 견준다.
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  main();
}
