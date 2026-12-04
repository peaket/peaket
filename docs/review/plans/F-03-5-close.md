# 작업 계획: F-03-5-close — 명령 7 배너 템플릿 조립 결함과 공지·홈 구성 실제 서버·휴대폰/태블릿 확인(OPS-410·OPS-420)

- **무엇**: `docs/BUILD_ORDER.md` 기능 표 F-03-5 행(69행)과 단계 줄 OPS-410(718행)·OPS-420(719행) 꼬리의 '목표 안 남은 것(ADR-0418)'만 끝내는 묶음(묶음 ID `F-03-5-close`)의 계획이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리킨다. 앞 차례 계획은 `docs/review/plans/F-03-5.md`(T1~T18 정의)다.
- **쉬운 말**: 관제 콘솔에서 '대기실 공지'(운영 명령 7)를 내면 지금은 늘 "명령 값이 올바르지 않습니다(422)"로 거절된다. 공지 문구 템플릿을 commander가 승인해 저장소에 두어도, 명령을 받는 코드가 그 저장소를 볼 수 있게 잇는 조립(부품을 서로 끼우는 시작 코드)이 빠졌기 때문이다. 조립만 고쳐도 끝나지 않는다. 대기열 서버(queue-svc)에 보낼 '바라는 상태'(받는 쪽이 맞춰야 할 값, 제어 gRPC의 `desiredStateJson`)를 만드는 함수가 명령 7을 아직 일부러 거절한다. 이 묶음은 둘을 고쳐 승인한 문구가 대기 화면 공지 칸(`q:{event:E}:notice`의 `banner`)에 서게 하고, 실제 서버를 한꺼번에 띄운 시험 무대(stage)에서 공지·홈 구성 화면과 휴대폰·태블릿 배치를 브라우저로 끝까지 눌러 본다.
- **등급·차례**: B, 목표 등급 T1+T2(`docs/planning/05-portfolio-scope.md` §1 기본 배정. §7 표에 F-03-5 행이 없다). 시험 먼저다: 계획 → 시험(기준 트리에서 실패 확인) → 시험 리뷰 → 구현(시험 파일을 고치지 않는다) → 검증.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`, 기준 트리 develop `886d14415`. 크기 2일 [가정](T1 고침·시험 0.5, 무대에 core-svc 켜기 1, T17·브라우저 확인 0.5).

## 감독에게

1. **[결정 필요] 명령 7이 대기 화면에 싣는 글과 언어(ADR 0424 추천 결정 1·3)**. ADR-0365 결정 2 '바꿈'이 "바라는 상태 꼴과 `banner`에 싣는 것(언어별 글 등)은 F-03-5가 정한다"고 넘겼다. 템플릿은 ko·en·ja·zh 네 언어인데, 받는 쪽 꼴(queue-svc `{"banner": 글}` 하나)과 대기 상태 파일 계약(openapi `QueueState.banner`, 글 하나)은 언어를 모른다.
   - (가) **추천**: 승인 템플릿의 **ko 문구 하나**를 싣는다. 받는 쪽·계약·대기실 화면을 고치지 않는다. 지금 대기실 화면(`apps/web/queue-room`)은 주소에 로케일이 있어도 글을 모두 한국어로만 그리므로 화면과 어긋나지 않는다. 언어별 공지는 대기실 화면을 여러 언어로 바꿀 때 함께 한다(후속, 남는 한계로 ADR에 적는다).
   - (나) 언어별 글을 싣는다: 바라는 상태에 네 언어를 더하고 queue-svc 받는 쪽·Redis 스크립트·대기 상태 파일 계약(`QueueState`)·`packages/contracts`·`packages/api-client` 생성물·대기실 화면을 함께 고친다. 다른 갈래 영역(queue-svc·queue-room)이고 1일 이상 늘어난다.
   - (다) 네 언어를 한 글에 이어 붙인다: 계약은 그대로지만 휴대폰 대기 화면에 네 문단이 서고 화면 낭독기가 언어를 구분하지 못한다. 권하지 않는다.
2. **[결정 필요] '지금 걸린 템플릿 고치기 409'를 이 묶음에 넣을지**. openapi `updateOpsNoticeTemplate`은 "지금 명령 7로 대기실에 걸린 템플릿은 고칠 수 없다(409) [가정]"인데, 운영 조립(`services/ops-svc/src/main.ts` 410행)이 `usage` 포트를 넘기지 않아 409가 나지 않는다. 명령 7이 이번에 처음 동작하므로 이 규칙도 처음 의미가 생긴다. **추천: 넣는다**(명령 원장을 읽는 작은 어댑터 하나, 시험 T21). 빼면 T21과 §3의 `command-ledger-usage.ts`를 지운다.
3. **[결정 필요] C-T29 문구와 계약의 어긋남**. `docs/features/control-tower.md` C-T29는 "판매 승인 전 공연·대체 텍스트 없음은 422"인데, 계약(openapi `PUT /v1/ops/home-layout`의 422 설명: 판매 승인 전·기간 오류·없는 이미지)과 `HomeLayoutInput`의 `alt` `minLength: 1`, ops-svc 구현(`home-layout` 도메인 174행 → 400 `invalid-body`)은 대체 텍스트 없음을 **400**으로 본다. **추천: 정본 C-T29 문구를 계약에 맞춘다**("대체 텍스트 없음은 400 invalid-body"). 계약이 API의 정본이고 결정을 바꾸는 일이 아니라 새 ADR은 필요 없다. T17 ③은 400으로 쓴다. 다르게 정하면 시험 고정 전에 알려 준다.
4. **[결정 필요] ADR 0424와 정본 몇 줄을 누가 쓰나**. 이 계획은 결정 내용만 §6에 적는다(ADR 파일은 쓰지 않는다). **추천**: 구현 커밋이 ADR 0424 파일, `docs/data.md`의 `q:{event:E}:notice` 행 한 구절, ADR-0365 상태 줄의 가리킴을 함께 쓴다(§7). 시험은 이 계획 §4·§6만 보고 쓴다.
5. **[확인] 꼬리 밖으로 남는 두 몫**. 아래 둘은 단계 줄 본문이나 앞 기록에 있지만 ADR-0418 꼬리에 없어 이 묶음에서 하지 않는다. 목표 밖(T4·소유자 몫)인지, RECLASS가 놓친 목표 안 몫인지 감독이 확인해야 OPS-410을 체크할 수 있다.
   - 로비 ⑤ 운영 공지: ADR-0208 결정 8이 "셔플 전 참가자가 받을 출처가 계약에 없다"며 OPS-410에 넘겼다(`apps/web/queue-room/src/screens/lobby.ts` 4행). 대기 상태 파일은 순번을 받은 뒤에 읽으므로 이 묶음의 고침으로는 **대기 화면에만** 공지가 서고 로비에는 서지 않는다. 로비 출처는 새 계약 결정이 필요하다.
   - 명령 7의 purchase-svc 몫(좌석 선택 화면 위 공지, `control.settings`의 `LobbyBannerValue {templateId}`): F-02-5 비고가 "명령 7의 purchase-svc 몫은 F-03-5로 넘겼다"고 적었다. ops-svc는 명령 7을 설정 사건으로 내지 않고, purchase-svc에도 받는 코드가 없다.
6. **[확인] 'C-T29 감사 2건'의 뜻**. 꼬리의 '감사 2건'을 C-T29 끝 문장의 둘, 곧 정상 저장 뒤 감사 기록의 **① 사유 ② 전후 차이**로 읽었다(앞 계획 F-03-5 '감독에게' 3 ②와 §1 '하지 않는다'의 '감사 로그 2건'). 홈 피드 반영·캐시 무효화는 따로 본다(T17 ⑤). 다르게 읽어야 하면 알려 준다.
7. **[알림] 무대 Docker 자리 검사**. `tools/web-checks/console-commands/stage.mjs`(37~38·147~152행)는 Docker 자리를 `docker-2`, 주인을 `gate-F-03-4`로 고정해 검사한다. 이번 갈래 규칙은 `docker` 잠금 하나만 쓰므로, 구현이 이 검사를 환경 값으로 바꾸기 전에는 T17도 `console-commands` 회귀도 서지 않는다. 그래서 T17의 기준 트리 실패 확인은 생략한다(무대가 서기 전에 멈추므로 의미 있는 실패가 아니다). 결함의 기준 트리 실패는 T19·T20·T21·T22로 본다.
8. **[알림] ops-svc DB 마이그레이션은 필요 없다**. 고정한 문구는 이미 있는 `ops_command.params`(jsonb)에 싣는다. CS 갈래 몫을 건드리지 않는다.
9. **[알림] core-svc를 무대에 띄우는 위험**. core-svc는 시작할 때 DB 주소 다섯·identity gRPC·Redis 등 환경 값이 많다(`services/core-svc/src/main.ts`). 무대에서 서지 않으면 구현 담당이 멈추고 보고한다. 대안은 로컬 kind 데모 무대(`tools/local`)에서 T17 ③~⑤만 돌리는 것이다(Docker를 오래 쥔다).
10. **[알림] 동시에 고치는 파일**. `services/ops-svc/src/app.module.ts`는 여러 갈래가 자주 고친다(이 묶음은 두 조립 블록의 명령·템플릿 모듈 줄만). `stage.mjs`·`ops-proxy.mjs`도 다른 콘솔 묶음과 겹칠 수 있다. 합칠 때 3방향으로 본다.
11. **[알림] Docker 쓰는 횟수**: T20 한 번, T17 두 번(구현·검증), `console-commands` 회귀 한 번. 잠금은 한 번에 한 묶음만 쥔다. 성능 측정은 하지 않는다.
12. **[알림] 템플릿 '마지막 사용'(`lastUsedAt`)은 고치지 않는다**. 명령 7이 써도 칸이 비어 있다(명령 모듈이 템플릿 모듈에 쓰는 길이 따로 필요하다). 꼬리에 없어 비목표로 둔다.

### 감독 결정(2026-12-04, `claude-console-supervisor`)

- 1 → **(가)** 승인 템플릿의 ko 문구 하나를 싣는다. 언어별 공지는 대기실 화면을 여러 언어로 바꿀 때의 후속으로 ADR 0424에 남는 한계로 적는다.
- 2 → **넣는다**. 걸린 템플릿 고치기 409(T21 ①②)와 `CommandLedgerNoticeUsage`를 이 묶음에서 한다.
- 3 → **추천대로**. 정본 C-T29 문구를 계약에 맞춰 "대체 텍스트 없음은 400 `invalid-body`"로 고친다(구현 커밋). T17 ③은 400으로 쓴다.
- 4 → **추천대로**. 구현 커밋이 ADR 0424 파일·`docs/data.md` 한 구절·ADR-0365 상태 줄 가리킴을 함께 쓴다.
- 5 → 이 묶음은 꼬리(ADR-0418)만 한다. 두 몫(로비 ⑤ 출처, 명령 7의 purchase-svc 몫)은 기록 커밋에서 '꼬리 밖 남음'으로 적고 전체 감독에게 알린다. OPS-410 체크 여부는 그 답을 따른다.
- 6 → 추천대로 읽는다(① 사유 ② 전후 차이).
- 7 → 무대의 Docker 자리 검사는 구현 담당이 환경 값(기본 `docker`, 주인 태그를 값으로)으로 바꾼다. 갈래 공통 잠금은 `bash D:/ticketpass-locks/lock.sh take docker <태그>`다.
- 3 고침(13:20, 구현 2차가 실제 서버에서 드러냄) → **정본 `docs/api/guidelines.md` '요청 검사 실패' 규칙을 따른다**. 빈 대체 텍스트(`alt: ''`)는 계약 `alt` 최소 1자를 플랫폼 요청 검사가 먼저 거절해 400 `about:blank`(`Bad Request`)이고, 계약은 지나지만 공백뿐인 값(`alt: '   '`)은 도메인이 다듬은 뒤 거절해 400 `invalid-body`다. 서비스는 고치지 않는다(홈 구성만 예외를 두면 guidelines 규칙이 깨진다). T17 ③은 시험 담당이 두 값을 모두 직접 보내 각각 `[400, 'about:blank']`·`[400, 'invalid-body']`와 판 그대로를 본다. C-T29 문구는 구현 3차가 그 뜻으로 고친다.

## 계획

### 1. 범위와 비목표

**한다(목표 안 남은 것)**

1. **T1 결함 고침(OPS-410)**: ① AppModule 두 조립(DB·메모리)이 템플릿 저장소를 명령 모듈의 '승인 템플릿 찾기' 포트(`LobbyBannerTemplates`)에 잇는다. 메모리 조립은 저장소 하나를 두 모듈이 함께 쓴다. ② 명령 7 접수 때 승인된 판의 ko 문구를 명령에 고정한다(`params.banner`). ③ 제어 보내기의 바라는 상태를 `{"banner": 고정한 글}`로 만든다(되돌림은 지금처럼 `{"banner": null}`). ④ (감독에게 2가 넣기면) 지금 걸린 템플릿 고치기 409를 명령 원장으로 판정한다.
2. **T2 실제 서버 확인(OPS-410)**: 무대에 core-svc를 선택해 켜고, 실제 ops-svc·identity-svc·core-svc·받는 쪽(queue-svc 등)·운영 빌드 콘솔로 T17(템플릿 작성·승인, 명령 7이 대기 화면 공지 칸에 서는 것, 파트너 긴급 공지, 홈 구성 C-T29 422·400·412·403·감사 사유·전후 차이·홈 피드 반영과 캐시 무효화)을 Playwright로 돌린다.
3. **T2 브라우저 확인(OPS-420)**: 같은 무대에서 공지 화면의 휴대폰 1열·태블릿 2/3열·데스크톱 3열과 범위 밖 안내 카드, 가로 스크롤 0, 보안 정책(CSP·Trusted Types) 위반 0을 보고 결과 문서를 남긴다.

**하지 않는다(비목표)**

- ops-svc DB 마이그레이션(CS 갈래 몫, 감독에게 8).
- '미실행 T4'(실제 CloudFront/CDN `#home` 무효화, Next ISR, 운영 배포)·'소유자 몫'·RECLASS §13 소유자 결정 대기 몫.
- 로비 ⑤ 공지 출처, 명령 7의 purchase-svc 몫(감독에게 5), 언어별 공지(감독에게 1 (나)), 템플릿 `lastUsedAt` 갱신(감독에게 12).
- queue-svc·queue-room·계약(`docs/api/`)·생성물 고침((가)를 고르면 필요 없다).
- F-03-7·F-02-5 몫(같은 갈래 다음 차례), 콘솔 셸·대시보드·명령 화면의 휴대폰 승인자 화면(F-03-1·F-03-3·F-03-4가 이미 했다).
- 배너 이미지 올리기의 실제 저장소(S3·이미지 작업자) 확인. 무대는 승인된 이미지 작업 행을 미리 넣어 쓴다(§4.5).

