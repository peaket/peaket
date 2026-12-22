# 기능 계획: FEAT-partner-shell-account-2026-12-22(파트너 셸의 계정 정보·역할·로그아웃, SCR-020·SCR-062)

- **무엇**: 이 기능을 시작할 때 만든 작업 목록이다(docs/architecture.md §8.6). 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: worktree `.claude/worktrees/web-0503`, 가지 `feature/partner-shell-account-2026-12-22`, 기준 `develop` = `b7c2f141b`.
- **Batch-Grade: B [가정]**. 자기 계정의 표시 값을 읽고 이미 있는 로그아웃을 부른다. 돈·좌석·순번을 바꾸지 않는다.
- **차례**: 계획 → 시험(구현 전 실패 확인) → 시험 리뷰(고정) → 구현 → 기록(ADR-0372).
- **정본**: ADR-0508, d5 §3.2 파트너 셸, docs/features/identity.md §6, openapi `/v1/partner/auth/sessions/me`.
- **사용자 요청**: 파트너웹 14가지의 1번(계정 정보·메뉴)과 3번의 일부. 2번(알림)은 다음 묶음이다.

## 1. 지금 상태

| # | 확인한 것 | 자리 |
| --- | --- | --- |
| P-01 | 회사·이름·역할·알림이 시안 상수다 | `apps/partner/src/widgets/partner-shell/ShellFrame.tsx`, `src/entities/{partner-org,partner-user,notification}` |
| P-02 | 실제 데이터 화면도 역할을 `?role=`로 받는다(없으면 관리자) | `src/shared/lib/preview.ts` `resolveRole`, `*Live` 부품의 `isMember` |
| P-03 | '내 계정' 실제 화면의 프로필도 시안 상수다 | `src/_pages/partner-settings/ui/AccountPage.tsx` |
| P-04 | 로그아웃은 `/login` 링크다. 서버 경로는 있고 비밀번호를 바꿔야 하는 세션도 부를 수 있다 | ds `PartnerShell.tsx`, `admin-token.controller.ts:39` |
| P-05 | 관제에는 `GET /v1/ops/auth/sessions/me`가 있고 파트너에는 없다 | `docs/api/openapi.yaml` |

## 2. 수용 기준

| ID | 기준 |
| --- | --- |
| SA-01 | `GET /v1/partner/auth/sessions/me`는 로그인한 계정의 `displayName`(없으면 null)·`emailMasked`·`role`만 200으로 준다. 이메일 원문·계정 ID·판매자 ID·세션 ID는 본문에 없다. `Cache-Control: no-store` |
| SA-02 | 신원이 없거나 관제 토큰이면 401이다(공용 가드가 먼저 거절한다). 파트너 토큰인데 역할 판정이 관제 역할이면 403이다. 계정이 `ACTIVE`가 아니면 401이다. 비밀번호를 바꿔야 하는 세션은 200이다. 저장소 장애는 503 `admin-login-unavailable`(`Retry-After: 5`)이다 |
| SA-03 | 실제 데이터 화면의 위 바와 메뉴 서랍은 `seller.legalName`을, 계정 메뉴는 표시 이름·가린 이메일·역할·회사 이름을 보인다. 두 계정으로 바꿔 넣으면 글도 바뀐다 |
| SA-04 | 표시 이름이 null이거나 빈칸뿐이면 가린 이메일을 이름 자리에 쓴다. 동그란 글자는 이름(없으면 회사 이름, 그것도 없으면 이메일)의 첫 글자다. 한글·이모지·영문에서 글자가 깨지지 않는다(코드 포인트 단위) |
| SA-05 | 읽는 동안과 실패했을 때 시안 값('파트너 담당자', '(주)스텔라엔터테인먼트', 알림 3건)이 화면에 없다. 서버가 내려 주는 첫 그림에도 없다. 확인하지 못한 역할은 글로 보이지 않는다(위 바·계정 메뉴·프로필의 역할 자리를 비운다). 두 읽기 가운데 하나가 실패해도 다른 하나의 값은 보인다. 실패하면 메뉴에 "계정 정보를 불러오지 못했습니다"와 [다시 시도]를 보이고, 로그아웃은 된다 |
| SA-06 | 역할이 `partner_member`면 [팀 계정] 메뉴가 없고, 실제 데이터 화면의 관리자 전용 버튼이 이유 글과 함께 비활성이다. 관리자 전용 읽기도 부르지 않는다. 대상: `PayoutLive`·`SellerLive`·`SettlementLive`·`ShippingLive`·`RosterLive`·`SettleLive`·`WebhooksLive`·`LiveSaleReview`(판매 승인 요청·취소)·취소 요청. 공연 개요에는 관리자 전용 버튼·읽기가 없다. 역할 읽기가 실패해 관리자 화면을 그렸어도, 서버가 403을 주면 그 버튼을 끄고 이유 글을 보인다. 역할을 읽는 중에는 관리자 전용 읽기를 미룬다 |
| SA-07 | '내 계정' 실제 화면의 프로필은 SA-03과 같은 값이고, 셸과 화면이 같은 읽기 하나를 나눠 쓴다(요청이 두 번 나가지 않는다) |
| SA-08 | [로그아웃]은 묻지 않고 `DELETE`를 한 번 보낸다. 204·401이면 `/login`으로 `location.replace`한다. 보내는 중에 다시 눌러도 한 번만 간다. 계정 메뉴와 메뉴 서랍 둘 다 같다. 링크가 아니라 버튼이다 |
| SA-09 | 연결 실패·5xx·403이면 화면에 남고 `role="alert"`로 "로그아웃하지 못했습니다"와 [다시 시도]를 보인다. 다시 시도가 성공하면 SA-08과 같다 |
| SA-10 | 로그아웃하면 유휴 시각 기록(`peaket.partner.sessionTouchedAt`)을 지운다. 다른 탭은 다음 요청의 401로 로그인 화면에 간다(ADR-0505) |
| SA-11 | 알림함이 생기기 전까지 실제 데이터 화면에는 알림 버튼이 없다. 시안(`?state=`)에는 그대로 있다 |
| SA-12 | `?state=`가 있는 시안의 그림은 바뀌지 않는다(긴급 공지·유휴 경고·유휴 만료 대화상자 포함). 시안의 [로그아웃]은 서버를 부르지 않는다 |
| SA-13 | 파트너 로컬 게이트웨이와 배포 라우트(`deploy/gateways/routes/`)가 새 GET을 identity-svc로 보낸다 |

