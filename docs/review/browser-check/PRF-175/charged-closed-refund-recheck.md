# 다시 확인: PRF-175 닫힌 주문 과금 시스템 잘못 환불 §7 9(고친 뒤)

- 날짜: 2026-12-04(KST 15:29~15:31)
- 무대: 데모 kind `lane4-demo`(14:58 다시 띄운 무대), 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `5b545d101`(PRF-175-FIX 구현 포함). ops-svc·bundle·console-host를 이 커밋으로 다시 빌드·롤아웃했고 ops 0060·purchase 0048을 올렸다. bundle 좌석맵 판 파일은 롤아웃 전 사본을 새 파드에 다시 넣었다. 무대 맞춤은 `docs/review/browser-check/F-06-5/fan-lookup-states-recheck.md` '무대'.
- 계정(역할): `jun`(cs_lead), `daeun`(cs_agent)
- 정본: 계획 `docs/review/plans/PRF-175.md` §7, ADR-0423 결정 1·5, `docs/features/transfer-refund.md` §7.1(해결된 건은 다시 고치지 못함)
- 앞 기록: `charged-closed-refund.md`(§7 9 실패)
- **결과: 통과**. 해결된 건에 다시 요청하면 409 `case-already-resolved`이고 승인 업무가 늘지 않으며, 화면 글이 ADR-0423 결정 5와 같다. 1~8·10도 그대로 통과다.

## 합성 자료(데모 DB에만)

- purchase: FAILED 주문 둘(10,000원 1행, 티켓 없음, 회차 '가을 야외 페스티벌' `01a23fa7-af38-76e7-b796-9c0ee26c0202`)과 `charged_closed_order_case`(APPROVED). 주문 `9400e0dc-74f0-4e7e-b061-0a95dc8c6995`(건 `87954d8b-1730-478a-a442-4c347f2ee58b`), `7e2b9666-b4f9-435f-8f3b-3d438b17e050`(건 `d1c260a3-1d93-4a70-a2ee-c87adce29184`). 두 건 모두 실제 발권 실행기 틱이 열었다(bundle 비밀을 다시 맞춘 뒤).

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1~2 | 후보 → 건 | 첫 주문 건 `87954d8b-…` `CHARGED_ON_CLOSED_ORDER`·category `APPROVED`·결과 기한 + 4시간, 몇 초 안에 열림 | 통과 |
| 4·10 | 패널 | cs_agent는 안내와 `시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다.`만(단추 없음), API `system-refund` 403·`ticket-reissue` 409 `case-action-not-applicable`. cs_lead는 [시스템 잘못 환불]만, [다시 발권] 없음 | 통과 |
| 5~7 | 요청·건 | 사유가 비면 [환불 요청] 비활성 → 사유 입력 → **201** 승인 `b06a9a5e-fcfe-8631-a507-b5f0436ac762` → 건 해결, 열린 목록에서 빠짐 | 통과(스크린샷) |
| 8 | 승인 업무 | `SYSTEM_FAULT_REFUND`·10,000원·`CHARGED_ON_CLOSED_ORDER`·`PENDING_APPROVAL` | 통과 |
| 9 | 해결된 같은 건에 API로 다시 | `POST …/87954d8b-…/system-refund` → **409** `case-already-resolved` '이미 해결한 건입니다'. 그 주문의 승인 업무는 `b06a9a5e-…` 하나 그대로 | **통과** |
| 9' | 화면 글(낡은 화면) | 둘째 건 `d1c260a3-…`를 cs_lead 화면에서 열고 사유를 넣어 둔 사이 같은 건에 API 요청이 먼저 201(승인 `201d8a61-c8a5-86a6-b6d2-5bcc453335c6`)로 해결 → 화면의 [환불 요청] → **409** → 경보 글 `이미 해결한 건입니다. 이 건의 환불 승인 업무는 승인 업무 화면에서 확인해 주세요`(ADR-0423 결정 5 표 그대로). 그 주문의 승인 업무는 하나 | 통과(스크린샷) |

## 참고

- 9'에서 409 뒤 상세는 다시 읽지 않아 상태가 `열림`으로 남는다. [새로 고침]을 눌러야 `해결`로 바뀐다. 정본 글 밖이라 결함으로 세지 않았다.
- 승인·실행(결제사 환급)은 하지 않았다(T4). 합성 주문 둘·후보·건 둘·승인 둘이 데모 DB에 남아 있다.

## 스크린샷

- `scr045-charged-closed-refunded-recheck.png` — 첫 건 요청 뒤 승인 ID 알림과 해결
- `scr045-charged-closed-409-recheck.png` — 낡은 화면의 두 번째 요청이 받은 409 글
