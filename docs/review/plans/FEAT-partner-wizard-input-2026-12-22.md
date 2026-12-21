# 기능 계획: FEAT-partner-wizard-input-2026-12-22(공연 등록 입력 정리, SCR-021)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6 4의 1). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: `D:/ticketpass/.claude/worktrees/wizard-input`, 기준 `develop` = `e232fa90f`. 소유자 요청 2026-12-22(파트너웹 4·5·6·7·9·12·13번, 추가 요구 '시간 칸 너비'·'아티스트는 직접 입력').
- **Batch-Grade: B [가정]**. 돈·좌석·순번의 상태를 직접 바꾸지 않는다. 회차 일정 판정과 판매 승인 조건을 좁힌다.
- **결정**: ADR-0507. **차례**: 계획 → 시험 → 시험 리뷰(고정) → 구현 → 기록(ADR-0372).

## 1. 수용 기준

| ID | 기준 |
| --- | --- |
| WI-01 | 하단 막대는 아직 저장한 적이 없으면 아무 글도 보이지 않는다('입력하면 이 브라우저에 자동으로 임시저장합니다'를 뺀다). 저장 시각과 저장 실패 문구는 그대로다 |
| WI-02 | 공연장 찾기 옆 버튼은 '직접 입력하기'다. 안내·오류 문구의 '새 공연장을 요청해 주세요'도 '직접 입력해 주세요'로 바꾼다. 관제 화면의 '새 공연장 요청'은 운영자 용어라 그대로 둔다 |
| WI-03 | 직접 입력의 주소 칸은 읽기 전용이고 [주소 찾기]로 고른 도로명 주소(지번을 골랐으면 지번)만 들어간다. 주소를 손으로 치는 칸은 없다. 검색을 싣지 못하면 이유와 다시 시도를 보이고 입력한 다른 값은 남는다 |
| WI-04 | 주소 검색은 누른 뒤에만 외부 스크립트를 싣고, 새 창이 아니라 화면 안에 펼친다(`embed`). 파트너 화면은 COOP `same-origin`이라 새 창이 고른 값을 돌려주지 못한다 |
| WI-05 | CSP: 파트너의 공연 등록·등록 정보 고치기 화면(`/events/new`, `/events/{id}/edit`)에만 `kakaoPostcode` 변형을 더한다. 다른 파트너 화면의 CSP는 그대로다 |
| WI-06 | 아티스트는 칸 하나에 이름을 적고 Enter나 [더하기]로 더한다. 이미 등록된 아티스트와 이름이 맞는 후보는 같은 칸 아래에 보이고 고르면 그 아티스트로 이어진다. '새 이름' 버튼은 없앤다. 후보를 불러오지 못해도 직접 입력은 된다. 겹친 이름·20명 상한은 지금과 같다. 한글 조합을 끝내는 Enter로는 더하지 않는다 |
| WI-07 | 관람 연령은 '전체 관람가' 또는 '만 N세 이상'(N은 1~19 정수)만 고른다. 보내는 값은 지금 계약의 글자(`전체 관람가`·`만 7세 이상`)다. 등록 정보 고치기에서 이 꼴이 아닌 옛 값은 그대로 보이고, 바꾸지 않으면 보내지 않는다 |
| WI-08 | 러닝타임은 숫자만 들어가는 칸이고 뒤에 '분'이 붙는다. 1~1,440 정수 규칙은 그대로다 |
| WI-09 | 이미지는 '포스터' 칸(1장)과 '상세 이미지' 칸(10장까지)으로 나눈다. 상세를 먼저 골라도 포스터가 되지 않는다. 등록 뒤 포스터는 POSTER, 상세는 DETAIL로 올린다. 종류가 없는 옛 임시저장은 첫 줄을 포스터로 읽는다. 상세 이미지의 순서만 바꿀 수 있다 |
| WI-10 | 두 칸 다 '판매 승인 요청에 필요'라고 알리고, 이미지 없이도 초안 등록은 된다 |
| WI-11 | 판매 승인 요청은 포스터 1장과 상세 이미지 1장 이상이 없으면 422 `sale-review-request-invalid`이고, 무엇이 빠졌는지 제목으로 알린다. 지급대행 등록을 부르기 전에, 그리고 잠금 안에서 다시 본다. 승인 요청 화면은 이 문구를 보인다 |
| WI-12 | 시각 칸 차례는 공연 시작 → 공연 종료 예정 → 입장 시작 → 오픈 시각이다. 칸은 '2026. 12. 31. 오후 08:00'이 잘리지 않는 너비(최소 260px)를 가지고, 좁으면 줄을 바꾼다. 본문 폭 768·1024·1280·1440px에서 잘리지 않는다 |
| WI-13 | 공연 시작을 넣으면 비어 있는 종료 예정은 시작 + 러닝타임으로, 비어 있는 입장 시작은 시작 60분 전으로 채운다. 사람이 고친 칸은 덮지 않는다. 자동으로 채운 뒤 손대지 않은 칸은 공연 시작·러닝타임이 바뀌면 따라간다 |
| WI-14 | 화면은 회차마다 판매 종료 시각(공연 시작 24시간 전)을 한국 시각으로 보인다 |
| WI-15 | 규칙(화면·서버 같음): 지금 < 오픈 < 판매 종료 ≤ 입장 시작 ≤ 공연 시작, 공연 종료 예정 ≥ 공연 시작 + 러닝타임(러닝타임이 없으면 종료 > 시작). 경계는 등호를 받는 쪽이다. 어기면 422 `event-schedule-invalid`다. 화면은 칸마다 이유를 알린다 |
| WI-16 | 회차 고치기는 새 규칙(입장 시작 하한, 러닝타임)을 그 규칙에 쓰이는 칸(공연 시작·입장 시작·종료)을 바꿀 때만 본다. 옛 회차의 다른 칸은 계속 고칠 수 있다. 회차 더하기는 새 규칙을 모두 본다 |
| WI-17 | 판매 승인 요청과 승인은 아직 공개되지 않은 오픈 시각이 지났으면 막는다. 대상은 첫 승인이면 취소되지 않은 모든 회차, 재승인이면 새로 더한 회차와 오픈 시각이 바뀐 회차다. 요청은 422 `sale-review-request-invalid`, 승인은 422 `event-schedule-invalid`다. 이미 오픈한 회차가 있는 공연의 재승인은 막지 않는다 |

