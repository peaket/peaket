# 기능 계획: FIX-scanner-web-app-2026-12-23(스캐너 웹의 앱 몫)

- **무엇**: 문제·공개 인터페이스·수용 기준·정한 것은 [FIX-scanner-web-2026-12-23](FIX-scanner-web-2026-12-23.md) §1~§5가 함께 적는다. 이 파일은 앱 몫의 화면 문구, 시험, 결과, 리뷰다. 검토 기록이고 규범이 아니다.
- **등급**: A.
- **묶음 나눔(2026-12-23)**: 서버 몫과 앱 몫은 서로 다른 담당이 처음부터 나란히 했다. 합치기 전에 묶음을 둘로 나눴다. 이 파일은 앱 몫이고, 서버 몫은 [FIX-scanner-web-2026-12-23](FIX-scanner-web-2026-12-23.md)다.

## 화면 문구

앱(C) 시험이 정했다. 정본(d5 §8)과 퍼블리싱 화면에 있는 이름은 그대로 쓰므로 여기에는 정본에 없거나 여럿 가운데 고른 것만 적는다.

| 자리 | 문구·역할 |
| --- | --- |
| SCR-033 화면 꺼짐 방지 | "화면 꺼짐 방지 켜짐"·"화면 꺼짐 방지 꺼짐"·"화면 꺼짐 방지 지원 안 함" |
| SCR-033 연결 안 됨(저장한 목록을 못 씀) | "스캐너 서버에 닿지 못했습니다"와 버튼 [다시 시도] |
| SCR-033 목록 받기 제한 | "N초 뒤에 누를 수 있습니다"(N은 남은 초) |
| SCR-034 막힌 상태 | 근무 준비가 막히면 판정 화면은 지금처럼 "준비 안 됨"이고 카메라를 켜지 않는다 |
| SCR-034 카메라 | 권한 대기·거부는 제목 "카메라 권한을 허용해 주세요"(거부면 [카메라 다시 켜기]도). 책임자도 거부면 이 화면이다 |
| SCR-034 예외 통과 | 대화상자 이름 "예외 통과", 검색 칸은 빈 값으로 시작. 티켓은 라디오(이름에 좌석 표시), 사유는 고르지 않은 채 시작하고, 둘 다 고르기 전에는 [예외 통과 기록]이 비활성. 이미 입장한 티켓은 "이미 입장한 티켓입니다"가 든 글 |
| SCR-034 확인 스캔 | 버튼 "확인 스캔"(`aria-pressed` 거짓)과 "확인 스캔 대기(한 번)"(참) |
| SCR-034 변경분 지연 | "변경분 2분 넘게 못 받음"(d5 §8.4와 같은 글) |
| SCR-034 최근 판정(태블릿) | 이름에 "최근 판정"이 든 표, 새 것이 맨 위. 판정이 없으면 줄이 없다 |
| SCR-036 세션 끝 | 아는 까닭 하나만 보인다. 그 밖은 "세션이 끝나 로그아웃되었습니다" |
| SCR-036 남은 기록 | "올리지 못한 기록 N건". 다 올라가면 사라진다 |
| SCR-036 등록·SCR-052 부스 카메라 | 화면(탭)을 열면 버튼 없이 바로 읽는다. 틀린 QR은 "기기 등록 QR이 아닙니다"·"부스 코드 QR이 아닙니다". 카메라를 못 쓰는 안내는 `role="status"`다(손으로 넣는 길이 있고, 등록 오류 `alert`와 섞이지 않게). 등록 화면에 이름이 "기기 등록"인 버튼은 하나다 |
| SCR-052 배치 바꾸기 | 고르기 칸 "기기"·"구역"·"모드", 버튼은 "…배치합니다"로 끝난다. 412 "다른 책임자가 먼저 바꿨습니다. 새 목록에서 다시 고르세요", 422 "재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다", 503 "배치를 바꾸지 못했습니다"(422·503은 `role="alert"`) |

## 시험이 정한 모양

§2가 이름만 적은 모듈의 의존과 반환을 시험이 이렇게 정했다.

| 모듈 | 모양 |
| --- | --- |
| `sync/device-sync.ts` | `new DeviceSync({ store, queue, port, queueReport(eventId, pendingUploads), active(), now() })`. `port`는 `UploadPort`(늘 토큰 없이), `active()`는 로그인한 실행 고리가 도는지, `now()`는 기기 시각(서버 시각은 저장한 `clockOffsetMs`를 더한다). `active()`가 참이어도 마감 보고는 한다(§7.3 '로그인과 상관없이') |
| `telemetry/judge-rum.ts` | `new JudgeRum({ post(body): Promise<boolean>, online() })` → `add(ms)`·`flush()`·`pending`. `post`가 false이거나 던지면 표본을 남긴다. 묶음은 64KiB 이하 |
| `judge/override.ts` | `OVERRIDE_REASONS: { code, label }[]`. `runOverride({ ticketId, reason, note?, state, store, queue, nowMs, clockOffsetMs, scannerSessionId, id? })` → `{ recorded: true, outcome, state }` 또는 `{ recorded: false }`(취소·모르는 티켓·쓰기 실패). 101자부터는 앞 100자만 싣는다 |
| `app/strip-view.ts` | `{ user?: { name }, role?: { label, tone }, zone?, mode?: 'in' \| 'out', network, queue }`(`network`는 ds `ScannerStatusStrip`과 같은 모양). 받은 적이 없는 오프라인은 "오프라인" |
| 판정 Worker | 확인 스캔이 Worker 판정에도 닿아야 하므로 `runScan`의 `judge`, `ScanWorkerClient.judge`, Worker 요청 `judge`에 선택 칸 `mode`를 더한다. 모르는 값이면 그 요청을 버린다 |
| 스태프 정보 | `ScannerTokenGrant.staff?`·`StaffSession.staff?`는 openapi `ScannerTokenStaff` 그대로다. 모양이 틀리면 그 칸만 버린다 |

