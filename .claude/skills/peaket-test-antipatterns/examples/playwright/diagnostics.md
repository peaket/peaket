# Playwright: 0개 실행·진단·재시도(TA-P11·P12)

설정 파일은 `tools/web-checks/playwright.<묶음>.config.mjs`다. 시험 담당은 설정을 바꾸는 것보다 스펙을 고치는 것이 먼저다. 설정을 바꿔야 하면 계획 파일에 까닭을 적는다.

## TA-P11 제목 `grep`과 0개 실행

`playwright.reflow.config.mjs`는 시험 **제목**의 글자(`" 320: "` 등)로 프로젝트를 나눈다. 제목을 다듬는 순간 그 프로젝트는 0개를 실행하고 끝 코드 0으로 초록이 된다.

```js
// 나쁨: 제목 글자에 기대어 프로젝트를 나눈다
projects: [
  { name: 'w320', grep: / 320: / },
  { name: 'w768', grep: / 768: / },
],
// 스펙: test('리플로 320: 좌석 목록', ...) → 누군가 '320px:'로 고치면 w320은 0개 실행
```

```js
// 좋음 1: 파일·폴더로 나눈다(제목을 고쳐도 빠지지 않는다)
projects: [
  { name: 'w320', testMatch: /reflow\/w320\/.*\.spec\.mjs/, use: { viewport: { width: 320, height: 800 } } },
],
```

```js
// 좋음 2: 새 스펙이 데이터로 시험을 만든다면 0개 가드를 둔다(tools/web-checks/ds/stories.mjs의 모양)
const widths = readWidths();
if (widths.length === 0) throw new Error('리플로 폭 목록이 비었다');
```

CI의 JSON 보고서에서 프로젝트별 실행 수를 확인하는 것이 근본 처방이다(조사 보고서 우선순위 4). 그 검사가 생기기 전까지는 시험 담당이 결과 보고서에서 **프로젝트마다 실행 수가 0이 아닌지** 보고 계획 파일 '시험 결과' 절에 적는다.

## TA-P12 trace·재시도·영구 skip

2026-11-19 기준 설정 11개가 모두 `trace: 'off'`라 CI 실패 순간의 화면·DOM·네트워크가 남지 않는다.

```js
// 나쁨
use: { trace: 'off', screenshot: 'off' },  // 실패해도 볼 것이 없다
use: { trace: 'on' },                      // 모든 시험에 무거운 기록이 붙는다(공식 문서도 상시 켜기를 권하지 않는다)
retries: 3,                                // 세 번 중 한 번 통과하면 초록
```

```js
// 좋음: 실패했을 때만 남긴다. 성능 측정 잡(budgets)만 trace를 끈다
use: {
  trace: process.env.CI ? 'retain-on-failure' : 'off',
  screenshot: 'only-on-failure',
  video: process.env.CI ? 'retain-on-failure' : 'off',
},
retries: 0, // 대기실·reflow처럼 환경 흔들림이 피할 수 없는 잡만 CI에서 1
```

엔진별 영구 `skip`(2026-11-19 기준 30건)은 아무도 다시 켜지 않는다. 엔진이 지원하지 않는 기능이면 까닭과 기한을 단다.

```js
// skip-until: 2027-03-01 webkit의 Storage Access API 미지원 CSP-T08
test.skip(({ browserName }) => browserName === 'webkit', 'webkit Storage Access API 미지원');
```

"로컬은 되는데 CI는 안 된다"를 환경 탓으로 두지 않는다. 로컬 `reuseExistingServer`가 낡은 빌드를 띄우고 있을 수 있다. CI와 같은 컨테이너 이미지로 다시 돌려 본다.
