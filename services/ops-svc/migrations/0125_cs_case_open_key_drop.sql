-- peaket:no-transaction
-- 옛 열린 건 유일 인덱스를 지운다. 이제 같은 취소의 '환급 실패'와 '공제 차액'이 함께 열린다(소유자 결정 D25-8 라6, R-T38 ④).
-- 같은 출시에서 만들고 지우는 것은 운영에 배포한 적이 없어 옛 조건을 쓰는 앱이 함께 돌지 않기 때문이다. 배포한 뒤에는 이렇게 하지 않는다: 지우기를 다음 출시로 나눈다(docs/devops.md §7.1).
DROP INDEX CONCURRENTLY IF EXISTS cs_case_open_key;
