#!/usr/bin/env node
// F-02-7-t3 비상 런북 Job의 KMS·IAM·앵커 버킷·CloudTrail·iac-check 정적 검사(도구).
// 정본: docs/security/secrets-and-keys.md '비상 런북 운영자 서명 키', docs/infra.md §9 '비상 런북 통제',
// docs/runbooks/RB-08.md §1·§4, ADR-0053 결정 11·ADR-0366 결정 8·ADR-0443·ADR-0449,
// 계획 docs/review/plans/F-02-7-t3.md §3.2·§3.4.
// Terraform·AWS·Docker·클러스터를 부르지 않는다. HCL 파일과 CI 워크플로만 읽고, 블록을 잘라 값의 모양을 본다.
// 시험은 tools/ci/f027t3-iac.test.mjs. 끝 코드: 0 통과, 1 위반(문제 목록), 2 인자·뿌리 폴더 오류.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runIfMain } from './entry.mjs';

export const MODULE = 'infra/modules/runbook-breakglass';
const MODULE_FILES = ['versions.tf', 'variables.tf', 'main.tf', 'cloudtrail.tf', 'outputs.tf'];
const STAGING = 'infra/stacks/staging';
const WORKFLOW = '.github/workflows/iac-check.yml';
const OPERATOR_ALIAS_PREFIX = 'alias/peaket-runbook-operator-';
const REQUIRED_OUTPUTS = [
  'audit_bucket_name',
  'audit_bucket_arn',
  'audit_key_arn',
  'operator_key_arns',
  'operator_key_aliases',
  'tokyo_replica_arns',
  'job_role_arn',
  'pod_identity_association_arn',
  'cloudtrail_name',
];

// ---- HCL 조각 읽기(f06-6-t3.test.mjs와 같은 방법: 주석을 지우고 문자열 밖 괄호만 센다) ----
// Terraform CLI를 부르지 않고 검사하려고, HCL을 완전히 해석하지 않는다. 주석만 지우고 블록·배열의 괄호 짝을 센다.

/** 주석(#·//·블록 주석)만 지운다. 문자열·히어도큐먼트 안의 같은 글자는 값이므로 남긴다. */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '<' && n === '<') {
      const m = /^<<-?([A-Za-z_][A-Za-z0-9_]*)\r?\n/.exec(src.slice(i));
      if (!m) {
        out += c;
        i += 1;
        continue;
      }
      const end = new RegExp(`\\n\\s*${m[1]}\\s*(\\r?\\n|$)`).exec(src.slice(i + m[0].length));
      const stop = end ? i + m[0].length + end.index + end[0].length : src.length;
      out += src.slice(i, stop);
      i = stop;
    } else if (c === '#' || (c === '/' && n === '/')) {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (c === '/' && n === '*') {
      const stop = src.indexOf('*/', i + 2);
      i = stop < 0 ? src.length : stop + 2;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function stringEnd(code, at) {
  let j = at + 1;
  while (j < code.length && code[j] !== '"') j += code[j] === '\\' ? 2 : 1;
  return j;
}

/** 여는 괄호 위치에서 짝이 맞는 닫는 괄호까지를 글자로 돌려준다. 문자열 안의 괄호는 세지 않는다. */
function balancedFrom(code, open) {
  const close = { '{': '}', '[': ']' }[code[open]];
  if (!close) throw new Error(`여는 괄호가 아니다(위치 ${open}: ${code[open]})`);
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const c = code[i];
    if (c === '"') {
      i = stringEnd(code, i);
      continue;
    }
    if (c === code[open]) depth += 1;
    if (c === close) {
      depth -= 1;
      if (depth === 0) return code.slice(open, i + 1);
    }
  }
  throw new Error(`괄호 짝이 맞지 않는다(위치 ${open})`);
}

/** HCL 최상위 블록(resource·data·variable·module 등)을 종류·이름표·본문으로 나눈다. */
function blocksOf(code) {
  const out = [];
  const re = /^(resource|data|variable|output|module|provider|locals|terraform)((?:\s+"[^"]*")*)\s*\{/gm;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const open = m.index + m[0].length - 1;
    const body = balancedFrom(code, open);
    out.push({ kind: m[1], labels: [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]), body });
    re.lastIndex = open + body.length;
  }
  return out;
}

/** 본문 안에서 이름이 name인 중첩 블록(`rule {`, `statement {` 등)을 모두 찾는다. */
function blocksNamed(body, name) {
  const out = [];
  const re = new RegExp(`\\b${name}\\b\\s*(?:=\\s*)?\\{`, 'g');
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const open = m.index + m[0].length - 1;
    const block = balancedFrom(body, open);
    out.push(block);
    re.lastIndex = open + block.length;
  }
  return out;
}

/** 글자의 한 위치를 감싸는 중첩 블록을 안에서 바깥으로(짧은 것부터) 돌려준다. IAM 문장을 찾을 때 쓴다. */
function objectsAround(code, at) {
  const out = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === '"') {
      i = stringEnd(code, i);
      continue;
    }
    if (code[i] !== '{') continue;
    const body = balancedFrom(code, i);
    if (i <= at && at < i + body.length) out.push(body);
    if (i > at) break;
  }
  return out.sort((a, b) => a.length - b.length);
}

/** 글자의 한 위치를 감싸는 IAM 문장(Effect·Principal이 있는 객체)을 고른다. 못 찾으면 가장 안쪽 객체를 쓴다. */
function statementAround(code, at) {
  const objects = objectsAround(code, at);
  return (
    objects.find((body) => /\bEffect\s*=\s*"(?:Allow|Deny)"/.test(body) && /(?:Principal\s*=|principals\s*\{)/.test(body)) ??
    objects[0] ??
    ''
  );
}

/** 글자의 한 위치를 감싸는 가장 작은 배열(동작 목록)을 돌려준다. 없으면 빈 글이다. */
function smallestArrayAround(code, at) {
  const out = [];
  for (let i = 0; i < code.length; i += 1) {
    if (code[i] === '"') {
      i = stringEnd(code, i);
      continue;
    }
    if (code[i] !== '[') continue;
    const body = balancedFrom(code, i);
    if (i <= at && at < i + body.length) out.push(body);
    if (i > at) break;
  }
  return out.sort((a, b) => a.length - b.length)[0] ?? '';
}

const listValues = (text) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);

/** 정책 글에서 KMS 동작만 뽑는다(조건 키 kms:ViaService는 동작이 아니다) */
const kmsActionsIn = (text) =>
  [...new Set([...text.matchAll(/kms:[A-Za-z*]+/g)].map((m) => m[0]))].filter((action) => action !== 'kms:ViaService').sort();

