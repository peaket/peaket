# 작업 계획: FIX-sentry-frame-url-2026-12-14 — 브라우저 오류 사건의 스택 줄에 화면 주소가 남지 않게 한다

- **묶음**: FIX-sentry-frame-url-2026-12-14(OPS-070, V-T39 ②). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕·차례**: `fix/sentry-lazy-2026-12-14-r3`의 `d2fae66d1`, 가지 `fix/sentry-frame-url-2026-12-14`. FIX-sentry-lazy의 구현이 합쳐진 뒤에 그 위로 올려 합친다. 실제 DSN을 넣기 전에 끝나야 한다.
- **정본**: `docs/observability.md` §11('브라우저 사건은 허용 칸만으로 다시 만든다', 이 커밋이 채움)·§7, `docs/frontend.md` §5.16, `docs/security/asvs/frontend.md` 14.2.3, `docs/verification.md` V-T39 ②, ADR-0457. 한 모듈이 잠그고 수집기가 다시 가린다는 결정은 그대로라 새 ADR은 쓰지 않는다.
- **말 풀이**: '프레임'은 오류가 지나온 함수 호출 한 줄(파일·줄·칸·함수 이름), '경로 틀'은 ID 자리를 이름으로 바꾼 주소(`/events/[id]`), '묶기'는 같은 원인의 오류를 하나로 모으는 일이다.

## 결함

- `packages/telemetry/src/sentry.ts`의 `browserBeforeSend`는 `exception`을 통째로 남기고 오류 글만 가린다. `stacktrace.frames[].filename`은 그대로 나간다.
- `@sentry/browser` 11.15.0의 `integrations/globalhandlers.js`는 프레임이 없는 오류에 `getFilenameFromUrl(url) ?? getLocationHref()`로 프레임 하나를 만든다. 스크립트 주소가 없으면 쿼리와 조각까지 든 화면 주소 전체다. 화면 HTML 안의 인라인 스크립트에서 난 오류도 스택 줄의 파일이 화면 주소다.
- `services/telemetry-ingest/src/sentry-forward.ts`는 `lockEvent`(서버 사건용)만 거쳐 프레임을 그대로 넘긴다.

## 남는 칸마다 무엇이 들어올 수 있나(SDK 11.15.0 원본)

| 칸 | 원본에서 채우는 곳 | 주소·ID가 남을 수 있나 | 새 규칙 |
| --- | --- | --- | --- |
| `exception.values[].stacktrace.frames[].filename` | `stack-parsers.js`(스택 줄에서 뽑음), `globalhandlers.js`(위) | **예**: 화면 주소 전체, `data:` 주소 | 아래 '주소 규칙' |
| `frames[].function` | 스택 줄의 앞부분. 여러 줄 오류 글의 둘째 줄이 프레임으로 읽히기도 한다 | 드물게 예 | 함수 이름 글자(`\w $ . < > [ ] # * / -`과 빈칸, 200자)만이면 남기고 아니면 `?` |
| `frames[].lineno`·`colno`·`in_app` | 같은 곳 | 아니오 | 0 이상 정수, 참·거짓만 |
| 프레임의 다른 칸(`abs_path`·`module`·`vars`·`context_line`·`pre_context`·`post_context`·`debug_id` 등) | 지금 SDK 설정에서는 비지만 공개 입력이나 다음 판이 채울 수 있다 | 예 | 버린다 |
| `exception.values[].value` | 오류 글. 주소가 든 글이 흔하다(덩어리·모듈을 받지 못함, `replaceState` 거절, React 오류 안내) | **예** | 아래 '글 규칙' |
| `exception.values[].type` | `error.name`(아무 글자나 가능) | 드물게 예 | 이름 글자 100자만, 아니면 `Error` |
| `exception.values[].mechanism` | `type`·`handled`·`synthetic`·`source`·`exception_id`·`parent_id`·`is_exception_group`. `data`는 자유 칸 | `data`·`description`·`help_link`는 예 | 앞의 일곱만 꼴을 보고 남긴다 |
| `message`(글·객체), `fingerprint` | `eventFromString`, 앱이 주는 값 | 예 | 글 규칙. 객체면 `message`·`formatted`·`params`만 |
| `transaction` | 스코프의 이름(보통 주소 경로) | **예**(경로 속 ID) | 버린다. 같은 뜻이 `tags.route`에 있다 |
| `tags` | 앱·스코프가 주는 값 모두 | 예 | `route`(경로 틀 꼴)·`browserTraceId`(16진 32자)만. 꼴이 틀리면 `route`는 `(unknown)`, 나머지는 버린다 |
| `contexts.trace` | `trace_id`·`span_id`·`parent_span_id`, `data`(주소가 들 수 있다) | `data`는 예 | 16진 ID 셋만 |
| `contexts.browser`·`os`·`device` | 이 SDK 설정에서는 채우지 않는다 | 공개 입력이면 예 | `name`·`version`·`family`·`model`·`brand`만, 글 규칙과 100자 |
| `sdk` | `name`·`version`·`settings`, `packages`·`integrations` | 아니오 | 앞의 셋만. `settings`는 `infer_ip: never` 고정 |
| `event_id`·`timestamp`·`platform`·`level` | SDK | 공개 입력이면 예 | 꼴이 맞을 때만(16진 32자, 수, `javascript`, 정한 단계 이름) |
| `release`·`environment` | 우리 설정 | 공개 입력이면 예 | 정본 §11 '설정값 칸'의 꼴과 목록만(2026-12-14 좁힘) |
| `user.id` | 우리 코드의 `accountRef` | 공개 입력이면 예 | `[A-Za-z0-9_-]` 22자만(`LogPseudonymizer`가 내는 꼴, 2026-12-14 좁힘) |
| `debug_meta`(`code_file`에 파일 주소)·`logentry`·`dist`·`modules` | `prepareEvent.js`, `eventbuilder.js` | 예 | 지금처럼 버린다 |
| 봉투 머리 `event_id`·`sent_at` | SDK. 수집기가 그대로 옮긴다 | 공개 입력이면 예 | 꼴이 맞을 때만. 아니면 `event_id`는 빼고 `sent_at`은 수집기 시각 |

`beforeSend` 뒤에 SDK가 다시 붙이는 것은 `sdk.packages`·`integrations`와 봉투 머리뿐이다(`envelope.js`). 수집기가 새로 만들며 버린다.

## 설계

- **한 함수, 두 자리**: 의존이 없는 새 파일 `packages/platform/src/browser-event.ts`(하위 경로 `./browser-event`, `pii-text`·`sentry-dsn`과 같은 방식)가 허용 칸으로 사건을 **새로 만든다**. 받은 객체에서 지우는 방식은 모르는 칸이 새 판에서 생기면 새므로 쓰지 않는다. 브라우저는 경로 틀과 자기 출처를 넘기고, 수집기는 둘 다 모른 채 부른다.

```ts
export interface BrowserEventRules { origin?: string; routes?: readonly string[] }
export function rebuildBrowserEvent(event: unknown, rules?: BrowserEventRules): Record<string, unknown>;
export function cleanEventUrl(url: string, rules?: BrowserEventRules): string;
export function cleanEventText(text: string, rules?: BrowserEventRules): string;
export function routeTemplate(url: string, routes: readonly string[]): string; // telemetry에서 옮기고 거기서 다시 내보낸다
```

- **주소 규칙**(`cleanEventUrl`, 위에서부터)

