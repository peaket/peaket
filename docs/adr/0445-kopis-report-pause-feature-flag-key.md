# ADR-0445: 명령 9 '배경 작업 멈춤'의 공연예술통합전산망 전송 대상을 일감별 키 `kopis-report`로 정한다 (2026-12-08)

- **상태**: 채택(소유자 결정 2026-12-08, 원문 "A: kopis-report key"). 키 이름과 '일감별 키'는 소유자 결정이고, 읽는 자리·판정 세부(결정 3~6)는 그 결정을 구현하려는 추천 적용이다. 계획 [docs/review/plans/F-07-16-g3.md](../review/plans/F-07-16-g3.md), 설계안 [docs/review/plans/F-07-16-g34.md](../review/plans/F-07-16-g34.md) §4.
- **관련**: [ADR-0069](0069-ops-control-principles-audit-self-safety-alert-hygiene-wide-events.md)(배경 작업 멈춤), [ADR-0070](0070-incident-response-evidence-probes-timeouts-throughput-soak.md)(준비 프로브), [ADR-0103](0103-control-as-state-startup-sync-broadcast-topics-compacted-settings.md)(설정 토픽을 파드마다 읽기), [ADR-0143](0143-settings-commands-pg-switch-over-grpc-applied-version-outbox.md) 결정 2(적용한 판 번호 지표), [ADR-0365](0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md) 결정 10·13·15(받는 서비스 표·명령 9 사건 꼴·적용 확인 질의), [ADR-0433](0433-kopis-daily-report-first-implementation.md)(1일 전송 첫 구현), [docs/features/control-tower.md](../features/control-tower.md) §3 명령 9, [docs/features/transfer-refund.md](../features/transfer-refund.md) §2.4·§5.
- **관련 ID**: FR-030, FR-054, R-T16, LCH-170.

## 맥락

- 명령 9(비핵심 기능 끄기)는 기능 플래그(기능을 켜고 끄는 설정 값)를 `control.settings`(설정을 모든 파드에 퍼뜨리는 Kafka 토픽)에 `FEATURE_FLAG` 종류로 낸다. 정본은 부가 기능 말고도 일괄 환불의 새 묶음·웹훅 재시도·광고성 알림 묶음·공연예술통합전산망 재전송을 멈추는 '배경 작업 멈춤' 묶음을 같은 목록에 둔다고만 적고, 대상 이름(메시지 키)은 정하지 않았다(control-tower §3 명령 9).
- ops-svc는 메시지 키 하나에 받는 서비스 하나를 정하고(`settingReceiverOf`), 그 서비스의 파드가 낸 적용한 판 번호 지표로 '적용 확인됨'을 판정한다(ADR-0365 결정 10·15). 묶음 키 하나(`background-jobs`)를 core-svc와 purchase-svc가 함께 읽으면 적용 확인이 한 서비스만 보게 된다.
- 공연예술통합전산망 1일 전송은 core-svc의 Outbox 릴레이 프로세스(서비스와 같은 이미지로 따로 뜨는 프로세스)가 정비 일 `kopis-report`로 돈다(ADR-0433). 이 프로세스는 지금 `control.settings`를 읽지 않는다. 설정을 읽는 것은 core-svc API 파드뿐이다.
- F-07-16-g34 계획 §4가 두 안(일감별 `kopis-report`, 묶음 `background-jobs`)을 올렸고, 소유자가 2026-12-08 일감별 안을 골랐다.

## 결정

