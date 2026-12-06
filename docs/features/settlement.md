# 기능 설계: 정산과 지급(결제사 지급대행)

- **독자와 용도**: 파트너에게 판매 대금을 보내는 기능을 구현하는 엔지니어와 QA가 함께 보는 문서다. 다루는 것은 다음과 같다.
  - 판매 승인 때 하는 결제사 지급대행(결제사가 PEAKET 대신 파트너 정산 계좌로 판매 대금을 보내는 서비스) 등록과 정산 계좌 확인
  - 회차·결제사 단위 회차 정산서(티켓)와 파트너·결제 상점·주 단위 상품 정산서(굿즈·부가 상품)의 계산, 통지, 이의, 확정
  - 지급 묶음 승인과 결제사별 지급 실행, 상태 동기화
  - KYC(고객 신원 확인 절차)·정산 계좌 변경·이의에 따른 보류, 지급 뒤 환불과 미수금(파트너에게서 돌려받을 돈)
  - 구현하는 쪽은 payment-svc(settlement 모듈과 결제사 지급 어댑터), ops-svc, core-svc와 파트너 콘솔·관제 콘솔 화면이다.
- **원문 출처**: 원문 설계서에는 이 범위의 상세 설계가 없다. 이 문서는 2026-10-13 소유자 결정(00-summary §7 질문 22, "추천안대로 (b)로 가겠습니다")과 결제사 문서 확인에서 나왔다([ADR-0047](../adr/0047-settlement-payout-via-pg-agency.md)). 전체가 [보완]이다.
- **기준 기획 버전**: v1.0.
- **관련 ID**: FR-027, FR-052, FR-062 · POL-014, 037, 038, 039 · SCR-020, 021, 027, 045, 046, 048, 049 · CMP-031, 032, 040, 060, 062 · API(프로그램끼리 요청과 응답을 주고받는 창구) `/v1/partner/events/{eventId}/settlements`, `/v1/partner/product-settlements`, `/v1/partner/settlements/{statementId}/disputes`, `/v1/partner/payout-account`, `/v1/ops/settlements`, `/v1/ops/settlements/{statementId}/dispute-dismissal`, `/v1/ops/settlements/{statementId}/adjustments`, `/v1/ops/payout-batches`, `/v1/ops/payout-batches/{batchId}/portone-execution`, `/v1/ops/receivables`, `/v1/webhooks/toss` · 이벤트 `trade.settlements` · 보안 추적 [asvs/settlement.md](../security/asvs/settlement.md)

## 1. 개요

PEAKET은 판매 대금을 자체 계좌에 묶어두지 않고 전자지급결제대행사의 지급대행 구조를 활용하여 안전하고 투명하게 정산을 처리한다:

- **결제사 지급대행 기반 지급 구조 ([ADR-0047](../adr/0047-settlement-payout-via-pg-agency.md))**:
  - 판매 대금은 결제를 받은 결제사(PG)가 보관하다가, 지급일(기본은 회차 종료일로부터 5영업일 뒤, §5.1)에 파트너 정산 계좌로 직접 지급한다. 결제사가 보관하는 이 돈(정산대상금액)을 은행 등에 신탁·예치하거나 지급보증보험으로 따로 관리할 의무는 결제사(전자지급결제대행업자)에게 있다(전자금융거래법 제25조의4 '정산대상금액의 보호'). 이 조항은 2025-12-16 개정(법률 제21205호)으로 신설되어 2026-12-17부터 시행되고, 시행 뒤 2년 동안은 60%·80% 이상만 관리해도 된다(부칙 제2조). 결제사는 계약할 때 이 보호조치를 알려야 한다(제25조의5). 원문은 2026-10-26 국가법령정보센터에서 확인했다.
- **플랫폼의 3대 핵심 역할**:
  - **정산서 산출**: 티켓 회차별 및 굿즈/부가상품별 매출, 공제액, 플랫폼 수수료를 정밀 계산하여 정산서를 발행한다.
  - **지급 승인 및 지시**: 지급 일정을 통제하고 관리자 승인을 거쳐 결제사에 안전하게 지급 묶음 실행을 지시한다.
  - **미수금 관리**: 정산 후 환불이나 취소 배상금 상계로 발생하는 파트너 미수금을 지속 관리한다.
- **멀티 PG 분리 정산 ([ADR-0044](../adr/0044-dual-pg-selection-and-switchover.md))**:
  - 동적 결제사 선택으로 인해 한 회차의 판매 대금이 토스페이먼츠와 포트원에 분산될 수 있으므로, 정산서 발행과 지급 집행은 결제사별로 독립 운영한다.

## 2. 돈의 흐름과 책임

```mermaid
flowchart LR
    F[팬 결제] --> T[토스페이먼츠<br/>정산 잔액]
    F --> P[포트원 지급대행<br/>정산금 수취]
    T -->|지급대행 API 예약지급| A[파트너 정산 계좌]
    P -->|콘솔 일괄 지급| A
    T -.->|남는 잔액: 중개수수료·상계분| K[PEAKET]
    P -.->|남는 잔액| K
    S[PEAKET 정산서·지급 묶음] -->|지급 지시| T
    S -->|수기 정산건 등록| P
```

| 누가 | 하는 일 |
| --- | --- |
| 결제사 | 판매 대금 보관(정산대상금액 외부관리, 전자금융거래법 §25의4, 2026-12-17 시행), 파트너 KYC, 지급 실행 |
| PEAKET | 정산서 계산·통지·확정, 지급 묶음 승인과 지급 지시, 미수금 관리, 지급 상태 확인 |
| 파트너 | 정산 계좌 제출·변경, 정산서 확인과 이의, KYC 응답 |

- PEAKET 몫은 중개수수료와, 상계(줄 돈에서 받을 돈을 빼고 남는 만큼만 주고받는 것)로 남긴 금액이다. 이 몫을 결제사에서 받는 방식은 공개 문서에 없어서 지급대행 계약 때 정한다(§14).
- 팬에게 보내는 배상금은 PEAKET이 자기 돈으로 보내는 계좌 이체라서 이 흐름과 따로 간다(transfer-refund §6).

## 3. 결제사 지급대행 등록(판매 승인 때, FR-052)

```mermaid
sequenceDiagram
    autonumber
    participant PA as 파트너 콘솔(SCR-021 5단계)
    participant CORE as core-svc
    participant PAY as payment-svc 지급 어댑터
    participant PO as 포트원 플랫폼 API
    participant TS as 토스페이먼츠 지급대행 API
    participant OC as 관제 콘솔(SCR-048)
    PA->>CORE: 판매 승인 요청(판매자 정보 + 정산 계좌)
    CORE->>PAY: 등록 요청(계좌는 메모리로만 전달)
    PAY->>PO: 예금주 조회(은행, 계좌번호)
    alt 예금주가 상호·대표자와 다름
        PAY-->>CORE: 거부(계좌 폐기)
        CORE-->>PA: "예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다"
    else 일치
        PAY->>PO: 파트너 등록(계좌, 예금주, 기본 계약)
        PAY->>TS: 셀러 등록(JWE 암호화 본문)
        TS-->>PAY: 셀러(개인사업자는 APPROVAL_REQUIRED, 법인은 PARTIALLY_APPROVED)
        PAY-->>CORE: 등록 결과(은행·끝 4자리, 결제사 ID, 셀러 상태)
    end
    Note over TS: 개인사업자는 문자 본인인증 뒤 PARTIALLY_APPROVED(seller.changed 웹훅)
    OC->>CORE: 판매 승인 확인 항목 5: 지급대행 등록과 예금주 일치
```

- 파트너는 사업자만 받는다(판매자 신원정보에 사업자등록번호가 있다). 토스페이먼츠(포트원과 함께 연동하는 결제사) 셀러 유형은 개인사업자나 법인으로만 등록한다.
- 계좌번호는 결제사 등록 요청에 바로 넘기고, PEAKET에는 은행과 끝 4자리만 남긴다(POL-014와 같은 방식, 웹 앱 보안 검증 항목 목록인 ASVS 14.2.6).
- **예금주 이름 비교 규칙(추천 적용 2026-10-28, 기술 검토 낮음-086)**: 예금주 조회가 돌려준 이름과 판매자 상호·대표자 이름을 같은 규칙으로 정규화(표기를 한 가지 모양으로 맞추는 것)한 뒤 같은지 본다. 이 규칙은 정산 계좌 변경(§6)과 포트원 출금 대사·계좌 대조(§5.3)에도 똑같이 쓴다.
  1. 유니코드 NFKC로 맞춘다(전각·반각 글자를 맞추고 '㈜' 같은 묶음 글자를 '(주)'로 푼다).
  2. 법인 표기를 지운다: '주식회사'·'(주)'·'유한회사'·'(유)'·'합자회사'·'사단법인'·'재단법인'과 영문 'Co.'·'Ltd.'·'Inc.'·'Corp.'·'LLC' 같은 것. 목록은 설정 파일 하나에 둔다.
  3. 공백과 문장부호(괄호·점·쉼표·하이픈·가운뎃점)를 지운다.
  4. 영문은 대소문자를 무시한다. 영문 이름과 한글 이름을 소리로 맞추는 일(음역)은 하지 않는다.
  - 정규화 뒤에도 다르면 거부하고 계좌를 남기지 않는다. 화면은 "예금주 이름이 판매자 상호·대표자와 다릅니다. 표기만 다르면 판매자 정보 확인을 요청하세요"와 요청 경로(SCR-020 판매자 정보 변경 요청)를 안내한다. 운영자 확인은 계좌를 손으로 통과시키는 일이 아니다. 운영자가 사업자등록증으로 판매자 정보의 표기를 바로잡으면, 파트너가 계좌를 다시 내고 같은 규칙으로 다시 비교한다. 바로잡은 사람·근거·전후 표기는 감사 로그에 남긴다.
- 판매 승인(SCR-048)은 다음이 모두 참일 때만 끝난다: 예금주 일치, 포트원 파트너 등록, 토스페이먼츠 셀러 상태가 PARTIALLY_APPROVED 이상.
- **예외: 지급대행 등록 없이 판매 승인을 끝낸다(2026-11-20, BAT-616, ADR-0327 결정 6·9)**: 이 묶음에는 지급대행 어댑터가 없으므로 위 세 조건을 판매 승인의 조건으로 보지 않는다. 파트너 요청은 정산 계좌 모양만 검사하고 저장하지 않으며, 관제 확인 패널과 파트너 화면은 "지급대행 연동 전"이라고 적는다. 가짜 셀러·계좌 상태를 만들지 않는다. 실제 등록·예금주·KYC는 LCH-110이 닫고, 그때 위 조건을 승인 조건으로 다시 켠다.
- 토스페이먼츠 셀러는 일반 상점(`STANDARD`)과 에스크로 상점(`ESCROW`, 굿즈 택배, POL-014)에 함께 등록한다. 계좌번호는 저장하지 않으므로, 정산 계좌를 받는 모든 경우(판매 승인 요청, 상품을 처음 공개할 때 정산 계좌가 없으면 그때, 정산 계좌 변경)에 세 곳(토스페이먼츠 두 상점, 포트원)에 함께 넘긴다. 택배 상품은 `ESCROW` 셀러가 PARTIALLY_APPROVED 이상일 때만 공개된다. 셀러·잔액·KYC가 상점마다 따로인 것은 추정이다(§14, 추천 적용 2026-10-14, ADR-0062).
- 판매 승인 화면과 파트너 안내에 "주 1천만 원 이상 첫 지급에서 결제사 KYC 때문에 지급이 늦어질 수 있다"라는 문구를 보여 준다. KYC는 미리 요청할 수 없다(§6).
- **첫 구현(2026-11-13, LCH-080 부분 적용)**: 회차 판매 설정 사본(`EventSaleConfig` — `salePolicy`·`eligGates`·`eligLists`·회차 시각)을 core DB `event_sale_config`과 대기열 Redis `q:{event:E}:cfg`에 쓰는 빌더·정비 일 `sale-config-publish`를 넣었다. 이 절의 결제사 지급대행 등록(예금주 조회·토스 셀러·포트원 파트너)은 LCH-070·LCH-050·LCH-060 뒤에 한다.
- **지급대행 등록은 아직 연동 전(2026-11-20, BAT-615, ADR-0320 결정 7)**: SCR-065 결제사 등록 탭은 자리만 두고 "지급대행 연동 전"이라고 적는다. `OpsPromoterDetail.payoutAccount`는 null, `pgRegistration`은 빈 목록·`portonePartnerRegistered: false`다. 가짜 셀러·계좌 상태를 만들지 않는다. 실제 등록·상태 동기화는 LCH-110·LCH-120(payment-svc 지급대행 어댑터) 몫이다.
- **토스 셀러 등록과 상점별 셀러(2026-11-23, F-07-6 계획, ADR-0369 결정 3)**: payment-svc 내부 `POST /internal/v1/settlements/toss-sellers`가 일반·에스크로 두 상점에 셀러를 JWE로 등록하고, 파트너·상점마다 `toss_seller` 한 행(토스 셀러 ID·상태)을 남긴다. 계좌번호는 요청에 바로 넘기고 남기지 않는다. 셀러 상태는 셀러 단건 조회 결과로만 바꾼다. 판매 승인 요청에서 이 경로를 부르는 일과 위 세 조건을 판매 승인 조건으로 다시 켜는 일은 예금주 조회·포트원 파트너 등록과 함께 LCH-120이 한다. 그림의 순서가 예금주 조회(포트원)를 먼저 요구하기 때문이다.
- **지급대행 등록과 판매 승인 조건(2026-11-23, F-07-7 계획, ADR-0370 결정 1~4)**: 위 그림의 PAY 쪽은 payment-svc의 한 길(`PayoutAgencies.sync`)이다. 예금주 조회 → 이름 비교 → 포트원 파트너 등록(있으면 수정) → 토스 두 상점 셀러 등록(있으면 수정) 차례이고, 판매 승인 요청(core-svc가 내부 `POST /internal/v1/settlements/payout-registrations`로 부른다)과 정산 계좌 변경(§6)이 같은 길을 쓴다. 예금주가 다르면 결제사를 부르지 않고 422 `payout-account-holder-mismatch`이며 요청은 `SUBMITTED`가 되지 않는다. 결제사 하나가 실패하면 성공한 곳은 남기고 502 `payout-agency-update-failed`이고, 다시 요청하면 실패한 곳만 나간다. 지급대행 계약·키가 없어 꺼진 결제사는 건너뛰고 '연동 전'으로 남긴다. 그래서 위 세 조건은 켜진 결제사에만 다시 건다: 포트원 플랫폼이 켜져 있으면 예금주 일치·포트원 파트너 등록, 토스 지급대행이 켜져 있으면 일반 상점 셀러 PARTIALLY_APPROVED 이상이다. 모자라면 승인은 409 `sale-review-payout-registration-incomplete`이다. 포트원 플랫폼이 꺼져 있으면 예금주를 조회할 수 없으므로 판매 승인 요청은 위 '예외'처럼 계좌 모양만 본다. 승인이 성공하면 core-svc가 payment-svc에 PEAKET 판매자 확인(상호·대표자, `seller_kyc` `VERIFIED`)을 적는다. payment-svc가 답하지 않으면 승인은 503이고 바뀌지 않는다. 에스크로 셀러를 택배 상품 공개 조건으로 보는 일은 아직 하지 않는다(F-07-7 계획 정리 목록). 판매 승인 요청의 계좌번호는 숫자와 하이픈을 받고(하이픈을 뺀 숫자 6~20자, 계약 `SaleReviewPayoutAccount`) core가 하이픈을 지운 숫자만 payment에 넘긴다. 정산 계좌 변경은 숫자만 받는다(`PayoutAccountChange`, F-07-7 계획 §5.1 (하) 2).

## 4. 정산서(FR-062, POL-039)

### 4.1 계산

회차가 끝난 다음 영업일 06시에 결제사별로 계산한다. 원장은 일일 대사가 끝난 것만 쓴다(payment §8).

| 항목 | 정의 |
| --- | --- |
| 판매 대금 | 그 회차·결제사로 승인된 결제 금액의 합이다. 가상계좌 입금 되돌림(입금 오류)은 승인 취소이므로 그 승인을 뺀다(추천 적용 2026-10-20, ADR-0073). 취소·환불은 여기서 빼지 않고 '환급'으로 따로 센다 |
| 환급 | 그 회차·결제사로 결제한 건의 취소·환불 금액의 합이다(공제한 금액은 판매 대금에 남는다. 재량 면제로 더 돌려준 면제분은 PEAKET이 부담하므로 넣지 않는다, POL-038 ②. 시스템 잘못이 기록으로 확인된 환불(중복 결제, PEAKET 장애로 미발급·입장 실패, POL-038 ①)도 PEAKET이 부담하므로 넣지 않는다, 추천 적용 2026-10-28, 기술 검토 중간-043). 부정 예매 운영자 취소(사유 `FRAUD`)의 공제 없는 환급은 일반 환급처럼 모두 넣는다. 취소 마감 전에만 하고 좌석이 정가 재판매로 돌아가 파트너의 판매 기회가 남으므로, 공제하지 않은 몫을 PEAKET이 메우지 않는다. 결제사 취소가 늦어 그 판의 계산 뒤에 끝난 부정 예매 환급은 다른 환급처럼 §7의 미수금으로 잡는다(추천 적용 2026-11-05, ADR-0197 결정 2) |
| 중개수수료 | (판매 대금 − 환급) × 계약 수수료율(판매 승인 때 공연에 고정한 값, ADR-0060), 원 미만 버림 |
| 수수료 부가세 | 중개수수료 × 10%, 원 미만 버림 |
| 상계 | 그 파트너에게 남아 있는 미수금 중 이 정산서에서 돌려받는 금액(§7) |
| 지급액 | 판매 대금 − 환급 − 중개수수료 − 수수료 부가세 − 상계 |

- 예: 판매 대금 3,000만 원, 환급 200만 원, 수수료율 10%이면 중개수수료 280만 원, 부가세 28만 원, 지급액 2,492만 원이다(J-T1).
- **전액 취소된 결제(추천 적용 2026-11-23, F-07-5 리뷰 RV-01)**: 승인된 뒤 전액 취소된 결제(`CANCELED`, 승인 시각 있음)도 판매 대금에 원금을, 환급에 원금을 넣는다. 판매 대금에서 빼고 환급에도 넣으면 같은 돈을 두 번 빼 파트너가 덜 받는다. 승인된 적 없이 대사가 취소로 닫은 결제(승인 시각 없음, A1-H3)는 승인된 결제가 아니므로 판매 대금·환급 어디에도 넣지 않는다. 한 결제의 환급은 그 결제의 원금을 넘지 않는다. 지급액은 계산·조정 적용·확정이 모두 같은 식 하나로 센다(§4.3 '적용'의 식, 리뷰 RV-02).
- 상계는 지급액이 0이 될 때까지만 한다. 남은 미수금은 다음 정산서로 넘긴다. 상계할 수 있는 미수금의 범위는 §7을 따른다(결제사에서 빠진 돈의 미수금은 같은 결제사 정산서에서만).
- 지급액이 0 이하이면 정산서는 지급 없이 끝난다(CARRIED_OVER). 모자라는 금액은 미수금이 된다. 판매 대금 − 환급은 0보다 작아지지 않고 상계도 0에서 멈추므로, 0 아래로 내려가는 것은 감액 수기 조정(§4.3)이 그 판의 지급액보다 클 때뿐이다. 회차 취소의 배상금은 정산서 줄이 아니다. PEAKET이 먼저 보내고 배상 미수금(`COMPENSATION_ADVANCE`)으로 잡아 상계한다(§7, 추천 적용 2026-10-28, 기술 검토 중간-043).
- **회차 취소 배상 지급의 막힘(2026-11-15, R-583)**: purchase-svc는 회차 취소 미리보기·요청에 배상 대상·총액(`compensationTargets`·`compensationTotal`)을 남기고, 환급 실패는 CS `REFUND_FAILED`로 보낸다. 그러나 실제 배상 송금(`CompensationTransferPort`)과 정산 지급 연결은 payment-svc 송금 계약·지급대행·정산 계좌·KYC가 없어 아직 막혀 있다. 배상금을 보낸 뒤의 `COMPENSATION_ADVANCE` 미수금·상계도 지급이 없으므로 만들지 않는다. 막힌 몫은 `docs/review/measurements/BAT-425-wave3.md`에 적었다.
- **대사가 끝나지 않은 결제(추천 적용 2026-10-28, 기술 검토 중간-043)**: 06시 계산은 일일 대사가 끝난 원장만 쓴다. 대사 불일치가 남은 결제는 그 결제만 빼고 회차를 계산하고, 뺀 결제를 정산서에 적는다. 불일치가 풀리면 그 판을 지급하기 전이면 조정 행(§4.3)으로, 지급한 뒤면 다음 정산서의 조정이나 미수금(§7)으로 넣는다.
- **계산 원본 목록(추천 적용 2026-11-02, wbs 1.2.3)**: 계산 트랜잭션은 그 판이 판매 대금에 넣은 승인과 환급에 넣은 취소·환불을 한 줄씩 `statement_source`(정산서 판, 결제 ID 또는 취소 ID, 종류 GROSS·REFUND, 센 금액)에 정산서 행과 함께 넣고 고치지 않는다. 판매 대금은 GROSS 줄의 합, 환급은 REFUND 줄의 합이다. 다시 계산한 새 판은 자기 목록을 새로 갖고, 옛 판(SUPERSEDED)의 목록은 그대로 남는다. 정산 돈 불변식의 '한 결제의 환급이 두 정산서에 없음'과 '판매 대금 = 그 판이 쓴 대사 완료 승인 합'은 이 목록으로 센다(§13 J-T25, docs/verification.md §2.5). 판이 무엇을 썼는지 남기지 않으면 계산 시각이 없어 늦게 온 승인과 대사로 뺀 결제를 가릴 수 없다.
- **다시 계산(추천 적용 2026-10-28, 기술 검토 중간-043)**: 계산한 뒤의 환불은 보통 미수금으로 잡고 정산서를 다시 계산하지 않는다(§7). 다시 계산하는 '큰 변화'는 회차 취소·연기의 환급과, commander가 승인 업무로 정한 수기 판단 둘뿐이다. 다시 계산하면 같은 정산서의 판본을 1 올린 새 판을 만들고, 옛 판은 고치지 않고 `SUPERSEDED`로 남긴다(파트너에게 알린 금액을 덮어쓰지 않는다). 새 판은 처음 계산처럼 알리고 2영업일 이의 기간을 준다. 지급을 요청한 뒤라면 먼저 예약을 거둔다(§12). 상태 전이는 §4.4와 docs/planning/03 §2.12에 있다.
- **다시 계산의 시점과 부르는 길(2026-11-23, ADR-0380)**: 회차 취소·연기 확정이 일괄 환불 요청을 만든 직후 purchase-svc가 payment-svc 내부 `PUT /internal/v1/settlements/event-recalculations/{requestId}`로 그 회차의 지급을 막고, 일괄 환불이 끝나면(`COMPLETED`, 확정 + 3영업일 [가정]이 지나도 안 끝나면 그때까지의 환급으로) `POST …/{requestId}/completion`으로 정산서마다 한 번 다시 계산한다. 막는 동안 `CONFIRMED`는 `HELD`(보류 사유 `RECALCULATION`), 묶음에 묶인 접수 전 정산서는 묶음에서 빼고 상계를 되돌리며(§7 '미수금 이동 기록'의 되돌림), 토스페이먼츠 `REQUESTED` 예약지급은 취소하고 포트원은 수기 정산건을 취소한다(T10). `NOTIFIED`·`DISPUTED`는 그대로 두고 지급 묶음 판정이 보류한다. 지급 건이 진행 중이거나 끝난 정산서는 다시 계산하지 않는다. 새 판은 옛 판의 고정 수수료율과 적용된 수기 조정 합을 이어받고 바로 `NOTIFIED`(2영업일)이며, 옛 판의 적용 전 조정은 무효, 열린 이의는 결과 `SUPERSEDED`로 닫힌다. 정산서가 아직 없으면 다시 계산할 것이 없고 06시 계산이 환급을 넣는다. 부르기 실패는 환급을 막지 않고 purchase-svc가 다시 부른다(ADR-0380 결정 1~6). 토스페이먼츠 `SCHEDULED`의 지급 건은 `FAILED`·`CANCELED`를 셈에서 뺀다(돈이 나가지 않음). 남은 건이 모두 `REQUESTED`면 그 건만 예약을 취소하고(T10), 남은 건이 없으면 결제사 호출 없이 T10만 한다. 완료 때 예약 취소가 아직 실패 중인(`retrying`) `SCHEDULED` 정산서가 남아 있으면 그 정산서만 다시 계산을 미루고 30분 tick이 예약 취소를 다시 한다. 취소가 되어 `HELD`가 되면 그때 다시 계산하고, 끝내 안 되면(지급 건이 `IN_PROGRESS`·`COMPLETED`로 바뀜) `skipped`로 옮겨 대기 동안의 그 정산서 몫 환급을 계산 뒤 환급의 미수금으로 잡는다. 그래서 계산 뒤 환급 훑기가 '대기 중이라 건너뜀'으로 지나간 환급도 새 판이나 미수금 가운데 하나에 반드시 든다(감독 결정 2026-11-23, ADR-0380 결정 4).
- 결제사 수수료는 PEAKET이 부담한다. 중개수수료 안에 들어 있다고 보고 파트너에게 따로 떼지 않는다.

**계약 수수료율의 원천과 판매 승인 때 고정(2026-11-20, BAT-615, ADR-0320)**: 파트너의 계약 조건은 `promoter_contract`에 기간(`valid_during`, 시작 포함·끝 미포함)으로 남긴다. 지금 계약은 상한이 없는 기간 하나이고, 변경 승인은 옛 기간의 끝과 새 기간의 시작을 같은 시각으로 맞춘다. 기간은 겹치지 않는다(`UNIQUE (promoter_id, valid_during WITHOUT OVERLAPS)`).

- 첫 계약은 파트너사 등록(`POST /v1/ops/promoters`)이 승인 업무 없이 만들고, 이후 수수료율·보증 변경만 `CONTRACT_TERMS_CHANGE` 2인 승인이다(§4.3, control-tower §4).
- 판매 승인 트랜잭션 안에서 그 파트너의 지금 계약 수수료율을 읽어 `event.commission_rate_bp`에 고정한다. 첫 승인이면 그 공연의 모든 회차, 재승인이면 이미 승인된 회차는 그대로 두고 새로 더한 회차만 그때의 계약 수수료율을 쓴다(ADR-0060 결정 9, ADR-0093).
- 고정한 값은 `EventSaleConfig.commissionRateBp`, `event_sale_config.payload`, 대기열 Redis `q:{event:E}:cfg`의 `config` JSON에 함께 실린다. payment-svc는 core-svc `GET /internal/v1/events/{eventId}/commission-rate`로 이 값을 읽는다(A1-H10).
- 계약이 없는 파트너의 회차는 수수료율을 비워 두고 payment-svc 회차 정산이 503 `event-commission-rate-unavailable`로 닫는 쪽을 유지한다. 임의 10%(1000bp)를 만들지 않는다. 1000bp는 기존 파트너 행 백필에만 쓴다.

### 4.2 통지·이의·확정

- 계산이 끝나면 파트너에게 알린다(NOTIFIED). 파트너는 2영업일 안에 이의를 낼 수 있다(SCR-027, 사유 코드와 설명). 사유 코드는 정산서 항목에 맞춘 다섯 가지다: `GROSS_AMOUNT`(판매 대금), `REFUND_AMOUNT`(환급), `COMMISSION`(중개수수료·부가세), `OFFSET`(미수금 상계), `OTHER`(그 밖, 설명 필수). 설명은 2,000자까지이고, 팬 개인정보를 적지 않도록 안내한다(추천 적용 2026-10-14, ADR-0062).
- 이의가 오면 그 정산서만 멈추고(DISPUTED), CS 처리함에 '정산 이의' 건이 생긴다. 처리 기한은 CS 처리함의 분쟁 건과 같게, 진행 상황은 3영업일 안, 결과는 10영업일 안으로 둔다. 파트너와의 정산 이의는 소비자 분쟁이 아니므로, 이 기한은 법정 기한이 아니라 내부 기준이다.
  - 이의가 맞으면 수기 조정(§4.3)을 거쳐 다시 알린다. 맞지 않으면 사유를 적어 기각하고 다시 알린다. 다시 알릴 때는 이의 기간을 새로 시작하지 않고 1영업일만 준다.
