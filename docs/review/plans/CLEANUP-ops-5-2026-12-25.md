# CLEANUP-ops-5: 제공 대장 파기 기록과 ClickHouse 자리 (2026-12-25)

작업 가지는 `night4/ops`, 시작점은 `9bb7679d1`이다.

## ① 한 것

- **제공 대장 파기를 파기 기록에 이었다(ADR-0555, V-T32).** 지우는 트랜잭션의 Outbox에 `audit.data-erased`를 적는다. 같은 DB의 표지만 `erasure_record`에 바로 넣지 않는다. ops DB까지 되살리면 그 표도 옛날로 돌아가므로, 사본(S3)에 먼저 남는 길을 다른 서비스와 같이 쓴다. 파기 역할에 Outbox 넣기만 더했다(ops 0087).
- 보류한 줄은 지우지도 기록하지도 않는다. 파기 기록을 적지 못하면 지우기도 되돌아간다.
- **ClickHouse 주소를 `data` 네임스페이스로 맞췄다**(`docs/devops.md` §5.2). 주소 아홉 곳과 나가는 네트워크 정책 둘이다. 다른 네임스페이스가 다시 들어오면 `DATA-PATH ①`이 실패한다.
- ops-svc 릴레이의 Kafka 쓰기 권한에 `audit.data-erased`를 더했다(`deploy/data/peaket-data.yaml`). night4/gate의 고침이 통합 가지에 들어온 뒤 그 위에서 `infra/modules/msk-iam`까지 생성기로 다시 만들었다.

## ② 권한을 더하지 않은 까닭

앞 묶음의 표를 바로잡는다. 둘 다 더할 것이 없었다.

- **`analytics-ingest`의 KMS**: 이미 있다. `infra/modules/kms/key-plan.json`의 `analytics-pseudonym`이 그 작업자에게만 `GenerateMac`을 준다. 앞 표는 MSK 모듈의 칸만 보고 없다고 적었다.
- **`inv-ingest`의 S3**: 지금 코드는 S3를 읽지 않는다. ASN 분류표를 파일(`PEAKET_INV_ASN_TABLE`)로 받는다. 쓰지 않는 권한이라 주지 않는다. S3에서 읽는 기능(B-T7 ①)을 만들 때 그 객체 하나의 읽기만 준다.

## ③ 남은 것

- 접속기록 ClickHouse의 이름이 두 가지다. 수집기는 `clickhouse-access-log`에 쓰고, 하루 사본 차트는 `clickhouse`에서 읽는다. 정본은 접속기록 DB를 분석 DB와 떨어진 곳에 둔다고 적는다. 서버를 배포할 때 하나로 맞춰야 한다.
- `data` 네임스페이스는 메시에 등록돼 있다. ClickHouse 파드는 메시에서 빼는 표시가 필요하다(`docs/architecture.md` §3.2).
- 인증서 발급자(cert-manager 사설 CA)는 추천으로 남긴다.

## ④ 돌린 검사

| 검사 | 결과 |
| --- | --- |
| ops-svc 단위 시험 전체 | 2,642개 통과 |
| 실제 DB 시험: `provision-ledger-purge` 5, `erasure-reapply` 7, `access-log-purge` 5, `compliance-records` 5, `fraud-approval-roundtrip` 13 | 통과. `erasure-reapply`는 되살린 ops DB를 다시 지웠을 때 보류한 줄이 남고 살아 있는 DB와 같은지까지 본다 |
| platform `erasure` 단위 시험, 배포 정의와 `tools/ci` 시험 | 통과 |
| 타입 검사(ops-svc, platform, close-runner), 고친 폴더의 ESLint | 오류 없음 |
| 권한 선언 견주기(`kafka-acl`), 파기 대상 견주기(`erasure-coverage`) | 어긋남 없음 |
| 통합 가지(`ebef9d037`) 위로 옮긴 뒤 다시 돌린 것: `erasure-reapply` 7개, `provision-ledger-purge` 5개, 권한·데이터·배포 시험, ops-svc·platform 타입 검사 | 통과 |
