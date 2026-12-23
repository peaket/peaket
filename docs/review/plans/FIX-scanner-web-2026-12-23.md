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
- `GateStatus.devices`(스캐너 경로만)에 그 회차에 배치가 없는 같은 파트너의 ACTIVE 기기를 `placement` 없이 더한다. 배치한 기기가 앞이고 각각 이름 차례다. 메모리 저장소도 `placement.version`을 준다(앱이 If-Match에 쓴다).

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

- **시험 뒤 정한 것(2026-12-23)**: 근무 준비(`shift`)가 409 `no-placement`를 준다. 목록(`package`)은 배치를 보지 않는 지금 동작 그대로이고, 앱은 어느 쪽이든 409 `no-placement`면 '배치 없음'으로 읽는다(모르는 종류의 409는 '목록 받기 거부'). 늦게 올라온 더 이른 예외 통과는 먼저 저장된 늦은 QR 입장을 중복으로 내린다(지금 규칙).
- **서버 구현 리뷰 뒤 정한 것(2026-12-23)**: IR-01 배치를 먼저 보고, 세션은 같은 때 8개까지 나란히 확인한다. IR-02 계정과 유효 시간이 없는 답은 모르는 세션이다(`OUT_OF_SESSION`을 달고 올린 사람의 계정을 적지 않는다). IR-03·IR-04는 남는 한계로 둔다(ADR-0521). IR-05 core-svc에 닿지 못하면 ticket-svc의 회차 정책 사본(`scanner_event_policy`)을 쓰고, 사본도 없을 때만 불허로 본다. IR-06 시각과 번호가 모두 같으면 두 저장소 모두 먼저 저장된 기록이 정상이다. IR-07은 두지 않고 그대로 둔다(실패한 요청도 부담이다). IR-08 한도 저장소 오류는 경고 로그 `scanner-package-limit.unavailable`을 1분에 한 번까지 남긴다. IR-09 `/assets/`에도 같은 보안 헤더를 단다.
- **앱 시험 리뷰 뒤 정한 것(2026-12-23)**: ① '모든 기기 준비'는 그 회차에 배치된 기기만 센다. 배치된 기기가 없으면 꺼짐이다. ② 근무 준비 응답이 없을 때(오프라인으로 다시 켬)의 역할은 저장한 세션의 `staff`(역할·대리)로 정하고, 그것도 없으면 일반 스태프로 본다. ③ SW-22의 '그 CSP에서 앱이 뜬다'는 화면 시험이 `staticAppHeaders('scanner')`를 실은 문서로 본다(로그인·근무 준비·판정 화면에서 CSP 위반 0건, 카메라와 Worker가 돈다). ④ 목록에 없는 4xx는 오프라인이 아니라 막힘이다('목록 받기 거부'). ⑤ 부스 QR은 읽은 뒤 결과가 나올 때까지, 그리고 같은 코드는 다시 요청하지 않는다.
- **앱 구현 리뷰 뒤 정한 것(2026-12-23)**: 열셋을 모두 고친다.
  - IR-10: 새 승인을 저장하면 도는 세션을 먼저 끝내고(세대를 올림) 새 세션으로 뜬다. 승인 화면의 로그아웃도 도는 세션을 끝낸다.
  - IR-11: 통과 뒤에는 그 티켓의 입장 상태 한 줄만 쓴다. `PackageStore.saveEntry(eventId, ticketId, entry)`를 더하고, 저장한 회차가 `eventId`와 다르면 쓰지 않는다. 변경분은 여러 쪽을 메모리에서 합친 뒤 바뀐 줄만 한 번 저장한다. 크롬이 한 DB의 쓰기를 하나씩만 돌려 판정이 이 저장을 기다릴 수 있으므로, 저장이 목록 크기에 비례하지 않게 해 짧게 둔다(구현 담당의 이의로 고침). 저장 도중의 입장 상태는 잃지 않는다. 티켓 20,000장에서 통과 한 번의 저장이 목록 크기에 비례하지 않아야 한다.
  - IR-12: 3초 안에 읽은 QR 글자를 모두 기억하고, 지난 것은 지운다.
  - IR-13: 확인 스캔을 켠 뒤에 읽은 프레임만 확인 스캔이다. '다시 찍기'는 남은 시간을 이어 간다(처음부터 다시 세지 않는다). 화면의 '대기' 표시와 실제 적용은 같은 값을 본다.
  - IR-14: 예외 통과·확인 스캔 묶음은 `scannerSessionId`마다 가른다.
  - IR-15: 요청마다 시간 제한을 둔다: 보통 10초, 업로드 20초, 전체 목록 30초 [가정]. 지나면 연결 끊김과 같다. 잠금은 요청이 끝나면 풀린다.
  - IR-16: 시도한 적이 있는데 남은 기록이 있으면 '업로드 실패'다. 로그아웃의 되풀이는 한 바퀴에서 줄어든 것이 없으면 멈춘다.
  - IR-17: 근무 준비를 새로 받았는데 목록만 5xx면, 같은 회차의 저장한 목록에 새 배치를 쓴다.
  - IR-18: 마감 보고의 204에 실린 `Date` 머리가 역할 유효 끝보다 이르면 지우지 않고 다시 보낸다. `Date`를 읽지 못하면 시각 보정이 있을 때만 지운다.
  - IR-19: 갱신 뒤에도 고른 표시가 남아 있으면 그대로 고른다. IR-20: 로그인 뒤 새 화면의 h1로 초점을 옮긴다. IR-21: 끝난 까닭은 서버가 폐기라고 답했을 때만 폐기다. IR-22: 판정 Worker를 읽지 못하면 카메라 고장과 같은 안내로 닫는다.
  - IR-23: 전체 목록을 다시 받을 때마다 그 뒤에 근무 준비를 한 번 더 받아 판이 큰 배치를 쓴다(offline-gate §6.3 '변경분 판 1' 끝의 차례). 그 근무 준비가 연결 끊김·5xx로 실패하면 목록은 쓰되 다시 받기 표시를 남겨 다음 동기화가 이어 한다. 409 `no-placement`·403이면 SW-02대로 막는다.
  - IR-24: 배치의 판은 같은 세션에서 `shift`나 변경분으로 받은 배치끼리만 견준다. 저장소에서 읽은 배치는 서버의 `shift`를 처음 받으면 판과 상관없이 버린다(기기를 다시 등록하면 판이 1부터다).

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

### 서버

