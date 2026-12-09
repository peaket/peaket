# 작업 계획: F-04-15-graph-source — 운영 연결 그래프를 ClickHouse `inv` 원천으로 잇는다

- **무엇**: SCR-071 연결 그래프(`GET /v1/ops/fraud-cases/{caseId}/graph`)와 IP 원문 열기(`POST …/ip-reveals`)가 지금은 빈 대역이다. `FraudGraphSource`에 ClickHouse `inv` 어댑터를 붙여 사건의 회차·계정 범위에서 `inv_request`·`inv_link`를 읽고, IP는 `/24`·`/48`로 가리며, 원문은 사유·하루 200개 한도·접속기록 뒤에만 연다. 검토 기록이며 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **결정(소유자, 2026-12-10)**: 운영 그래프 원천은 리플레이 Arrow 파일이 아니라 **ClickHouse `inv`**다. 읽기 사용자는 이미 있는 `inv_reader`(SELECT on `inv.*`, 60초·4GB). Arrow는 F-04-16·F-04-17 화면 재생 몫이고 이 그래프의 온라인 원천이 아니다.
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-obs-f0415-graph-source`, 가지 `feature/lane-obs-F-04-15-graph-source`, 기준 `origin/develop` `97d3502de`. F-04-15-stage `R-7`(운영 그래프 T4 미완)과 F-04-16·F-04-17의 “조사 데이터 원천은 별도 묶음” 경계를 잇는다.
- **묶음**: `F-04-15-graph-source`(A 코드, 시험 먼저). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 구현 리뷰 → 지적 반영 → 고친 곳 다시 보기 → 기록 **R-995**. 이 커밋은 이 파일 하나만 바꾼다.
- **열차**: 다음 열차(F-02-7-t3/partner/reauth) **뒤의 별도 열차**다. `97d3502de`에서 시작해 나중에 `origin/develop` 위로 다시 쌓는다. diff는 ops-svc 조사 모듈·ClickHouse 어댑터·시험·설정·이 계획으로 제한하고 F-07-15 미수금/ops 수취, F-02-7 `deploy/`·`infra/`, K5 `tools/local` e2e는 건드리지 않는다.
- **정본**: `docs/features/forensic-replay.md` §6.7.1·§6.7.8·§7.2, `docs/api/openapi.yaml` `FraudCaseGraph`·`FraudIpRevealCreate`·`FraudIpReveal`·`FraudLinkKind`·두 경로, `docs/data.md` `fraud_graph_node`, `data/clickhouse/inv/0001_inv_tables.sql`·`0002_inv_users.sql`, `docs/security/authz-matrix.md` §4.3 5, `docs/security/asvs/forensic-replay.md` 8.1.2·8.2.1·8.2.3·14.1.2·16.2.5·16.3.3, ADR-0171·0173, `docs/architecture.md` §8.6.
- **말풀이**: ‘점’은 그래프의 동그라미(계정·기기·결제 수단·연락처·IP·ASN), ‘선’은 두 점이 함께 본 관계다. ‘노드 ID’는 화면이 점을 가리키는 무작위 값이고 실제 값과의 대응표는 ops DB `fraud_graph_node`에 둔다. ‘가린 값’은 IPv4 `/24`·IPv6 `/48`처럼 줄인 IP 표시다.

## 0. 지금 상태

- **포트·HTTP는 있고 원천만 비어 있다**: `FraudGraphSource`(`.../domain/ports.ts:650-673`)와 사건·지정·본문 검증·접속기록(`application/investigations.ts:583-615`)은 있지만 `d.graph`가 없으면 빈 그래프·IP 점 422이고 200개 한도·410 확인이 없다. HTTP만 `no-store`다(`inbound/investigations.controller.ts:215-242`). 시험은 가짜 그래프 경계만 본다(`test/investigation-http.test.ts:1409-1430`).
- **`inv` 표·`inv_reader`는 이미 있다**: `inv_request`(회차·요청 ID·시각·계정·PID·IP·ASN·JA4·기기 참조)와 `inv_link`(여섯 kind·처음/마지막 시각)가 있고 IPv4는 `::ffff:a.b.c.d`로 적재된다(`data/clickhouse/inv/0001_inv_tables.sql:11-35`, `:98-116`, `services/inv-ingest/src/records.ts:115-122`, `:242-253`). `inv_reader`는 SELECT만 60초·4GB이고(`0002_inv_users.sql:8-15`) F-04-11의 읽기 패턴이 있다(`services/inv-forensics/src/clickhouse.ts:15-69`).
- **노드 ID 정본 표가 아직 없다**: 정본은 점 ID를 무작위 UUIDv4로 정하고 값에서 계산한 ID·원문 IP를 금지하며 대응표를 `fraud_graph_node`에 둔다(`docs/api/openapi.yaml:1415`, `forensic-replay.md:745`, `docs/data.md:3202-3209`). ops-svc는 `0063`이 마지막이라 이 묶음이 표를 처음 만든다.
- **예산·보존**: p95 2초[가정], 점 2,000·선 10,000[가정](`forensic-replay.md:826`). 보존은 판매 끝 + 31일이고 지나면 410(`application/investigations.ts:261-263`). IP 원문은 사유 5~500자·한 번 50개[가정]·계정당 하루 200개[가정]·`no-store`이고 `invAccess` `GRAPH_IP_REVEAL`에 원문 없이 남긴다(`authz-matrix.md:180`).

## 1. 목표와 비목표

**목표**: 사건의 `eventId`와 빼지 않은 계정만 범위로 `inv_request`·`inv_link`를 읽어 점·선을 만든다. 점은 계정 ID·가명 8글자·가린 IP·ASN 숫자만 싣고 IP 원문·JA4·PID·여정 ID는 싣지 않는다. 점 ID는 `fraud_graph_node`에 UUIDv4로 두고 같은 사건·같은 값은 재사용하며 다른 사건은 다른 ID를 쓴다. 2,000점·10,000선에서 안정된 순서로 자르고 `truncated`를 세운다. IP 원문은 그 사건 IP 점만 사유·하루 200개·감사 뒤에 준다. ClickHouse env가 없는 staging·prod·demo는 503으로 닫고 local·ci는 메모리 원천으로 돈다. 시험 이름에 `F04G ①`~`⑩`을 단다.

**비목표**: Arrow 파일을 그래프 원천으로 읽기(F-04-16·17, 소유자 결정은 `inv`다. `Promise.all`로 함께 읽지 않는다), 간선·가중치·점수 저장(정본 표는 점 대응표만), `ja4`·`pid`·`journey_id` 점 노출(계약 여섯 종류뿐), 값에서 노드 ID 계산(영구 금지), 화면 변경·새 화면 시험(F-04-15 기존 시험), `deploy/` 값·Secret·openapi 생성물 변경(소유자/배포 묶음·이 묶음 밖), FX-T22 성능 측정·T2 브라우저 확인(열차 통합/검증).

## 2. 정본 빈칸과 이번에 정한 것(추천 적용 2026-12-10)

- **감독 결정(2026-12-10)**: 감독이 아래 추천을 그대로 받아들였다. 원천·Redis가 없으면 503으로 닫고(local·ci는 메모리 빈 그래프), IP 원문은 Redis UTC 하루 200개, `IDENTITY_CONFLICT` 사건 밖 계정은 `inCluster=false` ACCOUNT 점, `PID`·`ACCOUNT`·`ja4` 점·선 없음, `deploy/` 값은 이 묶음에서 고치지 않음(소유자·배포 묶음), `0064`는 다시 쌓을 때 충돌하면 다음 번호로, p95 2초 초과 503과 후속 projection 검토를 유지한다.

1. **노드 표**: 정본 `fraud_graph_node`를 그대로 구현한다(마이그레이션 `0064`, 잠정; 충돌하면 다음 번호). 표가 없으면 같은 IP라도 호출마다 ID가 달라져 `ip-reveals`가 성립하지 않는다.
2. **IP 점 단위**: 원문 IP 하나당 점 하나다. 같은 `/24`의 다른 IP는 라벨이 같아도 다른 `nodeId`다(openapi `:1415`). 라벨은 `203.0.113.0/24`·`2001:db8:abcd::/48` 꼴이고 `::ffff:a.b.c.d`는 IPv4로 풀어 `/24`로 가린다.
3. **`inv_link` 종류·라벨**: `PID`·`ACCOUNT`는 읽되 점·선으로 내지 않는다(`FraudLinkKind`에 없다). `ACCOUNT`는 계정 점 확인, `PID`는 계정 연결 확인에만 쓴다. `IDENTITY_CONFLICT`는 두 계정 점 사이의 선이다. `k1.<base64url>`은 첫 `.` 뒤부터 8글자, 계정 점 `label`은 계정 ID, 기기·연락처·결제 수단은 가명 8글자, IP는 가린 값, ASN은 숫자다.
4. **`inCluster`·정렬**: 활성 사건 계정 ACCOUNT만 `true`다. 점은 ACCOUNT(활성 먼저, 계정 ID 순)→IP(가린 라벨, 내부 원문 IP)→ASN→DEVICE→CONTACT→PAYMENT_METHOD, 같은 종류는 라벨·내부 값 순이고 **무작위 `nodeId`로 정렬하지 않는다**. 선은 `kind` 순서→`from`·`to` 내부 값 순이다.
5. **자르기·저장**: 응답에 실린 점만 표에 넣는다(2,000 상한). 잘린 점은 다음 호출에서 다시 계산하고 다시 실리면 그때 ID를 만든다. 표가 무한정 커지지 않으면서 노출된 점 ID는 유지된다.
6. **한도·환경·계약**: 한도는 새 표 대신 Redis(`tenantRedis`, 없으면 `reauthRedis`) UTC 자정 카운터를 쓰고 local·ci는 메모리, Redis 없는 staging·prod·demo는 원문 열기를 503으로 닫는다(`fraud-evidence.ts:256-260`). `PEAKET_CLICKHOUSE_URL`·`PEAKET_INV_READER_USER`(기본 `inv_reader`)·`PEAKET_INV_READER_PASSWORD`를 `inv-forensics` CLI와 같은 이름으로 읽고(`inv-forensics-cli.ts:208`, `:227-229`) `deploy/`는 고치지 않는다. openapi는 고치지 않고 503은 공통 `dependency-unavailable`, 429는 `Retry-After`다.

## 3. 원천·계약: 무엇을 어떻게 읽나

### 3.1 사건 범위

응용이 사건에서 `FraudGraphScope { caseId, eventId, accountIds }`를 만들고 `accountIds`는 빼지 않은 계정(`removedAtMs === null`)의 중복 없는 목록이다. 빼지 않은 계정이 없으면 빈 그래프다. 보존은 `schedule.get(eventId)`→없으면 404, `now >= saleEndsAtMs + 31일`이면 410 `investigation-source-expired`이고, 원천이 0행이어도 보존 전이면 200 빈 그래프다. 어댑터는 `eventId`·`accountIds`만 받고 다른 회차·계정을 읽지 않는다.

### 3.2 ClickHouse 읽기(고정 문장)

`ClickHouseGraphReader.rows(sql, params)`는 `inv-forensics`처럼 `POST /`에 `FORMAT JSON`을 붙이고 `param_*`를 넘긴다(`inv-forensics/src/clickhouse.ts:42-69`). 계정 목록은 문자열 보간이 아니라 `{a0:String}` 자리표시자를 계정 수만큼 만든다. `timeoutCapMs`는 2,000ms[가정]이고 실패·시간 초과는 `FraudGraphUnavailableError`→503이다. ClickHouse 오류 원문·URL·비밀번호는 응답에 싣지 않는다.

**A. 요청에서 IP·ASN 점과 선**

```sql
SELECT account_id,
       IPv6NumToString(ip) AS ip,
       asn,
       min(request_id) AS source_request_id,
       toUnixTimestamp64Milli(min(ts)) AS first_seen_at_ms,
       toUnixTimestamp64Milli(max(ts)) AS last_seen_at_ms,
       count() AS n
  FROM inv.inv_request FINAL
 WHERE event_id = {eventId:String}
   AND account_id IN ({a0:String}, {a1:String}, ...)
 GROUP BY account_id, ip, asn
 ORDER BY account_id, ip, asn
