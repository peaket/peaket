# 기능 계획: HOT-012-edge-adapters — 엣지 매진 표시를 쓰는 함수와 대기열 공개 파일의 S3 쓰기

- **무엇**: 매진된 회차의 새 진입을 CDN(사용자 가까이에서 대신 응답하는 전송망)의 엣지 함수가 바로 막으려면, queue-svc가 엣지 키·값 저장소에 `sale:{회차 ID}`를 써야 한다. 포트와 시험 대역만 있고 실제 어댑터가 없다. 이 묶음은 그 길(queue-svc → 쓰기 전용 작은 함수 → 저장소)과, 같은 단계가 넘겨받은 S3 쓰기 둘을 흉내 서버로 시험하며 만든다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/hot012-1214`, 가지 `feature/HOT-012-edge-adapters`, 기준 `origin/develop` `f30ca04da`(2026-12-12).
- **결정**: 새 정본은 ADR-0456이다. 바탕은 ADR-0234(함수를 거쳐 쓴다)·0219(값과 차례)·0223 결정 9(S3 사본)·0232 결정 1(결과 파일). 값은 거기서 읽고 여기 옮기지 않는다.
- **등급**: 기능 표 F-09-9는 B지만 장부 범위에 A등급 대상(대기 순번)이 있어 새 A 묶음이다(`Batch-Grade: A`, ADR-0381). 차례는 계획 → 시험 → 시험 리뷰 → 구현 → **구현 리뷰** → 기록이다.
- **목표 등급**: T1(흉내 서버)과 T3(권한 설계). 실제 AWS는 T4로 미실행이다.
- **말 풀이**: **KVS**는 엣지 저장소(CloudFront KeyValueStore)다. **ETag**는 저장소가 바뀔 때마다 바뀌는 판 표시이고, **조건 쓰기**는 그 판일 때만 쓰라는 요청이다. **별칭**은 함수의 특정 판을 가리키는 이름이다.

## 감독에게

1. **[소유자 확인 필요] 세 번째 패키지 `@aws-sdk/signature-v4a` 3.1138.0.** 저장소 호출의 서명 구현이 허락받은 두 패키지에 들어 있지 않다(ADR-0456 맥락·결정 8). ADR-0234 결정 4도 '서명 모듈'을 함께 적었지만, 2026-12-14 허락에 이름이 없어 따로 확인을 받는다. 답이 없으면 구현은 이 패키지를 설치하지 않고 멈춘다. 시험 담당은 그 전에도 일할 수 있다. **답(2026-12-14): 소유자가 AWS SDK 패키지 셋을 모두 승인했다.**
2. **[알림] 계획 파일 이름.** `tools/ci/roles-check.mjs`는 `docs/review/plans/<Batch 값>.md`를 읽는다. 꼬리말이 `Batch: HOT-012-edge-adapters`라 파일 이름도 그에 맞췄다.
3. **[알림] 구현 리뷰가 하나 더 있다.** 시험·시험 리뷰·구현을 맡지 않은 새 세션이 `Review-Of: impl`로 한다.
4. **[추천 적용] 함수를 접두사마다 나눠 배포한다**(ADR-0456 결정 1). ADR-0234 결정 2의 '함수 하나가 두 접두사'를 좁힌 것이다. 되돌리려면 결정 1과 §2.1의 `scope`만 고친다.
5. **[알림] 이미 있던 어긋남을 함께 고친다.** `infra/modules/cloudfront-waf/edge-plan.json`의 `s3ListBucketPrefixes`가 옛 키(`queue/shuffle-results/` 등)다. 정본은 `docs/infra.md` §9 '대기열 파일 배포 설정'과 ADR-0232 결정 1·4다. 그대로면 아직 없는 결과 파일이 404가 아니라 403이 된다.

## 1. 범위

| # | 몫 | 지금 | 이 묶음 |
| --- | --- | --- | --- |
| 1 | 쓰기 함수 | 코드 없음 | 새 작업 공간 `services/edge-flag-writer`(`sale`·`mode` 두 범위) |
| 2 | queue-svc 어댑터 | `MemoryEdgeSaleFlags`뿐이고, 시작 파일이 `edge`를 넘기지 않아 `edgeSync`가 늘 없다 | `LambdaEdgeSaleFlags`와 시작 조립, 결과 지표 |
| 3 | 대기 상태 파일 사본 | 포트 `StateMirrorStore`를 앱 모듈이 받지 않는다. 지표 `queue_state_mirror_failures_total`은 정본에만 있고 코드에 없다 | 공용 S3 어댑터, 조립, 지표 |
| 4 | 셔플 결과 파일 | `ObjectStoreResultFiles`는 있고 포트 `ResultObjectStore`의 어댑터가 없다 | 같은 공용 어댑터, 조립 |
| 5 | 권한(T3) | 없음 | `infra/modules/edge-flag-writer`와 정적 검사, '감독에게' 5 |
| 6 | 경보 셋 | `docs/observability.md` §5에만 있고 규칙 파일이 없다 | `alerts/edge-flag.yaml`과 규칙 시험 |

**빼는 것과 맡을 곳**

- 실제 저장소·함수·버킷·IAM 적용, 함수 묶음(zip) 올리기, 엣지 함수 배포와 저장소 연결, 값이 퍼지는 시간(open-items 54번), CloudTrail 감시, Q-T56의 비용 비교: T4. 기록 때 Q-T56은 `docs/review/ledger-notes.md`에 '미검증'과 까닭을 적는다.
- `/_t/*`와 사전 검증 경로의 원본 요청 정책·시청자 응답 함수 배포(ADR-0249가 넘긴 것): T4.
- ops-svc가 `mode:entry`를 쓰는 어댑터(포트 `EntryModeStore`): 명령 6의 실제 연결 몫(F-02-6의 T4 목록)이다. 그 포트에는 읽기(`read`)도 있어 쓰기 전용 함수로는 모양이 맞지 않는다. 여기서는 함수가 받을 규칙까지만 만든다.
- `tools/edge/sync-kvs-keys.mjs`의 실제 호출: T4. 다만 이제 함수도 같은 저장소에 쓰므로 이 도구가 ETag 충돌로 실패할 수 있다(종료 코드 2, 다시 돌리면 된다). 충돌 때 다시 읽는 고침은 갈래 정리 목록 후보다.

## 2. 공개 인터페이스

시험 담당은 이 이름과 모양으로 시험을 먼저 쓰고, 구현 담당은 그대로 쓴다. 한도·마감 값은 ADR-0456 결정 3·5·9의 것을 시험에 글자로 적고 코드 상수를 가져오지 않는다.

### 2.1 `services/edge-flag-writer`

```ts
// src/handler.ts (시험은 이 파일만 가져온다)
export interface WriterDeps {
  clock?: { now(): number };
  /** 시험만: 흉내 저장소 호스트의 이름 풀기와 소켓 설정(SDK requestHandler 옵션) */
  requestHandler?: object;
  log?: (line: string) => void;          // 기본은 표준 출력 한 줄 JSON
  random?: () => number;
}
/** 환경 값이 틀리면 던진다(함수가 뜨지 않는다) */
export function createHandler(env: Record<string, string | undefined>, deps?: WriterDeps):
  (event: unknown, context?: { getRemainingTimeInMillis?(): number }) => Promise<EdgeWriteResponse>;
// src/lambda.ts (배포 진입점 lambda.handler. 읽히는 순간 환경 값을 확인한다)
export const handler = createHandler(process.env);

// src/domain/contract.ts (ADR-0456 결정 2)
export type EdgeWriteResponse =
  | { schema: 1; result: 'WRITTEN' | 'NEWER_STORED' }
  | { schema: 1; result: 'REJECTED'; reason: 'request' | 'key' | 'value' | 'expiry' | 'version_jump' }
  | { schema: 1; result: 'UNAVAILABLE'; reason: 'conflict' | 'timeout' | 'denied' | 'not_found' | 'quota' | 'error' };
