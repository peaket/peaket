// F-04-17 남은 몫 세 엔진 확인(LCH-220 ⑦~⑩, FX-T8 ⑤~⑧). 계획 docs/review/plans/F-04-17.md §16.4.
// 정본: docs/features/forensic-replay.md §2.1 '시험·시연 빌드의 파일 단추'·§2.2 '파일 거절'·§2.3 접근성·§3.2·§4.2·§5.1·§5.3·§8 FX-T8.
// 시험·시연 빌드(/)의 [이 시나리오 내려받기]·[파일 불러오기]를 사용자처럼 누르고(내려받기 사건·파일 고르기 창),
// 불러온 재생 화면의 키보드·표 보기·axe를 본다. 기준값과 시험 파일은 같은 원본 모듈을 Node 자식 프로세스로 돌려 낸다(seed.spec.mjs와 같은 방식).
// FX-T8 ⑧만 운영 화면(/operating.html)이고, 실제 ops-svc·S3 대신 page.route로 응답 머리와 바이트만 준다(replay.spec.mjs와 같은 대역. 실제 공개 위치·S3는 T4).
// 그 파일은 몸통을 압축하지 않은 조사 원천 파일을 여기서 만든다(압축 몸통을 받을지는 OPEN[59] 결정 대기라 그 처리에 기대지 않는다).
// WebGL2가 없는 엔진은 후보 패널이 2D 대체로 돈다. 시험은 WebGL2 유무를 단언하지 않고 제목·문구·표만 본다.
// 2차(계획 §17.3, LCH-220 ⑮~⑳·FX-T8 ⑩·⑪)는 파일 끝에 있다: 고르기 연결(구간·끌기·후보 영역)·세 크기·본문 바로가기 대상·렌더 중 상태 갱신 경고.
// 3차-가(계획 §18.3, LCH-220 ㉗~㉙·㉛·FX-T8 ⑫)는 그 뒤에 있다: 좌석맵 구역 상자·흐림·확대·축소·옮기기·세 크기.
// 3차-나(계획 §18.3, LCH-220 ㉚·FX-T8 ⑬과 ㉙의 '레이어가 남는다')는 파일 끝에 있다: 레이어 [상태][경합][이탈]·범례·표.
// 모든 시험(1차 포함)은 자동 픽스처로 페이지 오류와 렌더 중 상태 갱신 경고가 0건인지 끝에 본다.
import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { firefoxKind } from '../lib/firefox.mjs';

const FORENSICS_URL = new URL('../../../apps/forensics/', import.meta.url);
const FORENSICS = fileURLToPath(FORENSICS_URL);
const SRC_URL = new URL('src/', FORENSICS_URL);

const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 1024, height: 800 };
const PHONE = { width: 375, height: 812 };
// 사건을 기다리는 한도. 기준 트리(처리기 없음)에서 실패가 오래 걸리지 않게 짧게 둔다(계획 §16.6 2)
const DOWNLOAD_WAIT = 20_000;
const CHOOSER_WAIT = 10_000;
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const CASE_ID = '11111111-1111-7111-8111-111111111111';
const EXPORT_ID = '22222222-2222-7222-8222-222222222222';
const EVENT_ID = 'evt-lumen-1';

// 정본 §2.2 '파일 거절'과 계획 §16.4의 문구
const NOTHING = '아무것도 그리지 않았습니다';
const REJECT_TITLE = '이 파일은 열 수 없습니다(형식이 다릅니다)';
const REASON = {
  magic: `앞뒤 매직 ARROW1이 없습니다. ${NOTHING}`,
  extension: `확장자가 .arrow가 아닙니다. ${NOTHING}`,
  mismatch: `파일 원천이 연 길과 다릅니다. ${NOTHING}`,
};
// 정본 §2.1 후보 패널 고정 문구(연구·합성 원천)
const BOT_RULE_NOTICE = '후보 찾기용입니다. 봇 판정은 표본 검토(SCR-067)와 정해진 규칙(POL-006)으로 합니다.';
const REPLAY_HEADINGS = ['좌석 리플레이', '타임라인', '교차 필터', '봇 후보'];
// 정본 §2.1 조사 원천 기준선의 단계 차례(판매 시작 → 대기열 진입 → 입장 확정 → 첫 홀드 → 결제 시도 → 판매)
const STAGES = ['판매 시작 → 대기열 진입', '대기열 진입 → 입장 확정', '입장 확정 → 첫 홀드', '첫 홀드 → 결제 시도', '결제 시도 → 판매'];
const MINUS = '−';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const at = (query) => `/?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;

/**
 * 같은 원본 모듈을 Node(이 시험을 돌리는 node, 형 지우기)로 돌려 기준값·시험 파일을 낸다.
 * 시험 러너의 모듈 변환을 거치지 않게 자식 프로세스로 돌린다. 일(job)은 환경 변수로 넘긴다.
 */
function nodeJob(job) {
  const script = `
    import { createHash } from 'node:crypto';
    import { mkdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const mod = (path) => import(new URL(path, ${JSON.stringify(SRC_URL.href)}));
    const rf = await mod('features/scenario/model/replay-file.ts');
    const sc = await mod('features/scenario/model/scenario.ts');
    const ev = await mod('entities/replay/model/events.ts');
    const ipc = await mod('entities/replay/model/arrow-ipc.ts');
    const ss = await mod('entities/replay/model/session.ts');
    const xf = await mod('widgets/replay-viewer/model/crossfilter.ts');
    const tb = await mod('widgets/replay-viewer/model/table.ts');
    const cp = await mod('entities/replay/model/checkpoint.ts');
    const job = JSON.parse(process.env.FX_JOB);
    const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
    const ascii = (bytes) => String.fromCharCode(...bytes);
    const NAMES = ['t_ms','kind','seat','section','session','result','retry','latency_ms','first_hold_ms','entropy','net_type','asn','device_group','bot_tier','member','post_seat'];
    const columnsOf = (rows) => {
      const columns = ev.makeColumns(rows.length);
      rows.forEach((row, i) => { for (const name of NAMES) columns[name][i] = row[name] ?? (name === 'seat' ? 0xffffffff : name === 'entropy' ? NaN : 0); });
      return columns;
    };
    /** 화면과 같은 차례(해독 → 검증 → 재생 준비)로 연다. 재생 화면은 압축한 열 전체(keep 모두 1)를 쓴다 */
    const open = (bytes, source) => {
      const head = ascii(bytes.subarray(0, 6));
      const tail = ascii(bytes.subarray(bytes.byteLength - 6));
      const decoded = ipc.decodeArrowIpc(bytes, { byteLength: bytes.byteLength, head, tail });
      if (!decoded.ok) throw new Error('해독 실패: ' + decoded.reject.message);
      const accepted = ev.validateFile({ meta: decoded.file.meta, schema: decoded.file.schema, columns: decoded.file.columns,
        envelope: { fileName: 'x.arrow', byteLength: bytes.byteLength, magicHead: head, magicTail: tail }, openedSource: source });
      if (!accepted.ok) throw new Error('검증 실패: ' + accepted.message);
      if (accepted.dropped !== 0) throw new Error('버린 사건이 있다');
      const session = ss.prepareReplay(decoded.file, accepted, null);
      return { session, keep: new Uint8Array(session.columns.t_ms.length).fill(1) };
    };
    const out = {};
    if (job.kind === 'sha') {
      out.cases = job.cases.map((c) => {
        const bytes = rf.encodeScenarioFile(sc.generateScenario(sc.defaultParams(c.preset, c.seed)));
        return { ...c, bytes: bytes.byteLength, sha256: hex(bytes) };
      });
    }
    if (job.kind === 'files') {
      mkdirSync(job.dir, { recursive: true });
      const small = rf.encodeScenarioFile(sc.generateScenario({ ...sc.defaultParams('concert', 'fx-220-small'), ...job.small }));
      const research = rf.encodeReplayFile({ schema: 'peaket-forensics-v2', source: 'RESEARCH', seatCount: 1000, sectionCount: 3,
        saleStart: '2026-11-28T09:00:00.000Z', eventId: 'evt-fx-220', windowFromMs: 0, windowToMs: 120000 }, columnsOf([]));
      out.small = join(job.dir, 'small.arrow');
      out.research = join(job.dir, 'research.arrow');
      out.broken = join(job.dir, 'broken.arrow');
      writeFileSync(out.small, small);
      writeFileSync(out.research, research);
      writeFileSync(out.broken, Buffer.from('hello, this is plain text and not an arrow file'));
      const { session, keep } = open(small, 'SYNTHETIC');
      const range = { fromMs: session.bounds.fromMs, toMs: session.bounds.toMs };
      const timeline = (filter) => tb.timelineRows(xf.timelineSeries(session.columns, keep, session.bounds, filter))
        .map((r) => [r.second, r.queueEnter, r.holdTry, r.conflict, r.sale].map(String));
      const summary = (filter) => tb.summaryRows(xf.summarize(session.columns, keep, filter), 'SYNTHETIC').map((r) => [r.label, String(r.value)]);
      const state = cp.reconstructAt(session.checkpoints, session.columns, session.bounds.toMs);
      out.view = {
        bounds: session.bounds,
        timeline: timeline(range),
        timelineSection1: timeline({ ...range, sections: [1] }),
        summary: summary(range),
        summarySection1: summary({ ...range, sections: [1] }),
        seats: tb.seatLegend().map((item) => [item.label, state.filter((v) => v === item.state).length]),
        deviceGroups: new Set(session.columns.device_group).size,
      };
    }
    if (job.kind === 'operating') {
      mkdirSync(job.dir, { recursive: true });
      // 운영 원천 파일(몸통 압축 없음). 조사 원천은 묶음 밖 여정 120개와 묶음 계정 여정 8개이고,
      // 두 무리의 단계 시간이 달라야 member를 바꾼 틀린 구현이 드러난다. 연구 원천은 묶음 칸이 없어 모두 0이다(정본 §4.2)
      const investigation = job.source === 'INVESTIGATION';
      const rows = [];
      // 묶음 밖 여정의 단계별 걸린 시간을 만든 규칙에서 바로 모은다(화면·stageBands와 따로, 시험 리뷰 TR3-05)
      const spans = [];
      for (let s = 0; s < 128; s += 1) {
        const member = investigation && s % 16 === 5 ? 1 : 0;
        const queue = -300000 + s * 2000;
        const admit = queue + (member ? 30000 + ((s * 13) % 1000) : 60000 + ((s * 7919) % 50000));
        const hold = admit + (member ? 50 + (s % 20) : 3000 + ((s * 104729) % 20000));
        const pay = hold + (member ? 500 + (s % 50) : 20000 + ((s * 1299709) % 40000));
        const sale = pay + (member ? 300 + (s % 30) : 1000 + ((s * 15485863) % 5000));
        const seat = { seat: s, section: 1 + (s % 3) };
        // 2차(LCH-220 ⑲·⑳): job.firstHold면 연구 분포 칸이 비지 않게 '입장 확정 → 첫 홀드'(first_hold_ms)를 싣는다. 없으면 1차 파일 그대로다
        const fh = job.firstHold ? { first_hold_ms: hold - admit } : {};
        if (member === 0) spans.push([queue, admit - queue, hold - admit, pay - hold, sale - pay]);
        rows.push({ t_ms: queue, kind: 7, session: s, member, ...fh });
        rows.push({ t_ms: admit, kind: 1, session: s, member, ...fh });
        rows.push({ t_ms: hold, kind: 2, ...seat, result: ev.RESULT.HELD, session: s, member, ...fh });
        rows.push({ t_ms: pay, kind: 4, ...seat, session: s, member, ...fh });
        rows.push({ t_ms: sale, kind: 5, ...seat, result: ev.RESULT.PAID, session: s, member, ...fh });
      }
      rows.sort((a, b) => a.t_ms - b.t_ms);
      const meta = { schema: 'peaket-forensics-v2', source: job.source, seatCount: 1000, sectionCount: 4,
        saleStart: '2026-11-28T09:00:00.000Z', eventId: job.eventId, windowFromMs: -600000, windowToMs: 600000 };
      const bytes = rf.encodeReplayFile(investigation ? { ...meta, caseId: job.caseId, snapshotVersion: '2' } : meta, columnsOf(rows));
      out.path = join(job.dir, investigation ? 'investigation.arrow' : 'research.arrow');
      writeFileSync(out.path, bytes);
      const { session, keep } = open(bytes, job.source);
      const band = (member) => tb.baselineRows(tb.stageBands(session.columns, keep, member)).map((r) => [r.stage, r.p1, r.p50, r.p99, r.n].map(String));
      out.member0 = band(0);
      out.member1 = band(1);
      // 정본 §2.1 집계 정의: 오름차순으로 정렬해 가장 가까운 순위 ceil(p/100 × n)(1부터)
      const nearest = (values, p) => [...values].sort((a, b) => a - b)[Math.max(1, Math.ceil((p / 100) * values.length)) - 1];
      out.independent = job.stages.map((label, k) => {
        const values = spans.map((span) => span[k]);
        return [label, nearest(values, 1), nearest(values, 50), nearest(values, 99), values.length].map(String);
      });
    }
    if (job.kind === 'linking') {
      // 2차(LCH-220 ⑮~⑱): 작은 합성 파일과, 조건(교차 필터 + 구간 + 후보 영역)마다 화면이 보여야 할 값.
      // 새 linking.ts를 가져오지 않고 기존 모듈과 정본 §2.1 '연결의 뜻'의 짧은 식으로 낸다(계획 §17.3):
      // 조건 = { ...필터, fromMs, toMs }(구간이 없으면 시간창 전체), 후보 패널 = 조건으로 거른 keep의 후보 모델,
      // 고른 세션 = 그 모델의 점 가운데 영역 안 세션, 요약 = keep∧고른 세션을 조건으로, 막대 = keep∧고른 세션을 필터만(시간창 전체)으로
      const cd = await mod('widgets/replay-viewer/model/candidate.ts');
      mkdirSync(job.dir, { recursive: true });
      const small = rf.encodeScenarioFile(sc.generateScenario({ ...sc.defaultParams('concert', 'fx-220-small'), ...job.small }));
      out.small = join(job.dir, 'small.arrow');
      writeFileSync(out.small, small);
      const { session, keep } = open(small, 'SYNTHETIC');
      const columns = session.columns;
      const bounds = session.bounds;
      const n = columns.t_ms.length;
      out.bounds = bounds;
      out.queries = job.queries.map((q) => {
        const filter = q.filter ?? {};
        const condition = { ...filter, fromMs: q.range ? q.range.fromMs : bounds.fromMs, toMs: q.range ? q.range.toMs : bounds.toMs };
        const candidateKeep = cd.maskToKeep(xf.selectionMask(columns, keep, condition), n);
        const model = cd.candidateModel(columns, candidateKeep, 'SYNTHETIC');
        const chosen = q.area ? new Set(cd.selectPoints(model.points, q.area).map((point) => point.session)) : null;
        const stats = q.area ? cd.selectionStats(model.points, q.area, model.totalBots) : undefined;
        const summaryKeep = chosen === null ? keep : keep.map((k, i) => (k === 1 && chosen.has(columns.session[i]) ? 1 : 0));
        const timelineFilter = { ...filter, fromMs: bounds.fromMs, toMs: bounds.toMs };
        return {
          sessions: chosen === null ? null : [...chosen].sort((a, b) => a - b),
          seats: chosen === null ? 0 : cd.seatsOfSessions(columns, candidateKeep, chosen).length,
          candidate: cd.candidateTableRows(model, stats).map((r) => [r.label, String(r.value)]),
          summary: tb.summaryRows(xf.summarize(columns, summaryKeep, condition), 'SYNTHETIC').map((r) => [r.label, String(r.value)]),
          timeline: tb.timelineRows(xf.timelineSeries(columns, summaryKeep, bounds, timelineFilter))
            .map((r) => [r.second, r.queueEnter, r.holdTry, r.conflict, r.sale].map(String)),
        };
      });
    }
    if (job.kind === 'seatmap') {
      // 3차-가(LCH-220 ㉗~㉙·㉛, FX-T8 ⑫): 좌석마다 첫 사건의 구역과, 구역 조건마다 화면이 보여야 할 값.
      // 새 seat-view.ts를 가져오지 않고 기존 모듈과 정본 §2.1 '좌석맵 replay 변형'의 짧은 식으로 낸다(계획 §18.3):
      // 좌석의 구역 = 버리지 않은 사건 가운데 가장 이른 것(같은 시각이면 앞 행)의 section, 사건이 없으면 −1.
      // 조건 = { ...필터, 시간창 전체 }, 요약·막대는 keep 그대로(후보 고르기 없음), 후보 표 = 조건으로 거른 keep의 후보 모델
      const cd = await mod('widgets/replay-viewer/model/candidate.ts');
      const { readFileSync } = await import('node:fs');
      let bytes;
      if (job.small) {
        mkdirSync(job.dir, { recursive: true });
        bytes = rf.encodeScenarioFile(sc.generateScenario({ ...sc.defaultParams('concert', 'fx-220-small'), ...job.small }));
        out.small = join(job.dir, 'small.arrow');
        writeFileSync(out.small, bytes);
      } else {
        bytes = new Uint8Array(readFileSync(job.path));
      }
      const source = job.source ?? 'SYNTHETIC';
      const { session, keep } = open(bytes, source);
      const columns = session.columns;
      const bounds = session.bounds;
      const n = columns.t_ms.length;
      const seatCount = session.meta.seatCount;
      const sections = new Array(seatCount).fill(-1);
      const firstAt = new Array(seatCount).fill(Infinity);
      for (let i = 0; i < n; i += 1) {
        const seat = columns.seat[i];
        if (keep[i] !== 1 || seat === ev.NO_SEAT || seat >= seatCount) continue;
        if (columns.t_ms[i] < firstAt[seat]) {
          firstAt[seat] = columns.t_ms[i];
          sections[seat] = columns.section[i];
        }
      }
      out.seatCount = seatCount;
      out.sections = sections;
      out.queries = (job.queries ?? []).map((filter) => {
        const condition = { ...filter, fromMs: bounds.fromMs, toMs: bounds.toMs };
        const result = {
          summary: tb.summaryRows(xf.summarize(columns, keep, condition), source).map((r) => [r.label, String(r.value)]),
          timeline: tb.timelineRows(xf.timelineSeries(columns, keep, bounds, condition))
            .map((r) => [r.second, r.queueEnter, r.holdTry, r.conflict, r.sale].map(String)),
        };
        if (source === 'SYNTHETIC') {
          const model = cd.candidateModel(columns, cd.maskToKeep(xf.selectionMask(columns, keep, condition), n), source);
          result.candidate = cd.candidateTableRows(model).map((r) => [r.label, String(r.value)]);
        }
        return result;
      });
    }
    if (job.kind === 'layers') {
      // 3차-나(LCH-220 ㉚, FX-T8 ⑬): 재생 시각마다 좌석맵 레이어 값과 단계별 좌석 수.
      // 새 seat-view.ts의 레이어 함수를 가져오지 않고 정본 §3.4 '레이어 값'의 짧은 식으로 낸다(계획 §18.3):
      // 경합 표시 = 재생 시각 앞뒤 1초(양 끝 포함) 안의 CONFLICT 홀드 시도, [경합] = 재생 시각까지(포함) 그 수,
      // [이탈] = 재생 시각까지의 사건에 체크포인트와 같은 좌석 상태 바꾸기를 처음부터 적용해 센 (끝난 홀드 − 판매) ÷ 끝난 홀드.
      // 사건 종류 값은 정본 §4.1 표(HOLD_TRY 2·HOLD_END 3·PAY_TRY 4·SALE 5·PAY_FAIL 6)다. job.scan이면 경합 표시 좌석이 가장 많은 초 P와 P + 10초를 고른다
      let bytes;
      if (job.small) {
        mkdirSync(job.dir, { recursive: true });
        bytes = rf.encodeScenarioFile(sc.generateScenario({ ...sc.defaultParams('concert', 'fx-220-small'), ...job.small }));
        out.small = join(job.dir, 'small.arrow');
        writeFileSync(out.small, bytes);
      } else {
        const { readFileSync } = await import('node:fs');
        bytes = new Uint8Array(readFileSync(job.path));
      }
      const source = job.source ?? 'SYNTHETIC';
      const { session, keep } = open(bytes, source);
      const columns = session.columns;
      const bounds = session.bounds;
      const n = columns.t_ms.length;
      const seatCount = session.meta.seatCount;
      const valid = (i) => keep[i] === 1 && columns.seat[i] !== ev.NO_SEAT && columns.seat[i] < seatCount;
      const conflicts = [];
      for (let i = 0; i < n; i += 1) if (valid(i) && columns.kind[i] === 2 && columns.result[i] === ev.RESULT.CONFLICT) conflicts.push(i);
      const marksAt = (p) => {
        const mark = new Array(seatCount).fill(0);
        for (const i of conflicts) if (Math.abs(columns.t_ms[i] - p) <= 1000) mark[columns.seat[i]] = 1;
        return mark;
      };
      const countsAt = (p) => {
        const count = new Array(seatCount).fill(0);
        for (const i of conflicts) if (columns.t_ms[i] <= p) count[columns.seat[i]] += 1;
        return count;
      };
      const ratiosAt = (p) => {
        const state = new Array(seatCount).fill(0);
        const holds = new Array(seatCount).fill(0);
        const sales = new Array(seatCount).fill(0);
        for (let i = 0; i < n && columns.t_ms[i] <= p; i += 1) {
          if (!valid(i)) continue;
          const seat = columns.seat[i];
          const kind = columns.kind[i];
          if (kind === 2 && columns.result[i] === ev.RESULT.HELD) { if (state[seat] === 0) { state[seat] = 1; holds[seat] += 1; } }
          else if (kind === 3) { if (state[seat] === 1) state[seat] = 0; }
          else if (kind === 4) { if (state[seat] !== 3) state[seat] = 2; }
          else if (kind === 5) { if (state[seat] === 2) { state[seat] = 3; sales[seat] += 1; } }
          else if (kind === 6) { if (state[seat] === 2) state[seat] = 0; }
        }
        return holds.map((count, seat) => {
          const ended = count - (state[seat] === 1 || state[seat] === 2 ? 1 : 0);
          return ended <= 0 ? NaN : Math.max(0, ended - sales[seat]) / ended;
        });
      };
      const conflictStep = (c) => (c === 0 ? 0 : c === 1 ? 1 : c <= 3 ? 2 : 3);
      const abandonStep = (r) => (Number.isNaN(r) ? 0 : r < 0.5 ? 1 : r < 0.9 ? 2 : 3);
      const stepRows = (steps, labels) => labels.map((label, bucket) => [label, steps.filter((step) => step === bucket).length]);
      let playheads = job.playheads ?? [];
      if (job.scan) {
        let best = -1;
        let busiest = bounds.fromMs;
        for (let p = bounds.fromMs; p <= bounds.toMs - 10000; p += 1000) {
          const count = marksAt(p).reduce((sum, v) => sum + v, 0);
          if (count > best) { best = count; busiest = p; }
        }
        playheads = [busiest, busiest + 10000];
      }
      const sections = new Array(seatCount).fill(-1);
      for (let i = 0; i < n; i += 1) if (valid(i) && sections[columns.seat[i]] === -1) sections[columns.seat[i]] = columns.section[i];
      out.seatCount = seatCount;
      out.bounds = bounds;
      out.sections = sections;
      out.at = playheads.map((p) => {
        const mark = marksAt(p);
        const conflictSteps = countsAt(p).map(conflictStep);
        const abandonSteps = ratiosAt(p).map(abandonStep);
        const state = cp.reconstructAt(session.checkpoints, columns, p);
        return {
          playhead: p,
          marks: mark.reduce((sum, v) => sum + v, 0),
          conflict: stepRows(conflictSteps, ['경합 없음', '경합 1회', '경합 2~3회', '경합 4회 이상']),
          abandon: stepRows(abandonSteps, ['끝난 홀드 없음', '이탈 50% 미만', '이탈 50% 이상 90% 미만', '이탈 90% 이상']),
          empty: Array.from(state, (v) => v === ev.SEAT_STATE.EMPTY),
          state: Array.from(state),
          mark,
          conflictSteps,
          abandonSteps,
        };
      });
    }
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: FORENSICS,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: '', FX_JOB: JSON.stringify(job) },
  });
  return JSON.parse(stdout);
}

