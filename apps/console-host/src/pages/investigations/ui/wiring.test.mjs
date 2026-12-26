// F-04-15 SCR-070 운영 경로 배선 시험(동결 로컬, LCH-310).
// 운영 경로는 실제 조사 API만 부르고, 목업은 __PREVIEW__·?state= 보드에만 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSource } from '../../../shared/lib/test-page-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('UI-01 SCR-070 운영 경로는 실제 조사 API를 부르고 목업을 가져오지 않는다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  const queries = read('../model/investigation-queries.ts');
  for (const name of ['getOpsEventFraudOverview', 'listOpsFraudClusters', 'listOpsFraudCases', 'createOpsFraudCase', 'createOpsEventFraudClusterRun', 'listOpsExternalPosts', 'createOpsExternalPost']) {
    assert.match(page + queries, new RegExp(`\\b${name}\\s*\\(`), `${name} 호출식이 없다`);
  }
  for (const read of ['useQuery({ ...fraudOverviewQuery(eventId)', 'useInfiniteQuery({ ...fraudClustersQuery(eventId)', 'useInfiniteQuery({ ...fraudCasesQuery(eventId, filter)', 'useInfiniteQuery({ ...externalPostsQuery(eventId)']) {
    assert.ok(page.includes(read), `${read} 배선이 없다`);
  }
  assert.match(page, /import\('@peaket\/api-client\/endpoints\/investigations'\)/);
  assert.match(read('../../../shared/api/ops-read.ts'), /import\('@peaket\/api-client\/endpoints\/investigations'\)/);
  assert.match(read('../../../shared/api/ops-read.ts'), /ensureConsoleApi\(\)/);
  assert.match(page, /await load\(/);
  assert.match(queries, /mapOverview\(/);
  assert.match(queries, /rowsOf\(mapCluster,/);
  assert.match(queries, /rowsOf\(mapCase,/);
  assert.doesNotMatch(page, /from ['"][^'"]*entities\/fraud-case/);
  // IR-14: 회차 머리의 늦은 적재·실행 상태·요약 4칸·취소 마감·원천 보존 끝·게시물 보기
  assert.match(page, /snapshot\?\.late|snapshot\.late/);
  assert.match(page, /latestRun/);
  assert.match(page, /byStatus/);
  assert.match(page, /actionedTicketCount/);
  assert.match(page, /restrictedAccountCount/);
  assert.match(page, /appealAcceptedRatio/);
  assert.match(page, /cancelDeadlineAt/);
  assert.match(page, /sourceExpiresAt/);
  assert.match(page, /viewAvailable/);
  // IR-03: 실제 파일 입력·미리보기·가림 상자 끌기와 키보드 입력
  assert.match(page, /type="file"/);
  assert.match(page, /maskRegionOfDrag\(/);
  assert.match(page, /onPointerDown|onMouseDown/);
  assert.match(page, /createObjectURL|FileReader/);
  assert.doesNotMatch(page, /new Uint8Array\(\[0x89/);
});

test('UI-01 SCR-070 보드 미리보기는 __PREVIEW__와 ?state=에만 남는다', () => {
  const route = read('./Page.tsx');
  assert.match(route, /__PREVIEW__ && sp\.get\('state'\) \? <BoardPage \/> : <ConnectedPage \/>/);
  assert.match(route, /function BoardPage/);
});

test('FX-T19 ⑩ [ASVS v5.0.0-3.5.3] 게시물 등록은 multipart POST 하나로 보내고 주소를 링크로 만들지 않는다', () => {
  const page = pageSource(new URL('../', import.meta.url));
  assert.match(page, /createOpsExternalPost\(/);
  assert.match(page, /FormData/);
  assert.match(page, /externalPostFormData\(/);
  assert.doesNotMatch(page, /<a[^>]+href=\{?[^>]*url/i);
  assert.match(page, /postUrlDisplay\(/);
});

test('CIFIX ⑤ F-04-15 LCH-310 캡처 미리보기는 createImageBitmap으로 읽어 비트맵 크기의 canvas에 그리고, 고른 파일의 주소를 img src나 .src에 넣지 않는다(CodeQL js/xss-through-dom)', () => {
  const page = pageSource(new URL('../', import.meta.url));
  // ⓐ 고른 이미지 파일을 비트맵으로 읽고 canvas에 그린다
  assert.match(page, /createImageBitmap\(/, 'ⓐ createImageBitmap 호출이 없다');
  assert.match(page, /\.drawImage\(|\.transferFromImageBitmap\(/, 'ⓐ canvas에 그리는 호출이 없다');
  // ⓑ 미리보기 canvas는 화면 읽기 프로그램에 이미지로 읽히고 폭은 480px까지다
  const at = page.indexOf('<canvas');
  assert.ok(at >= 0, 'ⓑ <canvas 요소가 없다');
  // 요소 끝: 스스로 닫는 '/>'나 '</canvas>' 가운데 먼저 오는 것
  const ends = [page.indexOf('/>', at), page.indexOf('</canvas>', at)].filter((i) => i > at);
  const tag = page.slice(at, Math.min(...ends));
  assert.match(tag, /role="img"/, `ⓑ canvas role: ${tag}`);
  assert.match(tag, /aria-label="캡처 미리보기"/, `ⓑ canvas 이름: ${tag}`);
  assert.match(tag, /maxWidth:\s*480/, `ⓑ canvas 폭: ${tag}`);
  // ⓒ 가림 상자 끌기는 미리보기를 감싼 칸에 그대로 있다
  assert.match(page, /className="capture-preview"[\s\S]{0,200}onPointerDown=/, 'ⓒ 미리보기 칸의 끌기 처리가 없다');
  // ⓓ img로 그리는 것은 서버가 준 게시물 보기용 사본(captureUrl) 하나뿐이고, 미리보기 img·Image()·.src 쓰기가 없다
  const imgSources = [...page.matchAll(/<img\b[^>]*?\bsrc=\{([^}]+)\}/g)].map((m) => m[1].trim());
  assert.deepEqual(imgSources, ['captureUrl'], `ⓓ img src: ${JSON.stringify(imgSources)}`);
  assert.doesNotMatch(page, /alt="캡처 미리보기"/, 'ⓓ 미리보기를 아직 img로 그린다');
  assert.doesNotMatch(page, /new Image\(/, 'ⓓ new Image()가 남았다');
  assert.doesNotMatch(page, /\.src\s*=[^=]/, 'ⓓ .src에 주소를 쓴다');
  // ⓔ 주소 만들기는 서버가 준 사본(내려받기용 captureUrl) 하나뿐이다: 고른 파일로 createObjectURL을 만들지 않는다
  const objectUrls = [...page.matchAll(/createObjectURL\(([^)]*)\)/g)].map((m) => m[1].trim());
  assert.equal(objectUrls.length, 1, `ⓔ createObjectURL 호출: ${JSON.stringify(objectUrls)}`);
  assert.match(page, /setCaptureUrl\(URL\.createObjectURL\(/, 'ⓔ 하나 남은 주소가 게시물 보기용 사본(captureUrl)이 아니다');
  // 그 인자는 서버 응답 본문(<응답>.data)이다: 고른 파일을 captureUrl로 돌려 img에 넣는 우회를 막는다(TRC-04)
  assert.match(objectUrls[0], /^\w+\.data(\s+as\s+Blob)?$/, `ⓔ createObjectURL 인자가 서버 응답 본문이 아니다: ${objectUrls[0]}`);
  // ⓕ 비트맵 크기가 가림 상자의 기준 크기(imageSize)와 canvas 크기가 된다(TRC-01). 0으로 남으면 키보드 가림 상자가 늘 거절되고,
  // canvas를 기본 300×150으로 두면 표시 비율로 만든 가림 상자(maskRegionOfDrag)가 원본의 다른 자리를 가린다
  const bitmap = /(?:const|let)\s+(\w+)\s*=\s*await\s+createImageBitmap\(/.exec(page)?.[1] ?? /createImageBitmap\([^)]*\)\s*\.then\(\s*\(?(\w+)\)?\s*=>/.exec(page)?.[1];
  assert.ok(bitmap, 'ⓕ createImageBitmap 결과를 받는 이름이 없다');
  assert.match(page, new RegExp(String.raw`setImageSize\(\{\s*width:\s*${bitmap}\.width,\s*height:\s*${bitmap}\.height\s*\}\)`), `ⓕ setImageSize가 비트맵(${bitmap}) 크기를 받지 않는다`);
  const sizedByAttr = /\bwidth=\{[^}]*\.width\s*\}/.test(tag) && /\bheight=\{[^}]*\.height\s*\}/.test(tag);
  const sizedByCode = /\.width\s*=\s*\w+\.width\b/.test(page) && /\.height\s*=\s*\w+\.height\b/.test(page);
  assert.ok(sizedByAttr || sizedByCode, `ⓕ canvas의 width·height를 비트맵(또는 imageSize) 크기로 두지 않는다: ${tag}`);
  // 이미지가 아닌 파일(PDF)은 지금처럼 크기를 0으로 되돌린다
  assert.match(page, /setImageSize\(\{\s*width:\s*0,\s*height:\s*0\s*\}\)/, 'ⓕ 이미지가 아닌 파일의 크기 되돌리기가 없다');
});
