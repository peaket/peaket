// 성능 예산 기록(reports/sizes-js/*.json은 js.spec.mjs, reports/lighthouse/*.json은 lighthouse.spec.mjs가 남긴다)을
// Markdown 표 셋(첫 JS·Lighthouse·LCP 분해)으로 표준 출력에 낸다(BUILD_ORDER BAS-220, docs/frontend.md §5.8). CSS 열의 표는 seed-css/report.mjs다.
//   node budgets/report.mjs [--reports <폴더>]   기본 폴더는 이 패키지의 reports/
// 기록이 하나도 없으면(두 폴더 다 없거나 비었다) 멈춘다(종료 코드 2). 한쪽만 있으면 다른 쪽은 '기록이 없다'로 적는다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** 표 칸 글. 세로 막대는 표를 깨므로 이스케이프한다 */
const cell = (v) => String(v).replaceAll('|', '\\|');
const row = (cells) => `| ${cells.map(cell).join(' | ')} |`;
const sep = (n) => `| ${Array.from({ length: n }, () => '---').join(' | ')} |`;
const plus = (a, b) => `+${(Math.round((a - b) * 10) / 10).toFixed(1)}`;

/**
 * 첫 JS 표. 판정: 한도(예산이나 기준선 + 여유)를 넘으면 '한도 초과', 예산만 넘었으면 '예산 초과, 기준선 한도 안', 아니면 '예산 안'
 * @param {{ key: string, row: string, kB: number, budget: number, limit: number }[]} records
 */
export function jsTable(records) {
  const head = ['앱·경로', '§5.8 경로 묶음', '첫 JS(gzip, kB)', '예산(kB)', '한도(kB)', '판정'];
  const rows = [...records]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => {
      const verdict = r.kB > r.limit ? `한도 초과(${plus(r.kB, r.limit)})` : r.kB > r.budget ? `예산 초과(${plus(r.kB, r.budget)}), 기준선 한도 안` : '예산 안';
      return row([r.key, r.row, r.kB, r.budget, r.limit, verdict]);
    });
  return [row(head), sep(head.length), ...rows];
}

const METRICS = [
  ['lcpMs', 'LCP', (v) => String(Math.round(v))],
  ['cls', 'CLS', (v) => v.toFixed(3)],
  ['tbtMs', '총 차단 시간', (v) => String(Math.round(v))],
];

/** 총 차단 시간을 다시 잰 화면의 판정에 붙이는 글. 다시 재지 않았으면(옛 기록 포함) 비운다 */
const retryNote = (r) => (r.retryMedian ? `(다시 잼: ${Math.round(r.firstMedian.tbtMs)} → ${Math.round(r.retryMedian.tbtMs)}ms)` : '');

/**
 * Lighthouse 표. 지표마다 가운데 값 / 한도(목표, 목표를 넘은 주소는 기준선 + 여유)를 적고, 넘은 지표를 판정에 적는다.
 * 총 차단 시간을 다시 잰 화면은 첫 값과 다시 잰 값을 판정 칸에 함께 적는다(docs/frontend.md §5.8 '총 차단 시간은 넘으면 한 번 더 잰다').
 * 판정은 값과 한도로만 정한다. 옛 기록의 verdict·warnOnly 칸(BAT-176 임시 알림, BAT-177-r2에서 되돌림, ADR-0359)은 읽지 않는다
 * @param {{ name: string, row: string, median: Record<string, number>, limit: Record<string, number>, firstMedian?: Record<string, number>, retryMedian?: Record<string, number> | null }[]} records
 */
export function lighthouseTable(records) {
  const head = ['화면', '§5.8 경로 묶음', 'LCP 가운데 / 한도(ms)', 'CLS 가운데 / 한도', '총 차단 시간 가운데 / 한도(ms)', '판정'];
  const rows = [...records]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => {
      const over = METRICS.filter(([k]) => r.median[k] > r.limit[k]).map(([, ko]) => ko);
      const cells = METRICS.map(([k, , fmt]) => `${fmt(r.median[k])} / ${r.limit[k]}`);
      return row([r.name, r.row, ...cells, `${over.length ? `한도 초과: ${over.join('·')}` : '한도 안'}${retryNote(r)}`]);
    });
  return [row(head), sep(head.length), ...rows];
}

/** 분해 칸의 수. 없으면 '-' */
const numCell = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : '-');

/**
 * LCP 분해 표(docs/frontend.md §5.8 'Lighthouse CI', BAT-177). 화면별 가운데 값 회차의 LCP 요소와 네 구간(ms)을 적는다.
 * lcpSummary가 없는 옛 기록은 빼고, 모두 없으면 한 줄로 알린다
 * @param {{ name: string, lcpSummary?: { run: number, lcpMs: number, element: { selector?: string | null } | null, phases: { ttfbMs: number, loadDelayMs: number, loadDurationMs: number, renderDelayMs: number } | null } | null }[]} records
 */
export function lcpTable(records) {
  const head = ['화면', '가운데 회차', 'LCP(ms)', '요소', 'TTFB(ms)', '불러오기 지연(ms)', '불러오기(ms)', '그리기 지연(ms)'];
  const rows = [...(records ?? [])]
    .filter((r) => r?.lcpSummary)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => {
      const s = r.lcpSummary;
      const p = s.phases;
      return row([r.name, s.run, numCell(s.lcpMs), s.element?.selector ?? '-', numCell(p?.ttfbMs), numCell(p?.loadDelayMs), numCell(p?.loadDurationMs), numCell(p?.renderDelayMs)]);
    });
  return rows.length ? [row(head), sep(head.length), ...rows] : ['(LCP 분해 기록이 없다)'];
}

/** 폴더의 *.json 기록. 폴더가 없으면 null */
function readRecords(dir) {
  if (!existsSync(dir)) return null;
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

/** 표 셋을 이은 Markdown(끝 줄바꿈 없음). LCP 분해 표는 기존 동작을 바꾸지 않고 뒤에 더한다(BAT-177) */
export function renderReport({ js, lighthouse }) {
  const out = ['### 첫 JS(§5.8 첫 JS 열)', ''];
  out.push(...(js?.length ? jsTable(js) : ['(첫 JS 기록이 없다: reports/sizes-js/)']));
  out.push('', '### Lighthouse(§5.8 체감 목표, 가운데 값)', '');
  out.push(...(lighthouse?.length ? lighthouseTable(lighthouse) : ['(Lighthouse 기록이 없다: reports/lighthouse/)']));
  out.push('', '### Lighthouse LCP 분해(가운데 값 회차)', '');
  out.push(...lcpTable(lighthouse));
  return out.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { reports: { type: 'string', default: fileURLToPath(new URL('../reports/', import.meta.url)) } } });
  const js = readRecords(join(values.reports, 'sizes-js'));
  const lighthouse = readRecords(join(values.reports, 'lighthouse'));
  if (!js?.length && !lighthouse?.length) {
    console.error(`기록이 없다(${join(values.reports, 'sizes-js')}·${join(values.reports, 'lighthouse')}): 먼저 playwright test -c playwright.budgets.config.mjs`);
    process.exit(2);
  }
  console.log(renderReport({ js, lighthouse }));
}
