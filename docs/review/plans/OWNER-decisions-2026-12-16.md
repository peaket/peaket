# 작업 계획: OWNER-decisions-2026-12-16 — tar 예외를 새로 두고, 결제 화면 대기 안내를 맞추고, 명단 파일 해시에 비밀 키를 섞는다

- **묶음**: OWNER-decisions-2026-12-16(BAS-010, HOT-250, Q-T36 ⑥, FR-003, POL-004). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현 → 기록, ADR-0372). `Batch-Grade`는 달지 않는다.
- **바탕**: `develop` `98e510ce1`, 작업 가지 `feature/owner-decisions-2026-12-16`, 작업 폴더 `D:/ticketpass/.claude/worktrees/owner-1216`.
- **정본**: ① docs/devops.md §4.4 '조치 기한 판정'(ADR-0259 결정 10), ② docs/planning/03-policies-glossary.md POL-004, docs/design/d5-screen-blueprint.md SCR-011 ④, ③ 새 [ADR-0471](../../adr/0471-keyed-hash-for-sale-eligibility-file.md), docs/security/secrets-and-keys.md '판매 자격 명단 파일 확인 키', docs/features/queue-admission.md Q-T36 ⑥. 이 계획 커밋이 어긋나는 문장을 먼저 고쳤다.
- **말 풀이**: '예외'는 고치지 못한 취약점을 까닭과 만료일을 적어 정한 날까지만 검사에서 넘기는 기록이다. 'SHA-256'은 파일 내용으로 만드는 지문이고 누구나 계산할 수 있다. 'HMAC'은 비밀 키를 섞어 만드는 지문이라 키가 없으면 맞혀 볼 수 없다. 'ExternalSecret'은 AWS 비밀 보관소의 값을 파드(서비스가 도는 단위)에 넣어 주는 배포 설정이다.

## 목표와 비목표

1. `tar@7.5.24` 예외를 소유자 승인대로 2027-01-15까지 다시 둔다. 예외가 없는 새 권고와 만료 다음 날은 여전히 막는다.
2. 결제 화면의 하이브리드 대기 안내가 공연 상세와 같은 글을 보이고, 두 화면이 한 파일을 읽는다.
3. 판매 자격 명단 파일의 키 없는 SHA-256이 DB와 로그에 새로 남지 않는다. 키가 없는 운영 쪽 환경은 시작하지 않는다.

비목표: tar 8로 올리기, 30일 한도 바꾸기, 대기실·고객센터·약관·파트너 위저드의 옛 문구 바꾸기, 사전 셔플·선착순 문구 바꾸기, 명단 올리기의 응답 모양 바꾸기, DB 칸 이름 바꾸기와 마이그레이션, 키 두 개 겹쳐 쓰기, core-svc의 나머지 공통 비밀 배선(F-09-2 몫).

## 지금 모습(2026-12-16 확인)

### 1. tar 예외

- `tools/ci/vuln-exceptions.json`은 **21줄**이고 모두 `tar@7.5.24`, 이슈 81, 만료 2026-12-28이다. 다른 패키지는 없고 권고 ID도 겹치지 않는다. 만든 날은 2026-12-05가 19줄, 2026-12-08이 2줄이다.
- 이슈 #81 본문은 18건이라고 적었다. 그 뒤 `GHSA-9239-v992-p74f`(`d193e2c79`)와 `GHSA-5qxq-cgm8-6j7r`·`GHSA-343g-5v7x-x325`(`52d46757e`)가 같은 이슈로 더해졌다. 까닭과 고치는 길이 셋 다 같아 21줄 모두 이번 승인 범위로 본다.
- 레지스트리를 다시 봤다: `@confluentinc/kafka-javascript` 최신은 1.11.1이고 `tar ^7.5.16`만 받는다.
- 판정 도구는 만든 날이 오늘보다 뒤인 줄(`vuln-deadline.mjs:129`)과 만든 날부터 30일을 넘는 만료일(`:131-132`)을 거절한다. 만료일만 늘리면 2027-01-04·01-07까지가 끝이라, 만든 날을 승인한 날로 다시 적는다.
- 시험 `W4CI5 ⑤`(`vuln-deadline.test.mjs:332`)와 `TAR81 ①` ㉮㉯㉰(`:372`·`:387`·`:396`)가 옛 날짜를 글자로 단언하고, 기준 시각 2026-12-08로 저장소 파일을 읽는다. 만든 날이 2026-12-16이 되면 파서가 '오늘보다 뒤'로 던지므로 이 시험들도 함께 바꾼다.

### 2. 결제 화면 문구

- `apps/web/src/_pages/checkout/model/view.ts:72-85`의 `SORT_NOTICE`는 `{ title, body }`이고 하이브리드가 옛 문구다. 주석은 '공연 상세와 같은 문구'라고 적었지만 2026-12-14에 갈라졌다. 나머지 두 방식은 공연 상세와 글자까지 같다.
- `CheckoutForm.tsx:121-127`은 안내 상자에 `sort.title`과 `sort.body`만 그린다. 배열 꼴 `lines`는 없다.
- `_pages/event-detail/model/content.ts:33-61`은 `steps`(때, 설명) 두 걸음을 더 갖고, `EventDetailPage.tsx:133-147`이 `dl`로 그린다.
- 페이지 조각끼리는 서로 가져오지 못한다(`peaket-web` `layer-direction`, ADR-0329). 두 페이지가 함께 쓰려면 아래 층으로 내려야 한다.
- 번역 문구집 세 개에 새 문구 다섯 개(소개, '오픈 전', '오픈 후', 두 설명)가 이미 있다. 옛 문구의 열쇠는 고객센터(`help/model/faq.ts:24`)가 계속 쓰므로 남는다. 그래서 문구집은 바뀌지 않는다.
- 결제 화면 첫 JS는 2026-12-06에 171.1kB였고 예산은 180kB다(docs/frontend.md §5.8). 늘어나는 글은 압축 뒤 0.5kB 아래로 본다 [추정].

### 3. 명단 파일 해시

- `sale-eligibility-lists.ts:148`이 SHA-256을 만들고, 190행이 DB(`putList`), 204행이 응답, 209행이 보안 로그에 쓴다.
- 저장한 값을 읽는 코드는 없다. DB 역할 가운데 그 칸을 읽지 못하는 것은 팬 경로의 `core_app`뿐이다(`rls.int.test.ts:243`). `core_partner`·`core_ops`·`core_maintenance`는 읽을 수 있다(마이그레이션 `0008` 94·110행, `0012` 18행).
- 응답은 저장하지 않는다. 이 경로에는 멱등 기록이 없고(`partner-sale-eligibility.controller.ts:35-47`) 응답은 `no-store`다. 파트너 화면도 `fileSha256`을 받기만 하고 쓰지 않는다(`apps/partner/src/_pages/sale-policy/model/api.ts:25`).
- DB 칸은 `bytea NOT NULL`이고 길이 32 검사만 있다(`schema.ts:498`·`:522`). HMAC-SHA256도 32바이트라 그대로 들어간다.
- core-svc의 키 읽기 선례는 로그 가명 키다(`packages/platform/src/pseudonym.ts` `loadLogPseudonymizer`: `PEAKET_ENV`로 판정, 모르는 환경은 운영, 정확히 32바이트). `main.ts:164`가 읽어 `media`로 넘긴다(`:388`).
- 배포 값 `deploy/workloads/core-svc/values.yaml`에는 `secretEnvFrom`도 `externalSecret`도 없다. 로컬 데모는 `PEAKET_ENV: local`이라 키가 없어도 뜬다. 스테이징·운영·클라우드 데모의 값 파일은 아직 없다.

