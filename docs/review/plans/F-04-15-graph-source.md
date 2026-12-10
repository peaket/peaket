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

한 계정·IP·ASN 묶음마다 선 하나이고 `count`는 요청 수, `first/last`는 그 묶음의 요청 시각 최솟값·최댓값이다. IP 점은 (계정, IP) 행들을 IP로 묶어 만들고 대표 `source_request_id`는 모든 행의 `min(request_id)`다. `ja4`·`pid`·`journey_id`는 SELECT하지 않는다. `FINAL`은 같은 키 중 `ingest_rank`가 가장 큰(최신 `ingest_rank`) 행만 남긴다.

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

- **점 후보**: 활성 ACCOUNT(요청·연결·충돌에 한 번이라도 등장한 계정만. 행이 없는 계정은 점을 만들지 않아 0행 사건은 빈 그래프다), `IDENTITY_CONFLICT` 상대 ACCOUNT, 원문 IP별 IP, ASN(0 제외), DEVICE·CONTACT·PAYMENT_METHOD. 빈 `account_id`·빈 `value`·잘못된 IP·잘못된 ASN(UInt32 범위 밖) 행은 버리고 전체 그래프를 실패시키지 않는다.
- **선 후보**: 계정→IP(`IP`), 계정→ASN(`ASN`), 계정→DEVICE/CONTACT/PAYMENT_METHOD(각 kind), 충돌 계정→상대 계정(`IDENTITY_CONFLICT`). `from`·`to`는 내부 키(계정 ID, 원문 IP, ASN, `kind:value`)로 두고 저장된 `nodeId`로 바꾼다.
- **라벨·시각·빈 값**: §2 2·3. IP는 `maskGraphIp`가 `maskIp`(`services/ops-svc/src/modules/security-audit/domain/mask.ts:34-41`)를 쓰되 `::ffff:`를 먼저 IPv4로 푼다. `firstSeenAt`·`lastSeenAt`은 ISO, `count`는 1 이상 정수다. 빈 `account_id`·빈 `value`·잘못된 IP/ASN 행은 버리고 전체 그래프를 실패시키지 않는다. `IDENTITY_CONFLICT` 상대만 사건 밖 계정으로 보인다.

### 3.4 노드 ID와 `fraud_graph_node`(마이그레이션 0064)

표는 `fraud_graph_node(case_id uuid REFERENCES fraud_case(id) ON DELETE CASCADE, node_id uuid, kind text, ref_value text DEFAULT '', source_request_id text, created_at timestamptz, PRIMARY KEY(case_id,node_id))`이다. `kind`는 여섯 값 CHECK, 값 CHECK는 IP면 `ref_value=''`·`source_request_id IS NOT NULL`, 그 밖이면 `ref_value<>''`·`source_request_id IS NULL`이다. 부분 유일 인덱스 `(case_id,kind,ref_value) WHERE kind<>'IP'`와 `(case_id,source_request_id) WHERE kind='IP'`를 두고 `GRANT SELECT, INSERT ON fraud_graph_node TO ops_app`을 준다.

`node_id`는 `randomUUID()`(UUIDv4)다. `ref_value`는 ACCOUNT=계정 ID, DEVICE/CONTACT/PAYMENT_METHOD=연결 값, ASN=`String(asn)`, IP=빈 값이다. IP의 `source_request_id`는 대표 요청 ID이고, 기존 IP 점은 이 값으로 `inv.inv_request`에서 원문 IP를 읽어 현재 IP와 맞춘다(요청 행이 파기되면 새 점). 같은 사건·같은 값은 부분 유일 인덱스와 `ON CONFLICT DO NOTHING`으로 한 행만 남고, `sync`는 “목록→빠진 행 넣기→다시 목록”이라 경쟁해도 기존 ID를 쓴다. 응답에 실릴 점만 넣고 사건 삭제는 CASCADE로 지운다. `DrizzleFraudGraphNodeStore`는 raw SQL로 `list`·`sync`·`listIps`를, `MemoryFraudGraphNodeStore`는 메모리로 같은 계약을 구현한다. **권한**: `0015_event_cancellation_partner_rls.sql:27`의 `ALTER DEFAULT PRIVILEGES ... SELECT, INSERT, UPDATE, DELETE` 때문에 새 표에 `ops_app`의 UPDATE·DELETE가 기본으로 열린다. `GRANT SELECT, INSERT` 뒤에 `REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;`을 반드시 둔다(RV-09).

### 3.5 자르기

점 후보를 §2 5 순서로 정렬해 2,000개에서 자르고 `truncated = 후보 수 > 2,000`; 남은 점의 내부 키로 선 후보를 거르고 `kind`·내부 값 순서로 10,000개에서 자른다(선이 잘리면 `truncated=true`). 저장된 `nodeId`로 `from`·`to`를 바꿔 응답을 만든다. 점·선 배열은 이 순서를 그대로 쓴다.

### 3.6 IP 원문 열기

응용 순서는 지정(403)→사건(404)→보존(410)→본문(422)→그래프 IP 점 확인(422)→한도(429)→원문(410/503)→접속기록(ALLOWED)이다. `nodeIds`(1~50, 중복 없음)·`reason`(trim 5~500자)을 보고(`investigations.ts:593-597`), `graph.graph(scope)`로 그 사건의 지금 IP 점인지 확인한다. `IpRevealLimiter.take({ accountId, points: nodeIds.length, nowMs })`가 거절하면 `ip-reveal-rate-limited` 429+`Retry-After`이고 감사는 `DENIED`·`{ nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true }`를 남긴다(세 값 모두 §3.7과 같다). 원천 장애 503에는 `dependency-unavailable`과 `Retry-After`를 함께 싣고 URL·비밀번호·오류 원문을 싣지 않는다. 어댑터는 `fraud_graph_node`의 `source_request_id`로 `inv_request`에서 원문 IP·`account_id`를 읽고, 그 계정이 지금 사건 계정이 아니면 같은 IP의 활성 계정 요청을 `WHERE event_id={eventId:String} AND account_id IN (...) AND IPv6NumToString(ip)={ip:String} LIMIT 1`로 다시 찾는다. 요청 점·요청 행·대체 행을 찾지 못하면 그 요청 전체를 410 `investigation-source-expired`로 닫는다(부분 응답 없음). 응답 `ip`는 IPv4-mapped를 `a.b.c.d`로 풀고 IPv6는 `IPv6NumToString`의 RFC 5952 표기를 쓰며, `no-store`는 컨트롤러가 이미 붙인다.

### 3.7 하루 200개 한도와 감사

