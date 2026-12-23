// 대기 상태 파일 컨텍스트의 공개 면(다른 모듈·시작 파일은 이 파일로만 들어온다).
export { MemoryStateSnapshots } from './adapters/memory-state-snapshots.js';
export { PromStateMirrorSignals } from './adapters/prom-state-mirror-signals.js';
export { MemoryShuffleProofSource } from './adapters/shuffle-proof-sources.js';
export { RedisStateSnapshots } from './adapters/redis-state-snapshots.js';
export { boundaryOf, saleStatusOf, type StateSnapshot, turnHorizon } from './domain/state.js';
export { MIRROR_KEY } from './application/state-files.js';
export { DEFAULT_WEB_ORIGIN, type ShuffleProofSource, type StateMirrorSignals, type StateMirrorStore, type StateSnapshots } from './domain/ports.js';
export { StateModule, type StateModuleOptions } from './state.module.js';
