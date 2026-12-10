# 작업 계획: F-03-5-lobby — 대기실 로비 ⑤ 공지 출처와 명령 7의 좌석 화면 몫(OPS-410 꼬리 T1 둘)

- **무엇**: `docs/BUILD_ORDER.md` 단계 줄 OPS-410(기능 행 F-03-5) 꼬리 '목표 안 남은 것(ADR-0418)'의 T1 둘과 '판단 남음'(HL-06)을 닫는 묶음(묶음 ID `F-03-5-lobby`)의 계획이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 앞 계획은 `docs/review/plans/F-03-5-close.md`(R-868), 결정 근거는 ADR-0424·ADR-0208 결정 8·ADR-0272 결정 1·ADR-0103 결정 1 표·ADR-0365 결정 10·13·ADR-0366 결정 6이다.
- **쉬운 말**: 관제 명령 7(대기실 공지)은 지금 '순번을 받은 뒤의 대기 화면'에만 선다. 순번을 받기 전 로비(SCR-007)에 있는 사람과, 입장해 좌석을 고르는 사람(SCR-010)은 공지를 못 본다. 이 묶음은 두 화면이 공지를 어디서 읽을지 정하고 잇는다. 로비의 '비상 처리 공지'(비콘 없이 시드만으로 순서를 정했다는 알림)도 같이 잇는다.
- **등급·차례**: B(05-portfolio-scope §1 기본 배정). 계획 → 시험(기준 트리에서 실패 확인) → 시험 리뷰 → 고정 → 구현(시험 파일을 고치지 않는다). 기준 트리 develop `c078204da`.
- **한 줄 결론**: 로비·좌석 화면 모두 **이미 있는 대기 상태 파일 구간 0의 `banner`**를 읽으면 새 경로·새 파일·서버 고침이 없다(공연 상세가 같은 파일을 읽는 선례 ADR-0272 결정 1). 비상 처리 공지는 이미 있는 셔플 검증 정보 `lobby.emergency`로 읽는다. 다만 좌석 화면을 구간 0으로 돌리면 소유자가 승인한 ADR-0103 결정 1 표(명령 7의 purchase-svc 몫은 `control.settings`)를 바꾸므로 ★다.

## 정할 것(감독 결정 자리, ★ 소유자)

| # | 정할 것 | 안 | 추천 |
| --- | --- | --- | --- |
| D-1 | 로비 ⑤ 운영 공지의 출처 | (가) 대기 상태 파일 구간 0 `GET {queue-files}/v1/queues/{eventId}/segment-states/0.json`의 `banner`(회차 공지, 없으면 전체 범위 공지. queue-svc `buildStateFiles`가 이미 합친다) (나) queue-svc 새 공지 파일 `…/notice.json`(새 경로·CDN 경로·S3 사본·계약) (다) 공연 공개 요약 `GET /v1/events/{eventId}`(core-svc, CDN 300초, 명령 7이 core에 닿지 않음) (라) realtime-gw 방송(로비 100만 명 상시 연결, 대기실 JS 50KB 예산) | **(가)**. 계약 꼴은 그대로이고 설명만 더한다. 구간 0은 일정 사본이 있는 회차면 늘 있고, 상태 조회 Degraded의 S3 사본에도 `banner`가 실린다. (나)는 ADR-0272가 같은 까닭으로 버린 안이다 |
| D-2 | 로비가 구간 0을 읽는 때와 주기 | 로비 화면(`lobby-join`·`lobby`)에 들어설 때 한 번, 그 뒤 보이는 탭만 60초 [가정] 하한 + 0~20% 지터. 숨긴 탭은 묻지 않고 다시 보일 때 마지막 읽기에서 60초가 지났으면 바로 한 번. `reveal`·`calculating`(오픈 ~ 결과 받기 60초 안)은 쉬고 `delayed`에서 다시 읽는다. 파일의 `pollHintMs`가 60초보다 크면 그 값이 하한 | **추천대로**. 100만 명이면 queue-files 배포에 초당 약 1.7만 건 [추정]이 오픈 전 10분 동안 더해진다. 오픈 순간 몰림(ADR-0058 설계 피크 17.8만)에는 더하지 않는다. 승인 한도 27만 [가정] 안이라 ★는 아니라고 봤다. 한도 표·호출 수 문장은 고친다(§5) |
| D-3 | 비상 처리 공지의 출처 | (가) 셔플 검증 정보 `GET {queue}/v1/queues/{eventId}/shuffle-proof`의 `lobby.emergency`(이미 있는 계약, 공개 캐시 5초) (나) 구간 0 파일에 새 칸(계약·queue-svc 고침) | **(가)**. `delayed` 단계에서만(비상 셔플은 60초 멈춤 뒤에만 있다) 20초 [가정] 하한 + 0~20% 지터로 읽는다. `invalidDisclosures`에 `emergency`가 있으면 그리지 않는다 |
| D-4 ★ | 명령 7의 좌석 화면(SCR-010) 몫의 길 | (가) 정본대로: ops-svc가 명령 7 ACKED·되돌림 때 `control.settings` 사건(`LobbyBannerValue`에 고정 글 `text` 칸 추가)을 내고, purchase-svc가 설정 저장소에서 읽어 새 팬 경로로 좌석 화면에 준다(§3.2) (나) 좌석 화면도 구간 0 `banner`를 읽는다. purchase-svc 몫과 설정 사건을 없애고 ADR-0103 표 7행·control-tower §3 명령 7 행·§5 채널 표·ADR-0365 결정 10·13의 해당 구절을 새 ADR로 바꾼다(§3.3) | **★ (나)**. 같은 글을 한 곳(`q:{event:E}:notice`)에서 읽어 대기 화면·로비·좌석 화면이 어긋날 틈이 없고, 되돌림도 한 번에 지워진다. 고칠 곳이 웹 한 곳이다(0.5일 대 2일). (가)는 queue-svc ack와 설정 사건 사이에 두 길이 갈라지고, 바쁜 purchase-svc·계약·게이트웨이를 건드린다. ADR-0103 표는 소유자 승인 결정이라 바꾸려면 소유자 답이 필요하다. 답이 없으면 (가)로 간다 |
| D-5 | SCR-011(주문·결제)에도 공지를 둘지 | d5 §4 컴포넌트 표는 007·008·010·011, control-tower 명령 7은 '대기 화면과 좌석 선택 화면' | **SCR-010만**. 정본(control-tower)을 따르고 d5 표의 011은 어긋남으로 기록한다. 결제 화면은 다른 갈래(F-05-11)가 고치는 중이다 |
| D-6 | HL-06 판단(core가 거절한 홈 구성이 ops 판·GET에 남음) | (가) 지금 동작을 정본으로 받는다: control-tower 454행에 "core가 422로 거절해도 ops 판·감사는 남고 홈에는 반영되지 않는다. 고쳐 다시 저장한다"를 적고 판단을 닫는다 (나) 422(내용 거절, core가 반영하지 않은 것이 확실)면 ops 저장을 되돌린다(같은 트랜잭션 안에서 게시를 부르고 422면 되돌림). 503·시간 초과는 지금처럼 남긴다. 고정 시험 HL-06 한 줄(`version` 1 → 0)을 감독 결정으로 바꾼다 | **(나)를 이 묶음 §3.4로**. 422 뒤 콘솔은 실패를 보이는데 다음 사람의 GET은 거절된 구성을 '지금 판'으로 보여 홈과 어긋난다. ops-svc 홈 구성 한 곳이고 같은 갈래다. 빨리 닫는 쪽은 (가)다 |
| D-7 | 새 시험의 이름 ID | (가) 장부 밖 세부 번호 `F035-LB ①…`(로비)·`F035-SB ①…`(좌석)·`F035-HL ①`(HL-06), 장부 범위 그대로(ADR-0365 결정 12의 `F021-` 꼴) (나) control-tower §14에 새 C-T 행 | **(가)**. F-03-5 장부 11항목은 이미 자동 시험 11이다 |
| D-8 | 묶음 나눔 | D-4 (나)면 한 묶음(웹 + ops-svc 홈 구성 + 문서). D-4 (가)면 둘: `F-03-5-lobby`(로비·HL-06)와 `F-03-5-banner`(ops·계약·purchase·게이트웨이·좌석 화면, F-05-11-merge-purchase 합친 뒤) | 추천대로 |