## 3. 손댈 자리

| # | 일 | 자리 |
| --- | --- | --- |
| I-01 | 계약과 생성물(시험이 컴파일되려면 먼저 있어야 해 시험 커밋에 넣는다) | `docs/api/openapi.yaml`, `packages/contracts`·`packages/api-client` gen |
| I-02 | 서버 읽기 | `services/identity-svc/src/modules/admin/`(`manage-account-security.ts` 옆 새 쓰임새, `admin-token.controller.ts`). 가리기는 있는 `maskAdminEmail`을 쓴다 |
| I-03 | 라우트 | `deploy/gateways/routes/` 원천과 생성물, `tools/local/partner-gateway.mjs` |
| I-04 | 셸 부품: 로그아웃을 함수로 받기, 알림 없음(null), 이메일 줄, 실패·다시 시도 | `packages/ds/src/components/PartnerShell/PartnerShell.tsx` |
| I-05 | 내 세션 읽기·나눠 쓰기·로그아웃 | `apps/partner/src/entities/partner-session/`(새 폴더), `src/widgets/partner-shell/ShellFrame.tsx` |
| I-06 | 역할 잇기와 프로필 | SA-06의 화면들, `AccountPage.tsx` |
| I-07 | 정본 글 | d5 §3.2(로그아웃·알림 버튼), identity.md §6, frontend.md의 셸 절, `docs/security/asvs/auth.md` 7.4.4·8.3.1·14.2.6 구현 자리 |

### 3.1 운영 확인

| 무엇 | 지표·로그 | 기준 | 확인 |
| --- | --- | --- | --- |
| 내 세션 읽기 | `route="/v1/partner/auth/sessions/me"` 상태별 요청 수·지연 | 5xx 비율은 기존 HTTP 경보로 본다 | 로그인 뒤 위 바의 이름을 본다 |
| 로그아웃 | 접속 기록 `event=LOGOUT, is_admin=1` | 화면의 로그아웃마다 한 줄 | 로그아웃 뒤 같은 쿠키로 부른 읽기가 401인지 본다 |

## 4. 하지 않는 것

- 파트너 알림함(저장소·API·화면)은 다음 묶음이다.
- 비밀번호 바꾸기·패스키 화면, 팀 계정 화면은 목업 연결 묶음이다.
- 등록 위저드의 브라우저 임시저장을 로그아웃 때 지우지 않는다. 남은 위험: 같은 브라우저를 다른 판매자가 쓰면 앞사람의 임시저장이 보일 수 있다. 공연 등록 화면 묶음(가지 feature/partner-wizard-input-2026-12-22의 계획)에서 계정별로 나눌지 정한다.

## 5. 시험

| 기준 | 시험 자리 | 종류 |
| --- | --- | --- |
| SA-01·02 | `services/identity-svc/test/` 새 HTTP 시험(메모리 저장소), `test-int/` 실제 DB 하나 | HTTP 단위·통합 |
| SA-03~05·07 | `apps/partner/src/entities/partner-session/*.test.mjs`, 셸 그리기 시험 | 단위·그리기 |
| SA-06 | 대상 화면 부품마다 실무자·관리자·읽는 중 셋. 버튼을 눌러 요청이 나가는지까지 본다 | 그리기 |
| SA-08~10 | 셸의 로그아웃 버튼을 실제로 눌러 요청 수·이동·오류 글을 본다 | 그리기 |
| SA-11·12 | 시안과 실제 화면의 그림 비교 | 그리기 |
| SA-13 | `tools/ci`의 라우트 시험, 로컬 게이트웨이 시험 | 단위 |
| 끝에서 끝 | 도는 로컬 서버에서 관리자·실무자 계정으로 로그인 → 이름·역할·메뉴 확인 → 로그아웃 → 같은 쿠키로 401. 감독이 구현 뒤 한다 | 화면 확인 |

배선 시험은 소스 글자를 찾는 것으로 대신하지 않는다. `FEAT-partner-wizard-input-2026-12-22`의 시험 리뷰 RV-01~RV-05에서 나온 빈틈이다.

## 6. 실패 확인

### 6.1 결과

구현이 없는 이 트리(제품 코드는 `f34ba2a1e`와 같다)에서 돌렸다. '참고 구현'은 저장소 밖 새 폴더에 만든 사본에 버리는 구현을 넣은 것이고 커밋하지 않았다. 맞는 구현이면 통과할 수 있는지만 본다.

| 시험(그 작업 공간 폴더에서) | 개수 | 구현 전 | 실패한 까닭 | 참고 구현 |
| --- | --- | --- | --- | --- |
| `vitest run test/partner-session-self-http.test.ts`(identity-svc) | 10 | 10 실패 | 새 GET이 없어 404다 | 10 통과 |
| `vitest run --config vitest.integration.config.mjs test-int/partner-session-self.int.test.ts`(identity-svc, 실제 PostgreSQL) | 1 | 1 실패 | 같다(404) | 1 통과 |
| `node --test src/entities/partner-session/shell-account.test.mjs`(apps/partner) | 16 | 16 실패 | 셸이 두 읽기를 부르지 않고 시안 값을 그린다. [로그아웃]이 링크다 | 16 통과 |
| `node --test src/_app/layouts/member-role.test.mjs`(apps/partner) | 38 | 38 실패 | 역할을 서버에서 읽지 않는다. 명단을 역할을 알기 전에 부른다 | 38 통과 |
| `node --test src/widgets/partner-shell/logout.test.mjs`(apps/partner) | 10 | 9 실패, 1 통과 | [로그아웃] 버튼이 없다(링크다) | 10 통과 |
| `node --test src/widgets/partner-shell/preview-shell.test.mjs`(apps/partner) | 11 | 1 실패, 10 통과 | 실제 화면에도 시안 회사 이름과 알림 버튼이 있다 | 11 통과 |
| `node --test deploy/gateways/test/route-contract.test.mjs`의 SA-13 ① | 1 | 1 실패 | 생성 라우트에 그 GET이 없다 | 생성기를 돌리면 통과 |
| `node --test tools/local/partner-gateway.test.mjs` | 2 | 2 통과 | 해당 없음 | 해당 없음 |

