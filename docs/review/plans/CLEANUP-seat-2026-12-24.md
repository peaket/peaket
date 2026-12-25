# CLEANUP-seat 보고(2026-12-24)

- 범위: 좌석과 대기열, 공연 카탈로그. 장부 `seat-hold`·`queue-admission`·`catalog-review`·`streaming`과 정리 목록 lane1~lane6.
- 가지: `night4/seat`(바탕 `integrate/2026-12-24-b`, 201b1a15e).

## 1. 장부 항목별 결과 수

| 장부 | 처음 빈칸·ID만 | 닫음 | 남음 |
| --- | --- | --- | --- |
| seat-hold | 40 | 36 | 4 |
| queue-admission | 74 | 62 | 12 |
| catalog-review | 21 | 20 | 1 |
| streaming | 8 | 5 | 3 |
| 합계 | 143 | 123 | 20 |

- '닫음'은 `node tools/ci/ledger.mjs --scope … --require`가 '자동 시험'으로 세는 항목이다. 남은 20개는 아래 4절에 있다.
- 닫은 길은 셋이다. ① 이미 그 기준을 보던 시험의 이름에 세부 번호를 달았다. ② 기준의 일부만 보던 시험에 단언을 더하거나 시험을 새로 썼다. ③ 공용 시험이 다른 폴더에 있는 보안 항목은 추적 표의 구현 위치 칸에 그 시험 경로를 적었다.
- 장부 파일은 다시 만들지 않았다(감독 몫).

새로 쓴 시험: 만료 뒤 다시 줄 서기(`services/queue-svc/test/rejoin-cases.ts`), 어긋난 시계의 파드 둘과 진입 100건·비콘 대기 중 진입(`batch-cases.ts`), 대기 화면 시나리오(`apps/web/queue-room/test/queue-scenarios.test.mjs`), 대기 화면 접근성(`tools/web-checks/queue-room/a11y.spec.mjs`), 키 목록 문서 대조(`key-docs.test.ts`), 좌석 Redis 키 분류 대조(`seat-data-classification.test.ts`), TLS 인증서 확인(`tls-client.test.ts`), 화면 기술 범위(`client-tech.test.mjs`).

## 2. 찾아 고친 결함

| 결함 | 영향 | 고친 곳 |
| --- | --- | --- |
| 결제가 실패한 뒤 좌석 고르기로 돌아온 구매 세션이 화면 이탈로 곧바로 끝날 수 있었다 | 결제창에 90초 넘게 있던 사람의 홀드가 돌아오자마자 풀린다 | purchase-svc `PAY_SESSION_LUA`와 메모리 저장소 |
| 결제 실패 해제를 되풀이하면, 그 뒤 같은 홀드에 다시 더한 좌석까지 풀었다 | 방금 다시 고른 좌석을 잃고 다른 사람이 가져갈 수 있다 | purchase-svc `RELEASE_FAILED_LUA`와 메모리 저장소. 실패 표시의 수명도 10분에서 46분(최대 체류 45분 + 여유 1분 [가정])으로 늘렸다: 홀드는 구매 세션보다 오래 살지 못해, 표시가 사라진 뒤에는 되풀이가 만날 좌석이 없다 |
| 최대 체류 끝 5분 안에 같은 대기표로 입장을 다시 받으면 입장 자리가 최대 체류를 넘겨 살았다 | 다음 사람의 입장이 최대 5분 늦어진다 | queue-svc `ADMIT_LUA`와 메모리 저장소 |
| 엣지 진입 함수가 직접 만드는 410·503에 HSTS가 없었다 | 정본(asvs 3.4.1)과 다르다 | `services/queue-svc/edge/entry-viewer-request.js` |
| 대기열 파일 배포가 HTTP 요청을 HTTPS로 이동시켰다 | 정본(asvs 4.1.2: 화면만 이동, 나머지는 거부)과 다르다. 아직 배포하지 않은 설정이다 | `infra/modules/cloudfront-waf/edge-plan.json` |
| 대기실 머리의 계정 버튼은 보이는 이름과 접근 이름이 달랐다 | 음성 명령으로 누르지 못한다(axe 심각) | `apps/web/queue-room/src/screens/shell.ts` |
| 공연 이미지 저장의 답만 잃으면 저장된 이미지의 파일을 지웠다 | 팬 화면의 포스터와 상세 그림이 깨진다 | core-svc `production-images.ts` |
| 좌석 연결이 `bad event`·`bad frame`으로 닫혀도 좌석맵을 다시 받고 다시 붙었다 | 정본(frontend §4.4.1)과 다르다. 낫지 않을 연결을 되풀이한다 | `packages/seatmap/src/connection.ts` |
| realtime-gw가 낮은 판의 좌석맵 파일을 받아들였고, 회차가 다른 토큰으로도 판 파일을 읽었다 | 배포를 되돌리면 구역 수가 옛 값으로 바뀐다 | `services/realtime-gw` layout-sections·handshake |
| PDF 내보내기 503의 제목이 계약과 달랐다 | 화면 글이 어긋난다 | core-svc `attendee-exports.ts` |

- 성능: 자동 배정이 좌석을 잡을 때마다 만들던 색인 표를 후보 목록마다 한 번만 만든다. 빨라진 정도는 재지 않았다.
- 정본: `seat-hold.md` §2의 구매 세션 종료 설명, 시험 S-T46, `queue-admission.md` §6·§12, `asvs/seat-hold.md` 2.1.3을 ADR-0491(세션 25분 고정)에 맞췄다.
- 내 폴더 밖에서 고친 파일: `infra/modules/cloudfront-waf/edge-plan.json`, `tools/ci/platform-security.test.mjs`, 그리고 시험 이름만 바꾼 `deploy/` 네 파일, `services/trust-svc`·`ops-svc`·`inv-forensics`·`analytics-ingest`의 시험 한 파일씩.

### 판매 일시정지 시간 돌려주기(FEAT-pause-returns-session-time, 소유자 결정 2026-12-24)

- 정지와 겹친 시간만큼 세션 TTL을 늘리고, 최대 체류는 넘지 않는다. 정지 중에는 최대 체류로만 끝낸다. 결정과 남는 한계는 `docs/adr/0546-pause-returns-session-time.md`에 있다.
- 새 마이그레이션 하나(purchase-svc 0052, `sale_control.paused_windows`)와 계약 하나(`PUT …/purchase-session`이 200과 `sessionExpiresAt`을 준다. 204도 남긴다)가 있다. `packages/contracts`·`packages/api-client` 생성물을 함께 고쳤다.
- 홀드 시계는 정본(`seat-hold.md` §3)대로 정지 동안에도 흐른다. 바꾸지 않았다.

### 입장 게이트 구역 검사(FEAT-gate-zone-check-2026-12-24, 소유자 결정 D24-16)

