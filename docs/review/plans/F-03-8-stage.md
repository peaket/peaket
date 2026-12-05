# 작업 계획: F-03-8-stage — 실제 자료 주인 넷·접속기록·S3 흉내를 켠 무대에서 SCR-032 승인 → 제출 파일 → 내려받기 → 제출 기록을 브라우저로 보기

- **무엇**: 상위 계획 `docs/review/plans/F-03-8-extract.md` §4.6의 마지막 묶음 `F-03-8-stage`(T2, ADR-0418 결정 3)의 작업 목록이다. 앞 묶음들(`F-03-8-canon`·`-src-a`·`-src-b`·`-ops`·`-ops-retry`)이 '`-stage`에 넘김'으로 남긴 것을 모두 모아 실제 서버를 띄운 무대에서 본다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 지금까지는 자료 주인 서비스(계정·예매·결제·게시물)와 관제 서버(ops-svc)를 따로따로, 또는 흉내 짝을 붙여 시험했다. 이 묶음은 이 PC의 Docker 무대에 **진짜 서버들을 함께 띄우고**(purchase·payment는 운영과 같은 시작 파일 `start.ts`로), 관제 콘솔 화면에서 운영자가 추출을 요청하고 commander(관제 최고 권한자)가 승인하면 제출 파일이 실제로 만들어지고, 그 파일을 내려받으면 열람 기록이 남고, 제출 기록까지 적히는지를 브라우저로 누른다. 자료 주인 하나를 멈췄다 살려 '다시 뽑기'가 실제 시간으로 도는지도 본다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 develop `22428e3b4`(`-ops-retry` 합침·R-897까지).
- **묶음 ID와 차례**: 묶음 ID `F-03-8-stage`. F-03-8 행은 B등급(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록, 구현 뒤 리뷰 없음).
- **정본**: `docs/features/control-tower.md` §9('자료 추출·제출 승인' ①~④·P3·P7, 데드라인)·§14 C-T17(509행)·C-T19 ①(511행)·C-T59 ⑤⑥(551행)·C-T74 ⑤(566행)·C-T77 ①(569행)·C-T78 ①②(570행)·§16 자료 추출 줄('배포 뒤 확인: 로컬 무대에서 C-T59 ⑤'), [ADR-0430](../../adr/0430-authority-data-extraction-sources.md), ADR-0418 결정 1~4, `docs/design/d5-screen-blueprint.md` SCR-032, `docs/data.md` `admin_data_access`·제공 대장, `docs/security/asvs/control-tower.md`(2.2.3·4.1.1·5.3.1·8.2.2·14.1.1).
- **용어**: '무대'는 시험용으로 진짜 서버들을 띄운 자리다(`tools/web-checks/console-commands/stage.mjs`). '덧붙임'은 무대에 켜기 값 하나로 더하는 부분이다(`stage-apply.mjs`·`stage-demo.mjs`와 같은 꼴). '자료 주인'은 자료를 자기 DB에 가진 서비스, '원천'은 ops-svc가 부르는 그 서비스의 `AuthorityDataService`(gRPC)와 접속기록 ClickHouse다. 'S3 흉내'는 moto(AWS S3·KMS를 흉내 내는 시험 서버)다. '탐침'은 무대가 원천 하나를 직접 불러 답 코드를 보는 확인 호출이다.

## 감독에게