```

- 환경 값: `PEAKET_EDGE_WRITER_SCOPE`(`sale`·`mode`), `PEAKET_EDGE_WRITER_KVS_ARN`(`arn:aws:cloudfront::<계정 12자리>:key-value-store/<ID>`), `PEAKET_EDGE_WRITER_KVS_ENDPOINT`(흉내 주소, `PEAKET_ENV`가 `local`·`ci`일 때만. 그 밖이면 던진다).
- 안쪽 나누기: `domain/rules.ts`(입력 확인과 '쓴다·지운다·그대로 둔다·더 큰 판·거절' 판정, 순수 함수), `domain/ports.ts`(저장소 포트와 `StoreConflict`·`StoreFailure`), `application/write-edge-flag.ts`(차례·충돌 다시 하기·마감), `adapters/cloudfront-kvs.ts`(SDK. `maxAttempts: 1`, `ignoreConfiguredEndpointUrls`, 서명 모듈 등록).
- SDK 오류 옮기기: `ConflictException`·HTTP 412 → 충돌(다시 하기), `AccessDeniedException` → `denied`, `ServiceQuotaExceededException`·HTTP 429 → `quota`, 저장소 자체의 `ResourceNotFoundException` → `not_found`, 마감 → `timeout`, 나머지 → `error`. **`GetKey`의 `ResourceNotFoundException`은 '값 없음'이다.**
- 로그 한 줄: `{"event":"edge_flag_write","scope","key","result","reason","attempts","ms"}`. 거절한 키는 글 대신 `(rejected)`로 적고, AWS 오류 글은 싣지 않는다.

### 2.2 queue-svc

```ts
// src/modules/sale/adapters/lambda-edge-sale-flags.ts (src/modules/sale/index.ts로 낸다)
export type EdgeWriterResult = 'written' | 'newer_stored' | 'rejected' | 'conflict' | 'timeout' | 'denied' | 'throttled' | 'bad_response' | 'error';
export class LambdaEdgeSaleFlags implements EdgeSaleFlags { put(entry: EdgeFlagEntry): Promise<EdgePutResult>; close(): void }
/** PEAKET_EDGE_WRITER_FUNCTION이 없으면 undefined. 꼴이 틀리면 PlatformConfigError */
export function edgeSaleFlagsFromEnv(env: Record<string, string | undefined>, o?: { onResult?: (r: EdgeWriterResult) => void }): LambdaEdgeSaleFlags | undefined;
```

- 환경 값: `PEAKET_EDGE_WRITER_FUNCTION`(별칭까지 붙은 함수 ARN. 별칭이 없거나 `$LATEST`면 시작 실패), `PEAKET_LAMBDA_ENDPOINT`(흉내 주소, `local`·`ci`만). 리전은 ARN에서 읽는다.
- 접두사가 `sale:`이 아니면 부르기 전에 `RangeError`(포트의 약속). `REJECTED`는 `EdgeFlagRejected`(§10), `UNAVAILABLE`·`FunctionError`·HTTP 오류·마감·읽을 수 없는 답은 모두 `EdgeFlagsUnavailable`이다. `throttled`는 HTTP 429(`TooManyRequestsException`)와 함수의 `quota`, `denied`는 HTTP 403과 함수의 `denied`, `bad_response`는 답의 모양이 다른 것과 `FunctionError`다.
- `start.ts`: 환경 값 확인은 **Redis에 잇기 전**에 한다(듣기 시작한 뒤 던지지 않게). 있으면 `ApplySaleChange`에 `edge`로 넘기고 지금의 '저장소가 없다' 경고를 내지 않는다. 멈춤 스위치·지표·`edgeSync.start()`는 지금 코드 그대로다. 결과는 `queue_edge_writer_calls_total{result}`로 세고, 아홉 값을 0으로 먼저 만든다. 종료 때 `close()`를 부른다.
- `AppModule.register`의 `state`에 `mirrorStore`·`mirrorSignals`를 더해 `StateModule`에 넘긴다. 실패 지표 `queue_state_mirror_failures_total`은 버킷이 없어도 만들어 둔다.

### 2.3 `packages/platform`

```ts
// src/public-object-store.ts (src/index.ts로 낸다)
export interface PublicObjectPut { key: string; body: string; contentType: string; cacheControl: string; expiresAtMs?: number }
export class PublicObjectStoreError extends Error { readonly reason: 'timeout' | 'denied' | 'throttled' | 'error' }
export interface PublicObjectStore { put(i: PublicObjectPut): Promise<void>; close(): void }
export function s3PublicObjectStore(o: { bucket: string; keyPattern: RegExp; deadlineMs: number; maxAttempts: number; maxSockets?: number; region?: string; endpoint?: string }): PublicObjectStore;
/** PEAKET_QUEUE_FILES_BUCKET이 없으면 undefined */
export function queueFilesStoreFromEnv(env: Record<string, string | undefined>, o: { keyPattern: RegExp; deadlineMs: number; maxAttempts: number; maxSockets?: number }): PublicObjectStore | undefined;
```

- 흉내 주소 `PEAKET_QUEUE_FILES_S3_ENDPOINT`는 `local`·`ci`만 받는다. 마감은 시도 전부를 덮는다(소켓을 기다린 시간도 든다). 키 확인은 요청 전에 한다.
- queue-svc의 키 꼴은 `mirrorKeyOf`, admission-ctrl은 `resultObjectKey`가 만드는 것만이다. admission-ctrl은 동시 쓰기 64개에 맞춰 `maxSockets`를 64로 준다(SDK 기본 50이면 마감 안에서 줄을 선다).
- admission-ctrl `start.ts`: 버킷이 있으면 `ObjectStoreResultFiles`, 없으면 지금처럼 `LocalResultFiles`와 `PEAKET_BATCH_RESULT_DIR`(둘 다 없으면 지금과 같은 시작 실패, 오류 글에 버킷 환경 값 이름을 더한다). `PEAKET_ENV`가 `local`·`ci`·`demo` 밖인데 버킷 없이 폴더만 있으면 경고를 한 줄 남긴다. 파드의 폴더에 쓴 결과는 팬이 받을 수 없기 때문이다. 그림자(`PEAKET_ADMISSION_SHADOW=1`)는 S3 클라이언트를 만들지 않는다.

### 2.4 권한·경보

- `infra/modules/edge-flag-writer/`: `writer-plan.json`(원천), `main.tf`·`variables.tf`·`outputs.tf`·`versions.tf`. 모양은 `infra/modules/db-secrets`를 따른다(계획 JSON을 읽고, 함수 묶음 버킷이 비면 함수를 만들지 않는다). 권한 목록은 ADR-0456 결정 6이다.
  - `writer-plan.json` 칸: `functions[]`(`name`·`scope`·`alias`·`runtime`·`handler`·`timeoutSeconds`·`memoryMb`·`reservedConcurrency`), `iam.writer`(동작 목록), `iam.callers[]`(`workload`·`function`·`actions`), `iam.queueFiles[]`(`workload`·`actions`·`keyPatterns`).
  - 출력은 정책 문서(JSON)다. 워크로드 역할에 붙이는 일은 스택 몫이다(kms 모듈과 같다).
- `tools/ci/platform-security.mjs`에 `checkEdgeWriter(root)`를 더하고 `all`에 넣는다. `.github/workflows/iac-check.yml`의 모듈 목록에도 넣는다.
- `deploy/platform/observability/alerts/edge-flag.yaml`: 이름·식·등급은 `docs/observability.md` §5 '엣지 매진 표시 신호', `kind`도 그 줄이다. `runbook_url`은 `docs/runbooks/F-09-4-rotation-and-edge.md`, `dashboard_url`은 `/d/peaket-svc-queue-svc`다. 회차 ID는 라벨에 없다.

## 3. 흉내 서버

실제 AWS에 닿는 시험은 없다. 자격 증명은 `test`·`test`다.

- **흉내 KVS**(`services/edge-flag-writer/test/fake-kvs.ts`, `node:http`): 경로 `/key-value-stores/{ARN}`·`/key-value-stores/{ARN}/keys/{Key}`의 GET·PUT·DELETE. 쓰기마다 ETag가 바뀌고 `If-Match`가 다르면 409 `ConflictException`(오류 이름은 머리 `x-amzn-errortype`), 없는 키는 404 `ResourceNotFoundException`이다. 손잡이: 다음 응답 잡아 두기, 특정 동작에서 끼어들기, 오류 코드·지연 넣기, 받은 요청(메서드·키·머리) 기록.
  - SDK는 주소를 바꿔도 호스트 앞에 계정 번호를 붙인다. 시험은 `requestHandler: { httpAgent: new http.Agent({ lookup }) }`로 모든 이름을 127.0.0.1로 푼다. 운영체제의 `*.localhost` 풀기에 기대지 않는다.
- **흉내 Lambda**(`services/queue-svc/test/fake-lambda.ts`, `node:http`): `POST /2015-03-31/functions/{ARN}/invocations`를 받아 `createHandler`로 만든 **실제 함수 코드**를 부른다. 손잡이: 지연, HTTP 403·429·500, 머리 `X-Amz-Function-Error`, 깨진 본문.
  - 함수 원본은 상대 경로로 가져오고, `services/queue-svc/package.json`의 `devDependencies`에 `@peaket/edge-flag-writer: workspace:*`를 적어 바뀐 범위 고르기가 잡게 한다.
- **S3**: 머리·바이트는 moto(`motoserver/moto:5.2.5`, 저장소가 이미 쓰는 판)로, 무응답·503은 `node:http`로 본다. 쓰는 동작은 단순 PUT·GET뿐이다.

## 4. 시험

시험 이름은 아래 ID와 번호로 시작한다. '단위'는 Docker 없이 돈다.

| ID | 파일 | 단언 |
| --- | --- | --- |
| Q-T71 ① | queue `test/edge-writer.test.ts` | 매진 사건 하나 → 흉내 KVS의 `sale:{E}`가 세 칸 JSON. 그 값을 엣지 진입 함수(`edge/entry-viewer-request.js`를 `vm`으로 돌림)에 주면 410. 저장소 요청 순서가 ETag 읽기 → 키 읽기 → PUT이고, PUT의 `If-Match`가 읽은 값, `Authorization`이 `AWS4-ECDSA-P256-SHA256`으로 시작한다 |
| Q-T71 ② | writer `test/write-edge-flag.test.ts` | 저장 판 5에 4 → `NEWER_STORED`·PUT 0, 5와 같은 값 → `WRITTEN`·PUT 0, 5와 다른 값 → PUT 1, 6 → PUT 1. `[ASVS v5.0.0-15.4.2]` |
| Q-T71 ② | queue `test/edge-writer.test.ts` | 판 5(켬)의 호출을 흉내 Lambda가 붙잡아 부른 쪽이 마감으로 포기 → 판 6(끔)을 쓴다 → 붙잡은 호출을 놓아준다 → 저장 값은 판 6 그대로 |
| Q-T71 ③ | writer `test/write-edge-flag.test.ts` | 키를 읽은 뒤 다른 회차 쓰기를 1번·3번 끼우면 성공하고 PUT은 2번·4번. 4번 끼우면 `UNAVAILABLE`·`conflict`이고 PUT 4번. 같은 회차의 더 큰 판이 끼면 `NEWER_STORED`이고 그 값이 남는다. 키를 먼저 읽는 틀린 구현이면 빨강이 되게, 끼우는 때를 'ETag 읽기와 키 읽기 사이'와 '키 읽기와 PUT 사이' 둘로 둔다. `[ASVS v5.0.0-15.4.2]` |
| Q-T71 ④ | writer `test/rules.test.ts` | 거절마다 까닭과 저장소 요청 0(증가 폭은 PUT 0). 키: `arr:cur`·`arr:key:k1`·`fv:cur`·`mode:entry`·`sale:`·65자·`sale:a/b`·`Sale:a`. 값: 칸이 모자람·남음, `version` 0·1.5·2^53, `soldOut` 글자. 만료: 400일 정각 통과·+1ms 거절. 증가 폭: +10,000 통과·+10,001 거절, 저장 값 없음 1,000,000 통과·+1 거절, 저장 값이 깨졌으면 없음과 같다. `mode` 범위: `mode:entry` 통과, `sale:a` 거절, 켤 때의 만료가 지금과 같으면 거절·상한 정각 통과·+1ms 거절. `[ASVS v5.0.0-13.3.2]` |
| Q-T71 ⑤ | writer `test/write-edge-flag.test.ts` | 저장 값·받은 값 둘 다 만료 → DELETE 1·키 없음. 저장 값만, 받은 값만 만료 → DELETE 0. 저장 값 없음·받은 값 만료 → 쓰기 0·`WRITTEN`. 저장 판이 더 크면 만료돼도 지우지 않는다 |
| Q-T71 ⑥ | queue `test/edge-writer.test.ts` | 무응답은 1.9초 안팎(2.0초 전)에, 나머지는 바로 `EdgeFlagsUnavailable`. 까닭마다 `result` 하나가 1 늘고 흉내 Lambda 호출은 1번이다. 경우: 무응답, 403, 429, 500, 함수 오류 머리, JSON 아님, 모르는 `result`, 함수의 `REJECTED`·`UNAVAILABLE` 여섯 까닭. 매진 사건이면 판매 상태(`notice`)는 쓰인다. `[ASVS v5.0.0-16.5.2]` |
| Q-T71 ⑥ | writer `test/write-edge-flag.test.ts` | 저장소 무응답 → 1.5초 안팎에 `timeout`, 남은 실행 시간이 더 짧으면 그보다 먼저. 403 `denied`, 402·429 `quota`, 500 `error`(요청 1번, SDK 재시도 없음), 저장소 404 `not_found` |
| Q-T71 ⑦ | queue `test/edge-writer-config.test.ts` | 값 없음·빈칸 → `undefined`. 별칭 없음·`$LATEST`·다른 서비스 ARN → `PlatformConfigError`. 흉내 주소는 `local`·`ci` 통과, `demo`·`staging`·`prod`·없음은 실패. `AWS_ENDPOINT_URL`을 따르지 않는다. 함수 쪽도 범위·ARN·흉내 주소를 같은 꼴로 본다(writer `test/handler-config.test.ts`) |
| Q-T71 ⑦ | queue `test-int/start-edge-writer.int.test.ts` | 실제 `start()`를 Valkey·Kafka와 흉내 Lambda로 띄워 `EventSaleChanged`(매진)를 넣으면 흉내 KVS에 값이 생기고 `/metrics`의 `written`이 1이다. 시작 조립이 `edge`를 넘기지 않는 지금 코드에서 빨강이다 |
| Q-T71 ⑧ | `tools/ci/edge-flag-writer.test.mjs` | 계획 JSON과 HCL: 함수 역할의 저장소 동작이 정확히 넷이고 자원이 저장소 ARN 변수 하나, queue-svc는 `lambda:InvokeFunction` 하나이고 자원이 `…-sale:live`로 끝난다, 어느 정책에도 `*` 동작·`ListKeys`·`UpdateKeys`가 없다, 파일 버킷은 `s3:PutObject`만이고 접두사가 정본과 같다, 예약 동시성·제한 시간이 정본 값이다. 칸 하나씩 망가뜨린 사본에서 `checkEdgeWriter`가 오류를 낸다. `[ASVS v5.0.0-13.3.2]` |
| Q-T71 ⑨ | writer `test/write-edge-flag.test.ts`, queue `test/edge-writer.test.ts` | 흉내 서버의 오류 글에 표식을 넣고 `arr:key:k9`를 보내, 함수 로그·queue-svc 경고·오류 글 어디에도 표식과 그 키 글이 없다. `[ASVS v5.0.0-13.3.2]` |
| Q-T71 ⑩ | queue `test/edge-sale-flags-cases.ts`(공용 사례), `test/edge-writer.test.ts` | 지금 `edge-sale-flags.test.ts`의 Q-T63 ①~⑤ 사례를 저장소를 받는 함수로 빼고 대역과 실제 어댑터(흉내 Lambda·KVS) 둘로 돈다. 대역만 가진 손잡이(`gate`·`failWith`)는 흉내 서버 손잡이로 바꿔 준다. 옛 시험 이름은 그대로 둔다 |
| Q-T71 ⑪ | `deploy/platform/observability/test/edge-flag.test.yaml`·`.test.mjs` | 세 규칙마다 55초 이어지다 풀리면 울리지 않고 1분을 넘기면 정한 등급으로 울린다. 값 0은 울리지 않는다. 미맞춤 둘은 `kind` cause·`dependency` edge-kvs, 앞선 회차는 `kind` cause이고 `dependency`가 없다. 입력 간격은 긁기 간격 5초다(`alert-check` 간격 규칙 ③). 규칙이 쓰는 지표 이름이 queue-svc 원본에 있다 |
| Q-T71 ⑪ | `tools/ci/alert-check.test.mjs` F0410P ③ | 이름·설명·단언의 수를 규칙 파일 21·묶음 41·경보 143·규칙 시험 파일 15로 고친다. 다른 가지가 먼저 합쳐지면 합칠 때 `node tools/ci/alert-check.mjs`가 찍는 수로 다시 맞춘다 |
| Q-T63 ⑦ | queue `test/edge-sale-flags.test.ts` | 장부가 'ID만'이다. 엇갈리는 차례·회차 밀림·일정 바뀜을 보는 기존 시험 넷(271·294·314·327줄)의 이름에 `Q-T63⑦` 표시를 더한다. 단언은 바꾸지 않는다 |
| Q-T72 ① | platform `test-int/public-object-store.int.test.ts` | moto에 올린 객체의 본문·`Content-Type`·`Cache-Control`이 그대로이고, `expiresAtMs`를 준 것만 `Expires`가 그 초다 |
| Q-T72 ①④ | admission `test-int/result-objects.int.test.ts` | `ObjectStoreResultFiles`로 4,096개를 moto에 올려 수와 표본 바이트를 본다. 하나를 끝내 실패시키면 던지고, 다시 쓰면 4,096개가 모두 있고 바이트가 같다 |
| Q-T72 ②③⑥ | platform `test/public-object-store.test.ts` | 무응답 → 준 마감(시험은 200ms·400ms 두 값)에 `timeout`. 503 두 번 뒤 200: 시도 3이면 성공·요청 3, 시도 1이면 `throttled`·요청 1. 403 → `denied`·요청 1. 소켓이 모자라 기다리는 PUT도 마감에 끝난다. 꼴 밖의 키·`..` → 요청 0으로 던진다. 오류 글에 AWS 오류 글이 없다. `[ASVS v5.0.0-16.5.2]` |
| Q-T72 ④ | admission `test/result-files.test.ts`(더함) | 실제 어댑터가 실패하면 `PublishBatchResults`가 게시 표시를 쓰지 않는다 |
| Q-T72 ⑤ | platform `test/public-object-store.test.ts`, admission `test/result-store-wiring.test.ts` | 환경 값 네 조합(버킷·폴더 있음·없음), 흉내 주소의 환경 다섯, 그림자에서 S3를 만들지 않음, 운영 환경에서 폴더만이면 경고. 조립은 `start.ts`에서 뺀 함수 `resultFilesFromEnv(env)`로 본다 |
| Q-T72 ⑤⑦ | queue `test/state-mirror-wiring.test.ts` | `AppModule`에 넘긴 `mirrorStore`로 `tick` 뒤 객체가 생기고, 실패하면 파일은 계속 나가며 `mirrorSignals.failed`가 불린다. 마감 2초·시도 1이 실제로 실린다(503이면 요청 1) |

- `tools/ci/platform-security.test.mjs`의 `s3ListBucketPrefixes` 두 줄(291·639줄)을 정본 값 `['queue/fallback/v1/queues/']`로 바꾼다('감독에게' 5).
- 마감은 실제 시계로 재되 위쪽은 넉넉히, 아래쪽은 '마감 전에는 끝나지 않았다'로 본다. 고정 대기로 순서를 만들지 않고 흉내 서버의 잡아 두기 손잡이로 만든다.
- **시험 커밋에 넣는 뼈대**: 새 작업 공간은 시험을 둘 자리가 없으므로 시험 담당이 `services/edge-flag-writer`의 `package.json`(AWS 패키지 없이), `tsconfig.json`·`tsconfig.build.json`·`vitest.config.mjs`(`services/freeze-calendar`와 같은 꼴)와 잠금 파일의 그 칸만 만든다. AWS 패키지는 구현 담당이 넣는다. 없는 모듈은 `beforeAll`의 동적 가져오기로 받아 시험마다 '모듈 없음'으로 빨강이 되게 한다(선례 `services/core-svc/test-int/image-store-s3.int.test.ts`).

## 5. 실패 상황과 동작

| 상황 | 동작 | 시험 |
| --- | --- | --- |
| 두 파드가 같은 회차를 겹쳐 쓴다 | ETag 충돌로 한쪽이 다시 읽고, 작은 판이면 물러난다 | Q-T71 ③ |
| 다른 회차끼리, 또는 배포 도구와 부딪친다 | 다시 읽어 쓴다. 다 부딪치면 실패로 세고 5초 [가정] 뒤 다시 맞춘다 | Q-T71 ③ |
| 부른 쪽은 포기했는데 함수는 썼다 | 다음 맞추기가 같은 판·같은 값이라 `WRITTEN` | Q-T71 ② |
| 옛 호출이 새 판 뒤에 도착한다 | 함수가 판을 보고 쓰지 않는다 | Q-T71 ② |
| 함수가 오래 쉬다 떠 늦다 | 마감으로 실패, 다음 맞추기는 떠 있는 함수가 받는다 | Q-T71 ⑥ |
| 권한 거절 | 저절로 풀리지 않는다. 모든 회차의 일이라 차단기가 열리고 미맞춤 경보가 울린다. `result`로 가른다 | Q-T71 ⑥⑪ |
| 입력 거절 | 그 회차만의 일이다. 차단기의 실패로 세지 않아 다른 회차는 그대로 써진다. 같은 값은 60초 [가정]에 한 번만 다시 보내고, 미맞춤 경보와 경고의 `reason`으로 드러난다 | Q-T71 ⑥⑫ |
| 판매 종료가 400일보다 멀다 | 만료를 한도 안으로 줄여 써서 거절되지 않는다 | Q-T71 ⑫ |
| 한 회차의 다시 맞추기가 예상 못 한 오류를 낸다 | 경고를 남기고 같은 주기에 다음 회차로 간다 | Q-T71 ⑫ |
| 운영자가 예약 동시성을 0으로 두었다 | 429 → `throttled`. 손으로 바꾼 값이 남는다 | Q-T71 ⑥ |
| 결과 파일 일부만 올라갔다 | 게시 표시를 쓰지 않아 순번이 나가지 않고, 같은 입력으로 전부 다시 쓴다 | Q-T72 ④ |
| 사본의 옛 PUT이 새 PUT 뒤에 이긴다 | 다음 주기가 덮는다. 그 사이는 평소 경로가 아닐 때만 보인다 | 시험 없음(S3의 성질, 다시 시도를 끈 것만 Q-T72 ③으로 본다) |

## 6. 손댈 파일

| 역할 | 파일 |
| --- | --- |
| 시험 | §4의 시험·흉내 서버 파일, `services/edge-flag-writer` 뼈대, `services/queue-svc/package.json`의 `devDependencies` 한 줄, `pnpm-lock.yaml`, 이 파일의 '실패 확인'·담당 표 |
| 구현 | `services/edge-flag-writer/src/**`·`package.json`, queue-svc `src/modules/sale/{adapters/lambda-edge-sale-flags.ts,index.ts,domain/edge.ts(주석)}`·`src/app.module.ts`·`src/start.ts`·`package.json`, admission-ctrl `src/start.ts`·`src/modules/batch/{index.ts,adapters/result-store-from-env.ts}`, platform `src/{public-object-store.ts,index.ts}`, `pnpm-lock.yaml`, `infra/modules/edge-flag-writer/**`·`infra/modules/cloudfront-waf/edge-plan.json`, `tools/ci/platform-security.mjs`, `.github/workflows/iac-check.yml`, `deploy/platform/observability/alerts/edge-flag.yaml`, `services/README.md` 한 줄, `.github/CODEOWNERS` 한 줄 |
| 리뷰 | 이 파일의 자기 절과 담당 표 |

- `deploy/workloads/{queue-svc,admission-ctrl}/values.yaml`에는 값을 넣지 않고 주석으로 이름만 적는다. 실제 ARN과 버킷은 배포할 때 정해진다.
- 패키지 설치는 `docs/devops.md` §4.4대로 한다. 설치 뒤 `pnpm why @smithy/signature-v4 --filter @peaket/edge-flag-writer`로 판이 하나인지 본다. 잠금 파일에는 지금 5.7.4와 5.7.5가 함께 있다. 둘로 갈리면 서명 등록이 듣지 않는다(§4.4의 그 줄). 이때 `overrides`로 풀지 말고 그 작업 공간에서 한 판으로 풀리는 `@aws-sdk/signature-v4-multi-region` 판을 잠금 파일에서 고른다.

## 7. 게이트

```bash
corepack pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@peaket/queue-svc^... --filter=@peaket/admission-ctrl^... --filter=@peaket/edge-flag-writer
pnpm exec turbo run typecheck test --filter=@peaket/edge-flag-writer --filter=@peaket/queue-svc --filter=@peaket/admission-ctrl --filter=@peaket/platform --filter=@peaket/bundle
pnpm --filter @peaket/queue-svc test:integration && pnpm --filter @peaket/admission-ctrl test:integration && pnpm --filter @peaket/platform test:integration
pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/trust-svc --filter=@peaket/purchase-svc   # 원본을 가져오는 쪽
pnpm lint
node tools/ci/platform-security.mjs all && node --test "tools/ci/*.test.mjs"
node tools/ci/alert-check.mjs && node --test deploy/platform/observability/test/edge-flag.test.mjs
terraform fmt -check -recursive infra   # terraform이 없으면 iac-check CI로 본다
PYTHONIOENCODING=utf-8 python tools/doc-check/check_all.py
node tools/ci/ledger.mjs --batch F-09-9
node tools/ci/roles-check.mjs --base origin/develop --head feature/HOT-012-edge-adapters
```

- platform을 바꾸면 모든 서비스가 닿는다. 무거운 통합 시험은 겹쳐 돌리지 않는다.
- ops-svc 통합 시험은 queue-svc·admission-ctrl 원본을 실제로 띄우므로 합치기 전에 돌리거나 CI로 본다.

## 8. 되돌리기와 위험

- **되돌리기**: 환경 값 둘(`PEAKET_EDGE_WRITER_FUNCTION`·`PEAKET_QUEUE_FILES_BUCKET`)이 없으면 지금과 똑같이 돈다. 그래서 합친 것만으로 동작이 바뀌는 환경은 없다. 켠 뒤 끄는 차례는 [런북](../../runbooks/F-09-4-rotation-and-edge.md) 6절이다. 켜진 `sale:` 값을 남긴 채 끄면 매진이 풀려도 엣지가 막는다.
- **첫 기동 지연**: 함수가 쉬다 뜨는 시간이 부르는 마감에 가깝다. 매진 뒤 첫 쓰기가 실패하면 켬이 5초 [가정] 늦고, 그동안 원본 410이 막는다. 온세일 전 미리 띄우기는 요금이 있어 T4에서 정한다.
- **실제 오류 이름**: ETag가 어긋날 때 실제 서비스가 `ValidationException`을 낼 가능성을 흉내 서버로는 확인할 수 없다. 그 경우 `error`로 끝나고 5초 뒤 다시 맞추므로 안전하지만, 충돌이 잦으면 늦어진다. T4에서 가장 먼저 본다.
- **읽기 일관성**: 저장소가 방금 쓴 값을 바로 돌려주는지는 문서에서 찾지 못했다. 옛 값과 새 ETag를 함께 읽으면 판 비교가 틀릴 수 있다. 60초 [가정] 다시 쓰기가 바로잡는다.
- **함수 역할의 읽기 범위**: 서명 키와 같은 저장소라 함수 코드가 바뀌면 키를 읽을 수 있다(ADR-0456 결정 6).

## 9. 기록 때 할 일

- `docs/BUILD_ORDER.md` HOT-012 줄과 F-09-9 행, Q-T56의 장부 메모, `node tools/ci/ledger.mjs`로 장부 다시 쓰기, `docs/PROGRESS.md`·R 번호(커밋 직전에 정한다). 미실행 T4 목록은 §1 '빼는 것'과 ADR-0456 '결과'다.

## 10. 구현 리뷰 지적의 답(2026-12-14, 계획)

감독 결정: IR-01은 이 묶음에서 고치고, IR-02·05·06은 값싸서 함께 고친다. IR-03·04·07은 `docs/lanes/lane3-cleanup.md`에 적었다. 정한 것의 정본은 ADR-0456 결정 10(IR-01)과 결정 9(IR-02)다. 차례는 시험 → 시험 리뷰 → 구현 → 구현 리뷰 다시 보기다.

### 10.1 인터페이스

- `sale/domain/edge.ts`(`index.ts`로 낸다):
  - `class EdgeFlagRejected extends Error { readonly reason: 'request' | 'key' | 'value' | 'expiry' | 'version_jump' | 'unknown' }`. `EdgeFlagsUnavailable`을 물려받지 않는다. 함수가 준 모르는 까닭의 글은 싣지 않고 `unknown`이다.
  - `edgeExpiryOf(untilMs: number, nowMs: number): number`. 판매 종료와 '지금 + 399일이 든 날의 0시(UTC)' 가운데 이른 쪽.
- `EdgeFlagSync`: 쓰기 직전에만 `edgeExpiryOf`를 쓴다. 기록(`Pending`)의 만료는 줄이지 않은 판매 종료다. 차단기에 `isFailure: (e) => !(e instanceof EdgeFlagRejected)`를 준다. 거절된 값은 켬·끔과 판 번호로 기억하고, `pre`·`current`·다시 맞추기 모두 60초(`EDGE_FLAG_RESYNC_MS`) 안에는 보내지 않는다. 보내지 않은 때는 실패로 세지도 경고하지도 않는다. 멈춤 스위치가 켜지면 이 기억도 버린다.
- 거절 경고 줄: `{ dep: 'edge-kvs', eventId, want, version, reason }`.
- `queueFilesStoreFromEnv`: 버킷 값이 `^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$`가 아니면 `PlatformConfigError`. 오류 글에는 환경 값의 이름만 적는다. `PublicObjectStoreError`의 상세는 HTTP 상태 → 소켓 오류 코드 → 오류의 종류 이름(`^[A-Z][A-Za-z]{2,60}$`이고 `Error`가 아닐 때) 차례로 하나다.
- `resultFilesFromEnv`는 `ResultFiles & { close(): void }`를 낸다(폴더·그림자의 `close`는 아무것도 하지 않는다). admission-ctrl `start.ts`의 종료 끝, Redis를 닫는 자리에서 부른다.
- `platform-security.mjs`: `mode` 함수의 예약 동시성 1을 견주고 낡은 주석을 지운다.

### 10.2 시험 담당이 쓸 시험

공용 사례(`test/edge-sale-flags-cases.ts`)는 대역과 실제 어댑터 둘로 돈다. 회차를 골라 거절하는 손잡이(예 `rejectFor(eventId, reason)`)를 두 무대에 더한다. 차단기를 보는 사례는 `breaker: 'default'`로 운영 값을 쓴다.

| 이름 | 단언 | 걸려야 하는 틀린 구현 |
| --- | --- | --- |
| `Q-T71⑫_한회차가거절돼도_다른회차의끔은그사건에서써진다` | 회차 B가 켜져 있다. 회차 A에 판 1~5를 차례로 내 다섯 번 모두 거절시킨다. 이어 B의 매진이 풀린 사건 하나를 처리하면 `tick` 없이 B의 값이 끔이다. 차단기 상태 지표는 0이다 | 거절을 실패로 세기(차단기가 열려 B를 부르지 않는다) |
| `Q-T71⑫_거절된같은값은60초에한번만보내고_새판은바로보낸다` | A가 거절된 뒤 같은 판의 사건과 `tick`을 5초마다 되풀이하면 59초까지 저장소를 부른 수가 1, 60초 뒤 2다. 그 사이 새 판이나 켬·끔이 바뀐 사건은 바로 1번 부른다. 거절을 풀면 60초 안에 써지고 미맞춤이 0이다 | 5초마다 보내기, `pre`와 `current`가 따로 보내기, 다시 보내지 않기, 새 판까지 막기 |
| `Q-T71⑫_거절은까닭과함께드러난다` | 거절된 끔은 미맞춤 `off`가 1이고 60초를 기다리는 동안에도 1이다. 경고에 `reason`이 있다. 실패 수와 경고 수는 실제로 부른 수와 같다 | 거절을 셈에서 빼기, 보내지 않은 때도 세기 |
| `Q-T71⑫_저장소장애는거절이섞여도차단기를연다` | B의 쓰기가 3번 실패하면 열린다. 그 앞에 거절 하나가 있어도 같다 | `isFailure`가 모든 오류를 빼기 |
| `Q-T71⑫_판매종료가400일보다먼회차도써지고_미맞춤이0이다` | 400일·500일·100년 뒤인 회차의 켬과 끔이 써지고 만료가 §10.1의 값이다. 함수 시계가 10초 늦어도 써진다. 같은 날 60초 넘게 지나 다시 쓰면 흉내 저장소의 PUT이 늘지 않고(실제 어댑터 쪽만 본다), 다음 날은 하루 늘어난 만료로 1번 쓴다. 한도 값과 같은 판매 종료는 그대로, 1ms 넘으면 줄어든다 | 400일로 자르기(늦은 시계에서 거절), 날로 자르지 않기(60초마다 PUT), 함수의 한도를 넓히기(`rules.test.ts`의 400일 + 1ms가 잡는다) |
| `Q-T71⑫_다시맞추기는한회차의예상못한오류에서멈추지않는다` | 판매 상태 읽기가 A에서만 `TypeError`를 던지면, 같은 `tick`에서 B가 써지고 경고가 1번이다 | 오류를 그대로 던져 그 주기를 끝내기 |
| `Q-T71 ⑥`(`edge-writer.test.ts`, 고침) | `REJECTED` 다섯 줄의 기대 오류를 `EdgeFlagRejected`와 그 `reason`으로 바꾸고, 모르는 까닭은 `unknown`이며 받은 글이 오류에 없는 줄을 더한다. `result`는 그대로 `rejected`다 | 옛 오류로 올리기, 받은 글을 싣기 |
| `Q-T72 ⑤ 버킷 값이 이름 꼴이 아니면 시작하지 않는다`(platform `public-object-store.test.ts`) | `s3://b1x`, ARN, `b1x/c`, 대문자, 2자, 64자, 점, 앞뒤 `-`가 `PlatformConfigError`이고 글에 환경 값 이름은 있고 값은 없다. `peaket-queue-files`는 된다 | 검사 없음, 값을 오류에 싣기 |
| `Q-T72 ② 자격 증명이 없으면 그 종류 이름이 남는다`(같은 파일) | 자격 증명 환경 값을 비우고 인스턴스 메타데이터를 끈 채 쓰면 요청 0, `reason`은 `error`, 글에 `CredentialsProviderError`가 있고 SDK의 글은 없다 | 종류를 버리기, `err.message`를 싣기 |
| `Q-T71 ⑧`(`tools/ci/edge-flag-writer.test.mjs`) | 계획의 `mode` 예약 동시성이 1이고, 5로 바꾼 사본을 검사기가 막는다 | `sale`만 견주기 |
| `Q-T72 ⑤ 종료하면 S3 연결이 남지 않는다`(admission `test-int/start-result-files.int.test.ts`) | 결과 파일을 쓴 뒤 `close()`가 끝나면 2초 안에 흉내 S3에 열린 연결이 0이다. 종료 앞에 1개 이상인 것을 먼저 본다 | 닫지 않기 |

- `Q-T71 ⑫`는 정본 시험 표(`docs/features/queue-admission.md` §11)에 더했다. 시험이 생길 때까지 장부에는 'ID만'으로 남는다.
- 남는 위험: 한 회차의 값에서만 함수가 던지는 결함(`bad_response`)은 저장소 장애와 가르지 못해 그대로 차단기의 실패다.

## 실패 확인

- 계획 때 기준 트리에서 확인한 것: `services/edge-flag-writer`와 `lambda-edge-sale-flags`·`public-object-store`가 없고, queue-svc `start.ts`는 `ApplySaleChange`에 `edge`를 넘기지 않으며, `queue_state_mirror_failures_total`을 만드는 코드와 `edge_flag_` 경보 규칙이 0건이다. `node tools/ci/ledger.mjs --batch F-09-9`는 Q-T71 ①~⑪·Q-T72 ①~⑦이 빈칸이다.
- **시험 담당이 돌린 것(2026-12-14, 기준 트리, 구현 없음)**. 새 시험은 모두 빨강이고, 파일을 못 읽어서가 아니라 시험마다 실패한다.

  | 명령(작업 공간 폴더에서 `vitest run …`, 뿌리에서 `node --test …`) | 실패/전체 | 까닭 |
  | --- | --- | --- |
  | edge-flag-writer 전체 | 153/153 | `src/handler.ts`·`src/lambda.ts`가 없다(Q-T71 ②③④⑤⑥⑦⑨) |
  | queue-svc `test/edge-writer.test.ts` | 61/61 | `sale/index.ts`가 `edgeSaleFlagsFromEnv`를 내놓지 않는다(①②⑥⑨⑩) |
  | queue-svc `test/edge-writer-config.test.ts` | 24/24 | 21개는 같은 까닭. 시작 함수 셋은 환경 값을 보지 않고 Redis에 잇다가 2초 안에 던지지 않는다(⑦, Q-T72 ⑤) |
  | queue-svc `test/state-mirror-wiring.test.ts` | 2/2 | 공용 패키지가 `queueFilesStoreFromEnv`를 내놓지 않는다(Q-T72 ①⑤⑦) |
  | admission-ctrl `test/result-files.test.ts`·`test/result-store-wiring.test.ts` | 3/8·21/21 | `batch/index.ts`가 `resultFilesFromEnv`를 내놓지 않는다(Q-T72 ②④⑤). 앞의 다섯은 있던 시험이다 |
  | platform `test/public-object-store.test.ts` | 28/28 | `src/index.ts`가 공개 파일 쓰기를 내놓지 않는다(Q-T72 ①②③⑤⑥) |
  | `tools/ci/edge-flag-writer.test.mjs` | 36/36 | `writer-plan.json`·HCL·작업 공간의 `package.json`·AWS 패키지가 없고 iac-check에 모듈이 없다(Q-T71 ⑧) |
  | `tools/ci/platform-security.test.mjs` | 1/56 | `edge-plan.json`의 결과 접두사가 옛 키다('감독에게' 5) |
  | `deploy/platform/observability/test/edge-flag.test.mjs` | 3/3 | `alerts/edge-flag.yaml`이 없다(Q-T71 ⑪) |

- **있던 시험**: queue-svc 767/768, admission-ctrl 453/453, `tools/ci/f09-4-t3.test.mjs`까지 통과한다. 개발 PC의 메모리가 모자라 시간 초과가 났다: queue-svc `test/reassess-cap.test.ts` 1개(다시 돌려 11/11), platform은 있던 시험 가운데 19~23개(오류 글은 모두 시간 초과와 그 여파다). platform은 원본을 바꾸지 않고 시험 파일만 더했으나, 조용한 기계나 CI에서 전체를 한 번 더 본다.
- **시험이 통과할 수 있는지**: 임시 구현을 넣어 위 시험이 모두 통과하는 것을 보고 지웠다(커밋에 없다). 이어서 틀린 구현도 넣어 빨강을 봤다. 함수 11개(키 먼저 읽기, 다시 쓰기 2번·4번, 증가 폭 +1, 마감 1.9초, 판을 글자로 견주기, 저장 값이 만료가 꼭 지금인 경우 등), 어댑터 6개(마감 4초·1.5초, 함수 오류 머리 무시, 결과를 기다리지 않는 호출, 리전, 키 글을 오류에 싣기), S3 쓰기 4개, 결과 파일 3개(소켓 50, 마감 2초, 시도 1), 경보 4개다.
- **임시 구현이 흉내 낸 것**: 세 AWS 패키지(소유자 승인 2026-12-14, 구현 담당이 넣는다)가 아직 없어 함수와 queue-svc 어댑터의 임시 구현은 `node:http`로 썼다. 그래서 Q-T71 ①의 서명 머리(`AWS4-ECDSA-P256-SHA256`), SDK가 호스트 앞에 붙이는 계정 번호, SDK 재시도 끄기, `AWS_ENDPOINT_URL` 무시는 실제 SDK로 확인하지 못했다. S3 쪽은 이미 있는 `@aws-sdk/client-s3`로 확인했다.
- **Q-T63 ⑦**: 이미 있는 동작이라 기준 트리에서 통과한다. 시험 넷의 이름에 `Q-T63⑦`을 더했고 단언 79개와 시험 22개는 그대로다. 사례 18개는 `test/edge-sale-flags-cases.ts`로 옮겼다.
- **Docker가 드는 시험(2026-12-14, 기준 트리, 파일 하나씩)**: 모두 빨강이다.

  | 파일 | 실패/전체 | 까닭 |
  | --- | --- | --- |
  | platform `test-int/public-object-store.int.test.ts` | 1/1 | `s3PublicObjectStore`가 없다 |
  | admission-ctrl `test-int/result-objects.int.test.ts` | 1/1 | `resultFilesFromEnv`가 없다 |
  | admission-ctrl `test-int/start-result-files.int.test.ts` | 1/1 | 버킷만 준 `start()`가 `PEAKET_BATCH_RESULT_DIR`가 없다고 던진다 |
  | queue-svc `test-int/start-edge-writer.int.test.ts` | 4/4 | 함수 모듈이 없음, 지표가 없음, 사본 PUT이 30초 안에 오지 않음(둘) |

  임시 구현을 넣고 돌리면 넷과 경보 규칙 시험이 모두 통과한다. 이때 moto 버킷 만들기가 400이던 시험 결함 하나를 고쳤다. 고른 저장소를 버리는 `start.ts`(RV-06)는 `start-result-files`가 파일 0개로 잡았다. `start-result-files`는 처음에 준비 단계에서 던져 '건너뜀'으로 세어졌기에 시험 안에서 실패하게 옮겼고, 옮긴 뒤에는 타입 검사만 했다(Docker 자리 대기).
- **구현 전 마지막 확인(구현 담당, 2026-12-14, 제품 코드를 바꾸기 전 트리 `23259c61b`)**: `services/admission-ctrl`에서 `vitest run --config vitest.integration.config.mjs test-int/start-result-files.int.test.ts` → **실패 1/1**(건너뜀 아님). 까닭은 시작 함수가 던진 `PEAKET_BATCH_RESULT_DIR가 없다(…)`다. 시험 리뷰 '고정 조건'이 적은 모양과 같아 구현을 시작했다.
- **작업 공간 뼈대는 일부만 있다**: `services/edge-flag-writer`에 `tsconfig*.json`·`vitest.config.mjs`·`test/`만 두었다. `tsconfig.json`은 설치 전에도 queue-svc 시험이 읽을 수 있게 공용 설정을 상대 경로로 잇는다. `package.json`, 잠금 파일의 그 칸, queue-svc `devDependencies`의 `@peaket/edge-flag-writer`는 구현 담당이 첫 구현 커밋에서 넣는다. 빠뜨리면 `tools/ci/edge-flag-writer.test.mjs`가 빨강이다(RV-07). 그 전에는 pnpm·turbo·CI가 이 시험을 돌리지 않는다. 위 결과는 `services/freeze-calendar`의 `node_modules`를 로컬에서 이어 돌린 것이다. 구현 담당이 `"type": "module"`인 `package.json`을 먼저 넣는다.
- **계획에 없어 시험이 정한 모양**(시험 리뷰가 본다):
  - `resultFilesFromEnv(env, warn: (message: string) => void): ResultFiles`. `warn`은 꼭 받는다(RV-06). 그림자면 환경 값과 상관없이 S3를 쓰지 않는 것을 돌려주고 던지지 않는다.
  - 함수의 `not_found`와 HTTP 404는 `error`로 센다(아홉 결과에 자리가 없다).
  - 저장 값과 같은 만료된 값을 다시 받으면 '같으면 쓰지 않는다'보다 '둘 다 만료면 지운다'가 먼저다(`docs/infra.md` §4.1 '만료된 값을 다시 받을 때 지운다'). 만료는 `expireAtMs <= 지금`이다(엣지 함수·맞추기와 같다).
  - 정책 문장은 HCL에 `Action = …` 바로 다음 줄에 `Resource = …`를 쓰고, 자원 식을 지역 값으로 빼지 않는다. 저장소는 `local.plan.iam.writer`와 `var.<이름>`, 부르기는 `<c>.actions`와 `aws_lambda_alias.<이름>[<c>.function].arn`(또는 `…:function:${<c>.function}:${….alias}`), 파일 버킷은 `<r>.actions`와 `[for p in <r>.keyPatterns : "${var.<버킷 ARN>}/${p}"]`다.
  - 사본의 마감 2초·시도 1은 시작 파일에만 있어 단위 시험으로 볼 수 없다. `start-edge-writer.int.test.ts`가 본다.
  - `checkEdgeWriter`는 계획 파일이 없을 때 던지지 않고 '막음'으로 남겨야 한다. 던지면 끝 코드가 2가 되어 있던 시험 'HCL에 계획 리소스가 빠지면 막는다'가 깨진다.

- **시험 리뷰 반영(2026-12-14)**: RV-01~RV-10을 모두 고쳤고 동의하지 않는 지적은 없다. 리뷰가 적은 틀린 구현을 임시 구현에 넣어 모두 빨강이 되는 것을 봤다.

  | 지적 | 고친 곳 | 넣어 본 틀린 구현 → 실패 수 |
  | --- | --- | --- |
  | RV-01 | `rules.test.ts` 끔 사례 셋(지금, − 1ms, 1분 전) | 켬·끔을 가리지 않고 만료 거절 → 3 |
  | RV-02 | 새 `lambda.test.ts` 5개 | 파일 없음 → 5, 환경 값 안 넘김 → 3, 다른 이름 → 1 |
  | RV-03 | `tools/ci/edge-flag-writer.test.mjs` 자원 시험 하나와 음성 사본 셋, 별표 검사를 모든 `.tf`로 | 부르는 자원 별표·별칭 없음·버킷 전체, 검사기가 자원을 보지 않음 → 모두 빨강 |
  | RV-04 | `write-edge-flag.test.ts` 둘째 바퀴 PUT 무응답 | 시도마다 1.5초를 새로 셈 → 1 |
  | RV-05 | 부르기 전에 건 2.0초(함수는 1.9초) 타이머와 경주. S3는 위쪽을 2초 늘리고 요청 수로 가름 | 어댑터 마감 2.0초 → 1, 함수 마감 1.9초 → 5 |
  | RV-06 | `result-store-wiring.test.ts` 소스 경계 하나, 새 `test-int/start-result-files.int.test.ts` | 고른 것을 버림 → 1, `warn` 안 넘김 → 1 |
  | RV-07 | `tools/ci/edge-flag-writer.test.mjs` 둘(명령·의존·잠금 파일, AWS 패키지 판과 자리) | 사본에서 `test`·`typecheck`·`devDependencies`·잠금 칸 빠짐, 범위 판, 다른 자리 → 모두 빨강. 바른 사본은 통과 |
  | RV-08 | `rules.test.ts` 저장 값 다섯 줄 | `JSON.parse` 뒤 바로 `.version` → 3 |
  | RV-09 | `writer-plan.json`을 지운 음성 사본 | 파일이 없으면 건너뜀 → 1 |
  | RV-10 | 알아볼 수 있는 시험 자격 증명과 `Signature=`·`AWS4-` 찾기 | 함수 로그·어댑터 오류·S3 오류에 싣기 → 1·4·1 |

- **시험 이의 반영(2026-12-14, 시험 담당)**: 아래 '시험 이의'의 감독 결정 표대로 셋을 고쳤다. TO-1은 `kind`·`dependency`, TO-2는 입력 간격과 55초, TO-3은 F0410P ③의 수다. promtool 시험은 묶는 라벨에 `dependency`를 더해 `edge_flag_ahead`에 그 라벨이 붙어도 잡는다.

  | 규칙 파일 | 결과 |
  | --- | --- |
  | 없음(이 커밋) | `edge-flag.test.mjs` 0/3, `alert-check.test.mjs` 5 통과·8 실패. 여덟은 모두 저장소 전체를 검사하는 시험이고, 규칙 파일이 없어 `alert-check`가 막는다. 규칙 파일이 들어오면 풀린다 |
  | 로컬 초안에서 두 경보의 `kind`만 바꾼 임시 파일 | `edge-flag.test.mjs` 3/3(promtool 포함), `alert-check.test.mjs` 13/13, `alert-check`는 '규칙 파일 21개(묶음 41개, 경보 143개)·규칙 시험 파일 15개 통과' |
  | `for` 30초 / 2분 | 모양 시험과 시계열 시험이 실패. 시계열 묶음 일곱 가운데 6 / 3 실패 |
  | 미맞춤 둘에 `dependency` 없음 / `kind`가 옛 값 / `edge_flag_ahead`에 `dependency` 있음 / 켬 미맞춤이 SEV2 | 모양 시험과 시계열 시험이 실패. 시계열 묶음 2 / 2 / 1 / 1 실패 |
  | 항상 울림(`>= 0`) / 문턱이 높아 안 울림(`> 5`) / `want` 끔·켬이 뒤바뀜 | 시계열 시험이 실패. 묶음 7 / 3 / 2 실패 |

  임시 규칙 파일은 지웠다.

- **구현 리뷰 지적의 시험(2026-12-14, 시험 담당, §10.2)**: 새 Q-T71 ⑫와 고친 Q-T71 ⑥, 더한 넷을 썼다. 이 가지에는 구현이 있어, 지금 구현에서 실패하는 것이 재현이다. 시간은 가짜 시계로 넘긴다.

  | 파일 | 지금 구현에서 실패/전체 | 임시 고침 |
  | --- | --- | --- |
  | queue-svc `test/edge-sale-flags.test.ts`·`test/edge-writer.test.ts` | 34/116. Q-T71 ⑫ 25개(대역·실제 어댑터 둘로 도는 사례 8개씩, 만료 표 8개, PUT 수 1개)와 Q-T71 ⑥의 거절 아홉 줄 | 116/116 |
  | platform `test/public-object-store.test.ts` | 13/45. 버킷 값 꼴 열둘, 자격 증명 없음 하나 | 45/45 |
  | `tools/ci/edge-flag-writer.test.mjs` | 1/37. `mode` 예약 동시성을 5로 바꾼 사본이 통과한다 | 37/37 |
  | admission-ctrl `test-int/start-result-files.int.test.ts`(Docker) | 1/2. 종료 뒤에도 연결 64개가 남는다 | 2/2 |

  - 지금 구현에서도 통과하는 새 시험은 '저장소 장애는 거절이 섞여도 차단기를 연다'(대역·어댑터 두 줄씩), 바른 버킷 이름 넷, 계획의 `mode` 값 1이다. 고침이 깨뜨리지 않는지를 보는 것이라, 아래 틀린 구현으로 실패를 봤다.
  - 회차 하나가 거절될 때의 재현: 회차 B의 켬 하나와 A의 거절 둘에서 차단기가 열려, A의 셋째 판부터 저장소를 부르지 않는다(부른 수 2, 기대 5).

  | 임시 고침에 넣어 본 틀린 구현 | 실패 |
  | --- | --- |
  | 거절을 실패로 셈 / `isFailure`가 모든 오류를 뺌 | 다른 회차의 끔 / 차단기를 연다 |
  | 거절 기억 없음(5초마다), 다시 맞추기는 기억을 안 봄, `pre`·`current`가 따로 기억, 다시 보내지 않음, 새 판까지 막음, 켬·끔 바뀜을 막음, 다시 거절돼도 시각을 안 늘림, 멈춤 스위치가 기억을 안 버림 | 모두 '60초에 한 번만' |
  | 거절을 셈에서 뺌, 보내지 않은 때도 셈, 경고에 까닭 없음 | 모두 '까닭과 함께 드러난다' |
  | 만료를 400일로 자름, 날로 자르지 않음, 올림, 기록에도 줄인 만료, 다시 맞추기는 안 줄임 | 앞의 셋은 만료 표와 먼 회차, 뒤의 둘은 '먼 회차를 다시 맞출 때도' |
  | 다시 맞추기가 던짐 / 경고 없이 삼킴 | '예상 못 한 오류에서 멈추지 않는다' |
  | 어댑터가 옛 오류 / 받은 글을 까닭으로 실음 | Q-T71 ⑥ |
  | 버킷 검사 없음, 값을 오류에 실음, 점·길이를 안 봄 / 종류 이름을 버림, SDK의 글을 실음 | Q-T72 ⑤ / Q-T72 ② |

  - 계획에 없어 시험이 정한 모양: `new EdgeFlagRejected(reason)`(`name`은 `EdgeFlagRejected`), 거절 경고는 §10.1의 다섯 칸만, 다시 맞추기의 예상 못 한 오류는 한 회차에 경고 한 번.
  - §10.2보다 더한 사례: 멈춤 스위치가 거절 기억을 버림, 같은 판의 켬·끔 바뀜, 맞추지 못한 기록은 줄이지 않은 판매 종료까지 남음(모두 §10.1의 글).
  - `start-result-files.int.test.ts`는 시험마다 서비스를 새로 띄운다(종료를 보는 시험이 앞 시험에 기대지 않게). 시작은 시험 안에서 하므로 던지면 건너뜀이 아니라 실패다. 흉내 S3는 쉬는 연결을 2분까지 스스로 끊지 않는다.
  - 바쁜 PC에서 실제 어댑터 쪽 'Q-T63④ Q-T63⑦ … 100회차'가 가끔 실패했다(넣은 틀린 구현과 상관없는 있던 시험). HTTP 왕복이 300번 가까워 기본 제한 5초에 걸린 것으로 추정한다(오류 글은 남기지 않았다). 조용할 때는 전체 888개에서 통과했다.
  - 임시 고침에서 전체: queue-svc 단위 888/888, admission-ctrl 단위 477/477, `platform-security.test.mjs`까지 93/93, 세 작업 공간의 타입 검사 통과.
  - 임시 고침과 틀린 구현은 모두 지웠다.

- **시험 리뷰 RV-13·RV-14 반영(2026-12-14, 시험 담당)**: 둘 다 받아들였다. 바꾼 시험 파일은 `services/queue-svc/test/edge-sale-flags-cases.ts` 하나다.

  | 지적 | 고친 것 | 본 것 |
  | --- | --- | --- |
  | RV-13 | '100회차' 사례에만 한도 30초와 '판정 값이 아니다'는 주석 | 회차 수 100과 단언은 그대로다 |
  | RV-14 | '예상 못 한 오류에서 멈추지 않는다'를 일정 읽기·판매 상태 읽기 두 줄로 나눔 | 판매 상태 읽기만 감싸고 일정 읽기의 오류를 던지는 구현 → 일정 줄만 실패(대역·실제 어댑터 하나씩, 2/118) |

  지금 구현에서 queue-svc의 두 파일은 **36/118 실패**다(앞의 34/116에 일정 줄 둘이 늘었다). 임시 고침에서는 118/118이고, 임시 고침은 지웠다. 나머지 세 파일은 바꾸지 않아 다시 돌리지 않았다(13·1·1). 모두 더하면 51개다.

## 시험 이의

**Q-T71 ⑪(경보 셋)을 멈췄다.** 고정한 시험을 통과하는 규칙 파일은 저장소의 경보 검사(`tools/ci/alert-check.mjs`, CI `tools-check`)를 통과할 수 없다. 규칙 파일 `deploy/platform/observability/alerts/edge-flag.yaml`은 이 가지에 넣지 않았다.

| # | 고정한 시험 | 부딪치는 것 |
| --- | --- | --- |
| 1 | `edge-flag.test.mjs`가 미맞춤 경보 둘의 `kind`를 `dependency`로 요구한다 | `docs/observability.md` §5 '경보 묶기와 억제'의 `kind` 목록(slo·cause·invariant·control·hygiene·legal·field·change·security·flow)에 `dependency`가 없다. 같은 문서 §5 '엣지 매진 표시 신호'는 '둘 다 `kind` dependency'라고 적어 정본끼리 어긋난다. 의존성이 원인인 다른 경보(`realtime-gw.yaml`)는 `kind: cause`에 `dependency` 라벨을 단다 |
| 2 | `edge-flag.test.yaml`의 입력 간격이 1초다 | 간격 규칙 ③은 입력을 긁기 간격(5초·15초)으로 두라고 하고, 예외를 '정확히 둘'로 `alert-check.test.mjs` V-T20 ③이 고정한다 |
| 3 | 규칙 파일과 규칙 시험 파일이 하나씩 는다 | `alert-check.test.mjs` F0410P ③이 규칙 파일 20·묶음 40·경보 140·시험 파일 14를 글자로 고정한다(더하면 21·41·143·15) |

- 2·3은 규칙 파일과 상관없이 시험 커밋만으로 이미 빨강이다. 기준 커밋 `23259c61b`에서 `alert-check`가 8건을 막는다.
- **추천**: 경보 둘을 `kind: cause`와 `dependency: edge-kvs`로 하고 §5 '엣지 매진 표시 신호'의 두 낱말을 고친다. 규칙 시험은 입력 5초(59초 대신 55초)로 바꾸고 F0410P ③의 수를 고친다. 시험·정본을 고치는 일이라 구현 담당이 하지 않는다.
- 고정한 시험 그대로 맞춘 규칙 파일 초안은 로컬 가지 `feature/HOT-012-edge-adapters-r5-alerts`에 커밋 하나로 두었다. 그 초안으로 `edge-flag.test.mjs` 3/3(promtool 포함)이 통과하고, `alert-check`는 1·2의 9건을 막는다.

**감독 결정(2026-12-14): 셋 모두 추천대로 받아들인다.** 계획 담당이 정본을 고쳤고, 아래는 시험 담당이 그대로 옮긴다.

| # | 정한 것 | 시험에서 고칠 곳 |
| --- | --- | --- |
| 1 | `docs/observability.md` §5: 미맞춤 둘은 `kind` cause, `dependency` edge-kvs. 앞선 회차는 그대로 `kind` cause | `edge-flag.test.mjs`의 `ALERTS` 둘을 `cause`로, `labels.dependency` 단언(둘은 `edge-kvs`, `edge_flag_ahead`는 없음)을 더한다. `edge-flag.test.yaml`의 기대 라벨 `kind="dependency"` 둘을 고친다(묶는 라벨에 `dependency`를 더해도 된다) |
| 2 | 입력 5초, 짧은 쪽은 55초 | `interval: 5s`. 짧은 쪽 값 `0x23 1x11 0x84`(2분 0초~2분 55초에 걸림), 긴 쪽 `0x23 3x35 0x60`(2분~4분 55초), 모두 0은 `0x120`. 평가 30초와 `eval_time`은 그대로다. 시험 이름과 머리 주석의 59초·1초도 고친다 |
| 3 | 수 21·41·143·15 | 위 §4의 F0410P ③ 줄 |

- 계획 담당이 로컬 초안의 규칙 파일과 시험 자료에 위 값을 넣은 사본으로 `alert-check`를 돌렸다: '규칙 파일 21개(묶음 41개, 경보 143개)·규칙 시험 파일 15개 통과'. promtool 합성 시계열 시험(`prom-rules test`)도 15개 파일이 모두 통과했다.
- 같은 문서의 본인확인 재확인 대체 판정 줄(§3 표)도 `kind` dependency라고 적혀 있어 함께 고쳤다(규칙 파일은 아직 없다).
- 시험을 고치면 시험 리뷰가 다시 보고 고정한 뒤, 구현 담당이 규칙 파일을 넣는다. 로컬 초안에서 바꿀 것은 두 경보의 `kind`뿐이다.
- 시험 리뷰 RV-11(런북의 '저장소·함수 없음' 안내, ADR-0456 결정 4의 지우기가 먼저)과 '시험 결과'의 구현이 고른 [가정] 값도 이 커밋이 정본에 적었다(ADR-0456 결정 4·5·7, 런북 6절).

## 시험 결과

구현 담당, 2026-12-14. 개발 PC(Windows, Node 24.18.0). 실제 AWS 호출·자원 생성·`terraform apply`는 하지 않았고 자격 증명은 시험 값뿐이다.

| 명령(작업 공간 폴더 또는 뿌리) | 결과 |
| --- | --- |
| `vitest run --maxWorkers=2` edge-flag-writer | 153/153 |
| 같은 명령 queue-svc | 855/855(파일 62) |
| 같은 명령 admission-ctrl | 477/477(파일 30) |
| 같은 명령 platform | 942 통과·1 건너뜀(Linux만 보는 있던 시험), 파일 82. 전에 시간 초과로 실패하던 있던 시험도 모두 통과해 기준 커밋과 견주지 않았다 |
| 같은 명령 bundle | 86/86 |
| `turbo run build typecheck --concurrency=2`(위 다섯과 ops-svc·trust-svc·purchase-svc) | 28/28 |
| `pnpm lint` | 통과 |
| `node --test tools/ci/edge-flag-writer.test.mjs tools/ci/platform-security.test.mjs` | 92/92 |
| `node tools/ci/platform-security.mjs all`, `check-codeowners.mjs`, `terraform fmt -check -recursive infra` | 통과 |
| `node --test`로 `tools/ci/*.test.mjs` 나머지 | 첫 실행 1,409 통과·2 건너뜀·9 실패. 아홉은 모두 `alert-check`를 부르는 시험이었고, 시험 이의를 고치고 규칙 파일을 넣은 뒤 그 시험이 든 파일(`alert-check`·`kyverno-scrape`)과 `edge-flag-writer`·`platform-security`를 함께 다시 돌려 108/108이다. `prom-rules` 5/5. `roles-check.test.mjs`는 바쁜 PC에서 25분 안에 끝나지 않아 멈췄다(**미확인**, 이 묶음은 그 도구를 고치지 않는다) |
| `python tools/doc-check/check_all.py` | 오류 0 |
| `node --test deploy/platform/observability/test/edge-flag.test.mjs`(promtool 포함), 같은 폴더 `local-alerts.test.mjs` | 3/3, 4/4 |
| `node tools/ci/alert-check.mjs` | 규칙 파일 21개(묶음 41개, 경보 143개)·규칙 시험 파일 15개 통과 |

통합 시험(파일 하나씩, `--maxWorkers=1`):

| 파일 | 결과 |
| --- | --- |
| platform `public-object-store` | 1/1 |
| admission-ctrl `result-objects` | 1/1(38번 가운데 37번 통과, 아래) |
| admission-ctrl `start-result-files` | 1/1 |
| queue-svc `start-edge-writer` | 4/4 |
| 시작 파일을 쓰는 있던 것: queue-svc `consumers` 4, `f021-queue-notice-control` 25, `f025-preview-waiting` 8, `start-control-sync` 2, admission-ctrl `f021-leader-control` 26, `f022-pg-switch-control` 17, `f025-preview-leader` 4 | 모두 통과 |

- **`result-objects`가 한 번 실패했다.** 첫 실행에서 다시 쓰기 도중 파일 하나가 까닭 `error`(시간 초과·403·503이 아님)로 끝났다. 그때 오류에는 상태가 없어 원인을 확인하지 못했다. 오류를 적는 줄만 더한 코드로 17번 더 돌려(둘을 겹쳐 돌린 여섯 번 포함) 다시 나지 않았다. 다음에 나면 알 수 있게 오류 글에 HTTP 상태나 소켓 오류 코드를 더했다. 시험을 다시 고정한 뒤 이 파일만 하나씩 20번 되풀이해 20번 모두 통과했다. **원인은 여전히 모른다**: 실패한 실행에는 상세가 없고 그 뒤로 나지 않았다.
- **실제 SDK로 확인한 것**: 저장소 요청 셋의 여러 리전용 서명 머리(`AWS4-ECDSA-P256-SHA256`), 호스트 앞의 계정 번호, SDK 재시도 끔, `AWS_ENDPOINT_URL`을 따르지 않음(저장소·Lambda·S3), 함수 별칭 ARN의 경로, 오류 이름 옮기기. 시험 리뷰 RV-12가 걱정한 여유 0.3초에서도 흔들리지 않았다.
- **확인하지 못한 것(T4)**: 서명을 실제 AWS가 받는지, 판 표시가 어긋날 때의 실제 오류 이름, 첫 기동 시간, 실제 IAM 평가.
- **패키지**: 셋 모두 게시 뒤 3일이 지났고(2026-10-28·10-28·09-22), Apache-2.0이며 설치 스크립트가 없다. 새 전이는 `@smithy/signature-v4a` 3.6.2(2026-08-15) 하나다. 잠금 파일 차이는 79줄 더하기뿐이고 지운 줄이 없다. `pnpm why @smithy/signature-v4 --filter @peaket/edge-flag-writer`는 5.7.5 한 판이다.
- **경고가 실제 로그로 나가는지**: 흉내 Redis와 폴더만 준 `start()`를 `PEAKET_ENV`가 `staging`일 때와 없을 때로 띄워, 서비스 로그에 `"level":"warn","dep":"queue-files"` 한 줄이 남는 것을 봤다(일회용 스크립트).
- **Terraform**: `terraform validate`는 AWS 제공자를 내려받아야 해 돌리지 않았다(iac-check CI가 본다). 리소스 자리를 지역 값으로 바꾼 사본으로 출력 식을 계산해, 함수 묶음 버킷이 비면 부르는 정책이 빈 맵이고 있으면 `…-sale:live` 하나인 것을 봤다.
- **이미지**: 합본 이미지(`services/bundle/Dockerfile`)가 담는 파일만으로 `pnpm install --frozen-lockfile`과 `deploy --prod`가 된다. 개발 의존인 함수 작업 공간은 이미지에 들지 않아 Dockerfile을 고치지 않았다.

**설계에서 벗어난 점**

- 지표 어댑터 둘(`prom-edge-writer-signals.ts`·`prom-state-mirror-signals.ts`)과 함수의 `config.ts`를 §6에 없이 더했다. 있는 `Prom…Signals` 꼴과 같다.
- S3 쓰기는 SDK에 옵션 대신 만든 `Agent`를 준다. 이 SDK 판은 http의 Agent를 첫 요청 때 만들어, 함께 시작한 요청들이 저마다 다른 Agent를 얻으면 연결 수 한도가 듣지 않는다(Q-T72 ② 소켓 시험이 잡았다).
- 정본이 정하지 않아 구현이 고른 값 [가정]: mode 함수의 예약 동시성 1, 함수 메모리 512MB, 함수 로그 보존 30일, 부딪친 뒤 다시 읽기 전에 쉬는 시간 최대 20ms, 함수 제한 시간 앞에 남기는 0.1초.
- 저장된 값은 남는 칸이 있어도 읽는다. 새 판의 함수가 칸을 더한 뒤 되돌려도 큰 판을 덮지 않게 하려는 것이다.
- `docs/devops.md` §4.4와 ADR-0456의 서명 모듈 '소유자 확인 대기'는 고치지 않았다(2026-12-14 승인됨, 기록 담당 몫).

### 구현 리뷰 지적을 고친 뒤(2026-12-14)

IR-01·02·05·06을 §10.1대로 고쳤다. 시험은 고치지 않았고 새 시험 이의는 없다.

| 명령 | 결과 |
| --- | --- |
| `vitest run --maxWorkers=2` queue-svc | 890/890(파일 62) |
| 같은 명령 admission-ctrl·edge-flag-writer·bundle | 477/477, 153/153, 86/86 |
| 같은 명령 platform | **한 번에 초록인 전체 실행은 없다.** 세 번 돌려 950·956·954 통과, 9·3·5 실패, 1 건너뜀. 실패는 모두 기본 제한 5초를 넘긴 시간 초과이고 이 묶음이 바꾼 시험은 없다(`public-object-store` 45/45). 실패한 파일 열을 명령 줄 한도 120초로 돌리면 164/164다. 기준 커밋 `f4420d8c9`에서도 그 가운데 파일 셋을 돌리면 셋이 같은 까닭으로 실패한다. 조용한 CI에서 본다 |
| `turbo run build typecheck`(위 다섯과 의존) | 24/24 |
| `pnpm lint`, `platform-security.mjs all`, `alert-check.mjs`, `terraform fmt -check -recursive infra` | 통과 |
| `node --test`: `edge-flag-writer`·`platform-security`·`alert-check`·`kyverno-scrape`, 런북 시험(`f0811-runbooks`·`f09-4-t3`·`f0812-gameday-local`·`f0813-recovery`) | 166/166 |
| `edge-flag.test.mjs`·`prom-rules.test.mjs`(promtool) | 3/3, 5/5 |
| 통합(파일 하나씩): `start-result-files` 2, `start-edge-writer` 4, `public-object-store` 1, `result-objects` 1, queue-svc `sale-state` 17·`consumers` 4·`start-control-sync` 2, admission-ctrl `f025-preview-leader` 4·`f021-leader-control` 26 | 모두 통과 |
| `ledger.mjs --batch F-09-9` | 자동 시험 45·빈칸 1(Q-T56, T4) |
| `doc-check` | 오류 0 |

- **바쁜 PC에서 한 번 시간을 넘긴 것**: `edge-writer.test.ts`의 첫 사례(Q-T71 ①)가 기본 제한 5초에 25ms 차이로 걸렸다. SDK를 처음 싣는 시간이 이 사례에 든다. 이어 돌린 전체 실행에서는 통과했다. 단언이 정본과 어긋난 것이 아니라 이의로 올리지 않았지만, RV-13과 같은 종류라 CI에서 흔들리면 그 사례에도 한도를 준다.
- **'구현 담당에게 알릴 것' 가운데 시험이 보지 않는 것**: 거절 기억은 `EDGE_FLAG_CACHE_MAX`까지만 두고 오래된 회차부터 버린다(3). 보내지 않은 때의 미맞춤 기록도 줄이지 않은 판매 종료를 담는다(4). 종류 이름은 꼴 검사를 지난 것만 싣는다(6). S3는 리더·서비스·제어 토픽을 멈춘 뒤 Redis를 닫는 자리에서 닫는다(7).
- `terraform validate`는 여전히 돌리지 않았다(제공자를 내려받아야 한다. iac-check CI가 본다). 이번에 HCL은 바꾸지 않았다.

## 리뷰

### 시험 리뷰

**판정(2026-12-14): 고침 필요.** 높음 0건, 중간 7건, 낮음 4건이다. 중간이 닫히면 시험을 고정한다. 계획 커밋 `5b59cccfb`와 시험 커밋 `03bd715f3`의 차이를 정본과 대조했다. 이 작업 폴더에는 설치한 패키지가 없고 Docker도 쓰지 않으므로, 시험을 다시 돌리지 않고 코드를 읽어 판정했다. 아래 '틀린 구현'은 지금 시험을 모두 통과하는 구현이다.

**고쳐야 하는 것(중간)**

- **RV-01 (중간) 진입 Degraded를 끄는 실제 값을 시험하지 않는다.** `services/edge-flag-writer/test/rules.test.ts:143-151`·`165-173`.
  - 까닭: ops-svc는 되돌릴 때 `{"on": false, "expireAtMs": 지금}`을 보낸다(`services/ops-svc/src/modules/commands/application/edge-command-executor.ts:76`). 함수에 닿을 때는 이미 지난 시각이다. 시험의 끔은 만료가 1시간 뒤인 값뿐이다. 정본은 만료 제한을 '켤 때'에만 건다(ADR-0456 결정 3).
  - 틀린 구현: 켬·끔을 가리지 않고 `expireAtMs <= 지금`이면 `expiry`로 거절한다. 운영자가 진입 Degraded를 끄지 못하고 만료(길면 24시간)까지 간다.
  - 고치는 법: 저장 값이 살아 있는 켬일 때 만료가 지금인 끔과 지금 − 1ms인 끔이 모두 `WRITTEN`이고 저장 값이 그 끔으로 바뀌는 사례를 더한다.
- **RV-02 (중간) 배포 진입점 `src/lambda.ts`를 보는 시험이 없다.** `services/edge-flag-writer/test/handler-config.test.ts` 전체. 시험은 `src/handler.ts`만 가져온다.
  - 까닭: 계획 §2.1은 `lambda.handler`가 읽히는 순간 환경 값을 확인한다고 정했다. 시작 파일의 조립은 따로 띄워 본다(`docs/architecture.md` §8.6 '자주 놓친 결함', BAT-195).
  - 틀린 구현: `lambda.ts`가 없거나, 다른 이름을 내놓거나, `createHandler({})`로 환경 값을 넘기지 않는다. 배포한 함수가 뜨지 않는다.
  - 고치는 법: `vi.resetModules()`와 `vi.stubEnv`로 환경 값이 맞을 때 `handler`가 함수이고 흉내 저장소에 실제로 쓰는 것(주소는 `127.0.0.1`로 풀리는 이름을 쓰거나, 저장소를 부르지 않는 거절 답으로 본다), 범위가 없으면 가져오기가 `PEAKET_EDGE_WRITER_SCOPE`로 거부되는 것을 본다.
- **RV-03 (중간) 부르는 쪽과 파일 버킷 정책의 자원을 보지 않는다.** `tools/ci/edge-flag-writer.test.mjs:58-63`·`76-91`·`152-174`.
  - 까닭: 62줄은 계획 JSON의 이름과 별칭을 시험이 스스로 이어 붙인 글을 본다. 정책이 실제로 그 자원을 쓰는지는 아니다. 별표 검사(90줄)는 `main.tf`만 보는데 정책 문서는 `outputs.tf`로 나간다(계획 §2.4). 정본은 별칭 `live` 하나와 정한 접두사만 준다(ADR-0456 결정 6).
  - 틀린 구현: queue-svc 정책의 `Resource`가 `"*"`(`outputs.tf`)이거나 별칭 없는 함수 ARN이고, 버킷 정책이 `keyPatterns` 대신 `${버킷}/*`다. 검사기가 이것을 막지 않아도 초록이다.
  - 고치는 법: `lambda:InvokeFunction`과 `s3:PutObject` 문장의 자원이 별칭 리소스의 ARN(또는 함수 ARN에 계획의 `alias`를 붙인 글)과 `keyPatterns`에서 오는지 보고, 별표 검사를 `outputs.tf`까지 넓힌다. 음성 사본 셋(부르는 자원 별표, 별칭 없음, 버킷 전체)을 더한다.
- **RV-04 (중간) 1.5초 마감이 다시 쓰기를 모두 덮는지 보지 않는다.** `services/edge-flag-writer/test/write-edge-flag.test.ts:220-231`.
  - 까닭: 마감은 저장소 작업 전체에 건다(ADR-0456 결정 5). 지금 시험은 충돌 없는 한 바퀴만 잰다.
  - 틀린 구현: 다시 쓸 때마다 1.5초를 새로 센다. 저장소가 느린 채 부딪치면 부르는 쪽 1.9초를 넘고, 까닭이 `conflict`나 저장소 `timeout` 대신 부르는 쪽 `timeout`으로만 남는다.
  - 고치는 법: 판 표시 읽기를 두 번 다 0.6초 늦추고 첫 PUT은 충돌시킨 뒤 여섯째 요청(둘째 PUT)을 답하지 않게 한다. 전체가 1.5초에 `timeout`으로 끝나야 한다. 시도마다 세면 2.1초다.
- **RV-05 (중간) 마감 시험의 위쪽 여유가 좁아 바쁜 기계에서 흔들린다.** `services/queue-svc/test/edge-writer.test.ts:228-230`(1.9초 마감에 여유 0.1초), `services/edge-flag-writer/test/write-edge-flag.test.ts:214-216`·`229-230`(0.35초), `packages/platform/test/public-object-store.test.ts:107`(200ms 마감에 0.2초).
  - 까닭: 계획 §4는 위쪽을 넉넉히 두기로 했고, 시험 담당도 같은 PC에서 시간 초과를 겪었다. 맞는 구현이 빨강이 되는 문제라 놓치는 틀린 구현은 없다. 다만 여유를 그냥 늘리면 마감을 2초로 잘못 쓴 구현을 놓친다.
  - 고치는 법: 부르기 직전에 건 2.0초(함수 쪽은 1.9초) 타이머와 경주시켜 어댑터가 먼저 끝나는지 본다. 기계가 느려져도 두 타이머가 함께 밀리고, 이른 타이머가 먼저 돈다. 아래쪽 단언은 그대로 둔다. 공용 S3 쪽은 요청 수 1이 '시도마다 새로 세기'를 이미 잡으므로 위쪽을 2초쯤으로 늘려도 된다.
- **RV-06 (중간) admission-ctrl 시작 파일이 고른 저장소를 실제로 쓰는지 보지 않는다.** `services/admission-ctrl/test/result-store-wiring.test.ts:105-117`, `services/admission-ctrl/test-int/result-objects.int.test.ts:76`.
  - 까닭: 시작 함수로 보는 것은 던지는 경우 둘뿐이고, 통합 시험도 `resultFilesFromEnv`를 바로 부른다. queue-svc에는 실제 `start()`를 띄우는 시험이 있는데 이쪽에는 없다.
  - 틀린 구현: `start.ts`가 `resultFilesFromEnv(env)`를 확인용으로만 부르고 지금처럼 `new LocalResultFiles(resultDir!)`를 넘긴다(`src/start.ts:104`). 버킷만 있는 운영에서 결과 파일을 쓰지 못해 순번이 나가지 않는다. 또 `warn`을 넘기지 않아 '폴더만 있음' 경고가 나오지 않는다.
  - 고치는 법: 있는 `start()` 통합 시험(`test-int/f025-preview-leader.int.test.ts`)의 꼴로, 버킷과 흉내 S3만 준 `start()`가 닫힌 묶음을 게시할 때 흉내 S3에 파일이 생기는지 본다. 경고는 `resultFilesFromEnv`의 `warn` 인자를 꼭 받게(선택이 아니게) 정하면 타입 검사가 빠뜨림을 잡는다.
- **RV-07 (중간) 새 작업 공간의 시험이 CI에서 한 번도 돌지 않아도 초록이다.** `tools/ci/edge-flag-writer.test.mjs`(없는 단언), '실패 확인'의 '작업 공간 뼈대' 줄.
  - 까닭: `package.json`을 구현 담당이 넣기로 하면서, 시험 커밋이 실행 명령을 정하지 않는다. turbo는 `test` 명령이 없는 작업 공간을 조용히 건너뛴다.
  - 틀린 구현: `package.json`에 `test`나 `typecheck`가 없다(함수 시험 139개 미실행). queue-svc의 `devDependencies`에 `@peaket/edge-flag-writer`가 없어 함수만 고친 커밋에서 queue-svc 시험이 빠진다.
  - 고치는 법: 정적 시험 하나로 그 `package.json`의 이름·`"type": "module"`·`scripts`의 `build`·`typecheck`·`test`(`vitest run`), queue-svc의 `workspace:*` 의존, AWS 패키지 셋의 정확한 판과 놓인 자리(ADR-0456 결정 8, `docs/devops.md` §4.4)를 본다.

**고정을 막지 않는 것(낮음)**

- **RV-08 (낮음) 저장 값이 JSON으로는 읽히지만 객체가 아닌 경우가 없다.** `services/edge-flag-writer/test/rules.test.ts:126-131`. 틀린 구현: `JSON.parse` 뒤 바로 `.version`을 읽어 저장 값 `null`에서 던진다. 손으로 `null`을 넣은 회차는 쓰기가 늘 `bad_response`다. `null`·`[]`과 판이 안전한 정수가 아닌 값(`1.5`, `1e300`)을 줄로 더한다.
- **RV-09 (낮음) 검사기가 계획 파일이 없는 저장소를 막는지 보지 않는다.** `tools/ci/edge-flag-writer.test.mjs:152-174`. 틀린 구현: 파일이 없으면 조용히 건너뛴다. 모듈을 통째로 지워도 검사기는 통과한다. `writer-plan.json`을 지운 음성 사본을 더하고 끝 코드 1과 `막음: …edge-flag-writer`를 본다.
- **RV-10 (낮음) 자격 증명과 서명 머리가 새는 것을 시험이 알아보지 못한다.** `services/queue-svc/test/edge-writer.test.ts:256-281`, `services/edge-flag-writer/test/write-edge-flag.test.ts:281-297`, `packages/platform/test/public-object-store.test.ts:161-174`. 서버가 준 오류 글의 표식만 찾고, 열쇠 값은 흔한 낱말 `test`다. 틀린 구현: 실패 때 요청 머리를 로그에 함께 적는다. 열쇠 ID와 세션 토큰에 알아볼 수 있는 시험 값을 넣고, 그 값과 `Signature=`·`AWS4-`가 로그·오류에 없는지 본다.
- **RV-11 (낮음, 문서, 계획 담당 몫) 런북이 '저장소·함수 없음'을 기다리면 풀릴 일로 안내한다.** `docs/runbooks/F-09-4-rotation-and-edge.md` 6절 1. `not_found`와 HTTP 404를 `error`로 세면(아래 판단 2) 런북은 1~2분 기다리라고 한다. 실제로는 저장소나 별칭이 없는 것이라 풀리지 않는다. `error`가 이어지면 함수 로그의 `reason`이 `not_found`인지 보라는 한 줄을 더한다.

**시험 담당이 적은 빈틈 다섯의 판단**

1. `resultFilesFromEnv(env, warn?)`: 모양은 받아들인다. 로거가 서비스가 뜬 뒤에 생기므로 함수로 받는 것이 맞다. `warn`은 꼭 받게 바꾼다(RV-06).
2. `not_found`와 HTTP 404를 `error`로 세기: 받아들인다. 결과 이름 아홉은 정본(`docs/observability.md` §5)이고 함수 로그에 `not_found`가 따로 남는다. 안내만 고친다(RV-11).
3. 만료된 같은 값은 지우기가 먼저: 받아들인다. `docs/infra.md` §4.1과 같고, 만료된 값은 엣지가 무시하므로 지워도 동작이 같다. 지운 뒤 늦은 옛 호출이 되살리는 일은 함수 제한 시간 3초가 좁힌다. ADR-0456 결정 4의 '판과 값이 모두 같으면 쓰지 않고'와는 글로 부딪치므로, 지우기가 먼저라는 말을 계획 담당이 결정 4에 더한다.
4. 사본의 마감 2초·시도 1을 통합 시험으로만 보기: 받아들인다. 시작 파일의 값이라 실제 `start()`로 보는 것이 맞고, `start-edge-writer.int.test.ts`가 둘 다 갈라 본다. 다만 아래 '남은 조건'이 끝나야 근거가 된다.
5. `checkEdgeWriter`가 던지지 않고 '막음'으로 남기기: 받아들인다. 끝 코드 2는 검사기를 쓰지 못했다는 뜻이라 다른 검사 결과까지 가린다. 그 동작을 시험으로 남긴다(RV-09).

**확인하고 받아들인 것**

- 패키지를 구현 담당이 넣는 차례로도 시험은 성립한다. 시험과 흉내 서버는 Node 기본 모듈과 Vitest만 가져오고, 함수 코드는 실행 때 가져온다. SDK는 함수 폴더에서 찾으므로 queue-svc에 저장소용 SDK를 둘 일이 없다. 서명·계정 번호가 붙은 호스트·재시도 끄기·`AWS_ENDPOINT_URL` 무시는 실제 SDK로 처음 확인되는 것이라, 그때 빨강이면 시험을 고치지 말고 이의로 올린다.
- 흉내 저장소의 경로·`If-Match`·ETag 자리·오류 코드(402·403·404·409·500)는 AWS API 문서의 PutKey·GetKey와 맞는다(2026-12-14 확인). 문서로는 GetKey도 409를 낼 수 있는데 시험이 없다. 계획 §2.1대로 충돌로 다루면 되고 실패해도 다시 맞추므로 지적하지 않는다. 판 표시가 어긋날 때 실제 서비스가 409 대신 400 `ValidationException`을 낼 가능성은 AWS 문서로 가르지 못했다(추측). 시험 `put 400 → error`는 계획 §8의 정한 동작과 같아 두고, 실제 배포(T4)에서 다르면 시험부터 고친다.
- 동시 쓰기: 키를 먼저 읽는 구현, 다시 쓰기 2번·4번, 지우기 직전에 끼어든 쓰기, 포기한 뒤 늦게 도착한 호출을 시험이 가른다.
- 있던 시험을 약하게 한 곳은 없다. Q-T63 사례는 옮기고 이름만 바꿨으며, 차단기 사례의 한도는 대역에서 예전과 같은 25ms다. `platform-security.test.mjs`의 접두사 두 줄은 `docs/infra.md` §9와 같다.
- 환경 값을 바꾸는 새 시험은 모두 `vi.stubEnv`를 써서 선택 격리(ADR-0454)가 따로 떼어 돌린다.

**남은 조건**: Docker가 드는 통합 시험 셋과 경보 규칙 시험은 이번에도 돌리지 않았다. '모든 시험은 한 번은 실패를 본다'(`docs/architecture.md` §8.6)에 따라, Docker를 쓸 수 있을 때 구현 전에 한 번 돌려 '실패 확인'에 적는다.

**다시 본 판정(2026-12-14): 시험을 고정한다.** 시험 고침 커밋이 바꾼 부분만 읽었다. 시험은 돌리지 않았다. RV-01~RV-10이 닫혔고 높음·중간은 남지 않았다.

| 지적 | 판정 | 본 것 |
| --- | --- | --- |
| RV-01 | 닫힘 | 살아 있는 켬 위에 만료가 지금·− 1ms·1분 전인 끔을 쓰고 저장 값까지 본다 |
| RV-02 | 닫힘 | `src/lambda.ts`를 다시 읽어 실제로 쓰고, 범위·ARN이 틀리면 읽는 순간 실패한다 |
| RV-03 | 닫힘 | 부르기·버킷 문장의 자원을 모든 `.tf`에서 보고, 음성 사본 셋을 검사기가 막는다 |
| RV-04 | 닫힘 | 둘째 바퀴의 PUT을 멈춰 세운다. 시도마다 새로 세면 2.1초라 1.9초 타이머에 진다 |
| RV-05 | 닫힘 | 부르기 전에 건 타이머와 경주한다. 마감을 2.0초(함수는 1.9초)로 쓴 구현은 진다 |
| RV-06 | 닫힘 | 실제 `start()`가 흉내 S3에 4,096개를 쓰는지 보고, `warn`을 꼭 받게 했다 |
| RV-07 | 닫힘 | 명령 셋·의존·잠금 파일 칸·AWS 패키지의 판과 자리를 본다 |
| RV-08 | 닫힘 | `null`·`[]`·숫자·소수·안전한 정수 밖 |
| RV-09 | 닫힘 | 계획 파일을 지운 사본이 끝 코드 1과 `막음`이다 |
| RV-10 | 닫힘 | 알아볼 수 있는 열쇠·세션 토큰과 `Signature=`·`AWS4-`를 로그·오류에서 찾는다 |
| RV-11 | 남음(낮음, 문서) | 런북 한 줄과 ADR-0456 결정 4의 '지우기가 먼저' 한 줄은 계획 담당 몫이다. 고정을 막지 않는다 |

- **정적 시험이 묶는 모양**: `package.json` 시험은 `services/freeze-calendar`와 정본의 판을 그대로 적은 것이라 지나치지 않다. HCL 시험은 글자 모양에 기댄다. 아래는 뜻이 맞는데도 빨강이 되는 구현이다.
  - 별칭을 `${one([for f in local.plan.functions : f.alias if f.name == c.function])}`로 찾기, `"${aws_lambda_function.writer[c.function].arn}:${…alias}"`로 잇기, 함수마다 따로 둔 `aws_lambda_alias.sale.arn`.
  - 버킷 자원을 `formatlist("%s/%s", var.…, r.keyPatterns)`로 만들기, 자원 식을 `local`로 빼기.
  - `data "aws_iam_policy_document"`(`actions`·`resources`)로 쓰기, `Action`과 `Resource` 사이에 다른 줄 두기.
  - admission-ctrl `start.ts`에서 `resultFilesFromEnv(` 뒤 줄을 바꾸거나 `o.env`를 넘기기, `//` 줄이 아닌 주석에 `PEAKET_BATCH_RESULT_DIR`를 적기.
- **그래도 받아들이는 까닭**: 받는 꼴은 '실패 확인'의 '계획에 없어 시험이 정한 모양'에 적혀 있고, 있는 모듈(`infra/modules/db-secrets`)과 같은 쓰기라 구현이 막히지 않는다. 함수 묶음 버킷이 비면 별칭 리소스가 없으므로, 별칭 ARN을 쓰는 구현은 정책 출력도 그 조건 안에 두어야 한다(`terraform validate`로는 드러나지 않는다). 글로 이은 ARN을 쓰면 이 문제가 없다. 다른 꼴이 꼭 필요하면 구현 담당이 시험을 고치지 말고 이의로 올린다.
- **RV-12 (낮음) 늦춘 읽기 둘 뒤에 남는 시간이 0.3초다.** `services/edge-flag-writer/test/write-edge-flag.test.ts`의 '마감은 요청마다가 아니라'와 '부딪쳐 다시 쓰는 동안에도'. 실제 SDK의 서명 시간은 아직 재지 못했다. 서명이 느리거나 기계가 바쁘면 맞는 구현도 마지막 PUT까지 가지 못해 요청 수 단언에서 빨강이 된다(추측). 놓치는 틀린 구현은 없다. 그렇게 되면 이의로 올려 늦춤을 0.5초로 줄인다. 시도마다 새로 세는 구현은 그때도 2.0초라 1.9초 타이머에 진다.
- **구현 리뷰가 볼 것**: `start.ts`가 넘긴 `warn`이 실제 로그로 나가는지. 아무것도 하지 않는 함수를 넘겨도 시험은 통과한다.

**고정 조건**: `services/admission-ctrl/test-int/start-result-files.int.test.ts`는 옮긴 뒤 돌리지 않은 채 고정해도 된다. 옮기기 전 모양으로 기준 트리의 실패, 임시 구현의 통과, 고른 저장소를 버리는 구현의 실패를 이미 봤고, 바뀐 것은 시작 오류를 시험 안에서 다시 던지는 자리뿐이다. 대신 구현 담당은 제품 코드를 바꾸기 전에 이 파일 하나를 돌려, '건너뜀'이 아니라 **실패 1/1**이고 까닭이 `PEAKET_BATCH_RESULT_DIR`가 없다는 오류인 것을 '실패 확인'에 적는다. 다르게 나오면 구현을 시작하지 않고 시험 담당에게 돌린다.

**시험 이의 반영을 다시 본 판정(2026-12-14): 시험을 다시 고정한다.** 커밋 `6b2efb03e`가 바꾼 시험 파일 셋만 정본(커밋 `9bb16c0de`)과 대조했다. 앞서 고정한 뒤 바뀐 시험은 이 셋뿐이다. Docker를 쓰지 않아 promtool은 돌리지 않았고, 시계열은 손으로 셈했다.

| 이의 | 판정 | 본 것 |
| --- | --- | --- |
| TO-1 | 닫힘 | 미맞춤 둘은 `kind` cause·`dependency` edge-kvs, 앞선 회차는 `kind` cause로 `docs/observability.md` §5와 같다. 라벨 단언은 세졌다: 모양 시험이 `dependency`의 값과 없음을 보고, 시계열 시험도 그 라벨로 묶는다 |
| TO-2 | 닫힘 | 짧은 쪽은 120~175초에 걸리고 180초 표본이 0이다. 긴 쪽은 120~295초에 걸리고 300초에 풀린다. 30초마다 평가하는 시점(120·150·180초…)의 값이 1초 간격일 때와 모두 같아 가르는 힘이 줄지 않았다 |
| TO-3 | 닫힘 | 규칙 파일·묶음은 하나씩, 경보는 셋, 규칙 시험 파일은 하나 늘어 21·41·143·15다. 글자 그대로 견주는 단언은 그대로다 |

- **경계 양쪽**: 경보는 120초에 기다리기 시작해 180초에 울린다. 짧은 쪽은 180초에 이미 0이라 울리지 않고, 긴 쪽은 150초에 조용하고 210초에 울린다. `for`가 30초면 150초에, 2분이면 210초에 어긋나 빨강이다. 45초·90초처럼 평가 시점 사이의 값은 시계열이 가르지 못하지만, 모양 시험이 `for`를 `1m`으로 글자까지 본다. 이 점도 고치기 전과 같다.
- **RV-11 닫힘**: 런북 6절의 `not_found` 안내와 ADR-0456 결정 4의 '지우기가 먼저'가 커밋 `9bb16c0de`에 들어갔다.
- 남은 지적은 없다. 규칙 파일이 없어 빨강인 시험은 구현 담당이 `edge-flag.yaml`을 넣은 뒤 promtool까지 돌려 '시험 결과'에 적는다.

**구현 리뷰 지적의 시험을 본 판정(2026-12-14): 고침 필요.** 높음 0건, 중간 1건(RV-13), 낮음 1건(RV-14)이다. 커밋 `e1de81ca1`이 바꾼 시험을 §10.1·§10.2와 ADR-0456 결정 10에 대조했다. 새 사례의 단언은 고칠 것이 없다. 중간은 있던 시험의 시간 한도 하나라, 그것만 고치면 바뀐 줄을 보고 고정한다.

이번에는 이 작업 폴더에 패키지를 설치해 세 파일 묶음을 하나씩 돌렸다. 실패 수가 시험 담당의 기록과 같다: queue-svc 34/116, platform 13/45, `tools/ci/edge-flag-writer.test.mjs` 1/37. Docker가 드는 `start-result-files`는 읽기만 했다.

- **RV-13 (중간) '100회차' 사례가 실제 어댑터로 돌 때 기본 제한 5초에 걸려 흔들린다. 시험의 결함이다.** `services/queue-svc/test/edge-sale-flags-cases.ts:367-378`.
  - 까닭: 이 사례를 실제 어댑터로도 돌리면서 함수 호출 301번과 저장소 요청 300번(요청마다 서명)이 생겼는데, 제한은 대역만 돌던 때의 5초 그대로다. 조용한 PC에서 파일 둘만 돌려 1.5초가 걸렸다. 세 배 남짓 느려지면 넘는다. 시험 담당도 바쁜 PC에서 실패를 봤다. 그때의 오류 글이 없어 시간 초과라는 것은 추정이지만, 차례와 값은 시계에 기대지 않아 다른 까닭은 찾지 못했다.
  - 놓치는 틀린 구현은 없다. 맞는 구현이 CI에서 가끔 빨강이 되는 문제다(RV-05와 같은 종류).
  - 고치는 법: 그 시험의 셋째 인자로 `30_000`을 주고, 판정 값이 아니라는 주석을 단다(`test/state-mirror-wiring.test.ts`와 같은 꼴). 회차 수는 정본의 100이라 줄이지 않는다. 다른 사례는 실제 어댑터로도 1.3초 안이라 그대로 둔다.
- **RV-14 (낮음) 다시 맞추기의 예상 못 한 오류를 판매 상태 읽기에서만 낸다.** 같은 파일 569-590줄. 한 주기에는 읽기가 둘이다(판매 종료를 읽는 일정, 판매 상태).
  - 틀린 구현: 판매 상태 읽기만 감싸고 일정 읽기의 `TypeError`는 그대로 던진다. 일정이 깨진 회차 하나가 그 주기의 뒤 회차를 모두 멈춘다.
  - 고치는 법: 던지는 자리를 둘로 한 표(`test.each`)로 바꾼다. RV-13을 고칠 때 함께 하면 되고, 안 하면 구현 리뷰가 본다.

**본 것**

| 물음 | 답 |
| --- | --- |
| 한 회차의 거절·예상 못 한 오류가 다른 회차의 끔을 늦추는 구현 | 거절을 실패로 세기, 거절을 밖으로 던지기, 다시 맞추기가 멈추기를 잡는다. 거절 기억을 회차로 나누지 않은 구현도 '저장소 장애는 거절이 섞여도'의 앞선 거절 1번 줄이 잡는다(같은 끔·판 1인 B를 부르지 않아 실패가 셋이 안 된다). 일정 읽기만 빠졌다(RV-14) |
| 진짜 저장소 장애 | 실패 셋에 열리고, 열린 뒤 부르지 않는다. 앞선 거절이 있어도 같다. 무응답으로 여는 있던 시험도 그대로다 |
| 거절된 끔과 새 판 | 59초에는 안 가고 60초에 간다. 다시 거절되면 그때부터 다시 60초다. 새 판과 켬·끔 바뀜은 바로 간다 |
| 줄인 만료 | 같은 날에는 같은 값이라 PUT이 없고, 다음 날 하루 늘려 한 번 쓴다. 판매 종료가 한도 안으로 들어오면 그 시각으로 맞춘다. 함수 시계가 10초 늦어도 받는다 |
| 거절이 묻히는지 | 기다리는 60초 동안 미맞춤이 그대로이고, 경고·실패 수가 실제로 부른 수와 같으며, 까닭이 경고에 있다 |
| 계획보다 더 정한 모양 | 받아들인다. `new EdgeFlagRejected(reason)`은 §10.1의 글에서 바로 나오는 꼴이고, 경고 다섯 칸과 경고 한 번은 §10.1·§10.2의 글이다 |
| 약해진 시험 | 없다. 거절 다섯 줄은 '1초 안에 끝난다'만 빠지고 오류 종류·까닭·부른 수가 더해졌다. 흉내 S3의 연결 유지 2분은 닫기를 가르려는 것이고 다른 단언을 바꾸지 않는다 |
| 실제 시간 | 새 사례는 가짜 시계다. S3 연결이 0이 되는 것만 2초 안의 조건 대기다 |

**구현 담당에게 알릴 것**(시험이 보지 않거나 걸리기 쉬운 곳)

1. `resultFilesFromEnv`가 돌려주는 값은 지금처럼 `ObjectStoreResultFiles`나 `LocalResultFiles`의 인스턴스여야 한다. `close`를 붙이려고 새 객체로 감싸면 있던 시험(`result-store-wiring.test.ts`)이 빨강이다.
2. 다시 맞추기는 일정 읽기와 판매 상태 읽기 **둘 다**의 예상 못 한 오류에서 다음 회차로 넘어가야 한다(RV-14). `QueueStoreUnavailable`은 지금처럼 조용히 다음 주기로 넘긴다.
3. 거절 기억은 회차마다 두고, 끝난 회차가 쌓이지 않게 상한을 둔다(`EDGE_FLAG_CACHE_MAX`와 같은 꼴). 시험이 없다.
4. 거절된 값을 보내지 않고 넘길 때도 미맞춤 기록은 남긴다. 그 사이 일정이 바뀌면 기록의 만료는 줄이지 않은 새 판매 종료다. 시험은 기록이 남는 것까지만 본다.
5. 거절 경고에는 §10.1의 다섯 칸만 싣는다. `err` 칸을 더하면 빨강이다.
6. 오류의 종류 이름은 §10.1의 꼴 검사를 지난 것만 싣는다. 꼴이 이상한 이름을 거르는지는 시험이 없다.
7. admission-ctrl의 S3 닫기는 리더와 서비스를 멈춘 **뒤**다. 먼저 닫으면 쓰던 결과 파일이 끊긴다. 시험은 연결이 남지 않는 것만 보고 차례는 보지 않는다.

**RV-13·RV-14를 다시 본 판정(2026-12-14): 시험을 고정한다.** 커밋 `a30050862`가 바꾼 시험 파일 하나(`services/queue-svc/test/edge-sale-flags-cases.ts`)만 봤다. 남은 지적은 없다.

- **RV-13 닫힘**: '100회차' 사례 하나에만 한도 30초와 '판정 값이 아니다'는 주석이 붙었다. 회차 수 100과 단언은 그대로다. 이번에 돌렸을 때는 2.2초였다.
- **RV-14 닫힘**: 일정 읽기와 판매 상태 읽기에서 따로 던진다. 다른 회차가 써지는 것, 경고 한 번, 미맞춤 1, 오류가 풀린 뒤의 맞춤까지 두 줄 모두 본다.
- **다시 돌린 것**: queue-svc의 두 파일이 36/118 실패로 시험 담당의 기록과 같다. 두 줄로 나눈 사례는 대역과 실제 어댑터 모두에서 던진 `TypeError`가 밖으로 나와 실패한다(재현이 맞다).
- 위 '구현 담당에게 알릴 것' 일곱은 그대로다. 2번은 이제 시험이 잡는다.

### 구현 리뷰

(계획의 답은 §10이다.)

**판정(2026-12-14): 고침 필요.** 높음 0건, 중간 1건(IR-01), 낮음 6건이다. 중간이 닫히면 합쳐도 된다. 시험 고정 커밋 뒤 `Role: impl` 커밋 열(둘은 문서만)이 바꾼 코드를 정본(ADR-0456·0234·0219·0232, `docs/infra.md` §4.1, `docs/observability.md` §5, `docs/security/secrets-and-keys.md`)과 대조했다. 코드·시험·정본은 고치지 않았다. Docker와 실제 AWS는 쓰지 않았다. 이 묶음의 구현 커밋은 시험 파일을 바꾸지 않았다.

| 번호 | 심각도·종류 | 자리 | 내용 | 정본 근거 |
| --- | --- | --- | --- | --- |
| IR-01 | 중간·그 밖(판매 중인데 막음) | `services/queue-svc/src/modules/sale/adapters/lambda-edge-sale-flags.ts:49`, `services/queue-svc/src/modules/sale/application/edge-flag-sync.ts:77`, `services/edge-flag-writer/src/domain/rules.ts:61` | 함수가 입력을 거절한 회차 하나가 같은 파드의 차단기를 계속 열어, 매진이 풀린 다른 회차의 끔까지 늦춘다 | ADR-0219 결정 2·3, ADR-0456 결정 3 |
| IR-02 | 낮음·그 밖(진단) | `packages/platform/src/public-object-store.ts:111-114`·`132` | 버킷 값의 꼴을 시작 때 보지 않고, 요청을 보내기 전의 실패는 까닭 없이 `error`만 남는다 | ADR-0456 결정 9 |
| IR-03 | 낮음·그 밖 | `services/edge-flag-writer/src/domain/rules.ts:67`·`93` | `mode:entry`에는 판이 없어, 늦게 도착한 켬이 뒤의 끔을 덮는다(부르는 쪽은 아직 없다) | ADR-0456 결정 5 |
| IR-04 | 낮음·그 밖 | `infra/modules/edge-flag-writer/main.tf:9`·`63-65`, `variables.tf`의 `function_bucket`·`function_key` | 묶음 버킷 값을 비운 적용 한 번이 함수·별칭·부르는 정책을 지운다. 키가 빈 조합도 계획 단계를 지난다 | ADR-0456 결정 7, 런북 6절 |
| IR-05 | 낮음·그 밖 | `tools/ci/platform-security.mjs:645` | 검사기가 `mode` 함수의 예약 동시성을 견주지 않고, 그 까닭을 적은 주석이 낡았다 | ADR-0456 결정 7(평소 값 1 [가정]) |
| IR-06 | 낮음·그 밖 | `services/admission-ctrl/src/start.ts:201` | 종료할 때 결과 파일의 S3 클라이언트를 닫지 않는다(queue-svc는 닫는다) | 계획 §2.3 `close()` |
| IR-07 | 낮음·그 밖 | `eslint.config.mjs:202` | 층 의존 규칙이 `services/*/src/modules`만 봐서 새 작업 공간의 `src/domain`·`application`·`adapters`에는 걸리지 않는다 | `docs/architecture.md` §3.1 |

**IR-01 자세히**

- **까닭**: 어댑터는 함수의 `REJECTED`를 `EdgeFlagsUnavailable`로 던지고, 차단기는 이것을 저장소 장애로 센다(`isFailure`를 주지 않는다). 공용 차단기의 기본 규칙은 '의존성이 답한 업무 거절은 세지 않는다'다(`packages/platform/src/circuit-breaker.ts`의 `isBreakerFailure`). 차단기는 파드마다 하나라 모든 회차가 나눠 쓴다. 거절된 회차는 5초마다 다시 거절되고, 다시 맞추기는 늘 같은 차례로 돌아 반 열림의 시험 호출도 자주 차지한다.
- **닿는 입력**: 판매 종료가 400일보다 먼 회차다. core-svc의 일정 판정(`services/core-svc/src/modules/catalog/domain/registration.ts:36`)에는 공연 시작의 위쪽 한도가 없다. 이런 회차는 판매 중(끔)이어도 쓸 때마다 `expiry`로 거절된다.
- **실패 시나리오**: 회차 A(공연 500일 뒤)와 회차 B가 같은 파드에 있다. B가 매진이라 엣지가 막고 있다. B의 매진이 풀려 끔을 쓰려는데 차단기가 열려 있어 부르지 못한다. 그동안 엣지가 판매 중인 B의 새 진입을 410으로 막는다. A의 끔은 만료가 400일 안으로 들어올 때까지 미맞춤으로 남아 `edge_flag_off_unsynced`(SEV2)가 계속 울리고, 이 거짓 경보가 B의 진짜 경보를 가린다.
- **확인한 사실**: 저장소 밖 임시 시험으로 실제 어댑터 → 실제 함수 코드 → 흉내 저장소를 운영 차단기 값 그대로 돌렸다. B의 매진이 풀린 때부터 엣지 값이 꺼질 때까지다.

  | 조건 | 끔이 써진 때 |
  | --- | --- |
  | A의 공연이 300일 뒤(거절 없음) | 0.2초 |
  | A가 500일 뒤, 5초마다 다시 내기, 사건의 때를 다섯 가지로 바꿈 | 0.2초 셋, 9.1초, 12.1초 |
  | A가 500일 뒤, 다시 내기가 멈춤(파드 안 다시 맞추기만) | 90초 안에 써지지 않음 |

  거절이 있는 여섯 경우 모두 A의 미맞춤이 남았다. 다시 내기가 도는 동안은 늦어질 뿐이라 높음으로 올리지 않는다.
- **고치는 법**: ① 거절을 저장소 장애와 다른 오류로 가르고(지표 `rejected`는 그대로), 엣지 차단기가 실패로 세지 않게 한다. ② 만료가 한도를 넘는 회차도 거절되지 않게 한다. 맞추기가 만료를 한도 안으로 줄여 쓰거나 한도를 넓힌다. 계획 §5 '권한 거절·입력 거절' 행의 '차단기가 열리고'와 ADR-0456 결정 3을 함께 고쳐야 하므로 계획 담당이 먼저 정한다. 재현 시험을 쓸 수 있다(위 표의 조건). 시험 먼저다.

**낮음의 실패 시나리오와 고치는 법**

- **IR-02**: `PEAKET_QUEUE_FILES_BUCKET`에 `s3://…`나 ARN을 넣어도 서비스가 뜨고, 모든 PUT이 '공개 파일을 올리지 못했다(error)'로 끝난다. 자격 증명이 없을 때도 글이 똑같다(임시 시험으로 둘 다 확인). admission-ctrl은 셔플을 게시하지 못해 순번이 나가지 않는데 로그로 까닭을 가를 수 없다. '시험 결과'의 원인 모를 `error` 한 번도 같은 꼴이다. 버킷 이름의 꼴을 시작 때 보고, SDK 오류의 이름(글이 아니라 `CredentialsProviderError` 같은 낱말)을 상세에 더한다.
- **IR-03**: 켬 호출을 부른 쪽이 포기하고 운영자가 끔을 쓴 뒤 그 켬이 늦게 돌면, 진입 Degraded가 다시 켜져 만료(길면 24시간)까지 간다. 지금은 부르는 코드가 없어 일어나지 않는다. 명령 6의 어댑터를 만들 때(F-02-6의 T4 목록) 쓴 값을 다시 확인하거나 판을 둔다.
- **IR-04**: `function_bucket`의 기본값이 빈 글이라 변수를 빠뜨린 적용이 함수를 지운다. 계획 출력에는 드러나지만 막는 것이 없다. 그 뒤 매진 풀림은 엣지에 닿지 않아 켜진 값이 판매 종료까지 막는다. 버킷이 있으면 키도 있어야 한다는 확인과, 함수·별칭의 지우기 막기를 T4 전에 정한다. **시험 없음**: 실제 적용이 있어야 보인다.
- **IR-05**: 계획 JSON의 `mode` 값을 5로 바꿔도 검사가 통과한다. 표에 1을 더하고 주석을 지운다.
- **IR-06**: 쉬는 연결은 Node가 프로세스를 붙잡지 않게 두므로 파드 종료는 막지 않는다. 한 프로세스에서 여러 번 켜고 끄는 시험·합본에서만 연결이 남는다. `resultFilesFromEnv`가 닫기를 함께 내고 종료 끝에 부른다.
- **IR-07**: 지금 코드는 층을 어기지 않는다(가져오기를 모두 읽음). 나중에 `domain`이 `adapters`를 가져와도 `pnpm lint`가 막지 못한다. **시험 없음**: 지금은 어긴 곳이 없다.

