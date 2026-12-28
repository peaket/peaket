// 손으로 확인할 좌석맵 파일(tools/local/seatmap-samples)이 적어 둔 결과대로 되는지 본다(ADR-0638). 해석기와 다시 보기를 이어 부른다.
import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { runCpuTask } from '../src/modules/catalog/adapters/cpu-task-run.js';
import type { LayoutReview } from '../src/modules/catalog/domain/cpu-tasks.js';
import { isCompressed, SEATMAP_FILE_MAX_BYTES, type SeatmapFormat } from '../src/modules/catalog/domain/seatmap-import.js';
import { parseSeatmapFile, toReply } from '../src/seatmap-worker/parse.js';

const FOLDER = new URL('../../../tools/local/seatmap-samples/', import.meta.url);
type Sample = { result: string; blockedInBrowser?: boolean };

/** 서버가 파일 하나에 내리는 판정: 'ok' 또는 첫 오류 코드 */
function verdictOf(bytes: Uint8Array, format: SeatmapFormat): string {
  if (bytes.length > SEATMAP_FILE_MAX_BYTES) return 'TOO_LARGE';
  if (isCompressed(bytes)) return 'COMPRESSED';
  const reply = toReply(parseSeatmapFile(bytes, format));
  if (reply.status === 'REJECTED') return reply.errors[0]!.code;
  const review = runCpuTask({ name: 'review-layout', bytes: new TextEncoder().encode(reply.layoutJson) }) as LayoutReview;
  if (review.kind !== 'reviewed') return review.kind;
  return [...reply.errors, ...review.errors][0]?.code ?? 'ok';
}

describe('ADR-0638 손으로 확인할 좌석맵 파일', () => {
  test('파일마다 적어 둔 결과가 나온다', async () => {
    const { samples } = (await import(new URL('generate.mjs', FOLDER).href)) as { samples: () => Record<string, string | Uint8Array> };
    const expected = JSON.parse(await readFile(new URL('expected.json', FOLDER), 'utf8')) as Record<string, Sample>;
    const files = samples();
    expect(Object.keys(files)).toEqual(Object.keys(expected));
    for (const [name, content] of Object.entries(files)) {
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
      const format = name.split('.').pop()!.toUpperCase() as SeatmapFormat;
      expect(verdictOf(bytes, format), name).toBe(expected[name]!.result);
    }
  });
});
