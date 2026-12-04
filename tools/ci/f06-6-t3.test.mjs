// GAT-250 F-06-6 ⑬~⑰: 알림 발송 T3 설계의 정적 시험. SES identity·DKIM·SNS·발송 IAM Terraform 모듈, 스테이징 스택 스위치, 켜기·키 교체 런북.
// 정본: ADR-0420 결정 3·4·5·7, ADR-0387 결정 2, docs/features/notify.md §4.4·§4.9.3·§11, docs/security/secrets-and-keys.md 'Amazon SES 발송 권한(IAM 역할)',
// 계획 docs/review/plans/F-06-6.md §12.4.3·§12.4.4·§12.4.7·§12.6 RC-9~RC-13·§12.8 ⑬~⑰.
// - Terraform·AWS·네트워크·Docker를 부르지 않는다. 파일을 읽어 HCL 블록을 잘라 본다(주석은 지우고 본다: 주석에 적은 이름은 설정이 아니다).
// - terraform fmt·validate와 Trivy 설정 검사는 이 시험 밖의 게이트(계획 §12.9)다.
// 실행(저장소 뿌리): node --test tools/ci/f06-6-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MODULE_DIR = join(REPO, 'infra', 'modules', 'notify-ses');
const MODULE_FILES = ['versions.tf', 'variables.tf', 'main.tf', 'outputs.tf'];
const STAGING_DIR = join(REPO, 'infra', 'stacks', 'staging');
const IAC_CHECK = join(REPO, '.github', 'workflows', 'iac-check.yml');
const CORE_CONFIG = join(REPO, 'services', 'core-svc', 'src', 'modules', 'notify', 'adapters', 'config.ts');
const RUNBOOK = join(REPO, 'docs', 'runbooks', 'F-06-6-notify-providers.md');
const SENDER_VALUES = join(REPO, 'deploy', 'workloads', 'core-notify-sender', 'values.yaml');

// ---- 정본 값(ADR-0420·notify §4.4·§4.9.3) ----
/** SES 결과 사건 다섯(notify §4.9.3 대응표, ADR-0420 결정 3). 더도 덜도 아니다 */
const SES_EVENTS = ['BOUNCE', 'COMPLAINT', 'DELIVERY', 'DELIVERY_DELAY', 'REJECT'];
/** 발송 IAM 동작 둘(ADR-0420 결정 4) */
const SEND_ACTIONS = ['ses:SendEmail', 'ses:SendRawEmail'];
/** 결과 웹훅 입구(gw-partner, notify §4.9.3) */
const WEBHOOK_OK = ['https://partner-api.staging.peaket.example/v1/notify-webhooks/ses', 'https://partner-api.peaket.example/v1/notify-webhooks/ses'];
const WEBHOOK_BAD = [
  'http://partner-api.peaket.example/v1/notify-webhooks/ses',
  'https://partner-api.peaket.example/v1/notify-webhooks/ses/',
  'https://partner-api.peaket.example/v1/notify-webhooks/sms',
  'https://partner-api.peaket.example/x/v1/notify-webhooks/ses',
  'https://partner-api.peaket.example/v1/notify-webhooks/ses?x=1',
  'https:///v1/notify-webhooks/ses',
];
/** notify_env 출력의 키 여섯(계획 §12.4.3, core-svc config.ts의 상수 이름) */
const NOTIFY_ENV_KEYS = ['PEAKET_NOTIFY_MAIL_FROM', 'PEAKET_NOTIFY_MAIL_FROM_DOMAIN', 'PEAKET_NOTIFY_MAIL_PROVIDER', 'PEAKET_SES_CONFIGURATION_SET', 'PEAKET_SES_REGION', 'PEAKET_SES_SNS_TOPIC_ARN'];
/** 런북에 있어야 할 비밀 경로(ADR-0420 결정 6): 발송 배포 단위 다섯과 문자 셋, 데모 허용 목록 하나 */
const SOLAPI_SECRET_PATHS = ['notify/solapi-api-key', 'notify/solapi-api-secret', 'notify/solapi-webhook-secret'];

// ---- HCL 조각 읽기 ----

/**
 * 주석(#, //, /* *\/)을 지우고 글자(문자열·heredoc)는 그대로 둔 본문을 돌려준다.
 * 중괄호 짝 맞추기는 문자열 밖에서만 센다.
 */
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

/** 문자열 끝 위치(여는 따옴표 위치를 받아 닫는 따옴표 위치를 돌려준다) */
function stringEnd(code, at) {
  let j = at + 1;
  while (j < code.length && code[j] !== '"') j += code[j] === '\\' ? 2 : 1;
  return j;
}

/** 여는 괄호({ 또는 [) 위치에서 짝이 맞는 닫는 괄호까지(문자열 안의 괄호는 세지 않는다) */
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

// ---- 정책 문(statement) 읽기: jsonencode·JSON의 Statement 배열과 aws_iam_policy_document의 statement 블록 두 꼴 ----

