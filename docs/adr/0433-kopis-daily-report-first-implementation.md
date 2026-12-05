# ADR-0433: 공연예술통합전산망 1일 전송의 첫 구현 — 원장 읽기 포트, 원장 대조 해시, 전송 기록 칸, 하루 넘김 판정

- **상태**: 채택(2026-12-05, 추천 적용, 계획 [docs/review/plans/F-07-16.md](../review/plans/F-07-16.md)). 결정 2의 실제 원장 읽기 경로는 [ADR-0434](0434-kopis-reconciled-ledger-day-sources.md)가 정했다(payment 금액·건수 + purchase 표 수).
- **관련**: [ADR-0045](0045-intermediary-legal-status.md)(전송 의무), [ADR-0069](0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md) 결정 10(온세일 때 미루기), [ADR-0244](0244-production-description-doc-and-kopis-fields.md)(공연의 전산망 칸), [ADR-0404](0404-event-refund-onsale-window-deferral-source.md)(일괄 환불의 같은 미루기), [ADR-0418](0418-step-lines-close-at-target-grade.md)
- **관련 ID**: FR-054, R-T16, LCH-170(합친 LCH-140), ASVS v5.0.0-1.2.3·1.3.3·1.5.2·15.2.3·15.3.2·16.3.4·16.5.2

## 맥락

- 정본(docs/features/transfer-refund.md §2.4·§9 10번·§13)은 core-svc 하루 작업이 '대사가 끝난 원장'(docs/features/payment.md §8)을 모아 10개 항목을 보내고, 전송 기록(날짜·회차·원장 대조 해시·결과)을 남기며, 다음 날까지 실패하면 CS 처리함과 경보에 올린다고 정했다. 연동 규격은 운영기관에서 받는다(§12).
- 원장과 대사 결과(`reconciliation_run`)는 payment-svc DB에만 있다. payment-svc가 내는 것은 결제·정산 사건(`trade.payments`·`trade.settlements`)과 주문 단위 gRPC(`BatchGetPayments` 등)뿐이고, '어느 날의 대사가 끝났는가'와 '그날 원장의 회차별 합'을 밖에 알리는 계약은 없다.
- CS 처리함 건 종류 `KOPIS_REPORT_FAILED`는 ops-svc 종류 목록과 data.md `cs_case`에 있지만, 건 요청 사건(asyncapi `CaseRequested.kind`)과 ops-svc가 받는 종류(`ACCEPTED_KINDS`)에는 없다.
- 정본에 해시의 입력·차례, 전송 기록의 시도 수·첫 실패 시각, '다음 날까지'의 경계가 없다.

## 결정

