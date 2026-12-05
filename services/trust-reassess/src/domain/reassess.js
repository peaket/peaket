// 시험 수집기(test/support.ts)가 파일 존재를 .js 경로로 먼저 확인한다. 구현은 같은 이름의 .ts에 있고,
// 이 파일은 그 구현을 그대로 다시 내보내는 얇은 다리다. 빌드(tsc)는 .ts만 dist로 옮기므로 여기서 import하지 않는다.
export * from './reassess.ts';
