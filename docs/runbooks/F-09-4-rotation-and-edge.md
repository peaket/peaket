# F-09-4 배포 직전 절차: DB 비밀 교대 교체·MSK 재인증·WAF/CloudFront·KMS

- **독자와 용도**: 플랫폼 담당·DBA가 F-09-4(HOT-440·HOT-450)의 배포 직전 준비(T3)를 확인하고, 실제 교체·판정(T4)을 할 때 따라 하는 절차다.
- **정본**: `docs/devops.md` §8.3(정비 시간·저장소 비밀 교체)·§9.4(MSK IAM), `docs/infra.md` §4.1·§9(WAF 규칙표·응답 헤더), `docs/security/secrets-and-keys.md` 관리 규칙 1·6·9, `docs/security/asvs/delivery.md` 3.4.1·3.4.3·3.4.4·3.4.6·13.1.4·13.3.4, `docs/BUILD_ORDER.md:146`. 정본과 다르면 정본이 이긴다.
- **경계**: 이 문서의 실제 AWS(Secrets Manager·Aurora·MSK·WAF·CloudFront·KMS) 실행은 **T4**이고 아직 **미실행**이다. T3에서는 `terraform validate`·`helm template/lint`·정적 시험까지 한다.
- **정적 확인(저장소 뿌리)**:

  ```bash
  node tools/ci/platform-security.mjs all
  node --test tools/ci/f09-4-t3.test.mjs
  node --test tools/ci/platform-security.test.mjs
  ```

## 1. 저장소 비밀 교대 교체(D-T34, HOT-440)

정본은 교대 사용자 전략이다. 사용자 둘(`<서비스>_app`·`<서비스>_app_clone`)이 같은 권한의 로그인하지 않는 그룹 역할에 속하고, 교체 때마다 지금 쓰지 않는 쪽의 비밀번호만 바꾼다.

- **언제**: 정비 시간 **04:00~06:00 KST** 안에만 한다. 온세일 윈도우(오픈 10분 전~60분 뒤)와 대형·중형 변경 동결 창은 피한다(POL-028·POL-041). `infra/modules/db-secrets/secrets-plan.json`의 `scheduleExpression: cron(0 19 * * ? *)`가 UTC 19:00 = KST 04:00이다.
- **누가**: DBA가 교체를 실행하고 플랫폼 담당이 PgBouncer 목록·지표를 본다. 교체 전용 관리자 비밀은 교체 함수만 읽는다.
- **차례**(교체 함수 `packages/platform/src/secret-rotation.ts`와 같다):
  1. Secrets Manager의 `AWSCURRENT` 판에서 지금 사용자와 짝(`_clone`)을 가른다.
  2. 새 비밀번호의 SCRAM-SHA-256 검증기를 계산해 `ALTER ROLE <짝> PASSWORD '<검증기>'`로 넣는다.
  3. PgBouncer `auth_file`(사용자 목록)의 그 사용자 줄만 새 검증기로 바꾸고 관리 콘솔에 `RELOAD`를 보낸다. `auth_query`는 쓰지 않는다(Aurora에서 `pg_authid`를 읽을 수 없다).
  4. 두 판(지금 사용자·새 사용자)으로 PgBouncer를 거쳐 한 번씩 접속해 본다.
  5. 마지막에만 Secrets Manager에 새 판을 만들고 `AWSCURRENT`를 새 사용자로 옮기며, 옛 판은 `AWSPREVIOUS`로 둔다.
- **닫힘 실패**: ①~④ 어느 단계든 실패하면 `AWSCURRENT`를 옮기지 않는다. 앱은 계속 옛 판으로 붙는다.
- **TLS**: PgBouncer → Aurora 구간은 `verify-full`(서버 인증서와 호스트 이름을 함께 확인)만 받는다. 클라이언트 → PgBouncer 구간은 `require`다(`deploy/platform/pgbouncer/values.yaml`).
- **확인**: `datastore_auth_failures_total{store}`가 0보다 크면 SEV2다. 새 연결의 인증 실패만 세고, 재시도 안에서 성공하면 교체를 계속한다.
- **30일 안 재시작**: 앱은 파드가 뜰 때 환경 값을 읽는다. 교체 뒤 다음 교체 전(30일 안)에 그 비밀을 쓰는 파드를 한 번 이상 다시 띄운다(`restartWithinDays: 30`). ExternalSecret의 앱 비밀 `refreshInterval`은 1시간, PgBouncer 사용자 목록은 1분이다.
- **롤백**: `AWSCURRENT`가 아직 옛 판이면 DB·목록을 옛 검증기로 되돌리고 `RELOAD`한다. 이미 옮겼으면 다음 교체에서 짝을 다시 바꾸며, 첫 판 비밀을 쥔 파드는 재시작한다.
- **실제 확인(T4)**: 로컬은 `packages/platform/test-int/secret-rotation.int.test.ts`(실제 PostgreSQL 18)와 `secret-rotation-pgbouncer.int.test.ts`(실제 PgBouncer 1.26.1·auth_file·`RELOAD`)로 ①~③을 확인했다. 실제 Aurora·Secrets Manager·Lambda는 **미실행**이다.

