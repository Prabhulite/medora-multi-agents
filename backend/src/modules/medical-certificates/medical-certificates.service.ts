import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../config/data-source.js';
import { Admission, ClinicalEncounter, Doctor, HospitalProfile, Patient, PatientAuditLog } from '../../database/entities/index.js';
import { MedicalCertificate } from '../../database/entities/MedicalCertificate.js';
import { MedicalCertificateTemplate } from '../../database/entities/MedicalCertificateTemplate.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { nextSequenceNumber } from '../patients/services/number-sequence.service.js';
import {
  PLACEHOLDERS, PLACEHOLDER_PATTERN, placeholdersIn,
  type CertificateListQuery, type IssueInput, type PreviewInput, type TemplateInput, type TemplateUpdate,
} from './medical-certificates.validators.js';

const templateRepo = () => AppDataSource.getRepository(MedicalCertificateTemplate);
const certificateRepo = () => AppDataSource.getRepository(MedicalCertificate);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MAX_DAYS = 366;

function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
function formatDate(iso: string | null | undefined) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}
const utcDay = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export function inclusiveDays(fromDate: string | null | undefined, toDate: string | null | undefined) {
  if (!fromDate || !toDate) return null;
  return Math.round((utcDay(toDate) - utcDay(fromDate)) / 86400000) + 1;
}
export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
/** Substitutes placeholders in a single pass, then HTML-escapes the whole result (template text and values alike). */
export function renderTemplate(body: string, values: Record<string, string>) {
  const text = body.replace(PLACEHOLDER_PATTERN, (_match, key: string) => Object.hasOwn(values, key) ? values[key] : '');
  return escapeHtml(text).replace(/\r?\n/g, '<br />');
}

function patientName(p: Patient) {
  return [p.title, p.firstName, p.middleName, p.lastName].filter((part) => part && part.trim()).join(' ');
}
function patientAge(p: Patient, onDate: string) {
  if (p.dateOfBirth) {
    const dob = p.dateOfBirth.slice(0, 10);
    const [by, bm, bd] = dob.split('-').map(Number);
    const [ty, tm, td] = onDate.split('-').map(Number);
    const months = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
    if (months < 0) return '';
    if (months >= 12) return `${Math.floor(months / 12)} years`;
    if (months >= 1) return `${months} month${months === 1 ? '' : 's'}`;
    const days = Math.max(0, Math.round((utcDay(onDate) - utcDay(dob)) / 86400000));
    return `${days} day${days === 1 ? '' : 's'}`;
  }
  return p.ageYears != null ? `${p.ageYears} years` : '';
}
const capitalize = (s: string | null | undefined) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

interface RenderContext {
  patient: Patient | null; doctor: Doctor | null; fromDate: string | null; toDate: string | null; days: number | null;
  diagnosis: string | null; remarks: string | null; issueDate: string; certificateNumber: string;
}
function placeholderValues(c: RenderContext): Record<string, string> {
  return {
    'patient.name': c.patient ? patientName(c.patient) : '',
    'patient.age': c.patient ? patientAge(c.patient, c.issueDate) : '',
    'patient.gender': capitalize(c.patient?.gender),
    'patient.mrd': c.patient?.mrdNumber ?? '',
    'doctor.name': c.doctor?.name ?? '',
    'doctor.qualification': c.doctor?.qualification ?? '',
    'doctor.registrationNumber': c.doctor?.medicalRegistrationNumber ?? '',
    fromDate: formatDate(c.fromDate),
    toDate: formatDate(c.toDate),
    days: c.days == null ? '' : String(c.days),
    diagnosis: c.diagnosis ?? '',
    remarks: c.remarks ?? '',
    date: formatDate(c.issueDate),
    certificateNumber: c.certificateNumber,
  };
}