/**
 * 정책 글의 주체를 하나씩 뽑는다. 문자열 값(서비스 주체·ARN)과 따옴표 밖의 참조(local.·var.·data.·aws_iam_role.)를
 * 각각 하나로 센다. 주체가 몇 개인지, 운영자 역할에서 온 것인지 보려는 검사에 쓴다.
 */
function principalTokens(text) {
  const literals = listValues(text).filter((v) => !['AWS', 'Service', 'Federated', 'CanonicalUser'].includes(v));
  // 따옴표 밖의 local./var./data./aws_iam_role. 식도 주체 하나로 센다
  let visible = '';
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '"') {
      i = stringEnd(text, i);
      visible += ' ';
    } else {
      visible += text[i];
    }
  }
  const identifiers = [...visible.matchAll(/\b(?:local|var|data|aws_iam_role)\.[A-Za-z0-9_]+/g)].map((m) => m[0]);
  return [...new Set([...literals, ...identifiers])];
}

/** JSON 꼴 IAM 문장(`{"Effect": ..., "Principal": ...}`)을 읽는다 */
function jsonStatement(obj) {
  const effect = /\bEffect"?\s*[=:]\s*"(Allow|Deny)"/.exec(obj)?.[1];
  const pm = /\bPrincipal"?\s*[=:]\s*/.exec(obj);
  let principalText = '';
  if (pm) {
    const at = pm.index + pm[0].length;
    principalText = obj[at] === '{' ? balancedFrom(obj, at) : (/^("[^"]*"|[^\s,}]+)/.exec(obj.slice(at))?.[0] ?? '');
  }
  return { effect, principals: principalTokens(principalText), body: obj };
}

/** `aws_iam_policy_document`의 `statement { ... }` 블록을 읽는다(effect 기본값은 Allow) */
function docStatement(block) {
  const effect = /\beffect\s*=\s*"(Allow|Deny)"/.exec(block)?.[1] ?? 'Allow';
  const principals = [];
  for (const m of block.matchAll(/\bprincipals\s*\{/g)) {
    const p = balancedFrom(block, m.index + m[0].length - 1);
    const im = /\bidentifiers\s*=\s*/.exec(p);
    if (!im) continue;
    const at = im.index + im[0].length;
    const idsText = p[at] === '[' ? balancedFrom(p, at) : (/^("[^"]*"|[^\n,}]+)/.exec(p.slice(at))?.[0] ?? '');
    principals.push(...principalTokens(idsText));
  }
  return { effect, principals, body: block };
}

/**
 * 정책 글에서 IAM 문장을 모두 꺼낸다. JSON 꼴(`Statement` 하나·목록)과
 * `aws_iam_policy_document` 꼴(`statement { ... }`) 둘 다 받는다(모듈이 둘을 섞어 쓴다).
 */
function statementsIn(text) {
  const out = [];
  for (const m of text.matchAll(/\bStatement"?\s*[=:]\s*/g)) {
    const at = m.index + m[0].length;
    if (text[at] === '{') {
      out.push(jsonStatement(balancedFrom(text, at)));
    } else if (text[at] === '[') {
      const arr = balancedFrom(text, at);
      for (let i = 1; i < arr.length - 1; i += 1) {
        if (arr[i] === '"') {
          i = stringEnd(arr, i);
        } else if (arr[i] === '{') {
          const obj = balancedFrom(arr, i);
          out.push(jsonStatement(obj));
          i += obj.length - 1;
        }
      }
    }
  }
  for (const m of text.matchAll(/(?:^|\n)\s*statement\s*\{/g)) {
    out.push(docStatement(balancedFrom(text, m.index + m[0].length - 1)));
  }
  return out;
}

/** 문장 글 안의 주체만 뽑는다. `principals {}` 꼴과 `Principal =` 꼴을 모두 받는다. */
function principalsInStatement(body) {
  if (/\bprincipals\s*\{/.test(body)) return docStatement(body).principals;
  const pm = /\bPrincipal"?\s*[=:]\s*/.exec(body);
  if (!pm) return [];
  const at = pm.index + pm[0].length;
  const principalText = body[at] === '{' ? balancedFrom(body, at) : (/^("[^"]*"|[^\s,}]+)/.exec(body.slice(at))?.[0] ?? '');
  return principalTokens(principalText);
}

/** 본문이 가리키는 `data.aws_iam_policy_document` 블록을 이어 붙인다(정책 본문과 그 문서를 한 덩이로 본다) */
function withPolicyDocs(blocks, body) {
  const docs = [...body.matchAll(/data\.aws_iam_policy_document\.([A-Za-z0-9_-]+)/g)].map(
    (m) => blocks.find((b) => b.kind === 'data' && b.labels[0] === 'aws_iam_policy_document' && b.labels[1] === m[1])?.body ?? '',
  );
  return [body, ...docs].join('\n');
}

function blockOf(blocks, kind, ...labels) {
  return blocks.find((b) => b.kind === kind && labels.every((label, i) => b.labels[i] === label))?.body ?? null;
}

function blockOfType(blocks, type) {
  return blocks.find((b) => b.kind === 'resource' && b.labels[0] === type)?.body ?? null;
}

function variable(blocks, name) {
  return blockOf(blocks, 'variable', name);
}

/** locals의 이름 붙은 값(배열·객체·jsonencode({...}))을 글자로 돌려준다(없으면 null) */
function localValue(blocks, name) {
  const locals = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const m = new RegExp(`(?:^|\\n)\\s*${name}\\s*=\\s*`).exec(locals);
  if (!m) return null;
  const rest = locals.slice(m.index + m[0].length);
  const at = rest.startsWith('jsonencode(') ? rest.indexOf('{') : 0;
  if (at < 0 || (rest[at] !== '{' && rest[at] !== '[')) return null;
  return balancedFrom(rest, at);
}

function defaultOf(body) {
  const m = /^\s*default\s*=\s*(.+)$/m.exec(body ?? '');
  if (!m) return undefined;
  const value = m[1].trim();
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(value);
  return s ? s[1] : value;
}

// ---- 검사 ----

const rel = (...parts) => parts.join('/');
const fileAt = (root, relPath) => join(root, ...relPath.split('/'));

/**
 * 비상 런북 모듈·스테이징 연결·iac-check 워크플로를 정적으로 검사한다.
 * @param {string} [root] 저장소 뿌리
 * @returns {{ code: string, file: string, message: string }[]} 문제 목록(없으면 빈 배열)
 */
export function checkRunbookBreakglass(root = process.cwd()) {
  const problems = [];
  const add = (code, file, message) => problems.push({ code, file, message });

  const source = {};
  let missing = false;
  for (const name of MODULE_FILES) {
    const relPath = rel(MODULE, name);
    if (!existsSync(fileAt(root, relPath))) {
      add('RBK-IAC', relPath, '모듈 파일이 없다');
      missing = true;
      continue;
    }
    try {
      source[name] = stripComments(readFileSync(fileAt(root, relPath), 'utf8'));
    } catch (error) {
      add('RBK-IAC', relPath, `모듈 파일을 읽지 못했다: ${error instanceof Error ? error.message : String(error)}`);
      missing = true;
    }
  }
  const code = Object.values(source).join('\n');
  const blocks = blocksOf(code);
  const moduleFile = (name) => rel(MODULE, name);

  // ---- RBK-KMS: 운영자 키 모양과 별칭 ----
  const key = blockOf(blocks, 'resource', 'aws_kms_key', 'operator');
  if (!key) {
    add('RBK-KMS', moduleFile('main.tf'), 'aws_kms_key.operator 자원이 없다');
  } else {
    const expected = [
      [/for_each\s*=\s*toset\(var\.operator_ids\)/, 'for_each가 operator_ids가 아니다'],
      [/customer_master_key_spec\s*=\s*"ECC_NIST_P256"/, '키 종류가 ECC_NIST_P256이 아니다'],
      [/key_usage\s*=\s*"SIGN_VERIFY"/, '키 용도가 SIGN_VERIFY가 아니다'],
      [/multi_region\s*=\s*true/, '다중 리전 키가 아니다'],
      [/deletion_window_in_days\s*=\s*var\.key_deletion_window_in_days/, '삭제 대기가 변수를 읽지 않는다'],
      [/policy\s*=\s*local\.operator_key_policies\[each\.key\]/, '키 정책이 local.operator_key_policies를 읽지 않는다'],
    ];
    for (const [re, message] of expected) if (!re.test(key)) add('RBK-KMS', moduleFile('main.tf'), message);
  }
  const keyAlias = blockOf(blocks, 'resource', 'aws_kms_alias', 'operator');
  if (!keyAlias) {
    add('RBK-KMS', moduleFile('main.tf'), 'aws_kms_alias.operator 자원이 없다');
  } else {
    if (!new RegExp(`name\\s*=\\s*"${OPERATOR_ALIAS_PREFIX.replace(/[/-]/g, (c) => `\\${c}`)}\\$\\{each\\.key\\}"`).test(keyAlias)) {
      add('RBK-KMS', moduleFile('main.tf'), `별칭이 ${OPERATOR_ALIAS_PREFIX}<id> 꼴이 아니다`);
    }
    if (!/target_key_id\s*=\s*aws_kms_key\.operator\[each\.key\]\.key_id/.test(keyAlias)) {
      add('RBK-KMS', moduleFile('main.tf'), '별칭이 운영자 키를 가리키지 않는다');
    }
  }
  // 감사 버킷 키(F027K)는 대칭·회전 키라 회전 값 금지는 운영자 키 블록에만 건다(계획 FIX-f027t3-s3-kms §3.3).
  if (/SYMMETRIC_DEFAULT|ENCRYPT_DECRYPT/.test(code)) {
    add('RBK-KMS', moduleFile('main.tf'), '비대칭 서명 키에 대칭 키 종류가 있다');
  }

  // ---- RBK-REPLICA: 도쿄 복제 키·별칭·provider 연결 ----
  const replica = blockOf(blocks, 'resource', 'aws_kms_replica_key', 'operator');
  if (!replica) {
    add('RBK-REPLICA', moduleFile('main.tf'), 'aws_kms_replica_key.operator 자원이 없다');
  } else {
    if (!/provider\s*=\s*aws\.tokyo/.test(replica)) add('RBK-REPLICA', moduleFile('main.tf'), '복제 키가 aws.tokyo를 쓰지 않는다');
    if (!/primary_key_arn\s*=\s*aws_kms_key\.operator\[each\.key\]\.arn/.test(replica)) {
      add('RBK-REPLICA', moduleFile('main.tf'), '복제 키가 서울 키 ARN을 primary_key_arn으로 쓰지 않는다');
    }
    if (/\bpolicy\s*=/.test(replica)) add('RBK-REPLICA', moduleFile('main.tf'), '복제 키에 정책을 따로 둔다(원본 정책을 복제해야 한다)');
  }
  const replicaAlias = blockOf(blocks, 'resource', 'aws_kms_alias', 'operator_replica');
  if (!replicaAlias) {
    add('RBK-REPLICA', moduleFile('main.tf'), 'aws_kms_alias.operator_replica 자원이 없다');
  } else {
    if (!/provider\s*=\s*aws\.tokyo/.test(replicaAlias)) add('RBK-REPLICA', moduleFile('main.tf'), '복제 별칭이 aws.tokyo를 쓰지 않는다');
    if (!new RegExp(`name\\s*=\\s*"${OPERATOR_ALIAS_PREFIX.replace(/[/-]/g, (c) => `\\${c}`)}\\$\\{each\\.key\\}"`).test(replicaAlias)) {
      add('RBK-REPLICA', moduleFile('main.tf'), '복제 별칭 이름이 서울과 같은 꼴이 아니다');
    }
    if (!/target_key_id\s*=\s*aws_kms_replica_key\.operator\[each\.key\]\.key_id/.test(replicaAlias)) {
      add('RBK-REPLICA', moduleFile('main.tf'), '복제 별칭이 복제 키를 가리키지 않는다');
    }
  }
  for (const [label, body] of [
    ['aws_kms_key.operator', key ?? ''],
    ['aws_kms_replica_key.operator', replica ?? ''],
  ]) {
    if (/enable_key_rotation|rotation_period_in_days/.test(body)) {
      add('RBK-KMS', moduleFile('main.tf'), `운영자 서명 키(${label})에 회전 값을 둔다`);
    }
  }
  if (!/configuration_aliases\s*=\s*\[\s*aws\.tokyo\s*\]/.test(source['versions.tf'] ?? '')) {
    add('RBK-REPLICA', moduleFile('versions.tf'), 'configuration_aliases에 aws.tokyo가 없다');
  }
  const providersPath = rel(STAGING, 'providers.tf');
  if (!existsSync(fileAt(root, providersPath))) {
    add('RBK-IAC', providersPath, '스테이징 provider 파일이 없다');
  } else {
    const providers = blocksOf(stripComments(readFileSync(fileAt(root, providersPath), 'utf8'))).filter((b) => b.kind === 'provider');
    if (!providers.some((b) => /alias\s*=\s*"tokyo"/.test(b.body) && /region\s*=\s*"ap-northeast-1"/.test(b.body))) {
      add('RBK-REPLICA', providersPath, '스테이징에 aws.tokyo(도쿄) provider가 없다');
    }
  }
  const stagingPath = rel(STAGING, 'runbook-breakglass.tf');
  if (!existsSync(fileAt(root, stagingPath))) {
    add('RBK-IAC', stagingPath, '스테이징 모듈 연결 파일이 없다');
  } else if (!/providers\s*=\s*\{[^}]*aws\.tokyo\s*=\s*aws\.tokyo/.test(readFileSync(fileAt(root, stagingPath), 'utf8'))) {
    add('RBK-REPLICA', stagingPath, '스테이징 모듈이 aws.tokyo provider를 넘기지 않는다');
  }

  // ---- RBK-KEYPOL: 서명 문 하나·주체 하나·관리 문에 서명 없음 ----
  const signCount = (code.match(/kms:Sign/g) ?? []).length;
  if (signCount !== 1) {
    add('RBK-KEYPOL', moduleFile('main.tf'), `kms:Sign이 ${signCount}번 나온다(서명 Allow 문 하나여야 한다)`);
  } else {
    const statement = statementAround(code, code.indexOf('kms:Sign'));
    const effect = /\bEffect\s*=\s*"(Allow|Deny)"/.exec(statement)?.[1];
    if (effect !== 'Allow') add('RBK-KEYPOL', moduleFile('main.tf'), `kms:Sign 문의 effect가 Allow가 아니다(${effect ?? '읽지 못함'})`);
    if (/\bEffect\s*=\s*"Deny"/.test(statement)) add('RBK-KEYPOL', moduleFile('main.tf'), 'kms:Sign 문이 Deny다');
    if (!/(?:Principal\s*=|principals\s*\{)/.test(statement)) add('RBK-KEYPOL', moduleFile('main.tf'), 'kms:Sign 문에 주체가 없다');
    if (!/operator_role_(?:names|arns)/.test(statement)) {
      add('RBK-KEYPOL', moduleFile('main.tf'), 'kms:Sign 문의 주체가 operator_role_names에서 온 역할이 아니다');
    }
    const actions = [...statement.matchAll(/kms:[A-Za-z*]+/g)].map((m) => m[0]);
    if (actions.some((action) => action !== 'kms:Sign')) {
      add('RBK-KEYPOL', moduleFile('main.tf'), `kms:Sign 문에 다른 KMS 동작이 있다: ${actions.join(', ')}`);
    }
    const principals = principalsInStatement(statement);
    if (principals.length !== 1) {
      add('RBK-KEYPOL', moduleFile('main.tf'), `kms:Sign 문의 주체가 하나가 아니다(읽은 주체: ${principals.join(', ') || '없음'})`);
    } else if (!/^arn:[^:]*:iam::[^:]*:role\//.test(principals[0]) && !/^local\.[A-Za-z0-9_]+$/.test(principals[0])) {
      add('RBK-KEYPOL', moduleFile('main.tf'), `kms:Sign 문의 주체가 IAM 역할 ARN이 아니다: ${principals[0]}`);
    }
  }
  // 감사 버킷 키(F027K)가 kms:*·데이터 키 동작을 쓰므로 금지는 운영자 키 정책 local 범위로 좁힌다(계획 §3.3).
  const operatorPolicyLocal = localValue(blocks, 'operator_key_policies') ?? '';
  const operatorAdminLocal = localValue(blocks, 'operator_key_admin_actions') ?? '';
  if (!operatorPolicyLocal) add('RBK-KEYPOL', moduleFile('main.tf'), '운영자 키 정책 local(operator_key_policies)이 없다');
  if (!operatorAdminLocal) add('RBK-KEYPOL', moduleFile('main.tf'), '운영자 키 관리 동작 local(operator_key_admin_actions)이 없다');
  if (operatorPolicyLocal.includes('kms:*') || operatorAdminLocal.includes('kms:*')) {
    add('RBK-KEYPOL', moduleFile('main.tf'), '운영자 키 정책에 kms:*가 있다');
  }
  for (const action of ['kms:Encrypt', 'kms:Decrypt', 'kms:GenerateDataKey']) {
    if (operatorPolicyLocal.includes(action) || operatorAdminLocal.includes(action)) {
      add('RBK-KEYPOL', moduleFile('main.tf'), `운영자 키 정책에 ${action}가 있다`);
    }
  }
  if (/(?:AWS|Principal)\s*=\s*"\*"/.test(code)) add('RBK-KEYPOL', moduleFile('main.tf'), '키 정책 Allow에 "*" 주체가 있다');
  if (/not_principals\s*\{|\bNotPrincipal\b/.test(code)) add('RBK-KEYPOL', moduleFile('main.tf'), '키 정책에 NotPrincipal이 있다');
  for (const action of ['kms:GetKeyPolicy', 'kms:ScheduleKeyDeletion']) {
    if (!code.includes(action)) add('RBK-KEYPOL', moduleFile('main.tf'), `키 관리 동작 ${action}이 없다`);
  }
  const adminAt = code.indexOf('kms:GetKeyPolicy');
  if (adminAt >= 0) {
    const adminActions = smallestArrayAround(code, adminAt);
    if (!adminActions) add('RBK-KEYPOL', moduleFile('main.tf'), '키 관리 동작 목록을 찾지 못했다');
    else if (adminActions.includes('kms:Sign')) add('RBK-KEYPOL', moduleFile('main.tf'), '키 관리 동작 목록에 kms:Sign이 있다');
    for (const statement of statementsIn(code).filter((s) => s.body.includes('kms:GetKeyPolicy'))) {
      if (statement.body.includes('kms:Sign')) add('RBK-KEYPOL', moduleFile('main.tf'), '키 관리 문 statement에 kms:Sign이 있다');
    }
  }

  // ---- RBK-IAM: Job 역할 신뢰·정책·Pod Identity ----
  const role = blockOf(blocks, 'resource', 'aws_iam_role', 'job');
  if (!role) {
    add('RBK-IAM', moduleFile('main.tf'), 'aws_iam_role.job 자원이 없다');
  } else {
    const trust = withPolicyDocs(blocks, role);
    for (const token of ['pods.eks.amazonaws.com', 'sts:AssumeRole', 'sts:TagSession']) {
      if (!trust.includes(token)) add('RBK-IAM', moduleFile('main.tf'), `Job 역할 신뢰에 ${token}이 없다`);
    }
    if (trust.includes('"*"')) add('RBK-IAM', moduleFile('main.tf'), 'Job 역할 신뢰에 "*"가 있다');
    if (!/aws_iam_role_policy_attachment/.test(code)) add('RBK-IAM', moduleFile('main.tf'), 'Job 정책을 역할에 붙이는 자원이 없다');
  }
  const jobPolicyBody = blockOf(blocks, 'resource', 'aws_iam_policy', 'job');
  if (!jobPolicyBody) {
    add('RBK-IAM', moduleFile('main.tf'), 'aws_iam_policy.job 자원이 없다');
  } else {
    const jobPolicy = withPolicyDocs(blocks, jobPolicyBody);
    const actionLists = [...jobPolicy.matchAll(/\b(?:Action|actions)\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].map((m) => m[1]);
    const actions = [...new Set(actionLists.flatMap(listValues))].sort();
    const expected = ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey', 's3:GetObject', 's3:PutObject', 's3:PutObjectRetention'];
    if (JSON.stringify(actions) !== JSON.stringify(expected)) {
      add('RBK-IAM', moduleFile('main.tf'), `Job 정책 동작이 ${expected.join('·')}가 아니다: ${actions.join(', ') || '없음'}`);
    }
    const expectedKms = ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'];
    const statements = statementsIn(jobPolicy);
    // S3 문장과 KMS 문장을 따로 읽어 자원·동작이 섞이지 않았는지 본다(계획 §3.3).
    const s3Statement = statements.find((s) => s.body.includes('aws_s3_bucket.audit.arn') && /s3:PutObject/.test(s.body));
    if (!s3Statement) {
      add('RBK-IAM', moduleFile('main.tf'), 'Job 정책에 앵커 버킷 S3 문장이 없다');
    } else {
      if (!s3Statement.body.includes('aws_s3_bucket.audit.arn}/runbook/v1/*')) {
        add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 S3 자원이 <앵커 버킷>/runbook/v1/*가 아니다');
      }
      const expectedS3 = ['s3:GetObject', 's3:PutObject', 's3:PutObjectRetention'];
      const s3Actions = [...new Set([...s3Statement.body.matchAll(/s3:[A-Za-z]+/g)].map((m) => m[0]))].sort();
      if (JSON.stringify(s3Actions) !== JSON.stringify(expectedS3)) {
        add('RBK-IAM', moduleFile('main.tf'), `Job 정책 S3 문장 동작이 ${expectedS3.join('·')}가 아니다: ${s3Actions.join(', ') || '없음'}`);
      }
      if (/kms:/.test(s3Statement.body)) add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 S3 문장에 KMS 동작이 섞였다');
    }
    const kmsStatement = statements.find((s) => s.body.includes('aws_kms_key.audit.arn'));
    if (!kmsStatement) {
      add('RBK-IAM', moduleFile('main.tf'), 'Job 정책에 감사 키 KMS 문장이 없다');
    } else {
      if (!/Resource\s*=\s*aws_kms_key\.audit\.arn/.test(kmsStatement.body)) {
        add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 KMS 문장 자원이 감사 키 ARN이 아니다');
      }
      if (JSON.stringify(kmsActionsIn(kmsStatement.body)) !== JSON.stringify(expectedKms)) {
        add('RBK-IAM', moduleFile('main.tf'), `Job 정책 KMS 문장 동작이 ${expectedKms.join('·')}가 아니다: ${kmsActionsIn(kmsStatement.body).join(', ') || '없음'}`);
      }
      if (/s3:GetObject|s3:PutObject|s3:PutObjectRetention/.test(kmsStatement.body)) {
        add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 KMS 문장에 S3 동작이 섞였다');
      }
    }
    if (/s3:DeleteObject|s3:BypassGovernanceRetention|s3:PutBucket/.test(jobPolicy)) {
      add('RBK-IAM', moduleFile('main.tf'), 'Job 정책에 동작 목록 밖 s3 권한이 있다');
    }
    const jobKmsActions = kmsActionsIn(jobPolicy);
    if (jobKmsActions.some((action) => !expectedKms.includes(action))) {
      add('RBK-IAM', moduleFile('main.tf'), `Job 정책에 동작 목록 밖 kms 권한이 있다: ${jobKmsActions.join(', ')}`);
    }
    if (!jobPolicy.includes('aws_s3_bucket.audit.arn}/runbook/v1/*')) {
      add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 자원이 <앵커 버킷>/runbook/v1/*가 아니다');
    }
    if (/Resource\s*=\s*"\*"|resources\s*=\s*\[[^\]]*"\*"/.test(jobPolicy)) {
      add('RBK-IAM', moduleFile('main.tf'), 'Job 정책 자원에 "*"가 있다');
    }
  }
  const assoc = blockOf(blocks, 'resource', 'aws_eks_pod_identity_association', 'job');
  if (!assoc) {
    add('RBK-IAM', moduleFile('main.tf'), 'aws_eks_pod_identity_association.job 자원이 없다');
  } else {
    const expected = [
      [/count\s*=\s*var\.create_pod_identity_association\s*\?\s*1\s*:\s*0/, 'Pod Identity가 create_pod_identity_association 스위치를 쓰지 않는다'],
      [/cluster_name\s*=\s*var\.cluster_name/, 'Pod Identity가 cluster_name 변수를 쓰지 않는다'],
      [/namespace\s*=\s*"ops-breakglass"/, 'Pod Identity 네임스페이스가 ops-breakglass가 아니다'],
      [/service_account\s*=\s*"ops-breakglass"/, 'Pod Identity 서비스 계정이 ops-breakglass가 아니다'],
      [/role_arn\s*=\s*aws_iam_role\.job\.arn/, 'Pod Identity가 Job 역할을 가리키지 않는다'],
    ];
    for (const [re, message] of expected) if (!re.test(assoc)) add('RBK-IAM', moduleFile('main.tf'), message);
    const clusterVar = variable(blocks, 'cluster_name') ?? '';
    const assocVar = variable(blocks, 'create_pod_identity_association') ?? '';
    if (defaultOf(clusterVar) !== '') add('RBK-IAM', moduleFile('variables.tf'), 'cluster_name 기본값이 빈 글이 아니다');
    if (defaultOf(assocVar) !== 'false') add('RBK-IAM', moduleFile('variables.tf'), 'create_pod_identity_association 기본값이 false가 아니다');
    if (!/(precondition|validation)\s*\{[^{}]*(var\.create_pod_identity_association[^{}]*var\.cluster_name|var\.cluster_name[^{}]*var\.create_pod_identity_association)/.test(
      `${assoc}\n${clusterVar}\n${assocVar}`,
    )) {
      add('RBK-IAM', moduleFile('main.tf'), 'Pod Identity를 켜면 cluster_name이 필요하다는 조건이 없다');
    }
  }

  // ---- RBK-BUCKET: Object Lock 7년·버전 관리·공개 차단·정책 ----
  const bucket = blockOf(blocks, 'resource', 'aws_s3_bucket', 'audit');
  if (!bucket) {
    add('RBK-BUCKET', moduleFile('main.tf'), 'aws_s3_bucket.audit 자원이 없다');
  } else {
    for (const [re, message] of [
      [/object_lock_enabled\s*=\s*true/, '앵커 버킷에 Object Lock이 켜지지 않았다'],
      [/force_destroy\s*=\s*false/, 'force_destroy가 false가 아니다'],
      [/bucket\s*=\s*local\.audit_bucket_name/, '버킷 이름이 local.audit_bucket_name이 아니다'],
    ]) {
      if (!re.test(bucket)) add('RBK-BUCKET', moduleFile('main.tf'), message);
    }
  }
  const versioning = blockOfType(blocks, 'aws_s3_bucket_versioning');
  if (!versioning) add('RBK-BUCKET', moduleFile('main.tf'), 'aws_s3_bucket_versioning 자원이 없다');
  else {
    if (!/aws_s3_bucket\.audit/.test(versioning)) add('RBK-BUCKET', moduleFile('main.tf'), '버전 관리가 앵커 버킷에 걸리지 않았다');
    if (!/status\s*=\s*"Enabled"/.test(versioning)) add('RBK-BUCKET', moduleFile('main.tf'), '버전 관리가 Enabled가 아니다');
  }
  const lock = blockOfType(blocks, 'aws_s3_bucket_object_lock_configuration');
  if (!lock) add('RBK-BUCKET', moduleFile('main.tf'), 'Object Lock 설정 자원이 없다');
  else {
    if (!/aws_s3_bucket\.audit/.test(lock)) add('RBK-BUCKET', moduleFile('main.tf'), 'Object Lock이 앵커 버킷에 걸리지 않았다');
    if (!/mode\s*=\s*"COMPLIANCE"/.test(lock)) add('RBK-BUCKET', moduleFile('main.tf'), 'Object Lock 모드가 COMPLIANCE가 아니다');
    if (!/years\s*=\s*7/.test(lock)) add('RBK-BUCKET', moduleFile('main.tf'), 'Object Lock 기본 보존이 7년이 아니다');
    if (/GOVERNANCE/.test(lock)) add('RBK-BUCKET', moduleFile('main.tf'), 'Object Lock 모드에 GOVERNANCE가 있다');
  }
  const publicAccess = blockOfType(blocks, 'aws_s3_bucket_public_access_block');
  if (!publicAccess) add('RBK-BUCKET', moduleFile('main.tf'), '공개 접근 차단 자원이 없다');
  else {
    for (const field of ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets']) {
      if (!new RegExp(`${field}\\s*=\\s*true`).test(publicAccess)) add('RBK-BUCKET', moduleFile('main.tf'), `공개 차단 ${field}가 true가 아니다`);
    }
  }
  const ownership = blockOfType(blocks, 'aws_s3_bucket_ownership_controls');
  if (!ownership) add('RBK-BUCKET', moduleFile('main.tf'), '버킷 소유권 설정 자원이 없다');
  else if (!/object_ownership\s*=\s*"BucketOwnerEnforced"/.test(ownership)) {
    add('RBK-BUCKET', moduleFile('main.tf'), '버킷 소유권이 BucketOwnerEnforced가 아니다');
  }
  // F027K: 앵커 버킷을 고객 관리 감사 키로 SSE-KMS하고, 감사 키는 회전·삭제 대기·좁힌 정책을 쓴다.
  const sse = blockOf(blocks, 'resource', 'aws_s3_bucket_server_side_encryption_configuration', 'audit');
  if (!sse) {
    add('RBK-BUCKET', moduleFile('main.tf'), '앵커 버킷 SSE 설정(aws_s3_bucket_server_side_encryption_configuration.audit)이 없다');
  } else {
    if (!/bucket\s*=\s*aws_s3_bucket\.audit\.id/.test(sse)) {
      add('RBK-BUCKET', moduleFile('main.tf'), 'SSE 설정이 앵커 버킷에 걸리지 않았다');
    }
    const rules = blocksNamed(sse, 'rule');
    if (rules.length !== 1) {
      add('RBK-BUCKET', moduleFile('main.tf'), `SSE rule이 ${rules.length}개다(하나여야 한다)`);
    } else {
      const defaults = blocksNamed(rules[0], 'apply_server_side_encryption_by_default');
      if (defaults.length !== 1) {
        add('RBK-BUCKET', moduleFile('main.tf'), `SSE apply_server_side_encryption_by_default가 ${defaults.length}개다(하나여야 한다)`);
      } else {
        if (!/sse_algorithm\s*=\s*"aws:kms"/.test(defaults[0])) {
          add('RBK-BUCKET', moduleFile('main.tf'), 'SSE 알고리즘이 aws:kms가 아니다');
        }
        if (!/kms_master_key_id\s*=\s*aws_kms_key\.audit\.arn/.test(defaults[0])) {
          add('RBK-BUCKET', moduleFile('main.tf'), 'SSE 키가 감사 키(aws_kms_key.audit.arn)가 아니다');
        }
      }
      if (!/bucket_key_enabled\s*=\s*true/.test(rules[0])) {
        add('RBK-BUCKET', moduleFile('main.tf'), 'SSE 버킷 키가 꺼져 있다');
      }
    }
  }
  const auditKey = blockOf(blocks, 'resource', 'aws_kms_key', 'audit');
  if (!auditKey) {
    add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키(aws_kms_key.audit)가 없다');
  } else {
    if (!/enable_key_rotation\s*=\s*true/.test(auditKey)) {
      add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 자동 회전이 꺼져 있다');
    }
    if (!/deletion_window_in_days\s*=\s*var\.key_deletion_window_in_days/.test(auditKey)) {
      add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 삭제 대기가 변수를 읽지 않는다');
    }
    if (!/policy\s*=\s*local\.audit_key_policy/.test(auditKey)) {
      add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 정책이 local.audit_key_policy가 아니다');
    }
  }
  const auditAlias = blockOf(blocks, 'resource', 'aws_kms_alias', 'audit');
  if (!auditAlias) {
    add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 별칭(aws_kms_alias.audit)이 없다');
  } else {
    if (!/name\s*=\s*"alias\/\$\{var\.name_prefix\}-audit-anchor"/.test(auditAlias)) {
      add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 별칭이 alias/<name_prefix>-audit-anchor가 아니다');
    }
    if (!/target_key_id\s*=\s*aws_kms_key\.audit\.key_id/.test(auditAlias)) {
      add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 별칭이 감사 키를 가리키지 않는다');
    }
  }
  const auditPolicy = localValue(blocks, 'audit_key_policy');
  if (!auditPolicy) {
    add('RBK-BUCKET', moduleFile('main.tf'), '감사 버킷 키 정책 local(audit_key_policy)이 없다');
  } else {
    // FIXTI ③(F-01-11 IR-01): 문장을 Sid별로 나눠 동작·주체를 정확한 집합으로 본다.
    // "동작이 들어 있는지"만 보면 Job 문장에 kms:ScheduleKeyDeletion을 더하거나 S3 문장에서 kms:DescribeKey를 빼도 통과한다.
    const expected = [
      {
        sid: 'AccountRootAdministersAuditKey',
        actions: ['kms:*'],
        principal: /^arn:\$\{local\.partition\}:iam::\$\{(?:local\.account_id|data\.aws_caller_identity\.current\.account_id)\}:root$/,
        principalLabel: '이 계정 루트(arn:<partition>:iam::<account>:root)',
      },
      {
        sid: 'S3UsesAuditKeyForRunbookAnchor',
        actions: ['kms:Decrypt', 'kms:DescribeKey', 'kms:Encrypt', 'kms:GenerateDataKey'],
        principal: /^s3\.amazonaws\.com$/,
        principalLabel: 's3.amazonaws.com 서비스 주체',
      },
      {
        sid: 'RunbookJobUsesAuditKey',
        actions: ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'],
        principal: /^aws_iam_role\.job$/,
        principalLabel: 'Job 역할(aws_iam_role.job)',
      },
    ];
    const bySid = new Map();
    for (const statement of statementsIn(auditPolicy)) {
      const sid = /\bSid"?\s*[=:]\s*"([^"]+)"/.exec(statement.body)?.[1];
      if (!sid) {
        add('RBK-BUCKET', moduleFile('main.tf'), '감사 키 정책 문장에 Sid가 없다');
        continue;
      }
      if (bySid.has(sid)) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 Sid가 겹친다: ${sid}`);
        continue;
      }
      bySid.set(sid, statement);
    }
    const knownSids = new Set(expected.map((e) => e.sid));
    for (const sid of bySid.keys()) {
      if (!knownSids.has(sid)) add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책에 모르는 Sid가 있다: ${sid}`);
    }
    for (const want of expected) {
      const statement = bySid.get(want.sid);
      if (!statement) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책에 ${want.sid} 문장이 없다`);
        continue;
      }
      if (statement.effect !== 'Allow') {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 ${want.sid} 문장의 Effect가 Allow가 아니다`);
      }
      const actions = kmsActionsIn(statement.body);
      if (JSON.stringify(actions) !== JSON.stringify(want.actions)) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 ${want.sid} 문장의 KMS 동작이 ${want.actions.join('·')}가 아니다: ${actions.join(', ') || '없음'}`);
      }
      if (want.sid !== 'AccountRootAdministersAuditKey' && actions.includes('kms:*')) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 ${want.sid} 문장에 루트 밖 kms:*가 있다`);
      }
      if (!/\bResource"?\s*[=:]\s*"\*"/.test(statement.body)) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 ${want.sid} 문장의 Resource가 "*"가 아니다`);
      }
      if (statement.principals.length !== 1 || !want.principal.test(statement.principals[0])) {
        add('RBK-BUCKET', moduleFile('main.tf'), `감사 키 정책 ${want.sid} 문장의 주체가 ${want.principalLabel}가 아니다: ${statement.principals.join(', ') || '없음'}`);
      }
      if (want.sid === 'S3UsesAuditKeyForRunbookAnchor' && !/kms:ViaService"?\s*=\s*"s3\.\$\{data\.aws_region\.current\.region\}\.amazonaws\.com"/.test(statement.body)) {
        add('RBK-BUCKET', moduleFile('main.tf'), '감사 키 정책 S3 문의 kms:ViaService가 s3.<지역>.amazonaws.com이 아니다');
      }
    }
    if (auditPolicy.includes('kms:Sign')) add('RBK-BUCKET', moduleFile('main.tf'), '감사 키 정책에 kms:Sign이 있다');
  }
  const bucketPolicyBody = blockOf(blocks, 'resource', 'aws_s3_bucket_policy', 'audit');
  if (!bucketPolicyBody) {
    add('RBK-BUCKET', moduleFile('main.tf'), 'aws_s3_bucket_policy.audit 자원이 없다');
  } else {
    const bucketPolicy = withPolicyDocs(blocks, bucketPolicyBody);
    const statements = statementsIn(bucketPolicy);
    if (!statements.some((s) => s.effect === 'Deny' && s.principals.includes('*') && /aws:SecureTransport/i.test(s.body) && /"false"/.test(s.body))) {
      add('RBK-BUCKET', moduleFile('main.tf'), 'TLS 아닌 요청을 거부하는 Deny 문이 없다');
    }
    if (
      !statements.some(
        (s) =>
          s.effect === 'Deny' &&
          /s3:DeleteObject/.test(s.body) &&
          /s3:DeleteObjectVersion/.test(s.body) &&
          /s3:BypassGovernanceRetention/.test(s.body),
      )
    ) {
      add('RBK-BUCKET', moduleFile('main.tf'), '삭제·보존 우회를 거부하는 Deny 문이 없다');
    }
    const allows = statements.filter((s) => s.effect === 'Allow');
    if (allows.length !== 1) {
      add('RBK-BUCKET', moduleFile('main.tf'), `버킷 정책 Allow 문이 ${allows.length}개다(Job 역할 하나여야 한다)`);
    } else {
      const allow = allows[0].body;
      if (!allow.includes('aws_iam_role.job.arn') && !allow.includes('local.job_role_arn')) {
        add('RBK-BUCKET', moduleFile('main.tf'), '버킷 정책 Allow 주체가 Job 역할이 아니다');
      }
      for (const action of ['s3:PutObject', 's3:PutObjectRetention', 's3:GetObject']) {
        if (!allow.includes(action)) add('RBK-BUCKET', moduleFile('main.tf'), `버킷 정책 Allow에 ${action}가 없다`);
      }
      if (!allow.includes('runbook/v1/*')) add('RBK-BUCKET', moduleFile('main.tf'), '버킷 정책 Allow 자원이 /runbook/v1/*가 아니다');
      if (/s3:\*/.test(allow)) add('RBK-BUCKET', moduleFile('main.tf'), '버킷 정책 Allow에 s3:*가 있다');
      if (/(?:AWS|Principal)"?\s*[=:]\s*"\*"/.test(allow)) add('RBK-BUCKET', moduleFile('main.tf'), '버킷 정책 Allow에 "*" 주체가 있다');
    }
  }

  // ---- RBK-TRAIL: 선택 CloudTrail ----
  const trail = blockOf(blocks, 'resource', 'aws_cloudtrail', 'runbook');
  if (!trail) {
    add('RBK-TRAIL', moduleFile('cloudtrail.tf'), 'aws_cloudtrail.runbook 자원이 없다');
  } else {
    const countLine = /^\s*count\s*=\s*(.+)$/m.exec(trail)?.[1] ?? '';
    if (!countLine.includes('var.cloudtrail_s3_bucket_name')) add('RBK-TRAIL', moduleFile('cloudtrail.tf'), 'CloudTrail이 로그 버킷 이름 변수로만 켜지지 않는다');
    for (const [re, message] of [
      [/is_multi_region_trail\s*=\s*true/, '다중 리전 추적이 아니다'],
      [/include_global_service_events\s*=\s*true/, '전역 서비스 사건을 넣지 않는다'],
      [/enable_logging\s*=\s*true/, '기록을 켜지 않는다'],
    ]) {
      if (!re.test(trail)) add('RBK-TRAIL', moduleFile('cloudtrail.tf'), message);
    }
    const selectors = blocksNamed(trail, 'advanced_event_selector');
    const covers = selectors.some((selector) => {
      const fields = new Map();
      for (const fieldBlock of blocksNamed(selector, 'field_selector')) {
        const field = /(?:^|\s)field\s*=\s*"([^"]+)"/.exec(fieldBlock)?.[1];
        const equals = /(?:^|\s)equals\s*=\s*(\[[^\]]*\])/.exec(fieldBlock)?.[1];
        if (field && equals) fields.set(field, new Set(listValues(equals)));
      }
      return (
        fields.get('eventCategory')?.has('Data') === true &&
        fields.get('resources.type')?.has('AWS::KMS::Key') === true &&
        fields.get('eventName')?.has('Sign') === true
      );
    });
    if (!covers) add('RBK-TRAIL', moduleFile('cloudtrail.tf'), '한 advanced_event_selector에 KMS Sign 데이터 선택자가 없다');
  }
  const trailVar = variable(blocks, 'cloudtrail_s3_bucket_name');
  if (trailVar === null) add('RBK-TRAIL', moduleFile('variables.tf'), 'cloudtrail_s3_bucket_name 변수가 없다');
  else if (defaultOf(trailVar) !== '') add('RBK-TRAIL', moduleFile('variables.tf'), 'CloudTrail 로그 버킷 기본값이 빈 글이 아니다');

  // ---- RBK-IAC: iac-check 워크플로·모듈 검증 틀·출력 ----
  if (!missing) {
    for (const name of REQUIRED_OUTPUTS) {
      if (!new RegExp(`\\boutput\\s+"${name}"`).test(source['outputs.tf'] ?? '')) {
        add('RBK-IAC', moduleFile('outputs.tf'), `출력 ${name}이 없다`);
      }
    }
  }
  const testPath = rel(MODULE, 'test/main.tf');
  if (!existsSync(fileAt(root, testPath))) {
    add('RBK-IAC', testPath, '모듈 검증 틀(test/main.tf)이 없다');
  } else {
    const testMain = stripComments(readFileSync(fileAt(root, testPath), 'utf8'));
    if (!/provider\s+"aws"\s*\{/.test(testMain)) add('RBK-IAC', testPath, '서울 provider가 없다');
    if (!/alias\s*=\s*"tokyo"/.test(testMain)) add('RBK-IAC', testPath, '도쿄 provider 별칭이 없다');
    if (!/providers\s*=\s*\{[^}]*aws\.tokyo\s*=\s*aws\.tokyo/.test(testMain)) {
      add('RBK-IAC', testPath, '모듈 호출이 aws.tokyo provider를 넘기지 않는다');
    }
  }
  if (!existsSync(fileAt(root, WORKFLOW))) {
    add('RBK-IAC', WORKFLOW, 'iac-check 워크플로가 없다');
  } else {
    const workflow = readFileSync(fileAt(root, WORKFLOW), 'utf8');
    const line = workflow.split(/\r?\n/).find((l) => /for module in infra\/modules\//.test(l));
    if (!line) add('RBK-IAC', WORKFLOW, '모듈 검증 줄이 없다');
    else if (!line.split(/[\s;]+/).includes(`${MODULE}/test`)) add('RBK-IAC', WORKFLOW, `모듈 줄에 ${MODULE}/test가 없다`);
    if (!/terraform\s+validate/.test(workflow)) add('RBK-IAC', WORKFLOW, 'terraform validate가 없다');
  }

  return problems;
}

function parseRoot(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error('--root에 값이 없다');
      return resolve(value);
    }
    throw new Error(`모르는 인자: ${argv[i]}`);
  }
  return process.cwd();
}

function main(argv) {
  let root;
  try {
    root = parseRoot(argv);
  } catch (error) {
    console.log(`쓰는 법: node tools/ci/iac-check.mjs [--root <저장소>]`);
    console.log(`오류: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  if (!existsSync(fileAt(root, MODULE))) {
    console.log(`오류: ${MODULE} 모듈 폴더가 없다(${root})`);
    return 2;
  }
  const problems = checkRunbookBreakglass(root);
  for (const problem of problems) console.log(`막음: ${problem.file}: ${problem.code}: ${problem.message}`);
  console.log(problems.length === 0 ? '통과: 비상 런북 모듈·스테이징·iac-check' : `실패: 문제 ${problems.length}개`);
  return problems.length === 0 ? 0 : 1;
}

await runIfMain(import.meta.url, () => main(process.argv.slice(2)));