1. **[확인한 사실] 지금 무대의 bundle은 purchase gRPC 포트가 없다**: 무대는 받는 쪽 넷을 합본(`services/bundle`)으로 한 프로세스에 띄우고 환경 값은 `tools/local/v1-stage.mjs` `v1EnvFiles`가 만든다. purchase-svc 값에는 `PEAKET_GRPC_PORT`가 없고(`v1-stage.mjs:146-160`, payment 135행·queue 169행만 있다), 무대의 포트 표도 purchase에 `grpc`가 없다(`stage.mjs:600`). purchase-svc `start.ts`는 `PEAKET_GRPC_PORT`가 있을 때만 gRPC를 연다(`services/purchase-svc/src/start.ts:1249`, 없으면 경고 한 줄). 그래서 지금 무대에서는 `peaket.purchase.v1.AuthorityDataService`(`start.ts:1233-1239`)를 부를 길이 없다. 추출 덧붙임이 purchase 환경 파일에 `PEAKET_GRPC_HOST=127.0.0.1`·빈 포트를 더한다(§4.2). payment는 이미 업무 gRPC 포트가 열려 있고(`bundlePorts.paymentGrpc`) ops-svc도 그 주소를 받는다(`stage.mjs:452`). 이렇게 하면 W17(purchase·payment 시작 파일에 원천이 실리고 토큰을 넘기는지)을 운영과 같은 `start()`로 본다(합본은 `@peaket/purchase-svc/start`·`@peaket/payment-svc/start`를 그대로 부른다, `services/bundle/src/bundle.ts:159-160`).
2. **[확인한 사실] 부르는 쪽 확인은 토큰이 없으면 꺼진다 → 탐침이 W17을 가른다**: 원천 처리기는 `internalToken`을 받지 못하면 모든 호출자를 받는다(`services/purchase-svc/src/modules/authority-data/inbound/authority-data.grpc.ts:137`, 넷 모두 같은 꼴). 그래서 '시작 파일이 토큰을 넘기지 않음'은 정상 추출로는 드러나지 않고, **틀린 토큰으로 불러 `PERMISSION_DENIED`가 오는지**로만 드러난다(C-T77 ①). 무대 끝점 `POST /stage/extract/probe`를 새로 둔다(§6.1). core는 업무 gRPC 포트로만 부르므로 TR-02(업무 묶음 안인지)도 같은 탐침이 본다.
3. **[감독 결정 필요] 데드라인 실제 무대(G-3)**: 앞 묶음이 '결정적으로 재현할 길을 못 찾았다'며 넘긴 몫이다(`F-03-8-src-a.md:308`). 무대에서는 길이 있다: PostgreSQL에서 그 원천이 읽는 표에 `ACCESS EXCLUSIVE` 잠금을 쥔 세션을 하나 두면 읽기가 잠금을 기다리다 `statement_timeout`(호출 남은 시간과 원천 상한 가운데 작은 값, `domain/authority-data.ts:179-182`)에 끊겨 57014 → `DEADLINE_EXCEEDED`가 된다. 탐침의 호출 마감을 원천 상한보다 길게(15초 [가정]) 주면 클라이언트 쪽 마감과 갈린다(서버가 먼저 끊고 글 '시간 안에 처리하지 못했다', 걸린 시간 < 15초). 추천: 넷 모두 본다(표 이름은 각 `drizzle-authority-*.ts`, 잠금은 12초 [가정]). 대안: purchase 하나만(가장 무거운 표).
4. **[감독 결정 필요] Firefox 몫(G-4)**: 상위 계획 §4.6은 'Chromium·Firefox'라 했지만 추출 요청과 승인은 패스키 재인증이 필요하고 가상 인증기(CDP WebAuthn)는 Chromium만이다(F-03-7-close와 같다). 추천 (가): Firefox 시험은 **추출 요청·승인을 화면 대신 REST로 하되 재인증 assertion을 시험 도우미가 무대의 패스키 재료로 직접 서명**해 EXTRACTED 건을 만들고(`tools/local/demo/runner.mjs:601-680`의 '시드 패스키로 WebAuthn assertion 직접 만들기'와 같은 방법, 서명 횟수는 `status.accounts.<key>.passkey.signCount` + 1), 화면에서는 **제출 파일 보기·내려받기·`DATA_EXPORT`·제출 기록**만 누른다. 내려받기(`<a download>`·`Content-Disposition`)는 엔진마다 다른 브라우저 동작이라 Firefox 몫의 값이 있다. (나) Chromium만 하고 상위 계획과 다름을 기록에 적는다(도우미 40줄 남짓이 없어 가볍다). (다) 비추천: Firefox 시험이 같은 실행의 Chromium 시험이 만든 건을 이어 쓴다(시험 사이 순서 의존).
5. **[감독 결정 필요] 다시 뽑기는 실제 시간으로 기다린다(G-5)**: 정비 작업 주기는 5분, 선점 창은 2분이고(정본 §9 P7, `-ops-retry` R-2) 바꾸는 환경 값이 없다(`services/ops-svc/src/jobs/data-request-extract-retry.ts`, `main.ts:571`). 첫 바퀴는 ops-svc가 뜬 지 5분 뒤라, 승인부터 EXTRACTED까지 최악 약 7분이다. 추천: 서비스 코드에 시험용 값을 넣지 않고 **실제 시간으로 조건 대기**(5초 간격 다시 읽기, 상한 9분 [가정], 시험 한도 11분 [가정])한다. C-T78 ②의 '정비 작업 주기를 넘긴다'를 실제 주기로 지키는 길이다. 대안: ops DB의 `updated_at`을 psql로 앞당겨 선점 창 2분을 건너뛴다(최악 5분, 상태 손댐이라 비추천), 주기 환경 값을 ops-svc에 더한다(제품 고침·범위 밖, 비추천).
6. **[감독 결정 필요] 멈췄다 살릴 원천은 core-svc(G-6)**: identity는 관리자 로그인·재인증을 맡아 멈출 수 없고, purchase·payment는 합본 한 프로세스라 하나만 멈출 수 없다. core-svc는 따로 뜬 자식 프로세스라 멈췄다 같은 포트로 다시 띄울 수 있다(`-ops-retry` 통합 시험 C-T78 ②도 core를 멈췄다). 끝점 `POST /stage/extract/core/stop`·`/start`(§6.1). 다시 띄울 때 core 로그인 만들기·웹 캐시 기록기를 되풀이하지 않는다(`startCore`가 둘 다 부른다, `stage.mjs:741-744` — 구현이 나눈다). 대안: ClickHouse 컨테이너를 `docker pause`/`unpause`(접속기록 쪽 C-T78, 접속이 매달려 원천 상한까지 기다림 — 가능하지만 core 쪽이 흐름이 짧다).
7. **[감독 결정 필요] 픽스처는 시험이 넣는다(G-7)**: 기존 꼴(`compliance-actions.spec.mjs`·`audit-compliance.spec.mjs`)대로 시험이 `status`가 준 컨테이너 ID로 `docker exec … psql`(identity·purchase·payment·core DB)과 `docker exec … clickhouse-client`(접속기록)로 넣는다. 무대는 컨테이너 ID·버킷 이름·moto 포트만 준다(비밀은 싣지 않는다). 대안: 무대가 `POST /stage/extract/seed`로 다섯 원천을 한 번에 채운다(픽스처가 구현 쪽으로 가서 시험이 무엇을 넣었는지 안 보임, 비추천).
8. **[알림] 무대 PC 메모리**: 지금 이 PC 여유 12.1GB(2026-12-05 09:2x, 다른 갈래 kind 하나가 떠 있음), 감독이 말한 4~8GB보다 넉넉하다. 이미지는 모두 받아 둔 것이다(`motoserver/moto:5.2.5`, `clickhouse/clickhouse-server:24.12`, `postgres:18-alpine`, `valkey/valkey:8.1-alpine` — 새로 받는 것 없음). 어림은 §4.4(약 2.5~3.5GiB). 무거우면 줄이는 길도 §4.4에 적었다.
9. **[판정 의견] OPS-400 체크 여부**: 이 묶음이 끝나도 OPS-400 줄은 **체크하지 않는다**가 의견이다. 까닭과 길은 §10. 남는 것은 C-T60 '점검 보고 요약'(T1, 제품에 없음, 맡을 행 없음)이고, ADR-0418 결정 1·2('맡을 행이 없는 목표 안 몫이 남으면 체크하지 않는다', 리뷰 RV-04)에 걸린다. 풀려면 ★소유자 결정(새 행 또는 '만들지 않음')이 필요하다(G-9).
10. **[알림] F-03-8 행 장부 범위 칸이 아직 `-`다**: `-src-a` S-6에서 감독이 `C-T77, C-T78, C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤`로 정했지만 `docs/BUILD_ORDER.md` 74행 장부 칸은 `-` 그대로다. 행을 '완료'로 올리는 기록 커밋에서 채우고 `ledger --batch F-03-8 --require`를 돌린다(§8 5). C-T19 ①을 더할지도 그때 정한다(G-8).
11. **하지 않음**: 서비스·콘솔 코드(`services/**`·`apps/**`), 계약·생성물, 마이그레이션, 정비 작업 주기 값, APPROVED에서 빠져나가는 전이(★O-10), 실제 S3 버킷·KMS·운영 ClickHouse(T4), C-T74 ①~④(D-9), 점검 보고 요약(§10), WebKit(HTTP 무대의 `__Host-` 쿠키, F-03-7 T4), 성능 측정, `stage-apply.mjs`·`stage-demo.mjs` 고치기.
12. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다).

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| G-1 | 덧붙임 이름·꼴 | `PEAKET_CONSOLE_STAGE_EXTRACT=1`, 새 파일 `stage-extract.mjs`, core 켜기 필수, ops-svc는 `local`(§4.1) | 추천대로(감독 결정 2026-12-05) |
| G-2 | ClickHouse·moto를 무대에 넣나 | 넣는다(접속기록 C-T17·S3 제출 파일이 실제로 돈다). 무거우면 §4.4 줄이는 길 | 추천대로(감독 결정 2026-12-05) |
| G-3 | 데드라인 탐침(감독에게 3) | 표 잠금으로 넷 모두 | 추천대로(감독 결정 2026-12-05) |
| G-4 | Firefox 몫(감독에게 4) | (가) REST + 도우미 서명 assertion으로 EXTRACTED를 만들고 화면은 내려받기·열람 기록·제출 기록 | (가) 추천대로(감독 결정 2026-12-05) |
| G-5 | 다시 뽑기 대기(감독에게 5) | 실제 시간 조건 대기, 상한 9분 | 추천대로(감독 결정 2026-12-05) |
| G-6 | 멈출 원천(감독에게 6) | core-svc, 무대 끝점 stop·start | 추천대로(감독 결정 2026-12-05) |
| G-7 | 픽스처 자리(감독에게 7) | 시험이 `docker exec`로 넣는다 | 추천대로(감독 결정 2026-12-05) |
| G-8 | 장부 범위 칸(감독에게 10) | S-6 값 + `C-T19 ①`은 넣지 않는다(F-03-8 완료 정의 밖, ops-retry가 기록에서 시나리오만 더함) | 추천대로(감독 결정 2026-12-05) |
| ★G-9 | OPS-400 꼬리의 '점검 보고 요약'(§10) | (가) 작은 새 행(T1)을 RECLASS-ROWS 절차로 넣어 OPS-400은 '넘김'으로 체크. 소유자 결정 필요 | **(가) 소유자 결정 2026-12-05 '작은 새 행으로 만든다'** — C-T60 점검 보고 요약을 새 기능 행(T1)으로 넣고 OPS-400은 그 행으로 넘겨 이 묶음 뒤 체크 |

## 계획

### 1. 범위와 비목표

**한다(T2: 이 PC의 Docker 무대와 Playwright)**

1. **무대 덧붙임 '추출 무대'**(`PEAKET_CONSOLE_STAGE_EXTRACT=1`): ClickHouse 컨테이너(접속기록 표·사용자 `al_authority_reader`), moto 컨테이너(버킷·KMS 키), 합본 purchase-svc의 업무 gRPC 포트, ops-svc의 추출 설정 일곱(원천 넷 + 접속기록 둘 + 저장소)과 AWS 흉내 자격, 무대 끝점(상태 칸·탐침·core 멈춤/살림).
2. **화면 시험**(새 spec 하나): C-T59 ⑤ 끝까지(REVISE 거부 → 다시 요청 → 승인 → EXTRACTED), 제출 파일 내용(C-T17 범위 밖 0건·C-T74 ⑤ 금지 칸 없음·이용 제한 문구), 내려받기와 `DATA_EXPORT`(C-T19 ①), 제출 기록(C-T59 ⑥ 다른 SHA-256 막힘·맞는 값은 대장), 접속기록 추출(C-T17 CDR), 다시 뽑기(C-T78 ①②).
3. **서버 탐침**(브라우저 없음, 한 엔진만): 원천 넷의 부르는 쪽 확인(C-T77 ①·W17·TR-02)과 데드라인.
4. 결과 문서 `docs/review/browser-check/F-03-8/actual-server-extract.md`(새, 예정).
5. 실제 무대로 드러나는 제품 결함은 '시험 결과'에 까닭과 함께 적고 감독에게 알린다(범위가 바뀐다 — 서비스 코드는 이 묶음이 바로 고치지 않는다).

**하지 않는다**: '감독에게' 11.

### 2. 앞 묶음이 '-stage에 넘김'으로 남긴 것(모음)

