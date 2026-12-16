# 작업 계획: FIX-oidc-provider-scope-2026-12-17 — 소셜 로그인이 제공자마다 맞는 권한을 요청한다

- **묶음**: `FIX-oidc-provider-scope-2026-12-17`(FR-001, I-T71). B등급 고침이다. 소유자 승인 "네이버 로그인도 제안대로 가주세요"(2026-12-17).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/oidc-scope-1217`, 가지 `fix/oidc-provider-scope-2026-12-17`, 기준 `d2b3dae6d`.
- **정본**: `docs/features/identity.md` §2(소셜 로그인)·§2.1(이메일 검증 여부), ADR-0119, POL-034. 이 파일은 작업 계획이고 규범이 아니다.
- **말 풀이**: '권한(scope)'은 로그인할 때 우리 앱이 제공자에게 "이 정보까지 주세요"라고 적어 내는 칸이다. 제공자가 모르는 값을 적으면 신청서가 통째로 반려된다.

## 1. 본 것

2026-12-17 실제 키로 처음 로그인했다(로컬 시연 화면, `http://localhost:3000`).

| 제공자 | 결과 | 까닭 |
| --- | --- | --- |
| 구글 | 로그인됨(소유자 확인) | 발견 문서 `scopes_supported`에 `openid`·`email`이 있다 |
| 네이버 | 로그인 화면 전에 `error=invalid_scope`로 돌아옴 | 발견 문서 `scopes_supported`는 `openid`·`profile`뿐이다. `scope=openid`로 바꿔 요청하면 네이버 로그인 화면으로 간다(실측) |
| 카카오 | `KOE205`(소유자 확인) | 앱에 설정하지 않은 동의 항목을 요청하면 나는 오류다. 카카오의 이메일 동의 항목 ID는 `account_email`이고 `email`이 아니다 |

`oidc.ts`의 `authorizationUrl`이 세 제공자 모두에 `openid email`을 보낸다. 모의 제공자(`apps/web/scripts/mock-oidc.mjs`)는 scope를 보지 않아 시험이 잡지 못했다.

## 2. 목표와 비목표

- **목표**: 제공자마다 그 제공자가 받는 권한만 요청한다. 모의 제공자가 실제처럼 모르는 권한을 거절해, 같은 결함이 시험에서 실패한다.
- **비목표**: 로그인·재인증·연결 흐름의 다른 동작, 이메일 정책(POL-034), `tools/poc/login-compare`(끝난 비교 실험), 카카오 콘솔 설정은 바꾸지 않는다.

## 3. 설계

| 제공자 | 요청할 scope | 이메일을 받는 길(그대로) |
| --- | --- | --- |
| 카카오 | `openid account_email` | ID 토큰 `email`, 검증 여부는 사용자 정보 |
| 네이버 | `openid` | 사용자 정보 API(`naverProfile`). 받을 항목은 네이버 앱의 '제공 정보'가 정한다 |
| 구글 | `openid email` | ID 토큰 `email`·`email_verified` |

- 값은 `apps/web/src/features/social-login/server/providers.ts`에 `PROVIDER_SCOPE`(제공자 → 글자, `PROVIDER_ISSUER`와 같은 꼴로 얼린 객체)로 두고 `oidc.ts`가 쓴다. 로그인·재인증·연결·수단 추가가 모두 `authorizationUrl` 하나를 지나므로 한 곳만 바뀐다.
- 모의 제공자의 `authorize`: 받은 scope에 그 제공자가 받지 않는 낱말이 있거나 `openid`가 없으면 코드를 주지 않고 `redirect_uri`로 `error=invalid_scope`와 `state`를 돌려준다(RFC 6749 §4.1.2.1, 네이버 실측과 같은 꼴). 받는 값은 카카오 `openid`·`account_email`, 네이버 `openid`·`profile`, 구글 `openid`·`email`·`profile`이다. 카카오의 실제 거절은 오류 화면(KOE205)이지만 모의에서는 같은 방식으로 거절한다.
- 모의 발견 문서의 `scopes_supported`도 제공자마다 맞춘다. 카카오 실제 발견 문서에는 이 칸이 없으므로 넣지 않는다.
- 토큰 응답의 `scope` 칸은 요청한 값을 돌려준다.
- 정본: `identity.md` §2의 발견 문서 줄 뒤에 제공자별 권한과 카카오 이메일 동의 항목의 조건(비즈 앱)을 한 줄로 더한다. 구현 커밋에 함께 싣는다.

## 4. 시험

`apps/web/src/features/social-login/server/login-routes.test.mjs`(node --test):

- `I-T71_⑩ 세 제공자 로그인은 제공자가 받는 권한만 요청한다`: 로그인 시작 뒤 `op.lastAuthorize[p].scope`가 위 표와 글자 그대로 같다. 기대값은 시험에 직접 적는다(`PROVIDER_SCOPE`를 가져와 견주지 않는다).
- `I-T71_⑪ 모의 제공자는 받지 않는 권한을 invalid_scope로 거절한다`: 네이버 `openid email`, 카카오 `openid email`, `openid` 없는 요청을 직접 보내 `error=invalid_scope`와 같은 `state`, `code` 없음을 본다. 허용된 값은 코드를 받는다.
- 모의 제공자는 시험 도구라 시험 담당이 고친다. 고친 뒤 구현 전 트리에서는 카카오·네이버 로그인을 지나는 기존 시험도 실패하는 것이 맞다.

