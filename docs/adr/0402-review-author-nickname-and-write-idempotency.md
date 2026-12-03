# ADR-0402: 후기 작성자 닉네임 조회와 후기 쓰기·신고의 멱등 키 저장

- **상태**: 채택(2026-12-03, 추천 적용). LCH-150의 남은 두 몫(계획 [F-07-10](../review/plans/F-07-10.md) G-12·G-13)을 닫는다.
- **관련**: [docs/planning/03-policies-glossary.md](../planning/03-policies-glossary.md) POL-042 ④, [docs/api/guidelines.md](../api/guidelines.md) §4·§5, [docs/api/proto/peaket/identity/v1/identity.proto](../api/proto/peaket/identity/v1/identity.proto) `RecipientQueryService`·`FanAccountService`, [docs/api/openapi.yaml](../api/openapi.yaml) `createEventReview`·`createReviewReport`, [docs/data.md](../data.md) `review.author_display`·'서비스마다 둔 멱등 기록 표', [docs/security/asvs/catalog-review.md](../security/asvs/catalog-review.md) 2.3.2·14.2.6, ADR-0063, ADR-0146, ADR-0337
- **관련 ID**: LCH-150, FR-016, FR-070

## 맥락

- 후기 작성자 표시는 닉네임 첫 글자와 `**`다(POL-042 ④). core-svc에는 닉네임을 읽을 길이 없어 운영 조립이 늘 `***`를 남겼다(`UnavailableFanProfile`).
- identity-svc에는 닉네임을 싣는 내부 gRPC가 둘 있다.
  - `FanAccountService.GetFanAccount`(팬 조회 SCR-066): 닉네임과 함께 회원 코드·가린 이름·휴대폰·이메일·로그인 수단·병합 이력을 준다. 같은 서비스에 원문을 여는 `UnmaskFanAccount`가 있고, 부르는 쪽은 ops-svc만이다(접속기록을 남긴 뒤 화면에 준다).
  - `RecipientQueryService.BatchGetNicknames`(F-05-11 양도 받는 사람): 계정 ID 여럿의 **ACTIVE 계정 닉네임만** 준다. 부르는 쪽은 ticket-svc만이다.
- openapi는 후기 쓰기와 신고에 `IdempotencyKey`를 요구하지만, core-svc review 모듈은 키를 보지 않았다. 신고를 다시 보내면 `already-reported` 409, 불법 촬영물 신고로 가린 뒤 다시 보내면 404가 나 처음 응답을 받지 못했다(guidelines §4 '같은 키로 다시 요청이 들어오면 처음 커밋한 응답').

## 결정

1. **닉네임은 `BatchGetNicknames`로 쓸 때 한 번 읽는다.** core-svc는 후기를 쓸 때 계정 ID 하나로 부르고, 답의 같은 계정 줄 닉네임만 `maskAuthor`로 가려 `review.author_display`에 남긴다. 닉네임 원문은 저장하지 않는다.
   - ACTIVE가 아닌 계정(탈퇴 유예·병합·탈퇴)과 없는 계정은 답에 없으므로 `***`다. 탈퇴 유예 계정이 쓴 후기의 작성자를 드러내지 않는 쪽이 안전하다.
   - 데드라인은 500ms [가정](팬 알림 받는 사람 조회 `BatchGetRecipients`와 같은 값)이고, 요청의 남은 시간이 더 짧으면 그 값이다(`createGrpcClient`). gRPC 오류·데드라인 초과는 쓰기를 막지 않고 `***`로 떨어진다. 작성자 표시는 쓰기의 필수 값이 아니고, identity 장애가 후기 쓰기를 멈추면 안 된다. 떨어질 때는 운영 줄 `review-author-nickname-unavailable`(gRPC 상태만, 계정 ID·닉네임 없음)을 남긴다.
   - 주소는 이미 있는 `PEAKET_IDENTITY_GRPC_URL`이고 호출자 이름은 `core-svc`다. 새 환경 값은 없다.
