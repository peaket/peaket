# 작업 계획: F-07-15-reauth — SCR-049 지급 묶음 승인 재인증 안내 글

- **무엇**: SCR-049 정산 지급 화면의 지급 묶음 승인 `ReauthDialog`가 `description`을 넘기지 않아 공용 기본 글("회차 취소 확정은 되돌릴 수 없습니다…")을 보인다. 이 화면의 지급 승인 설명을 넘기고 `act="APPROVAL"`·패스키 흐름을 시험 하나로 고정한다. 검토 기록이며 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-cs-f0715-reauth`, 가지 `feature/lane-cs-F-07-15-reauth`, 기준 `origin/develop` `97d3502de`. 앞선 [F-07-15-scr049](F-07-15-scr049.md) `## 감독에게` 6이 이 묶음을 연다.
- **묶음·열차**: `F-07-15-reauth`(B 코드, 시험 먼저). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록. B라 구현 리뷰는 없다(ADR-0372·0373). `R-991` 다음 묶음이고 기록은 `R-994`. diff는 콘솔 두 파일과 이 계획뿐이고 F-04-15·K5·F-02-7·파트너 이름 묶음은 건드리지 않는다.
- **정본**: [d5 §3.5·§7.10](../../design/d5-screen-blueprint.md), [settlement §7·§13](../../features/settlement.md), [authz-matrix §6](../../security/authz-matrix.md), [F-07-15-scr049 §0.3](F-07-15-scr049.md), [architecture §8.6](../../architecture.md).
- **말풀이**: '재인증'은 위험한 동작 직전에 비밀번호·인증 앱 코드(commander는 패스키까지)로 다시 확인하는 단계다(d5 §3.5). '공용 기본 글'은 `description`이 없을 때 쓰는 회차 취소 화면의 글이다.

## 0. 지금 상태와 근거

### 0.1 정산 화면의 지급 승인만 기본 글을 보인다

- `apps/console-host/src/pages/settlements/ui/ConnectedPage.tsx:717`은 `open`·`onClose`·`onDone`(=`approveBatch`, `:259-276`)만 넘겨 `description`이 없다. [지급 묶음 승인하기]가 `setReauthOpen(true)`로 연다(`:526`). 회차 취소가 아니라 결제사에 지급을 요청하는 승인이다.
- 같은 화면의 미수금 `ReauthDialog`는 자기 설명을 넘긴다(`:710-716`). 공용 기본 글은 회차 취소 화면의 글(`apps/console-host/src/features/admin-reauth/ReauthDialog.tsx:12`)이고 `description`이 없으면 쓰인다(`:26`).
- J-T32 ③은 `ReauthDialog` 존재만, J-T32 ⑥은 미수금 대화상자의 `description=`만 본다(`wiring.test.mjs:293-307`, `:314-364`). 지급 승인 글은 아무도 보지 않았다.
- F-07-15-scr049 §0.3도 같은 고침을 예고했다(`docs/review/plans/F-07-15-scr049.md:41`). `## 감독에게` 6은 범위 밖이라 두었다(`:347`).

### 0.2 공용 부품을 고칠 필요가 없다

기본 `act`는 `APPROVAL`이고(`ReauthDialog.tsx:26`), `APPROVAL`이면 `requestApprovalReauth`를 부른다(`:50`). 그 함수는 `act: 'APPROVAL'`, `withPasskey: true`로 부르고(`apps/console-host/src/features/admin-reauth/api.ts:180-197`), 패스키 창을 띄우며(`:186-190`), `factors`에 `passkey`가 없는 토큰은 쓰지 않는다(`:183`, `:190`). 그래서 공용 부품은 그대로 두고 부르는 쪽에서 `description`과 `act="APPROVAL"`만 명시한다.

### 0.3 문구 근거와 고른 글