### 2. 현재 상태(2026-12-04, `886d14415` 직접 확인)

| 자리 | 사실 | 이 묶음에 미치는 것 |
| --- | --- | --- |
| `services/ops-svc/src/modules/commands/domain/ports.ts` 143~151행 | `LobbyBannerTemplates.approved(templateId): Promise<boolean>` 하나. 기본 `noApprovedLobbyBannerTemplates`는 늘 거짓 | 문구를 돌려주는 꼴로 바꾼다(§4.1) |
| `…/commands/application/create-command.ts` 69~70·98·122~126행 | 의존이 없으면 기본값을 쓰고, LOBBY_BANNER는 승인 템플릿이 아니면 422 `invalid-command`(detail `templateId`) | 고정·`params.banner` 거절을 더한다 |
| `…/commands/commands.module.ts` 88·136행 | `extras.bannerTemplates`가 있을 때만 접수에 넘긴다 | 그대로 둔다(조립은 AppModule) |
| `services/ops-svc/src/app.module.ts` 143·477·594행 | `commandExtras`가 `Pick`이라 `bannerTemplates`가 빠지고, DB(477)·메모리(594) `CommandsModule.register` 둘 다 넘기지 않는다 | **결함 자리 ①** |
| `app.module.ts` 557~566·646~655행, `notice-templates.module.ts` 56행 | 메모리 조립은 넘긴 저장소가 없으면 템플릿 모듈 안에서 새 저장소를 만든다. DB 조립은 Drizzle 저장소를 모듈 안에서 만든다 | 메모리는 저장소 하나를 두 모듈이 나눠 쓰게 한다 |
| `…/commands/domain/control-kinds.ts` 137·165~168행 | LOBBY_BANNER의 적용(APPLY)은 늘 `invalid('templateId')`, 되돌림만 `{"banner": null}` | **결함 자리 ②**: ①만 고치면 접수는 되고 보내기가 FAILED다 |
| `services/queue-svc/src/modules/sale/domain/queue-notice.ts` 15·41·73~78행 | 받는 쪽은 키 `banner` 하나만, 글은 1~500 코드 포인트·NFC·U+0000~001F와 U+007F~009F·양방향 제어 문자 없음 | 받는 쪽은 준비됐다(고치지 않는다) |
| `…/notice-templates/domain/notice-template.ts` 55행 | 템플릿 정규화는 탭·줄바꿈·CR(U+0009·000A·000D)을 남긴다 | 그대로 보내면 받는 쪽이 거절한다 → 실을 때 공백 하나로 바꾼다(§4.1) |
| `apps/web/queue-room/src/screens/queue.ts` 49~50행, `screens/lobby.ts` 4행, `route.ts` | 대기 화면은 `banner`를 '운영 공지'로 그린다. 로비 ⑤는 그리지 않는다. 주소에 로케일이 있으나 글은 한국어뿐 | 대기 화면은 고침 없이 보인다. 감독에게 1·5 |
| `docs/api/openapi.yaml` `QueueState.banner`(670행) | 글 하나(`{ type: string }`) | 언어별은 계약 변경이 필요하다 |
| `services/ops-svc/test/f021-review-repro.test.ts` 72·88행(RV-01 ①②) | 승인 템플릿이 없으면 422·명령 없음, 템플릿 ID 글이 바라는 상태에 실리지 않음 | 고친 뒤에도 통과해야 하는 회귀다(고치지 않는다) |
| `services/ops-svc/test-int/f021-e2e-control.int.test.ts` 7행 | "명령 7은 params 꼴이 정본에 없어 보내지 않는다" | T20이 이 빈칸을 채운다 |
| openapi `updateOpsNoticeTemplate`(8333행), `services/ops-svc/src/main.ts` 410행 | 걸린 템플릿 고치기 409 [가정]. 운영 조립은 `usage`를 넘기지 않는다 | 감독에게 2, T21 |
| `tools/web-checks/console-commands/stage.mjs` 37~38·147~152·634~657행 | Docker 자리 `docker-2`·주인 `gate-F-03-4` 고정. core-svc 없음, ops-svc에 `PEAKET_CORE_GRPC_URL` 없음(홈 구성 게시 건너뜀). `/stage/stores`가 `q:{event:E}:notice` 해시를 돌려준다 | 무대 확장(§4.5) |
| `apps/console-host/scripts/ops-proxy.mjs` 5~6·151행, `deploy/gateways/routes/gw-ops.yaml` 239행부터 | 로컬 넘김은 `/v1/ops`를 ops-svc, `/v1/ops/auth`를 identity로 보낸다. gw-ops는 `/v1/ops/sale-reviews`·`/v1/ops/productions` 등을 core-svc로 보낸다 | 무대에서 홈 구성 공연 고르기가 ops-svc로 가 404다 → core 갈래(§4.4) |
| `…/home-layout/domain/home-layout.ts` 174행, `…/application/home-layout.ts` 26행 | 대체 텍스트 빈 값은 400 `invalid-body` | 감독에게 3 |
| `services/core-svc/src/modules/catalog/application/publish-home-layout.ts` 86행, `adapters/http-next-cache.ts` 41~45행 | 게시 뒤 홈 캐시 무효화: CDN 'home'과 웹 `POST /internal/v1/home-cache`(머리 `x-peaket-internal-token`) | 무대 기록기로 확인(§4.5) |
| `node tools/ci/ledger.mjs --batch F-03-5 --require` | 범위 11항목, 자동 시험 11, 미검증 0, 통과 | 새 시험은 C-T29 이름을 더할 뿐 범위를 바꾸지 않는다 |

### 3. 바뀔 파일(역할 칸)