## 설계

### 1. tar 예외

21줄 모두 `createdOn` `2026-12-16`, `expiresOn` `2027-01-15`(만든 날 + 30일)로 바꾼다. `reason`은 지금 글 뒤에 ` 2026-12-16에 다시 확인했다: 최신 1.11.1도 tar ^7.5.16만 받는다. 소유자 승인으로 2027-01-15까지 다시 둔다.`를 똑같이 붙인다. 판정 도구는 고치지 않는다.

### 2. 문구 한 원천

- 새 파일 `apps/web/src/shared/config/sort-notice.ts`에 `SortNotice` 타입, `SORT_NOTICE`, `sortNoticeText`를 `content.ts`에서 글자 그대로 옮긴다. `shared`는 조각이 없어 모든 층이 가져올 수 있고, 같은 성격의 `genres.ts`가 이미 여기 있다. `entities/production`에 두지 않는 까닭은 그 공개 파일 `index.ts`가 확장자 없는 가져오기를 써서 `node --test`가 `content.ts`를 바로 읽지 못하게 되기 때문이다.
- 키 타입은 이 파일에 글자로 적는다(`'HYBRID' | 'PREQUEUE_SHUFFLE' | 'FIFO'`). `entities`의 타입을 가져오면 거꾸로 된 의존이다.
- `content.ts`는 `export { SORT_NOTICE, sortNoticeText, type SortNotice } from '../../../shared/config/sort-notice.ts'`로 다시 내보낸다. 공연 상세 화면과 기존 시험 `SORT-HYBRID ①②`는 고치지 않는다.
- `view.ts`는 자기 `SORT_NOTICE`를 지운다. `CheckoutForm.tsx`가 `@/shared/config/sort-notice`에서 가져와 공연 상세와 같은 `dl` 모양으로 `sort.steps`를 그린다. `steps`가 없는 두 방식은 지금과 같은 모양이다.
- 그리는 조각은 화면마다 둔다. 열 줄짜리 하나를 위해 공용 부품을 만들지 않는다.

### 3. 명단 파일 HMAC

| 항목 | 정한 것 |
| --- | --- |
| 값 | `HMAC-SHA256(키, "PEAKET-sale-eligibility-file-v1" ‖ 0x00 ‖ 공연 ID ‖ 0x00 ‖ 파일 바이트)` 32바이트. 공연 ID는 소문자 UUID 글 36자다(ADR-0471 결정 1·5, 시험 리뷰 참고 1에 따른 감독 결정) |
| 키 | 환경 변수 `PEAKET_SALE_ELIGIBILITY_FILE_KEY`, base64나 base64url로 적은 정확히 32바이트 |
| 환경 | `PEAKET_ENV`가 `local`·`ci`일 때만 고정 시험 키 `SHA-256("peaket-local-ci-sale-eligibility-file-key-v1")`를 쓴다. 그 밖(없음·빈 값·모르는 이름 포함)은 시작 실패. 틀린 키는 어디서나 시작 실패이고 오류 글에 받은 값을 싣지 않는다 |
| 포트 | `domain/eligibility-ports.ts`의 `SaleEligibilityFileMac { mac(productionId: string, bytes: Uint8Array): Buffer }`와 표지 `SALE_ELIGIBILITY_FILE_MAC`. 첫 인자는 공연 ID이고 함수가 소문자로 바꿔 섞는다. 공연 ID를 빼고 부르는 꼴(선택 인자·기본값)은 두지 않는다. UUID 모양은 다시 보지 않는다(부르기 전에 소속 확인을 지난 값이다) |
| 구현 | 새 파일 `adapters/sale-eligibility-file-mac.ts`: `SALE_ELIGIBILITY_FILE_KEY_ENV`, `loadSaleEligibilityFileMac(env)`. 키는 `#` 칸의 `KeyObject`로만 둔다. 모듈 `index.ts`로 내보낸다 |
| 조립 | `main.ts`가 로그 가명 키 바로 뒤에서 `loadSaleEligibilityFileMac(process.env)`를 불러 `media.eligibilityFileMac`으로 넘긴다. 시험처럼 넘기지 않으면 모듈은 프로세스마다 무작위 키를 쓴다(`pseudonym`과 같은 꼴). SHA-256으로 돌아가는 길은 없다 |
| 쓰는 곳 | 유스케이스가 `fileMac.mac(q.productionId, bytes)`를 한 번 부른다. 포트는 `SaleEligibilityLists` 생성자의 다섯째 인자다: `(store, directory, copy, pseudonym, fileMac, clock, logger?, metrics?)`. `putList`의 `fileSha256` 칸에 HMAC을 넣고, 보안 로그는 `fileSha256` 칸을 없애고 `fileHmac`(소문자 16진 64자)을 싣는다. 응답 `fileSha256`은 지금의 SHA-256 그대로다 |
| DB | 칸 이름·제약·마이그레이션 변경 없음. core-svc 다음 번호 `0085`를 쓰지 않는다. TypeScript 속성 이름 `fileSha256`도 두고 `schema.ts`·`sale-ports.ts` 주석에 뜻을 적는다 |
| 옛 값 | 고치지 않는다. 다시 올리거나 파기 시각에 없어진다(ADR-0471 결정 7) |
| 교체 | 키 하나만 읽는다. 서비스는 옛 값과 견주지 않으므로 겹치는 기간이 필요 없다 |

배포: `deploy/workloads/core-svc/values.yaml`에 `secretEnvFrom: core-svc-secrets`와 `externalSecret`(켬, `peaket-secrets` ClusterSecretStore, 대상 `core-svc-secrets`, 한 줄 `PEAKET_SALE_ELIGIBILITY_FILE_KEY ← core/sale-eligibility-file-key`)을 더한다. 꼴은 `identity-svc`를 따르고, DB 주소·내부 토큰·로그 가명 키 같은 공통 비밀은 아직 배선되지 않았다고 주석에 적는다. 로컬 데모 오버레이 `deploy/envs/local/demo/core-svc.yaml`은 `externalSecret.enabled: false`로 끈다. 켜 두면 차트가 환경 이름을 요구하며 렌더를 멈춘다. `demo-core` Secret에는 키를 넣지 않는다.

배포 차례: ① 비밀 보관소에 새 값 넣기 ② ExternalSecret 동기화 확인 ③ 새 이미지. 앱만 되돌리면 옛 이미지는 환경 변수를 무시하고 같은 칸에 SHA-256을 쓴다. 동작은 깨지지 않지만 그동안 올린 명단은 옛 값이다.