### 결정(2026-12-05)

- **D-4 ★ 소유자 결정 '좌석 화면도 대기 상태 파일을 읽기'** → (나): 좌석 화면(SCR-010)도 구간 0 `banner`를 읽는다. purchase-svc 몫·설정 사건은 만들지 않고, ADR-0103 결정 1 표의 명령 7 줄을 새 ADR(이 갈래 몫 번호 0437)로 고친다.
- **D-6 ★ 소유자 결정 '이번에 고친다'** → (나): core가 422로 거절하면 ops 저장을 되돌리고 503은 지금처럼 남긴다. 고정 시험 HL-06 단언(`version` 1 → 0)은 이 결정으로 시험 담당이 바꾼다.
- **D-8** → 한 묶음(D-4 (나)). **D-1·D-2·D-3·D-5·D-7** → 추천대로(감독 결정).

## 1. 범위

**한다**: 로비 ⑤ 운영 공지·비상 처리 공지(apps/web/queue-room), 좌석 화면 운영 공지(apps/web seats, D-4가 고른 길), HL-06(D-6 (나)일 때 ops-svc 홈 구성), 새 ADR과 정본 몇 줄(§5).

**하지 않는다**: 언어별 공지(ADR-0424 한계), 템플릿 `lastUsedAt`, SCR-011 공지(D-5), 대기 화면(SCR-008)의 비상 처리 공지, CDN 위 실측(T4), queue-svc·admission-ctrl 고침(D-1·D-3 (가)면 필요 없다).

## 2. 지금 상태(c078204da 직접 확인)

| 자리 | 사실 |
| --- | --- |
| `apps/web/queue-room/src/screens/lobby.ts` 4행 | ⑤ 운영 공지를 그리지 않는다(ADR-0208 결정 8) |
| `apps/web/queue-room/src/live/controller.ts` 488~545행 | 로비 단계는 `countdown`(오픈 전)·`reveal`(오픈 ~ 결과 받을 시각)·`calculating`(결과 404, 60초 안)·`delayed`(60초 넘음). 구간 0·셔플 검증 정보를 읽지 않는다 |
| `apps/web/queue-room/src/live/queue-file.ts` 46·65행 | `parseQueueState`가 `banner`(공백뿐이면 버림)를 읽는다. 대기 화면 `screens/queue.ts` 49~50행이 '운영 공지' 띠로 그린다 |
| `services/queue-svc/src/modules/state/domain/state.ts` 223~280행 | 구간 0은 seq 0이어도 만든다. `banner = notice.banner || platform.banner`, 모든 구간에 같다 |
| `apps/web/src/_pages/event-detail/model/live-sale.ts` | 공연 상세가 구간 0을 `credentials: 'omit', cache: 'no-store'`로 읽는 순수 함수(재사용 대상) |
| `apps/web/src/_pages/seats/model/view.ts` 18·50~57행 | 배너 자리 하나에 `'notice'`(운영 공지) 상태가 미리보기로만 있다. 실제 데이터 연결 없음 |
| openapi `QueueShuffleProofGroup.emergency`(2522행), `getQueueShuffleProof`(5221행) | 비상 셔플 `{at, reason, stopReason, limitation}`, `invalidDisclosures`. queue 호스트, 공개 캐시 5초 |
| asyncapi `LobbyBannerValue`(413행), avro `control/SettingChanged.avsc` 122행 | `{templateId}`뿐. ops-svc는 명령 7 설정 사건을 내지 않고 purchase-svc에 받는 코드가 없다(`services/purchase-svc/src/start.ts` 1137행은 설정 저장소를 채우기만 한다) |
| `services/ops-svc/src/modules/commands/application/dispatch-control.ts` 255~281행 | 명령 6 전환은 ACKED 트랜잭션에 표시용 설정 사건을 쓴다(`#pgFallbackSettings`, ADR-0366 결정 6). D-4 (가)의 선례 |
| `services/ops-svc/test/home-layout.http.test.ts` 229행 HL-06 | core 422 뒤 `store.record.version`이 1(저장이 남음)을 고정 |
| 최근 겹침(origin/develop) | queue-room·`tools/web-checks/queue-room`·seats 화면: 11-25 뒤 커밋 없음. checkout·purchase-svc: F-05-11이 12-05에도 고침(D-5·D-8의 까닭). queue-svc: F-04-20(12-05). ops-svc commands: 이 갈래 |

