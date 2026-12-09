# 기능 계획: F-02-7-local (런북 CLI를 로컬 KMS 흉내로 서명·확인, S3 앵커 출력)

- **무엇**: F-02-7(관제 명령·감사, OPS-310)의 남은 목표 몫 T1이다. 2026-11-28 동결 로컬 마감(`docs/review/plans/F-02-7.md`)은 서명 묶음·받는 쪽 관문·CLI·감사 포트를 가짜 KMS·메모리/파일 sink로만 확인했다. 이 묶음은 (1) CLI가 moto 5.2.5 KMS 키로 서명하고 실제 `start()`로 띄운 받는 쪽이 확인하는 Docker 통합, (2) S3 Object Lock 감사 sink 구현과 흉내 S3 출력, (3) 일부 실패 뒤 같은 명령 ID로 실패한 주소에만 다시 보내기를 더한다.
- **왜**: OPS-310의 '목표 안 남은 것'은 T1(CLI 로컬 KMS 흉내 Docker 통합·S3 앵커 출력)과 T3(비상 Job·Kyverno·Pod Identity·IAM·KMS 키 Terraform)다. 지금 `S3RunbookAuditSink`는 쓰면 던지는 골격이라 운영 경로 감사 기록이 없고, ASVS 16.3.3·16.5.2는 부분 통과다.
- **쉬운 말**: ops-svc가 모두 멈추면 운영자는 비상 Job의 `peaket-runbook`으로 명령을 낸다. 묶음에는 운영자마다 KMS 개인 키 서명이 붙고, 받는 서비스는 공개키로 확인한 뒤에만 따른다. 보내기 전·끝난 뒤 기록은 지울 수 없게 잠근 S3(Object Lock)에 남긴다. 이 묶음은 그 길을 실제 AWS 대신 흉내 서버로 끝까지 돌려 본다. Job 차트·키 Terraform(T3)은 `F-02-7-t3`(§12)가 맡는다.
- **바탕**: 초안은 `D:/ticketpass-laneobs-plan`(2026-12-08)에서 썼고, 이 파일은 `D:/ticketpass/.claude/worktrees/lane-obs-f027-local`(가지 `feature/lane-obs-F-02-7-local`, 기준 `e7a952e9d`)에서 다시 대조했다. 구현은 platform `runbook-*.ts`, admission `modules/runbook/**`·`src/runbook-cli-main.ts`, 네 받는 쪽 `start.ts`의 `runbookGateConfigFromProcess` 조립이다. AWS 흉내는 moto 5.2.5(`deploy/local/aws.yaml`)이고 `kms-seed.int.test.ts`가 KMS 서명을 이미 쓴다. 여러 받는 쪽 선례는 ops-svc `f021-e2e-control.int.test.ts`다. 최근 F-01-11-s5·CI 고침(`ops-svc/src/main.ts`, `0063_ops_alert_record.sql`)은 런북 경로 밖이라 파일·줄은 그대로다.
- **등급과 차례**: A(ADR-0381). 계획 → 시험 → 시험 리뷰 → [지적 반영 → 다시 보기] → 구현 → **구현 리뷰** → 지적 반영 → 다시 보기(ADR-0372). 시험은 구현 전 기준 트리에서 새 동작이 실패하는 것을 먼저 본다. 계획 커밋에 `Batch-Grade: A`를 단다.
- **목표 등급**: `docs/planning/05-portfolio-scope.md:110` F-02-7 = T1+T3, 확인 자리 '로컬 KMS 흉내 서버', 막는 것 '실제 KMS 키'. T1~T4의 뜻은 같은 문서 13~15행. 이 묶음은 **T1만** 닫고 T3는 `F-02-7-t3`가 맡는다(감독 결정 3). 이 행에 T2 몫은 없다.

## 정본 위치

| 자리 | 무엇 |
| --- | --- |
| `docs/BUILD_ORDER.md:66`, `:721` | F-02-7 행(동결 해제 ADR-0443), OPS-310의 남은 T1/T3 |
| `docs/review/plans/F-02-7.md` §6.6·§7·§9·§18·'동결 로컬 마감' | 감사 기록 모양·장부·실패 시나리오·남은 몫·현재 한계 |
| `docs/features/control-tower.md:208`, `:210`, `:204`, `:202` | Degraded Mode, 런북 묶음의 모양, 평소 경로 무서명, Kafka 지연 |
| `docs/features/control-tower.md:501`, `:507`, `:522` | C-T7, C-T13, C-T28 판정 기준 |
| `docs/security/asvs/control-tower.md:257`, `:263`, `:271` | 16.3.3·16.5.2(부분 통과), 4.1.5(통과) |
| `docs/infra.md:561`, `:598`, `docs/runbooks/RB-08.md` §1·§4 | 비상 런북 통제, RB-08 절차 |
| `docs/adr/0053-crypto-hardening-pseudonyms-webhooks-stores-runbook-audit.md:110`–`117`, `docs/adr/0149-command-audit-actor-pseudonym-reference-and-3-year-mapping.md:18`, `docs/adr/0341-audit-chain-mac-worker-five-minute-anchor-verification-job.md:20` | 결정 11(ECC·다중 리전·Job·앵커 7년), 결정 5(가명·역할), 앵커 버킷 |
| `docs/adr/0366-degraded-pg-switch-release-control-grpc-payment-receiver-limit-ratio.md:25` | 결정 8(결제사 시뮬레이터 local·ci) |
| ADR-0102, ADR-0095, ADR-0443, ADR-0418, ADR-0381, ADR-0372, ADR-0331 | 비상 접근·도쿄 키, 정지 1인·재개 2인, 동결 해제, 목표 등급, A 리뷰, 시험 먼저, 30KB |
| `docs/planning/05-portfolio-scope.md:13`–`15`, `:110` | T1~T4의 뜻, F-02-7 목표 등급 |
| `docs/architecture.md:851`, `:1087`, `:1141` | S3 표준 모드 3회, §8.6 절차, 계획 30KB |
| `docs/api/guidelines.md:100` §5, `:241` §8, `docs/devops.md:302` §4.4, `:308` | 재시도·데드라인, 앵커 쓰기 실패, 의존성 규칙, SDK 판 |

## 1. 목표·비목표와 남은 몫

**목표**: ① moto KMS `ECC_NIST_P256` 키 둘로 CLI가 실제 `Sign`하고 실제 `start()` 받는 쪽이 적용한다. ② S3 Object Lock 감사 sink를 구현하고 intent·result를 흉내 S3에 남긴다. ③ KMS/S3 실패를 실제 어댑터로 주입해 fail-closed를 본다. ④ `PARTIAL`·`FAILED` 뒤 같은 ID로 실패 주소에만 다시 보내고 `replayed`를 적용으로 센다. ⑤ prod·staging·demo는 S3만, 흉내 KMS·S3·파일 sink·SIMULATOR는 local·ci만. ⑥ control-tower·ASVS·RB-08·새 ADR을 고친다.

**비목표**: T3 정적 몫, 실제 AWS KMS·S3·Job·CloudTrail, ops-svc 복구 뒤 감사 체인 편입, C-T13 p99, 메시 신원 없는 연결, RB-35 gRPC 이전, 콘솔, `control.proto`·`openapi.yaml`·DB.

### 지금 상태와 원인

| # | 몫 | 지금 | 이 묶음 |
| --- | --- | --- | --- |
| 1 | CLI 실제 KMS 서명 | `kmsRunbookSigner`는 있고 RB-35는 moto 서명을 시험한다. 제어 CLI 시험은 `kmsSign`을 가짜로 끼운다. | moto KMS로 draft→sign→run을 실제 받는 쪽까지(T1) |
| 2 | 받는 쪽 서명 확인 | 받는 쪽 시험은 Node 키·주입 재생 기억. `start()`에 실제 묶음을 보내는 통합 없음 | 실제 `start()`가 moto 공개키로 확인(T1) |
| 3 | S3 앵커 | `S3RunbookAuditSink`는 쓰면 던지고 `readResult`는 늘 `null` | Object Lock 쓰기·읽기 구현, 흉내 S3 출력(T1) |
| 4 | 장애 주입 | 단위 시험의 가짜 실패뿐 | KMS 끊김·무응답·키 꺼짐, S3 쓰기·읽기 실패를 실제로(T1) |
| 5 | 다시 보내기 | 이전 결과가 있으면 `PARTIAL`도 보내지 않는다(`application/cli.ts:208`–`219`). `replayed`도 실패로 센다(`:266`–`277`) | 감독 결정 2(§3.3) |
| 6 | 비상 Job·키·Kyverno | Job은 네임스페이스·메시 허용만. 키·Job 역할 Terraform 없음. `ops-breakglass`는 이미 Kyverno 정책 대상(`policy-values.yaml:17`)·메시 주체(`port-allow.yaml:56`) | `F-02-7-t3`(§12), `apply`는 T4 |
| 7 | 복구 편입·p99·메시 무신원 | 없음 | 넣지 않는다(§2) |

## 2. 이번 범위

**넣는다**

1. S3 sink 구현(§3.1): Object Lock 컴플라이언스, 달력 7년, SHA-256, 표준 모드 3회, 연결·요청 한도, `readResult`는 없음만 `null`.
2. 감독 결정 1: admission-ctrl에 `@aws-sdk/client-s3` 3.1159.0. 같은 판이 이미 있어 잠금 파일은 Importer 줄만 바뀐다.
3. 환경 목록 분리(§3.2): 흉내 KMS·S3·파일 sink와 SIMULATOR는 local·ci만(ADR-0366 결정 8). 지금 `LOCAL_ENVS = ['local','ci','demo']` 하나를 쓰지 않는다. demo는 셋 다 거부. `runRunbookCliMain`은 `kmsSign` 주입과 무관하게 진입점에서 먼저 검사한다.
4. 다시 보내기(감독 결정 2, §3.3).
5. Docker 통합 둘: admission-ctrl 하나로 서명·확인·장애 주입 전부(§5.1), ops-svc 자리에서 받는 쪽 셋을 실제로 띄운 명령 끝까지(§5.2, 감독 결정 5).
6. 문서: control-tower `:210` 마지막 문장, ASVS 세 행 근거, RB-08 §1·§4(키 ID 이름 규칙), 새 ADR(§10 값, 번호는 구현 커밋 직전).

**넣지 않는 것**: T3 정적 몫(Job 차트·키 Terraform·Kyverno 확인, `F-02-7-t3`), ops-svc 복구 뒤 앵커→`audit_chain` 편입(방향 결정), C-T13 p99(kind 필요, `미측정`), 메시 신원 없는 연결(mTLS kind 필요), C-T7(기존 시험 회귀만), RB-35 gRPC 이전·콘솔·명령 1·7, 실제 AWS·Job·CloudTrail(T4), moto가 흉내 내지 않는 Object Lock 삭제 거절·`GetObjectRetention`, `control.proto`·`openapi.yaml`·DB.

## 3. 공개 인터페이스

### 3.1 S3 감사 sink(`services/admission-ctrl/src/modules/runbook/adapters/s3-audit-sink.ts`)

```ts
export const RUNBOOK_AUDIT_PREFIX = 'runbook/v1/';
export const runbookAuditObjectKey = (commandId: string, type: 'intent' | 'result'): string;
export interface S3RunbookAuditSinkOptions {
  bucket: string;
  region?: string;
  endpoint?: string;                 // 흉내 서버(local·ci만, §3.2가 거른다)
  client?: Pick<S3Client, 'send'>;   // 시험이 바꿔 끼운다
  clock?: Clock;                     // 보존 기한
}
export class S3RunbookAuditSink implements RunbookAuditSink { constructor(o: S3RunbookAuditSinkOptions) }
```

- 기존 `new S3RunbookAuditSink(bucket)`는 옵션 객체로 바뀐다(부르는 곳은 `src/runbook-cli-main.ts` 하나). `endpoint`가 있으면 `forcePathStyle: true`, 없으면 `ignoreConfiguredEndpointUrls: true`(ops-svc `mac-anchor.ts:56`–`63`). `retryMode: 'standard'`, `maxAttempts: 3`, `connectionTimeout: 1_000`, `requestTimeout: 2_000`, `throwOnRequestTimeout: true`.
- `commandId`가 UUID 꼴이 아니면(빗금·`..` 포함) 쓰기·읽기를 던진다 [가정]. 본문은 두 인터페이스 칸만. `ContentType: application/json`, `ChecksumAlgorithm: SHA256`, `ObjectLockMode: COMPLIANCE`, `ObjectLockRetainUntilDate: new Date(쓴 시각의 UTC 해 + 7)`.
- 같은 이름을 다시 쓰면 새 판이 생기고 옛 판은 보존 기한까지 남는다. `GetObject`는 최신 판. `readResult`는 `NoSuchKey`·404만 `null`, `AccessDenied`·500·시간 초과·JSON 깨짐은 던진다.