계약 문장: `docs/api/openapi.yaml`의 `createPartnerSaleEligibilityList` 설명 가운데 '감사 기록은 올린 계정·시각·건수·파일 SHA-256만이다'가 틀리게 된다. 계약 원본은 생성물과 한 커밋이어야 하므로 **구현 담당**이 고치고 생성 세 가지를 돌린다. 칸과 모양은 그대로다.

## 손댈 파일과 맡는 역할

| 파일 | 바꾸는 것 | 역할 |
| --- | --- | --- |
| `docs/` 정본·ADR-0471·이 계획 | 이 커밋 | 계획 |
| `tools/ci/vuln-deadline.test.mjs` | 날짜와 기준 시각, 만료 경계 | 시험 |
| `apps/web/src/shared/config/sort-notice.test.mjs`(새) | 한 원천 | 시험 |
| `apps/web/src/_pages/checkout/model/checkout-sort-notice.test.mjs`(새) | 결제 화면 | 시험 |
| `services/core-svc/test/sale-eligibility-file-mac.test.ts`(새) | 키 읽기와 값 | 시험 |
| `services/core-svc/test/sale-eligibility.http.test.ts`, `services/core-svc/test-int/sale-eligibility.int.test.ts` | 응답·DB·로그의 갈림, 시작 파일 배선 | 시험 |
| `deploy/workloads/test/workloads.test.mjs`, `tools/local/demo-objects.test.mjs` | 배포 값 | 시험 |
| `tools/ci/vuln-exceptions.json` | 21줄 | 구현 |
| `apps/web/src/shared/config/sort-notice.ts`(새), `_pages/event-detail/model/content.ts`, `_pages/checkout/model/view.ts`, `_pages/checkout/ui/CheckoutForm.tsx` | 설계 2 | 구현 |
| `services/core-svc/src/main.ts`, `src/modules/catalog/`의 `adapters/sale-eligibility-file-mac.ts`(새)·`domain/eligibility-ports.ts`·`domain/sale-ports.ts`(주석)·`application/sale-eligibility-lists.ts`·`adapters/db/schema.ts`(주석)·`catalog.module.ts`·`index.ts` | 설계 3 | 구현 |
| `deploy/workloads/core-svc/values.yaml`, `deploy/envs/local/demo/core-svc.yaml` | 새 비밀 | 구현 |
| `docs/api/openapi.yaml`, `packages/contracts/src/gen/`, `packages/api-client/src/gen/`, `deploy/gateways/gw-*.routes.yaml` | 감사 문장 하나와 생성물 | 구현 |
| `docs/lanes/lane2-cleanup.md` HOT-250 해시 줄 닫기, 장부·PROGRESS·요약 | 기록 | 감독 |

## 시험 목록

시험 값은 정본의 글을 옮겨 적고 구현에서 가져오지 않는다. 시험 담당은 `peaket-test-antipatterns`를 먼저 읽는다.

| 번호 | 파일과 시험 이름 | 단언 | 정본 |
| --- | --- | --- | --- |
| T1 | `vuln-deadline.test.mjs` `W4CI5 ⑤`(고침) | 기준 시각 KST 2026-12-16 12:00. 열아홉 건의 이슈 81, 만든 날 `2026-12-16`, 만료일 `2027-01-15`, 사유에 `librdkafka`. 막힘 0, 예외 19. 2027-01-16 00:00에는 `ok`가 거짓 | devops §4.4, ADR-0259 결정 10 |
| T2 | 같은 파일 `TAR81 ① ㉮㉯㉰`(고침) | 같은 기준 시각. `tar@7.5.24` 예외가 스물한 GHSA와 일대일, 만든 날·만료일·사유가 각각 한 가지. 가짜 권고 하나만 막히고 2027-01-16에는 스물두 건 모두 막힘 | 같음 |
| T3 | 같은 파일 `BAS-010 TAR81 ② 다시 둔 예외는 승인한 날부터 꼭 30일이고 마지막 날 끝까지만 넘긴다`(새) | 예외 파일 전체가 21줄이고 패키지가 `tar@7.5.24` 하나. `addDays('2026-12-16', 30)`이 `2027-01-15`. KST 2027-01-15 23:59:59에는 막힘 0, 2027-01-16 00:00:00에는 막힘 21. 사유에 `2026-12-16에 다시 확인` | 같음 |
| T4 | `sort-notice.test.mjs` `FR-003 SORT-HYBRID ③ 공연 상세와 결제 화면은 같은 안내 파일을 읽는다` | `content.ts`의 `SORT_NOTICE`가 `shared/config/sort-notice.ts`의 것과 같은 객체(`assert.equal`). 하이브리드의 소개와 두 걸음이 소유자 글자 그대로. `FIFO`·`PREQUEUE_SHUFFLE`은 `steps`가 없고 본문이 POL-004 글 그대로 | POL-004 |
| T5 | `checkout-sort-notice.test.mjs` `FR-003 SORT-HYBRID ④ 결제 화면은 하이브리드의 두 걸음까지 그린다` | `view.ts`가 `SORT_NOTICE`를 내보내지 않는다. `CheckoutForm.tsx`가 `@/shared/config/sort-notice`에서 가져오고, 안내 상자 안에서 `sort.title`·`sort.body`와 `sort.steps`의 `when`·`text`를 그린다. 결제 폴더의 `.ts`·`.tsx`에 '일찍 들어와도 유리하지 않습니다'가 없다. 앱에 TSX 렌더 시험 틀이 없어 `checkout-seller-notice.test.mjs`처럼 원본 글로 본다 | POL-004, d5 SCR-011 ④ |
| T6 | `sale-eligibility-file-mac.test.ts` `HOT-250 명단 파일 확인 값 ① 용도 글·공연 ID·파일을 0x00으로 이은 HMAC-SHA256이다` | 아래 '고정 기대값' 표의 H1~H3. 같은 파일의 SHA-256과 다르고, 공연 ID나 키를 바꾸면 값이 바뀐다. 공연 ID를 대문자로 주어도 H1과 같다. 키를 base64url로 적어도 같은 값 | ADR-0471 결정 1·5 |
| T7 | 같은 파일 `② 키가 없으면 local·ci만 뜨고 나머지는 시작하지 않는다 [ASVS v5.0.0-16.5.3]` | `demo`·`staging`·`prod`·환경 없음·빈 값·`production`에서 키가 없거나 빈 값이면 `PEAKET_SALE_ELIGIBILITY_FILE_KEY`가 든 오류. `local`·`ci`는 두 번 읽어도 H4이고 SHA-256과 다르다 | ADR-0471 결정 4 |
| T8 | 같은 파일 `③ 틀린 키는 어느 환경에서도 거절하고 키를 드러내지 않는다` | 31·33바이트와 base64가 아닌 글자는 `local`·`prod` 모두 오류이고 오류 글에 받은 값이 없다. 돌려준 객체의 `JSON.stringify`와 `util.inspect`에 키가 없다 | ADR-0471 결정 4, secrets-and-keys 관리 규칙 2 |
| T9 | `sale-eligibility.http.test.ts` `Q-T36 ⑥ …`(고침) | 조립에 시험 키로 만든 `eligibilityFileMac`을 넘긴다. 응답 `fileSha256`은 SHA-256이고 칸 목록은 지금과 같다. 저장한 행은 시험이 `createHmac`으로 그 공연 ID를 넣어 따로 계산한 값이다. 같은 파일을 다른 공연에 올리면 행과 로그의 값이 다르고, 같은 공연에 다시 올리면 같다. `sale_eligibility.uploaded` 줄의 `fileHmac`이 그 값이고 `fileSha256` 칸이 없다. 로그 전체에 SHA-256 글자가 없고 응답에 HMAC 글자가 없다 | Q-T36 ⑥, ADR-0471 결정 1·2·5 |
| T10 | `sale-eligibility.int.test.ts` `Q-T36 ⑥ …`(고침) | 실제 PostgreSQL에서 T9와 같은 것. DB 전체 글 검색에 SHA-256 16진 글자가 없다. 감사 줄 허용 칸에서 `fileSha256`을 빼고 `fileHmac`을 넣는다 | 같음 |
| T11 | 같은 파일 '운영 시작 파일로 띄운 앱…'(고침) | 자식 프로세스에 시험 키를 환경 변수로 주고, 올린 명단 행이 그 키와 공연 ID의 HMAC이다. 자식 프로세스의 출력에 키 글자가 없다. `main.ts`가 키를 실제로 잇는지 여기서만 드러난다 | ADR-0471 결정 3 |
| T12 | `workloads.test.mjs` `HOT-250 core-svc 배포 단위: 명단 파일 확인 키는 ExternalSecret 경로로만 온다 [ASVS v5.0.0-13.3.1]` | `externalSecret.enabled` 참, 대상 이름이 `secretEnvFrom`과 같음(`core-svc-secrets`), `data`에 `PEAKET_SALE_ELIGIBILITY_FILE_KEY → core/sale-eligibility-file-key`, 칸은 `secretKey`·`remoteRef`뿐, `env`에 그 이름 없음. 환경 `staging`으로 렌더한 경로가 `peaket/staging/core/sale-eligibility-file-key` | secrets-and-keys '판매 자격 명단 파일 확인 키' |
| T13 | `demo-objects.test.mjs` `HOT-250 로컬 데모 core-svc는 ExternalSecret 없이 demo-core만 받는다` | 합친 차트 값의 `externalSecret.enabled`가 `false`, `secretEnvFrom`이 `demo-core`, `env.PEAKET_ENV`가 `local`. 차트 값에서 `externalSecret.data`만 남아 있어도 된다 | ADR-0471 결정 4 |
| T14 | `sale-eligibility.int.test.ts` `HOT-250 명단 파일 확인 값 ④ 운영 시작 파일은 키가 없거나 틀리면 뜨지 않는다 [ASVS v5.0.0-16.5.3]`(새, RV1216-01) | `PEAKET_ENV=staging`으로 `dist/main.js`를 띄운다. ㉮ 키 없음 ㉯ 33바이트 키. 둘 다 끝 코드 1이고 출력에 `PEAKET_SALE_ELIGIBILITY_FILE_KEY`가 있다. ㉯의 출력에 준 값이 없다. 다른 설정이 빠져 멈춘 것과 가르려고 변수 이름을 꼭 본다. 앞선 검사를 지날 환경 값은 '리뷰'의 RV1216-01 아래 목록을 쓴다. `main.ts`가 키가 없을 때 `undefined`를 넘기는 틀린 구현에서 실패해야 한다 | ADR-0471 결정 4 |

