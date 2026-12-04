# 작업 계획: F-03-7-demo — 데모 모드 ops-svc 무대에서 접속기록 자기 점검(시연) 성공 흐름 보기

- **무엇**: `docs/BUILD_ORDER.md` 단계 줄 OPS-400(721행) 꼬리 '목표 안 남은 것(ADR-0418)'의 **T2 — 데모 무대에서 자기 점검 성공 흐름 보기** 하나만 끝내는 작업 목록이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리킨다. 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 관제 콘솔에는 '접속기록 점검'이 있다. 관리자들이 개인정보를 어떻게 보고 내려받았는지 매달 훑어 이상한 건(이상 건)을 찾아 닫는 일이다. 자기 기록에서 나온 이상 건은 다른 commander(관제 최고 권한자)가 닫아야 한다. 다만 commander가 한 명뿐인 시연(데모) 환경에서만은 본인이 닫을 수 있고, 그 기록에 '자기 점검(시연)' 표시가 남는다(소유자 결정, ADR-0162 결정 2). 운영 설정에서 막히는 쪽은 앞 묶음 F-03-7-close가 실제 무대로 보았다(T2-13). 남은 것은 **데모 모드로 띄운 관제 서버(ops-svc)에서 본인 종결이 실제로 받아들여지고, 화면과 기록에 '자기 점검(시연)'이 보이는 것**을 실제 서버와 실제 브라우저로 보는 일이다. 무대(시험용으로 진짜 서버들을 띄운 자리)는 kind(내 PC 안의 작은 쿠버네티스)가 아니라 Docker 무대 `tools/web-checks/console-commands/stage.mjs`에 켜기 값 하나를 더해 쓴다.
- **한 줄 결론(먼저 읽을 것)**: 코드를 읽어 보니 **지금 코드로는 데모 모드 ops-svc를 로컬 어디에서도 띄울 수 없다.** 데모 모드 ops-svc는 Kafka(서비스 사이에 사건을 나르는 우편함)가 꼭 있어야 하는데, 공용 뼈대 `kafkaAuthFromEnv`가 `PEAKET_ENV=demo`에서는 AWS MSK IAM 인증만 받고 평문(암호화·인증 없는) Kafka를 거절한다. 로컬 Docker 무대의 Kafka도, kind의 Kafka(Strimzi `tls: false`)도 평문이다. 그래서 감독 결정(아래 '감독에게' 1)이 있어야 시험 담당이 시작할 수 있다. 이 계획은 추천안 (가)(공용 뼈대가 데모에서만 '명시한 평문'을 받게 하는 작은 고침과 ADR)를 전제로 나머지를 적었다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 develop `61b2d136b`. 같은 갈래의 F-03-7-close(R-871)·F-02-5-close(R-873)가 합쳐진 트리다. 콘솔 데모 빌드 값(`PEAKET_CONSOLE_DEMO=1` → 빌드 정의 `__CONSOLE_DEMO__`)은 F-03-7-close가 이미 이었다(`apps/console-host/webpack.config.mjs:172-173`, `apps/console-host/src/shared/lib/demo-build.ts`).
- **묶음 ID와 차례**: 묶음 ID `F-03-7-demo`. F-03-7 기능 행은 B등급이다(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록. 구현 뒤 리뷰 없음, `Batch-Order` 꼬리말 없음).
- **정본**: `docs/features/control-tower.md` §9 '접속기록 점검(FR-064)'(264행)·C-T60(551행)·C-T24, ADR-0162 결정 2, `docs/devops.md` §4.3 '그 밖의 정책'(데모 환경 표시와 같은 설정값), `docs/security/internal-management-plan.md` §2 제1호·§4.3 1·§4.5, `docs/design/d5-screen-blueprint.md` 3340행(SCR-032 '접속기록 점검 · 데모 환경'), openapi `createOpsComplianceAccessFindingResolution`(6425행), ADR-0418 결정 3(T2·D·T4 판별), `docs/streaming.md` §2.6 MSK IAM 인증(132행), `docs/architecture.md` §8.3 '전송 구간 암호화 강제'(1064행).

## 감독에게

1. **[막힘 — 감독 결정 필요] 데모 모드 ops-svc는 평문 Kafka로 뜨지 않는다**
   - 사실(코드): ops-svc는 시작할 때 제어 토픽 소비(`startServiceControlSync`, `services/ops-svc/src/main.ts:472`)와 명령 사건 소비자(`kafkaConsumersFromEnv`, `main.ts:562`)를 켠다. 둘 다 `PEAKET_KAFKA_BROKERS`가 없으면 local·ci만 꺼진 채 뜨고, demo는 시작 실패다(`packages/platform/src/stream-worker.ts:1044-1061`, `services/ops-svc/src/consumers/config.ts:7·14-18`). 브로커 주소가 있으면 둘 다 `kafkaAuthFromEnv`를 부르는데(`stream-worker.ts:1069`, `consumers/config.ts:26`), 이 함수는 `PEAKET_KAFKA_AUTH`가 없을 때 local·ci만 평문을 주고 그 밖(demo 포함)은 던진다(`packages/platform/src/msk-iam.ts:61-70`). `msk-iam`을 주면 AWS 역할을 맡아(STS) 토큰을 만들고 TLS·OAUTHBEARER로 붙는다(`docs/streaming.md` 132행). 이 규칙은 시험으로 고정돼 있다(`packages/platform/test/msk-iam.test.ts:143-147`, "local·ci가 아닌 환경에서 인증 값이 빠지면 평문으로 붙지 않는다(코드 리뷰 2026-11-01, 전송 구간 암호화 강제)").
   - 그래서: Docker 무대의 Kafka(`apache/kafka:3.9.2`, `stage-apply.mjs:109-139` 모두 PLAINTEXT)든 kind의 Kafka(`deploy/local/kafka.yaml:34-37` `tls: false`)든 데모 모드 ops-svc는 `PEAKET_ENV=demo에서는 PEAKET_KAFKA_AUTH(msk-iam)가 있어야 한다`로 시작에서 멈춘다. F-03-7-close '감독에게' 2의 판단("로컬 kind에는 Kafka·Redis가 있어 `PEAKET_ENV=demo` 무대도 T2로 할 수 있다")은 이 규칙을 놓쳤다.
   - 길 넷:
     - **(가) 추천 — 데모에서만 '명시한 평문'을 받는다**: `kafkaAuthFromEnv`가 `PEAKET_KAFKA_AUTH=plaintext`[이름 제안]를 `PEAKET_ENV`가 local·ci·demo일 때만 받아 평문을 고른다. 값이 비면 demo는 지금처럼 시작 실패(기존 시험 `msk-iam.test.ts:143-147` 그대로 통과), staging·prod의 `plaintext`는 시작 실패다. 고칠 곳은 `packages/platform/src/msk-iam.ts` 몇 줄과 플랫폼 단위 시험 하나, `docs/streaming.md` §2.6 132행의 "값이 없으면 평문이다(로컬·CI)" 한 구절, 새 ADR 하나다. 까닭: ① 조용한 평문 폴백은 여전히 막힌다(값을 일부러 적어야 한다). ② 스테이징·운영 네임스페이스는 배포 정책이 `PEAKET_ENV` 일치를 보고 데모 표시 ops-svc를 거부한다(`docs/devops.md` §4.3 '그 밖의 정책', `peaket-pod-baseline`). ③ 정본은 이미 로컬·CI·데모 실행의 클러스터 안 통신을 평문으로 적었다(`docs/architecture.md` 1064행 "포트폴리오의 로컬·CI·데모 실행은 메시 없이 돌아 클러스터 안이 평문이다"). ④ 면접 데모 D도 ADR-0410 결정 3에서 'Kafka 호환 단일 노드 등 [가정]'의 작은 대체물을 열어 두어, 그때도 같은 고침이 필요할 수 있다. 비용: `packages/platform`을 바꾸므로 플랫폼 빌드·단위 시험이 필요하다(함수 모양은 그대로라 서비스 코드는 바뀌지 않는다). 보안 규칙(전송 구간 암호화)을 데모에서 느슨하게 하는 결정이라 **새 ADR을 감독이 승인하고, 소유자 확인을 권한다.**
     - (나) 이 T2를 '막힘'으로 적고 면접 데모 D(클라우드, `deploy/envs/demo`, `PEAKET_ENV=demo`)로 넘긴다: 코드는 바꾸지 않는다. 대신 D 작업이 MSK(또는 TLS·인증을 갖춘 대체물)를 띄워야 하고 면접 기간에만·예산 5만 원 안이다(메모 '데모 면접 기간만'). OPS-400 꼬리는 `D — 데모 무대 자기 점검 성공 흐름(맡을 행 F-…)` 또는 `막힘(ADR-0418): …(대기: 데모 Kafka 인증 결정)`이 된다.
     - (다) 비추천 — ops-svc 시작 조립을 무대 안에서 흉내 낸다: `AppModule.register({ compliance: { demoMode: true } })`(`services/ops-svc/src/app.module.ts:311-313`의 명시 값)를 쓰는 무대 전용 시작 파일로 `PEAKET_ENV=local` ops-svc를 띄운다. 서버의 데모 판정(`PEAKET_ENV=demo`)과 감사 기록의 데모 표시(`modules/audit/audit.ts:35-37`)를 실제로 거치지 않아 C-T60 '같은 설정값'을 보지 못하는 가짜다. 서비스 시작 파일(`main.ts`, 640행)을 따로 베껴 두게 되어 둘이 갈라진다.
     - (라) 불가 — 로컬 Kafka에 TLS·OAUTHBEARER를 켜고 흉내 STS로 MSK IAM 토큰을 받게 한다: 토큰은 MSK가 검증하는 AWS 서명 주소라 일반 Kafka 브로커가 검증할 길이 없다(브로커에 따로 만든 자바 검증기가 필요). 하지 않는다.
   - (가)를 고르면 시험 담당은 기준 트리에서 시작할 수 있다(새 시험은 무대 플래그가 없어 실패한다, '실패 확인' 예상). (나)를 고르면 이 계획은 닫고 감독이 OPS-400 꼬리를 고친다. (가)의 ADR 번호는 구현 담당이 커밋 직전 `docs/adr`의 마지막 번호(지금 `0429`, 다른 갈래가 더할 수 있음)를 보고 정한다.

2. **[확인] 이 무대가 ADR-0418 결정 3의 T2로 인정되는가 — 인정된다(조건 하나)**
   - 근거: ADR-0418 결정 3은 T2를 "이 PC의 kind·Docker·브라우저(세 엔진)·흉내 서버로 하는 확인"으로 적고, 예로 "실제 서버를 띄운 무대의 화면"을 든다. 이 묶음은 이 PC의 Docker 무대에서 실제 ops-svc(데모 모드)·identity-svc·core-svc·받는 쪽 넷과 운영 빌드 콘솔(데모 빌드 값만 켬)을 띄우고 Playwright로 누른다. 클라우드 실서비스·실기기·유료 부하가 없으니 T4가 아니고, '같은 차트로 면접 기간에만 띄우는 데모'(D)도 아니다.
   - '데모 환경'의 정의: 정본은 "데모 환경(데모 오버레이로 띄운 환경, 감사 로그의 데모 환경 표시와 같은 값)"(control-tower 264행)이고, devops §4.3은 "이 표시는 감사 로그의 데모 환경 표시와 같은 설정값이고, 켜져 있으면 ops-svc가 … 본인 종결을 받는다"라고 적는다. 판정은 설정값(`PEAKET_ENV=demo`, `app.module.ts:311-313`)으로 갈린다. 무대는 그 값을 ops-svc에 그대로 주고, 시험은 서버가 그 값으로 남기는 감사 기록의 데모 표시(`payload.demo: true`)까지 읽어 '같은 설정값'임을 확인한다(§6 T2-15 ②).
   - 조건(감독 확인): '데모 오버레이로 띄운 환경'의 글자대로는 이 무대가 오버레이가 아니다. 그런데 로컬 kind 데모 오버레이는 ops-svc를 `PEAKET_ENV: local`로 띄우고(`deploy/envs/local/demo/ops-svc.yaml:1·13`, BAT-087 결정: demo로 두면 bundle·identity·웹이 막힘), 클라우드 데모 오버레이(`deploy/envs/demo`)는 아직 값이 없다(`deploy/envs/demo/README.md:3`). 그래서 지금 `PEAKET_ENV=demo` ops-svc가 뜰 수 있는 로컬 자리는 이 무대뿐이다. 이 무대의 다른 서비스(identity·core·bundle)는 `local` 그대로 둔다(BAT-087이 적은 막힘 셋을 건드리지 않는다). 감독이 이 해석을 받으면 T2로 기록한다.
   - 참고(정본 어긋남, 이 묶음에서 고치지 않음): 로컬 kind 데모(면접 때 띄우는 로컬 경로)는 ops-svc가 local이라 SCR-032 '자기 점검(시연)'을 보일 수 없다. 화면은 데모 빌드 값으로 그 자리를 열지만 서버가 403으로 막는다. 로컬 데모에서 이 흐름을 보이려면 오버레이의 `PEAKET_ENV`를 바꾸는 결정(BAT-087 결정 되돌림)이 필요하다. 감독 정리 목록 후보다.