**확인했으나 문제 없음(관점마다)**

1. **판정 기준 대조**: 키·값·만료·증가 폭의 경계, 만료된 값 지우기, 답의 이름, 마감 1.5초 < 1.9초 < 2초 < 3초, 결과 파일 5초·3번과 사본 2초·1번이 정본과 같다. 엣지 410의 조건(`soldOut`이 참이고 만료 전)과 함수가 쓰는 값의 꼴이 맞는다. 매진 풀림·판매 종료는 끔으로 쓴다.
2. **A 대상 불변식**: 결과 파일이 하나라도 실패하면 게시 표시를 쓰지 않아 순번이 나가지 않고, 2초 뒤 같은 바이트로 다시 쓴다. 리더가 바뀌어 겹쳐 써도 입력이 같다.
3. **동시 실행·장애**: 판 표시를 키보다 먼저 읽는다. 포기한 뒤 늦게 끝난 호출은 판 비교에 걸린다. 마감이 다시 쓰기·다시 시도·소켓 기다림을 모두 덮고, 마감 뒤 다시 시도는 이미 끊긴 신호라 보내지 않는다. 다시 시작으로 미맞춤 목록을 잃어도 판매 상태 다시 내기(5초)가 되살린다. 사본 실패는 파일 생성을 멈추지 않는다.
4. **멱등**: 같은 판·같은 값은 쓰지 않고 `WRITTEN`이다. SDK 재시도는 함수와 호출 양쪽에서 꺼져 있다.
5. **시험이 덮지 않는 곳**: 로그와 오류에 AWS 오류 글·서명·ARN·거절한 키 글이 남지 않는다. 엣지 함수 ARN과 흉내 주소가 틀리면 Redis에 잇기 전에 실패한다. 결과 파일 경고는 실제로 `service.logger.warn`으로 나간다(시험 리뷰가 넘긴 확인). 역할 권한은 저장소 하나의 동작 넷, 별칭 하나 부르기, 접두사별 `PutObject`뿐이다. `terraform fmt`는 통과했고 `validate`는 돌리지 않았다.
6. **자주 놓친 결함**: 시작 조립이 고른 저장소를 실제로 넘기고, 시작 실패 두 길과 종료에서 queue-svc의 두 클라이언트를 닫는다. 합본 이미지가 담는 `package.json`만으로 `pnpm install --frozen-lockfile`이 되는 것을 다시 확인했다(새 작업 공간 폴더가 없어도 된다). 코드 소유자·iac-check·잠금 파일에 빠진 곳이 없다.

