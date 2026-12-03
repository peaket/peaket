# ADR-0384: 관제 콘솔 테마·좁은 화면·사이드바 역할을 창 폭과 화면별 목업에서 분리한다(2026-11-24)

- **상태**: 채택(2026-11-24). 소유자가 `/commands`를 보다가 창 폭에 따라 배경색이 바뀌고, 좁은 화면에서 3열·2열 카드가 눌리며, 화면마다 사이드바 메뉴가 달라지는 것을 지적해 정했다.
- **관련**: [docs/design/d1](../design/d1-brief.md) §4, [d2](../design/d2-design-system.md) §1, [d4](../design/d4-handoff-checklist.md) #14, [d5](../design/d5-screen-blueprint.md) §3.3·§3.9·§7.1, [docs/architecture.md](../architecture.md) §8.5
- **관련 ID**: SCR-030, SCR-029, SCR-045, ADR-0061, ADR-0135(낮음-104)

## 맥락

- 지금까지 관제 콘솔은 데스크톱 배치(`lg` 1280 이상)에서 다크, 휴대폰·태블릿 배치에서 OS 설정(`system`)이 처음 값이었다. 그래서 같은 화면에서 창 폭을 1279px 아래로 줄이면 라이트 OS에서 배경이 라이트로 바뀌었다. 운영자는 이것을 다크·라이트 모드가 아니라 폭에 따른 색 변화로 읽었다.
- `/commands` 연결 화면은 12열 격자의 `span-4` 셋을 데스크톱·태블릿·휴대폰 모두에 그대로 써서, 1024px에서 304px짜리 3열이 되고 390px에서는 카드가 눌렸다. 일부 화면만 휴대폰에서 `span-12`로 바꿔 두어 화면마다 규칙이 달랐다.
- 카탈로그·목록·상세 위젯이 `widget-head`/`widget-body` 없이 제목·본문을 직접 넣어, 좁은 화면에서 글자가 카드 테두리에 붙었다.
- 휴대폰에서 탭 줄은 `overflow:hidden`으로 잘렸고, 하단 탭 막대는 긴 화면을 내려야만 보였다.
- 화면마다 `usePreviewHost({ session: BOARD_PEOPLE... })`로 셸의 역할을 목업 사람으로 덮어써, 같은 로그인으로 `/commands`는 commander 메뉴, `/customers`는 cs_agent 메뉴, `/settlements`는 operator 메뉴를 보였다. 실제 세션 역할을 셸이 읽는 곳은 없었다.

## 결정

### 1. 테마는 사용자 설정 하나로, 창 폭과 분리한다

- `ThemePref`는 그대로 `auto | dark | light`다. 처음 값은 **다크**다(저장된 값이 없거나 깨졌을 때).
- `auto`는 **모든 배치에서** `prefers-color-scheme`을 따른다. 데스크톱이면 다크, 휴대폰이면 OS 설정 같은 분기는 없앤다.
- 창 폭이 바뀌어도 테마는 바뀌지 않는다. `/me`의 [화면 테마]와 주소의 `?theme=`만 테마를 바꾼다.
- 저장 키(`peaket.console.ui`)와 값은 그대로라 마이그레이션은 없다. 예전에 `auto`를 저장한 브라우저는 이제 모든 폭에서 기기 설정을 따른다.

### 2. 휴대폰 내용 격자는 1열, 탭·표는 가로로 민다

- 관제 셸(`.cs`) 안의 `.grid-12`는 폭 767px 이하에서 `minmax(0,1fr)` 한 열이 되고, `span-*` 자식은 `grid-column:1/-1`이 된다. 셸 밖 앱의 `.grid-12`는 건드리지 않는다.
- 같은 폭에서 `.tabs`는 가로 스크롤, `.table-wrap`은 가로 스크롤이 된다.
- `.cs-tabbar`는 `position:sticky; bottom:0`으로 화면 아래에 남는다.
- 명령 화면은 데스크톱 4+4+4, 태블릿 4+8(상세는 다음 줄 12), 휴대폰 12+12+12로 그린다. 상세는 `widget-body` 안에 두고, 목록 항목과 카탈로그 단추는 `white-space:normal`로 줄바꿈한다.
- CS 처리함처럼 flex로 좌우를 나눈 화면은 휴대폰에서 세로로 쌓는다.

### 3. 사이드바 역할은 서버 세션 하나, 화면별 목업 역할은 디자인 미리보기에서만

- `ConsoleLayout`이 실제 화면(`?state=` 없음)에서 `GET /v1/ops/auth/sessions/me`를 한 번 읽어 `realSession`(역할·이름·지정)으로 둔다. 응답이 세션 모양이 아니면 기본 세션(commander)을 그대로 둔다.
- `usePreviewHost`는 실제 화면에서 `session` 패치를 버린다. 디자인 미리보기(`__PREVIEW__ && ?state=`)에서만 보드의 역할·지정을 셸에 적용한다.
- `?role=`·`?designation=`은 지금처럼 셸 역할을 덮는 퍼블리싱 손잡이로 남는다.
- 그래서 같은 로그인으로 어느 화면을 열어도 사이드바 메뉴가 하나이고, 미리보기 보드는 보드 그림의 역할을 그대로 보인다.

## 결과

- 배경색이 창 폭에 따라 바뀌지 않는다. 다크를 기본으로 쓰던 운영자는 그대로 다크를 보고, 라이트를 고른 운영자만 라이트를 본다.
- 휴대폰에서 카드가 한 열로 쌓여 글자가 눌리지 않고, 하단 탭·탭 줄·표를 잃지 않는다.
- 태블릿에서 3열이 2열+전체 폭 상세로 바뀌어 명령 목록과 상세가 읽힌다.
- 화면을 옮겨도 사이드바 메뉴가 하나다. 디자인 미리보기 보드는 보드 그림의 역할을 그대로 쓴다.
- 데스크톱 배치의 모양은 바뀌지 않는다.

## 확인

- `pnpm --filter @peaket/console-host typecheck`, `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`.
- 운영 빌드를 1920·1024·768·390px에서 열어 배경색이 모두 같은지, `/commands` 격자가 4+4+4 / 4+8+12 / 12+12+12인지, 카탈로그·목록·상세 글이 카드 안쪽 여백 안에 있는지, 휴대폰 하단 탭 막대가 화면 아래에 붙어 있는지 본다.
- `/sale-reviews`·`/settlements`·`/scanner-devices`·`/partners`·`/cs/inbox`가 390px에서 가로 스크롤 없이 1열로 쌓이는지 본다.
- `/commands`·`/customers`·`/settlements`의 사이드바 메뉴가 같은지, `/customers?state=기본` 같은 디자인 미리보기에서는 보드 역할의 메뉴가 나오는지 본다.