### 3.2 환경 조립(`src/runbook-cli-main.ts`)

```ts
export function runbookAuditSinkFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  o?: { clock?: Clock; s3Client?: Pick<S3Client, 'send'> },
): RunbookAuditSink | undefined;
```

| `PEAKET_ENV` | `..._AUDIT_DIR` | `..._AUDIT_BUCKET` | `..._AUDIT_S3_ENDPOINT` | 결과 |
| --- | --- | --- | --- | --- |
| local·ci | 있음 | 상관없음 | 상관없음 | 파일 sink |
| local·ci | 없음 | 있음 | 있음·없음 | S3 sink(주소 있으면 그 주소, 경로 꼴) |
| prod·staging·demo·값 없음(→prod) | 있음 | - | - | **던진다** |
| prod·staging·demo·값 없음 | 없음 | 있음 | 있음 | **던진다** |
| prod·staging·demo·값 없음 | 없음 | 있음 | 없음 | S3 sink(`ignoreConfiguredEndpointUrls`) |
| 어느 것이든 | 없음 | 없음 | - | `undefined`(`run` 6) |

- `PEAKET_KMS_ENDPOINT`도 local·ci만. prod·staging·demo·값 없음에서 주소가 있으면 던진다.
- `allowSimulator`는 `SIMULATOR_ENVS = ['local','ci']`. demo의 `entry-pause-release --param pg=SIMULATOR`는 2로 끝나고 보내지 않는다. 흉내 주소 목록과 하나의 `LOCAL_ENVS`로 묶지 않는다.
- `PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT` 이름은 [가정](§10 8).

### 3.3 다시 보내기(감독 결정 2)

- 이전 결과 `APPLIED` → 0, `REJECTED` → 5, 보내지 않는다.
- `PARTIAL`·`FAILED`이고 묶음이 유효하면(5분) **이전 `failed` 주소에만** 같은 ID·판·서명으로 다시 보낸다. 새 결과는 앞 `applied`와 합쳐 쓴다(새 판).
- **`replayed`는 '이미 적용됨'** [가정]: `applied`에 `{ service, address, podName: '', appliedVersion: <묶음 version>, appliedAtMs: 0, replayed: true }`로 싣는다(`RunbookAuditResult.applied`에 `replayed?: true`). 이전 결과가 없는 재실행도 같은 규칙이라 모두 `replayed`면 `APPLIED`·0. `conflict`는 거부(5).
- `failed`가 빈 `PARTIAL`·`FAILED`이거나 다시 보낼 주소가 없으면 6, 보내지 않는다.
- 만료 묶음은 3으로 끝나고 "새 명령 ID로 다시 만든다"를 알린다.
- 그 밖(종료 코드·intent 선행·결과 쓰기 실패 6)은 그대로.

## 4. 바른 동작(시험 판정 기준)

| # | 상황 | 바른 동작 | 정본 |
| --- | --- | --- | --- |
| L1 | moto 키 둘로 2인 묶음 | 받는 쪽 적용, 판 = `issuedAt`, intent·result가 S3에 | control-tower:206·208, C-T13 |
| L2 | commander 1명 판매 정지 | 네 주소 적용, `postReviewRequired: true`, 사후 검토 줄 | C-T28, ADR-0095 |
| L3 | 거부 묶음 | CLI 3, intent 없음, 전송 0. 직접 보내면 16(재생 6), 상태 그대로, 보안 사건 | C-T28, 16.3.3 |
| L4 | 보안 사건 | `reason`·`service`·`commandId`·`keyIds`(과 `podName`·`kindName`·`scope`·`atMs`)만. 서명 바이트·사유 글 없음 | 16.3.3, ADR-0149 결정 5 |
| L5 | KMS 끊김·무응답·키 꺼짐 | `sign` 6, 묶음 파일 바이트 그대로, 무응답은 시간 한도 안 | 16.5.2 |
| L6 | intent 쓰기 실패 | 6, 보내지 않음 | 16.5.2, control-tower:208 |
| L7 | result 쓰기 실패 | 6, "적용됐을 수 있다"·명령 ID. 고친 뒤 같은 파일 재실행은 `replayed`를 적용으로 세어 `APPLIED` | 16.5.2 |
| L8 | 앵커 읽기 실패(없음 아님) | 6, 보내지 않음 | 16.5.2 |
| L9 | 앵커 객체 | 컴플라이언스·달력 7년·SHA-256 | ADR-0053 결정 11, ADR-0341 결정 5 |
| L10 | 받는 쪽 하나 멈춤 | `PARTIAL`·4, 살린 뒤 같은 파일로 실패 주소만 재전송 → `APPLIED` | control-tower:206 |
| L11 | 재시작 뒤 낡은 묶음 | 재생 기억이 사라져도 큰 판이 있으면 안 되돌아간다 | control-tower:206 |
| L12 | prod·staging·demo의 흉내 주소·파일 sink·SIMULATOR | 시작하지 않거나(2·6) 프리셋 오류 2, 보내지 않음 | 16.5.2, POL-029, ADR-0366 결정 8 |
| L13 | 평소 경로 | 키 목록이 있어도 서명 없는 평소 명령은 적용 | 4.1.5, control-tower:204 |

## 5. 시험 계획

시험 이름 앞머리에 ID와 세부 번호를 단다. 장부 밖은 `F027L-`. 단언 값은 정본에서(5분, 30초, 7년, 서명 수), 코드 상수에서 가져오지 않는다. CLI 사전 확인과 받는 쪽 관문을 **두 길로** 본다(CLI와 `GrpcRunbookControlTransport` 직접 전송). 시험 파일 머리에 단언 값 근거를 적는다.

### 5.1 `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts`(Docker: moto·Valkey)

준비: moto에 `ECC_NIST_P256`/`SIGN_VERIFY` 키 넷(`op-key-ca`, `op-key-cb`, `op-key-op`, `op-key-stray`)을 만들고 공개키(SPKI DER base64)로 목록 셋(`operatorId` = 키 ID, `kmsKeyArn` 포함)을 짠다. 버킷 둘(`ObjectLockEnabledForBucket: true`)과 S3 앞 HTTP 중계(머리 기록, 경로별 503·500·무응답)를 둔다. admission-ctrl은 `start()`로(`PEAKET_ENV=ci`, queue Redis, batch result dir, control port, keys, pod, 로그 수집), CLI는 `runRunbookCliMain`을 같은 env·moto KMS·S3 중계·`PEAKET_ADMISSION_CONTROL_GRPC_ADDRS`로 부르고 `kmsSign`을 주입하지 않는다. 시간 경계는 주입한 `clock`으로 만든다.

| 시험(이름) | 사례 | 기대 |
| --- | --- | --- |
| `C-T13 ①` 2인 admission-pause와 S3 intent·result | `admission-pause` → `op-key-ca`·`op-key-op` 서명 → run | 0. `q:{event:E}:ctl`의 `admitPaused` 1·`admitRev` = `issuedAt`. intent canonical = draft 정규화 바이트, 서명 둘. result `APPLIED`·applied 한 줄·`postReviewRequired: false` |
| `C-T13 ②` S3 PUT 보존·체크섬 머리 | 두 PUT의 기록 머리 | `x-amz-object-lock-mode: COMPLIANCE`, retain-until이 시험이 잰 앞뒤 시각의 달력 7년 뒤, `x-amz-checksum-sha256` 있음. 키 `runbook/v1/<id>/{intent,result}.json` |
| `C-T13 ③` admission-resume 판 증가 | `admission-resume` 2인 | `admitPaused` 0, `admitRev` 증가, 결과 객체가 명령별로 따로 |
| `C-T28 ⑯` 서명 하나 | 2인 묶음에 서명 하나 | CLI 3·`signature-count`, intent 없음, 상태 그대로. 직접은 16·로그 `signature-count` |
| `C-T28 ⑰` 같은 사람 두 서명 | 같은 서명자 두 번 / 파일에 같은 키 ID 두 줄 | `signature-count` / `same-operator`. 두 길 모두 |
| `C-T28 ⑱` 5분·미래 경계 | 지금−5분−5초 / 지금−5분+30초, 지금+35초 / 지금+20초 | `expired`·적용, `not-yet-valid`·적용. 거부는 intent·상태 0, 직접도 16 |
| `C-T28 ⑲` 재생 네 갈래 | (a) 같은 파일 (b) 빈 버킷 (c) 직접 (d) 같은 ID·다른 묶음 | (a) 0·"이미 적용됐다"·로그 0 (b) `replayed`·`APPLIED`·`applied[0].replayed`·0 (c) 6 (d) 6·`conflict`·상태 그대로 |
| `C-T28 ⑳` 변조·요청 불일치 | 서명 뒤 사유·`expiresAtMs` 수정 / `desired_state_json`만 다르게 | CLI 3·`bad-signature`, 직접 16·`bad-signature` / 16·`mismatch` |
| `C-T28 ㉑` 다른 키·모르는 키 | `--signer op-key-op --key <stray ARN>` / 키 ID를 목록 밖으로 | `bad-signature` / `unknown-key`(CLI 3·직접 16) |
| `[ASVS v5.0.0-16.3.3] ①` 보안 이벤트 내용 | 위 거부의 서비스 로그 | `runbookSecurity` 줄마다 `reason`·`service`·`commandId`·`keyIds`(`op-key-` 꼴)가 맞고 서명 base64·사유 글 없음 |
| `[ASVS v5.0.0-16.5.2] ①` KMS 세 실패 | (a) 답 없는 주소 (b) 따로 띄웠다 멈춘 moto (c) `DisableKey` | 셋 다 6, 파일 바이트 그대로, (a)는 8초 안 [가정: 2초 × 2] |
| `[ASVS v5.0.0-16.5.2] ②` intent 쓰기 실패 | (a) 없는 버킷 (b) PUT 503 (c) 무응답 | 6·"감사 기록을 남기지 못해 보내지 않았다", 상태 그대로, 받는 쪽 로그 0, result 없음, (c) 시간 한도 안 |
| `[ASVS v5.0.0-16.5.2] ③` result 쓰기 실패 뒤 재실행 | result PUT만 503 → 고친 뒤 같은 파일 run | 첫째 6·명령 ID·"적용됐을 수 있다", 상태 적용, intent 있고 result 없음. 둘째 0·`APPLIED`·`replayed`, 판 그대로 |
| `[ASVS v5.0.0-16.5.2] ④` 앵커 읽기 오류 | result GET 500 | 6·"감사 sink를 읽지 못했다", 보내지 않음 |
| `[ASVS v5.0.0-4.1.5] ①` 평소 명령 | `controlClient.apply`(묶음 없음) | 적용(회귀 없음) |
| `F027L-01` 재시작 뒤 낮은 판 | 일시정지 v1 → 재개 v2 → 재시작 → 일시정지 직접 재전송 | `admitPaused` 0·`admitRev` v2 그대로 |

### 5.2 `services/ops-svc/test-int/f027-runbook-e2e.int.test.ts`(Docker: moto·Valkey·PostgreSQL, 감독 결정 5)

ops-svc는 띄우지 않는다(멈춘 상태). F021-E2E처럼 purchase-svc 파드 둘·queue-svc·admission-ctrl을 각자의 `start()`로 띄우고(같은 키 목록), CLI는 admission-ctrl `src/runbook-cli-main.ts`를 계산 경로의 동적 가져오기로 읽는다. 감사는 moto S3. queue-svc 재시작은 같은 포트.