`MemoryIpRevealLimiter`는 `Map<accountId|utcDay, used>`로 `used + points > 200`이면 거절하고 UTC 자정이 지나면 키가 달라져 풀린다. `RedisIpRevealLimiter`는 `tenantRedis`(없으면 `reauthRedis`)에 Lua 한 번으로 `GET`→한도 확인→`INCRBY`→첫 증가에 `PEXPIREAT(다음 UTC 자정 + 1시간)`을 한다. 호출은 `evalScript(스크립트, [키], [한도, 이번 개수, 만료 epoch ms], { deadlineMs })`이고 키는 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`다. Lua 응답은 `[허용(1/0), 쓴 수, 남은 TTL ms]`다. 거절이면 `retryAfterSeconds = ceil(남은 TTL ms/1000)`을 돌려준다. Redis 오류는 503이고 원문 IP를 내지 않는다. 성공은 기존 `GRAPH_IP_REVEAL`에 `nodeCount`·`reason`을, 429는 같은 action에 `DENIED`·`{ nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true }`를 남긴다(`investigations.ts:605-613`). 어느 쪽도 원문 IP를 싣지 않는다.

### 3.8 환경 값과 fail-closed

`fraudGraphWiringFromEnv(env)`가 세 갈래를 고른다. 표의 “있음”은 `PEAKET_CLICKHOUSE_URL`과 `PEAKET_INV_READER_PASSWORD`가 둘 다 있는 것이다.

| 환경 | 있음 | 없음 |
| --- | --- | --- |
| local·ci | ClickHouse, IP 원문은 Redis 있으면 Redis·없으면 메모리 | 메모리 빈 그래프·메모리 한도 |
| staging·prod·demo | ClickHouse, IP 원문은 Redis 있으면 Redis·없으면 503 | 그래프 503 `dependency-unavailable`·IP 원문 503 |

URL만 있고 비밀번호가 없으면 어디서든 503이다. `PEAKET_INV_READER_USER` 기본 `inv_reader`, `PEAKET_INV_GRAPH_TIMEOUT_MS` 기본 2,000ms(허용 200~10,000). 숫자가 아니거나 범위 밖이면 기본 2,000ms로 두고 경고 이유 `inv-graph-timeout-ms-invalid`를 남긴다. 경고에는 이유(`clickhouse-url-missing`, `inv-reader-password-missing`, `inv-graph-timeout-ms-invalid`)와 환경 이름만 쓰고 URL·비밀번호는 쓰지 않는다. `main.ts`는 `database`가 있으면 `DrizzleFraudGraphNodeStore`, local·ci 메모리 원천이면 `MemoryFraudGraphNodeStore`를 쓰고 Redis는 이미 만든 `tenantRedis ?? reauthRedis`를 재사용한다(새 연결 없음). ClickHouse 500·깨진 JSON·시간 초과는 `FraudGraphUnavailableError`로 닫고 오류 원문·URL·비밀번호를 싣지 않는다.

### 3.9 계약(openapi)

새 경로·스키마 없음. 기존 `FraudCaseGraph`·`FraudLinkKind`·`FraudIpRevealCreate`·`FraudIpReveal`와 두 경로의 `no-store`를 그대로 쓴다. 410·422·429·403·404는 기존 Problem type, 429·503에는 `Retry-After`를 붙이고 503은 공통 `dependency-unavailable`이며 openapi에 새 응답을 더하지 않는다. 생성물·게이트웨이 라우트는 바뀌지 않고, 바뀌면 이 계획을 먼저 고친다.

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

- **단위**: `maskGraphIp`(IPv4·`::ffff:`·IPv6·잘못된 값), `graphPseudonym`, `planFraudGraph`(기존 ID 재사용·새 점만 `newId`·사건 밖/빈 값/잘못된 IP·ASN/ASN 0 제외·행 없는 계정은 점 없음), 정렬(`newId`를 바꿔도 순서 같음), 자르기(2,001→2,000·2,000→거짓·10,001→10,000·10,000→거짓·잘린 점 가리키는 선 없음), `graphViewOf`. `0064` 정적 시험은 CHECK·부분 유일 인덱스·CASCADE·`GRANT SELECT, INSERT`·`REVOKE UPDATE, DELETE`를 본다.
- **HTTP·통합**: `IR-01` 회귀. 410은 `SALE_ENDS+31일` 경계(`-1ms` 200·정확히 410)와 원천 호출 0, 503은 `FraudGraphUnavailableError` 모드에서 503·IP 없음·`Retry-After`·오류 원문 없음, 429는 `graphLimiter` 거절→429·`retry-after`·`no-store`·`DENIED`·`ALLOWED` 없음·원문 IP 없음. 본문 경계는 계약(openapi)이 컨트롤러 앞에서 먼저 막는 0·51·중복·사유 4·501자를 400(계약 검증, type `about:blank`)으로, 계약을 통과한 ‘IP 아닌 점’ 하나를 422로 본다(50점·500자·5자 통과). ClickHouse 픽스처는 회차 E의 A1·A2, IPv4 `203.0.113.45`·`.46`(같은 /24), IPv6 `2001:db8:abcd:12::1`, ASN 64500·64501, JA4 `ja4-secret`, DEVICE/CONTACT/PAYMENT_METHOD/ACCOUNT/PID, `IDENTITY_CONFLICT A1:A3`; 다른 회차 E2. `F04G ①` 응답에 원문 IP·`ja4-secret`·`k1.` 없음, `③` 같은 store 두 번 같은 ID·새 store는 ID만 다름·UUIDv4·PG `0064` `sync` 중복·`listIps` 사건 간 격리·CASCADE 0, `④` IP 2,001→2,000, `⑤` `::ffff:` 풀기·다른 사건 제외·A2만 있던 IP 410/빈 결과, `⑩` 실제 `inv` 0행·범위 밖 계정만 있는 회차도 빈 그래프.
- **어댑터·조립**: 실제 가짜 HTTP 서버로 `ClickHouseGraphReader`의 500·깨진 JSON·시간 초과(기본 2,000ms·env 200~10,000)를 `FraudGraphUnavailableError`로 보고 URL·비밀번호·오류 원문 비노출을 본다. 쿼리는 `{eventId:String}`·`{a0:String}`·`param_*`·`FINAL`·`min(request_id)`·`min/max(ts·first_seen_at/last_seen_at)`을 단언한다. Redis 한도는 가짜 `evalScript`로 키 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`·args·TTL·199/200/201·`Retry-After`를 본다. 경고는 URL 없음/비밀번호 없음/시간 초과 범위 밖을 각각 구분한다.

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

Docker 시험은 잠금 `lane-obs-F-04-15-graph-source`을 잡고 돌렸고 끝난 뒤 놓았다. 컨테이너 이름 접두사는 `lane-obs-F-04-15-graph-source-`다. 시험 리뷰 RV-01~08·10 보강 뒤 기준선(50개)은 아래 `#### 리뷰 반영`에 다시 적었다.

## 리뷰

### 시험 리뷰

- **받은 것**: 이 계획 파일 전체(§0~§8, `## 실패 확인`, `### 시험 리뷰`), 시험 커밋 `fbd29d4af`(바탕 `ef4b20401`), `git diff --name-status ef4b20401..fbd29d4af`와 전체 diff. 바뀐 것은 시험 파일 여섯과 이 계획 하나뿐이고, 제품·`docs/api/`·`packages/contracts`·`packages/api-client`·게이트웨이 라우트·`deploy/`·`infra/`·`tools/local` diff는 0이다. 시험 담당의 설명은 받지 않고 파일과 실행으로 확인했다.
- **시각·세션**: 2026-12-10T09:02+09:00~2026-12-10T09:21+09:00, `ses_da2beb214ffenwjHpir2HR6bv1`(deepseek-v4.1-flash). Docker 잠금 `lane-obs-F-04-15-graph-source`(docker 자리)를 잡고 통합 기준선을 돌린 뒤 놓았다. 컨테이너 접두사는 `lane-obs-F-04-15-graph-source-`이고 끝난 뒤 남은 컨테이너는 0이다.

**판정: 시험 고침 필요(RV-01~RV-08).** 시험은 계획 §6의 파일·이름·층과 F04G ①~⑩을 거의 그대로 따르고 기준선 실패도 정직하다. 다만 아래 여덟 빈칸은 지금 틀린 구현도 초록불이 될 수 있어 시험 고정 전에 보강해야 한다. RV-09·RV-10은 구현·계획에서 확인할 몫이고, 503 `Retry-After`는 RV-08에 함께 적었다.

**명령과 결과**(기준 트리 `fbd29d4af`)

- 단위: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts` → **47개 중 10 실패·37 통과**. HTTP 39개 중 2 실패·37 통과로 `F04G ⑥`은 410이 200, `F04G ⑦`은 429가 200이었고 `IR-01`·`F04G ⑩`·기존 35개는 통과했다. wiring 5/5 실패(`assembleFraudGraph`·`MemoryIpRevealLimiter`·`RedisIpRevealLimiter`가 undefined/생성자 아님, 모듈 배선 regex), migration 3/3 실패(파일 없음), domain 0개(모듈 적재 실패). 계획 `## 실패 확인`과 같다.
- 통합: `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` 7/7(캐시 6) → 잠금 안에서 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts` → **ClickHouse 5/5 실패**(`ClickHouseGraphReader is not a constructor`), **PostgreSQL suite 실패·3 skipped**(`DrizzleFraudGraphNodeStore is not a constructor`). 실제 ClickHouse 24.12와 PostgreSQL 18을 띄워 표·픽스처를 만들었고(CH 요청 4,010행·연결 7행 insert 성공, `migrateOps`가 0063까지·Outbox 파티션 8개 적용), 두 컨테이너는 시험이 정리했다. 계획 기록과 같다.
- 정적: `node --check` 시험 파일 여섯 모두 0, `corepack pnpm exec eslint` 변경 파일 0오류(루트 설정이 `test/`·`test-int/`를 빼 경고 6), `corepack pnpm lint` 0, `git diff --check` 0. `python -X utf8 tools/doc-check/check_all.py` **오류 0·경고 26**(기존 경고만). `corepack pnpm --filter @peaket/ops-svc typecheck`는 새 export·`graphLimiter`가 없어 실패(계획 기록대로, 구현 뒤 0).
- 역할: 리뷰 커밋 전 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[차례] Review-Of: test 없음`, `[구성] review·impl 없음`, `[구성] Review-Of: impl 없음` 셋이었다. 이 커밋이 첫째를 채우고, 뒤 둘은 구현 전 A 묶음의 정상 상태다.
- Docker: 잠금 take/drop, 남은 컨테이너 0.

**발견**

