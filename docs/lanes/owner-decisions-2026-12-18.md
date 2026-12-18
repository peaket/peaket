# 소유자 결정 기록(2026-12-18)

- **무엇**: 2026-12-18 소유자가 `docs/lanes/lane2-cleanup.md` 마지막 절 '출시 전에 소유자에게 다시 물을 것' 다섯 항목을 차례로 정했다.
- **바탕**: `develop` `94856d0fd`(R-1128).
- **경계**: 이 문서는 정본이 아니다. 정본은 아래 '정본 정리'의 문서이고, 코드가 바뀌는 것은 해당 묶음에서 반영한다.

| 번호 | 결정 | 정본 정리 | 다음 걸음 |
| --- | --- | --- | --- |
| D18-1 | **운영 일일 대사를 출시 전에 연결해 켠다.** 운영(`prod`) 릴레이에 온세일 일정 어댑터(`OnSaleCalendar`)를 붙인다. 일정 원천은 같은 원천인 core-svc 내부 경로 `GET /internal/v1/events/onsale-opens`를 쓴다(ADR-0404 선례, 일정 파일 쓰는 쪽이 생기면 어댑터만 바꾼다) | `docs/features/payment.md` §8, `docs/adr/0404-event-refund-onsale-window-deferral-source.md` | payment-svc 묶음 |
| D18-2 | **운영 도구 셋을 모두 출시 전에 만든다**: 결제사 단건 조회 원문 보기, 안 나간 것이 확인된 환불 재전송, 어긋난 원장 정리. 돈을 움직이는 도구 둘은 **운영 콘솔의 2인 확인 + 재인증**으로 요청자가 사유를 적고 다른 운영자가 재인증 뒤 승인·실행하며, 감사 체인·멱등 키·결과 기록을 남긴다 | RB-19, `docs/features/payment.md` §4.1·§8, `docs/architecture.md` §8.3 | 운영 도구 묶음 |
| D18-3 | **불변식 검사 P7(이중 환불)과 덜 준 환불 검사를 둘 다 출시 전에 넣는다.** `order_cancellation`의 `REFUNDED` 행 합과 결제 원장의 누적 취소액을 견주고, 결제사 취소 합과 원장도 견준다(B등급) | `docs/verification.md` §2.5 | 불변식 묶음 |
| D18-4 | **대사 완료 원장의 환급액이 두 배로 잡히는 문제를 출시 전에 고친다.** 같은 환급의 표시용 `CANCELED` 행만 빼고 실제로 돈이 나간 취소만 한 번 세게 `DrizzleReconciledLedger`를 고친다 | `docs/features/payment.md` §8, `docs/features/settlement.md` §4.1 | payment-svc 묶음 |
| D18-5 | **RB-19의 [가정] 값(24시간, 두 번째 영업일 18시)은 운영 보수값으로 확정하고, 실제 토스·포트원 가맹 계정이 생기면 콘솔 화면·단건 조회 응답(`취소요청`·처리 중 표시·상태 이름)을 확인하는 항목을 출시 전 운영 확인 체크리스트에 남긴다.** 지금 코드·런북의 [가정] 표시는 유지하고, 확인이 끝나면 정본·RB-19 문구를 실제 값으로 고친다 | RB-19, `docs/features/payment.md` §6·§12 | `docs/review/pre-release-checklist.md`(출시 전 운영 확인 체크리스트) 1절 |
