import type { ReactNode } from 'react';
import './PageHeader.css';

interface PageHeaderProps {
  /** Leave out to show only the buttons (the page name is already in the top bar). */
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
}

/**
 * Page title with its buttons. The one-line description (`subtitle`) is no longer shown: staff found it cluttered.
 * Pages may still pass it (kept for existing callers and as documentation of the screen).
 */
export function PageHeader({ title, actions }: PageHeaderProps) {
  return (
    <div className={`page-header${title ? '' : ' page-header--actions-only'}`}>
      {title ? <div>
        <h1>{title}</h1>
      </div> : null}
      {actions ? <div className="page-header__actions">{actions}</div> : null}
    </div>
  );
}
