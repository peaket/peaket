# F-09-6 배포 직전 절차: DAST(ZAP 기준선) 닫힘 확인

- **독자와 용도**: 보안 담당·릴리스 담당이 F-09-6(BOT-161)의 DAST 판정이 **닫힌 쪽으로 실패하는지** 저장소에서 확인하고, 실제 야간·출시 후보 점검(T4)을 할 때 산출물을 읽는 절차다.
- **정본**: `docs/devops.md` §3(보안 검사 표)·§4.4(DAST 행·예약 실패 알림), `.github/workflows/dast-nightly.yml`, `tools/ci/scan-tools.mjs`(`PINS.zap`·`runDast`), `tools/ci/dast-gate.mjs`, `tools/ci/scan-gate.mjs`, ADR-0323. 정본과 다르면 정본이 이긴다.
- **경계**: 실제 ZAP 실행·야간 첫 Linux 실행·출시 후보 데모·운영 점검은 **T4**이고 이 문서를 쓴 시점에 **미실행**이다. 이 문서는 저장소의 스크립트·정적 검사·판정 규칙까지만 다룬다. 실제 실행 없이 "야간 점검이 통과한다"고 쓰지 않는다.
- **관련 절차**: kind 재가동과 수동 실행은 [F-09-8 kind·야간 복구 절차](F-09-8-kind-nightly-recovery.md) §4.1을 본다.

## 1. 저장소에서 먼저 확인하는 정적 검사

저장소 뿌리에서 돌린다. 모두 통과해야 DAST 닫힘 코드가 그대로 있다고 본다.

```bash
node --test tools/ci/dast-gate.test.mjs
node --test tools/ci/scan-tools.test.mjs
node --test tools/ci/scan-gate.test.mjs
node --test tools/ci/check-workflows.test.mjs
node tools/ci/check-workflows.mjs
```

- `dast-gate`는 ZAP JSON을 SARIF로 바꾸며, `riskcode`가 없거나 0~3 밖이면 High(9.0)로 막는다. 결과 파일이 없거나 비었거나 JSON·SARIF 꼴이 아니거나 점검 흔적이 없어도 막는다.
- `scan-tools`의 미끼 점검은 High를 못 찾으면 `DecoyError`로 끝나고 CLI 종료 코드가 `DECOY_EXIT`(3)다. 이때 대상 점검은 하지 않는다. 일반 오류(1)와 구분한다.
- `scan-gate --tool zap`은 `security-severity` 7.0 이상을 막고 5.0(Medium)은 알림만 남긴다. 같은 규칙·주소의 중복 결과는 줄이 달라도 1건으로 센다. `results`가 없거나 도구 이름이 ZAP이 아니면 막는다.
- `dast-nightly`의 실패 알림은 고정 제목(`[SEV3] DAST 야간 점검 실패`)으로 **열린 이슈를 먼저 찾고**, 있으면 덧붙이며, 없을 때만 새로 연다. 수동·`workflow_call` 실행은 이슈를 열지 않는다.

## 2. 수동 실행(로컬 kind)

실제 ZAP 실행은 T4이지만, 릴리스 전에 로컬에서 한 번 돌려야 할 때의 순서다. Docker·kind가 떠 있어야 한다(ADR-0393 T2/T4 경계, `docs/runbooks/F-09-8-kind-nightly-recovery.md`).

1. kind에 v0와 게이트웨이 다섯을 올리고 접속 정보를 만든다.

   ```bash
   node tools/local/cluster.mjs up
   node tools/local/cluster.mjs image
   node tools/local/cluster.mjs v0
   node tools/local/cluster.mjs gateways
   ```

2. `.cache/peaket-tools/gateways-e2e.json`에서 `gw-fan`·`gw-partner` 포트를 읽어 공개 입구 셋만 점검한다. `ops-api`·`scanner-api`는 허용 IP·기기 인증 뒤라 점검 대상이 아니다.

   ```bash
   node tools/ci/scan-tools.mjs dast --target https://127.0.0.1:<gw-fan 포트> --host www.peaket.example --out <산출물 폴더>/www
   node tools/ci/scan-tools.mjs dast --target https://127.0.0.1:<gw-fan 포트> --host api.peaket.example --out <산출물 폴더>/api
   node tools/ci/scan-tools.mjs dast --target https://127.0.0.1:<gw-partner 포트> --host partner.peaket.example --out <산출물 폴더>/partner
   ```