- **돌려 본 것**: edge-flag-writer 단위 시험 153/153, `tools/ci/edge-flag-writer.test.mjs` 36/36, `platform-security.mjs all`, `alert-check.mjs` 통과.
- **`@smithy/signature-v4a` 3.6.2**: Apache-2.0이고 설치 스크립트가 없다. 곡선 계산 코드(`@noble/curves` 2.2.0, 그 패키지의 개발 의존)를 파일 안에 묶어 담아, 잠금 파일을 보는 취약점 검사에는 그 이름이 나오지 않는다. 서명 구현의 자리가 되는 `@smithy/signature-v4`는 두 쪽이 같은 판(5.7.5)을 쓴다.
- **추측(지적이 아니다)**: 호출이 동시에 5개를 넘으면 429가 되고 차단기의 실패로 센다. 파드마다 파티션 넷을 함께 처리하므로 파드가 둘 이상이면 넘을 수 있지만, 실제 호출 시간을 몰라 확인하지 못했다. T4에서 `throttled`를 본다.

**다시 보기(2026-12-14): 통과. 합쳐도 된다.** 고침 커밋 `bf2d91071`·`d1e1c5915`·`c97970c67`·`12c661d22`가 바꾼 코드만 ADR-0456 결정 9·10과 계획 §10.1에 대조했다. IR-01·02·05·06이 닫혔고 높음·중간은 없다. 새 낮음은 하나(IR-08)다. IR-03·04·07은 `docs/lanes/lane3-cleanup.md`에 있다.

