import type { DataSource } from 'typeorm';

export interface ApiResult { status: number; data: any; message?: string }

/** Shared helpers handed to each feature check by integration-check.ts. */
export interface CheckContext {
  /** Calls the API and asserts the expected status (default 200); returns `data`. */
  ok: (method: string, path: string, body?: unknown, expected?: number) => Promise<any>;
  /** Calls the API without asserting; returns status, data and message. */
  request: (method: string, path: string, body?: unknown) => Promise<ApiResult>;
  dataSource: DataSource;
  /** Opens a Server-Sent Events stream as the current user; `waitFor(name)` resolves true when that event arrives. */
  openStream: (path: string) => Promise<{ status: number; contentType: string; waitFor: (name: string, timeoutMs?: number) => Promise<boolean>; close: () => void }>;
  /** Switch subsequent calls to the super admin session. */
  asAdmin: () => void;
  /** Switch subsequent calls to a non-admin user with no feature permissions (expect 403). */
  asLimitedUser: () => void;
  /** A call as the current user returning the raw body (for CSV downloads). */
  rawRequest: (method: string, path: string, body?: unknown) => Promise<{ status: number; text: string; contentType: string | null; disposition: string | null }>;
  /** One call with a given bearer token (or none); also returns the Set-Cookie header. */
  requestAs: (token: string | null, method: string, path: string, body?: unknown) => Promise<ApiResult & { setCookie: string | null }>;
}

export type FeatureCheck = (ctx: CheckContext) => Promise<void>;
