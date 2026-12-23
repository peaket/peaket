# ADR-0449: 런북 CLI의 로컬 KMS 서명·S3 Object Lock 감사 sink·실패 주소만 다시 보내기 (2026-12-09)

- **상태**: 채택(감독 결정 2026-12-08, lane-obs 감독. 계획 [F-02-7-local](../review/plans/F-02-7-local.md) §9~§10). 감독 결정 1~6은 채택·확인이고, §10의 값은 구현 전 추천안으로 정한 [가정]이다. 구현은 2026-12-09 F-02-7-local(T1)에서 했다.
- **관련**: [docs/features/control-tower.md](../features/control-tower.md) §5 '제어 평면 Degraded Mode'·'런북 제어 묶음의 모양'·§14 C-T13·C-T28, [docs/security/asvs/control-tower.md](../security/asvs/control-tower.md) 16.3.3·16.5.2·4.1.5, [docs/runbooks/RB-08.md](../runbooks/RB-08.md) §1·§4, [docs/api/guidelines.md](../api/guidelines.md) §5·§8, [ADR-0053](0053-crypto-hardening-pseudonyms-webhooks-stores-runbook-audit.md) 결정 11, [ADR-0341](0341-audit-chain-mac-worker-five-minute-anchor-verification-job.md) 결정 5, [ADR-0095](0095-sale-pause-single-commander-and-two-person-approval-demo.md), [ADR-0149](0149-command-audit-actor-pseudonym-reference-and-3-year-mapping.md) 결정 5, [ADR-0366](0366-degraded-pg-switch-release-control-grpc-payment-receiver-limit-ratio.md) 결정 8, [ADR-0381](0381-agrade-post-impl-review.md), [ADR-0386](0386-release-scope-and-local-frozen-tracks.md), [ADR-0443](0443-unfreeze-all-frozen-scope.md).
- **관련 ID**: F-02-7, OPS-310, C-T13, C-T28, RB-08, ASVS v5.0.0-16.3.3·16.5.2·4.1.5.

## 맥락

- F-02-7의 동결 로컬 마감(`docs/review/plans/F-02-7.md`)은 서명 묶음의 모양·받는 쪽 관문·CLI·감사 포트를 가짜 KMS와 메모리/파일 sink로만 확인했다. `S3RunbookAuditSink`는 쓰면 던지는 골격이었고 `readResult`는 늘 `null`이었으므로, 운영 경로의 감사 기록이 없고 ASVS 16.3.3·16.5.2는 부분 통과였다.
- `peaket-runbook` CLI의 제어 갈래는 `kmsSign`을 가짜로 끼운 단위 시험으로만 돌았다. 받는 쪽도 주입한 키와 재생 기억으로만 확인했고, 실제 `start()`로 띄운 받는 쪽에 묶음을 보내는 통합은 없었다.
- 이전 결과가 `PARTIAL`·`FAILED`면 CLI가 아무 주소에도 다시 보내지 않고 4로 끝났다. control-tower §5 '전파에 실패한 명령은 같은 명령 ID로 다시 보낸다'와 어긋났고, 받는 쪽이 '이미 적용됨'(6)으로 답한 주소를 실패로 셌다.
- F-02-7의 목표 등급은 T1(로컬 KMS 흉내 Docker 통합·S3 앵커 출력)과 T3(비상 Job·Kyverno·Pod Identity·IAM·KMS 키 Terraform)다(`docs/planning/05-portfolio-scope.md:110`). 이 결정은 **T1만** 닫고 T3는 `F-02-7-t3`, 실제 AWS·Job·CloudTrail은 T4로 넘긴다.

## 결정

