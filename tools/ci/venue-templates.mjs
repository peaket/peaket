// 실제 공연장의 구역 구성을 따른 좌석맵 템플릿을 만든다(ADR-0609). 결과는 seed/seatmap-templates/venue-*.json과 파트너 앱의 개략도 SVG다.
// 구역 이름·층·차례와 총 좌석 수는 공개된 사실에서 가져오고, 도형은 여기서 직접 그린다. 공연장이 준 도면이 아니므로 출발점으로만 쓴다.
// 쓰는 법(저장소 뿌리): node tools/ci/venue-templates.mjs [--write]. --write가 없으면 파일이 이 도구의 결과와 같은지만 본다
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const JSON_DIR = new URL('../../services/core-svc/seed/seatmap-templates/', import.meta.url);
const SVG_DIR = new URL('../../apps/partner/public/seatmap-templates/', import.meta.url);
const RAD = Math.PI / 180;
/** 에디터의 arcPoints와 같은 간격이라야 다시 고칠 때 모양이 튀지 않는다 */
const ARC_STEP_DEG = 5;
/** 구역 사이 통로(cm) */
const AISLE = 120;
const TIERS = [
  { tierId: 'R', name: 'R석', price: 150_000 },
  { tierId: 'S', name: 'S석', price: 130_000 },
  { tierId: 'A', name: 'A석', price: 100_000 },
];

const round = ([x, y]) => [Math.round(x), Math.round(y)];
const normDeg = (deg) => ((Math.round(deg) % 360) + 360) % 360;
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** 축에 맞은 네모는 에디터에서 크기 손잡이로 고칠 수 있게 사각형으로 둔다 */
const kindOf = (p) => (p.length === 4 && p[0][1] === p[1][1] && p[1][0] === p[2][0] && p[2][1] === p[3][1] && p[3][0] === p[0][0] ? 'RECT' : 'POLYGON');

function area(points) {
  let twice = 0;
  points.forEach(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    twice += x * ny - nx * y;
  });
  return Math.abs(twice) / 2;
}

/** 다각형 구역 하나. facing이 없으면 위쪽(무대가 위에 있다)을 본다 */
const block = (level, tierId, name, points, facing = 270) => ({ level, tierId, name, facing, shape: { points: points.map(round) } });

function arcPoints({ cx, cy, innerRadius, outerRadius, startAngle, endAngle }) {
  const n = Math.max(1, Math.ceil((endAngle - startAngle) / ARC_STEP_DEG));
  const ring = (r) => Array.from({ length: n + 1 }, (_, i) => {
    const t = (startAngle + ((endAngle - startAngle) * i) / n) * RAD;
    return round([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  });
  return [...ring(outerRadius), ...ring(innerRadius).reverse()];
}

/** 둥근 관람석 한 층. 오른쪽 위(from도)에서 아래를 지나 왼쪽 위(to도)까지 같은 각으로 나눈다. null은 비우는 칸이다 */
function bowl(level, tierId, [cx, cy], [innerRadius, outerRadius], [from, to], names) {
  const step = (to - from) / names.length;
  const gap = AISLE / 2 / innerRadius / RAD;
  return names.flatMap((name, i) => {
    if (name === null) return [];
    const arc = { cx, cy, innerRadius, outerRadius, startAngle: Math.round((from + step * i + gap) * 10) / 10, endAngle: Math.round((from + step * (i + 1) - gap) * 10) / 10 };
    return [{ level, tierId, name, facing: from + step * (i + 0.5) + 180, shape: { kind: 'ARC_BAND', points: arcPoints(arc), arc } }];
  });
}

/** 모서리를 깎은 네모 관람석 한 층. 변마다 이름 목록을 준다(오른쪽 위에서 시계 방향) */
function octagon(level, tierId, [cx, cy], { w, h, cut, depth }, sides) {
  // 바깥 팔각형은 변마다 depth만큼 떨어진 평행선이다
  const cornerAt = (d) => {
    const c = cut + d * (2 - Math.SQRT2);
    const [x, y] = [w + d, h + d];
    return [[x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c], [-x + c, -y], [x - c, -y]].map(([a, b]) => [cx + a, cy + b]);
  };
  const [inner, outer] = [cornerAt(0), cornerAt(depth)];
  return sides.flatMap(({ side, names, facing }) => {
    const [a, b, A, B] = [inner[side], inner[(side + 1) % 8], outer[side], outer[(side + 1) % 8]];
    const at = (p, q, t, shift) => {
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const u = t + shift / len;
      return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
    };
    return names.map((name, i) => {
      const [t0, t1] = [i / names.length, (i + 1) / names.length];
      return block(level, tierId, name, [at(a, b, t0, AISLE / 2), at(A, B, t0, AISLE / 2), at(A, B, t1, -AISLE / 2), at(a, b, t1, -AISLE / 2)], facing);
    });
  });
}

/** 가로로 나란한 네모 구역들 */
const rowOf = (level, tierId, y, h, cols) => cols.map(([name, x, w]) => block(level, tierId, name, rect(x, y, w, h)));
const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}구역`);
const zones = (prefix, from, to, pad = 0) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(pad, '0')}구역`);

