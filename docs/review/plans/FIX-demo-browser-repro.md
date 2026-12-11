# 작업 계획: FIX-demo-browser-repro — 기본 포트 데모의 브라우저 재현성을 고친다

- **묶음**: FIX-demo-browser-repro(도구·시험, **등급 B**). BAT-087 로컬 데모를 **기본 포트(18441~18445)** 로 새로 올렸을 때 브라우저에서 재현되는 두 결함(웹 CSP·관제 API 원본 확인)을 저장소 코드로 닫는다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-fix-demo-browser`, 가지 `fix/demo-browser-repro`, 기반 `origin/develop` `6a2927ebd`(2026-12-11 fetch). 이 문서만 계획 커밋에서 바꾼다.
- **정본**: `docs/architecture.md` §8.6(묶음 절차·역할·게이트), `docs/infra.md` §4.1 '로컬 데모 무대'·'원본 확인 머리'·'관제 입구 경로'와 §9, ADR-0321, `docs/review/plans/BAT-087.md` DS-03·DS-04, `docs/review/measurements/F-08-7-demo.md`의 19441 선례(48행), `docs/frontend.md` §5.14.1(CSP), `packages/config/headers/security-headers.mjs` 머리 주석, `deploy/gateways/test/admin-auth.test.mjs`(운영 정의의 정적 시험, **고치지 않는다**).
- **말 풀이**: **CSP**(Content Security Policy)는 브라우저가 화면에서 부를 수 있는 주소를 제한하는 응답 머리이고, **connect-src**는 fetch·XHR·WebSocket이 닿을 수 있는 출처 목록이다. **원본 확인 머리**는 CloudFront만 붙일 수 있는 `x-peaket-origin-verify` 값이고, **끝단 신호 머리**는 `CloudFront-Viewer-Address`처럼 CloudFront가 붙이는 값이다. **프리플라이트**(preflight)는 브라우저가 교차 출처 요청 전에 보내는 `OPTIONS` 확인 요청이다. **오버레이**는 `deploy/gateways`의 운영 정의는 그대로 두고 로컬 데모 객체를 만들 때만 사본을 바꾸는 변환이다. **local-demo 전용**은 이 저장소에서 `tools/local/cluster.mjs demo`가 만드는 무대에만 닿고 스테이징·운영·클라우드 값에는 닿지 않는다는 뜻이다.
- **종류**: 일반 코드 묶음(계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 기록). `Batch-Grade`·`Batch-Kind`·`Batch-Order` 없음. B라 구현 리뷰·검증은 하지 않는다. 시험 파일은 `tools/local/demo-objects.test.mjs`, 구현 파일은 `tools/local/demo-objects.mjs`다.

## 1. 목표

1. **기본 포트 데모의 웹 CSP**: `node tools/local/cluster.mjs demo`를 포트 환경 값 없이(18441~18445) 새로 올려도 웹 파드가 `PEAKET_CSP_ORIGINS`를 받아, 브라우저의 `/my/tickets`가 `https://api.peaket.example:18441`을 부를 수 있게 한다. 지금은 기본 포트에서 이 값이 없어 `PROD_ORIGINS`(포트 없는 `https://api.peaket.example`)로 CSP를 만들고 브라우저가 요청을 막는다.
2. **gw-ops API 라우트의 local-demo 원본 확인 예외**: 브라우저가 보낼 수 없는 `x-peaket-origin-verify`·`CloudFront-Viewer-Address` 때문에 관제 콘솔의 프리플라이트·API 호출이 403이 되지 않게, **로컬 데모 객체에서만** `gw-ops-api-edge`·`gw-ops-public-edge`의 `requireOriginVerify`를 끄고 `opsAllowedIpsEnv`를 뺀다. `originVerify`(끝단 머리 지우기), 토큰 쿠키, JWT 인가, CSRF Origin 검사는 그대로 둔다.
3. 두 결함이 **기본 포트에서만** 재현되고 비기본 포트(예 19441)에서는 이미 동작한다는 사실을 시험으로 고정해, 다음에 같은 회귀가 생기면 단위 시험에서 잡히게 한다.

## 2. 비목표

- `deploy/gateways/gw-ops.yaml`·`deploy/gateways/00-common.yaml`·공통 Lua(`peaket-gateway-edge-lua`)·`deploy/envs/{staging,prod}`·클라우드 데모 값은 바꾸지 않는다. 운영·스테이징의 `requireOriginVerify: true`·허용 IP 검사·JWT·CSRF를 약화하지 않는다.
- `deploy/gateways/gw-ops.routes.yaml`(생성물)와 `packages/contracts`·`packages/api-client` 생성물은 바꾸지 않는다.
- `packages/config/headers/security-headers.mjs`·`apps/web/proxy.ts`·`apps/web/src/_app/security/page-headers.ts`의 CSP 만드는 규칙은 바꾸지 않는다. 이 묶음은 데모가 넘기는 환경 값만 고친다.
- `deploy/envs/local/demo/web.yaml`에 `PEAKET_CSP_ORIGINS`를 옮겨 적지 않는다(4.1의 선택 이유).
- 새 EnvoyExtensionPolicy를 더하지 않는다. Envoy Gateway v1.10은 한 대상(Gateway·HTTPRoute)에 같은 종류의 정책 하나만 붙일 수 있어, 새 정책은 `Conflicted`로 무시된다.
- 제품 API·DB·계약·화면 코드는 바꾸지 않는다. 실제 브라우저/kind 확인은 데모 잠금이 풀린 뒤로 미룬다(§8).

## 3. 지금 상태(2026-12-11, 기반 `6a2927ebd`)

| # | 지금 | 근거 |
| --- | --- | --- |
| ① | `demoPortEnvOverrides()`가 기본 포트(`ports.www === 18441`)이면 **빈 객체를 일찍 돌려준다**. 그래서 `cluster.mjs demo`는 웹 Deployment에 `PEAKET_CSP_ORIGINS`를 넣지 않는다. `deploy/envs/local/demo/web.yaml`에도 이 환경 값이 없다 | `tools/local/demo-objects.mjs:66-67`, `deploy/envs/local/demo/web.yaml:14-18`, `tools/local/cluster.mjs:1724-1736` |
| ② | 웹은 시작할 때 `process.env.PEAKET_CSP_ORIGINS`를 읽어 CSP 출처를 정한다. 값이 없으면 `PROD_ORIGINS`(포트 없음)를 쓴다. `renderCsp('B')`의 `connect-src`는 `'self' https://api.peaket.example https://queue.peaket.example https://queue-files.peaket.example`이 된다 | `apps/web/proxy.ts:23-24`, `apps/web/src/_app/security/page-headers.ts:167-187`, `packages/config/headers/security-headers.mjs:11-18·64-66·133-162` |
| ③ | 브라우저는 `https://www.peaket.example:18441/my/tickets`에서 `https://api.peaket.example:18441/v1/tickets`를 부른다. CSP의 포트 없는 `https://api.peaket.example`은 포트가 붙은 출처와 맞지 않아 `connect-src` 위반으로 막힌다. 이것이 기본 포트 데모의 `/my/tickets` 실패다 | 이미지 빌드의 `NEXT_PUBLIC_API_ORIGIN`은 `demoOrigins()`의 `:18441`을 굽는다(`tools/local/demo-images.mjs:59-69`). 비기본 포트(19441)는 `demoPortEnvOverrides`의 `web` 오버레이가 이 값을 맞춘다(`demo-objects.mjs:82-93`) |
| ④ | `demoGatewayObjects()`는 `deploy/gateways`의 실제 정의를 사본으로 바꾸지만, gw-ops의 세 정책 `gw-ops-edge`·`gw-ops-api-edge`·`gw-ops-public-edge`의 `filterContext`는 손대지 않는다. 셋 다 `requireOriginVerify: true`이고 `opsAllowedIpsEnv: PEAKET_OPS_ALLOWED_IPS`를 싣는다 | `tools/local/demo-objects.mjs:669-745`(특히 680·719), `deploy/gateways/gw-ops.yaml:99-124·125-153·501-538` |
| ⑤ | 브라우저의 프리플라이트와 API 요청에는 `x-peaket-origin-verify`가 없고 `CloudFront-Viewer-Address`도 없다. 공통 Lua는 `requireOriginVerify: true`에서 이 요청을 403 Problem으로 끝낸다. 라우트 수준 `gw-ops-api-edge`·`gw-ops-public-edge`가 게이트웨이 수준 `gw-ops-edge`를 통째로 덮으므로, 게이트웨이 정책만 풀어도 API 라우트에는 닿지 않는다 | `deploy/gateways/00-common.yaml`의 공통 Lua(원본 확인 필수·허용 IP), `docs/infra.md` §4.1 '원본 확인 머리'·'관제 입구 경로'(ADR-0321), `deploy/gateways/test/admin-auth.test.mjs:124-156` |
| ⑥ | `demoConsoleEdge()`가 `demo-console`(정적 콘솔 문서) 라우트 하나에만 같은 예외를 둔다. API 라우트는 그대로다 | `tools/local/demo-objects.mjs:723-726·764-785` |
| ⑦ | **비기본 포트는 이미 동작한다.** 2026-12-02 19441 데모 측정이 웹 CSP `connect-src`를 `PEAKET_CSP_ORIGINS`로 맞춘 것을 기록했다 | `docs/review/measurements/F-08-7-demo.md:48`, `tools/local/demo-objects.test.mjs:212-236` |
| ⑧ | 2026-12-11 라이브 클러스터를 데모 운영자가 손으로 고쳤다(웹 Deployment에 18441~18445 `PEAKET_CSP_ORIGINS`, gw-ops 세 정책의 `requireOriginVerify`·`opsAllowedIpsEnv` 해제). **저장소에는 그 고침이 없어** 새 `demo`는 같은 결함을 다시 낸다 | 감독 제공 맥락(2026-12-11). 이 계획은 라이브 클러스터를 근거로 쓰지 않고 저장소 재현성만 다룬다 |

