# ADR-0495: 소비자 웹 다크 모드 스위치를 푸터 언어 메뉴 아래에 두고 선택을 저장한다

- **상태**: 채택(2026-12-19, 소유자 지시).
- **관련**: [docs/design/d1-brief.md](../design/d1-brief.md) §4, [docs/design/d2-design-system.md](../design/d2-design-system.md) §1, [docs/frontend.md](../frontend.md) §3.12·§5.14.2, [ADR-0326](0326-csp-same-origin-script-integrity.md), `packages/ds/src/components/WebShell/WebFooter.tsx`, `apps/web/src/shared/lib/theme.ts`, `apps/web/public/theme-preference.js`, `apps/web/src/_app/layouts/RootDocument.tsx`.
- **관련 ID**: NFR-020, FE-T18.

## 맥락

- 소비자 웹은 운영체제 테마를 따르는 SEED 색 모드 스크립트를 싣고 있었지만, 사용자가 화면 안에서 라이트·다크를 직접 바꾸는 버튼이 없었다.
- 소유자는 푸터의 다국어 지원 메뉴 바로 아래에 다크/라이트 토글을 두라고 정했다.

## 결정

1. **푸터의 언어 메뉴 아래에 다크 모드 스위치를 둔다.** `WebShell`·`WebFooter`가 지금 테마와 전환 함수를 받아 `role="switch"` 체크박스로 그리고, AppShell이 `useThemeMode`를 통해 실제 테마와 전환 동작을 넘긴다.
2. **선택은 `localStorage`의 `peaket.theme`에 `light` 또는 `dark`로 저장한다.** 값이 없을 때는 지금처럼 운영체제 테마를 따르고, 로그아웃해도 이 표시 설정은 지우지 않는다.
3. **첫 그림 전에 저장한 선택을 입힌다.** 루트 문서가 SEED 색 모드 스크립트 다음에 같은 출처 `/theme-preference.js`를 실어 저장값이 있으면 `data-seed-user-color-scheme`을 덮어쓰고, 운영체제 테마가 바뀐 뒤에도 저장값이 있으면 다시 입힌다.
4. **같은 출처 스크립트의 빌드 SRI 원칙을 그대로 따른다(ADR-0326).** `apps/web/scripts/build-color-mode.mjs`가 `theme-preference.js`의 SHA-256을 `src/_app/theme/theme-preference-sri.ts`의 `THEME_PREFERENCE_SRI`에 쓰고, 루트 문서가 `integrity`로 싣는다. `color-mode --check`가 두 파일을 함께 본다.

## 버린 안

- **관제 콘솔처럼 머리에 테마 버튼을 둔다**: 소유자가 푸터 언어 메뉴 아래를 지정했다. 소비자 웹의 머리는 검색·알림·장바구니로 이미 차 있다.
- **저장하지 않고 화면마다 초기화한다**: 새로고침·화면 이동마다 테마가 바뀌어 사용자 선택이 유지되지 않는다.
- **새 선택을 쿠키로 서버에 보낸다**: 화면 표시 설정을 서버 응답 캐시·ISR과 얽히게 만들며, 클라이언트가 쿠키를 쓰지 않는 프론트엔드 규칙(docs/frontend.md §3.12)에도 어긋난다.

## 결과

- 사용자는 운영체제 설정과 상관없이 푸터에서 밝게·어둡게를 바꿀 수 있고, 새로고침·다른 화면·재방문에도 그 선택이 유지된다.
- 운영체제 테마를 따르는 기본 동작은 저장값이 없을 때 그대로 남는다.
- `/theme-preference.js`는 외부 출처가 아닌 같은 출처 정적 파일이고, 요청 화면은 nonce, 캐시 화면은 `'self'`와 SRI로 실린다.