roles-check는 구현 커밋이 시험 파일(`*.test.*`·`*.spec.*`·`test/`·`test-int/`·`e2e/` 아래)을 바꾸면 실패시킨다. 무대 `stage.mjs`처럼 시험 이름이 아닌 하네스는 제품 조립을 따라 바뀌므로 구현 담당이 고친다. 시험 대본이 부르는 무대 클라이언트 함수와 Playwright 설정은 시험 담당이 쓴다.

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `services/ops-svc/test/f035-lobby-banner.test.ts`(새) | T19 ①~⑥, T21 ①②(감독에게 2가 넣기일 때) | 시험 |
| `services/ops-svc/test-int/f035-lobby-banner.int.test.ts`(새) | T20 ①② | 시험 |
| `apps/console-host/scripts/ops-proxy.test.mjs`(새) | T22 ①~③ | 시험 |
| `tools/web-checks/console-commands/notices-actual.spec.mjs`(새) | T17 ①~⑦ | 시험 |
| `tools/web-checks/playwright.console-notices-actual.config.mjs`(새) | 무대를 core 켜기로 띄우는 webServer, Chromium(①~⑦)·Firefox(⑥만), JUnit 보고 | 시험 |
| `tools/web-checks/package.json` | 스크립트 `console-notices-actual` 한 줄 | 시험 |
| `tools/web-checks/console-commands/stage-client.mjs` | 새 무대 끝점을 부르는 함수 셋(§4.5) | 시험 |
| `services/ops-svc/src/modules/commands/domain/ports.ts` | `LobbyBannerTemplates`를 §4.1 꼴로 | 구현 |
| `services/ops-svc/src/modules/commands/domain/control-kinds.ts` | `lobbyBannerTextOf`, LOBBY_BANNER 적용의 바라는 상태 | 구현 |
| `services/ops-svc/src/modules/commands/application/create-command.ts` | 접수 때 문구 고정, `params.banner` 거절 | 구현 |
| `services/ops-svc/src/modules/commands/index.ts` | 새 타입·함수 내보내기 | 구현 |
| `services/ops-svc/src/modules/notice-templates/adapters/lobby-banner-templates.ts`(새) | `StoreLobbyBannerTemplates` | 구현 |
| `services/ops-svc/src/modules/notice-templates/adapters/command-ledger-usage.ts`(새) | `CommandLedgerNoticeUsage`(감독에게 2가 넣기일 때) | 구현 |
| `services/ops-svc/src/modules/notice-templates/index.ts` | 두 어댑터 내보내기 | 구현 |
| `services/ops-svc/src/app.module.ts` | 두 조립에 `bannerTemplates`·`usage`를 잇고 메모리 저장소를 나눠 씀 | 구현 |
| `apps/console-host/scripts/ops-proxy.mjs` | `isCoreOpsPath`, `PEAKET_CORE_PROXY_TARGET` 갈래 | 구현 |
| `apps/console-host/scripts/preview-server.mjs` | 필요하면 새 환경 값을 넘기는 한 줄 | 구현 |
| `tools/web-checks/console-commands/stage.mjs` | Docker 자리 환경 값, core-svc 선택 켜기, 끝점 넷(§4.5) | 구현 |
| `tools/web-checks/console-commands/README.md` | 새 환경 값·스크립트·한계 | 구현 |
| `apps/console-host/src/**`(시험 파일 제외) | T17이 화면과 실제 서버 응답의 어긋남을 드러낼 때만 고친다 | 구현 |
| ADR 0424 파일, `docs/data.md` 한 구절, ADR-0365 상태 줄 가리킴 | §7(감독에게 4) | 구현(추천) |
| `docs/review/browser-check/F-03-5/actual-server.md`(새, 예정) | T17 결과·갈무리 | 검증 |
| `docs/review/browser-check/F-03-5/phone-tablet.md`(새, 예정) | OPS-420 브라우저 확인 결과 | 검증 |
| **고치지 않음**: `services/queue-svc/**`, `apps/web/**`, `docs/api/**`와 생성물, `services/core-svc/src/**`, 기존 시험 파일 전부 | 감독에게 1·5, §1 비목표 | — |

### 4. 공개 인터페이스(시험이 기댈 이름·경로·응답 꼴. 다르게 하려면 구현 담당이 '시험 이의')

#### 4.1 REST(시험 T19·T20·T21·T17이 기대는 것)

- 기존 경로 그대로: `POST /v1/ops/notice-templates`(201, IN_REVIEW), `POST /v1/ops/notice-templates/{templateId}/approvals`(commander, `If-Match`, `X-Reauth-Token` act APPROVAL·패스키), `PATCH /v1/ops/notice-templates/{templateId}`, `POST /v1/ops/commands`(201), `POST /v1/ops/command-dry-runs`(200), `GET /v1/ops/commands/{commandId}`, `POST /v1/ops/commands/{commandId}/reversions`.
- **명령 7 접수 규칙(새)**: 본문 `{ type: 'LOBBY_BANNER', reason, params: { templateId, eventId? } }`.
  - `params`에 `banner` 키가 있으면 값과 상관없이 **422 `invalid-command`, detail `banner`**이고 명령·사건·감사가 남지 않는다(서버가 채우는 칸이다). 이 검사는 템플릿 찾기보다 먼저다.
  - 템플릿이 없거나 APPROVED가 아니면 지금처럼 422 `invalid-command`, detail `templateId`.
  - 승인된 템플릿이면 201이고, 응답·상세의 `params`는 `{ templateId, eventId?, banner }`다. `banner`는 그 순간 승인된 판의 ko 문구에서 탭·줄바꿈·CR 묶음을 공백 하나로 바꾸고 앞뒤 공백을 지운 글이다.
  - 바꾼 글이 비거나 500 코드 포인트(queue-svc `LOBBY_BANNER_MAX`, ADR-0365 결정 2 표 7행 '1~500자 [가정]')를 넘으면 422 detail `templateId`.
  - 미리보기(`/v1/ops/command-dry-runs`)도 같은 422·200이다.
- **보내기 규칙(새)**: 접수·재시도의 적용은 queue-svc에 kind `CONTROL_KIND_LOBBY_BANNER`, scope는 회차 ID(소문자) 또는 `PLATFORM`, `desiredStateJson`은 **정확히 `{"banner":"<params.banner>"}`**(다른 키 없음)이다. 되돌림·만료는 `{"banner":null}`(지금과 같다). 고정 뒤 템플릿이 바뀌어도 이미 접수한 명령의 글은 바뀌지 않는다.
- **지금 걸린 템플릿 고치기(감독에게 2가 넣기일 때)**: 그 `templateId`를 쓴 명령 7이 APPROVED·DISPATCHED·ACKED·SUCCEEDED·REVERT_PENDING 가운데 하나면 `PATCH /v1/ops/notice-templates/{templateId}`는 409 `notification-template-invalid-state`이고 판이 오르지 않는다. REVERTED·FAILED·REJECTED·AUTO_EXPIRED만 남으면 200이다.

#### 4.2 ops-svc 안 이름(구현·리뷰가 기대는 것. 시험은 REST로만 본다)

- `commands/domain/ports.ts`:
  - `interface ApprovedLobbyBanner { readonly templateId: string; readonly version: number; readonly text: string }`(text는 승인된 판의 ko 문구 원문).
  - `interface LobbyBannerTemplates { approvedBanner(templateId: string): Promise<ApprovedLobbyBanner | undefined> }`. 읽지 못하면 던진다(지금 `approved()`와 같은 뜻. 접수는 저장 전에 멈춘다).
  - `noApprovedLobbyBannerTemplates`는 이름을 그대로 두고 늘 `undefined`를 돌려준다. 옛 `approved()`는 없앤다.
- `commands/domain/control-kinds.ts`: `LOBBY_BANNER_MAX_CODE_POINTS = 500`, `lobbyBannerTextOf(text: string): string | undefined`(위 바꾸기·상한, 넘으면 `undefined`).
- `notice-templates/adapters/lobby-banner-templates.ts`: `class StoreLobbyBannerTemplates implements LobbyBannerTemplates { constructor(store: NoticeTemplateStore) }`. status APPROVED이고 네 언어가 모두 있을 때만 돌려준다. 명령 포트 타입은 `../../commands/index.js`에서 타입으로만 가져온다(`StoreCancelledEventGuard`와 같은 방향, 명령 모듈은 템플릿 모듈을 가져오지 않는다).
- `notice-templates/adapters/command-ledger-usage.ts`: `class CommandLedgerNoticeUsage implements NoticeTemplateUsage { constructor(commands: Pick<CommandStore, 'list'>) }`. `list({ type: 'LOBBY_BANNER', states: [위 다섯], limit: 100, cursor })`를 끝까지 읽어 `params.templateId`가 같은 명령이 있으면 참.
- `app.module.ts`: 메모리 조립은 `o.noticeTemplates?.store ?? new MemoryNoticeTemplateStore()` 하나를 템플릿 모듈의 `store`와 `StoreLobbyBannerTemplates`에 함께 넘긴다. DB 조립은 `new StoreLobbyBannerTemplates(new DrizzleNoticeTemplateStore(o.database))`. 두 조립 모두 `CommandsModule.register(…, { …, bannerTemplates })`, 템플릿 모듈 `usage`는 `o.noticeTemplates?.usage ?? new CommandLedgerNoticeUsage(<명령 원래 저장소>)`(넘긴 것이 먼저다. 기존 NOT-0x 시험이 넘긴다). `commandExtras`의 `Pick`은 그대로 둔다.

#### 4.3 시험 조립 자리(T19·T21이 쓰는 꼴, 기존 하네스 둘을 합친 것)

`AppModule.register({ memory: true, nowMs, noticeTemplates: { reauth }, adminAccounts: { identity: new UnavailableAdminIdentity(), reauth: fakeReauth() }, commandExtras: { control: { fanout, clock } } })`. `fanout`은 가짜 `ControlTransport`(받은 `service`·`req`를 모으고 판을 그대로 답함)와 `ControlTargets`로 만든 `ControlFanout`이다(`test/f021-review-repro.test.ts` 36~62행과 같은 꼴). 재인증 대역은 `test/notice-templates.http.test.ts` 19~25행과 같은 꼴이다. **T19 ①은 템플릿 저장소를 넘기지 않는다**(기본 조립의 저장소 나눠 쓰기를 본다).

#### 4.4 콘솔 로컬 넘김(T22가 기대는 것)

- `apps/console-host/scripts/ops-proxy.mjs`에서 `export function isCoreOpsPath(path: string): boolean`. 참인 경로는 `deploy/gateways/routes/gw-ops.yaml`에서 backendRefs가 `core-svc`인 규칙의 PathPrefix 전부다(`/v1/ops/artists`·`/v1/ops/places`·`/v1/ops/productions`·`/v1/ops/events/{eventId}/reports`·`/v1/ops/events/{eventId}/scale-changes`·`/v1/ops/reviews`·`/v1/ops/sale-reviews`·`/v1/ops/search`. `{eventId}` 마디는 아무 한 마디와 맞는다).
- `opsProxyMiddleware(env)`는 `PEAKET_CORE_PROXY_TARGET`(루프백 http만)이 있을 때만 그 경로를 core-svc로 보내고 ops-svc와 같은 신원 머리를 싣는다. 없으면 지금과 같다.

#### 4.5 무대(`stage.mjs`) 확장(T17이 기대는 것)

