# 브라우저 확인: F-06-4 T2 SCR-042 예매 제한 소명

- 날짜: 2026-12-03(KST 새벽)
- 무대: 데모 kind `lane4-demo`, 팬 웹 `https://www.peaket.example:19441`
- 가지: `merge/freeze-all`. 계약(`openapi`)·생성물을 이번에 고쳤다(아래 '계약 결함').
- 계정: `jimin`(지민, 팬)
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless 1280×1000, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.
- 결과: **통과(화면·API)**. 예매 제한 사본을 읽어 SCR-042에 `부정 예매 이용 제한`·소명 기한을 그리고, 본문을 제출하면 `소명을 제출했습니다`·`접수됨`·`처리 중`이 된다. core `appeal`은 `SUBMITTED`·`case_id`, ops는 `APPEAL` CS 건 `790df40b-…`를 연다.

## 계약 결함(고침)

- `POST /v1/appeals`는 core가 `Idempotency-Key`를 요구하는데 openapi에 `IdempotencyKey` 파라미터가 없었다. 그래서 `packages/api-client/src/gen/operations.ts`의 `createAppeal`에 `idempotent: true`가 없었고, 화면이 헤더를 보내도 `orvalFetch`가 버려 **400 `idempotency-key-invalid`**가 났다(웹 이미지가 낡은 것이 아니었다).
- `docs/api/openapi.yaml`의 `createAppeal`에 `parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }]`와 400 응답을 더하고, `packages/contracts`·`packages/api-client` 생성물을 다시 냈다. 새 웹 이미지에서 요청 머리에 `idempotency-key`가 실리는 것을 확인했다.
- 같은 이유로 core의 `POST /v1/appeals`가 실제로는 멱등 키를 저장·재생하지 않는지는 별도 확인이 필요하다. 이번에는 201·중복 없이 한 번만 보냈다.

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 제한 사본 | core에 `PEAKET_REDIS_URL`이 없어 support 화면용 사본이 메모리였다. 데모 `core-svc`에 `PEAKET_REDIS_URL=redis://demo-valkey...`를 넣어 `sup:rst:{account}`를 읽게 했다(추적 `deploy/envs/local/demo/core-svc.yaml`에도 넣었다) | 준비 |
| 2 | 제한 픽스처 | ops DB에만 `booking_restriction` `7ae856ab-…`(지민, `FRAUD`, ACTIVE, 소명 기한 3일), Redis `sup:rst:01a235e7-…`를 넣었다. 화면 확인용이며 코드·계약 아님 | 준비 |
| 3 | SCR-042 화면 | `/my/appeals/7ae856ab-…`에 `소명 제출`, `예매 제한`, `사유 범주 부정 예매 이용 제한`, `소명 기한 12/6(일) 00:45`, `남은 시간`, `소명 내용 (필수)`·글자 수·[제출]이 보인다. 로그인 안내·`내 소명 요청이 아닙니다`가 아니다 | 통과 |
| 4 | 제출 | 본문을 넣고 [제출] → `POST /v1/appeals` **201**, 이어 `GET /v1/appeals/{id}` **200**. 화면 `소명을 제출했습니다`, `12/3(목) 01:03 제출`, `상태 접수됨`, `검토 결과 처리 중`, `기한 안에 소명하면 담당자가 검토합니다. 결과는 3영업일 안에 알려 드립니다` | 통과(스크린샷) |
| 5 | core | `appeal` `7fd32b1b-…` `kind=RESTRICTION`, `target_id=7ae856ab-…`, `status=SUBMITTED`, `case_id=a29e4bec-…` | 통과 |
| 6 | ops | `cs_case` `790df40b-…` `kind=APPEAL`, `target_ref=7fd32b1b-…`, `category=RESTRICTION`, `status=OPEN` | 통과 |
| 7 | 오류·권한 | 다른 계정의 제한이면 core가 404, 기한 경과면 409, IPC 장애면 503으로 닫는 경로는 기존 core `support-appeal.http.test.ts`가 본다. 이번에는 정상 흐름만 눌렀다 | 통과(기존 시험) |

## 확인한 값

| 무엇 | 값 |
| --- | --- |
| 제한 | `7ae856ab-dbd2-4f54-ae34-f69a02a9c85b`, `FRAUD`, ACTIVE |
| 사건 | `a29e4bec-1274-49da-aab9-39b1e016413d`(INVESTIGATING, 데모 픽스처) |
| 소명 | `7fd32b1b-d38d-4c26-9916-1bf7c8183e3d`, `RESTRICTION`, `SUBMITTED` |
| CS 건 | `790df40b-c3c6-44a9-9989-cbd91e28a8ac`, `APPEAL`, `RESTRICTION`, OPEN |

## 남은 T4·막힘

- 실제 본인확인·실기기·운영 계정으로 같은 흐름을 다시 본다.
- 부정 예매 사건 화면(SCR-071)·조사관 배정·`SetAccountHold(kind APPEAL)`은 F-06-4/F-06-3의 후속이다.
- Q-T59 ⑦(제한 1%가 섞인 초당 1,000번호 입장 부하)는 별도 부하 무대·측정 창 몫이라 이번에 돌리지 않았다.
- 데모 픽스처는 ops DB·Redis에만 있고 코드·마이그레이션에는 없다. 정리 때 `booking_restriction`·`fraud_case`·`fraud_cluster*`·`appeal`·`cs_case`의 해당 행과 Redis 키를 지운다.

## 스크린샷

- `docs/review/browser-check/F-06-4/scr042-restriction-appeal.png` — 소명 제출 뒤 `접수됨`·`처리 중`이 보이는 SCR-042