d5 §7.10은 "지급한 돈은 결제사가 되돌려 주지 않습니다"라고 적고(`docs/design/d5-screen-blueprint.md:3612`), d5 §3.5는 패스키가 붙는 작업의 첫 단계 본문에 다음 단계를 미리 적으라고 정한다(`:497`). 같은 화면의 미수금 설명(`ConnectedPage.tsx:713`)과 같은 틀을 써서 §2의 글을 고른다. 새 문구를 정본에 더하지 않고 d5의 규칙만 화면 글로 옮긴다.

## 1. 목표와 비목표

- **목표**: 지급 승인 `ReauthDialog`에 위 설명과 `act="APPROVAL"`을 넘겨 패스키 갈래를 그대로 쓴다. 기본 글을 쓰지 않고 공용 기본 글·다른 화면·미수금 대화상자는 그대로임을 시험 하나로 고정한다.
- **비목표**: 공용 `ReauthDialog`의 기본 글·props·`api.ts`를 고치지 않는다(회차 취소 화면에는 그 글이 맞다). 정산 화면 밖(CS 승인·계약 승인 카드)의 같은 문제는 `## 감독에게`에만 적는다. 지급 승인 흐름·서버·계약·openapi·생성물·문서 정본, 미수금 대화상자·표·보드·`states.ts` 미리보기를 바꾸지 않는다.

## 2. 바꿀 파일과 정확한 변경

- **계획(이 커밋)**: `docs/review/plans/F-07-15-reauth.md` 하나.
- **시험 커밋(시험 담당)**: `apps/console-host/src/pages/settlements/ui/wiring.test.mjs`에 `F07R ①` 하나. 제품 코드는 바꾸지 않는다.
- **구현 커밋(구현 담당)**: `apps/console-host/src/pages/settlements/ui/ConnectedPage.tsx:717` 한 자리만 아래처럼 바꾼다. 모델·부품·import는 바꾸지 않고 기존 화면처럼 인라인으로 넘긴다. 시험 파일은 고치지 않는다.

```tsx
<ReauthDialog
  open={reauthOpen}
  act="APPROVAL"
  description="지급 묶음을 승인하면 결제사에 지급을 요청합니다. 지급한 돈은 결제사가 되돌려 주지 않습니다. 비밀번호와 인증 앱의 6자리 코드를 넣고, 이어서 뜨는 패스키 창에서 확인해 주세요."
  onClose={() => setReauthOpen(false)}
  onDone={(token) => void approveBatch(token)}
/>
```

- `docs/review/plans/F-07-15-scr049.md`의 `## 감독에게` 6은 고치지 않고, 닫았다는 사실은 기록 담당이 R-994에 남긴다.

## 3. 시험 계획

- **파일**: `apps/console-host/src/pages/settlements/ui/wiring.test.mjs`(기존 파일에 하나 더한다). 기존 `jsxTag`·`onDoneReferences`·`functionBlock`·`read`를 그대로 쓴다.
- **ID·이름**: `F07R ① 정산 지급 승인 재인증은 회차 취소 기본 글 대신 지급 묶음 승인을 설명하고 act APPROVAL·패스키 흐름을 쓴다`
- **단언**:
  1. `functionBlock`으로 `approveBatch`를 자르고 `onDone`이 그 함수를 가리키는 여는 태그를 고른다.
  2. 공용 기본 글이 여전히 `회차 취소 확정은`으로 시작하는지 본다(기본 글 무변경).
  3. 고른 태그의 `description` 값이 §2의 글과 정확히 같고 `회차 취소`가 없는지 본다.
  4. 고른 태그에 `act="APPROVAL"`이 있는지 본다.
  5. `ReauthDialog.tsx`의 `APPROVAL` 갈래(`requestApprovalReauth`)와 `api.ts`의 `withPasskey: true`·`hasPasskeyFactor` 거르기가 남았는지 본다(패스키 흐름 무변경).
