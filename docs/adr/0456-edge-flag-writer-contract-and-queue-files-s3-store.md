# ADR-0456: 엣지 쓰기 함수의 계약·한도·권한과 대기열 공개 파일의 S3 쓰기

- **상태**: 채택(추천 적용 2026-12-14, HOT-012-edge-adapters 계획). 소유자가 2026-12-14에 AWS SDK 패키지 셋(결정 8, 서명 모듈 포함)을 승인했다(ADR-0234 결정 4가 물으라고 한 허락).
- **관련**: [ADR-0234](0234-edge-store-write-only-function.md)(쓰기 전용 작은 함수), [ADR-0219](0219-edge-sold-out-flag-port-and-queue-state-seat-counts.md)(매진 표시의 값과 차례), [ADR-0223](0223-arrival-cookie-degraded-slots-and-poll-hint.md) 결정 9(S3 사본), [ADR-0232](0232-shuffle-result-object-store-root-first-seed-reveal-proof.md) 결정 1·4(결과 파일), [계획](../review/plans/HOT-012-edge-adapters.md)
- **관련 ID**: HOT-012, F-09-9, FR-018, POL-015, Q-T63, Q-T66, Q-T71, Q-T72, ASVS v5.0.0-13.3.2·15.4.2·16.5.2

## 맥락

- 매진된 회차의 진입을 CDN(사용자 가까이에서 대신 응답하는 전송망)의 엣지 함수가 바로 막으려면, queue-svc가 엣지 키·값 저장소(CloudFront KeyValueStore)에 `sale:{회차 ID}`를 써야 한다. 포트와 시험 대역은 있고(ADR-0219), 쓰는 주체는 쓰기 전용 작은 함수(AWS Lambda)로 정했다(ADR-0234). 함수에 보낼 말의 모양, 한도의 값, 실패의 이름, 권한 목록은 정본에 없었다.
- SDK 원본(`@aws-sdk/client-cloudfront-keyvaluestore` 3.1159.0)에서 확인한 것(2026-12-14):
  - 저장소 전체의 판 표시(ETag)가 맞지 않을 때의 오류로 선언된 것은 HTTP 409 `ConflictException`이다. 지금까지 정본은 412로 적었다.
  - 저장소 호출은 여러 리전용 서명(SigV4A)을 쓴다. 자바스크립트 SDK에는 이 서명의 구현이 들어 있지 않아, `@aws-sdk/signature-v4a`를 따로 싣지 않으면 부를 때마다 오류가 난다.
  - 주소를 바꿔도 호스트 앞에 계정 번호가 붙는다(`{계정}.{주소}`). 흉내 서버는 이름 풀기를 시험이 대신해야 한다.
- 같은 단계가 넘겨받은 S3(AWS의 파일 저장소) 쓰기가 둘 있다. queue-svc의 대기 상태 파일 사본(`StateMirrorStore`)과 admission-ctrl의 셔플 결과 파일(`ResultObjectStore`)이다. 키와 머리는 정해져 있고 실제로 올리는 코드가 없다.

## 결정

1. **함수는 새 작업 공간 `services/edge-flag-writer` 하나이고, 배포는 둘로 나눈다.**
   - `peaket-edge-flag-writer-sale`은 `sale:` 키만, `peaket-edge-flag-writer-mode`는 `mode:entry` 키만 쓴다. 환경 값 `PEAKET_EDGE_WRITER_SCOPE`(`sale`·`mode`)가 가르고, 없거나 다른 값이면 함수가 뜨지 않는다.
   - ADR-0234 결정 2는 한 함수가 두 접두사를 받는다고 적었다. 하나로 두면 queue-svc를 부르는 자격만 새도 진입 Degraded(`mode:entry`)까지 켤 수 있어, 코드는 하나로 두고 부르는 권한을 나눈다.
   - `mode` 함수를 부르는 ops-svc 쪽 어댑터는 이 결정의 범위가 아니다(명령 6, docs/features/control-tower.md §5).

2. **호출의 모양.** 함수는 결과를 돌려주는 호출(`RequestResponse`)로만 부르고, 본문은 JSON이다.
   - 요청: `{"schema": 1, "key": "sale:{회차 ID}", "value": "<저장할 JSON 글>"}`. 판 번호는 값 안에만 있다(두 곳에 두면 어긋날 수 있다).
   - 응답: `{"schema": 1, "result": …}`이고 `result`는 `WRITTEN`(썼거나 이미 같은 값), `NEWER_STORED`(저장된 판이 더 큼), `REJECTED`(입력이 규칙에 어긋남, `reason`은 `request`·`key`·`value`·`expiry`·`version_jump`), `UNAVAILABLE`(저장소가 안 됨, `reason`은 `conflict`·`timeout`·`denied`·`not_found`·`quota`·`error`)이다.
   - 예상한 실패는 던지지 않고 위 답으로 돌려준다. 던진 것(`FunctionError`)은 버그로 본다.