const SIDE = { right: 0, bottomRight: 1, bottom: 2, bottomLeft: 3, left: 4, topLeft: 5, top: 6, topRight: 7 };

function kspo() {
  const c = [7000, 4900];
  return {
    canvas: { width: 14_000, height: 11_400 },
    stage: rect(4900, 700, 4200, 1500),
    sections: [
      ...rowOf('플로어', 'R', 2700, 1900, [['F1구역', 4900, 2000], ['F2구역', 7100, 2000]]),
      ...rowOf('플로어', 'R', 4800, 1900, [['F3구역', 4900, 2000], ['F4구역', 7100, 2000]]),
      ...bowl('1층', 'S', c, [3000, 4200], [-22, 202], numbers(1, 15)),
      ...bowl('2층', 'A', c, [4500, 6200], [-22, 202], numbers(24, 43)),
    ],
  };
}

function gocheok() {
  const c = [11_400, 5600];
  const x = (v) => c[0] + v;
  const pair = (y, h, w, list) => list.flatMap(([left, right, off]) => [block('플로어', 'R', left, rect(x(-off - w), y, w, h)), block('플로어', 'R', right, rect(x(off), y, w, h))]);
  return {
    canvas: { width: 22_800, height: 17_000 },
    stage: [[x(-3600), 600], [x(3600), 600], [x(3600), 1700], [x(450), 1700], [x(450), 4500], [x(900), 4500], [x(900), 5200], [x(-900), 5200], [x(-900), 4500], [x(-450), 4500], [x(-450), 1700], [x(-3600), 1700]],
    sections: [
      ...pair(2200, 2100, 780, [['F4구역', 'F5구역', 570], ['F3구역', 'F6구역', 1430], ['F2구역', 'F7구역', 2290], ['F1구역', 'F8구역', 3150]]),
      ...pair(5400, 1900, 780, [['F12구역', 'F13구역', 60], ['F11구역', 'F14구역', 1020], ['F10구역', 'F15구역', 1880], ['F9구역', 'F16구역', 2740]]),
      ...pair(7450, 1300, 780, [['F18구역', 'F19구역', 1020]]),
      ...pair(7450, 850, 780, [['F17구역', 'F20구역', 1880]]),
      ...bowl('1층', 'S', c, [3900, 4400], [45, 135], zones('D', 1, 7, 3)),
      ...bowl('1층', 'S', c, [4700, 6000], [-24, 204], [...numbers(101, 107), ...zones('T', 1, 7, 2), ...numbers(108, 114)]),
      ...bowl('2층', 'S', c, [6200, 7300], [-20, 200], [...numbers(201, 205), ...zones('T', 11, 17), ...numbers(206, 210)]),
      ...bowl('3층', 'A', c, [7600, 8300], [0, 180], numbers(301, 322)),
      ...bowl('4층', 'A', c, [8600, 11_000], [0, 180], numbers(401, 424)),
    ],
  };
}

