// 빌드하지 않은 원본 cpu-task-thread.ts를 진짜 스레드로 띄운다. 원본은 가져오기를 .js로 적으므로 .ts로 잇는다.
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (specifier, context, next) => next(specifier.startsWith('.') && context.parentURL?.includes('/src/') ? specifier.replace(/\.js$/, '.ts') : specifier, context),
});
await import(new URL('../../src/modules/catalog/adapters/cpu-task-thread.ts', import.meta.url).href);
