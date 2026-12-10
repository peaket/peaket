# 작업 계획: F-03-7-demo-fix — 데모 무대 ops-svc가 수사기관 자료 추출 설정 없이 시작하지 못하는 회귀 고치기

- **무엇**: 앞 묶음 F-03-7-demo(R-877)의 데모 무대(`tools/web-checks/console-commands/stage-demo.mjs`)가 F-03-8-ops(R-890, develop `017638a03`)가 더한 시작 조건 때문에 깨진 것을 고친다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 관제 서버(ops-svc)는 이제 `PEAKET_ENV`가 `local`·`ci`가 아니면, 수사기관 자료를 뽑는 데 필요한 설정(자료 주인 서비스 주소 넷, 접속기록 저장소 주소와 읽기 비밀, 제출 파일 버킷·암호 키·저장소 끝점)이 하나라도 비었을 때 켜지다 멈춘다(`services/ops-svc/src/modules/compliance/authority-extraction-wiring.ts`의 `complianceExtractionFromEnv`, 88~90행). 데모 무대는 ops-svc를 `PEAKET_ENV=demo`로 띄우면서 그 설정을 주지 않아 `pnpm run console-demo`(T2-15)가 무대 준비에서 멈춘다. 이 흐름(접속기록 자기 점검)은 자료 추출을 한 번도 부르지 않으므로, **무대에만 로컬 흉내 값을 주면 된다.** 운영 코드는 고치지 않는다(운영·스테이징이 설정 없이 못 뜨는 것이 맞는 동작이다).
- **영향 범위**: 데모 무대(`PEAKET_CONSOLE_STAGE_DEMO=1`)만. kind `lane4-demo`는 `PEAKET_ENV=local`이라 영향 없다. `console-close` 등 다른 무대는 local이라 영향 없다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`, 출발 develop `7219d64e4`.
- **묶음 ID와 차례**: 묶음 ID `F-03-7-demo-fix`. F-03-7 기능 행은 B등급이다(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록, 구현 뒤 리뷰 없음, `Batch-Order` 꼬리말 없음).
- **정본**: `docs/review/plans/F-03-7-demo.md` §3(데모 ops-svc가 요구하는 값 표 — 이 묶음이 한 줄 더한다), `docs/review/plans/F-03-8-ops.md`(추출 설정 이름), `docs/devops.md` §4.3, ADR-0425.

## 감독에게

1. **[확인] 고치는 곳은 무대 한 곳이다**: `stage-demo.mjs`의 `opsEnv()`(180~195행)가 주는 값에 추출 설정 일곱 개를 더한다. `stage.mjs`의 `opsEnvOf`가 이미 주는 `PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PAYMENT_GRPC_ADDR`(`stage.mjs:445·452`)와, core 켜기가 주는 `PEAKET_CORE_GRPC_URL`(`:462`)·`PEAKET_INTERNAL_TOKEN`·`PEAKET_INTERNAL_GRPC_TOKEN`은 그대로 쓴다(데모는 core 켜기를 요구한다). 새로 주는 것은 아래 둘 몫이다.
   - **자료 주인 주소**: `PEAKET_PURCHASE_GRPC_ADDR`만 무대에 없다(bundle의 purchase-svc는 gRPC 주소가 없다, `stage.mjs:600`). 추천: 듣지 않는 루프백 주소 `127.0.0.1:1`[가정]. 추출을 실제로 부르지 않고 gRPC 클라이언트는 처음 부를 때 접속하므로 시작은 통과한다.
   - **그 밖 흉내 값 [가정]**: `PEAKET_ACCESS_LOG_CLICKHOUSE_URL=http://127.0.0.1:1`, `PEAKET_AL_AUTHORITY_READER_PASSWORD`는 무대가 실행마다 `randomBytes`로 만든 값(`stage-demo.mjs`의 파트너 비밀번호와 같은 꼴, 문서·로그·`/stage/status`에 싣지 않음), `PEAKET_COMPLIANCE_BUCKET=gate-demo-compliance`, `PEAKET_COMPLIANCE_KMS_KEY_ID=alias/gate-demo`, `PEAKET_COMPLIANCE_S3_ENDPOINT=http://127.0.0.1:1`. 모두 로컬 대역이고 무대 밖으로 나가지 않는다. 감독이 다른 이름을 원하면 시험 리뷰 전에 알린다.
