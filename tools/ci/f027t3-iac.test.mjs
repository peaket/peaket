// F-02-7-t3 ⑦~⑫: 비상 런북 Job의 KMS·IAM·앵커 버킷·CloudTrail·iac-check 정적 시험.
// F027K ①(계획 docs/review/plans/FIX-f027t3-s3-kms-2026-12-10.md §3.1·§3.3·§4): 앵커 버킷 SSE-KMS·감사 키·키 정책·Job KMS.
// 정본: docs/security/secrets-and-keys.md '비상 런북 운영자 서명 키', docs/infra.md §9 '비상 런북 통제',
// ADR-0053 결정 11·ADR-0102·ADR-0366 결정 8·ADR-0443·ADR-0449, 계획 docs/review/plans/F-02-7-t3.md §3.2·§4.2.
// - Terraform·AWS·Docker·클러스터는 부르지 않는다. HCL 파일을 읽고 블록을 잘라 보며, tools/ci/iac-check.mjs의
//   checkRunbookBreakglass(root)를 실제 저장소와 한 곳만 바꾼 임시 사본에 돌린다.
// - 기대값은 정본과 계획 §3.2에서 가져온다. 모듈 값에서 기대값을 만들지 않는다.
// 실행(저장소 뿌리): node --test tools/ci/f027t3-iac.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODULE = 'infra/modules/runbook-breakglass';
const MODULE_DIR = join(REPO, ...MODULE.split('/'));
const STAGING_DIR = join(REPO, 'infra', 'stacks', 'staging');
const WORKFLOW = join(REPO, '.github', 'workflows', 'iac-check.yml');
const MODULE_FILES = ['versions.tf', 'variables.tf', 'main.tf', 'cloudtrail.tf', 'outputs.tf'];
const OPERATOR_PREFIX = 'alias/peaket-runbook-operator-';
const TEMP_DIRS = [];