```

한 계정·IP·ASN 묶음마다 선 하나이고 `count`는 요청 수, `first/last`는 그 묶음의 요청 시각 최솟값·최댓값이다. IP 점은 (계정, IP) 행들을 IP로 묶어 만들고 대표 `source_request_id`는 모든 행의 `min(request_id)`다. `ja4`·`pid`·`journey_id`는 SELECT하지 않는다. `FINAL`은 같은 키 중 가장 이른 적재 행만 남긴다.

**B. 연결에서 기기·결제 수단·연락처·계정 충돌 점과 선**

```sql
SELECT kind, value, account_id,
       toUnixTimestamp64Milli(min(first_seen_at)) AS first_seen_at_ms,
       toUnixTimestamp64Milli(max(last_seen_at)) AS last_seen_at_ms,
       count() AS n
  FROM inv.inv_link FINAL
 WHERE event_id = {eventId:String}
   AND account_id IN ({a0:String}, {a1:String}, ...)
   AND kind IN ('PID', 'ACCOUNT', 'DEVICE', 'CONTACT', 'PAYMENT_METHOD', 'IDENTITY_CONFLICT')
 GROUP BY kind, value, account_id
 ORDER BY kind, value, account_id
```

`DEVICE`·`CONTACT`·`PAYMENT_METHOD`는 `value` 점과 계정→점 선을 만든다. `ACCOUNT`·`PID`는 점·선을 만들지 않는다. `IDENTITY_CONFLICT`의 `value`(`계정A:계정B`)는 두 ACCOUNT 점과 `kind=IDENTITY_CONFLICT` 선 하나를 만든다. 상대가 활성 계정이 아니면 `inCluster=false` ACCOUNT로 넣는다.

### 3.3 점·선 만들기

- **점 후보**: 활성 ACCOUNT, `IDENTITY_CONFLICT` 상대 ACCOUNT, 원문 IP별 IP, ASN(0 제외), DEVICE·CONTACT·PAYMENT_METHOD.
- **선 후보**: 계정→IP(`IP`), 계정→ASN(`ASN`), 계정→DEVICE/CONTACT/PAYMENT_METHOD(각 kind), 충돌 계정→상대 계정(`IDENTITY_CONFLICT`). `from`·`to`는 내부 키(계정 ID, 원문 IP, ASN, `kind:value`)로 두고 저장된 `nodeId`로 바꾼다.
- **라벨·시각·빈 값**: §2 2·3. IP는 `maskGraphIp`가 `maskIp`(`services/ops-svc/src/modules/security-audit/domain/mask.ts:34-41`)를 쓰되 `::ffff:`를 먼저 IPv4로 푼다. `firstSeenAt`·`lastSeenAt`은 ISO, `count`는 1 이상 정수다. 빈 `account_id`·빈 `value`·잘못된 IP/ASN 행은 버리고 전체 그래프를 실패시키지 않는다. `IDENTITY_CONFLICT` 상대만 사건 밖 계정으로 보인다.

### 3.4 노드 ID와 `fraud_graph_node`(마이그레이션 0064)

표는 `fraud_graph_node(case_id uuid REFERENCES fraud_case(id) ON DELETE CASCADE, node_id uuid, kind text, ref_value text DEFAULT '', source_request_id text, created_at timestamptz, PRIMARY KEY(case_id,node_id))`이다. `kind`는 여섯 값 CHECK, 값 CHECK는 IP면 `ref_value=''`·`source_request_id IS NOT NULL`, 그 밖이면 `ref_value<>''`·`source_request_id IS NULL`이다. 부분 유일 인덱스 `(case_id,kind,ref_value) WHERE kind<>'IP'`와 `(case_id,source_request_id) WHERE kind='IP'`를 두고 `GRANT SELECT, INSERT ON fraud_graph_node TO ops_app`을 준다.

`node_id`는 `randomUUID()`(UUIDv4)다. `ref_value`는 ACCOUNT=계정 ID, DEVICE/CONTACT/PAYMENT_METHOD=연결 값, ASN=`String(asn)`, IP=빈 값이다. IP의 `source_request_id`는 대표 요청 ID이고, 기존 IP 점은 이 값으로 `inv.inv_request`에서 원문 IP를 읽어 현재 IP와 맞춘다(요청 행이 파기되면 새 점). 같은 사건·같은 값은 부분 유일 인덱스와 `ON CONFLICT DO NOTHING`으로 한 행만 남고, `sync`는 “목록→빠진 행 넣기→다시 목록”이라 경쟁해도 기존 ID를 쓴다. 응답에 실릴 점만 넣고 사건 삭제는 CASCADE로 지운다. `DrizzleFraudGraphNodeStore`는 raw SQL로 `list`·`sync`·`listIps`를, `MemoryFraudGraphNodeStore`는 메모리로 같은 계약을 구현한다.

### 3.5 자르기

점 후보를 §2 5 순서로 정렬해 2,000개에서 자르고 `truncated = 후보 수 > 2,000`; 남은 점의 내부 키로 선 후보를 거르고 `kind`·내부 값 순서로 10,000개에서 자른다(선이 잘리면 `truncated=true`). 저장된 `nodeId`로 `from`·`to`를 바꿔 응답을 만든다. 점·선 배열은 이 순서를 그대로 쓴다.

### 3.6 IP 원문 열기

응용 순서는 지정(403)→사건(404)→보존(410)→본문(422)→그래프 IP 점 확인(422)→한도(429)→원문(410/503)→접속기록(ALLOWED)이다. `nodeIds`(1~50, 중복 없음)·`reason`(trim 5~500자)을 보고(`investigations.ts:593-597`), `graph.graph(scope)`로 그 사건의 지금 IP 점인지 확인한다. `IpRevealLimiter.take({ accountId, points: nodeIds.length, nowMs })`가 거절하면 `ip-reveal-rate-limited` 429+`Retry-After`이고 감사는 `DENIED`·`nodeCount`·`rateLimited:true`만 남긴다. 어댑터는 `fraud_graph_node`의 `source_request_id`로 `inv_request`에서 원문 IP·`account_id`를 읽고, 그 계정이 지금 사건 계정이 아니면 같은 IP의 활성 계정 요청을 `WHERE event_id={eventId:String} AND account_id IN (...) AND IPv6NumToString(ip)={ip:String} LIMIT 1`로 다시 찾는다. 요청 점·요청 행·대체 행을 찾지 못하면 그 요청 전체를 410 `investigation-source-expired`로 닫는다(부분 응답 없음). 응답 `ip`는 IPv4-mapped를 `a.b.c.d`로 풀고 IPv6는 `IPv6NumToString`의 RFC 5952 표기를 쓰며, `no-store`는 컨트롤러가 이미 붙인다.

### 3.7 하루 200개 한도와 감사

`MemoryIpRevealLimiter`는 `Map<accountId|utcDay, used>`로 `used + points > 200`이면 거절하고 UTC 자정이 지나면 키가 달라져 풀린다. `RedisIpRevealLimiter`는 `tenantRedis`(없으면 `reauthRedis`)에 Lua 한 번으로 `GET`→한도 확인→`INCRBY`→첫 증가에 `PEXPIREAT(다음 UTC 자정 + 1시간)`을 하고 키는 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`다. Redis 오류는 503이고 원문 IP를 내지 않는다. 성공은 기존 `GRAPH_IP_REVEAL`에 `nodeCount`·`reason`을, 429는 같은 action에 `DENIED`·`{ nodeCount, reason:'ip-reveal-rate-limited' }`를 남긴다(`investigations.ts:605-613`). 어느 쪽도 원문 IP를 싣지 않는다.