| # | 넘긴 것 | 넘긴 곳 | 이 묶음에서 | 시험 |
| --- | --- | --- | --- | --- |
| H-1 | purchase `start.ts` 실제 기동 조립(W17: 원천을 싣는지·토큰을 넘기는지) | `F-03-8-src-a.md:198·221·276·308` | 합본 purchase에 gRPC 포트를 주고 탐침(틀린 토큰 → `PERMISSION_DENIED`, 무대 토큰 → OK)과 실제 추출(BOOKINGS·예매자 칸) | T2-6 ①, T2-1 |
| H-2 | payment `start.ts` 실제 기동 조립 | `F-03-8-src-b.md:88·134·159` | 이미 열린 payment 업무 포트로 탐침과 실제 추출(BUYER_INFO 결제 메타) | T2-6 ①, T2-1 |
| H-3 | core 업무 gRPC 묶음 안 확인(TR-02) | `F-03-8-src-b.md:169`, `F-03-8-ops.md:314` | ops-svc가 받은 core 업무 포트(`PEAKET_CORE_GRPC_URL`)로 탐침·실제 추출(POSTS) | T2-6 ①, T2-1 |
| H-4 | 데드라인 실제 무대(57014 → `DEADLINE_EXCEEDED`, 그 밖 INTERNAL) | `F-03-8-src-a.md:308·321`, `-src-b.md:159·170` | 표 잠금 탐침(감독에게 3) | T2-6 ② |
| H-5 | SCR-032 commander 승인 뒤 EXTRACTED·제출 파일 내려받기·DATA_EXPORT | 상위 §4.6, `-ops.md:24`, `-ops-retry` R-5 | 화면 흐름 | T2-1~T2-3, T2-5 |
| H-6 | 다시 뽑기(원천 하나를 멈췄다 살림), `main.ts`가 정비 작업을 켜는지(R11) | `-ops-retry.md:19·124` | core 멈춤 → 승인 → APPROVED → 살림 → 실제 주기 뒤 EXTRACTED | T2-4 |
| H-7 | C-T59 ⑤⑥·C-T17·C-T74 ⑤·C-T78·C-T19 ① 화면 쪽 | 상위 §4.6, 정본 §16 '배포 뒤 확인' | 위 시험들 | T2-1~T2-5 |
| H-8 | ops 실행 조립이 실제 값 일곱을 받는지(시작 파일 글 경계 시험의 약점) | `-ops.md:314` | 무대가 일곱을 다 주고, 상태 칸 `extract.opsMissing`이 빈 목록(§6.1) | 모든 시험의 전제 |

### 3. 지금 상태(2026-12-05, `22428e3b4`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| ops 추출 조립 | 설정 일곱(`PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PURCHASE_GRPC_ADDR`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_CORE_GRPC_URL`·`PEAKET_ACCESS_LOG_CLICKHOUSE_URL`·`PEAKET_AL_AUTHORITY_READER_PASSWORD`·`PEAKET_COMPLIANCE_BUCKET`)을 읽고 KMS 키·S3 끝점은 선택. local·ci는 빠지면 경고(`missing` 칸) | `services/ops-svc/src/modules/compliance/authority-extraction-wiring.ts`, `main.ts:371·467` |
| 다시 뽑기 | 원천이 하나라도 배선되면 켠다. 5분 주기, 선점 창 2분, 바꾸는 값 없음 | `main.ts:571`, `jobs/data-request-extract-retry.ts` |
| 무대 ops 값 | identity·payment gRPC 주소는 늘, core gRPC·HTTP·내부 토큰은 core 켜기 때. purchase gRPC·ClickHouse·버킷 없음 | `stage.mjs:440-469` |
| 무대 purchase | 합본 안, gRPC 포트 없음 | 감독에게 1 |
| 무대 데모 덧붙임 | 데모 ops-svc가 시작 실패하지 않게 추출 값 일곱을 닿지 않는 주소로 채운다 | `stage-demo.mjs:39-44·205-210`(`e9b8db5ce`) |
| 지금 무대의 추출 결과 | 저장소가 기본값이라 승인해도 APPROVED(기존 T2-11 단언) | `compliance-actions.spec.mjs:364-366` |
| 내려받기 | `GET /v1/ops/compliance/documents/{id}`, operator·commander, `content-disposition: attachment`, 열람 기록 | `inbound/compliance-document.controller.ts:71-90` |
| 화면 | 상태 글 '제출 파일 만듦'·'제출 기록됨', 링크 '내려받기', 제출 칸 넷과 단추 '제출 기록', SHA-256은 앞 16자만 | `apps/console-host/src/pages/compliance/ui/connected/DataRequestPanel.tsx:10-15·127-146` |
| 패스키 재료 | `status.accounts.<key>.passkey`(비밀 키·자격 ID·`signCount`) | `stage.mjs:899-921` |
| 원천 시드 꼴 | 각 서비스 `test-int/authority-data.int.test.ts`, 접속기록은 `services/ops-svc/test-int/authority-extraction.int.test.ts:205-232` | — |

### 4. 추출 무대

#### 4.1 켜기 값과 조합

- **`PEAKET_CONSOLE_STAGE_EXTRACT=1`**[이름 제안]: 정확히 `'1'`일 때만 켠다. `PEAKET_CONSOLE_STAGE_CORE=1`이 아니면 컨테이너를 띄우기 전에 멈춘다(글 'PEAKET_CONSOLE_STAGE_EXTRACT=1은 PEAKET_CONSOLE_STAGE_CORE=1과 함께 쓴다(POSTS 원천과 다시 뽑기의 멈출 원천이 core다)'). 적용 확인 덧붙임과 함께면 멈춘다(무대가 무거워지고 이 묶음과 상관없다). 데모 켜기와 함께 쓰는 것은 막지 않고, 추출 값이 데모의 흉내 값을 덮는다(얹는 차례: 데모 다음 추출). 이 묶음은 데모와 함께 돌리지 않는다.
- ops-svc는 **`PEAKET_ENV=local`** 그대로다. 비-local로 띄우면 '하나라도 빠지면 시작 실패'를 실제로 거치지만 데모 무대 전부(Kafka 등)가 따라와 무겁다. 대신 무대가 일곱을 다 주고 ops-svc 시작 로그의 `missing` 칸(구조 칸, 글 아님)이 없음을 상태로 낸다(H-8).

#### 4.2 무대가 더하는 것(구현 안내)

| 무엇 | 값 | 비고 |
| --- | --- | --- |
| ClickHouse 컨테이너 | `clickhouse/clickhouse-server:24.12`(ops 통합 시험과 같은 판, `services/ops-svc/test-int/clickhouse.ts:5`), `127.0.0.1::8123`, `TZ=UTC`, 이름 `gate-f034-ch-extract-<pid>`[가정] | 표: `data/clickhouse/access-log/001_access_log.sql`의 `ReplicatedMergeTree(...)`를 `MergeTree()`로 바꿔 적용, `ALTER … REMOVE TTL`. 사용자: `002_users.sql`의 모든 `${PEAKET_AL_…_PASSWORD}` 자리를 실행마다 만든 값으로 바꿔 적용하고 남은 자리가 있으면 멈춘다(`test-int/access-log-users.ts`와 같은 규칙을 무대 `.mjs`에 둔다 — TS를 가져오지 않는다) |
| moto 컨테이너 | `motoserver/moto:5.2.5`, `127.0.0.1::5000`, 이름 `gate-f034-moto-extract-<pid>`[가정] | 버킷 하나 `gate-extract-compliance`[가정]와 KMS 키 하나를 만든다(준비 신호가 없어 버킷 만들기가 될 때까지 조건 대기, ops 통합 시험 꼴). SDK는 `services/ops-svc`의 의존에서 `createRequire`로 읽는다(새 패키지 없음) |
| 합본 purchase | 환경 파일에 `PEAKET_GRPC_HOST=127.0.0.1`·`PEAKET_GRPC_PORT=<빈 포트>`, `bundlePorts['purchase-svc'].grpc` | payment 포트와 달라야 한다(합본 포트 겹침 검사, `bundle.ts:125-135`) |
| ops-svc 값 | `PEAKET_PURCHASE_GRPC_ADDR=127.0.0.1:<purchase gRPC>`, `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`, `PEAKET_AL_AUTHORITY_READER_PASSWORD`, `PEAKET_COMPLIANCE_BUCKET`, `PEAKET_COMPLIANCE_KMS_KEY_ID`, `PEAKET_COMPLIANCE_S3_ENDPOINT`, `AWS_ACCESS_KEY_ID=test`·`AWS_SECRET_ACCESS_KEY=test`·`AWS_REGION=ap-northeast-2` | 나머지 셋(identity·payment·core 주소)은 지금 값 그대로. `opsEnvOf` 한 곳에서 만들어 `POST /stage/ops/restart`에도 같다 |
| core 멈춤·살림 | 같은 포트·같은 로그인으로 다시 띄운다 | 감독에게 6 |
| 탐침 | 원천 넷에 `CountAuthorityRows` 한 번(맡은 항목 하나, 새 UUID 계정 하나, 기간 하루) | 클라이언트는 `@grpc/grpc-js`와 계약 패키지 정의를 `services/ops-svc` 의존에서 `createRequire`로 읽는다. 토큰 `stage`는 무대 내부 토큰(core는 내부 HTTP 토큰), `wrong`은 실행마다 만든 다른 값. 호출자 머리는 ops-svc 것을 그대로 쓴다 |
| 정리 | `shutdown`·`process.once('exit')`에서 두 컨테이너를 `docker rm -f -v`. 시작할 때 `removeStaleContainers`가 같은 접두사로 지운다 | Windows에서 남는 경우는 F-03-7-demo README 절을 따른다 |
| 빌드 검사 | `services/ops-svc/dist/main.js`·`services/purchase-svc/dist/start.js`·`services/payment-svc/dist/start.js`(지금 검사에 없으면) | — |

- 비밀(ClickHouse 비밀번호·토큰·AWS 흉내 자격)은 로그·`/stage/status`에 싣지 않는다.

#### 4.3 ClickHouse 사용자 접근

