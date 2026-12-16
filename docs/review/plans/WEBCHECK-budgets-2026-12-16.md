# 작업 계획: WEBCHECK-budgets-2026-12-16 — 총 차단 시간을 한 번 더 재고 언어 주소의 첫 JS를 검사한다

- **묶음**: `WEBCHECK-budgets-2026-12-16`(NFR-012, NFR-024, FE-T25 옆 예산 검사, BAS-220). C등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현).
- **왜**: ① 공연 상세의 총 차단 시간이 CI 기계에 따라 한도를 몇 ms 넘어 잡이 실패한다(develop 실행 49779490725: 202ms, 다시 돌려 통과. `docs/frontend.md` §5.8에는 같은 커밋이 202ms와 102ms로 갈린 기록이 있다). ② 영어 '내 티켓'은 한도까지 1.4kB 남았는데 검사하지 않는다.
- **정본**: `docs/frontend.md` §5.8 '총 차단 시간은 넘으면 한 번 더 잰다'·'언어 주소의 첫 JS', 소유자 결정 D16-4·D16-5(`docs/lanes/owner-decisions-2026-12-16.md`).

## 설계

1. `tools/web-checks/budgets/limits.mjs`에 순수 함수 둘을 더한다.
   - `needsTbtRetry(median, limit)`: 총 차단 시간만 한도를 넘으면 `true`. LCP나 CLS도 넘으면 `false`(이미 실패라 더 잴 까닭이 없다). 한도와 같으면 넘은 것이 아니다.
   - `finalMedian(first, second)`: 두 번째가 없으면 `first`. 있으면 LCP·CLS는 첫 번째 값, 총 차단 시간은 두 값 가운데 작은 값. 그래서 두 번 모두 넘을 때만 한도를 넘는다.
   - `measureWithRetry(measure, limit)`(시험 담당이 더하자고 해 받아들임, 2026-12-16): `measure`(`() => Promise<{ runs, median }>`)를 부르고 `needsTbtRetry`면 한 번만 더 부른다. 돌려주는 값은 `{ runs, retryRuns, firstMedian, retryMedian, median }`이다. 많아야 한 번 더 잰다는 규칙을 브라우저 없이 시험하려는 것이다. 한도는 재기 전에 계산한다.
2. `lighthouse.spec.mjs`: 한 화면을 다섯 번 재는 부분을 함수로 묶고, `needsTbtRetry`면 한 번 더 부른다. 기록 파일에 `runs`(첫 번째), `retryRuns`(두 번째, 없으면 빈 배열), `firstMedian`, `retryMedian`(없으면 `null`), `median`(판정에 쓴 값)을 남긴다. 파트너 대역 확인과 월렛 LCP 요약은 지금처럼 첫 번째 회차로 하고, 파트너는 두 번째 회차에도 같은 확인을 한다. 다시 재는 것은 화면마다 한 번뿐이다.
3. `report.mjs`: 다시 잰 화면은 판정 칸에 첫 값과 다시 잰 값을 함께 적는다(예 `한도 안(다시 잼: 202 → 102ms)`). 두 번 모두 넘으면 초과로 적고 두 값을 보인다.
4. 시간: 화면 하나가 1분까지 걸리고 시험 한도가 3분이라 두 번 재도 든다. 넘치면 `lighthouse` 프로젝트의 한도만 늘린다.
5. `tools/web-checks/seed-css/apps.mjs` 웹 `pages`에 `/en/my/tickets`(월렛 행)와 `/en/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01`(홈·공연 상세·굿즈 행)을 더한다. 이 목록을 함께 읽는 다른 검사(첫 화면 CSS, FE-T36 등)에도 두 주소가 들어간다. 그 검사의 기준선이 필요하면 잰 값으로 더하고 한국어 주소의 값은 바꾸지 않는다.
   - `seed-css/css-baseline.json`에도 두 주소의 잰 값이 필요하면 더한다. `/en/events/…`는 `budgets/isr.spec.mjs`(캐시에 저장되는지 보는 검사)에도 들어간다. 통과하지 못하면 목록에서 빼지 말고 까닭을 보고한다.
