# ADR-0430: 수사기관 자료 추출은 자료 주인 넷의 내부 gRPC와 추출 전용 접속기록 자격으로 하고, 제출 파일은 CSV로 고정한다

- **상태**: 채택(2026-12-05). 결정 1·2·3·5·6·8·9의 방향은 소유자 결정(2026-12-05, 계획 [docs/review/plans/F-03-8-extract.md](../review/plans/F-03-8-extract.md) '정할 것' D-1·D-2·D-5~D-7·D-9·D-10), 세부 모양과 [가정] 값은 추천 적용(2026-12-05, 계획 [docs/review/plans/F-03-8-canon.md](../review/plans/F-03-8-canon.md) 감독 결정 C-2·C-3·C-5).
- **관련**: [ADR-0146](0146-data-retention-gaps-idempotency-records-log-retention.md) 결정 6(접속기록 DB 사용자), [ADR-0162](0162-data-request-commander-approval-demo-self-review-waf-expirer-settlement-views.md) 결정 1·7(추출 승인, 제출 파일 수식 정화), [ADR-0173](0173-post-sale-forensics-self-legal-review.md) 결정 6(영장 없이 내지 않는 것), [ADR-0285](0285-mesh-port-allow-source-generated-policies.md)(메시 원천), [docs/features/control-tower.md](../features/control-tower.md) §9 '자료 추출·제출 승인'·P3·P7·§13·§14·§16, [docs/data.md](../data.md) §1 '시스템 접속기록'·§6 '탈퇴 회원 거래 기록의 보존 전용 스키마', [docs/api/proto/README.md](../api/proto/README.md) §2·§3
- **관련 ID**: FR-034, POL-025, C-T17, C-T59, C-T74 ⑤, C-T77, C-T78, ASVS v5.0.0-8.2.2·13.2.2·14.2.4·16.2.5

## 맥락

- 관제 설계서 §9는 '승인되면 시스템이 승인된 범위의 행만 뽑아 제출 파일을 만든다'고 정했다. 그런데 ops-svc(관제 서버)는 자료를 갖고 있지 않다. 계정·전화·이메일은 identity-svc, 예매와 예매자 칸은 purchase-svc, 결제 메타는 payment-svc, 후기는 core-svc, 접속기록은 법정 접속기록 DB(ClickHouse)에 있다. 이 서비스들에 '이 사람의 자료를 이 기간만큼 달라'고 묻는 길이 없었다.
- 접속기록 DB의 수사 대응 읽기 `al_investigation`은 사람마다 두는 개인 계정이다(ADR-0146 결정 6). 시스템이 뽑으려면 서비스가 쓰는 자격이 따로 있어야 한다.
- 탈퇴 회원의 예매자 이름·전화는 탈퇴 때 보존 전용 스키마로 옮기도록 정했고, 그 스키마는 서비스 역할이 읽지 못한다(data.md §6). 그러나 purchase DB에는 아직 그 스키마·표·역할이 없고 탈퇴 처리도 그 칸을 옮기지 않는다.
- 추출 요청 본문(openapi `DataRequestExtractionCreate`)에는 파일 형식 칸이 없고, 실패한 뽑기를 다시 하는 길도 없다.

## 결정

