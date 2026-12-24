#!/usr/bin/env node
// 시점 복원 연습(OPS-490 R-PITR). 쓰는 법: node loadtest/gameday-pitr.mjs [--run-id <ID>] [--out <폴더>] | --cleanup <ID>
// Docker 잠금을 먼저 잡는다. 끝 코드: 통과 0, 미달 1, 판정 못 함 2, 정리하지 못함 3
import { runContainerDrill } from './runner/gameday-containers.mjs';
import { pitrStage, runPitr } from './runner/gameday-pitr.mjs';

process.exitCode = await runContainerDrill({ name: 'pitr', argv: process.argv.slice(2), stageOf: pitrStage, execute: runPitr });
