// 가짜 DB가 후보 질의에 돌려줄 줄(CandidateRow). 실제 질의와 같이 카드·필터 칸을 card 한 칸의 JSON 배열로 묶는다.
// 칸 차례가 실제 질의와 같은지는 통합 시험(test-int/search-bat166.int.test.ts '후보 줄의 카드 칸')이 본다
import type { CandidateRow, DocumentRow } from '../src/modules/catalog/adapters/db/search-rows.js';

export const candidateRow = (r: DocumentRow): CandidateRow => ({
  production_id: r.production_id,
  title: r.title,
  place_name: r.place_name,
  artists: r.artists,
  aliases: r.aliases,
  sale_status: r.sale_status,
  interest: r.interest,
  card: JSON.stringify([r.representative_event_id, r.genre, r.place_id, r.period_start, r.period_end, r.next_open_at, r.next_open_event_id, r.sale_ends_at, r.min_price, r.poster_image_id, r.poster_alt]),
});
