/**
 * 지금 작업을 끝내고 다음 작업에서 잇는다(docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다').
 * 화면을 붙이는 동안 effect에서 늦은 조각을 바로 부르면, 조각마다 스크립트 태그를 넣는 일이 붙이는 작업에 이어 붙어
 * 한 작업이 길어진다(조각 7~11개에 60ms쯤, 총 차단 시간). 그 앞에서 이것을 기다린다.
 */
export const nextTask = (): Promise<void> => new Promise((done) => setTimeout(done));
