# 브라우저 확인: F-07-11 T2 신고 누리집·통보 차단/복구·중복 글 자동 차단

- 날짜: 2026-12-02(KST 저녁)
- 무대: 데모 kind `lane4-demo`, 게이트웨이 포트 19441~19445(팬 19441, 관제 19444)
- 가지·커밋: `merge/freeze-all`, `5d950fbf7`. 첫 확인 중 제품 코드·계약·배포 설정은 고치지 않았다. **같은 날 저녁 `HttpReviewCaseSink`·ops 받는 종류를 고쳐 'T2 보완 확인'에서 다시 봤다**(그 변경은 이 문서를 쓴 뒤 커밋).
- 계정:
  - 팬: `jimin`(표시 이름 지민, `demoAuth('fan','jimin')`)
  - 관제 조치: commander `sujin`(수진, `demoAuth('admin','sujin')`)
  - 읽기 전용: cs_lead `jun`(준), viewer `seoyeon`(서연)
- 결과: **T2 보완 통과**. 후기 신고 제출(201)·중복 신고 거절(409), 통보 등록(201)·노출 차단(200)·철회 복구(200), 같은 내용 자동 숨김(HIDDEN·`SAME_CONTENT`), 팬 화면의 가려짐·복구, CS 요약 가림과 403은 실제 화면과 API로 확인했다. 첫 확인에서 **팬이 보낸 신고가 관제 CS 처리함에 생기지 않던 결함**은 `HttpReviewCaseSink`와 ops-svc 받는 종류·기한을 넣어 고쳤고, 같은 날 다시 신고해 CS 목록·상세에 건과 후기 본문이 보이는 것을 확인했다(아래 'T2 보완 확인'). S1 티켓·주문 픽스처는 없어 후기 2건을 데모 DB에 직접 넣었다. 공연·사용자 신고 화면·API는 없다.
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless 156.0.8078.4, 1280×1000·1440×1000, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.

## 읽은 정본

- `docs/review/plans/F-07-11.md`(계획·수용 기준 AC-01~AC-13), `docs/BUILD_ORDER.md` F-07-11 줄.
- `docs/security/asvs/catalog-review.md`(1.3.3·2.2.3·2.3.2·2.3.3·2.4.1), `docs/planning/03-policies-glossary.md` POL-024·POL-025·POL-044, `docs/features/control-tower.md` §9·C-T22, `docs/design/d5-screen-blueprint.md` §5.14·§5.16·§7.5, `docs/data.md` §2 `content_report`·`takedown_notice`·`takedown_notice_action`·`review_hidden_fingerprint`, `docs/api/openapi.yaml` `/v1/ops/compliance/notices*`·`/v1/reviews/{reviewId}/reports`.
- 지시서가 가리킨 기능 문서(`catalog-review`)는 이 저장소에 **없다**(계획 §8 '정본 자리 확인'과 같다). 위 정본으로 대신했다.

## 준비(실행한 명령)

1. 데모 인증: `node tools/local/demo-auth.mjs fan jimin`, `... admin sujin`, `... admin jun`, `... admin seoyeon`에 해당하는 `demoAuth`를 확인 스크립트에서 불렀다. 반환 쿠키를 Playwright 문맥에 넣었다.
2. 게이트웨이 머리: gw-ops의 `requireOriginVerify` 때문에 모든 `*.peaket.example` 요청에 `x-peaket-origin-verify`(무대 계약 값)와 `cloudfront-viewer-address: 127.0.0.1:443`을 붙였다. 브라우저가 직접 보낼 수 없는 머리라 `context.route`에서 더했다(사전 요청 포함).
3. 후기 픽스처: 데모 core DB의 `review`가 0건이고 이 회차(`01a235e7-5bea-7add-9abe-714967936e81`, LUMEN 콘서트 2026 서울 12/3 23:37)에 예매·티켓이 없어, 데모 DB에만 후기 2건을 넣었다. 코드·계약이 아니다.
   - A: `01900000-0000-7000-8000-0000000000a1`, 작성자 표시 `하늘`, 별점 5, 본문 `S1석 음향이 좋았어요. 다음 공연도 기대됩니다.`
   - B: `01900000-0000-7000-8000-0000000000a2`, 작성자 표시 `도윤`, 별점 4, 본문 `무대 연출이 인상적이었습니다.`
   - 본문 지문은 core `contentFingerprint` 규칙(NFC → NFKC → 문장부호·공백·제어 문자 제거 → 소문자 → SHA-256)으로 계산해 넣었다. A의 지문은 `7199d0c0…1765cd`다.
   - `basis_order_id`는 합성 UUID다. **실제 S1 티켓·주문과 이어지지 않았다.**
