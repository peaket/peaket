# 기능 계획: FIX-scanner-web-2026-12-23(스캐너 웹의 끊긴 연결과 빠진 기능)

- **무엇**: 2026-12-23 스캐너 웹 조사에서 찾은 문제를 모두 고친다(소유자 지시 "전부 차례로 고치기"). 검토 기록이고 규범이 아니다. 정본은 [offline-gate](../../features/offline-gate.md) §6~§9, [d5](../../design/d5-screen-blueprint.md) §8, [openapi](../../api/openapi.yaml), 결정은 [ADR-0521](../../adr/0521-scanner-app-live-wiring.md)이다. 다르면 정본이 이긴다.
- **바탕**: `develop` 490b93c36.
- **등급**: A. 입장 판정 기록과 예외 통과의 권한을 바꾼다(F-05-4·F-05-6과 같은 대상).
- **차례**: 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰 → 기록(ADR-0372·0381). 서버 몫(S)과 앱 몫(C)은 파일이 겹치지 않아 시험·구현을 두 담당이 나란히 한다.
- **묶음 나눔(2026-12-23)**: 서버 몫과 앱 몫은 서로 다른 담당이 처음부터 나란히 했다. 합치기 전에 묶음을 둘로 나눴다. 이 파일은 서버 몫과 함께 쓰는 §1~§5이고, 앱 몫의 기록은 [FIX-scanner-web-app-2026-12-23](FIX-scanner-web-app-2026-12-23.md)다.

## 1. 문제

| # | 문제 | 까닭 |
| --- | --- | --- |
| P-1 | 다른 회차 기록이 남으면 업로드가 모두 막힌다 | 서버는 한 묶음에 한 회차만 받는데 앱이 섞어 보낸다 |
| P-2 | 배치 없음·거부를 오프라인으로 보고 옛 회차 목록으로 스캔을 연다 | `#start`가 재로그인 밖의 모든 오류를 같은 길로 넘긴다 |
| P-3 | 카메라 영상이 안 보이고, 거부·고장을 알리지 않고, 판정마다 다시 켠다 | 영상이 1px이고 오류를 삼키며 판정 표시가 카메라 효과를 끈다 |
| P-4 | 화면 꺼짐 방지가 '켜짐'으로만 적혀 있다 | 부르는 코드가 없다 |
| P-5 | 예외 통과·확인 스캔·배치 바꾸기가 실제 화면에 없다 | 서버만 있고 앱이 잇지 않았다 |
| P-6 | 책임자가 만든 예외 통과도 세션이 끝난 뒤 올리면 403이고, 배치 구역·재입장 규칙이 예외 통과를 다시 거부로 바꾼다 | 서버가 요청의 역할만 보고, 판정 표의 '예외 통과는 정상' 줄을 지키지 않는다 |
| P-7 | 상태 띠·오류 화면·현장 관리에 퍼블리싱 값이 나온다 | 실제 연결에서도 `fixtures`를 읽는다 |
| P-8 | 이상 표시가 처음 20건에서 멈춘다 | 다시 받거나 다음 쪽을 읽지 않는다 |
| P-9 | 역할 유효 끝 뒤의 큐 비움 보고를 앱이 보내지 않는다. 로그아웃 뒤 남은 기록도 올리지 않는다 | 보고와 업로드가 로그인한 실행 고리에만 있다 |
| P-10 | 로그인 직후 로그아웃이 먹지 않고, 끝난 까닭·남은 건수를 알리지 않는다 | 같은 주소로 옮겨 화면이 그대로다 |
| P-11 | 목록 받기 한도, 판정 시간 지표, 데모 CSP·카메라 권한 헤더, 부스·등록 QR 읽기, 오프라인 배너·최근 판정·점검표가 없다 | 만들지 않았다 |

## 2. 공개 인터페이스

### 서버(S)