### 3.8 환경 값과 fail-closed

`fraudGraphWiringFromEnv(env)`가 세 갈래를 고른다. 표의 “있음”은 `PEAKET_CLICKHOUSE_URL`과 `PEAKET_INV_READER_PASSWORD`가 둘 다 있는 것이다.

| 환경 | 있음 | 없음 |
| --- | --- | --- |
| local·ci | ClickHouse, IP 원문은 Redis 있으면 Redis·없으면 메모리 | 메모리 빈 그래프·메모리 한도 |
| staging·prod·demo | ClickHouse, IP 원문은 Redis 있으면 Redis·없으면 503 | 그래프 503 `dependency-unavailable`·IP 원문 503 |

URL만 있고 비밀번호가 없으면 어디서든 503이다. `PEAKET_INV_READER_USER` 기본 `inv_reader`, `PEAKET_INV_GRAPH_TIMEOUT_MS` 기본 2,000ms(허용 200~10,000). 경고에는 이유(`clickhouse-url-missing`, `inv-reader-password-missing`)와 환경 이름만 쓰고 URL·비밀번호는 쓰지 않는다. `main.ts`는 `database`가 있으면 `DrizzleFraudGraphNodeStore`, local·ci 메모리 원천이면 `MemoryFraudGraphNodeStore`를 쓰고 Redis는 이미 만든 `tenantRedis ?? reauthRedis`를 재사용한다(새 연결 없음).

