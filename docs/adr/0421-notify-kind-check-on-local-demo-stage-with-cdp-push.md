# ADR-0421: 알림 kind 확인은 로컬 데모 무대에 시험이 켜고 끄는 알림 덧씌우기로 하고, 웹 푸시는 CDP로 브라우저에 넣는다

- **상태**: 채택(2026-12-04, 추천 적용, 알림 갈래 계획 담당). 계획 [docs/review/plans/F-06-1.md](../review/plans/F-06-1.md) §12, [F-06-8.md](../review/plans/F-06-8.md) §15, [F-06-9.md](../review/plans/F-06-9.md) '2026-12-04 RECLASS 남은 몫'.
- **관련**: [ADR-0418](0418-step-lines-close-at-target-grade.md) 결정 3·4(T2는 이 PC의 kind·흉내 서버로 하는 확인), [ADR-0410](0410-production-design-and-low-cost-demo-deployment.md) 결정 8(기능별 목표 등급), [ADR-0325](0325-two-demo-paths-local-and-cloud.md)(로컬 데모 무대), [ADR-0357](0357-producer-avro-encoder-schema-ids-startup-check-telemetry-topics.md) 결정 4(레지스트리 없는 무대의 고정 스키마 번호), [ADR-0363](0363-wallet-reissue-push-and-logout-cleanup.md) 결정 7(웹 푸시 전용 워커), [ADR-0387](0387-notification-provider-amazon-ses-solapi-web-push.md)(SES·Solapi·웹 푸시), [docs/infra.md](../infra.md) §3 '로컬 데모 무대', [docs/features/notify.md](../features/notify.md) §4.4·§4.8·§11
- **관련 ID**: N-T21, N-T23, N-T25, N-T26, N-T29, I-T34, POL-034

## 맥락

- 2026-12-04 재분류(ADR-0418)로 알림 단계 줄 셋(GAT-250·GAT-251·GAT-252)의 목표 안 남은 몫에 T2(이 PC의 kind 무대에서 흐름을 확인하는 몫)가 생겼다. F-06-1은 파일 대역(보낸 내용을 파일에 적기만 하는 가짜 발송기)과 데모 VAPID 키(웹 푸시 서명 키)로 이메일·웹 푸시와 흡수 계정 통지 한 줄기, F-06-8은 확정 주문 → `trade.orders`(로컬 Kafka·Avro) → 알림 소비자 → 파일 메일 → Chromium 웹 푸시, F-06-9는 알림톡이 실패하면 문자로 대체되는 길을 흉내 서비스로 본다.
- 이 PC에서 데모 무대(BAT-087)는 하나만 뜬다. 이 PC 포트(18441~18445·19051·18920)가 고정이고 웹 이미지에 출처를 구워 넣기 때문이다. F-06-8의 확정 주문은 대기열·좌석 홀드·결제 시뮬레이터·발권을 모두 거치는 실제 예매(시연 S1)로만 만들 수 있다.
- 데모 무대의 core-svc에는 메일·문자 대행 값이 없어 메일은 보낼 수 없고, 웹 푸시는 실제 푸시 서비스로 나간다. 실제 대행 값은 F-06-6(허용 목록 발신, D)이 같은 값 함수(`tools/local/demo-objects.mjs`의 `demoNotifyEnv`)로 넣는다.
- kind 안에서는 실제 푸시 서비스(FCM)에 닿을 수 없고, 브라우저의 `pushManager.subscribe()`는 FCM 등록이 있어야 구독을 만든다.
- Solapi 흉내 서버는 저장소에 없다. 실제 전송기(`SolapiSmsTransport`)는 이미 지역 HTTP 주소(`PEAKET_SOLAPI_BASE_URL`, local·ci·demo만)로 보낼 수 있다.
- 갈래들이 Docker를 차례로 나눠 쓰므로 무대에서 Docker를 쓰는 시간이 짧아야 한다.

## 결정

