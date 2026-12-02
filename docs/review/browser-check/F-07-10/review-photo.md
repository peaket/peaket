# F-07-10 T2 브라우저 확인 — SCR-016 후기 사진·관제 후기 패널

- **날짜**: 2026-12-02
- **가지/기준**: `merge/freeze-all`, `9bc355f97`. 첫 확인 중에는 제품 코드·계약·배포 설정을 고치지 않았다. **같은 날 저녁 F1·F2·B2를 고쳐 §6.1에서 다시 확인했다**(그 변경은 이 문서를 쓴 뒤 커밋).
- **무대**: 로컬 kind `lane4-demo`(팬 웹 `https://www.peaket.example:19441`, 관제 `https://console.peaket.example:19444`). core-svc는 F-07-10 코드가 든 `peaket/core-svc:demo`로 09:43에 재시작된 파드(`core-svc-6bfc569c86-l7rwb`)다. 웹·콘솔 이미지도 같은 시각에 재시작됐고, 번들에 `createReviewImage`·`getOpsReview`·`reviewActionsFor` 문자열이 있어 새 빌드임을 확인했다.
- **계정**: 팬 `jimin`(지민), 관제 `daeun`(cs_agent)·`jun`(cs_lead)·`sujin`(commander)·`minho`(operator)·`seoyeon`(viewer). `tools/local/demo-auth.mjs`의 `demoAuth`로 실제 세션·로그인 쿠키를 만들었다(비밀번호·TOTP는 화면·문서에 싣지 않는다).
- **도구**: `tools/web-checks`의 Playwright(Chromium) headless, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.
- **결과 요약**: **부분 통과·실패 2·막힘 2**(2026-12-02 첫 확인). 팬 사진 칸의 파일 고르기·검사 중·3장 상한·503 [다시 시도]와 고치기 기존 사진 복원, 관제 패널의 본문·신고 요약·임시조치/해제는 실제 API로 동작했다. ① 422 거절 사유가 화면 문구로 전달되지 않고, ② 관제 후기 사진은 CSP가 막았으며, ③ 데모에 image-worker·S3가 없어 201 READY 공개는 볼 수 없었다. **①·②는 같은 날 고쳐 §6.1에서 다시 확인했고, ③만 남는다.**

## 1. 무대에서 먼저 확인한 것

| 확인 | 실제 | 뜻 |
| --- | --- | --- |
| core-svc 이미지 | `peaket/core-svc:demo`, imageID `sha256:d0935dd4…`, 09:43 재시작 | F-07-10 코드가 든 새 이미지다. `/v1/review-images`가 404가 아니라 422·503으로 답한다 |
| 데모 DB `review`·`review_image`·`content_report`·`takedown_action` | 표와 CHECK·색인이 있다. 처음에는 후기 0건·사진 0건·신고 0건이었다 | 마이그레이션 `0052_review_image`는 적용됐다 |
| `jimin` 티켓 | `peaket_demo_ticket.ticket`에 ISSUED 2장(회차 `01a235e7-5bea-7add-9abe-714967936e81`, 주문 `01a235e8-3333-79af-ba88-7531de1c60c4`) | 후기 자격의 근거 주문으로 쓸 수 있다 |
| 후기 자격 | `GET /v1/events/{eventId}/review-eligibility` → **503** `review-eligibility-unavailable` | core-svc 파드에 `PEAKET_TICKET_GRPC_URL`이 없어 `UnavailableReviewEligibility`가 답한다. ticket-svc는 떠 있지만 core-svc 환경 값이 빠져 있다(무대 배선 틈, F-07-10 코드 밖) |
| image-worker | `kubectl get pods -A`에 image-worker·moto가 없다. core-svc는 `PEAKET_IMAGE_GRPC_URL=127.0.0.1:59999`, `PEAKET_IMAGE_STORE_DIR=/var/peaket/images`, `PEAKET_IMAGE_BUCKET` 없음 | 실제 업로드의 검사·파생본 게시를 맡을 프로세스와 S3가 데모에 없다 |
| 관제 게이트웨이 | 브라우저가 `ops-api.peaket.example:19444`를 직접 부르면 `requireOriginVerify` 때문에 CORS 응답 머리가 없다 | CloudFront가 붙이는 `x-peaket-origin-verify`·`cloudfront-viewer-address`를 Playwright `route`로 붙여 재현했다(사람이 보는 데모 브라우저도 같은 머리가 필요하다) |