### 3.9 계약(openapi)

새 경로·스키마 없음. 기존 `FraudCaseGraph`·`FraudLinkKind`·`FraudIpRevealCreate`·`FraudIpReveal`와 두 경로의 `no-store`를 그대로 쓴다. 410·422·429·403·404는 기존 Problem type, 503은 공통 `dependency-unavailable`이고 openapi에 새 응답을 더하지 않는다. 생성물·게이트웨이 라우트는 바뀌지 않고, 바뀌면 이 계획을 먼저 고친다.

## 4. 공개 인터페이스

### 4.1 도메인(순수, `domain/fraud-graph.ts`)

`GRAPH_NODE_LIMIT=2_000`, `GRAPH_EDGE_LIMIT=10_000`, `GRAPH_IP_REVEAL_DAILY_LIMIT=200`; `FraudGraphScope{caseId,eventId,accountIds}`, `GraphNodeRecord{caseId,nodeId,kind,refValue,sourceRequestId}`; `maskGraphIp(ip)`, `graphPseudonym(value)`, `planFraudGraph({scope, requests, links, existing, existingIpByNode, newId})→{nodes, edges, truncated}`, `graphViewOf({nodes, edges, truncated, scope})→FraudGraphView`. `GraphRequestRow`·`GraphLinkRow`는 §3.2 A·B 조회 행이다. `planFraudGraph`는 점·선 후보·자르기·ID 배정을 하고 기존 `(kind,refValue)`·`(nodeId→원문 IP)`로 ID를 재사용하며 새 점만 `newId()`를 부른다. 반환 `nodes`는 응답에 실릴 점만이다. `graphViewOf`는 저장된 ID·라벨·`inCluster`를 만들고 선을 ID로 바꾼다. 둘 다 입력을 바꾸지 않고 시계·난수를 직접 쓰지 않는다.

