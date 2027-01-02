# deploy/platform/pgbouncer — 서비스 DB PgBouncer 무대(F-09-4 T3)

F-09-4(HOT-440)의 배포 직전 준비다. 서비스 DB마다 공용 PgBouncer를 트랜잭션 풀링으로 두는 ADR-0116 결정 7의 배포 모양이다. 실제 동기화·Aurora·Secrets Manager·TLS Secret은 **T4**이고 아직 **미실행**이다.

## 값의 원천

- `values.yaml`의 풀 크기·타임아웃·TLS·인증 값은 F-09-3의 `deploy/data/peaket-data.yaml`(`generated/pgbouncer.ini`)과 같아야 한다. 다르면 `node tools/ci/f09-4-t3.test.mjs`와 `node tools/ci/platform-security.mjs t3`가 막는다.
- DB 여섯: purchase·payment·ticket·ops·identity·core. 복제 3, PDB `minAvailable: 2`, `pool_mode=transaction`, `max_client_conn=3000`, `max_prepared_statements=200`. 배포하는 환경의 파일 핸들 상한(`ulimit -n`)은 3,000보다 넉넉해야 하고, TLS 연결이 그만큼 찼을 때의 메모리는 실제 환경에서 잰다.
- 인증: `auth_type=scram-sha-256`·`auth_file=/etc/pgbouncer/userlist.txt`·`auth_query` 없음. 사용자 목록은 `ExternalSecret`이 `peaket/<환경>/pgbouncer/<DB>/userlist`에서 1분마다 다시 읽는다. 앱 비밀은 1시간 주기다.
- TLS: 클라이언트 → PgBouncer `require`, PgBouncer → Aurora `verify-full` + CA(`peaket-db-ca`).

## 렌더·검사

```bash
HELM=$(node tools/local/tools.mjs helm | cut -d' ' -f2)
"$HELM" lint deploy/platform/pgbouncer --set environment=staging
"$HELM" template pgbouncer deploy/platform/pgbouncer --namespace data --set environment=staging
node --test tools/ci/f09-4-t3.test.mjs
```

`environment`를 비우면 remoteRef 경로를 잘못 만들지 않도록 렌더가 멈춘다. 운영은 `image.digest`(sha256)를 반드시 넣는다.

## 실제 PgBouncer 확인

`packages/platform/test-int/secret-rotation-pgbouncer.int.test.ts`가 Docker로 PostgreSQL 18·PgBouncer 1.26.1 컨테이너를 띄워 `auth_file`·`RELOAD`·교체 세대 거절(D-T34 ①~③)을 확인한다. T3에서 **3/3 통과**했다.
