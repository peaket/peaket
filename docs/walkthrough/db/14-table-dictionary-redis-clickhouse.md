# DB 설계 편 14: 표 사전 ② — Redis 키, ClickHouse 표, S3, 기기 안 저장소

- **문서 목적**: PEAKET 시스템의 비관계형 분산 저장소 전반(3개 독립 Redis 클러스터 키 77종, ClickHouse 메달리온 분석 테이블 24종 및 실시간/조사 테이블, S3 객체 토폴로지, 클라이언트 브라우저·PWA 로컬 스토리지)에 대한 포괄적 기술 참조 사전(Comprehensive Reference Dictionary & Catalog).
- **정본 아키텍처 매핑**: [docs/data.md](../../data.md) §1·§3·§6, [docs/features/analytics.md](../../features/analytics.md), [docs/streaming.md](../../streaming.md), [docs/features/forensic-replay.md](../../features/forensic-replay.md), [docs/frontend.md](../../frontend.md).
- **설계 불변 원칙**: 목적별 저장소 분리(대기열/좌석/세션 Redis 물리 클러스터 격리), 슬롯 태그(`{event:E}`) 기반 샤드 내 단일 원자적 Lua 트랜잭션 보장, 데이터 유실 SLA 등급(A/B/C) 분리 관리, 메달리온 아키텍처(Bronze/Silver/Gold) 및 ClickHouse 파티셔닝 전략 준수([ADR-0177](../../adr/0177-walkthrough-explain-in-interview.md)).
- **함께 읽기**: [DB 설계 편 12 '전체 지도'](12-whole-map.md)(먼저 읽는다), [DB 설계 편 8 'Redis 키 설계'](08-redis-keys.md), [DB 설계 편 10 '분석 저장소'](10-analytics-store.md), [DB 설계 편 13 '표 사전 ①'](13-table-dictionary-postgres.md)(PostgreSQL 표 전부).

## 1. 읽는 법

이 사전은 PostgreSQL 외곽에서 초고속 처리, 실시간 집계, 대용량 분석 및 단말 자율성을 담당하는 비관계형 저장소 전체를 체계적으로 풀이한다. 본 사전은 에세이형 서술을 지양하고 기술 카탈로그 고유의 명료한 테이블/키 단위 조회 구조를 유지한다.

- **Redis 3대 독립 클러스터**: 대기열(Queue), 좌석(Seat), 세션·캐시(Session/Cache) 클러스터로 물리 격리되어 있으며, 각 클러스터의 키 네임스페이스 패턴, 지원 자료형(STRING, ZSET, HASH, BITMAP, STREAM, PUB/SUB), TTL 정책, 그리고 해시 태그(`{event:E}`, `{pid}`, `{jti}`)의 비즈니스 목적을 상세히 설명한다.
- **ClickHouse 메달리온 아키텍처**: 원천 이벤트 수집 층(`bronze`), 가명 세션 층(`silver`, 90일), 2년 확정 집계 스타 스키마 층(`gold`/`archive`), 관제 실시간 층(`rt`), 봇 행동 신호 층(`trust`), 사후 부정 예매 조사 저장소(`inv`), 법정 시스템 접속기록 DB의 컬럼 의미와 정렬키/파티셔닝(`toYYYYMM`) 전략을 명시한다.
- **S3 및 CDN 객체 토폴로지**: CloudFront를 통한 공개 정적 자산(회차별 좌석맵, 장르별 랭킹), 격리 버킷, WORM Object Lock 기반 컴플라이언스/감사 버킷, 콜드 분석 아카이브의 수명주기를 제공한다.
- **브라우저 및 단말 로컬 저장소**: 오프라인 티켓 PWA 월렛의 IndexedDB(`peaket-wallet`), 게이트 검표 단말 Dexie DB(`peaket-scanner`, `peaket-scanner-queue`의 `chromeTransactionDurability: strict`), 구매 세션 HMAC WebCrypto 암호키의 보안 수명주기를 수록한다.

## 2. Redis 대기열 클러스터

**클러스터 아키텍처 및 비즈니스 목적**:
이 클러스터는 대기열 서비스 `queue-svc`와 입장 인원을 통제하는 `admission-ctrl`만 독점 사용하는 초고속 인메모리 저장소(AWS ElastiCache for Valkey)다. 샤드 3개 × 복제본 1개 구조로 물리적으로 분리되어, 티켓팅 정각의 폭발적인 대기열 진입 부하가 좌석 예매 및 결제 트래픽으로 번지는 것을 원천 차단한다.
- **메모리 보호 정책**: 메모리가 가득 차더라도 데이터를 임의 삭제하지 않고 쓰기 실패 오류를 반환하는 `noeviction` 정책을 강제한다.
- **해시 슬롯 태그 전략**:
  - 회차 슬롯 태그 `{event:E}`: 특정 회차의 순번 카운터(`seq`), 건너뛴 구간(`skipped`), 세대 키(`epoch`), 일정 사본(`cfg`), 이탈 비트맵(`removed`), 입장 슬롯(`slots`), 현재 호출 번호(`serving`), 묶음 셔플 상태(`batch_done`), 제어 상태(`ctl`), 입장 자리 매핑(`slot_of`), 입장 통계(`admits`) 등 단일 회차 단위로 원자적 Lua 스크립트 처리가 필요한 모든 키에 적용하여 동일 샤드 내 배치를 보장한다.
  - 사람/토큰 분산 키: 1인 1순번 키(`q:dup:{pid}:E`, `q:adm:{pid}:E`), 로비 결과(`q:lobby:{hash}`), 동시도착 묶음 결과(`q:batch:{hash}`) 등은 샤드 전체에 균등 분산(Scatter)하여 단일 회차 트래픽 폭증 시에도 특정 Redis 노드에 CPU 부하가 집중되지 않도록 분산한다.
- **고가용성 및 복구(RTO 30초)**: 비동기 복제 특성상 주 노드 장애 조치 시 수백 ms 이내의 마지막 쓰기 손실이 발생할 수 있으므로, 새 주 노드는 순번 카운터를 보수적으로 건너뛰고(`q:{event:E}:skipped`) 세대 번호를 갱신(`q:{event:E}:epoch`)하여 중복 번호 발급을 원천 차단한다. 설령 중복 줄서기가 발생하더라도 1인 예매 한도는 PostgreSQL `purchase_quota`가 최종 방어한다.

