// 함수의 환경 값(ADR-0456 결정 1). 틀리면 던져 함수가 뜨지 않는다.
import type { Scope } from './domain/contract.js';

export interface WriterConfig {
  scope: Scope;
  kvsArn: string;
  region: string;
  endpoint?: string;
}

type Env = Record<string, string | undefined>;
const KVS_ARN = /^arn:aws:cloudfront::[0-9]{12}:key-value-store\/[A-Za-z0-9-]{1,64}$/;
const LOCAL_ENVS = ['local', 'ci'];

/** @throws Error 환경 값이 없거나 틀렸다. 글에 환경 값 이름이 있다 */
export function configFromEnv(env: Env): WriterConfig {
  const scope = env.PEAKET_EDGE_WRITER_SCOPE;
  if (scope !== 'sale' && scope !== 'mode') throw new Error('PEAKET_EDGE_WRITER_SCOPE는 sale이나 mode여야 한다');
  const kvsArn = env.PEAKET_EDGE_WRITER_KVS_ARN;
  if (!kvsArn || !KVS_ARN.test(kvsArn)) throw new Error('PEAKET_EDGE_WRITER_KVS_ARN이 없거나 엣지 저장소 ARN이 아니다(arn:aws:cloudfront::<계정 12자리>:key-value-store/<ID>)');
  const endpoint = env.PEAKET_EDGE_WRITER_KVS_ENDPOINT?.trim();
  // 환경 이름이 없으면 운영으로 본다
  if (endpoint && !LOCAL_ENVS.includes(env.PEAKET_ENV ?? '')) throw new Error(`PEAKET_EDGE_WRITER_KVS_ENDPOINT(흉내 주소)는 ${LOCAL_ENVS.join('·')}에서만 쓴다`);
  return { scope, kvsArn, region: env.AWS_REGION || 'ap-northeast-2', ...(endpoint ? { endpoint } : {}) };
}