| 번호 | 심각도 | 파일:줄 | 지금 | 깨질 때 | Fix-By |
| --- | --- | --- | --- | --- | --- |
| RV-01 | 보통 | `services/ops-svc/test/fraud-graph-domain.test.ts:35-73`, `:75-284` | `planFraudGraph` 시험이 기존 ID·사건 밖·ASN 0·자르기는 보지만 빈 `account_id`·빈 `value`·잘못된 IP/ASN 행을 버리는지 보지 않는다. `req`·`link`가 늘 유효한 값만 만든다. | 계획 §3.3·§6 단위가 요구한 “빈 값·잘못된 행은 버리고 전체를 실패시키지 않는다”를 어기고 던지거나 `unknown` IP·빈 가명 점을 실어도 통과한다. | test: `req({account:''})`, `link({value:''})`, `ip:'not-an-ip'`, `asn:-1`/범위 밖 행을 섞고 점·선이 없고 예외가 없는지 단언 |
| RV-02 | 보통 | `test/fraud-graph-domain.test.ts:264-283`, `test-int/fraud-graph-clickhouse.int.test.ts:184-201`, `test-int/fraud-graph-node-store.int.test.ts:103-106` | 사건 범위 시험이 ACCOUNT·IP·결제 수단은 보지만 ASN을 보지 않는다. `F04G ②`의 A2 `64501`, `F04G ⑧`의 A2 `64501`이 A1 범위에 새도 단언이 없다. `listIps`도 같은 사건만 본다. | 범위 밖 ASN 점이나 다른 사건의 IP 노드 ID로 `listIps`가 원문 요청 ID를 내도 초록불이다(사건 간 IP 연결 차단이 약해진다). | test: 제한 범위의 ASN 라벨을 `['64500']`로, `listIps(CASE2,[CASE1 ip.nodeId])`가 `[]`인지 단언 |
| RV-03 | 보통 | `test/fraud-graph-wiring.test.ts:31-54`, `:89-117`, `test/investigation-http.test.ts:1504-1518` | 가짜 ClickHouse가 늘 200을 주고, HTTP 503은 `graphFake.fail = new FraudGraphUnavailableError(...)`로 주입한다. 실제 reader의 실패·시간 초과·오류 본문 비노출을 보는 시험이 없다. | `ClickHouseGraphReader`가 500·깨진 JSON·시간 초과를 `FraudGraphUnavailableError`로 바꾸지 않거나 오류 원문·URL·비밀번호를 503에 실어도 통과한다(계획 §3.2·§3.8). | test: 가짜 서버 500/깨진 JSON/지연 + 작은 `PEAKET_INV_GRAPH_TIMEOUT_MS`로 `FraudGraphUnavailableError`·503·URL/비밀번호/원문 비노출·no-store를 단언 |
| RV-04 | 보통 | `test/fraud-graph-wiring.test.ts:89-117`, `test-int/fraud-graph-clickhouse.int.test.ts:121-142` | 쿼리 본문에 `inv.inv_request`·`inv_link`·`FORMAT JSON`·`ja4` 없음만 본다. `{eventId:String}`·`{a0:String}`·`param_*`·`FINAL`·`min/max` 시각·대표 `source_request_id`의 min을 보지 않는다. | 계정 ID를 문자열 보간해도, `FINAL` 없이 중복 적재를 세도, `min`/`max`를 뒤집어도, 대표 요청을 max로 골라도 통과한다. | test: 본문의 자리표시자·`param_*`·`FINAL`을 단언하고, CH 픽스처에서 A1→`.45` 선의 처음/마지막 시각과 IP 점의 대표 요청을 단언 |
| RV-05 | 보통 | `test/fraud-graph-wiring.test.ts:141-167` | `RedisIpRevealLimiter`는 `evalScript`가 던질 때 거절하는지만 본다. 성공·허용/거절 경계·키·args·TTL을 보지 않는다. | Redis 한도가 늘 허용하거나 키·한도·TTL을 틀리게 써도 모든 시험이 통과한다(운영 staging의 하루 200개가 지켜지지 않는다). | test: `evalScript` 가짜가 `keys`·`args`·`deadlineMs`를 기록하게 하고 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`, 199/200/201 경계, 허용/거절을 단언 |
| RV-06 | 보통 | `test/investigation-http.test.ts:1474-1520`, `:1522-1594` | 404·410·422·503의 상태만 보고 원천 호출 0·`revealIps` 호출 0·ALLOWED 감사 없음을 보지 않는다. 410도 `SALE_ENDS+31일` 경계가 아니라 9일 지난 값이다. | 보존이 지난 사건에서 원천을 읽거나, IP 점 확인 전에 원문을 읽거나, 실패 요청에 ALLOWED 감사를 남겨도 통과한다. 410 경계 `>=`도 고정되지 않는다. | test: `graphCalls`·`revealCalls`를 세어 404/410은 0, 422/429/503은 `revealIps` 0, 실패에 ALLOWED 없음; `saleEnds+31일-1ms` 200·정확히 410을 추가 |
| RV-07 | 보통 | `test-int/fraud-graph-clickhouse.int.test.ts:118-152`, `test/investigation-http.test.ts:1586-1593` | 빈 원천은 HTTP 가짜 그래프(`CASE_GRAPH_EMPTY`의 fake empty)로만 본다. 실제 `inv`에 0행인 회차·활성 계정은 통합 시험에 없다. | 실제 어댑터가 0행에서 활성 계정 점을 만들거나 503·예외를 내도 HTTP 가짜가 숨겨 통과한다(§3.1 “0행이면 200 빈 그래프”가 고정되지 않는다). | test: CH에 `inv_request`·`inv_link` 0행인 회차·계정을 넣고 보존 전 그래프가 빈 배열인지, 활성 계정을 점으로 둘지 계획에서 확정해 단언 |
| RV-08 | 추가 | `test/fraud-graph-wiring.test.ts:76-87`, `test/investigation-http.test.ts:1522-1583` | 경고 이유를 `clickhouse-url-missing`·`inv-reader-password-missing` 둘 중 하나로만 보고, `PEAKET_INV_GRAPH_TIMEOUT_MS` 기본 2,000·범위 200~10,000을 보지 않는다. 사유 5자 통과·503 `Retry-After`도 없다. | URL만 없는데 비밀번호 경고를 내거나, timeout env를 무시·범위 밖으로 받거나, 5자를 거절하거나, 503에 `Retry-After`를 빼도 통과한다(guidelines §12는 429·503에 `Retry-After` 필수). | test·plan: URL만/비밀번호만의 경고 이유를 각각 단언, timeout 기본·범위, 사유 5자 200, 503 `Retry-After`를 계획과 시험에 추가 |

**확인했으나 문제 없음**

- **기준선 정직**: 단위 10/37, HTTP 2/37, wiring 5/5, migration 3/3, CH 5/5, PG suite/3 skipped가 모두 기록과 같고, 실패 까닭도 모듈·마이그레이션 없음이다. 기존 35개·IR-01·F04G ⑩는 HTTP에서 통과한다.
- **400/422 바로잡음**: 계약(openapi)이 컨트롤러 앞에서 0·51·중복·사유 4·501자를 400 `about:blank`로 막고, 계약을 통과한 IP 아닌 점 하나를 422로 본다. `@ContractBody` 실제 동작과 맞고, 계획 초안의 422 표기를 정확히 고쳤다.
- **약화 없음**: HTTP diff는 추가뿐이고 `graphFake`의 `graph(target)`·`revealIps(target)`는 기존 문자열/새 scope 모두 받는다. 새 줄에 `skip`·`only`·`todo`·`retry`·고정 대기·`as any`/`as unknown as`가 없다(기존 `:566`의 `as unknown as`는 diff 밖).
- **ID·구조**: F04G ①~⑩이 계획 §6의 파일과 이름에 모두 있고, ① CH, ② CH, ③ domain·migration·node-store·CH, ④ domain·CH, ⑤ CH, ⑥ HTTP, ⑦ HTTP·wiring, ⑧ domain, ⑨ wiring, ⑩ HTTP로 층이 맞다. 시험 이름의 ASVS 태그도 계획 표와 같다.
- **실물 픽스처·표**: 실제 ClickHouse 표의 칸과 시험 DDL이 맞고 요청 4,010행·연결 7행이 들어갔다. PostgreSQL은 `migrateOps`가 0063까지 적용한 뒤 `fraud_case` insert까지 가기 전에 생성자에서 멈췄다. 0064의 부분 유일·CHECK·CASCADE·GRANT는 정적·통합 시험이 나눠 본다(권한의 REVOKE는 RV-09).
- **경계·금지**: `F04G ⑦`이 점 1/50/51·199/200/201·500/501·UTC ±1ms를, `F04G ④`가 2,000/2,001점·10,000/10,001선을 본다(5자 사유는 RV-08). `deploy/`·`infra/`·`tools/local`·계약 생성물 diff 0.

**계획·구현에서 확인할 것**

- **RV-09(구현)**: `0015_event_cancellation_partner_rls.sql:27`의 `ALTER DEFAULT PRIVILEGES ... SELECT, INSERT, UPDATE, DELETE` 때문에 0064 표는 기본으로 `ops_app`에 UPDATE/DELETE가 열린다. 노드 표 시험은 UPDATE/DELETE/TRUNCATE false를 요구하므로 0064에 `REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;`이 필요하다. 계획 §3.4는 GRANT만 적었고 정적 시험도 REVOKE를 고정하지 않는다. 정적 시험에 REVOKE 단언을 더하거나 구현이 반드시 넣어야 한다(Fix-By: impl·plan).
- **RV-10(계획)**: 계획 §3.6은 429 DENIED 감사를 “`nodeCount`·`rateLimited:true`만”이라 하고 §3.7은 “`nodeCount`·`reason:'ip-reveal-rate-limited'`”라 한다. 시험은 셋을 모두 요구한다. §3.6의 “만”을 셋으로 맞춰야 구현이 시험과 어긋나지 않는다(Fix-By: plan).

**다시 확인**: RV-01~RV-08을 고친 시험 커밋 뒤 단위·HTTP 39·CH/PG 통합을 다시 돌리고, 410/422/429/503의 호출 수·감사·비밀 비노출이 빨개졌다가 초록이 되는지 본다. RV-09·RV-10은 구현·계획 담당이 반영한 뒤 구현 리뷰에서 확인한다.

#### 리뷰 반영

2026-12-10T09:25~09:40+09:00, 같은 세션 `ses_da2d34318ffeQyYPaaKcY54PeE`가 RV-01~RV-08·RV-10과 RV-09의 시험·계획 몫을 반영했다. 제품 코드는 고치지 않았다.

| RV | 반영 |
| --- | --- |
| RV-01 | `test/fraud-graph-domain.test.ts`에 F04G ⑧ 시험을 더했다. 빈 `account_id`·빈 `value`·`not-an-ip`·ASN `-1`/`4,294,967,296`·깨진 `IDENTITY_CONFLICT` 행을 섞어도 던지지 않고 유효한 점·선만 남기며 빈 라벨·`unknown` IP가 없는지 본다 |
| RV-02 | `F04G ⑧` 제한 범위의 ASN 라벨을 `['64500']`로, `F04G ②`(ClickHouse)도 `['64500']`로 단언했다. `test-int/fraud-graph-node-store.int.test.ts`는 `listIps(CASE, [다른 사건 IP.nodeId])`가 `[]`이고 그 사건에서는 1건인지 본다 |
| RV-03 | `test/fraud-graph-wiring.test.ts`가 가짜 HTTP 서버의 500·깨진 JSON·2,050ms 지연을 실제 `ClickHouseGraphReader`로 받아 `FraudGraphUnavailableError`·URL/비밀번호/오류 원문 비노출을 본다. HTTP 503은 계속 `graphFake`로 경계를 보고 `Retry-After`·본문 비노출을 더했다 |
| RV-04 | 조립 시험의 가짜 서버가 요청 URL을 기록해 `param_eventId`·`param_a0`, 본문의 `{eventId:String}`·`{a0:String}`·`FINAL`·`min(request_id)`·`min/max(ts·first_seen_at/last_seen_at)`, 계정 ID 문자열 비보간을 단언한다. ClickHouse 픽스처는 표에 저장된 IP 점의 `sourceRequestId`가 `min`인지, A1→`.45` 선의 처음/마지막 시각이 `T0`·`T0+5초`인지 본다 |
| RV-05 | `RedisIpRevealLimiter` 가짜 `evalScript`가 키·args·deadline을 기록한다. 키 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`, args `[200, 이번 개수, 다음 UTC 자정+1시간 epoch ms]`, 응답 `[허용, 쓴 수, 남은 TTL ms]`로 199/200/201·UTC 자정 ±1ms·`Retry-After`(TTL 올림)를 본다 |
| RV-06 | HTTP ⑥⑦이 `graphFake.graphCalls`·`revealCalls`·한도 호출 수를 센다. 404/410은 원천 0, 422/429/503은 `revealIps` 0, 실패에는 `GRAPH_IP_REVEAL` ALLOWED 0이다. 410은 `saleEnds+31일-1ms` 200·정확히 410 경계를 새 사건으로 본다. 503은 `Retry-After`·오류 원문 비노출도 본다 |
| RV-07 | `test-int/fraud-graph-clickhouse.int.test.ts`에 F04G ⑩을 더했다. 실제 `inv` 0행 회차와 범위 밖 계정 행만 있는 회차는 빈 그래프이고, 그 계정이 범위에 있으면 점·IP가 보인다. 계획 §3.3은 “요청·연결·충돌에 등장한 활성 ACCOUNT만 점”으로 확정해 HTTP F04G ⑩과 맞췄다 |
| RV-08 | 경고를 URL 없음/비밀번호 없음으로 나눠 각각만 나오는지 보고, timeout은 기본 2,000ms(2,050ms 지연 닫힘)·`2500` env 통과·200/10,000 허용·199/10,001/숫자 아님 `inv-graph-timeout-ms-invalid`를 본다. 사유 5자 통과와 429·503 `Retry-After`를 더했다. 계획 §3.8·§3.9에 이유·`Retry-After`를 적었다 |
| RV-09 | 구현 몫으로 남기고, 계획 §3.4·`## 감독에게` 8에 `REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;` 필요(0015 기본 권한)를 적었다. `test/migration-0064.test.ts`는 0064 텍스트에 그 REVOKE가 있는지 단언한다 |
| RV-10 | 계획 §3.6을 §3.7과 같은 `DENIED`·`{ nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true }`로 고쳤다. 시험은 세 값을 모두 요구한다 |

