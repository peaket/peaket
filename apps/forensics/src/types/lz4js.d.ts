// lz4js 0.2.0은 타입 선언을 싣지 않는다. 우리가 쓰는 두 함수만 좁게 적는다.
declare module 'lz4js' {
  export function compress(input: Uint8Array | ArrayLike<number>, maxSize?: number): Uint8Array;
  export function decompress(input: Uint8Array | ArrayLike<number>, maxSize?: number): Uint8Array;
}
