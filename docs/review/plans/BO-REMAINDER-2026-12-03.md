# BO-REMAINDER-2026-12-03 — BUILD_ORDER 잔여 코드 몫과 역할 꼬리말 예외 기록

- **독자**: 감독, 소유자, 다음에 `roles-check.mjs`로 기록을 대조하는 사람.
- **범위**: 2026-12-03~04 감독 세션 'build_order.md 남은 작업'이 `develop`에 올린 묶음(`75771324e..f4feadbb2`, R-856~R-858)과 이 기록(R-859).
- **정본 관계**: 역할 나누기와 꼬리말 규칙의 정본은 [docs/architecture.md](../../architecture.md) §8.6 '역할 나누기'다. 이 파일은 그 규칙을 어긴 사실과 대응표만 적고, 규칙을 바꾸지 않는다.

## 1. 무엇을 어겼나

§8.6은 기능 작업 커밋마다 마지막 꼬리말 덩이에 `Role`·`Agent-Session`·`Batch`를 하나씩 달고, 합치기 전에 `roles-check.mjs`로 '꼬리말이 빠진 커밋이 없다', '역할마다 세션이 다르다', 계획 파일의 담당 표를 보라고 한다. 2026-12-04부터는 모든 항목이 합치기를 막는다.

이 묶음은 다음을 어겼다.

1. **꼬리말 없음**: 감독 커밋과 작업 에이전트 22곳의 커밋이 `Co-Authored-By`만 달고 `Role`·`Agent-Session`·`Batch`를 달지 않았다(아래 §3의 가지 모두, §4의 감독 커밋 모두).
2. **역할 분리 안 함**: 에이전트 하나가 한 묶음의 계획·시험·구현을 함께 맡았고, 시험 리뷰 담당을 따로 두지 않았다. 시험을 먼저 써서 실패를 확인한 뒤 구현하는 차례는 지켰다(각 계획 파일의 '잔여 2026-12-03' 절).
3. **합치기 전 역할 확인 안 함**: `roles-check.mjs`를 돌리지 않고 `develop`에 푸시했다. CI 워크플로에는 이 검사가 없어 CI도 잡지 않는다.

까닭: 감독이 바로 앞 감독 커밋들(R-845~R-855, 같은 날)이 꼬리말 없이 쌓인 관행을 확인 없이 따랐다. 소유자가 2026-12-04 짚어 알았다.

## 2. 처리(소유자 결정 2026-12-04 "예외 기록 남겨")

- 이미 `develop`에 올라간 커밋은 다시 쓰지 않는다. 1,395커밋을 고쳐 강제 푸시하면 다른 작업 폴더와 가지가 모두 어긋난다.
- 대신 이 파일의 대응표(§3·§4)로 커밋과 맡은 세션을 짝짓는다. 합치기 커밋 제목의 가지 이름(`worktree-agent-…`)이 세션의 이름표다.
- 이 기록 커밋부터 감독 커밋은 `Role`·`Agent-Session`·`Batch` 꼬리말을 단다. 새 기능 작업은 §8.6대로 역할마다 다른 세션을 띄우고, 합치기 전에 `roles-check.mjs`를 돌린다.

## 3. 담당 표 — 작업 에이전트(모두 Claude Opus 5.5, 각자 git worktree)

시각은 합치기 커밋의 커밋 시각(KST)이다. 역할은 실제로 한 일이고, 한 세션이 여럿을 맡았다(위 §1 2).