**기준 트리 실패(보강 뒤 `fbd29d4af`+시험 수정)**

- 단위: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts` → **50개 중 13 실패·37 통과, domain suite 적재 실패**. HTTP 39개는 그대로 2 실패(`F04G ⑥` 410→200, `F04G ⑦` 429→200)·37 통과, wiring 8/8 실패(undefined/생성자 없음·배선 regex), migration 3/3 실패(0064 없음). 새 F04G ⑧/⑩ domain·RV-01~05 단언은 모듈이 없어 실행 전에 멈춘다.
- 통합: Docker 잠금 `lane-obs-F-04-15-graph-source` 안에서 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts` → **ClickHouse 6/6 실패**(`MemoryFraudGraphNodeStore`/`ClickHouseGraphReader` 없음), **PostgreSQL suite 실패·3 skipped**(`DrizzleFraudGraphNodeStore` 없음). 실제 컨테이너·표·픽스처는 그대로 만들고 정리했고 남은 컨테이너는 0이다.
- 보강한 단언은 모두 구현 전에 빨간불이 된다(모듈·0064 없음, F04G ⑥⑦ 410/429). 기존 47개(HTTP 39 포함) 단언은 지우거나 약화하지 않았고, 새 줄에 `skip`·`only`·`todo`·`retry`·고정 대기·`as any`/`as unknown as`가 없다.
- `node --check` 새/고친 시험 6개 0, `eslint` 변경 파일 0오류(루트 설정이 `test/`·`test-int/`를 빼 경고만), `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존), `git diff --check` 0.

#### 다시 보기(RV-01~08·10)

- **받은 것**: 시험 수정 커밋 `13566e3d1`(바탕 `2a1bfc8cf`), `git diff --name-status 2a1bfc8cf..13566e3d1`와 전체 diff. 바뀐 것은 시험 여섯과 계획 하나뿐이고 `src/`·`deploy/`·`infra/`·`docs/api/`·계약 생성물·게이트웨이 라우트는 0이다. 시험 담당의 `#### 리뷰 반영`은 대조만 했고, 이 절은 파일과 실행으로 다시 봤다.
- **시각·세션**: 2026-12-10T09:33+09:00~2026-12-10T09:45+09:00, `ses_da2beb214ffenwjHpir2HR6bv1`. Docker 잠금 `lane-obs-F-04-15-graph-source`를 잡고 통합을 돌린 뒤 놓았다. 남은 컨테이너는 0이다.

**RV별 닫힘**