1. **접속기록은 추출 전용 서비스 자격 `al_authority_reader`로 읽는다**(소유자 결정 D-1): ops-svc 추출 어댑터만 쓴다. 권한은 `access_log` 표의 네 칸(`ts`·`client_ip`·`user_agent`·`account_id`) SELECT 하나다(감독 결정 C-3). 정본 항목 뜻이 '접속기록(일시·IP·기기)'이고 거를 칸이 계정 ID와 시각이라서다. 경로·요청 ID·관리 계정 표시 등 다른 칸, 원천 표 `access_log_otel`, 다른 DB 권한은 없다. 행 정책은 두지 않는다(대상자가 요청마다 달라 정해 둘 조건이 없다, `al_investigation`과 같다). 비밀은 `PEAKET_AL_AUTHORITY_READER_PASSWORD`이고, 사용자 SQL은 `data/clickhouse/access-log/002_users.sql`, 검사는 `tools/ci/access-log-config.mjs`가 한다. `al_investigation`은 사람의 수사 대응 읽기로 그대로 둔다.
2. **탈퇴 회원의 예매자 칸도 낸다**(소유자 결정 D-2, 적용 방법은 감독 결정 C-2 (가)): purchase-svc의 자료 추출 서버만 보존 읽기 역할로 보존 전용 스키마를 읽는 예외를 둔다(data.md §6). 그 표가 아직 없으므로 지금은 주문 표에 남은 값을 읽고, 계약의 `BuyerRow.retained`는 늘 거짓이다. 탈퇴 때 예매자 칸을 옮기는 일이 생기면 그 읽기를 함께 더한다.
3. **자료 주인 넷에 새 내부 gRPC `AuthorityDataService`를 둔다**(소유자 결정 D-5): 서비스마다 새 파일 `docs/api/proto/peaket/<identity·purchase·payment·core>/v1/authority_data.proto` 하나다. 남의 갈래가 고치는 큰 계약 파일과 겹치지 않게 했다. 메서드는 셈 `CountAuthorityRows`와 뽑기 `ExtractAuthorityRows`이고, identity-svc(계정 ID·전화·이메일)와 purchase-svc(예매번호)는 대상자를 계정 ID로 잇는 `ResolveAuthoritySubjects`를 더 둔다. payment DB의 결제 표에는 계정 ID 칸이 없어 payment-svc만 주문 ID로 묻는다. 항목 번호는 ops-svc의 자료 항목 차례와 같고, 접속기록(3)은 계약에 없다(결정 1로 직접 읽는다). 칸과 번호는 그 파일이 정본이다.
4. **부르는 쪽은 ops-svc만이다**: 메시 원천(`deploy/platform/mesh/port-allow.yaml`)에서 넷 모두 `[ops-svc]`이고, 받는 쪽은 내부 토큰과 호출자 머리 값도 본다. 밖이면 `PERMISSION_DENIED`다. 영장 없이 내지 않는 것(연결 그래프·행동 요약·TLS 지문·봇 라벨·조사관 의견, ADR-0173 결정 6)과 카드 번호·가상계좌 번호·결제 키·연계정보·위험 점수는 계약에 칸을 두지 않는다. 받는 쪽 로그에는 요청 ID와 건수만 남긴다.
5. **대상자 잇기·기간·성명 규칙**(소유자 결정 D-10, 글은 control-tower §9 '자료 추출·제출 승인'): 전화·이메일은 계정의 저장값과 같을 때만 잇고, 병합된 계정은 대표·흡수를 함께 본다. 기간은 사건 자료에만 걸고 통신이용자정보는 대상자당 한 줄이다. 성명은 계정에 저장된 예매자 성명이다. ops-svc는 받은 행을 한 번 더 보고, 범위 밖 행이 있으면 뽑기 실패로 둔다.
6. **제출 파일은 CSV로 고정한다**(소유자 결정 D-6): openapi·콘솔 화면을 바꾸지 않는다. 머리에 요청 ID·항목·기간과 받는 쪽에 이용 제한·안전조치를 요청하는 문구(개인정보 보호법 제18조 제5항)를 싣고, 수식으로 읽히는 첫 글자를 정화한다(ADR-0162 결정 7). 추출 요청에 형식 칸이 생기면 PDF·XLSX를 더한다.
7. **[가정] 값**(감독 결정 C-5, 자리는 control-tower §9·P7·§16): 항목마다 행 상한, 자료 주인 호출의 데드라인과 한 쪽 행 수, 다시 뽑기 주기, 경보 둘. 계정 ID·주문 ID 상한은 각 proto 파일 머리 주석에 둔다. 값은 그 자리에만 적는다.
8. **실패한 뽑기는 ops-svc 정비 작업이 다시 뽑는다**(소유자 결정 D-7): 제출 파일이 없는 APPROVED 건을 주기마다 같은 승인으로 다시 뽑는다. 두 파드가 같은 건을 집어도 판 번호 비교로 한 번만 EXTRACTED가 된다. 새 경로는 두지 않는다.
9. **이 행 밖**(소유자 결정 D-9): 점검표에 더한 넷(C-T74 ①~④)은 등록 때의 검증이라 이 결정에 넣지 않는다. 제출 파일 내용(C-T74 ⑤)만 이 결정이 맡는다.
10. **판정 둘을 더한다**(감독 결정 C-4): 자료 주인 서버의 부르는 쪽·범위 거르기·셈과 뽑기의 일치는 C-T77, 뽑기 실패와 다시 뽑기는 C-T78이다(control-tower §14).

