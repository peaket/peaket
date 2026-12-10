// 데모 빌드 여부(C-T60 '자기 점검(시연)' 화면 자리, OPS-400, ADR-0162 결정 2, docs/devops.md §4.3 '데모 환경 표시와 같은 설정값').
// 콘솔은 정적 앱이라 실행 때 설정 파일이 없다. 값은 빌드 때 PEAKET_CONSOLE_DEMO가 정확히 '1'이면 webpack 정의 __CONSOLE_DEMO__가 true가 된다
// (webpack.config.mjs). BAT-375의 데모 막대도 같은 값을 쓴다. 화면 값은 보이기만 정한다: 본인 이상 건 종결은 데모 모드 ops-svc만 받으므로
// 화면 값과 서버 값이 어긋나도 막는 쪽이 이긴다.

/**
 * 데모 빌드면 참. 정의가 없거나(단위 시험·다른 빌드) 불 true가 아닌 값(글자 '1'·'true', 숫자 1)이면 거짓이다.
 * 부를 때마다 읽는다(시험은 전역 __CONSOLE_DEMO__를 넣고 뺀다).
 */
export function isDemoBuild(): boolean {
  return typeof __CONSOLE_DEMO__ !== 'undefined' && __CONSOLE_DEMO__ === true;
}