## 2. MSK 재인증(D-T30, HOT-440)

- **구조**: Kafka에 IAM으로 붙는 워크로드마다 MSK 전용 역할 하나를 둔다. 토픽·소비자 그룹 권한은 그 역할에만 있고, 신뢰 정책은 그 워크로드의 Pod Identity 역할만 믿는다. Pod Identity 역할에는 `kafka-cluster:*` 권한이 없다.
- **세션 이름**: 클라이언트는 MSK 역할을 고정 세션 이름 `<워크로드>-<환경>`으로 맡는다(`infra/modules/msk-iam/iam-plan.json`·`outputs.tf`).
- **실패 시 닫힘**: 역할을 맡지 못하면 기본 자격으로 넘어가지 않고 연결을 실패시킨다. 클라이언트 라이브러리는 `aws-msk-iam-auth`이고, 로그에 `Cannot change principals during re-authentication`이 보이면 그 워크로드만 IRSA로 바꾼다(정본 §9.4, ADR-0154).
- **정적 확인**: `node tools/ci/platform-security.mjs iam`이 Pod Identity 권한·신뢰 정책·토큰 함수(`generateAuthTokenFromRole`)를 본다.
- **실제 확인(T4)**: 실제 MSK·EKS에서 재인증이 끊기지 않는지(ST-T14 ②)는 **미실행**이다.

## 3. WAF·CloudFront(D-T37·SR-T11 ②, HOT-450)

- **배포 여덟**: www·queue·queue-files·api·partner·console·scanner·developers. 이름·호스트는 `infra/modules/cloudfront-waf/edge-plan.json`과 `docs/infra.md` §4.1 표가 같다.
- **웹 ACL**: queue-files·developers에는 붙이지 않는다(과금·오탐). 화면·파트너·관제 ACL의 맨 앞은 관제 허용 IP 목록이고 `scopeDown`은 console·ops-api 호스트만 본다.
- **규칙 순서**: 관제 허용 IP → IP 평판 → 기본 규칙 → IP 속도 제한 → Bot Control. Bot Control은 화면 ACL 하나에만, `www`의 `/login/*`로 범위를 좁혀 `count`(세기 모드)로 건다. **Targeted 단계는 켜지 않는다.**
- **로그**: WAF 로그는 BLOCK·COUNT만 남기고(허용 판정 버림) 쿼리 문자열을 가린다. CloudFront 로그는 쿼리 문자열을 남기지 않는다(복귀 경로 보호).
- **TLS**: 시청자 최소 `TLSv1.2_2021`, CloudFront → 원본 `https-only`·`TLSv1.2`. API 배포와 partner·console의 `/v1/*`는 평문을 거부한다.
- **헤더**: HSTS(`max-age=31536000; includeSubDomains`, `preload` 없음)·nosniff는 원본 값을 재정의한다. CSP·Referrer-Policy는 앱 값을 덮지 않고 `packages/config/headers/security-headers.mjs`의 CSP를 가리킨다.
- **캐시**: 모든 캐시 정책은 쿠키를 캐시 키에서 뺀다(SR-T11 ②). 공연 페이지는 `x-peaket-cache-tag`(=`#event:{id}`·`#home`)로, 검색은 `/v1/search*`로 무효화한다.
- **롤백**: 규칙은 먼저 `count`로 배포해 로그를 보고, 판정이 맞을 때 `block`으로 올린다. 문제가 생기면 이전 웹 ACL ARN으로 되돌린다.
- **실제 확인(T4)**: 실제 AWS WAF에서 정상·각 위반 판을 배포해 판정을 보는 일은 **미실행**이다.

## 4. KMS(ASVS 13.1.4·13.3.4, HOT-440)

- **키 목록**: 서비스 데이터 키 열 개. 별칭·키 종류·용도·다중 리전·자동/수동 교체·삭제 대기는 `infra/modules/kms/key-plan.json`이 원천이다.
- **정책**: 계정 루트 주체(`arn:aws:iam::<계정>:root`)와 `kms:*`를 쓰지 않는다. 워크로드별 `kms:Encrypt`·`kms:Decrypt`·`kms:GenerateMac`·`kms:VerifyMac`만 주고, 셔플 시드는 queue-svc가 `Encrypt`만, admission-ctrl이 `Decrypt`만 한다.
- **끄기·삭제**: 두 사람(긴급 접근 역할 + commander)이 승인하고 삭제 대기는 KMS 최대값 **30일**로 둔다(`kms:ScheduleKeyDeletion`). 그 CloudTrail 이벤트는 SEV2 경보다.
- **교체**: 자동 교체가 있는 키는 365일, HMAC 키는 자동 교체가 없어 수동 절차를 따른다(분석 가명 1년, 관리자 페퍼 2년 안).
- **실제 확인(T4)**: 실제 키 생성·정책 적용·삭제 예약은 **미실행**이다.

## 5. 정적 확인 결과 읽는 법

