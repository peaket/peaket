#!/usr/bin/env node
// BAT-086 클라우드 데모 값 검사 입구(tools/ci)다. 본체는 tools/local/demo/cloud-plan.mjs에 있다.
// 왜 입구를 따로 두나: 다른 검사기처럼 `tools/ci/...` 경로로도 부르게 하고(docs/devops.md), 본체는 로컬 데모 도구와 같은 폴더에 둔다.
// 인자를 그대로 넘기므로 사용법은 본체와 같다. `node tools/ci/cloud-plan.mjs --check`가 deploy/demo/cloud-plan.yaml의
// 산술·필수 항목을 보고(AWS를 부르지 않는다), 본체를 직접 불러도 결과는 같다.
// import하는 쪽에서는 이 파일이 본체를 실행하지 않는다(직접 실행일 때만 아래에서 인자를 갈아 끼운다).
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const body = resolve(import.meta.dirname, '..', 'local', 'demo', 'cloud-plan.mjs');
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.argv = [process.argv[0], body, ...process.argv.slice(2)];
  await import(pathToFileURL(body).href);
}