| 시험(이름) | 사례 | 기대 |
| --- | --- | --- |
| `C-T13 ④` sale-pause 1인·네 주소 | `sale-pause`에 `op-key-ca` | 0, 네 주소 적용(`paused`/`allPaused`·판 = `issuedAt`), result `APPLIED`·applied 넷·`postReviewRequired: true`, 사후 검토 줄 |
| `C-T28 ㉒` 역할 틀림 | `sale-pause`에 `op-key-op` / `sale-resume`에 `op-key-ca`+`op-key-op` | 둘 다 3·`not-authorized-role`. 직접은 세 서비스 16, 로그 보안 사건, 상태 그대로 |
| `C-T28 ㉓` sale-resume 2인 | `sale-resume`에 `op-key-ca`·`op-key-cb` | 넷 재개, 판 증가 |
| `C-T13 ⑤` queue 정지 뒤 재전송 | queue 정지 → `sale-pause` 4·`PARTIAL` → 같은 포트 재시작 → 같은 파일 run | 둘째는 queue에만 전송(purchase·admission 로그 `replayed` 0), `APPLIED`·applied 넷·0, queue 판 = `issuedAt` |
| `F027L-02` 만료 뒤 재전송 | 둘째 run을 CLI 시계만 만료 뒤로(실제 대기 없음) | 3·`expired`·"새 명령 ID", 보내지 않음, 상태 그대로 |

### 5.3 `services/admission-ctrl/test/f027-s3-audit-sink.test.ts`(단위, 기록하는 가짜 `send`, 짝은 §5.1 moto)

| 시험(이름) | 기대 |
| --- | --- |
| `F027L-03 ①` PutObject 값 | 입력: 버킷·키 이름·`application/json`·`COMPLIANCE`·보존 = 가짜 시계의 달력 7년 뒤(UTC 해 + 7)·`SHA256`, 본문이 입력과 같고 칸이 더 없음. 2024-02-29T12:00:00Z → 2031-03-01T12:00:00Z로 `7×365일`·`7×366일`·1년·90일과 갈리게 |
| `F027L-03 ②` readResult 오류 | `NoSuchKey`·404 → `null`; `AccessDenied`·500·시간 초과·JSON 깨짐 → 던짐 |
| `F027L-03 ③` 경로 꼴 commandId | `../x`·`a/b`·빈 글 → 던지고 `send` 0 |
| `F027L-04` 환경별 sink·허용 목록 | §3.2 표의 모든 줄: sink 종류 또는 던짐. 흉내 S3·KMS 주소는 prod·staging·demo·값 없음에서 거부. demo `SIMULATOR`는 2, 파일 없음 |
| `F027L-05` 재전송·replayed | §3.3: `PARTIAL`이면 `failed`에만 전송, `replayed` → `applied(replayed: true)`, `conflict`는 거부, `APPLIED`·`REJECTED`는 전송 0(회귀), 만료는 전송 0 |

### 5.4 틀린 구현 표본

1. `readResult`가 모든 오류를 `null`로 삼킨다(`16.5.2 ④`, `F027L-03 ②`). 2. intent 실패를 경고만 하고 보낸다(`16.5.2 ②`). 3. 보존을 `7×365일`·1년·90일로, 모드를 `GOVERNANCE`로(`C-T13 ②`, `F027L-03 ①`). 4. prod에서 파일 sink를 먼저 고른다(`F027L-04`). 5. 흉내 주소·SIMULATOR 목록에 demo·staging을 넣거나 값 없음을 local로 본다(`F027L-04`). 6. CLI 사전 확인만 남기고 받는 쪽 관문을 뺀다(`C-T28 ⑯`~`㉑` 직접). 7. 받는 쪽이 재생 기억만 믿고 판 비교를 뺀다(`F027L-01`). 8. `applied` 주소까지 다시 보내거나 만료 묶음을 보낸다(`C-T13 ⑤`, `F027L-02`). 9. `conflict`까지 적용으로 센다(`C-T28 ⑲`(d), `F027L-05`). 10. 보안 사건에 서명·사유 글을 싣는다(`16.3.3 ①`). 11. `sign` 실패 때 빈 서명을 파일에 쓴다(`16.5.2 ①`).

### 5.5 가짜의 경계와 기준 트리 실패 예상

진짜: moto KMS·S3, Valkey, PostgreSQL, 받는 쪽 `start()`, `GrpcRunbookControlTransport`, `runRunbookCliMain`, platform 검증기. 가짜: S3 앞 중계(바이트 그대로), 답 없는 TCP 서버, 기록하는 `send`(단위), 주입한 `clock`. Docker 시험은 `D:/ticketpass-locks/lock.sh take docker lane-obs-F-02-7-local`로 잠그고 끝나면 `docker rm -f -v`로 지운다. moto가 Object Lock 삭제 거절·`GetObjectRetention`을 흉내 내지 않는 것은 알려진 경계다(`access-log-retention.int.test.ts:248`).

| 시험 | 기준 트리 예상 | 까닭 |
| --- | --- | --- |
| `C-T13 ①`~`⑤`, `16.5.2 ②`~`④`, `F027L-03`~`05` | 실패 | sink가 모든 쓰기를 던지고 `readResult`가 `null`, `runbookAuditSinkFromEnv`·재전송·`replayed` 적용이 없음 |
| `C-T28 ⑲`(b), `F027L-02` | 실패 | 빈 버킷 `replayed`를 적용으로 세지 않고, 만료 재전송 안내가 없음 |
| `C-T28 ⑯`~`㉑`, `16.3.3 ①`, `16.5.2 ①`, `4.1.5 ①`, `F027L-01` | 통과(회귀) | 기존 CLI·받는 쪽 관문·KMS 실패·판 비교가 이미 지킨다 |

## 6. 손댈 파일

| 역할 | 파일 |
| --- | --- |
| plan | 이 파일 |
| test | `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts`, `services/ops-svc/test-int/f027-runbook-e2e.int.test.ts`, `services/admission-ctrl/test/f027-s3-audit-sink.test.ts`, 기존 `f027-runbook-cli-control.test.ts`의 §3.3 기대 갱신, 필요하면 admission `test-int/` 보조(중계·moto) |
| impl | `services/admission-ctrl/src/modules/runbook/adapters/s3-audit-sink.ts`, `domain/ports.ts`(`replayed?`), `application/cli.ts`(§3.3), `src/runbook-cli-main.ts`(§3.2), `services/admission-ctrl/package.json`(감독 결정 1)·`pnpm-lock.yaml`, `docs/features/control-tower.md:210`, `docs/security/asvs/control-tower.md:257·263·271`, `docs/runbooks/RB-08.md` §1·§4, 새 ADR |
| 건드리지 않음 | `control.proto`·생성물·`openapi.yaml`, 받는 쪽 `src/control/**`, platform `runbook-*.ts`, 마이그레이션, `deploy/**`·`infra/**`·`.github/**`(t3), `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부 |

## 7. 차례

1. plan → 2. test: §5.1~§5.3, 기준 트리 실패 확인(`## 실패 확인`) → 3. 시험 리뷰 → 4. impl: §6 → 5. 구현 리뷰(A) → 6. 지적 반영(시험이 필요하면 test 먼저) → 7. 다시 보기 → 8. 게이트와 감독 기록.

## 8. 게이트

```bash
# Docker 잠금(로컬): D:/ticketpass-locks/lock.sh take docker lane-obs-F-02-7-local
pnpm exec turbo run build --filter=@peaket/admission-ctrl^... --filter=@peaket/purchase-svc^... --filter=@peaket/queue-svc^... --filter=@peaket/ops-svc^...
pnpm --filter @peaket/admission-ctrl test test/f027-s3-audit-sink.test.ts test/f027-runbook-cli-control.test.ts test/rb35-cli.test.ts
pnpm --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts test-int/kms-seed.int.test.ts   # moto KMS·S3
pnpm --filter @peaket/ops-svc test:integration test-int/f027-runbook-e2e.int.test.ts                                              # moto KMS·S3, Valkey, PostgreSQL
node --test "deploy/platform/mesh/test/*.test.mjs"
pnpm exec turbo run typecheck --filter=@peaket/admission-ctrl --filter=@peaket/ops-svc --filter=@peaket/purchase-svc --filter=@peaket/queue-svc
pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/ledger.mjs --batch F-02-7 --require
node tools/ci/release-scope.mjs --check
node tools/ci/roles-check.mjs   # 기록·합치기 직전
```

- 기존 f027 시험 다섯(`admission`·`purchase`·`queue`·`payment`·platform)도 같은 게이트에서 통과해야 한다.
- `f027-runbook-cli-control.test.ts`가 지금 동작(`PARTIAL` 뒤 전송 0, `replayed`를 실패로 셈)을 단언하면 시험 담당이 §3.3에 맞춰 고치고 `## 실패 확인`에 적는다.
- `release-scope --check`는 현재 분류의 정합성만 본다. `--release`는 릴리스 가지에서만. 시험 보고서가 있으면 `trace-check --ids ... --report`로 ID를 대조한다.

## 9. 감독 결정(2026-12-08, lane-obs 감독)

1. **채택**: admission-ctrl에 `@aws-sdk/client-s3` 3.1159.0(같은 판이 이미 있어 새 패키지 없음, §4.4). 버린 안: platform 공용 작성기.
2. **채택**: 일부 실패 뒤 같은 ID로 실패 주소에만 다시 보낸다(control-tower:206). 버린 안: 지금처럼 보내지 않고 4.
3. **T3 정적 몫을 뺀다**: 이 갈래는 T1만. Job 차트·Terraform·Kyverno 확인은 `F-02-7-t3`(§12).
4. **`F-02-7-t3` 추천**: 비상 Job은 Argo 동기화 밖 Helm 차트. `deploy/jobs`는 `peaket-jobs`가 적용해 Job이 저절로 실행된다.
5. **채택**: 받는 쪽 셋 끝까지 시험은 ops-svc `test-int`(F021-E2E 선례).
6. **확인**: C-T7은 F-02-1·F-03-4가 이미 채웠다. 이 묶음은 회귀만 본다.

## 10. 열린 질문을 정한 값([가정], 감독 지시 2026-12-08 추천안)

1. **객체 이름**: `runbook/v1/<commandId>/intent.json`·`result.json`. 날짜 경로는 `readResult(commandId)`가 날짜를 몰라 버린다.
2. **7년의 셈**: `Years: 7` 꼴에 맞춰 **달력 7년**(UTC 해 + 7). mac 앵커(`7×365일`)와 다르다는 것을 새 ADR에 적는다.
3. **`replayed`**: '이미 적용됨'(§3.3). `conflict`는 거부.
4. **demo**: 흉내 주소·파일 sink·SIMULATOR를 허용하지 않는다(local·ci만). 지금 코드의 demo 허용은 ADR-0366 결정 8과 어긋나 함께 좁힌다.
5. **키 ID 이름**: `op-key-<임의 값>` 꼴, 관리 계정 ID·이름·이메일 금지(ADR-0149 결정 5). RB-08 §1에 적고 코드 검사는 더하지 않는다.
6. **조건부 쓰기**: `If-None-Match` 없이 버킷 판 관리에 기댄다.
7. **Pod Identity·토큰 마운트**: `F-02-7-t3` 몫. 추천은 `automountServiceAccountToken: false`, 실제 EKS 확인은 T4.
8. **흉내 S3 주소 이름**: `PEAKET_RUNBOOK_AUDIT_S3_ENDPOINT`. 주소가 있으면 `forcePathStyle: true`.

## 11. 소유자에게

1. 실제 KMS 운영자 키·도쿄 복제, IAM Identity Center 역할(MFA)의 `kms:Sign`, 앵커 버킷 삭제 거절 확인, Job 실행, CloudTrail 대조(T4).
2. ops-svc 복구 뒤 앵커를 감사 체인에 넣는 모양(새 기록 종류·`audit_chain` 칸·data.md)과 기능 번호.
3. C-T13 p99 ≤ 10초를 kind에서 잴지(T2)와 단계.

## 12. `F-02-7-t3`에 넘기는 것

설계 초안이다. 그 묶음의 계획 담당이 정본과 다시 대조한다.

