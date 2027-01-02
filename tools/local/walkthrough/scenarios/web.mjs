// 팬 웹의 사용자 흐름. 갈래마다 scenarios/web/ 아래 파일로 나눴다
import browse from './web/browse.mjs';
import purchase from './web/purchase.mjs';

export default [...browse, ...purchase];