### 4.2 포트(`domain/ports.ts`)

`FraudGraphSource.graph(scope)`·`.revealIps(scope, nodeIds)`; `FraudGraphNodeStore.list(caseId)`·`.sync(caseId, nodes)`·`.listIps(caseId, nodeIds)`; `IpRevealLimiter.take({accountId, points, nowMs})→{allowed:true}|{allowed:false,retryAfterSeconds}`; `FraudGraphUnavailableError`, `FraudGraphExpiredError`. 기존 `FraudGraphView/Node/Edge`는 그대로 둔다. `graph(caseId)`→`graph(scope)`는 내부 포트 변경이고 openapi와 무관하다. 새 타입·`GraphNodeRecord`는 `investigations/index.ts`에서 내보낸다.

### 4.3 어댑터

`clickhouse-graph-reader.ts`(`ClickHouseGraphReader`, 2초 cap·`FORMAT JSON`·`param_*`, 실패는 `FraudGraphUnavailableError`), `clickhouse-fraud-graph.ts`(A·B 조회와 기존 IP 매칭→`planFraudGraph`→`nodeStore.sync`→`graphViewOf`; `revealIps`는 표→`inv_request`→대체 요청), `db/drizzle-fraud-graph-nodes.ts`(`DrizzleFraudGraphNodeStore`, raw SQL·`ON CONFLICT DO NOTHING`·`ANY($2::uuid[])`), `memory-fraud-graph.ts`(`MemoryFraudGraphNodeStore`·`MemoryFraudGraphSource`, 기본 빈 그래프·시험용 seed), `unavailable-graph.ts`(`UnavailableFraudGraphSource`·`UnavailableIpRevealLimiter`), `ip-reveal-limiters.ts`(`MemoryIpRevealLimiter`·`RedisIpRevealLimiter`, Lua·`Pick<HotRedis,'evalScript'>`), `graph-wiring.ts`(`fraudGraphWiringFromEnv`·`ipRevealLimiterWiringFromEnv`·`assembleFraudGraph`).

## 5. 바꿀 파일

