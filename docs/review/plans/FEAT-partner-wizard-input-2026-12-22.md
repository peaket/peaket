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
| WI-05 | CSP: 파트너의 공연 등록·등록 정보 고치기 화면(`/events/new`, `/events/{id}/edit`)에만 `kakaoPostcode` 변형을 더한다. 다른 파트너 화면의 CSP는 그대로다. 브라우저는 문서를 처음 연 주소의 CSP를 끝까지 쓰므로(ADR-0455) 이 두 화면으로 가는 링크는 문서를 새로 연다. 링크가 아닌 길(뒤로 가기, 로그인 뒤 이동)로 다른 화면의 문서에서 들어오면 화면이 붙을 때 한 번만 문서를 다시 연다. 두 화면 사이 이동과 이 두 화면에서 시작한 문서는 다시 열지 않는다 |
| WI-06 | 아티스트는 칸 하나에 이름을 적고 Enter나 [더하기]로 더한다. 이미 등록된 아티스트와 이름이 맞는 후보는 같은 칸 아래에 보이고 고르면 그 아티스트로 이어진다. '새 이름' 버튼은 없앤다. 후보를 불러오지 못해도 직접 입력은 된다. 겹친 이름·20명 상한은 지금과 같다. 한글 조합을 끝내는 Enter로는 더하지 않는다 |
| WI-07 | 관람 연령은 '전체 관람가' 또는 '만 N세 이상'(N은 1~19 정수)을 목록 하나에서 고른다. 목록 밖 값은 만들 수 없다. 보내는 값은 지금 계약의 글자(`전체 관람가`·`만 7세 이상`)다. 등록 정보 고치기에서 이 꼴이 아닌 옛 값은 그대로 보이고, 바꾸지 않으면 보내지 않는다. 등록 화면의 옛 임시저장에 이 꼴이 아닌 값이 있으면 다시 고르게 한다 |
| WI-08 | 러닝타임은 숫자만 들어가는 칸이고 뒤에 '분'이 붙는다. 1~1,440 정수 규칙은 그대로다 |
| WI-09 | 이미지는 '포스터' 칸(1장)과 '상세 이미지' 칸(10장까지)으로 나눈다. 상세를 먼저 골라도 포스터가 되지 않는다. 등록 뒤 포스터는 POSTER, 상세는 DETAIL로 올린다. 종류가 없는 옛 임시저장은 첫 줄을 포스터로 읽는다. 상세 이미지의 순서만 바꿀 수 있다. 공용 부품 `MediaUploader`는 첫 줄을 늘 '포스터'로 표시하므로 상세만 받는 칸에서는 그 표시와 '이제 포스터입니다' 안내를 끈다(기본 동작은 그대로) |
| WI-10 | 두 칸 다 '판매 승인 요청에 필요'라고 알리고, 이미지 없이도 초안 등록은 된다 |
| WI-11 | 판매 승인 요청은 포스터 1장과 상세 이미지 1장 이상이 없으면 422 `sale-review-images-missing`(확장 칸 `missing: ('POSTER'\|'DETAIL')[]`)이다. 지급대행 등록을 부르기 전에, 그리고 잠금 안에서 다시 본다. 승인 요청 화면은 서버 제목을 그대로 보이지 않고 `missing`을 자기 문구로 바꿔 무엇이 빠졌는지와 넣는 곳(등록 정보 고치기)을 알린다 |
| WI-12 | 시각 칸 차례는 공연 시작 → 공연 종료 예정 → 입장 시작 → 오픈 시각이다. 칸은 '2026. 12. 31. 오후 08:00'이 잘리지 않는 너비(최소 260px)를 가지고, 좁으면 줄을 바꾼다. 본문 폭 768·1024·1280·1440px에서 잘리지 않는다 |
| WI-13 | 공연 시작을 넣으면 비어 있는 종료 예정은 시작 + 러닝타임으로, 비어 있는 입장 시작은 시작 60분 전으로 채운다. 사람이 고친 칸은 덮지 않는다. 자동으로 채운 뒤 손대지 않은 칸은 공연 시작·러닝타임이 바뀌면 따라간다 |
| WI-14 | 화면은 회차마다 판매 종료 시각(공연 시작 24시간 전)을 한국 시각으로 보인다 |
| WI-15 | 규칙(화면·서버 같음): 지금 < 오픈 < 판매 종료 ≤ 입장 시작 ≤ 공연 시작, 공연 종료 예정 ≥ 공연 시작 + 러닝타임(러닝타임이 없으면 종료 > 시작). 경계는 등호를 받는 쪽이다. 어기면 422 `event-schedule-invalid`다. 화면은 칸마다 이유를 알린다. 서버만 거절한 경우에는 오픈 칸이 아니라 회차 머리에 '회차 시각을 다시 확인해 주세요'로 보인다 |
| WI-16 | 회차 고치기는 새 규칙(입장 시작 하한, 러닝타임)을 그 규칙에 쓰이는 칸(공연 시작·입장 시작·종료)을 바꿀 때만 본다. 옛 회차의 다른 칸은 계속 고칠 수 있다. 회차 더하기는 새 규칙을 모두 본다 |
| WI-17 | 판매 승인 요청과 승인은 아직 공개되지 않은 오픈 시각이 지났으면 막는다. 대상은 첫 승인이면 취소되지 않은 모든 회차, 재승인이면 새로 더한 회차와 오픈 시각이 바뀐 회차다. 요청과 승인 모두 422 `sale-review-open-passed`(확장 칸 `eventIds`, 회차 시작 차례)다. 승인 요청 화면과 관제 승인 화면이 이 까닭을 자기 문구로 알린다. 이미 오픈한 회차가 있는 공연의 재승인은 막지 않는다 |
| WI-18 | 등록 정보 고치기 화면에서 이미지를 넣을 수 있다. 올라간 이미지의 종류와 대체 텍스트를 보이고, 포스터 바꾸기와 상세 이미지 더하기(남은 장수까지)가 된다. 올리기 규칙·실패 문구·다시 올리기는 등록 화면과 같은 함수를 쓴다. 상세의 `order`는 이미 있는 장수 뒤에서 이어진다. 승인 요청 화면이 막힌 까닭을 풀 길이다 |
| WI-19 | 등록 정보 고치기 화면에서 회차의 시각 넷을 고칠 수 있다. 등록 화면과 같은 칸·규칙을 쓰고, 바뀐 칸만 회차 고치기 API로 보낸다. 한 번도 승인되지 않은 공연만 고친다. 승인 이력이 있는 공연과 취소된 회차는 읽기만 하고 까닭을 보인다(승인 뒤 고친 값은 상세 조회에 보이지 않아 잘못 고칠 수 있다). 오픈 시각이 지났어도 승인 전이면 고칠 수 있다. 이미 정해진 칸을 자동으로 바꾸지 않는다. 버전이 어긋나면(412) 새로 불러오게 한다 |
| WI-20 | 서버의 오픈 뒤 잠금(409 `sale-setting-locked`)은 승인 이력이 있는 공연에만 건다. 한 번도 승인되지 않은 공연은 팬에게 열린 적이 없으므로 오픈 시각이 지나도 오픈·공연 시각을 고칠 수 있다. 승인 이력이 있으면 지금과 같다. 오픈을 고치지 않고 다른 칸만 고칠 때의 판정은 그대로다 |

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
| I-9 | 문서 새로 열기 판정(순수 함수 `needsNewDocument(openedPath: string, path: string): boolean`)과 두 화면의 다시 열기, 두 화면으로 가는 링크 | 새 `apps/partner/src/shared/lib/postcode-document.ts`, 링크를 둔 화면들 |
| I-10 | 이미지·회차 시각 고치기, 승인 요청·관제 승인 화면의 새 오류 문구, `MediaUploader`의 포스터 표시 끄기 | `EditProductionForm.tsx`와 새 부품, `model/sale-review-live.ts`, `apps/console-host/src/pages/sale-review/model/sale-review.ts`, `packages/ds` |
| I-8 | 정본: openapi 설명(본문 모양은 그대로, 오류 종류 둘 더함, 두 `gen`), d5 §6.4, docs/frontend.md §5.14 | `docs/` |

