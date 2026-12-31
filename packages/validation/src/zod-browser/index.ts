// @peaket/validation/zod-browser: 브라우저에서 이 꾸러미의 스키마를 쓰는 파일이 첫 import로 둔다.
// Zod는 객체 스키마를 만들 때 코드 문자열을 실행할 수 있는지 떠 본다(`Function("")`). 화면의 CSP가 그것을 막고 위반으로 보고한다.
// jitless면 떠 보지 않는다. 서버에서는 가져오지 않는다(빠른 검사 코드를 못 쓴다).
import { z } from 'zod';

z.config({ jitless: true });