- **Job 차트 `deploy/charts/runbook-job/`**(감독 결정 4 추천): 값 `env`(staging·prod·demo), `image.digest`(필수), `bundleConfigMap`, `controlAddresses`(기본 `<서비스>-control.<네임스페이스>.svc.cluster.local:50061`), `auditBucket`, `commanderKeysConfigMap`. 렌더는 `ServiceAccount ops-breakglass`(메시 주체 `cluster.local/ns/ops-breakglass/sa/ops-breakglass`, `port-allow.yaml:56`)와 `Job`(`backoffLimit: 0`, `restartPolicy: Never`, `activeDeadlineSeconds: 300` [가정], `ttlSecondsAfterFinished`, `run --in /bundle/bundle.json`, 읽기 전용 볼륨, 비루트·읽기 전용 루트·권한 버림·seccomp). 흉내 주소·파일 sink·`secretKeyRef` 없음, Argo `path` 밖.
- **Terraform `infra/modules/runbook-breakglass/`**: 운영자마다 `ECC_NIST_P256`·`SIGN_VERIFY`·`multi_region` 키·별칭·도쿄 복제(`aws.tokyo`), 키 정책 `kms:Sign`은 그 역할 하나. Job 역할은 `pods.eks.amazonaws.com` 신뢰, `s3:PutObject`·`s3:PutObjectRetention`·`s3:GetObject`만 `<버킷>/runbook/v1/*`(SSE-KMS면 `GenerateDataKey`·`Decrypt`), `kms:Sign`·`s3:Delete*`·`s3:BypassGovernanceRetention` 없음. Pod Identity `ops-breakglass/ops-breakglass`, `iac-check.yml` 목록에 더한다.
- **Kyverno**: staging·prod 정책이 `ops-breakglass`를 대상으로 하는지 확인한다(이미 `policy-values.yaml:17`).
- **시험 초안**: `deploy/workloads/test/runbook-job-chart.test.mjs`(`C-T28 ㉔` 주체·포트, Job 안전 값, 흉내 주소 없음, Argo 밖)와 `tools/ci/runbook-breakglass.test.mjs`(키 종류·정책, Job 권한, Pod Identity, iac-check 목록). 틀린 표본: `backoffLimit` 기본 6, Job 역할에 `s3:DeleteObject`·`kms:Sign`.
- **소유자 몫**: 비상 역할의 Job·ConfigMap 생성 EKS 접근·RBAC, `terraform plan`·`apply`(T4).

## 실패 확인

기준 트리: `e7a952e9d`(계획 `7ef1a13e4`)에 시험 파일만 더한 상태, 2026-12-09. Docker 잠금 `lane-obs-F-02-7-local`을 잡고 돌렸고, 끝난 컨테이너는 `docker rm -f -v`로 지웠다. 구현은 넣지 않았다.

| 명령 | 시험 수 | 실패 | 까닭 한 줄 |
| --- | --- | --- | --- |
| `pnpm --filter @peaket/admission-ctrl test test/f027-s3-audit-sink.test.ts test/f027-runbook-cli-control.test.ts test/rb35-cli.test.ts` | 33 | 6 | `S3RunbookAuditSink`가 아직 버킷 문자열만 받고 쓰면 던진다(5). `runbookAuditSinkFromEnv`가 없고 `readResult`는 늘 null이며, `PARTIAL` 재전송이 없어 4로 끝난다(새 기대 0). `rb35-cli` 8개는 통과 |
| `pnpm --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts` | 16 | 7 | C-T13 ①②③(감사 sink가 모든 PUT을 던져 CLI 6), C-T28 ⑲(첫 run이 감사 sink 6이라 `expected 6 to be 0`에서 멈춤), 16.5.2 ②③④(쓰기·읽기 실패 주입이 실제 어댑터에 닿지 않음)만 실패. ⑯⑰⑱⑳㉑·16.3.3·16.5.2 ①·4.1.5·F027L-01은 통과 |
| `pnpm --filter @peaket/ops-svc test:integration test-int/f027-runbook-e2e.int.test.ts` | 5 | 4 | C-T13 ④⑤(감사 sink 6), C-T28 ㉓(같은 까닭), F027L-02(첫 run이 감사 sink 6이라 `expected 6 to be 0`에서 멈춰 만료 갈래에 닿지 않음)만 실패. C-T28 ㉒ 역할 거부는 통과 |

- `pnpm --filter @peaket/ops-svc typecheck`는 통과했다. `pnpm --filter @peaket/admission-ctrl typecheck`는 `@aws-sdk/client-s3`(감독 결정 1)·`RUNBOOK_AUDIT_PREFIX`·`runbookAuditObjectKey`·`runbookAuditSinkFromEnv`·`S3RunbookAuditSinkOptions`가 없어서 실패하며, 이는 §6 구현 목록과 같다.
- §5.5와 다른 줄: 16.5.2 ①(c)는 moto 5.2.5가 `DisableKey`를 ARN으로 받으면 500 HTML을, 키 ID로 받으면 200을 주지만 그 뒤에도 `Sign`을 허용한다(알려진 moto 경계). 그래서 '키를 쓸 수 없음'은 없는 키 ARN의 `NotFoundException`으로 만들었고, sign 6·파일 바이트 그대로라는 판정은 같다.
- 16.3.3 ①은 이 시험 안에서 직접 전송으로 `replayed`·`conflict` 사건을 만들어 감사 sink 성공에 기대지 않게 했다(그래서 기준 트리에서도 통과). F027L-01도 직접 전송으로 판 비교만 보아 감사 sink와 분리했다.

## 리뷰

### 시험 리뷰

- **세션**: `ses_da6f337c1ffeA5XxJmrub6dkFY`(모델 `deepseek-v4.1-flash`), 2026-12-09 13:31~13:44 KST. 계획·시험·구현을 맡지 않은 시험 리뷰다.
- **본 것**: 시험 커밋 `96acb7d07`의 여섯 파일(새 admission 통합 16, ops 통합 5, 단위 5, `f027-support.ts`, 기존 `C-T28 ⑮` 갱신, 계획), 계획 §3~§7·§5.5·`## 실패 확인`, 정본(`docs/features/control-tower.md:206`·`:208`·`:210`·C-T13·C-T28, `docs/api/guidelines.md` §5·§8, ADR-0366 결정 8·ADR-0443, ASVS 16.3.3·16.5.2·4.1.5), 기존 f027 시험·`f021-e2e`·`kms-seed.int.test.ts`, ops/admission 런북 코드. `peaket-test-antipatterns`의 금지 기능과 가짜 경계를 훑었다.
- **명령과 결과**: Docker 잠금 `lane-obs-F-02-7-local`만 잡았고(`docker-all` 아님), 끝난 컨테이너는 시험의 `stop`·`docker rm -f -v`로 지웠다.

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/admission-ctrl test test/f027-s3-audit-sink.test.ts test/f027-runbook-cli-control.test.ts test/rb35-cli.test.ts` | **33개 중 6 실패**(기록과 같은 수·이름). `F027L-03 ①②③`·`F027L-04`·`F027L-05`·`C-T28 ⑮`가 sink·환경 조립·재전송 미구현으로 실패, `rb35-cli` 8개 통과 |
| `corepack pnpm --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts` | **16개 중 7 실패**. C-T13 ①②③·C-T28 ⑲·16.5.2 ②③④. ⑯⑰⑱⑳㉑·16.3.3 ①·16.5.2 ①·4.1.5 ①·F027L-01은 통과 |
| `corepack pnpm --filter @peaket/ops-svc test:integration test-int/f027-runbook-e2e.int.test.ts` | **5개 중 4 실패**. C-T13 ④⑤·C-T28 ㉓·F027L-02. C-T28 ㉒은 통과 |
| `corepack pnpm --filter @peaket/ops-svc typecheck` | 통과(exit 0) |
| `corepack pnpm --filter @peaket/admission-ctrl typecheck` | 예상대로 실패: `@aws-sdk/client-s3`·`RUNBOOK_AUDIT_PREFIX`·`runbookAuditObjectKey`·`runbookAuditSinkFromEnv`·`S3RunbookAuditSink` 생성자 옵션이 없다. 계획 §6 구현 목록과 같다 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 19(기존 경고) |

- **시험 목록**: 계획 §5의 26개가 모두 있고 ID·세부 번호·층도 맞는다 — §5.1 16(`C-T13 ①~③`, `C-T28 ⑯~㉑`, ASVS 16.3.3 ①·16.5.2 ①~④·4.1.5 ①, `F027L-01`), §5.2 5(`C-T13 ④⑤`, `C-T28 ㉒㉓`, `F027L-02`), §5.3 5(`F027L-03 ①~③`, `F027L-04`, `F027L-05`). 빠지거나 이름이 바뀐 시험은 없다.

**지적**

| # | 지적 | 근거 | 고칠 곳 | Fix-By |
| --- | --- | --- | --- | --- |
| RV-01 | `F027L-04`가 §3.2 표의 두 칸을 비운다. (a) prod·staging·demo·값 없음에서 `AUDIT_DIR`와 `AUDIT_BUCKET`를 함께 줬을 때 던지는지 보지 않는다. 지금은 `DIR`만, `BUCKET`+`S3_ENDPOINT`만 본다. 버킷을 먼저 고르는 구현이 `DIR`+`BUCKET`에서 S3 sink를 돌려줘도 통과한다. (b) local·ci에서 `BUCKET`만 주고 `S3_ENDPOINT`가 없을 때 S3 sink인지 보지 않는다(지금은 엔드포인트를 항상 준다). | 계획 §3.2 표(`88`~`99`행), §5.3 `F027L-04`, §5.4 틀린 구현 4(prod 파일 sink) | `services/admission-ctrl/test/f027-s3-audit-sink.test.ts:172-190`에 `DIR`+`BUCKET` 던짐과 local·ci `BUCKET`만 S3 sink를 더한다 | test |
| RV-02 | `F027L-05`의 PARTIAL 합치기가 앞 `applied`의 값을 보존하는지 보지 않는다. 서비스 이름만 보므로 앞 `admission-ctrl`의 `podName: 'old-pod'`·`appliedVersion: NOW-1_000`이 새 값으로 바뀌어도 통과한다. | 계획 §3.3 "새 결과는 앞 `applied`와 합쳐 쓴다(새 판)", §5.3 `F027L-05` | `services/admission-ctrl/test/f027-s3-audit-sink.test.ts:240-243`에 `admission-ctrl` applied 항목의 정확한 값을 더한다 | test |
| RV-03 | 16.5.2 ②가 "받는 쪽 로그 0"을 보지 않는다. 상태 그대로·result 없음만 본다. intent 쓰기 실패 뒤 틀린 구현이 제어 전송을 해도 수신 쪽이 거절하면 상태 변화 없이 통과할 수 있다. | 계획 §5.1 16.5.2 ②(`149`행), 16.5.2의 "보내지 않음" | `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts:646-672`에 `securityEvents()` 수가 케이스 전후로 같은지(0) 단언을 더한다 | test |
| RV-04 | `C-T28 ⑱`의 거부 갈래에서 `expired`는 intent만 보고 상태를 보지 않으며, `not-yet-valid`는 intent·상태를 둘 다 보지 않는다. 거부가 intent를 쓰거나 상태를 바꿔도 통과한다. | 계획 §5.1 `C-T28 ⑱`(`143`행) "거부는 intent·상태 0" | `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts:429-468`에 `readIntent`와 `hash(ctlKey(event))` 단언을 더한다 | test |
| RV-05 | `if (c.maxMs) expect(...)`는 `if` 안에서만 도는 단언이다. `maxMs`를 지우면 시간 한도 단언이 조용히 사라진다. | `peaket-test-antipatterns` 2절 '공통: `if`·`try/catch` 안에서만 도는 단언' 금지, 계획 §5.1 16.5.2 ②(c) | `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts:667`을 케이스마다 시간 상한을 두어 무조건 단언한다 | test |
| RV-06 | `## 실패 확인`의 `C-T28 ⑲`·`F027L-02` 까닭이 실제 기준 트리 실패 지점과 다르다. 둘 다 첫 run이 감사 sink 6으로 실패해 재생·만료 갈래에 닿지 않는다(실제 실행에서 `expected 6 to be 0`). | 계획 `## 실패 확인`(`265`~`269`행), 이 리뷰의 실행 결과 | 계획 `## 실패 확인`의 두 줄을 실제 실패(첫 run의 감사 sink 6)로 고친다 | test |

