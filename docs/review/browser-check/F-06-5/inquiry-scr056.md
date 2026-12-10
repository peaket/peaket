# 브라우저 확인: F-06-5 SCR-056 고객센터·문의 → CS 처리함 건 → 담당자 화면 가림

- 날짜: 2026-12-04(KST 09:56~09:59)
- 무대: 데모 kind `lane4-demo`, 팬 웹 `https://www.peaket.example:19441`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `1c6bf57d9`(ops-svc·console-host), `9a802cb93`(core-svc). 팬 웹 이미지(`peaket/web:demo`, 2026-12-03 01:00 빌드)는 다시 빌드하지 않았다: 문의 접수 화면·계좌번호 찾기(`apps/web/src/_pages/inquiry-new/ui/InquiryFormLive.tsx`·`model/account.ts`)는 그 뒤 바뀌지 않았다. 제품 코드·계약은 고치지 않았다.
- 계정(역할): `jimin`(팬), `daeun`(cs_agent)
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium headless(팬 1280×1000, 관제 1440×1000), `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.
- 정본·범위: d5 §5.30 SCR-056 '문의하기'·상태 표, d5 §7.6 SCR-045 '[우·문의] 문의 기록', `docs/features/transfer-refund.md` §7.1 문의(`INQUIRY`) 행(답변 3영업일), openapi `POST /v1/inquiries`·`getOpsCase`(`CsCaseDetail.messages`).
- **결과: 실패**. 팬 쪽 접수(계좌번호 찾기·확인 창·지우고 보내기·접수 완료 토스트)는 정본대로다. CS 처리함 건은 데모에 core 발행기(outbox relay)와 토픽이 없어 저절로는 생기지 않았다(무대 막힘, 같은 본문을 ops 내부 HTTP로 넣어 이어 봄). 담당자 화면에는 **문의 기록이 아예 없어** 계좌번호 가림을 확인할 수 없다(결함).

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 문의하기 | `/help/inquiries/new`, 유형 `예매·결제`, 제목, 내용 끝에 `환불은 [은행] 110-123-456789 계좌로 받고 싶습니다.`(d5 그림 시안의 예시 꼴, 합성 값) | 준비 |
| 2 | 계좌번호 확인 창 | [문의를 접수합니다] → 창 제목 `계좌번호는 적지 않아도 됩니다. 지우고 보낼까요?`, 설명 `지우고 보내면 내용의 계좌번호를 ‘(계좌번호 지움)’으로 바꿔 보냅니다.`, [지우고 보내기]·[그대로 보내기](d5 §5.30) | 통과(스크린샷) |
| 3 | 지우고 보내기 | 보낸 본문 `… 환불은 [은행] (계좌번호 지움) 계좌로 받고 싶습니다.` → `POST /v1/inquiries` **201** `Q-2612-0001`, 기한 3영업일(12/9) → 상세 `/help/inquiries/49bd3f8f-…?submitted=1`에 `접수됨`·`접수 번호 Q-2612-0001`·`문의 기록`의 지운 본문, 토스트 `문의를 접수했습니다. 접수 번호 Q-2612-0001`(d5 '접수 완료') | 통과(스크린샷) |
| 4 | 그대로 보내기 | 유형 `취소·환불(사정이 있어 공제 면제를 요청)`, 같은 꼴 숫자열 → 확인 창 → [그대로 보내기] → 원문 그대로 201 `Q-2612-0002`(담당자 화면 가림을 보려고 넣은 합성 문의) | 통과 |
| 5 | CS 처리함 건 | core가 `outbox`에 `support.cases-requested` 두 행을 썼지만 `sent_at`이 비고 데모 Kafka에 그 토픽이 없다. 데모에 core 발행기가 없어 ops 건이 생기지 않는다 | **막힘(무대)** |
| 5' | (이어 보기) 같은 본문을 ops로 | core outbox 본문 두 개를 그대로 ops `POST /internal/v1/cs-cases`(Kafka 소비자와 같은 처리기)에 넣었다 → 202 `accepted: true`, `cs_case` `3b05555c-37f7-4e00-829d-658cc5f5609a`(INQUIRY·BOOKING_PAYMENT)·`06a007f7-1b68-4add-aafe-32a1650ab201`(INQUIRY·CANCEL_REFUND), 결과 기한 = 접수 + 3영업일(12-09, transfer-refund §7.1) | 통과(대역) |
| 6 | 담당자 화면 | `daeun`이 `/cs/inbox/06a007f7-…`를 열면 `종류 문의 · 대상 f5e7d047-…(문의 ID) · 세부 CANCEL_REFUND · 기한 · 상태 열림`과 배정·결과 메모·[해결로 닫기]뿐이다. 문의 기록·본문·[답변 보내기]·[진행 경과 남기기]가 없다. `GET /v1/ops/cases/06a007f7-…` 응답 칸에 `messages`가 없다 | **실패** |

## 결함

- **SCR-045 문의 건에 문의 기록이 없어 담당자 화면 가림을 볼 수 없다.** 재현: 위 4·5'로 계좌번호 꼴을 그대로 둔 문의 건을 만든다 → cs_agent로 그 건 상세를 연다. 기대: 문의 건 상세가 문의 기록(팬·답변·진행 경과)을 시간 순으로 보이고 계좌번호 꼴은 가려 보인다(d5 §7.6 '[우·문의] 문의 기록 …{ 답변 } [[ 답변 보내기 ]]', d5 §5.30 '담당자 화면(SCR-045)은 같은 패턴을 가려 보인다', openapi `getOpsCase` 설명과 `CsCaseDetail.messages`). 실제: ops `GET /v1/ops/cases/{caseId}`가 `messages`를 싣지 않고(`services/ops-svc/src/modules/cases`에 문의 기록 읽기 없음), 콘솔 `apps/console-host/src/pages/cs-inbox`에 문의 기록·답변(`createOpsCaseReply`) 화면이 없다. 팬에게 답할 화면도 없다.

## 무대 틈(제품 결함 아님, 고치지 않음)

- 데모 무대에 core-svc outbox 발행기(`dist/relay.js`)를 띄우지 않고, Kafka 토픽 `support.cases-requested`도 없다(있는 토픽: `control.settings`·`identity.accounts-withdrawn`·`telemetry.*`·`trade.*`). 그래서 데모에서는 문의가 CS 처리함에 들어가지 않는다. 이번에는 같은 본문을 ops 내부 HTTP로 한 번 넣어 뒤 단계를 이어 봤다(core outbox의 두 행은 `sent_at`이 빈 채로 남아 있다. 나중에 발행기가 돌면 ops가 같은 `eventKey`로 하나로 모은다).

## 남은 것

- 답변·진행 경과·14일 자동 닫기와 팬 쪽 '답변 완료'·'닫힌 문의' 상태는 담당자 화면이 없어 보지 못했다.
- 합성 문의 `49bd3f8f-55e7-41b0-bd0c-bd4d0b623de0`(Q-2612-0001)·`f5e7d047-1a19-47cb-968d-3c12428eac6c`(Q-2612-0002, 원문 계좌번호 꼴 포함)와 ops 건 둘이 데모 DB에 남아 있다. 정리 때 함께 지운다.
- 참고(정본 밖): 건 상세 '세부'에 `CANCEL_REFUND` 같은 코드가 그대로 보인다.

## 스크린샷

- `scr056-account-confirm.png` — 계좌번호 확인 창
- `scr056-submitted.png` — 접수 뒤 문의 상세와 토스트
- `scr045-inquiry-agent.png` — cs_agent의 문의 건 상세(문의 기록 없음)