| 합치기 커밋 | 합친 시각 | 가지(세션 이름표) | 커밋 수 | 맡은 일(ID) | 실제 역할 |
| --- | --- | --- | --- | --- | --- |
| d44338c29 | 2026-12-03 19:31 | worktree-agent-a13ee5690eb694bae | 2 | F-02-5 applyStatus 표시(C-T54) | plan·test·impl |
| def079dc3 | 2026-12-03 20:00 | worktree-agent-ad0de4a9ef5ba7b71 | 4 | GAT-120 온세일 창 미루기(R-T53, ADR-0404) | plan·test·impl |
| b58976b1f | 2026-12-03 20:07 | worktree-agent-a2a09303c7a5f297e | 3 | BOT-080 표본 원장(ADR-0406) | plan·test·impl |
| 525ac4dcd | 2026-12-03 20:21 | worktree-agent-a2811a6c3e94f2d1a | 3 | F-04-19 이미지·F-01-10(ADR-0403) | plan·test·impl |
| 1d6b42b9f | 2026-12-03 20:21 | worktree-agent-a3d1da88e4c727f47 | 3 | LCH-150 닉네임·멱등(ADR-0402) | plan·test·impl |
| ec583e23d | 2026-12-03 20:29 | worktree-agent-a13a0fab26e3039f2 | 4 | LCH-090 휠체어석·재개 남은 회차(ADR-0401) | plan·test·impl |
| 9e052c153 | 2026-12-03 20:32 | worktree-agent-a9a88bd2999f5f4e2 | 3 | F-06-5 접속기록 점검(OPS-275, ADR-0405) | plan·test·impl |
| 082be10b4 | 2026-12-03 20:34 | worktree-agent-a43e096fc70e8f94c | 5 | PRF-175·LCH-160(ADR-0400) | plan·test·impl |
| 24209d143 | 2026-12-03 20:55 | worktree-agent-a6ac12561f46de94d | 2 | 콘솔 후속(PRF-175·LCH-160·F-06-5) | plan·test·impl |
| 35f64d223 | 2026-12-03 21:17 | worktree-agent-a1d1a5ae6b13a6edd | 4 | 낡은 통합 시험(F-09-2, SR-T7, R165-14, S-T41 ⑧) | test·doc |
| 000929376 | 2026-12-03 21:17 | worktree-agent-aa22c7b66d491757f | 3 | OPS-270 감사 받기·LCH-090 재개 거절(ADR-0412) | test·impl·doc |
| 1ae77bd23 | 2026-12-03 21:19 | worktree-agent-a3cf2fe0ad5b55551 | 5 | HOT-280 0건 주간 표(SR-T17, ADR-0414) | plan·test·impl |
| dfd492da9 | 2026-12-03 21:24 | worktree-agent-aa8a856a6af2eba13 | 3 | 메시 허용 표·빌드 맥락(D-T36) | plan·test·impl |
| f131d4434 | 2026-12-03 21:33 | worktree-agent-aa51d2da922b01f34 | 3 | GAT-310 영속 보낼 사본(ADR-0415) | plan·test·impl |
| 2f1e1a800 | 2026-12-03 21:49 | worktree-agent-a41df1b421f20d7b4 | 2 | 게이트웨이 정적 시험(HOT-400·410) | test·impl |
| 728c9e95d | 2026-12-03 21:55 | worktree-agent-af1b0ed7773921836 | 3 | PRF-192 오류 이름 목록 | plan·test·impl |
| 427c18048 | 2026-12-04 00:08 | worktree-agent-a64f7ee027b6f91ec | 1 | 빨간 단위 시험 7건(J-T3, CONS-02, PRF-180, UI-05) | test·impl |
| 9f6ae4167 | 2026-12-04 00:28 | worktree-agent-ac5cdb73a8fb32e6f | 2 | 수요 예측 원천(ADR-0416) | plan·test·impl |
| 57229710c | 2026-12-04 00:32 | worktree-agent-a3d204d578d591aef | 2 | 알림 웹훅 상한(HOT-410 D-T50 ⑥, N-T29) | test·impl |
| 2d82950fe | 2026-12-04 02:23 | worktree-agent-a15e0460262688acd | 3 | tools/ci 기존 실패 5건(F-06-2 RV-05, MSR-030·080, 차트 CI 값) | test·impl |

다른 세션이 만들어 이 묶음에 합친 가지(그 세션의 담당 표는 그 세션 몫이다): `docs/portfolio-demo-tiers`(7ab7a1e2f, ADR-0410), `docs/tier-status-cleanup`(87025f4fa), `fix/a11y-labels`(앞으로 감기, a626eb0d4·e9a1b348b), 그리고 `develop`에만 있던 2026-11-24~26 커밋 39개(2e9a89038로 합침, ADR 번호 0408·0409·0392로 옮김).

## 4. 담당 표 — 감독 세션

세션 이름표 `claude-build-order-remainder-supervisor`(Claude Opus 5.5). §8.6은 감독이 코드와 시험을 쓰지 않는다고 하지만, 아래 커밋 일부는 감독이 직접 고쳤다(예외 2).

| 커밋 | 실제 역할 | 내용 |
| --- | --- | --- |
| d6c387905, 2e9a89038 | record | develop 로컬 커밋 합치기·ADR 번호 옮김 |
| f6a973879 | impl | 콘솔 셸 테마 함수 호출(ADR-0384) |
| 0c3885483, 984ec3d44 | test·impl·doc | identity 닉네임 호출 허용(LCH-150) |
| 4e884d908 | build | 게이트웨이 라우트 생성물 |
| 1528a19b6, a3dcab238 | test | 낡은 통합 시험(payment·ops) |
| 3e64d41d7 | test·impl·doc | CS 처리함 거르기(R-T51) |
| 9c2c33634 | test·impl | 자동 지급 전송 지문 대조(ASVS 2.3.4) |
| 577b70702 | impl | 수요 예측 404 제목(PRF-192) |
| 04ddc6d21, f6dc05a01 | record | BUILD_ORDER·PROGRESS 기록(R-856~R-858) |
| f4feadbb2 | impl | gitops-check 빈 워크플로 식(CI 시작 실패) |

## 5. 남는 위험

- 역할 분리가 없었으므로 시험과 구현을 같은 맥락이 썼다. 시험 리뷰가 잡았을 '시험이 구현을 따라 쓴' 결함은 확인하지 않았다. A등급 범위(돈·좌석·순번)에 닿은 묶음 — GAT-120(일괄 환불), PRF-175(닫힌 주문 과금), 자동 지급 지문 대조(9c2c33634), GAT-310(예매 제한) — 은 다음 기회에 새 세션의 시험 리뷰를 받는 편이 안전하다.
- `roles-check.mjs`로 이 범위를 돌리면 꼬리말 없음으로 실패한다. 이 파일이 그 실패의 예외 근거다.
