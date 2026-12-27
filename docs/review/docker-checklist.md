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
