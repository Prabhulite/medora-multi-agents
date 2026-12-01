import { useEffect, useState } from 'react';
import { api } from './api';
import type { ApiResponse } from '../types';

export type Letterhead = {
  hospitalName: string; address: string | null; city: string | null; state: string | null; pincode: string | null;
  contactNumber: string | null; email: string | null; website: string | null; registrationNumber: string | null;
  gstNumber: string | null; logoData: string | null;
};

/** Shown until the hospital profile loads or if it cannot be reached. */
export const DEFAULT_HOSPITAL_NAME = 'Medora';

let letterheadCache: Promise<Letterhead> | null = null;
let publicCache: Promise<{ hospitalName: string; logoData: string | null }> | null = null;

export function loadLetterhead() {
  letterheadCache ??= api.get<ApiResponse<Letterhead>>('/hospital-profile/letterhead').then((r) => r.data.data).catch((err) => { letterheadCache = null; throw err; });
  return letterheadCache;
}

/** Call after the hospital profile is edited so headers and prints pick up the change. */
export function resetHospitalCache() { letterheadCache = null; publicCache = null; }

export function useLetterhead() {
  const [letterhead, setLetterhead] = useState<Letterhead | null>(null);
  useEffect(() => {
    let active = true;
    loadLetterhead().then((value) => { if (active) setLetterhead(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return letterhead;
}

/** Hospital name for signed-in screens, with the default while loading. */
export function useHospitalName() {
  return useLetterhead()?.hospitalName || DEFAULT_HOSPITAL_NAME;
}

/** Name and logo for the login screen (no session needed). */
export function usePublicHospital() {
  const [hospital, setHospital] = useState<{ hospitalName: string; logoData: string | null }>({ hospitalName: DEFAULT_HOSPITAL_NAME, logoData: null });
  useEffect(() => {
    let active = true;
    publicCache ??= api.get<ApiResponse<{ hospitalName: string; logoData: string | null }>>('/public/hospital').then((r) => r.data.data).catch((err) => { publicCache = null; throw err; });
    publicCache.then((value) => { if (active) setHospital(value); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return hospital;
}

export const isImageSrc = (value: string | null | undefined): value is string => Boolean(value && /^data:image\/|^https?:\/\//.test(value));