- **구현 전 실패**: 3번에서 `description`이 없어 `AssertionError: 지급 묶음 승인 재인증에 description을 넘기지 않아 회차 취소 기본 글이 보인다`로 1건 실패한다. 지금 태그는 세 prop만이라 기본 글이 그려진다.
- **구현 뒤 통과**: `wiring.test.mjs` 9건(기존 8 + 새 1). 기존 J-T32 ⑥·F07C ⑧의 미수금 단언도 그대로 통과해야 한다.
- `skip`·`only`·`retry`·고정 대기·`as any`·`as unknown as` 없이 소스 문자열만 읽는다.

## 실패 확인

시험 담당이 시험 커밋 뒤 채운다. 제품 코드는 아직 바꾸지 않는다.

- 계획 단계 확인(2026-12-10, plan 담당): 저장소 밖 임시 탐침으로 현재 트리에서 `description` 부재로 위 3번 단언이 실패함을 확인했다(커밋하지 않음). 태그는 `<ReauthDialog open={reauthOpen} onClose={...} onDone={(token) => void approveBatch(token)} />`이고 공용 기본 글은 "회차 취소 확정은 …"이었다.
- 시험 담당 확인(2026-12-10, test 담당): 제품 코드를 바꾸지 않은 이 커밋에서 `F07R ①`이 계획 §3 '구현 전 실패' 그대로 1건 실패하고 기존 8건은 통과했다. 저장소 밖 임시 복사본에 계획 §2의 태그를 넣으면 9건 모두 통과함도 확인했다(커밋하지 않음).

