# 브라우저 확인: F-03-8-stage 추출 무대(실제 자료 주인 넷·접속기록·S3 흉내)에서 SCR-032 자료 추출 승인 → 제출 파일 → 내려받기 → 제출 기록

- 날짜: 2026-12-05(KST)
- 계획: `docs/review/plans/F-03-8-stage.md` §4·§6·§7·§8, 감독 결정 G-1~G-8. 시험은 고정된 것(시험 `4aa02354d`, 시험 리뷰 `9f0acfebf`)을 그대로 돌렸다.
- 무대: `tools/web-checks/console-commands/stage.mjs`를 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 추출 켜기(`PEAKET_CONSOLE_STAGE_EXTRACT=1`, 새 `stage-extract.mjs`)로 띄웠다. PostgreSQL 18·Valkey 8.1 컨테이너에 ClickHouse(`clickhouse/clickhouse-server:24.12`, 접속기록 DB)와 moto(`motoserver/moto:5.2.5`, S3·KMS 흉내)를 더했다(Docker 자리 `docker`, 잠금 태그 `wave-console-F-03-8-stage-impl`, 컨테이너 이름 `gate-f034-*`). identity-svc·core-svc·ops-svc는 실제 `dist/main.js`, purchase-svc·payment-svc는 합본이 운영과 같은 `start()`로 띄웠고, 모두 `PEAKET_ENV=local`이다.
- 빌드: 서비스 `pnpm exec turbo run build --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/core-svc --filter=@peaket/bundle`(14개, purchase·payment는 bundle 의존으로 함께). 콘솔은 운영 빌드 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`(데모 값 없음).
- 엔진: Chromium·Firefox(Playwright 판, `PEAKET_FIREFOX` 없이). 시작 전 여유 메모리 약 9GiB, 무대가 뜬 동안 약 6.5GiB(다른 갈래 일 포함).
- 계정: 무대가 만든 `commander`·`operator`·`viewer`(commander는 한 명). 비밀번호·TOTP 시드·패스키 개인키·내부 토큰·접속기록 비밀번호는 이 문서에 싣지 않는다.
- **결과(고정된 시험 그대로)**: Chromium 2 통과(T2-6 둘)·4 실패·3 실행 안 됨, Firefox 1 실패(T2-7), 두 번 같은 결과. **실패 다섯은 모두 시험 픽스처 결함(시험 이의 TI-01)**으로 core `review` 넣기에서 멈춘 것이고, 그 가운데 T2-5 ①은 픽스처 뒤에 화면 선택자 결함(TI-02)도 있다. 무대·서버·화면이 원인인 실패는 없었다. 두 결함만 고친 일회용 사본으로 같은 무대를 돌리면 **Chromium 9/9·Firefox 1/1 통과**였다(§4, 저장소에 남기지 않음, 통과로 세지 않는다).

## 1. 무대 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/core-svc --filter=@peaket/bundle
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks — 추출 무대(설정이 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_STAGE_EXTRACT=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-8-stage-impl pnpm run console-extract
```

- 무대 준비: 시작부터 '무대 준비 완료'까지 약 1분(ClickHouse·moto는 PostgreSQL·Valkey와 함께 떠서 시간을 더하지 않았다). 순서는 컨테이너 넷 → 마이그레이션 → 관리 계정 → 합본 넷·identity → 합본 purchase gRPC 포트 열림 확인 → core → ops(추출 설정 빠짐 없음) → 미리보기다.
- 컨테이너 메모리(무대가 뜬 동안 `docker stats`): ClickHouse 약 139MiB, moto 약 60MiB, PostgreSQL 약 34MiB, Valkey 약 4MiB. 계획 §4.4 어림보다 작다.
- 상태 칸(무대를 손으로 띄워 확인): `extract = { enabled: true, ready: true, opsMissing: [], purchaseGrpc: true, clickhouse: { containerId }, s3: { port, bucket: 'gate-extract-compliance' }, core: 'up' }`, `core = { enabled: true, ready: true }`. `/stage/extract/core/stop` 뒤 `extract.core`는 `'down'`, core 탐침은 `UNAVAILABLE`(접속 거절), `/start`는 약 5초 뒤 `{ core: 'up' }`이고 같은 포트로 탐침 `OK`였다.
- Docker 잠금은 12:00에 잡고 12:36에 놓았다(회귀 포함). Playwright가 Windows에서 무대를 강제로 끝내 정리 처리기가 돌지 않아 실행마다 `gate-f034-*` 넷(PostgreSQL·Valkey·ClickHouse·moto)이 남았고, 다음 실행의 시작 지우기(`removeStaleContainers`)가 같은 접두사로 지웠다. 끝에 손으로 `docker rm -f -v`로 지웠다.

