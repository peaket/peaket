// 연구 내보내기의 좌석 번호 원천: 좌석맵 판 파일(PEAKET_SEATMAP_DIR의 {회차 ID}.json, docs/features/seat-hold.md §2 '운영 좌석맵 판').
// purchase-svc·realtime-gw가 읽는 것과 같은 파일이고 개인정보가 없다. 실버에는 좌석 ID만 있어 번호를 여기서 얻는다(ADR-0526).
// 구역 번호는 파일의 구역 차례다(좌석 델타의 구역 색인과 같다).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface ResearchSeatLayout {
  readonly seatCount: number;
  readonly sectionCount: number;
  readonly seats: ReadonlyMap<string, { readonly index: number; readonly section: number }>;
}

export interface ResearchSeatLayouts {
  /** 그 회차의 좌석맵 판. 파일이 없거나 모양이 틀리면 던진다 */
  load(eventId: string): Promise<ResearchSeatLayout>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_SECTIONS = 65_535;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const invalid = (): Error => new Error('research-layout-invalid');

export function parseResearchSeatLayout(raw: unknown): ResearchSeatLayout {
  const layout = isObject(raw) ? raw.layout : undefined;
  const sections = isObject(layout) ? layout.sections : undefined;
  if (!Array.isArray(sections) || sections.length === 0 || sections.length > MAX_SECTIONS) throw invalid();
  const seats = new Map<string, { index: number; section: number }>();
  let seatCount = 0;
  sections.forEach((s: unknown, section: number) => {
    if (!isObject(s)) throw invalid();
    if (s.seatIndexRange === undefined) return;
    const range = s.seatIndexRange;
    if (!isObject(range) || !isIndex(range.from) || !isIndex(range.to) || range.from > range.to) throw invalid();
    seatCount = Math.max(seatCount, range.to + 1);
    const list = s.seats ?? [];
    if (!Array.isArray(list)) throw invalid();
    for (const seat of list as unknown[]) {
      if (!isObject(seat) || typeof seat.seatId !== 'string' || !isIndex(seat.index) || seat.index < range.from || seat.index > range.to) throw invalid();
      if (seats.has(seat.seatId)) throw invalid();
      seats.set(seat.seatId, { index: seat.index, section });
    }
  });
  if (seats.size === 0) throw invalid();
  return { seatCount, sectionCount: sections.length, seats };
}

export class FileResearchSeatLayouts implements ResearchSeatLayouts {
  constructor(private readonly dir: string) {}

  async load(eventId: string): Promise<ResearchSeatLayout> {
    // 회차 ID가 UUID 글일 때만 파일에 닿는다(경로를 벗어나는 값을 막는다)
    if (!UUID.test(eventId)) throw invalid();
    let text: string;
    try {
      text = await readFile(join(this.dir, `${eventId}.json`), 'utf8');
    } catch {
      throw new Error('research-layout-unavailable');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw invalid();
    }
    return parseResearchSeatLayout(raw);
  }
}
