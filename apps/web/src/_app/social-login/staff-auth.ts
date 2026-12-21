import { staffLogin } from '@/features/social-login/server';

export async function staffAuthStart(request: Request, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  return staffLogin().start(request, (await ctx.params).provider);
}

export async function staffAuthCallback(request: Request, ctx: { params: Promise<{ provider: string }> }): Promise<Response> {
  return staffLogin().callback(request, (await ctx.params).provider);
}

export async function staffLogout(request: Request): Promise<Response> {
  return staffLogin().logout(request);
}
