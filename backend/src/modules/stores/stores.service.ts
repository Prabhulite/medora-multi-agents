import { AppDataSource } from '../../config/data-source.js';
import { StoreItem } from '../../database/entities/StoreItem.js';
import { StoreItemCategory } from '../../database/entities/StoreItemCategory.js';
import { StoreLocation } from '../../database/entities/StoreLocation.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { isDup, num } from './stores.stock.js';
import type {
  CategoryInput, CategoryUpdate, ConsumptionQuery, ItemInput, ItemQuery, ItemUpdate, LedgerQuery, LocationInput, LocationUpdate,
  NearExpiryQuery, ReportStockQuery, StockQuery,
} from './stores.validators.js';

const locationRepo = () => AppDataSource.getRepository(StoreLocation);
const categoryRepo = () => AppDataSource.getRepository(StoreItemCategory);
const itemRepo = () => AppDataSource.getRepository(StoreItem);
const q = <T = any>(sql: string, params: unknown[] = []) => AppDataSource.query(sql, params) as Promise<T[]>;
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const bool = (v: unknown) => v === true || v === 1 || v === '1';

async function assertDepartment(id: number | null | undefined) {
  if (id == null) return;
  const [row] = await q('SELECT id FROM departments WHERE id = ?', [id]);
  if (!row) throw new ValidationError('Department not found');
}
async function assertCategory(id: number) {
  const category = await categoryRepo().findOneBy({ id });
  if (!category) throw new ValidationError('Item category not found');
  if (!category.isActive) throw new ValidationError('Item category is inactive');
}