2. **`FanAccountService`는 쓰지 않는다.** 그 응답은 가린 연락처·회원 코드·병합 이력까지 싣고, 같은 서비스에 원문 열기가 있다. 공개 게시물 표시에 그 서비스를 열면 core-svc가 필요 없는 개인정보를 받고(개인정보 보호법 §3⑥, ASVS 14.2.6), 메시·호출자 허용을 서비스 단위로 넓히면 원문 열기까지 닿는다. `BatchGetNicknames`는 닉네임 하나만 주고 ACTIVE 규칙을 identity가 지킨다.
3. **`BatchGetNicknames`의 부르는 쪽에 core-svc를 더한다.** proto 주석을 'ticket-svc·core-svc'로 고친다. identity-svc 서버의 호출자 확인(지금 `ticket-svc` 하나)과 메시 허용(`deploy/platform/mesh/port-allow.yaml`의 `RecipientQueryService`, 메서드 단위로 `BatchGetNicknames`만)은 identity-svc·배포 담당이 맞춘다. 그 전에는 내부 토큰을 쓰는 조립(데모·운영)에서 core-svc 호출이 `PERMISSION_DENIED`이고 결정 1대로 `***`다.
4. **후기 쓰기·신고는 플랫폼 멱등 모듈로 키를 저장한다.** 작업 이름은 `CREATE_REVIEW`·`CREATE_REVIEW_REPORT`이고 core-svc `idempotency_record`의 CHECK와 팬 경로 역할 `core_app`의 행 보안 정책에 더한다(core `0072`, ADR-0337 결정 1).
   - 키 행은 `IdempotencyStore.run`으로 후기·신고 행과 같은 트랜잭션의 첫 쓰기다. 아무것도 바꾸지 않은 실패(자격 403, 409, 422, 429, 503)는 키 행도 남기지 않는다.
   - 업무 검사(이미 쓴 회차·이미 신고·가린 후기) 앞에서 기록을 먼저 읽는다. 같은 키·같은 지문이면 처음 결과를 다시 만든다: 후기는 저장된 후기를 읽어 같은 201 본문과 `Location`, 신고는 `{reportId}`다. CS 건 요청·알림은 다시 내지 않는다. 다른 지문은 422 `idempotency-key-reused`다.
   - 같은 키가 동시에 오면 둘째 요청은 키 행에서 기다린 뒤(1초 [가정]) 재생하거나 409 `idempotency-request-in-progress`다. 둘째 요청이 업무 검사에서 첫 요청의 커밋을 먼저 보면(이미 쓴 회차·이미 신고) 기록을 한 번 더 읽어 재생한다.
   - 재생할 후기가 그사이 지워졌거나 파기됐으면 404 `not-found`다 [가정]. 24시간 안에 쓰고 지운 뒤 같은 키를 다시 보낸 경우이고, 처음 응답을 다시 만들 자료가 없다.

## 검토한 대안

- **`GetFanAccount`를 쓰고 core-svc가 `status`로 ACTIVE를 거른다**: 감독 지시의 첫 안이었다. 받는 값이 넓고 원문 열기와 같은 서비스라 결정 2의 까닭으로 버렸다.
- **목록을 읽을 때마다 닉네임을 묻는다**: 닉네임을 바꾸면 바로 반영되지만, 공개 목록·요약(CDN 캐시 경로)이 identity에 매번 닿고 장애가 목록을 늦춘다. 쓸 때 한 번 읽어 가린 값만 남기는 지금 칸(`author_display`)을 그대로 쓴다. 닉네임을 바꾼 뒤의 표시 갱신은 하지 않는다.
- **identity 장애 때 쓰기를 503으로 닫는다**: 작성자 표시 한 칸 때문에 후기 쓰기가 멈춘다. `***`는 정본이 이미 허용한 표시다(data.md `author_display`).
- **review 모듈 자체 멱등 표**: ops-svc 통보(F-07-11)는 메모리 조립이 없어 자기 표를 썼지만, core-svc에는 역할별 행 보안을 갖춘 공용 `idempotency_record`와 support 모듈의 같은 꼴이 있어 그것을 쓴다.

## 결과와 트레이드오프

- 이미 쓴 후기의 `***`는 다시 채우지 않는다. 결정 3의 서버·메시 허용이 들어가기 전까지는 운영·데모의 새 후기도 `***`다.
- 키가 없는 후기 쓰기·신고 요청은 이제 400이다. 생성 클라이언트(`packages/api-client`)는 두 작업에 키를 이미 붙이므로 화면은 바뀌지 않는다.
- 0072는 CHECK와 `core_app` 정책을 다시 만든다. 같은 표의 작업을 더하는 다른 마이그레이션과 합칠 때는 두 목록을 합친다.

## 되돌릴 조건과 확인

- identity가 core-svc 호출을 허용한 뒤에도 `review-author-nickname-unavailable`가 쓰기의 1%를 넘으면 데드라인과 의존 경로를 다시 본다.
- 운영에서 후기 쓰기 재생이 다른 작성자의 후기를 돌려준 사례가 하나라도 나오면, 굿즈 작업처럼(guidelines §4 예외 셋째) 결과 참조의 소유 계정을 대조하고 404로 닫는다.
- **확인**: 단위 시험 `LCH-150 NICK-01·NICK-02·IDEM-01·IDEM-02·MIG-72`, 실제 PostgreSQL `LCH-150 IDEM-INT ①`(계획 F-07-10 '잔여 2026-12-03').
