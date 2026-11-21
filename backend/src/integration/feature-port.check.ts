import assert from 'node:assert/strict';
import type {CheckContext} from './context.js';
import {hospitalRoles,seedHospitalRoles} from '../database/hospital-roles.js';
import {featurePortRolePermissions} from '../modules/feature-port/feature-port.defaults.js';
export default async function check(ctx:CheckContext){
 const routes=['/hr','/payroll','/stores','/credit-companies','/referral-partners','/memberships','/supplier-payments','/cash-management','/channelling','/doctor-payments','/queue-tokens','/optician','/medical-certificates','/inpatient-billing','/ward-requests'];
 const menus:Array<{route:string;permissionCode:string;permissionId:number|null}>=await ctx.dataSource.query('SELECT m.route,m.permission_code AS permissionCode,p.id AS permissionId FROM menus m LEFT JOIN permissions p ON p.code=m.permission_code WHERE m.route IN (?) AND m.is_active=1',[routes]);
 for(const route of routes){const menu=menus.find(m=>m.route===route);assert.ok(menu,`Missing active menu: ${route}`);assert.ok(menu.permissionId,`Menu has no valid permission: ${route}`);}
 // The normal installer runs migrations before seeding staff roles. Reproduce that order.
 for(const code of new Set(hospitalRoles.flatMap(r=>r.permissions.split(' ')))){
  const [module,...parts]=code.split('.');
  const action=parts.join('_');
  await ctx.dataSource.query('INSERT IGNORE INTO permissions (code,module,action,description) VALUES (?,?,?,?)',[code,module,action,`Integration fixture ${code}`]);
 }
 await seedHospitalRoles(ctx.dataSource);
 for(const[role,codes]of Object.entries(featurePortRolePermissions)){
  const rows:Array<{code:string}>=await ctx.dataSource.query('SELECT p.code FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code=?',[role]);
  for(const code of codes)assert.ok(rows.some(p=>p.code===code),`Missing fresh-install grant: ${role} / ${code}`);
 }
 const[grant]=await ctx.dataSource.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code='pharmacist' AND p.code='inpatient_billing.view'");
 assert.equal(Number(grant.n),1,'Pharmacists need to open the ward issue queue');
 await ctx.dataSource.query("DELETE rp FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code='cashier' AND p.code='optician.sell'");
 await seedHospitalRoles(ctx.dataSource);
 const[customized]=await ctx.dataSource.query("SELECT COUNT(*) AS n FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.code='cashier' AND p.code='optician.sell'");
 assert.equal(Number(customized.n),0,'Reseeding must preserve an existing role customization');
 const required=['HrEmployee','StoreBatch','CreditBill','ReferralPartner','Membership','SupplierPaymentVoucher','CashDrawer','ChannelSession','QueueToken','OpticalOrder','MedicalCertificate','InpatientBillingAccount'];
 for(const name of required)assert.ok(ctx.dataSource.entityMetadatas.some(m=>m.name===name),`Unregistered entity: ${name}`);
}
