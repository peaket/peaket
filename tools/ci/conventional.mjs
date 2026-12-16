// Conventional Commits 1.0.0 제목 규칙(docs/devops.md §2.2.5·§2.2.6, 시험 D-T41).
// 제목을 읽는 곳이 셋이다: PR 제목 검사(branch-policy.mjs), 버전 계산(release-plan.mjs), 커밋 훅(tools/claude-hooks/shell-rules.mjs).
// 한 곳에 모으지 않으면 검사가 통과시킨 제목을 버전 계산이 다르게 읽을 수 있어, 해석을 이 파일 하나로 둔다
// (openspec 변경 add-release-workflows).
//
// 내보내는 것
//   parseTitle(title, body)  형식에 맞으면 { type, scope, bang, breaking, description }, 아니면 null
//   titleErrors(title, body) PR 제목 검사의 오류 목록(빈 목록이면 통과)
export const TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'chore', 'style', 'revert'];
// <종류>[(범위)][!]: <설명>. 종류는 소문자 영문만, 설명 앞에는 빈칸 하나를 둔다
const TITLE = /^([a-z]+)(?:\(([^()\s][^()]*)\))?(!)?: (\S.*)/;
// 꼬리말은 줄머리에서 시작해야 하므로 /m을 쓴다. 명세는 BREAKING CHANGE와 BREAKING-CHANGE를 같은 뜻으로 받는다
const BREAKING = /^BREAKING[ -]CHANGE: /m;

/**
 * 제목을 해석한다. 형식에 맞으면 { type, scope, bang, breaking, description }, 아니면 null.
 * bang은 제목의 `!`, breaking은 `!`가 있거나 본문에 BREAKING CHANGE 꼬리말이 있을 때 참이다.
 */
export function parseTitle(title, body = '') {
  const m = TITLE.exec(title);
  if (!m) return null;
  return { type: m[1], scope: m[2] ?? null, bang: Boolean(m[3]), breaking: Boolean(m[3]) || BREAKING.test(body ?? ''), description: m[4] };
}

/**
 * PR 제목 검사의 오류 목록(빈 목록이면 통과).
 * 본문에 깨는 변경 꼬리말이 있는데 제목에 `!`가 없으면 오류다(버전 계산의 근거가 제목과 본문으로 갈리지 않게).
 */
export function titleErrors(title, body) {
  const c = parseTitle(title, body);
  if (!c) return [`PR 제목 '${title}'이 '<종류>[(범위)][!]: <설명>' 형식이 아니다`];
  if (!TYPES.includes(c.type)) return [`PR 제목의 종류 '${c.type}'는 허용 목록(${TYPES.join(', ')})에 없다`];
  if (c.breaking && !c.bang) return ['본문에 BREAKING CHANGE 꼬리말이 있으면 제목에도 !를 붙인다(예: feat(queue)!: …)'];
  return [];
}