- **확인했으나 문제 없음**:
  - 26개 시험이 모두 있고, `C-T13`·`C-T28`·ASVS·`F027L-` ID와 세부 번호가 계획·정본과 맞는다. 층도 맞다: 새 단위 시험은 `test/`, 실제 moto·Valkey·PostgreSQL이 필요한 둘은 `test-int/`.
  - 기존 `C-T28 ⑮` 갱신은 계획 §3.3 그대로다. `APPLIED`·`REJECTED`의 "전송 0·0/5"는 그대로 두고 `PARTIAL`만 실패 주소 재전송·합치기로 바꿨다. 다른 기존 시험은 바뀌지 않았다(`git diff 7ef1a13e4..96acb7d07`에서 그 한 덩이뿐).
  - 기준 실패 수·이름은 기록과 같다: 33/6, 16/7, 5/4. 실패 이유도 새 동작(감사 sink·환경 조립·재전송)이 없어서다. RV-06의 두 줄만 기록이 실제와 다르다.
  - 16.5.2 ①(c)의 moto `DisableKey` 편차는 정당하다. moto 5.2.5는 `DisableKey` 뒤에도 `Sign`을 허용하므로, 없는 키 ARN의 실제 KMS `NotFoundException`으로 "키를 쓸 수 없음"을 만들었고 sign 6·파일 바이트 그대로를 단언한다. 거짓 통과가 아니다.
  - 16.3.3 ①이 재생·충돌 사건을 직접 보내고 F027L-01이 직접 전송으로 판 비교만 보는 것은 sink 성공에 기대지 않기 위한 유효한 분리다. sink의 실제 동작은 C-T13 ①②③과 16.5.2 ②~④가 본다.
  - 진짜 경계가 맞다: moto 5.2.5 KMS·S3, Valkey, PostgreSQL 18, 받는 쪽 `start()`, `GrpcRunbookControlTransport`, `runRunbookCliMain`, platform 검증기. 가짜는 S3 앞 중계(바이트 그대로), 답 없는 TCP 서버, 기록하는 S3 `send`(단위), 주입한 `clock`뿐이고 업무 로직을 가짜로 바꾸지 않는다.
  - 금지 기능이 없다: `skip`·`only`·`todo`·`retry`·`as any`·`as unknown as`·`@ts-ignore`·`@ts-expect-error`·`waitForTimeout`이 없다. `setTimeout`은 `until`·`untilLeader`의 조건 폴링에만 있고 고정 대기가 아니다. `toBeDefined`는 정확한 단언 앞의 존재 확인으로만 쓰였고, `direct` 도우미는 오류를 삼키지 않고 돌려준 뒤 코드·메시지를 단언한다.
  - 정본 값이 정확하다: 5분 창, 30초 시계 차이, 달력 7년(2024-02-29→2031-03-01로 `7×365`·`7×366`·1년·90일과 구분), 2인 서명/1인 정지, `COMPLIANCE`·`SHA256`, `replayed`의 `appliedVersion`·`appliedAtMs: 0`·`podName: ''`, TTL 7년, demo `SIMULATOR` 2.
  - 통합 시험이 CI에 실제로 돈다: `ci-node.yml`이 `@peaket/admission-ctrl test:integration`과 `@peaket/ops-svc test:integration`을 돌리고, 새 파일은 각 패키지 `test-int/**/*.int.test.ts` 글롭에 든다(TA-V15).
  - `docker rm -f -v`·잠금·컨테이너 정리, `Fire-and-forget` 없음, `afterAll` 정리(transport·admission·redis·relay·Valkey·moto·temp dir)를 확인했다.

- **남은 위험**:
  - 16.3.3 ①은 파일 안 앞 시험들이 남긴 `runbookSecurity` 줄을 모아 본다(계획의 "위 거부의 로그"). 그래서 그 시험만 단독 실행하면 8가지 사유를 못 채워 실패한다. 파일 단위 실행에서는 문제 없지만, 시험 순서를 바꾸거나 앞 시험을 지우면 이 시험이 깨진다.
  - `f027-support.ts`의 `op-key-dead`는 moto 편차로 쓰지 않는 잔여 키다(생성만 한다). 기능 판정에는 영향이 없다.
  - moto 5.2.5는 Object Lock 삭제 거절·`GetObjectRetention`을 흉내 내지 않는다(계획 §5.5의 알려진 경계). 보존 기간 안 삭제 거절은 실제 AWS에서 확인해야 한다.
  - prod S3 sink의 `ignoreConfiguredEndpointUrls`와 `forcePathStyle`은 주입한 클라이언트로는 직접 단언하지 않는다. local의 흉내 주소 경로는 C-T13 ②가 실제 중계로 지나가지만, prod의 구성 플래그는 구현 리뷰에서 코드로 본다.
  - 통합 시험은 Docker·CI 잡에서 돌고 로컬 `pnpm test`에는 없다. CI `ci-node`의 두 잡이 이 파일을 포함하는 것은 확인했다.

- **판정**: **아직 시험 고정하지 않는다.** RV-01~05는 시험이 실제 통과 기준(§3.2 표·§3.3 합치기·16.5.2 ②·C-T28 ⑱)을 비우는 곳이고, RV-06은 `## 실패 확인`의 기록 정확성이다. 시험 담당이 `Fix-By: test`로 고친 커밋을 새 고정점으로 삼고, 이 리뷰 담당이 고친 곳만 다시 본 뒤 시험을 고정한다. 구현 담당은 그 전에 시작하지 않는다.

#### 리뷰 반영

- **세션**: `ses_da6deaeceffeF7lI6uwhsN16l7`(모델 `deepseek-v4.1-flash`), 2026-12-09 13:50~14:00 KST. RV-01~RV-06을 `Fix-By: test`대로 고쳤다. 다른 시험과 기존 `C-T28 ⑮` 갱신은 건드리지 않았고, 구현·배포 파일도 고치지 않았다.
- **RV-01**: `F027L-04`가 §3.2 표의 두 칸을 더 본다. prod·staging·demo·값 없음에서 `AUDIT_DIR`와 `AUDIT_BUCKET`를 함께 주면 던지고, local·ci에서 `AUDIT_BUCKET`만 주고 `AUDIT_S3_ENDPOINT`가 없으면 S3 sink이며 주입한 `send`가 그 버킷으로 간다(`services/admission-ctrl/test/f027-s3-audit-sink.test.ts`).
- **RV-02**: `F027L-05`가 `PARTIAL` 합치기 뒤 앞 `admission-ctrl` applied 항목을 정확한 값으로 단언한다 — `podName: 'old-pod'`, `appliedVersion: NOW-1_000`, `appliedAtMs: NOW-1_000`이 새 값으로 바뀌지 않는다.
- **RV-03**: 16.5.2 ②의 세 갈래 모두 run 전후 `securityEvents()` 수가 같은지(받는 쪽 로그 0)를 단언한다(`services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts`).
- **RV-04**: `C-T28 ⑱`의 `expired` 갈래에 `hash(ctlKey(event))`가 빈 값(상태 0)임을, `not-yet-valid` 갈래에 `readIntent` 없음과 상태 0을 더했다. intent·상태를 둘 다 본다.
- **RV-05**: `if (c.maxMs)` 조건 단언을 없앴다. 세 갈래에 각각 `maxMs`(없는 버킷 10초·PUT 503 10초·무응답 20초)를 두고 `maxMs`가 지워지면 타입 검사에서 걸리게 무조건 단언한다.
- **RV-06**: `## 실패 확인`에서 `C-T28 ⑲`·`F027L-02`의 까닭을 실제 기준 트리 첫 run 실패(감사 sink 6, `expected 6 to be 0`)로 고쳤다. 재생·만료 갈래에 닿지 못한 것이 맞다.
- **다시 돌린 결과**(Docker 잠금 `lane-obs-F-02-7-local`, 2026-12-09 13:52~13:54, 끝난 컨테이너는 남기지 않았다): admission 단위 **33개 중 6 실패**(`F027L-03 ①~③`·`F027L-04`·`F027L-05`·`C-T28 ⑮`), admission 통합 **16개 중 7 실패**(`C-T13 ①~③`·`C-T28 ⑲`·16.5.2 ②~④), ops 통합 **5개 중 4 실패**(`C-T13 ④⑤`·`C-T28 ㉓`·`F027L-02`)로 리뷰 때와 같은 수·이름이다. `C-T28 ⑲`는 첫 run에서 `expected 6 to be 0`, `F027L-02`도 첫 run에서 `expected 6 to be 0`으로 멈춰 RV-06에 적은 까닭과 같다. RV-03·RV-04로 더한 받는 쪽 로그·상태 0 단언은 기준 트리의 기존 거부 경로에서도 참이고, RV-01·RV-02는 구현이 없어 그 시험이 이미 실패하는 자리에 들어 있다. `node --check`는 시험 파일 다섯 개 모두 통과했고, 뿌리 ESLint는 시험 폴더를 대상 밖으로 두어(`eslint.config.mjs`의 `SERVICE_SOURCES`는 `services/*/src`만) 'matching configuration 없음' 경고만 냈다. `python -X utf8 tools/doc-check/check_all.py`는 오류 0·경고 19(기존 경고)다.

#### 다시 보기(RV-01~06)

- **세션**: `ses_da6f337c1ffeA5XxJmrub6dkFY`(모델 `deepseek-v4.1-flash`), 2026-12-09 14:04~14:12 KST. RV-01~06만 다시 보았다. 범위 `453f1c453..01bdd8eb3`의 바뀐 파일은 계획과 단위 `services/admission-ctrl/test/f027-s3-audit-sink.test.ts`, 통합 `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts`뿐이다. `f027-runbook-e2e.int.test.ts`·기존 `C-T28 ⑮`·소스·배포는 그대로다.
- **RV별 닫힘**:

| RV | 판정 | 근거 |
| --- | --- | --- |
| RV-01 | 닫힘 | 단위 `f027-s3-audit-sink.test.ts:173-194`가 prod·staging·demo·값 없음에서 `AUDIT_DIR`+`AUDIT_BUCKET`를 함께 줘도 던지고, local·ci에서 `AUDIT_BUCKET`만(흉내 주소 없음)이 S3 sink이며 주입한 `send`의 `Bucket`이 그 버킷인지 단언한다 |
| RV-02 | 닫힘 | 단위 `f027-s3-audit-sink.test.ts:250-253`이 PARTIAL 합치기 뒤 앞 `admission-ctrl` applied의 `podName: 'old-pod'`·`appliedVersion: NOW-1_000`·`appliedAtMs: NOW-1_000`을 정확한 값으로 단언한다 |
| RV-03 | 닫힘 | 통합 `f027-runbook-kms-anchor.int.test.ts:663-672`이 세 갈래 모두 run 전후 `securityEvents()` 수가 같은지(받는 쪽 로그 0) 단언한다. 상태 그대로·result 없음·intent PUT 시도 단언도 그대로다 |
| RV-04 | 닫힘 | 통합 `:442`가 `expired`의 `hash(ctlKey(event))`가 빈 값(상태 0)임을, `:461-462`이 `not-yet-valid`의 `readIntent` 없음과 상태 0을 단언한다. 직접 16 거부도 그대로다 |
| RV-05 | 닫힘 | 통합 `:652-671`의 `cases`가 `maxMs: number` 필수이고, `:671`이 `if` 없이 `expect(Date.now() - started).toBeLessThan(c.maxMs)`를 단언한다. 세 갈래에 10초·10초·20초가 있다 |
| RV-06 | 닫힘 | 계획 `## 실패 확인`(`268`~`269`행)이 C-T28 ⑲·F027L-02의 까닭을 첫 run의 감사 sink 6(`expected 6 to be 0`)으로 고쳤다. 이 리뷰의 기준 트리 실행과 같다(각각 `:480`·ops `:467`) |