| 지적 | 판정 | 본 것 |
| --- | --- | --- |
| IR-01 | 닫힘 | 거절이 차단기를 열지 않고, 먼 회차는 거절되지 않는다(아래 표) |
| IR-02 | 닫힘 | 이름 꼴이 아닌 버킷은 두 서비스 모두 Redis에 잇기 전에 시작을 막는다. 종류 이름은 꼴 검사를 지난 낱말만 남고 값과 AWS 글은 싣지 않는다 |
| IR-05 | 닫힘 | `mode` 함수의 1을 견주고 낡은 주석이 없다 |
| IR-06 | 닫힘 | 리더가 게시 중인 것을 10초까지 기다린 뒤(`leader.stop()`), 서비스·제어 토픽을 닫고 나서 S3를 닫는다. 앞 단계가 실패해도 닫는다 |

**매진이 풀린 회차 B의 끔이 엣지에 써질 때까지**(앞서 잰 것과 같은 방법·같은 사건의 때)

| 조건 | 고치기 전 | 고친 뒤 |
| --- | --- | --- |
| A의 공연이 500일 뒤, 5초마다 다시 내기, 때 다섯 가지 | 0.2초 셋, 9.1초, 12.1초 | 모두 0.3초. A도 써져 미맞춤 0 |
| A가 500일 뒤, 다시 내기가 멈춤 | 90초 안에 써지지 않음 | 0.2초 |
| A가 다른 까닭(`version_jump`)으로 거절됨, 때 다섯 가지 | 재지 않음 | 모두 0.3초. A의 미맞춤 끔 1은 남는다 |
| 같은 거절, 다시 내기가 멈춤 | 재지 않음 | 0.2초. A의 미맞춤 끔 1은 남는다 |

