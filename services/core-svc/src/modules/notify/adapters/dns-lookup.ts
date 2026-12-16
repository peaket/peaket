// BAT-455 웹 푸시 주소의 이름 해석(기본값). 시험은 같은 모양의 함수를 끼운다.
// all·verbatim: IPv4·IPv6 주소를 모두, 시스템이 준 차례대로 돌려준다. 푸시 대상 검사(사설 주소 차단)가
// 한 주소만 보고 넘어가지 않게 하려면 모든 주소를 봐야 한다.
import { lookup } from 'node:dns/promises';
import type { PushLookup } from '../domain/fan-notify-ports.js';

export const dnsLookup: PushLookup = (hostname) => lookup(hostname, { all: true, verbatim: true });