4. 동시 세션: 같은 무대에 다른 세션이 만든 후기 `f0710000…0001`(지민 계정, 본문 `T2 …`)·`…0002`(새** 계정)와 CS 건 `…00c1`·`…00c2`가 있었다. 내가 만든 것이 아니며 건드리지 않았다. 아래 화면·수치에는 이 픽스처가 함께 보인다.
5. 화면 확인은 저장소에 들어가지 않는 임시 Playwright 스크립트로 했다. DB 대조는 `kubectl --kubeconfig .cache/peaket-tools/kubeconfig-lane4-demo -n purchase exec demo-postgres-… -- psql -U postgres -d peaket_demo_core|peaket_demo_ops`로 했다.

## 단계와 결과

| # | 단계 | 결과 | 근거 |
| --- | --- | --- | --- |
| 1 | 팬 후기 목록·신고 폼 | 통과 | `https://www.peaket.example:19441/events/{eventId}?reviews=all`에서 후기 카드의 [신고]를 눌렀다. 신고 모달에 사유 8종·자세한 내용(선택)·[신고 보내기]가 보였다. |
| 2 | 후기 신고 제출 | 통과 | 사유 `광고·도배`, 본문 `S1석 후기와 무관한 광고 문구가 반복됩니다. 브라우저 확인용입니다.`로 제출. `POST /v1/reviews/01900000-0000-7000-8000-0000000000a1/reports` → **201** `{"reportId":"01a2364d-d7a9-7201-8dcd-c244a414e77c"}`. 확인 모달 [신고합니다] 뒤 화면에 `신고를 접수했습니다. 검토 결과는 알림으로 알려 드립니다.`가 떴고, 그 후기 카드는 비활성 `신고함`·`이미 신고한 후기입니다`로 바뀌었다. |
| 3 | 같은 후기 중복 신고 | 통과(거절) | 같은 대상에 다시 제출 → **409** `https://peaket.example/problems/already-reported`(`이미 신고한 후기입니다`). 화면에도 같은 글이 떴고(토스트, DOM 글자 확인) 카드는 `신고함` 그대로였다. `content_report` 행은 대상 A에 1건만 생겼다. 신고만으로 후기는 가려지지 않았다(불법 촬영물 신고가 아니므로). '하나로 모으기'는 CS 건 자체가 생기지 않아 확인할 수 없었다(막힌 곳 1). |
| 4 | 통보 등록 | 통과 | 관제 `/compliance?tab=requests`에서 [통보·자료 요청 등록] → 기관 `한국콘텐츠진흥원(브라우저 확인)`, 접수 시각 2026-12-02 19:30 KST, 기한 `H24`, 게시물 A, 요약 입력. `POST /v1/ops/compliance/notices` → **201** `{"noticeId":"01a2364e-8b16-752f-a233-01956ea7819a","dueAt":"2026-12-03T10:30:00.000Z"}`, `Location: /v1/ops/compliance/notices/01a2364e-8b16-752f-a233-01956ea7819a`. 화면 `통보를 등록했습니다. 법정 처리 기한 타이머가 시작됐습니다.` `dueAt`은 접수 시각 + 24시간이다. |
| 5 | 통보 노출 차단 | 통과 | 상세에서 사유 `브라우저 확인: 통보에 따른 노출 차단`을 넣고 [노출 차단]. `POST …/takedown` → **200** `{"noticeId":"01a2364e-…","status":"TAKEN_DOWN","reason":"브라우저 확인: 통보에 따른 노출 차단","takenDownAt":"2026-12-02T10:30:51.561Z"}`. 화면 `노출을 차단했습니다. 결과 회신 기록에 남깁니다.`, 상태 `노출 차단`. |
| 6 | 차단 뒤 팬 화면 | 통과 | 같은 회차를 팬으로 다시 열면 후기 수가 4→3으로 줄고 `하늘` 후기가 사라졌다. DB에서 A는 `HIDDEN`, `takedown_action`에 `NOTICE`·같은 지문이 생겼다. |
| 7 | 통보 철회·복구 | 통과 | 상세에서 사유 `브라우저 확인: 통보 철회에 따른 복구`를 넣고 [통보 철회로 복원하기]. `POST …/withdrawal` → **200** `{"status":"WITHDRAWN","withdrawnAt":"2026-12-02T10:32:39.722Z"}`. 화면 `통보 철회로 노출을 되살렸습니다.`, 상태 `철회`. 팬 화면은 다시 4건이 되고 `하늘` 후기가 돌아왔다. |
| 8 | 같은 내용 자동 숨김 | 통과(고치기 경로) | 도윤으로 로그인해 자기 후기 B를 열고 본문을 A와 같은 `S1석 음향이 좋았어요. 다음 공연도 기대됩니다.`로 고쳤다. `PATCH /v1/reviews/01900000-…a2` → **200**, 응답 `status: "HIDDEN"`. DB에 `SAME_CONTENT` 조치와 같은 지문이 생겼다. 통보 철회 뒤 A·B 모두 `VISIBLE`이 됐다. |
| 9 | 조치 결과서(내부) | 통과 | core-svc 안에서 `GET /internal/v1/reviews/notice-takedowns/{noticeId}` → 토큰 없이 **401**, `x-peaket-internal-token` 있으면 **200** `counts: {notice:1, sameContent:1, restored:2, activeSameContent:0}`, 두 후기의 `restoredAt`이 같은 시각이다. |
| 10 | CS·viewer 권한 | 통과 | cs_lead `jun`의 목록·상세는 **200** `view: SUMMARY`이고 `receivedAt`·`reviewIds`·`summary`·`documents`가 없었다. 화면에 `요약` 배지와 `건 요약만 보이는 역할입니다. 대상자·원문·문서는 표시하지 않습니다.` [노출 차단]·[통보 철회로 복원하기]는 비활성. 같은 통보에 CS가 직접 POST하면 **403**. viewer `seoyeon`의 목록은 **403**이고 화면에 `viewer는 통보·자료 요청을 볼 수 없습니다…`가 보였다. |
| 11 | 실패·빈 상태 | 통과 | 처음 통보 탭은 `0건`·`조건에 맞는 건이 없습니다.`였다. 철회한 통보에 다시 차단/철회를 보내면 **409** `compliance-notice-conflict`, `Idempotency-Key`가 UUID v4가 아니면 **400** `idempotency-key-invalid`였다. 목록·상세 응답은 `Cache-Control: private, no-store`였다. |
| 12 | 신고가 관제 목록에 보이는가 | **실패·막힘** | 팬이 보낸 신고 2건(A·B)은 `content_report`에는 생겼지만 `GET /v1/ops/cases`에는 **없다**. 응답은 기존 2건(`f0710000…00c1`·`…00c2`)뿐이고, CS 처리함 화면도 그 2건만 보였다. core-svc 로그에는 `{"kind":"review-case-request","caseKind":"CONTENT_REPORT","targetId":"01900000-…a1",…}` 한 줄만 남았다. |
| 13 | 공연·사용자 신고 | 없음 | 팬 화면과 openapi에 후기 신고(`POST /v1/reviews/{reviewId}/reports`)만 있다. 공연 신고·사용자 신고 화면·API는 찾지 못했다. |

