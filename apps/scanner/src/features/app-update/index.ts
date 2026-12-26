// 앱 셸 서비스 워커의 등록·교체와 통신 규약
export { isTrustedClientMessage, parseServiceWorkerMessage, parseServiceWorkerWorkerMessage, type ScannerSwWorkerMessage } from './model/protocol.ts';
export { CACHE_NAME, applyWaitingUpdate, cacheAppShell, cleanupCaches, getServiceWorkerRegistration, registerServiceWorker } from './model/register.ts';
export { appVersionGate, packageRefetchAfterUpdate } from './model/update-gate.ts';
