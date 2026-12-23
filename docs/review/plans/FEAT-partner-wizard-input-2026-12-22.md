# 기능 계획: FEAT-partner-wizard-input-2026-12-22(공연 등록 입력 정리, SCR-021)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6 4의 1). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: `D:/ticketpass/.claude/worktrees/wizard-input`, 기준 `develop` = `8adf4d536`(2026-12-23 다시 쌓음, 처음은 `e232fa90f`). 소유자 요청 2026-12-22(파트너웹 4·5·6·7·9·12·13번, 추가 요구 '시간 칸 너비'·'아티스트는 직접 입력').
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
| WI-13 | 공연 시작을 넣으면 비어 있는 종료 예정은 시작 + 러닝타임으로, 비어 있는 입장 시작은 시작 60분 전으로 채운다. 사람이 고친 칸은 덮지 않는다. 자동으로 채운 뒤 손대지 않은 칸은 공연 시작·러닝타임이 바뀌면 따라간다. 채우는 때는 공연 시작이나 러닝타임이 바뀔 때뿐이다. 사람이 종료 예정이나 입장 시작을 지운 순간에는 다시 채우지 않는다(날짜·시각 칸은 일부만 지워도 빈 값을 주므로 입력을 방해한다) |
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

시험이 기대하는 나머지 이름과 화면 규약(2026-12-23 시험 담당이 확정). 구현 담당은 이 표와 시험만 보고 만든다. 여기 없는 속성·파일 나눔·상태 꼴은 자유다.

| 파일(`apps/partner/src/_pages/event-wizard/` 기준) | 이름과 꼴 |
| --- | --- |
| `model/round-times.ts` | 위 셋과 `nextTimeBasis(basis: { startsAt: string; runningMinutes: string }, startsAt: string, runningMinutes: string)`(같은 꼴을 돌려준다). 채우기는 화면이 공연 시작이나 러닝타임이 바뀐 때만 부른다 |
| `model/images.ts` | `placePicked(list, kind, picked, makeKey, detailMax = 10): { list, assigned, overflow }`(다섯째 인자는 상세의 상한이고 포스터에는 걸리지 않는다), `normalizeImages(v)`, `runUploads({ …, detailBase? })`. `detailBase`는 올리기 전부터 서버에 있던 상세 장수이고 기본 0이다. `model/image-upload.ts`의 `uploadImages`도 받는다 |
| `model/edit-images.ts`(새) | `detailSlotsLeft(images: { kind }[]): number`(10에서 상세 수를 뺀 값, 0 아래로 내려가지 않음) |
| `model/edit-rounds.ts`(새) | `roundDraftOf(event): RoundDraft`(`key`는 회차 ID), `roundPatch(before, now)`(바뀐 시각 칸만, `+09:00`), `roundLock(event, approved): 'APPROVED' \| 'CANCELLED' \| null`, `validateRoundEdit(before, now, runningMinutes: string, nowMs: number): { field, message }[]`(`field`는 `openAt`·`startsAt`·`entryOpensAt`·`endsAt`), `roundSaveProblemOf(e): { text, reload, field: 'openAt' \| null }` |
| `ui/live/LiveStepBasic.tsx`·`ui/live/LiveStepRounds.tsx`·`ui/live/EditProductionForm.tsx` | 지금의 속성 그대로 |
| `ui/live/EditImages.tsx`(새) | `EditImages({ productionId, images, onUploaded })` |
| `ui/live/EditRoundTimes.tsx`(새) | `EditRoundTimes({ events, runningMinutes: number \| null, approved: boolean, onSaved })` |
| `packages/ds`의 `MediaUploader` | `posterFirst = true`. `false`면 모든 줄이 '상세'이고, '이제 포스터입니다'를 알리지 않으며, 고를 수 있는 장수가 `maxDetail`이다 |
| `apps/partner/src/shared/lib/postcode-document.ts`(새) | `needsNewDocument(openedPath, path)`, `reopenForPostcode(win: Window): boolean`(다시 열면 `true`), `usePostcodeDocument(): void`(붙을 때 `reopenForPostcode(window)`를 부른다) |
| `apps/partner/src/shared/lib/kakao-postcode.ts`(새) | `createKakaoPostcodeLoader(doc, win).embed(el, { onComplete, onClose })`. 싣지 못하면 거절하고 다음에 새로 싣는다 |
| `model/form.ts` | 서버만 거절한 회차 오류의 `field`는 `rounds.<차례>`다. 오류 요약의 링크는 그 회차 머리의 id로 간다 |