시험 리뷰를 고친 뒤의 수다. 화면 시험 네 파일은 75개이고 64개가 실패한다. 통합 시험과 SA-13은 시험 커밋에서 돌린 결과 그대로다(그 뒤 바꾸지 않았다).

지금도 통과하는 열셋(SA-10 ②, SA-11 ②, SA-12 ①~⑨, SA-13 ②③)은 이미 맞는 동작을 바뀌지 않게 붙드는 시험이다. 로컬 게이트웨이는 `/v1/partner/auth` 아래를 이미 identity-svc로 보내므로 I-03에서 고칠 것이 없다.

### 6.2 시험이 정한 공개 인터페이스

- 새 모듈·함수·속성 이름은 정하지 않았다. 구현이 고른다. 시험의 입구는 이미 있는 `_app/layouts/ConsoleLayout`(→ `ShellFrame`)과 각 페이지, HTTP 경로다. 그 밖에는 서버로 나간 요청, 문서 이동, 보이는 글만 본다.
- 보이는 이름: 버튼 [로그아웃](계정 메뉴·메뉴 서랍), [다시 시도], '계정 메뉴'·'파트너 메뉴' 대화상자 이름, 위 바 `ps-top`, 동그란 글자 `avatar`, '내 계정' 프로필의 네 이름표('이름 표시'·'업무용 이메일'·'역할'·'소속')는 지금 것을 그대로 쓴다.
- 실무자에게는 관리자 전용 버튼을 숨기지 않는다(d5 §3.2). `disabled`나 `aria-disabled`로 끄고, `aria-describedby`가 '파트너 관리자만'이 든 이유 글을 가리킨다. 지금 버튼을 숨기는 `ShippingLive`·`SettlementLive`·`WebhooksLive`는 바뀌어야 한다.
- 역할을 읽지 못해 관리자 화면을 그렸는데 서버가 쓰기에 역할 거절 403(`about:blank` 또는 `partner-admin-required`)을 주면, 누른 그 버튼을 끄고 같은 이유 글을 잇는다. 한곳에서 하든 화면마다 하든 구현이 고른다. 처리기마다 이름이 다르다(아래 표).
- 403 `reauth-required`는 재인증이 끝났다는 답이다. 버튼을 끄지 않고 다시 할 수 있어야 한다.
- 로그아웃을 한 번만 보내는 방법(버튼 끄기, 상태, ref)은 구현이 고른다. 시험은 누르기 하나가 끝나 다시 그려진 뒤에 또 누른다.
- 첫 그림은 react-dom의 `renderToString`이 만든 HTML과, 그 뒤 도우미가 그린 그림 모두에서 본다.
- 웹훅에서 끄는 버튼은 여섯이다: 새 웹훅 추가, 주소 저장, 웹훅 끄기, 서명 비밀 재발급, 구독 저장, 다시 보내기.
- 실제 화면은 주소의 `?role=`을 보지 않는다(ADR-0508 결정 3).
- 그리기 도우미는 `apps/partner/src/shared/lib/render.test.{harness,resolve,console}.mjs`다. 저장소에 jsdom이 없어 React 훅 실행부를 작게 흉내 낸다. react 내부 칸 하나에 기대므로 react를 올리면 함께 본다. 실제 브라우저의 초점·배치·CSS는 보지 못한다(끝에서 끝 확인의 몫).

역할이 모자랄 때 서버가 주는 403(처리기의 선언과 공용 가드를 코드로 읽어 확인했다. 실무자 계정으로 실제로 보내 보지는 않았다):

| 작업 | 처리기 | 역할 선언 | 역할 거절의 `type` |
| --- | --- | --- | --- |
| `PUT /v1/partner/payout-account` | payment-svc `partner-settlement.controller.ts` | `partner_admin`만 | `about:blank` |
| `POST /v1/partner/settlements/{statementId}/disputes`(상품·회차) | 같은 파일 | `partner_admin`만 | `about:blank` |
| `POST /v1/partner/seller-profile/change-requests` | core-svc `partner-home.controller.ts` | `partner_admin`만 | `about:blank` |
| 웹훅 쓰기 넷(등록·고치기·비밀 재발급·다시 보내기) | core-svc `partner-webhook.controller.ts` | `partner_admin`만 | `about:blank` |
| `POST /v1/partner/merch-delivery-exports` | core-svc `partner-merch.controller.ts` | `partner_admin`만 | `about:blank` |
| `POST`·`DELETE /v1/partner/productions/{productionId}/sale-review` | core-svc `partner-sale-review.controller.ts` | `partner_admin`만 | `about:blank` |
| `GET /v1/partner/events/{eventId}/attendees`, `GET`·`POST …/attendee-exports` | core-svc `partner-attendee-export.controller.ts` | `partner_admin`만 | `about:blank` |
| `POST /v1/partner/events/{eventId}/cancellation` | ops-svc `partner-event-cancellation.controller.ts` | 관리자·실무자 + `PartnerAdminGuard` | `partner-admin-required` |

