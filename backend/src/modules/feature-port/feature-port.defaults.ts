/** Defaults for newly created staff roles. Existing role customizations are preserved. */
export const featurePortRolePermissions: Record<string, readonly string[]> = {
  "admissions_clerk": [
    "credit_companies.view",
    "inpatient_billing.manage",
    "inpatient_billing.view",
    "memberships.view"
  ],
  "cashier": [
    "cash_management.operate",
    "cash_management.view",
    "channelling.book",
    "channelling.view",
    "credit_companies.manage",
    "credit_companies.view",
    "doctor_payments.view",
    "inpatient_billing.finalize",
    "inpatient_billing.manage",
    "inpatient_billing.view",
    "memberships.manage",
    "memberships.view",
    "optician.sell",
    "optician.view",
    "queue.call",
    "queue.issue",
    "queue.view",
    "referral_partners.manage",
    "referral_partners.view",
    "supplier_payments.settle",
    "supplier_payments.view"
  ],
  "emergency_nurse": [
    "stores.request",
    "stores.view"
  ],
  "emergency_physician": [
    "certificates.issue",
    "certificates.view"
  ],
  "finance_officer": [
    "cash_management.approve",
    "cash_management.operate",
    "cash_management.view",
    "channelling.view",
    "credit_companies.manage",
    "credit_companies.settle",
    "credit_companies.view",
    "doctor_payments.pay",
    "doctor_payments.view",
    "hr.view",
    "inpatient_billing.finalize",
    "inpatient_billing.manage",
    "inpatient_billing.view",
    "memberships.manage",
    "memberships.view",
    "optician.view",
    "payroll.manage",
    "payroll.view",
    "referral_partners.finance",
    "referral_partners.manage",
    "referral_partners.view",
    "stores.view",
    "supplier_payments.settle",
    "supplier_payments.view"
  ],
  "front_desk": [
    "certificates.view",
    "channelling.book",
    "channelling.manage",
    "channelling.view",
    "credit_companies.view",
    "memberships.manage",
    "memberships.view",
    "optician.sell",
    "optician.view",
    "queue.call",
    "queue.issue",
    "queue.view",
    "referral_partners.manage",
    "referral_partners.view"
  ],
  "hospital_manager": [
    "cash_management.approve",
    "cash_management.operate",
    "cash_management.view",
    "certificates.manage_templates",
    "certificates.view",
    "channelling.book",
    "channelling.manage",
    "channelling.view",
    "credit_companies.manage",
    "credit_companies.settle",
    "credit_companies.view",
    "doctor_payments.pay",
    "doctor_payments.view",
    "hr.approve",
    "hr.manage",
    "hr.view",
    "inpatient_billing.finalize",
    "inpatient_billing.manage",
    "inpatient_billing.view",
    "memberships.manage",
    "memberships.view",
    "optician.manage",
    "optician.sell",
    "optician.view",
    "payroll.manage",
    "payroll.view",
    "queue.call",
    "queue.issue",
    "queue.manage",
    "queue.view",
    "referral_partners.finance",
    "referral_partners.manage",
    "referral_partners.view",
    "stores.approve",
    "stores.manage",
    "stores.request",
    "stores.view",
    "supplier_payments.approve",
    "supplier_payments.view",
    "ward_requests.create",
    "ward_requests.issue"
  ],
  "inventory_clerk": [
    "optician.manage",
    "optician.view",
    "stores.manage",
    "stores.request",
    "stores.view",
    "supplier_payments.view"
  ],
  "lab_technician": [
    "queue.call",
    "queue.issue",
    "queue.view",
    "referral_partners.view",
    "stores.request",
    "stores.view"
  ],
  "medical_records_officer": [
    "certificates.manage_templates",
    "certificates.view"
  ],
  "pharmacist": [
    "inpatient_billing.view",
    "memberships.view",
    "queue.call",
    "queue.issue",
    "queue.view",
    "ward_requests.issue"
  ],
  "physician": [
    "certificates.issue",
    "certificates.view",
    "channelling.view",
    "optician.manage",
    "optician.view",
    "queue.view"
  ],
  "procurement_officer": [
    "optician.manage",
    "optician.view",
    "stores.manage",
    "stores.request",
    "stores.view",
    "supplier_payments.prepare",
    "supplier_payments.view"
  ],
  "quality_auditor": [
    "cash_management.view",
    "certificates.view",
    "memberships.view",
    "queue.view",
    "referral_partners.view",
    "stores.view",
    "supplier_payments.view"
  ],
  "radiology_technician": [
    "queue.call",
    "queue.issue",
    "queue.view",
    "stores.request",
    "stores.view"
  ],
  "support_agent": [
    "memberships.view",
    "queue.view"
  ],
  "theatre_coordinator": [
    "stores.request",
    "stores.view"
  ],
  "ward_nurse": [
    "inpatient_billing.view",
    "stores.request",
    "stores.view",
    "ward_requests.create"
  ]
};

