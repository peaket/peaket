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
| SA-02 | 신원이 없으면 401, 관제 역할이면 403이다. 계정이 `ACTIVE`가 아니면 401이다. 비밀번호를 바꿔야 하는 세션은 200이다. 저장소 장애는 503 `admin-login-unavailable`(`Retry-After: 5`)이다 |
| SA-03 | 실제 데이터 화면의 위 바와 메뉴 서랍은 `seller.legalName`을, 계정 메뉴는 표시 이름·가린 이메일·역할·회사 이름을 보인다. 두 계정으로 바꿔 넣으면 글도 바뀐다 |
| SA-04 | 표시 이름이 null이거나 빈칸뿐이면 가린 이메일을 이름 자리에 쓴다. 동그란 글자는 이름(없으면 회사 이름, 그것도 없으면 이메일)의 첫 글자다. 한글·이모지·영문에서 글자가 깨지지 않는다(코드 포인트 단위) |
| SA-05 | 읽는 동안과 실패했을 때 시안 값('파트너 담당자', '(주)스텔라엔터테인먼트', 알림 3건)이 화면에 없다. 두 읽기 가운데 하나가 실패해도 다른 하나의 값은 보인다. 실패하면 메뉴에 "계정 정보를 불러오지 못했습니다"와 [다시 시도]를 보이고, 로그아웃은 된다 |
| SA-06 | 역할이 `partner_member`면 [팀 계정] 메뉴가 없고, 실제 데이터 화면의 관리자 전용 버튼이 이유 글과 함께 비활성이다. 관리자 전용 읽기도 부르지 않는다. 대상: `PayoutLive`·`SellerLive`·`SettlementLive`·`ShippingLive`·`RosterLive`·`SettleLive`·`WebhooksLive`·공연 개요·취소 요청. 역할을 읽는 중에는 관리자 전용 읽기를 미룬다 |
| SA-07 | '내 계정' 실제 화면의 프로필은 SA-03과 같은 값이고, 셸과 화면이 같은 읽기 하나를 나눠 쓴다(요청이 두 번 나가지 않는다) |
| SA-08 | [로그아웃]은 묻지 않고 `DELETE`를 한 번 보낸다. 204·401이면 `/login`으로 `location.replace`한다. 보내는 중에 다시 눌러도 한 번만 간다. 계정 메뉴와 메뉴 서랍 둘 다 같다. 링크가 아니라 버튼이다 |
| SA-09 | 연결 실패·5xx·403이면 화면에 남고 `role="alert"`로 "로그아웃하지 못했습니다"와 [다시 시도]를 보인다. 다시 시도가 성공하면 SA-08과 같다 |
| SA-10 | 로그아웃하면 유휴 시각 기록(`peaket.partner.sessionTouchedAt`)을 지운다. 다른 탭은 다음 요청의 401로 로그인 화면에 간다(ADR-0505) |
| SA-11 | 알림함이 생기기 전까지 실제 데이터 화면에는 알림 버튼이 없다. 시안(`?state=`)에는 그대로 있다 |
| SA-12 | `?state=`가 있는 시안의 그림은 바뀌지 않는다 |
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
- 등록 위저드의 브라우저 임시저장을 로그아웃 때 지우지 않는다. 남은 위험: 같은 브라우저를 다른 판매자가 쓰면 앞사람의 임시저장이 보일 수 있다. 공연 등록 화면 묶음(ADR-0507)에서 계정별로 나눌지 정한다.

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

시험 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T08:43+09:00 | 2026-12-22T08:55+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