- **다시 돌린 결과**(2026-12-09 14:04~14:08, Docker 잠금 `lane-obs-F-02-7-local`, `docker-all` 아님; 끝난 컨테이너는 남기지 않았다): admission 단위 **33개 중 6 실패**(`F027L-03 ①~③`·`F027L-04`·`F027L-05`·`C-T28 ⑮`), admission 통합 **16개 중 7 실패**(`C-T13 ①~③`·`C-T28 ⑲`·16.5.2 ②~④), ops 통합 **5개 중 4 실패**(`C-T13 ④⑤`·`C-T28 ㉓`·`F027L-02`). 수·이름이 앞 리뷰 기록과 같다. `C-T28 ⑲`는 첫 run `expected 6 to be 0`, `F027L-02`도 첫 run `expected 6 to be 0`으로 멈춰 RV-06의 기록과 같다. C-T28 ⑱·16.5.2 ①·16.3.3·4.1.5·F027L-01·C-T28 ⑯⑰⑳㉑은 통과하고, RV-03·RV-04가 더한 단언도 기준 트리에서 참이다.
- **검사**: `node --check`는 바뀐·관련 시험 다섯(`f027-s3-audit-sink.test.ts`, `f027-runbook-kms-anchor.int.test.ts`, `f027-support.ts`, `f027-runbook-e2e.int.test.ts`, `f027-runbook-cli-control.test.ts`) 모두 통과했다. `@peaket/ops-svc typecheck`는 통과했고, `@peaket/admission-ctrl typecheck`는 계획 §6 구현 전이라 `@aws-sdk/client-s3`·`RUNBOOK_AUDIT_PREFIX`·`runbookAuditObjectKey`·`runbookAuditSinkFromEnv`·생성자 옵션 없음만 남아 실패한다(RV 반영으로 새 오류는 없다). `python -X utf8 tools/doc-check/check_all.py`는 오류 0·경고 19다.
- **금지 기능·범위**: 새 `skip`·`only`·`retry`·`as any`·`as unknown as`·`@ts-ignore`·조건부 단언이 없다. `if (c.maxMs)`는 사라졌고 `maxMs`는 필수다. 바뀐 파일은 계획·시험 둘뿐이며 기존 `C-T28 ⑮`·ops 통합·`src`·`deploy`는 그대로다.
- **판정**: **RV-01~06 모두 닫혔다. `판정: 시험 고정`.** 새 고정점은 `01bdd8eb3`이고, 이 다시 보기 커밋이 그 뒤에 온다. 앞의 "아직 시험 고정하지 않는다"를 이 판정으로 대체한다. 이 커밋 뒤 `roles-check`는 `[구성] impl 커밋 없음`과 `[구성] Review-Of: impl review 없음` 둘만 남아야 하며, 구현 담당은 이제 시작할 수 있다.

#### 시험 이의 다시 보기

- **세션**: `ses_da6f337c1ffeA5XxJmrub6dkFY`(모델 `deepseek-v4.1-flash`), 2026-12-09 15:03~15:10 KST. `## 시험 이의`의 `securityEvents` 인자 불일치만 다시 보았다. 시험 이의 커밋 `ed3d5175c`(첫 부모 `e6b4d45ec`)의 변경은 계획과 통합 `f027-runbook-kms-anchor.int.test.ts`뿐이고, 구현·`f027-support.ts`·기존 `C-T28 ⑮`·ops 통합은 그대로다.
- **고친 곳**: `securityEvents(fromEvent = 0)`(`services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts:196`)이 `logs.lines` 전체에서 `runbookSecurity` 사건만 모아 `out.slice(fromEvent)`로 자른다. 인자는 로그 줄 번호가 아니라 **보안 사건 인덱스**다. `C-T28 ⑯`(`:386`·`:398`)·`⑰`(`:420`·`:427`)·`⑲(a)`(`:485`·`:489`)의 호출부가 모두 사건 수를 넘기고, `16.3.3`(`:596`)·`16.5.2 ②`(`:665`·`:673`)는 인자 없이/길이 비교로 같은 뜻을 유지한다.
- **단언은 그대로**: `C-T28 ⑲(a)`는 `again.code=0`, 로그의 `이미 적용됐다`, `expect(securityEvents(eventsBefore)).toHaveLength(0)`, 상태 `toEqual(appliedState)`를 그대로 단언한다. 바뀐 것은 `logsBefore`→`eventsBefore` 이름과 도우미 내부뿐이고, 새 보안 사건 0을 세는 판정은 약해지지 않았다.
- **다시 돌린 결과**(2026-12-09 15:03~15:06, Docker 잠금 `lane-obs-F-02-7-local`, `docker-all` 아님; 끝난 컨테이너는 남기지 않았다): admission 통합 `f027-runbook-kms-anchor.int.test.ts` **16개 중 16 통과**(exit 0), 단위 `f027-s3-audit-sink.test.ts`·`f027-runbook-cli-control.test.ts`·`rb35-cli.test.ts` **33개 중 33 통과**(3파일 exit 0). 이의가 지목한 `C-T28 ⑲(a)`와 `⑯`·`⑰`도 포함해 통과한다.
- **검사**: `node --check`는 바뀐·관련 시험 다섯(`f027-runbook-kms-anchor.int.test.ts`, `f027-s3-audit-sink.test.ts`, `f027-runbook-cli-control.test.ts`, `f027-support.ts`, `f027-runbook-e2e.int.test.ts`) 모두 통과했다. `@peaket/admission-ctrl typecheck`·`@peaket/ops-svc typecheck`는 통과(구현이 들어온 뒤), `python -X utf8 tools/doc-check/check_all.py`는 오류 0·경고 19다.
- **금지 기능·범위**: `securityEvents` 변경과 지역 변수 이름 외에 시험 단언을 고치지 않았고, 새 `skip`·`only`·`retry`·`as any`·`as unknown as`·조건부 단언이 없다. 구현·배포·다른 시험 파일은 그대로다.
- **판정**: **시험 이의 닫힘. `판정: 시험 재고정`.** 새 시험 고정점은 `ed3d5175c`다. 앞의 `판정: 시험 고정`은 이 재고정으로 대체하며, 구현 `e6b4d45ec`는 그대로 두고 구현 리뷰로 넘긴다. 이 커밋 뒤 `roles-check`는 `[차례]`가 닫히고 `[구성] Review-Of: impl review 없음` 하나만 남아야 한다. 다른 실패가 있으면 이 다시 보기가 아니라 별도로 알린다.
- **구현 리뷰 범위**: 시험이 구현 뒤에 고정되어 `ed3d5175c..e6b4d45ec`는 역순/빈 범위다. 구현 리뷰는 구현 커밋 `e6b4d45ec`(첫 부모 `0448a648c`)와 이 시험 이의 `ed3d5175c`를 함께 보고, 계획 `### 구현 리뷰`의 `git diff <시험 고정 커밋>..<구현 끝 커밋>` 대신 `0448a648c..e6b4d45ec`(구현)와 `e6b4d45ec..ed3d5175c`(시험 이의)를 쓴다. 새 고정점 시험은 `ed3d5175c`에서 16/16·33/33으로 통과했다.

### 구현 리뷰

A 등급: 구현이 고정된 시험을 모두 통과하고 `## 시험 결과`를 적은 뒤, 시험·구현을 맡지 않은 새 세션이 본다. 받는 것: `git diff <시험 고정 커밋>..<구현 끝 커밋>`, 지시서, 이 계획, 장부, 정본 해당 줄, ASVS 표. 여섯 관점(① 판정 기준 대조 ② A 불변식 ③ 동시·되돌림·장애 ④ 멱등 ⑤ 시험이 덮지 않는 곳 ⑥ 자주 놓친 결함)마다 지적 또는 '확인했으나 문제 없음' 한 줄, 지적 번호 `IR-NN`. 한 바퀴만, 고친 곳만 다시 본다. 높음·보안·통과 기준만 이 묶음에서 시험 먼저로 고친다.

- **세션**: `ses_da6922d43ffe8kNV36qlExvKMe`(모델 `deepseek-v4.1-flash`), 2026-12-09 15:13~15:39 KST. 계획·시험·구현을 맡지 않은 새 세션이다. 한 바퀴만 보았고, 고칠 곳을 찾지 못해 코드를 고치지 않았다.
- **받은 것**: 구현 커밋 `e6b4d45ec`(첫 부모 `0448a648c`)의 12개 파일(`+358 −94`: 소스 다섯·`package.json`·`pnpm-lock.yaml`·ADR-0449·control-tower·ASVS·RB-08·계획), 시험 이의 `ed3d5175c`(첫 부모 `e6b4d45ec`)의 `e6b4d45ec..ed3d5175c`(계획 + 통합 시험 도우미 11줄), 고정 시험 `ed3d5175c`. 시험 리뷰 고정점 `01bdd8eb3`은 이 가지 밖의 커밋이라 내용으로 대조했다: `01bdd8eb3`과 이 가지의 시험 커밋 `c9602e229`의 `services/**` 차이는 develop에서 온 `ops-svc/package.json` 한 줄뿐이고, 고정 시험 파일은 같다. 계획 §3·§5·§5.5·§6·`## 시험 결과`·`### 시험 리뷰` RV-01~06·`#### 시험 이의 반영`, 정본 `docs/features/control-tower.md` §5·C-T13·C-T28, `docs/api/guidelines.md` §5·§8, ASVS 4.1.5·16.3.3·16.5.2, ADR-0053 결정 11, ADR-0341 결정 5, ADR-0366 결정 8, ADR-0149 결정 5, ADR-0381·ADR-0443, 새 ADR-0449를 읽었다.
- **명령과 결과**: Docker 잠금은 `lane-obs-F-02-7-local`만 잡았다(다른 갈래가 `docker` 자리를 쥐고 있어 `docker-2` 자리를 받았다). 끝난 moto·Valkey·PostgreSQL 컨테이너는 남기지 않았고, 두 번째 ops 통합 실행은 `PEAKET_TEST_CONTAINER_PREFIX`로 컨테이너 이름을 붙여 정리까지 확인했다. 다른 갈래가 남긴 PostgreSQL 컨테이너 다섯은 이 묶음 것이 아니다(이름을 붙인 실행에서 남은 컨테이너 0).

| 명령 | 결과 |
| --- | --- |
| `corepack pnpm --filter @peaket/admission-ctrl test test/f027-s3-audit-sink.test.ts test/f027-runbook-cli-control.test.ts test/rb35-cli.test.ts` | **33/33 통과**(3파일) |
| `corepack pnpm --filter @peaket/admission-ctrl test` | **443/443 통과**(28파일) |
| `corepack pnpm --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts` | **16/16 통과**(C-T13 ①~③, C-T28 ⑯~㉑, 16.3.3 ①, 16.5.2 ①~④, 4.1.5 ①, F027L-01) |
| `corepack pnpm --filter @peaket/admission-ctrl test:integration test-int/kms-seed.int.test.ts` | **4/4 통과**(회귀) |
| `corepack pnpm --filter @peaket/ops-svc test:integration test-int/f027-runbook-e2e.int.test.ts` | **5/5 통과**(C-T13 ④⑤, C-T28 ㉒㉓, F027L-02). 두 번 돌렸고 두 번 다 통과 |
| `corepack pnpm --filter @peaket/purchase-svc test test/f027-runbook-bundle.test.ts` | **12/12 통과**(회귀) |
| `corepack pnpm --filter @peaket/queue-svc test test/f027-runbook-control.test.ts` | **1/1 통과**(회귀) |
| `corepack pnpm --filter @peaket/payment-svc test test/f027-runbook-control.test.ts` | **1/1 통과**(회귀) |
| `corepack pnpm --filter @peaket/platform test test/runbook-platform.test.ts` | **1/1 통과**(회귀) |
| `node --test "deploy/platform/mesh/test/*.test.mjs"` | **33/33 통과** |
| `corepack pnpm exec turbo run build --filter=@peaket/admission-ctrl^... --filter=@peaket/purchase-svc^... --filter=@peaket/queue-svc^... --filter=@peaket/ops-svc^...` | **10/10 작업 통과** |
| `corepack pnpm exec turbo run typecheck --filter=@peaket/admission-ctrl --filter=@peaket/ops-svc` | **14/14 작업 통과** |
| `corepack pnpm lint` | **exit 0**, 경고 없음 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 19(기존 경고) |
| `node tools/ci/ledger.mjs --batch F-02-7 --require` | 항목 8개 모두 자동 시험, `장부 확인 통과(미검증 0, 다른 단계 0)` |
| `node tools/ci/ledger.mjs --batch F-02-7 --check` | 생성 장부 여섯(`analytics`·`control-tower`·`notify`·`offline-gate`·`queue-admission`·`support`)이 낡아 "다시 쓴다". 시험이 시험 이름을 더한 결과이고 기록 단계가 다시 쓴다(계획 §6) |
| `node tools/ci/release-scope.mjs --check` | 통과(기능 118개, release 39·frozen-local 79) |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 이 커밋 전에는 `[구성] Review-Of: impl review 커밋이 없다` 하나. 이 커밋을 넣은 뒤 통과(아래 판정) |