계획 시점 정적 확인(Windows·Node 24.18.0, 구현 전):

```
demoPortEnvOverrides(demoGatewayPorts(18441)) → {}   // web 키 없음
renderCsp('B', {nonce:'A'*22})의 connect-src → 'self https://api.peaket.example https://queue.peaket.example https://queue-files.peaket.example
데모 오버레이 gw-ops-edge·gw-ops-api-edge·gw-ops-public-edge → requireOriginVerify:true, opsAllowedIpsEnv:'PEAKET_OPS_ALLOWED_IPS'
원본 deploy/gateways 정의 셋 → requireOriginVerify:true, opsAllowedIpsEnv:'PEAKET_OPS_ALLOWED_IPS'(그대로)
```

## 4. 고침과 시험 ID

### 4.1 `FIXDBR ①`·`FIXDBR ②` — 웹 CSP 출처는 항상 `demoOrigins()`에서 만든다

**선택: `demoPortEnvOverrides()`가 기본 포트에서도 `web` 오버레이를 항상 돌려준다.** `deploy/envs/local/demo/web.yaml`에 값을 적는 안은 쓰지 않는다.

- 왜 이쪽이 작은가: 포트 값의 원천은 `DEMO_HOSTS`·`demoGatewayPorts()`·`demoOrigins()` 한 곳뿐이다. YAML에 18441~18445를 옮겨 적으면 같은 숫자가 두 곳(`demo-objects.mjs`와 `web.yaml`)에 생겨, 포트를 바꾸거나 호스트를 더할 때 한쪽만 고치는 표류가 생긴다. 지금도 19441 경로는 `demoOrigins()`에서 값을 만들므로, 기본 포트만 예외로 두는 분기가 오히려 비대칭이다.
- 왜 동작하는가: `cluster.mjs`는 `demoPortEnvOverrides()`가 비지 않으면 `kubectl set env deploy/web PEAKET_CSP_ORIGINS=…`를 하고 롤아웃을 기다린다. 기본 포트에서도 이 단계가 돌면 웹 파드가 런타임에 포트 붙은 출처를 읽는다. `NEXT_PUBLIC_*`은 이미 이미지 빌드에 `demoOrigins()`의 포트 붙은 값이 들어가 있다.
- 구현 모양(순수 함수, 입력을 바꾸지 않는다):

  ```js
  export function demoPortEnvOverrides(ports = demoGatewayPorts()) {
    const o = demoOrigins(ports);
    const web = {
      PEAKET_CSP_ORIGINS: JSON.stringify({
        api: o.api, queue: o.queue, queueFiles: o['queue-files'],
        partnerApi: o['partner-api'], opsApi: o['ops-api'], scannerApi: o['scanner-api'],
        apiWs: o.api.replace('https://', 'wss://'),
      }),
    };
    // 기본 포트에서도 웹 CSP는 항상 포트 붙은 출처다(포트 없는 PROD_ORIGINS로 떨어지지 않게).
    if (ports.www === DEMO_GATEWAY_PORTS.www) return { web };
    return { 'core-svc': …, 'identity-svc': …, 'realtime-gw': …, 'ticket-svc': …, 'console-host': …, web };
  }
  ```

  나머지 워크로드 오버레이는 지금처럼 비기본 포트에서만 돌려준다(불필요한 롤아웃을 늘리지 않는다). `web.yaml`은 고치지 않고, `demo-objects.mjs`의 함수 주석에 "웹 CSP는 기본 포트에서도 이 함수가 정한다(포트 없는 PROD_ORIGINS로 떨어지지 않게)"를 한 줄 더한다.
- 부작용: 기본 포트 데모에서 웹 Deployment 롤아웃 한 번이 늘어난다(수십 초). `--only`로 웹을 빼면 `cluster.mjs`의 `deployed` 확인이 걸러 내므로 롤아웃하지 않는다. `kubectl set env`는 같은 값이면 변화가 없어 두 번째 `demo`부터는 추가 비용이 사실상 없다.
- **`FIXDBR ①` 시험**: `demoPortEnvOverrides(demoGatewayPorts(18441))`가 `web` 하나를 돌려주고, `JSON.parse(web.PEAKET_CSP_ORIGINS)`가 `demoOrigins(demoGatewayPorts(18441))`의 `api`·`queue`·`queueFiles`·`partnerApi`·`opsApi`·`scannerApi`·`apiWs`와 같다. 이어서 `renderCsp('B', { nonce, origins })`의 `connect-src`에 `https://api.peaket.example:18441`이 있고, 포트 없는 `https://api.peaket.example`만으로 끝나는 출처가 없음을 단언한다. 구현 전에는 `web`이 없어 이 시험이 빨강이다.
- **`FIXDBR ②` 시험**: 19441에서는 지금처럼 `console-host`·`core-svc`·`identity-svc`·`realtime-gw`·`ticket-svc`·`web` 여섯 키가 나오고, `web.PEAKET_CSP_ORIGINS`가 19441~19445를 쓴다. 기본 포트 고침이 비기본 포트 경로를 줄이지 않았는지 잠근다.

### 4.2 `FIXDBR ③`·`FIXDBR ④` — gw-ops API 라우트의 local-demo 예외

**선택: 기존 라우트 정책의 사본을 덧씌운다. 새 정책을 더하지 않는다.**

- 왜: Envoy Gateway v1.10의 `EnvoyExtensionPolicy`는 한 HTTPRoute(또는 Gateway)에 **하나만** 붙는다. 같은 라우트에 `demo-…-edge`를 더 만들면 나중 정책은 `Conflicted`로 채택되지 않는다. `demoConsoleEdge`는 `demo-console`이라는 데모 전용 라우트에 원래 정책이 없어서 새 객체로 만들 수 있었지만, API 라우트에는 `gw-ops-api-edge`·`gw-ops-public-edge`가 이미 붙어 있다. 그래서 "demoConsoleEdge와 같은 효과(로컬 데모에서만 라우트 수준 예외)"를 **기존 정책 사본의 `filterContext`를 바꾸는 방식**으로 낸다.
- 대상: `gw-ops-api-edge`(HTTPRoute `gw-ops-api`·`gw-ops-api-2`·`gw-ops-api-3`·`gw-ops-api-4`)와 `gw-ops-public-edge`(HTTPRoute `gw-ops-public`). 게이트웨이 수준 `gw-ops-edge`는 **바꾸지 않는다**. 브라우저가 부르는 실제 API 경로는 전부 이 두 라우트 정책이 덮고, `gw-ops-trace`(TRACE 전용)와 `gw-ops-not-found`(없는 경로 404)만 게이트웨이 정책에 닿는다. 이 둘은 콘솔 API 성공 경로가 아니므로, 운영과 가장 가까운 게이트웨이 정책을 로컬에서까지 풀지 않는다. 라이브 패치가 `gw-ops-edge`도 풀었다는 사실은 §감독에게에 적고, kind/브라우저 확인에서 fallback 라우트까지 봐야 할 이유가 생기면 같은 함수에 이름 하나를 더한다.
- 바꿀 값(각 정책의 모든 `lua[].filterContext`):
  - `requireOriginVerify: true` → `false`
  - `opsAllowedIpsEnv: 'PEAKET_OPS_ALLOWED_IPS'` → 삭제
  - **그대로**: `originVerify: true`(원본 확인 머리가 맞으면 끝단 머리를 남기고 틀리면 지우는 깊이 방어), `checkTyp`(API true·공개 false), `tokenCookie: '__Host-peaket_ops_at'`, `tokenScheme: 'Bearer'`, `refreshCookie: '__Host-peaket_ops_rt'`, `refreshPath: '/v1/ops/auth/access-tokens'`, `csrfOrigin`(데모 출처 rewrite로 `https://console.peaket.example:18444`)
