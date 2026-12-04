# 작업 계획: F-03-8-ops — ops-svc가 자료 주인 넷과 접속기록 DB에서 승인된 범위만 모아 제출 파일(CSV)을 만든다

- **무엇**: 상위 계획 `docs/review/plans/F-03-8-extract.md` §4.6의 넷째 묶음 `F-03-8-ops`(ops-svc 추출기 조립)이다. 이 파일은 둘로 나눈 앞쪽(감독 결정 O-1)이고, 뒤쪽 `F-03-8-ops-retry`(다시 뽑기 정비 작업·지표·경보·내려받기 열람 기록)는 예정 계획 `docs/review/plans/F-03-8-ops-retry.md`(그 묶음을 시작할 때 커밋)(그 묶음을 시작할 때 커밋)가 이 파일 §3을 따른다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리키며, 정본에 없는 값은 [가정]으로 적는다.
- **쉬운 말**: 경찰·신고기관 자료 요청이 승인되면, 관제 서버(ops-svc)가 계정·예매·결제·후기 서버 넷(앞 묶음 `-src-a`·`-src-b`가 만든 받는 쪽)과 접속기록 DB에 "이 사람들의 이 기간 자료"를 물어 모은다. 받은 행을 한 번 더 걸러(남의 것·기간 밖이 하나라도 있으면 파일을 만들지 않는다) CSV 한 파일로 만들고, 파일 머리에 받는 기관에게 '목적 밖으로 쓰지 말고 안전하게 다뤄 달라'는 문구를 붙인 뒤 감사 저장소(S3)에 둔다. 지금은 뽑는 부품이 '원천 없음'만 답하고 파일 저장소도 실행 조립에 넘어가지 않아, 승인해도 '승인됨'(APPROVED)에서 멈춘다. 이 묶음이 그 둘을 잇는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 `6c4c28377`(F-03-8-src-b 합친 뒤, R-889). 소유자 결정 D-1~D-10은 상위 계획, 감독 결정 C-1~C-6은 `F-03-8-canon.md`, S-1~S-6은 `F-03-8-src-a.md`, T-1~T-3은 `F-03-8-src-b.md`의 '감독 결정 자리'에 있다.
- **묶음 ID와 차례**: 묶음 ID `F-03-8-ops`. F-03-8 행은 B등급이다(ADR-0372: 계획 → 시험(기준 트리에서 실패) → 시험 리뷰·고정 → 구현 → 기록, 구현 뒤 리뷰 없음). 틀린 구현 표본에 범위 밖 누출·부분 실패를 성공으로·문구 빠짐·감사 빠짐·부르는 쪽 머리 값 빠짐을 반드시 넣는다(상위 계획 D-4, §6).
- **정본**: `docs/features/control-tower.md` §9 '자료 추출·제출 승인' ①④(뽑는 길·대상자 잇기·기간·성명 규칙 ⓐⓑⓒ·한 번 더 보기·행 상한·데드라인·한 쪽 행 수·CSV 머리·수식 정화)·'자료 요청의 상태' P7·§13 '수사기관 자료 추출 원천'·§14 C-T17(509행)·C-T59 ⑤⑥(551행)·C-T74 ⑤(566행)·C-T78(570행)·§15 2026-12-05 줄(593행)·§16 자료 추출 줄(613행), [ADR-0430](../../adr/0430-authority-data-extraction-sources.md) 결정 1~8, ADR-0162 결정 7(수식 정화), ADR-0173 결정 6(영장 없이 내지 않는 것), 계약 `docs/api/proto/peaket/{identity,purchase,payment,core}/v1/authority_data.proto`(머리 주석의 공통 규칙·상한), `docs/api/guidelines.md` §8.1(ops-svc → 자료 주인 실패 모양), `docs/data.md` §1 '시스템 접속기록'(`al_authority_reader`)·§6 제출 파일, `docs/security/data-classification.md` 102·103행, `docs/security/asvs/control-tower.md` 4.1.1·5.3.1·8.2.2·13.2.2·14.2.4·16.2.5 행, `docs/observability.md` §9 '접속기록 저장소 사용자', `data/clickhouse/access-log/001_access_log.sql`·`002_users.sql`.
- **용어**: '자료 주인'은 그 자료를 자기 DB에 가진 서비스(identity·purchase·payment·core)다. '원천'은 ops-svc가 자료를 묻는 상대(자료 주인 넷과 접속기록 DB)다. '대상자'는 공문이 가리킨 사람(계정 ID·예매번호·전화·이메일)이고 '잇기'는 대상자를 계정 ID 묶음으로 바꾸는 일이다. '셈'은 추출 요청 때 항목별로 뽑힐 행 수를 세는 일(`AuthorityDataCounter`), '뽑기'는 승인 뒤 행을 모아 제출 파일을 만드는 일(`AuthorityExtractor`)이다. '한 번 더 보기'는 받은 행이 대상자·기간·항목 안인지 ops-svc가 다시 확인하는 일이다. '쪽'은 뽑기 응답 한 번에 오는 행 묶음, '커서'는 다음 쪽 표시다. '조립(배선)'은 실행 파일 `src/main.ts`가 실제 부품을 골라 끼우는 일이다. '짝 시험'은 가짜 부품과 진짜 부품이 같은 답을 내는지 함께 보는 시험이다.

## 감독에게

