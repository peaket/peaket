// 배너 이미지 기준 주소(openapi HomeFeed.banners[].imageUrl, ADR-0199 결정 4).
// 게시된 image_key는 파생본 파일까지 포함한 키(`banner/{imageId}/{파일}`)이고, 계약 imageUrl은
// 화면이 `{imageUrl}/{폭}.{형식}`을 붙일 수 있는 기준 주소(`{origin}/banner/{imageId}`)다.
import { describe, expect, test } from 'vitest';
import { bannerImageUrl, bannerMaxWidth } from '../src/modules/catalog/adapters/db/drizzle-home-feed-source.js';

describe('bannerMaxWidth', () => {
  test('게시한 키의 파일 이름에서 가장 넓은 파생본의 폭을 읽고, 그 꼴이 아니면 모른다고 한다', () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    expect(bannerMaxWidth(`banner/${id}/960.webp`)).toEqual({ imageMaxWidth: 960 });
    expect(bannerMaxWidth(`/banner/${id}/1280.webp`)).toEqual({ imageMaxWidth: 1280 });
    expect(bannerMaxWidth('home-banners/b1')).toEqual({});
    expect(bannerMaxWidth('https://cdn.example/banner/x')).toEqual({});
  });
});

describe('bannerImageUrl', () => {
  test('게시된 파생본 키는 파일 이름을 뺀 기준 주소를 돌려준다', () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    expect(bannerImageUrl('https://img.peaket.test', `banner/${id}/960.webp`)).toBe(`https://img.peaket.test/banner/${id}`);
    expect(bannerImageUrl('https://img.peaket.test/', `banner/${id}/1280.webp`)).toBe(`https://img.peaket.test/banner/${id}`);
  });

  test('이미 기준인 키·절대 주소는 그대로 쓴다', () => {
    expect(bannerImageUrl('https://img.peaket.test', 'home-banners/b1')).toBe('https://img.peaket.test/home-banners/b1');
    expect(bannerImageUrl('https://img.peaket.test', 'https://cdn.example/banner/x')).toBe('https://cdn.example/banner/x');
  });
});