- **JWT·CSRF·CORS는 건드리지 않는다**: `SecurityPolicy` `gw-ops-api-security`의 `jwt.providers`·`authorization`(Deny 기본, `valid-token` Allow)와 `csrf.additionalOrigins`·`cors.allowOrigins`는 그대로다. `rewriteOrigins`가 데모 출처로 바꾸는 것도 지금과 같다.
- 구현 모양: `demoGatewayObjects()`가 사본을 만든 뒤, 이름이 `gw-ops-api-edge`·`gw-ops-public-edge`인 `EnvoyExtensionPolicy`를 찾아 `filterContext`를 바꾼다. 정책이나 `filterContext`가 없으면 던져, 운영 정의가 이름·모양을 바꿨을 때 데모가 조용히 예외를 잃지 않게 한다. 원본 `objects` 입력은 바꾸지 않는다(이미 `JSON.parse(JSON.stringify(objects))` 사본을 쓴다).
- **`FIXDBR ③` 시험**: `demoGatewayObjects(readGatewayObjects(GATEWAY_DIR))` 결과에서 두 정책의 `filterContext`가 `requireOriginVerify === false`, `opsAllowedIpsEnv` 없음, `originVerify === true`, `tokenCookie`·`refreshCookie`·`refreshPath`·`checkTyp`·`csrfOrigin` 보존을 단언한다. 같은 결과에서 `gw-ops-api-security`의 JWT(`admin-ops`, `audience: ops`)·`authorization.defaultAction === 'Deny'`·CSRF/CORS 출처가 데모 포트로 남아 있는지도 본다. 두 라우트 각각에 `EnvoyExtensionPolicy`가 **하나뿐**인지(새 정책을 더하지 않았는지) 센다.
- **`FIXDBR ④` 시험**: `readGatewayObjects(GATEWAY_DIR)` 원본에서 세 정책(`gw-ops-edge`·`gw-ops-api-edge`·`gw-ops-public-edge`)이 여전히 `requireOriginVerify: true`·`opsAllowedIpsEnv`를 싣는지, `demoGatewayObjects`에 넘긴 원본 배열이 호출 뒤에도 바뀌지 않는지, `demoConsoleEdge`가 `demo-console` 라우트에 그대로 있는지 단언한다. 운영 정의가 바뀌지 않았다는 정적 가드다.

### 4.3 시험 파일과 시험 이름

- `tools/local/demo-objects.test.mjs`에 `FIXDBR ①~④` 네 시험을 더한다. 기존 `DS-04` 시험(213행)은 시험 리뷰 RV-01에 따라 기본 포트 단언 한 줄만 구현(기본 포트 `{ web }`)에 맞추고, 19441 부분(215~237행)은 고치지 않는다.
- 이름은 `test('FIXDBR ① …', …)` 꼴로 세부 번호를 단다. 시험 이름 자체에 ID가 들어가야 장부·대조 스크립트가 찾는다.
- 시험은 **구현 전 기준 트리**에서 ①~④가 모두 빨강이어야 한다(§11 `실패 확인`에 시험 담당이 실제 수·까닭을 적는다).

## 5. 손댈 파일

| 역할 | 파일 | 바꿀 것 |
| --- | --- | --- |
| 계획 | `docs/review/plans/FIX-demo-browser-repro.md` | 이 문서만 |
| 시험 | `tools/local/demo-objects.test.mjs` | `FIXDBR ①~④` 네 시험을 더하고, `DS-04`의 기본 포트 단언 한 줄을 RV-01대로 고친다(19441 부분은 그대로) |
| 구현 | `tools/local/demo-objects.mjs` | `demoPortEnvOverrides`가 기본 포트에서도 `web`을 돌려주게, `demoGatewayObjects`가 `gw-ops-api-edge`·`gw-ops-public-edge` 사본의 `filterContext`만 local-demo 예외로 바꾸게 |
| 기록 | `docs/PROGRESS.md`, `docs/BUILD_ORDER.md`, `docs/lanes/lane4.md`, `docs/review/consistency-review.md`, `docs/00-summary.md` | R-1019 한 줄, BAT-087 비고, 정리 목록, `records.mjs`가 만드는 표 |

- 구현 커밋은 시험 파일을 고치지 않는다. 시험 커밋은 `demo-objects.mjs`를 고치지 않는다(`roles-check` 규칙).
- `deploy/envs/local/demo/web.yaml`·`deploy/gateways/**`·`packages/**`·`apps/**`는 어느 역할도 바꾸지 않는다. 바뀐 파일은 위 표뿐이어야 한다.

## 6. 기준선(계획 시점, Windows·Node 24.18.0)

계획 담당이 실제로 돌린 정적 기준선이다. **데모 잠금이 다른 세션에 있어 `cluster.mjs demo`·브라우저 기준선은 돌리지 못했다**(§8).

| ID | 명령 | 기준선 |
| --- | --- | --- |
| ① | `node -e`로 `demoPortEnvOverrides(demoGatewayPorts(18441))` | `{}`(web 키 없음). 새 `FIXDBR ①`은 여기서 빨강 |
| ① | `node -e`로 `renderCsp('B', {nonce:'A'*22})` | `connect-src 'self https://api.peaket.example https://queue.peaket.example https://queue-files.peaket.example`. `:18441` 없음 |
| ② | `demoPortEnvOverrides(demoGatewayPorts(19441))` | 여섯 키(`console-host`·`core-svc`·`identity-svc`·`realtime-gw`·`ticket-svc`·`web`), web CSP 19441~19445. 이 경로는 이미 초록 |
| ③ | `demoGatewayObjects(readGatewayObjects('deploy/gateways'))` | `gw-ops-api-edge`·`gw-ops-public-edge`가 `requireOriginVerify:true`·`opsAllowedIpsEnv:'PEAKET_OPS_ALLOWED_IPS'`. 새 `FIXDBR ③`은 빨강 |
| ④ | `readGatewayObjects('deploy/gateways')` 원본 | 세 정책 모두 `requireOriginVerify:true`·`opsAllowedIpsEnv` 있음. 이 상태를 유지하는 것이 `FIXDBR ④`의 목적 |
| 전체 | `node --test tools/local/demo-objects.test.mjs` | **24/24 통과**(이 묶음 전 기존 시험). 새 시험을 더하기 전이므로 두 결함을 잡지 못한다 |

- 기준선의 `demo` 명령은 기본 포트에서 웹에 CSP 환경 값을 주지 않고, gw-ops 프록시는 브라우저 요청을 403으로 끝낸다(§3 ①~⑤). 실제 브라우저 실패는 데모 잠금 뒤에 확인한다.

## 7. 게이트(즉시, Docker·kind 불필요)

구현 뒤·기록 전에 저장소 뿌리에서 돌린다(Windows PowerShell, `pnpm`은 `pnpm.cmd`).

```powershell
node --test tools/local/demo-objects.test.mjs
node --test "deploy/gateways/test/*.test.mjs"
node --test packages/config/headers/headers.test.mjs
node --check tools/local/demo-objects.mjs
corepack pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/records.mjs --check
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
```