## 2. 추출 덧붙임이 더한 값(이름만, 값은 실행마다 만들고 적지 않는다)

| 자리 | 이름 | 무대가 준 것 |
| --- | --- | --- |
| 합본 purchase-svc 환경 파일 | `PEAKET_GRPC_HOST`·`PEAKET_GRPC_PORT` | `127.0.0.1`과 빈 포트(payment·queue 포트와 다름). `tools/local/v1-stage.mjs`는 고치지 않고 무대가 받은 결과에 얹었다 |
| ops-svc | `PEAKET_PURCHASE_GRPC_ADDR` | 위 purchase gRPC 주소 |
| ops-svc | `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`·`PEAKET_AL_AUTHORITY_READER_PASSWORD` | 무대 ClickHouse 주소, `002_users.sql`에 넣은 `al_authority_reader` 비밀번호 |
| ops-svc | `PEAKET_COMPLIANCE_BUCKET`·`PEAKET_COMPLIANCE_KMS_KEY_ID`·`PEAKET_COMPLIANCE_S3_ENDPOINT` | `gate-extract-compliance` [가정], moto KMS 키, moto 주소 |
| ops-svc | `AWS_ACCESS_KEY_ID`·`AWS_SECRET_ACCESS_KEY`·`AWS_REGION` | 흉내 자격, `ap-northeast-2` |
| ops-svc(그대로) | `PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_CORE_GRPC_URL`·내부 토큰 둘 | 무대·core 켜기의 값 |

- ClickHouse: `001_access_log.sql`을 단일 노드(`MergeTree()`)로 바꿔 적용하고 TTL을 뗐다. `002_users.sql`은 비밀번호 자리 다섯을 모두 실행마다 만든 값으로 바꿨다. 무대는 ops-svc와 같은 길(호스트 포트, `al_authority_reader`)로 읽히는지 확인한 뒤 준비로 본다. **운영과 다른 점**: 시험이 픽스처를 `docker exec … clickhouse-client`로 넣도록 컨테이너 안 기본 사용자는 비밀번호 없이 두었다(포트는 `127.0.0.1`에만). ops-svc 읽기는 정본 사용자로만 했다.
- moto: 버킷 하나·KMS 키 하나. 시험이 서명 없는 GET으로 버킷 목록과 객체를 읽으므로(계획 §6.1) 이 버킷에만 객체 읽기를 허락하는 버킷 정책을 두었다. moto는 목록은 서명 없이 주지만 객체는 정책이 허락할 때만 준다(첫 사본 실행에서 403으로 드러남, §4). 운영 버킷 정책·객체 잠금·KMS 키 정책은 이 무대가 보지 않는다.
- `opsMissing`은 ops-svc 시작 로그의 추출 경고 줄 `missing` 칸을 ops `/ready` 직후에 읽은 값이다. 이번 실행은 그 줄이 없어 `[]`였다(H-8: 일곱을 다 받음).

## 3. 픽스처 방법

서비스 코드에 시험용 분기를 넣지 않았다. 시험이 무대 컨테이너에 `docker exec psql`(identity `account`·`account_merge`, purchase `purchase_order`·`order_event`, payment `payment`, core `review`)과 `docker exec clickhouse-client`(접속기록 `access_log`)로 넣는다(G-7). 효과는 ops DB(`data_request`·`compliance_document`·`admin_data_access`·`provision_ledger`·`audit_chain`), moto 버킷 목록·객체, ops 관리 포트 `/metrics`로 읽는다. 서버 API를 가로채지 않았다.