구현 전 트리(dba296267)에서 돌렸고, 시험 리뷰 RV-01~RV-08을 고친 뒤 ticket-svc 몫을 다시 돌린 수다. 실패는 모두 아래 까닭의 단언 실패이고, 불러오기 오류나 준비 단계 실패는 없다. `tsc --noEmit`은 ticket-svc가 통과한다.

| 명령 | 결과 | 실패한 까닭 |
| --- | --- | --- |
| `pnpm --filter @peaket/ticket-svc test test/scanner-override-authority.test.ts` | 28개 중 18개 실패 | SW-09: 끝난 책임자 세션의 기록이 403이고, `VERIFY`는 권한을 보지 않아 200이며, 책임자 토큰이면 남의 기록도 200이고, 확인 실패가 503이 아니다. SW-10(메모리): 다른 구역·모드·모르는 키가 `REJECT`, 이미 입장이 `DUPLICATE`, 퇴장 기록 없음이 `NO_EXIT`, 입장 기록 없는 퇴장이 `CHECK`이고, 늦게 온 이른 QR이 예외 통과를 내린다 |
| `… test test/scanner-package-limit.test.ts` | 8개 중 8개 실패 | `MemoryPackageRateLimiter`·`RedisPackageRateLimiter`가 없고, 목록 요청이 한도를 부르지 않는다 |
| `… test test/scanner-gate-devices.test.ts` | 4개 중 3개 실패 | 배치 없는 기기가 목록에 없고 차례가 기기 ID·넣은 차례다 |
| `… test test/scanner-manage-http.test.ts` | 4개 중 1개 실패 | 있던 시험을 새 규칙으로 고친 것(아래). 메모리 저장소가 `placement.version`을 주지 않는다. 그 뒤의 수(입장 6, 거부 0, 표시 6·3)는 이 단언에서 멈춰 아직 돌지 않는다 |
| `pnpm --filter @peaket/identity-svc test test/scanner-token-staff.test.ts` | 4개 중 4개 실패 | 토큰은 200인데 응답에 `staff`가 없다 |
| `pnpm --filter @peaket/ticket-svc test:integration test-int/scanner-web-fix.int.test.ts` | 26개 중 22개 실패 | 위와 같은 까닭이 PostgreSQL·Valkey·`start()` 조립에서도 난다 |
| `node --test deploy/workloads/test/scanner-demo-headers.test.mjs` | 4개 중 4개 실패 | CSP에 `'wasm-unsafe-eval'`이 없고 지시문이 다르며 `Permissions-Policy`가 없다 |

처음부터 통과하는 시험은 바뀌지 않는 규칙을 지키는 것이다: SW-09 ③·④·⑤(예외 통과)·⑥(예외 통과)·⑨·⑩, SW-10 ⑥·⑨·⑩·⑬, SW-11 ④.

**바뀐 규칙 때문에 고친 있던 시험**

- `scanner-manage-http.test.ts` 'SCR-052 책임자는 기기 현황의 모든 칸과…': 같은 티켓을 두 번 예외 통과하면 두 번째가 `ALREADY_IN`·`DUPLICATE`가 된다고 단언했다. 이제 거부로 바꾸지 않으므로(ADR-0521 결정 3) 입장 5 → 6, 거부 1 → 0, 미처리 표시 7 → 6과 4 → 3이다. 배치한 기기의 `placement`에 `version: 1`도 더했다. 메모리 저장소도 PostgreSQL처럼 판을 주기로 정했고 앱이 If-Match에 쓴다(RV-01).
- `device-approval.test.ts` '승인하면 세션을 만들고…': 토큰 응답이 세 칸뿐이라고 단언했다. `staff`를 떼고 나머지가 세 칸뿐인지 그대로 본다. 값은 `scanner-token-staff.test.ts`가 본다.
- '예외 통과는 책임자만 403' 시험 셋(`scanner-gate`·`scanner-gate-http`·`scanner-gate-regression`)은 고치지 않았다. 세션 확인 포트가 없는 조립이라 지난 세션을 찾지 못해 403인 것이 새 규칙에서도 맞다.

**계획에 없어 시험이 정한 것**(구현이 맞춘다)

- 한도 포트를 넣는 칸 이름은 `ScannerWiring.packageLimiter`다(`limiter`는 이미 등록 시도 제한이 쓴다). 두 구현은 `modules/scanner/index.ts`가 내보내고, 생성자는 `new MemoryPackageRateLimiter()`, `new RedisPackageRateLimiter(redis)`다.
- 닉네임은 `SessionStore.signupStateOf`나 `profileOf`(`account.nickname`)로 읽는다. 있던 시험이 `new PollScannerToken(store, registry, signer, clock)`로 만들므로 새 인자는 선택이어야 한다.
- 기기 목록은 배치한 기기끼리도, 배치 없는 기기끼리도 이름 차례다.
- 세션 답에 회차가 없거나 세션 확인 포트가 없으면 책임자로 보지 않는다(403).
- 저장한 예외 통과는 나중에 온 더 이른 QR 입장도 거부로 내리지 못한다.

**구현 리뷰 재현**(구현 4448bf9cd에서 돌렸다. 단위 세 파일은 64개 중 11개, 통합은 37개 중 9개, 데모 헤더는 6개 중 2개가 실패한다. 실패는 모두 단언 실패다)

| 지적 | 시험 | 지금 구현에서 |
| --- | --- | --- |
| IR-01 | SW-09 IR-01 ①(배치 없는 기기는 세션 확인 0번) | 실패. 확인이 먼저라 403이 아니라 503이다 |
| IR-01 | SW-09 IR-01 ②(세션 20개를 같은 때 8개까지) | 실패. 겹친 호출이 1개다 |
| IR-02 | SW-09 IR-02 ①(메모리)·②(PostgreSQL) | 실패. `OUT_OF_SESSION`이 붙지 않는다 |
| IR-02 | `scanner-gate-regression` '세션 창 안 기록은…' | 실패. 모르는 세션의 대역을 '던진다'에서 진짜 답 `{ valid: false }`로 고쳤다 |
| IR-05 | SW-10 IR-05 ①·②(사본이 허용, 답이 없음·던짐) | 메모리·PostgreSQL 모두 실패. 허용 회차인데 `DUPLICATE`다 |
| IR-05 | SW-10 IR-05 ③(사본이 불허·없음) | 둘 다 통과. 바뀌지 않는 쪽을 지킨다 |
| IR-06 | SW-10 IR-06 ①(QR과 QR) | 둘 다 실패. 메모리는 둘 다 정상으로, PostgreSQL은 먼저 저장된 쪽을 내린다 |
| IR-06 | SW-10 IR-06 ②(QR 뒤 예외 통과) | 메모리는 통과, PostgreSQL은 실패 |
| IR-06 | SW-10 IR-06 ③(예외 통과 뒤 QR) | 둘 다 실패. QR에 중복 표시가 없다 |
| IR-08 | SW-18 IR-08 ①(단위)·②(`start()`의 로그) | 실패. 경고가 없다 |
| IR-09 | SW-22 IR-09 ①·②(`/assets/`) | 실패. CSP와 `Permissions-Policy`가 없다 |