// F-04-9 시험의 작은 매개변수(계획 §16.4 ④): 좌석 1,000·구역 3·대기 2,500·시간창 2분·봇 0.3
const SMALL = { seats: 1_000, sectionCount: 3, queueSize: 2_500, windowMs: 120_000, botRatio: 0.3 };
const smallFiles = (testInfo) => nodeJob({ kind: 'files', dir: testInfo.outputPath('files'), small: SMALL });

// React 개발판이 렌더 중 상태 갱신에 내는 경고(계획 §17.2 W1). 앞은 다른 컴포넌트를 그리는 동안, 뒤는 그리는 도중의 상태 바꾸기다
const RENDER_WARNING = /Cannot update a component|Cannot update during an existing state transition/;
const RENDER_STACK = 'fx-render-warning-stack';

// 모든 시험은 페이지 오류(pageerror)를 모아 끝에 0건을 단언한다(계획 §16.4)
const test = base.extend({
  pageErrors: [
    async ({ page }, use) => {
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      await use(errors);
      expect(errors, '페이지 오류가 없어야 한다').toEqual([]);
    },
    { auto: true },
  ],
  // 자동 지킴(계획 §17.3): 모든 시험(1차 포함)이 렌더 중 상태 갱신 경고를 모아 끝에 0건을 단언한다(LCH-220 ⑳과 같은 모음).
  // 진단용으로 console.error를 감싸 그 경고가 날 때의 호출 스택을 console.debug로 넘기고, 경고가 있으면 시험 결과에 붙인다
  renderWarnings: [
    async ({ page }, use, testInfo) => {
      const warnings = [];
      const stacks = [];
      page.on('console', (message) => {
        const text = message.text();
        if (message.type() === 'debug' && text.startsWith(RENDER_STACK)) stacks.push(text);
        else if ((message.type() === 'error' || message.type() === 'warning') && RENDER_WARNING.test(text)) warnings.push(`${message.type()}: ${text}`);
      });
      await page.addInitScript(
        ({ source, tag }) => {
          const pattern = new RegExp(source);
          const original = console.error;
          console.error = function (...args) {
            if (pattern.test(args.map(String).join(' '))) console.debug(`${tag}\n${new Error('render warning').stack}`);
            return original.apply(this, args);
          };
        },
        { source: RENDER_WARNING.source, tag: RENDER_STACK },
      );
      await use(warnings);
      if (warnings.length > 0) await testInfo.attach('render-warning-stacks.txt', { body: stacks.join('\n\n'), contentType: 'text/plain' });
      expect(warnings, 'React 렌더 중 상태 갱신 경고가 없어야 한다(W1)').toEqual([]);
    },
    { auto: true },
  ],
});

test.beforeEach(async ({ page, browser }, testInfo) => {
  // 어느 엔진 판으로 쟀는지 결과(reports/forensics-files.json)에 남긴다
  testInfo.annotations.push({ type: 'engine', description: `${testInfo.project.name} ${browser.version()}` });
  if (testInfo.project.name === 'firefox') testInfo.annotations.push({ type: 'firefox-kind', description: firefoxKind(process.env.PEAKET_FIREFOX) });
  // Vite가 처음 apache-arrow를 가져올 때 의존성을 다시 묶으면 HTML 화면이 다시 읽힌다(계획 §16.7 위험 1, F-04-9 §17.10 5).
  // 갱신 클라이언트가 없는 원본 모듈 문서에서 해독·쓰기 모듈을 먼저 가져와 데운다
  await page.goto('/src/features/scenario/model/prng.ts');
  await page.evaluate(async () => {
    await import('/src/features/scenario/model/replay-file.ts');
    await import('/src/entities/replay/model/arrow-ipc.ts');
  });
});

/** [이 시나리오 내려받기]를 눌러 내려받기 사건을 받는다 */
async function download(page) {
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: DOWNLOAD_WAIT }),
    page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).click(),
  ]);
  return file;
}

/** [파일 불러오기]를 눌러 열린 파일 고르기 창에 파일을 준다(단추 → 처리기 → 숨긴 파일 입력) */
async function choose(page, files) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: CHOOSER_WAIT }),
    page.getByRole('button', { name: '파일 불러오기', exact: true }).click(),
  ]);
  expect(chooser.isMultiple(), '파일 고르기 창이 여러 파일을 받는다').toBe(false);
  await chooser.setFiles(files);
}

/** 숨긴 파일 입력(역할이 없어 형식 선택자로 찾는다). 하나뿐이고 고른 뒤 값이 비어야 같은 파일을 다시 고를 수 있다 */
async function expectFileInputCleared(page) {
  const input = page.locator('input[type="file"]');
  await expect(input).toHaveCount(1);
  await expect(input).toHaveValue('');
}

const cellsOf = (table) => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => Array.from(row.cells, (cell) => (cell.textContent ?? '').trim())));

/** 재생 화면이 열렸다. 정적 보드에도 같은 제목이 있으므로 정적 보드에 없는 재생 위치 슬라이더를 먼저 본다 */
async function expectReplayScreen(page) {
  const main = page.locator('main#main');
  await expect(main.getByRole('slider', { name: '재생 위치' })).toBeVisible();
  for (const name of REPLAY_HEADINGS) await expect(main.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function expectNothingDrawn(page) {
  for (const name of REPLAY_HEADINGS) await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(0);
}

async function expectRejected(page, reason) {
  const alert = page.getByRole('alert').filter({ hasText: REJECT_TITLE });
  await expect(alert).toHaveCount(1);
  // 띠 제목과 그 파일의 이유 한 줄만(정본 §2.2)
  await expect(alert).toHaveText(new RegExp(`^\\s*${escape(REJECT_TITLE)}\\s*${escape(reason)}\\s*$`));
  await expectNothingDrawn(page);
  await expectFileInputCleared(page);
}

/** 재생 위치에 초점을 두고 Space로 멈춘다(처음은 재생 중, 계획 §16.4 FX-T8 ⑤) */
async function pause(page) {
  const slider = page.getByRole('slider', { name: '재생 위치' });
  await slider.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: '타임라인' }).getByRole('button', { name: '재생', exact: true })).toBeVisible();
  return slider;
}

async function axeViolations(page) {
  // 개발 서버에만 붙는 퍼블리싱 도구(상태 고르기·원천 바꿔 보기, App.tsx import.meta.env.DEV)는 화면이 아니라서 뺀다
  const { violations } = await new AxeBuilder({ page })
    .withTags(AXE_TAGS)
    .exclude('aside[aria-label="퍼블리싱 상태 고르기"]')
    .exclude('nav[aria-label="원천 바꿔 보기 · 개발용"]')
    .analyze();
  return violations.map((v) => `${v.id}(${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

test('LCH-220 ⑦ 데스크톱·태블릿 배치에서 [이 시나리오 내려받기]가 머리의 프리셋·시드로 파일을 내려받고 SHA-256이 Node 기준값과 같다', async ({ page }) => {
  const { cases } = nodeJob({
    kind: 'sha',
    cases: [
      { preset: 'concert', seed: '20261021' },
      { preset: 'sports', seed: 'fx-220.b' },
    ],
  });
  const [concert, sports] = cases;
  for (const c of cases) expect(c.sha256, `Node ${c.preset}: SHA-256`).toMatch(/^[0-9a-f]{64}$/);
  expect(concert.sha256, 'Node 기준값 둘이 달라야 한다').not.toBe(sports.sha256);

  // 데스크톱: 처음 화면(인기 콘서트, 시드 칸 20261021)
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  let desktopDownloads = 0;
  page.on('download', () => {
    desktopDownloads += 1;
  });
  // 만드는 동안에는 두 파일 단추를 누를 수 없다(정본 §2.1, 시험 리뷰 TR3-02): 연달아 두 번 눌러도 파일은 하나다
  const [first] = await Promise.all([
    page.waitForEvent('download', { timeout: DOWNLOAD_WAIT }),
    page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).dblclick(),
  ]);
  expect(first.suggestedFilename()).toBe('peaket-forensics-concert-20261021.arrow');
  const firstBytes = readFileSync(await first.path());
  expect(firstBytes.byteLength).toBe(concert.bytes);
  expect(sha256(firstBytes), '데스크톱 내려받기 SHA-256').toBe(concert.sha256);
  // 내려받기 사건은 차례대로 온다. 한 번 더 눌러 받은 파일이 둘째여야 두 번째 누름이 파일을 내지 않은 것이다(고정 대기 없이)
  const again = await download(page);
  expect(again.suggestedFilename()).toBe('peaket-forensics-concert-20261021.arrow');
  expect(desktopDownloads, '두 번 누른 내려받기는 파일 하나만 내야 한다').toBe(2);

  // 태블릿: 스포츠 프리셋 상태에서 시드를 바꾼다
  await page.setViewportSize(TABLET);
  await page.goto(at({ state: '스포츠 플레이오프 오픈' }));
  let downloads = 0;
  page.on('download', () => {
    downloads += 1;
  });
  const seed = page.getByLabel('시드', { exact: true });
  // 틀린 시드(공백)면 만들지 않고 시드 칸을 틀림으로 표시한다(정본 §2.1)
  await seed.fill('a b');
  await page.getByRole('button', { name: '이 시나리오 내려받기', exact: true }).click();
  await expect(seed).toHaveAttribute('aria-invalid', 'true');
  // 맞는 시드로 고쳐 내려받는다. 내려받기 사건은 차례대로 오므로, 틀린 시드가 파일을 냈다면 이 앞에 하나가 더 있다
  await seed.fill('fx-220.b');
  const second = await download(page);
  expect(second.suggestedFilename()).toBe('peaket-forensics-sports-fx-220-b.arrow');
  const secondBytes = readFileSync(await second.path());
  expect(secondBytes.byteLength).toBe(sports.bytes);
  expect(sha256(secondBytes), '태블릿 내려받기 SHA-256').toBe(sports.sha256);
  expect(downloads, '틀린 시드로는 내려받기가 없어야 한다').toBe(1);
  await expect(seed).not.toHaveAttribute('aria-invalid', 'true');
});

test('LCH-220 ⑧ 내려받은 파일을 [파일 불러오기]로 주면 그 파일을 재생 화면으로 열고 합성 원천 문구만 보인다', async ({ page }, testInfo) => {
  await page.goto(at({ state: '스포츠 플레이오프 오픈' }));
  await page.getByLabel('시드', { exact: true }).fill('fx-220');
  const file = await download(page);
  expect(file.suggestedFilename()).toBe('peaket-forensics-sports-fx-220.arrow');
  const saved = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(saved);

  await choose(page, saved);
  // 기다림은 다른 시험과 같다(설정의 expect 30초·시험 한도 300초, 계획 §16.12 2)
  await expectReplayScreen(page);
  // 재생을 멈춰 프레임마다 다시 그리는 일을 멈춘 뒤 본다(재생 중인 전체 프리셋 화면은 조작 반응이 느리다)
  await pause(page);
  const main = page.locator('main#main');
  await expect(main.getByText(BOT_RULE_NOTICE, { exact: true })).toBeVisible();
  // 조사 원천 문구(POL-046)와 기준선 칸은 합성 화면에 없다(정본 §2.1)
  await expect(page.getByText('POL-046')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '단계별 시간 대 정상 기준선' })).toHaveCount(0);
  // 그 파일을 열었다: 좌석 상태 표의 합이 스포츠 프리셋 좌석 수 3만 석(정본 §5.1)이다
  const seatTable = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' });
  await expect.poll(async () => (await cellsOf(seatTable)).reduce((sum, [, count]) => sum + Number(count.replaceAll(',', '')), 0)).toBe(30_000);
  await expectFileInputCleared(page);

  // 시나리오를 다시 고르면 불러온 파일을 지운다(정본 §2.1)
  await page.getByRole('button', { name: /^스포츠 플레이오프 오픈/ }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test('LCH-220 ⑨ 깨진 파일·확장자 다름·연구 원천 파일은 띠 제목과 그 파일의 이유 한 줄만 보이고 아무것도 그리지 않는다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');

  await choose(page, files.broken);
  await expectRejected(page, REASON.magic);

  // accept(.arrow)는 고르기 창의 거름일 뿐이다. 창을 건너 준 다른 확장자도 코드가 막는다(계획 §16.7 2)
  await choose(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('메모입니다. Arrow 파일이 아닙니다.') });
  await expectRejected(page, REASON.extension);

  await choose(page, files.research);
  await expectRejected(page, REASON.mismatch);

  // 거절 뒤 정상 파일을 주면 띠가 사라지고 재생 화면이 열린다(계획 §16.7 6)
  await choose(page, files.small);
  await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE })).toHaveCount(0);
  await expectReplayScreen(page);
  await expectFileInputCleared(page);

  // [다시 만들기]도 불러온 파일을 지운다(정본 §2.1, 시험 리뷰 TR3-03)
  await page.getByRole('button', { name: '다시 만들기', exact: true }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
});

test("LCH-220 ⑩ 정적 보드의 '파일 거절' 상태도 띠만 보이고 아무것도 그리지 않는다", async ({ page }) => {
  const cases = [
    { label: '데스크톱 합성', viewport: DESKTOP, query: { state: '파일 거절' } },
    { label: '태블릿 합성', viewport: TABLET, query: { state: '파일 거절' } },
    // 휴대폰의 파일 거절은 조사·연구 원천에만 있다(합성은 휴대폰 머리에 [파일 불러오기]가 없다)
    { label: '휴대폰 조사', viewport: PHONE, query: { state: '파일 거절', source: '조사' } },
    { label: '데스크톱 연구', viewport: DESKTOP, query: { state: '파일 거절', source: '연구' } },
  ];
  for (const c of cases) {
    await page.setViewportSize(c.viewport);
    await page.goto(at(c.query));
    await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE }), `${c.label}: 띠`).toBeVisible();
    for (const name of ['좌석 리플레이', '타임라인', '교차 필터']) {
      await expect(page.getByRole('heading', { name, exact: true }), `${c.label}: '${name}'를 그리지 않는다`).toHaveCount(0);
    }
    await expect(page.locator('footer'), `${c.label}: 상태 띠를 그리지 않는다`).toHaveCount(0);
  }
});

// 계획 §16.4 밖에 더한 시험(이 파일 '### 시험 이의'): 결함 D3은 운영 빌드의 연구 원천에도 있다(계획 §16.3). 기준 트리에서 D3 자체로 실패하는 시험이 없어 둔다
test('LCH-220 ⑪ 운영 화면의 연구 원천 재생에는 조사 원천 기준선 칸과 POL-046 문구가 없다', async ({ page }, testInfo) => {
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES });
  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' },
      body,
    }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  const main = page.locator('main#main');
  await expect(main.getByRole('slider', { name: '재생 위치' })).toBeVisible({ timeout: 60_000 });
  await expect(main.getByRole('heading', { name: '교차 필터', exact: true })).toBeVisible();
  await expect(main.getByText(BOT_RULE_NOTICE, { exact: true })).toBeVisible();
  // 조사 원천 문구(POL-046)와 기준선 칸은 연구 화면에 없다(정본 §2.1)
  await expect(page.getByText('POL-046')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '단계별 시간 대 정상 기준선' })).toHaveCount(0);
});

// D5 재현(계획 §16.12 1): 정본 §2.1 교차 필터 차원(구역·결과·사건 종류·봇 등급·네트워크 유형·묶음)에 기기 묶음은 없다.
// 기기 묶음은 후보 패널의 '기기 묶음 목록'이다. 걸린 시간으로 판정하지 않는다
test('LCH-220 ⑫ 재생 화면의 교차 필터에는 기기 묶음 체크 상자가 없다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  expect(files.view.deviceGroups, '파일에 서로 다른 기기 묶음이 둘 이상 있어야 비교가 뜻이 있다').toBeGreaterThanOrEqual(2);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);

  const filters = page.getByRole('region', { name: '교차 필터' });
  // 대조군: 합성 원천의 네트워크 유형 차원은 같은 칸에 있다
  await expect(filters.getByRole('group', { name: '네트워크 유형' })).toBeVisible();
  await expect(filters.getByText('기기 묶음', { exact: true }), "교차 필터에 범례 '기기 묶음'이 있다").toHaveCount(0);
  await expect(filters.getByRole('checkbox', { name: /^기기 / }), "교차 필터에 '기기 …' 체크 상자가 있다").toHaveCount(0);
});

test('FX-T8 ⑤ 불러온 재생 화면의 타임라인은 키보드로 재생·일시정지·되감기·구간 고르기·지우기가 되고 값이 정확하다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);

  // 작은 파일의 시간창은 T−10:00~T+02:00(합성 로비 10분, 시간창 2분)
  const slider = page.getByRole('slider', { name: '재생 위치' });
  await expect(slider).toHaveAttribute('aria-valuemin', '-600000');
  await expect(slider).toHaveAttribute('aria-valuemax', '120000');
  await pause(page);

  const step = async (key, now, text) => {
    await page.keyboard.press(key);
    await expect(slider, `${key} 뒤 위치`).toHaveAttribute('aria-valuenow', String(now));
    if (text !== undefined) await expect(slider, `${key} 뒤 글`).toHaveAttribute('aria-valuetext', text);
  };
  // 정본 §2.3: ←→ 1초, Shift+←→ 10초, Home·End 처음·끝. 양 끝에서는 더 가지 않는다
  await step('Home', -600_000, `T${MINUS}10:00`);
  await step('ArrowLeft', -600_000, `T${MINUS}10:00`);
  await step('ArrowRight', -599_000, `T${MINUS}09:59`);
  await step('Shift+ArrowRight', -589_000, `T${MINUS}09:49`);
  await step('ArrowLeft', -590_000, `T${MINUS}09:50`);
  await step('End', 120_000, 'T+02:00');
  await step('ArrowRight', 120_000, 'T+02:00');
  // 정본 §2.3: [로 한 끝, 다시 [로 다른 끝, Esc로 지우기
  await step('Home', -600_000);
  await step('[', -600_000);
  await step('Shift+ArrowRight', -590_000);
  await step('Shift+ArrowRight', -580_000);
  await step('Shift+ArrowRight', -570_000);
  await step('[', -570_000, `T${MINUS}09:30 · 구간 T${MINUS}10:00~T${MINUS}09:30`);
  await step('Escape', -570_000, `T${MINUS}09:30`);
  // Space로 다시 재생하면 위치가 앞으로 간다
  await page.keyboard.press('Space');
  await expect(page.getByRole('region', { name: '타임라인' }).getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(-570_000);
});

test('FX-T8 ⑥ 타임라인·고른 범위 요약·좌석 상태의 [표로 보기] 칸 값이 같은 파일을 Node에서 같은 집계로 낸 값과 같다', async ({ page }, testInfo) => {
  const { small, view } = smallFiles(testInfo);
  // 시간창 T−10:00~T+02:00을 1초 칸으로 = 720칸(정본 §2.1 집계 정의)
  expect(view.timeline.length).toBe(720);
  expect(view.timelineSection1, '구역 1로 거르면 막대가 달라져야 비교가 뜻이 있다').not.toEqual(view.timeline);
  expect(view.summarySection1).not.toEqual(view.summary);

  // D6 재현(계획 §16.12, 시험 리뷰 TR3-06): 후보 Worker는 화면이 붙을 때 하나만 만들고 조건이 바뀌어도 새로 만들지 않는다.
  // 브라우저의 Worker 생성자를 감싸 후보 Worker를 만든 수·끝낸 수를 센다(앱 상태가 아니라 브라우저 경계를 센다).
  // 개발 빌드의 StrictMode는 처음 붙을 때 효과를 두 번 돌려 하나를 만들고 끝낼 수 있으므로 '만든 수 − 끝낸 수 = 1'과 '조건을 바꿔도 만든 수가 그대로'를 본다
  await page.addInitScript(() => {
    const Native = window.Worker;
    const count = { created: 0, terminated: 0 };
    Object.defineProperty(window, '__fxCandidateWorkers', { value: count });
    window.Worker = class extends Native {
      constructor(url, options) {
        super(url, options);
        this.fxCandidate = String(url).includes('candidate.worker');
        if (this.fxCandidate) count.created += 1;
      }
      terminate() {
        if (this.fxCandidate) count.terminated += 1;
        super.terminate();
      }
    };
  });
  const candidateWorkers = () => page.evaluate(() => ({ ...window.__fxCandidateWorkers }));

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await expect.poll(async () => {
    const { created, terminated } = await candidateWorkers();
    return created - terminated;
  }, { message: '재생 화면에 떠 있는 후보 Worker가 하나여야 한다' }).toBe(1);
  const slider = await pause(page);
  await page.keyboard.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', '120000');

  const timeline = page.getByRole('region', { name: '타임라인' });
  await timeline.getByText('표로 보기', { exact: true }).click();
  const timelineTable = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매' });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const seatTable = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' });
  await expect.poll(() => cellsOf(timelineTable)).toEqual(view.timeline);
  await expect.poll(() => cellsOf(summaryTable)).toEqual(view.summary);
  // 좌석 수는 천 단위 쉼표를 빼고 견준다
  await expect
    .poll(async () => (await cellsOf(seatTable)).map(([label, count]) => [label, Number(count.replaceAll(',', ''))]))
    .toEqual(view.seats);
  // 그림(초당 막대) 수 = 표 행 수
  await expect.poll(() => barCount(slider)).toBe(view.timeline.length);

  // 교차 필터 '구역 1'을 고르면 타임라인·요약이 같은 조건으로 다시 집계된다
  const beforeFilter = await candidateWorkers();
  await page.getByRole('checkbox', { name: '구역 1', exact: true }).check();
  await expect.poll(() => cellsOf(timelineTable)).toEqual(view.timelineSection1);
  await expect.poll(() => cellsOf(summaryTable)).toEqual(view.summarySection1);
  // React는 효과(useEffect)를 그린 뒤에 돌린다. 두 프레임을 넘겨 조건이 바뀐 뒤의 효과가 돈 다음에 센다
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const afterFilter = await candidateWorkers();
  expect(afterFilter.created, "'구역 1'을 고르면 후보 Worker를 새로 만든다(D6)").toBe(beforeFilter.created);
  expect(afterFilter.created - afterFilter.terminated, '떠 있는 후보 Worker가 하나여야 한다').toBe(1);
});

/** 초당 막대 수. 막대는 색마다 경로 하나에 모여 있고 막대 하나가 M 하나로 시작한다 */
const barCount = (slider) => slider.locator('div[aria-hidden="true"] path').evaluateAll((paths) => paths.reduce((sum, path) => sum + (path.getAttribute('d').match(/M/g) ?? []).length, 0));

// LCH-230: WebKit은 닫힌 details 안 요소의 크기를 물을 때마다 그 안을 다시 배치해, 표 행 수의 제곱으로 느려진다.
// 추적 기록이 요소마다 스크롤 위치를 읽으므로 2,400행 표를 닫힌 채 두면 스냅숏 한 장에 수십 초가 걸렸다(LCH-220 ⑧ WebKit 196~287초)
test('LCH-230 ① 타임라인 표는 [표로 보기]를 펼친 동안만 그리고 다시 펼치면 그때의 집계를 보인다', async ({ page }, testInfo) => {
  const { small, view } = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  const slider = await pause(page);
  const timeline = page.getByRole('region', { name: '타임라인' });
  const toggle = timeline.getByText('표로 보기', { exact: true });
  const table = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매', includeHidden: true });

  await expect.poll(() => barCount(slider)).toBe(view.timeline.length);
  await expect(table, '닫혀 있을 때 표를 그린다').toHaveCount(0);

  await toggle.click();
  await expect.poll(() => cellsOf(table)).toEqual(view.timeline);

  await toggle.click();
  await expect(table, '다시 닫은 뒤 표가 남는다').toHaveCount(0);

  // 닫힌 동안 바뀐 조건이 다시 펼친 표에 들어 있다
  await page.getByRole('checkbox', { name: '구역 1', exact: true }).check();
  await toggle.click();
  await expect.poll(() => cellsOf(table)).toEqual(view.timelineSection1);
});

test('FX-T8 ⑦ 불러온 재생 화면과 파일 거절 화면은 axe WCAG 2.2 AA 위반이 0이다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);
  // 재생을 멈추고 후보 패널이 다 그린 뒤 본다(움직이는 화면을 재지 않는다)
  await pause(page);
  await expect(page.getByRole('table', { name: '후보 요약(표로 보기)' })).toBeVisible();
  expect(await axeViolations(page), '재생 화면').toEqual([]);

  await choose(page, files.broken);
  await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE })).toHaveText(new RegExp(escape(REASON.magic)));
  await expectNothingDrawn(page);
  expect(await axeViolations(page), '파일 거절 화면').toEqual([]);
});

test('FX-T8 ⑧ 운영 화면의 조사 원천 기준선 표가 같은 파일을 Node에서 낸 1·50·99 백분위와 같다', async ({ page }, testInfo) => {
  const inv = nodeJob({ kind: 'operating', source: 'INVESTIGATION', dir: testInfo.outputPath('investigation'), eventId: EVENT_ID, caseId: CASE_ID, stages: STAGES });
  // 시험 파일을 만든 규칙에서 따로 나오는 값(시험 리뷰 TR3-05): 단계 다섯(정본 §2.1 차례), 단계마다 묶음 밖 여정 128 − 8 = 120개.
  // 백분위도 그 규칙의 걸린 시간을 정본 §2.1의 가장 가까운 순위로 따로 셌다. 화면과 같은 stageBands가 틀리면 여기서 갈린다
  expect(inv.independent.map(([stage]) => stage)).toEqual(STAGES);
  expect(inv.independent.map(([, , , , n]) => n)).toEqual(['120', '120', '120', '120', '120']);
  expect(inv.member0, 'stageBands(…, 0)가 규칙에서 따로 센 기준선과 다르다').toEqual(inv.independent);
  // 묶음 계정 여정의 값과 달라야 member를 바꾼 결함이 드러난다
  expect(inv.member1, '묶음 밖과 묶음 계정 기준선이 같으면 비교가 뜻이 없다').not.toEqual(inv.member0);
  const body = readFileSync(inv.path);
  await page.route('**/v1/ops/fraud-cases/*/replay-export*', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' },
      body,
    }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&case=${CASE_ID}`);
  await expect(page.locator('main#main')).toBeVisible({ timeout: 60_000 });
  const table = page.getByRole('table', { name: '단계별 시간 대 정상 기준선(표로 보기)' });
  await expect.poll(() => cellsOf(table)).toEqual(inv.independent);
});

