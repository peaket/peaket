# ADR-0394: 알림 템플릿 런타임 매핑의 원천과 경계

- **상태**: 채택(추천 적용 2026-12-03). 2026-12-30에 구현했다([ADR-0660](0660-alimtalk-template-ledger-read-path.md)). 결정 3의 '응답이 비면'은 ADR-0660 결정 3이 좁혔다: 장부에서 한 번이라도 활성한 종류는 비어 있어도 서버 설정을 쓰지 않는다
- **맥락**: F-06-11이 알림 템플릿 판(`notification_template`)의 제출·심사·활성·폐기를 ops-svc에 만들었다. 정본 `docs/features/notify.md` §4.12.4는 `core-notify-sender`가 `ACTIVE`와 24시간 안에 폐기된 `RETIRED` 판을 60초 캐시로 읽어 `{kind, locale, version} → provider_template_id`를 만들고, `PEAKET_SOLAPI_TEMPLATE_IDS`와 다르면 DB가 이기며 `notify_template_mapping_mismatch_total`을 올린다고 정한다. 그런데 표는 ops-svc DB에 있고 core-svc는 ops DB에 직접 붙지 않는다. 어느 경계로 읽을지가 정해지지 않아 런타임 매핑과 불일치 지표가 비어 있다.
- **결정**:
  1. `notification_template`의 정본은 계속 ops-svc DB다. core-svc는 ops DB에 직접 연결하지 않는다(서비스별 DB 소유, `docs/architecture.md` §3.1).
  2. ops-svc가 내부 토큰 뒤에 읽기 전용 `GET /internal/v1/notification-template-mappings`를 연다. 응답은 `ACTIVE`와 `retired_at`이 24시간 [가정] 안인 `RETIRED`만, 판마다 `{kind, locale, version, providerTemplateId, status, retiredAt}`을 싣는다. 계정·수신자·전화번호 같은 개인정보는 싣지 않는다.
  3. `core-notify-sender`는 이 경로를 60초 [가정] 캐시로 읽는다. 읽지 못하거나 응답이 비면 `PEAKET_SOLAPI_TEMPLATE_IDS`를 비상 기본값으로 쓰고, 그것도 없으면 정본 §4.12.4의 대체 발송(문자·이메일·웹 푸시)으로 간다.
  4. 경로 값과 비상 기본값이 다르면 경로 값이 이기고 `notify_template_mapping_mismatch_total`을 한 번 올린다. 지표 라벨에는 판 종류·로케일·이유처럼 개인정보가 아닌 값만 쓴다.
  5. 실제 구현은 F-06-9 몫으로 미룬다. 지금은 실제 Solapi `channelId`·템플릿 ID·계약이 없어 가짜 전송기만 돌므로, 이 결정은 경계와 계약만 정하고 T4(외부 계정·실발송)에서 실행한다.
- **결과**: ops-svc가 템플릿 활성·폐기의 유일한 원천이고, core-svc는 내부 읽기 경로와 60초 캐시로만 따른다. 실제 제공자 값이 없어도 경계가 정해져 F-06-9 구현과 T4 확인을 이어 갈 수 있다.
- **대안과 이유**: (가) core가 ops DB를 직접 읽는다 — 서비스별 DB 소유와 장애 격리를 깨서 쓰지 않는다. (나) 빌드 때 정적 매핑을 넣는다 — 활성·긴급 폐기가 배포 없이 바뀌어야 해서 맞지 않는다. (다) core가 템플릿 원장을 소유한다 — 제출·심사·2인 승인 흐름이 ops에 있어 원장이 둘로 갈라진다.
- **되돌림 조건**: 실제 제공자와 운영 조립에서 내부 경로의 지연·캐시가 SLO를 넘거나, ops-svc 장애가 알림 발송을 오래 막으면 읽기 전용 복제본 또는 이벤트 푸시 방식으로 바꾼다.
