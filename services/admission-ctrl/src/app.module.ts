// admission-ctrl 앱 모듈: 리더 루프와 묶음 게시. 앱 포트로 내는 REST API는 없다. 제어 gRPC는 이 모듈이 아니라 start.ts가 제어 전용 포트로 연다(OPS-300).
import { type DynamicModule, Module } from '@nestjs/common';
import { LeaderModule, type LeaderModuleOptions } from './modules/leader/index.js';

@Module({})
export class AppModule {
  static register(o: LeaderModuleOptions): DynamicModule {
    return { module: AppModule, imports: [LeaderModule.register(o)] };
  }
}