- **Docker 자리**: `PEAKET_STAGE_DOCKER_SLOT`(기본 `docker-2`), `PEAKET_STAGE_DOCKER_OWNER`(기본 `gate-F-03-4`). `D:/ticketpass-locks/<자리>/owner.txt` 첫 줄이 그 값으로 **시작하면** 통과한다. 이번 갈래는 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console`으로 돈다. 기본값일 때 동작은 지금과 같다.
- **core 켜기**: `PEAKET_CONSOLE_STAGE_CORE=1`이면 같은 PostgreSQL에 core DB를 만들고 마이그레이션한 뒤 core-svc(`services/core-svc/dist/main.js`)를 띄운다. core-svc의 `PEAKET_WEB_INTERNAL_URL`은 무대의 기록기, `PEAKET_INTERNAL_TOKEN`은 무대가 만든 값이다. ops-svc에는 `PEAKET_CORE_GRPC_URL`·`PEAKET_CORE_HTTP_URL`, 미리보기 서버에는 `PEAKET_CORE_PROXY_TARGET`을 넘긴다. 켜지 않으면 지금 무대와 같다(console-commands·console-audit은 그대로).
- **끝점**(core를 켰을 때만, 끄면 404):
  - `GET /stage/status`에 `core: { enabled: boolean, ready: boolean }`을 더한다.
  - `POST /stage/core/seed` → `{ approvedProductionId, unapprovedProductionId, imageId }`. 판매 승인된 공연 하나(홈 피드에 나올 조건을 갖춘 회차 포함), 판매 승인 전 공연 하나, 홈 배너용으로 받아들여진 이미지 작업(HOME_BANNER·DONE·ACCEPTED) 하나를 core DB에 넣는다. 두 번 불러도 같은 값이다.
  - `GET /stage/home` → `{ status, cacheControl, body }`(core-svc `GET /v1/home` 그대로).
  - `GET /stage/web-cache` → `{ calls: [{ atMs, method, path, tokenOk }] }`(core-svc가 웹 내부 끝점으로 보낸 요청 기록. `tokenOk`는 무대 토큰과 같았는지). `POST /stage/web-cache/reset`은 기록을 비운다. 기록기의 짝은 `apps/web/app/internal/v1/home-cache/route.ts`의 실제 처리기이고, 그 처리기는 `apps/web/src/_pages/home/api/home-cache.test.mjs`(HOT-305, 토큰 확인·`revalidateTag('home')` 한 번)가 이미 본다.
- 기존 `GET /stage/stores?event=E`(`queueNotice`에 `banner`·`bannerRev`·`bannerCmd`)·`/stage/login?account=commander|operator|viewer&next=…`·`/stage/event`는 그대로다.
- `stage-client.mjs`(시험 담당): `stageCoreSeed()`, `stageHome()`, `stageWebCache({ reset })`.

### 5. 판정 항목별 시험

시험 이름에 `F-03-5 T<n> <세부 번호> <ID>`를 단다. 단언 값은 정본(control-tower §3 명령 7·C-T29, openapi 설명, d5 §3.9·§7.16, ADR-0365 결정 2·6)과 이 계획 §4에서 가져오고 코드 상수를 옮기지 않는다. 내부 업무 로직(템플릿 검사·고정·바라는 상태 만들기)은 가짜로 바꾸지 않는다. 가짜는 경계(제어 gRPC 보내기, 재인증 확인, 웹 내부 끝점)에만 둔다.

| 시험 | 판정 | 파일·종류 | Docker |
| --- | --- | --- | --- |
| `F-03-5 T19 ① OPS-410 기본 메모리 조립에서 승인한 템플릿으로 명령 7을 만들면 201이고 미리보기도 200이다` | REST로 operator가 템플릿을 만들고 commander가 재인증해 승인한 뒤, 같은 앱에서 명령 7 만들기 201·미리보기 200. 템플릿 저장소를 넘기지 않는다 | `services/ops-svc/test/f035-lobby-banner.test.ts`, Vitest 단위(HTTP 주입) | 아니오 |
| `F-03-5 T19 ② OPS-410 명령 7은 승인한 ko 문구를 params.banner에 고정하고 queue-svc에 정확히 {"banner": 글}을 보내며 되돌리면 null을 보낸다` | 상세 `params.banner` = 승인 ko 문구. 가짜 보내기가 받은 요청: service queue-svc, kind `CONTROL_KIND_LOBBY_BANNER`, scope 회차(소문자), `desiredStateJson`을 JSON으로 읽은 값의 키가 `banner` 하나. 템플릿 ID 글이 없다. 되돌리기 뒤 `{"banner":null}` | 같은 파일 | 아니오 |
| `F-03-5 T19 ③ OPS-410 승인 뒤 고쳐 검토 중이 된 템플릿으로는 새 명령 7을 만들지 못한다` | 승인 → 명령 7 201 → 되돌리기 → 템플릿 고치기(IN_REVIEW) → 새 명령 7은 422 detail `templateId`, 명령이 늘지 않는다 | 같은 파일 | 아니오 |
| `F-03-5 T19 ④ OPS-410 요청 params에 banner를 실으면 422이고 명령이 남지 않는다` | 승인된 템플릿이 있어도 `params.banner`가 있으면 422 `invalid-command` detail `banner`, 목록 0, 미리보기도 422 | 같은 파일 | 아니오 |
| `F-03-5 T19 ⑤ OPS-410 회차 없는 명령 7은 PLATFORM 범위로 같은 글을 보낸다` | `eventId`를 빼면 scope `PLATFORM`, `desiredStateJson` 같은 꼴 | 같은 파일 | 아니오 |
| `F-03-5 T19 ⑥ OPS-410 줄바꿈·탭이 든 승인 문구는 공백 하나로 바뀌어 실리고, 받는 쪽 상한을 넘는 문구는 422다` | ko 문구 `첫 줄\n둘째\t줄` → `params.banner`·보낸 글 `첫 줄 둘째 줄`. 120자 안이지만 코드 포인트가 500을 넘는 문구(예: 글자마다 NFC로 합쳐지지 않는 결합 부호 넷)는 422 detail `templateId` | 같은 파일 | 아니오 |
| `F-03-5 T20 ① OPS-410 DB 조립의 명령 7이 실제 queue-svc의 대기 공지 칸에 승인 문구를 세운다` | PostgreSQL 18(ops 마이그레이션)·Valkey 8.1·실제 queue-svc(`start.ts`, 제어 포트)와 ops `AppModule.register({ database })`·`GrpcControlTransport`·`controlTargetsFromEnv`. REST로 템플릿 승인 → 명령 7 → 기다림(고정 대기 없이 `until`) 뒤 `HGET q:{event:E}:notice banner` = 승인 ko 문구, `bannerCmd` = 명령 ID, 상세 delivery ACKED | `services/ops-svc/test-int/f035-lobby-banner.int.test.ts`, Vitest 통합(`f021-e2e-control.int.test.ts`의 받는 쪽 띄우기를 따른다) | 예 |
| `F-03-5 T20 ② OPS-410 되돌리면 실제 queue-svc의 공지 칸이 지워지고 줄바꿈 문구도 받는 쪽이 받는다` | 되돌리기 뒤 `banner` 칸 없음. 줄바꿈 든 승인 문구로 낸 명령 7도 ACKED이고 칸 값은 공백으로 바뀐 글 | 같은 파일 | 예 |
| `F-03-5 T21 ① OPS-410 명령 7로 걸린 템플릿은 고칠 수 없다(409)` | 명령 7이 ACKED인 동안 그 템플릿 `PATCH` → 409 `notification-template-invalid-state`, 목록의 판 그대로. (감독에게 2가 넣기일 때만) | `services/ops-svc/test/f035-lobby-banner.test.ts` | 아니오 |
| `F-03-5 T21 ② OPS-410 공지를 내린 뒤에는 그 템플릿을 고칠 수 있다` | 되돌리기(REVERTED) 뒤 `PATCH` 200, IN_REVIEW. 다른 템플릿은 처음부터 고칠 수 있다 | 같은 파일 | 아니오 |
| `F-03-5 T22 ① OPS-410 콘솔 로컬 넘김은 gw-ops가 core-svc로 보내는 관제 경로를 core로 보낸다` | `isCoreOpsPath`가 §4.4 경로(하위 경로 포함)에 참, `/v1/ops/home-layout`·`/v1/ops/notice-templates`·`/v1/ops/commands`·`/v1/ops/auth/sessions`에 거짓 | `apps/console-host/scripts/ops-proxy.test.mjs`, node --test | 아니오 |
| `F-03-5 T22 ② OPS-410 core 넘김 목록은 gw-ops 라우트 파일과 같다` | `deploy/gateways/routes/gw-ops.yaml`에서 backendRefs `core-svc`인 규칙의 PathPrefix 집합과 참이 되는 접두사 집합이 같다(어긋나면 실패) | 같은 파일 | 아니오 |
| `F-03-5 T22 ③ OPS-410 core 주소는 루프백 http만 받고, 없으면 지금처럼 ops-svc로 보낸다` | `PEAKET_CORE_PROXY_TARGET`이 루프백 밖이면 미들웨어 만들기가 던진다. 없으면 `/v1/ops/sale-reviews`도 ops 주소로 간다(가짜 상류 HTTP 서버 둘로 본다) | 같은 파일 | 아니오 |
| `F-03-5 T17 ① OPS-410 실제 서버에서 operator가 쓴 템플릿을 commander가 패스키로 승인한다` | `/notices?tab=templates`에서 [새 템플릿 작성] → 네 언어 → 저장 → '검토 중'. commander 문맥에서 [승인] → 재인증(가상 인증기) → '승인됨' | `tools/web-checks/console-commands/notices-actual.spec.mjs`, Playwright(Chromium) | 예 |
| `F-03-5 T17 ② OPS-410 콘솔에서 낸 명령 7이 대기 공지 칸에 승인 문구로 서고 공지 내리기로 지워진다` | `/commands` '그 밖의 명령' 카드에서 ①의 템플릿을 고르고 사유 → 접수 → 카드가 ack 받음(ACKED) 상태. `/stage/stores?event=E`의 `queueNotice.banner` = ko 문구, `bannerCmd` = 명령 ID. 되돌리기 뒤 칸 없음 | 같은 파일 | 예 |
| `F-03-5 T17 ③ C-T29 판매 승인 전 공연은 422, 대체 텍스트 없음은 400, 같은 판 동시 저장은 412, viewer는 403이다` | `stageCoreSeed()`의 공연·이미지로 operator가 첫 구성을 저장해 둔 뒤: 미승인 공연 배너 PUT → 422(화면은 우리 글). 빈 대체 텍스트는 화면 [홈에 게시하기]가 막히고 직접 PUT은 400 `invalid-body`(감독에게 3). operator·commander가 같은 판으로 거의 동시에 저장 → 200 하나·412 하나, 412 쪽 화면은 '다른 운영자가 먼저 저장했습니다…'와 [새로 읽기]. viewer 화면에 게시 단추 0, 직접 PUT 403. 거절된 저장 뒤 `GET` 판은 그대로 | 같은 파일 | 예 |
| `F-03-5 T17 ④ C-T29 정상 게시는 감사 기록에 사유와 전후 차이를 남긴다` | 화면에서 배너 제목·부제를 바꾸고 사유 R로 게시 → 200. ops DB `audit_chain`에 새 `HOME_LAYOUT_PUBLISHED` 한 건, 그 기록의 `reason` = R, `before`와 `after`가 다르고 `after`에 새 제목이 있다(무대 PostgreSQL을 `/stage/status`의 컨테이너로 읽는다) | 같은 파일 | 예 |
| `F-03-5 T17 ⑤ C-T29 게시 뒤 홈 피드가 캐시 수명 안에 바뀌고 웹 캐시 무효화 요청이 한 번 간다` | 게시 전 `stageWebCache({ reset: true })`. 게시 뒤 `stageHome()`의 배너에 새 제목, `cacheControl`의 `max-age` ≤ 30(그 값이 캐시 수명). `stageWebCache()` 기록에 `POST /internal/v1/home-cache` 한 건, `tokenOk` 참 | 같은 파일 | 예 |
| `F-03-5 T17 ⑥ OPS-420 실제 자료로 공지 화면이 360·768·1024·1440에서 1·2·3·3열이고 휴대폰은 안내 카드만 보인다` | `[data-home-grid]`의 열 수가 폭마다 1·2·3·3. 360에서 `[data-phone-scope]` 1개와 d5 §3.9 안내 글, [새 템플릿 작성]·[보내기]·[홈에 게시하기]·[승인] 0개, 세 탭 모두. 폭마다 문서 너비 ≤ 창 너비, CSP·Trusted Types 위반 0. 폭마다 갈무리를 `docs/review/browser-check/F-03-5/`에 남긴다 | 같은 파일(Chromium·Firefox) | 예 |
| `F-03-5 T17 ⑦ OPS-410 실제 서버로 파트너 긴급 공지를 보내면 발송 이력에 말머리·제목·채널이 보인다` | 대상 전체·말머리 [발생]·채널 콘솔 팝업으로 [보내기] → 202 → 이력 표 첫 줄에 `[발생] …`·채널·보낸 사람 | 같은 파일 | 예 |

- **장부**: 범위 11항목은 이미 자동 시험 11이다. T17 ③④⑤가 C-T29 이름을 더한다. 명령 7 시험(T19~T22)은 범위 ID가 아니라 단계 ID(OPS-410)를 단다(control-tower에 명령 7 전용 판정 ID가 없다). ASVS 꼬리표는 달지 않는다(catalog-review 영역 밖이라 장부 셈을 흔들지 않게).
- **기존 시험은 고치지 않는다**: RV-01 ①②(`f021-review-repro.test.ts`), NOT-01~05, HL-01~09, F021-VER, F-03-5 T1~T18 모두 그대로 통과해야 한다.
- **자주 놓친 결함(시험·구현 지시문에 넣는다)**: ① 기본 조립에서 템플릿 모듈과 명령 모듈이 서로 다른 메모리 저장소를 쓰는 결함(T19 ①이 저장소를 넘기지 않는 까닭). ② 접수만 되고 보내기가 FAILED인 결함(T19 ②·T20). ③ 바라는 상태에 `templateId` 같은 다른 키가 섞여 받는 쪽이 거절하는 결함(키가 `banner` 하나인지). ④ 고정하지 않고 보낼 때마다 템플릿을 다시 읽어 재시도 글이 바뀌는 결함. ⑤ 요청이 보낸 `params.banner`가 그대로 실리는 결함(T19 ④). ⑥ 거절된 저장 뒤 판이 오르는 결함(T17 ③).

### 6. 정할 것과 추천(ADR 0424 추천 내용)

1. **대기 화면에 싣는 글(결정 1, 감독에게 1)**: 추천 (가). 적용은 `{"banner": <승인 템플릿 ko 문구>}`, 되돌림·만료는 `{"banner": null}`. ADR-0365 결정 2의 '보류'를 푼다. 남는 한계: 영어·일본어·중국어 이용자도 한국어 공지를 본다(대기실 화면 전체가 지금 한국어뿐이다).
2. **언제 글을 정하나(결정 2)**: 추천 '접수 때 고정'. 접수(prepare)에서 승인된 판의 ko 문구를 읽어 `params.banner`에 넣는다. 재시도·다시 보내기는 같은 글이라 같은 판을 다시 보내면 같은 결과(ADR-0365의 멱등)를 지키고, 명령 원장에 무엇을 띄웠는지 남는다. 마이그레이션이 없다. 대안 '보낼 때마다 템플릿을 읽기'는 고친 템플릿이 걸린 공지를 바꾸거나 보내기를 실패시킨다.
3. **요청의 `params.banner`(결정 2 덧붙임)**: 422 `invalid-command` detail `banner`. 명령 7 params를 통째로 닫는 일(ADR-0340 결정 9처럼 모르는 칸 모두 422)은 openapi 설명을 고쳐야 해 이 묶음에서 하지 않는다.
4. **줄바꿈·상한(결정 2 덧붙임)**: 탭·줄바꿈·CR 묶음은 공백 하나로 바꾼다(대기 화면 공지는 한 줄, 받는 쪽은 제어 문자를 받지 않는다). 500 코드 포인트를 넘으면 접수에서 422로 막는다(보내기 FAILED보다 앞에서 막는다).
5. **지금 걸린 템플릿 고치기(결정 4, 감독에게 2)**: 추천 넣음. 판정은 명령 원장 상태(§4.1 다섯)다. FAILED는 넣지 않는다(실패한 명령이 템플릿을 영영 잠그지 않게. 걸린 글은 고정본이라 템플릿을 고쳐도 바뀌지 않는다).
6. **어댑터 자리(결정 5)**: 두 어댑터 모두 `notice-templates/adapters`에 두고 명령 모듈의 타입만 가져온다(`event-cancellations`의 `StoreCancelledEventGuard`와 같은 방향, 모듈 사이 순환 없음). 조립은 AppModule이 한다(`commandExtras`로 열지 않는다).
7. **실제 서버 무대(T2)**: 추천 `console-commands` 무대 확장(core는 선택 켜기). F-03-7 T2가 같은 무대로 T2를 끝낸 선례가 있고, 로컬 kind보다 Docker를 짧게 쥔다. kind는 감독에게 9의 대안이다.
8. **홈 피드 캐시 무효화 확인 방법**: 무대 기록기(웹 내부 끝점 자리)와 core `GET /v1/home`으로 본다. 실제 Next 캐시 재검증 처리기는 `apps/web`의 HOT-305 시험이 보고, CDN·Next ISR은 미실행 T4다.
9. **결과 문서 자리**: `docs/review/browser-check/F-03-5/` 폴더(F-03-7 선례). T17·C-T29는 `actual-server.md`, OPS-420은 `phone-tablet.md`(둘 다 예정).
10. **C-T29 대체 텍스트 400(감독에게 3)**: 추천 정본 문구 고침.

### 7. 정본에 쓸 자리

| 자리 | 쓰는 것 | 누가 |
| --- | --- | --- |
| ADR 0424(새 파일) | §6의 1~6(결정 1·2·4·5와 남는 한계, 대안) | 구현 커밋(추천, 감독에게 4) |
| `docs/adr/0365-apply-control-dispatch-version-ledger-receiver-fields-settings-apply-check.md` 상태 줄 | "결정 2 바꿈의 보류는 ADR 0424가 정했다" 가리킴 한 줄 | 구현 커밋(추천) |
| `docs/data.md` `q:{event:E}:notice` 행 | '대기실 공지 템플릿과 표시 범위' → 공지 칸에는 승인 템플릿 ko 문구를 싣는다는 한 구절(ADR 0424) | 구현 커밋(추천) |
| `docs/features/control-tower.md` C-T29 | 대체 텍스트 없음 = 400 invalid-body(감독에게 3이 고침일 때) | 감독 결정 |
| `tools/web-checks/console-commands/README.md` | 새 환경 값 셋·`console-notices-actual`·core 켜기 한계 | 구현 |
| `docs/BUILD_ORDER.md` OPS-410·OPS-420·F-03-5 행, `docs/PROGRESS.md` | 체크·상태·근거(감독에게 5 확인 뒤) | 기록(감독) |

### 8. 게이트(B 등급, 막는 게이트)

구현 담당이 돌려 결과를 보고하고, 검증 담당이 다시 돌린다. `pnpm-native.exe`가 막히면 패키지별 `tsc -b`로 대신한다.

1. 빌드: `pnpm exec turbo run build --filter=@peaket/ops-svc^... --filter=@peaket/queue-svc^... --filter=@peaket/core-svc... --filter=@peaket/identity-svc... --filter=@peaket/bundle...`, 이어 `pnpm --filter @peaket/ops-svc build`.
2. ops-svc: `pnpm --filter @peaket/ops-svc typecheck`, `pnpm --filter @peaket/ops-svc test`(전체 단위. T19·T21과 RV-01·NOT·HL·F021 회귀).
3. ops-svc 통합(Docker 잠금 한 번): `pnpm --filter @peaket/ops-svc test:integration test-int/f035-lobby-banner.int.test.ts test-int/f021-e2e-control.int.test.ts test-int/commands-http.int.test.ts`.
4. 콘솔: `pnpm --filter @peaket/console-host typecheck`, `pnpm --filter @peaket/console-host test`(T22와 T1~T18 회귀), `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`.
5. 린트: `pnpm lint`(층 의존 방향: 템플릿 어댑터가 명령 모듈 `index.ts`로만 가져오는지).
6. 화면(Docker 잠금 한 번, `tools/web-checks`에서): `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console pnpm run console-notices-actual`(T17 ①~⑦), 같은 잠금 안에서 회귀 `pnpm run console-commands`(core 끔, T13~T16).
7. 화면(Docker 없음): `PEAKET_OPS_API_ORIGIN=http://127.0.0.1:4134`로 콘솔을 다시 빌드한 뒤 `pnpm run console-notices`(T16 4/4). 6과 빌드 값이 달라 차례를 지킨다(F-03-5 구현 메모 ②).
8. 계약 확인(바꾸지 않았음을 본다): `pnpm --filter @peaket/contracts gen:check`.
9. 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0), `node tools/ci/ledger.mjs --batch F-03-5 --require`(11항목, 미검증 0).
10. 감독(합치기 전): `node tools/ci/roles-check.mjs`.
- 감독에게 1이 (나)면 queue-svc `typecheck`·`test`·`test:integration test-int/f021-queue-notice-control.int.test.ts`, `pnpm --filter @peaket/contracts gen`·`pnpm --filter @peaket/api-client gen`과 `pnpm --filter @peaket/api-client test`, 대기실 화면 시험을 더한다.