## 2. 만들 것

| # | 무엇 | 자리 |
| --- | --- | --- |
| I-1 | 순수 함수: 연령 해석·만들기, 시각 자동 채움, 판매 종료 계산, 새 일정 규칙 | `apps/partner/src/_pages/event-wizard/model/`(`form.ts`, 새 `age-rating.ts`, 새 `round-times.ts`) |
| I-2 | 이미지 줄에 종류(`kind`)를 두고 두 칸으로 나눔 | `model/images.ts`, `ui/live/ImageField.tsx`, `ui/live/LiveWizard.tsx` |
| I-3 | 주소 찾기 부품. 앱끼리는 가져올 수 없어 파트너 앱에 둔다 | 새 `apps/partner/src/shared/lib/kakao-postcode.ts`, 새 `ui/parts/AddressSearch.tsx`, `apps/partner/proxy.ts` |
| I-4 | 등록·고치기 화면이 같은 부품(공연장·아티스트·연령·러닝타임)을 쓴다 | `ui/live/LiveStepBasic.tsx`, `ui/live/EditProductionForm.tsx`, `ui/live/LiveStepRounds.tsx` |
| I-5 | 서버 일정 규칙과 회차 고치기·더하기 | `services/core-svc/src/modules/catalog/domain/registration.ts`와 부르는 쪽 |
| I-6 | 승인 요청·승인의 이미지·오픈 시각 검사 | `application/request-sale-review.ts`, `application/approve-sale-review.ts`, `domain/sale-ports.ts`, 두 저장소 |
| I-7 | 승인 요청을 부르는 로컬 데모(`tools/local/demo-seed.mjs`, `demo/runner.mjs`, `demo-manual-fixtures.mjs`)가 이미지를 먼저 갖추게 함 | `tools/local/` |
| I-8 | 정본: openapi 설명(본문 모양은 그대로, 두 `gen`), d5 §6.4, docs/frontend.md §5.14 | `docs/` |

