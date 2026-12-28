import assert from 'node:assert/strict';
import test from 'node:test';
import { withObjectParticle } from './josa.ts';

test('SCR-048 목적격 조사는 받침에 맞추고, 끝의 괄호는 읽지 않는다', () => {
  assert.equal(withObjectParticle('공연장'), '공연장을');
  assert.equal(withObjectParticle('아티스트'), '아티스트를');
  assert.equal(withObjectParticle('표시 사항(휠체어석 포함)'), '표시 사항(휠체어석 포함)을');
  assert.equal(withObjectParticle('판매자 신원정보와 사업자 진위'), '판매자 신원정보와 사업자 진위를');
});

test('SCR-048 한글로 끝나지 않는 이름은 조사를 어림하지 않는다', () => {
  assert.equal(withObjectParticle('LUMEN'), '‘LUMEN’ 항목을');
  assert.equal(withObjectParticle('피켓홀 2'), '‘피켓홀 2’ 항목을');
});