- **진짜 장애에서 차단기**: 함수가 500만 낼 때 실패 3번에 열리고 그 뒤로 부르지 않는다. 앞선 거절이 1번이면 실패 2번, 3번이면 3번이다.
- **399일로 줄인 만료**: 500일 뒤 공연을 499일 동안 하루씩 넘기며 매진을 다시 냈다. 남은 날이 398.5일 아래로 내려간 때가 없고, 마지막 값은 판매 종료와 같다. 값은 102번만 바뀌었고(하루에 한 번) 거절은 없었다.
- **거절 기억**: 회차마다 하나이고 10,000개를 넘으면 오래된 것부터 버린다. 버려져도 그 회차를 5초마다 다시 보낼 뿐 끔을 잃지 않는다. 쓰기가 성공하거나 저장된 판이 더 크다는 답이 오면 지우고, 멈춤 스위치가 켜지면 비운다. 새 판과 켬·끔 바뀜은 기억에 걸리지 않는다.
- **거절된 끔**: 보내지 않고 넘길 때도 미맞춤에 다시 적고, 줄이지 않은 판매 종료까지 남는다. 경보가 그대로 울린다.
- **한 회차의 값에서만 깨진 답이 나오는 입력**: 찾지 못했다. 함수 코드에서 던질 수 있는 곳(저장 값 읽기, 판정, 저장소 호출)은 모두 답으로 바뀐다. 저장 값 47가지(깨진 JSON, 겹친 배열 1,000개, 안전한 정수 밖 등)와 키·판·만료를 섞은 2,835번을 실제 함수에 넣어, 던짐 0번·`UNAVAILABLE` 0번이었다. 실제 저장소가 특정 키에만 내는 오류는 T4에서만 볼 수 있다.