// ─── 2차(계획 docs/review/plans/F-04-17.md §17.3): 고르기 연결·세 크기·본문 바로가기 대상·렌더 중 갱신 ───
// 정본: docs/features/forensic-replay.md §2.1 '연결의 뜻'·'배치'·집계 정의, §2.3 끌기·누르기·'고른 영역 좌석'·본문 바로가기.
// 기대값은 기존 모듈과 정본의 짧은 식으로 낸다(nodeJob 'linking'). 새 linking.ts를 가져오지 않아 기준 트리에서도 화면 쪽 단언으로 실패한다.

// 정본 §2.1 '배치': 크기 경계는 d5 §3.9 중단점(휴대폰 768 미만, 태블릿 768~1279, 데스크톱 1280 이상). 경계 양쪽을 본다
const DESKTOP_WIDTHS = [1440, 1280];
const TABLET_WIDTHS = [1279, 1024, 768];
const PHONE_WIDTHS = [767, 375];
// 정본 §2.1 '배치' 안내 카드 글(퍼블리싱 보드 SCR-069-m과 같다)
const PHONE_CARD = {
  synthetic: '교차 필터와 봇 후보는 태블릿이나 데스크톱에서 봅니다',
  operating: '교차 필터와 후보 패널은 태블릿이나 데스크톱에서 봅니다',
  note: '휴대폰에서는 좌석 리플레이·타임라인·요약만 보입니다',
};
// 정본 §2.1 후보 패널 산점도 축(가로 10ms~10s 로그, 세로 0~1). 그림 상자 안 1px에서 반대쪽 1px까지 끌면 축 끝 값으로 잘린다(계획 §17.3 ⑰)
const SCATTER_AREA = { x0: 10, x1: 10_000, y0: 0, y1: 1 };
// 작은 합성 파일의 시간창 T−10:00~T+02:00(FX-T8 ⑤가 보는 aria-valuemin·max와 같다, 정본 §4.3 로비 10분 + 시간창 2분)
const B_SMALL = { fromMs: -600_000, toMs: 120_000 };
const RANGE_TEXT = /구간 (T[+−]\d{2,}:\d{2})~(T[+−]\d{2,}:\d{2})$/;

const linkingJob = (testInfo, queries, dir = 'linking') => nodeJob({ kind: 'linking', dir: testInfo.outputPath(dir), small: SMALL, queries });
const digest = (rows) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const rangeSuffix = (from, to) => new RegExp(`· 구간 ${escape(from)}~${escape(to)}$`);

/** 판매 시작 기준 시각 글(T+MM:SS·T−MM:SS, 정본 §2.3)을 ms로 읽는다 */
function offsetMs(text) {
  expect(text).toMatch(/^T[+−]\d{2,}:\d{2}$/);
  const [, sign, minutes, seconds] = /^T([+−])(\d{2,}):(\d{2})$/.exec(text);
  const value = (Number(minutes) * 60 + Number(seconds)) * 1_000;
  return sign === MINUS ? -value : value;
}

/** '재생 위치' 글(aria-valuetext)에서 고른 구간을 읽는다 */
async function readRange(slider) {
  await expect(slider).toHaveAttribute('aria-valuetext', RANGE_TEXT);
  const [, from, to] = RANGE_TEXT.exec(await slider.getAttribute('aria-valuetext'));
  return { from, to, fromMs: offsetMs(from), toMs: offsetMs(to) };
}

/** 끈 값이 기대값에서 1초 안(화소 반올림, 계획 §17.3 ⑯) */
function expectNear(actual, expected, label) {
  expect(Math.abs(actual - expected), `${label}: ${actual}가 ${expected}에서 1초 안이어야 한다`).toBeLessThanOrEqual(1_000);
}

/** 타임라인 숫자 입력(시작·끝)과 [구간 적용] */
async function applyRange(page, from, to) {
  const timeline = page.getByRole('region', { name: '타임라인' });
  await timeline.getByLabel('시작', { exact: true }).fill(from);
  await timeline.getByLabel('끝', { exact: true }).fill(to);
  await timeline.getByRole('button', { name: '구간 적용', exact: true }).click();
}

/** 마우스로 누르고 여러 걸음 움직인 뒤 뗀다 */
async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

/** 테두리 상자의 가로 비율 자리(세로는 가운데) */
const across = (box, ratio) => ({ x: box.x + box.width * ratio, y: box.y + box.height / 2 });

async function boxOf(page, label, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box, `${label}의 상자`).toEqual(expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }));
  return box;
}

/** 산점도 그림 상자 안 왼쪽 위 1px에서 오른쪽 아래 1px까지 끈다(계획 §17.3 ⑰) */
async function dragScatterCorners(page) {
  const box = await boxOf(page, '봇 후보 산점도', page.getByRole('img', { name: /^봇 후보 산점도/ }));
  await drag(page, { x: box.x + 1, y: box.y + 1 }, { x: box.x + box.width - 1, y: box.y + box.height - 1 });
}

/** 좌석 상태 표의 '고른 영역 좌석' 값(천 단위 쉼표를 뺀다). 행이 하나가 아니면 null */
async function highlightedSeats(page) {
  const rows = await page
    .getByRole('table', { name: '좌석 상태 요약(표로 보기)' })
    .getByRole('row')
    .filter({ hasText: '고른 영역 좌석' })
    .evaluateAll((list) => list.map((row) => Array.from(row.cells, (cell) => (cell.textContent ?? '').trim())));
  return rows.length === 1 ? Number(rows[0][rows[0].length - 1].replaceAll(',', '')) : null;
}

/**
 * 이름 있는 영역(region) 전부의 이름과 상자를 한 번에 읽는다. 이름은 aria-labelledby가 가리키는 제목 글(없으면 aria-label)이다.
 * 같은 이름이 하나가 아니거나 크기가 0이면 그 이름은 빠진다. WebKit 운영 화면에서 역할 찾기가 한 번에 약 2초 걸려
 * 이름마다 따로 찾으면 다섯 상자를 한 번 재는 데 기다림 한도(30초)를 넘었다(기준 트리 실행)
 */