2. **[감독 결정 필요] 시험이 무엇을 부르나**: 추천은 `createDemoStage`에 가짜 `docker`·`waitFor`·`freePort`를 넣어 `startContainers()`·`createPartnerLogin()` 뒤 실제 `opsEnv()` 결과를 `complianceExtractionFromEnv`에 넣는 방식이다(진짜 `opsEnv()`를 보므로 무대 값을 다른 곳에 베끼지 않는다). `opsTopics()`가 ops-svc 빌드 `dist/consumers/index.js`를 읽으므로 시험은 빌드를 요구한다(없으면 시험 이름이 말해 주는 글로 실패). 대안: `opsEnv()`가 부르는 순수 함수 `demoComplianceEnv()`를 `stage-demo.mjs`가 내보내고 시험이 그것만 부른다(빌드·가짜가 덜 들지만 `opsEnv()`가 그 함수를 부르는지는 못 본다). 추천 방식이 가짜 준비에서 막히면 시험 담당이 대안으로 내려가되 '시험 이의'로 알린다.
3. **[위험] 이름·값 말고 더 있을 수 있는 시작 조건**: `complianceExtractionFromEnv`가 시작에서 던지는 값은 위 일곱뿐이지만, F-03-8-ops가 `main.ts` 등에 다른 시작 조건(예: 문서 저장소를 시작 때 접속 확인)을 더했을 수 있다. 구현 담당이 데모 무대를 실제로 띄워 보고(게이트의 `console-demo` 6/6) 새 요구가 나오면 같은 자리에 더하고 README에 적는다. 이 묶음은 그 값을 지금 코드 읽기로만 확인했다[확인 필요: Docker 실행].
4. **[위험] 옛 빌드**: 작업 트리의 `services/ops-svc/dist`에는 아직 `authority-extraction-wiring.js`가 없다(옛 빌드). 시험·구현 담당은 `pnpm exec turbo run build --filter=@peaket/ops-svc^... --filter=@peaket/ops-svc`(또는 `tsc -b`)로 먼저 빌드한다.
5. **하지 않음**: ops-svc·platform 코드, 운영·스테이징 설정 규칙, 접속기록 ClickHouse·S3·KMS를 실제로 띄우기, 수사기관 자료 추출 흐름의 무대 시험(그건 `-stage` 묶음 몫), kind 데모 오버레이.
6. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다.

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| D-1 | 자료 주인·접속기록·S3 흉내 주소 | 듣지 않는 루프백 `127.0.0.1:1`[가정], 이름은 감독에게 1 | 추천대로(감독 결정 2026-12-05) |
| D-2 | 시험이 부르는 것(감독에게 2) | 가짜 의존을 넣은 `createDemoStage().opsEnv()` | 추천대로(감독 결정 2026-12-05) |
| D-3 | 읽기 비밀 | 실행마다 `randomBytes`로 만든다. 문서에 적지 않는다 | 추천대로(감독 결정 2026-12-05) |

## 계획

### 1. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `tools/web-checks/console-commands/stage-demo.test.mjs`(새) | 시험 ①② (§2) | 시험 |
| `tools/web-checks/package.json` | `scripts.test`의 `node --test` 목록에 `"console-commands/*.test.mjs"` 한 항목(의존성·잠금 파일은 바꾸지 않는다) | 시험 |
| `tools/web-checks/console-commands/stage-demo.mjs` | `opsEnv()`에 추출 설정 값 얹기(필요하면 순수 보조 함수 `demoComplianceEnv()`를 내보낸다), 머리 주석·값 목록 한 줄 | 구현 |
| `tools/web-checks/console-commands/README.md` | '데모 무대' 절 '**ops-svc에 더하는 값**' 줄에 추출 설정 한 구절(값 이름만, 비밀 값 없음) | 구현 |
| `docs/review/plans/F-03-7-demo.md` | §3 표에 한 줄 덧붙이지 않는다(검토 기록이라 닫힌 문서). 이 계획이 대신 가리킨다 | — |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `services/**`, `packages/**`, `stage.mjs`(추출 값이 `opsEnv()` 한 곳으로 충분하면), 기존 시험·설정, `docs/api/**`·생성물 | — |

