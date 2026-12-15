// 카카오톡 공유(카카오 공식 JavaScript SDK). 공유하기 창에서 [카카오톡]을 누를 때만 싣는다.
// 열쇠는 공개 값 NEXT_PUBLIC_KAKAO_JS_KEY이고, 카카오 콘솔에 이 사이트의 주소를 웹 도메인으로 등록해야 열린다.

const SDK = 'https://t1.kakaocdn.net/kakao_js_sdk/2.8.1/kakao.min.js';
const SDK_SRI = 'sha384-OL+ylM/iuPLtW5U3XcvLSGhE8JzReKDank5InqlHGWPhb4140/yrBw0bg0y7+C9J';

interface KakaoSdk {
  init(key: string): void;
  isInitialized(): boolean;
  Share: { sendDefault(o: object): Promise<void> | void };
}
declare global {
  interface Window {
    Kakao?: KakaoSdk;
  }
}

const KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY ?? '';
export const kakaoReady = (): boolean => KEY !== '';

let loading: Promise<void> | null = null;

function loadSdk(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SDK;
    s.integrity = SDK_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(new Error('카카오 SDK를 받지 못했다'));
    };
    document.head.append(s);
  });
  return loading;
}

export async function shareToKakao({ title, url, imageUrl }: { title: string; url: string; imageUrl?: string | undefined }): Promise<void> {
  await loadSdk();
  const kakao = window.Kakao;
  if (!kakao) throw new Error('카카오 SDK가 없다');
  if (!kakao.isInitialized()) kakao.init(KEY);
  const link = { mobileWebUrl: url, webUrl: url };
  await kakao.Share.sendDefault(
    imageUrl
      ? { objectType: 'feed', content: { title, description: 'PEAKET에서 예매하기', imageUrl, link }, buttons: [{ title: '공연 보기', link }] }
      : { objectType: 'text', text: title, link, buttonTitle: '공연 보기' },
  );
}
