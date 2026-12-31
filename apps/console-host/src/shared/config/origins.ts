// 다른 앱 주소
/** 스캐너 PWA 주소(등록 코드 QR의 주소 조각에 쓴다). 빌드 때 PEAKET_SCANNER_ORIGIN으로 바꾼다 */
export const SCANNER_ORIGIN: string = __SCANNER_ORIGIN__.replace(/\/+$/, '');
