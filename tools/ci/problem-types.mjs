// 이름 붙은 오류 목록(docs/api/openapi.yaml의 x-peaket-problem-types, RFC 9457 type)에서 만드는 것 둘(ADR-0723 결정 1·8).
//   packages/platform/src/gen/problem-types.ts  서비스가 쓰는 이름 → 상태 코드·제목 표. ProblemError는 이 표의 이름만 받는다
//   docs/api/problem-types.md                   사람이 읽는 오류 이름 문서
// 사용: node tools/ci/problem-types.mjs          → 커밋된 것이 목록과 같은지 본다(다르면 1로 끝난다)
//       node tools/ci/problem-types.mjs --write  → 다시 만든다
// pnpm --filter @peaket/contracts gen·gen:check가 함께 부른다.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
/** 문서의 한 줄에 적는 작업 이름 수. 나머지는 수로 적는다(server-busy처럼 수백 곳이 쓰는 이름) */
const SHOWN_OPERATIONS = 3;
const STATUS_NOTES = {
  400: '요청 모양이 틀렸다. 같은 요청을 다시 보내도 같다',
  401: '누구인지 확인하지 못했다. 다시 로그인하거나 인증을 새로 받는다',
  403: '누구인지는 알지만 할 수 없는 일이다',
  404: '찾는 것이 없다',
  409: '지금 상태와 부딪힌다. 새 상태를 읽고 다시 정한다',
  410: '있었지만 끝났다',
  412: '그사이 다른 곳에서 먼저 고쳤다. 새 값을 읽고 다시 고친다',
  413: '보낸 것이 너무 크다',
  415: '받지 않는 형식이다',
  422: '모양은 맞지만 업무 규칙에 맞지 않는다',
  423: '잠겨 있다',
  428: '먼저 읽은 판(If-Match)을 함께 보내야 한다',
  429: '너무 잦거나 서버가 바쁘다. Retry-After 뒤에 다시 보낸다',
  500: '서버가 처리하지 못했다',
  502: '뒤쪽 서비스가 틀린 답을 줬다',
  503: '잠시 쓸 수 없다. Retry-After 뒤에 다시 보낸다',
  504: '남은 처리 시간이 모자랐다',
};

/**
 * @param {unknown} spec 계약 문서
 * @returns {{ base: string, types: [name: string, { status: number, title: string }][] }} 이름순 목록
 */
export function problemTypesOf(spec) {
  const list = spec?.['x-peaket-problem-types'];
  if (!list?.base || !list.types) throw new Error('openapi에 x-peaket-problem-types가 없다');
  const types = Object.entries(list.types).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [name, { status, title }] of types) {
    if (!SLUG.test(name)) throw new Error(`오류 이름은 케밥 표기여야 한다: ${name}`);
    if (!Number.isInteger(status) || status < 400 || status > 599) throw new Error(`오류 상태 코드는 4xx·5xx여야 한다: ${name} ${status}`);
    if (typeof title !== 'string' || title === '') throw new Error(`오류 제목이 비었다: ${name}`);
  }
  return { base: list.base, types };
}

const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** 서비스가 읽는 TypeScript 표 */
export function renderModule({ base, types }) {
  return [
    '// 계약(docs/api/openapi.yaml의 x-peaket-problem-types)에서 만든 파일이다. 손으로 고치지 않는다: node tools/ci/problem-types.mjs --write(ADR-0723)',
    '',
    '/** type URI의 앞부분. 뒤에 이름을 붙인다 */',
    `export const PROBLEM_TYPE_BASE = ${quote(base)};`,
    '',
    '/** 오류 이름 → 상태 코드와 제목. 한 이름은 언제나 같은 상태 코드와 제목으로 낸다(docs/api/guidelines.md §2) */',
    'export const PROBLEM_TYPES = {',
    ...types.map(([name, { status, title }]) => `  ${quote(name)}: { status: ${status}, title: ${quote(title)} },`),
    '} as const satisfies Record<string, { status: number; title: string }>;',
    '',
  ].join('\n');
}

