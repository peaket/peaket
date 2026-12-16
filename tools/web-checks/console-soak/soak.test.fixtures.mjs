// FE-T27 하네스 시험이 함께 쓰는 값: 정본에서 읽은 숫자, 기록(record) 만들기, 조건 기다리기.
// 한도·길이·횟수는 여기에 옮겨 적지 않고 docs에서 읽는다. 하네스 코드의 상수는 가져오지 않는다(같은 값끼리 견주면 틀려도 통과한다).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { get } from 'node:http';
import { buildPlan } from './plan.mjs';

const doc = (path) => readFileSync(new URL(`../../../docs/${path}`, import.meta.url), 'utf8');

/** 글에서 첫 묶음의 숫자를 읽는다(한글로 쓴 수는 words로 옮긴다). 없으면 정본이 바뀐 것이라 던진다 */
function num(text, pattern, what, words = {}) {
  const m = pattern.exec(text);
  if (!m) throw new Error(`정본에서 ${what}을 읽지 못했다: ${pattern}`);
  return words[m[1]] ?? Number(m[1]);
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** docs/frontend.md §5.17 FE-T27 행과 'FE-T27 재는 법', §3.10의 그래프 상한, openapi의 분당 판매 상한 */
export function loadCanon() {
  const md = doc('frontend.md');
  const row = md.split(/\r?\n/).find((l) => l.startsWith('| FE-T27 |'));
  assert.ok(row, 'docs/frontend.md에 FE-T27 행이 있다');
  const from = md.indexOf('**FE-T27 재는 법');
  assert.ok(from > 0, "docs/frontend.md에 'FE-T27 재는 법'이 있다");
  const how = md.slice(from, md.indexOf('프론트엔드 시험 ID는', from));
  return {
    consoleMs: num(row, /(\d+)시간 \[가정\] 흘리며/, '관제 길이') * HOUR,
    consoleCycles: num(row, /탭과 회차를 (\d+)번/, '조작 횟수'),
    widgetPerSecond: num(row, /위젯마다 초당 (\d+)건/, '위젯 흐름'),
    burstMs: num(row, /(\d+)분 동안 경보 초당/, '경보 몰림 길이') * MIN,
    burstPerSecond: num(row, /경보 초당 (\d+)건/, '경보 몰림 빠르기'),
    partnerMs: num(row, /(\d+)시간 \[가정\] 돌린다/, '파트너 길이') * HOUR,
    partnerHides: num(row, /숨김·보임 전환 (\d+)번/, '숨김 횟수'),
    warmupMs: num(row, /처음 (\d+)분 뒤 JS 힙/, '처음 빼는 시간') * MIN,
    heapPerHour: num(row, /시간당 증가 (\d+)%/, '힙 증가 한도') / 100,
    inpMs: num(row, /INP (\d+)ms/, 'INP 한도'),
    burstStartMs: num(how, /시작 (\d+)분 뒤/, '경보 몰림 시작') * MIN,
    sampleEveryMs: num(how, /(\d+)분마다 가비지/, '힙 재는 간격') * MIN,
    actionsPerCycle: num(how, /바퀴마다 (두) 번을 못 채우면/, '바퀴마다 조작 수', { 두: 2 }),
    stuckSamples: num(how, /표본 (셋)이 잇달아 같은 값/, '멈춤으로 보는 표본 수', { 셋: 3 }),
    settleMs: num(how, /(\d+)초가 지난 때만/, '조작 뒤 재기까지') * 1000,
    inpDropEvery: num(how, /INP는 (\d+)번마다/, 'INP에서 빼는 간격'),
    streamRatio: num(how, /정한 양의 (\d+)%/, '스트림 양') / 100,
    chartPoints: num(md, /최근 15분\(1초 점 (\d+)개/, '관제 그래프 점 상한'),
    minutePoints: num(doc('api/openapi.yaml'), /soldPerMinute: \{ type: array, maxItems: (\d+)/, '분당 판매 점 상한'),
  };
}

/** openapi의 한 스키마 덩이 글 */
export function schemaText(name) {
  const lines = doc('api/openapi.yaml').split(/\r?\n/);
  const start = lines.indexOf(`    ${name}:`);
  assert.ok(start > 0, `openapi에 ${name}이 있다`);
  let end = start + 1;
  while (end < lines.length && !/^ {4}\S/.test(lines[end])) end += 1;
  return lines.slice(start + 1, end).join('\n');
}

/** 그 스키마의 맨 위 필수 칸 */
export function requiredOf(name) {
  const m = /^ {6}required: \[([^\]]+)\]/m.exec(schemaText(name));
  assert.ok(m, `openapi ${name}에 required가 있다`);
  return m[1].split(',').map((s) => s.trim());
}

/** 그 스키마의 맨 위 칸 이름 전부 */
export function propertiesOf(name) {
  const names = [...schemaText(name).matchAll(/^ {8}([A-Za-z]+):/gm)].map((m) => m[1]);
  assert.ok(names.length > 0, `openapi ${name}에 properties가 있다`);
  return names;
}

/** 한 칸의 열거 값 */
export function enumOf(name, property) {
  const m = new RegExp(`^ {8}${property}: \\{[^\\n]*?enum: \\[([^\\]]+)\\]`, 'm').exec(schemaText(name));
  assert.ok(m, `openapi ${name}.${property}에 enum이 있다`);
  return m[1].split(',').map((s) => s.trim());
}

/** 한 프로필의 조작 시간. 탭 전환과 명령 화면 여닫기를 count번씩 */
export const clicks = (count, ms) => ({ tab: Array(count).fill(ms), command: Array(count).fill(ms) });

/**
 * 모든 기준을 지킨 기록. 계획의 표본 시각을 그대로 쓰고, 힙과 DOM은 일정하고, 화면 글은 표본마다 다르다.
 * 시험은 여기서 한 칸만 바꿔 판정이 어떻게 달라지는지 본다.
 */
export function goodRecord(target, mode = 'full', patch = {}) {
  const plan = buildPlan({ target, mode });
  const isConsole = target === 'console';
  return {
    target,
    mode,
    commit: '0000000000000000000000000000000000000000',
    startedAt: '2026-12-17T00:00:00.000Z',
    browser: 'chromium 시험값',
    plan,
    elapsedMs: plan.durationMs,
    samples: plan.sampleMs.map((atMs, i) => ({ atMs, heapBytes: 72_000_000, nodes: 4_000, text: `판매 ${i}` })),
    longTasks: [],
    excludedWindows: [],
    interactions: isConsole ? { desktop: clicks(plan.cycles.length * 2, 80), tablet: clicks(plan.cycles.length * 2, 150) } : null,
    resumeMs: plan.hides.map(() => 900),
    stream: { expected: 1_000, delivered: 1_000 },
    alerts: isConsole ? { expected: 1_200, delivered: 1_200 } : null,
    memlab: isConsole ? { leaks: 0 } : null,
    charts: isConsole ? { canvases: 0, maxPoints: null } : { canvases: 1, maxPoints: 180 },
    pageErrors: [],
    invalid: [],
    ...patch,
  };
}

/** 판정에서 기준 하나 */
export function criterion(verdict, id) {
  const found = verdict.criteria.filter((c) => c.id === id);
  assert.equal(found.length, 1, `기준 ${id}은 하나다`);
  return found[0];
}

/** 조건이 참이 될 때까지 본다. 정한 시간 안에 안 되면 까닭과 함께 실패한다(고정 대기가 아니다) */
export async function until(check, what, limitMs = 10_000) {
  const deadline = performance.now() + limitMs;
  while (!check()) {
    if (performance.now() > deadline) throw new Error(`기다리다 끝났다: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** SSE 흐름을 하나 연다. frames에 사건이, comments에 주석 줄이 쌓인다 */
export async function openSse(url) {
  const frames = [];
  const comments = [];
  let ended = false;
  const req = get(url, { agent: false });
  const res = await new Promise((resolve, reject) => {
    req.once('response', resolve);
    req.once('error', reject);
  });
  const end = () => {
    ended = true;
  };
  req.on('error', end);
  res.on('error', end);
  res.on('close', end);
  res.setEncoding('utf8');
  let rest = '';
  res.on('data', (chunk) => {
    const blocks = (rest + chunk).split('\n\n');
    rest = blocks.pop();
    for (const block of blocks) {
      const frame = {};
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) {
          comments.push(line);
          continue;
        }
        const at = line.indexOf(':');
        frame[line.slice(0, at)] = line.slice(at + 1).trim();
      }
      if (frame.data !== undefined) frames.push({ event: frame.event, id: frame.id, data: JSON.parse(frame.data) });
    }
  });
  return {
    status: res.statusCode,
    headers: res.headers,
    frames,
    comments,
    of: (event) => frames.filter((f) => f.event === event).map((f) => f.data),
    get ended() {
      return ended;
    },
    close: () => req.destroy(),
  };
}
