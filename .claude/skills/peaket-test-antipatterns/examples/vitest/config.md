# Vitest: 설정과 CI 연결(TA-V14·V15)

설정은 "초록불이 무엇을 뜻하는가"를 정한다. 설정이 바뀌면 그 패키지의 모든 시험의 뜻이 바뀐다. 시험 담당은 패키지 설정(`vitest.config.mjs`, `vitest.int.config.mjs` 등)을 바꾸지 않는 것이 기본이고, 바꿔야 하면 계획 파일에 까닭을 적는다.

## TA-V14 설정으로 초록불의 뜻 바꾸기

```js
// 나쁨: 하나하나가 실패를 숨긴다
export default defineConfig({
  test: {
    retry: 2,                                  // 불안정을 재시도로 덮는다
    passWithNoTests: true,                     // 0개 실행도 통과
    isolate: false,                            // 파일끼리 상태가 샌다
    dangerouslyIgnoreUnhandledErrors: true,    // 처리 안 된 거부를 숨긴다
    testTimeout: 30_000,                       // 느려진 원인을 덮는다
    setupFiles: ['./test/global-mocks.ts'],    // 모든 시험에 보이지 않는 가짜가 깔린다
    environment: 'jsdom',                      // 서버 코드가 브라우저 전역을 써도 통과한다
  },
});
```

```js
// 좋음: 이 저장소의 공통 약속(testReport() 사용, passWithNoTests:false)을 그대로 둔다
import { defineConfig } from 'vitest/config';
import { testReport } from '../../packages/config/vitest/report.mjs'; // 패키지 위치에 맞춘 상대 경로
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    passWithNoTests: false,
    ...testReport(),
  },
});
```

- `isolate: false`의 예외는 하나다(소유자 결정 2026-12-12, ADR-0454): 서비스 일곱의 설정이 `packages/config/vitest/isolation.mjs`의 `withIsolation`으로 위험한 파일만 격리하는 것. 설정에 `isolate: false`를 직접 쓰는 것과 purchase-svc·payment-svc·platform의 격리를 끄는 것은 계속 금지다. 전역 상태를 바꾸는 새 꼴을 시험에 쓰면 그 기준에 걸리는지 본다.
- 전역 `testTimeout`을 올리지 않는다. 시험 하나가 정말 오래 걸려야 하면(예: 큰 좌석맵 해석) 그 시험에만 `{ timeout }`을 주고 까닭을 단다.
- 가짜는 시험 파일 안에서 보이게 둔다(지금 관행: "모킹은 시험 파일에서 명시").
- `environment`는 화면 코드 패키지에서 그 시험 파일에만(`// @vitest-environment jsdom`) 바꾼다. `docs/frontend.md`의 jsdom 표기와 실제 설정(모두 `node`)이 다르므로, 화면 단위 시험을 처음 들일 때는 계획 담당에게 먼저 확인한다.
- `include`를 넓혀 `test-int/**`가 단위 실행에 섞이지 않게 한다.

## TA-V15 통합 시험을 CI에 잇지 않기

2026-11-19 조사에서 `test:integration` 스크립트가 있는 패키지는 14개인데 CI 통합 잡(`.github/workflows/ci-node.yml`)에는 12개만 있었다. 빠진 셋(`ops-svc`·`ticket-svc`·`v0-monolith`)의 30파일·372케이스는 CI에서 한 번도 돌지 않는다. **돌지 않는 시험은 "실패할 수 있는 검증"이 아니다**(정본 §8.6).

새 통합 시험을 쓰면 확인한다.

```bash
# 1) 그 패키지에 통합 스크립트가 있나
node -e "console.log(require('./services/<서비스>/package.json').scripts['test:integration'])"
# 2) CI 통합 잡이 그 패키지를 부르나
grep -n "<서비스>" .github/workflows/ci-node.yml
```

부르지 않으면 시험만 커밋하고 끝내지 않는다. CI 파일(`.github/`)은 시험 파일이 아니므로 시험 담당이 고치지 않고, 계획 파일 '시험 이의' 절이나 계획 담당에게 "이 시험은 CI에서 돌지 않는다"를 넘긴다. 장부에서 그 항목은 CI에 이어질 때까지 완료로 세지 않는다.