3. **[판단 남음] '점검 보고 요약'은 제품에 없다**: C-T60 통과 기준은 "SCR-032 이상 건 줄과 점검 보고 요약에 그 표시가 보인다"이다. 그런데 점검 보고 요약(점검자가 점검을 마친 날 책임자에게 보내는 요약, internal-management-plan §4.5 180행)을 만들거나 보여 주는 서버 경로·화면이 없다(`grep -rn "보고 요약\|selfReviewDemo"` 결과: 서버는 이상 건 보기·종결 응답·감사 기록 세 곳뿐이고, 콘솔은 이상 건 줄의 배지와 안내 글뿐이다 — `services/ops-svc/src/modules/compliance/application/compliance-views.ts:214·227`, `access-reviews.ts:69·82·84`, `apps/console-host/src/pages/compliance/ui/connected/AccessReviewPanel.tsx:127·132`). 이 묶음은 **SCR-032 이상 건 줄·종결 기록(DB)·종결 응답·감사 기록**까지 보고, '점검 보고 요약'은 OPS-400 꼬리에 남긴다(T1, 맡을 행 없음 — 감독 정리 목록 후보). 감독이 다르게 정하면(예: 월 점검 완료 뒤 점검 상세 머리를 요약으로 본다) 시험 리뷰 전에 이 계획을 고친다.

4. **엔진은 Chromium·Firefox(추천)**: 이 흐름에는 재인증·패스키가 없다(종결 경로는 `@Roles(['commander'])`뿐, `services/ops-svc/src/modules/compliance/inbound/compliance-access-review.controller.ts:62-64`). 그래서 Chromium만 되는 패스키 가상 인증기가 필요 없고 Firefox도 끝까지 돈다. 짝인 T2-13(운영 설정 막힘)과 같은 두 엔진이라 '같은 데이터를 둔 운영 설정과 데모 환경'(C-T60 판정 글)을 같은 엔진으로 견줄 수 있다. WebKit은 빼다: HTTP 무대에서는 `__Host-` 쿠키를 저장하지 못해 HTTPS 무대와 HTTPS 콘솔 빌드가 따로 필요하고(F-03-7 T4), 이 흐름엔 엔진마다 다른 브라우저 기능(키보드 단축키·WebAuthn 등)이 없다. C-T60·d5 SCR-032 행은 엔진 수를 정하지 않는다.

5. **같은 갈래 파일과 겹침**: 이 묶음은 무대 덧붙임을 새 파일 `console-commands/stage-demo.mjs`에 모으고, `stage.mjs`에는 플래그를 읽어 그 파일을 부르는 몇 줄과 ops 환경 값 덧붙임만 더한다(F-02-5-close의 `stage-apply.mjs`와 같은 꼴). `stage-apply.mjs`는 고치지 않는다(Kafka 띄우기 40줄 남짓을 `stage-demo.mjs`에 따로 둔다, §7 2). 그래서 적용 확인 무대(`console-apply`, 한 번에 15~20분)를 회귀로 다시 돌리지 않는다.

6. **하지 않음**: 운영 묶음에 데모 빌드 값이 섞이지 않게 막는 검사(FE-T21)와 데모 막대(C-T47 ②)는 BAT-375 몫이다. 데모 표시 ops-svc를 스테이징·운영 정책이 거부하는지(C-T60 셋째 몫)는 BAT-085 정책 시험(KV-05)이 맡는다. 로컬 kind 데모 오버레이의 `PEAKET_ENV`(2의 참고), 점검 보고 요약 만들기(3), ops-svc DB 마이그레이션, 계약(`docs/api/**`)·생성물, 성능 측정.

7. **Docker와 메모리**: kind는 쓰지 않는다(감독 지시: 이 PC 여유 메모리 약 4GB, 다른 갈래 kind가 떠 있음). 무대는 PostgreSQL·Valkey·Kafka 컨테이너 셋과 Node 프로세스(bundle·identity·core·ops·미리보기)다. Kafka 브로커 힙은 `stage-apply.mjs:42`와 같은 상한 [가정]으로 둔다. 메모리 어림 2.5~3GiB [가정]. 시험 담당·구현 담당은 공통 규칙대로 `docker` 잠금 안에서 한 번에 하나만 돌리고, 끝나면 컨테이너·볼륨을 지운다.

8. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다, F-03-7-close와 같다).

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| D-1 | 데모 모드 ops-svc의 Kafka 인증(감독에게 1) | (가) `PEAKET_KAFKA_AUTH=plaintext`[이름 제안]를 local·ci·demo에서만 받는다. 새 ADR, 소유자 확인 권함 | **(가)로 정함 — 소유자 결정 2026-12-04 '허용하고 진행'**. 값 이름은 `PEAKET_KAFKA_AUTH=plaintext`, staging·prod에서는 거절, 값이 비면 demo는 지금처럼 실패. 구현 담당이 새 ADR을 쓴다 |
| D-2 | 이 Docker 무대를 C-T60 데모 쪽 T2로 인정(감독에게 2) | 인정. 판정은 설정값 `PEAKET_ENV=demo`와 감사 기록 데모 표시로 본다 | 인정(감독 결정 2026-12-04). 로컬 kind 데모가 ops-svc를 `local`로 띄우는 어긋남은 감독 정리 목록 후보로 기록에 적는다 |
| D-3 | '점검 보고 요약'(감독에게 3) | 이 묶음에서 보지 않고 OPS-400 꼬리에 T1(맡을 행 없음)로 남긴다 | 추천대로(감독 결정 2026-12-04) |
| D-4 | 엔진(감독에게 4) | Chromium·Firefox | 추천대로(감독 결정 2026-12-04) |
| D-5 | 배포에서 평문 값 막기(전체 감독 조건 2026-12-04) | — | **이 묶음에 더한다**(전체 감독 결정): 운영·스테이징(데모 밖) 파드 컨테이너 env에 `PEAKET_KAFKA_AUTH=plaintext`가 있으면 Kyverno `peaket-pod-baseline`이 거절(staging·prod Deny, demo Audit). 원천 `deploy/policies/kyverno/policy-values.yaml`·생성기 `tools/ci/kyverno-policies.mjs`, 시험 먼저: 정책 정적 시험(`deploy/policies/test/kyverno-policies.test.mjs` KV-05 사례)과 kind 입장 시험(`tools/local/e2e/kyverno.e2e.mjs`, Docker 차례·메모리 날 때). 초기 컨테이너도 보는지 함께 본다(구현 담당 확인: 지금 규칙은 `spec.containers`만 본다) |

## 계획

### 1. 범위와 비목표

**한다(T2는 이 PC의 Docker 무대와 Playwright)**

1. **무대 덧붙임 '데모 모드 ops-svc'**: 플래그 `PEAKET_CONSOLE_STAGE_DEMO=1`[이름 제안, core 켜기 `PEAKET_CONSOLE_STAGE_CORE=1`과 같은 꼴]을 켜면 무대가 Kafka 컨테이너 하나와 ops-svc가 읽는 토픽을 만들고, ops-svc를 `PEAKET_ENV=demo`와 데모가 요구하는 값(§3)으로 띄운다. 다른 서비스는 그대로 local이다. 끄면 지금 무대와 같다.
2. **성공 흐름 시험(T2-15)**: 데모 빌드 콘솔(`PEAKET_CONSOLE_DEMO=1`)과 데모 모드 ops-svc 무대에서, commander가 자기 계정이 대상인 접속기록 이상 건을 SCR-032에서 [자기 점검(시연)으로 종결]하면 서버가 200이고, 종결 기록(DB `access_finding.self_review_demo`)·SCR-032 이상 건 줄·감사 기록에 '자기 점검(시연)'이 남는지 Chromium·Firefox로 본다. 같은 점검의 남이 대상인 이상 건은 보통 종결이고 '자기 점검(시연)'이 아닌 것을 대조로 본다.
3. **(가)를 고른 경우 공용 뼈대 고침**: `kafkaAuthFromEnv`가 local·ci·demo에서 `PEAKET_KAFKA_AUTH=plaintext`를 받는다(감독에게 1). 단위 시험 하나를 시험 담당이 먼저 쓴다(ST-T14 ④, §6).
4. 실제 무대로 드러나는 제품 결함은 고친다(지금 코드로 찾은 결함은 1의 Kafka 인증 하나다).

**하지 않는다**

- 점검 보고 요약(감독에게 3), FE-T21·데모 막대(BAT-375), Kyverno 정책 시험(BAT-085), 로컬 kind 데모 오버레이(감독에게 2 참고), 서비스 DB 마이그레이션, 계약·생성물, `stage-apply.mjs`, 기존 spec(`compliance-actions.spec.mjs` 등) 고치기, WebKit, 성능 측정.
- 서비스 코드에 시험용 분기를 넣지 않는다. 데모 판정은 지금처럼 `PEAKET_ENV=demo` 하나다(따로 켜는 값을 만들지 않는다, devops §4.3 '같은 설정값', F-03-7-close §6 4).

### 2. 현재 상태(2026-12-04, `61b2d136b`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 서버 본인 종결 판정 | 대상이 본인이고 데모 모드가 아니면 403 `access-finding-self-resolution`. 데모 모드면 받아 `selfReviewDemo: true`로 저장하고, 감사 사건 `ACCESS_FINDING_RESOLVED`의 detail에 `selfReviewDemo`를 싣고, 응답에 `selfReviewDemo`를 준다 | `services/ops-svc/src/modules/compliance/application/access-reviews.ts:56-84` |
| 데모 모드 원천 | 명시 값이 없으면 `PEAKET_ENV`가 정확히 `demo`일 때만 켠다(두 조립 모두) | `services/ops-svc/src/app.module.ts:311-313·643·741` |
| 감사 기록 데모 표시 | `PEAKET_ENV=demo`면 감사 체인 기록 payload에 `demo: true`를 더한다 | `services/ops-svc/src/modules/audit/audit.ts:31-37·65·116`, 표 `audit_chain.record_json`(마이그레이션 0012) |
| 감사 기록 모양 | `recordType`=사건 이름, `recordId`=이상 건 ID, `payload`=`{ recordId, actorId, role, rule, action, selfReviewDemo }` | `services/ops-svc/src/modules/compliance/adapters/audit-compliance.ts:21-28` |
| 종결 경로 | `POST /v1/ops/compliance/access-findings/{findingId}/resolution`, commander만, 재인증 없음 | `inbound/compliance-access-review.controller.ts:62-64`, openapi 6425행 |
| 콘솔 데모 판정 | `ConnectedPage`가 `isDemoBuild()`(빌드 정의 `__CONSOLE_DEMO__`)를 접속기록 패널의 `demo`로 넘긴다 | `apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx`, `src/shared/lib/demo-build.ts`, `webpack.config.mjs:172-173` |
| 콘솔 데모 그림 | 머리 배지 '데모 환경', 본인 이상 건 안내 글(d5 3340행 글), 단추 '자기 점검(시연)으로 종결', 종결된 줄의 배지 '자기 점검(시연)' | `pages/compliance/ui/connected/AccessReviewPanel.tsx:94·113·127·131-133·148-150` |
| 무대 ops 환경 | `PEAKET_ENV: 'local'` 고정. Kafka·재인증 Redis·테넌트 Redis·파트너 DB 주소 없음. 내부 토큰·core 주소는 core를 켰을 때만 | `tools/web-checks/console-commands/stage.mjs:431-458` |
| 무대 Kafka | 적용 확인 덧붙임(`PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`)만 띄운다. 그 ops-svc에는 Kafka 주소를 주지 않는다(릴레이만 무대 안에서 돈다) | `stage-apply.mjs:109-161·438`, `stage.mjs:1031-1034·1040` |
| 무대 Docker 자리·접두사 | 환경 값 `PEAKET_STAGE_DOCKER_SLOT`·`PEAKET_STAGE_DOCKER_OWNER`, 컨테이너 이름 접두사 `gate-f034-`(시작할 때 남은 것을 지움) | `stage.mjs:45-47·171-183` |
| 운영 설정 짝 시험 | T2-13이 같은 꼴의 픽스처로 운영 설정 막힘(403·`self_review_demo=false`·'자기 점검(시연)' 0개)을 본다 | `tools/web-checks/console-commands/compliance-actions.spec.mjs:432-524` |
| 점검 보고 요약 | 없음 | 감독에게 3 |
| Kafka 인증 | demo는 `msk-iam`만, 평문은 local·ci만 | `packages/platform/src/msk-iam.ts:61-70`, 감독에게 1 |

### 3. 데모 모드 ops-svc가 요구하는 환경 값(코드로 확인한 목록)

`PEAKET_ENV=demo`는 운영으로 보는 값(`prod`·`staging`, `packages/platform/src/config.ts:8`)이 아니지만, 많은 조립이 'local·ci만 없이 뜬다'라서 demo에서는 값을 요구한다. 지금 무대가 local ops-svc에 주는 값(`stage.mjs:431-458`) 위에 아래를 더한다. 값 자체(비밀)는 무대가 실행마다 만들고 로그·`/stage/status`에 싣지 않는다.