1. **(감독 결정 1) admission-ctrl이 `@aws-sdk/client-s3` 3.1159.0을 직접 가진다.** 같은 판이 이미 워크스페이스에 있어 새 패키지는 없고 잠금 파일의 Importer 줄만 바뀐다(docs/devops.md §4.4). platform 공용 작성기는 버린다.
2. **감사 객체 이름은 `runbook/v1/<commandId>/intent.json`·`result.json`이다.** 날짜 경로는 두지 않는다. `readResult(commandId)`가 명령 ID만 알기 때문에 날짜를 모른 채 객체를 찾아야 하기 때문이다. `commandId`는 UUID 꼴만 받고 빗금·`..`·빈 글은 쓰기·읽기 전에 던진다.
3. **보존은 Object Lock 컴플라이언스 모드, 달력 7년이다.** `ObjectLockRetainUntilDate`는 쓴 시각의 UTC 해에 7을 더한 날이다(예: 2024-02-29 → 2031-03-01). mac 앵커의 `7×365일`(ADR-0341 결정 5)과 셈이 다르다. `ChecksumAlgorithm: SHA256`을 싣고, 재시도는 표준 모드 3회, 연결 1초·요청 2초에 시간 초과를 던진다.
4. **`readResult`는 없음(404·`NoSuchKey`)만 `null`이고 나머지 오류는 던진다.** `AccessDenied`·500·시간 초과·깨진 JSON이 `null`이 되면 CLI가 이전 결과를 모른 채 다시 보내므로 fail closed다(ASVS 16.5.2). 없는 버킷의 404도 '이전 결과 없음'으로 보고, 이어지는 intent 쓰기에서 실패해 6으로 끝난다.
5. **일부 실패 뒤에는 같은 명령 ID로 실패한 주소에만 다시 보낸다(감독 결정 2).** `APPLIED`는 0, `REJECTED`는 5로 보내지 않는다. `PARTIAL`·`FAILED`이고 묶음이 5분 안이면 이전 `failed` 주소에 같은 ID·판·서명으로 보내고, 새 결과의 `applied`는 앞 결과의 `applied`와 합친다(앞 적용값은 바꾸지 않는다). `failed`가 빈 `PARTIAL`·`FAILED`이거나 보낼 주소가 없으면 6이며 보내지 않는다.
6. **받는 쪽이 '이미 적용됨'(`replayed`, 6)으로 답한 주소는 적용으로 센다.** `applied`에 `{service, address, podName: '', appliedVersion: <묶음 version>, appliedAtMs: 0, replayed: true}`로 싣는다. 이전 결과가 없는 재실행도 같은 규칙이라 모두 `replayed`면 `APPLIED`·0이다. `conflict`는 적용이 아니라 거부(REJECTED·5)다. 만료된 묶음은 3으로 끝나고 "새 명령 ID로 다시 만든다"를 알린다.
7. **파일 sink·흉내 KMS/S3 주소·SIMULATOR는 local·ci에서만 허용한다(ADR-0366 결정 8).** `PEAKET_ENV`가 prod·staging·demo이거나 없으면(→prod) `PEAKET_RUNBOOK_AUDIT_DIR`와 `PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT`·`PEAKET_KMS_ENDPOINT`는 진입점에서 거부한다. demo의 `entry-pause-release --param pg=SIMULATOR`는 프리셋 오류 2다. 지금 코드의 demo 허용을 함께 좁힌다.
8. **흉내 S3 주소 이름은 `PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT`다.** 주소가 있으면 `forcePathStyle: true`, 없으면 `ignoreConfiguredEndpointUrls: true`로 공유 설정 파일의 `endpoint_url`을 무시한다(ops-svc `mac-anchor.ts`와 같은 규칙).
9. **조건부 쓰기는 두지 않는다.** `If-None-Match` 없이 버킷 판 관리에 기댄다. 같은 이름을 다시 쓰면 새 판이 생기고 옛 판은 보존 기한까지 남는다. `GetObject`는 최신 판을 읽는다.
10. **운영자 키 ID는 `op-key-<임의 값>` 꼴이고 관리 계정 ID·이름·이메일을 넣지 않는다(ADR-0149 결정 5).** RB-08 §1에 적고 코드 검사는 더하지 않는다.
11. **Pod Identity·서비스 계정 토큰 마운트는 `F-02-7-t3` 몫이다.** 추천은 `automountServiceAccountToken: false`이고 실제 EKS 확인은 T4다.
12. **ops-svc 복구 뒤 앵커를 감사 체인에 넣는 모양은 이 결정 밖이다.** 앵커는 별도 객체로 남기고, 감사 체인 편입은 방향을 정한 뒤 새 ADR로 다룬다(계획 §11). → 2026-12-24 [ADR-0535](0535-import-runbook-anchors-into-audit-chain.md)가 정했다.

## 결과