3. **함수가 강제하는 한도**(모두 [가정]):

   | 규칙 | 값 |
   | --- | --- |
   | 키 | `sale:` 뒤에 회차 ID 모양(`[A-Za-z0-9_-]{1,64}`), `mode` 함수는 글자 그대로 `mode:entry` 하나 |
   | 값(`sale`) | 칸이 정확히 `soldOut`(참·거짓)·`version`(1 이상 안전한 정수)·`expireAtMs`(양의 안전한 정수) 셋. 받은 글을 그대로 쓰지 않고 이 셋으로 다시 만들어 쓴다 |
   | 값(`mode`) | 칸이 정확히 `on`·`expireAtMs` 둘. 켤 때의 만료는 지금보다 뒤이고 명령 6의 진입 Degraded 상한(`ENTRY_DEGRADED_MAX_TTL_MS`) 안 |
   | 만료(`sale`) | 지금부터 400일 안 |
   | 판 번호 증가 폭 | 저장된 값이 있으면 그 판 + 10,000까지. 저장된 값이 없거나 읽을 수 없으면 1,000,000까지 |

   증가 폭은 꾸민 큰 판 하나가 회차를 판매 종료까지 막는 일을 좁힌다. 여러 번 불러 조금씩 올리는 것은 막지 못하고, 앞선 회차 수 경보(docs/observability.md §5)가 잡는다.

4. **한 번의 쓰기는 '판 표시 읽기 → 키 읽기 → 조건 쓰기' 차례다.**
   - 판 표시를 먼저 읽어야, 키를 읽은 뒤 끼어든 쓰기가 조건 실패로 드러난다. 차례를 바꾸면 끼어든 새 판을 옛 판으로 덮는다.
   - 조건 실패(`ConflictException`이나 HTTP 412)면 처음부터 다시 하고, 다시 쓰기는 3번까지다(ADR-0219 결정 2의 값). 저장소 전체가 판 표시 하나를 나눠 쓰므로 다른 회차의 쓰기와도 부딪친다. 함께 부딪친 호출들이 같은 때 또 부딪치지 않게, 다시 읽기 전에 0~20ms [가정] 사이의 무작위 시간을 쉰다.
   - 저장된 판이 더 크면 쓰지 않고, 판과 값이 모두 같으면 쓰지 않고 `WRITTEN`이다. 판이 같고 값이 다르면 쓴다.
   - 받은 값과 저장된 값이 둘 다 만료됐으면 키를 지운다(저장소 5MB를 아낀다). 이 지우기가 위의 '같으면 쓰지 않는다'보다 먼저다: 만료된 같은 값을 다시 받으면 그대로 두지 않고 지운다. 저장된 판이 더 크면 만료됐어도 지우지 않는다. 그 밖에는 지우지 않는다. 끈 값이 남아 있어야 늦게 온 옛 켬을 막기 때문이다(ADR-0219 결정 2). 저장소 목록은 읽지 않는다. 목록에는 서명 키의 값이 함께 온다.

5. **마감은 안쪽이 먼저 끝난다**(모두 [가정]): 저장소 작업 전체 1.5초 < 부르는 쪽 어댑터 1.9초 < 맞추기의 쓰기 마감(docs/architecture.md §5) < 함수 제한 시간 3초. 함수에 남은 실행 시간이 짧으면 저장소 작업의 마감은 그 시간에서 0.1초를 뺀 값까지 줄어든다. 답을 만들어 돌려줄 여유다. SDK 재시도는 양쪽 다 끈다. 부른 쪽이 포기한 뒤 함수가 늦게 써도, 판 비교를 함수가 하므로 옛 판이 새 판을 덮지 못한다.

6. **권한은 이것만 준다**(`infra/modules/edge-flag-writer`, 적용은 미실행):
   - 두 함수의 역할: 그 저장소 하나에 `cloudfront-keyvaluestore:DescribeKeyValueStore`·`GetKey`·`PutKey`·`DeleteKey`, 자기 로그 묶음에 `logs:CreateLogStream`·`PutLogEvents`. `ListKeys`·`UpdateKeys`는 주지 않는다.
   - queue-svc 역할: `sale` 함수의 별칭 `live` 하나에 `lambda:InvokeFunction`. 저장소 권한은 없다.
   - 대기열 공개 파일 버킷: queue-svc는 `…/segment-states/*.json`, admission-ctrl은 `…/shuffle-results/*.json`·`…/batch-results/*.json`에 `s3:PutObject`만. 읽기·지우기·목록은 주지 않는다.
   - IAM은 키 이름을 가르지 못하므로 함수 역할 자체는 서명 키를 읽을 수 있다. 함수 코드가 받은 키만 읽는 것과, 함수를 바꿀 수 있는 주체가 배포 역할뿐인 것이 그 빈틈을 막는다.