1. **[감독 결정 필요] 묶음을 둘로 나눈다(O-1)**: 할 일이 원천 클라이언트 다섯(gRPC 넷·ClickHouse 하나)·모으기 유스케이스·CSV·실행 조립·S3 배선·통합 시험(PostgreSQL·ClickHouse·S3 흉내·자료 주인 넷)에, 다시 뽑기 정비 작업(파드 둘 겹침)·지표·경보 규칙·내려받기 열람 기록까지 1.0일 어림을 넘는다. 추천: **앞쪽 `F-03-8-ops`(이 파일)** = 모으기·CSV·조립·S3, 판정 C-T17·C-T59 ⑤⑥·C-T74 ⑤·C-T78 ①④. **뒤쪽 `F-03-8-ops-retry`**(`F-03-8-ops-retry.md`) = 정비 작업·선점·지표 셋(+제안 하나)·경보 둘과 규칙 시험·제출 파일 내려받기의 `admin_data_access` `DATA_EXPORT`, 판정 C-T78 ②③. 앞쪽만 합쳐도 승인하면 EXTRACTED가 되고(원천이 다 살아 있을 때), 뒤쪽이 실패 뒤 다시 뽑기와 운영 확인 표(§16)를 채운다. 나누지 않기로 하면 `F-03-8-ops-retry.md`의 §2~§6을 이 파일 §5 뒤에 붙이고 그 파일을 지운다.
2. **[감독 결정 필요] 자료 주인 짝은 '실제 처리기 + 메모리 저장소'를 원본 경로로 띄운다(O-2)**: ops-svc 통합 시험은 이미 queue·purchase 원본의 gRPC 처리기와 메모리 저장소를 가져와 루프백 포트에 올리는 꼴이 있다(`services/ops-svc/test-int/booking-restriction-e2e.int.test.ts:14-21`). 같은 꼴로 identity·purchase·payment·core의 `authorityDataHandlers`·`Memory…` 저장소(각 `src/modules/authority-data/index.ts`)를 띄운다. 그 메모리 저장소가 DB 저장소와 같은 답을 낸다는 것은 그 서비스의 짝 시험(`test/authority-store-contract.ts`)이 이미 고정했으므로 '짝 없는 가짜'가 아니다. 서비스 넷의 PostgreSQL을 다 띄우는 길은 무거워 `-stage`(T2 무대)에 둔다. 이 꼴을 고르면 **CLAUDE.md '의존 선언 밖 상대 경로 가져오기'의 ops-svc 목록에 identity-svc·core-svc를 더해야 한다**(purchase·payment는 이미 있다). CLAUDE.md는 하위 담당이 고치지 않으므로 감독이 기록 커밋에서 고친다.
3. **[감독 결정 필요] 한 번 더 보기와 내부 잇기 규칙 [가정](O-3)**: 계약의 `BuyerRow`에는 시각 칸이 없어 ops-svc가 예매자 칸의 기간을 다시 볼 수 없고, 결제 메타는 주문 ID로만 묻는다. 추천: BUYER_INFO를 뽑을 때 ops-svc가 purchase `BOOKINGS`를 **기간 없이** 함께 읽어(파일에는 싣지 않는 내부 잇기용) 주문 ID → (계정 ID, 주문 시각) 표를 만들고, ⓐ 예매자 칸 행은 그 표에 있고 계정이 같고 주문 시각이 기간 안일 때만, ⓑ 결제 메타는 그 표의 주문 ID 전부로 묻고(승인 시각 거르기는 payment가 한다, T-1) 받은 행의 주문 ID가 보낸 묶음 안이고 승인 시각이 기간 안일 때만 받아들인다. 결제 메타의 주문을 '기간 안에 만든 주문'으로 좁히지 않는 까닭: 가상계좌처럼 주문 뒤 기간 안에 승인된 결제가 빠진다. 대가: BUYER_INFO만 승인된 요청에서도 purchase 쪽 로그에 BOOKINGS 호출이 남는다(파일에는 BOOKINGS 칸이 없다). 대안: BOOKINGS가 승인 항목일 때만 기간 재확인을 하고 아니면 계정 ID만 본다(예매자 칸의 기간 밖 누출을 막지 못함, 비추천).
4. **[감독 결정 필요] 뽑는 기간은 '요청서 기간 ∩ 추출 기간'이다(O-4)**: 추출 요청은 요청서 기간 안이어야 하지만 기간을 비워 둘 수 있다(`domain/data-request.ts:150-166` `extractionOutsideScope`는 빈 쪽을 막지 않는다). 지금 `#extract`는 추출 기간만 넘긴다(`application/data-requests.ts:398-403`). 추출 기간이 비고 요청서 기간이 있으면 요청서 밖 행까지 나간다. 추천: 모으기 유스케이스가 두 기간의 겹친 구간을 쓴다(빈 쪽은 다른 쪽 값). 정본 §9 ①('요청서 범위 안에서')의 뜻 그대로라 정본 고침은 없다.
5. **[감독 결정 필요] 제출 파일 모양 [가정](O-5)**: 정본은 'CSV, 머리에 요청 ID·항목·기간·문구, 수식 정화'까지만 정했다. 추천: §3.6 표대로 — UTF-8 **BOM 붙임**(기관이 엑셀로 열 때 한글이 깨지지 않게, 조치 결과서 CSV와 다른 점), 모든 칸 큰따옴표·CRLF·수식 첫 글자 정화(조치 결과서 `domain/takedown-report.ts:21-27`과 같은 규칙), 머리 줄 여덟, 항목마다 구역(구역 이름 줄·칸 이름 줄·행·빈 줄), 시각은 KST ISO 8601(`+09:00`), 칸 이름은 한국어 고정 목록. 이용 제한·안전조치 요청 문구 글은 §3.6의 [가정 글]이고 법률 검토(wbs 7.4.1)가 바꿀 수 있다(바꾸면 상수 하나와 시험 기대 한 줄).
6. **[감독 결정 필요] C-T74 ⑤ 기대 글의 '제출 기록에 문구가 붙는다'를 '제출 파일 머리에'로 읽는다(O-6)**: 2026-12-05 §9 ④는 '파일 머리에 … 문구를 싣고'로 정했고 제출 기록(`provision_ledger`·openapi `DataRequestSubmissionCreate`)에는 문구 칸이 없다. 추천: 시험은 제출 파일 머리를 보고, 감독이 기록 커밋에서 C-T74 ⑤ 기대 칸의 '제출 기록에'를 '제출 파일 머리에'로 고친다(정본 한 구절, §9와 맞추기). 대안: 제출 기록 응답에도 문구를 싣는다(openapi·화면 변경, 비추천).
7. **[감독 결정 필요] 셈은 모두 아니면 없음이고, 구매자 정보 셈은 두 원천의 합이다(O-7)**: 정본은 '자료 주인이 답하지 않으면 셈은 행 수 없이 요청을 받는다'다. 원천 하나만 실패했을 때 나머지 항목 수만 보이면 승인자가 빠진 항목을 0으로 오해할 수 있다. 추천: 한 항목이라도 세지 못하면 `rowCounts`를 통째로 뺀다(지금 `data-requests.ts:232-237`이 던짐을 그렇게 다룬다). BUYER_INFO의 수 = 예매자 칸 행 + 결제 메타 행(파일의 그 항목 구역 행 수와 같다). 상한(10만)을 넘은 수도 그대로 보인다(정본 '셈 단계에서는 센 값을 그대로').
8. **[감독 결정 필요] 실행 조립의 설정 이름과 없을 때 [가정](O-8)**: 원천 주소는 이미 있는 `PEAKET_IDENTITY_GRPC_URL`·`PEAKET_PURCHASE_GRPC_ADDR`·`PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_CORE_GRPC_URL`을 그대로 쓰고, 새 이름 다섯을 둔다: 접속기록 `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`, 비밀 `PEAKET_AL_AUTHORITY_READER_PASSWORD`(이미 정본 `docs/security/secrets-and-keys.md` 80행), 제출 파일 저장소 `PEAKET_COMPLIANCE_BUCKET`·`PEAKET_COMPLIANCE_KMS_KEY_ID`·`PEAKET_COMPLIANCE_S3_ENDPOINT`(앞 둘이 증거 저장소 `PEAKET_EVIDENCE_*`와 같은 꼴). 토큰은 identity·purchase·payment에 `PEAKET_INTERNAL_GRPC_TOKEN`, core에 `PEAKET_INTERNAL_TOKEN`(감독 결정 T-3). 원천이나 저장소 설정이 하나라도 없으면 local·ci는 경고 한 줄과 닫힌 기본값(그 항목 뽑기 실패, 셈 없음), staging·prod·demo는 시작 실패. **알림**: 제출 파일 버킷·KMS 키·Object Lock은 인프라 정본(`docs/infra.md` '감사 버킷 셋')에 아직 없다. 이 묶음은 이름만 정하고 값은 배포 값에 빈 칸으로 둔다(감독 정리 목록 '제출 파일 버킷 정본'). **부수 효과**: 파일 저장소를 넘기면 DB 조립에서 막혀 있던(503) 법정 원본 올리기와 조치 결과서 저장도 같은 버킷을 쓰게 된다(`compliance.module.ts:85`의 한 포트를 셋이 같이 쓴다) — 의도한 일이지만 알린다.
9. **[감독 결정 필요] 승인 요청 안 바로 뽑기는 그대로 두고 한 번 뽑기 전체 예산을 둔다(O-9)**: 지금 승인(`approve`)은 같은 HTTP 요청 안에서 한 번 뽑는다. 요청 상한은 15초(`packages/platform/src/deadline.ts:12`)이고 gRPC 클라이언트는 요청의 남은 시간을 넘지 않는다(`grpc-channel.ts:102-104`). 추천: 그대로 두어 작은 요청은 승인 응답에서 바로 EXTRACTED를 보이고(기존 C-T59 시험 그대로), 넘치면 APPROVED로 남아 뒤쪽 정비 작업이 뽑는다. 요청 밖(정비 작업)에서는 한 번 뽑기 전체 예산 60초 [가정]을 둔다(뒤쪽 선점 창 2분 [가정]보다 짧아야 두 파드가 같은 건을 겹쳐 뽑지 않는다). 대안: 승인은 APPROVED만 남기고 늘 정비 작업이 뽑는다(C-T59 ⑤ 화면 흐름이 5분 늦어짐, 비추천).
10. **[알림] 접속기록 자격의 두 가지는 이 묶음 통합 시험이 처음 실제로 본다**(ADR-0430 '남는 한계', `F-03-8-canon.md` §8 3): ⓐ 칸 단위 GRANT(네 칸) 아래에서 `count()`가 되는지(안 되면 `count(ts)`로 쓴다 — 구현 몫), ⓑ `access_log`에 관리 계정 줄 행 정책(`admin_rows_only`)이 있는데 정책 없는 `al_authority_reader`가 팬 줄을 읽는지(ClickHouse 서버 설정 `users_without_row_policies_can_read_rows`). ⓑ가 막히면 `002_users.sql`에 이 사용자용 '모든 행' 정책 한 줄을 더해야 하고 그러면 검사 도구 `tools/ci/access-log-config.mjs`와 그 시험도 바뀐다 — 그때 구현 담당은 멈추고 보고하고, 감독이 이 계획에 덧붙여 시험 담당이 검사 도구 시험을 더한다.
11. **[알림] 기존 통합 시험 고침(시험 담당 몫)**: `services/ops-svc/test-int/access-log-retention.int.test.ts:67-72`는 `002_users.sql`의 비밀번호 자리를 이름으로 넷만 바꾼다. 새 자리 `${PEAKET_AL_AUTHORITY_READER_PASSWORD}`는 글자 그대로 비밀번호가 된다(시험은 통과하지만 뜻이 틀림). 이 묶음이 새 도우미 `test-int/access-log-users.ts`(모든 `${PEAKET_AL_…_PASSWORD}` 자리를 바꾸고 남은 자리가 있으면 던짐)를 만들고 두 시험이 함께 쓴다.
12. **[알림] 다른 갈래와 겹침**: `services/ops-svc/src/main.ts`는 최근 사흘 11번(수요 예측·예매 제한·접속기록 점검 등 다른 갈래), `src/app.module.ts`는 13번 바뀌었다. 이 묶음은 `app.module.ts`를 고치지 않는다(`compliance.authorityData`·`authorityExtractor`·`documentBlobs` 배선 자리가 이미 있다, 639~642행). `main.ts`는 import 두 줄·조립 한 덩어리·`compliance` 넘기기 고침·종료 때 닫기 한 줄만 바꾼다(§7). 배포 값 `deploy/workloads/ops-svc/values.yaml`은 2번.
13. **하지 않음**: 다시 뽑기 정비 작업·지표·경보·`DATA_EXPORT` 열람 기록(뒤쪽 `-ops-retry`), 자료 주인 서버(앞 묶음에서 끝), 계약·메시·접속기록 자격 SQL(앞 묶음에서 끝, 다만 감독에게 10 ⓑ), openapi·콘솔 화면, 실제 무대·브라우저(`-stage`), 실제 S3 버킷·KMS·운영 ClickHouse(T4), 탈퇴 회원 보존 표(C-2 (가)), C-T74 ①~④(D-9).
14. **'검증' 절**: '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄로 둔다(roles-check 빈 절 실패를 막는다).

### 감독 결정 자리(감독이 채운다)

| # | 정할 것 | 계획의 추천 | 결정 |
| --- | --- | --- | --- |
| O-1 | 묶음 나눔(감독에게 1) | `F-03-8-ops`(모으기·CSV·조립·S3, C-T17·C-T59 ⑤⑥·C-T74 ⑤·C-T78 ①④) → `F-03-8-ops-retry`(정비 작업·지표·경보·DATA_EXPORT, C-T78 ②③) | 추천대로(감독 결정 2026-12-05) |
| O-2 | 자료 주인 짝(감독에게 2) | 네 서비스의 실제 처리기 + 메모리 저장소를 원본 경로로 루프백에 띄움, CLAUDE.md 목록에 identity·core 더함(감독 기록 커밋) | 추천대로(감독 결정 2026-12-05). CLAUDE.md '의존 선언 밖 상대 경로' 목록에 identity-svc·core-svc를 더하는 한 줄은 소유자 확인 뒤 기록 커밋에서 |
| O-3 | 한 번 더 보기·내부 잇기(감독에게 3) | BUYER_INFO 때 BOOKINGS를 기간 없이 내부로 읽어 예매자 칸 기간 재확인·결제 메타 주문 ID | 추천대로(감독 결정 2026-12-05) |
| O-4 | 뽑는 기간(감독에게 4) | 요청서 기간 ∩ 추출 기간 | 추천대로(감독 결정 2026-12-05) |
| O-5 | 제출 파일 모양(감독에게 5) | §3.6(BOM·KST·머리 여덟 줄·구역·[가정] 문구) | 추천대로(감독 결정 2026-12-05) |
| O-6 | C-T74 ⑤ '제출 기록에'(감독에게 6) | 파일 머리로 읽고 정본 한 구절 고침(감독 기록 커밋) | 추천대로(감독 결정 2026-12-05) |
| O-7 | 셈(감독에게 7) | 모두 아니면 없음, BUYER_INFO는 두 원천 합, 상한 넘은 수도 그대로 | 추천대로(감독 결정 2026-12-05) |
| O-8 | 설정 이름·없을 때(감독에게 8) | 새 이름 다섯, local·ci는 경고·닫힌 기본값, 그 밖은 시작 실패, 버킷 정본은 정리 목록 | 추천대로(감독 결정 2026-12-05) |
| O-9 | 승인 안 바로 뽑기(감독에게 9) | 그대로, 요청 밖 전체 예산 60초 [가정] | 추천대로(감독 결정 2026-12-05) |
| ★O-10 | 영영 성공하지 못하는 뽑기에서 빠져나갈 길(§10 1) | 이 두 묶음은 정본 P7대로 '실패면 APPROVED에 남김'만 하고, 상한 초과·범위 밖처럼 다시 해도 같은 실패는 경보로 사람에게 알린다. APPROVED → RECEIVED(범위 다시 고르기) 같은 새 전이는 소유자 결정 뒤 정본·openapi 묶음으로 | 정본 P7(APPROVED에 남기고 경보로 사람을 부른다)까지만 — **소유자 결정 2026-12-05: 새 전이(범위 다시 고르기 등)는 지금은 하지 않는다** |

## 계획

### 1. 범위와 비목표

**한다**

1. compliance 모듈 안 새 파일: 원천 포트(도메인), 모으기 유스케이스 `AuthorityExtraction`(셈·뽑기 두 포트를 함께 구현), 순수 규칙(유효 기간·한 번 더 보기·상한), 제출 파일 CSV 만들기와 문구 상수, 원천 어댑터 다섯(gRPC 넷·ClickHouse 하나), 설정 읽기 `complianceExtractionFromEnv`.
2. `src/main.ts`: 위 조립과 S3 파일 저장소를 `compliance` 배선으로 넘긴다(지금은 `coreUrl`이 있을 때만 `compliance`를 넘긴다, 384~390행).
3. 배포 값 `deploy/workloads/ops-svc/values.yaml`에 새 설정 이름(값은 비움·주석), 정본 한 줄(control-tower §15 2026-12-05 줄에 이 묶음의 [가정] 값 자리).
4. 시험(§5): 단위 넷, 통합 하나와 도우미 하나, 기존 통합 시험 하나 고침.

