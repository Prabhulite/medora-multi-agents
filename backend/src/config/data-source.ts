import 'reflect-metadata';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DataSource } from 'typeorm';
import {
  Appointment,
  AppointmentStatusHistory,
  ClinicalEncounter,
  DiagnosisTerm,
  ClinicalEncounterAddendum,
  Medication,
  Prescription,
  Ward,
  Bed,
  Admission,
  DischargeMedicationReview,
  HomeMedication,
  DischargeHomeMedicationReview,
  AdmissionHomeMedicationReview,
  BedTransfer,
  MedicationAdministration,
  Refund,
  EmergencyCase,
  OperatingRoom,
  SurgeryCase,
  NursingCarePlan,
  NursingCarePlanReview,
  NursingHandoff,
  NursingHandoffAssignment,
  NursingHandoffEscalation,
  InsuranceClaim,
  ChargeMaster,
  ServiceCategory,
  ServiceMaster,
  DutyShift,
  AmbulanceVehicle,
  AmbulanceTrip,
  AmbulanceDriver,
  BloodUnit,
  BloodUnitEvent,
  UserNotification,
  DoctorAccountLinkEvent,
  NursingObservation,
  Invoice,
  InvoiceItem,
  Payment,
  CashierCloseout,
  CashDeposit,
  CashDepositSettlement,
  InventoryBatch,
  StockTransaction,
  Supplier,
  PurchaseOrder,
  PurchaseOrderItem,
  LaboratoryTest,
  LaboratoryTestRevision,
  LaboratoryOrder,
  RadiologyModality,
  RadiologyOrder,
  RadiologyReportAddendum,
  RadiologyReportArchive,
  LaboratoryResultAddendum,
  LaboratoryReportArchive,
  LaboratoryCommunication,
  RadiologyCommunication,
  RadiologyScheduleEvent,
  RadiologyResource,
  SystemAuditLog,
  Department,
  Doctor,
  DoctorConsultationFee,
  DoctorDocument,
  DoctorLeave,
  DoctorSchedule,
  DoctorTimeSlot,
  HospitalDocument,
  HospitalProfile,
  Menu,
  NumberSequence,
  Patient,
  PatientAddress,
  PatientAllergy,
  PatientConsent,
  PatientCommunication,
  PatientAuditLog,
  PatientContact,
  PatientDocument,
  PatientEmergencyContact,
  PatientIdentification,
  PatientMedicalHistory,
  PatientVisit,
  Permission,
  RegistrationSource,
  RegistrationSourceEvent,
  Role,
  Specialization,
  User,
} from '../database/entities/index.js';
import { env } from './env.js';
import { featurePortEntities } from '../modules/feature-port/feature-port.entities.js';
import { ExpenseActivity } from '../database/entities/ExpenseActivity.js';
import { SupportTicket } from '../database/entities/SupportTicket.js';
import { SupportTicketResponse } from '../database/entities/SupportTicketResponse.js';
import { ChatMessage } from '../database/entities/ChatMessage.js';
import { SupplierInvoice } from '../database/entities/SupplierInvoice.js';
import { SupplierInvoicePayment } from '../database/entities/SupplierInvoicePayment.js';
import { Vaccine } from '../database/entities/Vaccine.js';
import { PatientImmunization } from '../database/entities/PatientImmunization.js';
import { GlucoseReading } from '../database/entities/GlucoseReading.js';
import { FixedAsset } from '../database/entities/FixedAsset.js';
import { FixedAssetMaintenance } from '../database/entities/FixedAssetMaintenance.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const AppDataSource = new DataSource({
  type: 'mysql',
  host: env.DB_HOST,
  port: env.DB_PORT,
  username: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  entities: [
    ...featurePortEntities,
    Vaccine,
    PatientImmunization,
    GlucoseReading,
    FixedAsset,
    FixedAssetMaintenance,
    ExpenseActivity,
    SupportTicket,
    SupportTicketResponse,
    ChatMessage,
    SupplierInvoice,
    SupplierInvoicePayment,
    User,
    Role,
    Permission,
    Menu,
    Department,
    HospitalProfile,
    HospitalDocument,
    Specialization,
    Doctor,
    DoctorConsultationFee,
    DoctorSchedule,
    DoctorLeave,
    DoctorDocument,
    NumberSequence,
    RegistrationSource,
    RegistrationSourceEvent,
    Patient,
    PatientAddress,
    PatientContact,
    PatientIdentification,
    PatientEmergencyContact,
    PatientDocument,
    PatientAllergy,
    PatientConsent,
    PatientCommunication,
    PatientMedicalHistory,
    PatientVisit,
    PatientAuditLog,
    Appointment,
    AppointmentStatusHistory,
    ClinicalEncounter,
    DiagnosisTerm,
    ClinicalEncounterAddendum,
    Medication,
    Prescription,
    Ward,
    Bed,
    Admission,
    DischargeMedicationReview,
    HomeMedication,
    DischargeHomeMedicationReview,
    AdmissionHomeMedicationReview,
    BedTransfer,
    MedicationAdministration,
    Refund,
    EmergencyCase,
    OperatingRoom,
    SurgeryCase,
    NursingCarePlan,
    NursingCarePlanReview,
    NursingHandoff,
    NursingHandoffAssignment,
    NursingHandoffEscalation,
    InsuranceClaim,
    ChargeMaster,
    ServiceCategory,
    ServiceMaster,
    DutyShift,
    AmbulanceVehicle,
    AmbulanceTrip,
    AmbulanceDriver,
    BloodUnit,
    BloodUnitEvent,
    UserNotification,
    DoctorAccountLinkEvent,
    NursingObservation,
    Invoice,
    InvoiceItem,
    Payment,
    CashierCloseout,
    CashDeposit,
    CashDepositSettlement,
    InventoryBatch,
    StockTransaction,
    Supplier,
    PurchaseOrder,
    PurchaseOrderItem,
    LaboratoryTest,
    LaboratoryTestRevision,
    LaboratoryOrder,
    LaboratoryCommunication,
    RadiologyModality,
    RadiologyOrder,
    RadiologyReportAddendum,
    RadiologyReportArchive,
    LaboratoryResultAddendum,
    LaboratoryReportArchive,
    RadiologyCommunication,
    RadiologyScheduleEvent,
    RadiologyResource,
    SystemAuditLog,
    DoctorTimeSlot,
  ],
  migrations: [path.join(__dirname, '../database/migrations/*.{ts,js}')],
  migrationsTableName: 'migrations',
  synchronize: false,
  logging: env.NODE_ENV === 'development',
  // Use local session TZ so TIMESTAMP wall times from MySQL are not treated as UTC.
  // With timezone:'Z' + SYSTEM/IST session, Booked By showed ~+5:30 (e.g. 10:04 PM → 3:34 AM).
  timezone: 'local',
});

export async function initializeDataSource(): Promise<DataSource> {
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
    try {
      await AppDataSource.query('SET GLOBAL max_allowed_packet = 67108864');
    } catch {
      try {
        await AppDataSource.query('SET SESSION max_allowed_packet = 67108864');
      } catch {
        // Keep startup resilient when MySQL privileges/config block packet-size changes.
      }
    }
  }

  return AppDataSource;
}

export async function closeDataSource(): Promise<void> {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
}