계획은 이 파일 하나. 도메인은 `domain/fraud-graph.ts`(새), `domain/ports.ts`, `application/investigations.ts`(scope·410·429·503·감사), `application/bare-problem.ts`(Retry-After). 어댑터는 §4.3의 일곱 파일. 조립은 `investigations.module.ts`(`graph`·`graphLimiter` deps), `index.ts`(내보내기), `services/ops-svc/src/main.ts`(env 조립·경고). 마이그레이션은 `services/ops-svc/migrations/0064_fraud_graph_node.sql`. 시험은 `test/fraud-graph-domain.test.ts`, `test/fraud-graph-wiring.test.ts`, `test/migration-0064.test.ts`, `test/investigation-http.test.ts`(기존에 `F04G ⑥⑦⑩` 추가), `test-int/fraud-graph-clickhouse.int.test.ts`, `test-int/fraud-graph-node-store.int.test.ts`. 정본 문서는 이 묶음에서 바꾸지 않고, 구현 중 새 세부가 나오면 코드보다 먼저 그 문서(또는 ADR)에 적는다.

## 6. 시험 계획

시험 이름에 ID와 세부 번호를 단다. 시험 값은 코드 상수와 다르게 고른다(2,001·10,001·UTC 자정 경계 등). 새 모듈을 직접 import하는 시험은 기준 트리에서 import 실패라 §8.6 7에 따라 실패로 세지 않고, HTTP 경계의 410·429·503·감사 시험이 단언 실패하는 것을 센다.

| ID | 무엇을 닫나 | 파일 |
| --- | --- | --- |
| `F04G ① [ASVS v5.0.0-8.1.2]` | `inv`에서 점·선을 만들고 IP·가명을 가린다. 응답에 원문 IP·JA4·가명 원문이 없다 | `test-int/fraud-graph-clickhouse.int.test.ts` |
| `F04G ② [ASVS v5.0.0-8.2.3]` | 사건 회차·활성 계정만 읽는다. 뺀 계정·다른 회차 행은 없고 `IDENTITY_CONFLICT` 상대만 사건 밖 ACCOUNT다 | 같은 파일 |
| `F04G ③ [ASVS v5.0.0-8.2.3]` | 같은 사건·값은 같은 `nodeId`, 다른 사건은 다르다. UUIDv4 무작위·값 계산 없음. 표 인덱스·CASCADE·권한 | `test/fraud-graph-domain.test.ts`, `test/migration-0064.test.ts`, `test-int/fraud-graph-node-store.int.test.ts` |
| `F04G ④ [ASVS v5.0.0-2.1.3]` | 2,000점·10,000선에서 자르고 `truncated`. 선은 남은 점만 가리키고 순서는 ID가 아니라 종류·내부 값 순 | `test/fraud-graph-domain.test.ts`, `test-int/fraud-graph-clickhouse.int.test.ts` |
| `F04G ⑤ [ASVS v5.0.0-16.2.5]` | IP 원문을 `inv_request`에서만 읽고 IPv4-mapped를 푼다. 다른 사건·빈 표·파기 요청은 원문을 주지 않는다 | `test-int/fraud-graph-clickhouse.int.test.ts` |
| `F04G ⑥ [ASVS v5.0.0-8.2.1]` | 지정 없음 403, 사건 없음 404, 보존 지남 410, 원천 없음 503. 503에는 IP가 없다 | `test/investigation-http.test.ts` |
| `F04G ⑦ [ASVS v5.0.0-16.3.3]` | 본문 경계(계약 400·응용 422), 429(하루 200개·`Retry-After`·`no-store`·`DENIED` 감사), 성공 감사에 원문 IP 없음 | `test/investigation-http.test.ts`, `test/fraud-graph-wiring.test.ts` |
| `F04G ⑧ [ASVS v5.0.0-8.1.2]` | 계정 ID·가명 8글자·가린 IP·ASN 라벨, `inCluster`는 활성 ACCOUNT만, PID·ACCOUNT 선 없음 | `test/fraud-graph-domain.test.ts` |
| `F04G ⑨ [ASVS v5.0.0-14.1.2]` | `inv_reader` 자격이 있을 때만 ClickHouse, 없으면 local·ci 메모리·그 밖 503. 비밀번호가 경고에 없다 | `test/fraud-graph-wiring.test.ts` |
| `F04G ⑩` | 빈 원천: 그래프 200 빈 배열, IP 원문 422. 기존 화면 메모리·`no-store` 경계(14.3.1, F-04-15 기존 시험)를 깨지 않는다 | `test/investigation-http.test.ts` |