function inspire() {
  const c = [7600, 7400];
  const s = (side, names, facing) => ({ side: SIDE[side], names, facing });
  return {
    canvas: { width: 15_200, height: 15_000 },
    stage: rect(5700, 4100, 3800, 1100),
    sections: [
      ...rowOf('플로어', 'R', 5500, 2100, [['F1구역', 5700, 1180], ['F2구역', 7010, 1180], ['F3구역', 8320, 1180]]),
      ...rowOf('플로어', 'R', 7750, 2100, [['F4구역', 5700, 1180], ['F5구역', 7010, 1180], ['F6구역', 8320, 1180]]),
      ...octagon('1층', 'S', c, { w: 2300, h: 3000, cut: 900, depth: 1500 }, [s('right', numbers(101, 105), 180), s('bottomRight', numbers(106, 106), 225), s('bottom', numbers(107, 109), 270), s('bottomLeft', numbers(110, 110), 315), s('left', [...numbers(111, 115)], 0)]),
      ...octagon('2층', 'S', c, { w: 4100, h: 4800, cut: 1950, depth: 1150 }, [s('right', numbers(201, 205), 180), s('bottomRight', numbers(206, 206), 225), s('bottom', numbers(207, 209), 270), s('bottomLeft', numbers(210, 210), 315), s('left', numbers(211, 215), 0), s('topLeft', numbers(216, 216), 45), s('top', numbers(217, 219), 90), s('topRight', numbers(220, 220), 135)]),
      ...octagon('3층', 'A', c, { w: 5550, h: 6050, cut: 2700, depth: 1200 }, [s('bottom', numbers(308, 309), 270), s('bottomLeft', numbers(310, 310), 315), s('left', numbers(311, 315), 0), s('topLeft', numbers(316, 316), 45), s('top', numbers(317, 319), 90), s('topRight', numbers(320, 320), 135)]),
    ],
  };
}

function jamsil() {
  const c = [6400, 3900];
  return {
    canvas: { width: 12_800, height: 10_000 },
    stage: [[4500, 700], [8300, 700], [8300, 1600], [6700, 1600], [6700, 3600], [7100, 3600], [7100, 4400], [5700, 4400], [5700, 3600], [6100, 3600], [6100, 1600], [4500, 1600]],
    sections: [
      block('플로어', 'R', 'F1구역', [[4500, 1900], [5950, 1900], [5950, 3450], [5550, 3450], [5550, 5300], [4500, 5300]]),
      block('플로어', 'R', 'F2구역', [[6850, 1900], [8300, 1900], [8300, 5300], [7250, 5300], [7250, 3450], [6850, 3450]]),
      ...bowl('2층', 'S', c, [2900, 4100], [-8, 188], numbers(9, 18)),
      ...bowl('3층', 'A', c, [4350, 5800], [-8, 188], numbers(27, 36)),
    ],
  };
}

function handball() {
  const c = [5000, 2900];
  return {
    canvas: { width: 10_000, height: 7800 },
    stage: rect(3400, 600, 3200, 900),
    sections: [
      ...rowOf('플로어', 'R', 1800, 2300, [['F1구역', 3400, 980], ['F2구역', 4510, 980], ['F3구역', 5620, 980]]),
      ...bowl('1층', 'S', c, [2150, 3050], [-14, 194], [...numbers(3, 8), null, ...numbers(10, 15)]),
      ...bowl('2층', 'A', c, [3350, 4500], [-14, 194], numbers(30, 43)),
    ],
  };
}

function jangchung() {
  const c = [4600, 2900];
  return {
    canvas: { width: 9200, height: 7600 },
    stage: rect(3000, 500, 3200, 900),
    sections: [
      ...rowOf('플로어', 'R', 1700, 2100, [['F1구역', 3000, 980], ['F2구역', 4110, 980], ['F3구역', 5220, 980]]),
      ...bowl('1층', 'S', c, [1550, 2150], [50, 130], ['O1구역', 'P1구역', 'A1구역', 'B1구역']),
      ...bowl('2층', 'S', c, [2450, 4100], [-24, 204], ['L2구역', 'M2구역', 'N2구역', 'O2구역', 'P2구역', 'A2구역', 'B2구역', 'C2구역', 'D2구역', 'E2구역']),
    ],
  };
}