재현 시험 리뷰(RV-24~26) 뒤 더한 것: SW-10 IR-05 ④(core-svc 답이 사본과 다르면 core-svc 값), SW-10 IR-06 ①~③에 나중 기록의 ID가 더 큰 짝과 더 작은 짝, SW-09 IR-01 ③(확인에 실패한 QR과 책임자 예외 통과는 200)·④(403감과 503감이 섞이면 403). IR-05 ④와 IR-01 ③·④는 4448bf9cd의 동작을 지키는 시험이라 실패를 본 적이 없다. 이것들은 구현이 고쳐지는 중인 트리에서만 돌렸다(단위 세 파일 68개 모두 통과, 통합은 타입 검사만).

IR-08에서 시험이 정한 것: 경고는 `new RedisPackageRateLimiter(redis, { alert })`로 넣는다. `alert(message, fields)`는 `ScannerWiring.alert`와 같은 모양이고, 1분은 `take`의 `nowMs`로 잰다. 기기·회차가 달라도 함께 센다.

## 시험 결과

### 서버

2026-12-23 구현 뒤. 시험 파일은 고치지 않았고 시험 이의는 없다.

| 기준 | 바꾼 것 |
| --- | --- |
| SW-09 | `ScannerGate.scans`가 기록의 세션을 묶음마다 한 번씩만 찾고(지금 세션은 요청 값, 나머지는 `CheckScannerSession`에 기기 ID와 함께), 예외 통과·확인 스캔이 하나라도 책임자 본인 세션의 것이 아니면 저장 전에 403이다. 확인 호출만 실패했으면 503이고, 한 묶음에 둘이 섞이면 다시 보내도 받지 못하므로 403이 먼저다 |
| SW-10 | 메모리·PostgreSQL 저장소가 취소 확인 뒤 예외 통과를 바로 `PASS`로 둔다. 늦게 온 더 이른 기록은 QR 입장만 중복으로 내리고 예외 통과는 내리지 않는다 |
| SW-11 | `gateStatus`가 배치 없는 같은 파트너의 `ACTIVE` 기기를 `placement` 없이 뒤에 붙이고 이름 차례로 준다. 메모리 저장소도 `placement.version`을 준다. 파트너 콘솔 경로는 그대로다 |
| SW-14 | 승인 값에 유효 시작을 더하고 토큰 응답에 `staff`를 싣는다. 닉네임을 못 읽으면 경고 로그만 남기고 그 칸을 뺀다. 배포 때 Redis에 남은 옛 승인 값(수명 5분)은 유효 시작이 없어 `staff`를 통째로 뺀다 |
| SW-18 | `MemoryPackageRateLimiter`·`RedisPackageRateLimiter`를 더하고 `start()`가 Redis 유무로 고른다 |
| SW-22 | 데모 `scanner.conf`를 생성기 값에 맞췄다. 지금 CSP에는 팬 API 출처가 없어 `PEAKET_SCANNER_WEB_API_ORIGIN` 인자는 받아 두기만 한다(빌드 계획 시험이 그 인자를 요구한다) |

데모 시나리오 S8(`tools/local/demo/runner.mjs`)은 고치지 않았다. 확인 스캔을 올리는 하늘의 배정은 `gate_lead`이고 대리가 아니며 자기 토큰으로 올린다(시드와 코드로 확인, 데모 무대에서는 돌리지 않았다).

| 명령 | 결과 |
| --- | --- |
| `pnpm --filter @peaket/ticket-svc test` | 671개 통과 |
| `pnpm --filter @peaket/identity-svc test` | 첫 실행은 893개 중 2개가 5초 시간 초과(`tenant-rate-limit-wiring` D-T50 ⑦, `terminated-session-consume` I-T3 ③-6). 그 둘만 돌리면 통과하고, 전체를 다시 돌리면 893개 통과. 변경 전 트리에서는 돌려 보지 않았다 |
| `pnpm --filter @peaket/ticket-svc test:integration scanner gate booth` | 18파일 112개 통과(`scanner-web-fix` 포함) |
| `… test:integration entry-close` | 3파일 32개 통과 |
| `pnpm --filter @peaket/identity-svc test:integration` 가운데 `device-approval`·`scanner-sessions-self` | 15개·8개 통과 |
| `turbo run typecheck`(ticket·identity·ops·purchase·core) | 통과 |
| `node --test deploy/workloads/test/scanner-demo-headers.test.mjs tools/local/demo-images.test.mjs` | 21개 통과 |
| `eslint services/ticket-svc/src services/identity-svc/src` | 통과 |
| 고정한 nginx 이미지로 `nginx -t`와 `GET /scan` | 설정이 맞고, 받은 응답 앞부분에서 CSP·Reporting-Endpoints·Referrer-Policy·COOP을 봤다 |

기기 목록 쿼리의 실행 계획(EXPLAIN)은 재지 않았다. 새 갈래는 파트너와 상태로 거르고 그 두 칸이 앞인 색인(`scanner_device_promoter_status_idx`)이 있다.

**리뷰 반영**(2026-12-23, IR-01·02·05·06·08·09. IR-03·04·07은 정한 대로 고치지 않았다)

- IR-01: 배치 확인 뒤에 세션을 확인하고, 지난 세션은 같은 때 8개까지 나란히 묻는다.
- IR-02: 계정도 유효 시간도 없는 답은 모르는 세션으로 본다. 두 저장소는 올린 사람의 계정을 지금 세션의 기록에만 적는다.
- IR-05: core-svc가 답하지 않을 때만 정책 사본을 읽어 업로드를 판정한다. 사본도 없으면 불허다.
- IR-06: 시각과 번호가 모두 같으면 두 저장소 모두 먼저 저장된 기록이 정상이다.
- IR-08: `RedisPackageRateLimiter`가 `alert`로 `scanner-package-limit.unavailable`을 1분에 한 번까지 남기고, `start()`가 경고 로그에 잇는다.
- IR-09: 데모 `/assets/` 응답에도 문서와 같은 보안 헤더를 단다.

