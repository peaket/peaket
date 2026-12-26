// 스캔 큐를 올리는 곳이 셋이다: 로그인한 실행 고리, 로그인 없이 도는 DeviceSync, 서비스 워커. 탭이 둘일 수도 있다.
// 큐를 읽고 보내고 지우는 한 번을 Web Locks로 한 줄로 세워, 같은 기록을 동시에 두 번 보내지 않는다.
// 잠금이 없는 브라우저에서는 그대로 돈다(서버가 클라이언트 ID로 한 번만 쌓는다).
const UPLOAD_LOCK = 'peaket-scanner-upload';

export function withUploadLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ? (locks.request(UPLOAD_LOCK, run) as Promise<T>) : run();
}
