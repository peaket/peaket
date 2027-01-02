#!/usr/bin/env node
// 파트너 회사의 웹훅 수신 서버 대역. 로컬 전용이고 루프백에만 뜬다(ADR-0728).
// - 파트너 콘솔에서 주소를 https://webhook.receiver.example/<아무 경로>로 등록하면 core-svc가 여기로 보낸다.
// - 받은 것을 http://localhost:28926/ 화면에 보인다. 등록할 때 받은 비밀 값을 넣으면 공개 규격(Standard Webhooks)대로 서명을 확인한다.
// - 실패를 보려면 경로 끝에 /fail을 붙인다. 그 주소는 늘 500으로 답해 재전송과 '실패' 표시를 볼 수 있다.
// 실행: PEAKET_ENV=local node tools/local/local-webhook-receiver.mjs <포트>
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const KEEP = 50;
const MAX_BODY = 1024 * 1024;
const SECRET = /^whsec_[A-Za-z0-9+/=]+$/;
/** 보낸 시각이 이보다 오래됐으면 받지 않는 것이 규격의 권장이다 */
const TOLERANCE_MS = 5 * 60_000;

/** 서명이 맞는가. 머리에는 비밀 교체 중이면 서명이 둘 있다 */
export function isSigned({ id, timestamp, signature, body }, secret) {
  const expected = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${timestamp}.${body}`).digest();
  return String(signature).split(' ').some((part) => {
    const given = Buffer.from(part.replace(/^v1,/, ''), 'base64');
    return part.startsWith('v1,') && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const text = (value) => String(value).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pretty = (body) => {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
};

function verdictOf(message, secret) {
  if (!secret) return '비밀 값을 넣으면 확인합니다';
  if (!isSigned(message, secret)) return '서명이 맞지 않습니다';
  return Math.abs(message.receivedAt - Number(message.timestamp) * 1000) > TOLERANCE_MS ? '서명은 맞지만 보낸 지 오래됐습니다' : '서명이 맞습니다';
}

function page(received, secret) {
  const items = received.map((m) => `<article><h2>${text(new Date(m.receivedAt).toLocaleTimeString('ko-KR'))} · ${text(m.path)} · ${m.status}으로 답함</h2><p>번호 ${text(m.id)} · ${verdictOf(m, secret)}</p><pre>${text(pretty(m.body))}</pre></article>`).join('');
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><title>웹훅 수신 서버</title>
<style>body{font:15px/1.6 sans-serif;max-width:860px;margin:32px auto;padding:0 16px}article{border:1px solid #ccc;border-radius:8px;padding:12px 16px;margin:12px 0}h2{font-size:16px;margin:0}pre{background:#f5f5f5;padding:12px;overflow:auto}input{width:420px}</style>
<h1>웹훅 수신 서버(파트너 회사 쪽)</h1><p>파트너 콘솔에 등록할 주소: <code>https://webhook.receiver.example/orders</code></p>
<form method="post" action="/__secret"><label>비밀 값 <input name="secret" autocomplete="off" placeholder="whsec_…"></label> <button>서명 확인</button> ${secret ? '비밀 값을 넣었습니다' : ''}</form>
<script>setInterval(() => { if (!document.querySelector('input').value) location.reload(); }, 5000)</script>
${items || '<p>아직 받은 웹훅이 없습니다.</p>'}</html>`;
}

async function bodyOf(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error('본문이 너무 크다');
  }
  return body;
}

/** @param {{ port?: number, env: Record<string, string | undefined>, now?: () => number }} o */
export async function startWebhookReceiver({ port = 0, env, now = Date.now }) {
  if (!['local', 'ci'].includes(env.PEAKET_ENV)) throw new Error('웹훅 수신 서버는 PEAKET_ENV가 local·ci일 때만 뜬다');
  const received = [];
  let secret;
  const answer = async (req, res) => {
    if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(received, secret));
    const body = await bodyOf(req);
    if (req.url === '/__secret') {
      const given = new URLSearchParams(body).get('secret')?.trim() ?? '';
      secret = SECRET.test(given) ? given : undefined;
      return res.writeHead(303, { location: '/' }).end();
    }
    const path = new URL(req.url, 'http://receiver').pathname;
    const status = path.endsWith('/fail') ? 500 : 200;
    received.unshift({ receivedAt: now(), path, status, id: req.headers['webhook-id'], timestamp: req.headers['webhook-timestamp'], signature: req.headers['webhook-signature'], body });
    received.splice(KEEP);
    return res.writeHead(status).end();
  };
  const server = createServer((req, res) => void answer(req, res).catch(() => res.writeHead(400).end()));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await startWebhookReceiver({ port: Number(process.argv[2]), env: process.env });
  console.log(`웹훅 수신 서버: ${url}`);
}
