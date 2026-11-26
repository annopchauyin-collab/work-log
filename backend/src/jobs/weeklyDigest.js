import { env, validateEnv } from '../config/env.js';
import { initDatabase } from '../db/index.js';
import { runWeeklyDigest } from '../services/weeklyDigestService.js';

async function main() {
  validateEnv();
  initDatabase(env.dbPath);

  const sinceDays = Number(process.env.DIGEST_SINCE_DAYS || 7);
  const syncFirst = process.env.DIGEST_SYNC_FIRST !== 'false';
  const sendTelegram = process.env.DIGEST_SEND_TELEGRAM !== 'false';

  await runWeeklyDigest({ sinceDays, syncFirst, sendTelegram });
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Weekly digest job failed:', err);
    process.exit(1);
  });