- `terraform validate`는 세 모듈(kms·msk-iam·cloudfront-waf)과 새 db-secrets 모듈에서 통과해야 한다. `terraform fmt -check -recursive infra`도 통과해야 한다.
- `helm template`·`helm lint`는 `deploy/platform/pgbouncer`에서 통과해야 한다. `environment`를 비우면 렌더가 멈추는 것이 정상이다.
- 실제 AWS·클러스터 apply·유료 자원은 이 절차에서 하지 않는다. '동작한다'로 쓰지 않고 `미실행`으로 남긴다.

## 6. 엣지 매진 표시를 손으로 바꾸기(HOT-012, ADR-0456 결정 7)

경보 `edge_flag_ahead`·`edge_flag_off_unsynced`·`edge_flag_on_unsynced`가 여기로 온다. 엣지 저장소의 `sale:{회차 ID}`가 켜진 채 남으면 판매 중인 회차의 새 진입을 엣지가 막는다. **실제 AWS 실행은 미실행(T4)**이고, 아래 명령의 이름·권한은 배포할 때 확인한다.

1. **까닭을 가른다.** `queue_edge_writer_calls_total{result}`에서 무엇이 느는지 본다.
   - `rejected`: queue-svc 경고 줄의 `reason`을 본다. `version_jump`면 저장된 판보다 1만 넘게 앞선 것이다(오래 멈춘 뒤에 생길 수 있다). 저장된 값이 켜져 있으면 판매 중인데 막고 있는 것이므로 2~5번으로 그 회차의 값을 지우고 다시 켠다. 1분 안에 새로 써진다. 다른 까닭이면 queue-svc와 함수의 판이 맞지 않는 것이라 최근 배포를 되돌리고, 켜진 채 남은 값은 4번으로 지운다.
   - `denied`·`bad_response`: 권한이나 코드가 틀렸다. 기다려도 풀리지 않는다. 최근 배포를 되돌린다(아래 '되돌리기').
   - `throttled`: 누가 예약 동시성을 0으로 두었거나 한도에 닿았다. `aws lambda get-function-concurrency --function-name peaket-edge-flag-writer-sale`로 본다.
   - `timeout`·`conflict`: 잠시일 수 있다. 5초마다 다시 맞추므로 1~2분 본다.
   - `error`: 먼저 함수 로그 `edge_flag_write`의 `reason`을 본다. `not_found`면 저장소가 없거나 함수의 저장소 ARN이 틀렸다. 로그가 아예 없으면 함수나 별칭 `live`가 없어 호출이 닿지 않았을 수 있다(`aws lambda get-alias --function-name peaket-edge-flag-writer-sale --name live`). 둘 다 기다려도 풀리지 않으니 배포를 확인하고 되돌린다. 그 밖의 `error`는 1~2분 본다.
2. **원본 상태를 확인한다.** 대기열 Redis의 `q:{event:E}:notice`에서 `saleState`·`saleVersion`을 읽는다. 정본은 이 값이고 엣지 값은 사본이다.
3. **손으로 바꿔야 하면 먼저 멈춘다.** 멈추지 않으면 queue-svc가 1분 안에 되돌린다.
   `aws lambda put-function-concurrency --function-name peaket-edge-flag-writer-sale --reserved-concurrent-executions 0`
   이때 미맞춤 경보가 함께 울리는 것은 정상이다. **예약 동시성 0은 `terraform apply`가 계획 값으로 되돌린다.** 5번을 마칠 때까지 `edge-flag-writer` 모듈의 적용을 막고, 그 사실을 인시던트 기록에 남긴다.
4. **지운다.** 배포 역할로 판 표시를 읽고 그 판 표시로 `sale:{회차 ID}` 하나만 지운다(`aws cloudfront-keyvaluestore describe-key-value-store`의 ETag를 `delete-key --if-match`에 넣는다). `arr:` 키는 절대 건드리지 않는다. 서명 키가 없어지면 진입 Degraded의 쿠키가 서명 없이 나간다.
5. **다시 켠다.** 예약 동시성을 원래 값(`infra/modules/edge-flag-writer`의 계획 값)으로 되돌린다. 5초 [가정] 안에 queue-svc가 지금 판으로 다시 쓴다.
6. **확인.** 세 지표가 0으로 돌아오고, 시험 요청이 판매 중 회차에서 엣지 410을 받지 않는지 본다.

- **되돌리기**: 함수는 별칭 `live`를 앞 판으로 옮긴다(이것도 다음 `terraform apply`가 새 판으로 되돌리므로, 함수 묶음 변수도 앞 판으로 고친다). queue-svc 쪽은 `PEAKET_EDGE_WRITER_FUNCTION`을 비우고 굴려 바꾼다. 비우면 엣지 표시 없이 원본 410만으로 돈다. 비우기 전에 켜진 `sale:` 값을 4번으로 지운다. 남겨 두면 매진이 풀려도 판매 종료까지 엣지가 막는다.
- **누가**: 온콜이 1·2번을, 플랫폼 담당이 3~5번을 한다. 명령과 결과를 인시던트 기록에 남긴다.