7. **다시 시작 없이 멈추는 길은 `sale` 함수의 예약 동시성(한 번에 돌 수 있는 수)을 0으로 두는 것이다.** 평소 값은 `sale` 함수 5 [가정], 운영자가 드물게 부르는 `mode` 함수 1 [가정]이다. 0이면 AWS가 호출을 모두 거절하므로(AWS Lambda 안내서 'Configuring reserved concurrency', 2026-12-14 확인) queue-svc를 다시 시작하지 않고 손으로 바꾼 엣지 값을 지킬 수 있다. 환경 값 `PEAKET_EDGE_SYNC`는 오래 끌 때의 길로 남긴다. 새 관제 명령은 만들지 않는다. 절차는 [런북](../runbooks/F-09-4-rotation-and-edge.md) 6절이다. 손으로 둔 0은 다음 `terraform apply`가 계획 값으로 되돌린다. 두 함수의 메모리는 512MB [가정], 로그 보존은 30일 [가정]이다. 이 값들의 원천은 `infra/modules/edge-flag-writer`(`writer-plan.json`, 로그 보존은 `variables.tf`)이고, 첫 기동 시간을 재는 T4에서 메모리를 다시 정한다.

8. **패키지 판**: `@aws-sdk/client-cloudfront-keyvaluestore`와 `@aws-sdk/client-lambda`는 저장소의 다른 AWS SDK와 같은 3.1159.0이다. 앞의 것은 `services/edge-flag-writer`에만, 뒤의 것은 `services/queue-svc`에만 둔다. 저장소 호출의 서명에 `@aws-sdk/signature-v4a` 3.1138.0(전이 `@smithy/signature-v4a`)이 더 필요하다. 근거는 docs/devops.md §4.4다.

9. **대기열 공개 파일의 S3 쓰기는 `packages/platform`의 공용 어댑터 하나다**(`s3PublicObjectStore`). 두 포트가 같은 모양이라 서비스마다 만들지 않는다.
   - 버킷은 `PEAKET_QUEUE_FILES_BUCKET` 하나다. 없으면 지금처럼 돈다(queue-svc는 사본을 쓰지 않고, admission-ctrl은 `PEAKET_BATCH_RESULT_DIR` 폴더에 쓴다). 둘 다 있으면 admission-ctrl은 버킷에 쓴다.
   - 결과 파일은 PUT 하나에 5초 [가정](ADR-0232가 정한 포트의 의무)이고 그 안에서 표준 모드 3번까지 시도한다. 같은 입력이면 같은 바이트라 순서가 바뀌어도 안전하다.
   - 사본은 PUT 하나에 2초 [가정]이고 다시 시도하지 않는다. 옛 초의 파일을 늦게 다시 보내 새 파일을 덮지 않게 하려는 것이고, 다음 주기가 새로 쓴다.

## 결과

- 정본: queue-admission §4·§11(Q-T71·Q-T72)·§12, infra §4.1, architecture §5, data §5, api/guidelines §8·§8.1, verification §4, observability §5, secrets-and-keys, threat-model, asvs/queue-admission, devops §4.4.
- 대가: 작업 공간과 배포할 함수가 둘 늘고, 매진 판 하나가 저장소 호출 셋(읽기 둘, 쓰기 하나)이 된다. 함수가 오래 쉬다 처음 뜨는 시간이 1.9초를 넘으면 그 쓰기는 실패로 세고 5초 [가정] 뒤 다시 맞춘다.
- 미실행(T4): 실제 저장소·함수·버킷·IAM 적용, 판 표시가 어긋날 때의 실제 오류 이름, 읽기의 일관성, 첫 기동 시간, 모든 엣지에 퍼지는 시간(open-items 54번), CloudTrail 감시.

## 다른 선택지

| 안 | 고르지 않은 까닭 |
| --- | --- |
| queue-svc가 저장소에 바로 쓰기 | ADR-0234가 막은 길이다(같은 저장소에 서명 키가 있다) |
| 함수 하나가 두 접두사를 다 받기 | queue-svc 자격으로 진입 Degraded를 켤 수 있다(결정 1) |
| 판 비교를 queue-svc가 하고 함수는 쓰기만 | queue-svc가 저장소를 읽어야 하고, 부른 쪽이 포기한 뒤 늦게 도착한 옛 쓰기를 막지 못한다 |
| 멈춤 스위치를 관제 명령으로 새로 만들기 | 손으로 바꾸는 일은 드물고, 예약 동시성 0이 같은 일을 이미 한다 |
| 만료된 키를 목록으로 훑어 지우기 | 목록 응답에 서명 키 값이 실린다 |