### 화면 글(그대로)

- 신고 접수: `신고를 접수했습니다. 검토 결과는 알림으로 알려 드립니다.`
- 중복 신고: `이미 신고한 후기입니다`
- 통보 등록: `통보를 등록했습니다. 법정 처리 기한 타이머가 시작됐습니다.`
- 차단: `노출을 차단했습니다. 결과 회신 기록에 남깁니다.`
- 철회: `통보 철회로 노출을 되살렸습니다.`
- CS 요약: `건 요약만 보이는 역할입니다. 대상자·원문·문서는 표시하지 않습니다.`
- viewer: `viewer는 통보·자료 요청을 볼 수 없습니다(보안 사고만 요약으로 봅니다).`
- 철회 상태에서 비활성 안내: `차단할 수 있는 상태가 아닙니다`

## DB·API 대조(확인 뒤 남은 상태)

| 무엇 | 값 |
| --- | --- |
| `review` A·B | 둘 다 `VISIBLE`, 표시 이름 `하늘`·`도윤` |
| `takedown_action` | 내 통보 2건의 `NOTICE` 2행, 같은 지문 `SAME_CONTENT` 1행, 다른 세션의 `RIGHTS_TEMP` 1행. 살아 있는(`restored_at IS NULL`) 조치 0행 |
| `review_hidden_fingerprint` | 0행 |
| `content_report` | A에 `SPAM` 1건(`01a2364d-…e77c`), B에 `OTHER` 1건(`01a23654-…39c5`), 둘 다 `RECEIVED`, `purge_at = created_at + 365일`(정확히 365 days) |
| `takedown_notice` | 2행 모두 `WITHDRAWN`, `taken_down_at`·`withdrawn_at` 있음 |
| `takedown_notice_action` | `TAKEDOWN`·`WITHDRAWAL` 각 2행, 사유는 정규화된 한국어, 행위자 `2a04fcd7-…`(수진) |
| 내부 결과서 | `notice:1`, `sameContent:1`, `restored:2`, `activeSameContent:0` |
| `ops.cs_case` | 기존 2행만. 내 신고 대상 A·B의 `CONTENT_REPORT` 건 **0행** |

