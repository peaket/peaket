// 브라우저 기기 식별값(docs/frontend.md §3.12 localStorage `peaket.device`, openapi AdminLoginPasswordStep.deviceId).
// 관리 계정 로그인 실패를 'IP와 이 값' 묶음으로 센다. 보내지 않으면 같은 사무실의 여러 사람이 한 묶음으로 잠긴다(auth-controls §3.1, D25-8 바3).
// 기기 지문이 아니라 처음 로그인할 때 만드는 무작위 128비트다. 저장하지 못하면(사생활 보호 모드 등) 보내지 않고, 그때는 IP로만 묶인다.
const KEY = 'peaket.device';
const SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** 저장한 값을 읽고, 없거나 꼴이 틀리면 새로 만들어 저장한다 */
export function browserDeviceId(): string | undefined {
  try {
    const store = globalThis.localStorage;
    const old = store.getItem(KEY);
    if (old !== null && SHAPE.test(old)) return old;
    const id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    store.setItem(KEY, id);
    return store.getItem(KEY) === id ? id : undefined;
  } catch {
    return undefined;
  }
}