## 3. 설계

### 3.1 로비 ⑤ (D-1·D-2·D-3 (가))

- **읽기**: `ORIGINS.files + /v1/queues/{eventId}/segment-states/0.json`, `credentials: 'omit'`, `cache: 'no-store'`. 200이고 `parseQueueState`가 받은 값만 쓴다.
  - `banner`가 있으면 ⑤ 띠(대기 화면과 같은 `banner banner-announce`, `role="status"`, 제목 '운영 공지', 본문 글)를 ④ 법정 고지 아래, ⑦ 시드 해시 위(d5 §5.7 그림 차례)에 둔다.
  - 200인데 `banner`가 없으면 지운다. 404(`queue-not-found`)도 지운다.
  - 503·연결 실패·시간 한도·모양 틀림은 마지막으로 받은 글을 둔다(처음이면 없음). 로비 상태·카운트다운·결과 받기는 바뀌지 않는다.
- **때**: D-2. 순번을 받아 대기 화면으로 넘어가면 로비 공지 타이머를 멈춘다(대기 화면은 자기 구간 파일의 `banner`를 쓴다).
- **비상 처리 공지**: `delayed` 단계에서만 `ORIGINS.queue + /v1/queues/{eventId}/shuffle-proof`(`credentials: 'omit'`)를 D-3 주기로 읽는다. `lobby`가 객체이고 `lobby.emergency`가 객체이고 `lobby.invalidDisclosures`에 `emergency`가 없을 때만:
  - ⑤ 자리 맨 앞에 "비상 절차로 순서를 정했습니다"와 ( 셔플 검증 › )(`links.shuffleProof`)를 둔다(d5 §5.7 '비상 처리 공지').
  - ① 자리는 '순서 발표 지연' 대신 "곧 순번이 공개됩니다"(`reveal`과 같은 글)다. 결과 받기 규칙은 그대로다.
  - 운영 공지가 함께 있으면 비상 공지가 먼저, 운영 공지가 뒤다.
- 글은 텍스트 노드로만 넣는다(`h()`의 자식 글). 대기실 JS 50KB 예산(`size-limit`)을 지킨다.
- 개발 서버 가짜 API(`apps/web/scripts/mock-api.mjs`)는 로비 회차의 구간 0에 `banner`를 싣는 경우와 셔플 검증 정보 `lobby.emergency`를 낼 수 있어야 한다(구현 담당).

### 3.2 좌석 화면 — D-4 (가) 정본 길(소유자가 (나)를 받지 않을 때)

1. **계약**: asyncapi·avro `LobbyBannerValue`에 `text: ["null","string"]`(기본 null, 접수 때 고정한 ko 문구, null이면 공지 내림)을 더한다(BACKWARD_TRANSITIVE 안). openapi에 `GET /v1/events/{eventId}/purchase-notice`(fan 쿠키, `Cache-Control: no-store`, 200 `{banner: string | null}`, 400 회차 ID 꼴, 401)와 `gw-fan` 라우트 원천을 더한다. contracts·api-client `gen`, 게이트웨이 라우트 `--write`.
2. **ops-svc**: `#finish`의 ACKED 트랜잭션에서 명령 7이면 범위(회차 ID 또는 `PLATFORM`)마다 설정 사건 `{kind: 'LOBBY_BANNER', target 없음, value: {templateId, text: params.banner}, occurredAtMs: 제어 판}` 하나. 되돌림·만료가 REVERTED·AUTO_EXPIRED를 쓰는 트랜잭션에 `{templateId, text: null}`(그 판). queue-svc가 실패해 FAILED면 사건이 없다. `settingReceiverOf`가 `PLATFORM:LOBBY_BANNER:`·`<소문자 UUID>:LOBBY_BANNER:` → `purchase-svc`. 적용 확인 행은 쓰지 않는다(명령 6 선례, 명령의 `delivery`는 queue-svc ack 그대로). ADR-0365 결정 10 표의 [가정] 구절을 그 뜻으로 고친다.
3. **purchase-svc**: `sale-control` 모듈에 `PurchaseNotice.bannerOf(eventId)`를 둔다. 설정 저장소에서 `<eventId>:LOBBY_BANNER:`를 먼저, 없거나 `text` null이면 `PLATFORM:LOBBY_BANNER:`를 읽는다. 받은 글을 다시 검사한다(1~500 코드 포인트, 제어·양방향 제어 문자 없음, 어기면 없음). ADR-0103 결정 1 표대로 저장은 서비스 메모리(압축 토픽에서 다시 채움)이고 DB가 없다. 새 처리기가 위 경로를 낸다.
4. **좌석 화면**: §3.3의 화면 규칙과 같고 주소만 다르다.

### 3.3 좌석 화면 — D-4 (나) 구간 0 길(★ 추천)

