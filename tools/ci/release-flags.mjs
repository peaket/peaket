#!/usr/bin/env node
// 릴리스 플래그 정의 검사(docs/devops.md §5.4, ADR-0386 결정 5, BAS-060, F-09-2 계획 §5).
// deploy/envs/<환경>/flags/ 아래 JSON 정의와 ConfigMap 매니페스트를 읽어 다음을 본다:
//   - metadata.owner·metadata.expiresAt(YYYY-MM-DD)이 있고, defaultVariant는 off, variants는 {on:true, off:false}인지
//   - 같은 환경에서 플래그 이름이 겹치지 않는지
//   - --local-only면 local 환경 밖에 플래그를 두지 않는지
//   - ConfigMap data가 같은 폴더의 JSON 정의와 같은지(JSON만 고치면 파드가 옛 플래그를 읽는다)
// 끝 코드: 0 통과, 1 스키마·중복·로컬 한정 위반, 2 파일을 읽지 못함·인자 오류. 만료는 경고만 한다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';

const { values } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    'local-only': { type: 'boolean', default: false },
    root: { type: 'string', default: '.' },
    now: { type: 'string' },
  },
});
if (!values.check && !values['local-only']) {
  console.error('쓰는 법: node tools/ci/release-flags.mjs [--check|--local-only] [--root <폴더>] [--now YYYY-MM-DD]');
  process.exit(2);
}
const ROOT = resolve(values.root);
const now = values.now ?? new Date().toISOString().slice(0, 10);
const envsDir = join(ROOT, 'deploy', 'envs');
// 배포 환경 폴더가 없으면(배포 설정이 없는 저장소) 볼 것이 없으므로 통과한다
if (!existsSync(envsDir)) process.exit(0);

const errors = [];
const warnings = [];
let readFailure = false;

/** 막는 문제를 모은다. 끝까지 모아 한 번에 보여 주려고 바로 끝내지 않는다 */
function fail(path, message) {
  errors.push(`막음: ${path}: ${message}`);
}

for (const env of readdirSync(envsDir).sort()) {
  const dir = join(envsDir, env, 'flags');
  if (!existsSync(dir)) continue;
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
  const manifests = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort();
  if (files.length === 0 && manifests.length === 0) continue;
  if (values['local-only'] && env !== 'local') {
    fail(relative(ROOT, join(dir, files[0] ?? manifests[0])), `${env} 환경에는 릴리스 플래그를 두지 않는다(local만)`);
  }
  const names = new Set();
  const jsonByName = new Map();
  for (const file of files) {
    const path = join(dir, file);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      readFailure = true;
      console.error(`읽지 못함: ${relative(ROOT, path)}`);
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || typeof parsed.flags !== 'object' || parsed.flags === null) {
      fail(relative(ROOT, path), 'flags 객체가 없다');
      continue;
    }
    jsonByName.set(file, parsed);
    for (const [name, flag] of Object.entries(parsed.flags)) {
      if (names.has(name)) fail(relative(ROOT, path), `같은 환경에서 플래그 이름이 중복된다: ${name}`);
      names.add(name);
      if (typeof flag !== 'object' || flag === null) {
        fail(relative(ROOT, path), `${name} 정의가 객체가 아니다`);
        continue;
      }
      const metadata = flag.metadata;
      if (typeof metadata !== 'object' || metadata === null || typeof metadata.owner !== 'string' || metadata.owner.trim() === '' || typeof metadata.expiresAt !== 'string' || metadata.expiresAt.trim() === '') {
        fail(relative(ROOT, path), `${name}에 metadata.owner·metadata.expiresAt이 필요하다`);
      } else if (!/^\d{4}-\d{2}-\d{2}$/.test(metadata.expiresAt)) {
        fail(relative(ROOT, path), `${name}의 metadata.expiresAt은 YYYY-MM-DD여야 한다`);
      } else if (metadata.expiresAt < now) {
        // 만료는 이미 지난 플래그를 알리는 것뿐이다. 끄는 일은 사람이 하므로 막지 않는다
        warnings.push(`만료: ${name} (${metadata.expiresAt})`);
      }
      if (flag.defaultVariant !== 'off') fail(relative(ROOT, path), `${name}의 defaultVariant는 off여야 한다`);
      const variants = flag.variants;
      if (typeof variants !== 'object' || variants === null || variants.on !== true || variants.off !== false) {
        fail(relative(ROOT, path), `${name}의 variants는 {on:true, off:false}여야 한다`);
      }
    }
  }
  // 배포 매니페스트(ConfigMap)는 같은 폴더의 JSON 정의를 그대로 담아야 한다.
  // JSON만 고치고 ConfigMap을 안 고치면 파드가 옛 플래그를 읽으므로 막는다.
  for (const manifest of manifests) {
    const path = join(dir, manifest);
    let doc;
    try {
      doc = parseYaml(readFileSync(path, 'utf8'));
    } catch {
      readFailure = true;
      console.error(`읽지 못함: ${relative(ROOT, path)}`);
      continue;
    }
    if (typeof doc !== 'object' || doc === null || doc.kind !== 'ConfigMap') {
      fail(relative(ROOT, path), '릴리스 플래그 매니페스트는 ConfigMap이어야 한다');
      continue;
    }
    const data = doc.data;
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      fail(relative(ROOT, path), 'ConfigMap data가 없다');
      continue;
    }
    const keys = Object.keys(data);
    for (const key of keys) {
      if (!jsonByName.has(key)) {
        fail(relative(ROOT, path), `${key}에 대응하는 JSON 정의가 이 폴더에 없다`);
        continue;
      }
      let parsed;
      try {
        parsed = JSON.parse(String(data[key]));
      } catch {
        fail(relative(ROOT, path), `${key}의 내용이 JSON이 아니다`);
        continue;
      }
      if (!isDeepStrictEqual(parsed, jsonByName.get(key))) {
        fail(relative(ROOT, path), `${key}의 ConfigMap data가 JSON 정의와 다르다`);
      }
    }
    for (const file of jsonByName.keys()) {
      if (!keys.includes(file)) fail(relative(ROOT, path), `${file}을 담은 ConfigMap data가 없다`);
    }
  }
}

for (const warning of warnings) console.error(warning);
for (const error of errors) console.error(error);
process.exit(readFailure ? 2 : errors.length > 0 ? 1 : 0);