- openapi `ScannerToken` 200 응답에 선택 칸 `staff` {`nickname`?, `role`(gate_staff·gate_lead), `proxy`, `eventId`, `validFrom`, `validUntil`}. identity-svc가 승인한 세션에서 채운다. 닉네임을 못 읽으면 그 칸만 뺀다.
- `GET /v1/scanner/events/{eventId}/package`: 기기·회차마다 고정 60초 창에 3번 [가정]. 넘으면 429 `scanner-package-rate-limited`와 `Retry-After`(창이 끝날 때까지 남은 초, 1 이상). 포트 `PackageRateLimiter.take({ eventId, deviceId, nowMs }): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }>`, 구현 `MemoryPackageRateLimiter`·`RedisPackageRateLimiter`(키 `scanner:package:{eventId}:{deviceId}`, 셈과 만료를 한 Lua로). Redis 오류면 막지 않는다(현장 입장이 먼저다). `ScannerGate.package`의 세 번째 인자가 기기 ID다.
- `POST /v1/scanner/scans`의 예외 통과 권한은 **기록마다** 그 기록의 `scannerSessionId`로 본다. 지금 세션의 기록이면 요청의 역할·대리 여부, 아니면 `ScannerSessionCheck.check`의 `role`·`proxy`다. 세션이 끝났어도(`valid: false`) 역할이 `gate_lead`이고 대리가 아니며 회차와 기기가 맞으면 받는다. 세션을 못 찾거나 일반 스태프·대리면 지금처럼 403 `scanner-override-forbidden`이다. 확인 호출이 실패하면 503 `scanner-auth-unavailable`이다(앱이 다시 보낸다). 확인 스캔(`VERIFY`)도 같은 권한을 본다.
- 저장소 판정: 예외 통과는 티켓이 있고 취소가 아니면 `PASS`와 보낸 사유(`OVERRIDE_*`)를 그대로 남기고 `OVERRIDE_REVIEW`를 단다. 구역·배치 모드·재입장·이미 입장으로 바꾸지 않는다.
- `GateStatus.devices`(스캐너 경로만)에 그 회차에 배치가 없는 같은 파트너의 ACTIVE 기기를 `placement` 없이 더한다. 배치한 기기가 앞, 그다음 이름 차례다.

### 앱(C) — `apps/scanner/src`

| 파일 | 내보내는 것 |
| --- | --- |
| `sync/upload-groups.ts` | `splitUploadGroups(records, sessionEventId?): { records, withToken }[]`. 회차별로, 그 안에서 `OVERRIDE`·`VERIFY`와 그 밖을 가른다. 토큰은 그 회차가 `sessionEventId`일 때만. 차례는 처음 나온 차례 |
| `sync/uploader.ts` | `ScanUploaderDeps`에 선택 칸 `sessionEventId(): string \| undefined`. 한 묶음의 4xx(401, 기기 폐기·미등록 밖)는 그 묶음만 미루고 다음 묶음으로 간다. 연결 끊김·5xx·429는 멈춘다 |
| `sync/background-sync.ts` | `runBackgroundUpload`도 같은 가르기·이어 가기 |
| `judge/scan-flow.ts` | `eventIdOf(token)`(클레임 `evt`), `runScan`에 `mode?: 'ENTRY' \| 'VERIFY'`. 확인 스캔은 `method: 'VERIFY'`로 큐에 쓰고 입장 상태를 바꾸지 않는다 |
| `judge/judge.ts` | `judgeScan`에 `mode?`. `VERIFY`는 9단계(입장 상태)를 건너뛴다. 거부 결과에 `seatLabel?`(목록에 있는 티켓) |
| `judge/verify-mode.ts` | `class VerifyMode { arm(nowMs); active(nowMs): boolean; cancel(); take(nowMs): 'ENTRY' \| 'VERIFY' }`. 60,000ms에 꺼진다(60,000ms 정각은 꺼짐). `take`는 한 번 쓰면 꺼진다 |
| `judge/override.ts` | `OVERRIDE_REASONS`(코드와 이름 다섯), `findOverrideTickets(state, query, limit = 10)`(공백·대소문자를 무시한 부분 일치, 빈 검색은 빈 목록, 취소 상태는 `blocked: true`, 입장 기록이 있으면 `entered: true`), `runOverride(...)`(`runScan`과 같은 쓰는 차례, `method: 'OVERRIDE'`, 메모 100자, 취소 티켓은 던지지 않고 `{ recorded: false }`) |
| `app/start-outcome.ts` | `startOutcomeOf({ error, stored, sessionEventId }): { kind: 'relogin' } \| { kind: 'offline' } \| { kind: 'blocked'; setupState; retryAfterSec? }` |
| `app/camera.ts` | `cameraFailureOf(error): 'denied' \| 'broken'` |
| `app/wake-lock.ts` | `createWakeLock({ api, onStatus })` → `{ start(), stop(), visible() }`, 상태 `'on' \| 'off' \| 'unsupported'` |
| `app/strip-view.ts` | `stripViewOf({ view, staff, online, nowMs })`: 이름·역할·구역·모드·연결 글·대기 수. 모르는 값은 뺀다 |
| `sync/device-sync.ts` | `class DeviceSync`: 로그인과 상관없이 남은 기록 올리기와 마감 보고. `tick()` |
| `storage/package-store.ts` | `DeviceMeta.closeReports?: { eventId, roleEndsAtMs }[]` |
| `api/client.ts` | `putPlacement(eventId, deviceId, { gateZone, mode }, version)`(If-Match `"판"`, 없으면 `"0"`), `flags`가 다음 쪽을 끝까지(쪽 100건, 5쪽 상한), `ScannerApiError.retryAfterSec` |
| `api/qr-codes.ts` | `boothCodeFromQr(raw)`, `enrollmentCodeFromQr(raw)`(등록 주소 또는 코드 글자). 모양이 틀리면 `undefined` |
| `telemetry/judge-rum.ts` | 판정 시간을 모아 `/_t/rum`으로 60초마다(`marks.scan_judge_ms`, 경로 `/scan`). 오프라인·실패면 최근 500건까지 메모리에 남긴다 |