- 시험은 접속기록 픽스처를 `docker exec <ClickHouse 컨테이너> clickhouse-client`로 넣는다. 그래서 무대는 컨테이너 안 기본 사용자를 비밀번호 없이 둔다(포트는 `127.0.0.1`에만, 컨테이너는 무대가 끝나면 지움). ops-svc는 `al_authority_reader`로만 읽는다(정본 자격, ADR-0430). 이 차이는 README와 결과 문서에 적는다.

#### 4.4 메모리 어림과 줄이는 길

| 구성 | 어림 [가정] |
| --- | --- |
| PostgreSQL·Valkey(지금) | 0.2~0.3GiB |
| ClickHouse 24.12(빈 표) | 0.4~0.8GiB |
| moto | 0.1~0.2GiB |
| Node: 합본(넷)·identity·core·ops·미리보기 | 1.2~1.6GiB |
| Playwright 브라우저 하나 | 0.3~0.5GiB |
| **합** | **약 2.5~3.5GiB**(Docker Desktop VM 자체 몫 제외) |

- 지금 여유 12.1GB라 그대로 띄울 수 있다. 무거우면 차례로 줄인다: ① ClickHouse에 `--memory=1g`와 서버 설정 `max_server_memory_usage_to_ram_ratio`(작은 설정 파일을 컨테이너에 넣음)를 준다 ② moto는 S3·KMS가 한 컨테이너라 더 줄일 것이 없다 ③ 그래도 모자라면 ClickHouse를 빼고 ACCESS_LOGS 시험(T2-5)을 건너뛴다(접속기록은 T1 통합 시험 `authority-extraction.int.test.ts`가 이미 본다, 그 사실을 결과 문서에 적는다).
- 무대 준비 시간: core 무대 약 75초(F-03-7-demo 기록)에 ClickHouse·moto(병렬)와 DDL을 더해 2~4분 [가정]. Playwright `webServer.timeout` 600초.

### 5. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `tools/web-checks/console-commands/extract-actual.spec.mjs`(새) | §7 시험 | 시험 |
| `tools/web-checks/console-commands/accounts.mjs` | G-4 (가)일 때: 무대 패스키 재료로 WebAuthn assertion을 만들어 REST 재인증하는 도우미 하나(서명 횟수 = 상태 값 + 1) | 시험 |
| `tools/web-checks/playwright.console-extract.config.mjs`(새) | 새 spec만, Chromium·Firefox, `webServer.env`에 core·추출 켜기, `reuseExistingServer: false`, 시험 한도 180초(T2-4만 660초, `test.setTimeout`) | 시험 |
| `tools/web-checks/package.json` | scripts `"console-extract": "playwright test -c playwright.console-extract.config.mjs"`(의존성·잠금 파일은 바꾸지 않는다) | 시험 |
| `tools/web-checks/console-commands/stage-extract.test.mjs`(새, 선택) | 켜기 값 조합 검사·`002_users.sql` 자리 바꾸기 같은 순수 함수 단위 시험(`stage-demo.test.mjs` 꼴) | 시험 |
| `tools/web-checks/console-commands/stage-extract.mjs`(새) | 덧붙임 전부(§4.2) | 구현 |
| `tools/web-checks/console-commands/stage.mjs` | 켜기 값 읽기·조합 검사, `stage-extract.mjs` 싣기, purchase gRPC 포트, `opsEnvOf`에 추출 값, `statusView`의 `extract` 칸, 새 끝점, core 멈춤·살림을 위한 `startCore` 나누기, 정리 | 구현 |
| `tools/web-checks/console-commands/README.md` | 새 절 '추출 무대(F-03-8-stage)': 빌드·실행·잠금·메모리·한계(ClickHouse 기본 사용자, 다시 뽑기 최악 7분) | 구현 |
| `docs/review/browser-check/F-03-8/actual-server-extract.md`(새, 예정)와 갈무리 | 결과(§9) | 구현(게이트 뒤) |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `services/**`, `apps/**`, `tools/local/**`(`v1EnvFiles`는 무대가 받은 결과에 얹는다), `stage-apply.mjs`·`stage-demo.mjs`, 기존 spec·설정, `docs/api/**`·생성물, `data/clickhouse/**` | — |

- 시험·구현 경계: Playwright 설정·`package.json` scripts·`accounts.mjs` 도우미는 시험 담당이 만든다(F-03-7-close §3 끝과 같다). 구현 담당은 고칠 일이 생기면 '시험 이의'로 올린다.

### 6. 공개 인터페이스(시험이 기댈 이름)

#### 6.1 무대가 시험에 주는 것

- 포트는 그대로(미리보기 4280, 무대 제어 4281), 계정 셋 그대로(`commander`·`operator`·`viewer`). 요청자 ≠ 승인자는 operator → commander로 맞춘다. C-T59 ⑤의 '거부한 commander'와 '승인하는 다른 commander'는 무대에 commander가 하나라 같은 commander가 한다 — '다른'은 요청자 A와 다르다는 뜻으로 읽는다 [해석, 시험 리뷰가 본다].
- **`GET /stage/status`의 `extract` 칸**(꺼져도 늘 있다): `{ enabled: boolean, ready: boolean, opsMissing: string[] | null, purchaseGrpc: boolean, clickhouse: { containerId } | null, s3: { port, bucket } | null, core: 'up' | 'down' }`. `ready`는 두 컨테이너 준비·표/사용자 적용·버킷/키 만들기·ops `/ready` 200이 모두 끝나고 `opsMissing`이 빈 목록일 때 참. `opsMissing`은 ops-svc 시작 로그에서 추출 경고 줄의 `missing` 구조 칸을 읽은 값(줄이 없으면 `[]`, ops가 아직 안 뜸이면 `null`). 꺼진 무대는 `{ enabled: false, ready: false, opsMissing: null, purchaseGrpc: false, clickhouse: null, s3: null, core: 'up' }`.
- **`POST /stage/extract/probe`** 본문 `{ service: 'identity'|'purchase'|'payment'|'core', token: 'stage'|'wrong', deadlineMs?: number }`(기본 15000) → 200 `{ code: 'OK'|'PERMISSION_DENIED'|'DEADLINE_EXCEEDED'|'INTERNAL'|…, details: string, elapsedMs: number }`(gRPC 상태 이름). 추출을 켜지 않은 무대는 404.
- **`POST /stage/extract/core/stop`**·**`/start`** → 200 `{ core: 'down' }`·`{ core: 'up' }`(살림은 core `/ready` 200 뒤에 답한다). 같은 포트로 다시 띄워 ops-svc 주소가 바뀌지 않는다.
- moto 버킷 목록은 시험이 `GET http://127.0.0.1:<s3.port>/<bucket>?list-type=2`로 읽는다(moto는 서명을 보지 않는다, 객체 수만 센다).
- PostgreSQL은 지금처럼 `status.postgres.containerId`(DB `identity`·`ops`·`purchase`·`payment`·`core`).

#### 6.2 Playwright 설정과 명령(시험 담당이 만든다)

- `tools/web-checks/playwright.console-extract.config.mjs`: `testDir: './console-commands'`, `testMatch: /extract-actual\.spec\.mjs$/`, 프로젝트 `chromium`(`devices['Desktop Chrome']`)·`firefox`(`lib/firefox.mjs` `firefoxUse()`), `workers: 1`, `fullyParallel: false`, `webServer`는 `node console-commands/stage.mjs`에 `env: { PEAKET_CONSOLE_STAGE_CORE: '1', PEAKET_CONSOLE_STAGE_EXTRACT: '1' }`, `url: http://127.0.0.1:4281/health`, `reuseExistingServer: false`, `timeout: 600_000`, 보고 `reports/console-extract.junit.xml`. 머리 주석은 `playwright.console-demo.config.mjs`의 꼴(실행·빌드·엔진·한계).
- Chromium만 되는 시험은 `test.skip(browserName !== 'chromium', '패스키 가상 인증기(CDP WebAuthn)는 Chromium만')`, 서버 탐침은 `test.skip(browserName !== 'chromium', '브라우저와 상관없는 서버 확인이라 한 엔진에서만')`.
- 실행: 뿌리에서 서비스 빌드(§8 1)와 운영 콘솔 빌드(`PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`, 데모 값 없음) 뒤, `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=<잠금 태그> pnpm run console-extract`.

#### 6.3 시험이 기대는 화면 이름(지금 제품에 있는 것, 이 묶음이 바꾸지 않는다)

- 공용 도우미: `accounts.mjs`의 `signIn`·`installPasskey`·`freshCode`, `ui.mjs`의 `reauthenticate`·`postJson`·`getJson`, `stage-client.mjs`의 `stageStatus`. 화면 API 부르기·콘솔 오류 세기·psql 도우미는 `compliance-actions.spec.mjs`와 같은 꼴로 이 spec 안에 둔다(시험 파일끼리 가져오지 않는다).
- `/compliance?tab=requests`: 목록 `section[aria-labelledby="comp-list-h"]`, 상세 `section[aria-labelledby="comp-detail-h"]`, 항목 묶음 `fieldset[aria-label="추출할 자료 항목"]`(체크 상자 이름은 `DATA_ITEM_LABELS`), 글 상자 '이 범위가 꼭 필요한 이유(사유)'·'거부 사유(…)', 단추 '추출 요청'·'승인'·'거부', 상태 글 '접수'·'승인 대기'·'승인됨'·'제출 파일 만듦'·'제출 기록됨'·'제공하지 않음', '지금 요청: … · 행 수 …' 줄, 구역 '제출 파일·기록'의 '승인 뒤에 제출 파일이 생깁니다.'·'SHA-256 <앞 16자>…'·링크 '내려받기', 칸 '제출 일시'·'받는 기관'·'낸 방법'·'파일 SHA-256', 단추 '제출 기록', 제출 뒤 '제출 기록: <기관> · <방법> · SHA-256 <값>'.

