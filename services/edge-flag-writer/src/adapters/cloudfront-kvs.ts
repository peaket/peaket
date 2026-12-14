// CloudFront KeyValueStore의 데이터 쪽 API(ADR-0456 맥락·결정 4·5·8).
// 저장소 호출은 여러 리전용 서명(SigV4A)을 쓴다. 자바스크립트 SDK에는 그 구현이 없어 아래 패키지를 싣는 것만으로 등록한다(가져오기를 지우면 모든 호출이 실패한다).
import '@aws-sdk/signature-v4a';
import { CloudFrontKeyValueStoreClient, DeleteKeyCommand, DescribeKeyValueStoreCommand, GetKeyCommand, PutKeyCommand } from '@aws-sdk/client-cloudfront-keyvaluestore';
import { type EdgeStore, StoreConflict, StoreFailure } from '../domain/ports.js';

export interface CloudFrontKvsOptions {
  arn: string;
  region: string;
  /** 흉내 저장소 주소(local·ci만). SDK가 호스트 앞에 계정 번호를 붙인다 */
  endpoint?: string;
  /** SDK requestHandler 옵션(시험의 이름 풀기) */
  requestHandler?: object;
}

/**
 * 첫 서명이 만드는 곡선 표를 모듈을 읽는 동안 만들어 둔다. 순수 자바스크립트 계산이라 CPU가 적은 함수에서는 첫 호출의 마감(1.5초 [가정])을 먹고,
 * 그러면 쉬다 뜬 함수의 첫 쓰기가 timeout이 된다. Lambda는 이 때를 호출 시간에 넣지 않는다. 가짜 자격 증명으로 서명만 하고 아무것도 보내지 않는다.
 */
async function prepareSigner(): Promise<void> {
  const client = new CloudFrontKeyValueStoreClient({
    region: 'ap-northeast-2',
    maxAttempts: 1,
    ignoreConfiguredEndpointUrls: true,
    credentials: { accessKeyId: 'unused', secretAccessKey: 'unused' },
    requestHandler: { handle: () => Promise.reject(new Error('보내지 않는다')) },
  });
  // 준비가 실패해도 함수는 뜬다. 첫 호출이 느릴 뿐이다
  await client.send(new DescribeKeyValueStoreCommand({ KvsARN: 'arn:aws:cloudfront::000000000000:key-value-store/unused' })).catch(() => undefined);
}
await prepareSigner();

export function cloudFrontKvs(o: CloudFrontKvsOptions): EdgeStore {
  const client = new CloudFrontKeyValueStoreClient({
    region: o.region,
    // 다시 하기는 application이 판 표시부터 다시 읽으며 한다. SDK가 겹쳐 하면 마감과 쓰기 수를 셀 수 없다
    maxAttempts: 1,
    ...(o.requestHandler ? { requestHandler: o.requestHandler } : {}),
    // 주소를 코드로 주지 않으면 환경 값·설정 파일의 AWS_ENDPOINT_URL을 따르지 않는다(서명한 요청이 다른 곳으로 가지 않게)
    ...(o.endpoint ? { endpoint: o.endpoint } : { ignoreConfiguredEndpointUrls: true }),
  });
  const store = { KvsARN: o.arn };
  return {
    async revision(abortSignal) {
      const { ETag } = await call(() => client.send(new DescribeKeyValueStoreCommand(store), { abortSignal }));
      if (!ETag) throw new StoreFailure('error');
      return ETag;
    },
    async read(key, abortSignal) {
      try {
        const { Value } = await client.send(new GetKeyCommand({ ...store, Key: key }), { abortSignal });
        return Value ?? null;
      } catch (err) {
        // 저장소는 바로 앞에서 읽었으므로 여기의 '없음'은 키가 없다는 뜻이다
        if (nameOf(err) === 'ResourceNotFoundException') return null;
        throw translated(err);
      }
    },
    async put(key, value, revision, abortSignal) {
      await call(() => client.send(new PutKeyCommand({ ...store, Key: key, Value: value, IfMatch: revision }), { abortSignal }));
    },
    async delete(key, revision, abortSignal) {
      await call(() => client.send(new DeleteKeyCommand({ ...store, Key: key, IfMatch: revision }), { abortSignal }));
    },
  };
}

async function call<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (err) {
    throw translated(err);
  }
}

const nameOf = (err: unknown): string | undefined => (err as { name?: string } | null)?.name;
const statusOf = (err: unknown): number | undefined => (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;

/** SDK 오류를 포트의 오류로 바꾼다. AWS 오류 글과 원인은 잇지 않는다(ASVS v5.0.0-13.3.2) */
function translated(err: unknown): StoreConflict | StoreFailure {
  const name = nameOf(err);
  const status = statusOf(err);
  if (name === 'ConflictException' || status === 409 || status === 412) return new StoreConflict();
  if (name === 'AccessDeniedException' || status === 403) return new StoreFailure('denied');
  if (name === 'ServiceQuotaExceededException' || status === 429) return new StoreFailure('quota');
  if (name === 'ResourceNotFoundException') return new StoreFailure('not_found');
  return new StoreFailure('error');
}