async function regionBoxes(page) {
  const list = await page.getByRole('region').evaluateAll((regions) =>
    regions.map((region) => {
      const ids = (region.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const name = (ids.length > 0 ? ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : region.getAttribute('aria-label') ?? '').trim();
      const rect = region.getBoundingClientRect();
      return { name, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }),
  );
  const counts = new Map();
  for (const { name } of list) counts.set(name, (counts.get(name) ?? 0) + 1);
  return new Map(list.filter((box) => counts.get(box.name) === 1 && box.width > 0 && box.height > 0).map((box) => [box.name, box]));
}

/** 위에서 아래로 차례인지(앞 상자 아래 ≤ 다음 상자 위). entries는 [이름, 상자 또는 null]. 어긋난 곳을 글로 돌려준다 */
function stackProblems(entries) {
  const problems = entries.filter(([, box]) => box === null).map(([label]) => `'${label}'이 하나가 아니거나 보이지 않는다`);
  if (problems.length > 0) return problems;
  for (let i = 1; i < entries.length; i += 1) {
    const [aboveLabel, above] = entries[i - 1];
    const [belowLabel, below] = entries[i];
    if (above.y + above.height > below.y + 0.5) problems.push(`'${belowLabel}' 위(${Math.round(below.y)})가 '${aboveLabel}' 아래(${Math.round(above.y + above.height)})보다 위다`);
  }
  return problems;
}

/** 이름 차례대로 쌓였는지 영역 상자를 한 번에 읽어 본다 */
async function regionStackProblems(page, names) {
  const boxes = await regionBoxes(page);
  return stackProblems(names.map((name) => [name, boxes.get(name) ?? null]));
}

/** 데스크톱: 왼쪽(좌석 리플레이·타임라인) 오른쪽 끝 ≤ 오른쪽(교차 필터·요약·후보 패널) 왼쪽 끝 */
async function sideBySideProblems(page, left, right) {
  const boxes = await regionBoxes(page);
  const missing = [...left, ...right].filter((name) => !boxes.has(name)).map((name) => `'${name}'이 하나가 아니거나 보이지 않는다`);
  if (missing.length > 0) return missing;
  const problems = [];
  for (const name of right) {
    for (const leftName of left) {
      const box = boxes.get(name);
      const leftBox = boxes.get(leftName);
      if (box.x + 0.5 < leftBox.x + leftBox.width) problems.push(`'${name}' 왼쪽(${Math.round(box.x)})이 '${leftName}' 오른쪽(${Math.round(leftBox.x + leftBox.width)})보다 왼쪽이다`);
    }
  }
  return problems;
}

async function expectNoHorizontalScroll(page, label) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${label}: 가로 스크롤이 없어야 한다` })
    .toBeLessThanOrEqual(0);
}

test('LCH-220 ⑮ 타임라인 구간을 고르면 교차 필터 요약과 후보 패널이 그 구간으로, 타임라인 막대는 시간창 전체로 다시 그려진다', async ({ page }, testInfo) => {
  // 키보드 구간 T+00:00~T+00:30과 숫자 구간 T+00:30~T+01:30(작은 파일 시간창 T−10:00~T+02:00 안)
  const { small, queries } = linkingJob(testInfo, [{}, { range: { fromMs: 0, toMs: 30_000 } }, { range: { fromMs: 30_000, toMs: 90_000 } }]);
  const [all, byKey, byTyped] = queries;
  // 정본 §2.1 집계 정의: 시간창을 1초 칸으로 = 720칸
  expect(all.timeline.length).toBe(720);
  // 빈 결과가 통과로 새지 않게: 두 구간의 요약·후보 값이 전체 값과 달라야 비교가 뜻이 있다
  for (const [label, q] of [['키보드 구간', byKey], ['숫자 구간', byTyped]]) {
    expect(q.summary, `${label}: 요약이 전체 값과 같다`).not.toEqual(all.summary);
    expect(q.candidate, `${label}: 후보 값이 전체 값과 같다`).not.toEqual(all.candidate);
    // 막대는 자기 구간으로 거르지 않는다(정본 §2.1 연결의 뜻)
    expect(q.timeline).toEqual(all.timeline);
  }
  expect(byKey.summary).not.toEqual(byTyped.summary);

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  const slider = await pause(page);
  const timeline = page.getByRole('region', { name: '타임라인' });
  await timeline.getByText('표로 보기', { exact: true }).click();
  const timelineTable = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매' });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const candidateTable = page.getByRole('table', { name: '후보 요약(표로 보기)' });
  const expectTables = async (q, label) => {
    await expect.poll(() => cellsOf(summaryTable), { message: `${label}: 고른 범위 요약` }).toEqual(q.summary);
    await expect.poll(() => cellsOf(candidateTable), { message: `${label}: 후보 요약` }).toEqual(q.candidate);
    await expect.poll(() => cellsOf(timelineTable), { message: `${label}: 타임라인 막대는 시간창 전체` }).toEqual(all.timeline);
  };
  await expectTables(all, '고르기 전');

  // 키보드(정본 §2.3): End → Shift+← 아홉 번(T+00:30) → [ → Shift+← 세 번(T+00:00) → [
  await slider.focus();
  await page.keyboard.press('End');
  for (let i = 0; i < 9; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('[');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('[');
  await expect(slider).toHaveAttribute('aria-valuetext', 'T+00:00 · 구간 T+00:00~T+00:30');
  await expectTables(byKey, '키보드 구간');
  await page.keyboard.press('Escape');
  await expect(slider).toHaveAttribute('aria-valuetext', 'T+00:00');
  await expectTables(all, 'Esc 뒤');

  // 숫자 입력(정본 §2.3 WCAG 2.5.7)과 타임라인 [고르기 지우기]
  await applyRange(page, 'T+00:30', 'T+01:30');
  await expect(slider).toHaveAttribute('aria-valuetext', 'T+00:00 · 구간 T+00:30~T+01:30');
  await expectTables(byTyped, '숫자 구간');
  await timeline.getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await expect(slider).toHaveAttribute('aria-valuetext', 'T+00:00');
  await expectTables(all, '타임라인 [고르기 지우기] 뒤');
});

test('LCH-220 ⑯ 타임라인을 끌면 구간을 고르고 누르기만 하면 재생 위치를 옮긴다', async ({ page }, testInfo) => {
  const { small } = linkingJob(testInfo, []);
  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  const slider = await pause(page);
  const timeline = page.getByRole('region', { name: '타임라인' });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const candidateTable = page.getByRole('table', { name: '후보 요약(표로 보기)' });
  const box = await boxOf(page, '재생 위치 슬라이더', slider);
  // 상자 안 가로 비율 자리의 시각(ms). 화소 단위로 문턱을 볼 때 쓴다
  const msAt = (x) => B_SMALL.fromMs + ((x - box.x) / box.width) * (B_SMALL.toMs - B_SMALL.fromMs);

  // 25% → 50% 근처(시간창 720,000ms의 T−07:00·T−04:00 근처). 두 끝은 그 시각의 1초 안 나머지가 0.6~0.8초인 정수 화소로 고른다(시험 리뷰 TR4-02).
  // 바르게 맞추면 가장 가까운 초(0에서 먼 쪽)이고, 초로 맞추지 않거나 버리면 '재생 위치' 글(0 쪽으로 자른 초)과 숫자 입력이 0 쪽 초가 되어 둘이 갈린다
  const midSecondX = (ratio) => {
    const from = Math.round(across(box, ratio).x);
    const x = Array.from({ length: 20 }, (_, i) => from + i).find((candidate) => {
      const rest = Math.abs(msAt(candidate)) % 1_000;
      return rest >= 600 && rest <= 800;
    });
    expect(x, `${ratio * 100}% 근처에 초 사이 화소가 없다`).toEqual(expect.any(Number));
    return x;
  };
  const roundSecond = (ms) => Math.round(ms / 1_000) * 1_000;
  const startX = midSecondX(0.25);
  const endX = midSecondX(0.5);
  const y = Math.round(across(box, 0.5).y);
  const nearest = { fromMs: roundSecond(msAt(startX)), toMs: roundSecond(msAt(endX)) };
  const unrounded = { fromMs: msAt(startX), toMs: msAt(endX) };
  // 둘이 갈리는 입력인지 Node에서 먼저 본다: 초로 맞춘 구간과 화소 그대로의 구간은 요약이 다르다
  const [dragged, raw] = linkingJob(testInfo, [{ range: nearest }, { range: unrounded }], 'linking-drag').queries;
  expect(raw.summary, '초로 맞춘 구간과 화소 그대로의 구간의 요약이 같으면 비교가 뜻이 없다').not.toEqual(dragged.summary);

  await drag(page, { x: startX, y }, { x: endX, y });
  const first = await readRange(slider);
  // 정본 §2.3: 두 끝은 초 단위로 맞춘다. 끈 화소의 시각에서 가장 가까운 초다
  expect([first.fromMs, first.toMs], '끈 구간의 두 끝 = 가장 가까운 초').toEqual([nearest.fromMs, nearest.toMs]);
  await expect.poll(() => cellsOf(summaryTable), { message: '끈 구간의 요약 = Node 그 구간 값' }).toEqual(dragged.summary);
  await expect.poll(() => cellsOf(candidateTable), { message: '끈 구간의 후보 요약 = Node 그 구간 값' }).toEqual(dragged.candidate);
  // 끈 구간의 화면 값을 적어 두고 끝에서 같은 초를 숫자로 넣은 구간과 견준다
  const draggedTables = { summary: await cellsOf(summaryTable), candidate: await cellsOf(candidateTable) };

  // 거꾸로 75% → 60%: 작은 끝부터 놓는다
  await drag(page, across(box, 0.75), across(box, 0.6));
  const reversed = await readRange(slider);
  expect(reversed.fromMs, '거꾸로 끈 구간도 시작 < 끝').toBeLessThan(reversed.toMs);
  expectNear(reversed.fromMs, -168_000, '75% → 60% 시작');
  expectNear(reversed.toMs, -60_000, '75% → 60% 끝');

  // 90%에서 상자 오른쪽 밖 50px까지: 시간창 끝 T+02:00에서 자른다
  await drag(page, across(box, 0.9), { x: box.x + box.width + 50, y: box.y + box.height / 2 });
  const clipped = await readRange(slider);
  expect(clipped.to, '시간창 밖으로 끈 끝').toBe('T+02:00');
  expectNear(clipped.fromMs, 48_000, '90% → 밖 시작');

  // 50%를 누르기만(움직임 없음): 재생 위치만 옮긴다. 구간과 일시정지는 그대로다(계획 §17.6 4)
  const before = await slider.getAttribute('aria-valuenow');
  await page.mouse.click(across(box, 0.5).x, across(box, 0.5).y);
  await expect(slider, '누르면 재생 위치가 옮겨진다').not.toHaveAttribute('aria-valuenow', before);
  const now = Number(await slider.getAttribute('aria-valuenow'));
  expectNear(now, -240_000, '50% 누름');
  expect(Number.isInteger(now / 1_000), `재생 위치 ${now}는 초 단위여야 한다`).toBe(true);
  await expect(slider).toHaveAttribute('aria-valuetext', rangeSuffix(clipped.from, clipped.to));
  await expect(timeline.getByRole('button', { name: '재생', exact: true }), '누르기는 일시정지를 풀지 않는다').toBeVisible();

  // 정본 §2.3 '움직임 4px 안쪽은 누름' 문턱의 양쪽(시험 리뷰 TR4-04). 화소 환산 오차가 없게 정수 좌표에서 마우스 좌표 그대로 3px·5px 움직인다
  const press = { x: Math.round(across(box, 0.6).x), y: Math.round(across(box, 0.6).y) };
  const beforeShort = await slider.getAttribute('aria-valuenow');
  await drag(page, press, { x: press.x + 3, y: press.y });
  await expect(slider, '3px 움직임은 누름: 재생 위치가 옮겨진다').not.toHaveAttribute('aria-valuenow', beforeShort);
  const shortMove = Number(await slider.getAttribute('aria-valuenow'));
  // 누른 자리와 뗀 자리 가운데 어느 쪽 시각이든 1초 안(정본은 '그 시각'만 정한다)
  expect(Math.min(Math.abs(shortMove - msAt(press.x)), Math.abs(shortMove - msAt(press.x + 3))), `3px: 재생 위치 ${shortMove}`).toBeLessThanOrEqual(1_000);
  await expect(slider, '3px 움직임은 구간을 바꾸지 않는다').toHaveAttribute('aria-valuetext', rangeSuffix(clipped.from, clipped.to));
  const start = { x: Math.round(across(box, 0.7).x), y: Math.round(across(box, 0.7).y) };
  await drag(page, start, { x: start.x + 5, y: start.y });
  await expect(slider, '5px 움직임은 끌기: 구간이 바뀐다').not.toHaveAttribute('aria-valuetext', rangeSuffix(clipped.from, clipped.to));
  const fiveRange = await readRange(slider);
  expectNear(fiveRange.fromMs, msAt(start.x), '5px 끌기 시작');
  expectNear(fiveRange.toMs, msAt(start.x + 5), '5px 끌기 끝');

  // 끌어서 고른 구간 = 같은 초를 숫자로 넣은 구간(정본 §2.3): 글과 요약·후보 요약 표가 끌었을 때와 같다(시험 리뷰 TR4-02)
  await applyRange(page, first.from, first.to);
  await expect(slider).toHaveAttribute('aria-valuetext', rangeSuffix(first.from, first.to));
  await expect.poll(() => cellsOf(summaryTable), { message: '숫자로 넣은 구간의 요약 = 끌었을 때의 요약' }).toEqual(draggedTables.summary);
  await expect.poll(() => cellsOf(candidateTable), { message: '숫자로 넣은 구간의 후보 요약 = 끌었을 때의 후보 요약' }).toEqual(draggedTables.candidate);
});

test('LCH-220 ⑰ 산점도 영역을 고르면 좌석맵 점등·요약·타임라인이 고른 세션으로 다시 그려지고 구간·필터를 바꾸면 같은 영역을 새 조건으로 다시 센다', async ({ page }, testInfo) => {
  // 구간 T+00:00~T+00:30에서 고른 세션 S2가 S1과 다르고 비지 않는다(계획 §17.3 ⑰, '### 시험 이의')
  const range = { fromMs: 0, toMs: 30_000 };
  const { small, queries } = linkingJob(testInfo, [
    {},
    { area: SCATTER_AREA },
    { area: SCATTER_AREA, range },
    { area: SCATTER_AREA, range, filter: { sections: [1] } },
    { range, filter: { sections: [1] } },
  ]);
  const [all, s1, s2, s3, cleared] = queries;
  // 빈 결과가 통과로 새지 않게: 전체·S1·S2·S3(·지운 뒤)의 값이 서로 달라야 다시 셌는지 가를 수 있다
  for (const [label, q] of [['S1', s1], ['S2', s2], ['S3', s3]]) {
    expect(q.sessions.length, `${label}: 고른 세션이 비었다`).toBeGreaterThan(0);
    expect(q.seats, `${label}: 점등 좌석이 0이다`).toBeGreaterThan(0);
  }
  const named = [['전체', all], ['S1', s1], ['S2', s2], ['S3', s3], ['지운 뒤', cleared]];
  for (let i = 0; i < named.length; i += 1) {
    for (let j = i + 1; j < named.length; j += 1) {
      const [a, qa] = named[i];
      const [b, qb] = named[j];
      expect(qa.summary, `${a}·${b} 요약이 같다`).not.toEqual(qb.summary);
      expect(qa.timeline, `${a}·${b} 타임라인이 같다`).not.toEqual(qb.timeline);
      if (qa.sessions !== null && qb.sessions !== null) {
        expect(qa.sessions, `${a}·${b} 고른 세션이 같다`).not.toEqual(qb.sessions);
        expect(qa.seats, `${a}·${b} 점등 좌석 수가 같다`).not.toBe(qb.seats);
      }
    }
  }

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  const slider = await pause(page);
  await page.getByRole('region', { name: '타임라인' }).getByText('표로 보기', { exact: true }).click();
  // 크기를 바꾼 뒤 타임라인이 다시 그려지면 [표로 보기]가 닫힐 수 있어, 닫혀 있어도 표 값을 읽는다(includeHidden)
  const timelineTable = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매', includeHidden: true });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const candidateTable = page.getByRole('table', { name: '후보 요약(표로 보기)' });
  // 정본 §2.3: 좌석맵 [표로 보기]에 지금 점등한 좌석 수('고른 영역 좌석')를 둔다(D9)
  const highlightRow = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' }).getByRole('row').filter({ hasText: '고른 영역 좌석' });
  await expect(highlightRow, "좌석 상태 표에 '고른 영역 좌석' 행이 없다(D9)").toHaveCount(1);
  await expect.poll(() => highlightedSeats(page), { message: '고르기 전 점등 좌석' }).toBe(0);

  // 다섯 값: 점등 좌석 수, 후보 요약(고른 세션·정밀도·재현율 포함), 고른 범위 요약, 타임라인 표(720행, 지문으로 견준다)
  const linked = async () => ({
    seats: await highlightedSeats(page),
    candidate: await cellsOf(candidateTable),
    summary: await cellsOf(summaryTable),
    timeline: digest(await cellsOf(timelineTable)),
  });
  const expected = (q) => ({ seats: q.seats, candidate: q.candidate, summary: q.summary, timeline: digest(q.timeline) });
  // 단계마다 다섯 값을 묶어 soft로 본다. 한 단계가 틀려도 다음 단계(조건 바꿈)까지 가서 D9(점등이 옛 값)·D10(요약·막대가 세션을 안 받음)을 한 번에 보인다
  const soft = expect.configure({ soft: true });

  await dragScatterCorners(page);
  await soft.poll(linked, { message: 'S1: 영역을 고르면 점등·요약·타임라인이 고른 세션으로' }).toEqual(expected(s1));

  await applyRange(page, 'T+00:00', 'T+00:30');
  await expect(slider).toHaveAttribute('aria-valuetext', rangeSuffix('T+00:00', 'T+00:30'));
  await soft.poll(linked, { message: 'S2: 구간을 바꾸면 같은 영역을 새 조건으로 다시 센다' }).toEqual(expected(s2));

  await page.getByRole('checkbox', { name: '구역 1', exact: true }).check();
  await soft.poll(linked, { message: "S3: '구역 1'을 고르면 같은 영역을 새 조건으로 다시 센다" }).toEqual(expected(s3));

  await page.getByRole('region', { name: '봇 후보' }).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await soft.poll(linked, { message: '후보 [고르기 지우기] 뒤: 점등 0, 요약은 구간·구역 조건만' }).toEqual(expected(cleared));

  // 정본 §2.1 '크기가 바뀌어도': 후보 패널이 없는 크기(휴대폰)로 바뀌면 후보 고르기와 그 점등을 지운다(시험 리뷰 TR4-01).
  // 같은 영역을 다시 고른 채 375로 바꾸면 점등 0, 요약은 구간·구역 조건만, 막대는 세션 조건 없이 구역 조건만이다. 1440으로 돌아와도 고르기는 지워져 있다
  await dragScatterCorners(page);
  await soft.poll(linked, { message: 'S3 다시: 같은 영역을 다시 고른다' }).toEqual(expected(s3));
  await page.setViewportSize(PHONE);
  await expect(page.getByText(PHONE_CARD.synthetic, { exact: true }), '375: 휴대폰 배치(안내 카드)').toBeVisible();
  const phoneLinked = async () => ({
    seats: await highlightedSeats(page),
    summary: await cellsOf(summaryTable),
    timeline: digest(await cellsOf(timelineTable)),
  });
  await soft
    .poll(phoneLinked, { message: '375: 후보 고르기와 점등을 지운다(요약 = 구간·구역 조건만, 막대 = 세션 조건 없음)' })
    .toEqual({ seats: 0, summary: cleared.summary, timeline: digest(cleared.timeline) });
  await page.setViewportSize(DESKTOP);
  // 돌아온 후보 패널은 고르기가 없다: 후보 요약에 고른 세션·정밀도·재현율 줄이 없고([고르기 지우기] 뒤와 같다) 점등은 0이다
  await soft.poll(linked, { message: '1440으로 돌아와도 후보 고르기가 지워져 있다' }).toEqual(expected(cleared));
});

test('LCH-220 ⑱ 시험·시연 빌드의 불러온 재생 화면은 데스크톱 나란히·태블릿 쌓기·휴대폰 안내 카드로 그리고 크기 경계는 768·1280이다', async ({ page }, testInfo) => {
  const { small, queries } = linkingJob(testInfo, [{}, { range: { fromMs: 0, toMs: 30_000 } }]);
  const [all, ranged] = queries;
  expect(ranged.summary, '구간 요약이 전체 값과 같으면 조건이 남는지 가를 수 없다').not.toEqual(all.summary);

  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  await applyRange(page, 'T+00:00', 'T+00:30');
  const kept = rangeSuffix('T+00:00', 'T+00:30');
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });

  const steps = [
    ...DESKTOP_WIDTHS.map((width) => ({ width, height: 900, layout: 'desktop' })),
    ...TABLET_WIDTHS.map((width) => ({ width, height: 900, layout: 'tablet' })),
    ...PHONE_WIDTHS.map((width) => ({ width, height: 812, layout: 'phone' })),
    // 휴대폰에서 데스크톱으로 돌아와도 조건이 남는다
    { width: 1440, height: 900, layout: 'desktop' },
  ];
  for (const size of steps) {
    const label = `${size.width}px(${size.layout})`;
    // 크기는 setViewportSize로만 바꾼다(다시 읽지 않는다)
    await page.setViewportSize({ width: size.width, height: size.height });
    if (size.layout === 'desktop') {
      await expect
        .poll(() => sideBySideProblems(page, ['좌석 리플레이', '타임라인'], ['교차 필터', '고른 범위 요약', '봇 후보']), { message: `${label}: 오른쪽 패널이 나란히` })
        .toEqual([]);
    } else if (size.layout === 'tablet') {
      await expect
        .poll(() => regionStackProblems(page, ['좌석 리플레이', '타임라인', '교차 필터', '고른 범위 요약', '봇 후보']), { message: `${label}: 한 줄로 쌓기` })
        .toEqual([]);
      const widths = async () => {
        const boxes = await regionBoxes(page);
        const filters = boxes.get('교차 필터');
        const seats = boxes.get('좌석 리플레이');
        return filters === undefined || seats === undefined ? null : Math.abs(filters.width - seats.width);
      };
      await expect.poll(widths, { message: `${label}: 교차 필터 너비가 좌석 리플레이 너비와 2px 안` }).toBeLessThanOrEqual(2);
    } else {
      await expect(page.getByText(PHONE_CARD.synthetic, { exact: true }), `${label}: 안내 카드`).toBeVisible();
      await expect(page.getByText(PHONE_CARD.note, { exact: true }), `${label}: 안내 카드 둘째 줄`).toBeVisible();
      for (const name of ['교차 필터', '봇 후보']) {
        await expect(page.getByRole('heading', { name, exact: true }), `${label}: '${name}'를 그리지 않는다`).toHaveCount(0);
      }
      const card = page.getByText(PHONE_CARD.synthetic, { exact: true });
      await expect
        .poll(
          async () => {
            const boxes = await regionBoxes(page);
            const cardBox = (await card.count()) === 1 ? await card.boundingBox() : null;
            return stackProblems([...['좌석 리플레이', '고른 범위 요약', '타임라인'].map((name) => [name, boxes.get(name) ?? null]), ['안내 카드', cardBox]]);
          },
          { message: `${label}: 좌석 리플레이 → 고른 범위 요약 → 타임라인 → 안내 카드` },
        )
        .toEqual([]);
    }
    await expect(page.getByRole('slider', { name: '재생 위치' }), `${label}: 구간이 남는다`).toHaveAttribute('aria-valuetext', kept);
    await expect.poll(() => cellsOf(summaryTable), { message: `${label}: 요약 = 그 구간 값` }).toEqual(ranged.summary);
    await expectNoHorizontalScroll(page, label);
  }
});

test('LCH-220 ⑲ 운영 빌드 재생 화면도 태블릿은 쌓고 휴대폰은 교차 필터·후보 패널 대신 안내 카드를 둔다', async ({ page }, testInfo) => {
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES });
  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' }, body }),
  );
  await page.setViewportSize(TABLET);
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  const slider = page.locator('main#main').getByRole('slider', { name: '재생 위치' });
  await expect(slider).toBeVisible({ timeout: 60_000 });
  // 움직이는 화면을 재지 않게 멈추고 잰다
  await pause(page);
  await expect
    .poll(() => regionStackProblems(page, ['좌석 리플레이', '타임라인', '교차 필터', '고른 범위 요약', '후보 분포']), { message: '1024px: 한 줄로 쌓기' })
    .toEqual([]);
  await expectNoHorizontalScroll(page, '1024px');

  await applyRange(page, `T${MINUS}05:00`, `T${MINUS}04:00`);
  const kept = rangeSuffix(`T${MINUS}05:00`, `T${MINUS}04:00`);
  await expect(slider).toHaveAttribute('aria-valuetext', kept);

  await page.setViewportSize(PHONE);
  await expect(page.getByText(PHONE_CARD.operating, { exact: true }), '375px: 안내 카드').toBeVisible();
  await expect(page.getByText(PHONE_CARD.note, { exact: true }), '375px: 안내 카드 둘째 줄').toBeVisible();
  for (const name of ['교차 필터', '후보 분포']) {
    await expect(page.getByRole('heading', { name, exact: true }), `375px: '${name}'를 그리지 않는다`).toHaveCount(0);
  }
  await expect(slider, '375px: 구간이 남는다').toHaveAttribute('aria-valuetext', kept);
  await expectNoHorizontalScroll(page, '375px');
});

/** LCH-220 ⑳: 재생 화면 하나를 끝까지 써 본다(재생·키보드·숫자 구간·끌기·교차 필터·후보 고르기·지우기·크기 바꿈) */
async function exerciseReplay(page, { endMs, candidateTitle, pickCandidate }) {
  const slider = page.getByRole('slider', { name: '재생 위치' });
  const timeline = page.getByRole('region', { name: '타임라인' });
  await slider.focus();
  await page.keyboard.press('Space');
  await expect(timeline.getByRole('button', { name: '재생', exact: true })).toBeVisible();
  await page.keyboard.press('Home');
  await timeline.getByRole('button', { name: '×60', exact: true }).click();
  await slider.focus();
  await page.keyboard.press('Space');
  await expect(timeline.getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
  // 끝까지 재생하면 멈춘다(정본 §2.2 일시정지). ×60이면 시간창 12분은 12초, 20분은 20초 걸린다
  await expect(timeline.getByRole('button', { name: '재생', exact: true }), '끝까지 재생하면 재생 단추로 돌아온다').toBeVisible({ timeout: 90_000 });
  await expect(slider).toHaveAttribute('aria-valuenow', String(endMs));
  // 키보드 구간
  await slider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('[');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('[');
  await expect(slider).toHaveAttribute('aria-valuetext', RANGE_TEXT);
  // 숫자 구간
  await applyRange(page, `T${MINUS}05:00`, `T${MINUS}04:00`);
  await expect(slider).toHaveAttribute('aria-valuetext', rangeSuffix(`T${MINUS}05:00`, `T${MINUS}04:00`));
  // 타임라인 끌기(구간이 생기는지는 ⑯이 본다)
  const box = await boxOf(page, '재생 위치 슬라이더', slider);
  await drag(page, across(box, 0.25), across(box, 0.5));
  // 교차 필터와 후보 고르기·지우기
  await page.getByRole('checkbox', { name: '구역 1', exact: true }).check();
  await expect(page.getByRole('checkbox', { name: '구역 1', exact: true })).toBeChecked();
  await pickCandidate();
  await page.getByRole('region', { name: candidateTitle }).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  // 크기 바꿈(태블릿 → 휴대폰 → 데스크톱). 배치가 맞는지는 ⑱·⑲가 보므로 여기서는 재생 화면이 붙어 있는지만 기다린다
  for (const viewport of [TABLET, PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('slider', { name: '재생 위치' }), `${viewport.width}px: 재생 화면`).toHaveCount(1);
  }
}

// 시험·시연과 운영 두 화면을 한 시험에 두면 WebKit에서 시험 한도(300초)를 넘어(기준 트리 실행) 화면마다 나눈다. 이름은 같은 ⑳이다
test('LCH-220 ⑳ 재생 화면을 쓰는 동안 React 렌더 중 상태 갱신 경고가 없다(시험·시연 불러온 파일)', async ({ page, renderWarnings }, testInfo) => {
  const { small } = linkingJob(testInfo, []);
  // 작은 파일(시간창 T−10:00~T+02:00), 후보 고르기는 산점도 끌기
  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await exerciseReplay(page, { endMs: 120_000, candidateTitle: '봇 후보', pickCandidate: () => dragScatterCorners(page) });
  // 모은 경고(자동 지킴과 같은 모음)
  expect(renderWarnings, 'React 렌더 중 상태 갱신 경고(W1)').toEqual([]);
});

test('LCH-220 ⑳ 재생 화면을 쓰는 동안 React 렌더 중 상태 갱신 경고가 없다(운영 연구 원천)', async ({ page, renderWarnings }, testInfo) => {
  // 연구 원천(시간창 T−10:00~T+10:00)은 분포 칸이 비지 않게 첫 홀드 값을 싣는다(firstHold). 후보 고르기는 분포 칸 누름
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES, firstHold: true });
  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' }, body }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  await expect(page.locator('main#main').getByRole('slider', { name: '재생 위치' })).toBeVisible({ timeout: 60_000 });
  await exerciseReplay(page, {
    endMs: 600_000,
    candidateTitle: '후보 분포',
    pickCandidate: async () => {
      const plot = page.getByRole('img', { name: /^입장 확정에서 첫 홀드 시도까지의 분포/ });
      const box = await boxOf(page, '후보 분포 그림', plot);
      // 3~10초 쪽 칸(가로 92%, 5.6~7.5초 칸)을 누른다. 그때 조건(끈 구간 T−05:00~T+00:00·구역 1)에서도 그 칸에 세션이 있게 파일을 만들었다
      await plot.click({ position: { x: box.width * 0.92, y: box.height / 2 } });
      // 칸 누름이 실제로 세션을 골라 점등까지 갔는지 본다(시험 리뷰 TR4-05). 그래야 분포 → 점등·세션 조건 효과가 경고 지킴 아래에서 지나간다
      await expect.poll(() => highlightedSeats(page), { message: '분포 칸을 누르면 고른 영역 좌석이 0보다 크다' }).toBeGreaterThan(0);
    },
  });
  expect(renderWarnings, 'React 렌더 중 상태 갱신 경고(W1)').toEqual([]);
});

/** 본문 바로가기가 갈 본문이 하나이고 거절 띠가 그 안에 있다(정본 §2.3, WCAG 2.4.1) */
async function expectSkipTarget(page, label) {
  await expect(page.getByRole('alert').filter({ hasText: REJECT_TITLE }), `${label}: 띠`).toBeVisible();
  await expect(page.getByRole('main'), `${label}: 본문(main)이 하나`).toHaveCount(1);
  await expect(page.locator('main#main'), `${label}: 바로가기 대상 main#main이 하나`).toHaveCount(1);
  await expect(page.locator('main#main').getByRole('alert').filter({ hasText: REJECT_TITLE }), `${label}: 띠가 본문 안`).toHaveCount(1);
  const skip = page.getByRole('link', { name: '본문 바로가기', exact: true });
  await expect(skip, `${label}: 본문 바로가기 링크가 하나`).toHaveCount(1);
  await expect(skip).toHaveAttribute('href', '#main');
  // 키보드로 따라가면 주소가 #main으로 끝나고 띠는 남는다(검색 값이 바뀌지 않는다, 계획 §17.6 10)
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page, `${label}: 바로가기를 따라간 주소`).toHaveURL(/#main$/);
  await expect(page.locator('main#main').getByRole('alert').filter({ hasText: REJECT_TITLE }), `${label}: 바로가기 뒤에도 띠가 남는다`).toHaveCount(1);
  expect(await axeViolations(page), `${label}: axe`).toEqual([]);
}

test('FX-T8 ⑩ 정적 보드와 불러온 파일의 파일 거절 화면에 본문 바로가기가 갈 본문이 하나 있다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  // 불러온 파일의 거절 화면(지금도 띠가 본문 안이다, 계획 §17.2 D12)을 먼저 본다
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await choose(page, files.broken);
  await expectSkipTarget(page, '데스크톱 불러온 파일 거절');

  // 정적 보드의 '파일 거절'(휴대폰은 조사·연구 원천에만 있다, LCH-220 ⑩과 같은 경우)
  const cases = [
    { label: '데스크톱 합성', viewport: DESKTOP, query: { state: '파일 거절' } },
    { label: '태블릿 합성', viewport: TABLET, query: { state: '파일 거절' } },
    { label: '휴대폰 조사', viewport: PHONE, query: { state: '파일 거절', source: '조사' } },
    { label: '데스크톱 연구', viewport: DESKTOP, query: { state: '파일 거절', source: '연구' } },
  ];
  for (const c of cases) {
    await page.setViewportSize(c.viewport);
    await page.goto(at(c.query));
    await expectSkipTarget(page, c.label);
  }
});