- `about:blank`인 까닭: 공용 가드가 역할이 맞지 않으면 `ForbiddenException`을 던지고(`packages/platform/src/auth.ts`), 전역 필터가 이름 없는 오류를 `about:blank`로 바꾼다(`problem-filter.ts`).
- 재인증 토큰이 없거나 끝났으면 정산 계좌(`jwks-reauth-verifier.ts`)와 배송 명단(`merch-order.ts` `reauthRequired`)은 403 `reauth-required`다. 재인증 자체(`POST /v1/partner/auth/reauthentications`)는 실무자도 부를 수 있다.

### 6.3 고친 기존 시험

| 시험 | 고친 것 | 까닭 |
| --- | --- | --- |
| `cancellation-request/ui/wiring.test.mjs` 'SCR044_실무자_403은…' | '첫 방문에는 버튼이 켜져 있다'는 단언과 속성·변수 이름 글자를 그대로 찾는 단언 다섯을 뺐다. 주소의 역할을 쓰지 않는다는 단언은 남겼다 | 역할을 아는 계약이 생겨 처음부터 꺼진다. 동작은 SA-06 7-①이, 403 뒤에 꺼지는 것은 7-③이 눌러서 본다 |
| `event-wizard/ui/wiring.test.mjs` 'S-T41 ⑫ 파트너 실무자는…' | 이름의 '단추가 없고'를 '꺼지고'로 고치고 `memberDenied` 변수 이름을 찾는 단언 둘을 뺐다 | 실무자에게 버튼을 숨기지 않고 끈다(d5 §3.2). 동작은 SA-06 8이 눌러서 본다 |
| `partner-settings/ui/settings-frame.test.mjs` '팀 계정은 파트너 관리자에게만…' | 조건식 글자를 찾는 단언 하나를 뺐다 | SA-06과 SA-12 ③이 그려서 본다 |

### 6.4 기준과 다르거나 정하지 못한 점

- **SA-06 403 뒤 끄기에서 보지 않은 것**: 웹훅 [새 웹훅 추가]는 입력 화면만 열고, 그 뒤 [웹훅 등록]이 403일 때는 보지 않는다. 배송 명단과 정산 계좌는 패스키 창을 건너뛰고 서버가 재인증을 끝냈다고 답한 길로 본다.
- **SA-06 정산·명단 화면**: 아직 목업 공연 목록에서 회차 ID를 얻어, 시험도 목업 공연 `evt-lumen-2026`으로 연다.
- 계약에 GET을 더해, 라우트를 다시 만들기 전(I-03)까지 생성 라우트 대조(`gateway-routes.mjs --check`와 그것을 부르는 시험)가 어긋난다. `deploy/gateways/test/`에는 이 묶음 전부터 실패하던 시험 여섯이 따로 있다(`PUT /v1/events/{eventId}/purchase-session` 라우트 없음 등).

### 6.5 시험 리뷰를 고친 결과

새 빈 폴더의 사본에 참고 구현을 넣고, 리뷰가 통과한다고 적은 틀린 구현을 하나씩 넣어 다시 돌렸다. 바꾸지 않은 참고 구현은 화면 73개와 identity 10개가 모두 통과했다. RV-08·RV-09는 그 뒤 75개로 늘린 시험을 또 다른 새 사본에서 돌렸다.

| 지적 | 고친 것 | 넣어 본 구현 | 결과 |
| --- | --- | --- | --- |
| RV-01 | 도우미가 첫 서버 HTML과 그림마다의 글을 쌓고 `hasNoMock`이 모두 본다 | 첫 그림에만 시안 값 | 8개 실패 |
| RV-02 | SA-07이 위 바와 프로필 카드의 동그란 글자가 같은지 보고, `hasNoMock`이 화면 전체에서 '스'를 찾는다 | 프로필 카드에 시안 글자 | 8개 실패 |
| RV-03 | SA-06 화면 여덟에 '역할 읽기 500 + 쓰기 403' 시험 13개를 더했다 | 취소 요청이 403 뒤 버튼을 안 끔 | 7-③이 실패 |
| RV-03 | 같다 | 판매 승인이 403 뒤 버튼을 안 끔 | 8-③ 둘이 실패 |
| RV-04 | SA-05 ①②④가 위 바·계정 메뉴·프로필에 역할 글이 없는지 본다 | 모르는 역할을 위 바에, 또는 프로필에 관리자로 | 각각 3개 실패 |
| RV-05 | SA-12 ④~⑨: 긴급 공지·유휴 경고·유휴 만료 대화상자, 시안 로그아웃의 요청 0건 | 긴급 공지가 안 열림 / 유휴 둘이 안 열림 / 시안 로그아웃이 `DELETE`를 보냄 | 1 / 3 / 2개 실패 |
| RV-06 | SA-02 ②에 `INVITE_EXPIRED`를 더했다 | `INVITED`·`REMOVED`만 막음 | 1개 실패 |
| RV-07 | 꺼진 fieldset 안의 버튼은 눌리지 않게, 효과는 자식 먼저, 주석 바로잡음, SA-08 ⑤의 두 번째 누르기는 다시 그린 뒤 | 맞는 구현 둘(`useState`로 막기, fieldset으로 끄기) | 모두 통과 |
| RV-07 | 같다 | 두 번 누르면 두 번 보냄 | SA-08 ⑤ 실패 |
| SA-06 새 대상 | 판매 승인 요청·변경 취소 8-①~③ | 판매 승인이 역할을 안 봄 | 8-①이 실패 |
| RV-08 | 403 답을 위 §6.2 표의 실제 답으로 바꿨다(취소 요청만 이름이 있다) | `partner-admin-required`일 때만 끔(앞의 참고 구현) | 취소 요청을 뺀 ③ 12개가 실패 |
| RV-09 | 정산 계좌 1-④와 배송 명단 4-④: `reauth-required`면 버튼이 켜진 채이고 다시 보낼 수 있다 | 403이면 종류를 안 보고 끔 | 1-④·4-④가 실패 |
| RV-08·RV-09 | 같다 | 고친 참고 구현(`about:blank`·`partner-admin-required`만 역할 거절로 봄) | 75개 통과 |
| RV-10 | §6.3의 깨진 글을 고쳤다 | 해당 없음 | 해당 없음 |