- **RV-01 닫힘**: `test/fraud-graph-domain.test.ts:286`에 F04G ⑧을 더했다. 빈 `account_id`·빈 `value`·`not-an-ip`·ASN `-1`/`4,294,967,296`·깨진 `IDENTITY_CONFLICT`(`broken`, `A1:`)·빈 계정 연결을 섞고 유효한 점·선만 남는지, 빈 라벨·`unknown` IP·`198.51.100.0/24`가 없는지, 예외가 없는지 본다.
- **RV-02 닫힘**: `test/fraud-graph-domain.test.ts:264`의 제한 범위가 ASN `['64500']`을, `test-int/fraud-graph-clickhouse.int.test.ts:209`의 제한 범위가 `['64500']`을 본다. `test-int/fraud-graph-node-store.int.test.ts:103`이 `listIps(CASE, [다른 사건 IP.nodeId])`가 `[]`이고 `listIps(CASE2, [otherIp.nodeId])`가 1건인지 본다.
- **RV-03 닫힘**: `test/fraud-graph-wiring.test.ts:174`가 실제 `ClickHouseGraphReader`로 가짜 서버의 500·깨진 JSON·2,050ms 지연(200ms 상한)을 받아 `FraudGraphUnavailableError`와 메시지의 URL·비밀번호·오류 원문·IP 비노출을 본다. `test/investigation-http.test.ts:1489`의 503이 `Retry-After`와 오류 원문 비노출을 본다.
- **RV-04 닫힘**: `test/fraud-graph-wiring.test.ts:108`이 `param_eventId`·`param_a0`·`{eventId:String}`·`{a0:String}`·`FINAL`·`min(request_id)`·`min/max(ts·first_seen_at/last_seen_at)`·계정 ID 비보간을 본다. `test-int/fraud-graph-clickhouse.int.test.ts:168`이 저장된 IP 점의 `sourceRequestId`가 `r-e1-a1-45-1`(min)인지, A1→`.45` 선의 처음/마지막 시각이 `T0`/`T0+5초`인지 본다.
- **RV-05 닫힘**: `test/fraud-graph-wiring.test.ts:260`이 가짜 `evalScript`로 키 `ops:graph-ip-reveal:acct-1:{YYYY-MM-DD}`, args `[200, 개수, 다음 UTC 자정+1시간 epoch]`, 응답 `[허용, 쓴 수, 남은 TTL]`, 199/200/201, UTC 자정 ±1ms, `Retry-After` 3,599초를 본다.
- **RV-06 닫힘**: `test/investigation-http.test.ts:1489`가 404/410의 `graphCalls`·`revealCalls` 0, 410의 `saleEnds+31일-1ms` 200·정확히 410, 422의 `graph` 1회·`revealIps`/한도 0, 503의 `revealIps` 0과 `Retry-After`, 실패에 `GRAPH_IP_REVEAL` ALLOWED 0을 본다. 같은 파일 `:1560`의 429/5자도 그대로다.
- **RV-07 닫힘**: `test/fraud-graph-domain.test.ts:319`가 원천 행 없는 활성 계정과 범위 밖 계정만 있는 경우 빈 그래프를, `test-int/fraud-graph-clickhouse.int.test.ts:286`이 실제 `inv` 0행 E7·범위 밖 AOUT만 있는 E8을 빈 그래프로, E8을 AOUT 범위로 볼 때 ACCOUNT·IP·ASN이 보이는지 본다. 계획 §3.3도 “요청·연결·충돌에 등장한 계정만 점”으로 맞췄다.
- **RV-08 닫힘**: `test/fraud-graph-wiring.test.ts:108`이 URL 없음/비밀번호 없음 경고를 각각 구분하고, `:202`가 기본 2,000ms(2,050ms 닫힘)·2,500ms 통과·200/10,000 허용·199/10,001/숫자 아님 `inv-graph-timeout-ms-invalid`를 본다. `test/investigation-http.test.ts:1560`이 사유 5자 200, 429/503 `Retry-After`를 본다.
- **RV-09 시험·계획 닫힘(구현 대기)**: 계획 §3.4와 `## 감독에게` 8에 0015 기본 권한 때문에 `REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;`이 필요하다고 적었고, `test/migration-0064.test.ts:55`가 0064 텍스트의 REVOKE를 단언한다. 0064 구현은 아직 없어 이 기준선의 3/3 실패는 정상이고 구현 리뷰에서 확인한다.
- **RV-10 닫힘**: 계획 §3.6이 §3.7과 같은 `{ nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true }`를 적었고 `test/investigation-http.test.ts`의 429 `detail`이 세 값을 모두 요구한다.

**결과**

- 단위: `corepack pnpm --filter @peaket/ops-svc test ...` → **50개 중 13 실패·37 통과**. HTTP 39개는 그대로 2 실패(`F04G ⑥` 410 경계가 200, `F04G ⑦` 429가 200)·37 통과, wiring 8/8, migration 3/3, domain 0개(모듈 적재 실패). 첫 시험 커밋 기준 `## 실패 확인`의 5/5와 보강 뒤 `#### 리뷰 반영`의 8/8·6/6은 서로 다른 시점 기록이고, 현재 기준선은 뒤쪽과 맞다.
- 통합: build 7/7 → ClickHouse **6/6 실패**(`MemoryFraudGraphNodeStore`/`ClickHouseGraphReader` 없음), PostgreSQL **suite 실패·3 skipped**(`DrizzleFraudGraphNodeStore` 없음). 실제 CH 24.12·PG 18에 표·픽스처를 만들었고(CH 요청 4,011행·연결 7행, `migrateOps`가 0063까지·Outbox 파티션 8개 적용), 두 컨테이너는 시험이 정리했다. 잠금은 끝난 뒤 놓았고 남은 컨테이너는 0이다.
- 정적: `node --check` 시험 여섯 모두 0, `eslint` 변경 파일 0오류(루트 설정이 `test/`·`test-int/`를 빼 경고 6), doc-check 오류 0·경고 26, `git diff --check` 0. `node tools/ci/trace-check.mjs --ids "F04G" --report <JUnit>`은 **F04G 통과 1·대조 통과**(시험 51개를 봄)였다.
- 기존 35 HTTP·`IR-01`·`F04G ⑩`는 37 통과로 유지됐다. `skip`·`only`·`todo`·`retry`·`as any`/`as unknown as`가 없고, 가짜 서버의 `setTimeout`은 제품 timeout을 보는 장애 지연이지 테스트 동기화 대기가 아니다. 약화된 기존 단언은 찾지 못했다.
- **역할**: 이 다시 보기 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] impl 커밋이 없다`와 `[구성] Review-Of: impl review 커밋이 없다` 둘만 남아야 한다(구현 전 A 묶음).

**판정: 시험 재고정.** RV-01~08·10은 위와 같이 닫혔고 새 지적 RV-11은 없다. RV-09는 시험·계획에 표시됐고 0064 구현·권한은 구현 리뷰에서 확인한다. 시험 파일은 구현 전 기준선으로 고정한다.

### 구현 리뷰

- **받은 것**: 이 계획 파일 전체(§0~§8, `## 실패 확인`, `### 시험 리뷰`·`#### 리뷰 반영`·`#### 다시 보기`, `## 시험 결과`, `## 감독에게`), 구현 커밋 `de547b4a2`와 `git diff 4032eb2ca..de547b4a2`(16파일, +1,208/−11: 도메인·어댑터 여섯·응용·모듈·`index`·`main`·`0064`·계획). 동결 시험 `13566e3d1`은 이 커밋에서 바뀌지 않았다(`services/ops-svc/test`·`test-int` diff 0). `docs/api/`·`packages/contracts`·`packages/api-client`·게이트웨이 라우트·`deploy/`·`infra/`·`tools/local` diff 0. 구현 담당의 설명은 받지 않고 파일·정본·실행으로 확인했다.
- **시각·세션**: 2026-12-10T10:30+09:00~11:10+09:00, `ses_da26c1865ffeGY6Tvur0KVuvPR`(deepseek-v4.1-flash). Docker 잠금(컨테이너 접두사) `lane-obs-F-04-15-graph-source-`로 통합을 돌렸고, 끝난 뒤 `docker ps -a`에 남은 컨테이너가 0이었다.

**IR별 대조**

- **RV-09(0064 권한)**: `0064_fraud_graph_node.sql`에 `GRANT SELECT, INSERT ... TO ops_app` 뒤 `REVOKE UPDATE, DELETE ... FROM ops_app`이 있다. 실제 PostgreSQL 18에서 0063까지 적용한 뒤 `has_table_privilege('ops_app','fraud_graph_node', ...)`가 SELECT·INSERT true, UPDATE·DELETE·TRUNCATE false임을 확인했다(통합 3/3). 저장소 어댑터는 `list`·`listIps`·`sync`(INSERT ... ON CONFLICT DO NOTHING)뿐이고 UPDATE·DELETE 문장이 없다.
- **RV-10(429 감사)**: 응용 429는 `GRAPH_IP_REVEAL` `DENIED`에 `{ nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true }`를 남기고, 성공은 `{ nodeCount, reason }` `ALLOWED`다. §3.6·§3.7과 시험이 같은 세 값을 본다.

**확인했으나 문제 없음**

