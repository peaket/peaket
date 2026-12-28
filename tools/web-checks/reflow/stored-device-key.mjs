/** 이 브라우저의 입장 기기 키(IndexedDB peaket-admission-device). DB를 만들지 않고 읽는다. 없으면 null */
export const storedDeviceKey = (page) =>
  page.evaluate(async () => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'peaket-admission-device')) return null;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('peaket-admission-device');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('identity', 'readonly').objectStore('identity').get('browser');
        get.onsuccess = () => {
          db.close();
          const k = get.result;
          resolve(k ? { keyId: k.keyId, extractable: k.privateKey.extractable, active: k.active ?? null } : null);
        };
        get.onerror = () => reject(get.error);
      };
    });
  });