- 판매 대상 좌석에 좌석 값도 구역 값도 없으면 판매 승인 요청이 422 `sale-review-gate-zone-missing`이고, 빠진 구역과 좌석 몇 개를 준다. 승인할 때도 다시 본다. 결정과 남는 한계는 `docs/adr/0554-block-sale-review-without-gate-zone.md`에 있다.
- 이미 제출된 공연은 승인에서 막혀 반려해야 한다. 이미 승인된 공연의 판매는 그대로이고, 관제 목록의 배지와 상세로 보인다.
- 자유석 구역 하나, 게이트 하나인 공연장, 좌석마다 적은 구역, 판매 제외 좌석, 좌석맵이 없는 공연은 막지 않는다(O-T55 ③).
- 마이그레이션 core-svc 0098(통합 가지의 0097 다음): 관제 역할 `core_ops`에 구역·좌석 표의 세는 칸만 읽게 했다. 배포 때 앱보다 먼저 적용해야 한다.
- 남는 한계: 이미 발권된 빈 구역의 표는 고쳐지지 않는다. 화면은 단위 시험과 타입 검사로만 봤고 브라우저로 눌러 보지 않았다.

## 3. 정리 목록 줄별 판정

네 분야의 낱말이 든 281줄을 골라 읽었다. 그 가운데 네 분야가 맡을 113줄의 판정이 아래 표다.