test('FX-T8 ⑪ 태블릿·휴대폰 배치의 불러온 재생 화면은 axe WCAG 2.2 AA 위반이 0이다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);
  await pause(page);

  // 태블릿: 그 배치가 그려진 것(봇 후보 제목·후보 요약 표)을 먼저 확인한다
  await page.setViewportSize(TABLET);
  await expect(page.getByRole('heading', { name: '봇 후보', exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: '후보 요약(표로 보기)' })).toBeVisible();
  expect(await axeViolations(page), '태블릿 재생 화면').toEqual([]);

  // 휴대폰: 안내 카드가 그려진 것을 먼저 확인한다
  await page.setViewportSize(PHONE);
  await expect(page.getByText(PHONE_CARD.synthetic, { exact: true })).toBeVisible();
  await expect(page.getByText(PHONE_CARD.note, { exact: true })).toBeVisible();
  expect(await axeViolations(page), '휴대폰 재생 화면').toEqual([]);
});

// ─── 3차-가(계획 docs/review/plans/F-04-17.md §18.3·§18.11): 좌석맵 replay 변형의 구역 상자·흐림·확대·축소·세 크기 ───
// 정본: docs/features/forensic-replay.md §2.1 '연결의 뜻'·'좌석맵 replay 변형', §2.3 좌석맵 표·단일 포인터 길·키보드, docs/frontend.md §5.2 '두 단계 그리기'.
// 기대값은 nodeJob 'seatmap'(기존 모듈로 좌석마다 첫 사건의 구역과 조건별 요약·막대·후보 표)과 계획 §18.4 격자·카메라 식을 이 파일 안에 따로 적은 셈으로 낸다.
// 새 seat-view.ts를 가져오지 않아 기준 트리에서도 화면 쪽 단언으로 실패한다. 레이어([상태][경합][이탈])는 3차-나 몫이라 여기서 보지 않는다.
// 그림 좌표는 그림 크기 880×520 기준이고(계획 §18.4: 기기 화소 배율로 늘리지 않는다), 화면 좌표는 캔버스 테두리 상자 비율로 바꾼다.
// 화소는 멈춘 화면에서 같은 자리를 앞뒤로 견준다(엔진마다 다른 앤티에일리어싱에 기대지 않는다, 계획 §18.6 위험 2).

const MAP = { width: 880, height: 520 };
// 좌석맵 바탕색(지금 그림의 바탕 #171a21). 흐린 좌석도 바탕과 같아지지 않는다(계획 §18.4 그리기 차례 (3))
const MAP_BACKGROUND = [0x17, 0x1a, 0x21, 255];
// 정본 docs/frontend.md §5.2: [+]·[−] 1.5배, 가장 크게 확대한 좌석 64px. 정본 §2.1: 화살표는 보이는 폭·높이의 10% [가정]
const ZOOM = 1.5;
const MAX_SEAT_PX = 64;
const PAN_RATIO = 0.1;
const FIT_VIEW = Object.freeze({ scale: 1, tx: 0, ty: 0 });
// 작은 파일의 격자 행 8~9·열 0~10을 덮는 상자(칸 가운데에서 ¼칸 이상 떨어진 그림 좌표, 계획 §18.3 ㉗)
const ROWS_8_9 = Object.freeze({ x0: 45, y0: 175, x1: 265, y1: 215 });

const seatmapJob = (testInfo, queries, dir = 'seatmap') => nodeJob({ kind: 'seatmap', dir: testInfo.outputPath(dir), small: SMALL, queries });

/** 계획 §18.4 좌석 번호 격자: 열 = ⌈√(좌석 수 × 1.6)⌉, 행 = ⌈좌석 수 ÷ 열⌉, 칸 = min(⌊폭 ÷ 열⌋, ⌊높이 ÷ 행⌋), 시작은 남는 폭·높이의 반 */
function seatGridOf(seatCount) {
  const columns = Math.ceil(Math.sqrt(seatCount * 1.6));
  const rows = Math.ceil(seatCount / columns);
  const cell = Math.max(1, Math.min(Math.floor(MAP.width / columns), Math.floor(MAP.height / rows)));
  return { seatCount, columns, rows, cell, originX: (MAP.width - columns * cell) / 2, originY: (MAP.height - rows * cell) / 2 };
}

/** 배치 밖 빈 곳이 보이지 않게 한 축의 이동을 묶는다. 내용이 그림보다 작거나 같으면 가운데에 둔다(정본 docs/frontend.md §5.2) */
function boundAxis(scale, shift, origin, length, view) {
  if (length * scale <= view) return view / 2 - (origin + length / 2) * scale;
  return Math.min(-origin * scale, Math.max(view - (origin + length) * scale, shift));
}

const boundView = (grid, { scale, tx, ty }) => ({
  scale,
  tx: boundAxis(scale, tx, grid.originX, grid.columns * grid.cell, MAP.width),
  ty: boundAxis(scale, ty, grid.originY, grid.rows * grid.cell, MAP.height),
});

/** 화면 점 = 그림 점 × 배율 + 이동. 기준점 아래 그림 점을 그대로 두고 배율을 [1, 64 ÷ 칸]으로 자른다 */
function zoomAt(grid, view, factor, x, y) {
  const scale = Math.min(Math.max(1, MAX_SEAT_PX / grid.cell), Math.max(1, view.scale * factor));
  return boundView(grid, { scale, tx: x - ((x - view.tx) / view.scale) * scale, ty: y - ((y - view.ty) / view.scale) * scale });
}

const panBy = (grid, view, dx, dy) => boundView(grid, { scale: view.scale, tx: view.tx + dx, ty: view.ty + dy });

/** 누른 화면 점 아래 그림 점을 그림 가운데로 옮긴다 */
function centerAt(grid, view, x, y) {
  return boundView(grid, {
    scale: view.scale,
    tx: MAP.width / 2 - ((x - view.tx) / view.scale) * view.scale,
    ty: MAP.height / 2 - ((y - view.ty) / view.scale) * view.scale,
  });
}

const seatCenter = (grid, seat) => ({
  x: grid.originX + ((seat % grid.columns) + 0.5) * grid.cell,
  y: grid.originY + (Math.floor(seat / grid.columns) + 0.5) * grid.cell,
});

/** 화면 점 아래의 좌석 번호 */
function seatAt(grid, view, point) {
  const column = Math.floor(((point.x - view.tx) / view.scale - grid.originX) / grid.cell);
  const row = Math.floor(((point.y - view.ty) / view.scale - grid.originY) / grid.cell);
  return row * grid.columns + column;
}

/** 정본 §2.1 구역 상자: 칸 가운데가 상자 안(시작 이상·끝 미만)인 좌석들의 구역(−1 빼고) 오름차순. 하나도 없으면 null(조건을 바꾸지 않는다) */
function boxSections(grid, view, box, sections) {
  const x0 = (Math.min(box.x0, box.x1) - view.tx) / view.scale;
  const x1 = (Math.max(box.x0, box.x1) - view.tx) / view.scale;
  const y0 = (Math.min(box.y0, box.y1) - view.ty) / view.scale;
  const y1 = (Math.max(box.y0, box.y1) - view.ty) / view.scale;
  const found = new Set();
  for (let seat = 0; seat < grid.seatCount; seat += 1) {
    const { x, y } = seatCenter(grid, seat);
    if (x >= x0 && x < x1 && y >= y0 && y < y1 && sections[seat] >= 0) found.add(sections[seat]);
  }
  return found.size === 0 ? null : [...found].sort((a, b) => a - b);
}

/** 정본 §2.1 흐림: 구역 조건 밖 좌석(구역 없는 좌석 포함) 수 = 표 바닥 '구역 조건 밖 좌석' */
const outsideOf = (sections, condition) => sections.filter((section) => !condition.includes(section)).length;

const seatRegion = (page) => page.getByRole('region', { name: '좌석 리플레이' });
const seatCanvas = (page) => seatRegion(page).getByRole('img', { name: /^좌석 리플레이/ });
// 좌석맵 머리의 구역 조건 글(계획 §18.4 '구역 조건: 구역 0, 구역 1'). 표 바닥 '구역 조건 밖 좌석'과 가르려고 쌍점까지 본다
const conditionText = (page) => seatRegion(page).getByText(/^구역 조건:/);
const nextFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

const canvasBox = (page) => boxOf(page, '좌석맵 그림', seatCanvas(page));
const toPage = (box, point) => ({ x: Math.round(box.x + (point.x * box.width) / MAP.width), y: Math.round(box.y + (point.y * box.height) / MAP.height) });

/** 그림 좌표로 좌석맵을 끈다(누름·여러 걸음 움직임·뗌) */
async function dragMap(page, from, to) {
  const box = await canvasBox(page);
  await drag(page, toPage(box, from), toPage(box, to));
}

/** 그림 좌표 한 점을 누르기만 한다(움직임 0) */
async function pressMap(page, point) {
  const at = toPage(await canvasBox(page), point);
  await page.mouse.click(at.x, at.y);
}

/** 그림 좌표 한 점의 화소(RGBA) */
async function pixelAt(page, point) {
  return seatCanvas(page).evaluate(
    (canvas, { x, y, width, height }) => Array.from(canvas.getContext('2d').getImageData(Math.floor((x * canvas.width) / width), Math.floor((y * canvas.height) / height), 1, 1).data),
    { x: point.x, y: point.y, ...MAP },
  );
}

/** 교차 필터 '구역' 묶음에서 체크된 구역 번호(오름차순) */
async function checkedSections(page) {
  return page
    .getByRole('region', { name: '교차 필터' })
    .getByRole('group', { name: '구역', exact: true })
    .getByRole('checkbox')
    .evaluateAll((boxes) =>
      boxes
        .filter((box) => box.checked)
        .map((box) => Number(/구역 (\d+)/.exec(box.labels?.[0]?.textContent ?? '')?.[1] ?? Number.NaN))
        .sort((a, b) => a - b),
    );
}

/**
 * 좌석맵 표의 줄 값(천 단위 쉼표를 뺀다). 그 이름의 줄이 하나가 아니면 null.
 * 좌석맵 표는 고른 레이어의 표 하나다([상태] '좌석 상태 요약', [경합] '경합 수별 좌석 수', [이탈] '이탈 비율별 좌석 수', 계획 §18.4).
 * 3차-나에서 세 이름을 받게 넓혔다. [상태]만 있는 화면에서는 3차-가와 같은 표를 읽는다('### 시험 이의' 3차-나 2)
 */
async function seatTableValue(page, label) {
  const rows = await page
    .getByRole('table', { name: /^(좌석 상태 요약|경합 수별 좌석 수|이탈 비율별 좌석 수)\(표로 보기\)$/ })
    .getByRole('row')
    .filter({ hasText: label })
    .evaluateAll((list) => list.map((row) => Array.from(row.cells, (cell) => (cell.textContent ?? '').trim())));
  return rows.length === 1 ? Number(rows[0][rows[0].length - 1].replaceAll(',', '')) : null;
}

const mapButton = (page, name) => seatRegion(page).getByRole('button', { name, exact: true });

