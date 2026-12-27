# Docker 단계에서 확인할 것

- **무엇**: 로컬 단계에서 구현하며 '진짜 데이터베이스나 메시지 저장소에 붙여 봐야 안다'고 적어 둔 목록이다. Docker 단계에서 기능별로 돌려 보며 지운다. 단계의 뜻과 규칙은 [architecture.md](../architecture.md) §8.6 '개발 단계 넷'에 있다(ADR-0614).
- **적는 때**: 통합 시험을 돌리지 않고 구현을 마쳤을 때, CI의 통합 시험이 실패했을 때, Docker에서 돌리다 개선할 것을 찾았을 때.
- **적을 것 예**: 새 마이그레이션(표 구조 바꾸기)과 SQL, 잠금과 동시 실행, 메시지 순서와 다시 보내기, 서비스끼리의 호출, 캐시 만료, 쓰기만 하고 돌리지 않은 통합 시험.
- **적지 않을 것**: 배포와 네트워크 문제는 [쿠버네티스 확인 목록](kubernetes-checklist.md)에 적는다. 비밀 값과 개인정보는 적지 않는다.
- **전부터 남은 것**: 이 목록을 만들기 전의 남은 확인은 [BUILD_ORDER.md](../BUILD_ORDER.md)의 '목표 안 남은 것'에 있다. Docker 단계를 시작할 때 여기로 옮긴다.

## 쓰는 법

- 한 줄에 하나씩 표 맨 아래에 더한다. 상태는 `열림`·`고치는 중`·`닫힘`이다.
- '확인 방법'에는 돌릴 시험 파일이나 눌러 볼 화면을 적는다. 다른 사람이 그 줄만 보고 확인할 수 있어야 한다.
- 닫을 때는 '결과'에 날짜, 돌린 것, 고친 커밋을 적는다. 돌리지 않고 닫지 않는다.

## 목록

