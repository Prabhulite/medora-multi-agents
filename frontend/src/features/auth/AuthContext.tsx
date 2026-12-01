import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, getErrorMessage } from '../../lib/api';
import type { ApiResponse, AuthUser, LoginPayload } from '../../types';

/** What the password step returned: signed in, or a code from the authenticator app is needed next. */
export type LoginResult = { twoFactorRequired: false } | { twoFactorRequired: true; challenge: string };

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  login: (payload: LoginPayload) => Promise<LoginResult>;
  /** Second step: the 6-digit code (or a recovery code) for the challenge from login(). */
  loginWithCode: (challenge: string, code: string) => Promise<{ usedRecoveryCode: boolean }>;
  logout: () => void;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    try {
      const { data } = await api.get<ApiResponse<AuthUser>>('/auth/me');
      setUser(data.data);
      setToken('cookie');
    } catch {
      setUser(null);
      setToken(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const login = useCallback(async (payload: LoginPayload): Promise<LoginResult> => {
    try {
      const { data } = await api.post<
        ApiResponse<{ twoFactorRequired: true; challenge: string } | { twoFactorRequired: false; token: string; user: AuthUser }>
      >('/auth/login', payload);

      if (data.data.twoFactorRequired) return { twoFactorRequired: true, challenge: data.data.challenge };
      setToken('cookie');
      setUser(data.data.user);
      return { twoFactorRequired: false };
    } catch (error) {
      throw new Error(getErrorMessage(error, 'Login failed'));
    }
  }, []);

  const loginWithCode = useCallback(async (challenge: string, code: string) => {
    try {
      const { data } = await api.post<ApiResponse<{ token: string; user: AuthUser; usedRecoveryCode: boolean }>>('/auth/login/two-step', { challenge, code });
      setToken('cookie');
      setUser(data.data.user);
      return { usedRecoveryCode: data.data.usedRecoveryCode };
    } catch (error) {
      throw new Error(getErrorMessage(error, 'That code is not right'));
    }
  }, []);

  const logout = useCallback(() => {
    void api.post('/auth/logout').catch(() => undefined);
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      login,
      loginWithCode,
      logout,
      refreshProfile,
    }),
    [user, token, loading, login, loginWithCode, logout, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