- `deploy/gateways/test/*.test.mjs`는 **고치지 않은** 운영 정의가 여전히 `requireOriginVerify: true`인지 보는 회귀 가드다. 계획 시점 **136/136**이고 이 묶음 뒤에도 같아야 한다.
- `packages/config/headers/headers.test.mjs`는 CSP 정본과 `renderCsp`를 보는 기존 시험이다. 계획 시점 **11/11**이고 이 묶음은 그 파일을 고치지 않는다.
- `records --check`는 기록 커밋 전에는 R-1019가 아직 없어 실패할 수 있다. 기록 담당이 `docs/PROGRESS.md`·`consistency-review.md`를 채운 뒤 0을 확인한다.
- `roles-check`는 계획·시험 단계에서 남은 역할이 없어 실패하는 것이 정상이다. 기록 커밋 뒤 `--base origin/develop --head HEAD`로 0을 확인한다. 실패하면 그 까닭을 그대로 고친다.
- 장부(`ledger --batch FIX-demo-browser-repro`)는 이 고침이 기능 표 밖이라 범위가 비어 있다. `BAT-087`의 장부 상태는 그대로 두고, 기록 커밋에서 BAT-087 비고만 더한다.
- `git diff --stat`이 `tools/local/demo-objects.mjs`·`tools/local/demo-objects.test.mjs`·이 계획 파일 밖을 건드리지 않았는지 확인한다.

## 8. kind·브라우저 확인(데모 잠금 뒤로 미룸)

데모 잠금(`D:/ticketpass-locks/lock.sh take docker lane-fix-demo-browser`)이 풀린 뒤 **기본 포트**로 새로 올려 확인한다. 다른 세션이 `lane4-demo`·kind를 쓰는 동안에는 시작하지 않는다.

```powershell
bash D:/ticketpass-locks/lock.sh take docker lane-fix-demo-browser
node tools/local/demo.mjs up          # PEAKET_DEMO_GATEWAY_BASE_PORT를 넣지 않는다(기본 18441)
node tools/local/demo.mjs seed
```

1. **웹 CSP 환경 값**: `kubectl --kubeconfig .cache/peaket-tools/kubeconfig-lane4-demo -n web get deploy web -o jsonpath="{.spec.template.spec.containers[0].env[?(@.name=='PEAKET_CSP_ORIGINS')].value}"`가 `api:https://api.peaket.example:18441`을 포함한다.
2. **응답 CSP**: `curl -sk -D - -o NUL https://www.peaket.example:18441/my/tickets --resolve www.peaket.example:18441:127.0.0.1`의 `Content-Security-Policy` `connect-src`에 `https://api.peaket.example:18441`이 있다.
3. **gw-ops 정책**: `kubectl ... -n envoy-gateway-system get envoyextensionpolicy gw-ops-api-edge gw-ops-public-edge -o json`에서 두 `filterContext`가 `requireOriginVerify:false`·`opsAllowedIpsEnv` 없음이고, `originVerify`·토큰/리프레시 쿠키·`csrfOrigin`이 남아 있다.
4. **프리플라이트**: `curl -sk -i -X OPTIONS https://ops-api.peaket.example:18444/v1/ops/events/{event}/live --resolve ops-api.peaket.example:18444:127.0.0.1 -H "Origin: https://console.peaket.example:18444" -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: authorization"`가 CORS 성공(200/204, `Access-Control-Allow-Origin`)이다. **403이 아니어야 한다.**
5. **JWT·CSRF 유지**: 같은 API를 토큰 없이 부르면 **401**(403이 아님), 잘못된 `Origin`으로 쓰기 POST를 보내면 **403**(CSRF), 올바른 데모 토큰으로는 200이다. 이 세 가지를 함께 본다. 하나라도 403/401이 뒤바뀌면 예외가 너무 넓어진 것이다.
6. **브라우저**: `node tools/local/demo-auth.mjs fan jimin`·`admin sujin`으로 세션을 만든 뒤 Playwright/Claude in Chrome으로 `https://www.peaket.example:18441/my/tickets`와 `https://console.peaket.example:18444/commands`를 연다. `/my/tickets`의 Network에서 `GET /v1/tickets`가 200이고 Console에 CSP 위반이 없어야 하며, 관제 콘솔의 프리플라이트·API가 403 없이 뜨고 명령 화면이 그려져야 한다.
7. **끝나면**: `node tools/local/demo.mjs down`(또는 `--keep`으로 남긴 경우 `demo-down`) 뒤 `bash D:/ticketpass-locks/lock.sh drop docker lane-fix-demo-browser`.

- 이 확인은 B 묶음의 합치기 조건이 아니다(§8.6 9). 결과는 계획 파일 `## 시험 결과`/`## 기록`과, 브라우저 확인을 따로 남길 때는 `docs/review/browser-check/` 아래 이 묶음 이름의 파일에 적는다. 데모 잠금 때문에 이번에 못 하면 **미실행**으로 정직하게 남기고 기록 R에 "데모 잠금 뒤 확인"으로 넘긴다.

## 9. 열차·기록

- **열차**: 이 고침은 `develop`에 바로 푸시하지 않고 **다음 열차**에 싣는다. 현재 `train/combined-2026-12-11`은 `origin/develop` `6a2927ebd`와 같은 지점(R-1017 기록 머리)이라 이미 합쳐진 상태다. 다음 열차를 새로 세울 때 이 묶음을 얹고, 열차 CI에서 `tools-check`·`node`를 함께 확인한다. 푸시·열차 합치기는 감독 몫이다.
- **기록 R**: 계획 시점 `node tools/ci/records.mjs --next-r` → **R-1019**. 기록 담당은 기록 직전에 다시 `--next-r`로 확인해 최신 번호를 쓴다(다른 세션이 R-1018을 쓸 수 있다).
- **기록이 바꿀 곳**:
  - `docs/PROGRESS.md`: 맨 위 진행 로그에 R-1019 한 줄(두 결함, 시험 `FIXDBR ①~④`, 게이트 결과, 데모 잠금 뒤 확인 여부). 40,960바이트를 넘으면 오래된 줄을 `docs/progress-archive.md` 끝 절로 옮긴다.
  - `docs/BUILD_ORDER.md`: BAT-087 행 비고에 "기본 포트 데모 웹 CSP·gw-ops API 원본 확인 예외를 저장소 도구에 넣었다"를 더한다. 행 상태·출시 범위는 바꾸지 않는다.
  - `docs/lanes/lane4.md`: BAT-087 후속 줄에 닫힘과 남은 데모 확인을 적는다.
  - `docs/review/consistency-review.md`·`docs/00-summary.md` §4: 손으로 쓰지 않고 `node tools/ci/records.mjs`가 만든다.
  - 이 계획 파일: `## 기록`과 `## 담당 표`의 자기 줄.
- **기록 커밋 꼬리말**: `Role: record`, `Agent-Session: <기록 세션>`, `Agent-Model: deepseek-v4.1-flash`, `Batch: FIX-demo-browser-repro`. 기록 커밋은 `docs/` 아래와 `.md`만 바꾼다(`deploy/`·`tools/`·잠금 파일 금지).

## 10. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9ba315e3ffextKcOJY9ZkTO5O | deepseek-v4.1-flash | 2026-12-11T18:17+09:00 | 2026-12-11T18:40+09:00 |
| test | ses_d9b936302ffeMOUDz3Okk5yPCy | deepseek-v4.1-flash | 2026-12-11T18:26+09:00 | 2026-12-11T18:36+09:00 |
| review | ses_d9b88630fffej8R8uTRQB5GOdk | deepseek-v4.1-flash | 2026-12-11T18:42+09:00 | 2026-12-11T19:00+09:00 |
| test | ses_d9b936302ffeMOUDz3Okk5yPCy | deepseek-v4.1-flash | 2026-12-11T18:46+09:00 | 2026-12-11T18:49+09:00 |
| impl | ses_d9b7496ebffe1CbagoWLAZxulB | deepseek-v4.1-flash | 2026-12-11T19:01+09:00 | 2026-12-11T19:04+09:00 |

- 시험·시험 리뷰·구현·기록 담당은 시작할 때 자기 줄을 더한다. 세션 ID는 실제 값을 쓰고, 시각은 오프셋을 단 ISO 8601로 적는다.
- B 묶음이라 시험 리뷰 뒤 구현하고, 구현 리뷰·검증 줄은 만들지 않는다.
- 기록 담당(세션 `ses_d9b6cbf8effeDuNr17ZB6dCfFM`, deepseek-v4.1-flash, 2026-12-11T19:06+09:00~19:25+09:00)은 roles-check가 받는 표 역할(plan·test·impl·review·verify·doc)이 아니어서 표에 줄을 더하지 않고 이 줄과 `## 기록`으로 남긴다.

## 11. 실패 확인

