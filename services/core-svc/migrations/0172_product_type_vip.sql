-- 상품 유형 'VIP 패키지'(FR-024, ADR-0674 결정 10). 행 하나와 스키마 판 하나로 더한다(ADR-0300 결정 1). 표 구조는 그대로다.
INSERT INTO "product_type" ("code", "latest_schema_version", "enabled") VALUES ('VIP', 1, true) ON CONFLICT ("code") DO NOTHING;