## 실패 확인

### 앱

제품 코드를 고치기 전 트리(dba296267의 앱)에서 2026-12-23에 돌렸다.

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `pnpm --filter @peaket/scanner test` | 290개 가운데 새 시험 68개 실패, 222개 통과 | 새 모듈 열(upload-groups·verify-mode·override·start-outcome·camera·wake-lock·strip-view·device-sync·qr-codes·judge-rum)이 없다 47개. 있던 모듈의 새 규칙 21개: 섞인 회차를 한 묶음으로 토큰과 함께 보냄, 4xx 뒤 멈춤(서비스 워커 포함), `mode`·`seatLabel`·`eventIdOf`·`putPlacement`·`retryAfterSec`·`closeReports`·`staff`가 없음, 이상 표시를 첫 쪽만 받음 |
| `playwright test -c playwright.scanner-scan.config.mjs live-wiring.spec`(tools/web-checks, 운영 빌드, 묶음 일곱으로 나눠) | 60개 가운데 57개 실패, 3개 통과 | 섞인 회차를 한 묶음으로 올림(SW-01), 까닭 대신 퍼블리싱 '준비 중'이 보임(SW-02), 연결이 끊기면 저장한 목록이 있어도 [스캔 시작]이 막힘(SW-03), 영상 1px·판정마다 `getUserMedia`(SW-04), 카메라 실패를 삼킴(SW-05), `wakeLock` 요청 0번(SW-06), 버튼·배치 칸·점검표·배너·최근 판정이 없음(SW-07·08·11·20), 영문 종류 이름과 다시 받지 않음(SW-12), 퍼블리싱 값 네 가지가 근무 준비에 보임(SW-13), 닉네임·까닭·남은 건수 없음(SW-14·15), 로그인 화면에서 올리기·보고 0번(SW-16·17), 부스·등록 카메라 0번(SW-19), `/_t/rum` 0번(SW-21), `hasMore`를 이어 받지 않고 읽지 못한 키 뒤 목록을 다시 받지 않음(SW-23) |

처음부터 통과한 새 시험(회귀 막이) 여섯: SW-01 ⑧·⑫(연결 끊김·5xx·429·폐기면 멈춤), SW-08 ④(확인 스캔도 취소·구역·만료는 거부), SW-04 ③(판정 중 디코딩 멈춤. 지금은 카메라째 꺼서 통과한다), SW-07 ⑫ 둘(일반 스태프·대리에게 버튼 없음. 지금은 누구에게도 없다).

고친 있던 시험:

- `manage-controller.test.ts`의 화면 소스 단언에서 [확인 스캔하기]가 비활성이고 까닭을 보인다는 세 줄을 뺐다. SW-08이 그 버튼을 잇는 것으로 규칙을 바꿨고, 동작은 화면 시험 SW-08 ⑩이 본다.
- `scan.spec.mjs`·`review-fix.spec.mjs`의 가짜 스태프 토큰에 회차 클레임 `evt`를 넣었다. 진짜 토큰(identity-svc `jose-token-signer`)에는 늘 있고, SW-01·03이 이 값으로 회차를 견준다. 단언은 그대로이고 33개 모두 통과한다.

## 시험 결과

## 리뷰

### 시험 리뷰

### 구현 리뷰

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | b2da57b1-4b68-4517-91dd-f7c0f4d5f0bf | claude-opus-5-6 | 2026-12-23T09:12+09:00 | 2026-12-23T13:49+09:00 |
| test | acc54d651e4dd741d | claude-opus-5-6 | 2026-12-23T10:07+09:00 | 2026-12-23T14:14+09:00 |
| review | a6d23214ac0a108fe | claude-opus-5-6 | 2026-12-23T10:21+09:00 | 2026-12-23T14:14+09:00 |
| impl | a9b425b93adc6545b | claude-opus-5-6 | 2026-12-23T11:39+09:00 | 2026-12-23T14:12+09:00 |
| review | ad58e9c6182038e2b | claude-opus-5-6 | 2026-12-23T11:53+09:00 | 2026-12-23T14:13+09:00 |