시험 담당이 채운다. 구현 전 기준 트리(계획 커밋 뒤)에서 `node --test tools/local/demo-objects.test.mjs`를 돌려 `FIXDBR ①~④`가 실패하는 것을 보고, 돌린 명령·시험 수·실패 수·실패 까닭 한 줄만 적는다. 출력 전체를 붙여 넣지 않는다.

**실측(2026-12-11, Windows·Node 24.18.0, 계획 커밋 `4030a002d` 뒤 구현 전):**

| 명령 | 결과 |
| --- | --- |
| `node --test tools/local/demo-objects.test.mjs` | **28개 중 26 통과·2 실패**(기존 24 + 새 `FIXDBR` 4) |
| 같은 명령 TAP 실패 이름 | `FIXDBR ① 기본 포트(18441) …`, `FIXDBR ③ 데모 오버레이는 gw-ops API 라우트 정책 둘 …` |

- `FIXDBR ①`(빨강): `demoPortEnvOverrides(demoGatewayPorts(18441))`가 `{}`를 돌려줘 웹 CSP 오버레이 키 목록이 `[]`다. 그래서 `renderCsp('B')`의 `connect-src`에 `:18441`을 넣을 값 자체가 없다.
- `FIXDBR ②`(초록): 19441 오버레이의 여섯 키와 웹 CSP 값이 계획 §4.1의 기대와 같다(기본 포트 고침이 이 경로를 줄이지 않았는지 보는 보호 시험).
- `FIXDBR ③`(빨강): 데모 오버레이의 `gw-ops-api-edge.filterContext.requireOriginVerify`가 `true`이고 `opsAllowedIpsEnv`가 남아 있다. `gw-ops-public-edge`도 같다.
- `FIXDBR ④`(초록): `deploy/gateways` 원본 세 정책(`gw-ops-edge`·`gw-ops-api-edge`·`gw-ops-public-edge`)은 `requireOriginVerify: true`·`opsAllowedIpsEnv`를 그대로 싣고, `demoConsoleEdge`도 그대로이며, `demoGatewayObjects`는 입력을 바꾸지 않는다(운영 정의를 지키는 보호 시험).

같은 시점의 다른 게이트: `node --test "deploy/gateways/test/*.test.mjs"` **136/136**, `node --test packages/config/headers/headers.test.mjs` **11/11**, `node --check tools/local/demo-objects.mjs` 통과. kind/브라우저 확인은 데모 잠금 때문에 하지 않았다(§8).

**RV-01·RV-02 반영 뒤 재실측(2026-12-11, Windows·Node 24.18.0, 시험 커밋 `f727e4ba2` + 후속 수정, 구현 전):**

| 명령 | 결과 |
| --- | --- |
| `node --test tools/local/demo-objects.test.mjs` | **28개 중 25 통과·3 실패** |
| 같은 명령 TAP 실패 이름 | `DS-04 포트를 옮긴 무대는 …`, `FIXDBR ① 기본 포트(18441) …`, `FIXDBR ③ 데모 오버레이는 gw-ops API 라우트 정책 둘 …` |

- `DS-04`(빨강, RV-01 반영): 기본 포트 단언이 이제 `demoPortEnvOverrides(demoGatewayPorts(18441))`의 키가 `['web']`인지 본다. 구현 전에는 `[]`라 빨강이고, 구현 뒤 초록이 된다. 19441 부분(여섯 키·값)은 그대로 통과한다.
- `FIXDBR ①`(빨강): 까닭은 위와 같다(웹 CSP 오버레이가 없다).
- `FIXDBR ③`(빨강): `gw-ops-api-edge.filterContext.requireOriginVerify`가 `true`다. 새로 더한 `gw-ops-edge` 엄격성 단언(RV-02)은 지금 데모 사본이 원본 그대로라 통과하지만, 같은 시험이 앞 단언에서 먼저 멈춘다. 구현 뒤 "두 라우트 정책만 풀었는지"를 잠근다.
- `FIXDBR ②`·`FIXDBR ④`(초록): 보호 시험 그대로다.
- 구현 뒤 기대는 **28/28**이다(리뷰가 적은 "26/2"는 `DS-04`의 새 단언을 세지 않은 산술 오차다).

## 시험 이의

- **RV-01·RV-02를 반영했다(후속 시험 커밋).** `DS-04`의 기본 포트 단언을 `['web']`으로 바꾸고, `FIXDBR ③`에 데모 `gw-ops-edge`가 엄격한지(`requireOriginVerify: true`·`opsAllowedIpsEnv`)를 더했다. 구현 파일은 건드리지 않았다.
- **RV-01 뒤 구현 전 기대 수는 리뷰가 적은 "26 통과·2 실패"가 아니라 "25 통과·3 실패"다.** `DS-04`가 이제 구현이 낼 새 동작(`{ web }`)을 단언하므로 구현 전에는 그 한 줄도 빨강이다. ①③은 같은 까닭으로 빨강, ②④는 초록이다. 시험을 약화하지 않고 구현 뒤 28/28이 되는 정상적인 red→green이므로, 리뷰의 "26/2" 기대는 산술을 고쳐 읽으면 된다.
- **계획 §4.3의 "①~④가 모두 빨강"은 §4.1·§4.2의 설계와 어긋난다.** ②(19441)는 이미 동작하는 경로를 잠그는 보호 시험이고, ④는 운영 정의·입력 불변·`demoConsoleEdge`를 지키는 보호 시험이라 구현 전에도 초록이다. 리뷰가 이 판단을 받아들였다(§12 "조건 아님").
- **`demoGatewayObjects`의 "정책·filterContext가 없으면 던진다"(계획 §4.2)는 시험하지 않는다.** `FIXDBR ③`은 정상 `deploy/gateways` 입력에서 두 정책을 이름으로 찾아 `filterContext`가 하나인지만 본다. 실패 입력에서 던지는지는 이 묶음의 두 결함 회귀와 별개이고, 리뷰도 조건 아님으로 확인했다.

## 12. 리뷰

### 시험 리뷰

#### 판정

**조건부 통과(조건 2건, 둘 다 `Fix-By: test`).** 시험은 두 결함을 겨누고 있고 ①③이 의도한 까닭으로 빨강, ②④는 실제 값을 단언하는 보호 시험이다. 다만 (가) 기존 `DS-04` 시험이 §4.1 구현과 충돌해 구현 전에 시험 담당이 별도 커밋으로 고쳐야 하고, (나) 데모 사본의 `gw-ops-edge`가 엄격한지 아무 시험도 보지 않는다. 두 조건을 고친 뒤 짧은 다시 보기(리뷰)로 시험을 고정하고 나서 구현을 시작한다. 지금 구현을 시작하면 `DS-04`가 빨강이 되고 구현 담당은 시험 파일을 고칠 수 없어(`roles-check`) 막힌다. B라 구현 리뷰는 없다.

#### 근거(실측)

- 기준: 가지 `fix/demo-browser-repro`, 머리 `f727e4ba2`, 계획 `4030a002d`, Windows·Node 24.18.0. Docker·kind는 데모 잠금 때문에 부르지 않았다.
- `node --test tools/local/demo-objects.test.mjs` → **28개 중 26 통과·2 실패**. 실패는 `FIXDBR ①`(260행: `Object.keys(over)`가 `[]`, 기대 `['web']`)과 `FIXDBR ③`(315행: `gw-ops-api-edge.requireOriginVerify`가 `true`, 기대 `false`)뿐이다. ②④는 초록. 계획 §11의 실패 확인과 같다.
- `node --test "deploy/gateways/test/*.test.mjs"` → **136/136**, `node --test packages/config/headers/headers.test.mjs` → **11/11**. 운영 정의·CSP 정본을 고치지 않았다.
- `python -X utf8 tools/doc-check/check_all.py` → **오류 0**(경고 23은 이 묶음 밖의 기존 경로·API·mermaid 경고), `node --check tools/local/demo-objects.mjs` 통과, `git diff --check` 깨끗함.
- 시험 커밋 `f727e4ba2`는 `tools/local/demo-objects.test.mjs`(+140)와 이 계획(+21)만 바꿨다. `deploy/`·`packages/`·`apps/`·제품 코드는 바뀌지 않았다.
- ①은 `renderCsp('B', …)`가 만든 실제 `connect-src` 토큰에 `https://api.peaket.example:18441`·`:18442`가 있고 포트 없는 정본 출처가 없음을 단언한다. 기대 객체를 `demoOrigins(ports)`에서 만들지만, 이 함수는 계획 §4.1이 정한 단일 원천이고 시험이 `:18441`~`:18445` 리터럴·`wss://api.peaket.example:18441`·실제 `connect-src` 토큰을 함께 잠그므로 빈 통과가 아니다.
- ②는 19441의 여섯 키와 값을 정본 리터럴로 잠근다. ③은 두 라우트 정책의 `filterContext`에서 `requireOriginVerify`만 꺼지고 `opsAllowedIpsEnv`가 사라지며 `originVerify`·`checkTyp`·토큰/리프레시 쿠키·`refreshPath`·`csrfOrigin`이 남는지, 라우트마다 정책이 하나인지, `gw-ops-api-security`의 `admin-ops` JWT(`aud: ops`)·`Deny` 기본·`valid-token Allow`·CSRF/CORS 데모 출처가 남는지 본다. ④는 원본 세 정책의 엄격함, `demoGatewayObjects`의 입력 불변, `demo-console-edge`의 대상·값을 잠근다. `skip`·`only`·`retry`·고정 대기·`as any`·모킹은 없다. ②가 기존 `DS-04`의 19441 부분과 겹치지만 독립 보호 시험으로 남길 만하다.