- **마스킹·가명**: `maskGraphIp`가 IPv4 `/24`·IPv6 `/48`·`::ffff:a.b.c.d` 풀기·잘못된 값 `unknown`을 지키고(`fraud-graph.ts:98-139`), `graphPseudonym`이 `k1.` 뒤 8글자·그 밖 SHA-256 8글자를 낸다. 응답·질의에 원문 IP·JA4·PID·여정 ID가 없다(F04G ①·⑤, 통합 픽스처 `ja4-secret`·`pid-secret`·`jny-secret`).
- **행 검증·정렬·자르기**: 빈 `account_id`·빈 `value`·`not-an-ip`·ASN `-1`/`4,294,967,296`·깨진 `IDENTITY_CONFLICT`를 버리고 전체를 실패시키지 않는다. 점은 종류→(ACCOUNT 활성 우선)→라벨→내부 값, 선은 종류→from→to 순이며 `newId`를 바꿔도 같다. 2,000점·10,000선 경계와 `truncated`, 잘린 점을 가리키는 선 없음이 시험으로 고정됐다(F04G ④·⑧, 통합 ④).
- **노드 ID 불변식**: `randomUUID()`만 쓰고 값에서 계산하지 않는다. 같은 사건·같은 (종류,값)·같은 IP 대표 요청은 저장 ID를 재사용하고, 대표 요청 행이 파기된 옛 IP 점은 다시 쓰지 않는다. 같은 store 두 번은 같고 새 store·다른 사건은 ID만 다르다(F04G ③, PG ③). `nodeId`는 응답의 `from`·`to`와 같고, 시험은 UUIDv4 정규식과 값 비포함을 본다.
- **동시 `sync` 경쟁·멱등**: `graph`는 기존 목록으로 ID를 배정→`sync`(ON CONFLICT DO NOTHING)→저장 표를 다시 읽어 `(종류,값)`·IP `sourceRequestId`로 정규화한다(`clickhouse-fraud-graph.ts:145-149`, `:209-223`). 두 호출이 같은 키로 경쟁해도 DB가 먼저 넣은 ID를 응답에 쓴다. 실제 두 연결의 동시 경쟁은 재현하지 않았지만, 순차 중복 `sync`(다른 nodeId)가 기존 행을 지키는 것을 실제 PostgreSQL에서 봤고(PG ③), 같은 그래프를 두 번 불러 같은 응답을 봤다(통합 ③).
- **ClickHouse 질의·범위**: 본문은 `{eventId:String}`·`{a0:String}`…와 `param_eventId`·`param_a0`…만 쓰고 계정 ID를 문자열로 붙이지 않는다. `FINAL`, `min(request_id)`, `min/max(ts)`·`min/max(first_seen_at/last_seen_at)`, `inv_request`·`inv_link`, 여섯 kind, `PID`·`ACCOUNT` 점·선 없음, `ja4` 없음이 고정됐다(F04G ⑨, 통합 ①·②). 회차·활성 계정 범위 밖 행과 다른 사건의 같은 값이 새지 않고, `IDENTITY_CONFLICT` 상대만 `inCluster=false` ACCOUNT로 보인다. IP 대체 조회는 표 별칭 `r`로 SELECT 별칭 `ip`와 충돌하지 않는다(통합 ⑤).
- **FINAL 재시도(구현 결정 재확인)**: 코드는 환경을 가리지 않고 HTTP 실패 본문에 `Code: 181`이 있을 때만 같은 문장을 `FINAL` 없이 **한 번** 다시 보낸다(`clickhouse-graph-reader.ts:27-29`, `:46-52`). 지시서의 “ReplacingMergeTree에서 181”은 성립하지 않는다. ClickHouse 24.12에서 직접 확인했다: 평범한 `MergeTree`는 `Code: 181 ILLEGAL_FINAL`, `ReplacingMergeTree(ingest_rank)`는 `FINAL` 200이다. 181이 나는 엔진은 FINAL을 지원하지 않는 엔진(평범한 MergeTree 등)이고 그 엔진에는 치환 병합이 없어 `FINAL`을 빼도 **치환으로 생기는 중복**은 새로 생기지 않는다. 운영 `inv`는 `ReplicatedReplacingMergeTree(ingest_rank)`라 181을 타지 않는다. 남는 위험은 FINAL 미지원 **래퍼**(예: Merge/Distributed over Replacing)가 생기는 스키마 이탈인데, canonical 배포 형태가 아니고 그때는 그래프보다 앞선 스키마 사고다. 후속 하드닝으로 `PEAKET_ENV` local·ci에만 재시도를 허용하는 옵션을 권한다(이 묶음의 결함은 아니다).
- **마이그레이션 0064**: `fraud_graph_node`에 여섯 kind CHECK, IP/비IP 값 규칙(`ref_value=''`·`source_request_id IS NOT NULL` 대 그 반대), 부분 유일 인덱스 둘, `fraud_case` CASCADE, PK가 있다. `0015`의 기본 권한을 `REVOKE`로 거둔다. 실제 PG 18에서 CHECK 위반·부분 유일 위반·CASCADE가 모두 동작했다(통합 ③).
- **IP 원문 한도**: `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}` 키, args `[200, 이번 개수, 다음 UTC 자정+1시간 epoch ms]`, Lua GET→한도→INCRBY→PEXPIREAT, 199/200/201·UTC ±1ms·`Retry-After`(TTL 올림)·거절 미증가를 확인했다(F04G ⑦). Redis 오류는 그대로 던져 응용이 503으로 닫고, staging에서 Redis가 없으면 503이다. 메모리 한도는 local·ci 전용이다.
- **응용 순서·감사·비유출**: 403→404→410→본문 422→그래프 IP 점 422→한도 429→원문 410/503→`ALLOWED` 순서다. 410은 `saleEndsAtMs + 31일`에서 `>=`이고 `-1ms`는 200이다. 404/410은 그래프·원문 호출 0, 422/429/503은 `revealIps` 0, 실패에는 `ALLOWED` 0, 429는 `DENIED` 1, 성공 감사에 원문 IP 0이다. 503 `dependency-unavailable`·429 `ip-reveal-rate-limited`에 `Retry-After`가 붙고 `no-store`이며 오류 원문·URL·비밀번호·IP가 본문에 없다(F04G ⑥·⑦). 410은 보존·IP 원문 대체 실패에만 쓴다.
- **환경·배선·fail-closed**: `PEAKET_CLICKHOUSE_URL`·`PEAKET_INV_READER_USER`(기본 `inv_reader`)·`PEAKET_INV_READER_PASSWORD`·`PEAKET_INV_GRAPH_TIMEOUT_MS`(기본 2,000, 200~10,000)를 읽고, URL·비밀번호가 둘 다 있어야 ClickHouse다. 하나만 있으면 어디서든 503, 둘 다 없으면 local·ci는 메모리 빈 그래프·그 밖은 503이다. 경고 이유는 `clickhouse-url-missing`·`inv-reader-password-missing`·`inv-graph-timeout-ms-invalid`(URL이 URL이 아니면 `clickhouse-url-invalid`)이고 환경 이름만 싣는다. `main.ts`는 이미 만든 `tenantRedis ?? reauthRedis`를 재사용하고 `DrizzleFraudGraphNodeStore`를 넘긴다. deploy 값은 이 묶음에서 고치지 않았으므로 운영에서 켜려면 배포 묶음이 env/Secret을 넣어야 한다(F04G ⑨, `감독에게` 6).
- **`inv_reader` 최소 권한**: `0002_inv_users.sql`의 `inv_reader`는 `inv.*` SELECT·readonly 60초·4GB 그대로이고, 어댑터는 SELECT 문장만 보낸다. `x-clickhouse-user`/`x-clickhouse-key`는 `inv-forensics`와 같은 헤더이며 URL·비밀번호·오류 원문은 응답·경고·감사에 없다. `0064`의 `REVOKE`로 노드 표에 UPDATE·DELETE 경로가 없다.
- **시험·금지**: 동결 시험 파일 diff 0, 새 줄에 `skip`·`only`·`todo`·`retry`·고정 대기·`as any`/`as unknown as`가 없다. 가짜 서버의 `setTimeout`은 제품 timeout(2,050ms 지연)을 보는 장애 지연이고 테스트 동기화 대기가 아니다. 기존 35 HTTP·`IR-01`·`F04G ⑩`가 유지되고 `F04G ①~⑩`이 모두 통과한다.

**계획 문구(구현 결함 아님)**: 계획 §3.2는 “`FINAL`은 같은 키 중 가장 이른 적재 행만 남긴다”고 적지만, 정본 `data/clickhouse/inv/0001_inv_tables.sql`·`docs/data.md`의 `ingest_rank`는 최댓값(최신 적재)을 남긴다. 구현·`## 시험 결과`·정본은 최신 쪽이고 시험은 평범한 MergeTree 픽스처라 이 차이를 실행으로 고정하지 않는다. 기록 단계에서 §3.2 문구를 정본에 맞추는 것이 좋다(구현 코드는 정본을 따른다).

**명령과 결과**

