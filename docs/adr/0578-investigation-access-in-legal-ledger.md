# ADR-0578: 조사 화면 열람은 법정 접속기록에 남기고, 남기지 못하면 자료를 주지 않는다(2026-12-25)

- **상태**: 채택(2026-12-25, 소유자 답 다12). [ADR-0171](0171-post-sale-forensics-in-launch-scope.md) 결정 7과 [ADR-0278](0278-withdrawn-review-purge-and-partner-access-log-to-ops-audit.md)을 잇는다. [ADR-0405](0405-access-review-sources-and-runner.md)가 '원천이 없다'고 남긴 규칙 셋의 원천이 생긴다.
- **관련**: [docs/data.md](../data.md) `admin_data_access`, [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.4, [docs/security/internal-management-plan.md](../security/internal-management-plan.md) §4.2
- **관련 ID**: FR-064, FR-072, C-T63, FX-T16

## 맥락

- 개인정보를 본 사람의 접속기록은 계정·때·접속지·본 사람 수·한 일을 담아 2년 둔다. 정본은 부정 거래 조사 화면도 여기에 남기라고 적었다.
- 지금까지 조사 화면은 감사 체인과 로그 줄에만 남았다. 거기에는 접속지가 없고, 매일 이상 탐지가 읽는 표도 아니었다. 그래서 '누가 무엇을 봤나'에 정본대로 답할 수 없었다.

## 결정

1. **대상 종류 `FRAUD_CASE`를 더한다.** 조회·내려받기 한 번이 한 행이다. 한 일과 사건·묶음 ID, 받은 계정 수, 접속지를 남긴다. 계정 ID와 IP 원문은 넣지 않는다.
2. **기록이 먼저다.** 행을 쓰지 못하거나 접속지를 모르면 503으로 닫고 자료를 주지 않는다. 증거 내보내기는 파일을 남기기 전에 기록한다. 같은 멱등 키로 다시 받을 때도 기록한다.
3. **막힌 시도도 남긴다.** 지정이 없거나 역할이 다른 사람의 시도, 자격 없는 사람의 조치 승인·반려 시도가 들어간다. 하루 한도로 막힌 것은 따로 표시한다.
4. **점검 규칙 셋을 켠다.** `OUT_OF_SCOPE`·`INV_CASE_VOLUME`·`INV_EXPORT_VOLUME`이다. 수치는 내부 관리계획 §4.2의 시작값 그대로다.
5. **사건을 고치는 쓰기는 여기에 넣지 않는다.** 사건 기록과 감사 체인에 이미 누가 무엇을 바꿨는지 있다.

## 결과

- 접속기록 저장소가 멈추면 조사 화면도 멈춘다. 팬 조회와 기관 자료 요청 상세가 이미 이렇게 한다.
