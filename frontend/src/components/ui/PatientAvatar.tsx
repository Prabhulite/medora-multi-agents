import { useState, type CSSProperties, type ReactNode } from 'react';
import './PatientAvatar.css';

function UserIcon({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 12a4.5 4.5 0 1 0-4.5-4.5A4.5 4.5 0 0 0 12 12zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5z"
      />
    </svg>
  );
}

interface PatientAvatarProps {
  photo?: string | null;
  name?: string;
  size?: number;
  className?: string;
  fallbackClassName?: string;
  fallback?: ReactNode;
  style?: CSSProperties;
  previewMask?: string;
}

/**
 * Patient photo thumbnail; click to see it full size.
 */
export function PatientAvatar({
  photo,
  name = 'Patient',
  size = 34,
  className = '',
  fallbackClassName = '',
  fallback = null,
  style,
  previewMask = 'Click to zoom',
}: PatientAvatarProps) {
  const src = typeof photo === 'string' ? photo.trim() : '';

  if (!src) {
    if (fallback != null) return <>{fallback}</>;
    return (
      <span
        className={`patients-avatar patients-avatar--fallback ${fallbackClassName} ${className}`.trim()}
        style={{ width: size, height: size, ...style }}
        aria-hidden={!name}
        title={name || undefined}
      >
        <UserIcon size={Math.max(14, Math.round(size * 0.45))} />
      </span>
    );
  }

  return <ZoomablePhoto src={src} name={name} size={size} className={className} style={style} title={previewMask} />;
}

function ZoomablePhoto({ src, name, size, className, style, title }: { src: string; name: string; size: number; className: string; style?: CSSProperties; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="patient-avatar-wrap" role="presentation" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <button type="button" className="patient-avatar-btn" title={title} onClick={() => setOpen(true)}>
        <img src={src} alt={name || 'Patient'} width={size} height={size} className={`patients-avatar patient-avatar-img ${className}`.trim()} style={{ objectFit: 'cover', borderRadius: '50%', ...style }} />
      </button>
      {open ? <span className="patient-avatar-zoom" role="dialog" aria-label={name || 'Patient photo'} onClick={() => setOpen(false)}><img src={src} alt={name || 'Patient'} /></span> : null}
    </span>
  );
}
