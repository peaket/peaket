// 셔플 결과 파일을 어디에 쓸지 고른다(HOT-012, ADR-0456 결정 9): 버킷이 있으면 S3, 없으면 로컬 폴더.
import { queueFilesStoreFromEnv } from '@peaket/platform';
import type { ResultFiles } from '../domain/ports.js';
import { LocalResultFiles } from './local-result-files.js';
import { MAX_CONCURRENT_PUTS, ObjectStoreResultFiles, RESULT_OBJECT_KEY } from './object-store-result-files.js';

/** PUT 하나의 마감(시도 전부) [가정]. 묶음 게시의 여유 안이다(ADR-0232) */
const PUT_DEADLINE_MS = 5_000;
/** 같은 입력이면 같은 바이트라 순서가 바뀌어도 안전해 다시 시도한다 [가정] */
const PUT_MAX_ATTEMPTS = 3;
/** queue-svc가 같은 폴더를 읽어 팬에게 내는 환경 */
const FOLDER_ENVS = ['local', 'ci', 'demo'];

/** 그림자는 묶음을 게시하지 않는다. 불리면 조립이 틀린 것이다 */
const shadowResultFiles: ResultFiles = {
  write: async () => {
    throw new Error('그림자는 결과 파일을 쓰지 않는다');
  },
};

/**
 * @param warn 시작을 막지 않는 걱정을 알릴 곳(로거는 서비스가 뜬 뒤에 생긴다)
 * @throws PlatformConfigError 흉내 주소가 local·ci 밖에 있다
 * @throws Error 버킷도 폴더도 없다
 */
export function resultFilesFromEnv(env: Record<string, string | undefined>, warn: (message: string) => void): ResultFiles {
  if (env.PEAKET_ADMISSION_SHADOW === '1') return shadowResultFiles;
  const objects = queueFilesStoreFromEnv(env, { keyPattern: RESULT_OBJECT_KEY, deadlineMs: PUT_DEADLINE_MS, maxAttempts: PUT_MAX_ATTEMPTS, maxSockets: MAX_CONCURRENT_PUTS });
  if (objects) return new ObjectStoreResultFiles(objects);
  const dir = env.PEAKET_BATCH_RESULT_DIR;
  if (!dir) throw new Error('PEAKET_QUEUE_FILES_BUCKET도 PEAKET_BATCH_RESULT_DIR도 없다(묶음 결과 파일을 쓸 곳. 운영은 버킷, local·ci·demo는 폴더, ADR-0456 결정 9)');
  if (!FOLDER_ENVS.includes(env.PEAKET_ENV ?? '')) warn('PEAKET_QUEUE_FILES_BUCKET이 없어 묶음 결과 파일을 파드의 폴더에 쓴다. 팬이 결과를 받을 수 없다');
  return new LocalResultFiles(dir);
}
