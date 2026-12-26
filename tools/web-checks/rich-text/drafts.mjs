// 이 브라우저의 공연 등록 초안(IndexedDB `peaket-partner-drafts`, ADR-0607)을 시험이 읽고 넣는다.
import { PARTNER_ACCOUNT_KEY } from './session-test.mjs';

/** 저장된 초안의 입력 값. 화면이 '자동 저장됨'이라고 할 때까지 기다린 뒤 읽는다 */
export async function savedWizard(page) {
  await page.getByRole('button', { name: '임시저장' }).click();
  await page.getByText(/이 브라우저에 자동 저장됨/).waitFor();
  const read = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('peaket-partner-drafts');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const all = open.result.transaction('records').objectStore('records').getAll();
            all.onsuccess = () => {
              open.result.close();
              resolve(all.result.sort((a, b) => b.savedAt - a.savedAt)[0]?.wizard?.draft);
            };
          };
        }),
    );
  // 누른 저장이 앞선 자동 저장 뒤에 줄을 서므로 한 박자 뒤의 값을 본다
  await page.waitForTimeout(300);
  return read();
}

/** 화면이 저장소를 만든 뒤에, 이 탭이 쓰던 초안으로 넣는다. 다시 읽으면 그 초안이 열린다 */
export async function seedWizard(page, draft) {
  await page.evaluate(
    ({ accountKey, draft }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('peaket-partner-drafts');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('records', 'readwrite');
          tx.objectStore('records').put({ key: `${accountKey}/seeded`, accountKey, draftId: 'seeded', wizard: { v: 1, draft }, savedAt: Date.now() });
          tx.oncomplete = () => {
            open.result.close();
            sessionStorage.setItem('peaket.partner.draft-session', 'seeded');
            resolve();
          };
        };
      }),
    { accountKey: PARTNER_ACCOUNT_KEY, draft },
  );
}