| 키 | 자료형 | 담는 것 | 왜 따로 두나 | 수명·지우는 때 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| `q:{event:E}:seq` | 문자열(`INCR`·`INCRBY`: 값을 1이나 n만큼 올리는 명령) | 그 회차의 대기 순번을 내주는 카운터 | 정렬 집합(원소마다 점수를 붙여 점수 순으로 두는 자료형)에 줄을 세우면 사람마다 순위를 물어 CDN(사용자 가까이에 파일을 복사해 두고 대신 응답하는 전송망)에 캐시할 수 없고 키 하나에 조회가 몰린다. 그래서 카운터와 빠진 번호 비트맵으로 바꿨다(ADR-0002) | 회차 키 공통 | queue-svc 진입 묶음 Lua(파드마다 2ms 모아 `INCRBY`, ADR-0179), admission-ctrl 리더(로비·묶음 몫 `INCRBY`), 장애 전환 작업 RB-05(건너뛰기) | data §3, ADR-0002, ADR-0176 결정 1, ADR-0179, 기술 검토 중간-030 |
| `q:{event:E}:skipped` | List(차례가 있는 목록) | 장애 전환 때 건너뛴 번호 구간. 줄마다 `{시작}:{끝}:{그때까지의 세대}` | 대기표 세대 번호가 이 목록의 줄 수 + 1이다. 대기 상태 파일은 이 구간을 빠진 번호로 세고 serving 전진은 건너뛰며, 입장 확정은 구간 안 번호라도 대기표 세대가 그 구간의 세대 이하이면 장애 전에 받은 진짜 대기자로 본다 | `q:dup`과 같다. 장애 전환마다 한 줄이라 보통 0~2줄 | RB-05 Lua(장애 전환을 알아챈 진입 파드가 바로 부른다. 카운터 전진과 같은 Lua), 대기 상태 파일 생성, 입장 확정 | data §3, queue-admission §3, 기술 검토 중간-030, ADR-0181 |
| `q:{event:E}:epoch` | Hash | 대기열 세대 키: `node`(이 회차 키를 쓴 주 노드의 표지 `{노드 ID}:{설정 세대}`, 단일 노드는 `standalone`), `chk`(진입이 마지막으로 설정 세대까지 견준 초. 같은 초 안에는 노드 ID만 본다) | 대기열 Redis는 비동기 복제라 장애 전환 뒤 카운터가 되돌아간다. 건너뛰기(RB-05) 전에 번호가 나가면 사라진 번호와 번호·세대가 같은 대기표가 생기므로, 번호를 내는 그 Lua 안에서 주 노드가 바뀐 것을 알아챈다. 설정 세대는 승격마다 커져 옛 주 노드가 다시 올라도 다르다. 좌석의 `s:{event:E}:epoch`와 같은 생각이다 | 순번 카운터와 같다(판매 종료 + 1일) | 일정 사본 읽기 Lua·진입 묶음 Lua(없으면 쓰고, 다르면 번호를 멈춘다), RB-05 Lua(건너뛴 뒤 지금 표지로 바꾼다) | data §3, ADR-0181, queue-admission §3 |
| `q:{event:E}:cfg` | Hash | 회차 일정·정렬 설정 사본: 오픈 시각, 공연 시작 시각, `lobbyShuffle`·`openBatch`, 묶음 구간 길이(기본값 2초), 판 번호 `rev` | 진입 경로가 공연 DB에 기대지 않게 대기열 Redis에 사본을 둔다. 쓰는 쪽은 `rev`가 지금 값보다 클 때만 바꾼다. 키가 없으면 그 회차 대기열이 열리지 않은 것이다(404 `queue-not-found`) | 판매 종료 + 1일(판매 종료 뒤 하루는 410 `sale-ended`를 주려고 남긴다) | 판매 승인이 쓰고 queue-svc가 읽어 파드 메모리에 1초간 캐시한다. admission-ctrl 리더도 같은 규칙으로 읽는다 | data §3, queue-admission §3 '첫 구현의 세부', ADR-0182 결정 2 |
| `q:dup:{pid}:E` | 문자열(`SET NX`: 키가 없을 때만 쓰기) | 1인 1순번 확인 값(로비 1인 1장 포함). 선점 값 `PENDING:{요청 ID}`를 순번 기록 때 `{번호}:{세대}:{요청 ID}`로 바꾼다 | 사람 태그로 흩어 한 샤드에 몰리지 않게 한다. 그 대가로 진입이 '선점 → 발급 → 기록' 세 단계라, 선점 값의 짧은 수명 덕에 파드(쿠버네티스에서 앱이 도는 가장 작은 단위)가 멈춰도 그 사람이 '이미 대기 중'에 갇히지 않는다 | 선점 10초, 기록 뒤 그 회차 판매 종료(`starts_at` - 24시간) TTL. 대기 취소·로비 참가 취소·만료 대기표의 410·입장 확정 때 지운다. 탈퇴 계정 키는 5일 이내 | queue-svc 로비 입장·진입 Lua | data §3, ADR-0062, ADR-0063 결정 11, ADR-0064, 기술 검토 중간-035·높음-18 |
| `q:lobby:{hash}` | 문자열 | 셔플 결과: 참가 토큰 해시 → 순번 | 최대 100만 건 수준이라 공연 태그 없이 토큰 해시로 샤드 전체에 흩는다 | 키 표에 없다. 셔플 결과는 판매 종료 뒤 TTL이다(docs/infra-handover.md §6.1). 최종 기준은 CDN에 올린 셔플 결과 파일이다(docs/infra.md §6) | admission-ctrl 리더(T=0 셔플 뒤 파이프라인 `SET`), queue-svc 입장 확정(Lua 전에 따로 읽는다) | data §3, queue-admission §2·§6 |
| `q:{event:E}:lobby_members` | Set(겹치지 않는 원소 모음) | 로비 참가자 목록(참가 토큰 해시) | T=0에 리더가 목록을 고정해 셔플 전 배열과 머클 루트(목록 전체를 해시 하나로 요약해 바꾸면 드러나게 하는 값)를 만든다. 셔플 결과를 담는 `q:lobby:{hash}`와 다른 키다 | `q:dup`과 같다. 판매 종료 정비 잡이 `UNLINK`(주 스레드를 막지 않는 지우기)로 먼저 지우고 TTL은 안전망이다 | queue-svc(입장 `SADD`, 취소 `SREM`), 리더(`SSCAN … COUNT 1000`으로 나눠 읽고 중복을 지운다) | data §3, ADR-0060·0073·0086 |
| `q:{event:E}:removed` | 비트맵(번호 하나를 1비트로 적은 값, 125KB) | 이탈하거나 취소해 빠진 번호 | 순번은 `INCR`로만 주고 빠진 사람은 비트로 표시해 100만 번호를 125KB에 담는다(ADR-0002). 추가 검증을 통과해 돌아온 번호도 비트를 끄지 않는다(예외는 `q:{event:E}:verify`) | 회차 키 공통 | queue-svc(취소·이탈·1인 1순번 위반), 리더(닫은 도착 칸의 남은 번호), 백그라운드 워커(1초마다 훑어 CDN 구간 파일을 만든다) | data §3, ADR-0002·0062·0137 |
| `q:{event:E}:slots` | Sorted Set(점수 = 만료 시각) | 예매 단계로 들어간 사람의 입장 자리 | admission-ctrl 루프가 지금 쓰는 자리 수(`ZCOUNT`)를 세어 동시 입장 목표 안의 빈자리를 계산한다 | 처음 5분. 구매 세션 시작 사건을 받으면 최대 체류 시한으로 늘리고, 종료 사건을 받으면 바로 지운다. 지난 자리는 `ZREMRANGEBYSCORE`로 한꺼번에 정리한다 | queue-svc 입장 확정(`ZADD`)과 구매 세션 사건 처리, admission-ctrl 루프 | data §3, queue-admission §5·§6 |
| `q:{event:E}:admitted` | 카운터 | 예매 단계로 통과한 누적·실시간 인원 | — | 회차 키 공통 | queue-svc 입장 확정(`INCR`) | data §3, queue-admission §6 |
| `q:{event:E}:serving` | 문자열 | 지금 입장 번호(serving: 이 번호까지 차례가 왔다는 값) | 리더 하나만, 리더 세대를 확인하는 Lua로 앞으로 옮긴다 | 회차 키 공통 | admission-ctrl 리더(쓰기), 입장 확정·대기 상태 파일 생성(읽기) | data §3, ADR-0056 |
| `q:{event:E}:serving_log` | 정렬 집합(점수 = 그 1초 칸의 마지막 serving, 멤버 = 칸 시각(초)) | serving이 어떤 번호를 언제 넘었는지 | 내 번호 이상인 첫 기록으로 차례가 온 시각(정밀도 1초)을 찾아 15분 판정과 사람별 대기 기록(`QueueEntryRecord`)에 쓴다. 온세일(판매가 열리는 시각 앞뒤로 접속이 몰리는 기간) 첫 1시간에 많아야 3,600개다 | 판매 종료 + 1일 TTL | 리더(serving을 올리는 Lua에서 `ZADD`), 입장 확정 Lua(`ZRANGE … BYSCORE LIMIT 0 1`) | data §3, queue-admission §5·§6, 기술 검토 중간-029 |
| `q:{event:E}:calls` | 정렬 집합(점수 = 그 전진의 마지막 번호) | serving 전진 기록(전진 시각 ms와 그 전진에서 부른 유효 번호 수) | 루프가 '오는 중' 인원과 입장 비율을 계산한다. 60초보다 오래된 기록은 지워 최대 약 300개다 | `q:dup`과 같다 | 리더(전진 Lua), 입장 확정 Lua(내 번호가 든 전진 찾기) | data §3, ADR-0104 |
| `q:{event:E}:call_req` | Hash(한 키 안에 필드·값을 여럿 두는 자료형) | 전진마다 처음 온 입장 확정 요청 수(필드 = 전진, 값 = 처음 요청한 번호 수) | 바로 ADMITTED가 되었거나 처음 `SOON`을 받은 때 한 번만 세어, `calls`와 짝지어 전진마다 실제로 온 번호 수를 본다 | `calls`와 함께 지운다 | 입장 확정 Lua | data §3, ADR-0104 |
| `q:{event:E}:soon`, `q:{event:E}:soon_at` | 정렬 집합 둘(점수 = 순번 / 마지막 시도 시각) | 곧 입장 대기열: 자리가 없어 `SOON`을 받은 대기표·참가 토큰의 해시 | '빈자리 수 > `soon`에서 내 번호보다 작은 번호의 수'일 때만 자리를 줘 앞 번호부터 들어가게 한다. `SOON`이 드물어 작다 | `q:dup`과 같다. 안내한 다시 시도 시각 + 3초 동안 다시 오지 않은 항목은 리더가 `soon_at`으로 찾아 뺀다 | 입장 확정 Lua, 리더 | data §3, ADR-0104 |
| `q:{event:E}:leader` | 문자열 | 리더 세대(펜싱 토큰: 늦게 온 옛 리더의 쓰기를 거절하게 하는, 계속 커지는 번호) | Lease(정해진 시간만 유효한 리더 권한. 갱신하지 않으면 다른 쪽이 가져간다)는 한 순간에 리더 하나를 보장하지 않는다. 그래서 리더가 쓸 때마다 같은 Lua에서 세대를 비교해 낮은 세대를 `FENCED`로 거절한다 | 회차 키 공통 | admission-ctrl 리더(Lease를 얻을 때 올린 `leaseTransitions`의 최댓값) | data §3, ADR-0056, queue-admission §5 |
| `q:{event:E}:ctl` | Hash | 리더 상태: 동시 입장 목표와 수동 고정 만료, 입장 일시정지와 만료, 판매 일시정지(명령 3, 만료 없음), 판매 중지 `suspended`, 대체 결제사 전환과 판 번호, AIMD(정상이면 조금씩 늘리고 나빠지면 크게 줄이는 조절)의 현재 목표, 제어 입력 없음 상태와 시작 시각 | 명령을 여기 기록한 뒤 ack(명령을 받아 처리했다고 돌려주는 답)하므로 리더가 바뀌어도 새 리더가 이 값으로 이어 간다. `paused`·`suspended` 가운데 하나라도 참이면 serving 전진을 멈춘다 | 회차 키 공통 | admission-ctrl 리더 | data §3, ADR-0056·0062·0069·0123, ADR-0143 결정 1 |
| `q:{event:E}:batch_done` | Hash | 카운터 전진 표시: 로비 목록 고정(필드 `lobby`)과 묶음 닫힘(필드 `{batchNo}`). 값은 그 몫의 첫 번호·크기·세대(`{첫 번호}:{크기}:{세대}`). 같은 키에 게시 시각 `pub:`, 참가자 머클 루트 `root:`, 게시 전 복제 확인 `wait:`, 결과를 잃은 참가자를 본 진입의 다시 쓰기 요청 `repair:`도 둔다 | 표시를 `HSETNX`로 남기는 일과 카운터 전진을 같은 Lua에서 해 몫마다 한 번만 전진한다. 그래서 리더가 늦거나 멈춰도 오픈 뒤 첫 번호가 로비·묶음 몫보다 앞서지 않는다 | 회차 키 공통. 장애 전환으로 사라지면 되살리지 않는다. RB-05가 그 인원까지 건너뛴 뒤 다음 진입이나 리더가 새 카운터 위에서 다시 닫는다(ADR-0181 결정 5) | 리더, queue-svc 진입 묶음 Lua(필요한 표시를 본 뒤에만 `INCRBY`) | data §3, ADR-0056, 기술 검토 중간-028, ADR-0181·0182 |
| `q:{event:E}:batch_members:{batchNo}` | Set | 동시 도착 묶음: 오픈 직후 N초(2초) 안에 들어온 묶음 대상 진입(사전 검증 토큰 해시) | 몰린 진입을 `INCR` 대신 `SADD`로 모아 묶음 셔플한다. 오픈 순간 밀리초 속도 경쟁에서 빠른 매크로가 유리하지 않게 하는 대책이다(ADR-0041) | `q:dup`과 같다. 판매 종료 정비 잡이 `UNLINK`로 먼저 지운다 | queue-svc 진입, 리더(묶음 셔플·머클 루트) | data §3, ADR-0041·0073·0086 |
| `q:batch:{hash}` | 문자열 | 동시 도착 묶음 결과: 사전 검증 토큰 해시 → `{번호}:{세대}` | 결과 뒤 같은 진입 요청 ID로 다시 온 진입이 이 값을 먼저 보고 대기표를 준다. 게시 표시보다 먼저 쓰므로 있으면 그 번호다. 사람마다의 키라 회차 태그 없이 샤드 전체에 흩는다(`q:lobby:{hash}`와 같다) | 판매 종료. 장애 전환으로 잃으면 진입이 다시 쓰기를 청한다(`batch_done`의 `repair:`) | admission-ctrl 게시(쓰기), queue-svc 진입(읽기) | data §3, queue-admission §3 '묶음의 첫 구현', ADR-0182 결정 7 |
| `q:{admission}:leader`, `q:{admission}:ctl` | 문자열, Hash | 회차와 무관한 리더 세대와 상태(자동 제어 긴급 정지, 전체 범위 판매 일시정지) | 전체 범위 명령을 회차 키와 같은 방식(세대 비교, 기록 뒤 ack)으로 다룬다 | TTL을 두지 않는다(회차와 무관한 키, data §3 메모리 규칙) | admission-ctrl 리더 | data §3, ADR-0056·0062, ADR-0109 결정 5 |
| `q:{admission}:events` | Sorted Set(점수 = 회차 키 수명, 곧 공연 시작 시각) | 진행 중인 회차 목록(admission-ctrl 리더가 돌볼 회차) | 리더가 Redis를 훑어 회차를 찾으면 모든 노드를 훑어야 하고, 공연 DB에서 읽으면 대기열 경로가 공연 DB에 기대게 된다 | 리더가 점수가 지난 회차를 지운다 | queue-svc가 일정 사본을 읽을 때(파드마다 1초에 한 번) 기다리지 않고 `ZADD GT`로 넣는다(넣기에 실패해도 진입을 막지 않는다). 판매 승인 서비스가 생기면 그쪽이 넣는다. 리더가 읽는다 | data §3, ADR-0182 결정 2 |
| `q:{event:E}:notice` | Hash | 대기 화면에 싣는 제어 상태: 판매 상태, `suspended`, 대기실 공지 템플릿과 표시 범위, 판 번호, 명령 ID, 회차 판매 상태 `saleState`(ON_SALE·ALL_HELD·SOLD_OUT·ENDED), 매진 때의 마지막 발급 번호 `soldOutLastSeq`. 전체 범위는 `q:{event:PLATFORM}:notice` | queue-svc의 ack는 곧 이 키에 판이 선 것이다. 대기 상태 파일 생성 작업이 1초마다 두 키를 함께 읽어 하나라도 멈춤이면 `PAUSED`로 쓴다 | 판매 종료 + 1일 TTL | queue-svc 파드(제어 gRPC를 받아 판 번호가 지금보다 클 때만), 대기 상태 파일 생성 작업 | data §3, ADR-0103·0122·0123 |
| `q:adm:{pid}:E` | 문자열(Lua 확인·기록) | 입장한 대기표(로비 진입자는 참가 토큰)의 해시 | 장애 전환으로 선점 키 `q:dup`이 복제되기 전에 사라지면 같은 사람이 대기표를 두 장 받을 수 있어, 입장 확정 때 1인 1순번을 다시 본다(ADR-0056, queue-admission §6). 다른 대기표면 409 `DUPLICATE_ADMISSION`이고 그 번호는 빠진 번호가 된다(POL-002) | 판매 종료 TTL(입장 뒤 판매가 끝날 때까지 다시 줄 서기를 막는다). 탈퇴 계정은 5일 이내 | queue-svc 입장 확정 Lua, 진입 Lua(있으면 409 `ALREADY_ADMITTED`) | data §3, ADR-0056·0063·0064, 기술 검토 높음-18 |
| `q:arr:{reqId}:E` | 문자열(`SET NX`) | 도착 시각 쿠키 `__Host-peaket_arr`에 담긴 CloudFront(AWS의 CDN) 요청 ID | 진입이 Degraded(큰 장애 때 미리 정한 범위로 기능을 줄여 버티는 운영 모드)일 때 같은 쿠키를 한 번만 받는다. 키가 이미 있으면 쿠키를 무시하고 일반 진입으로 처리한다 | 쿠키 수명과 같은 10분 TTL | queue-svc 진입(쿠키의 MAC(위조를 막는 서명값)·회차·시각·sid를 확인한 뒤) | data §3, ADR-0053 결정 2, ADR-0073 |
| `q:{event:E}:arr_slots` | Hash | 진입 Degraded의 도착 시각 칸(100ms)마다 미리 뗀 번호 구간: `next`, 칸마다 `{k}:base`·`{k}:size`·`{k}:used`, `closed_upto` | 칸 순서대로 구간을 떼어 늦게 뗀 칸도 앞 칸보다 앞 번호가 되지 않게 한다. 구간이 찼거나 칸이 닫혔으면 카운터 끝의 `INCR`로 준다 | `q:dup`과 같다. 리더가 1초마다 칸 끝 + 10초가 지난 칸을 닫고 쓰지 않은 번호를 빠진 번호 비트맵에 켠다 | queue-svc 진입 Lua, 리더 | data §3, queue-admission §9, 기술 검토 중간-031 |
| `q:{event:E}:verify` | Hash | 추가 검증으로 격리한 기록: 대기표(로비면 참가 토큰) 해시 → `VERIFYING`·`PASSED`·`BLOCKED`, 시각, 격리 때 보인 사유 범주 | 추가 검증을 통과한 번호도 빠진 번호 비트를 끄지 않으므로, 입장 확정이 `PASSED`를 보고 예외로 받는다. `VERIFYING`의 시각은 본인확인 재통과 확인의 기준이다 | `q:dup`과 같다. 복귀한 대기표가 대기를 취소하거나 1인 1순번을 어기면 지운다 | queue-svc(실시간 판정 격리, 대기 중 재평가의 `IsolateWaiting`), 입장 확정 | data §3, ADR-0062, bot-defense §12 |
| `q:appeal:{pid}:E` | Hash | 봇 판정 이의 제기의 임시 보관: 이의 ID, 계정 ID, 대기표 해시, 사유 범주, 이의 글(NFC 정규화 뒤 0~1,000자), 처리함 건 `eventKey`, 접수 시각, 반영한 건 ID·판 번호. 같은 처리에서 색인 `q:appealid:{appealId}`(문자열, 값 = 회차 ID와 pid)도 함께 쓴다 | queue-svc는 DB가 없어, ops-svc가 ops DB `verification_case`로 옮길 때까지 이의 글을 여기 둔다. 한 대기 참여에 한 번이라 `HSETNX`로 처음 것만 둔다 | 판매 종료 + 7일. 옮기기 전에 키를 잃으면 건만 남고 이의 글은 없어진다(남는 한계) | queue-svc(접수 뒤 `support.cases-requested` 발행), ops-svc(queue.proto `VerificationAppealService`로 읽고 결과 반영) | data §3, bot-defense §12 |
| `q:prio:{account}:E` | Hash | 우선 구매 권리의 대기열 사본: 권리 ID, 만료 시각, 상태(OFFERED·WITHDRAWN), 판 번호 | 부정 예매 이의가 인정된 사람이 대기 번호 없이 새 여정 ID와 입장 토큰(클레임 `prio`)을 받게 한다. 입장 자리 수에는 세지 않고, 한 번만 사게 하는 것은 purchase-svc의 `priority_grant.status`다 | 권리 만료와 같다 | queue-svc(ops-svc `SetPriorityGrant`, 판 번호가 클 때만), 입장 확정 | data §3, ADR-0171 |
| `q:rst:{account}` | Hash | 예매 제한의 대기열 사본: 상태(ACTIVE·LIFTED), 끝 시각, 제한 ID, 판 번호 | 원본은 ops DB `booking_restriction`이다. 입장 확정이 Lua 전에 따로 읽어 ACTIVE이고 끝 시각 전이면 403 `booking-restricted`로 거절한다. 키가 없으면 제한이 없는 것으로 본다 | ACTIVE면 끝 시각 + 1일(끝이 없으면 30일), LIFTED면 30일. 잃어도 ops-svc 작업 워커가 10분마다 ACTIVE 제한을 다시 보낸다 | queue-svc(`SetBookingRestriction`, 판 번호가 클 때만), 입장 확정 | data §3, open-items 75번, queue-admission §6 |
| `q:{event:E}:elig:{listKey}` | Set | 판매 자격 명단의 대기열 사본(사람 식별자) | 명단이 걸린 판매 단계에서 로비·진입 때 명단에 없는 사람을 대기열에 넣지 않는다. 입장 확정 때는 그 사람의 명단 키를 입장 토큰에 싣는다 | 판매 기간 끝 + 1일 TTL | queue-svc(로비·진입 확인). 사본을 쓰는 쪽은 정본에 없음(열린 일 102번) | data §3, ADR-0062, queue-admission §3 |
| `q:{event:E}:slot_of` | Hash | 대기표(로비 진입자는 참가 토큰) 해시 → 그 대기표가 받은 입장 자리 jti 및 발급 시각 매핑 | 입장 확정 Lua가 자리를 잡을 때 쓰고, 네트워크 장애로 응답을 잃은 재시도나 동시 요청이 오더라도 자리가 유효기간 내이면 동일한 jti를 반환하여 중복 진입을 방지하고 첫 사용 기한(5분)을 유지한다 | 회차 판매 종료 + 1일 TTL | queue-svc 입장 확정 Lua, admission-ctrl 리더 | data §3, ADR-0183, ADR-0214 |
| `q:{event:E}:req` | 비트맵 | 입장 확정을 처음 요청한 순번 번호(비트 n = 순번 n) 추적 비트맵 | 입장 확정 Lua가 `SETBIT`이 0을 반환할 때만 `call_req` 카운터를 증가시켜, 자리가 부족해 `SOON` 상태로 대기하다가 재진입한 사용자가 통계 카운터를 중복 집계하지 않도록 필터링한다 | 회차 판매 종료 TTL | queue-svc 입장 확정 Lua | data §3, ADR-0183 |
| `q:{event:E}:admits` | Hash | 최근 16초간의 초당 입장 속도를 기록하는 원형 링 버퍼(Circular Buffer, 필드 = 초 % 16, 값 = `{초}:{입장 수}`) | 입장 확정 Lua가 ADMITTED 상태 전이 시 해당 초 칸을 올리고, `SOON` 대기자에게 다음 재시도 주기(`retryAfterSeconds`)를 동적으로 산출할 때 최근 10초간의 실제 입장 속도를 합산하여 계산한다. 16개 고정 필드로 메모리 크기가 일정하다 | 회차 판매 종료 + 1일 TTL | queue-svc 입장 확정 Lua | data §3, ADR-0183 |
| `q:{held:<토픽>}:keys` | Sorted Set·Hash 복합 (`keys`·`p:<파티션>`·`all`·`r:<파티션>:<오프셋>`·`v:<파티션>:<오프셋>`·`e:<eventKey>`) | DB가 없는 queue-svc의 Kafka 소비자가 장애/오류로 처리하지 못한 사건을 보류(Hold)하는 Redis 기반 보류 저장소 | PostgreSQL의 `held_event` 표를 대신하여 토픽별로 한 슬롯에 모아 둔다. 실패한 비즈니스 키를 보류하고 동일 키의 후속 사건 처리를 차단하여 인과적 순서를 보장하며, 운영자가 재처리할 때까지 보존한다 | 재처리 완료 시까지 영구 보존(단, 탈퇴 사건 값 `v:`는 5~7일) | queue-svc Kafka 소비자, 재처리 런북 Job | data §3, ADR-0142, ADR-0214 |
| `q:{wdr}:due` | Sorted Set·Hash 복합 (`due`·`leased`·`all`·`n`·`v:<eventKey>`) | 회원 탈퇴 유예기간(`withdrawnAt` + 15분)을 대기하는 탈퇴 사건의 지연 작업 큐 | 단일 슬롯에서 탈퇴 사건을 관리한다. queue-svc 컨슈머가 아직 도래하지 않은 탈퇴 사건을 `due`에 점수(처리 예정 시각)로 적재하고, 파드 워커 루프가 기한이 된 사건을 임대(`leased`)하여 대기열 Redis 상의 해당 pid 관련 모든 키(`q:dup`, `q:adm` 등)를 완전 파기한다 | `purgeBy` 시각(최대 5일)까지 유지 | queue-svc 탈퇴 처리 워커 루프 | data §3, ADR-0214 |

헷갈리기 쉬운 것:

- **`q:dup:{pid}:E`와 `q:adm:{pid}:E`**: 둘 다 사람 태그라 같은 슬롯이다. `q:dup`은 줄을 서는 동안 두 번째 번호를 막고 입장 확정 때 지워진다. 그 뒤로는 `q:adm`이 판매 종료까지 다시 줄 서기를 막는다.
- **`q:lobby:{hash}`와 `q:{event:E}:lobby_members`**: 앞의 것은 셔플 결과(토큰 해시 → 순번)라 샤드 전체에 흩는다. 뒤의 것은 셔플 전 참가자 목록이라 회차 슬롯에 모은다.
- **`q:{event:E}:ctl`과 `q:{event:E}:notice`**: `ctl`은 admission-ctrl 리더가 serving 전진을 정하는 상태이고, `notice`는 queue-svc가 대기 화면에 싣는 상태다. 판매 일시정지와 판매 중지는 둘에 따로 적힌다.

## 3. Redis 좌석 클러스터

**클러스터 아키텍처 및 비즈니스 목적**:
이 클러스터는 주문 및 좌석 재고를 담당하는 `purchase-svc` 전용 인메모리 저장소다. 실시간 웹소켓 관제 입구인 `realtime-gw`는 구역별 변경사항 채널(`s:{event:E}:sec:{section}`)을 샤드 Pub/Sub(`SPUBLISH`)으로 구독만 수행한다.
- **메모리 보호 정책**: `noeviction` 정책을 따르며, 키별 명시적 TTL을 엄격히 적용한다.
- **해시 슬롯 태그 전략**:
  - 회차 슬롯 태그 `{event:E}`: 회차 좌석 비트맵(`bitmap`), 자동 배정 후보 및 커서(`auto`), 좌석별 홀드 상세(`hold:{seat}`), 만료 색인(`expiry`), 주문 연결 홀드(`ordered`), 정지된 홀드(`paused`), 판매 제어 사본(`ctl`), 1인 한도 카운터(`quota:{account}`), 우선구매 만료(`prio`), 최근 해제 좌석(`rel:{account}`), 홀드 멱등키(`idem`), 펜싱 카운터(`fence`), 만료 스위퍼 임대(`sweep`), 실패 마커(`failed`), 변경 델타 스트림(`stream`), 구역 일련번호(`secver`), 회차 세대(`epoch`)를 동일 샤드에 배치하여 **단일 원자적 Lua 트랜잭션**으로 좌석 선점, 한도 차감, 제어 확인, 멱등성 검증을 1 RTT 내에 처리한다.
  - 세션 슬롯 태그 `{jti}`: 구매 세션 메타데이터(`s:session:{jti}`) 및 입장 토큰 1회성 소모 표지(`s:jti:{jti}`)를 동일 샤드에 모아 토큰 재사용을 원자적으로 차단한다.
- **오버셀 최종 방어선**: 비동기 복제에 따른 장애 조치로 수백 ms 이내의 마지막 홀드가 유실되더라도, PostgreSQL `seat_sale`의 부분 유니크 인덱스가 동일 좌석의 중복 판매를 원천 차단한다.

