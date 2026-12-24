#!/usr/bin/env node
// PostgreSQL 복제본 승격 연습(OPS-490 R-PG-FAILOVER). 쓰는 법: node loadtest/gameday-failover.mjs [--run-id <ID>] [--out <폴더>] | --cleanup <ID>
// Docker 잠금을 먼저 잡는다. 끝 코드: 통과 0, 미달 1, 판정 못 함 2, 정리하지 못함 3
import { runContainerDrill } from './runner/gameday-containers.mjs';
import { failoverStage, runFailover } from './runner/gameday-failover.mjs';

process.exitCode = await runContainerDrill({ name: 'failover', argv: process.argv.slice(2), stageOf: failoverStage, execute: runFailover });