#### 조건

**RV-01 (필수, `Fix-By: test`) — `DS-04`의 기본 포트 단언을 구현과 맞춘다.**

- 지금 `tools/local/demo-objects.test.mjs:214`는 `assert.deepEqual(demoPortEnvOverrides(demoGatewayPorts(18441)), {}, '기본 포트는 덮지 않는다')`다. §4.1 구현은 기본 포트에서 `{ web }`을 돌려주므로 이 줄이 빨강이 된다.
- 214행만 다음으로 바꾸고, 215~237행(19441의 여섯 키·값)은 그대로 둔다:

  ```js
  assert.deepEqual(Object.keys(demoPortEnvOverrides(demoGatewayPorts(18441))), ['web'], '기본 포트도 웹 CSP만 덮는다');
  ```

- 시험 이름·주석이 "포트를 옮긴 무대"만 말하므로, 기본 포트도 웹 CSP를 덮는다는 한 줄 주석을 바로 위에 더한다. 값의 전수 단언은 `FIXDBR ①`이 맡으므로 커버리지는 줄지 않는다.
- 이 수정은 **구현 전 별도 시험 커밋**(`test(...)`, `Fix-By: test`, `Finding: RV-01`)으로 넣는다. 같은 커밋에서 계획 §4.3(94행)·§5(103행)의 "기존 시험·단언은 그대로"를 "`DS-04`는 이 조건대로 214행만 최소 수정한다"로 고쳐 계획과 시험을 맞춘다.
- 고친 뒤 기대(**2026-12-11 다시 보기에서 정정**): `node --test tools/local/demo-objects.test.mjs` → 28개 중 **25 통과·3 실패**(DS-04·①③). `DS-04`도 구현이 낼 새 동작(`['web']`)을 단언하므로 구현 전에는 함께 빨강이다. 처음 적은 "26/2"는 `DS-04`를 세지 않은 산술 오차였다. 구현 뒤에는 28/28.

**RV-02 (필수, `Fix-By: test`) — 데모에서 `gw-ops-edge`가 엄격한지도 잠근다.**

- `FIXDBR ④`는 `deploy/gateways` **원본**의 `gw-ops-edge`만 보고, `FIXDBR ③`은 라우트 정책 둘만 본다. 그래서 구현이 실수로(예: 이름 접미사로 모든 `gw-ops-*-edge`를 고쳐) 데모 사본의 게이트웨이 정책까지 풀어도 모든 시험이 초록으로 남는다. §14의 "과도한 예외 범위" 위험이 시험으로 잠기지 않은 곳이다.
- `FIXDBR ③`의 두 라우트 정책 반복 뒤에 다음을 더한다:

  ```js
  const gatewayEdge = filterContextsOf(defs, 'gw-ops-edge');
  assert.equal(gatewayEdge.length, 1, 'gw-ops-edge의 filterContext가 하나가 아니다');
  assert.equal(gatewayEdge[0].requireOriginVerify, true, '데모에서도 게이트웨이 정책 gw-ops-edge는 원본 확인을 요구한다');
  assert.equal(gatewayEdge[0].opsAllowedIpsEnv, 'PEAKET_OPS_ALLOWED_IPS', '데모에서도 gw-ops-edge는 허용 IP를 본다');
  ```

- 구현 전에는 ①③이 이미 빨강이라 이 단언이 실패까닭을 바꾸지 않고, 구현 뒤에는 "두 라우트 정책만 풀었다"를 잠근다.
- 같은 시험 커밋(`Fix-By: test`, `Finding: RV-02`)으로 넣는다. RV-01과 한 커밋에 함께 넣어도 된다(둘 다 시험 파일과 계획 문서만 바꾼다).

#### 조건 아님(확인만)

- `demoGatewayObjects`가 정책·`filterContext`를 못 찾으면 던지는 동작(계획 §4.2)은 시험하지 않는다. 원본 이름·모양이 바뀌면 `FIXDBR ④`가 먼저 빨강이 되고, 이 던지기는 조용한 손실을 막는 fail-loud 보조 장치다. 별도 음성 시험은 이 묶음의 두 결함 회귀와 별개라 지금 넣지 않는다(시험 담당의 `## 시험 이의` 셋째 줄과 같은 판단).
- ②④가 구현 전에 초록인 것은 빈 통과가 아니다. ②는 19441의 여섯 키·값을 리터럴로 잠그고, ④는 원본 세 정책·입력 불변·`demo-console-edge`를 리터럴로 잠근다. 계획 §4.3의 "①~④ 모두 빨강"은 §4.1·§4.2 설계와 어긋나므로 시험 담당이 "①③만 빨강, ②④는 보호 시험"으로 바로잡은 것을 받아들인다.
- kind/브라우저 확인 미실행은 정직하다. 데모 잠금이 다른 세션에 있고, §8.6 9가 브라우저 확인을 합치기 조건이 아니라고 정한다. 계획 §8이 미실행과 잠금 뒤 확인 항목(웹 CSP 환경 값·응답 CSP·프리플라이트·JWT/CSRF·브라우저)을 구체적으로 남겼고 기록 R에도 넘긴다. 다만 이 묶음은 브라우저에서 재현되는 결함을 다루므로, 잠금이 풀리면 §8의 1~6을 실제로 눌러 보고 결과를 `docs/review/browser-check/` 또는 기록 R에 남기는 일을 생략하지 않는다.
- 운영·스테이징 동작은 그대로다. `deploy/gateways` 원본 세 정책은 `requireOriginVerify: true`·`opsAllowedIpsEnv`를 유지하고(④ 초록), 게이트웨이 정적 시험 136개와 CSP 정본 시험 11개가 초록이다. 이 묶음의 예외는 `demoGatewayObjects`가 메모리에서 만드는 사본에만 있다.

#### 다시 보기 — RV-01·RV-02 반영 확인(2026-12-11)

**최종 판정: 통과(조건 없음).** RV-01·RV-02 모두 닫혔고, 시험을 약화한 곳이 없다. **구현을 시작해도 된다.**

