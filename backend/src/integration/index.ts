import check0 from './hr.check.js';
import check1 from './stores.check.js';
import check2 from './credit-companies.check.js';
import check3 from './referral-partners.check.js';
import check4 from './memberships.check.js';
import check5 from './supplier-payments.check.js';
import check6 from './cash-management.check.js';
import check7 from './channelling.check.js';
import check8 from './queue-tokens.check.js';
import check9 from './optician.check.js';
import check10 from './medical-certificates.check.js';
import check11 from './inpatient-billing.check.js';
import featurePortCheck from './feature-port.check.js';
import opWorkflowCheck from './op-workflow.check.js';
import pharmacyImportCheck from './pharmacy-import.check.js';
import labParametersCheck from './lab-parameters.check.js';
import wardsCheck from './wards.check.js';
import emergencyBillCheck from './emergency-bill.check.js';
import gstCheck from './gst.check.js';
import twoFactorCheck from './two-factor.check.js';
import drugSafetyCheck from './drug-safety.check.js';
import barcodeCheck from './barcode-administration.check.js';
import tpaCheck from './tpa.check.js';
import packagesCheck from './packages.check.js';
import reportBuilderCheck from './report-builder.check.js';
import medicineListCheck from './medicine-list.check.js';
import type { CheckContext, FeatureCheck } from './context.js';

/** Feature checks for modules ported from the legacy JSF webapp. Registered in run order. */
const checks: Array<[string, FeatureCheck]> = [
  ['hr', check0],
  ['stores', check1],
  ['credit-companies', check2],
  ['referral-partners', check3],
  ['memberships', check4],
  ['supplier-payments', check5],
  ['cash-management', check6],
  ['channelling', check7],
  ['queue-tokens', check8],
  ['optician', check9],
  ['medical-certificates', check10],
  ['inpatient-billing', check11],
  ['feature-port-wiring', featurePortCheck],
  ['op-workflow', opWorkflowCheck],
  ['pharmacy-import', pharmacyImportCheck],
  ['lab-parameters', labParametersCheck],
  ['wards', wardsCheck],
  ['emergency-bill', emergencyBillCheck],
  ['gst', gstCheck],
  ['two-factor', twoFactorCheck],
  ['drug-safety', drugSafetyCheck],
  ['barcode-administration', barcodeCheck],
  ['tpa', tpaCheck],
  ['packages', packagesCheck],
  ['report-builder', reportBuilderCheck],
  ['medicine-list', medicineListCheck],
];

export async function runFeatureChecks(ctx: CheckContext): Promise<string[]> {
  const passed: string[] = [];
  const failures: Error[] = [];
  for (const [name, check] of checks) {
    ctx.asAdmin();
    try {
      await check(ctx);
      passed.push(name);
      console.log(`Feature check passed: ${name}`);
    } catch (error) {
      const failure = new Error(`Feature check failed: ${name}`, { cause: error });
      failures.push(failure);
      console.error(failure);
    }
  }
  ctx.asAdmin();
  if (failures.length) throw new AggregateError(failures, `${failures.length} feature check(s) failed; ${passed.length} passed`);
  return passed;
}
