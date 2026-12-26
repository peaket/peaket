// F-04-9 FX-T1 ⑩ 세 엔진 바이트 재현(docs/features/forensic-replay.md §5.3·§8 FX-T1, 계획 docs/review/plans/F-04-9.md §17.4).
// 정본 §5.3: 같은 시드·매개변수·생성기 판이면 어느 브라우저 엔진에서도 같은 바이트가 나와야 하고, FX-T1의 SHA-256은
// [이 시나리오 내려받기]가 내는 몸통 무압축 Arrow IPC 파일의 바이트로 잰다.
// 페이지는 Vite 개발 서버가 내는 원본 모듈(replay-file.ts·scenario.ts)을 그대로 가져오고, Node 기준값은 같은 원본을 Node로 돌려 낸다.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { firefoxKind } from '../lib/firefox.mjs';

const FORENSICS_URL = new URL('../../../apps/forensics/', import.meta.url);
const FORENSICS = fileURLToPath(FORENSICS_URL);

// 기본 매개변수 프리셋 셋(정본 §5.1)과 다른 시드 하나. seed가 없으면 생성기의 기본 시드를 쓴다.
const CASES = [
  { name: 'concert', preset: 'concert' },
  { name: 'sports', preset: 'sports' },
  { name: 'mimic', preset: 'mimic' },
  { name: 'concert-other-seed', preset: 'concert', seed: 'fx-t1-engine-b' },
];

/** Node(이 시험을 돌리는 node, 형 지우기)로 같은 원본 모듈을 돌려 기준값을 낸다. 시험 러너의 모듈 변환을 거치지 않게 자식 프로세스로 돌린다 */
function nodeBaseline() {
  const script = `
    import { createHash } from 'node:crypto';
    const rf = await import(new URL('./src/features/scenario/model/replay-file.ts', ${JSON.stringify(FORENSICS_URL.href)}));
    const sc = await import(new URL('./src/features/scenario/model/scenario.ts', ${JSON.stringify(FORENSICS_URL.href)}));
    const cases = ${JSON.stringify(CASES)};
    const out = [];
    for (const c of cases) {
      const bytes = rf.encodeScenarioFile(sc.generateScenario(sc.defaultParams(c.preset, c.seed)));
      out.push({ name: c.name, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: FORENSICS,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  return JSON.parse(stdout);
}

let baseline;
test.beforeAll(() => {
  baseline = nodeBaseline();
});

test('FX-T1 ⑩ 세 엔진(Chromium·WebKit·Firefox)에서 프리셋 셋과 다른 시드 하나의 시나리오 파일 SHA-256이 Node 기준값과 같다', async ({ page, browser }, testInfo) => {
  const engine = testInfo.project.name;
  // 어느 엔진 판으로 쟀는지 결과(reports/forensics-seed.json)에 남긴다. Firefox는 Playwright 판인지 설치한 정식 판인지도(lib/firefox.mjs 머리말)
  testInfo.annotations.push({ type: 'engine', description: `${engine} ${browser.version()}` });
  if (engine === 'firefox') testInfo.annotations.push({ type: 'firefox-kind', description: firefoxKind(process.env.PEAKET_FIREFOX) });

  // Node 기준값 자체가 비거나 겹치면 비교가 뜻이 없다
  expect(baseline.map((b) => b.name)).toEqual(CASES.map((c) => c.name));
  for (const b of baseline) {
    expect(b.bytes, `Node ${b.name}: 바이트 길이`).toBeGreaterThan(0);
    expect(b.sha256, `Node ${b.name}: SHA-256`).toMatch(/^[0-9a-f]{64}$/);
  }
  expect(new Set(baseline.map((b) => b.sha256)).size, 'Node 기준값 넷이 서로 달라야 한다').toBe(CASES.length);

  // Vite 개발 서버가 HTML 화면에 넣는 갱신 클라이언트가 없는 문서(원본 모듈 하나)에서 가져온다. 처음 실행 때 Vite가
  // 의존성(apache-arrow)을 새로 묶으면 HTML 화면은 다시 읽혀 실행 문맥이 사라진다(2026-12-04 이 PC 첫 실행에서 봄).
  await page.goto('/src/features/scenario/model/prng.ts');
  const inPage = await page.evaluate(async (cases) => {
    const rf = await import('/src/features/scenario/model/replay-file.ts');
    const sc = await import('/src/features/scenario/model/scenario.ts');
    const text = (bytes) => String.fromCharCode(...bytes);
    const out = [];
    for (const c of cases) {
      const bytes = rf.encodeScenarioFile(sc.generateScenario(sc.defaultParams(c.preset, c.seed)));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      out.push({
        name: c.name,
        bytes: bytes.byteLength,
        head: text(bytes.subarray(0, 6)),
        tail: text(bytes.subarray(bytes.byteLength - 6)),
        sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
      });
    }
    return out;
  }, CASES);

  expect(inPage.map((r) => r.name), `${engine}: 만든 파일 목록`).toEqual(CASES.map((c) => c.name));
  for (const [i, r] of inPage.entries()) {
    const label = `${engine} ${r.name}`;
    expect(r.bytes, `${label}: 바이트 길이`).toBeGreaterThan(0);
    expect(r.head, `${label}: 앞 매직`).toBe('ARROW1');
    expect(r.tail, `${label}: 뒤 매직`).toBe('ARROW1');
    expect(r.bytes, `${label}: Node와 바이트 길이`).toBe(baseline[i].bytes);
    expect(r.sha256, `${label}: Node와 SHA-256`).toBe(baseline[i].sha256);
  }
  const bySeed = Object.fromEntries(inPage.map((r) => [r.name, r.sha256]));
  expect(bySeed['concert-other-seed'], `${engine}: 다른 시드면 다르다`).not.toBe(bySeed.concert);
});