**하지 않는다**: '감독에게' 13.

### 2. 지금 상태(2026-12-05, `6c4c28377`에서 직접 확인)

| 무엇 | 지금 | 자리 |
| --- | --- | --- |
| 포트 | `AuthorityDataCounter.countRows`·`AuthorityExtractor.extract`가 요청 기록·항목·기간(ms)을 받는다. 없으면 `undefined` | `services/ops-svc/src/modules/compliance/domain/ports.ts:247-266` |
| 기본값 | 둘 다 `undefined`, DB 조립의 파일 저장소는 `put`이 503 | `adapters/defaults.ts:22-46`, `compliance.module.ts:85-88` |
| 셈 | 추출 요청 때 부르고, 던지면 `rowCounts`를 뺀다 | `application/data-requests.ts:232-237` |
| 뽑기 | 승인 요청 안에서 한 번. 결과를 파일 저장소에 넣고 SHA-256을 남겨 EXTRACTED와 감사 `DATA_REQUEST_EXTRACTED`(행위자 SYSTEM, detail은 문서 ID·SHA-256). 원천·저장소·판 비교 어느 것이 실패해도 APPROVED에 남는다(오류는 삼킨다). 추출 기간만 넘긴다 | `data-requests.ts:284·393-434` |
| 제출 파일 문서 | `SUBMISSION_FILE`, 검사 상태 `CLEAN`, 이름 `submission-<요청 ID>.csv`, 내려받기는 `text/csv; charset=utf-8` | `data-requests.ts:417-430`, `compliance-documents.ts:120-142` |
| AppModule 배선 | `compliance.authorityData`·`authorityExtractor`·`documentBlobs`를 받아 넘긴다(메모리·DB 두 조립) | `src/app.module.ts:184-200·630-643·728-741` |
| 실행 조립 | `coreUrl`이 있을 때만 `compliance: { core }`를 넘긴다. 추출기·셈·파일 저장소는 넘기지 않는다 | `src/main.ts:384-390` |
| S3 어댑터 | `S3ComplianceDocumentBlobs`(KMS 키 있으면 SSE-KMS, 없으면 AES256, 끝점 있으면 경로 꼴). 어디에서도 쓰지 않는다 | `adapters/s3-compliance-document-blobs.ts` |
| 원천 주소·토큰 | identity `PEAKET_IDENTITY_GRPC_URL`(필수), purchase `PEAKET_PURCHASE_GRPC_ADDR`, payment `PEAKET_PAYMENT_GRPC_ADDR`, core `PEAKET_CORE_GRPC_URL`. 토큰 `internalGrpcToken`(PEAKET_INTERNAL_GRPC_TOKEN)·`internalToken`(PEAKET_INTERNAL_TOKEN) | `src/main.ts:104·127·134-136·158·256` |
| gRPC 클라이언트 꼴 | `protoLoader.fromJSON(생성물, { keepCase, longs: Number, enums: String, defaults, oneofs })` → `createGrpcClient(Service, { host, port, profile: 'service', dependency, timeoutCapMs, caller: 'ops-svc', internalToken })`, 호출마다 `deadline` | `modules/fan-lookup/adapters/grpc-identity-fans.ts:96-117` |
| ClickHouse 읽기 꼴 | `createExternalHttpClient` + Basic 인증, 고정 SQL과 `{이름:형}` 매개변수, `FORMAT JSON` | `modules/bot-review/adapters/clickhouse-bot-review-source.ts:36-60` |
| 접속기록 표 | `access_log.access_log`(`ts DateTime64(3,'UTC')`·`client_ip Nullable(IPv6)`·`user_agent`·`account_id String`…), `ORDER BY ts`, 일 단위 파티션. `al_authority_reader`는 네 칸 SELECT만 | `data/clickhouse/access-log/001_access_log.sql:36-62`, `002_users.sql` |
| 자료 주인 서버 | 넷 모두 develop에 있다. 공개 표면 `…AuthorityPackage()`·`authorityDataHandlers`·`AuthorityDataReads`·`Memory…`·상수 | `services/{identity,purchase,payment,core}-svc/src/modules/authority-data/index.ts` |
| CSV 정화 규칙 | 조치 결과서: 모든 칸 큰따옴표, CRLF, `=`·`+`·`-`·`@`·탭·CR·널로 시작하면 `'`를 앞에 | `domain/takedown-report.ts:21-27` |
| 시험 | 가짜 추출기로 EXTRACTED까지 보는 HTTP·DB 시험. C-T17·C-T74 ⑤·C-T78은 장부 빈칸, C-T59 ⑥은 'ID만' | `test/compliance-data-requests.http.test.ts`, `test-int/compliance-records.int.test.ts`, `node tools/ci/ledger.mjs --scope "C-T17, C-T59 ⑤, C-T59 ⑥, C-T74 ⑤, C-T78"` |
| 접속기록 통합 시험 | 사용자 SQL의 비밀번호 자리 넷만 이름으로 바꾼다 | `test-int/access-log-retention.int.test.ts:67-72` |

### 3. 설계

#### 3.1 자리와 층(`docs/architecture.md` §3.1, `pnpm lint`가 막는 방향)

| 층 | 새 파일(compliance 모듈 안) | 하는 일 |
| --- | --- | --- |
| domain | `domain/authority-extract.ts` | 원천 행 형(항목 꼬리표가 붙은 합 형), 원천 포트, 유효 기간·한 번 더 보기·상한 상수(순수 함수) |
| domain | `domain/authority-submission.ts` | 제출 파일 CSV 바이트 만들기, 칸 이름 목록, 문구 상수(순수 함수, 같은 입력이면 같은 바이트) |
| application | `application/authority-extraction.ts` | `AuthorityExtraction`: 잇기 → 항목별 셈·뽑기 → 한 번 더 보기 → 상한 → CSV. `AuthorityDataCounter`·`AuthorityExtractor` 둘을 구현 |
| adapters | `adapters/grpc-authority-identity.ts`·`grpc-authority-purchase.ts`·`grpc-authority-payment.ts`·`grpc-authority-core.ts` | proto ↔ 도메인 행 바꾸기, 쪽 하나 부르기 |
| adapters | `adapters/clickhouse-authority-access-logs.ts` | `al_authority_reader`로 접속기록 셈·읽기 |
| adapters | `adapters/authority-extraction-wiring.ts` | 설정 → 원천·유스케이스·S3 저장소, 닫기 |
| `index.ts` | 공개 표면 더함(§4) | |

- 다른 모듈의 층 파일을 가져오지 않는다. 계약 생성물은 adapters만 가져온다(`@peaket/contracts/proto`의 `identityV1Authoritydata`·`purchaseV1Authoritydata`·`paymentV1Authoritydata`·`coreV1Authoritydata`). 자료 주인 서비스 원본은 운영 코드가 가져오지 않는다(시험만).

#### 3.2 원천 포트(domain, 시험의 가짜가 기대는 경계)

- 원천은 다섯이고 모두 선택이다(배선이 없으면 그 항목은 '원천 없음' 실패). 포트 모양은 §4 표다. 요점:
  - 질의 `{ dataRequestId, ids, item, periodFromMs?, periodToMs? }`(`ids`는 계정 ID, payment만 주문 ID). 쪽 응답 `{ rows, nextCursor }`(끝이면 빈 글).
  - 행은 항목 꼬리표 `kind`가 붙은 합 형이다: `SUBSCRIBER_INFO`(계정 ID·전화·이메일·가입 시각·저장된 예매자 성명), `BOOKINGS`(계정 ID·주문 ID·예매번호·회차 ID·상태·금액·주문 시각), `BUYER`(계정 ID·주문 ID·예매번호·예매자 성명·전화), `PAYMENT_META`(주문 ID·결제 수단·금액·상태·승인 시각|null), `POSTS`(계정 ID·후기 ID·회차 ID·본문·상태·작성 시각), `ACCESS_LOGS`(계정 ID·접속 시각·IP·기기 정보). gRPC 어댑터는 proto `oneof row`의 칸 이름으로 꼬리표를 붙인다(받은 칸이 물은 항목과 다르면 꼬리표가 달라 한 번 더 보기가 잡는다).
  - 잇기 `resolve({ dataRequestId, subjects }) → string[][]`(대상자 자리마다 계정 ID 목록, 못 찾으면 빈 목록).
- 원천 오류는 던진다. 유스케이스가 `AuthorityExtractionFailed { result: 'source-error' | 'out-of-scope' | 'over-limit', item? }`로 바꾼다(§3.5). 오류 글에는 원천 이름·항목·결과만 넣고 대상자 값·행 값·원천의 오류 글을 넣지 않는다.

#### 3.3 대상자 잇기(정본 §9 ⓐ, D-10)

1. ACCOUNT_ID·PHONE·EMAIL 대상자 → identity `ResolveAuthoritySubjects`(한 번, 최대 100 — 요청서 대상자 상한과 같다).
2. ORDER_NUMBER 대상자 → purchase `ResolveAuthoritySubjects`. 받은 계정 ID들을 ACCOUNT_ID 대상자로 identity에 한 번 더 보내 병합 묶음을 더한다 [가정](정본 '병합된 계정은 대표·흡수 계정을 함께 본다'를 예매번호 대상자에도 적용).
3. 계정 묶음 S = 모든 결과의 합(중복 없이, 소문자). 못 찾은 대상자 수는 파일 머리에 수만 적는다(값은 적지 않는다).
4. S가 비면 셈은 항목마다 0, 뽑기는 행 0건 파일로 EXTRACTED다(상위 계획 D-2 '행 0건이고 그 사실을 파일 머리에').
5. 원천 호출의 계정 ID는 500개씩, 주문 ID는 1,000개씩 나눠 보낸다(proto 머리 주석 상한). 나눈 호출의 결과를 합친다.

#### 3.4 항목별 읽기

| 항목 | 원천·메서드 | 기간 | 비고 |
| --- | --- | --- | --- |
| SUBSCRIBER_INFO | identity 셈·뽑기, `ids` = S | 보내지 않음(정본 ⓑ) | 성명 = 저장된 예매자 성명, 없으면 빈 칸과 비고 '저장하지 않음'(정본 ⓒ) |
| BOOKINGS | purchase `BOOKINGS`, `ids` = S | 유효 기간(O-4) | |
| BUYER_INFO | ① purchase `BUYER_INFO`(유효 기간) ② 내부 잇기용 purchase `BOOKINGS`(기간 없이) ③ payment(`ids` = ②의 주문 ID 전부, 유효 기간) | O-3 | 파일 구역 둘: '구매자 정보 — 예매자'·'구매자 정보 — 결제' |
| POSTS | core `POSTS`, `ids` = S | 유효 기간 | |
| ACCESS_LOGS | ClickHouse, `account_id IN S`, `ts` 유효 기간 | 유효 기간 | 쪽 없이 한 번에 `LIMIT 상한+1`(읽을 수 있는 네 칸에 겹치지 않는 열쇠가 없어 키셋 쪽 넘김이 행을 겹치거나 빠뜨릴 수 있다). 차례 `ts, account_id`. IPv4가 IPv6 꼴(`::ffff:`)이면 IPv4 글로 [가정] |

