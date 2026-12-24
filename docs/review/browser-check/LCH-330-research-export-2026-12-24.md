# 브라우저 확인: LCH-330 연구 내보내기(2026-12-24, T2)

- 날짜: 2026-12-24 15:15~15:26 KST
- 커밋: `72dac3c2f`(가지 `integrate/2026-12-24-b`)
- 브라우저: Playwright 번들 Chromium(헤드리스)
- 무대: 실제 ops-svc·identity-svc·core-svc·합본(대기열·구매·결제·입장), PostgreSQL 18, Valkey 8.1, ClickHouse 24.12, 관제 콘솔과 포렌식 운영 빌드. 사건은 60명 몫의 합성 기록이다(`tools/web-checks/console-commands/README.md` '연구 내보내기 무대').
- 명령: `tools/web-checks`에서 `corepack pnpm run console-research` → **3 passed(4.9m)**

| 시나리오(근거 ID) | 결과 | 본 것 |
| --- | --- | --- |
| LCH-330-T2 ① 결과서 승인 전(FX-T10) | 통과 | 내보내기 요청이 403이고 화면이 까닭을 보인다. 내보내기가 생기지 않는다 |
| LCH-330-T2 ② 지정 없는 역할(A-T23) | 통과 | 승인을 켜도 취급자 지정이 없는 commander·조사관·operator는 메뉴가 없고 화면과 서버가 막는다 |
| LCH-330-T2 ③ 요청에서 열기까지(FX-T10, FX-T17) | 통과 | 요청 → 새 탭 → 받기까지 가고 포렌식 화면이 연구 원천으로 연다. 파일과 화면에 회차 가명과 좌석 ID가 새지 않는다 |

## 확인하지 않은 것

- 운영처럼 콘솔과 API의 주소가 다른 배치. 이 무대는 한 출처다. 허용 규칙은 단위 시험(FX-T21 ⑧, ADR-0544)만 봤다.
- dbt 실행과 적재 작업자, `ops-research` 배포 나눔, 게이트웨이, S3(T4).
- 결과서 승인은 무대의 시험 값이다. 운영의 적정성 검토(법률 확인 31번)가 끝났다는 뜻이 아니다.