#### 6.4 픽스처(시험 쪽, G-7)

- 실행마다 다른 값(접미사)으로: 팬 계정 셋 — 대상 T1(전화·이메일 있음), 병합 흡수 계정 M1(대표 T1), 남 X(같은 회차 주문). identity `account`, purchase `purchase_order`(T1 기간 안 둘·기간 밖 하나, M1 하나, X 하나 — X는 예매자 이름 `CANARY-X-…`), payment 결제 메타(T1·X 주문마다), core `review`(T1 하나·X 하나), ClickHouse `access_log`(T1 기간 안·밖, X). 칸·표 이름은 각 서비스의 `drizzle-authority-*.ts`와 `test-int/authority-data.int.test.ts` 시드, 접속기록은 `services/ops-svc/test-int/authority-extraction.int.test.ts:224-229`를 따른다.
- 자료 요청은 지금 꼴대로 operator REST 등록(`compliance-actions.spec.mjs:241-258`): 공연법 요청(`kind: 'REPORT'`)과 통신사실확인자료 요청(`kind: 'CDR'`, 법원 허가서 있음·없음). 대상자는 `ACCOUNT_ID`(T1)와 `ORDER_NUMBER`(T1 주문 하나)를 섞는다.
- 서버 API를 `page.route`로 가로채지 않는다. 서비스 코드에 시험용 분기를 넣지 않는다.

### 7. 판정 항목별 시험

- 시험 이름은 `F-03-8 T2-<번호> <판정 ID> <세부 번호> …`. 장부가 이름의 판정 ID로 찾는다. 데드라인(T2-6 ②)은 정본 판정 ID가 없어 `control-tower §9 데드라인`으로 적는다(장부 밖).
- 고정 대기 금지, 조건 대기만. 음성 단언(범위 밖 0건·금지 칸 없음)은 같은 파일 안의 양성 대조(범위 안 행이 있음)와 짝을 짓는다. 모든 화면 시험은 콘솔 오류 0(일부러 낸 4xx는 그 경로만 허용 목록).
- T2-1~T2-3은 `describe.serial`(같은 건을 이어 본다). T2-4·T2-5는 따로.

| 시험 이름 머리 | 판정(정본) | 엔진 | 처음 기대 |
| --- | --- | --- | --- |
| `F-03-8 T2-1 C-T59 ⑤ REVISE 거부 뒤 다시 요청을 commander가 패스키로 승인하면 EXTRACTED` | 전제: `status.core`·`status.extract`의 `enabled`·`ready` 참, `opsMissing` `[]`, `purchaseGrpc` 참(아니면 까닭 글 'PEAKET_CONSOLE_STAGE_EXTRACT=1 무대가 아니다'). operator가 공연법 요청에서 BOOKINGS·BUYER_INFO·POSTS·SUBSCRIBER_INFO를 골라 추출 요청(재인증) → '행 수'가 픽스처의 범위 안 수와 같다(P3) → commander '거부'(REVISE) → '접수' → operator 다시 요청 → commander '승인'(재인증) → 200, 상태 글 '제출 파일 만듦', '내려받기' 하나. 서버 상세: 상태 이력 RECEIVED → PENDING_APPROVAL → RECEIVED → PENDING_APPROVAL → APPROVED → EXTRACTED(결정 기록·감사 사건으로), 제출 파일 문서 하나, 감사 `DATA_REQUEST_EXTRACTED` 하나(행위자 SYSTEM). moto 버킷 객체 +1 | Chromium | 실패(`status.extract` 없음) |
| `F-03-8 T2-2 C-T17·C-T74 ⑤ 제출 파일에는 승인 범위의 행만, 금지 칸 없음, 이용 제한 문구` | T2-1의 '내려받기'를 눌러 받은 파일: SHA-256이 서버 문서 값과 같다, `text/csv`, 머리에 요청 ID·항목·기간과 이용 제한·안전조치 요청 문구(`-ops` §3.6 상수), 범위 안 값(T1·M1 주문 번호, T1 후기) 있음, X 값(`CANARY-X-…`)·기간 밖 주문 없음, 금지 칸(연결 그래프·행동 요약·TLS 지문·봇 라벨·조사관 의견·카드 번호) 이름 없음, 수식 첫 글자 칸 없음 | Chromium | 실패(T2-1 실패로 건너뜀) |
| `F-03-8 T2-3 C-T19 ① 제출 파일 내려받기 한 번에 DATA_EXPORT 열람 기록 하나·체인 기록 하나` | T2-2의 내려받기 뒤 ops DB `admin_data_access`에 그 요청의 `DATA_EXPORT`·`DATA_REQUEST` 행이 정확히 하나(관리 계정 = commander, 접속지 있음, `filter`에 요청 ID·문서 ID·항목·기간만, 대상자 값 없음, 보존 끝 = 접근 + 2년)이고 감사 체인에 그 행 해시 기록 하나 | Chromium | 실패(건너뜀) |
| `F-03-8 T2-3 C-T59 ⑥ 다른 SHA-256은 화면이 막고 서버는 422, 맞는 값은 제출 기록과 대장` | 화면: '파일 SHA-256'에 다른 값 → '제출 기록'이 막히거나 검사 글(`validateSubmissionDraft`)이고 POST 0. 같은 요청을 REST로 보내면 422, 대장 행 0. 맞는 값·받는 기관·낸 방법·일시 → 200, 상태 글 '제출 기록됨', '제출 기록: …' 줄, ops DB 제공 대장 행 하나(SHA-256·받는 기관·제출 일시, C-T17 대장) | Chromium | 실패(건너뜀) |
| `F-03-8 T2-4 C-T78 ①② 자료 주인을 멈춘 채 승인하면 APPROVED, 살리면 정비 작업이 같은 승인으로 한 번 뽑는다` | POSTS가 든 요청을 operator가 추출 요청(행 수 있음) → `core/stop` → commander 승인 → 상태 글 '승인됨', '승인 뒤에 제출 파일이 생깁니다.', 서버 APPROVED, 문서 0, 버킷 객체 그대로 → `core/start` → 조건 대기(G-5) → 서버 EXTRACTED, 새로 읽은 화면 '제출 파일 만듦'·'내려받기' 하나, 문서 하나·버킷 객체 +1, SHA-256 같음, 감사 `DATA_REQUEST_EXTRACTED` 하나. ops 관리 포트 `/metrics`의 `ops_data_request_extract_total{result="source-error"}`가 1 이상 늘고 `result="ok"`가 1 는다 | Chromium | 실패 |
| `F-03-8 T2-5 C-T17 통신사실확인자료: 허가서 없으면 막고, 있으면 접속기록은 대상·기간 행만` | ① 화면 등록 양식에서 CDR을 고르고 '법원 허가서(영장)를 첨부했다'를 끈 채 → 화면이 미리 막는 글 '통신사실확인자료는 법원 허가서(영장)가 첨부돼야 합니다'(`model/compliance.ts:129`)와 POST 0. 같은 본문을 REST로 보내면 422 `data-request-checklist-failed`이고 목록에 새 건이 없으며 감사 `DATA_REQUEST_REFUSED` 하나(서버는 등록 거부 건을 저장하지 않는다, `application/data-requests.ts:134-145` — 정본 C-T17 '차단'을 이 꼴로 읽는다 [해석]) ② 허가서 있는 CDR에서 ACCESS_LOGS 추출 요청 → 행 수 = T1·M1의 기간 안 줄 수 → 승인 → EXTRACTED, 파일에 일시·IP·기기 칸, T1 줄 있음·X 줄(`CANARY-REQ-X`)·기간 밖 줄 없음 | Chromium | 실패 |
| `F-03-8 T2-6 C-T77 ① 원천 넷이 운영 시작 파일에 실려 ops 토큰만 받는다` | 탐침 넷: `token: 'stage'` → `OK`, `token: 'wrong'` → `PERMISSION_DENIED`(purchase·payment는 합본의 `start()`, identity·core는 `main.js`, core는 업무 포트) | Chromium만(서버) | 실패(404) |
| `F-03-8 T2-6 control-tower §9 데드라인 원천 표가 잠기면 DEADLINE_EXCEEDED(서버가 먼저 끊음)` | 원천마다 그 표에 `ACCESS EXCLUSIVE` 잠금을 12초 쥔 psql 세션(`docker exec -d`) → 탐침(`deadlineMs` 15000) → `DEADLINE_EXCEEDED`, `details` '시간 안에 처리하지 못했다', `elapsedMs` < 15000. 잠금이 풀린 뒤 같은 탐침 `OK`(대조) | Chromium만(서버) | 실패(404) |
| `F-03-8 T2-7 C-T59 ⑤·C-T19 ① Firefox: EXTRACTED 건을 보고 내려받으면 열람 기록, 제출 기록` | G-4 (가): REST 등록·추출 요청·승인(도우미 서명 재인증) → EXTRACTED → 화면 '제출 파일 만듦'·'행 수' → '내려받기' 파일 SHA-256 같음 → `DATA_EXPORT` 하나 → 화면 제출 기록 → '제출 기록됨'. (나)면 이 시험이 없다 | Firefox | 실패 |

