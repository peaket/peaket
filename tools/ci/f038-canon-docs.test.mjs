// 수사기관 자료 추출 원천(F-03-8-canon)의 정본 자리 시험(계획 docs/review/plans/F-03-8-canon.md §4.4·§5 ⑥⑦, 감독 결정 C-1~C-6).
// 글 전체를 견주지 않고, 계획이 정한 자리에 계약 이름(서비스·자격·사건 이름)과 부르는 쪽이 있는지만 본다. 정본 문장은 구현 담당이 쉬운 말로 쓴다.
// 고정 대기·가짜 부품이 없는 정적 시험이다. 실행(저장소 뿌리): node --test tools/ci/f038-canon-docs.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const OWNERS = ['identity', 'purchase', 'payment', 'core'];
const RECEIVERS = { identity: 'identity-svc', purchase: 'purchase-svc', payment: 'payment-svc', core: 'core-svc' };
const SERVICE = 'AuthorityDataService';
const READER = 'al_authority_reader';

/** `## <번호>.` 머리에서 다음 `## ` 머리 앞까지(없으면 빈 글) */
function section(text, num) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`## ${num}.`));
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
}
/** 표 줄의 칸(바깥 세로선 빼고, \| 는 칸 나눔이 아니다) */
const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
const tableRows = (text) => text.split('\n').filter((l) => l.trimStart().startsWith('|'));
const unquote = (s) => s.replace(/`/g, '');
/** 서비스 이름 목록(가운뎃점·쉼표·및으로 이은 것)에서 *-svc 이름 */
const svcNames = (s) => [...unquote(s).matchAll(/[a-z][a-z0-9-]*-svc\b/g)].map((m) => m[0]);

test('F-03-8-canon ⑥ proto README가 파일 넷과 부르는 쪽 ops-svc만을 적는다', () => {
  const readme = read('docs/api/proto/README.md');
  const problems = [];

  // §1 파일 목록에 넷의 경로
  const s1 = section(readme, 1);
  assert.ok(s1.length > 0, 'README §1을 찾지 못했다');
  for (const o of OWNERS) if (!s1.includes(`peaket/${o}/v1/authority_data.proto`)) problems.push(`§1 파일 목록에 peaket/${o}/v1/authority_data.proto가 없다`);

  // §2 '부르는 쪽 확인' 행: AuthorityDataService를 적은 문장에 ops-svc
  const row = tableRows(section(readme, 2)).find((l) => cells(l)[0] === '부르는 쪽 확인');
  assert.ok(row, "README §2 '부르는 쪽 확인' 행을 찾지 못했다");
  const sentences = unquote(row).split(/\.\s+/).filter((x) => x.includes(SERVICE));
  if (!sentences.some((x) => x.includes('ops-svc'))) problems.push(`§2 '부르는 쪽 확인'에 ${SERVICE}와 ops-svc를 함께 적은 문장이 없다`);

  // §3 호출 목록: 메서드가 든 줄은 모두 부르는 쪽이 ops-svc 하나이고, 받는 쪽을 합치면 정해진 서비스가 모두 든다
  const rows3 = tableRows(section(readme, 3));
  assert.ok(rows3.length > 2, 'README §3 표를 찾지 못했다');
  const wantReceivers = {
    ResolveAuthoritySubjects: ['identity-svc', 'purchase-svc'],
    CountAuthorityRows: Object.values(RECEIVERS),
    ExtractAuthorityRows: Object.values(RECEIVERS),
  };
  for (const [method, want] of Object.entries(wantReceivers)) {
    const hits = rows3.filter((l) => l.includes(method));
    if (!hits.length) {
      problems.push(`§3에 ${method} 줄이 없다`);
      continue;
    }
    const got = new Set();
    for (const l of hits) {
      const [caller, receivers = ''] = unquote(cells(l)[0]).split('→').map((x) => x.trim());
      if (caller !== 'ops-svc') problems.push(`§3 ${method} 줄의 부르는 쪽이 ops-svc 하나가 아니다: ${caller}`);
      for (const n of svcNames(receivers)) got.add(n);
    }
    for (const n of want) if (!got.has(n)) problems.push(`§3 ${method} 줄의 받는 쪽에 ${n}이 없다`);
  }

  // proto 넷: service AuthorityDataService 바로 위 주석 줄이 '부르는 쪽: ops-svc'(다른 부르는 쪽을 잇지 않는다)
  for (const o of OWNERS) {
    const rel = `docs/api/proto/peaket/${o}/v1/authority_data.proto`;
    if (!existsSync(join(ROOT, rel))) {
      problems.push(`${rel}가 없다`);
      continue;
    }
    const lines = read(rel).split('\n');
    const i = lines.findIndex((l) => new RegExp(`^\\s*service\\s+${SERVICE}\\b`).test(l));
    if (i < 1) {
      problems.push(`${rel}에 service ${SERVICE}가 없다`);
      continue;
    }
    if (!/^\s*\/\/\s*부르는 쪽: ops-svc(?!\s*[·,/、]|\s*(및|와|과)\s)/.test(lines[i - 1])) problems.push(`${rel}: service 바로 위 줄이 '// 부르는 쪽: ops-svc…'가 아니다: ${lines[i - 1].trim()}`);
  }

  assert.deepEqual(problems, []);
});

test('F-03-8-canon ⑦ 운영 확인 표·보안 추적 표·사용자 표·ADR이 구현 전에 있다', () => {
  const problems = [];
  const ct = read('docs/features/control-tower.md');

  // 관제 설계서 §16 운영 확인 표: 자료 추출 줄, 칸 수가 머리와 같고 경보 칸이 비지 않는다
  const r16 = tableRows(section(ct, 16));
  assert.ok(r16.length > 2, 'control-tower §16 표를 찾지 못했다');
  const head = cells(r16[0]);
  const alertAt = head.indexOf('경보');
  assert.ok(alertAt >= 0, 'control-tower §16 머리에 경보 칸이 없다');
  const extract = r16.filter((l) => l.includes('DATA_REQUEST_EXTRACTED'));
  if (extract.length !== 1) problems.push(`§16에 DATA_REQUEST_EXTRACTED가 든 줄이 하나가 아니다(${extract.length})`);
  else {
    const c = cells(extract[0]);
    if (c.length !== head.length) problems.push(`§16 자료 추출 줄의 칸 수 ${c.length}가 머리 ${head.length}와 다르다`);
    else if (/^(|-|—|없음)$/.test(c[alertAt])) problems.push(`§16 자료 추출 줄의 경보 칸이 비었다: '${c[alertAt]}'`);
  }

  // §14 새 판정 둘(감독 결정 C-4)
  const r14 = tableRows(section(ct, 14));
  const ct77 = r14.find((l) => cells(l)[0] === 'C-T77');
  const ct78 = r14.find((l) => cells(l)[0] === 'C-T78');
  if (!ct77 || !ct77.includes(SERVICE) || !ct77.includes('PERMISSION_DENIED')) problems.push(`§14에 C-T77 줄(${SERVICE}·PERMISSION_DENIED)이 없다`);
  if (!ct78 || !ct78.includes('APPROVED') || !ct78.includes('EXTRACTED')) problems.push('§14에 C-T78 줄(APPROVED·EXTRACTED)이 없다');

  // §9 '자료 추출·제출 승인' 행: 뽑는 길(자료 주인 넷의 서비스와 접속기록 자격)
  const r9 = tableRows(section(ct, 9)).find((l) => cells(l)[0].startsWith('자료 추출·제출 승인'));
  assert.ok(r9, "control-tower §9 '자료 추출·제출 승인' 행을 찾지 못했다");
  for (const n of [SERVICE, READER]) if (!r9.includes(n)) problems.push(`§9 '자료 추출·제출 승인' 행에 ${n}가 없다`);

  // 보안 추적 표 13.2.2(최소 권한 통신)
  const asvs = tableRows(read('docs/security/asvs/control-tower.md')).find((l) => cells(l)[0] === 'v5.0.0-13.2.2');
  assert.ok(asvs, 'asvs control-tower에 v5.0.0-13.2.2 줄이 없다');
  for (const n of [SERVICE, READER]) if (!asvs.includes(n)) problems.push(`asvs 13.2.2 줄에 ${n}가 없다`);

  // 사용자 표(관측 문서·데이터 문서)와 data.md 보존 전용 스키마 예외(감독 결정 C-2)
  if (!read('docs/observability.md').includes(READER)) problems.push(`docs/observability.md에 ${READER}가 없다`);
  const data = read('docs/data.md');
  if (!data.includes(READER)) problems.push(`docs/data.md에 ${READER}가 없다`);
  const lines = data.split('\n');
  const rs = lines.findIndex((l) => l.startsWith('**탈퇴 회원 거래 기록의 보존 전용 스키마'));
  assert.ok(rs >= 0, 'docs/data.md 보존 전용 스키마 문단을 찾지 못했다');
  // 그 문단과 뒤따르는 표·목록(빈 줄·표·목록 줄이 이어지는 데까지)
  let re = rs + 1;
  while (re < lines.length && (lines[re].trim() === '' || /^\s*[|-]/.test(lines[re]))) re++;
  const block = lines.slice(rs, re).join('\n');
  if (!block.includes('자료 추출') && !block.includes(SERVICE)) problems.push('docs/data.md 보존 전용 스키마 문단에 자료 추출 서버의 읽기 예외가 없다');

  // ADR: 제목에 자격 이름이나 '자료 추출'이 들고 본문에 AuthorityDataService가 든 파일이 하나(번호는 보지 않는다, C-1)
  const adrDir = join(ROOT, 'docs', 'adr');
  const adrs = readdirSync(adrDir)
    .filter((n) => /^\d{4}-.*\.md$/.test(n))
    .filter((n) => {
      const t = readFileSync(join(adrDir, n), 'utf8');
      const title = t.split('\n').find((l) => l.startsWith('# ')) ?? '';
      return (title.includes(READER) || title.includes('자료 추출')) && t.includes(SERVICE);
    });
  if (adrs.length !== 1) problems.push(`자료 추출 원천 ADR이 하나가 아니다: ${JSON.stringify(adrs)}`);

  assert.deepEqual(problems, []);
});