| 적은 날 | 기능 | 확인할 것 | 확인 방법 | 상태 | 결과 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-27 | 승인된 좌석맵으로 팔기(LCH-080, ADR-0610) | 실시간 서버를 함께 띄웠을 때, 한 사람이 잡은 좌석이 다른 사람의 좌석 화면에 바로 바뀌는지. 좌석을 고른 뒤 결제까지 끝나는지 | 새로 등록해 승인한 공연을 두 브라우저로 열어 한쪽에서 좌석을 잡고, 이어서 결제한다. 로컬 개발 서버에는 실시간 서버가 없어 보지 못했다 | 열림 | |
| 2026-12-27 | 승인된 좌석맵으로 팔기(LCH-080, ADR-0610) | 승인된 공연의 오픈 시각을 바꿔 다시 승인하면 구매 서버의 오픈 시각도 바뀌는지 | 오픈 전 공연의 시각을 바꿔 다시 승인한 뒤, 구매 서버 DB의 회차 오픈 시각을 새 값과 견준다 | 열림 | |
| 2026-12-27 | 결제사 바꾸기(C-T44·C-T53) | `f022-pg-switch-e2e.int.test.ts`가 때때로 실패하는 까닭. 파일 전체를 `develop` 46d83dce6에서 다섯 번 돌려 세 번 실패했고, 실패한 항목과 오류가 매번 달랐다(시간 초과, 지금 처리할 수 없음). 좌석맵 변경을 더한 코드에서는 C-T44 ②가 실패했다(`new-payment-paused`) | `pnpm --filter @peaket/ops-svc test:integration test-int/f022-pg-switch-e2e.int.test.ts`를 다른 무거운 일 없이 여러 번 돌린다 | 열림 | |
| 2026-12-27 | 선예매 명단 다시 넘기기(Q-T36, ADR-0261·0265) | 고친 통합 시험이 통과하는지. 새 시험은 core-svc가 쓴 명단 사본을 queue-svc의 진입 저장소가 읽는지 본다. 같은 흐름을 로컬 DB·Valkey에서 일회용 스크립트로만 확인했다 | `pnpm --filter @peaket/core-svc test:integration test-int/queue-sale-eligibility-copy.int.test.ts test-int/sale-eligibility.int.test.ts` | 열림 | |
| 2026-12-27 | 부정 거래 조사의 증거 묶음(FX-T13, ADR-0619) | ClickHouse가 새 질의 넷을 받아들이는지, 로그인 전 기록이 여정으로 이어지는지, 받은 파일이 Arrow로 열리는지, 읽기 전용 계정으로 `wait_end_of_query`가 허용되는지. 단위 시험은 보내는 문장과 매개변수만 봤다 | `inv` 표가 있는 ClickHouse와 S3 흉내를 띄우고 조치한 사건의 증거 묶음을 만들어 봉인까지 가는지 본다. 통합 시험은 아직 없어 이때 쓴다 | 열림 | |
| 2026-12-27 | 게시물 좌석 대조(FX-T19, ADR-0619) | 티켓 서버의 좌석 이름 조회 SQL이 빈칸과 대소문자를 맞춰 표를 찾는지. 회차 표가 5만 장일 때 걸리는 시간 | `scanner-seat-label.int.test.ts`와 같은 무대에 `ListFraudTickets`의 `seat_labels` 시험을 더해 돌린다 | 열림 | |
| 2026-12-27 | 이의 보상 건(R-T35)·기관 제출(FX-T20, ADR-0619) | 실제 데이터베이스에서 보상 건이 표마다 하나만 열리는지, 제출 파일을 붙이면 자료 요청이 EXTRACTED로 바뀌는지 | 이의를 인정한 매진 등급 사건으로 CS 처리함을 보고, '증거 묶음'으로 승인한 요청으로 기관 제출을 내보낸다 | 열림 | |
| 2026-12-27 | 광고 수신 동의의 처리 결과 알림(I-T96·N-T42, ADR-0618) | 계정 설정에서 동의를 켜고 끄면 identity-svc의 사건이 Kafka를 지나 알림함과 이메일까지 가는지. PostgreSQL에서 수신 거부를 두 번 눌러도 사건이 하나인지. 단위 시험은 두 서버를 따로 봤다 | `pnpm --filter @peaket/identity-svc test:integration test-int/recipients.int.test.ts test-int/identity-profile.int.test.ts`와 `pnpm --filter @peaket/core-svc test:integration test-int/partner-inbox-settle.int.test.ts`를 돌린다. 이어서 개발 스택을 다시 빌드해 켜고 `/my/settings`에서 스위치를 켜고 끈 뒤 알림함을 본다 | 닫힘 | 2026-12-27 소유자 지시로 바로 확인했다. 적은 시험과 `ad-consent-reconfirm`·`maintenance-round`·`withdrawal`·`app-role-grants`(identity-svc), `fan-notify`(core-svc) 통합 시험이 통과했다. 앱 역할에 `consent.reconfirmed_at`을 고칠 권한이 없던 것을 찾아 고쳤다(ADR-0621). 개발 스택에서 `/my/settings`의 스위치를 켜고 꺼 알림함에 둘 다 온 것을 봤다. 개발 스택에 identity 릴레이가 없던 것도 더했다. 이메일은 대행이 없어 작업이 만들어진 것까지만 봤다 |
| 2026-12-27 | 자료 요청 승인 때 제출 파일 고르기(ADR-0620) | 다시 뽑기의 목록과 머문 건수 SQL이 증거 묶음을 기다리는 건을 빼는지. 칸이 없는 옛 승인 건은 그대로 세는지 | `pnpm --filter @peaket/ops-svc test:integration`에서 자료 요청 저장소 시험에 `fileSource`가 있는 건과 없는 건을 더해 돌린다 | 열림 | |
| 2026-12-27 | 파트너 명단 내려받기(SCR-027, J-T26) | 재인증 뒤 명단 파일이 실제로 내려오고, 다운로드 이력에 회차와 건수가 남는지 | 구매 서버까지 켠 파트너 콘솔에서 예매가 있는 회차의 [예매자 명단]을 내려받는다 | 열림 | |
| 2026-12-27 | 파트너 정산 계좌(SCR-020, J-T42) | 계좌 변경이 성공했을 때와 결제사 반영 실패(502) 뒤에 새 판으로 다시 내지는지. 예금주 조회가 없는 서버에서는 503까지만 봤다 | 예금주 조회와 지급대행 흉내 서버를 붙이고 계좌를 바꾼다. 한 번은 결제사 답을 실패로 준다 | 열림 | |
| 2026-12-27 | 파트너 판매 승인 요청(SCR-021, S-T41) | 서버가 받은 뒤 답만 잃었을 때 승인 대기로 바뀌어 보이고 계좌번호가 화면에 남지 않는지 | 이미지와 게시할 좌석맵을 갖춘 초안 공연에서 요청을 보내고 브라우저에서 답만 끊는다 | 열림 | |
| 2026-12-27 | 파트너 현장 운영(SCR-037, GAT-360) | 기기 배치·이상 표시·스태프 초대가 실제 서버에서 도는지, 보는 도중 회차가 바뀌지 않는지 | 티켓 서버까지 켠 파트너 콘솔에서 [현장] 탭을 열어 배치를 바꾸고 초대를 보낸다 | 열림 | |
| 2026-12-27 | 답을 잃은 파트너 쓰기 넷(ADR-0616) | 마이그레이션 0152·0153이 적용되는지, 파트너 역할이 새 작업 넷의 멱등 기록을 쓰고 읽는지, 같은 요청이 한꺼번에 와도 웹훅·비밀·이미지·승인 요청이 하나인지. 이 변경으로 요청 머리를 고친 기존 통합 시험도 돌린다 | `pnpm --filter @peaket/core-svc test:integration test-int/partner-write-idempotency.int.test.ts test-int/idempotency-rls.int.test.ts test-int/production-image.int.test.ts test-int/image-job.int.test.ts test-int/sale-review-db.int.test.ts test-int/seat-layout-chain.int.test.ts test-int/shop-notify.int.test.ts test-int/webhook-lease.int.test.ts test-int/webhook-lease-concurrent.int.test.ts` | 열림 | |
| 2026-12-27 | 없는 것과 아직 없는 것의 404 이름(ADR-0617) | 이상 건이 있는지 보는 SQL이 실제 표에서 도는지. 리포트·봇 표본이 없는 회차와 없는 회차가 core 서버 답으로 갈리는지 | 근거 없는 이상 건을 하나 넣고 관제에서 연다. `pnpm --filter @peaket/ops-svc test:integration test-int/bot-review-wiring.int.test.ts test-int/event-report-store.int.test.ts` | 열림 | |
| 2026-12-27 | 양도 받는 사람 찾기(F-05-11) | 티켓 서버가 진짜 계정 서버에서 휴대폰 번호와 회원 코드로 받는 분을 찾고, 가린 닉네임을 받는지. 휴대폰 찾기와 닉네임 읽기가 계약과 다른 서비스를 불러 늘 실패하던 것을 고쳤고, 시험용 gRPC 서버로만 봤다 | dev-stack을 켜고 `/my/tickets/{ticketId}/transfer`에서 두 방법으로 찾아 닉네임이 가려져 보이는지, 받은 요청 화면에 보낸 분 닉네임이 보이는지 본다 | 열림 | |
| 2026-12-27 | 명단을 나눠 내려받기(FR-024·027·064, J-T26) | 배송 명단을 1,000건씩 이어 읽는 SQL이 실제 표에서 행을 빠뜨리지 않는지. 큰 파일이 조각으로 끝까지 내려오는지 | `services/core-svc/test-int/shop-partner-merch.int.test.ts`와 `export-audit.int.test.ts`. 같은 시각의 주문을 1,000건 넘게 넣고 받은 줄 수를 센다 | 열림 | |
| 2026-12-27 | 큰 파일 계산을 작업 스레드로(HOT-210·HOT-250, ADR-0622) | 빌드한 이미지에서 작업 스레드가 뜨는지. 좌석맵 가져오기와 판매 자격 명단 올리기가 전과 같은 답을 주는지. 금지한 키가 든 해석 결과를 막는지 | `services/core-svc/test-int/seatmap-import.int.test.ts`와 `sale-eligibility.int.test.ts`. 이미지로 띄운 core-svc에 5만 석 파일과 50만 줄 명단을 올린다 | 열림 | |
| 2026-12-28 | 셔플 순번을 워커 스레드로(Q-T6, ADR-0624) | 빌드한 이미지에서 순번 스레드가 뜨는지(경고 `shuffle_order_fallback`이 없는지). 진짜 Redis에 쓴 번호와 결과 파일이 참조 계산과 같은지 | `services/admission-ctrl/test-int/`의 `batch-store`·`rb35-store`·`root-disclosure`·`result-objects`·`start-result-files`. 이미지로 띄운 admission-ctrl에 4,096명 이상의 로비를 게시한다 | 열림 | |
| 2026-12-28 | 양도 회수 예고와 소명(FR-059, ADR-0623) | 마이그레이션 0126·0127이 적용되는지, 겹친 소명 둘과 승인이 겨룰 때 소명이 하나만 이어지는지, 5분 작업의 목록 SQL이 부분 인덱스를 쓰는지. 단위 시험은 메모리 저장소로 봤다 | `pnpm --filter @peaket/ops-svc test:integration`의 승인 수명주기 저장소 시험에 `startReclaimNotice`·`attachReclaimAppeal`·`openReclaimNotices`를 더해 돌린다 | 열림 | |
| 2026-12-28 | 소명 글과 결과(FR-061·FR-073, ADR-0625) | 마이그레이션 core 0154·0155, ops 0128·0129가 적용되는지, 결과를 돌려준 소명 글이 3년 뒤 사유와 함께 지워지는지, 두 파드가 같은 결정을 함께 보내도 하나만 적히는지. 단위 시험은 메모리 저장소로 봤다 | `pnpm --filter @peaket/core-svc test:integration test-int/support-appeal.int.test.ts test-int/withdrawal-retention.int.test.ts`와 ops-svc의 `appeal-account-purge.int.test.ts` | 열림 | |
| 2026-12-28 | 남은 긴 계산 셋(Q-T6, FX-T19, ADR-0626) | 65,536명 이상의 로비가 빌드한 이미지에서 정렬 스레드로 루트를 공시하는지(`shuffle_order_fallback`이 없는지). 5만 석 판과 상한 크기 캡처를 읽는 동안 다른 요청이 늦지 않는지 | `services/admission-ctrl/test-int/root-disclosure.int.test.ts`, `services/core-svc/test-int/seat-layout-chain.int.test.ts`. 이미지로 띄운 purchase-svc·ops-svc에 상한 크기 파일을 준다 | 열림 | |
| 2026-12-28 | 수집본·예매 제한 기록 파기(FX-T19·V-T32, ADR-0627) | 새 통합 시험이 통과하는지. 사건이나 증거 묶음이 붙든 수집본을 남기는지, 두 파드가 함께 지워도 파기 기록이 하나인지, 탈퇴 사건이 Kafka를 지나 제한 기록에 적히는지 | `pnpm --filter @peaket/ops-svc test:integration test-int/external-post-retention.int.test.ts test-int/fraud-retention.int.test.ts test-int/cs-cases-kafka.int.test.ts` | 열림 | |
| 2026-12-28 | 연기된 회차의 조사 기록 기한(ST-T24, ADR-0627) | 파기 사용자 `inv_purger`의 권한으로 ClickHouse가 기한 고치기를 받는지, 고친 뒤 TTL도 새 기한을 따르는지. 단위 시험은 보내는 문장만 봤다 | `pnpm --filter @peaket/inv-ingest test:integration test-int/inv-ingest.int.test.ts` | 열림 | |
