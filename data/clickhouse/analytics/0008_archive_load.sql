-- 마감 실행기가 보관한 회차를 archive DB에 싣는 권한(docs/features/analytics.md §5.5, ADR-0726 결정 4). 표는 골드와 같은 꼴로 그때 만든다.
-- 읽는 사용자의 권한은 0001·0002에 이미 있다.
GRANT CREATE TABLE ON archive.* TO an_transform;
