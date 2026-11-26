import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { lazy } from 'react';
import { AuthProvider } from '../../frontend/src/features/auth/AuthContext';
import { LoginPage } from '../../frontend/src/features/auth/LoginPage';
import { ProtectedRoute } from '../../frontend/src/routes/ProtectedRoute';
import { DoctorFrontend } from './DoctorFrontend';
import { DoctorPrescriptionsPage } from './DoctorPrescriptionsPage';
import { DoctorWorkspacePage } from '../../frontend/src/features/doctors/DoctorWorkspacePage';
import { DoctorQueuePage } from '../../frontend/src/features/op-consult/DoctorQueuePage';
import { ConsultPage } from '../../frontend/src/features/op-consult/ConsultPage';

const AccountSecurityPage = lazy(() => import('../../frontend/src/features/auth/AccountSecurityPage').then((module) => ({ default: module.AccountSecurityPage })));
const NotificationsPage = lazy(() => import('../../frontend/src/features/notifications/NotificationsPage').then((module) => ({ default: module.NotificationsPage })));
const PatientDashboardPage = lazy(() => import('../../frontend/src/features/patients/PatientDashboardPage').then((module) => ({ default: module.PatientDashboardPage })));
const MedicalCertificatesPage = lazy(() => import('../../frontend/src/features/medical-certificates/MedicalCertificatesPage'));
const OpticianPage = lazy(() => import('../../frontend/src/features/optician/OpticianPage'));
const ChannellingPage = lazy(() => import('../../frontend/src/features/channelling/ChannellingPage'));
const QueueConsolePage = lazy(() => import('../../frontend/src/features/queue-tokens/QueueConsolePage'));
const LaboratoryPage = lazy(() => import('../../frontend/src/features/laboratory/LaboratoryDiagnosticsPage').then((module) => ({ default: module.LaboratoryDiagnosticsPage })));
const QueueDisplayPage = lazy(() => import('../../frontend/src/features/queue-tokens/QueueDisplayPage'));

export default function DoctorApp() {
  return <AuthProvider><BrowserRouter><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route element={<ProtectedRoute permission="queue.view" />}><Route path="queue-tokens/display/:code?" element={<QueueDisplayPage />} /></Route>
    <Route element={<ProtectedRoute />}>
      <Route path="doctor" element={<DoctorFrontend />}>
        <Route index element={<><DoctorQueuePage basePath="/doctor" /><DoctorWorkspacePage doctorPortal /></>} />
        <Route path="op-queue" element={<DoctorQueuePage basePath="/doctor" />} />
        <Route path="consult/:visitId" element={<ConsultPage basePath="/doctor" />} />
        <Route path="prescriptions" element={<DoctorPrescriptionsPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="security" element={<AccountSecurityPage />} />
        <Route element={<ProtectedRoute permission="certificates.view" />}><Route path="medical-certificates" element={<MedicalCertificatesPage />} /></Route>
        <Route element={<ProtectedRoute permission="optician.view" />}><Route path="optician" element={<OpticianPage />} /></Route>
        <Route element={<ProtectedRoute permission="channelling.view" />}><Route path="channelling" element={<ChannellingPage />} /></Route>
        <Route element={<ProtectedRoute permission="queue.view" />}><Route path="queue-tokens" element={<QueueConsolePage />} /></Route>
        {/* Lab orders and results: see, print, or enter results (what each person can do follows their permissions). */}
        <Route element={<ProtectedRoute permission="laboratory.view" />}><Route path="laboratory" element={<LaboratoryPage />} /></Route>
        <Route element={<ProtectedRoute permission="patients.view" />}><Route path="patients/:id" element={<PatientDashboardPage />} /></Route>
        <Route path="*" element={<Navigate to="/doctor" replace />} />
      </Route>
    </Route>
    <Route path="*" element={<Navigate to="/doctor" replace />} />
  </Routes></BrowserRouter></AuthProvider>;
}