화면에서 시험이 찾는 것:

| 어디 | 글자·id·역할 |
| --- | --- |
| 칸 id(지금 그대로) | 등록 `w-title`·`w-venue`·`w-artist`·`w-genre`·`w-age`·`w-run`, 고치기 `e-title`·`e-place`·`e-artists`·`e-aliases`·`e-runningMinutes`, 회차 `r-<차례>-startsAt`·`-endsAt`·`-entryOpensAt`·`-openAt` |
| 공연장 직접 입력 | 버튼 [직접 입력하기]·[주소 찾기]·[목록에서 찾기]. 주소 칸은 `readonly`이고 `aria-label`이나 `placeholder`에 '주소'가 있다. 직접 입력의 이름 칸 id는 공연장 칸 id다 |
| 주소 검색 | 외부 스크립트는 [주소 찾기]를 누른 뒤에만 싣는다. 싣지 못하면 `role="alert"`에 '주소 검색'이 든 까닭과 [다시 시도]를 보인다. 검색을 펼친 뒤 고친 이름도 주소를 고를 때 남아야 한다(펼친 때의 값을 들고 있지 않는다) |
| 아티스트 | 칸 하나(`role="combobox"`, 후보는 `role="option"`)와 [더하기]. 100자까지 적고, 찾기 요청의 `q`는 앞 50자만 보낸다. 방향키로 고른 후보가 있을 때의 Enter는 `artistId`로, 없으면 적은 이름으로 더한다. 더하면 칸이 빈다. 찾기가 실패하면 지금 문구 '찾지 못했습니다…'를 보인다 |
| 러닝타임 | 숫자 아닌 글자가 섞인 글은 통째로 받지 않거나 숫자만 남긴다. 칸 바로 뒤가 '분'이다 |
| 이미지 두 칸(등록·고치기 같음) | 칸마다 `role="group"`이고 이름(`aria-label`이나 `aria-labelledby`)이 '포스터'·'상세 이미지'로 시작한다. 안에 `MediaUploader`가 하나씩 있다. 넘쳐서 놓지 못했으면 상세 칸 안에 지금 문구 '…10장까지 올릴 수 있습니다'를 보인다 |
| 고치기의 이미지 | [이미지 올리기] 하나로 두 칸의 새 이미지를 올린다. 올린 줄은 고르기 목록에서 빠지고 서버 목록에 보인다. 실패한 줄은 까닭을 보이고, 그 칸 안에 실패한 줄마다 [다시 올리기]가 줄 차례대로 있어 그 장만 다시 보낸다. 올린 장은 다시 보내지 않으며, 순서의 기준(`detailBase`)은 묶음을 다 올릴 때까지 처음 값이다. 남은 장수는 서버의 상세와 아직 올리지 못한 줄을 한 번씩만 센다. 대체 텍스트가 비었거나 크기가 맞지 않으면 보내지 않고 까닭을 보인다. 포스터가 있으면 '포스터 바꾸기', 상세는 남은 장수를 '8장'처럼 보인다 |
| 고치기의 회차 | 회차마다 `role="group"`이고 이름이 'N회차'로 시작한다. 시각 칸 넷은 저마다 id가 있고 등록 화면과 차례가 같다. 안에 이름에 '저장'이 든 버튼이 하나 있다. 바꾼 것이 없으면 눌러도 보내지 않는다. 틀린 칸은 `aria-invalid`와 `aria-describedby`로 까닭을 잇는다. 러닝타임은 폼에 적던 값이 아니라 서버 값으로 본다 |
| 회차 저장 뒤 | 공연 상세를 새로 읽되 등록 정보 폼과 다른 회차에 적던 값은 남긴다. 등록 정보 저장의 If-Match는 폼을 처음 읽은 판 그대로다. 412면 `role="alert"`에 까닭과 [다시 불러오기]를 보이고, 누르면 그 회차가 서버 값과 새 판으로 바뀐다 |
| 시각 칸의 너비 | 네 칸을 함께 담은 상자가 줄을 바꾼다(`flex-wrap`이나 `auto-fit`·`auto-fill` 격자). `grid-cols-2`처럼 열 수를 못 박지 않는다. 칸마다 최소 260px 이상을 선언한다 |
| 두 화면으로 가는 링크 | `<a>`다. `next/link`에 변수로 담아 넘기는 것도 안 된다. 판매 승인 화면(`LiveSaleReview`)의 두 링크도 같다. `LiveEditProduction`의 로그인 링크 두 곳은 지금 그대로 `<a>`다 |
| CSP | `proxy.ts`의 `/login`(사람 확인)처럼 두 화면 주소에만 `kakaoPostcode` 변형을 더한다. 두 변형은 섞이지 않는다 |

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
| WI-01~WI-04·WI-06~WI-10·WI-12~WI-15·WI-18·WI-19와 WI-05·WI-11·WI-17의 화면 몫 | `apps/partner/src/_pages/event-wizard/`의 `*.test.mjs`(node --test). 순수 함수는 값으로 본다. 배선은 실제 화면을 열어 누르고, 칸의 값과 임시저장, 서버로 간 요청으로 본다(`ui/input-screen`·`wizard-screen`·`edit-keep-draft`·`postcode-screen`, 도우미는 `ui/wizard.test.screen.mjs`) |
| WI-12(네 폭) | 구현 뒤 감독(plan 담당)이 실제 앱을 브라우저로 열어 768·1024·1280·1440px에서 칸 너비와 넘침을 재고 기록에 적는다. 좁은 폭에서 넘치지 않도록 너비를 고정한 두 열 격자는 쓰지 않는다 |
| WI-05 | `apps/partner` proxy 시험. 미리보기 화면 `ui/StepBasic.tsx`의 버튼 문구는 같이 고치되 시험은 두지 않는다 |
| WI-11·WI-15~WI-17·WI-20(서버) | `services/core-svc/test/`와, 저장소가 이미지 수를 바르게 읽는지는 `test-int/` |

