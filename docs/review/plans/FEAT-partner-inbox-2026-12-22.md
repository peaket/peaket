# 기능 계획: FEAT-partner-inbox-2026-12-22(파트너 콘솔 알림함, SCR-062)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: worktree `.claude/worktrees/web-0503`, 가지 `feature/partner-inbox-2026-12-22`, 기준 `develop` = `115465af4`.
- **Batch-Grade: B [가정]**. 판매 승인 트랜잭션에 넣기 하나가 더해진다. 돈·좌석·순번의 상태는 바꾸지 않는다. 다른 판매자의 알림이 섞이지 않는 것은 A에 준해 시험한다.
- **차례**: 계획 → 시험(구현 전 실패 확인) → 시험 리뷰(고정) → 구현 → 기록(ADR-0372).
- **정본**: ADR-0509, d5 §3.2·§9.1, docs/features/notify.md, docs/data.md, docs/security/asvs/notify.md.

## 1. 지금 상태

| # | 확인한 것 | 자리 |
| --- | --- | --- |
| P-01 | 셸은 `notifications={null}`이면 알림 버튼을 그리지 않는다 | `apps/partner/src/widgets/partner-shell/ShellFrame.tsx`, ds `PartnerShell` |
| P-02 | 승인·반려는 `withLockedProduction` 안의 `tx.approve`·`tx.reject`다. DB 역할은 `core_ops`다 | `services/core-svc/src/modules/catalog/application/{approve,reject}-sale-review.ts` |
| P-03 | `REJECTED`를 다시 반려하면 사유만 바뀐다. `REJECTED`에서 바로 승인도 된다 | 같은 파일 |
| P-04 | 웹훅 발송기는 배달을 `DEAD`로 적고, 조건이 맞으면 주소를 `DISABLED`(FAILING)로 바꾼다. DB 역할은 `core_notify`다. 이미 꺼진 주소의 남은 배달도 `DEAD`(`endpoint-disabled`)가 된다 | `modules/notify/application/dispatcher.ts`, `main.ts:600` |
| P-05 | 지급 연기는 `POST /internal/v1/notify/partner-events`가 `partner_notification`에 적는다(`core_notify`) | `modules/notify/application/partner-notices.ts` |
| P-06 | 팬 알림함의 목록·안 읽은 수·읽음 API와 커서 규칙이 있다 | `modules/notify/inbound/fan-notification-inbox.controller.ts` |

## 2. 수용 기준