RV-03의 변이 둘은 다른 화면의 403 처리도 함께 빼고 돌려, 그 화면들의 ③도 실패했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T08:43+09:00 | 2026-12-22T08:55+09:00 |
| test | a4c7620572cac5c4e | claude-opus-5-6 | 2026-12-22T08:56+09:00 | 2026-12-22T09:27+09:00 |
| review | affc26a959c301332 | claude-opus-5-6 | 2026-12-22T09:46+09:00 | 2026-12-22T10:02+09:00 |
| test | a4c7620572cac5c4e | claude-opus-5-6 | 2026-12-22T10:06+09:00 | 2026-12-22T10:24+09:00 |
| review | affc26a959c301332 | claude-opus-5-6 | 2026-12-22T10:24+09:00 | 2026-12-22T10:39+09:00 |
| test | a4c7620572cac5c4e | claude-opus-5-6 | 2026-12-22T10:41+09:00 | 2026-12-22T10:49+09:00 |
| review | affc26a959c301332 | claude-opus-5-6 | 2026-12-22T10:50+09:00 | 2026-12-22T10:59+09:00 |
| impl | a004adcb3e7ef0dbd | claude-opus-5-6 | 2026-12-22T11:00+09:00 | 2026-12-22T11:22+09:00 |

## 리뷰

### 시험 리뷰

#### 시험 리뷰: FEAT-partner-shell-account-2026-12-22 (시험 커밋 36fa3a6f8)

##### 판정: 고정 안 함

SA-01~SA-13마다 시험이 있고(공연 개요만 예외, 아래 (나)), 새 동작을 보는 시험은 맞는 까닭으로 실패한다. 부탁받은 틀린 구현 예 여덟 가운데 일곱은 시험이 잡는다. '시안 상수가 잠깐 보임'만 부분으로 잡는다. 읽는 중에 머무는 시안 값은 잡고, 첫 그림에만 나오는 시안 값은 놓친다. RV-01·RV-02를 고치면 고정할 수 있다. RV-03·RV-04도 같은 커밋에서 고치기를 권한다.

##### 지적

**RV-01 (막음) 첫 그림에 나온 시안 값을 보지 못한다 — SA-05**
- 자리: `shared/lib/render.test.harness.mjs`의 `open`, `entities/partner-session/shell-account.test.mjs`의 `hasNoMock`.
- 통과한 틀린 구현: 상태의 처음 값을 '파트너 담당자'·'(주)스텔라엔터테인먼트'로 두고 효과에서 비운 것. 다섯 파일이 모두 통과했다.
- 까닭: `open`이 여러 번 다시 그린 뒤에야 화면을 돌려준다. 실제로는 서버가 내려 준 HTML과 첫 그림에 시안 값이 보일 수 있다.
- 고칠 방법: 도우미가 그림마다 글을 `frames`에 쌓고, `hasNoMock`이 모든 그림을 본다. 사본에서 해 보니 참고 구현은 16개 모두 통과하고, 이 틀린 구현은 6개가 실패했다.

**RV-02 (막음) '내 계정' 카드의 동그란 글자가 시안 '스'로 남아도 통과한다 — SA-03·05·07**
- 자리: `render.test.console.mjs`의 `avatars`(위 바만 본다), SA-07 시험.
- 통과한 틀린 구현: `AccountPage.tsx` 실제 화면의 `{me.avatarText}`를 그대로 둔 것. 지금 제품 코드가 이 꼴이라 구현이 빠뜨리기 쉽다.
- 고칠 방법: SA-07에서 프로필 카드의 `avatar`가 위 바와 같은 글자인지 본다. SA-05 ①에서는 화면 전체의 `avatar`에 '스'가 없는지 본다.

**RV-03 (중간) 취소 요청에서 403을 받은 뒤 버튼을 끄는 동작을 아무 시험도 보지 않는다**
- 자리: `cancellation-request/ui/wiring.test.mjs`의 'SCR044_실무자_403은…버튼을_끈다'.
- 통과한 틀린 구현: 버튼을 읽은 역할로만 끄고 `memberDenied`를 버린 것. 역할 읽기가 실패하면 관리자 화면을 그리므로(ADR-0508 결정 3) 이 403 처리가 꼭 필요하다.
- 고칠 방법: `member-role.test.mjs`에 그리기 시험 하나를 더한다. 내 세션 읽기 500 + 요청 POST 403(`partner-admin-required`) → [요청 보내기]가 꺼지고 이유 글을 가리키며, 다시 눌러도 요청이 늘지 않는다.

**RV-04 (중간) 역할을 모를 때 '파트너 관리자'라고 보여도 통과한다 — SA-05**
- 자리: SA-05 ①~④.
- 통과한 틀린 구현: 참고 구현 자체다. 실무자의 답을 붙잡아 둔 동안 위 바와 계정 메뉴에 '파트너 관리자'가 보였다. 읽기에 실패하면 프로필의 '역할'까지 '파트너 관리자'였다.
- ADR-0508 결정 3은 읽는 동안 자리를 비우라고 한다. '실패하면 관리자 화면'은 메뉴와 버튼 이야기이지, 확인하지 못한 역할을 글로 보이라는 뜻이 아니다.
- 고칠 방법: ①과 ②·④에 위 바·계정 메뉴·프로필에 '파트너 관리자'와 '파트너 실무자'가 없다는 단언을 더한다. 실패 때 역할 글을 비우는 것은 정본에 뚜렷이 적혀 있지 않으니 SA-05에 한 줄 적는다.