- 확인한 커밋: `8621307fd`(시험 후속). 바뀐 파일은 `tools/local/demo-objects.test.mjs`와 이 계획뿐이고, 구현 파일(`tools/local/demo-objects.mjs`)·`deploy/`·`packages/`는 건드리지 않았다.
- **RV-01 닫힘.** `DS-04`의 기본 포트 단언은 `assert.deepEqual(Object.keys(demoPortEnvOverrides(demoGatewayPorts(18441))), ['web'], '기본 포트도 웹 CSP만 덮는다')`로 바뀌었고(주석이 한 줄 늘어 실제 줄은 214가 아니라 215다), 19441 부분(여섯 키·값)은 글자 그대로다. 최소 수정이다: 예전 `{}` 단언은 §4.1 구현과 충돌해 고칠 수밖에 없고, 새 단언은 기본 포트의 오버레이가 `web` 하나뿐임을 잠근다. 값의 전수 단언은 `FIXDBR ①`이 맡으므로(파싱한 CSP 객체·실제 `connect-src`) 커버리지는 줄지 않았고, 오히려 예전에 없던 기본 포트 웹 CSP 회귀를 잡는다. `web`이 빈 객체여도 DS-04는 통과하지만 ①이 빨강이 되므로 두 시험을 함께 읽으면 빈 통과가 없다.
- **RV-02 닫힘.** `FIXDBR ③`이 기존 `filterContextsOf(defs, 'gw-ops-edge')`로 데모 사본의 게이트웨이 정책을 찾아 `filterContext` 수 1, `requireOriginVerify: true`, `opsAllowedIpsEnv: 'PEAKET_OPS_ALLOWED_IPS'`를 단언한다. 이름 접미사(`*-edge`)로 모든 정책을 풀거나, 라우트 정책과 게이트웨이 정책을 함께 고치는 구현은 이 세 단언에서 빨강이 된다. 라우트 정책 둘만 고치는 정상 구현은 통과한다. 새 헬퍼·모킹·분기 없이 기존 헬퍼만 썼다.
- **산술 정정.** 시험 후속 커밋의 25/28이 맞다. 28 = 기존 24 + `FIXDBR` 4이고, 구현 전에는 `DS-04`(새 기본 포트 단언) + `FIXDBR ①` + `FIXDBR ③` 세 개가 빨강, 나머지 25개가 초록이다. RV-02가 ③의 앞 단언에서 멈추므로 실패 시험 수를 늘리지 않는다. 구현 뒤에는 28/28이 기대다. 1차 리뷰의 "26/2"는 `DS-04`가 새 동작을 단언하게 된 것을 세지 않은 오차였고, 시험 담당이 `## 시험 이의`에 바로잡은 것을 받아들인다.
- **실측(이번 다시 보기).** `node --test tools/local/demo-objects.test.mjs` → **28개 중 25 통과·3 실패**, 실패는 `DS-04`(215행, `[]` vs `['web']`)·`FIXDBR ①`(261행)·`FIXDBR ③`(316행, `requireOriginVerify` `true` vs `false`)뿐이다. `node --test "deploy/gateways/test/*.test.mjs"` **136/136**, `node --test packages/config/headers/headers.test.mjs` **11/11**, `python -X utf8 tools/doc-check/check_all.py` **오류 0**(경고 23은 기존 것), `git diff --check` 깨끗함.
- **안티패턴 없음.** 새 변경에 `skip`·`only`·`todo`·`retry`·고정 대기·`setTimeout`·`as any`·`as unknown`이 없다. ②④의 보호 단언과 ①③의 새 단언은 모두 정확한 값·모양을 본다.
- **공정 기록(막는 조건 아님).** 시험 후속 커밋은 `Role: test`이고 `Fix-By: test`·`Finding: RV-01/RV-02` 꼬리말은 없다. `roles-check`는 이 커밋을 시험 쪽 커밋으로 세고, 마지막 시험 커밋 뒤에 이 다시 보기 리뷰가 오므로 차례는 맞다. 기록 담당이 기록 R에 RV-01·RV-02 반영을 한 줄로 남겨 추적을 보완한다.
- **다음:** 구현 담당이 §4.1·§4.2를 구현한다. 구현 뒤 기대는 `node --test tools/local/demo-objects.test.mjs` 28/28, 게이트웨이 136/136, 헤더 11/11, `pnpm lint`, doc-check 오류 0이다. kind/브라우저 확인은 데모 잠금이 풀린 뒤 §8대로 한다.

## 13. 시험 결과

구현 담당이 고정된 시험을 통과한 뒤 채운다. `FIXDBR ①~④` 통과 수, `node --test "deploy/gateways/test/*.test.mjs"`·`packages/config/headers/headers.test.mjs`·`pnpm lint`·`doc-check` 결과, 바뀐 파일이 `tools/local/demo-objects.mjs` 하나인지(`git diff --stat`), 데모 잠금 때문에 kind/브라우저를 못 했으면 **미실행**과 까닭을 적는다.

**실측(2026-12-11, Windows·Node 24.18.0, 구현 커밋 직전 작업 트리·기반 `3a0ae3045`):**

| 명령 | 결과 |
| --- | --- |
| `node --test tools/local/demo-objects.test.mjs` | **28/28 통과**(`FIXDBR ①~④` 넷 다 초록, 고정된 `DS-04` 포함) |
| `node --test "deploy/gateways/test/*.test.mjs"` | **136/136 통과**(운영 정의 회귀 가드, 시험 파일 고치지 않음) |
| `node --test packages/config/headers/headers.test.mjs` | **11/11 통과**(CSP 정본, 시험 파일 고치지 않음) |
| `node --check tools/local/demo-objects.mjs` | 통과 |
| `corepack pnpm lint` | 통과(exit 0) |
| `python -I -X utf8 tools/doc-check/check_all.py` | **오류 0**(경고 23은 이 묶음 밖의 기존 경로·API·mermaid 경고) |
| `git diff --check` | 깨끗함 |
| `git diff --stat` | `tools/local/demo-objects.mjs` 하나(+48/−15) |

- **kind·브라우저 확인은 미실행**이다. 데모 잠금(Docker·kind)이 다른 세션에 있어 `node tools/local/demo.mjs up`·`seed`와 §8의 브라우저 확인을 시작하지 못했다. 새 `demo`를 기본 포트(18441~18445)로 올린 뒤 §8 1~6(웹 `PEAKET_CSP_ORIGINS`·응답 CSP `connect-src`·gw-ops 두 정책·프리플라이트·JWT/CSRF 유지·브라우저 화면)을 확인하는 일은 **합치기 뒤로 미룬다**. 이 묶음은 라이브 데모·브라우저 동작을 주장하지 않으며, 새 `demo` 한 번이 그 증거다.
- `roles-check`는 구현 커밋 직전 `impl`·`record`가 남아 실패하는 것이 정상이다(§7).

## 구현

- `tools/local/demo-objects.mjs`만 바꿨다(§4.1·§4.2, `git diff --stat` +48/−15). 시험 파일·`deploy/gateways/**`·`deploy/envs/**`·`packages/**`·`apps/**`·제품 코드는 건드리지 않았다.
- `demoPortEnvOverrides()`: `web.PEAKET_CSP_ORIGINS`를 항상 `demoOrigins(ports)`에서 먼저 만들고, 기본 포트(`ports.www === DEMO_GATEWAY_PORTS.www`)에는 `{ web }`만 돌려준다. 그래서 `cluster.mjs demo`가 기본 포트에서도 웹 Deployment에 포트 붙은 출처를 넣고, 포트 없는 `PROD_ORIGINS`로 떨어지지 않는다. 비기본 포트의 기존 여섯 키 오버레이는 키 이름·값 그대로다(나머지 워크로드 롤아웃은 늘리지 않는다).
- `demoGatewayObjects()`: 사본을 만든 뒤 `demoOpsRouteEdgeException()`이 이름이 `gw-ops-api-edge`·`gw-ops-public-edge`인 `EnvoyExtensionPolicy` 사본의 모든 ValueRef `filterContext`에서 `requireOriginVerify`만 `false`로 바꾸고 `opsAllowedIpsEnv`만 지운다. `originVerify`(끝단 머리 지우기)·`checkTyp`·토큰/리프레시 쿠키·`refreshPath`·`csrfOrigin`은 남기고, `gw-ops-edge`·`demo-console-edge`·`deploy/gateways` 원본·공통 Lua·JWT·CSRF·CORS는 건드리지 않았다. 정책이나 `filterContext`를 못 찾으면 던져, 운영 정의의 이름·모양이 바뀌면 데모가 조용히 예외를 잃지 않는다(fail-loud).
- `demoConsoleEdge()` 주석은 API 라우트 정책을 "그대로 둔다"에서 "`demoOpsRouteEdgeException`이 같은 방식으로 기존 라우트 정책 사본만 푼다"로 맞췄다(객체 값은 그대로).
- **미실행·넘김**: kind/브라우저 확인은 데모 잠금 때문에 하지 않았다. 기록 R에는 "기본 포트 새 `demo`·브라우저 확인은 잠금 뒤"로 남긴다(§8).

## 14. 위험과 대응