- 로컬·CI에서 moto KMS 키 둘로 CLI가 실제 `Sign`하고, 실제 `start()`로 띄운 받는 쪽이 공개키로 확인한 뒤에만 적용한다. S3 Object Lock 감사 sink가 intent·result를 컴플라이언스·달력 7년·SHA-256으로 남기고, S3 실패를 실제 어댑터에 주입해 fail closed를 본다.
- `PARTIAL`·`FAILED` 뒤 같은 파일을 다시 돌리면 실패한 주소에만 보내므로, 한 받는 쪽이 잠깐 멈췄다 살아난 경우 사람이 새 묶음을 만들지 않아도 이어진다. `replayed`는 '이미 적용됨'으로 세어 재실행이 `APPLIED`로 끝난다.
- prod·staging·demo에서 흉내 주소·파일 sink·SIMULATOR가 시작 단계에서 거부되므로, 흉내 서버가 운영 경로에 섞이지 않는다.
- 남는 한계: 실제 AWS KMS·S3 버킷·IAM·비상 Job·CloudTrail은 `F-02-7-t3`·T4다. moto는 Object Lock 삭제 거절·`GetObjectRetention`을 흉내 내지 않으므로 보존 강제는 실제 AWS에서 확인해야 한다. ops-svc 복구 뒤 감사 체인 편입도 아직 없다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| platform에 공용 S3 감사 작성기를 둔다 | 실제로 쓰는 서비스가 admission-ctrl 하나이고, 공용화하면 platform의 책임과 시험 면이 넓어진다. 같은 판의 SDK가 이미 워크스페이스에 있다 |
| 날짜 경로 `runbook/v1/<yyyy>/<mm>/<dd>/<id>/…` | `readResult(commandId)`가 날짜를 모른다. 날짜를 찾으려면 목록 조회가 필요해 읽기 한도·권한이 늘어난다 |
| 보존을 `7×365일`(mac 앵커와 같게) | ADR-0053 결정 11의 '7년'을 달력으로 읽었고, Object Lock `Years` 꼴과 맞춘다. mac 앵커와 다르다는 것을 이 ADR에 적는다 |
| `readResult`가 모든 오류를 `null`로 삼킨다 | 이전 결과를 모른 채 다시 보내 fail-open이 된다(ASVS 16.5.2) |
| `PARTIAL` 뒤 보내지 않고 4로 끝낸다 | control-tower §5 '같은 명령 ID로 다시 보낸다'와 어긋나고, 잠깐 멈춘 받는 쪽 하나 때문에 새 묶음을 만들어야 한다 |
| `replayed`를 실패로 센다 | 받는 쪽은 이미 적용했으므로 재실행이 영원히 PARTIAL이 된다. '이미 적용됨'을 적용으로 세야 감사 결과가 실제 상태와 맞는다 |
| `If-None-Match`로 같은 이름 덮어쓰기를 막는다 | 버킷 판 관리로 충분하고, 감사 sink가 SDK 조건부 머리에 기대면 흉내 서버·실제 S3의 판 차이를 코드가 떠안는다 |
| demo에도 흉내 주소·파일 sink·SIMULATOR를 허용한다 | ADR-0366 결정 8과 어긋난다. demo는 시연 환경이라 흉내 서버가 운영 경로로 새는 길을 만들지 않는다 |
| 비상 Job·키 Terraform·Kyverno를 이 묶음에 넣는다 | T3 정적 몫이라 `F-02-7-t3`로 나눈다(감독 결정 3·4). 이 묶음은 T1만 닫는다 |

## 되돌릴 조건

- 실제 AWS KMS·S3 버킷을 붙일 때(T4) Object Lock 보존 강제·삭제 거절·`GetObjectRetention`·IAM 권한을 확인하고, 코드가 실제 응답과 다르면 이 결정의 sink 세부를 고친다.
- ops-svc 복구 뒤 앵커를 감사 체인에 넣는 방향이 정해지면, 객체 이름·기록 종류·`audit_chain` 칸을 새 ADR로 정한다.
- 재전송 규칙(실패 주소만·`replayed` 적용)이 실제 장애에서 너무 좁거나 넓다고 드러나면 control-tower §5와 함께 다시 정한다.
- 키 ID 이름 규칙(ADR-0149 결정 5)이 바뀌면 RB-08 §1과 이 ADR을 함께 고친다.