- 후기 자격 503을 피하려고 데모 DB에 **T2 전용 픽스처**를 최소한으로 넣었다. 코드·계약·마이그레이션은 고치지 않았다. `jimin`의 후기 1건(`f0710000-…-0001`)과 붙은 사진 1건(`…-00a1`), 신고 1건(`…-00b1`), 관제 건 1건(`…-00c1`)이다. 뒤에 사진 0장 확인용 후기·신고·건(`f0710000-…-0002`·`…-00b2`·`…-00c2`)을 더했다. 다른 세션이 같은 시각에 넣은 후기·사진(계정 `01a235e7-…`)은 건드리지 않았다.
- 후기 자격이 503인 상태의 쓰기 모달은 `?review=new`에서 "후기를 쓸 수 있는지 확인하는 중입니다…"를 약 25초 보인 뒤 "공연이 끝난 뒤 이 회차를 예매하신 분만 후기를 쓸 수 있습니다" 자격 없음 대화상자로 닫힌다(스크린샷 03·23). 503을 일시 오류로 안내하지 않고 자격 없음으로 바꾸는 것도 함께 볼 문제다. 그래서 사진 칸은 **기존 후기를 고치기 모드로 열어** 확인했다. 자격 확인이 `ALREADY_WRITTEN`을 주면 실제 `getReview`로 기존 사진을 되살리는 경로다.

## 2. 팬 SCR-016 — 사진 칸

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| P1 | `?review=new`(후기 있음) | "후기 고치기" 모달, 관람 회차 12/3(목) 23:37, 별점 5, 본문, 사진 `1/3`, 기존 사진 설명 "T2 확인용 무대 사진" | 통과. 고치기에서 기존 사진이 `imageId`와 설명으로 다시 보인다(스크린샷 11) |
| P2 | ＋ 사진 추가 → 1×1 PNG | `POST /v1/review-images` **503** `review-image-unavailable`, `image_job`은 REVIEW_PHOTO `DEAD`/`UNAVAILABLE`(10회) | 막힘. 1×1은 core가 직접 디코딩하지 않고 image-worker에 넘기므로 TOO_SMALL(422)이 아니라 503이 된다. 화면은 "올리지 못했습니다. 다시 시도해 주세요" + [다시 시도](스크린샷 12) |
| P3 | 360×360 PNG(보통 크기) | 요청 중 "확인하는 중"과 사진 미리보기(2/3) → **503**(약 0.4초), 같은 오류 문구 + [다시 시도] | 절반 통과. 검사 중 상태는 보인다(스크린샷 13). READY 공개는 image-worker가 없어 볼 수 없다 |
| P4 | [다시 시도] | 같은 파일을 다시 보내 **503** (총 POST 3회: 1×1·360·재시도) | 통과. 재시도가 실제 요청을 다시 낸다. 사진은 `3/3`이 되고 추가 타일이 비활성되며 "사진은 3장까지 올릴 수 있습니다"가 보인다(스크린샷 14) |
| P5 | 확장자·MIME은 PNG, 앞부분은 GIF인 파일 | `POST /v1/review-images` **422** `review-image-rejected`, 본문 `extensions.reason = UNSUPPORTED_TYPE` | **실패**. 화면은 "JPEG·PNG·WebP 사진만 올릴 수 있습니다"(재시도 없음)가 아니라 "올리지 못했습니다. 다시 시도해 주세요" + [다시 시도]를 보였다(스크린샷 19) |
| P6 | 오류 사진이 있는 채로 [고치기] | 위쪽 오류 요약 "사진 올리기를 마쳐 주세요"가 뜨고 `PATCH /v1/reviews/{id}`는 나가지 않는다 | 통과(스크린샷 22) |

