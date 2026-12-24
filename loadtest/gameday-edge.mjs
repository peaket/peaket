#!/usr/bin/env node
// 엣지 대체 장애(G-03 대기 상태 파일, G-04 공연 상세). 쓰는 법: node loadtest/gameday-edge.mjs [--run-id <ID>] [--out <폴더>] | --cleanup <ID>
// Docker 잠금을 먼저 잡는다. 끝 코드: 통과 0, 미달 1, 판정 못 함 2, 정리하지 못함 3
import { runContainerDrill } from './runner/gameday-containers.mjs';
import { edgeStage, runEdge } from './runner/gameday-edge.mjs';

process.exitCode = await runContainerDrill({ name: 'edge', argv: process.argv.slice(2), stageOf: edgeStage, execute: runEdge });