| 값 | 왜 필요한가(없으면) | 자리 | 무대가 줄 값 |
| --- | --- | --- | --- |
| `PEAKET_ENV=demo` | 데모 판정(이 묶음의 목적) | `app.module.ts:311-313` | `demo` |
| `NODE_ENV`가 `production`이 아님 | `production`이면 운영으로 본다 | `config.ts:73-75` | 무대 프로세스에서 물려받는 값을 쓰지 않고 `development`[가정]로 덮는다 |
| `PEAKET_KAFKA_BROKERS` | 제어 토픽 소비·명령 사건 소비자가 demo에서 필수(없으면 시작 실패) | `stream-worker.ts:1044-1061`, `consumers/config.ts:14-18` | 무대 Kafka `127.0.0.1:<빈 포트>` |
| `PEAKET_KAFKA_AUTH` | demo에서 값이 없으면 시작 실패. `msk-iam`은 로컬에서 불가 | `msk-iam.ts:61-70` | (가)를 고르면 `plaintext`[이름 제안]. **감독에게 1이 정해야 한다** |
| `PEAKET_REAUTH_REDIS_URL` | 재인증 jti Redis. demo에서 JWKS와 함께 필수 | `services/ops-svc/src/reauth-wiring.ts:5-13`, `main.ts:193-194` | 무대 Valkey 주소 |
| `PEAKET_TENANT_REDIS_URL` | 테넌트 한도 Redis. staging·prod·demo에서 필수 | `packages/platform/src/tenant-rate-limit.ts:35-41`, `main.ts:197` | 무대 Valkey 주소 |
| `PEAKET_INTERNAL_TOKEN` | 내부 HTTP 공유 토큰. local·ci 밖에서 없으면 모듈 시작 실패 | `packages/platform/src/auth.ts:111-115`, `service.ts:191` | 무대 내부 토큰(core-svc와 같은 값) |
| `PEAKET_INTERNAL_GRPC_TOKEN` | 내부 gRPC 토큰. local·ci 밖에서 필수 | `packages/platform/src/internal-grpc.ts:21-27`, `main.ts:100` | 지금 값 그대로(`stage.mjs:450`) |
| `PEAKET_LOG_PSEUDONYM_KEY` | 로그 가명 키(32바이트 base64). local·ci 밖에서 필수 | `packages/platform/src/pseudonym.ts:47-62` | 지금 값 그대로(`stage.mjs:449`) |
| `PEAKET_PARTNER_DATABASE_URL` | 파트너 경로 DB 풀. local·ci 밖에서 필수이고, 있으면 시작 때 그 접속 사용자가 `ops_partner` 구성원이고 `ops_app`·특권·표 소유자가 아닌지 본다 | `services/ops-svc/src/event-cancellation-wiring.ts:34-55`, `adapters/db/database-role.ts:20-33`, `main.ts:116-120` | 무대가 ops DB에 로그인 사용자 하나를 만들어(`CREATE USER … NOSUPERUSER NOBYPASSRLS; GRANT ops_partner TO …`, core 로그인 `stage.mjs:556-563`과 같은 꼴, 그룹 역할은 ops 마이그레이션 0015가 만든다) 그 주소를 준다 |
| `PEAKET_CORE_HTTP_URL` | core 회차 상태 반영 주소. local·ci 밖에서 필수 | `event-cancellation-wiring.ts:77-90`, `main.ts:224` | core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)의 core 주소. 그래서 데모 플래그는 core 켜기를 요구한다(§5.1) |
| 제어 gRPC 받는 쪽 넷 주소 | local·ci 밖에서 하나라도 없으면 시작 실패 | `services/ops-svc/src/adapters/control-targets.ts:18·58-82` | 지금 값 그대로(`stage.mjs:439-442`) |
| `PEAKET_IDENTITY_JWKS_URL` | 재인증 검증 JWKS. demo에서 필수 | `reauth-wiring.ts:5` | 지금 값 그대로(`stage.mjs:437`) |
| `PEAKET_POD` | 소비자 클라이언트 이름(없으면 HOSTNAME) | `main.ts:566`, `stream-worker.ts:1070` | `gate-f037-ops-demo`[가정] |

- 토픽: 자동 토픽 만들기를 끈 Kafka에 ops-svc가 읽는 토픽 다섯을 미리 만든다. 제어 토픽 둘(`control.settings`, `control.sessions-terminated`)은 둘 다 끝까지 읽어야 `/ready`가 200이다(`stream-worker.ts:1087-1089`). 소비자 토픽 셋은 `ops.command-events`·`support.cases-requested`·`audit.data-accessed`다(`services/ops-svc/src/consumers/start.ts:53·68`). 이름은 코드에서 읽는다(ops-svc 빌드의 `dist/consumers/index.js`가 내보내는 `OPS_COMMAND_EVENTS_TOPIC`·`CS_CASES_REQUESTED_TOPIC`·`DATA_ACCESSED_TOPIC`, 제어 토픽은 `tools/local/v1-objects.mjs`의 목록). 만드는 인자는 `kafkaTopicArgs`로 만들 수 있으면 그것을 쓰고(압축 설정이 붙는 `control.settings` 포함), 목록 밖 토픽은 파티션 1 [가정]로 만든다.
- 필요 없음(코드로 확인): 공휴일 달력 파일(staging·prod만, `modules/cases/domain/business-calendar.ts:12·123`), 추가 검증 이의 queue·trust gRPC(staging·prod만, `cs-appeal-wiring.ts:18`), 문의 답변 core gRPC(staging·prod만, `modules/cases/wiring.ts:7`), 적용 확인 Prometheus 주소(운영으로 보는 환경만, `prometheus-settings-probe.ts:128`), 관제 흐름 원천(demo는 열린 환경, `modules/live/live-wiring.ts:18·47`), 감사 체인 KMS·앵커 버킷(demo는 열린 환경, `modules/audit/config.ts:26·71·95`).
- 위 목록 밖에서 시작이 요구하는 값이 더 나오면 구현 담당이 시작 실패 글을 보고 더하고, 더한 것을 README에 적는다[확인 필요: 실제 시작은 시험·구현 담당이 Docker로 확인].
- 데모에서 꺼지는 것(이 흐름과 상관없음): 명령 4·6의 가짜 엣지 포트(local·ci만, `main.ts:179-181`), 결제사 흉내 판정(`main.ts:412` `simulatorPg`).

### 4. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `tools/web-checks/console-commands/self-review-demo.spec.mjs`(새) | T2-15 ①~③(§6) | 시험 |
| `tools/web-checks/playwright.console-demo.config.mjs`(새) | 새 spec만, Chromium·Firefox, 무대 플래그를 켜는 `webServer.env`(§5.3) | 시험 |
| `tools/web-checks/package.json` | scripts에 `console-demo` 한 줄(의존성·잠금 파일은 바꾸지 않는다) | 시험 |
| `packages/platform/test/msk-iam.test.ts` | (가)일 때만: ST-T14 ④ 한 시험 더하기(기존 시험은 고치지 않는다) | 시험 |
| `tools/web-checks/console-commands/stage-demo.mjs`(새) | 데모 덧붙임 전부: Kafka 컨테이너·토픽, 파트너 DB 로그인, ops 데모 환경 값, 상태 칸, 정리 | 구현 |
| `tools/web-checks/console-commands/stage.mjs` | 플래그 읽기·조합 검사, `stage-demo.mjs` 싣기, `opsEnvOf`에 데모 값 얹기(다시 띄울 때도), `statusView`의 `demo` 칸, `shutdown`·`exit` 정리, `removeStaleContainers`가 같은 접두사로 지우는지 | 구현 |
| `tools/web-checks/console-commands/README.md` | 새 절 '데모 모드 ops-svc 무대(F-03-7-demo)': 빌드(데모 콘솔)·실행·잠금·운영 빌드로 되돌리기·한계 | 구현 |
| `packages/platform/src/msk-iam.ts` | (가)일 때만: `PEAKET_KAFKA_AUTH=plaintext`를 local·ci·demo에서 받음 | 구현 |
| `docs/streaming.md` | (가)일 때만: §2.6 132행 "값이 없으면 평문이다(로컬·CI)" 구절에 데모의 명시 평문을 한 구절 더함 | 구현(플랫폼 고침과 같은 커밋) |
| `docs/adr/NNNN-<요약>.md`(새) | (가)일 때만: 데모 Kafka 명시 평문 결정. 번호는 커밋 직전 정한다 | 구현(같은 커밋) |
| `docs/review/browser-check/F-03-7/actual-server-demo.md`(새, 예정)와 갈무리 | 결과 기록(§9) | 구현(게이트를 돈 뒤) |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `services/**`(ops-svc 포함), `apps/**`(콘솔은 F-03-7-close가 끝냄), `stage-apply.mjs`, 기존 spec·설정, `docs/api/**`·생성물, 마이그레이션, `deploy/**` | — |

- 시험·구현 경계: roles-check는 구현 커밋이 시험 파일(이름이 `*.test.*`·`*.spec.*`이거나 `test/`·`test-int/`·`e2e/` 폴더 아래)을 바꾸면 실패한다. Playwright 설정·`package.json` scripts는 시험 파일 꼴이 아니지만 '어떤 시험을 어느 엔진으로 돌리나'를 정하는 장치라 시험 담당이 만든다(F-03-7-close §3 끝과 같다). 구현 담당은 그 둘을 고칠 일이 생기면 '시험 이의'로 올린다.
- 콘솔 코드(`apps/console-host`)는 바꾸지 않는다. 시험이 화면 결함을 드러내면 구현 담당이 까닭과 함께 '시험 결과'에 적고 감독에게 알린다(범위가 바뀐다).

### 5. 공개 인터페이스(시험이 기댈 이름)

#### 5.1 무대가 시험에 주는 것(`node console-commands/stage.mjs`)

- 포트는 그대로다: 미리보기 4280, 무대 제어 4281.
- 플래그(이름 제안): **`PEAKET_CONSOLE_STAGE_DEMO=1`**. 정확히 `'1'`일 때만 켠다. 켜면:
  - `PEAKET_CONSOLE_STAGE_CORE=1`이 아니면 무대가 컨테이너를 띄우기 전에 멈춘다(글 'PEAKET_CONSOLE_STAGE_DEMO=1은 PEAKET_CONSOLE_STAGE_CORE=1과 함께 쓴다(데모 ops-svc는 core 주소가 필수다)').
  - `PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1`과 함께면 멈춘다(Kafka가 둘이 되고, 적용 확인의 `commander2`가 'commander 한 명'인 데모 전제(C-T60)를 깬다).
  - HTTPS 무대(`PEAKET_CONSOLE_COMMANDS_HTTPS=1`)와 함께 쓰는 것은 막지 않지만 이 묶음은 쓰지 않는다.
- `GET /stage/status`에 더해지는 칸: **`demo: { enabled: boolean, ready: boolean, opsEnv: 'demo' | 'local' }`**. 플래그가 꺼져도 `{ enabled: false, ready: false, opsEnv: 'local' }`로 늘 있다(core 칸과 같은 꼴). `ready`는 Kafka 준비·토픽 만들기·데모 ops-svc `/ready` 200이 모두 끝났을 때 참이다. `opsEnv`는 무대가 ops-svc에 준 `PEAKET_ENV` 값이다. Kafka 주소·로그인 비밀번호·토큰은 싣지 않는다.
- 계정은 지금 셋 그대로다(`commander`·`operator`·`viewer`, `status.accounts.<key>.id`). commander는 한 명이다.
- PostgreSQL 컨테이너(`status.postgres.containerId`, 슈퍼유저 `postgres`)의 `ops` DB를 시험이 psql로 읽고 쓴다(T2-13과 같다).
- `POST /stage/ops/restart`로 다시 띄워도 데모 값이 그대로다(`opsEnvOf` 한 곳에서 만든다).
- 새 `/stage/*` 경로는 만들지 않는다.
- 컨테이너 이름은 기존 접두사 `gate-f034-`를 쓴다(예 `gate-f034-kafka-demo-<pid>`[가정]). 시작할 때 남은 것을 지우는 `removeStaleContainers`가 함께 지운다.

#### 5.2 무대 고침(구현 안내)

- 차례: PostgreSQL·Valkey와 함께 Kafka 컨테이너를 띄우고(토픽은 Kafka 준비 뒤 §3 다섯) → DB 만들기·마이그레이션(지금 그대로) → ops 파트너 로그인 만들기(마이그레이션 뒤) → bundle·identity → core → ops-svc(데모 값) → 미리보기. 데모 ops-svc의 준비는 지금처럼 관리 포트 `/ready` 200으로 본다(`stage.mjs:817`). 제어 토픽 둘을 다 읽어야 200이다.
- Kafka 컨테이너 설정은 `stage-apply.mjs:109-139`와 같은 꼴(KRaft 한 대, 자동 토픽 만들기 끔, 컨테이너 안 도구 `localhost:9092`, 호스트 프로세스 `127.0.0.1:<빈 포트>`, 작은 힙)로 `stage-demo.mjs` 안에 둔다. 이미지는 저장소가 이미 쓰는 `apache/kafka:3.9.2`다(새 이미지·패키지 없음).
- 무대가 ops-svc에 주는 데모 값은 §3 표 그대로다. 재인증·테넌트 Redis는 무대 Valkey를 같이 쓴다. 이 흐름은 재인증을 부르지 않는다(`stage.mjs:444-445`가 적은 '같은 Valkey를 쓰면 재인증 확인이 흔들린다'는 재인증 흐름의 일이다). 흔들림이 보이면 구현 담당이 Valkey 컨테이너를 하나 더 두고 까닭을 README에 적는다.
- `assertBuild`에 더할 산출물: `services/ops-svc/dist/consumers/index.js`(토픽 이름을 읽는다)와 `packages/platform/dist/stream-worker.js`(Kafka 준비 확인, `stage-apply.mjs:128`과 같다).
- 정리: `shutdown`과 `process.once('exit')`에서 Kafka 컨테이너를 `docker rm -f -v`로 지운다. 남의 컨테이너는 건드리지 않는다.
- (가)의 플랫폼 고침: `kafkaAuthFromEnv`에서 `kind === 'plaintext'`[이름 제안]이면 `PEAKET_ENV`가 local·ci·demo일 때 `undefined`(평문), 그 밖이면 `PEAKET_KAFKA_AUTH=plaintext는 local·ci·demo에서만 쓴다` 글로 던진다. 값이 없을 때의 지금 규칙(local·ci 평문, 그 밖 실패)과 `msk-iam` 갈래는 그대로다. Outbox 릴레이 등 같은 함수를 쓰는 곳도 같은 규칙을 받는다(`docs/streaming.md` 132행 '서비스와 Outbox 릴레이는 … `kafkaAuthFromEnv`로 고르고').

#### 5.3 Playwright 설정과 명령(시험 담당이 만든다)