- **틀린 구현 표본**(시험 리뷰가 시험이 잡는지 읽어 본다):

| # | 결함 | 잡아야 할 시험 |
| --- | --- | --- |
| M1 | 무대가 purchase gRPC 포트를 열지 않거나 ops에 주소를 안 준다 | T2-1(BOOKINGS 실패로 APPROVED), T2-6 ① |
| M2 | 시작 파일이 원천에 토큰을 넘기지 않는다(모든 호출자를 받음) | T2-6 ①(`wrong`이 OK) |
| M3 | 무대가 상태 칸만 참으로 채우고 저장소를 흉내 없는 기본값에 둔다 | T2-1(APPROVED에 머묾), 버킷 객체 수 |
| M4 | 무대가 core를 멈춘 척만 한다 | T2-4 ①(바로 EXTRACTED) |
| M5 | 원천이 범위 밖 행을 내고 ops가 그대로 싣는다 | T2-2(X 값), T2-5 ②(`CANARY-REQ-X`) |
| M6 | 내려받기가 열람 기록 없이 나간다 | T2-3 C-T19 ① |
| M7 | 탐침이 클라이언트 마감으로 `DEADLINE_EXCEEDED`를 지어낸다 | T2-6 데드라인(`elapsedMs`·`details`·잠금 푼 뒤 OK 대조) |
| M8 | 화면이 승인 응답만 보고 '제출 파일 만듦'을 그린다 | T2-1(서버 상세·버킷), T2-4(새로 읽기) |

- **장부**: G-8대로 `C-T77, C-T78, C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤`. 이 묶음의 시험은 그 판정들의 화면·무대 증거를 더한다.

### 8. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. 빌드: `pnpm exec turbo run build --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/core-svc --filter=@peaket/bundle`(purchase·payment는 bundle 의존으로 함께), 운영 콘솔 빌드(§6.2). 막히면 패키지별 `tsc -b`.
2. 무대 코드: `node --check tools/web-checks/console-commands/stage.mjs tools/web-checks/console-commands/stage-extract.mjs`, `pnpm exec eslint tools/web-checks/console-commands/stage.mjs tools/web-checks/console-commands/stage-extract.mjs`, `tools/web-checks`에서 `pnpm test`(`console-commands/*.test.mjs` 포함).
3. 무대 시험(Docker 잠금 안에서 한 번에 하나, 끝나면 컨테이너·볼륨을 지우고 잠금을 푼다): `pnpm run console-extract` → Chromium 7/7(T2-1~T2-6, T2-3 둘)·Firefox 1/1(T2-7, G-4 (가)일 때). T2-4가 최악 약 7분이라 한 번 실행 15~20분 [가정].
4. 회귀(무대 코드를 바꿨으므로): `pnpm run console-close`(core 켜기만, Chromium·Firefox — 추출을 켜지 않은 무대에서 T2-11 'APPROVED에 머묾'이 그대로인지)와 `pnpm run console-commands`(5/5). `console-demo`는 데모 덧붙임을 바꾸지 않으므로 돌리지 않는다(바꾸면 돌린다).
5. 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0), 감독이 장부 칸을 채운 뒤 `node tools/ci/ledger.mjs --batch F-03-8 --require`.
6. 서비스·계약을 바꾸지 않으므로 서비스 단위·통합 시험과 `gen:check`는 돌리지 않는다.

### 9. 브라우저 확인과 결과 문서

- `docs/review/browser-check/F-03-8/actual-server-extract.md`(새, 예정). 꼴은 `docs/review/browser-check/F-03-7/actual-server-demo.md`를 따른다: 1 무대 실행(빌드·명령·Docker 자리·준비 시간·메모리 실측), 2 추출 덧붙임 값(이름만, 값 없음), 3 픽스처 방법, 4 누른 흐름과 엔진별 결과(H-1~H-8 대응), 5 남은 것(실제 S3·KMS·운영 ClickHouse T4, 점검 보고 요약, ClickHouse 기본 사용자 차이 — 실패·미확인을 통과로 적지 않는다), 갈무리, 시험·검사.
- 갈무리(시험이 남긴다): `scr032-extract-extracted-chromium.png`(EXTRACTED 상세), `scr032-extract-submitted-chromium.png`(제출 기록 뒤), `scr032-extract-approved-waiting-chromium.png`(T2-4 APPROVED), `scr032-extract-firefox.png`(T2-7)[가정]. 받은 CSV는 저장소에 남기지 않는다(시험 픽스처라도 파일 꼴 개인정보 자리, 임시 폴더에서 지운다).
- 사람이 Chrome으로 다시 눌러 보는 확인(`peaket-browser-check`)은 게이트가 아니다. 원하면 `/stage/login?account=commander&next=/compliance?tab=requests`로 한다.

### 10. OPS-400 체크 여부(ADR-0418 결정 1로 본 의견)

- **이 묶음 뒤 OPS-400 꼬리에 남는 것**: ① T1 — C-T60 '점검 보고 요약'(SCR-032 이상 건 줄의 '자기 점검(시연)'은 보이지만, 점검자가 책임자에게 보내는 월 점검 보고 요약을 만들거나 보여 주는 서버 경로·화면이 없다. 근거 F-03-7-demo '감독에게' 3, 감독 결정 D-3. 맡을 행 없음) ② 미실행 T4 — CloudFront HTTPS(그대로) ③ F-03-8 행의 미실행 T4 — 실제 S3 감사 버킷·KMS·운영 ClickHouse(행 비고에 이미 있음). 자료 추출 원천 T1(F-03-8)은 이 묶음으로 끝나 꼬리에서 지운다.
- **의견: 체크를 막는다.** ADR-0418 결정 1은 단계 줄을 그 줄을 가진 행들(F-03-7·F-03-8)의 목표 등급 안 몫이 모두 끝날 때 체크하고, 결정 2는 '넘김'은 맡을 행이 있을 때만 쓰며 '맡을 행이 없는 목표 안 몫이 남으면 줄을 체크하지 않는다'(리뷰 RV-04, BOT-140 선례)고 한다. 점검 보고 요약은 F-03-7 완료 정의('법정 조치 화면(SCR-032, OPS-400 전부)')와 OPS-400 줄('데모 자기 점검')이 품은 C-T60 기대의 한 구절이고, 이 PC에서 만들 수 있는 T1이라 결정 3의 T4·소유자 몫도 아니다. 그래서 F-03-8이 완료여도 OPS-400과 F-03-7(일부 완료)은 그대로다.
- **푸는 길(★G-9, 소유자 결정)**: (가) 추천 — 작은 새 행(관제 콘솔, T1, 0.5일 [가정]: 월 점검 결과 요약 읽기 경로와 SCR-032 점검 상세의 요약 칸, 자기 점검(시연) 건수 표시)을 RECLASS-ROWS 절차로 넣고, 그 행의 '단계' 칸을 OPS-400 밖에 두어 OPS-400을 `**목표 등급 끝(ADR-0418)**: 근거 — …; 넘김 — 점검 보고 요약(F-…); 미실행 T4 — CloudFront HTTPS·실제 S3·KMS·운영 ClickHouse`로 체크한다. (나) 소유자가 '만들지 않음'으로 정하면 `만들지 않음 — 점검 보고 요약(소유자 결정 날짜)`으로 체크한다(정본 C-T60 기대 칸에서 그 구절을 빼는 정본 고침이 함께 필요). (다) 감독 해석 — 점검 상세 머리(월 점검 완료·이상 건 수)를 '요약'으로 본다: 지금 화면에 자기 점검(시연) 건수가 없어 C-T60 글('점검 보고 요약에 그 표시가 보인다')을 채우지 못하므로 추천하지 않는다.

### 11. 차례

1. 감독: G-1~G-8을 정하고 ★G-9는 소유자에게 묻는다(G-9는 이 묶음 진행을 막지 않는다).
2. 시험 담당: §6.2 설정·scripts, §7 시험, (가)면 `accounts.mjs` 도우미. 기준 트리에서 `console-extract`를 Docker 잠금 안에서 한 번 돌려 '실패 확인'을 채운다(무대가 켜기 값을 몰라 `status.extract`가 없거나 `enabled: false`로 실패가 예상).
3. 시험 리뷰(새 세션) → 지적은 `Fix-By: test` → 시험 고정.
4. 구현 담당: §4.2 무대 → §8 게이트 → §9 결과 문서 → '시험 결과' 절.
5. 감독: 기록 커밋 — F-03-8 행 '완료'와 장부 칸(G-8), OPS-400 꼬리에서 'T1 — 자료 추출 원천…(F-03-8)' 구절을 지우고 근거에 이 묶음(R-…)을 더함, G-9 결과에 따라 OPS-400 체크 여부, F-03-7 행 비고 한 구절.