6. `js-baseline.json`에 두 주소의 잰 값을 더한다. 운영 빌드에서 이 검사로 잰 값을 쓰고, 재지 않은 값을 적지 않는다. 앞서 적힌 값(2026-12-15, 164.6kB·188.3kB)은 참고만 한다.

## 시험

1. `limits.test.mjs`: `needsTbtRetry`(총 차단 시간만 넘음 / 같음 / 안 넘음 / LCP도 넘음 / CLS도 넘음)와 `finalMedian`(다시 안 잼 / 두 번째가 안 / 두 번 모두 넘음 / LCP·CLS는 두 번째가 더 좋아도 첫 번째 값).
2. `lighthouse.spec.mjs`가 규칙을 실제로 쓰는지: 다시 재기가 화면마다 많아야 한 번이고 판정이 `finalMedian`을 쓰며 기록에 위 칸이 있다. 브라우저 없이 볼 수 있게 시험 담당이 자리를 정한다(원본 글 검사나, 잰 값을 넣어 부르는 순수 함수).
3. `report.test.mjs`: 다시 잰 화면의 글과 두 번 모두 넘은 화면의 글.
4. `pages.test.mjs`·`baseline.test.mjs`·`js.spec.mjs` 쪽: 두 언어 주소가 목록과 기준선에 있고, 한국어 세 주소의 기준선은 174.8·202.3·165 그대로다.

## 하지 않는 것

- 한도 200ms와 다섯 번·가운데 값 판정은 바꾸지 않는다. LCP·CLS는 다시 재지 않는다.
- 첫 JS·CSS 예산과 한국어 주소의 기준선은 올리지 않는다.
- 화면 코드는 바꾸지 않는다.

## 남은 위험

1. 실제로 조금 느려진 변경(한도 근처)이 두 번째에 우연히 통과할 수 있다. 다시 잰 화면을 잡 요약에 드러내 사람이 볼 수 있게 한다.
2. 실패하는 실행은 화면마다 최대 1분쯤 더 걸린다.

## 실패 확인

2026-12-16, 시험 담당(`webcheck-budgets-test`). 바탕 `fa9681fb5`. Lighthouse와 브라우저는 띄우지 않았다.

**고친 시험**: `limits.test.mjs`(다시 재기 ①~⑦), `report.test.mjs`(다시 잰 화면 ①·②), `pages.test.mjs`(언어 주소 ①·②), `baseline.test.mjs`(언어 주소 ③·④), `lighthouse.spec.mjs`(다시 재기 흐름). 모두 `tools/web-checks/budgets/`에 있다.

**구현 담당이 만들 것**(`limits.mjs`): 설계 1의 둘에 흐름 함수 하나를 더한다. 그래야 많아야 한 번 더 잰다는 규칙을 브라우저 없이 본다.

| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `needsTbtRetry(median, limit)` | 둘 다 `{ lcpMs, cls, tbtMs }` | `boolean` |
| `finalMedian(first, second)` | `second`는 `null`이나 `undefined`일 수 있다 | `{ lcpMs, cls, tbtMs }` |
| `measureWithRetry(measure, limit)` | `measure: () => Promise<{ runs, median }>`(다섯 번을 한 묶음으로 잰다) | `Promise<{ runs, retryRuns, firstMedian, retryMedian, median }>`. 다시 안 쟀으면 `retryRuns`는 `[]`, `retryMedian`은 `null`이다. `median`은 `finalMedian`의 값이다 |

`report.mjs`의 판정 글은 `한도 안(다시 잼: 202 → 102ms)`과 `한도 초과: 총 차단 시간(다시 잼: 230 → 202ms)`이다. 값은 `firstMedian.tbtMs`와 `retryMedian.tbtMs`를 반올림한 것이고, `retryMedian`이 없으면(옛 기록 포함) 지금 글 그대로다.

**지금 결과**

| 명령(`tools/web-checks`) | 결과 |
| --- | --- |
| `pnpm test`(고치기 전에는 `budgets`·`seed-css`만 돌려 84개 모두 통과) | 264개 가운데 253개 통과, 11개 실패 |
| `node --check budgets/lighthouse.spec.mjs` | 통과 |

실패하는 까닭은 넷이다. 불러오기 오류는 없다.