| ID | 기준 |
| --- | --- |
| PI-01 | 판매 승인·반려가 커밋되면 그 판매자의 알림 한 줄이 같은 트랜잭션에 생긴다. 트랜잭션이 되돌려지면 알림도 없다. 409·422로 거절된 요청은 알림을 만들지 않는다 |
| PI-02 | 이미 `REJECTED`인 공연을 같은 사유로 다시 반려하면 새 알림이 없고, 사유가 다르면 새 알림이 생긴다. 반려 뒤 승인, 재승인도 저마다 한 줄이다. 재승인·변경 반려는 글로 구별된다 |
| PI-03 | 판매자 정보 변경 요청이 승인·반려되면 한 줄이 같은 트랜잭션에 생긴다 |
| PI-04 | 웹훅 배달이 재시도를 다 쓰고 `DEAD`가 되면 그 주소·그 KST 날짜에 한 줄이다. 같은 날 여러 건이어도 한 줄이다. `endpoint-disabled`로 끝난 배달은 알림을 만들지 않는다. KST 자정 앞뒤는 다른 날이다 |
| PI-05 | 주소가 FAILING으로 꺼지면 한 줄이 생긴다. 파트너가 스스로 끈 것은 알리지 않는다. 다시 켠 뒤 또 꺼지면 새 줄이다 |
| PI-06 | 지급 연기 입구가 새 알림을 받으면 한 줄이 생긴다. 같은 `noticeId`가 다시 와도 한 줄이다. 메일 발송 결과와 무관하다 |
| PI-07 | `GET /v1/partner/notifications`는 자기 판매자의 알림만 새것부터 준다(만든 시각, ID 순 커서, 기본 20·최대 50). 항목은 `notificationId, kind, vars, targetId, createdAt, readAt`뿐이다. `readAt`은 부른 사람의 것이다. 커서가 틀리면 400이다 |
| PI-08 | `GET /v1/partner/notification-unread-count`는 부른 사람이 읽지 않은 수를 준다. 100 이상은 `{ count: 100, capped: true }`다 |
| PI-09 | `POST /v1/partner/notifications/{id}/read`와 `POST /v1/partner/notification-read-all`은 부른 사람의 읽음만 적고 204다. 다시 불러도 첫 읽은 시각이 남는다. 다른 판매자의 것·없는 ID·꼴이 틀린 ID는 같은 404다. 모두 읽음은 요청이 시작된 뒤 생긴 알림을 읽음으로 만들지 않는다 |
| PI-10 | 판매자 경계는 세션의 `tenantId`와 DB 행 보안(RLS) 둘 다로 지킨다. 파트너 역할은 알림을 넣거나 고치거나 지울 수 없고, 운영·발송 역할은 넣기만 한다. 읽음 표에는 자기 판매자의 알림에만 넣을 수 있다 |
| PI-11 | 두 역할(`partner_admin`·`partner_member`) 모두 읽는다. 신원 없음은 401이고 응답은 `private, no-store`다 |
| PI-12 | 실제 화면의 위 바에 알림 버튼이 돌아온다. 읽지 않은 수를 배지로 보이고 100 이상은 `99+`다. 0이면 배지가 없다. 수를 읽지 못하면 배지 없이 버튼만 보이고 0건이라고 말하지 않는다 |
| PI-13 | 알림함을 열면 목록을 읽는다. 읽는 중·빈 목록("아직 알림이 없습니다")·실패([다시 시도])가 저마다 다르게 보인다. 다음 쪽이 있으면 [더 보기]가 있다. 알림함 아래에 "정산·회차 취소·긴급 공지는 아직 여기에 모이지 않습니다"를 보인다 |
| PI-14 | 종류마다 글과 가는 곳이 맞다(§2.1). 모르는 종류는 "새 알림이 있습니다"로 보이고 이동하지 않는다. 시각은 KST다. `vars`의 날짜(`date`·`payoutDate`)는 "12월 24일(목)" 꼴로 보인다. 사유는 글자로만 그린다(HTML로 해석하지 않는다) |
| PI-15 | 알림을 누르면 읽음을 보내고 그 화면으로 간다. 읽음이 실패해도 이동한다. [모두 읽음]은 성공하면 배지와 표시가 사라지고, 실패하면 그대로 남고 알린다 |
| PI-16 | 화면이 보일 때 1분마다 수를 다시 묻고, 숨으면 멈췄다가 다시 보이면 바로 묻는다. 자동 조회는 사람 입력으로 치지 않는다. 사람 입력이 없는 동안의 401은 세션을 갱신하지 않고 로그인 화면으로 보내지도 않는다. 사람 입력이 있었던 뒤의 401은 ADR-0505의 규칙을 그대로 따른다 |
| PI-17 | `?state=` 시안의 그림은 바뀌지 않고 서버를 부르지 않는다 |
| PI-18 | 90일 [가정]이 지난 알림과 그 읽음은 정비 작업이 묶음으로 지운다. 89일째 것은 남는다 |

### 2.1 종류

| `kind` | 논리 열쇠 | `vars` | `targetId` | 글 | 가는 곳 |
| --- | --- | --- | --- | --- | --- |
| `SALE_REVIEW_APPROVED` | 공연 ID + 결정 시각 | `productionTitle`, `reapproval` | 공연 ID | 판매가 승인되었습니다 / 변경한 내용이 승인되었습니다 | 공연 개요 |
| `SALE_REVIEW_REJECTED` | 공연 ID + 결정 시각 | `productionTitle`, `reason`(200자에서 자름), `reapproval` | 공연 ID | 판매 승인이 반려되었습니다 / 변경 승인이 반려되었습니다 | 판매 승인 화면 |
| `SELLER_CHANGE_DECIDED` | 요청 ID | `result`(`APPROVED`·`REJECTED`) | 없음 | 판매자 정보 변경이 반영되었습니다 / 반려되었습니다 | 판매자 정보 |
| `WEBHOOK_DELIVERY_FAILED` | 주소 ID + KST 날짜 | `date` | 주소 ID | 웹훅을 받지 못한 건이 있습니다 | 웹훅 |
| `WEBHOOK_DISABLED` | 주소 ID + 끈 시각 | 없음 | 주소 ID | 계속 실패해 웹훅 보내기를 멈췄습니다 | 웹훅 |
| `PAYOUT_POSTPONED` | `noticeId` | `payoutDate` | 없음 | 정산 지급일이 바뀌었습니다 | 정산 계좌 |

