#!/usr/bin/env node
// .github/workflows 아래의 워크플로 파일을 읽어, 저장소가 정한 보안 규칙을 지키는지 검사한다.
// 규칙의 정본은 docs/devops.md §4.5 'CI 자체의 보안'이다. 이 파일이 그 규칙을 자동으로 확인한다.
// 이 검사의 시험은 tools/ci/check-workflows.test.mjs에 있다. 규칙을 바꾸면 정본과 시험을 함께 고친다.
//
// 하는 일
//   - 인자 없이 돌리면 .github/workflows/*.yml·*.yaml을 모두 검사한다.
//   - 파일 이름을 주면 그 파일만 검사한다. `--allowlist <variables.tf>`로 허용 목록 파일을 바꿔 끼울 수 있다
//     (기본값은 infra/stacks/global/github/variables.tf).
//   - 문제가 있으면 `실패: <파일>:<줄>: <설명>`을 한 줄씩 출력하고 끝 코드 1로 끝난다.
//   - 문제가 없으면 `통과: 워크플로 N개`를 출력하고 끝 코드 0으로 끝난다.
//
// 읽는 방식
//   YAML 해석기를 쓰지 않고 줄 단위로 읽는다. 그래서 규칙은 "이 줄에 이 글자가 있나"를 본다.
//   이 저장소의 워크플로는 들여쓰기를 두 칸으로 쓰므로, 그 규칙을 그대로 믿는다
//   (잡 이름은 두 칸, 잡 설정은 네 칸, 단계는 여섯 칸).
//   줄 전체가 주석인 줄(`# ...`)은 빈 줄로 바꿔서 본다. 주석에 예로 적은 `uses:`나 `docker push`는 걸리지 않는다.
//
// 적용 범위
//   규칙 1~6·8~10은 모든 워크플로 파일에 적용한다. 규칙 7·11은 build-image.yml에만 적용한다.
//
// 규칙 목록(번호는 이 파일·시험·오류 문구가 규칙을 가리킬 때 쓴다)
//   1. `uses:`로 부르는 바깥 액션·재사용 워크플로(다른 워크플로가 불러 쓰는 워크플로)의 판을 커밋 SHA로 고정한다.
//      같은 저장소를 부르는 `./...`는 그대로 둔다. 그 밖의 액션은 `소유자/저장소[/경로]@<40자리 커밋 SHA>` 꼴,
//      컨테이너 액션은 `docker://<이미지>@sha256:<64자리 다이제스트>` 꼴이어야 한다.
//      (다이제스트는 이미지 내용의 고유 지문이다.)
//      태그(`@v7`)나 가지(`@main`)는 나중에 다른 코드를 가리킬 수 있다. 액션 저장소가 탈취되면
//      다음 실행부터 공격자의 코드가 우리 워크플로의 권한으로 돈다. 커밋 SHA는 그 뒤로 바뀌지 않는다(D-T12 ①).
//      예: `actions/checkout@v7`은 실패, `actions/checkout@<40자리 SHA>`는 통과.
//   2. `pull_request_target`을 쓰지 않는다.
//      이 사건은 쓰기 토큰과 비밀 값을 가진 채로 포크 PR의 코드를 체크아웃해 실행할 수 있다.
//      악성 PR이 비밀을 훔치거나 저장소에 푸시할 수 있으므로, PR을 다루려면 `pull_request`를 쓴다.
//   3. 워크플로 맨 위에 `permissions:`를 둔다.
//      토큰 권한의 기본값을 좁혀 둔다. 없으면 저장소 설정에 따라 쓰기 권한이 열릴 수 있다.
//      잡 안의 `permissions:`는 맨 위 `permissions:`를 대신하지 못한다.
//   4. `${{ }}` 안에 사용자가 고칠 수 있는 값을 쓰지 않는다.
//      PR 제목·본문, 가지 이름, 커밋 메시지 같은 값은 누구나 자유롭게 쓸 수 있다. 이 값을 `run:` 같은
//      스크립트에 그대로 넣으면 셸 명령이 되어 워크플로가 공격자의 명령을 실행한다(워크플로 명령 주입).
//      필요하면 사건 파일(`GITHUB_EVENT_PATH`)을 스크립트로 읽는다.
//      `github.sha`·`github.ref`처럼 GitHub이 정하는 값은 써도 된다.
//   5. `actions/checkout` 단계마다 `persist-credentials: false`를 둔다.
//      기본값이면 체크아웃한 저장소의 git 설정에 잡 토큰이 남는다. 뒤에 도는 스크립트가 그 토큰으로
//      저장소에 푸시할 수 있어, 체크아웃마다 따로 확인한다.
//   6. 잡마다 `timeout-minutes`를 둔다.
//      시간 제한이 없으면 잡이 최대 6시간까지 돌 수 있고, 그동안 실행기를 붙잡고 요금을 쓴다.
//      재사용 워크플로를 부르는 잡(`uses:`)은 부른 워크플로가 시간을 정하므로 예외다.
//   7. `build-image.yml`의 빌드 잡(`build`)은 저장소 코드를 실행한다.
//      그래서 잡 권한은 `contents: read` 하나뿐이어야 하고, 레지스트리 로그인·푸시·서명 단계와
//      출처 증명(빌드가 어디서 어떻게 만들어졌는지 서명해 두는 것) 단계, 비밀 값(`secrets.`)이 없어야 한다.
//      빌드 코드가 악성으로 바뀌어도 이미지를 게시하거나 서명할 권한을 못 얻는다(D-T32 ①).
//      출시·핫픽스 후보 빌드는 캐시도 복원·저장하지 않는다(`actions/cache`, `cache-from`·`cache-to`,
//      `--mount=type=cache`, `cache-mode`). PR에서 오염시킨 캐시가 출시 빌드에 섞이는 것을 막는다(D-T32 ②).
//   8. `branch-watch.mjs count`를 부르는 단계는 `continue-on-error: true`와 그 단계의 `timeout-minutes`를 둔다.
//      이 점검은 경고만 하므로, 점검이 넘어지거나 느려져도 필수 검사(branch-policy)를 막으면 안 된다.
//      잡의 `timeout-minutes`는 단계가 매달리는 것을 막지 못하므로 단계에도 따로 둔다(D-T49).
//   9. GitHub 소유(`actions/...`, `github/...`) 액션·재사용 워크플로가 아니면 조직 허용 목록에 있어야 한다.
//      허용 목록은 `infra/stacks/global/github/variables.tf`의 `actions_patterns_allowed` 기본값이고,
//      꼴은 `소유자/저장소@*`나 `소유자/*`다. 소유자 이름이 정확히 `actions`·`github`여야 GitHub 소유다
//      (`github-x`·`actions-x`는 아니다). 이 목록은 GitHub 액션·재사용 워크플로에만 적용하고,
//      `docker://` 컨테이너는 규칙 1의 다이제스트 고정만 본다. 목록을 읽지 못하면 통과시키지 않고 실패한다.
//      모르는 채로 통과시키면 허용되지 않은 액션이 그대로 들어오기 때문이다(D-T12 ①, ADR-0263 결정 10).
//  10. 같은 저장소의 재사용 워크플로(`uses: ./.github/workflows/...`)를 부르는 잡의 권한을 본다.
//      부른 워크플로의 모든 잡이 요구하는 권한(잡 권한, 없으면 그 워크플로 맨 위 권한)이
//      부르는 잡이 준 권한(잡 권한, 없으면 부르는 워크플로 맨 위 권한) 안에 있어야 한다.
//      부르는 쪽이 적지 않은 권한은 `none`으로 보고 `none < read < write`로 견준다.
//      넘으면 GitHub이 그 실행 자체를 시작하지 않는다. 합친 뒤에야 알게 되지 않도록 PR에서 미리 실패로
//      알린다(docs/devops.md §4.4 '리뷰 뒤 더한 규칙' ①, ADR-0263 결정 13).
//  11. `build-image.yml`의 게시 잡(`publish`)은 저장소 코드를 체크아웃하지 않고 비밀 값도 받지 않는다.
//      대신 서명 신원(`id-token: write`, 실행마다 발급되는 짧은 수명의 신분 증명)·레지스트리 쓰기
//      (`packages: write`)·출처 증명(`attestations: write`) 권한과 `cosign`·`actions/attest` 단계를
//      갖춘다. 빌드 잡이 만든 산출물만 받아 게시·서명하므로, 저장소 코드가 도는 곳과 배포 권한이 있는
//      곳을 나눈다(BAS-020, D-T32 ①).
//      게시 잡이 없으면 이 규칙은 건너뛴다.
//
// 쓰는 법: node tools/ci/check-workflows.mjs [--allowlist <variables.tf>] [파일...]
//          (파일을 주지 않으면 .github/workflows/*.yml·*.yaml)
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = '.github/workflows';
const SHA_REF = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\/[^@\s]+)?@[0-9a-f]{40}$/;
const DOCKER_DIGEST = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;
// 사용자가 고칠 수 있는 값의 이름 끝 목록. GitHub 문서 'Script injections'(2026-10-31 확인)가 든 이름들이다.
// 예: title(PR 제목), body(PR 본문), head_ref(PR의 가지 이름), message(커밋 메시지), email(작성자 메일).
// 이런 값은 사건 파일(GITHUB_EVENT_PATH)에서 스크립트로 읽는다.
const UNTRUSTED_ENDINGS = ['body', 'default_branch', 'email', 'head_ref', 'label', 'message', 'name', 'page_name', 'ref', 'title'];
const untrusted = (expr) =>
  (expr.match(/\bgithub\.[\w.*[\]'"-]+/g) ?? []).some((path) => {
    const last = path.split(/[.[\]'"]+/).filter(Boolean).pop();
    // github.event_name은 '사건 종류'(push, schedule 등)라 사건 본문이 아니다.
    // 그래서 github.event 자체와 그 아래 경로만 사용자 입력으로 본다.
    const inEvent = path === 'github.event' || /^github\.event[.[]/.test(path);
    return path === 'github.head_ref' || (inEvent && UNTRUSTED_ENDINGS.some((e) => last.endsWith(e)));
  });

// 9. 조직 허용 목록(D-T12 ①).
// 허용 목록의 원본은 variables.tf이고, 검사는 그 기본값을 그대로 읽어 쓴다(값을 여기에 옮겨 적지 않는다).
// GitHub 소유는 소유자 이름이 정확히 actions·github인 것뿐이다(github-x·actions-x는 아니다).
const ALLOWLIST_TF = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'infra', 'stacks', 'global', 'github', 'variables.tf');
const GITHUB_OWNERS = new Set(['actions', 'github']);

/**
 * variables.tf에서 actions_patterns_allowed 변수의 기본값(글자 목록)을 읽는다.
 * Terraform 파일을 글자로 훑어 변수 블록과 `default = [...]`만 꺼낸다.
 * 변수가 없거나, 기본값이 없거나, 목록이 아니거나, 목록 항목이 글자가 아니면 던진다.
 * 허용 목록을 읽지 못하면 검사를 통과시키지 않는다(모르는 채로 넘기지 않는다).
 */
function readAllowlist(text) {
  const head = /variable\s+"actions_patterns_allowed"\s*\{/.exec(text);
  if (!head) throw new Error('변수 actions_patterns_allowed가 없다');
  // 변수 블록의 끝을 찾는다: 여는 중괄호부터 세어 짝이 맞는 닫는 중괄호까지.
  // 글자 안의 중괄호와 주석은 세지 않는다.
  let depth = 0;
  let end = -1;
  let inStr = false;
  for (let i = head.index + head[0].length - 1; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '#' || (c === '/' && text[i + 1] === '/')) i = text.indexOf('\n', i) === -1 ? text.length : text.indexOf('\n', i);
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('변수 actions_patterns_allowed 블록이 닫히지 않았다');
  const block = text.slice(head.index, end);
  const def = /^\s*default\s*=\s*(.*)$/m.exec(block);
  if (!def) throw new Error('actions_patterns_allowed에 기본값(default)이 없다');
  const from = block.indexOf(def[1], def.index);
  if (!def[1].startsWith('[')) throw new Error(`actions_patterns_allowed의 기본값이 목록이 아니다: ${def[1].trim()}`);
  const close = block.indexOf(']', from);
  if (close < 0) throw new Error('actions_patterns_allowed의 기본값 목록이 닫히지 않았다');
  const body = block.slice(from + 1, close).replace(/(#|\/\/)[^\n]*/g, '');
  const items = [];
  const re = /\s*"([^"\\]*)"\s*(,|$)/y;
  let pos = 0;
  while (pos < body.length && body.slice(pos).trim() !== '') {
    re.lastIndex = pos;
    const m = re.exec(body);
    if (!m) throw new Error(`actions_patterns_allowed의 기본값에는 글자만 둔다: ${body.slice(pos).trim().slice(0, 40)}`);
    items.push(m[1]);
    pos = re.lastIndex;
  }
  return items;
}
const globRe = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

// 10. 권한(scope → none·read·write). read-all·write-all은 모든 권한을 그 수준으로 채운다.
const PERMISSION_SCOPES = ['actions', 'attestations', 'checks', 'contents', 'deployments', 'discussions', 'id-token', 'issues', 'models', 'packages', 'pages', 'pull-requests', 'repository-projects', 'security-events', 'statuses'];
const LEVEL = { none: 0, read: 1, write: 2 };

/**
 * `permissions:` 줄(code[i], 들여쓰기 base)과 그 아래 줄을 권한 표로 읽는다.
 * `read-all`·`write-all`은 모든 권한을 그 수준으로 채운다.
 * 적지 않은 권한은 비교할 때 none으로 본다.
 */
function readPermissions(code, i, base) {
  const inline = /^\s*permissions:\s*(.*?)\s*(#.*)?$/.exec(code[i])[1];
  const all = (level) => Object.fromEntries(PERMISSION_SCOPES.map((k) => [k, level]));
  if (inline === 'read-all') return all('read');
  if (inline === 'write-all') return all('write');
  const out = {};
  let entries = [];
  if (inline) {
    const m = /^\{\s*(.*?)\s*\}$/.exec(inline);
    if (!m) throw new Error(`권한 꼴을 읽지 못했다: ${inline}`);
    entries = m[1] ? m[1].split(',') : [];
  } else {
    for (let j = i + 1; j < code.length && (code[j].trim() === '' || code[j].search(/\S/) > base); j++) if (code[j].trim()) entries.push(code[j]);
  }
  for (const e of entries) {
    const m = /^\s*([a-z-]+)\s*:\s*(none|read|write)\s*(#.*)?$/.exec(e);
    if (!m) throw new Error(`권한 줄을 읽지 못했다: ${e.trim()}`);
    out[m[1]] = m[2];
  }
  return out;
}

/**
 * 규칙 10에 필요한 것만 뽑는다: 맨 위 `permissions:` 표와, 잡마다 이름·줄 번호·잡 권한·부르는 재사용 워크플로.
 * 맨 위 `permissions:`가 없으면 top은 null이고, 잡 권한이 없으면 perms는 null이다.
 */
function workflowShape(code) {
  const topAt = code.findIndex((l) => /^permissions:/.test(l));
  const top = topAt >= 0 ? readPermissions(code, topAt, 0) : null;
  const jobs = [];
  const start = code.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start >= 0) {
    let job = null;
    for (let i = start + 1; i < code.length; i++) {
      const l = code[i];
      if (/^\S/.test(l)) break;
      const key = /^ {2}([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(l);
      if (key) {
        job = { name: key[1], line: i, perms: null, uses: null };
        jobs.push(job);
      } else if (job) {
        if (/^ {4}permissions:/.test(l)) job.perms = readPermissions(code, i, 4);
        const u = /^ {4}uses:\s*(['"]?)(\.\/[^'"\s#]+)\1/.exec(l);
        if (u) job.uses = u[2];
      }
    }
  }
  return { top, jobs };
}

/**
 * 규칙 10: 이 파일의 잡이 부르는 같은 저장소 재사용 워크플로를 읽어,
 * 부른 쪽이 준 권한보다 더 큰 권한을 요구하는지 본다.
 * 요구가 더 크면 GitHub이 실행을 시작하지 않으므로, PR에서 미리 실패로 알린다.
 */
function checkCalledPermissions(file, code) {
  const errors = [];
  let shape;
  try {
    shape = workflowShape(code);
  } catch (e) {
    return [`${file}: ${e.message}`];
  }
  // 저장소 뿌리를 찾는다. 이 파일이 .github/workflows/<파일> 아래 있으면 두 단계 위가 뿌리다.
  // 그 밖의 자리면 부른 워크플로를 이 파일과 같은 폴더에서 찾는다.
  const abs = resolve(file);
  const wfDir = dirname(abs);
  const root = /[\\/]\.github[\\/]workflows$/.test(wfDir) ? dirname(dirname(wfDir)) : null;
  for (const job of shape.jobs) {
    if (!job.uses) continue;
    const given = job.perms ?? shape.top ?? {};
    const target = root ? join(root, job.uses) : join(wfDir, job.uses.split('/').pop());
    let text;
    try {
      text = readFileSync(target, 'utf8');
    } catch {
      errors.push(`${file}:${job.line + 1}: 잡 ${job.name}가 부르는 ${job.uses}를 읽지 못했다(규칙 10)`);
      continue;
    }
    let calledShape;
    try {
      calledShape = workflowShape(text.split(/\r?\n/).map((l) => (/^\s*#/.test(l) ? '' : l)));
    } catch (e) {
      errors.push(`${job.uses}: ${e.message}`);
      continue;
    }
    for (const c of calledShape.jobs) {
      const want = c.perms ?? calledShape.top ?? given;
      for (const [scope, level] of Object.entries(want)) {
        const have = given[scope] ?? 'none';
        if (LEVEL[level] > LEVEL[have]) {
          errors.push(`${file}:${job.line + 1}: 잡 ${job.name}가 부르는 ${job.uses}의 잡 ${c.name}가 ${scope}: ${level}를 달라는데 부르는 잡은 ${scope}: ${have}만 준다. GitHub이 그 실행을 시작하지 않는다(규칙 10, devops §4.4 '리뷰 뒤 더한 규칙' ①)`);
        }
      }
    }
  }
  return errors;
}

/** 파일 하나를 검사해 오류 문구 목록을 돌려준다. 문제가 없으면 빈 배열이다. */
function check(file, text, allowlist = []) {
  const errors = [];
  const at = (i, msg) => errors.push(`${file}:${i + 1}: ${msg}`);
  const lines = text.split(/\r?\n/);
  const code = lines.map((l) => (/^\s*#/.test(l) ? '' : l));

  const indent = (l) => l.search(/\S/);
  // 규칙 5: 체크아웃 단계 안에 `persist-credentials: false`가 있는지 본다.
  // 먼저 위로 올라가 그 단계의 `-` 줄을 찾고, 그보다 깊게 들여쓴 줄만 그 단계의 내용으로 본다.
  const persists = (i) => {
    let dash = i;
    while (dash >= 0 && !/^\s*-\s/.test(code[dash])) dash--;
    const stepIndent = dash >= 0 ? indent(code[dash]) : -1;
    for (let j = dash + 1; j < code.length && (code[j].trim() === '' || indent(code[j]) > stepIndent); j++) {
      if (/^\s*persist-credentials:\s*(['"]?)false\1\s*(#.*)?$/.test(code[j])) return true;
    }
    return false;
  };
  code.forEach((line, i) => {
    const uses = /^\s*(?:-\s+)?uses:\s*(['"]?)([^'"\s#]+)\1/.exec(line);
    if (uses) {
      const ref = uses[2];
      if (/^actions\/checkout@/.test(ref) && !persists(i)) at(i, 'actions/checkout에 persist-credentials: false가 없다');
      if (!ref.startsWith('./') && !SHA_REF.test(ref) && !DOCKER_DIGEST.test(ref)) at(i, `uses: ${ref}는 커밋 SHA(40자리)나 다이제스트로 고정하지 않았다`);
      if (!ref.startsWith('./') && !ref.startsWith('docker://')) {
        const owner = ref.split('/')[0].toLowerCase();
        if (!GITHUB_OWNERS.has(owner) && !allowlist.some((p) => globRe(p).test(ref))) {
          at(i, `uses: ${ref}는 GitHub 소유 액션이 아니고 조직 허용 목록(infra/stacks/global/github/variables.tf의 actions_patterns_allowed)에도 없다. 목록에 더하고 조직에 적용한다(D-T12 ①)`);
        }
      }
    }
    if (/\bpull_request_target\b/.test(line)) at(i, 'pull_request_target은 쓰지 않는다(PR 코드가 쓰기 토큰과 비밀을 얻을 수 있다)');
    for (const expr of line.match(/\$\{\{[^}]*\}\}/g) ?? []) {
      if (untrusted(expr)) at(i, `${expr}는 사용자가 고칠 수 있는 값이다. 사건 파일(GITHUB_EVENT_PATH)에서 스크립트로 읽는다`);
    }
  });
  if (!code.some((l) => /^permissions:/.test(l))) errors.push(`${file}: 맨 위에 permissions:가 없다(워크플로 토큰 권한을 줄여 둔다)`);

  // 규칙 6: 잡 블록을 찾아 `timeout-minutes`가 있는지 본다.
  // 잡은 `jobs:` 아래 두 칸 들여쓴 이름에서 시작해, 다음 같은 깊이의 이름이나 맨 위 키, 파일 끝에서 끝난다.
  // 재사용 워크플로를 부르는 잡(`uses:`)은 부른 워크플로가 시간을 정하므로 예외로 둔다.
  const start = code.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start >= 0) {
    let job = null;
    const close = () => {
      if (job && !job.timeout && !job.reusable) at(job.line, `잡 ${job.name}에 timeout-minutes가 없다`);
    };
    for (let i = start + 1; i < code.length; i++) {
      const l = code[i];
      if (/^\S/.test(l)) break;
      const key = /^ {2}([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(l);
      if (key) {
        close();
        job = { name: key[1], line: i, timeout: false, reusable: false };
      } else if (job) {
        if (/^ {4}timeout-minutes:/.test(l)) job.timeout = true;
        if (/^ {4}uses:/.test(l)) job.reusable = true;
      }
    }
    close();
  }
  if (/(^|[\\/])build-image\.ya?ml$/.test(file)) {
    errors.push(...checkBuildJob(file, code, start));
    errors.push(...checkPublishJob(file, code, start));
  }
  errors.push(...checkWatchSteps(file, code, indent));
  errors.push(...checkCalledPermissions(file, code));
  return errors;
}

// 8. 경고만 하는 가지 점검(D-T49)
// `branch-watch.mjs count`를 부르는 단계는 `continue-on-error: true`와 그 단계의 `timeout-minutes`를 둔다.
// 이 점검은 경고만 하므로, 점검이 넘어지거나 느려져도 필수 검사(branch-policy)를 막으면 안 된다.
// 잡 전체의 시간 제한에 걸리면 continue-on-error가 소용없으므로 단계에도 시간 제한을 따로 둔다.
function checkWatchSteps(file, code, indent) {
  const errors = [];
  code.forEach((line, i) => {
    if (!/\bbranch-watch\.mjs\s+count\b/.test(line)) return;
    // 그 명령이 들어 있는 단계를 찾는다. 위로 올라가 `-`로 시작하는 줄을 찾고,
    // 그 줄보다 깊게 들여쓴 줄을 그 단계의 내용으로 본다.
    let dash = i;
    while (dash >= 0 && !/^\s*-\s/.test(code[dash])) dash--;
    const stepIndent = dash >= 0 ? indent(code[dash]) : -1;
    // 단계의 키만 본다. `-` 줄에 바로 붙은 키와, `-`보다 두 칸 더 들여쓴 줄이 키다.
    // 그보다 더 깊은 줄(`env:` 아래 값, `run: |` 블록 내용)은 키가 아니다.
    const keys = [(code[dash] ?? '').replace(/^\s*-\s+/, '')];
    for (let j = dash + 1; j < code.length && (code[j].trim() === '' || indent(code[j]) > stepIndent); j++) {
      if (indent(code[j]) === stepIndent + 2) keys.push(code[j].trim());
    }
    const key = (k) => keys.some((l) => l.startsWith(`${k}:`));
    if (!keys.some((l) => /^continue-on-error:\s*(['"]?)true\1\s*(#.*)?$/.test(l))) {
      errors.push(`${file}:${i + 1}: branch-watch.mjs count 단계에 continue-on-error: true가 없다(경고만 하는 점검이 필수 검사를 막는다, D-T49)`);
    }
    if (!key('timeout-minutes')) {
      errors.push(`${file}:${i + 1}: branch-watch.mjs count 단계에 timeout-minutes가 없다(잡 시간 제한에 걸리면 필수 검사가 실패한다, D-T49)`);
    }
  });
  return errors;
}

// 7. build-image.yml의 빌드 잡(D-T32 ①, docs/devops.md §3.1·§4.2)
// 빌드 잡은 저장소 코드를 실행하므로 서명 신원·레지스트리 쓰기·출처 증명 권한을 주지 않는다.
// 잡 권한은 `contents: read` 하나뿐이어야 하고, 레지스트리 로그인·푸시·서명·출처 증명 단계와
// 캐시 복원·저장, 비밀 값이 없어야 한다. 게시는 따로 된 게시 잡(publish)이 맡는다(wbs 0.1.5).
const BUILD_JOB_FORBIDDEN = [
  [/\bid-token\s*:/, 'id-token 권한'],
  [/\bpackages\s*:\s*write\b/, 'packages: write 권한'],
  [/\battestations\s*:\s*write\b/, 'attestations: write 권한'],
  [/\bdocker\s+login\b/, 'docker login'],
  [/\bdocker\s+push\b/, 'docker push'],
  [/--push\b/, '--push'],
  [/\bcosign\b/, 'cosign'],
  [/\buses:\s*['"]?docker\/login-action@/, 'docker/login-action'],
  [/\buses:\s*['"]?actions\/attest/, 'actions/attest'],
  [/^\s*push:\s*['"]?true\b/, 'push: true'],
  [/\btype=registry\b/, 'type=registry 출력'],
  [/\bpush=true\b/, 'push=true 출력'],
  // 레지스트리 자격 증명 같은 비밀 값은 빌드 잡에 들이지 않는다(2026-11-03 코드 리뷰).
  // 빌드 잡은 저장소 코드를 실행하므로, 비밀 값을 주면 그 코드가 읽을 수 있다.
  [/\$\{\{\s*secrets\./, '비밀 값(secrets.)'],
  [/^\s*secrets:\s*inherit\b/, 'secrets: inherit'],
  [/\bdocker\s+image\s+push\b/, 'docker image push'],
  [/\bcrane\s+(push|copy|cp|append|mutate)\b/, 'crane 푸시'],
  [/\bskopeo\s+copy\b/, 'skopeo copy'],
  [/\boras\s+push\b/, 'oras push'],
  // 출시·핫픽스 후보 빌드는 캐시를 복원·저장하지 않는다(D-T32 ②, docs/devops.md §3.4 '출시 후보 빌드는 캐시를 쓰지 않는다').
  // PR에서 오염시킨 캐시가 출시 빌드에 섞이면, 검증하지 않은 코드가 출시 이미지에 들어갈 수 있다.
  // 아래 목록은 모두 캐시를 복원하거나 저장하는 수단이다(actions/cache와 그 하위 restore·save 포함).
  [/\buses:\s*['"]?actions\/cache(\/|@)/, 'actions/cache 단계'],
  [/\bcache-from\s*:/, 'cache-from 설정'],
  [/\bcache-to\s*:/, 'cache-to 설정'],
  [/--cache-from\b/, '--cache-from'],
  [/--cache-to\b/, '--cache-to'],
  [/--mount=type=cache\b/, '--mount=type=cache'],
  [/\bcache-mode\s*:/, 'cache-mode'],
];

function checkBuildJob(file, code, jobsStart) {
  const errors = [];
  const where = (i) => `${file}:${i + 1}`;
  if (jobsStart < 0) return [`${file}: 잡 build가 없다(D-T32 ①: 빌드 잡과 게시 잡을 나눈다)`];
  let from = -1;
  let to = code.length;
  for (let i = jobsStart + 1; i < code.length; i++) {
    const l = code[i];
    if (/^\S/.test(l)) {
      to = Math.min(to, i);
      break;
    }
    const key = /^ {2}([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(l);
    if (!key) continue;
    if (from >= 0) {
      to = i;
      break;
    }
    if (key[1] === 'build') from = i;
  }
  if (from < 0) return [`${file}: 잡 build가 없다(D-T32 ①: 빌드 잡과 게시 잡을 나눈다)`];
  const block = code.slice(from + 1, to);
  // 잡 build의 권한: 잡 바로 아래에 네 칸 들여쓴 `permissions:`를 읽는다.
  const p = block.findIndex((l) => /^ {4}permissions:/.test(l));
  if (p < 0) {
    errors.push(`${where(from)}: 잡 build에 잡 권한(permissions: contents: read)이 없다(D-T32 ①)`);
  } else {
    const inline = /^ {4}permissions:\s*(.*?)\s*(#.*)?$/.exec(block[p])[1];
    let entries;
    if (inline) {
      const m = /^\{\s*(.*?)\s*\}$/.exec(inline);
      entries = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [inline];
    } else {
      entries = [];
      for (let j = p + 1; j < block.length && (block[j].trim() === '' || /^ {6,}/.test(block[j])); j++) if (block[j].trim()) entries.push(block[j].trim());
    }
    const norm = entries.map((e) => e.replace(/\s*:\s*/, ': '));
    if (!(norm.length === 1 && norm[0] === 'contents: read')) {
      errors.push(`${where(from + 1 + p)}: 잡 build의 권한은 contents: read 하나뿐이어야 한다(D-T32 ①): ${entries.join(', ') || '(비었음)'}`);
    }
  }
  block.forEach((l, k) => {
    for (const [re, what] of BUILD_JOB_FORBIDDEN) if (re.test(l)) errors.push(`${where(from + 1 + k)}: 잡 build에 ${what}이 있다(D-T32 ①: 빌드 잡은 레지스트리·서명·출처 증명 권한이 없다)`);
  });
  return errors;
}

// 11. build-image.yml의 게시 잡(BAS-020, D-T32 ①)
// 게시 잡은 저장소 코드를 체크아웃·실행하지 않고 비밀 값도 받지 않는다.
// 대신 서명 신원(id-token)·레지스트리 쓰기(packages)·출처 증명(attestations) 권한과
// cosign·attest 단계를 갖춘다. 게시 잡이 없으면 이 규칙은 건너뛴다.
const PUBLISH_ALLOWED = { contents: 'read', 'id-token': 'write', packages: 'write', attestations: 'write' };
const PUBLISH_FORBIDDEN = [
  [/\buses:\s*['"]?actions\/checkout@/, '저장소 체크아웃(actions/checkout)'],
  [/\$\{\{\s*secrets\./, '비밀 값(secrets.)'],
  [/^\s*secrets:\s*inherit\b/, 'secrets: inherit'],
];

/** `jobs:` 아래에서 이름이 name인 잡의 줄 범위를 찾는다. 없으면 null이다. */
function jobRange(code, jobsStart, name) {
  if (jobsStart < 0) return null;
  let from = -1;
  let to = code.length;
  for (let i = jobsStart + 1; i < code.length; i++) {
    const l = code[i];
    if (/^\S/.test(l)) {
      to = Math.min(to, i);
      break;
    }
    const key = /^ {2}([A-Za-z_][\w-]*):\s*(#.*)?$/.exec(l);
    if (!key) continue;
    if (from >= 0) {
      to = i;
      break;
    }
    if (key[1] === name) from = i;
  }
  return from < 0 ? null : { from, to };
}

function checkPublishJob(file, code, jobsStart) {
  const range = jobRange(code, jobsStart, 'publish');
  if (!range) return [];
  const errors = [];
  const where = (i) => `${file}:${i + 1}`;
  const block = code.slice(range.from + 1, range.to);
  if (!block.some((l) => /^\s{4}needs:\s*(?:\[[^\]]*\bbuild\b[^\]]*\]|build)\s*(#.*)?$/.test(l))) errors.push(`${where(range.from)}: 잡 publish에 needs: build가 없다(BAS-020)`);
  const p = block.findIndex((l) => /^ {4}permissions:/.test(l));
  if (p < 0) {
    errors.push(`${where(range.from)}: 잡 publish에 잡 권한이 없다(BAS-020)`);
  } else {
    const inline = /^ {4}permissions:\s*(.*?)\s*(#.*)?$/.exec(block[p])[1];
    const entries = [];
    if (inline) {
      const m = /^\{\s*(.*?)\s*\}$/.exec(inline);
      if (m) for (const s of m[1].split(',')) if (s.trim()) entries.push(s.trim());
    } else {
      for (let j = p + 1; j < block.length && (block[j].trim() === '' || /^ {6,}/.test(block[j])); j++) if (block[j].trim()) entries.push(block[j].trim());
    }
    const got = Object.fromEntries(entries.map((e) => {
      const [k, v] = e.split(/\s*:\s*/);
      return [k, v];
    }));
    if (JSON.stringify(Object.keys(got).sort()) !== JSON.stringify(Object.keys(PUBLISH_ALLOWED).sort())) errors.push(`${where(range.from + 1 + p)}: 잡 publish의 권한은 ${Object.keys(PUBLISH_ALLOWED).join('·')}뿐이어야 한다(BAS-020): ${entries.join(', ')}`);
    for (const [k, v] of Object.entries(PUBLISH_ALLOWED)) if (got[k] !== v) errors.push(`${where(range.from + 1 + p)}: 잡 publish의 ${k}는 ${v}여야 한다(BAS-020)`);
  }
  block.forEach((l, k) => {
    for (const [re, what] of PUBLISH_FORBIDDEN) if (re.test(l)) errors.push(`${where(range.from + 1 + k)}: 잡 publish에 ${what}가 있다(BAS-020)`);
  });
  if (!block.some((l) => /\bcosign\s+sign\b/.test(l))) errors.push(`${where(range.from)}: 잡 publish에 cosign 단계가 없다(BAS-020)`);
  if (!block.some((l) => /\buses:\s*['"]?actions\/attest/.test(l))) errors.push(`${where(range.from)}: 잡 publish에 actions/attest 단계가 없다(BAS-020)`);
  return errors;
}

let files = process.argv.slice(2);
let allowlistFile = ALLOWLIST_TF;
const flag = files.indexOf('--allowlist');
if (flag >= 0) {
  allowlistFile = files[flag + 1];
  files.splice(flag, 2);
}
let allowlist;
try {
  allowlist = readAllowlist(readFileSync(allowlistFile, 'utf8'));
} catch (e) {
  console.log(`실패: 조직 액션 허용 목록을 읽지 못했다(${allowlistFile}): ${e.code ?? e.message} (D-T12 ①)`);
  process.exit(1);
}
if (files.length === 0) {
  files = existsSync(DIR) ? readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(DIR, f).replace(/\\/g, '/')) : [];
  if (files.length === 0) {
    console.log(`실패: ${DIR}에 검사할 워크플로가 없다`);
    process.exit(1);
  }
}
const errors = files.flatMap((f) => check(f, readFileSync(f, 'utf8'), allowlist));
for (const e of errors) console.log(`실패: ${e}`);
if (errors.length === 0) console.log(`통과: 워크플로 ${files.length}개`);
process.exitCode = errors.length ? 1 : 0;
