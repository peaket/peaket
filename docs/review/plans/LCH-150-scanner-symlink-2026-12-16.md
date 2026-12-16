# 작업 계획: LCH-150-scanner-symlink-2026-12-16 — ConfigMap 심링크 경로로 실행한 모의 악성 코드 검사기가 바로 끝나는 문제를 고친다

- **묶음**: `LCH-150-scanner-symlink-2026-12-16`(LCH-150, F-10-2, D-T35). 등급 B(`Batch-Grade` 꼬리말 없음). 차례는 계획 → 시험 → 리뷰 → 구현이다(`docs/architecture.md` §8.6, ADR-0372).
- **바탕**: `origin/develop` `38d24dce8` + 로컬 `LOCAL-CHECKS-2026-12-16`(R-1110) 위, 작업 폴더 `D:/ticketpass/.claude/worktrees/integrate-wave4-2026-12-16`.
- **정본(자리만)**: `deploy/envs/local/demo/README.md` '이미지 처리(LCH-150 T1)', `docs/review/plans/LCH-150-demo-2026-12-16.md`, `tools/local/mock-malware-scanner.mjs`, `tools/local/mock-scanner-args.test.mjs`.
- **쉬운 말**: **ConfigMap**은 쿠버네티스가 설정 파일을 파드에 넣는 상자다. 파드에 넣을 때 파일 하나가 숨은 시각 폴더를 가리키는 **심링크**(다른 파일을 가리키는 짧은 이름)로 놓일 수 있다. Node.js가 실행 파일의 실제 경로와 적어 둔 경로를 글자 그대로 견주면 서로 달라 보여, 스크립트의 본문(`main`)을 아예 부르지 않고 성공(종료 0)으로 끝난다.

## 실패 확인

- LCH-150 데모 무대(`PEAKET_CLUSTER=lane4-demo node tools/local/cluster.mjs demo`)에서 `core/mock-malware-scanner` Deployment가 `0/1 Completed`로 계속 재시작했다. 파드 안에서 `fs.realpathSync('/scripts/mock-malware-scanner.mjs')`가 `/scripts/..2026_12_16_05_24_29.3833913286/mock-malware-scanner.mjs`로 풀리는 반면, 스크립트의 `main()` 실행 조건은 `resolve(process.argv[1]) === fileURLToPath(import.meta.url)`이라 심링크 경로와 실제 경로가 달라 거짓이었다. 결과는 `--watch`를 켜도 종료 0이고, 모의 악성 코드 검사기가 S3 객체에 검사 태그를 붙이지 않는다.
- 새 시험(`LCH150 ⑩`)은 `isEntryPoint`가 없어 기준 트리에서 실패한다. Docker 없이 Node 시험으로 재현한다.

## 고칠 방향

1. `tools/local/mock-malware-scanner.mjs`에 `isEntryPoint(argv1, moduleUrl, real = realpathSync)`를 내보내고, `argv1`과 `fileURLToPath(moduleUrl)`을 `realpathSync`로 푼 실경로로 견준다. `argv1`이 없거나 경로를 풀 수 없으면 거짓을 돌려준다. 꼬리말의 실행 조건은 이 함수를 부른다.
2. `tools/local/mock-scanner-args.test.mjs`에 `LCH150 ⑩` 시험을 더해 심링크 경로와 실제 경로가 다르게 보이는 경우·같은 경우·경로 없음·인자 없음을 본다.
3. Docker·kind는 다시 빌드하지 않고(스크립트는 ConfigMap으로 마운트된다) ConfigMap을 새 스크립트로 바꾸고 데모 무대의 scanner Deployment를 다시 띄워 `1/1 Running`을 확인한다. LCH-150 T2 브라우저 확인은 별도 기록으로 남긴다.

## 리뷰

- **일시**: 2026-12-16 14:25 KST, 세션 `lch150-scanner-symlink-20261216-review`, 모델 `deepseek-v4.1-flash`.
- **판정**: 통과. 기준 트리에서 `LCH150 ⑩` 시험이 `isEntryPoint` 부재로 실패하고, 실제 파드의 `realpathSync` 결과와 스크립트의 실행 조건이 어긋나 종료 0이 된 까닭을 확인했다. `realpathSync` 양쪽 비교·예외 시 거짓·인자 없음 처리가 맞고, 시험은 Windows·POSIX 경로를 함께 다루는 `pathToFileURL`로 심링크 경우를 정확히 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lch150-scanner-symlink-20261216-plan | deepseek-v4.1-flash | 2026-12-16T14:25+09:00 | 2026-12-16T14:26+09:00 |
| test | lch150-scanner-symlink-20261216-test | deepseek-v4.1-flash | 2026-12-16T14:26+09:00 | 2026-12-16T14:27+09:00 |
| review | lch150-scanner-symlink-20261216-review | deepseek-v4.1-flash | 2026-12-16T14:27+09:00 | 2026-12-16T14:28+09:00 |
| impl | lch150-scanner-symlink-20261216-impl | deepseek-v4.1-flash | 2026-12-16T14:28+09:00 | 2026-12-16T14:29+09:00 |