- ds `CameraView`에 선택 칸 `media`(네모 뒤에 까는 영상)를 더한다.

## 3. 수용 기준

| ID | 기준 |
| --- | --- |
| SW-01 | 회차 A 기록이 남은 기기로 회차 B에 로그인해 스캔하면, A는 토큰 없이, B는 토큰과 함께 따로 올라가 큐가 빈다. A가 403이어도 B는 올라가고 A는 남는다. 서비스 워커 업로드도 같다 |
| SW-02 | 근무 준비·목록이 409 `no-placement`면 '배치 없음', 429면 '목록 받기 제한'(`Retry-After`초 뒤 버튼이 열림), 403이면 '목록 받기 거부', `device-unregistered`·`device-revoked`면 '미등록·폐기 기기'다. 저장한 목록이 있어도 판정을 열지 않는다. [배치 다시 확인하기]·[목록 다시 받기]가 다시 부른다 |
| SW-03 | 연결 끊김·5xx이고 저장한 목록의 회차가 토큰의 회차와 같을 때만 저장한 목록으로 판정한다. 근무 준비 화면에서도 [스캔 시작]이 열린다. 회차가 다르면 '준비 중'에 연결 안내와 [다시 시도]를 보인다 |
| SW-04 | 판정 화면에 카메라 영상이 네모 뒤에 보인다. 판정을 세 번 해도 카메라 요청은 한 번이다. 판정이 보이는 2초 동안 새 프레임을 읽지 않는다. 화면을 떠나면 카메라를 끈다 |
| SW-05 | 카메라 권한을 기다리면 '카메라 권한 대기', 거부하면 같은 화면에 권한 안내와 [카메라 다시 켜기], 장치 오류나 도중 끊김이면 일반 스태프는 '예비 기기로 바꾸거나…'와 [카메라 다시 켜기], 책임자는 예외 통과 입력을 본다 |
| SW-06 | 근무 준비·판정 화면에서 화면 꺼짐 방지를 걸고, 화면이 다시 보이면 다시 건다. 화면에는 실제 상태(켜짐·꺼짐·지원 안 함)를 적는다 |
| SW-07 | 책임자(대리 아님)만 [예외 통과]·[확인 스캔]을 본다. 예외 통과는 좌석 표시로 찾은 티켓과 사유를 골라야 기록되고, 기록 뒤 통과 화면과 소리가 나며 오프라인에서도 된다. 취소 티켓은 고를 수 없고, 이미 입장한 티켓은 알린 뒤 고를 수 있다 |
| SW-08 | 확인 스캔은 다음 한 번만 적용되고 60초가 지나면 풀린다. 이미 입장한 티켓도 유효하면 통과와 '입장 기록 안 함'으로 보이고, 입장 상태는 그대로다. 현장 관리의 [확인 스캔하기]는 확인 스캔을 켠 판정 화면으로 간다 |
| SW-09 | 서버: 책임자 세션에서 만든 예외 통과·확인 스캔은 그 세션이 끝난 뒤 기기 인증만으로 올려도, 다른 스태프의 토큰으로 올려도 받는다. 일반 스태프·대리·모르는 세션이면 403이고 아무것도 저장하지 않는다. 확인 호출이 실패하면 503이다 |
| SW-10 | 서버: 예외 통과는 다른 구역, 퇴장 기록 없음, 이미 입장이어도 `PASS`와 사유가 남고 표시는 `OVERRIDE_REVIEW`뿐이다. 취소 티켓이면 `REJECT`와 `AFTER_CANCEL`·`OVERRIDE_REVIEW`다. 메모리와 PostgreSQL 저장소가 같다 |
| SW-11 | 현장 관리 기기 탭에서 기기·구역·모드를 골라 배치를 바꾼다. 성공하면 표가 새로 고쳐진다. 412면 새 목록을 받고 다시 고르게 하고, 422·503·오프라인은 까닭을 보인다. 퇴장은 재입장 허용 회차에서만 고를 수 있다. 배치 없는 같은 파트너 기기도 나온다(서버) |
| SW-12 | 이상 표시는 60초 변경분마다, 그리고 `FLAG` 변경이 오면 다시 받고 100건이 넘어도 모두 보인다. 현장 관리에서 처리한 결과가 근무 화면의 표에도 보인다. 종류는 우리말로 적는다. 오프라인에서 돌아오면 저절로 다시 받는다 |
| SW-13 | 실제 연결 화면 어디에도 `fixtures`·`manage-demo` 값이 보이지 않는다. 상태 띠는 로그인한 사람의 닉네임·역할(대리면 대리)·이 기기의 구역·모드·실제 연결·실제 대기 수다. 모르는 값은 자리를 비운다. 새 버전 안내는 기다리는 새 판이 있을 때만 나온다 |
| SW-14 | 서버: 토큰 응답의 `staff`가 승인한 세션의 역할·대리·회차·유효 시간과 닉네임을 준다. 닉네임 조회가 실패해도 로그인은 된다. 앱은 승인 화면에 닉네임·역할·유효 끝을 보인다 |
| SW-15 | 로그인 승인 화면의 [안전하게 로그아웃]은 토큰을 지우고 새 확인 코드 화면으로 간다. 세션이 끝나 로그인 화면으로 가면 아는 까닭(근무 시간 끝, 기기 폐기, 그 밖)을 보이고, 로그아웃 때 못 올린 건수를 적는다 |
| SW-16 | 로그아웃·만료 뒤 로그인 화면에 있어도 남은 기록이 기기 인증으로 올라간다. 로그인한 실행 고리가 돌면 이쪽은 쉰다 |
| SW-17 | 준비 보고를 한 회차마다 역할 유효 끝을 기기에 적어 두고, 그 시각(서버 시각 보정)부터 그 회차의 남은 기록이 0건이면 기기 인증만으로 큐 비움 보고를 한 번 한다. 204면 지우고, 409·403 폐기면 지우고, 그 밖은 다시 보낸다. 끝난 지 48시간 [가정]이 지나면 버린다. 유효 끝 1ms 전에는 보내지 않는다. 새로고침·로그아웃 뒤에도 이어진다 |
| SW-18 | 서버: 60초에 네 번째 목록 요청은 429 `scanner-package-rate-limited`와 `Retry-After`다. 다른 기기·다른 회차는 따로 센다. Redis가 죽으면 준다 |
| SW-19 | 부스 코드와 기기 등록 코드를 카메라로 읽는다. 읽으면 부스는 바로 확인하고 등록은 입력 칸을 채운다. 모양이 틀린 QR은 알리고 계속 읽는다. 손으로 넣는 길은 남는다 |
| SW-20 | 판정 화면에 오프라인 배너(마지막 변경분 뒤 지난 시간)와 변경분 지연을 보이고, 태블릿에는 이 기기의 최근 판정 10건 [가정]을 보인다(메모리에만). 현장 관리 기기 탭에 준비 점검 셋을 두고 '모든 기기 준비'는 서버 값으로 정한다 |
| SW-21 | 판정 시간을 `/_t/rum`으로 보낸다. 티켓·기기·계정 값은 싣지 않는다. 실패해도 판정에 영향이 없다 |
| SW-22 | 데모 nginx의 스캐너 응답 헤더가 생성기 `staticAppHeaders('scanner')`와 같은 뜻이다(출처의 데모 포트만 다름). `'wasm-unsafe-eval'`과 `Permissions-Policy: camera=(self)`가 있고, 그 CSP에서 앱이 뜬다 |
| SW-23 | 변경분에 `hasMore`가 있으면 남은 쪽을 이어 받는다. 읽지 못한 키(`resyncRequired`)가 있으면 다음 동기화에 전체 목록을 다시 받는다 |