- **단위**: `maskGraphIp`(IPv4·`::ffff:`·IPv6·잘못된 값), `graphPseudonym`, `planFraudGraph`(기존 ID 재사용·새 점만 `newId`·사건 밖/빈 값/ASN 0 제외), 정렬(`newId`를 바꿔도 순서 같음), 자르기(2,001→2,000·2,000→거짓·10,001→10,000·10,000→거짓·잘린 점 가리키는 선 없음), `graphViewOf`.
- **HTTP·통합**: `IR-01` 회귀. 410은 `SALE_ENDS+32일` 뒤 410·원천 호출 0, 503은 `FraudGraphUnavailableError` 모드에서 503·IP 없음, 429는 `graphLimiter` 거절→429·`retry-after`·`no-store`·`DENIED`·`ALLOWED` 없음·원문 IP 없음. 본문 경계는 계약(openapi)이 컨트롤러 앞에서 먼저 막는 0·51·중복·사유 4·501자를 400(계약 검증, type `about:blank`)으로, 계약을 통과한 ‘IP 아닌 점’ 하나를 422로 본다(50점·500자 통과). 계획 초안의 ‘422 0·51·중복·4·501자’는 2026-12-10 실제 `@ContractBody` 동작과 다르므로 바로잡는다. ClickHouse 픽스처는 회차 E의 A1·A2, IPv4 `203.0.113.45`·`.46`(같은 /24), IPv6 `2001:db8:abcd:12::1`, ASN 64500·64501, JA4 `ja4-secret`, DEVICE/CONTACT/PAYMENT_METHOD/ACCOUNT/PID, `IDENTITY_CONFLICT A1:A3`; 다른 회차 E2. `F04G ①` 응답에 원문 IP·`ja4-secret`·`k1.` 없음, `③` 같은 store 두 번 같은 ID·새 store는 ID만 다름·UUIDv4·PG `0064` `sync` 중복·`listIps`·CASCADE 0, `④` IP 2,001→2,000, `⑤` `::ffff:` 풀기·다른 사건 제외·A2만 있던 IP 410/빈 결과.

## 실패 확인

시험 담당이 구현 전 기준 트리에서 돌린 명령·시험 수·실패 수·까닭 한 줄을 적는다. 출력은 붙이지 않는다. 실행 시각 2026-12-10 08:50~08:55 KST, 기준 `ef4b20401`.

명령:
- 단위: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts`
- 통합: `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` 뒤 Docker 잠금 `lane-obs-F-04-15-graph-source`을 잡고 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts`(잠금은 끝나고 놓았다).

| 시험 | 기준 트리 결과 | 까닭 |
| --- | --- | --- |
| `test/investigation-http.test.ts` 39개 | 2 실패·37 통과 | `F04G ⑥`은 보존 지난 사건이 410이 아니라 200(원천 호출), `F04G ⑦`은 한도 거절이 429가 아니라 200(원문 반환). `IR-01`·`F04G ⑩`·기존 35개는 통과 |
| `test/fraud-graph-domain.test.ts` | 실행 불가(파일 적재 실패, 0개) | `domain/fraud-graph.js`가 없다(ERR_MODULE_NOT_FOUND). §8.6 7에 따라 실패로 세지 않는다 |
| `test/fraud-graph-wiring.test.ts` 5개 | 5 실패 | `index.js`에 `assembleFraudGraph`·`MemoryIpRevealLimiter`·`RedisIpRevealLimiter`·`FraudGraphUnavailableError`가 없어 undefined다. 모듈 배선 단언은 `graphLimiter`가 없어 실패 |
| `test/migration-0064.test.ts` 3개 | 3 실패 | `migrations/0064_fraud_graph_node.sql`이 없다 |
| `test-int/fraud-graph-clickhouse.int.test.ts` 5개 | 5 실패 | `ClickHouseFraudGraph`·`ClickHouseGraphReader`가 없어 `newGraph()`에서 멈춘다. 실제 ClickHouse 표·픽스처는 만들었고 컨테이너는 정리됐다 |
| `test-int/fraud-graph-node-store.int.test.ts` 3개 | suite 실패·3 skipped | `DrizzleFraudGraphNodeStore`가 없어 beforeAll에서 멈춘다. 실제 PostgreSQL에 기존 마이그레이션(0063까지)을 적용한 뒤다 |
| `typecheck` | 실패(예상) | 새 시험의 import·`graphLimiter`가 아직 없다. 구현 뒤 0을 확인한다 |
| `eslint`(뿌리) | 무시됨 | 뿌리 설정이 `test/`·`test-int/`를 검사 대상에서 뺀다(경고만). `node --check`는 새 시험 파일 문법을 통과했다 |

Docker 시험은 잠금 `lane-obs-F-04-15-graph-source`을 잡고 돌렸고 끝난 뒤 놓았다. 컨테이너 이름 접두사는 `lane-obs-F-04-15-graph-source-`다.

## 리뷰

### 시험 리뷰

시험 뒤 `Role: review` 커밋이 이 절을 채운다. 판정 기준과 단언의 대조, `F04G ①~⑩`의 빈칸·ID만 없음, A등급 경계값(0·1·50·51점, 4·5·500·501자, 199·200·201개, 2,000·2,001점, 10,000·10,001선, UTC 자정 ±1ms), 장애 주입(ClickHouse 시간 초과·Redis 없음·표 파기)을 본다.

### 구현 리뷰

구현 뒤 `Review-Of: impl` 커밋이 이 절을 채운다. 판정 기준과 구현의 대조, 노드 ID 불변식, 원문 IP 비유출(응답·로그·감사·DB), 동시 `sync` 경쟁, 멱등, 시험이 덮지 않는 곳(권한·Problem·503 닫힘), `inv_reader` 최소 권한을 본다.

## 7. 게이트

