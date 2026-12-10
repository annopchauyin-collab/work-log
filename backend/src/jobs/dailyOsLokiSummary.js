import { env, validateEnv } from '../config/env.js';
import { initDatabase } from '../db/index.js';
import { runDailyOsLokiSummary } from '../services/osLokiSummaryService.js';

async function main() {
  validateEnv();
  initDatabase(env.dbPath);

  const argDate = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : null;
  const date = argDate || process.env.OS_LOKI_SUMMARY_DATE || null;
  const sendFcm = process.env.OS_LOKI_SEND_FCM !== 'false';

  await runDailyOsLokiSummary({
    date,
    sendFcm,
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('OS Loki daily summary job failed:', err);
    process.exit(1);
  });