function olympicHall() {
  const mirror = (points) => points.map(([x, y]) => [7000 - x, y]).reverse();
  const both = (level, tierId, [left, right], points, facing) => [block(level, tierId, left, points, facing), block(level, tierId, right, mirror(points), 180 - facing)];
  return {
    canvas: { width: 7000, height: 6200 },
    stage: rect(2500, 300, 2000, 800),
    sections: [
      ...rowOf('플로어', 'R', 1350, 950, [['F1구역', 2520, 920], ['F2구역', 3560, 920]]),
      ...rowOf('플로어', 'R', 2420, 950, [['F3구역', 2520, 920], ['F4구역', 3560, 920]]),
      ...both('1층', 'S', ['1층 G', '1층 H'], [[1480, 1350], [2100, 1350], [1480, 1850]], 0),
      ...both('1층', 'S', ['1층 B1', '1층 D1'], [[1480, 2000], [1900, 1650], [2380, 1650], [2380, 2950], [1480, 2450]], 0),
      ...both('1층', 'S', ['1층 B2', '1층 D2'], [[1480, 2600], [2380, 3100], [2380, 3750], [2000, 4050], [1480, 3500]], 330),
      block('1층', 'S', '1층 C1', [[2150, 4180], [2900, 4180], [2900, 4680], [2150, 4680], [1950, 4430]]),
      block('1층', 'S', '1층 C2', rect(3020, 4180, 960, 500)),
      block('1층', 'S', '1층 C3', [[4100, 4180], [4850, 4180], [5050, 4430], [4850, 4680], [4100, 4680]]),
      ...both('2층', 'A', ['2층 A1', '2층 E1'], rect(500, 1350, 860, 520), 0),
      ...both('2층', 'A', ['2층 A2', '2층 E2'], rect(420, 1990, 940, 620), 0),
      ...both('2층', 'A', ['2층 A3', '2층 E3'], rect(420, 2730, 940, 620), 0),
      ...both('2층', 'A', ['2층 A4', '2층 E4'], [[520, 3470], [1360, 3470], [1360, 4150], [760, 4150]], 0),
      block('2층', 'A', '2층 C1', rect(1700, 4900, 1200, 900)),
      block('2층', 'A', '2층 C2', rect(3020, 4900, 960, 900)),
      block('2층', 'A', '2층 C3', rect(4100, 4900, 1200, 900)),
    ],
  };
}

function bluesquare() {
  return {
    canvas: { width: 4600, height: 4300 },
    stage: rect(1000, 200, 2600, 500),
    sections: [
      block('1층', 'R', 'A구역', [[600, 950], [1250, 950], [1250, 2150], [200, 2150], [200, 1500]]),
      block('1층', 'R', 'B구역', rect(1400, 950, 1800, 1200)),
      block('1층', 'R', 'C구역', [[3350, 950], [4000, 950], [4400, 1500], [4400, 2150], [3350, 2150]]),
      block('1층', 'S', 'D구역', [[400, 2300], [1650, 2300], [1650, 2900], [200, 2900], [200, 2480]]),
      block('1층', 'S', 'E구역', [[2950, 2300], [4200, 2300], [4400, 2480], [4400, 2900], [2950, 2900]]),
      block('2층', 'A', 'X구역', [[250, 3250], [1300, 3250], [1300, 4050], [700, 4050], [250, 3500]]),
      block('2층', 'A', 'Y구역', [[1650, 3250], [2950, 3250], [3150, 3650], [3150, 4050], [1450, 4050], [1450, 3650]]),
      block('2층', 'A', 'Z구역', [[3300, 3250], [4350, 3250], [4350, 3500], [3900, 4050], [3300, 4050]]),
    ],
  };
}