기존 시험의 고정 값이 새 규칙과 어긋나면 시험 담당이 그 값만 고치고 까닭을 아래에 적는다.

## 6. 실패 확인

아직 구현이 없으므로 새 동작의 시험은 실패해야 한다. 2026-12-23에 돌린 결과다.

| 명령(폴더) | 시험 | 실패 | 까닭 |
| --- | --- | --- | --- |
| `node --test`(`apps/partner` 전체) | 1,096 | 89 | 모두 이 묶음의 시험이다. 아직 없는 모듈이나 함수를 가져오는 파일 7개(파일마다 1건으로 센다)와 아직 없는 화면 동작이다. 다른 기능의 시험은 모두 통과했다 |
| `node --test test/media-uploader.test.mjs`(`packages/ds`) | 3 | 2 | `posterFirst`가 없다 |
| `node --test src/pages/sale-review/model/sale-review.test.mjs`(`apps/console-host`) | 8 | 1 | 오픈 시각이 지난 승인의 문구(WI-17)가 없다 |

서버 시험(커밋 `d010c58d6`)은 이번에 고치지도 돌리지도 않았다.

**맞는 구현이 통과하는가.** 저장소 밖 임시 사본에 참고 구현을 써서 이 묶음의 파트너 시험과 ds 시험이 모두 통과하는 것을 보았다. 같은 사본에서 `apps/partner` 전체는 1,129개 가운데 24개가 실패했고, 모두 사본에 복사하지 않은 파일이나 패키지를 쓰는 다른 기능의 시험이다. 참고 구현의 타입 검사와 관제 승인 문구는 확인하지 않았다.