export const storesService = {
  async lookups() {
    const [departments, suppliers, stores, categories, items] = await Promise.all([
      q('SELECT id, code, name FROM departments WHERE is_active = 1 ORDER BY name LIMIT 500'),
      q('SELECT id, code, name FROM suppliers WHERE is_active = 1 ORDER BY name LIMIT 500'),
      this.listLocations(),
      this.listCategories(),
      q('SELECT i.id, i.code, i.name, i.unit, i.category_id AS categoryId, i.reorder_level AS reorderLevel FROM store_items i WHERE i.is_active = 1 ORDER BY i.name LIMIT 2000'),
    ]);
    return { departments, suppliers, stores, categories, items: items.map((i) => ({ ...i, reorderLevel: num(i.reorderLevel) })) };
  },

  async listLocations() {
    const rows = await q('SELECT s.id, s.code, s.name, s.store_type AS storeType, s.department_id AS departmentId, d.name AS departmentName, s.is_active AS isActive FROM store_locations s LEFT JOIN departments d ON d.id = s.department_id ORDER BY s.store_type, s.name LIMIT 500');
    return rows.map((r) => ({ ...r, isActive: bool(r.isActive) }));
  },
  async createLocation(input: LocationInput) {
    await assertDepartment(input.departmentId);
    try { return await locationRepo().save(locationRepo().create({ code: input.code.toUpperCase(), name: input.name, storeType: input.storeType, departmentId: input.departmentId ?? null, isActive: true })); }
    catch (error) { if (isDup(error)) throw new ConflictError('Store code already exists'); throw error; }
  },
  async updateLocation(id: number, input: LocationUpdate) {
    const store = await locationRepo().findOneBy({ id });
    if (!store) throw new NotFoundError('Store not found');
    if (input.departmentId !== undefined) await assertDepartment(input.departmentId);
    Object.assign(store, input);
    if (store.storeType === 'sub' && store.departmentId == null) throw new ValidationError('Department sub-stores must be linked to a department');
    if (input.isActive === false) {
      const [open] = await q("SELECT COUNT(*) AS n FROM store_issues WHERE to_store_id = ? AND status = 'in_transit'", [id]);
      if (num(open?.n) > 0) throw new ConflictError('Receive or cancel transfers in transit to this store first');
    }
    return locationRepo().save(store);
  },

  async listCategories() {
    const rows = await q('SELECT c.id, c.code, c.name, c.is_active AS isActive, (SELECT COUNT(*) FROM store_items i WHERE i.category_id = c.id) AS itemCount FROM store_item_categories c ORDER BY c.name LIMIT 500');
    return rows.map((r) => ({ ...r, isActive: bool(r.isActive), itemCount: num(r.itemCount) }));
  },
  async createCategory(input: CategoryInput) {
    try { return await categoryRepo().save(categoryRepo().create({ code: input.code.toUpperCase(), name: input.name, isActive: true })); }
    catch (error) { if (isDup(error)) throw new ConflictError('Category code already exists'); throw error; }
  },
  async updateCategory(id: number, input: CategoryUpdate) {
    const category = await categoryRepo().findOneBy({ id });
    if (!category) throw new NotFoundError('Category not found');
    Object.assign(category, input);
    return categoryRepo().save(category);
  },

  async listItems(query: ItemQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.search) { where.push('(i.code LIKE ? OR i.name LIKE ? OR i.make LIKE ?)'); params.push(like(query.search), like(query.search), like(query.search)); }
    if (query.categoryId) { where.push('i.category_id = ?'); params.push(query.categoryId); }
    if (query.active) { where.push('i.is_active = ?'); params.push(query.active === 'true' ? 1 : 0); }
    const rows = await q(`SELECT i.id, i.code, i.name, i.category_id AS categoryId, c.name AS categoryName, i.unit, i.make, i.reorder_level AS reorderLevel, i.is_active AS isActive,
      (SELECT COALESCE(SUM(b.quantity),0) FROM store_batches b WHERE b.item_id = i.id) AS totalStock
      FROM store_items i JOIN store_item_categories c ON c.id = i.category_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.name LIMIT 500`, params);
    return rows.map((r) => ({ ...r, isActive: bool(r.isActive), reorderLevel: num(r.reorderLevel), totalStock: num(r.totalStock) }));
  },
  async createItem(input: ItemInput) {
    await assertCategory(input.categoryId);
    try { return await itemRepo().save(itemRepo().create({ ...input, code: input.code.toUpperCase(), make: input.make || null, isActive: true })); }
    catch (error) { if (isDup(error)) throw new ConflictError('Item code already exists'); throw error; }
  },
  async updateItem(id: number, input: ItemUpdate) {
    const item = await itemRepo().findOneBy({ id });
    if (!item) throw new NotFoundError('Store item not found');
    if (input.categoryId !== undefined && input.categoryId !== item.categoryId) await assertCategory(input.categoryId);
    Object.assign(item, input);
    if (input.make !== undefined) item.make = input.make || null;
    return itemRepo().save(item);
  },

  /** Batch-level stock (store_department_stock_by_batch). */
  async listStock(query: StockQuery) {
    const where: string[] = []; const params: unknown[] = [];
    if (query.includeEmpty !== 'true') where.push('b.quantity > 0');
    if (query.storeId) { where.push('b.store_id = ?'); params.push(query.storeId); }
    if (query.itemId) { where.push('b.item_id = ?'); params.push(query.itemId); }
    if (query.search) { where.push('(i.code LIKE ? OR i.name LIKE ? OR b.batch_no LIKE ?)'); params.push(like(query.search), like(query.search), like(query.search)); }
    const rows = await q(`SELECT b.id, b.store_id AS storeId, s.name AS storeName, b.item_id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, b.batch_no AS batchNo,
      DATE_FORMAT(b.expiry_date,'%Y-%m-%d') AS expiryDate, DATE_FORMAT(b.received_on,'%Y-%m-%d') AS receivedOn, b.unit_cost AS unitCost, b.quantity, b.source_type AS sourceType
      FROM store_batches b JOIN store_items i ON i.id = b.item_id JOIN store_locations s ON s.id = b.store_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY s.name, i.name, b.expiry_date IS NULL, b.expiry_date, b.id LIMIT 500`, params);
    return rows.map((r) => ({ ...r, unitCost: num(r.unitCost), quantity: num(r.quantity), value: Math.round(num(r.unitCost) * num(r.quantity) * 100) / 100 }));
  },

  async stockReport(query: ReportStockQuery) {
    const where = ['b.quantity > 0']; const params: unknown[] = [];
    if (query.storeId) { where.push('b.store_id = ?'); params.push(query.storeId); }
    if (query.categoryId) { where.push('i.category_id = ?'); params.push(query.categoryId); }
    if (query.search) { where.push('(i.code LIKE ? OR i.name LIKE ?)'); params.push(like(query.search), like(query.search)); }
    const rows = await q(`SELECT b.store_id AS storeId, s.name AS storeName, i.id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, c.name AS categoryName, i.reorder_level AS reorderLevel,
      SUM(b.quantity) AS quantity, SUM(b.quantity * b.unit_cost) AS value, COUNT(*) AS batchCount, DATE_FORMAT(MIN(b.expiry_date),'%Y-%m-%d') AS nearestExpiry
      FROM store_batches b JOIN store_items i ON i.id = b.item_id JOIN store_item_categories c ON c.id = i.category_id JOIN store_locations s ON s.id = b.store_id
      WHERE ${where.join(' AND ')} GROUP BY b.store_id, s.name, i.id, i.code, i.name, i.unit, c.name, i.reorder_level ORDER BY s.name, i.name LIMIT 2000`, params);
    const data = rows.map((r) => ({ ...r, reorderLevel: num(r.reorderLevel), quantity: num(r.quantity), value: num(r.value), batchCount: num(r.batchCount) }));
    return { rows: data, totalValue: Math.round(data.reduce((sum, r) => sum + r.value * 100, 0)) / 100 };
  },

  async ledger(query: LedgerQuery) {
    const item = await itemRepo().findOneBy({ id: query.itemId });
    if (!item) throw new NotFoundError('Store item not found');
    const base = ['l.item_id = ?']; const params: unknown[] = [query.itemId];
    if (query.storeId) { base.push('l.store_id = ?'); params.push(query.storeId); }
    let opening = 0;
    if (query.from) {
      const [row] = await q(`SELECT COALESCE(SUM(l.qty_in) - SUM(l.qty_out),0) AS bal FROM store_stock_ledger l WHERE ${base.join(' AND ')} AND l.movement_date < ?`, [...params, query.from]);
      opening = num(row?.bal);
    }
    const where = [...base]; const p2 = [...params];
    if (query.from) { where.push('l.movement_date >= ?'); p2.push(query.from); }
    if (query.to) { where.push('l.movement_date <= ?'); p2.push(query.to); }
    const rows = await q(`SELECT l.id, DATE_FORMAT(l.movement_date,'%Y-%m-%d') AS movementDate, l.movement_type AS movementType, l.reference_type AS referenceType, l.reference_id AS referenceId,
      l.reference_number AS referenceNumber, l.store_id AS storeId, s.name AS storeName, l.batch_id AS batchId, b.batch_no AS batchNo, l.qty_in AS qtyIn, l.qty_out AS qtyOut,
      l.balance_after AS batchBalance, l.unit_cost AS unitCost, l.notes, u.username AS userName, l.created_at AS createdAt
      FROM store_stock_ledger l JOIN store_locations s ON s.id = l.store_id JOIN store_batches b ON b.id = l.batch_id LEFT JOIN users u ON u.id = l.created_by_user_id
      WHERE ${where.join(' AND ')} ORDER BY l.movement_date, l.id LIMIT 2000`, p2);
    let running = opening;
    const entries = rows.map((r) => { running += num(r.qtyIn) - num(r.qtyOut); return { ...r, qtyIn: num(r.qtyIn), qtyOut: num(r.qtyOut), batchBalance: num(r.batchBalance), unitCost: num(r.unitCost), runningBalance: running }; });
    return { item: { id: item.id, code: item.code, name: item.name, unit: item.unit }, openingBalance: opening, closingBalance: running, entries };
  },

  async reorderReport(storeId?: number) {
    const rows = await q(`SELECT i.id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit, c.name AS categoryName, i.reorder_level AS reorderLevel, COALESCE(SUM(b.quantity),0) AS quantity
      FROM store_items i JOIN store_item_categories c ON c.id = i.category_id LEFT JOIN store_batches b ON b.item_id = i.id ${storeId ? 'AND b.store_id = ?' : ''}
      WHERE i.is_active = 1 AND i.reorder_level > 0 GROUP BY i.id, i.code, i.name, i.unit, c.name, i.reorder_level HAVING quantity <= i.reorder_level ORDER BY i.name LIMIT 1000`, storeId ? [storeId] : []);
    return rows.map((r) => ({ ...r, reorderLevel: num(r.reorderLevel), quantity: num(r.quantity), shortfall: num(r.reorderLevel) - num(r.quantity) }));
  },

  /** Net department consumption (issues less issue returns) for issues dated within the range. */
  async consumptionReport(query: ConsumptionQuery) {
    const where = ["si.issue_type = 'department'", "si.status = 'issued'", 'si.issued_on BETWEEN ? AND ?']; const params: unknown[] = [query.from, query.to];
    if (query.departmentId) { where.push('si.department_id = ?'); params.push(query.departmentId); }
    if (query.storeId) { where.push('si.from_store_id = ?'); params.push(query.storeId); }
    const rows = await q(`SELECT si.department_id AS departmentId, d.name AS departmentName, i.id AS itemId, i.code AS itemCode, i.name AS itemName, i.unit,
      SUM(l.quantity) AS issuedQty, SUM(l.returned_qty) AS returnedQty, SUM((l.quantity - l.returned_qty) * l.unit_cost) AS value
      FROM store_issue_lines l JOIN store_issues si ON si.id = l.issue_id JOIN departments d ON d.id = si.department_id JOIN store_items i ON i.id = l.item_id
      WHERE ${where.join(' AND ')} GROUP BY si.department_id, d.name, i.id, i.code, i.name, i.unit ORDER BY d.name, i.name LIMIT 2000`, params);
    const data = rows.map((r) => ({ ...r, issuedQty: num(r.issuedQty), returnedQty: num(r.returnedQty), netQty: num(r.issuedQty) - num(r.returnedQty), value: num(r.value) }));
    return { from: query.from, to: query.to, rows: data, totalValue: Math.round(data.reduce((s, r) => s + r.value * 100, 0)) / 100 };
  },

  async nearExpiryReport(query: NearExpiryQuery) {
    const params: unknown[] = [query.days];
    if (query.storeId) params.push(query.storeId);
    const rows = await q(`SELECT b.id AS batchId, s.name AS storeName, i.code AS itemCode, i.name AS itemName, i.unit, b.batch_no AS batchNo, DATE_FORMAT(b.expiry_date,'%Y-%m-%d') AS expiryDate,
      DATEDIFF(b.expiry_date, CURDATE()) AS daysToExpiry, b.quantity, b.unit_cost AS unitCost
      FROM store_batches b JOIN store_items i ON i.id = b.item_id JOIN store_locations s ON s.id = b.store_id
      WHERE b.quantity > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY) ${query.storeId ? 'AND b.store_id = ?' : ''}
      ORDER BY b.expiry_date, i.name LIMIT 1000`, params);
    return rows.map((r) => ({ ...r, daysToExpiry: num(r.daysToExpiry), quantity: num(r.quantity), unitCost: num(r.unitCost), value: Math.round(num(r.quantity) * num(r.unitCost) * 100) / 100, expired: num(r.daysToExpiry) < 0 }));
  },
};