`vars`에는 이메일·전화·계좌·금액·웹훅 주소·비밀을 싣지 않는다. 판매자 변경의 반려 사유는 싣지 않고 그 화면이 보인다.

## 3. 손댈 자리

| # | 일 | 자리 |
| --- | --- | --- |
| I-01 | 계약과 생성물(시험 커밋) | `docs/api/openapi.yaml`, `packages/contracts`·`packages/api-client` gen |
| I-02 | 표 둘·RLS·권한. 마이그레이션은 앞 코드와 함께 돌 수 있게 더하기만 한다 | `services/core-svc/migrations/`, `modules/notify/adapters/db/schema.ts` |
| I-03 | 넣기 도우미와 원천 넷(승인·반려, 판매자 변경, 웹훅, 지급 연기). 다른 컨텍스트에는 `modules/notify/index.ts`로만 내놓는다 | `modules/notify`, `modules/catalog` |
| I-04 | 읽기 API 넷 | `modules/notify/inbound/`, `application/` |
| I-05 | 라우트 | 원천 `deploy/gateways/routes/gw-partner.yaml`에 규칙을 더하고 생성기를 돌린다. 로컬 게이트웨이는 고칠 것이 없다 |
| I-06 | 화면 | `apps/partner/src/entities/notification`, `widgets/partner-shell`, ds `PartnerShell` 알림함 |
| I-07 | 정비 작업 | `services/core-svc/src/maintenance-tasks.ts` |
| I-08 | 정본 글 | `docs/data.md`, notify.md 새 절 §4.17, d5 §3.2·§9.1의 구현 상태, `docs/security/asvs/notify.md` |

### 3.1 운영 확인

| 무엇 | 지표·로그 | 기준 | 확인 |
| --- | --- | --- | --- |
| 알림이 쌓인다 | `partner_inbox_created_total{kind}` | 승인·반려가 있는 날 0이면 이상 | 승인 뒤 콘솔의 알림함을 연다 |
| 읽기 API | 경로별 요청 수·지연·5xx | 기존 HTTP 경보 | 배지와 목록을 본다 |
| 지우기 | 정비 작업의 지운 줄 수 | 90일 지난 줄 0 | 정비 작업 로그 |

### 3.2 보안 항목(정본은 docs/security/asvs/notify.md)

| 항목 | 이 기능에서 |
| --- | --- |
| v5.0.0-8.2.2(남의 데이터) | 세션의 판매자와 RLS 둘로 막는다. 남의 것과 없는 것은 같은 404다(PI-09·PI-10) |
| v5.0.0-8.3.1(서버에서 인가) | 역할과 판매자는 서버가 정한다. 화면의 값을 받지 않는다 |
| v5.0.0-1.2.1(출력 인코딩) | 운영자가 쓴 반려 사유는 글자로만 그린다(PI-14) |
| v5.0.0-14.2.6(최소 데이터) | 이메일·계좌·금액·웹훅 주소를 싣지 않는다 |
| v5.0.0-14.2.7(보존) | 90일 뒤 지운다(PI-18) |

## 4. 하지 않는 것

- 정산서 통지·지급 완료·이의 결과·KYC, 회차 취소 판정, 긴급 공지와 그 팝업은 다음 묶음이다. payment-svc 사건을 core-svc가 받는 길과 ops-svc의 새 입구가 필요하다.
- 이메일을 새로 보내지 않는다.
- 이상 표시 요약은 할 일 카드가 이미 보이므로 넣지 않는다.
- 알림 끄기 설정은 두지 않는다. 거래·안전 알림이다.

## 5. 시험

