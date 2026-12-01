import { useNavigate } from 'react-router-dom';
import { AppShell } from '../../frontend/src/components/layout/AppShell';
import { useAuth } from '../../frontend/src/features/auth/AuthContext';
import { doctorPortalUrl } from '../../frontend/src/lib/portal-urls';
import './AdminFrontend.css';

export function AdminFrontend() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  if (user?.roleCodes.includes('physician') && !user.isSuperAdmin) return <main className="portal-access-message"><h1>Doctor portal</h1><p>You are signed in as {user.fullName || user.username}, a doctor. Doctors work in the doctor portal; to use the admin portal, sign in with an admin or staff login.</p><a href={doctorPortalUrl}>Open doctor portal</a><p><button type="button" className="portal-access-message__switch" onClick={() => { logout(); navigate('/login', { replace: true }); }}>Sign in with another account</button></p></main>;
  return <AppShell />;
}
