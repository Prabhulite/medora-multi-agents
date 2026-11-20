import type { CheckContext, FeatureCheck } from './context.js';

/** Feature checks for modules ported from the legacy JSF webapp. Registered in run order. */
const checks: Array<[string, FeatureCheck]> = [];

export async function runFeatureChecks(ctx: CheckContext): Promise<string[]> {
  const passed: string[] = [];
  for (const [name, check] of checks) {
    ctx.asAdmin();
    await check(ctx);
    passed.push(name);
  }
  ctx.asAdmin();
  return passed;
}