| 명령(고정된 재현 시험 e8c48cd8a 트리) | 결과 |
| --- | --- |
| ticket-svc 단위 전체 | `--maxWorkers=4`로 688개 통과. 기본 병렬로 돌린 세 번은 1~5개가 실패했다. 5초 시간 초과(실행마다 다른 파일)와 `admission-devices-http` 'PUT activation…'의 단언 실패다. 뒤의 것은 고정 시계에서 기기 셋의 차례가 무작위 ID로 갈려 가끔 실패하는 시험이고(따로 돌려도 5번에 1번), 이번에 고친 코드를 지나지 않는다 |
| `test:integration scanner-web-fix scanner-f055` | 63개 통과(새 재현 시험 포함) |
| `test:integration scanner gate booth entry-close device-key ticket-event-outbox` | 재현 시험이 더해지는 동안 돌렸다. 24파일 180개 중 179개 통과. `scanner-f055` O-T37 ①이 기기 등록 gRPC의 `INTERNAL`로 한 번 실패했고 까닭은 찾지 못했다. 다시 돌리면 통과한다(위 줄) |
| 데모 헤더와 `demo-images` 시험, `tsc --noEmit`, 바꾼 파일 ESLint | 23개 통과, 통과, 통과 |

## 리뷰

### 시험 리뷰

#### 서버

대상은 186b64166이다. 바뀐 시험과 지금 구현을 읽어 견주고, 단위 시험 다섯 파일과 데모 헤더 시험을 돌렸다. 통합 시험은 돌리지 않고 읽기만 했다. 경로 머리 `T/`는 `services/ticket-svc/test/`, `TI/`는 `services/ticket-svc/test-int/`다.

**고정 전에 꼭 고칠 것**

| 번호 | 심각도 | 파일:줄 | 지적 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| RV-01 | 높음 | `T/scanner-manage-http.test.ts:216`, `T/scanner-gate-devices-contract.ts:36` | §2는 메모리 저장소도 `placement.version`을 준다고 정했다(앱이 If-Match에 쓴다). 있던 시험은 `placement`가 `{ gateZone, mode }`와 똑같아야 한다고 단언해, 판을 더한 옳은 구현이 떨어진다. 새 계약은 `toMatchObject`에 판이 없어, 판을 빠뜨린 구현이 통과한다 | 216줄의 기대값에 `version: 1`을 더한다. 계약 ①의 배치한 기기에도 `version: 1`을 단언해 메모리와 PostgreSQL을 같이 본다. '바뀐 규칙 때문에 고친 있던 시험'에 까닭을 적는다 |
| RV-02 | 중간 | `TI/scanner-web-fix.int.test.ts:187-193`·`:287`, `T/package-rate-limiter-contract.ts:26-30` | Redis 구현의 남은 초는 어디서나 1~60인지만 본다. 늘 60을 주는 구현이 통과한다. 정확한 값은 메모리 구현만 본다. §2의 뜻은 '창이 끝날 때까지 남은 초'다 | ⑨에서 만료를 2,000ms로 줄인 뒤 막힌 답의 `retryAfterSec`이 1 이상 2 이하인지 단언한다(지금은 `allowed`만 모은다) |
| RV-03 | 중간 | `T/scanner-override-store-contract.ts` (SW-10 ①~⑩ 전체) | 퇴장(`OUT`) 예외 통과 시험이 없다. 지금 저장소는 입장 기록 없는 `OUT`을 `CHECK`·`NO_ENTRY_RECORD`로, 입장 모드 기기의 `OUT`을 `WRONG_ZONE`으로 바꾼다. §2는 티켓이 있고 취소가 아니면 늘 `PASS`와 보낸 사유다. `IN`만 고친 구현이 통과한다 | 입장 기록이 없는 티켓의 `OUT` 예외 통과가 `PASS`·보낸 사유·`OVERRIDE_REVIEW`만인지 계약에 더한다(배치 모드 `OUT`과 `IN` 둘 다) |
| RV-04 | 중간 | `T/scanner-override-store-contract.ts` (SW-10 ⑧·⑨ 옆) | ADR-0521 결정 3과 §2 '시험 뒤 정한 것'은, 늦게 올라온 더 이른 예외 통과가 먼저 저장된 늦은 QR 입장을 중복으로 내린다고 정했다. 시험은 예외 통과가 먼저 저장된 차례(⑨)만 본다. 예외 통과가 중복 계산을 통째로 건너뛰는 구현이 통과하고, 그러면 두 번 입장한 티켓에 표시가 없다 | QR 입장을 저장하고 10분 이른 예외 통과를 올린다. 예외 통과는 `PASS`, QR은 `REJECT`·`ALREADY_IN`·`DUPLICATE`이고 새 표시는 `DUPLICATE`와 `OVERRIDE_REVIEW`인지 단언한다 |

**고치면 좋지만 고정을 막지 않는 것**

| 번호 | 심각도 | 파일:줄 | 지적 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| RV-05 | 낮음 | `T/scanner-override-authority.test.ts:142-143` | 지금 세션의 답이 `gate_lead`인데 `proxy`가 참인 경우를 확인 스캔으로 보지 않는다. 예외 통과는 `scanner-gate-http.test.ts:230`이 본다. identity-svc는 대리면 역할을 `gate_staff`로 주므로 이중 방어다 | ⑥의 되풀이에 `{ role: 'gate_lead', proxy: true }`를 더한다 |
| RV-06 | 낮음 | `T/scanner-override-authority.test.ts:151-158`·`:176-184` | 섞인 묶음은 토큰 없는 경우만, 책임자 토큰은 기록 하나인 경우만 본다. 책임자 토큰에 본인 기록과 일반 스태프 기록이 섞인 묶음이 없다 | ⑦의 묶음 맨 앞에 책임자 본인 기록을 하나 넣는다 |
| RV-07 | 낮음 | `T/scanner-package-limit.test.ts:49` | 이름은 '네 번 넘게 받아도'인데 매번 새 회차·기기라, 장애 때 메모리 셈으로 물러나 막는 구현도 이 시험은 통과한다. 통합 ⑩은 같은 키라 잡는다 | 회차·기기를 되풀이 밖에서 한 번만 만든다 |
| RV-08 | 낮음 | `T/scanner-gate-devices-contract.ts:60-65` | 기기 ID 차례는 막지만, 등록·배치한 차례가 이름 차례와 같아 넣은 차례로 주는 구현이 통과한다 | 이름이 늦은 기기를 먼저 등록하고 먼저 배치한다. ID 차례도 이름과 어긋나게 둔다 |