- 뽑기는 `nextCursor`가 빈 글이 될 때까지 쪽을 넘긴다. 같은 커서가 다시 오거나 쪽 수가 `상한 / 1 + 1`을 넘으면 '원천 오류'로 멈춘다(무한 반복 막기).
- 셈은 같은 원천의 `CountAuthorityRows`(ClickHouse는 같은 WHERE의 `count()`)이고, 뽑기와 같은 질의·나누기를 쓴다. BUYER_INFO 셈 = ①의 셈 + ③의 셈(③의 주문 ID를 얻으려고 셈 때도 ②를 뽑는다).

#### 3.5 한 번 더 보기·상한·실패(정본 §9 '받은 행이 밖이면 버리지 않고 뽑기 실패', C-T78 ④)

- 한 번 더 보기(항목·행마다, 하나라도 어기면 `out-of-scope`, 행을 버리고 계속하지 않는다):

| 행 | 받아들이는 조건 |
| --- | --- |
| SUBSCRIBER_INFO | 꼬리표가 맞고 계정 ID ∈ S |
| BOOKINGS | 꼬리표, 계정 ID ∈ S, 주문 시각이 유효 기간 안(`[시작, 끝)`) |
| BUYER | 꼬리표, 계정 ID ∈ S, 주문 ID가 ②의 표에 있고 그 계정이 같으며 그 주문 시각이 유효 기간 안 |
| PAYMENT_META | 꼬리표, 주문 ID ∈ 보낸 묶음, 기간이 있으면 승인 시각이 있고 유효 기간 안 |
| POSTS | 꼬리표, 계정 ID ∈ S, 작성 시각이 유효 기간 안 |
| ACCESS_LOGS | 계정 ID ∈ S, 접속 시각이 유효 기간 안 |

- 같은 항목에서 같은 행 열쇠(SUBSCRIBER_INFO 계정 ID, BOOKINGS·BUYER·PAYMENT_META 주문 ID, POSTS 후기 ID)가 두 번 오면 `source-error`(원천 쪽 넘김 결함을 조용히 가리지 않는다). 접속기록은 같은 줄이 실제로 둘일 수 있어 보지 않는다.
- 상한: 한 항목의 파일 행이 `AUTHORITY_ROW_LIMIT`(10만, 정본 §9)을 넘으면 `over-limit`. 셈은 상한과 상관없이 센 값을 돌려준다(O-7).
- 부분 실패는 없다: 한 원천·한 항목이라도 실패하면 뽑기 전체가 던진다(파일을 만들지 않는다, 정본 P7). 셈도 한 항목이라도 실패하면 던진다(O-7, `data-requests.ts`가 `rowCounts`를 뺀다).
- 데드라인: 원천 호출 한 번 5초(정본 §9, gRPC는 `timeoutCapMs`와 호출 `deadline`, ClickHouse는 HTTP 상한). 한 번 뽑기 전체 60초 [가정](O-9, 남은 시간이 없으면 다음 호출을 하지 않고 `source-error`). HTTP 요청 안이면 플랫폼이 요청의 남은 시간으로 더 줄인다.

#### 3.6 제출 파일(O-5, 정본 §9 ④·ADR-0430 결정 6)

- 바이트: UTF-8 BOM + 줄마다 모든 칸을 큰따옴표로 감싸고(`"`는 `""`), 칸은 쉼표, 줄 끝 CRLF. 칸 값이 `=`·`+`·`-`·`@`·탭·CR·널로 시작하면 앞에 `'`(조치 결과서와 같은 규칙, ADR-0162 결정 7). 같은 입력이면 같은 바이트. `mediaType`은 `text/csv`.
- 머리(여덟 줄, 첫 칸이 이름·둘째 칸이 값):

| 줄 | 첫 칸 | 둘째 칸 |
| --- | --- | --- |
| 1 | `PEAKET 수사기관·신고기관 제출 자료` | (빈 칸) |
| 2 | `요청 ID` | 자료 요청 ID |
| 3 | `요청 종류` | `REPORT`·`CDR`·`SUBSCRIBER` |
| 4 | `항목` | 승인된 항목 코드를 ` · `로 이음(요청 차례) |
| 5 | `기간` | 유효 기간 `<시작 KST ISO> ~ <끝 KST ISO>`, 한쪽이 없으면 그쪽 `지정 없음` |
| 6 | `만든 시각` | 시계의 지금(KST ISO) |
| 7 | `찾지 못한 대상자 수` | 정수 |
| 8 | `이용 제한·안전조치 요청` | 상수 `AUTHORITY_USE_LIMIT_NOTICE` |

- 문구 [가정 글]: `이 파일의 개인정보는 개인정보 보호법 제18조 제5항에 따라 요청서에 적은 목적 밖으로 이용하거나 다른 사람에게 제공할 수 없습니다. 받는 기관은 이 파일을 잃어버리거나 새어 나가지 않게 안전성 확보에 필요한 조치를 해 주시고, 목적을 이룬 뒤에는 지체 없이 파기해 주십시오.`
- 머리 뒤 빈 줄 하나, 그 뒤 승인된 항목마다(요청 차례, BUYER_INFO는 두 구역) 구역 이름 줄(`구역`, 구역 이름, `행 수`, 정수) → 칸 이름 줄 → 행 → 빈 줄. 행이 0이어도 구역 이름 줄과 칸 이름 줄은 쓴다.

| 구역 이름 | 칸 이름(이 차례, 이 글자) |
| --- | --- |
| 통신이용자정보 | 계정 ID, 성명, 전화, 이메일, 가입 시각, 비고 |
| 예매 내역 | 계정 ID, 주문 ID, 예매번호, 회차 ID, 상태, 금액(원), 주문 시각 |
| 구매자 정보 — 예매자 | 계정 ID, 주문 ID, 예매번호, 예매자 성명, 예매자 전화 |
| 구매자 정보 — 결제 | 주문 ID, 결제 수단, 금액(원), 상태, 승인 시각 |
| 관련 게시물 | 계정 ID, 후기 ID, 회차 ID, 본문, 상태, 작성 시각 |
| 접속기록 | 계정 ID, 접속 시각, 접속 IP, 기기 정보 |

- 시각 칸은 KST ISO 8601(`2026-12-05T07:00:00.000+09:00`) [가정], 없으면 빈 칸. 금액은 정수 글자. 이 목록 밖의 칸(위험 점수·봇 라벨·TLS 지문·연결 그래프·행동 요약·조사관 의견·카드·가상계좌·결제 키·경로·요청 ID 등)은 없다(C-T74 ⑤, ADR-0173 결정 6).

#### 3.7 조립(O-8)

- `complianceExtractionFromEnv(env, o)`가 돌려주는 것: `{ counter, extractor, documentBlobs?, missing: string[], close() }`.
  - 원천 넷은 주소가 있을 때만 만든다(토큰은 O-8). 접속기록은 `PEAKET_ACCESS_LOG_CLICKHOUSE_URL`과 비밀이 둘 다 있을 때만, 사용자 이름은 상수 `al_authority_reader`(설정으로 바꾸지 않는다 — 다른 자격으로 바꿔 끼우는 결함을 막는다).
  - 파일 저장소는 `PEAKET_COMPLIANCE_BUCKET`이 있을 때 `S3ComplianceDocumentBlobs({ bucket, kmsKeyId?, endpoint? })`.
  - `missing`은 없는 원천·저장소의 이름 목록. `PEAKET_ENV`가 `local`·`ci`가 아니고(없음은 운영으로 본다 — 감독 바로잡음 2026-12-05, 시험 리뷰 TR-01) `missing`이 비지 않으면 던진다(시작 실패, 글에 설정 이름만).
- `main.ts`: 서비스를 만들기 전에 위를 부르고, `compliance`를 늘 넘긴다 — `{ ...(coreUrl ? { core } : {}), authorityData: counter, authorityExtractor: extractor, ...(documentBlobs ? { documentBlobs } : {}) }`. `missing`이 있으면 경고 한 줄(이름만). 종료 때 `close()`.
- 배포 값: `deploy/workloads/ops-svc/values.yaml`에 `PEAKET_PURCHASE_GRPC_ADDR`·`PEAKET_PAYMENT_GRPC_ADDR`가 없으면 그 환경 값 파일이 넣는 자리를 확인하고, 새 이름은 증거 저장소처럼 `compliance:` 덩어리(값 빈 칸)와 주석. 비밀(`PEAKET_AL_AUTHORITY_READER_PASSWORD`)은 Secret으로(주석만). 차트 템플릿이 그 덩어리를 env로 옮기는지 구현이 확인하고, 옮기지 않으면 env 칸에 주석으로만 두고 정리 목록에 올린다(차트 고침은 이 묶음 밖).

#### 3.8 로그와 감사(asvs control-tower 16.2.5, `ports.ts:212`)

- 유스케이스 로그 포트 `{ info, warn }`: 성공 `{ event: 'data-request-extract', requestId, items, rows }`·셈 `{ event: 'data-request-count', requestId, items }`, 실패 `{ event: 'data-request-extract-failed', requestId, result, item?, code? }`. `code`는 gRPC 상태 번호나 HTTP 상태·오류 이름뿐. 대상자 값·계정 ID·행 칸 값·원천 오류 글·SQL을 싣지 않는다.
- 감사: 지금의 `DATA_REQUEST_EXTRACTED`(SYSTEM, detail은 문서 ID·SHA-256) 하나를 그대로 두고 detail에 `rows`(행 합)를 더해도 된다 [가정]. 대상자 값·행 값은 넣지 않는다. 실패는 감사 사건을 새로 만들지 않는다(사건 목록 `COMPLIANCE_EVENT_ACTIONS`를 바꾸지 않는다. 뒤쪽 묶음이 지표로 센다). 내려받기의 `DATA_EXPORT` 열람 기록은 뒤쪽 묶음이다.

### 4. 공개 인터페이스(시험이 기댈 이름. 다르면 '시험 이의')

`services/ops-svc/src/modules/compliance/index.ts`가 내보낸다.