| 들어온 것 | 나가는 것 |
| --- | --- |
| `<anonymous>`·`[native code]`·`native`·`?` | 그대로 |
| 정적 파일: 경로가 `/_next/static/`·`/assets/`·`/remotes/` 아래 `[\w.~@/-]`의 `.js`·`.mjs`·`.wasm`(뒤의 `:wasm-function[n]` 포함), 또는 `/seed-color-mode.js`·`/sw.js`·`/push/sw.js` | `<출처><경로>`(쿼리 `?dpl=…`와 조각을 뗀다). 출처를 아는 브라우저는 자기 출처일 때만 |
| 자기 출처의 다른 주소(브라우저) | `app://` + 경로 틀, 모르면 `app:///(unknown)` |
| 이미 바꾼 `app:///…` | 조각마다 `[이름]`이나 숫자 없는 소문자·`-`면 그대로, 아니면 `app:///(unknown)` |
| 그 밖의 `http(s)`(바깥 주소, 수집기가 본 화면 주소) | `<출처>/(path)`. 로그인 정보는 출처에 넣지 않는다 |
| 스킴 없는 `//호스트/…` | `https:`를 붙여 위 줄들을 그대로 건다. 호스트에 점이 없고 `localhost`도 아니면 `app:///(other)` |
| `blob:`·`data:`·확장 프로그램·그 밖·해석 실패 | `app:///(other)` |

- **글 규칙**(`cleanEventText`): 4,096자 [가정]로 자른 뒤 ① 글 속 `스킴://…`과 스킴 없는 `//…`을 위 주소 규칙으로(끝의 괄호·마침표는 글로 돌린다. 스킴은 31자까지만 찾는다) ② 글 첫머리나 빈칸·따옴표·괄호·`=`·`,`·`:` 뒤에 `/`로 시작하는 상대 주소는 쿼리·조각을 떼고, 정적 파일 규칙에 맞지 않으면 경로를 조각마다 본다. 빈 조각, 이미 바꾼 `[이름]`, `v1` 같은 판, 밑줄로 시작하는 짧은 낱말(`_t`), 영문자를 `-`·`_`로 이은 낱말(이은 낱말마다 20자 미만)만 남기고 나머지(숫자, 한글·퍼센트 부호, 긴 글)는 `[id]`로 바꾼다. 끝의 마침표·쌍점·물음표는 글로 돌린다 ③ UUID와 ULID는 `[ID]`, `eyJ…`로 시작하는 세 토막 토큰은 `[REDACTED]` ④ `maskPiiText` ⑤ 잘렸을 때만 끝 토막을 버린다(정본 §7 '오류 수집 가림 꼴'). 새로 쓰는 정규식도 모두 길이에 비례해야 한다. `pii-patterns.json`의 이메일 꼴은 아래 '이메일 꼴'대로 고친다.
- **같은 값**: 두 번 걸어도 결과가 같아야 한다. 브라우저가 만든 것을 수집기가 다시 만들어도 프레임·경로 틀이 바뀌지 않는다.
- **자리**: 브라우저는 `browserBeforeSend`가 버릴 사건을 가른 뒤 부른다. `safari-web-extension:`도 버리는 출처에 더한다(SDK가 내는 꼴인데 지금 목록에 없다). 수집기는 지울 칸의 값 모으기 → `rebuildBrowserEvent`(여기서 모든 글이 먼저 잘린다) → `lockEvent` → 모은 값 지우기 차례다(2026-12-14 고침). `lockEvent`의 칸 거름은 그대로 두고, 글 가림만 `maskPiiText` 대신 먼저 자르는 `maskLongPiiText`로 바꾼다. 서버 오류 글도 같은 멈춤을 겪을 수 있어서다(서버 프레임은 우리 파일 경로라 손대지 않는다).
- **상한**: 예외 6개·프레임 50개(SDK의 상한과 같다). 넘으면 둘 다 뒤쪽을 남긴다. SDK는 처음 난 원인을 앞에, 잡힌 오류와 오류가 난 줄을 맨 뒤에 둔다. 공개 입력이 큰 사건을 만들지 못하게 한다.

### 이메일 꼴(2026-12-14, 시험 리뷰 RV-02)

지금 꼴 `[A-Za-z0-9._%+-]+@…`은 글자마다 새로 시작해 `@`를 찾으러 끝까지 갔다 온다. 이 PC에서 `@` 없는 4,096자에 약 0.2초, 60,000자면 수십 초다. 새 꼴은 다음이고 바꿀 글은 `$1[REDACTED]`다.

```
(^|[^A-Za-z0-9._%+-])(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:[.][A-Za-z0-9-]+)*[.][A-Za-z]{2,})+
```

- **길이 한도(64자·253자)를 쓰지 않은 까닭**: 감독 안대로 `{1,64}`를 두면 빨라지지만(65,536자 0.1~0.5초), 앞부분이 100자인 주소에서 앞 36자가 남는다. 바로 앞 글자를 잡아 시작 자리를 고정하면 한도 없이도 선형이고 **남는 글자가 없다**. 카드·국내 전화 꼴이 이미 쓰는 방식이라 RE2도 받는다.
- **끝의 `+`**: `_`·`%2C`처럼 이메일 글자로 붙은 주소들은 앞 글자가 시작 자리가 되지 못해, 묶음을 되풀이해 한 번에 잡는다. 이때 표시가 주소 수만큼이 아니라 하나가 된다. 쉼표·따옴표로 붙은 것은 지금처럼 하나씩이다.
- **확인한 것**(자바스크립트만, Go RE2는 수집기 통합 시험 몫): 무작위 글 40만 개에서 이어진 표시를 하나로 보면 옛 꼴과 결과가 같았다. 최악 입력 11가지 65,536자에서 모두 0.1초 아래다.
- **다른 네 꼴**: 카드·국제 전화·국내 전화는 길이가 정해져 있고, 계좌 경로는 `/`를 넘지 않는다. 65,536자 최악 입력에서 모두 0.02초 아래라 고치지 않는다.

```ts
// packages/platform/src/pii-text.ts (더하는 것)
export const PII_TEXT_LIMIT = 4_096;
/** 자르기 → maskPiiText → 잘렸으면 끝 토막 버리기. 글이 아니면 그대로. rebuildBrowserEvent의 글 규칙도 같은 자르기·버리기를 쓴다 */
export function maskLongPiiText<T>(value: T): T;
```

`maskPiiText`는 자르지 않는다. 경보 티켓 같은 다른 쓰는 곳은 글 전체가 필요하고, 새 꼴이면 길어도 멈추지 않는다. 수집기의 '모은 값 지우기'는 지울 값 수 × 글 길이다. 값 4,500개에 글 4KB 하나가 약 0.07초, 글 칸을 합쳐 32KB면 약 1초다. 그래서 값이 200개 [가정]를 넘는 사건은 넘기지 않고 `invalid`로 센다. 우리 SDK 설정은 지우는 칸을 아예 보내지 않으므로(값 0개) 진짜 사건은 걸리지 않는다.

**모은 값 지우기에서 함께 고칠 것**(이 계획에서 찾음): 지금은 지운 자리에 넣은 `[REDACTED]`를 다음 값이 다시 찾는다. 공개 입력이 지우는 칸에 `DACT` 같은 표시의 조각을 넣으면 글이 부푼다(조각 28개로 4KB가 199KB). 지울 때는 글에 없는 글자 하나(`\u0000`, 원문의 것은 먼저 뺀다)로 바꾸고, 다 끝난 뒤 한 번에 `[REDACTED]`로 바꾼다.

### 영향

