# peaket-access-log Helm 무대(T3)

F-01-8(OPS-070) 법정 접속기록 작업 넷을 배포하기 직전의 무대다. 값의 정본은 `../jobs.yaml`·`../retention.yaml`과
`docs/observability.md` §5·§7, `docs/infra.md` §6·§10 RB-38이다. 이 차트는 그 값을 Kubernetes Job 모양으로 옮기고,
`tools/ci/f01-8-t3.test.mjs`가 정본 값과 차트 값을 견준다.

| 작업 | 일정(KST) | 하는 일 |
| --- | --- | --- |
| `reconcile` | 5분마다 | 15분 전 5분 칸의 원천·적재 건수와 identity 빈 `seq`를 대조한다 |
| `anchor` | 03:30 | 전날 하루를 대조하고 일 해시 앵커를 남긴다 |
| `copy` | 04:00 | 전날 파티션을 Parquet로 사본 버킷(S3 Object Lock 준수 모드)에 둔다 |
| `restore` | 꺼 둠 | 사람이 승인한 날짜를 하루 사본에서 되살린다(RB-38 ③④) |

## 쓰는 법

```bash
helm lint deploy/platform/observability/access-log/chart
helm template peaket-access-log deploy/platform/observability/access-log/chart \
  --namespace observability --set restore.enabled=true --set restore.date=2026-11-24
```

## 배포 전에 채울 것(T4)

- `image.tag`를 서명된 다이제스트로 고정한다(`docs/devops.md` §5.2).
- `externalSecret.remoteRef`의 실제 Secrets Manager 키와 `access-log-jobs-secrets`를 만든다.
- S3 쓰기·복원 역할(`access-log-export`·`access-log-restore`)을 ServiceAccount의 EKS Pod Identity에 붙인다.
- `targets.*` 주소를 실제 클러스터 DNS·MSK 엔드포인트로 바꾼다.
- 버킷·KMS·IAM은 `infra/stacks/staging/observability.tf`가 만든다(기본 `enable_observability_storage=false`).