- 시험·구현 경계: 구현 커밋이 시험 파일(`*.test.*`)을 고치면 roles-check가 실패한다. `package.json` scripts는 시험 담당이 고친다.
- 다른 갈래: ops-svc는 다른 세션이 동시에 고친다. 이 묶음은 `services/**`를 읽기만 한다.

### 2. 시험(시험 담당이 기준 트리에서 실패를 보인다)

이름은 `F-03-7-fix T2-15 ① …`처럼 묶음 ID와 판정 ID(T2-15, 데모 무대 성공 흐름의 전제)를 단다. 장부(`tools/ci/ledger.mjs`)가 이름으로 찾으니, 시험 담당은 `node tools/ci/ledger.mjs --batch F-03-7 --require`가 새 이름을 어떻게 세는지 확인하고 정본 세부 번호 문제(C-T60·T2-15 줄)가 나면 감독에게 알린다.

실행: `node --test console-commands/stage-demo.test.mjs`(`tools/web-checks` 폴더 기준, `PEAKET_*` 값은 읽지 않는 순수 시험, Docker 없음).

- **① 데모 무대의 ops-svc 값으로 추출 조립이 시작한다**: 무대 기본 값(`stage.mjs`가 이미 주는 주소·토큰: `PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_CORE_GRPC_URL`·`PEAKET_INTERNAL_GRPC_TOKEN`·`PEAKET_INTERNAL_TOKEN`을 시험이 가짜 값으로 둔다)에 `createDemoStage(가짜 의존).opsEnv()` 결과를 얹은 환경을 ops-svc 빌드(`services/ops-svc/dist/modules/compliance/authority-extraction-wiring.js`)의 `complianceExtractionFromEnv(env, { clock, log })`에 넣는다. 던지지 않고, `missing`이 빈 배열이고, `documentBlobs`가 있으며(버킷이 있다는 뜻), `close()`가 던지지 않는다. `env.PEAKET_ENV`가 `demo`인 것도 함께 단언한다(local이면 이 시험이 아무것도 못 본다). **기준 트리에서는 '수사기관 자료 추출 설정이 없다' 글로 던져 실패한다**(예상).
- **② 짝(음성 대조)**: 같은 환경에서 추출 설정 일곱 가운데 하나(예 `PEAKET_COMPLIANCE_BUCKET`)를 지우면 같은 함수가 그 이름을 담은 글로 던진다. 시험 ①이 '아무 환경이나 통과'가 아님을 보인다(가짜 조립·초록불 방지). ①이 기준 트리에서 실패하므로 ②는 기준 트리에서 통과한다 — ①이 실패하는 까닭이 '설정 없음'임을 ②가 증명한다.
- 안티패턴 지침(`.claude/skills/peaket-test-antipatterns/SKILL.md`): 고정 대기·ops-svc 내부 로직 모킹 없음(가짜는 `docker`·`waitFor`·`freePort` 의존뿐이고 무대 바깥 경계다). 비밀 값은 단언 글·로그에 싣지 않는다.

### 3. 구현 안내

- 값 일곱(감독에게 1)을 `opsEnv()`의 반환 객체에 더한다. 비밀은 `partnerPassword`처럼 `createDemoStage` 안에서 실행마다 만든다. `removeContainersSync` 등 정리는 바뀌지 않는다.
- 다시 띄우기(`POST /stage/ops/restart`)는 `opsEnv()`를 다시 부르므로 같은 값을 준다.
- 새 외부 패키지·잠금 파일 변경 없음.

### 4. 게이트(구현 담당)

