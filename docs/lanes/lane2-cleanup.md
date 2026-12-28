# 갈래 2 — 구간 끝 정리 목록

- **2026-12-25 판정(R-1161)**: 2026-12-24 정리 묶음 다섯이 이 목록을 줄마다 판정했다. 근거로 든 파일이나 코드가 저장소에 있는 것만 줄 끝에 적었다(닫힘 42줄, 일부 닫힘 5줄). 결정이 필요한 줄 15개와 고치지 않은 줄 130개의 까닭은 `docs/review/plans/CLEANUP-{gate,money,ops,seat,web}-2026-12-24.md`의 '정리 목록 판정' 절에 있다. 보고가 고쳤다고 했지만 근거 파일을 적지 않은 15줄은 닫지 않았다. 보고의 줄 번호는 이 줄을 넣기 전 것이라 하나 작다.
- 2026-11-18 `docs/lanes/lane2.md`의 같은 이름 절에서 옮겼다(ADR-0283 결정 1). 갈래 2은 구간의 자기 단계를 다 끝낸 뒤, 그 밖에는 이 목록을 고칠 때만 읽는다.

- BAT-425 R-592 리뷰 중간: payment-svc 배상 송금 계약·가짜 어댑터는 있으나 ops-svc에서 부르는 클라이언트·경로가 없어 실제 배상 흐름에 닿지 않는다. 지급대행·정산 계좌·KYC가 정해질 때 ops 경로와 함께 잇는다(services/payment-svc/src/modules/compensation, services/ops-svc/src/modules/payouts) — **닫힘(2026-12-24, CLEANUP-money, R-1161)**: purchase-svc refund/application/compensations.ts가 grpc-compensation-transfer.ts로 부른다(R-T46·R-T47). 실제 송금은 업체 계약 몫.
- BAT-430 R-587 리뷰 중간: `WithdrawPriorityGrant`가 보류를 먼저 풀고 DB `withdraw`를 나중에 해, DB 실패 동안 권리가 OFFERED인데 좌석 보류가 없는 창이 생긴다. 재시도로 풀리지만, 회수 상태를 먼저 WITHDRAWING으로 적는 두 단계나 재시도 표시를 다음에 둔다(services/purchase-svc/src/modules/priority/application/withdraw-priority-grant.ts)
- BAT-430 R-587 리뷰 중간: 만료 반복이 `PRIORITY_EXPIRE_LUA`로 좌석을 푼 뒤 `onPriorityGrantsExpired`가 DB를 EXPIRED로 바꾸지 못하면 권리가 OFFERED로 남고 prio 인덱스에서 이미 빠져 다음 틱이 다시 잡지 않는다. DB 반영 실패를 재시도하는 표시(예: `priority_grant` 만료 작업 표)를 다음에 둔다(services/purchase-svc/src/modules/inventory/application/expiry-sweeper.ts) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 기한이 지난 권리를 DB에서 직접 찾아 EXPIRED로 바꾸는 주기 일이 있다(sync-priority-grants.ts 51행 expireDue).
- HOT-220: 좌석 층이 Layer 하나라 고르기만 바뀌어도 모든 구역 좌석을 다시 그리고, 좌석 끌기 중 mousemove마다 전체를 다시 그리며, 등급과 가격 패널이 등급마다 전체 좌석을 세고, 저장 본문을 세 번 직렬화한다. frontend §3.9 '그 구역의 좌석만'과 INP 200ms를 FE-T33(LCH-200) 측정 때 다시 본다(apps/partner/src/widgets/seatmap-canvas/canvas.ts, model/doc.ts)
- HOT-220: 되돌리기 200단계가 명령마다 바뀐 구역의 좌석 배열 전체를 쥔다. 5만 석을 모두 고르고 Shift+화살표를 누르고 있으면 수백 MB까지 클 수 있다 [추정]. 바뀐 좌석만 담는 기록으로 바꿀지 FE-T33 때 잰다(model/store.ts·refine.ts)
- HOT-220: Worker 취소가 표시뿐이라 버린 계산이 Worker를 계속 쥐고, 10초 한도가 큐에서 기다린 시간까지 센다. 빠르게 구역을 바꿔 미리보기를 누르면 헛된 시간 초과로 다른 일까지 끝날 수 있다(model/worker-client.ts, asvs/frontend.md 15.1.3)
- HOT-220: proxy matcher가 위저드·에디터 경로만이라 CSP 없는 다른 공연 탭에서 앱 안 이동으로 에디터에 들어오면 CSP·Trusted Types 보고 없이 돈다. 지금은 UUID 공연의 다른 탭이 404라 길이 없고, HOT-260이 탭을 실제 공연에 이을 때 matcher를 공연 문맥 전체로 넓힌다(apps/partner/proxy.ts, ASVS 3.4.3) — **닫힘(2026-12-24, CLEANUP-gate, R-1161)**: `apps/partner/proxy.ts:104`가 정적 자산 말고 모든 경로에 걸린다.
- HOT-220: Worker 메시지 검사가 맨 위 칸 형식만 본다(안쪽 배열·정의 밖 칸). 보낼 수 있는 것은 이 화면 코드뿐이라 낮음(model/worker-protocol.ts, ADR-0264 결정 25)
- HOT-220: 빈 캔버스에서 가격 등급 없이 좌석을 채우고 저장하면 서버 422가 좌석마다 TIER_MISSING을 돌려줘 97줄 표가 된다. 채우기 전에 구역 등급을 고르게 하거나 화면 검사(`saveBlockers`)로 막고, 표는 구역·좌석 묶음으로 줄인다(브라우저 확인 2026-11-11, ui/live/Panels.tsx·model/doc.ts)
- HOT-220: Firefox(BiDi)에서 위저드 초안 보존 시험 한 건(`rich-text.spec.mjs` '다른 탭의 다른 칸만 고치면…')이 `fill`의 input 사건을 못 받아 실패한다. 이 묶음 코드와 무관한 기존 시험이며 Chromium·WebKit은 통과한다. 다음 Firefox 확인 때 시험의 `fill`을 `pressSequentially`로 바꾼다(tools/web-checks/rich-text/rich-text.spec.mjs)
- 새 맥락 리뷰의 중간·낮은 지적 가운데 그 단계에서 고치지 않은 것을 '단계 ID: 지적 한 줄(파일)' 꼴로 적는다. 이 구간의 자기 단계를 다 끝낸 뒤 한 번에 고친다(ADR-0190 결정 2).
- HOT-185: 편집기 덩어리가 89.6kB로 예산 90KB에 붙어 있다(Lexical을 올릴 때 다시 잰다). 디자인 시스템 RichTextEditor 도구 막대의 기울임·링크는 허용 서식과 다르다(시각 기준 이미지와 함께 고친다, packages/ds). 공연 상세 서식 그리기는 일회용 Chrome 확인뿐이다(apps/web event-detail).
- HOT-184: 위저드 화면 흐름은 일회용 Chrome 스크립트로만 눌렀다(18개 시나리오·리뷰 재현 16건). 파트너 게이트웨이(BOT-132) 뒤에 저장소의 브라우저 시험으로 옮긴다(apps/partner event-wizard).
- HOT-300: 홈 첫 JS가 데이터 잇기로 170.8kB → 174.6kB(예산 170kB)가 됐다(기준선 고침). 홈 클라이언트 부품(개인 값·랭킹·피드 바꾸기)을 더 나누거나 wbs 7.5.2에서 예산을 다시 정한다(tools/web-checks/budgets/js-baseline.json)
- HOT-291: 공연 상세 첫 JS가 BAS-220 뒤 186.5kB → 196.7kB로 늘었다(HOT-311 데이터 잇기로 197.7kB, HOT-321 로그인·본인확인 개인 상태(세션 가게·③ 줄·개인 버튼, 본인확인 흐름은 늦게 가져옴)로 199.3kB, 기준선 고침. 색 모드 스크립트 0.9kB 말고 약 9kB는 다른 단계의 화면 코드). 까닭을 찾아 줄이거나 wbs 7.5.2에서 예산을 다시 정한다(tools/web-checks/budgets/js-baseline.json)
- HOT-291: 소비자 웹 숨김 소스 맵(.next/browser-source-maps)이 생겼으니 정적 자산 SBOM(static/assets.mjs)이 그 맵에서 묶음에 든 패키지를 읽게 한다(지금은 static/만 봐서 0개, 실행 의존성 SBOM으로 대신한다)
- HOT-291: 운영체제가 다크면 퍼블리싱 미리보기의 '라이트로 보기'가 라이트로 바뀌지 않는다(?theme=light로 셸에 라이트 고정 표시를 두고 운영체제 다크 선택자에서 뺀다, apps/web/src/shared/lib/preview.ts·@peaket/ds Preview)
- HOT-310 ①: 대기 상태 파일 `soldOutTiers` 설명이 '자동 배정 희망 조건 경고에만 쓴다'로 좁혀 있다. 공연 상세가 등급별 매진 표시에 쓸 출처를 HOT-010이 정할 때 그 설명과 값(좌석맵 판의 `tierId`)을 함께 고친다(docs/api/openapi.yaml) 넘긴 HOT-010은 끝났으나 고치지 않았다(2026-11-17 확인).
- HOT-311: 회차가 많은 공연(가짜 API 뮤지컬 52회차, 계약 상한 60)은 회차 칩(CMP-066)이 히어로를 길게 채운다. d2의 고르기(select) 변형을 ds RoundPicker에 더하고 회차가 8개 [가정]를 넘으면 그것으로 그린다(packages/ds RoundPicker, apps/web event-detail Booking.tsx)
- HOT-311: 아직 데이터에 잇지 않은 퍼블리싱 화면의 공연 상세 링크가 목업 회차(`/events/evt-…`)라 앞 거르기에서 404다(`PlaceholderScreen.tsx`, 좌석·결제·결과 화면의 닫기 링크 등). 그 화면을 잇는 단계 전까지 미리보기에서 상세로 가지 못한다. 목업 회차 ID를 가짜 API 고정 자료의 회차로 바꾸거나 화면 단계에서 고친다
- HOT-312: 캐시 화면 HTML의 Cache-Control이 Next.js 기본값이다(`/search` `s-maxage=31536000`, 홈·상세도 docs/frontend.md §2.5 표와 다르다). 표의 값을 어느 단계가 다는지 정하고 단다(proxy·앞 서버·CDN 설정 가운데 한 곳, apps/web)
- HOT-312: 검색 필터의 라디오를 화살표 키로 옮기면 키마다 주소가 바뀌고 검색이 일어난다(장르·예매 상태). 키로 옮길 때는 늦춰 반영하거나 시트 안에서는 [적용]으로 바꿀지 본다(apps/web search Filters.tsx)
- HOT-291: SEED 색 모드 스크립트가 데스크톱에도 data-seed-platform="ios"를 달아 SEED 글자 확대 상한이 1.35가 된다(d2 §1 '글자 확대'의 1.5와 다름, 지금은 SEED 부품을 모양 없이 써 영향이 거의 없다). 문서에 적거나 토큰에서 상한을 되돌린다
- HOT-321: 개발 서버(`next dev`, Turbopack)에서 로그인 경로 파일(`app/(request)/login/[provider]`·`logout`·`reauth` 등)이 `packages/contracts/src/gen/proto/index.ts`의 `.js` 가져오기(`./peaket-common-v1-common.js`)를 풀지 못해 500이다(운영 빌드는 된다). 개발 서버에서 로그인·로그아웃을 눌러 보려면 contracts proto 생성물의 가져오기 확장자를 고치거나 Turbopack 확장자 별칭을 둔다(apps/web next.config.ts, packages/contracts scripts/generate.mjs). 2026-11-05: `transpilePackages`에 `@peaket/contracts`를 넣어도 풀리지 않았다. 한 번 그 경로를 부르면 개발 서버의 오류 덮개가 모든 화면을 덮어 서버를 다시 띄워야 한다 — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: next.config.ts CONTRACTS_DIST가 빌드한 dist를 읽는다.
- HOT-321: 셸 머리의 로그아웃이 실제 `POST /logout` 폼이 되어, identity가 실패하면 앱 서버가 정본대로(identity §2 '쿠키를 지우고 503으로 알린다') 글자만 있는 503 페이지를 보인다. 로그인 경로처럼 화면 안내로 돌려보낼지(예: 홈에 '로그아웃을 마치지 못했습니다' 안내) 정본과 함께 정한다(apps/web social-login handlers.ts logout)
- HOT-321: 홈 Lighthouse LCP 가운데 값이 6.16~6.25초로 한도 5,953ms(기준선 + 10%)를 넘는다. 셸의 세션 받기를 끈 빌드도 6.25초라 이 단계 전부터다(홈 피드 잇기 HOT-300 뒤로 Lighthouse를 돌리지 않았다). LCP 요소와 배너 이미지 받기 차례를 보고 줄이거나 wbs 7.5.2에서 기준선을 다시 정한다(tools/web-checks/budgets/lighthouse-baseline.json)
- HOT-323: 가입 화면 머리가 가입을 마치지 않은 로그인 계정에도 [로그인]을 보인다(퍼블리싱 그대로 `<AppShell guest>`). d5 §5.5는 셸을 '일반(머리만)'으로만 정했다. 공연 상세처럼 '계정 메뉴 회원'으로 보일지 정본과 함께 정한다(apps/web signup-consent SignupConsentPage.tsx)
- HOT-311·312·313: 가짜 API에 로비 열림·판매 종료·취소 회차와 검색·자동완성의 실패·지연 상태가 없어 그 화면 상태를 브라우저로 보지 못했다(2026-11-05 Chrome 다시 확인에서도 남음). 가짜 API 상태 바꾸기에 더해 본다(apps/web scripts/mock-api.mjs)
- HOT-340 ①: 대기실 JS가 데이터 잇기로 20.2kB(gzip)가 됐다(정본 한도 50KB, 목표 15KB [가정]). 목표를 넘으면 상태 기계·화면의 큰 덩어리를 나누거나 목표를 다시 정한다(apps/web/queue-room/.size-limit.json)
- HOT-341 ①: 대기실 JS가 로비·여러 탭·로그아웃으로 24.3kB(gzip)가 됐다(정본 한도 50KB, 목표 15KB [가정]). 위 HOT-340 ① 줄과 함께 본다.
- HOT-341 ①: 서버 로그아웃이 503으로 실패하면 그 탭의 대기실 상태 기계는 멈춘 채 남는다(저장소는 이미 지움). 소비자 웹 정리 루틴(GAT-040)을 모을 때 실패 뒤 화면을 함께 정한다.
- HOT-342 ①: 공연 상세 첫 JS는 예산 검사(js.spec)로 201.4kB였다(사전 사람 확인 공급자·카드로 약 +2kB). 그때 적은 167.3kB는 scratchpad 스크립트가 지난 빌드의 남은 서버를 잰 틀린 값이라 HOT-344에 바로잡고 기준선을 202.3kB로 고쳤다(HOT-344 +0.9kB). 찜·알림(DetailPersonal)·사전 사람 확인의 가벼운 부분을 늦게 싣는 부품으로 옮겨 줄일 수 있는지 보고, 이 경로 값을 다음 예산 측정(wbs 7.5.2)에서 다시 잰다(tools/web-checks/budgets/js-baseline.json)
- HOT-342 ①: 웹 로그아웃(AppShell 폼 POST)이 `peaket.queue.*`를 지우지 않는다(§3.12 '로그아웃'). 같은 브라우저에서 계정을 바꾸면 앞 계정의 사전 검증 토큰이 남는다(대기실이 403 `preverify-invalid`로 지우므로 오가지는 않는다). 정리 루틴을 붙이는 GAT-040이 맡는다.
- HOT-343: 대기실 JS가 희망 조건·차례 알림으로 27.3kB(gzip)가 됐다(정본 한도 50KB, 목표 15KB [가정]). 위 HOT-340 ①·HOT-341 ① 줄과 함께 본다. 희망 조건 편집기·알림 시트를 늦게 싣는 덩어리로 나눌 수 있다(apps/web/queue-room/src/screens/preference.ts·modals.ts)
- HOT-343: 등급 매진 줄의 낭독 영역(`role="status"`)이 줄과 함께 새로 생겨 화면 낭독기가 읽지 않을 수 있다. ⑧ 줄 자리에 미리 둔 낭독 영역에 글만 넣게 바꾼다(apps/web/queue-room/src/screens/queue.ts prefLine)
- HOT-343: 숨긴 탭 제목의 `(N초)`는 폴링마다(숨긴 탭 5초 이상) 바뀐다. 마지막 60초는 1초마다 고칠지(브라우저의 숨긴 탭 타이머 제한 안에서) 본다(apps/web/queue-room/src/main.ts applyTitle)
- HOT-343 확인 중: 웹 좌석 화면(개발 서버 3000, `/booking/[eventId]/seats`)에서 'Encountered a script tag while rendering React component'와 'Could not validate `instant`' 오류가 콘솔에 났다. 좌석 화면을 잇는 HOT-350에서 본다 넘긴 HOT-350은 끝났으나 고친 기록이 없다(2026-11-17 확인).
- HOT-344: 대기실 매진 화면(신청 버튼·결과·다시 그리기)과 앞 인원 숫자 굴림의 화면 조립은 DOM 시험이 없고 브라우저 확인만 덮는다(상태 기계·신청 상태·굴림 자리는 단위 시험). 대기실 화면 시험 틀(작은 DOM 대역이나 Playwright 한 벌)을 둘지 본다(apps/web/queue-room/src/screens/soldout.ts·queue.ts)
- HOT-291: 소비자 웹 첫 화면 CSS가 Pretendard 동적 서브셋의 `@font-face` 92개로 34.2kB → 49.1kB(gzip, 나머지 33.9kB)가 됐다(기준선 고침, §5.8 예산 25kB). 글꼴 목록을 첫 화면 CSS에서 떼어 막지 않게 싣거나 wbs 7.5.2(LCH-200)에서 예산을 다시 정한다(apps/web/src/_app/styles/globals.css, tools/web-checks/seed-css/css-baseline.json)
- HOT-300: 캐시 화면(`/` 등)의 뒤쪽 다시 만들기가 'client rendering was requested outside a Suspense boundary'(Next.js 'Render in Browser')로 실패해 `/`가 STALE로 남는다(만든 HTML은 200으로 계속 나간다). 프리렌더가 멈춘 자리가 루트에 Suspense 없이 남는 경우인데 무엇이 멈추는지는 아직 못 찾았다. 홈 데이터가 cacheLife 60초라 운영에서 홈이 새로 만들어지지 않을 수 있다(apps/web src/_pages/home, src/_app/layouts/CachedRootLayout.tsx, CI 실행 42089422611 seed-css 로그)
- HOT-353: 좌석 화면 요약이 모든 폭에서 아래 띠다. d5 §5.10의 데스크톱 오른쪽 패널(범례·선택 요약·타이머·버튼)과 등급 칩·연석 찾기·[목록으로 보기]·[자동 좌석 배정] 전환, 무활동 경고는 아직 없다(apps/web _pages/seats, 미리보기 SeatsPreview에 그림이 있다) — **일부 닫힘(2026-12-24, CLEANUP-web, R-1161)**: SeatsLive.tsx에 목록·지도 전환이 있다(1117행). 데스크톱 오른쪽 패널은 보지 않음.
- HOT-353: 경합 패배의 좌석 흔들림(`motion.seat-shake`)과 '다른 분 선택' 표시는 실시간과 함께 HOT-357에서 한다
- FE-T35(R-378): CI의 Playwright Firefox에서 다크 흉내가 화면에 닿지 않아 Firefox의 어두운 모드 두 건은 건너뛴다. 원인을 찾아 다시 켠다(Chromium·WebKit은 본다, tools/web-checks/csp/theme.spec.mjs)
- HOT-363: 주문 조회 API가 없어 결과 화면이 주문 ID를 예매번호로 보이고 결제 금액 줄이 없다. 주문 조회가 생기면 바꾼다(ADR-0230)
- HOT-355: 앱 셸 계정 버튼 `.acct`의 보이는 글이 접근성 이름에 그대로 들지 않는다(axe label-content-name-mismatch, 실험 규칙). 예매자 자동 입력은 이름·번호를 주는 API가 생기면 한다(ADR-0228)
- HOT-354: 좌석 목록의 NVDA 키보드 완주는 소유자가 확인했다(2026-11-09). VoiceOver·TalkBack은 기기가 있을 때 사람이 한다. [자동 좌석 배정] 버튼은 HOT-080 뒤, 실시간 델타의 `stateChanged`는 HOT-357이다(ADR-0227)
- 성능 예산(R-374): 검사 틀의 홈은 빌드 때 원본이 없어 빈 피드이고 브라우저가 랭킹 파일을 못 받아 섹션이 접혀 CLS 0.144가 난다(실제 데이터에서는 그 섹션이 화면 아래다). 빌드 때 가짜 API를 붙이거나 랭킹 파일을 같은 출처로 주면 기준선을 뺀다. CI 러너에서 같은 빌드의 한 주소가 세 번 사이에 ±20% 흔들려(결제 데모 6.8~8.1초, R-376) 여유를 25%로 넓혔다(R-380). wbs 7.5.2에서 재는 횟수나 여유를 다시 정한다(tools/web-checks/budgets/lighthouse-baseline.json)
- HOT-190: 올리기 422 ALT_INVALID를 늘 "대체 텍스트를 적어 주세요"로 보인다. 서버는 NUL·짝 깨진 서로게이트도 ALT_INVALID로 거절하니 화면도 그 글자를 검사하거나 문구를 나눈다(apps/partner event-wizard model/images.ts)
- HOT-190: 같은 파일이면 같은 답이 나오는 거절(413·415·409·422)에도 [다시 올리기]를 보이고, "다른 파일로 다시 올려 주세요"를 따를 길(파일 다시 고르기)이 없다. 포스터가 거절되면 공연 수정 화면(SCR-063) 전까지 넣을 수 없다(apps/partner LiveWizard.tsx) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: ImageSlot.tsx 64행이 파일을 다시 고르게 한다.
- HOT-190: 이미지 줄 접근성: 오류 요약이 보내는 #w-images가 이름·역할 없는 div, 줄 오류가 칸·버튼 aria-describedby에 안 이어짐, 복원 줄 버튼 이름이 서로 구별 안 됨(apps/partner ImageField.tsx, packages/ds MediaUploader)
- HOT-190: 올리는 중 [새 공연 등록]·새로고침·탭 닫기 경고가 없고 등록 직후 임시저장을 지워, 새로고침하면 완료 화면·오류 줄·'포스터 필요' 안내가 사라진다. 앞 공연의 남은 이미지는 뒤에서 계속 올라간다(apps/partner LiveWizard.tsx)
- HOT-190: [다시 올리기]·올리기 결과 반영이 함수형 상태 갱신이 아니라 대기 중인 앞 줄 결과를 덮을 수 있다(apps/partner LiveWizard.tsx)
- HOT-190: ds MediaUploader의 대체 텍스트 maxLength 300은 UTF-16 단위라 이모지가 든 글은 150자에서 잘린다(서버는 코드 포인트 300, packages/ds MediaUploader.tsx)
- HOT-190: 올리기 계약에 멱등 키가 없어 응답을 못 받은 상세 이미지를 다시 올리면 두 장이 될 수 있다. 작업 원장이 생기는 HOT-200에서 `Idempotency-Key`를 더할지 정한다(docs/api/openapi.yaml createPartnerProductionImage, ADR-0257 결정 3)
- HOT-190: 포스터 부분 유일 인덱스 위반(23505)과 COMMIT 응답만 잃은 경우의 답이 정해지지 않았다(지금은 500이고 게시본을 지울 수 있다, services/core-svc production-images.ts) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 커밋의 답만 잃었으면 행을 다시 보고 게시본을 지우지 않는다(production-images.ts). 23505는 공연 행 잠금 안이라 나지 않는다.
- HOT-190: 포스터를 바꾸면 옛 파생본을 지운 뒤 무효화하고 무효화 실패는 기록만 한다. 웹 공연 상세는 300초 캐시라 그동안 지운 주소를 그리고 PicturePoster에 onError 대체가 없다(services/core-svc production-images.ts, apps/web event-detail) — **일부 닫힘(2026-12-24, CLEANUP-web, R-1161)**: DetailClient.tsx 158행이 그림을 받지 못하면 대체를 보인다. 다른 보고(CLEANUP-seat)는 이렇게 적었다: 그림을 바꾸면 공연 태그를 무효화한다. 무효화까지 실패했을 때만 최대 300초 동안 그림이 비고 대체 글이 보인다.
- HOT-210: seatmap-worker 메모리 셈(스레드 384MiB + 대기 5개 × 12MiB 버퍼)이 컨테이너 512MiB에 붙어 있고 terminate 끝을 기다리지 않고 다음 스레드를 띄운다. S-T34 ④를 5만 석 파일로 잴 때 함께 본다(services/core-svc seatmap-worker pool.ts, seat-hold §13) — **일부 닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 스레드가 다 끝난 뒤 다음 스레드를 띄운다(seatmap-worker/pool.ts). 메모리는 S-T34 ④ 측정으로 남는다.
- HOT-210: gRPC 채널에 keepalive가 없어 반쯤 열린 연결에서는 호출마다 데드라인까지 기다린다(메시가 있으면 해당 없음, services/core-svc seatmap-worker-client.ts·image-processing-client.ts)
- 확인 필요(HOT-200): image.proto width·height가 EXIF 회전을 반영한 크기인지 정하기. core-svc가 30초에 준비 위치를 지운 뒤 늦게 끝난 image-worker가 파생본을 쓰면 기록 없는 객체가 남는다(준비 위치 수명 규칙). 파생본 Content-Disposition·nosniff를 실을 칸이 putPublic 포트에 없다 — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 폭·높이는 회전을 반영한 값이고(image-worker/process.ts), Content-Disposition과 nosniff도 붙는다. 준비 위치의 수명 규칙은 버킷을 만드는 단계의 일이다.
- HOT-240: ①과 ② 사이에 프로세스가 죽거나 종료 신호를 받거나 시한 초과 뒤 지우기가 진행 중이면 그 판의 팬 파일이 기록 없이 남는다(판 번호를 다시 쓰지 않아 틀린 배치를 내지는 않는다). 정리 작업은 HOT-200의 작업 원장과 함께 정한다(services/core-svc seatmap-layouts.ts·fan-file-publisher.ts)
- HOT-240: 잠금 안에서 큰 대기 판 JSON(`pending_layout`, 5만 석이면 수 MB)을 ①에서 두 번·②에서 한 번 읽어 해석한다. 판 번호를 잡을 때는 `version_seq`만 읽게 줄인다(services/core-svc drizzle-seatmap-layout.ts) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 판 번호를 올릴 때 대기 판 JSON을 읽지 않는다(drizzle-seatmap-layout.ts reserveVersion).
- HOT-240: If-Match 판 해석이 강한 ETag(`"N"`)만 받는다. 게이트웨이 압축이 약한 꼴(`W/"N"`)로 바꾸면 모든 저장이 412다. 게이트웨이(HOT-400) 설정과 함께 본다(services/core-svc domain/seatmap-layout.ts versionOfEtag)
- HOT-240: 남의 배치본 ID를 `fromTemplate`·`templateVenueId`에 넣으면 404·422만 나고 보안 사건이 남지 않는다(행 보안 아래에서는 남의 ID와 없는 ID를 가리지 못한다). authz-matrix AZ-T2와 함께 기록 대상인지 정한다
- HOT-240: 좌석맵 저장 칸막이 2·12MiB·회차 동시 게시 8·20초·Retry-After 10은 [가정]이다. 5만 석·회차 50개 저장으로 힙과 시간을 재어 정한다(docs/verification.md §4.1, seat-hold §13)
- HOT-250: 명단 올리기 경로에 필요한 gw-partner 경로 시한(100초 이상)과 남은 시간 머리(90초 이상)가 정본에 없다. 게이트웨이 기본 15초면 변환이 15초에 끊긴다(게이트웨이 설정 wbs 2.11.x, HOT-400)
- HOT-250: 올리기 하나의 힙이 정본 어림(30MB)보다 클 수 있다(코드 표·행 번호·변환 결과·디코딩한 글을 함께 쥠, 100MB대 [추정]). 동시 4개와 서비스 파드 한도 512Mi로 재어 칸막이 수를 정한다(docs/verification.md §4.1)
- ~~HOT-250: 작은 명단 파일의 SHA-256은 회원 코드 공간이 작아 되돌릴 수 있다. 비밀 키를 섞은 해시(HMAC)로 바꿀지는 소유자 판단이다(Q-T36 ⑥, docs/security/data-classification.md 판매 자격 명단 행)~~ — **닫힘(2026-12-16, OWNER-decisions-2026-12-16)**: 소유자 결정으로 DB·로그 값을 공연 ID를 섞은 HMAC으로 바꿨다(ADR-0471)
- HOT-250: 창 안의 조건 없는 거부 규칙(판매 휴지 시간 등)이 단계 요약에서 명단 없는 PRESALE 조각으로 보이고 배지가 붙는다. 판매 승인이 그 조각으로 진입 자격 창을 만들면 모두 막힌다. 정본(ADR-0261 결정 3)을 손볼지 LCH-080과 함께 정한다(packages/validation sale-policy phases.ts)
- HOT-250: 거절 기록(`partner_production_denied`·`sale_eligibility_locked_attempt`)의 계정은 플랫폼 로거가 가려, 누가 시도했는지는 추적 ID로 요청 로그의 `accountRef`와 이어야 한다. 좌석맵·이미지도 같은 꼴이라 기록 줄에 `accountRef`를 함께 실을지 정한다(ASVS 16.3.2, packages/platform log.ts)
- BAT-040 R-659 리뷰 R040-3 중간: 명단 밖 알림이 켜져 ⑦이 "이 회차의 선예매 대상이 아닙니다"인데 팬 자격이 `eligible`이면(ADR-0272 결정 4의 경우) 같은 묶음의 '선예매' 줄은 "{명단} 선예매 대상입니다 …"를 그대로 보여 한 화면에 두 말이 함께 나온다. 정본(결정 3 '선예매 대상 안내'·결정 4) 문장을 먼저 정한다(apps/web/src/_pages/event-detail/ui/Booking.tsx)
- BAT-040 R-659 리뷰 R040-5 낮음: 선착순 공연의 오픈 전에 판매 자격 없음인 팬에게도 사전 사람 확인 카드를 보인다. 예매 제한 팬은 같은 까닭(입장 확정이 막음)으로 숨기므로(ADR-0213 결정 2) 자격 없음 팬도 숨길지 정본(d5 §5.2 '사전 사람 확인'·ADR-0272 결정 3)을 먼저 정한다(ui/Booking.tsx)
- BAT-040 R-659 다시 보기 R040-6 낮음(확인 거리): 탭을 숨긴 채 오픈 시각을 지나고 늦춰진 타이머가 아직 돌지 않았으면, 다시 보일 때 두 `visibilitychange` 듣기 가운데 `BookingProvider`의 것이 먼저 단계를 `queue`로 바꿔 운전자가 단계를 늦게 받는 차례가 생긴다. 브라우저 B8은 `visibilityState` 흉내로만 봤다(ui/sale-live.ts·ui/Booking.tsx)
- BAT-040 R-659 브라우저 확인 B6: [취소표 알림 받기]를 처음 켤 때 뜨는 알림 권한 안내 시트의 제목·설명이 오픈 알림 글("오픈 알림을 이 기기로 보냅니다" 등) 그대로다. 정본(d5 CMP-068, ADR-0272 결정 2)이 취소표 알림 시트 글을 따로 정하지 않아 정본 글을 먼저 정한다(구현 보고 B6과 같은 것)
- BAT-040 R-659 브라우저 확인 못 함: 휴대폰 375 폭(Chrome 창이 538보다 좁아지지 않음)과 실제 탭 배경 보내기(B8은 흉내), B5 '오픈 전 로비 403 뒤 일반 예매 시작까지 60분 머묾'(RV6 단위 시험이 덮음)은 보지 못했다. 다음 브라우저 확인이나 세 엔진 시험(BAT-171 재배치 잡)에서 다시 본다(docs/review/browser-check/HOT-346.md)
- BAT-040 R-659 기록: docs/security/asvs/frontend.md:218(16.5.2)의 결과 칸에 아직 대기실·사전 검증만 적혀 있다. 공연 상세 상태 파일·판매 자격 실패 시험(T12 `model/live-sale.test.mjs`, T16 `model/eligibility-store.test.mjs`)을 더한다(검증 담당 참고, 장부 다시 쓰기 때 함께)
- BAT-170 R-660 리뷰 R170-4 낮음: 'use cache' 처리기의 `get`은 태그 시각을 못 읽으면 값을 없는 것으로 보는데 `getExpiration`은 못 읽으면 `0`(무효화한 적 없음)을 돌려준다. Redis가 100ms를 넘긴 요청에서 `revalidatePath`로 무효화한 값이 나갈 수 있다(정본 docs/frontend.md §5.18 '늦거나 끊기면 읽기는 없는 것으로', apps/web/server/use-cache-handler.mjs) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: use-cache-handler.mjs getExpiration, cache-store.test.mjs R170-4.
- BAT-170 R-660 리뷰 R170-5 낮음: 월렛 워커 `activate`가 늘 `clients.claim()`을 불러 첫 설치 때도 열린 월렛 화면을 바로 맡는다. 정본 갱신 ①(`SKIP_WAITING`을 받은 뒤에만 `clientsClaim`)·코드 주석과 어긋난다. `wallet-sw.spec`으로 첫 설치 뒤 `controller`가 `null`인지 보거나 정본·주석 가운데 하나를 고친다(apps/web/app/sw.ts)
- BAT-170 R-660 리뷰 R170-6 낮음: 예외 상자를 정본 셋으로 좁혀 관제 화면 `svg.chart` 20여 곳(dashboard·audit·bot-review)이 예외가 아니고, `LinkGraph`는 바깥 상자가 아니라 `svg`에 속성을 달았다. 웨이브 끝 게이트의 재배치 실패(그래프 바깥 상자의 예외 표시)와 함께 HOT-381(BAT-171)에서 고친다
- BAT-170 R-660 리뷰 R170-7 낮음: G-6 (나)로 `tools/ci/brief.mjs`의 `JOBS`·`CI_AREAS`와 '잡 아홉' 글을 웨이브 전 꼴로 되돌렸다. BAT-171이 `web / reflow` 잡을 켤 때 잡 표·영역 표·잡 수 글을 함께 고치고, 지시서 잡 칸 시험을 더한다 — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: brief.mjs 17행의 잡 표에 reflow가 있다.
- BAT-170 R-660 동시 실행 다시 보기 W7L2-K12 중간(K2 미완·장애 몫, 웨이브 8 첫 계획에서 먼저): 연결을 버린 뒤 첫 다시 붙기를 바로 하고 붙으면 실패 셈을 0으로 되돌려, `CLUSTERDOWN`·`READONLY`·`LOADING`이 이어지는 동안 다시 붙기 간격이 늘지 않고 성한 샤드 연결도 함께 닫힌다(정본 §5.18 ⓔ, apps/web/server/cache-store.mjs) — **일부 닫힘(2026-12-24, CLEANUP-web, R-1161)**: cache-store.mjs, 시험 W7L2-K12. 성한 샤드 연결도 함께 닫히는 부분은 그대로.
- BAT-170 R-660 동시 실행 다시 보기 W7L2-K14 중간(K2 미완·장애 몫): 연속 시간 초과를 클러스터 연결 하나에서 세어, 주 노드 하나만 멈추면 다른 샤드의 성공이 셈을 0으로 돌리고 멈춘 노드에 쓰인 명령이 쌓인다(`@redis/client` 6.3.0 명령 한도는 쓰기 전까지만). 섞인 요청의 멈춘 노드 시험을 더한다(정본 §5.18 ⓑ·ⓔ, cache-store.mjs, test-int/cache-cluster.int.test.mjs)
- BAT-170 R-660 동시 실행 다시 보기: 두 처리기 모듈이 저마다 `selectRuntime()`으로 저장소를 만들어 파드 하나에 클러스터 연결이 둘이고 다시 붙기도 동시에 둘까지 나간다(정본 ⓓ '파드 안에서 한 번에 하나만'). 모듈 사이에 저장소 하나를 나눠 쓴다(cache-handler.mjs·use-cache-handler.mjs)
- BAT-170 R-660 보안 다시 보기 W7L2-S13 낮음: 새 키 몫의 '아는 키' 목록(2만 개)에 시각이 없어 공유 캐시에서 TTL로 사라진 키도 아는 키로 남는다(정본 ③ 'TTL 안에 읽었거나 쓴 키'보다 넓음). 넣은 시각을 두고 1시간이 지난 키는 새 키로 센다. 가짜 시계 시험 3,599,999ms·3,600,000ms(cache-store.mjs)
- BAT-170 R-660 잇기 다시 보기 W7L2-W9 낮음: `[ASVS v5.0.0-13.4.1]` 시험(`test-int/standalone-scm.build.test.mjs`)은 G-6 뒤 `budgets` 잡의 `test:build`에서 JUnit(`test-report-build.xml`)을 남기지만 `ci-web`에 ASVS 리포트 단계가 없어 ASVS 태그 요약에서 '미실행'으로 남을 수 있다. 확인하고 리포트에 잇는다
- BAT-170 R-660 보안 다시 보기 참고: 요청 가로채기 `matcher`(apps/web/proxy.ts)는 확장자로 끝나는 경로를 빼서, `/events/` 밖 로케일 경로에 자산 확장자를 붙인 요청은 정규화를 거치지 않는다. 지금은 화면이 404라 공유 캐시 키가 늘지 않지만, 겹친 가드 한 겹만 남는 빈틈이라 matcher와 정규화 표를 함께 본다
- BAT-170 R-660 구현 확인: 소비자 웹 standalone 산출물에 `server/*.test.mjs`가 함께 실린다. 배포물에서 시험 파일을 거르는 것은 HOT-450(`nosniff`·S3 지우기와 함께)에서 한다
- BAT-170 R-660 정본 빈 경계(지금 구현 동작을 시험이 묶음): V170-23 ISR 항목 1MB [가정]의 단위가 없고 구현은 1,048,576바이트(③ 식은 1,000 단위로 정함, 어긋남), Buffer 값은 재지 않는다. V170-34 막 쥐려는 탭(pending)도 갱신 보류로 본다(정본은 held만). V170-39 인앱 안내의 닫기 주소(`closeHref`)를 정본이 정하지 않았다(docs/data.md, frontend.md §5.4, d5 §5.32)
- BAT-170 R-660 구현이 정한 것(정본 확인): `shuffle-proof`·`checkout/return`이 아무 ID에 그리던 것이 정규화 표 밖이면 404로 바뀌었고, 새 키 몫은 값 쓰기만 센다(태그 쓰기 `markTags`는 뺀다). 정본 §5.18 ③·정규화 표 문장과 맞는지 본다
- BAT-170 R-660 게이트: 게이트 ② 다시(18:10~18:28)에서 `test:build`가 한 번 흔들렸다(동시 복사, 다시 돌려 통과). 빌드 산출물 복사를 잠그거나 시험마다 따로 복사한다
- BAT-170 R-660 틀린 구현 검사: V170-31(월렛 워커 다른 메시지 다섯, `wallet-sw.spec`)·V170-53(셸 `scroll-padding`, `keyboard.spec` T5)은 재배치 잡 몫이라 BAT-171에서, V170-52(OTP `maxLength`)는 ds 게이트에서 변이를 넣어 실패를 한 번 본다
- BAT-170 R-660 브라우저 확인: 인앱 User-Agent 두 시나리오는 Claude in Chrome으로 못 봐 Playwright로 대신 봤다(정식 판정은 T10 `in-app.spec`, BAT-171 재배치 잡). `/en/events/…`와 `/en/…` 404 화면의 글·`lang`이 한국어다. 개발 서버가 `/open-in-browser`·`/my/tickets`에서 `searchParams`를 Suspense 밖에서 읽는다는 경고를 낸다(운영 서버엔 없음, docs/review/browser-check/HOT-380-390.md)
- BAT-165 R-663 리뷰 R165-8 낮음: 게이지 `search_pool_waiting`이 없고, `search_dictionary_drift_entries`를 증분 갱신과 같은 스냅숏에서 세지 않아 판이 바뀌는 사이 잠깐 0이 아니고 부호를 잃는다(docs/features/search.md:272·273). SR-T13 ① 측정도 이 게이지가 없어 100ms 안의 대기를 못 쟀다
- BAT-165 R-663 리뷰 R165-9 ② 낮음: 동기화 `#apply`가 원천·현재 줄을 읽고 고른 뒤에 판 줄을 잠가(READ COMMITTED), 같은 공연을 먼저 커밋한 트랜잭션이 있으면 옛 이름으로 더 새 판에 덮을 수 있다. 판 줄을 먼저 잠그거나 공연 줄을 잠근 뒤 읽는다(장벽 D 시험)
- BAT-165 R-663 리뷰 R165-10·R165-17 낮음: 아티스트·공연장 이름 줄을 지우지 않아 어느 공개 공연에도 없는 줄이 표와 사전에 남고, 그래서 필터 이름(`filterNames`)이 두 어댑터에서 다를 수 있다(data.md:567, search.md §2.2, 골든 세트 T-11에 경우 하나)
- BAT-165 R-663 리뷰 R165-11 낮음: 후보 질의가 늘 중간 일치(`LIKE '%…%'`)라 앞부분 인덱스(`text_pattern_ops`)를 쓰지 않는다(ADR-0271 결정 4, data.md:2813). BAT-166의 질의 모양 고침과 함께 본다
- BAT-165 R-663 리뷰 R165-12 ②·검증 V165-L4~L7 낮음: `main.ts` 조립을 시험 조립과 따로 띄워 본 시험이 없다. 검색 연결의 `core_search` 역할 확인을 뺌(L4), 검색 묶음을 앱 주소로 만듦(L5), SIGTERM에서 `searchTimers.stop()`(L6)·`searchDatabase.close()`(L7)를 뺌이 살아남았다. 시작 파일을 따로 띄우는 D 시험(R165-15와 함께)
- BAT-165 R-663 리뷰 R165-12 ③ 낮음: 운영 코드의 부르는 자리 둘이 `withSearchSync`가 아니라 `sync`를 바로 부른다. BAT-620·BAT-420 계획에 'SR-T8 ③의 부르는 자리는 `withSearchSync`로' 한 줄을 넣는다 BAT-420 계획에는 들어가지 않은 채 끝났고 BAT-620만 남았다(2026-11-17 확인).
- BAT-165 R-663 리뷰 R165-15 낮음: `main.ts`가 시작 따라잡기·사전 첫 읽기를 기다린 뒤에야 웹훅 발송기와 `SIGTERM` 처리기를 건다. 따라잡기 중 `SIGTERM` 정상 종료 시험
- BAT-165 R-663 리뷰 R165-16 낮음: 따라잡기·1분 정리가 지운 공연은 CDN 검색 경로를 비우지 않고 `search_removed`를 남기지 않는다(search.md §2.3·§10)
- BAT-165 R-663 리뷰 R165-18 옛 차이 낮음: 관련 공연이 정본 §6의 '관심도 순'이 아니라 가나다 순이고, 빼는 범위가 맨 위 하나이며, 근거 판정이 정본 문장과 다르다(이 묶음 전부터). 오타 제안 거리는 6bf643eb(V165-4)에서 §4.4대로 고쳤다
- BAT-165 R-663 리뷰 R165-20·R165-21·넘겨받기 낮음: 늦게 뜬 파드마다 전체 따라잡기를 한 번씩 다시 하고, 넘겨받은 파드는 앞 끊음을 다시 보지 않으며 `reconciled_at`에 앞 주인의 시작 시각이 적힌다(지금은 R165-20의 다시 하기가 경계를 메우니 함께 고친다). 이름 줄 바뀜 판정이 `norm`·`norm_nospace`·`jamo`·`chosung`을 보지 않는다
- BAT-165 R-663 PgBouncer 컨테이너 시험 낮음: test-int에 PgBouncer가 없어 트랜잭션 풀링을 풀 대역으로만 본다. 외부 이미지를 들일지 정하고 따라잡기·정리를 실제 트랜잭션 풀링으로 돌리는 D 시험
- BAT-165 R-663 보안 W7L2-S9 낮음: 연결 묶음 포화 보안 사건 줄이 503마다 하나라 공격 중에 로그가 몰린다. 파드마다 일정 시간에 한 번(그 사이 수 함께)으로 줄인다(application/search.ts, catalog-review 16.3.3)
- BAT-165 R-663 정확성 W7L2-C1 중간: DB 어댑터의 `search_document.artists` 차례가 '보이는 순서'가 아니라 이름 차례다(0023 `jsonb_agg(DISTINCT …)`, 메모리 어댑터와 다름)
- BAT-165 R-663 정확성 W7L2-C2·잇기 W7L2-W3 중간: 브라우저에서 거른 후보(peek)를 보일 때는 `search_suggest_shown_total`을 세지 않으면서 고른 것은 센다. 자동완성 선택률(search.md §11)이 부풀려진다(apps/web/src/widgets/app-shell/search-source.tsx) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: suggestion-source.ts, 시험 W7L2-C2.
- BAT-165 R-663 정확성 W7L2-C3~C9 낮음: 검색어 없는 목록에서 빈 쪽이면 DB 어댑터만 관련 공연을 싣는다(C3). `minPrice`를 DB 어댑터가 늘 비운다(C4). 1시간 관심도 다시 세기가 판을 올리지 않는다(C5). 사전 갱신 문턱이 주기 10초와 같아 한 차례를 건너뛸 수 있다(C6). 따라잡기 끊음이 시작 시각으로 원천을 계산해 '순서와 상관없이 같은 결과' 문장이 맞지 않는다(C7). 골든 세트 정답 규칙·§5.3·코드 정렬이 셋 다 다르다(C8). 0023의 `aliases`·`interest` 꼴이 data.md와 다르다(C9). 자세한 것은 docs/review/measurements/W7-lane2-review-correctness.md
- BAT-170 R-663 정확성 W7L2-C10 낮음: 월렛 갱신 보류 화면 판정이 로케일 접두 `/en`만 떼어 `/ja`·`/zh` 화면이 생기면 보류하지 못한다(apps/web/src/features/wallet-device-key/update-hold.ts:52) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: update-hold.ts가 en·ja·zh 접두를 뗀다.
- BAT-165 R-663 잇기 W7L2-W10 낮음: `/_t/rum` 품질 묶음이 표본 하나(객체)를 보내 같은 경로의 telemetry lite(배열)와 겉모양이 다르고, `route`가 늘 `/search`다
- BAT-170 R-663 잇기 W7L2-W4 낮음: 인앱 브라우저 안내 화면이 정본의 '정적 셸 + CSR'이 아니라 서버가 `searchParams`(`next`)를 읽고, 머리 글이 고정 자료에서만 온다(docs/frontend.md:320, apps/web/src/_pages/open-in-browser)
- BAT-040 R-663 잇기 W7L2-W8 낮음(확인 거리): 계획 대본의 운영 빌드는 화면의 API·대기열 출처를 가짜 API로 돌리지 않는다(`seed-css/build.mjs`). 이번 브라우저 확인은 개발 서버로 봤다. 회원 화면을 운영 빌드로 볼 수 있게 빌드 변수를 두거나 대본을 고친다
- BAT-165 R-663 동시 실행 W7L2-K5 중간·K6 낮음: 사전 지연 게이지가 '마지막으로 줄을 읽은 뒤 지난 초'라 카탈로그가 조용하면 늘 60초를 넘어 거짓 경보가 난다(K5). 사전 갱신이 검색 요청과 같은 10개 묶음을 써서 묶음이 찬 동안 사전이 조용히 묵는다(K6)
- BAT-165 R-663 동시 실행 다시 보기 W7L2-K13 중간: 검색 복제본이 시작 때 100ms 안에 답하지 않으면 `main.ts`의 `core_search` 역할 확인이 던져 core-svc가 뜨지 않는다(docs/architecture.md:825, search.md:243). 역할 확인을 1초 한도의 별도 연결로 물러서며 하거나 그동안 검색만 503으로 한다(K2 미완·장애 몫과 함께 웨이브 8 첫 계획에서 먼저)
- BAT-170 R-663 동시 실행 W7L2-K7~K9 낮음: 미리 그린 화면 값의 만든 시각이 '저장한 때'라 무효화 전에 그리기 시작한 옛 화면이 살아남는다(K7). 메모리 저장소가 항목 수(1,000)만 묶고 크기는 묶지 않는다(K8). 갱신 보류가 잠금을 본 뒤 워커가 활성화하기까지의 틈에 QR을 연 탭을 지키지 못한다(K9)
- BAT-040 R-663 동시 실행 W7L2-K10·K11 낮음: 다시 받기가 3초 안에 답하지 않으면 이미 아는 '매진'을 지우고 '판매 중'으로 돌아간다(K10). 회차별 받기 운전자를 문서 전역에 두어 화면 안 이동으로 다시 온 공연 상세는 받지 않거나 오래된 값을 보인다(K11)
- BAT-165 R-663 검증 V165-L10 낮음: 검색 화면이 정규화를 자동완성 모듈에서 정적으로 가져오면 첫 JS에 다시 실린다. budgets `search-quality.spec.mjs`의 '첫 화면 HTML에 자동완성 덩어리가 없다'를 `/search`에서도 돌린다
- BAT-165 R-663 검증 V165-L12·L13 낮음: ds 검색칸 숨김 규칙에서 `display: none`만 빼도 시험이 같은 숨김으로 본다(L12, WebKit 시각 비교 55027561이 지금 모양을 묶음). ds.css 주석의 '섞으면 규칙째 버려진다'는 지금 빌드에서는 일어나지 않는다(L13, 빌드 도구가 바뀌면 다시 볼 것)
- BAT-165 R-663 구현: `@peaket/platform`에 더한 `READINESS`(준비 표시 전역 제공자)를 K4 고침 뒤 쓰는 곳이 없다. 다음 준비 작업이 생길 때까지 둘지 뺄지 정한다
- BAT-165 R-663 흔들림 후보: core-svc `test/internal-notify.test.ts`('fake 모드는 202로 보내고 …', BAT-425)·`internal-sale-config-token.http.test.ts`가 PC가 바쁠 때 시간 초과로 실패했다. 다시 돌려 통과
- BAT-165 R-663 게이트: budgets `search-quality` 3개가 Docker 모드에서만 실패한다(컨테이너 웹 출처가 보안 맥락이 아님). b99ef759로 Chromium에 출처 예외를 줬고 CI·이 PC 모드는 통과한다. Docker 모드 결과를 한 번 더 본다
- BAT-165 R-663 측정 M-1: `loadtest/scenarios/v1-search.js`의 `handleSummary`가 자동완성만 성공해도 `measured`라 적고 문턱이 모두 `>=0`이라 k6가 늘 끝 코드 0이다. 검색 성공 수를 따로 단언한다. `scripts/measure-search-reconcile.mjs`는 표를 비우지 않아 판이 바뀌지 않으니 머리 주석 '처음 채우기와 같은 일'을 고치거나 동작을 맞춘다(docs/review/measurements/BAT-165-sr-t13-search.md §5·§7)
- W8-L2-ci-loadtest R-667 리뷰 RVL-3: `tools/ci/changes.mjs` 48행 loadtest 범위에 `services/purchase-svc/src/modules/inventory/`(adapters·domain)와 `application/expiry-sweeper.ts`가 없어, 운영 좌석 저장소만 바뀐 커밋(BAT-430 16b60af1)에서 loadtest-check가 돌지 않았다. 대조 시험(`loadtest/test/poc-seat.test.mjs`)은 키 이름·Lua 원문·상수를 모두 견주므로 그 경로를 범위에 더하고 BSL060 시험에 넣는다
- W8-L2-ci-loadtest R-667 리뷰 RVL-2·검증 M4: seatKeys 대조가 키 함수 23개를 입력 한 벌(`'E1','X2','Y3'`)로만 불러, 인자를 보지 않는 틀린 사본도 통과한다. 회차·계정·색인이 다른 입력 두 벌로 부른다(`loadtest/test/poc-seat.test.mjs` 95·115행)
- W8-L2-ci-loadtest R-667 리뷰 RVL-1: 계획 4절의 우선 구매 연산 목록에 `pin`(좌석 묶기, R-604부터 KEYS에 `prio`)이 빠졌다. 측정 도구가 묶기를 대조하게 될 때 함께 적는다(redis-seat-store.ts 512~526행)
- W8-L2-ci-loadtest R-667 리뷰 RVL-4: docs/data.md 2520행 `s:{event:E}:prio` 행이 만료 연결을 '후속'이라 적었으나 R-587이 이미 이었다(expiry-sweeper.ts 401~403행, start.ts 483행). 문장을 고친다 — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: data.md 3651행이 만료 인덱스를 설명한다.
- W9-fix3(R-675) 리뷰 N1 낮음: 본문 전 판정(`admitBeforeBody`)의 `deviceOnly`가 `scanner_device` 허용만 보고 `@ScannerAuth` 유무·`token: 'required'`를 보지 않아 가드보다 너그럽다. 그런 칸막이 경로가 생기면 신원 없는 요청이 자리를 잡고 본문을 읽은 뒤 가드에서 401이 된다(우회는 아니고 '자리 0' 보장만 빈다, 지금 그런 경로 없음). 시작 때 막거나 `@ScannerAuth` 옵션도 경로 설정에 적는다(packages/platform/src/auth.ts)
- W9-fix3(R-675) 리뷰 N2 낮음: 칸막이 훅의 거절은 본문이 이미 다 왔거나 없어도 늘 `Connection: close`다. purchase 쓰기 칸막이가 과부하 때마다 게이트웨이 → 파드 연결을 끊어 가장 바쁠 때 연결 맺기 비용이 늘 수 있다(측정 안 함). 바꾼다면 정본 guidelines §7 문장을 '본문이 남았으면'으로 좁히고 훅도 `bodyPending`을 쓴다. 검증 V-F4c(본문을 다 읽은 뒤 오류 답이 keep-alive인지 보는 시험 없음)와 함께 본다(packages/platform/src/request-checks.ts)
- W9-fix3(R-675) 리뷰 N4 낮음: 칸막이 경로는 신원 판정이 자리보다 앞이라, 칸막이가 찬 때에도 요청마다 identity를 부른다. 게이트웨이를 거치지 않는 위조 머리로 identity 부름을 늘릴 수 있다(1초 시간 초과·5초 캐시 있음). identity 쪽 부하 한도가 이 길도 덮는지 본다(packages/platform/src/request-checks.ts)
- W9-fix3(R-675) 계획 범위 밖: 정본 architecture §3.2의 내부 HTTP 예외 목록이 REST 행 하나뿐인데 실제 내부 HTTP(`/internal/v1/…`)를 부르는 서비스는 purchase·payment·ops·ticket으로 더 많다. 목록을 실제와 맞춘다(docs/architecture.md)
- BAT-166 R-695 리뷰 R166-2 낮음: 사전 갱신 뒤 첫 요청이 사전 색인 전체(낱자·초성 정렬, 두 글자 묶음, `titles`·`byName`)를 다시 만들고, 이제 검색도 `keysOf`로 그것을 불러 그 일이 요청 처리 중에 돈다(ADR-0271 결정 14·23). 부하 시험은 판이 바뀌지 않아 재지 못한다. 갱신(`#refresh`) 끝에서 색인을 미리 만든다(services/core-svc/src/modules/catalog/domain/search.ts `#built`·`keysOf`)
- BAT-166 R-695 리뷰 R166-3 낮음: `period_start::text`·`period_end::text`는 연결의 `DateStyle`을 따라 ISO가 아니면 '18/11/2026' 꼴이 되고 `dateOf`는 앞 10글자만 자른다. 기본값(ISO)에서는 같지만 설정에 따라 응답이 바뀔 수 있다. `to_char(…, 'YYYY-MM-DD')`로 받는다(`OPEN_KEY`도 같이, services/core-svc/src/modules/catalog/adapters/db/drizzle-search-index.ts)
- BAT-166 R-695 리뷰 R166-4 낮음: 정본의 공연 검색 실행 계획이 '배열 겹침(`artist_ids ?|`)'·'Seq Scan 한 번'만 적는데 실제 아티스트 갈래는 `search_document` 훑기 한 번에 함수 훑기(Function Scan)와 Hash Semi Join이다(`?|`보다 약 4배 빠름). data.md 실행 계획 칸과 ADR-0271 결정 22의 예를 실제 모양으로 맞춘다(docs/data.md '공연 검색' 줄, docs/adr/0271-search-read-model-tables-incremental-dictionary.md)
- BAT-166 R-695 리뷰 R166-5 낮음: 한/영 변환 차례(친 그대로 → 0건이거나 만들 수 없으면 소문자, `INVISIBLE` 다듬기 포함)를 검색 `matchGrades`·자동완성 `suggest`·파트너 찾기 `searchIndexed` 세 곳이 따로 적는다. 하나만 바뀌면 셋이 조용히 갈린다(ADR-0271 결정 4·24). 패키지에 '시도할 변환 값 차례' 함수 하나를 두고 셋이 쓴다(services/core-svc/src/modules/catalog/domain/search.ts, packages/search-normalize/src/index.ts)
- BAT-166 R-695 검증 놓침 M17b: 자동완성 `keepTop`이 먼저 들어온 8개만 남겨도 시험이 통과한다(사전이 늘 키 차례로 꺼내고 시험 이름은 키 차례와 등급·가나다 차례가 같다). 아티스트 '가 루멘'~'자 루멘'과 '루멘하'를 두고 '루멘'의 맨 앞('루멘하')을 단언하듯, 키 차례와 등급 차례가 다른 일치를 종류 몫보다 많이 두는 시험을 더한다(search.md §4.1, ADR-0271 결정 23, services/core-svc/src/modules/catalog/domain/search.ts)
- BAT-166 R-695 검증 놓침 M19: 관련 공연의 근거를 요청 정렬의 첫째로 골라도 시험이 통과한다. search.md §6 첫 항목('맨 위 결과는 요청한 정렬과 상관없이 정확도 순의 첫째')을 지키는 시험이 없다. 정확도 순 첫째와 인기 순 첫째가 다르고 근거도 다른 두 공연으로 `sort=POPULAR`의 관련 공연을 메모리·PostgreSQL 어댑터 둘 다에서 본다(`topOf`)
- BAT-166 R-695 검증 놓침 R7: 공연장 근거만 있는 맨 위 공연이면 PostgreSQL 어댑터가 관련 공연을 읽지 않아도(`needsRelated`에서 공연장 조건 빼기) 시험이 통과한다. 아티스트 없이 공연장만 있는 공연이 맨 위가 되는 입력으로 PostgreSQL과 메모리의 `related`를 견주는 통합 시험을 더한다(search.md §6, drizzle-search-index.ts)
- BAT-166 R-695 검증 놓침 R8: PostgreSQL 어댑터의 `filterNames`를 보는 통합 시험이 없어 필터 이름 조건 `||`를 `&&`로 바꿔도 통과한다. `placeId`만, `artistId`만, 없는 ID를 준 PostgreSQL 검색의 `filterNames`를 견주는 시험을 더한다(HOT-280, drizzle-search-index.ts `#finish`)
- BAT-166 R-695 시험 이의 3: 자동완성 순서가 search.md §4.1('일치 등급 → 판매 상태 → 관심도 → 가나다 → ID')과 다르다. 사전의 차례(`compareMatch`)는 판매 상태·관심도를 보지 않는다(이 묶음이 바꾼 것 아님). 코드를 정본에 맞출지 정본을 고칠지 정한다(services/core-svc/src/modules/catalog/domain/search.ts)
- HOT-307 후보(BAT-165 브라우저 확인 404fb46a에서 찾음, 옛 lane2 '다음 할 일'의 'BAT-171에 넣을 것'에서 옮김): sitemap·robots를 맡은 단계가 없다. 새 단계 HOT-307(wbs 2.10.1 ③ [후보], 0.5일, docs/frontend.md 1509~1513)을 두고, 출시 전 전역 `noindex` 동안 robots 동작을 정본에 먼저 적는다
- BAT-182 때 할 넘김(BAT-052 WIR-03): 좌석 연결의 `auth:'first-message'`(type 17) 대체 길을 지운다(packages/seatmap/src/connection.ts:169·192, packages/seatmap/src/wire.ts:130)
- BAT-182 때 할 넘김(realtime-gw ADR-0297): 4403 닫힘 이유 셋(bad event·bad section·bad frame)을 화면이 갈라 처리한다(packages/seatmap/src/connection.ts) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: bad event·bad frame은 끝내고 bad section과 모르는 이유만 좌석맵을 다시 받는다(connection.ts closeDecision, frontend §4.4.1).
- BAT-182 때 할 넘김(BAT-053 WIR-03): 평시 묶음 간격 100을 굳힌 판정을 계약 경계 'intervalMs ≥ 1000이면 Degraded'로 바꾼다(packages/seatmap/src/connection.ts:24·217)
- BAT-182 때 할 넘김(BAT-053 WIR-05): 다시 열 때 Degraded를 지우고 첫 프레임 전에 live를 알려 배너가 깜박인다(packages/seatmap/src/connection-machine.ts:45, packages/seatmap/src/connection.ts:197) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 다시 붙은 뒤 서버의 첫 간격 알림이 올 때까지 표시를 지우지 않는다(connection-machine.ts).
- BAT-171 감독 예외(고칠 갈래는 감독이 정함): roles-check의 시험 파일 판정(`isTestPath`)에 `tools/web-checks/**/*.mjs`를 넣을지 정한다. 지금은 이름이 `*.test.*`·`*.spec.*` 꼴인 파일만 시험으로 세어, 그 폴더의 시험 도우미(`lib/` 등 `.mjs`)는 구현 커밋이 고쳐도 걸리지 않는다(tools/ci/roles-check.mjs `isTestPath`)
- BAT-171 R-696 리뷰 R171-4 낮음: 보이는 높이 320px 경계 값이 `@custom-variant short-screen`과 html 스크롤 여백의 `@media (max-height: 320px)` 두 곳에 있다. 한쪽만 바꾸면 띠는 풀렸는데 여백은 남는다(검증 B2가 이 어긋남을 실제로 냈다). html 규칙도 `@variant short-screen { … }`으로 써서 값을 한 곳에 둔다(apps/web/src/_app/styles/globals.css:14·42)
- BAT-171 R-696 리뷰 R171-5 낮음: 관제 그래프 `figure data-reflow-exception` 27곳은 예외 상자가 `figcaption`(제목·지금 값 글)까지 덮어 그 글의 잘림·겹침·넘침을 재지 않는다(docs/frontend.md:1599 '예외가 넓으면 그 안의 재배치 결함이 가려진다'). 캡션이 제목·값 글뿐인 곳은 나머지 11곳처럼 `svg`를 감싼 `div`에 속성을 단다(apps/console-host/src/pages/dashboard/ui/board-m.tsx:852 등, 4d63b29e였던 23f1d9b6)
- BAT-171 R-696 리뷰 R171-6 낮음: 재배치 시험의 화면 전용 숨김 거르기 `screenOnly`가 세 벌(tools/web-checks/reflow/reflow.spec.mjs:30·73·121)이라 하나만 고치면 어긋나고, 정본 판정(docs/frontend.md:1598)은 클래스 `.sr-only`만 적는다. 정본에 '계산된 모양(1×1 px 이하로 잘린 절대·고정 위치 상자)'을 더하고 함수를 한 벌로 모으거나 세 벌을 함께 보는 단위 시험을 둔다
- BAT-171 R-696 리뷰 R171-7 낮음: T2와 320/321 경계 시험은 창 크기가 바뀔 때만 여백이 띠를 따라오는지 본다. 글자 간격·글자 확대로 띠가 높아질 때는 하단 띠 세 화면(굿즈·가입·취소)만 다시 잰다. 좌석 화면은 띠 0개도 통과라 좌석 요약 띠의 훅을 빼도 기본값 96px가 덮으면 못 잡는다. 640×400에서 `TEXT_SPACING_CSS`를 넣은 뒤 `expectInsetsCover`를 한 번 더 부르고, 좌석 화면은 요약 띠가 보이면 아래 띠 1개 이상을 단언한다(tools/web-checks/reflow/keyboard.spec.mjs:133~182)
- BAT-171 R-696 검증 놓침 R2b-결제 남은 몫: 결제 하단 띠(`CheckoutClient.tsx`)는 운영 빌드에서 열 길이 없어(가짜 API가 데모 홀드를 몰라 '주문 정보를 불러오지 못했습니다') 브라우저 시험과 브라우저 확인이 없고 소스 검사(`useStickyInset('bottom')` 이름이 띠 `ref`로 넘어가는지, cf991449)만 덮는다. 가짜 API에 결제 데모 홀드를 두어 결제 띠 FE-T18 시험을 연다(budgets/pages.mjs '결제 데모'와 함께)
- BAT-171 R-696 검증 살아남은 표본 가운데 결함이 아닌 것(시험 더할 일 아님, 묶음): V171-07·09a·09c·10은 넣은 변경이 판정 기준을 어기지 않았고, 관제 그래프 예외 속성 빼기·옮기기(V171-12·12all·13)는 `svg.chart`가 `viewBox`로 줄어 판정이 같으며, `SeatMap.tsx`(V171-15b)는 미리보기 전용이다. 다만 docs/frontend.md:1599 '바깥 상자' 규칙을 단언하는 시험이 없고, 조사 화면 `LinkGraph`(investigation-case)는 `REFLOW_PAGES` 밖이다. 화면 목록에 더할지·바깥 상자 소스 검사를 둘지 정한다
- BAT-171 R-696 브라우저 확인 실패(기존 결함, 접근성, 다음 화면 묶음에서 먼저): 본문 바로가기(CMP-065, packages/ds/src/components/WebShell/WebShell.tsx:271 `sr-only focus:not-sr-only`)가 Tab 초점을 받아도 보이지 않는다. 키트 `components` 층 `.sr-only`(packages/ds/src/styles/kit.css:67)의 `clip: rect(0 0 0 0)`을 Tailwind v4 `focus:not-sr-only`가 풀지 못한다(`clip-path`만 푼다). develop(760f465b)에도 있고 WCAG 2.4.7 초점 보임 결함이다(docs/review/browser-check/HOT-381.md) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: WebShell이 SkipLink(.pk-skip-link)를 쓴다.
- BAT-171 R-696 시험 결과(묶음 밖): `node / node`의 services/purchase-svc `test-int/payment-model.int.test.ts` V-T40 집중 경합이 2차 CI 44361082574에서 한 번 실패했다(`expected ['UNKNOWN','APPROVED'] to deeply equal ['UNKNOWN']`). 이 묶음은 purchase-svc를 건드리지 않았다. 흔들리는 시험인지 경합 결함인지 purchase-svc를 맡은 갈래가 가린다
- BAT-171 R-696 CI 흔들림(묶음 밖): 실행 44401816769(`feature/lane2-BAT-171-r3`)의 `node / node`에서 services/core-svc `test-int/seatmap-save.int.test.ts` '시작 파일(main.ts) 조립 > PEAKET_PUBLIC_FILE_DIR이 없으면 뜨지 않고 …' 시험이 '기다리다 시간이 지났다: core-svc 준비'(test-int/media-support.ts:113)로 실패했다. 이 묶음은 core-svc를 건드리지 않았다. 다시 돌려 통과하는지 보고, 되풀이되면 준비 기다림 시간을 core-svc를 맡은 갈래가 본다
- BAT-174 R-699 계획 12(묶음 밖 흔들림, 원인 못 굳힘): services/core-svc `test-int/seatmap-save.int.test.ts` '시작 파일(main.ts) 조립'이 'core-svc 준비' 30초 기다림을 넘겨 실패한 원인은 굳히지 못해 제품 코드는 고치지 않았다. `/ready`는 관리 포트만 열리면 200이라(정본대로) 기다림은 곧 '프로세스가 포트를 열기까지'이고, 의심은 시작 확인(`assertDatabaseRole`)이 검색 묶음 연결 한도 100ms(`SEARCH_POOL_WAIT_MS`, docs/features/search.md §7.2)에 새 연결 맺기까지 걸려 프로세스가 끝나는 것이다(그 밖 후보: 파일마다 `dist` 다시 빌드, `freePort` 경합). 시간 상한은 넓히지 않았다. 이 묶음은 다음에 가리게 시험 기다림(`test-int/media-support.ts` `waitReady`)이 아이가 끝나면 바로 실패하고 실패 메시지에 아이 출력 끝 40줄을 싣게만 고쳤다(bc12e019). 다음 실패 때 출력으로 가르고, 100ms가 자리 기다림만 뜻하는지는 정본을 맡은 쪽이 정한다(BAT-171 R-696 CI 흔들림 줄과 같은 실패)
- BAT-174 R-699 리뷰 R174-4 중간: 해석 판정은 CPU 5초인데 core-svc 데드라인 10초(`seatmap-worker-client.ts` `SEATMAP_DEADLINE_MS`)는 줄 기다림·스레드 싣기까지 센다. 해석 스레드가 CPU를 절반 아래로 받는 파드에서는 무거운 파일이 CPU 5초 전에 데드라인에 걸려 422가 아니라 503 `Retry-After`가 되어 파트너가 통과 못 할 파일을 다시 올린다. 정본에 작업 파드 CPU 가정(해석 스레드가 CPU 한 개를 받는다 [가정])을 적고, docs/verification.md 476줄의 5만 석 측정 때 CPU 한도를 건 컨테이너에서 422가 나는지 본다(services/core-svc/src/seatmap-worker/pool.ts)
- BAT-174 R-699 리뷰 R174-5 낮음: `worker.cpuUsage`는 작업 스레드 하나의 CPU만 세고 V8 도우미 스레드(동시 쓰레기 수거·배경 컴파일)는 넣지 않아, 메모리를 많이 만들고 버리는 파일은 적게 잰다(힙 384MiB·벽시계 10초가 바깥을 막는다). `pool.ts` 4~5줄 주석과 정본(docs/verification.md 476줄·ADR-0257 결정 5)에 '작업 스레드 자신의 CPU만 센다 [가정]'을 적는다
- BAT-174 R-699 첫 검증 놓침 V10(통과 기준 밖): T11 `… 환경 값·실행 인자를 넘기지 않는다`의 `toMatchObject({ env: {}, … })`는 빈 객체라 어떤 env와도 맞아 '환경 값을 넘기지 않는다'를 보지 않는다(이름만 달린 단언). `expect(s.w.options.env).toEqual({})`를 따로 둔다(services/core-svc/test/seatmap-pool-cpu.test.ts:162, 시험 담당 몫) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: worker의 env가 빈 객체인지 toEqual로 따로 본다(seatmap-pool-cpu.test.ts).
- BAT-174 R-699 시험 결과(묶음 밖, 원인 미상): 시험 담당의 로컬 통합 실행에서 `search-bat166.int.test.ts`(BAT-166 묶음의 시험)가 흔들렸다. 처음엔 `SR-T13 ① R166-1 … 연결을 돌려준 뒤에 한다`(시간을 견주는 시험), 다시 돌리자 `HOT-270 …`이 `/v1/search` 503(검색 묶음 대기 시간 초과로 보임)으로 한 번씩 실패했고 세 번째는 10/10 통과했다. 이 묶음이 바꾼 줄에 닿지 않는다. 위 계획 12의 검색 묶음 100ms 의심과 같은 쪽인지 함께 본다(services/core-svc/test-int/search-bat166.int.test.ts)
- BAT-174 R-699 월렛 LCP 기준선: 이 묶음은 Lighthouse 판정을 다섯 번 가운데 값으로 바꾸고 한도(월렛 7,255ms = 기준선 5,804 × 1.25)는 그대로 뒀다. 이 고침 뒤 develop CI 5~10번에서도 월렛 LCP 실패가 남으면 그 실행들의 가운데 값 분포(`budgets-reports` 산출물)로 기준선 다시 잡기 OPEN 문안을 쓴다. 한도 넓힘은 소유자가 정한다(tools/web-checks/budgets/lighthouse-baseline.json)
- BAT-176 R-701 리뷰 R176-1 중간: 알림이면 실패 대신 건너뛰는 부르는 쪽 고리(`tools/web-checks/budgets/lighthouse.spec.mjs` 지표 고리의 `verdict[k] === 'warn'` 갈래, `warnOnly` 모으기, 기록 칸)를 행동으로 보는 시험이 없다. T7(`limits.test.mjs` 'BAT-176 lighthouse.spec.mjs는 판정을 …')은 원문 글 대조라 틀린 고리를 놓치고 무해한 리팩터링에 깨진다. 고리를 `limits.mjs`의 순수 함수(세 지표·한도·`now` → `{ verdict, warnOnly, failures, warnings }`)로 빼 `node --test`로 보고 T7은 그 함수를 부르는지만 본다. (나) OPEN[52] 묶음이 알림을 지울 때 함께 본다 — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- BAT-176 R-701 리뷰 R176-2 낮음: `lighthouse.spec.mjs`가 `loadVerdict`를 기록 파일 쓰기(`writeFileSync`) 앞에서 불러, Lighthouse가 지표를 못 내 가운데 값이 수가 아니면 던져 기록 파일이 남지 않고 잡 요약 표에서 그 화면이 빠진다(실패는 그대로라 알림으로 새지는 않지만 `runs` 원인 자료를 잃는다). 판정에서 던지면 그 지표를 `fail`(까닭 포함)로 적고 기록을 쓴 뒤 실패시킨다 — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- BAT-176 R-701 리뷰 R176-3 낮음: `limits.mjs` `DATE_RE`(`/^\d{4}-\d{2}-\d{2}$/`)·`checkWarnEntry`가 달력에 없는 날(`2026-19-30` 등)을 받아, 글 비교라 그런 오타는 알림을 그해 끝까지 늘린다. `new Date(until + 'T00:00:00Z').toISOString().slice(0, 10) === until`로 실제 날짜인지 보고 T6에 달력 밖 날을 더한다. (나) OPEN[52] 묶음 때 함께 본다 — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- BAT-176 R-701 리뷰 R176-4 낮음: docs/observability.md §11(598줄 '프론트엔드 지속적 성능 예산')의 '다음 기준을 초과하는 PR을 자동으로 막는다 … 적재 지표(LCP·총 차단 시간)'가 예외 없이 남아 docs/frontend.md §5.8 'Lighthouse CI'의 월렛 LCP 임시 알림과 따로 읽으면 어긋난다. 그 문장에 '임시 예외는 docs/frontend.md §5.8(OPEN[52], 늦어도 2026-11-30)' 한 마디를 달고, (나)가 알림을 지울 때 함께 지운다 — 닫음(BAT-177-r2: 알림을 지워 observability 문장이 다시 맞다, ADR-0359)
- BAT-176 R-701 리뷰 R176-5 낮음: `lighthouse.spec.mjs` 경고 글에 되돌릴 날이 두 번 나오고, 알림일 때도 시험 이름 '… 한도 안이다'로 통과해 목록 보고서만 보는 사람은 한도 안으로 읽을 수 있다. 문구는 까닭 한 번 + '한국 시각 그날 끝까지'만 붙이고, 이름은 '한도 안이거나 임시 알림이다'처럼 고친다 — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- BAT-176 R-701 검증 놓침 M7c(중요, 소유자 결정을 지키는 시험의 빈틈): spec이 `fail`도 건너뛰게 바꿔도(`if (verdict[k] === 'warn' || verdict[k] === 'fail')`, `expect.soft` 글은 남김) 단위 시험이 못 잡는다. 그러면 월렛 CLS·총 차단 시간과 다른 일곱 화면의 세 지표가 넘어도 잡이 초록이 되어 OPEN[52] (다)의 '다른 지표·화면은 그대로 막는다'를 어긴다. T7이 `verdict[k] === 'warn'`을 글 조각으로만 찾기 때문이다. 지금 코드에는 이 결함이 없다(PR #38 CI 44421939031에서 다른 일곱 화면 판정이 값과 맞음). 싼 고침은 T7에서 건너뛰는 조건을 정확히 `if (verdict[k] === 'warn') {`로 맞추기, 근본 고침은 R176-1(시험 담당 몫, tools/web-checks/budgets/limits.test.mjs) — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- BAT-176 R-701 검증 놓침 M7d(낮음): spec이 경고 줄 `warnLine(text)`를 부르지 않아도(함수 정의는 남김) 단위 시험이 못 잡는다. 시험 주석·기록 파일·잡 요약 '알림만'은 남아 알림이 아주 숨지는 않지만 계획 1의 표시 넷 가운데 ②(`::warning` 줄)가 빠진다. T7에서 `warnLine(` 부르는 자리가 정의 말고도 있는지 본다(시험 담당 몫, R176-1로 함께 풀림) — 닫음(BAT-177-r2: 월렛 LCP 임시 알림 고리를 지워 뜻을 잃었다, ADR-0359)
- W12-ci-web R-737 리뷰 RV-01 중간: `web / seats` 잡은 BAT-182 뒤 처음으로 타입 검사 다음 단계(단위 시험·운영 빌드·`pnpm run seats`)까지 돈다. CI는 설치 필터로 34개 가운데 일부만 깔므로, 그 단계들에서 새 실패가 나면 이 잡의 몫인지 새 일인지 가를 판정 기준을 seats 잡 주석이나 계획 꼴에 적는다(이번 PR #51·#52에서는 끝까지 초록)
- W12-ci-web R-737 리뷰 RV-02 낮음: 경로 파일 규칙(`web-boundaries.mjs` `routeReexportOnly`)이 다시 내보내는 출처를 보지 않아 `security.test.mjs:27~28` 표본이 konva 금지 하나만 낸다. 정본 `docs/frontend.md` §2.2는 출처(src/_pages·src/_app)까지 말하므로, 규칙이 출처를 보게 바뀌면 이 시험이 같은 꼴로 다시 깨진다. 규칙을 고칠 때 시험 기대를 함께 바꾼다
- W12-ci-web R-737 리뷰 RV-03 낮음: 경로 파일이 받는 꼴 가운데 `export * from 'konva'`와 `import Konva from 'konva'; export default Konva;`는 `security.test.mjs` 표본에 없다(지금도 막히지만 시험이 지켜 주지 않는다). 표본을 더한다
- W12-ci-web R-737 리뷰 RV-04 낮음: seats 잡의 새 의존 빌드 단계(`ci-web.yml` 448행 근처)와 `seed-css/build.mjs` 첫 단계가 같은 빌드를 두 번 한다(각 약 6초). 하나로 줄인다. W12-ci-web 계획 7의 '운영 빌드 단계를 빼면 10분 안팎 준다'는 CI 실측(reflow 39초·budgets 34초)과 맞지 않는다
- W12-ci-web R-737 `web / queue-room` 흔들림: 2026-11-16~21 끝난 58회 가운데 실패 2회, 둘 다 WebKit 여러 탭 시험(`tabs.spec.mjs`, FE-T6 178행 `page.waitForURL` 30초 초과). PR #51·#52에서는 36/36 통과. 원인 후보 (가) 첫 탭을 연 뒤 1.5초 고정 대기 동안 리더가 첫 탭이 아니게 됨 (나) WebKit 여러 탭 멈춤. 실행 44910775075 산출물 `queue-room-checks`의 `error-context.md`로 가른다
- W12-ci-web R-737 검증 남은 위험: 로컬에서 `apps/web/tsconfig.tsbuildinfo`(타입 검사 증분 캐시)가 남아 있으면 의존 dist를 지워도 TS7006이 숨고 오류가 셋만 나온다(끝 코드는 1). 재현할 때 그 파일도 지운다
- BAT-350 R-740 RV350-2 중간: 월렛 등록이 429를 '다시 보내기'로 다룬다. 이 경로 계약의 429는 24시간 한도(`Retry-After: 86400`)라 지금은 닿지 않지만 GAT-020에서 재인증 재발급이 붙으면 닿는다. 그때 정본(docs/features/offline-gate.md §2·ADR-0336)에서 429를 나눈다
- BAT-350 R-740 RV350-3 중간: 서비스 워커 활성화 때 옛 판 문서를 다시 받는 동안(최대 10초 [가정]) 탐색이 기다린다. 공연장의 약한 연결에서 월렛 진입이 늦어질 수 있는데 정본 '남는 한계'(docs/frontend.md §5.4)에 이 지연이 없다. 적거나 기다림을 줄인다
- BAT-350 R-740 RV350-5 낮음: `DeviceQr`의 '이 기기에 키 다시 만들기'가 이미 서버에 등록됐을 수 있는 LOCAL 키도 지워, 새 키를 보내면 '다시 확인 필요'(403)에 갇힌다
- BAT-350 R-740 RV350-6 낮음: 두 탭이 함께 등록 버튼을 누르면 키가 겹쳐 RV350-5와 같은 식으로 갇힐 수 있다(탭 사이 잠금 없음)
- BAT-350 R-740 RV350-7 낮음: `swRevision`과 `deploymentIdOf`가 같은 배포 식별자를 따로 읽는다(빈칸 자르기가 다름). 하나로 모은다
- BAT-350 R-740 RV350-8·V350-1 낮음: 묶인 `sw.js`·실제 브라우저의 캐시 이름 `wallet-shell-{판}`을 단언하는 시험이 없다. 검증 표본 어느 것에도 실패하지 않은 시험 다섯(`pwa-config`·`vector`·`mock-api`·`scanner-device-keys`·통합 `O-T45 ④⑤ Drizzle`)을 겨누는 표본을 더한다
- BAT-350 R-740 V350-2 낮음: 계획과 `services/ticket-svc/test/device-keys-http.test.ts` 주석이 다시 쌓기 전 해시 `a0a652796`을 가리킨다. 정본 좁힘 커밋은 develop의 RV350-1 커밋이다
- BAT-350 R-740 V350-3 낮음: 월렛 `/my/tickets` 첫 JS 161.3kB로 한도 161.6kB(기준선 160.6 + 1)까지 여유 0.3kB다. 다음 월렛 묶음은 첫 JS부터 잰다
- BAT-350 R-740 BAT-350 계획 12: ticket-svc 통합 시험이 `ci-node.yml` 통합 시험 목록에 없어 CI가 돌리지 않는다(갈래 4에 알릴 것). 등록 경로가 취소된 티켓의 ISSUE도 받는다(스캐너가 티켓 상태를 먼저 본다). 폐기된 keyId를 같은 티켓에 다시 등록하면 `keys`와 `revokedKeyIds` 둘 다에 실린다. 스캐너가 33바이트 압축 공개키를 WebCrypto `importKey('raw')`로 세 엔진에서 받는지는 GAT-140 판정 10단계 때 본다. 로컬·CI 빌드는 판이 `wallet-dev` 하나라 캐시 이름이 바뀌지 않는다 — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: ci-node.yml 156행.
- W12-core-rls R-744 RV-01 중간: core_app이 0004의 표 단위 읽기와 `promoter_app_read`(참)로 `promoter`의 모든 칸·모든 행을 읽는다. 수수료율 사본(`commission_rate_bp`)·계약 변경 대기 ID·판매 승인 전 판매자의 연락처·사업자번호까지 팬 경로에서 읽혀 ADR-0320 결정 8의 '팬 경로에서 계약 값 회수'와 뜻이 어긋난다(같은 값이 `event.commission_rate_bp`에도 있다). core_app 읽기를 회차 요약이 쓰는 칸으로 좁힌다(계획 '감독에게' 3 (가)와 같은 줄). ADR-0320 결정 8 대조 필요, 갈래 5 계약 담당과 함께
- W12-core-rls R-744 RV-02 낮음: 시험 AZ-T5 판매자 표 ⑦의 소유자 검사가 이름 여섯만 견준다. 검증에서 소유자를 `core_search`로 바꾸는 변형을 넣어 보니 ⑦은 통과했다(다른 시험 하나는 마이그레이션 사용자가 SET ROLE을 못 해 우연히 깨짐). 시작 검사 `assertDatabaseRole`도 `promoter` 소유자를 보지 않는다(계획 '감독에게' 3 (다)와 같은 줄)
- W12-core-rls R-744 RV-03 낮음: FORCE가 없어 소유자 권한으로 도는 보기·정의자 함수는 행 단위 보안을 건너뛴다. 지금 `promoter`를 읽는 것은 없지만 그렇게 남게 지키는 정본 문장·시험이 없다
- W12-core-rls R-744 검증: 판정 기준 ⑥은 일괄 작업 사용자(`core_maintenance`·`core_search`)에게 권한이 없음을 시험하지 않는다(부분). core-svc 통합 전체를 이 PC에서 한 번에 돌리면 시간 초과·연결 끊김·429로 흔들린다(실패 파일만 다시 돌려 311/311 — lane1-cleanup PRF-168, 이 파일 BAT-174 R-699와 같은 흔들림) — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 일괄 작업 역할 둘이 판매자 표의 어느 권한도 없는지 보는 시험을 더했다(rls.int.test.ts AZ-T5 ⑧).
- W12-core-rls R-744 기존 실패(이 묶음 탓 아님, 갈래 3 몫으로 감독이 맡김): purchase-svc `purchase-migration.int.test.ts` GAT080_0014 CHECK 8≠6, `event-refund.int.test.ts` GAT-110 P3 outbox 넣기
- W12-dt50 R-746 RV-01 중간: 서비스로 조립했을 때 기본 판정 마감 20ms가 가드에 닿는지 결정적으로 보는 시험이 없다. 검증에서 조립이 `timeoutMs ?? 2_000`을 넣는 변형(M7)은 통합·단위 모두 놓쳤고, `timeoutMs`를 떨어뜨리는 변형(M8)은 열림이 날 때만 잡혀 결정적이지 않았다. 단위 조립 시험에 `redis.calls[0]?.deadlineMs`가 20인지 보는 단언을 더한다(`packages/platform/src/service.ts`는 갈래 1 BAT-059 영역 — 감독이 갈래 1에 알림)
- W12-dt50 R-746 RV-02 낮음: `packages/platform/test-int/tenant-rate-limit.int.test.ts` 85·335행 주석이 아직 '20ms 열림은 T8이 본다'고 적는다(지금 T8은 250ms). 주석을 고친다
- W12-dt50 R-746 정본 문구 낮음: `docs/api/guidelines.md` §6·`docs/architecture.md` §4의 '세지 않고 통과'는 실제 동작으로는 '판정에 쓰지 않고 통과'가 정확하다(마감 뒤에 도착한 증가는 서버에 남는다). 위험은 없다
- W12-golden-report R-747 RG-01 낮음: `docs/review/measurements/W7-lane2-review-correctness.md:22`(W7L2-C8) '고칠 방향' 칸에 옛 이름 `test-report-search-golden.json`이 남았다. W7L2-C8을 맡는 묶음이 새 이름 `search-golden-report.json`을 쓴다
- W12-golden-report R-747 RG-02 낮음: 계획 5의 4 `pnpm exec eslint services/core-svc/test/search-golden.test.ts`는 그 파일을 다루는 뿌리 ESLint 설정이 없어 '무시함' 경고만 내고 아무것도 검사하지 않는다
- W12-golden-report R-747 검증 남은 위험 낮음: 보고서 이름이 다시 `test-report*` 꼴로 돌아가도 ASVS 요약 단계가 `continue-on-error`라 잡이 빨개지지 않고 그 단계 끝 코드 2로만 드러난다(계획 2의 (나)·(다)를 버리며 받아들임)
- W12-sr13 R-750 SR13-01 낮음: ③ 끼어듦 단언(`services/core-svc/test/search-bat166-page.test.ts:260`·`:268`·`:274`)이 '`keysOf`가 덩이마다 후보 줄마다 불린다'는 어댑터 안 호출 꼴에 기댄다. 한 요청 안에서 같은 이름의 `keysOf`를 한 번만 부르게 줄이면 답이 같아도 이름 바뀜이 A·B 둘이 되어 빨간불이 난다(거짓 실패 쪽). 260행 주석에 그 전제와 '자동완성 시험 `looked === n`(`:208`)과 함께 바뀐다'를 한 줄 더한다
- W12-sr13 R-750 SR13-02 낮음: 216행 주석은 '중간 결과를 요청 밖에 두면 두 검색의 후보가 빠지거나 섞인다'고 적지만 P12는 섞이기만 하는 꼴(M1b)을 잡지 못한다(두 질의의 맞는 공연이 겹치지 않음). 같은 공연이 두 질의에 함께 맞는 데이터로 중복·남의 후보가 없음을 보는 단언을 더하거나 216행 주석을 '빠진다'로 좁힌다(services/core-svc/test/search-bat166-page.test.ts)
- W12-sr13 R-750 검증 표본 밖 M1b: `#query`가 덩이 배열을 인스턴스 칸에 두고 후보를 읽기 전에 비우면 함께 온 두 검색의 후보가 섞인다. P12는 두 질의의 맞는 공연이 겹치지 않아 잡지 못한다. 같은 공연이 두 질의에 함께 맞는 데이터로 중복을 보는 단언을 더할지(services/core-svc/test/search-bat166-page.test.ts)
- W12-core-idem R-752 RV3 해결: 트랜잭션 안 재생 길을 `services/core-svc/test/shop-replay-in-tx.test.ts`(AZ-T17 ⑥ 여섯)가 메모리 저장소로 탄다. 검증 2에서 그 길의 대조를 하나씩 뺀 표본 여섯을 모두 잡았다(6/6). 결제 시작은 결제창 준비가 저장 함수보다 먼저 도는 차례(RV3)라 그 호출 수는 단언하지 않고 시도·쓰기 0을 본다
- W12-core-idem R-752 RV6 해결: `idempotency-rls` ⑧이 다섯 역할(`core_partner`·`core_app`·`core_ops`·`core_maintenance`·`core_search`)의 TRUNCATE·REFERENCES(표·칸)·TRIGGER 없음을 본다(검증 V8)
- W12-core-idem R-752 RV5 시험 해결: `idempotency-migration` RV5가 빈 글 `eventId` 기록과 변경분 원소를 더해 0041의 '빈 글이 아닐 때만' 조건을 묶는다(검증 V5)
- W12-core-idem R-752 남은 것: RV4 openapi 주문 만들기·부가 상품 404 설명(정본 고침+`gen`), RV7 결제창 결제 식별 칸·통화 대조(또는 '남는 한계'에 적기), OPEN-A 같은 역할 안 계정 묶기, OPEN-B 결제창 값을 저장하지 않는 재생, 정비 연결 역할(BAS-060), ⑧ 소유자를 이름 여섯만 보는 한계(W12-core-rls RV-02와 같은 자리). 이 PC에서 core-svc 단위 전체를 돌리면 CPU 부하 때 5초 시한 초과가 둘(`internal-notify`·`tenant-rate-limit-wiring`) 나고 따로 돌리면 4/4 통과한다(통합의 PRF-168 흔들림과 같은 쪽, 검증 2의 셋째 실행은 779/779 통과). V8·V5 표본 재검사는 Docker 잠금이 갈래 4에 잡혀 검증 2에서 못 했다
- BAT-177-r2 R-775 RV-03 낮음: `limits.test.mjs` T6 ③·T9 ③이 spec 원문 글 대조라 깨지기 쉽다. 판정 고리를 순수 함수로 빼 시험하는 쪽으로 바꾼다
- BAT-177-r2 R-775 RV-04 낮음: `report.mjs` `lighthouseTable`이 값이 수가 아니면(NaN) '한도 안'으로 적는다
- F-02-7 구현 리뷰 IR-11(낮음, 그 밖): 제어 갈래도 `src/runbook-cli.ts`가 대기열 Redis를 먼저 연결해, 대기열 Redis 장애 때 비상 CLI가 명령 파일을 읽지 못한다. RB-35 갈래에서만 Redis를 만들게 나눈다. 또 `command-view.ts`의 `CommandBaseView`가 `runbookCommand`를 omit하지 않아 목록 스키마에 칸이 남고, `viewOf`가 `runbookCommandLine`을 두 번 부르며, `runbook-control.ts`의 `signaturesOf`는 `signature`가 바이트가 아니면 `Buffer.from`에서 던져 16·보안 이벤트 대신 INTERNAL이 될 수 있다(protobuf 경유는 바이트라 지금은 낮음).
- BAT-177-r2 R-775 RV-05 낮음: ADR-0359의 [가정] 크기를 잰 값 49,720B로, '(gzip)'을 gzip·deflate로 고친다
- BAT-177-r2 R-775 RV-06 낮음: 구현 I2 커밋 eb0dd4ab6이 기록 몫인 이 파일의 BAT-176 일곱 줄을 '닫음'으로 고쳤다(내용은 맞아 그대로 둔다, 다음부터 기록 커밋에서)
- BAT-177-r2 R-775 RV-07 낮음: CDN 캐시 열쇠에 `Accept-Encoding`(압축 방식)을 넣는 일을 배포 단계(HOT-450·CDN 설정)에 넘긴다
- BAT-177-r2 R-775 RV-08 낮음(전부터): 자산 확장자로 끝나는 없는 주소는 CSP 없는 HTML 404다
- BAT-177-r2 R-775 검증 남은 것: T8은 chromium만 로컬로 돌렸고(webkit·firefox는 CI), Next.js 쪽 회귀(`compress: false`)는 주입하지 않았다. 내장 브라우저에서 월렛 서비스 워커 등록을 보지 못했다
- F-03-1 R-788 RV-05 낮음: CS 역할에도 접속자(presence)를 보낸다(정본 결정 필요)
- F-03-1 R-788 RV-06 낮음: 콘솔 흐름이 4xx에도 끝없이 다시 연다
- F-03-1 R-788 RV-07 낮음: 위젯 조회 값이 더 새 흐름 값을 덮는다
- F-03-1 R-788 RV-08 낮음: 손으로 쓴 위젯 값 모양(계약 생성물 타입을 쓰지 않음)
- F-03-1 R-788 RV-09 낮음: 열기 전에 끊긴 연결이 최대 15분 남는다
- F-03-1 R-788 RV-10 낮음 남은 것: 0028 `SECURITY DEFINER`, 위젯 흐름 `widgets` 칸 상한
- F-03-1 R-788 재리뷰 R-01 낮음: 빈 번호 기다림의 시작 시각으로 `created_at`(트랜잭션 시작, DB 시계)을 써서 기다림 없이 건너뛸 수 있다
- F-03-1 R-788 재리뷰 R-02 낮음: 한 시간 넘게 쉰 뒤 다시 시작하면 다시 보기 목록이 이미 지운 번호 200개로 찬다
- F-03-1 R-788 태블릿·휴대폰 보드(board-t·board-m)는 실제 값 화면이 없어 고정 자료 그대로이고 원천 연결 전 표지도 없다
- F-03-1 R-788 브라우저 확인 미확인: 'n초 전' 증가, 다시 붙기 `Last-Event-ID` 머리, 실제 로그인·PostgreSQL 길, 파트너 Word 붙여넣기. 닫힘 까닭 지표는 main.ts를 못 고쳐 로그만(F-02-1 합친 뒤)
- F-03-2 R-789 남는 한계: 상태 칸이 없는 WebKit에서 본문이 붙은 오류 응답(예: nginx 404 쪽)은 여전히 `integrity`로 센다(ADR-0361 결정 5)
- F-03-2 R-789 미확인: `build-remote.yml` 실제 실행(푸시 전), 숨긴 탭 30초 화면 확인(내장 브라우저로 숨김 못 만듦), 실제 값 화면의 '접은 위젯 n개 · [모두 펼치기]' 줄 없음, 콘솔 버킷 올리기·수집기는 구간 5
- F-03-3 R-798 못 한 것: 원격 위젯 둘 머리 '자세히 보기'가 위젯 패키지의 목업 주소·noreferrer로 그려짐(apps/widgets 범위 밖), 상태 바 control `unknown`이 ds에 '받지 못함' 값이 없어 배지 없음, 경보 가상 스크롤이 줄 높이 고정이라 접힌 줄 많은 행이 잘릴 수 있음, 판정 POST 멱등 키 저장소 없음, 브라우저 확인·Helm 값·Redis ACL(마지막 날·구간 5)
- F-03-3 R-798 422 권고 사유·core 5초 시간 초과는 원천 이름이 없어 시험하지 않음
- **닫힘(2026-12-16, D16-7: 지금 부르는 곳은 부정 예매 취소 하나뿐이라 고치지 않음)** F-05-2 소유자 확인 후보: 운영자 취소(`OperatorCancelTickets`)가 모두 부정 예매 때문은 아닌데 진행 중 양도 요청의 철회 사유가 `FRAUD_LOCK`(정본 transfer-refund §7.4 ①, ADR-0171)이라, 그 사유를 읽는 부정 예매 화면·알림으로 번질 수 있음
- F-05-2 구현 리뷰 IR-05(중간): `expireOffers`는 요청 행을 잠그고 표 행을 고치는 반면 `eventCancel`·`operatorCancel`은 표 행을 잠그고 요청 행을 고친다. 같은 표에서 만료 고리와 회차·운영자 취소가 겹치면 잠금 차례가 반대라 교착으로 한쪽이 되돌아갈 수 있다. 만료도 표 → 요청 차례로 잠그거나 표를 먼저 잠근 뒤 요청을 다시 본다(data.md §5, architecture §8.7, ADR-0381 ③)
- F-05-2 구현 리뷰 IR-06(중간): 목록 `transferLocked`는 `ticket.fraud_lock_case_id`만 보고 기한이 지나도·받은 사람 표에도 참이며, 목록 `pendingTransfer`도 기한 지난 `OFFERED`를 거르지 않는다. 상세는 `lockActive`·보유자 조건으로 §4.1대로 가른다. 목록 값을 화면이 아직 쓰지 않아 사용자 영향은 작다(계획 §1-3·T5)
- F-05-2 구현 리뷰 IR-07(중간): SCR-041 수락 성공 뒤 위험 띠 '이미 처리된 요청입니다'와 성공 카드가 함께 뜬다. `offerStateOf`가 ACCEPTED를 '처리됨'으로 보내고 실행부가 `accepted`를 따로 켜기 때문이다. 받은 뒤에는 성공 카드만, 이미 받은 요청을 다시 열었을 때만 '처리됨' 띠를 보이게 가른다(d5 §5.23)
- F-05-2 구현 리뷰 IR-08(낮음): 받은 요청 카드가 d5 §5.13의 '양도 요청이 왔습니다 · 공연명 · 수락 기한'과 다르고, SCR-041 받은 뒤의 [[ 이 휴대폰을 입장용으로 등록 ]]이 티켓 상세 링크로만 있다. 구현이 다르면 d5를 고치거나 화면을 맞춘다
- F-05-2 구현 리뷰 IR-09(낮음): 모르는 `status`가 400이지만 type이 `invalid-query`가 아니라 `about:blank`다. `@ContractQuery`가 먼저 거절해 플랫폼 공통 400이 난다(계약·화면이 type을 보지 않아 지금은 문구 차이)
- F-05-2 구현 리뷰 IR-10(낮음): 디버그 줄(`PEAKET_F052_DEBUG=1`일 때 DB 오류 `console.error`)은 이번 구현 커밋에서 지웠다. 남은 것은 없다
- F-05-2 구현 리뷰 IR-11(낮음): 한도에 걸린 뒤에도 429마다 `LIMITED` 행을 하나씩 넣어 계정 하나가 표를 무한히 키울 수 있다. 보존 90일 정리도 구간 5로 미뤘다. 같은 계정의 짧은 창 `LIMITED`를 한 행으로 합치거나 상한을 둔다(ASVS 2.4.1)
- F-05-2 구현 리뷰 IR-12(낮음): 메모리 기기 키 저장소는 돌려주기 뒤 `TRANSFER` 예외가 없다. Drizzle에만 예외가 있어 짝 가짜가 진짜와 같은 계약 시험을 통과하지 못한다. 메모리에도 같은 규칙(티켓 반환 기록)을 넣는다(계획 §10 '짝 가짜')
- F-05-2 구현 리뷰 함께: `WalletLive` 돌려주기 응답 유실 뒤 새 키로 다시 보내면 409 `payer-holds`로 보이는 문구, `transfer-actions.ts` `receivedSnapshotOf` 미사용·`RETURN_CONFIRM_TEXT` 중복, `docs/security/asvs/transfer-refund.md`·d5 §5.14·§5.23·`docs/frontend.md` §4.2.4·`docs/BUILD_ORDER.md` GAT 줄의 남은 갱신
- F-05-3 화면 입구(동결 뒤 몫): SCR-042 [[ 우선 구매하기 ]] → queue-room `priorityGrantId` 왕복이 없다. 서버(Q-T62·S-T37)는 닫았고 화면은 `apps/web` 몫이라 이 기능에서 고치지 않는다. 새 행이 필요하면 감독이 기록 커밋에서 만든다
- F-05-3 구현 리뷰 IR-04(중간): 대조가 `INVALID_ARGUMENT` 행을 다음 틱에도 다시 보낸다. 같은 값은 다시 보내지 않도록 `grantId`+판 표시를 두고, 계약이 고쳐지면 다시 본다(ADR-0385 §1, 계획 D4)
- F-05-3 구현 리뷰 IR-05(중간): 회수 DB 실패에 전용 지표·로그 한 줄이 없다. 일반 500과 `purchase_priority_grant_*` 밖에 남는다. A14의 회수 쪽 표시를 더한다(계획 §1 A14, S-T37 ⑬)
- F-05-3 구현 리뷰 IR-06(중간): 정본·관측 문서의 빈칸 — `seat-hold.md` §5 대조 주기·묶음·`active_order_id` 제외, `data.md` `priority_grant.version`의 USED/EXPIRED 증가, `observability.md` §5 새 지표 이름(계획 D1·D2·D5·D6)
- F-05-3 구현 리뷰 IR-07(낮음): ADR-0385 §4·계획 D7은 local·ci만 대조를 끄는데 구현은 demo도 끈다. demo 합본에서 대조가 조용히 꺼진다. 허용 목록을 ADR과 맞춘다
- F-05-3 구현 리뷰 IR-08(낮음): `queue-svc/test-int/priority-grant.int.test.ts`의 TTL 시험이 실제 시계 150ms 여유를 쓴다. 부하가 크면 `changed: true`가 흔들린다. 가짜 시계나 더 큰 여유로 바꾼다. 구현 담당이 본 1ms 흔들림은 제품 결함이 아니라 이 시험 흔들림으로 본다 — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 기다림 여유를 150ms에서 2초로 늘렸다(priority-grant.int.test.ts).
- F-05-3 구현 리뷰 IR-09(낮음): `purchase_priority_grant_sync_total`을 틱이 아니라 행마다 센다. 계획 D5의 '틱의 결과'와 뜻이 다르고 `changed`도 쓰지 않는다. 지표 뜻을 문서에 맞추거나 틱 단위로 바꾼다
- F-05-3 구현 리뷰 IR-10(낮음): 대조 한 틱이 100개를 차례로 2초 데드라인으로 보내 최악 200초까지 늘어난다. 한 틱 시간 한도나 병렬 상한을 두고, `queue.proto`의 1초 주석과 클라이언트 2초도 맞춘다

- ~~F-05-2 뒤 web reflow wallet-enroll·wallet-live (CI 45267206465)~~ — **닫힘(2026-11-24, 073dc18c3·c3175c7b5)**: wallet-enroll은 live 목록·회차 요약 대역과 UUIDv7 티켓으로 바꾸고, wallet-live O-T52 ⑥은 데스크톱 안내 뒤 [그래도 이 기기에 등록]을 누르게 고쳤다. `web / reflow`·`visual`·`console-csp` 모두 통과(9ebc100ec·c3175c7b5). 남은 것은 서비스 워커가 제어하는 페이지의 등록·갱신을 이 두 시험이 덮지 않는 점(wallet-sw가 따로 본다)
- F-02-3 구현 리뷰 IR-05(중간): 승격 게이트의 운영 변경 범위가 `deploy/envs/prod/`·`deploy/gateways/`·`infra/`뿐이라 `deploy/platform/`(ArgoCD·Rollouts·Kyverno·KEDA·Karpenter·mesh·OTel)·`deploy/policies/`·`deploy/projects/`의 클러스터 애드온 변경이 큰 창에서도 skip된다(정본 devops §8.1 '모든 운영 변경'). ArgoCD deny 창이 실제로 걸리는 구간 5 전에는 이 게이트가 유일한 막이다(tools/ci/freeze-gate.mjs:21-24,86-88) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: freeze-gate.mjs ADDON, 시험 D-T2 ③.
- F-02-3 구현 리뷰 IR-06(중간): S3 일정 읽기에 연결·요청 시간 초과가 없고 `docs/api/guidelines.md` §8·§8.1의 외부 호출 표에도 이 읽기 줄이 없다(§8.7). `maxAttempts: 3`만 있어 S3가 멈추면 10분 달력 실행이 끝나지 않고 30분 SEV2·2시간 승격 차단으로 번진다(services/freeze-calendar/src/adapters/s3-schedule-source.ts:22-32)
- F-02-3 구현 리뷰 IR-07(중간): `guard` 명령이 항상 `LoggingAborter`(dry-run)로 조립되고 `PEAKET_ENV`·`PEAKET_ARGO_ROLLOUTS_URL`·`PEAKET_ARGO_TOKEN`을 쓰지 않는다. 실제 어댑터 전에 운영에서 돌면 중단 0건으로 종료 0이 되므로, 운영에서는 실제 중단 어댑터가 없으면 시작을 거부하는 가드와 시작 조립 시험이 필요하다(services/freeze-calendar/src/main.ts:48-59, logging-aborter.ts:8-10, 계획 §8·§3.2)
- F-02-3 구현 리뷰 IR-08(중간): 핫패스 목록이 `guard.ts`와 `freeze-gate.mjs` 두 곳에 있고 내용이 다르다(게이트는 `deploy/gateways/` 전체·`admission-control` 별칭, 가드는 게이트웨이 가운데 `gw-queue`·`gw-fan`만). 계획 §14 5의 '상수 하나'와 '목록 밖 새 단위는 all'이 지켜지지 않아 새 핫패스 단위는 소형 창에서 보호되지 않고 게이트는 모든 게이트웨이를 과잉 차단한다(services/freeze-calendar/src/guard.ts:17-28, tools/ci/freeze-gate.mjs:28-40,91-96) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: freeze-gate.mjs와 guard.ts의 목록을 맞추고 시험이 견준다.
- F-02-3 구현 리뷰 IR-09(중간): 가드의 달력 원천이 JSON을 캐스팅만 해 `abortAt`이 없거나 잘못된 창을 `NaN`으로 조용히 빼고 `no-window` 종료 0이 된다(게이트의 readCalendar도 abortAt·scale·scope를 보지 않는다). 달력이 깨지면 목록·중단 실패처럼 종료 1로 남겨 fail-closed로 만든다(B14·B16, ASVS 16.5.3, services/freeze-calendar/src/guard.ts:33,97-98, file-calendar-source.ts:9-11)
- F-02-3 구현 리뷰 IR-10(중간): 시작 파일(main)의 분기·필수 환경 값·종료 0/1/2·기본 달력 경로, 실제 `S3ScheduleSource`(client 주입), `runGuardOnce`의 달력 읽기 실패를 시험하지 않는다. 계획 §9의 장애 주입이 포트 가짜뿐이고 '자주 놓친 결함'의 시작 조립 항목이 비어 있다(services/freeze-calendar/src/main.ts, src/adapters/s3-schedule-source.ts, test/f023-*.test.ts, architecture §8.6 4)
- F-02-3 구현 리뷰 IR-11(낮음): 계획 §8의 `freeze_guard_skipped` 이벤트를 내지 않고, `freeze_override_total` 지표도 어디서도 내지 않아 ASVS 16.3.3 행이 `미실행`으로 남는다(감사 stdout 줄은 있다). 지표 노출은 구간 5로 미뤘지만 로그 이벤트 하나는 지금 맞출 수 있다(services/freeze-calendar/src/guard.ts:98, tools/ci/freeze-gate.mjs:217, docs/security/asvs/delivery.md:133) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: guard.ts 108·124행, freeze-gate.mjs 24·305행.
- F-02-3 구현 리뷰 IR-12(낮음): 세 산출물을 원자적으로 쓰지 않고 `revision`을 비교하지 않으며 미래 `generatedAt`·`renderedAt`이 신선도 검사를 통과한다(음수 age). 임시 파일+rename, 판 번호 단조 검사, 미래 시각 거부를 둔다(services/freeze-calendar/src/calendar.ts:313-321,337-340, tools/ci/freeze-gate.mjs:198-200)
- F-02-3 구현 리뷰 IR-13(낮음): `ARGOCD_PROJECTS`가 `deploy/projects/appprojects.yaml`의 아홉 이름을 코드에 옮겨 적었고 시험도 같은 상수와 견준다. 새/이름 바뀐 프로젝트는 deny 창을 못 받고 시험은 통과한다. AppProject 원천에서 읽거나 원천과 대조하는 시험을 둔다(services/freeze-calendar/src/calendar.ts:20-30, test/f023-calendar.test.ts:62, devops §5.2) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: f023-calendar.test.ts가 appprojects.yaml과 견준다.
- F-02-3 구현 리뷰 IR-14(낮음): 되돌리기 판정이 다이제스트 글자만 보고 `image.repository` 변경을 보지 않는다(게이트 단독 CLI는 다른 레지스트리+옛 다이제스트를 통과). `git log` 뒤 커밋마다 `git show`를 띄워 이력을 늘리면 느리다. repository를 함께 비교하고 이력 조회를 묶는다(tools/ci/freeze-gate.mjs:110-134,146-158, devops §8.4, D-T5·D-T33) — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: freeze-gate.mjs가 image.repository를 견준다(시험 IR-02 ④).
- F-02-3 구현 리뷰 IR-15(낮음): `FreezeCalendarStale`의 `runbook_url` 앵커 `#rb-28-변경-동결-창-장애와-복구`가 `docs/infra.md` RB-28 제목('변경 동결 달력 장애와 창 누락')과 다르다. 다른 규칙처럼 §10 런북 목차 앵커를 쓰거나 제목에 맞추고, 시험이 링크 글자를 보게 한다(deploy/platform/observability/rules/freeze.yaml:37, tools/ci/freeze-gate.test.mjs:110)
- F-02-3 구현 리뷰 IR-16(낮음): 계획 §7·구현 메모 §12가 새 패키지의 `services/freeze-calendar/README.md`를 들었지만 파일이 없다. 기능 설명은 `deploy/calendar/README.md` 하나뿐이다. 패키지 README를 더하거나 메모의 파일 목록을 고친다(계획 §7·§12)
- F-02-4 독립 시험 리뷰 TR-16(낮음, 그 밖): 계획 §8 머리의 시험 파일 이름이 `admin-access-log-intake.test.ts`로 남아 실제 `audit-admin-access.test.ts`와 다르고, ASVS `offline-gate.md` 14.1.2·14.2.4·16.1.1·16.4.2·16.4.3 행의 '테스트 결과'가 아직 `미실행`이다. 기록 커밋에서 이름과 결과 칸을 맞춘다.
- F-02-4 구현 리뷰 IR-07(중간, 그 밖): `tools/local/access-log-jobs.mjs`의 ClickHouse·ops 감사 HTTP 호출에 시간 한도(AbortSignal)가 없다. 한쪽이 응답하지 않으면 잡이 끝나지 않아 종료 코드·`lastSuccess`·다음 실행이 멈춘다. 연결·전체 한도를 두고 시간 초과 → 1 시험을 더한다(계획 §11, `docs/api/guidelines.md` §5).
- F-02-4 구현 리뷰 IR-11(낮음, 그 밖): `tools/local/access-log-jobs.mjs:480-482`가 모든 갈래 앞에서 `jobsConfig()`를 불러, `--purge`·`--admin-copy`·`--reapply`가 `jobs.yaml` 없이도 `retention.yaml`만으로 돌 수 있는데 종료 2로 막힌다. `jobsConfig`를 F-01-8 갈래에서만 읽는다.
- F-02-4 구현 리뷰 IR-12(낮음, 그 밖): `tools/local/access-log-jobs.mjs:48-58`·`:279-323`의 `retentionConfig()`가 `backup.snapshotRetentionDays`·`reapplyWindowDays`를 읽지만 `reapply`가 쓰지 않는다. 7일 밖 스냅샷·40일 밖 파기 기록을 실행에서 거르지 않으므로 값을 실행에 쓰거나 '배포 설정 전용'임을 밝힌다.
- F-02-4 구현 리뷰 IR-13(낮음, 그 밖): `tools/local/access-log-jobs.mjs:286-318`의 `--reapply` 두 실행이 겹치면 나중 실행이 없는 파티션 DROP으로 `FAILED`·종료 1이 된다. `purge`처럼 `DROPPED+reconciled:true`로 다루거나 시작 때 존재를 다시 확인한다(계획 §4 멱등, §6 B10). — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: access-log-jobs.mjs 132·262행이 없는 파티션을 DROPPED로 다룬다.
- F-02-4 구현 리뷰 IR-14(낮음, 그 밖): `tools/local/access-log-jobs.mjs:238-253`가 `requestId`·`event`·`result`·`provider`·`failure`를 자르지 않아 `audit-intake.ts:32-49`의 길이 한도(200·32·32·64·32)를 넘으면 그 관리 계정 줄이 2년 사본에서 빠진다. 보내기 전에 전 칸을 한도에 맞추고 긴 값 시험을 더한다.

## F-02-6(동결) 리뷰 중간·낮음
- ~~F-02-6(동결) RV026-11(중간): 계획 게이트 표가 17절·실측과 다르다. `docs/review/plans/F-02-6.md:238·240·279`가 doc-check 경고 12, release 33/5/67, queue 80/80인데 실측은 0/15, 38/0/67, 79/79다. 표를 실측값으로 고친다~~ — **닫힘(2026-11-28)**: 게이트 표를 0/15, 38/0/67, 79/79로 고쳤다
- ~~F-02-6(동결) RV026-12(중간): `ENTRY_DEGRADED`를 제어 gRPC·admission-ctrl이 아니라 엣지 저장소만으로 처리하는 결정이 정본과 아직 맞지 않다. `docs/features/control-tower.md:87·171`은 '대기열 진입 관련은 제어 gRPC → admission-ctrl'이라 하고 `docs/api/proto/peaket/control/v1/control.proto:36-37`의 종류 4 주석도 admission-ctrl이다. 계획 2절 3은 '초안의 어긋남'이라며 주석 정리를 정리 목록 후보로만 둔다. 정본·proto·`docs/api/proto/README.md:115`를 결정에 맞게 고치거나 종류 4를 실제로 쓴다~~ — **닫힘(2026-11-28, 감독 결정)**: `ENTRY_DEGRADED`는 엣지 저장소 `mode:entry`·`EdgeCommandExecutor`가 처리한다. `docs/features/control-tower.md` §3·§5, `control.proto` 종류 4 주석, `docs/api/proto/README.md`를 이 결정에 맞게 고쳤다. `CONTROL_KIND_STATE_DEGRADED=10`은 F-02-7과 겹치지 않게 건드리지 않았다
- ~~F-02-6(동결) RV026-13(낮음): `C-T44 ⑥`의 정본 문구는 원본 그룹 값과 S3 사본 고정만 말한다. 매진 정적 응답은 §5 'CDN 설정 API'의 몫인데 계획이 매진 정적 시험에도 `C-T44 ⑥`을 달아 장부 항목이 정본보다 넓은 것을 덮는 것처럼 보인다. S3 시험만 `C-T44 ⑥`으로 두고 매진은 `F026-CDN`으로 이름 붙이거나 계획에 범위를 명시한다~~ — **닫힘(2026-11-28)**: `C-T44 ⑥`은 S3·원본 그룹 시험만 가리키고, 매진 정적 시험은 `F026-CDN ③·④`로 분리했다

## F-02-6(동결) 구현 기록(2026-11-28)

- **구현 커밋**: `67f011e9f`(가지 `freeze/lane2-F-02-6`). 시험 고정점은 `2767a3207`이고 시험 파일은 고치지 않았다. 계획 `docs/review/plans/F-02-6.md` `## 구현`에 파일·시험·게이트·미실행·남은 위험을 적었다.
- **구현한 것**: 명령 4 `EdgeCommandExecutor`·`WafBlocks`·`MemoryWafBlocks`(CIDR·ASN 적용, 손으로 풀기, ASN 만료 `superseded`/`still-blocked`), 명령 6 `ENTRY_DEGRADED`(엣지 저장소 `mode:entry`), `STATE_DEGRADED`(queue notice `stateDegraded`), `STATE_MIRROR_FIXED`·`SOLD_OUT_STATIC`(CloudFront 설정 가짜, 두 스위치 독립), `AUTO_ACTION` ENTRY_DEGRADED 계약(asyncapi·ADR-0340 보충·생성물), RB-03·RB-04 런북과 `docs/infra.md` §10 색인.
- **게이트**: ops 새 시험 28/28, queue 새 시험 2/2, 기존 ops/control-tower 52/52, queue 79/79, `typecheck` 통과, `lint` 종료 0, `contracts gen:check` 통과, api-client 116/116, doc-check 오류 0·경고 15, ledger 2(자동 시험 2, 빈칸 0), release-scope 38/0/67.
- **미실행·남은 위험**: 실제 AWS WAF·CloudFront·S3·Lambda 호출과 배포, Docker·kind·k6·브라우저는 쓰지 않았다. `STATE_DEGRADED`·`STATE_MIRROR_FIXED`·`SOLD_OUT_STATIC`은 만료가 없어 해제를 잊으면 유지되므로 RB-03·RB-04가 확인·해제를 강제한다. 실제 AWS 설정 검사는 F-09-4 `미실행`이고, `CONTROL_KIND_STATE_DEGRADED=10`은 F-02-7 계약과 합칠 때 맞춘다.

- F-02-7 시험 리뷰 RV027-17(중간): F-02-6 계획이 `docs/api/openapi.yaml` `Command.params`, `packages/contracts`·`packages/api-client` 생성물, ASVS 16.5.2를 건드린다. 두 동결 트랙이 같은 파일·행을 고치므로, F-02-6이 먼저 합쳐질 때 F-02-7이 `Command.params`·16.5.2 문장·생성물을 보존하고 `CommandState.runbookCommand`만 더한 뒤 두 `gen`을 다시 돌리는 차례를 계획 §3에 적었다. 실제 합칠 때 파일·행 충돌을 이 차례로 푼다.
- ~~F-02-7 시험 리뷰 RV027-19(낮음): `deploy/platform/mesh/test/runbook-control-port.test.mjs`의 C-T28 ⑦ 첫 시험은 `AuthorizationPolicy.from.source.principals`만 견주고 같은 규칙의 `ipBlocks`·`namespaceSelector`를 보지 않는다. R23의 '클러스터 밖 ipBlock·모든 네임스페이스 선택자 없음'을 `rule.from` 전체로 단언하게 보강한다.~~ — **닫힘(2026-12-16, F-02-7-cleanup-2026-12-16)**: 시험 `904892ccd`에서 `rule.from` 전체를 정렬한 `deepEqual`로 단언한다. `namespaceSelector` 임시 주입에서 새 단언이 실패하는 것을 확인했다
- ~~F-02-7 시험 리뷰 RV027-20(낮음): 장부 정직성. C-T13은 비상 Job·p99·S3 앵커·복구 편입이 `미실행`인데 시험 이름 `C-T13`으로 장부 '자동 시험'이 된다. C-T7 ②의 새 시험은 서버 `viewOf` 필드이고 화면 [다시 시도]는 기존 `apps/console-host/src/pages/commands/model/card-state.test.mjs`가 맡는다. 완료 보고에서 둘을 '전부 완료'로 세지 말고, console-host 시험을 게이트에 넣거나 결과를 함께 적는다.~~ — **닫힘(2026-12-16, F-02-7-cleanup-2026-12-16)**: 시험 이름·장부는 유지하고(`ledger --batch F-02-7 --require` 통과, 8항목 자동 시험), 계획 `docs/review/plans/F-02-7-cleanup-2026-12-16.md` `## 검증`에 console-host `card-state.test.mjs` 12/12 통과를 적었다. C-T13은 비상 Job·p99·S3 앵커·복구 편입이 `미실행`·`미측정`인 로컬 경로 시험이고 C-T7 ②를 '전부 완료'로 세지 않는다

- ~~F-02-7 구현 리뷰 IR027-11(낮음): `CommandBaseView`가 `runbookCommand`를 omit하지 않아 목록 스키마에 칸이 남고, `viewOf`가 `runbookCommandLine`을 두 번 부른다. 목록에서 빼고 한 번만 계산한다(services/ops-svc/src/modules/commands/inbound/command-view.ts).~~ — **닫힘(2026-12-16, F-02-7-cleanup-2026-12-16)**: 구현 `328a9fce8`에서 `CommandBaseView`가 `runbookCommand`도 omit하고 `viewOf`가 `runbookCommandLine`을 한 번만 계산한다(ops 시험 6/6·27/27). 겹친 `delivery` 계산도 한 줄로 정리했다
- ~~F-02-7 구현 리뷰 IR027-11(낮음): `signaturesOf`가 `signature`가 바이트가 아니면 `Buffer.from`에서 던져 16·보안 이벤트 대신 INTERNAL이 될 수 있다. protobuf 경유는 바이트라 지금은 낮음이지만, 모양 검사로 16을 유지한다(packages/platform/src/runbook-control.ts).~~ — **닫힘(2026-12-16, F-02-7-cleanup-2026-12-16)**: 구현 `328a9fce8`에서 `signature instanceof Uint8Array` 모양 검사를 더해 문자열·숫자·Uint16Array·null 서명을 16·`bundle-malformed`와 보안 이벤트로 거부한다(platform 시험 2/2)

- ~~F-02-7 구현 리뷰 IR027-12(낮음): `services/admission-ctrl/src/runbook-cli-main.ts`의 `LOCAL_ENVS`에 `demo`가 있어 `PEAKET_KMS_ENDPOINT`와 `--param pg=SIMULATOR`를 demo에서도 허용한다. 계획 6.2는 local·ci만이고 payment-svc의 `SIMULATOR_RELEASE_ENVS`도 local·ci라 demo 묶음은 받는 쪽이 거부하는 닫힌 실패다. KMS endpoint 허용을 local·ci로 좁히거나 정본에 demo를 명시한다.~~ — **닫힘(2026-12-16, F-02-7-cleanup-2026-12-16)**: 이미 F-02-7-local(`d600182e6`)에서 `LOCAL_ENVS`·`SIMULATOR_ENVS`를 `local`·`ci`로 좁혔고 `F027L-04`가 demo의 `PEAKET_KMS_ENDPOINT` 거부와 `SIMULATOR` 2를 단언한다. 이번 묶음은 코드·시험을 건드리지 않고 해당 시험 33/33으로 확인했다
- F-06-3 시험 리뷰 낮음(2026-11-26, TR-18~20): `BOOKING_RESTRICTION` 승인 수명주기 시험 문장과 F-04-13 0037의 `reason_code` `FRAUD` 제한(F-06-4 확장 마이그레이션 필요), identity 0041을 쓰지 않는 근거(0003 CHECK·coord 반납), `contracts gen:check` 7파일 stale(구현 첫 커밋에서 `gen`). 계획 `docs/review/plans/F-06-3.md`
- F-06-3 구현 리뷰 IR-15(중간): `MINOR_CONTRACT_CANCEL`의 `evidenceChecked`가 truthy만 보고 `PHONE_VERIFICATION`·`DOCUMENT:<종류>` 허용 값을 검사하지 않는다. 계획 §2.2·transfer-refund §7.2(:466)대로 허용 목록을 두고 시험을 더한다(`services/ops-svc/src/modules/approvals/application/approval-lifecycle.ts:77`) — **닫힘(2026-12-24, CLEANUP-ops, R-1161)**: `isEvidenceChecked`가 허용 값만 받는다.
- F-06-3 구현 리뷰 IR-23(중간): `purchase-svc/migrations/0040_approval_refund.sql`이 만든 `approval_refund` 표를 코드가 읽거나 쓰지 않는다. 실제 기록은 `order_cancellation`에만 남고 Drizzle 스키마·저장소·통합 시험이 없다. 표를 쓸지 지울지 정하고 `docs/data.md`와 코드를 맞춘다
- F-06-3 구현 리뷰 IR-24(낮음): 콘솔 지급 지문 경고가 `digestMatches(digest, digest)`라 언제나 거짓이다. `errorOf` 호출자도 status 0을 넘겨 412를 stale로 읽지 못한다. 지문 경고를 실제 비교 값으로 바꾸고 오류 상태를 넘긴다(`apps/console-host/src/pages/cs-approvals/ui/cards.tsx:23`)
- F-06-3 구현 리뷰 IR-25(낮음): `relatedOrderIds`에 `targetRef`와 같은 주문을 넣으면 `orderCount`가 2가 되어 2인 승인으로 올라가고, `canApprove`는 소명 기한 전·기한 지난 건도 true다. 같은 주문을 합쳐 세고 소명 기한·기한을 `canApprove`에 반영한다(`services/ops-svc/src/modules/approvals/application/approval-lifecycle.ts:82-89`, `domain/approval-lifecycle.ts:151`)
- F-06-3 구현 리뷰 IR-26(낮음): openapi `ApprovalRequest`에 `payeeDigest`가 없고, `docs/features/identity.md:291`의 resultToken 필드 목록에 `ci`가 없으며, `minor-contract-checks`의 `orderIds`에 maxItems 20이 없다. 계약·정본을 구현과 맞춘다 — **닫힘(2026-12-24, CLEANUP-gate, R-1161)**: identity.md의 `resultToken` 칸에 `ci`를 더했다. `orderIds` 상한은 계약을 좁히는 일이라 5절에 적었다.
- F-06-3 구현 리뷰 IR-27(낮음): 계획 `:396`은 시험 고정점을 `b1e5a5fa3`으로 적지만 `07012992d`가 시험 3파일을 +8/-8 고쳤다(다시 보기 4가 시험 이의로 닫음). 고정점을 `07012992d` 이후로 정정하거나 감독 예외를 기록한다
- F-02-5 시험 리뷰 TR-06(중간): 적용 확인 행을 ops-svc 파드 둘이 동시에 볼 때 `FOR UPDATE SKIP LOCKED`로 한 번만 잡는지 시험이 없다(계획 14절 6, ADR-0365 결정 14). 실제 PostgreSQL에서 `CheckSettingsApply` 둘을 겹쳐 `opened` 합 1·경보 1건·행 한 번을 보고, 0026 색인을 `EXPLAIN`으로 확인한다. — **닫힘(2026-12-24, CLEANUP-ops, R-1161)**: `f025-apply-check.int.test.ts`의 F025-APPLY ㉓이 파드 둘을 겹쳐 본다.
- F-02-5 시험 리뷰 TR-07(낮음): `delivery`가 마지막 사건 행(되돌리기·자동 만료)을 보이는지 HTTP에서 단언하지 않는다(계획 B16, ADR-0365 결정 14). 되돌리기·만료 뒤 `applyStatus`·`targetCount`·`unackedTargets`를 새 행으로 본다.
- F-02-5 시험 리뷰 TR-08(낮음): queue-svc 대기 인원을 `seq`·`serving`·`skipped` 한 슬롯에서 한 번에 읽는지(원자적 Lua) 실제 Valkey에서 serving 전진과 겹쳐 재현하지 않는다(계획 8.3). — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 번호 발급과 serving 전진이 이어지는 동안 200번 세는 시험을 더했다(f025-preview-waiting.int.test.ts).
- F-02-5 시험 리뷰 TR-09(낮음): `main.ts` 원문 정규식 시험은 주석 속 죽은 코드로도 통과할 수 있다. TR-01·TR-04의 실제 시작/조립 시험이 생기면 원문 검사는 보조로만 둔다(계획 13절).
- F-02-5 시험 리뷰 TR-10(낮음): core-svc 관제 조치는 `not.toBe(503)`, 내부 경로는 `not.toBe(503)`·`Retry-After` 없음만 본다. 관제는 기대 상태(200 등), 내부는 401/403을 정확히 단언한다(ADR-0365 결정 17). — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 조치는 200, 내부 경로는 401·403을 단언한다(f025-review-flag.test.ts).
- F-02-5 시험 리뷰 TR-11(낮음): 계획 9절은 C-T51을 'PostgreSQL·Kafka'라 적었지만 통합은 후기 저장소를 메모리로 쓴다. **닫음(2026-11-25)**: 계획 9절을 'Kafka(+메모리 후기 저장소)'로 고쳤다(판정은 그대로).
- ~~F-02-5 구현 리뷰 IR-10(낮음): IR-08(중간·통과 기준)과 같은 자리(적용 확인 `alertOpen` 저장 순서)의 중복 지적이다. IR-08을 고칠 때 함께 정리한다(services/ops-svc/src/modules/commands/application/check-settings-apply.ts:43-54)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: IR-08 고침(`edd2c118d`)이 경보 저장 성공 뒤에 `alertOpen`을 열고 실패하면 닫은 채 다음 바퀴에 다시 연다. 기존 `services/ops-svc/test/f025-check-settings-apply.test.ts` `IR-08` 시험이 덮고, 이번 묶음은 코드 변경 없이 F-02-5 ops 단위 141/141 통과를 확인했다
- ~~F-02-5 구현 리뷰 IR-11(낮음): `LOG_LEVEL_SERVICES`·`LOG_LEVEL_RAISED`·`FEATURE_FLAGS`가 `domain/command-params.ts`와 `domain/setting-commands.ts`에 중복이다. 한 곳에서 export해 접수 검사와 사건 꼴이 갈라지지 않게 한다(계획 8.2)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 세 목록을 `domain/command-params.ts` 한 곳에서 정의하고 `domain/setting-commands.ts`가 같은 바인딩을 재내보낸다. `f025-setting-commands.test.ts` `IR-11`이 같은 개체임을 단언한다
- ~~F-02-5 구현 리뷰 IR-12(낮음): queue-svc 대기 인원을 `seq`·`serving`·`skipped` 세 번의 따로 읽기로 센다. 계획 8.3의 같은 슬롯 Lua 한 번(원자적 읽기)으로 바꾼다(services/queue-svc/src/modules/entry/adapters/redis-preview-waiting.ts:13-19)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 같은 `q:{event:E}` 슬롯 키 셋을 Lua 한 번(`evalScript`)으로 읽는다. 단위 시험 `f025-preview-waiting-atomic.test.ts` 3건을 더했다(queue 시험 12/12). 실제 Valkey에서 serving 전진과 겹치는 재현(TR-08)은 별도 정리 항목으로 남는다
- ~~F-02-5 구현 리뷰 IR-13(낮음): openapi `Command.params` 설명에 `LOG_LEVEL {service, level}`·`FEATURE_OFF {flag}`가 없고 `docs/api/proto/README.md` 호출 표에 `PreviewControl` 줄이 없다(계획 7·8.1)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 openapi `Command.params`·`docs/api/proto/README.md` §3·`docs/architecture.md` §3.2를 고치고 `contracts gen`·`api-client gen` 생성물을 함께 넣었다(`contracts gen:check` 통과, contracts 69/69, api-client 128/128)
- ~~F-02-5 구현 리뷰 IR-14(낮음): `ControlPreviewDryRunSource`가 계획 8.1에 없는 사유 `invalid-scope`를 내고, 명령 3에서 purchase/queue 어느 쪽에도 속하지 않는 키를 조용히 버린다. 모르는 키는 `unknown-key`로 남긴다(services/ops-svc/src/modules/commands/adapters/control-preview-dry-run-source.ts:57-75,176-179)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 범위 오류 사유를 계획 8.1의 사유 글 안인 `no-source`로 바꾸고, 명령 3 모르는 키는 받는 쪽에 보내지 않고 `unknown-key`로 남긴다. 기존 ASVS 1.3.6 시험을 보강하고 새 시험을 더했다
- ~~F-02-5 구현 리뷰 IR-15(낮음): `DrizzleSaleRecordCounter`가 '칸이 없으면 no-source'라고 적었지만 실제로는 0을 세거나 던진다. `seat_hold`·`payment_attempt`의 색인을 `EXPLAIN`으로 확인하고 원천 없음의 답(no-source 또는 0034)을 정한다(services/purchase-svc/src/modules/inventory/adapters/drizzle-sale-record-counter.ts:1-23, 계획 14절 3)~~ — **부분 닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 주석을 실제 동작(현재 스키마 칸이 있으면 기록이 없어도 0을 세고, 칸·표가 없으면 던져 `receiver-unavailable`, 이 어댑터는 `no-source`를 내지 않음)에 맞췄다. 색인 `EXPLAIN`과 purchase 0034 필요 판단은 PostgreSQL·Docker 없이 확인하지 못해 남은 위험으로 보고했다
- ~~F-02-5 구현 리뷰 IR-16(낮음): `MemorySaleConfigStore.listOnsaleOpens`가 늘 `scale:null`이라 local·ci 메모리 세계에서는 `LOG_SAMPLING`이 나가지 않는다. 또 `docs/data.md`의 `command_apply_check`·ASVS 1.3.6·2.3.3·control-tower §5 갱신이 구현 범위에 없다(계획 7절 '정본(구현·기록 때)'). 기록 커밋에서 채운다(services/core-svc/src/modules/catalog/adapters/memory-sale-config-store.ts:40-46)~~ — **닫힘(2026-12-16, F-02-5-cleanup-2026-12-16)**: 구현 `defc2e71e`에서 `EventSaleConfig`에 선택 `scale`을 더해 `buildEventSaleConfigs`가 회차 규모를 싣고 `MemorySaleConfigStore.listOnsaleOpens`가 `c.scale ?? null`을 답한다(core 시험 36/36). `docs/data.md` `command_apply_check`·ASVS 1.3.6·2.3.3·control-tower §5 195행도 함께 갱신했다(doc-check 오류 0)

## F-06-8 시험 리뷰(2026-11-27, RV068)

- RV068-13(중간, 그 밖): 계획 커밋 `eaa079320`이 로컬 develop `a565962a8`의 알림 설계 100파일을 통째로 가져왔다. F-06-9/10/11 계획·ADR-0389~0391·ops 알림 API·identity gen·d3/d5·wbs가 F-06-8에 필요하지 않다. F-06-8 정본(notify §4.8·§4.9, ADR-0392·0387·0388, data.md 예매번호·알림 표, openapi `OrderSummary.bookingNumber`, architecture §3.2 notice-view, ASVS notify)만 남기고 형제 기능 문서는 각 동결 가지나 공용 바탕으로 나눈다.
- RV068-14(중간, 그 밖): 계획 §5·§10이 `openapi Order.bookingNumber`를 가리키지만 `Order`에는 그 칸이 없고 `OrderSummary.bookingNumber`(openapi 3049)와 `Ticket.bookingNumber`(729)만 있다. `Order`에 칸을 더할지 `OrderSummary`로 링크를 고칠지 정하고 `gen`을 함께 돌린다.
- RV068-15(낮음, 그 밖): N-T25 가상계좌 시험이 `AWAITING_DEPOSIT → CONFIRMED → CONFIRMED(새 eventKey)`라 정본의 `CONFIRMED → AWAITING_DEPOSIT(입금 오류) → CONFIRMED` 되돌림을 보지 않는다. `AWAITING_DEPOSIT`에서 중복 표를 지우는 결함이 통과한다.
- RV068-16(낮음, 그 밖): B-12 야간 푸시(21:00~08:00 KST에도 바로)를 시험하지 않는다. NOW가 12:00 KST라 야간 시각·`nightPush=false` 구독으로 푸시가 가는지 보는 시험이 필요하다.
- RV068-17(낮음, 그 밖): N-T27 ⑥이 `bookingNo=null`만 보고 `모양이 틀림`(13자리·문자·0으로 시작하지 않음)을 보지 않는다. §4.9.1은 "없거나 모양이 틀리면" 작업을 만들지 않는다.
- RV068-18(낮음, 그 밖): N-T28이 `<form>`·`<iframe>`·외부 `<link rel=stylesheet>`와 `From`/`Reply-To`를 단언하지 않는다. §4.9.2는 폼 없음·인라인 CSS·`From`/`Reply-To`를 정한다.
- RV068-19(낮음, 그 밖): B-09 템플릿 판 되돌림(`templateVersion` v0 → 현재 판 + `notify_template_fallback_total`), B-14 80,000건 경고, 예매번호 없음·모양 틈의 SEV3를 시험하지 않는다. 80,000 경고는 F-06-9 관측 몫인지 이 기능 몫인지 계획에 적는다.

## F-06-8 구현 리뷰(2026-11-27, IR068)

- ~~IR068-10(중간, 그 밖): `trade.orders` 소비자의 `NotificationIntake`가 API `database` 풀(`DrizzleFanNotifyStore(o.appDatabase)`)을 쓴다. `consumerDatabase`(max 2)는 held store와 후기 처리기에만 쓰인다. 확정 사건이 몰리면 API 요청 풀을 소비자가 나눠 쓴다. 소비자 전용 `NotificationIntake`·`DrizzleFanNotifyStore`·held store를 따로 만들어 streaming §2.6의 연결 분리를 지킨다(`main.ts:323`, `notify.module.ts:70`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `main.ts`의 소비자 전용 `bookingConsumerIntake`가 `consumerDatabase`의 `DrizzleFanNotifyStore`·`DrizzleNotifyHeldEvents`·catalog와 `notifyDatabase`의 `DrizzleNotificationIntakeWriter`를 쓰고 `NotifyEventHandler`·`booking` 소비자가 함께 쓴다. API intake의 `bookingHeldEvents(database)` 연결을 뺐고 `docs/streaming.md` §2.6에 소비자 풀 범위를 적었다(핵심 시험 45/45)
- ~~IR068-11(중간, 그 밖): `core-consumers` 10/10은 새 `trade.orders` 소비자를 보지 않는다. K2가 `runKeyedConsumer` 한 번만 보고 `booking`을 넘기지 않아 새 그룹·토픽·처리기·stop·오프셋 커밋을 검증하는 커밋된 시험이 없다. 계획의 일회 실행 대신 시험을 더해 구현을 지우면 빨간불이 되게 한다(`test/core-consumers.test.ts:227-249`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 시험 `dd824c781`의 `core-consumers.test.ts` IR068-11이 `booking`을 넘겨 두 그룹(`peaket.core-svc.ci`·`peaket.core-svc-notify.ci`), 알림 그룹 토픽 `trade.orders`·처리기 동작·소비자 풀 `held`·`maxKeys` 2·`partitionsConcurrently` 1·`commitEveryMs`/`measureHeldEveryMs` 전달·메시지 `partition`/`kafkaOffset` 전달·`started` 대기·`stop` 순서를 단언한다. 구현 변경은 없다(기존 `start.ts` 조립을 고정)
- ~~IR068-12(중간, 그 밖): `OrderResponseBody`에 `bookingNumber`가 없어 Fastify 응답 직렬화가 `orderResponseOf`가 넣은 칸을 버린다. 시험은 `orderResponseOf`를 직접 불러 HTTP를 건너뛰고, `lane2.md`·계획 구현 절은 '201 bookingNumber'를 사실처럼 적었다. openapi `Order`에 칸을 더하고 `gen`을 돌리거나(소유자 결정) 기록에서 그 주장을 뺀다(`orders.controller.ts:72-78,126-132`, `booking-number.test.ts:82`, `lane2.md:26`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `docs/api/openapi.yaml` `Order.bookingNumber`(선택 문자열), `OrderResponseBody` Zod의 `bookingNumber`, `create-order.ts` CREATED 응답의 `bookingNumber`(기존 시험 호환용 `bookingNo` 유지)를 넣고 `packages/contracts`·`packages/api-client` `gen` 생성물 4파일을 맞췄다. HTTP 201·`OrderResponseBody.parse`·openapi 스키마를 시험한다(purchase 53/53, `gen:check` 통과, api-client 128/128)
- ~~IR068-13(중간, 그 밖): 계획 §5(`:196`)이 구현 때 적기로 한 `docs/api/guidelines.md` §8 내부 HTTP 목록·ASVS notify 태그가 없다. notice-view는 `eventId`·`tierIds`를 더했지만 `docs/features/notify.md:406`·`docs/architecture.md:286`는 아직 네 칸/'번호만'이다. 내부 계약과 정본을 함께 넓힌다.~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `docs/api/guidelines.md` §8.1에 notice-view 내부 HTTP 행, `docs/architecture.md` §3.2에 응답 여섯 칸(`phoneE164`는 내부 응답에만), `docs/features/notify.md` E14·§4.9.1을 맞췄고, `docs/security/asvs/notify.md`에 F-06-8 구현 상태 문단과 시험 태그(1.2.1·1.3.7·2.3.3·8.2.1·14.2.1·16.2.5·16.5.2)를 더했다. doc-check 오류 0·경고 23으로 통과한다
- ~~IR068-14(중간, 그 밖): 주문 취소 진행 판정이 `status not in ('CANCELLED','VOIDED')`다. 실제 상태는 `REQUESTED`·`REFUND_PENDING`·`REFUNDED`·`VOIDED`이고 `CANCELLED`는 없다. 끝난 `REFUNDED`도 '진행 중'으로 세어 `CONFIRMED` 주문의 알림을 막을 수 있다. `REQUESTED`·`REFUND_PENDING`만 활성으로 본다(`drizzle-booking-notice.ts:26-33`, `0014_order_cancellation.sql:22`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `drizzle-booking-notice.ts`의 주문 취소 활성 판정을 `c.status in ('REQUESTED', 'REFUND_PENDING')`로 좁혔다. `scriptedDatabase`로 발행 SQL이 두 활성 상태만 보고 `CANCELLED`·`REFUNDED`·`VOIDED`를 보지 않음을 시험한다
- ~~IR068-15(중간, 그 밖): 예매번호 고갈은 카운터만 있고 SEV2 경보 규칙·80,000건 경고·운영 확인 표가 없다. 정본 §4.9.1이 정한 80,000 경고와 계획 B-14의 SEV2를 observability/alert 규칙에 잇거나 F-06-9 몫으로 명시한다(`prom-order-signals.ts:55-59`, `docs/observability.md`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16, 경계 기록)**: 코드·경보 규칙 변경은 없다. 예매번호 고갈 SEV2 경보 규칙·80,000건 경고·운영 확인 표는 F-06-8 계획 §2의 '관측·예산' 경계와 `deploy/platform/observability/alerts/notify.yaml`·`docs/features/notify.md` §11 운영 확인 표가 있는 F-06-9(관측·예산) 몫으로 `docs/review/plans/F-06-8-cleanup-2026-12-16.md` `## 구현`에 명시했다. F-06-8의 `purchase_booking_number_exhausted_total` 카운터·503 처리는 유지한다
- ~~IR068-16(낮음, 그 밖): 이메일 작업과 구독별 푸시 작업을 각각 `store.enqueue`(작업마다 트랜잭션)로 적는다. 계획 §4.2의 '한 트랜잭션'이 아니다. 중간에 죽으면 일부 작업만 남고 Kafka 재처리·dedup으로 이어지지만 한 사건의 작업 셋이 원자적이지 않다. 묶음 enqueue를 두거나 계획 문구를 맞춘다(`notification-intake.ts:170-179`, `drizzle-fan-notify-store.ts:184-190`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `NotificationIntakeWriter.enqueueManyWithInbox`를 더해 Drizzle는 한 트랜잭션, 메모리는 실패 때 스냅숏 복원으로 작업·중복 키·알림함 행을 함께 쓴다. `NotificationIntake.bookingConfirmed`가 이메일·알림톡·구독별 웹 푸시 작업을 이 묶음 쓰기로 적는다(핵심 시험 45/45)
- ~~IR068-17(낮음, 그 밖): `BookingConfirmedHandler`의 `items.flatMap`이 `tierId`가 문자열이 아닌 항목을 조용히 버린다. 빈 배열·일부 항목이면 `seatSummary`가 '좌석 0매' 또는 실제보다 적은 매수로 나간다. 사건 모양이 틀리면 던져 재시도·보류하게 한다(`consumers/booking-confirmed.ts:48-49`).~~ — **닫힘(2026-12-16, F-06-8-cleanup-2026-12-16)**: 구현 `e8763e17b`에서 `BookingConfirmedHandler.handle`이 `items`가 배열이 아니거나 각 항목의 `tierId`가 문자열이 아니면 `trade.orders CONFIRMED 사건 모양이 다르다`로 던지고 intake를 부르지 않는다(핵심 시험 45/45)
- F-06-1 리뷰 RV061-10 중간(기록): 계획 `## 실패 확인`의 "18개 가운데 8개"는 실제 7개(통과 11개)이고 "나머지 10개"는 9+2=11개다. 세부 목록은 맞고 요약 산수만 틀렸다. §2.3의 F-08-5 `무효·미측정`·F-08-9 `판정 못 함(무효·부분)`·F-08-10 `미측정` 라벨도 이 가지의 BUILD_ORDER(셋 다 동결)와 계획·측정 파일에 근거가 없다. 다음 계획 수정 때 7/11과 `동결·미측정`으로 고치거나 감독 보고서를 가리킨다(`docs/BUILD_ORDER.md`, `docs/review/plans/F-06-1.md`)
- F-06-1 리뷰 RV061-11 중간(경계): 동결 마이그레이션을 `0039_merge_notice.sql`로 잡으면 다음 출시 마이그레이션 0039와 번호가 겹친다. ADR-0386 결정 5는 출시 마이그레이션과 같은 번호를 쓰지 말라고 정했고, `services/identity-svc/migrations`가 곧 출시 목록이다. 출시 번호 밖(예: 9001)이나 로컬 전용 폴더로 옮기고 계획 §5·§11을 고친다(`docs/adr/0386-release-scope-and-local-frozen-tracks.md`)
- F-06-1 리뷰 RV061-12 중간(보안): `email_cipher`의 꼴(IV 12바이트·태그 16바이트·암호문), `merge_id` AAD, `key_version`과 키 회전, AES-256 키는 정확히 32바이트(계획의 "32바이트 이상"은 33바이트에서 `createCipheriv`가 던진다)를 정한다. 병합 통지 키를 만들 때 `adapters/config.ts`의 `isLocal`처럼 `PEAKET_ENV`가 없으면 local로 보는 기본값을 쓰지 말고 명시적 local·ci에서만 고정 시험 키를 쓴다(F-05-1 RV-09와 같은 함정, `docs/security/secrets-and-keys.md`, `services/core-svc/src/modules/notify/adapters/config.ts`) — **닫힘(2026-12-24, CLEANUP-gate, R-1161)**: 주소를 저장하지 않는 방식으로 바뀌어 암호 키가 없다(`merge-notice-contract.test.ts`).
- F-06-1 리뷰 RV061-13 낮음(시험): `RecordingSms`·`MemoryMergeNotice`를 포트에 `implements`/`satisfies`로 묶고, `N-T19 ⑦`은 `arrayContaining` 대신 `recipients.calls` 전체를 견주어 `includePhone`이 SMS에만 있는지 본다. SMS에 `includeEmail:false`를 요구하려면 §3.3에 그 규칙을 적고, `ACCOUNT_MERGED_ABSORBED`가 `FAN_NOTICE_KINDS`에 드는지와 계획이 말한 `FakeSmsTransport`·`FileSmsTransport` 어댑터(JSONL, PII 없음)도 시험한다(`services/core-svc/test/notify-channels.test.ts`, `services/core-svc/test/notify-identity-merge-notice.test.ts`)
- F-06-1 리뷰 RV061-14 낮음(동시 실행·운영): `trade.orders`를 법정 탈퇴 후기 파기와 같은 소비자 그룹·파티션 1개·업무 키 2개에 더한다. 대부분 no-op이어도 초당 약 1,500건이 밀리면 16분 뒤 다시 파기 예약이 늦어질 수 있으니, no-op 빠른 길(DB 없음)·소비 밀림 경보·따로 그룹을 둘 조건을 정본에 적는다(`docs/streaming.md` §2.6, ADR-0142·ADR-0278, `services/core-svc/src/consumers/start.ts`)
- F-06-1 리뷰 RV061-15 낮음(그 밖): `account_merge_notice`를 "이름 잠정"이라 적었지만 시험이 그 이름을 박아 두어 구현이 다른 이름을 고를 수 없다. 이름을 확정하거나 시험·정본이 같은 상수를 읽게 하고, 같은 `N-T23 ③`을 쓰는 두 시험은 갈래를 구분할 세부 번호를 붙인다(`docs/review/plans/F-06-1.md`, `services/core-svc/test/notify-identity-merge-notice.test.ts`)
- F-06-6 RV066-12: 계획은 알림톡 worker를 연결하지 않고 `ALIMTALK` 작업을 `DEAD`로 둔다고 했지만 이를 고정하는 시험이 없다. 구현 때 알림톡 `DEAD` 갈래를 시험으로 고정하거나, 연결하면 계획의 '미실행' 표시를 함께 고친다.
- F-06-6 RV066-13: Solapi 문자 어댑터의 `PEAKET_NOTIFY_SMS_RATE_PER_SEC` 토큰 버킷 시험이 없다. B3처럼 SES·Solapi 양쪽 한도 경계를 시험한다.
- F-06-6 RV066-18: `existsSync` 뒤 내보내기 확인만 하고 단언 없이 return하는 갈래(B1·C1·B4 등)가 있다. 파일은 있는데 내보내기가 없으면 그 시험이 조용히 통과하므로, 내보내기 부재를 단언으로 바꾼다.
- F-06-6 RV066-19: A8의 '/local/' 문구 의존, A2 빈 문자열 미검사, C7 256KiB 경계(256KiB·+1) 미검사, B6 알림톡 text 미단언을 정리한다.
- F-06-6 RV066-20: SES SDK 클라이언트를 주입형으로만 두어 `maxAttempts: 1`(자체 재시도 끔) 설정을 시험이 볼 수 없다. 실제 클라이언트 팩토리 설정을 시험하거나 클라이언트 옵션을 노출한다.
- 2026-12-10 FIX-train3(R-1001) 확인: 위 BAT-171 R-696 줄의 purchase `test-int/payment-model.int.test.ts` V-T40 흔들림은 이번 고침과 무관하게 그대로 열려 있다(이번 고침은 ops·deploy·CI 시험만 건드렸다). 다음 실패 때 증거를 모아 갈래 2가 가린다. → 2026-12-10 **R-1002에서 닫음**: 16판 동시 경합은 직렬 가능성·허용 집합(`CONFIRMED`/`COMPENSATING`)만 보고, `issueAck` 먼저·`compStart` 먼저 두 `serial: true` 판이 각 갈래를 결정적으로 관측한다(시험 이름·ID·하네스·제품 불변, 2026-11-22 15:1 관측은 과거 측정으로 그대로 둔다). → 2026-12-11 **R-1021(FIX-train-a-flake)에서 무작위 모델 흔들림도 닫음**: 하네스 `blockedSend`가 상한 찬 `send` 뒤 `next_attempt_at`을 때가 된 채 남겨, 뒤의 `deadlinePasses` 뒤 `restart` 틱이 기한 지난 접수를 `expireCommand` 없이 T11로 실패시키던 명세 밖 상태를 확인 뒤 `FAR_MS`로 되돌려 없앴다(제품 `confirmGateOf`의 T11 판정은 그대로). 시드 `-1539867928`·경로 `5:4:2:9:20:21` 10/10, 52번째 집중 시험 `V-T40 집중(상한·재시작)` 1/1, 파일 52/52 두 번.
- 2026-12-10 FIX-f021(R-1003) 닫힘: admission-ctrl f021-leader-control.int.test.ts의 제어 gRPC 포트 흔들림(freePort()가 예약 없이 고른 포트를 start() 마지막 바인딩 전에 다른 워커·Docker·나가는 연결이 잡아 EADDRINUSE로 파일 26개가 건너뛰어짐, CI 48524954955)을 시험만 고쳤다 — 앱·관리 포트 PORT:0·PEAKET_MANAGEMENT_PORT:0, 제어 포트는 20000~29999 바인딩 검사 도우미(20회). 통제 재현 pre-fix 실패·고친 뒤 경쟁자 16개 통과, 15/15·175/175. 남은 것: 바인딩 검사와 start() 사이의 창·20000~29999를 명시로 노리는 도둑은 PEAKET_ADMISSION_CONTROL_GRPC_PORT=0 제품 변경이 있어야 없어진다(감독 보고, 별도 묶음). f022·f025·f027의 같은 freePort() 패턴도 후속이다.
- 2026-12-11 FIX-f021-sale-rev(R-1004) 확인: 판매 제어 사본 쓰기의 판 비교를 넣어 F-02-1/C-T50의 `F021-SUSP ①` 경주(재개 ack를 낡은 다시 맞춤이 덮던 것)를 닫았다(`F021-REV` 4/4). 위 R-696 줄의 V-T40 흔들림은 이 고침과 무관한 별도 몫(R-1002)이고, `suspended=false` 행 복구는 후속 계획, 전체 purchase 통합 91파일/2,214는 열차 CI 최종 게이트로 남는다.
- 2026-12-10 FIX-test-infra(R-1006) 닫힘: admission `f022`·`f025`·`f027`의 제어 포트 경쟁을 `PEAKET_ADMISSION_CONTROL_GRPC_PORT=0`과 `start()`가 돌려준 실제 `controlPort`로 닫았다(f021 도우미 `controlPortOutsideEphemeralRange`는 만들지 않았다). f022 **17/17**·f025 **4/4**·f027 **16/16**, 명시 포트 f021 **26/26**, admission 통합 **176/176**. `migration-check`의 `concurrent` 정규식도 `CREATE UNIQUE INDEX CONCURRENTLY`를 잡게 넓혀 `migration-check.test.mjs` **30/30**·실제 저장소 `check` 0이다.
- OWNER-decisions-2026-12-16이 찾은 것(전부터 있던 결함, 중간): 결제 화면 미리보기 `?state=입력`이 500이다. `'use client'`인 `apps/web/src/entities/payment/browser.ts`의 함수를 서버에서 그리는 `CheckoutPreview`가 부른다. 실제 화면 `CheckoutLive`는 이 길이 아니다

## COMMENTS-2026-12-16 주석 대조에서 나온 코드 쪽 의심(2026-12-16 재현함)

재현 명령·출력·고칠 설계는 `docs/review/plans/FIX-comment-audit-suspects-2026-12-16.md`에 있다.

- ops-svc `modules/investigations/application/verify-daily.ts`: **닫힘**(결함, 2026-12-16 고침). 판이 `MISMATCH`면 그 판을 쓰는 증거 묶음은 양식 셋 모두 409다(FX-T14 ⑬).
- core-svc `ops-event.controller.ts`·`change-event-scale.ts`: **닫힘**(결함, 2026-12-16 고침). commander 간격 예외는 잠금 전에 재인증 토큰을 본다. 없거나 틀리면 403, 확인하지 못하면 503이다(C-T43 ⑬·⑭).
- purchase-svc `approval-refund.ts`의 `deadlineMs`: **닫힘**(결함 아님). 어댑터 상한이 늘 더 짧아 마감이 같다. 단위를 오해하게 하는 주석만 고쳤다.
- 팬 웹 `ShopResultLive.tsx`: **닫힘**(결함, 2026-12-16 고침). 다시 보이면 이어 묻고, 끝났거나 10분이 지난 결제는 묻지 않는다(SCR-015 결과 ⑥~⑧).

확인하다 새로 찾은 것(이번 범위 밖, 소유자 결정 전에는 고치지 않는다):

- purchase-svc `approval-refund.ts`(A등급, 이중 환불): 여러 주문을 묶은 재량 면제에서 결제 취소 뒤 취소 행 쓰기가 실패하면, 같은 승인을 다시 실행할 때 둘째 주문부터 취소 ID가 새로 만들어져 결제 취소가 한 번 더 나간다. 단위 대역으로 재현했다.
- purchase-svc `approval-refund.ts`(A등급, 환불 막힘): 표가 둘 이상인 주문의 결제 취소가 '결과 모름'이면, 결제에는 합계로 보내고 취소 행은 표마다 나눠 적는다. 환급 실행기의 다시 시도가 같은 취소 ID에 다른 금액을 보내게 된다. 보낸 값과 행은 재현했고, payment-svc가 그것을 `AMOUNT_MISMATCH`로 거절하는 것은 코드로만 읽었다.
- core-svc `change-event-scale.ts`: openapi는 사유가 감사 로그에 남는다고 하는데 받은 `reason`을 쓰는 곳이 없다. 읽기만 했다.
- 관제 화면 SCR-048: `design/d5` '올리기 간격 충돌' 행의 commander [간격 예외로 올리기] 단추가 없다(화면은 `intervalException`을 보내지 않는다). 읽기만 했다.
- core-svc 운영 배포 값: 공개키 묶음 주소 `PEAKET_IDENTITY_JWKS_URL`은 넣었다. 대기열 Redis 주소 `PEAKET_QUEUE_REDIS_URL`은 Secret `core-svc-secrets`에 더할 몫이고, 없으면 재인증이 필요한 셋(간격 예외, 예매자 명단, 배송 명단)이 올바른 토큰도 늘 403이고 시작할 때 알리지 않는다. 발급자 `PEAKET_IDENTITY_ISSUER`는 ops-svc와 같이 코드 기본값을 쓰므로, 운영 발급자를 정할 때 identity-svc와 함께 두 서비스에 넣는다. 첫 운영 쪽 배포 전에 채운다.

그 밖에 남은 것:

- OWNER-sort-notice-2026-12-16(R-1114) 낮음: 320×568처럼 낮은 화면에서 대기실 '순번 안내' 시트가 264px 내려간 채 열려 제목과 안내 앞부분이 바로 보이지 않는다. 첫 초점이 맨 아래 [닫기]로 가기 때문이고 전부터 있던 동작이다(모든 시트가 함께 쓰는 초점 처리, `apps/web/queue-room/src/screens/modals.ts`). 첫 초점을 제목으로 옮길지 본다
- OWNER-sort-notice-2026-12-16(R-1114) RV-02 낮음: `checkout-sort-notice.test.mjs` ④의 사본 찾기가 2026-12-14 글(새 문장이 없는 글)의 사본을 놓친다. 그 시험을 다시 열 때 고친다
- ~~FIX-refund-retry-2026-12-16(R-1117) IR-02 높음(전부터, 돈): 가상계좌 주문의 같은 금액 표 둘에서 한 장 값만 나감~~ FIX-va-refund-settle-2026-12-17(R-1126)이 고쳤다
- FIX-refund-retry-2026-12-16(R-1117) IR-08 낮음(전부터): 한 승인의 행이 `REFUNDED`와 `VOIDED`로 갈려 끝나면 `approval_refund`가 `REFUND_PENDING`에 남는다. 돈에는 닿지 않는다. 자리와 고칠 방향은 같은 계획의 '구현 리뷰' 표
- WEBCHECK-budgets-2026-12-16(R-1115) 낮음: `tools/web-checks/seed-css/css-baseline.json`의 값을 못박은 시험이 없어, 기준선을 올려도 막지 못한다(전부터 있던 빈틈)
- WEBCHECK-budgets-2026-12-16(R-1115) RV-04 낮음: `tools/web-checks/budgets/lighthouse-baseline.json`에 `tbtMs`를 더하면 한도가 올라도 시험이 못 잡는다(전부터 있던 빈틈)
- WEBCHECK-budgets-2026-12-16(R-1115) RV-02 낮음: `lighthouse.spec.mjs`에서 두 번째 측정이 실행 오류나 시간 초과로 끊기면 첫 번째 값까지 기록에 남지 않는다. 실패는 실패로 남는다
- WEBCHECK-budgets-2026-12-16(R-1115) 낮음: 한국어 첫 JS가 기준선보다 작아졌는데 한도는 옛 값이다(CI 49779490725: 공연 상세 188.0kB·한도 203.3, 홈 165.3kB·한도 175.8. 홈은 예산 170kB 안이라 기준선이 필요 없다). 기준선을 낮출지 본다
- FIX-vite-8.3-2026-12-17(R-1120) 낮음(전부터): `packages/platform/test/metric-rules.test.ts` C-T76 ①·②가 원본 전체를 훑느라 바쁜 PC에서 3~7초 걸려 Vitest 기본 한도 5초를 넘는다. 원본을 한 번만 읽게 하거나 그 시험의 한도를 늘릴지 본다
- FIX-vite-8.3-2026-12-17(R-1120) 낮음(전부터): payment-svc `purchase-path-e2e.int.test.ts` V4 ②(승인 응답 800ms 지연)가 CI 49886284265에서 `UNKNOWN`으로 한 번 실패하고 같은 커밋의 다시 돌리기에서 통과했다. 다시 나면 시험의 시간 여유를 본다
- SEATMAP-preload-2026-12-17(R-1121) RV-01 중간: 좌석 화면의 첫 HTML이 싣는 작은 JS 둘(3,630바이트·220바이트)이 빌드의 경로 목록에 없어 대기 중에 미리 받지 않는다. 큰 쪽은 Next.js 화면 틀이라 입장 뒤 왕복 한 번이 남을 수 있다(재지 않은 추정). 공식 20회 전에 목록에 더할지 정한다. 측정 랩은 Vite 화면이라 이 몫을 재지 못한다
- SEATMAP-preload-2026-12-17(R-1121) 낮음: `node lib/docker.mjs budgets`의 목록 붙이기와 `worker` 프로젝트의 보안 맥락 설정(RV-02)을 로컬 컨테이너에서 돌려 보지 않았다
- FE-T27-harness-2026-12-17(R-1122) 정식 측정 전에 정할 것: CPU를 4배 느리게 시켜도 이 PC에서는 5.7~9배 느려진다. 연기 확인의 태블릿 INP는 904~1,552ms로 한도 200ms를 크게 넘었다. 실제 배수를 맞추는 법을 정본에 정한다. 느리게 하지 않은 탭 전환도 64~136ms라 화면 쪽도 본다
- FE-T27-harness-2026-12-17(R-1122) 정식 측정 전에 정할 것: 조작이 30분 뒤에 시작해, 화면을 처음 싣는 몫이 힙 기울기에 시간당 약 1.6%(계산한 값, 한도 5%) 섞인다. 처음 30분 안에 세지 않는 바퀴를 한 번 돌지 정한다
- FE-T27-harness-2026-12-17(R-1122) 중간(전부터): 파트너 판매 현황은 탭을 숨기면 조회를 멈춘다(`apps/partner/src/_pages/sales-live/model/live-poll.ts`). 정본은 5분마다 묻는다고 적는다(frontend §4.4.3, d5 §6.9). 어느 쪽에 맞출지 정한다. 하네스는 숨긴 동안 조회하면 무효로 보므로, 코드를 정본에 맞추면 `run.mjs`도 함께 고친다
- FE-T27-harness-2026-12-17(R-1122) 낮음: 하네스는 PC가 바빴는지 기록하지 않는다. 평상 구간 긴 작업이 나왔을 때 화면 탓인지 다른 프로세스 탓인지 가리지 못한다(연기 확인 한 번에서 6건)
- FIX-gitleaks-seatmap-2026-12-17(R-1124) 낮음(전부터): 통합 시험 `f021-sale-pause-control.int.test.ts` RV-03 ①이 빈 포트 둘을 따로 골라 같은 번호가 잡히면 '앱 포트와 관리 포트가 같다'로 실패한다(CI 49932296731에서 한 번, 다시 돌리기에서 통과). 두 포트를 함께 열어 두고 고르게 할지 본다
- FIX-gitleaks-seatmap-2026-12-17(R-1124) RV-01 낮음: `scan-tools.test.mjs` F081GL ①은 허용 블록의 정규식 한 줄 안에 선택지로 더 적은 다른 값·경로를 놓친다. 그 시험을 다시 열 때 고친다

## FIX-va-refund-settle-2026-12-17 뒤에 남은 환불 작업(2026-12-17 소유자 지시로 내려놓음)

할당량 때문에 이 세션은 FIX-va-refund-settle-2026-12-17까지만 했다. 근거와 재현은 `docs/review/plans/FIX-va-refund-settle-2026-12-17.md` §9와 ADR-0474에 있다.

고치기로 소유자가 승인했고 시작하지 않은 것. 이 차례대로 한다:

- ~~**굿즈 취소 503**(높음, 재현함, 2026-12-17 승인 "바로 다음에 고치기"): core-svc `GrpcMerchPayments.getPayment`가 `virtual_account`의 null을 읽다 던져, 실제 payment-svc와 이으면 카드·가상계좌 모두 굿즈 취소가 되지 않는다. FIX-va-refund-settle-2026-12-17가 들어간 뒤에만 고친다(먼저 고치면 굿즈의 이중 환불 길이 열린다). 굿즈 이음 시험은 지금 이 읽기만 대역이므로, 고친 뒤 대역을 빼고 취소부터 환불까지 본다.~~ — **닫힘(2026-12-17, R-1127)**: core-svc 실제 `GrpcMerchPayments.getPayment`가 실제 payment-svc 응답에서 `virtual_account`가 없는(`null`) 결제를 '가상계좌 안내 없음'으로 읽고 `virtualAccountPaid`를 그대로 지킨다. 굿즈 이음 시험 `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts`는 `getPayment` 대역을 걷어 내고 실제 어댑터로 카드·입금이 끝난 가상계좌의 굿즈 취소부터 환불까지 본다(78개 통과). 아래 2번(회차 취소 환불 멈춤)은 열려 있다.
- ~~**회차 취소 환불이 조용히 멈춤**(높음, 일부 재현, 2026-12-17 승인 "이어서 고치기"): 환불 계좌를 다시 받은 뒤 결과를 모르면 환급 실행기가 회차 취소 행을 집지 않아 `REFUND_PENDING`에 남는다. 팬이 계좌를 다시 넣을 수 없고 CS 건도 열리지 않는다(이 둘은 코드로만 읽음).~~ — **닫힘(2026-12-17, R-1128)**: 환급 실행기 `dueRefunds`가 항목이 `ACCOUNT_PENDING`이고 계좌 대기·실패 표시가 없으며 `next_refund_at`이 지난 회차 취소 행을 `eventOwned`로 집어 계좌 없이 같은 시도 번호로 조회·재시도하고, `updateStatus`·`markRefundFailed`가 같은 트랜잭션에서 그 항목을 `REFUNDED` 또는 `FAILED`·`failure_case_at`으로 끝낸다. 실패는 회차 취소 행에 일반 '환급 실패' 건을 열지 않고 일괄 환불 실행기 틱 끝에서 CS '일괄 환불 실패' 건 하나만 연다. 소유자 승인 항목 두 건은 모두 닫혔고, 출시 전에 소유자에게 다시 물을 것과 아래 낮음 줄은 열려 있다.

출시 전에 소유자에게 다시 물을 것:

- ~~운영 일일 대사를 켜는 차례. 지금 `prod`는 온세일 일정이 없어 대사가 꺼져 있고, 그동안 이 묶음의 대사 경보도 나오지 않는다.~~ — **닫힘(2026-12-18, R-1130)**: 운영(prod) payment-svc 릴레이가 core-svc 내부 `GET /internal/v1/events/onsale-opens`를 읽는 `HttpCoreOnsaleCalendar` 어댑터로 온세일 창을 판정하고, `deploy/workloads/payment-svc/values.yaml`에 `PEAKET_CORE_HTTP_URL` 값을 더해 대사 일을 켠다(ADR-0476).
- ~~운영 도구 묶음: 어긋난 원장 정리, 안 나간 것이 확인된 환불의 재전송, 결제사 단건 조회 원문 보기. 지금은 RB-19가 확인과 보고에서 끝난다.~~ — **닫힘(2026-12-18, R-1132)**: 운영 콘솔에 결제사 단건 조회 원문 보기(민감 키 가림·32KiB 상한·열람 감사), 안 나간 것이 확인된 환불 재전송(같은 취소 ID·같은 시도로 재장전), 어긋난 원장 정리(도메인 확인과 함께 한 번 보정) 셋을 더했다. 돈을 움직이는 둘은 2인 승인·재인증·감사·멱등 키·결과 기록을 지키고, ADR-0477·마이그레이션 넷·계약 생성물·콘솔 패널과 카드가 들어갔다(시험 통과, Docker 통합 시험은 미실행).
- ~~불변식 검사 P7(이중 환불·덜 준 환불, B등급).~~ — **닫힘(2026-12-18, R-1131)**: 검사기에 P7(취소 행과 결제 원장을 두 방향으로 견주어 이중 환불·덜 준 환불)과 P8(결제사 취소 합과 결제 원장)을 더해 불변식 19개가 되었고, v0 검사 뷰에 필요한 칸을 더했다(`docs/review/plans/FIX-invariant-p7-refund-2026-12-18.md`).
- ~~대사 완료 원장의 환급액이 두 배로 잡히는 문제(중간, 실제 돈은 맞음).~~ — **닫힘(2026-12-18, R-1129)**: `DrizzleReconciledLedger`가 같은 결제·같은 취소 ID 사슬에서 시도 번호가 가장 작은 `CANCELED` 행 하나만 세어 표시용 `CANCELED` 행을 빼고, 다른 날 표시 행도 실제 환급의 날짜에만 센다.
- ~~RB-19의 [가정] 값(두 번째 영업일 18시, 24시간)과 실제 토스·포트원 화면 확인.~~ — **닫힘(2026-12-18, DOCS-pre-release-checklist-2026-12-18)**: D18-5대로 24시간·두 번째 영업일 18시·영업일 10시와 17시 재확인을 운영 보수값으로 확정하고 코드·런북의 `[가정]` 표시는 유지한다. 실제 토스·포트원 가맹 계정이 생긴 뒤 콘솔 화면과 단건 조회 응답을 확인하는 항목은 `docs/review/pre-release-checklist.md`에 남겼다.

2026-12-18 소유자 결정 다섯은 `docs/lanes/owner-decisions-2026-12-18.md`에 적었다. 위 1·2·3·4번은 코드 묶음으로 닫혔고 5번도 이 문서 묶음으로 닫혀, 다섯 항목 모두 닫힘을 기록했으며 운영 확인 항목은 `docs/review/pre-release-checklist.md`에 모았다.

낮음: 멈춘 결제가 많고 결제사가 단건 조회에만 답하지 않으면 대사가 한 건에 40초 남짓씩 기다린다(구현 재검토의 참고).
- 낮음(전부터, CI 실행 50024809101에서 한 번): `services/queue-svc/test-int/valkey.ts`의 `startValkey`(클러스터 모드)는 첫 `PING`이 거절되면 다시 묻지 않고 던진다(`execFileSync`가 던져 기다리는 반복이 돌지 않음). 거절을 '아직 안 켜짐'으로 보고 다시 묻게 한다. — **닫힘(2026-12-24, CLEANUP-seat, R-1161)**: 첫 PING이 거절되면 안 켜짐으로 보고 다시 묻는다(services/queue-svc/test-int/valkey.ts).

## FEAT-partner-shell-account-2026-12-22 뒤에 남은 일(2026-12-22, R-1134)

- ~~파트너 알림함: 저장소·API·화면이 없어 실제 화면에서 알림 버튼을 뺐다(ADR-0508 결정 5). 다음 묶음에서 만든다.~~ — **닫힘(2026-12-22, R-1135)**: ADR-0509로 만들었다.
- 출시 전 필수: payment-svc 배포 값이 모자라 이대로면 운영에서 시작을 거부한다. `PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PROMETHEUS_URL`·`PEAKET_WEB_ORIGIN`·`PEAKET_PAYMENT_POD_COUNT`가 `deploy/workloads/payment-svc/values.yaml`에 없고, `deploy/envs/{prod,staging,demo}/payment-svc.yaml`도 아직 없다. local·ci 밖에서 넷이 없으면 오류를 던지는 자리는 `services/payment-svc/src/start.ts`와 `config.ts`다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: deploy/workloads 값과 start-env.yaml·start-env.test.mjs. 환경별 값(파드 수·웹 출처·토스 클라이언트 키)은 목록에 적었다.
- 출시 전 필수(기록하며 찾음): core-svc도 `PEAKET_IDENTITY_FAN_JWKS_URL`이 없으면 local·ci 밖에서 시작을 거부하는데(`services/core-svc/src/modules/shop/adapters/grpc-fan-reauth.ts`) `deploy/`의 배포 값 어디에도 없다. payment-svc의 `PEAKET_IDENTITY_JWKS_URL`도 배포 값에 없다. 이것은 시작은 되지만 정산 계좌 변경의 재인증이 '쓸 수 없음'으로 닫힌다.
- 로컬 결제 서버(`tools/local/dev-stack.mjs`의 `payment`)에 `PEAKET_OPS_HTTP_URL`·`PEAKET_CORE_HTTP_URL`이 없다. 운영 서버·공연 서버에 묻는 정산 기능이 로컬에서는 '쓸 수 없음'으로 닫힌다. `PEAKET_CORE_HTTP_URL` 몫은 닫혔다(2026-12-23, FEAT-partner-merch-money-2026-12-23). `PEAKET_OPS_HTTP_URL`은 남아 있다.
- 로컬 공연 서버(같은 파일의 `core`)에 `PEAKET_IDENTITY_FAN_JWKS_URL`이 없다. 굿즈 계좌 취소의 재인증을 확인하지 못해 늘 403 `reauth-required`다. — **닫힘(2026-12-24, CLEANUP-gate, R-1161)**: `dev-stack.mjs:766`·`:783`에 있다.
- 확인하지 않은 것: 실무자가 관리자 전용 쓰기를 실제로 보냈을 때의 403, 첫 화면 자바스크립트 크기의 공식 예산 검사(`tools/web-checks`), 휴대폰·태블릿 폭.

## FEAT-partner-inbox-2026-12-22 뒤에 남은 일(2026-12-22, R-1135)

- ~~다음 묶음: 정산서 통지·지급 완료·이의 결과·KYC(지급대행의 판매자 확인), 회차 취소 판정, 긴급 공지 알림을 같은 알림함에 더한다(ADR-0509 결정 4). payment-svc의 사건을 core-svc가 받는 길과 ops-svc의 새 입구가 필요하다.~~ — **일부 닫힘(2026-12-22, R-1138)**: 정산서 통지·정정·이의 기각·지급 완료와 회차 취소·연기 판정은 이었다(ADR-0517). 긴급 공지는 R-1139에서 이었다(ADR-0518). KYC는 지급대행을 켜는 묶음에 남았다.
- ~~로컬 판매 승인이 503 `payout-holder-lookup-unavailable`로 막힌다. 로컬 결제 서버의 `PEAKET_PG_PORTONE_URL`이 `http://http://127.0.0.1:28085`가 되기 때문이다. `tools/local/demo-objects.mjs`가 이미 `http://`가 붙은 결제사 흉내 서버 주소를 넣는데, `tools/local/dev-stack.mjs`의 주소 바꾸기 표(`HOST_MAP`)가 `http://`를 한 번 더 붙인다.~~ — **닫힘(2026-12-23, R-1146)**: 주소에 `http://`를 한 번만 붙인다. 로컬에서 판매 승인 요청이 202로 끝난다(감독 확인). 관제의 승인은 다음 줄 때문에 아직 막힌다.
- 로컬에 토스 지급 설정이 없어 판매 승인이 422 `sale-review-pg-unavailable`로도 막힌다. 앞의 주소를 고쳐도 이것이 남는다.
- 낮음(전부터, 코드로만 봄): 팬 알림함의 커서(다음 쪽을 가리키는 값)에 JavaScript 날짜가 담지 못하는 큰 시각을 넣으면 400이 아니라 500이 날 수 있다. `services/core-svc/src/modules/notify/domain/notification-inbox.ts`의 `decodeNotificationInboxCursor`가 안전한 정수인지만 보고, 날짜의 한계(8.64e15 밀리초)를 넘는지는 보지 않는다. 파트너 알림함은 `decodePartnerInboxCursor`가 걸러 400을 준다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: notification-inbox.ts, notify-inbox-http.test.ts.
- 확인하지 않은 것: 승인·판매자 변경·웹훅·지급 연기 알림의 실제 화면, 화면을 켜 둔 채 1분 뒤 자동 갱신의 실제 모습, 키보드 초점과 Esc, Squawk(CI가 돌린다).
- 로컬 DB에 '알림함 확인용 공연' 한 줄이 반려 상태로 남아 있다.

## FEAT-partner-settlement-live-2026-12-22 뒤에 남은 일(2026-12-22, R-1136)

- ~~다음 작은 묶음에서 고친다: 정산·명단의 판매 요약과 부정 예매 탭이 25초 넘게 '불러오는 중'에 머문다(로컬 서버에서 봄). 로컬에는 통계 저장소가 없어 ops-svc가 503과 `Retry-After: 60`(60초 뒤에 다시 물으라는 머리)을 준다. 공용 클라이언트 `packages/api-client/src/client.ts`는 그 시간을 그대로 기다렸다가 다시 보내느라 그동안 화면에 실패를 알리지 않는다. 서명하는 구매 요청에만 기다림의 상한(`SIGNED_RETRY_WAIT_MAX_MS`)이 있고 나머지 요청에는 없다.~~ — **닫힘(2026-12-22, R-1137)**: 요청 하나의 자동 재시도 기다림을 모두 합쳐 10초 [가정]로 묶었다(ADR-0515).
- ~~회차 취소·연기 요청 화면이 취소된 회차에 '취소됨'을 붙이지 못한다(코드로만 봄). `apps/partner/src/_pages/cancellation-request/ui/LiveCancellationRequest.tsx` 198행이 `'CANCELED'`와 견주는데 계약 값(`docs/api/openapi.yaml`의 `EventStatus`)은 `CANCELLED`다.~~ — **닫힘(2026-12-22, R-1138)**: 계약 값 `CANCELLED`와 견준다(PS-18).
- 한계: 정산·명단 화면을 연 채 지금 주소와 같은 `?round=`로 다시 가면(정산 알림을 두 번 누르는 때) 화면이 바뀌지 않는다. 그 사이 다른 탭이나 회차를 골랐어도 그대로다. `?round=` 값이 바뀔 때만 [정산서]에서 새로 시작한다. 정산 알림을 이은 R-1138에서는 그대로 두기로 했다(계획 §4). 회차 취소 화면도 같다.
- 확인하지 않은 것: 정산서가 있는 회차의 실제 화면, 이의 제기, 명단 내려받기 파일, 취소된 회차의 실제 화면(시험으로만 봄), 키보드 초점.

## FIX-api-client-long-retry-2026-12-22 뒤에 남은 일(2026-12-22, R-1137)

자리와 줄 번호는 이 묶음의 끝에서 본 것이다. 503을 '없음'처럼 보이는 자리는 코드만 읽고 찾았고 모든 화면을 다 읽은 것은 아니다(계획 `docs/review/plans/FIX-api-client-long-retry-2026-12-22.md` §6.4).

- 굿즈와 티켓 추가 상품의 결제 시도가 누를 때마다 새 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호)를 쓴다(전부터). `apps/web/src/_pages/shop-checkout/ui/ShopCheckoutLive.tsx` 239행, `apps/web/src/_pages/ticket-addons/ui/TicketAddonsLive.tsx` 218행. 계약과 core-svc 주석은 앞 시도를 '대체됨'으로 닫는다고 하므로 이중 결제로 이어지지 않는다고 보지만, 트랜잭션 코드는 확인하지 않았다. 실패가 일찍 보이므로 조금 더 자주 생긴다. 티켓 결제처럼 키를 지키게 한다.
- 결제 결과 조회의 30초 한도 빈틈(코드로만 봄): `apps/web/src/_pages/booking-result/model/result-runtime.ts`의 `POLL_TIMEOUT_MS`는 요청 코드의 기다림까지 합쳐 30초에 끊는다. 서버가 20초 넘게 붙잡았다가 503을 주면 기다리는 도중에 끊겨 `Retry-After`를 잃고 0.5~1.5초 뒤 되물을 수 있다. 되묻는 화면의 자동 재시도를 끌지, 30초를 시도마다 잴지 정해야 한다.
- 503을 '없음'처럼 보이는 자리(이 묶음과 상관없이 전부터):
  - ~~파트너 판매 정책 `apps/partner/src/_pages/sale-policy/ui/LiveSalePolicy.tsx` 51행·206행: 명단을 못 읽으면 '올린 명단이 없습니다'.~~ — **닫힘(2026-12-23, R-1144)**: 실패를 따로 알리고 명단만 다시 읽는다(ET-01, ADR-0520).
  - ~~파트너 상품 정산 `apps/partner/src/_pages/product-builder/model/settlement-live.ts` 103행, `apps/partner/src/shared/api/problem.ts` 53행: 503을 아직 만들지 않은 기능으로 보아 '결제사 지급대행 연결이 아직 없습니다'. 다시 읽는 버튼이 없다.~~ — **닫힘(2026-12-23, R-1150)**: 실패를 사실대로 알리고 다시 읽는 버튼을 둔다(MS-16).
  - 관제 계약 조건 승인 `apps/console-host/src/pages/cs-approvals/ui/ContractApprovalCard.tsx` 52행: 목록을 못 읽으면 카드가 사라져 기다리는 승인이 없는 것처럼 보인다.
  - 관제 CS 처리함 `apps/console-host/src/pages/cs-inbox/ui/ConnectedPage.tsx` 178행: 이어진 승인을 못 읽은 것과 없는 것을 같은 값(null)으로 둔다.
  - 팬 문의하기 관련 주문 `apps/web/src/_pages/inquiry-new/api/orders.ts` 19~22행: 티켓·굿즈 가운데 한쪽만 실패하면 알리지 않고 그쪽 주문만 빠진다.
  - 팬 홈 찜한 공연 `apps/web/src/_pages/home/ui/HomePersonal.tsx` 181행: 못 읽으면 줄이 사라진다.
  - 팬 예매 제한 `apps/web/src/entities/me/restriction-store.ts` 37행: 못 읽으면 제한 없음으로 본다. ADR-0213 결정 2가 정한 동작이라 고칠 일이 아니라 알아 둘 일이다.
- 팬 후기 목록은 읽지 못하면 '지금은 후기를 볼 수 없습니다'만 보이고 다시 읽는 버튼이 없다. `apps/web/src/widgets/reviews/ui/ReviewModalsClient.tsx`의 `listProblem`(177행). 공연 상세의 후기 요약 `apps/web/src/_pages/event-detail/ui/DetailReviews.tsx` 113행도 버튼이 없다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: ReviewModalsClient.tsx 620행에 [다시 불러오기]가 있다.
- 확인하지 않은 것: 팬 후기 쓰기와 결제 결과 화면의 실제 브라우저 확인, 관제 화면에서 새로 바로 보이게 된 503, 파트너 첫 화면 자바스크립트 크기.

## FEAT-partner-inbox-settle-2026-12-22 뒤에 남은 일(2026-12-22, R-1138)

- ~~로컬 개발 서버에서 총괄(commander) 계정이 패스키 설정이 없어 관제 콘솔에 로그인하지 못한다(503 `admin-login-unavailable`).~~ — **바로잡음(2026-12-23, R-1139)**: 틀린 기록이었다. 그 503은 한때의 오류였고 원인은 확정하지 못했다. 총괄 계정은 로그인이 된다.
- ~~회차 취소 화면에서 회차를 빨리 바꾸면 늦게 온 앞 회차의 상태 답이 지금 회차의 것을 덮을 수 있다(코드로만 확인). `apps/partner/src/_pages/cancellation-request/ui/LiveCancellationRequest.tsx`의 `loadStatus`가 답이 왔을 때 아직 그 회차를 보고 있는지 확인하지 않는다.~~ — **닫힘(2026-12-23, R-1144)**: 마지막에 고른 회차의 상태만 보인다(ET-18).
- 이 묶음 전부터 실패: `deploy/workloads/test/notify-sender.test.mjs`의 GAT-250 F-06-6 ⑳. 부르는 쪽이 하나이길 바라는데 메시(서비스 사이 통신 규칙) 원천에는 셋이 있다. 시험과 원천 가운데 어느 쪽이 맞는지 정해야 한다.
- 로컬 DB에 굿즈 결제는 `APPROVED`인데 core-svc 주문은 `CREATED`로 남은 것이 1건 있다(2026-12-21에 생김, 까닭 미확인).
- 보낼 판정 알림을 고르는 질의의 실행 계획(DB가 어떤 순서로 찾는지)을 재지 않았다. `docs/data.md` §5.1의 기대 계획은 [추정]이다.
- 총괄의 반려는 API로 확인했다(2026-12-22 23:46 KST): 연기 요청을 실제로 반려(200)하니 60초 만에 파트너 알림함에 도착했고, 누르면 그 회차가 골라졌다.
- 확인하지 않은 것: 총괄이 관제 화면에서 눌러 반려하기, 확정 알림, 정정·이의 기각·지급 완료 알림의 실제 화면(시험으로만 봄), `dev-stack.mjs`가 payment-svc 릴레이를 스스로 띄우는 것(다음에 개발 서버를 다시 켤 때 본다).
- 로컬 DB에 '소극장 뮤지컬' 셋째 회차의 연기 요청이 반려 상태로, 그 알림이 알림함에 남아 있다.

## FEAT-partner-urgent-notice-2026-12-22 뒤에 남은 일(2026-12-23, R-1139)

- ~~결함(이 묶음 전부터): 알림 발송기의 DB 역할 `core_notify`로 팬의 알림 신청을 고치면 권한 오류(42501)가 난다. core 0086이 `notification_subscription`에 `channels` 칸을 더하면서 이 역할에 고치기 권한을 주지 않았는데, `services/core-svc/src/modules/notify/adapters/db/drizzle-fan-notify-store.ts`의 `saveSubscription`이 늘 그 칸을 쓴다. `services/core-svc/test-int/fan-notify.int.test.ts`의 N-T19 ⑧이 이것으로 실패한다. 지금 코드에서 `saveSubscription`을 부르는 곳은 팬이 신청을 바꾸는 길(`core_app`)뿐이라, 발송기가 보낸 횟수나 끝남을 적기 시작하면 실제로 막힌다(코드로만 확인). 권한만 더하면 발송기가 사용자가 고른 채널을 옛 값으로 덮어쓸 수 있으므로, 발송기가 그 칸을 쓰지 않게 하는 쪽을 먼저 본다.~~ — **닫힘(2026-12-24, R-1156)**
- 이메일이 빈 판매자의 긴급 공지 메일은 다시 시도하다 미배달로 끝난다. 전체 공지 한 번에 지표 `notify_partner_undelivered`가 그런 판매자 수만큼 오르고 같은 이름의 경보가 울릴 수 있다.
- 파트너 메일은 한 통씩 차례로 나간다. 판매자가 많으면 오래 걸리고, 지급 연기 메일도 그 뒤에 선다.
- 관제가 답을 받지 못한 채 화면을 새로 고치면 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호)가 사라진다. 같은 글을 다시 쓰면 새 공지로 나간다. 이력에 앞 공지가 있는지 먼저 봐야 한다.
- 파트너 메일 워커(`partner-notification-worker.ts`의 `processRound`)가 묶음마다 임대 시각을 다시 재게 고쳤다. 전에는 한 바퀴가 임대 120초보다 길어지면 같은 메일이 두 번 나갈 수 있었다. 이 자리를 보는 시험이 없다.
- 확인하지 않은 것: 실제 메일 보내기(로컬에 메일 전송 설정이 없다. 메일 글은 시험으로만 봄).
- 로컬 DB에 확인용 공지 세 건이 남아 있다.

## FEAT-partner-account-security-2026-12-23 뒤에 남은 일(2026-12-23, R-1140)

- 정해야 할 것: 파트너 로그인이 `deviceId`(브라우저 기기 식별값)를 보내지 않아, 로그인 실패를 세는 출발지 묶음이 IP만으로 갈린다. 정본(`docs/security/auth-controls.md` §3.1)은 IP와 기기 식별값으로 정한다. 그래서 본인이 메일 링크로 잠금을 풀어도 같은 인터넷 연결에서는 잠금 시간이 끝나야 로그인된다. 식별값을 보내기로 하면 잠금 풀기 화면의 안내 글(`apps/partner/src/_pages/partner-auth/ui/UnlockLive.tsx`, d5 §6.1)도 고친다.
- 로그인의 시간 잠금 안내 글 '바로 풀립니다'(`apps/partner/src/shared/lib/account-lock.ts`, d5 §6.1)는 같은 연결에서 사실과 어긋난다. 앞의 결정과 함께 고친다.
- ~~낮음(시험 도우미, 시험 리뷰 RV-14): `apps/partner/src/shared/lib/render.test.harness.mjs`가 남아 있는 두 요소 사이에서 ref를 뒤 요소에서 앞 요소로 옮기면 `null`로 만든다. 끊기를 모두 먼저 하고 이어야 한다.~~ — **닫힘(2026-12-23, R-1144)**: 끊기를 모두 먼저 하고 잇는다.
- ~~낮음(시험 도우미, RV-15): 같은 도우미가 포털(화면의 다른 자리에 그리는 React 기능)을 받지 못해 `@peaket/ds/Dialog`를 쓴 화면은 시험이 멈춘다. 지금은 앱의 `shared/ui/Modal`을 쓴다.~~ — **닫힘(2026-12-23, R-1144)**: 도우미가 `body`로 보내는 포털을 그린다.
- 낮음(시험 도우미): `render.test.auth.mjs`의 `errorOf`가 `aria-describedby` 없는 칸에서 id 없는 요소를 잡는다. 설명이 없는 맞는 칸도 떨어질 수 있다.
- 시험이 없는 것(브라우저로만 봤다): 세션 쿠키가 없는 화면 데이터 요청에 401을 주는 `apps/partner/proxy.ts`의 동작, 비밀번호 카드가 사라진 뒤의 초점. — **일부 닫힘(2026-12-24, CLEANUP-web, R-1161)**: apps/partner/proxy.test.mjs가 생겼다. 초점 부분은 보지 않음.
- ~~전부터 있던 부품의 결함: 휴대폰 폭(375px)에서 화면 제목 옆 도움말 풍선(`partner-info-tip-bubble`, `apps/partner/src/shared/ui/info-tip.ts`)이 화면 밖으로 나가 가로로 밀린다. 내 계정은 430px, 정산 계좌는 450px이 된다.~~ — **닫힘(2026-12-23, R-1144)**: 풍선이 휴대폰 폭 안에 열린다(ET-21). 폭 360·430px 일곱 화면의 가로 넘침이 0이다(구현 담당). 감독은 375px에서 보았다. iOS 사파리는 보지 못했다.
- 재인증에서 비밀번호가 틀린 때와 계정이 잠긴 때의 글이 모두 '요청을 마치지 못했습니다'다. 까닭을 갈라 알려야 한다.
- 다른 탭에서 비밀번호를 바꿔도 이 탭의 비밀번호 카드는 새로 고칠 때까지 남는다.
- `tools/web-checks/budgets`의 CIFIX-WB ⑥·⑧이 실패한다(구현 담당의 보고). 변경 전 트리와 견주지 않아 이 묶음 때문인지는 확인하지 않았다. 까닭은 아래 R-1150 절의 `tools/web-checks` 줄에 적었다(2026-12-23).
- Trusted Types(스크립트 주소를 정한 규칙으로만 넣게 하는 브라우저 기능)를 막는 모드로 바꾸기 전에 Turnstile 주소를 받는 정책이 필요하다(`docs/frontend.md` §5.14.1).
- 확인하지 않은 것: 실제 Turnstile과 막는 모드의 CSP(개발 서버는 보고 모드), 실제 기기의 패스키, 평소 쓰는 3001 서버. 본 폴더에는 아직 넣지 않았다. 초대 화면 묶음과 qrcode 설치가 먼저 필요하다.

## FEAT-partner-event-truth-2026-12-23 뒤에 남은 일(2026-12-23, R-1144)

- 공용 클라이언트 `packages/api-client/src/client.ts`의 `request`·`send`가 배열 쿼리(한 조건에 값이 여럿인 것)를 같은 이름으로 되풀이해 보내고, 서버는 그것을 400으로 거절한다. 지금 깨지는 화면은 없다. 상품·배송·웹훅 목록은 늘 한 값만 보내고, 파트너 홈은 화면이 쉼표로 이어 보낸다. 이 한 곳에서 고쳐야 한다. 생성된 호출 함수는 쉼표로 이어 해당하지 않는다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: packages/api-client/src/client.ts, cleanup.test.ts.
- 승인 이력이 있는 공연에서 바꾼 규칙이 승인된 뒤, core-svc가 명단의 잠금 시각(명단을 더 바꿀 수 없게 되는 때)을 다시 계산하지 않아 화면에 '잠금 시각 없음'이 남을 수 있다(코드로만 봄. 잠긴 명단을 막는 것은 된다). `services/core-svc/src/modules/catalog/application/sale-policy.ts`의 주석은 판매 승인이 다시 계산한다고 적어 코드와 다르다.
- 실시간 집계(`getPartnerEventLiveSnapshot`)가 주는 404(승인 전 회차)와 503(집계를 읽지 못함)이 계약 `docs/api/openapi.yaml`에 없다(계획 §6.3 Q-01).
- 판매 정책 화면이 등급 이름을 얻으려고 좌석맵 전체를 받는다.
- 회차 취소는 요청 본문이 같으면 다른 회차에도 같은 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호)를 쓴다. `apps/partner/src/_pages/cancellation-request/ui/LiveCancellationRequest.tsx`의 `attemptRef`가 본문만 견준다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: LiveCancellationRequest.tsx가 회차를 함께 견준다.
- ~~상품·배송 묶음에서 고친다(재배치 검사 리뷰 RV-26, 중간): `tools/web-checks/reflow`가 상품·정산 계좌·팀 계정·웹훅 화면은 아직 오류 화면을 재고 통과한다. `/events`도 `reflow.spec`과 `keyboard.spec`에서는 목록 실패 화면이다. 이 경로들의 답과 볼 글을 더하고, 볼 글이 없는 파트너 화면은 실패하게 한다.~~ — **닫힘(2026-12-23, R-1150)**: 파트너 스무 화면을 모두 답이 있는 상태로 재고, 볼 글이나 답이 없으면 실패한다(MS-19).
- 낮음(RV-27): 같은 검사의 대역 답이 짧다(회차 하나, 등급 하나, 짧은 공연 이름). 긴 이름이나 여러 줄에서 밀리는 것은 잡기 어렵다.
- ~~낮음(RV-28): 같은 대역(`partner-api.mjs`)의 답이 계약과 같은 꼴인지 지키는 시험이 없다.~~ — **닫힘(2026-12-23, R-1150)**: 답을 계약 스키마로 읽는 시험을 넣었다(MS-19).
- 예산 검사(`tools/web-checks/budgets/js.spec.mjs`, Lighthouse, `seed-css/css.spec.mjs`)도 파트너 화면을 세션 쿠키 없이 연다. 운영 빌드는 쿠키가 없으면 로그인으로 넘기므로 실제 화면을 재지 못한다.
- 낮음(시험 도우미, RV-24): `apps/partner/src/shared/lib/render.test.harness.mjs`가 `React.lazy`(부품을 나중에 받는 React 기능)를 그리지 못한다. 지금은 `import()`를 쓴다.
- `apps/README.md` '띄워 보기'에 더한다: 파트너 개발 서버도 판매 정책 규칙을 `packages/validation`의 빌드 결과(`dist`)로 읽는다. 처음 띄우기 전과 그 패키지를 고친 뒤에 `pnpm exec turbo run build --filter=@peaket/validation`으로 빌드해야 한다. 없으면 판매 정책 화면과 같은 서버의 다른 화면까지 열리지 않는다. 기록 커밋은 `apps/` 아래를 고칠 수 없어(`tools/ci/roles-check.mjs`) 여기에 남긴다. — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: apps/README.md.
- 낮음(시험, RV-22): `apps/partner/src/_pages/sale-policy/policy-rules.test.mjs`의 ET-03 ⑦·⑧·⑬·⑭가 화면이 준비되기를 기다리기 전에 머리의 상태를 읽는다. 첫 읽기가 늦으면 떨어질 수 있다. 두 줄의 차례를 바꾼다.
- 확인하지 않은 것: 실제 서버의 승인된 공연에 규칙 저장하기, 등록 정보 탭(다른 가지가 고치는 중), 명단 바꿔 넣기의 409, iOS 사파리의 도움말 풍선, 재배치 검사의 Firefox와 팬 웹·관제 몫. 운영 빌드에서 시안 주소가 404인 것은 감독이 직접 보지 않았다.

## FEAT-partner-wizard-input-2026-12-22 뒤에 남은 일(2026-12-23, R-1146)

- 로컬에서 관제의 판매 승인은 아직 422 `sale-review-pg-unavailable`이다. 토스 지급대행(판매 대금을 판매자에게 나눠 보내는 결제사 기능)을 흉내 내는 서버가 없다. 위 R-1135 절의 토스 줄과 같은 일이다.
- ~~회차 취소 화면(`apps/partner/src/_pages/cancellation-request/`)의 확인 창도 바깥을 누르거나 Esc로 닫으면 다시 열리지 않는다. 이 묶음이 다른 일곱 창에서 고친 것과 같은 결함이다. 다른 세션에 알렸다.~~ — **닫힘(2026-12-23, R-1150)**: 닫은 뒤에도 다시 열리고, 보내는 중에는 닫히지 않는다(MS-20).
- 늦게 싣는 코드가 108.3kB로 예산 90kB를 넘는다. 파트너 셸이 처음부터 부르는 API 실행부 17.1kB가 함께 세어진다. 그 코드는 이 묶음 전부터 있었다. 재는 법을 고칠지, 나눌지 정해야 한다(위 HOT-185 줄과 함께 본다).
- Firefox에서 rich-text의 '다른 탭' 검사가 실패한다. 원인은 모른다. 위 HOT-220 줄의 추정(`fill`의 input 사건)이 맞는지도 확인하지 않았다.
- 판매 승인 요청이 409로 거절되면 그 칸에 적던 값이 비워진다(전부터).
- 낮음(시험 리뷰 RV-22~RV-25): 자리와 고칠 방법은 `docs/review/plans/FEAT-partner-wizard-input-2026-12-22.md`의 '리뷰'에 있다.
- `tools-check` 잡이 시험 앞에 core-svc와 의존 패키지를 빌드하게 됐다. 첫 CI에서 15분 한도 안에 끝나는지 본다.
- 확인하지 않은 것: 데모 시드와 데모 S6·S8을 실제 클러스터에서 돌리기, CSP를 막는 모드로 둔 실제 화면의 주소 검색(개발 서버는 보고 모드라 console-csp 검사로만 봤다).

## FEAT-partner-merch-screens-2026-12-23 뒤에 남은 일(2026-12-23, R-1150)

서버를 고쳐야 하는 것:

- ~~주문 현황의 공연 거르기가 늘 0건이다(계획 Q-02). `services/core-svc/src/modules/shop/application/merch-partner.ts`의 `stats`가 공연 ID(`linkedProductionId`)를 `linkedEventId`로 넘기고, `adapters/db`의 통계 쿼리는 그것을 주문의 회차 ID(`merch_order.event_id`)와 견준다. 회차가 없는 택배 주문도 셀지 함께 정한다. 고친 뒤 화면(`apps/partner/src/_pages/product-builder/ui/live/OrdersLive.tsx`)에 칸을 낸다.~~ — **닫힘(2026-12-23, R-1152)**: 서버가 공연의 회차로 찾고, 화면에 공연 칸이 있다. 택배 주문은 어느 공연에도 넣지 않는다(ADR-0525 결정 6).
- ~~상품 만들기(`createPartnerProduct`)에 멱등 키(같은 요청을 한 번만 처리하게 하는 번호)가 없다(Q-01). 계약에도 서버에도 없어, 답을 잃으면 화면은 상품 목록에서 확인하라고만 한다.~~ — **닫힘(2026-12-23, R-1152)**: `Idempotency-Key`를 꼭 받는다. 화면은 같은 내용이면 같은 키로 다시 보낸다.
- ~~이의 제기가 처음 답을 되풀이하지 않는다(Q-03). `services/payment-svc/src/modules/settlement/inbound/partner-settlement.controller.ts`의 `dispute`가 멱등 키의 꼴만 본다. 접수된 뒤 다시 보내면 409 `settlement-not-disputable`이 온다. 화면은 이때 목록을 다시 읽어 확인한다.~~ — **닫힘(2026-12-23, R-1152)**: 같은 키와 같은 내용이면 처음 답(202)을 준다.
- ~~상품 정산의 정산 대기 금액이 늘 0이다. `services/payment-svc/src/modules/settlement/application/settlements.ts`의 `listProduct`가 `awaitingSettlementAmount: 0`을 준다. 그래서 화면에도 ₩0으로 보인다.~~ — **닫힘(2026-12-23, R-1152)**: 정산서에 들지 않은 항목으로 센다. 읽지 못하면 `null`이다.
- ~~주문별 배송지 조회(`getPartnerMerchOrderDelivery`)가 계약에만 있고 core-svc에 없다. 지금 주소는 배송 명단에서만 본다.~~ — **닫힘(2026-12-24, R-1153)**
- ~~송장 파일은 항목 ID(`itemId`)를 쓰는데 화면의 목록에는 주문 ID만 보인다. 항목 ID는 파트너 관리자만 받는 배송 명단에 있어, 실무자는 혼자 송장 파일을 만들 수 없다. 목록의 답(`PartnerMerchOrderItem`)에 항목 ID는 있으나 사람이 읽는 주문 번호(`merch_order.order_number`)는 없다. 배송 명단의 '주문번호' 칸도 주문 ID다(`services/core-svc/src/modules/shop/domain/merch-partner-export.ts`).~~ — **닫힘(2026-12-24, R-1153)**

환경:

- ~~로컬 서버 묶음(`tools/local`)에 교환권을 확인할 열쇠 `PEAKET_MERCH_VOUCHER_KEY`가 없어 현장 수령이 503이다. `deploy/`에도 이 이름이 없다. 운영에 배포하기 전에 함께 넣는다.~~ — **닫힘(2026-12-23, R-1152)**: 로컬은 처음 켤 때 만들고 `deploy/workloads/core-svc/values.yaml`은 비밀 저장소의 경로를 가리킨다. 실제 비밀 값은 운영에 배포하기 전에 넣어야 한다(`docs/security/secrets-and-keys.md`).

화면:

- ~~회차 정산서의 이의 창은 사유가 '판매 대금 차이'(`GROSS_AMOUNT`)로 미리 골라져 있다(`apps/partner/src/_pages/settlement/ui/live/SettleLive.tsx`의 `DisputeDialog`). 상품 정산은 고르지 않은 채 열린다.~~ — **닫힘(2026-12-24, R-1154)**
- ~~상품 정산의 '이번 정산서 지급액'은 불러온 정산서 모두의 합이라 여러 주가 더해진다(Q-11, `apps/partner/src/_pages/product-builder/ui/live/SettlementLive.tsx`). 이름이나 셈을 바꾼다.~~ — **닫힘(2026-12-24, R-1154)**
- ~~상품 고치기 화면이 서버 값을 채울 때 가격에 쉼표가 없다(`apps/partner/src/_pages/product-builder/model/product-live.ts`의 `String(p.price)`). 고정한 시험이 '39000'을 보므로 시험과 함께 고친다.~~ — **닫힘(2026-12-24, R-1154)**
- ~~낮음(시험 리뷰 RV-14): 휴대폰 배송 탭의 안내 카드가 '휴대폰에서는 볼 수만 있습니다'라고 하는데 반품 도착 확인은 된다. `apps/partner/src/shared/ui/BigScreenNotice.tsx`의 기본 글이다. 글과 시험(MS-07 ⑤, MS-21 ⑥)을 함께 고친다.~~ — **닫힘(2026-12-24, R-1154)**

시험:

- ~~보통(RV-13): `apps/partner/src/_pages/product-builder/shipping.test.mjs`의 MS-10 ⑬이 줄의 버튼으로 고른 때만 본다. 고르기 칸으로 고른 때도 남의 송장을 덮지 않는지 더한다. 지금 코드는 두 길이 같은 함수(`use-invoice.ts`의 `pick`)를 쓴다.~~ — **닫힘(2026-12-23, R-1152)**: 고르기 칸으로 고른 때를 보는 시험을 더했다(MS-10 ⑬-2).
- 낮음(RV-15): `apps/partner/src/shared/lib/render.test.harness.mjs`의 폭 판정이 `md:flex max-lg:hidden`과 `hidden flex`에서 Tailwind와 다르다.
- ~~낮음(RV-16): 상품 목록·주문 현황·상품 정산의 [더 보기]가 휴대폰 폭에서도 보이는지 보는 시험이 없다.~~ — **닫힘(2026-12-23, R-1152)**: `product-reads.test.mjs`에 세 화면의 시험을 더했다.
- ~~`tools/web-checks` 단위 시험 넷이 `develop`에서 떨어진다. 셋(CIFIX-WB ⑥, ⑧ F081-06·06b)은 팬 웹의 새 화면(`/my/settings/notifications` 등)이 `budgets/routes.mjs`의 예산 표에 없어서다. 하나(`lib/canon.test.mjs`의 외부 스크립트 결정 표)는 `docs/frontend.md` §5.14.2에 늘어난 `dapi.kakao.com`을 시험이 몰라서다.~~ — **닫힘(2026-12-24, R-1156)**

확인하지 않은 것: 실제 서버의 현장 수령과 반품 도착 확인(응답을 흉내 내어 봄), 반품 거절 보내기, 실제 환급, 진짜 QR 리더기, 실제 엑셀이 저장한 파일, Firefox, 이의 제기의 실제 전송. 이 가운데 현장 수령과 이의 제기의 실제 전송은 R-1152에서 로컬 서버로 보았다.

FEAT-partner-merch-money-2026-12-23이 남긴 일(2026-12-23, R-1152):

- ~~보통(Q-05): 어느 주의 상품 정산서가 이미 있으면 그 주에 뒤늦게 들어온 항목은 정산되지 않는다(payment-svc `settlement/application/settlements.ts`의 `calculateProduct`가 있는 정산서를 건너뛴다). 반품이 거절돼 돌아온 항목이 그렇다. 이런 항목은 '정산 대기'에 계속 남아 보인다. 반품 거절의 기준일을 확정일로 보는 정본 규칙(settlement §4.5)도 코드에 없다. 다음 주 정산서에 싣는 길을 정해 함께 고친다.~~ — **닫힘(2026-12-24, R-1155)**
- ~~높음(운영 배포 전에 고친다): 상품 정산서를 만든 뒤 환급된 품목이 미수금(파트너에게서 돌려받을 돈)으로 잡히지 않는다. 정본 settlement.md는 이미 계산한 상품의 환급을 `REFUND_AFTER_PAYOUT`으로 잡으라고 하는데, payment-svc `settlement/application/refunds-after-calculation.ts`는 회차 정산서만 훑는다. 위의 Q-05와 같은 자리라 한 묶음으로 한다.~~ — **닫힘(2026-12-24, R-1155)**
- 보통: 대기 금액의 원천(core-svc `GET /internal/v1/shop/product-settlement-awaiting`)이 그 판매자의 지난 주문까지 모두 보낸다. 이미 정산된 것은 payment-svc가 받은 뒤에 뺀다. 주문이 많이 쌓이면 2초 한도를 넘겨 '확인할 수 없음'이 될 수 있다. 큰 자료로 재고, 필요하면 이미 정산된 항목을 덜 보내는 길을 정한다. — **일부 닫힘(2026-12-24, R-1155)**: 정산서에 든 항목은 표시해 원천에서 뺀다. 배포 뒤 첫 계산이 옛 항목에 표시하기 전까지는 전과 같다. 큰 자료로 재는 일은 남았다.
- 낮음(로컬만): 결제사가 `SIMULATOR`(로컬의 흉내 결제사)인 상품 주문이 정산 기준일을 지나면, 정산서 표가 `TOSS`·`PORTONE`만 받아(`settlement_statement_pg_check`) 그 주의 상품 정산 계산이 500으로 멈춘다. 운영에는 그런 주문이 없다. — **닫힘(2026-12-24, CLEANUP-money, R-1161)**: 한 묶음의 실패가 다른 판매자의 정산서를 막지 않는다(settlements.ts calculateProduct). SIMULATOR 묶음 자신은 로컬에서 계속 실패한다.
- 낮음(로컬만): `tools/local/dev-stack.mjs`는 core-svc가 준비되기를 기다리지 않고 payment-svc를 띄운다. payment-svc가 먼저 준비되면 첫 정산 점검이 연결에 실패하고, 다음 정기 계산까지 정산서가 없다.
- 알아 둘 것: 교환권 열쇠(`PEAKET_MERCH_VOUCHER_KEY`)는 하나만 받는다. 바꾸면 이미 보인 교환권이 모두 틀린 값이 된다. 바꾸는 법은 `docs/security/secrets-and-keys.md`에 있다.

확인하지 않은 것: 여러 주에 걸친 배송비의 실제 서버 확인(자동 시험으로만 봄), 주문이 아주 많은 판매자, 실제 지급, 진짜 QR 리더기, Firefox.

## FEAT-partner-merch-delivery-view-2026-12-24 뒤에 남은 일(2026-12-24, R-1153)

- 소유자 결정: 한 계정이 배송지를 한 건씩 많이 열어 보는 일을 잡는 탐지 규칙이 없다. 기록은 `admin_data_access`에 남는다. 규칙과 기준값을 정한다(internal-management-plan.md §4.2).
- 실제 로컬 서버와 브라우저에서 배송지 창, 접속기록이 ops-svc까지 가는지, 엑셀로 연 송장 양식을 본다.
- 배포는 ops-svc가 먼저, core-svc가 나중이다. 되돌릴 때는 거꾸로다(ADR-0531).
- 소유자 결정(푸시 전): 계약 깨짐 검사(`tools/ci/contract-breaking.mjs`)가 출시 태그 v1.0.0과 견줘 36건에서 실패한다. 34건은 앞서 `develop`에 쌓인 것이고(`fanCookie`를 뺀 경로, `hasStaffAssignment` 등), 2건은 이 묶음이 배송지 답에서 뺀 `postalCode`·`addressDetail`이다. 서버가 없던 경로라 이 두 칸을 쓰는 곳은 없다. 받아들이면 docs/api/breaking의 예외 목록에 까닭과 함께 적는다.

## FEAT-partner-event-settle-finish-2026-12-24 뒤에 남은 일(2026-12-24, R-1154)

- 소유자 결정: 입장이 시작된 뒤에도 재입장을 불허 → 허용으로 바꾸게 할지. 지금은 막는다(ADR-0536 결정 1).
- 소유자 결정: 티켓을 한 장도 발권하지 않은 회차에 기기를 미리 배치하게 할지. 지금은 고를 구역이 없어 콘솔에서 새로 배치하지 못한다(ADR-0536 결과).
- 실제 로컬 서버와 브라우저에서 기기 배치, 재입장 바꾸기가 스캐너까지 닿는지, 정산서 세 형식을 본다. 실제 엑셀 프로그램으로도 연다.
- 현장 스태프 명단은 첫 100명만 읽는다(`apps/partner/src/_pages/field-staff/ui/LiveStaffPanel.tsx`). — **닫힘(2026-12-24, CLEANUP-web, R-1161)**: LiveStaffPanel.tsx가 끝까지 읽는다.
- 명단 다운로드 이력은 서버가 커서를 쓰지 않아 최근 100건만 보인다. 100건이 차면 화면이 알린다.
- 휴대폰에서도 예매자 명단 표가 그대로 보인다. 정본(d5)은 안내 카드로 대신하라고 한다.
- 예매자 명단의 PDF는 서버가 만들지 못해(503) 화면에서 뺐다. 계약에는 남아 있다.
- ~~`node tools/ci/app-role-grants.mjs check`가 identity-svc `staff_login_provider`의 DELETE 권한을 위반으로 낸다(구현 담당의 보고, 이 묶음과 상관없음). 푸시 전에 본다.~~ — **닫힘(2026-12-24, R-1156)**
- 배포: 정산서는 payment-svc → 게이트웨이 라우트 → 파트너 화면, 재입장은 core-svc(0095)가 파트너 화면보다 먼저, 현장 현황은 파트너 화면이 ticket-svc보다 먼저다.

## FIX-product-settlement-late-items-2026-12-24 뒤에 남은 일(2026-12-24, R-1155)

- 운영 배포 전: 반품 도착 확인·거절·환급(planning/03 §2.13 I11~I15)을 처리하는 경로가 없다. 만들 때 거절 확정이면 `return_resolved_at`, 환급이면 `merch_refund`의 `CANCELLED`를 적어야 ADR-0538의 규칙이 돈다. PEAKET이 부담하는 환급을 만들면 훑기에서 뺀다.
- ~~소유자 결정: 반품 배송비를 빼고 환급한 항목은 정산서에 들지 않는다. 공제한 반품 배송비를 판매자에게 어떻게 줄지 정본에 없다.~~ — **결정됨(2026-12-24, ADR-0539, R-1157)**
- 운영 배포 전(반품 환급 경로와 함께): ADR-0539를 구현한다. 뺀 반품 배송비의 정산서 줄, 계산 뒤 환급의 셈(결정 4), 판매자가 넣는 반품 송장, 현장에서 받은 상품을 거둘 주소와 연락처, 팬 웹의 반품 대화상자(`apps/web/src/_pages/order-detail/ui/GoodsDialogs.tsx`)와 계약의 `returnTrackingNo`가 든다.
- 소유자 검토: 반품 거절의 기준일을 확정일과 원래 기준일 가운데 늦은 날로 정했다(ADR-0538 결정 3). 환급을 다시 읽는 구간 24시간은 [가정]이다.
- 정산서 한 장에 그 기간보다 이른 기준일의 항목이 들 수 있는데 파트너 화면에 그 안내가 없다.
- 새 인덱스(core 0096)의 실행 계획과 큰 자료의 속도를 재지 않았다.
- 배포는 core-svc가 먼저, payment-svc가 나중이다.

## FIX-pre-push-checks-2026-12-24 뒤에 남은 일(2026-12-24, R-1156)

- ~~보통(푸시 전): 스태프가 휴대폰에서 자기 스캐너 세션을 보고 끝낼 수 없다. 정본 identity.md는 할 수 있다고 하는데, ADR-0490이 스태프 계정을 나눈 뒤에도 `GET`·`DELETE /v1/identity/scanner-sessions`가 팬만 받는다(`services/identity-svc/src/modules/session/inbound/scanner-sessions.controller.ts`). 끝내기에 필요한 재인증 토큰도 팬 것뿐이다. 스태프 화면에 두는 길을 정해 고치고, 팬 설정 화면의 빈 구역을 정리한다. 통합 시험 `services/identity-svc/test-int/staff-screens-wiring.int.test.ts`가 팬 계정으로 스태프 초대를 열어 떨어지므로, 스태프 계정과 `apps/web/scripts/staff-gateway.mjs`로 함께 바꾼다.~~ — **닫힘(2026-12-24, R-1158)**
- 확인 남음(R-1158): 실제 소셜 로그인으로 도는 스태프 재인증. 운영 게이트웨이 `gw-staff`를 만들 때 `/v1/identity/scanner-sessions`를 넣는다. 배포는 웹 먼저, identity-svc 나중이다(ADR-0541).

## 로컬 서버에서 배송지·현장·정산·스캐너 로그아웃을 확인한 결과(2026-12-24)

확인됨(로컬 서버와 브라우저, 확인용 자료): 배송지 보기(관리자·실무자, 배송 완료 3개월 뒤 410), 그 접속기록의 모양과 관제 저장(사건을 Kafka에 직접 넣어 봄), 송장 양식, 기기 배치 바꾸기와 남이 먼저 바꾼 412, 재입장 불허에서 허용으로, 상품 정산서 CSV·XLSX·PDF, 스태프 스캐너 로그아웃(모의 카카오, 다른 계정으로는 거절).

- (고침 2026-12-28, ADR-0628) 보통: 로컬 개발 서버 묶음에 core-svc Outbox 릴레이가 없다. 파트너가 배송지나 명단을 본 기록이 core DB에만 남고 관제에 오지 않는다. 운영은 `core-svc-outbox-relay`가 보낸다. 넣으려면 셋이 필요하다: `tools/local/dev-stack.mjs`에 릴레이 띄우기, `services/core-svc/src/relay.ts`의 로컬용 프로세스 안 Lease(payment-svc와 같은 규칙), 로컬 DB의 릴레이 전용 계정(서비스 계정은 `outbox`를 고칠 권한이 없다).
- 보통: 개발 서버 묶음은 꺼져 있는 동안 바뀐 소스를 다시 굽지 않는다. `up`이 옛 dist를 그대로 띄워 주문 목록이 500이 났다. dist보다 새로운 소스가 있으면 굽고 시작하게 한다.
- 낮음: 현장 운영의 시각 줄에 날짜가 없다. 며칠 뒤 공연인데 '입장 시작 07:47 · 지금 08:51'처럼 이미 시작한 듯 보인다(`apps/partner/src/_pages/field-staff/ui/OpsPanel.tsx`).
- 낮음: 현장 운영 화면에 '원천 없음', 'gate-status 응답에 없습니다', '[가정]' 같은 개발 용어가 보인다.
- 확인됨: 정산한 상품 주문을 모두 환급하자 30분 일꾼이 미수금 945원과 2,835원을 만들었고 합 3,780원이 정산서 지급액과 같다(ADR-0538). 환급 기록은 확인용으로 직접 넣었다.
