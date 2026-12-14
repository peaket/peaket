# 기능 계획: HOT-012-edge-adapters — 엣지 매진 표시를 쓰는 함수와 대기열 공개 파일의 S3 쓰기

- **무엇**: 매진된 회차의 새 진입을 CDN(사용자 가까이에서 대신 응답하는 전송망)의 엣지 함수가 바로 막으려면, queue-svc가 엣지 키·값 저장소에 `sale:{회차 ID}`를 써야 한다. 포트와 시험 대역만 있고 실제 어댑터가 없다. 이 묶음은 그 길(queue-svc → 쓰기 전용 작은 함수 → 저장소)과, 같은 단계가 넘겨받은 S3 쓰기 둘을 흉내 서버로 시험하며 만든다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/hot012-1214`, 가지 `feature/HOT-012-edge-adapters`, 기준 `origin/develop` `f30ca04da`(2026-12-12).
- **결정**: 새 정본은 ADR-0456이다. 바탕은 ADR-0234(함수를 거쳐 쓴다)·0219(값과 차례)·0223 결정 9(S3 사본)·0232 결정 1(결과 파일). 값은 거기서 읽고 여기 옮기지 않는다.
- **등급**: 기능 표 F-09-9는 B지만 장부 범위에 A등급 대상(대기 순번)이 있어 새 A 묶음이다(`Batch-Grade: A`, ADR-0381). 차례는 계획 → 시험 → 시험 리뷰 → 구현 → **구현 리뷰** → 기록이다.
- **목표 등급**: T1(흉내 서버)과 T3(권한 설계). 실제 AWS는 T4로 미실행이다.
- **말 풀이**: **KVS**는 엣지 저장소(CloudFront KeyValueStore)다. **ETag**는 저장소가 바뀔 때마다 바뀌는 판 표시이고, **조건 쓰기**는 그 판일 때만 쓰라는 요청이다. **별칭**은 함수의 특정 판을 가리키는 이름이다.

## 감독에게

1. **[소유자 확인 필요] 세 번째 패키지 `@aws-sdk/signature-v4a` 3.1138.0.** 저장소 호출의 서명 구현이 허락받은 두 패키지에 들어 있지 않다(ADR-0456 맥락·결정 8). ADR-0234 결정 4도 '서명 모듈'을 함께 적었지만, 2026-12-14 허락에 이름이 없어 따로 확인을 받는다. 답이 없으면 구현은 이 패키지를 설치하지 않고 멈춘다. 시험 담당은 그 전에도 일할 수 있다.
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
- 접두사가 `sale:`이 아니면 부르기 전에 `RangeError`(포트의 약속). `REJECTED`·`UNAVAILABLE`·`FunctionError`·HTTP 오류·마감·읽을 수 없는 답은 모두 `EdgeFlagsUnavailable`이다. `throttled`는 HTTP 429(`TooManyRequestsException`)와 함수의 `quota`, `denied`는 HTTP 403과 함수의 `denied`, `bad_response`는 답의 모양이 다른 것과 `FunctionError`다.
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
| Q-T71 ⑪ | `deploy/platform/observability/test/edge-flag.test.yaml`·`.test.mjs` | 세 규칙마다 59초 이어지다 풀리면 울리지 않고 1분을 넘기면 정한 등급으로 울린다. 값 0은 울리지 않는다. 규칙이 쓰는 지표 이름이 queue-svc 원본에 있다 |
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
| 권한 거절·입력 거절 | 저절로 풀리지 않는다. 차단기가 열리고 미맞춤 경보가 울린다. `result`로 가른다 | Q-T71 ⑥⑪ |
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

## 실패 확인

- 계획 때 기준 트리에서 확인한 것: `services/edge-flag-writer`와 `lambda-edge-sale-flags`·`public-object-store`가 없고, queue-svc `start.ts`는 `ApplySaleChange`에 `edge`를 넘기지 않으며, `queue_state_mirror_failures_total`을 만드는 코드와 `edge_flag_` 경보 규칙이 0건이다. `node tools/ci/ledger.mjs --batch F-09-9`는 Q-T71 ①~⑪·Q-T72 ①~⑦이 빈칸이다.
- **시험 담당이 돌린 것(2026-12-14, 기준 트리, 구현 없음)**. 새 시험은 모두 빨강이고, 파일을 못 읽어서가 아니라 시험마다 실패한다.

  | 명령(작업 공간 폴더에서 `vitest run …`, 뿌리에서 `node --test …`) | 실패/전체 | 까닭 |
  | --- | --- | --- |
  | edge-flag-writer 전체 | 139/139 | `src/handler.ts`가 없다(Q-T71 ②③④⑤⑥⑦⑨) |
  | queue-svc `test/edge-writer.test.ts` | 61/61 | `sale/index.ts`가 `edgeSaleFlagsFromEnv`를 내놓지 않는다(①②⑥⑨⑩) |
  | queue-svc `test/edge-writer-config.test.ts` | 24/24 | 21개는 같은 까닭. 시작 함수 셋은 환경 값을 보지 않고 Redis에 잇다가 2초 안에 던지지 않는다(⑦, Q-T72 ⑤) |
  | queue-svc `test/state-mirror-wiring.test.ts` | 2/2 | 공용 패키지가 `queueFilesStoreFromEnv`를 내놓지 않는다(Q-T72 ①⑤⑦) |
  | admission-ctrl `test/result-files.test.ts`·`test/result-store-wiring.test.ts` | 3/8·20/20 | `batch/index.ts`가 `resultFilesFromEnv`를 내놓지 않는다(Q-T72 ②④⑤). 앞의 다섯은 있던 시험이다 |
  | platform `test/public-object-store.test.ts` | 28/28 | `src/index.ts`가 공개 파일 쓰기를 내놓지 않는다(Q-T72 ①②③⑤⑥) |
  | `tools/ci/edge-flag-writer.test.mjs` | 29/29 | `writer-plan.json`·HCL이 없고 iac-check에 모듈이 없다(Q-T71 ⑧) |
  | `tools/ci/platform-security.test.mjs` | 1/56 | `edge-plan.json`의 결과 접두사가 옛 키다('감독에게' 5) |
  | `deploy/platform/observability/test/edge-flag.test.mjs` | 3/3 | `alerts/edge-flag.yaml`이 없다(Q-T71 ⑪) |

- **있던 시험**: queue-svc 767/768, admission-ctrl 453/453, `tools/ci/f09-4-t3.test.mjs`까지 통과한다. 개발 PC의 메모리가 모자라 시간 초과가 났다: queue-svc `test/reassess-cap.test.ts` 1개(다시 돌려 11/11), platform은 있던 시험 가운데 19~23개(오류 글은 모두 시간 초과와 그 여파다). platform은 원본을 바꾸지 않고 시험 파일만 더했으나, 조용한 기계나 CI에서 전체를 한 번 더 본다.
- **시험이 통과할 수 있는지**: 임시 구현을 넣어 위 시험이 모두 통과하는 것을 보고 지웠다(커밋에 없다). 이어서 틀린 구현도 넣어 빨강을 봤다. 함수 11개(키 먼저 읽기, 다시 쓰기 2번·4번, 증가 폭 +1, 마감 1.9초, 판을 글자로 견주기, 저장 값이 만료가 꼭 지금인 경우 등), 어댑터 6개(마감 4초·1.5초, 함수 오류 머리 무시, 결과를 기다리지 않는 호출, 리전, 키 글을 오류에 싣기), S3 쓰기 4개, 결과 파일 3개(소켓 50, 마감 2초, 시도 1), 경보 4개다.
- **임시 구현이 흉내 낸 것**: 허락을 기다리는 세 AWS 패키지가 없어 함수와 queue-svc 어댑터의 임시 구현은 `node:http`로 썼다. 그래서 Q-T71 ①의 서명 머리(`AWS4-ECDSA-P256-SHA256`), SDK가 호스트 앞에 붙이는 계정 번호, SDK 재시도 끄기, `AWS_ENDPOINT_URL` 무시는 실제 SDK로 확인하지 못했다. S3 쪽은 이미 있는 `@aws-sdk/client-s3`로 확인했다.
- **Q-T63 ⑦**: 이미 있는 동작이라 기준 트리에서 통과한다. 시험 넷의 이름에 `Q-T63⑦`을 더했고 단언 79개와 시험 22개는 그대로다. 사례 18개는 `test/edge-sale-flags-cases.ts`로 옮겼다.
- **미실행**: Docker가 드는 통합 시험 셋(`queue-svc test-int/start-edge-writer.int.test.ts` 4개, `admission-ctrl test-int/result-objects.int.test.ts` 1개, `platform test-int/public-object-store.int.test.ts` 1개). 감독 지시로 돌리지 않았고 타입 검사만 했다. 실패 확인도 아직이라 구현 전에 한 번 돌려야 한다.
- **작업 공간 뼈대는 일부만 있다**: `services/edge-flag-writer`에 `tsconfig*.json`·`vitest.config.mjs`·`test/`만 두었다. `tsconfig.json`은 설치 전에도 queue-svc 시험이 읽을 수 있게 공용 설정을 상대 경로로 잇는다. `package.json`, 잠금 파일의 그 칸, queue-svc `devDependencies`의 `@peaket/edge-flag-writer`는 잠금 파일·`package.json` 변경이 막혀 넣지 못했다. 그 전에는 pnpm·turbo·CI가 이 시험을 돌리지 않는다. 위 결과는 `services/freeze-calendar`의 `node_modules`를 로컬에서 이어 돌린 것이다. 구현 담당이 `"type": "module"`인 `package.json`을 먼저 넣는다.
- **계획에 없어 시험이 정한 모양**(시험 리뷰가 본다):
  - `resultFilesFromEnv(env, warn?: (message: string) => void): ResultFiles`. 그림자면 환경 값과 상관없이 S3를 쓰지 않는 것을 돌려주고 던지지 않는다.
  - 함수의 `not_found`와 HTTP 404는 `error`로 센다(아홉 결과에 자리가 없다).
  - 저장 값과 같은 만료된 값을 다시 받으면 '같으면 쓰지 않는다'보다 '둘 다 만료면 지운다'가 먼저다(`docs/infra.md` §4.1 '만료된 값을 다시 받을 때 지운다'). 만료는 `expireAtMs <= 지금`이다(엣지 함수·맞추기와 같다).
  - 저장소 문장은 HCL에 `Action = local.plan.iam.writer` 다음 줄 `Resource = var.<이름>`으로 쓴다.
  - 사본의 마감 2초·시도 1은 시작 파일에만 있어 단위 시험으로 볼 수 없다. `start-edge-writer.int.test.ts`가 본다.
  - `checkEdgeWriter`는 계획 파일이 없을 때 던지지 않고 '막음'으로 남겨야 한다. 던지면 끝 코드가 2가 되어 있던 시험 'HCL에 계획 리소스가 빠지면 막는다'가 깨진다.

## 리뷰

### 시험 리뷰

- 아직 하지 않았다.

### 구현 리뷰

- 아직 하지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | hot012-edge-adapters-plan | claude-opus-5-5 | 2026-12-14T10:11+09:00 | 2026-12-14T10:29+09:00 |
| test | hot012-edge-adapters-test | claude-opus-5-5 | 2026-12-14T10:38+09:00 | 2026-12-14T12:20+09:00 |
