import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isImageSrc, type Letterhead } from '../../lib/hospital';
import './print.css';

/**
 * Renders a printable document outside the app layout. While mounted, the browser's print shows only this
 * document (sidebar, headers and buttons are hidden), whatever page it is opened from.
 */
export function PrintDocument({ children }: { children: ReactNode }) {
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = 'print-root';
    return el;
  });
  useEffect(() => {
    document.body.appendChild(host);
    document.body.classList.add('has-print-document');
    return () => { host.remove(); document.body.classList.remove('has-print-document'); };
  }, [host]);
  return createPortal(children, host);
}

/**
 * Opens the print dialog and runs `done` (e.g. take the printout off the page) only after the dialog closes.
 * Some browsers build the preview after window.print() returns, so removing the printout straight away printed a blank page.
 */
export function printThen(done: () => void) {
  let finished = false;
  const finish = () => { if (finished) return; finished = true; window.removeEventListener('afterprint', finish); done(); };
  window.addEventListener('afterprint', finish);
  window.print();
  // Safety net for browsers that never send "afterprint": tidy up after a minute.
  window.setTimeout(finish, 60_000);
}

/** Hospital header used on every printout. */
export function PrintLetterhead({ letterhead, title }: { letterhead: Letterhead | null; title?: string }) {
  const address = letterhead ? [letterhead.address, letterhead.city, letterhead.state, letterhead.pincode].filter(Boolean).join(', ') : '';
  const contact = letterhead ? [letterhead.contactNumber && `Ph: ${letterhead.contactNumber}`, letterhead.email, letterhead.website?.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')].filter(Boolean).join(' · ') : '';
  // The document title prints as its own line under the letterhead, so it never squeezes the hospital's details.
  return <>
    <header className="print-letterhead">
      {isImageSrc(letterhead?.logoData) ? <img src={letterhead!.logoData!} alt="" /> : null}
      <div className="print-letterhead__text">
        <h1>{letterhead?.hospitalName || 'Medora'}</h1>
        {address ? <p>{address}</p> : null}
        {contact ? <p>{contact}</p> : null}
        {letterhead?.registrationNumber || letterhead?.gstNumber ? <p>{[letterhead.registrationNumber && `Reg. No. ${letterhead.registrationNumber}`, letterhead.gstNumber && `GSTIN: ${letterhead.gstNumber}`].filter(Boolean).join(' · ')}</p> : null}
      </div>
    </header>
    {title ? <div className="print-letterhead__title">{title}</div> : null}
  </>;
}

export const formatPrintDate = (value: string | Date | null | undefined, withTime = false) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-IN', withTime ? { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
};