- 좌석 화면(SCR-010)이 `live-sale.ts`와 같은 요청 설정으로 구간 0을 읽는다. 입장 확정 뒤 화면이 처음 그려질 때 한 번, 그 뒤 보이는 동안 30초 [가정] 하한 + 0~20% 지터. 숨기면 묻지 않고, 다시 보일 때 30초가 지났으면 한 번.
- `banner`가 있으면 운영 공지 띠(`NoticeBanner` tone announce, 제목 '운영 공지', 본문 글)를 둔다. 상태 배너(판매 일시정지·판매 종료·홀드 만료·지연·복구 중)가 있으면 그 아래에 함께 둔다(상태 배너가 공지를 가리지 않는다).
- 실패 규칙은 §3.1과 같다(503 등은 마지막 글 유지, 200에 없음·404는 지움).
- ops-svc·purchase-svc·계약 꼴은 고치지 않는다. asyncapi `SettingChanged.key`·`LobbyBannerValue` 설명에 "LOBBY_BANNER는 쓰지 않는다(기호만, 새 ADR)"를 적는다(AUTOMATION_STOP과 같은 꼴).

### 3.4 HL-06 (D-6 (나))

- `PUT /v1/ops/home-layout`이 core 게시에서 422(`home-layout-production-not-approved`·`home-banner-image-unknown`)를 받으면 그 저장(판·표·감사 행)을 되돌린다. 응답은 지금과 같은 422다. GET은 이전 판이다.
- 503(`dependency-unavailable`)·시간 초과는 지금처럼 남긴다(core가 반영했는지 모르므로 되돌리지 않는다).
- 게시 호출은 데드라인 안에서 트랜잭션을 쥔 채 부른다. 같은 판 두 저장의 412 판정은 그대로다.

## 4. 시험 먼저 목록

시험 담당은 `.claude/skills/peaket-test-antipatterns/SKILL.md`를 따르고, 가짜 시계로 고정 대기 없이 쓴다. 기준 트리에서 모두 실패해야 한다.

### 4.1 로비 — `apps/web/queue-room/test/lobby-notice.test.mjs`(새, `harness.mjs` 재사용, node --test)

- `F035-LB ①` 로비 참가 전(`lobby-join`)과 참가 뒤(`countdown`)에 구간 0을 한 번 읽고, `banner`가 있으면 ⑤ 운영 공지 띠(role status, 제목 '운영 공지', 본문 = 글)가 선다. 주소·`credentials: 'omit'`·`cache: 'no-store'`를 본다.
- `F035-LB ②` 200에 `banner` 없음·공백뿐, 404면 ⑤가 없다. 503·연결 실패·JSON 틀림이면 마지막 글이 남는다(처음이면 없음). 어느 경우도 로비 단계·카운트다운이 바뀌지 않는다.
- `F035-LB ③` 보이는 탭은 [60초, 72초] 안에 다음 읽기를 하고, 그 전에는 다시 읽지 않는다. 숨긴 탭은 읽지 않는다. 다시 보이면 마지막 읽기에서 60초가 지났을 때만 바로 한 번 읽는다.
- `F035-LB ④` 다음 읽기에서 글이 바뀌면 새 글로, 없어지면 ⑤가 사라진다.
- `F035-LB ⑤` `reveal`·`calculating` 동안 구간 0을 읽지 않는다. `delayed`에서 다시 60초 주기로 읽는다. 순번을 받아 대기 화면으로 넘어간 뒤에는 로비 공지 읽기가 없다(구간 0 요청은 대기 화면 폴링 규칙의 것뿐).
- `F035-LB ⑥` 파일 `pollHintMs`가 120000이면 다음 읽기는 120초 뒤 이후다.
- `F035-LB ⑦` `countdown`·`reveal`·`calculating`에서는 셔플 검증 정보를 읽지 않는다. `delayed`에서 [20초, 24초] 주기로 읽고, `lobby.emergency`가 있으면 ⑤ 맨 앞에 "비상 절차로 순서를 정했습니다"와 셔플 검증 링크(`/events/{eventId}/shuffle-proof`), ① "곧 순번이 공개됩니다"가 선다. `invalidDisclosures`에 `emergency`가 있거나 `lobby`가 null이거나 404·5xx면 그리지 않는다. 그동안 결과 받기 주기는 그대로다.
- `F035-LB ⑧` 비상 공지와 운영 공지가 함께면 DOM 차례가 비상 → 운영이다.
- `F035-LB ⑨` `banner`가 `<img src=x onerror=alert(1)>`이면 글자 그대로 보이고 `img` 요소가 없다.
- 기존 `test/size-limit.test.mjs`(JS 50KB)와 `test/lobby.test.mjs`가 그대로 통과한다(회귀).

### 4.2 좌석 화면 — `apps/web/src/_pages/seats/model/notice.test.mjs`(새, node --test, D-4 어느 쪽이든)

- `F035-SB ①` 응답 → 화면 값 순수 함수: 200과 글이면 공지, 200에 없음·404면 없음, 503·모양 틀림은 직전 값 유지.
- `F035-SB ②` 읽기 시각 함수: 첫 그리기 한 번, 보이는 동안 [30초, 36초], 숨김 중 없음, 다시 보일 때 30초 지났으면 바로.
- `F035-SB ③` 화면 값: 상태 배너(판매 일시정지)와 공지가 함께면 둘 다 있고 차례가 상태 → 공지다. 미리보기 '운영 공지' 상태는 그대로 그려진다.
- (D-4 (나)) `F035-SB ④` 주소가 `{files}/v1/queues/{eventId}/segment-states/0.json`이고 쿠키를 싣지 않는다.
- 브라우저 확인(§8.6 묶음 절차 8): `tools/web-checks/playwright.seats.config.mjs` 무대에 공지 한 장면(360·1440)을 더할지 시험 담당이 정한다. T2 약속은 없다(ADR-0418 결정 4).

### 4.3 D-4 (가)일 때만 더하는 것