1. **자리**: core-svc 새 모듈 `kopis`(바운디드 컨텍스트 하나)와 relay 프로세스의 정비 일 `kopis-report`(`when: 'daily'`, 10분마다 깨어나 그날 성공할 때까지)다. 공연 쪽 항목은 같은 core DB의 공연 표에서 읽는다.
2. **원장은 포트로 읽는다**: `ReconciledLedger.day(reportDate)`가 그날 대사가 모든 결제사에서 끝났으면 회차별 합(승인 건수·표 수·승인 금액·환급 건수·환급 표 수·환급 금액)을, 아니면 '아직'을 준다. 이 결정의 첫 구현은 메모리 대역과 '연결 안 됨' 조립뿐이고, 연결이 없으면 일을 등록하지 않고 시작 때 경고 한 줄을 남긴다. 실제 읽기 경로(payment-svc 쪽 계약과 구현)는 다른 갈래가 그 서비스를 고치는 동안 열 수 없어 남긴 몫이다.
3. **원장 대조 해시**: 줄 문자열 `kopis-ledger-v1` · 보고 날짜(KST `YYYY-MM-DD`) · 회차 ID · `승인건수|표수|승인금액|환급건수|환급표수|환급금액`(10진 정수)을 이 차례로 `\n`으로 잇고 끝에도 `\n`을 붙여 UTF-8 SHA-256 소문자 16진 64자로 만든다 [가정]. 결제사가 여럿이면 합친 뒤 센다. 보낸 본문의 원장 숫자로 다시 세도 같은 값이어야 한다.
4. **전송 기록 `kopis_report`**(core DB, 마이그레이션 0076): data.md의 다섯 칸(`report_date`·`event_id`·`payload_hash`·`status`·`sent_at`)에 `attempts`·`first_failed_at`·`last_error`(오류 코드만, 64자 [가정])·`overdue_raised_at`·`onsale_deferred_since`·`created_at`·`updated_at`를 더한다. 기본 키는 (`report_date`, `event_id`)다. 첫 시도 결과로 행을 만들고, 성공이면 `SENT`, 실패면 `RETRYING`, 하루 넘김이면 `FAILED`다. `FAILED`도 계속 다시 보내고 성공하면 `SENT`가 된다.
5. **보낼 날과 하루 넘김**: 날짜 D는 D+1(KST)부터 보낸다. 지난 7일 [가정] 가운데 `SENT`가 아닌 회차가 남은 날을 오래된 차례로 돈다(그래서 다음 날 누락분을 함께 보낸다). D의 회차가 D+2 00:00 KST(보낼 날이 끝난 때)에 `SENT`가 아니면 하루 넘김이다. 행마다 한 번 경보를 낸다.
6. **경보와 CS 처리함**: 경보는 지표 `kopis_report_failed_days`(docs/observability.md 법정 처리 기한 신호, 라벨 없음)와 SEV2 [가정] 로그 한 줄(`kopis-report-overdue`)이다. CS 처리함 건은 포트 `KopisOverdueCases`로 두고 첫 구현은 로그 어댑터다. 건 요청 사건에 `KOPIS_REPORT_FAILED`를 더하고 ops-svc가 받게 하는 일은 남긴 몫이다.
7. **온세일 미루기**: 첫 전송은 미루지 않고, 시도한 적 있는 날의 재전송 묶음(날짜 하나)만 대형·중형 윈도우 [오픈 − 10분, 오픈 + 60분) 안에서 시작하지 않는다. 이미 시작한 묶음은 끝낸다. 미룸은 날짜마다 이어서 최대 70분이다. 규칙 값은 purchase-svc `onsale-deferral.ts`(ADR-0404)와 같고, core-svc 안에 같은 순수 함수를 둔다(서비스끼리 원본을 가져오지 않는다). 일정 원천은 catalog의 판매 오픈 목록(`listOnsaleOpens`)이다. 읽지 못하면 마지막으로 읽은 목록을 쓰고 SEV3 로그다.
8. **시뮬레이터**: 연동 규격 전까지의 대역 서버는 core-svc 시험 지원 파일(`test/`)의 node:http 서버다. 운영 빌드(`src`)에 들지 않는다(ASVS 15.2.3). 멈춤·다시 켜기를 시험이 조절한다. 보내는 쪽 HTTP 어댑터는 설정된 주소에만 보내고 리디렉션을 따르지 않는다(15.3.2). 본문 모양은 계획 '공개 인터페이스'의 [가정]이며(원장 숫자 여섯을 담은 `ledger` 칸이 있어 받는 쪽이 해시를 다시 셀 수 있다) 연동 규격을 받으면 바꾼다.

## 검토한 다른 안

| 안 | 고르지 않은 까닭 |
| --- | --- |
| core-svc가 `trade.orders`·`trade.payments`를 받아 자기 원장 사본을 만든다 | 대사가 끝났는지를 알 수 없고, 같은 돈을 두 곳에서 세게 된다 |
| core-svc가 payment DB를 직접 읽는다 | 서비스마다 DB를 따로 두는 규칙을 깬다 |
| 해시를 주문 단위 줄로 센다 | 원장 포트가 주문 줄을 넘겨야 해 payment-svc 쪽 계약이 커진다. 회차·날짜 합으로 대조하고 주문 단위 대조는 payment §8 대사가 맡는다 |
| 첫 전송도 온세일에 미룬다 | 정본은 '재전송의 새 묶음'만 미룬다 |

## 되돌릴 조건

- 운영기관 연동 규격을 받으면 결정 3의 입력·결정 8의 본문을 규격대로 바꾼다(해시 판 `v1` → `v2`).
- payment-svc 원장 읽기 경로가 정해지면 결정 2의 '연결 안 됨' 조립을 그 어댑터로 바꾼다.