export const featurePortMenus = [
  {"code": "feature_port_hr", "label": "HR", "route": "/hr", "icon": "hospital", "permissionCode": "hr.view", "parentCode": null, "sortOrder": 200},
  {"code": "feature_port_payroll", "label": "Payroll", "route": "/payroll", "icon": "hospital", "permissionCode": "payroll.view", "parentCode": null, "sortOrder": 201},
  {"code": "feature_port_stores", "label": "General Stores", "route": "/stores", "icon": "hospital", "permissionCode": "stores.view", "parentCode": null, "sortOrder": 202},
  {"code": "feature_port_credit_companies", "label": "Credit Companies", "route": "/credit-companies", "icon": "hospital", "permissionCode": "credit_companies.view", "parentCode": null, "sortOrder": 203},
  {"code": "feature_port_referral_partners", "label": "Referral Partners", "route": "/referral-partners", "icon": "hospital", "permissionCode": "referral_partners.view", "parentCode": null, "sortOrder": 204},
  {"code": "feature_port_memberships", "label": "Memberships", "route": "/memberships", "icon": "hospital", "permissionCode": "memberships.view", "parentCode": null, "sortOrder": 205},
  {"code": "feature_port_supplier_payments", "label": "Supplier Payments", "route": "/supplier-payments", "icon": "hospital", "permissionCode": "supplier_payments.view", "parentCode": null, "sortOrder": 206},
  {"code": "feature_port_cash_management", "label": "Cash Management", "route": "/cash-management", "icon": "hospital", "permissionCode": "cash_management.view", "parentCode": null, "sortOrder": 207},
  {"code": "feature_port_channelling", "label": "Channelling", "route": "/channelling", "icon": "hospital", "permissionCode": "channelling.view", "parentCode": null, "sortOrder": 208},
  {"code": "feature_port_doctor_payments", "label": "Doctor Payments", "route": "/doctor-payments", "icon": "hospital", "permissionCode": "doctor_payments.view", "parentCode": null, "sortOrder": 209},
  {"code": "feature_port_queue_tokens", "label": "Queue Console", "route": "/queue-tokens", "icon": "hospital", "permissionCode": "queue.view", "parentCode": null, "sortOrder": 210},
  {"code": "feature_port_optician", "label": "Optician", "route": "/optician", "icon": "hospital", "permissionCode": "optician.view", "parentCode": null, "sortOrder": 211},
  {"code": "feature_port_medical_certificates", "label": "Medical Certificates", "route": "/medical-certificates", "icon": "hospital", "permissionCode": "certificates.view", "parentCode": null, "sortOrder": 212},
  {"code": "feature_port_inpatient_billing", "label": "Inpatient Billing", "route": "/inpatient-billing", "icon": "hospital", "permissionCode": "inpatient_billing.view", "parentCode": null, "sortOrder": 213},
  {"code": "feature_port_ward_requests", "label": "Ward Medicine Requests", "route": "/ward-requests", "icon": "hospital", "permissionCode": "inpatient_billing.view", "parentCode": null, "sortOrder": 214},
];