- ops-svc `test/f035-lobby-banner-setting.test.ts`: `F035-SB ⑤` ACKED 트랜잭션에 사건 하나(키·값·판), `⑥` queue-svc 실패(FAILED)면 사건 없음, `⑦` 되돌림·만료에 `text: null` 새 판, `⑧` `settingReceiverOf` → purchase-svc, `⑨` 고정 뒤 템플릿을 고쳐도 사건 글은 고정 글.
- purchase-svc `test/purchase-notice.test.ts`: `⑩` 회차 키가 전체 범위를 이긴다, 회차 `text` null이면 전체 범위, `⑪` 검사 어긴 글은 없음, `⑫` REST 200·400·401·`no-store`.
- purchase-svc `test-int/purchase-notice.int.test.ts`: `⑬` 실제 Kafka 압축 토픽 → 설정 저장소 → REST(Docker 잠금).
- contracts: avro 호환 검사(기존 도구), `gen:check`, api-client 시험. 게이트웨이 라우트 `node --test "tools/ci/*.test.mjs"`.

### 4.4 HL-06 — ops-svc `test/home-layout.http.test.ts`(D-6 (나))

- 고정 시험 HL-06의 한 단언 `expect(store.record?.version).toBe(1)`을 `toBe(0)`(첫 저장 전 판)으로 바꾸는 것은 **감독 결정으로 시험 담당이 한다**(구현 담당은 고치지 않는다).
- `F035-HL ①` 새 시험: 판 3에서 core 422 → 응답 422, GET 판 3·이전 내용, 감사 행 수 그대로. 이어서 503 → 판 4로 남음(지금 동작 고정).

## 5. 틀린 구현 표본(시험 리뷰가 잡히는지 본다)

| # | 틀린 구현 | 잡는 시험 |
| --- | --- | --- |
| W1 | 로비가 구간 0을 1초(대기 화면 주기)마다 읽는다 | LB ③ |
| W2 | 숨긴 탭도 읽는다 | LB ③ |
| W3 | 오픈 순간(`reveal`·`calculating`)에도 읽어 몰림에 더한다 | LB ⑤ |
| W4 | 대기 화면으로 넘어간 뒤 로비 타이머가 남아 구간 0을 따로 묻는다 | LB ⑤ |
| W5 | 503에서 ⑤를 지우거나 로비를 오류 상태로 바꾼다 | LB ② |
| W6 | 글이 사라져도 ⑤를 남긴다 | LB ④ |
| W7 | `pollHintMs`를 무시한다 | LB ⑥ |
| W8 | 카운트다운에서도 셔플 검증 정보를 읽는다 / `invalidDisclosures`를 무시한다 | LB ⑦ |
| W9 | `innerHTML`로 그린다 | LB ⑨ |
| W10 | 좌석 화면 상태 배너가 공지를 가린다 | SB ③ |
| W11 | (가) 사건을 DISPATCHED 때 내 queue-svc가 실패해도 좌석 화면에 공지가 선다 | SB ⑥ |
| W12 | (가) 되돌림에 사건이 없어 좌석 화면 공지가 남는다 | SB ⑦ |
| W13 | (가) `templateId`만 실어 purchase-svc가 글을 모른다 | SB ⑤·⑫ |
| W14 | (가) 전체 범위 공지가 회차 공지를 덮는다 | SB ⑩ |
| W15 | HL-06 (나)에서 503도 되돌린다 | HL ① |

## 6. 계약·문서 변경

- **D-1·D-3 (가), D-4 (나)**: 꼴 변경 없음. openapi `QueueState.banner`와 `getQueueSegmentState` 설명에 "로비(셔플 전)와 좌석 화면도 구간 0의 이 칸을 읽는다(새 ADR)"를 더하고, asyncapi `LobbyBannerValue`·`SettingChanged.key` 설명을 §3.3대로 고친다. 설명이 생성물에 실리므로 `pnpm --filter @peaket/contracts gen`·`pnpm --filter @peaket/api-client gen`을 돌려 차이를 함께 커밋한다(`gen:check`).
- **D-4 (가)**: §3.2의 1(asyncapi·avro·openapi·gw-fan 원천과 생성물).
- **새 ADR**(번호는 커밋 직전 다음 빈 번호): D-1~D-4·D-6. ADR-0208 상태 줄에 결정 8 닫음 가리킴, ADR-0424 '남는 한계' 둘째·셋째에 가리킴. D-4 (나)면 ADR-0103 상태 줄·ADR-0365 상태 줄에 '명령 7 purchase-svc 몫 없앰' 가리킴.
- **정본 몇 줄**: `docs/frontend.md` §3.4 로비 상태표·§4.2.1 로비 호출·§3 데이터 표의 `QueueState` 행(쓰는 화면에 로비 ⑤·좌석 화면), `docs/features/queue-admission.md` §4 호출 수(로비 공지 읽기, 약 1.7만/초 [추정]), `docs/features/control-tower.md` §3 명령 7 행·§5 채널 표(D-4 (나)), 454행(D-6), d5 §4 운영 공지 배너 행의 011 어긋남 메모(D-5).
- **보안 추적 표**: `docs/security/asvs/catalog-review.md`에 새 항목을 더하지 않는다 [판단](공개 파일 읽기, 글은 텍스트로만 그림 — 대기 화면과 같은 규칙). D-4 (가)면 새 팬 경로 행을 `docs/security/asvs/seat-hold.md`에 더한다.
- **운영 확인 표**: 새 행 없음(구간 0 파일 지표로 본다). D-4 (가)면 `control_settings_applied_version{service="purchase-svc", key="…:LOBBY_BANNER:"}` 한 행.

## 7. 바뀔 파일(역할)

