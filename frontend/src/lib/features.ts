/**
 * Switches for whole workflows. Turning one off only hides screens and buttons: code, routes on the server and data stay.
 *
 * PHARMACY_BILLING: Medora's own pharmacy (dispensing, stock, pharmacy bills, ward medicine requests, medicines on the
 * inpatient bill). Off for hospitals that keep stock and pharmacy billing (inpatients included) in their own pharmacy
 * software; Medora then keeps only the medicine list doctors prescribe from (the Medicines screen).
 */
export const PHARMACY_BILLING = false;

/** Who sees "Medicines & Tests": anyone working with medicines, lab tests, scans or vaccines (each tab checks its own). */
export const CATALOG_PERMISSIONS = ['pharmacy.inventory.create', 'pharmacy.create', 'laboratory.view', 'laboratory.catalog.manage', 'radiology.view', 'radiology.resources.manage', 'vaccination.view', 'clinical.view', 'services.view', 'surgery.view'];
