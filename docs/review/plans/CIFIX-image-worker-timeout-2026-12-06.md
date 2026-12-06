# CIFIX-image-worker-timeout-2026-12-06 계획 — D-T35 ④ gRPC 기한을 CI 부하에 맞춘다

- **무엇**: 모든 PR의 `node / node`에서 반복되는 `image-worker.int.test.ts` D-T35 ④ `DEADLINE_EXCEEDED`를 고친다. 제품 결함이 아니라 시험이 CI 부하에서 20초 gRPC 기한을 넘긴 것이다.
- **등급·종류**: B등급. **시험만 기능**(`Batch-Kind: test-only`): 계획·시험·리뷰 커밋이 있고 구현 커밋은 없다. 제품 코드·SQL·배포 설정은 바꾸지 않는다.
- **원천**: CI #103~#108 `node / node`(2026-12-06), `services/core-svc/test-int/image-worker.int.test.ts` D-T35 ④.

## 1. 정본 근거

| 무엇 | 정본 | 이 계획이 쓰는 부분 |
| --- | --- | --- |
| 판정 | `docs/security/asvs/catalog-review.md` 14.2.8, `docs/review/plans/F-10-2.md` §3·§5·§7 | EXIF GPS를 AVIF·WebP 모든 폭에서 지운다 |
| 시험 | `services/core-svc/test-int/image-worker.int.test.ts` | D-T35 ④ PNG/JPEG EXIF 두 입력 |
| CI 한계 | 같은 파일 D-T35 ① 주석(2026-12-06) | CI 4코어에서 1200×1600 AVIF/WebP 인코딩이 기본 30초를 넘겨 60초로 올린 선례 |

## 2. 범위

### 2.1 하는 것

- D-T35 ④의 `processImage(key)` 호출에 `60_000` 기한을 준다. D-T35 ①이 같은 1200×1600 입력에 이미 60초를 쓰고, D-T35 ④는 PNG 1200×1600과 JPEG 800×1000을 연달아 처리한다.
- 왜 늘렸는지 시험 옆에 한 줄 주석으로 남긴다.

### 2.2 빼는 것과 까닭

- **제품 image-worker 코드**: `DEADLINE_EXCEEDED`는 gRPC 클라이언트 기한이고, 같은 입력이 더 긴 기한에서 통과하는지 CI가 확인한다. 제품 인코딩 시간 자체를 줄이는 일은 별도 성능 몫이다.
- **다른 D-T35 시험**: D-T35 ②(800×1000 JPEG/WebP)는 20초로 통과했다. 이번 실패는 D-T35 ④뿐이다.
- **워크플로 변경**: 없음.

## 3. 지금 상태와 재현

- CI #106 `node / node`: `image-worker.int.test.ts > D-T35 ④ …`가 `Error: DEADLINE_EXCEEDED: Deadline exceeded`로 실패. `processImage` 기본 기한은 20초(파일 152행).
- 같은 CI의 core-svc 통합 묶음은 482초가 걸렸다. D-T35 ①은 같은 1200×1600 입력에 60초를 쓴다(파일 235~236행 주석).
- 로컬 Docker가 없어 직접 재현하지 않는다. CI가 첫 확인이다.

## 4. 시험 목록

| 시험 | 단언 |
| --- | --- |
| `D-T35 ④ 메타데이터(EXIF GPS)를 AVIF·WebP 모든 폭에서 지운다` | PNG·JPEG 두 입력 모두 60초 안에 `IMAGE_STATUS_ACCEPTED`, 산출물에 `SECRET`·`exif|gps`가 없다 |

기존 단언은 바꾸지 않는다. 기한만 늘린다.

## 5. 완료의 정의와 게이트

- CI `node / node`의 `core-svc` 통합에서 D-T35 ④ 통과.
- `pnpm --filter @peaket/core-svc typecheck`, `python -I -X utf8 tools/doc-check/check_all.py`, `node tools/ci/roles-check.mjs` 통과.
- 제품 코드·워크플로 변경 0.

## 6. 실패 시나리오·엣지

- **60초도 넘으면**: 제품 인코딩 성능 또는 CI 자원 문제다. 이 묶음에서 더 늘리지 말고 감독에게 보고한다.
- **다른 시험에 영향**: 기한은 이 시험 호출에만 준다. 헬퍼 기본값은 바꾸지 않는다.
- **가짜 통과**: 기한을 늘려도 산출물 검사(SECRET·exif|gps 부재)는 그대로다.

## 7. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-image-plan | deepseek-v4.1-flash | 2026-12-06T19:30+09:00 | 2026-12-06T19:40+09:00 |
| test | opencode-cifix-image-test | deepseek-v4.1-flash | 2026-12-06T20:25+09:00 | 2026-12-06T20:35+09:00 |
| review | opencode-cifix-image-review | deepseek-v4.1-flash | 2026-12-06T20:31+09:00 | 2026-12-06T20:45+09:00 |

## 8. 실패 확인