**고정 기대값**(T6·T7). 파일은 `PK7-42Q9\n`(9바이트)이고 그 SHA-256은 `dcf60dbebe5ea7331b1741048481cf0cf6a030182bbf3b7d1b1e584624a26927`이다. 2026-12-16에 `openssl`로 계산했고 Python `hmac`으로 다시 계산해 같았다.

| 번호 | 키 | 공연 ID | HMAC-SHA256 |
| --- | --- | --- | --- |
| H1 | `0x09` 32번 | `0190f3a1-7c2e-7a00-8000-0000000c0da1` | `6a8eff099734b99dd30994a63b0e52b2d100830ac5e03fcf700651d9b3166484` |
| H2 | `0x09` 32번 | `0190f3a1-7c2e-7a00-8000-0000000c0da2` | `bba4a50b5f81a7ab4655ae41e012130ad0429a04579ccc7fd919477da33b86d9` |
| H3 | `0xFB 0xFF` 16번 | `0190f3a1-7c2e-7a00-8000-0000000c0da1` | `29056d8e78bedf53ea4dddbf90f3679ee4339c0e8df16f907d89d03e8b21dc06` |
| H4 | 고정 시험 키 `01d14b628f203822f9e5d1a031394117759350fe7abc72eb0d88e2a714491436` | `0190f3a1-7c2e-7a00-8000-0000000c0da1` | `10a210cc7ec5765df16b2df3fc344d152a842477ab4fc288a0656af8f4834d27` |

```bash
# 공연 ID는 %s로 넣는다. \0 바로 뒤에 숫자를 적으면 printf가 8진수로 읽어 다른 값이 된다
printf 'PEAKET-sale-eligibility-file-v1\0%s\0PK7-42Q9\n' 0190f3a1-7c2e-7a00-8000-0000000c0da1 | openssl dgst -sha256 -mac HMAC -macopt hexkey:$(printf '09%.0s' $(seq 32))
```

아래 '실패 확인'과 '리뷰'에 적힌 `c4b61996…`·`f98b663a…`·`95f80f9e…`는 공연 ID를 넣기 전의 값이다. 시험 담당이 H1~H4로 바꾸고, 시험 리뷰 담당이 바뀐 시험을 다시 본 뒤 고정한다.

구현 전 실패해야 하는 것: T1~T14 가운데 T13과 T2의 ㉰을 뺀 전부다('실패 확인'에 까닭). T13은 구현 전 차트 기본값이 이미 `false`라 **통과할 수 있다**. 그때는 '실패 확인'에 T12만 구현하고 오버레이를 고치지 않은 임시 트리에서 실패한 결과를 적는다. T6~T8은 모듈이 없어 가져오기부터 실패하므로, 뜻 있는 실패는 SHA-256을 돌려주는 임시 구현으로 한 번 더 본다.

## 실행할 명령

```bash
node --test tools/ci/vuln-deadline.test.mjs
pnpm --filter @peaket/web exec node --test src/shared/config/sort-notice.test.mjs src/_pages/checkout/model/checkout-sort-notice.test.mjs src/_pages/event-detail/model/sort-notice.test.mjs
node --test apps/web/scripts/l10n-phrases.test.mjs
pnpm --filter @peaket/core-svc test test/sale-eligibility-file-mac.test.ts test/sale-eligibility.http.test.ts
pnpm exec turbo run build --filter=@peaket/core-svc^...
pnpm --filter @peaket/core-svc test:integration test-int/sale-eligibility.int.test.ts
node --test deploy/workloads/test/workloads.test.mjs tools/local/demo-objects.test.mjs deploy/policies/test/kyverno-policies.test.mjs
# 계약 문장을 고친 뒤
pnpm --filter @peaket/contracts gen && pnpm --filter @peaket/api-client gen && node tools/ci/gateway-routes.mjs --write
pnpm --filter @peaket/contracts gen:check && pnpm --filter @peaket/api-client gen:check && node tools/ci/gateway-routes.mjs --check
# 마무리
pnpm exec turbo run typecheck test --filter=@peaket/core-svc --filter=@peaket/web --filter=@peaket/contracts --filter=@peaket/api-client
pnpm lint
python -I -X utf8 tools/doc-check/check_all.py
```

