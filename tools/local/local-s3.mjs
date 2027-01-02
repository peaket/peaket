#!/usr/bin/env node
// 로컬 서버의 파일 저장소(S3) 대역. 법정 원본·제출 파일·부정 거래 증거를 이 PC의 폴더에 둔다. local·ci 전용이고 루프백에만 뜬다.
// - ops-svc의 저장소 어댑터가 부르는 것만 답한다: 넣기·읽기·머리 보기·지우기, 목록, 판 목록, 태그, 법적 보존. 그 밖은 501이다.
// - 파일마다 판은 하나다. 다시 넣으면 판 번호만 바뀐다. 법적 보존이 걸린 판은 실제 S3처럼 지우지 못한다.
// - 검사하는 버킷에 넣으면 악성 코드 검사 결과 태그를 바로 붙인다(운영은 관리형 검사, 규칙은 mock-malware-scanner.mjs와 같다).
// - 서명은 확인하지 않는다. 이 PC 밖에서는 닿지 않는다.
// 실행: PEAKET_ENV=local node tools/local/local-s3.mjs <포트> <폴더> [검사할 버킷,…]
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TAG_KEY, verdictOf } from './mock-malware-scanner.mjs';

const MAX_BODY = 64 * 1024 * 1024;
const BUCKET = /^[a-z0-9][a-z0-9.-]{2,62}$/;
const LEGAL_HOLD = 'x-amz-object-lock-legal-hold';

const xmlText = (value) => String(value).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const xmlDocument = (name, inner) => `<?xml version="1.0" encoding="UTF-8"?><${name} xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${inner}</${name}>`;
const fail = (status, code) => ({ status, body: xmlDocument('Error', `<Code>${code}</Code><Message>${code}</Message>`) });
const noSuchKey = () => fail(404, 'NoSuchKey');

/** 폴더에 담는 저장소. 파일 이름은 키의 해시라 키에 무엇이 들어도 폴더를 벗어나지 않는다 */
export function folderStore(root) {
  const pathOf = (bucket, key) => join(root, bucket, createHash('sha256').update(key).digest('hex'));
  return {
    read(bucket, key) {
      try {
        const path = pathOf(bucket, key);
        return { ...JSON.parse(readFileSync(`${path}.json`, 'utf8')), body: readFileSync(`${path}.bin`) };
      } catch (e) {
        if (e.code === 'ENOENT') return undefined;
        throw e;
      }
    },
    write(bucket, key, { body, ...meta }) {
      const path = pathOf(bucket, key);
      mkdirSync(join(root, bucket), { recursive: true });
      // 쓰다 멈추면 머리만 있는 파일이 남지 않게, 머리를 마지막에 바꿔 놓는다
      writeFileSync(`${path}.bin`, body);
      writeFileSync(`${path}.tmp`, JSON.stringify({ ...meta, key }));
      renameSync(`${path}.tmp`, `${path}.json`);
    },
    remove(bucket, key) {
      const path = pathOf(bucket, key);
      rmSync(`${path}.json`, { force: true });
      rmSync(`${path}.bin`, { force: true });
    },
    list(bucket, prefix) {
      const dir = join(root, bucket);
      let names = [];
      try {
        names = readdirSync(dir).filter((n) => n.endsWith('.json'));
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      return names
        .map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8')))
        .filter((o) => o.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : 1));
    },
  };
}

const headersOf = (o) => ({
  'content-type': o.contentType,
  'content-length': String(o.size),
  etag: `"${o.etag}"`,
  'last-modified': new Date(o.modifiedAt).toUTCString(),
  'x-amz-version-id': o.versionId,
  ...(o.legalHold ? { [LEGAL_HOLD]: 'ON' } : {}),
});