**틀린 구현이 떨어지는가.** 참고 구현을 하나씩 틀리게 바꿔 돌렸다.

| 지적 | 떨어진 틀린 구현 | 잡은 시험 |
| --- | --- | --- |
| RV-01 | 채운 결과를 버림, 러닝타임을 따르지 않음, 되돌린 기준이 빈 값, 고칠 때마다 다시 채움, 기준을 회차 차례로 둠 | WI-13 ⑧·⑫~⑯ |
| RV-02 | 부품·등록 화면·고치기 화면이 저마다 주소를 버림, 펼친 때의 옛 이름을 되살림, 실패를 알리지 않음, 누르기 전에 스크립트를 실음 | WI-03 ⑤~⑦ |
| RV-03 | [더하기]나 Enter가 아무 일도 안 함, 조합 Enter로 더함, 고른 후보를 이름으로 더함, 찾기 실패 뒤 못 더함, 겹친 이름과 21명째를 더함 | WI-06 ③~⑥·⑧ |
| RV-04 | 승인 이력 대신 지금 상태를 봄, 규칙 오류를 무시함, 안 바뀐 칸도 보냄, If-Match를 고정함, 폼의 러닝타임으로 봄 | WI-19 ⑩·⑫~⑮ |
| RV-05 | 줄 차례로 종류를 정함, 포스터를 상세 기준으로 봄, 포스터 칸의 파일이 DETAIL이 됨 | WI-09 ③·⑬~⑮ |
| RV-06 | `usePostcodeDocument`가 비어 있음 | WI-05 ⑬ |
| RV-07 | 숫자 아닌 글이 그대로 들어감 | WI-08 ③ |
| RV-08 | 올린 줄을 남김, 새 목록으로 순서 기준을 다시 셈, 실패한 줄을 모두 다시 보냄, 올린 장을 두 번 셈, 실패 문구가 없음 | WI-18 ⑩·⑪ |
| RV-10 | 260px 칸을 두 열 고정 격자에 둠, 최소 200px | WI-12 ②·③ |
| RV-11 | 오픈 칸을 고칠 때만 오픈을 봄 | WI-19 ⑯ |
| RV-12 | `/edit`로 끝나기만 함, `/events/new`로 시작하기만 함, `/edit` 뒤가 더 있음 | WI-05 ② |
| RV-13 | 이름 칸이 50자까지임, 100자를 그대로 찾음 | WI-06 ⑦ |
| RV-14 | 회차 하나를 저장하면 모든 회차를 새 값으로 바꿈 | WI-19 ⑪ |
| RV-15 | 주소를 변수에 담아 `next/link`로 넘김(공연 개요, 판매 승인) | WI-05 ⑫·⑰ |

RV-08의 네 가지(실패한 줄을 모두 다시 보냄 말고)는 WI-18 ⑩을 '두 장 실패'로 넓히기 전의 시험으로 돌렸다. 넓힌 뒤에는 맞는 구현이 통과하는 것과 '모두 다시 보냄'이 떨어지는 것을 다시 보았다.

RV-09는 §2의 두 표와 이 절, 담당 표로 채웠다.

**바꾼 기존 시험과 까닭.**

- 이 묶음 전에 있던 시험(처음 시험 커밋에서 바꿈)
  - `form.test.mjs` 'd5 §6.4 서버 판정…': 서버만 거절한 회차 오류의 자리가 오픈 칸에서 회차 머리로 바뀐다(WI-15).
  - `images.test.mjs`·`image-upload.test.mjs`: 이미지 줄에 종류가 생기고 상한을 종류마다 센다(WI-09).
  - `edit-live-wiring.test.mjs` ⑬: 이 화면이 이미지와 회차 시각을 고치게 된다(ADR-0507 결정 4). 좌석맵·판매 정책을 저장하지 않는다는 단언은 남겼다.