function peaceHall() {
  // 무대를 보고 오른쪽이 A다. 층마다 가운데로 갈수록 좁아지는 다섯 갈래
  const floor = (level, tierId, y, h, [top, bottom]) => {
    const edges = [-1, -0.62, -0.22, 0.22, 0.62, 1];
    const at = (half, e) => 4600 + half * e;
    return ['E', 'D', 'C', 'B', 'A'].map((name, i) =>
      block(level, tierId, `${level} ${name}`, [[at(top, edges[i]) + 60, y], [at(top, edges[i + 1]) - 60, y], [at(bottom, edges[i + 1]) - 60, y + h], [at(bottom, edges[i]) + 60, y + h]]));
  };
  return {
    canvas: { width: 9200, height: 8000 },
    stage: rect(2700, 300, 3800, 900),
    sections: [...floor('1층', 'R', 1500, 2100, [3000, 3900]), ...floor('2층', 'S', 3900, 1800, [3700, 4200]), ...floor('3층', 'A', 6000, 1600, [4000, 4300])],
  };
}

/** 그린 비율은 그대로 두고 크기만 좌석 수에 맞춘다. 크면 앞줄만 차고 뒤가 빈다 */
function scaled({ canvas, stage, sections }, k) {
  const pt = ([x, y]) => round([x * k, y * k]);
  const len = (v) => Math.round(v * k);
  const shapeOf = ({ arc, points }) => {
    if (!arc) {
      const next = points.map(pt);
      return { kind: kindOf(next), points: next };
    }
    const next = { ...arc, cx: len(arc.cx), cy: len(arc.cy), innerRadius: len(arc.innerRadius), outerRadius: len(arc.outerRadius) };
    return { kind: 'ARC_BAND', points: arcPoints(next), arc: next };
  };
  return { canvas: { width: len(canvas.width), height: len(canvas.height) }, stage: stage.map(pt), sections: sections.map((s) => ({ ...s, shape: shapeOf(s.shape) })) };
}

const VENUES = [
  { n: 0xb1, code: 'KSPO-DOME', name: 'KSPO DOME(올림픽체조경기장)', family: 'ARENA', seats: 11_000, note: '공개된 총 좌석은 15,000석(무대 뒤 포함)입니다. 기본값은 무대 뒤를 뺀 추정입니다', plan: scaled(kspo(), 0.97) },
  { n: 0xb2, code: 'GOCHEOK-SKYDOME', name: '고척스카이돔', family: 'DOME', seats: 16_600, note: '공개된 총 좌석은 16,601석이고 행사마다 달라집니다', plan: scaled(gocheok(), 0.72) },
  { n: 0xb3, code: 'INSPIRE-ARENA', name: '인스파이어 아레나', family: 'ARENA', seats: 15_000, note: '공개된 총 좌석은 15,000석입니다. 무대 뒤를 팔지 않으면 줄여 주세요', plan: scaled(inspire(), 0.82) },
  { n: 0xb4, code: 'JAMSIL-ARENA', name: '잠실실내체육관', family: 'ARENA', seats: 7000, note: '공개된 총 좌석은 약 11,000석(무대 뒤 포함)입니다. 기본값은 무대 뒤를 뺀 추정입니다', plan: scaled(jamsil(), 0.91) },
  { n: 0xb5, code: 'OLYMPIC-HANDBALL', name: '올림픽공원 핸드볼경기장', family: 'ARENA', seats: 4000, note: '공개된 총 좌석은 약 5,000석(무대 뒤 포함)입니다. 기본값은 무대 뒤를 뺀 추정입니다', plan: scaled(handball(), 0.89) },
  { n: 0xb6, code: 'JANGCHUNG-ARENA', name: '장충체육관', family: 'ARENA', seats: 3500, note: '공개된 총 좌석은 4,507석이고 공연은 약 3,500명입니다', plan: scaled(jangchung(), 0.83) },
  { n: 0xb7, code: 'OLYMPIC-HALL', name: '올림픽공원 올림픽홀', family: 'HALL', seats: 2450, note: '공개된 고정 좌석은 2,452석입니다', plan: scaled(olympicHall(), 0.89) },
  { n: 0xb8, code: 'BLUESQUARE-WON', name: '블루스퀘어 우리WON뱅킹홀', family: 'HALL', seats: 1300, note: '공개된 좌석은 약 1,300석입니다', plan: scaled(bluesquare(), 0.85) },
  { n: 0xb9, code: 'PEACE-HALL', name: '경희대학교 평화의전당', family: 'THEATER', seats: 4500, note: '공개된 총 좌석은 약 4,500석입니다', plan: scaled(peaceHall(), 0.76) },
];

