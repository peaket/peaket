// 출시 태그 규칙(docs/devops.md §2.2.5): vX.Y.Z(앞자리 0 없음). release-plan.mjs와 contract-breaking.mjs가 함께 쓴다.
// 명령줄에서 바로 도는 파일이 아니라 두 스크립트가 가져다 쓰는 작은 모듈이다. 입력은 태그 이름이나 버전 글자, 출력은 숫자 배열과 차례다.
export const TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
/** 'X.Y.Z'를 숫자 셋으로 바꾼다. 앞의 v는 부르는 쪽이 뗀다 */
export const semver = (s) => s.split('.').map(Number);
/** 버전 숫자 둘을 앞자리부터 견준다(정렬용). 음수면 a가 앞, 양수면 b가 앞이다 */
export const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** 태그 이름 목록에서 출시 태그만 골라 SemVer 차례로(가장 큰 것이 앞) {name, v}를 돌려준다. 출시 태그가 아니면 버린다 */
export function sortReleaseTags(names) {
  return names.filter((t) => TAG.test(t))
    .map((t) => ({ name: t, v: semver(t.slice(1)) }))
    .sort((a, b) => compare(b.v, a.v));
}
