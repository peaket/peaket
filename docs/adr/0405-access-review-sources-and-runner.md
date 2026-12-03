# ADR-0405: 접속기록 점검의 근무 일정·허용 IP 원천, 이상 건 근거, 실행 방식

- **상태**: 채택(추천 적용 2026-12-03)
- **관련**: [docs/security/internal-management-plan.md](../security/internal-management-plan.md) §4.2·§4.3·§8, [docs/data.md](../data.md) `access_review`·`access_finding`·`access_finding_evidence`·`access_review_run`·`admin_data_access`, [docs/observability.md](../observability.md) §5 '접속기록 점검 신호', [docs/features/control-tower.md](../features/control-tower.md) §9 FR-064·C-T24, [docs/infra.md](../infra.md) §9 '관제 입구 경로', [ADR-0049](0049-onsale-alert-windows-and-ops-metrics.md), [ADR-0278](0278-withdrawn-review-purge-and-partner-access-log-to-ops-audit.md), [docs/review/plans/F-06-5.md](../review/plans/F-06-5.md) '잔여 2026-12-03'
- **관련 ID**: F-06-5, OPS-275, FR-064

## 맥락

- 내부 관리계획 §4.2는 매일 이상 탐지 규칙 `OFF_HOURS`(근무 일정 밖 조회·내려받기)와 `OUTSIDE_IP`(허용 IP 밖 접속 시도)를 두지만, 두 기준값은 `<운영 전 지정>`이고 정하는 사람만 적었다(근무 일정은 관리 책임자·파트너 계약, 허용 IP 목록은 플랫폼 책임자, §8 표). 값을 어디에 두고 어떻게 바꾸는지는 정본에 없다.
- 허용 IP 목록은 이미 배포 설정으로 있다. 관제 배포 웹 ACL과 gw-ops가 같은 목록을 쓰고, gw-ops는 환경별 ConfigMap `peaket-ops-allow`의 `cidrs`를 읽는다(docs/infra.md §9, ADR-0321 결정 3).
- `access_finding`에는 규칙·대상 계정·탐지 시각만 있어, 점검자가 왜 이상 건인지(몇 번, 언제, 어디서) 보려면 접속기록을 다시 뒤져야 한다. 정본은 "개인정보 원문은 넣지 않고 대상 수와 요약만 남긴다"(ADR-0049)까지만 정했다.
- 하루 탐지는 2026-12-03 첫 몫에서 ops-svc 앱 안의 24시간 타이머로 켰다. 앱 파드 여럿이 각자 돌고, 실행 성공·실패를 보는 신호가 없다. 짧게 뜨는 CronJob 파드는 Prometheus가 긁을 수 없다.

## 결정

1. **허용 IP는 gw-ops와 같은 목록 하나를 쓴다.** 탐지는 환경 값 `PEAKET_OPS_ALLOWED_IPS`(CIDR 쉼표 목록, gw-ops 환경 값과 같은 이름·꼴)를 읽는다. 환경별 값은 `deploy/envs/<환경>/gateways/peaket-ops-allow.yaml`의 `cidrs`가 원본이고, 탐지 CronJob의 정책 ConfigMap은 그 값을 그대로 옮겨 적는다(네임스페이스가 달라 같은 ConfigMap을 붙일 수 없다). 두 값이 다르면 탐지 결과가 실제 입구와 어긋나므로, 플랫폼 책임자가 함께 고친다.
   - 대상은 관제 계정(`admin_data_access.promoter_id`가 빈 행)뿐이다. 파트너 계정은 허용 IP 목록이 정본에 없어 보지 않는다 `[가정]`.
   - 대상 기록은 `admin_data_access`의 접속지다. 허용 IP 밖 로그인 시도는 웹 ACL·gw-ops가 먼저 막아 ops DB에 남지 않으므로, 그 시도 수는 입구 로그가 본다(이 규칙 밖).
2. **근무 일정은 배포 설정(JSON 한 값)으로 둔다.** 환경 값 `PEAKET_ACCESS_REVIEW_WORK_SCHEDULE`은 `{ roles, promoters, accounts }`이고 각 값은 구간 글 목록이다. 구간 글은 주간 `MON-FRI 09:00-18:00`(요일 목록·범위, `24:00` 허용, 끝이 시작보다 이르면 다음 날로 넘어감)과 절대 구간 `2026-12-24T18:00/2026-12-25T09:00`(온콜·특근)이다. 시각은 모두 KST다. 행 하나의 일정은 **계정 > 파트너(promoter) > 역할** 가운데 가장 구체적인 하나만 쓴다(근무표가 있는 사람은 역할 기본값을 보지 않는다). 일정이 없는 계정·역할은 판단하지 않고 건너뛴다.
   - API·관제 화면을 만들지 않는 까닭: 정본에 화면·계약이 없고, 근무표는 바꾼 사람과 때가 남아야 하는 운영 기준이라 Git 검토(배포 저장소의 커밋)로 바꾸는 편이 감사 흔적이 분명하다. 근무표가 자주 바뀌어 배포가 부담이 되면 identity `admin_account` 칸과 SCR-064 화면으로 옮긴다(그때 새 ADR).
   - 파트너의 '담당 회차의 공연일' 예외는 회차 날짜 원천이 필요해 이번에 넣지 않는다(T4).
   - 설정이 JSON으로 읽히지 않거나 구간 글이 틀리면 탐지 실행을 실패로 끝낸다(조용히 규칙을 끄지 않는다). 값이 비었으면 그 규칙만 건너뛰고 실행 기록에 남긴다.