| 기준 | 시험 자리 | 종류 |
| --- | --- | --- |
| PI-01~06 | core-svc `test/`(메모리)와 `test-int/`(실제 PostgreSQL, 실제 역할로 되돌림·동시 요청 포함). 저장소 둘은 같은 계약 파일로 본다 | HTTP 단위·통합 |
| PI-07~11 | core-svc HTTP 시험, RLS·권한은 통합 | HTTP 단위·통합 |
| PI-12~17 | `apps/partner`의 그리기 도우미(`shared/lib/render.test.*.mjs`)로 콘솔을 열어 누른다. 소스 글자 찾기로 대신하지 않는다 | 그리기 |
| PI-18 | 정비 작업 통합 시험 | 통합 |
| 끝에서 끝 | 도는 로컬 서버에서 관제가 반려·승인 → 파트너 두 계정의 알림함 → 한 사람만 읽음. 감독이 구현 뒤 한다 | 화면 확인 |

시험이 쓰는 실패 응답은 실제 처리기와 공용 가드가 주는 꼴을 확인해 맞춘다(앞 묶음의 RV-08).

## 6. 실패 확인

### 6.1 결과

구현이 없는 이 트리(제품 코드는 `0e1938781`과 같고 계약 생성물만 더했다)에서 돌렸다. '참고 구현'은 저장소 밖 새 폴더에 만든 사본에 버리는 구현을 넣은 것이고 커밋하지 않았다. 맞는 구현이면 통과할 수 있는지만 본다.

| 시험(그 작업 공간 폴더에서) | 개수 | 구현 전 | 실패한 까닭 | 참고 구현 |
| --- | --- | --- | --- | --- |
| `vitest run test/partner-inbox.http.test.ts`(core-svc, 메모리) | 27(공용 사례 26 + 개수 확인 1) | 26 실패, 1 통과 | 네 경로가 없어 404다 | 27 통과 |
| `vitest run --config vitest.integration.config.mjs test-int/partner-inbox.int.test.ts`(core-svc, 실제 PostgreSQL) | 47(공용 사례 26 + DB 21) | 47 실패 | 네 경로가 404이고 `partner_inbox` 표가 없다 | 47 통과 |
| `node --test src/widgets/partner-shell/inbox.test.mjs`(apps/partner) | 34 | 34 실패 | 실제 화면에 알림함 버튼이 없고 수를 묻지 않는다 | 34 통과 |
| `node --test src/widgets/partner-shell/preview-shell.test.mjs`(apps/partner) | 12 | 1 실패(SA-11 ①), 11 통과 | 알림함 버튼이 없다 | 12 통과 |
| `node --test deploy/gateways/test/route-contract.test.mjs`의 'PI-07 PI-08 PI-09' | 1 | 1 실패 | 원천 라우트에 네 경로가 없다 | 돌리지 않음 |
| `vitest run --config vitest.integration.config.mjs`로 `test-int/maintenance-round.int.test.ts`와 `test-int/sale-eligibility.int.test.ts`(core-svc) | 3, 24 | 저마다 1 실패(정비 일 목록), 나머지 통과 | `partner-inbox-purge`가 목록에 없다 | 3, 24 모두 통과 |

- PI-17 ①은 지금도 통과한다. 시안의 알림함 글과 '서버를 부르지 않는다'를 바뀌지 않게 붙드는 시험이다.
- 계약 생성물 대조(`gen:check` 둘), api-client 시험 129개, core-svc 타입 검사는 통과했다. 문서 점검의 오류 13건은 이 묶음 전과 같다.
- 라우트를 더하기 전(I-05)까지 `gateway-routes.mjs --check`, 라우트 대조 시험 'W7-WIR-05 …', `tools/ci`의 생성 라우트 시험 셋(D-T42 ①②, D-T42 ③, ASVS v5.0.0-3.5.3)도 네 경로 때문에 실패한다.

틀린 구현을 하나씩 넣어 본 결과(사본):