- `POST /v1/review-images`는 팬 세션에서 라우트가 살아 있고 `X-Requested-With`를 함께 보낸다. 201 READY와 `thumbnailUrl`은 이 무대에서 관찰하지 못했다.
- 사진 설명 칸은 기존 사진에서 100자 입력으로 보이고, 3장 상한은 화면에서 동작한다. 목록 카드의 사진 주소(`https://www.peaket.example:19441/review/{id}/240.webp`)는 **404**다(공개 이미지 호스트·CDN 없음). 그래서 목록 카드에도 빈 그림 자리가 보인다(스크린샷 19의 아래 목록).

## 3. 관제 SCR-045 — 신고된 후기 패널

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| C1 | `daeun`(cs_agent)이 `/cs/inbox/{caseId}` | `GET /v1/ops/reviews/{reviewId}` **200**. "신고된 후기", `지**`, `공개 중`, 별점 5, 본문, 사진 설명, `ABUSE` 신고 1건, [조치 없음]·[임시조치]·[노출 차단] | 통과(스크린샷 06-daeun). 사진 `<img>`는 CSP가 막아 alt 글자만 보인다(아래 F2) |
| C2 | [임시조치] → 위반 유형 `ABUSE`, 끝나는 날 +3일, 사유 입력 → [조치하기] | `POST /v1/ops/reviews/{id}/moderation` **200**. 패널이 `가려짐`, "권리 침해 신고로 임시조치된 후기입니다", [해제], "후기를 조치했습니다"로 바뀐다 | 통과(스크린샷 07·08) |
| C3 | [해제] → 사유 입력 → [조치하기] | `POST …/moderation` **200**. 패널이 `공개 중`으로 돌아오고 [조치 없음]·[임시조치]·[노출 차단]이 다시 보인다 | 통과(스크린샷 09·10) |
| C4 | 보이는 후기에 `RELEASE`를 직접 보냄 | **409** `review-not-hidden` "가리지 않은 후기는 해제할 수 없습니다" | 통과(서버 규칙) |
| C5 | `jun`(cs_lead)이 같은 건 | **200**, 같은 패널과 조치 버튼 | 통과(스크린샷 06-jun) |
| C6 | 사진 0장 후기 건 | "사진 없음"이 보인다 | 통과(스크린샷 20) |
| C7 | 없는 후기 ID | **404** `not-found` | 통과. 화면은 "신고된 후기를 불러오지 못했습니다"로 닫힌다 |

- 건 목록은 `CONTENT_REPORT` 2건을 기한·상태와 함께 보였다. 건 상세의 `CONTENT_REPORT` 패널은 후기 상세와 별개로 정상이다.
- `GET /v1/ops/reviews/{id}`·`POST …/moderation`은 **게이트웨이를 지나 200**이다. 다만 브라우저에는 CloudFront가 붙이는 원본 확인 머리가 없어 Playwright가 그 머리를 붙였다(§1).

## 4. 권한 — 정본과 지시문의 차이

| 역할 | `GET /v1/ops/reviews/{id}` | `POST …/moderation` | 콘솔 화면 |
| --- | --- | --- | --- |
| `cs_agent`(daeun) | **200** | **200** | 조치 버튼 보임 |
| `cs_lead`(jun) | **200** | (GET만 직접 확인, 화면은 같은 조치 버튼) | 조치 버튼 보임 |
| `commander`(sujin) | **403** | **403** | "신고된 후기를 불러오지 못했습니다", 조치 버튼 없음(스크린샷 06-sujin) |
| `operator`(minho) | **403** | **403** | 조치 버튼 없음 |
| `viewer`(seoyeon) | **403** | **403** | 조치 버튼 없음 |

- **정본은 CS 담당자만 처리한다.** `docs/api/openapi.yaml` `/v1/ops/reviews/{reviewId}`·`/moderation`의 `x-peaket-roles: [cs_agent, cs_lead]`, `ops-review.controller.ts`의 `@Roles(['cs_agent','cs_lead'])`, d5 §7.6 "게시물 신고는 CS 담당자"와 일치한다. operator·commander는 정산·지급·대사·KYC 건을 처리하고, 후기 신고 건은 읽지도 못한다(403). 지시문의 "operator·commander만, CS는 읽기만"은 **정본과 반대**이므로 이 결과를 기준으로 삼으면 안 된다.