**새 지적**

- **IR-08 (낮음·그 밖) 거절도 차단기 창의 '끝난 호출'에 들어 실패율을 낮춘다.** `services/queue-svc/src/modules/sale/application/edge-flag-sync.ts:84`.
  - 실패 시나리오: 같은 30초 안에 거절이 10번 있은 뒤 저장소가 멈추면, 차단기가 실패 3번이 아니라 10번에 열린다(잰 값. 5번이면 5번). 저장소가 답하지 않는 장애면 그만큼 판매 상태 처리가 최대 1.9초씩 더 늦는다. 같은 회차의 거절은 1분에 한 번이라, 거절된 회차가 여럿일 때만 생긴다.
  - 판매 상태는 그대로 쓰이고 차단기도 결국 열려 합치기를 막지 않는다. 정리 목록으로 넘긴다. 고친다면 거절을 창에 넣지 않게 한다(공용 차단기를 바꾸는 일이라 이 묶음에서 하지 않는 것이 맞다).

- **돌려 본 것**: queue-svc `edge-sale-flags`·`edge-writer`·`state-mirror-wiring` 120/120, admission-ctrl `result-files`·`result-store-wiring` 29/29, platform `public-object-store` 45/45, `tools/ci/edge-flag-writer.test.mjs` 37/37, `platform-security.mjs all` 통과.
- **돌리지 못한 것**: queue-svc `edge-writer-config`(이 폴더는 설치 스크립트 없이 설치해 Kafka 네이티브 모듈이 없다. 이번에 바뀐 코드는 아니다)와 Docker가 드는 통합 시험. S3 닫기의 차례는 코드로만 봤다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | hot012-edge-adapters-plan | claude-opus-5-5 | 2026-12-14T10:11+09:00 | 2026-12-14T10:29+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T10:38+09:00 | 2026-12-14T12:20+09:00 |
| review | hot012-edge-adapters-review | claude-opus-5-5 | 2026-12-14T12:30+09:00 | 2026-12-14T12:41+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T12:43+09:00 | 2026-12-14T13:43+09:00 |
| review | hot012-edge-adapters-review | claude-opus-5-5 | 2026-12-14T13:47+09:00 | 2026-12-14T13:48+09:00 |
| impl | hot012-edge-adapters-impl | claude-opus-5-5 | 2026-12-14T13:50+09:00 | 2026-12-14T15:47+09:00 |
| plan | hot012-edge-adapters-plan2 | claude-opus-5-5 | 2026-12-14T15:52+09:00 | 2026-12-14T15:59+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T16:02+09:00 | 2026-12-14T16:11+09:00 |
| review | hot012-edge-adapters-review | claude-opus-5-5 | 2026-12-14T16:14+09:00 | 2026-12-14T16:16+09:00 |
| impl | hot012-edge-adapters-impl | claude-opus-5-5 | 2026-12-14T16:20+09:00 | 2026-12-14T17:45+09:00 |
| review | hot012-edge-adapters-impl-review | claude-opus-5-5 | 2026-12-14T17:47+09:00 | 2026-12-14T18:13+09:00 |
| plan | hot012-edge-adapters-plan2 | claude-opus-5-5 | 2026-12-14T18:15+09:00 | 2026-12-14T18:21+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T18:27+09:00 | 2026-12-14T19:26+09:00 |
| review | hot012-edge-adapters-review | claude-opus-5-5 | 2026-12-14T19:30+09:00 | 2026-12-14T19:35+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T19:39+09:00 | 2026-12-14T19:43+09:00 |
| review | hot012-edge-adapters-review | claude-opus-5-5 | 2026-12-14T19:46+09:00 | 2026-12-14T19:47+09:00 |
| impl | hot012-edge-adapters-impl | claude-opus-5-5 | 2026-12-14T19:49+09:00 | 2026-12-14T21:09+09:00 |
| review | hot012-edge-adapters-impl-review | claude-opus-5-5 | 2026-12-14T21:15+09:00 | 2026-12-14T21:31+09:00 |
