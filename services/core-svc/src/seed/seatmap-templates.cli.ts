// 좌석맵 템플릿만 다시 넣는 CLI: PEAKET_DATABASE_URL·PEAKET_SEATMAP_TEMPLATE_DIR(선택)을 읽어 DB의 TEMPLATE 행을 덮는다.
// 배포 때는 scripts/migrate.mjs가 같은 일을 한다(ADR-0611). 손으로 다시 넣을 때만 쓴다: node dist/seed/seatmap-templates.cli.js
import { seedSeatmapTemplatesFromFiles } from './seatmap-templates.js';

const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다');
console.log(`좌석맵 템플릿 ${await seedSeatmapTemplatesFromFiles(url)}종을 넣었다`);