**RV-05 (낮음) 시안의 다른 상태와 로그아웃을 붙들지 않는다 — SA-12**
- 자리: `widgets/partner-shell/preview-shell.test.mjs`.
- 통과한 틀린 구현 셋: `?state=긴급 공지 팝업`이 안 열림, `?state=유휴 만료`·`유휴 만료 2분 전 경고`가 안 열림, 시안에서 로그아웃을 누르면 진짜 `DELETE`가 나감.
- 고칠 방법: 세 상태의 대화상자 제목을 보는 시험과, 시안의 로그아웃을 눌러도 `server.calls`가 비어 있다는 단언을 더한다.

**RV-06 (낮음) 계정 상태를 허용 목록으로 보는지 확인하지 않는다 — SA-02**
- 자리: `partner-session-self-http.test.ts`의 SA-02 ②.
- 통과한 틀린 구현: `INVITED`·`REMOVED`만 막은 것(9개 통과). `INVITE_EXPIRED`가 빠졌다.
- 고칠 방법: `test.each`에 `INVITE_EXPIRED`를 더한다.

**RV-07 (낮음) 도우미가 실제 브라우저와 달라 맞는 구현을 떨어뜨릴 수 있다**
- 꺼진 `fieldset` 안의 버튼도 `click`이 `onClick`을 부른다(1회 확인). 그런데 `blocked`는 fieldset을 꺼진 것으로 인정해 서로 어긋난다. `click`에서도 fieldset을 본다.
- SA-08 ⑤는 옛 그림의 `onClick`을 다시 그리기 전에 두 번 부른다. 그래서 `useState`로만 막은 구현은 떨어진다. React는 누르기 하나가 끝나면 바로 다시 그리므로, 제가 아는 React 동작으로는 실제 사용자에게 맞는 구현이다(브라우저로는 확인하지 않았다). `useRef`로 막으면 통과하니 단언을 두려면 6.2에 "ref로 막는다"고 적는다.
- `render()`의 '효과 없이 다시 그린다'는 주석이 코드와 다르다. 코드는 효과를 그대로 돌린다. 주석을 고친다.
- 효과 차례도 React(자식 먼저)와 다르다. 자식 먼저로 바꿔 돌려도 결과가 같아 지금 시험에는 영향이 없다.

##### 계획과 다른 점의 판정

- **(가) 관제 토큰 401, 관제 역할 403: 인정.** `GetAdminAuthz`도 콘솔과 맞지 않는 역할을 무효(401)로 돌려주므로, 운영에서 403은 거의 나오지 않는 2차 방어다. 계획 SA-02의 글도 이렇게 나눠 고쳐 두기를 권한다.
- **(나) 공연 개요에 시험이 없는 까닭: 사실.** `LiveEventOverview`와 `live-view`에는 링크만 있다. 읽는 둘(`getPartnerProduction`·`getPartnerSellerProfile`)도 관리자 전용이 아니다. 계약에서 관리자 전용 파트너 GET으로 찾은 것은 `team-accounts`와 `attendee-exports` 둘뿐이다.
  - 따로 알릴 것: 판매 승인 요청(`event-wizard/ui/LiveSaleReview.tsx`)은 d5 §3.2에서 관리자만 하는 일인데 SA-06 대상 목록에 없다. 지금은 403을 받은 뒤에만 버튼을 끈다. 시험 결함은 아니고, 어느 묶음이 맡을지 계획 §4에 적으면 된다.
- **(다) 버튼을 숨기지 않고 끄며 이유 글을 잇는 단언: d5 §3.2와 맞다.** d5는 "숨기지 않고 비활성으로 두며 이유를 보여 준다"고 한다. `aria-describedby` 연결은 d5에 글자로는 없지만 기존 `AdminOnly`와 웹훅 시안이 이미 쓰는 방식이라 받아들인다. 버튼을 숨기거나 연결을 뺀 변이도 잡힌다.
- **(라) 뺀 단언: 하나는 정당, 하나는 일부만 정당.** `settings-frame`의 것은 SA-06과 SA-12 ③이 대신 본다. `cancellation-request`에서 '첫 방문에는 켜져 있다'를 뺀 것은 정당하다. 403 뒤 버튼을 끄는 단언까지 뺀 것은 대신하는 시험이 없다(RV-03).

##### 일부러 틀리게 바꿔 본 결과

- **잡힌 것(화면)**: 로그아웃 실패인데 이동, 두 번 누르면 두 번 보냄, 계정 [다시 시도] 무동작, 프로필이 따로 읽음, 역할 읽기 실패 때 멈춤, 서랍 로그아웃만 링크, 역할을 알기 전에 명단 읽기, 주소의 `?role=` 사용, 웹훅 [다시 보내기]만 안 끔, 배송 버튼 숨김, 이유 글 연결 없음, 이모지 깨짐, 로그아웃 401을 실패로 봄, 유휴 기록 안 지움, 실패 글에 `role="alert"` 없음, 읽는 중에 시안 회사 이름이 계속 보임.
- **잡힌 것(서버)**: 이메일 원문 섞임, 계정 상태를 안 봄.
- **통과해 버린 것**: RV-01~RV-06에 적은 것.

##### 돌린 명령과 결과

| 어디서 | 명령 | 결과 |
| --- | --- | --- |
| 저장소 | `vitest run test/partner-session-self-http.test.ts` | 9 실패(404) |
| 저장소 | `node --test`(apps/partner) | 실패는 모두 새 SA 시험이다. 본 것의 까닭은 '5초 안에 되지 않았다'이고 가져오기 오류는 보이지 않았다 |
| 저장소 | `node --test tools/local/partner-gateway.test.mjs` | 2 통과 |
| 저장소 | `node --test deploy/gateways/test/route-contract.test.mjs` | 14 통과, 5 실패(SA-13 ①과 W7 넷) |
| 저장소 | contracts `gen:check`, api-client `test` | 생성물 같음, 129 통과 |
| 저장소 | 새 시험 파일 ESLint | 오류 0. identity 시험 둘은 ESLint 설정 대상이 아니다 |
| 사본(참고 구현) | 파트너 시험 네 파일 + 취소 요청 `wiring.test.mjs` | 모두 통과(참고 구현의 취소 요청 변수 이름을 남은 글자 단언에 맞춘 뒤) |
| 사본 | identity HTTP 9, 실제 PostgreSQL 통합 1 | 모두 통과 |
| 사본 | 라우트 생성기 `--write` 뒤 라우트 시험 | SA-13 ① 통과, W7-WIR 둘 실패(사본에 다른 서비스 원본이 없어서로 보이나 따로 확인하지 않음) |