| 이름 | 모양 |
| --- | --- |
| `AuthorityExtraction` | `new AuthorityExtraction({ sources: AuthoritySources, clock: Clock, log: AuthorityExtractionLog, rowLimit?: number, totalBudgetMs?: number })`. `countRows(input)`·`extract(input)`은 기존 포트 그대로(§2 첫 줄) |
| `AuthoritySources` | `{ accounts?: AuthoritySubjectSource & AuthorityRowSource; orders?: AuthoritySubjectSource & AuthorityRowSource; payments?: AuthorityRowSource; posts?: AuthorityRowSource; accessLogs?: AuthorityRowSource }` |
| `AuthoritySubjectSource` | `resolve(q: { dataRequestId: string; subjects: readonly DataRequestSubject[] }): Promise<readonly (readonly string[])[]>` |
| `AuthorityRowSource` | `count(q: AuthorityQuery): Promise<number>`, `page(q: AuthorityQuery, cursor: string): Promise<{ rows: readonly AuthorityRow[]; nextCursor: string }>` |
| `AuthorityQuery` | `{ dataRequestId: string; ids: readonly string[]; item: DataItemKind; periodFromMs?: number; periodToMs?: number }` |
| `AuthorityRow` | 합 형, 꼬리표 `kind`: `'SUBSCRIBER_INFO'`(`accountId, phone, email, joinedAtMs, savedBookerName`) / `'BOOKINGS'`(`accountId, orderId, bookingNo, eventId, status, amountKrw, orderedAtMs`) / `'BUYER'`(`accountId, orderId, bookingNo, buyerName, buyerPhone`) / `'PAYMENT_META'`(`orderId, method, amountKrw, status, approvedAtMs: number \| null`) / `'POSTS'`(`accountId, reviewId, eventId, body, status, createdAtMs`) / `'ACCESS_LOGS'`(`accountId, atMs, clientIp, userAgent`) |
| `AuthorityExtractionFailed` | `Error`, `result: 'source-error' \| 'out-of-scope' \| 'over-limit'`, `item?: DataItemKind` |
| `AuthorityExtractionLog` | `{ info(obj: Record<string, unknown>, msg: string): void; warn(obj: Record<string, unknown>, msg: string): void }` |
| `buildAuthoritySubmissionCsv` | `(input: { request: DataRequestRecord; items: readonly DataItemKind[]; periodFromMs?: number; periodToMs?: number; generatedAtMs: number; unresolvedSubjects: number; rows: readonly AuthorityRow[] }) => Uint8Array` |
| 상수 | `AUTHORITY_ROW_LIMIT`(100000), `AUTHORITY_USE_LIMIT_NOTICE`(§3.6 글), `AUTHORITY_SUBMISSION_SECTIONS`(§3.6 구역 이름 → 칸 이름 목록), `AL_AUTHORITY_READER`(`'al_authority_reader'`) |
| 원천 어댑터 | `GrpcAuthorityIdentity`·`GrpcAuthorityPurchase`·`GrpcAuthorityPayment`·`GrpcAuthorityCore`(`new …({ address: 'host:port', internalToken?: string })`, `close()`), `ClickHouseAuthorityAccessLogs`(`new …({ baseUrl, password, fetch? })`) |
| 조립 | `complianceExtractionFromEnv(env: NodeJS.ProcessEnv, o: { clock: Clock; log: AuthorityExtractionLog }): { counter: AuthorityDataCounter; extractor: AuthorityExtractor; documentBlobs?: ComplianceDocumentBlobs; missing: readonly string[]; close(): void }` |

- `rowLimit`·`totalBudgetMs`는 시험이 작은 값으로 줄이려고 둔다(기본값은 상수). 운영 조립은 넘기지 않는다.

### 5. 판정 항목별 시험(시험 담당)

- `.claude/skills/peaket-test-antipatterns/SKILL.md`를 먼저 읽는다. 고정 대기 금지, 내부 업무 로직 모킹 금지 — **가짜는 원천 포트(gRPC·ClickHouse 경계) 자리에만** 둔다(유스케이스·CSV·한 번 더 보기·`DataRequests`는 진짜). 그 가짜의 짝은 통합 시험(§5.2)의 실제 처리기·ClickHouse다. 음성 단언(0건·없음)은 같은 시험 안 양성 단언과 짝.
- 시험 이름은 `<판정 ID> <세부 번호> …`(예 `C-T78 ④ ⓐ 자료 주인이 남의 계정 행을 섞으면 out-of-scope이고 파일이 없다`). 이 묶음 판정 밖의 ID·ASVS 태그는 달지 않는다. C-T17은 정본에 세부 번호가 없어(장부 항목 하나) ⓐ부터 쓰고 ①②…를 쓰지 않는다(장부가 없는 세부로 읽지 않게).

#### 5.1 단위 시험(Docker 없음)

| 파일 | 번호·단언 |
| --- | --- |
| `test/authority-submission-csv.test.ts` | **C-T74 ⑤ ⓐ** 첫 세 바이트가 BOM이고, 머리 여덟 줄의 첫 칸·둘째 칸이 §3.6 표대로(요청 ID·종류·항목·기간 KST·만든 시각·못 찾은 수), 8줄 둘째 칸이 `AUTHORITY_USE_LIMIT_NOTICE`이고 그 상수에 `제18조 제5항`·`목적`·`안전`이 든다. **ⓑ** 항목마다 구역 이름 줄 다음 칸 이름 줄이 `AUTHORITY_SUBMISSION_SECTIONS`와 글자까지 같고, 파일 전체 칸 이름의 합집합이 그 목록뿐이며 금지 낱말(`위험`·`점수`·`봇`·`TLS`·`JA4`·`그래프`·`행동`·`의견`·`카드`·`가상계좌`·`결제 키`·`경로`) 칸이 없다(양성 짝: 고른 항목의 구역은 있고 고르지 않은 항목의 구역은 없다). **ⓒ** `=1+1`·`+82…`·`-1`·`@x`·탭으로 시작하는 본문·기기 정보가 `'`로 시작하는 칸이 되고, `"`가 든 값은 `""`로 싸인다(양성 짝: 보통 글은 그대로). **ⓓ** 저장된 예매자 성명이 빈 계정은 성명 빈 칸·비고 `저장하지 않음`, 있는 계정은 성명 그 값·비고 빈 칸(정본 ⓒ). **ⓔ** 같은 입력이면 같은 바이트, 줄 끝은 모두 CRLF, 행 0인 구역도 구역 이름 줄(`행 수` 0)과 칸 이름 줄이 있다 |
| `test/authority-extraction.test.ts` | 원천 포트 가짜(메모리, 부른 질의를 적는 것) + 진짜 `AuthorityExtraction`. **C-T17 ⓐ** 잇기: 전화·이메일·계정 ID 대상자는 identity, 예매번호 대상자는 purchase로 가고 그 계정을 identity에 ACCOUNT_ID로 한 번 더 보낸다. 모든 원천 질의의 `ids`가 S 안이고 S 밖 계정이 없다. 못 찾은 대상자 수가 머리 7줄에 든다. **C-T17 ⓑ** 유효 기간: 요청서 기간이 있고 추출 기간이 비면 요청서 기간이, 둘 다 있으면 겹친 구간이 원천 질의에 가고(O-4), SUBSCRIBER_INFO 질의에는 기간이 없다. **C-T17 ⓒ** BUYER_INFO는 BOOKINGS를 기간 없이 읽고 그 주문 ID 전부(1,500개면 1,000·500 두 번)로 payment를 부른다. 계정 ID 600개는 500·100 두 번. **C-T78 ④ ⓐ~ⓕ**(모두 `AuthorityExtractionFailed('out-of-scope')`, 결과 없음): 남의 계정 행, 기간 밖 예매 행(끝 경계와 같은 시각 포함), 기간 밖 주문의 예매자 칸(BUYER 행의 주문이 내부 BOOKINGS에서 기간 밖), 보내지 않은 주문 ID의 결제 메타, 기간을 줬는데 승인 시각이 없는 결제 메타, BOOKINGS를 물었는데 BUYER 꼬리표 행. 양성 짝: 같은 원천에서 범위 안 행만 주면 성공하고 행 수가 맞다. **C-T78 ① ⓐ** 원천 하나(예 posts)가 던지면 뽑기 전체가 `source-error`로 던지고(다른 항목이 성공해도 결과 없음), 셈도 던진다. 원천 없음(배선 안 됨)도 같다. **C-T78 ① ⓑ** 같은 커서가 다시 오면·같은 주문 ID가 두 쪽에 오면 `source-error`(무한 반복·중복 숨김 막기), `nextCursor`가 빌 때까지 쪽을 넘긴다(쪽 셋을 다 부른다). **C-T78 ① ⓒ** `rowLimit: 3`에서 한 항목 4행이면 뽑기 `over-limit`, 셈은 4를 그대로 돌려준다. BUYER_INFO 셈 = 예매자 칸 셈 + 결제 메타 셈. **C-T78 ① ⓓ** 로그를 받아 적어, 성공·실패 모든 줄을 JSON으로 이은 글에 대상자 값(전화·이메일·예매번호)·계정 ID·행 값(예매자 이름·전화·본문·IP)·원천 오류 글(가짜가 던진 글에 카나리아)이 없고, 성공 줄에 `requestId`·`rows`, 실패 줄에 `result`가 있다 |
| `test/compliance-extraction-wiring.test.ts` | **C-T59 ⑤ 조립 ⓐ** `complianceExtractionFromEnv`: local·ci에서 원천 설정이 비면 `missing`에 그 이름들이 있고 던지지 않으며, 그때 뽑기는 `source-error`(값을 지어내지 않음). `PEAKET_ENV=staging`·`prod`·`demo`에서 하나라도 비면 던지고 글에 설정 이름이 든다(값·비밀은 없다). 다 있으면 `missing`이 비고 `documentBlobs`가 있다. **ⓑ** 시작 파일 경계: `src/main.ts` 글에 `complianceExtractionFromEnv(` 호출이 하나 있고, `compliance:` 배선에 `authorityData`·`authorityExtractor`·`documentBlobs`가 그 결과에서 들어가며 `coreUrl` 조건 밖이다(core-svc 조립 시험과 같은 글 경계, 약점은 §10 4) |
| `test/compliance-data-requests.http.test.ts`(고침 없음) | 기존 시험이 그대로 통과해야 한다(가짜 추출기 배선) |

#### 5.2 통합 시험(Docker, `docker` 잠금) — `test-int/authority-extraction.int.test.ts`와 도우미 `test-int/access-log-users.ts`

- 무대: ops PostgreSQL(`migrateOps`), ClickHouse(`startClickHouse`, `001_access_log.sql`을 단일 노드로 바꿔 적용 — `access-log-retention.int.test.ts:63-66`과 같은 방식, `002_users.sql`은 도우미로 모든 비밀번호 자리를 바꿔 적용), S3 흉내(moto, 같은 시험 파일의 꼴) 버킷 하나와 실제 `S3ComplianceDocumentBlobs`, 자료 주인 넷 — 각 서비스의 `authorityDataHandlers` + `Memory…` 저장소를 원본 경로(`../../<서비스>/src/modules/authority-data/index.js`)로 가져와 `@grpc/grpc-js` 서버로 루프백 포트에 올린다(O-2). 토큰은 identity·purchase·payment 처리기에 grpc 토큰 A, core 처리기에 http 토큰 B(서로 다른 값, T-3).
- ops 쪽은 `createService` + `AppModule.register({ database, compliance: { reauth: 패스키 가짜, …complianceExtractionFromEnv(시험 env) } })`(재인증은 identity 경계 가짜, 기존 시험 꼴). 시험 env는 네 주소·ClickHouse 주소·`al_authority_reader` 비밀번호·토큰 A·B·버킷·S3 끝점.
- 씨앗: 대상 계정 둘(병합 하나 포함)·남 계정 하나, 주문(기간 안·밖·끝 경계·가상계좌 승인이 기간 안인 기간 앞 주문), 결제, 후기(본문에 `=HYPERLINK(...)`), 접속기록 줄(대상·남·기간 밖), 각 원천의 금지 칸 자리에 카나리아(`saved_booker_phone`·닉네임, 남 주문 예매자 이름, 접속기록 `path`·`request_id`).

