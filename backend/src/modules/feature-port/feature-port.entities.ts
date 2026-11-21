import { CashDrawer } from '../../database/entities/CashDrawer.js';
import { CashDrawerAdjustment } from '../../database/entities/CashDrawerAdjustment.js';
import { CashDrawerHandover } from '../../database/entities/CashDrawerHandover.js';
import { CashDrawerLedgerEntry } from '../../database/entities/CashDrawerLedgerEntry.js';
import { CashDrawerTransaction } from '../../database/entities/CashDrawerTransaction.js';
import { CashDrawerTransfer } from '../../database/entities/CashDrawerTransfer.js';
import { ChannelBooking } from '../../database/entities/ChannelBooking.js';
import { ChannelBookingTransfer } from '../../database/entities/ChannelBookingTransfer.js';
import { ChannelSession } from '../../database/entities/ChannelSession.js';
import { CreditAdjustment } from '../../database/entities/CreditAdjustment.js';
import { CreditBill } from '../../database/entities/CreditBill.js';
import { CreditCompany } from '../../database/entities/CreditCompany.js';
import { CreditCompanyCoverage } from '../../database/entities/CreditCompanyCoverage.js';
import { CreditSettlement } from '../../database/entities/CreditSettlement.js';
import { CreditSettlementAllocation } from '../../database/entities/CreditSettlementAllocation.js';
import { DoctorFeeEntry } from '../../database/entities/DoctorFeeEntry.js';
import { DoctorFeePayout } from '../../database/entities/DoctorFeePayout.js';
import { DoctorFeePayoutLine } from '../../database/entities/DoctorFeePayoutLine.js';
import { HrAttendance } from '../../database/entities/HrAttendance.js';
import { HrEmployee } from '../../database/entities/HrEmployee.js';
import { HrEmployeeComponent } from '../../database/entities/HrEmployeeComponent.js';
import { HrLeaveEntitlement } from '../../database/entities/HrLeaveEntitlement.js';
import { HrLeaveRequest } from '../../database/entities/HrLeaveRequest.js';
import { HrLeaveType } from '../../database/entities/HrLeaveType.js';
import { HrLoan } from '../../database/entities/HrLoan.js';
import { HrLoanInstallment } from '../../database/entities/HrLoanInstallment.js';
import { HrPayrollRun } from '../../database/entities/HrPayrollRun.js';
import { HrPayslip } from '../../database/entities/HrPayslip.js';
import { HrPayslipLine } from '../../database/entities/HrPayslipLine.js';
import { HrSalaryComponent } from '../../database/entities/HrSalaryComponent.js';
import { HrSetting } from '../../database/entities/HrSetting.js';
import { InpatientAdvance } from '../../database/entities/InpatientAdvance.js';
import { InpatientBillingAccount } from '../../database/entities/InpatientBillingAccount.js';
import { InpatientCharge } from '../../database/entities/InpatientCharge.js';
import { InpatientRoomTariff } from '../../database/entities/InpatientRoomTariff.js';
import { MedicalCertificate } from '../../database/entities/MedicalCertificate.js';
import { MedicalCertificateTemplate } from '../../database/entities/MedicalCertificateTemplate.js';
import { Membership } from '../../database/entities/Membership.js';
import { MembershipDiscountUsage } from '../../database/entities/MembershipDiscountUsage.js';
import { MembershipMember } from '../../database/entities/MembershipMember.js';
import { MembershipRenewal } from '../../database/entities/MembershipRenewal.js';
import { MembershipScheme } from '../../database/entities/MembershipScheme.js';
import { MembershipSchemeDiscount } from '../../database/entities/MembershipSchemeDiscount.js';
import { OpticalExamination } from '../../database/entities/OpticalExamination.js';
import { OpticalOrder } from '../../database/entities/OpticalOrder.js';
import { OpticalOrderAllocation } from '../../database/entities/OpticalOrderAllocation.js';
import { OpticalOrderLine } from '../../database/entities/OpticalOrderLine.js';
import { OpticalPayment } from '../../database/entities/OpticalPayment.js';
import { OpticalProduct } from '../../database/entities/OpticalProduct.js';
import { OpticalPurchaseReceipt } from '../../database/entities/OpticalPurchaseReceipt.js';
import { OpticalRepair } from '../../database/entities/OpticalRepair.js';
import { OpticalStockBatch } from '../../database/entities/OpticalStockBatch.js';
import { PettyCashVoucher } from '../../database/entities/PettyCashVoucher.js';
import { QueueCounter } from '../../database/entities/QueueCounter.js';
import { QueueServicePoint } from '../../database/entities/QueueServicePoint.js';
import { QueueToken } from '../../database/entities/QueueToken.js';
import { ReferralCommissionPayout } from '../../database/entities/ReferralCommissionPayout.js';
import { ReferralPartner } from '../../database/entities/ReferralPartner.js';
import { ReferralPartnerBill } from '../../database/entities/ReferralPartnerBill.js';
import { ReferralPartnerBillLine } from '../../database/entities/ReferralPartnerBillLine.js';
import { ReferralPartnerLedgerEntry } from '../../database/entities/ReferralPartnerLedgerEntry.js';
import { ReferralPartnerReceipt } from '../../database/entities/ReferralPartnerReceipt.js';
import { ReferralReferenceBook } from '../../database/entities/ReferralReferenceBook.js';
import { StoreAdjustment } from '../../database/entities/StoreAdjustment.js';
import { StoreBatch } from '../../database/entities/StoreBatch.js';
import { StoreGrn } from '../../database/entities/StoreGrn.js';
import { StoreGrnLine } from '../../database/entities/StoreGrnLine.js';
import { StoreIssue } from '../../database/entities/StoreIssue.js';
import { StoreIssueLine } from '../../database/entities/StoreIssueLine.js';
import { StoreItem } from '../../database/entities/StoreItem.js';
import { StoreItemCategory } from '../../database/entities/StoreItemCategory.js';
import { StoreLocation } from '../../database/entities/StoreLocation.js';
import { StoreRequest } from '../../database/entities/StoreRequest.js';
import { StoreRequestLine } from '../../database/entities/StoreRequestLine.js';
import { StoreReturn } from '../../database/entities/StoreReturn.js';
import { StoreReturnLine } from '../../database/entities/StoreReturnLine.js';
import { StoreStockLedger } from '../../database/entities/StoreStockLedger.js';
import { SupplierPaymentVoucher } from '../../database/entities/SupplierPaymentVoucher.js';
import { SupplierPaymentVoucherLine } from '../../database/entities/SupplierPaymentVoucherLine.js';
import { WardMedicineIssue } from '../../database/entities/WardMedicineIssue.js';
import { WardMedicineIssueAllocation } from '../../database/entities/WardMedicineIssueAllocation.js';
import { WardMedicineRequest } from '../../database/entities/WardMedicineRequest.js';
import { WardMedicineRequestLine } from '../../database/entities/WardMedicineRequestLine.js';
import { WardMedicineReturn } from '../../database/entities/WardMedicineReturn.js';

