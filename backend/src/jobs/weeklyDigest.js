import { env, validateEnv } from '../config/env.js';
import { closeDatabase, initDatabase } from '../db/index.js';
import { runWeeklyDigestAllUsers } from '../services/weeklyDigestService.js';

async function main() {
  validateEnv();
  await initDatabase(env.databaseUrl);

  const sinceDays = Number(process.env.DIGEST_SINCE_DAYS || 7);
  const syncFirst = process.env.DIGEST_SYNC_FIRST !== 'false';
  const sendFcm = process.env.DIGEST_SEND_FCM !== 'false';

  const results = await runWeeklyDigestAllUsers({ sinceDays, syncFirst, sendFcm });
  console.log(`[Weekly Digest] Completed for ${results.length} user(s).`);
}

main()
  .then(async () => {
    await closeDatabase();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Weekly digest job failed:', err);
    await closeDatabase().catch(() => {});
    process.exit(1);
  });