1. **키**: 공연예술통합전산망 1일 전송의 멈춤 대상은 `kopis-report`이고 메시지 키는 `PLATFORM:FEATURE_FLAG:kopis-report`다. 사건 꼴은 기존 명령 9와 같다(실행 `{enabled:false}`, 되돌리기 `{enabled:true}`, 만료 없음, ADR-0365 결정 13). ops-svc 명령 9 허용 목록에 이 대상을 더하고, 받는 서비스는 core-svc다.
2. **일감별 키**: '배경 작업 멈춤'은 묶음 키 하나가 아니라 일마다 자기 대상을 둔다. 묶음 키 `background-jobs`는 쓰지 않는다. 다른 배경 작업(일괄 환불의 새 묶음, 웹훅 재시도, 광고성 알림 묶음)의 대상 이름은 그 일을 멈추게 만드는 조각이 정하고 이 ADR은 정하지 않는다.
3. **판정**: 값이 객체이고 `enabled`가 `false`일 때만 멈춘다. 값이 없음, 만료, 지우는 표시, 모양 틀림(객체가 아님, `enabled`가 불리언이 아님)은 멈추지 않는다. 법정 전송이 설정 실수로 조용히 멈추지 않게 하려는 것이다. 판정 꼴은 후기 기능 플래그(`reviewsEnabled`)와 같다.
4. **효과 범위**: `kopis-report` 일 한 번의 실행 시작에서 한 번 본다. 멈춤이면 그 실행은 원장 읽기·전송·하루 넘김 CS 처리함 올리기를 하지 않고 '미룸'으로 끝난다(정비 실행기가 그날 끝냈다고 적지 않는다). 이미 시작한 실행은 끝까지 간다. 멈춘 동안에도 연속 실패 일수 지표(`kopis_report_failed_days`)는 기록 상태로 다시 센다. 다시 켜면 다음 실행이 지난 7일(ADR-0433 결정 5)을 다시 훑어 밀린 날을 보낸다. 멈춤 시작과 재개는 정보 로그 한 줄씩만 남긴다.
5. **읽는 자리**: core-svc Outbox 릴레이 프로세스가 `control.settings`만(`sessions:false`) 파드마다 읽는다. 적용한 판 번호 지표의 서비스 라벨은 `core-svc`이고, Kafka 인증은 릴레이의 역할(세션 이름 `core-svc-outbox-relay-<환경>`)을 쓴다. 릴레이의 준비 프로브는 이 읽기에 걸지 않는다(릴레이에는 시작 작업이 없다, ADR-0070). 대신 멈춤 판정이 첫 읽기를 30초 [가정]까지 기다리고, 넘으면 멈추지 않고 실행하며 경고 한 줄을 남긴다. 브로커 주소가 없는 local·ci는 읽지 않고 늘 실행한다.
6. **적용 확인**: 릴레이 파드도 적용한 판 번호 지표를 낸다. 적용 확인 질의가 세는 core-svc 파드(`up{app="core-svc"}`)에는 같은 이름 라벨을 단 릴레이 파드가 함께 잡히므로(관측 긁기 규칙이 `app.kubernetes.io/name`을 `app`으로 붙인다), 릴레이가 적용해야 '적용 확인됨'이 된다. 멈춤 효과는 다음 `kopis-report` 깨어남에 나타난다.
7. **계약**: `docs/api/`(asyncapi `SettingChanged`의 `FEATURE_FLAG`·`FeatureFlagValue`)는 그대로다. 대상은 자유 글이고 생성물을 다시 만들지 않는다. DB·마이그레이션·환경 값·경보 규칙도 더하지 않는다.

## 결과

- 운영자는 명령 9로 공연예술통합전산망 1일 전송만 골라 멈추고 다시 켤 수 있고, 명령 카드의 적용 확인이 그 일을 실제로 도는 프로세스까지 본다.
- core-svc 릴레이 프로세스가 Kafka 소비 연결 하나와 설정 토픽 읽기를 새로 갖는다. 같은 읽기로 릴레이도 core-svc 대상의 로그 레벨 설정(명령 8)을 받는다.
- 배경 작업마다 키가 늘어난다. 운영자는 '배경 작업 멈춤'을 한 번에 켜지 못하고 일마다 낸다.
- 명령 9에는 만료가 없다. 7일보다 오래 멈추면 지난 7일 밖으로 밀린 날은 다시 보내지 않는다. 시도 기록이 없는 날은 연속 실패 일수에도 잡히지 않는다. 오래 멈출 때의 규칙은 아직 정하지 않았다(계획 F-07-16-g3 '열린 질문' Q1). 2026-12-08 소유자 결정으로 ADR-0448이 정했다(6일 [가정] 넘으면 SEV2 경보 한 번, 멈춤은 그대로).

## 다른 선택지

| 대안 | 고르지 않은 이유 |
| --- | --- |
| 묶음 키 `PLATFORM:FEATURE_FLAG:background-jobs` | 키 하나를 여러 서비스가 읽으면 적용 확인이 한 서비스만 본다. 적용 확인을 여러 받는 서비스로 넓히는 결정이 따로 필요하다. 소유자가 고르지 않았다 |
| `PLATFORM:FEATURE_FLAG:kopis-resend`(재전송만) | 일 이름(`kopis-report`)·표 이름(`kopis_report`)과 어긋나고, 첫 전송과 재전송이 한 실행 안에서 함께 돌아 둘을 나눠 멈출 자리가 없다 |
| core-svc API 파드가 읽은 값을 릴레이가 묻는다 | 다른 프로세스라 저장소를 함께 쓸 수 없고, 프로세스 사이 호출이 하나 더 늘어 API 파드 장애가 정비 일에 닿는다 |
| 값이 없거나 읽지 못하면 멈춘다(닫힌 쪽) | 설정 토픽이나 Kafka 장애가 법정 전송을 조용히 멈춘다. Kafka가 멈추면 명령 9도 닿지 않으므로 멈출 까닭도 없다 |

## 되돌릴 조건

- ops-svc 적용 확인이 키 하나에 여러 받는 서비스를 볼 수 있게 되고 운영자가 배경 작업을 한 번에 멈추기를 원하면, 묶음 키를 새 ADR로 정한다. 이 ADR을 조용히 넓히지 않는다.
- 공연예술통합전산망 연동 규격(운영기관에서 받는다, transfer-refund §12)이 전송 중단을 따로 신고하게 하면, 멈춤 판정과 기록을 그 규격에 맞춰 새로 정한다.