- **소스맵**: 정적 파일의 출처·경로·줄·칸이 그대로라 소스맵 찾기에 쓸 것은 남는다. `?dpl=`을 떼도 배포 ID는 `release`에 있다. 지금은 맵을 올리지 않는다(frontend §5.18). 올릴 때 `debug_id`는 쓸 수 없고(버린다) 릴리스와 파일 주소로 잇는다.
- **묶기**: ID마다 달랐던 화면 주소 프레임이 경로 틀 하나로 모여 같은 오류가 덜 갈라진다. `transaction`이 없어지지만 SDK는 원래 채우지 않는다. 실제 묶기 결과는 Sentry 계정이 없어 확인하지 못한다.
- **크기**: 첫 JS는 늘지 않는다. 새 파일은 `sentry.ts`와 함께 늦은 덩어리에만 실리고, 시작 조각에 들면 `F0112L ④`가 막는다. 늦은 덩어리는 gzip 약 2kB [가정] 는다. 구현 담당이 잰 값을 적는다.

## 손댈 파일(구현)

`packages/platform/src/browser-event.ts`(새), `packages/platform/src/index.ts`, `packages/platform/package.json`(하위 경로), `packages/platform/src/pii-patterns.json`(이메일), `packages/platform/src/pii-text.ts`, `packages/platform/src/error-reporting.ts`(`lockEvent`의 글 가림), `packages/telemetry/src/sentry.ts`, `services/telemetry-ingest/src/sentry-forward.ts`, 그리고 생성물 `deploy/platform/observability/collector/generated/pii-masking.yaml`(`node tools/ci/collector-config.mjs --write`로만).

## 시험(이름은 `F0112U`로 시작한다)

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `F0112U ①` 주소 | `packages/platform/test/browser-event.test.ts`(새) | 주소 표의 줄마다 정확한 출력. `https://www.peaket.example/events/evt-lumen-1025?token=T#frag` → 브라우저 `app:///events/[id]`, 수집기 `https://www.peaket.example/(path)`. `…/_next/static/chunks/a.js?dpl=d1` → 쿼리만 빠짐. 정적 파일처럼 보이는 바깥 주소, `https://u:p@host/x`, `/assets/../events/1`, `%2e%2e`, 대문자 스킴도 본다 |
| `F0112U ②` 글 | 같은 파일 | 덩어리 받기 실패 글은 파일 이름이 남는다. `replaceState` 거절 글의 토큰, 상대 주소 `/v1/orders/0194…?q=아이유`, UUID, 토큰 꼴, 쿼리 속 이메일이 없다. 주소가 없는 글과 `Minified React error #418`의 번호는 그대로다 |
| `F0112U ③` 칸 | 같은 파일 | 위 표의 칸마다 표지 글자를 넣은 사건 하나를 만들고, 결과의 키 모양 전체를 `toEqual`로 견준다(모르는 칸을 새로 넣어도 같은 결과). 줄·칸·함수·정적 파일은 남는다. 예외 7개·프레임 51개는 6·50. 객체가 아닌 값과 깊이가 이상한 값에 던지지 않는다. 두 번 건 결과가 한 번과 같다 |
| `F0112U ④` 브라우저 | `packages/telemetry/test/sentry.test.ts` | 진짜 SDK와 가짜 `location`(토큰이 든 주소)으로 스크립트 주소 없는 `window.onerror`를 부르면, `/_t/err` 봉투에 프레임 `app:///events/[id]`가 있고 토큰·조각·회차 ID가 없다. `safari-web-extension:` 프레임 사건은 보내지 않는다 |
| `F0112U ⑤` 수집기 | `services/telemetry-ingest/test/sentry-forward.test.ts` | 옛 판 브라우저가 보낸 사건(프레임·`transaction`·`tags.path`·`contexts.trace.data`·`mechanism.data`·봉투 머리에 화면 주소)을 넘긴 글 어디에도 토큰·ID가 없고, 정적 파일·줄·칸은 있다. 새 판 브라우저의 사건은 프레임과 `route`가 그대로다. `tags.route`가 `/events/evt-1025`면 `(unknown)` |
| `F0112U ⑥` 실제 브라우저 | `tools/web-checks/budgets/error-sdk.spec.mjs` | 스캐너를 `/scan/evt-1025?token=…#…`로 열고 스크립트 주소 없는 오류를 내면 봉투에 토큰·`evt-1025`가 없고 `app:///scan/[eventId]`가 있다. 짝 확인: 자기 파일에서 난 오류는 `/assets/….js`와 줄 번호가 있다 |

고칠 기존 시험: `F0112S ①`(가림 시험의 `out.transaction`)과 `F0112S ③`(`event.transaction`)은 `undefined`로 바꾼다. 나머지 단언은 그대로 통과해야 한다. `packages/telemetry/vitest.config.mjs`와 `tsconfig.json`에 `@peaket/platform/browser-event` 원본 별칭을 더하는 일은 시험 담당이 한다(시험 설정이다).

기준 트리에서 실패해야 할 것: ①~③은 파일이 없어, ④~⑥은 화면 주소가 그대로 나가서 실패한다.

### 틀린 구현(시험이 잡아야 하는 것)

1. `filename`에서 쿼리만 떼고 경로의 ID를 남긴다(①·④). 2. 정적 파일까지 틀로 바꿔 파일 이름을 잃는다(①·③·⑥). 3. 프레임을 펼쳐 넣어 모르는 칸이 따라온다(③). 4. 브라우저만 고치고 수집기를 두거나 그 반대(④·⑤). 5. 수집기가 브라우저의 경로 틀을 `(unknown)`으로 다시 바꾼다(⑤ 새 판). 6. 글 속 주소를 두고 프레임만 고친다(②). 7. `maskPiiText`를 먼저 걸어 주소가 깨지고 쿼리가 남는다(②). 8. 경로에 `/assets/`가 들기만 하면 정적 파일로 본다(① `/events/1/assets/x.js`). 9. `sentry-lazy.ts`가 새 파일을 가져온다(`F0112L ④`). 10. 다 바꾼 뒤에 자른다(②의 60,000자). 11. 수집기가 `lockEvent`를 먼저 부르거나 `lockEvent`가 자르지 않는다(⑤·`F0112U ⑦`). 12. 이메일 앞부분에 길이 한도를 둬 앞 글자를 남긴다(⑦). 13. 상대 주소에서 `//`를 통째로 건너뛴다(②). 14. 지운 표시를 다시 찾아 글이 부푼다(⑤). 15. 지울 값의 수에 상한이 없다(⑤).

## 구현 뒤 확인

`pnpm --filter @peaket/platform test`, `@peaket/telemetry`·`@peaket/telemetry-ingest`의 `test`, 세 패키지와 앱 넷의 타입 검사, `playwright.budgets.config.mjs --project=error-sdk --project=js`, `pnpm lint`, 문서 점검. 늦은 덩어리의 앞뒤 크기를 적는다.

## 되돌리기

- 급하면 공개 DSN이나 수집기의 `PEAKET_SENTRY_DSN`을 비워 전달을 끈다. 코드 되돌리기는 구현 커밋 하나다. 저장 자료와 계약은 바뀌지 않는다.
- 프레임이 너무 지워져 오류를 못 찾으면 정적 파일 목록을 넓힌다. 화면 주소 규칙은 풀지 않는다.

## 남은 위험

- 주소 꼴이 아닌 자유 글은 꼴로 알아볼 수 있는 것만 가린다(정본 §11 '남는 한계').
- 소비자 웹의 경로 틀 목록이 실제 경로와 다르다(`/my/tickets`·`/booking/[eventId]/checkout`이 없고 없는 `/my/wallet`·`/booking/[eventId]/payment`가 있다). 새지는 않지만 `(unknown)`이 많아진다. `docs/lanes/lane6-cleanup.md`에 적었다.
- `route` 태그는 SDK를 켠 때의 주소로 정해진다(FIX-sentry-lazy의 '남은 위험' 그대로).