**확인했으나 문제 없음**

- **권한(SW-09)**: 다른 기기의 책임자 세션, 대리, 다른 회차, 회차 없는 답, 모르는 세션, 일반 스태프를 예외 통과·확인 스캔 둘 다에서 403과 저장 0건(스캔·표시·변경·Outbox)으로 본다. 요청자의 역할만 보는 구현은 ②·⑦에서, 묶음의 일부만 보고 받는 구현은 ⑨에서 떨어진다. 책임자 계정으로 적히는지도 본다.
- **세션 대역**: 끝난 세션에도 역할·대리·회차·계정을 주고, 기기가 다르면 `{ valid: false }`만 주는 것이 실제 `CheckScannerSession`과 같다. gRPC 어댑터를 지나는 길은 통합 ⑫~⑭가 본다.
- **확인 실패(SW-09 ⑧·⑩·⑭)**: 예외 통과·확인 스캔은 503과 저장 0건이고 다시 보내면 받는다. 보통 QR은 지금처럼 받는다.
- **저장소 판정(SW-10)**: 다른 구역·모드·이미 입장·퇴장 기록 없음·모르는 키·취소 앞뒤·다른 회차의 단언이 offline-gate §7.1과 맞다. 메모리와 PostgreSQL에 같은 계약을 돌린다.
- **기기 목록(SW-11 서버)**: 다른 파트너·폐기 기기·다른 회차에만 배치한 기기를 가르고, 파트너 콘솔 경로가 그대로인지 본다.
- **한도(SW-18)**: 고정 창 경계(59,999ms·60,000ms), 동시 요청, 만료를 늘리지 않음, 연결이 닫힌 Redis, `start()` 조립의 429를 본다. 단언이 §6.3·openapi와 맞다.
- **로그인 정보(SW-14 서버)**: `toStrictEqual`이라 계약 밖 칸이 더 있으면 떨어진다. 대리·닉네임 없음·조회 실패를 본다. 닉네임을 읽는 메서드 둘에 묶이지만 '실패 확인'에 적혀 있어 구현이 알 수 있다.
- **데모 헤더(SW-22)**: 기대값이 생성기에서 오고 문서를 주는 두 경로를 다 본다. CI(`tools-check.yml`)에서 돈다. 앱이 뜨는지는 앱 몫이다.
- **고친 있던 시험**: `scanner-manage-http`의 새 수(입장 6, 거부 0, 표시 6·3)는 ADR-0521 결정 3에서 나온다. `device-approval`은 `staff`만 떼고 나머지 칸을 그대로 똑같이 견주므로 약해지지 않았다.
- **실패 까닭**: ticket-svc 단위 셋은 37개 중 27개, identity-svc는 새 시험 4개, 데모 헤더는 4개가 '실패 확인' 표에 적힌 까닭으로 실패한다. `device-approval`은 통과한다.

판정: 고친 뒤 다시 본다. RV-01~RV-04를 고치기 전에는 서버 시험을 고정하지 않는다. RV-05~RV-08은 고정을 막지 않는다.

**다시 보기** (2026-12-23, 대상 290bfd0a8)

고친 시험을 읽고 ticket-svc 단위 네 파일을 돌렸다. 44개 중 30개가 '실패 확인' 표에 적힌 수와 까닭으로 실패하고, `tsc --noEmit`이 통과한다. 통합 시험은 돌리지 않고 읽기만 했다.

| 지적 | 상태 | 근거 |
| --- | --- | --- |
| RV-01 | 닫힘 | `scanner-manage-http`의 기대값과 기기 목록 계약 ①, 통합 SW-11 ⑤가 모두 `version: 1`을 본다. 판을 주는 구현만 통과한다 |
| RV-02 | 닫힘 | 통합 SW-18 ⑨가 만료를 2,000ms로 줄인 뒤 막힌 답 둘의 남은 초가 1이나 2인지 본다. 늘 60을 주면 떨어진다 |
| RV-03 | 닫힘 | SW-10 ⑪·⑫가 배치 모드 `OUT`·`IN`에서 입장 기록 없는 퇴장 예외 통과의 `PASS`·사유·표시·입장 상태 방향을 본다. 지금 구현에서 실패한다 |
| RV-04 | 닫힘 | SW-10 ⑬이 이른 예외 통과는 `PASS`, 먼저 저장된 QR은 `REJECT`·`ALREADY_IN`·`DUPLICATE`인지 본다. 지금 규칙을 지키는 시험이라 처음부터 통과하는 것이 맞다 |
| RV-05 | 닫힘 | SW-09 ⑥에 `gate_lead`이면서 대리인 답이 더해졌다. 예외 통과·확인 스캔 둘 다 본다 |
| RV-06 | 닫힘 | SW-09 ⑦이 책임자 본인 기록을 맨 앞에 둔 묶음으로 403과 저장 0건을 본다 |
| RV-07 | 닫힘 | SW-18 ⑥이 같은 회차·기기로 다섯 번 받는다 |
| RV-08 | 닫힘 | 계약 ③의 기기 ID·등록·배치 차례가 모두 이름 차례와 거꾸로다 |

새 틈은 찾지 못했다. `scanner-manage-http`의 새 수(입장 6, 거부 0, 표시 6·3)는 앞의 판 단언에서 멈춰 아직 돌지 않는다. 구현 뒤 이 시험이 끝까지 통과하는지 본다.

판정: 통과. RV-01~RV-08이 모두 닫혔고 서버 시험을 고정해도 된다.

**재현 시험** (2026-12-23, 대상 9027a7561, 서버 구현 리뷰 IR-01·02·05·06·08·09)

구현 담당이 src를 고치는 중이라 돌리지 않고, 시험과 4448bf9cd의 구현을 읽어 견줬다. '실패한다'는 '실패 확인' 표에 기댄다.