| 넣어 본 구현 | 실패한 시험 |
| --- | --- |
| 날짜를 UTC로 셈 | PI-04 ①③ |
| 같은 사유의 다시 반려도 알림 / 자른 사유로 견줌 / 200자를 UTF-16 단위로 자름 | PI-02 ① / ④ / ④ |
| 읽음을 사람이 아니라 판매자로 셈 | PI-08 ①, PI-09 ①③ |
| 꺼짐 알림의 열쇠가 주소뿐 | PI-05 ③ |
| 판매자 변경 결과를 `APPLIED` 그대로 내보냄 | PI-03 ① |
| 꼴이 틀린 ID를 400으로 | PI-09 ② |
| 읽기에 앱의 판매자 조건이 없음(RLS만) | PI-10 ⑥ |
| 읽음 표의 RLS가 아무 알림이나 받음 | PI-10 ③ |
| 모두 읽음에 시각 경계가 없음 | PI-09 ⑥ |
| 파트너가 끈 주소에도 꺼짐 알림 | PI-05 ⑥ |
| 배달과 알림을 따로 커밋 | PI-04 ①⑤⑦ |
| 정비가 한 묶음만 지움 | PI-18 |
| 운영·발송 역할이 알림을 읽을 수 있음 | PI-10 ④ 둘 |
| 겹친 알림을 오류로 다룸 | PI-04 ②③⑤⑥, PI-05 ①③④⑤ |
| 화면: 첫 그림에 시안의 3 / 100 이상을 '100'으로 | PI-12 ⑦ / ③ |
| 화면: 읽는 중에 빈 목록 글 / 더 보기가 앞 쪽을 지움 | PI-13 ①③ / ④ |
| 화면: 공연 이름·사유를 HTML로 해석 / UTC 시각 | PI-14 ⑪을 포함한 18개 / PI-14 ①~⑨ |
| 화면: 모르는 종류의 글이 없음 / 모르는 종류도 이동 | PI-14 ⑩ / ⑩ |
| 화면: 읽음 뒤 배지가 그대로 / 읽음이 끝나야만 이동 | PI-15 ① / ①~④ |
| 화면: 모두 읽음이 실패해도 배지를 지움 / 실패를 알리지 않음 | PI-15 ⑥⑦ / ⑥⑦ |
| 화면: 숨어도 물음 / 다시 보일 때마다 주기가 쌓임 | PI-16 ② / ② |
| 화면: 수를 읽지 못하면 속으로 0으로 둠 | 통과한다. 보이는 것이 같다(배지 없음, 0건이라는 글 없음) |

### 6.2 시험이 정한 공개 인터페이스

- **서버의 입구는 이미 있는 것뿐이다**: HTTP 네 경로와 원천 경로, `app.get(WebhookDispatcher).processDue(now, limit)`, `app.get(PartnerNotificationWorker).processRound(now)`, `AppModule.register`의 지금 옵션. 새 모듈·저장소·포트 이름은 정하지 않았다.
- 메모리 조립은 `AppModule.register({ memory: true, catalog, notify: { store: MemoryWebhookStore, fanNotify: { partnerNotices: MemoryPartnerNoticeStore } } })`로 넘긴 저장소의 원천이 모두 같은 알림함으로 모여야 한다. 계약 시험은 저장소를 직접 부르지 않고 HTTP로 메모리와 PostgreSQL에 똑같이 돈다(`test/partner-inbox-contract.ts`).
- **DB 표와 칸**(되돌림·권한·지우기 시험이 SQL로 심고 본다):
  - `partner_inbox(id uuid, promoter_id uuid, logical_key text, kind text, vars jsonb, target_id, created_at timestamptz)`
  - `partner_inbox_read(notification_id uuid, account_id uuid, read_at timestamptz)`. `promoter_id`는 두어도 되고 안 두어도 된다.
  - 그 밖의 칸을 더하면 기본값이 있어야 한다.
- **정비 일 이름**은 `partner-inbox-purge`이고 매일(`daily`) 돈다. `CORE_MAINTENANCE_TASK_NAMES`에도 넣고, 목록에서 `partner-notification-purge` 바로 뒤에 둔다.
- **오류 이름**: 틀린 커서는 400 `invalid-cursor`, 읽음의 404는 `notification-not-found`(계약의 오류 목록에 더했다). limit 1~50 밖은 400이고 이름은 정하지 않았다.
- **화면의 보이는 이름**: 위 바 버튼의 이름은 '알림함'으로 시작하고 수를 알면 그 수가 든다(지금 ds의 '알림함 3건' 꼴). 100 이상은 이름에 '100'을 쓰지 않는다. 배지는 버튼 안의 글이다. 알림함은 이름이 '알림함'인 `dialog`, 버튼은 [모두 읽음]·[더 보기]·[다시 시도]다. 읽지 않은 알림에는 지금처럼 '읽지 않음' 글이 있고, 모두 읽음의 실패는 `role="alert"`다.
- 링크로 가든 라우터로 가든 구현이 고른다. 배지를 스스로 줄이든 다시 묻든 구현이 고른다.
- 그리기 도우미에 `s.show(false|true)`(탭 숨기기·보이기)를 더했고, `s.click`은 눌러서 따라간 링크 주소를 돌려준다. 멈춘 시계에서도 기다림이 끝나게 `until`의 한도는 `performance.now()`로 잰다.

