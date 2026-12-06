# 소유자 결정 기록: OWNER-DECISIONS-2026-12-06

- **무엇**: 2026-12-06 소유자 결정을 계획과 장부에 기록하는 문서 묶음이다. 결정 표, 적용할 계획·행, 남은 몫을 적는다. 코드·IaC·워크플로는 바꾸지 않고, 원격으로 푸시하지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-owner-decisions`, 가지 `docs/owner-decisions-2026-12-06`, 출발점 `origin/develop` `485e226e3`(R-928, ADR-0443 동결 전체 해제).
- **묶음 성격**: 문서 묶음이다. 계획(plan) → 문서(doc) → 리뷰(review) 차례다. `Batch: OWNER-DECISIONS-2026-12-06`을 달고, `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **경계**: 이 파일은 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. `docs/BUILD_ORDER.md`의 F 행 상태를 `완료`로 바꾸지 않는다. 소유자가 정하지 않은 값을 새로 만들지 않는다.

## 1. 결정 표

| ID | 결정 | 출처 | 문서 반영 |
| --- | --- | --- | --- |
| OD-01 | **화면 예산(CIFIX-web)**을 다음 일곱 가지로 확정한다. ① H-1 부스 재발급은 별도 경로로 둔다. ② H-2 결제 화면 사기 안내 문구를 옮기고 결제 예산을 **181kB**로 한다. ③ H-3 홈 기준선을 **174.8kB**로 한다. ④ H-4 실제 파트너 `/events` Lighthouse는 파트너 API 대역(stub)으로 계속 돌린다. ⑤ H-5 PR #95를 CIFIX web 가지와 합치지 않는다. ⑥ H-6 실제 `/cs/approvals`도 768px에서 2열로 본다. ⑦ H-7 FE-T43 web-push 90초는 제품 회귀(regression)로 보고 먼저 진단한다. | 소유자 결정 2026-12-06(CIFIX-web) | 이 문서에 기록만 한다. CIFIX-web 계획·`docs/frontend.md` 예산 표는 그 묶음에서 반영한다. 이 묶음은 화면 코드·예산 검사를 바꾸지 않는다. |
| OD-02 | **동결 달력(F-02-3)**: F-02-3에 한해 **Docker/kind 창을 승인**한다. 실제 달력은 `ops-calendar/upcoming-onsales.json`(실제 S3 일정 입력)과 2시간 안 새로 고침(`STALE_BLOCK_MS=2h`)이 필요하므로, 빈 달력·게이트 예외를 만들지 않고 **T4에서 실제 달력 생성기(AWS/S3+CronJob)를 먼저 돌린다**. 그래서 이슈 #95·#97은 그 T4 전까지 막힌다. `freeze-gate`는 약화하지 않는다. | 소유자 결정 2026-12-06 | 이 문서, `docs/BUILD_ORDER.md` F-02-3 행·BOT-140 줄. F-02-3 합치기와 실제 달력 생성은 이 묶음에서 하지 않는다. |
| OD-03 | **F-09-2/BAS-050**: **Drizzle SQL 파일 + 전체 자체 실행기**를 고른다. Atlas·node-pg-migrate는 쓰지 않는다. 실제 PostgreSQL 세 안 비교(PoC)는 하지 않으므로 D-T44 판정은 **`[가정]`**으로 남긴다. 기능은 완료로 바꾸지 않고, **T1은 끝났고 T2가 남는다**. | 소유자 결정 2026-12-06(RECLASS-2026-12-04 §13 10) | `docs/review/plans/F-09-2.md` 머리·§2·§3.1·§8, `docs/BUILD_ORDER.md` F-09-2 행. |
| OD-04 | **F-08-15**: 수집 도구는 **Sentry 관리형(Sentry 클라우드)**을 고른다. GlitchTip은 쓰지 않는다. 실제 계정·DSN·SDK 설치·오류 피크 측정은 **T4**로 남긴다. | 소유자 결정 2026-12-06(RECLASS-2026-12-04 §13 7) | `docs/review/plans/F-08-15.md` 머리·§2·새 결정 절, `docs/BUILD_ORDER.md` F-08-15 행. |
| OD-05 | **F-09-9**: admin-totp KMS 키는 이미 결제 키와 분리되어 있으므로 **별도 키를 유지**한다. identity-svc에는 그 키의 **`GenerateDataKey`+`Decrypt`만** 주어 봉투 암호화를 하게 하고, 결제 키를 공유하지 않는다. HOT-415의 세션 토큰 WebSocket 전파는 **T4 실제 시나리오 검증으로 미룬다**. | 소유자 결정 2026-12-06 | `docs/review/plans/F-09-9.md` §8(필요하면 머리), `docs/BUILD_ORDER.md` F-09-9 행에 한 줄. |
| OD-06 | **F-09-12**: 데모 총 예산은 **5만 원**, 예산 경보는 **이메일**로 받는다. 실제 주소는 저장소에 적지 않고 **AWS Budgets에 직접** 넣는다. 데모는 **2026년 12월**에 한다. 행 상태는 서명된 GHCR 다이제스트를 기다리는 **대기** 그대로다. | 소유자 결정 2026-12-06 | `docs/BUILD_ORDER.md` F-09-12 행. `INF-050` 단계 줄에는 이 묶음에서 덧붙이지 않는다(행과 같은 내용이라 중복을 피한다). |
| OD-07 | **BOT-140**: AWS 계정은 있다. 예산 상한은 **10만 원**, WAF 로그는 **us-east-1**·보존 **30일**, 콘솔·WAF 접근은 **SSM/프라이빗 접근**(고정 VPN 출구 IP 없음), 보안 경보는 **GitHub Issues**, CloudTrail 조직 추적(organization trail)은 **이번 T4에서 제외**한다. 실제 자원 생성·적용은 T4로 남긴다. | 소유자 결정 2026-12-06 | `docs/BUILD_ORDER.md` BOT-140 줄, `docs/review/plans/F-09-6.md` 새 결정 절. |
| OD-08 | **GAT-252 Q5**: 소유자가 확인한 것은 새 **CS 건 대기열(GAT-252-cs)**의 값이다. 전역 멈춤 **30초**, DEAD까지 **8회**, 임대(lease) **120초**, DONE/DEAD 보존 **30일**. 기존 알림 작업(`notification_job`/`notification_delivery`)의 `NOTIFY_MAX_ATTEMPTS = 6`은 **별개 기존 동작**이며 이 결정으로 바뀌지 않는다. 기존 원장에는 DONE 상태가 없고, 30초는 CS 건 sink 재시도 쉼(`fan-notification-worker.ts:635`)이다. 8회·DONE/DEAD 30일을 기존 알림 작업의 현재 값으로 적지 않는다. | 소유자 결정 2026-12-06 | `docs/review/plans/F-06-9.md` 끝(새 확인 절), `docs/PROGRESS.md` 진행 로그. F-06-9 계획의 기존 Q5(Solapi 응답 모양) 절은 건드리지 않는다. |

