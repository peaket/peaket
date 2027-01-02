# 사용자 흐름 영상

로컬 전체 서버(`tools/local/dev-stack.mjs`)에서 모든 화면의 기능을 실제로 눌러 보며 영상으로 남기는 도구다. 운영·CI에서는 쓰지 않는다. 시험 자료와 계정을 만들고 지우지 않는다.

- 찍기: `node tools/local/walkthrough/run.mjs [흐름 ID…] --server-root <서버를 켠 폴더>`. `--list`는 목록만 보인다. Playwright는 `tools/web-checks`의 것을 쓰고, 다른 곳이면 `PEAKET_PLAYWRIGHT_ROOT`로 알려 준다.
- 결과: `.cache/walkthrough/<흐름 ID>/`에 mp4, 단계별 화면, `result.json`(단계, 부른 API, 5xx, 화면 오류)이 남는다.
- 대조: `node tools/local/walkthrough/coverage.mjs`가 기능 목록(`features/<앱>.json`)과 앱 코드가 부르는 API 동작 가운데 영상에 없는 것을 말한다.
- 흐름은 `scenarios/<앱>.mjs`에 쓴다. 한 흐름은 한 사람이 실제로 하려는 일 하나다. 단계의 `covers`에는 그 단계가 보여 준 기능의 ID를 적는다.