## 막힌 곳·실패

1. **(높음) 팬 신고가 CS 처리함 목록에 생기지 않는다.**
   - 증상: `POST /v1/reviews/{A}/reports` 201, `content_report` 1행, core 로그 `review-case-request` 1줄. 그러나 `GET /v1/ops/cases`와 CS 처리함 화면에는 A·B 건이 없다.
   - 원인 자리: `services/core-svc/src/modules/review/adapters/review-notifier.ts:41`의 `LogReviewCaseSink`가 `this.log(...)`만 하고, `services/core-svc/src/modules/review/domain/ports.ts:196` 주석도 "ops-svc가 없어 운영 어댑터는 로그만 남긴다"고 적는다. `reviews.ts:270`은 이 포트를 부른다.
   - 정본과 어긋난다: `docs/api/openapi.yaml:5700`은 "core-svc review 모듈이 받아 같은 후기의 신고를 CS 처리함 건 하나(CONTENT_REPORT, 결과 3영업일 [가정])로 모은다"고 한다. 지금은 모으지 않는다. F-07-11 T2의 '통보/신고 목록' 확인은 이 자리에서 막혔다.
   - 화면 증거: `scr045-cs-inbox-no-report.png`에는 기존 `f0710000…` 두 건만 보인다. `GET /v1/ops/reviews/{A}`는 200으로 `summary.total=1`, `byCategory.SPAM=1`을 주므로 신고 자체는 저장돼 있다. 목록에만 없다.
   - **2026-12-02 고침**: 같은 날 `HttpReviewCaseSink`와 ops-svc 받는 종류·기한을 넣어 아래 'T2 보완 확인'에서 새 신고가 CS 목록·상세에 보이는 것을 확인했다. 이 항목은 닫힌다.
2. **(중간) 실제 S1 티켓·주문이 없다.** 이 회차에 예매·티켓이 없어 후기 A·B를 DB에 직접 넣었다. `basis_order_id`는 합성 UUID이고 S1 좌석과 이어지지 않는다. 'S1 티켓의 후기'를 실제 예매 흐름으로 확인하지 못했다.
3. **(중간) 새 후기 작성 경로의 같은 내용 자동 숨김을 보지 못했다.** 이 회차가 아직 끝나지 않아(종료 2026-12-03T16:37Z) 후기 작성 자격(`CheckReviewEligibility`)을 통과할 수 없다. 대신 기존 후기를 같은 본문으로 고치는 실제 `PATCH` 경로에서 `HIDDEN`·`SAME_CONTENT`를 확인했다. `create` 경로는 서버 시험 NTC-02가 덮는다.
4. **(낮음) 공연·사용자 신고가 없다.** 후기 신고만 있다. 공연 신고·사용자 신고는 화면·계약 모두 없다.
5. **(낮음) 양도 화면의 '부정판매 신고 누리집' 링크는 실제로 누르지 못했다.** 양도 가능한 티켓 픽스처가 없다. 후기 모달 머리 링크는 실제 화면에서 `href=https://www.culture.go.kr/singo/`, `target=_blank`, `rel="noopener noreferrer"`, `aria-label`을 확인했고, 신고 모달 링크는 같은 속성에 더해 새 창(`window.opener === null`)까지 확인했다. 양도 화면 링크는 소스 시험 WEB-02·03이 덮는다.
6. **(낮음) 관제 통보 화면의 작은 어긋남.**
   - 상태 거르기 목록에 `TAKEN_DOWN`·`WITHDRAWN`이 없다(`OPEN`·`PENDING_APPROVAL`·`SUBMITTED`·`REFUSED`만). 철회한 통보를 상태로 걸러 볼 수 없다.
   - 철회 상태에서도 `차단할 수 있는 상태가 아닙니다` 안내가 남는다. '철회한 통보'라는 안내가 더 맞다.
   - [통보 철회로 복원하기]를 누를 때 계획 I-06이 말한 확인 대화상자가 뜨지 않고 바로 요청이 나간다. 이번에는 되돌릴 수 있는 조치라 통과로 봤지만, 계획과 다르다.