순수 함수의 이름(시험이 쓴다):
- `age-rating.ts`: `parseAgeRating(v: string): { kind: 'ALL' } | { kind: 'MIN'; age: number } | { kind: 'OTHER'; text: string } | null`(빈 글은 null), `ageRatingText(kind: 'ALL'): string`·`ageRatingText(kind: 'MIN', age: number): string`.
- `round-times.ts`: `saleEndOf(startsAt: string): string`(datetime-local 꼴, 못 구하면 ''), `fillRoundTimes(round: RoundDraft, prev: { startsAt: string; runningMinutes: string }, runningMinutes: string): RoundDraft`. 칸이 비었거나 `prev`로 계산한 자동 값과 같으면 새 자동 값으로 바꾸고, 다르면 그대로 둔다. 공연 시작이나 러닝타임이 바르지 않으면 해당 칸을 바꾸지 않는다. `nextTimeBasis(basis, startsAt, runningMinutes)`는 바른 값만 새 기준으로 바꾼다. 부르는 쪽은 바로 앞 값이 아니라 이 기준을 `prev`로 넘긴다(값을 지웠다 다시 적어도 따라가게).
- `images.ts`: `ImageDraft`에 `kind: ImageKind`를 더한다. `placePicked(list, kind, picked, makeKey)`는 종류마다의 상한(1·10)을 본다. `uploadPlan`은 포스터를 먼저, 상세를 목록 차례로 낸다. `normalizeImages(v)`가 옛 줄에 종류를 채운다.
- `registration.ts`: `checkEventDraft(e, now, opts?: { runningMinutes?: number | undefined; skipDerived?: boolean })`. `skipDerived`는 새 규칙 둘(입장 시작 하한·러닝타임)만 건너뛴다.
- `kakao-postcode.ts`: `createKakaoPostcodeLoader(doc, win)`의 `embed(el, { onComplete, onClose })`. `onComplete`는 `{ postalCode, address }`를 받는다. 스크립트 주소·값 해석은 팬웹 `postcode.ts`(ADR-0494)와 같다.

