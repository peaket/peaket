# UI 연결 완성 계획 (부분 15 · 미연결 7 · 화면없음 2)

- **목표**: 디자인한 화면(SCR) 가운데 실제 기능에 닿지 않는 24개를, 화면 → API → 서버 핸들러까지 연결해 "연결"로 만든다.
- **정본**: `docs/design/d5-screen-blueprint.md`(화면), `docs/api/openapi.yaml`(계약), `docs/features/*`(동작), `docs/frontend.md`(화면 구조).
- **지시**: 2026-12-01 소유자가 "부분·미연결·화면없음 모두 개발 완료"를 지시했다. 이에 따라 아래 동결 기능도 이 계획의 범위에 넣는다(동결 표시는 `docs/BUILD_ORDER.md`에 남아 있으므로, 완료 때 그 상태도 함께 고친다).
- **금지**: 없는 API를 화면에서 먼저 부르게 두지 않는다(계약만 있는 경로는 서버를 먼저 만든다). 목 데이터를 남긴 채 "연결"로 세지 않는다.

## 완료의 정의 (항목마다)

1. 화면이 실제 API를 호출하고, 응답으로 목록·상세·동작이 채워진다. 목·fixture 경로가 사라진다.
2. 계약이 없는 API는 `docs/api/openapi.yaml`에 계약을 먼저 더하고(생성물 `packages/contracts`·`packages/api-client` 갱신), 서버 핸들러·시험을 만든다.
3. 시험: 서버 단위·통합(필요하면 Docker), 화면 단위(node --test/Vitest), 계약 생성물 `gen:check`.
4. `pnpm typecheck`, `pnpm lint`, 해당 패키지 시험 통과.
5. 브라우저 확인(데모 클러스터) 또는 Playwright 대조. 못 하면 그 사실을 기록한다.
6. 커밋 메시지에 SCR·기능 ID를 단다.

## 묶음 1 — 인증·핵심 404·스캐너 (5)

| # | SCR | 할 일 | 서버 |
|---|---|---|---|
| 1 | SCR-020 파트너 로그인 | `LoginCard`를 `POST /v1/partner/auth/sessions`(비밀번호·TOTP 2단계)에 연결, 쿠키 세션 확인, 실패·잠금 상태를 서버 응답으로 | 있음 |
| 2 | SCR-028 관제 로그인 | `LoginPage`를 `POST /v1/ops/auth/sessions` + `GET /v1/ops/auth/sessions/me`에 연결, `/me`의 세션·역할을 서버 값으로 | 있음 |
| 3 | SCR-055 주문 상세 | 목업 `getOrderHistory` 대신 `GET /v1/orders/{orderId}`·`GET /v1/shop/orders/{orderId}`, 404 처리 | 있음 |
| 4 | SCR-021 공연 수정 | 수정 모드도 실제 `GET /v1/partner/productions/{id}`로 그리고, 목업 공연은 `?state=` 미리보기로만 | 있음 |
| 5 | 스캐너 | 배포 기본을 실제 연결로(`VITE_SCANNER_LIVE=1`), `?live=0`은 퍼블리싱 미리보기로 남김 | 있음 |

## 묶음 2 — 서버가 없는 갈래 (7)

| # | SCR | 할 일 | 서버 |
|---|---|---|---|
| 6 | SCR-015 굿즈 스토어 | 팬 상품 목록·상세·장바구니·주문·결제. `/v1/shop/products`·`/v1/shop/orders` 구현 | 신규 |
| 7 | SCR-023 주문·배송 탭 | 파트너 `merch-order-stats`·`merch-order-items`·배송·픽업·내보내기 8경로 | 신규 |
| 8 | SCR-056 고객센터 | `/v1/inquiries` 목록·상세·접수·메시지 + 화면 3개 | 신규 |
| 9 | SCR-045 CS 답변 | `POST /v1/ops/cases/{caseId}/replies` + 처리함 답변 패널 | 신규 |
| 10 | SCR-072 알림함 | `GET /v1/notifications`·읽음 처리 + `/my/notifications` 화면 | 신규 |
| 11 | SCR-068 공지·홈 구성 | `home-layout`·`notice-templates`·`partner-notices` + 화면 연결 | 신규 |
| 12 | 예약 제한 조회 | `GET /v1/booking-restrictions/me` + 대기실 사용 | 신규 |

