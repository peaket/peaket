-- CS 처리함 건이 난 회차(docs/data.md cs_case, ADR-0726). 공연 리포트가 회차마다 CS 건수를 센다.
-- 보내는 쪽이 모르면 비운다. 이미 있던 건은 회차를 되찾을 길이 없어 비어 있고, 그 회차의 집계에 들지 않는다.
ALTER TABLE "cs_case" ADD COLUMN "event_id" uuid;