export const featurePortEntities = [
  CashDrawer,
  CashDrawerAdjustment,
  CashDrawerHandover,
  CashDrawerLedgerEntry,
  CashDrawerTransaction,
  CashDrawerTransfer,
  ChannelBooking,
  ChannelBookingTransfer,
  ChannelSession,
  CreditAdjustment,
  CreditBill,
  CreditCompany,
  CreditCompanyCoverage,
  CreditSettlement,
  CreditSettlementAllocation,
  DoctorFeeEntry,
  DoctorFeePayout,
  DoctorFeePayoutLine,
  HrAttendance,
  HrEmployee,
  HrEmployeeComponent,
  HrLeaveEntitlement,
  HrLeaveRequest,
  HrLeaveType,
  HrLoan,
  HrLoanInstallment,
  HrPayrollRun,
  HrPayslip,
  HrPayslipLine,
  HrSalaryComponent,
  HrSetting,
  InpatientAdvance,
  InpatientBillingAccount,
  InpatientCharge,
  InpatientRoomTariff,
  MedicalCertificate,
  MedicalCertificateTemplate,
  Membership,
  MembershipDiscountUsage,
  MembershipMember,
  MembershipRenewal,
  MembershipScheme,
  MembershipSchemeDiscount,
  OpticalExamination,
  OpticalOrder,
  OpticalOrderAllocation,
  OpticalOrderLine,
  OpticalPayment,
  OpticalProduct,
  OpticalPurchaseReceipt,
  OpticalRepair,
  OpticalStockBatch,
  PettyCashVoucher,
  QueueCounter,
  QueueServicePoint,
  QueueToken,
  ReferralCommissionPayout,
  ReferralPartner,
  ReferralPartnerBill,
  ReferralPartnerBillLine,
  ReferralPartnerLedgerEntry,
  ReferralPartnerReceipt,
  ReferralReferenceBook,
  StoreAdjustment,
  StoreBatch,
  StoreGrn,
  StoreGrnLine,
  StoreIssue,
  StoreIssueLine,
  StoreItem,
  StoreItemCategory,
  StoreLocation,
  StoreRequest,
  StoreRequestLine,
  StoreReturn,
  StoreReturnLine,
  StoreStockLedger,
  SupplierPaymentVoucher,
  SupplierPaymentVoucherLine,
  WardMedicineIssue,
  WardMedicineIssueAllocation,
  WardMedicineRequest,
  WardMedicineRequestLine,
  WardMedicineReturn,
];