### 6.3 고친 기존 시험

| 시험 | 고친 것 | 까닭 |
| --- | --- | --- |
| `preview-shell.test.mjs` SA-11 ① | '알림 버튼도 알림 글도 없다'를 '서버의 수를 보이고 시안 알림은 없다'로 바꿨다 | ADR-0509가 버튼을 되돌린다. 확인하지 않은 값을 보이지 않는다는 뜻은 남겼다 |
| `render.test.console.mjs`의 `MOCK_WORDS` | '알림함'을 빼고 시안 알림의 글 넷을 넣었다 | 버튼 이름이 '알림함'이라 SA-05·SA-07이 맞는 화면을 떨어뜨린다 |
| 정비 일 목록을 보는 통합 시험 둘 | `partner-inbox-purge`를 더했다 | 목록이 꼭 같은지 본다 |

### 6.4 계획·코드와 어긋나거나 정하지 못한 점

- **라우트(I-05)**: 생성물만으로는 안 된다. 원천 `deploy/gateways/routes/gw-partner.yaml`에 core-svc로 가는 규칙을 더해야 생성기가 돈다. 로컬 게이트웨이는 `/v1/partner/` 나머지를 이미 core-svc로 보내므로 고칠 것이 없다.
- **판매자 정보 변경(P 표에 없음)**: `DrizzlePromoterStore.decideSellerChange`의 트랜잭션은 `core_ops`로 돌지만 `app.tenant_id`를 걸지 않는다(판매 승인은 건다). 넣기 정책을 테넌트로 좁히면 이 길에서 거절된다.
- **웹훅 발송기**: 배달을 `DEAD`로 적는 트랜잭션과 주소를 끄는 트랜잭션은 따로다. 그래서 실패 알림은 앞쪽, 꺼짐 알림은 뒤쪽과 묶이는 것으로 보았다(PI-04 ⑤, PI-05 ④). 시험은 `main.ts`가 따로 만드는 발송기도 본다(PI-04 ⑦).
- **파트너가 먼저 끈 주소**: PostgreSQL에서는 끄기가 0행이라 구별되지만 `MemoryWebhookStore.disableEndpoint`는 덮어쓴다. 이 경쟁은 PostgreSQL에서만 본다(PI-05 ⑥).
- **권한**: 마이그레이션 0004의 기본 권한 때문에 새 표는 `core_app`이 읽을 수 있게 태어난다. 거두거나 행 보안으로 막아야 한다(PI-10 ⑤).
- **PI-16의 401**: ADR-0505 결정 1은 지난 갱신 뒤 사람 입력이 있었으면 갱신을 허락한다. 그래서 '입력이 없는 동안의 주기 조회'만 시험한다(④). 입력이 있었던 뒤의 주기 조회가 401을 받을 때 갱신해도 되는지는 계획에 없어 시험하지 않았다.
- **날짜 값의 표시**: §2.1의 글에 `date`·`payoutDate`를 어떻게 보일지 없어, 화면 시험은 공연 이름과 사유만 본다.
- **지표** `partner_inbox_created_total{kind}`(§3.1)는 수용 기준이 아니라 시험하지 않았다.
- PI-04 ⑦은 `dist/main.js`를 실제로 띄운다. PC가 바쁠 때 한 번 90초 안에 뜨지 않아, 뜬 것을 확인한 뒤 배달을 심도록 나눴다(뜨기 120초, 처리 60초 한도). 그 뒤 두 번은 모두 바라던 결과였다.
- 정비가 '묶음으로' 지우는지는 12,000줄이 한 번에 다 지워지는 것으로만 본다. 한 문장으로 지워도 통과한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T11:39+09:00 | 2026-12-22T11:49+09:00 |
| test | ab7843b68bae11d55 | claude-opus-5-6 | 2026-12-22T11:50+09:00 | 2026-12-22T13:03+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
