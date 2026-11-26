import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Permission to add and edit wards and beds from the app (previously only possible in the database). */
export class WardManagement1797390000000 implements MigrationInterface {
  name = 'WardManagement1797390000000';
  public async up(q: QueryRunner): Promise<void> {
    await q.query("INSERT IGNORE INTO permissions (code, module, action, description) VALUES ('inpatient.wards.manage', 'inpatient', 'wards_manage', 'Add and edit wards and beds')");
    await q.query("INSERT IGNORE INTO role_permissions (role_id, permission_id) SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'inpatient.wards.manage' WHERE r.code IN ('super_admin', 'hospital_manager')");
  }
  public async down(q: QueryRunner): Promise<void> {
    await q.query("DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'inpatient.wards.manage'");
    await q.query("DELETE FROM permissions WHERE code = 'inpatient.wards.manage'");
  }
}