/** 요청 하나를 처리한다. 소켓 없이 부를 수 있다 */
export function createLocalS3({ store, scanBuckets = [], now = Date.now }) {
  const tagsXml = (tags) => xmlDocument('Tagging', `<TagSet>${Object.entries(tags).map(([k, v]) => `<Tag><Key>${xmlText(k)}</Key><Value>${xmlText(v)}</Value></Tag>`).join('')}</TagSet>`);
  const tagsOf = (text) => Object.fromEntries([...text.matchAll(/<Key>([^<]*)<\/Key>\s*<Value>([^<]*)<\/Value>/g)].map((m) => [m[1], m[2]]));

  function put(bucket, key, req) {
    const existing = store.read(bucket, key);
    if (existing && req.headers['if-none-match'] === '*') return fail(412, 'PreconditionFailed');
    if ((req.headers['content-encoding'] ?? '').includes('aws-chunked')) return fail(501, 'NotImplemented');
    const object = {
      body: req.body,
      size: req.body.length,
      contentType: req.headers['content-type'] ?? 'application/octet-stream',
      etag: createHash('md5').update(req.body).digest('hex'),
      modifiedAt: now(),
      versionId: randomUUID(),
      legalHold: req.headers[LEGAL_HOLD] === 'ON',
      tags: { ...Object.fromEntries(new URLSearchParams(req.headers['x-amz-tagging'] ?? '')), ...(scanBuckets.includes(bucket) ? { [TAG_KEY]: verdictOf(req.body) } : {}) },
    };
    store.write(bucket, key, object);
    return { status: 200, headers: { etag: `"${object.etag}"`, 'x-amz-version-id': object.versionId } };
  }

  function change(bucket, key, apply) {
    const object = store.read(bucket, key);
    if (!object) return noSuchKey();
    store.write(bucket, key, apply(object));
    return { status: 200 };
  }

  function remove(bucket, key, versionId) {
    const object = store.read(bucket, key);
    if (!object || (versionId && versionId !== object.versionId)) return { status: 204 };
    if (object.legalHold) return fail(403, 'AccessDenied');
    store.remove(bucket, key);
    return { status: 204 };
  }

  function list(bucket, query) {
    const objects = store.list(bucket, query.get('prefix') ?? '');
    const common = (o) => `<Key>${xmlText(o.key)}</Key><LastModified>${new Date(o.modifiedAt).toISOString()}</LastModified><ETag>"${o.etag}"</ETag><Size>${o.size}</Size><StorageClass>STANDARD</StorageClass>`;
    const head = `<Name>${bucket}</Name><IsTruncated>false</IsTruncated>`;
    if (query.has('versions')) return { status: 200, body: xmlDocument('ListVersionsResult', head + objects.map((o) => `<Version>${common(o)}<VersionId>${o.versionId}</VersionId><IsLatest>true</IsLatest></Version>`).join('')) };
    return { status: 200, body: xmlDocument('ListBucketResult', `${head}<KeyCount>${objects.length}</KeyCount><MaxKeys>${objects.length}</MaxKeys>${objects.map((o) => `<Contents>${common(o)}</Contents>`).join('')}`) };
  }

  function read(bucket, key, { withBody }) {
    const object = store.read(bucket, key);
    if (!object) return noSuchKey();
    return { status: 200, headers: headersOf(object), ...(withBody ? { body: object.body } : {}) };
  }

  /** @param {{ method: string, url: string, headers: Record<string, string | undefined>, body: Buffer }} req */
  return function handle(req) {
    const { pathname, searchParams: query } = new URL(req.url, 'http://local-s3');
    const [, bucket, ...rest] = pathname.split('/').map(decodeURIComponent);
    const key = rest.join('/');
    if (!BUCKET.test(bucket ?? '')) return fail(400, 'InvalidBucketName');
    if (key === '') return req.method === 'GET' ? list(bucket, query) : fail(501, 'NotImplemented');
    if (query.has('tagging')) {
      if (req.method === 'PUT') return change(bucket, key, (o) => ({ ...o, tags: tagsOf(req.body.toString('utf8')) }));
      const object = store.read(bucket, key);
      return object ? { status: 200, body: tagsXml(object.tags) } : noSuchKey();
    }
    if (query.has('legal-hold') && req.method === 'PUT') return change(bucket, key, (o) => ({ ...o, legalHold: /<Status>ON<\/Status>/.test(req.body.toString('utf8')) }));
    switch (req.method) {
      case 'PUT':
        return put(bucket, key, req);
      case 'GET':
        return read(bucket, key, { withBody: true });
      case 'HEAD':
        return read(bucket, key, { withBody: false });
      case 'DELETE':
        return remove(bucket, key, query.get('versionId'));
      default:
        return fail(501, 'NotImplemented');
    }
  };
}

async function bodyOf(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** @param {{ port?: number, root: string, scanBuckets?: readonly string[], env: Record<string, string | undefined> }} o */
export async function startLocalS3({ port = 0, root, scanBuckets, env }) {
  if (!['local', 'ci'].includes(env.PEAKET_ENV)) throw new Error('파일 저장소 대역은 PEAKET_ENV가 local·ci일 때만 뜬다');
  const handle = createLocalS3({ store: folderStore(root), scanBuckets });
  const server = createServer(async (req, res) => {
    let answer;
    try {
      const body = await bodyOf(req);
      answer = body === undefined ? fail(413, 'EntityTooLarge') : handle({ method: req.method, url: req.url, headers: req.headers, body });
    } catch (e) {
      console.error(`[local-s3] ${req.method} 실패: ${e instanceof Error ? e.message : String(e)}`);
      answer = fail(500, 'InternalError');
    }
    res.writeHead(answer.status, { ...(typeof answer.body === 'string' ? { 'content-type': 'application/xml' } : {}), ...answer.headers });
    res.end(req.method === 'HEAD' ? undefined : answer.body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [port, root, buckets = ''] = process.argv.slice(2);
  if (!Number.isInteger(Number(port)) || !root) throw new Error('쓰는 법: PEAKET_ENV=local node tools/local/local-s3.mjs <포트> <폴더> [검사할 버킷,…]');
  const { url } = await startLocalS3({ port: Number(port), root, scanBuckets: buckets.split(',').filter(Boolean), env: process.env });
  console.log(`파일 저장소 대역: ${url} → ${root}`);
}