| 지적 | 상태 | 근거 |
| --- | --- | --- |
| IR-01 | 맞음 | ①은 확인이 실패하는 세션을 넣고도 403·호출 0번·저장 0건을 봐서, 배치를 나중에 보는 구현이 떨어진다. ②는 세션 20개에 호출 20번, 겹침 최대 8을 보고, 답이 제 기록에 붙는지도 본다. 8개씩 끊어 부르든 빈자리를 채우든 통과한다 |
| IR-02 | 맞음 | 모르는 세션과 다른 기기의 세션을 토큰이 있을 때와 없을 때 모두 본다. 표시만 고치고 계정은 저장소가 올린 사람으로 채우는 구현이 떨어진다. PostgreSQL은 통합 ②가 본다. `scanner-gate-regression`의 대역을 `{ valid: false }`로 고친 것은 실제 `CheckScannerSession`과 같다 |
| IR-05 | 틈 하나(RV-24) | 답이 없을 때와 던질 때, 사본이 허용·불허·없음일 때를 두 저장소에서 본다. 사본을 쓰임새에서 읽든 저장소에서 읽든 통과한다. core-svc가 답할 때 그 값이 사본보다 앞서는지는 보지 않는다 |
| IR-06 | 틈 하나(RV-25) | QR끼리, QR 뒤 예외 통과, 예외 통과 뒤 QR을 두 저장소에서 본다. 기록 ID가 무작위인 것이 문제다 |
| IR-08 | 맞음 | 59,999ms와 60,000ms 경계, 기기·회차를 함께 세기, 정상일 때 경고 없음을 본다. ②는 `start()` 조립의 실제 로그까지 본다. 경고를 넣는 꼴은 계획에 적혀 있고, SW-18 ⑥이 선택 칸 없이 만들어 있던 조립도 지킨다 |
| IR-09 | 맞음 | `/assets/`의 헤더를 문서와 같은 기대값(생성기)으로 본다. `always`가 빠지면 떨어진다 |

| 번호 | 심각도 | 파일:줄 | 지적 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| RV-24 | 중간 | `T/scanner-override-store-contract.ts` `offlinePolicyContract` | core-svc의 답과 사본이 다른 업로드 시험이 없다. 늘 사본을 먼저 쓰는 구현이 새 시험과 있던 시험(정책은 허용, 사본은 없음)을 모두 통과한다. 정책이 불허에서 허용으로 바뀐 뒤 사본이 맞춰지기 전에 올라온 기록이 정상 입장을 중복으로 내리고, 되돌아오지 않는다. §2는 닿지 못할 때만 사본이다 | 사본은 불허, core-svc 답은 허용인 회차에서 두 번째 QR 입장이 `NO_EXIT`인지, 반대 짝에서 `DUPLICATE`인지 더한다. 두 저장소 모두에서 본다 |
| RV-25 | 낮음 | 같은 파일, SW-10 IR-06 ①~③ | 두 기록의 ID가 무작위라, 시각과 번호가 같을 때 ID 차례로 가르는 구현이 시험마다 절반의 확률로 통과한다. 결과가 실행마다 갈린다 | 나중 기록의 ID가 더 작은 짝과 더 큰 짝을 고정해 둘 다 본다 |
| RV-26 | 낮음 | `T/scanner-override-authority.test.ts` SW-09 IR-01 ② 옆 | 확인을 나란히 부르면 여러 실패가 한꺼번에 온다. 확인에 실패한 QR 세션과 정상 책임자 예외 통과가 섞인 묶음, 403감과 503감이 섞인 묶음의 시험이 없다. 하나라도 실패하면 묶음을 503으로 닫는 구현이 통과한다. 앱은 둘을 따로 올리므로 드물다 | 앞의 묶음은 200이고 QR에만 `OUT_OF_SESSION`인지, 뒤의 묶음은 403인지 본다(4448bf9cd의 동작) |

옳은 구현을 막는 고정은 찾지 못했다. `MemoryScannerGateStore`나 Lua의 반환 모양(`[셈, 남은 ms]`)에 기대는 곳은 이미 있는 구현과 같다.

판정: 고친 뒤 다시 본다. RV-24를 고치기 전에는 IR-05 재현 시험을 고정하지 않는다. IR-01·02·06·08·09의 재현 시험은 고정해도 되고, RV-25·RV-26은 고정을 막지 않는다.

**재현 시험 다시 보기** (2026-12-23, 대상 b5ad5d687, 돌리지 않고 읽기만 했다)

| 지적 | 상태 | 근거 |
| --- | --- | --- |
| RV-24 | 닫힘 | SW-10 IR-05 ④가 사본과 core-svc 답이 서로 반대인 두 짝을 두 저장소의 계약에서 본다. 늘 사본을 먼저 쓰는 구현은 둘 다 떨어진다 |
| RV-25 | 닫힘 | SW-10 IR-06 ①~③이 나중 기록의 ID가 더 큰 짝과 더 작은 짝을 모두 본다. ID 차례로 가르는 구현은 늘 떨어진다 |
| RV-26 | 닫힘 | SW-09 IR-01 ③이 확인에 실패한 QR과 책임자 예외 통과의 묶음을 200으로, ④가 403감과 503감이 섞인 묶음을 두 차례 모두 403과 저장 0건으로 본다 |

새 틈은 찾지 못했다. IR-05 ④와 IR-01 ③·④는 있던 동작을 지키는 시험이라 처음부터 통과하는 것이 맞다. PostgreSQL 쪽 새 시험은 아직 돌지 않았으니 구현 뒤 통합 시험에서 통과를 확인한다.

판정: 통과. RV-24~RV-26이 모두 닫혔고 서버 재현 시험을 고정해도 된다.

### 구현 리뷰

#### 서버

대상은 4448bf9cd의 `services/`·`deploy/`·`apps/scanner/Dockerfile`이다. 코드를 읽고 단위 시험 네 파일(ticket-svc 40개, identity-svc 4개)과 데모 헤더 시험 4개를 돌려 모두 통과했다. 통합 시험은 돌리지 않았다. 아래 지적은 코드를 읽어 찾은 것이고 재현 시험을 새로 써 돌리지는 않았다. 경로 머리 `G/`는 `services/ticket-svc/src/modules/scanner/`다. '기존'은 이 커밋 전에도 있던 동작이다.