- 기준 트리에서 이 시험이 CI 부하에서 20초 기한을 넘겨 `DEADLINE_EXCEEDED`가 나는 것을 CI 기록으로 확인했다(#106, 2026-12-06). 같은 실행의 core-svc 통합 묶음은 482초 걸렸고, 기본 기한은 `processImage`의 20초(152행)다.
- 로컬 Docker가 없어 20초 실패를 직접 재현하지 않는다. 기한 변경 뒤 CI `node / node`가 첫 확인이다.
- 시험 담당(2026-12-06, `opencode-cifix-image-test`): `services/core-svc/test-int/image-worker.int.test.ts` D-T35 ④(EXIF GPS)의 `processImage(key)`를 `processImage(key, 'IMAGE_KIND_PRODUCTION', 60_000)`으로 바꾸고, 그 위에 CI 부하·D-T35 ①과 같은 까닭을 한 줄 주석으로 남겼다. 단언·픽스처·헬퍼 기본값·다른 시험은 그대로다.
- 같은 시험의 시험 한도도 `120_000`으로 넓혔다. 통합 설정의 기본 `testTimeout`이 30초라, 호출 기한만 60초로 두면 Vitest가 30초에 먼저 끊어 `DEADLINE_EXCEEDED` 대신 `Test timed out`이 난다. D-T35 ①이 쓰는 `}, 120_000);`과 같은 꼴이다.
- 게이트: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 13(기존)으로 통과. `pnpm --filter @peaket/core-svc typecheck`는 이 작업 폴더에 `node_modules`·`dist`가 없어 돌리지 못했다(의존성 설치 몫은 CI).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 시험 고정 전 시험 리뷰 차례(ADR-0372)라 `[차례] … review 커밋이 없다`·`[구성] … review 커밋이 없다` 2건으로 실패한다. 리뷰 커밋이 붙기 전의 정상 결과다.

## 9. 리뷰

시험 리뷰(opencode-cifix-image-review, 2026-12-06). 본 것: 시험 커밋 `fe91a5499`의 바뀐 부분(`git show`·`git diff origin/develop..HEAD`), 이 계획, `services/core-svc/test-int/image-worker.int.test.ts`의 D-T35 ①·②·④, `services/core-svc/vitest.integration.config.mjs`, `docs/architecture.md` §8.6, `peaket-test-antipatterns`. 기준 트리는 이 가지 `fe91a5499`이고 제품 코드는 `origin/develop` `485e226e3`와 같다. CI 로그는 계획 §3·§8의 기록을 따랐고, 이 작업 폴더에서 통합 시험을 다시 돌리지 않았다.

- **바뀐 범위**: 커밋은 계획과 `image-worker.int.test.ts` 두 파일만 바꾼다. 시험 파일의 바뀐 줄은 D-T35 ④ EXIF GPS 시험의 `processImage(key)` → `processImage(key, 'IMAGE_KIND_PRODUCTION', 60_000)`(350~351행), 그 시험의 한도 `}, 120_000);`(361행), 한 줄 주석뿐이다. 단언(`IMAGE_STATUS_ACCEPTED`, `names.length`, `SECRET`·`exif|gps` 부재), 픽스처(`png(1200, 1600, exifWithSecret())`·`poster-exif-800x1000.jpg.b64`), `processImage` 기본값 20초(152행), 다른 D-T35 시험은 바뀌지 않았다. 제품 코드·워크플로·계획 밖 설정도 없다.
- **60초 근거**: D-T35 ①(229~259행)이 같은 1200×1600 입력에 이미 `processImage(..., 60_000)`과 시험 한도 120_000을 쓴다. D-T35 ②(800×1000 JPEG/WebP)는 기본 20초 그대로라 작은 입력의 기존 기한을 약하게 하지 않는다. 계획 §3·§8이 든 실패는 CI `node / node`의 `DEADLINE_EXCEEDED`이고, 산출물 단언 실패가 아니다.
- **시험 한도**: `vitest.integration.config.mjs`의 기본 `testTimeout`은 30초라, 호출 기한만 60초로 두면 30초에 `Test timed out`이 먼저 난다. D-T35 ④의 `}, 120_000);`은 D-T35 ①과 같은 꼴이고 gRPC 기한 60초를 가리지 않는다(60초를 넘기면 여전히 `DEADLINE_EXCEEDED`).
- **로컬 확인 한계**: 이 작업 폴더에는 Docker/PostgreSQL이 없어 통합 시험을 돌리지 않았다. 계획 §3·§8이 그 사실과 "기한 변경 뒤 CI `node / node`가 첫 확인"을 그대로 적고 있어, 통과를 미리 주장하지 않는다. 60초도 넘으면 제품 인코딩 성능·CI 자원 문제로 보고한다는 §6의 실패 시나리오도 맞다.
- **안티패턴**: 고정 대기·재시도·전역 `testTimeout` 인상·skip·내부 업무 로직 모킹이 없다. 한 시험의 gRPC 호출 기한과 그 시험의 한도만 넓혔다. 시험은 여전히 AVIF·WebP 산출물의 SECRET·exif|gps 부재를 정확한 값으로 본다.
- **게이트**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 13(기존). `git diff --check` 통과. `pnpm --filter @peaket/core-svc typecheck`는 이 작업 폴더에 `node_modules`·`dist`가 없어 돌리지 못했다(빌드된 작업 폴더가 아니다). `node tools/ci/roles-check.mjs --base origin/develop --head fe91a5499`는 시험 고정 전이라 `[차례]`·`[구성]` review 없음 2건으로 실패했고, 이는 계획 §8과 같은 정상 결과다. 리뷰 커밋을 붙인 뒤 같은 명령이 통과해야 한다.

지적: 없음.

**판정: 통과 — 시험 고정(지적 0).**