| 파일 | 역할 |
| --- | --- |
| `apps/web/queue-room/test/lobby-notice.test.mjs`(새), 필요하면 `test/harness.mjs` | 시험 |
| `apps/web/src/_pages/seats/model/notice.test.mjs`(새) | 시험 |
| `services/ops-svc/test/home-layout.http.test.ts`(HL-06 한 줄·HL ①, D-6 (나)) | 시험 |
| `apps/web/queue-room/src/live/controller.ts`·`src/screens/lobby.ts`·`src/ctx.ts`(보기 값)·새 `src/live/lobby-notice.ts` | 구현 |
| `apps/web/src/_pages/seats/model/notice.ts`(새)·`model/live.ts`·`ui/SeatsPreview.tsx` | 구현 |
| `apps/web/scripts/mock-api.mjs` | 구현 |
| `services/ops-svc/src/modules/home-layout/**`(D-6 (나)) | 구현 |
| `docs/api/openapi.yaml`·`docs/api/asyncapi.yaml`(설명)·`packages/contracts/src/gen/**`·`packages/api-client/src/gen/**`(생성기로만) | 구현 |
| 새 ADR·§6 정본 몇 줄 | 구현 |
| D-4 (가)면 §3.2의 ops-svc·purchase-svc·avro·gw-fan 원천과 생성물, §4.3 시험 | 각 역할 |

## 8. OPS-410·OPS-420 체크 조건(ADR-0418 결정 1)

- F-03-5의 단계 칸은 OPS-410·OPS-420 둘이고 이 두 줄을 가진 다른 기능 행은 없다. 그래서 둘은 F-03-5의 목표 안 몫이 모두 끝날 때 함께 체크한다.
- 끝 조건:
  1. §4.1 LB ①~⑨와 회귀(`queue-room` 전체·`size-limit`)가 통과해 develop에 합쳐졌다.
  2. D-4가 고른 길의 좌석 화면 시험(§4.2, (가)면 §4.3까지)이 통과해 합쳐졌다. (나)면 ADR-0103 표를 바꾼 새 ADR이 소유자 답과 함께 들어갔다.
  3. HL-06 판단이 D-6 어느 쪽으로든 정본·ADR에 적혔다((나)면 §4.4 통과).
  4. 화면이 바뀐 묶음이라 §8.6 묶음 절차 8의 브라우저 확인 기록(`docs/review/browser-check/F-03-5/lobby.md`(예정))이 있다. 체크 조건은 아니다. T2 약속이 없기 때문이다.
- 그때 두 줄의 꼬리를 '목표 등급 끝(ADR-0418)'으로 바꾼다.
  - OPS-410: 근거 — R-868 몫 + 이 묶음 R 번호(로비 ⑤ 두 공지·좌석 화면 공지·HL-06). 미실행 T4 — CDN 위 로비 공지 읽기 요청 수·CDN `#home` 무효화. 만들지 않음·목표 밖 — 언어별 공지·SCR-011 공지(D-5)·`lastUsedAt`.
  - OPS-420: 근거 — R-868 `phone-tablet.md`. 목표 밖 없음.
  - F-03-5 행 상태는 '완료'다.

## 9. 크기·위험

- 크기 [가정]: 로비 1일, 좌석 화면 (나) 0.5일 / (가) 2일, HL-06 0.5일.
- Docker: (나)·D-6 (나)는 쓰지 않는다. (가)는 purchase-svc 통합 시험 한 번.
- 위험:
  - 로비 시험 틀(`harness.mjs`)이 보임·숨김을 흉내 내지 못하면 시험 담당이 틀에 함수를 더한다. 시험 파일이라 시험 담당 몫이다.
  - queue-svc는 로비 시각부터 그 회차 파일 만들기를 켠다(켠 회차 상한 1,000·마지막 요청 뒤 60초 꺼짐 그대로, 파드 부담은 작다). ADR에 적는다.
  - 비상 공지는 결과가 먼저 도착한 사람에게는 보이지 않을 수 있다(결과 받기 ≤20초와 비슷한 주기라 확률적). ADR '남는 한계'로 적는다.

시작 2026-12-05T14:52+09:00, 끝 2026-12-05T15:20+09:00.

## 실패 확인

(시험 담당 `claude-console-F-03-5-lobby-test`, 2026-12-05. 기준 트리 `e21d68de1`(코드는 `c078204da`와 같음)에 시험 파일만 더해 돌렸다. Docker는 쓰지 않았다.)

| 시험 | 명령 | 기준 트리 결과 | 실패 까닭 |
| --- | --- | --- | --- |
| F035-LB ①~⑨ | `pnpm --filter @peaket/queue-room test`(파일 하나는 `node --test test/lobby-notice.test.mjs`) | 129개 중 120 통과·9 실패(새 9개만 실패) | 모두 '아직 없음': 로비가 구간 0·셔플 검증 정보를 읽지 않는다(①③⑥ 읽기 0번, ②⑤⑦ 읽기 수 0, ④⑧⑨ ⑤ 운영 공지 띠 없음). 회귀 `lobby.test.mjs`·`size-limit.test.mjs` 등 120개는 그대로 통과 |
| F035-SB ①~④ | `pnpm --filter @peaket/web exec node --test src/_pages/seats/model/notice.test.mjs` | 4 실패 | 모두 '아직 없음': `model/notice.ts`가 없다(`ERR_MODULE_NOT_FOUND`) |
| F035-HL ①, HL-06·HL-07 바꾼 단언 | `pnpm --filter @peaket/ops-svc test test/home-layout.http.test.ts` | 10개 중 7 통과·3 실패 | 새 단언 까닭만: HL-06·HL-07 `expected 1 to be +0`(422 뒤 저장이 남음), F035-HL ① 422 뒤 GET ETag `"4"`(기대 `"3"`). 503은 지금처럼 남는다는 단언은 기준 트리에서도 맞다. `tsc --noEmit -p services/ops-svc/tsconfig.json` 통과 |

