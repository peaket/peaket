// 화면 하나를 이루는 원본(폴더의 ui·model 가운데 운영 화면이 쓰는 것)을 이어 읽는다. 배선 시험이 부품을 나누거나 합쳐도 같은 것을 보게 한다(시험 전용).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/**
 * @param {URL} pageDir pages/<화면>/ 주소
 * @returns {string} 디자인 보드(board-*)·미리보기 껍데기(Page.tsx)·시험을 뺀 ui 전부와, 화면 훅(model/use-*)
 */
export function pageSource(pageDir) {
  const files = [
    ...readdirSync(new URL('./ui/', pageDir)).filter((f) => /\.tsx?$/.test(f) && !/^board-|^Page\.tsx$/.test(f)).map((f) => `./ui/${f}`),
    ...readdirSync(new URL('./model/', pageDir)).filter((f) => /^use-.*\.tsx?$/.test(f)).map((f) => `./model/${f}`),
  ];
  assert.ok(files.includes('./ui/ConnectedPage.tsx'), `${pageDir}에 ConnectedPage.tsx가 없다`);
  return files.map((f) => readFileSync(new URL(f, pageDir), 'utf8').replaceAll('\r\n', '\n')).join('\n');
}
