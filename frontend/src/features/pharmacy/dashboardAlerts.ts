export const pharmacyAlerts = [
  { key: 'lowStock', label: 'Low stock', detail: 'Batches at or below reorder level', filter: 'low-stock' },
  { key: 'expired', label: 'Expired', detail: 'Batches with stock past expiry', filter: 'expired-stock' },
  { key: 'expiring', label: 'Expiring soon', detail: 'Batches expiring within 90 days', filter: 'expiring-stock' },
  { key: 'quarantined', label: 'Quarantined', detail: 'Batches held from use', filter: 'quarantined-stock' },
] as const;