### 9. 브라우저 확인

- **자동**: T17 ⑥(Chromium·Firefox)이 360·768·1024·1440 폭의 열 수·안내 카드·편집 단추 0·가로 스크롤 0·보안 정책 위반 0을 보고 갈무리를 남긴다.
- **사람 눈 확인(검증 담당)**: 같은 무대(`PEAKET_CONSOLE_STAGE_CORE=1`)를 띄우고 `http://localhost:4281/stage/login?account=operator&next=/notices?tab=home`으로 들어가 내장 브라우저나 연결된 Chrome에서 본다(`.claude/skills/peaket-browser-check` 절차). 폭 바꾸기가 안 되는 도구면 T17 ⑥ 갈무리로 대신하고 그 까닭을 적는다. 비밀번호·TOTP는 대화에 옮기지 않는다(무대 자동 로그인 길).
  - 홈 구성: 배너 제목·부제 입력 → 미리보기 → 사유 → 게시 → 홈 피드(`/stage/home`)에 반영.
  - 템플릿: 승인한 템플릿이 명령 7 카드 목록에 뜨고, 검토 중 템플릿은 뜨지 않는다(control-tower §16 F-03-5 운영 확인 줄).
  - 360·768·1024에서 1·2·3열, 360의 안내 카드와 [링크 복사].
- **결과 문서**: `docs/review/browser-check/F-03-5/actual-server.md`(T17·C-T29·명령 7, 예정), `docs/review/browser-check/F-03-5/phone-tablet.md`(OPS-420, 예정). 무대 구성(어느 서버가 실제이고 무엇이 기록기인지)과 미실행 T4(CDN·Next ISR·운영 배포)를 함께 적는다.

## 실패 확인

(시험 담당이 채운다. 기준 트리 `886d14415`에 새 시험 파일만 더해 돌린 명령·수·까닭을 적는다.)

기준 트리에서 실패로 봐야 하는 것:

- **T19 ①~⑥**: 명령 7 만들기·미리보기가 422 `invalid-command` detail `templateId`라서 실패한다(결함 ①). ④는 detail이 `banner`가 아니라 `templateId`라서 실패한다. ⑥은 접수가 422라서 실패한다. 어느 것도 처음부터 통과하면 안 된다(③은 첫 단계의 201에서 실패해야 한다).
- **T20 ①②**: 같은 422로 실패한다(Docker 필요. 잠금을 잡고 돌린 뒤 컨테이너를 지운다).
- **T21 ①②**: 명령 7 만들기 단계의 422로 실패한다(감독에게 2가 넣기일 때만 쓴다).
- **T22 ①~③**: `isCoreOpsPath`가 없어 가져오기·호출에서 실패한다. ③의 '없으면 ops로' 갈래가 처음부터 통과하면 그 사실을 적는다(지금 동작을 지키는 회귀 몫).
- **T17**: 기준 트리 무대는 `docker-2` 자리 검사에서 서지 않으므로 실행하지 않는다(감독에게 7). 시험 담당은 문법·가져오기 확인(`node --check`)과 `--list`로 시험 이름만 확인해 적는다.
- **기존 시험**: RV-01 ①②·NOT-01~05·HL-01~09가 기준 트리에서 통과하는지 함께 적는다(구현 뒤에도 통과해야 하는 회귀).

### 결과(2026-12-04, 시험 담당 `claude-console-F-03-5-test`)

기준 트리 `38ede3934`(`886d14415` 위에 이 계획 커밋 둘만 있어 제품 코드는 같다)에 새 시험 파일만 더해 돌렸다.

| 시험 | 명령 | 결과 | 대표 실패 까닭 |
| --- | --- | --- | --- |
| T19 ①~⑦, T21 ①② | `pnpm --filter @peaket/ops-svc test test/f035-lobby-banner.test.ts` | 9 실패 / 9 | ① 미리보기가 `422 invalid-command detail templateId`(200 기대). ②③⑤⑥⑦·T21 ①② 명령 7 만들기가 `422 invalid-command detail templateId`(201 기대). ④ detail이 `templateId`(기대 `banner`). 모두 템플릿 만들기 201·승인 200을 지난 뒤 결함 자리 ①(조립)에서 멈춘다 |
| 타입 검사 | `pnpm --filter @peaket/ops-svc typecheck`(test·test-int 포함) | 통과 | 새 시험은 지금 있는 공개 이름만 쓴다 |
| T22 ①~③ | `apps/console-host`에서 `node --test scripts/ops-proxy.test.mjs` | 3 실패 / 3 | ①② `TypeError: proxy.isCoreOpsPath is not a function`(②는 라우트 원천 읽기 전제 단언 — 규칙 12개, core-svc 규칙 둘 — 을 지난 뒤 멈춘다). ③ `Missing expected exception: http://10.0.0.5:3000을(를) 받으면 안 된다`. ③ 앞부분 'core 주소가 없으면 ops로'는 기준 트리에서 통과했다(지금 동작을 지키는 회귀 몫) |
| T20 ①② | — | **미실행(잠금 대기)** | 08:29부터 `lock.sh take docker wave-console-F-03-5-test`로 3분마다 줄을 지켰으나 주인 `lane1-CIFIX-2-2026-12-04`(07:16부터)가 놓지 않아 30분 넘게 3~4번째였다(09:02 줄에서 빠짐, 컨테이너는 띄우지 않음). 타입 검사는 위에서 통과. 기대 실패 까닭은 T19와 같은 422이고, 구현 담당이 게이트 3에서 처음 돌린다 |
| T17 ①~⑦ | `node --check`(spec·config·stage-client), `tools/web-checks`에서 `corepack pnpm exec playwright test -c playwright.console-notices-actual.config.mjs --list` | 문법 통과, 목록 7개(chromium) | 계획대로 무대를 세우지 않았다(감독에게 7) |
| 기존 회귀 | `pnpm --filter @peaket/ops-svc test test/f021-review-repro.test.ts test/notice-templates.http.test.ts test/home-layout.http.test.ts` | 19 통과 / 19 | RV-01 ①②·RV-04 ②·RV-06 ①②·NOT-01~05·HL-01~09 |

`pnpm exec eslint apps/console-host/scripts/ops-proxy.test.mjs`는 오류 0이다(ops-svc 시험 파일은 뿌리 린트 범위 밖).

### 계획과 다른 점

1. **T19 ⑦을 더했다**: §5 '자주 놓친 결함 ④'(재시도 때 템플릿을 다시 읽음)를 맡는 시험이 표에 없어 `F-03-5 T19 ⑦ OPS-410 실패한 명령 7을 다시 보내면 템플릿을 고쳐 다시 승인한 뒤에도 접수 때 고정한 글을 보낸다`를 썼다. 받는 쪽이 ack하지 않아 FAILED(`ack-timeout:queue-svc`) → 템플릿 고침(FAILED는 걸린 상태가 아니라 200, §4.1) → 다시 승인 → `POST /v1/ops/commands/{id}/retries` → 보낸 바라는 상태가 모두 처음 글이다.
2. **T19 ⑥ 상한 경계는 저장소 포트로 넣는다**: REST 템플릿 문구는 계약 `NoticeTemplateTextsInput` maxLength 120(생성된 Zod가 UTF-16 길이로 센다)이라 500 코드 포인트를 넘는 승인 문구를 REST로 만들 수 없다. ⑥만 `noticeTemplates.store`로 `MemoryNoticeTemplateStore`를 넘기고(§4.2 '넘긴 저장소를 두 모듈이 함께 쓴다') 승인된 행 둘(정확히 500·501 코드 포인트, 글자 100·101자, NFC 불변)을 `insert`로 넣는다. 500은 201이고 글 그대로, 501은 접수·미리보기 모두 422 detail `templateId`. 앞부분(줄바꿈·탭 문구)은 REST로 만든다.
3. **T19·T21에서 조금 더 본다**: ① 미리보기의 `approvalMode: ONE`·`reauthRequired: false`(control-tower §3 7행 1인), ② 받는 쪽이 queue-svc 하나뿐이고 되돌림 판이 적용 판보다 크다(같은 판은 받는 쪽이 같은 결과로 본다), ③ 고친 뒤에도 먼저 접수한 명령의 `params.banner`가 그대로다, T21 ② '다른 템플릿은 고칠 수 있다'를 공지가 걸려 있는 동안 본다.
4. **T22 core 경로에 `/v1/ops/promoters`를 더했다**: gw-ops 라우트 원천의 `ops-promoters` 규칙(backendRefs core-svc)이 §4.4 목록 여덟에서 빠졌다. §4.4 정의('core-svc인 규칙의 PathPrefix 전부')를 따랐고 T22 ②가 원천과 견주므로 여덟만 넣으면 ②가 실패한다. T22 ①은 미들웨어로 core 경로는 core 상류로, 나머지는 ops 상류로 가고 둘 다 같은 신원 머리를 싣는지(바깥에서 온 신원 머리는 지움)도 가짜 상류 HTTP 서버 둘로 본다. 이 작업 공간에 YAML 패키지가 없어 라우트 원천을 고정 들여쓰기로 읽고, 읽은 것이 비면 전제 단언으로 멈춘다.
5. **T17 Firefox는 시험 안에서 띄운다**: 설정 프로젝트는 Chromium 하나다. ⑥만 `lib/firefox.mjs`(`firefoxUse`) 설정으로 Firefox를 따로 띄워 operator로 실제 로그인해 본다. 프로젝트를 시험 이름 grep으로 나누면 0개 실행으로 통과하는 길이 생기기 때문이다(TA-P11). 이 PC에서는 `PEAKET_FIREFOX=system`이 필요할 수 있다.
6. **T17 ③ '거절된 저장 뒤 판 그대로'는 400·403·412에만 단언한다**: 422는 core 게시가 거절하는데, 기존 HL-06이 "로컬 저장은 게시보다 먼저다. 판은 올라가지만 core에는 반영되지 않는다"를 고정해 §5 '기존 시험은 고치지 않는다'와 결함 ⑥이 어긋난다. 그래서 422 뒤에는 원본 홈 피드(`stageHome`)에 승인 전 공연이 서지 않는지를 보고, 승인된 구성으로 다시 저장한 판을 기준으로 이어 간다. 감독 결정이 필요하다(HL-06을 두면 core가 거절한 구성이 ops GET에 남는다).
7. **T17 ⑦ 보낸 사람은 목록 API로 본다**: 발송 이력 표에는 보낸 사람 칸이 없다(말머리·제목·채널·보낸 시각·받는 파트너). 표 첫 줄은 `[발생]`·제목·`콘솔 팝업`·보낸 시각 꼴을, 보낸 사람은 `GET /v1/ops/partner-notices` 첫 항목의 `sentBy`(operator 계정 ID·역할)를 본다.
8. **T17 ③ 422 화면의 '우리 글'**: 정본 frontend §4.1(서버 title·detail을 그대로 보이지 않음)로 읽어 경고에 '게시하지 못했습니다'가 있고 서버 title과 공연 ID(detail)가 없는지를 본다. 412 쪽은 '다른 운영자가 먼저 저장했습니다'와 [새로 읽기]다.
9. **T17 ⑤**: 첫 구성의 무효화 요청이 닿은 뒤에 기록을 비운다(늦게 닿아 셈에 섞이지 않게). 게시 뒤 홈 피드는 `max-age`(≤30)초 안에 새 제목, 무효화 요청은 정확히 1건·`tokenOk` 참이다.
10. **T17 ② 공지 내리기 단추**: 지금 화면 이름은 '되돌리기'(정본 control-tower §3 7행은 '공지 즉시 내리기')라 둘 다 받는다.
11. **T17 ③ 대체 텍스트(감독 결정 3 고침 반영, 2026-12-04 `claude-console-F-03-5-test`)**: 직접 PUT을 둘로 나눴다. 빈 값 `alt: ''`는 `[400, 'about:blank']`(계약 최소 1자를 요청 검사가 먼저 거절, guidelines '요청 검사 실패'), 공백뿐인 `alt: '   '`는 `[400, 'invalid-body']`(도메인이 다듬은 뒤 거절)이고, 두 번 뒤 모두 판 그대로다. 화면 막힘 단언과 다른 시험은 그대로이고, 확인은 `node --check`만 했다.

**참고(T17이 드러낼 것으로 보이는 어긋남)**: 콘솔이 If-Match를 따옴표 없이 보낸다(`ifMatchOf` → `7`). 계약 IfMatch와 ops-svc `parseIfMatch`는 따옴표로 감싼 판(`"7"`)만 받아 실제 서버에서 템플릿 승인·고치기·홈 구성 게시가 428일 것이다(T17 ①·③·④·⑤). `apps/console-host/src/**` 고침 몫이다(§3).

**리뷰 반영(TR-01, 2026-12-04 `claude-console-F-03-5-test`)**: 앞 차례 시험 다섯 곳이 따옴표 없는 If-Match를 정답으로 못 박았던 것을, 계약 openapi `IfMatch`와 서버 `parseIfMatch`대로 큰따옴표로 감싼 강한 ETag를 기대하게 고쳤다. 고친 곳은 `apps/console-host/src/pages/notices/model/home-layout.test.mjs`(`ifMatchOf(7)` → `'"7"'`), `notice-actions.test.mjs`(승인·고치기 `'"3"'`, 게시 `'"7"'`), `tools/web-checks/console-notices/notices.spec.mjs`(`'"7"'`)이고 시험 이름은 그대로다. 기준 트리(`b732ba064`)의 `apps/console-host`에서 `node --test src/pages/notices/model/home-layout.test.mjs src/pages/notices/model/notice-actions.test.mjs`를 돌리면 17개 가운데 4개가 실패하고 13개는 통과한다. 실패 넷(T2 상태·If-Match, T7 승인, T8 저장, T2 게시)은 모두 `actual: '7'`·`'3'`, `expected: '"7"'`·`'"3"'`로, 구현 전 화면이 따옴표 없는 값을 보내기 때문이다. `console-notices`(가짜 API Playwright)는 `node --check`만 통과를 확인했고 돌리지 않았다.

