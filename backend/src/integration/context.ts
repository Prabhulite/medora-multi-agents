import type { DataSource } from 'typeorm';

export interface ApiResult { status: number; data: any; message?: string }

/** Shared helpers handed to each feature check by integration-check.ts. */
export interface CheckContext {
  /** Calls the API and asserts the expected status (default 200); returns `data`. */
  ok: (method: string, path: string, body?: unknown, expected?: number) => Promise<any>;
  /** Calls the API without asserting; returns status, data and message. */
  request: (method: string, path: string, body?: unknown) => Promise<ApiResult>;
  dataSource: DataSource;
  /** Switch subsequent calls to the super admin session. */
  asAdmin: () => void;
  /** Switch subsequent calls to a non-admin user with no feature permissions (expect 403). */
  asLimitedUser: () => void;
}

export type FeatureCheck = (ctx: CheckContext) => Promise<void>;
