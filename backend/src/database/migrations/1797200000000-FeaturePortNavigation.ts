import type {MigrationInterface,QueryRunner} from 'typeorm';
const entries=[
 ['hr','HR','/hr','hr.view'],['payroll','Payroll','/payroll','payroll.view'],['stores','General Stores','/stores','stores.view'],
 ['credit_companies','Credit Companies','/credit-companies','credit_companies.view'],['referral_partners','Referral Partners','/referral-partners','referral_partners.view'],
 ['memberships','Memberships','/memberships','memberships.view'],['supplier_payments','Supplier Payments','/supplier-payments','supplier_payments.view'],
 ['cash_management','Cash Management','/cash-management','cash_management.view'],['channelling','Channelling','/channelling','channelling.view'],
 ['doctor_payments','Doctor Payments','/doctor-payments','doctor_payments.view'],['queue_tokens','Queue Console','/queue-tokens','queue.view'],
 ['optician','Optician','/optician','optician.view'],['medical_certificates','Medical Certificates','/medical-certificates','certificates.view'],
 ['inpatient_billing','Inpatient Billing','/inpatient-billing','inpatient_billing.view'],['ward_requests','Ward Medicine Requests','/ward-requests','inpatient_billing.view'],
] as const;
export class FeaturePortNavigation1797200000000 implements MigrationInterface{
 name='FeaturePortNavigation1797200000000';
 async up(q:QueryRunner):Promise<void>{
  for(const [index,[key,label,route,permission]] of entries.entries())await q.query("INSERT INTO menus (code,label,route,icon,permission_code,sort_order,is_system,is_active) SELECT ?,?,?, 'hospital',?, ?,1,1 WHERE NOT EXISTS (SELECT 1 FROM menus WHERE code=? OR route=?)",[`feature_port_${key}`,label,route,permission,200+index,`feature_port_${key}`,route]);
  await q.query("INSERT IGNORE INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r JOIN permissions p ON p.code='inpatient_billing.view' WHERE r.code='pharmacist'");
 }
 async down(q:QueryRunner):Promise<void>{
  for(const[key]of entries)await q.query('DELETE FROM menus WHERE code=?',[`feature_port_${key}`]);
  await q.query("DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code='pharmacist' AND p.code='inpatient_billing.view'");
 }
}