## 실패 확인

**시험**(`F0112U`): ①~③ 14개 `packages/platform/test/browser-event.test.ts`(새), ④ 2개 `sentry.test.ts`와 1개 `packages/telemetry/test/sentry-frame-url.test.ts`(새), ⑤ 3개 `sentry-forward.test.ts`, ⑥ 1개 `error-sdk.spec.mjs`. 기존 단언 둘(`transaction`)은 `undefined`로 바꿨고, telemetry의 Vitest·tsconfig에 `@peaket/platform/browser-event` 원본 별칭을 더했다. 표지 값(토큰·조각·검색어·이메일·전화·경로 속 ID·UUID·서명 토큰)은 사건이나 봉투 **전체를 글로 바꿔** 없는지 본다. ③은 허용 칸까지 모든 글 칸을 그 값으로 채워 보고, 모든 깊이의 객체에 모르는 칸을 넣어 결과가 같은지도 본다.

**기준 트리**(`c2cc7515e`, 시험만 더함)

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `packages/platform` `browser-event.test.ts` | 읽지 못함 | 새 파일이 없다. 실행되지 않으므로 실패로 세지 않고 아래 틀린 구현에서 시험마다 실패를 봤다 |
| `pnpm --filter @peaket/telemetry test` | `F0112U ④` 3개와 고친 `F0112S ①` 1개 실패 | 화면 주소가 오류 글과 프레임에 그대로 있고, 사파리 웹 확장 사건을 보낸다. 함께 실패한 `F0112L ①~③`은 늦게 싣기 구현이 이 트리에 없어서다 |
| `pnpm --filter @peaket/telemetry-ingest test` | 36개 가운데 2 실패 | `F0112U ⑤` 옛 판 사건에 토큰·ID가 남고, 고친 `F0112S ③`의 `transaction`이 남는다. ⑤의 새 판·지운 칸 시험 둘은 지금도 지켜지는 동작이라 통과하고, 아래 틀린 구현에서 실패를 봤다 |
| ⑥ | 이 트리에서는 돌지 못함 | DSN 빌드 도구가 늦게 싣기 구현의 것이다. 그 임시 구현만 얹은 빌드에서 봉투에 `evt-1025`가 남아 실패했다 |

**올바른 임시 구현**(늦게 싣기 임시 구현 위, 지웠다): platform 14/14, telemetry 41/41, telemetry-ingest 36/36, 스캐너 DSN 빌드의 `error-sdk` 6/6(`F0112L ⑦` 다섯 포함), `F0112L ④` 3/3, 세 패키지 타입 오류 0. platform 전체 시험과 앱 넷의 타입 검사, 늦은 덩어리 크기는 돌리지 않았다('구현 뒤 확인' 몫).

**틀린 구현**: 계획의 아홉 가지를 모두 잡았고, 더한 것까지 42개(①~③ 29개, ④⑤·`F0112L ④` 12개, ⑥ 1개)다. 7('가림을 먼저')은 처음 시험이 놓쳤다. 가린 표시 `[REDACTED]`에 빈칸이 없어 주소 전체가 한 덩이로 바뀌기 때문이다. 로그인 정보가 든 주소(`https://u:p@host…`)는 이메일 꼴로 먼저 지워져 주소로 읽히지 않으므로 그 줄을 더해 잡는다.

**타입 검사**: 기준 트리의 오류는 새 모듈과 늦게 싣기 구현이 없어서 난 것뿐이다(platform 1, telemetry 12, telemetry-ingest 0). **린트**: `services/telemetry-ingest` 통과(`packages/*/test`는 린트 범위 밖이다).

### 좁힌 규칙의 시험(2026-12-14, 계획 커밋 `0420ecdf7`)

- **더한 것**: 아래 '시험 담당이 더하거나 고칠 것' 표를 모두 넣었다. 쿼리 없는 상대 주소 8줄과 그대로 남아야 하는 글 7줄, ULID, 세 설정값 칸의 꼴과 목록, 예외 뒤쪽 6개, 22자 가명 자료다. '모든 글 칸이 …'은 이제 빼는 칸 없이 채우고, 환경 목록은 플랫폼의 `PEAKET_ENVS`가 정본 §11과 같은지도 본다. 표에 없던 줄은 하나다: `=`와 `:` 뒤의 상대 주소(`(url=/events/…, next:/my/tickets/…)`).
- **기준 트리**: 앞과 같다(telemetry의 `F0112U ④` 3개·`F0112S ①`, telemetry-ingest 2개 실패, platform은 새 파일이 없어 읽지 못함). 가명 자료만 바꾼 `ingest-app.test.ts`는 앞뒤 모두 통과한다.
- **올바른 임시 구현**(지웠다): platform 14/14, telemetry 41/41, telemetry-ingest 36/36, 실제 브라우저 `error-sdk` 6/6, platform·telemetry 타입 오류 0.
- **틀린 구현**: 더한 셋(쿼리 붙은 상대 주소만 봄, 숫자 든 조각만 바꿈, 정적 파일 이름의 숫자까지 바꿈)을 잡았다. 옛 `release`·`environment`·`user.id` 꼴, `production` 빠짐, ULID 안 가림, 낱말 길이 안 봄, 예외 앞쪽 6개도 잡았다. ①~③은 모두 38개를 다시 돌려 전부 잡았고, ④⑤·`F0112L ④` 12개는 시험이 그대로라 다시 돌리지 않았다.

### 시험 리뷰 지적의 시험(2026-12-14, 늦게 싣기 구현 `0fac84c79` 위, 계획 `fda2b3c35`)

- **더한 것**: '시험 담당이 더하거나 고칠 것' 표 전부. 표에 없는 줄은 둘이다. ⓐ `F0112U ②` 4,096자 뒤의 글은 앞의 긴 주소가 짧게 바뀌어도 나가지 않는다. ⓑ `F0112U ⑤` 로그인 정보가 든 주소가 수집기에서 출처만 남는다. 이메일 꼴이 선형이 되면 '다 바꾼 뒤 자름'과 '수집기 차례 되돌림'이 빨라져 시간 시험을 지나므로, 차례를 값으로 가르려고 넣었다.
- **기준 트리**(시험만 더함): platform은 `browser-event.test.ts`를 읽지 못하고(새 파일 없음) 13개 실패(`F0112U ⑦`: 60,000자에 16~40초, `lockEvent`가 자르지 않음, 두 배 비교). telemetry-ingest는 7개 실패(긴 글 셋 44~71초, 지울 값 201개, 부푼 글 88,000자, 앞의 `F0112S ③`·옛 판 사건). 앞부분 100·300자와 붙은 이메일은 옛 꼴도 지키므로 통과하고, 아래 틀린 구현에서 실패를 봤다.
- **올바른 임시 구현**(지웠다): platform 세 파일 74/74, telemetry 41/41, telemetry-ingest 42/42, 세 패키지 타입 오류 0, `tools/ci/collector-config.test.mjs` 40/40. 실제 늦게 싣기 구현 위에서 `error-sdk` 6/6(`F0112U ⑥` 포함)과 `F0112L ④` 3/3.
- **수집기 통합**(Docker, 실제 RE2): `collector-masking.int.test.ts` 9/9. 생성물만 옛 꼴로 되돌리면 ③-8(T5)·③-9·③-10이 실패한다.
- **틀린 구현**: 더한 일곱을 모두 잡았다. RV-03의 다섯(`params`·`handled`·`exception_id`·`sdk.name`·문맥 이름을 그대로 옮김)과 지운 표시를 다시 찾음, 지울 값 상한 없음, 옛 이메일 꼴, 끝 토막을 안 버림 등도 잡았다. 앞의 ①~③ 38개는 고친 줄과 닿는 다섯만, ④⑤ 12개는 다시 돌리지 않았다.
- **두 배 비교의 힘**: 옛 꼴에서 760ms와 2,378ms(한도 2,332ms)로 겨우 걸렸다. 제곱 꼴을 확실히 잡는 것은 60,000자의 5초 상한이다. 올바른 구현을 떨어뜨린 적은 없다. 이 시험은 RV-05로 지웠다(2026-12-14).