- **OD-01의 쉬운 말**: 화면이 내려받는 JavaScript 크기를 재는 예산 검사에서, 부스 재발급 화면은 결제·홈과 다른 경로로 재고, 결제는 181kB·홈은 174.8kB를 기준선으로 삼는다. 실제 파트너 공연 목록 화면은 파트너 API 대역으로 Lighthouse를 계속 돌리고, 관제 승인 화면은 768px에서도 2열로 확인한다. 웹 푸시 90초 소요는 예산 문제가 아니라 제품 회귀로 보고 원인을 먼저 찾는다. H-5는 PR #95를 CIFIX web 가지와 합치지 않는다는 뜻이다.
- **#95 구분**: OD-01 H-5의 `PR #95`는 풀 리퀘스트 번호이고, OD-02의 `이슈 #95`는 F-02-3 달력 이슈 번호다. 서로 다른 대상이다.
- **OD-03의 쉬운 말**: 마이그레이션 도구는 Drizzle이 만든 SQL 파일을 그대로 쓰고, 실행·잠금·재시도·기록 이관은 우리가 만든 전체 실행기가 맡는다. 기성 도구(Atlas·node-pg-migrate)는 받지 않는다. 실제 PostgreSQL에서 세 도구를 견주는 실험은 하지 않으므로 그 판정은 문서 비교에 따른 가정으로 남는다.
- **OD-05의 쉬운 말**: TOTP 시드를 암호화하는 키는 결제용 키와 따로 둔다. identity-svc는 자기 키로 데이터 키를 만들고 풀 수만 있고, 결제 키에는 손대지 않는다.
- **OD-07의 쉬운 말**: AWS 계정은 이미 있고, 이번 보안 작업의 비용 상한은 10만 원이다. WAF 로그는 버지니아 북부(us-east-1)에 30일 보관한다. 콘솔과 WAF는 공인 IP를 고정하지 않고 SSM·프라이빗 접근으로 들어간다. 보안 경보는 GitHub Issues로 받고, 여러 계정을 묶는 CloudTrail 조직 추적은 이번 T4에서 하지 않는다.

## 2. 적용할 계획·행(이 묶음의 문서 커밋)

