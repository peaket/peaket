// 작업 스레드가 하는 계산(ADR-0622). 스레드(cpu-task-thread.ts)와 그 자리 실행(inlineCpuTasks)이 함께 쓴다.
// 스레드는 일마다 새로 뜨므로 계약 모델 전체가 아니라 쓰는 모델 하나만 싣는다.
import { SeatMapLayout } from '@peaket/contracts/openapi/model/seatMapLayout.zod';
import { checkSeatmap } from '@peaket/validation/seatmap-checks';
import type { LayoutReview } from '../domain/cpu-tasks.js';
import { type MemberLines, readMemberLines, type UploadRejection } from '../domain/sale-eligibility.js';
import { type CheckedLayout, countRaw, fillSeatIds, layoutCounts, parseLayoutJson, recheckLayout, unusableAsMap } from '../domain/seatmap-import.js';

export type CpuTask = { name: 'member-lines' | 'review-layout'; bytes: Uint8Array };

/** 회원 코드 목록은 글자 수가 같아 이어 붙인 글 하나로 넘긴다(50만 개의 글을 하나씩 복사하지 않게) */
export type MemberLinesReply = UploadRejection | (Omit<MemberLines, 'codes'> & { codes: Uint8Array });
export type CpuTaskReply = MemberLinesReply | LayoutReview;

const CODE_LENGTH = 'XXX-XXXX'.length;

export function runCpuTask(task: CpuTask): CpuTaskReply {
  return task.name === 'member-lines' ? packed(readMemberLines(task.bytes)) : reviewLayout(task.bytes);
}

function packed(r: MemberLines | UploadRejection): MemberLinesReply {
  return typeof r === 'string' ? r : { ...r, codes: new TextEncoder().encode(r.codes.join('')) };
}

export function unpacked(r: MemberLinesReply): MemberLines | UploadRejection {
  if (typeof r === 'string') return r;
  const text = Buffer.from(r.codes.buffer, r.codes.byteOffset, r.codes.byteLength).toString('latin1');
  return { ...r, codes: Array.from({ length: text.length / CODE_LENGTH }, (_, i) => text.slice(i * CODE_LENGTH, (i + 1) * CODE_LENGTH)) };
}

/**
 * 해석 작업의 답을 그대로 믿지 않고 다시 본다(ADR-0257 결정 8): 금지한 키, 개수 상한, 계약 모양, 좌표·글자·겹침, 업무 경고.
 * 개수 상한은 스키마보다 먼저 본다(스키마에 맞지 않는 거대한 배치도 개수로 거절한다)
 */
function reviewLayout(bytes: Uint8Array): LayoutReview {
  const doc = parseLayoutJson(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8'));
  if (doc === 'invalid') return { kind: 'invalid' };
  const over = countRaw(doc);
  if (over) return { kind: 'too-many', code: over };
  const r = SeatMapLayout.safeParse(fillSeatIds(doc));
  if (!r.success) return { kind: 'invalid' };
  const layout = r.data as CheckedLayout;
  const warnings = checkSeatmap(layout);
  return { kind: 'reviewed', layoutJson: new TextEncoder().encode(JSON.stringify(layout)), errors: [...recheckLayout(layout), ...unusableAsMap(layout, warnings)], warnings, ...layoutCounts(layout) };
}

/** 답에 든 바이트의 버퍼들. 스레드가 복사하지 않고 넘긴다 */
export function buffersOf(reply: CpuTaskReply): ArrayBuffer[] {
  if (typeof reply === 'string') return [];
  return Object.values(reply).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer as ArrayBuffer] : []));
}
