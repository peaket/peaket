// 목록 읽기 도우미(FIX-fraud-list-paging-2026-12-24): 쪽을 끝까지 넘기기와 커서 오류 바꾸기.
import { InvalidListCursorError } from '../domain/ports.js';

/** 안쪽 작업이 한 번에 읽는 행 수. 전체 상한이 아니라 쪽 크기다 [가정] */
export const SWEEP_PAGE = 500;

/** 목록을 끝까지 읽는다. 한 쪽만 읽고 나머지를 조용히 빠뜨리지 않게, 안쪽 작업은 이것으로 읽는다 */
export async function* allItems<T>(read: (page: { cursor?: string; limit: number }) => Promise<{ items: readonly T[]; nextCursor: string | null }>): AsyncGenerator<T> {
  let cursor: string | undefined;
  for (;;) {
    const page = await read({ ...(cursor === undefined ? {} : { cursor }), limit: SWEEP_PAGE });
    yield* page.items;
    if (page.nextCursor === null) return;
    cursor = page.nextCursor;
  }
}

/** 목록 전부를 배열로 읽는다 */
export async function readAll<T>(read: Parameters<typeof allItems<T>>[0]): Promise<T[]> {
  const out: T[] = [];
  for await (const item of allItems(read)) out.push(item);
  return out;
}

/** 화면이 보낸 커서가 틀렸으면 invalidCursor()가 만든 400으로 바꾼다 */
export async function withCursorProblem<T>(page: Promise<T>, invalidCursor: () => unknown): Promise<T> {
  try {
    return await page;
  } catch (e) {
    if (e instanceof InvalidListCursorError) throw invalidCursor();
    throw e;
  }
}
