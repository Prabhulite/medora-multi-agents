import { VitalsFields, draftToVitals, emptyVitals, type VitalsDraft } from '../op-consult/VitalsFields';
import '../op-consult/OpConsult.css';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { getErrorMessage } from '../../lib/api';
import { hasPermission } from '../../lib/permissions';
import type { Department, OpCheckinAppointmentOption, Patient, PatientGender } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { departmentsApi } from '../departments/departments.api';
import { patientsApi } from '../patients/patients.api';
import { checkinApi } from './checkin.api';
import './CheckinPage.css';

const NATURE_OPTIONS = [
  { value: 'Consultation', label: 'Consultation' },
  { value: 'Follow-up', label: 'Follow-up' },
  { value: 'Review', label: 'Review' },
  { value: 'Procedure', label: 'Procedure' },
  { value: 'Emergency', label: 'Emergency' },
  { value: 'Other', label: 'Other' },
];

const REFERRED_BY_OPTIONS = [
  { value: '', label: 'Select Referred By' },
  { value: 'Self', label: 'Self' },
  { value: 'Doctor', label: 'Doctor' },
  { value: 'Hospital', label: 'Hospital' },
  { value: 'Relative', label: 'Relative' },
  { value: 'Other', label: 'Other' },
];

export function CheckinPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canRegister = hasPermission(user, 'patients.create');
  const [registrationOpen, setShowRegistration] = useState(searchParams.get('mode') === 'register');
  const showRegistration = canRegister && registrationOpen;
  const [registering, setRegistering] = useState(false);
  // Patients that already use the typed mobile / name; the form stays open so nothing typed is lost.
  const [duplicates, setDuplicates] = useState<Patient[]>([]);
  const allowDuplicateRef = useRef(false);
  const registrationFormRef = useRef<HTMLFormElement>(null);
  const [doctors, setDoctors] = useState<{ id: number; name: string; departmentId: number; isActive: boolean }[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [registrationDepartmentId, setRegistrationDepartmentId] = useState('');
  const [appointments, setAppointments] = useState<OpCheckinAppointmentOption[]>([]);

  const [mrdQuery, setMrdQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Patient[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const [patient, setPatient] = useState<Patient | null>(null);

  const [natureOfVisit, setNatureOfVisit] = useState('Consultation');
  const [purposeOfVisit, setPurposeOfVisit] = useState('Consultation');
  const [doctorId, setDoctorId] = useState('');
  const [referredBy, setReferredBy] = useState('');
  const [appointmentId, setAppointmentId] = useState('');
  const [isMlc, setIsMlc] = useState(false);
  const [hadFood, setHadFood] = useState(false);
  const [makeNewCheckin, setMakeNewCheckin] = useState(true);
  const [vitals, setVitals] = useState<VitalsDraft>(emptyVitals());

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const doctorOptions = useMemo(() => {
    const active = doctors.filter((row) => row.isActive);
    // Narrow to the department chosen at registration, but never to an empty list: a department without doctors
    // would leave nothing to select and block the check-in.
    const inDepartment = registrationDepartmentId ? active.filter((row) => row.departmentId === Number(registrationDepartmentId)) : [];
    const list = inDepartment.length ? inDepartment : active;
    return [
      { value: '', label: list.length ? 'Select a consultant' : 'No active consultants: add one under Doctors' },
      ...list.map((row) => ({ value: String(row.id), label: row.name })),
    ];
  }, [doctors, registrationDepartmentId]);

  const appointmentOptions = useMemo(
    () => [
      { value: '', label: appointments.length ? 'Select appointment' : 'No open appointments' },
      ...appointments.map((row) => ({
        value: String(row.id),
        label: `${row.appointmentNumber} · ${row.appointmentDate} ${row.appointmentTime} · ${row.doctorName || 'Doctor'}`,
      })),
    ],
    [appointments],
  );

  useEffect(() => {
    let active = true;
    checkinApi
      .consultants()
      .then((rows) => {
        if (active) setDoctors(rows);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err, 'Failed to load consultants'));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!canRegister) return;
    let active = true;
    void departmentsApi.listClinical()
      .then((rows) => { if (active) setDepartments(rows); })
      .catch((err) => { if (active) setError(getErrorMessage(err, 'Failed to load departments')); });
    return () => { active = false; };
  }, [canRegister]);

  useEffect(() => {
    const query = mrdQuery.trim();
    if (patient && query === patient.mrdNumber) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }
    if (query.length < 2) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      patientsApi
        .search({ q: query })
        .then((rows) => {
          if (!active) return;
          setSearchResults(rows);
          setSearchOpen(true);
          setActiveResultIndex(0);
        })
        .catch(() => {
          if (!active) return;
          setSearchResults([]);
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mrdQuery, patient]);

  useEffect(() => {
    if (!patient) {
      setAppointments([]);
      setAppointmentId('');
      return;
    }
    let active = true;
    checkinApi
      .patientAppointments(patient.id)
      .then((rows) => {
        if (!active) return;
        setAppointments(rows);
      })
      .catch(() => {
        if (active) setAppointments([]);
      });
    return () => {
      active = false;
    };
  }, [patient]);

  const canOpenIpBill = hasPermission(user, 'inpatient_billing.view') || hasPermission(user, 'inpatient_billing.manage');
  const visitDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const selectPatient = (row: Patient) => {
    setPatient(row);
    setShowRegistration(false); // an existing patient was chosen: the new-patient form is no longer needed
    setRegistrationDepartmentId('');
    setMrdQuery(row.mrdNumber);
    setReferredBy(row.referredBy || '');
    setSearchOpen(false);
    setSearchResults([]);
    setFieldErrors((prev) => ({ ...prev, patient: '' }));
  };

  const registerPatient = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (registering || saving) return;
    const fields = new FormData(event.currentTarget);
    const firstName = String(fields.get('firstName') ?? '').trim();
    const lastName = String(fields.get('lastName') ?? '').trim();
    const mobileNumber = String(fields.get('mobile') ?? '').trim();
    const departmentId = String(fields.get('departmentId') ?? '');
    const reasonForVisit = String(fields.get('reasonForVisit') ?? '').trim();
    setError('');
    if (!firstName || !/^[0-9+\-\s()]{8,20}$/.test(mobileNumber)) {
      setError('Enter a first name and a valid mobile number.');
      return;
    }
    // Address, area / city and pincode are each optional at the desk; fill whichever the patient knows.
    const addressLine = String(fields.get('addressLine') ?? '').trim();
    const city = String(fields.get('city') ?? '').trim();
    const pincode = String(fields.get('pincode') ?? '').trim();
    if (pincode && !/^[0-9]{6}$/.test(pincode)) {
      setError('Pincode must be 6 digits, or leave it empty.');
      return;
    }
    setRegistering(true);
    try {
      const matches = allowDuplicateRef.current ? [] : await patientsApi.checkDuplicates({ firstName, lastName: lastName || null, mobileNumber });
      allowDuplicateRef.current = false;
      if (matches.length) {
        setDuplicates(matches);
        return;
      }
      setDuplicates([]);
      const created = await patientsApi.create({
        firstName,
        lastName: lastName || null,
        gender: String(fields.get('gender')) as PatientGender,
        ageYears: Number(fields.get('age')),
        ageIsApproximate: true,
        contact: { mobileNumber },
        ...(addressLine || city || pincode ? { address: { addressLine1: addressLine, addressLine2: null, country: 'India', state: 'Tamil Nadu', district: city, city, pincode } } : {}),
        createVisit: false,
      });
      selectPatient(created);
      setRegistrationDepartmentId(departmentId);
      setDoctorId('');
      if (reasonForVisit) setPurposeOfVisit(reasonForVisit);
      setShowRegistration(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to register patient'));
    } finally {
      setRegistering(false);
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!searchOpen || !searchResults.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveResultIndex((index) => Math.min(index + 1, searchResults.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveResultIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = searchResults[activeResultIndex];
      if (row) selectPatient(row);
    } else if (event.key === 'Escape') {
      setSearchOpen(false);
    }
  };

  const onAppointmentChange = (value: string) => {
    setAppointmentId(value);
    const selected = appointments.find((row) => String(row.id) === value);
    if (selected?.doctorId) setDoctorId(String(selected.doctorId));
    if (selected?.reason) setPurposeOfVisit(selected.reason);
  };

  const submit = async (openBill = false) => {
    if (saving || registering) return;
    setError('');
    setSuccess('');
    const nextErrors: Record<string, string> = {};
    if (!patient) nextErrors.patient = 'Select a patient';
    if (!doctorId) nextErrors.doctorId = 'Select a consultant';
    if (!natureOfVisit.trim()) nextErrors.natureOfVisit = 'Nature of visit is required';
    if (!purposeOfVisit.trim()) nextErrors.purposeOfVisit = 'Purpose of visit is required';
    if (!makeNewCheckin) nextErrors.makeNewCheckin = 'Enable Make a New Checkin';
    const parsedVitals = draftToVitals(vitals);
    if ('error' in parsedVitals) nextErrors.vitals = parsedVitals.error;
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    const vitalsPayload = 'value' in parsedVitals && Object.values(parsedVitals.value).some((v) => v !== null && v !== undefined) ? parsedVitals.value : undefined;

    setSaving(true);
    try {
      const result = await checkinApi.checkin({
        patientId: patient!.id,
        doctorId: Number(doctorId),
        natureOfVisit: natureOfVisit.trim(),
        purposeOfVisit: purposeOfVisit.trim(),
        referredBy: referredBy.trim() || null,
        appointmentId: appointmentId ? Number(appointmentId) : null,
        isMlc,
        hadFood,
        makeNewCheckin: true,
        vitals: vitalsPayload,
      });
      setVitals(emptyVitals());
      setSuccess(
        `Checked in ${result.patientName} · OP ${result.opNumber || result.visitNumber} · Token ${result.tokenNumber ?? '—'}`,
      );
      if (openBill) {
        navigate(`/checkin/${result.id}/bill`, { replace: true, state: { visit: result } });
      } else {
        navigate('/checkin', { replace: true });
      }
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to check in patient'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="checkin-page">
      <div className="checkin-page__toolbar">
        {canRegister ? (
          <Button type="button" size="sm" variant="secondary" disabled={registering || saving}
            aria-expanded={showRegistration} onClick={() => setShowRegistration((open) => !open)}>
            {showRegistration ? 'Close registration' : 'Register new OP patient'}
          </Button>
        ) : null}
        <Button variant="secondary" size="sm" onClick={() => navigate('/checkin')}>
          Back to List
        </Button>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}
      {success ? <Alert tone="success">{success}</Alert> : null}

      {showRegistration ? (
        <section className="checkin-card checkin-card--registration">
            <form ref={registrationFormRef} className="checkin-registration-form" onSubmit={(event) => void registerPatient(event)} onChange={() => { if (duplicates.length) setDuplicates([]); }}>
              <Input label="First name" name="firstName" required maxLength={80} />
              <Input label="Last name" name="lastName" maxLength={80} />
              <Input label="Mobile number" name="mobile" type="tel" required maxLength={20} />
              <Select label="Gender" name="gender" required defaultValue="" options={[
                { value: '', label: 'Select gender' },
                { value: 'female', label: 'Female' },
                { value: 'male', label: 'Male' },
                { value: 'transgender', label: 'Transgender' },
                { value: 'other', label: 'Other' },
              ]} />
              <Input label="Approximate age (years)" name="age" type="number" min={0} max={150} step={1} required />
              <Select label="Department" name="departmentId" value={registrationDepartmentId} onChange={(event) => { setRegistrationDepartmentId(event.target.value); setDoctorId(''); }} options={[{ value: '', label: 'Select department' }, ...departments.map((row) => ({ value: row.id, label: row.name }))]} />
              <Input label="Reason for visit" name="reasonForVisit" maxLength={255} placeholder="Briefly describe the concern" />
              <Input label="Address (optional)" name="addressLine" maxLength={255} placeholder="Door no, street" />
              <Input label="Area / city (optional)" name="city" maxLength={80} placeholder="e.g. Velachery, Chennai" />
              <Input label="Pincode (optional)" name="pincode" inputMode="numeric" maxLength={6} placeholder="600042" />
              <div className="checkin-registration-form__actions"><Button type="submit" size="sm" disabled={registering}>{registering ? 'Registering…' : 'Register and select'}</Button></div>
            </form>
            {duplicates.length ? <div className="checkin-duplicates" role="alert">
              <strong>{duplicates.length === 1 ? 'This mobile number / name already belongs to a registered patient:' : `${duplicates.length} registered patients already match this mobile number / name:`}</strong>
              <ul>{duplicates.map((row) => <li key={row.id}>
                <span>{row.fullName} · UHID {row.mrdNumber}{row.mobileNumber ? ` · ${row.mobileNumber}` : ''}{row.ageYears != null ? ` · ${row.ageYears} yrs` : ''}{row.gender ? ` · ${row.gender}` : ''}</span>
                <Button type="button" size="sm" onClick={() => { selectPatient(row); setDuplicates([]); setShowRegistration(false); }}>Use this patient</Button>
              </li>)}</ul>
              <div className="checkin-duplicates__new">
                <span>Different person on the same phone (for example a family member)?</span>
                <Button type="button" size="sm" variant="secondary" disabled={registering} onClick={() => { allowDuplicateRef.current = true; setDuplicates([]); registrationFormRef.current?.requestSubmit(); }}>Register as a new patient anyway</Button>
              </div>
            </div> : null}
        </section>
      ) : null}

      <section className="checkin-card">
        <h2 className="checkin-card__title">OP Checkin</h2>
        <div className="checkin-form">
          <div className="checkin-form__grid">
            <div className="checkin-patient-search">
              <label className="ui-field">
                <span className="ui-field__label">
                  ID <span style={{ color: '#dc2626' }}>*</span>
                </span>
                <div
                  className={`checkin-patient-search__field${fieldErrors.patient ? ' is-error' : ''}`}
                >
                  <input
                    value={mrdQuery}
                    onChange={(event) => {
                      setMrdQuery(event.target.value);
                      setPatient(null);
                    }}
                    onKeyDown={onSearchKeyDown}
                    placeholder="Search UHID, name, mobile"
                    autoComplete="off"
                  />
                  {searching ? <span className="checkin-patient-search__hint">Searching…</span> : null}
                  {searchOpen && searchResults.length ? (
                    <div className="checkin-search-results">
                      {searchResults.map((row, index) => (
                        <button
                          key={row.id}
                          type="button"
                          className={`checkin-search-result${index === activeResultIndex ? ' is-active' : ''}`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => selectPatient(row)}
                        >
                          <span>
                            <strong>{row.fullName}{row.currentAdmission ? <em className="checkin-admitted-tag">Admitted</em> : null}</strong>
                            <span>
                              {row.mrdNumber}
                              {row.mobileNumber ? ` · ${row.mobileNumber}` : ''}
                              {row.currentAdmission ? ` · ${row.currentAdmission.admissionNumber}${row.currentAdmission.wardName ? ` · ${row.currentAdmission.wardName}` : ''}${row.currentAdmission.bedNumber ? ` / ${row.currentAdmission.bedNumber}` : ''}` : ''}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </label>
              {fieldErrors.patient ? (
                <p className="appointment-patient-search__error">{fieldErrors.patient}</p>
              ) : null}
              {patient?.currentAdmission ? (
                <div className="checkin-patient-note checkin-patient-note--admitted" role="alert">
                  <strong>{patient.fullName} is admitted now</strong> ({patient.currentAdmission.admissionNumber}{patient.currentAdmission.wardName ? `, ${patient.currentAdmission.wardName}` : ''}{patient.currentAdmission.bedNumber ? ` / bed ${patient.currentAdmission.bedNumber}` : ''}, since {visitDate(patient.currentAdmission.admittedAt)}).
                  {' '}OP check-in opens after discharge. Add consultations, tests and medicines to the IP bill.
                  {canOpenIpBill ? <> <button type="button" className="checkin-patient-note__link" onClick={() => navigate('/inpatient-billing')}>Open IP billing</button></> : null}
                </div>
              ) : patient && (patient.lastVisit || patient.lastDischarge) ? (
                <div className="checkin-patient-note">
                  <strong>Returning patient.</strong>
                  {patient.lastVisit ? <> Last OP visit {visitDate(patient.lastVisit.visitAt)}{patient.lastVisit.doctorName ? ` with ${patient.lastVisit.doctorName}` : ''}.</> : null}
                  {patient.lastDischarge ? <> Discharged {visitDate(patient.lastDischarge.dischargedAt)} ({patient.lastDischarge.admissionNumber}){patient.lastDischarge.diagnosis ? `: ${patient.lastDischarge.diagnosis}` : ''}.</> : null}
                </div>
              ) : null}
            </div>

            <Input
              label="Mobile"
              value={patient?.mobileNumber || patient?.contact?.mobileNumber || ''}
              readOnly
            />
            <Input label="Name" value={patient?.fullName || ''} readOnly />

            <Select
              label="Nature of Visit"
              value={natureOfVisit}
              onChange={(e) => {
                setNatureOfVisit(e.target.value);
                if (!purposeOfVisit || purposeOfVisit === natureOfVisit) {
                  setPurposeOfVisit(e.target.value);
                }
              }}
              options={NATURE_OPTIONS}
              error={fieldErrors.natureOfVisit}
            />
            <Input
              label="Purpose of Visit"
              value={purposeOfVisit}
              onChange={(e) => setPurposeOfVisit(e.target.value)}
              error={fieldErrors.purposeOfVisit}
            />
            <Select
              label="Consultant"
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              options={doctorOptions}
              error={fieldErrors.doctorId}
            />
            <Select
              label="Referred By"
              value={referredBy}
              onChange={(e) => setReferredBy(e.target.value)}
              options={
                referredBy && !REFERRED_BY_OPTIONS.some((item) => item.value === referredBy)
                  ? [...REFERRED_BY_OPTIONS, { value: referredBy, label: referredBy }]
                  : REFERRED_BY_OPTIONS
              }
            />
            <Select
              label="Appointments"
              value={appointmentId}
              onChange={(e) => onAppointmentChange(e.target.value)}
              options={appointmentOptions}
              disabled={!patient}
            />
          </div>

          <div className="checkin-checks">
            <label className="checkin-check">
              <input
                type="checkbox"
                checked={isMlc}
                onChange={(e) => setIsMlc(e.target.checked)}
              />
              MLC
            </label>
            <label className="checkin-check">
              <input
                type="checkbox"
                checked={hadFood}
                onChange={(e) => setHadFood(e.target.checked)}
              />
              Had Food
            </label>
          </div>

          <div className="checkin-vitals">
            <h3>Complaint &amp; vitals <small>(shown to the doctor)</small></h3>
            <VitalsFields value={vitals} onChange={setVitals} disabled={saving} />
            {fieldErrors.vitals ? <p className="appointment-patient-search__error">{fieldErrors.vitals}</p> : null}
          </div>

          <div className="checkin-status">
            <h3>Checkin Status</h3>
            <label className="checkin-check">
              <input
                type="checkbox"
                checked={makeNewCheckin}
                onChange={(e) => setMakeNewCheckin(e.target.checked)}
              />
              Make a New Checkin
            </label>
            {fieldErrors.makeNewCheckin ? (
              <p className="appointment-patient-search__error">{fieldErrors.makeNewCheckin}</p>
            ) : null}
          </div>

          <div className="checkin-actions">
            <Button onClick={() => void submit()} disabled={saving || registering || !!patient?.currentAdmission}>
              {saving ? 'Checking in…' : 'Check in'}
            </Button>
            {hasPermission(user, 'billing.create') ? (
              <Button variant="secondary" onClick={() => void submit(true)} disabled={saving || registering || !!patient?.currentAdmission}>
                Check in and open bill
              </Button>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}

export default CheckinPage;