## 5. 오류·빈 상태

| 화면 | 실제 | 결과 |
| --- | --- | --- |
| 팬 후기 없음 | 다른 공연(가을 야외 페스티벌)의 `?reviews=all`에서 "아직 후기가 없습니다" | 통과(스크린샷 21) |
| 관제 건 없음 | `/cs/inbox`에서 "처리할 건이 없습니다" | 통과(스크린샷 02) |
| 관제 사진 0장 | 후기 패널에 "사진 없음" | 통과(스크린샷 20) |
| 업로드 실패 | "올리지 못했습니다. 다시 시도해 주세요" + [다시 시도] | 통과(503일 때). 422일 때는 문구가 틀렸다(F1) |
| 업로드 거절 | 서버 422 `UNSUPPORTED_TYPE` | **실패**. 화면 문구·재시도 여부가 d5 §5.16과 다르다(F1) |

## 6. 실패·막힌 곳

### F1(실패, 고침 필요) — 422 거절 사유가 화면에 전달되지 않는다

- 서버는 422 `review-image-rejected`를 내면서 사유를 `extensions` 객체 안에 넣는다. `services/core-svc/src/modules/review/application/review-images.ts:224`가 `extensions: { extensions: { reason } }`를 넘기고, `ProblemError`가 그 `extensions`를 본문에 펼쳐 응답 본문이 `{…, extensions: {reason: "UNSUPPORTED_TYPE"}}`가 된다.
- 화면은 `e.extensions.reason`을 읽는다(`apps/web/src/widgets/reviews/ui/ReviewModalsClient.tsx:235`). `ApiError`는 본문의 표준 밖 칸을 `e.extensions`에 담으므로 실제 값은 `e.extensions.extensions.reason`이 되어 `UNSUPPORTED_TYPE`을 찾지 못하고 기본값(재시도 가능)으로 떨어진다.
- 실제 화면: "올리지 못했습니다. 다시 시도해 주세요" + [다시 시도]. d5 §5.16·AC-07이 요구하는 "JPEG·PNG·WebP 사진만 올릴 수 있습니다"(다시 시도 없음)가 아니다.
- 시험도 이 모양을 고정했다. `services/core-svc/test/review-images.http.test.ts:190` 등이 `extensions.reason`을 단언하고, web 시험은 `photoUploadFailure('UNSUPPORTED_TYPE')`만 직접 부른다. 서버·화면을 잇는 경계가 비어 있었다.
- 고칠 자리: 서버가 `extensions: { reason }`(한 겹)로 내거나, 화면이 `e.extensions.extensions.reason`까지 읽고 시험을 실제 응답 모양으로 맞춘다. 정본 `docs/api/guidelines.md` §2는 Problem의 확장 필드를 **최상위**에 싣는다고 적으므로 서버 쪽 한 겹을 고치는 것이 맞다.

### F2(실패, 고침 필요) — 관제 후기 사진을 CSP가 막는다

- 콘솔 응답 헤더는 `img-src 'self' data:`다. 후기 사진 주소는 `https://www.peaket.example:19441/review/{id}/240.webp`(운영이면 `https://img.peaket.example/...`)라 다른 출처다.
- 콘솔 로그: `Loading the image '…/240.webp' violates the following Content Security Policy directive: "img-src 'self' data:". The action has been blocked.`
- 화면에는 사진 대신 alt 글자만 보인다(스크린샷 06-daeun·08). 후기 본문·신고·조치는 보이지만 AC-11의 "사진"은 보이지 않는다.
- 자리: `packages/config/headers/security-headers.mjs:68`(묶음 C), `deploy/local/demo/nginx/console-host.conf:13`. 두 곳에 이미지 출처를 더해야 한다. 지금은 이미지 주소 자체도 404(CDN 없음)라 T4 전에 둘 다 필요하다.

### B1(막힘) — image-worker·S3·CDN이 데모에 없다

