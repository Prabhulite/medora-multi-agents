import express, { type Express } from 'express';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * An installed copy serves a built portal and the API from one address (http://<computer>:<port>), so the hospital
 * needs nothing but this server. Files with a content hash in their name are cached for a year; index.html never is,
 * so an update reaches every screen on the next page load.
 */
export function withSite(api: Express, siteDir: string): Express {
  const dir = path.resolve(siteDir);
  const index = path.join(dir, 'index.html');
  if (!existsSync(index)) throw new Error(`Portal files not found: ${index}`);
  const site = express();
  site.disable('x-powered-by');
  site.set('trust proxy', 1);
  // The API sets its own security headers. Pages: no framing, no type sniffing. (No HSTS/upgrade: plain http on the LAN.)
  site.use(helmet({ contentSecurityPolicy: false, strictTransportSecurity: false, crossOriginEmbedderPolicy: false }));
  site.use('/assets', express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '365d', index: false, fallthrough: true }));
  site.use(express.static(dir, { index: false, maxAge: 0 }));
  site.get(/^\/(?!api\/|api$|health)/, (req, res, next) => {
    if (!req.accepts('html')) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(index);
  });
  site.use(api);
  return site;
}
