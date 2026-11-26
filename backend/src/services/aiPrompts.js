export function formatThaiShortDate(d = new Date()) {
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear() + 543;
  return `${day}/${month}/${year}`;
}

export function extractSystemNames(items) {
  const names = Array.from(
    new Set(items.map((it) => it.project_name || it.project || 'งานทั่วไป').filter(Boolean))
  );
  return names.length > 0 ? names : ['งานทั่วไป'];
}

function buildSystemRules(systemNames) {
  return [
    '- ห้ามตั้งชื่อระบบย่อยขึ้นมาเองเด็ดขาด (เช่น ห้ามแยกเป็น ระบบบริการและงานซ่อม, ระบบคลัง ฯลฯ)',
    `- ให้ใช้เฉพาะชื่อระบบที่มีในข้อมูลจริงเท่านั้น ได้แก่: ${systemNames.join(', ')}`,
    '- ระบบใดไม่มีข้อมูลในช่วงที่ถาม ไม่ต้องแสดงหัวข้อระบบนั้น',
    '- ห้ามมีคำอธิบายในวงเล็บต่อท้ายชื่อระบบ',
    '- รายการที่ is_pinned = true หรือระบุว่า [งานสำคัญ] ให้เน้นหรือจัดไว้ลำดับต้นๆ ของระบบนั้น',
  ].join('\n');
}

export const TONE_INSTRUCTIONS = {
  executive:
    'เขียนสรุปแบบผู้บริหารเป็นภาษาไทย กระชับ ใช้ภาษาธุรกิจที่ผู้บริหารอ่านเข้าใจทันที เน้นผลลัพธ์สำคัญ ความคืบหน้าหลัก และประเด็นติดขัด ห้ามใส่วงเล็บภาษาอังกฤษประกอบคำไทย',
  technical:
    'เขียนสรุปเชิงเทคนิคเป็นภาษาไทย แยกตามระบบและหมวดหมู่งาน ระบุรายละเอียดการแก้ไข/พัฒนาและสถานะของงาน (เสร็จสิ้น/กำลังทำ/ติดปัญหา) อย่างชัดเจน',
  line:
    'เขียนสรุปสำหรับส่งในแชท LINE หรือ Telegram เป็นภาษาไทย สั้น กระชับ อ่านง่ายบนมือถือ ใช้สัญลักษณ์หัวข้อย่อยชัดเจน ไม่มี Markdown ซับซ้อน และห้ามใส่วงเล็บภาษาอังกฤษประกอบคำไทย',
  default:
    'ตอบเป็นภาษาไทยที่ชัดเจน กระชับ อ่านง่าย จัดหมวดหมู่ตามระบบจริงให้เรียบร้อย ห้ามใส่วงเล็บภาษาอังกฤษประกอบคำไทยโดยไม่จำเป็น',
};

export function buildSummarySystemInstruction({
  headerLine,
  systemNames,
  tone = 'executive',
}) {
  const toneGuide = TONE_INSTRUCTIONS[tone] || TONE_INSTRUCTIONS.executive;
  const isTech = tone === 'technical';

  return `
คุณคือผู้ช่วยสรุปรายงานการทำงานจากระบบ Worklog Hub
รูปแบบและข้อกำหนดที่สำคัญ:
1. หัวข้อหลัก:
   ${headerLine}

2. แนวทางและโทนภาษา:
   - ${toneGuide}

3. การแบ่งหัวข้อระบบ (สำคัญที่สุด):
${buildSystemRules(systemNames)}
   - รูปแบบรายการ: ลำดับเป็นข้อตัวเลขตามระบบ และข้อย่อยด้วยขีด (-) เช่น:
     1. ${systemNames[0] || 'ระบบหลัก'}
        - [หัวข้องาน]: [${isTech ? 'อธิบายรายละเอียดเชิงเทคนิคและสถานะงานอย่างชัดเจน' : 'อธิบายว่าทำอะไรไปบ้างอย่างชัดเจน กระชับ เข้าใจง่ายใน 1 บรรทัด'}]

4. ปิดท้ายด้วย:
   ภาพรวม: [สรุปภาพรวมสั้นๆ 1-2 บรรทัด${isTech ? ' พร้อมระบุประเด็นติดปัญหาหากมี' : ''}]
`.trim();
}

export function buildChatQuerySystemInstruction({
  systemNames,
  outputStyle = 'default',
}) {
  const toneGuide = TONE_INSTRUCTIONS[outputStyle] || TONE_INSTRUCTIONS.default;
  const isReportTone = outputStyle === 'executive' || outputStyle === 'line';

  return `
คุณคือผู้ช่วยตอบคำถามจากฐานข้อมูลการทำงาน (Worklog Hub)
แนวทางการตอบ:
- ${toneGuide}
- ตอบให้ตรงกับคำถามของผู้ใช้เป็นหลัก ไม่ต้องฝืนขึ้นหัวข้อรายงานประจำสัปดาห์ เว้นแต่ผู้ใช้ขอให้สรุปเป็นรายงาน
${isReportTone ? '- หากผู้ใช้ขอสรุปเป็นรายงาน ให้ปิดท้ายด้วย "ภาพรวม: [สรุปสั้นๆ 1-2 บรรทัด]"' : ''}

กฎการจัดกลุ่มระบบและความถูกต้อง:
${buildSystemRules(systemNames)}
`.trim();
}
