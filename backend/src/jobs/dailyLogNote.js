import { env, validateEnv } from '../config/env.js';
import { initDatabase } from '../db/index.js';
import {
  addDailyLogNote,
  getBangkokDateIso,
  listDailyLogNotes,
} from '../services/eqmLokiSummaryService.js';

function parseArgs(argv) {
  const args = argv.slice(2);
  let date = null;
  let by = 'Developer';
  let status = 'resolved';
  let isList = false;
  const positional = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--list' || token === '-l') {
      isList = true;
    } else if (token === '--date' && args[i + 1]) {
      date = args[++i];
    } else if (token.startsWith('--date=')) {
      date = token.slice('--date='.length);
    } else if (token === '--by' && args[i + 1]) {
      by = args[++i];
    } else if (token.startsWith('--by=')) {
      by = token.slice('--by='.length);
    } else if (token === '--status' && args[i + 1]) {
      status = args[++i];
    } else if (token.startsWith('--status=')) {
      status = token.slice('--status='.length);
    } else {
      positional.push(token);
    }
  }

  return {
    date: date || getBangkokDateIso(),
    by,
    status,
    isList,
    message: positional.join(' ').trim(),
  };
}

function main() {
  validateEnv();
  initDatabase(env.dbPath);

  const opts = parseArgs(process.argv);

  if (opts.isList) {
    const notes = listDailyLogNotes(opts.date);
    console.log(`📋 รายการบันทึกประจำวันที่ ${opts.date}:`);
    if (notes.length === 0) {
      console.log(`  (ไม่พบข้อความบันทึกสำหรับวันที่ ${opts.date})`);
    } else {
      notes.forEach((note, idx) => {
        const author = note.created_by ? ` [${note.created_by}]` : '';
        const time = note.created_at ? ` (${note.created_at})` : '';
        console.log(`  ${idx + 1}. ${note.message}${author}${time}`);
      });
    }
    return;
  }

  if (!opts.message) {
    console.error('❌ กรุณาระบุข้อความ เช่น: npm run eqm:note -- "Pledge::return_cancel แก้ไขแล้ว" --by Dev');
    process.exit(1);
  }

  const saved = addDailyLogNote({
    log_date: opts.date,
    message: opts.message,
    created_by: opts.by,
    status: opts.status,
  });

  console.log(`✅ บันทึกข้อความสำเร็จสำหรับวันที่ ${saved.log_date}:`);
  console.log(`   ข้อความ: "${saved.message}"`);
  console.log(`   ผู้บันทึก: ${saved.created_by || '-'}`);
}

main();
