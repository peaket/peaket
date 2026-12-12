// 단위 시험의 선택 격리(FIX-ci-unit-import, ADR-0454). 격리는 시험 파일마다 새 작업 프로세스에서 모듈을 처음부터 다시 불러오는 것이다.
// 함께 쓰는 것(모듈 바꿔치기·전역 값·환경 변수·시계·표준 출력·지표와 추적 등록소)을 바꾸는 시험 파일만 격리하고 나머지는 불러온 모듈을 함께 쓴다.
// 쓰는 법: 서비스의 vitest.config.mjs에서 `export default withIsolation(defineConfig({ … }), { root: src('.') })`.
//   PEAKET_TEST_ISOLATE=all을 주면 모두 격리한다(함께 돌 때만 깨지거나 통과하는 시험을 가릴 때, 매주 unit-isolated-weekly.yml).
// 되돌리는 법: 그 서비스의 설정에서 withIsolation을 벗기면 Vitest 기본값대로 모두 격리한다(주간 워크플로의 목록에서도 뺀다).
// 설정에 isolate: false를 직접 쓰지 않는다. 의존성이 없는 잡에서도 시험이 돌게 Node 기본 모듈만 가져온다.
import { globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

// 대입(`=`, `??=` 등). 견주기(`==`·`===`)와 화살표(`=>`)는 아니다
const ASSIGN = String.raw`\s*(?:\?\?|\|\||&&)?=(?![=>])`;
const KEY = String.raw`(?:\.\w+|\[[^\]]*\])`;
/** 전역 이름 그대로거나 형을 바꿔 괄호로 감싼 꼴(`(globalThis as any)`). `app.process`·`child.stdout`처럼 다른 객체의 것은 아니다 */
const target = (name) => String.raw`(?:(?<![\w$.])${name}\b|\(\s*${name}\s+as\b(?:[^()]|\([^()]*\))*\))`;
const GLOBAL = 'global(?:This)?';
const ENV = String.raw`process\.env`;
const METRICS = String.raw`['"](?:@prometheus-io/client|prom-client)['"]`;

// 주석은 떼지 않는다. 글로 잘못 떼면 위험한 줄을 놓치고, 주석 때문에 격리하면 조금 느릴 뿐이다
const RISKY = [
  String.raw`\bvi\.(?:mock|doMock|unmock|doUnmock|resetModules|stubGlobal|stubEnv|useFakeTimers)\s*\(`,
  // 전역 기능 가로채기. 시험이 만든 객체나 클래스의 가로채기는 Vitest가 파일 사이에 되돌린다
  String.raw`\bvi\.spyOn\(\s*\(?\s*(?:${GLOBAL}|process(?:\.std(?:out|err))?|console)(?:\s*,|\s+as\b)`,
  target(ENV) + KEY + '?' + ASSIGN,
  target(GLOBAL) + KEY + '+' + ASSIGN,
  target(String.raw`process\.std(?:out|err)`) + KEY + ASSIGN,
  String.raw`\bdelete\s+` + target(`(?:${ENV}|${GLOBAL})`) + KEY,
  String.raw`\bObject\.assign\(\s*` + target(`(?:${ENV}|${GLOBAL})`),
  // 전역 추적 등록. startTelemetry는 공용 패키지 안에서 등록해 시험 글에는 부르기만 보인다
  String.raw`\b(?:setGlobal\w*|registerInstrumentations|startTelemetry)\s*\(`,
  // 전역 지표 등록소. 형만 가져오는 글(import type)은 실행 때 사라진다
  String.raw`\bimport\s+(?!type\b)[^;'"]*\bfrom\s*${METRICS}`,
  String.raw`\bimport\s*\(?\s*${METRICS}`,
].map((source) => new RegExp(source));

const IMPORTS = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const slashed = (path) => path.replaceAll('\\', '/');

/** 상대 경로로 가져온 코드 파일. TypeScript는 원본이 .ts여도 '.js'로 적는다. 없는 파일과 코드가 아닌 파일은 undefined다 */
function imported(from, spec) {
  const path = resolve(dirname(from), spec);
  return [path, path.replace(/\.([cm]?)js$/, '.$1ts'), `${path}.ts`].find((p) => /\.[cm]?[jt]s$/.test(p) && isFile(p));
}

/** 시험 파일이나 그것이 가져오는 같은 서비스 test/ 아래의 도움 파일이 함께 쓰는 것을 바꾸면 true */
export function needsIsolation(file) {
  const start = resolve(file);
  const testDir = /^.*\/test\//.exec(slashed(start))?.[0] ?? `${slashed(dirname(start))}/`;
  const seen = new Set([start]);
  // 도는 동안 더해지는 파일까지 훑는다
  for (const path of seen) {
    const text = readFileSync(path, 'utf8');
    if (RISKY.some((risky) => risky.test(text))) return true;
    for (const [, spec] of text.matchAll(IMPORTS)) {
      const next = imported(path, spec);
      if (next && slashed(next).startsWith(testDir)) seen.add(next);
    }
  }
  return false;
}

/** Vitest 설정을 작업자를 함께 쓰는 프로젝트(shared)와 파일마다 격리하는 프로젝트(isolated)로 나눈다 */
export function withIsolation(config, { root }) {
  const { include, ...test } = config.test;
  const exclude = test.exclude ?? ['**/node_modules/**', '**/.git/**'];
  const files = globSync(include, { cwd: root })
    .map(slashed)
    .filter((file) => !exclude.some((glob) => posix.matchesGlob(file, glob)))
    .sort();
  // 빈 목록이면 프로젝트가 없어 Vitest가 기본 목록으로 돈다
  if (files.length === 0) throw new Error(`${root}에 단위 시험 파일이 없다: ${include}`);

  const all = process.env.PEAKET_TEST_ISOLATE === 'all';
  const isolated = files.filter((file) => all || needsIsolation(join(root, file)));
  const shared = files.filter((file) => !isolated.includes(file));
  // 맨 위에 include를 남기면 프로젝트마다 이어 붙어 모든 파일이 두 번 돈다. 나머지 값은 extends로 물려받는다
  const project = (name, isolate, list) => ({ extends: true, test: { name, isolate, include: list } });
  const projects = [project('shared', false, shared), project('isolated', true, isolated)].filter((p) => p.test.include.length > 0);
  return { ...config, test: { ...test, projects } };
}