### 합칠 때 확인할 것

- `F0112U ⑥`과 틀린 구현 9(`F0112L ④`)는 FIX-sentry-lazy 구현 위에서만 돈다. 그 위로 올린 뒤 `--project=error-sdk`와 `error-starter-size.test.mjs`를 다시 돌린다.
- 화면 앱은 `@peaket/platform`의 빌드 산출물을 읽는다. 새 하위 경로가 든 platform을 먼저 빌드해야 앱 묶음이 된다.

### 계획의 빈칸과 시험이 정한 것

1. `app:///(other)`: 주소 표의 '이미 바꾼 `app:///…`' 줄을 글자대로 읽으면 `(unknown)`이 되어 '두 번 걸어도 같다'와 어긋난다. 같은 값 쪽을 따라 그대로 두는 것으로 정했다. 글 속 `<출처>/(path)`도 두 번째에 끝 괄호를 잃지 않아야 한다.
2. 함수 이름·오류 이름·`mechanism.type`·`sdk.name`은 꼴이 맞아도 글 규칙에 걸리는 값(예: 함수 자리의 `010-5555-0199`)이면 남기지 않는다. 여러 줄 오류 글의 둘째 줄이 프레임의 함수로 읽힐 수 있다고 표에 있어, 꼴만 보면 전화번호가 나간다.
3. 프레임이 50개를 넘으면 오류가 난 줄(마지막)이 남는 쪽을 남긴다. 예외 6개는 수만 본다.
4. **계획 확인 필요(낮음)**: `release`·`environment`는 꼴(`[\w.@+-]`)에 이메일이, `user.id`는 전화번호가 맞는다. 우리 설정과 가명이 채우는 칸이라 시험은 계획대로 꼴만 본다. 공개 입력까지 막으려면 같은 글 규칙을 걸면 된다.
5. **계획 확인 필요(낮음)**: 쿼리나 조각이 없는 상대 주소(글 속 `/events/evt-1025`)의 ID는 글 규칙에 없어 남는다(UUID는 `[ID]`가 된다). 정본 §11의 '글 속 주소도 같은 규칙'과 견주어 넣을지 정한다. 시험은 고정하지 않았다.
6. 진짜 SDK는 처음 쓴 `fetch`를 기억해 `sentry.test.ts`의 `F0112L ③`과 한 파일에 둘 수 없다. ④의 진짜 SDK 시험만 새 파일로 나눴다.

## 계획 확인 필요에 대한 답(2026-12-14, 계획 담당)

위 '계획의 빈칸과 시험이 정한 것'의 번호 그대로다. 4·5는 감독 결정에 따른다.

| 번호 | 답 |
| --- | --- |
| 1 `app:///(other)`를 그대로 둠 | 받아들인다. 두 번 걸어도 같아야 한다는 규칙이 이긴다 |
| 2 이름 칸의 값이 글 규칙에 걸리면 버림 | 받아들인다. 꼴만 보면 전화번호가 나간다 |
| 3 프레임은 마지막 50개 | 받아들인다. 예외도 뒤쪽 6개로 정했다(위 '상한') |
| 6 진짜 SDK 시험을 새 파일로 나눔 | 받아들인다. `F0112U ④`의 자리는 `sentry.test.ts`와 `sentry-frame-url.test.ts` 둘이다 |
| 4 `release`·`environment`·`user.id` | 넣는다. 세 칸 모두 정한 꼴이 이미 있어 정규식과 목록이면 된다. `LogPseudonymizer`는 늘 22자를 낸다(`packages/platform/src/pseudonym.ts`). 시험 자료의 `acct_ref_22`는 실제 꼴이 아니므로 바꾼다 |
| 5 쿼리 없는 상대 주소의 ID | 넣는다. 조각에서 ID를 찾아 지우는 대신 고정 낱말만 남긴다. 처음 보는 ID 꼴도 막기 위해서다 |

받아들이는 손해: 글 속 정규식(`/ab+c/`)이 `/[id]/`로 바뀐다. 영문 낱말로만 된 ID(`/events/lumen-special`)는 남는다(정본 §11 '남는 한계').

**시험 담당이 더하거나 고칠 것**(아래 값은 규칙 시제품으로 돌려 확인했다)

| 자리 | 단언 |
| --- | --- |
| `F0112U ②` 글 표(브라우저·수집기 같은 값) | `이동 실패 /events/evt-lumen-1025` → `이동 실패 /events/[id]` · `/my/tickets/01JF8Z7Q9X3K5M2N4P6R8T0V1W/reissue` → `/my/tickets/[id]/reissue` · `/orders/1` → `/orders/[id]` · `/search/아이유`와 그 퍼센트 부호 꼴 → `/search/[id]` · `/x/AbCdEfGhIjKlMnOpQrStUvWx` → `/x/[id]` · `'/events/evt-lumen-1025'.`(따옴표와 마침표) → `'/events/[id]'.` · `주문 01JF8Z7Q9X3K5M2N4P6R8T0V1W 없음` → `주문 [ID] 없음` |
| 같은 표, 남아야 하는 것 | `/assets/page-Ab1.js`, `/remotes/queue/0a1b2c3d4e5f/remoteEntry.js`, `/v1/seller-profile-change-decisions`, `/_t/err`, `1/2 실패`, `초당 3/4건`, `</div>`는 그대로 |
| `F0112U ③` '모든 글 칸이 …' | 건너뛰던 `release`·`environment`·`user.id`를 빼지 않고 함께 채운다. 값 목록에 쿼리 없는 `/events/evt-lumen-1025`를 더한다 |
| `F0112U ③` '꼴이 틀린 값은 …' | `release`: 40자 16진과 `dpl-9`는 남고, 39자·41자·`dpl-`·이메일·전화번호는 버린다. `environment`: 플랫폼의 `PEAKET_ENVS` 전부와 `production`은 남고 `qa`·`Prod`·이메일은 버린다. `user.id`: 22자는 남고 21자·23자·전화번호·UUID는 버린다 |
| `F0112U ③` 상한 | 예외 7개면 뒤쪽 6개가 남는다(맨 앞 하나가 빠진다) |
| 시험 자료 | `acct_ref_22`를 22자 가명(예 `AcctRef22_AcctRef22-Ab`)으로: `browser-event.test.ts`, `sentry.test.ts`, `sentry-forward.test.ts`, `ingest-app.test.ts` |

더할 틀린 구현: 쿼리가 붙은 상대 주소만 본다, 숫자가 든 조각만 바꾼다(`/search/아이유`가 남는다), 정적 파일 이름의 숫자까지 바꾼다.

## 시험 리뷰 지적에 대한 답(2026-12-14, 계획 담당)

| 지적 | 답 |
| --- | --- |
| RV-01 | 받는다. `//호스트/…`는 `https:` 주소로 본다(감독 결정, 정본 §11) |
| RV-02 | 받는다. 원천 꼴을 선형으로 고치고, 그래도 모든 정규식보다 먼저 자른다. 수집기는 다시 만들기를 `lockEvent` 앞에 두고, `lockEvent`도 스스로 자른다 |
| RV-03 | 시험에 넣는다. 규칙은 이미 있다(꼴이 다른 값은 버린다) |
| RV-04 | 받는다. 잘렸을 때만 끝 토막과 그 앞의 이어진 숫자를 버린다(정본 §7). 먼저 가린 뒤에 버려야 한다. 빈칸 없는 긴 글에서는 버린 자리에 온전한 주소가 걸릴 수 있기 때문이다 |