- 이의 없이 기간이 끝나면 자동으로 확정한다(CONFIRMED). 정책대로 계산한 그대로이기 때문이다.
- **통지·이의·확정의 구현 규칙(추천 적용 2026-11-23, F-07-5, ADR-0368)**: 2026-11-15 첫 구현(R-588)은 정산서를 처음부터 `NOTIFIED`로 넣고 알림 사건을 내지 않았으며, KYC 전이면 계산 때 바로 `HELD`, 지급액 0이면 바로 `CARRIED_OVER`로 넣어 통지·이의 기간을 건너뛰었다. 상태는 덮어쓰기라 이의와 자동 확정이 겹치면 이의가 걸린 정산서가 확정될 수 있었다. 그래서 다음처럼 정한다.
  - **계산과 통지는 한 트랜잭션이다.** 정산서 행을 `CALCULATED`로 넣고 같은 트랜잭션에서 `NOTIFIED`로 바꾸며, 전이 감사 한 줄과 `trade.settlements` `STATEMENT_NOTIFIED`(키 = 파트너 ID, 판매 대금·환급·중개수수료·판본·옛 판 ID, docs/api/asyncapi.yaml `SettlementEvent`)를 트랜잭션의 마지막 문장으로 Outbox에 쓴다. 계산 때는 KYC·계좌로 보류하지 않고 지급액이 0 이하여도 통지한다. 보류는 지급 묶음 때(§5.1·§6), 0 이하의 `CARRIED_OVER`는 확정 때 한다(docs/planning/03 §2.12 T6).
  - **상태 전이는 '지금 상태가 이것일 때만' 바꾼다.** 이의·기각·조정 적용·자동 확정·재확정·보류는 저장할 때 출발 상태를 조건으로 걸고(조건부 갱신), 상태·감사·Outbox 사건을 한 트랜잭션에 쓴다. 조건이 맞지 않으면 아무것도 쓰지 않고 409 `settlement-state-conflict`다. 그래서 이의와 자동 확정이 겹치면 먼저 쓴 쪽만 남는다. 사건 종류는 `STATEMENT_NOTIFIED`(통지·다시 알림)·`STATEMENT_DISPUTED`·`STATEMENT_CONFIRMED`·`STATEMENT_CARRIED_OVER`이고, 지급액이 0 아래라 미수금을 만들면 `RECEIVABLE_OPENED`를 함께 쓴다. 지급(`PAYOUT_*`) 사건은 지급 실행 단계(LCH-110)가 쓴다.
  - **이의 기한**: 사람이 일하는 기한이라 공휴일 달력으로 센다(§5.1 '지급용 영업일'과 다르다). 한국 시각(KST) 날짜로 주말과 공휴일을 빼고, 통지 시각에서 2영업일 뒤 같은 시각이 기한이다. 기한 시각부터 닫힌다(기한 1밀리초 전 이의는 받고, 기한 시각의 이의는 409 `settlement-dispute-window-closed`). 다시 알릴 때의 1영업일도 같은 달력이다. 달력은 purchase-svc와 같은 공휴일 파일(`PEAKET_HOLIDAY_CALENDAR_FILE`, `["2026-01-01", …]`)을 읽고, 없으면 주말만 뺀다 [가정].
  - **이의 받기**: `NOTIFIED`이고 기한 전인 정산서만 받는다(`HELD`·`CONFIRMED`·`DISPUTED` 등은 409 `settlement-not-disputable`). 이의 행·`DISPUTED`·감사·`STATEMENT_DISPUTED`를 한 트랜잭션에 쓴 뒤, ops-svc 내부 HTTP `POST /internal/v1/cs-cases`로 CS 처리함 '정산 이의' 건(`STATEMENT_DISPUTE`, `sourceId` = 정산서 ID, `eventKey` = 이의 ID)을 연다. ops가 답하지 않아도 이의는 그대로 받고(202, 계약 `createPartnerSettlementDispute`), 건을 열지 못한 이의(`statement_dispute.case_requested_at`이 빔)는 정산 일꾼이 30분 [가정]마다 다시 보낸다. ops는 같은 종류·같은 정산서의 열린 건을 하나로 모은다. 건을 연 뒤 `case_requested_at`을 쓰지 못해도 이의 응답은 202이고, 다음 점검이 다시 보낸다(리뷰 RV-05).
  - **기각**: `cs_lead`가 CS 처리함 건에서 사유(1~2,000자)를 적어 `POST /v1/ops/settlements/{statementId}/dispute-dismissal`을 부른다. 열린 이의를 `DISMISSED`·사유·처리자·시각으로 닫고, 정산서를 `NOTIFIED`(기한 = 처리 시각 + 1영업일)로 돌린 뒤 `STATEMENT_NOTIFIED`를 다시 쓴다(판본은 그대로). `DISPUTED`가 아니면 409다. 기각 응답은 CS 처리함 건 상세(openapi `CsCaseDetail.statementDispute`)와 같은 칸(정산서 ID·종류·회차·기간·금액 항목·상태·이의 기한)만 싣고, 결제사·결제 상점·정산 계좌·묶음 ID·대사로 뺀 결제 ID는 싣지 않는다(리뷰 RV-03). 이의 인정(`ADJUSTED`)은 그 이의에 붙은 수기 조정을 적용할 때만 된다(§4.3). 이의 결과를 바로 `ADJUSTED`로 적는 길은 두지 않는다.
  - **자동 확정**: 정산 일꾼이 30분 [가정]마다 기한이 지난 `NOTIFIED`를 `CONFIRMED`로 바꾸고 `STATEMENT_CONFIRMED`를 쓴다(회차 계산은 06시 그대로다). `DISPUTED`·`HELD`는 건드리지 않는다. 확정하는 정산서의 지급액이 0 이하면 같은 트랜잭션에서 `CARRIED_OVER`로 끝내고 `STATEMENT_CARRIED_OVER`를 쓰며, 0 아래면 그 결제사의 미수금 `NEGATIVE_STATEMENT`(금액 = 지급액의 절댓값, 근거 `negative-statement:{정산서 ID}`)를 함께 만든다. 보류를 푼 재확정(`HELD` → `CONFIRMED`)도 같다.
  - **받는 쪽**: core-svc notify가 `trade.settlements`를 받아 파트너 웹훅 `statement.notified`로 보내는 소비자는 GAT-270의 운영 전 몫(Kafka Outbox 소비자)이다. 그 전에는 파트너가 SCR-027 목록의 상태·이의 기한으로 통지를 본다.

### 4.3 수기 조정

- 계산 규칙 밖의 보정(잘못 잡힌 원장, 계약 수수료율 정정, 합의한 차감)은 승인 업무로 처리한다. `cs_lead`가 근거를 붙여 요청하고 commander가 승인한다(2인, POL-038). 사유 코드는 여덟 가지다. 이의를 받아들인 조정에는 그 이의와 같은 코드(`GROSS_AMOUNT`·`REFUND_AMOUNT`·`COMMISSION`·`OFFSET`·`OTHER`)와 이의 ID를 붙인다. 이의 없는 조정에는 `LEDGER_ERROR`(원장 오류 정정)·`CONTRACT_CORRECTION`(계약 수수료율 정정)·`AGREED_DEDUCTION`(합의한 차감)과 근거 메모를 붙인다. 지급을 요청한 뒤의 정산서는 조정하지 않는다. 차이는 미수금이나 다음 정산서의 조정으로 잡는다(추천 적용 2026-10-14, ADR-0062). 앞으로 적용할 계약 수수료율·보증의 변경은 operator가 요청하고 commander가 승인한다(2인, SCR-065·SCR-046). 바뀐 수수료율은 승인 뒤 판매 승인을 받는 공연부터 쓴다(ADR-0060).
- 조정은 정산서에 조정 행으로 더한다. 원래 계산 행은 고치지 않는다.
- **수기 조정의 구현 규칙(추천 적용 2026-11-23, F-07-5, ADR-0368)**:
  - **요청**: `cs_lead`가 `POST /v1/ops/settlements/{statementId}/adjustments`(`Idempotency-Key`, 금액은 0이 아닌 정수 원, +는 지급 늘림·−는 줄임)를 부른다. ops-svc는 승인 업무 ID를 먼저 정해 payment-svc 내부 `POST /internal/v1/settlements/statements/{statementId}/adjustments`로 조정 행을 `PENDING`으로 등록한 뒤, 승인 업무(`approval_request`, 종류 `SETTLEMENT_ADJUSTMENT`, 대상 = 정산서 ID, 금액, 사유 코드, 근거 메모)를 만들고 202를 돌려준다. 같은 멱등 키 재요청은 같은 승인 업무다. payment가 거절하면(아래 4xx) 승인 업무를 만들지 않는다. 승인 업무를 만들지 못해 남은 `PENDING` 행은 적용될 수 없고 7일 [가정] 뒤 `VOID`로 닫는다.
  - **검사(payment-svc가 한다)**: 사유 코드 8종 밖은 400이다. 이의 코드 다섯은 그 정산서의 열린 이의 ID와 그 이의의 사유 코드가 같을 때만 받고, 정산서가 `DISPUTED`여야 한다(아니면 422). `OTHER`와 이의 없는 세 코드는 근거 메모(1~2,000자)가 필요하고, 이의 없는 코드에 이의 ID를 붙이면 422다. 이의 없는 세 코드는 `DISPUTED` 정산서에 쓰지 않는다. 이의 중인 정산서는 그 이의를 인정한 조정(같은 코드)이나 기각으로만 처리하고, 요청은 422 `settlement-adjustment-dispute-mismatch`, 요청 뒤 적용 전에 이의가 들어와 `DISPUTED`가 됐으면 적용은 409 `settlement-adjustment-not-allowed`이고 조정 행은 `PENDING` 그대로다(받으면 적용 뒤 `NOTIFIED`인데 이의가 열린 채 남아 기각도 인정도 할 수 없게 된다, 추천 적용 2026-11-23, F-07-5 리뷰 RV-07). 조정할 수 있는 상태는 `NOTIFIED`·`DISPUTED`·`CONFIRMED`뿐이다. 지급을 요청했거나(`SCHEDULED`·`PAID`·`FAILED`) 끝났거나(`CARRIED_OVER`·`SUPERSEDED`) 보류 중(`HELD`, 보류가 풀린 뒤 조정한다 [가정])이면 409 `settlement-adjustment-not-allowed`다. 한 정산서에 적용 전 조정은 하나뿐이다(409 `settlement-adjustment-pending`).
  - **승인**: 요청자가 아닌 commander가 `act=APPROVAL` 재인증 뒤 승인 업무 화면에서 승인한다(2인, POL-038 ⑦). 승인되면 ops-svc가 payment-svc 내부 `POST /internal/v1/settlements/adjustments/{approvalId}/application`을 부른다. payment-svc는 승인 ID를 믿지 않고 ops-svc 내부 `GET /internal/v1/approval-requests/{approvalId}`로 승인 기록을 읽어 종류·대상 정산서·금액·사유 코드·상태(`APPROVED`·`EXECUTING`)·2인(요청자≠승인자, 정족수 2)·승인 시각을 조정 행과 대조한다(ADR-0345와 같은 방식). 어긋나면 409이고 아무것도 바꾸지 않는다. ops가 답하지 않으면 503이고, 승인 업무는 `FAILED`로 남아 같은 승인을 다시 부르면 다시 적용한다. 반려되면 조정 행은 `VOID`이고 이의는 열린 채 남는다. `FAILED`(적용 응답을 받지 못함)인 승인 업무를 반려할 때는 payment의 `VOID`를 먼저 부른다. payment가 이미 적용했다고 답하면(409 `settlement-adjustment-applied`) 반려하지 않고 승인 업무를 `DONE`으로 맞춘 뒤 409를 돌려주고, payment가 답하지 않으면 반려하지 않고 503이다. `FAILED`·`EXECUTING`인 승인을 요청자가 아닌 commander가 다시 승인하면 새 투표 없이 적용만 다시 부르고 payment는 처음 결과를 준다(리뷰 RV-04).
  - **적용**: 한 트랜잭션에서 정산서 행을 잠그고 상태를 다시 확인한 뒤, 조정 행을 `APPLIED`(적용 시각)로 바꾸고, 정산서의 조정 합계(`adjustment_amount`)에 금액을 더해 지급액을 '판매 대금 − 환급 − 중개수수료 − 수수료 부가세 − 상계 + 조정 합계'로 다시 쓴다. 계산 칸(판매 대금·환급·수수료·부가세)은 그대로다. 이의 인정이면 그 이의를 `ADJUSTED`로 닫는다. 정산서는 `NOTIFIED`(기한 = 적용 시각 + 1영업일)가 되고 `STATEMENT_NOTIFIED`를 다시 쓴다. 이의 없는 조정으로 `CONFIRMED`가 `NOTIFIED`로 돌아가는 것은 파트너가 바뀐 금액을 보고 이의를 낼 수 있게 하려는 것이다(docs/planning/03 §2.12 T18). 지급액이 0 아래가 되면 1영업일 뒤 자동 확정 때 `CARRIED_OVER`와 미수금 `NEGATIVE_STATEMENT`가 생긴다(§4.2 '자동 확정', J-T12). 같은 승인 ID를 다시 적용하면 처음 결과를 그대로 준다.

### 4.4 상태

상태도는 docs/planning/03 §2.12에 있다. 요약하면 다음과 같다.

| 상태 | 뜻 | 다음 |
| --- | --- | --- |
| CALCULATED | 계산 끝(같은 트랜잭션에서 바로 NOTIFIED가 된다, §4.2) | NOTIFIED |
| NOTIFIED | 파트너에게 알림, 이의 기간 | DISPUTED, CONFIRMED(지급액 0 이하면 CARRIED_OVER까지), CALCULATED(다시 계산) |
| DISPUTED | 이의 처리 중 | NOTIFIED(기각·조정 적용 뒤 1영업일), CALCULATED(다시 계산. 그 이의는 새 판에 다시 낼 수 있다) |
| CONFIRMED | 확정, 지급 묶음 대기 | SCHEDULED, CARRIED_OVER, HELD, NOTIFIED(이의 없는 수기 조정 적용 뒤 다시 알림), CALCULATED(다시 계산) |
| HELD | 보류(KYC, 계좌 변경, 잔액 부족, 포트원 계좌 불일치, 다시 계산 대기) | CONFIRMED(사유가 풀린 뒤 다음 지급 묶음으로), CALCULATED(다시 계산) |
| SCHEDULED | 결제사에 지급을 요청한 상태 | PAID, FAILED, HELD(지급 전 예약 취소. 다시 계산할 사유도 같다) |
| FAILED | 지급 건 실패 | SCHEDULED(새 지급 건) |
| PAID | 모든 지급 건 완료 | 끝 |
| CARRIED_OVER | 지급액 0 이하, 미수금으로 넘긴 상태 | 끝. 회차 취소·연기 환급의 다시 계산만 CALCULATED(T19, 옛 판의 음수 미수금은 되돌리고 새 판에서 다시 잡는다, ADR-0380 결정 8) |
| SUPERSEDED | 다시 계산해 새 판으로 바뀐 옛 판. 금액은 알린 그대로 남는다 | 끝(추천 적용 2026-10-28, 기술 검토 중간-043) |

'CALCULATED(다시 계산)'은 판본을 1 올린 새 판이 CALCULATED로 시작하고 옛 판이 SUPERSEDED가 된다는 뜻이다(§4.1).

### 4.5 상품 정산서(추천 적용 2026-10-14, ADR-0062)

굿즈와 티켓 연동 부가 상품의 판매 당사자는 파트너다(POL-037). 그 판매 대금은 회차 정산서와 따로 상품 정산서로 낸다(POL-039 ②).

- **상품 수수료율의 원천(2026-11-20, BAT-615, ADR-0320 결정 6)**: 상품을 처음 게시할 때 그 파트너의 지금 계약 수수료율(`promoter_contract`)을 `product.commission_rate_bp`에 복사한다. 이미 게시된 상품은 계약이 바뀌어도 값을 바꾸지 않고, 주문은 주문 때 값을 `merch_order_item.commission_rate_bp`에 복사한다(ADR-0060·0062·0101). core-svc shop의 `CommissionRateSource`는 `FixedCommissionRate(1000bp)`가 아니라 계약 표를 읽는 어댑터(`DrizzleCommissionRate`)다. 계약이 없으면 1000bp로 대신하지 않고 실패한다.

- **두 종류**
  - 회차 정산서(`kind=EVENT`): 지금처럼 티켓만 담고, 회차·결제사 단위로 만든다.
  - 상품 정산서(`kind=PRODUCT`): 굿즈와 티켓 연동 부가 상품을 담는다. 파트너·결제사·결제 상점(토스페이먼츠 `STANDARD`·`ESCROW`) 단위로 만든다. 한 주(월요일 00:00~일요일 24:00 KST) 안에 '정산 기준일'이 든 주문 항목을 모은다. 매주 첫 영업일 06시에 계산한다. 담을 항목이 없으면 만들지 않는다.
  - 부가 상품을 회차 정산서에 넣지 않는 이유: 회차 정산서는 공연 리포트 R3에서 '판매 금액이 정산서와 원 단위 일치'하는지 대조하는 대상이다. 또 부가 상품은 shop 주문(`merch_order`)이라, 굿즈와 같은 정산 기준일 규칙을 쓰면 계산 경로가 하나로 끝난다.
- **정산 기준일**: 주문 항목마다 정하고, 이날이 지나야 정산서에 들어간다.

| 경우 | 정산 기준일 |
| --- | --- |
| 굿즈 택배, 에스크로 주문 | 결제사 구매 확정일(구매자 확정 또는 3영업일 무선택 자동 확정, `merch_order.purchase_confirmed_at`). 구매 확정 전에는 넣지 않는다 |
| 굿즈 택배, 에스크로가 아닌 주문(신용카드 등) | 받은 날(`delivered_at`)부터 7일이 지난 다음 날(단순 변심 반품 기한이 끝난 다음 날). 배송 완료 기록이 없으면 송장 등록일부터 14일 [가정]이 지난 다음 날 |
| 굿즈 현장 수령 | 받은 날(`picked_up_at`)부터 7일이 지난 다음 날 |
| 티켓 연동 부가 상품 | 연결 회차가 끝난 다음 날 |

- 반품 요청 중(`RETURN_REQUESTED`·`RETURN_RECEIVED`·`DISPUTED`)인 항목은 결과가 날 때까지 넣지 않는다. 환급으로 끝나면 넣지 않고, 반품 거절이 확정되면 그 확정일을 정산 기준일로 본다.
- 정산 기준일 전에 취소·환급된 항목은 넣지 않는다(판매·환급 모두 빠진다).
- 그 뒤 생긴 환급(설명과 다른 상품의 3개월 반품, 미성년자 계약 취소, 예외 환불)은 그 주 정산서를 아직 계산하지 않았으면 '환급'으로 넣는다. 이미 계산했으면 미수금(`REFUND_AFTER_PAYOUT`)으로 잡는다. 미수금은 환불액에서 그 항목의 수수료 몫(주문 때 복사한 수수료율)과 그 부가세를 뺀 금액이다(§7과 같다, 기술 검토 중간-043).
- **금액과 수수료**: 식은 회차 정산서와 같다(판매 대금 − 환급 − 중개수수료 − 수수료 부가세 − 상계 = 지급액). 판매 대금은 항목의 결제 금액에 구매자가 낸 처음 배송비를 더한 값이다(배송은 판매자가 한다). 중개수수료율은 상품을 처음 공개할 때 그 파트너의 계약 수수료율로 상품에 고정한다(`product.commission_rate_bp`. 공연을 판매 승인 때 고정하는 방식과 같다, ADR-0060). 바뀐 계약 수수료율은 그 뒤 처음 공개하는 상품부터 쓴다. 상품 정의는 PostgreSQL core 논리 DB의 `product` 표에 있고, 주문 때 그 수수료율을 주문 항목에 복사한다(`merch_order_item.commission_rate_bp`, 추천 적용 2026-10-28, ADR-0101). 상품 정산서는 이 복사한 값으로 계산한다.
- **이의·확정·지급**: 회차 정산서와 같은 규칙이다. 통지 → 2영업일 이의(사유 코드 5종, §4.2) → 자동 확정 순서다. 지급일은 계산일로부터 4영업일 뒤다(회차 정산서의 '종료 다음 영업일 계산, 종료 5영업일 뒤 지급'과 같은 간격). 수기 조정은 §4.3과 같다(POL-038 ⑦).
- **에스크로 대금**: 에스크로 대금은 구매자가 구매를 확정해야 결제사가 상점에 지급한다(확인됨, 결제사 공개 문서). 그래서 에스크로 주문은 구매 확정 전에는 정산서에 넣지 않고, 잔액 확인(§5.1)도 상점별로 한다.
- **상계 순서**: 같은 파트너의 다음 정산서(회차·상품 구분 없이 지급일이 먼저 오는 것) → 보증 → 청구(ADR-0046의 재원 순서를 회수 순서로 읽는다, §7·§12, 기술 검토 낮음-088). 결제사에서 빠진 돈의 미수금(지급 뒤 환불·카드 이의제기·감액 조정)은 같은 결제사의 정산서에서만 상계한다(§7, 추천 적용 2026-10-28, 기술 검토 중간-043).
- 주 단위·정산 기준일·14일 [가정]·수수료율 고정은 자체 기준이다(대규모유통업법에 온라인 중개거래의 정산 기한 조항이 없다, 2026-10-14 확인).
- **shop에서 넘겨받는 값**: 상품 정산서는 payment-svc가 계산한다. 하지만 주문 항목·정산 기준일·반품 상태는 core-svc shop(`merch_order`·`merch_order_item`)에 있다. 넘기는 값은 항목마다의 결제 금액·수량·처음 배송비·수수료율(주문 때 복사한 값)·정산 기준일·반품 상태다. 그래서 payment-svc는 core의 상품 표를 읽지 않는다(ADR-0101). 넘기는 형식과 경로는 shop 상세 설계 때 정한다(docs/features/README.md '구현 직전 작성 대상').
- **구현 상태(2026-11-23, F-07-7, R-803)**: 지급대행 등록은 `PayoutAgencies.sync`(예금주 조회→포트원 파트너→토스 두 상점 셀러, `portone_partner`·`toss_seller`)이고 core 판매 승인이 payment 내부 HTTP로 부른다. 정산 계좌 변경은 재인증·예금주 일치·세 곳 수정·`payout_account_change`(감사·`reauth_factors`)·3영업일 보류, 실패한 예약지급 취소는 30분 다시 시도. 포트원은 `HttpPortonePlatformTransport`로 수기 정산건을 만들고 30분 동기화하며, 사후 대사는 `portone_transfer`·`portone_ledger_sync`·`pg_balance_reconciliation`(`PORTONE`)·`settlement_alert_request`(payment 0030·0032). ops 받기 거절은 3번째에 영구 실패로 남는다.
- **구현 상태(2026-11-23, F-07-6, R-796)**: 토스 지급대행은 `HttpTossPayoutTransport`(JWE A256GCM `dir`, 암호화 머리, 지급 취소는 본문 없음)와 `start()`의 `assembleTossPayout`으로 조립되고, 설정이 반쯤이면 듣기 전에 시작을 거부한다. 셀러는 파트너·상점(`STANDARD`·`ESCROW`)마다 `toss_seller`, 지급 전송은 `PayoutSubmitWorker`(1분, 리더), 결과는 단건 조회로 확정해 정산서 전이·`PAYOUT_*` 사건을 한 트랜잭션에 쓴다. 실패 세 갈래 재요청은 `payout_retry_audit`, 토스 잔액 대사는 `pg_balance_reconciliation`, CS 건 요청은 `settlement_case_request`(payment 0029). 미수금 이동은 옛 이름 뷰 compat 그대로.
- **구현 상태(2026-11-23, F-07-5, R-781)**: 정산서는 계산 트랜잭션에서 곧 `NOTIFIED`가 되고(`trade.settlements` `STATEMENT_NOTIFIED`), 상태는 조건부 전이 `transitionStatement`로만 바뀐다. 이의 기한은 `PEAKET_HOLIDAY_CALENDAR_FILE`의 KST 공휴일을 뺀 영업일로 세고, 이의는 커밋 뒤 ops CS 건(`STATEMENT_DISPUTE`)을 열며 실패하면 30분 일꾼이 다시 보낸다. 기각은 ops `POST /v1/ops/settlements/{id}/dispute-dismissal`(cs_lead), 수기 조정은 ops `POST /v1/ops/settlements/{id}/adjustments`(cs_lead 요청) → commander 재인증 승인 → payment가 ops `GET /internal/v1/approval-requests/{id}`로 대조 뒤 적용(`statement_adjustment`, payment 0027). 지급액 식은 `payoutAmountOf` 하나다.
- **구현 상태(2026-11-15, R-588)**: payment-svc에 settlement 모듈을 넣었다. `settlement_statement`·`statement_source`·`statement_dispute`·`payout_batch`·`payout`·`seller_kyc`·`payout_account` 표(0015)와 회차 정산서 계산(결제 원장의 승인·취소·환불, 기본 수수료율 1000bp), KYC 게이트, 지급 묶음·수기 포트원 실행 기록, 정산 계좌(은행·끝 4자리만)를 구현했다. 정산 계좌 재인증은 `PEAKET_IDENTITY_JWKS_URL`이 있을 때 identity 관리 키로 확인한다(act PAYOUT_ACCOUNT, passkey 필수). **상품 정산서 원천**: core-svc shop의 `merch_order`·`merch_order_item`(0016)과 `GET /internal/v1/shop/product-settlement-items`를 더했고, payment-svc가 주 단위(월~일)로 `POST /internal/v1/settlements/product-calculations`에서 상품 정산서를 계산한다(항목별 복사 수수료율, 지급일 계산일 +4영업일, J-T18). **미수금 상계**: `partner_receivable`·`receivable_move`(0016)를 더해 지급 묶음을 만들 때 같은 파트너·같은 결제사의 열린 미수금을 지급액에서 먼저 뺀다(§7). **ops 승인**: ops-svc에 `payout_approval`(0009)과 2인 승인 업무를 넣어 operator가 묶음을 요청하고 요청자가 아닌 commander가 act APPROVAL 재인증 뒤 승인·실행한다. 토스 지급대행 JWE·API 키·지급 웹훅 서명 검증과 포트원 출금 대사·잔액 원장은 순수 규칙과 포트까지 넣었고, 실제 계정·키가 없어 토스 실행은 503 `payout-gateway-unavailable`, 포트원 실행은 콘솔 기록 경로다. KYC 사업자·대표자 확인 원천은 수기·웹훅 수신 자리만 있고 토스 셀러 조회 어댑터는 계정 뒤다. 파트너 상품 정산 탭은 계약대로 목록·이의 제기를 부른다.

## 5. 지급 실행

### 5.1 지급일과 지급 묶음

- 기본 지급일은 회차 종료일로부터 5영업일 뒤다. 여기에는 계산(1영업일), 이의 기간(2영업일), 묶음 승인과 결제사 예약 요청(지급일 전 영업일)이 들어 있다.
- **지급용 영업일(추천 적용 2026-10-28, 기술 검토 낮음-085)**: 지급일·묶음 시각처럼 돈이 실제로 나가는 날은 공휴일 달력이 아니라 은행 영업일 달력으로 센다. 결제사는 예약지급 날짜를 다음 날 09시 이후 1년 안의 영업일로만 받고, 휴일·공휴일이나 지난 날짜를 넣으면 오류를 돌려준다(토스페이먼츠 지급대행 안내, 2026-10-28 확인). 그래서 결제사가 날짜 오류를 돌려주면 다음 은행 영업일로 지급일을 바꿔 한 번 다시 요청하고, 그래도 오류면 CS 처리함 '지급 요청 오류'로 보내며 달력을 고친다. 이의 기한처럼 사람이 일하는 날로 세는 기한은 지금처럼 공휴일 달력을 쓴다. 은행 영업일 달력의 출처(결제사·은행 공지, 공공 자료)와 공휴일 달력과 다른 날이 실제로 있는지는 확인 필요이고, 출처를 정할 때 원문으로 확인한다(wbs 5.3.1).
- 지급일 전 영업일 09시에 지급일·결제사·결제 상점별로 확정 정산서(회차·상품)를 모아 지급 묶음을 만든다. 토스페이먼츠 잔액은 상점마다 따로 본다(추천 적용 2026-10-14, ADR-0062).
  - **09시 자동 만들기의 계획(2026-11-23, F-07-6 계획, 감독 결정, ADR-0369 결정 13)**: 토스페이먼츠 결제분은 정산 일꾼이 09:00 KST에 결제 상점마다 `PREPARED` 묶음을 만든다. 보류는 그때 저장하지만 정산서를 묶거나 미수금을 상계하지는 않고, 합계·건수만 미리 셈해 operator가 본다. operator가 확인을 요청하면 같은 묶음 ID로 그때의 확정 정산서를 다시 판정해 묶고 승인 대기(`PENDING_APPROVAL`)로 바꾼다. 포트원 결제분은 operator가 지급대행 계좌 잔액을 적는 확인 요청 때 묶음을 만든다(아래 '포트원' 줄). 15시 미승인 만료는 F-06-3(GAT-290 승인 업무 만료 작업)이 하고, 그 만료가 `PREPARED` 묶음도 푼다.