**시험 이의 반영(T17 ②③⑥, 2026-12-04 `claude-console-F-03-5-test`)**: 구현 담당의 첫 실제 무대 실행(`76f95d7a3`, `docs/review/browser-check/F-03-5/`)에서 나온 이의 셋을 `tools/web-checks/console-commands/notices-actual.spec.mjs`에서 고쳤다. 시험 이름은 그대로다. ② 명령 선택을 `getByRole('combobox', { name: '명령', exact: true })`로 바꿨다. 화면이 `<label><span>명령</span><select>`라 `getByLabel`이 선택지 글까지 견주어 못 찾았고, 접근성 이름은 정확히 '명령'이다. ③ 정본(d5 §7.16 "공연을 고르는 목록에는 판매 승인된 공연만 보인다", C-T29)대로 화면은 승인 전 공연을 보내기 전에 막는 것이 맞다. 그래서 422는 API 단계(직접 PUT, 이미 통과)로만 보고, 화면 단계는 배너 칸 <노출 안 됨>·[홈에 게시하기] `aria-disabled`·초점 뒤 Enter를 눌러도 PUT 0·판 그대로를 본다. 화면 단계는 승인된 구성으로 다시 저장한 **뒤**로 옮겼다. 구현 담당이 본 막힘은 앞 API 422가 남긴 거절 구성(HL-06, ops GET이 그 구성을 돌려준다)을 불러와서 생긴 것이다. 깨끗한 구성에서 공연 ID 칸만 고치면 지금 화면은 상태를 다시 계산하지 않아(`HomeLayoutPanel`의 `setBanner`는 공연 ID만 바꿈) PUT을 보낼 것으로 보인다. 이 단계는 지금 화면에서 실패할 것이고 화면 몫이다(공연 ID를 고칠 때 판매 승인 목록으로 다시 판정하거나 고르기 목록으로 바꾸기). ⑥은 시험 쪽 원인이었다. Playwright 1.64.1은 WebDriver BiDi(정식 Firefox)와 WebKit에서 갈무리 전에 `<style>body {}</style>`을 head에 잠깐 넣는다(`screenshotter`의 `shouldToggleStyleSheetToSyncAnimations`, Chromium은 false이고 끄는 옵션이 없다). 이것이 화면 CSP `style-src-elem`에 막혀 위반으로 잡혔다. 그래서 위반을 센 뒤에 갈무리를 찍게 순서를 바꿨다(다음 탭으로 옮기면 모은 위반은 새로 시작한다). 확인은 `node --check`와 `playwright test -c playwright.console-notices-actual.config.mjs --list`(7개)이고, Docker 무대는 돌리지 않았다. ⑤ 실패(내부 proto `HomeBanner`에 title·subtitle 없음)는 제품 결함이라 시험을 바꾸지 않았다.

## 구현 메모

(구현 담당 `claude-console-F-03-5-impl`, 2026-12-04)

1. **ops-svc**: §4.2 이름 그대로다. `LobbyBannerTemplates.approvedBanner`(옛 `approved()`는 지웠다), `control-kinds.ts`의 `LOBBY_BANNER_MAX_CODE_POINTS`·`lobbyBannerTextOf`(탭·줄바꿈·CR 묶음 → 공백 하나, 앞뒤 공백 지움, NFC, 1~500 코드 포인트, 다른 제어·양방향 제어 문자가 남으면 `undefined` — 받는 쪽 `queue-notice.ts`가 거절할 글을 접수에서 막는다). 적용(APPLY)은 `params.banner`가 `lobbyBannerTextOf`를 지난 그대로일 때만 `{"banner": 글}`이고, 없거나 꼴이 틀리면 `invalid('banner')`다(RV-01 ② 그대로 통과). 접수(`create-command.ts`의 `#fixLobbyBanner`)는 `banner` 키 검사 → 템플릿 ID 꼴 → 승인 판 찾기 → 글 바꾸기 차례다. 어댑터 둘은 `notice-templates/adapters`에 두고 명령 모듈은 `import type`으로만 가져온다(실행 때 모듈 순환 없음). DB 마이그레이션은 없다.
2. **콘솔**(템플릿 표 고침은 6 ①): `isCoreOpsPath`의 목록은 gw-ops 라우트 원천의 core-svc 규칙 아홉(`/v1/ops/promoters` 포함, TR-04)을 `ops-proxy.mjs`에 적었다(기존 공개 경로 목록과 같은 방식. 원천과 어긋나면 T22 ②가 실패한다). `{eventId}`는 한 마디와 맞는다. `ifMatchOf`만 큰따옴표로 감쌌다. `notice-actions.ts`의 세 호출(승인·고치기·게시)은 모두 이 함수를 부르므로 따로 고치지 않았다. `preview-server.mjs`는 환경 값을 통째로 넘겨 고칠 것이 없었다.
3. **무대(`stage.mjs`)**: Docker 자리 기본은 감독 결정 7대로 `docker`다(계획 §4.5의 '기본 docker-2·gate-F-03-4'와 다르다). `PEAKET_STAGE_DOCKER_OWNER`는 기본이 없고 없으면 멈춘다. core 켜기는 core DB·마이그레이션·역할 로그인 다섯(슈퍼유저 연결이면 core-svc가 시작하지 않는다)·웹 캐시 기록기(실제 처리기처럼 405·401·204)·core-svc 순서이고, ops-svc에는 core와 같은 `PEAKET_INTERNAL_TOKEN`을 준다(F-03-7-close §4.2가 기대하는 값, ops 재시작 때도 같다). `/stage/core/seed`는 공연장·판매 승인 공연(오픈 전 회차 하나)·승인 전 공연·HOME_BANNER 이미지 작업을 슈퍼유저 SQL로 넣고, 검색 문서는 원천 함수(`search_document_source_at`)로 계산해 `search_version`을 올린 판으로 넣는다(앱 동기화와 같은 꼴. 넣은 뒤 행이 없으면 던진다).
4. **문서**: C-T29 문구(감독 결정 3), ADR-0424(결정·대안·남는 한계 셋과 `lastUsedAt`), `docs/data.md` `q:{event:E}:notice` 한 구절, ADR-0365 상태 줄 가리킴. `docs/adr/`에는 색인 파일이 없어 더하지 않았다.
5. **고치지 않은 시험 쪽 파일의 낡은 글**: `tools/web-checks/playwright.console-commands.config.mjs` 3행 주석과 `console-commands/audit-compliance.spec.mjs` 4행 주석이 아직 'docker-2'를 말한다(시험 담당 파일이라 두었다).
6. **T17이 드러낸 것**(결과 문서 `docs/review/browser-check/F-03-5/actual-server.md`·`phone-tablet.md`): ① 화면 결함 하나를 고쳤다 — 360px 템플릿 탭에서 표 머리글의 `.sr-only` '작업'이 표 틀 밖에 놓여 문서 폭 413(`TemplateTable.tsx` 표 틀에 `position: relative`). ② 제품 계약 결함 하나는 범위 밖이라 두었다 — 내부 proto `peaket.core.v1.HomeBanner`(PublishHomeLayout)에 `title`·`subtitle`이 없어 홈 배너 제목·부제가 core에 가지 않는다(T17 ⑤ 실패). ③ 시험 이의 셋: T17 ② `getByLabel('명령', { exact: true })`(라벨이 select를 감싸 못 찾음), T17 ③ 화면 단계(화면이 승인 전 공연을 보내기 전에 막아 PUT 없음), T17 ⑥ Firefox 360 홈 탭 CSP `style-src-elem` 1건(갈무리 때만, Chromium 0).
7. **2차(같은 날 11시대, 리뷰 TR-07·T17 ⑤)**: ① TR-07 — `HomeLayoutPanel`이 새 속성 `approval`(판매 승인 목록, `ConnectedPage`가 불러올 때 읽은 값)로 배너 공연 ID·테마 공연 목록을 고칠 때 그 줄을 다시 판정한다(`model/home-layout.ts`의 `homeItemStatus`, 불러올 때와 같은 판정). 승인 전이면 '노출 안 됨'(판매 승인된 공연이 아님)이라 `homeLayoutInputOf`가 null이고 게시가 막힌다. ② T17 ⑤ — proto `peaket.core.v1.HomeBanner`에 `title = 7`·`subtitle = 8`(새 번호, 하위 호환), `packages/contracts` 생성기로 다시 만듦(api-client는 proto를 쓰지 않아 바뀌지 않음), ops-svc `grpc-home-layout-publisher.ts`가 두 칸을 보내고 core-svc 응답 배너도 두 칸을 싣는다. core 받는 쪽은 이미 두 칸을 읽고 `home_banner.title`·`subtitle`(0058, 있는 칸)에 쓴다. core 마이그레이션은 없다. 저장소에 proto 하위 호환 검사 도구는 돌지 않는다(`docs/api/proto/buf.yaml`만 있고 CI·로컬에 buf가 없다). ③ Docker(12:54~13:08, Docker 다시 켠 뒤): T17 6/7(③만 실패 — 화면 단계·TR-07은 통과, 빈 대체 텍스트 직접 PUT이 플랫폼 요청 검사 `400 about:blank`라 시험 기대 `invalid-body`와 다름. guidelines 60행과 감독 결정 3이 엇갈려 감독 결정 필요), `console-commands` 5/5(1차 T16 실패는 환경 실패). ④ 1차에 실패한 ops-svc 통합 4건(commands-http GAT110, command-lifecycle AZ-T10, ops-command-audit 0000 마이그레이션·REFUND_FAILED)은 기준 트리 `886d14415`의 임시 작업 폴더에서도 같은 4건이 같은 줄에서 실패했다(4 실패·22 통과) → 기존 실패. 임시 작업 폴더 둘은 git에서 지웠으나 `D:/ticketpass-tmp-wave-console-base`·`-base2`에 빈 `node_modules` 폴더(각 1MB 남짓)가 남았다(안전 검사가 손 삭제를 막음).
8. **3차(14시대, 감독 결정 3 고침)**: 정본 C-T29의 대체 텍스트 400을 두 길(빈 값은 요청 검사 400, 문제 종류는 guidelines §2 '요청 검사 실패' / 공백만 있는 값은 400 `invalid-body`)로 고쳤다. 서비스는 고치지 않았다. 고정된 시험으로 T17 전체를 다시 돌려 **7/7 통과**(14:36~14:39, Chromium 156·Firefox 160), 갈무리 8장은 그 실행이 다시 찍었다.

## 리뷰

### 시험 리뷰(2026-12-04, claude-console-F-03-5-test-review)