| 번호 | 단언 |
| --- | --- |
| **C-T59 ⑤** | SUBSCRIBER 요청(항목 SUBSCRIBER_INFO·BOOKINGS·BUYER_INFO)을 operator A가 등록 → 추출 요청(셈이 원천에서 센 값과 같음, BUYER_INFO는 두 원천 합) → commander가 '범위를 고쳐 다시 요청'으로 거부 → A가 기간을 좁혀 다시 요청 → 다른 commander가 패스키 재인증으로 승인 → 응답이 EXTRACTED. S3 버킷의 그 요청 머리 아래 객체가 하나이고 그 SHA-256이 상세의 제출 파일 SHA-256과 같다. 파일을 내려받아(HTTP 경로) 파싱하면 고른 항목의 구역만 있고, 행은 좁힌 기간·대상 계정 묶음 안의 것뿐이며(남 계정·기간 밖·끝 경계 행 0건, 양성 짝: 기간 안 행이 다 있다), 병합 계정 행이 든다. 감사 체인에 `DATA_REQUEST_EXTRACTED`가 하나이고 그 줄 글에 대상자 값·계정 ID가 없다 |
| **C-T59 ⑥** | 위 요청에 다른 SHA-256으로 제출 기록 → 422 `data-request-submission-mismatch`, `provision_ledger` 행 0. 같은 SHA-256이면 SUBMITTED이고 대장 행 하나(양성 짝) |
| **C-T17 ⓓ** | 법원 허가서 없는 CDR 요청 등록 → 422 점검표 실패, 요청 행 없음, 거부 감사 사건 하나(`DATA_REQUEST_REFUSED`, 까닭 `courtWarrantAttached`) |
| **C-T17 ⓔ** | 허가서 있는 CDR 요청(항목 ACCESS_LOGS·BOOKINGS, 기간)을 끝까지: 파일의 접속기록 구역은 대상 계정·기간 안 줄만(남 계정·기간 밖 0건, 양성 짝), 칸은 네 칸뿐이고 `path`·`request_id` 카나리아가 파일 어디에도 없다. 제출 기록 뒤 대장 행에 SHA-256·제출 일시·받는 기관이 있다 |
| **C-T17 ⓕ** | 접속기록 자격 실제 확인: `al_authority_reader`로 `SELECT path FROM access_log.access_log`는 권한 오류, 네 칸 읽기와 셈은 된다(감독에게 10 ⓐ ⓑ, 행 정책이 있는 표에서 팬 줄이 보인다). 다른 자격(`al_admin_reader`)으로 바꾼 조립은 팬 줄을 못 읽어 C-T17 ⓔ가 실패한다(시험 담당이 '실패 확인'에 흉내로 적는다) |
| **C-T74 ⑤** | REPORT 요청(공연법, 기재 사항을 모두 갖춤, 항목 POSTS·BUYER_INFO)을 끝까지: 파일 머리 8줄이 문구 상수, 칸 이름이 §3.6 목록뿐(금지 낱말 없음), 후기 본문의 `=HYPERLINK`가 `'`로 정화, 결제 구역에 카드·가상계좌 카나리아 없음, 결제 수단이 T-1의 세 값 가운데 하나 |
| **C-T78 ①** | core 서버를 멈춘 채(서버 닫기) 승인 → 응답 APPROVED, 버킷에 그 요청 객체 0, 제출 파일 문서 행 0, `DATA_REQUEST_EXTRACTED` 0. core에 틀린 토큰(A)을 싣는 조립도 같은 결과(토큰 배선 틀림을 잡는다) |
| **C-T78 ④** | purchase 메모리 저장소 대신 남 계정 행을 섞어 주는 '짓궂은 처리기'(같은 계약, 시험 파일 안 작은 gRPC 처리기 — 원천 포트 밖이라 ops 업무 로직 모킹이 아니다)를 올리고 승인 → APPROVED, 객체 0, 문서 행 0. 실패 로그 줄에 `out-of-scope` |

- 처음 기대(기준 트리): 새 단위 시험은 없는 공개 이름 가져오기로 파일째 실패, 통합 시험도 같은 까닭. `access-log-retention.int.test.ts`는 도우미로 바꾼 뒤에도 기준 트리에서 통과해야 한다(바뀐 것은 비밀번호 자리뿐). 시험 담당은 가져오기 실패가 '없는 이름' 까닭뿐인지 적고, 앞 묶음들처럼 작업 폴더 밖 일회용 사본에 바른 구현 표본을 두어 단언이 통과하는지와 §6 흉내가 빨강인지 적는다(사본에 `node_modules`·`packages` 연결을 걸지 않는다 — 규칙 문서 2026-12-05 덧붙임. 걸어야 하면 끝나고 모든 깊이의 연결을 끊는다).

### 6. 틀린 구현 표본(시험 리뷰가 읽어 보고, 시험 담당이 흉내 내어 확인한다)

| # | 결함 | 잡을 시험 |
| --- | --- | --- |
| P1 | **범위 밖 누출**: 받은 행을 한 번 더 보지 않고 그대로 파일에 | C-T78 ④(단위 ⓐ~ⓕ, 통합) |
| P2 | 예매자 칸의 기간 재확인 빠짐(계정 ID만 봄) | C-T78 ④ ⓒ |
| P3 | 추출 기간만 쓰고 요청서 기간을 무시 | C-T17 ⓑ, C-T59 ⑤(좁힌 기간) |
| P4 | 끝 경계를 `<=`로 | C-T78 ④ ⓑ, C-T59 ⑤ |
| P5 | **부분 실패를 성공으로**: 실패한 원천의 구역을 빼고(또는 빈 구역으로) 파일을 만듦 | C-T78 ① ⓐ, 통합 C-T78 ① |
| P6 | 셈에서 실패한 항목을 0으로 보임 | C-T78 ① ⓐ(셈 던짐) |
| P7 | 범위 밖 행을 버리고 나머지로 성공 | C-T78 ④(결과 없음 단언) |
| P8 | 상한 무시·셈에서도 상한으로 자름 | C-T78 ① ⓒ |
| P9 | 같은 커서 반복에서 무한 반복·중복 행을 조용히 합침 | C-T78 ① ⓑ |
| P10 | **문구 빠짐**·머리 줄 빠짐 | C-T74 ⑤ ⓐ, 통합 C-T74 ⑤ |
| P11 | 수식 정화 빠짐 | C-T74 ⑤ ⓒ, 통합 C-T74 ⑤ |
| P12 | 금지 칸을 더함(접속기록 `path`, 다른 곳에서 가져온 위험 점수) | C-T74 ⑤ ⓑ, C-T17 ⓔ |
| P13 | 성명 없음 표시 빠짐 | C-T74 ⑤ ⓓ |
| P14 | **감사 빠짐**: EXTRACTED 전이에 감사 사건 없음, 감사 detail에 대상자 값 | C-T59 ⑤(감사 하나·값 없음) |
| P15 | 로그에 대상자 값·계정 ID·행 값·원천 오류 글 | C-T78 ① ⓓ |
| P16 | **부르는 쪽 머리 값 빠짐**(`caller` 없이 클라이언트를 만듦) | 통합 C-T59 ⑤(자료 주인이 `PERMISSION_DENIED` → APPROVED) |
| P17 | core에 grpc 토큰, identity에 http 토큰(T-3 어김) | 통합 C-T78 ① 둘째 단언, C-T59 ⑤ |
| P18 | 접속기록을 `SELECT *`나 다른 자격으로 읽음 | C-T17 ⓔⓕ(권한 오류로 실패) |
| P19 | 예매번호 대상자를 identity 병합 확인 없이 씀 | C-T17 ⓐ |
| P20 | 결제 메타 주문을 기간 안 주문으로만 좁힘(기간 안 승인된 앞선 주문 빠짐) | C-T17 ⓒ, 통합 C-T59 ⑤ 씨앗 |
| P21 | `main.ts`가 파일 저장소·추출기를 넘기지 않거나 `coreUrl` 조건 안에 둠 | C-T59 ⑤ 조립 ⓑ |
| P22 | 운영 환경에서 원천이 없는데 조용히 시작 | C-T59 ⑤ 조립 ⓐ |

### 7. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `services/ops-svc/test/authority-submission-csv.test.ts`(새) | §5.1 | 시험 |
| `services/ops-svc/test/authority-extraction.test.ts`(새) | §5.1 | 시험 |
| `services/ops-svc/test/compliance-extraction-wiring.test.ts`(새) | §5.1 | 시험 |
| `services/ops-svc/test-int/authority-extraction.int.test.ts`(새) | §5.2 | 시험 |
| `services/ops-svc/test-int/access-log-users.ts`(새, 도우미) | 모든 `${PEAKET_AL_…_PASSWORD}` 바꾸기, 남으면 던짐 | 시험 |
| `services/ops-svc/test-int/access-log-retention.int.test.ts` | 67~72행을 도우미 호출로(다른 단언은 그대로) | 시험 |
| `services/ops-svc/src/modules/compliance/domain/authority-extract.ts`·`authority-submission.ts`(새) | §3 | 구현 |
| `services/ops-svc/src/modules/compliance/application/authority-extraction.ts`(새) | §3.3~§3.5 | 구현 |
| `services/ops-svc/src/modules/compliance/adapters/grpc-authority-{identity,purchase,payment,core}.ts`·`clickhouse-authority-access-logs.ts`·`authority-extraction-wiring.ts`(새) | §3.4·§3.7 | 구현 |
| `services/ops-svc/src/modules/compliance/index.ts` | §4 내보내기 | 구현 |
| `services/ops-svc/src/main.ts` | §3.7(import, 조립 한 덩어리, `compliance` 배선, 경고, 종료 때 닫기) | 구현 |
| `deploy/workloads/ops-svc/values.yaml` | §3.7 새 이름·주석 | 구현 |
| `docs/features/control-tower.md` | §15 2026-12-05 줄에 이 묶음 [가정](CSV 모양·문구 글·내부 잇기·전체 예산 60초)의 자리 한 구절 | 구현 |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `src/app.module.ts`, `application/data-requests.ts`(다시 뽑기·지표는 뒤쪽), 자료 주인 서비스 원본·계약·메시·`002_users.sql`·`tools/ci/access-log-config.*`(감독에게 10 ⓑ면 멈추고 보고), CLAUDE.md(감독) | — |

### 8. 게이트(구현 담당, 저장소 뿌리 기준)