| 키 | 자료형 | 담는 것 | 왜 따로 두나 | 수명·지우는 때 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| `s:{event:E}:bitmap` | 비트맵(6.25KB) | 공연장 좌석마다 한 비트로 줄인 홀드 상태 | Lua가 여러 좌석의 홀드 여부를 한 번 왕복 안에 원자적으로 검사하고 설정한다 | 키 수명은 정본에 없음(열린 일 103번). 클러스터가 통째로 비면 `seat_sale`과 홀드 원장으로 다시 만든다(RB-06) | purchase-svc 홀드·해제·만료·판매 반영 Lua, 좌석 스냅샷 | data §3, ADR-0014·0121, docs/infra.md §6 |
| `s:{event:E}:auto:{tier}:{n}`, `s:{event:E}:auto_cur`, `s:{event:E}:auto_back:{tier}` | 문자열(후보의 첫 좌석 인덱스를 고정 길이로 이은 값), Hash(등급·매수별 커서), 정렬 집합(돌아온 좌석, 점수 = 선호 순위) | 좌석 자동 배정 공연의 연석 후보 목록(등급·매수 1~4마다 선호 순서)과 찾기 상태 | 자동 배정 Lua가 비트맵과 같은 슬롯에서 커서부터 후보를 한 번에 32개까지 보고, 빈 블록을 찾으면 그 자리에서 홀드한다. 커서는 빨리 찾기 위한 표시이고 맞는지는 비트가 지킨다 | 판매 종료 + 1일 TTL. 5만 석이면 1MB 이하 | purchase-svc(판매를 열 때 만들고 자동 배정 Lua가 쓴다. 풀린 좌석은 `auto_back`에 넣는다) | data §3, seat-hold §3, 기술 검토 중간-034 |
| `s:{event:E}:hold:{seat}` | Hash | 좌석별 홀드 상세: 소유자, holdId, 펜싱 토큰, 만료 시각, 주문 생성 시각, 구매 세션의 최대 체류 시각, 정지 때 남은 시간 | 누가 잡았는지와 펜싱 토큰을 확인한다. 해제·연장 Lua는 holdId와 소유 계정이 요청과 같을 때만 바꾸고, 남의 holdId와 없는 holdId는 같은 404다 | 홀드 TTL 7분(1회 연장)이 지나면 만료 작업이 회수한다. 키 자체의 TTL은 정본에 없음(열린 일 103번) | purchase-svc 홀드(holdId는 Lua 전에 만든다)·해제·연장·만료 Lua | data §3, ADR-0085, seat-hold §3·§5 |
| `s:{event:E}:expiry` | Sorted Set | 홀드 만료 시각 인덱스 | purchase-svc 안의 타이머 워커가 이 인덱스를 정해진 간격으로 다시 보는 폴링으로 만료 좌석을 찾아 원자적으로 회수한다(작업 큐 BullMQ는 쓰지 않는다). 새 결제 일시 정지 중인 회차의 주문 뒤 홀드는 `paused`로 옮겨 앞줄에 남지 않는다 | 정본에 없음(열린 일 103번) | purchase-svc 홀드 Lua, 만료 작업 | data §3, ADR-0085, seat-hold §5, 기술 검토 중간-041 |
| `s:{event:E}:ordered` | Sorted Set(점수 = 주문 생성 시각) | 주문을 만들고 결제 접수 전인 홀드 | 새 결제 일시 정지가 시작되면 만료 작업이 주문 생성 시각 순으로 200개씩 읽어 정지 대상을 찾는다. 큰 집합을 Lua 하나로 훑지 않으려는 것이다(ADR-0086 결정 9) | `s:{event:E}:stream`과 같다 | 주문 생성 Lua가 넣고, 결제 접수·해제·만료·회수 Lua가 뺀다 | data §3, 기술 검토 중간-041 |
| `s:{event:E}:paused` | Sorted Set(점수 = 그 구매 세션의 최대 체류 시각) | 새 결제 일시 정지로 남은 시간을 멈춘 홀드 | 정지 동안 만료 작업은 최대 체류 시각에 닿은 홀드만 회수한다. 다시 열리면 '지금 + 남은 시간'(최대 체류 시각을 넘지 않는다)으로 되돌린다 | `s:{event:E}:stream`과 같다. 다시 열리거나 일시 정지 답이 10초 넘게 없으면 200개씩 `expiry`로 되돌린다 | purchase-svc 만료 작업 | data §3, ADR-0085, 기술 검토 중간-041 |
| `s:{event:E}:ctl` | Hash | 그 회차에 걸린 판매 일시정지(명령 3) 사본: 회차 범위·전체 범위 각각의 정지 여부·판 번호·명령 ID, 판매 중지 `suspended`(회차 범위만) | 원본은 purchase DB `sale_control`이다. 홀드 Lua가 비트맵과 같은 샤드에서 함께 읽어 하나라도 정지면 423 Locked로 거절한다. 좌석 Redis 장애 전환 중에는 파드 메모리 상태로 확인한다 | 키 수명은 정본에 없음(열린 일 103번). purchase-svc가 2초마다 원본대로 다시 써서, 지워지거나 장애 조치로 잃어도 다시 선다(C-T50) | purchase-svc(판 번호가 클 때만 쓰기), 홀드 Lua | data §3, ADR-0103·0123 |
| `s:ctl:events` | Set | 좌석 비트맵이 있는 회차 목록 | 전체 범위 정지를 그 회차들의 `s:{event:E}:ctl`에 쓰려고 둔다. 비트맵을 처음 만들 때 목록에 먼저 넣고 `sale_control`을 읽으며, 전체 정지는 `sale_control`을 먼저 쓰고 목록을 돈다. 그래서 둘이 함께 일어나도 어느 한쪽이 정지를 본다 | TTL을 두지 않는다. 판매 종료 정비 잡이 그 회차를 뺀다 | purchase-svc | data §3, ADR-0103, ADR-0109 결정 5 |
| `s:{event:E}:quota:{account}` | 문자열 | 계정별 실시간 좌석 보유 수 | 1인 한도를 좌석 비트맵과 같은 샤드, 같은 Lua에서 원자적으로 차감한다. 마지막 한도는 PostgreSQL `purchase_quota`가 지킨다 | 정본에 없음(열린 일 103번) | purchase-svc 홀드·해제·만료 Lua | data §3, seat-hold §4, POL-011, docs/infra.md §6 |
| `s:{event:E}:prio` | Sorted Set(멤버 = 좌석 색인, 점수 = 만료 시각 ms) | 우선 구매 보류의 만료 인덱스. 홀드 Hash는 일반 홀드와 같은 키에 `kind` PRIORITY·권리 ID·소유 계정을 적는다 | 우선 구매 보류는 7분 만료 인덱스가 아니라 권리 만료로 풀어야 해 따로 둔다 | 권리 만료(48시간과 입장 시작 가운데 이른 때). 만료 작업이 1분마다 지난 것을 푼다(방금 놓은 좌석 키에는 넣지 않는다) | purchase-svc 우선 구매 Lua(비트·Hash·이 집합을 한 번에), 만료 작업 | data §3, ADR-0171, seat-hold §5 |
| `s:{event:E}:rel:{account}` | Sorted Set(멤버 = 좌석 색인, 점수 = 다시 잡을 수 있는 시각 ms) | 그 계정이 방금 놓은 좌석(직접 해제·만료·자동 배정 반납) | 풀자마자 같은 좌석을 다시 잡아 홀드 시간(7분, 연장 3분)이 아니라 구매 세션 최대 체류(45분)까지 붙잡는 일을 막는다. 홀드 Lua는 409 `seat-recently-released`, 자동 배정은 그 계정에게만 그 좌석을 건너뛴다 | 마지막으로 넣은 때부터 30초(점수는 Lua 안의 Redis `TIME` + 30초) | 해제·만료 Lua(비트를 끄는 같은 원자 연산에서 넣기), 홀드·자동 배정 Lua(확인) | data §3, open-items 67번, ADR-0161 결정 2, seat-hold §5 |
| `s:{event:E}:idem:{account}:{key}` | Hash | 홀드 요청의 멱등성(같은 요청이 여러 번 와도 한 번 처리한 것과 결과가 같은 성질) 기록: 요청 지문(본문 SHA-256)과 처음 응답(holdId·만료 시각·펜싱 토큰·연장 가능 여부) | 좌석 비트맵과 같은 회차 샤드에 둬서 좌석을 잡는 같은 Lua에서 확인하고 적는다. 지문이 다르면 아무 좌석도 잡지 않고 422 `idempotency-key-reused`다. 옛 키 `s:idem:{key}`는 슬롯이 달라 Lua 밖에서 확인했다 | 홀드 TTL(7분). 홀드를 잡을 때만 적는다(경합·한도 실패는 적지 않는다) | purchase-svc 홀드 Lua | data §3, 기술 검토 중간-046 |
| `s:jti:{jti}` | 문자열(`SET NX`) | 대기열 입장 토큰(차례가 왔음을 증명하는 서명된 문자열)의 jti(토큰마다 하나인 ID) | 토큰이 한 번만 쓰였는지 확인한 뒤 구매 세션 ID와 묶는다 | 정본에 없음(열린 일 103번) | purchase-svc(구매 세션을 열 때) | data §1·§3, queue-admission §6 |
| `s:session:{jti}` | Hash | 구매 세션 메타데이터: 유휴 만료 시한, 단말 임시 ECDH 공개키(서버와 비밀을 맞추는 키 교환용 공개키), 마지막 요청 일련번호, 기기 식별값 `deviceId`, 회차 ID, 여정 ID `journeyId` | 요청 서명 확인과 일련번호 갱신을 한 원자 연산으로 해 재전송을 거부한다. 세션을 회차 하나에 묶어 주소의 회차가 다르면 403, 이 세션의 것이 아닌 holdId·주문은 404다 | 결제 완료 때까지(유휴 만료 시한은 칸에 있다). 키 TTL은 정본에 없음(열린 일 103번) | purchase-svc | data §3, ADR-0050 결정 8, seat-hold §2·§3 |
| `s:{event:E}:holds:{jti}` | Hash(필드 = `h:{holdId}`·`fh`·`end`) | 구매 세션 하나가 잡은 홀드의 좌석 목록(holdId마다 좌석 ID들), 첫 홀드 표시, 세션 끝 표시 | 좌석 기록과 같은 회차 슬롯이라 홀드·바꾸기·해제 Lua가 좌석과 한 번에 쓴다. 다시 읽기·연장·해제·주문은 이 목록에 있는 holdId만 찾는다. 세션이 끝나면 닫아서 늦게 온 홀드를 막는다 | 세션 최대 체류 + 60초, 세션이 끝나면 60초 | purchase-svc | data §3, ADR-0512, seat-hold §3·§5 |
| `s:rst:{account}` | Hash | 예매 제한의 구매 사본(상태·끝 시각·제한 ID·판 번호, `q:rst:{account}`와 같은 모양) | 주문 생성이 Lua 전에 따로 읽어 ACTIVE이고 끝 시각 전이면 403 `booking-restricted`로 주문을 만들지 않고 그 구매 세션의 홀드를 푼다. 계정 단위라 회차 태그 없이 흩는다 | `q:rst:{account}`와 같다 | purchase-svc(ops-svc `SetBookingRestriction`, 판 번호가 클 때만) | data §3, open-items 75번, queue-admission §6, payment §2 |
| `s:{event:E}:stream` | Stream(차례대로 쌓는 사건 기록) | 홀드 획득·해제·만료(HELD·RELEASED·EXPIRED)와 구매 세션 시작·종료 사건 | Redis 메모리 안의 Outbox(바꿀 때 보낼 사건을 먼저 적어 두고 나중에 보내는 곳)다. 릴레이 워커가 비동기로 읽어 Kafka(사건을 순서대로 쌓아 두고 여러 곳에 나눠 주는 메시지 시스템)로 보낸다 | 판매 종료 + 1일 TTL. Kafka 전송 확인을 받은 항목까지 `XACK`한 뒤 `XTRIM … MINID`로 지운다 | purchase-svc Lua(쓰기), Redis Stream 릴레이(읽기) | data §3, ADR-0070, streaming §3 |
| `s:{event:E}:sec:{section}` | 샤드 Pub/Sub 채널(발행한 메시지를 그 샤드의 구독자에게만 보내는 통로) | 구역별 좌석 홀드 상태의 바뀐 부분(델타). 메시지마다 회차 세대와 구역별 일련번호를 싣는다 | 표준 Pub/Sub은 모든 메시지를 클러스터의 모든 노드로 복제하므로 `SPUBLISH`로 대상 샤드에만 가둔다. 그 구역을 보는 클라이언트가 붙은 realtime-gw 파드만 구독한다 | 정본에 없음(채널) | purchase-svc Lua(발행), realtime-gw(구독) | data §3, 기술 검토 중간-026·중간-040 |
| `s:{event:E}:secver` | Hash(필드 = 구역, 값 = 마지막 번호) | 구역별 일련번호 | 홀드·해제·만료·판매 반영 Lua가 바꾼 구역의 번호를 1 올려 델타에 싣는다. 화면은 같은 세대 안에서 이 번호로 중복을 버리고, 건너뛰면 그 구역 스냅샷만 다시 받는다. 쓰는 쪽이 Lua 하나뿐이라 버전 벡터가 아니라 일련번호다 | 정본에 없음(열린 일 103번) | purchase-svc Lua | data §3, seat-hold §7, 기술 검토 중간-040 |
| `s:{event:E}:epoch` | Hash | 회차 세대(`seatEpoch`)와 그 세대를 연 주 노드. 이 키가 있어야 좌석 저장소가 준비된 것이다 | 장애 조치로 되돌아갔을 수 있는 구역 일련번호를 세대로 가른다. 키가 없으면 좌석을 잡거나 읽지 않는다(503 `seat-store-unavailable`). 세대는 '저장된 주 노드와 다를 때만 max(세대 + 1, Redis `TIME`의 초)'로 올려 한 번만 오르고 되돌아가지 않는다 | `s:{event:E}:stream`과 같다 | 비트맵을 만들 때 마지막에 쓰고, 홀드·해제·연장·만료 Lua와 스냅샷이 읽고, 주 노드가 바뀐 것을 본 파드가 올린다 | data §3, ADR-0121 |
| `s:{event:E}:fence` | 문자열 (10진 정수) | 회차별 단조 증가 펜싱 토큰(Fencing Token) 카운터: 그 회차에서 마지막으로 발급한 펜싱 토큰 | 비트맵과 동일한 회차 슬롯이다. 홀드 획득, 자동 배정, 판매 예약 등 좌석 상태를 변경하는 모든 Lua 스크립트가 호출 시 `max(현재 값 + 1, Redis TIME 마이크로초)`로 계산하여 발급. Redis 장애 조치나 마스터 승격 시에도 시계 역전이 없는 한 과거 토큰이 재발급되지 않아 분산 환경에서 지연된 쓰기 요청의 덮어쓰기를 완벽 차단한다 | 판매 종료 + 1일 TTL | purchase-svc 홀드·자동배정·예약 Lua | data §3, ADR-0121, seat-hold §3 |
| `s:{event:E}:sweep` | 문자열 (값 = 파드 ID) | 특정 회차의 1초 주기 만료 좌석 스윕(Sweep) 작업을 전담할 파드에 대한 분산 임대(Lease) | purchase-svc의 모든 파드가 1초마다 `s:ctl:events`를 확인하고, 회차 슬롯에서 `SET ... NX PX 3000`으로 3초 임대를 획득한 단 1개의 파드만 해당 회차의 만료 좌석(`s:{event:E}:expiry`)을 회수한다. 파드 장애 시 3초 내 다른 파드가 자동 승격한다 | 3초 (작업 수행 중 PEXPIRE로 갱신) | purchase-svc 만료 스위퍼 파드 | data §3, seat-hold §5 |
| `s:{event:E}:failed:{holdId}` | 문자열 (글) | 결제 실패, 취소 또는 타임아웃으로 실패 해제된 홀드의 무효화 마커 | Saga 1단계 실패나 결제 접수 취소 시 실패 해제 Lua가 마커를 기록한다. 이후 네트워크 지연 등으로 뒤늦게 도착한 좌석 묶기(Reserve) Lua가 이 마커를 발견하면 즉시 거절하여 이미 반환된 좌석의 부당 점유를 방지한다 | 10분 TTL | purchase-svc 실패 해제 및 예약 Lua | data §3, payment.md §2, PRF-165 |
| `s:{event:E}:sessions` | Sorted Set (멤버 = 구매 세션 ID jti, 점수 = 다음 만료 점검 시각 epoch ms) | 유휴 만료 시한(Idle Timeout) 또는 최대 체류 시한(Max Stay Timeout)에 도달한 비활성 구매 세션을 정리하기 위한 시간 색인 | 구매 세션 오픈 시 `ZADD NX`로 진입(점수 = min(최대 체류, 시작 + 5분)). 만료 스위퍼가 1초 주기로 점수가 현재 시각 이하인 세션을 점검하여 활동 중이면 다음 주기로 연장(`ZADD XX`), 유휴 시한 초과 시 `SESSION_ENDED` 이벤트를 발행하고 세션을 종료한다 | `s:{event:E}:stream`과 동일 (판매 종료 + 1일) | purchase-svc 구매 세션 관리 Lua 및 정리 반복 워커 | data §3, seat-hold §2, PRF-138 |

헷갈리기 쉬운 것:

- **만료 계열 정렬 집합 넷**: `s:{event:E}:expiry`는 보통 홀드의 7분 만료, `ordered`는 주문을 만들고 결제 접수 전인 홀드(정지 대상 찾기), `paused`는 새 결제 일시 정지로 시간을 멈춘 홀드, `prio`는 우선 구매 보류(권리 만료)다.
- **`s:{event:E}:ctl`과 `q:{event:E}:ctl`**: 좌석의 것은 판매 일시정지의 사본이라 원본 `sale_control`대로 다시 쓰고 홀드를 423으로 거절한다. 대기열의 것은 admission-ctrl 리더의 상태라 serving 전진을 멈춘다.
- **홀드 멱등키와 주문 멱등키**: 홀드는 `s:{event:E}:idem:{account}:{key}`에 홀드 TTL(7분)만 둔다. 영구 보관하는 주문·결제 멱등키는 PostgreSQL `order_idempotency`에 둔다.

## 4. Redis 세션·캐시 클러스터

**클러스터 아키텍처 및 비즈니스 목적**:
이 클러스터는 `identity-svc`, `core-svc`, `trust-svc` 등 여러 서비스가 공유하는 다목적 고속 캐시 및 상태 관리 클러스터다.
- **네임스페이스 격리 및 ACL**: 네임스페이스 접두사(`id:`, `shop:`, `sup:`, `scanner:`, `tr:`)와 Redis ACL을 강제하여 타 도메인의 키를 인가 없이 조회하거나 수정하지 못하도록 엄격히 격리한다.
- **메모리 및 TTL 정책**: `noeviction` 정책 하에서 모든 키에 명시적 TTL을 부여하며, 캐시 데이터 크기 상한(ISR 캐시 1MB)을 설정한다. 메모리 사용률 70% 도달 시 SEV3, 85% 도달 시 SEV2 경보를 트리거한다.
- **데이터 유실 SLA 등급 관리**:
  - Class A (자동 재구축 가능): 유실 시 하위 영구 저장소로부터 즉시 백필 가능 (공연 랭킹, 검색어 사전, ISR 캐시 등).
  - Class B (사용자 재시도 복구): 유실 시 이용자의 재입력/재시도로 복구 가능 (단말 승인 코드, 기기 공유 카운터, 임시 챌린지 등).
  - Class C (DB 무결성 보호): 유실되더라도 하위 PostgreSQL의 무결성 제약(Unique, Check, 조건부 Update)이 최종 일관성을 완벽히 방어 (굿즈 재고 예약, DPoP 증명 등).