- 이 묶음의 시험(2026-12-23에 바꿈)
  - `round-times.test.mjs`의 `type()`: 공연 시작이나 러닝타임을 넣은 단계에서만 채운다(WI-13).
  - `edit-keep-draft.test.mjs`: 부품이 받은 속성을 보던 것을 실제 화면을 누르고 보낸 요청을 보는 것으로 다시 썼다.
  - 소스 글자나 선언만 보던 검사 여덟 개(WI-03 ④, WI-05 ⑬, WI-06 ②, WI-09 ③, WI-12 ②, WI-13 ⑧, WI-18 ⑧_WI-19 ⑩, WI-05 ⑫의 일부)를 누르는 시험으로 바꾸거나 넓혔다.
  - `proxy.test.mjs`: `/login`은 최신 `develop`에서 사람 확인 출처를 따로 열어(ADR-0519) '다른 화면과 같다' 목록에서 뺐다. 대신 두 권한이 섞이지 않는지 본다(WI-05 ⑮).
  - `ui/render.test.resolve.mjs`를 지우고 공용 `shared/lib/render.test.resolve.mjs`를 쓴다(하는 일이 같다).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T07:15+09:00 | 2026-12-22T07:25+09:00 |
| test | a66a90178506d0030 | claude-opus-5-6 | 2026-12-22T07:20+09:00 | 2026-12-22T07:52+09:00 |
| test | a9efbe06020de6ed3 | claude-opus-5-6 | 2026-12-22T07:20+09:00 | 2026-12-22T08:02+09:00 |
| plan | ec035e1d-dfeb-42ae-bc1f-55bf3899efba | claude-opus-5-6 | 2026-12-23T10:15+09:00 | |
| test | a797e0fab484f5c63 | claude-opus-5-6 | 2026-12-23T10:08+09:00 | 2026-12-23T10:50+09:00 |

## 리뷰

### 시험 리뷰: FEAT-partner-wizard-input-2026-12-22, 화면 몫 (대상 커밋 bd84578b5)

#### 판정: 고정 안 함

막음 5건, 중간 5건, 낮음 5건이다.

- **순수 함수 시험은 튼튼하다.** 시각 경계, 자동 채움, 옛 임시저장, 다시 열기, +09:00을 틀리게 바꾸면 모두 잡혔다.
- **화면 배선은 거의 비어 있다.** 계산한 값이 실제 칸과 요청에 닿는지를 보지 않는다. 주소 찾기, 아티스트 더하기, 자동 채움이 아무 일도 하지 않아도 전부 초록이다.
- **맞는 구현이 통과할 수 없는 모순은 없었다.** 저장소 밖 사본에 참고 구현을 써서 이 기능과 관련된 시험(event-wizard의 model·ui, proxy, 주소 검색 둘)과 ds 시험이 모두 통과하는 것을 확인했다.

고치는 방법은 대부분 같다. `edit-keep-draft.test.mjs`에 이미 있는 훅 실행부로 부품을 부르고, 받은 알림 함수(`update`, `onChange`, `onClick`)를 눌러 결과를 본다. 새 도구는 필요 없다.

#### 지적

아래 '통과함'은 사본에서 그 틀린 구현을 넣고 시험이 초록인 것을 본 결과다.

##### 막음

**RV-01 자동 채움이 위저드에 이어졌는지 보지 않는다 (WI-13)**
- 자리: `input-render.test.mjs` WI-13 ⑧. 함수 이름이 소스에 있는지만 본다.
- 통과함:
  - `fillRoundTimes`의 결과를 버린다.
  - 1단계에서 러닝타임을 바꿔도 회차가 따라가지 않는다.
  - 되돌린 임시저장의 기준을 빈 값으로 둔다.
- 고칠 방법: LiveWizard를 훅 실행부로 불러 자식이 받은 `update`를 부른다. 볼 것은 셋이다.
  - 공연 시작을 넣으면 `draft.rounds`의 종료 예정과 입장 시작이 찬다.
  - 1단계 러닝타임을 바꾸면 손대지 않은 종료 예정만 따라간다.
  - 임시저장을 되돌린 뒤에도 따라간다.