/** 총 좌석을 구역 넓이 비율로 나눈다. 나머지는 소수부가 큰 구역부터 하나씩 */
function capacities(sections, total) {
  const areas = sections.map((s) => area(s.shape.points));
  const sum = areas.reduce((a, b) => a + b, 0);
  const exact = areas.map((a) => (total * a) / sum);
  const out = exact.map(Math.floor);
  const order = exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const rest = total - out.reduce((a, b) => a + b, 0);
  for (const [, i] of order.slice(0, rest)) out[i] += 1;
  return out;
}

function templateOf({ n, code, name, family, seats, note, plan }) {
  const slug = `venue-${code.toLowerCase()}`;
  const levels = new Set(plan.sections.map((s) => s.level));
  const each = capacities(plan.sections, seats);
  return {
    slug,
    json: {
      templateId: `a0000000-0000-4000-8000-0000000000${n.toString(16)}`,
      code, name, family,
      venueName: name,
      capacityNote: note,
      defaultCapacity: seats,
      levelCount: levels.size,
      summary: `${[...levels].join('·')} · 약 ${seats.toLocaleString('ko-KR')}석`,
      variants: [],
      schematicUrl: `https://partner.peaket.example/seatmap-templates/${slug}.svg`,
      version: 1,
      canvas: plan.canvas,
      stage: [{ kind: kindOf(plan.stage), name: '무대', points: plan.stage }],
      sections: plan.sections.map((s, i) => ({
        sectionId: `s${i + 1}`,
        name: s.name,
        level: s.level,
        tierId: s.tierId,
        shape: s.shape,
        fillRule: { method: 'COUNT', rowShape: 'STRAIGHT', facingDeg: normDeg(s.facing), seatSpacingCm: 50, rowSpacingCm: 80, aisles: 0, aisleWidthCm: AISLE, rowLabel: 'NUMBER', firstNumber: 1, numberFrom: 'LEFT' },
        defaultCapacity: each[i],
      })),
      priceTiers: TIERS,
    },
  };
}

const FILL = { R: '#c7d7f5', S: '#dfe8f5', A: '#eef2f8' };
function schematic({ name, canvas, stage, sections }) {
  const line = Math.round(canvas.width / 400);
  const poly = (points, fill, stroke) => `<polygon points="${points.map((p) => p.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="${line}"/>`;
  const [xs, ys] = [stage[0].points.map((p) => p[0]), stage[0].points.map((p) => p[1])];
  const top = Math.min(...ys);
  const size = Math.round(canvas.width / 32);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas.width} ${canvas.height}" role="img" aria-label="${name} 개략도"><rect width="${canvas.width}" height="${canvas.height}" fill="#f7f9fc"/>${sections.map((s) => poly(s.shape.points, FILL[s.tierId], '#9aa9bd')).join('')}${poly(stage[0].points, '#45556b', '#45556b')}<text x="${(Math.min(...xs) + Math.max(...xs)) / 2}" y="${top + size * 1.3}" font-size="${size}" font-weight="700" text-anchor="middle" fill="#ffffff">무대</text></svg>\n`;
}

const isCheck = !process.argv.includes('--write');
const stale = [];
for (const venue of VENUES) {
  const { slug, json } = templateOf(venue);
  for (const [url, text] of [[new URL(`${slug}.json`, JSON_DIR), `${JSON.stringify(json, null, 2)}\n`], [new URL(`${slug}.svg`, SVG_DIR), schematic(json)]]) {
    if (!isCheck) writeFileSync(url, text);
    else if (readFileSync(url, 'utf8').replace(/\r\n/g, '\n') !== text) stale.push(fileURLToPath(url));
  }
}
if (stale.length > 0) {
  console.error(`생성기와 다른 파일: ${stale.join(', ')}\nnode tools/ci/venue-templates.mjs --write로 다시 만든다`);
  process.exit(1);
}
console.log(`공연장 템플릿 ${VENUES.length}종 ${isCheck ? '확인' : '만듦'}`);