| 키 | 자료형 | 담는 것 | 왜 따로 두나 | 수명·지우는 때 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| `shop:{product:P}:resv`, `shop:{product:P}:resv_qty` | Sorted Set(점수 = 예약 만료 시각), Hash(주문 ID → 수량) | 굿즈 한정 재고 예약과 만료 인덱스 | 굿즈 재고 차감 카운터와 같은 상품 해시 태그 슬롯에 둬, 주문 생성 Lua가 재고를 깎으면서 예약을 넣는다. 예약이 이미 없으면 재고를 돌리지 않아 두 번 돌리지 않는다 | 예약 만료 시각까지(결제 접수 때 승인 기한으로 늘리고, 승인되면 예약만 지운다). 만료 작업이 1초마다 지난 예약을 찾아, PostgreSQL 주문을 조건부로 EXPIRED로 바꾼 것만 Lua 하나로 지우며 재고를 돌린다. 유실 등급 C(`product_stock`과 예약 중인 주문으로 다시 만들고, 조건부 갱신 `stock >= quantity`가 초과 판매를 막는다) | core-svc shop | data §1·§3(키 표 행이 세션·캐시 클러스터라고 적는다, 유실 등급 표), ADR-0107, ADR-0109, planning/03 §2.13 |
| `sup:far:{account}` | Hash(필드 = 사건 ID) | 부정 예매 소명 요청의 화면용 사본: 갈래(PAYER·HOLDER), 회차, 사유 범주, 소명 기한, 이의 창 끝과 이의 상태, 잠긴 티켓 ID와 잠금 기한·여부, 소명 상태(OPEN·SUBMITTED·ACCEPTED·REJECTED·EXPIRED), 우선 구매 권리, 조치 결과와 이의 결과의 이유, 판 번호 | 팬의 `GET /v1/fraud-appeal-requests`와 소명 제출(`POST /v1/appeals` kind FRAUD_CASE)의 기한 확인에 답한다. 알림 판단은 이 키가 아니라 core DB `fraud_appeal_notice`와 견준다 | 필드마다 결정된 뒤 30일. ops-svc 작업 워커가 10분마다 열린 요청을 같은 판으로 다시 보낸다. 유실 등급은 정본에 없음(열린 일 101번) | core-svc support(ops-svc `SetFraudAppealView`, 필드마다 판 번호가 클 때만) | data §3, ADR-0171·0173, notify §4.5 |
| `sup:rst:{account}` | Hash | 예매 제한의 화면용 사본(상태·사유 코드·시작·끝 시각·소명 기한·제한 ID·판 번호) | 팬의 `GET /v1/booking-restrictions/me`에 답한다. 집행에는 쓰지 않는다(집행은 `q:rst`·`s:rst`). 키가 없으면 제한 없음으로 답한다 | `q:rst:{account}`와 같다. 유실 등급은 정본에 없음(열린 일 101번) | core-svc support(ops-svc `SetBookingRestrictionView`, 판 번호가 클 때만) | data §1·§3, design d5 §1.6 21번 |
| `id:devauth:{device_code}` | Hash | 현장 스캐너 기기의 간편 승인 정보: user_code 8자, 단말 기기 식별자, 배정 파트너, 승인 상태, 승인 계정 ID, 선택한 배정, 대리 승인 여부 | 스태프가 휴대폰에서 스캐너 로그인을 승인하는 동안만 필요한 값이다. 승인 실패 수 `id:devauth:fail:{account}`(10분)와 코드 발급 수 `id:devauth:issue:{device}`(1시간) 키가 함께 있다 | 5분 TTL. 승인이 끝나거나 만료되면 바로 지운다. 유실 등급 B(코드를 다시 받는다) | identity-svc | data §3, ADR-0030·0051, asvs/offline-gate 6.5.1 |
| `id:wa:reg:{등록 ID의 SHA-256}` | 문자열 (JSON) | 관리 계정 WebAuthn 패스키 등록 및 단계별 재인증을 위한 챌린지(32바이트 CSPRNG 난수) 저장소 (`id:wa:reg:*`, `id:wa:rea:*`) | 등록 또는 재인증 시작 시 챌린지, 관리 계정 ID, 작업 묶음(`act`), 허용된 자격 증명 목록을 JSON으로 저장한다. 검증 시 `GETDEL`을 사용하여 단 한 번만 조회 및 즉시 파기되도록 하여 Replay 및 피싱 공격을 원천 차단한다 | 5분 TTL (Class B) | identity-svc 관리 계정 패스키 인증 핸들러 | data §3, identity.md §6, ADR-0206, BOT-122 |
| `scanner:enroll:{코드 SHA-256}` | 문자열 | 스캐너 기기 등록 코드(12자 `XXXX-XXXX-XXXX`)의 SHA-256 → 기기 ID | 운영자가 만든 1회용 코드로 스캐너의 기기 키를 기기 기록에 묶는다. 기기 자격의 기본안(기기 키 + DPoP: 요청마다 기기 안의 키로 서명한 짧은 증명을 붙이는 표준)이라 늘 쓴다 | 10분 TTL. 등록되면 바로 지우고, 새 코드를 만들면 이전 키를 지운다. 유실 등급 B | ticket-svc 기기 관리(docs/architecture.md ticket-svc 구성 요소 표) | data §1·§3, ADR-0062, offline-gate §6.1, 기술 검토 중간-057 |
| `scanner:dpop:{jti}` | 문자열(`SET NX`) | 스캐너 DPoP 증명의 `jti` → 기기 ID | 같은 증명을 다시 보내면 401로 거부한다. RFC 9449는 `iat` 창 확인을 필수로, `jti` 기록을 선택으로 둔다 | 10분 TTL(iat 창 ±5분보다 긴 안전 마진 적용). 유실 등급 C(`iat` 창, TLS, 요청마다의 기기·세션 상태 확인, 업로드의 클라이언트 ID 멱등이 지킨다) | 스캐너 경로 공통 가드(`packages/platform`) | data §3, offline-gate §6.1, 기술 검토 중간-057 |
| `tr:devshare:{deviceRef}:E` | Set | 회차별 기기 공유 수: 그 기기 가명(`deviceRef`: 기기 식별값을 조사용 가명 키로 HMAC한 값)으로 로비 입장·사전 검증 판정을 받은 서로 다른 pid | 판정 문턱이 작은 정수(재평가 R1은 5명)라 HyperLogLog(서로 다른 값의 수를 작은 메모리로 어림하는 자료형) 대신 정확히 센다. 상한 20개에서 더 넣지 않아 키가 커지지 않는다. 해시 태그는 기기 가명이라 한 회차의 기기 키가 한 샤드에 몰리지 않는다 | 10분. 유실 등급 B | trust-svc(로비 입장·사전 검증 때 Lua 하나로 `SADD`·`SCARD`) | data §3, ADR-0071, bot-defense §3.1·§4.1, 기술 검토 낮음-033 |
| `tr:ra:dev:{deviceRef}:E`·`tr:ra:fp:{지문}:E` | 정렬 집합 | 대기 중 재평가의 R1(기기 공유 소급)·R2(행동 요약값 복제): pid → 받은 시각(ms) | 판정 때는 다섯 번째부터 의심스럽지만, 이 키로 앞서 통과한 사람까지 다시 본다. Lua 하나로 넣기·10분보다 오래된 것 지우기·세기·문턱 판단을 하고, 문턱(5·20)을 넘으면 더 넣지 않는다 | 10분(쓸 때마다 늘린다). 유실 등급 B(최대 10분의 문맥을 잃는다) | 재평가 작업자 `trust-reassess`(`tr:ra:` 접두사만 허용된 RBAC(역할마다 쓸 수 있는 명령·키를 정한 권한) 사용자) | data §3, ADR-0099, streaming §5.8, secrets-and-keys '데이터 저장소 접속 자격 증명' |
| 위 두 키 뒤에 `:over`를 붙인 키 | 문자열 | 넘음 표시. 값은 표시를 켠 메시지의 (파티션, 오프셋) | 후보를 내기 전에 작업자가 죽어 표시를 켠 메시지를 다시 읽으면, 새 pid만이 아니라 후보 전체를 다시 낸다. 원래 키와 같은 슬롯이다 | 10분 | `trust-reassess` | data §3, streaming §5.8 |
| `tr:asnhost:{asn}:E:{10초 칸}` | 문자열(`INCR`) | 호스팅·프록시 대역 ASN(인터넷 사업자·데이터센터마다 받은 네트워크 번호)의 10초 진입 수 | 통신사 대역은 신호가 약하고 한 키에 요청이 몰려 세지 않는다. 해시 태그는 ASN이다 | 30초. 유실 등급 B | trust-svc | data §3, ADR-0071, 기술 검토 낮음-033 |
| `tr:block:{deviceRef}` | 문자열 | 차단 기기 목록: 사람이 확인해 악성 봇으로 확정한 기기 가명. 값은 등재 사유 코드·확정 출처·등재 시각 | 확정 출처는 표본 검토의 '봇' 판정, CS가 확인한 부정구매 신고, 승인되어 실행된 부정 예매 조치뿐이다. 자동 신호만으로는 올리지 않는다. 확정 기기는 많아야 수만 개라 수 MB여서 Bloom filter(작은 메모리로 '있을 수 있음'만 어림하는 자료형)를 쓰지 않는다 | 등재 뒤 90일. CS가 이의를 인정하거나 표본 검토가 '사람'으로 다시 판정하면 `DEL`로 바로 지운다. 유실 등급 C(사람 확인·휴대폰 본인확인·1인 1순번·대기 중 재평가) | trust-svc만(ops-svc의 라벨 반영 호출을 받아). 로비 입장·사전 검증 때 `EXISTS` | data §3, ADR-0171, bot-defense §9·§12, 기술 검토 중간-014 |
| `tr:devacct:{deviceRef}` | Set | 기기 신뢰 이력 ①: 그 기기 가명으로 판정받은 본인확인 계정(pid) | '한 기기의 여러 계정' 신호, 곧 queue-admission §7의 기기 신뢰도(그 기기에서 인증된 계정 수, 보존 30일)를 담는다. 원소 상한 20개, 회차를 넘어 쓴다 | 30일. 유실 등급 C | trust-svc | data §3, bot-defense §3.2 |
| `tr:devhist:{deviceRef}` | Hash | 기기 신뢰 이력 ②: 그 기기의 지난 30일 추가 검증 보냄·통과·실패 수 | 기기 100만 개면 `tr:devacct`와 합쳐 약 200MB다 | 30일. 유실 등급 C | trust-svc | data §3, bot-defense §3.2 |
| `tr:hp:{pid}` | 문자열 | 허니팟(사람에게 보이지 않게 화면에서 숨긴 링크) 적중 표시. 값은 적중 시각과 회차 | 그 사람의 다음 로비 입장·사전 검증에서 `EXISTS`로 보고 확정 신호로 쓴다. 이미 판정을 통과해 기다리는 사람은 이것만으로 격리하지 않는다 | 24시간. 유실 등급 C | trust-svc 허니팟 기록 처리기(로그인한 요청의 적중만) | data §3, bot-defense §7 |
| `tr:vb:{pid}:E` | 문자열 | 판정 근거 키(`CHALLENGE` 판정과 재평가 격리만): 판정 키 `TrustVerdict.eventKey`, 기기 가명, 확정 신호 근거, 사유 범주, 프로필 판, 판정 시각 | 이의 처리 화면의 사유 범주·확정 신호 여부와, 이의 인정 때 지울 차단 기기 키를 찾는다. 추가 검증으로 보낸 판정만 남겨 대형 온세일에도 많아야 수만 건이다 | 30일. 유실 등급 C(잃으면 처리함 건의 사유 범주로 판단하고, 지울 키는 행동 신호 원시 표에서 찾는다) | trust-svc | data §3, bot-defense §3.2·§12 |
| `id:link:{proposal_id}` | Hash | 소셜 가입 때 기존 계정에 연결하자고 제안하는 임시 세션: 새 제공자, sub, 검증 이메일, 대상 계정 ID, 브라우저 지문, 인증 실패 횟수 | 1회성 토큰으로 한 번만 쓰인다 | 10분. 연결을 마치거나 만료되면 바로 지운다. 유실 등급 B | identity-svc | data §3, POL-034 |
| `id:merge:{proposal_id}` | Hash | 본인인증으로 확인한 계정 병합 제안 세션: 대표 계정 ID, 흡수 계정 ID, 옮길 항목의 통계 요약, 병합을 막는 사유 | 사용자의 최종 승인을 확인할 때까지만 필요하다 | 10분. 최종 승인을 확인한 직후 지운다. 유실 등급 B | identity-svc | data §3, POL-034 |
| catalog 읽기 모델 캐시(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | core-svc catalog 읽기 모델(공연 정보 등)을 가까이에 복사해 둔 캐시 | — | 모든 키 TTL(값은 정본에 없음). 유실 등급 A: 지워지거나 잃으면 원본을 다시 읽고, 메모리가 차서 쓰지 못하면 캐시가 없는 것으로 보고 원본을 읽는다(화면은 그대로다) | core-svc catalog | data §1·§3 유실 등급 표, ADR-0109 |
| 웹 앱 서버의 ISR·데이터 캐시(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | 화면 앱 서버가 미리 그려 둔 화면과 데이터 캐시 | 이 캐시는 파드마다 따로 생겨, 공유 저장소(이 클러스터)를 쓰는 `cacheHandler`·`cacheHandlers`를 두고 메모리 캐시 크기는 0으로 둔다. `revalidateTag()`가 다른 파드에도 닿게 처리기가 공유 저장소의 태그 상태를 읽는다 | 모든 키 TTL, 항목 크기 상한 1MB. 유실 등급 A(원 서버가 다시 만든다) | 소비자 웹 앱 서버(Next.js) | data §1·§3 유실 등급 표, devops §6.6, ADR-0109 |
| identity 사용자 세션(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | identity 참조 세션 캐시 | — | 모든 키 TTL(값은 정본에 없음). 유실 등급 B: 잃으면 리프레시 토큰으로 다시 받는다. 마지막을 지키는 것은 identity DB의 세션 참조와 리프레시 토큰이다. 메모리가 차서 쓰지 못하면 새 로그인은 Problem 503과 `Retry-After`로 다시 하게 한다 | identity-svc | data §1·§3 유실 등급 표, identity §11, ADR-0109 |
| 관리 계정 로그인의 출발지가 든 값(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | 계정 × 출발지 묶음 실패 수와 묶음 잠금(시각), 계정의 출발지 수, 출발지의 계정 수와 출발지 경보 | 출발지가 든 값만 여기 둔다. 계정에 묶인 값(계정 실패 수·2단계 실패 수·비밀번호 연속 실패 누계)은 identity DB `admin_account`에 둔다 | 키 이름과 세부 TTL은 계정 보안 정책에 따라 설정한다. 유실 등급 C: 잃으면 묶음 실패 수와 출발지 계수가 처음부터 다시 세어지고 잠금·경보가 풀려 출발지 단위 통제가 잠시 약해진다. 마지막은 `admin_account`의 실패 수와 잠금(`lock_kind`·`locked_until`), 24시간 안 잠금 기록, 전체 실패율 경보가 지킨다. 세지 못하면 그 로그인 시도를 받지 않고 Problem 503과 `Retry-After`로 다시 하게 한다 | identity-svc | data §3 유실 등급 표, auth-controls §3.1·§3.7, 기술 검토 중간-052 |
| 전역 레이트 리밋 카운터(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | Envoy Gateway가 배포한 전역 레이트 리밋 서비스(일정 시간에 받는 요청 수의 상한을 세는 서비스)의 카운터. 일반 API 경로의 사용자 계정 단위 한도만 판정한다 | 이 서비스 전용 카운터다. 응답을 받지 못하면 통과(판정 시간 상한 20ms)이고, 핫패스(진입·홀드·결제 접수)는 이 서비스를 부르지 않는다 | 모든 키 TTL(값은 정본에 없음). 유실 등급 C: 잃으면 그 창의 한도가 풀리고, 게이트웨이 파드의 로컬 토큰 버킷이 마지막을 지킨다. 쓰지 못하면 로컬 한도로 버틴다 | Envoy ratelimit Deployment 2개 | data §1·§3 유실 등급 표, infra §4, docs/architecture.md §4, 기술 검토 중간-084 |
| shop 굿즈 재고 차감 카운터(키 이름은 정본에 없음, 열린 일 101번) | 정본에 없음 | 굿즈 한정 재고의 지금 판매 가능 수 | 재고 예약 `shop:{product:P}:resv`·`resv_qty`와 같은 상품 해시 태그 슬롯에 둬, 주문 생성 Lua가 재고를 깎으며 예약을 함께 넣는다 | 모든 키 TTL(값은 정본에 없음). 유실 등급 C: 잃으면 판매 가능 수가 틀린다. `product_stock`과 예약 중인 주문으로 다시 만들고 PostgreSQL 조건부 갱신(`stock >= quantity`)이 초과 판매를 막는다. 쓰지 못하면 주문을 받지 않고 다시 하라고 알린다 | core-svc shop | data §1·§3, ADR-0107, docs/infra.md §6 |

표의 마지막 여섯 줄은 data §3 유실 등급 표에 키 묶음으로만 적힌 값이라 키 이름이 정본에 없다(열린 일 101번). 같은 표의 다른 묶음(계정 연결·병합 제안, 스캐너 기기 승인·등록 코드, 스캐너 DPoP `jti`, trust-svc 판정 피처와 재평가 키, 차단 기기 목록, 기기 신뢰 이력·허니팟·판정 근거 키, 굿즈 재고 예약)은 위의 이름 있는 키 행에 유실 등급을 적었다.

이 클러스터에 두지 않는 것도 있다. 알림·파트너 웹훅 발송 작업은 2026-10-28에 core DB 발송 원장으로 옮겼고(ADR-0109), ops-svc의 파드 사이 전달(Socket.IO 어댑터 상태)은 ops DB로 옮겼다(ADR-0100·0102).

헷갈리기 쉬운 것:

- **예매 제한 사본 셋**: 원본은 ops DB `booking_restriction` 하나다. `q:rst:{account}`(대기열)는 입장 확정을, `s:rst:{account}`(좌석)는 주문 생성을 막는다. `sup:rst:{account}`(세션·캐시)는 팬 화면에 답하기만 하고 집행하지 않는다.
- **`tr:devshare`와 `tr:devacct`**: 둘 다 '한 기기의 여러 사람'을 센다. `tr:devshare`는 회차별 10분 창이고, `tr:devacct`는 회차를 넘는 30일 이력이다.
- **`id:devauth`와 `scanner:enroll`**: `id:devauth`는 스태프가 휴대폰으로 스캐너 로그인을 승인하는 코드(identity-svc, 5분)다. `scanner:enroll`은 운영자가 기기를 처음 등록하는 코드(ticket-svc, 10분)다.

## 5. ClickHouse

**클러스터 아키텍처 및 메달리온 파이프라인**:
ClickHouse는 초당 수만 건의 텔레메트리 수집, 실시간 관제 대시보드 쿼리, 사후 부정 예매 포렌식 분석, 그리고 공연 종료 후 스타 스키마 기반 회차 마감 리포트를 전담하는 컬럼형 OLAP 데이터베이스다. 메달리온 아키텍처(Bronze -> Silver -> Gold)를 기반으로 데이터의 정제 및 보존 생명주기를 엄격히 분리한다.
- **물리 파티셔닝 및 압축 전략**: 대용량 시계열 테이블은 `PARTITION BY toYYYYMM(open_date)` 또는 `toYYYYMMDD(ts)`로 월/일 단위 파티셔닝되며, 정렬키(`ORDER BY`) 선두에 조회 필터 필수 조건인 `(event_id, ...)`를 배치하여 불필요한 데이터 블록 읽기를 극소화한다. 압축 알고리즘은 원시 데이터에 LZ4, 장기 보관 골드/아카이브에는 ZSTD를 적용한다.
- **데이터베이스 격리 체계**:
  - `bronze`: 원천 Kafka 토픽 및 외부 수집 파일의 원시 이벤트 수집 층.
  - `silver`: 가명화 파이프라인을 거친 세션/이벤트 단위 원자 층 (개인정보보호법에 의거 90일 후 완전 파기).
  - `gold` / `archive`: 2년간 유지되는 확정 지표 스타 스키마(Fact/Dimension) 및 S3 Parquet 콜드 아카이브 층.
  - `rt`: 관제 콘솔 및 실시간 게이트웨이를 위한 초단위 잠정 수치 집계 층 (조회 시점 뷰 집계).
  - `trust`: 실시간 봇 의심 탐지 행동 신호 원시 층 (30일 보존).
  - `inv`: 원문 IP 및 실명 식별자를 격리 보관하는 사후 부정 예매 조사 전용 저장소 (공연일 + 30일 파티션 드롭).
  - `접속기록 DB`: 통신비밀보호법 준용 3개월 법정 시스템 접근 로그 격리 저장소.

### 5.1 `bronze`: 원본 층

원본 적재 작업자 `analytics-ingest`가 Kafka 토픽을, 마감 실행기 `close-runner`가 분석 수집 버킷의 파일을 싣는 층이다. 식별값은 적재 때 회차별 가명(회차마다 다른 키로 HMAC한 값. 회차가 다르면 같은 사람도 가명이 다르다)으로 바꾸고, 이름·연락처·IP·결제 토큰과 조사용 칸(`journeyId`·`deviceRef` 등)은 버린다. 공통 물리 규칙은 `ORDER BY (event_id, occurred_at)`, 파티션 `toYYYYMMDD(loaded_at)`, TTL `loaded_at + 90일`, 비동기 일괄 삽입이고 중복을 허용한다. 표의 R0~R3은 마감 단계(회차 숫자를 영역별로 차례로 확정하는 네 시점)다. R0은 온세일 윈도우(오픈 10분 전~60분 뒤) 종료 + 30분, R1은 다음 영업일 10시, R2는 오픈 + 7일, R3은 회차 종료 다음 영업일 10시다(analytics §4.2 참조).

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `brz_<원천>`(예: `brz_hold_attempt`) | 토픽별 원본 사건과 적재 정보(토픽, 파티션, 오프셋(메시지를 어디까지 읽었는지 나타내는 위치 번호), 적재 시각, 스키마 판, 키 판). 토픽은 `trade.orders`·`trade.payments`·`trade.seats`·`trade.purchase-sessions`·`trade.tickets`·`trade.settlements`·`telemetry.queue`·`telemetry.purchase`·`telemetry.trust-verdicts`·`control.settings` | 집계하지 않은 원본을 두어 실버·골드를 다시 만들 수 있게 하고, 오프셋 대조로 빠짐이 없음을 확인한다. 토픽별 표 이름은 `brz_hold_attempt`만 정본에 나온다 | 공통 규칙 | `bronze_writer`(쓰기), `an_transform`(읽기) | analytics §2·§3.1·§5.5·§10.4, ADR-0042 결정 2, ADR-0099 |
| `brz_ref_event` | 회차 기준 자료: 회차, 공연 ID·공연명·장르, 공연장, 구역, 좌석 수, 등급·가격, 판매 정책 요약, 파트너 상호, 공연 규모 등급. 이 자료가 `brz_ref_event`와 `brz_ref_seat_map`에 칸이 어떻게 나뉘는지는 정본에 없음(열린 일 101번) | 서비스 경계를 넘지 않게 원천 서비스가 파일로 낸다. 판매 조건은 오픈 뒤 바뀌지 않아 오픈 30분 전 값을 그 회차의 기준으로 쓴다 | 공통 규칙. JSON 50MB | core-svc가 수집 버킷에 쓰고 `an_intake`가 싣는다 | analytics §3.2, 기술 검토 낮음-042 |
| `brz_ref_seat_map` | 회차 좌석 기준 자료(판매 대상 좌석 수 등) | 관제 잔여석(판매 대상 좌석 수 − 판매 좌석) 계산에 쓴다. 개인정보가 없어 관제 읽기 사용자에게도 연다 | 공통 규칙 | `an_intake`(쓰기), `an_rt_reader`(잔여석) | analytics §3.2·§11, streaming §4.1, ADR-0073 |
| `brz_ops_command`, `brz_ops_case`, `brz_ops_forecast` | 운영 기록 코드: 명령 종류·시각·결과, 경보 종류, CS 처리함 유형·결과, 이의 제기 결과, 수요 예측(계산 시각·계기, 구독 수, 비율, 비율에 쓴 지난 회차 수, 예상 진입 인원, 제안 등급)과 규모 올리기 기록. 세 표에 칸이 어떻게 나뉘는지는 정본에 없음(열린 일 101번) | ops DB를 직접 읽지 않으려고 ops-svc가 파일로 낸다. 자유 텍스트와 계정 ID는 쓰지 않는다 | 공통 규칙. 명령·경보·수요 예측은 온세일 윈도우 종료 때, CS·이의 제기는 하루 1회와 R2 때 | ops-svc → `an_intake` | analytics §3.2, ADR-0078 |
| `brz_ops_fraud_summary` | 부정 예매 사건 집계: 회차 × 사유 범주의 사건 수, 소명 요청·인정 계정 수, 이의 인정 계정 수, 조치한 계정 수·표 수. 계정 5 미만 칸은 '기타'로 합친다 | 연구 갈래(분석 저장소의 회차 가명 사건으로 판정 규칙을 고치는 길)가 조사 갈래에서 받는 정답 라벨은 이 집계뿐이다. 사람 단위로 이을 수 없는 숫자만 넘긴다 | 공통 규칙. 하루 1회와 R3 때 | ops-svc 조사 모듈 → `an_intake`. 회차 요약 F11에 들어간다 | analytics §3.2·§5.2, ADR-0171 결정 6 |
| `brz_cost` | 네임스페이스·라벨별 할당 비용, 비용 할당 태그별 일 비용 | 회차별 인프라 비용(R1, 날짜별 비용 F14)의 원천이다 | 공통 규칙. CSV 또는 Parquet(열 단위로 저장하는 공개 파일 형식) 파일(gzip 가능) 200MB, 하루 1회 | 비용 내보내기 잡 → `an_intake` | analytics §3.2 |
| `brz_slo_snapshot` | 여정별 SLO(팀이 정한 서비스 품질 목표) 좋은·전체 수, 에러 버짓 사용, 결제사 한도 응답 수, CloudFront 배포별 한도 사용률 최대값, 대기 오차 히스토그램, 경보 수, 체감 성능 p75, 텔레메트리 생산자가 버린 수 | Mimir(지표 장기 저장소) 지표는 원본 90일·5분 집계 13개월만 남아, 회차 간 2년 비교를 하려고 R0에 회차 단위로 떠 둔다 | 공통 규칙 | `close-runner`(R0에 Prometheus(지표를 모으는 도구)·Mimir에서) | analytics §3.2, ADR-0077, ADR-0141 결정 6 |
| `brz_intake_log` | 수집 버킷에서 실은 파일의 기록: 경로, ETag, 행 수, 실은 시각, 결과 | 같은 파일을 다시 싣지 않는다. 거절한 파일이나 들어온 지 20분이 지나도 안 실린 파일이 있으면 SEV3다 | 공통 규칙(따로 적은 것 없음) | `an_intake` | analytics §3.2 |
| `brz_rejected` | 읽지 못한 레코드의 위치: 토픽·파티션·오프셋·Kafka 시각·스키마 ID·오류 종류. 원문은 싣지 않는다 | 가명 처리 전 식별값이 다른 곳에 복제되지 않게 위치만 남기고, 원문은 Kafka 7일 보관 안에서 고친 코드로 다시 싣는다. 1건이라도 SEV3이고 마감 리포트 '데이터 품질' 절에 적는다 | `ORDER BY (topic, partition, offset)`, TTL `loaded_at + 90일` | `bronze_writer` | streaming §6.3, analytics §5.5 |

사용자: `bronze_writer`(`analytics-ingest`, 브론즈 쓰기만), `an_intake`(수집 버킷 읽기와 `brz_ref_*`·`brz_ops_*`·`brz_cost`·`brz_slo_snapshot`·`brz_intake_log` 쓰기만). dbt 계층의 `stg_` 모델(브론즈를 형 변환·이름 정리)은 실버 앞 단계이고, 어느 데이터베이스에 두는지는 정본에 없다.

### 5.2 `silver`: 가명 사건 층

마감 실행기가 회차마다 그 회차 행을 지우고 다시 넣는(dbt delete+insert) 층이다. 공통 물리 규칙은 `ORDER BY (event_id, event_key)`, 파티션 `toYYYYMM(open_date)`, 적재 뒤 90일(가명정보 처리 기간, 개인정보 보호법 §28의4②)이고, 중복은 `LIMIT 1 BY event_key`로 지운다. TTL을 거는 칸은 `source_loaded_at`(브론즈 `loaded_at`을 옮긴 시각)이고, 원본이 없으면 `open_date` + 90일이다(소유자 결정 2026-11-11, open-items 95번). 가장 작은 단위(원자 단위) 표를 2년 보관하는 골드에 두지 않으려고 실버에 90일만 두는 대신, 90일이 지나면 골드에 없는 기준으로 지난 회차를 다시 나눠 보지 못한다(analytics §5.4).

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `slv_purchase_session` | 구매 세션 1행 누적 스냅샷: 회차, 세션 가명, 대기 시작·차례·입장 시각, 처음 보인 예상 대기, 첫 홀드 시각과 결과, 홀드 시도 수, 주문 생성·결제 접수·승인·발권 시각, 종료 사유, 매수, 배정 방식, 봇 범주, 결제사 | 대기 → 입장 → 홀드 → 주문 → 결제를 구매 세션으로 잇는 원자 단위 표다. 골드는 이 원자 단위 표의 집계로 만든다 | 공통 규칙 | `an_transform`, `an_forensic_reader`, 가명정보 취급자 | analytics §3.3·§5.4·§11 |
| `slv_hold_attempt` | 홀드 시도 사건. 좌석 번호 `seatIds`와 잡은 시각 `heldAt`도 싣는다(2026-10-31) | 이벤트 키로 중복을 지운 사건 단위 표다. 좌석 번호·시각은 사람 식별값이 아니라 싣고, 좌석 단위 경합을 본다 | 공통 규칙 | 같다 | analytics §3.3·§5.4, ADR-0171 결정 4 |
| `slv_payment_attempt` | 결제 시도 사건 | 이벤트 키로 중복을 지운 사건 단위 표 | 공통 규칙 | 같다 | analytics §5.4·§11 |
| `slv_seat_change` | 좌석 상태 변경 사건 | 이벤트 키로 중복을 지운 사건 단위 표 | 공통 규칙 | 같다 | analytics §5.4·§11 |
| `slv_ticket` | 티켓 사건 | 이벤트 키로 중복을 지운 사건 단위 표 | 공통 규칙 | 같다 | analytics §5.4·§11 |
| `slv_queue_entry` | 사람별 대기 기록 사건 | 이벤트 키로 중복을 지운 사건 단위 표 | 공통 규칙 | 같다 | analytics §5.4·§11 |
| `slv_trust_label` | 봇 판정 사후 라벨(`POST_LABEL`). CS가 부정구매로 확인한 신고 라벨은 들어오고, 부정 예매 조치·소명 인정 라벨(조사 갈래)은 들어오지 않는다 | 사람 단위인 조사 갈래 라벨이 연구 갈래로 가는 길을 막으려고, trust-svc가 그 두 출처의 라벨을 아예 내지 않는다(A-T24) | 공통 규칙 | 같다 | analytics §3.3·§5.4, ADR-0156 결정 11, ADR-0171 결정 6 |

사용자: `an_transform`(마감 실행기, 읽기·쓰기), `an_forensic_reader`(연구 갈래 내보내기, 위 일곱 표만 읽고 가명처리 적정성 검토 결과서가 승인되기 전에는 부르지 않는다, ADR-0173 결정 8), 가명정보 취급자 개인 계정(조회는 접속기록 점검 FR-064 대상).

### 5.3 `gold`와 `archive`: 확정 숫자 층

스타 스키마(가운데 측정값을 담는 사실 표와 둘레의 나눠 볼 기준인 차원 표로 짠 모양)로 짠 확정 숫자 층이고, 사람 단위 행이 없으며 2년 둔다. 공통 물리 규칙은 회차가 앞인 정렬 키, 파티션 `toYYYYMM(open_date)`, 2년이고, 실행마다 `run_id`를 붙여 넣은 뒤 시험을 통과하면 회차별 현재 판 표를 바꾸는 판 바꾸기다(ADR-0086 결정 8). 사실 표는 업무 과정마다 그레인(한 행이 무엇인지)이 달라 나눈다. 넓은 표 하나로 두면 그레인이 달라 대기 인원 같은 값을 잘못 더한다(ADR-0052 대안). 비율과 분위수는 저장하지 않고 분자·분모와 히스토그램 버킷을 저장해, 회차를 합칠 때 평균이 틀리지 않게 한다. '오픈 기준 분'(T-10~T+60, 그 뒤 10분 묶음)은 차원 표가 아니라 사실 표의 열이다.

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `fct_onsale_minute` | F1: 진입, 입장, 차례 도달, 차례 뒤 미입장, 봇 차단, 추가 검증 유입·통과, 주문 생성, 결제 접수·승인·실패, 발권 수(더할 수 있는 값). 대기 인원·구매 세션 수(분끼리 더하지 않는 반가산 값). 명령·경보 수 | 온세일 흐름을 분 단위로 찍는 주기 스냅샷이다 | 회차 × 오픈 기준 분. 2년. 온세일 사실이라 R2에 동결 | `an_transform` 씀. 지표 뷰로 `an_ops_reader`·`an_grafana_reader` 읽음(이하 같다) | analytics §4.3·§5.2 |
| `fct_sales_minute` | F2: 판매 좌석, 주문, 판매 금액, 만료·반환으로 다시 나온 좌석 | 오픈 기준 분의 판매 곡선과 매진 시각만 본다. R2에 동결되므로 그 뒤 판매는 F15가 쌓는다 | 회차 × 등급 × 구역 × 결제사 × 오픈 기준 분 | 같다 | analytics §4.3·§5.2, 기술 검토 높음-23 |
| `fct_funnel_cohort` | F3: 단계 도달 수(입장, 첫 홀드 성공, 결제 접수, 승인, 발권), 단계 간 소요 시간 합과 히스토그램 버킷, 한도까지 산 계정 수, 구매 계정 수 | 누적 스냅샷의 집계다. 봇 범주가 차원이라 세션 5 미만 칸을 '기타'로 합친다 | 회차 × 입장 분(코호트) × 배정 방식 × 봇 범주 | 같다 | analytics §5.2·§11, 기술 검토 낮음-047 |
| `fct_hold_attempt` | F4: 시도 수, 세션 첫 시도 수, 지연 버킷 | 홀드 경합 패배율의 원천이다 | 회차 × 등급 × 구역 × 분 × 배정 방식 × 결과 × 재시도 순번 | 같다 | analytics §5.2·§10.4 |
| `fct_payment_attempt` | F5: 시도 수, 금액, 응답 시간 버킷 | 결제 실패 사유와 결제사별 승인율의 원천이다 | 회차 × 결제사 × 결제 수단 범주 × 결과 × 실패 범주 × 분 | 같다 | analytics §3.4·§5.2 |
| `fct_bot_outcome` | F6: 세션·주문·좌석 수, 표본 n·k(구간 계산용) | R2에 봇 점유율 하한을 낸다. 그림자 판정은 넣지 않고, 작은 칸은 '기타'로 합친다 | 회차 × 봇 범주 × 근거(실시간·허니팟·표본 검토·사후 라벨·대기 중 재평가) | 같다 | analytics §4.2·§5.2·§11 |
| `fct_wait_accuracy` | F7: 인원 | 처음 보인 예상 대기가 얼마나 맞았는지 본다 | 회차 × 처음 예상 대기 구간 × 실제/예상 비율 구간 | 같다 | analytics §5.2 |
| `fct_refund_daily` | F8: 건수, 금액 | 날짜 단위로 쌓아 회차 동결과 무관하게 이어진다. 동결 뒤 생긴 예외 환불도 여기에만 더한다 | 날짜 × 회차 × 등급 × 경로(셀프·회차 취소·예외) | 같다 | analytics §4.3·§5.2 |
| `fct_transfer_daily` | F9: 건수 | 날짜 단위로 쌓는다 | 날짜 × 회차 × 상태 × 공연까지 남은 일수 구간 | 같다 | analytics §4.3·§5.2 |
| `fct_entry_10min` | F10: 입장, 거부(사유별), 오거부 후보, 이상 표시 수 | R3의 현장 입장률·거부 사유를 낸다. 늦게 올라온 오프라인 스캔은 R3 전이면 반영한다 | 회차 × 게이트 구역 × 10분 | 같다 | analytics §4.3·§5.2 |
| `fct_event_summary` | F11: 매진 시각, 판매 좌석·금액, 여정별 SLO, 에러 버짓, 불변식 위반 수, 결제사 한도 응답 수, CloudFront 한도 사용률, 체감 성능 p75, 비용, 수수료, 단계별 마감 상태·시각, 실시간 대비 차이, 부정 예매 사건 집계 | 회차 1행 누적 스냅샷이다. 마감 실행기가 시험을 통과하면 마감 상태 '완료'를 여기 쓰고, 리포트는 이 표와 F12, 지표 뷰만 읽는다 | 회차 1행(마감 단계마다 갱신) | `an_transform` 씀, `an_ops_reader`·`an_grafana_reader` 읽음 | analytics §4.1·§5.2·§8.2 |
| `fct_rule_check` | F12: 값, 비율 규칙의 95% 구간, 기준, 판정(걸림·경계·안 걸림·판정 보류와 사유), 비교 기준선 모양과 근거 강도, 표본 수, 연결된 결정 기록 ID | 결정 규칙(`rules.yml`) 판정을 남겨 결정 검토를 시작하게 한다(결정을 강제하지 않는다) | 회차 × 규칙 × 마감 단계 | 같다 | analytics §5.2·§6.4, 기술 검토 낮음-044·낮음-045 |
| `fct_cs_daily` | F13: 건수, 처리 시간 합 | 날짜 단위로 쌓는다. 이의 제기 결과가 든 행은 건 5 미만 칸을 '기타'로 합친다 | 날짜 × 회차 × 유형 × 결과 | 같다 | analytics §5.2·§11 |
| `fct_cost_daily` | F14: 금액(원) | 날짜 단위로 쌓는다 | 날짜 × 회차 배분 × 비용 항목 | 같다 | analytics §4.3·§5.2 |
| `fct_sales_daily` | F15: 판매 좌석, 주문, 판매 금액(승인 금액), 되돌림(입금 되돌림의 좌석·금액), 반환 좌석 | 매진되지 않은 회차는 R2 뒤에도 몇 주~몇 달 판다. 그 판매를 매일 쌓고, R3 판매 대금과 실시간 대비 대조의 골드 쪽을 이 합으로 낸다 | 날짜 × 회차 × 등급 × 결제사. 마감 실행기가 매일 전날(KST) 판매분을 넣는다 | 같다 | analytics §4.3·§4.4·§5.2, 기술 검토 높음-23 |
| `dim_event` | 회차 차원: 파트너, 공연 ID·장르, 공연장, 오픈·입장 시작·공연 시작·종료 시각, 정렬 방식, 배정 방식, 1인 한도, 로비 분, 결제사 지정, 판매 대상 좌석 수, 규모 등급, T-30분 수요 예측, 실제 등급 | 오픈 30분 전 스냅샷을 유지한다(킴볼 유형 0: 처음 값을 바꾸지 않는 방식). 규모 등급과 예측은 덮어쓰지 않아 예측 오차를 남긴다 | 회차. 실제 등급만 R1에 정한다 | `an_transform` | analytics §5.3, ADR-0078·0093·0118 |
| `dim_partner` | 테넌트 ID(`promoter_id`), 상호 | 대표자 성명 같은 개인정보는 넣지 않는다 | 덮어쓰기(킴볼 유형 1) | 같다 | analytics §5.3 |
| `dim_venue`·`dim_section` | 공연장, 구역 이름, 층·블록, 좌석 수 | — | 회차별 스냅샷 | 같다 | analytics §5.3 |
| `dim_tier` | 회차별 등급 이름·순위·가격 | — | 회차별 처음 값(유형 0) | 같다 | analytics §5.3 |
| `dim_date` | 날짜, 요일, 영업일, 공휴일 | 영업일 달력을 payment·settlement와 같은 것으로 써서 마감 시각을 계산한다 | 고정 | 같다 | analytics §4.1·§5.3 |
| `dim_pg`·`dim_pay_method` | 결제사, 결제 수단 범주 | — | 고정 | 같다 | analytics §5.3 |
| `dim_result` | 홀드·결제·입장 결과와 실패·거부 범주 | — | 고정 | 같다 | analytics §5.3 |
| `dim_bot_class` | 바로 통과, 추가 검증 통과, 추가 검증 실패, 차단, 허니팟 적중, 사후 라벨 봇 | 대기 중 재평가로 격리된 사람도 추가 검증 결과로 나눈다. 파트너 응답에는 쓰지 않는다 | 고정 | 같다 | analytics §5.3, ADR-0073 |
| `dim_assignment` | PICK·AUTO, 자동 배정 결과(FIRST, FIRST_SPLIT, SECOND, SECOND_SPLIT, 수동 전환) | — | 고정 | 같다 | analytics §5.3 |
| `dim_gate_zone` | 게이트 구역 | — | 회차별 | 같다 | analytics §5.3 |
| `gold.current_run` | 회차별 현재 판: 회차, `run_id`, 바꾼 시각 | delete+insert는 도중에 실패하면 모델이 잘못된 상태로 남을 수 있다. 판 바꾸기에서는 실패해도 현재 판이 그대로라 반쯤 지워진 회차가 보이지 않는다 | `ReplicatedReplacingMergeTree(바꾼 시각)`, 회차마다 한 행, 지표 뷰가 `FINAL`로 읽는다. 현재 판이 아닌 사실 행은 정비 때 경량 삭제 | `an_transform` 씀, 지표 뷰 | analytics §4.1·§5.5, ADR-0086 결정 8 |
| `gold.archive_manifest` | 아카이브한 파일 목록: 회차, 표, 경로, 행 수, SHA-256, 골드 스키마 판, `run_id`, 동결 시각 | manifest(파일 목록과 해시를 적은 명세)가 있는 회차만 '아카이브됨'이고, `archive.<표>` 뷰가 여기 있는 파일만 낸다. 다시 돌리면 행 수와 SHA-256을 확인하고 건너뛴다 | 작은 영구 표. 같은 내용을 회차 경로의 `manifest.json`에도 둔다 | `an_transform`(쓰기만, 지우기 없음) | analytics §5.5, ADR-0115 |
| `mtr_*` | 지표 뷰: 지표 사전(`metrics.yml`)의 지표를 현재 판 사실 행에서 계산한다 | 비율·분위수를 읽을 때 계산해 회차를 합쳐도 평균이 틀리지 않게 한다. 리포트 생성기는 자기 쿼리로 지표를 따로 계산하지 않는다 | 뷰 | `an_ops_reader`, `an_grafana_reader` | analytics §4.1·§5.2·§8.2 |
| `mtr_genre_ranking_daily` | 날짜 × 회차의 판매 좌석 수(사람 단위 행 없음) | 홈 장르별 랭킹 파일과 검색 인기순·자동완성 순서의 원천이다. 랭킹 게시 잡은 이 표만 읽고 실버·브론즈는 읽지 않는다 | 마감 실행기가 매일 dbt로 만든다 | `an_transform` 씀, `an_ranking_reader` 읽음 | analytics §8.5, ADR-0063·0094 |
| `mtr_demand_ratio` | 회차별 오픈 30분 전 구독 수와 실제 진입 인원(최근 2년, 사람 단위 행 없음) | 수요 예측 비율을 계산한다 | 골드 뷰 | ops-svc(`an_ops_reader`) | analytics §6.3, ADR-0078 결정 1 |
| `mtr_baseline_band` | 같은 실제 등급의 확정 회차(최근 2년, 해당 회차 제외)로 낸 기준선. n < 3이면 없음, 3~9는 범위, 10 이상은 중앙값과 사분위 | 같은 규모끼리 견주는 비교 기준이다. 연도 비교 기준선은 골드의 최근 2년에 `archive.<표>`의 그보다 오래된 회차를 합쳐 낸다 | 골드 뷰 | F12 판정, `an_ops_reader` | analytics §6.4, ADR-0115, 기술 검토 낮음-044 |
| 파트너 뷰(이름 정본에 없음, 열린 일 101번) | 파트너 판매 요약: 판매량, 매진 시각, 등급별 판매·매출, 환불 집계, 권고 문장 | 테넌트 필터를 서버가 강제하고, 판매 5건 미만 칸은 옆 칸과 합친다. 봇 범주·가명 값·다른 파트너와의 비교는 넣지 않는다 | 골드 뷰. R3 확정 뒤 게시 | `an_partner_reader` | analytics §8.4·§11 |
| `archive.<표>` | S3 분석 아카이브의 회차별 Parquet 파일을 `s3()` 표 함수로 읽는 뷰 | 2년보다 오래된 회차와의 비교에 쓴다. 행의 `_path`가 `gold.archive_manifest`에 있는 것만 낸다. 정의자 권한으로 만들어 읽는 사용자에게 S3 권한을 주지 않는다 | 뷰(데이터는 S3에 영구) | `an_ops_reader`, `an_grafana_reader` | analytics §5.5·§11, ADR-0115 |

사용자: `an_transform`(실버·골드 쓰기, 아카이브 파일 쓰기만), `an_ops_reader`(지표 뷰·F11·F12·`archive.<표>`), `an_partner_reader`(파트너 뷰), `an_ranking_reader`(`mtr_genre_ranking_daily`만), `an_grafana_reader`(비교 대시보드). 화면 읽기 사용자는 `readonly=1` 설정 프로필로 쿼리마다 10초·2GiB를 넘지 못하고, 1분에 쿼리 300개(`an_grafana_reader`는 120개)를 넘으면 거절된다.

### 5.4 `rt`: 관제 실시간 표

스트림 작업자 `ops-rt`가 원시 사건을 0.25초 묶음 비동기 삽입으로 싣고, ops-svc가 회차마다 0.5초에 한 번 매개변수 뷰(조회할 때 값을 넘겨 쓰는 뷰)로 읽으면서 `eventKey`로 중복을 지우고 센다(조회 시점 집계). 숫자는 잠정이고 확정 숫자(골드)로 고쳐 쓰지 않으며, 마감 때 판매 좌석·금액이 골드와 차이 0인지 대조한다. 사람 식별값(pid, 계정, 대기 참여, 구매 세션, 주문, 티켓 ID)은 싣지 않는다. 파티션은 사건 시각 월 단위(`rt.pulse`만 일 단위)이고, 이름과 TTL은이다.

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `rt.sale_event` | 판매류 사건: 원천(SEAT·ORDER·PAYMENT·TICKET), 종류, 좌석 ID·등급·구역, 금액(결제만), 주문의 `first_in_stage`, Kafka 파티션·오프셋 | 판매 좌석·판매 금액·확정 주문·발권·퍼널을 골드와 같은 규칙의 SQL로 세어, 원천 유실이 없으면 골드와 차이가 0이다. 한 회차의 좌석 사건은 한 파티션에 순서대로 와서 오프셋 순서가 사건 순서다 | `ORDER BY (event_id, source, event_key)`, `toYYYYMM(occurred_at)`, 400일(판매 기간과 R3 대조를 덮는 길이) | `rt_writer`(쓰기), `an_rt_reader`(읽기), `an_transform`(브론즈에서 다시 채우기·마감 대조) | streaming §4.2·§4.3·§4.7, ADR-0099, ADR-0146 결정 7 |
| `rt.queue_aggregate` | 파드별 1초 대기열 집계(`QueueAggregate`: 진입·입장·빠진 수) | 대기열 누적, 초당 수, 지금 대기 인원(진입 − 입장 − 빠진 번호)을 낸다 | `ORDER BY (event_id, second, event_key)`, 400일 | `rt_writer`, `an_rt_reader` | streaming §4.1·§4.3 |
| `rt.hold_attempt` | 홀드 시도 결과(HELD·CONFLICT·LIMIT·ERROR·RECENTLY_RELEASED), 등급, 세션 첫 홀드 표시 | 홀드 결과별 초당 수와 경합 패배율, 첫 홀드 퍼널을 낸다 | `ORDER BY (event_id, occurred_at, event_key)`, 400일 | 같다 | streaming §4.1·§4.3 |
| `rt.verdict` | 판정 종류(`TrustVerdict`, `shadow` false만) | 판정 종류별 초당 수와 잠정 추가 검증 격리율을 낸다 | `ORDER BY (event_id, occurred_at, event_key)`, 90일 | 같다 | streaming §4.1·§4.3 |
| `rt.pulse` | 심장 박동(`PipelinePulse`: 토픽, 파티션, 발행 시각) | `rt-pulse`가 1초마다 텔레메트리 토픽 셋의 모든 파티션에 넣은 것을 실어, 신선도와 파티션별 끊김을 잰다 | `ORDER BY (topic, kafka_partition, produced_at)`, `toYYYYMMDD(produced_at)`, 7일 | 같다 | streaming §3·§4.3 |
| `rt.v_cumulative(event_id)` | 누적을 지표·차원·값 행으로 돌려주는 매개변수 뷰 | 읽는 규칙을 뷰에 모으고 회차 ID로 정렬 키의 앞을 고른다. 파트너 판매 현황의 1분 값도 이 결과로 계산한다 | 뷰 | `an_rt_reader`(`force_primary_key = 1`, 조회마다 1초) | streaming §4.3 |
| `rt.v_bucket(event_id, from_ts)` | 1초 칸 | 끝난 칸만 그리고, 늦은 사건이 들어오면 다음 조회에서 고쳐 그린다 | 뷰 | 같다 | streaming §4.3 |
| `rt.v_freshness()` | 신선도 | 심장 박동으로 끝에서 끝까지의 신선도를 잰다 | 뷰 | 같다 | streaming §4.3·§4.5 |

사용자: `rt_writer`(`ops-rt`, `rt` 원시 표 쓰기만), `an_rt_reader`(ops-svc 관제, `rt`와 `bronze.brz_ref_seat_map` 읽기), `an_transform`(마감 대조 읽기와 `rt.sale_event` 다시 채우기).

### 5.5 `trust`: 행동 신호 원시 표

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `trust.behavior_raw` | 행동 신호 원시(`BehaviorSignal`: pid, 기기 가명, 회차, 네트워크 분류, ASN, 브라우저가 낸 요약값, 시각). 여정 ID `journeyId`는 싣지 않는다. 화면은 `LOBBY`·`EVENT_DETAIL`만 싣는다(docs/features/bot-defense.md §14·§4.1) | 대기 중 재평가가 쓰는 탐지 자료다. 분석 저장소는 행동 신호를 싣지 않고, 여정을 잇는 일은 조사 저장소 `inv`만 한다. 회차 가명과 이을 키가 없어 연구 갈래 내보내기도 읽지 않는다 | `(event_id, ts)`, `toYYYYMMDD(ts)`, 30일 TTL(30일 보존과 맞춘 일 파티션), 복제 엔진 | `trust_raw_writer`(`trust-reassess`)가 쓴다. 판정 근거 키 `tr:vb`를 잃었을 때 지울 차단 기기 키를 여기서 찾는다 | streaming §5.4, data §6, bot-defense §12, analytics §11 |

docs/data.md §6 '봇 의심 판정 라벨(허니팟 적중, 표본 검토, 사후 이상 탐지 라벨)' 행은 표본 검토 원장(세션 ID와 판정 플래그)을 ClickHouse 시계열 표에 두고 30일이 지나면 세션 ID를 지워 집계만 남긴다고 적지만, 그 표의 이름은 없다(열린 일 101번). 같은 판정 사건의 사본인 관제 `rt.verdict`(세션 ID 없음)와 실버 `slv_trust_label`(회차별 가명)은 90일이다(docs/features/bot-defense.md §14, analytics §5.4).

### 5.6 `inv`: 부정 예매 조사 저장소

부정 예매 사후 조사(판매가 끝난 뒤 실제 기록으로 한 사람이나 조직이 여러 계정으로 산 표를 묶어 찾는 일)의 원천이다. 가명 처리를 하지 않고 실명 계정·원문 IP를 그대로 담으므로 분석 저장소·`rt`·법정 접속기록 DB와 따로 두고, 조사 갈래와 연구 갈래를 잇는 키·권한·파일을 두지 않는다(ADR-0171 결정 2). 적재는 `inv-ingest`만 하고, 공통 물리 규칙은 `ReplicatedReplacingMergeTree`, `PARTITION BY event_id`, 정렬 키 `(event_id, 아래 키 칸)`, 행마다 `retain_until`(그 회차 공연일 + 30일)과 `ingested_at`(적재 시각)이다. 지우기는 ops-svc 파기 작업 `inv-partition-purge`가 하루 한 번 보존이 끝난 회차 파티션을 `DROP PARTITION`으로 지우는 것이고, `TTL retain_until DELETE`는 보조다. TTL은 백그라운드 병합 때 지워져 지우는 때가 보장되지 않기 때문이다(ADR-0173 결정 7).

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| `inv_request` | 조사 경로(대기열·구매·양도)를 지난 요청 하나: 시각, 회차, 여정 ID(요청에 있을 때), 게이트웨이, 경로 종류, 상태, 계정, pid, 원문 IP, ASN, 네트워크 분류, JA4(암호화 연결을 시작할 때 보내는 인사말의 모양), 끝단 봇 라벨 | 서비스가 원문 IP를 적재해 조회하는 저장소는 법정 접속기록 DB와 이 표 두 곳이다(AWS WAF 로그와 증거 묶음에도 원문 IP가 든다, data §2 '원문 IP의 자리'). 목적이 달라 서로 복사하지 않고 같은 요청은 `request_id`로 대조만 한다 | 키 `request_id`, 보존 `retain_until` | `inv_ingest` 씀, `inv_reader`(ops-svc 조사 모듈) 읽음 | data §2 '부정 예매 사후 조사의 표', streaming §6.4, ADR-0171 결정 1 |
| `inv_step` | 여정의 단계 사건 하나(QUEUE_ENTER·ADMIT·HOLD_TRY·HOLD_END·PAY_TRY·ORDER·SALE·TRANSFER·ENTRY_SCAN·CANCEL)와 pid·계정·대기 참여·구매 세션·주문·티켓·좌석·잡은 시각·결과·결제 수단 연결값·카드 BIN | 한 사람이 회차에 들어와 나갈 때까지 밟은 일을 실명 기록으로 잇는다 | 키 `source_key`(원천 `eventKey`와 단계) | 같다 | data §2 같은 절, streaming §6.4 |
| `inv_behavior` | 화면별 행동 요약 하나(LOBBY·EVENT_DETAIL·SEAT·PAYMENT, 원시 좌표 없음) | 세션 하나가 사람 입력인지 자동화인지 보는 데만 쓴다. 계정끼리 견주거나 묶음 잇기에 넣지 않는다(ADR-0173 결정 5) | 키 `event_key` | 같다 | data §2 같은 절, streaming §6.4 |
| `inv_link` | 여정·사람·계정과 연결 값 하나의 짝(PID·ACCOUNT·DEVICE·CONTACT·PAYMENT_METHOD·IDENTITY_CONFLICT), 출처, 처음·마지막 본 시각 | 다른 계정이 같은 기기 가명을 써도 행이 합쳐지지 않게 계정·pid·여정을 정렬 키에 넣는다. 여정·기기 가명이 빈 행은 읽는 쪽이 (회차, pid)로 이 표와 잇는다 | 키 `kind`·`value`·`account_id`·`pid`·`journey_id` | 같다(계정의 연결 값은 identity-svc `BatchGetInvestigationRefs`로 받아 싣는다) | data §2 같은 절, streaming §6.4 |

사용자: `inv_ingest`(`inv` 표에 `INSERT`만), `inv_reader`(ops-svc 조사 모듈, `SELECT`만), `inv_purger`(파기 작업, `DROP PARTITION`과 파티션 목록 읽기만), 마이그레이션 역할(표 만들기·바꾸기·TTL). 세 사용자는 다른 데이터베이스에 권한이 없고, 분석 사용자·`rt_writer`·`trust_raw_writer`·접속기록 사용자는 `inv`에 권한이 없다.

### 5.7 법정 접속기록 DB

통신비밀보호법 시행령 §41②2호를 준용해(POL-025) 3개월 보관하는 시스템 접속기록(접속 일시, 원문 IP, 단말 정보)을 업무 DB와 물리적으로 나눠 둔 데이터베이스다. 데이터베이스 이름과 표 이름은 정본에 없다.

| 표 | 담는 것 | 왜 따로 두나 | 키·정렬·보존 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| 접속기록 표(이름 정본에 없음, 열린 일 101번) | 게이트웨이 접근 로그의 법정 사본(일시, 원문 IP, 단말 정보, 요청 경로·상태, 요청 ID)과 identity-svc 접속기록 줄(로그인·재인증·로그아웃·토큰 갱신, 파드별 일련번호 `seq`) | 법령이 보존을 요구해 잃으면 의무를 지키지 못하는 2등급 기록이라, 잃지 않는 갈래(읽은 위치 저장, 디스크 큐, 끝없는 재시도, 원천 건수 대조)로 싣는다. 조사 칸(토큰의 `sub`·`pid`·`jny`, JA4, WAF 라벨)은 지운 뒤 싣는다 | ReplicatedMergeTree, `PARTITION BY toYYYYMMDD(ts)`(약 92개), `ORDER BY (ts)`, 원문 IP 조회용 Bloom Filter 건너뛰기 색인, 3개월. 하루 파티션 사본을 S3에 둔다(§6) | `al_ingest`(에이전트 수집기, `INSERT`만), `al_admin_reader`(ops-svc, 행 정책으로 관리 계정 줄만 읽어 매일 감사 저장소로 옮겨 최소 2년), `al_investigation`(수사 대응, 사람마다 개인 계정) | data §6 '시스템 접속기록', observability §7·§9, ADR-0076 결정 7, ADR-0077 결정 8, ADR-0089, ADR-0146 결정 6, 기술 검토 높음-21 |

지우기·표 바꾸기는 따로 둔 마이그레이션 역할만 한다. 이 DB와 30일 행동 신호가 들어 있어 ClickHouse 일 백업은 7일만 둔다(ADR-0053). 조사 저장소 `inv`도 그 백업에 들고, 복원하면 `inv-partition-purge`의 파기를 다시 적용한다(소유자 결정 2026-11-11, open-items 97번).

헷갈리기 쉬운 것:

- **`rt`와 `gold`**: 둘 다 판매 좌석·금액을 센다. `rt`는 원시 사건을 읽을 때 세는 잠정 숫자(관제·파트너 판매 현황)이고, `gold`는 마감 단계 R0~R3를 거친 확정 숫자(리포트·결정)다. 다른 표에 두고 섞지 않는다(ADR-0052 결정 1).
- **`trust.behavior_raw`와 `inv_behavior`**: 같은 `telemetry.behavior`에서 온다. 앞의 것은 탐지용 가명 기록(30일, `journeyId` 없음)이고, 뒤의 것은 조사용 실명 갈래 기록(공연일 + 30일, `journeyId` 있음)이다.
- **원문 IP를 적재해 조회하는 두 곳**: 법정 접속기록 DB(3개월, 수사 대응)와 `inv_request`(공연일 + 30일, 부정 예매 조사)다. 둘 사이에 복사하지 않는다. 이 밖에 AWS WAF 로그(90일)와 조치한 사건의 증거 묶음(증거 버킷)에도 원문 IP가 든다(§6 표, data §2 '원문 IP의 자리').
- **없어진 `rt` 표**: Flink 때의 `rt.cumulative`·`rt.bucket`·`rt.seed`는 ADR-0099로 없앴다. 지금은 원시 표 다섯과 매개변수 뷰 셋이다.

이 절을 쓸 때 본 정본: docs/data.md §1(ClickHouse 행)·§2('부정 예매 사후 조사의 표')·§6(시스템 접속기록, 행동 신호 원시, 봇 의심 판정 라벨, 분석 가명 사건, 조사 저장소 행), docs/features/analytics.md §2·§3.1~§3.5·§4.1~§4.4·§5.1~§5.5·§6.3·§6.4·§8.2·§8.4·§8.5·§10.4·§11·§12, docs/streaming.md §1·§3·§4.1~§4.7·§5.4·§6.1~§6.4, docs/observability.md §7·§9, docs/infra.md §6, docs/infra-handover.md §3.2·§6.1, docs/security/secrets-and-keys.md '데이터 저장소 접속 자격 증명', docs/features/forensic-replay.md '조사 저장소' 부분, ADR-0042·0052·0086·0099·0115·0146·0171·0173.

## 6. S3와 CDN 원본

S3(AWS의 파일·객체 저장소)는 화면이 CDN CloudFront로 받는 공개 원본과, 분석·백업·법정·감사·증거 기록을 두는 비공개 버킷으로 나뉜다. 공개 원본에는 개인정보 없는 파일만 두고, 분석 레이크와 리포트 버킷에는 원시 개인정보를 두지 않으며, 저장소 백업은 따로 둔 백업 버킷에 SSE-KMS(키 보관 서비스 KMS의 키로 하는 서버 쪽 암호화)로 두고 백업 역할만 읽는다(ADR-0053). 분석 아카이브와 백업 버킷은 버전 관리를 켜고, 개인정보가 들 수 있는 버킷은 지우거나 덮어쓴 객체의 옛 판을 7일 뒤 지우며, Object Lock(정한 동안 누구도 지우거나 덮어쓰지 못하게 하는 잠금) 버킷은 그 법정·감사 보존 기간을 따른다(docs/infra.md §6).

| 버킷·위치 | 담는 것 | 왜 따로 두나 | 보호·보존 | 쓰고 읽는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| 공개 정적 객체: 회차 좌석맵 파일(`/v1/events/{eventId}/seatmap-layouts/{layoutVersion}.json`) | 공연장 캔버스·무대 도형, 구역 도형·라벨 위치·등급, 좌석 좌표. 배치 버전이 이름에 든다 | 배치를 바꾸면 새 이름으로 내고 옛 이름의 파일은 바꾸지 않아 CDN에 오래 캐시한다(`immutable`) | 공개이고 개인정보가 없다. 보존 기간은 정본에 없음 | core-svc catalog(게시), 좌석 Worker(HTTP 캐시로 받는다) | data §1, ADR-0063, frontend §3.2 |
| 공개 정적 객체: 장르별 랭킹 파일(`/v1/home/rankings.json`) | 장르마다 최대 10위 순위와 판매 상태, 기준일 `basisDate`. 판매 매수 값·파트너별 수치·개인정보는 담지 않는다 | 홈 랭킹을 확정 숫자로 하루 한 번 만든 정적 파일로 낸다. 실패하면 직전 파일을 그대로 둔다 | 공개, 매일 1개. 2일 넘게 묵으면 홈이 그 섹션을 숨긴다 | 랭킹 게시 잡 `ranking-publisher`(쓰고 경로·홈 캐시 태그 무효화) | data §1, analytics §8.5, ADR-0063 |
| 공개 정적 객체: 공연 포스터·상세 이미지와 홈 배너 파생본 | 폭 320·640·960·1,280px × AVIF·WebP | 올릴 때 한 번 만들고 화면은 `srcset`으로 폭을 고른다. 화면 앱 서버의 이미지 최적화는 쓰지 않는다 | 공개. 메타데이터를 지운 파생본만 둔다 | 이미지 처리 작업 `image-worker`가 만들고 core-svc catalog가 확인한 뒤 게시 | data §1, frontend §5.14.1, 기술 검토 중간-068 |
| 공개 정적 객체: 후기 사진 파생본 | 목록 240px·보기 긴 변 1,280px × WebP | 원본을 비공개 격리 위치에서 검사하고 다시 인코딩해, 촬영 위치를 포함한 메타데이터를 지운 파생본만 공개한다 | 공개. 후기를 지우면 파생본을 지우고, 가리면 공개 위치에서 내려 비공개로 둔다(둘 다 CDN 무효화) | core-svc review(게시·삭제) | data §1·§6, ADR-0066 |
| 공개 정적 객체: 대기열 파일 대체 원본(`queue/{eventId}/fallback/…`, `queue/{eventId}/shuffle/…`)과 매진 페이지 | 대기 상태 파일 사본, 셔플·묶음 결과 파일, 매진 페이지 | 원본에 오류(500·502·503·504, 연결 2초)가 나면 CloudFront 원본 그룹이 요청마다 이 사본으로 넘긴다. 회차별 접두사로 접두사당 초당 PUT 3,500건 기준 안에 둔다 | 공개. 보존 기간은 정본에 없음 | queue-svc(대체 경로 사본), admission-ctrl 리더(셔플 결과 파일 게시), RB-04(사본 고정 전환) | data §1, queue-admission §2·§4, infra §4.1, ADR-0058·0078 |
| 공개 정적 객체: 화면 앱 정적 파일 | 웹 정적 자산, 대기실 경량 셸 `/_q/shell.{locale}.html`, 관제 콘솔(`console.peaket.example`)과 그 안의 포렌식 리플레이 페이지 `/forensics/`, 스캐너 PWA(`scanner.peaket.example`) | 앱 서버 없이 CDN 배포에서 바로 낸다 | 공개(관제 콘솔 배포는 웹 ACL이 허용 IP만 받는다). 보존 기간은 정본에 없음 | CloudFront 배포 `www`·`console`·`scanner` | infra §4.1·§9 '관제 입구 경로', forensic-replay 배포 행, ADR-0079 결정 2 |
| 공개 게시 버킷(`/transparency/`) | 서명한 공개 감사 체크포인트(해시·번호·건수·시각·서명·공개 타임스탬프 증명) | 운영 감사 로그가 고쳐지지 않았음을 누구나 검증하게 한다. 잎 솔트는 감사 저장소에만 둔다 | Object Lock 컴플라이언스, 7년 | 게시 잡 `audit-anchor`, 공연 페이지 배포 `/transparency/` | data §6, observability §9, ADR-0075 |
| 격리 버킷(비공개) | 올린 원본 파일: 공연 이미지·홈 배너·후기 사진 원본, 외부 되팔이 게시물 캡처, 법적 요청의 요청서·공문 PDF | 믿을 수 없는 출처의 파일을 악성 코드 검사가 '위협 없음'일 때만 다음 단계로 넘긴다 | 비공개. 후기 사진 원본은 파생본을 만든 뒤 바로 지운다. 세 갈래가 한 버킷인지는 정본에 없음 | `image-worker`(읽기), ops-svc 조사 모듈(캡처), ops-svc 법적 요청(공문) | data §1·§6, asvs/catalog-review 5.4.3, ADR-0159 결정 9, infra §9 '증거 버킷' |
| 이미지 비공개 준비 위치 | `image-worker`가 만든 파생본(게시 전) | core-svc가 결과를 확인한 뒤에만 공개 위치로 게시한다 | 비공개. 이름은 정본에 없음 | `image-worker`(쓰기), core-svc(게시) | data §1 |
| 분석 수집 버킷 `peaket-analytics-intake` | 회차 기준 자료, 운영 기록 코드, 부정 예매 사건 집계, 비용 파일 | 서비스 경계를 넘지 않게 원천 서비스가 파일을 쓰고 마감 실행기가 `s3()`로 브론즈에 싣는다. 개인정보가 없어 가명 처리가 필요 없다 | 개인정보 없음, 공개 접근 차단 | core-svc·ops-svc·비용 내보내기 잡(쓰기), `an_intake`(읽기) | data §1, analytics §3.2, 기술 검토 낮음-042 |
| 분석 아카이브 `peaket-analytics-archive-<환경>` | 동결한 회차 골드: 회차·표마다 Parquet 파일 하나(`gold/<표>/open_month=<YYYY-MM>/event_id=<회차>/run_id=<판>.parquet`)와 `manifest.json` | 2년 골드보다 오래 두되, 한 번 쓴 파일을 덮지 않고 SHA-256으로 대조해 '바뀌지 않음'을 지킨다. Iceberg 표·Glue 카탈로그는 2026-10-28에 뺐다 | 영구, 버전 관리, 도쿄 교차 리전 복제, SSE-KMS 분석 데이터 키. 마감 실행기는 쓰기만 하고 지우지 못한다 | `an_transform`(쓰기), `archive.<표>` 뷰(읽기) | data §1, analytics §5.5, ADR-0115 |
| 리포트 버킷 `peaket-analytics-reports` | 공연 리포트 Markdown·JSON(`reports/{eventId}/{stage}.md`) | 지표 뷰와 F11·F12만 읽어 만든 파일을 API로만 내준다 | 원시 개인정보를 두지 않는다(ADR-0053) | ops-svc 리포트 생성기 | data §1, analytics §8.2 |
| ASN 분류표 버킷(서울) | ASN을 호스팅·프록시·그 밖으로 나눈 파일(개인정보 없음) | trust-svc는 IP로 ASN을 찾지 않고 CloudFront가 붙인 ASN 헤더와 이 표로 네트워크 유형을 정한다. queue-svc도 축소 운영의 IP 한도에 읽는다 | 공개 접근 차단, 버전 관리, 하루 한 번 새 판 | trust-svc 작업(쓰기만), trust-svc·queue-svc 파드(시작 때와 1시간마다 읽기) | infra-handover §6.1, bot-defense §3.1 |
| ops 버킷(온세일 일정 파일) | `ops-calendar/upcoming-onsales.json`: 앞으로 7일 안의 승인된 회차·오픈 시각·규모 등급과 판 번호(개인정보 없음) | 변경 동결 창 계산이 ops-svc를 부르지 않고 이 파일을 읽게 해, ops-svc를 업무 gRPC를 받는 쪽으로 만들지 않는다 | 10분마다와 일정이 바뀔 때 새로 쓴다. 보존 기간은 정본에 없음 | ops-svc(쓰기), `freeze-calendar`·배경 작업 일정기(읽기) | devops §8.2, ADR-0145 |
| 백업 전용 버킷 | 저장소 정기 백업 스냅샷(ClickHouse 하루 1회 원격 스냅샷 등) | '원시 개인정보 저장 금지'는 분석 레이크와 리포트 버킷의 규칙이라, 백업은 따로 두고 백업 역할만 읽게 한다 | SSE-KMS, 도쿄 교차 리전 복제(도쿄 키로 다시 암호화). 원시 IP가 든 ClickHouse 백업은 7일 | 백업 작업(쓰기), 백업 역할(읽기) | data §1, infra §6, infra-handover §6.1, ADR-0053 |
| 접속기록 사본 버킷 | 법정 접속기록의 하루 파티션 Parquet 사본. 파일의 SHA-256과 행 수가 일 해시 앵커다 | ClickHouse 7일 백업이 덮지 못하는 3개월 안의 날짜를 되살린다(RB-38) | Object Lock 준수 모드, 저장소 암호화 KMS 키, 그 날짜의 3개월 보존 + 7일. 다음 날 06:00까지 없으면 SEV2 | 내보내기 잡 `access-log-export`(매일 04:00, 쓰기만), 복원 역할(읽기만) | data §1·§6, infra §6, 기술 검토 높음-21 |
| 감사 앵커 버킷 | 감사 체인 앵커(5분마다), 접속기록 사본의 일 해시 앵커, ops-svc가 멈췄을 때 런북 Job이 쓰는 명령 묶음(가명 참조와 역할만) | 감사 기록을 고치거나 지우면 체인과 앵커로 드러나게 한다. 운영 감사 로그의 매일 사본도 S3 Object Lock(WORM) 저장소에 둔다(docs/infra.md §6) | S3 Object Lock, 7년 | ops-svc 감사 체인 작업, 비상 런북 Job | data §6, observability §9, ADR-0053·0073·0075, ADR-0149 결정 5 |
| 파기 감사 로그 사본 버킷 | 파기 감사 로그 사본(대상 ID는 40일, 그 뒤에는 파기 사실(종류·건수·시각)만) | 백업에서 복원할 때 복원 시점 뒤의 파기를 다시 적용한다(RB-10) | Object Lock, 도쿄 교차 리전 복제 | 파기 잡(쓰기만), 복원 때만 읽기 | infra-handover §6.1, infra §6, 기술 검토 중간-070 |
| 증거 버킷 | 조치한 부정 예매 사건의 증거 묶음 파일(원문 IP가 든 조사 기록 포함), 외부 되팔이 게시물의 캡처 원본·보기용 사본 | 분쟁·수사가 언제 끝날지 미리 알 수 없어 객체마다 법적 보존(풀 때까지 누구도 지우지 못하게 하는 표시)을 건다 | 공개 차단, 버전 관리, SSE-KMS(증거 저장소 키), Object Lock 법적 보존 + 버킷 기본 준수 모드 30일, 교차 리전 복제는 하지 않는다. 분쟁·수사·이의가 끝난 뒤 30일(없으면 조치 + 1년)에 파기 | ops-svc 조사 모듈(넣기·읽기), 파기 작업(법적 보존 풀기·판 지우기) | infra §6·§9, data §6, ADR-0171 결정 5·8 |
| 진단 증거 버킷 | 치명 오류 보고서, 힙 스냅샷, DB·Redis 순간 상태 | 개인정보·토큰이 섞일 수 있어 P1(보호 등급 가운데 가장 엄격한 '인증·연계 기밀') 기준으로 다루고 외부 서비스로 보내지 않는다 | 전용 KMS 키(복호화는 긴급 접근 역할만), 공개 차단·버전 관리, 14일(인시던트에 묶이면 30일까지) | 서비스(자기 접두사에 쓰기만), 증거 수집기. 읽기는 CloudTrail S3 데이터 이벤트로 남긴다 | observability §9, infra §9, ADR-0070 |
| 관측 백엔드 | Mimir 지표(원본 90일·5분 집계 13개월), Loki 로그(30일), Tempo 요청 기록(14일, Parquet 블록), Pyroscope 프로파일(7일) | — | 저장소 KMS 암호화 | 수집기, Prometheus, 서비스(Pyroscope SDK), Grafana | observability §9, infra-handover §3.2·§6.1, ADR-0076·0077 |
| AWS WAF 로그 버킷(`aws-waf-logs-` 이름) | 차단·세기·챌린지·CAPTCHA 판정 로그. 허용 판정은 남기지 않고, 쿼리 문자열과 `Cookie`·`Authorization` 헤더는 가린다 | — | SSE-KMS, 90일. CloudFront용 웹 ACL 로그를 서울 버킷에 받을 수 있는지는 확인 필요(open-items 50번) | AWS WAF | observability §9, infra §9, 기술 검토 중간-025 |
| 관리 계정 로그 버킷 | CloudTrail 조직 추적 | — | Object Lock, 로그 파일 무결성 검증. 관리자 접속기록 2년, 권한 부여·변경·말소 이력 3년 | CloudTrail | devops §9.2, observability §9, NFR-017 |
| S3 감사 버킷 | pgAudit 세션 기록(운영 DB 긴급 조회의 감사 기록, 서울 Firehose를 거쳐), 릴리스마다 SBOM(소프트웨어 구성 목록) 사본 | — | pgAudit은 Object Lock, 2년 이상. SBOM 사본은 버전 관리. 둘이 같은 버킷인지와 버킷마다의 잠금·보존은 정본에 없음(열린 일 103번) | Firehose(구독 필터), 릴리스 작업 | observability §9, devops §4.4, ADR-0146 |
| Object Lock 없는 감사 버킷 | 비상 런북 때의 관리 계정 대응 파일 | 감사 앵커 버킷의 명령 묶음에는 가명 참조와 역할만 싣고, 관리 계정 ID 대응은 여기 따로 쓴다 | ops-svc가 복구되면 `command_actor`에 넣은 뒤 지운다 | 비상 런북 Job, ops-svc | ADR-0149 결정 5 |
| 성능 장부 원본 버킷 | 측정 실행의 큰 원본(지표 CSV·트레이스·Grafana·stdout 로그) | Git에는 작은 파일과 해시만 두고 큰 원본은 버킷에 둔다. 그날의 `SHA256SUMS`를 하루 한 번 OpenTimestamps로 고정해 뒤의 변경이 드러나게 한다 | 영구, 버전 관리, S3 원격 백업 | 측정 실행(`manifest.json`의 `raw_uri`) | perf-ledger §2·§9, observability §9, 기술 검토 낮음-056 |
| 인프라 코드 상태 버킷 | Terraform(인프라를 코드로 만드는 도구) 상태 파일. 계정·환경·구성 요소마다 키를 나눈다 | — | 버전 관리, KMS 암호화, 잠금은 S3 잠금 파일(`use_lockfile`) | Terraform 계획·적용 | devops §9.1 |

헷갈리기 쉬운 것:

- **백업 전용 버킷과 접속기록 사본 버킷**: ClickHouse 백업은 7일만 두어 3개월 보관 의무를 덮지 못한다. 그래서 법정 접속기록만 하루 파티션 사본을 따로 Object Lock 버킷에 둔다.
- **격리 버킷과 증거 버킷**: 격리 버킷은 검사 전 원본을 받는 곳이고, 증거 버킷은 검사를 통과한 캡처와 증거 묶음을 법적 보존으로 잠가 두는 곳이다.
- **분석 아카이브와 리포트 버킷**: 아카이브는 동결한 골드 표의 파일(ClickHouse 뷰로 다시 읽는다)이고, 리포트 버킷은 사람이 읽는 리포트 문서다.

## 7. 브라우저·기기 안 저장소

브라우저 안 저장소에는 docs/frontend.md §3.12 표에 있는 값만 두고, 그 표에 없는 값은 저장하지 않는다(ADR-0079 결정 5). 이름·전화·이메일·주소·계좌번호·카드 값·결제사 토큰·인증 앱 코드·비밀번호·문의·신고·소명 본문·본인확인 결과 값은 브라우저에 두지 않는다. 기기 서명용 개인키는 WebCrypto(브라우저가 주는 암호 기능)로 꺼낼 수 없게(`extractable=false`) 만들어 IndexedDB(브라우저 프로필 안의 데이터 저장소)에만 두는데, 스크립트가 꺼낼 수 없을 뿐 하드웨어에 보관하는 것은 아니다(ADR-0050). 표의 localStorage는 출처마다 남는 작은 키-값 저장소, sessionStorage는 탭을 닫으면 지워지는 저장소, Dexie는 IndexedDB를 감싸는 라이브러리, 서비스 워커는 페이지 뒤에서 돌며 오프라인 응답 등을 맡는 스크립트다. 괄호의 P1·P2는 보호 등급이다(P1 인증·연계 기밀, P2 일반 개인정보, docs/security/data-classification.md).

| 저장소·키 | 담는 것 | 왜 따로 두나 | 수명·지우는 때 | 쓰는 곳 | 근거 |
| --- | --- | --- | --- | --- | --- |
| IndexedDB `peaket-wallet`(`tickets`·`keys`·`meta`) | 오프라인 티켓 표시 값(회차, 좌석 표시, 게이트 구역, 상태, 공연명·장소·시각, 양도·취소 기한, `keyId`), 기기 키(ECDSA P-256 `CryptoKey`, `extractable=false`), 마지막 동기화 시각. 이름·연락처는 없다(P2) | 인터넷 없이도 기기 안에서 회전 QR을 서명해 그린다. 공개키만 등록 때 서버에 보낸다 | 공연 끝 + 7일. 로그아웃해도 남기고, '이 기기의 티켓 QR도 지우기'를 고르거나 키를 폐기·재발급하면 그 티켓을 지운다 | 모바일 월렛 PWA | data §1·§6, frontend §3.7·§3.12, offline-gate, ADR-0050 결정 1 |
| Cache Storage `wallet-shell-{판}` | 월렛 셸 HTML·JS·CSS·글꼴(개인정보 없음) | 셸이 캐시에 있어야 오프라인에서 바로 열린다(없으면 '연결이 필요합니다') | 다음 판까지. 새 판 활성화, 킬 스위치, 티켓 QR 지우기 선택 때 | 월렛 서비스 워커(Serwist) | data §1, frontend §1.5·§3.12, offline-gate |
| Dexie `peaket-scanner`(`meta`·`deviceKey`·`tickets`·`keys`·`revoked`·`entryState`·`cursor`·`telemetry`·`session`) | 기기 이름·배정·시계 보정, 기기 키(DPoP 서명용 `CryptoKey`, `extractable=false`)와 공개키 지문, 회차 목록(티켓별 구역·좌석 표시·상태·유효 `keyId`), 검증용 공개키, 폐기 keyId, 입장 상태, 변경분 커서, 판정 지연 표본, 현장 스태프 토큰. 관람객 이름·연락처는 받지도 두지도 않는다(P2) | 현장 망이 끊겨도 스캐너가 스스로 입장을 판정한다 | 목록·키·폐기·입장 상태는 회차 끝 + 24시간, 커서는 회차 끝, 텔레메트리는 보낸 뒤 바로, 기기 키는 기기 폐기·다시 등록 때(로그아웃해도 남는다), 스태프 토큰은 로그아웃(업로드를 비운 뒤)·유효 기간 끝 | 스캐너 PWA | data §1, frontend §3.8·§3.12, offline-gate §6.1 |
| Dexie `peaket-scanner-queue`(`scanQueue`) | 오프라인 스캔 사건(`ScanEvent` 전체, ID UUIDv7) | 크롬 121부터 IndexedDB 쓰기의 기본 내구성이 relaxed라 배터리가 갑자기 꺼지면 통과시킨 마지막 기록을 잃을 수 있다. 그래서 이 표만 따로 DB로 나눠 `chromeTransactionDurability: 'strict'`로 열고, 통과 화면은 이 쓰기가 끝난 뒤 띄운다 | 업로드 확인(`acceptedIds`) 뒤 7일. 기기 분실·고장으로 잃는 기록은 남는 위험이다 | 스캐너 PWA(화면과 서비스 워커 업로드) | data §1, frontend §3.8·§3.12, 기술 검토 중간-059 |
| IndexedDB `peaket-purchase`(`sessions/{jti}`) | 구매 세션의 요청 인증 HMAC `CryptoKey`(추출 불가), 일련번호, 만료(P1) | 팬 쿠키와 입장 토큰을 함께 빼 간 공격자가 이 키 없이는 구매 세션 요청에 서명하지 못하게 한다. 탈취 재현 시험(S-T16)이 막는 피해가 방해 수준뿐으로 나오면 이 장치가 빠진다(ADR-0124) | 구매 세션. 세션 끝·로그아웃·만료, 앱 시작 때 만료 항목 | 소비자 웹 예매 단계(Web Locks `ps:{jti}`로 일련번호 순서를 지킨다) | frontend §3.12·§5.3, seat-hold §2, ADR-0050 결정 8, ADR-0124 |
| IndexedDB `peaket-push`(`pending`) | '다시 등록 필요' 표시와 브라우저가 바꾼 새 Web Push 구독(구독 주소, `p256dh`·`auth`, `expirationTime`), 적은 시각(P2) | 서비스 워커는 액세스 토큰을 새로 받지 못할 수 있어 직접 등록하지 않고, 다음에 열린 로그인 화면이 등록한다 | 등록(`POST /v1/push-subscriptions`) 성공 때, 로그아웃 | 웹 푸시 서비스 워커 `/push/sw.js`와 화면 | frontend §3.12·§5.4, notify §3.4 |
| IndexedDB `peaket-forensics`(`scenarios/{시드}`) | 합성 시나리오 사건(개인정보 없음) | — | 사용자가 지울 때까지([캐시 지우기], 사이트 데이터 삭제) | 포렌식 데모 출처 | frontend §3.12, ADR-0080 |
| localStorage `peaket.device` | `deviceId`(CSPRNG 128비트, base64url 22자)(P2, 기기 식별값) | 봇 판정의 기기 신뢰도는 이 값을 기기 가명으로 바꿔 쌓는다 | 사용자가 지울 때까지(사이트 데이터 삭제) | 소비자 웹 | frontend §3.12, queue-admission §7 |
| localStorage `peaket.queue.{eventId}` | 참가 토큰, 사전 검증 토큰과 발급 시각, 대기표, 순번·구간, 저장 시각(P2) | — | 회차 판매 종료까지. 로그아웃, 대기 취소, 410, 판매 종료, 앱 시작 때 2일이 지난 항목 | 대기실 경량 페이지 | frontend §3.2·§3.12 |
| localStorage `peaket.clock` | 서버 시각 보정값(밀리초 차), 표본 시각, 왕복 | 서버와 견주는 시각(셔플 공개 시각, 홀드 만료, 카운트다운)을 보정한 시계로 계산한다. 대기 중에 다시 연 탭은 입장 확정 전까지 대기열 API를 부르지 않아, 30분 안이면 이 값을 그대로 쓴다 | 30분. 앱 시작 때 30분이 지난 값, 로그아웃 | 소비자 웹 | frontend §3.3·§3.12, ADR-0110 |
| localStorage `peaket.autoassign.{eventId}` | 자동 배정 희망 조건(등급 ID·매수·휠체어석·분리 허용) | 차례가 오면 사람 조작 없이 보내므로 잃으면 안 된다 | 판매 종료까지. 로그아웃, 배정 확정, 판매 종료 | 소비자 웹 | frontend §3.11·§3.12 |
| localStorage `peaket.recentSearches` | 최근 검색어 최대 10개 | 이 기기에만 두고 서버는 수집하지 않는다 | 사용자가 지울 때까지(하나씩·전체 지우기). 비로그인 상태에서도 써서 로그아웃 때 지우지 않는다 | 소비자 웹 검색 | data §1, frontend §3.12 |
| localStorage `peaket.wishQueue` | 오프라인 찜·해제 대기(공연 ID, 동작, 시각. 같은 공연은 마지막 동작 하나) | 끊긴 동안 누른 찜을 보낼 때까지 둔다 | 보낸 뒤, 로그아웃 | 소비자 웹 | frontend §3.11·§3.12, ADR-0093, 기술 검토 낮음-060 |
| localStorage(관제 출처) `peaket.console.ui` | 접은 위젯, 표 열 너비, 한 글자 단축키 켬, 화면 테마 | — | 사용자가 지울 때까지. 로그아웃 정리 루틴이 지운다(관제 로그아웃 응답은 교차 출처라 `Clear-Site-Data`로 지우지 못한다) | 관제 콘솔 | frontend §3.12, 기술 검토 중간-067 |
| sessionStorage `peaket.queue.{eventId}.firstAhead` | 대기 화면에서 처음 받은 앞 인원 | 진행 막대를 '(처음 앞 인원 − 지금 앞 인원) ÷ 처음 앞 인원'으로 그린다 | 탭(탭 닫힘) | 대기실 경량 페이지 | data §1, frontend §3.4·§3.12, ADR-0063 |
| sessionStorage `peaket.admission.{eventId}` | 입장 토큰, 서버 ECDH 공개키(JWK), 좌석맵 파일 경로, 받은 시각(P1, 구매 세션 자격) | 대기실에서 좌석 화면으로 전체 이동할 때 넘긴다 | 구매 세션. 세션 끝·로그아웃·만료 | 대기실 → 좌석 화면 | frontend §3.2·§3.4·§3.12 |
| sessionStorage `peaket.checkout.{holdId}` | 동의 체크, 고른 결제 수단(이름·전화 없음) | — | 탭. 결제 접수, 구매 세션 끝 | 결제 화면 | frontend §3.11·§3.12 |
| sessionStorage `peaket.accept.{orderId}` | 결제 접수를 보낸 시각과 그 멱등키(결제사 값은 넣지 않는다) | — | 탭. 결과 확정, 구매 세션 끝 | 결제 결과 화면 | frontend §3.12 |
| sessionStorage `peaket.staff.fragment` | 초대 토큰 또는 승인 코드(URL 조각에서 옮겨 온 값)(P1) | — | 10분. 조회 성공, 탭 닫힘 | 스태프 초대 수락·스캐너 승인 화면 | frontend §3.12 |
| sessionStorage `peaket.verify.return` | 페이지 이동으로 돌아온 본인확인 건 ID와 남긴 시각(결과 값은 넣지 않는다) | 복귀 화면이 남기고, 부르는 화면이 열리자마자 읽어 그 건의 결과 대화상자를 띄운다. 남긴 지 1분이 지난 값은 믿지 않는다(다른 화면에서 지난 결과가 뜨지 않게, 2026-11-05) | 탭(1분). 부르는 화면이 읽을 때, 로그아웃 | 본인확인 복귀 화면 → 부르는 화면 | frontend §3.12, identity §5 |
| 메모리(저장소 아님) | 재인증 토큰(P1) | — | 5분, 한 번 쓰면 끝 | 소비자 웹·콘솔 | frontend §3.12 |
| HTTP 캐시(좌석맵 파일) | 회차 좌석맵 파일(배치 버전이 이름에 든다) | 대기 중에 미리 받아 두어 차례가 오면 좌석 화면을 바로 그린다. 판이 바뀌면 다시 받는다 | 정본에 없음 | 좌석 Worker | data §1 클라이언트 로컬 저장소 행, frontend §3.2·§3.12·§4.2.2·§5.1 |
| 쿠키(브라우저가 사이트별로 저장했다가 요청마다 함께 보내는 작은 값) | 팬·파트너·운영자의 액세스·리프레시 토큰, 로그인 진행 `__Host-peaket_oidc`(10분), 계정 연결 제안 `__Host-peaket_link`(10분), 도착 시각 `__Host-peaket_arr`, 최초 방문 `__Host-peaket_fv` | 모두 `Secure`·`HttpOnly`라 스크립트가 읽지 못한다. 프론트엔드 코드는 쿠키를 쓰지 않는다(`document.cookie` 쓰기를 린트로 막는다) | 쿠키마다 다르다(identity §3) | 앱 서버, 게이트웨이, 대기열 엣지 함수 | identity §3, frontend §3.12, queue-admission §7·§10 |

헷갈리기 쉬운 것:

- **기기 키 셋**: 월렛 기기 키(`peaket-wallet`, 티켓 QR 서명), 스캐너 기기 키(`peaket-scanner`, DPoP 증명 서명), 구매 세션 키(`peaket-purchase`, 구매 요청 HMAC)는 모두 꺼낼 수 없는 `CryptoKey`지만 쓰임과 수명이 다르다. 앞의 둘은 서명 키라 공개키를 서버에 등록하고, 구매 세션 키는 서버와 ECDH로 맞춘 비밀 키라 구매 세션이 끝나면 지운다.
- **`peaket-scanner`와 `peaket-scanner-queue`**: 같은 스캐너 출처의 Dexie DB 둘이다. 스캔 큐만 디스크에 쓴 뒤 완료를 알리는 `strict`로 따로 열고, 나머지 표는 기본 내구성으로 둔다.
- **localStorage와 sessionStorage의 대기열 값**: 대기표·참가 토큰(`peaket.queue.{eventId}`)은 판매 종료까지 남는 localStorage에, 입장 토큰(`peaket.admission.{eventId}`, P1)과 처음 앞 인원은 탭을 닫으면 지워지는 sessionStorage에 둔다.

## 8. 정본에서 찾은 어긋남

표 사전을 쓰며 정본끼리 다르게 적은 곳을 찾았다. 아래는 2026-11-02 기준이다. 같은 날 정합 점검으로 정본을 고친 줄은 '무엇이 다른가'를 '고침'으로 시작하고, 정본에 값이 없어 docs/review/open-items.md(소유자가 정할 빈칸 목록)에 올린 것은 '지금 읽는 법'에 '열린 일 N번'으로 적었다. 정본이 더 바뀌면 이 표를 바꾼다.

| 곳 | 무엇이 다른가 | 지금 읽는 법 |
| --- | --- | --- |
| docs/data.md §3 메모리 규칙과 키 표 | 메모리 규칙은 대기열·좌석 키가 '키 표의 수명'을 따른다고 적는다. 그런데 키 표에는 수명을 적지 않은 좌석 키가 많다(`s:{event:E}:bitmap`, 홀드, 만료, 한도, `s:jti`, `s:session`, `secver` 등). 대기열 쪽은 docs/infra.md §6의 판매 종료 TTL이 메우지만 좌석 쪽은 정본에 없다 | 수명이 적힌 키는 그 수명대로, 적히지 않은 좌석 키는 '정본에 없음'으로 읽는다(열린 일 103번) |
| docs/data.md §6 봇 판정 라벨 ↔ docs/features/analytics.md §5.4 | 고침(2026-11-02 정합 점검): data §6은 봇 판정 라벨을 이름 없는 ClickHouse 표에 30일, analytics §5.4는 실버 `slv_trust_label`에 90일 둔다고 적어, 같은 라벨을 다르게 적은 것으로 읽혔다 | 같은 판정 사건이 모양만 다르다고 읽는다. 30일 뒤 세션 ID를 지우는 규칙은 세션 ID를 둔 표본 검토 원장에 걸리고, 관제 `rt.verdict`(세션 ID 없음)와 실버 `slv_trust_label`(회차별 가명)은 90일이다(data §6, bot-defense §14, analytics §5.4). 원장을 두는 ClickHouse 표의 이름은 열린 일 101번 |
| docs/data.md §1 기기 저장소 행 ↔ docs/frontend.md §3.2·§3.12 | 고침(2026-11-02 정합 점검): data §1은 '좌석맵 파일 캐시'를 IndexedDB·Cache API 아래에 적었고, 저장소를 모두 적는 frontend §3.12 표에는 그 행이 없었다 | data §1과 frontend §3.12 모두 좌석맵 파일을 브라우저 HTTP 캐시에 맡긴다고 쓴다(frontend §3.2) |
| 'S3 감사 버킷'의 Object Lock | docs/observability.md §9는 Object Lock이 있다고 하고, docs/devops.md §4.4는 버전 관리만 적고, ADR-0149 결정 5는 'Object Lock 없는 감사 버킷'이라고 한다 | 같은 버킷인지 정본에서 알 수 없다(열린 일 103번) |
| docs/data.md §3 키 표의 `shop:{product:P}:resv` 행 | 고침(2026-11-02 정합 점검): 좌석 키 사이에 있는데 클러스터를 적지 않았다 | 그 행이 세션·캐시 클러스터에 둔다고 쓴다(§1, ADR-0109) |
| docs/data.md §1 세션·캐시 클러스터 행 ↔ §3 첫 키 표 | §1이 이 클러스터에 둔다고 적은 사용자 세션·전역 레이트 리밋·캐시의 키 이름이 §3 첫 키 표에 없고, 둘째 표(유실 등급)에 묶음으로만 있다 | 이 사전 §4에 묶음마다 한 행으로 적고 '키 이름은 정본에 없음'으로 둔다(열린 일 101번) |
| docs/data.md §3 `tr:asnhost` 행 | 고침(2026-11-02 정합 점검): '두는 곳과 쓰는 곳은 위와 같다'고 적었는데, 바로 위 행은 `trust-reassess`가 쓰는 `tr:ra`·`:over`였다 | 그 행이 세션·캐시 클러스터에 두고 trust-svc가 쓴다(`tr:devshare`와 같다)고 쓴다(streaming §5.5) |
| docs/data.md §3 유실 등급 표 | `sup:far:*`·`sup:rst:*`는 세션·캐시 클러스터 키인데 유실 등급 표에 없다. '새 키는 이 표에 먼저 적는다'는 규칙과 맞지 않는다 | 키 표의 수명대로 읽는다. 유실 등급은 열린 일 101번 |
| docs/data.md §1 저장소 지도 | 고침(2026-11-02 정합 점검): `q:prio`(대기열)와 `sup:far`(세션·캐시)가 §1의 클러스터 설명에 없었다 | §1의 대기열 행과 세션·캐시 행이 둘을 적는다 |
| docs/frontend.md §3.12 ↔ §3.8 | 고침(2026-11-02 정합 점검): §3.12 표는 Dexie `peaket-scanner`가 스캔 큐를 담는다고 적었고, §3.8이 스캔 큐를 둔 따로 된 DB `peaket-scanner-queue`의 행이 없었다 | §3.12 표도 `peaket-scanner-queue` 행을 따로 둔다(§3.8과 같다) |
| docs/data.md §2·docs/observability.md §7 '원문 IP는 두 곳에만' | 고침(2026-11-02 정합 점검): '두 곳에만'이라 적었는데 AWS WAF 로그(원문 IP, 90일)와 증거 버킷(원문 IP가 든 조사 기록)에도 원문 IP가 있었다 | 두 문서 모두 '두 곳'은 서비스가 원문 IP를 적재해 조회하는 저장소이고, AWS WAF 로그(90일)와 증거 묶음에도 원문 IP가 든다고 쓴다 |

정본에 없어 '정본에 없음'으로 둔 것: 법정 접속기록 DB의 표 이름(열린 일 101번), 파트너 뷰(열린 일 101번), `q:{event:E}:elig` 사본을 쓰는 쪽(열린 일 102번), `brz_ops_command`·`brz_ops_case`·`brz_ops_forecast` 세 표의 칸 구분(열린 일 101번), `brz_ref_event`·`brz_ref_seat_map` 두 표의 칸 구분(열린 일 101번).