## 5. 남는 위험

- 네이버 사용자 정보의 `id`와 ID 토큰의 `sub`가 같은지는 실제 로그인에서만 본다(D16-16). 네이버 발견 문서의 `subject_types_supported`가 `pairwise`라 다를 수 있다. 다르면 로그인을 막으므로(지금 규칙) 따로 정한다.
- 카카오는 앱을 비즈 앱으로 바꾸고 동의 항목 '카카오계정(이메일)'을 켜야 로그인된다. 소유자 몫이다.

## 실패 확인

2026-12-17, 시험 담당(`oidc-scope-1217-test`). 바탕 `6b1163cd5`.

- **명령**: `pnpm --filter @peaket/web exec node --test src/features/social-login/server/login-routes.test.mjs`.
- **구현 전**: 66개 가운데 51개 실패, 15개 통과. 새 시험 ⑩은 카카오·네이버가 `openid email`을 요청해서 실패하고, ⑪(모의 제공자 자체의 동작)은 통과한다. 나머지 실패 50개는 카카오나 네이버 로그인을 지나는 기존 시험으로, 모의 제공자가 `invalid_scope`로 돌려보내 로그인이 끝나지 않는다.
- **올바른 값을 잠깐 넣었을 때**: `oidc.ts`에 §3 표의 값을 넣으면 66개 모두 통과한다. 확인한 뒤 되돌렸다.
- **기존 시험 하나를 고침**: `I-T71_공급자 동시 호출 상한…`은 로그인이 토큰 요청 전에 실패하면 오지 않을 요청을 끝없이 기다려 시험 전체가 멈췄다. 로그인이 먼저 끝나면 바로 실패하게 했다. 보던 단언은 그대로다.

## 리뷰

### 시험 리뷰

2026-12-17, 시험 리뷰 담당(`oidc-scope-1217-review`). 대상 `8e22b4196`.

**판정: 시험 고정.** 막는 지적은 없다. 낮은 지적이 하나 있다.

| 번호 | 심각도 | 자리 | 지적 | 고칠 쪽 |
| --- | --- | --- | --- | --- |
| RV-01 | 낮음(막지 않음) | `login-routes.test.mjs` ⑩, 재인증(`I-T54`)·수단 추가(`I-T34`) 시험 | ⑩은 로그인 경로의 scope만 글자 그대로 본다. 수단 추가 시험은 구글로만 눌러, 수단 추가에서만 옛 `openid email`을 보내게 한 구현이 66개를 모두 통과했다. 재인증에서 `openid`만 보내는 구현도 모두 통과했다(재인증에서만 옛 값을 보내면 7개가 실패한다) | 구현: scope는 `authorizationUrl`에서 `PROVIDER_SCOPE[p]` 하나로만 정하고, `handlers.ts`의 `extra`로 scope를 넘기지 않는다. 그러면 세 경로가 갈릴 수 없다. 앞으로 경로마다 scope를 달리하려면 그때 시험을 더한다 |

확인한 것:

- **실패 까닭**: 시험을 직접 돌려 66개 가운데 51개 실패, 15개 통과를 봤다. ⑩은 실패하고 ⑪은 통과한다. 기록과 같다.
- **틀린 구현**: 제품 코드를 잠깐 바꿔 돌리고 되돌렸다(`git status` 깨끗함). §3 표의 값이면 66개 모두 통과한다. 셋 다 `openid`, 네이버에 `profile` 추가, 카카오 `openid`만, 구글에 `profile` 추가는 저마다 ⑩ 하나가 잡는다. 카카오 `openid email`은 48개가 실패한다. 남는 것은 RV-01뿐이다.
- **모의 제공자의 거절**: RFC 6749 §4.1.2.1대로 `redirect_uri`의 쿼리에 `error=invalid_scope`와 받은 `state`를 싣고 코드를 주지 않는다. §1에 적힌 네이버 실측과 같은 꼴이다(제공자에 다시 요청하지는 않았다). 앱이 다르면 돌려보내지 않고 400으로 답하는 것도 그대로다. scope가 없을 때 거절하는 것은 RFC 6749 §3.3이 허용한다. ⑪은 돌아온 칸 전체를 견주므로 `code`가 섞이면 실패한다.
- **동시 호출 상한 시험**: 느슨해지지 않았다. 기존 단언 네 개가 그대로이고, 더한 줄은 토큰 요청보다 로그인이 먼저 끝날 때만 실패를 낸다. 올바른 구현에서는 토큰 응답이 300ms 늦어 요청 도착이 늘 먼저다. 구현 전 트리에서 멈추지 않고 약 0.1초 만에 까닭을 적고 실패했다.
- **기대값과 가짜**: 기대값은 시험에 글자로 적혀 있고 제품 상수를 가져오지 않는다. 가짜는 외부 제공자뿐이다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | oidc-scope-1217-plan | claude-opus-5-5 | 2026-12-17T08:02+09:00 | 2026-12-17T08:12+09:00 |
| test | oidc-scope-1217-test | claude-opus-5-5 | 2026-12-17T08:13+09:00 | 2026-12-17T08:18+09:00 |
| review | oidc-scope-1217-review | claude-opus-5-5 | 2026-12-17T08:24+09:00 | 2026-12-17T08:28+09:00 |