1. 의존 dist: `pnpm exec turbo run build --filter=@peaket/ops-svc^...`(막히면 패키지별 `tsc -b`).
2. 타입: `pnpm exec turbo run typecheck --filter=@peaket/ops-svc`(시험 폴더가 자료 주인 넷 원본을 가져오므로 그 넷이 타입 오류 없이 읽혀야 한다).
3. 단위: `pnpm --filter @peaket/ops-svc test`(전체, 새 셋 포함. 실패가 있으면 이 묶음 파일을 읽는 시험인지 적는다).
4. 통합(Docker 잠금): `pnpm --filter @peaket/ops-svc test:integration test-int/authority-extraction.int.test.ts test-int/access-log-retention.int.test.ts test-int/compliance-records.int.test.ts`. 끝나면 컨테이너·볼륨을 지우고 잠금을 푼다.
5. 린트: `pnpm exec eslint services/ops-svc/src/modules/compliance services/ops-svc/src/main.ts`, `pnpm lint`(다른 갈래 탓 실패는 적는다).
6. 장부: `node tools/ci/ledger.mjs`(다시 쓰기) → `--check` 0. C-T17·C-T59 ⑤⑥·C-T74 ⑤·C-T78 ①④가 '자동 시험'이 되는 것 말고 다른 수가 바뀌면 적는다.
7. 문서: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0, 경고가 기준보다 늘지 않음), `node tools/ci/records.mjs --check`.
8. 그대로인지: `node tools/ci/access-log-config.mjs`, `node tools/ci/mesh-policies.mjs --check`, `pnpm --filter @peaket/contracts gen:check`.
9. 배포 값을 바꿨으면 그 차트 검사(`node --test "deploy/**/test/*.test.mjs"` 가운데 ops-svc 값을 읽는 것, 없으면 '해당 없음').

### 9. 다른 갈래와 겹칠 파일(develop 최근 3일 커밋 수, 2026-12-05)

| 파일 | 최근 | 줄이는 법 |
| --- | --- | --- |
| `services/ops-svc/src/main.ts` | 11 | 조립 한 덩어리를 `compliance` 배선 바로 앞에, `compliance:` 덩어리 고침, 종료 블록 한 줄. 합치기 직전 HEAD에서 다시 붙인다 |
| `src/app.module.ts` | 13 | 고치지 않는다 |
| `src/modules/compliance/` | 5(같은 갈래 F-03-7·F-07-11) | 새 파일, `index.ts` 몇 줄 |
| `deploy/workloads/ops-svc/values.yaml` | 2 | 덩어리 하나 |
| `docs/features/control-tower.md` | 3(같은 갈래) | §15 한 구절 |
| `test-int/access-log-retention.int.test.ts` | 0 | 바꾸기 줄만 |

- 열린 다른 갈래(worktree 이름으로만 봄): cs(ops CS)·forensics(ops 조사)·notify(core·identity)·payment-edge(payment·purchase)·alerts(경보 규칙)·ledger. ops-svc `main.ts`가 cs·forensics와 겹칠 수 있다.

### 10. 위험과 남은 몫

1. **★ 영영 실패하는 뽑기(O-10)**: 상한 초과·범위 밖은 다시 해도 같은 결과일 수 있는데, APPROVED에서 나갈 전이가 없다(거부는 PENDING_APPROVAL에서만, `data-requests.ts:292`). 뒤쪽 정비 작업은 정본 P7대로 계속 다시 뽑고 경보가 사람을 부른다. 빠져나갈 길은 소유자 결정 뒤 새 묶음.
2. **승인 요청 안 뽑기 시간**: 원천이 느리면 승인 응답이 15초 가까이 걸린다(O-9). 뒤쪽 묶음 전까지는 넘친 건이 APPROVED에 남고 다시 뽑는 길이 없다(지금과 같다).
3. **접속기록 읽기 크기·시간**: `account_id` 거르기는 색인이 없어 기간 파티션을 훑는다. 운영 크기에서 5초를 넘을 수 있다(T4, 운영 확인 표가 SLI로 본다).
4. **시작 파일 글 경계 시험의 약점**: `main.ts`를 정규식으로 보는 시험은 덩어리 위치까지는 못 가린다(core 조립 시험 TR-02와 같다). `-stage` 무대가 실제 실행으로 보완한다.
5. **법정 원본 올리기 열림**(감독에게 8 부수 효과)과 **제출 파일 버킷 정본 없음**: 정리 목록.
6. **문구 글은 [가정]**: 법률 검토가 바꾸면 상수 하나·시험 한 줄.
7. **두 파드 겹침·남는 객체**: 승인 안 뽑기와 정비 작업이 겹치면 진 쪽이 버킷에 객체를 남길 수 있다. 뒤쪽 묶음의 선점이 막는다(이 묶음만으로는 정비 작업이 없어 겹칠 일이 없다).

### 11. 차례

1. 감독: O-1~O-10을 '감독 결정 자리'에 적는다. 바뀐 결정이 §3~§6에 닿으면 시험 전에 이 계획을 고친다.
2. 시험 담당: §5와 §7 시험 줄 → 기준 트리에서 단위 실행(통합은 Docker 잠금) → '실패 확인'(가져오기 실패 까닭, 사본의 바른 구현 표본·§6 흉내).
3. 시험 리뷰(새 세션) → 지적 반영 → 시험 고정.
4. 구현 담당: §7 구현 줄 → §8 게이트 → '시험 결과'.
5. 감독: 기록 커밋(CLAUDE.md 목록 O-2, C-T74 ⑤ 글 O-6, 정리 목록에 O-8 버킷·O-10), 뒤쪽 `F-03-8-ops-retry.md` 커밋.

## 실패 확인

시험 담당 `claude-console-F-03-8-ops-test`, 기준 트리 `17d7fff86`(구현 없음), 2026-12-05.

- **쓴 시험**: 단위 `test/authority-submission-csv.test.ts`(C-T74 ⑤ ⓐ~ⓔ, 5개)·`test/authority-extraction.test.ts`(C-T17 ⓐⓑ(다섯 경우)ⓒ, C-T78 ④ ⓐ~ⓕ(일곱 경우), C-T78 ① ⓐ~ⓓ, 18개)·`test/compliance-extraction-wiring.test.ts`(C-T59 ⑤ 조립 ⓐ(ci·local·없음 + staging·prod·demo)·ⓑ, 5개), 통합 `test-int/authority-extraction.int.test.ts`(C-T59 ⑤⑥·C-T17 ⓓⓔⓕ·C-T74 ⑤·C-T78 ①④, 8개), 도우미 `test-int/access-log-users.ts`, 고침 `test-int/access-log-retention.int.test.ts`(002 비밀번호 자리 다섯을 도우미로, 다른 단언 그대로). 계획 §7 밖으로 시험 전용 도우미 `test/authority-submission-parse.ts`(제출 파일 CSV 읽기·계획 §3.6 칸 이름 표, 단위·통합이 함께 씀)를 더했다.
- **단위(기준 트리)**: `pnpm --filter @peaket/ops-svc exec vitest run test/authority-submission-csv.test.ts test/authority-extraction.test.ts test/compliance-extraction-wiring.test.ts` → 28개 모두 실패, 까닭은 '아직 없음'뿐이다 — `AuthorityExtraction is not a constructor`(18), `buildAuthoritySubmissionCsv is not a function`(4)·`AUTHORITY_SUBMISSION_SECTIONS`가 undefined(1), `complianceExtractionFromEnv is not a function`(4), main.ts에 `complianceExtractionFromEnv(` 호출 0개(1). 타입 검사(`tsc -p services/ops-svc --noEmit`)는 오류 27이 모두 이 네 파일의 없는 내보내기(TS2305·TS2724)와 그 때문에 생긴 로그 형 암묵 any(TS7006)다.
- **통합(기준 트리, `docker` 잠금 07:37~07:38)**: `pnpm --filter @peaket/ops-svc test:integration test-int/access-log-retention.int.test.ts test-int/authority-extraction.int.test.ts` → access-log-retention 3/3 통과(도우미로 바꾼 뒤에도 그대로), authority-extraction은 `beforeAll`의 `complianceExtractionFromEnv is not a function`으로 8개 건너뜀(파일 실패). 그 줄까지의 무대(PostgreSQL 마이그레이션, ClickHouse 표·사용자·씨앗, moto S3 버킷·KMS 키, 자료 주인 넷의 실제 처리기 루프백, 짓궂은 purchase)는 오류 없이 섰다. 컨테이너는 `rm -f -v`로 지웠고(남은 `wc-f038ops-*` 0) 잠금을 놓았다.
- **감독에게 10 ⓑ(행 정책)는 기준 트리에서 막히지 않는다**: 일회용 ClickHouse 24.12.6.70에 `001`(단일 노드)·`002`를 그대로 적용해 본 결과 — 정책 없는 `al_authority_reader`가 `admin_rows_only` 정책이 있는 `access_log`에서 팬 줄·관리 줄을 다 읽고, `count()`·`count(ts)` 둘 다 되며, `SELECT path`는 `ACCESS_DENIED`(497)다. `al_admin_reader`는 팬 줄 0. 그래서 `002_users.sql`·`tools/ci/access-log-config.*` 고침은 필요 없다. 대상 판 26.8 LTS에서는 보지 않았다(시험 이미지가 24.12, `clickhouse.ts` 머리 주석). ⓕ 시험은 셈을 `count(ts)`로 보고(구현이 어느 쪽을 써도 되게), 양성 짝으로 `al_admin_reader`의 팬 줄 0을 단언한다.
- **바른 구현 표본**: 만들지 않았다(감독 지시 '되도록 만들지 않음'). 그래서 새 단언이 바른 구현에서 통과하는지는 구현 담당의 §8 게이트에서 처음 본다. 아래 §6 대응은 흉내 실행이 아니라 시험 글로 짚은 것이다.
- **§6 틀린 구현 → 잡는 시험**: P1 C-T78 ④ ⓐ~ⓕ(단위)·통합 C-T78 ④ / P2 ④ ⓒ / P3 C-T17 ⓑ(질의 기간)·통합 C-T59 ⑤ 첫 셈(BOOKINGS 4가 5로) / P4 ④ ⓑ(끝 경계 행)·통합 C-T59 ⑤(o4)·C-T17 ⓔ(끝 경계 접속 줄) / P5 C-T78 ① ⓐ·통합 C-T78 ① / P6 ① ⓐ(셈 던짐)·통합 C-T78 ①(rowCounts 없음) / P7 ④ 전부(결과 없음) / P8 ① ⓒ(over-limit, 셈 4·6 그대로) / P9 ① ⓑ(같은 커서는 다섯 번째에 끝내 막지 않는 구현이 성공해 빨강) / P10 C-T74 ⑤ ⓐ·통합 C-T59 ⑤·C-T74 ⑤ / P11 ⑤ ⓒ·통합 C-T74 ⑤(`=HYPERLINK`) / P12 ⑤ ⓑ(공개 상수와 파일 칸 모두 계획 표와 같음)·통합 C-T17 ⓔ(네 칸, path·request_id 카나리아) / P13 ⑤ ⓓ·통합 C-T59 ⑤(M1 '저장하지 않음') / P14 통합 C-T59 ⑤(EXTRACTED 감사 하나, 대상자 값·계정 ID 없음) / P15 ① ⓓ / P16 통합 전부(처리기가 호출자 ops-svc 아니면 PERMISSION_DENIED → APPROVED) / P17 통합 C-T78 ① 양성 짝·C-T74 ⑤(core는 토큰 B만, identity·purchase·payment는 A만) / P18 통합 C-T17 ⓔ(`SELECT *`는 497로 뽑기 실패, 다른 자격은 비밀번호·행 정책으로 팬 줄 0) / P19 C-T17 ⓐ(T4를 ACCOUNT_ID로 identity에 다시 보내 M4가 S에 듦) / P20 C-T17 ⓐⓒ(결제 메타 질의가 기간 앞 주문까지)·통합 C-T59 ⑤(o6) / P21 C-T59 ⑤ 조립 ⓑ / P22 조립 ⓐ(staging·prod·demo × 설정 일곱).
- **시험이 기대는 [가정]·해석(리뷰가 볼 것)**: ① 성공 로그 줄 `event: 'data-request-extract'`·`requestId`·`rows`(계획 §3.8), 실패 줄 `requestId`·`result` ② `AuthorityExtractionFailed.item` — 원천 실패는 `'POSTS'`, 상한은 `'BOOKINGS'`를 단언 ③ 구역 차례는 추출 요청의 항목 차례(§3.6 '요청 차례') ④ `PEAKET_ENV`가 없으면 local처럼 던지지 않는다(O-8 '(또는 없음)' 그대로. platform `internalGrpcTokenFromEnv`는 없음을 prod로 보니 구현이 그 함수를 그대로 쓰면 이 경우와 어긋난다) ⑤ IPv4는 `::ffff:` 없이 IPv4 글(§3.4 [가정]) ⑥ 설정이 다 비면 `missing`에 일곱 이름(원천 넷·접속기록 주소·비밀·버킷)이 들고, 하나만 빠지면 그 하나뿐이다(KMS 키·S3 끝점을 넣었을 때. 둘이 빠졌을 때 `missing`에 드는지는 단언하지 않는다) ⑦ 통합 무대는 moto KMS 키로 SSE-KMS를 쓴다.
- **덮지 못한 것**: 계획 §5.2 씨앗의 '`saved_booker_phone`·닉네임'과 '결제 카드·가상계좌 번호' 카나리아는 자료 주인 메모리 저장소에 그 칸이 없어 두지 못했다(금지 값은 계약에 칸이 없다는 것을 C-T77이 이미 봄). C-T74 ⑤ 통합은 금지 낱말 칸 없음·결제 수단 세 값으로 대신 본다. C-T17 ⓕ의 '다른 자격으로 바꾼 조립' 흉내는 실행하지 않고 위 P18로 적었다.
- **시험 리뷰 TR-01·TR-02 반영(2026-12-05 07:44, 시험 담당)**: TR-01 — `compliance-extraction-wiring.test.ts` ⓐ에서 `PEAKET_ENV` 없음을 local·ci 쪽에서 빼고 staging·prod·demo와 같은 '하나라도 비면 시작 실패, 글에 설정 이름만·값·비밀 없음' 쪽으로 옮겼다(위 [가정] ④는 이것으로 바뀜, 계획 §3.7 감독 바로잡음). TR-02 — `authority-extraction.test.ts` C-T78 ④에 같은 `tamper` 틀로 통신이용자정보(남 계정)·관련 게시물(남 계정·기간 앞·끝 경계)·접속기록(남 계정·기간 앞·끝 경계) 일곱 경우를 더했고, 양성 짝은 항목별 정직한 행 수 표로 본다. 기준 트리 다시 실행: 세 파일 36개 모두 실패, 까닭은 여전히 '아직 없음'(`AuthorityExtraction is not a constructor`·`buildAuthoritySubmissionCsv is not a function`·`AUTHORITY_SUBMISSION_SECTIONS` undefined·`complianceExtractionFromEnv is not a function`·main.ts 호출 0개)뿐, 타입 검사도 없는 내보내기 밖의 오류 없음. 사본은 만들지 않았다.
- **CI**: 새 통합 파일은 `ci-node.yml`의 ops-svc 통합 잡(`pnpm --filter @peaket/ops-svc test:integration`)이 그대로 돈다. 가져오는 identity·core 원본의 의존(contracts·platform)은 그 잡의 `--filter=@peaket/ops-svc^...` 빌드가 이미 만든다.