1. **새 클러스터를 만들지 않고 로컬 데모 무대를 쓴다.** 알림 kind 시험은 `node tools/local/cluster.mjs demo-down` 뒤 `demo --skip-build`와 `demo-seed --apply`로 다시 세운 데모 무대(클러스터 `lane4-demo`) 위에서 돈다. 이 갈래가 고친 서비스 이미지(core-svc·identity-svc)만 다시 빌드하고 나머지는 있는 `:demo` 이미지를 쓴다. 시연 S1은 새로 세운 무대에서 한 번만 돌 수 있으므로(회차 오픈 당기기가 공개 전에만 된다), 세 기능의 kind 시험은 무대를 한 번 세운 뒤 F-06-1 → F-06-8 → F-06-9 차례로 함께 돈다.
2. **알림 덧씌우기는 시험이 켜고 끈다.** 시험 도우미(`tools/local/e2e/notify-stage.mjs`)가 core-svc Deployment에 빈 폴더 볼륨(emptyDir)과 파일 대역 값(`PEAKET_NOTIFY_MAIL_PROVIDER=file`·`PEAKET_NOTIFY_MAIL_DIR`·`PEAKET_NOTIFY_PUSH_DIR`), 데모 VAPID 키(시험용 Secret 참조), F-06-9의 Solapi 흉내 값을 컨테이너 `env`로 덮고, 켜기 전 명세를 ConfigMap에 남겨 끝나면 되돌린다. 데모 값 파일과 `demoNotifyEnv`는 고치지 않는다. 그래야 F-06-6의 실제 제공자 경로(D 준비)와 다른 갈래의 데모 사용이 이 시험 값에 흔들리지 않는다.
3. **데모 VAPID 키는 시험이 실행 때 만든다.** P-256 키쌍을 `node:crypto`로 만들어 무대의 Secret에만 넣고, 디스크·저장소·로그에 남기지 않는다. 키를 넣은 경로(`vapidFromEnv`의 키 검사·서명)는 D가 쓰는 경로와 같다.
4. **무대가 늘 갖춰야 하는 것은 값·코드를 영구로 고친다.** 덧씌우기로 감추지 않는다. 데모 무대의 identity Outbox 릴레이(Outbox 표의 사건을 Kafka로 보내는 프로세스)를 켜고, 데모 Kafka 토픽에 `identity.login-methods-changed`·`identity.accounts-merged`와 같은 릴레이가 보내는 세션 종료 사건 `control.sessions-terminated`를 더하고(v1 무대 목록은 그대로. 릴레이는 Outbox를 차례대로 보내므로 토픽 하나가 없으면 뒤 사건이 모두 막힌다, 2026-12-04 kind 1차 창 뒤 더함), 데모 core-svc 워크로드에 gRPC 포트 50051을 연다. core-svc는 병합 통지 gRPC `MergeNoticeService`를 업무 gRPC 서버(identity가 `PEAKET_CORE_GRPC_URL`로 부르는 포트)에도 싣는다. 서비스마다 내부 gRPC 포트를 하나로 두는 지금 꼴(병합 확인 `AccountMergeCheckService`가 같은 포트에 있다)과 맞고, 운영 차트에 새 Service 포트를 더하지 않는다.
5. **웹 푸시는 서버 봉투를 시험이 검증한 뒤 CDP로 브라우저에 넣는다.** 시험이 구독 키쌍과 auth를 만들어 허용 목록 호스트 주소(`https://fcm.googleapis.com/fcm/send/…`)로 실제 등록 API에 구독을 넣는다. 서버가 파일 대역에 남긴 봉투(RFC 8291 암호문과 RFC 8292 VAPID 머리)를 시험이 검증하고 풀어, Chromium의 CDP(브라우저를 바깥에서 조종하는 개발자 프로토콜) `ServiceWorker.deliverPushMessage`로 웹 앱 푸시 워커(`/push/sw.js`, 범위 `/push/`)에 넣고 `getNotifications()`로 알림을 본다. 브라우저가 푸시 서비스에서 받는 구간만 흉내이고, 서버의 암호화·서명과 브라우저의 표시는 진짜다.
6. **Solapi 흉내는 시험 쪽 도구로 둔다.** `tools/local/e2e/solapi-sim.mjs`(Node 표준 라이브러리만)를 무대 안 파드(게이트웨이 대역 백엔드와 같은 고정 Node 이미지, 스크립트는 ConfigMap)로 띄운다. `send-many/detail`의 HMAC 인증을 확인하고, 모드(알림톡 성공·문자 대체·거절)대로 답하고, 서명한 `SINGLE-REPORT`를 core-svc 결과 웹훅으로 보낸다. 실제 채널(알림톡/문자)은 결과 보고로 정한다(notify §4.4 결과 조회 행). 동기 응답에서 문자로 바뀐 행을 주는지는 실제 계정으로 확인하지 않았다 [가정].
7. **Docker는 잠금 안에서 짧게 쓴다.** 이미지 다시 빌드·무대 다시 세우기·kind 시험은 공용 잠금(`lock.sh take docker wave-notify-<기능>`) 안에서 한 창에 몰아 돌린다. 무대는 지우지 않고 덧씌우기만 되돌린다. 성능 수치는 재지 않는다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 알림 전용 작은 kind 클러스터(Kafka·PostgreSQL·core·identity·purchase만) | 무대가 작다 | 확정 주문을 만들려면 대기열·결제 시뮬레이터·발권·시드가 다 필요해 결국 데모 무대와 같아지고, 데모 무대와 이 PC 포트가 겹친다 | 고르지 않음 |
| 파일 대역 값을 데모 값 파일에 늘 켜 둔다 | 시험 준비가 짧다 | 컨테이너 `env`가 Secret 값보다 앞서 F-06-6의 실제 제공자 경로를 덮는다 | 고르지 않음 |
| 확정 사건을 시험이 Kafka에 직접 넣는다 | S1이 필요 없다 | 주문 원장·`notice-view`·purchase 릴레이의 Avro 인코딩을 건너뛰어 T2가 약속한 한 줄기가 아니다 | 고르지 않음 |
| 무대 안 흉내 푸시 서비스로 실제 HTTPS 전송 | 서버의 전송기까지 본다 | 등록·전송 검사(https 443·허용 호스트·공인 주소)를 무대에서 열어야 해 제품 검사를 약하게 만든다 | 고르지 않음 |
| `pushManager.subscribe()`로 브라우저 구독 | 브라우저 구독 흐름을 본다 | kind에서 FCM 등록이 되지 않는다 | 고르지 않음(단위 시험 FE-T48이 화면 흐름을 본다) |