- **틀린 구현이 걸리는지(시험 담당 자체 확인)**: 작업 폴더 밖 사본(`node_modules` 연결 없음)에 바른 참조 구현을 넣어 LB 9개·SB 4개가 모두 통과하는 것을 본 뒤, 하나씩 틀리게 바꿔 돌렸다. W1(로비 읽기 1초 하한) → LB ③⑤, W2(숨긴 탭도 읽음) → LB ③, W3(reveal·calculating에도 읽음) → LB ⑤, W4(대기 화면 뒤에도 읽음) → LB ⑤, W5(503에 지움) → LB ②, W6(글이 사라져도 남김) → LB ②④, W7(`pollHintMs` 무시) → LB ⑥, W8(countdown에도 셔플 검증 정보 읽기 / `invalidDisclosures` 무시) → LB ⑦, W9(`innerHTML`) → LB ①②④⑧⑨, 지터 없음 → LB ③, 비상·운영 차례 뒤집기 → LB ⑧, W10(상태 배너가 공지를 가림)·숨김 무시·503에 지움·쿠키 실음·지터 없음·하한 1초·차례 뒤집기 → 각각 SB ③·②·①·④·②·②·③이 실패했다. W15(503도 되돌림)는 F035-HL ① 끝 단언(503 → 판 4)이 잡는다(ops-svc 참조 구현은 만들지 않았다).
- **D-6 (나)로 바꾼 고정 시험 둘**: HL-06 `expect(store.record?.version).toBe(1)` → `expect(store.record?.version ?? 0).toBe(0)`(첫 저장 전에는 저장소에 행이 없어 `undefined`이므로 `?? 0`으로 판 0을 본다). **HL-07의 같은 단언도 바꿨다**: §3.4대로 422 `home-banner-image-unknown`도 되돌리므로 그대로 두면 바른 구현에서 깨진다(감독 결정 문장은 HL-06만 적었다).
- **구현이 기댈 약속(시험 이의는 구현 담당이 보고)**:
  - 로비: 공지·비상 처리 값은 상태 기계 `startQueue`가 낸 화면 값(`QueueView`)에 실리고 `lobbyScreen(c)`가 `c.view`만으로 그린다(칸 이름은 구현 몫, 시험은 화면 값을 진짜 `lobbyScreen`으로 그려 본다). 읽기는 `env.net.getFile(…/segment-states/0.json, true)`(쿠키 없음·캐시 없음), 셔플 검증 정보는 `env.net.getFile` 또는 `env.net.getPublic`, 기다림은 `env.sleep`·`env.hidden`·`env.onWake`, 지터는 `env.random`이다. 값이 바뀌면 새 화면 값을 낸다.
  - 로비 화면 그리기는 시험의 작은 가짜 DOM(`createElement`·`createTextNode`·`append`·`appendChild`·`insertBefore`·`setAttribute`·`textContent`·`classList`·`hidden`)으로 돈다. `innerHTML`·`outerHTML`·`insertAdjacentHTML`은 쓰면 LB ⑨가 실패한다. `src/` 모듈은 확장자 없는 상대 경로와 `import.meta.env`를 써도 된다(시험 훅이 푼다). 비상 처리 공지 글은 정확히 "비상 절차로 순서를 정했습니다", 링크는 `links.shuffleProof`(시험 빌드에서 `/events/e1/shuffle-proof`)다.
  - 좌석 화면 `apps/web/src/_pages/seats/model/notice.ts`(상대 경로만 가져와 node --test로 불러진다): `seatNoticeUrl(filesOrigin, eventId)`, `nextSeatNotice(prev, httpStatus, body)`(httpStatus 0 = 연결 실패·시간 한도) → `string | null`, `createSeatNotice({ eventId, filesOrigin, fetchFile(url, init), now, setTimer(fn, ms) → 취소 함수, random, hidden })` → `{ start(), onVisibility(), stop(), get(), listen(l) → 끊기 }`(받기가 던지면 연결 실패), `seatBanners(statusBanner, notice)` → `{ kind, text? }[]`(상태 → 공지 차례, 미리보기 'notice'는 `{ kind: 'notice' }` 하나). `SeatsLive`·`SeatsPreview`에 잇는 것은 브라우저 확인으로 본다.
- **틀 바꿈**: `apps/web/queue-room/test/harness.mjs`의 `getPublic`이 처리기를 거쳐 기록한다(`m: 'GETPUBLIC'`). 지금 상태 기계는 `getPublic`을 부르지 않아 기존 시험에 영향이 없다.
- **좌석 화면 Playwright 장면(§4.2 마지막 줄)**: 더하지 않는다. T2 약속이 없고(ADR-0418 결정 4), 화면 잇기는 §8.6 묶음 절차 8 브라우저 확인에서 360·1440으로 본다.

## 리뷰

### 시험 리뷰(claude-console-F-03-5-lobby-test-review, 시험 `6b7c264f1`, 2026-12-05 15:36~)

**판정: 통과 — 시험 고정.** 기준 트리 실패를 다시 확인했다(queue-room 새 LB 9, seats SB 4 모듈 없음, ops-svc HL-06·HL-07·F035-HL ① 3). LB ①~⑨·SB ①~④가 D-2·D-3 주기·지터·숨김·pollHintMs, 단계별 읽기(reveal·calculating·대기 화면 뒤 없음, 셔플 검증 정보는 delayed만), 실패 규칙(503·모양 틀림은 직전 값, 404·빈 글은 지움), 화면(invalidDisclosures 무시, 비상 → 운영 차례, XSS 글자 그대로·HTML 쓰기 0)을 올바른 까닭으로 보고 W1~W10·W15를 잡는다. 가짜 시계·작은 가짜 DOM은 진짜 상태 기계·`lobbyScreen`을 돌리고 고정 대기 없음. HL-07 단언 변경은 계획 §3.4(422 두 가지 되돌림)와 소유자 결정 D-6에 맞다. 구현 약속은 계획 §3.1·ADR-0272 결정 1·d5 §5.7 문장·[가정] 값에 근거가 있고 과하게 묶지 않는다.