function serializeCertificate(c: MedicalCertificate, includeBody = true) {
  return {
    id: c.id, certificateNumber: c.certificateNumber, certificateType: c.certificateType, title: c.title,
    patientId: c.patientId,
    patient: c.patient ? { id: c.patient.id, mrdNumber: c.patient.mrdNumber, name: patientName(c.patient), gender: c.patient.gender } : null,
    doctorId: c.doctorId,
    doctor: c.doctor ? { id: c.doctor.id, doctorCode: c.doctor.doctorCode, name: c.doctor.name, qualification: c.doctor.qualification, registrationNumber: c.doctor.medicalRegistrationNumber } : null,
    encounterId: c.encounterId, admissionId: c.admissionId, templateId: c.templateId,
    issueDate: c.issueDate, fromDate: c.fromDate, toDate: c.toDate, days: c.days, diagnosis: c.diagnosis, remarks: c.remarks,
    ...(includeBody ? { renderedHtml: c.renderedHtml } : {}),
    status: c.status, revokeReason: c.revokeReason, revokedAt: c.revokedAt, revokedByName: c.revokedBy?.fullName ?? null,
    printCount: c.printCount, lastPrintedAt: c.lastPrintedAt, issuedByName: c.issuedBy?.fullName ?? null, createdAt: c.createdAt,
  };
}
const certificateRelations = { patient: true, doctor: true, issuedBy: true, revokedBy: true } as const;