/** 좌석맵 머리 조작이 좌석 리플레이 영역 안에 보이고 24×24 이상이다(WCAG 2.5.8) */
async function expectMapControls(page, label) {
  const region = seatRegion(page);
  await expect(region, `${label}: 좌석 리플레이`).toBeVisible();
  for (const name of ['확대', '축소', '전체 보기']) await expect(mapButton(page, name), `${label}: '${name}' 단추`).toBeVisible();
  const area = await region.boundingBox();
  for (const name of ['확대', '축소', '전체 보기']) {
    const box = await mapButton(page, name).boundingBox();
    expect(box, `${label}: '${name}' 상자`).toEqual(expect.objectContaining({ width: expect.any(Number) }));
    expect(box.width, `${label}: '${name}' 너비`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${label}: '${name}' 높이`).toBeGreaterThanOrEqual(24);
    const inside = box.x >= area.x - 0.5 && box.y >= area.y - 0.5 && box.x + box.width <= area.x + area.width + 0.5 && box.y + box.height <= area.y + area.height + 0.5;
    expect(inside, `${label}: '${name}'이 좌석 리플레이 영역 안이다`).toBe(true);
  }
}

test('LCH-220 ㉗ 좌석맵을 끌어 구역 상자를 고르면 교차 필터 구역·요약·타임라인 막대·후보 패널이 그 구역 조건으로 다시 그려지고 조건 밖 좌석은 흐려진다', async ({ page }, testInfo) => {
  const { small, sections, seatCount, queries } = seatmapJob(testInfo, [{}, { sections: [0, 1] }, { sections: [2] }]);
  const [all, picked, third] = queries;
  const grid = seatGridOf(seatCount);
  // Node: 상자 안 좌석(320~330·360~370)의 첫 사건 구역 = [0, 1], 그 밖 좌석 333, '구역 2'만이면 667(계획 §18.3 ㉗)
  const S = boxSections(grid, FIT_VIEW, ROWS_8_9, sections);
  expect(S).toEqual([0, 1]);
  expect(outsideOf(sections, S)).toBe(333);
  expect(outsideOf(sections, [2])).toBe(667);
  // 빈 결과가 통과로 새지 않게: 조건이 요약·막대·후보 표를 바꿔야 비교가 뜻이 있다
  expect(picked.summary, '구역 [0, 1] 요약이 조건 없는 값과 같다').not.toEqual(all.summary);
  expect(picked.timeline, '구역 [0, 1] 막대가 조건 없는 값과 같다').not.toEqual(all.timeline);
  expect(picked.candidate, '구역 [0, 1] 후보 표가 조건 없는 값과 같다').not.toEqual(all.candidate);
  expect(third.summary).not.toEqual(picked.summary);
  // 화소 자리: 좌석 900(구역 2, 그림 (450, 460))과 좌석 5(구역 0, 그림 (150, 20))의 칸 가운데
  const far = seatCenter(grid, 900);
  const kept = seatCenter(grid, 5);
  expect([far, kept]).toEqual([{ x: 450, y: 460 }, { x: 150, y: 20 }]);
  expect([sections[900], sections[5]]).toEqual([2, 0]);

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  await page.getByRole('region', { name: '타임라인' }).getByText('표로 보기', { exact: true }).click();
  const timelineTable = page.getByRole('table', { name: '초당 대기열 진입·홀드 시도·경합·판매' });
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const candidateTable = page.getByRole('table', { name: '후보 요약(표로 보기)' });
  const seatTable = page.getByRole('table', { name: '좌석 상태 요약(표로 보기)' });
  await expect.poll(() => cellsOf(summaryTable), { message: '고르기 전 요약' }).toEqual(all.summary);
  await expect.poll(() => cellsOf(candidateTable), { message: '고르기 전 후보 표' }).toEqual(all.candidate);
  const statesBefore = await cellsOf(seatTable);
  expect(statesBefore).toHaveLength(4);
  const farBefore = await pixelAt(page, far);
  const keptBefore = await pixelAt(page, kept);
  expect(farBefore, '좌석 900 자리(그림 (450, 460))에 좌석이 그려져 있다(전체 보기 격자가 그림에 맞는다, D18)').not.toEqual(MAP_BACKGROUND);

  // 끌어서 구역 상자를 고른다
  await dragMap(page, { x: ROWS_8_9.x0, y: ROWS_8_9.y0 }, { x: ROWS_8_9.x1, y: ROWS_8_9.y1 });
  await expect.poll(() => checkedSections(page), { message: "상자에 든 좌석의 구역이 교차 필터 '구역' 조건이 된다(D13)" }).toEqual(S);
  await expect.poll(() => cellsOf(summaryTable), { message: '고른 범위 요약 = Node 구역 [0, 1] 값' }).toEqual(picked.summary);
  await expect.poll(async () => digest(await cellsOf(timelineTable)), { message: '타임라인 막대 = Node 구역 [0, 1] 값' }).toBe(digest(picked.timeline));
  await expect.poll(() => cellsOf(candidateTable), { message: '후보 요약 = Node 구역 [0, 1] 조건 값' }).toEqual(picked.candidate);
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: "표 바닥 '구역 조건 밖 좌석'(D14)" }).toBe(333);
  // 좌석맵은 자기 고르기로 자기를 거르지 않는다: 상태 넷은 그대로다
  expect(await cellsOf(seatTable), '좌석 상태 넷은 상자 전과 같다').toEqual(statesBefore);
  await expect(conditionText(page), '좌석맵 머리의 구역 조건 글').toHaveText('구역 조건: 구역 0, 구역 1');
  // 흐림: 구역 2 좌석은 다르게(바탕색은 아니게) 그려지고 구역 0 좌석은 그대로다
  await expect.poll(() => pixelAt(page, far), { message: '조건 밖(구역 2) 좌석이 흐려진다(D14)' }).not.toEqual(farBefore);
  expect(await pixelAt(page, far), '흐린 좌석도 바탕색과 다르다').not.toEqual(MAP_BACKGROUND);
  expect(await pixelAt(page, kept), '조건 안(구역 0) 좌석은 그대로다').toEqual(keptBefore);

  // 누르기만 하면(움직임 0) 전체 보기에서는 아무것도 바뀌지 않는다
  await pressMap(page, { x: 155, y: 195 });
  await nextFrames(page);
  expect(await checkedSections(page), '누르기는 구역 조건을 바꾸지 않는다').toEqual(S);
  // 격자 밖 왼쪽 여백만 덮는 상자: 구역 있는 좌석이 없으면 조건을 바꾸지 않는다
  await dragMap(page, { x: 2, y: 100 }, { x: 30, y: 400 });
  await nextFrames(page);
  expect(await checkedSections(page), '빈 상자는 구역 조건을 바꾸지 않는다').toEqual(S);
  await expect(conditionText(page)).toHaveText('구역 조건: 구역 0, 구역 1');

  // 좌석맵 [고르기 지우기]: 구역 조건을 지운다(체크 상자도 함께)
  await seatRegion(page).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await expect.poll(() => checkedSections(page), { message: '[고르기 지우기] 뒤 구역 체크 상자' }).toEqual([]);
  await expect.poll(() => cellsOf(summaryTable), { message: '[고르기 지우기] 뒤 요약 = 조건 없는 값' }).toEqual(all.summary);
  await expect.poll(async () => digest(await cellsOf(timelineTable)), { message: '[고르기 지우기] 뒤 막대 = 조건 없는 값' }).toBe(digest(all.timeline));
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석')).toBe(0);
  await expect(conditionText(page)).toHaveCount(0);
  await expect.poll(() => pixelAt(page, far), { message: '[고르기 지우기] 뒤 좌석 900은 상자 전과 같다' }).toEqual(farBefore);

  // 체크 상자로 고른 구역 조건도 같은 흐림이다(상자의 단일 포인터 길, 정본 §2.3)
  await page.getByRole('checkbox', { name: '구역 2', exact: true }).check();
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: "'구역 2'만: 구역 조건 밖 좌석" }).toBe(667);
  await expect.poll(() => cellsOf(summaryTable)).toEqual(third.summary);
  await expect.poll(() => pixelAt(page, kept), { message: "'구역 2'만: 구역 0 좌석이 흐려진다" }).not.toEqual(keptBefore);

  // 체크 상자를 모두 끈 조건(어느 구역도 아님)이면 모든 좌석이 흐리다(정본 §2.1 흐림, 계획 §18.4 글, 시험 리뷰 TR5-05)
  await page.getByRole('checkbox', { name: '구역 2', exact: true }).uncheck();
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: '모두 끈 조건: 구역 조건 밖 좌석 = 좌석 전부' }).toBe(seatCount);
  await expect(conditionText(page), '모두 끈 조건의 좌석맵 머리 글').toHaveText('구역 조건: 고른 구역 없음');
  await expect.poll(() => pixelAt(page, far), { message: '모두 끈 조건: 좌석 900도 흐리다' }).not.toEqual(farBefore);
  expect(await pixelAt(page, kept), '모두 끈 조건: 좌석 5도 흐리다').not.toEqual(keptBefore);

  // 캔버스 밖에서 떼어도 상자가 올라온다(포인터 잡기, 계획 §18.4, 시험 리뷰 TR5-07): 그림 (500, 410)에서 캔버스 오른쪽 아래 밖 20px까지 끈다
  const canvas = await canvasBox(page);
  const outerBox = { x0: 500, y0: 410, x1: MAP.width + (20 * MAP.width) / canvas.width, y1: MAP.height + (20 * MAP.height) / canvas.height };
  const outer = boxSections(grid, FIT_VIEW, outerBox, sections);
  expect(outer, '캔버스 밖까지 끈 상자 안 좌석의 구역').toEqual([2]);
  await drag(page, toPage(canvas, { x: outerBox.x0, y: outerBox.y0 }), { x: Math.round(canvas.x + canvas.width + 20), y: Math.round(canvas.y + canvas.height + 20) });
  await expect.poll(() => checkedSections(page), { message: '캔버스 밖에서 뗀 상자도 구역 조건이 된다(TR5-07)' }).toEqual(outer);
});

test('LCH-220 ㉘ 확대·축소·옮기기는 소비자 웹 좌석맵과 같은 한계로 움직이고 같은 화면 상자가 확대한 만큼 좁은 좌석을 고른다', async ({ page }, testInfo) => {
  const { small, sections, seatCount } = seatmapJob(testInfo, []);
  const grid = seatGridOf(seatCount);
  // 시험 안 카메라(계획 §18.4): [+] 한 번(그림 가운데 기준) → ↓ 세 번(셋째에서 묶인다) → 그림 (700, 400) 누름 → [전체 보기]
  const zoomed = zoomAt(grid, FIT_VIEW, ZOOM, MAP.width / 2, MAP.height / 2);
  const down = (view) => panBy(grid, view, 0, -PAN_RATIO * MAP.height);
  const twoDown = down(down(zoomed));
  const panned = down(twoDown);
  const pressed = centerAt(grid, panned, 700, 400);
  expect([zoomed, twoDown, panned, pressed]).toEqual([
    { scale: 1.5, tx: -220, ty: -130 },
    { scale: 1.5, tx: -220, ty: -234 },
    { scale: 1.5, tx: -220, ty: -245 }, // −286이 아니라 격자 아래 끝에서 묶인다
    { scale: 1.5, tx: -380, ty: -245 },
  ]);
  // 같은 화면 상자 A(그림 좌표, 칸 가운데에서 5px 넘게 떨어짐)가 카메라마다 다른 구역을 고른다. 앞뒤 단계가 서로 달라야 각 동작이 드러난다
  const A = { x0: 496, y0: 250, x1: 524, y1: 370 };
  const results = [FIT_VIEW, zoomed, panned, pressed].map((view) => boxSections(grid, view, A, sections));
  expect(results).toEqual([[1, 2], [1], [1, 2], [2]]);
  // 전체 보기에서 화살표가 (묶지 않고) 옮기면 A가 다른 구역을 고른다
  expect(boxSections(grid, { scale: 1, tx: 0, ty: PAN_RATIO * MAP.height }, A, sections)).not.toEqual(results[0]);
  // [+] 세 번이면 1.5³ = 3.375가 좌석 64px 한계(64 ÷ 20 = 3.2)를 넘는다
  expect(zoomAt(grid, zoomAt(grid, zoomed, ZOOM, 440, 260), ZOOM, 440, 260).scale).toBe(MAX_SEAT_PX / grid.cell);
  // 휠은 포인터 자리를 기준으로 확대·축소한다(정본 §2.1, 시험 리뷰 TR5-03). 한 번의 배율은 min(2, max(0.5, e^(−0.002 × deltaY)))(소비자 웹 좌석 화면과 같은 식)이고
  // Playwright mouse.wheel(0, ∓100)은 세 엔진 모두 deltaY ∓100·deltaMode 0으로 온다('### 시험 이의'). 그림 (700, 400)에서 휠 위 한 번, 이어 휠 아래 한 번
  const wheelAt = { x: 700, y: 400 };
  const W = { x0: 120, y0: 148, x1: 144, y1: 172 };
  const wheelUp = zoomAt(grid, FIT_VIEW, Math.exp(0.2), wheelAt.x, wheelAt.y);
  const wheelBack = zoomAt(grid, wheelUp, Math.exp(-0.2), wheelAt.x, wheelAt.y);
  // 포인터 기준 확대의 상자 W는 가운데 기준 확대·전체 보기와 다르고, 휠 아래로 돌아오면 전체 보기와 같다
  expect([wheelUp, zoomAt(grid, FIT_VIEW, Math.exp(0.2), MAP.width / 2, MAP.height / 2), wheelBack, FIT_VIEW].map((view) => boxSections(grid, view, W, sections))).toEqual([[1], [0], [0], [0]]);
  expect(Math.abs(wheelBack.scale - 1)).toBeLessThan(1e-9);

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  const zoomIn = mapButton(page, '확대');
  const zoomOut = mapButton(page, '축소');
  const fit = mapButton(page, '전체 보기');
  // 처음은 전체 보기: [−]·[전체 보기]는 누를 수 없다(D18)
  await expect(zoomIn, "좌석맵에 '확대' 단추가 있다(D18)").toBeEnabled();
  await expect(zoomOut).toBeDisabled();
  await expect(fit).toBeDisabled();

  await zoomIn.click();
  await expect(zoomOut).toBeEnabled();
  await expect(fit).toBeEnabled();
  await dragMap(page, { x: A.x0, y: A.y0 }, { x: A.x1, y: A.y1 });
  await expect.poll(() => checkedSections(page), { message: '[+] 한 번 뒤 상자 A' }).toEqual(results[1]);

  // 좌석맵 묶음에 초점을 두고 ↓ 세 번(셋째는 묶여서 덜 간다)
  const map = seatRegion(page).getByRole('group', { name: '좌석맵 보기' });
  await map.focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await dragMap(page, { x: A.x0, y: A.y0 }, { x: A.x1, y: A.y1 });
  await expect.poll(() => checkedSections(page), { message: '↓ 세 번 뒤 상자 A' }).toEqual(results[2]);

  // 누르기만 하면 그 자리가 가운데로 온다(묶인다)
  await pressMap(page, { x: 700, y: 400 });
  await dragMap(page, { x: A.x0, y: A.y0 }, { x: A.x1, y: A.y1 });
  await expect.poll(() => checkedSections(page), { message: '그림 (700, 400)을 누른 뒤 상자 A' }).toEqual(results[3]);

  await fit.click();
  await expect(zoomOut).toBeDisabled();
  await expect(fit).toBeDisabled();
  await dragMap(page, { x: A.x0, y: A.y0 }, { x: A.x1, y: A.y1 });
  await expect.poll(() => checkedSections(page), { message: '[전체 보기] 뒤 상자 A' }).toEqual(results[0]);

  // 전체 보기에서 화살표는 아무것도 옮기지 않는다(조건을 지우고 다시 고른다)
  await seatRegion(page).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await expect.poll(() => checkedSections(page)).toEqual([]);
  await map.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await dragMap(page, { x: A.x0, y: A.y0 }, { x: A.x1, y: A.y1 });
  await expect.poll(() => checkedSections(page), { message: '전체 보기에서 화살표 뒤 상자 A' }).toEqual(results[0]);

  // 좌석 64px 한계: 둘째까지는 [+]를 누를 수 있고 셋째(3.375 > 3.2)에서 막힌다
  await zoomIn.click();
  await zoomIn.click();
  await expect(zoomIn, '[+] 두 번(2.25배)').toBeEnabled();
  await zoomIn.click();
  await expect(zoomIn, '[+] 세 번(좌석 64px 한계)').toBeDisabled();
  await expect(zoomOut).toBeEnabled();

  // 휠: 전체 보기에서 축소 쪽(아래)은 페이지를 스크롤하고 단추 상태는 그대로, 위는 확대한다
  await fit.click();
  await expect(fit).toBeDisabled();
  await page.evaluate(() => window.scrollTo(0, 0));
  const scrollTop = () => page.evaluate(() => document.scrollingElement.scrollTop);
  const room = await page.evaluate(() => document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight);
  expect(room, '문서가 스크롤될 만큼 길다').toBeGreaterThan(100);
  const center = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const before = await scrollTop();
  const atFit = center(await canvasBox(page));
  await page.mouse.move(atFit.x, atFit.y);
  await page.mouse.wheel(0, 100);
  await expect.poll(scrollTop, { message: '전체 보기에서 휠 아래는 페이지를 스크롤한다' }).toBeGreaterThan(before);
  await expect(zoomOut).toBeDisabled();
  await expect(fit).toBeDisabled();
  // 휠 위: 포인터 자리(그림 (700, 400))를 기준으로 확대한다(TR5-03). 앞 조건은 [전체 보기]에서 고른 상자 A의 [1, 2]다
  const wheelUpAt = toPage(await canvasBox(page), wheelAt);
  await page.mouse.move(wheelUpAt.x, wheelUpAt.y);
  await page.mouse.wheel(0, -100);
  await expect(zoomOut, '휠 위는 확대한다').toBeEnabled();
  await dragMap(page, { x: W.x0, y: W.y0 }, { x: W.x1, y: W.y1 });
  await expect.poll(() => checkedSections(page), { message: '그림 (700, 400)에서 휠 위 뒤 상자 W(포인터 기준 확대)' }).toEqual([1]);
  // 확대한 상태의 휠 아래는 문서를 스크롤하지 않고 같은 자리 기준으로 축소한다(여기서는 전체 보기로 돌아온다)
  const wheelDownAt = toPage(await canvasBox(page), wheelAt);
  await page.mouse.move(wheelDownAt.x, wheelDownAt.y);
  const zoomedScroll = await scrollTop();
  await page.mouse.wheel(0, 100);
  await expect(zoomOut, '확대한 상태의 휠 아래는 축소한다').toBeDisabled();
  await nextFrames(page);
  expect(await scrollTop(), '확대한 상태의 휠 아래는 문서를 스크롤하지 않는다').toBe(zoomedScroll);
  await dragMap(page, { x: W.x0, y: W.y0 }, { x: W.x1, y: W.y1 });
  await expect.poll(() => checkedSections(page), { message: '휠 아래 뒤 상자 W(전체 보기)' }).toEqual([0]);
});

test('LCH-220 ㉙ 세 크기에서 좌석맵 머리 조작이 넘치지 않고 휴대폰은 끌기가 옮기기이며 크기가 바뀌어도 구역 조건·배율·레이어가 남는다', async ({ page }, testInfo) => {
  const { small, sections, seatCount, queries } = seatmapJob(testInfo, [{}, { sections: [0, 1] }]);
  const [all, picked] = queries;
  const grid = seatGridOf(seatCount);
  const S = boxSections(grid, FIT_VIEW, ROWS_8_9, sections);
  expect(S).toEqual([0, 1]);
  expect(picked.summary, '구역 [0, 1] 요약이 조건 없는 값과 같으면 조건이 남는지 가를 수 없다').not.toEqual(all.summary);
  // 휴대폰 끌기 자리 P: 가운데 기준 1.5배에서 좌석 666(행 16·열 26, 구역 1)의 칸 가운데. 조건 [0, 1] 안이라 흐리지 않다
  const zoomed = zoomAt(grid, FIT_VIEW, ZOOM, MAP.width / 2, MAP.height / 2);
  const P = { x: 635, y: 380 };
  expect(seatAt(grid, zoomed, P)).toBe(666);
  expect(S).toContain(sections[666]);
  // 흐린 기준 자리: 1.5배에서 좌석 700(행 17·열 20, 구역 2)의 칸 가운데 그림 (455, 410)
  const DIM_SPOT = { x: 455, y: 410 };
  expect(seatAt(grid, zoomed, DIM_SPOT)).toBe(700);
  expect(S).not.toContain(sections[700]);
  // 1024(태블릿)는 끌기가 상자다(시험 리뷰 TR5-06): 1.5배에서 상자 T(행 7~9)는 [0, 1]이고, 같은 끌기를 옮기기로 잘못 세면 DIM_SPOT 아래가 조건 안 좌석이 되어 드러난다
  const T = { x0: 320, y0: 100, x1: 410, y1: 180 };
  expect(boxSections(grid, zoomed, T, sections)).toEqual(S);
  expect(S, '상자 T를 옮기기로 세면 DIM_SPOT 아래가 조건 안 좌석').toContain(sections[seatAt(grid, panBy(grid, zoomed, T.x1 - T.x0, T.y1 - T.y0), DIM_SPOT)]);

  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  await dragMap(page, { x: ROWS_8_9.x0, y: ROWS_8_9.y0 }, { x: ROWS_8_9.x1, y: ROWS_8_9.y1 });
  await expect.poll(() => checkedSections(page), { message: '1440: 상자로 구역 [0, 1](D13)' }).toEqual(S);
  await mapButton(page, '확대').click();
  await expect(mapButton(page, '축소')).toBeEnabled();
  // 3차-나: 레이어 [경합]도 고른다(로비라 모든 좌석이 경합 없음 = 빈 좌석 색이어서 아래 화소 단언은 그대로다, 계획 §18.3 ㉙)
  await expect(layerButton(page, '경합'), "1440: 묶음 '레이어'에 '경합' 단추가 있다(D15)").toBeVisible();
  await layerButton(page, '경합').click();
  await expectLayer(page, '경합', '1440');
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });

  // 크기는 setViewportSize로만 바꾼다(다시 읽지 않는다)
  for (const size of [{ ...TABLET, label: '1024' }, { ...PHONE, label: '375' }]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await expectMapControls(page, size.label);
    await expectLayerControls(page, size.label);
    await expectLayer(page, '경합', size.label);
    await expectNoHorizontalScroll(page, size.label);
    await expect(conditionText(page), `${size.label}: 구역 조건이 남는다`).toHaveText('구역 조건: 구역 0, 구역 1');
    await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: `${size.label}: 구역 조건 밖 좌석` }).toBe(333);
    await expect(mapButton(page, '축소'), `${size.label}: 배율이 남는다`).toBeEnabled();
    await expect.poll(() => cellsOf(summaryTable), { message: `${size.label}: 요약 = 구역 [0, 1] 값` }).toEqual(picked.summary);
    if (size.label === '1024') {
      // 태블릿은 끌기가 상자다(정본 §2.1: 휴대폰만 끌기가 옮기기, 시험 리뷰 TR5-06). 지우고 상자 T로 다시 고르면 [0, 1]이 체크 상자에 올라오고 그림은 옮겨지지 않는다
      const dimBefore = await pixelAt(page, DIM_SPOT);
      await seatRegion(page).getByRole('button', { name: '고르기 지우기', exact: true }).click();
      await expect.poll(() => checkedSections(page), { message: '1024: [고르기 지우기] 뒤' }).toEqual([]);
      await dragMap(page, { x: T.x0, y: T.y0 }, { x: T.x1, y: T.y1 });
      await expect.poll(() => checkedSections(page), { message: '1024: 끌기는 상자(구역 [0, 1])' }).toEqual(S);
      await expect.poll(() => pixelAt(page, DIM_SPOT), { message: '1024: 끌어도 그림은 옮겨지지 않는다' }).toEqual(dimBefore);
    }
  }

  // 375: 끌기는 상자가 아니라 옮기기다. P에서 왼쪽 120px·위 20px로 끌면 P 아래가 구역 2 좌석(흐림)이 되고 구역 조건은 그대로다
  const box = await canvasBox(page);
  const ratio = MAP.width / box.width;
  const start = toPage(box, P);
  const end = { x: start.x - 120, y: start.y - 20 };
  const dx = (end.x - start.x) * ratio;
  const dy = (end.y - start.y) * ratio;
  const moved = panBy(grid, zoomed, dx, dy);
  expect(S, '옮긴 뒤 P 아래 좌석은 구역 조건 밖이다').not.toContain(sections[seatAt(grid, moved, P)]);
  // 옮긴 길이·묶기(시험 리뷰 TR5-02): 옮긴 카메라에서 구역 경계 좌석들의 칸 가운데 여러 점이 밝은지·흐린지가 시험 안 셈과 모두 같다.
  // 화면 화소 그대로(그림 좌표로 바꾸지 않음)·2배·묶지 않고 옮긴 카메라는 같은 점들에서 기대가 갈린다
  const probes = [332, 333, 334, 626, 627, 666, 667, 700]
    .map((seat) => {
      const center = seatCenter(grid, seat);
      return { x: center.x * moved.scale + moved.tx, y: center.y * moved.scale + moved.ty };
    })
    .filter(({ x, y }) => x >= 2 && x <= MAP.width - 2 && y >= 2 && y <= MAP.height - 2);
  expect(probes.length, '옮긴 그림 안의 경계 좌석 점').toBeGreaterThanOrEqual(5);
  const lit = (view) => probes.map((point) => (S.includes(sections[seatAt(grid, view, point)]) ? '밝음' : '흐림'));
  const expectedLit = lit(moved);
  expect(new Set(expectedLit).size, '밝은 점과 흐린 점이 함께 있다').toBe(2);
  for (const [label, view] of [
    ['화면 화소 그대로', panBy(grid, zoomed, end.x - start.x, end.y - start.y)],
    ['2배', panBy(grid, zoomed, 2 * dx, 2 * dy)],
    ['묶지 않음', { scale: zoomed.scale, tx: zoomed.tx + dx, ty: zoomed.ty + dy }],
  ]) {
    expect(lit(view), `${label}로 옮긴 카메라와 기대가 갈린다`).not.toEqual(expectedLit);
  }
  const brightPixel = await pixelAt(page, P);
  const dimPixel = await pixelAt(page, DIM_SPOT);
  expect(brightPixel, '밝은 좌석과 흐린 좌석의 화소가 다르다').not.toEqual(dimPixel);
  const shade = async () => {
    const out = [];
    for (const point of probes) {
      const value = JSON.stringify(await pixelAt(page, point));
      out.push(value === JSON.stringify(brightPixel) ? '밝음' : value === JSON.stringify(dimPixel) ? '흐림' : `다른 화소 ${value}`);
    }
    return out;
  };
  // 상자로 잘못 세면 고를 구역은 [0, 1]과 달라 드러난다
  const asBox = { x0: P.x + (end.x - start.x) * ratio, y0: P.y + (end.y - start.y) * ratio, x1: P.x, y1: P.y };
  expect(boxSections(grid, zoomed, asBox, sections)).not.toEqual(S);
  const before = await pixelAt(page, P);
  await drag(page, start, end);
  await expect.poll(() => pixelAt(page, P), { message: '375: 끌면 그림이 옮겨진다' }).not.toEqual(before);
  await expect.poll(shade, { message: '375: 옮긴 길이·묶기 = 시험 안 카메라(경계 좌석 점의 밝기)' }).toEqual(expectedLit);
  await expect(conditionText(page), '375: 끌어도 구역 조건은 그대로다').toHaveText('구역 조건: 구역 0, 구역 1');
  await expect.poll(() => cellsOf(summaryTable), { message: '375: 끈 뒤 요약 = 구역 [0, 1] 값' }).toEqual(picked.summary);

  // 375: 좌석맵 [고르기 지우기]로 구역 조건을 지운다
  await seatRegion(page).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await expect(conditionText(page), '375: 구역 조건 글이 사라진다').toHaveCount(0);
  await expect.poll(() => cellsOf(summaryTable), { message: '375: 지운 뒤 요약 = 조건 없는 값' }).toEqual(all.summary);
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석')).toBe(0);

  // 1440으로 돌아와도 지운 조건과 배율이 남는다
  await page.setViewportSize(DESKTOP);
  await expectMapControls(page, '1440');
  await expectLayerControls(page, '1440');
  await expectLayer(page, '경합', '1440(돌아옴)');
  await expectNoHorizontalScroll(page, '1440');
  await expect(mapButton(page, '축소'), '1440: 배율이 남는다').toBeEnabled();
  await expect.poll(() => checkedSections(page), { message: '1440: 구역 체크 상자가 모두 풀려 있다' }).toEqual([]);
  await expect(conditionText(page)).toHaveCount(0);
});

test('LCH-220 ㉛ 운영 빌드 연구 원천에서도 좌석 하나를 덮는 상자가 그 좌석의 첫 사건 구역 하나를 고른다', async ({ page }, testInfo) => {
  // 1차 ⑪과 같은 대역(좌석 1,000·구역 4, 사건이 있는 좌석 s < 128의 구역 1 + (s mod 3))
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES });
  const base = nodeJob({ kind: 'seatmap', path: research.path, source: 'RESEARCH' });
  const first = base.sections[0];
  const second = base.sections[1];
  expect(first, '좌석 0에 사건이 있다').toBeGreaterThanOrEqual(0);
  expect(second, '좌석 1에 사건이 있다').toBeGreaterThanOrEqual(0);
  expect(first, '같은 줄 이웃 좌석의 구역이 달라야 비교가 뜻이 있다').not.toBe(second);
  expect(base.sections.filter((section) => section < 0).length, '사건 없는 좌석이 있다').toBeGreaterThan(0);
  const { queries } = nodeJob({ kind: 'seatmap', path: research.path, source: 'RESEARCH', queries: [{}, { sections: [first] }, { sections: [second] }] });
  const [all, ...picked] = queries;
  // 구역 조건이 요약을 바꿔야 비교가 뜻이 있다(두 구역은 좌석 수·사건 꼴이 같아 서로의 요약은 같을 수 있다. 어느 구역인지는 체크 상자가 가른다)
  for (const query of picked) expect(query.summary, '구역 조건 요약이 조건 없는 값과 같다').not.toEqual(all.summary);
  const grid = seatGridOf(base.seatCount);

  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' }, body }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  await expect(page.locator('main#main').getByRole('slider', { name: '재생 위치' })).toBeVisible({ timeout: 60_000 });
  await pause(page);
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });

  for (const [seat, section, query] of [
    [0, first, picked[0]],
    [1, second, picked[1]],
  ]) {
    // 칸 가운데 ±6px만 덮는 상자(6 > 4px라 끌기다) = 그 좌석 하나
    const { x, y } = seatCenter(grid, seat);
    const box = { x0: x - 6, y0: y - 6, x1: x + 6, y1: y + 6 };
    expect(boxSections(grid, FIT_VIEW, box, base.sections)).toEqual([section]);
    const canvas = await canvasBox(page);
    expect((12 * canvas.width) / MAP.width, '끄는 길이가 화면에서도 4px을 넘는다').toBeGreaterThan(4);
    await dragMap(page, { x: box.x0, y: box.y0 }, { x: box.x1, y: box.y1 });
    await expect.poll(() => checkedSections(page), { message: `좌석 ${seat}의 상자 → 구역 ${section} 하나(D13)` }).toEqual([section]);
    await expect.poll(() => cellsOf(summaryTable), { message: `좌석 ${seat}: 요약 = Node 구역 ${section} 값` }).toEqual(query.summary);
    await expect
      .poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: `좌석 ${seat}: 구역 조건 밖 좌석(사건 없는 좌석 포함, D14)` })
      .toBe(outsideOf(base.sections, [section]));
  }
});

test('FX-T8 ⑫ 좌석맵 확대·축소와 구역 고르기는 키보드로 되고 이름과 누를 수 없음이 드러나며 세 크기에서 axe 위반이 0이다', async ({ page }, testInfo) => {
  const { small, sections, seatCount } = seatmapJob(testInfo, []);
  const grid = seatGridOf(seatCount);
  const zoomed = zoomAt(grid, FIT_VIEW, ZOOM, MAP.width / 2, MAP.height / 2);
  const right = (view) => panBy(grid, view, -PAN_RATIO * MAP.width, 0);
  // 화살표 자리: 좌석 333(행 8·열 13, 구역 0)의 칸 가운데. 전체 보기에서는 그림 (310, 180), 가운데 기준 1.5배에서는 그림 (245, 140)이다.
  // '구역 1' 조건이면 좌석 333은 흐리고, → 한 번 옮기면 그 자리 아래가 구역 1 좌석(흐리지 않음)이 되어 화소가 바뀐다
  const fitSpot = { x: 310, y: 180 };
  const zoomSpot = { x: 245, y: 140 };
  expect([seatAt(grid, FIT_VIEW, fitSpot), seatAt(grid, zoomed, zoomSpot)]).toEqual([333, 333]);
  expect(sections[333]).toBe(0);
  expect(sections[seatAt(grid, right(zoomed), zoomSpot)], '확대한 뒤 →: 그 자리 아래가 구역 1').toBe(1);
  expect(right(FIT_VIEW), '전체 보기에서 →는 묶여 그대로다').toEqual(FIT_VIEW);
  // 전체 보기에서 (묶지 않고) 옮기면 그 자리 아래가 구역 1이 되어 드러난다
  expect(sections[seatAt(grid, { scale: 1, tx: -PAN_RATIO * MAP.width, ty: 0 }, fitSpot)]).toBe(1);
  // 초점 자리(시험 리뷰 TR5-01): → 한 번 뒤 그림 (157, 140)은 좌석 333(흐림)이고, 한 번 더 옮겨지면(가로 이동 −380에서 묶임) 좌석 335(구역 1, 흐리지 않음)다
  const focusSpot = { x: 157, y: 140 };
  const twice = right(right(zoomed));
  expect(twice.tx).toBe(-380);
  expect([seatAt(grid, right(zoomed), focusSpot), seatAt(grid, twice, focusSpot)]).toEqual([333, 335]);
  expect(sections[335]).toBe(1);
  // ←·↑ 부호(시험 리뷰 TR5-04): ←는 →를 되돌리고, ↑(세로 +52)는 그림 (455, 170) 아래를 좌석 380(행 9, 구역 1)에서 좌석 300(행 7, 구역 0, 흐림)으로 바꾼다.
  // ←를 →와 같은 부호로 하면 zoomSpot 아래가 구역 1이 되고, ↑를 ↓와 같은 부호로 하면 그 자리 아래가 구역 1 그대로다
  const upSpot = { x: 455, y: 170 };
  expect(panBy(grid, right(zoomed), PAN_RATIO * MAP.width, 0)).toEqual(zoomed);
  expect(sections[seatAt(grid, twice, zoomSpot)]).toBe(1);
  expect([seatAt(grid, zoomed, upSpot), seatAt(grid, panBy(grid, zoomed, 0, PAN_RATIO * MAP.height), upSpot)]).toEqual([380, 300]);
  expect([sections[380], sections[300], sections[seatAt(grid, panBy(grid, zoomed, 0, -PAN_RATIO * MAP.height), upSpot)]]).toEqual([1, 0, 1]);

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  // 좌석맵 영역 안 묶음 '좌석맵 확대·축소'의 단추 이름과 누를 수 없음(D18)
  const zoomGroup = seatRegion(page).getByRole('group', { name: '좌석맵 확대·축소' });
  for (const name of ['확대', '축소', '전체 보기']) {
    await expect(zoomGroup.getByRole('button', { name, exact: true }), `묶음 '좌석맵 확대·축소'에 '${name}' 단추가 있다(D18)`).toBeVisible();
  }
  const zoomIn = zoomGroup.getByRole('button', { name: '확대', exact: true });
  const zoomOut = zoomGroup.getByRole('button', { name: '축소', exact: true });
  const fit = zoomGroup.getByRole('button', { name: '전체 보기', exact: true });
  await expect(zoomIn).toBeEnabled();
  await expect(zoomOut).toBeDisabled();
  await expect(fit).toBeDisabled();

  // 상자 대신 쓰는 단일 포인터·키보드 길: 교차 필터 '구역 1' 체크 상자를 Space로 고른다
  const section1 = page.getByRole('checkbox', { name: '구역 1', exact: true });
  await section1.focus();
  await page.keyboard.press('Space');
  await expect(section1).toBeChecked();
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: "키보드로 고른 '구역 1'의 구역 조건 밖 좌석(D14)" }).toBe(outsideOf(sections, [1]));

  // 좌석맵 묶음에 키보드 초점이 간다. 전체 보기에서 →는 아무것도 옮기지 않는다
  const map = seatRegion(page).getByRole('group', { name: '좌석맵 보기' });
  await expect(map).toHaveAttribute('tabindex', '0');
  await map.focus();
  await expect(map).toBeFocused();
  const fitBefore = await pixelAt(page, fitSpot);
  await page.keyboard.press('ArrowRight');
  await nextFrames(page);
  expect(await pixelAt(page, fitSpot), '전체 보기에서 →는 그림을 옮기지 않는다').toEqual(fitBefore);

  // '확대'에 초점을 두고 Enter
  await zoomIn.focus();
  await page.keyboard.press('Enter');
  await expect(zoomOut, 'Enter로 확대하면 축소를 누를 수 있다').toBeEnabled();
  await expect(fit).toBeEnabled();
  // 확대한 뒤 좌석맵 묶음에서 →는 그림을 옮긴다
  await map.focus();
  const zoomBefore = await pixelAt(page, zoomSpot);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => pixelAt(page, zoomSpot), { message: '확대한 뒤 →는 그림을 옮긴다' }).not.toEqual(zoomBefore);

  // 다른 곳에 초점이 있으면 화살표는 그림을 옮기지 않는다(정본 §2.1 '좌석맵에 초점이 있으면', 시험 리뷰 TR5-01)
  const focusBefore = await pixelAt(page, focusSpot);
  await section1.focus();
  await page.keyboard.press('ArrowRight');
  await nextFrames(page);
  await expect(section1).toBeChecked();
  expect(await pixelAt(page, focusSpot), "'구역 1' 체크 상자에 초점이 있을 때 →는 그림을 옮기지 않는다").toEqual(focusBefore);
  const slider = page.getByRole('slider', { name: '재생 위치' });
  const playhead = await slider.getAttribute('aria-valuenow');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider, '재생 위치 슬라이더의 →는 재생 위치를 옮긴다').not.toHaveAttribute('aria-valuenow', playhead);
  await nextFrames(page);
  expect(await pixelAt(page, focusSpot), '재생 위치에 초점이 있을 때 →는 그림을 옮기지 않는다').toEqual(focusBefore);

  // ←·↑ 부호(시험 리뷰 TR5-04)
  await map.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => pixelAt(page, zoomSpot), { message: '←는 →를 되돌린다(확대 직후 화소)' }).toEqual(zoomBefore);
  const upBefore = await pixelAt(page, upSpot);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => pixelAt(page, upSpot), { message: '↑는 위쪽 행을 보이게 옮긴다(좌석 300, 흐림)' }).not.toEqual(upBefore);

  // '전체 보기'에 초점을 두고 Space
  await fit.focus();
  await page.keyboard.press('Space');
  await expect(zoomOut, 'Space로 전체 보기').toBeDisabled();
  await expect(fit).toBeDisabled();

  // 확대한 채 구역 조건을 둔 화면을 세 크기에서 axe로 잰다(1차와 같은 태그·제외)
  await zoomIn.click();
  await expect(zoomOut).toBeEnabled();
  for (const [label, viewport] of [
    ['1440', DESKTOP],
    ['1024', TABLET],
    ['375', PHONE],
  ]) {
    await page.setViewportSize(viewport);
    await expect(conditionText(page), `${label}: 구역 조건 글`).toHaveText('구역 조건: 구역 1');
    await expect(zoomOut, `${label}: 확대한 채다`).toBeEnabled();
    expect(await axeViolations(page), `${label}: axe`).toEqual([]);
  }
});

// ─── 3차-나(계획 docs/review/plans/F-04-17.md §18.3·§18.11): 좌석맵 레이어 [상태][경합][이탈]·경합 표시·범례·표 ───
// 정본: docs/features/forensic-replay.md §2.1 '좌석맵 replay 변형'의 레이어, §2.3 좌석맵 표, §3.4 '레이어 값'.
// 기대값은 nodeJob 'layers'(기존 모듈과 정본 §3.4의 짧은 식)로 낸다. 새 seat-view.ts의 레이어 함수를 가져오지 않아 기준 트리에서도 화면 쪽 단언으로 실패한다.
// 표 이름과 범례 글 '경합 표시(앞뒤 1초)'는 계획 §18.4, 단계 이름은 정본 §3.4다.

const LAYERS = ['상태', '경합', '이탈'];
const LAYER_TABLE = { 상태: '좌석 상태 요약(표로 보기)', 경합: '경합 수별 좌석 수(표로 보기)', 이탈: '이탈 비율별 좌석 수(표로 보기)' };
const CONFLICT_STEPS = ['경합 없음', '경합 1회', '경합 2~3회', '경합 4회 이상'];
const ABANDON_STEPS = ['끝난 홀드 없음', '이탈 50% 미만', '이탈 50% 이상 90% 미만', '이탈 90% 이상'];
const CONTENTION_LEGEND = '경합 표시(앞뒤 1초)';

const layersJob = (testInfo, extra) => nodeJob({ kind: 'layers', dir: testInfo.outputPath('layers'), small: SMALL, ...extra });
const layerGroup = (page) => seatRegion(page).getByRole('group', { name: '레이어', exact: true });
const layerButton = (page, name) => layerGroup(page).getByRole('button', { name, exact: true });

/** 레이어 묶음 단추마다 [이름, aria-pressed] */
async function pressedLayers(page) {
  return layerGroup(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => [button.getAttribute('aria-label') ?? (button.textContent ?? '').trim(), button.getAttribute('aria-pressed')]));
}

/** 고른 레이어 하나만 눌려 있고 그 레이어의 표가 좌석맵 표다 */
async function expectLayer(page, name, label) {
  await expect.poll(() => pressedLayers(page), { message: `${label}: '${name}'만 눌려 있다` }).toEqual(LAYERS.map((layer) => [layer, layer === name ? 'true' : 'false']));
  await expect(page.getByRole('table', { name: LAYER_TABLE[name] }), `${label}: '${LAYER_TABLE[name]}' 표`).toBeVisible();
  for (const other of LAYERS.filter((layer) => layer !== name)) {
    await expect(page.getByRole('table', { name: LAYER_TABLE[other] }), `${label}: '${other}' 표는 없다`).toHaveCount(0);
  }
}

/** 레이어 단추가 좌석 리플레이 영역 안에 보이고 24×24 이상이다(WCAG 2.5.8) */
async function expectLayerControls(page, label) {
  const area = await seatRegion(page).boundingBox();
  for (const name of LAYERS) {
    const button = layerButton(page, name);
    await expect(button, `${label}: 레이어 '${name}' 단추`).toBeVisible();
    const box = await button.boundingBox();
    expect(box.width, `${label}: '${name}' 너비`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${label}: '${name}' 높이`).toBeGreaterThanOrEqual(24);
    const inside = box.x >= area.x - 0.5 && box.y >= area.y - 0.5 && box.x + box.width <= area.x + area.width + 0.5 && box.y + box.height <= area.y + area.height + 0.5;
    expect(inside, `${label}: '${name}'이 좌석 리플레이 영역 안이다`).toBe(true);
  }
}

