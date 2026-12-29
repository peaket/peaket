# ADR-0660: 관제에서 '사용 중'으로 바꾼 알림톡 템플릿을 발송기가 읽어 쓴다

- **상태**: 채택(2026-12-30, 추천 적용). [ADR-0394](0394-notification-template-runtime-mapping.md) 결정 5가 미룬 구현이고, 구현하며 정한 것을 더한다.
- **관련**: [notify.md](../features/notify.md) §4.12.4, [ADR-0391](0391-notification-template-review-and-activation.md) 결정 6·7, [ADR-0658](0658-console-plain-words-guides-replay-alerts-and-search-names-menu.md) 결정 9
- **관련 ID**: FR-053, SCR-073, N-T35, N-T36

## 맥락

- 카카오 알림톡(카카오가 미리 심사한 문구만 보낼 수 있는 메시지)의 심사 기록은 관제 서버(ops-svc)의 장부에 있다. 총괄 책임자가 '사용 중'으로 바꿔도 발송 서버(core-svc)는 환경 변수 `PEAKET_SOLAPI_TEMPLATE_IDS`만 읽어, 실제 발송은 바뀌지 않았다.
- 회차 취소의 종류 이름이 장부는 `EVENT_CANCELLED`, 발송기는 `EVENT_CANCELLATION_CONFIRMED`라 이어도 찾지 못했다.
- 발송 작업의 `template_version`은 코드에 있는 **이메일** 문안의 버전이다. 장부의 알림톡 버전과 이름만 같고 따로 움직인다. ADR-0391 결정 6처럼 이 값으로 알림톡 템플릿을 고르면, 버전 숫자가 어긋난 때 엉뚱한 템플릿을 찾는다.
- ADR-0394 결정 3은 응답이 비면 서버 설정을 쓴다고 정했다. 그대로 두면 하나뿐인 템플릿을 긴급 중지했을 때 응답이 비어, 서버 설정에 남은 바로 그 번호로 틀린 문안이 계속 나간다.

## 결정

1. **읽는 길**: ops-svc가 내부 토큰 뒤에 `GET /internal/v1/notification-template-mappings`를 연다. core-svc 발송기는 60초 [가정] 캐시로 읽는다. 관제에서 바꾼 것은 늦어도 1분 안에 새 발송에 쓰인다.
2. **종류 이름은 발송기의 이름을 쓴다.** 장부의 회차 취소를 `EVENT_CANCELLATION_CONFIRMED`로 바꾸고, 이미 등록한 행은 마이그레이션 0135가 옮긴다. 이 이름은 주문 사건(`trade.orders`)의 이름이기도 해서 장부 쪽을 바꿨다.
3. **응답에 '장부가 맡은 종류'(`managed`)를 더한다.** 한 번이라도 활성한 (종류, 언어)다. 여기 있는데 쓸 템플릿이 없으면 사람이나 제공자가 멈춘 것이므로, 서버 설정에 번호가 있어도 쓰지 않고 문자·이메일·웹 푸시로 보낸다. 서버 설정은 장부에서 활성한 적이 없는 종류에만 쓴다.
4. **긴급 중지한 템플릿은 응답에서 바로 뺀다.** 폐기 사건의 사유 코드 `EMERGENCY`로 가린다. 제공자가 정지한 `SUSPENDED`도 싣지 않는다.
5. **바꾸기 전에 만든 작업은 그때 쓰던 템플릿으로 보낸다.** `template_version`이 아니라 시각으로 고른다. 작업을 만든 뒤 가장 먼저 내려온 템플릿이 그때 쓰던 것이다. 없으면 지금 사용 중인 템플릿이다. ADR-0391 결정 6의 '옛 판으로 보낸다'는 뜻은 그대로이고 고르는 법만 바뀐다. 실제로 쓴 버전은 발송 기록(`notification_delivery.template_version`)에 남긴다.
6. **장부를 읽지 못하면** 앞서 읽은 값으로 계속 보내고 10초 [가정] 뒤 다시 읽는다. 뜬 뒤 한 번도 읽지 못했으면 서버 설정, 그것도 없으면 문자·이메일·웹 푸시로 보낸다. 로그는 끊길 때와 돌아올 때 한 번씩 남긴다(`notify-template-ledger-unreadable`·`notify-template-ledger-recovered`).
7. **불일치 지표**: 장부와 서버 설정의 번호가 다르면 장부를 따르고 `notify_template_mapping_mismatch_total{kind, locale, reason}`을 같은 짝마다 한 번 올린다. `reason`은 번호가 다른 `different`와, 장부에서 멈췄는데 설정에 남은 `stopped`다.
8. **서버 설정은 없어도 된다.** ops-svc 주소(`PEAKET_OPS_HTTP_URL`)와 내부 토큰(`PEAKET_INTERNAL_TOKEN`)이 있으면 `PEAKET_SOLAPI_TEMPLATE_IDS` 없이도 알림톡을 켤 수 있다. 둘 중 하나가 없으면 예전처럼 설정이 필수이고 시작할 때 경고를 남긴다.

## 결과

- 관제의 '사용 중'과 긴급 중지가 배포 없이 발송에 반영된다.
- 발송기와 관제 서버 사이가 끊긴 동안의 긴급 중지는 발송기에 닿지 않는다. 그때는 `PEAKET_NOTIFY_ALIMTALK_PROVIDER`를 `off`로 바꿔 알림톡을 끈다.
- 되돌리기: `PEAKET_OPS_HTTP_URL`을 비우면 서버 설정만 쓰는 예전 동작이다. 다만 이 주소는 CS 건 열기도 함께 쓴다.

## 남는 일

- 발송 워커를 따로 띄울 때(`core-notify-sender`)는 ops-svc 주소·내부 토큰과 서비스 사이 통신 허용(`deploy/platform/mesh/port-allow.yaml`)을 더해야 한다.
- `notify_template_*` 지표의 경보 규칙은 없다(notify.md §4.12.7이 정한 SEV3).
- 실제 PostgreSQL에서 읽는 SQL과 마이그레이션 0135는 [확인 목록](../review/docker-checklist.md)에 있다.

## 검토한 다른 안

- 제공자 번호를 이벤트로 밀어 넣기: 60초 캐시로 충분하고, 소비자와 표가 하나씩 는다.
- 멈춘 번호의 목록을 응답에 싣기: 설정에 같은 종류의 다른 번호가 있으면 그 번호로 나가 '그 종류의 알림톡을 멈춘다'(notify.md §4.12.4)를 지키지 못한다.
- 작업을 만들 때 알림톡 버전을 적어 두기: 주문 사건을 받는 쪽도 관제 서버를 읽어야 하고, 읽지 못한 때의 처리가 하나 더 생긴다.