- 함께 정할 것: 사람이 종료 예정을 지웠을 때 바로 다시 채우는 구현도 통과한다. 날짜·시각 칸은 일부만 지워도 빈 값을 주므로 입력을 방해할 수 있다. WI-13의 '공연 시작을 넣으면'대로 시작·러닝타임이 바뀔 때만 채운다고 못 박기를 권한다. `round-times.test.mjs`의 `type()`은 단계마다 채우므로 함께 맞춘다.

**RV-02 고른 주소가 칸에 들어가는지 보지 않는다 (WI-03)**
- 자리: `input-render.test.mjs` WI-03 ③·④. 읽기 전용 표시와 `.embed(`, '다시 시도' 글자만 본다.
- 통과함: 등록 화면, 고치기 화면, `AddressSearch` 각각에서 고른 주소를 버렸다. 주소를 손으로 칠 수도 없으니 직접 입력이 통째로 막힌다.
- 이 배선은 파일 머리의 '화면 검사 몫' 목록에도 없다.
- 고칠 방법: 검색 실행기만 가짜로 두고 [주소 찾기] → `onComplete` → 두 화면의 `place.address`가 바뀌고 이름은 남는지 본다. 거절되면 '다시 시도'가 보이고 다른 값이 남는지도 본다.

**RV-03 아티스트 직접 입력이 되는지 보지 않는다 (WI-06, 사용자 요구)**
- 자리: WI-06 ①·②. 칸 수, 버튼 유무, `isComposing` 글자만 본다.
- 통과함: [더하기]가 아무 일도 하지 않는다. Enter로 더해지지 않는다.
- 파일 머리는 화면 검사 몫이라고 적었지만, 계획 §5는 WI-06을 이 시험들에 두었고 화면 검사 담당·자리가 어디에도 없다.
- 고칠 방법: 두 화면에서 다음을 본다.
  - 글을 넣고 Enter 또는 [더하기] → `artists`에 `{ name }`이 더해진다.
  - 한글 조합 중 Enter → 더하지 않는다.
  - 고른 후보가 있을 때 Enter → `artistId`로 들어간다.
  - 후보 찾기가 실패한 뒤에도 더해진다.
  - 겹친 이름과 20명 상한을 지킨다.

**RV-04 회차 시각 저장과 승인 잠금의 배선이 비어 있다 (WI-19)**
- 자리: `edit-media-render.test.mjs` ⑩, `edit-keep-draft.test.mjs`
- 통과함:
  - 승인 이력 대신 `saleReview === 'APPROVED'`를 넘긴다. 재승인 대기·변경 반려 공연의 회차가 고칠 수 있게 열린다.
  - 규칙 오류가 있어도 저장을 보낸다.
  - 바뀌지 않은 칸까지 모두 보낸다.
  - 회차 판이 아닌 고정된 판을 If-Match로 보낸다.
- 고칠 방법:
  - `hasApprovalHistory: true, saleReview: 'SUBMITTED'`일 때 `EditRoundTimes`가 받은 `approved`가 참인지, `runningMinutes`가 서버 값인지 본다.
  - `EditRoundTimes`에서 칸을 바꾸고 저장을 눌러 `updatePartnerEvent`가 받은 회차 ID·본문·`ifMatch`를 본다.
  - 규칙을 어긴 값이면 부르지 않는지 본다.

**RV-05 [다음]·[등록]의 이미지 검사가 첫 줄을 포스터로 봐도 통과한다 (WI-09·WI-10)**
- 자리: `input-render.test.mjs` WI-09 ①, 제품 코드 `ui/live/image-files.ts`의 `fileState`
- 지금 `fileState`는 줄 차례로 종류를 정한다. 이 방식이 남아도 통과한다. 상세만 고른 사람은 포스터 크기 오류로 다음 단계에 못 간다.
- 함께 통과함:
  - 포스터 줄을 상세 기준으로 검사한다.
  - 포스터 칸에서 고른 파일이 DETAIL로 들어간다.