/** 표의 몸통 [이름, 좌석 수](천 단위 쉼표를 뺀다) */
const layerRowsOf = async (page, name) => (await cellsOf(page.getByRole('table', { name }))).map(([label, count]) => [label, Number(String(count).replaceAll(',', ''))]);

/** 좌석 리플레이 영역에서 표·단추·제목·캔버스 밖 요소가 직접 담은 글(범례 글을 읽는다) */
async function legendTexts(page) {
  return seatRegion(page).evaluate((region) => {
    const out = new Set();
    for (const element of region.querySelectorAll('*')) {
      if (element.closest('table, button, h2, canvas')) continue;
      const own = Array.from(element.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join('')
        .trim();
      if (own) out.add(own);
    }
    return [...out];
  });
}

/** 재생 위치 슬라이더에서 키를 눌러 그 값이 될 때까지 본다 */
async function stepPlayhead(page, key, now) {
  const slider = page.getByRole('slider', { name: '재생 위치' });
  await slider.focus();
  await page.keyboard.press(key);
  await expect(slider, `${key} 뒤 재생 위치`).toHaveAttribute('aria-valuenow', String(now));
}

/** 그림 좌표 seat 칸 가운데의 화소 */
const seatPixel = (page, grid, seat) => pixelAt(page, seatCenter(grid, seat));

/** 전체 보기에서 seat 칸 상자 전체의 화소(RGBA를 이은 글). 덧그림이 칸 안 어디에 있든 칸이 다르면 글이 다르다(시험 리뷰 TR6-02) */
async function cellPixels(page, grid, seat) {
  const box = { x: grid.originX + (seat % grid.columns) * grid.cell, y: grid.originY + Math.floor(seat / grid.columns) * grid.cell, size: grid.cell };
  return seatCanvas(page).evaluate(
    (canvas, { x, y, size, width, height }) => {
      const sx = canvas.width / width;
      const sy = canvas.height / height;
      return Array.from(canvas.getContext('2d').getImageData(Math.round(x * sx), Math.round(y * sy), Math.round(size * sx), Math.round(size * sy)).data).join(',');
    },
    { ...box, ...MAP },
  );
}

// 정본 docs/design/tokens.json의 데이터 시각화 순서 단계 heat.1~3(밝은 화면·어두운 화면). 정본 §2.1: [경합]·[이탈]은 단계마다 heat.1~3을 진하기 차례로 칠한다
const HEAT = (() => {
  const tokens = JSON.parse(readFileSync(new URL('../../../docs/design/tokens.json', import.meta.url), 'utf8'));
  const rgba = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).concat(255);
  return {
    light: [1, 2, 3].map((k) => rgba(tokens.color.primitive.heat[k].$value)),
    dark: [1, 2, 3].map((k) => rgba(tokens.color['primitive-dark'].heat[k].$value)),
  };
})();
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * 레이어 단계마다 칠할 좌석 하나(P, 경합 표시 없음). 단계 0은 다른 레이어에서 단계 1 이상인 좌석, 단계 1~3은 되도록 다른 레이어에서 단계 0인 좌석이라
 * 그림이 다른 레이어 색으로 남아 있으면 드러난다(시험 리뷰 TR6-03)
 */