7. **(낮음) 지시서의 기능 문서(`catalog-review`)가 없다.** 계획 §8이 이미 '기능 문서 없음'을 적고 있어 새로 만들지 않았다.

## T2 보완 확인(2026-12-02 저녁)

첫 확인의 막힌 곳 1(신고 → CS 처리함 건)을 고친 뒤 같은 무대에서 다시 봤다.

### 고친 자리

- core: `services/core-svc/src/modules/review/adapters/review-notifier.ts`에 `HttpReviewCaseSink`를 더했다. `POST /internal/v1/cs-cases`로 `{ eventKey: 'review-report:{reportId}', kind: 'CONTENT_REPORT'|'RIGHTS_REQUEST', sourceId: 후기 ID, category, createdAt, dueBaseAt }`를 보낸다. `main.ts`는 `PEAKET_OPS_HTTP_URL`이 있으면 이 sink를, 없으면 기존 로그 sink를 쓴다(로컬 기본값은 로그).
- 신고 경로: `reviews.ts`가 신고 행의 `reportId`·`category`·`createdAtMs`를 sink에 넘긴다. ops-svc는 같은 `(kind, target_ref)`의 열린 건이 있으면 그 건을 돌려주므로 같은 후기의 신고 여러 건이 한 건으로 모인다.
- ops: `services/ops-svc/src/modules/cases/domain/cs-case.ts`의 받는 종류에 `CONTENT_REPORT`·`RIGHTS_REQUEST`를 더하고, `case-deadlines.ts`에 d5 §7.6 기한을 넣었다. 게시물 신고는 결과 3영업일(불법 촬영물 1영업일), 권리 침해 삭제 요청은 1영업일 [가정]이다.
- sink는 ops가 `202 accepted:false`로 답하면 성공으로 오해하지 않고 경고 로그를 남긴다. 첫 확인 때 202만 보고 넘어가 건이 조용히 사라질 수 있던 자리도 함께 닫았다.

### 실제 확인

| 단계 | 응답·화면 |
| --- | --- |
| 새 후기 C | 데모 DB에만 `review` `01900000-0000-7000-8000-0000000000c1`(작성자 표시 `확인**`, 본문 `브라우저 확인용 신고 대상 후기입니다. 사진 없음.`)을 넣었다. 코드·계약 아님 |
| 팬 신고 | jimin으로 `POST /v1/reviews/01900000-…c1/reports` → **201** `{"reportId":"01a2367e-9248-7902-a8e6-27e40ce83f05"}`, `content_report` 1행 |
| ops 건 | `cs_case`에 **`9564fe42-bc67-46eb-abe4-18c6a6ef0275`** `kind=CONTENT_REPORT`, `target_ref=01900000-…c1`, `category=SPAM`, `status=OPEN`, `result_due_at=2026-12-07T11:23:14Z`(3영업일, KST 12/7 20:23) |
| CS 목록 | 관제 `/cs/inbox`에 `게시물 신고 · 01900000-0000-7000-8000-0000000000c1 · 기한 안 결과 12. 7. 20:23 · 열림`이 보인다 |
| CS 상세 | `신고된 후기` 패널에 `확인**`, `공개 중`, 별점 5, 본문, `사진 없음`, `신고 사유 SPAM · F-07-11 T2 보완 확인용 신고입니다.`, [조치 없음]·[임시조치]·[노출 차단]이 보인다(스크린샷 `scr045-cs-report-case.png`) |
| 권한 | cs_lead `jun`으로 열어 패널·조치 단추를 확인했다. viewer·commander 권한 규칙은 첫 확인 그대로다 |

### 시험

- `pnpm --filter @peaket/ops-svc exec vitest run test/cs-cases-intake.test.ts test/cs-case-deadlines.test.ts` **17/17**. 받는 종류 열셋·기한·같은 대상의 열린 건 재사용, 받지 않는 종류(`UNKNOWN_PAYMENT`)는 여전히 `accepted:false`를 본다.
- `pnpm --filter @peaket/core-svc exec vitest run test/review-case-sink.test.ts` **4/4**. 본문 모양·내부 토큰·503·`accepted:false`를 본다.
- `pnpm --filter @peaket/core-svc exec vitest run test/review.http.test.ts` **15/15**. 신고가 sink에 `reportId`·`category`·`createdAtMs`를 넘기는지 본다.