/** 오류 이름 → 그 이름을 응답 설명에 적은 작업 이름들 */
function operationsByProblem(spec, names) {
  const known = new Set(names);
  const out = new Map();
  for (const item of Object.values(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item[method];
      if (!op?.operationId) continue;
      const text = Object.entries(op.responses ?? {}).filter(([code]) => /^[45]/.test(code)).map(([, r]) => r?.description ?? '').join(' ');
      for (const word of new Set(text.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? [])) {
        if (known.has(word)) out.set(word, [...(out.get(word) ?? []), op.operationId]);
      }
    }
  }
  return out;
}

/** 사람이 읽는 문서(상태 코드마다 표 하나) */
export function renderDoc(spec) {
  const { base, types } = problemTypesOf(spec);
  const operations = operationsByProblem(spec, types.map(([n]) => n));
  const shown = (name) => {
    const ids = operations.get(name) ?? [];
    if (ids.length === 0) return '-';
    const head = ids.slice(0, SHOWN_OPERATIONS).map((id) => `\`${id}\``).join(', ');
    return ids.length > SHOWN_OPERATIONS ? `${head} 외 ${ids.length - SHOWN_OPERATIONS}개` : head;
  };
  const byStatus = Map.groupBy(types, ([, { status }]) => status);
  const sections = [...byStatus].sort(([a], [b]) => a - b).flatMap(([status, rows]) => [
    `## ${status}`,
    '',
    ...(STATUS_NOTES[status] ? [`${STATUS_NOTES[status]}.`, ''] : []),
    '| 이름 | 제목 | 쓰는 작업 |',
    '| --- | --- | --- |',
    ...rows.map(([name, { title }]) => `| \`${name}\` | ${title.replaceAll('|', '\\|')} | ${shown(name)} |`),
    '',
  ]);
  return [
    '# 오류 이름 목록',
    '',
    '> 이 문서는 계약(`docs/api/openapi.yaml`의 `x-peaket-problem-types`)에서 만든다. 손으로 고치지 않는다. 다시 만들기: `node tools/ci/problem-types.mjs --write`. 오류 응답의 설계는 [API 규칙](guidelines.md) §2에 있다.',
    '',
    `API가 오류로 답하면 본문의 \`type\`이 무슨 문제인지 알려 준다. \`type\`은 \`${base}\` 뒤에 아래 이름을 붙인 주소다. 프로그램은 이 이름으로만 문제를 가른다. 제목은 사람이 읽는 글이라 바뀔 수 있다.`,
    '',
    '한 이름은 언제나 같은 상태 코드와 제목으로 온다. 이름이 없는 오류(`about:blank`)는 상태 코드만 보고 처리한다.',
    '',
    `이름은 모두 ${types.length}개다. '쓰는 작업'은 계약의 응답 설명에 그 이름을 적은 작업(operationId)이고, 서비스끼리만 쓰는 이름은 \`-\`다.`,
    '',
    ...sections,
  ].join('\n');
}

/** 만들 파일: 저장소 기준 경로 → 내용 */
export function outputsOf(spec) {
  return new Map([
    ['packages/platform/src/gen/problem-types.ts', renderModule(problemTypesOf(spec))],
    ['docs/api/problem-types.md', renderDoc(spec)],
  ]);
}

const readOrEmpty = (path) => {
  try {
    return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
};

if (import.meta.main) {
  const outputs = outputsOf(parse(readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8')));
  if (process.argv.includes('--write')) {
    for (const [file, text] of outputs) {
      mkdirSync(dirname(join(ROOT, file)), { recursive: true });
      writeFileSync(join(ROOT, file), text);
    }
    console.log(`오류 이름 생성물 ${outputs.size}개를 만들었다`);
  } else {
    const stale = [...outputs].filter(([file, text]) => readOrEmpty(join(ROOT, file)) !== text).map(([file]) => file);
    if (stale.length > 0) {
      console.error(`오류 이름 생성물이 계약과 다르다. node tools/ci/problem-types.mjs --write 로 다시 만들어 커밋한다:\n  ${stale.join('\n  ')}`);
      process.exitCode = 1;
    } else console.log('오류 이름 생성물이 계약과 같다');
  }
}