| 위험 | 왜 생기나 | 대응 |
| --- | --- | --- |
| **보안 회귀** | `requireOriginVerify: false`는 로컬 데모에서 원본 확인 없이 API 라우트를 통과시킨다 | `deploy/gateways` 원본·공통 Lua·스테이징·운영 값은 바꾸지 않는다. `originVerify: true`로 끝단 머리 지우기는 유지하고, JWT(`gw-ops-api-security`)와 CSRF Origin(`csrfOrigin`·`additionalOrigins`)은 그대로 둔다. 데모 클러스터는 127.0.0.1 포트에만 열리고 `demo-down`으로 지운다. `FIXDBR ③·④`와 `admin-auth.test.mjs`가 이 경계를 잠근다 |
| **CSP 값 중복·표류** | YAML에 18441~18445를 적으면 `demoOrigins()`와 두 원천이 된다 | YAML에 적지 않고 `demoPortEnvOverrides()`가 항상 `demoOrigins(ports)`에서 만든다. 기본·비기본 포트를 함께 시험해 한쪽만 고치는 회귀를 잡는다 |
| **라우트 정책 우선순위** | v1.10은 한 대상에 EnvoyExtensionPolicy 하나만 붙이고, 라우트 정책이 게이트웨이 정책을 통째로 덮는다 | 새 정책을 더하지 않고 기존 `gw-ops-api-edge`·`gw-ops-public-edge` 사본을 바꾼다. 두 라우트 각각 정책이 하나뿐인지 시험으로 센다. `gw-ops-edge`는 운영과 가깝게 두고, API 경로가 전부 라우트 정책에 덮인다는 것을 확인한다 |
| **기본 포트에서만 고침** | 비기본 포트는 이미 동작해 시험이 없으면 기본 경로만 깨진다 | `FIXDBR ①`(기본)과 `FIXDBR ②`(19441)를 둘 다 둔다. `demo-images.mjs`가 이미지에 굽는 `NEXT_PUBLIC_*`도 같은 `demoOrigins()`를 쓰므로 런타임 CSP와 짝이 맞는다 |
| **데모 잠금 경쟁** | kind·Docker·브라우저 확인은 다른 세션과 같은 PC 자원을 쓴다 | 단위·정적 게이트만 먼저 돌리고, kind/브라우저는 `lock.sh take docker lane-fix-demo-browser` 뒤에만 한다. 못 하면 미실행으로 남긴다 |
| **과도한 예외 범위** | `gw-ops-edge`까지 풀면 `gw-ops-not-found`·`gw-ops-trace`까지 원본 확인이 사라진다 | 이 계획은 API 라우트 정책 둘만 푼다. 라이브 패치와 다르므로 §감독에게에 확인 사항으로 적는다 |

## 감독에게

1. **local-demo 전용이 안전한 이유**: 이 고침은 `tools/local/demo-objects.mjs`가 만드는 **객체 사본**만 바꾼다. `deploy/gateways/gw-ops.yaml`·`00-common.yaml`·공통 Lua·`deploy/envs/staging`·`deploy/envs/prod`·클라우드 값은 그대로다. 게이트웨이 정책의 `originVerify: true`(끝단 머리 지우기), 토큰 쿠키, JWT 인가, CSRF Origin 검사는 남는다. 데모 무대는 `127.0.0.1` 포트에만 열리고 `demo-down`으로 사라진다. 운영에서 이 경로를 타려면 누군가 `deploy/gateways`를 고쳐야 하고, 그때는 `admin-auth.test.mjs`와 `FIXDBR ④`가 빨강이 된다.
2. **새 `demo`에서 반드시 확인할 것**: (가) 웹 Deployment `PEAKET_CSP_ORIGINS`에 `:18441`~`:18445`, (나) `/my/tickets` 응답 CSP `connect-src`에 `:18441`, (다) 브라우저 `/my/tickets`의 `GET /v1/tickets` 200·CSP 위반 0, (라) 관제 콘솔 프리플라이트 200/204, (마) 토큰 없는 API 401·잘못된 Origin 쓰기 403·올바른 토큰 200(JWT·CSRF 유지), (바) `gw-ops-api-edge`·`gw-ops-public-edge`에 `requireOriginVerify:false`·`opsAllowedIpsEnv` 없음. 이 여섯이 §8의 판정이다.
3. **두 결함을 한 묶음으로 둘 것인가**: **한 묶음이 낫다.** 둘 다 `tools/local/demo-objects.mjs`의 기본 포트/오버레이 경로에서 나오고, 같은 `demo-objects.test.mjs`·같은 새 `demo` 한 번으로 확인한다. 나누면 비싼 데모 잠금·부팅을 두 번 잡아야 하고, CSP만 먼저 합치고 관제를 뒤로 미루는 이득도 크지 않다. 다만 둘은 서로 독립적인 변경이라, 열차 일정이 급하면 CSP(①②)만 먼저 합치고 관제(③④)를 다음 열차로 보내는 분리는 가능하다.
4. **라이브 패치와 다른 점**: 라이브 패치는 `gw-ops-edge`(게이트웨이 수준)까지 풀었다. 이 계획은 브라우저가 부르는 API 라우트를 덮는 `gw-ops-api-edge`·`gw-ops-public-edge`만 푼다. 게이트웨이 정책은 `gw-ops-trace`(TRACE 전용)·`gw-ops-not-found`(없는 경로)에만 닿아 콘솔 API 성공 경로가 아니다. kind/브라우저 확인에서 404·TRACE까지 봐야 할 이유가 생기면 같은 함수에 `gw-ops-edge`를 더하는 한 줄로 끝난다. 지금 범위에 포함하길 원하면 알려 달라.
5. **기록·열차**: 기록 R은 기록 직전 `--next-r`로 확정하며(계획 시점 R-1019는 낡아 실제 **R-1022**), `train/combined-2026-12-11`(`6a2927ebd`) 뒤 **다음 열차**에 싣는다. 데모 잠금 때문에 kind/브라우저를 이번에 못 하면 기록 R에 "미실행, 잠금 뒤 확인"으로 남기고, 데모 단계에서 다시 확인한다.

## 기록

- **R-1022(2026-12-11, 기록 담당 세션 `ses_d9b6cbf8effeDuNr17ZB6dCfFM`)**: 계획 `4030a002d`·시험 `f727e4ba2`(+ 시험 조건 고침 `8621307fd`)·시험 리뷰 `70ad5121c`(조건부)·다시 보기 `3a0ae3045`(통과)·구현 `416525a2b`. 기록 직전 `node tools/ci/records.mjs --next-r`가 **R-1022**를 골랐다(계획 §9의 R-1019는 낡았고, 다른 가지의 R-1018~R-1021이 이미 자리를 잡았다).
- **고침**: 기본 포트 데모의 웹 CSP(웹 파드 `PEAKET_CSP_ORIGINS`를 `demoOrigins()`의 18441~18445로)와 gw-ops API 라우트 원본 확인 예외(`gw-ops-api-edge`·`gw-ops-public-edge` 사본만 `requireOriginVerify:false`·`opsAllowedIpsEnv` 삭제, `originVerify`·JWT·CSRF·쿠키·`gw-ops-edge`·`deploy/gateways` 원본 불변). 바뀐 제품 파일은 `tools/local/demo-objects.mjs` 하나다.
- **시험**: `FIXDBR ①~④` 포함 `node --test tools/local/demo-objects.test.mjs` **28/28**, `node --test "deploy/gateways/test/*.test.mjs"` **136/136**, `node --test packages/config/headers/headers.test.mjs` **11/11**.
- **게이트(2026-12-11, 기록 커밋 뒤)**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/records.mjs --check` "기록 표가 맞다", `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과, `git diff --check` 출력 없음.
- **바꾼 기록 파일**: `docs/PROGRESS.md`(R-1022를 진행 로그 맨 위에, 가장 아래 R-1014는 `docs/progress-archive.md` §6.19로 옮겨 40,960바이트 이하 유지), `docs/BUILD_ORDER.md` BAT-087 비고, `docs/lanes/lane4.md` BAT-087 후속 줄, 이 계획 파일, `docs/review/consistency-review.md`·`docs/00-summary.md`(`records.mjs`가 채움). BAT-087 행 상태는 바꾸지 않았다.
- **미실행·넘김**: **kind/브라우저 확인은 데모 잠금 때문에 미실행**이다. 이 고침의 증거는 잠금이 풀린 뒤 기본 포트(`PEAKET_DEMO_GATEWAY_BASE_PORT` 없이) 새 `node tools/local/demo.mjs all`과 §8 1~6의 웹 CSP 환경 값·응답 `connect-src`·두 정책·프리플라이트·JWT/CSRF 유지·브라우저 화면이다. 이 기록은 라이브 데모 동작을 주장하지 않으며 BAT-087을 코드 고침 밖으로 닫지 않는다. 다음 열차에 싣는다.