| 명령 | 결과 | 한 줄 까닭 |
| --- | --- | --- |
| `node --test apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 9건 중 8 통과·1 실패(끝 코드 1) | `F07R ①`이 `AssertionError: 지급 묶음 승인 재인증에 description을 넘기지 않아 회차 취소 기본 글이 보인다`로 실패. 기존 J-T32·F07C ⑧ 8건은 통과 |
| `node --check apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 통과 | 문법 오류 0 |
| `corepack pnpm exec eslint apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 통과(끝 코드 0) | lint 지적 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 통과(오류 0, 경고 26) | 문서 점검 오류 0 |

## 리뷰

B라 구현 리뷰는 없다.

### 시험 리뷰

- **시각·세션**: 2026-12-10T08:24+09:00~2026-12-10T08:27+09:00, `ses_da2e4106fffeH1463hzNWsqmbU`(deepseek-v4.1-flash). 시험 담당의 설명은 받지 않고 시험 커밋·계획·실행으로 확인했다.
- **판정: 시험 고정(시험 결함 0, RV 없음).** `F07R ①`은 계획 §3의 다섯 단언을 그대로 두고, 기준 트리에서는 `description` 부재로만 1건 실패하며, 저장소 밖 임시 복사본에 계획 §2 태그를 넣으면 9/9 통과한다. 기존 8건은 바뀌지 않았고 `skip`·`only`·`retry`·고정 대기·`as any`가 없다.

**받은 것**

- 시험 커밋 `887e8c4f5`(바탕 `40b71d3fa`, 계획 `40b71d3fa`, 가지 `feature/lane-cs-F-07-15-reauth`). `git diff --stat 40b71d3fa..887e8c4f5`로 `apps/console-host/src/pages/settlements/ui/wiring.test.mjs`(+31)와 이 계획(+7/-1)만 바뀐 것을 확인했다. 제품 코드·정본·계약·생성물은 0.
- 대조한 곳: 계획 §0.2·§0.3·§2·§3, `ConnectedPage.tsx:259-276`(`approveBatch`)·`:710-717`(미수금·지급 승인 두 `ReauthDialog`), `ReauthDialog.tsx:12`·`:26`·`:50`, `admin-reauth/api.ts:180-197`, d5 §3.5(497행)·§7.10(3612행), `F-07-15-scr049.md:41`·`:347`.

**명령과 결과**(작업 폴더 뿌리, HEAD `887e8c4f5`)

| 명령 | 결과 | 한 줄 까닭 |
| --- | --- | --- |
| `node --test apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 9건 중 8 통과·1 실패(끝 코드 1) | `F07R ①`이 462행 `AssertionError: 지급 묶음 승인 재인증에 description을 넘기지 않아 회차 취소 기본 글이 보인다`로 실패. 기존 8건은 통과(기록과 같음) |
| 같은 명령, 저장소 밖 임시 복사본에 계획 §2 태그 적용(커밋 안 함) | 9건 모두 통과 | `description`·`act="APPROVAL"`을 넘기면 새 시험과 기존 8건이 모두 통과 |
| 같은 복사본에서 `description`만 짧은 다른 글로 바꿈 | 8 통과·1 실패 | `지급 묶음 승인 재인증의 description이 계획 §2의 글과 다르다`로 실패. 정확 일치 단언이 산다 |
| `node --check apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 통과(끝 코드 0) | 문법 오류 0 |
| `corepack pnpm exec eslint apps/console-host/src/pages/settlements/ui/wiring.test.mjs` | 통과(끝 코드 0) | lint 지적 0 |
| `node --test .../model/settlement-payout.test.mjs` | 8건 통과 | 계획 §4는 7건이라 적었지만 바탕 `40b71d3fa`에서도 이미 8건이다. 실패 0 |
| `node --test .../ui/receivables-ui.test.mjs` | 5건 통과 | 계획 §4는 4건이라 적었지만 바탕에서도 5건이다. 실패 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 26 | 계획 기록과 같다 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(리뷰 커밋 전) | `[차례]` 시험 뒤 review 없음·`[구성]` review·impl 없음 | 이 리뷰 커밋이 앞의 둘을 채우고 `impl`만 남는다(구현 전 정상) |

**지적**

없음(RV-01 없음).

**확인했으나 문제 없음**

- **지급 승인 대화상자를 고른다**: `functionBlock(page, 'createOpsApprovalRequestApproval(')`의 이름이 `approveBatch`이고, `onDone` 식이 그 함수를 가리키는 태그만 고른다. 같은 화면 미수금(`runReceivable`) 대화상자나 블록 밖 문자열로는 통과하지 않는다(RV-07의 되돌림 방지).
- **글·동작 단언**: `description`이 계획 §2 글과 정확히 같고(`assert.equal`) `회차 취소`가 없으며(음성) `act="APPROVAL"`이 있다. 계획 §3의 1~4번과 같다. 글은 d5 §3.5(패스키가 붙는 작업의 첫 단계에 다음 단계를 미리 적기)·§7.10("지급한 돈은 결제사가 되돌려 주지 않습니다")과 같은 화면 미수금 설명의 틀을 옮긴 것이고, 새 정본 값을 만들지 않는다.
- **공용 부품 무변경**: `APPROVAL_DESCRIPTION`이 `회차 취소 확정은 …`으로 시작하고 기본 `description = APPROVAL_DESCRIPTION`, `act === 'APPROVAL' ? requestApprovalReauth(...)`, `requestApprovalReauth`의 `act: 'APPROVAL'`, `withPasskey: true`, `hasPasskeyFactor(first.factors)`·`(second.factors)`를 본다. 계획 §0.2·§3의 5번과 같다. 공용 기본 글은 접두만 보지만 계획이 그 범위로 정했고 이 묶음은 공용 글을 고치지 않는다.
- **기준 실패가 정직함**: 실패는 선택·이름 단언을 지난 뒤 `description` 부재 한 곳(462행)뿐이고 `TypeError`·모듈 없음이 아니다. 기존 J-T32 ①~⑧·F07C ⑧ 8건은 모두 통과한다.
- **기존 시험 약화 없음**: diff는 파일 끝에 `F07R ①`만 더한다. 8건의 이름·단언·개수는 그대로이고 `skip`·`only`·`todo`·`retry`·고정 대기·`as any`/`as unknown as`가 없다(grep·`node --check`).
- **계획과 다르게 한 곳**: 없다. ID·이름·파일·단언 다섯이 계획 §3과 같다. 계획 §4의 모델·미수금 시험 개수(7·4)는 바탕에서도 실제 8·5라 계획 쪽 숫자가 낡았지만, 이 시험 커밋이 기존 시험을 줄이지 않았고 둘 다 실패 0이다. 구현 담당은 8·5를 기준으로 본다.
- **커밋 경계**: 시험 커밋은 `wiring.test.mjs`와 계획의 `## 실패 확인`·담당 표만 바꿨다. 제품 코드·정본·계약·생성물은 0.

