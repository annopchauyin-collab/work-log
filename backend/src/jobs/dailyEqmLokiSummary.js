import { env, validateEnv } from '../config/env.js';
import { initDatabase } from '../db/index.js';
import { runDailyEqmLokiSummary } from '../services/eqmLokiSummaryService.js';

async function main() {
  validateEnv();
  initDatabase(env.dbPath);

  const argDate = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : null;
  const date = argDate || process.env.LOKI_SUMMARY_DATE || null;
  const sendTelegram = process.env.LOKI_SEND_TELEGRAM !== 'false';
  const sendFcm = process.env.LOKI_SEND_FCM !== 'false';

  await runDailyEqmLokiSummary({
    date,
    sendTelegram,
    sendFcm,
  });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('EQM Loki daily summary job failed:', err);
    process.exit(1);
  });