**시험 담당이 더하거나 고칠 것**

| 자리 | 단언 |
| --- | --- |
| `F0112U ②` 글 표 | `이동 실패 //www.peaket.example/events/evt-lumen-1025?token=T` → 브라우저 `이동 실패 app:///events/[id]`, 수집기 `이동 실패 https://www.peaket.example/(path)` · `실패://www.peaket.example/events/evt-lumen-1025` → `실패:` 뒤가 위와 같음 · `//www.peaket.example/assets/a.js?token=T` → `https://www.peaket.example/assets/a.js` · `//evt-lumen-1025/x` → `app:///(other)` · `{"url":"/events/evt-lumen-1025"}` → `{"url":"/events/[id]"}` · `(/events/evt-lumen-1025)` → `(/events/[id])` · `/assets/a.js?token=T` → `/assets/a.js` |
| `F0112U ①` 주소 표 | `//www.peaket.example/events/evt-lumen-1025?token=T`와 `//u:p@host.example/x`를 더한다(위와 같은 규칙) |
| `F0112U ②` 자르기 | 4,096자는 그대로 4,096자, 빈칸 없는 4,097자는 3,840자(지금의 4,096 기대를 고친다). 빈칸 뒤의 이메일·`010-5555-0199`·`4111 1111 1111 1111`이 4,096자 자리에 걸리게 자리를 하나씩 옮겨 가며, 어느 자리에서도 값의 앞 4글자가 끝에 남지 않는다. 빈칸 없이 이메일이 3,840자 자리에 걸려도 남지 않는다 |
| `F0112U ②` 시간 | `cleanEventText`에 60,000자를 넣어 5초 안에 끝난다. 입력은 `a` 되풀이, `x@`+`a`, `x@`+`1.`, `/` 되풀이, `//` 되풀이, `/a` 되풀이, `https://` 되풀이, `eyJ` 되풀이, 16진 되풀이 |
| `F0112U ③` | RV-03 그대로: 잎 칸(수·참거짓 포함)을 모두 `PAGE`·`[PAGE]`·`{ a: PAGE }`로 바꾼 셋과, 객체 꼴 `message`에서 던지지 않고 `expectNoSecrets`를 지난다 |
| `F0112U ⑤` | 봉투 상한에 가까운 사건 둘이 5초 안에 `forwarded`다: `message`에 `a` 60,000자 / 예외 글에 같은 글. 지우는 칸(`extra`)의 서로 다른 값이 200개면 `forwarded`, 201개면 `invalid`이고 네트워크 호출 0이다. `extra`에 `[REDACTED]`의 4글자 이상 조각 28개와 `abcd`, `message`에 `abcd` 되풀이 4,000자를 넣으면 나간 `message`가 12,000자 이하이고 `abcd`가 없다. 요청이 멈추지 않는지 `ingest-app.test.ts`에서 같은 본문을 넣어 204도 본다 |
| `F0112U ⑦`(새) `packages/platform/test/pii-text.test.ts` | ⓐ 앞부분 100자·300자 이메일에서 남는 글자가 없다 ⓑ `a@b.kr_c@d.kr_e@f.kr`, `a@b.kr%2Cc@d.kr%2Ce@f.kr`에 원문이 없다 ⓒ 꼴 다섯 각각의 최악 입력 60,000자가 5초 안에 끝난다(이메일: `a` 되풀이, `x@`+`a`, `x@`+`1.`, `a@b.`, `a@b.kr_` / 나머지: `1234-`, `1`, `+1`, `010-`, `/bank-accounts/` 되풀이와 그 뒤의 긴 글) (ⓓ 두 배 비교는 RV-05로 뺐다) |
| `packages/platform/test/error-reporting.test.ts` | `F0112U ⑦` `lockEvent`에 60,000자 글(오류 글·`message`·지문)을 넣어 5초 안에 끝나고 4,096자 이하다. 짧은 글은 지금 결과와 같다 |
| 수집기 통합 `packages/platform/test-int/collector-masking.int.test.ts`(Docker) | `V-T49 ③-9`·`③-10`의 입력에 긴 앞부분 이메일과 붙은 이메일 셋을 더해, 실제 수집기(RE2)와 `maskPiiText`의 결과가 같은지 본다 |
| 생성물 | `node tools/ci/collector-config.mjs`와 `tools/ci/collector-config.test.mjs`가 그대로 통과한다(고칠 시험 없음) |

**시간을 보는 법**: 절대 시간 5초 하나만 쓴다. 길이를 두 배로 늘려 견주는 ⓓ는 옛 꼴을 겨우 잡고, 잡는 것은 5초 상한이 모두 잡으므로 뺐다(RV-05, 2026-12-14). 시간을 재는 시험은 한 파일 안에서 차례로 돌린다.

더할 틀린 구현: 다 바꾼 뒤 자름, 수집기 차례 되돌림, `lockEvent`가 자르지 않음, 이메일 `{1,64}` 한도, 묶음 되풀이(`+`)를 뺌, 끝 토막을 가리기 전에 버림, 상대 주소 정규식의 `\/(?!\/)`.

## 시험 이의

없음(2026-12-14, 구현 담당).

## 시험 결과

구현 담당이 2026-12-14에 이 PC에서 돌렸다(Windows, 다른 세션의 시험·빌드가 함께 돌아 CPU가 50% 안팎으로 차 있었다).

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/telemetry test`·`telemetry-ingest` | 41/41, 42/42 |
| `pnpm --filter @peaket/platform test` | 961개 가운데 논리 실패 0. 파일 82개를 한 번에 돌리면 5~22개 파일이 5초·10초 시한을 넘겼다(오류가 모두 시간 초과). 마지막에 넘긴 다섯 파일은 시한만 명령줄에서 늘려 45/45 통과했다. `F0112U` 파일 셋은 시한을 바꾸지 않고 통과했다 |
| `pnpm --filter @peaket/alert-issue-relay test`·`ops-svc` | 8/8, 2,181/2,181(작업자 2) |
| `node tools/ci/collector-config.mjs --check`, `collector-config.test.mjs` | 통과, 40/40 |
| 예산 `error-sdk` | 6/6(`F0112L ⑦` 다섯, `F0112U ⑥`) |
| 예산 `js`·`chunks` | 37/37 |
| `error-starter-size.test.mjs`(`F0112L ④`) | 3/3 |
| 타입 검사(platform·telemetry·telemetry-ingest·앱 넷·alert-issue-relay·ops-svc) | 오류 0 |
| 빌드(platform·telemetry-ingest·앱 넷·DSN을 넣은 스캐너와 소비자 웹) | 통과 |
| `pnpm lint` | 통과 |
| 수집기 통합(`collector-masking.int.test.ts`, Docker) | **돌리지 못했다.** Docker 자리를 잡고 시험을 돌리는 명령을 실행 권한이 막았다. 우회하지 않았다. 이메일 꼴과 생성물은 시험 담당이 임시 구현에서 9/9를 본 것과 같은 꼴이지만, 이 커밋으로 합치기 전에 한 번 돌려야 한다 |

수집기 통합은 그 뒤 사용자 허락을 받아 감독이 이 구현 끝 커밋에서 한 번 돌렸다: 9/9 통과, 45초, 남은 컨테이너 없음(2026-12-14 22:18). 위 표의 "돌리지 못했다"는 구현 담당이 마쳤을 때의 상태다.

예산 검사는 처음에 `F0112U ⑥`이 실패했다. 다른 작업 트리가 같은 때에 4124번 포트에 옛 빌드를 띄워 그쪽을 본 것이었다. 포트가 빈 뒤 이 가지의 빌드로 다시 돌려 통과했다.

**크기**: 첫 JS는 늘지 않았다. 늦게 받는 덩어리만 는다.

| 잰 것(gzip kB) | 앞(FIX-sentry-lazy) | 이 묶음 | 한도 |
| --- | --- | --- | --- |
| 월렛 첫 JS(DSN 없음 / 있음) | 165.3 / 165.5 | 165.3 / 165.5 | 166 |
| 홈 첫 JS(DSN 없음 / 있음) | 174.9 / 175.2 | 174.9 / 175.2 | 175.8 |
| 스캐너의 늦은 SDK 덩어리 | 33.1 | 35.0 | — |

**무작위 글로 더 본 것**(일회용 스크립트): 화면 주소 조각을 섞은 글 20만 개에서 토큰이 남은 것이 0개다. 부호까지 섞은 글 60만 번에서 두 번 건 결과가 한 번과 다른 것이 226개다. 모두 `'//`나 `eyJa.b.c_app:///`처럼 주소로 읽히지 않는 꼴이고, 두 번째가 더 많이 가린다. 60,000자 최악 입력 여섯 가지는 20ms 아래다. 잘린 서명 토큰은 자리를 옮겨 가며 보아도 남지 않는다.