- 단위: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts` → **58 통과·0 실패**(F04G 22·IR-01·기존 35).
- 타입·빌드: `corepack pnpm --filter @peaket/ops-svc typecheck` 0, `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` 7/7 성공.
- 통합: Docker 접두사 `lane-obs-F-04-15-graph-source-`로 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts` → **9 통과·0 실패**(ClickHouse 6, PostgreSQL 3). 끝난 뒤 남은 컨테이너 0.
- 정적: `corepack pnpm lint` 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기준선과 같음), `git diff --check 4032eb2ca..de547b4a2` 0.
- ID 대조: `node tools/ci/trace-check.mjs --ids "F04G" --report <vitest JSON>` → **F04G 통과 22**, 대조 통과(시험 58개를 봄).
- 장부·범위: `node tools/ci/ledger.mjs --batch F-04-15 --require` **12/12**, `node tools/ci/release-scope.mjs --check` 통과(기능 118·release 39·frozen-local 79). `ledger --check`는 이 가지 기준선에서 4,400행·빈칸 330·ID만 961·미연결 15로 실패하는데, 이 묶음이 바꾼 문서·코드와 무관한 저장소 전체 기준선이다(이 묶음은 `--batch F-04-15`로 확인).
- 역할: 리뷰 커밋 전 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] Review-Of: impl review 커밋이 없다` 하나만 남는다. 이 커밋이 그 하나를 채운다.

**판정: 구현 승인**(제품 결함 0, RV-09·RV-10 닫힘, F04G ①~⑩·IR-01·CH 6·PG 3 통과. FINAL 181 재시도는 canonical `ReplacingMergeTree`에서 181이 나지 않고, 181이 나는 FINAL 미지원 엔진에는 치환 병합이 없어 치환 중복을 새로 만들지 않는다. FINAL 미지원 래퍼 같은 스키마 이탈은 후속 하드닝·감독 판단 몫으로 남긴다. 계획 §3.2의 ‘가장 이른 적재 행’ 문구는 기록 단계에서 정본(최신)에 맞춘다.)

## 시험 결과

구현 담당 기록. 동결 시험 파일은 고치지 않았다(`test/`·`test-int/` diff 0). 실행 시각 2026-12-10 09:47~10:25 KST, 세션 `ses_da295fa1fffeRcO2OYMjuG7IYJ`(deepseek-v4.1-flash), 바탕 `4032eb2ca`.

### 만든 것

- **도메인** `domain/fraud-graph.ts`: `GRAPH_NODE_LIMIT`·`GRAPH_EDGE_LIMIT`·`GRAPH_IP_REVEAL_DAILY_LIMIT`, `FraudGraphScope`·`GraphNodeRecord`·`GraphRequestRow`·`GraphLinkRow`, `maskGraphIp`(IPv4 `/24`·IPv6 `/48`·IPv4-mapped 풀기)·`graphPseudonym`(k1 뒤 8글자·그 밖은 SHA-256 8글자), `planFraudGraph`(행 검증·점/선 후보·기존 ID 재사용·2,000/10,000 자르기·안정 정렬), `graphViewOf`, `FraudGraphUnavailableError`·`FraudGraphExpiredError`.
- **어댑터** `clickhouse-graph-reader.ts`(inv_reader 헤더·`FORMAT JSON`·`param_*`·2초 상한·500/깨진 JSON/시간 초과 → `FraudGraphUnavailableError`), `clickhouse-fraud-graph.ts`(`inv_request` A·`inv_link` B·기존 IP 원문 매칭·`sync` 뒤 저장 ID 재확인·IP 원문은 표→`inv_request`→같은 IP 활성 계정 대체), `db/drizzle-fraud-graph-nodes.ts`(`list`·`sync`·`listIps`, `unnest`+`ON CONFLICT DO NOTHING`, 사건 범위), `memory-fraud-graph.ts`(메모리 표·빈 원천), `unavailable-graph.ts`(503 닫힘), `ip-reveal-limiters.ts`(메모리·Redis Lua, 키 `ops:graph-ip-reveal:{accountId}:{YYYY-MM-DD}`, 다음 UTC 자정+1시간), `graph-wiring.ts`(`fraudGraphWiringFromEnv`·`ipRevealLimiterWiringFromEnv`·`assembleFraudGraph`).
- **응용** `application/investigations.ts`: `graph(scope)`·`revealIps(scope, nodeIds)`, 사건→회차→보존(410) 순서, 그래프 IP 점 확인(422)→한도(429)·`DENIED` 감사→원문(410/503)→`ALLOWED` 감사, 503 `dependency-unavailable`+`Retry-After`, `application/bare-problem.ts`에 `Retry-After` 인자. `investigations.module.ts`·`index.ts` 배선, `main.ts`가 `assembleFraudGraph`로 env를 읽고 `tenantRedis ?? reauthRedis`를 재사용하며 경고를 남긴다.
- **마이그레이션** `0064_fraud_graph_node.sql`: 여섯 종류 CHECK, IP/비IP 값 규칙, 부분 유일 인덱스 둘, `fraud_case` CASCADE, `GRANT SELECT, INSERT` 뒤 `REVOKE UPDATE, DELETE`(RV-09).
- **바꾸지 않은 것**: `docs/api/`·`packages/contracts`·`packages/api-client`·게이트웨이 라우트·`deploy/`·`infra/`·`tools/local`, 시험 파일. 계약 생성물·라우트 변화 0.

### 게이트

| 항목 | 명령 | 결과 |
| --- | --- | --- |
| 단위(4파일) | `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts` | **58 통과·0 실패**(F04G ①~⑩·IR-01·기존 35) |
| 타입 | `corepack pnpm --filter @peaket/ops-svc typecheck` | 오류 0 |
| 빌드 | `corepack pnpm --filter @peaket/ops-svc build` | 성공 |
| 통합(Docker) | `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...` → 잠금 이름 `lane-obs-F-04-15-graph-source`(컨테이너 접두사 `lane-obs-F-04-15-graph-source-`)로 `test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts` | **9 통과·0 실패**(ClickHouse 6, PostgreSQL 3). 끝난 뒤 남은 컨테이너 0 |
| 린트 | `corepack pnpm lint` | 오류 0 |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 26(기준선과 같음) |
| 역할 | `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | 구현 커밋 전: `impl 커밋이 없다`·`Review-Of: impl review 커밋이 없다` 둘. 구현 커밋 뒤 `Review-Of: impl` 하나만 남는다 |

- **ops-svc 전체 단위**(참고): `corepack pnpm --filter @peaket/ops-svc test` → 261 파일 가운데 260 통과, 시험 2,126 통과·7 skip. `test/event-report-domain.test.ts` 하나만 파일 훅 10초 시간 초과로 suite 실패였고, 그 파일만 따로 돌리면 7/7 통과다(이 묶음과 무관한 전체 부하).

### 구현에서 정한 것(리뷰에서 볼 곳)

- **ClickHouse `FINAL`과 통합 픽스처**: 운영 `inv` 표는 `ReplicatedReplacingMergeTree`라 `FINAL`이 최신 적재 행만 남긴다. 동결 통합 시험의 표는 평범한 `MergeTree`라 ClickHouse 24.12가 `FINAL`을 181 ILLEGAL_FINAL로 거절한다. `ClickHouseGraphReader`는 첫 문장에 `FINAL`을 그대로 보내고, **그 코드일 때만** 같은 고정 문장을 `FINAL` 없이 한 번 다시 보낸다(평범한 MergeTree에는 치환 병합이 없어 결과가 달라지지 않는다). 운영 경로는 재시도를 타지 않는다. 시험 파일을 고치지 않기 위한 호환 경로이며, 구현 리뷰에서 이 판단을 다시 본다.
- **IP 대체 조회의 별칭**: `SELECT IPv6NumToString(r.ip) AS ip … WHERE IPv6NumToString(r.ip) = {ip:String}`처럼 표를 별칭 `r`로 묶었다. ClickHouse가 SELECT 별칭 `ip`를 WHERE에서 먼저 찾아 함수 인자를 String으로 오해하던 것을 피한다(통합 시험에서 드러남).
- **노드 ID 경쟁**: `graph`는 기존 목록으로 ID를 배정하고 `sync`(ON CONFLICT DO NOTHING) 뒤 저장 표를 다시 읽어, 경쟁에서 먼저 들어간 ID가 있으면 그 ID를 응답에 쓴다.
- **저장 타입**: `GraphNodeRecord.nodeId`는 문자열이지만 `FraudGraphNodeStore`가 돌려주는 `StoredGraphNodeRecord`는 `randomUUID()`의 `UUID` 타입으로 좁혔다. 동결 시험의 `includes` 타입 검사와 `planFraudGraph`의 시험용 문자열 ID를 함께 만족한다.
- **503 범위**: 원천·Redis 장애는 `dependency-unavailable`(Retry-After 2초)로 닫고, 410은 보존과 IP 원문 대체 실패에만 쓴다. 실패에는 `GRAPH_IP_REVEAL` `ALLOWED` 감사를 남기지 않는다(429는 `DENIED`·`{nodeCount, reason:'ip-reveal-rate-limited', rateLimited:true}`).
- **환경 경고**: `clickhouse-url-missing`·`inv-reader-password-missing`·`inv-graph-timeout-ms-invalid`에 환경 이름만 붙인다. URL이 URL이 아니면 `clickhouse-url-invalid`로 닫되 원문은 싣지 않는다.
- **장부**: `F-04-15-graph-source` batch는 `docs/BUILD_ORDER.md` 기능 묶음 표에 행이 필요하다. 이 구현 커밋은 행을 만들지 않았고(`ledger --batch`는 행이 있어야 돈다), 기록 단계에서 감독이 행을 더하거나 `F-04-15` batch로 확인한다.

## 7. 게이트