| 번호 | 심각도 | 파일:줄 | 일으키는 상황과 결과 | 고칠 방향 | 시험으로 재현되는지 |
| --- | --- | --- | --- | --- | --- |
| IR-01 | 중간 | `G/application/scanner-gate.ts:187-191`·`:292-304` | 세션 확인을 기기 배치 확인보다 먼저, 서로 다른 세션 ID마다 하나씩 차례로 부른다. 앞에서는 배치 확인이 먼저였다. 배치 없는 등록 기기가 가짜 세션 ID 500개를 한 묶음에 넣으면 거절되기 전에 identity-svc를 500번 부른다. identity-svc가 느리면 한 번에 1초까지 기다려 요청의 남은 시간을 다 쓰고, 뒤 세션은 확인하지 못해 보통 QR 기록에 잘못된 `OUT_OF_SESSION`이 남는다. 배치 없는 기기가 403 대신 503을 받아 계속 다시 보내는 일도 생긴다 | 배치 확인을 세션 확인 앞으로 되돌린다. 확인은 작은 동시 수로 나눠 부르고, 한 묶음의 서로 다른 세션 수에 상한을 둔다. 예외 통과·확인 스캔의 세션부터 보고 403이 정해지면 멈춘다 | 된다. 배치 없는 기기의 묶음에서 `sessions.check` 호출이 0번인지, 세션이 많은 묶음의 호출 수를 센다 |
| IR-02 | 중간(기존) | `G/application/scanner-gate.ts:305-315`, `G/adapters/db/drizzle-scanner-gate-store.ts`와 메모리 저장소의 `if (session)` | 모르는 세션이나 다른 기기의 세션이면 identity-svc는 `{ valid: false }`만 준다. 이 답도 빈 값으로 `sessions`에 들어가, 저장소가 '세션은 있고 유효 구간은 모름'으로 읽는다. 그래서 가짜 세션 ID의 QR 기록에 `OUT_OF_SESSION`이 붙지 않고, 토큰이 있으면 요청한 스태프의 기록으로 적힌다. 확인 호출이 실패한 쪽에만 표시가 붙는다. offline-gate §6.5·§7.1과 다르다. 있던 회귀 시험은 모르는 세션을 '던진다'로 흉내 내 이 차이를 놓친다 | 회차(`eventId`)가 없는 답은 `sessions`에 넣지 않는다. 저장소의 계정도 세션을 찾았을 때나 지금 세션일 때만 채운다 | 된다. `scanner-http-world`의 모르는 세션으로 QR 하나를 올려 표시와 `staffAccountId`를 본다 |
| IR-03 | 중간 | `G/application/scanner-gate.ts:308`, `services/identity-svc/src/modules/session/application/check-scanner-session.ts:26` | 폐기한 기기를 재등록하면 기기 ID가 새로 생긴다(`G/application/scanner-devices.ts` `register`). 큐에 남은 예외 통과의 세션은 옛 기기 ID에 묶여 있어 늘 403이다. 앞에서는 책임자가 다시 로그인해 올리면 받았다. offline-gate §6.5의 '재등록한 뒤 남은 기록을 올린다'가 예외 통과에서는 지켜지지 않고, ADR-0521의 남는 한계에도 없다 | 소유자가 정한다. (가) ADR-0521 '남는 한계'와 §6.5에 적고 화면에 까닭을 보인다. (나) 옛 기기와 새 기기의 이음을 원장에 두고 그 짝만 받는다. 기기 확인을 빼는 방식은 안 된다 | 된다. 다른 기기 ID로 답이 `{ valid: false }`인 책임자 기록이 403인 것은 이미 단언돼 있다. 정한 뒤 시험을 맞춘다 |
| IR-04 | 중간 | `G/application/scanner-gate.ts:307-308`, `check-scanner-session.ts:29-46` | 파트너가 책임자 배정을 해제해도(`REVOKED`) identity-svc는 역할 `gate_lead`와 처음 유효 구간을 그대로 준다. 해제된 뒤에 만든 예외 통과도 기기 인증만으로 받고, `OUT_OF_SESSION`도 붙지 않는다. 앞에서는 403이었다. ADR-0521이 받아들인 한계는 '로그아웃한 뒤'뿐이고 권한을 거둔 경우는 적지 않았다. 기기 키가 필요하고 사후 검토에는 오른다 | 답에 세션 종료 시각과 까닭을 더해, 배정 해제로 끝난 세션이면 그 시각 뒤 기록을 막거나 적어도 `OUT_OF_SESSION`을 단다. 하지 않으면 ADR-0521 한계에 배정 해제를 적는다 | identity-svc의 답에 값이 없어 지금은 ticket-svc 시험만으로 가르지 못한다. 계약을 더한 뒤 된다 |
| IR-05 | 중간(기존) | `G/adapters/db/drizzle-scanner-gate-store.ts:442`, `G/adapters/memory-scanner-gate-store.ts:307`, `G/application/scanner-gate.ts`의 `#policy` | core-svc에 닿지 못하면 재입장 정책이 비고, 저장소는 '모름'을 '불허'로 읽는다. 재입장 허용 회차에서 이른 예외 통과가 이때 올라오면 정상인 뒤 QR 입장이 모두 `REJECT`·`DUPLICATE`로 내려가고 되돌아오지 않는다. 보통 QR 갈래도 같다. 목록·변경분은 이때 사본(`scanner_event_policy`)을 쓴다 | 업로드도 사본 값으로 물러난다. 사본도 없을 때의 동작을 정해 적는다 | 된다. 허용 사본을 둔 회차에서 정책 포트가 던지게 하고 QR 둘 뒤 이른 예외 통과를 올린다 |
| IR-06 | 낮음 | `drizzle-scanner-gate-store.ts:65-68`·`:442`, `memory-scanner-gate-store.ts:307` | 보정 시각과 `deviceSeq`가 모두 같은 두 기기의 기록이면 PostgreSQL은 먼저 저장된 QR을 내리고 메모리는 내리지 않는다. QR끼리도 다르다(기존) | 같을 때의 규칙을 하나로 정하고(예: 먼저 저장된 것이 이김) 두 저장소를 맞춘다 | 된다. 저장소 계약에 같은 시각·같은 번호를 더한다 |
| IR-07 | 낮음 | `G/application/scanner-gate.ts:114-117` | 목록을 만들다 5xx로 실패한 요청도 한도에 센다. DB가 잠깐 느려 세 번 실패하면 네 번째는 429다. 앱은 5xx면 저장한 목록으로 판정하지만 429면 판정을 열지 않으므로(ADR-0521 결정 4), 서버 장애 때 다시 시도한 기기가 최대 60초 멈춘다 | 실패한 요청을 한도에서 빼거나, 빼지 않으면 까닭을 §6.3에 적는다 | 된다. 저장소가 세 번 던진 뒤 네 번째 답을 본다 |
| IR-08 | 낮음 | `G/adapters/redis-package-rate-limiter.ts:23-26` | Redis가 죽으면 로그도 지표도 없이 한도가 풀린다. 시간 초과만 공용 지표에 남고, 연결 끊김이나 스크립트 오류는 알 수 없다 | 막지 않는 동작은 그대로 두고 경고 로그나 지표를 남긴다 | 된다. 던지는 Redis로 로그 호출을 본다 |
| IR-09 | 낮음 | `deploy/local/demo/nginx/scanner.conf:18-22` | `/assets/` 응답에는 CSP가 없다. 판정 Worker(`workers/scan.worker.ts`)의 CSP는 그 스크립트 응답에서 오므로 데모의 Worker는 CSP 없이 돈다. 운영에서만 막히는 일을 데모가 드러내지 못한다 | `/assets/`에도 같은 CSP를 `always`로 단다 | 된다. 헤더 시험의 `documents`에 `/assets/`를 더한다 |

