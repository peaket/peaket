# ADR-0592: 탈퇴 회원의 보존 기록은 같은 DB의 전용 스키마에 둔다

- **상태**: 채택(2026-12-25, 소유자 결정). 변호사의 법률 자문이 아니라 공개된 법조문을 읽은 자체 평가에 따른 것이다. 실제 이용자를 받기 전에 전문가에게 한 번 더 묻는다
- **관련**: [ADR-0555](0555-erasure-record-and-reapply-after-restore.md), docs/data.md §6, docs/security/internal-management-plan.md §5, docs/review/plans/LEGAL-review-2026-12-24.md 결정 10
- **관련 ID**: POL-023, POL-027, FR-017

말 풀이: '스키마'는 DB 안에서 표를 묶는 이름 공간이고, '역할'은 DB에 접속하는 사용자다.

## 맥락

- 탈퇴한 회원의 거래 기록은 법이 정한 기간 동안 다른 개인정보와 나눠 둔다(개인정보 보호법 제21조 제3항). 표준 개인정보 보호지침 제11조 제1항은 '물리적 또는 기술적 방법으로 분리'라고 정한다.
- 감독기관 통합 안내서 110쪽은 'DB와 분리하여 별도로 저장·관리'하라고 적는다. 같은 DB 안의 스키마가 이 말에 드는지는 답을 찾지 못했다.

## 결정

1. 서비스마다 자기 DB의 `retention` 스키마와 읽기 전용 역할로 나눈 지금 방식을 유지한다.
2. 서비스 역할이 옮긴 내용을 읽지 못한다는 것을 통합 시험으로 늘 확인한다. 시험은 아래 '근거'에 있다.
3. 실제 이용자를 받기 전에, 이 방식이 '기술적 방법'으로 충분한지 전문가에게 한 번 더 묻는다. 물리적 분리가 필요하다는 답이면 보존 전용 DB로 옮긴다.

## 근거: 권한 시험

실제 PostgreSQL에서 서비스가 쓰는 역할로 접속해 읽어 본 시험이다. 모두 `permission denied`(42501)로 거절된다.

| 서비스 | 읽어 본 것 | 시험 |
| --- | --- | --- |
| core-svc | 배송지 `merch_order_recipient`, 소명 글 `appeal_body`, 문의 글 `inquiry_text` | `services/core-svc/test-int/withdrawal-retention.int.test.ts` |
| purchase-svc | 예매자 이름과 전화 `order_buyer`, 보전 표시 `order_hold`에 쓰기 | `services/purchase-svc/test-int/order-buyer-retention.int.test.ts` |
| identity-svc | 본인확인 기록 `verification_record` 읽기, 고치기, 지우면서 읽기 | `services/identity-svc/test-int/app-role-grants.int.test.ts` |

2026-12-25에 세 파일을 다시 돌려 모두 통과했다(core-svc 15개, purchase-svc 6개, identity-svc 5개).

서비스 역할이 읽을 수 있는 것은 옮긴 행의 ID와 지울 날짜뿐이다. 기한이 지난 행을 지우는 데 쓴다. purchase-svc의 수사기관 자료 추출 서버만 예외로 보존 읽기 역할을 쓴다(ADR-0430).

## 결과

- 같은 DB라서 백업과 복구 경로가 늘지 않는다. 대신 DB 관리자 권한이 새면 원래 기록과 보존 기록이 함께 드러난다.
- 비용과 옮기는 절차는 전문가의 답에 따라 다시 따진다.

## 버린 안

- **보존 전용 DB**: 평가 문서의 추천이었다. 안내서의 글에 더 가깝지만, 옮기기가 한 트랜잭션으로 끝나지 않아 옮김 확인 절차가 필요하다.
- **보존 전용 클러스터**: 비용과 백업 경로가 가장 많이 는다.