### 12. 남은 몫과 위험

1. **다시 뽑기 시간**: T2-4가 실제 주기를 기다려 실행이 길다(최악 약 7분). CI에 넣지 않는 로컬 무대 시험이라 받아들인다. 흔들리면 상한만 늘리고 고정 대기로 바꾸지 않는다.
2. **로컬 ops-svc**: 비-local의 '설정 빠짐 → 시작 실패'는 이 무대가 실제로 거치지 않는다(H-8은 경고 칸으로만 본다). 그 규칙은 `-ops`의 단위 시험이 본다.
3. **ClickHouse 기본 사용자**: 무대는 픽스처를 넣으려 비밀번호 없는 기본 사용자를 둔다(§4.3). 운영 자격 규칙(ADR-0430)과 다르고, ops-svc 읽기는 정본 사용자로만 한다.
4. **표 잠금 탐침의 부수 효과**: 잠금 12초 동안 그 표를 쓰는 합본의 다른 일(만료 쓸기 등)도 기다린다. 무대 전용이고 T2-6을 마지막에 두면 다른 시험과 겹치지 않는다.
5. **패스키 서명 횟수**: Chromium 가상 인증기와 G-4 도우미가 같은 패스키를 쓰면 서명 횟수 퇴행으로 거절될 수 있다. 도우미는 늘 무대의 최신 `signCount` + 1을 쓰고, Firefox 시험은 Chromium 시험과 다른 프로젝트라 같은 실행에서도 차례로 돈다(`workers: 1`).
6. **실제 S3·KMS·운영 ClickHouse(T4)**: moto는 SSE-KMS를 흉내만 낸다. 버킷 정책·객체 잠금·KMS 키 정책은 보지 않는다.
7. **겹침**: `stage.mjs`는 같은 갈래 무대 묶음(F-03-5·F-03-7·F-02-5)이 고쳐 왔다. 새 파일에 모으고 `stage.mjs`는 켜기 값·얹기·끝점 몇 줄만 바꾼다.

## 실패 확인

시험 담당(2026-12-05, 바탕 HEAD `fd94760a4`, 무대·서비스·콘솔 코드 손대지 않음). 새 파일: `tools/web-checks/console-commands/extract-actual.spec.mjs`(§7 시험 열: Chromium 9 — T2-1·T2-2·T2-3 C-T19 ①·T2-3 C-T59 ⑥(serial)·T2-4·T2-5 ①·T2-5 ②·T2-6 C-T77 ①·T2-6 데드라인, Firefox 1 — T2-7), `tools/web-checks/playwright.console-extract.config.mjs`(§6.2대로, 더해 `timezoneId: 'Asia/Seoul'` — 제출 일시 칸을 KST로 읽게), `tools/web-checks/package.json` scripts `console-extract` 한 줄. 고침: `accounts.mjs`에 G-4 (가) 도우미 `passkeyAssertion`·`reauthTokenByRest`(무대 상태의 `signCount` + 1로 서명, 401·429면 다음 TOTP 칸에서 다시). §5의 선택 파일 `stage-extract.test.mjs`는 쓰지 않았다(무대 순수 함수의 이름이 공개 꼴 밖이다).

