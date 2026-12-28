// 공연장·아티스트 기본 목록만 다시 넣는 CLI: PEAKET_DATABASE_URL을 읽는다.
// 배포 때는 scripts/migrate.mjs가 같은 일을 한다. 손으로 다시 넣을 때만 쓴다: node dist/seed/catalog-directory.cli.js
import { seedCatalogDirectoryFromFiles } from './catalog-directory.js';

const url = process.env.PEAKET_DATABASE_URL;
if (!url) throw new Error('PEAKET_DATABASE_URL이 없다');
const { places, artists } = await seedCatalogDirectoryFromFiles(url);
console.log(`공연장 ${places}곳, 아티스트 ${artists}팀을 넣었다`);
