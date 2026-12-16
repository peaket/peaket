#!/usr/bin/env node
// Avro 사건 스키마를 Schema Registry에 등록하고 주제 → 스키마 ID를 JSON으로 낸다(BUILD_ORDER BAS-030, docs/api/avro/README.md §3, D-T39).
// 왜 필요한가: 프로듀서는 사건에 스키마 ID를 싣고 컨슈머는 그 ID로 본문을 읽으므로, 배포 전에 모든 스키마가 레지스트리에 등록돼 있어야 한다.
// ArgoCD PreSync 등록 Job이 쓴다. CI는 운영 레지스트리에 닿지 않고, 로컬 레지스트리 컨테이너로만 시험한다.
// 입력: <root>/peaket/<묶음>/*.avsc(기본 root는 docs/api/avro)와 --topic-map JSON(<root> 기준 상대 경로 → 주제 이름).
// 출력: 표준 출력에 { 주제: 스키마 ID } JSON. 등록 실패는 stderr에 `실패: …` 한 줄씩, 끝 코드 1.
// 인자가 빠지면 쓰는 법을 찍고 끝 코드 2로 끝난다(설정 오류와 등록 실패를 구별한다).
// 쓰는 법: node tools/ci/register-avro.mjs --registry <url> --topic-map <json>
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerToRegistry } from './avro-schema.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const registry = value('--registry');
const topicMapPath = value('--topic-map');
const root = value('--root', join(HERE, '..', '..', 'docs', 'api', 'avro'));
if (!registry || !topicMapPath) {
  console.error('쓰는 법: node tools/ci/register-avro.mjs --registry <url> --topic-map <json> [--root docs/api/avro]');
  process.exit(2);
}
const r = await registerToRegistry(root, registry, JSON.parse(readFileSync(topicMapPath, 'utf8')));
if (r.errors.length > 0) {
  for (const e of r.errors) console.error(`실패: ${e}`);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(r.ids, null, 2));
}
