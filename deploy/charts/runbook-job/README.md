# runbook-job 차트 (비상 런북 Job)

ops-svc가 멈춰 관제 콘솔로 명령을 낼 수 없을 때, 온콜 운영자가 서명한 명령 묶음 하나를 제어 gRPC 포트로 보내는 Job이다.
정본은 [docs/features/control-tower.md](../../../docs/features/control-tower.md) §5·§14 C-T13·C-T28,
[docs/infra.md](../../../docs/infra.md) §9 '비상 런북 통제', [docs/runbooks/RB-08.md](../../../docs/runbooks/RB-08.md) §4다.

## Argo CD 밖에서 수동으로 적용한다

이 차트는 Argo CD ApplicationSet·Application을 만들지 않고 `deploy/jobs`에도 넣지 않는다.
자동 동기화를 켜면 장애 때 Job이 되풀이해 만들어지거나 지워질 수 있어서다. 운영자가 아래 명령을 직접 한 번 돌린다.

```bash
helm upgrade --install runbook deploy/charts/runbook-job \
  --namespace ops-breakglass --create-namespace \
  --set env=prod \
  --set image.repository=<ECR 저장소> \
  --set image.digest=sha256:<64자리> \
  --set bundle.configMap=runbook-bundle \
  --set commanderKeys.configMap=runbook-commander-keys \
  --set auditBucket=<S3 Object Lock 앵커 버킷>
```

Job은 `ttlSecondsAfterFinished: 3600`(1시간 [가정])이 지나면 사라진다. 결과를 확인하기 전에 사라졌다면 같은 묶음으로 다시 만들지 말고
새 Job 이름(`--set job.name=runbook-2`)을 쓴다. 같은 이미지·같은 묶음이면 받는 쪽이 `replayed`로 답한다.

## 필요한 ConfigMap 둘

| ConfigMap | 키 | 무엇 |
| --- | --- | --- |
| `bundle.configMap`(예: `runbook-bundle`) | `bundle.json` | commander 서명이 끝난 명령 묶음. `/bundle/bundle.json`에 읽기 전용으로 붙는다 |
| `commanderKeys.configMap`(예: `runbook-commander-keys`) | `commander-keys.json` | 운영자 공개키 목록(`PEAKET_RUNBOOK_COMMANDER_KEYS`). 키 ID는 `op-key-<임의 값>` 꼴이다 |

두 ConfigMap은 저장소에 두지 않는다. 운영자가 incident 중에 만들고 Job이 끝나면 지운다.

## 환경·권한

- Job 환경은 여덟 개뿐이다: `PEAKET_ENV`(직접 값), `AWS_REGION`, `PEAKET_RUNBOOK_AUDIT_BUCKET`, `PEAKET_RUNBOOK_COMMANDER_KEYS`(ConfigMap 키 참조),
  제어 주소 넷(`PEAKET_PURCHASE_CONTROL_GRPC_ADDRS`·`PEAKET_ADMISSION_CONTROL_GRPC_ADDRS`·`PEAKET_QUEUE_CONTROL_GRPC_ADDRS`·`PEAKET_PAYMENT_CONTROL_GRPC_ADDRS`, 모두 50061).
- `PEAKET_RUNBOOK_AUDIT_DIR`·`PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT`·`PEAKET_KMS_ENDPOINT`·`SIMULATOR` 같은 local·CI용 흉내 값은 넣지 않는다.
- 네트워크는 나가는 쪽만 연다: 제어 50061(`queue`·`purchase`), DNS 53, 공인 443(S3). 들어오는 연결은 없다.
- 파드는 비루트(1000)·읽기 전용 루트 파일 시스템·`capabilities.drop: [ALL]`·`RuntimeDefault` seccomp로 돈다.
- `rbac.enabled`(기본 true)는 운영자 Group(`peaket-breakglass-operators`)에 Job·ConfigMap 만들기와 Pod 로그 보기만 준다. `secrets`·`pods/exec`·`*`는 없다.

## T4에서 확인할 것

이 차트는 정적 시험만 거쳤고 실제 클러스터에 적용하지 않았다(미실행). T4에서 다음을 확인한다.

1. `ops-breakglass` 네임스페이스와 EKS 접근 항목(운영자 Group)이 실제로 있는지.
2. EKS Pod Identity가 `automountServiceAccountToken: false`에서도 Job IAM 역할을 주는지.
3. S3 Object Lock 앵커 버킷(`infra/modules/runbook-breakglass`)과 Job IAM 정책(`<버킷>/runbook/v1/*`의 PutObject·PutObjectRetention·GetObject)이 붙는지.
4. Kyverno가 이 렌더를 통과시키는지(다이제스트·`PEAKET_ENV` 직접 값·PSS Restricted·데모 이미지 없음).
5. 서울 KMS가 멈췄을 때 도쿄 복제 키로 서명되는지(RB-08 §6).