- **여섯 관점**:
  - **① 판정 기준 대조**: 계획 §3.1·§3.2·§3.3의 줄과 L1~L13을 코드·시험에 하나씩 대조했다. 객체 이름 `runbook/v1/<id>/{intent,result}.json`, 컴플라이언스·달력 7년·SHA-256, 환경 표의 일곱 줄(값 없음→prod 포함), `APPLIED`/`REJECTED` 전송 0, `PARTIAL`/`FAILED` 실패 주소만 재전송, `replayed`를 적용으로 셈, `conflict` 거부, 만료 3·새 명령 ID 안내가 계획과 같다. 어긋난 곳은 없다.
  - **② A 불변식**: 구현 커밋은 시험 파일을 건드리지 않았고(`0448a648c..e6b4d45ec`에 `test/`·`test-int/` 없음), 시험 이의 커밋은 `securityEvents` 도우미와 계획 두 파일만 바꿨다. 그 수정은 `from`을 사건 수로 읽게 뜻을 맞춘 것이고 `C-T28 ⑲(a)`의 새 사건 0·상태 그대로 단언을 약화하지 않았다. 시험 리뷰·구현 리뷰 세션이 겹치지 않는다.
  - **③ 동시·되돌림·장애**: KMS 끊김·무응답·없는 키는 `sign` 6에 묶음 파일 바이트 그대로이고, intent/result 쓰기 실패·앵커 읽기 500은 보내지 않고 6이며, result 실패 뒤 같은 파일 재실행은 `replayed`를 적용으로 세어 APPLIED다. 한 받는 쪽이 멈추면 PARTIAL·4 뒤 실패 주소만 재전송하고, 재시작 뒤 낮은 판은 큰 판을 되돌리지 않는다(F027L-01). 동시 요청(`in-flight`, 14)은 실패로 남아 다음 재전송에서 다시 시도된다. 문제 없음.
  - **④ 멱등**: `APPLIED`·`REJECTED`는 보내지 않고, `PARTIAL`·`FAILED`는 같은 ID·판·서명으로 이전 `failed` 주소에만 보낸다. 앞 `applied`의 `podName`·`appliedVersion`·`appliedAtMs`를 그대로 보존하고, 받는 쪽 `replayed`는 `podName: ''`·`appliedVersion: <묶음 version>`·`appliedAtMs: 0`·`replayed: true`로 적용에 싣는다. `failed`가 빈 `PARTIAL`·`FAILED`는 6으로 보내지 않는다. 같은 파일을 여러 번 돌려도 받는 쪽 재생 기억·판 비교로 한 번만 적용된다. 문제 없음.
  - **⑤ 시험이 덮지 않는 곳**: prod의 `ignoreConfiguredEndpointUrls`·`forcePathStyle` 플래그, x-id 제거, 주소 조립을 코드로 읽었다. x-id 제거는 `build`/low에서 일어나고 서명은 `finalizeRequest`의 `httpSigningMiddleware`(`@smithy/core`)에서 하므로 SigV4 정규 요청과 실제 요청이 어긋나지 않는다. prod 플래그는 ops-svc `mac-anchor.ts:56`–`63`·`s3-compliance-document-blobs.ts:37`과 같은 꼴이다. 결함은 없다.
  - **⑥ 자주 놓친 결함**: `PEAKET_ENV` 없음→prod, demo의 흉내 KMS·S3·파일 sink·SIMULATOR 거부(기존 IR027-12를 닫음, ADR-0366 결정 8), 명령 ID UUID 검사로 경로 탈출 차단, 404만 `null`, 보안 사건에 서명 바이트·사유 글 없음, 원격 DB·네임스페이스 쓰기 없음, 새 시험에 `skip`/`only`/`retry`/`as any`/고정 대기 없음, 컨테이너 정리. 문제 없음.

**지적**

| # | 지적 | 근거 | 고칠 곳 | Fix-By |
| --- | --- | --- | --- | --- |
| — | 없다. | — | — | — |

**확인했으나 문제 없음**

- **S3 감사 sink**: `S3RunbookAuditSink`는 ① 버킷이 없으면 던지고 ② 명령 ID를 UUID 꼴로만 받아 빗금·`..`·빈 글을 쓰기·읽기 전에 막고(`s3-audit-sink.ts:37`–`39`·`:89`·`:102`) ③ 본문을 인터페이스 그대로 `JSON.stringify`하며 ④ `ContentType: application/json`·`ChecksumAlgorithm: SHA256`·`ObjectLockMode: COMPLIANCE`·`ObjectLockRetainUntilDate`(UTC 해 +7, 2024-02-29→2031-03-01)를 싣고 ⑤ `readResult`는 `NoSuchKey`·`NotFound`·404만 `null`, `AccessDenied`·500·시간 초과·깨진 JSON은 던진다. 없는 버킷의 404를 '이전 결과 없음'으로 보는 것은 ADR-0449 결정 4에 적혀 있고, 이어진 intent PUT이 실패해 6으로 끝나 닫힌 쪽이다. `endpoint`가 있으면 `forcePathStyle`, 없으면 `ignoreConfiguredEndpointUrls`, 표준 재시도 3회·연결 1초·요청 2초·시간 초과 던짐은 계획 §3.1·ADR-0449 결정 3·8과 같다.
- **x-id 제거**: 감사 중계가 요청 경로를 그대로 대조하므로 SDK가 붙이는 `x-id`를 `build`/low에서 지운다. 그 단계는 서명(`finalizeRequest`의 `httpSigningMiddleware`)보다 앞이라 서명 대상과 실제 요청이 같고, 객체 이름·보존 판정에는 쓰이지 않는다. 시험만 통과시키는 가짜 동작이 아니다.
- **환경 조립**: `runbookAuditSinkFromEnv`가 §3.2 표의 모든 줄을 만든다 — local·ci는 `AUDIT_DIR`(버킷보다 먼저), `AUDIT_BUCKET`만으로도 S3 sink, prod·staging·demo·값 없음은 `AUDIT_DIR`·`AUDIT_S3_ENDPOINT`를 주면 던지고, 둘 다 없으면 `undefined`다. `PEAKET_KMS_ENDPOINT`는 `kmsSign` 주입과 무관하게 진입점에서 먼저 막고(`runbook-cli-main.ts:112`–`113`), `PEAKET_ENV`가 없으면 prod, `allowSimulator`는 `SIMULATOR_ENVS`(local·ci)만이다. demo의 `entry-pause-release --param pg=SIMULATOR`는 2로 끝나고 파일을 만들지 않는다.
- **재전송·결과**: `APPLIED`는 0, `REJECTED`는 5로 보내지 않는다. `PARTIAL`·`FAILED`는 이전 `failed` 주소에만 보내고 앞 `applied`를 그대로 합치며, `replayed`(6)는 적용으로 세고, `conflict`는 `rejectedOnly`에 들어가 적용이 없으면 REJECTED·5다. `failed`가 빈 `PARTIAL`·`FAILED`는 6으로 보내지 않고, 만료 묶음은 3에 "새 명령 ID로 다시 만들어야 한다"를 알린다. intent는 첫 실행에만 먼저 쓰고, result는 합친 새 판으로 쓴다. 결과 쓰기 실패는 명령 ID와 "적용됐을 수 있다"를 알리고 6이다.
- **범위·의존성**: `@aws-sdk/client-s3` 3.1159.0은 `services/admission-ctrl/package.json`에만 더했고, `pnpm-lock.yaml`은 그 Importer 3줄만 바뀌었다(새 패키지·판 변동 없음, docs/devops.md §4.4). `deploy/**`·`infra/**`·`.github/**`·`control.proto`·`openapi.yaml`·마이그레이션·platform `runbook-*.ts`는 바뀌지 않았다. CLI는 S3·gRPC·파일만 쓰고 DB·네임스페이스에 쓰지 않는다.
- **시험**: 이 묶음의 구현·시험 이의 커밋 밖에서 시험 파일이 바뀌지 않았다. 새 시험 넷(`f027-s3-audit-sink.test.ts`, `f027-runbook-kms-anchor.int.test.ts`, `f027-runbook-e2e.int.test.ts`, `f027-support.ts`)에 `skip`/`only`/`todo`/`retry`/`as any`/`as unknown as`/`@ts-ignore`/`waitForTimeout`이 없고, `setTimeout`은 `until`·`untilLeader`의 조건 폴링에만 있다. 기존 `f027-runbook-cli-control.test.ts:159`·`:388`의 `as unknown as` 두 곳은 이 묶음 전(`f3d9da6d4`)부터 있던 것이고 이 묶음이 고친 C-T28 ⑮ 블록 밖이다(별도 정리 후보, 이 묶음의 회귀 아님).
- **문서**: ADR-0449의 결정 2(경로·UUID), 3(달력 7년·SHA-256·재시도·시간 한도), 4(404만 `null`·없는 버킷), 5(실패 주소만 재전송·합치기·6), 6(`replayed` 적용·`conflict` 거부·만료 3), 7(local·ci만·demo 거부), 8(끝점 이름·플래그)이 코드와 같다. 값은 ADR 한 곳에 두고 control-tower:210·ASVS 16.3.3/16.5.2/4.1.5·RB-08 §1 4번·§4 4~5번은 위치와 시험 이름만 가리킨다. ADR 번호는 0448 다음 0449다. RB-08 §5:63의 "현재 `미실행`"은 운영 버킷·T4가 아직 없다는 뜻으로 §4:58·ADR-0449 "남는 한계"와 같은 뜻이다.

- **남은 위험**(지적 아님):
  - 실제 AWS Object Lock의 보존 강제·삭제 거절·`GetObjectRetention`은 moto가 흉내 내지 않아 T4에서 확인해야 한다. prod S3 플래그도 시험이 주입 클라이언트로 단언하지 않아 코드로만 보았다.
  - 재전송은 이전 결과의 주소를 신뢰한다. 같은 버킷을 쓸 수 있는 사람이 같은 ID·다른 묶음으로 PARTIAL을 만들면 앞 `applied`가 새 결과에 합쳐질 수 있으나, 받는 쪽은 `conflict`로 거부하고 이 경로는 서명 2인과 버킷 권한이 모두 필요하다. 계획 §3.3이 명령 ID로만 재생을 가르는 설계라 이 묶음에서 고치지 않는다.
  - 받는 쪽이 code 6에 'replayed'·'conflict'가 아닌 다른 글을 실으면 `replayed`로 센다(현재 받는 쪽은 이 두 글만 낸다). 나중에 6의 사유가 늘면 `failureReasonOf`를 함께 본다.
  - `ledger --check`의 생성 장부 여섯은 기록 단계가 다시 쓴다.