## 검토한 다른 안

| 안 | 고르지 않은 까닭 |
| --- | --- |
| `al_investigation`을 서비스 자격으로 바꾼다 | 사람마다의 감사 추적이 사라진다(소유자 결정 D-1 (나)) |
| 접속기록은 사람이 `al_investigation`으로 뽑아 올린다 | §9 '시스템이 뽑는다'와 어긋나고 C-T17이 남는다(D-1 (다)) |
| 접속기록 자격에 표 전체 SELECT | 경로·요청 ID 같은 항목 밖 칸까지 읽게 된다(감독 결정 C-3) |
| purchase에 보존 스키마·표·역할을 이번에 만든다 | 옮기는 잡이 없어 늘 빈 표를 읽고, 마이그레이션 번호를 다른 갈래와 나눠야 한다(감독 결정 C-2 (나)) |
| 팬 조회(F-06-5) 경로를 다시 쓴다 | 목적이 CS 열람이라 사유·하루 상한·감사 뜻이 섞이고, 전화·이메일로 찾기·기간·결제 메타·게시물이 없다(D-5) |
| 내부 HTTP | docs/architecture.md §3.2는 내부 동기 호출을 gRPC로 하고 내부 REST는 예외로만 둔다(D-5) |
| 추출 요청에 형식 칸을 더한다 | openapi·계약 생성물·콘솔 화면이 바뀌고 PDF는 새 라이브러리가 필요할 수 있다(D-6) |
| 다시 뽑기 경로(`…/extraction-retries`)를 더한다 | openapi가 바뀌고 사람이 눌러야 다시 뽑는다(D-7) |

## 결과

- 좋은 점: 자료 주인이 계정·기간·항목으로 먼저 거르고 ops-svc가 한 번 더 보므로 범위 밖 행이 두 겹으로 막힌다. 부르는 쪽은 메시와 받는 쪽 확인으로 두 번 막힌다. 접속기록 자격은 네 칸만 읽는다.
- 비용: 계약 파일 넷과 서버 넷, ops-svc 조립과 정비 작업이 는다(다음 묶음 `F-03-8-src`·`F-03-8-ops`). 접속기록 DB 사용자가 다섯이 된다.
- 남는 한계: 탈퇴 회원 보존 표 읽기는 그 표가 생길 때까지 빈 길이다(감독 정리 목록 '탈퇴 때 예매자 칸 옮기기'). 칸 단위 GRANT와, 행 정책이 걸린 표를 정책 없는 사용자가 읽을 수 있는지(ClickHouse 서버 설정)는 `F-03-8-ops`의 통합 시험이 실제 읽기로 본다. 막히면 이 사용자에게 모든 행을 허용하는 행 정책을 더한다.
- 되돌릴 조건: 법률 검토(wbs 7.4.1)가 서비스 자격의 접속기록 읽기를 받아들이지 않으면 결정 1을 거두고 접속기록 항목은 사람이 `al_investigation`으로 뽑아 올리는 길로 바꾸며 §9 글을 고친다.
