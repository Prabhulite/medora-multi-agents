import 'reflect-metadata';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { initializeDataSource } from './config/data-source.js';
import { currentLicense } from './licensing/license.js';
import { withSite } from './site.js';
import { sendOverdueHandoffReminders } from './modules/inpatient/services/handoff-reminder.service.js';
import { runInternalReminders } from './modules/automation/automation.runner.js';

async function bootstrap() {
  await initializeDataSource();

  const api = createApp();
  // Installed copies also hand out the portals: admin portal (and API) on PORT, doctor portal on DOCTOR_PORT.
  const app = env.ADMIN_SITE_DIR ? withSite(api, env.ADMIN_SITE_DIR) : api;
  if (env.DOCTOR_SITE_DIR && env.DOCTOR_PORT) {
    withSite(api, env.DOCTOR_SITE_DIR).listen(env.DOCTOR_PORT, () => console.log(`Medora doctor portal on port ${env.DOCTOR_PORT}`));
  }
  const licence = currentLicense();
  if (licence.message) console.warn(`Licence: ${licence.message}`);
  app.listen(env.PORT, () => {
    console.log(`Medora API running on ${env.APP_URL}`);
    let running = false;
    const remind = async () => {
      if (running) return;
      running = true;
      try {
        const sent = await sendOverdueHandoffReminders();
        if (sent) console.log(`Sent ${sent} overdue nursing handoff reminder(s)`);
      } catch (error) { console.error('Overdue nursing handoff reminder failed:', error); }
      finally { running = false; }
    };
    void remind();
    setInterval(() => { void remind(); }, 60_000).unref();
    const runAutomation = async () => {
      try { await runInternalReminders(); }
      catch (error) { console.error('Internal reminder run failed:', error); }
    };
    void runAutomation();
    setInterval(() => { void runAutomation(); }, 60 * 60_000).unref();
  });
}

bootstrap().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