**판정: 시험 고정.** `F07R ①`은 계획과 정본의 글을 정확히 단언하고, 기준 트리에서 의도한 한 곳만 실패하며, 계획 §2 태그로 9/9가 된다. 공용 기본 글·APPROVAL 갈래·패스키 흐름 무변경도 함께 고정한다. 시험을 고칠 지적은 없다.

## 시험 결과

구현 커밋 시점(2026-12-10T08:35+09:00, 세션 `ses_da2de18ceffe0cPLFeVUtM2s1O`)의 실측이다. `ConnectedPage.tsx:717-723`의 지급 승인 `ReauthDialog` 한 자리에 계획 §2의 `act="APPROVAL"`·`description`을 넘겼고 그 밖의 제품 코드·시험 파일은 고치지 않았다.

| 명령 | 결과 | 한 줄 까닭 |
| --- | --- | --- |
| `corepack pnpm --filter @peaket/console-host exec node --test src/pages/settlements/ui/wiring.test.mjs` | **9 통과 / 0 실패** | `F07R ①`이 계획 §2 글과 `act="APPROVAL"`을 보고, 기존 J-T32·F07C ⑧ 8건도 통과 |
| 같은 명령에 `.../model/settlement-payout.test.mjs`·`.../ui/receivables-ui.test.mjs`를 함께 | **8 통과 / 0 실패**, **5 통과 / 0 실패** | 계획 §4에 7·4로 적힌 개수는 시험 리뷰가 적은 대로 바탕에서도 8·5다. 셋 합쳐 22건 통과 |
| `corepack pnpm --filter @peaket/console-host typecheck` | 통과(끝 코드 0) | `tsc --noEmit` 지적 0 |
| `corepack pnpm lint` | 통과(끝 코드 0) | 뿌리 ESLint 지적 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 26 | 계획·시험 리뷰 기록과 같은 수 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(커밋 전 → 이 커밋 뒤) | 실패 → **통과(끝 코드 0)** | 커밋 전에는 `[구성]` "코드 묶음에 impl 커밋이 없다"만 남았다. 이 커밋 뒤 다시 돌려 `코드 커밋 4(plan 1·test 1·impl 1·review 1)`로 통과 |

**구현 메모**

- 공용 `ReauthDialog`·`api.ts`·`APPROVAL_DESCRIPTION`은 그대로다. 부르는 쪽에서 `description`과 `act="APPROVAL"`만 인라인으로 넘겨 같은 화면 미수금 대화상자(`:710-716`)와 같은 틀을 쓴다. `## 시험 이의` 없음.

## 기록

- **R-994(기록 담당, 2026-12-10)**: 구현 `12f754f1b`와 시험 고정 `887e8c4f5`(리뷰 `f50400aa0`)를 기록했다. SCR-049 지급 묶음 승인 `ReauthDialog` 한 자리에 d5 §3.5·§7.10을 옮긴 지급 승인 설명과 `act="APPROVAL"`을 넘겨, 회차 취소 기본 글 대신 다음 단계(비밀번호·6자리 코드·패스키)를 보이게 했다. 공용 기본 글·미수금 대화상자·`requestApprovalReauth`의 `withPasskey: true`·`hasPasskeyFactor` 거르기는 그대로다. `F07R ①` 9/9, 정산 22/22(모델 8·화면 5·연결 9), typecheck·lint·doc-check·roles-check 통과. J-T32 시험 이름은 바꾸지 않았다. `docs/review/consistency-review.md`·`docs/00-summary.md`는 합치기 뒤 전체 감독이 R 표에 넣는다(R-994 행은 이 커밋 본문에만 있다).
- **남은 것**: T2 브라우저·kind 실서버 확인(SCR-049, 패스키 창·데모 시드), 파트너 이름, 보증 단추 확인, 디자인 보드, T4(실제 송금·지급대행·KYC). `## 감독에게` 1(다른 화면의 같은 문제)·2(시험 ID)·3(열차)은 그대로 유효하고, F-07-15-scr049 `## 감독에게` 6은 `docs/lanes/lane5-cleanup.md`에 닫음으로 적었다.