async function audit(manager: EntityManager, patientId: number, userId: number, action: string, summary: string, before: Record<string, unknown> | null, after: Record<string, unknown>) {
  await manager.getRepository(PatientAuditLog).save({ patientId, action, changedById: userId, changeSummary: summary.slice(0, 255), beforeData: before ? JSON.stringify(before) : null, afterData: JSON.stringify(after) });
}
async function loadCertificate(manager: EntityManager, id: number, lock: boolean) {
  const row = await manager.getRepository(MedicalCertificate).findOne({ where: { id }, ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
  if (!row) throw new NotFoundError('Certificate not found');
  return row;
}
async function withRelations(manager: EntityManager, id: number) {
  return serializeCertificate(await manager.getRepository(MedicalCertificate).findOneOrFail({ where: { id }, relations: certificateRelations }));
}

async function resolveContext(manager: EntityManager, input: PreviewInput, strict: boolean) {
  const template = await manager.getRepository(MedicalCertificateTemplate).findOneBy({ id: input.templateId });
  if (!template) throw new ValidationError('Template not found');
  const patient = input.patientId ? await manager.getRepository(Patient).findOneBy({ id: input.patientId }) : null;
  if (input.patientId && !patient) throw new ValidationError('Patient not found');
  const doctor = input.doctorId ? await manager.getRepository(Doctor).findOneBy({ id: input.doctorId }) : null;
  if (input.doctorId && !doctor) throw new ValidationError('Doctor not found');
  let diagnosis = input.diagnosis || null;
  if (input.encounterId) {
    const encounter = await manager.getRepository(ClinicalEncounter).findOneBy({ id: input.encounterId });
    if (!encounter || (patient && encounter.patientId !== patient.id)) throw new ValidationError('Encounter does not belong to this patient');
    if (!diagnosis && encounter.diagnosisName) diagnosis = encounter.diagnosisName;
  }
  if (input.admissionId) {
    const admission = await manager.getRepository(Admission).findOneBy({ id: input.admissionId });
    if (!admission || (patient && admission.patientId !== patient.id)) throw new ValidationError('Admission does not belong to this patient');
  }
  const fromDate = input.fromDate || null;
  const toDate = input.toDate || null;
  if (toDate && !fromDate) throw new ValidationError('From date is required when a to date is given');
  const days = inclusiveDays(fromDate, toDate);
  if (days != null && days > MAX_DAYS) throw new ValidationError(`Certificate period cannot exceed ${MAX_DAYS} days`);
  if (strict) {
    const used = new Set(placeholdersIn(template.body));
    const needsFrom = template.certificateType === 'sick_leave' || used.has('fromDate') || used.has('toDate') || used.has('days');
    const needsTo = template.certificateType === 'sick_leave' || used.has('toDate') || used.has('days');
    if (needsFrom && !fromDate) throw new ValidationError('From date is required for this certificate');
    if (needsTo && !toDate) throw new ValidationError('To date is required for this certificate');
    if (!template.isActive) throw new ConflictError('Template is inactive');
    if (!patient) throw new ValidationError('Patient is required');
    if (!patient.isActive || patient.mergedIntoPatientId) throw new ConflictError('Patient record is inactive or merged');
    if (!doctor) throw new ValidationError('Doctor is required');
    if (!doctor.isActive) throw new ConflictError('Issuing doctor is inactive');
  }
  return { template, patient, doctor, fromDate, toDate, days, diagnosis, remarks: input.remarks || null };
}

export const medicalCertificatesService = {
  placeholders() { return Object.entries(PLACEHOLDERS).map(([key, description]) => ({ key, token: `{{${key}}}`, description })); },

  async listTemplates(active?: 'true' | 'false') {
    return templateRepo().find({ where: active ? { isActive: active === 'true' } : {}, order: { isActive: 'DESC', name: 'ASC' }, take: 500 });
  },
  async createTemplate(input: TemplateInput, userId: number) {
    if (await templateRepo().findOneBy({ code: input.code })) throw new ConflictError('Template code already exists');
    try {
      return await templateRepo().save(templateRepo().create({ ...input, description: input.description || null, createdByUserId: userId, updatedByUserId: userId }));
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new ConflictError('Template code already exists');
      throw error;
    }
  },
  async updateTemplate(id: number, input: TemplateUpdate, userId: number) {
    const template = await templateRepo().findOneBy({ id });
    if (!template) throw new NotFoundError('Template not found');
    Object.assign(template, input, { updatedByUserId: userId });
    if (input.description !== undefined) template.description = input.description || null;
    return templateRepo().save(template);
  },

  async doctors() {
    const rows = await AppDataSource.getRepository(Doctor).find({ where: { isActive: true }, order: { name: 'ASC' }, take: 500 });
    return rows.map((d) => ({ id: d.id, doctorCode: d.doctorCode, name: d.name, qualification: d.qualification, registrationNumber: d.medicalRegistrationNumber, accountUserId: d.accountUserId }));
  },
  async letterhead() {
    const [p] = await AppDataSource.getRepository(HospitalProfile).find({ order: { id: 'ASC' }, take: 1 });
    if (!p) return null;
    return { hospitalName: p.hospitalName, address: p.address, city: p.city, state: p.state, pincode: p.pincode, contactNumber: p.contactNumber, email: p.email, website: p.website, registrationNumber: p.registrationNumber, logoData: p.logoData };
  },

  async preview(input: PreviewInput) {
    const ctx = await resolveContext(AppDataSource.manager, input, false);
    const issueDate = todayIso();
    const renderedHtml = renderTemplate(ctx.template.body, placeholderValues({ ...ctx, issueDate, certificateNumber: '(assigned on issue)' }));
    return { renderedHtml, title: ctx.template.name, certificateType: ctx.template.certificateType, issueDate, fromDate: ctx.fromDate, toDate: ctx.toDate, days: ctx.days, diagnosis: ctx.diagnosis };
  },

  async issue(input: IssueInput, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const ctx = await resolveContext(manager, input, true);
      const issueDate = todayIso();
      const certificateNumber = await nextSequenceNumber(manager, 'MEDCERT', 'MCERT', 6);
      const renderedHtml = renderTemplate(ctx.template.body, placeholderValues({ ...ctx, issueDate, certificateNumber }));
      const saved = await manager.getRepository(MedicalCertificate).save(manager.getRepository(MedicalCertificate).create({
        certificateNumber, patientId: ctx.patient!.id, doctorId: ctx.doctor!.id, encounterId: input.encounterId ?? null, admissionId: input.admissionId ?? null,
        templateId: ctx.template.id, certificateType: ctx.template.certificateType, title: ctx.template.name, issueDate,
        fromDate: ctx.fromDate, toDate: ctx.toDate, days: ctx.days, diagnosis: ctx.diagnosis, remarks: ctx.remarks,
        renderedHtml, status: 'issued', printCount: 0, issuedByUserId: userId,
      }));
      await audit(manager, saved.patientId, userId, 'medical_certificate_issued', `Medical certificate issued: ${certificateNumber} (${ctx.template.name})`, null, { certificateId: saved.id, certificateNumber, templateId: ctx.template.id, doctorId: saved.doctorId, fromDate: saved.fromDate, toDate: saved.toDate, days: saved.days });
      return withRelations(manager, saved.id);
    });
  },

  async list(query: CertificateListQuery) {
    const qb = certificateRepo().createQueryBuilder('c')
      .leftJoinAndSelect('c.patient', 'patient').leftJoinAndSelect('c.doctor', 'doctor')
      .leftJoinAndSelect('c.issuedBy', 'issuedBy').leftJoinAndSelect('c.revokedBy', 'revokedBy')
      .orderBy('c.issueDate', 'DESC').addOrderBy('c.id', 'DESC').take(500);
    if (query.status) qb.andWhere('c.status = :status', { status: query.status });
    if (query.certificateType) qb.andWhere('c.certificateType = :type', { type: query.certificateType });
    if (query.patientId) qb.andWhere('c.patientId = :patientId', { patientId: query.patientId });
    if (query.doctorId) qb.andWhere('c.doctorId = :doctorId', { doctorId: query.doctorId });
    if (query.from) qb.andWhere('c.issueDate >= :from', { from: query.from });
    if (query.to) qb.andWhere('c.issueDate <= :to', { to: query.to });
    if (query.search) {
      qb.andWhere('(c.certificateNumber LIKE :search OR patient.mrdNumber LIKE :search OR patient.firstName LIKE :search OR patient.lastName LIKE :search OR CONCAT_WS(\' \', patient.firstName, patient.lastName) LIKE :search OR doctor.name LIKE :search OR c.diagnosis LIKE :search)', { search: `%${query.search.replace(/[%_\\]/g, '\\$&')}%` });
    }
    return (await qb.getMany()).map((c) => serializeCertificate(c, false));
  },
  async get(id: number) {
    const row = await certificateRepo().findOne({ where: { id }, relations: certificateRelations });
    if (!row) throw new NotFoundError('Certificate not found');
    return serializeCertificate(row);
  },

  async print(id: number, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const cert = await loadCertificate(manager, id, true);
      if (cert.status === 'revoked') throw new ConflictError('Revoked certificates cannot be printed');
      const before = cert.printCount;
      cert.printCount = before + 1;
      cert.lastPrintedAt = new Date();
      cert.lastPrintedByUserId = userId;
      await manager.getRepository(MedicalCertificate).save(cert);
      await audit(manager, cert.patientId, userId, before === 0 ? 'medical_certificate_printed' : 'medical_certificate_reprinted', `Medical certificate ${before === 0 ? 'printed' : 'reprinted'}: ${cert.certificateNumber} (copy ${cert.printCount})`, { certificateId: id, printCount: before }, { certificateId: id, printCount: cert.printCount });
      return withRelations(manager, id);
    });
  },

  async revoke(id: number, reason: string, userId: number) {
    return AppDataSource.transaction(async (manager) => {
      const cert = await loadCertificate(manager, id, true);
      if (cert.status === 'revoked') throw new ConflictError('Certificate is already revoked');
      cert.status = 'revoked';
      cert.revokeReason = reason;
      cert.revokedByUserId = userId;
      cert.revokedAt = new Date();
      await manager.getRepository(MedicalCertificate).save(cert);
      await audit(manager, cert.patientId, userId, 'medical_certificate_revoked', `Medical certificate revoked: ${cert.certificateNumber}`, { certificateId: id, status: 'issued' }, { certificateId: id, status: 'revoked', reason });
      return withRelations(manager, id);
    });
  },
};
