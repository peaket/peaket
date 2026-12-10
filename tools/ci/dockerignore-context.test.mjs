// 이미지 빌드 맥락 정적 시험(2026-12-03, 계획 docs/review/plans/W12-mesh.md '잔여 2026-12-03' 덤).
// 이미지 빌드 맥락은 저장소 뿌리이고, .dockerignore가 services·apps를 통째로 뺀 뒤 이미지 폴더만 '!'로 다시 연다(.dockerignore 머리 주석).
// 다시 열지 않은 폴더를 Dockerfile이 COPY하면 docker build가 "not found"로 멈춘다(services/evidence-collector, F-01-1 OPS-030 보고).
// Docker를 부르지 않고 .dockerignore 규칙(줄 차례대로 맞추고 나중 줄이 이긴다, '!'는 다시 넣기, 부모 폴더가 맞으면 그 아래도 맞음,
// '*'·'?'는 한 단계, '**'는 여러 단계)을 흉내 내어 각 Dockerfile의 COPY 원본이 맥락에 남는지 본다. 실제 빌드는 계획의 docker build로 따로 본다.
// 실행(저장소 뿌리): node --test tools/ci/dockerignore-context.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (p) => relative(REPO, p).split('\\').join('/');

/** .dockerignore 한 줄의 꼴 → 정규식(맥락 뿌리 기준 상대 경로 전체에 맞춘다) */
function patternRegex(pattern) {
  let src = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      // '**/'는 0단계 이상의 폴더, 끝의 '**'는 무엇이든
      if (pattern[i + 2] === '/') {
        src += '(?:.*/)?';
        i += 2;
      } else {
        src += '.*';
        i += 1;
      }
    } else if (c === '*') src += '[^/]*';
    else if (c === '?') src += '[^/]';
    else src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${src}$`);
}

/** .dockerignore → [{ exclusion, re, raw }] (빈 줄·주석 줄은 뺀다. 앞의 '/'·끝의 '/'는 지운다) */
function readRules(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    let t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const exclusion = t.startsWith('!');
    if (exclusion) t = t.slice(1).trim();
    t = t.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!t) continue;
    out.push({ exclusion, re: patternRegex(t), raw: line.trim() });
  }
  return out;
}

/** 그 경로(또는 그 부모 폴더)가 마지막으로 맞은 규칙에서 빠지는가 */
function ignored(rules, path) {
  const parts = path.split('/');
  const candidates = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  let out = false;
  for (const r of rules) if (candidates.some((c) => r.re.test(c))) out = !r.exclusion;
  return out;
}

/** 폴더 아래 Dockerfile(node_modules·점 폴더 뺌) */
function dockerfiles(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const n of readdirSync(dir).sort()) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) dockerfiles(p, acc);
    else if (n === 'Dockerfile') acc.push(p);
  }
  return acc;
}

/** Dockerfile의 맥락에서 가져오는 COPY·ADD 원본(--from 단계 복사 빼고, 줄 이음 '\' 합침) */
function copySources(text) {
  const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = /^\s*(COPY|ADD)\s+(.*)$/i.exec(line);
    if (!m) continue;
    const args = m[2].trim().split(/\s+/);
    if (args.some((a) => /^--from=/i.test(a))) continue;
    const plain = args.filter((a) => !a.startsWith('--'));
    assert.ok(plain.length >= 2, `COPY 줄을 읽지 못했다: ${line.trim()}`);
    out.push(...plain.slice(0, -1));
  }
  return out;
}

test('OPS-030 OPS-110 빌드 맥락 ① .dockerignore 흉내가 규칙대로 판정한다(services 통째 빼기·다시 넣은 폴더·나중 줄이 이김·**/node_modules)', () => {
  const rules = readRules(['services', '!services/payment-svc', '**/node_modules', 'docs', '!docs/keep.md', 'docs'].join('\n'));
  assert.equal(ignored(rules, 'services/evidence-collector'), true, '다시 넣지 않은 서비스 폴더');
  assert.equal(ignored(rules, 'services/evidence-collector/package.json'), true, '다시 넣지 않은 서비스 폴더의 파일');
  assert.equal(ignored(rules, 'services/payment-svc'), false, '다시 넣은 서비스 폴더');
  assert.equal(ignored(rules, 'services/payment-svc/package.json'), false, '다시 넣은 서비스 폴더의 파일');
  assert.equal(ignored(rules, 'services/payment-svc/node_modules/x/index.js'), true, '어디서든 빼는 node_modules');
  assert.equal(ignored(rules, 'docs/keep.md'), true, '나중 줄(docs)이 앞의 다시 넣기를 이긴다');
  assert.equal(ignored(rules, 'packages/platform'), false, '규칙에 없는 경로');
});

test('OPS-030 OPS-110 빌드 맥락 ② services·apps의 Dockerfile이 맥락에서 COPY하는 저장소 경로는 .dockerignore로 빠지지 않는다(evidence-collector·alert-issue-relay 포함)', () => {
  const rules = readRules(readFileSync(join(REPO, '.dockerignore'), 'utf8'));
  assert.ok(rules.length > 10, '.dockerignore 규칙을 읽지 못했다');
  const files = [...dockerfiles(join(REPO, 'services')), ...dockerfiles(join(REPO, 'apps'))];
  const names = files.map(rel);
  // 빈 통과를 막는다: 보고된 두 이미지와 기존 이미지가 모두 있어야 한다
  for (const want of ['services/evidence-collector/Dockerfile', 'services/alert-issue-relay/Dockerfile', 'services/core-svc/Dockerfile', 'apps/web/Dockerfile']) assert.ok(names.includes(want), `${want}를 찾지 못했다`);
  assert.ok(files.length >= 15, `Dockerfile 수 ${files.length}`);
  const missing = [];
  let checked = 0;
  for (const f of files) {
    for (const src of copySources(readFileSync(f, 'utf8'))) {
      const path = src.replace(/^\.\//, '').replace(/\/+$/, '');
      if (path === '' || path === '.') continue;
      assert.ok(existsSync(join(REPO, path)), `${rel(f)}: COPY 원본 ${src}가 저장소에 없다`);
      checked++;
      if (ignored(rules, path)) missing.push(`${rel(f)}: ${src}`);
    }
  }
  assert.ok(checked >= 60, `본 COPY 원본 수 ${checked}`);
  assert.deepEqual(missing, [], '.dockerignore가 빼서 빌드 맥락에 없는 COPY 원본(다른 서비스와 같은 꼴로 !services/<폴더>를 더한다)');
});