통합 시험은 Docker가 있어야 한다. 첫 JS 예산은 CI `web / budgets`의 `CIFIX-WB ②`로 본다. 브라우저 확인은 웹 데모 서버의 `/booking/evt-lumen-1025/checkout?state=입력`을 360·1280 폭과 한국어·영어로 열어 두 걸음이 상자 안에서 줄바꿈되는지 본다.

## 남은 위험

1. **옛 문구가 다섯 자리에 남는다**(범위 밖): 대기실 `apps/web/queue-room/src/copy.ts:11`(같은 글을 대기열의 '순번 안내'도 쓴다), 고객센터 `apps/web/src/_pages/help/model/faq.ts:24`, 이용약관 `apps/web/src/entities/policy-doc/model.ts:340`, 파트너 위저드 미리보기 `apps/partner/src/_pages/event-wizard/model/fixtures.ts:71`, 문서 `docs/features/notify.md`와 d5의 오픈 알림 문안. POL-004는 '같은 표준 문구'를 요구하므로 소유자가 나머지도 바꿀지 정해야 한다. 이용약관은 문안을 바꾸면 고지 절차가 따를 수 있다.
2. **새 문구에 '선착순'이 들어 있다.** POL-004·d2·d4는 하이브리드 공연에 이 말을 쓰지 않는다고 했다. 소유자가 글을 직접 정했으므로 '오픈 후' 걸음 하나를 예외로 적었다. 새 문구에는 '일찍 들어와도 유리하지 않습니다'라는 뜻도 없다. 정책상 괜찮은지는 소유자가 한 번 더 볼 일이다.
3. **core-notify-sender도 같은 `dist/main.js`를 쓴다.** 운영 쪽 환경에서는 이 파드도 새 키를 요구한다. 지금도 DB 주소·로그 가명 키가 배선되지 않아 뜨지 않는 단위이고(값 파일 머리 주석, ADR-0420 남는 것 ①), 쓰지 않는 키를 주지 않으려고 이번에 더하지 않는다. F-09-2가 발송 전용 시작점을 만들거나 공통 비밀을 이을 때 함께 정한다.
4. `core-svc-secrets`에는 이번 키 하나만 들어간다. 첫 스테이징·데모 승격 전에 나머지 공통 비밀을 이어야 core-svc가 뜬다. 전부터 있던 빈틈이다.
5. tar 예외는 조치 기한(높음 30일)을 넘겨 이어진다. 2027-01-15 전에 kafka 모듈이 tar 8을 받지 않으면 같은 결정을 다시 해야 한다. 이슈 #81 본문은 아직 18건·2026-12-28로 적혀 있다. GitHub 댓글은 감독이 소유자 확인을 받아 남긴다.
6. 키를 바꾸거나 잃으면 그 전에 남긴 값과 파일을 견줄 수 없다. 옛 키를 남기는 기간은 secrets-and-keys에 적었고 자동으로 지키는 장치는 없다.
7. `openapi.yaml` 설명 한 문장 때문에 게이트웨이 라우트 다섯 파일의 계약 해시가 바뀐다. 다른 갈래가 계약을 함께 고치면 합친 뒤 생성물을 다시 만들어야 한다(`INTEGRATE-2026-12-16-wave2-ci`가 겪은 일).
8. **`PEAKET_ENV`를 `local`이나 `ci`로 잘못 둔 운영 배포**는 저장소에 공개된 시험 키를 쓴다. 그 값은 SHA-256과 다름없이 대입으로 풀린다(시험 리뷰 참고 3). 시험 키를 쓸 때 경고를 남기는 일은 감독 결정으로 이번에 넣지 않는다. 같은 실수는 내부 토큰 같은 다른 시작 검사도 함께 풀어 버리므로, 배포 값의 환경 이름을 검사하는 쪽(F-09-2)에서 함께 막는 편이 낫다.

## 실패 확인

2026-12-16, 시험 담당. 바탕은 `5eeedd0b6`이다. 실제 DB는 시험이 띄운 PostgreSQL 18이다. 임시 구현은 모두 되돌렸다.

**구현 전 트리**

| 명령 | 결과와 까닭 |
| --- | --- |
| `node --test tools/ci/vuln-deadline.test.mjs` | 14개 가운데 4개 실패(T1, T2의 ㉮㉯, T3). 만든 날이 `2026-12-05`·`2026-12-08`이고 만료일이 `2026-12-28`이다 |
| `apps/web`에서 T4·T5와 기존 `sort-notice.test.mjs` | 4개 가운데 2개 실패. T4는 `sort-notice.ts`가 없고, T5는 `view.ts`에 안내 글 사본이 있다 |
| core-svc 단위 `sale-eligibility-file-mac`·`sale-eligibility.http`·`sale-eligibility-lists` | T6~T8 실패: `loadSaleEligibilityFileMac`이 없다. T9 파일은 앱을 만들 때 같은 까닭으로 멈춰 15개가 돌지 않는다. `sale-eligibility-lists` 2개는 생성자 인자가 달라 실패한다(아래 '계획에 없던 자리') |
| core-svc 통합 `sale-eligibility.int.test.ts` | 앱을 만들 때 같은 까닭으로 멈춰 23개가 돌지 않는다 |
| `node --test deploy/workloads/test/workloads.test.mjs tools/local/demo-objects.test.mjs` | 55개 가운데 1개 실패(T12): `externalSecret` 값이 없다 |

**T9~T11의 뜻 있는 실패**: 키를 읽는 함수만 있고 쓰는 곳은 지금 그대로인 임시 트리에서 다시 봤다. 단위는 18개 가운데 2개, 통합은 23개 가운데 2개(T10, T11)만 실패했고, 까닭은 모두 저장한 행이 HMAC이 아니라 SHA-256이라는 것이다.

**구현 전에 이미 통과하는 시험 둘**

- T2의 ㉰: 계획은 실패한다고 적었지만 통과한다. 옛 예외도 2026-12-16에는 살아 있고 2027-01-16에는 끝나 있어서다. 예외 한 줄을 지우면 그 권고가 막혀 실패한다.
- T13: T12만 구현하고 데모 오버레이를 고치지 않은 트리에서 '데모 core-svc가 ExternalSecret을 만든다'로 실패한다.

**맞는 임시 구현**(설계 그대로)에서는 모두 통과했다: 예외 시험 14개, 웹 9개, 배포 73개(`kyverno-policies` 포함), core-svc 단위 전체 1,697개, 통합 52개(`rls` 포함), core-svc 타입 검사.

**틀린 구현**