## 4. 게이트

- `node --test apps/console-host/src/pages/settlements/ui/wiring.test.mjs` — 구현 전 1 실패, 구현 뒤 9 통과.
- `node --test .../model/settlement-payout.test.mjs`(7)·`.../ui/receivables-ui.test.mjs`(4) 통과.
- `corepack pnpm --filter @peaket/console-host test`·`typecheck`.
- `node --check apps/console-host/src/pages/settlements/ui/wiring.test.mjs`; `corepack pnpm lint`.
- `python -X utf8 tools/doc-check/check_all.py`(오류 0).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` — 계획 커밋만 있으면 `[구성]` 실패가 맞고, 합치기 전에 다시 돌려 통과를 확인한다.
- T2 브라우저 확인은 범위 밖. 정적 문자열이라 시험으로 확인한다.

## 5. 손댈 파일과 차례

- **계획(이 커밋)**: 이 파일 하나.
- **시험 커밋(시험 담당)**: `wiring.test.mjs`의 `F07R ①`과 이 계획의 `## 실패 확인`·담당 표. 제품 코드·정본은 그대로다.
- **시험 리뷰 커밋(리뷰 담당)**: `## 리뷰`를 채운다. 지적은 `Fix-By: test`로 고친다.
- **구현 커밋(구현 담당)**: `ConnectedPage.tsx:717` 한 자리, 이 계획의 `## 시험 결과`·담당 표. 시험이 정본과 어긋나 보이면 `## 시험 이의`에 적고 멈춘다.
- **기록 커밋(기록 담당)**: `R-994`와 `docs/PROGRESS.md`·장부·`docs/lanes/`(필요하면 BUILD_ORDER). 이 커밋들은 그 파일을 안 고친다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da2f1a882ffeUmCHtCFVPiB1OF | deepseek-v4.1-flash | 2026-12-10T08:00:00+09:00 | 2026-12-10T08:20:00+09:00 |
| test | ses_da2e84139ffeU550dB0Z1UsCa6 | deepseek-v4.1-flash | 2026-12-10T08:19:00+09:00 | 2026-12-10T08:30:00+09:00 |
| review | ses_da2e4106fffeH1463hzNWsqmbU | deepseek-v4.1-flash | 2026-12-10T08:24:00+09:00 | 2026-12-10T08:27:00+09:00 |
| impl | ses_da2de18ceffe0cPLFeVUtM2s1O | deepseek-v4.1-flash | 2026-12-10T08:26:00+09:00 | 2026-12-10T08:36:00+09:00 |

## 감독에게

1. **다른 화면의 같은 문제**: `pages/cs-approvals/ui/ConnectedPage.tsx:307`과 `.../ContractApprovalCard.tsx:181`은 부정 예매·계약 승인인데도 회차 취소 기본 글을 보인다. 회차 취소 화면(`pages/cancellation/ui/ConnectedPage.tsx:536`)은 기본 글이 맞다. 이 묶음은 SCR-049만 고친다.
2. **시험 ID**: `F07R ①`은 새 ID라 settlement §13 J-T32 목록에 없다. 기록 담당은 장부 notes에 "J-T32 승인 재인증 글 보강, F07R 1건"으로 남기고 J-T32 시험 이름은 바꾸지 않는다.
3. **열차**: `R-991` 다음의 작은 묶음이고 기록은 `R-994`다. F-04-15·K5·F-02-7·파트너 이름 묶음과 겹치지 않게 한 자리와 시험 파일만 만진다.