- **단위·타입·빌드**: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts`; `corepack pnpm --filter @peaket/ops-svc typecheck`; `corepack pnpm --filter @peaket/ops-svc build`.
- **통합(Docker)**: `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...`; 잠금 `lane-obs-F-04-15-graph-source`을 잡고 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts`. Docker가 없으면 건너뛰지 않고 실패한다.
- **린트·문서**: `corepack pnpm lint`; `python -X utf8 tools/doc-check/check_all.py`(오류 0, 경고는 기준선과 대조).
- **장부·범위**: `node tools/ci/ledger.mjs --check`; `node tools/ci/ledger.mjs --batch F-04-15 --require`(기존 12/12 유지); `node tools/ci/release-scope.mjs --check`(frozen-local 79 기준). `F-04-15-graph-source` batch는 `docs/BUILD_ORDER.md` 기능 묶음 표에 행이 있어야 돈다. 이 계획 커밋에서는 행을 더하지 않고 감독이 기록 단계에서 행을 더하거나 `F-04-15` batch로 확인한다.
- **ID 대조·역할**: `node tools/ci/trace-check.mjs --ids "F04G" --report <JUnit>`; `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`. 계획만 있는 지금은 구성 미완으로 실패하는 것이 정상이고, 합치기 전 감독이 시험·리뷰·구현·구현 리뷰 커밋까지 있는 트리에서 0을 확인한다.
- **계약**: openapi를 고치지 않으므로 `contracts gen:check`·`api-client test`는 필수가 아니다. 열차 통합 담당이 생성물 변화 0을 확인한다.

## 8. 열차 메모

- 기준 `97d3502de`(2026-12-10). 다음 열차(F-02-7-t3/partner/reauth) 뒤에 `origin/develop` 위로 다시 쌓고, `main.ts`·`0064` 번호·`BUILD_ORDER` 행 충돌을 다시 확인한다. `deploy/`·`infra/`·`tools/local` e2e·F-07-15 payment/ops 수취 파일은 건드리지 않고, ClickHouse env는 코드가 읽는 이름만 정하며 values/Secret은 소유자·배포 묶음이 넣는다. 화면을 바꾸지 않으므로 T2는 열차 끝의 화면 묶음과 함께 한다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da2ee6ecbffer1NkzK4zvXyj6H | deepseek-v4.1-flash | 2026-12-10T08:20:00+09:00 | 2026-12-10T08:38:00+09:00 |
| test | ses_da2d34318ffeQyYPaaKcY54PeE | deepseek-v4.1-flash | 2026-12-10T08:39:00+09:00 | 2026-12-10T08:58:00+09:00 |

## 감독에게

1. **`fraud_graph_node` 0064**: 정본 표를 처음 만든다. 다시 쌓을 때 다른 묶음이 `0064`를 쓰면 다음 번호로 다시 매긴다. 표 없이 ID를 값에서 계산하는 대안은 정본이 금지한다.
2. **하루 200개 셈**: 새 표 대신 `tenantRedis`/`reauthRedis` 카운터를 쓰고 Redis 없는 staging·prod·demo는 원문 열기를 503으로 닫는다. 이 닫힘이 운영에 받아들여지는지 확인이 필요하다(대안: ops 표 `graph_ip_reveal_usage`).
3. **원천 없음의 응답**: staging·prod·demo에서 URL·비밀번호가 없으면 200 빈 그래프가 아니라 503이다. 빈 그래프가 조사관을 오해하게 할 수 있어 닫는 쪽을 골랐다. local·ci는 메모리 빈 그래프다.
4. **`IDENTITY_CONFLICT` 상대 계정**: 사건 밖 계정 ID를 `inCluster=false` ACCOUNT 점으로 보인다. 정본이 “계정(ID)”을 점으로 하고 `inCluster`를 두므로 허용으로 읽었다. 숨겨야 하면 점을 빼고 선만 남긴다.
5. **`PID`·`ACCOUNT`·`ja4`**: `FraudLinkKind`에 없어 점·선으로 내지 않는다. `ACCOUNT`는 계정 점 확인, `PID`는 계정 연결 확인에만 쓴다. `ja4`는 점 종류가 없어 응답에 내지 않는다. 계약 확장이 먼저다.
6. **배포 값·장부 batch**: deploy values/Secret은 이 묶음에서 고치지 않는다. 소유자/배포 묶음이 `PEAKET_CLICKHOUSE_URL`·`PEAKET_INV_READER_USER`·`PEAKET_INV_READER_PASSWORD`를 넣어야 켜진다. `ledger --batch F-04-15-graph-source`는 BUILD_ORDER 행이 필요하니 감독이 기록 단계에서 행을 더할지 `F-04-15` batch로 확인할지 정해 주세요.
7. **p95 2초·보존 410**: `inv_request` 정렬 키에 `account_id`가 없어 회차 파티션을 훑는다. 2초를 넘으면 503으로 닫고 필요하면 후속 묶음에서 projection·skip index를 검토한다. 보존은 리플레이와 같은 `saleEndsAtMs + 31일` 식이다. 공연 시작 + 30일과 같은지 다시 확인해 주세요.