| 파일:줄 | 앞 60자 | 판정 | 근거 |
| --- | --- | --- | --- |
| lane1:22 | PRF-136: 구매 세션 확인 경로(StoredPurchaseSessions.advance)의 좌석 Red | 고침 | 구매 세션 확인의 메모리 부족을 `seat_lua_errors_total{script=session, code=OOM}`으로 센다(stored-purchase-sessions.ts, observability §3) |
| lane1:23 | PRF-136: queue-svc의 같은 대기표 다시 받기(ADMIT_LUA)가 자리 점수를 ZADD XX  | 고침 | 같은 대기표를 다시 받을 때 자리의 끝을 첫 발급 + 최대 체류로 막았다(admission-lua.ts ADMIT_LUA, memory-admission-store.ts) |
| lane1:28 | PRF-137: 스냅샷·홀드 컨트롤러의 메모리 부족 경고 로그(OOM_WARN_GATE, 파드마다 1초에 한 | 고침 | 경고가 1초에 한 줄인지와 정규 로그 줄의 queuePhase를 보는 시험을 더했다(snapshot-http.test.ts) |
| lane1:29 | PRF-137: 시험 ID 접두가 정본과 어긋난 곳이 있다(seat-layout.test.ts의 ST26_③ | 안 고침 | 시험 이름의 접두만 다르다. 장부 판정에는 영향이 없다 |
| lane1:31 | PRF-137: 첫 홀드의 구매 세션 기록이 실패하면 둘째 홀드가 firstHeldInSession true | 이미 고쳐짐 | 첫 홀드 여부를 좌석 저장소의 목록 답(firstInSession)으로 정한다(hold-seats.ts `record('HELD', r.heldAtMs, r.firstInSession)`) |
| lane1:32 | PRF-137: 인증 가드가 내는 거절의 no-store를 purchase-svc의 Nest 미들웨어(app | 안 고침 | 다른 서비스가 같은 일을 필요로 할 때 올린다 |
| lane1:44 | PRF-142: 실패 해제가 fence·exp·kind 칸이 빠진 홀드 Hash도 풀어 빈 칸의 RELEAS | 안 고침 | 망가진 홀드 Hash를 만드는 길을 찾지 못했다. 건너뛰면 그 좌석이 묶인 채 남아 지금 동작보다 나쁘다 |
| lane1:51 | PRF-151: 재생 기록 12개가 모두 loseAll·rebuild를 relay보다 먼저 해, 원장 홀드· | 안 고침 | 명세 재생 도구의 범위다. 다시 만들기는 통합 시험 seat-rebuild가 본다 |
| lane1:52 | PRF-151: 무작위 경합에서 같은 좌석·같은 한도를 두고 겹친 판매 예약이 40번에 0~3번이라 단언하지 | 안 고침 | 도우미 겹침과 무작위 겹침 수 이야기라 동작에 영향이 없다 |
| lane1:78 | PRF-164: 릴레이 프로세스의 회차 목록이 폴더의 판을 모두 LayoutSeatMap에 올리고 빼지 않아 | 안 고침 | 지난 판을 빼면 연기된 회차를 다시 넣을 신호가 없어 다시 만들기에서 빠질 수 있다. 메모리가 문제가 된 기록도 없다 |
| lane1:83 | PRF-168: 좌석을 쓰는 Lua마다 CLUSTER MYID 한 번과 chk 쓰기가 더해졌으니 S-T27( | 안 고침 | 부하 측정이다(S-T27, HOT-460) |
| lane1:137 | BAT-051(HOT-252, R-535): lst는 게이트웨이가 서명 확인 뒤 넘기는 계약(seat-hol | 이미 고쳐짐 | 구매 세션도 명단도 같은 요청 머리의 입장 토큰 하나에서 꺼내므로 이미 묶여 있다(stored-purchase-sessions.ts resolve, holds.controller.ts hold) |
| lane1:184 | BAT-055(R-665, W7-WIR-08): 게이트웨이 Problem 본문은 BAT-060(HOT-410 | 결정 필요 | 소유자 결정 9 |
| lane1:185 | BAT-055(R-665, W7-WIR-10): 소비자 웹의 후기 운영자 조치가 ops-api를 쿠키와 함께 | 이미 고쳐짐 | 운영 콘솔 API를 쓸 수 없으면 그리지 않는다(ReviewModerationActions.tsx 34행) |
| lane1:190 | BAT-055(R-665): queue-admission §2 순서도는 로비 참가(POST /lobby-pa | 결정 필요 | 소유자 결정 5 |
| lane1:267 | HOT-400(BAT-057 §13-1): realtime-gw의 입장 토큰 묶음이 아직 정적(PEAKET_ | 안 고침 | ADR-0296이 배포 때 받는 사본으로 정했다. 운영 배포(HOT-400) 전에 주기 읽기로 바꾼다. 그 전에는 키를 바꾸면 realtime-gw를 다시 띄워야 한다 |
| lane1:273 | HOT-400(BAT-057 §13-8): docs/security/asvs/queue-admission.m | 고침 | asvs/queue-admission.md 9.1.3을 배포 때 받는 사본(ConfigMap)으로 고쳤다 |
| lane1:325 | F-01-7(2026-11-23 구현 메모 넘김): realtime-gw의 자체 히스토그램 칸(service | 고침 | observability §8에 예외를 적었다: 이 셋은 100ms 박자의 늦음을 재므로 ADR-0298의 칸을 쓴다 |
| lane1:377 | F-10-1(IR-02, 구현 리뷰 중간): core-svc 홈 피드 DB 원천(services/core-s | 이미 고쳐짐 | 질의마다 LIMIT이 있다(drizzle-home-feed-source.ts 41·51·56·58·96행). 전용 연결 묶음은 여전히 없다 |
| lane1:379 | F-10-1(IR-04, 구현 리뷰 중간): 계획 §8이 요구한 home.int.test.ts가 없다. DB | 이미 고쳐짐 | services/core-svc/test-int/home.int.test.ts가 있다 |
| lane1:380 | F-10-1(IR-05, 구현 리뷰 낮음): 판매 중지·회차 전부 취소가 HomeCacheInvalidato | 이미 고쳐짐 | apply-event-cancellation-status.ts 61행과 change-sale-suspension.ts 104행이 홈 캐시를 비운다 |
| lane1:381 | F-10-1(IR-06, 구현 리뷰 낮음): HomeController 응답 스키마가 top-level 칸을 | 이미 고쳐짐 | 홈 응답 스키마가 카드의 칸과 형을 모두 적고 모르는 칸은 지운다(home.controller.ts 18~55행) |
| lane1:384 | F-10-1(IR-09, 구현 리뷰 낮음): NoopNextCacheInvalidator가 쓰이지 않고 IN | 이미 고쳐짐 | NoopNextCacheInvalidator가 없다. INTERNAL_TOKEN 제공자 둘은 메모리 조립과 DB 조립에 하나씩이다 |
| lane1:398 | F-10-2(2026-11-26 구현 리뷰 낮음 IR-14): image-worker가 TOO_SMALL을  | 이미 고쳐짐 | 후기 사진의 짧은 변이 320px 미만이면 TOO_SMALL이다(image-worker/process.ts, review-image.ts). 앞 보고의 판정이 틀렸다 |
| lane1:443 | IR-03(낮음): 주문 생성이 홀드를 확인한 직후 같은 세션의 바꾸기가 끼어들면 주문의 좌석과 홀드의 좌석 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane1:444 | IR-08(낮음): 판매 설정을 읽지 못하면(core-svc 장애, 사본 수명도 지남) 새 홀드는 503인데 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane1:445 | 홀드·자동 배정 Lua(inventory/adapters/hold-lua.ts·auto-hold-lua.ts | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane1:446 | 결제 승인을 기다리는 동안 회차를 다시 만들면 주문 확인만 NOT_FOUND일 수 있다. 홀드 사건이 원장에 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane1:447 | 결제 화면 진입에서 세션 시한을 늘린 뒤 홀드의 3분 늘리기가 503이면 세션 시한만 는다. 세션당 한 번이 | 안 고침 | 홀드 3분을 이미 더했는지 남기는 칸과 새 규칙이 있어야 한다. 그 순간 좌석 Redis가 503일 때만 3분을 잃고, 세션과 좌석은 남는다 |
| lane1:448 | 자동 배정이 좌석을 잡은 직후 좌석맵 판이 바뀌면 답을 만들지 못해 503이고, 같은 키로 다시 보내도 같다 | 안 고침 | 좌석을 잡은 순간 판이 바뀔 때만 생기고, 홀드는 만료로 풀린다 |
| lane1:452 | 전부터 실패하는 통합 시험 둘: ① purchase-svc f021-sale-pause-control.int | 이미 고쳐짐 | ①은 시험이 ADR-0491에 맞게 고쳐져 있다(f021-sale-pause-control.int.test.ts 412~441행). 이 갈래에서 돌리지는 않았다. ②는 payment-svc 몫이다 |
| lane1:453 | 드물게 흔들리는 시험 하나: purchase-svc seat-model.int.test.ts의 '경합 집중( | 고침 | 묶기를 늦게 시작시키는 경우를 절반 섞어 맞수가 이기는 차례를 자주 만든다(seat-model.int.test.ts) |
| lane1:459 | IR-01(낮음): 결제가 실패한 뒤 남은 좌석의 홀드로는 다시 주문하지 못한다(한 홀드에 주문은 하나다). | 결정 필요 | 소유자 결정 6 |
| lane1:460 | 결제 실패 해제를 되풀이하면, 풀린 뒤 같은 홀드에 다시 더한 좌석도 풀린다(이 고침 앞부터 있던 문제, 실 | 고침 | 실패 표시가 남은 10분 안에 해제를 되풀이하면 아무 좌석도 풀지 않는다(pin-lua.ts RELEASE_FAILED_LUA, memory-seat-store.ts) |
| lane1:461 | 일부만 묶인 홀드에서 묶이지 않은 좌석이 만료로 풀리면 목록에는 남아, 결제를 기다리는 동안의 조회가 404 | 안 고침 | 만료 Lua는 목록을 쓰지 않는다는 결정(ADR-0512 결정 2)의 결과다 |
| lane1:462 | 예매 제한이 목록을 읽은 뒤 해제하기 전에 같은 세션의 결제 실패 해제가 끼어들면, 해제가 LIST_CHAN | 안 고침 | 정본(seat-hold §5 예매 제한 403)대로 만료에 맡긴다 |
| lane1:464 | 만료·묶기·실패 해제·해제·바꾸기 등 다른 Lua는 아직 keepUntil을 tonumber로만 본다. 지금 | 안 고침 | 틀린 값이 오는 길이 없다. 서버가 만든 수만 넘긴다 |
| lane1:466 | 재지 못한 것: 홀드 Lua의 p99 한도 300µs를 이 PC에서 확인하지 못했다. 세 번 쟀지만 옛 판도 | 안 고침 | 한가한 PC에서 다시 재는 측정이다(HOT-460) |
| lane1:472 | 공유 커서(모든 요청이 함께 쓰는 '여기까지 나갔다' 표시)가 지나간 빈자리를 자동 배정이 찾지 못한다(중간 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane1:473 | IR-03(낮음): 통합 시험의 patient(services/purchase-svc/test-int/pat | 안 고침 | 공용 판정을 넓히면 모든 서비스가 503으로 답하는 조건이 바뀐다. admission-ctrl 시험이 넓히지 않는다고 못 박아 두었다(member-bytes.test.ts, F-08-4 리뷰). 운영에서는 호출 마감이 대개 먼저 끊는다 |
| lane1:479 | IR-05(중간): 자동 배정이 좌석을 잡을 때마다 후보 목록 전체로 색인 표를 새로 만든다(services | 고침 | 후보 목록마다 색인 표를 한 번만 만든다(hold-seats.ts `#autoIndex`). 빨라진 정도는 재지 않았다 |
| lane1:489 | 보통: 2만 명 검색(SR-T13 ①)과 좌석맵 공식 20회(FE-T10)는 미달이다. 막 띄운 서버의 첫  | 안 고침 | 부하·화면 측정이다(HOT-460) |
| lane1:490 | 보통: ADR-0491 뒤로 구매 세션은 무활동으로 끝나지 않는데 docs/features/seat-hold | 고침 | 종료 설명을 ADR-0491에 맞췄다. 정지 동안 흐른 시간은 ADR-0546으로 돌려준다 |
| lane2:6 | BAT-430 R-587 리뷰 중간: WithdrawPriorityGrant가 보류를 먼저 풀고 DB wit | 안 고침 | DB가 실패하면 다시 불러 풀린다. 그사이 권리는 있는데 좌석 보류가 없어 구매가 거절될 뿐이다 |
| lane2:7 | BAT-430 R-587 리뷰 중간: 만료 반복이 PRIORITY_EXPIRE_LUA로 좌석을 푼 뒤 onP | 이미 고쳐짐 | 기한이 지난 권리를 DB에서 직접 찾아 EXPIRED로 바꾸는 주기 일이 있다(sync-priority-grants.ts 51행 expireDue) |
| lane2:59 | HOT-190: 포스터 부분 유일 인덱스 위반(23505)과 COMMIT 응답만 잃은 경우의 답이 정해지지  | 고침 | 커밋의 답만 잃었으면 행을 다시 보고 게시본을 지우지 않는다(production-images.ts). 23505는 공연 행 잠금 안이라 나지 않는다 |
| lane2:60 | HOT-190: 포스터를 바꾸면 옛 파생본을 지운 뒤 무효화하고 무효화 실패는 기록만 한다. 웹 공연 상세는 | 안 고침 | 그림을 바꾸면 공연 태그를 무효화한다. 무효화까지 실패했을 때만 최대 300초 동안 그림이 비고 대체 글이 보인다 |
| lane2:61 | HOT-210: seatmap-worker 메모리 셈(스레드 384MiB + 대기 5개 × 12MiB 버퍼) | 이미 고쳐짐 | 스레드가 다 끝난 뒤 다음 스레드를 띄운다(seatmap-worker/pool.ts). 메모리는 S-T34 ④ 측정으로 남는다 |
| lane2:62 | HOT-210: gRPC 채널에 keepalive가 없어 반쯤 열린 연결에서는 호출마다 데드라인까지 기다린다 | 안 고침 | 호출마다 데드라인이 있고 운영은 서비스 메시가 연결을 맡는다(docs/infra.md) |
| lane2:63 | 확인 필요(HOT-200): image.proto width·height가 EXIF 회전을 반영한 크기인지  | 이미 고쳐짐 | 폭·높이는 회전을 반영한 값이고(image-worker/process.ts), Content-Disposition과 nosniff도 붙는다. 준비 위치의 수명 규칙은 버킷을 만드는 단계의 일이다 |
| lane2:64 | HOT-240: ①과 ② 사이에 프로세스가 죽거나 종료 신호를 받거나 시한 초과 뒤 지우기가 진행 중이면 그 | 안 고침 | 남는 것은 주인 없는 파일뿐이고 판 번호를 다시 쓰지 않아 틀린 배치가 나가지 않는다 |
| lane2:65 | HOT-240: 잠금 안에서 큰 대기 판 JSON(pending_layout, 5만 석이면 수 MB)을 ①에 | 고침 | 판 번호를 올릴 때 대기 판 JSON을 읽지 않는다(drizzle-seatmap-layout.ts reserveVersion) |
| lane2:66 | HOT-240: If-Match 판 해석이 강한 ETag("N")만 받는다. 게이트웨이 압축이 약한 꼴(W/ | 안 고침 | 게이트웨이에 응답 압축 설정이 없다. 약한 ETag는 If-Match에 쓸 수 없는 값이라 받지 않는 것이 맞다 |
| lane2:68 | HOT-240: 좌석맵 저장 칸막이 2·12MiB·회차 동시 게시 8·20초·Retry-After 10은 [ | 안 고침 | 부하 측정이다(docs/verification.md §4.1) |
| lane2:143 | BAT-182 때 할 넘김(BAT-052 WIR-03): 좌석 연결의 auth:'first-message'( | 고침 | 첫 메시지 인증 길과 encodeAuth를 지웠다(packages/seatmap) |
| lane2:144 | BAT-182 때 할 넘김(realtime-gw ADR-0297): 4403 닫힘 이유 셋(bad event | 고침 | bad event·bad frame은 끝내고 bad section과 모르는 이유만 좌석맵을 다시 받는다(connection.ts closeDecision, frontend §4.4.1) |
| lane2:145 | BAT-182 때 할 넘김(BAT-053 WIR-03): 평시 묶음 간격 100을 굳힌 판정을 계약 경계 ' | 고침 | 간격이 1,000ms 이상일 때만 Degraded로 본다 |
| lane2:146 | BAT-182 때 할 넘김(BAT-053 WIR-05): 다시 열 때 Degraded를 지우고 첫 프레임 전 | 고침 | 다시 붙은 뒤 서버의 첫 간격 알림이 올 때까지 표시를 지우지 않는다(connection-machine.ts) |
| lane2:156 | BAT-171 R-696 CI 흔들림(묶음 밖): 실행 44401816769(feature/lane2-BAT | 안 고침 | PC나 러너가 바쁠 때의 시작 시간 초과다. 실패하면 아이 출력이 함께 남는다 |
| lane2:157 | BAT-174 R-699 계획 12(묶음 밖 흔들림, 원인 못 굳힘): services/core-svc te | 안 고침 | L2:156과 같다 |
| lane2:158 | BAT-174 R-699 리뷰 R174-4 중간: 해석 판정은 CPU 5초인데 core-svc 데드라인 10 | 안 고침 | CPU 한도를 건 컨테이너에서 재는 일이다(docs/verification.md §4.1) |
| lane2:160 | BAT-174 R-699 첫 검증 놓침 V10(통과 기준 밖): T11 … 환경 값·실행 인자를 넘기지 않는 | 고침 | worker의 env가 빈 객체인지 toEqual로 따로 본다(seatmap-pool-cpu.test.ts) |
| lane2:188 | W12-core-rls R-744 검증: 판정 기준 ⑥은 일괄 작업 사용자(core_maintenance·c | 고침 | 일괄 작업 역할 둘이 판매자 표의 어느 권한도 없는지 보는 시험을 더했다(rls.int.test.ts AZ-T5 ⑧) |
| lane2:202 | W12-core-idem R-752 남은 것: RV4 openapi 주문 만들기·부가 상품 404 설명(정본 | 안 고침 | 결제창 값 재생(OPEN-B)은 ADR-0352로 닫혔다. 남은 항목은 결제·상품 분야의 몫이다 |
| lane2:240 | F-05-3 구현 리뷰 IR-08(낮음): queue-svc/test-int/priority-grant.in | 고침 | 기다림 여유를 150ms에서 2초로 늘렸다(priority-grant.int.test.ts) |
| lane2:293 | F-02-5 시험 리뷰 TR-08(낮음): queue-svc 대기 인원을 seq·serving·skipped | 고침 | 번호 발급과 serving 전진이 이어지는 동안 200번 세는 시험을 더했다(f025-preview-waiting.int.test.ts) |
| lane2:295 | F-02-5 시험 리뷰 TR-10(낮음): core-svc 관제 조치는 not.toBe(503), 내부 경로 | 고침 | 조치는 200, 내부 경로는 401·403을 단언한다(f025-review-flag.test.ts) |
| lane2:296 | F-02-5 시험 리뷰 TR-11(낮음): 계획 9절은 C-T51을 'PostgreSQL·Kafka'라 적었 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:299 | F-02-5 구현 리뷰 IR-12(낮음): queue-svc 대기 인원을 seq·serving·skipped | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:302 | F-02-5 구현 리뷰 IR-15(낮음): DrizzleSaleRecordCounter가 '칸이 없으면 no | 안 고침 | 운영자가 사전 모의를 누를 때 한 번 도는 셈이다. 규모를 넣은 DB에서 재야 판단할 수 있다 |
| lane2:303 | F-02-5 구현 리뷰 IR-16(낮음): MemorySaleConfigStore.listOnsaleOpen | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:347 | core-svc ops-event.controller.ts·change-event-scale.ts: 닫힘(결 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:355 | core-svc change-event-scale.ts: openapi는 사유가 감사 로그에 남는다고 하는데 | 결정 필요 | 소유자 결정 10 |
| lane2:386 | 굿즈 취소 503(높음, 재현함, 2026-12-17 승인 "바로 다음에 고치기"): core-svc Grp | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:400 | 낮음(전부터, CI 실행 50024809101에서 한 번): services/queue-svc/test-in | 고침 | 첫 PING이 거절되면 안 켜짐으로 보고 다시 묻는다(services/queue-svc/test-int/valkey.ts) |
| lane2:483 | 승인 이력이 있는 공연에서 바꾼 규칙이 승인된 뒤, core-svc가 명단의 잠금 시각(명단을 더 바꿀 수  | 결정 필요 | 지금도 사실이다. 승인하는 DB 역할(core_ops)에 명단 갱신 권한이 없어 코드만으로 고칠 수 없다. 소유자 결정 1 |
| lane2:511 | 주문 현황의 공연 거르기가 늘 0건이다(계획 Q-02). services/core-svc/src/module | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:512 | 상품 만들기(createPartnerProduct)에 멱등 키(같은 요청을 한 번만 처리하게 하는 번호)가  | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:515 | 주문별 배송지 조회(getPartnerMerchOrderDelivery)가 계약에만 있고 core-svc에  | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:516 | 송장 파일은 항목 ID(itemId)를 쓰는데 화면의 목록에는 주문 ID만 보인다. 항목 ID는 파트너 관리 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:520 | 로컬 서버 묶음(tools/local)에 교환권을 확인할 열쇠 PEAKET_MERCH_VOUCHER_KEY가 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane2:533 | 낮음(RV-16): 상품 목록·주문 현황·상품 정산의 [더 보기]가 휴대폰 폭에서도 보이는지 보는 시험이 없 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane3:8 | BAT-200(BOT-090): 같은 회차를 취소하고 다시 줄 선 뒤 또 격리되어 이의를 보내면 앞 대기 참 | 결정 필요 | 소유자 결정 4 |
| lane3:11 | BAT-200(BOT-090): 로컬 게이트웨이 대역이 x-forwarded-for를 다시 채우지 않아 qu | 안 고침 | 로컬 대역에서만 IP가 빈다. q:dup 해석은 entry/index.ts가 이미 내보낸다 |
| lane3:15 | BAT-200: queue-svc entry-store.int의 Q-T45④가 PC 부하로 한 번 대기열 R | 안 고침 | PC 부하로 한 번 흔들린 시험이다. 오늘 통과했다 |
| lane3:29 | HOT-012 구현 리뷰 IR-08(낮음): 저장소가 거절한 답도 차단기 창의 '끝난 호출'에 들어 실패율을 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane3:30 | HOT-011: queue-svc 통합 전체 실행 때만 시간에 기댄 묶음 시험 Q-T52③(test/batc | 안 고침 | PC 부하로 한 번 흔들린 시험이다. 오늘 통과했다 |
| lane3:35 | BAT-203: queue-svc 전체 시험을 두 번 돌리는 가운데 GrpcTrustRisk.verify(V | 안 고침 | PC 부하로 한 번 흔들린 시험이다. 오늘 queue-svc 단위 926개가 모두 통과했다 |
| lane3:46 | W7-audit(S5): 0022가 core_app에 후기 작성자 칸과 takedown_action.rest | 결정 필요 | 소유자 결정 3 |
| lane3:49 | W7-audit(N2·N3·N4): ASVS catalog-review 14.2.7 행이 신고 기록·후기 사 | 고침 | PDF 503의 제목을 계약과 맞췄다. 신고 기록과 사진의 정비 일은 이미 있다(review-report-retention·review-image-cleanup) |
| lane3:52 | W8-ci-fix(W4): 언젠가 날짜가 지나 터질 고정 날짜 test-int 넷 — core-svc cat | 고침 | 2027-01-01과 2027년 봄에 깨질 두 시험을 돌리는 때 기준으로 바꿨다. 나머지 둘은 날짜가 지나도 뜻이 같다 |
| lane3:55 | W8-audit2a(다시 보기 N2): 이전 판 행 고치기 정비 일(review-purge-legacy)이  | 고침 | 멈춤 신호로 끝나면 남은 수를 세지 않는다(review-maintenance.ts) |
| lane3:56 | W8-audit2a(다시 보기 N4): 메모리 후기 저장소의 새 상수 ACCOUNTS_WITHDRAWN이 i | 안 고침 | 같은 글을 세 곳에 적었을 뿐이라 동작이 같다 |
| lane3:196 | 게이트 구역이 빠진 좌석맵으로도 판매 승인이 된다(높음). offline-gate.md §7은 구역을 반드시 | 결정 필요 | 소유자 결정 2 |
| lane4:5 | BAT-052(R-690) 리뷰 정리 목록(계획 docs/review/plans/BAT-052.md '##  | 고침 | COR-02·CON-07·CON-10·CON-11·SEC-07을 고쳤다. COR-04(클러스터 시험)·COR-07(시험)은 남고, CON-06·SEC-06은 새 상한 값이 필요하다(소유자 결정 11) |
| lane4:6 | BAT-052(R-690) 검증 놓침(통과 기준 밖): M26a·V13(겹친 가드가 가림), V7(다시 보낼 | 안 고침 | 시험이 놓친 변형 이야기다. 동작은 맞고 바깥 가드가 막는다 |
| lane4:7 | BAT-052(R-690) 검증 판정: 4429 too many로 닫는 모든 연결이 100ms 유예·jti  | 안 고침 | 정본과 표현만 다르고 해가 없다 |
| lane4:8 | BAT-052(R-690) 뺀 ASVS 27행(장부 범위를 좁힘, 감독 결정 2026-11-18): 3.3. | 고침 | 구현 위치에 기존 시험 경로를 적거나 시험을 더했다. seat-hold에서는 4.2.1만 남는다 |
| lane4:9 | BAT-052(R-690) 입장 토큰 확인 규칙이 packages/platform verifyAdmissio | 안 고침 | 두 벌이 같은 규칙이고 시험이 따로 있다. L1:267과 함께 합친다 |
| lane4:11 | 감독 넘김(BAT-416 RV-02, 낮음): 차례 배포 중 옛 purchase-svc 파드가 changed | 안 고침 | 옛 판이 운영에 배포된 적이 없다 |
| lane4:12 | BAT-053(R-694) CON-08 낮음: 세대 바뀜 등으로 박자 밖에서 보낸 묶음을 advance 전이 | 이미 고쳐짐 | 박자 밖에서 보낸 묶음은 판정에 세지 않는다(hub.ts flush의 inTick) |
| lane4:14 | BAT-053(R-694) WIR-08·TO-2·검증 M27 낮음: 시작 파일의 Degraded 로그 줄(o | 안 고침 | 로그 한 줄의 이음새다. 허브가 넘기는 값은 이미 시험한다 |
| lane4:15 | BAT-053(R-694) 검증 놓침(통과 기준 밖): E12(20ms 몫 정각 경계 시험 없음), E17( | 고침 | 20ms 정각 경계, 지난 차례 건너뛰기, 두 번째 되돌림 시험을 더했다(degraded.test.ts·degrade-judge.test.ts) |
| lane4:16 | BAT-053(R-694) CON-02 곁가지 낮음: 같은 박자에 맺은 연결들의 하트비트가 한 박자에 몰린다 | 안 고침 | 연결 5,000개의 하트비트가 한 박자에 몰릴 때의 늦음은 재야 안다(HOT-460) |
| lane4:17 | BAT-053(R-694) 검증 참고: observability §3 realtime-gw 행에 realti | 고침 | observability §3 realtime-gw 행에 두 지표를 더했다 |
| lane4:19 | W11-rtgw-flake(R-700) RV-01·검증 낮음: 좌석 글 바이트 같음 단언이 RF-T6 몸 안 | 안 고침 | 시험 도우미의 자리 이야기다 |
| lane4:21 | W11-rtgw-flake(R-700) RV-05 정보: 같은 꼴로 느려질 수 있는 시험 후보 — realt | 안 고침 | 느려질 수 있다는 후보일 뿐이고 오늘 모두 통과했다 |
| lane5:128 | TR-14(낮음): 계획 §6의 시험 ID 자리표시(OPS-05~07·WEB-01~04)가 실제(OPS-05 | 결정 필요 | 소유자 결정 12 |
| lane5:129 | review_image의 실제 SQL(제약·색인·GRANT)과 같은 사진을 두 후기에 동시에 붙이는 경합은  | 이미 고쳐짐 | test-int/review-images.int.test.ts가 있다 |
| lane5:141 | 2026-11-26 구현 리뷰가 Docker로 확인한 것: 잠금 lane5-F-07-10로 기존 후기 통합  | 이미 고쳐짐 | 저장소가 사진을 모두 떼어 낸 뒤 다시 붙인다(drizzle-review-store.ts 251행). 시험은 review-images.int.test.ts다 |
| lane5:142 | 남은 위험(기록): 가린 후기의 사진은 API 응답에서만 빠지고 공개 CDN 객체 주소는 남는다. 불법 촬영 | 결정 필요 | 소유자 결정 13 |
| lane6:161 | 2026-12-10 F-02-8(R-997)로 Q-T12와 G-09의 기대 결과(리더 파드 SIGKILL 뒤 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |
| lane6:165 | 2026-12-10 FIX-train3(R-1001) 닫힘: 3차 열차 CI 48499406117의 여섯 공 | 이미 고쳐짐 | 그 줄에 닫힘으로 적혀 있다 |

나머지 168줄은 판정하지 않았다. 다른 분야(예매 주문·결제·환불, 알림, 검색, 웹·파트너 화면, 게이트웨이·배포, 관제, 포렌식)의 줄로 보고 넘겼고, 지금도 사실인지 확인하지 않았다: lane1:42, lane1:43, lane1:47, lane1:48, lane1:59, lane1:60, lane1:61, lane1:70, lane1:113, lane1:114, lane1:124, lane1:125, lane1:131, lane1:135, lane1:136, lane1:157, lane1:194, lane1:195, lane1:196, lane1:260, lane1:269, lane1:270, lane1:271, lane1:276, lane1:277, lane1:280, lane1:306, lane1:343, lane1:351, lane1:354, lane1:378, lane1:403, lane1:405, lane1:410, lane1:413, lane1:435, lane1:449, lane2:16, lane2:18, lane2:19, lane2:22, lane2:24, lane2:31, lane2:33, lane2:34, lane2:35, lane2:36, lane2:37, lane2:38, lane2:42, lane2:51, lane2:55, lane2:73, lane2:79, lane2:107, lane2:114, lane2:116, lane2:118, lane2:122, lane2:125, lane2:133, lane2:134, lane2:136, lane2:137, lane2:141, lane2:151, lane2:152, lane2:155, lane2:161, lane2:189, lane2:194, lane2:196, lane2:197, lane2:198, lane2:199, lane2:205, lane2:238, lane2:266, lane2:283, lane2:286, lane2:317, lane2:318, lane2:327, lane2:328, lane2:329, lane2:330, lane2:337, lane2:348, lane2:353, lane2:354, lane2:357, lane2:361, lane2:368, lane2:391, lane2:406, lane2:408, lane2:413, lane2:416, lane2:431, lane2:435, lane2:438, lane2:439, lane2:441, lane2:442, lane2:449, lane2:457, lane2:482, lane2:485, lane2:487, lane2:504, lane2:514, lane2:524, lane2:525, lane2:526, lane2:540, lane2:541, lane2:542, lane2:543, lane2:544, lane2:553, lane2:566, lane2:572, lane2:576, lane2:587, lane2:591, lane3:12, lane3:33, lane3:51, lane3:60, lane3:67, lane3:68, lane3:72, lane3:76, lane3:82, lane3:147, lane3:149, lane3:150, lane3:152, lane3:153, lane3:154, lane4:34, lane4:37, lane4:42, lane5:11, lane5:18, lane5:19, lane5:32, lane5:34, lane5:76, lane5:77, lane5:108, lane5:119, lane5:130, lane5:139, lane6:5, lane6:7, lane6:43, lane6:67, lane6:69, lane6:70, lane6:73, lane6:76, lane6:78, lane6:82, lane6:84, lane6:87, lane6:167, lane6:180.

위 낱말이 없는 줄은 골라내지 못했을 수 있다.

## 4. ledger-notes에 적을 행

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| Q-T3 | 미검증 |  | HOT-460 | 세 구성(합본·역할별 배포·서비스 분리)을 같은 자원으로 견준 측정 기록을 찾지 못했다 |
| Q-T14 | 미검증 |  | HOT-460 | 1만·10만 명의 매진 직후 부하 측정이다. 화면이 폴링을 멈추고 원본을 부르지 않는 것은 Q-T54 ② 시험이 본다 |
| Q-T41 ⑧ | 미검증 |  | HOT-460 | T=0 부하에서 OPTIONS 수와 진입 지연을 재는 측정이다 |
| Q-T50 ①~④ | 다른 단계 |  | 외부 합성 점검 단계 | 점검용 회차와 우회가 queue-svc 코드에 없다. ops-rt의 제외만 있다(docs/observability.md §10은 증거 수준을 '설계만'으로 적는다) |
| Q-T57 ①~③ | 미검증 |  | HOT-460 | 로비 사람 확인의 부하 측정이다 |
| Q-T58 ② | 미검증 |  | HOT-460 | 진입을 막지 않는 것은 `preverify.test.ts`가 본다. 성공률은 부하에서 재야 한다 |
| Q-T58 ④ | 미검증 |  | HOT-460 | 통과한 봇 수와 막힌 사람 수를 세는 부하 측정이다 |
| S-T26 ① | 미검증 |  | BAT-095(K4) | 연결 5,000개와 실제 장애 조치가 필요하다. 세대가 오르면 구독 구역을 다시 받는 것은 `packages/seatmap/test/connection.test.ts`가 연결 하나로 본다 |
| S-T33 ⑧ | 미검증 |  | HOT-460 | S-T1 규모 부하에서 홀드 p99와 Lua p99를 재는 측정이다 |
| S-T36 ⑥ | 미검증 |  | HOT-460 | 홀드 p99는 부하 측정이다. SEAT 신호가 재평가 원시 표에 들지 않는 것은 B-T19 ④ 시험이 본다 |
| ST-T14 ② | 미검증 |  | 실제 MSK | 실제 MSK와 EKS Pod Identity가 있어야 한다 |
| ST-T20 ①② | 측정 |  | wbs 0.5.1 | 2026-10-30 로컬 실행 값이 docs/streaming.md의 그 행에 있다 |
| seat-hold:v5.0.0-4.2.1 | 미검증 | B | 실제 CloudFront·NLB | 구성요소마다 메시지 경계를 같게 보는지는 실제 앞단이 있어야 한다 |
| catalog-review:v5.0.0-4.2.1 | 미검증 | B | 실제 CloudFront·NLB | 위와 같다 |

ST-T9(`data/tests_int/test_realtime_gold.py`), ST-T11(`services/ops-rt/test-int/ops-rt.int.test.ts`), catalog-review 16.2.3(`tools/ci/log-destinations.test.mjs`)은 시험을 새로 썼다. `data/tests_int`는 CI가 돌리지 않으므로 ST-T9는 손으로 돌린다.

## 5. 소유자 결정

1. **재승인된 판매 정책의 명단에 잠금 시각이 적히지 않는다.** 파트너 화면에 '잠금 시각 없음'으로 보인다. 승인할 때 다시 계산하면 되지만, 승인을 실행하는 DB 역할 `core_ops`는 명단 표를 읽기만 할 수 있어 실제 DB에서 500이 났다(코드를 넣어 통합 시험으로 확인하고 되돌렸다). (가) `core_ops`에 명단 표의 잠금·파기 시각과 사본 번호 칸만 고칠 권한을 주는 마이그레이션 (나) 승인 뒤 정비 일이 계산한다. 추천은 (가)다: 승인과 같은 트랜잭션에서 끝난다.
2. **게이트 구역이 빠진 좌석맵: 결정됨(2026-12-24, D24-16).** 판매 승인 요청에서 막기로 해 구현했다(2절, ADR-0554, FEAT-gate-zone-check-2026-12-24).
3. **후기 작성자 칸과 `takedown_action.restored_at`을 앱 DB 역할이 덮어쓸 수 있다.** 좁히려면 권한을 바꾸는 마이그레이션이 필요하다. 추천은 권한을 따로 나누는 묶음을 여는 것이다.
4. **이의가 둘이면 첫 이의가 지워진다.** 같은 회차에 다시 줄 선 뒤 또 격리되어 이의를 보내면 정본('처음 것만')과 달리 새로 쓴다. (가) 정본대로 처음 것을 지킨다 (나) 대기 참여마다 따로 둔다. 추천은 (나)다: (가)면 두 번째 격리는 이의를 낼 길이 없다.
5. **로비 참가의 권한 확인 자리.** queue-admission §2 순서도는 게이트웨이가 `ticket:buy`를 본다고 그리고, infra §4.1과 구현은 진입·입장 확정에서만 본다. 추천은 순서도를 구현에 맞추는 것이다(본인확인 전 거절은 queue-svc가 이미 한다).
6. **결제가 실패한 뒤 남은 좌석으로 다시 주문하면 409다.** 화면에 다시 고르라는 안내가 없다. 추천은 그 409에서 좌석 다시 고르기로 보내는 것이다.
7. **입장했던 사람의 다시 줄 서기.** planning/03 §2.1과 Q-T35 ③은 입장한 적이 있으면 다시 줄 설 수 없다고 하고, ADR-0486 결정 5와 코드는 구매 세션이 끝나면 다시 줄 설 수 있게 한다. 추천은 정본 두 곳을 ADR-0486에 맞추는 것이다.
8. **화면 정본의 '구매 세션 무활동 4분 경고'(frontend §5.10)**와 좌석 화면의 `무활동 경고` 상태는 ADR-0491 뒤로 쓸 일이 없다. 추천은 둘 다 없애는 것이다.

9. **대기실이 이름 없는 입장 확정 403을 '다른 곳에서 이미 입장'으로 끝낸다.** 게이트웨이가 만든 403에도 같은 화면을 보이고 저장된 대기표를 지운다. 정본에 이 경우의 규칙이 없다. 추천은 대기표를 지우지 않고 공통 오류 안내와 [다시 시도]를 보이는 것이다.
10. **회차 규모 올리기의 사유가 감사 로그에 남지 않는다.** openapi는 남는다고 한다. 감사 로그는 ops-svc에 있어 core-svc가 보내는 길이 필요하다. (가) 판매자 정보 변경처럼 core 표에 두고 ops로 보낸다(마이그레이션 필요) (나) 계약에서 그 문장을 뺀다. 추천은 (가)다.
11. **realtime-gw의 새 상한 둘.** 보내기 버퍼의 파드 전체 상한과, 연결 하나가 보내는 프레임 수 상한이 없다. 값이 정본에 없다. 연결마다의 상한(1MiB, 구독 초당 2번)은 이미 있다. 추천은 K4 측정 때 값을 정하는 것이다.
12. **CS 책임자(cs_lead)의 후기 조치.** 서버와 화면 설계(d5 §7.6)는 허용하고 openapi의 역할 칸은 cs_agent만 적는다. 추천은 openapi에 cs_lead를 더하는 것이다.
13. **가린 후기의 사진은 공개 주소로 계속 열린다.** 화면과 API에서만 빠진다. (가) 가릴 때 공개 객체를 지우고 풀 때 다시 만든다(원본 보관 필요) (나) 비공개 자리로 옮긴다 (다) 불법 촬영물 가림에만 옮긴다. 추천은 (나)다: 풀 수 있고 사유와 관계없이 같은 규칙이다.

## 6. 돌린 시험과 돌려야 할 시험

단위 시험과 타입 검사(모두 이 가지에서 돌렸다):

- 네 서비스 전체와 타입 검사: queue-svc 926, admission-ctrl 532, core-svc 2,034개 통과. purchase-svc는 5,228개 가운데 하나(데이터 분류표에 빠진 키)가 실패해 표를 고친 뒤 그 파일을 다시 돌려 통과했다.
- 화면: 구매 세션·좌석·결제·보안 관련 341개, 대기실 9개, 대기실 axe 검사 Chromium 7개 통과.
- 계약: 생성물 대조와 api-client 159개 통과. `tools/ci`·`deploy`의 닿는 시험 142개, trust·analytics-ingest·ops·inv-forensics의 바꾼 파일 통과.
- 바꾼 코드의 ESLint 통과. `python tools/doc-check/check_all.py` 오류 0.

통합 시험(실제 Valkey·PostgreSQL·S3 대역) 통과:

- queue-svc `rejoin`·`admission-store`·`entry-store`·`state-snapshots`
- admission-ctrl `leader-store`
- purchase-svc `purchase-session`·`seat-store`·`seat-rebuild`·`pin-failed-mark`·`pin`·`session-sweeper`·`sale-state`·`sale-control`·`f021-sale-pause-control`·`f021-sale-rev`·`seat-model`
- core-svc `image-store-s3`·`sale-approval`

2차에서 더 돌린 것(통합 가지로 옮기기 전):

- core-svc 단위 2,041개(첫 실행에서 새 단언 하나와 구역이 빠진 옛 시험 자료 하나가 실패해 고친 뒤 그 파일들을 다시 돌려 통과), realtime-gw 112, seatmap 219, validation 32, purchase-svc 닿는 파일 331, 파트너 화면 264, 관제 판매 승인 화면 31개 통과
- 통합: core-svc `sale-review-db` 12개, ops-rt 6개(ST-T11 포함) 통과

통합 가지(43e507e99) 위로 옮긴 뒤 다시 돌린 것:

- 타입 검사 34개 작업 통과(열다섯 작업 공간과 그 의존). core-svc 2,128, purchase-svc 5,254, queue-svc 926, realtime-gw 112, seatmap 219, validation 32, api-client 160, 게이트웨이와 로그 목적지 144, 웹 좌석·기능 532개 통과
- admission-ctrl 532개 가운데 하나(`tls-client.test.ts`의 원본 훑기)가 PC가 바쁠 때 5초 시간 초과로 실패했다. 같은 가지의 앞 실행에서는 통과했다. 앞 실행에서 실패한 `member-bytes.test.ts`는 공용 판정 고침을 되돌린 뒤 통과했다
- 문서 점검에 남은 오류 7은 통합 가지의 `docs/lanes/owner-decisions-2026-12-24.md`가 아직 없는 ADR(0548~0552·0555·0558)을 가리키는 것이다. 이 갈래가 만든 오류는 없다. ESLint는 git에 안 보이는 옛 빌드 결과물 폴더(`apps/web/queue-room/dist-check`)에서만 걸려 그 폴더를 지웠다. 지운 뒤 바꾼 서비스·화면·패키지에서 오류 0이다
- 통합: `data/tests_int/test_realtime_gold.py` 4개(ST-T9, 16분), purchase-svc `seat-model`·`pin` 통과. `pin-failed-mark`는 하나가 Redis 호출 마감 100ms를 넘겨 실패해, 같은 까닭으로 쓰는 `patient-redis` 연결로 바꿨고 다시 돌리지 못했다

통합 가지(0e1b75247) 위로 한 번 더 옮긴 뒤:

- 타입 검사(core-svc·파트너·관제·api-client와 의존) 통과, 계약 생성물 일치
- core-svc `sale-review-db.int`·`rls.int` 42개 통과(마이그레이션 0098, 새 AZ-T5 ⑧ 포함)
- core-svc 단위 2,142개 가운데 2,139개 통과. `search-read-model-locks`는 시간 초과로 실패했고 따로 돌려 통과했다. 다른 한 파일은 준비 단계 10초 시간 초과로 시험 둘을 건너뛰었는데, 출력이 잘려 파일 이름을 모른다. 앞 실행(2,128개)은 모두 통과했다
- purchase-svc `pin-failed-mark.int`는 다시 돌렸지만 결과 줄이 나오지 않아 확인하지 못했다

돌려야 할 것(자리와 docker 잠금을 얻지 못했다):

- core-svc `sale-eligibility.int`(하위 앱 시작 시간 초과), `seatmap-save.int`, `production-image.int`, `catalog.int`, `maintenance-round.int`
- purchase-svc `pin-failed-mark.int`
- queue-svc `f025-preview-waiting.int`·`priority-grant.int`(고친 시험), `sale-state.int`·`reassess-isolation.int`
- realtime-gw 통합 전체, ops-svc 통합 시험(판매 일시정지 제어), payment-svc `purchase-path-e2e.int`
- 첫 화면 JS 예산 검사(`tools/web-checks`)
- 판매 일시정지, 입장 게이트 안내(편집기·승인 요청·관제)를 실제 화면에서 눌러 보는 확인


## 7. 남은 것

- 장부 20개(4절): 측정, 실제 클라우드, 아직 만들지 않은 기능(Q-T50)이다.
- 정리 목록: 네 분야 113줄은 모두 판정했다(고침 28, 이미 고쳐짐 35, 안 고침 40, 결정 필요 10). 다른 분야로 본 168줄은 판정하지 않았다.