**계획에 없어 구현이 정한 것**

1. 출처의 호스트 자리에 이메일·전화번호 꼴이나 괄호 같은 글자가 든 주소는 출처째 버리고 `app:///(other)`로 둔다. 무작위 글에서 `https://010-5555-0199/…`가 프레임에 그대로 남는 것을 보고 더했다.
2. 글 속 작은따옴표는 뒤에 글자가 이어지면 주소로 본다(`/search/O'Brien?token=…`). 따옴표에서 끊으면 뒤의 쿼리가 남는다.
3. `//1025/x`처럼 숫자만 있는 호스트는 해석기가 IP 주소로 바꾸므로, 호스트 꼴은 글자 그대로 보고 정한다.
4. 문맥 칸의 100자는 글 규칙을 건 뒤의 길이로 본다. 넘으면 자르지 않고 그 칸을 버린다(자르면 잘린 이메일이 남는다).
5. 지문과 `message.params`의 글이 아닌 값은 버린다.

## 리뷰

### 시험 리뷰

**판정: 고침 필요**(2026-12-14, 시험 커밋 `a2ccae2d7`). 중간 2, 낮음 2. 읽어서 판정했고 시험은 돌리지 않았다. 정규식 시간과 글 규칙의 작은 흉내만 임시 폴더에서 재 봤다.

| 번호 | 심각도 | 자리 | 지적 | 통과하는 틀린 구현 | 고치는 법 |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 중간 | `packages/platform/test/browser-event.test.ts` `F0112U ②` 글 표 | `//호스트/경로?쿼리`(프로토콜 상대 주소)가 든 글이 없다. `:` 뒤의 상대 주소도 바꿔야 하므로 구현은 `https://host/(path)`의 두 빗금을 상대 주소로 다시 읽지 않게 따로 막아야 한다. 가장 흔한 막는 법이 바로 이 주소를 놓친다 | 상대 주소 정규식에 `\/(?!\/)`를 둔다. 흉내를 만들어 보니 ②의 대표 줄 다섯은 맞고, `이동 실패 //www.peaket.example/events/evt-lumen-1025?token=…`은 토큰과 ID까지 글자 그대로 나간다 | ②에 그 줄을 더한다. 정본에 나가는 꼴이 없으므로 정확한 값은 계획 담당이 정하고(추천: `https:`를 붙인 주소처럼 다뤄 출처만 남김), 정하기 전에는 `expectNoSecrets`로 본다. 같은 표에 큰따옴표·여는 괄호 바로 뒤의 상대 주소(`{"url":"/events/…"}`, `(/events/…)`)와 쿼리 붙은 상대 정적 파일(`/assets/a.js?token=…` → `/assets/a.js`)도 한 줄씩 더한다 |
| RV-02 | 중간 | 같은 파일 `F0112U ②` '4,096자에서 자르고', `sentry-forward.test.ts` `F0112U ⑤` | 자르기가 정규식보다 **먼저**인지 보지 않는다. 나간 글의 길이만 본다. 이메일 꼴은 `@`가 없는 긴 글에서 길이의 제곱으로 느려진다. 이 PC에서 `maskPiiText`에 `a`를 이어 넣으면 4,096자 약 0.2초, 16,384자 약 3초, 65,536자 약 44초다. 수집기는 누구나 부르는 입구이고 본문 상한이 65,536바이트라, 요청 하나로 이벤트 루프가 수십 초 멈춘다 | ⓐ 다 바꾼 뒤 `slice(0, 4096)`을 한다. ⓑ 계획대로 수집기가 `lockEvent`를 먼저 부른다. `lockEvent`의 `maskPiiText`는 자르지 않은 글을 받으므로 `cleanEventText`를 옳게 만들어도 그대로 멈춘다(지금도 있는 결함이다) | ② `cleanEventText('a'.repeat(60_000))`, ⑤ `message`에 같은 글을 넣은 봉투 전달이 끝나는 시간을 넉넉한 상한(예 5초)으로 본다. 틀리면 수십 초라 흔들리지 않는다. 계획 담당은 수집기 차례를 정한다(추천: 글을 자르거나 `rebuildBrowserEvent`를 거친 뒤 `lockEvent`. 지울 값 모으기는 계속 맨 앞) |
| RV-03 | 낮음 | 같은 파일 `F0112U ③` | 글이 아닌 값이 글 칸에 든 경우를 프레임과 `fingerprint`에서만 본다 | `message.params`의 객체·배열, `mechanism.handled`·`exception_id` 등의 글, `sdk.name`·`contexts.browser.name`의 객체를 그대로 옮긴다 | `everyText`처럼 잎 칸(수·참거짓 포함)을 모두 `PAGE`, `[PAGE]`, `{ a: PAGE }`로 바꿔 던지지 않고 `expectNoSecrets`를 지나는지 본다. `message`는 객체 꼴도 넣는다 |
| RV-04 | 낮음 | 같은 파일 `F0112U ②` 자르는 자리 | 자른 자리에 걸친 값을 주소만 본다. 이메일·전화번호가 반으로 잘리면(`fan.secret@exam`) 꼴이 맞지 않아 앞부분이 남는다. 계획의 규칙 자체의 빈틈이다 | 계획대로 4,096자에서 자르기만 한다 | 잘렸으면 마지막 빈칸 뒤의 토막을 버리는 규칙과 그 시험 한 줄. 빈칸이 없으면 지금처럼 4,096자를 남긴다 |

**확인한 것**