- 다시 재기 ①~⑥(6개): `limits.mjs`에 함수 셋이 없다.
- `BAT-177-r2 T6 ①`(1개): 내보내기 목록을 글자 그대로 보는 기존 시험이라 새 함수 셋을 더했다. 구현 전에는 실패한다.
- 다시 잰 화면 ①·②(2개): 요약 글에 다시 잰 값이 없다.
- 언어 주소 ①·③(2개): 목록과 기준선에 새 주소가 없다.

새 시험 가운데 다시 재기 ⑦, 언어 주소 ②·④는 지금도 통과한다. ⑦은 이 커밋이 함께 쓴 `lighthouse.spec.mjs`를, ②·④는 바뀌면 안 되는 것을 지킨다. `lighthouse.spec.mjs`는 `measureWithRetry`가 생기기 전에는 불러오다 멈춘다.

**틀린 구현**: 저장소 밖 사본에서 확인했다. 계획대로 만들면 관련 시험 파일 다섯의 55개가 모두 통과한다. 영어 기준선은 사본에서만 2026-12-15 값을 넣었다.

| 틀린 구현 | 잡는 시험 |
| --- | --- |
| 다시 재지 않음 | 다시 재기 ⑤·⑥ |
| 두 값 중 큰 값을 씀 | ③·⑤·⑥ |
| 늘 두 번째 총 차단 시간을 씀 | ③ |
| LCP가 넘어도, CLS가 넘어도 다시 잼(따로) | ②·④ |
| 한도와 같아도 다시 잼 | ①·④ |
| 한도 200을 박음 | ① |
| LCP를 두 번째 값으로 바꿈, CLS를 더 좋은 값으로 바꿈(따로) | ③·⑤ |
| 통과할 때까지 더 잼 | ⑥ |
| 늘 두 번 잼 | ④ |
| 두 번째 회차를 남기지 않음, 첫 값 칸에 판정 값을 남김(따로) | ⑤·⑥ |
| 요약에 다시 잰 값을 안 적음, 첫 값 대신 판정 값을 적음(따로) | 다시 잰 화면 ①·② |
| 두 번 모두 넘은 화면에는 다시 잰 값을 안 적음 | 다시 잰 화면 ② |
| 한국어 세 주소의 기준선을 올림(따로) | 언어 주소 ④ |
| 영어 기준선이 빠짐, 예산 안의 값임(따로) | 언어 주소 ③ |
| 영어 주소가 목록에 없음, 다른 행에 있음(따로) | 언어 주소 ① |
| `lighthouse.spec.mjs`가 첫 번째 값으로 판정함 | 다시 재기 ⑦ |

**`lighthouse.spec.mjs`의 흐름**: 같은 사본에서 Playwright, Lighthouse, 파트너 대역을 가짜로 바꿔 시험 본문을 돌렸다. 한도 안이면 5번, 총 차단 시간만 넘으면 10번, LCP도 넘으면 5번 쟀다. 두 번 모두 넘을 때만 총 차단 시간이 실패했고, 파트너 대역이 두 번째에만 끊긴 것도 잡혔다. 실제 Lighthouse로는 돌리지 않았다. 두 번 재는 화면이 시험 한도 3분에 드는지는 CI에서 봐야 한다.

**계획과 다른 점**

1. `measureWithRetry`를 더했다(위 표).
2. 한도를 재기 전에 계산한다. 다시 잴지 정하려면 한도가 먼저 있어야 한다.

**구현 담당이 함께 볼 것**: 새 두 주소는 `seed-css/css.spec.mjs`에도 든다. 소비자 웹 주소의 첫 화면 CSS는 모두 예산을 넘어(51.2kB) `css-baseline.json`에 잰 값이 필요할 것이다. `/en/events/…`는 `budgets/isr.spec.mjs`도 행 이름으로 골라 검사한다. 두 검사는 빌드한 화면이 있어야 해서 여기서 돌리지 않았다.

## 리뷰

(시험 리뷰 담당이 적는다)

## 시험 결과

(구현 담당이 적는다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | webcheck-budgets-plan | claude-opus-5-5 | 2026-12-16T20:20+09:00 | 2026-12-16T20:44+09:00 |
| test | webcheck-budgets-test | claude-opus-5-5 | 2026-12-16T20:27+09:00 | 2026-12-16T20:40+09:00 |