## 묶음 3 — 서버는 있고 화면이 목업 (7)

| # | SCR | 할 일 |
|---|---|---|
| 13 | SCR-026 파트너 실시간 판매 | `live-snapshot` 1분 주기 조회로 교체 |
| 14 | SCR-027 정산 요약·부정 예매 | `report`·`fraud-report` 서버 + 화면 |
| 15 | SCR-037 현장 운영 탭 | `gate-status`·`flags` 서버 + 화면 |
| 16 | SCR-029 관제 위젯·입장 탭 | 위젯 7개 원천 연결, 입장 타일 |
| 17 | SCR-017 계정 설정 | 프로필·본인확인 상태·로그인 수단·수신 동의 API 연결 |
| 18 | SCR-042 소명 | 제한·회수 소명을 실제 `appeals`로 |
| 19 | SCR-054 알림 신청 탭 | `GET /v1/subscriptions`로 교체 |

## 묶음 4 — 동결 화면 (5)

| # | SCR | 할 일 |
|---|---|---|
| 20 | SCR-064 계정·세션 | `admin-accounts` 연결 |
| 21 | SCR-066 팬 조회 | `fan-lookups` 서버 + 화면 |
| 22 | SCR-032 법정 대응 | `compliance` data-requests·incidents·access-reviews 18경로 |
| 23 | SCR-073 알림 템플릿 | `notification-templates` 8경로 + 화면 |
| 24 | SCR-069~071 포렌식 내보내기 | `replay-export` 서버 연결 |

## 묶음 5 — 핸들러 없는 37경로 (2026-12-01 소유자 지시로 추가)

화면이 부르는데 서버 핸들러가 없는 37건이다. 계약(`docs/api/openapi.yaml`)은 이미 있으므로 서버만 만든다.

| 갈래 | 건수 | 경로 | 서비스 |
|---|---:|---|---|
| 법정 대응 | 18 | `/v1/ops/compliance/data-requests*`·`incidents*`·`access-reviews*`·`access-findings*`·`documents*`·`notices/{id}/documents` | ops-svc |
| 공지·홈 구성 | 9 | `/v1/ops/home-layout*`·`notice-templates*`·`partner-notices*` | ops-svc |
| 굿즈 배송·픽업 | 8 | `/v1/partner/merch-order-stats`·`merch-order-items*`·`merch-pickups`·`merch-shipment-imports`·`merch-delivery-exports` | core-svc |
| 예약 제한 조회 | 1 | `GET /v1/booking-restrictions/me` | core-svc support |
| 포렌식 내보내기 | 1 | `GET /v1/ops/fraud-cases/{caseId}/replay-export` | ops-svc |
| 공연 수정 저장 | 1 | `PATCH /v1/partner/productions/{productionId}`(계약·클라이언트는 있고 처리기만 없음, 2026-12-01 발견) | core-svc catalog |

순서: 예약 제한 → 굿즈 배송 → 공지·홈 구성 → 법정 대응 → 포렌식 → 공연 수정 저장. 각 갈래는 계약 → 시험 → 구현 → 화면 연결 순서다.

## 진행 로그

- **2026-12-01**: 파트너 로그인(SCR-020, `12de08f03`), 관제 로그인(SCR-028, `6ef7d1ce9`), 주문 상세(SCR-055, `552ddf3c8`), 공연 수정 읽기·저장(SCR-021, `86d7835b3`·`645fa45fe`), 스캐너(`55325280c`), 예매 제한 조회·전송(`6885e4351`·`d558ab661`), 굿즈 파트너 8경로(SCR-023, `30249f59c`), 공지 템플릿·긴급 공지(SCR-068, `7e907390c`) 완료. 홈 구성·팬 굿즈 상품 API·공연 수정 저장 화면은 진행 중.

## 순서와 원칙

- 묶음 1 → 2 → 3 → 4. 묶음 1은 작고 효과가 커서 먼저 끝낸다.
- 각 항목은 "계약 → 서버 시험 → 서버 구현 → 화면 시험 → 화면 구현 → 브라우저 확인" 순서다.
- 한 항목이 끝날 때마다 이 파일의 표에 완료 표시를 하고 커밋한다.
- 여러 항목이 같은 파일을 건드리면(예: `partner-live.ts`) 한 항목씩 끝내고 다음으로 간다.
