import axios from 'axios';
import type { ApiResponse } from '../types';
import { humanizeKey } from './labels';

const API_URL = import.meta.env.VITE_API_URL || '/api';
/** Which portal this build is: the doctor portal and the admin portal keep separate sign-ins. */
export const PORTAL = import.meta.env.MODE === 'doctor' ? 'doctor' : 'admin';

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    // Each portal keeps its own sign-in (see backend session-cookie.ts).
    'X-Medora-Portal': PORTAL,
  },
});

// Authentication is carried by the HTTP-only medora_session cookie. Remove
// tokens left by older builds so a previous account cannot override it.
if (typeof window !== 'undefined') window.localStorage.removeItem('medora_token');

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  },
);

export function getErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as (ApiResponse<unknown> & { details?: { formErrors?: string[]; fieldErrors?: Record<string, string[] | undefined> } }) | undefined;
    const details = data?.details;
    if (data?.message === 'Validation failed' && details && (details.formErrors?.length || details.fieldErrors)) {
      // Say which field is wrong instead of a bare "Validation failed".
      const problems = [
        ...(details.formErrors ?? []),
        ...Object.entries(details.fieldErrors ?? {}).flatMap(([field, messages]) => (messages ?? []).slice(0, 1).map((m) => `${humanizeKey(field)}: ${m}`)),
      ];
      if (problems.length) return `Please check: ${problems.slice(0, 3).join('; ')}`;
    }
    return data?.message || error.message || fallback;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return fallback;
}
