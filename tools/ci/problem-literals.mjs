// 형 검사와 서비스 린트가 보지 못하는 곳(화면 앱, 로컬 게이트웨이, 엣지 함수, 배포 설정, 가짜 API)의 오류 본문이 계약의 목록과 맞는지 본다(ADR-0723 결정 7).
// 보는 것
// - https://peaket.example/problems/<이름>의 이름은 목록(openapi x-peaket-problem-types)에 있어야 한다
// - 이름이나 about:blank를 type으로 적은 오류 본문에는 title과 status가 함께 있고, 이름이면 그 값이 목록과 같아야 한다
// - 가짜 API의 문제 표('이름': [상태 코드, '제목'])도 목록과 같아야 한다
// 시험 파일은 틀린 답을 일부러 만들므로 보지 않는다. 서비스 코드는 형 검사와 린트(packages/config/eslint/problem-responses.mjs)가 본다.
// 사용: node tools/ci/problem-literals.mjs(어긋나면 줄마다 적고 1로 끝난다). 시험은 problem-literals.test.mjs다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { problemTypesOf } from './problem-types.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WHERE = ['apps', 'tools/local', 'deploy', 'services/*/edge', 'packages/api-client/src'];
const SOURCE = /\.(?:mjs|js|ts|tsx|ya?ml|json|lua)$/;
// gateway-echo는 게이트웨이 시험의 대역 백엔드라 이 시스템에 없는 이름을 일부러 낸다
const SKIPPED = /\.test\.|\.spec\.|\/test\/|\/e2e\/|\/gen\/|\.stories\.|\/gateway-echo\.mjs$/;

/** 본문 한 덩어리에서 칸 하나의 글자 값 */
const fieldOf = (body, name) => new RegExp(`["']?\\b${name}["']?\\s*:\\s*(?:(\\d+)|'([^']*)'|"([^"]*)")`).exec(body)?.slice(1).find((v) => v !== undefined);

/** type 칸을 둘러싼 중괄호 안의 글(안쪽 중괄호는 그대로 둔다) */
function objectAround(text, at) {
  const start = text.lastIndexOf('{', at);
  const end = text.indexOf('}', at);
  return start < 0 || end < 0 ? '' : text.slice(start, end + 1);
}

/**
 * @param {string} text 파일 내용
 * @param {Map<string, { status: number, title: string }>} types 계약의 목록
 * @returns {{ line: number, message: string }[]}
 */
export function problemFaults(text, types) {
  const faults = [];
  const report = (at, message) => faults.push({ line: text.slice(0, at).split('\n').length, message });
  for (const m of text.matchAll(/https:\/\/peaket\.example\/problems\/([a-z0-9-]+)/g)) {
    if (!types.has(m[1])) report(m.index, `목록에 없는 오류 이름: ${m[1]}`);
  }
  for (const m of text.matchAll(/["']?\btype["']?\s*:\s*["'](?:about:blank|https:\/\/peaket\.example\/problems\/([a-z0-9-]+))["']/g)) {
    const body = objectAround(text, m.index);
    const status = fieldOf(body, 'status');
    const title = fieldOf(body, 'title');
    // 값이 변수면 글자가 없다. 칸이 아예 없을 때만 빠졌다고 본다
    for (const name of ['title', 'status']) if (!new RegExp(`\\b${name}\\b`).test(body)) report(m.index, `오류 본문에 ${name}이 없다`);
    const known = types.get(m[1] ?? '');
    if (known && status !== undefined && Number(status) !== known.status) report(m.index, `${m[1]}의 상태 코드는 ${known.status}다(적힌 값 ${status})`);
    if (known && title !== undefined && title !== known.title) report(m.index, `${m[1]}의 제목은 '${known.title}'다(적힌 값 '${title}')`);
  }
  for (const m of text.matchAll(/^\s*'?([a-z0-9-]+)'?: \[(\d{3}), '([^']*)'/gm)) {
    const known = types.get(m[1]);
    if (!known) report(m.index, `목록에 없는 오류 이름: ${m[1]}`);
    else if (Number(m[2]) !== known.status || m[3] !== known.title) report(m.index, `${m[1]}은 ${known.status} '${known.title}'다(적힌 값 ${m[2]} '${m[3]}')`);
  }
  return faults;
}

if (import.meta.main) {
  const types = new Map(problemTypesOf(parse(readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8'))).types);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...WHERE], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter((f) => SOURCE.test(f) && !SKIPPED.test(f));
  if (files.length === 0) throw new Error('볼 파일이 없다');
  const lines = files.flatMap((f) => problemFaults(readFileSync(join(ROOT, f), 'utf8'), types).map(({ line, message }) => `${f}:${line} ${message}`));
  if (lines.length > 0) {
    console.error(`오류 본문이 계약의 목록과 다르다(${lines.length}곳, docs/api/problem-types.md):\n  ${lines.join('\n  ')}`);
    process.exitCode = 1;
  } else console.log(`오류 본문이 계약의 목록과 같다(${files.length}개 파일)`);
}
