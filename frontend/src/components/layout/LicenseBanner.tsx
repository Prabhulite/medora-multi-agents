import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

interface LicenseInfo { state: string; message: string | null; machineCode: string | null; version: string | null }

/**
 * Shown when the Medora licence for this computer is missing, about to end, or has ended (installed copies only;
 * development copies report "not-enforced" and show nothing).
 */
export function LicenseBanner({ compact = false }: { compact?: boolean }) {
  const [info, setInfo] = useState<LicenseInfo | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ data: LicenseInfo }>('/license/status').then((r) => { if (alive) setInfo(r.data.data); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!info?.message) return null;
  const serious = info.state === 'missing' || info.state === 'invalid' || info.state === 'expired';
  return (
    <div role="status" style={{
      margin: compact ? '0 0 12px' : '0 0 14px', padding: '10px 14px', borderRadius: 8, fontSize: 14, lineHeight: 1.45,
      border: `1px solid ${serious ? '#e5a3a3' : '#e8c77a'}`, background: serious ? '#fdf0f0' : '#fff8e6', color: serious ? '#8a1f1f' : '#6b4b00',
    }}>
      <strong>{serious ? 'Licence: ' : 'Licence reminder: '}</strong>{info.message}
    </div>
  );
}