- **판정**: **통과.** 여섯 관점 모두에서 통과 기준을 깨는 결함을 찾지 못했고, 고정 시험 16/16·33/33·5/5·443/443과 나머지 게이트가 통과한다. 이 커밋을 넣은 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`가 통과하는 것을 확인했다. 구현 담당은 다음 단계(기록)로 넘어가도 된다.

## 시험 결과

구현 담당(2026-12-09, Docker 잠금 `lane-obs-F-02-7-local`, 끝난 컨테이너는 `docker rm -f -v`로 지웠다). 시험 파일은 고치지 않았다.

| 명령 | 시험 수 | 실패 | 결과 |
| --- | --- | --- | --- |
| `pnpm --filter @peaket/admission-ctrl test test/f027-s3-audit-sink.test.ts test/f027-runbook-cli-control.test.ts test/rb35-cli.test.ts` | 33 | 0 | 통과. `F027L-03`~`05`·`C-T28 ⑮`(PARTIAL 재전송·합치기)·`rb35-cli` 8개 |
| `pnpm --filter @peaket/admission-ctrl test` | 443 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/admission-ctrl test:integration test-int/f027-runbook-kms-anchor.int.test.ts` | 16 | 1 | `C-T28 ⑲`(a) 하나가 시험 도우미의 인자 해석 결함으로 실패한다(아래 `## 시험 이의`). 같은 파일을 시험 사본에서 그 한 줄만 `securityEvents().length` 전후 비교로 바꾸면 16/16 통과해 구현 판정은 맞다 |
| `pnpm --filter @peaket/admission-ctrl test:integration test-int/kms-seed.int.test.ts` | 4 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/ops-svc test:integration test-int/f027-runbook-e2e.int.test.ts` | 5 | 0 | 통과. `C-T13 ④⑤`·`C-T28 ㉒㉓`·`F027L-02` |
| `pnpm --filter @peaket/purchase-svc test test/f027-runbook-bundle.test.ts` | 12 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/queue-svc test test/f027-runbook-control.test.ts` | 1 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/payment-svc test test/f027-runbook-control.test.ts` | 1 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/platform test test/runbook-platform.test.ts` | 1 | 0 | 통과(회귀) |
| `pnpm --filter @peaket/admission-ctrl typecheck` | — | — | 통과 |
| `pnpm --filter @peaket/ops-svc typecheck` | — | — | 통과 |
| `pnpm lint` | — | — | 통과 |
| `python -X utf8 tools/doc-check/check_all.py` | — | — | 오류 0·경고 19(기존 경고) |
| `node --test "deploy/platform/mesh/test/*.test.mjs"` | 33 | 0 | 통과 |
| `node tools/ci/ledger.mjs --batch F-02-7 --require` | 8 | 0 | 항목 8개 모두 자동 시험, `장부 확인 통과(미검증 0, 다른 단계 0)` |
| `node tools/ci/ledger.mjs --batch F-02-7 --check` | — | — | 1. 생성된 장부 파일 여섯(`analytics`·`control-tower`·`notify`·`offline-gate`·`queue-admission`·`support`)이 낡아 "다시 쓴다"고 나온다. 시험 커밋이 새 시험 이름을 더했고 장부 생성물은 기록 단계가 다시 쓴다(계획 §6 '장부를 고치지 않는다'). 범위 판정은 `--require`로 통과했다 |
| `node tools/ci/release-scope.mjs --check` | — | — | 통과(기능 118개, release 39·frozen-local 79) |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | — | 1 | 구현 커밋 뒤 `[구성] Review-Of: impl review 커밋이 없다` 하나만 남는다(아래 '구현 커밋' 줄) |

- 구현 커밋: `feat(ops,admission): F-02-7-local — 런북 KMS 2인 서명·S3 감사·비상 Job·메시 정책 로컬 구현 (F-02-7, OPS-310)`(SHA는 커밋 뒤 기록).
- S3 SDK가 요청 경로에 붙이는 `x-id` 쿼리는 실제 요청 경로에서 뺐다. 감사 중계가 객체 이름을 그대로 대조하고, 이 표시는 객체 이름·보존 판정에 쓰이지 않는다.
- Docker 통합은 잠금 `lane-obs-F-02-7-local`만 잡았다(`docker-all` 아님). 끝난 moto·Valkey·PostgreSQL 컨테이너는 남기지 않았다.

## 시험 이의

- **대상**: `services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts:488`의 `expect(securityEvents(logsBefore)).toHaveLength(0)`(`C-T28 ⑲`(a) 같은 파일 재실행 뒤 받는 쪽 로그 0).
- **무엇이 틀렸나**: `securityEvents(from)`은 `from`을 **줄 번호**로 읽는다(`logs.lines.slice(from)`, 같은 파일 `:195-206`). 그런데 호출부는 `const logsBefore = securityEvents().length`처럼 **사건 수**를 넘긴다. 이 파일의 `C-T28 ⑯`·`⑰`도 같은 인자 불일치를 쓰지만 우연히 통과하고, `⑲`(a)만 0을 단언해 드러난다.
- **왜 실패하나**: (a) 시점의 `logs.lines`는 여섯 줄이다 — 시작 경고 둘(`자동 제어 입력이 없어(PEAKET_PROMETHEUS_URL) AIMD…`·`PEAKET_KAFKA_BROKERS가 없어 제어 설정 토픽…`)과 보안 사건 넷(`signature-count`·`same-operator`·`expired`·`not-yet-valid`). `logsBefore`는 사건 수 4이므로 `logs.lines.slice(4)`가 앞 시험 `C-T28 ⑱`의 `expired`·`not-yet-valid` 두 줄을 다시 센다. 구현은 (a)에서 S3의 `APPLIED` 결과를 읽어 받는 쪽에 아무것도 보내지 않았고(그래서 `이미 적용됐다`가 출력되고 `again.code`는 0), 받는 쪽 로그도 늘지 않았다.
- **확인**: 시험 사본에서 그 한 줄만 `expect(securityEvents().length).toBe(logsBefore)`로 바꾸면 16/16이 통과한다. 시작 경고 둘을 없애거나 서비스 로그를 줄이는 것은 이 묶음 범위 밖이고, 시험을 고치지 않는다는 규칙에 따라 구현은 그대로 두었다.
- **요청**: 시험 담당이 다음 시험 커밋에서 도우미를 사건 배열 기준으로 고치거나(`securityEvents(fromEvent = 0)`), 호출부에 줄 번호(`logs.lines.length`)를 넘기게 고친다. `⑯`·`⑰`의 같은 인자도 함께 본다. `⑲`(b)~(d)와 다른 15개 시험은 이 파일에서 통과했고, 구현 판정에는 영향이 없다.

#### 시험 이의 반영

- **세션**: `ses_da6a4f706ffeebk94Uk3g51Kmd`(모델 `deepseek-v4.1-flash`), 2026-12-09 14:47~15:02 KST. 시험 파일과 이 계획만 고쳤고 구현·배포는 건드리지 않았다.
- **고친 곳**: `securityEvents(fromEvent = 0)`이 이제 **사건 수**를 받는다. 줄마다 `runbookSecurity`를 모아 배열을 만든 뒤 `slice(fromEvent)`로 자르므로, 인자는 로그 줄 번호가 아니라 보안 사건 인덱스다. `C-T28 ⑲`(a)의 지역 변수도 `logsBefore`에서 `eventsBefore`로 바꿔 뜻을 맞췄다. `C-T28 ⑯`·`⑰` 호출부는 그대로이며, 이제 같은 뜻(사건 수)으로 맞는다.
- **단언은 그대로**: `expect(securityEvents(eventsBefore)).toHaveLength(0)` — (a) 시점 뒤에 새 보안 사건이 0이라는 판정을 유지한다. `⑲`(a)의 `again.code === 0`·`이미 적용됐다`·상태 그대로 단언도 바꾸지 않았다.
- **다시 돌린 결과**(2026-12-09 14:59~15:01, Docker 잠금 `lane-obs-F-02-7-local`, 끝난 컨테이너는 남기지 않았고 잠금도 놓았다): admission 통합 `test-int/f027-runbook-kms-anchor.int.test.ts` **16개 중 16 통과**(exit 0). 단위 `f027-s3-audit-sink.test.ts`·`f027-runbook-cli-control.test.ts`·`rb35-cli.test.ts` **33개 중 33 통과**.
- **검사**: `node --check services/admission-ctrl/test-int/f027-runbook-kms-anchor.int.test.ts` 통과, `pnpm --filter @peaket/admission-ctrl typecheck` 통과, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 19(기존 경고).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-obs-f027local-plan | claude-opus-5-5 | 2026-12-08T10:05+09:00 | 2026-12-08T10:33+09:00 |
| plan | claude-obs-f027local-plan | claude-opus-5-5 | 2026-12-08T10:34+09:00 | 2026-12-08T10:37+09:00 |
| plan | ses_da7348197ffekXS6mAI4VDxJ6N | deepseek-v4.1-flash | 2026-12-09T12:10+09:00 | 2026-12-09T12:40+09:00 |
| test | ses_da717cfc4ffebXN0ibvgTr5yv1 | deepseek-v4.1-flash | 2026-12-09T12:55+09:00 | 2026-12-09T13:30+09:00 |
| review | ses_da6f337c1ffeA5XxJmrub6dkFY | deepseek-v4.1-flash | 2026-12-09T13:31+09:00 | 2026-12-09T13:44+09:00 |
| test | ses_da6deaeceffeF7lI6uwhsN16l7 | deepseek-v4.1-flash | 2026-12-09T13:50+09:00 | 2026-12-09T14:00+09:00 |
| impl | ses_da6c4ad9affefoTQQS2BtUpStf | deepseek-v4.1-flash | 2026-12-09T14:12+09:00 | 2026-12-09T14:46+09:00 |
| test | ses_da6a4f706ffeebk94Uk3g51Kmd | deepseek-v4.1-flash | 2026-12-09T14:47+09:00 | 2026-12-09T15:02+09:00 |
| review | ses_da6922d43ffe8kNV36qlExvKMe | deepseek-v4.1-flash | 2026-12-09T15:13+09:00 | 2026-12-09T15:39+09:00 |

## 감독에게

- 이 묶음은 T1만 닫는다. T3는 `F-02-7-t3`(§12), 실제 AWS·Job은 T4(§11). BUILD_ORDER·PROGRESS·장부는 이 묶음에서 고치지 않는다.
- 새 방향 결정은 없다. §10 4의 demo 시뮬레이터 축소는 정본(ADR-0366 결정 8)과 코드를 맞추는 작은 변경이라, 이견이 있으면 구현 전에 알려 달라.
- [가정]으로 정한 값: 새 환경 이름, 날짜 경로 제거, 달력 7년, `replayed`를 적용으로 셈, 만료 묶음의 "새 명령 ID" 안내. 새 ADR에 적는다.
- 멈추고 물을 조건: 실제 AWS 계정·버킷·키 생성, `terraform apply`, `develop` 밖 원격 가지·태그 푸시, 비용이 드는 일.

## 기록

- 기록 담당(2026-12-09, `ses_da67acd53ffexBihv2bIv342YS`, deepseek-v4.1-flash). `docs/PROGRESS.md`에 R-985를 넣고 가장 오래된 R-976을 `docs/progress-archive.md`로 옮겼다. `docs/BUILD_ORDER.md` F-02-7 행과 OPS-310 단계 줄 꼬리에 T1이 끝난 범위와 남은 T3/T4를 적었고, 완성 장부 여섯을 `node tools/ci/ledger.mjs`로 다시 만들었다. `docs/lanes/lane6-cleanup.md`에 계획 '감독에게'와 구현 리뷰 '남은 위험'을 옮겼다. 제품 코드·시험 코드는 고치지 않았다.
- R-985 요약: F-02-7-local(A, OPS-310)은 T1만 닫았다 — moto KMS 키 둘로 CLI가 서명하고 실제 `start()` 받는 쪽이 공개키로 확인하는 Docker 통합 16/16, `S3RunbookAuditSink`의 Object Lock(컴플라이언스·달력 7년·SHA-256)와 흉내 S3, `PARTIAL`/`FAILED` 뒤 실패 주소만 같은 ID로 재전송·`replayed` 적용, 흉내 KMS/S3/파일 sink/`SIMULATOR`를 local·ci만으로 좁히고 demo 거부, 비상 Job·메시 정책 로컬 확인. 시험 26/26(단위 5·admission 통합 16·ops 통합 5)과 통합 16/16이 통과했고 구현 리뷰 지적은 0이다(ADR-0449).
- 게이트(작업 폴더, 2026-12-09): `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 19(기존 경고), `node tools/ci/ledger.mjs --batch F-02-7 --require` 통과(미검증 0·다른 단계 0), `node tools/ci/ledger.mjs --check` 통과, `node tools/ci/release-scope.mjs --check` 통과(기능 118·release 39·frozen-local 79), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과.
- 남은 것(이 기록으로 닫지 않는다): T3 비상 Job 차트·Kyverno·Pod Identity·IAM·KMS 서명 키 Terraform(`F-02-7-t3`), T4 실제 AWS KMS·S3 Object Lock 삭제 거절·`GetObjectRetention`·Job·CloudTrail, kind·브라우저 확인, ops-svc 복구 뒤 앵커를 감사 체인에 넣는 모양(§11). 그래서 F-02-7 행은 `일부 완료`, OPS-310 단계 줄은 체크하지 않았고, `docs/release/v1-scope.md`·`v1-scope.json`의 F-02-7 상태(`일부 완료`·frozen-local)도 그대로다. `records.mjs --check`는 이 가지에서 아직 정합 표에 없는 R-978~R-980·R-985 행을 요구하므로(다른 가지 몫인 R-981~R-984는 그 가지가 맡는다) 이 기록에서는 표를 고치지 않았다.
