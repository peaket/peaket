// 로컬 콘텐츠 시드(dev-content.mjs)가 본으로 삼을 기획사·공연·회차를 고르는 규칙.
// 실행: node --test tools/local/dev-content.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { demoUuid, readSeed } from './demo-auth.mjs';
import { seedPromoterId, seedSourceQueries } from './dev-content.mjs';

const source = readFileSync(new URL('./dev-content.mjs', import.meta.url), 'utf8');

test('LCH-150 콘텐츠 시드의 주인은 DB에 먼저 만든 공연이 아니라 시드 파일의 첫 기획사다', () => {
  assert.equal(seedPromoterId(), demoUuid(`promoter:${readSeed().promoters[0].key}`));
  assert.doesNotMatch(source, /select promoter_id from production/);
});

test('LCH-150 본으로 삼을 공연·회차는 모두 그 기획사 것만 찾는다(더미 공연이 더 일러도 섞이지 않는다)', () => {
  const promoterId = '11111111-1111-4111-8111-111111111111';
  const q = seedSourceQueries(promoterId);
  const all = { templateProduction: q.templateProduction, venueOfPlace: q.venueOfPlace('피켓 홀'), seatmapSourceEvent: q.seatmapSourceEvent('v', 'e'), pickupEvent: q.pickupEvent };
  assert.deepEqual(Object.keys(all), Object.keys(q));
  for (const [name, sql] of Object.entries(all)) assert.ok(sql.includes(`promoter_id = '${promoterId}'::uuid order by`), `${name}: ${sql}`);
});