### 남은 것

- 신고자에게 보내는 처리 결과 알림(앱·이메일)과 3영업일 기한 계산의 운영 달력은 아직 실제로 돌려 보지 않았다. ops는 주말만 쉬는 달력을 쓴다.
- 이번 연결은 내부 HTTP **최선 노력**이다. ops-svc가 죽어 있으면 팬 신고는 201로 저장되지만 CS 건은 만들어지지 않고 core 로그에 `review-case-request-failed`만 남는다. 재시도 큐(Outbox)는 후속 몫이다.
- 같은 후기의 신고를 여러 계정이 보내는 경우의 '한 건으로 모으기'는 ops 시험(같은 (종류, 대상)의 열린 건 재사용)으로 덮었고, 이번 브라우저 확인에서는 계정 하나로만 보냈다.
- 실제 cloud·S1 티켓·실기기는 T4 그대로다.

## 스크린샷

- `docs/review/browser-check/F-07-11/scr016-review-report-form.png` — 팬 신고 모달(사유·자세한 내용)
- `docs/review/browser-check/F-07-11/scr016-review-report-confirm.png` — 신고 확인 모달
- `docs/review/browser-check/F-07-11/scr016-review-reported.png` — 접수 뒤 `신고함` 상태
- `docs/review/browser-check/F-07-11/scr016-review-hidden-after-notice.png` — 통보 차단 뒤 팬 목록(하늘 후기 사라짐, 3건)
- `docs/review/browser-check/F-07-11/scr016-review-restored-after-withdrawal.png` — 철회 뒤 팬 목록(하늘 후기 복구, 4건)
- `docs/review/browser-check/F-07-11/scr016-review-same-content-edit.png` — 같은 본문으로 고치기(자동 숨김 직전)
- `docs/review/browser-check/F-07-11/scr016-report-center-link.png` — 신고 모달의 온라인 암표신고센터 링크
- `docs/review/browser-check/F-07-11/scr032-notice-empty.png` — 통보 탭 빈 상태
- `docs/review/browser-check/F-07-11/scr032-notice-registered.png` — 통보 등록 직후
- `docs/review/browser-check/F-07-11/scr032-notice-taken-down.png` — 노출 차단 뒤
- `docs/review/browser-check/F-07-11/scr032-notice-withdrawn.png` — 철회 복구 뒤
- `docs/review/browser-check/F-07-11/scr032-notice-cs-summary.png` — cs_lead 요약·비활성 버튼
- `docs/review/browser-check/F-07-11/scr045-cs-inbox-no-report.png` — CS 처리함에 내 신고 건이 없는 모습(첫 확인, 고치기 전)
- `docs/review/browser-check/F-07-11/scr045-cs-report-case.png` — 고친 뒤 팬 신고가 CS 건으로 열리고 후기 패널에 본문·신고 사유가 보이는 모습

개인정보·계좌번호는 넣지 않았다. 화면의 이름·후기 본문은 모두 합성 값이고, 동시 세션의 `T2 …` 후기도 합성 픽스처다.

## 남은 T4

- 실제 cloud(CloudFront·Argo CD)·실기기에서 같은 흐름을 다시 본다. 이번은 데모 kind와 headless Chromium 1280·1440이다.
- 실제 S1 티켓·주문으로 후기를 쓰고 신고·통보·철회를 끝까지 본다. 새 후기 작성 경로의 같은 내용 자동 숨김도 그때 확인한다.
- **신고 → CS 처리함 건 생성**은 2026-12-02에 고쳤다. 남은 것은 신고자에게 보내는 처리 결과 알림과 실제 운영 달력으로 3영업일을 세는지다.
- 신고 결과 알림(앱·이메일)과 3영업일 기한 계산은 이번에 보지 않았다.
- 양도 화면 '부정판매 신고 누리집' 실제 클릭, 360·768 레이아웃, culture.go.kr 실제 이동은 T4·F-08-7 몫이다.

## 정리

- 확인용으로 남긴 것: 후기 A·B, 통보 2건(`01a2364e-…`·`01a23655-…`, 둘 다 `WITHDRAWN`), 신고 2건. 데모 DB에만 있고 코드·계약·배포에는 없다.
- 다른 세션의 픽스처(`f0710000…` 후기 2건·CS 건 2건)는 건드리지 않았다.
- 이 세션은 스테이징·커밋·푸시를 하지 않았다. 문서와 스크린샷만 더한다.