3. **이상 건 근거는 `access_finding_evidence` 한 행(이상 건마다)에 둔다.** 칸은 건수, 대상 건수 합, 처음·마지막 접근 시각, 접속기록 ID(최대 100개), KST 시간대(근무 일정 밖일 때), 가린 접속 대역(IPv4 /24·IPv6 /48, 허용 IP 밖일 때)이다. 접속지 원문·사유·대상 팬 계정은 넣지 않는다(원문은 접속기록 ID로 `admin_data_access`에서 본다). 하루 탐지는 점검 구간 처음부터 다시 읽으므로 근거는 누적 값이고, 건수가 같거나 큰 값으로만 바꾼다(줄어드는 덮어쓰기 없음). `access_finding` 표는 고치지 않는다(그 표를 쓰는 점검 화면과 따로 늘 수 있게).
4. **점검자는 identity 지정에서 고른다.** 그달 점검 행을 처음 만들 때 identity `ListAdminAccounts`(관제, 활성)에서 `ACCESS_REVIEWER` 지정이 살아 있는 commander를 계정 ID 순으로 놓고 `(연×12 + 월) mod 사람 수`번째를 고른다 `[가정]`(계획 §4.3의 '책임자가 정한다'를 시스템 기본값으로 돌리는 것이다). 지정된 사람이 없으면 점검 행·이상 건을 만들지 않고 실행 기록을 `SKIPPED`(`NO_REVIEWER`)로 남겨 경보가 잡게 한다.
5. **하루 탐지는 CronJob으로 돌리고 결과를 DB에 남긴다.** `deploy/jobs/access-review.yaml`이 ops-svc 이미지의 일회 진입점 `dist/jobs/access-review-sweep.js`를 하루 한 번 01:00 KST `[가정]`에 부른다(`concurrencyPolicy: Forbid`). 실행마다 `access_review_run`(결과 SUCCESS·FAILURE·SKIPPED, 까닭, 만든·건너뛴 이상 건 수, 설정 없는 규칙)을 남긴다. ops-svc 상시 파드가 긁힐 때 이 표와 점검 표를 읽어 정본 지표(`access_review_overdue`, `access_finding_open{rule}`, `access_finding_total{rule}`)와 실행 지표(`access_review_sweep_runs_total{result}`, `access_review_sweep_last_success_timestamp_seconds`)를 낸다. 앱 안 타이머는 `PEAKET_ACCESS_REVIEW_RUNNER=cronjob`이면 켜지 않는다(local·ci 기본은 앱 안 타이머). 둘이 겹쳐도 0051 유일 색인과 근거 upsert로 결과는 같다.
6. **경보**: `access_review_overdue`가 1이면 SEV3(`kind` legal, 정본 그대로). 하루 탐지의 마지막 성공이 26시간을 넘으면 SEV3(`kind` hygiene) `[가정]`, 실패 실행이 한 번이라도 생기면 SEV3(`kind` hygiene) `[가정]`. 점검자 미지정(`SKIPPED`)은 성공이 아니므로 26시간 경보가 잡는다.

## 결과

- 좋아지는 점: 근무 일정·허용 IP가 정해지는 대로 두 규칙이 바로 돈다. 점검자는 근거 행으로 이상 건마다 건수·시간대·대역을 바로 본다. 탐지가 멈추거나 실패하면 경보가 난다. 점검자 지정을 identity 지정 하나로 모은다.
- 잃는 점: 허용 IP 목록을 두 곳(gw-ops 환경 값, 탐지 정책 ConfigMap)에 적는다. 근무표를 바꾸려면 배포 저장소를 고쳐야 한다. 근거 표 하나와 실행 기록 표 하나가 늘고, 상시 파드가 긁힐 때마다 작은 집계 질의 셋을 돈다.
- 남는 한계: `OUT_OF_SCOPE`·`INV_*` 원천은 없다. 파트너 공연일 예외와 파트너 허용 IP는 없다. 점검자를 사람이 바꾸는 경로(SCR-064 ⑤)는 아직 없다.

## 검토한 다른 안

- **identity `admin_account`에 근무 일정·허용 IP 칸과 관리 API를 둔다**: 사람마다 근무표를 화면에서 고칠 수 있지만, 정본에 계약·화면이 없고 proto·openapi·화면·두 서비스 마이그레이션이 함께 늘어난다. 허용 IP는 사람별 값이 아니라 입구 목록 하나라 계정 칸이 맞지 않는다. 결정 2의 '옮길 때' 조건으로 남긴다.
- **ops DB에 정책 표를 두고 SQL로 채운다**: 바꾼 사람과 검토가 남지 않는다.
- **`access_finding`에 근거 칸을 바로 더한다**: 근거는 매일 늘어나는 값인데 `access_finding`은 종결 판(`version`)을 비교·교환하는 표라, 탐지가 고칠 때마다 점검 화면의 판과 부딪친다.
- **CronJob이 지표를 Pushgateway로 민다**: 저장소에 Pushgateway가 없고, 실행 기록이 DB에 남아야 점검 보고(§4.5)에도 쓸 수 있다.