## 4. 누른 흐름과 엔진별 결과

| 시험 | 앞 묶음이 넘긴 것 | 고정된 시험 | 일회용 사본(통과로 세지 않음) |
| --- | --- | --- | --- |
| T2-1 C-T59 ⑤ REVISE 거부 → 다시 요청 → 승인 → EXTRACTED | H-1·H-2·H-3·H-5·H-7·H-8 | Chromium **실패**(픽스처, TI-01) | Chromium 통과: 행 수 예매 내역 3·구매자 정보 6·관련 게시물 1·통신이용자정보 2, 결정 기록 REJECTED_REVISE·APPROVED, 제출 파일 하나(`text/csv`), 화면 SHA-256 앞 16자 = 저장 해시, 버킷 객체 +1(해시 같음), 감사 `DATA_REQUEST_EXTRACTED` 하나 |
| T2-2 C-T17·C-T74 ⑤ 제출 파일 내용 | H-5·H-7 | 실행 안 됨(serial 앞 실패) | Chromium 통과: 받은 파일 해시 = 서버 문서, BOM·CRLF, 머리 여덟 줄, 구역 다섯의 칸 이름 글자까지 같음, 금지 낱말 칸 없음, 수식 첫 글자 칸 없음(`=HYPERLINK…`는 `'`로 정화), 범위 밖 값(X·기간 밖·카드 BIN·결제 수단 참조) 없음 |
| T2-3 C-T19 ① 내려받기 한 번에 `DATA_EXPORT` 하나 | H-5 | 실행 안 됨 | Chromium 통과: 그 요청의 `DATA_EXPORT` 정확히 1행(commander·접속지·`CSV`·보존 끝 = 접근 + 2년), filter 다섯 키·대상자 값 없음, 감사 체인 기록 하나 |
| T2-3 C-T59 ⑥ 다른 SHA-256 막힘, 맞는 값은 제출 기록·대장 | H-7 | 실행 안 됨 | Chromium 통과: 화면 경고·POST 0, REST 422·대장 0, 맞는 값 200·'제출 기록됨'·대장 한 줄·`SUBMITTED` |
| T2-4 C-T78 ①② core 멈춘 채 승인 → APPROVED → 살림 → 정비 작업이 EXTRACTED | H-6 | Chromium **실패**(픽스처) | Chromium 통과(3.8분): 멈춘 동안 '승인됨'·문서 0·객체 그대로, 살린 뒤 실제 주기로 EXTRACTED, 문서 하나·객체 +1·해시 같음, 감사 하나, 사람 결정은 승인 하나, `/metrics` `source-error` 1 이상·`ok` +1, 새로 읽은 화면 '제출 파일 만듦' |
| T2-5 C-T17 ① 허가서 없는 CDR은 화면이 막고 서버 422 | H-7 | Chromium **실패**(픽스처) | 첫 사본 실행 **실패**(선택자, TI-02) → 선택자도 고친 사본에서 Chromium 통과: 화면 경고·POST 0, REST 422 `data-request-checklist-failed`, 저장 0, 거부 감사 +1 |
| T2-5 C-T17 ② 허가서 있는 CDR 접속기록 | H-7 | Chromium **실패**(픽스처) | Chromium 통과: 행 수 2(T1·M1), 파일 칸 넷, IP·기기 값 일치, X·기간 밖·요청 ID·경로 없음 |
| T2-6 C-T77 ① 원천 넷 무대 토큰 OK·틀린 토큰 PERMISSION_DENIED | H-1·H-2·H-3(W17·TR-02) | **Chromium 통과** | 통과 |
| T2-6 §9 데드라인 표 잠금 → DEADLINE_EXCEEDED(서버가 먼저 끊음), 푼 뒤 OK | H-4 | **Chromium 통과**(약 53초) | 통과 |
| T2-7 Firefox: REST+서명 재인증으로 EXTRACTED → 화면 내려받기·`DATA_EXPORT`·제출 기록 | H-5·H-7 | Firefox **실패**(픽스처) | Firefox 통과 |