| 자리 | 틀린 구현 → 잡은 시험 |
| --- | --- |
| 예외 파일 | 31일, 한 줄만 하루 짧음, 한 줄만 옛 날짜, 사유가 다름, 한 줄 빠짐, 다른 패키지나 다른 권고를 더함 → T1~T3 |
| 안내 글 | 공연 상세가 사본을 가짐, 하이브리드·선착순 글자가 다름 → T4. `view.ts`에 사본이 남음, 걸음을 안 그림, 때나 설명이 빠짐, 주석에만 있음, 상자 밖에 그림, 공연 상세 파일에서 가져옴, 방식을 고정함, 옛 문구가 남음 → T5 |
| 확인 값 | SHA-256, 용도 글이나 0x00이 빠짐, 16바이트로 자름, 큰 버퍼 전체를 셈, 키 글자를 해석하지 않음, `local`이 준 키를 무시함 → T6. 모르는 환경이나 `demo`가 키 없이 뜸, 빈 값을 없는 값으로 안 봄, 무작위 시험 키 → T7. 길이나 글자를 안 봄, 틀린 키를 해시해 씀, 오류에 받은 값을 실음, 키가 드러나는 칸 → T8 |
| 쓰는 곳 | 행이나 로그에 SHA-256, 로그에 둘 다, 로그 칸 이름이 옛것 → T9와 T10. 응답을 HMAC으로 바꿈 → T9. 모듈이 넘긴 키를 안 씀 → T9~T11. `main.ts`가 키를 안 넘기거나 고정 시험 키를 씀 → T11만 |
| 배포 | `env`에 키를 적음, 경로에 환경까지 적음, Secret 이름이 다름, 꺼 둠, 값을 함께 적음, `secretEnvFrom`이 없음 → T12. 데모가 `local`이 아님 → T13 |

유스케이스의 결과에 `fileHmac` 칸을 더한 구현은 잡지 못했다. 계약 응답 스키마가 모르는 칸을 떼어 응답에는 나가지 않으므로 바깥에서 본 동작은 같다.

**계획에 없던 자리**

- `test/sale-eligibility-lists.test.ts`가 `SaleEligibilityLists`를 생성자로 바로 만든다. 구현 담당은 시험을 고칠 수 없으므로 자리를 여기서 정했다. **확인 값 포트는 다섯째 인자다: `(store, directory, copy, pseudonym, fileMac, clock, logger?, metrics?)`.** 타입은 `domain/eligibility-ports.ts`의 `SaleEligibilityFileMac`이다.
- T9 파일에 시험 하나를 더했다: `eligibilityFileMac`을 넘기지 않은 조립도 SHA-256을 저장하거나 로그에 남기지 않는다(설계의 '쓰는 곳'과 '조립' 줄). 모듈 기본값이 SHA-256인 구현은 이 시험만 잡는다.
- T7은 계획보다 한 가지를 더 본다. `local`·`ci`의 값이 설계에 적힌 고정 시험 키로 만든 값과 같은지까지 본다.
- T12의 `staging` 렌더에는 이미지 다이제스트와 `diagnose.bucket`도 준다. 차트가 `local`·`ci` 밖에서 둘을 요구한다.
- 구현 전에는 core-svc 타입 검사가 위 이름들 때문에 실패한다.

**시험 리뷰 반영**(2026-12-16, 바탕 `56b94c460`)

- T6·T7은 H1~H4로, T9~T11은 공연 ID를 넣은 값으로 바꿨다. T9에 '같은 파일도 공연이 다르면 값이 다르고, 같은 공연에 다시 올리면 같다'를, T11에 '자식 출력에 키가 없다(base64url·base64·16진)'를 더했다. T8은 오류에 받은 값의 앞 여덟 글자만 있어도 실패한다(리뷰 참고 4).
- T14를 새로 썼다(RV1216-01). 리뷰가 적은 환경 값에 실제 포트 번호 셋을 더했다. `staging`은 포트 0을 받지 않아, 0이면 키를 보기 전에 다른 까닭으로 멈춘다.
- 구현 전 트리: 단위 세 파일은 5개 실패·16개 건너뜀, 통합은 24개가 모두 돌지 않는다. 까닭은 위 표와 같다.
- 맞는 임시 구현: 단위 세 파일 21개, 통합 24개, 타입 검사가 모두 통과했다.

| 틀린 구현 | 잡은 시험 |
| --- | --- |
| 공연 ID를 뺌, 둘째 0x00을 뺌, 공연 ID를 파일 뒤에 둠, SHA-256 | T6, T7, T9 |
| 공연 ID를 소문자로 안 바꿈 | T6 |
| 공연 ID 대신 파트너 ID를 넘김 | T9, T10, T11 |
| 오류에 받은 값의 앞 여덟 글자를 실음 | T8 |
| `main.ts`가 키가 없으면 `undefined`를 넘김, 오류를 삼킴, 다른 설정을 본 뒤에야 키를 읽음 | T14 |
| `main.ts`가 키를 출력함 | T11 |

PC가 바쁠 때는 `dist/main.js`가 뜨는 데 30초를 넘겨 T11이 시간 초과로 실패한 적이 있다. 한가할 때는 5~7초이고 모두 통과했다. 위 결과는 시간 초과가 섞인 실행을 빼고 다시 돌린 것이다.

**N-1 검사 시험**(D-T8, 감독이 더함): `GITHUB_REF=refs/heads/main node --test tools/ci/migration-check.test.mjs`가 고치기 전 39개 가운데 3개 실패했다(`D-T8 ⑭`·`⑯`, `F092M ①`). 도우미가 `GITHUB_REF`를 물려주지 않게 고친 뒤 모두 통과한다(별도 커밋 `c97a63f93`).

- RV1216-02 반영: T14의 두 경우에 '출력에 `PEAKET_IMAGE_GRPC_URL`이 없다'를 더했다. 맞는 임시 구현에서는 T11과 함께 통과한다.
- 변수 이름을 경고로 남기고 무작위 키로 계속 가는 구현과, 오류를 잡아 글만 남기는 구현은 둘 다 이 단언에서 실패한다.

## 리뷰

2026-12-16, 시험 리뷰 담당(`owner-1216-review`). 대상은 시험 커밋 `0b24ef86d`다.

**판정: 고침 필요 1건(RV1216-01). 아직 고정하지 않는다.** 나머지 시험은 그대로 두고, 아래 시험 하나를 더한 뒤 다시 보고 고정한다.

**확인한 것**