**판정: 고칠 것 있음.** 높음 1건(Fix-By test). 나머지 단언은 정본과 맞고, 올바른 이유로 실패한다. 돌려 본 것: `pnpm --filter @peaket/ops-svc test test/f035-lobby-banner.test.ts` 9/9 실패(명령 7 만들기·미리보기 422 `invalid-command` detail `templateId`, T19 ④는 detail 기대 `banner`), `apps/console-host`의 `node --test scripts/ops-proxy.test.mjs` 3/3 실패(①② `isCoreOpsPath is not a function`, ③ 루프백 밖 core 주소를 던지지 않음). T20·T17은 Docker가 필요해 코드와 정본만 읽었다.

| ID | 심각도 | 자리(파일:줄) | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-01 | 높음(통과 기준) | `apps/console-host/src/pages/notices/model/home-layout.test.mjs:115`(`ifMatchOf(7)` 기대 `'7'`), `notice-actions.test.mjs:77`·`:141`(`'3'`)·`:178`(`'7'`), `tools/web-checks/console-notices/notices.spec.mjs:111`(`'7'`) | 콘솔 If-Match 따옴표 결함은 구현 몫이고 T17 ①·③~⑤가 제대로 잡는다. 서버 `parseIfMatch`는 `"7"`·`W/"7"`만 받고(`home-layout/domain/home-layout.ts:256`, `admin-account.ts:83`), openapi `IfMatch`(620행)도 큰따옴표로 감싼 강한 ETag를 요구한다. 그런데 앞 차례 시험 다섯 곳이 따옴표 없는 값을 정답으로 못 박아, 구현이 `ifMatchOf`·`notice-actions.ts` 세 호출을 고치면 깨진다. 시험 담당이 다섯 단언을 `'"7"'`·`'"3"'`로 고쳐 다시 고정한다(권고 (a)). 호출부에서만 감싸는 (b)는 틀린 값을 정답으로 남겨 권하지 않는다 | test |
| TR-02 | 참고 | `services/ops-svc/test/f035-lobby-banner.test.ts:198` | `sent.map(s => s.service)`를 `['queue-svc']`로 못 박는 것은 명령 7의 purchase-svc 절반이 빠진 지금 상태다. 감독 결정 5(꼬리 밖 남음)와 맞다. purchase-svc 몫을 넣는 묶음이 이 줄을 고친다 | 해당 없음 |
| TR-03 | 참고 | `tools/web-checks/console-commands/notices-actual.spec.mjs` T17 ⑤ `expect.poll(...).toBe(1)` | 무효화 호출이 정확히 한 번인지를 poll로 보므로 뒤늦은 두 번째 호출은 못 잡는다. 흔들림이 아니라 약점이다 | 참고 |
| TR-04 | 참고 | 계획 §4.4·§5 T22 | `/v1/ops/promoters`가 core 목록에 드는 것은 gw-ops 라우트 원천과 맞다(`deploy/gateways/routes/gw-ops.yaml` 327~345행 `ops-promoters`, backendRefs `core-svc`). 계획의 "여덟"은 아홉으로 읽는다 | 참고 |
| TR-05 | 참고 | T19 | 한 번도 승인되지 않은 초안만 따로 보는 시험은 없지만 ③이 '상태를 안 보고 읽기'를 잡는다 | 참고 |
| TR-06 | 참고 | 계획 §5 '자주 놓친 결함 ⑥', T17 ③ | 시험은 맞다. ③은 '판 그대로'를 400·403·412에만 걸고 422(core 거절) 뒤에는 홈 피드에 승인 전 공연이 서지 않는지만 본다. 계획 문장이 시험보다 넓다 | 참고 |

판정 항목별 점검: T19는 en 문구 싣기(②)·템플릿 ID 글 싣기·키 섞임(`toStrictEqual`)·승인 전 템플릿(③)·요청 `params.banner` 그대로 싣기(④)·재시도 때 다시 읽기(⑦)·상한 500/501과 제어 문자(⑥)를 잡고, 고정 대기·업무 로직 모킹이 없다(가짜는 제어 보내기·대상 찾기·재인증뿐, ⑥의 저장소 주입은 120자 REST 상한 때문이라 주석에 있다). T21은 409와 판 그대로, '공지 하나가 모든 템플릿을 막는' 틀린 구현도 잡는다. T20은 실제 queue-svc·Valkey의 `banner`·`bannerCmd`를 `until` 폴링으로 본다. T22는 core 경로 하나라도 빠지면 ①②에서 실패하고 경계(`productionsx`·`searches`·`events/E`)와 신원 머리 덮어쓰기도 본다. T17의 무대 끝점은 계획 §4.5대로 구현 몫이고, 감사 단언(④)은 `HOME_LAYOUT_PUBLISHED`·`payload.reason·before·after`와 맞는다.

**HL-06 판정**: HL-06(`home-layout.http.test.ts:229`, "core가 거절해도 로컬 판은 올라간다")을 그대로 두고 T17 ③도 고치지 않는다. 정본은 로컬 저장·감사가 먼저이고 core 반영이 뒤다(`docs/features/control-tower.md` 454행, `docs/data.md` 3311행). openapi `putOpsHomeLayout`(6342행)과 C-T29(control-tower 520행)는 422 뒤 ops 판을 되돌리라고 하지 않는다. T17 ③은 이 결정에 중립이다. core가 거절한 구성이 ops `GET`·감사 기록에 남는 것은 꼬리 밖 열린 항목으로 남기고, 계획 결함 ⑥ 문장을 "400·403·412 뒤 판 그대로"로 좁히기를 권한다.

시작 2026-12-04T09:06+09:00, 끝 2026-12-04T09:13+09:00.

### 시험 리뷰 다시 보기(2026-12-04, claude-console-F-03-5-test-review)

**판정: 통과 → 시험 고정.** TR-01 반영 커밋 `0a174bad5`를 확인했다. 다섯 단언이 `'"7"'`·`'"3"'`를 기대하고(`home-layout.test.mjs`의 `ifMatchOf(7)`, `notice-actions.test.mjs`의 승인·고치기 `'"3"'`·게시 `'"7"'`, `tools/web-checks/console-notices/notices.spec.mjs`), 바뀐 것은 그 다섯 줄과 설명 주석뿐이다. 실패 확인 절의 '리뷰 반영(TR-01)' 단락은 실제와 같다(`apps/console-host` 두 파일 17개 가운데 13 통과·4 실패, 실패 넷은 구현 전 `ifMatchOf`가 따옴표 없는 값을 내서 정상). 앞 리뷰의 TR-02~06·HL-06 판정은 그대로다. 시작 2026-12-04T09:14+09:00, 끝 2026-12-04T09:14+09:00.

### 시험 이의 반영 리뷰(2026-12-04, claude-console-F-03-5-test-review)

**판정: 통과 → 시험 고정.** 시험 쪽 고칠 것 없음. `e43245715`가 `notices-actual.spec.mjs` 세 군데를 바꿨다.

- ② `getByRole('combobox', {name:'명령', exact:true})`는 약해지지 않았다. 같은 모양(`MoreCommands.tsx` 203~207행의 감싼 label) 임시 HTML을 Chromium에서 돌리니 역할 이름 exact는 1개, 옛 `getByLabel` exact는 0개였다(임시 파일은 지움). 선택·사유·템플릿 흐름과 단언은 그대로다.
- ③ 정본(d5 §7.16 "공연을 고르는 목록에는 판매 승인된 공연만", C-T29)과 맞다. 422는 직접 PUT 단계가 계속 보고, 화면 단계는 '노출 안 됨'·게시 단추 `aria-disabled`·초점+Enter에도 PUT 0·판 그대로를 본다. '승인된 구성으로 다시 저장한 뒤'로 옮긴 것은 HL-06 때문에 타당하다. 지금 화면은 공연 ID를 고쳐도 다시 판정하지 않아(`HomeLayoutPanel.tsx` 221행) 이 단계가 실패하는 것이 맞고, 그것은 구현 몫이다(TR-07).
- ⑥ 폭·탭마다 위반 0을 단언한 뒤 갈무리를 찍으므로 갈무리 전 제품 위반은 여전히 센다. Playwright가 BiDi·WebKit 갈무리 때 넣는 `<style>`만 세지 않는다.

| ID | 심각도 | 자리 | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-07 | 참고 | `apps/console-host/src/pages/notices/ui/connected/HomeLayoutPanel.tsx:221`·`:308`, `model/home-layout.ts:168-169` | 공연 ID를 고칠 때 승인 목록으로 다시 판정하는 길이 없다(배너·테마 둘 다). 구현이 고치면 ③이 통과한다 | impl |

시작 2026-12-04T11:18+09:00, 끝 2026-12-04T11:19+09:00.

### 시험 고침 리뷰(결정 3 고침, 2026-12-04, claude-console-F-03-5-test-review)

**판정: 통과 → 시험 고정.** 대상은 `84d08a5ff`의 T17 ③ 대체 텍스트 대목 하나다. Docker가 필요한 시험이라 돌리지 않고 코드와 정본만 대조했다.

- 정본 일치: 빈 값 `alt: ''` → `[400, 'about:blank']`(`docs/api/guidelines.md` '요청 검사 실패', 계약 `alt` 최소 1자를 플랫폼 요청 검사가 먼저 거절, 실제 서버 관찰과 같음). 공백뿐 `alt: '   '` → `[400, 'invalid-body']`(`home-layout/domain/home-layout.ts` `text()`가 다듬은 뒤 길이 1 미만을 `INVALID_BODY`로 던짐). `problemType()`은 문제 종류 주소 앞머리만 지워 `about:blank`가 그대로 비교된다.
- 틀린 구현을 잡는다: 공백 값을 받아 저장하면 200이라 실패하고 판 단언도 실패한다. 두 값이 같은 type을 내거나 빈 값이 요청 검사를 건너뛰어 `invalid-body`가 되어도 실패한다. 화면 단추 `aria-disabled` 단언은 그대로다.
- 판 그대로 확인이 두 PUT 각각 바로 뒤에 있고, 뒤따르는 viewer·동시 저장 대목의 기준도 `v`로 유지된다. 파일 머리 정본 주석도 고침에 맞다.

| ID | 심각도 | 자리 | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-08 | 참고 | `notices-actual.spec.mjs` ③ 대체 텍스트 대목 | 빈 값의 `about:blank`는 플랫폼 요청 검사 응답이라 구현 쪽 변경은 필요 없다. 정본 C-T29 문구가 두 경우를 모두 적는지만 구현이 확인한다 | 없음(참고) |

시작 2026-12-04T13:14+09:00, 끝 2026-12-04T13:15+09:00.

## 검증

(검증 담당이 채운다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-5-plan | claude-opus-5-5 | 2026-12-04T07:42+09:00 | 2026-12-04T08:11+09:00 |
| test | claude-console-F-03-5-test | claude-opus-5-5 | 2026-12-04T08:11+09:00 | 2026-12-04T09:06+09:00 |
| review | claude-console-F-03-5-test-review | claude-sonnet-5-5 | 2026-12-04T09:06+09:00 | 2026-12-04T13:15+09:00 |
| impl | claude-console-F-03-5-impl | claude-opus-5-5 | 2026-12-04T09:15+09:00 | 2026-12-04T14:42+09:00 |