after(() => {
  for (const dir of TEMP_DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let checkerPromise;
async function checker() {
  checkerPromise ??= import('./iac-check.mjs');
  return checkerPromise;
}
const codeOf = (problem) => (problem && typeof problem === 'object' ? problem.code : String(problem));
function assertClean(problems) {
  assert.ok(Array.isArray(problems), `문제 목록이 배열이 아니다: ${typeof problems}`);
  assert.deepEqual(problems.map(codeOf), [], `문제가 있다: ${JSON.stringify(problems, null, 2)}`);
}
function assertHasCode(problems, code) {
  assert.ok(Array.isArray(problems), `문제 목록이 배열이 아니다: ${typeof problems}`);
  assert.ok(problems.some((p) => String(codeOf(p)).includes(code)), `${code} 문제가 없다: ${JSON.stringify(problems, null, 2)}`);
}

// ---- HCL 조각 읽기(f06-6-t3.test.mjs와 같은 방법: 주석을 지우고 문자열 밖 괄호만 센다) ----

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

function readCode(file) {
  assert.ok(existsSync(file), `파일이 없다: ${file.slice(REPO.length + 1).split('\\').join('/')}`);
  return stripComments(readFileSync(file, 'utf8'));
}
function loadModule() {
  for (const file of MODULE_FILES) assert.ok(existsSync(join(MODULE_DIR, file)), `모듈 파일이 없다: ${MODULE}/${file}`);
  const code = MODULE_FILES.map((file) => readCode(join(MODULE_DIR, file))).join('\n');
  return { code, blocks: blocksOf(code) };
}
function blockOf(blocks, kind, ...labels) {
  const found = blocks.filter((b) => b.kind === kind && labels.every((label, i) => b.labels[i] === label));
  assert.equal(found.length, 1, `${kind} ${labels.join('.')} 블록이 ${found.length}개다(하나여야 한다)`);
  return found[0].body;
}
const resource = (blocks, type, name) => blockOf(blocks, 'resource', type, name);
const resourceByType = (blocks, type) => {
  const found = blocks.filter((b) => b.kind === 'resource' && b.labels[0] === type);
  assert.equal(found.length, 1, `${type} 자원이 ${found.length}개다(하나여야 한다)`);
  return found[0].body;
};
const variable = (blocks, name) => blockOf(blocks, 'variable', name);

function withPolicyDocs(blocks, body) {
  const docs = [...body.matchAll(/data\.aws_iam_policy_document\.([A-Za-z0-9_-]+)/g)].map((m) => blockOf(blocks, 'data', 'aws_iam_policy_document', m[1]));
  return [body, ...docs].join('\n');
}
function countExpr(blocks, body) {
  const m = /^\s*count\s*=\s*(.+)$/m.exec(body);
  assert.ok(m, `count가 없다: ${body.slice(0, 80)}`);
  const locals = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const extra = [...m[1].matchAll(/local\.([A-Za-z0-9_]+)/g)].map((x) => new RegExp(`^\\s*${x[1]}\\s*=\\s*(.+)$`, 'm').exec(locals)?.[1] ?? '');
  return [m[1], ...extra].join(' ');
}
function defaultOf(body) {
  const m = /^\s*default\s*=\s*(.+)$/m.exec(body);
  if (!m) return undefined;
  const value = m[1].trim();
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(value);
  return s ? s[1] : value;
}
const listValues = (text) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);

/** locals의 이름 붙은 값(배열·객체·jsonencode({...}))을 글자로 돌려준다 */
function localValue(blocks, name) {
  const locals = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const m = new RegExp(`(?:^|\\n)\\s*${name}\\s*=\\s*`).exec(locals);
  assert.ok(m, `local.${name}이 없다`);
  const rest = locals.slice(m.index + m[0].length);
  const at = rest.startsWith('jsonencode(') ? rest.indexOf('{') : 0;
  assert.ok(at >= 0 && (rest[at] === '{' || rest[at] === '['), `local.${name}이 배열·객체가 아니다`);
  return balancedFrom(rest, at);
}

/** 정책 글에서 KMS 동작만 뽑는다(조건 키 kms:ViaService는 동작이 아니다) */
const kmsActionsIn = (text) =>
  [...new Set([...text.matchAll(/kms:[A-Za-z*]+/g)].map((m) => m[0]))].filter((action) => action !== 'kms:ViaService').sort();

// ---- 정책 문(statement) 읽기: jsonencode·JSON과 aws_iam_policy_document 두 꼴 ----

function principalTokens(text) {
  const literals = listValues(text).filter((v) => !['AWS', 'Service', 'Federated', 'CanonicalUser'].includes(v));
  // 따옴표 밖의 local./var./data./aws_iam_role. 식도 주체 하나로 센다(로컬 별칭을 쓰는 구현을 읽는다).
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
function docStatement(block) {
  const effect = /\beffect\s*=\s*"(Allow|Deny)"/.exec(block)?.[1] ?? 'Allow';
  const principals = [];
  for (const m of block.matchAll(/\bprincipals\s*\{/g)) {
    const p = balancedFrom(block, m.index + m[0].length - 1);
    const im = /\bidentifiers\s*=\s*/.exec(p);
    if (!im) continue;
    const at = im.index + im[0].length;
    // identifiers의 배열은 안쪽 문자열에 `]`(예: var.operator_role_names[each.key])가 있어도 balancedFrom으로 끝까지 읽는다.
    const idsText = p[at] === '[' ? balancedFrom(p, at) : (/^("[^"]*"|[^\n,}]+)/.exec(p.slice(at))?.[0] ?? '');
    principals.push(...principalTokens(idsText));
  }
  return { effect, principals, body: block };
}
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
  for (const m of text.matchAll(/(?:^|\n)\s*statement\s*\{/g)) out.push(docStatement(balancedFrom(text, m.index + m[0].length - 1)));
  return out;
}

/** 위치를 품는 중괄호 객체들(작은 것부터). 문자열 안 중괄호는 세지 않는다 */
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

/** kms:Sign 같은 글자를 품은 statement 객체(Effect·Principal이 함께 있는 가장 작은 객체) */
function statementAround(code, at) {
  const objects = objectsAround(code, at);
  return (
    objects.find((body) => /\bEffect\s*=\s*"(?:Allow|Deny)"/.test(body) && /(?:Principal\s*=|principals\s*\{)/.test(body)) ?? objects[0] ?? ''
  );
}

/** statement 객체에서 주체 목록을 읽는다(Principal = { ... }·Principal = "..."·principals { ... } 모두) */
function principalsInStatement(body) {
  if (/\bprincipals\s*\{/.test(body)) return docStatement(body).principals;
  const pm = /\bPrincipal"?\s*[=:]\s*/.exec(body);
  if (!pm) return [];
  const at = pm.index + pm[0].length;
  const principalText = body[at] === '{' ? balancedFrom(body, at) : (/^("[^"]*"|[^\s,}]+)/.exec(body.slice(at))?.[0] ?? '');
  return principalTokens(principalText);
}

/** 위치를 품는 가장 작은 배열([...]) */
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

/** 본문에서 이름이 붙은 중괄호 블록(예: advanced_event_selector)들 */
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

// ---- 임시 사본 ----

function tempTree() {
  assert.ok(existsSync(MODULE_DIR), `${MODULE} 모듈 폴더가 없다`);
  const root = mkdtempSync(join(tmpdir(), 'peaket-f027t3-iac-'));
  TEMP_DIRS.push(root);
  cpSync(MODULE_DIR, join(root, ...MODULE.split('/')), { recursive: true });
  mkdirSync(join(root, 'infra', 'stacks', 'staging'), { recursive: true });
  for (const name of readdirSync(STAGING_DIR)) {
    if (!/\.tf$/.test(name) && name !== 'terraform.tfvars.example') continue;
    cpSync(join(STAGING_DIR, name), join(root, 'infra', 'stacks', 'staging', name));
  }
  mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
  cpSync(WORKFLOW, join(root, '.github', 'workflows', 'iac-check.yml'));
  return root;
}

function mutate(root, rel, pattern, replacement) {
  const file = join(root, ...rel.split('/'));
  const before = readFileSync(file, 'utf8');
  const after = before.replace(pattern, replacement);
  assert.notEqual(after, before, `바꿀 글을 찾지 못했다: ${rel} ${pattern}`);
  writeFileSync(file, after, 'utf8');
}

/** 임시 사본에서 marker 뒤쪽 한 구간의 글만 바꾼다(같은 동작 목록이 키 정책과 Job 정책에 함께 있는 경우를 가른다) */
function mutateSection(root, rel, marker, pattern, replacement) {
  const file = join(root, ...rel.split('/'));
  const before = readFileSync(file, 'utf8');
  const at = before.indexOf(marker);
  assert.ok(at >= 0, `구간 표지를 찾지 못했다: ${rel} ${marker}`);
  const tail = before.slice(at);
  const after = tail.replace(pattern, replacement);
  assert.notEqual(after, tail, `바꿀 글을 찾지 못했다: ${rel} ${marker} ${pattern}`);
  writeFileSync(file, before.slice(0, at) + after, 'utf8');
}

// ===================== ⑦ 키 모양 =====================

test('F027T3 ⑦ 운영자 키는 ECC_NIST_P256·SIGN_VERIFY·multi_region이고 별칭이 alias/peaket-runbook-operator-<id>이며 대칭 키 종류·회전 값이 운영자 키 블록에 없다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assert.equal(typeof checkRunbookBreakglass, 'function', 'checkRunbookBreakglass를 내보내지 않는다');
  assertClean(checkRunbookBreakglass(REPO));

  const { code, blocks } = loadModule();
  const key = resource(blocks, 'aws_kms_key', 'operator');
  assert.match(key, /for_each\s*=\s*toset\(var\.operator_ids\)/);
  assert.match(key, /customer_master_key_spec\s*=\s*"ECC_NIST_P256"/);
  assert.match(key, /key_usage\s*=\s*"SIGN_VERIFY"/);
  assert.match(key, /multi_region\s*=\s*true/);
  assert.match(key, /deletion_window_in_days\s*=\s*var\.key_deletion_window_in_days/);
  assert.match(key, /policy\s*=\s*local\.operator_key_policies\[each\.key\]/);
  const alias = resource(blocks, 'aws_kms_alias', 'operator');
  assert.match(alias, new RegExp(`name\\s*=\\s*"${OPERATOR_PREFIX.replace(/[/-]/g, (c) => `\\${c}`)}\\$\\{each\\.key\\}"`));
  assert.match(alias, /target_key_id\s*=\s*aws_kms_key\.operator\[each\.key\]\.key_id/);
  assert.equal((code.match(/customer_master_key_spec\s*=\s*"ECC_NIST_P256"/g) ?? []).length, 1, '운영자 키 하나에만 비대칭 키 종류를 쓴다');
  // 감사 버킷 키(F027K)는 대칭·회전 키라 금지를 운영자 키 블록에만 건다(계획 FIX-f027t3-s3-kms §3.3).
  assert.doesNotMatch(code, /SYMMETRIC_DEFAULT|ENCRYPT_DECRYPT/, '비대칭 서명 키에 대칭 키 종류를 쓴다');
  const replicaKey = resource(blocks, 'aws_kms_replica_key', 'operator');
  for (const [name, body] of [
    ['aws_kms_key.operator', key],
    ['aws_kms_replica_key.operator', replicaKey],
  ]) {
    assert.doesNotMatch(body, /enable_key_rotation|rotation_period_in_days/, `운영자 서명 키(${name})에 회전 값을 둔다`);
  }
  const operatorIds = variable(blocks, 'operator_ids');
  assert.match(operatorIds, /type\s*=\s*list\(string\)/);
  assert.match(operatorIds, /validation\s*\{[\s\S]*op-key-/, 'operator_ids 검증이 op-key- 꼴을 보지 않는다');

  const root = tempTree();
  assertClean(checkRunbookBreakglass(root));
  mutate(root, `${MODULE}/main.tf`, /customer_master_key_spec\s*=\s*"ECC_NIST_P256"/, 'customer_master_key_spec = "SYMMETRIC_DEFAULT"');
  assertHasCode(checkRunbookBreakglass(root), 'RBK-KMS');
});

// ===================== ⑧ 도쿄 복제 =====================

test('F027T3 ⑧ 복제 키·복제 별칭은 aws.tokyo를 쓰고 primary_key_arn으로 서울 키를 가리키며 versions.tf·스테이징 provider가 도쿄 별칭을 준비한다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const { blocks } = loadModule();
  const replica = resource(blocks, 'aws_kms_replica_key', 'operator');
  assert.match(replica, /provider\s*=\s*aws\.tokyo/);
  assert.match(replica, /primary_key_arn\s*=\s*aws_kms_key\.operator\[each\.key\]\.arn/);
  assert.doesNotMatch(replica, /policy\s*=/, '복제 키는 원본 정책을 그대로 복제한다(정책을 따로 두지 않는다)');
  const replicaAlias = resource(blocks, 'aws_kms_alias', 'operator_replica');
  assert.match(replicaAlias, /provider\s*=\s*aws\.tokyo/);
  assert.match(replicaAlias, new RegExp(`name\\s*=\\s*"${OPERATOR_PREFIX.replace(/[/-]/g, (c) => `\\${c}`)}\\$\\{each\\.key\\}"`));
  assert.match(replicaAlias, /target_key_id\s*=\s*aws_kms_replica_key\.operator\[each\.key\]\.key_id/);

  const versions = readCode(join(MODULE_DIR, 'versions.tf'));
  assert.match(versions, /configuration_aliases\s*=\s*\[\s*aws\.tokyo\s*\]/);
  const providers = readCode(join(STAGING_DIR, 'providers.tf'));
  const providerBlocks = blocksOf(providers).filter((b) => b.kind === 'provider');
  assert.ok(
    providerBlocks.some((b) => /alias\s*=\s*"tokyo"/.test(b.body) && /region\s*=\s*"ap-northeast-1"/.test(b.body)),
    '스테이징 providers.tf에 aws.tokyo(도쿄) provider가 없다',
  );

  const root = tempTree();
  assertClean(checkRunbookBreakglass(root));
  mutate(root, `${MODULE}/main.tf`, /provider\s*=\s*aws\.tokyo/g, 'provider = aws');
  assertHasCode(checkRunbookBreakglass(root), 'RBK-REPLICA');
});

// ===================== ⑨ 키 정책 =====================

test('F027T3 ⑨ 키 정책은 그 운영자 역할 하나에만 kms:Sign을 주고 관리 문에 Sign이 없으며 운영자 키 정책 local에 kms:*·복호화·암호화·데이터 키 동작이 없다 [ASVS v5.0.0-13.3.2]', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const { code, blocks } = loadModule();
  assert.equal((code.match(/kms:Sign/g) ?? []).length, 1, 'kms:Sign은 운영자 서명 Allow 문 하나에만 있다');
  // RV-01: 글자 창이 아니라 kms:Sign을 품은 statement를 골라 effect·주체를 직접 본다.
  const signStatements = statementsIn(code).filter((s) => s.body.includes('kms:Sign'));
  assert.ok(signStatements.length <= 1, `kms:Sign을 품는 statement가 ${signStatements.length}개다(하나여야 한다)`);
  let signStatement;
  let signEffect;
  let signPrincipals = [];
  if (signStatements.length === 1) {
    signStatement = signStatements[0].body;
    signEffect = signStatements[0].effect;
    signPrincipals = [...new Set(signStatements[0].principals)];
  } else {
    signStatement = statementAround(code, code.indexOf('kms:Sign'));
    signEffect = /\bEffect\s*=\s*"(Allow|Deny)"/.exec(signStatement)?.[1];
    signPrincipals = [...new Set(principalsInStatement(signStatement))];
  }
  assert.ok(signStatement, 'kms:Sign을 품은 statement를 찾지 못했다');
  assert.equal(signEffect, 'Allow', `kms:Sign 문의 effect가 Allow가 아니다: ${signEffect ?? '읽지 못함'}`);
  assert.doesNotMatch(signStatement, /\bEffect\s*=\s*"Deny"/, 'kms:Sign 문이 Deny다');
  assert.match(signStatement, /(?:Principal\s*=|principals\s*\{)/, 'kms:Sign 문에 주체가 없다');
  const localsBody = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const signPrincipalSource = /local\./.test(signStatement) ? `${signStatement}\n${localsBody}` : signStatement;
  assert.match(signPrincipalSource, /operator_role_(?:names|arns)/, 'kms:Sign 문의 주체가 operator_role_names(또는 그 로컬)에서 온 역할이 아니다');
  assert.deepEqual([...signStatement.matchAll(/kms:[A-Za-z*]+/g)].map((m) => m[0]), ['kms:Sign'], 'kms:Sign 문에 다른 KMS 동작이 있다');
  assert.equal(signPrincipals.length, 1, `kms:Sign 문의 주체가 하나가 아니다(읽은 주체: ${signPrincipals.join(', ') || '없음'})`);
  if (/^arn:/.test(signPrincipals[0])) {
    assert.match(signPrincipals[0], /^arn:[^:]*:iam::[^:]*:role\//, `kms:Sign 문의 주체가 IAM 역할 ARN이 아니다: ${signPrincipals[0]}`);
    assert.match(signPrincipals[0], /operator_role_(?:names|arns)/, `kms:Sign 문의 주체가 운영자 역할이 아니다: ${signPrincipals[0]}`);
  } else {
    assert.match(signPrincipals[0], /^local\.[A-Za-z0-9_]+$/, `kms:Sign 문의 주체가 역할 ARN이나 그 로컬 별칭이 아니다: ${signPrincipals[0]}`);
  }
  assert.match(code, /var\.operator_role_names\s*\[|for\s+[A-Za-z0-9_, ]+\s+in\s+var\.operator_role_names/, '키 정책 주체가 operator_role_names를 쓰지 않는다');
  assert.match(code, /data\.aws_caller_identity\.current\.account_id/, '역할 ARN이 이 계정을 가리키지 않는다');
  // 감사 버킷 키(F027K)가 kms:*·데이터 키 동작을 쓰므로 금지는 운영자 키 정책 local 범위로 좁힌다(계획 FIX-f027t3-s3-kms §3.3).
  const operatorPolicyLocal = localValue(blocks, 'operator_key_policies');
  const operatorAdminLocal = localValue(blocks, 'operator_key_admin_actions');
  assert.match(operatorPolicyLocal, /"kms:Sign"/, '운영자 키 정책 local에 서명 문이 없다');
  assert.match(operatorAdminLocal, /"kms:GetKeyPolicy"/);
  assert.match(operatorAdminLocal, /"kms:ScheduleKeyDeletion"/);
  for (const action of ['kms:*', 'kms:Encrypt', 'kms:Decrypt', 'kms:GenerateDataKey']) {
    assert.equal(operatorPolicyLocal.includes(action), false, `운영자 키 정책 local에 ${action}가 있다`);
    assert.equal(operatorAdminLocal.includes(action), false, `운영자 키 관리 동작 local에 ${action}가 있다`);
  }
  assert.doesNotMatch(code, /(?:AWS|Principal)\s*=\s*"\*"/, '키 정책 Allow에 "*" 주체가 있다');
  assert.doesNotMatch(code, /not_principals\s*\{|\bNotPrincipal\b/, '키 정책에 NotPrincipal이 있다');
  // 관리 문: kms:GetKeyPolicy를 품은 statement/동작 목록에 kms:Sign이 없어야 한다(RV-01).
  assert.match(code, /kms:GetKeyPolicy/);
  assert.match(code, /kms:ScheduleKeyDeletion/);
  const adminStatements = statementsIn(code).filter((s) => s.body.includes('kms:GetKeyPolicy'));
  for (const s of adminStatements) assert.equal(s.body.includes('kms:Sign'), false, '관리 문 statement에 kms:Sign이 있다');
  const adminAt = code.indexOf('kms:GetKeyPolicy');
  const adminContainer = smallestArrayAround(code, adminAt) || statementAround(code, adminAt);
  assert.ok(adminContainer, '관리 동작 목록을 찾지 못했다');
  assert.equal(adminContainer.includes('kms:Sign'), false, '관리 동작 목록에 kms:Sign이 있다');

  const root = tempTree();
  assertClean(checkRunbookBreakglass(root));
  mutate(root, `${MODULE}/main.tf`, /kms:Sign/, 'kms:*');
  assertHasCode(checkRunbookBreakglass(root), 'RBK-KEYPOL');
});

// ===================== ⑩ Job IAM·Pod Identity =====================

test('F027T3 ⑩ Job 역할은 pods.eks.amazonaws.com만 믿고 s3 3동작은 <앵커 버킷>/runbook/v1/*에, 감사 키 KMS 3동작은 aws_kms_key.audit.arn에 주며 Pod Identity가 ops-breakglass/ops-breakglass에 붙는다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const { blocks } = loadModule();
  const role = resource(blocks, 'aws_iam_role', 'job');
  const trust = withPolicyDocs(blocks, role);
  assert.match(trust, /pods\.eks\.amazonaws\.com/);
  assert.match(trust, /sts:AssumeRole/);
  assert.match(trust, /sts:TagSession/);
  assert.doesNotMatch(trust, /"\*"/, 'Job 역할 신뢰 정책에 "*"가 있다');

  const policyBody = resource(blocks, 'aws_iam_policy', 'job');
  const policy = withPolicyDocs(blocks, policyBody);
  const actionLists = [...policy.matchAll(/\b(?:Action|actions)\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].map((m) => m[1]);
  assert.ok(actionLists.length > 0, 'Job 정책에 동작 칸이 없다');
  assert.doesNotMatch(policy, /\bNotAction\b|\bnot_actions\b/, 'Job 정책에 NotAction이 있다');
  const actions = [...new Set(actionLists.flatMap(listValues))].sort();
  assert.deepEqual(
    actions,
    ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey', 's3:GetObject', 's3:PutObject', 's3:PutObjectRetention'],
    `Job 정책 동작: ${actions.join(', ')}`,
  );
  const kmsActions = kmsActionsIn(policy);
  assert.deepEqual(kmsActions, ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], `Job 정책 KMS 동작: ${kmsActions.join(', ')}`);
  // S3 문장과 KMS 문장을 따로 읽어 자원이 서로 섞이지 않았는지 본다.
  const statements = statementsIn(policy);
  const s3Statement = statements.find((s) => s.body.includes('aws_s3_bucket.audit.arn') && /s3:PutObject/.test(s.body));
  assert.ok(s3Statement, 'Job 정책에 앵커 버킷 S3 문장이 없다');
  assert.ok(s3Statement.body.includes('aws_s3_bucket.audit.arn}/runbook/v1/*'), 'Job 정책 S3 자원이 <앵커 버킷>/runbook/v1/*가 아니다');
  const s3StatementActions = [...new Set([...s3Statement.body.matchAll(/s3:[A-Za-z]+/g)].map((m) => m[0]))].sort();
  assert.deepEqual(s3StatementActions, ['s3:GetObject', 's3:PutObject', 's3:PutObjectRetention'], `Job 정책 S3 문장 동작: ${s3StatementActions.join(', ')}`);
  assert.doesNotMatch(s3Statement.body, /kms:/, 'Job 정책 S3 문장에 KMS 동작이 섞였다');
  const kmsStatement = statements.find((s) => s.body.includes('aws_kms_key.audit.arn'));
  assert.ok(kmsStatement, 'Job 정책에 감사 키 KMS 문장이 없다');
  assert.match(kmsStatement.body, /Resource\s*=\s*aws_kms_key\.audit\.arn/, 'Job 정책 KMS 문장 자원이 감사 키가 아니다');
  const kmsStatementActions = kmsActionsIn(kmsStatement.body);
  assert.deepEqual(kmsStatementActions, ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], `Job 정책 KMS 문장 동작: ${kmsStatementActions.join(', ')}`);
  assert.doesNotMatch(kmsStatement.body, /s3:GetObject|s3:PutObject|s3:PutObjectRetention/, 'Job 정책 KMS 문장에 S3 동작이 섞였다');
  assert.doesNotMatch(policy, /s3:DeleteObject|s3:BypassGovernanceRetention|s3:PutBucket|kms:Encrypt/, '동작 목록 밖 s3·kms 권한이 있다');
  assert.doesNotMatch(policy, /Resource\s*=\s*"\*"|resources\s*=\s*\[[^\]]*"\*"/, 'Job 정책 자원에 "*"가 있다');

  const assoc = resource(blocks, 'aws_eks_pod_identity_association', 'job');
  assert.match(assoc, /count\s*=\s*var\.create_pod_identity_association\s*\?\s*1\s*:\s*0/);
  assert.match(assoc, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(assoc, /namespace\s*=\s*"ops-breakglass"/);
  assert.match(assoc, /service_account\s*=\s*"ops-breakglass"/);
  assert.match(assoc, /role_arn\s*=\s*aws_iam_role\.job\.arn/);
  assert.equal(defaultOf(variable(blocks, 'create_pod_identity_association')), 'false');
  assert.equal(defaultOf(variable(blocks, 'cluster_name')), '');
  const conditionText = `${assoc}\n${variable(blocks, 'cluster_name').body}\n${variable(blocks, 'create_pod_identity_association').body}`;
  assert.ok(
    /(precondition|validation)\s*\{[^{}]*(var\.create_pod_identity_association[^{}]*var\.cluster_name|var\.cluster_name[^{}]*var\.create_pod_identity_association)/.test(conditionText),
    'Pod Identity를 켜면 cluster_name이 필요하다는 조건이 없다',
  );
  assert.ok(
    blocks.some(
      (b) => b.kind === 'resource' && b.labels[0] === 'aws_iam_role_policy_attachment' && /aws_iam_role\.job\./.test(b.body) && /aws_iam_policy\.job\./.test(b.body),
    ),
    'Job 정책이 Job 역할에 붙지 않는다',
  );

  const root = tempTree();
  assertClean(checkRunbookBreakglass(root));
  mutate(root, `${MODULE}/main.tf`, /"pods\.eks\.amazonaws\.com"/, '"*"');
  assertHasCode(checkRunbookBreakglass(root), 'RBK-IAM');
});

// ===================== F027K ① 앵커 버킷 SSE-KMS·감사 키 =====================

test('F027K ① 앵커 버킷은 고객 관리 감사 키(alias/<name_prefix>-audit-anchor)로 SSE-KMS이고 bucket key를 켜며, 감사 키는 회전·삭제 대기·루트/S3 ViaService/Job 셋 문장 정책이고 Job IAM이 KMS 3동작을 더한다', async () => {
  const { checkRunbookBreakglass } = await checker();

  const { code, blocks } = loadModule();

  // ㉮ SSE 설정: 앵커 버킷에만, aws:kms, 감사 키 ARN, 버킷 키
  const sse = resourceByType(blocks, 'aws_s3_bucket_server_side_encryption_configuration');
  assert.match(sse, /bucket\s*=\s*aws_s3_bucket\.audit\.id/, 'SSE 설정이 앵커 버킷에 걸리지 않았다');
  const sseRules = blocksNamed(sse, 'rule');
  assert.equal(sseRules.length, 1, `SSE rule이 ${sseRules.length}개다(하나여야 한다)`);
  const sseDefaults = blocksNamed(sseRules[0], 'apply_server_side_encryption_by_default');
  assert.equal(sseDefaults.length, 1, `apply_server_side_encryption_by_default가 ${sseDefaults.length}개다(하나여야 한다)`);
  assert.match(sseDefaults[0], /sse_algorithm\s*=\s*"aws:kms"/, 'SSE 알고리즘이 aws:kms가 아니다');
  assert.match(sseDefaults[0], /kms_master_key_id\s*=\s*aws_kms_key\.audit\.arn/, 'SSE 키가 감사 키 ARN이 아니다');
  assert.match(sseRules[0], /bucket_key_enabled\s*=\s*true/, '버킷 키가 꺼져 있다');
  assert.match(code, /data\s+"aws_region"\s+"current"\s*\{/, 'kms:ViaService에 쓸 data.aws_region.current가 없다');

  // ㉯ 감사 키: 대칭 기본값(종류·용도 미지정)·자동 회전·삭제 대기·정책 local
  const auditKey = resource(blocks, 'aws_kms_key', 'audit');
  assert.match(auditKey, /description\s*=\s*"PEAKET runbook audit anchor bucket \(SSE-KMS\)"/, '감사 키 설명이 계획과 다르다');
  assert.match(auditKey, /enable_key_rotation\s*=\s*true/, '감사 키 자동 회전이 꺼져 있다');
  assert.match(auditKey, /deletion_window_in_days\s*=\s*var\.key_deletion_window_in_days/, '감사 키 삭제 대기가 변수를 읽지 않는다');
  assert.match(auditKey, /policy\s*=\s*local\.audit_key_policy/, '감사 키 정책이 local.audit_key_policy가 아니다');
  assert.match(auditKey, /tags\s*=\s*var\.tags/);
  assert.doesNotMatch(auditKey, /multi_region|customer_master_key_spec|key_usage/, '감사 키에 다중 리전·비대칭 설정을 둔다');

  // ㉰ 별칭
  const auditAlias = resource(blocks, 'aws_kms_alias', 'audit');
  assert.match(auditAlias, /name\s*=\s*"alias\/\$\{var\.name_prefix\}-audit-anchor"/, '감사 키 별칭 이름이 alias/${var.name_prefix}-audit-anchor가 아니다');
  assert.match(auditAlias, /target_key_id\s*=\s*aws_kms_key\.audit\.key_id/, '감사 키 별칭이 감사 키를 가리키지 않는다');

  // ㉱ 키 정책: 정확히 세 문장(계정 루트 관리·S3 ViaService·Job)
  const policyText = localValue(blocks, 'audit_key_policy');
  const keyStatements = statementsIn(policyText);
  assert.equal(keyStatements.length, 3, `감사 키 정책 문장이 ${keyStatements.length}개다(셋이어야 한다)`);
  const bySid = (sid) => {
    const found = keyStatements.filter((s) => s.body.includes(`"${sid}"`));
    assert.equal(found.length, 1, `감사 키 정책에 ${sid} 문장이 ${found.length}개다(하나여야 한다)`);
    return found[0];
  };
  const rootStatement = bySid('AccountRootAdministersAuditKey');
  assert.equal(rootStatement.effect, 'Allow', '계정 루트 관리 문의 effect');
  assert.deepEqual(kmsActionsIn(rootStatement.body), ['kms:*'], '계정 루트 관리 문의 KMS 동작');
  assert.match(rootStatement.body, /Resource\s*=\s*"\*"/);
  assert.equal(rootStatement.principals.length, 1, `계정 루트 관리 문 주체: ${rootStatement.principals.join(', ') || '없음'}`);
  assert.match(
    rootStatement.principals[0],
    /^arn:\$\{local\.partition\}:iam::\$\{(?:local\.account_id|data\.aws_caller_identity\.current\.account_id)\}:root$/,
    `계정 루트 관리 문 주체가 이 계정 루트가 아니다: ${rootStatement.principals[0]}`,
  );
  const s3KeyStatement = bySid('S3UsesAuditKeyForRunbookAnchor');
  assert.equal(s3KeyStatement.effect, 'Allow', 'S3 ViaService 문의 effect');
  assert.deepEqual(kmsActionsIn(s3KeyStatement.body), ['kms:Decrypt', 'kms:DescribeKey', 'kms:Encrypt', 'kms:GenerateDataKey'], 'S3 문의 KMS 동작');
  assert.ok(s3KeyStatement.principals.includes('s3.amazonaws.com'), `S3 문 주체: ${s3KeyStatement.principals.join(', ') || '없음'}`);
  assert.match(s3KeyStatement.body, /StringEquals/, 'S3 문에 StringEquals 조건이 없다');
  assert.match(
    s3KeyStatement.body,
    /kms:ViaService"?\s*=\s*"s3\.\$\{data\.aws_region\.current\.region\}\.amazonaws\.com"/,
    'S3 문의 kms:ViaService가 s3.<지역>.amazonaws.com이 아니다',
  );
  assert.match(s3KeyStatement.body, /Resource\s*=\s*"\*"/);
  const jobKeyStatement = bySid('RunbookJobUsesAuditKey');
  assert.equal(jobKeyStatement.effect, 'Allow', 'Job 키 정책 문의 effect');
  assert.deepEqual(kmsActionsIn(jobKeyStatement.body), ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], 'Job 키 정책 문의 KMS 동작');
  assert.ok(jobKeyStatement.principals.includes('aws_iam_role.job'), `Job 키 정책 문 주체: ${jobKeyStatement.principals.join(', ') || '없음'}`);
  assert.match(jobKeyStatement.body, /Resource\s*=\s*"\*"/);
  assert.equal(policyText.includes('kms:Sign'), false, '감사 키 정책에 kms:Sign이 있다');

  // ㉲ Job IAM: 기존 S3 3동작 + 감사 키 KMS 3동작
  const jobPolicy = withPolicyDocs(blocks, resource(blocks, 'aws_iam_policy', 'job'));
  const jobActions = [
    ...new Set([...jobPolicy.matchAll(/\b(?:Action|actions)\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].flatMap((m) => listValues(m[1]))),
  ].sort();
  assert.deepEqual(
    jobActions,
    ['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey', 's3:GetObject', 's3:PutObject', 's3:PutObjectRetention'],
    `Job 정책 동작: ${jobActions.join(', ')}`,
  );
  assert.ok(jobPolicy.includes('aws_s3_bucket.audit.arn}/runbook/v1/*'), 'Job 정책에 기존 S3 자원이 남아 있지 않다');
  assert.match(jobPolicy, /Resource\s*=\s*aws_kms_key\.audit\.arn/, 'Job 정책 KMS 자원이 감사 키 ARN이 아니다');
  assert.equal((code.match(/kms:Sign/g) ?? []).length, 1, '감사 키를 더하면서 kms:Sign이 늘었다(운영자 서명 가드가 약해졌다)');

  // ㉳ 실제 저장소가 검사기를 통과한다
  assertClean(checkRunbookBreakglass(REPO));

  // 검사기 변이 여섯: 계획 §4의 변이마다 임시 사본 하나를 만들어 새 검사가 막는지 본다(원본은 건드리지 않는다)
  const mutated = (apply, expected) => {
    const root = tempTree();
    assertClean(checkRunbookBreakglass(root));
    apply(root);
    assertHasCode(checkRunbookBreakglass(root), expected);
  };
  mutated(
    (root) => mutate(root, `${MODULE}/main.tf`, /\r?\nresource\s+"aws_s3_bucket_server_side_encryption_configuration"\s+"audit"\s*\{[\s\S]*?\r?\n\}(?=\r?\n)/, ''),
    'RBK-BUCKET',
  );
  mutated((root) => mutate(root, `${MODULE}/main.tf`, /sse_algorithm\s*=\s*"aws:kms"/, 'sse_algorithm = "AES256"'), 'RBK-BUCKET');
  mutated(
    (root) => mutate(root, `${MODULE}/main.tf`, /kms_master_key_id\s*=\s*aws_kms_key\.audit\.arn/, 'kms_master_key_id = aws_kms_key.other.arn'),
    'RBK-BUCKET',
  );
  mutated((root) => mutate(root, `${MODULE}/main.tf`, /enable_key_rotation\s*=\s*true/, 'enable_key_rotation = false'), 'RBK-BUCKET');
  mutated(
    (root) =>
      mutateSection(
        root,
        `${MODULE}/main.tf`,
        'resource "aws_iam_policy" "job"',
        /\bAction\s*=\s*\[([^\]]*"kms:GenerateDataKey"[^\]]*)\]/,
        'Action = [$1, "kms:Encrypt"]',
      ),
    'RBK-IAM',
  );
  mutated(
    (root) => mutateSection(root, `${MODULE}/main.tf`, 'OperatorSignsRunbookBundles', /"kms:Sign"\s*\]/, '"kms:Sign", "kms:Decrypt"]'),
    'RBK-KEYPOL',
  );
});

// ---- FIXTI ③ F-01-11 IR-01: 감사 키 정책 문장을 Sid별 동작 집합까지 본다 ----
// 지금 검사기는 audit_key_policy에 kms:Decrypt·kms:GenerateDataKey가 "있는지"만 보므로,
// Job 문장에 kms:ScheduleKeyDeletion을 더해도, S3 문장에서 kms:DescribeKey를 빼도 통과한다.
// 문장을 Sid별로 나눠 정확한 동작 집합을 보게 되면 두 변이 모두 RBK-BUCKET이어야 한다.
test('FIXTI ③ 감사 키 정책은 Sid별 문장의 동작 집합을 정확히 보고, Job 문장의 추가 동작과 S3 문장의 빠진 동작을 RBK-BUCKET으로 막는다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const mutatedJob = tempTree();
  assertClean(checkRunbookBreakglass(mutatedJob));
  mutateSection(
    mutatedJob,
    `${MODULE}/main.tf`,
    'Sid    = "RunbookJobUsesAuditKey"',
    /"kms:GenerateDataKey",\n/,
    '"kms:GenerateDataKey",\n          "kms:ScheduleKeyDeletion",\n',
  );
  assertHasCode(checkRunbookBreakglass(mutatedJob), 'RBK-BUCKET');

  const mutatedS3 = tempTree();
  assertClean(checkRunbookBreakglass(mutatedS3));
  mutateSection(mutatedS3, `${MODULE}/main.tf`, 'Sid    = "S3UsesAuditKeyForRunbookAnchor"', /^ *"kms:DescribeKey",\n/m, '');
  assertHasCode(checkRunbookBreakglass(mutatedS3), 'RBK-BUCKET');
});

// ===================== ⑪ 앵커 버킷·정책 =====================

test('F027T3 ⑪ 앵커 버킷은 Object Lock COMPLIANCE 7년·버전 관리·공개 차단·BucketOwnerEnforced이고 정책이 TLS 아닌 요청과 삭제를 거부하며 Allow는 Job 역할 하나다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const { blocks } = loadModule();
  const bucket = resource(blocks, 'aws_s3_bucket', 'audit');
  assert.match(bucket, /object_lock_enabled\s*=\s*true/);
  assert.match(bucket, /force_destroy\s*=\s*false/);
  assert.match(bucket, /bucket\s*=\s*local\.audit_bucket_name/);

  const versioning = resourceByType(blocks, 'aws_s3_bucket_versioning');
  assert.match(versioning, /aws_s3_bucket\.audit/, '버전 관리가 앵커 버킷에 걸리지 않았다');
  assert.match(versioning, /status\s*=\s*"Enabled"/);

  const lock = resourceByType(blocks, 'aws_s3_bucket_object_lock_configuration');
  assert.match(lock, /aws_s3_bucket\.audit/);
  assert.match(lock, /mode\s*=\s*"COMPLIANCE"/);
  assert.match(lock, /years\s*=\s*7/);
  assert.doesNotMatch(lock, /GOVERNANCE/, 'Object Lock 모드가 준수(COMPLIANCE)가 아니다');

  const publicAccess = resourceByType(blocks, 'aws_s3_bucket_public_access_block');
  for (const field of ['block_public_acls', 'block_public_policy', 'ignore_public_acls', 'restrict_public_buckets']) {
    assert.match(publicAccess, new RegExp(`${field}\\s*=\\s*true`), `공개 차단 ${field}`);
  }
  const ownership = resourceByType(blocks, 'aws_s3_bucket_ownership_controls');
  assert.match(ownership, /object_ownership\s*=\s*"BucketOwnerEnforced"/);

  const policy = withPolicyDocs(blocks, resource(blocks, 'aws_s3_bucket_policy', 'audit'));
  const statements = statementsIn(policy);
  assert.ok(
    statements.some((s) => s.effect === 'Deny' && s.principals.includes('*') && /aws:SecureTransport/i.test(s.body) && /"false"/.test(s.body)),
    'TLS 아닌 요청을 거부하는 Deny 문이 없다',
  );
  assert.ok(
    statements.some(
      (s) =>
        s.effect === 'Deny' &&
        /s3:DeleteObject/.test(s.body) &&
        /s3:DeleteObjectVersion/.test(s.body) &&
        /s3:BypassGovernanceRetention/.test(s.body),
    ),
    '삭제·보존 우회를 거부하는 Deny 문이 없다',
  );
  const allows = statements.filter((s) => s.effect === 'Allow');
  assert.equal(allows.length, 1, `Allow 문이 ${allows.length}개다(Job 역할 하나여야 한다)`);
  assert.ok(allows[0].body.includes('aws_iam_role.job.arn') || allows[0].body.includes('local.job_role_arn'), 'Allow 주체가 Job 역할이 아니다');
  assert.match(allows[0].body, /s3:PutObject/);
  assert.match(allows[0].body, /s3:PutObjectRetention/);
  assert.match(allows[0].body, /s3:GetObject/);
  assert.ok(allows[0].body.includes('runbook/v1/*'), 'Allow 자원이 /runbook/v1/*가 아니다');
  assert.doesNotMatch(allows[0].body, /"Action"\s*:\s*"s3:\*"|Action\s*=\s*"s3:\*"|s3:\*/, 'Allow에 s3:*가 있다');
  assert.doesNotMatch(allows[0].body, /(?:AWS|Principal)"?\s*[=:]\s*"\*"/, 'Allow에 "*" 주체가 있다');

  const root = tempTree();
  assertClean(checkRunbookBreakglass(root));
  mutate(root, `${MODULE}/main.tf`, /mode\s*=\s*"COMPLIANCE"/, 'mode = "GOVERNANCE"');
  assertHasCode(checkRunbookBreakglass(root), 'RBK-BUCKET');
});

// ===================== ⑫ CloudTrail·iac-check =====================

test('F027T3 ⑫ CloudTrail은 로그 버킷 이름이 있을 때만 다중 리전·전역 사건·Sign 데이터 선택자로 서고, iac-check가 새 모듈 test/ 틀을 검증하며 CLI가 0으로 끝난다', async () => {
  const { checkRunbookBreakglass } = await checker();
  assertClean(checkRunbookBreakglass(REPO));

  const { blocks } = loadModule();
  const trail = resource(blocks, 'aws_cloudtrail', 'runbook');
  assert.match(countExpr(blocks, trail), /var\.cloudtrail_s3_bucket_name/, 'CloudTrail이 로그 버킷 이름 변수로만 켜지지 않는다');
  assert.match(trail, /is_multi_region_trail\s*=\s*true/);
  assert.match(trail, /include_global_service_events\s*=\s*true/);
  assert.match(trail, /enable_logging\s*=\s*true/);
  assert.match(trail, /advanced_event_selector\s*\{/);
  // RV-02: 블록 안의 field/equals를 직접 읽어 한 선택자 안에 세 조건이 함께 있는지 본다.
  const selectors = blocksNamed(trail, 'advanced_event_selector');
  assert.ok(selectors.length > 0, 'advanced_event_selector 블록이 없다');
  const fieldsOf = (selector) => {
    const fields = new Map();
    for (const fieldBlock of blocksNamed(selector, 'field_selector')) {
      const field = /(?:^|\s)field\s*=\s*"([^"]+)"/.exec(fieldBlock)?.[1];
      const equals = /(?:^|\s)equals\s*=\s*(\[[^\]]*\])/.exec(fieldBlock)?.[1];
      if (!field || !equals) continue;
      fields.set(field, new Set(listValues(equals)));
    }
    return fields;
  };
  const selectorCovering = selectors.find((selector) => {
    const fields = fieldsOf(selector);
    return (
      fields.get('eventCategory')?.has('Data') === true &&
      fields.get('resources.type')?.has('AWS::KMS::Key') === true &&
      fields.get('eventName')?.has('Sign') === true
    );
  });
  assert.ok(selectorCovering, '한 advanced_event_selector 블록에 eventCategory=Data·resources.type=AWS::KMS::Key·eventName=Sign이 함께 있지 않다');
  assert.equal(defaultOf(variable(blocks, 'cloudtrail_s3_bucket_name')), '', 'CloudTrail 로그 버킷 기본값은 비어 있어야 한다');

  const workflow = readFileSync(WORKFLOW, 'utf8');
  const line = workflow.split(/\r?\n/).find((l) => /for module in infra\/modules\//.test(l));
  assert.ok(line, 'iac-check에 모듈 검증 줄이 없다');
  assert.ok(line.split(/[\s;]+/).includes('infra/modules/runbook-breakglass/test'), `iac-check 모듈 줄에 새 test/ 틀이 없다: ${line.trim()}`);
  assert.match(workflow, /terraform\s+validate/);

  const cli = join(REPO, 'tools', 'ci', 'iac-check.mjs');
  assert.ok(existsSync(cli), 'tools/ci/iac-check.mjs가 없다');
  const result = spawnSync(process.execPath, ['tools/ci/iac-check.mjs'], { cwd: REPO, encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `iac-check가 실제 저장소에서 0으로 끝나지 않는다:\n${result.stdout}\n${result.stderr}`);

  const trailRoot = tempTree();
  assertClean(checkRunbookBreakglass(trailRoot));
  mutate(trailRoot, `${MODULE}/cloudtrail.tf`, /is_multi_region_trail\s*=\s*true/, 'is_multi_region_trail = false');
  assertHasCode(checkRunbookBreakglass(trailRoot), 'RBK-TRAIL');

  const workflowRoot = tempTree();
  assertClean(checkRunbookBreakglass(workflowRoot));
  mutate(workflowRoot, '.github/workflows/iac-check.yml', /infra\/modules\/runbook-breakglass\/test/g, '');
  assertHasCode(checkRunbookBreakglass(workflowRoot), 'RBK-IAC');
});
