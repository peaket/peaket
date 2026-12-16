#!/usr/bin/env node
// CODEOWNERS 검사(ADR-0165, ADR-0167, openspec 변경 add-repo-skeleton).
// 왜: CODEOWNERS가 어긋나면 GitHub이 PR의 리뷰어를 잘못 붙이거나 아예 붙이지 않는다. 합치기 전에 글자로 확인한다.
// 정본: docs/devops.md §2.3 'GitHub 설정의 코드화'(teams.json이 팀의 유일한 목록)과 ADR-0165·ADR-0167.
// 검사하는 것
// - 규칙 줄마다 경로 하나와 주인 하나 이상이 있다
// - 주인은 모두 같은 조직의 팀(@<조직>/<팀>)이고, 팀은 teams.json 목록에 있다
// - 첫 규칙 줄은 기본값 `*`이다(GitHub는 맞는 줄 가운데 마지막 줄을 쓰므로 넓은 줄이 앞에 와야 한다)
// - 같은 경로가 두 번 나오지 않는다
// 입력: --codeowners(기본 .github/CODEOWNERS), --teams(기본 infra/stacks/global/github/teams.json)
// 출력: 문제가 있으면 `파일:줄: 까닭`을 찍고 끝 코드 1. 통과하면 규칙·팀 수와 조직 이름을 찍고 끝 코드 0.
// 쓰는 법: node tools/ci/check-codeowners.mjs [--codeowners .github/CODEOWNERS] [--teams infra/stacks/global/github/teams.json]
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    codeowners: { type: 'string', default: '.github/CODEOWNERS' },
    teams: { type: 'string', default: 'infra/stacks/global/github/teams.json' },
  },
});

const errors = [];
const slugs = new Set(JSON.parse(readFileSync(values.teams, 'utf8')).teams.map((t) => t.slug));
const lines = readFileSync(values.codeowners, 'utf8').split(/\r?\n/);

const seen = new Map();
const orgs = new Set();
let rules = 0;
lines.forEach((raw, i) => {
  const line = raw.replace(/\s+#.*$/, '').trim();
  if (line === '' || line.startsWith('#')) return;
  const where = `${values.codeowners}:${i + 1}`;
  const [pattern, ...owners] = line.split(/\s+/);
  rules += 1;
  if (rules === 1 && pattern !== '*') errors.push(`${where}: 첫 규칙 줄은 기본값 '*'이어야 한다(지금 '${pattern}')`);
  // 뜻이 같은 꼴(/x, /x/, /x/**)은 하나로 본다. 앞 슬래시가 있고 없음은 뜻이 달라(뿌리 기준, 어디서나) 그대로 둔다
  const key = pattern.replace(/\/\*\*$/, '').replace(/\/$/, '') || pattern;
  if (seen.has(key)) errors.push(`${where}: 경로 '${pattern}'가 ${seen.get(key)}줄에도 있다(같은 뜻의 경로)`);
  else seen.set(key, i + 1);
  if (owners.length === 0) errors.push(`${where}: '${pattern}'에 주인이 없다`);
  for (const owner of owners) {
    const m = /^@([A-Za-z0-9-]+)\/([a-z0-9-]+)$/.exec(owner);
    if (!m) {
      errors.push(`${where}: 주인 '${owner}'는 팀 표기(@<조직>/<팀>)가 아니다`);
      continue;
    }
    orgs.add(m[1]);
    if (!slugs.has(m[2])) errors.push(`${where}: 팀 '${m[2]}'가 ${values.teams}에 없다`);
  }
});

if (rules === 0) errors.push(`${values.codeowners}: 규칙 줄이 없다`);
// 팀 slug는 조직 안에서만 유일하다. 조직이 섞이면 위의 '팀이 목록에 있나' 검사가 다른 조직의 팀을 잘못 통과시킬 수 있다
if (orgs.size > 1) errors.push(`${values.codeowners}: 조직 이름이 여럿이다(${[...orgs].join(', ')})`);

if (errors.length > 0) {
  for (const e of errors) console.error(e);
  console.error(`CODEOWNERS 검사 실패: ${errors.length}건`);
  process.exit(1);
}
console.log(`CODEOWNERS 검사 통과: 규칙 ${rules}줄, 팀 ${slugs.size}개, 조직 ${[...orgs].join(', ')}`);