- 데모에 image-worker 파드·S3(moto/minio)·공개 이미지 호스트가 없다. core-svc의 `PEAKET_IMAGE_GRPC_URL=127.0.0.1:59999`에는 아무도 듣지 않는다.
- 업로드 4회가 모두 `image_job` `DEAD`/`UNAVAILABLE`(attempts 10)로 끝났고, 화면은 503 [다시 시도]를 보였다. 360×360 정상 파일도 201 READY가 아니라 503이다.
- 1×1 파일의 TOO_SMALL(422)도 이 무대에서는 볼 수 없다. core는 크기·화소 판정을 image-worker 결과로 하기 때문이다.
- 필요한 것: 데모에 image-worker 배포와 S3(또는 moto) + 공개 파생본을 서빙하는 호스트. 이는 **T4(실제 클라우드/배포)** 몫이고, F-07-10 코드의 T1 통합 시험(moto+sharp)은 6/6으로 통과한 상태다.

### B2(막힘) — 후기 자격 확인이 503이다

- core-svc에 `PEAKET_TICKET_GRPC_URL`이 없어 `GET /v1/events/{id}/review-eligibility`가 503이다. 실제 쓰기 모달은 열리지 않는다.
- 이번에는 기존 후기 픽스처로 `ALREADY_WRITTEN` 고치기 경로만 확인했다. 새 후기 등록 전체 흐름은 ticket-svc gRPC 연결(무대 환경 값)과 공연 종료 조건이 필요하다.
- 503을 화면이 자격 없음으로 바꾼다. `ReviewModalsClient`의 자격 확인 catch가 401이 아닌 모든 오류를 `noRight`로 보내기 때문이다. 실제로 약 25초 뒤 "공연이 끝난 뒤 이 회차를 예매하신 분만 후기를 쓸 수 있습니다"가 떴다(스크린샷 23). 일시 장애를 자격 없음으로 오해하게 하므로 T4 전에 고칠 후보이다.
- 필요한 것: core-svc 배포 환경에 `PEAKET_TICKET_GRPC_URL=ticket-svc.ticket.svc.cluster.local:50051`을 넣는 배포 수정. 데모 DB의 공연은 모두 미래라, 실제 등록은 종료된 회차 픽스처나 데모 시계 조정이 함께 필요하다.

### B3(환경) — 관제 브라우저의 원본 확인 머리

- 데모에는 CloudFront가 없어 브라우저가 ops-api를 직접 부르면 `x-peaket-origin-verify`가 없어 CORS/403이 난다. 실제 콘솔 화면은 이 머리를 Playwright `route`로 붙여 확인했다. 운영은 CloudFront가 붙이므로 제품 결함은 아니지만, 데모를 사람이 직접 눌러 볼 때는 같은 처리가 필요하다.
- 콘솔의 알림 배송 목록은 `GET /v1/ops/notification-deliveries` **404**로 "알림 배송 목록을 불러오지 못했습니다"를 보인다. F-07-10과 무관한 기존 데모 틈이다.

## 6.1 T2 보완 확인(2026-12-02 저녁)

첫 확인에서 실패한 F1·F2와 막힘 B2를 고친 뒤 같은 무대에서 다시 봤다. 코드·배포 값 변경은 아래 세 자리이고, 계약·마이그레이션은 건드리지 않았다.

### F1(고침) — 422 거절 사유가 화면 문구로 간다

- 서버: `services/core-svc/src/modules/review/application/review-images.ts`의 `rejected()`가 `extensions: { extensions: { reason } }`로 한 겹 더 싸던 것을 `extensions: { reason }`로 고쳤다. `ProblemError`가 그 값을 본문 최상위에 펼치므로 응답은 `{…, reason: "UNSUPPORTED_TYPE"}`이 된다(`docs/api/guidelines.md` §2).
- 시험: `services/core-svc/test/review-images.http.test.ts`의 7개 단언을 실제 응답 모양(최상위 `reason`)으로 맞췄다. 새 HTTP 확인: GIF를 `POST /v1/review-images`로 보내 **422** `{"type":"https://peaket.example/problems/review-image-rejected",…,"reason":"UNSUPPORTED_TYPE"}`를 받았다.
- 화면: 같은 GIF를 SCR-016 고치기 모달의 사진 칸에 넣자 `JPEG·PNG·WebP 사진만 올릴 수 있습니다`가 사진 자리에 빨간 글로 떴고, [다시 시도]는 없었다(스크린샷 `scr016-photo-unsupported-422-fixed.png`). `사진 2/3`은 기존 사진 1장과 거절된 자리 1칸을 센 값이다. 거절된 자리는 ✕로 지울 수 있다.
- 남은 것: 정상 사진의 201 READY와 TOO_SMALL은 image-worker가 있어야 볼 수 있다(B1 그대로).

