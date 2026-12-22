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
| `vitest run test/partner-session-self-http.test.ts`(identity-svc) | 9 | 9 실패 | 새 GET이 없어 404다 | 9 통과 |
| `vitest run --config vitest.integration.config.mjs test-int/partner-session-self.int.test.ts`(identity-svc, 실제 PostgreSQL) | 1 | 1 실패 | 같다(404) | 1 통과 |
| `node --test src/entities/partner-session/shell-account.test.mjs`(apps/partner) | 16 | 16 실패 | 셸이 두 읽기를 부르지 않고 시안 값을 그린다. [로그아웃]이 링크다 | 16 통과 |
| `node --test src/_app/layouts/member-role.test.mjs`(apps/partner) | 21 | 21 실패 | 역할을 서버에서 읽지 않는다. 명단을 역할을 알기 전에 부른다 | 21 통과 |
| `node --test src/widgets/partner-shell/logout.test.mjs`(apps/partner) | 10 | 9 실패, 1 통과 | [로그아웃] 버튼이 없다(링크다) | 10 통과 |
| `node --test src/widgets/partner-shell/preview-shell.test.mjs`(apps/partner) | 5 | 1 실패, 4 통과 | 실제 화면에도 시안 회사 이름과 알림 버튼이 있다 | 5 통과 |
| `node --test deploy/gateways/test/route-contract.test.mjs`의 SA-13 ① | 1 | 1 실패 | 생성 라우트에 그 GET이 없다 | 생성기를 돌리면 통과 |
| `node --test tools/local/partner-gateway.test.mjs` | 2 | 2 통과 | 해당 없음 | 해당 없음 |

지금도 통과하는 일곱(SA-10 ②, SA-11 ②, SA-12 ①~③, SA-13 ②③)은 이미 맞는 동작을 바뀌지 않게 붙드는 시험이다. 로컬 게이트웨이는 `/v1/partner/auth` 아래를 이미 identity-svc로 보내므로 I-03에서 고칠 것이 없다.

### 6.2 시험이 정한 공개 인터페이스

- 새 모듈·함수·속성 이름은 정하지 않았다. 구현이 고른다. 시험의 입구는 이미 있는 `_app/layouts/ConsoleLayout`(→ `ShellFrame`)과 각 페이지, HTTP 경로다. 그 밖에는 서버로 나간 요청, 문서 이동, 보이는 글만 본다.
- 보이는 이름: 버튼 [로그아웃](계정 메뉴·메뉴 서랍), [다시 시도], '계정 메뉴'·'파트너 메뉴' 대화상자 이름, 위 바 `ps-top`, 동그란 글자 `avatar`, '내 계정' 프로필의 네 이름표('이름 표시'·'업무용 이메일'·'역할'·'소속')는 지금 것을 그대로 쓴다.
- 실무자에게는 관리자 전용 버튼을 숨기지 않는다(d5 §3.2). `disabled`나 `aria-disabled`로 끄고, `aria-describedby`가 '파트너 관리자만'이 든 이유 글을 가리킨다. 지금 버튼을 숨기는 `ShippingLive`·`SettlementLive`·`WebhooksLive`는 바뀌어야 한다.
- 웹훅에서 끄는 버튼은 여섯이다: 새 웹훅 추가, 주소 저장, 웹훅 끄기, 서명 비밀 재발급, 구독 저장, 다시 보내기.
- 실제 화면은 주소의 `?role=`을 보지 않는다(ADR-0508 결정 3).
- 그리기 도우미는 `apps/partner/src/shared/lib/render.test.{harness,resolve,console}.mjs`다. 저장소에 jsdom이 없어 React 훅 실행부를 작게 흉내 낸다. react 내부 칸 하나에 기대므로 react를 올리면 함께 본다. 실제 브라우저의 초점·배치·CSS는 보지 못한다(끝에서 끝 확인의 몫).

### 6.3 고친 기존 시험

| 시험 | 고친 것 | 까닭 |
| --- | --- | --- |
| `cancellation-request/ui/wiring.test.mjs` 'SCR044_실무자_403은…' | '첫 방문에는 버튼이 켜져 있다'는 단언과 속성 글자를 그대로 찾는 단언 셋을 뺐다. 주소의 역할을 쓰지 않는다는 단언은 남겼다 | 역할을 아는 계약이 생겨 처음부터 꺼진다. 동작은 SA-06 7이 눌러서 본다 |
| `partner-settings/ui/settings-frame.test.mjs` '팀 계정은 파트너 관리자에게만…' | 조건식 글자를 찾는 단언 하나를 뺐다 | SA-06과 SA-12 ③이 그려서 본다 |

### 6.4 기준과 다르거나 정하지 못한 점

- **SA-02 '관제 역할이면 403'**: 공용 가드는 관제 콘솔의 토큰을 역할을 보기 전에 401로 거절한다(`packages/platform/src/auth.ts`). 그래서 시험은 관제 토큰이면 401(①), 역할 판정이 관제 역할을 돌려주면 403(⑥)으로 나눴다. 어느 쪽도 값을 주지 않는다.
- **SA-06 공연 개요**: `LiveEventOverview`에는 관리자 전용 버튼도 관리자 전용 읽기도 없어 시험을 두지 않았다.
- **SA-06 정산·명단 화면**: 아직 목업 공연 목록에서 회차 ID를 얻어, 시험도 목업 공연 `evt-lumen-2026`으로 연다.
- 계약에 GET을 더해, 라우트를 다시 만들기 전(I-03)까지 생성 라우트 대조(`gateway-routes.mjs --check`와 그것을 부르는 시험)가 어긋난다. `deploy/gateways/test/`에는 이 묶음 전부터 실패하던 시험 여섯이 따로 있다(`PUT /v1/events/{eventId}/purchase-session` 라우트 없음 등).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | aaba4ad4-9f50-482c-a36c-4319902924c4 | claude-opus-5-6 | 2026-12-22T08:43+09:00 | 2026-12-22T08:55+09:00 |
| test | a4c7620572cac5c4e | claude-opus-5-6 | 2026-12-22T08:56+09:00 | 2026-12-22T09:27+09:00 |

## 리뷰

### 시험 리뷰

리뷰 담당이 적는다.