1. `node --test console-commands/stage-demo.test.mjs`(`tools/web-checks`) 통과, 그 폴더 `pnpm test`(전체 node 시험) 통과.
2. 회귀: 서비스·데모 콘솔 빌드 뒤 **`pnpm run console-demo` 6/6**(Chromium·Firefox 각 ①②③, Docker `docker` 잠금 안, 끝나면 컨테이너 `docker rm -f -v`·잠금 놓기·콘솔을 운영 빌드로 되돌리기, 명령은 `tools/web-checks/console-commands/README.md` '데모 무대'). Firefox가 안 뜨는 PC는 앞 묶음 기록대로 Playwright 판을 쓴다.
3. 바뀐 경로 `pnpm exec eslint tools/web-checks/console-commands`, `python -I -X utf8 tools/doc-check/check_all.py`(README·계획을 고쳤으므로), `node tools/ci/ledger.mjs --batch F-03-7 --require`.

## 리뷰

### 시험 리뷰(claude-console-F-03-7-demo-fix-test-review, 2026-12-05 08:24~08:25)

**판정: 통과 — 시험 고정.** `node --test console-commands/stage-demo.test.mjs`: ① 실패(추출 설정 넷 없음 — 회귀의 올바른 까닭), ② 통과. 진짜 `createDemoStage().opsEnv()` 값을 ops-svc 빌드의 `complianceExtractionFromEnv`에 넣고 `PEAKET_ENV=demo`를 단언해 실제 무대와 같은 조건이다. 가짜는 무대 바깥 경계(docker·waitFor·freePort)뿐이고 모르는 docker 명령은 던진다. 값을 베끼지 않아 D-1·D-3과 충돌하지 않고, 음성 대조 ②가 엄격 판정을 증명하며, 출력에는 설정 이름만 나온다.

- TR-01(참고): ①이 실패하면 `demo.removeContainersSync()`에 닿지 못하지만 가짜 docker라 무해하다.
- 한계: `main.ts`의 다른 시작 조건은 Docker `console-demo` 게이트 몫.

## 시험 결과

(시험 담당이 '실패 확인', 구현 담당이 '구현 결과'를 채운다)

### 실패 확인

- **방식**: 감독 결정 D-2대로 진짜 `createDemoStage(...)`에 가짜 `docker`(받는 명령 `run`·`port`·`exec`만, 모르는 명령은 던짐)·`waitFor`(조건을 부르지 않고 바로 끝남)·`freePort`를 넣고 `startContainers()`·`createPartnerLogin()` 뒤 실제 `opsEnv()`를 부른다. 그 값을 `stage.mjs` `opsEnvOf`와 같은 차례로 시험용 기본 값(`PEAKET_ENV=local`, identity·payment·core gRPC 주소, 내부 토큰 둘) 위에 얹어 ops-svc 빌드의 `complianceExtractionFromEnv`에 넣는다. 대안(순수 보조 함수)으로 내려가지 않았다(시험 이의 없음). `opsTopics()`가 ops-svc 빌드를 읽으므로 먼저 `pnpm exec turbo run build --filter=@peaket/ops-svc`(6개 성공)로 빌드했다. 빌드가 없으면 시험이 그 명령을 말하며 실패한다.
- **기준 트리**(develop `94b9bd245`, `stage-demo.mjs` 그대로): `tools/web-checks`에서 `node --test console-commands/stage-demo.test.mjs` → 2개 가운데 1 통과·1 실패.
  - ① 실패: `Got unwanted exception … 수사기관 자료 추출 설정이 없다(local·ci 밖에서는 꼭 필요하다): PEAKET_PURCHASE_GRPC_ADDR, PEAKET_ACCESS_LOG_CLICKHOUSE_URL, PEAKET_AL_AUTHORITY_READER_PASSWORD, PEAKET_COMPLIANCE_BUCKET`. 예상한 까닭 그대로이고, 무대 기본 값이 주는 identity·payment·core 주소와 토큰은 빠짐 목록에 없다(무대에 새로 줄 값이 그 넷과 선택 둘(KMS 키·S3 끝점)임을 보인다).
  - ② 통과: 버킷을 지운 환경에서 같은 글로 던지고 `PEAKET_COMPLIANCE_BUCKET`을 담는다(①이 실패하는 까닭이 '설정 없음'임을 증명).