## 3. 운영 확인

| 볼 것 | 어떻게 |
| --- | --- |
| 새 규칙으로 막힌 승인 요청 | 422 응답 수(기존 요청 지표). 새 지표는 두지 않는다 |
| 카카오 검색 장애 | 화면이 다시 시도를 보인다. 서버에는 남지 않는다. 직접 입력한 공연장만 막히고 등록된 공연장은 고를 수 있다 |

## 4. 하지 않는 것

- KOPIS 공연장·제작사 가져오기, 국세청 사업자 확인(인증키 필요), 안내 사항을 팬웹에 보이기, 승인된 공연의 회차 시각 고치기 화면(상세 조회가 고친 값을 함께 줘야 한다), 회차 더하기·취소 화면, 회차의 1인 한도·대기 순서 고치기 화면.
- 외부 아티스트 검색: KOPIS에는 인물 검색이 없고, MusicBrainz는 음악 자료이며 시험 호출 넷 가운데 셋이 503이었다(2026-12-22). 소유자 지시대로 직접 입력으로 한다.
- 러닝타임만 고쳐 기존 회차와 어긋나는 것은 막지 않는다 [가정].

## 5. 시험 자리

| ID | 자리 |
| --- | --- |
| WI-01~WI-04·WI-06~WI-10·WI-12~WI-15·WI-18·WI-19와 WI-05·WI-11·WI-17의 화면 몫 | `apps/partner/src/_pages/event-wizard/`의 `*.test.mjs`(node --test). 순수 함수는 값으로, 배선은 기존 `wiring.test.mjs` 방식으로 본다 |
| WI-05 | `apps/partner` proxy 시험. 미리보기 화면 `ui/StepBasic.tsx`의 버튼 문구는 같이 고치되 시험은 두지 않는다 |
| WI-11·WI-15~WI-17·WI-20(서버) | `services/core-svc/test/`와, 저장소가 이미지 수를 바르게 읽는지는 `test-int/` |

기존 시험의 고정 값이 새 규칙과 어긋나면 시험 담당이 그 값만 고치고 까닭을 아래에 적는다.

## 6. 실패 확인

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T07:15+09:00 | 2026-12-22T07:25+09:00 |

## 리뷰

리뷰 담당이 적는다.