- **승인 시점 고정(2026-11-15, R-599. 2026-11-23 고침: ADR-0369 결정과 맞춤, F-07-6 시험 리뷰 E-01)**: 묶음을 만들 때 정산서를 `settlement_statement.payout_batch_id`로 묶고 상태는 `CONFIRMED` 그대로 둔다. `SCHEDULED`는 결제사가 그 정산서의 지급 건을 모두 접수했을 때다(docs/planning/03 §2.12 T9, ADR-0369 결정 6). 그래서 묶였는지는 상태가 아니라 `payout_batch_id`로 가른다. 실행은 그 묶음에 붙은 정산서만 지급하며, 승인 뒤 새로 `CONFIRMED`된 정산서(`payout_batch_id` 없음)는 다음 묶음으로 간다. 묶인 정산서는 보류·수기 조정의 대상이 아니다(조건부 전이의 '묶음에 붙지 않음' 조건). 지급일을 미룰 때 정산서는 상태 전이가 없다. 묶음에 붙은 `CONFIRMED` 그대로 두고 지급일 칸만 새 날짜로 바꾸며, 감사 한 줄(`CONFIRMED → CONFIRMED`, 사유 `payout-postponed`, 행위자 `system`)과 `PAYOUT_HELD`(금액 = 지급액)를 묶음 갱신과 한 트랜잭션에 쓴다. 이미 모든 조각이 접수되어 `SCHEDULED`인 정산서는 미루지 않는다(ADR-0369 결정 7·14). 실행 직전 묶인 정산서 지급액 합이 묶음 `total_amount`와 다르면 409 `payout-batch-amount-mismatch`로 멈춘다. 같은 회차·상품 정산서가 동시에 두 번 만들어지지 않도록 부분 유일 인덱스(0017, `SUPERSEDED` 제외)를 둔다.
- **보류·이의 복구와 회차 정산 배선(2026-11-15, R-605)**: KYC·계좌 보류(`HELD`)나 이의(`DISPUTED`)가 풀리면 내부 `POST /internal/v1/settlements/statements/{id}/reconfirm`이 `CONFIRMED`로 되돌린다. `PAID`·`SCHEDULED`는 건드리지 않는다. 회차 정산은 내부 `POST /internal/v1/settlements/event-calculations`로 계산하고, Lease 리더 하나가 하루 한 번 core-svc `GET /internal/v1/events/settlement-due`에서 회차 종료 5영업일이 지난 회차를 읽어 결제가 있는 결제사만 계산한다. 상품 원천 HTTP는 `from`·`to`를 쿼리로 보낸다.
- **A1 감사 수정(2026-11-15, R-613)**: `payment.pg_store`(0018)를 결제 행에 저장하고 회차 정산 원천이 상점으로 걸러 STANDARD/ESCROW가 같은 결제를 두 번 세지 않는다. 전액 취소(`CANCELED`)는 매출 0·환급 원금 전액으로 계산하고 대사로 닫을 때 `cancelled_amount`를 채운다. 대사 미완료 결제는 `excludedPayments`에 `<paymentId>:RECONCILIATION_OPEN`으로 남기고 계산에서 뺀다. 정산 계좌 예금주는 KYC 사업자 상호·대표자와 표기 차이를 흡수해 대조하고(0019), 미확인 계좌는 지급 묶음에서 `ACCOUNT_MISMATCH`로 보류한다. 회차 수수료율은 core-svc 공연 설정·계약에서 읽고 없으면 임의 10% 대신 503 `event-commission-rate-unavailable`로 닫는다. 반려된 지급 묶음은 `payout_batch_id`를 풀어 정산서를 다시 묶을 수 있게 한다(CONS-V02. 2026-11-23부터 묶여도 상태는 `CONFIRMED`라 상태는 바뀌지 않는다, F-07-6 시험 리뷰 E-01).
- **A1V 감사 수정(2026-11-15, R-620)**: 한 지급 묶음 안에서 미수금 잔액을 로컬로 추적·분배하고 저장소가 `FOR UPDATE`로 잔액을 확인해 같은 미수금이 두 정산서에서 두 번 상계되지 않는다. 회차 스케줄러는 평일 06시(KST)에만 정기 실행하고 force tick(리더 전환·수동)은 그날 정기 실행을 소비하지 않으며, 지급일은 회차 종료일 +5영업일로 잡는다. 수동 `POST /internal/v1/settlements/event-calculations`는 `eventEndsAt`을 필수로 받고 없으면 422다. `DISPUTED`는 이의 결과가 모두 입력된 뒤에만 `NOTIFIED`로 돌리고 1영업일 이의 기간을 새로 주며, `HELD`는 KYC·계좌 변경·계좌 불일치·잔액·판매 중지별 증빙이 있을 때만 `CONFIRMED`로 푼다. 재확정·자동 확정·이의 해소는 `settlement_statement_audit`(0020)에 이전/이후 상태·사유·행위자를 남긴다. core `settlement-due`·`sale-config` 내부 경로에 공유 토큰 가드를 붙였고, payment-svc·purchase-svc·ticket-svc 호출자가 같은 `x-peaket-internal-token`을 보낸다.
- **M1 감사 수정(2026-11-15, R-607)**: 지급 묶음 만들기의 KYC·계좌 보류, 미수금 상계·이동 기록, 배치 삽입·정산서 결속을 `createPayoutBatchAtomically` 한 트랜잭션으로 묶어 하나라도 실패하면 전부 롤백한다. `COMPENSATION_ADVANCE`(배상금 미리 지급) 미수금은 결제사와 무관하게 상계하고, 지급 뒤 환불·이의·감액 미수금은 같은 결제사 정산서에서만 상계한다. 이의 기간이 끝난 `NOTIFIED`는 스케줄러·내부 `POST /internal/v1/settlements/confirm-due`가 자동으로 `CONFIRMED`로 확정하며 `DISPUTED`는 건드리지 않는다.
- **승인 ID 대조와 판매 중지 보류(2026-11-22, BAT-625, ADR-0345·0123)**: `approveBatch`는 이제 승인 ID를 ops-svc `GET /internal/v1/payout-approvals/{approvalId}`로 읽어 종류 `PAYOUT_BATCH`, 대상 배치, 결제사·상점·지급일, 금액, 통화 `KRW`, 정산서 건수, 상태(`EXECUTING`·`APPROVED`), 2인 승인(요청자≠승인자·정족수 2)을 배치와 대조한다. 어긋나거나 없는 승인은 4xx, ops가 5xx·시간 초과면 503이고 `payout_batch` 상태를 바꾸지 않는다. 같은 승인 ID 멱등 재요청은 처음 결과를 그대로 주고, 다른 배치 재사용은 409이며 `payout_batch.approval_id` 부분 유일 인덱스가 두 겹으로 막는다. 성공은 `payout_batch_audit`(payment 0025)에 요청자·승인자·승인 ID·금액·통화·시각을 배치 상태와 같은 트랜잭션에 쓰고, 거절은 상태를 바꾸지 않고 사유와 확인한 사실을 남긴다. 지급 묶음을 만들 때와 실행 직전에 core-svc `GET /internal/v1/events/sale-suspensions`로 판매 중지된 회차를 확인해, 중지된 회차의 정산서는 `HELD`·`SALE_SUSPENDED`로 빼고 하나라도 남아 있으면 실행을 409로 멈춘다. 재확정은 `saleResumed` 증빙만 믿지 않고 core에 판매 재개를 다시 확인한다. core가 답하지 않으면 503이고 묶음·정산서 상태를 바꾸지 않는다. `PEAKET_OPS_HTTP_URL`이 없는 조립에서는 승인이 503으로 닫힌다.
- **잔액 부족 `HELD`(2026-11-22, BAT-630, J-T13)**: 지급 묶음을 만들 때 토스페이먼츠 `GET /v2/balances`의 `availableAmount`(포트 `PgBalanceSource`, 실제 JWE·키는 운영 전)와 포트원 운영자 입력값을 비교한다. 모자라면 묶음을 만들지 않고 그 정산서를 `HELD`·`BALANCE`로 저장한 뒤 409 `payout-balance-insufficient`를 돌려준다. 상계는 적용하지 않고 미수금은 다음 묶음에서 다시 본다. 잔액이 생긴 뒤 잔액 확인 증빙(`evidence.balanceConfirmed`)이 있어야 재확정한다. 토스 잔액 확인 어댑터가 없으면 확인을 생략하고, 포트원은 입력값이 없으면 422다.
- **온세일 때 미루기(추천 적용 2026-10-20, ADR-0069 결정 10)**: 대형·중형 온세일 윈도우(판매가 열리는 시각 앞뒤로 접속이 몰리는 기간, T-10분~T+60분)에는 지급 묶음 실행을 새로 시작하지 않고 미룬다. 이미 시작한 묶음은 끝낸다. 소형 온세일은 미루지 않는다 [가정]. 창은 변경 동결 달력(배포를 멈추는 시간표)과 같은 온세일 일정으로 계산하고, 일정을 읽지 못하면 마지막으로 읽은 일정을 쓰고 SEV3를 낸다 [가정]. 미루는 시간은 최대 70분이라 지급일 기한에 영향이 없다(docs/devops.md §8.2, POL-028). 지급 묶음은 명령 9의 '배경 작업 멈춤' 묶음에 넣지 않고, 이렇게 미루기만 한다(ADR-0069 상태 줄 2026-10-26).
- 묶음을 만들기 전에 결제사의 지급 가능 잔액을 본다. 모자라면 그 묶음의 지급일을 다음 영업일로 미루고 경보를 낸다.
  - 토스페이먼츠: 잔액 조회 API(`GET /v2/balances`)의 `availableAmount`는 묶음을 만들 때, 그리고 승인 뒤 지급 요청 직전에 본다(지급을 요청할 때 잔액이 모자라면 요청이 실패한다). 비교하는 합계는 이 묶음 합계에 아직 끝나지 않은 토스페이먼츠 예약지급 합계를 더한 값이다(예약지급이 잔액에서 바로 빠지는지 결제사 문서에 없어서, 확인 전까지는 안전한 쪽으로 더한다). 화면에는 `pendingAmount`(정산 주기가 지나지 않은 금액)를 '정산 대기'로 함께 보여 준다(추천 적용 2026-10-14, ADR-0062).
  - 포트원: 잔액 조회 API가 없다(API 명세 1.16.0). 그래서 operator가 확인을 요청할 때 포트원 콘솔 '파트너정산 > 정산 내역 관리 > 내 가상계좌'에서 본 지급대행 계좌 잔액과 본 시각을 적는다. 이 값이 이 묶음과, 실행 기록이 없는 포트원 묶음들을 합친 금액보다 작으면 같은 방식으로 지급일을 미룬다. 적은 값은 PEAKET이 검증할 수 없는 확인값이라서 지급을 미루는 쪽으로만 쓴다(추천 적용 2026-10-14, ADR-0062). 이 값은 포트원 이체 원장(가상계좌에 들고 난 돈을 이체마다 남긴 기록)으로 계산한 잔액(그 지급대행 계좌의 마지막 출금 기록의 `balance`에 그 뒤 입금을 더한 값)과도 맞춘다. 두 값 가운데 작은 값으로 판정하고, 다르면 CS 처리함 '포트원 원장 불일치' 건을 만든다(§5.3, 추천 적용 2026-10-28, ADR-0108). `balance`가 '그 출금 뒤 계좌 잔액'이라는 뜻인지는 확인 필요라서 시험 환경에서 먼저 확인한다.
- 지급 묶음은 되돌릴 수 없는 일괄 작업이라서 승인 업무로 처리한다(POL-038).
  - operator가 합계, 건수, 보류·이의 제외 목록을 확인해 요청한다.
  - commander가 승인한다(2인, 요청자 ≠ 승인자).
- 지급일 전 영업일 15시까지 승인되지 않으면 지급일을 다음 영업일로 미루고 파트너에게 알린다. 그 승인 업무는 만료(EXPIRED)되고, 다음 영업일 09시에 새 묶음을 만든다(docs/planning/03 §2.10·POL-038 공통, 추천 적용 2026-10-28, 기술 검토 낮음-087).
- **15시 만료의 구현(F-06-3, 추천 적용 2026-11-26)**: ops-svc의 승인 만료 작업이 5분 [가정]마다 지급일 전 영업일 15시가 지난 `PENDING_APPROVAL` 지급 승인을 찾아 payment-svc 내부 `POST /internal/v1/settlements/payout-batches/{batchId}/expiry`를 부른다. payment는 `PREPARED`·`PENDING_APPROVAL`이고 지급 건이 없는 묶음만 푼다: 정산서의 `payout_batch_id`를 비우고(상태는 `CONFIRMED` 그대로), 묶음을 `EXPIRED`로, 감사 한 줄(사유 `payout-batch-expired`, 행위자 `system`)과 `PAYOUT_HELD`(금액 = 지급액)를 같은 트랜잭션에 쓴다. 지급일은 다음 은행 영업일로 미루고, 다음 영업일 09시 작업이 새 묶음을 만든다. ops는 승인을 `EXPIRED`로, 판매자마다 알림 `PAYOUT_POSTPONED` 한 번(같은 `(묶음, 판매자)`에는 다시 보내지 않음), 운영 경보 `settlement_batch_unapproved{pg}` 한 번을 남긴다. 판매자 목록은 만료 응답의 `promoterIds`와 `payout_batch.postponed_promoter_ids`에서 온다(정렬·중복 없음, F-06-3 S1b). 경계는 15:00 정각부터 만료다(14:59:59.999는 승인할 수 있다). 지급 건이 이미 있으면 409 `payout-batch-not-expellable`이고 아무것도 바꾸지 않는다. 이미 `EXPIRED`인 묶음을 다시 만료해도 처음 미룬 지급일(`payout_batch.postponed_payout_date`, 감사 행의 같은 칸)을 그대로 주고 감사·`PAYOUT_HELD`를 늘리지 않는다. ops는 payment가 `EXPIRED`를 확인해 준 응답의 미룬 지급일을 알림·감사에 쓰며, payment 포트가 없거나 호출이 실패하거나 응답이 `EXPIRED`가 아니면 만료로 세지 않고 실패로만 센다(2026-12-06, F-06-3 S1a).
- **지급 대상 지문(F-06-3, BAT-625 RV-02, 추천 적용 2026-11-26)**: 승인 기록이 묶음 단위(묶음 ID·합계·건수)만 대조하면 같은 합계·건수로 정산서 한 장을 바꿔치기해도 알아채지 못한다. 그래서 payment-svc가 묶음을 만들 때 `payeeDigest`를 계산해 응답에 싣고, ops-svc는 공용 승인 표 `approval_request`(kind `PAYOUT_BATCH`)와 지급 고유 값 표 `payout_batch_approval.payee_digest`에 저장한다. 1단계(F-06-3-s2b)에서는 N-1 호환·되돌리기를 위해 옛 `payout_approval`에도 같은 트랜잭션으로 쓰는 그림자다. 값은 정산서를 ID 차례로 정렬해 `statementId|payoutAmount|promoterId|payeeBankCode|payeeAccountLast4`를 줄바꿈으로 이은 UTF-8 바이트의 SHA-256 16진(소문자 64자)이고, 정산 계좌가 없으면 계좌 자리에 `NO_PAYEE`를 쓴다. 승인과 실행 직전에 payment가 다시 계산해 다르면 409 `payout-batch-payee-mismatch`이고 `payout_batch` 상태·감사 성공 기록을 바꾸지 않는다.

### 5.2 토스페이먼츠 결제분

```mermaid
sequenceDiagram
    autonumber
    participant OPS as ops-svc(승인 업무)
    participant PAY as payment-svc
    participant TS as 토스페이먼츠 지급대행 API
    OPS->>PAY: 지급 묶음 승인됨
    PAY->>PAY: 정산서를 10억 원 미만 건으로 나눔, 요청당 20건
    PAY->>TS: POST /v2/payouts (JWE, 멱등키, scheduleType=SCHEDULED, payoutDate=지급일)
    alt 정상
        TS-->>PAY: Payout 목록(REQUESTED)
        PAY->>PAY: 정산서 SCHEDULED
    else 오류(요청 전체 실패)
        TS-->>PAY: 첫 오류 건의 에러 객체
        PAY->>OPS: CS 처리함 '지급 요청 오류'(키를 바꿔 재전송하지 않음)
    end
    TS->>PAY: payout.changed 웹훅(COMPLETED·FAILED)
    PAY->>PAY: 서명 검증(보안 키 HMAC-SHA256, 상수 시간 비교)
    PAY->>TS: GET /v2/payouts/{id} 단건 조회로 확정
    PAY->>PAY: 지급 건 상태 반영, 모두 완료면 정산서 PAID
```

- 결제사가 한 번 요청에 받는 상한은 100건이다(토스페이먼츠 API 참조, 2026-10-14 확인). 요청당 20건은 실패할 때 영향받는 범위를 줄이려고 스스로 정한 제한이다(ADR-0047).
- `refPayoutId`는 `{정산서 ID}-{순번}`이다. 같은 지급 건은 같은 멱등키로만 다시 보낸다.
  - **다시 요청할 때의 순번과 승인(추천 적용 2026-10-28, 기술 검토 낮음-084)**: 지급 건이 `FAILED`가 되어 다시 요청하면(§12 '지급 건 FAILED의 세 갈래') 새 순번을 쓴다. 새 순번은 그 정산서에서 쓴 가장 큰 순번 + 1이고, 정산서 행 잠금 안에서 정한다. 금액과 받는 셀러가 처음 지급 건과 같으면 처음 지급 묶음 승인의 범위 안으로 보고 새 2인 승인을 받지 않는다. 대신 다시 요청한 사람(자동이면 시스템)·사유·옛 순번·새 순번을 감사 로그에 남긴다. 금액이나 셀러가 다르면 새 지급 묶음 승인을 받는다.
  - **지급 API가 응답하지 않을 때(추천 적용 2026-10-28, 기술 검토 낮음-084)**: 지급 묶음은 하루에 몇 번 부르는 일괄 호출이라 서킷 브레이커(계속 실패하는 호출을 잠시 끊어 장애가 번지지 않게 하는 장치)를 두지 않는다. 연결 실패·시간 초과처럼 응답을 받지 못했으면, 같은 묶음·같은 `refPayoutId`·같은 멱등키로 지수 간격(1분에서 시작해 30분 상한 [가정])을 두고 지급일 전 영업일 22시 [가정]까지 다시 보낸다. 결제사는 응답을 받지 못했을 때 같은 멱등키로 다시 보내면 안전하고, 처음 요청이 처리 중이면 409 `IDEMPOTENT_REQUEST_PROCESSING`을 준다고 안내한다(토스페이먼츠 API 안내 '멱등키 헤더', 2026-10-28 확인). 409면 기다렸다가 같은 키로 다시 보낸다. 마감을 넘기면 그 묶음의 지급일을 다음 영업일로 미루고 파트너에게 알린다. 오류 응답(에러 객체)을 받은 경우는 장애가 아니라 '지급 요청 오류'로 처리한다(아래).
- 결제사 안내에 따라, 오류 응답을 받은 뒤에는 멱등키를 바꿔 다시 보내지 않는다. 운영자가 CS 처리함에서 원인을 확인한 뒤 처리한다.
- 예약지급은 REQUESTED 상태에서만 취소할 수 있다(`POST /v2/payouts/{id}/cancel`). 지급 전에 보류 사유가 생기면 예약지급을 취소하고 정산서를 HELD로 둔다.
- 지급일 다음 영업일 12시까지 완료 웹훅(일이 생기면 상대 서버가 우리 주소를 불러 알려 주는 방식)이 없으면 단건 조회로 확인한다. 그래도 끝나지 않았으면 CS 처리함에 올린다.