## 리뷰

### 시험 리뷰(claude-console-F-03-8-ops-test-review, 기준 `d39ba5331`, 2026-12-05 07:40~07:41)

**판정: 통과 — 시험 고칠 것 둘(TR-01·TR-02) 뒤 고정.** 기준 트리에서 단위 28개가 '아직 없음'으로 실패하는 것을 다시 확인했다(통합은 읽기만). C-T17 ⓐ~ⓕ·C-T59 ⑤⑥·C-T74 ⑤·C-T78 ①④를 단위 셋·통합 하나로 나눠 양성 짝과 함께 보고, 가짜는 원천 포트(gRPC·ClickHouse 경계)뿐, 고정 대기 없음(moto 준비 재시도 루프 60초 상한뿐). 해석 ①섹션 차례 ②`item` 단언 ③로그 이름 ④IPv4 표기는 계획 §3.4~§3.8대로 맞다.

- **TR-01(중간, Fix-By: test)**: `PEAKET_ENV`가 없으면 local처럼 던지지 않는다는 기대는 틀렸다 — platform `internalGrpcTokenFromEnv`와 `main.ts`는 없음을 운영으로 본다. 없음은 prod처럼 시작 실패(설정 이름만 글에)로 옮긴다. 계획 §3.7의 '(또는 없음)'은 감독이 지운다.
- **TR-02(중간, Fix-By: test)**: 한 번 더 보기 범위 밖 흉내가 BOOKINGS·BUYER·PAYMENT_META에만 있다 — SUBSCRIBER_INFO(남 계정), POSTS·ACCESS_LOGS(남 계정·기간 밖·끝 경계)를 `test.each`에 더한다.
- TR-03(낮음, 참고): ClickHouse 어댑터의 IPv4 변환·`LIMIT 상한+1`·네 칸 선택은 통합으로만 닿는다.
- TR-04(낮음, 참고): 카나리아 일부·C-T17 ⓕ 흉내·P1~P22 흉내 미실행은 고정해도 되는 수준(계약에 칸 없음, 통합 ⓔⓕ가 잡음, 대응표 대조).
- 기존 `access-log-retention.int.test.ts` 고침은 더 엄격해졌을 뿐 단언을 약하게 하지 않는다.

### 시험 리뷰 다시 보기(claude-console-F-03-8-ops-test-review, 기준 `92c57ea2c`)

**판정: 통과 — 시험 고정.** TR-01: `PEAKET_ENV` 없음은 던지는 쪽(staging·prod·demo와 함께)으로 옮겨졌고 설정 이름만·값 없음 단언과 양성 짝이 그대로 걸려 감독 바로잡음(§3.7)과 맞는다. TR-02: C-T78 ④에 통신이용자정보·게시물·접속기록의 남 계정·기간 밖·끝 경계 일곱 경우가 항목 하나씩 따로 돌고 양성 짝은 항목별 정직한 구역·행 수 표로 넓어져, 그 항목 재확인만 빠뜨린 구현을 잡는다. 기준 트리 36개 모두 '아직 없음'으로 실패(통합은 읽기만).

## 시험 결과

구현 담당 `claude-console-F-03-8-ops-impl`, 기준 `6a6a05bd3`(시험 고정), 2026-12-05 07:45~08:09. 고정 시험 파일은 고치지 않았다(시험 이의 없음).

- **구현**: compliance 모듈에 `domain/authority-extract.ts`(원천 포트·행 합 형·유효 기간 ∩·한 번 더 보기·행 열쇠·상수)·`domain/authority-submission.ts`(CSV·문구·구역)·`domain/csv-cell.ts`(수식 정화 칸, 조치 결과서와 함께 쓰도록 `takedown-report.ts`의 같은 규칙을 옮김)·`application/authority-extraction.ts`(`AuthorityExtraction`)·어댑터 여섯(`grpc-authority-channel.ts` 공용 통로 + identity·purchase·payment·core, `clickhouse-authority-access-logs.ts`)·조립 `authority-extraction-wiring.ts`, `index.ts` 내보내기, `src/main.ts`(조립 한 덩어리·`compliance` 배선을 `coreUrl` 조건 밖으로·`missing` 경고·종료 때 닫기). 계획 §3.1과 다른 점: 조립 파일을 `adapters/`가 아니라 모듈 뿌리에 두었다 — 어댑터가 유스케이스를 가져오면 `pnpm lint`(no-restricted-imports, architecture §3.1)가 막아서다(다른 모듈 `wiring.ts`와 같은 자리). 접속기록 셈은 `count()`(기준 트리 확인대로 칸 단위 권한 아래에서 된다).
- **배포 값·정본**: `deploy/workloads/ops-svc/values.yaml` env 칸에 새 설정 이름을 주석으로만 적었다(차트 `peaket-service`에 compliance 덩어리를 env로 옮기는 틀이 없다 — 정리 목록). `docs/features/control-tower.md` §15 2026-12-05 줄에 이 묶음 [가정]의 자리 한 구절.
- **게이트**: 타입 `tsc --noEmit`(ops-svc) 오류 0 / 단위 `pnpm --filter @peaket/ops-svc test` 226 파일 1,857개 통과(새 셋 36개 포함) / 통합(`docker` 잠금 07:56~07:58·08:08) `authority-extraction` 8/8, `access-log-retention` 3/3, `compliance-records`·`compliance-notice`·`compliance-takedown-report`·`access-review` 함께 12/12(다섯 파일 15/15), 남은 컨테이너 0 / 린트 `eslint services/ops-svc/src/modules/compliance services/ops-svc/src/main.ts` 0, `pnpm lint` 0 / 문서 `check_all.py` 오류 0·경고 15(이 묶음 몫 없음), `records.mjs --check` 맞음 / 장부 `ledger.mjs` 다시 씀: 빈칸 367→357, ID만 961→966, 자동 시험 2,649→2,654(control-tower만, 항목 수 4,376 그대로), `--check` 맞음 / 그대로: `access-log-config.mjs` 통과, `mesh-policies.mjs --check` 같음, `contracts gen:check` 같음 / 배포 값 시험 `deploy/workloads/test/workloads.test.mjs`·`evidence-store.test.mjs` 21/21.
- **알림**: staging·prod·demo(`PEAKET_ENV` 없음 포함)는 이제 원천 다섯·버킷 설정이 하나라도 없으면 ops-svc가 시작하지 않는다(O-8). 지금 그 환경 값 파일이 없고 로컬 데모는 `PEAKET_ENV=local`이라 경고만 난다. 환경 값을 만들 때 purchase·payment gRPC 주소·접속기록 주소·비밀·버킷을 함께 넣어야 한다.

## 검증

(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-8-ops-plan | claude-opus-5-5 | 2026-12-05T06:59+09:00 | 2026-12-05T07:18+09:00 |
| test | claude-console-F-03-8-ops-test | claude-opus-5-5 | 2026-12-05T07:19+09:00 | 2026-12-05T07:40+09:00 |
| review | claude-console-F-03-8-ops-test-review | claude-sonnet-5-5 | 2026-12-05T07:40+09:00 | 2026-12-05T07:41+09:00 |
| test | claude-console-F-03-8-ops-test | claude-opus-5-5 | 2026-12-05T07:42+09:00 | 2026-12-05T07:44+09:00 |
| review | claude-console-F-03-8-ops-test-review | claude-sonnet-5-5 | 2026-12-05T07:44+09:00 | 2026-12-05T07:44+09:00 |
| impl | claude-console-F-03-8-ops-impl | claude-opus-5-5 | 2026-12-05T07:45+09:00 | 2026-12-05T08:09+09:00 |