- **실패 증명**(Docker 잠금 `wave-console-F-03-8-stage-test` 09:45~09:49, 여유 메모리 10.4GB): 서비스 빌드(`turbo run build` ops·identity·core·bundle, 14/14)와 운영 콘솔 빌드 뒤 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-8-stage-test playwright test -c playwright.console-extract.config.mjs --project=chromium`. 기준 무대는 `PEAKET_CONSOLE_STAGE_EXTRACT=1`을 읽지 않고 core 무대로 떴다. 결과 6 실패·3 실행 안 됨·1 건너뜀: 실패 여섯(T2-1·T2-4·T2-5 ①②·T2-6 둘)은 모두 전제 단언 `PEAKET_CONSOLE_STAGE_EXTRACT=1 무대가 아니다`(`status.extract` 기대 꼴, 받은 값 `undefined`)에서 멈췄고 그 앞의 core 전제는 통과했다. T2-2·T2-3 둘은 serial 앞(T2-1) 실패로 실행 안 됨, T2-7은 Firefox 몫이라 Chromium에서 건너뜀. 무대 컨테이너(`gate-f034-pg-*`·`gate-f034-redis-*`)는 끝난 뒤 남아 있어 `docker rm -f -v`로 지웠고 잠금을 풀었다. 갈무리는 남지 않았고(전제에서 멈춤) 앞 묶음 그림도 다시 찍히지 않았다. 콘솔은 운영 빌드 그대로다.
- **실행 안 함**: Firefox(T2-7)와 실제 추출 경로 전부(무대 덧붙임이 없다). 픽스처 SQL(identity `account`·`account_merge`, purchase `purchase_order`·`order_event`, payment `payment`, core `review`, ClickHouse `access_log`)은 각 서비스 `test-int/authority-data.int.test.ts`·ops `authority-extraction.int.test.ts` 씨앗의 칸을 그대로 따랐지만 무대에서 아직 돌지 않았다. 구현 게이트에서 픽스처가 틀리면 `seedSubjects`의 단언(넣은 행 수)에서 먼저 멈춘다.
- **시험이 기대는 [가정]·해석(시험 리뷰가 볼 것)**: ① 행 수 기대 — 예매 내역 3(T1 기간 안 둘 + 병합 M1 하나), 구매자 정보 6(예매자 칸 3 + 결제 메타 3, -ops O-7 두 원천 합), 관련 게시물 1, 접속기록 2(T1·M1). 통신이용자정보는 병합 계정을 몇 줄로 내는지 정본이 정하지 않아 1 이상과 파일 구역 행 수 = 구역 머리 `행 수`만 본다 ② 파일 머리 `항목`은 요청 차례 `BOOKINGS · BUYER_INFO · POSTS · SUBSCRIBER_INFO`이고 구역 차례는 예매 내역 → 구매자 정보 둘 → 관련 게시물 → 통신이용자정보(-ops §3.6 '요청 차례') ③ C-T59 ⑤의 '다른 commander'는 무대 commander 하나로 읽는다(§6.1 해석) ④ 제출 일시는 지금 분(KST, 초 버림)이라 추출 시각보다 앞설 수 있다 — 서버가 그 경우를 막으면 시험 이의로 올린다 ⑤ T2-4 성공 셈 증가는 정확히 1(같은 실행의 다른 건이 APPROVED로 남지 않았다는 전제) ⑥ T2-5 ①의 거부 감사는 `audit_chain`의 `DATA_REQUEST_REFUSED` 수 차이 1로 본다(기록 ID가 새 UUID라 요청과 잇는 칸이 없다) ⑦ 시험 한도는 기본 180초에 재인증을 여러 번 거치는 T2-1·T2-5 ②·T2-7만 360초(§5의 180초와 다름, console-close와 같은 값), T2-4는 660초.
- **시험 이의 고침(2026-12-05 12:44~12:47, 같은 역할)**: TI-01 — `seedSubjects`의 기간 밖 T1 후기(`t1out`)를 다른 회차 ID에 두어 core 부분 유일 색인 `review_event_account_uq (event_id, account_id)`(`services/core-svc/migrations/0013_review.sql:24`)를 피하고, 픽스처 확인은 회차 대신 후기 ID 셋으로 센다(기간 밖 카나리아 뜻·파일 음성 단언 그대로). TI-02 — T2-5 ①의 `<select>` 셋(등록 종류·기관 종류·자료 종류)을 `getByRole('combobox', { name, exact: true })`로 찾는다. 다른 단언은 바꾸지 않았다. `node --check`·`eslint` 통과, 고친 시험은 돌리지 않았다(구현 담당이 다시 돌린다).

## 리뷰

### 시험 리뷰(claude-console-F-03-8-stage-test-review, 시험 커밋 `4aa02354d`, 2026-12-05 11:53~11:55)

**판정: 통과 — 시험 고정.** 앞 묶음이 '-stage로 넘김'으로 남긴 H-1~H-8을 올바른 까닭으로 본다: 원천 넷 실제 기동 조립은 T2-1 행 수와 T2-6 C-T77 ①(stage 토큰 OK·wrong 토큰 PERMISSION_DENIED — 시작 파일이 토큰을 안 넘기면 잡음), 데드라인은 원천 표 12초 ACCESS EXCLUSIVE 잠금·`pg_locks` 조건 대기·글·`elapsedMs`·잠금 푼 뒤 OK 대조, 화면 승인→EXTRACTED→내려받기·DATA_EXPORT(정확히 1행·filter 다섯 키·보존 끝)→제출 기록(틀린 해시는 화면·서버 모두 막음)은 서버 쪽 DB·버킷·감사로 확인, 다시 뽑기는 core를 멈췄다 살려 `expect.poll` 9분 상한·문서·객체·감사·성공 셈 정확히 +1. M1~M8을 각각 잡는다. 고정 대기·API 가로채기 없음, 비밀·패스키 키 출력 없음, 서명 도우미는 서버 2단계 검증을 그대로 거친다(우회 아님). [가정] 일곱과 계획과 다른 점은 타당하고 맞는 구현을 막지 않는다.

- TR-01(낮음, 선택): `status.extract`의 `clickhouse`·`s3`를 `toEqual` 정확 일치로 본다 — 구현은 계획 §6.1 꼴 그대로 낸다(칸을 더 얹지 않음).
- TR-02(낮음, 선택): T2-4 한도 660초가 빠듯하다 — 흔들리면 그때 시험 이의로 올린다.
- TR-03(참고): '그 밖 오류 → INTERNAL'과 다음 주기 뒤 중복 없음은 단위 시험 몫 — 결과 문서 '남은 것'에 적는다.
- TR-04(참고): Playwright 트레이스가 무대 계정 재인증 본문을 담을 수 있다 — `reports/`·`test-results/`는 커밋하지 않는다.

### 시험 리뷰 다시 보기(claude-console-F-03-8-stage-test-review, 기준 `184a3cc1a`)

**판정: 통과 — 시험 고정 유지.** TI-01: `t1out`은 기간 밖 시각·T1 계정을 그대로 두고 회차만 새로 — POSTS 추출은 계정·기간으로 거르므로 기간 밖 카나리아 뜻이 그대로이고 T2-2 음성 목록에 남아 있다. 픽스처 확인은 후기 ID 셈(3)으로 더 정확해졌다. TI-02: 등록 양식 select 셋만 combobox 역할로 바뀌고 뒤 단언(POST 0, alert 글, 422, 거부 감사 +1)은 그대로. 약해진 단언 없음.

## 시험 결과

구현 담당(2026-12-05, 바탕 HEAD `9f0acfebf`, 서비스·콘솔 코드와 고정된 시험·설정 손대지 않음). 새 `tools/web-checks/console-commands/stage-extract.mjs`(플래그 조합 검사, ClickHouse 표·사용자(비밀번호 자리 다섯 모두 바꿈, 남으면 멈춤)·`al_authority_reader` 읽기 확인, moto 버킷·KMS 키·이 무대 버킷만 서명 없는 객체 읽기 정책, purchase gRPC 포트와 열림 확인, ops 추출 값 아홉(설정 여섯 + AWS 흉내 셋), `opsMissing` 읽기, 탐침, core 멈춤·살림, 정리), `stage.mjs`는 켜기 값·얹기(ops 값은 데모 다음)·`extract` 상태 칸(꺼져도 `EXTRACT_OFF`)·끝점·`startCore`를 `spawnCore`로 나눔·정리 몇 줄, README '추출 무대' 절. 결과 문서 `docs/review/browser-check/F-03-8/actual-server-extract.md`.

- **무대 시험(고정된 시험 그대로, Docker 잠금 `wave-console-F-03-8-stage-impl`, 두 번 같은 결과, 마지막 12:25~12:30)**: `pnpm run console-extract` → **2 통과(T2-6 C-T77 ①·데드라인, Chromium)·5 실패(Chromium 넷·Firefox 하나)·3 실행 안 됨**(그 밖 10은 엔진 몫 건너뜀). 실패 다섯(T2-1·T2-4·T2-5 ①②, Firefox T2-7)은 모두 시험 픽스처 `seedSubjects`의 core `review` 넣기에서 멈췄다 — **시험 이의 TI-01(Fix-By: test, 높음)**: T1의 후기 둘(`t1`·`t1out`)을 같은 회차에 넣어 부분 유일 색인 `review_event_account_uq (event_id, account_id)`(`services/core-svc/migrations/0013_review.sql` 24행)에 걸린다. T2-2·T2-3 둘은 serial 앞 실패로 실행 안 됨. **시험 이의 TI-02(Fix-By: test, 중간)**: T2-5 ①의 `getByLabel('등록 종류'·'기관 종류'·'자료 종류', { exact: true })`가 `<label>`이 `<select>`를 품은 꼴이라 찾지 못해 시험 한도를 넘는다(다른 시험처럼 `getByRole('combobox', { name, exact: true })`면 지난다).
- **덧확인(일회용 사본, 저장소에 남기지 않음, 통과로 세지 않음)**: TI-01만 고친 사본 → T2-1이 moto 객체 서명 없는 GET 403에서 멈춤(moto는 객체를 버킷 정책이 허락할 때만 서명 없이 준다) → 무대에 이 버킷만의 객체 읽기 정책을 더함 → 다시 돌려 **Chromium 8/9·Firefox 1/1**(T2-5 ①만 TI-02로 실패, 11.0분, T2-4 3.8분) → TI-02도 고친 사본으로 T2-5 ①만 돌려 통과(1.3분). 그래서 두 이의를 고치면 Chromium 9·Firefox 1이 이 무대에서 선다는 증거다. 사본·결과·갈무리는 임시 자리에서 지웠다.
- **제품 결함**: 드러난 것 없음. H-1~H-4(원천 넷의 운영 시작 파일 조립·토큰·core 업무 포트·데드라인)는 고정된 시험 T2-6 둘이 직접 통과했고, H-5~H-8은 사본 실행에서만 섰다.
- **갈무리**: 고정된 시험이 픽스처에서 멈춰 넷 모두 생기지 않았다. 앞 묶음 그림은 다시 찍히지 않았다.
- **회귀·검사**: 추출을 켜지 않은 무대 `pnpm run console-commands` **5/5 통과**(3.7분). 데모 콘솔 빌드 뒤 `pnpm run console-demo` **6/6 통과**(1.6분, 이때 앞 묶음 F-03-7 그림 넷 `scr032-access-self-demo-*`가 다시 찍혔다 — 되돌리지 않고 알린다), 끝에 운영 콘솔 빌드로 되돌렸다. 서비스 빌드 turbo 14/14, `node --check`·`pnpm exec eslint`(stage.mjs·stage-extract.mjs) 통과, `tools/web-checks`에서 `pnpm test` 165 통과(`node --test console-commands/*.test.mjs` 2 포함), `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/ledger.mjs --check`는 끝 코드 1(`docs/review/ledger/control-tower.md: 다시 쓴다`) — 바꾸기 전 HEAD `9f0acfebf` 그대로(`git archive` 사본에 `--root`)도 같아 이 묶음 탓이 아니고, 시험 커밋이 새 시험 이름을 더한 뒤 장부를 다시 쓰지 않은 것이다(감독 기록 커밋 몫). Docker 잠금 12:00 잡음 → 12:36 놓음, 끝에 남은 `gate-f034-*` 없음. 여유 메모리는 시작 약 9GiB, 무대 중 약 6.5GiB. `console-close`는 감독 게이트 목록에 없어 돌리지 않았다.
- **구현 결과 2차(TI-01·TI-02를 고친 시험 `184a3cc1a`)**: 무대 코드는 1차 그대로(`82ee6fb6b`), 운영 콘솔 빌드, Docker 잠금 `wave-console-F-03-8-stage-impl` 12:46 잡음. `pnpm run console-extract` → **Chromium 9/9·Firefox 1/1 통과, 실패 0**(9.0분, T2-4 실제 주기 대기 포함). 이 묶음 그림 넷(`scr032-extract-{extracted,submitted,approved-waiting}-chromium.png`·`scr032-extract-firefox.png`)이 생겼고 앞 묶음 그림은 다시 찍히지 않았다. 제품 결함·시험 이의 없음. 회귀 `console-commands` **5/5 통과**(4.2분). 끝에 `gate-f034-*` 컨테이너를 지우고 잠금을 13:00에 놓았다. `node tools/ci/ledger.mjs --check`가 1(1차와 같은 까닭)이라 생성기로 `docs/review/ledger/control-tower.md`를 다시 썼고 다시 `--check` 0. 결과 문서 '구현 결과 2차' 절.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-stage-plan | claude-opus-5-5 | 2026-12-05T09:08+09:00 | 2026-12-05T09:34+09:00 |
| test | claude-console-F-03-8-stage-test | claude-opus-5-5 | 2026-12-05T09:34+09:00 | 2026-12-05T12:47+09:00 |
| review | claude-console-F-03-8-stage-test-review | claude-sonnet-5-5 | 2026-12-05T11:53+09:00 | 2026-12-05T11:55+09:00 |
| impl | claude-console-F-03-8-stage-impl | claude-opus-5-5 | 2026-12-05T11:55+09:00 | 2026-12-05T12:44+09:00 |
| impl | claude-console-F-03-8-stage-impl | claude-opus-5-5 | 2026-12-05T12:46+09:00 | 2026-12-05T13:00+09:00 |
| review | claude-console-F-03-8-stage-test-review | claude-sonnet-5-5 | 2026-12-05T12:47+09:00 | 2026-12-05T12:46+09:00 |