- `tools/web-checks/playwright.console-demo.config.mjs`: `testDir: './console-commands'`, `testMatch: /self-review-demo\.spec\.mjs$/`, 프로젝트 `chromium`(`devices['Desktop Chrome']`)·`firefox`(`lib/firefox.mjs`의 `firefoxUse()`), `workers: 1`, `fullyParallel: false`, `webServer`는 `node console-commands/stage.mjs`에 `env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_DEMO: '1' }`(Docker 자리 값은 부르는 셸에서 물려받는다), `url: http://127.0.0.1:4281/health`, **`reuseExistingServer: false`**(플래그 없는 무대를 잘못 다시 쓰지 않게, `console-apply`와 같다), 준비 한도 600초 [가정, core 무대 준비 약 75초 + Kafka·토픽], 시험 한도 120초 [가정, 재인증이 없다], 보고 `reports/console-demo.junit.xml`.
- `tools/web-checks/package.json` scripts: `"console-demo": "playwright test -c playwright.console-demo.config.mjs"`.
- 실행: 뿌리에서 서비스 빌드와 **데모 콘솔 빌드**(`PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`) 뒤, `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그> pnpm run console-demo`. 끝나면 운영 빌드(`PEAKET_CONSOLE_DEMO` 없이)로 되돌린다. 무대는 `apps/console-host/dist` 하나를 내므로, 데모 빌드가 남은 채 `console-close`를 돌리면 T2-13이 '자기 점검(시연)' 0개 단언에서 실패한다(설정 머리 주석과 README에 적는다).

#### 5.4 시험이 기대는 화면 이름(지금 제품에 있는 것, 이 묶음이 바꾸지 않는다)

- 공용 도우미: `console-commands/accounts.mjs`의 `signIn`, `stage-client.mjs`의 `stageStatus`. 화면 API 부르기·콘솔 오류 세기·psql 도우미는 `compliance-actions.spec.mjs`와 같은 꼴로 이 spec 안에 둔다(시험 파일끼리 가져오지 않는다).
- 법정 조치 `/compliance?tab=access-reviews`: 목록 `section[aria-labelledby="comp-list-h"]`의 점검 줄(단추, 글에 기간 `YYYY-MM`), 상세 `section[aria-labelledby="comp-detail-h"]`의 머리 '접속기록 정기 점검 <기간>'.
- 데모 빌드에서만 보이는 것: 상세 머리 배지 **'데모 환경'**(`AccessReviewPanel.tsx:94`), 본인 이상 건 카드의 안내 글 **"데모 환경에서만 본인 기록을 종결할 수 있습니다. 종결 기록과 점검 보고 요약에 '자기 점검(시연)'이 남습니다. 운영 환경에서는 다른 commander가 점검하고 종결합니다."**(d5 3340행, `:132`), 단추 **'자기 점검(시연)으로 종결'**(`:148-150`).
- 이상 건 카드(`div.card-flat`, 대상 계정 ID와 규칙 이름으로 좁힌다 — T2-13과 같다): 배지 '본인', 글 상자 '확인한 사유(소명)', 사후조치 선택, 단추 '이상 건 종결'(남이 대상일 때), 종결 뒤 배지 '종결'과 **'자기 점검(시연)'**(`:127`).
- 이상 건 규칙 화면 이름은 T2-13의 엔진별 표(`compliance-actions.spec.mjs:34`)와 같은 규칙을 쓴다(Chromium `MANUAL_REVIEW`·'수동 검토', Firefox `OUT_OF_SCOPE`·'권한 밖 조회').

#### 5.5 픽스처(시험 쪽, T2-13이 쓴 방법)

- 본인이 대상인 이상 건은 생성 REST가 없다(하루 탐지 작업이 만든다). 그래서 T2-13처럼(`compliance-actions.spec.mjs:432-458`) 무대 PostgreSQL `ops` DB에 슈퍼유저 psql로 넣는다: 이번 달 `access_review`(없으면 만들고 `on conflict (period)`면 있는 것), 같은 점검의 `access_finding` 둘 — 대상 `status.accounts.commander.id`(본인)와 새 UUID(남, 대조용). 규칙은 엔진마다 다르게(유일 색인 `(review_id, rule, subject_account_id)`).
- 효과는 psql로 읽는다: `access_finding`의 `closed_at`·`self_review_demo`·`closed_by`, `audit_chain.record_json`에서 `recordType = 'ACCESS_FINDING_RESOLVED'`이고 `recordId`가 그 이상 건인 행의 `payload.selfReviewDemo`·`payload.demo`.
- 서비스 코드에 시험용 분기를 넣지 않는다. 서버 API를 `page.route`로 가로채지 않는다.

### 6. 판정 항목별 시험

- 시험 이름은 `F-03-7 T2-15 C-T60 <세부 번호> …`(앞 묶음의 T2-8~T2-14 뒤 번호)와 플랫폼 단위 시험 `ST-T14 ④ …`다. 장부(`tools/ci/ledger.mjs`)가 이름으로 찾는다.
- 고정 대기 금지(`.claude/skills/peaket-test-antipatterns/SKILL.md`). 음성 단언은 같은 시나리오의 양성 대조와 짝을 짓는다.
- 모든 무대 시험은 콘솔 오류 0을 본다(이 흐름은 일부러 내는 4xx가 없다).
- T2-15 ①~③은 `describe.serial`로 묶는다(②③이 ①의 종결 뒤 상태를 읽는다).
- '처음 기대'는 기준 트리에서 시험 담당이 볼 결과의 예상이다. 실제 결과는 '실패 확인'에 적는다.

| 시험 이름 머리 | 판정(정본) | 파일 | 엔진 | Docker | 처음 기대 |
| --- | --- | --- | --- | --- | --- |
| `F-03-7 T2-15 C-T60 ① 데모 환경 본인 이상 건 종결 200` | 전제: `status.demo`가 `{ enabled: true, ready: true, opsEnv: 'demo' }`이고 `status.core.enabled·ready`가 참이며, 아니면 까닭 글('데모 모드 ops-svc 무대가 아니다 — PEAKET_CONSOLE_STAGE_DEMO=1')로 실패한다. 세션 `adminAccountId`가 무대 commander ID와 같다. 화면: 상세 머리 '데모 환경' 배지(없으면 '데모 빌드 콘솔이 아니다 — PEAKET_CONSOLE_DEMO=1로 다시 빌드'), 본인 카드의 '본인' 배지와 d5 데모 안내 글, '자기 점검(시연)으로 종결'이 켜져 있다. 사유를 적고 누르면 `POST …/access-findings/{본인 이상 건}/resolution`이 정확히 한 번 나가고 200이며 응답 `selfReviewDemo: true`. DB `access_finding`이 `closed_at` 있음·`self_review_demo = true`·`closed_by` = commander | `self-review-demo.spec.mjs` | Chromium·Firefox | 필요 | 실패(무대 플래그가 없어 `status.demo` 없음) |
| `F-03-7 T2-15 C-T60 ② 종결 기록·이상 건 줄·감사 기록에 자기 점검(시연)` | 같은 화면에서 본인 카드에 '종결'과 '자기 점검(시연)' 배지가 보이고, 문서를 새로 읽어 다시 열어도 그대로다. 감사 체인의 그 이상 건 `ACCESS_FINDING_RESOLVED` 기록이 정확히 하나이고 `payload.selfReviewDemo = true`, `payload.demo = true`(서버가 같은 설정값 `PEAKET_ENV=demo`로 남긴 데모 환경 표시, devops §4.3) | 같은 파일 | Chromium·Firefox | 필요 | 실패(① 실패로 건너뜀) |
| `F-03-7 T2-15 C-T60 ③ 대조: 남이 대상인 이상 건은 자기 점검(시연)이 아니다` | 같은 점검의 남이 대상인 이상 건에는 '본인' 배지와 '자기 점검(시연)으로 종결'이 없고 '이상 건 종결'이 켜져 있다. 종결하면 200이고 응답 `selfReviewDemo: false`, DB `self_review_demo = false`, 그 카드에 '자기 점검(시연)' 배지가 없고, 감사 기록 `payload.selfReviewDemo = false`(데모 표시 `payload.demo = true`는 있다) | 같은 파일 | Chromium·Firefox | 필요 | 실패(① 실패로 건너뜀) |
| `ST-T14 ④ demo는 PEAKET_KAFKA_AUTH=plaintext를 적어야만 평문이고 staging·prod의 plaintext는 시작 실패` | (가)일 때만. `kafkaAuthFromEnv('ops-svc', { PEAKET_ENV: 'demo', PEAKET_KAFKA_AUTH: 'plaintext' })`가 `undefined`(평문), local·ci도 같고, staging·prod·환경 없음에 `plaintext`면 던진다(글에 `PEAKET_KAFKA_AUTH`). 값이 없는 demo는 지금처럼 던진다(기존 시험과 겹쳐도 이 시험 안에서 다시 본다) | `packages/platform/test/msk-iam.test.ts` | — | 불필요 | 실패(demo의 `plaintext`도 '`msk-iam`만 받는다'로 던짐) |

- 틀린 구현 표본(시험 리뷰가 시험이 잡는지 읽어 본다):

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 무대가 플래그를 받고도 ops-svc를 local로 띄운다(상태 칸만 거짓으로 채움) | ①(서버 403 `access-finding-self-resolution`), ②(감사 `payload.demo` 없음) |
| M2 | 무대가 데모 값을 따로 켜는 새 환경 값(예 compliance 데모 표시)으로 흉내 낸다 | ②(`payload.demo`는 `PEAKET_ENV=demo`일 때만 붙는다) |
| M3 | 콘솔을 운영 빌드로 둔 채 시험이 서버만 부른다 | ①(데모 배지·데모 단추 없음) |
| M4 | 서버가 본인 여부와 상관없이 `selfReviewDemo: true`를 남긴다 | ③ |
| M5 | 화면이 종결 응답만 보고 배지를 그리고 서버에 남지 않는다 | ②(다시 읽기·DB·감사 기록) |
| M6 | 플랫폼 고침이 값 없는 demo를 평문으로 받는다(조용한 폴백) | ST-T14 ④와 기존 `msk-iam.test.ts:143-147` |
| M7 | 플랫폼 고침이 staging·prod에서도 `plaintext`를 받는다 | ST-T14 ④ |

- 장부: F-03-7 장부 범위(C-T7 ③, C-T8, C-T31 ③)는 바뀌지 않는다. 새 시험 이름의 C-T60은 그 판정의 증거를 더할 뿐이다. ST-T14는 `docs/streaming.md`의 판정이라 F-03-7 장부와 상관없다.

### 7. 정할 것과 추천

1. **Kafka 인증(감독 결정 D-1)**: 추천 (가). '감독에게' 1.
2. **Kafka 띄우기 코드를 `stage-apply.mjs`와 나눠 쓰나(추천: 나누지 않음)**: 공용 파일로 빼면 F-02-5-close 무대를 고쳐 `console-apply`(15~20분)를 회귀로 돌려야 한다. 40줄 남짓을 `stage-demo.mjs`에 따로 두고, 토픽 인자는 같은 원천(`tools/local/v1-objects.mjs`의 `kafkaTopicArgs`)을 쓴다. 다음에 세 번째 쓰임이 생기면 그때 뺀다.
3. **데모 플래그는 core 켜기를 요구(추천)**: 데모 ops-svc는 core 주소가 필수다(§3). 닿지 않는 주소를 주어 넘기는 대신 실제 core-svc를 쓴다(이미 있는 켜기 값).
4. **엔진(D-4)**: Chromium·Firefox. '감독에게' 4.
5. **점검 보고 요약(D-3)**: 이 묶음 밖. '감독에게' 3.
6. **시험 하나에 몰지 않고 셋(①②③)으로**: 전제·종결(①), 남는 기록(②), 대조(③)가 따로 실패해 까닭이 보이게 한다. ②③은 serial로 ① 뒤에만 돈다.
7. **갈무리**: 시험이 `docs/review/browser-check/F-03-7/`에 남긴다(기존 spec과 같은 `SHOT_DIR`). 이름 `scr032-access-self-demo-<엔진>.png`(종결 뒤 본인 줄), `scr032-access-self-demo-before-<엔진>.png`(종결 전 데모 안내와 단추)[가정].