| 파일 | 자리 | 바꿀 것 |
| --- | --- | --- |
| `docs/review/plans/F-09-2.md` | 머리, §2, §3.1, §8 | 2026-12-06 소유자 결정(Drizzle SQL + 전체 실행기)을 적고, "소유자 결정 대기"를 "결정됨"으로 고친다. 세 안 PoC는 하지 않아 D-T44가 `[가정]`임을 유지한다. 기능 완료로 바꾸지 않고, **T1은 끝났고 T2가 남는다**. |
| `docs/BUILD_ORDER.md` | F-09-2 행(151행 부근) | "2026-12-06 소유자 결정: Drizzle SQL + 전체 실행기"를 더하고 "BAS-050 실측 소유자 결정 대기" 문구를 고친다. 상태는 `일부 완료` 그대로다. |
| `docs/review/plans/F-08-15.md` | 머리, §2 4번, 새 결정 절 | "2026-12-06 소유자 결정: Sentry 관리형"을 적고, "Sentry vs GlitchTip 확인 필요"를 "Sentry 관리형 채택, 계정·DSN·설치·피크는 T4"로 고친다. |
| `docs/BUILD_ORDER.md` | F-08-15 행(149행 부근) | Sentry 관리형 결정과 T4 잔여를 더한다. 상태는 `일부 완료` 그대로다. |
| `docs/review/plans/F-09-9.md` | §8 | HOT-415의 세션 토큰 WebSocket 전파를 T4 실제 시나리오 검증으로 미룬다는 소유자 결정을 더한다. KMS 키 분리·`GenerateDataKey`+`Decrypt` 결정도 함께 적는다. |
| `docs/BUILD_ORDER.md` | F-09-9 행(156행 부근) | HOT-415 T4 미룸과 admin-totp 키 분리 결정을 한 줄 더한다. 상태는 `일부 완료` 그대로다. |
| `docs/BUILD_ORDER.md` | F-09-12 행(157행) | 5만 원·이메일 경보(주소는 저장소 밖)·2026년 12월 데모를 적는다. 상태는 `대기`(서명된 GHCR 다이제스트) 그대로다. |
| `docs/BUILD_ORDER.md` | BOT-140 줄(568행) | AWS 계정 있음, 10만 원, us-east-1·30일, SSM/프라이빗 접근, GitHub Issues, CloudTrail 조직 추적 제외를 적는다. 줄은 체크하지 않는다. |
| `docs/review/plans/F-09-6.md` | 끝(담당 표 뒤) | 같은 BOT-140 결정을 새 절로 적는다. 실제 T4 생성·적용은 남는다. |
| `docs/review/plans/F-06-9.md` | 끝(새 확인 절) | GAT-252-cs CS 건 대기열의 30초 멈춤·8회 DEAD·120초 임대·DONE/DEAD 30일 보존을 기록한다. 기존 알림 작업의 `NOTIFY_MAX_ATTEMPTS = 6`은 별개 기존 동작이라 바꾸지 않는다고 구분한다. |
| `docs/review/consistency-review.md` | §3 문제 해결 대장 끝 | R-934 행을 더한다. |
| `docs/00-summary.md` | §4 변경 요약 끝 | R-934 한 줄을 더한다. |
| `docs/PROGRESS.md` | `## 진행 로그` 맨 위 | 2026-12-06 R-934 진행 로그 한 줄을 더한다. |

- **F-02-3**: `docs/BUILD_ORDER.md` F-02-3 행과 BOT-140 줄에 "2026-12-06 소유자 결정: F-02-3에 한해 Docker/kind 창 승인, 실제 달력은 T4에서 실제 S3 일정 입력으로 먼저 생성, 빈 달력·게이트 예외 없음, #95/#97은 그 T4 전까지 막힘"을 적는다. 상태는 `일부 완료` 그대로다.
- **화면 예산**: CIFIX-web 계획과 `docs/frontend.md` 예산 표를 이 묶음에서 고치지 않는다. 그 결정은 CIFIX-web 묶음이 자기 계획·표에 반영한다. 이 문서는 결정의 출처와 값을 남긴다.

## 3. 이번 묶음에서 하지 않는 것

