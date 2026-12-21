// 로컬 demo 이미지의 고정 ID. `tools/local/demo-images.mjs`(파생본 생성)와
// `tools/local/demo-seed.mjs`(DB 행)가 같은 값을 쓴다. 이미지 파일 경로는
// `apps/web/public/{production|banner}/<id>/<width>.<avif|webp>`다.
export const DEMO_IMAGE_IDS = Object.freeze({
  productions: {
    e1: { poster: '11111111-1111-4111-8111-111111111111', detail: '11111111-1111-4111-8111-111111111112' },
    e2: { poster: '22222222-2222-4222-8222-222222222222', detail: '22222222-2222-4222-8222-222222222223' },
    e3: { poster: '33333333-3333-4333-8333-333333333333', detail: '33333333-3333-4333-8333-333333333334' },
    e4: { poster: '44444444-4444-4444-8444-444444444444', detail: '44444444-4444-4444-8444-444444444445' },
  },
  banners: {
    e1: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    e2: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    e3: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  },
  venues: {
    arena: 'arena',
    outdoor: 'outdoor',
    theater: 'theater',
    hall: 'hall',
  },
});