- 고칠 방법:
  - `fileState`를 직접 불러 [상세 1200×800, 포스터 800×1000]은 문제없음, 포스터 1200×800은 포스터 문구인지 본다.
  - 그린 화면에서도 가로형 포스터가 오류로 보이는지 본다.
  - 두 칸의 `onPick`이 저마다 그 종류의 줄을 만드는지 본다.

##### 중간

**RV-06 `usePostcodeDocument`가 비어 있어도 통과한다 (WI-05)**
- 자리: `postcode-links.test.mjs` ⑬. 부르는 곳의 이름만 본다.
- 뒤로 가기나 로그인 뒤 이동으로 들어오면 주소 검색이 막힌 채가 된다.
- 고칠 방법: 훅 실행부에서 처음 연 주소를 `/events`로 두고, 두 화면이 붙을 때 `reload`가 한 번 불리는지 본다.

**RV-07 러닝타임 칸에 글자가 들어가도 통과한다 (WI-08)**
- 자리: WI-08 ①. `inputmode="numeric"`은 자판 힌트일 뿐 글자를 막지 않는다. 참고 구현은 지금의 글자 칸에 '분'만 붙이고 통과했다.
- 고칠 방법: 두 화면의 `onChange`에 '12a'나 '두 시간'을 넣어 숫자 아닌 글이 값이 되지 않는지 본다.

**RV-08 `EditImages`의 올린 뒤 처리를 보지 않는다 (WI-18)**
- 참고 구현은 올린 줄을 지우지 않아 다시 누르면 같은 이미지가 또 올라가고, 실패 문구와 [다시 올리기]도 없다. 그래도 전부 통과했다.
- `onUploaded` 뒤 새 목록으로 `detailBase`를 다시 계산하면 이미 올린 줄을 두 번 센다. 그러면 다시 올린 장의 순서가 어긋난다.
- 고칠 방법: 훅 실행부로 a 실패·b 성공 → 새 목록 → 다시 올리기를 돌린다. 보낸 `order`, 중복 전송 없음, 실패 문구, 남은 장수를 본다.

**RV-09 계획 파일에 빈 기록이 있다**
- 73f9b130f에서도 §6 '실패 확인'이 비어 있고, 담당 표에 시험 줄이 없으며, 바꾼 기존 시험의 까닭도 없다. §5와 architecture §8.6이 요구한다.
- 시험이 정한 공개 이름도 계획에 없다: `posterFirst`, `detailSlotsLeft`, `detailBase`, `placePicked`의 다섯째 인자, `edit-rounds.ts`의 함수들, `EditImages`·`EditRoundTimes`의 속성, `reopenForPostcode`·`usePostcodeDocument`.
- 고칠 방법: 고정 전에 §2와 §6에 적는다.

**RV-10 시각 칸이 잘리지 않는지 볼 자리가 없다 (WI-12, 사용자 요구)**
- 시험은 최소 너비 선언만 본다. 스스로 그렇게 밝힌 것은 옳다. 다만 칸 너비 260px을 두 열 고정 격자 안에 둔 구현도 통과한다. 좁은 폭에서는 넘칠 수 있다.
- 고칠 방법: 768·1024·1280·1440px 확인을 누가 어디서 하는지 계획 §5에 적는다. Playwright로 칸 너비와 넘침을 재는 방법을 권한다.
- 참고: 지금 ds 스타일과 한국어 Chromium으로 재 보니 230px은 겨우 맞고 200px은 잘린다. 260px 기준 자체는 충분하다.

##### 낮음