- 코드·IaC·워크플로·계약 생성물을 바꾸지 않는다.
- `docs/BUILD_ORDER.md`의 어떤 F 행도 `완료`로 바꾸지 않는다. 단계 줄 BOT-140도 체크하지 않는다.
- F-02-3을 실제로 합치지 않는다. Docker/kind 창은 F-02-3에만 승인됐고, 실제 달력 생성기(AWS/S3+CronJob)는 T4에서 먼저 돌린다.
- 빈 `deploy/calendar/freeze.json`을 넣거나 `freeze-gate` 예외를 만들지 않는다. #95·#97은 실제 달력 T4 전까지 막힌 상태로 둔다.
- F-09-2의 T2, F-08-15의 T4, F-09-12의 서명 다이제스트, BOT-140의 실제 T4 자원, HOT-415의 T4 실제 시나리오를 하지 않는다.
- 화면 예산 CIFIX-web의 H-1~H-7을 `docs/frontend.md`·CIFIX-web 계획에 반영하지 않는다. 그 묶음 몫이다.
- GAT-252-cs CS 건 대기열의 값을 코드에서 다시 재거나 바꾸지 않는다. 소유자가 확인한 CS 큐 값을 기록만 하고, 기존 알림 작업의 `NOTIFY_MAX_ATTEMPTS = 6`은 그대로 둔다.

## 4. 남은 것

- **리뷰**: 이 묶음은 문서 묶음이라 계획·문서 커밋 뒤 새 세션 리뷰가 필요하다. 이 계획 커밋 시점에는 리뷰가 없다.
- **F-02-3**: 실제 달력 생성기(AWS/S3+CronJob)를 T4에서 먼저 돌려 `ops-calendar/upcoming-onsales.json`을 실제 S3 일정 입력으로 만들고 2시간 안에 새로 고친다(`STALE_BLOCK_MS=2h`). #95·#97은 그 전까지 막힌다. Docker/kind 창은 F-02-3에만 승인됐다.
- **F-09-2**: BAS-060 T2(릴리스 플래그·차트 등 남은 몫)와 D-T44 `[가정]` 표시가 남는다. 실제 PostgreSQL 세 안 PoC는 소유자 결정으로 하지 않는다.
- **F-08-15**: Sentry 계정·DSN·SDK 설치·오류 피크·실제 전송은 T4다.
- **F-09-12**: 서명된 GHCR 이미지 다이제스트가 있어야 데모를 켤 수 있다. 예산 경보 주소는 저장소에 적지 않는다.
- **BOT-140**: 실제 WAF·보안 그룹·CloudFront 웹 ACL·SSM 접근·GitHub Issues 경보·WAF 로그 파이프라인은 T4다.
- **HOT-415**: 실제 엣지(CloudFront 뒤)의 WebSocket 핸드셰이크·세션 토큰 전파는 T4 실제 시나리오 검증이다.

### 검증

- **문서 점검**: `python -I -X utf8 tools/doc-check/check_all.py` → **오류 0·경고 13**(기존 경로·openapi·mermaid 경고). 이 문서 커밋 전에 돌렸다.
- **역할 검사**: 계획·문서 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`를 돌린다. 문서 묶음이라 `review` 커밋이 없다는 실패를 예상한다.
- **범위**: `git status --short`로 이 묶음이 `docs/` 아래 파일만 바꿨는지 확인한다.

### 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-owner-decisions-plan | deepseek-v4.1-flash | 2026-12-06T22:36+09:00 | 2026-12-06T22:55+09:00 |
| doc | opencode-owner-decisions-doc | deepseek-v4.1-flash | 2026-12-06T22:55+09:00 | 2026-12-06T23:20+09:00 |
| review | opencode-owner-decisions-review | deepseek-v4.1-flash | 2026-12-06T23:11+09:00 | 2026-12-06T23:16+09:00 |

### 리뷰

- **리뷰(2026-12-06T23:11+09:00, `opencode-owner-decisions-review`)**: 계획 `646dd2b28`, 문서 `2ed3b32cb`, F-02-3 보강 `053d3975b`, 지적 반영 `54d2ee383`을 `origin/develop` `485e226e3` 기준으로 대조했다. 지적 4건(F-08-15 요약의 Sentry/GlitchTip 모순, GAT-252 Q5의 8회·DONE/DEAD와 기존 알림 작업 6회 혼동, OD-01의 H-5 누락, F-09-2 T1/T2)이 모두 닫혔다. H-5의 PR #95와 OD-02의 F-02-3 이슈 #95도 구분됐다. F-02-3은 전용 Docker/kind 창, T4 실제 S3 달력 생성기 선행, 빈 달력·게이트 예외 없음, #95/#97 차단, BOT-140 창 분리를 지킨다. `053d3975b`·`54d2ee383`은 `docs/`만 바꿨고 코드·IaC·워크플로 변경은 없다. 문서 점검 오류 0·경고 13, 기록 점검 통과. 문서 묶음 관례대로 `Review-Of` 없이 역할 검사가 통과했다. **판정: 문서 지적 0건, 동결(수용).**