- 시험 목록 T1~T13이 모두 있다. 계획에 없던 시험 하나(`eligibilityFileMac`을 넘기지 않은 조립)도 설계의 '조립' 줄에 맞다.
- HMAC 기대값 셋을 `openssl`로 다시 계산해 모두 같은 값을 얻었다: 키 `0x09` 서른두 번(`c4b61996…`, Python으로도 한 번 더), 키 `FB FF` 열여섯 번(`f98b663a…`), 고정 시험 키(`95f80f9e…`, 키는 `01d14b62…`). 파일의 SHA-256 `dcf60dbe…`도 맞다. T9~T11은 제품 함수가 아니라 `createHmac`으로 기대값을 만든다.
- 구현 전 실패를 다시 봤다. 예외 시험은 14개 가운데 4개, 배포 시험은 55개 가운데 1개(T12), 웹 시험은 4개 가운데 2개, core-svc 단위 세 파일은 5개 실패와 15개 건너뜀으로 '실패 확인' 표와 같다. 통합 시험은 다시 돌리지 않았다.
- 키 없는 SHA-256은 T10이 실제 DB의 모든 표와 로그 전체에서, T9가 로그 전체에서 찾는다. 행만 바꾸거나 로그만 바꾼 구현은 통과하지 못한다.
- 옛 이미지와 함께 도는 전제가 맞다. `file_sha256` 칸과 로그 칸 `fileSha256`을 읽는 제품 코드·대시보드·경보가 없고, 두 값 모두 32바이트라 제약에도 걸리지 않는다. 다만 새 이미지로 바꾸는 동안 옛 파드가 받은 명단은 SHA-256으로 남는다(ADR-0471 결정 7과 같은 처리).
- T12는 `core-svc` 배포 값에서 새 비밀이 빠지거나, 꺼지거나, 다른 Secret을 가리키면 실패한다. 파드가 그 Secret을 받는지까지 렌더 결과로 본다.
- T4는 글이 같은지가 아니라 같은 객체인지 보므로, 사본을 두면 실패한다. T5는 결제 화면이 그 파일을 가져오는지 본다. 둘을 합치면 두 화면이 같은 글을 쓰도록 강제된다.

**고침 필요**

| 번호 | 문제 | 고칠 것 |
| --- | --- | --- |
| RV1216-01 | **운영 쪽 환경에서 키가 없을 때 서비스가 정말 시작하지 않는지 보는 시험이 없다.** T7은 키를 읽는 함수만 직접 부르고, T11은 `local`에서 키를 준 경우만 띄운다. `main.ts`가 `키가 있으면 loadSaleEligibilityFileMac(process.env), 없으면 undefined`로 쓰면 T1~T13이 모두 통과한다. 그때 모듈은 파드마다 다른 무작위 키를 조용히 쓰고, 저장한 값은 나중에 아무 파일과도 견줄 수 없다. ADR-0471 결정 4가 막으려는 일이다. `main.ts`에는 '값이 없으면 `undefined`'인 줄이 여럿 있어 생기기 쉬운 실수다 | `test-int/sale-eligibility.int.test.ts`의 시작 파일 묶음에 시험 하나를 더한다(예: `HOT-250 명단 파일 확인 값 ④ 운영 시작 파일은 키가 없거나 틀리면 뜨지 않는다 [ASVS v5.0.0-16.5.3]`). `PEAKET_ENV=staging`으로 `dist/main.js`를 띄워 ㉮ 키 없음 ㉯ 33바이트 키에서 끝 코드가 1이고, 출력에 `PEAKET_SALE_ELIGIBILITY_FILE_KEY`가 있고, ㉯의 출력에 준 값이 없는지 본다. 끝 코드만 보면 다른 설정이 빠져 멈춘 것과 가를 수 없으므로 이름을 꼭 본다. 틀린 구현(위 조건식)에서 실패하는 것도 확인한다 |

이 시험은 DB 없이 된다. 지금 빌드로 해 보니 아래 값이면 로그 가명 키를 읽는 줄을 지나 다음 검사(`PEAKET_IMAGE_GRPC_URL`)까지 간다. 새 키는 설계대로 그 사이에서 읽으므로 거기서 멈춰야 한다. 주소는 모두 닿지 않는 자리다: `PEAKET_INTERNAL_GRPC_TOKEN`, `PEAKET_INTERNAL_TOKEN`, `PEAKET_LOG_PSEUDONYM_KEY`, `PEAKET_KAFKA_BROKERS`, `PEAKET_KAFKA_AUTH=msk-iam`, `PEAKET_KAFKA_MSK_ROLE_ARN`, `AWS_REGION`, `https`로 시작하는 `PEAKET_SCHEMA_REGISTRY_URL`, DB 주소 다섯, `PEAKET_IDENTITY_GRPC_URL`.

**참고**(고정을 막지 않는다)

1. **ADR-0471 결정 5의 까닭이 정확하지 않다.** 공연 ID를 섞지 않아서 같은 파일은 어느 공연에 올려도 값이 같다. 로그나 DB를 볼 수 있으면서 자기 공연에 명단을 올릴 수 있는 사람은, 짐작한 파일을 올려 남의 공연에 남은 값과 견줄 수 있다. 응답에서 HMAC을 뺀 것(결정 2)으로는 이 길이 막히지 않는다. 두 권한을 함께 가져야 하고 공연마다 시간당 20번 [가정]이라 위험은 작다. 공연 ID를 입력에 넣으면 막히고, 조사할 때 쓸 공연 ID는 이미 행과 로그에 있다. 바꾸려면 시험 값도 바뀌므로 **고정하기 전인 지금** 감독이 정하는 편이 싸다. 그대로 두면 이 한계를 ADR의 '남는 한계'에 적는다.
2. `docs/design/d5-screen-blueprint.md`의 SCR-024 '판매 자격 명단' 글이 아직 감사 로그에 '파일 SHA-256'을 남긴다고 적는다. 계획 커밋이 놓친 자리다. 기록 때 함께 고친다.
3. `PEAKET_ENV`를 실수로 `local`이나 `ci`로 둔 운영 배포는 저장소에 공개된 시험 키를 쓴다. 이때의 값은 SHA-256과 다름없이 대입으로 풀린다. 로그 가명 키는 같은 실수에서 무작위 키를 쓰므로 이쪽이 더 약하다. 시험 키를 쓸 때 경고 한 줄을 남기면 알아차리기 쉽다.
4. T8은 오류 글에 키 **전체**가 있는지만 본다. 앞 몇 글자만 싣는 구현은 통과한다. T9~T11도 로그에서 키 값을 찾지 않는다. RV1216-01을 고칠 때 T11의 자식 프로세스 출력에 키가 없는지 한 줄 더하면 좋다.
5. T5는 원본 글을 읽는 시험이라 `sort`, `SORT_NOTICE[data.sortMode]` 같은 이름과 모양에 묶인다. 앱에 화면을 그려 보는 시험 틀이 없어 받아들인다. 구현 담당은 이 이름을 지킨다. 실제 모양은 '실행할 명령'의 브라우저 확인이 본다.
6. T1~T3은 기준 시각을 2026-12-16으로 못 박고 예외 파일 전체를 21줄로 센다. 그 뒤에 다른 예외를 더하면 시험도 함께 고쳐야 한다. 예외가 슬며시 느는 것을 드러내려는 뜻이라 그대로 둔다.
7. `core-notify-sender`는 같은 시작 파일을 쓰지만 새 키를 받지 않는다. 운영 쪽 환경에서는 이 파드도 뜨지 않는다. '남은 위험' 3에 적힌 대로이고, 이 단위를 처음 배포하기 전에 꼭 정해야 한다.
8. **DB 권한 설명이 사실과 다르다.** ADR-0471 '맥락'과 이 계획의 '지금 모습'은 파트너 역할(`core_partner`)이 `file_sha256` 칸을 읽지 못한다고 적었다. 실제로 못 읽는 것은 팬 경로 역할 `core_app`이다. `core_partner`·`core_ops`·`core_maintenance`는 표 전체를 읽을 수 있다(마이그레이션 `0008` 94·110행, `0012` 18행. `rls.int.test.ts:243`도 팬 경로 시험이다). 결정은 바뀌지 않지만 ADR 글은 바로잡는다.