순수 함수의 이름(시험이 쓴다):
- `age-rating.ts`: `parseAgeRating(v: string): { kind: 'ALL' } | { kind: 'MIN'; age: number } | { kind: 'OTHER'; text: string } | null`(빈 글은 null), `ageRatingText(kind: 'ALL'): string`·`ageRatingText(kind: 'MIN', age: number): string`.
- `round-times.ts`: `saleEndOf(startsAt: string): string`(datetime-local 꼴, 못 구하면 ''), `fillRoundTimes(round: RoundDraft, prev: { startsAt: string; runningMinutes: string }, runningMinutes: string): RoundDraft`. 칸이 비었거나 `prev`로 계산한 자동 값과 같으면 새 자동 값으로 바꾸고, 다르면 그대로 둔다. 공연 시작이나 러닝타임이 바르지 않으면 해당 칸을 바꾸지 않는다.
- `images.ts`: `ImageDraft`에 `kind: ImageKind`를 더한다. `placePicked(list, kind, picked, makeKey)`는 종류마다의 상한(1·10)을 본다. `uploadPlan`은 포스터를 먼저, 상세를 목록 차례로 낸다. `normalizeImages(v)`가 옛 줄에 종류를 채운다.
- `registration.ts`: `checkEventDraft(e, now, opts?: { runningMinutes?: number | undefined; skipDerived?: boolean })`. `skipDerived`는 새 규칙 둘(입장 시작 하한·러닝타임)만 건너뛴다.
- `kakao-postcode.ts`: `createKakaoPostcodeLoader(doc, win)`의 `embed(el, { onComplete, onClose })`. 스크립트 주소·값 해석은 팬웹 `postcode.ts`(ADR-0494)와 같다.

## 3. 운영 확인

| 볼 것 | 어떻게 |
| --- | --- |
| 새 규칙으로 막힌 승인 요청 | 422 응답 수(기존 요청 지표). 새 지표는 두지 않는다 |
| 카카오 검색 장애 | 화면이 다시 시도를 보인다. 서버에는 남지 않는다. 직접 입력한 공연장만 막히고 등록된 공연장은 고를 수 있다 |

## 4. 하지 않는 것

- KOPIS 공연장·제작사 가져오기, 국세청 사업자 확인(인증키 필요), 안내 사항을 팬웹에 보이기, 회차 고치기 화면 새로 만들기.
- 외부 아티스트 검색: KOPIS에는 인물 검색이 없고, MusicBrainz는 음악 자료이며 시험 호출 넷 가운데 셋이 503이었다(2026-12-22). 소유자 지시대로 직접 입력으로 한다.
- 러닝타임만 고쳐 기존 회차와 어긋나는 것은 막지 않는다 [가정].

## 5. 시험 자리

| ID | 자리 |
| --- | --- |
| WI-01~WI-04·WI-06~WI-10·WI-12~WI-15(화면) | `apps/partner/src/_pages/event-wizard/`의 `*.test.mjs`(node --test). 순수 함수는 값으로, 배선은 기존 `wiring.test.mjs` 방식으로 본다 |
| WI-05 | `apps/partner` proxy 시험 |
| WI-11·WI-15~WI-17(서버) | `services/core-svc/test/`와, 저장소가 이미지 수를 바르게 읽는지는 `test-int/` |

기존 시험의 고정 값이 새 규칙과 어긋나면 시험 담당이 그 값만 고치고 까닭을 아래에 적는다.

## 6. 실패 확인

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T07:15+09:00 | 2026-12-22T07:25+09:00 |

## 리뷰

리뷰 담당이 적는다.