### 8. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. 빌드: `pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`(플랫폼은 의존이라 함께 빌드된다. 막히면 패키지별 `tsc -b`, 공통 규칙 'Docker'), 데모 콘솔 `PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`.
2. (가)일 때 플랫폼: `pnpm --filter @peaket/platform typecheck`, `pnpm --filter @peaket/platform test`(ST-T14 ④ 포함 실패 0), `pnpm exec eslint packages/platform/src/msk-iam.ts`. 함수 모양이 같아 서비스 typecheck는 돌리지 않는다. 바뀌면 까닭을 적고 `pnpm exec turbo run typecheck --filter=...@peaket/platform`을 더한다.
3. 무대 코드: `node --check tools/web-checks/console-commands/stage.mjs tools/web-checks/console-commands/stage-demo.mjs`, `pnpm exec eslint tools/web-checks/console-commands/stage.mjs tools/web-checks/console-commands/stage-demo.mjs`.
4. 무대 시험(`tools/web-checks`, Docker 잠금 안에서 한 번에 하나, 끝나면 컨테이너·볼륨을 지우고 잠금을 푼다):
   - 새 시험: 데모 콘솔 빌드로 `pnpm run console-demo` → Chromium 3/3·Firefox 3/3.
   - 회귀(무대 코드를 바꿨으므로): 콘솔을 운영 빌드로 다시 만든 뒤 `pnpm run console-commands`(5/5, 플래그 없는 무대가 그대로인지)와 `pnpm run console-close -- --grep "T2-13"`(Chromium·Firefox 2/2, core를 켠 운영 설정 무대에 데모 값이 섞이지 않는지).
   - 모든 무대 명령은 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그>`로 돈다. 앞 명령의 무대가 떠 있으면 내리고 다음 명령을 부른다(`console-close`는 `reuseExistingServer`가 참이다).
5. 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0, (가)면 새 ADR 포함), `node tools/ci/ledger.mjs --batch F-03-7 --require`(통과 그대로).
6. 계약·서비스 코드를 바꾸지 않으므로 `gen:check`·서비스 통합 시험은 돌리지 않는다.

### 9. 브라우저 확인과 결과 문서

- 결과 문서: `docs/review/browser-check/F-03-7/actual-server-demo.md`(새, 예정). 꼴은 같은 폴더 `actual-server-close.md`를 따른다: 1 무대 실행(빌드 두 판·명령·Docker 자리·준비 시간·메모리), 2 데모 ops-svc 시작 값(§3 표에서 실제로 준 이름만, 값은 적지 않음), 3 픽스처 방법, 4 누른 흐름과 엔진별 결과, 5 남은 것(점검 보고 요약, 로컬 kind 데모 오버레이, FE-T21 — 실패·미확인을 통과로 적지 않는다), 갈무리, 시험·검사.
- 사람이 연결된 Chrome으로 다시 눌러 보는 확인(`peaket-browser-check`)은 이 묶음의 게이트가 아니다. 감독이 원하면 무대 자동 로그인(`/stage/login?account=commander&next=/compliance?tab=access-reviews`)으로 한다(비밀번호·TOTP를 대화에 옮기지 않는다).

### 10. 차례

1. 감독: D-1~D-4를 정해 '감독 결정 자리'에 적는다. D-1이 (나)면 이 계획을 닫는다.
2. 시험 담당: §6 시험과 §5.3 설정·scripts를 쓴다. 기준 트리에서 (가)면 ST-T14 ④를 돌리고, `console-demo`를 Docker 잠금 안에서 한 번 돌려 '실패 확인'을 채운다.
3. 시험 리뷰(새 세션) → 지적이 있으면 시험 담당이 `Fix-By: test`로 고치고 리뷰가 확인 → 시험 고정.
4. 구현 담당: (가)의 플랫폼 고침·문서·ADR → §5.2 무대 → §8 게이트 → §9 결과 문서 → '시험 결과' 절.
5. 감독: 기록 커밋(OPS-400 꼬리에서 T2 '데모 무대 자기 점검 성공 흐름'을 지우고, D-3대로 '점검 보고 요약'을 남김. F-03-7 행 비고 한 구절).

### 11. 남은 몫과 남은 위험(이 묶음이 하지 않는 것)

1. **점검 보고 요약(T1, 맡을 행 없음 — 감독 정리 목록 후보)**: 만들거나 보여 주는 길이 없다('감독에게' 3).
2. **로컬 kind 데모 오버레이의 `PEAKET_ENV`(판단 남음)**: 로컬 데모 경로에서는 '자기 점검(시연)'을 보일 수 없다('감독에게' 2 참고). 바꾸려면 BAT-087 결정을 되돌리고 bundle·identity·웹의 막힘 셋을 함께 풀어야 한다.
3. **BAT-375·FE-T21**: 운영 묶음에 데모 빌드 값이 섞이지 않게 막는 검사.
4. **(가)의 남은 위험**: 데모에서 평문 Kafka를 명시하면 전송 구간 암호화가 없다. 스테이징·운영은 배포 정책이 데모 표시 ops-svc를 거부하고 함수가 `plaintext`를 던지는 두 겹으로 막는다. 클라우드 데모 D가 실제 MSK를 쓰면 `msk-iam`을 그대로 쓴다.
5. **무대 모양이 운영과 다름**: 데모 모드는 ops-svc 하나뿐이고 나머지는 local이다. 데모 표시가 다른 서비스의 감사 기록에도 붙는지는 이 묶음에서 보지 않는다.

## 실패 확인

**시험 결과(실패 증명)** — 시험 담당, 기준 트리 `e23710439`(가지 `claude/wave-console-f45696`, 감독 결정 D-1~D-4를 채운 계획까지), 2026-12-04 23:03~23:23.

- **바꾼 시험 파일**: `packages/platform/test/msk-iam.test.ts`(ST-T14 ④ 한 시험 더함, 기존 시험은 그대로), `tools/web-checks/console-commands/self-review-demo.spec.mjs`(새, T2-15 ①~③), `tools/web-checks/playwright.console-demo.config.mjs`(새), `tools/web-checks/package.json` scripts `console-demo` 한 줄.
- **기존 시험과 D-1의 충돌**: 없다. 기존 ST-T14 시험이 거절을 단언하는 값은 `PEAKET_KAFKA_AUTH: 'plain'`(prod)뿐이고 `plaintext`를 거절한다고 단언한 줄은 없다. 값이 빈 demo 실패(`msk-iam.test.ts`의 '인증 값이 빠지면 평문으로 붙지 않고' 시험)는 정본 그대로라 고치지 않았다.
- **플랫폼 단위 시험(실행함)**: `pnpm --filter @peaket/platform test test/msk-iam.test.ts` → 10개 가운데 실패 1, 통과 9. 실패는 새 `ST-T14 ④ demo는 PEAKET_KAFKA_AUTH=plaintext를 적어야만 평문이고 staging·prod의 plaintext는 시작 실패` 하나이고 까닭은 계획의 예상대로다: 첫 단언 `{ PEAKET_ENV: 'demo', PEAKET_KAFKA_AUTH: 'plaintext' }`에서 `PEAKET_KAFKA_AUTH는 msk-iam만 받는다: plaintext`(`msk-iam.ts:70`)로 던졌다. 기존 9개는 통과. `pnpm --filter @peaket/platform typecheck` 통과.
  - ④가 보는 것: (1) local·ci·demo의 `plaintext` → `undefined`(평문). (2) staging·prod·production·qa와 환경 값 없음의 `plaintext` → 던짐(글에 `PEAKET_KAFKA_AUTH`). (3) 값이 없거나 빈 글자인 demo → 던짐(조용한 폴백 없음, M6). (4) 철자가 다른 `plain`·`PLAINTEXT`·`none`은 demo에서도 던짐(정확히 `plaintext`만). (5) demo의 `msk-iam` 갈래는 그대로(세션 이름 `ops-svc-demo`). (4)의 대문자 거절은 계획 표에 없던 덧단언이다. 기존 `msk-iam` 비교도 정확히 같은 글자만 받으므로 같은 규칙으로 두었다.
- **무대 시험(실행함, Docker 잠금 `wave-console-F-03-7-demo-test` 23:07 잡음 → 23:23 놓음)**: 빌드는 `pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`(14개 성공)과 데모 콘솔 `PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`. `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-demo-test PEAKET_FIREFOX=system pnpm run console-demo` → 6개 가운데 실패 2, 건너뜀 4. Chromium·Firefox 모두 ①이 첫 단언 `데모 모드 ops-svc 무대가 아니다 — PEAKET_CONSOLE_STAGE_DEMO=1`(받은 `status.demo`가 `undefined`)에서 실패하고 ②③은 serial이라 돌지 않았다. 무대는 core를 켠 지금 모양(ops-svc `PEAKET_ENV=local`)으로 떴다. 두 엔진 모두 돌렸다(메모리 여유 약 5GB, 무대 하나를 두 엔진이 같이 씀). Firefox는 이 PC 사정으로 설치한 정식 Firefox(`PEAKET_FIREFOX=system`)다.
- **민감도 덧확인(실행함, 저장소에 남기지 않음)**: 전제 단언 `status.demo` 한 줄만 뺀 임시 사본(`console-commands/zz-probe-…`, 갈무리는 작업 폴더 밖)을 Chromium으로 같은 무대에서 돌렸다. 화면 전제(데모 빌드 '데모 환경' 배지, 본인 카드의 '본인'·'열림' 배지, d5 데모 안내 글, 운영 이유 글 없음, '자기 점검(시연)으로 종결' 켜짐)는 모두 통과했고, 누르면 서버가 403 `access-finding-self-resolution`을 주어 ①의 200 단언에서 실패했다(받은 값 `[403, undefined, undefined]`). 계획 예상대로 운영 설정 서버가 막는 쪽이 이긴다(M1·M3을 가르는 단언이 실제로 읽힌다). 사본과 그 결과 폴더는 지웠다.
- **시험을 쓰며 고친 것**: (가) 첫 덧확인에서 종결 도우미가 응답 상태와 상관없이 '종결' 배지를 기다려, 403인데도 배지 기다림 시간 초과로 실패했다(까닭이 안 보임). 그래서 200일 때만 배지를 기다리고 부르는 쪽이 상태·본문을 먼저 단언하게 고쳤다. (나) 기준 트리에서 드러난 콘솔 동작: 두 번째 덧확인에서 점검 상세를 고른 직후 콘솔 화면이 한 번 더 그려져(trace: 문서를 연 뒤 약 0.2초에 화면의 `/v1/ops/auth/sessions/me`와 점검 목록 GET이 다시 나감) 고른 상세가 '왼쪽 목록에서 건을 고르세요.'로 풀렸고, 사유 칸을 기다리다 시험 한도를 넘었다. 그래서 상세를 다루는 단계를 `onReview`(상세가 풀렸으면 목록에서 다시 고르고, 그 안의 단언을 짧은 한도로 다시 보는 `expect(...).toPass`)로 감쌌다. 고정 대기는 없다. 종결 단추는 '이미 종결 요청이 나갔으면 다시 누르지 않는다'로 한 번만 누르고, 나간 요청 수를 따로 단언한다. 이 다시 그리기가 왜 생기는지는 시험 담당이 가리지 않았다(콘솔 코드는 이 묶음 밖). 같은 꼴의 T2-13(`compliance-actions.spec.mjs`)도 같은 경합에 놓일 수 있다 — 감독 정리 목록 후보.
- **계획과 다른 점**
  1. ②의 '문서를 새로 읽어 다시 열기'는 `page.reload()` 대신 같은 주소로 다시 `goto`(목록 첫 GET 200까지 기다림)한다. 문서를 새로 읽는 뜻은 같고, 목록 응답을 기다릴 자리가 생긴다.
  2. 사후조치는 화면 기본값(조치 없음)을 그대로 둔다(선택 상자의 접근 이름이 고른 값까지 품어 이름으로 찾기 어렵다).
  3. ①에 픽스처의 처음 상태(열림·`self_review_demo=false`·`closed_by` 없음)와 응답 `closedAt` 꼴을 더 본다. 이상 건은 `on conflict` 없이 넣어 지난 실행의 무대를 잘못 다시 쓰면 넣는 데서 멈춘다.
  4. 감사 기록은 `expect.poll`로 '정확히 하나'가 될 때까지 본 뒤 `recordType`·`recordId`·`payload.actorId`·`selfReviewDemo`·`demo`를 본다.
- **정리**: 무대 컨테이너는 Playwright가 무대를 내릴 때 지워지지 않고 남았다(실행마다 `gate-f034-pg-<pid>`·`gate-f034-redis-<pid>` 둘, Windows에서 무대 프로세스를 강제로 끝내 정리 처리기가 돌지 않는 것으로 보인다). 무대는 모두 다섯 번 띄웠다(실패 증명 두 번 — 시험을 고친 앞뒤, 덧확인 세 번). 남은 것은 다음 실행의 `removeStaleContainers`(같은 접두사)나 손 `docker rm -f -v`로 지웠고, 끝에 남은 `gate-f034-*` 컨테이너·볼륨은 없다. 콘솔은 끝에 운영 빌드(`PEAKET_CONSOLE_DEMO` 없이)로 되돌렸다.
- **구현 담당에게**: `status.demo` 칸과 데모 ops-svc가 생기면 ①~③이 실제로 종결·기록·감사를 읽는다. 시험이 기대는 무대 쪽 이름은 계획 §5.1의 공개 꼴(`PEAKET_CONSOLE_STAGE_DEMO=1`, `status.demo = { enabled, ready, opsEnv }`, `status.core`, `status.postgres.containerId`, `status.accounts.commander`)뿐이다.

- **예상(코드 읽기, 실제 결과가 아니다)**:
  - 기준 트리의 `stage.mjs`는 `PEAKET_CONSOLE_STAGE_DEMO`를 읽지 않는다. 설정의 `webServer`는 core를 켠 지금 무대(ops-svc `PEAKET_ENV=local`)를 띄우고, `/stage/status`에 `demo` 칸이 없다. 그래서 T2-15 ①은 첫 단언 '데모 모드 ops-svc 무대가 아니다 — PEAKET_CONSOLE_STAGE_DEMO=1'에서 Chromium·Firefox 모두 실패하고, ②③은 serial이라 건너뛴다. 시험 담당은 데모 콘솔 빌드로 돌린다(그래도 서버 쪽 전제에서 먼저 멈춘다).
  - 민감도 덧확인(시험 담당 선택): 전제 단언만 잠시 빼고 같은 무대에서 돌리면, 화면은 데모 빌드라 '자기 점검(시연)으로 종결'이 켜지지만 서버가 403 `access-finding-self-resolution`을 주어 ①의 200 단언에서 실패해야 한다(운영 설정 서버가 막는 쪽이 이긴다, `demo-build.ts` 머리 주석). 덧확인은 저장소에 남기지 않는다.
  - (가)의 ST-T14 ④는 `kafkaAuthFromEnv('…', { PEAKET_ENV: 'demo', PEAKET_KAFKA_AUTH: 'plaintext' })`가 'PEAKET_KAFKA_AUTH는 msk-iam만 받는다'로 던져 실패한다(`msk-iam.ts:70`).
  - 구현 중 확인 지점: 무대 플래그만 넣고 플랫폼을 고치지 않으면 데모 ops-svc가 'PEAKET_ENV=demo에서는 PEAKET_KAFKA_AUTH(msk-iam)가 있어야 한다'로 시작에서 멈추고 무대가 '무대를 세우지 못했다'로 끝난다(`stage.mjs:1092-1096`).

**시험 2차(실패 증명)** — 시험 담당(claude-console-F-03-7-demo-test), 기준 트리 `bef0c9853`(감독 결정 D-5까지), 2026-12-05 00:24~00:32.

- **바꾼 시험 파일**: `tools/web-checks/console-commands/self-review-demo.spec.mjs`(TI-01, `badge` 도우미 한 줄), `deploy/policies/test/kyverno-policies.test.mjs`(KV-05 ⑤ (가)~(라) 넷 더함, 기존 'KV-05 데모 전용 이미지' 시험의 전체 검사 수 단언을 데모 이미지 검사 수 단언으로 바꿈), `tools/local/e2e/kyverno.e2e.mjs`(kind 사례 KV-05 ⑤ 하나 더함).
- **TI-01 고침**: `badge(scope, text)`가 `span` 전체에서 글이 정확히 그 말인 것을 찾아 배지 묶음 `<span class="row">`(`AccessReviewPanel.tsx` 123~128행)까지 잡았다. 이상 건 줄의 배지는 모두 `span.badge`(같은 파일 94·124~127행 '데모 환경'·'종결/열림'·사후조치·'본인'·'자기 점검(시연)')이므로 `scope.locator('span.badge', { hasText })`로 좁혔다. 단언은 하나도 바꾸지 않았다. 없음 단언(`toHaveCount(0)`)도 같은 배지 요소를 보므로, 제품이 배지를 배지 요소가 아닌 글로 바꾸면 있음 단언(①② '종결'·'자기 점검(시연)')이 먼저 실패한다. **무대 실행은 못 했다**: Docker 엔진이 500 오류를 내서(`docker info` → `request returned 500 Internal Server Error … dockerDesktopLinuxEngine`, 감독 지시로 Docker Desktop을 다시 시작하지 않음) `pnpm run console-demo`를 돌리지 않았다. 구현 담당의 일회용 덧확인(같은 한 줄을 바꾼 사본으로 Chromium 3/3·Firefox 3/3)이 있으나 이 시험 파일로 ③ 통과는 아직 보지 않았다 — Docker가 살아나면 감독·다음 담당이 돌린다.
- **KV-05 ⑤ 정적 시험(실행함)**: `node --test deploy/policies/test/kyverno-policies.test.mjs` → 16개 가운데 통과 12, **실패 4(새 KV-05 ⑤ (가)~(라)만)**. 기존 12개(KV-01·04~07·V-01, 고친 'KV-05 데모 전용 이미지' 포함)는 통과. 실패 까닭은 모두 '생성된 `peaket-pod-baseline`에 `PEAKET_KAFKA_AUTH`를 보는 검사가 없다'(정확히 하나를 기대, 0개).
  - (가) staging·prod: `PEAKET_KAFKA_AUTH` 검사가 정확히 하나, 이름은 `e.name ==`/`!= 'PEAKET_KAFKA_AUTH'`로 정확 비교, 값은 `e.value ==`/`!= 'plaintext'` 또는 `'msk-iam'`(둘 다 plaintext를 거부하는 꼴), 거부 문구에 `PEAKET_KAFKA_AUTH`와 `ADR-0425`, 정책 Deny/Fail, 전체 검사 수 9(기존 8 + 1).
  - (나) 세 환경 모두 검사가 `variables.allContainers.`로 시작하고 `object.spec.containers`만 따로 보지 않는다. **초기 컨테이너도 거부하기로 정한 근거**: ADR-0425 '결과와 위험'의 막는 길이 '모든 컨테이너(초기·임시 포함)의 env'를 적었고, `docs/devops.md` §4.3 '그 밖의 정책' 구현 글이 `peaket-pod-baseline`은 '초기·임시 컨테이너도 본다'고 적었으며, 같은 정책의 다른 검사(자원·PSS·태그·Node 플래그)도 `allContainers`를 쓴다. `PEAKET_ENV` 검사만 본 컨테이너를 보는 것은 환경 표시가 본 컨테이너의 몫이라서이고, 평문 연결은 초기 컨테이너(마이그레이션 등)에서도 날 수 있다.
  - (다) 세 환경 모두 `!has(c.env) ||` 또는 `has(c.env) &&`로 env 칸 없는 컨테이너를 먼저 가른다(없으면 CEL 평가 오류 → failurePolicy Fail이라 정상 파드까지 거부), `envFrom`을 보지 않는다.
  - (라) demo: 같은 검사가 하나 있고(스테이징·운영과 식이 같다), 정책은 Audit/Ignore, 전체 검사 수 8(기존 7 + 1). 근거: D-5 'demo Audit'와 ADR-0425 막는 길 '(staging·prod 거부, demo 감사)'.
  - 기존 시험 고침: 'KV-05 데모 전용 이미지…'가 전체 검사 수(demo 7·staging/prod 8)를 단언해 검사를 하나 더하면 실패하므로, '데모 이미지 목록 전체를 담은 검사 수'(demo 0·staging/prod 1)로 바꾸고 전체 수 단언은 KV-05 ⑤ (가)(라)로 옮겼다. 강도는 같다.
  - **민감도 덧확인(실행함, 저장소 밖)**: 생성 파일을 읽어 검사 하나를 더한 변형 정책 다섯을 scratch에 만들고, 정책 폴더만 그쪽을 읽게 바꾼 시험 사본을 `--test-name-pattern=KV-05`로 돌렸다. ① 맞는 꼴 둘(`… e.value == 'msk-iam'` 허용 목록, `!c.env.exists(… == 'plaintext')` 거부 목록) → (가)~(라) 모두 통과, 기존 KV-05 둘도 통과. ② `object.spec.containers`만 봄 → (나) 실패. ③ `has(c.env)` 가름 없음 → (다) 실패. ④ 데모 정책에 검사 없음 → (나)(다)(라) 실패. 생성 파일·원천은 건드리지 않았다.
- **KV-05 ⑤ kind 입장 시험(쓰기만, 실행 못 함)**: 스테이징 파드 기준 사본(Deny)을 걸고 (가) 본 컨테이너 `plaintext` → 거부(까닭에 `PEAKET_KAFKA_AUTH`), (나) 초기 컨테이너에만 `plaintext` → 거부, (다) `msk-iam`·변수 없음·env 칸 없는 초기 컨테이너 → 통과, 사본을 지운 뒤 (라) 클러스터의 데모 정책(감사)은 demo 파드의 `plaintext`를 통과. 비-Node 명령(`sh -c sleep`)이라 D-T18 ② 검사와 엮이지 않는다. Docker 500 오류라 kind를 띄우지 않았다(`node --check` 문법만 통과, `node tools/ci/check-docker-timeouts.mjs` 통과). 기준 트리 예상: (가)에서 '입장했다'로 실패. (라)는 기준 트리에서도 통과(회귀 지킴)다.
- **정본 정합 필요(구현 담당)**: `KV-05`는 정본 시험 ID가 아니다(BAT-085 계획 표의 ID일 뿐, 장부는 `X-T숫자`만 센다). `docs/devops.md` §4.3 '그 밖의 정책' 구현 글과 `deploy/policies/kyverno/README.md` 정책 표의 `peaket-pod-baseline` 칸에 'PEAKET_KAFKA_AUTH는 msk-iam만(평문 명시 거부, 데모는 감사)'이 없고, ADR-0425 '비는 곳'은 아직 '정책 없음'이다. 정본에 판정 ID를 둘지(예 devops의 D-T 줄이나 streaming ST-T14 아래 세부)는 구현 담당·감독이 정하고, 정하면 시험 이름에 그 ID를 더한다.

**시험 3차(실패 증명)** — 시험 담당(claude-console-F-03-7-demo-test), 기준 트리 `6dde5ff7f`(시험 리뷰 2차까지), 2026-12-05 00:37~00:46. 시험 리뷰 2차 TR-05·TR-06·TR-08·TR-09를 반영했다(TR-07은 구현 담당 몫이라 건드리지 않음).

- **바꾼 시험 파일**: `deploy/policies/test/kyverno-policies.test.mjs`(정적 넷 고침·이름 바꿈), `tools/local/e2e/kyverno.e2e.mjs`(kind 사례 차례·이름 바꿈). 정본 `docs/devops.md` D-T54 줄은 쓰지 않았다(구현 담당 몫).
- **TR-09 이름**: 정적 넷은 `D-T54 ① (가)~(라) KV-05 ⑤ …`, kind 하나는 `D-T54 ② KV-05 ⑤ …`. 두 파일 머리 주석의 ID 목록에도 더했다.
- **TR-06 (가)**: 검사 식을 공백 정규화(공백 지움, 큰따옴표 → 작은따옴표) 뒤 알려진 방향 맞는 꼴 목록과 글자 그대로 견준다. 받는 꼴: 거부 목록 `!c.env.exists(e, e.name == 'PEAKET_KAFKA_AUTH' && e.value == 'plaintext')`(`has(e.value) &&` 붙임 포함), 허용 목록 `c.env.all(e, e.name != 'PEAKET_KAFKA_AUTH' || e.value == 'msk-iam')`(`(has(e.value) && …)`·`!has(e.value) || …` 포함), env 칸 가름 `!has(c.env) || …`·`!(has(c.env) && …)`·`(has(c.env) ? c.env : [])`, 바깥은 `variables.allContainers.all(c, …)` 또는 `!variables.allContainers.exists(c, has(c.env) && …)`(전체 괄호 허용). 목록 밖의 같은 뜻 꼴을 쓰려면 목록에 더한다(시험 안 주석). 거부 문구·Deny/Fail·검사 수 9 단언은 그대로다.
- **TR-05 (나)(다)**: (나)는 식에 `variables.allContainers`가 들어 있고 `object.spec.containers`를 따로 보지 않는지만 본다(앞머리 고정 뺌). (다)는 `has(c.env)`가 있고 그 자리가 `c.env`를 처음 읽는 자리(`has(` 안의 것과 `c.envFrom`은 세지 않음)보다 앞인지만 본다(||·&&·삼항 꼴 모두 됨). `envFrom` 없음 단언은 그대로.
- **TR-08 kind**: (라)를 사본 정책 적용 전, 사례 맨 앞으로 옮겼다. 그 앞에 클러스터의 `peaket-pod-baseline`이 데모 정책(라벨 `peaket.io/environment=demo`, `validationActions` `[Audit]`)인지 단언 한 줄을 더해 데모 정책이 없을 때의 빈 통과를 막았다. 남은 흔들림: 바로 앞 시험 D-T18 ②가 같은 사본 이름(`peaket-pod-baseline-e2e`)을 지우고 끝나므로, 웹훅 반영이 늦으면 데모 파드가 그 사본의 `PEAKET_ENV == 'staging'` 검사에 걸릴 틈은 여전히 있다(D-T33 ①도 같은 꼴, 지금까지 드러난 적 없음 — 기록만).
- **정적 시험(실행함)**: `node --test deploy/policies/test/kyverno-policies.test.mjs` → 16개 가운데 통과 12, **실패 4(D-T54 ① (가)~(라)만)**, 기존 12개 통과. 실패 까닭은 모두 생성된 `peaket-pod-baseline`에 `PEAKET_KAFKA_AUTH`를 보는 검사가 없다는 것((가)(라) '정확히 하나가 아니다(0)', (나)(다) 'demo: 검사가 없다').
- **민감도 덧확인(실행함, 사본은 지움)**: 생성 파일을 읽어 `peaket-pod-baseline`에 검사 하나를 더한 변형 정책 열둘을 scratch에 만들고, 정책 폴더만 그쪽을 읽게 바꾼 일회용 시험 사본을 `--test-name-pattern='D-T54|KV-05'`로 돌렸다(사본·변형은 끝나고 지움, 생성 파일·원천은 건드리지 않음). 맞는 꼴 넷(거부 목록, 허용 목록, 삼항 `(has(c.env) ? c.env : []).all(…)`, 줄바꿈·큰따옴표·`has(e.value)`를 섞은 `!variables.allContainers.exists(c, has(c.env) && …)`) → D-T54 ① 넷과 기존 KV-05 둘 모두 통과. 틀린 꼴: 거꾸로 거부(`!`를 뺀 `c.env.exists(… 'plaintext')`)·거꾸로 허용(`e.value != 'msk-iam'`)·바깥 부정(`!variables.allContainers.all(…)`)·`has(c.env) && !c.env.exists(…)`(env 칸 없는 컨테이너 거부) → (가)만 실패. `object.spec.containers`만 봄 → (가)(나) 실패. 가름 없음·가름이 읽기 뒤(`… || !has(c.env)`) → (가)(다) 실패. 데모 정책에 검사 없음 → (나)(다)(라) 실패.
- **kind 시험 D-T54 ②(실행 못 함)**: Docker 엔진이 여전히 500 오류다(00:43 `docker info` → `request returned 500 Internal Server Error … dockerDesktopLinuxEngine/v1.56/info`, 그 전 한 번은 60초 무응답). 감독 지시대로 Docker Desktop을 다시 시작하지 않고 kind·잠금을 건너뛰었다(여유 메모리도 약 7.9GB로 8GB 밑). `node --check` 통과, `node tools/ci/check-docker-timeouts.mjs` 통과. 기준 트리 예상: 맨 앞 (라)는 통과(데모 정책 감사·검사 없음), 다음 (가)에서 '입장했다: kyverno-kv05-kafka-main-…'로 실패.
- **T2-15 ③ 무대(실행 못 함)**: 같은 까닭으로 `pnpm run console-demo`를 돌리지 않았다. TI-01 고친 선택자로 ③ 통과는 아직 아무도 이 시험 파일로 보지 않았다 — Docker가 살아나면 감독·다음 담당이 kind D-T54 ②와 한 차례에 돈다.
- **그 밖**: 바뀐 두 파일 `pnpm exec eslint` 통과. 장부: 기준 트리(`6dde5ff7f`)에서도 `node tools/ci/ledger.mjs --check`가 이미 1(`docs/review/ledger/README.md`·`control-tower.md` 다시 씀)이다. 이 고침을 더한 트리 사본으로 장부를 다시 쓰면 README '정본에 없는 ID·세부 번호를 단 시험 이름'에 `D-T54`(두 시험 파일) 한 줄이 더 생긴다 — 실패가 아니라 목록이며, 구현 담당이 `docs/devops.md`에 D-T54 줄을 두면 사라진다. `--batch F-03-7 --require`는 통과(범위 밖).
- **실행 덧붙임(Docker가 살아난 뒤, 기준 트리 `7d4261c38`, 2026-12-05 00:46~00:57)**: `docker` 잠금(`wave-console-F-03-7-demo-test`)을 잡고 돌린 뒤 놓았다. 위 두 '실행 못 함'을 이 결과로 바꾼다.
  - **T2-15(무대)**: 서비스 빌드(turbo, 14 작업 성공) → 데모 콘솔 빌드(`PEAKET_CONSOLE_DEMO=1`) → `pnpm run console-demo` → **6 통과(Chromium ①②③·Firefox ①②③), 실패 0**, 2.7분. TI-01을 고친 `span.badge` 선택자로 ③이 두 엔진에서 통과했다. 끝나고 남은 `gate-f034-*` 컨테이너 넷(pg·redis·kafka-demo·redis-demo)을 `docker rm -f -v`로 지웠고, 콘솔을 운영 빌드로 되돌렸다(끝 코드 0). 무대가 이 묶음 그림 넷(`docs/review/browser-check/F-03-7/scr032-access-self-demo-{before-,}{chromium,firefox}.png`, 구현 결과 1차 `11aaaf4a1`이 처음 둔 것)을 다시 찍었다. 앞 묶음 그림은 바뀌지 않았다.
  - **D-T54 ②(kind)**: 여유 메모리 약 6.3GB. 전용 클러스터 `wc-kyv`를 `deploy/local/kind.yaml`로 만들고(Strimzi 등을 올리는 `up` 대신 클러스터만), `PEAKET_CLUSTER=wc-kyv node tools/local/cluster.mjs kyverno --env demo`(데모 정책 넷 Audit). 그다음 `node --test --test-timeout=900000 --test-name-pattern=D-T54 tools/local/e2e/kyverno.e2e.mjs` → **1개 실패: `입장했다: kyverno-kv05-kafka-main-…`**, 예상대로 (가) 본 컨테이너 평문 사례에서 실패했다. 그 앞의 데모 정책 단언과 (라) 데모 파드 입장은 통과했다. 클러스터를 지웠고(`kind delete cluster --name wc-kyv`), 레지스트리 시험 컨테이너는 남지 않았다. `lane4-demo`는 건드리지 않았다.

**시험 4차(TR-10)** — 시험 담당(claude-console-F-03-7-demo-test), 기준 트리 `6b40b83c3`, 2026-12-05 00:58~01:01.

- `deploy/policies/test/kyverno-policies.test.mjs`의 `KAFKA_AUTH_FORMS`를 만드는 법을 바꿨다. 비교는 양쪽 순서를 모두 받고(`'plaintext' == e.value`, `'PEAKET_KAFKA_AUTH' == e.name` 등), 평문 명시 항목은 `&&` 앞뒤 순서를 모두 받는다. 항목별 허용 꼴로 `!(평문 명시 항목)`과 `e.name != 'PEAKET_KAFKA_AUTH' || e.value != 'plaintext'`를 더했고, 둘 다 `has(e.value)` 가름을 붙인 꼴도 받는다. 단언과 kind 파일은 바꾸지 않았다.
- 실행 결과: `node --test deploy/policies/test/kyverno-policies.test.mjs`는 16개 중 실패 4(D-T54 ① (가)~(라)만)이고, 나머지는 통과했다. eslint도 통과했다.
- 일회용 변형 열셋으로 덧확인했다(사본·변형은 지움). 맞는 꼴 일곱은 D-T54 ①과 KV-05가 모두 통과했다: 리뷰의 두 꼴, 그 `has(e.value)` 가름 꼴 둘, 순서를 바꾼 거부·허용 꼴 둘, 옛 거부 목록 꼴. 거꾸로 식 여섯은 모두 (가)만 실패했다: `e.value != 'msk-iam'` 허용 꼴, 평문 통과 `e.value == 'plaintext'`(순서 바꾼 꼴 포함), 이름 비교를 뒤집은 꼴, `!` 없는 `exists`, `!(… e.value == 'msk-iam')`.

## 리뷰

### 시험 리뷰(claude-console-F-03-7-demo-test-review, 기준 `49104d673`, 2026-12-04 23:26~23:28)

**판정: 통과 — 시험 고정.** `pnpm --filter @peaket/platform test test/msk-iam.test.ts`를 기준 트리에서 다시 돌려 10개 중 ST-T14 ④만 실패(`msk-iam만 받는다: plaintext`)를 확인했다. Docker 무대는 띄우지 않았다(T2-15 실패 증명은 시험 담당 실행에 기댐, 코드 읽기로 `stage.mjs`가 데모 플래그를 읽지 않아 일관).

- ST-T14 ④: local·ci·demo의 `plaintext`만 평문, staging·prod·production·qa·환경 값 없음은 던짐, 값 빈 demo는 던짐, `plain`·`PLAINTEXT`·`none`은 demo에서도 던짐, demo `msk-iam` 갈래 그대로. D-1과 architecture §8.3에 맞고 'staging·prod에서도 받음'·'값 빈 demo가 평문' 두 틀린 구현을 잡는다. 정확 일치는 기존 `msk-iam`과 같은 규칙.
- T2-15 ①: 무대 데모·core·세션 commander 전제, 화면 배지·안내 글·단추, 200·`selfReviewDemo=true`·요청 한 번·DB `self_review_demo`·`closed_by`. 서버 데모 판정이 다른 값이면 403으로 실패(민감도 덧확인). API 가로채기·내부 로직 모킹 없음.
- T2-15 ②: 다시 읽어도 '종결'·'자기 점검(시연)' 남음, 감사 `ACCESS_FINDING_RESOLVED` 정확히 1건에 `selfReviewDemo`·`demo` 참.
- T2-15 ③: 남이 대상인 건은 본인 배지·시연 단추 없음, `selfReviewDemo=false`(DB·감사), 감사 `demo`는 참.
- 엔진·설정: Chromium·Firefox, `reuseExistingServer:false`, 고정 대기 없음. 이름은 `F-03-7 T2-15 C-T60 ①②③`·`ST-T14 ④`.

지적:
- **TR-01(중간, 제품 결함 후보, 이 묶음 밖)**: `onReview`가 피한 현상 — 콘솔이 문서를 연 뒤 약 0.2초에 `/me`·점검 목록을 다시 불러 고른 점검 상세가 풀린다(SCR-032). 고르거나 사유를 적는 도중이면 선택과 글이 사라진다. 기준 트리에서도 드러나 데모와 무관하다. 이 시험이 단언할 필요는 없고(고친 뒤에도 그대로 통과), '선택·적은 사유 유지' 시험을 처음 실패하는 시험으로 쓰는 정리 묶음 몫이다 → 감독 정리 목록 후보. `toPass` 안에서 `fill`을 다시 하므로 '적은 글이 사라짐'은 이 시험이 보지 않는다.
- **TR-02(낮음, Fix-By: impl)**: `docs/streaming.md` §10 ST-T14 행은 ①②만 적는다. 구현 담당이 §2.6에 `PEAKET_KAFKA_AUTH=plaintext`(local·ci·demo만)를 적고 ST-T14 행에 ④를 더하며, 새 ADR과 같은 커밋에 둔다. ③ 번호가 비는 까닭은 ADR이나 정본에 한 줄.
- TR-03(참고): ST-T14 ④가 한 시험에 단언 다섯 묶음 — 실패 글에 환경이 붙어 허용.
- TR-04(참고): 정본과 어긋난 단언·[가정] 없음. 설정의 [가정] 두 값(120초·600초)은 한도일 뿐 단언이 아니다.

### 시험 리뷰 2차(claude-console-F-03-7-demo-test-review, 기준 `8d0f75c11`, 2026-12-05 00:33~00:36)

**판정: 고칠 것(시험 담당) 뒤 고정.** `node --test deploy/policies/test/kyverno-policies.test.mjs` 16개 중 새 KV-05 ⑤ (가)~(라) 넷만 실패를 다시 확인했다. kind 사례는 Docker 500 오류로 아무도 돌리지 못했다 — 고정 전에 한 번 돌린다(TR-06의 방향 오류는 kind만 잡는다).

- 확인함: TI-01 `span.badge` 고침은 단언을 약하게 하지 않는다(`AccessReviewPanel.tsx` 배지 모두 `span.badge`). 기존 KV-05 검사 수 단언 이동은 강도가 같다. (나)·(다)·(라)·(가)의 틀린 구현을 잡고, `valueFrom`·`envFrom`·다른 철자를 D-5 범위 밖에 둔 판단이 맞다(철자는 ST-T14 ④가 잡음).
- **TR-05(중간, Fix-By: test)**: (다) `has(c.env)` 가름 정규식이 `(has(c.env) ? c.env : [])` 같은 같은 뜻의 꼴을 막고, (나) 앞머리 고정도 좁다 → (다)는 가름이 첫 `c.env` 사용보다 앞에 있는지만, (나)는 `variables.allContainers`가 있고 `object.spec.containers`가 따로 없는지로.
- **TR-06(중간, Fix-By: test)**: (가)가 거부·허용 방향을 보지 않아 평문을 통과시키는 거꾸로 식도 정규식을 통과한다 → 알려진 동치 꼴(거부 목록 `!c.env.exists(e, e.name == 'PEAKET_KAFKA_AUTH' && e.value == 'plaintext')`, 허용 목록 `c.env.all(e, e.name != 'PEAKET_KAFKA_AUTH' || e.value == 'msk-iam')`, `has(c.env)`·`has(e.value)` 가름 앞붙임)로 한정한다. 나머지 방향 오류는 kind 시험이 잡는다.
- **TR-07(낮음, Fix-By: impl 정본)**: 정책이 못 보는 `valueFrom` 값과, `value` 없는 항목의 `e.value` 평가 오류(스테이징·운영 Fail은 거부, 데모 Ignore는 통과로 갈림)를 `has(e.value)` 가름이나 의도로 정하고 `docs/devops.md` §4.3·`deploy/policies/kyverno/README.md`·ADR-0425 '비는 곳'에 한계로 적는다.
- **TR-08(낮음, Fix-By: test)**: kind (라)가 사본 정책을 지운 직후라 웹훅 반영 전이면 흔들릴 수 있다 → (라)를 사본 적용 전(맨 앞)으로. 정리·대기·자원 위험은 작다.
- **TR-09(참고)**: `KV-05`는 장부가 못 찾는 계획 ID다 → `docs/devops.md` 시험 표에 새 줄 `D-T54`(① 정적, ② kind 입장, 연결 ADR-0425·ST-T14 ④)를 두고 시험 이름을 `D-T54 ①(가)~(라)`·`D-T54 ②`로(뒤에 `KV-05 ⑤` 곁들임 가능). **감독 결정: 받는다** — 정본 줄은 구현 담당이, 이름은 시험 담당이 바꾼다(D-T 번호는 합치기 직전 develop에서 다시 본다).

### 시험 리뷰 3차(claude-console-F-03-7-demo-test-review, 기준 `af0b3d168`, 2026-12-05 00:57~01:06)

**판정: 고칠 것(시험 담당, 작게) 뒤 고정.** 시험 리뷰 2차 TR-05·06·08·09는 반영됐다. `node --test deploy/policies/test/kyverno-policies.test.mjs` 16개 중 12 통과·새 D-T54 ① (가)~(라) 넷만 실패. 시험 3차 실행 결과(console-demo 6/6, kind D-T54 ② 기준 트리에서 (가) '입장했다' 실패·데모 정책 단언과 (라) 통과)는 고정 조건을 채운다(구현 뒤 kind 통과는 구현 담당이 확인).

- 확인: (가)는 공백·따옴표 정규화 뒤 글자 그대로 집합 비교라 주석·다른 변수 이름(정확 일치)으로 새는 구멍이 없고, 주석을 끼운 식은 막는 쪽으로만 틀린다. (나)(다)는 TR-05 방식대로 완화됐고 가름이 읽기 뒤면 실패한다. kind (라)는 사본 정책 전에 있고 데모 정책 단언이 빈 통과를 막으며 폴링뿐이다.
- **TR-10(중간, Fix-By: test)**: `KAFKA_AUTH_FORMS`가 정본 뜻(ADR-0425 '결과와 위험', devops §4.3)과 같은 방향의 자연스러운 꼴을 막는다 — 거부 목록 `c.env.all(e, e.name != 'PEAKET_KAFKA_AUTH' || e.value != 'plaintext')`, `c.env.all(e, !(e.name == 'PEAKET_KAFKA_AUTH' && e.value == 'plaintext'))`(`has(e.value)` 가름 붙임 포함), 비교 순서를 바꾼 꼴. 목록에 더하고, 거꾸로 식(`e.value != 'msk-iam'` 허용 꼴 등)은 계속 실패하는지 변형으로 다시 본다.
- TR-11(낮음, 참고): kind (가) 이후 사례가 중간 실패하면 사본 정책 `peaket-pod-baseline-e2e`가 남아 뒤 시험에 번진다(D-T18 ②·D-T33과 같은 기존 꼴). 이번에 고치지 않는다.

### 시험 리뷰 4차(claude-console-F-03-7-demo-test-review, 기준 `045670556`, 2026-12-05 01:00~01:02)

**판정: 통과 — 시험 고정.** TR-10 반영을 diff로 확인했다. `KAFKA_AUTH_FORMS`가 거부 목록 `all`의 `!=`·`||` 꼴, `!(… && …)` 꼴, 비교 양쪽 순서, `has(e.value)` 가름 붙임을 받고, 허용 꼴은 `msk-iam` 같음뿐이며 `e.value != 'msk-iam'` 같은 거꾸로 식은 목록에서 만들어지지 않는다. `node --test deploy/policies/test/kyverno-policies.test.mjs` 16개 중 12 통과, 실패는 새 D-T54 ① (가)~(라) 넷뿐. 새 지적 없음(TR-11 참고 그대로). 3차 판정(고칠 것)은 이것으로 닫는다.

## 시험 결과

**구현 결과** — 구현 담당(claude-console-F-03-7-demo-impl), 기준 `fbf9cadf7`, 2026-12-04 23:29 ~ 2026-12-05. 결과 문서 `docs/review/browser-check/F-03-7/actual-server-demo.md`.

- **구현**: (가) 플랫폼 `kafkaAuthFromEnv`가 `PEAKET_KAFKA_AUTH=plaintext`를 local·ci·demo에서만 받는다(그 밖 환경·환경 없음은 던짐, 값 빈 demo는 지금처럼 실패, 다른 철자는 거절). 새 ADR-0425(번호는 감독 배정), `docs/streaming.md` §2.6 한 구절·§10 ST-T14 행 ④와 ③이 비는 까닭(TR-02), `docs/architecture.md` §8.3 전송 구간 암호화 행에 예외 한 구절. 무대는 새 `stage-demo.mjs`(Kafka·토픽 다섯·데모 전용 Valkey·ops 파트너 DB 로그인·ops 데모 값)와 `stage.mjs`의 플래그 `PEAKET_CONSOLE_STAGE_DEMO=1`(core 켜기 요구, 적용 확인 덧붙임과 함께면 멈춤), `/stage/status`의 `demo` 칸, 정리(`docker rm -f -v`)와 시작 지우기(같은 접두사). `stage-apply.mjs`·서비스·콘솔 코드는 고치지 않았다.
- **계획과 다른 점**: ① 재인증·테넌트 Redis는 받는 쪽 넷의 Valkey를 나눠 쓰지 않고 데모 전용 Valkey 컨테이너를 하나 더 두었다(계획 §5.2가 '흔들리면' 하라던 것을 처음부터, 까닭은 README). ② `startOps`가 ops-svc 프로세스가 시작하다 끝나면 준비 한도(180초)를 기다리지 않고 그 출력으로 바로 멈춘다(성공 흐름은 그대로, 플래그와 상관없음). ③ 토픽 이름은 ops-svc 빌드(`dist/consumers/index.js`)에서 읽고, 목록 밖 소비자 토픽 셋은 파티션 1 [가정]로 만든다.
- **플랫폼**: `pnpm --filter @peaket/platform test` 77 파일·895 통과(ST-T14 ④ 포함), typecheck·build 통과.
- **무대 시험**: 데모 콘솔 빌드로 `pnpm run console-demo` → **4 통과·2 실패**. T2-15 ①② Chromium·Firefox 통과, ③ 두 엔진 실패(시험 이의 TI-01). 회귀: 운영 빌드로 되돌린 뒤 `console-commands` 5/5, `console-close`(`--grep`이 닿지 않아 전체) 24 통과·4 건너뜀(T2-13 두 엔진 통과).
- **시험 이의 TI-01(중간, Fix-By: test)**: `self-review-demo.spec.mjs` 41행 `badge(scope, text)`가 `scope.locator('span', { hasText: /^text$/ })`라 이상 건 줄의 배지 묶음 `<span class="row">`(`AccessReviewPanel.tsx` 123~128행)까지 잡는다. 남이 대상인 열린 건은 묶음 안에 '열림' 배지 하나뿐이라 묶음 글도 '열림'이 되어 ③의 `badge(otherCard, '열림')`이 엄격 모드 위반으로 실패한다(본인 카드는 묶음 글이 '열림본인'이라 ①은 통과). 종결 뒤 '종결'도 사후조치 배지가 없으면 같은 꼴이다. 고칠 길: `badge`를 `span.badge`로 좁힌다. 덧확인으로 그 한 줄과 갈무리 자리만 바꾼 일회용 사본을 같은 무대에서 돌려 Chromium 3/3·Firefox 3/3 통과를 보았다(저장소에 남기지 않음, 통과로 세지 않음). 제품 코드는 고치지 않았다.
- **서비스 확인(감독 추가 조건 3)**: platform build 뒤 `pnpm exec turbo run typecheck test --filter="./services/*"`(동시 3) — typecheck는 서비스 전부 통과. 시험은 이 PC 자원이 모자라 일곱 서비스에서 `spawn UNKNOWN`·모듈 열기 실패·시간 초과로 파일 단위 실패가 났고(코드 실패가 아님), 그 일곱을 하나씩 다시 돌려 모두 통과했다: ops-svc 223 파일·1821, trust-svc 20·234, identity-svc 77·840, ticket-svc 66·533, payment-svc 93·3695, purchase-svc 188·4684, core-svc 216·1401. turbo 실행에서 처음부터 통과한 것: queue-svc 55·743, admission-ctrl 27·438, realtime-gw 8·89, bundle 4·86, v0-monolith 12·222, pg-simulator 6·109, invariant-checker 2·25, freeze-calendar 3·26, ops-rt 1·10, close-runner 1·14, evidence-collector 1·4, inv-forensics 4·38, rt-pulse 1·3, inv-ingest 5·20, alert-issue-relay 1·8, analytics-ingest 1·12(실패 0). 앞서 ops-svc를 혼자 돌린 첫 판은 223 파일 가운데 1 파일 실패(어느 파일인지 출력을 잘라 보지 못함), 다시 돌린 판은 전부 통과다.
- **그 밖**: 바뀐 경로 eslint 통과, `pnpm lint` 통과, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/ledger.mjs --batch F-03-7 --require` 통과.
- **감독 정리 목록 후보**: TI-01 고친 뒤 ③ 다시 돌리기, `PEAKET_KAFKA_AUTH`를 보는 배포 정책(ADR-0425 '비는 곳'), 점검 보고 요약(D-3), 로컬 kind 데모 오버레이의 `PEAKET_ENV`(D-2), 시험 리뷰 TR-01.

**구현 결과 2차** — 구현 담당(claude-console-F-03-7-demo-impl), 기준 `9e3d2eed7`(시험 고정), 2026-12-05 01:01~01:50. 결과 문서 `docs/review/browser-check/F-03-7/actual-server-demo.md` '구현 결과 2차'.

- **정책(D-5)**: 생성기 `tools/ci/kyverno-policies.mjs`의 `peaket-pod-baseline`에 검사 하나를 더했다(`PEAKET_ENV` 검사 바로 뒤, 세 환경 같은 식): `variables.allContainers.all(c, !has(c.env) || !c.env.exists(e, e.name == 'PEAKET_KAFKA_AUTH' && has(e.value) && e.value == 'plaintext'))`, 거부 문구에 `PEAKET_KAFKA_AUTH`·`ADR-0425`. 모드는 환경 값을 따른다(스테이징·운영 Deny/Fail, 데모 Audit/Ignore). 원천 `policy-values.yaml`은 값이 없어 설명 주석만 더했다. `--write`로 생성 파일 셋을 다시 만들었다(머리 주석 한 구절과 검사 하나). 검사 수 demo 8·staging/prod 9.
- **TR-07**: `has(e.value)` 가름으로 `valueFrom` 항목의 평가 오류를 막았다(그 항목은 통과, 환경마다 갈리지 않음). 정책이 `valueFrom`·`envFrom` 값은 못 본다는 한계는 `docs/devops.md` §4.3·`deploy/policies/kyverno/README.md`·ADR-0425 '비는 곳'에 적었고, 그 길은 공용 뼈대가 스테이징·운영의 `plaintext`를 시작 실패로 막는다고 적었다.
- **정본(TR-09)**: `docs/devops.md` 시험 표에 **`D-T54`**(① 정적, ② kind 입장) 줄, §4.3 '그 밖의 정책' 구현 글, `deploy/policies/kyverno/README.md` 정책 표, ADR-0425 '결과와 위험'(막는 겹 ④로 정책을 더하고 '비는 곳'을 한계·남은 gitops-check로 고침)·'확인', `docs/streaming.md` §2.6 한 구절. 덧붙여 `docs/streaming.md` §10 ST-T14 행의 ④를 비고 칸에서 시나리오·판정 칸으로 옮겼다(장부가 '정본에 없는 세부 번호'로 세던 것, 1차 TR-02 몫의 마무리). develop(`da3c0391d`)의 마지막 D-T는 D-T53이라 D-T54는 비어 있었다 — 합치기 직전 다시 본다.
- **무대 정리**: 시작 때 지우기(`removeStaleContainers`, 접두사 `gate-f034-`)는 데모 컨테이너 둘도 덮는다(실행으로 확인). Windows에서 끝날 때 정리가 돌지 못하는 것은 코드로 고치지 않고 `tools/web-checks/console-commands/README.md` '데모 무대' 컨테이너 줄과 `stage-demo.mjs` 머리 주석을 사실대로 고쳤다. 무대 동작은 바꾸지 않았다.
- **게이트**: `node --test deploy/policies/test/kyverno-policies.test.mjs` 16/16. `node tools/ci/kyverno-policies.mjs --check` 통과. `node --test tools/ci/kyverno-policies.test.mjs tools/ci/gitops-check.test.mjs` 29/29, `node tools/ci/gitops-check.mjs --check` 통과 2·건너뜀 4·실패 0. `pnpm lint` 통과, 바뀐 경로 eslint 통과. `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 14, 기존). 장부: 기준 트리에서 낡았던 README·control-tower와 이 차례의 devops·streaming을 `node tools/ci/ledger.mjs`로 다시 썼다(모두 이 묶음 몫: C-T60 시험 파일 하나 더 셈, ST-T14 ④가 정본 세부로 들어감, D-T54 ①② 자동 시험 둘). 그 뒤 `--check` 통과, `--batch F-03-7 --require` 통과.
- **kind D-T54 ②**: 전용 클러스터 `wc-kyv` → **1/1 통과** → 클러스터 지움.
- **무대 T2-15**: `PEAKET_FIREFOX=system`(설치한 Firefox, BiDi)으로는 Firefox ①이 세 번 모두 실패했다(사유 칸 `fill` 뒤 누름에서 화면이 '사유를 적어 주세요'를 띄우고 POST가 나가지 않음, Chromium은 3/3 통과). Playwright 판 Firefox(구현 결과 1차와 같은 방식)로는 **6/6 통과**. 그림 넷은 이 묶음 것만 다시 찍혔다.
- **시험 이의 TI-02(낮음, Fix-By: test, 고치지 않음)**: `self-review-demo.spec.mjs`의 `resolveFrom`은 누름이 성공했는데 종결 요청이 나가지 않으면(화면 검증에 막힘) 까닭 대신 `waitForResponse` 시간 초과로 실패한다. 누르기 전에 사유 칸이 적은 값을 품었는지(`toHaveValue`) 보는 단언이 있으면 까닭이 바로 보이고 `onReview` 다시 시도에 실린다. 설치 Firefox(BiDi)에서 React 입력 상태가 안 바뀌는 까닭은 가리지 않았다(제품 결함인지 엔진 몰기 방식 탓인지 모름) — 감독 정리 목록 후보.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-7-demo-plan | claude-opus-5-5 | 2026-12-04T22:30+09:00 | 2026-12-04T23:01+09:00 |
| test | claude-console-F-03-7-demo-test | claude-opus-5-5 | 2026-12-04T23:02+09:00 | 2026-12-04T23:25+09:00 |
| review | claude-console-F-03-7-demo-test-review | claude-sonnet-5-5 | 2026-12-04T23:26+09:00 | 2026-12-04T23:28+09:00 |
| review | claude-console-F-03-7-demo-test-review | claude-sonnet-5-5 | 2026-12-05T00:33+09:00 | 2026-12-05T00:36+09:00 |
| review | claude-console-F-03-7-demo-test-review | claude-sonnet-5-5 | 2026-12-05T00:57+09:00 | 2026-12-05T00:58+09:00 |
| impl | claude-console-F-03-7-demo-impl | claude-opus-5-5 | 2026-12-04T23:29+09:00 | 2026-12-05T00:20+09:00 |
| test | claude-console-F-03-7-demo-test | claude-opus-5-5 | 2026-12-05T00:24+09:00 | 2026-12-05T00:32+09:00 |
| test | claude-console-F-03-7-demo-test | claude-opus-5-5 | 2026-12-05T00:37+09:00 | 2026-12-05T00:46+09:00 |
| test | claude-console-F-03-7-demo-test | claude-opus-5-5 | 2026-12-05T00:58+09:00 | 2026-12-05T01:01+09:00 |
| review | claude-console-F-03-7-demo-test-review | claude-sonnet-5-5 | 2026-12-05T01:00+09:00 | 2026-12-05T01:01+09:00 |
| impl | claude-console-F-03-7-demo-impl | claude-opus-5-5 | 2026-12-05T01:01+09:00 | 2026-12-05T01:50+09:00 |