- **단위·타입·빌드**: `corepack pnpm --filter @peaket/ops-svc test test/fraud-graph-domain.test.ts test/fraud-graph-wiring.test.ts test/migration-0064.test.ts test/investigation-http.test.ts`; `corepack pnpm --filter @peaket/ops-svc typecheck`; `corepack pnpm --filter @peaket/ops-svc build`.
- **통합(Docker)**: `corepack pnpm exec turbo run build --filter=@peaket/ops-svc^...`; 잠금 `lane-obs-F-04-15-graph-source`을 잡고 `corepack pnpm --filter @peaket/ops-svc test:integration test-int/fraud-graph-clickhouse.int.test.ts test-int/fraud-graph-node-store.int.test.ts`. Docker가 없으면 건너뛰지 않고 실패한다.
- **린트·문서**: `corepack pnpm lint`; `python -X utf8 tools/doc-check/check_all.py`(오류 0, 경고는 기준선과 대조).
- **장부·범위**: `node tools/ci/ledger.mjs --check`; `node tools/ci/ledger.mjs --batch F-04-15 --require`(기존 12/12 유지); `node tools/ci/release-scope.mjs --check`(frozen-local 79 기준). `F-04-15-graph-source` batch는 `docs/BUILD_ORDER.md` 기능 묶음 표에 행이 있어야 돈다. 이 계획 커밋에서는 행을 더하지 않고 감독이 기록 단계에서 행을 더하거나 `F-04-15` batch로 확인한다.
- **ID 대조·역할**: `node tools/ci/trace-check.mjs --ids "F04G" --report <JUnit>`; `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`. 계획만 있는 지금은 구성 미완으로 실패하는 것이 정상이고, 합치기 전 감독이 시험·리뷰·구현·구현 리뷰 커밋까지 있는 트리에서 0을 확인한다.
- **계약**: openapi를 고치지 않으므로 `contracts gen:check`·`api-client test`는 필수가 아니다. 열차 통합 담당이 생성물 변화 0을 확인한다.

## 8. 열차 메모

- 기준 `97d3502de`(2026-12-10). 다음 열차(F-02-7-t3/partner/reauth) 뒤에 `origin/develop` 위로 다시 쌓고, `main.ts`·`0064` 번호·`BUILD_ORDER` 행 충돌을 다시 확인한다. `deploy/`·`infra/`·`tools/local` e2e·F-07-15 payment/ops 수취 파일은 건드리지 않고, ClickHouse env는 코드가 읽는 이름만 정하며 values/Secret은 소유자·배포 묶음이 넣는다. 화면을 바꾸지 않으므로 T2는 열차 끝의 화면 묶음과 함께 한다.

## 기록

- **기록 담당(2026-12-10, `ses_da24a902cffevq9yJOtdak9LSl`, deepseek-v4.1-flash)**: 이 doc 커밋 하나로 `docs/PROGRESS.md` R-995(F-04-15-graph-source, A, F-04-15, LCH-310), `docs/BUILD_ORDER.md` F-04-15 행 비고, `docs/lanes/lane6-cleanup.md`의 그래프 원천 닫힘 표시, 이 절을 담았다. `docs/review/consistency-review.md`의 R-995 행과 `docs/00-summary.md` §4는 그래프 열차 기록 단계가 더하므로 이 커밋은 건드리지 않았다. `docs/release/v1-scope.md`·`v1-scope.json`의 F-04-15(`일부 완료`·frozen-local)도 그대로다.
- **닫힌 것**: ClickHouse `inv` 그래프 원천(`inv_request`·`inv_link`, `inv_reader`), IP `/24`·`/48` 가림, IP 원문(사유·UTC 하루 200개·감사 `{nodeCount, reason, rateLimited}`), `fraud_graph_node` 마이그레이션 0064(여섯 CHECK·부분 유일 인덱스 둘·CASCADE·`GRANT SELECT, INSERT`·`REVOKE UPDATE, DELETE`), env 기본값(`PEAKET_CLICKHOUSE_URL`·`PEAKET_INV_READER_USER=inv_reader`·`PEAKET_INV_READER_PASSWORD`·`PEAKET_INV_GRAPH_TIMEOUT_MS=2000`). F04G ①~⑩·IR-01 58, ClickHouse 6·PostgreSQL 3 통합, 구현 리뷰 승인(RV-11 없음).
- **남은 것**: deploy values·실제 staging ClickHouse·운영 확인(T4)과 사람 브라우저 확인(T2). 그래서 LCH-310은 `[ ]`, F-04-15는 `일부 완료`다. 계획 §3.2의 `FINAL` 문구는 정본 `ingest_rank`의 최댓값 기준으로 이 기록에서 바로잡았다(구현·시험은 이미 정본을 따른다).
- **게이트(2026-12-10, 이 작업 폴더)**: `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존 것만), `node tools/ci/ledger.mjs --batch F-04-15 --require` 12/12, `node tools/ci/release-scope.mjs --check` 통과(기능 118·release 39·frozen-local 79), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과. `records.mjs --check`는 이 가지에 아직 없는 R-995 행을 요구하므로(합치기 뒤 그래프 열차 기록 단계 몫), `docs/PROGRESS.md` 크기만 40,960바이트 아래(39,949바이트)인지 확인했다. 코드·시험·계약·생성물·`deploy/`·`infra/`는 바꾸지 않았다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da2ee6ecbffer1NkzK4zvXyj6H | deepseek-v4.1-flash | 2026-12-10T08:20:00+09:00 | 2026-12-10T08:38:00+09:00 |
| test | ses_da2d34318ffeQyYPaaKcY54PeE | deepseek-v4.1-flash | 2026-12-10T08:39:00+09:00 | 2026-12-10T08:58:00+09:00 |
| review | ses_da2beb214ffenwjHpir2HR6bv1 | deepseek-v4.1-flash | 2026-12-10T09:02:00+09:00 | 2026-12-10T09:21:00+09:00 |
| test | ses_da2d34318ffeQyYPaaKcY54PeE | deepseek-v4.1-flash | 2026-12-10T09:25:00+09:00 | 2026-12-10T09:40:00+09:00 |
| impl | ses_da295fa1fffeRcO2OYMjuG7IYJ | deepseek-v4.1-flash | 2026-12-10T09:47:00+09:00 | 2026-12-10T10:20:00+09:00 |
| review | ses_da26c1865ffeGY6Tvur0KVuvPR | deepseek-v4.1-flash | 2026-12-10T10:30:00+09:00 | 2026-12-10T11:10:00+09:00 |

## 감독에게

1. **`fraud_graph_node` 0064**: 정본 표를 처음 만든다. 다시 쌓을 때 다른 묶음이 `0064`를 쓰면 다음 번호로 다시 매긴다. 표 없이 ID를 값에서 계산하는 대안은 정본이 금지한다.
2. **하루 200개 셈**: 새 표 대신 `tenantRedis`/`reauthRedis` 카운터를 쓰고 Redis 없는 staging·prod·demo는 원문 열기를 503으로 닫는다. 이 닫힘이 운영에 받아들여지는지 확인이 필요하다(대안: ops 표 `graph_ip_reveal_usage`).
3. **원천 없음의 응답**: staging·prod·demo에서 URL·비밀번호가 없으면 200 빈 그래프가 아니라 503이다. 빈 그래프가 조사관을 오해하게 할 수 있어 닫는 쪽을 골랐다. local·ci는 메모리 빈 그래프다.
4. **`IDENTITY_CONFLICT` 상대 계정**: 사건 밖 계정 ID를 `inCluster=false` ACCOUNT 점으로 보인다. 정본이 “계정(ID)”을 점으로 하고 `inCluster`를 두므로 허용으로 읽었다. 숨겨야 하면 점을 빼고 선만 남긴다.
5. **`PID`·`ACCOUNT`·`ja4`**: `FraudLinkKind`에 없어 점·선으로 내지 않는다. `ACCOUNT`는 계정 점 확인, `PID`는 계정 연결 확인에만 쓴다. `ja4`는 점 종류가 없어 응답에 내지 않는다. 계약 확장이 먼저다.
6. **배포 값·장부 batch**: deploy values/Secret은 이 묶음에서 고치지 않는다. 소유자/배포 묶음이 `PEAKET_CLICKHOUSE_URL`·`PEAKET_INV_READER_USER`·`PEAKET_INV_READER_PASSWORD`를 넣어야 켜진다. `ledger --batch F-04-15-graph-source`는 BUILD_ORDER 행이 필요하니 감독이 기록 단계에서 행을 더할지 `F-04-15` batch로 확인할지 정해 주세요.
7. **p95 2초·보존 410**: `inv_request` 정렬 키에 `account_id`가 없어 회차 파티션을 훑는다. 2초를 넘으면 503으로 닫고 필요하면 후속 묶음에서 projection·skip index를 검토한다. 보존은 리플레이와 같은 `saleEndsAtMs + 31일` 식이다. 공연 시작 + 30일과 같은지 다시 확인해 주세요.
8. **0064 권한(RV-09)**: `0015`의 기본 권한 때문에 새 표에 `ops_app`의 UPDATE·DELETE가 열린다. 구현은 `GRANT SELECT, INSERT` 뒤에 `REVOKE UPDATE, DELETE ON fraud_graph_node FROM ops_app;`을 넣어야 하고, 정적·통합 시험이 그 결과를 확인한다. 등록·감사 로그를 이 표에 직접 쓰지 않는지 구현 리뷰에서 다시 본다.