- **TI-01(시험 이의, Fix-By: test, 높음 — 다섯 시험이 실패하고 셋이 실행 안 됨)**: `seedSubjects`가 T1의 후기 둘(기간 안 `t1`·기간 밖 `t1out`)을 **같은 회차**(`eventId`)에 넣는다. core `review`에는 부분 유일 색인 `review_event_account_uq (event_id, account_id) WHERE status <> 'DELETED'`(`services/core-svc/migrations/0013_review.sql` 24행)가 있어 두 번째 줄이 `duplicate key`로 실패하고, 넣기 한 번에 셋을 넣으므로 후기 픽스처 전체가 들어가지 않는다. 고칠 길(예): 기간 밖 후기 `t1out`을 다른 회차 ID에 두고, 픽스처 확인 단언(`review where event_id = …` 3건)을 후기 ID 기준으로 센다. 사본은 이렇게 고쳤다.
- **TI-02(시험 이의, Fix-By: test, 중간 — T2-5 ①)**: 등록 대화상자의 `getByLabel('등록 종류'·'기관 종류'·'자료 종류', { exact: true }).selectOption(…)`이 요소를 찾지 못해 시험 한도(180초)를 넘긴다. 이 셋은 `<label>` 안에 `<select>`를 품은 꼴(`apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx` 628·633행)이라 label 글에 선택지 글이 섞여 정확 일치가 되지 않는 것으로 보인다(접근성 이름은 '등록 종류'로 바르다). 다른 시험들처럼 `getByRole('combobox', { name: '…', exact: true })`로 바꾼 사본에서 통과했다. 화면 결함이 아니다.
- 덧확인 실행(사본) 두 번: 첫 번째는 픽스처만 고쳐 돌렸고 T2-1이 moto 객체 GET 403에서 멈췄다 → 무대 버킷 정책을 더한 뒤(§2) 두 번째 실행에서 9 통과·1 실패(T2-5 ①, TI-02)·10 건너뜀(엔진 몫), 11.0분. 세 번째는 T2-5 ①만 선택자를 고쳐 1 통과(1.3분). 사본·설정 사본·결과 폴더·갈무리는 작업 폴더 밖 임시 자리에 두었다가 지웠다.
- 콘솔 오류: 사본에서 통과한 시험은 모두 콘솔 오류 0 단언(재인증 다시 하기 401·429와 일부러 낸 422만 허용)을 지났다.
- 제품 결함: 드러난 것 없음.

### 갈무리

- 고정된 시험이 남기는 그림 넷(`scr032-extract-extracted-chromium.png`·`scr032-extract-submitted-chromium.png`·`scr032-extract-approved-waiting-chromium.png`·`scr032-extract-firefox.png`)은 이번 실행에서 생기지 않았다(픽스처에서 멈춤). 사본 실행의 그림은 저장소에 남기지 않았다. TI-01·TI-02를 고친 시험을 다시 돌릴 때 찍힌다. 앞 묶음 그림은 다시 찍히지 않았다.

## 5. 남은 것(통과로 적지 않는다)

- **TI-01·TI-02**: 시험 담당이 고친 뒤 고정된 시험으로 다시 돌려야 한다(위 사본 결과는 증거일 뿐 통과가 아니다). 그때 갈무리 넷이 생긴다.
- **TR-03(시험 리뷰 참고)**: 원천의 '그 밖 오류 → INTERNAL'과 '다음 주기 뒤 중복 뽑기 없음'은 이 무대가 보지 않는다. 각 서비스 원천 처리기 단위 시험과 ops `-ops-retry` 통합 시험 몫이다.
- **실제 S3·KMS·운영 ClickHouse(T4)**: moto는 SSE-KMS를 흉내만 내고, 이 무대 버킷은 서명 없는 객체 읽기를 허락한다. 버킷 정책·객체 잠금·KMS 키 정책·운영 ClickHouse 사용자 규칙은 보지 않았다.
- **ClickHouse 기본 사용자**: 무대는 픽스처를 넣으려 비밀번호 없는 기본 사용자를 둔다(운영 자격 규칙과 다름, ops-svc 읽기는 정본 사용자).
- **비-local ops-svc**: '설정 빠짐 → 시작 실패'는 이 무대가 거치지 않는다(`-ops` 단위 시험 몫). H-8은 경고 칸으로만 봤다.
- **점검 보고 요약**(C-T60): 소유자 결정 G-9 (가)로 새 행이 맡는다(이 묶음 밖).
- WebKit은 보지 않았다(HTTP 무대의 `__Host-` 쿠키, F-03-7 T4).