- **RV-11** `edit-rounds.test.mjs`: 공연 시작을 앞당겨 그대로 둔 오픈이 판매 종료 뒤가 되는 경우가 없다. 이 검사를 빼도 통과한다. 서버가 막지만 화면은 칸을 짚지 못한다. 예: 시작 12-11 19:00, 오픈 12-10 20:00이면 `openAt` 오류.
- **RV-12** `proxy.test.mjs`: 주소가 `/edit`로 끝나거나 `/events/new`로 시작하기만 해도 권한을 주는 구현이 통과한다. `/products/p1/edit`, `/events/new/x`, `/events/{id}/edit/x`를 `OTHERS`에 더한다.
- **RV-13** 아티스트 이름 길이: `NameSearch`의 상한은 50자이고 지금 새 이름 칸은 100자다. 그 부품을 그대로 쓰면 51~100자 이름을 못 적는데도 통과한다. 두 화면의 칸이 100자까지 받는지 본다.
- **RV-14** `edit-keep-draft.test.mjs`: 회차 하나를 저장할 때 다른 회차의 저장하지 않은 시각이 남는지는 보지 않는다. 회차 둘로 한 경우를 더한다.
- **RV-15** `postcode-links.test.mjs` ⑫: `<Link href={routes…}>` 꼴만 찾는다. 변수에 담은 주소는 놓친다. 붙을 때 다시 여는 안전망이 있어 RV-06을 고치면 영향이 작다.

#### 물어본 다섯 가지

1. **빠짐과 까닭**: 순수 함수 몫(WI-07, 09, 13~17)은 맞는 까닭으로 시험된다. WI-03·06·08·13·18·19의 배선은 위와 같이 빈다. 소스 글자 검사 몇은 구현 꼴에 묶이지만 맞는 구현을 막지는 않았다.
2. **틀린 구현이 잡힌 곳**
   - 입장 시작·종료 예정의 등호 경계, 지금과 같은 오픈
   - 사람이 고친 칸 덮기, 기기 시간대로 세기
   - 옛 임시저장을 모두 상세로 읽기
   - 다시 열기의 무한 되풀이, 되풀이 표시를 지우지 않기
   - 새로 읽을 때 폼 지우기, 새 ETag 쓰기
   - `+09:00` 대신 `Z`로 보내기, 바뀐 칸만 보내는 함수의 고장
   - 이미 있는 장수를 빼먹은 `order`
3. **기존 시험 변경**: 정당하다.
   - `form`의 회차 오류 자리는 문구까지 단언해 더 강해졌다.
   - `images`·`image-upload`는 새 규칙을 따른 것이고 상한·순서 단언이 남아 있다.
   - ⑬에서 회차·이미지 금지를 푼 것은 ADR-0507 결정 4와 맞고, 좌석맵·판매 정책 금지는 남아 있다.
4. **모순**: 없음.
5. **설계**: 요구를 이룰 수 있다. 로그인으로 넘겨진 문서는 Chromium·Firefox·WebKit 모두 이동 기록이 `/login`이라, '처음 연 주소'로 가르는 방식이 로그인 뒤 이동에도 맞는다. 이미지나 회차 저장은 공연의 판을 올리지 않으므로 처음 읽은 판을 지키는 단언도 맞다.

#### 돌린 것

| 명령 | 결과 |
| --- | --- |
| `apps/partner`에서 `node --test` (작업 폴더) | 491개, 통과 439, 실패 52. 아직 없는 모듈 7파일과 새 동작이다 |
| `packages/ds` `media-uploader.test.mjs` | 3개 중 실패 2 |
| `apps/console-host` `sale-review.test.mjs` | 5개 중 실패 1 |
| 사본 + 참고 구현 | 이 기능의 파트너 시험과 ds 3개 통과. 남은 실패는 사본에 복사하지 않은 파일(좌석맵 골든 등)을 쓰는 다른 기능의 시험이다 |
| 변이 | 배선 쪽은 대부분 통과했고 순수 함수 쪽은 대부분 잡혔다. 지적에 쓴 것은 위 '통과함'에 적었다 |

저장소 파일은 고치지 않았고 커밋하지 않았다.

#### 확인하지 못한 것

- 실제 카카오 검색이 파트너 CSP 아래 화면 안에서 열리는지
- 실제 앱의 네 폭에서 시각 칸이 잘리지 않는지. 칸 하나만 따로 그려 쟀다
- 관제 승인 문구(WI-17 화면 ②)는 참고 구현을 만들지 않아 실패하는 것만 봤다
- 참고 구현의 타입 검사와 `pnpm lint`
- 서버 시험은 이번 대상이 아니라 보지 않았다