- TR-01(참고, 선택): 비상 공지가 선 뒤 다음 읽기가 404·5xx·invalidDisclosures일 때 남길지 지울지 정함 없음 — 구현이 고르고 한계에 적는다.
- TR-02(참고): HL 게시 대역은 503 던짐만 — 시간 초과도 같은 취급(남김).
- TR-03(참고, impl): 되돌림 수단은 구현 몫, F035-HL ①이 판·구성·감사 행 수를 본다.

## 시험 결과

(구현 담당 `claude-console-F-03-5-lobby-impl`, 2026-12-05. 기준 `69cdde207`, 고정 시험은 고치지 않았다. Docker는 쓰지 않았다.)

| 시험 | 명령 | 결과 |
| --- | --- | --- |
| F035-LB ①~⑨ + queue-room 회귀 | `node --test "test/*.test.mjs"`(apps/web/queue-room) | 129개 모두 통과(`lobby.test.mjs` 등 회귀 120 포함) |
| 대기실 첫 JS 예산(FE-T1) | `vite build` 뒤 `size-limit` | JS 31 kB / 50 kB, CSS 6.61 kB / 9.99 kB(gzip) |
| F035-SB ①~④ + 웹 전체 | `node --test`(apps/web `test` 스크립트의 네 묶음) | 1423개 모두 통과 |
| 타입 검사 | `tsc --noEmit`(apps/web, apps/web/queue-room, services/ops-svc) | 셋 다 오류 0 |
| HL-06·HL-07·F035-HL ① + ops-svc 단위 전부 | `vitest run`(services/ops-svc) | 230파일·1883개 모두 통과(첫 실행은 부하로 다른 파일 4개의 준비 훅 10초 시간 초과, 다시 돌려 모두 통과) |
| 계약 생성물 | contracts·api-client `gen` 뒤 `gen:check` | 둘 다 '생성물이 계약과 같다'(설명만 바뀜, 생성 파일 5개) |
| 대기실 세 엔진 검사(회귀) | `node queue-room/build.mjs`와 같은 빌드 뒤 `playwright test -c playwright.queue-room.config.mjs --project=chromium`(tools/web-checks) | chromium 12개 모두 통과(2.8분). webkit·firefox는 돌리지 않았다 |
| 린트·문서 | 바꾼 경로 `eslint`, `pnpm lint`, `check_all.py`, `ledger.mjs --check`, `records.mjs --check` | 바꾼 경로 eslint 0건, `pnpm lint` 통과. 문서 점검 오류 0·경고 15(이 묶음이 늘린 경고 없음), 장부·기록 표 맞음 |

- **구현 요약**: 로비 읽기는 새 `apps/web/queue-room/src/live/lobby-notice.ts`(운영 공지·비상 처리 공지 두 주기)가 맡고, 상태 기계(`controller.ts`)가 화면 값 `QueueView.lobbyBanner`·`emergency`에 싣는다. 로비 화면(`screens/lobby.ts`)은 `c.view`만으로 ④ 아래·⑦ 위에 비상 → 운영 차례로 그린다. 좌석 화면은 `model/notice.ts`(순수 함수·운전자)와 `ui/use-seat-notice.ts`(브라우저 값)이고, `SeatsLive`가 상태 배너 뒤에 운영 공지를, `SeatsPreview`가 `seatBanners`로 같은 차례를 그린다. ops-svc 홈 구성은 저장소 포트에 조건부 `revert`를 더하고, 감사 기록을 게시 결과 뒤로 옮겼다(core 422면 되돌리고 감사 없음, 503·412·되돌리지 못함은 남기고 감사). 개발 가짜 API는 이미 `queueBanner`(구간 0 포함)·`queueProof=emergency`를 내므로 고치지 않았다.
- **계획에서 더 정한 것(ADR-0437 결정 1)**: 고정 회귀 시험 `lobby.test.mjs` 셋(다시 연 로비가 오픈 1분 전이면 요청 0, 사람 확인 실패면 요청 0, 다른 기기 뒤 다시 참가의 요청 차례)을 지키려고, 로비 공지 읽기는 사람 확인·참가 중(`checking`·`failed`)과 오픈 1분 [가정] 전부터도 쉬고, 쉬었다 다시 읽을 때(참가 직후·순서 발표 지연에 들어설 때)는 하한 + 지터 뒤에 읽는다. 계획 D-2는 '오픈 ~ 결과 60초'만 쉰다고 적었다. 로비 개방·오픈 순간 몰림에 더하지 않는다는 D-2의 뜻과 같은 방향이다.
- **TR-01 선택**: 비상 처리 공지는 200에 비상 기록이 없거나 `invalidDisclosures`에 `emergency`이거나 404면 지우고, 5xx·연결 실패·모양 틀림은 직전 값을 둔다. **TR-03**: 되돌림은 조건부 쓰기(지금 판이 거절된 판일 때만)이고 감사 체인을 지우지 않으려 감사를 결과 뒤에 쓴다(ADR-0437 결정 4·결과와 트레이드오프).
- **시험 이의**: 없음.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-5-lobby-plan | claude-opus-5-5 | 2026-12-05T14:52+09:00 | 2026-12-05T15:20+09:00 |
| test | claude-console-F-03-5-lobby-test | claude-opus-5-5 | 2026-12-05T15:20+09:00 | 2026-12-05T15:35+09:00 |
| review | claude-console-F-03-5-lobby-test-review | claude-sonnet-5-5 | 2026-12-05T15:36+09:00 | 2026-12-05T15:37+09:00 |
| impl | claude-console-F-03-5-lobby-impl | claude-opus-5-5 | 2026-12-05T15:38+09:00 | 2026-12-05T16:05+09:00 |