### F2(고침) — 관제 콘솔 CSP가 후기 사진 출처를 허용한다

- 운영 정본: `packages/config/headers/security-headers.mjs` 묶음 C `img-src`에 `{img}`를 더했고, `docs/frontend.md` §5.14.1 정본 글 상자도 같은 값으로 맞췄다. `node --test packages/config/headers/headers.test.mjs` **11/11**.
- 데모: `deploy/local/demo/nginx/console-host.conf`의 CSP에 `https://www.peaket.example:18441`을 적고, `apps/console-host/Dockerfile`이 `PEAKET_CONSOLE_IMAGE_ORIGIN` build-arg로 그 값을 바꾸게 했다. `tools/local/demo-images.mjs`가 데모 출처(`https://www.peaket.example:19441`)를 넘긴다. `node --test tools/local/demo-images.test.mjs` **14/14**.
- 무대 확인: 19444 콘솔 파드의 `default.conf`가 `img-src 'self' data: https://www.peaket.example:19441 https://img.peaket.example;`를 서빙한다. 콘솔 화면에서 `https://www.peaket.example:19441/icons/icon-192.png`를 `new Image()`로 열어 `decode()`가 성공했고(`naturalWidth 192`), CSP 위반 로그가 없었다. 후기 사진 주소도 같은 출처라 이제 막히지 않는다.
- 남은 것: 사진 파일 자체를 서빙하는 공개 호스트(CDN·S3)와 image-worker는 여전히 데모에 없다. 그래서 관제 패널에서 실제 후기 사진을 그려 보는 것은 T4 몫이다.

### B2(해소) — 후기 자격이 503이 아니라 200이다

- `deploy/envs/local/demo/core-svc.yaml`에 `PEAKET_TICKET_GRPC_URL: ticket-svc.ticket.svc.cluster.local:50051`과 `PEAKET_OPS_HTTP_URL: http://ops-svc.core.svc.cluster.local:8080`을 넣고 helm 업그레이드했다. 파드 `printenv`로 두 값과 19441 이미지 출처를 확인했다.
- `GET /v1/events/{eventId}/review-eligibility`(jimin)가 **200** `{"eligible":false,"reason":"ALREADY_WRITTEN","myReviewId":"f0710000-…-0001"}`이다. 503을 자격 없음으로 잘못 안내하던 25초 대기는 이 무대에서 재현되지 않는다. 새 후기 작성 전체 흐름은 공연 종료 조건과 실제 S1 티켓이 있어야 하므로 T4에 남긴다.

## 7. 스크린샷

`docs/review/browser-check/F-07-10/`에 있다.