3. 점검마다 판정을 두 번 한다. `dast-gate` 종료 코드를 먼저 보고, 이어 `scan-gate`를 본다. `dast-gate`가 3이면 미끼 실패이므로 대상 점검 결과를 해석하지 않는다.

   ```bash
   node tools/ci/dast-gate.mjs --report <폴더>/zap.json --out <폴더>/zap.sarif --event workflow_dispatch
   node tools/ci/scan-gate.mjs --tool zap --sarif <폴더>/zap.sarif --report <폴더>/gate.json --event workflow_dispatch
   ```

4. 끝나면 클러스터·파드를 지운다. 산출물은 30일 보관 규칙과 같은 파일 이름(`zap.json`·`zap.sarif`·`gate.json`)으로 남긴다.

## 3. 산출물 읽는 법

| 파일 | 보는 것 | 하면 안 되는 것 |
| --- | --- | --- |
| `zap.json` | 점검 대상(`site`·`@name`/`host`), 경고 목록, `riskcode`·`riskdesc`·URL·규칙 ID | 요청·응답 본문이나 쿠키 값을 보고서·이슈에 붙이지 않는다. 로그·산출물에 비밀값이 0건이어야 한다 |
| `zap.sarif` | `ruleId`·`level`·`security-severity`, 같은 규칙·주소가 1건으로 합쳐졌는지 | `security-severity`를 손으로 낮추지 않는다 |
| `gate.json` | 막은 수·알림 수·판정 근거(High/Medium, 중복 합치기) | 게이트를 통과시키려고 결과를 지우거나 줄이지 않는다 |

- **막는 기준**: High(`security-severity` 7.0 이상, ZAP `riskcode=3`), 모르는/빠진 `riskcode`, 결과 파일 없음·빈 파일·깨진 꼴·점검 흔적 없음, 미끼 High 미탐지(종료 3), `results` 없음, 도구 이름 불일치.
- **알림만**: Medium(`security-severity` 5.0). 알림은 이슈에 적되 배포를 막지 않는다.
- **중복**: 같은 규칙·같은 주소는 줄이 달라도 1건이다. 중복을 여러 건으로 세어 실패 수를 부풀리지 않는다.

## 4. 실패했을 때

1. **High·모르는 등급·빈 결과**: 배포를 멈춘다. `zap.sarif`의 규칙 ID·경로·응답 코드만으로 재현하고, 공격 이름·경로·응답을 이슈에 적는다. 요청·응답 본문과 쿠키 값은 싣지 않는다.
2. **미끼 실패(종료 3)**: 대상 점검을 하지 않는다. ZAP 이미지 고정(`PINS.zap`)·다이제스트·미끼 페이지가 살아 있는지 먼저 고친다. 미끼를 끄거나 `decoy:false`로 우회하지 않는다.
3. **야간 실패 이슈**: 고정 제목으로 열린 이슈를 찾아 덧붙인다. 실행마다 새 이슈를 열지 않는다. 수동·`workflow_call` 실패는 이슈를 열지 않는다.
4. **오탐**: `scan-exceptions.json`으로 덮지 않는다. ZAP 규칙 설정에 근거를 적고, 왜 이 대상에서 문제가 아닌지 정본(`docs/devops.md` §4.4)에 남긴 뒤 다시 돌린다.
5. **되돌리기**: DAST는 배포를 만들지 않는다. 판정이 잘못됐으면 스크립트·워크플로만 되돌리고, 이미 배포된 판은 별도 릴리스 되돌리기 절차를 따른다.

## 5. 남은 T4(미실행)

- 실제 ZAP 공식 이미지 실행과 첫 Linux 야간 실행, 출시 후보 데모 점검, 운영 실제 점검.
- ZAP 인증 점검(로그인 뒤 화면)과 Full Scan. 지금은 기준선(baseline) 점검만 한다.
- 실제 AWS WAF·CloudFront·VPN 출입구와 함께 하는 모의 공격. 이 문서는 그것을 통과로 세지 않는다.

## 6. 관련 정본

- [보안 검사·DAST 정본](../devops.md) §3·§4.4
- [kind·야간 복구 절차](F-09-8-kind-nightly-recovery.md)
- [인시던트 기준](incident-criteria.md)
- [ADR-0323](../adr/0323-dast-baseline-zap-pinned-nightly-kind.md)