/** 주체 글의 문자열 값들. local.X는 locals 정의의 문자열로 푼다. JSON 꼴의 주체 종류 키(AWS·Service …)는 값이 아니다 */
function principalTokens(text, locals) {
  const literals = (t) => listValues(t).filter((v) => !['AWS', 'Service', 'Federated', 'CanonicalUser'].includes(v));
  const out = literals(text);
  for (const m of text.matchAll(/local\.([A-Za-z0-9_]+)/g)) {
    const def = new RegExp(`^\\s*${m[1]}\\s*=\\s*(.+)$`, 'm').exec(locals);
    if (def) out.push(...literals(def[1]));
  }
  return out;
}
/** jsonencode·JSON 꼴의 문 하나 */
function jsonStatement(obj, locals) {
  const effect = /\bEffect"?\s*[=:]\s*"(Allow|Deny)"/.exec(obj)?.[1];
  const pm = /\bPrincipal"?\s*[=:]\s*/.exec(obj);
  let principalText = '';
  if (pm) {
    const at = pm.index + pm[0].length;
    principalText = obj[at] === '{' ? balancedFrom(obj, at) : (/^("[^"]*"|[^\s,}]+)/.exec(obj.slice(at))?.[0] ?? '');
  }
  return { effect, principals: principalTokens(principalText, locals), notPrincipal: /\bNotPrincipal\b/.test(obj), body: obj };
}
/** aws_iam_policy_document 꼴의 문 하나(effect를 안 쓰면 Allow) */
function docStatement(block, locals) {
  const effect = /^\s*effect\s*=\s*"(Allow|Deny)"/m.exec(block)?.[1] ?? 'Allow';
  const principals = [];
  for (const m of block.matchAll(/(?:^|\n)\s*principals\s*\{/g)) {
    const p = balancedFrom(block, m.index + m[0].length - 1);
    const ids = /identifiers\s*=\s*(\[[^\]]*\]|[^\n]+)/.exec(p);
    if (ids) principals.push(...principalTokens(ids[1], locals));
  }
  return { effect, principals, notPrincipal: /\bnot_principals\s*\{/.test(block), body: block };
}
/** 정책 글(자원 본문 + 가리키는 정책 문서)의 문 목록 */
function statementsIn(text, locals) {
  const out = [];
  for (const m of text.matchAll(/\bStatement"?\s*[=:]\s*/g)) {
    const at = m.index + m[0].length;
    if (text[at] === '{') {
      out.push(jsonStatement(balancedFrom(text, at), locals));
    } else if (text[at] === '[') {
      const arr = balancedFrom(text, at);
      for (let i = 1; i < arr.length - 1; i += 1) {
        if (arr[i] === '"') {
          i = stringEnd(arr, i);
        } else if (arr[i] === '{') {
          const obj = balancedFrom(arr, i);
          out.push(jsonStatement(obj, locals));
          i += obj.length - 1;
        }
      }
    }
  }
  for (const m of text.matchAll(/(?:^|\n)\s*statement\s*\{/g)) out.push(docStatement(balancedFrom(text, m.index + m[0].length - 1), locals));
  return out;
}
/** "*" 주체는 TLS 아닌 요청을 막는 Deny 문에만 있어야 한다(조건 없는 Allow+"*"는 누구에게나 연다) */
function assertStarOnlyInTlsDeny(statements, label) {
  for (const s of statements) {
    assert.equal(s.notPrincipal, false, `${label}: NotPrincipal 문이 있다`);
    assert.ok(s.effect === 'Allow' || s.effect === 'Deny', `${label}: Effect를 읽을 수 없는 문이 있다`);
    assert.ok(s.principals.length > 0, `${label}: 주체를 읽을 수 없는 문이 있다(문자열 주체를 쓴다)`);
    if (s.principals.includes('*')) {
      assert.equal(s.effect, 'Deny', `${label}: "*" 주체가 Allow 문에 있다`);
      assert.match(s.body, /aws:SecureTransport/i, `${label}: "*" 주체 Deny 문이 TLS 조건이 아니다`);
      assert.match(s.body, /"false"/, `${label}: "*" 주체 Deny 문이 aws:SecureTransport false가 아니다`);
    }
  }
}

/** 맨 위 블록들: { kind, labels, body } */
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
  assert.ok(existsSync(file), `파일이 없다: ${relative(REPO, file).split(sep).join('/')}`);
  return stripComments(readFileSync(file, 'utf8'));
}
function loadModule() {
  for (const f of MODULE_FILES) assert.ok(existsSync(join(MODULE_DIR, f)), `모듈 파일이 없다: infra/modules/notify-ses/${f}`);
  const code = MODULE_FILES.map((f) => readCode(join(MODULE_DIR, f))).join('\n');
  return { code, blocks: blocksOf(code) };
}
function blockOf(blocks, kind, ...labels) {
  const found = blocks.filter((b) => b.kind === kind && labels.every((l, i) => b.labels[i] === l));
  assert.equal(found.length, 1, `${kind} ${labels.join('.')} 블록이 ${found.length}개다(하나여야 한다)`);
  return found[0].body;
}
const resource = (blocks, type, name) => blockOf(blocks, 'resource', type, name);
const variable = (blocks, name) => blockOf(blocks, 'variable', name);

/** 블록 본문 + 그 본문이 가리키는 data.aws_iam_policy_document 본문(정책을 jsonencode로 쓰든 정책 문서로 쓰든 같이 본다) */
function withPolicyDocs(blocks, body) {
  const docs = [...body.matchAll(/data\.aws_iam_policy_document\.([A-Za-z0-9_-]+)/g)].map((m) => blockOf(blocks, 'data', 'aws_iam_policy_document', m[1]));
  return [body, ...docs].join('\n');
}
/** 블록 본문의 count 식. local.X를 쓰면 locals의 그 정의를 붙인다 */
function countExpr(blocks, body) {
  const m = /^\s*count\s*=\s*(.+)$/m.exec(body);
  assert.ok(m, `count가 없다: ${body.slice(0, 80)}`);
  const locals = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const extra = [...m[1].matchAll(/local\.([A-Za-z0-9_]+)/g)].map((x) => new RegExp(`^\\s*${x[1]}\\s*=\\s*(.+)$`, 'm').exec(locals)?.[1] ?? '');
  return [m[1], ...extra].join(' ');
}
/** 변수의 default 값 글자(문자열이면 따옴표 안, 아니면 식 그대로) */
function defaultOf(body) {
  const m = /^\s*default\s*=\s*(.+)$/m.exec(body);
  if (!m) return undefined;
  const v = m[1].trim();
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(v);
  return s ? s[1] : v;
}
/** HCL 문자열 글자를 정규식 원문으로(역슬래시 두 겹 → 한 겹, $${ → ${) */
const hclStringValue = (raw) => raw.replace(/\\\\/g, '\\').replace(/\\"/g, '"').replace(/\$\$\{/g, '${');
/** 문자열 목록 [ "A", "B" ]의 값들 */
const listValues = (text) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
const attrLine = (body, name) => {
  const m = new RegExp(`^\\s*${name}\\s*=\\s*(.+)$`, 'm').exec(body);
  assert.ok(m, `${name} 값이 없다`);
  return m[1].trim();
};

// ---- 시험 ----

test('GAT-250 F-06-6 ⑬ notify-ses 모듈 네 파일과 SES 자원(configuration set·DKIM 2048·MAIL FROM REJECT_MESSAGE·DNS 레코드 넷과 count 조건·사건 다섯), 리전 검증, provider 블록 없음', () => {
  const { code, blocks } = loadModule();

  // versions.tf: Terraform 판 범위, aws 제공자 출처. 제공자 판은 부르는 스택의 잠금이 정한다. provider 블록은 두지 않는다
  const versions = readCode(join(MODULE_DIR, 'versions.tf'));
  assert.match(versions, /required_version\s*=\s*">= 1\.11\.0, < 2\.0\.0"/);
  assert.match(versions, /source\s*=\s*"hashicorp\/aws"/);
  assert.equal(blocks.filter((b) => b.kind === 'provider').length, 0, '모듈에 provider 블록이 있다');

  // configuration set peaket-notify: TLS 필수, 평판 지표, 반송·스팸 신고 억제
  assert.equal(defaultOf(variable(blocks, 'configuration_set_name')), 'peaket-notify');
  const cs = resource(blocks, 'aws_sesv2_configuration_set', 'notify');
  assert.match(cs, /configuration_set_name\s*=\s*var\.configuration_set_name/);
  assert.match(cs, /tls_policy\s*=\s*"REQUIRE"/);
  assert.match(cs, /reputation_metrics_enabled\s*=\s*true/);
  const suppressed = /suppressed_reasons\s*=\s*\[([^\]]*)\]/.exec(cs);
  assert.ok(suppressed, 'suppressed_reasons가 없다');
  assert.deepEqual(listValues(suppressed[1]).sort(), ['BOUNCE', 'COMPLAINT']);

  // 발신 도메인 identity: 위 configuration set, DKIM 2048비트
  const identity = resource(blocks, 'aws_sesv2_email_identity', 'domain');
  assert.match(identity, /email_identity\s*=\s*var\.mail_from_domain/);
  assert.match(identity, /configuration_set_name\s*=\s*aws_sesv2_configuration_set\.notify\./);
  assert.match(identity, /next_signing_key_length\s*=\s*"RSA_2048_BIT"/);

  // custom MAIL FROM: <mail_from_subdomain>.<mail_from_domain>, MX 실패면 거절
  assert.equal(defaultOf(variable(blocks, 'mail_from_subdomain')), 'bounce');
  const mailFrom = resource(blocks, 'aws_sesv2_email_identity_mail_from_attributes', 'domain');
  assert.match(mailFrom, /behavior_on_mx_failure\s*=\s*"REJECT_MESSAGE"/);
  const mailFromDomain = attrLine(mailFrom, 'mail_from_domain');
  assert.match(mailFromDomain, /var\.mail_from_subdomain/);
  assert.match(mailFromDomain, /var\.mail_from_domain/);

  // 샌드박스 시험 수신 identity: 값은 커밋하지 않는 tfvars에만, 기본은 빈 목록
  assert.match(resource(blocks, 'aws_sesv2_email_identity', 'sandbox_recipient'), /for_each\s*=\s*toset\(var\.sandbox_recipient_emails\)/);
  assert.match(variable(blocks, 'sandbox_recipient_emails'), /default\s*=\s*\[\s*\]/);

  // DNS 레코드 넷: 호스팅 영역이 있을 때만 만든다(DKIM 셋, MAIL FROM MX·SPF, DMARC)
  assert.equal(defaultOf(variable(blocks, 'hosted_zone_id')), '');
  const dkim = resource(blocks, 'aws_route53_record', 'dkim');
  const dkimCount = countExpr(blocks, dkim);
  assert.match(dkimCount, /var\.hosted_zone_id/, 'DKIM 레코드 count가 호스팅 영역에 걸려 있지 않다');
  assert.match(dkimCount, /\b3\b/, 'DKIM 레코드는 영역이 있으면 셋이다');
  assert.match(dkim, /type\s*=\s*"CNAME"/);
  assert.match(dkim, /\._domainkey\./);
  assert.match(dkim, /\.dkim\.amazonses\.com/);
  const mx = resource(blocks, 'aws_route53_record', 'mail_from_mx');
  assert.match(countExpr(blocks, mx), /var\.hosted_zone_id/);
  assert.match(mx, /type\s*=\s*"MX"/);
  assert.match(mx, /"10 feedback-smtp\.[^"]+\.amazonses\.com"/);
  const spf = resource(blocks, 'aws_route53_record', 'mail_from_spf');
  assert.match(countExpr(blocks, spf), /var\.hosted_zone_id/);
  assert.match(spf, /type\s*=\s*"TXT"/);
  assert.match(spf, /"v=spf1[^"]*include:amazonses\.com[^"]*"/);
  const dmarc = resource(blocks, 'aws_route53_record', 'dmarc');
  assert.match(countExpr(blocks, dmarc), /var\.hosted_zone_id/);
  assert.match(dmarc, /type\s*=\s*"TXT"/);
  assert.match(dmarc, /_dmarc\./);
  assert.match(dmarc, /v=DMARC1; p=/);
  // DMARC 정책은 none에서 시작해 보고를 본 뒤 올린다(none·quarantine·reject만)
  const dmarcPolicy = variable(blocks, 'dmarc_policy');
  assert.equal(defaultOf(dmarcPolicy), 'none');
  for (const p of ['none', 'quarantine', 'reject']) assert.match(dmarcPolicy, new RegExp(`"${p}"`), `dmarc_policy 검증에 ${p}가 없다`);

  // SES 결과 사건 다섯을 SNS로
  const dest = resource(blocks, 'aws_sesv2_configuration_set_event_destination', 'sns');
  assert.match(dest, /enabled\s*=\s*true/);
  const events = /matching_event_types\s*=\s*\[([^\]]*)\]/.exec(dest);
  assert.ok(events, 'matching_event_types가 없다');
  assert.deepEqual(listValues(events[1]).sort(), SES_EVENTS);
  assert.match(dest, /sns_destination\s*\{[^}]*topic_arn\s*=\s*aws_sns_topic\.events\.arn/);

  // 서울 리전만(notify §4.4)
  const region = variable(blocks, 'region');
  assert.equal(defaultOf(region), 'ap-northeast-2');
  assert.match(region, /validation\s*\{[\s\S]*"ap-northeast-2"/, 'region 변수 검증이 서울 리전을 보지 않는다');
  // 발신 주소는 발신 도메인의 주소여야 한다(변수 검증이 mail_from_domain을 본다)
  assert.match(variable(blocks, 'mail_from_address'), /validation\s*\{[\s\S]*var\.mail_from_domain/);
  // KMS 삭제 대기 7~30일, 기본 30
  const kmsWindow = variable(blocks, 'kms_deletion_window_in_days');
  assert.equal(defaultOf(kmsWindow), '30');
  assert.match(kmsWindow, /validation\s*\{[\s\S]*\b7\b[\s\S]*\b30\b/);

  assert.doesNotMatch(code, /^\s*provider\s+"/m);
});

test('GAT-250 F-06-6 ⑭ 결과 토픽은 교체되는 고객 관리 키로 암호화되고(alias/aws/sns 없음) SES만 이 계정·이 configuration set으로 게시하며, 웹훅 구독은 HTTPS·원문 전달 끔·끝점 검증 정규식이다', () => {
  const { code, blocks } = loadModule();

  const key = resource(blocks, 'aws_kms_key', 'events');
  assert.match(key, /enable_key_rotation\s*=\s*true/);
  assert.match(key, /deletion_window_in_days\s*=\s*var\.kms_deletion_window_in_days/);
  const keyPolicy = withPolicyDocs(blocks, key);
  assert.match(keyPolicy, /ses\.amazonaws\.com/, 'KMS 키 정책이 SES에 키를 쓰게 하지 않는다');
  assert.match(keyPolicy, /kms:GenerateDataKey\*/);
  assert.match(keyPolicy, /kms:Decrypt/);
  assert.match(keyPolicy, /aws:SourceAccount/i);
  // 문 단위: Allow 주체는 SES(조건 aws:SourceAccount)와 계정 루트 관리 문 하나뿐, "*" 주체는 TLS Deny 문에만(RV-R-01)
  const locals = blocks.filter((b) => b.kind === 'locals').map((b) => b.body).join('\n');
  const keyStatements = statementsIn(keyPolicy, locals);
  assert.ok(keyStatements.length >= 2, `KMS 키 정책 문을 ${keyStatements.length}개만 읽었다(계정 루트 관리 문과 SES 문)`);
  assertStarOnlyInTlsDeny(keyStatements, 'KMS 키 정책');
  const isRoot = (p) => /^arn:[^:]+:iam::[^:]*:root$/.test(p);
  const keyAllows = keyStatements.filter((s) => s.effect === 'Allow');
  for (const s of keyAllows) {
    assert.ok(s.principals.every((p) => p === 'ses.amazonaws.com' || isRoot(p)), `KMS 키 정책 Allow 문의 주체가 SES·계정 루트 밖이다: ${s.principals.join(', ')}`);
    if (s.principals.includes('ses.amazonaws.com')) assert.match(s.body, /aws:SourceAccount/i, 'KMS 키 정책의 SES 문에 aws:SourceAccount 조건이 없다');
  }
  assert.ok(keyAllows.some((s) => s.principals.includes('ses.amazonaws.com') && /kms:Decrypt/.test(s.body)), 'SES가 키를 쓰는 Allow 문이 없다');
  assert.ok(keyAllows.filter((s) => s.principals.some(isRoot)).length <= 1, '계정 루트 관리 문이 둘 이상이다');
  assert.match(resource(blocks, 'aws_kms_alias', 'events'), /name\s*=\s*"alias\/\$\{var\.name_prefix\}-notify-ses-events"/);

  // AWS 관리 키(alias/aws/sns)는 SES가 쓸 수 없다: 그 키로 암호화하면 결과가 오지 않는다
  const topic = resource(blocks, 'aws_sns_topic', 'events');
  assert.match(topic, /name\s*=\s*"\$\{var\.name_prefix\}-notify-ses-events"/);
  assert.match(topic, /kms_master_key_id\s*=\s*aws_kms_key\.events\./);
  assert.doesNotMatch(code, /alias\/aws\/sns/);

  // 토픽 정책: SES만, 이 계정·이 configuration set에서만 게시. TLS 아닌 게시는 거부
  const topicPolicy = withPolicyDocs(blocks, resource(blocks, 'aws_sns_topic_policy', 'events'));
  assert.match(topicPolicy, /ses\.amazonaws\.com/);
  assert.match(topicPolicy, /SNS:Publish/i);
  assert.match(topicPolicy, /AWS:SourceAccount/i);
  assert.match(topicPolicy, /AWS:SourceArn/i);
  assert.match(topicPolicy, /aws_sesv2_configuration_set\.notify\.arn/, '토픽 정책의 SourceArn이 이 configuration set이 아니다');
  assert.match(topicPolicy, /Deny/);
  assert.match(topicPolicy, /aws:SecureTransport/i);
  assert.match(topicPolicy, /"false"/);
  // 문 단위: Allow 문의 주체는 ses.amazonaws.com 하나이고 계정·configuration set 조건을 함께 단다. "*" 주체는 TLS Deny 문에만(RV-R-01)
  const topicStatements = statementsIn(topicPolicy, locals);
  assert.ok(topicStatements.length >= 2, `토픽 정책 문을 ${topicStatements.length}개만 읽었다(SES 게시 Allow와 TLS Deny)`);
  assertStarOnlyInTlsDeny(topicStatements, '토픽 정책');
  const topicAllows = topicStatements.filter((s) => s.effect === 'Allow');
  assert.ok(topicAllows.length >= 1, '토픽 정책에 Allow 문이 없다');
  for (const s of topicAllows) {
    assert.deepEqual([...new Set(s.principals)], ['ses.amazonaws.com'], `토픽 정책 Allow 문의 주체가 SES 하나가 아니다: ${s.principals.join(', ')}`);
    assert.match(s.body, /AWS:SourceAccount/i, '토픽 정책의 SES Allow 문에 AWS:SourceAccount 조건이 없다');
    assert.match(s.body, /AWS:SourceArn/i, '토픽 정책의 SES Allow 문에 AWS:SourceArn 조건이 없다');
    assert.match(s.body, /aws_sesv2_configuration_set\.notify\.arn/, '토픽 정책의 SES Allow 문 SourceArn이 이 configuration set이 아니다');
  }
  assert.ok(topicAllows.some((s) => /SNS:Publish/i.test(s.body)), 'SES 게시(SNS:Publish) Allow 문이 없다');
  assert.ok(topicStatements.some((s) => s.effect === 'Deny' && /aws:SecureTransport/i.test(s.body)), 'TLS 아닌 게시를 막는 Deny 문이 없다');

  // 결과 웹훅 구독: HTTPS, 원문 전달 끔(켜면 서명 봉투가 사라져 모든 결과가 서명 거절), 자동 확인 없음
  const sub = resource(blocks, 'aws_sns_topic_subscription', 'webhook');
  assert.match(sub, /topic_arn\s*=\s*aws_sns_topic\.events\.arn/);
  assert.match(sub, /protocol\s*=\s*"https"/);
  assert.match(sub, /endpoint\s*=\s*var\.webhook_endpoint/);
  assert.match(sub, /raw_message_delivery\s*=\s*false/);
  assert.match(sub, /endpoint_auto_confirms\s*=\s*false/);
  assert.doesNotMatch(code, /raw_message_delivery\s*=\s*true/);

  // 끝점 변수 검증 정규식을 꺼내 실제로 돌려 본다(gw-partner 입구 /v1/notify-webhooks/ses만)
  const webhookVar = variable(blocks, 'webhook_endpoint');
  const rx = /regex\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*var\.webhook_endpoint\s*\)/.exec(webhookVar);
  assert.ok(rx, 'webhook_endpoint 검증에 regex("…", var.webhook_endpoint)가 없다');
  const pattern = new RegExp(hclStringValue(rx[1]));
  for (const ok of WEBHOOK_OK) assert.ok(pattern.test(ok), `받아야 할 끝점을 막는다: ${ok}`);
  for (const bad of WEBHOOK_BAD) assert.equal(pattern.test(bad), false, `막아야 할 끝점을 받는다: ${bad}`);
});

test('GAT-250 F-06-6 ⑮ 발송 IAM은 ses:SendEmail·ses:SendRawEmail 둘만, 발신 주소 조건, "*" 자원·ses:*·GetSendQuota·정적 키 없이 Pod Identity(core/core-notify-sender)로 준다', () => {
  const { code, blocks } = loadModule();

  const policyBlock = resource(blocks, 'aws_iam_policy', 'send');
  assert.match(policyBlock, /name\s*=\s*"\$\{var\.name_prefix\}-notify-ses-send"/);
  const policy = withPolicyDocs(blocks, policyBlock);
  // 동작 칸(jsonencode의 Action, 정책 문서의 actions)의 값만 모은다. 조건 키(ses:FromAddress)는 동작이 아니다
  const actionLists = [...policy.matchAll(/\b(?:Action|actions)\s*=\s*(\[[^\]]*\]|"[^"]*")/g)].map((m) => m[1]);
  assert.ok(actionLists.length > 0, '발송 정책에 동작 칸이 없다');
  assert.doesNotMatch(policy, /\bNotAction\b|\bnot_actions\b/, '발송 정책에 NotAction이 있다');
  const actions = [...new Set(actionLists.flatMap(listValues))].sort();
  assert.deepEqual(actions, SEND_ACTIONS, `발송 정책 동작: ${actions.join(', ')}`);
  assert.match(policy, /aws_sesv2_email_identity\.domain\.arn/, '자원에 발신 도메인 identity가 없다');
  assert.match(policy, /aws_sesv2_configuration_set\.notify\.arn/, '자원에 configuration set이 없다');
  // 샌드박스에서 검증한 시험 수신 identity도 자원에 넣는다(빈 목록이어도 되는 for·splat 꼴, ADR-0420 결정 4, RV-R-03)
  const sendAllow = statementsIn(policy, '').filter((s) => s.effect === 'Allow' && /ses:SendEmail/.test(s.body));
  assert.ok(sendAllow.length >= 1, '발송 Allow 문을 읽을 수 없다');
  assert.ok(
    sendAllow.some((s) => /aws_sesv2_email_identity\.sandbox_recipient\b/.test(s.body)),
    '발송 정책 자원에 샌드박스 수신 identity(aws_sesv2_email_identity.sandbox_recipient)가 없다',
  );
  assert.match(policy, /ses:FromAddress/);
  assert.match(policy, /StringEquals/);
  assert.match(policy, /var\.mail_from_address/);
  assert.doesNotMatch(policy, /"\*"/, '발송 정책에 "*"(모든 자원·주체)가 있다');

  // 모듈 어디에도(주석 빼고) 넓은 권한·쿼터 권한·정적 자격 증명이 없다
  assert.doesNotMatch(code, /"ses:\*"/);
  assert.doesNotMatch(code, /GetSendQuota/, 'ses:GetSendQuota는 아직 주지 않는다(ADR-0420 결정 4)');
  assert.equal(blocks.filter((b) => b.kind === 'resource' && (b.labels[0] === 'aws_iam_access_key' || b.labels[0] === 'aws_iam_user')).length, 0, 'SMTP 자격 증명·정적 키를 만든다');

  // 역할: EKS Pod Identity만 맡는다
  const role = resource(blocks, 'aws_iam_role', 'sender');
  assert.match(role, /name\s*=\s*"\$\{var\.name_prefix\}-core-notify-sender"/);
  const trust = withPolicyDocs(blocks, role);
  assert.match(trust, /pods\.eks\.amazonaws\.com/);
  assert.match(trust, /sts:AssumeRole/);
  assert.match(trust, /sts:TagSession/);
  assert.doesNotMatch(trust, /"\*"/, '신뢰 정책에 "*"가 있다');
  const attach = resource(blocks, 'aws_iam_role_policy_attachment', 'sender');
  assert.match(attach, /role\s*=\s*aws_iam_role\.sender\./);
  assert.match(attach, /policy_arn\s*=\s*aws_iam_policy\.send\.arn/);

  // Pod Identity 연결: 스위치로만, 정본 네임스페이스·서비스 계정
  const assoc = resource(blocks, 'aws_eks_pod_identity_association', 'sender');
  assert.match(assoc, /count\s*=\s*var\.create_pod_identity_association\s*\?\s*1\s*:\s*0/);
  assert.match(assoc, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(assoc, /namespace\s*=\s*var\.sender_namespace/);
  assert.match(assoc, /service_account\s*=\s*var\.sender_service_account/);
  assert.match(assoc, /role_arn\s*=\s*aws_iam_role\.sender\.arn/);
  assert.equal(defaultOf(variable(blocks, 'sender_namespace')), 'core');
  assert.equal(defaultOf(variable(blocks, 'sender_service_account')), 'core-notify-sender');
  assert.equal(defaultOf(variable(blocks, 'create_pod_identity_association')), 'false');
  assert.equal(defaultOf(variable(blocks, 'cluster_name')), '');
  // 연결을 켜면 클러스터 이름이 있어야 한다(precondition 또는 변수 검증)
  assert.ok(
    /(precondition|validation)\s*\{[^{}]*(var\.create_pod_identity_association[^{}]*var\.cluster_name|var\.cluster_name[^{}]*var\.create_pod_identity_association)/.test(code),
    'create_pod_identity_association이 참인데 cluster_name이 비면 막는 조건이 없다',
  );
});

test('GAT-250 F-06-6 ⑯ 스테이징 notify.tf는 var.enable_notify(기본 false)로만 모듈을 부르고, 출력 셋과 iac-check 모듈 줄이 있으며, 모듈 출력 notify_env의 키 여섯이 core-svc config.ts의 이름이다', () => {
  const stack = blocksOf(readCode(join(STAGING_DIR, 'notify.tf')));
  const mod = blockOf(stack, 'module', 'notify_ses');
  assert.match(mod, /count\s*=\s*var\.enable_notify\s*\?\s*1\s*:\s*0/);
  assert.match(mod, /source\s*=\s*"\.\.\/\.\.\/modules\/notify-ses"/);
  assert.match(mod, /name_prefix\s*=\s*local\.name_prefix/);
  assert.match(mod, /region\s*=\s*var\.region/);
  assert.match(mod, /hosted_zone_id\s*=\s*var\.hosted_zone_id/);
  assert.match(mod, /cluster_name\s*=\s*var\.cluster_name/);
  assert.match(mod, /create_pod_identity_association\s*=\s*var\.enable_notify_pod_identity/);
  assert.match(mod, /mail_from_domain\s*=\s*var\.notify_mail_from_domain/);
  assert.match(mod, /mail_from_address\s*=\s*var\.notify_mail_from_address/);
  assert.match(mod, /webhook_endpoint\s*=\s*var\.notify_webhook_endpoint/);
  assert.match(mod, /sandbox_recipient_emails\s*=\s*var\.notify_sandbox_recipient_emails/);

  // 변수: 스위치 둘은 기본 꺼짐(KMS 키 월 비용), 기본 주소는 예약 도메인이고 모듈 검증을 지난다
  const vars = blocksOf(readCode(join(STAGING_DIR, 'variables.tf')));
  assert.equal(defaultOf(blockOf(vars, 'variable', 'enable_notify')), 'false');
  assert.equal(defaultOf(blockOf(vars, 'variable', 'enable_notify_pod_identity')), 'false');
  assert.match(blockOf(vars, 'variable', 'notify_sandbox_recipient_emails'), /default\s*=\s*\[\s*\]/);
  const domain = defaultOf(blockOf(vars, 'variable', 'notify_mail_from_domain'));
  const address = defaultOf(blockOf(vars, 'variable', 'notify_mail_from_address'));
  const endpoint = defaultOf(blockOf(vars, 'variable', 'notify_webhook_endpoint'));
  assert.match(domain, /(^|\.)peaket\.example$/);
  assert.equal(address.slice(address.lastIndexOf('@') + 1), domain, '기본 발신 주소가 기본 발신 도메인의 주소가 아니다');
  const { blocks } = loadModule();
  const rx = /regex\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*var\.webhook_endpoint\s*\)/.exec(variable(blocks, 'webhook_endpoint'));
  assert.ok(rx, '모듈 webhook_endpoint 검증 정규식이 없다');
  assert.ok(new RegExp(hclStringValue(rx[1])).test(endpoint), `스테이징 기본 웹훅 끝점이 모듈 검증을 지나지 못한다: ${endpoint}`);

  // 출력 셋(모듈을 끄면 null·빈 맵)
  const outs = blocksOf(readCode(join(STAGING_DIR, 'outputs.tf')));
  assert.match(blockOf(outs, 'output', 'notify_ses_topic_arn'), /module\.notify_ses\[\*\]\.sns_topic_arn/);
  assert.match(blockOf(outs, 'output', 'notify_sender_role_arn'), /module\.notify_ses\[\*\]\.sender_role_arn/);
  assert.match(blockOf(outs, 'output', 'notify_env'), /try\(\s*module\.notify_ses\[0\]\.notify_env\s*,\s*\{\s*\}\s*\)/);

  // CI iac-check의 모듈 검증 줄
  const iac = readFileSync(IAC_CHECK, 'utf8');
  const line = iac.split(/\r?\n/).find((l) => /for module in infra\/modules\//.test(l));
  assert.ok(line, 'iac-check에 모듈 검증 줄이 없다');
  assert.ok(line.split(/[\s;]+/).includes('infra/modules/notify-ses'), `iac-check 모듈 줄에 notify-ses가 없다: ${line.trim()}`);

  // 모듈 출력: 자원 값과 환경 값 맵(키 여섯은 core-svc가 읽는 이름 그대로)
  for (const name of ['ses_identity_arn', 'configuration_set_name', 'sns_topic_arn', 'kms_key_arn', 'send_policy_arn', 'sender_role_arn', 'mail_from_domain', 'dkim_tokens', 'webhook_subscription_arn', 'notify_env']) {
    blockOf(blocks, 'output', name);
  }
  // value 맵만 본다(설명 글에 적은 이름은 세지 않는다)
  const notifyEnvBlock = blockOf(blocks, 'output', 'notify_env');
  const valueAt = /\bvalue\s*=/.exec(notifyEnvBlock);
  assert.ok(valueAt, 'notify_env 출력에 value가 없다');
  const notifyEnv = balancedFrom(notifyEnvBlock, notifyEnvBlock.indexOf('{', valueAt.index));
  const keys = [...notifyEnv.matchAll(/^\s*"?(PEAKET_[A-Z0-9_]+)"?\s*=/gm)].map((m) => m[1]).sort();
  assert.deepEqual(keys, NOTIFY_ENV_KEYS);
  const config = readFileSync(CORE_CONFIG, 'utf8');
  for (const k of keys) assert.ok(config.includes(`'${k}'`), `core-svc config.ts에 ${k} 이름이 없다`);
  // 값이 모듈 자원·변수와 이어져 있다
  assert.match(notifyEnv, /PEAKET_NOTIFY_MAIL_PROVIDER"?\s*=\s*"ses"/);
  assert.match(notifyEnv, /PEAKET_SES_REGION"?\s*=\s*var\.region/);
  assert.match(notifyEnv, /PEAKET_SES_CONFIGURATION_SET"?\s*=\s*aws_sesv2_configuration_set\.notify\.configuration_set_name/);
  assert.match(notifyEnv, /PEAKET_SES_SNS_TOPIC_ARN"?\s*=\s*aws_sns_topic\.events\.arn/);
  assert.match(notifyEnv, /PEAKET_NOTIFY_MAIL_FROM"?\s*=\s*var\.mail_from_address/);
  assert.match(notifyEnv, /PEAKET_NOTIFY_MAIL_FROM_DOMAIN"?\s*=\s*var\.mail_from_domain/);

  // tfvars 예시: 알림 변수가 있고, 알림 줄의 주소는 peaket.example 주소만(실제 수신 주소는 커밋하지 않는 tfvars에만 둔다)
  const example = readFileSync(join(STAGING_DIR, 'terraform.tfvars.example'), 'utf8');
  assert.match(example, /enable_notify/);
  const notifyLines = example.split(/\r?\n/).filter((l) => /notify/i.test(l));
  for (const m of notifyLines.join('\n').matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
    assert.match(m[1], /(^|\.)peaket\.example$/, `tfvars 예시의 알림 줄에 peaket.example 밖 주소가 있다: @${m[1]}`);
  }
});

test('GAT-250 F-06-6 ⑰ 런북이 켜기·구독 확인·문자·데모·키 교체·끄기·오류 조치 절과 비밀 경로·RB-26 링크·미실행 경계를 담고 실제 연락처·계정 번호가 없다', () => {
  assert.ok(existsSync(RUNBOOK), '런북 docs/runbooks/F-06-6-notify-providers.md가 없다');
  const text = readFileSync(RUNBOOK, 'utf8');
  const headings = text.split(/\r?\n/).filter((l) => /^## \d+\./.test(l));
  // 절 열(번호 차례대로, 절마다 그 낱말)
  const sections = [
    [1, ['준비']],
    [2, ['SES', '켜기']],
    [3, ['SNS', '구독']],
    [4, ['core-notify-sender']],
    [5, ['Solapi']],
    [6, ['데모']],
    [7, ['키 교체']],
    [8, ['끄기']],
    [9, ['시작 거부']],
    [10, ['미실행']],
  ];
  assert.deepEqual(headings.map((h) => Number(/^## (\d+)\./.exec(h)[1])), sections.map(([n]) => n), `절 번호: ${headings.join(' | ')}`);
  for (const [n, words] of sections) {
    const h = headings.find((x) => x.startsWith(`## ${n}.`));
    for (const w of words) assert.ok(h.includes(w), `## ${n}. 절 이름에 '${w}'가 없다: ${h}`);
  }
  const section = (n) => {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith(`## ${n}.`));
    const end = lines.findIndex((l, i) => i > start && /^## \d+\./.test(l));
    return lines.slice(start, end < 0 ? undefined : end).join('\n');
  };

  // 꼭 들어갈 글
  for (const must of [
    'terraform -chdir=infra/stacks/staging plan',
    'enable_notify',
    'DKIM',
    'MAIL FROM',
    'DMARC',
    '샌드박스',
    'production access',
    'aws sns confirm-subscription',
    '--authenticate-on-unsubscribe true',
    'notify-sns-subscription-pending',
    'notify/test-allowlist',
    'PEAKET_NOTIFY_TEST_ALLOWLIST',
    'node tools/local/demo.mjs cloud-plan --check',
    '미실행',
    ...SOLAPI_SECRET_PATHS,
  ]) {
    assert.ok(text.includes(must), `런북에 '${must}'가 없다`);
  }
  // 발송 배포 단위 값 파일의 ExternalSecret 경로가 모두 런북에 있다
  assert.ok(existsSync(SENDER_VALUES), 'deploy/workloads/core-notify-sender/values.yaml이 없다');
  const values = parseYaml(readFileSync(SENDER_VALUES, 'utf8'));
  const paths = (values?.externalSecret?.data ?? []).map((d) => d?.remoteRef?.key);
  assert.equal(paths.length, 5, `값 파일의 ExternalSecret 경로 수 ${paths.length}`);
  for (const p of paths) assert.ok(text.includes(p), `런북에 비밀 경로 ${p}가 없다`);
  // 구독 확인 절은 운영자 CLI와 로그 줄을 잇는다
  const s3 = section(3);
  assert.ok(s3.includes('aws sns confirm-subscription') && s3.includes('notify-sns-subscription-pending'), '## 3. 절이 로그의 토큰으로 confirm-subscription을 부르는 차례를 담지 않는다');
  // 키 교체 절: VAPID(구독 다시 받음)·Solapi 키·웹훅 비밀·수신 거부 토큰 키(옛 키 확인 없음)·Topic 키·SES 역할
  const s7 = section(7);
  for (const w of ['VAPID', 'Solapi', '웹훅 비밀', '수신 거부', 'Topic', 'SES']) assert.ok(s7.includes(w), `## 7. 키 교체 절에 '${w}'가 없다`);
  // 유출 대응은 RB-26(같은 폴더)으로
  assert.match(text, /\]\(RB-26\.md\)/, 'RB-26 링크가 없다');
  // 시작 거부 문구별 조치
  const s9 = section(9);
  for (const name of ['PEAKET_NOTIFY_TEST_ALLOWLIST', 'PEAKET_SES_SNS_TOPIC_ARN', 'PEAKET_VAPID_PRIVATE_KEY']) assert.ok(s9.includes(name), `## 9. 절에 ${name} 조치가 없다`);

  // 들어가면 안 되는 것: 실제 휴대폰 번호(010-0000-xxxx 꼴만), 예약 도메인 밖 메일, 12자리 계정 번호
  for (const m of text.matchAll(/(?<!\d)01[016789][-\s.]?(\d{3,4})[-\s.]?(\d{4})(?!\d)/g)) {
    assert.match(m[1], /^0+$/, `런북에 실제 꼴 휴대폰 번호가 있다(가운데 자리가 0이 아니다): ${m[0].slice(0, 3)}…`);
  }
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
    assert.ok(/(^|\.)peaket\.example$/.test(m[1]) || m[1] === 'example.com', `런북에 예약 도메인 밖 메일이 있다: @${m[1]}`);
  }
  assert.doesNotMatch(text, /(?<!\d)\d{12}(?!\d)/, '런북에 12자리 계정 번호가 있다(자리표시 <계정>을 쓴다)');
});