function stepSeats(at, steps, other) {
  return [0, 1, 2, 3].map((step) => {
    const fits = (seat) => steps[seat] === step && at.mark[seat] === 0 && (step === 0 ? other[seat] >= 1 : true);
    const preferred = steps.findIndex((_, seat) => fits(seat) && (step === 0 || other[seat] === 0));
    return preferred >= 0 ? preferred : steps.findIndex((_, seat) => fits(seat));
  });
}

/** 그 레이어의 단계 색: 단계 0은 빈 좌석 색, 단계 1~3은 tokens.json heat.1~3(밝은 화면이나 어두운 화면 한 벌)이다 */
async function expectStepColors(page, grid, seats, emptyColor, label) {
  await expect.poll(() => seatPixel(page, grid, seats[1]), { message: `${label}: 단계 1 좌석이 다시 칠해진다` }).not.toEqual(emptyColor);
  const colors = [];
  for (const seat of seats) colors.push(await seatPixel(page, grid, seat));
  expect(colors[0], `${label}: 단계 0은 빈 좌석 색이다`).toEqual(emptyColor);
  expect([HEAT.light, HEAT.dark], `${label}: 단계 1~3 = heat.1~3(진하기 차례) ${JSON.stringify(colors.slice(1))}`).toContainEqual(colors.slice(1));
}

test('LCH-220 ㉚ 레이어 [상태][경합][이탈]을 고르면 범례와 표가 그 레이어의 정본 집계로 바뀌고 조건은 레이어 값을 바꾸지 않는다', async ({ page }, testInfo) => {
  const { small, seatCount, sections, bounds, at } = layersJob(testInfo, { scan: true });
  const [atP, atQ] = at;
  const P = atP.playhead;
  const Q = atQ.playhead;
  const grid = seatGridOf(seatCount);
  // Node: P는 경합 표시 좌석이 가장 많은 초(키보드 1초 칸), Q = P + 10초. 빈 결과가 통과로 새지 않게 값이 있는지·두 시각이 다른지 먼저 본다
  expect(Q - P).toBe(10_000);
  expect((P - bounds.fromMs) % 1_000, 'P는 키보드로 가는 1초 칸이다').toBe(0);
  expect(atP.marks, 'P에 경합 표시 좌석이 있다').toBeGreaterThan(0);
  for (const { conflict, abandon } of at) {
    expect(conflict.map(([label]) => label)).toEqual(CONFLICT_STEPS);
    expect(abandon.map(([label]) => label)).toEqual(ABANDON_STEPS);
    expect(conflict.reduce((sum, [, count]) => sum + count, 0)).toBe(seatCount);
    expect(abandon.reduce((sum, [, count]) => sum + count, 0)).toBe(seatCount);
  }
  expect(atQ.conflict, '재생 시각까지 누적이라 P와 Q의 [경합] 표가 다르다').not.toEqual(atP.conflict);
  expect(atQ.abandon, 'P와 Q의 [이탈] 표가 다르다').not.toEqual(atP.abandon);
  expect(atP.conflict.filter(([, count]) => count > 0).length, 'P의 [경합]에 단계가 둘 이상').toBeGreaterThan(1);
  expect(atP.abandon.filter(([, count]) => count > 0).length, 'P의 [이탈]에 단계가 둘 이상').toBeGreaterThan(1);
  // 상자로 고를 구역 [0, 1]과 그 밖 좌석 수(3차-가 ㉗과 같은 상자)
  const S = boxSections(grid, FIT_VIEW, ROWS_8_9, sections);
  expect(S).toEqual([0, 1]);
  expect(outsideOf(sections, S)).toBe(333);
  // tokens.json의 heat.1~3은 두 벌 모두 밝기가 단계 차례로 단조다(밝은 화면은 어두워지고 어두운 화면은 밝아진다)
  expect(HEAT.light.map(luminance).every((v, k, a) => k === 0 || v < a[k - 1]), 'tokens.json 밝은 화면 heat.1~3').toBe(true);
  expect(HEAT.dark.map(luminance).every((v, k, a) => k === 0 || v > a[k - 1]), 'tokens.json 어두운 화면 heat.1~3').toBe(true);
  // 빈 좌석 색 기준: P에서 빈 좌석이고 경합 표시가 없으며 두 레이어 모두 단계 0인 좌석
  const zero = atP.empty.findIndex((empty, seat) => empty && atP.mark[seat] === 0 && atP.conflictSteps[seat] === 0 && atP.abandonSteps[seat] === 0);
  expect(zero, '빈 좌석 색 기준 좌석이 있다').toBeGreaterThanOrEqual(0);
  // 단계마다 좌석 하나(시험 리뷰 TR6-03): [경합]의 단계 0 좌석은 [이탈] 단계 1 이상, [이탈]의 단계 0 좌석은 [경합] 단계 1 이상
  const conflictSeats = stepSeats(atP, atP.conflictSteps, atP.abandonSteps);
  const abandonSeats = stepSeats(atP, atP.abandonSteps, atP.conflictSteps);
  expect([...conflictSeats, ...abandonSeats].every((seat) => seat >= 0), `단계마다 칠할 좌석이 있다(${conflictSeats} / ${abandonSeats})`).toBe(true);
  expect(atP.abandonSteps[conflictSeats[0]]).toBeGreaterThanOrEqual(1);
  expect(atP.conflictSteps[abandonSeats[0]]).toBeGreaterThanOrEqual(1);
  // 경합 표시 그림(시험 리뷰 TR6-02): P에서 표시가 있고 Q에서 없는 좌석 m과, P·Q 모두 표시가 없는 좌석 c.
  // 둘은 P·Q에서 같은 상태이고 [경합] 단계도 같으며 구역 조건 [0, 1] 안이라 끝까지 흐려지지 않는다. 덧그린 자리는 정하지 않고 칸 상자 전체로 견준다
  const inside = (seat) => S.includes(sections[seat]);
  const stable = (seat) => atP.state[seat] === atQ.state[seat] && inside(seat);
  const m = atP.mark.findIndex((mark, seat) => mark === 1 && atQ.mark[seat] === 0 && stable(seat));
  const c = m < 0 ? -1 : atP.mark.findIndex((mark, seat) => seat !== m && mark === 0 && atQ.mark[seat] === 0 && stable(seat) && atP.state[seat] === atP.state[m] && atP.conflictSteps[seat] === atP.conflictSteps[m]);
  expect([m, c].every((seat) => seat >= 0), `경합 표시 그림을 볼 좌석이 있다(${m}, ${c})`).toBe(true);

  await page.goto('/');
  await choose(page, small);
  await expectReplayScreen(page);
  await pause(page);
  // P로 간다(End에서 Shift+←·←, 정본 §2.3 키보드)
  await stepPlayhead(page, 'End', bounds.toMs);
  let now = bounds.toMs;
  while (now - 10_000 >= P) {
    now -= 10_000;
    await stepPlayhead(page, 'Shift+ArrowLeft', now);
  }
  while (now > P) {
    now -= 1_000;
    await stepPlayhead(page, 'ArrowLeft', now);
  }

  // [상태](처음 값): 표 바닥 '경합 표시 좌석' = Node(앞뒤 1초 양 끝 포함), 범례에 '경합 표시(앞뒤 1초)'
  await expectLayer(page, '상태', 'P 처음');
  await expect.poll(() => seatTableValue(page, '경합 표시 좌석'), { message: "[상태] 표 바닥 '경합 표시 좌석'(D16)" }).toBe(atP.marks);
  expect(await legendTexts(page), '[상태] 범례').toEqual(expect.arrayContaining([CONTENTION_LEGEND, '고른 영역']));
  await nextFrames(page);
  const emptyColor = await seatPixel(page, grid, zero);
  // 경합 표시는 그림에도 있다: 같은 상태·같은 단계인 m(표시)과 c(표시 없음)의 칸이 다르다(D16, TR6-02)
  const markedAtP = await cellPixels(page, grid, m);
  const plainAtP = await cellPixels(page, grid, c);
  expect(markedAtP, `[상태] P: 경합 표시 좌석 ${m}의 칸은 표시 없는 좌석 ${c}의 칸과 다르다(D16)`).not.toEqual(plainAtP);

  // [경합]: 표·범례가 경합 단계로 바뀌고 그림도 단계 색이다(단계 0은 빈 좌석 색, 단계 1~3은 heat.1~3)
  await layerButton(page, '경합').click();
  await expectLayer(page, '경합', '[경합] P');
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.경합), { message: '[경합] 표 = Node P(D17)' }).toEqual(atP.conflict);
  expect(await seatTableValue(page, '경합 표시 좌석'), "[경합] 표 바닥에는 '경합 표시 좌석'이 없다").toBeNull();
  const conflictLegend = await legendTexts(page);
  expect(conflictLegend, '[경합] 범례 = 단계 이름 넷과 고른 영역').toEqual(expect.arrayContaining([...CONFLICT_STEPS, '고른 영역']));
  for (const label of ABANDON_STEPS) expect(conflictLegend, `[경합] 범례에 [이탈] 단계 '${label}'이 없다`).not.toContain(label);
  await expectStepColors(page, grid, conflictSeats, emptyColor, '[경합] P');
  // 경합 표시는 [상태]에만 덧그린다: [경합]에서 m과 c의 칸은 같다
  expect(await cellPixels(page, grid, m), `[경합] P: 좌석 ${m}·${c}의 칸이 같다(경합 표시는 [상태]에만)`).toEqual(await cellPixels(page, grid, c));

  // [이탈](P)
  await layerButton(page, '이탈').click();
  await expectLayer(page, '이탈', '[이탈] P');
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.이탈), { message: '[이탈] 표 = Node P(D17)' }).toEqual(atP.abandon);
  const abandonLegend = await legendTexts(page);
  expect(abandonLegend, '[이탈] 범례 = 단계 이름 넷과 고른 영역').toEqual(expect.arrayContaining([...ABANDON_STEPS, '고른 영역']));
  for (const label of CONFLICT_STEPS) expect(abandonLegend, `[이탈] 범례에 [경합] 단계 '${label}'이 없다`).not.toContain(label);
  await expectStepColors(page, grid, abandonSeats, emptyColor, '[이탈] P');
  // [경합]의 단계 0 좌석은 [이탈]에서 단계 1 이상이라 다시 칠해졌다(TR6-03)
  expect(await seatPixel(page, grid, conflictSeats[0]), '[이탈]은 [경합] 색을 쓰지 않는다').not.toEqual(emptyColor);

  // [경합]에서 Shift+→로 Q = P + 10초: 표가 그 시각까지 누적한 값으로 바뀐다
  await layerButton(page, '경합').click();
  await expectLayer(page, '경합', '[경합] Q');
  await stepPlayhead(page, 'Shift+ArrowRight', Q);
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.경합), { message: '[경합] 표 = Node Q(재생 시각까지 누적)' }).toEqual(atQ.conflict);

  // [이탈](Q). 이어 상자로 구역 [0, 1]을 골라도 [이탈] 표는 그대로이고 바닥 '구역 조건 밖 좌석'만 바뀐다(레이어 값은 조건과 상관없다)
  await layerButton(page, '이탈').click();
  await expectLayer(page, '이탈', '[이탈] Q');
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.이탈), { message: '[이탈] 표 = Node Q' }).toEqual(atQ.abandon);
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석')).toBe(0);
  expect(await legendTexts(page), '구역 조건이 없으면 범례에 흐림이 없다').not.toContain('구역 조건 밖(흐림)');
  await dragMap(page, { x: ROWS_8_9.x0, y: ROWS_8_9.y0 }, { x: ROWS_8_9.x1, y: ROWS_8_9.y1 });
  await expect.poll(() => checkedSections(page), { message: '[이탈]에서도 상자가 구역 조건이 된다' }).toEqual(S);
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석'), { message: "[이탈] 표 바닥 '구역 조건 밖 좌석'" }).toBe(333);
  expect(await layerRowsOf(page, LAYER_TABLE.이탈), '구역 조건은 [이탈] 값을 바꾸지 않는다').toEqual(atQ.abandon);
  // 구역 조건이 있으면 범례에 '구역 조건 밖(흐림)'(계획 §18.4, 시험 리뷰 TR6-05)
  expect(await legendTexts(page), "[이탈] 구역 조건: 범례에 '구역 조건 밖(흐림)'").toEqual(expect.arrayContaining(['구역 조건 밖(흐림)', '고른 영역']));

  // 교차 필터의 다른 조건(결과 'HELD')도 레이어 값을 바꾸지 않는다(정본 §2.1, 시험 리뷰 TR6-01). 조건이 실제로 걸렸는지는 요약이 바뀌는지로 먼저 본다
  const summaryTable = page.getByRole('table', { name: '고른 범위 요약(표로 보기)' });
  const summaryBefore = await cellsOf(summaryTable);
  await page.getByRole('region', { name: '교차 필터' }).getByRole('group', { name: '결과', exact: true }).getByRole('checkbox', { name: 'HELD', exact: true }).check();
  await expect.poll(() => cellsOf(summaryTable), { message: "결과 'HELD' 조건이 요약을 바꾼다" }).not.toEqual(summaryBefore);
  expect(await layerRowsOf(page, LAYER_TABLE.이탈), "결과 'HELD' 조건은 [이탈] 값을 바꾸지 않는다").toEqual(atQ.abandon);
  // [경합]도 조건과 상관없다
  await layerButton(page, '경합').click();
  await expectLayer(page, '경합', '[경합] 구역·결과 조건');
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.경합), { message: '구역·결과 조건은 [경합] 값을 바꾸지 않는다' }).toEqual(atQ.conflict);

  // '상태'로 돌아오면 좌석 상태 표가 다시 보이고 바닥 '경합 표시 좌석' = Node Q
  await layerButton(page, '상태').click();
  await expectLayer(page, '상태', '[상태]로 돌아옴');
  await expect.poll(() => seatTableValue(page, '경합 표시 좌석'), { message: "[상태] Q의 '경합 표시 좌석'" }).toBe(atQ.marks);
  await expect.poll(() => seatTableValue(page, '구역 조건 밖 좌석')).toBe(333);
  // Q에서는 m의 경합 표시가 없다: m의 칸이 P와 다르고 c의 칸과 같으며, c의 칸은 P와 같다(TR6-02)
  await expect.poll(() => cellPixels(page, grid, m), { message: `[상태] Q: 좌석 ${m}의 경합 표시가 사라진다` }).not.toEqual(markedAtP);
  expect(await cellPixels(page, grid, c), `[상태] Q: 좌석 ${c}의 칸은 P와 같다`).toEqual(plainAtP);
  expect(await cellPixels(page, grid, m), `[상태] Q: 좌석 ${m}·${c}의 칸이 같다`).toEqual(plainAtP);

  // 좌석맵 [고르기 지우기]로 구역 조건을 지우면 범례의 '구역 조건 밖(흐림)'이 없어진다(TR6-05)
  await seatRegion(page).getByRole('button', { name: '고르기 지우기', exact: true }).click();
  await expect.poll(() => checkedSections(page)).toEqual([]);
  expect(await legendTexts(page), "구역 조건을 지우면 범례에 '구역 조건 밖(흐림)'이 없다").not.toContain('구역 조건 밖(흐림)');
});

test('FX-T8 ⑬ 레이어 단추는 눌림 상태로 고른 레이어를 알리고 키보드로 바뀌며 [경합]·[이탈]에서도 세 크기 axe 위반이 0이다', async ({ page }, testInfo) => {
  const files = smallFiles(testInfo);
  await page.goto('/');
  await choose(page, files.small);
  await expectReplayScreen(page);
  await pause(page);

  // 좌석맵 영역 안 묶음 '레이어'에 단추 셋, 처음에는 '상태'만 눌려 있다(D15)
  for (const name of LAYERS) await expect(layerButton(page, name), `묶음 '레이어'에 '${name}' 단추가 있다(D15)`).toBeVisible();
  await expectLayer(page, '상태', '처음');

  // '경합'에 초점을 두고 Space → '경합'만 눌리고 표 이름이 바뀐다
  await layerButton(page, '경합').focus();
  await page.keyboard.press('Space');
  await expectLayer(page, '경합', 'Space');
  // '이탈'에 초점을 두고 Enter
  await layerButton(page, '이탈').focus();
  await page.keyboard.press('Enter');
  await expectLayer(page, '이탈', 'Enter');

  // 세 크기에서 [경합]·[이탈]을 고른 화면의 axe(1차와 같은 태그·제외)
  for (const [label, viewport] of [
    ['1440', DESKTOP],
    ['1024', TABLET],
    ['375', PHONE],
  ]) {
    await page.setViewportSize(viewport);
    for (const name of ['경합', '이탈']) {
      await layerButton(page, name).click();
      await expectLayer(page, name, `${label} ${name}`);
      expect(await axeViolations(page), `${label} [${name}]: axe`).toEqual([]);
    }
  }

  // 운영 빌드 연구 원천(1차 대역, 좌석 s의 구역 1 + (s mod 3))도 [이탈] 표 = Node(시간창 끝). WebKit 시간 때문에 ㉚에서 옮겼다(감독 결정, 시험 리뷰 TR6-06)
  await page.setViewportSize(DESKTOP);
  const research = nodeJob({ kind: 'operating', source: 'RESEARCH', dir: testInfo.outputPath('research'), eventId: EVENT_ID, stages: STAGES });
  const researchLayers = nodeJob({ kind: 'layers', path: research.path, source: 'RESEARCH', playheads: [600_000] });
  const [researchEnd] = researchLayers.at;
  expect(researchLayers.bounds.toMs).toBe(600_000);
  expect(researchEnd.abandon.filter(([, count]) => count > 0).length, '연구 원천 [이탈]에 단계가 둘 이상').toBeGreaterThan(1);
  const body = readFileSync(research.path);
  await page.route('**/v1/ops/research-exports/*', (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'application/vnd.apache.arrow.file', 'cache-control': 'no-store' }, body }),
  );
  await page.goto(`/operating.html?event=${EVENT_ID}&export=${EXPORT_ID}`);
  await expect(page.locator('main#main').getByRole('slider', { name: '재생 위치' })).toBeVisible({ timeout: 60_000 });
  await pause(page);
  await stepPlayhead(page, 'End', 600_000);
  await layerButton(page, '이탈').click();
  await expectLayer(page, '이탈', '운영 연구 원천');
  await expect.poll(() => layerRowsOf(page, LAYER_TABLE.이탈), { message: '운영 연구 원천 [이탈] 표 = Node' }).toEqual(researchEnd.abandon);
});