- **바른 값이면 통과하는지(덧붙인 확인)**: 작업 폴더 밖 임시 스크립트로 감독에게 1의 흉내 값을 더한 `PEAKET_ENV=demo` 환경을 같은 빌드 함수에 넣으니 `missing`이 `[]`, 제출 파일 저장소가 있고 `close()`가 됐으며, 거기서 버킷만 지우면 `PEAKET_COMPLIANCE_BUCKET` 하나만 담아 던졌다. 시험이 바른 구현을 막지 않는다.
- `tools/web-checks/package.json` `scripts.test`에 `"console-commands/*.test.mjs"`를 더했다(이 폴더의 `*.test.mjs`는 이 파일 하나). 구현 전에는 그 폴더 `pnpm test`가 ①로 실패한다.
- **장부**: 시험 이름은 `F-03-7-fix T2-15 ①·②`다. `T2-15`는 장부 ID 꼴(`X-T숫자`)이 아니어서 장부가 세지 않는다. `node tools/ci/ledger.mjs --batch F-03-7 --require`는 그대로 통과(범위 C-T7 ③·C-T8·C-T31 ③, 자동 시험 3).
- 기준 트리 실패 뒤 시험 파일은 고치지 않았다.

### 구현 결과

- **바꿈**: `stage-demo.mjs`의 `opsEnv()`에 추출 흉내 값 여섯을 얹었다(감독 결정 D-1·D-3): `PEAKET_PURCHASE_GRPC_ADDR=127.0.0.1:1`, `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`·`PEAKET_COMPLIANCE_S3_ENDPOINT`=`http://127.0.0.1:1`(듣지 않는 루프백), `PEAKET_AL_AUTHORITY_READER_PASSWORD`(`createDemoStage` 안에서 실행마다 `randomBytes(18)`, 상태·로그에 싣지 않음), `PEAKET_COMPLIANCE_BUCKET=gate-demo-compliance`·`PEAKET_COMPLIANCE_KMS_KEY_ID=alias/gate-demo`[가정]. 필수 일곱 가운데 identity·payment·core 주소는 무대가 이미 준다. 머리 주석과 README '데모 무대' 절 '**ops-svc에 더하는 값**' 줄에 값 이름만 더했다. 시험 파일·`services/**`·`stage.mjs`는 고치지 않았다.
- **게이트**(2026-12-05, `tools/web-checks`): `node --test console-commands/stage-demo.test.mjs` 2/2 통과, 그 폴더 `pnpm test` 165/165 통과. 회귀: 서비스 빌드(turbo 14개 성공)·데모 콘솔 빌드 뒤 Docker `docker` 잠금 안에서 `pnpm run console-demo` **6/6 통과**(Chromium·Firefox(Playwright 판) 각 ①②③, 1.8분). 무대 로그에 'ops-svc 준비(PEAKET_ENV=demo)'가 찍혔고, 위 일곱 말고 새 시작 조건은 나오지 않았다. 로그에 읽기 비밀 이름·추출 경고는 0줄. 끝난 뒤 남은 `gate-f034-` 컨테이너 넷을 `docker rm -f -v`로 지우고 콘솔을 운영 빌드로 되돌리고 잠금을 놓았다. `pnpm exec eslint tools/web-checks/console-commands` 오류 0, `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 14, 이 묶음 밖), `node tools/ci/ledger.mjs --batch F-03-7 --require` 통과(자동 시험 3).
- **알림**: `console-demo`가 앞 묶음 그림 `docs/review/browser-check/F-03-7/scr032-access-self-demo-*.png` 넷을 다시 찍었다(감독이 되돌림).

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-7-demo-fix-plan | claude-sonnet-5-5 | 2026-12-05T08:15+09:00 | 2026-12-05T08:19+09:00 |
| test | claude-console-F-03-7-demo-fix-test | claude-opus-5-5 | 2026-12-05T08:19+09:00 | 2026-12-05T08:24+09:00 |
| review | claude-console-F-03-7-demo-fix-test-review | claude-sonnet-5-5 | 2026-12-05T08:24+09:00 | 2026-12-05T08:25+09:00 |
| impl | claude-console-F-03-7-demo-fix-impl | claude-opus-5-5 | 2026-12-05T08:25+09:00 | 2026-12-05T08:34+09:00 |