- 새는 길: 프레임 `filename`·`function`, 오류 글, `message`, 지문, `transaction`, 태그, 문맥, `debug_meta`, 봉투 머리를 전체 글로 바꿔 본다. 모르는 칸은 모든 깊이에 넣는다. 로그인 정보가 든 주소, 대문자 스킴, `%2e%2e`, `%2f`, `/assets/../`, 퍼센트 부호 검색어가 주소 표에 있다. 이중 인코딩된 경로 조각은 '고정 낱말만 남긴다'에 걸린다.
- 한쪽만 막는 구현: 브라우저만이면 ⑤, 수집기만이면 ④·⑥이 실패한다. 수집기가 경로 틀을 다시 지우면 ⑤의 새 판 시험이 실패한다.
- 파일·줄 잃기: ①·③·④·⑤·⑥이 정적 파일의 출처·경로·줄·칸을 정확한 값으로 본다.
- 던지는 구현: 빈 값·배열·깊이 2,000의 값에 던지지 않는지 ③이 본다.
- 외부 전송: ①~③은 순수 함수, ④는 `fetch` 대역, ⑤는 넣어 준 `fetch`, ⑥은 `observe`가 다른 출처를 막고 0건을 본다. 앱 넷의 경로 틀은 모두 수집기가 받는 꼴이다.
- 바뀐 기존 단언(`transaction` 없음, 22자 가명)은 정본 §11과 맞는다.

고친 뒤에는 RV-01·02의 자리만 다시 본다.

**다시 본 결과**(2026-12-14, 계획 `fda2b3c35`, 시험 `d6c6e4e5d`). 고친 곳만 읽었고 시험은 돌리지 않았다. 새 이메일 꼴만 임시 폴더에서 옛 꼴과 견주고 시간을 쟀다.

- **RV-01 닫힘.** `//호스트/…`를 주소 표와 글 표에서 정확한 값으로 본다. `실패:` 바로 뒤, 로그인 정보, 정적 파일, 호스트 꼴이 아닌 것까지 있어 `\/(?!\/)`로 건너뛰는 구현이 실패한다.
- **RV-02 닫힘.** 꼴·`cleanEventText`·`lockEvent`·전달·HTTP 입구를 60,000자로 본다. 차례는 시간이 아니라 값으로 가른다. 더한 시험 둘(4,096자 뒤의 글, 로그인 정보가 든 주소)이 '다 바꾼 뒤 자름'과 '`lockEvent` 먼저'를 저마다 잡는다.
- **RV-03 닫힘.** 잎 칸을 모두 글·배열·객체로 바꾸고 객체 꼴 `message`도 넣는다.
- **RV-04 닫힘.** 자리를 하나씩 옮겨 가며 이메일·전화·카드 번호의 앞부분이 남지 않는지, 앞의 글은 남는지 함께 본다.
- **시작 자리를 고정한 이메일 꼴은 새지 않는다.** 이메일 글자가 이어진 묶음은 묶음 밖 글자(`@` 포함)나 글머리에서만 시작하므로 앞 글자가 남지 않는다. 앞 일치는 늘 영문자로 끝나 다음 주소의 앞 글자를 먹지 않고, 이메일 글자로 붙은 주소는 되풀이(`+`)가 잡는다. `@`·붙은 주소·한글·이모지·줄바꿈·이미 가린 표시를 섞은 무작위 글 150만 개에서, 이어진 표시를 하나로 보면 옛 꼴과 다른 결과가 0개였다. 최악 입력 아홉 가지 60,000자는 모두 2ms 아래다.
- **수집기(RE2)와 같은지**: 긴 이메일과 붙은 이메일을 로그 본문·로그 속성·span 속성에서 `maskPiiText`와 견주고, 결과 파일에 원문이 없는지도 본다. 생성물을 다시 만들지 않으면 실패한다.
- **'200개를 넘으면 버린다'는 진짜 사건을 버리지 않는다.** 세는 것은 지우는 칸의 서로 다른 글뿐이고, `beforeSend`가 그 칸을 모두 지운 뒤 보내므로 새 판도 옛 판도 0개다. 200과 201, 같은 값 500개를 시험이 가른다.

| 번호 | 심각도 | 자리 | 지적 | 고치는 법 |
| --- | --- | --- | --- | --- |
| RV-05 | 낮음 | `packages/platform/test/pii-text.test.ts` '길이를 두 배로 늘려도 …' | 거짓 실패는 거의 없다(정상은 1ms 아래이고 여유가 50ms다). 그러나 하는 일도 없다. 옛 꼴을 46ms 차이로 겨우 잡았고, 더 가벼운 제곱 꼴은 50ms 여유 안이라 놓친다. 이것이 잡는 것은 60,000자의 5초 상한(옛 꼴 16~40초)이 모두 잡는다 | 이 시험 하나를 뺀다. 시험 담당이 구현 전에 지우고, 지우기만 하면 다시 리뷰하지 않는다. 시간은 5초 상한만 본다 |

**구현 담당에게 알릴 것**

1. 차례를 지킨다. 글 하나는 자르기 → 주소·ID·토큰 → `maskPiiText` → 잘렸을 때만 끝 토막 버리기다. 수집기는 지울 값 모으기 → `rebuildBrowserEvent` → `lockEvent` → 모은 값 지우기다.
2. 바꾼 글은 4,096자보다 길어질 수 있다(`/1 /1 …`은 `/[id] /[id] …`가 된다). 수집기에서 한 번 더 잘려도 되지만, '바꾼 뒤 자르기'로 자르기를 대신하지 않는다.
3. 잘린 자리에 서명 토큰이 걸리면 세 토막 꼴에 맞지 않고 256자보다 길 수 있어 앞부분이 남는다. 시험이 보지 않으므로, 잘린 글에서는 `eyJ`로 시작하는 마지막 토막을 길이와 상관없이 버린다.
4. `pii-patterns.json`을 고친 뒤 `node tools/ci/collector-config.mjs --write`로 생성물을 함께 커밋하고, 수집기 통합 시험(Docker)을 돌린다.
5. `F0112U ⑥`과 `F0112L ④`는 지금 가지(늦게 싣기 구현 위)에서 돌릴 수 있다. 구현 뒤 돌려 결과를 적는다.

판정: 높음·중간이 없다. **시험을 고정한다**(RV-05의 시험 하나는 빼는 것까지 허용한다).

**RV-05 닫힘**(2026-12-14, 시험 커밋 `81f14ee02`). 두 배 비교 시험 하나만 지웠고 다른 시험은 그대로다. **시험을 고정한다.**

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | sentry-frame-url-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T16:26+09:00 | 2026-12-14T16:32+09:00 |
| test | sentry-frame-url-2026-12-14-test | claude-opus-5-5 | 2026-12-14T16:34+09:00 | 2026-12-14T17:04+09:00 |
| plan | sentry-frame-url-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T17:54+09:00 | 2026-12-14T17:56+09:00 |
| test | sentry-frame-url-2026-12-14-test | claude-opus-5-5 | 2026-12-14T18:00+09:00 | 2026-12-14T18:12+09:00 |
| review | sentry-frame-url-2026-12-14-review | claude-opus-5-5 | 2026-12-14T18:17+09:00 | 2026-12-14T18:25+09:00 |
| plan | sentry-frame-url-2026-12-14-plan | claude-opus-5-5 | 2026-12-14T18:30+09:00 | 2026-12-14T18:33+09:00 |
| test | sentry-frame-url-2026-12-14-test | claude-opus-5-5 | 2026-12-14T18:41+09:00 | 2026-12-14T19:30+09:00 |
| review | sentry-frame-url-2026-12-14-review | claude-opus-5-5 | 2026-12-14T19:31+09:00 | 2026-12-14T19:34+09:00 |
| test | sentry-frame-url-2026-12-14-test | claude-opus-5-5 | 2026-12-14T19:39+09:00 | 2026-12-14T19:39+09:00 |
| review | sentry-frame-url-2026-12-14-review | claude-opus-5-5 | 2026-12-14T19:42+09:00 | 2026-12-14T19:42+09:00 |
| impl | sentry-frame-url-2026-12-14-impl | claude-opus-5-5 | 2026-12-14T19:44+09:00 | 2026-12-14T21:16+09:00 |