**다시 보기**(2026-12-16, 같은 세션, 대상 `848b4334d..d2b4e1372`)

**판정: 고침 필요 1건(RV1216-02). 아직 고정하지 않는다.**

- H1~H4를 `openssl`과 Python `hmac`으로 다시 계산했고, 계획 표와 시험 파일의 값이 모두 같다.
- 공연 ID를 넣은 것으로 참고 1이 닫혔다. T6이 공연 ID가 다르면 값이 다르고 대문자로 주어도 같은지를, T9가 저장한 행과 로그에서 같은 것을 본다. 참고 2·4·8도 반영됐다.
- N-1 검사 시험(`c97a63f93`)은 `GITHUB_REF=refs/heads/main`으로 돌려도 39개가 모두 통과한다. `refs/heads/main`일 때의 동작은 743행 시험이 값을 직접 넣어 계속 본다.
- T14는 지금 빌드한 `dist/main.js`의 사본에 네 가지 구현을 끼워 넣고, T14와 같은 종류의 환경 값과 단언으로 봤다. 통합 시험 전체는 다시 돌리지 않았다.

| `main.ts`의 꼴(키 없음) | T14 |
| --- | --- |
| 오류를 던져 멈춘다(맞는 구현) | 통과 |
| 조용히 `undefined`를 넘긴다 | 실패(잡는다) |
| **변수 이름이 든 경고를 남기고 무작위 키로 계속 간다** | **통과(못 잡는다)** |
| **오류를 잡아 글만 남기고 계속 간다**(33바이트 키도 같다) | **통과(못 잡는다)** |

| 번호 | 문제 | 고칠 것 |
| --- | --- | --- |
| RV1216-02 | T14의 환경 값에는 `PEAKET_IMAGE_GRPC_URL`이 없다. 그래서 키 검사를 그냥 지나간 구현도 바로 다음 검사에서 끝 코드 1로 멈추고, 변수 이름은 앞서 남긴 경고 글에 있어 두 단언이 모두 맞는다. '없으면 경고하고 계속'은 `main.ts`가 다른 설정에 이미 쓰는 꼴이라 생기기 쉽다 | 두 경우 모두 출력에 `PEAKET_IMAGE_GRPC_URL`이 **없는지** 보는 단언을 한 줄 더한다. 키 검사를 지나 다음 검사까지 갔다는 표시이기 때문이다. 위의 못 잡은 두 구현에서 실패하는 것을 확인한다 |

**다시 보기 2**(2026-12-16, 같은 세션, 대상 `071c138a9..cbb12132a`): RV1216-01·02가 닫혔다. 앞의 네 구현을 같은 방법으로 다시 띄워 보니, 새 단언이 '경고 뒤 무작위 키'와 '오류를 잡아 글만 남김'을 모두 잡고 맞는 구현은 통과시킨다. **시험을 고정한다.**

## 시험 결과

2026-12-16, 구현 담당. 바탕은 `5d6c19cf9`다. 시험 파일은 고치지 않았다.

| 검사 | 결과 |
| --- | --- |
| `vuln-deadline.test.mjs` | 14개 통과(T1~T3) |
| 웹 안내 글 시험 세 파일, `l10n-phrases.test.mjs` | 4개, 3개 통과(T4·T5) |
| 배포 시험 세 파일(`workloads`·`demo-objects`·`kyverno-policies`) | 73개 통과(T12·T13) |
| core-svc 단위 전체 | 1,698개 통과(T6~T9), 마이그레이션 시험 24개 통과 |
| core-svc 통합 11개 파일: 판매 자격 명단·행 보안·판매 정책·판매 승인·사본·대량 명단과, 시작 파일을 띄우는 나머지 다섯 | 152개 통과(T10·T11·T14) |
| 웹·계약·화면 클라이언트 단위 | 1,576개, 69개, 128개 통과 |
| 타입 검사(core-svc·web·contracts·api-client·ops-svc·partner), `pnpm lint` | 통과 |
| 계약·클라이언트 `gen:check`, `gateway-routes.mjs --check`, `gitops-check.mjs --check` | 통과. 승격 값이 없는 운영 검사 넷은 도구가 건너뛴다 |
| `migration-check.mjs` `check`·`roles`·`n1`, `migration-check.test.mjs` | 통과(39개). 마이그레이션은 더하지 않았다 |
| `check_all.py` | 오류 0 |

- **첫 JS 예산은 재지 않았다.** 계획대로 CI `web / budgets`의 `CIFIX-WB ②`가 본다.
- **결제 화면 미리보기 `?state=입력`은 이 묶음 전부터 500이다.** `entities/payment/browser.ts`가 `'use client'`인데(`ded709c25`, 2026-12-07) 서버에서 그리는 `CheckoutPreview`가 `CheckoutForm`을 거쳐 그 안의 `thirdPartyRows()`를 부른다. 실제 화면 `CheckoutLive`는 브라우저 쪽 부품이라 이 오류가 나는 길이 아니다. 이 묶음에서는 고치지 않았다.
- 화면은 `CheckoutForm.tsx` 첫 줄에 `'use client'`를 잠시 더해 확인하고 되돌렸다. 360·1280 폭, 한국어·영어에서 두 걸음이 안내 상자 안에 들어가고 가로 넘침이 없다. 실제 주문 흐름으로는 확인하지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | owner-1216-plan | claude-opus-5-5 | 2026-12-16T09:57+09:00 | 2026-12-16T10:13+09:00 |
| test | owner-1216-test | claude-opus-5-5 | 2026-12-16T10:13+09:00 | 2026-12-16T11:09+09:00 |
| review | owner-1216-review | claude-opus-5-5 | 2026-12-16T11:12+09:00 | 2026-12-16T11:21+09:00 |
| plan | owner-1216-plan | claude-opus-5-5 | 2026-12-16T11:22+09:00 | 2026-12-16T11:24+09:00 |
| test | owner-1216-test | claude-opus-5-5 | 2026-12-16T11:26+09:00 | 2026-12-16T12:29+09:00 |
| review | owner-1216-review | claude-opus-5-5 | 2026-12-16T12:30+09:00 | 2026-12-16T12:35+09:00 |
| test | owner-1216-test | claude-opus-5-5 | 2026-12-16T12:44+09:00 | 2026-12-16T12:48+09:00 |
| review | owner-1216-review | claude-opus-5-5 | 2026-12-16T12:49+09:00 | 2026-12-16T12:53+09:00 |
| impl | owner-1216-impl | claude-opus-5-5 | 2026-12-16T12:59+09:00 | 2026-12-16T13:18+09:00 |