| 파일 | 무엇 |
| --- | --- |
| `02-console-inbox-empty.png` | 관제 건 목록 빈 화면("처리할 건이 없습니다") |
| `03-fan-review-write-blocked-eligibility-503.png` | 후기 자격 503으로 쓰기 모달이 확인 중에 멈춘 화면 |
| `06-console-review-panel-daeun.png` | cs_agent의 후기 패널(사진 alt·신고·조치 버튼). 사진은 CSP로 막힘 |
| `06-console-review-panel-jun.png` | cs_lead의 같은 패널 |
| `06-console-review-panel-sujin.png` | commander의 403("신고된 후기를 불러오지 못했습니다") |
| `07-console-temp-block-form-daeun.png` | 임시조치 입력(위반 유형·끝나는 날·사유) |
| `08-console-after-temp-block-daeun.png` | 임시조치 뒤 "가려짐"·공시·[해제] |
| `09-console-release-form-daeun.png` | 해제 사유 입력 |
| `10-console-after-release-daeun.png` | 해제 뒤 "공개 중" |
| `11-fan-edit-existing-photo.png` | 후기 고치기의 기존 사진 1/3·설명 |
| `12-fan-photo-tiny-1x1-503.png` | 1×1 업로드가 503으로 끝난 화면(TOO_SMALL 아님) |
| `13-fan-photo-scanning.png` | 360×360 업로드 중 "확인하는 중" |
| `14-fan-photo-upload-failed.png` | 503 오류 2건·[다시 시도]·3/3 상한 |
| `19-fan-photo-rejected-format.png` | 422 `UNSUPPORTED_TYPE`인데 일반 오류 문구·[다시 시도]가 보이는 화면 |
| `20-console-review-no-photo-daeun.png` | 사진 0장 후기 패널("사진 없음") |
| `21-fan-review-list-empty-no-round.png` | 후기 없는 공연의 "아직 후기가 없습니다" |
| `22-fan-submit-blocked-photo-error.png` | 오류 사진이 있어 [고치기]를 막고 "사진 올리기를 마쳐 주세요"를 보이는 화면 |
| `23-fan-write-no-right-after-503.png` | 자격 503이 약 25초 뒤 "공연이 끝난 뒤 … 후기를 쓸 수 있습니다"로 잘못 안내된 화면 |
| `scr016-photo-unsupported-422-fixed.png` | F1 수정 뒤 GIF를 거절하며 `JPEG·PNG·WebP 사진만 올릴 수 있습니다`를 보이고 [다시 시도]가 없는 화면 |

## 8. 픽스처와 남은 일

- 픽스처(데모 DB에 남겨 둔다. 코드·커밋 아님):
  - core: `review` `f0710000-…-0001`(jimin, 사진 1장), `f0710000-…-0002`(newbie, 사진 0장), `review_image` `f0710000-…-00a1`, `content_report` `f0710000-…-00b1`·`…-00b2`(모두 `id like 'f0710000%'`로 찾는다).
  - ops: `cs_case` `…-00c1`·`…-00c2`(`CONTENT_REPORT`, target_ref는 후기 ID).
- 남은 T4: 실제 image-worker·S3(또는 moto)·공개 CDN 호스트. T4가 끝나면 같은 화면에서 201 READY·사진 표시·TOO_SMALL 422를 다시 본다.
- F1(422 사유)과 F2(CSP)는 2026-12-02에 고쳐 §6.1에서 확인했다. B2의 `PEAKET_TICKET_GRPC_URL`도 데모 환경 값으로 넣었다. 이미지 파일을 실제로 서빙하는 호스트가 없어 관제 패널의 실제 사진 표시만 T4에 남는다.

## 9. 재현에 쓴 명령(요지)

```powershell
kubectl -n core get pods
kubectl -n core get deploy core-svc -o jsonpath='{.spec.template.spec.containers[0].env}'
kubectl -n purchase exec deploy/demo-postgres -- psql -U postgres -d peaket_demo_core -c '\d review_image'
kubectl -n purchase exec deploy/demo-postgres -- psql -U postgres -d peaket_demo_ticket -tAc "select id, account_id, event_id, status from ticket"
curl.exe -sk --resolve www.peaket.example:19441:127.0.0.1 "https://www.peaket.example:19441/review/<reviewId>/240.webp" -o NUL -w "%{http_code}\n"
```

- 브라우저는 `tools/web-checks/node_modules/@playwright/test`의 Chromium을 임시 스크립트로 돌렸다(스크립트는 저장소에 커밋하지 않았다). `demoAuth('fan','jimin')`·`demoAuth('admin','daeun')` 등으로 쿠키를 넣고, 콘솔 요청에는 CloudFront가 붙이는 원본 확인 머리를 `route`로 더했다.
- API 상태·본문은 그 스크립트의 `page.waitForResponse`와 `tools/local/demo-auth.mjs`의 `httpsJson`으로 읽었고, 사진 URL은 위 `curl`로 404를 확인했다.