## 결과와 트레이드오프

- 세 기능의 kind 확인이 데모 무대 하나와 Docker 창 하나(무대 다시 세우기 포함 40~50분 [추정])에 모인다. 데모 무대가 다른 폴더에서 세운 것이면 이 작업 폴더에서 다시 세우므로 그 폴더의 데모 캐시(접속 정보·데모 비밀)가 낡는다.
- 영구로 고친 무대 몫(identity 릴레이·토픽·core gRPC 포트)은 S1~S9 시연과 다른 kind 시험에도 쓰인다.
- 브라우저가 푸시 서비스에서 받는 구간과 Solapi의 실제 판정은 흉내다. 실제 발송은 T4로 남는다.
- 이 kind 시험은 CI에서 돌지 않는다(데모 무대 전제, F-02-6 T3 시험과 같다).

## 되돌릴 조건

- 이 PC에서 데모 무대를 둘 띄울 수 있게 되거나(포트·출처를 실행 때 정함) 확정 주문을 시드로 만들 수 있게 되면 결정 1을 다시 본다.
- Solapi 실제 계정으로 동기 응답·결과 보고 모양을 확인하면(T4) 흉내 서버의 응답을 그 모양으로 고치고 결정 6의 [가정]을 지운다.
- 확인: `python -X utf8 tools/doc-check/check_all.py`, 각 계획의 게이트.