- **토스 지급대행 어댑터의 첫 구현(2026-11-22, BAT-630, J-T34)**: `TossPayoutGateway`가 정산서 지급액을 10억 원 미만 조각으로 나누고(`splitTossPayoutAmount`), 요청당 20건으로 묶어(`groupTossPayoutRequests`) `TossPayoutTransport` 포트에 보낸다. 같은 지급 건 묶음은 `refPayoutId`를 정렬해 만든 SHA-256 멱등키를 쓰고, 새 순번(`refPayoutId`의 순번 +1)은 새 키를 쓴다. 실패 코드는 `classifyTossFailure`가 계좌·일시·한도/KYC·모름 네 갈래로 나눈다. 실제 JWE 봉인·HTTP 호출·라이브 키는 운영 전이고, 설정이 없으면 기존처럼 503 `payout-gateway-unavailable`이다. 웹훅 수신기 `ReceiveSettlementWebhook`는 `/v1/webhooks/toss`의 `payout.changed`·`seller.changed`를 서명 검증한 뒤 본문을 믿지 않고 `getPayout` 단건 조회로 확정한다. `seller.changed`는 `seller_kyc.toss_seller_status`를 바꾸고 `KYC_REQUIRED`면 그 셀러의 토스 지급을 보류한다. 실제 경로 연결은 운영 계약·키 뒤에 켠다.
- **실제 전송·결과 반영·다시 보내기(2026-11-23, F-07-6 계획, ADR-0369 결정 1·5~8)**: 전송 어댑터가 결제 상점의 시크릿 키(Basic 인증)와 보안 키(JWE·웹훅 서명)로 위 그림의 호출을 한다. 멱등키는 정렬한 `refPayoutId`와 지급일로 만든다. 그래서 같은 묶음·같은 지급일이면 같은 키이고, 새 순번이나 바뀐 지급일(§12 '예약지급 날짜 오류')은 새 키다. 응답이 없을 때의 마감을 넘기면 자동 전송을 멈추고 지급일을 다음 은행 영업일로 미룬 뒤 CS 처리함 '지급 지연'(`PAYOUT_DELAYED`)으로 보낸다. 처음 요청이 결제사에 들어가지 않았음을 operator가 상점관리자에서 확인한 뒤에만 새 지급일·새 키로 다시 보낸다(두 번 지급을 막으려는 것이다). 지급 결과(실행 응답, 웹훅 뒤 단건 조회)는 지급 건, 정산서 전이(docs/planning/03 §2.12 T9·T11·T12·T13), `PAYOUT_*` 사건을 한 트랜잭션에 쓴다. 지급 요청의 건마다 이체 적요 `transactionDescription`(필수, 7자 이하)을 넣는다(토스 공개 문서 확인 2026-11-23, https://docs.tosspayments.com/reference/additional). 값은 `PEAKET`(6자)이다 [가정: 값은 계약 때 정한다]. 위 '다시 요청할 때'의 금액이나 셀러가 다른 재요청은 이 경로가 받지 않고 409 `payout-retry-approval-required`다. 그런 재지급은 다시 계산과 새 지급 묶음 승인으로 한다 [가정].

### 5.3 포트원 결제분

- 묶음이 승인되면 정산서마다 수기 정산건을 만든다(`POST /platform/transfers/manual`, 아이디 = 정산서 ID, 정산 금액 = 지급액, 정산일 = 지급일). 아이디가 같으면 다시 만들지 않는다.
- 지급일 09시에 CS 처리함에 '포트원 일괄 지급 실행' 건이 생긴다. operator가 포트원 콘솔에서 그 정산일의 건을 지급대행(AGENCY)으로 한꺼번에 지급하고, 일괄 지급 ID를 SCR-049에 적는다.
  - 공개 API(명세 v1.16.0)에는 지급을 만드는 엔드포인트(API를 부르는 주소 하나)가 없어서 이렇게 한다. 그런 API가 생기면 바꾼다(ADR-0047 되돌릴 조건).
- **포트원 결제분 실행의 첫 구현 계획(2026-11-23, F-07-7 계획, ADR-0370 결정 7·8)**: 승인된 포트원 묶음을 실행하면 정산서마다 위 수기 정산건과 지급 건 한 행, 정산서 `SCHEDULED`(docs/planning/03 §2.12 T9)와 `PAYOUT_SCHEDULED`를 한 트랜잭션에 쓴다. 지급일 09:00 KST에 정산 일꾼이 그 묶음 정산서 가운데 정산 계좌 변경 보류·결제사 수정 대기(§6)·판매 중지인 것을 실행에서 빼(T10 `HELD`) '포트원 일괄 지급 실행'(`PORTONE_PAYOUT_EXECUTION`, 대상 = 묶음 ID) 건에 뺀 목록과 함께 연다. 아래 30분 동기화의 SUCCEEDED는 지급 건 완료·정산서 `PAID`·`PAYOUT_COMPLETED`, FAILED·STOPPED·CANCELLED는 지급 건 `FAILED`·정산서 `FAILED`·`PAYOUT_FAILED`·CS 처리함 '지급 실패'이고, 다시 지급은 operator가 콘솔로 한다. 같은 09:00 tick이 토스 `PREPARED` 묶음 만들기(§5.1)와 함께 돌지만 포트원은 지급일의 `SUBMITTED` 묶음만 보고 묶음을 새로 만들지 않는다. 포트원 플랫폼 API는 파트너 정산 계약 표시 설정이 있을 때만 켠다(ADR-0370 결정 3).
- **실행 건 본문 글(2026-11-23, F-07-7 계획 §5.1 (파) 나)**: '포트원 일괄 지급 실행' 건 본문 글은 2,000자 안이다. 다 실으면 '뺀 정산서: '로 시작하고, 뺀 정산서가 많으면 '뺀 정산서 {총수}건: '로 시작해 정산서 ID 차례로 들어가는 만큼만 싣고 '외 N건(전체는 SCR-049 묶음 상세)'을 붙인다. 뺀 정산서 전체의 기록은 payment의 정산서 보류 상태·감사와 묶음 상세의 보류 목록이다.
- **포트원 사후 대사의 첫 구현 계획(2026-11-23, F-07-7 계획, 감독 결정, ADR-0370 결정 8)**: 아래 출금 대사는 30분 tick에서 이체 원장을 이체 ID로 한 번만 읽어 `portone_transfer`에 남기고, 맞지 않거나 이어지지 않는 출금마다 SEV2와 '포트원 원장 불일치'(`PORTONE_LEDGER_MISMATCH`) 건 하나를 만든다. 파트너 계좌 대조는 매일 08:00 KST [가정]와 09:00 실행 건 때 하고, 계좌가 다른 파트너의 포트원 결제분을 `HELD`·`ACCOUNT_MISMATCH`로 둔다. 그 보류는 계좌 변경 뒤의 대조가 맞고 3영업일이 지나야 풀리며, operator 증빙만으로는 풀지 않는다. 잔액 대조는 묶음 확인 요청 때 이체 원장 계산값을 `pg_balance_ledger_krw`에 남겨 operator 입력값과 작은 값으로 판정하고, 월말·묶음 때 포트원 결제분 잔액 대사(§5.5)를 `pg_balance_reconciliation`(`pg = PORTONE`)에 남긴다. 출금 대사가 3,600초 [가정], 계좌 대조가 25시간 [가정] 넘게 성공하지 못하면 SEV2이고, 멈춤 동안 연 실행 건과 그날 08시 계좌 대조가 실패한 날의 실행 건에 'commander 확인 필요'를 적는다(§11). 시험은 pg-simulator 흉내와 대역 서버로 J-T20·J-T21·J-T22를 본다.
- PEAKET은 지급 내역 조회(`GET /platform/payouts`, `GET /platform/bulk-payouts`)를 30분마다 불러 상태를 맞춘다. SUCCEEDED면 지급 건을 완료로 두고, FAILED·STOPPED·CANCELLED면 CS 처리함으로 보낸다.
- 실행 직전 콘솔에서 지급대행 계좌 잔액을 다시 본다. 모자라면 실행하지 않고 CS 처리함 건에 '잔액 부족'을 적는다(추천 적용 2026-10-14, ADR-0062). 그다음은 §12 '포트원 실행을 잊음'과 같고, 파트너에게 지급이 미뤄진다고 알린다. 지급대행 계좌 잔액이 모자랄 때 콘솔이 실행을 막는지는 문서에 없다(송금대행 계좌는 막는다).
- 지급일 15시까지 실행 기록이 없으면 경보를 낸다.
- **콘솔로 우회할 수 있는 길과 주 통제(추천 적용 2026-10-28, ADR-0108)**: 포트원 콘솔에서 정산 데이터를 고칠 수 있는 역할은 Owner(가입한 대표 계정)·Admin(Owner가 만드는 관리자 계정) 둘뿐이고, Admin은 상점당 하나다. 같은 역할이 파트너 정산 계좌와 정산 내역을 고치고, 지급대행 가상계좌 잔액을 아무 계좌로나 출금할 수 있다(포트원 안내 2024-07-05·2024-07-11, 2026-10-28 확인). 그래서 한 사람이 콘솔에서 PEAKET의 지급 묶음 2인 승인, 정산 계좌 변경 통제(§6), 수기 조정 2인 승인을 우회할 수 있다. 권한표에 '지급 실행만' 하는 역할이 없어 미리 막을 수 없으므로, 아래 사후 대사(두 기록을 맞춰 보는 일)가 주 통제다.
- **포트원 출금 대사(추천 적용 2026-10-28, ADR-0108)**: 같은 30분 동기화에서 이체 원장(`GET /platform/account-transfers`, 구분 `WITHDRAWAL`, 이체 일시는 지난 대사 시각 − 30분 [가정]부터 지금까지)으로 모든 가상계좌의 출금을 읽는다. 겹쳐 읽은 출금은 이체 ID로 한 번만 처리한다.
  - 출금마다 ① `payoutId`가 PEAKET 지급 건과 이어지는지 ② 금액이 그 지급 건과 같은지 ③ 받는 계좌의 은행·끝 4자리가 그 파트너의 PEAKET 기록과 같은지 ④ 예금주가 판매자 상호나 대표자와 같은지 본다. 출금 유형(`withdrawalType`)과 상관없이 모든 출금을 본다.
  - 다 맞으면 지급 건에 이체 ID와 `MATCHED`를 남긴다. 지급 건과 이어지지 않는 출금, 금액·계좌·예금주가 다른 출금은 SEV2(장애 심각도 등급. 숫자가 작을수록 심각하다. 여기서는 보안 경보) 경보와 CS 처리함 '포트원 원장 불일치' 건으로 올린다. 지급 내역은 SUCCEEDED인데 1시간 [가정] 안에 맞는 출금이 없으면 `MISSING`을 남기고 같은 건을 만든다.
  - 계좌번호 전체와 예금주명은 메모리에서 비교만 하고 저장·로그·트레이스에 남기지 않는다(예금주 조회와 같은 규칙, ADR-0053 결정 5).
- **파트너 정산 계좌 대조(추천 적용 2026-10-28, ADR-0108)**: 하루 한 번 08:00 [가정](지급 묶음을 만들기 전) 모든 포트원 파트너를 조회해(`GET /platform/partners/{id}`, 예약된 변경은 `GET /platform/partners/{id}/schedule`) 정산 계좌의 은행·끝 4자리를 PEAKET 기록과, 예금주를 판매자 상호·대표자와 맞춘다.
  - 지급일 09시에 실행 건을 만들 때 그 묶음의 파트너를 다시 대조한다. 그 정산일 정산 내역(`GET /platform/partner-settlements`)의 파트너·금액이 PEAKET 정산서와 같은지도 본다.
  - 다르면 SEV2(보안)와 CS 처리함 건을 만들고, 그 정산서를 실행에서 뺀다. 계좌가 다른 파트너는 포트원 결제분 정산서를 모두 보류(`ACCOUNT_MISMATCH`, §6)로 돌린다. 실행 건에는 뺀 정산서를 적는다.
- **콘솔 계정 규칙(추천 적용 2026-10-28, ADR-0108)**:
  - Admin은 지급을 실행하는 operator 한 사람만 쓰고, 다른 사람과 나눠 쓰지 않는다. Owner는 평소에 쓰지 않는다. Admin을 다시 만들거나 Admin을 쓸 수 없는 비상 때만 commander가 쓰고, 쓴 날은 CS 처리함에 남긴다. 그날 출금 대사 결과는 다른 commander가 확인한다. 나머지 사람은 조회 계정(Read Only)만 받는다.
  - 콘솔에서는 파트너 정산 계좌와 정산 내역을 고치지 않는다. 계좌 변경은 SCR-020에서 받아 API로만 한다(§6). PEAKET의 API 시크릿은 포트원 권한표상 파트너는 고치고 지급은 조회만 한다.
  - 출금처럼 전자서명이 필요한 이체는 법인 인증서로 서명한다. 인증서는 operator가 아닌 commander가 보관하고, Owner 로그인 정보와는 다른 commander가 갖는다. 그래서 그런 이체는 두 사람이 있어야 실행된다. 2단계 인증(OTP)은 Admin 한 사람이 혼자 서명하게 하므로 신청하지 않는다(포트원 안내 2025-08-28). 지급대행 일괄 지급 실행에도 서명 단계가 있는지는 확인 필요다.
  - 포트원 콘솔이 계정별 활동 기록을 주는지는 확인 필요다. 주면 commander가 월 1회 점검한다. 주지 않으면 출금 대사와 계좌 대조가 그 몫을 한다.
- **대사가 멈출 때(추천 적용 2026-10-28, ADR-0108)**: 이체 원장 API는 포트원 명세에 '바뀔 수 있음'(`x-portone-unstable`) 표시가 있다(v2 OpenAPI 1.16.0). 그래서 응답 형식을 어댑터 계약 시험(payment P-T16)에 넣는다. 출금 대사나 계좌 대조가 1시간 [가정] 넘게 끝나지 않으면 SEV2로 알린다. 다시 돌 때까지는 포트원 실행 전에 commander가 콘솔 입출금 내역·파트너 화면에서 그 묶음의 계좌와 출금을 눈으로 맞춘 뒤 CS 처리함 건에 남긴다.
- 남는 한계: 한 사람이 콘솔에서 바로 보낸 출금은 미리 막지 못하고, 출금 대사로 30분 안에 알아챈다. 09시 대조가 끝난 뒤 실행 직전에 바꾼 계좌도 출금 대사로만 잡힌다(§14).

### 5.4 계산 원본

계산의 원본은 PEAKET 정산서 하나다. 포트원 주문 정산건(`transfers/order`)과 포트원 계약의 수수료 계산은 쓰지 않는다. 포트원 파트너 등록에는 기본 계약이 필요하다. 그래서 중개수수료가 0인 계약 하나만 두고, 금액은 수기 정산건으로만 넣는다. 계약의 나머지 설정 항목은 계약할 때 확인한다.

### 5.5 지급대행 잔액 대사(추천 적용 2026-10-28, 기술 검토 중간-043)

일일 대사(payment §8)는 결제 건마다 결제사 거래와 내부 기록을 맞춘다. 그것만으로는 지급대행 뒤 결제사에 남는 돈(PEAKET 몫, 지급 실패분)이 맞는지 모른다. 그래서 결제사·결제 상점마다 PEAKET 장부로 '있어야 할 잔액'을 계산해 결제사가 보여 주는 잔액과 맞춘다(대사: 두 기록을 맞춰 보는 일).

- **있어야 할 잔액** = 대사가 끝난 승인 − 취소·환불 − 결제사 수수료 − 완료한 지급 − PEAKET 몫 인출이다.
  - 결제사 수수료: 토스페이먼츠는 정산 조회 API(토스페이먼츠 레퍼런스의 `settlements` 조회, PEAKET API가 아니다)의 수수료(`fees`)와 지급 금액(`payOutAmount` = 결제 금액 − 수수료)을 쓴다. 정산 기록은 결제 다음 날부터 조회되고 응답에 최대 60초가 걸린다(토스페이먼츠 API 레퍼런스, 2026-10-28 확인). 포트원은 지급대행 가상계좌에 들어온 입금(이체 원장)을 하위 결제사의 정산 입금으로 쓴다. 하위 결제사 수수료를 건별로 받는 방법은 계약 때 확인한다(§14).
  - PEAKET 몫 인출: 받는 방식이 정해지기 전에는 0이다(§14). 정해지면 인출마다 승인 업무로 남기고 이 줄에 넣는다.
- **결제사가 보여 주는 잔액**: 토스페이먼츠는 잔액 조회(`GET /v2/balances`)의 지급 가능 금액과 정산 대기 금액의 합, 포트원은 이체 원장으로 계산한 잔액과 operator 입력값이다(§5.1).
- **언제**: 지급 묶음을 만들 때(§5.1)와 매월 마지막 영업일 22시 [가정]에 한다.
- **차이가 나면**: 차이가 0이 아니면 CS 처리함 '결제사 잔액 대사 차이'(`PG_BALANCE_MISMATCH`) 건을 만들고, 1만 원 [가정]을 넘으면 SEV3로 알린다. 지급 묶음 때의 차이는 그 묶음을 멈추지 않는다. 잔액이 모자라는지는 지금처럼 따로 본다(§6 결제사 잔액 부족). 원 미만 끝수와 정산 대기 시점 차이로 생기는 작은 차이는 '설명된 차이'로 건에 적고 닫는다.
- **토스페이먼츠 결제분 대사의 계획(2026-11-23, F-07-6 계획, ADR-0369 결정 11)**: 결제 상점마다 한다. 결제사 수수료는 정산 조회를 지난 대사 뒤 기간만 읽어 누적하고, 지급대행 이용료(§14의 공개 안내 값을 설정값으로 둔 것 [가정])도 결제사 수수료에 넣는다. 결과는 `pg_balance_reconciliation`에 남기고, 지급 묶음 때의 대사는 묶음을 만든 뒤 다음 30분 점검에서 돌린다(묶음을 기다리게 하지 않는다). 포트원 결제분의 대사(이체 원장 계산 잔액)는 LCH-120이 한다(2026-11-23 F-07-7 계획, ADR-0370 결정 8 ③).
- **결제사 사이 상계를 막는 이유**: 결제사에서 빠진 돈의 미수금을 다른 결제사의 정산서에서 상계하면, 한 결제사에는 PEAKET 돈이 남고 다른 결제사의 잔액은 그만큼 모자란다. PEAKET 몫을 결제사에서 받거나 결제사 사이로 옮기는 방식이 정해지지 않아(§14), 모자라는 쪽의 다음 지급이 잔액 부족으로 미뤄질 수 있다. 그래서 그 방식이 정해질 때까지 결제사 사이 상계를 하지 않는다(§7). 대가는 회수가 늦어지는 것이다. 같은 결제사의 다음 정산서가 30일 안에 없으면 보증 → 청구로 넘어간다.

## 6. 보류와 KYC, 정산 계좌 변경

| 보류 사유 | 시작 | 끝 | 그동안 |
| --- | --- | --- | --- |
| 토스페이먼츠 KYC 필요 | `seller.changed`로 KYC_REQUIRED가 오거나, 지급 요청이 KYC 문제로 취소된 때 | `seller.changed`로 APPROVED | 그 셀러의 토스페이먼츠 지급을 보류한다. 포트원 결제분은 그대로 지급한다 |
| 정산 계좌 변경 | 변경 완료 시각 | 3영업일 뒤 | 그 사이에 지급일이 오는 정산서를 미룬다 |
| 이의 | DISPUTED | 처리 뒤 다시 알림 | 그 정산서만 |
| 결제사 잔액 부족 | 묶음을 만들 때 확인한다. 토스페이먼츠는 지급 요청 직전에 다시 조회한다. 포트원은 확인 요청 때 운영자가 입력한 값과, 실행일에 콘솔에서 다시 확인한 결과로 본다(§5.1·§5.3, 추천 적용 2026-10-14, ADR-0062) | 잔액이 생긴 영업일 | 그 묶음 |
| 포트원 계좌 불일치(`ACCOUNT_MISMATCH`, 추천 적용 2026-10-28, ADR-0108) | 계좌 대조(§5.3)에서 포트원 파트너의 정산 계좌가 PEAKET 기록이나 판매자 명의와 다를 때 | 파트너 관리자가 아래 정산 계좌 변경으로 계좌를 다시 내고 대조가 맞은 뒤 3영업일 | 그 파트너의 포트원 결제분 지급을 모두 미룬다. 토스페이먼츠 결제분은 계좌가 맞으면 그대로 지급한다. PEAKET은 계좌번호 전체를 두지 않아 바뀐 계좌를 스스로 되돌리지 못한다 |
| 판매 중지(`SALE_SUSPENDED`, 추천 적용 2026-10-28, ADR-0123) | 공연이 판매 중지(docs/planning/03 §2.14)된 때 | 판매 재개. 회차 취소로 이어진 회차는 일괄 환불이 끝난 뒤 그 회차 정산서를 다시 계산해 보류를 푼다 | 그 공연 회차들의 정산서 지급을 결제사와 관계없이 미룬다. 판매자 신원·사기 의심으로 내린 공연에 대금을 먼저 보내지 않으려는 것이다. SCHEDULED면 예약을 취소하거나 실행에서 뺀다(§5) |

- **판매 중지 보류의 첫 구현(2026-11-22, BAT-625, ADR-0123)**: 지급 묶음을 만들 때 core-svc `GET /internal/v1/events/sale-suspensions?eventIds=…`(한 번에 100개)로 회차 묶음의 판매 중지 여부를 읽고, 중지된 회차의 정산서를 `HELD`·`SALE_SUSPENDED`로 빼 나머지만 묶는다. 모두 중지면 409 `payout-sale-suspended`다. 이때도 그 정산서들을 `HELD`·`SALE_SUSPENDED`로 저장한 뒤 409를 돌려준다(KYC·계좌 변경·계좌 불일치로 모두 빠진 경우도 같다. 2026-11-23 F-07-5, BAT-625 리뷰 RV-04를 닫음). core가 5xx·시간 초과면 503이고 묶음·정산서를 바꾸지 않는다. 실행 직전에도 같은 확인을 해 하나라도 중지면 409로 멈춘다(이미 만든 예약지급을 결제사에서 취소하는 일은 LCH-110). 재확정은 `saleResumed` 증빙과 core의 판매 재개를 함께 확인하고, 아직 중지면 409 `settlement-sale-still-suspended`, core가 답하지 않으면 503이다.
- **KYC 예고와 잔액 부족 `HELD`의 첫 구현(2026-11-22, BAT-630, J-T19·J-T13)**: `seller_kyc.toss_seller_status`(PENDING·PARTIALLY_APPROVED·APPROVED·KYC_REQUIRED·REJECTED)를 `seller.changed` 웹훅이 바꾼다. `PARTIALLY_APPROVED` 셀러의 지급일 앞뒤 6일 토스 지급 합계가 1,000만 원 이상이면 묶음 상세와 SCR-049에 KYC 예고를 싣는다(999만 원이면 싣지 않는다). 지급 동작은 바뀌지 않는다. 잔액 부족은 그 정산서를 `HELD`·`BALANCE`로 남기고, 잔액 확인 증빙이 있어야 `CONFIRMED`로 푼다.
- **결제사·상점별 KYC 보류(2026-11-23, F-07-6 계획, ADR-0369 결정 4·9)**: 토스페이먼츠 정산서는 PEAKET 판매자 확인에 더해 그 정산서 상점의 토스 셀러가 PARTIALLY_APPROVED·APPROVED일 때만 묶고, 아니면(셀러가 아직 없을 때 포함) `HELD`·`KYC`다. 포트원 결제분은 토스 셀러 상태를 보지 않는다. `seller.changed`는 셀러 단건 조회 결과로 그 상점 셀러 상태만 바꾸고 PEAKET 판매자 확인(`seller_kyc`)은 바꾸지 않는다. KYC_REQUIRED면 CS 처리함 'KYC 필요'(`SELLER_KYC_REQUIRED`) 건을 만들고, APPROVED가 확인되면 그 파트너·상점의 `HELD`·`KYC` 토스 정산서를 `CONFIRMED`로 돌려 다음 묶음에 넣는다. 이미 만든 예약지급(REQUESTED)의 취소는 LCH-120이 한다.
- KYC: 파트너에게 KYC 안내(결제사가 셀러 등록 이메일로 보낸 고객확인 신청서를 제출하라는 내용)를 알리고, CS 처리함 'KYC 필요' 건으로 추적한다. 토스페이먼츠는 서류가 갖춰지면 2영업일 안에 심사를 마친다고 공개 안내한다(2026-10-14 확인). 보완 요청을 받으면 보완한 뒤 다시 2영업일 안에 마친다. '승인 보류'(추가 검토)의 기간은 공개 안내가 없다. 그래서 KYC 필요부터 지급까지 약 5영업일로 추정한다(파트너 제출 1영업일 [가정] + 심사 2영업일 안 + 다음 지급 묶음 1~2영업일). 세부 심사 상태(제출대기·수정 요청·승인 보류)는 API 셀러 상태에 없고, 토스페이먼츠 상점관리자 '셀러 KYC 심사'에서만 보인다. 파트너가 이메일을 받지 못했으면 operator가 그 메뉴에서 안내문을 다시 보낸다. 지급은 지난 시간이 아니라 `seller.changed` APPROVED(서명 확인)와 셀러 단건 조회(`GET /v2/sellers/{id}`)로만 다시 시작한다(추천 적용 2026-10-14, ADR-0062). KYC는 1년이나 3년마다 다시 받으므로, 같은 경로로 다시 생길 수 있다.
- KYC 예고: 셀러가 PARTIALLY_APPROVED이고, 지급일 앞뒤 6일 안의 토스페이먼츠 지급(요청한 예약지급과 지급 예정 정산서) 합계가 1천만 원 이상이면, 고객확인 요청이 올 수 있다고 정산서 통지와 SCR-027에서 미리 알린다(결제사 기준 '7일 동안 1천만 원 이상'에서 7일을 어떻게 끊어 세는지가 공개 문서에 없어서 넓게 센다. 추천 적용 2026-10-14, ADR-0062). 지급 동작은 바뀌지 않는다.
- 정산 계좌 변경(SCR-020)
  1. 파트너 관리자(`partner_admin`, docs/planning/03 §3)가 비밀번호와 TOTP(인증 앱이 시간에 따라 새로 만드는 일회용 코드)로 다시 인증하고, 등록한 패스키로 한 번 더 확인한다(docs/features/identity.md '위험 운영 명령 재인증', I-T53 ②③. 2026-11-23 F-07-7 계획에서 identity·openapi와 맞춤, 전에는 'TOTP로'만 적었다).
  2. 새 계좌를 내면 예금주 조회로 판매자 상호나 대표자와 같은지 본다(§3의 비교 규칙). 다르면 받지 않는다.
  3. 같으면 두 결제사에 바로 수정을 요청한다(토스페이먼츠 셀러 수정, 포트원 파트너 수정). PEAKET은 은행과 끝 4자리만 바꿔 둔다.
  4. 변경을 파트너의 등록 이메일과 전화로 알리고, 3영업일 동안 지급을 미룬다.
- 상호나 대표자가 바뀌었으면 먼저 판매자 정보 변경 요청(SCR-020)을 낸다. PEAKET 운영자가 판매자 정보를 다시 확인한 뒤 새 계좌를 받는다. 이 확인은 공연의 판매 재승인이 아니다(ADR-0066 결정 12). 운영자 검토 경로·SCR-065 판매자 정보 탭은 F-07-9가 구현했다(openapi `createOpsPromoterSellerProfileChangeDecision`, core 0068, `docs/review/browser-check/F-07-9/seller-review.md`). 그래서 확인되지 않은 명의의 계좌를 받을 일이 없다.
- 토스페이먼츠는 사업자등록번호를 고칠 수 없다. 사업자가 바뀌면 셀러를 새로 등록한다.
- **정산 계좌 변경의 첫 구현 계획(2026-11-23, F-07-7 계획, ADR-0370 결정 1·5)**: 위 2·3은 §3의 지급대행 등록 길(`PayoutAgencies.sync`)을 쓴다. 예금주가 다르면 422 `payout-account-holder-mismatch`이고 계좌·끝 4자리를 남기지 않는다(전에는 끝 4자리를 남기고 `holderVerified=false`로 지급만 막았다). 같으면 세 곳(토스 두 상점 셀러, 포트원 파트너)을 수정하거나, 아직 없으면 등록한다. 한 곳이 실패하면 새 은행·끝 4자리와 3영업일 보류를 저장하고 '결제사 수정 대기'(`agency_sync_pending`)로 둔다. 이 표시가 있으면 보류가 끝나도 지급하지 않고, 다음 변경이 모두 성공해야 지운다. 지금 계좌는 `GET /v1/partner/payout-account`로 읽는다(은행·끝 4자리·예금주 확인·보류 끝·판). 성공·거부·실패마다 `payout_account_change` 한 행을 남기고 정산 일꾼이 ops-svc 감사 기록(종류 `PAYOUT_ACCOUNT_CHANGED`)으로 보낸다(§8 '정산 계좌 변경' 행). 4의 이메일·전화 알림은 파트너 이메일·문자 발송이 생길 때까지 운영 전이다(GAT-270 '운영 전'). 보류 기간 안에 지급일이 오는 토스 예약지급이 이미 결제사에 접수돼 있으면(REQUESTED) 취소하고 정산서를 `HELD`·`ACCOUNT_CHANGE`로 둔다(T10, ADR-0370 결정 6). 포트원 정산서는 지급일 09시 실행 건에서 뺀다(§5.3). 은행 코드는 판매 승인 요청과 정산 계좌 변경이 같은 두 자리 표(`packages/validation`의 두 자리 은행 코드)를 쓰고, 표 밖이면 400이다(F-07-7 계획 §5.1 (파) 라). 포트원에 보낼 때는 어댑터가 포트원 은행 열거값으로 바꾼다.
- **이미 만든 예약지급의 취소(2026-11-23, F-07-7 계획, ADR-0370 결정 6)**: 셀러 단건 조회가 KYC_REQUIRED이면 그 셀러·상점의 REQUESTED 예약지급을 `POST /v2/payouts/{id}/cancel`로 취소하고, 지급 건 `CANCELED`·정산서 `HELD`·`KYC`(T10)·`PAYOUT_HELD`를 한 트랜잭션에 쓴다. 조각 하나라도 이미 IN_PROGRESS·COMPLETED면 취소하지 않고 결과를 기다린다(§12). 판매 중지 뒤의 예약 취소는 아직 실행 직전 확인(409)뿐이고, 회차 취소 다시 계산의 예약 취소(J-T23 ②)는 F-07-8 몫이다.

## 7. 지급 뒤 환불·카드 이의제기와 미수금

- 결제사는 이미 지급한 돈을 되돌려 주지 않는다. 지급 뒤 생긴 환불(공연 중단, 예외 환불)과 카드 이의제기 금액은 결제사가 가맹점인 PEAKET의 정산에서 뺀다. 그래서 PEAKET이 먼저 부담한다.
- 이 금액은 미수금(`partner_receivable`)으로 잡는다. 다만 재량 면제로 더 돌려준 면제분과 시스템 잘못이 기록으로 확인된 환불(POL-038 ①)은 PEAKET이 부담하므로 미수금으로 잡지 않는다(POL-038 ②, ADR-0046 결정 6. 시스템 잘못 환불은 추천 적용 2026-10-28, 기술 검토 중간-043). 미수금이 생기는 경우는 네 가지다: 지급 뒤 환불, 카드 이의제기, 배상금 미리 지급(ADR-0046), 감액 조정으로 지급액이 0 아래가 된 정산서(`NEGATIVE_STATEMENT`, §4.1).
- **환불 미수금에서 수수료 몫을 뺀다(추천 적용 2026-10-28, 기술 검토 중간-043)**: 파트너는 그 표에 대해 중개수수료와 부가세를 뗀 금액만 받았다. 그래서 지급 뒤·계산 뒤 환불의 미수금 = 환불액 − 그 환불의 수수료 몫(원래 회차의 고정 수수료율, 원 미만 버림) − 수수료 몫의 부가세(10%, 원 미만 버림)다. 계산 전에 생긴 환불(§4.1 '환급')과 원 미만 끝수 말고는 결과가 같다. 예: 수수료율 10%에서 50만 원 환불이면 수수료 몫 5만 원, 부가세 5천 원을 빼 미수금은 44만 5천 원이다(J-T11). PEAKET은 환불된 표의 수수료를 갖지 않고, 돌려준 수수료 몫에는 수정세금계산서를 발급한다(§14). 카드 이의제기도 같은 식이다. 미수금 행에는 원래 회차·결제사·수수료율·환불액·뺀 수수료 몫과 부가세를 남긴다(docs/data.md `partner_receivable`).
- 돌려받는 순서는 ADR-0046의 재원 순서를 따른다. 배상금은 늘 PEAKET이 먼저 보내므로 이 순서는 지급 재원이 아니라 회수 순서다. 배상 기록(`compensation`)에는 미수금 ID만 두고, 상계·보증·청구로 어떻게 돌려받았는지는 미수금 이동 기록 하나에만 남긴다(transfer-refund §6, 추천 적용 2026-10-28, 기술 검토 낮음-088).
  1. 같은 파트너의 다음 정산서에서 상계. 결제사에서 빠진 돈의 미수금(지급 뒤 환불, 카드 이의제기, 감액 조정)은 그 결제사의 정산서에서만 상계한다. PEAKET이 자기 계좌로 보낸 배상금 미리 지급은 결제사와 무관하게 상계한다(§5.5의 이유, 추천 적용 2026-10-28, 기술 검토 중간-043)
  2. 계약 보증(보증금·이행보증보험)
  3. 청구(파트너에게 청구서 발송)
- 30일 안에 상계할 다음 정산서가 없으면 보증 → 청구로 넘어간다. 청구 뒤 미회수 금액은 PEAKET 손실로 기록한다.
- **배상금 미리 지급의 첫 구현(추천 적용, 2026-11-20, BAT-425, ADR-0317)**: payment-svc 배상 송금이 `PAID`로 끝날 때만 `partner_receivable` 한 행(`cause = COMPENSATION_ADVANCE`, `pg = NULL`, `promoter_id`, `event_id`, `amount`, `remaining = amount`, `status = OPEN`, `source_ref = compensation:{id}`)을 만들고 `receivable_id`를 송금 답에 싣는다. `REQUESTED`·`FAILED`·`UNAVAILABLE`에는 0행이고, 같은 배상을 다시 `PAID`로 받아도 `source_ref` 부분 유일이 한 행으로 막는다(payment 0024). 상계는 기존 지급 묶음 만들기(`createPayoutBatchAtomically`)의 열린 미수금 빼기를 그대로 쓴다. `COMPENSATION_ADVANCE`는 `pg`가 없어 결제사와 무관하게 같은 파트너의 정산서에서 상계하고, `receivable_movement` `OFFSET` 한 줄과 `remaining`·`status`(`CLOSED`)를 같은 트랜잭션에 쓴다. 같은 미수금을 두 정산서가 동시에 상계하지 않는다(행 잠금·로컬 추적). 보증·청구로 넘기는 수동 전이는 이 묶음에서 하지 않는다.
- **보증금·이행보증보험 징수의 첫 구현(2026-11-22, BAT-630, J-T33)**: 미수금이 생긴 뒤 30일이 지나고 같은 파트너의 다음 정산서가 없으면 commander가 재인증(`act=APPROVAL`)과 `Idempotency-Key`를 갖춰 `POST /v1/ops/receivables/{receivableId}/guarantee-collections`를 부른다. payment-svc는 core-svc `GET /internal/v1/promoters/{promoterId}/contract`에서 지금 계약의 `guaranteeRateBp`·`guaranteeKind`를 읽는다. 보증 한도는 그 미수금의 근거 정산서 판매 대금 × 보증 비율이고(회차 예상 매출 원천이 없어 실제 판매 대금을 쓴다 [가정]), 이미 쓴 보증 이동을 빼 남은 한도까지만 충당한다. `receivable_move.kind=GUARANTEE` 한 줄과 `partner_receivable.remaining`·`status`, `guarantee_collection` 한 행을 같은 트랜잭션에 쓴다. 30일 전이면 409 `guarantee-not-due`, 계약이 없으면 409 `guarantee-contract-missing`, 한도를 다 쓰면 409 `guarantee-capacity-exhausted`다. 같은 멱등 키 재요청은 처음 결과를 그대로 준다. 청구(`BILLED`)·손실 처리는 후속이다.
- **청구·회수·손실의 수동 전이(추천 적용 2026-11-27, 기능 F-07-15)**: 보증으로 메우고 남은 미수금은 commander가 청구(`BILLED`)·회수(`COLLECTED`)·손실(`WRITE_OFF`)로 옮긴다. 셋 다 ops 미수금 경로(구현 커밋의 openapi에 더한다)로 부르고, commander만 부르며 재인증 `act=APPROVAL`·`Idempotency-Key`·사유(1~2,000자, 개인정보 금지)를 요구한다. 청구는 발생 30일 뒤의 `OPEN` 미수금만 받고 그때의 `remaining`을 청구 금액으로 삼는다(30일 전이면 409 `receivable-billing-not-due`). 회수는 `BILLED` 미수금에 1원 이상 `remaining` 이하만 받고 `receivable_movement.kind=COLLECTED` 한 줄과 `remaining` 감소를 같은 트랜잭션에 쓰며, 0이 되면 `CLOSED`·남으면 `BILLED`다. 손실은 `BILLED` 미수금의 남은 금액 전부를 `WRITE_OFF` 한 줄로 닫고 `WRITTEN_OFF`가 된다. 청구는 돈이 움직이지 않아 이동 기록을 만들지 않고, 세 전이 모두 `receivable_action` 한 행(멱등 키·종류·금액·남은 금액·행위자·사유)에 남긴다. ops-svc 감사 체인에는 `RECEIVABLE_BILLED`·`RECEIVABLE_COLLECTED`·`RECEIVABLE_WRITTEN_OFF`가 남는다. 같은 멱등 키 재요청은 처음 결과를 주고, 같은 키로 대상·종류·금액을 바꾸면 422 `idempotency-key-reused`다. 이 기능은 SCR-049 화면 단추를 만들지 않는다(다음 화면 묶음).
- 정산서를 계산한 뒤 지급 전에 생긴 환불도 미수금으로 잡는다. 정산서는 다시 계산하지 않는다. 다시 계산하는 것은 회차 취소·연기 환급과 commander가 승인 업무로 정한 수기 판단뿐이다(§4.1·§12).
- 미수금 상계는 행 잠금으로 한 번에 하나씩 처리해(직렬화), 같은 미수금이 두 정산서에서 상계되지 않게 한다(ASVS 2.3.4).
- **계산 뒤 환급의 미수금 만들기(2026-11-23, ADR-0380 결정 5, J-T11)**: 정산 일꾼이 30분 [가정]마다 결제 취소의 끝난 시각으로 훑어, 살아 있는 정산서(`SUPERSEDED`가 아님)마다 '그 결제의 지금 환급 − 그 판 계산 원본의 환급 줄 − 그 판·그 결제로 이미 만든 환급 미수금의 환불액'이 0보다 크면 `REFUND_AFTER_PAYOUT` 한 행(위 식의 수수료 몫·부가세, 원래 정산서·수수료율, 근거 `refund:{정산서 ID}:{결제 ID}:{누적 환급액}` 부분 유일)을 만든다. 계산 전 환급(정산서 없음)과 PEAKET 부담 환급(결제 취소의 `settlement_burden = PEAKET`)은 만들지 않는다. 다시 계산 대기인 회차는 다시 계산이 환급을 넣으므로 만들지 않고, 다시 계산에서 빠진 정산서(지급이 나간 것)만 만든다. 대사 불일치로 뺀 결제는 §4.1 '대사가 끝나지 않은 결제'로 간다.
- **다시 계산과 음수 미수금(2026-11-23, ADR-0380 결정 8)**: 다시 계산하는 `CARRIED_OVER` 옛 판의 `NEGATIVE_STATEMENT` 미수금은 남은 금액만큼 이동 `SUPERSEDED`(다시 계산으로 닫음) 한 줄로 `CLOSED`가 되고, 이미 돌려받은 금액(금액 − 남은 금액)은 새 판의 조정 합에 더한다. 새 판이 확정 때 다시 0 아래면 새 판 ID로 `NEGATIVE_STATEMENT`를 새로 만든다. 그래서 같은 돈이 옛 판과 새 판에 두 번 잡히지 않는다.
- **미수금 이동 기록(추천 적용 2026-10-28, 기술 검토 중간-043)**: 상계·보증 충당·청구 회수·손실 처리·되돌림을 한 건마다 미수금 이동 기록(`receivable_movement`: 미수금 ID, 정산서 ID, 종류, 금액, 시각, 되돌린 기록 ID)에 덧붙인다. 남은 금액(`remaining`)은 같은 트랜잭션에서 '금액 − 이동 기록 합'으로 함께 고치고, 불변식 검사가 둘이 같은지 본다(§13). 지급이 실패하거나 정산서를 다시 계산하면 그 상계를 지우지 않고 되돌림 행을 더한다. SCR-027의 '미수금 상계 내역'과 이의 사유 `OFFSET`은 이 기록을 근거로 보인다. 복식부기 장부(모든 거래를 두 계정에 함께 적는 회계 장부)까지는 두지 않는다. 결제사 지급과 판매 대금의 원본은 결제사와 대사가 맞추고, PEAKET이 따로 맞춰야 할 것은 미수금이 언제 어디서 얼마나 줄었는지이므로 '덧붙이기만 하는 금액 이동 기록'이면 충분하다.
- 상품 정산서를 만든 뒤 생긴 반품·환급(설명과 다른 상품의 3개월 반품, 미성년자 계약 취소, 예외 환불)도 같은 방식으로 미수금이 된다(§4.5).

## 8. 보안·비밀·로그

| 영역 | 설계 |
| --- | --- |
| 비밀 | 토스페이먼츠 보안 키(64자 hex)·시크릿 키와 포트원 API 시크릿은 Secrets Manager에 두고, External Secrets로 `payment-svc`에 준다. 파드(쿠버네티스에서 앱이 실행되는 가장 작은 단위)에 주는 권한(EKS Pod Identity. EKS는 AWS가 운영해 주는 쿠버네티스다)은 서비스 계정 단위다. 그래서 한 파드 안에서 지급 어댑터만 따로 비밀을 읽게 할 수는 없다(ADR-0050). 토스페이먼츠 API 키는 NAT 고정 IP로 호출을 제한한다(payment §7과 같다) |
| 키 교체 | 보안 키는 1년마다, 그리고 노출이 의심될 때 바로 다시 발급한다. 토스페이먼츠는 교체 중에 지급 웹훅에 서명을 최대 4개 보내므로, 교체 기간에는 새 키와 옛 키를 함께 검증에 쓴다. 보안 키 하나를 JWE와 웹훅 서명에 함께 쓰는 것은 결제사 규격이다. 그래서 키 분리 원칙의 예외로 키 목록에 적는다(docs/security/secrets-and-keys.md) |
| JWE | 검증된 JOSE 라이브러리로 `alg=dir`, `enc=A256GCM`만 만들고 받는다. 결제사가 요구하는 사용자 헤더 `iat`(요청 본문을 만든 시각, ISO 8601)와 `nonce`(CSPRNG로 만든 고유값)를 넣는다. 복호에 실패한 응답은 쓰지 않는다. 암호화한 요청(지급 요청, 셀러 등록·수정)에는 머리 `TossPayments-api-security-mode: ENCRYPTION`을 붙이고, 본문이 없는 지급 취소(`POST /v2/payouts/{id}/cancel`)는 암호화하지 않으며 그 머리도 없다(토스 공개 문서 확인 2026-11-23, https://docs.tosspayments.com/guides/v2/payouts). `iat`은 안내의 꼴 `yyyy-MM-dd'T'HH:mm:ss±hh:mm`(밀리초 없음, 시간대 오프셋)으로 만든다. 결제사가 밀리초나 `Z` 꼴도 받는지는 문서에 없어 [가정]이다 |
| 웹훅 | `/v1/webhooks/toss`에서 `payout.changed`·`seller.changed`의 `tosspayments-webhook-signature`를 `{본문}:{전송 시각}`의 HMAC-SHA256 값과 상수 시간으로 비교한다. 서명이 맞아도 단건 조회로 확정한다. 서명이 틀리면 버리고 보안 이벤트로 남긴다. 중복은 본문의 `eventId`로 막는다. `eventId`는 재시도·재전송해도 같은 값이고, `tosspayments-webhook-transmission-id`는 보낼 때마다 새로 발급되므로 중복 제거에 쓰지 않는다(토스 공개 문서 확인 2026-11-23, https://docs.tosspayments.com/reference/using-api/webhook-events). `tosspayments-webhook-transmission-time`이 지금과 5분 넘게 다르면 본문은 쓰지 않고 '늦은 웹훅' 보안 이벤트로 남긴다. 그래도 단건 조회는 한다. 재전송 때 발송 시각을 새로 찍는지가 결제사 문서에 없어서 버리지는 않는다(ADR-0053 결정 3). 서명 머리의 `v1:` 값은 쉼표로 나뉜다(같은 문서). 공백이 섞여도 받는다. 두 결제 상점의 지금·옛 보안 키로 모두 견준다(ADR-0369 결정 5). HMAC에 보안 키를 hex로 풀어 쓸지 글 그대로 쓸지는 문서에 없어 글 그대로 쓴다 [가정]. 공개 셀러 상태는 `APPROVAL_REQUIRED`·`PARTIALLY_APPROVED`·`KYC_REQUIRED`·`APPROVED` 넷이고(같은 문서), PEAKET의 `PENDING`(등록 전)·`REJECTED`(등록 거절)는 공개 목록에 없어 PEAKET 쪽 상태로 둔다 [가정] |
| 계좌 | 계좌번호는 등록·수정 요청에 바로 넘기고 저장하지 않는다. 화면·API·로그에는 은행과 끝 4자리만 나온다 |
| 테스트 | 결제사 테스트 환경과 지급 시뮬레이터로 시험한다. 라이브 환경에서는 지급 API를 시험하지 않는다(결제사 수수료가 붙는다). 토스페이먼츠 테스트 환경은 법인 셀러만 등록되고 KYC 승인을 만들 수 없다. 그래서 KYC 흐름은 시뮬레이터로 시험한다 |

| 로그 이벤트 | 기록 위치 | 남기는 것 | 남기지 않는 것 |
| --- | --- | --- | --- |
| 정산서 상태 전이 | payment-svc 이벤트, `trade.settlements` | 정산서 ID, 회차, 결제사, 금액 항목, 상태 | — |
| 지급 요청·결과 | payment-svc 이벤트 | 지급 건 ID, `refPayoutId`, 금액, 결제사 상태, 결제사 `traceId` | JWE 원문, 복호 평문 |
| 지급 웹훅 | payment-svc 보안 로그 | 전송 ID, 시각, 서명 검증 결과 | 보안 키 |
| 정산 계좌 변경 | ops-svc 감사 로그 | 파트너, 재인증 결과, 예금주 일치 여부, 은행·끝 4자리 | 계좌번호 |
| 포트원 예금주 조회 호출 | payment-svc 트레이스(요청 하나가 여러 서비스를 거친 길과 시간을 남긴 기록)·로그 | 경로 템플릿, 결제사 응답 코드, 지연 시간 | 계좌번호가 든 실제 URL, 응답 본문(ADR-0053 결정 5) |
| 수기 조정·지급 묶음 승인 | ops-svc 감사 로그 | 요청자, 승인자, 금액, 근거 종류 | — |
| 포트원 일괄 지급 실행 | ops-svc 감사 로그 | 실행자, 시각, 일괄 지급 ID, 정산일 | — |
| 포트원 잔액 입력(확인 요청 때) | ops-svc 감사 로그, `payout_batch` | 입력자, 입력값(지급대행 계좌 잔액), 본 시각, 묶음 ID(추천 적용 2026-10-14, ADR-0062), 이체 원장 계산값과 차이(추천 적용 2026-10-28, ADR-0108) | 계좌번호 |
| 포트원 출금 대사(추천 적용 2026-10-28, ADR-0108) | payment-svc 보안 로그, `payout` | 이체 ID, 지급 건 ID, 금액, 은행·끝 4자리, 예금주 일치 여부, 대사 결과(`MATCHED`·`MISMATCH`·`MISSING`) | 계좌번호 전체, 예금주명 |
| 포트원 파트너 계좌 대조(추천 적용 2026-10-28, ADR-0108) | payment-svc 보안 로그 | 파트너 ID, 은행·끝 4자리 일치 여부, 예금주 일치 여부, 예약된 변경 여부 | 계좌번호 전체, 예금주명 |
| 포트원 Owner 계정 사용(추천 적용 2026-10-28, ADR-0108) | ops-svc 감사 로그(CS 처리함 건) | 쓴 commander, 시각, 사유, 출금 대사를 확인한 commander | 로그인 정보 |
| ops-svc 받기 거절(CS 건·운영 경보·감사 기록, 2026-11-23 F-07-7 계획, 감독 결정) | payment-svc 서비스 로그 `ops_intake_refused`, 그 행의 `refused_count`·`failed_at`·`last_refusal` | 대상(CS 건·경보·감사), 사건 키, 종류, 거절 까닭(`NOT_ACCEPTED`·`HTTP_400`·`HTTP_422`), 횟수 | 계좌번호, 예금주명, 본문 글 |

## 9. 화면과 권한

| 화면 | 바뀌는 것 |
| --- | --- |
| SCR-021 공연 등록 위저드 5단계(판매 승인 요청) | 정산 계좌 입력(CMP-062, 저장하지 않는다), 예금주 일치 결과, KYC 안내. BAT-616이 서버(요청·변경 취소·현황 읽기)를 열었고 BAT-617이 실제 화면을 이었다: 판매자 6칸·통신판매업 신고번호/면제 근거·계좌 모양·휠체어 확인, 상태·반려 사유·제출 시각·변경 취소. 아티스트·공연장 연결은 LCH-080 잔여다 |
| SCR-048 판매 승인 | 확인 항목 5: 지급대행 등록과 예금주 일치. BAT-616이 목록·상세(읽기 경로 둘)·승인·반려를 열었고 BAT-617이 목록·확인 패널·승인·반려를 실제 화면으로 이었다. 지급대행 등록은 LCH-110 전이라 "연동 전"으로 보인다. 2026-11-23 F-07-7 계획(ADR-0370 결정 4): 상세 응답의 `payoutAccount`·`pgRegistration`을 payment-svc 등록 읽기로 채우고, 조건이 모자라면 승인은 409 `sale-review-payout-registration-incomplete`다. 확인 패널 화면의 표시는 동결(감독 결정 2026-11-23)이라 지금 문구 그대로다 |
| SCR-020 파트너 계정 | 정산 계좌 변경(재인증, 예금주 일치, 3영업일 지급 보류 안내). 2026-11-23 F-07-7 계획(ADR-0370 결정 9): '정산 계좌'가 `GET`·`PUT /v1/partner/payout-account`와 재인증 두 단계(비밀번호·인증 앱 코드 → 패스키)를, '내 계정'(패스키 줄 포함)은 7일 완성 범위에서 동결하고(감독 결정 2026-11-23, F-07-13) 지금의 `?state=` 미리보기 그대로 둔다. 판매자 정보·팀 계정 페이지는 LCH-170·LCH-130 몫이다 |
| SCR-027 정산 리포트 | 결제사별 정산서(금액 항목, 상태, 지급 예정일), 이의 제기, KYC·보류 안내, 미수금 상계 내역. 2026-11-23 F-07-7 계획(ADR-0370 결정 9): '정산서' 탭이 회차별 정산서 목록과 이의 제기를 실제 API로 쓰고 보류 사유·지급일 연기·KYC 예고(정산서 칸 `kycNotice`)를 보인다. 배상 줄과 미수금 상계 내역(J-T24)은 F-07-8 몫이다 |
| SCR-023 상품 빌더 | [상품 정산] 탭: 주·상점별 상품 정산서, 정산 대기 금액, 이의 제기(파트너 관리자), KYC·보류 안내(추천 적용 2026-10-14, ADR-0062) |
| SCR-045 CS 처리함 | 자동 건: 정산 이의, KYC 필요, 지급 요청 오류, 지급 실패, 지급 지연, 포트원 일괄 지급 실행, 포트원 원장 불일치(출금·파트너 계좌·잔액, 추천 적용 2026-10-28, ADR-0108), 결제사 잔액 대사 차이(§5.5, 추천 적용 2026-10-28, 기술 검토 중간-043). 이 가운데 CS 담당자에게 보이는 것은 '정산 이의' 하나다. 정산 이의 건에는 그 정산서 하나의 금액 항목·상태·이의 내용만 붙고, 결제사 내부 ID·결제사 오류 원문·정산 계좌는 싣지 않는다. 나머지 지급·대사·KYC 건은 operator·commander만 보고 처리한다. viewer는 CS 처리함을 보지 않고 정산 화면(SCR-049)의 건수 요약만 본다(소유자 결정 2026-10-30, open-items 82번 ①②)(같은 날 open-items 72번. 건 종류의 나눔은 추천 적용 2026-10-30) |
| SCR-046 승인 업무 | 종류: 지급 묶음, 정산서 수기 조정, 계약 조건 변경(`CONTRACT_TERMS_CHANGE`). 계약 카드는 지금 값·요청 값·사유를 보이고 commander만 재인증 뒤 승인·반려한다(BAT-615는 API만, 화면은 다음 묶음) |
| SCR-065 파트너사·계약(2026-11-20, BAT-615) | 계약 탭: 지금 수수료율·보증 비율·종류·기간, 변경 이력, 변경 요청(operator·commander), 승인 대기 배지. 판매자 정보 탭: 있는 칸만. 2026-12-02 F-07-9: 판매자 정보 탭에 '판매자 정보 변경 검토' 구획을 더해 검토 중 요청의 현재 값↔바꿀 값·근거 서류를 보이고 operator·commander가 사유와 함께 승인(7항목 반영)·반려한다(CS는 읽기만, `pendingSellerChange`). 결제사 등록 탭: "지급대행 연동 전" 자리(가짜 상태 없음). viewer는 메뉴에 없고, CS는 읽기 전용이며 `payoutAccount`는 null이다 |
| SCR-049 정산 지급(새 화면, 관제 콘솔. 관제 역할만 쓰고 CS 담당자는 쓰지 않는다, 소유자 결정 2026-10-30, open-items 72번) | 지급일·결제사·결제 상점별 묶음과 상태, 정산서 종류(회차·상품) 필터, 정산서 목록(이의·보류·실패 필터), 묶음 확인 요청, 포트원 잔액 입력(확인 요청 때 지급대행 계좌 잔액과 본 시각), 결제사 잔액 표시(토스페이먼츠는 API 값과 정산 대기, 포트원은 운영자 입력값과 출처), 포트원 실행 기록, 미수금 목록. 포트원 잔액 옆의 이체 원장 계산값, 지급 건별 출금 대사 결과(맞음·다름·없음), 계좌 불일치로 보류된 정산서(추천 적용 2026-10-28, ADR-0108). **2026-11-22 BAT-630이 실제 API로 이었다**: 묶음 목록은 `GET /v1/ops/payout-batches`, 상세는 `GET /v1/ops/payout-batches/{batchId}`(묶인 정산서·지급 건·HELD 제외 목록·KYC 예고), 승인·반려는 `POST /v1/ops/approval-requests/{approvalId}/approvals`·`/rejections`(commander 재인증), 확인 요청은 `POST /v1/ops/payout-batches`, 포트원 실행 기록은 `.../portone-execution`이다. viewer는 읽기, operator는 확인 요청·실행 기록, commander는 승인·반려, CS 두 역할은 메뉴와 경로 모두 차단한다. 디자인 보드는 `?state=` 미리보기에만 남는다 |

| 역할 | 할 수 있는 일 |
| --- | --- |
| 파트너 | 자기 정산서를 조회한다. 이의 제기와 정산 계좌 변경은 파트너 관리자(`partner_admin`)만 한다(추천 적용 2026-10-14, ADR-0062) |
| viewer | 정산서·지급·미수금 조회, 정산 계좌는 끝 4자리만(은행 이름과 함께). SCR-065 파트너사·계약 화면은 쓰지 않는다(403) |
| operator | 지급 묶음 확인 요청, 포트원 일괄 지급 실행과 기록, SCR-065 계약 조건 변경 요청, 정산 계좌는 끝 4자리만 |
| `cs_agent` | 정산 화면(SCR-049)은 쓰지 않는다. CS 처리함 '정산 이의' 건 조회(처리는 `cs_lead`, docs/planning/03 §3). SCR-065 계약은 읽기만 하고 `payoutAccount`는 null이다 |
| `cs_lead` | 정산 화면(SCR-049)은 쓰지 않는다. CS 처리함 '정산 이의' 건에서 이의 처리(기각, 또는 인정해 수기 조정 요청). 이의 없는 수기 조정은 승인 업무(SCR-046)에서 정산서 ID로 요청하고, 그때 그 정산서의 금액 항목·상태만 본다(추천 적용 2026-10-30). SCR-065 계약은 읽기만 한다 |
| commander | 지급 묶음 승인, 수기 조정 승인, SCR-065 계약 조건 변경 요청과 승인(요청자가 아닌 commander, `act=APPROVAL` 재인증), 포트원 원장 불일치 처리, 포트원 Owner 계정과 법인 인증서 보관(서로 다른 commander, §5.3, 추천 적용 2026-10-28, ADR-0108), 정산 계좌는 끝 4자리만 |

- 파트너에게 주는 응답에는 결제사 내부 ID, 계좌번호 전체, 결제사 오류 원문을 넣지 않는다. 결제사 내부 ID와 결제사 오류 원문은 관제 역할(viewer·operator·commander)의 정산 화면에만 보인다. CS 담당자는 이 '운영자 화면'에 들지 않는다(소유자 결정 2026-10-30, open-items 72번). 계좌번호 전체는 PEAKET이 두지 않으므로 누구에게도 보이지 않고, 관제 역할도 정산 계좌를 끝 4자리만 본다(같은 결정, docs/security/authz-matrix.md §4.1).
- CS 담당자가 정산 조회 경로(`GET /v1/ops/settlements`, `GET /v1/ops/receivables`, 지급 묶음 경로)를 부르면 403이다. `cs_lead`의 이의 기각(`…/dispute-dismissal`)과 수기 조정 요청(`…/adjustments`)은 그 정산서에 열린 정산 이의 건이 있거나(이의 인정), 승인 업무 화면에서 정산서 ID로 요청할 때(이의 없는 조정) 받는다(추천 적용 2026-10-30, 시험 J-T27).
- 정산서·지급·미수금 조회는 서버에서 `promoter_id`로 소유자인지 검사한다.
- **예매자 명단 보기·내려받기의 원천 페이지와 접속기록(SCR-027, J-T26 ④~⑥, 추천 적용 2026-11-16, W7-audit A2-17·A2-19)**: core-svc export 모듈이 맡는다(2026-11-15 R-588·R-606).
  - 원천 페이지: purchase-svc 내부 HTTP `GET /internal/v1/events/{eventId}/attendees`(결제 완료 주문 가운데 SOLD 좌석이 남은 것)의 페이지를 그대로 따른다. 원천은 SOLD 좌석이 없는 주문을 걸러서 한 페이지가 `limit`보다 적거나 0건이어도 `nextCursor`를 줄 수 있다. 그래서 core는 `nextCursor`가 null일 때만 멈추고(docs/api/guidelines.md §3 '끝은 `nextCursor`가 null일 때뿐'), 명단 보기 응답의 `nextCursor`는 원천 값을 그대로 싣는다(항목 수로 다시 만들지 않는다). 원천의 `nextCursor`가 빈 문자열이면 응답 모양이 틀린 것으로 보고 실패한다(guidelines §3, 추천 적용 2026-11-16, W7-audit 리뷰 C4).
  - 내려받기: 1,000행 페이지로 이어 읽는다. 모은 행이 500,000행을 넘으면 422 `invalid-query`다. 원천이 방금 보낸 커서와 같은 `nextCursor`를 돌려주면 조용히 멈추지 않고 503 `dependency-unavailable`로 끝내며, 파일·이력·접속기록을 남기지 않는다.
  - 원천 오류의 응답 계약(추천 적용 2026-11-16, W7-audit 리뷰 C1): 원천을 쓸 수 없는 경우(조립에 원천 주소가 없음, 응답 모양이 틀림, 이미 보낸 커서를 다시 돌려줌)는 보기·내려받기 모두 503 `dependency-unavailable`이다. 제목은 오류 목록의 값('의존 서비스를 잠시 쓸 수 없습니다', guidelines §2 '한 type은 늘 같은 상태 코드와 제목')이고, 사정은 `detail`에 적는다(예: '예매자 명단 원천이 같은 페이지를 되풀이했습니다'). `Retry-After`는 30초 [가정]다(openapi `ServiceUnavailable`). 원천 결함이면 다시 해도 낫지 않을 수 있지만, 사람이 원천을 고친 뒤 다시 할 일이라 503으로 둔다. 내려받기는 재인증 토큰을 한 번만 쓰므로 다시 하려면 재인증부터 다시 받는다. openapi 두 연산(`listPartnerEventAttendees`·`createPartnerEventAttendeeExport`)의 응답 목록에 503을 적었다.
  - 접속기록(소유자 결정 2026-11-16 OPEN[43](ADR-0278)으로 저장소를 옮김, 세부는 추천 적용 2026-11-16, W8-audit2b): 명단 보기는 한 페이지를 돌려줄 때마다 행위자, 그 페이지에 보인 건수, 조건(`limit`·`cursor`)을, 내려받기는 행위자·사유·건수·형식을 관리 계정 접속기록 저장소 ops-svc `admin_data_access`에 남긴다(보존 끝은 접근한 때 + 2년, 달력 기준, docs/data.md §2 '관리 계정 개인정보 열람·내려받기 기록'). core-svc는 기록을 사건 `DataAccessed`(docs/api/asyncapi.yaml `audit.data-accessed`)로 core Outbox에 쓰고, ops-svc가 받아 감사 체인과 한 트랜잭션에 쓴다. 보기 사건을 Outbox에 쓰지 못하면 명단을 돌려주지 않고 오류로 끝낸다. 내려받기 이력(`attendee_export`, 30일)과 그 사건은 한 트랜잭션에 쓰고(Outbox가 마지막 문장), 하나라도 실패하면 둘 다 남지 않고 파일을 주지 않는다. 사건을 만들 칸이 빠지거나 계약에 맞지 않으면 트랜잭션을 열기 전에 실패한다. 명단을 보이지 않은 요청(404·410·403)은 기록하지 않는다. 2026-11-16 W7-audit의 core 표 `attendee_export_audit`에는 더 쓰지 않는다.
  - 행위자는 그 요청의 로그인 주체(계정 ID·세션·역할)다. 내려받기 이력의 표시 이름은 identity에서 읽고, 읽지 못하면 역할 이름(`partner_admin`이면 '파트너 관리자')이다. 접속기록 사건에는 표시 이름을 싣지 않는다(식별자는 계정 ID). 행위자 없이 부르면 원천을 읽지 않고 실패한다.
  - 접속지(추천 적용 2026-11-16, W7-audit 리뷰 R2): 보기·내려받기 접속기록 둘 다 요청의 클라이언트 IP 원문을 접속지 정보로 남긴다(고시의 접속기록 항목 '계정·접속일시·접속지 정보·처리한 정보주체 정보·수행업무' 가운데 접속지. 나머지는 위의 행위자·시각·조건·종류와 사유다, docs/security/internal-management-plan.md §4.5). 클라이언트 IP는 identity-svc 관리 계정 로그인과 같은 규칙으로 읽는다: 입구가 클라이언트 IP 하나로 다시 쓴 `x-forwarded-for`(docs/infra.md §3 입구 규칙 2)의 값이 IP 모양이면 그것, 아니면 연결 상대 주소다. 기기 식별값은 남기지 않는다(관리 계정 접속기록 `admin_data_access.source_ip`와 같은 칸만). 접속지를 정하지 못하면(둘 다 IP 모양이 아님) 원천을 읽지 않고 실패한다. 접속지는 다운로드 이력 응답·화면에 싣지 않고, 서비스 로그에는 플랫폼의 원문 식별값 가림(`clientIp`)으로만 지나간다.

## 10. 데이터·API·이벤트 참조

| 종류 | 세부 |
| --- | --- |
| PostgreSQL(payment) | `settlement_statement`(종류 EVENT·PRODUCT, 회차(상품 정산서는 없음), 결제사, 결제 상점 STANDARD·ESCROW, 기간 시작·끝(상품 정산서), 금액 항목, 상태, 이의 기한, 지급일), 정산서 이의 제기 `statement_dispute`와 수기 조정 `statement_adjustment`(payment DB, 소유자 결정 2026-11-11, open-items 102번 ⑶)(이의의 기각 사유·처리자 `resolution_note`·`resolved_by`, CS 건을 연 시각 `case_requested_at`, 조정의 상태 `PENDING`·`APPLIED`·`VOID`·요청자·요청 시각과 정산서의 조정 합계 `settlement_statement.adjustment_amount`, payment 0027, 추천 적용 2026-11-23, ADR-0368), `payout_batch`(지급일, 결제사, 결제 상점, 합계, 건수, 승인 ID, 포트원 일괄 지급 ID, 묶음 때 본 결제사 잔액·출처(`PG_API`·`OPERATOR_CONSOLE`)·본 시각·입력자(`pg_balance_krw`·`pg_balance_source`·`pg_balance_observed_at`·`pg_balance_observed_by`), 상태), `payout`(지급 건: 정산서, 순번, 금액, `ref_payout_id`, 결제사 지급 ID, 상태, 오류 코드, 포트원 이체 ID·출금 대사 결과·대사 시각 `pg_transfer_id`·`transfer_check`·`transfer_checked_at`), `payout_batch_audit`(승인 ID·요청자·승인자·금액·통화·성공/거절·사유·시각, payment 0025), `guarantee_collection`(보증 충당 멱등 키·미수금·보증 종류·금액·기준 판매 대금·보증 비율·행위자·사유, payment 0026), `settlement_webhook_receipt`(토스 웹훅 전송 ID 중복, payment 0026), `seller_kyc.toss_seller_id`·`toss_seller_status`(payment 0026), `receivable_movement.id`·`kind`(OFFSET·GUARANTEE…, payment 0026. 표 이름은 0016이 `receivable_move`로 만들었고 0028이 정본 이름으로 바꾼다, docs/data.md §4 '미수금 이동 기록 표 이름 맞추기'), `partner_receivable`(원인, 금액, 남은 금액, 상태, 근거, 돈이 빠진 결제사, 원래 회차·정산서, 원래 수수료율, 환불액, 뺀 수수료 몫·부가세), 미수금 이동 기록 `receivable_movement`(미수금, 정산서, 종류 OFFSET·GUARANTEE·COLLECTED·WRITE_OFF·REVERSAL, 금액, 되돌린 기록). `settlement_statement`에는 판본·옛 판(`revision`·`supersedes_id`, 상태 SUPERSEDED)과 대사 미완으로 뺀 결제 목록을 둔다(추천 적용 2026-10-28, 기술 검토 중간-043). 정산서 판의 계산 원본 목록 `statement_source`(판 × 결제·환급 한 줄, §4.1, 추천 적용 2026-11-02)도 둔다. `payout_batch`에는 이체 원장으로 계산한 포트원 잔액 `pg_balance_ledger_krw`도 둔다(추천 적용 2026-10-28, ADR-0108). 정산 계좌 변경 기록 `payout_account_change`(덧붙이기만, 결과·은행·끝 4자리·감사 보낸 시각), 포트원 파트너 등록 `portone_partner`, `payout_account.agency_sync_pending`(결제사 수정 대기)은 payment 0030(2026-11-23 F-07-7 계획, ADR-0370) |
| PostgreSQL(core) | `promoter.commission_rate_bp`(지금 계약 수수료율)·`promoter.pending_contract_approval_id`(승인 대기 업무), `promoter_contract`(중개수수료율·보증 비율·보증 종류·`valid_during`·`approval_id`, 기간 겹침 없음, 2026-11-20 BAT-615, ADR-0320), `production.sale_submitted_at`·`production.rejection_reason`(판매 승인 요청 시각·마지막 반려 사유, 2026-11-20 BAT-616, core 0034, ADR-0327), core 0044(관제 상세가 공연장 이름을 읽도록 `core_ops`에 `place`의 `id`·`name`만 연다, 2026-11-22 BAT-617), `event.commission_rate_bp`(판매 승인 때 고정한 수수료율, ADR-0060), `product.commission_rate_bp`(상품을 처음 공개할 때 계약에서 고정)와 `merch_order_item.commission_rate_bp`(주문 때 복사, 상품 정산서의 계산 값, ADR-0101). 지급 계좌·결제사 셀러 상태·포트원 파트너 ID는 core promoter에 두지 않고 payment-svc `payout_account`·`seller_kyc`가 정본이다(ADR-0320 결정 7) |
| PostgreSQL(ops) | `approval_request` 종류에 PAYOUT_BATCH·SETTLEMENT_ADJUSTMENT·CONTRACT_TERMS_CHANGE, `promoter_contract_change`(계약 변경의 지금 값·요청 값·사유, 승인 ID가 기본 키), `approval_vote`(승인자·요청자 분리, 같은 승인자 한 번), `payout_batch_approval`(지급 승인 고유 값: 승인 ID가 기본 키, 묶음·결제사·지급 상점·지급일·정산서 건수·지급 대상 지문·실패 사유·승인·실행 시각, ops 0061). 1단계(F-06-3-s2b)에서는 옛 `payout_approval`도 N-1 호환·되돌리기용 그림자로 같은 트랜잭션에 쓴다. 한 파트너에 열린 CONTRACT_TERMS_CHANGE는 하나다(부분 유일 인덱스, ADR-0086·0320). `cs_case` 종류에 STATEMENT_DISPUTE·SELLER_KYC_REQUIRED·PAYOUT_ERROR·PAYOUT_FAILED·PAYOUT_DELAYED·PORTONE_PAYOUT_EXECUTION·PORTONE_LEDGER_MISMATCH(대상은 포트원 이체 ID·파트너 ID·묶음 ID, 열린 건에서 하나, 추천 적용 2026-10-28, ADR-0108)·PG_BALANCE_MISMATCH(결제사·상점별 잔액 대사 차이, §5.5, 추천 적용 2026-10-28, 기술 검토 중간-043) |
| REST API | 위 '관련 ID'의 경로. docs/api/openapi.yaml. SCR-065 경로: `GET/POST /v1/ops/promoters`, `GET /v1/ops/promoters/{promoterId}`, `GET …/contract-terms`, `POST …/contract-term-changes`(202, 승인 업무). 판매 승인(BAT-616): 파트너 `POST/DELETE/GET /v1/partner/productions/{productionId}/sale-review`, 관제 `GET /v1/ops/sale-reviews`·`GET /v1/ops/sale-reviews/{productionId}`·`POST …/approvals`·`…/rejections`. BAT-617이 관제 상세에 `placeId`·`placeName`·`requestedPlace`·`accessibleSeatingCheck`, 파트너 현황에 `title`을 더했고, 승인 본문은 `scales`·`placeId`(선택)·`accessibleSeatingCheck`(선택)만 받는다. 승인 판정: `GET /v1/ops/approval-requests`, `GET/{id}`, `POST …/approvals`(재인증), `…/rejections`, `…/withdrawals`. 내부(서비스 사이 토큰): core→purchase `POST /internal/v1/events/{eventId}/sale-open`(본문 `openAtMs`·`startsAtMs`, 409 `sale-not-publishable`, 503 `seat-store-unavailable`), core→ops `PUT /internal/v1/approval-requests/{approvalId}`, ops→core `POST /internal/v1/promoters/{promoterId}/contract-approvals/{approvalId}`와 `…/cancellations`, ops→core 판매 중지·재개 `GET /internal/v1/events/{eventId}/sale-review-scope`·`POST …/sale-review-result`(BAT-620, 본문 `kind` SUSPENDED·RESUMED·`approvalId`·사유, 409 `sale-suspension-conflict`), payment→core `GET /internal/v1/events/{eventId}/commission-rate`·`GET /internal/v1/events/sale-suspensions`, payment→ops `GET /internal/v1/payout-approvals/{approvalId}`(BAT-625, ADR-0345). 지급 묶음 목록 `GET /v1/ops/payout-batches`와 상세 `GET /v1/ops/payout-batches/{batchId}`(viewer·operator·commander, CS 담당자는 403, `no-store`)를 2026-11-22 BAT-630이 실제로 쓴다. 상세는 묶인 정산서·지급 건·같은 지급일의 HELD 제외 목록·KYC 예고를 싣는다. 보증 충당은 `POST /v1/ops/receivables/{receivableId}/guarantee-collections`(commander, `Idempotency-Key`·`X-Reauth-Token`)이고, payment-svc 내부는 `GET /internal/v1/settlements/payout-batches/{batchId}`·`POST /internal/v1/settlements/receivables/{receivableId}/guarantee-collections`다. core-svc 내부 `GET /internal/v1/promoters/{promoterId}/contract`는 지금 계약의 수수료율·보증 비율·종류를 준다 |
| 결제사 API | 토스페이먼츠 `POST /v2/sellers`, `POST /v2/sellers/{id}`, `GET /v2/sellers/{id}`, `GET /v2/balances`, `POST /v2/payouts`, `POST /v2/payouts/{id}/cancel`, `GET /v2/payouts/{id}`. 포트원 `GET /platform/bank-accounts/{bank}/{accountNumber}/holder`(경로에 계좌번호가 들어가므로 트레이스·로그에는 경로 템플릿만 남긴다, ADR-0053), `POST /platform/partners`, `PATCH /platform/partners/{id}`, `POST /platform/transfers/manual`, `GET /platform/payouts`, `GET /platform/bulk-payouts`, 출금 대사·계좌 대조용 `GET /platform/account-transfers`(명세의 '바뀔 수 있음' 표시), `GET /platform/partners/{id}`, `GET /platform/partners/{id}/schedule`, `GET /platform/partner-settlements`(추천 적용 2026-10-28, ADR-0108). 포트원에는 잔액 조회 API가 없어서 operator가 콘솔에서 확인한 값을 적고, 이체 원장으로 계산한 값과 맞춘다(§5.1). |
| 비동기 이벤트 | `trade.settlements`(STATEMENT_NOTIFIED·STATEMENT_DISPUTED·STATEMENT_CONFIRMED·STATEMENT_CARRIED_OVER·PAYOUT_SCHEDULED·PAYOUT_COMPLETED·PAYOUT_FAILED·PAYOUT_HELD·RECEIVABLE_OPENED·RECEIVABLE_CLOSED), 키 = 파트너 ID. payment-svc가 상태 전이와 같은 트랜잭션에 Outbox로 쓴다. 정산서 사건 넷과 `NEGATIVE_STATEMENT`의 `RECEIVABLE_OPENED`는 F-07-5(ADR-0368)가, 지급 사건은 LCH-110이 쓴다 |
| 보존 | 정산서·지급·미수금 기록을 5년 보관한다(전자상거래법 시행령 §6①3호, data.md §6) |

## 11. 관측과 경보

| 지표 | 경보 |
| --- | --- |
| `settlement_payout_overdue_total{pg}`: 지급일 다음 영업일 12시까지 완료되지 않은 지급 건 | 1건 이상이면 SEV3(장애 심각도 등급. 숫자가 작을수록 심각하다)로 알리고 CS 처리함 '지급 지연' 건을 만든다 |
| `settlement_payout_failed_total{pg, reason}` | 1건 이상이면 SEV3 |
| `settlement_batch_unapproved{pg}`: 지급일 전 영업일 15시에 미승인 묶음 | 1건 이상이면 commander에게 알린다 |
| `settlement_portone_execution_pending`: 지급일 15시까지 실행 기록 없음 | 1건 이상이면 operator에게 알린다 |
| `settlement_seller_kyc_required{pg}` | 보류 금액과 함께 대시보드에 보여 준다 |
| `settlement_webhook_signature_invalid_total` | 10분에 5건 이상이면 SEV2(보안) |
| `settlement_receivable_open_krw` | 30일이 넘은 미수금은 주간 보고에 넣는다 |
| `settlement_portone_withdrawal_unmatched_total`: 지급 건과 이어지지 않거나 금액·받는 계좌·예금주가 다른 포트원 출금, 출금이 없는 완료 지급(추천 적용 2026-10-28, ADR-0108) | 1건 이상이면 SEV2(보안)로 알리고 CS 처리함 '포트원 원장 불일치' 건을 만든다 |
| `settlement_portone_partner_account_mismatch`: 정산 계좌가 PEAKET 기록이나 판매자 명의와 다른 포트원 파트너 수 | 1 이상이면 SEV2(보안)로 알리고, 그 파트너의 포트원 결제분을 보류한다 |
| `settlement_portone_balance_diff_krw`: operator가 입력한 포트원 잔액과 이체 원장 계산값의 차이 | 0이 아니면 CS 처리함 건을 만든다(작은 값으로 판정) |
| `settlement_portone_ledger_sync_age_seconds{sync}`: 마지막 출금 대사(`WITHDRAWAL`)·계좌 대조(`PARTNER_ACCOUNT`)가 끝난 뒤 지난 시간(2026-11-23 F-07-7 계획에서 종류별로 나눔, ADR-0370 결정 8 ④) | 출금 대사는 3,600초 [가정], 하루 한 번 도는 계좌 대조는 90,000초(25시간) [가정]를 넘으면 SEV2로 알린다. 지급일 09시 실행 건을 만들 때 그날 08시 계좌 대조가 성공하지 못했으면 그 건에 'commander 확인 필요'를 적는다 |
| `settlement_ops_intake_refused_total{target}`·`settlement_ops_intake_failed{target}`: payment가 ops-svc에 보낸 CS 건·운영 경보·감사 기록이 거절된 수(202 `accepted: false`·400·422)와 거절 3번 [가정]으로 영구 실패에 남은 행 수(2026-11-23 F-07-7 계획, 감독 결정) | 영구 실패 1 이상이면 SEV3 [가정]. 사람이 행(`failed_at`)과 로그 `ops_intake_refused`로 까닭을 보고 고친 뒤 다시 보낸다 |
| `settlement_pg_balance_diff_krw{pg, store}`: 있어야 할 잔액과 결제사가 보여 주는 잔액의 차이(§5.5, 추천 적용 2026-10-28, 기술 검토 중간-043) | 0이 아니면 CS 처리함 건, 1만 원 [가정]을 넘으면 SEV3 |
| `settlement_payout_account_change_total{result}`: 정산 계좌 변경 결과(`ACCEPTED`·`HOLDER_MISMATCH`·`AGENCY_FAILED`, 2026-11-23 F-07-7 계획, ADR-0370) | `HOLDER_MISMATCH`가 한 파트너에서 1시간에 3건 [가정] 이상이면 보안 이벤트로 본다(SEV3) |
| `settlement_payout_agency_sync_pending`: 결제사 수정 대기(`agency_sync_pending`)인 파트너 수(같은 계획) | 1 이상이 1영업일 [가정] 넘으면 SEV3 |

## 12. 예외 상황 대응표

| 상황 | 처리 |
| --- | --- |
| 이의 기간 중 회차 취소가 확정됨 | 판본을 1 올려 다시 계산하고 다시 알린다(옛 판은 SUPERSEDED, 이의 기간 2영업일 새로). 환급은 새 판의 '환급'에 든다. 배상은 정산서 줄이 아니라 PEAKET이 먼저 보낸 뒤 배상 미수금을 만들어 상계한다(추천 적용 2026-10-28, 기술 검토 중간-043) |
| 확정 뒤나 지급 요청 뒤 회차 취소가 확정됨 | 토스페이먼츠 예약지급이 REQUESTED면 취소하고, 포트원이면 실행에서 빼 HELD로 둔 뒤 다시 계산한다. 이미 IN_PROGRESS·COMPLETED인 지급 건이 있으면 다시 계산하지 않고, 환불을 미수금으로 잡는다(§7) |
| 대사 불일치가 남은 결제가 있는 회차 | 그 결제만 빼고 계산하고 뺀 결제를 정산서에 적는다. 풀리면 지급 전이면 조정 행, 지급 뒤면 다음 정산서의 조정이나 미수금으로 넣는다(§4.1) |
| 결제사 잔액 대사 차이 | CS 처리함 '결제사 잔액 대사 차이' 건을 만들고, 1만 원 [가정]을 넘으면 SEV3로 알린다. 끝수·정산 대기 시점 차이로 설명되면 건에 적고 닫는다(§5.5) |
| 지급 요청 오류(요청 전체 실패) | 멱등키를 바꾸지 않는다. CS 처리함에서 첫 오류 건의 원인을 보고, 그 건만 고쳐 같은 묶음을 다시 보낸다 |
| 지급 건 FAILED(은행 사정, 계좌 해지, 한도 초과) | 정산서를 FAILED로 두고, 실패 이유를 아래 세 갈래로 나눠 처리한다. 다시 요청하면 새 순번(그 정산서의 가장 큰 순번 + 1)의 `refPayoutId`를 쓴다(§5.2, 추천 적용 2026-10-28, 기술 검토 낮음-084) |
| 예약지급 날짜 오류(휴일·공휴일로 거절, 추천 적용 2026-10-28, 기술 검토 낮음-085) | 지급일을 다음 은행 영업일로 바꿔 한 번 다시 요청한다(요청 전체가 거절되어 지급 건이 생기지 않았고 원인이 날짜로 확인됐으므로, 날짜만 바꾼 새 요청으로 보고 새 멱등키를 쓴다). 그래도 오류면 CS 처리함 '지급 요청 오류'로 보내고 은행 영업일 달력을 고친다. 파트너에게 바뀐 지급일을 알린다(§5.1) |
| KYC 필요가 지급 요청 뒤에 생김 | REQUESTED면 취소하고 HELD로 둔다. 이미 IN_PROGRESS면 결과를 기다린다 |
| 웹훅 서명 불일치 | 버리고 보안 이벤트로 남긴다. 단건 조회로만 상태를 맞춘다 |
| 토스페이먼츠 지급 API 장애(응답 없음·시간 초과) | 같은 묶음·같은 멱등키로 지수 간격(1분 → 30분 상한 [가정])을 두고 지급일 전 영업일 22시 [가정]까지 다시 보낸다. 마감을 넘기면 그 묶음의 지급일을 다음 영업일로 미루고 파트너에게 알린다. 서킷 브레이커는 두지 않는다(§5.2, 추천 적용 2026-10-28, 기술 검토 낮음-084). 마감 뒤에는 자동으로 다시 보내지 않고, operator가 처음 요청이 들어가지 않았음을 확인한 뒤 새 지급일·새 키로 보낸다(ADR-0369 결정 7) |
| 포트원 실행을 잊음 | 지급일 15시에 경보를 낸다. 정산일을 다음 영업일로 바꿔 다시 실행한다 |
| 포트원 지급대행 계좌 잔액 부족(확인 요청 때 입력값이 합계보다 작거나 실행일 콘솔 잔액이 모자람) | 지급일을 다음 영업일로 미루고 파트너에게 알린다. 실행일에 모자라면 실행하지 않는다 |
| 지급과 이어지지 않는 포트원 출금(콘솔에서 아무 계좌로 보낸 출금 등, 추천 적용 2026-10-28, ADR-0108) | SEV2(보안)와 CS 처리함 건을 만든다. commander가 콘솔 입출금 내역으로 확인할 때까지 그날 남은 포트원 실행을 멈춘다. 정당한 출금이 아니면 보안 사고(RB-20)로 다룬다 |
| 콘솔에서 바뀐 포트원 파트너 정산 계좌 | 그 파트너의 포트원 결제분을 보류(`ACCOUNT_MISMATCH`)하고 그날 실행에서 뺀다. 파트너에게 SCR-020으로 계좌를 다시 내 달라고 알린다 |
| 포트원 정산 내역 금액이 PEAKET 정산서와 다름 | 그 정산서를 그날 실행에서 빼고 SEV2(보안)와 CS 처리함 건을 만든다 |
| operator 입력 잔액이 이체 원장 계산값과 다름 | 작은 값으로 잔액 부족을 판정하고 CS 처리함 건을 만든다 |
| 이체 원장 조회 실패·응답 형식 변경 | 1시간 [가정] 넘으면 SEV2로 알린다. 다시 돌 때까지 commander가 포트원 실행 전에 콘솔에서 그 묶음의 계좌와 출금을 맞추고 기록한다 |
| 지급 뒤 공연 중단으로 환불 | 환불액에서 수수료 몫과 그 부가세를 뺀 금액을 미수금으로 잡고, 같은 결제사 정산서 상계 → 보증 → 청구 순서로 돌려받는다(§7) |
| 결제사 전환으로 한 회차가 두 결제사에 나뉨 | 결제사별로 정산서를 둘 만든다. 상계는 같은 결제사 정산서 가운데 지급일이 먼저 오는 것부터 한다(배상 미리 지급의 미수금은 결제사와 무관하다, §7) |

**지급 건 FAILED의 세 갈래(추천 적용 2026-10-28, 기술 검토 낮음-084)**: 결제사는 한도 초과나 원천사(돈을 받는 은행) 점검 중이면 지급대행이 실패해 지급 건이 `FAILED`가 되고 `error` 칸에 이유를 준다고 안내한다. 셀러에게 일주일에 1천만 원 이상 보내려 하면 셀러가 `KYC_REQUIRED`가 되어 그동안 지급할 수 없다(토스페이먼츠 지급대행 안내, 2026-10-28 확인). 그래서 이유를 셋으로 나눈다. 결제사 오류 코드 하나하나를 세 갈래에 대는 표는 결제사 오류 코드 원문으로 wbs 7.2.3에서 채운다. 표에 없는 코드는 '보류' 갈래로 보내 사람이 원인을 본다. 포트원 결제분의 `FAILED`·`STOPPED`·`CANCELLED`(§5.3)도 같은 세 갈래로 나누되, 다시 지급은 콘솔 실행이라 operator가 한다.

| 갈래 | 예 | 처리 |
| --- | --- | --- |
| 계좌 문제 | 해지된 계좌, 없는 계좌, 예금주 불일치 | 파트너에게 정산 계좌 확인을 요청한다(계좌를 바꾸면 §6의 3영업일 보류). 확인되면 새 순번으로 다시 요청한다 |
| 점검·일시 오류 | 원천사 점검, 일시적인 은행 오류 | 자동으로 다시 요청한다. 새 순번으로 다음 영업일 예약지급을 건다(예약지급은 다음 날 09시 이후 영업일만 정할 수 있다). 같은 지급 건의 자동 재요청은 2번 [가정]까지이고, 넘으면 CS 처리함으로 보낸다 |
| 한도·KYC | 결제사·셀러 한도 초과, `KYC_REQUIRED` | 그 셀러의 토스페이먼츠 지급을 보류(§6 'KYC 필요')로 두고 CS 처리함에 올린다. `seller.changed` APPROVED와 셀러 조회로 풀린 것을 확인한 뒤 새 순번으로 다시 요청한다 |

## 13. 테스트 포인트

| ID | 시나리오 | 통과 기준 |
| --- | --- | --- |
| J-T1 | 정산서 계산 | 판매 3,000만 원, 환급 200만 원, 수수료율 10%에서 수수료 280만 원, 부가세 28만 원, 지급액 2,492만 원이 나온다. 지급 건 합계 = 지급액. 승인 2,800만 원과 승인 뒤 전액 취소된 결제 200만 원(부정 예매 취소 `FRAUD` 포함)으로 이루어진 회차도 판매 대금 3,000만 원·환급 200만 원으로 같은 값이 나오고, 원본 목록은 GROSS 합 3,000만 원·REFUND 합 200만 원이다. 승인된 적 없이 대사가 취소로 닫은 결제는 판매 대금·환급·원본 목록 어디에도 없다(추천 적용 2026-11-23, F-07-5 리뷰 RV-01). 연결: FR-062 |
| J-T2 | 이의 기간 | 2영업일 안에 이의를 내면 DISPUTED가 되고, 그 정산서만 묶음에서 빠진다. 같은 파트너의 다른 정산서는 지급된다 |
| J-T3 | 지급 묶음 2인 승인 | 요청자와 같은 사람이 승인하면 403이다. 승인 전에는 결제사에 요청이 나가지 않는다. 합계가 25억 원인 묶음(`int` 상한 약 21억 4,748만 원을 넘는다)도 승인 업무에 금액이 그대로 저장되고, 승인 화면·감사 로그·결제사 요청 합계가 같은 금액이다(추천 적용 2026-10-28, 기술 검토 높음-20). 연결: FR-062 |
| J-T4 | 토스페이먼츠 분할 | 25억 원 정산서는 10억 원 미만 3건으로 나눈다. 요청당 20건을 넘으면 요청을 나눈다 |
| J-T5 | 멱등 | 같은 지급 건을 다시 보내도 중복 지급이 없다. 오류 응답 뒤 자동 재시도가 멱등키를 바꾸지 않는다(시뮬레이터). 지급 API가 응답하지 않게 하면(시간 초과) 같은 멱등키로 지수 간격을 두고 다시 보내고, 409 `IDEMPOTENT_REQUEST_PROCESSING`이면 기다렸다가 다시 보낸다. 22시 [가정]를 넘기면 지급일이 다음 영업일로 미뤄지고 파트너 알림이 나간다(추천 적용 2026-10-28, 기술 검토 낮음-084) |
| J-T6 | 지급 웹훅 서명 | 서명 불일치는 버리고 보안 이벤트로 남긴다. 키 교체 중에는 서명 4개 중 하나가 맞으면 받는다. 받은 뒤에도 단건 조회로 확정한다 |
| J-T7 | KYC 보류 | 시뮬레이터 셀러가 KYC_REQUIRED면 토스페이먼츠 결제분만 HELD가 되고 CS 처리함 건이 생긴다. APPROVED 웹훅 뒤 다시 요청한다. 연결: FR-062 |
| J-T8 | 정산 계좌 변경 | 예금주가 다르면 거부하고 계좌를 남기지 않는다. 같으면 두 결제사 정보를 수정하고, 등록 이메일·전화로 알리고, 3영업일 지급을 보류한다. 표기 차이(추천 적용 2026-10-28, 기술 검토 낮음-086): 판매자 상호 '주식회사 피켓엔터'에 예금주 '㈜피켓엔터'·'피켓 엔터(주)'·'(주)피켓엔터'는 같다고 보고, 'PEAKET Co., Ltd.'와 'peaket'도 같다고 본다. '피켓엔터테인먼트'와 '피켓엔터', 영문 'PEAKET ENT'와 한글 '피켓엔터'는 다르다고 보고 거부하며 판매자 정보 확인 요청 경로를 안내한다 |
| J-T9 | 포트원 지급 | 수기 정산건 아이디 중복 생성이 없다. 지급일에 '포트원 일괄 지급 실행' 건이 생기고, 실행을 기록한 뒤 지급 내역 조회로 PAID가 된다 |
| J-T10 | 테넌트 격리 | 파트너 A가 B의 정산서 ID로 이의하면 없는 정산서 ID와 같은 404이고, B의 회차 정산서 목록을 부르면 없는 회차와 같은 200 빈 목록이다. 둘 다 `settlement_authz_denied` 보안 로그 한 줄을 남기고, 응답으로는 남의 정산서가 있는지 알 수 없다(정산서 한 장을 보는 파트너 경로는 계약에 없다, 추천 적용 2026-11-23, F-07-5 리뷰 RV-09) |
| J-T11 | 지급 뒤 환불 | J-T1의 정산서(수수료율 10%)를 지급한 뒤 토스페이먼츠 결제분 50만 원을 환불하면, 미수금은 50만 원 − 수수료 몫 5만 원 − 부가세 5천 원 = 44만 5천 원이다. 같은 50만 원을 계산 전에 환불했을 때의 지급액 차이(2,492만 원 → 2,447만 5천 원)와 같다. 미수금은 같은 파트너의 다음 토스페이먼츠 정산서에서 상계되고, 다음 포트원 정산서에서는 상계되지 않는다. 30일 안에 상계할 정산서가 없으면 보증 → 청구 순서로 간다. 시스템 잘못이 확인된 환불(POL-038 ①)은 미수금이 생기지 않는다(추천 적용 2026-10-28, 기술 검토 중간-043) |
| J-T12 | 0 이하 정산서 | 지급액이 70만 원인 정산서에 감액 조정(`AGREED_DEDUCTION`) 100만 원을 승인하면 지급액이 −30만 원이 되어 CARRIED_OVER가 되고, 지급 요청 없이 미수금 30만 원(`NEGATIVE_STATEMENT`)이 생긴다. 회차 취소의 배상금은 정산서 줄이 아니라 배상 미수금으로 생긴다 |
| J-T13 | 잔액 부족 `HELD`(2026-11-22, BAT-630) | ① 토스페이먼츠 `availableAmount`가 묶음 합계보다 작으면 묶음을 만들지 않고 그 정산서를 `HELD`·`BALANCE`로 저장한 뒤 409 `payout-balance-insufficient`다. ② 포트원 운영자 입력값이 작아도 같다. ③ 잔액 확인 증빙(`evidence.balanceConfirmed`)이 없으면 재확정 409 `payout-balance-unconfirmed`, 있으면 `CONFIRMED`다. ④ HELD 정산서는 다음 묶음에 들어가지 않고, 증빙으로 푼 것만 들어간다. ⑤ 잔액 원천이 실패하면 503 `pg-balance-unavailable`이고 정산서·묶음을 바꾸지 않는다. 포트원 묶음 확인 요청에 잔액 입력이 없으면 422다. 연결: FR-062, POL-039 |
| J-T14 | 민감 정보 | 계좌번호, 보안 키, JWE 원문이 로그·응답·분석 이벤트에 없다(정적 검사와 로그 표본 검사) |
| J-T15 | 지급 실패 | 은행 오류를 재현하는 계좌로 FAILED가 되면 정산서가 FAILED가 되고 CS 처리함 건이 생긴다. 새 `refPayoutId`로 다시 요청해 PAID가 된다. 세 갈래(추천 적용 2026-10-28, 기술 검토 낮음-084): 시뮬레이터에서 ① 계좌 해지 ② 원천사 점검 ③ `KYC_REQUIRED` 실패를 만든다. ①은 파트너 계좌 확인 요청이 가고 자동 재요청이 없다. ②는 새 순번(가장 큰 순번 + 1)으로 다음 영업일 예약지급이 자동으로 걸리고, 같은 건을 세 번째로 실패시키면 CS 처리함으로 간다. ③은 그 셀러의 토스페이먼츠 지급이 HELD가 된다. 금액이 같은 재요청은 새 2인 승인 없이 나가고 감사 로그에 옛 순번·새 순번이 남는다. 금액을 바꾼 재요청은 409 `payout-retry-approval-required`이고 지급 건이 생기지 않는다(다시 계산과 새 지급 묶음 승인으로 한다, 2026-11-23 ADR-0369 결정 8) |
| J-T16 | 늦은 지급 웹훅 | 서명은 맞고 `transmission-time`이 10분 전인 `payout.changed`를 보낸다. 이때 본문으로 상태를 바꾸지 않고, '늦은 웹훅' 보안 이벤트를 남긴 뒤 단건 조회 결과로만 확정한다. 같은 `eventId`를 새 전송 ID로 다시 보내면 처리하지 않는다(2026-11-23 토스 공개 문서에 맞춰 고침, settlement §8) |
| J-T17 | 예금주 조회 URL 가림 | 예금주 조회를 부른 뒤 트레이스·로그·OTel Collector 출력 어디에도 계좌번호가 없고 경로 템플릿만 남는다 |
| J-T18 | 상품 정산서 | 에스크로 구매 확정 전 주문, 받은 지 7일이 안 된 택배·현장 수령, 반품 요청 중인 항목은 빠진다. 부가 상품은 연결 회차가 끝난 다음 날 들어간다. 지급일은 계산일로부터 4영업일 뒤이고, 묶음은 상점별로 만든다. 연결: FR-062 |
| J-T19 | KYC 예고(2026-11-22, BAT-630) | ① `PARTIALLY_APPROVED` 셀러의 지급일 앞뒤 6일 토스 지급 합계가 1,000만 원이면 묶음 상세와 SCR-049에 예고가 나온다. ② 999만 원이거나 셀러가 `APPROVED`이거나 지급일이 창 밖이면 나오지 않는다. ③ `seller.changed` 웹훅이 `PARTIALLY_APPROVED`·`KYC_REQUIRED`·`APPROVED`를 그 상점 토스 셀러 상태(2026-11-23 F-07-6부터 `toss_seller.status`, 그 전에는 `seller_kyc.toss_seller_status`)에 반영한다. 지급 요청은 예고와 무관하게 같다. 연결: FR-062, settlement §6 |
| J-T20 | 포트원 출금 대사(추천 적용 2026-10-28, ADR-0108) | 시험 환경에서 ① 정상 일괄 지급 ② 지급 건과 금액이 다른 출금 ③ 다른 계좌로 간 지급 ④ 지급 건과 이어지지 않는 가상계좌 출금 ⑤ 지급 내역은 SUCCEEDED인데 출금이 없는 경우를 만든다. ①은 `MATCHED`이고 경보가 없다. ②③④는 다음 30분 동기화에서 SEV2(보안)와 CS 처리함 건이 하나씩 생기고, 그다음 동기화에서 같은 건이 다시 생기지 않는다. ④가 있는 날은 그날 남은 포트원 실행이 멈춘다. ⑤는 1시간 [가정] 뒤 `MISSING`과 건이 생긴다. 로그·트레이스에 계좌번호 전체와 예금주명이 0건이다 |
| J-T21 | 포트원 계좌 대조와 보류(추천 적용 2026-10-28, ADR-0108) | 시험 환경 콘솔에서 파트너 A의 정산 계좌를 바꾸고, B의 정산 내역 금액을 고친 뒤, 다음 날 A·B가 든 포트원 묶음의 실행 건을 만든다. 08시 대조에서 A에 SEV2와 CS 처리함 건이 생기고, A의 포트원 결제분 정산서가 HELD(`ACCOUNT_MISMATCH`)가 된다. 09시 실행 건에서 A와 B의 정산서가 빠지고 뺀 목록이 적힌다. A가 SCR-020으로 계좌를 다시 내 대조가 맞으면 3영업일 뒤 다음 묶음에 들어간다. A의 토스페이먼츠 결제분은 그대로 지급된다 |
| J-T22 | 포트원 잔액 대조와 대사 멈춤(추천 적용 2026-10-28, ADR-0108) | ① operator가 원장 계산값보다 큰 잔액을 적는다 ② 이체 원장 조회를 1시간 넘게 실패하게 한다 ③ 녹화한 원장 응답의 칸 이름을 바꿔 어댑터 계약 시험에 넣는다. ①은 원장 계산값으로 판정하고 CS 처리함 건이 생긴다. ②는 SEV2가 뜨고, 실행 건에 'commander 확인 필요'가 붙는다. ③은 계약 시험(payment P-T16)이 실패한다 |
| J-T26 | 정산 리포트·관람객 명단 내려받기(추천 적용 2026-10-28, 기술 검토 중간-005): ① 명단 내려받기를 사유 없이 부르고, 다시 사유를 넣어 부른다 ② 정산 데이터 50만 행 [가정]을 CSV·XLSX로 내려받는다 ③ 회차가 끝나고 1개월이 지난 회차의 명단을 부른다 ④ 명단 원천이 999건 페이지 뒤에 1,000건 페이지와 1건 페이지를 주거나(원천은 한 페이지에 요청한 `limit`보다 많이 주지 않는다), 0건 페이지와 다음 커서를 준다(보기와 내려받기, 추천 적용 2026-11-16, W7-audit A2-17, 문구는 리뷰 R3으로 고침) ⑤ 파트너 관리자가 명단 한 페이지를 본다. 접속기록 저장이 실패하는 때도 본다(추천 적용 2026-11-16, W7-audit A2-19) ⑥ 내려받기 도중 접속기록 저장이 실패한다(추천 적용 2026-11-16, W7-audit A2-19) | ① 사유가 없으면 거절되고, 사유를 넣으면 내려받은 건수와 함께 접속기록에 남는다(control-tower C-T19). ② 스트리밍으로 보내 내려받는 동안 서버 RSS 증가가 100MB 이하 [가정]이고 첫 바이트가 2초 [가정] 안에 온다. ③ 410과 보유 기간 끝 안내가 나온다. ④ 내려받기는 2,000건을 모두 싣고 원천이 `nextCursor` null을 줄 때만 멈춘다. 보기 응답의 `nextCursor`는 원천 값 그대로다(짧은 페이지에서도 null이 아니고, 정확히 `limit`건인 마지막 페이지에서는 null이다). 원천이 같은 커서를 되풀이하면 503이고 이력이 남지 않는다. ⑤ 보인 건수·행위자(계정 ID·역할)·파트너·회차·조건·접속지(요청의 클라이언트 IP)를 실은 `LIST` 사건 하나가 core Outbox(토픽 `audit.data-accessed`)에 쓰인다. 사건을 쓰지 못하거나 사건 칸이 빠지거나 접속지를 정하지 못하면 명단을 돌려주지 않는다(접속지는 리뷰 R2로 더함, 사건은 소유자 결정 2026-11-16 OPEN[43], ADR-0278). ops에 남는 모양과 보존 끝은 docs/features/control-tower.md C-T19가 본다. ⑥ 파일을 주지 않고 내려받기 이력도 남지 않는다(이력과 `DOWNLOAD` 사건이 한 트랜잭션). 연결: FR-027 |
| J-T23 | 다시 계산과 대사 미완 결제(추천 적용 2026-10-28, 기술 검토 중간-043) | ① NOTIFIED·DISPUTED·CONFIRMED 정산서마다 회차 취소를 확정한다 ② 토스페이먼츠 예약지급이 REQUESTED인 정산서와 IN_PROGRESS인 정산서에서 회차 취소를 확정한다 ③ 대사 불일치 결제 1건이 남은 회차를 계산한 뒤, 지급 전과 지급 뒤에 각각 불일치를 푼다. 결과: ① 판본 2인 새 판이 CALCULATED로 생기고 옛 판은 금액 그대로 SUPERSEDED가 되며, 새 판에 2영업일 이의 기간이 붙는다 ② REQUESTED는 예약 취소 → HELD → 새 판이고, IN_PROGRESS는 다시 계산하지 않고 환불이 미수금이 된다 ③ 그 결제만 빠진 정산서와 뺀 목록이 나오고, 풀린 뒤 지급 전이면 조정 행, 지급 뒤면 미수금이나 다음 정산서 조정이 생긴다 |
| J-T24 | 미수금 이동 기록과 되돌림(추천 적용 2026-10-28, 기술 검토 중간-043) | 미수금 100만 원을 정산서 A(30만 원)·B(70만 원)에서 나눠 상계하고, B의 지급을 실패시킨 뒤 다시 계산한다. 같은 미수금을 두 정산서가 동시에 상계하게 한다. 결과: 이동 기록이 A·B 두 행, 되돌림 한 행으로 남고, 남은 금액이 늘 '금액 − 이동 기록 합'과 같다(불변식). 동시 상계에서 합계가 미수금을 넘지 않는다. SCR-027 상계 내역이 이동 기록과 같다 |
| J-T25 | 지급대행 잔액 대사(추천 적용 2026-10-28, 기술 검토 중간-043) | 시뮬레이터에서 ① 승인·취소·수수료·지급이 장부와 맞는 상점 ② 결제사 쪽 잔액만 3만 원 적은 상점 ③ 끝수 차이 1원만 나는 상점을 둔 채 지급 묶음을 만들고 월말 대사를 돌린다. 결과: ①은 차이 0이고 건이 없다 ② CS 처리함 '결제사 잔액 대사 차이' 건과 SEV3가 생기고, 묶음은 멈추지 않는다 ③ 건이 생기고 '설명된 차이'로 닫을 수 있다. 정산 불변식 SQL(완료 지급 합 = 지급액, 한 정산서의 지급 건 합계 ≤ 그 판의 지급액, 미수금 남은 금액 = 금액 − 이동 기록 합 ≥ 0, 한 결제의 환급이 두 정산서에 없음, 판매 대금 = 대사 완료 승인 합)이 시험 데이터에서 위반 0건이다(docs/verification.md §2.5). 불변식 검사기(`services/invariant-checker`)의 M1~M5가 이 다섯이고, J-T24·J-T1의 금액으로 만든 시험 데이터에서 0건, 하나씩 깬 데이터에서 그 불변식만 위반이 나오는 것을 통합 시험으로 본다(추천 적용 2026-11-02) |
| J-T27 | 정산 화면의 역할(소유자 결정 2026-10-30, open-items 72번, 세부는 추천 적용 2026-10-30) | `cs_agent`·`cs_lead`로 정산서 목록·미수금 목록·지급 묶음 경로를 부르면 403이다. CS 처리함 목록에는 정산 건 가운데 '정산 이의'만 나오고, 그 건 상세에는 그 정산서의 금액 항목·상태·이의 내용만 있으며 결제사 내부 ID·결제사 오류 원문·정산 계좌가 0건이다. `cs_lead`는 그 건에서 기각과 수기 조정 요청을 할 수 있고, 이의 없는 조정은 승인 업무에서 정산서 ID로 요청한다. viewer·operator·commander의 응답에서 정산 계좌는 은행과 끝 4자리뿐이다. 연결: FR-062, docs/security/authz-matrix.md §4.1(AZ-T8) |
| J-T28 | 배상금 미리 지급의 미수금 생성·상계(추천 적용, 2026-11-20, BAT-425, ADR-0317, §7 '배상금 미리 지급의 첫 구현'): 결제사 둘에서 결제한 주문의 회차 취소를 확정하고 배상 송금을 `REQUESTED`·`PAID`·`FAILED`로 각각 만든 뒤, 같은 파트너의 다음 정산서 둘을 만든다. 같은 미수금을 두 정산서가 동시에 상계하게 한다 | `PAID`일 때만 `partner_receivable` 1행(`COMPENSATION_ADVANCE`·`pg NULL`·`remaining = amount`·`source_ref = compensation:{id}`)과 `receivable_id`가 생기고 `REQUESTED`·`FAILED`·`UNAVAILABLE`은 0행이다. 같은 `PAID`를 다시 받아도 1행이다. 지급 묶음 만들기에서 같은 파트너 정산서의 지급액에서 먼저 빠지고 `receivable_movement` `OFFSET` 1줄·`remaining` 갱신·정산서 `offsetAmount`가 맞으며, 결제사와 무관하게 상계한다. 같은 미수금을 두 정산서가 두 번 상계하지 않고(행 잠금), 남은 금액이 0이면 `CLOSED`이며 다음 묶음에서 다시 빼지 않는다. 배상금이 `REQUESTED`·`FAILED`면 미수금 0이고, 계좌 원문은 로그·DB에 0건이다. 연결: FR-056 |
| J-T29 | 계약 조건 변경의 2인 승인(2026-11-20, BAT-615, ADR-0320) | ① `POST /v1/ops/promoters`로 상호와 첫 계약(수수료율 875bp·보증 700bp·`PERFORMANCE_BOND`)을 넣으면 201이고, 목록·상세·계약 이력에 같은 값이 나온다. 이력은 기간 하나(상한 null, `approvalId` null)이고 `contractChangePending=false`다. 같은 `Idempotency-Key` 재요청은 같은 파트너 하나다. ② operator가 875→900bp·보증 700→650bp를 요청하면 202 `PENDING_APPROVAL`이고 `contractTerms.current`·`requested*`가 실린다. 요청자 본인 승인 403, `cs_lead` 승인 403, 재인증 없는 commander 403, `act=APPROVAL` 재인증을 마친 다른 commander는 200이다. core에 새 기간(시작=승인 시각, 옛 기간 끝=같은 시각)과 `promoter.commission_rate_bp=900`, `pendingContractApprovalId=null`이 남는다. ③ 반려하면 `REJECTED`이고 지금 계약·기간 수가 그대로이며 대기 표시가 지워진다. 곧바로 새 요청이 202다. 요청자 철회는 `WITHDRAWN`이고 새 요청이 가능하다. ④ 같은 파트너의 두 번째 요청은 409이고, 동시에 넣으면 하나만 202·다른 하나 409다(부분 유일 인덱스). 같은 승인을 동시에 두 commander가 하면 한 번만 적용된다. ⑤ 바꿀 칸 0개·지금과 같은 값·10,001bp·보증 −1·보증 종류 밖·사유 없음·2,001자·모르는 칸은 400/422이고 승인·계약 행이 0이다. ⑥ core 적용이 503/409이면 승인은 `FAILED`·감사 기록이고, 같은 승인 ID로 다시 승인하면 core가 한 번만 적용한다. ⑦ 계약 승인 상세는 요청자·commander만 200이고 `cs_lead`·`cs_agent`·다른 operator는 404다. ⑧ viewer는 목록·상세 403, CS는 읽기 200이지만 `payoutAccount=null`이고 응답에 계좌번호 전체·토스 셀러 ID·포트원 파트너 ID가 0건이며 `no-store`다. ⑨ 승인 상태·투표·감사가 한 트랜잭션이고 core의 기간·현재 값·대기 표시도 한 트랜잭션이다. 연결: FR-052, POL-038 ⑨, ASVS 2.3.3·2.3.4·8.2.2·8.2.3 |
| J-T30 | 판매 승인·상품 게시 때 수수료율 고정(2026-11-20, BAT-615, ADR-0320) | ① 계약 875bp인 파트너의 공연을 첫 승인하면 모든 회차 `event.commission_rate_bp=875`, `EventSaleConfig.commissionRateBp=875`, `event_sale_config.payload.commissionRateBp=875`, 대기열 `q:{event:E}:cfg`의 `config` JSON에도 875다. payment-svc는 `GET /internal/v1/events/{eventId}/commission-rate`로 같은 값을 읽어 중개수수료를 계산하고 503이 나지 않는다. ② 승인 뒤 계약을 900bp로 바꿔도 이미 승인된 회차·설정 사본은 875 그대로이고, 그 뒤 새 공연을 승인하면 900이다. ③ 재승인에서 회차 하나를 더하면 기존 회차는 875, 더한 회차는 그때의 900이다. ④ database 조립의 `COMMISSION_RATE_SOURCE`가 계약 표를 읽는다. 첫 게시 875bp, 같은 상품을 고쳐도 875, 900bp 계약 뒤 두 번째 상품은 900이다. 계약이 없으면 `rateBp`가 실패하고 1000bp로 대신하지 않는다. ⑤ 마이그레이션 뒤 기존 파트너마다 계약 한 기간(1000bp·1000bp·`DEPOSIT`)과 `promoter.commission_rate_bp=1000`이 있고 기간 겹침이 0이다. 새 파트너는 등록 값 그대로다. 계약 없는 파트너의 판매 승인은 수수료율을 비우고 정산은 503이다(임의 10% 없음). 연결: FR-052, FR-062, ASVS 2.3.3·2.3.4 |
| J-T32 | SCR-049 정산 지급 화면(2026-11-22, BAT-630, LCH-110, d5 §7.10) | ① 지급일 탭이 `GET /v1/ops/payout-batches`로 묶음 목록(지급일·결제사·상점·건수·합계·상태·승인 기한)을 보이고, `GET /v1/ops/settlements`·`GET /v1/ops/receivables`를 함께 읽는다. ② 상세가 `GET /v1/ops/payout-batches/{batchId}`로 묶인 정산서·지급 건·HELD 제외 목록·KYC 예고를 보이며 계좌는 은행·끝 4자리만이다. ③ viewer는 읽기, operator는 확인 요청·포트원 실행 기록, commander는 재인증 뒤 승인·반려하고 요청자 본인·viewer·CS는 승인·반려할 수 없다. ④ 디자인 보드는 `?state=` 미리보기에만 남는다. 연결: FR-062, ASVS 8.2.1·8.2.2·8.2.3, POL-038 ⑥ |
| J-T33 | 보증금·이행보증보험 징수(2026-11-22, BAT-630, LCH-110) | ① 미수금 발생 30일 뒤 계약 보증 비율(그 미수금 근거 정산서 판매 대금 × `guaranteeRateBp`)만큼 `GUARANTEE`로 충당하고 남은 금액·상태를 같은 트랜잭션에 쓴다. ② 30일 전이면 409 `guarantee-not-due`, 보증 한도를 다 쓰면 409 `guarantee-capacity-exhausted`이고 행은 그대로다. ③ commander가 재인증(`act=APPROVAL`)하고 `Idempotency-Key`가 필요하며, 같은 키 재요청은 같은 충당 한 건이다. ④ `DEPOSIT`·`PERFORMANCE_BOND` 둘 다 같은 규칙이다. 연결: FR-062, POL-039 ⑤, ASVS 2.3.3·2.3.4·8.2.1 |
| J-T34 | 토스페이먼츠 지급대행(2026-11-22, BAT-630, LCH-110, 실제 계약 운영 전) | ① 25억 원 정산서 지급액을 10억 원 미만 3건으로 나누고 요청당 20건까지 보낸다. ② 같은 지급 건 묶음은 같은 멱등키, 새 순번은 새 키를 쓴다. ③ 실패 코드를 계좌·일시·한도/KYC·모름으로 나눈다. ④ `payout.changed` 웹훅은 서명을 검증하고 본문을 믿지 않고 단건 조회로 확정하며, `seller.changed`가 KYC 상태를 바꾼다. 실제 JWE 봉인·HTTP·라이브 키는 운영 전이고, 설정이 없으면 503 `payout-gateway-unavailable`이다. 연결: FR-062, settlement §5.2·§8, J-T4·J-T5·J-T6·J-T7 |
| J-T31 | 지급 묶음 승인 ID 대조(2026-11-22, BAT-625, W12-mesh RV-01, 보안 높음, ADR-0345) | ① `approveBatch`가 ops-svc 지급 승인 기록(`GET /internal/v1/payout-approvals/{approvalId}`)의 종류 `PAYOUT_BATCH`, 대상 `batchId`·`targetRef`, 결제사·상점·지급일, 금액, 통화 `KRW`, 정산서 건수, 상태 `EXECUTING`·`APPROVED`, 2인 승인(요청자≠승인자, `requiredApprovals=2`), 승인 시각을 배치와 대조해 맞을 때만 `APPROVED`로 바꾼다. ② 없는 승인 ID·다른 배치·금액·통화·건수·결제사·상점·지급일 불일치는 4xx이고 `payout_batch` 상태를 바꾸지 않는다. ③ 정족수 미달(승인자 없음·요청자=승인자·`requiredApprovals≠2`·승인 시각 없음)도 4xx다. ④ ops-svc가 5xx·시간 초과·연결 실패·응답 모양 위반이면 503이고 아무것도 바꾸지 않는다. ⑤ 같은 승인 ID 재요청은 처음 결과와 같고 ops를 다시 부르지 않으며, 같은 승인 ID를 다른 배치에 쓰거나 이미 다른 승인으로 처리된 배치에 새 승인 ID를 쓰면 4xx다. ⑥ 성공·거절마다 `payout_batch_audit`에 배치·승인 ID·요청자·승인자·금액·통화·시각·사유를 남기고, 서비스 로그에 `payout_batch_approved`·`payout_batch_approval_rejected`를 남긴다. ⑦ 내부 경로는 없는 승인에 404, 늘 `no-store`이고 사유 글·계좌·내부 토큰을 싣지 않는다. 연결: FR-062, POL-038, ASVS 2.3.3·2.3.4·8.2.1·16.2.1·16.3.3·16.5.3 |
| J-T35 | 정산서 통지·이의·확정(2026-11-23, F-07-5, LCH-100, ADR-0368, §4.2) | ① 회차·상품 정산서를 계산하면 한 트랜잭션에 정산서 `NOTIFIED`, 감사 `CALCULATED→NOTIFIED` 한 줄, `trade.settlements` `STATEMENT_NOTIFIED`(키 = 파트너 ID, 판매 대금·환급·중개수수료가 정산서와 같고 판본 1·옛 판 null) 한 건이 남는다. KYC 전이거나 지급액이 0인 정산서도 `NOTIFIED`이고, 결제가 없는 결제사·상점은 정산서와 사건이 0건이다. ② 이의는 `NOTIFIED`이고 기한 전일 때만 받는다. 기한 1밀리초 전은 202, 기한 시각은 409 `settlement-dispute-window-closed`, `HELD`·`CONFIRMED`·`DISPUTED`는 409다. 사유 코드 다섯 밖은 400, 설명 2,000자는 받고 2,001자는 400, `OTHER`에 빈 설명은 422다. 받으면 이의 행·`DISPUTED`·감사·`STATEMENT_DISPUTED`가 한 트랜잭션에 남고, 그 정산서만 지급 묶음에서 빠진다(J-T2). ③ 이의를 받으면 ops-svc CS 처리함 `STATEMENT_DISPUTE` 건 하나가 열린다(대상 = 정산서 ID). ops가 503이어도 이의는 202로 남고, 다음 30분 점검이 건을 연 뒤 `case_requested_at`이 채워진다. 같은 이의를 두 번 보내도 건은 하나다. ④ 기각은 `cs_lead`만 하고(`cs_agent`·viewer·operator·commander는 403), 사유가 비거나 2,001자면 400, `DISPUTED`가 아니면 409다. 기각하면 이의가 `DISMISSED`·사유·처리자로 닫히고 정산서가 `NOTIFIED`, 기한은 처리 시각 + 1영업일, `STATEMENT_NOTIFIED`가 판본 그대로 다시 나간다. 이의 결과를 `ADJUSTED`로 바로 적는 내부 경로는 없다(옛 `POST /internal/v1/settlements/statements/{statementId}/disputes/{disputeId}/resolution`은 404). ⑤ 자동 확정은 기한이 지난 `NOTIFIED`만 `CONFIRMED`·`STATEMENT_CONFIRMED`로 바꾸고 `DISPUTED`·`HELD`·기한 전 `NOTIFIED`는 그대로 둔다. 지급액 0이면 `CARRIED_OVER`·`STATEMENT_CARRIED_OVER`이고 미수금이 없다. ⑥ 이의와 자동 확정을 같은 정산서에 겹쳐 부르면 둘 중 하나만 이긴다. 이의가 이기면 `DISPUTED`이고 확정 0건, 확정이 이기면 `CONFIRMED`이고 이의는 409이며 이의 행·CS 건이 남지 않는다. ⑦ 기한은 KST 공휴일 달력으로 센다. 금요일 06:00 KST 통지의 기한은 화요일 06:00 KST이고, 그 월요일이 공휴일 파일에 있으면 수요일 06:00 KST다. 토요일 08:00 KST에 기각하면 기한은 월요일 08:00 KST다. ⑧ 상품 정산서 일꾼은 주의 첫 영업일 06시(KST)에 지난주 월~일 상품 정산서를 계산·통지하고, 같은 날 다시 돌아도 같은 주를 두 번 만들지 않는다. 월요일이 공휴일이면 화요일에 돈다. ⑨ 판매 중지·KYC·계좌 변경·계좌 불일치로 확정 정산서가 모두 빠진 지급 묶음 요청은 409이고, 그 정산서들은 `HELD`·그 사유로 저장된다(BAT-625 RV-04). ⑩ 기각 응답에는 정산서 ID·종류·회차·기간·금액 항목·상태·이의 기한만 있고 `pg`·`pgStore`·`payoutBankCode`·`payoutAccountLast4`·`payoutBatchId`·`excludedPayments`는 없다(리뷰 RV-03). ⑪ 이의를 커밋하고 CS 건을 연 뒤 `case_requested_at` 쓰기가 실패해도 이의 응답은 202이고 정산서는 `DISPUTED`이며, 다음 점검에서 그 이의를 다시 보내 표시가 채워지고 ops 건은 하나다. 다시 보내기 중 한 건의 표시 쓰기가 실패해도 같은 점검의 나머지 이의는 보낸다(리뷰 RV-05). 연결: FR-062, POL-039, ASVS 2.3.1·2.3.4 |
| J-T36 | 정산서 수기 조정의 2인 승인(2026-11-23, F-07-5, LCH-100, ADR-0368, §4.3) | ① `cs_lead`가 조정을 요청하면 202이고 승인 업무(`SETTLEMENT_ADJUSTMENT`, 대상 = 정산서 ID, 금액·사유 코드)와 payment `statement_adjustment` `PENDING` 한 행이 생긴다. `cs_agent`·viewer·operator·commander의 요청은 403이고 두 행 모두 0이다. 같은 `Idempotency-Key` 재요청은 같은 승인 업무 하나다. ② 사유 코드 8종 밖은 400이다. 이의 코드 다섯은 그 정산서에 같은 코드의 열린 이의가 있을 때만 받고, 이의가 없거나 코드가 다르면 422다. `OTHER`·`LEDGER_ERROR`·`CONTRACT_CORRECTION`·`AGREED_DEDUCTION`에 근거 메모가 없거나 2,001자면 422, 이의 없는 코드에 이의 ID를 붙이면 422, 금액 0은 422다. 이의 없는 세 코드를 `DISPUTED` 정산서에 요청하면 422이고, `NOTIFIED`에서 요청한 뒤 적용 전에 이의가 들어오면 적용은 409이며 조정 행은 `PENDING`·정산서는 `DISPUTED` 그대로다. ③ `SCHEDULED`·`PAID`·`FAILED`·`CARRIED_OVER`·`SUPERSEDED`·`HELD` 정산서는 요청도 적용도 409 `settlement-adjustment-not-allowed`이고, 적용 전 조정이 있는 정산서의 두 번째 요청은 409 `settlement-adjustment-pending`이다. ④ 요청자 본인·`cs_lead`·재인증 없는 commander의 승인은 403이고, 다른 commander가 `act=APPROVAL` 재인증 뒤 승인해야 적용된다. payment는 ops 승인 기록을 대조해 종류·대상·금액·사유 코드가 다르거나 요청자=승인자·정족수 미달·승인 전이면 409이고 정산서·조정 행이 그대로다. ops가 503·시간 초과면 503이고 그대로다. ⑤ 적용하면 한 트랜잭션에 조정 행 `APPLIED`, 정산서 조정 합계·지급액(계산 칸은 그대로), 감사, `STATEMENT_NOTIFIED`가 남는다. 이의 인정이면 그 이의가 `ADJUSTED`로 닫히고, `DISPUTED`·`CONFIRMED`였던 정산서는 `NOTIFIED`·기한 적용 시각 + 1영업일이다. 같은 승인 ID를 다시 적용해도 조정 합계는 한 번만 바뀐다. 반려하면 조정 행이 `VOID`이고 이의는 열린 채 남는다. ⑥ 조정 적용과 지급 묶음 만들기를 같은 `CONFIRMED` 정산서에 겹쳐 부르면 하나만 이긴다. 묶음이 먼저면 정산서가 그 묶음에 붙어 있어(`payout_batch_id`, 상태는 `CONFIRMED`) 적용은 409이고 조정 행은 `PENDING` 그대로다(2026-11-23 F-07-6 시험 리뷰 E-01로 문구 고침). 조정이 먼저면 정산서가 `NOTIFIED`라 그 묶음에 들지 않는다. ⑦ J-T12처럼 지급액이 0 아래가 된 정산서는 1영업일 뒤 자동 확정 때 `CARRIED_OVER`·`STATEMENT_CARRIED_OVER`가 되고, 같은 트랜잭션에 그 결제사의 미수금 `NEGATIVE_STATEMENT` 한 행(금액 = 지급액의 절댓값)과 `RECEIVABLE_OPENED`가 남는다. 같은 정산서를 다시 확정해도 미수금은 한 행이다. ⑧ 조정을 적용한 정산서의 지급액은 계산 때 지급액 + 조정 합계와 같다. 지급을 늘리는 조정(+)은 미수금을 만들지 않는다(리뷰 RV-02). ⑨ payment가 적용을 커밋한 뒤 ops가 응답을 받지 못해 승인 업무가 `FAILED`이면, 그 승인을 반려해도 `REJECTED`가 되지 않고 `DONE`으로 맞춰지며 반려 요청은 409다. 그 승인을 요청자가 아닌 commander가 재인증 뒤 다시 승인하면 투표를 더 쓰지 않고 `DONE`이며 조정 합계는 한 번만 바뀐다. payment가 답하지 않을 때의 반려는 503이고 승인 업무는 `FAILED` 그대로다(리뷰 RV-04). 연결: FR-062, POL-038 ⑦, POL-039, ASVS 2.3.3·2.3.4·8.2.1 |
| J-T37 | 토스 지급대행 전송과 셀러 등록(2026-11-23, F-07-6, LCH-110, ADR-0369) | ① 지급 요청·셀러 등록 본문은 JWE compact(`alg=dir`, `enc=A256GCM`, 사용자 머리 `iat`·`nonce`)이고 그 상점 보안 키로 풀린다. 같은 본문을 두 번 봉인하면 `nonce`와 IV(암호화마다 새로 뽑는 값)가 다르다. 응답의 `alg`·`enc`가 다르거나 복호가 실패하면 그 응답을 쓰지 않고 보안 로그를 남긴다. ② 셀러 등록은 일반·에스크로 두 상점에 한 번씩 나가고 상점마다 `toss_seller` 한 행이 남는다. 계좌번호 원문은 DB·로그·응답에 0건이고 응답은 은행·끝 4자리와 상점별 셀러 상태다. 같은 요청을 다시 보내면 등록 요청이 더 나가지 않고 행도 그대로다. 한 상점만 실패하면 성공한 행은 남고, 다시 부르면 실패한 상점만 나간다. ③ 셀러 상태는 단건 조회 결과로만 바뀐다. 웹훅 본문이 `APPROVED`여도 조회가 `KYC_REQUIRED`면 `KYC_REQUIRED`다. ④ 토스 정산서는 그 상점 셀러가 없거나 `APPROVAL_REQUIRED`·`PENDING`·`REJECTED`·`KYC_REQUIRED`면 지급 묶음에서 `HELD`·`KYC`이고, 다른 상점의 셀러 상태와 포트원 정산서에는 영향이 없다. `PARTIALLY_APPROVED`·`APPROVED`면 묶인다. ⑤ 한 상점의 시크릿 키나 보안 키 하나만 있거나 보안 키가 64자 hex가 아니면 시작하지 않는다. 두 상점 모두 설정이 없으면 지급 실행·셀러 등록은 503 `payout-gateway-unavailable`이고 `payout.changed`·`seller.changed` 웹훅은 400이며 결제 웹훅 처리로 넘어가지 않는다. ⑥ 설정이 있으면 `start.ts` 조립이 실제 전송·지급 어댑터·잔액 원천·웹훅 수신기를 쓴다(시험 조립과 따로 띄워 본다). ⑦ 공개 안내 모양으로 만든 대역 서버에 대해 경로, Basic 인증, `Idempotency-Key`, `Content-Type: text/plain`, 복호한 본문의 칸이 맞는다. 암호화한 요청(지급 요청·셀러 등록)에는 `TossPayments-api-security-mode: ENCRYPTION`이 있고, 지급 취소는 본문이 없고 암호화하지 않으며 그 머리도 없다. 지급 요청의 건마다 `transactionDescription`이 1~7자다(토스 공개 문서 확인 2026-11-23, settlement §5.2·§8). 연결: FR-062, settlement §3·§8, ASVS 11.2.1·11.3.1·11.3.3·16.2.5 |
| J-T38 | 토스 지급 묶음 자동 만들기, 실행 결과와 지급 사건(2026-11-23, F-07-6, LCH-110, ADR-0369) | ① 실행이 접수되면 지급 건마다 결제사 지급 ID가 저장되고, 조각이 모두 접수된 정산서만 `SCHEDULED`와 `PAYOUT_SCHEDULED`(금액 = 지급액)가 한 트랜잭션에 남는다. 지급 건 21개 묶음에서 둘째 요청만 응답이 없으면 다음 전송은 둘째 요청 하나(같은 키)뿐이다. ② 25억 원 정산서의 조각 3건 가운데 2건만 `COMPLETED`면 정산서는 `SCHEDULED` 그대로이고, 3건이 모두 끝나면 `PAID`와 `PAYOUT_COMPLETED` 한 건이며 묶음이 `COMPLETED`다. 한 건이 `FAILED`면 정산서 `FAILED`와 `PAYOUT_FAILED`(금액 = 그 지급 건)이고 묶음이 `PARTIAL_FAILED`다. 같은 결과를 두 번 반영해도 상태와 사건은 한 번만 바뀐다. ③ 오류 응답이면 CS 처리함 `PAYOUT_ERROR` 한 건이 생기고 묶음은 `APPROVED`이며, 같은 묶음을 다시 실행하면 같은 키다. 예약 날짜 오류면 지급일이 다음 은행 영업일로 바뀐 새 키로 한 번 자동으로 다시 나가고, 또 날짜 오류면 `PAYOUT_ERROR`다. ④ 요청 직전에 지급 가능 잔액에서 이 묶음 밖의 끝나지 않은 토스 예약지급 합을 뺀 값이 보낼 금액보다 1원 적으면 보내지 않고 `PAYOUT_DELAYED` 한 건이 생기며, 같으면 보낸다. 묶음을 만들 때도 끝나지 않은 예약지급 합을 묶음 합계에 더해 견준다. ⑤ 묶음 때 보류된 정산서마다 `PAYOUT_HELD`, 상계로 남은 금액이 0이 된 미수금마다 `RECEIVABLE_CLOSED`가 그 트랜잭션에 남는다. ⑥ CS 건 요청은 원인이 된 쓰기와 같은 트랜잭션의 `settlement_case_request`에 남는다. ops-svc가 503이어도 다음 30분 점검이 보낸 뒤 보낸 시각이 채워지고, 같은 사건 키로 건은 하나다. ⑦ `settlement_payout_failed_total{pg,reason}`·`settlement_webhook_signature_invalid_total`·`settlement_seller_kyc_required{pg}`·`settlement_pg_balance_diff_krw{pg,store}`가 그 사건마다 바뀐다. ⑧ 지급일 다음 영업일 12:00 KST가 되도록 끝나지 않은 토스 지급 건은 단건 조회로 확인해 반영하고(11:59:59.999에는 조회하지 않는다), 조회 뒤에도 끝나지 않았으면 `PAYOUT_DELAYED` 한 건과 `settlement_payout_overdue_total{pg}` 1이 남는다. ⑨ 지급일 전 영업일 09:00 KST에 정산 일꾼이 다음 은행 영업일 지급분 토스 확정 정산서를 결제 상점마다 `PREPARED` 묶음 하나로 만든다(08:59:59.999에는 만들지 않고, 같은 날 다시 돌아도 상점·지급일마다 하나, 확정 정산서가 없는 상점과 포트원은 0). 그때 보류는 `HELD`·사유와 `PAYOUT_HELD`로 남고, 정산서의 `payout_batch_id`와 미수금 이동은 0건이며, 묶음의 합계·건수는 operator 요청 때 계산과 같은 값이다. operator가 그 결제사·상점·지급일로 확인 요청을 하면 같은 묶음 ID가 그때의 확정 정산서(09시 뒤에 확정된 것 포함)로 묶이고 상계가 한 번 쓰인 뒤 `PENDING_APPROVAL`이 된다. 요청 두 번이 겹쳐도 승인 대기 묶음은 하나다. core나 잔액 원천이 503이면 다음 30분 점검이 다시 하고, 세 번째 실패에 `PAYOUT_DELAYED` 한 건이 생긴다. 연결: FR-062, settlement §5.1·§5.2·§11·§12, ASVS 2.3.3·2.3.4·16.3.4 |
| J-T39 | 지급대행 등록과 판매 승인 조건(2026-11-23, F-07-7, LCH-120, ADR-0370 결정 1~4) | ① 포트원 플랫폼·토스 지급대행이 켜진 조립에서 판매 승인 요청을 하면 예금주 조회 → 포트원 파트너 등록 → 토스 두 상점 셀러 등록 차례로 한 번씩 나가고, payment에는 은행·끝 4자리·`portone_partner` 한 행·`toss_seller` 두 행만 남는다. 계좌번호 원문은 core·payment의 DB·로그·트레이스·응답·예외 메시지에 0건이고, 예금주 조회 트레이스는 경로 템플릿뿐이다. ② 예금주가 판매자 상호·대표자와 다르면 결제사 호출 0번·422 `payout-account-holder-mismatch`이고 공연은 `SUBMITTED`가 되지 않으며 등록 행이 0이다. ③ 포트원 파트너 등록은 성공하고 토스 일반 상점만 실패하면 502이고 포트원·에스크로 결과는 남는다. 같은 요청을 다시 하면 일반 상점 등록만 나간다. ④ 예금주 조회가 시간 초과·5xx면 503 `payout-holder-lookup-unavailable`이고 아무것도 남지 않는다. ⑤ 판매 승인은 켜진 결제사의 조건(예금주 일치, 포트원 파트너 등록, 일반 상점 셀러 `PARTIALLY_APPROVED`·`APPROVED`)이 모두 참일 때만 200이다. 셀러가 `APPROVAL_REQUIRED`·`PENDING`·`KYC_REQUIRED`·`REJECTED`이거나 없으면 409 `sale-review-payout-registration-incomplete`이고 공연 상태·판매 열기·사본이 그대로다. 둘 다 꺼진 조립은 지금처럼 승인되고 확인 패널이 "연동 전"이다. 토스만 켜진 조립에서 포트원 조건은 보지 않는다. ⑥ 등록이 있던 결제사가 지금 꺼져 있으면 건너뛰지 않고 503이다. ⑦ 승인이 성공하면 payment `seller_kyc`가 `VERIFIED`·상호·대표자·확인 시각으로 한 번 쓰이고, payment가 503·시간 초과면 승인은 503이고 공연은 `SUBMITTED` 그대로다. ⑧ 관제 판매 승인 상세·파트너사 상세의 `payoutAccount`·`pgRegistration`이 payment 등록 읽기와 같고(은행·끝 4자리·상점별 셀러 상태·포트원 등록 여부, 셀러 ID·파트너 ID 원문 0건), CS 두 역할에게는 `payoutAccount`가 null이다. 연결: FR-052, FR-062, POL-039 ①, settlement §3, transfer-refund §2.1 확인 항목 5, ASVS 2.2.3·16.2.5·16.5.3 |
| J-T40 | 정산 계좌 변경 서버 경계와 예약지급 취소(2026-11-23, F-07-7, LCH-120, ADR-0370 결정 5·6) | ① 재인증 토큰 없음·만료·`act`가 `PAYOUT_ACCOUNT`가 아님·`factors`에 passkey 없음·같은 jti 두 번째는 403 `reauth-required`이고 결제사 호출·행 0이다(I-T53 ②③). `partner_member`는 403, If-Match 없음 428, 판 다름 412다. 본문의 모르는 칸·은행 코드 밖·계좌번호 숫자 5자리와 21자리는 400이고, 6자리·20자리는 받는다. ② 예금주가 다르면 422이고 `payout_account`는 바뀌지 않으며(은행·끝 4자리·판 그대로) `payout_account_change`에 `HOLDER_MISMATCH` 한 행이 남는다. ③ 같으면 토스 두 상점 셀러 수정·포트원 파트너 수정이 한 번씩 나가고, 200 응답과 `GET /v1/partner/payout-account`가 새 은행·끝 4자리·`holderVerified` true·판 + 1·보류 끝(금요일 10:00 KST 변경이면 다음 주 수요일 10:00 KST)을 같게 준다. ④ 한 결제사 수정만 실패하면 502이고 새 은행·끝 4자리·보류와 `agencySyncPending` true가 저장된다. 이 표시가 있는 파트너의 정산서는 보류가 끝난 뒤에도 지급 묶음에서 `HELD`·`ACCOUNT_CHANGE`이고, 다음 변경이 모두 성공하면 표시가 지워진다. ⑤ 보류 기간 안에 지급일이 오는 토스 예약지급이 REQUESTED면 취소 요청이 나가고 지급 건 `CANCELED`·정산서 `HELD`·`ACCOUNT_CHANGE`·`PAYOUT_HELD` 한 건이 한 트랜잭션에 남는다. 보류 끝 다음 날이 지급일인 예약지급은 그대로다. 조각 하나가 IN_PROGRESS면 취소 0번이다. ⑥ 셀러 단건 조회가 `KYC_REQUIRED`면 그 셀러·상점의 REQUESTED 예약지급이 같은 방식으로 취소되고 사유는 `KYC`이며, 다른 상점·포트원 정산서는 그대로다. 취소 응답이 실패면 지급 건·정산서가 그대로다. ⑦ 성공·거부·실패마다 `payout_account_change` 행이 같은 트랜잭션에 남고, ops-svc 감사 받기가 503이어도 다음 30분 점검이 보낸 뒤 보낸 시각이 채워지며, ops-svc가 `PAYOUT_ACCOUNT_CHANGED`(파트너·재인증 결과·예금주 일치·은행·끝 4자리·결과)를 받고 그 밖의 칸(계좌번호·예금주명)은 400으로 받지 않는다. 연결: FR-062, POL-020, POL-039, settlement §6·§8·§12, I-T53, J-T8, ASVS 2.1.3·3.3.4·3.5.2·15.3.3·16.3.1·16.3.3 |
| J-T41 | 포트원 결제분 지급 실행(2026-11-23, F-07-7, LCH-120, ADR-0370 결정 7) | ① 승인된 포트원 묶음을 실행하면 정산서마다 수기 정산건 요청 하나(아이디 = 정산서 ID, 금액 = 지급액, 정산일 = 지급일)와 지급 건 한 행·정산서 `SCHEDULED`·`PAYOUT_SCHEDULED`가 한 트랜잭션에 남는다. 같은 묶음을 다시 실행하면 수기 정산건 요청이 더 나가지 않고(같은 아이디는 조회로 확인) 행·사건이 늘지 않는다. ② 지급일 08:59:59.999 KST에는 실행 건이 없고 09:00 KST에 `PORTONE_PAYOUT_EXECUTION` 한 건(대상 = 묶음 ID)이 생긴다. 그때 정산 계좌 변경 보류·결제사 수정 대기·판매 중지인 정산서는 `HELD`·그 사유가 되고 실행 건의 뺀 목록에 실린다. 같은 날 다시 돌아도 건은 하나다. ③ 일괄 지급 ID를 적은 뒤 30분 동기화가 지급 내역 `SUCCEEDED`를 읽으면 지급 건 `COMPLETED`·정산서 `PAID`·`PAYOUT_COMPLETED` 한 건이고, `FAILED`·`STOPPED`·`CANCELLED`면 지급 건 `FAILED`·정산서 `FAILED`·`PAYOUT_FAILED`·CS `PAYOUT_FAILED` 한 건이며 자동 재요청은 0번이다. 같은 지급 내역을 두 번 읽어도 상태·사건·건은 한 번만 바뀐다. ④ 포트원 플랫폼이 꺼진 조립에서는 실행이 지금처럼 일괄 지급 기록만 받고 수기 정산건 호출이 0번이다. 연결: FR-062, settlement §5.3, J-T9 |
| J-T42 | SCR-020 정산 계좌와 SCR-027 정산서 탭(2026-11-23, F-07-7, LCH-120, ADR-0370 결정 9, d5 §6.1·§6.10. 내 계정 패스키 줄은 감독 결정으로 동결) | ① '정산 계좌'가 `GET /v1/partner/payout-account`로 은행 이름·끝 4자리·예금주 확인·보류 끝을 보이고, [계좌 바꾸기] → 비밀번호·인증 앱 코드 → 패스키 확인 → 계좌 입력 → `PUT`(받은 `ETag`를 If-Match로, 재인증 토큰은 `X-Reauth-Token` 머리로만) → "변경했습니다. {날짜}까지 지급이 보류됩니다" 차례로 실제 API를 부른다. 422면 "예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다"와 판매자 정보 확인 요청 안내, 412면 다시 읽기 안내, 403 `reauth-required`면 재인증부터 다시, 502면 결제사 수정 대기 안내가 나오고 입력한 계좌번호는 화면 상태·저장소·주소에 남지 않는다. 실무자에게는 [계좌 바꾸기]가 비활성과 이유 글이다. ② SCR-027 '정산서' 탭이 회차의 정산서를 결제사별로 보이고(금액 항목·상태·이의 기한·지급 예정일·보류 사유·KYC 예고), 파트너 관리자는 이의 제기 대화상자로 `POST …/disputes`를 부르며 409 기간 끝·400·422 문구를 보인다. 실무자는 이의 제기가 비활성이다. ③ 실제 화면에는 목업 값이 0건이고 디자인 보드는 `?state=` 미리보기에만 남는다. 계좌는 은행·끝 4자리만 보인다. 연결: FR-062, POL-020, POL-039, settlement §6·§9, d5 §6.1·§6.10, ASVS 3.3.4·14.2.6 |

## 14. 미결정·한계

- **계약 때 확인할 것**: PEAKET 몫을 받는 방식, KYC 보완 요청·승인 보류 때의 기간(서류가 갖춰진 심사는 2영업일 안이라고 공개 안내한다, 2026-10-14 확인), 지급대행 이용료의 실제 계약 조건(토스페이먼츠 공개 안내: 월 고정 300,000원(부가세 별도), 월 1,000건 지급까지는 추가 요금 없음, 넘으면 건당 100원, 첫 셀러 지급이 생긴 달부터는 지급이 없어도 매월 내고, 다음 달 초 정산대금에서 뺀다. 2026-10-14 확인. 결제 상점이 둘일 때 상점마다 붙는지와 포트원 이용료는 계약 때 확인한다), 토스페이먼츠 두 상점(일반·에스크로)의 셀러 등록·잔액·KYC·지급대행 이용료가 상점마다 따로인지(추정: 따로), 포트원이 지급 생성 API를 주는지, 포트원 지급대행이 되는 하위 결제사 범위, 결제사 정산 주기(이용료 밖의 항목은 공개 문서에 없다). 포트폴리오 기간에는 라이브 지급을 하지 않으므로 이용료는 생기지 않는다(§8, 추천 적용 2026-10-14, ADR-0062).
- **지급일과 이의 기간**: 5영업일과 2영업일은 추천 적용(2026-10-13)으로 정한 값이다. 결제사 정산 주기가 더 길면 지급일을 늦춘다.
- **첫 큰 지급**: 주 1천만 원 이상 첫 지급은 KYC 때문에 늦어질 수 있다. KYC는 미리 받을 수 없다. 추정(2026-10-14)으로는 약 5영업일 늦어진다(§6).
- **지급 뒤 손실**: 지급 뒤 환불과 카드 이의제기는 PEAKET이 먼저 부담한다. 상계·보증·청구로도 돌려받지 못하면 손실이 된다.
- **세무**: 중개수수료 세금계산서 발행과 부가가치세 처리는 검토하지 않았다. §4.1의 부가세 항목은 일반 과세를 가정한 계산식이다. 지급 뒤 환불의 미수금에서 수수료 몫을 빼면(§7) 처음 발급한 중개수수료 세금계산서의 공급가액이 줄어든다. 부가가치세법 시행령 제70조 제1항 제3호는 이렇게 공급가액에서 차감되는 금액이 생기면, 증감 사유가 생긴 날을 작성일로 적고 음(陰)의 표시를 한 수정세금계산서를 발급할 수 있게 한다(2026-02-27 시행본, 2026-10-28 국가법령정보센터 원문 확인). 그래서 돌려준 수수료 몫마다 수정세금계산서를 발급하는 것으로 설계한다. 발급 단위(환불마다·정산서마다)와 세금계산서 발행 방식은 세무 검토 때 정한다(추천 적용 2026-10-28, 기술 검토 중간-043).
- **결제사 사이 상계를 막은 대가(추천 적용 2026-10-28, 기술 검토 중간-043)**: 결제사에서 빠진 돈의 미수금은 같은 결제사 정산서에서만 상계하므로(§5.5·§7), 그 결제사의 다음 정산서가 없으면 보증·청구로 넘어가 회수가 늦어진다. PEAKET 몫을 받는 방식과 결제사 사이로 옮기는 방식이 계약으로 정해지면 결제사 사이 상계를 다시 연다. 포트원 하위 결제사 수수료를 건별로 받는 방법도 그때 확인한다(§5.5).
- **법률**: 'PEAKET이 정산 금액을 계산해 지급을 지시하는 일은 전자지급결제대행이 아니다'는 해석이다(POL-027).
- **포트원 콘솔 통제(추천 적용 2026-10-28, ADR-0108)**: 콘솔에는 '지급 실행만' 하는 역할이 없고 Admin이 상점당 하나라, 한 사람이 콘솔에서 보낸 돈은 미리 막지 못하고 출금 대사로 30분 안에 알아챈다(§5.3). 09시 대조 뒤 실행 직전에 바꾼 계좌, 서명이 없는 콘솔 작업(파트너 계좌·정산 내역 수정)도 사후 대사로만 잡는다.
  - 확인 필요(시험 환경 wbs 7.2.4와 계약 때, docs/review/open-items.md 40): 이미 나간 출금을 되돌릴 수 있는지, 이체 원장 `balance`의 뜻, 콘솔에서 아무 계좌로 보낸 출금의 출금 유형(`withdrawalType`), 지급대행 일괄 지급 실행의 서명 단계, 콘솔의 계정별 활동 기록, 포트원 API 호출 한도.
  - 토스페이먼츠 상점관리자에서 셀러 계좌를 바꿀 수 있는지도 확인 필요다. 바꿀 수 있으면 셀러 조회(`GET /v2/sellers/{id}`)가 계좌를 돌려주는지 함께 확인하고, 같은 계좌 대조를 더한다.
  - PEAKET 몫을 포트원 가상계좌 출금으로 받기로 하면(위 '계약 때 확인할 것'), 그 출금을 미리 승인 업무로 등록하고 받는 계좌를 PEAKET 법인 계좌로 한정해 같은 대사에 넣는다. 그 전에는 지급과 이어지지 않는 출금이 모두 경보다.

## 15. 운영 확인(architecture §8.4)

| 확인할 동작 | 사건·필드 | SLI | 대시보드 패널 | 경보 | 배포 뒤 확인 방법 |
| --- | --- | --- | --- | --- | --- |
| 정산서가 계산·통지·확정 순서로 끝난다 | `statement`·`statement_line`·`statement_source`, `trade.settlements` 정산서 사건(`STATEMENT_NOTIFIED`·`STATEMENT_DISPUTED`·`STATEMENT_CONFIRMED`·`STATEMENT_CARRIED_OVER`), CS 건을 열지 못한 이의 수(`statement_dispute.case_requested_at` 빔), `settlement_batch_unapproved{pg}`, 감사 로그 | 지급일 전 영업일 15시까지 승인, 이의 2영업일 | 정산서 패널(상태·판·이의) | 미승인 묶음 1건 이상이면 commander 알림 | J-T1~J-T8과 첫 정산 주기에 상태 전이·판 번호·이의 처리를 확인한다 |
| 지급 묶음이 기한 안에 실행된다 | `settlement_payout_overdue_total{pg}`, `settlement_payout_failed_total{pg,reason}`, `settlement_portone_execution_pending` | 지급일 다음 영업일 12시까지 완료, 실패 0 | 지급 실행 패널(결제사·묶음·건수) | 지연·실패 1건 이상이면 SEV3, 포트원 15시 미실행은 operator 알림 | J-T13·J-T20과 지급 리허설에서 묶음 생성·승인·실행·실패 재시도를 확인한다 |
| 결제사 웹훅 서명을 검증한다 | `settlement_webhook_signature_invalid_total`, 웹훅 수신 기록 | 잘못된 서명 거절 100% | 웹훅 패널 | 10분에 5건 이상이면 SEV2(보안) | J-T6으로 잘못된 서명·필수 머리 누락·5분 초과를 주입해 거절과 경보를 확인한다 |
| 포트원 출금이 지급 건과 맞는다 | `settlement_portone_withdrawal_unmatched_total`, `settlement_portone_ledger_sync_age_seconds` | 불일치 0건, 대사 3,600초 [가정] 이내 | 포트원 대사 패널 | 불일치 1건 이상 SEV2(보안), 3,600초 [가정] 초과 SEV2 | J-T20·J-T22로 금액·계좌가 다른 출금과 이체 원장 지연을 주입해 CS 건과 SEV2를 확인한다 |
| 포트원 파트너 계좌가 명의와 맞는다 | `settlement_portone_partner_account_mismatch`, 08시 계좌 대조 결과 | 불일치 0건 | 포트원 계좌 패널 | 1건 이상 SEV2(보안), 그 파트너 포트원 결제분 보류 | J-T21로 파트너 계좌를 바꿔 다음 날 대조에서 보류와 CS 건이 생기는지 본다 |
| 결제사 잔액과 장부가 맞는다 | `settlement_pg_balance_diff_krw{pg,store}`, `settlement_portone_balance_diff_krw`, `settlement_receivable_open_krw` | 차이 0원, 30일 넘은 미수금 주간 보고 | 잔액·미수금 패널 | 1만 원 [가정] 초과 SEV3, 미수금은 주간 보고 | J-T25로 승인·취소·수수료·지급이 맞는 상점과 3만 원 차이 상점을 만들어 대조한다 |
| 토스 지급 결과와 실패 재요청이 정산서에 남는다(2026-11-23, F-07-6 계획, ADR-0369) | `payout`(결제사 지급 ID·실패 갈래·자동 재요청 수), `payout_retry_audit`, `trade.settlements` `PAYOUT_*`, 보내지 않은 `settlement_case_request`, `settlement_payout_failed_total{pg,reason}`, `settlement_seller_kyc_required{pg}` | 점검 갈래 실패의 자동 재요청 2번 [가정] 안에 끝남, CS 건 보냄 지연 30분 [가정] 이내 | 지급 실행 패널 | 실패 1건 이상 SEV3, 보내지 못한 CS 건이 30분 [가정] 넘으면 SEV3 | J-T15·J-T38을 대역 서버로 돌리고, 계약 뒤 결제사 테스트 환경에서 계좌 해지·점검·KYC 실패를 만들어 본다 |
| 지급 뒤 환불·이의·회수가 장부에 남는다 | `partner_receivable`(원인 `REFUND_AFTER_PAYOUT`·`CHARGEBACK`·`COMPENSATION_ADVANCE`·`NEGATIVE_STATEMENT`)·`receivable_movement`(종류 `OFFSET`·`GUARANTEE`·`COLLECTED`·`WRITE_OFF`·`REVERSAL`), 감사 로그 | 환불 3영업일, 회수 순서 상계→보증→청구 | 미수금 패널 | 30일 넘은 미수금 주간 보고, 회수 실패는 CS 처리함 | J-T11·J-T12·J-T24로 지급 뒤 환불·카드 이의·회수 순서를 확인한다 |
| 판매 승인 요청과 승인이 화면에서 끝난다 | `sale_review_request_total{result}`(제안)·`sale_open_total{result}`·`sale_config_publish_total{result}`, 감사 로그·`production.sale_submitted_at`·`rejection_reason` | 요청 202·승인 200, 승인 뒤 판매 열기 성공률, 409·422·503 비율 | 판매 승인 목록·확인 패널 | 503·열기 실패가 몰리면 SEV3(정비 일 재시도) | SCR-021에서 요청→SCR-048 목록·승인→SCR-021 상태를 누르고, 반려 사유·읽기 전용 역할·"지급대행 연동 전"을 확인한다(BAT-617) |
| 정산 계좌 변경과 지급대행 등록이 세 곳에 맞게 남는다(2026-11-23, F-07-7 계획, ADR-0370) | `payout_account`(`agency_sync_pending`), `payout_account_change`(결과 `ACCEPTED`·`HOLDER_MISMATCH`·`AGENCY_FAILED`, 감사 보낸 시각), `portone_partner`, `toss_seller`, ops 감사 `PAYOUT_ACCOUNT_CHANGED`, `settlement_payout_account_change_total{result}`, `settlement_payout_agency_sync_pending`(결제사 수정 대기 파트너 수) | 감사를 보내지 못한 변경 30분 [가정] 이내, 결제사 수정 대기 0 | 지급 실행 패널 | 수정 대기 1 이상이 1영업일 [가정] 넘으면 SEV3, 보내지 못한 감사가 30분 넘으면 SEV3 | J-T39·J-T40을 대역 서버로 돌리고, 로컬 데모 무대(pg-simulator 포트원 플랫폼 흉내)에서 SCR-020으로 계좌를 바꿔 본다(J-T42). 계약 뒤 결제사 테스트 환경에서 예금주 조회·파트너 수정을 한 번 본다 |