**확인했으나 문제 없음**

- **권한 우회**: 다른 기기의 세션, 회차 없는 답, 다른 회차, 일반 스태프, 대리(역할이 `gate_staff`로 저장된다), 탈퇴 계정은 모두 403이다. 확인 호출이 실패하면 503으로 닫힌다. 지금 세션 값은 가드가 확인한 것만 쓴다.
- **부분 저장과 트랜잭션**: 권한 확인이 저장보다 먼저 끝나고, gRPC·core-svc 호출은 DB 트랜잭션 밖이다. 저장은 회차 공유 잠금과 티켓 잠금 안의 한 트랜잭션이고, 내려간 기록의 Outbox 판정도 함께 고친다.
- **판정 순서(SW-10)**: 티켓 없음 → 취소 → 확인 스캔 → 예외 통과 → 키·구역 차례가 두 저장소에서 같다. 뒤에 온 이른 QR은 예외 통과를 내리지 않는다.
- **한도(SW-18)**: 셈과 만료가 한 스크립트이고 키가 하나라 클러스터에서도 된다. 만료 없는 키를 스스로 고치며, `take`는 Redis 호출 마감 안에 끝난다. 게이트웨이가 `Retry-After`를 앱에 노출한다.
- **토큰 응답(SW-14)**: 닉네임 말고 새로 실리는 개인정보가 없고 `Cache-Control: no-store`다. 옛 승인 값이면 `staff`를 빼고, 옛 파드가 새 값을 읽어도 남는 칸은 무시한다. 닉네임 조회가 실패해도 토큰은 나간다.
- **기기 목록(SW-11 서버)**: 책임자만 부르고, 요청 기기와 같은 파트너의 `ACTIVE` 기기만 더한다. 거르는 두 칸이 앞인 색인이 있다(실행 계획은 재지 않았다). 새 배치는 If-Match `"0"`으로 받는다.
- **nginx**: 문서를 주는 두 블록이 헤더를 모두 따로 적어 상속으로 가려지지 않는다. `set` 변수는 내부 이동 뒤에도 남고, 빌드 때 `sed`가 `set` 줄의 출처도 바꾼다. 문서는 `no-cache`, 해시 자산만 오래 캐시한다.

판정: 수정 필요. IR-01·IR-02는 고친다. IR-03·IR-04는 고치거나 ADR-0521의 남는 한계로 정한다. IR-05는 기존 결함이지만 예외 통과가 새로 기대는 값이라 함께 고치기를 권한다. IR-06~09는 이번에 고치지 않아도 막지 않는다.

**다시 보기(79a426335)**

바뀐 코드를 직접 읽었다. ticket-svc 단위 시험 `scanner package` 236개, 통합 시험 `scanner-web-fix scanner-gate` 55개, 데모 헤더 시험 6개가 통과하고 ticket-svc 타입 검사도 통과했다.

| 번호 | 결과 | 확인한 것 |
| --- | --- | --- |
| IR-01 | 닫힘 | 배치 확인이 세션 확인보다 먼저라 배치 없는 기기는 identity-svc를 부르지 않고 403이다. 지난 세션은 한 번씩만, 같은 때 8개까지 확인한다. 서로 다른 세션 수의 상한은 두지 않았다. 배치된 기기가 세션 수백 개를 보내고 identity-svc도 느리면 뒤 세션이 `OUT_OF_SESSION`이 될 수 있으나, 정상 사용에서 한 기기의 세션은 몇 개뿐이라 받아들일 만하다 |
| IR-02 | 닫힘 | `{ valid: false }`뿐인 답은 `sessions`에 들어가지 않아 두 저장소가 `OUT_OF_SESSION`을 단다. 토큰의 계정은 지금 세션의 기록에만 적는다. 확인 호출이 실패한 기록도 이제 올린 사람의 계정을 적지 않는다 |
| IR-03 | 한계로 정함 | ADR-0521에 재등록한 기기의 403과 기록이 기기에 남는 것이 적혀 있다 |
| IR-04 | 한계로 정함 | ADR-0521에 배정 해제 뒤의 예외 통과와 받아들인 까닭이 적혀 있다 |
| IR-05 | 닫힘 | core-svc 값이 없으면 `syncPolicy`를 값 없이 불러 사본을 읽기만 한다(번호도 변경분도 만들지 않는다). 예외 통과와 보통 QR이 같은 값을 쓴다 |
| IR-06 | 닫힘 | 시각과 번호가 모두 같으면 두 저장소 모두 먼저 저장된 기록을 남긴다. 예외 통과가 QR을 내리는 갈래도 같다 |
| IR-07 | 그대로 둠 | 실패한 요청도 부담이라는 까닭이 §2에 있다 |
| IR-08 | 닫힘 | Redis 오류면 막지 않고 경고를 파드마다 1분에 한 번까지 남긴다. `start()`가 서비스 로거에 잇는다 |
| IR-09 | 닫힘 | `/assets/`에도 문서와 같은 보안 헤더가 `always`로 붙고 오래 캐시하는 값은 그대로다 |

새 지적은 없다. 권한 확인이 저장보다 먼저이고 바깥 호출이 트랜잭션 밖인 것도 그대로다.

판정: 통과.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | b2da57b1-4b68-4517-91dd-f7c0f4d5f0bf | claude-opus-5-6 | 2026-12-23T09:12+09:00 | 2026-12-23T13:49+09:00 |
| test | a066a9fd9b9e01f1b | claude-opus-5-6 | 2026-12-23T09:32+09:00 | 2026-12-23T10:33+09:00 |
| review | a3f9b1b47b585db6c | claude-opus-5-6 | 2026-12-23T09:36+09:00 | 2026-12-23T10:34+09:00 |
| impl | ab9473e6176b2d5cf | claude-opus-5-6 | 2026-12-23T10:10+09:00 | 2026-12-23T10:45+09:00 |
| review | affee146f79c6185b | claude-opus-5-6 | 2026-12-23T10:22+09:00 | 2026-12-23T10:50+09:00 |
