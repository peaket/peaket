# WAVE2-scan-partition-2026-12-25: 입장 스캔 기록을 달마다 나누기(U-07)

- **근거**: 소유자 결정 D25-16, [ADR-0588](../../adr/0588-scan-tables-monthly-partitions-with-default.md). 배포·푸시·합치기는 하지 않았다.
- **이행**: ticket 0040(나누기와 보전 표시 표), 0041(파티션 함수 셋), 0042(파기 기록 함수), 0043(스캔 ID만의 유일 색인 지우기)
- **시험**: O-T56 ①~⑧(`services/ticket-svc/test-int/scan-partitions.int.test.ts`), ⑪(경보 규칙 시험)

## Squawk

로컬에 실행 파일이 없어 돌리지 않았다. 0040의 `ALTER TABLE … RENAME TO` 둘은 `renaming-table`에 걸릴 것으로 본다. 예외 파일은 고치지 않았고 소유자에게 묻는다. 이름을 바꾸는 표에는 같은 트랜잭션에서 같은 이름의 새 표가 서므로 앞선 판의 앱도 그대로 돈다.