## 4. 시험 자리

- 서버(S): `services/ticket-svc/test/scanner-override-authority.test.ts`, `scanner-package-limit.test.ts`, `scanner-gate-devices.test.ts`, `services/ticket-svc/test-int/scanner-web-fix.int.test.ts`, `services/identity-svc/test/scanner-token-staff.test.ts`, `deploy/workloads/test/scanner-demo-headers.test.mjs`. 있던 시험이 '남은 예외 통과는 403'처럼 바뀐 규칙을 단언하면 시험 담당이 함께 고치고 까닭을 적는다.
- 앱(C): 순수 모듈마다 `apps/scanner/test/*.test.ts`(`package.json`의 `test` 목록에 더하는 것도 시험 담당), 화면은 `tools/web-checks/scanner-scan/live-wiring.spec.mjs`(운영 빌드, `page.route` 대역).
- 시험 이름은 `O-T54 SW-NN ① …` 꼴이다.

## 5. 보안·운영 확인

- **보안**: 예외 통과의 권한은 넓히지 않는다. 누가 올렸는지가 아니라 누가 만들었는지(기록의 세션)로 본다. 세션 ID는 기기 증명과 묶어 확인하므로(`CheckScannerSession`이 기기 ID를 함께 본다) 다른 기기가 책임자 세션 ID를 적어 보내도 403이다(ASVS 8.2.1·8.2.2). 목록 한도는 2.4.1, 헤더는 3.4.3이다. 기기 저장소에 스태프 닉네임이 더해진다(세션과 함께 지운다, 14.3.3). 관람객 개인정보는 더하지 않는다.
- **운영**: 새 지표는 없다. `scanner_auth_rejections_total`과 `ticket_scanner_queue_reports_total{result="empty"}`가 역할 유효 끝 뒤에도 오르는지, `ticket_entry_closes_total{reason="ALL_REPORTED"}`가 나오는지 본다(offline-gate §7.4).

## 실패 확인

## 시험 결과

## 리뷰

### 시험 리뷰

### 구현 리뷰

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | b2da57b1-4b68-4517-91dd-f7c0f4d5f0bf | claude-opus-5-6 | 2026-12-23T09:12+09:00 | 2026-12-23T13:49+09:00 |
| test | a066a9fd9b9e01f1b | claude-opus-5-6 | 2026-12-23T09:32+09:00 | 2026-12-23T10:33+09:00 |
| review | a3f9b1b47b585db6c | claude-opus-5-6 | 2026-12-23T09:36+09:00 | 2026-12-23T10:34+09:00 |
| impl | ab9473e6176b2d5cf | claude-opus-5-6 | 2026-12-23T10:10+09:00 | 2026-12-23T10:45+09:00 |
| review | affee146f79c6185b | claude-opus-5-6 | 2026-12-23T10:22+09:00 | 2026-12-23T10:50+09:00 |
