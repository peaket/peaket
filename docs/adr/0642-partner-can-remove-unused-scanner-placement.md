# ADR-0642: 파트너는 그 회차에 로그인한 적 없는 스캐너 기기의 배치만 뺄 수 있다

- **상태**: 채택(2026-12-28, 소유자 지시. 세부는 추천 적용)
- **관련**: SCR-037, FR-066, docs/features/offline-gate.md §6.2·§7.3, docs/api/openapi.yaml `deletePartnerEventDevicePlacement`

## 맥락

파트너는 스캐너 기기를 회차에 배치하고 구역과 모드를 바꿀 수 있었지만 뺄 수는 없었다. 잘못 배치한 기기는 끝까지 '준비 안 됨'으로 남고, 입장 기록을 마감할 때 '미보고 스캐너'로 CS 처리함에 올라갔다.

## 결정

1. **`DELETE /v1/partner/events/{eventId}/device-placements/{deviceId}`로 뺀다.** 지금 배치의 판(`If-Match`)이 맞아야 한다. 파트너 관리자와 실무자가 할 수 있다(배치와 같다).
2. **그 회차에 로그인해 근무 준비를 보고한 기기는 뺄 수 없다**(409 `scanner-placement-in-use`). 아직 올리지 않은 입장 기록이 있을 수 있다. 빼면 마감이 그 기기를 세지 않아 기록이 빠진 것을 모른다. 구역이 틀렸다면 배치를 바꾼다.
3. **폐기한 기기의 배치도 뺄 수 있다.** 조건은 같다.
4. **변경 기록(`scanner_change`)은 남기지 않는다.** 로그인한 적 없는 기기라 그 배치로 판정하는 스캐너가 없다.
5. 현장 책임자의 스캐너 화면에는 빼기를 두지 않는다. 현장에서는 다른 구역으로 바꾸면 된다.

## 결과

- `ticket_app` 역할에 `scanner_placement` DELETE 권한을 준다(`services/ticket-svc/db/roles.sql`). 스키마는 그대로다.