사본에서 apps/partner 전체를 돌리면 에디터·린트 관련 시험 등 15개가 더 실패했다. 저장소에서는 실패하지 않아, 사본에 빠진 파일 때문으로 본다. 저장소 파일은 고치지 않았고 `git status`가 깨끗하다.

##### 확인하지 못한 것

- 실제 브라우저에서의 초점·배치·React 동작과 Next 서버가 내려 주는 첫 HTML. RV-01은 도우미의 첫 그림으로만 확인했다.
- 다른 서버 인스턴스에서 로그아웃한 직후 5초 역할 캐시 안의 응답. 같은 프로세스에서는 로그아웃 뒤 바로 401이었다.
- W7 네 개가 이 커밋 전부터 실패했는지. 이전 커밋을 따로 돌려 보지 않았다.
- `tools/ci` 전체와 브라우저 검사(`tools/web-checks`)는 돌리지 않았다.

#### 시험 재리뷰: FEAT-partner-shell-account-2026-12-22 (고친 커밋 c3dccf169)

##### 판정: 고정 안 함 (막음 하나, RV-08)

RV-01~RV-07은 모두 닫혔다. 다만 RV-03을 넓히며 더한 '403 뒤 끄기' 시험 13개 가운데 12개가, 실제 서버가 보내지 않는 403을 쓴다. 이대로 고정하면 시험은 초록인데 실제 화면에서는 버튼이 꺼지지 않는 구현이 통과한다. 고칠 곳은 `member-role.test.mjs`의 403 답과 계획 §6.2의 한 줄이다.

##### 앞 지적

| 지적 | 닫힘 | 확인 |
| --- | --- | --- |
| RV-01 | 닫힘 | 첫 그림에만 시안 값을 두니 8개 실패 |
| RV-02 | 닫힘 | 프로필 카드에 시안 글자를 두니 8개 실패 |
| RV-03 | 취소 요청은 닫힘 | 취소 요청이 403 뒤 버튼을 안 끄면 7-③이 실패한다. 이 화면만 서버가 실제로 `partner-admin-required`를 준다. 나머지 화면은 RV-08 |
| RV-04 | 닫힘 | 모르는 역할을 위 바·메뉴에, 또는 프로필에 보이니 각각 3개 실패 |
| RV-05 | 닫힘 | 읽어서 판단. 세 대화상자의 제목과 시안 로그아웃의 요청 0건을 본다 |
| RV-06 | 닫힘 | `INVITED`·`REMOVED`만 막은 구현에서 `INVITE_EXPIRED` 시험이 실패했다. `ACTIVE`만 허용하게 고치니 10개 모두 통과 |
| RV-07 | 닫힘 | 읽어서 판단. fieldset, 효과 차례, 주석, 두 번째 누르기가 모두 고쳐졌다 |

판매 승인은 역할을 안 보게 하면 8-①이, 403 뒤 버튼을 안 끄게 하면 8-③ 둘이 실패한다.

##### 새 지적

**RV-08 (막음) '403 뒤 끄기' 시험의 403이 실제 서버의 답과 다르다 — SA-06 1~6-③, 8-③**
- 자리: `_app/layouts/member-role.test.mjs`의 `[d.write]: status(403, 'partner-admin-required')`, 계획 §6.2의 "서버가 쓰기에 403 `partner-admin-required`를 주면".
- 실제 서버:
  - 정산 계좌, 판매자 정보, 웹훅, 배송 명단, 이의 제기(상품·회차), 판매 승인의 처리기는 `@Roles(['partner_admin'])`만 쓴다.
  - 이때 공용 가드는 이름 없는 403(`type: about:blank`)을 준다. identity-svc에서 같은 가드의 역할 거절 본문을 받아 `about:blank`임을 확인했다.
  - `partner-admin-required`를 주는 것은 취소 요청뿐이다. ops-svc의 `PartnerAdminGuard` 주석도 이 차이를 까닭으로 적어 두었다.
- 통과한 틀린 구현: 시험 담당의 참고 구현. `partner-admin-required`일 때만 버튼을 끈다. 시험의 403을 `about:blank`로 바꾸니 ③ 13개가 모두 실패했다(취소 요청은 원래 이름이 맞으므로 실제 빈틈은 12개다).
- 고칠 방법:
  - 화면마다 실제 답을 쓴다. 취소 요청만 `partner-admin-required`, 나머지는 `status(403)`(about:blank)로 한다.
  - §6.2도 "역할 거절 403(`about:blank` 또는 `partner-admin-required`)"으로 고친다.
  - SA-06 11(명단 읽기 403)은 그 처리기가 어떤 이름을 주는지 확인해 맞춘다.
- 구현 때 알 것: 지금 `isPartnerAdminRequired`와 `sale-review-live.ts`는 `partner-admin-required`·`forbidden`만 알아보고 `about:blank`는 모른다.

**RV-09 (중간) 재인증 실패 403에도 버튼을 꺼 버리는 구현이 통과한다 — SA-06**
- 통과한 틀린 구현: 403이면 종류를 보지 않고 끈 것. 화면 시험 세 파일 62개가 모두 통과했다.
- 문제: 계좌 바꾸기나 명단 내려받기에서 재인증이 만료되면(`reauth-required`) 관리자의 버튼까지 꺼져 다시 할 수 없다. RV-08을 고치면 구현이 이쪽으로 기울기 쉽다.
- 고칠 방법: 정산 계좌와 배송 명단에 시험을 하나씩 더한다. 쓰기가 403 `reauth-required`면 버튼이 켜진 채다. RV-08과 같은 커밋에서 고치기를 권한다.