## 시험·검사

- 무대 코드: `node --check`(stage.mjs·stage-extract.mjs) 통과, `pnpm exec eslint`(두 파일) 통과, `tools/web-checks`에서 `pnpm test` 165 통과(`console-commands/*.test.mjs` 포함).
- 회귀: 추출을 켜지 않은 무대 `console-commands` 5/5 통과(3.7분), 데모 콘솔 빌드 뒤 `console-demo` 6/6 통과(1.6분, F-03-7 그림 넷이 다시 찍힘), 끝에 운영 콘솔 빌드로 되돌렸다.
- 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/ledger.mjs --check`는 끝 코드 1(`docs/review/ledger/control-tower.md: 다시 쓴다`) — 바꾸기 전 HEAD `9f0acfebf` 그대로(`git archive` 사본에 `--root`)도 같아 이 묶음 탓이 아니고, 시험 커밋이 새 시험 이름을 더한 뒤 장부를 다시 쓰지 않은 것이다(감독 기록 커밋 몫).

## 구현 결과 2차(2026-12-05 12:46~13:00, 구현 담당 `claude-console-F-03-8-stage-impl`, 시험 `184a3cc1a`(TI-01·TI-02 고침)·리뷰 다시 보기 `9be75841c`)

- 무대 코드는 1차와 같다(`82ee6fb6b`). 콘솔은 운영 빌드, 서비스 빌드는 1차 그대로. Docker 잠금 `wave-console-F-03-8-stage-impl`(12:46 잡음), 시작 때 여유 메모리 약 6GiB.
- **`pnpm run console-extract`(고정된 시험 그대로) → 10 통과·실패 0**(그 밖 10은 엔진 몫 건너뜀), 9.0분. **Chromium 9/9**(T2-1·T2-2·T2-3 C-T19 ①·T2-3 C-T59 ⑥·T2-4·T2-5 ①·T2-5 ②·T2-6 C-T77 ①·T2-6 데드라인 51초), **Firefox 1/1**(T2-7, Playwright 판 Firefox, 35초). §4 표의 '일회용 사본' 칸에 적은 단언이 이제 고정된 시험으로 모두 섰다(H-1~H-8).
- 갈무리 넷이 생겼다: `scr032-extract-extracted-chromium.png`(EXTRACTED 상세), `scr032-extract-submitted-chromium.png`(제출 기록 뒤 '제출 기록됨'·제출 기록 줄), `scr032-extract-approved-waiting-chromium.png`(T2-4 core 멈춘 채 '승인됨'), `scr032-extract-firefox.png`(T2-7). 그림 속 값은 실행마다 만든 픽스처다. 앞 묶음 그림은 다시 찍히지 않았다(이 실행 뒤 `git status`에 F-03-8 그림 넷만 새로 생김).
- 제품 결함: 없음. 무대·시험 이의: 없음.
- 받은 제출 파일(CSV)은 Playwright 내려받기 임시 자리에서만 읽혔고 저장소에 남지 않았다.
- 장부: `node tools/ci/ledger.mjs --check`가 1이어서(1차와 같은 까닭) 생성기 `node tools/ci/ledger.mjs`로 `docs/review/ledger/control-tower.md`를 다시 썼다(18줄, C-T17·C-T59 ⑥·C-T74 ①~⑤·C-T77 ①·C-T78 ① 줄의 시험 자리에 새 시험 파일이 더해짐). 다시 `--check` 0.
- 회귀: 추출을 켜지 않은 무대 `pnpm run console-commands` **5/5 통과**(4.2분). 끝에 남은 `gate-f034-*` 컨테이너를 `docker rm -f -v`로 지우고 Docker 잠금을 13:00에 놓았다.
