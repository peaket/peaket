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
| PI-14 | 종류마다 글과 가는 곳이 맞다(§2.1). 모르는 종류는 "새 알림이 있습니다"로 보이고 이동하지 않는다. 시각은 KST다. 사유는 글자로만 그린다(HTML로 해석하지 않는다) |
| PI-15 | 알림을 누르면 읽음을 보내고 그 화면으로 간다. 읽음이 실패해도 이동한다. [모두 읽음]은 성공하면 배지와 표시가 사라지고, 실패하면 그대로 남고 알린다 |
| PI-16 | 화면이 보일 때 1분마다 수를 다시 묻고, 숨으면 멈췄다가 다시 보이면 바로 묻는다. 자동 조회의 401은 세션을 늘리지 않고, 로그인 화면으로 보내지도 않는다(ADR-0505) |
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
| I-05 | 라우트 | `deploy/gateways` 생성물, `tools/local/partner-gateway.mjs`(필요할 때만) |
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

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T11:39+09:00 | 2026-12-22T11:49+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