**RV-10 (낮음) 계획 §6.3의 글이 깨졌다**: "속성 글자속성·변수 이름 글자를" → "속성·변수 이름 글자를".

##### 물은 것의 판정

- **여덟 화면에 403 뒤 끄기를 모두 건 것**: 바뀐 SA-06과 맞다. 버튼·요청·이유 글만 보고, 한곳에서 끄든 화면마다 끄든 통과하므로 구현 꼴에 묶이지 않는다. 틀린 것은 403의 이름뿐이다(RV-08).
- **더 뺀 단언 넷**: 빼도 된다. 변수 이름을 찾던 글자 단언이고 7-①·7-③과 8-①·8-③이 눌러서 대신 본다. 판매 승인 쪽은 RV-08을 고쳐야 실제 동작까지 대신한다.
- **첫 그림을 서버 HTML로 보는 방식**: 맞다. 진짜 `renderToString`과 효과가 돌기 전 첫 그림을 함께 본다. 다만 시험에는 `window`가 있는 채로 그리므로, `window`가 없을 때만 다르게 그리거나 오류가 나는 구현은 못 잡는다. 고정을 막을 일은 아니다.

##### 돌린 것

모두 새 빈 폴더의 사본에서 돌렸고 저장소는 깨끗하다.

- 참고 구현 그대로: 화면 시험 네 파일, 배선 시험 두 파일(9개), identity HTTP 10개가 통과했다. 시험 담당 사본의 identity 코드에는 RV-06 변이가 남아 있어 처음에 1개가 실패했고, 되돌린 뒤 10개가 통과했다.
- 변이: 위 표의 RV-01~RV-04, 판매 승인 둘, 취소·판매 승인을 뺀 나머지 화면이 403 뒤 안 끄는 것(10개 실패), RV-08·RV-09의 둘.
- 저장소에서 바뀐 화면 시험 폴더의 ESLint: 지적 없음.

##### 확인하지 못한 것

- 실제 브라우저와 Next 서버의 첫 HTML.
- 실무자 계정으로 각 서비스에 실제로 쓰기를 보내 받은 403. 처리기의 역할 선언과 공용 가드의 답으로 판단했다.
- RV-05·RV-07의 변이, 실제 PostgreSQL 통합 시험, 라우트 시험은 이번에 다시 돌리지 않았다.

#### 시험 재리뷰 2: FEAT-partner-shell-account-2026-12-22 (고친 커밋 3fc9b60d4)

##### 판정

**고정함.** RV-08·RV-09·RV-10이 모두 닫혔고 새 지적은 없다. 막음은 남아 있지 않다.

##### 확인한 것

**§6.2의 403 표는 처리기 코드와 맞고, 시험의 답은 그 표와 같다.**

| 작업 | 처리기의 역할 선언 | 역할 거절 403 | 시험의 답 |
| --- | --- | --- | --- |
| 명단 읽기, 다운로드 이력 읽기·만들기 | `partner_admin`만 | `about:blank` | 명단 읽기 403(SA-06 11)이 같다. 이력 읽기·만들기의 403은 시험에 없다 |
| 웹훅 쓰기 넷 | `partner_admin`만 | `about:blank` | 3-③ 다섯 길이 같다(고치기·비밀 재발급·다시 보내기). 등록은 §6.4에 보지 않는다고 적혀 있다 |
| 정산 이의(상품·회차) | `partner_admin`만 | `about:blank` | 5-③·6-③이 같다 |
| 정산 계좌, 판매자 정보, 배송 명단, 판매 승인 | `partner_admin`만 | `about:blank` | 1·2·4·8-③이 같다 |
| 취소 요청 | 관리자·실무자 + `PartnerAdminGuard` | `partner-admin-required` | 7-③이 같다 |

- 전역 필터(`problem-filter.ts`)가 이름 없는 오류를 `about:blank`로 바꾸는 것도 코드로 확인했다.
- 정산 계좌의 재인증 확인(`jwks-reauth-verifier.ts`)은 403 `reauth-required`를 준다. 배송 명단 쪽은 재인증 확인 코드가 있는 것까지만 보았고, 그 403의 이름은 표의 글을 따랐다.

**구현을 넣어 본 결과**(새 빈 폴더의 사본)

| 넣은 구현 | 결과 |
| --- | --- |
| 맞는 구현(`about:blank`·`partner-admin-required`만 역할 거절로 봄) | 화면 시험 네 파일 75개 모두 통과 |
| `partner-admin-required`일 때만 끔 | 취소 요청을 뺀 ③ 12개 실패 |
| 403이면 종류를 안 봄 | 1-④·4-④ 실패 |
| 공용 처리는 `about:blank`만 봄 | 38개 통과. 참고 구현의 취소 요청 화면이 `partner-admin-required`를 스스로 처리하므로 틀린 구현이 아니다 |

- **RV-09**: 1-④·4-④는 버튼이 켜진 채인지와 두 번째 요청이 실제로 나가는지를 본다. 구현 꼴에 묶인 단언은 없다.
- **RV-10**: 깨진 글이 고쳐졌다.

저장소 파일은 고치지 않았고 `git status`가 깨끗하다.

##### 구현 담당에게

지금 제품 코드의 `isPartnerAdminRequired`(`shared/api/problem.ts`)와 `event-wizard/model/sale-review-live.ts`는 `about:blank`를 역할 거절로 알아보지 못한다. 구현에서 함께 고쳐야 ③이 통과한다.

##### 확인하지 못한 것

- 실무자 계정으로 각 서비스에 실제로 쓰기를 보내 받은 403. 처리기 선언과 공용 가드·필터 코드로 판단했다.
- 실제 브라우저의 동작과 Next 서버의 첫 HTML. 감독의 끝에서 끝 확인에서 본다.
- identity HTTP·통합 시험과 라우트 시험은 이 커밋에서 바뀌지 않아 다시 돌리지 않았다.
