import type {
  CalendarWorkItem,
  PolishedBullet,
  WeeklyOverviewResponse,
  WeeklyPolishedReport,
} from '../types';

export interface ExportWeeklyReportOptions {
  data: WeeklyOverviewResponse;
  hiddenIds: Set<number>;
  compactMode: boolean;
  showSpanItems: boolean;
  includeDigestInImage: boolean;
  projectFilterName?: string | null;
  polishedReport?: WeeklyPolishedReport | null;
}

const THAI_DAYS_FULL = [
  'วันอาทิตย์',
  'วันจันทร์',
  'วันอังคาร',
  'วันพุธ',
  'วันพฤหัสบดี',
  'วันศุกร์',
  'วันเสาร์',
];

const THAI_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

const COMPACT_DAY_LIMIT = 4;
const FONT_FAMILY =
  '"Bai Jamjuree", "Inter", "Sukhumvit Set", "Thonburi", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

function formatThaiShortDate(iso: string): string {
  const d = parseIso(iso);
  return `${d.getDate()} ${THAI_MONTHS_SHORT[d.getMonth()]}`;
}

function formatThaiRangeTitle(startIso: string, endIso: string): string {
  const s = parseIso(startIso);
  const e = parseIso(endIso);
  const sDay = THAI_DAYS_SHORT[s.getDay()];
  const eDay = THAI_DAYS_SHORT[e.getDay()];
  const sMonth = THAI_MONTHS_SHORT[s.getMonth()];
  const eMonth = THAI_MONTHS_SHORT[e.getMonth()];
  const sYear = s.getFullYear() + 543;
  const eYear = e.getFullYear() + 543;

  if (s.getFullYear() === e.getFullYear()) {
    if (s.getMonth() === e.getMonth()) {
      return `${sDay} ${s.getDate()} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
    }
    return `${sDay} ${s.getDate()} ${sMonth} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
  }
  return `${sDay} ${s.getDate()} ${sMonth} ${sYear} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
}

function formatGeneratedTimestamp(): string {
  const now = new Date();
  const d = now.getDate();
  const m = THAI_MONTHS_SHORT[now.getMonth()];
  const y = now.getFullYear() + 543;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${d} ${m} ${y} เวลา ${hh}:${mm} น.`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function clipTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean || ctx.measureText(clean).width <= maxWidth) return clean;
  let out = clean;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out.trimEnd()}…`;
}

function resolveSpanDisplayLabels(
  spanItems: CalendarWorkItem[],
  isPolished: boolean,
  polishedByDate: Map<string, PolishedBullet[]>
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const s of spanItems) {
    const pName = s.project_name || 'งานทั่วไป';
    let text = s.title;
    if (isPolished) {
      const targetBullets = polishedByDate.get(s.work_date) || [];
      const matched =
        targetBullets.find((b) => (b.project_name || 'งานทั่วไป') === pName) ||
        targetBullets[0];
      if (matched && matched.text) {
        text = matched.text;
      }
    }
    const label = `${pName}: ${text}`;
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const lines: string[] = [];
  let current = '';

  // Support Thai (no spaces) and English (space-delimited) wrapping gracefully
  const tokens = clean.split(/(\s+)/);
  for (const token of tokens) {
    if (!token) continue;
    const candidate = current + token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current.trim()) {
      lines.push(current.trim());
      current = '';
      if (lines.length >= maxLines) break;
    }

    // If a single token (like Thai text without spaces) exceeds maxWidth, split by grapheme/char
    if (ctx.measureText(token).width > maxWidth) {
      let chunk = '';
      for (const ch of Array.from(token)) {
        if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
          lines.push(chunk.trim());
          chunk = ch;
          if (lines.length >= maxLines) break;
        } else {
          chunk += ch;
        }
      }
      if (lines.length < maxLines) {
        current = chunk;
      }
    } else {
      current = token.trimStart();
    }
  }

  if (current.trim() && lines.length < maxLines) {
    lines.push(current.trim());
  }

  // Add ellipsis if truncated
  const joinedLen = lines.join('').replace(/\s+/g, '').length;
  const origLen = clean.replace(/\s+/g, '').length;
  if (lines.length === maxLines && joinedLen < origLen) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }

  return lines;
}

function wrapParagraphs(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxTotalLines = 14
): string[] {
  const rawLines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const raw of rawLines) {
    if (out.length >= maxTotalLines) break;
    const remaining = maxTotalLines - out.length;
    const wrapped = wrapTextLines(ctx, raw, maxWidth, remaining);
    out.push(...wrapped);
  }
  return out;
}

function prioritizeCompactItems(items: CalendarWorkItem[]): {
  shown: CalendarWorkItem[];
  collapsedCount: number;
  collapsedProjects: string[];
} {
  if (items.length <= COMPACT_DAY_LIMIT) {
    return { shown: items, collapsedCount: 0, collapsedProjects: [] };
  }
  const sorted = [...items].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    if (a.source_type !== b.source_type) return a.source_type === 'manual' ? -1 : 1;
    return a.id - b.id;
  });
  const shown = sorted.slice(0, COMPACT_DAY_LIMIT);
  const hidden = sorted.slice(COMPACT_DAY_LIMIT);
  const collapsedProjects = Array.from(
    new Set(hidden.map((it) => it.project_name || 'ไม่ระบุโปรเจกต์'))
  );
  return {
    shown,
    collapsedCount: hidden.length,
    collapsedProjects,
  };
}

export async function exportWeeklyReportPng(options: ExportWeeklyReportOptions): Promise<void> {
  const {
    data,
    hiddenIds,
    compactMode,
    showSpanItems,
    includeDigestInImage,
    projectFilterName,
    polishedReport,
  } = options;
  const isPolished = Boolean(polishedReport);
  const polishedByDate = new Map<string, PolishedBullet[]>();
  if (polishedReport) {
    for (const d of polishedReport.days || []) {
      polishedByDate.set(d.date, d.bullets || []);
    }
  }

  if (document.fonts) {
    await Promise.all([
      document.fonts.load('400 16px "Bai Jamjuree"'),
      document.fonts.load('500 16px "Bai Jamjuree"'),
      document.fonts.load('600 16px "Bai Jamjuree"'),
      document.fonts.load('700 28px "Bai Jamjuree"'),
      document.fonts.ready,
    ]).catch(() => {});
  }

  const W = 1160;
  const PAD_X = 48;
  const CONTENT_W = W - PAD_X * 2;
  const SCALE = 2; // 2x Retina

  // Build visible day data & recalculated KPIs/projects based on hiddenIds
  const visibleExactAll: CalendarWorkItem[] = [];
  const preparedDays = data.days.map((day) => {
    const exactVisible = day.exact_items.filter((it) => !hiddenIds.has(it.id));
    const spanVisible = showSpanItems
      ? day.span_items.filter((it) => !hiddenIds.has(it.id))
      : [];
    visibleExactAll.push(...exactVisible);

    const compactInfo = compactMode
      ? prioritizeCompactItems(exactVisible)
      : { shown: exactVisible, collapsedCount: 0, collapsedProjects: [] };

    return {
      date: day.date,
      isWeekend: day.is_weekend,
      exactVisible,
      shownItems: compactInfo.shown,
      collapsedCount: compactInfo.collapsedCount,
      collapsedProjects: compactInfo.collapsedProjects,
      spanVisible,
    };
  });

  const activeDaysCount = preparedDays.filter((d) => d.exactVisible.length > 0).length;
  const projectMap = new Map<
    string,
    { name: string; color: string; count: number }
  >();
  for (const it of visibleExactAll) {
    const key = it.project_id ? String(it.project_id) : 'unassigned';
    const cur = projectMap.get(key) || {
      name: it.project_name || 'ไม่ระบุโปรเจกต์',
      color: it.project_color || '#64748B',
      count: 0,
    };
    cur.count += 1;
    projectMap.set(key, cur);
  }
  const projectList = Array.from(projectMap.values()).sort((a, b) => b.count - a.count);
  const totalCount = visibleExactAll.length;

  // Measurement canvas
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) throw new Error('Canvas 2D context is not available.');

  // Pre-measure project chips wrapping
  mctx.font = `600 14px ${FONT_FAMILY}`;
  const chipRows: Array<Array<{ name: string; color: string; count: number; pct: number; width: number }>> = [];
  let curChipRow: Array<{ name: string; color: string; count: number; pct: number; width: number }> = [];
  let curChipW = 0;
  for (const p of projectList) {
    const pct = totalCount > 0 ? Math.round((p.count / totalCount) * 100) : 0;
    const label = `${p.name} (${p.count} · ${pct}%)`;
    const chipW = Math.ceil(mctx.measureText(label).width) + 34;
    if (curChipRow.length > 0 && curChipW + 8 + chipW > CONTENT_W) {
      chipRows.push(curChipRow);
      curChipRow = [];
      curChipW = 0;
    }
    curChipRow.push({ ...p, pct, width: chipW });
    curChipW += (curChipRow.length > 1 ? 8 : 0) + chipW;
  }
  if (curChipRow.length > 0) chipRows.push(curChipRow);

  // Pre-measure each day row height
  const LEFT_COL_W = 156;
  const RIGHT_COL_W = CONTENT_W - LEFT_COL_W - 24;
  const ITEM_TEXT_MAX_W = RIGHT_COL_W - 36;

  interface MeasuredItem {
    item: CalendarWorkItem | null;
    polishedColor?: string;
    badgeText: string;
    badgeW: number;
    catText: string;
    catW: number;
    titleLines: string[];
    height: number;
  }

  const measuredDays = preparedDays.map((day) => {
    const measuredItems: MeasuredItem[] = isPolished
      ? (polishedByDate.get(day.date) || []).map((b) => {
          const badgeText = b.project_name || 'งานทั่วไป';
          mctx.font = `600 12px ${FONT_FAMILY}`;
          const badgeW = Math.min(200, Math.ceil(mctx.measureText(badgeText).width) + 20);
          mctx.font = `500 16px ${FONT_FAMILY}`;
          const titleLines = wrapTextLines(mctx, b.text, ITEM_TEXT_MAX_W, 3);
          const height = 26 + Math.max(1, titleLines.length) * 23 + 10;
          return {
            item: null,
            polishedColor: b.project_color || '#475569',
            badgeText,
            badgeW,
            catText: '',
            catW: 0,
            titleLines,
            height,
          };
        })
      : day.shownItems.map((item) => {
          const badgeText = item.project_name || 'ไม่ระบุโปรเจกต์';
          mctx.font = `600 12px ${FONT_FAMILY}`;
          const badgeW = Math.min(200, Math.ceil(mctx.measureText(badgeText).width) + 20);
          const catText = item.category_name || item.category || '';
          const catW = catText ? Math.ceil(mctx.measureText(catText).width) + 16 : 0;

          mctx.font = `500 16px ${FONT_FAMILY}`;
          const titlePrefix = item.is_pinned ? '★ ' : '';
          const titleLines = wrapTextLines(mctx, `${titlePrefix}${item.title}`, ITEM_TEXT_MAX_W, 3);
          const height = 26 + Math.max(1, titleLines.length) * 23 + 10;

          return {
            item,
            badgeText,
            badgeW,
            catText,
            catW,
            titleLines,
            height,
          };
        });

    const spanLabels = showSpanItems
      ? resolveSpanDisplayLabels(day.spanVisible, isPolished, polishedByDate)
      : [];
    const hasItems = measuredItems.length > 0;
    const hasSpans = spanLabels.length > 0;
    const hasCollapsed = !isPolished && day.collapsedCount > 0;

    let rightHeight = 0;
    if (!hasItems && !hasSpans) {
      rightHeight = 46;
    } else {
      rightHeight += measuredItems.reduce((sum, m) => sum + m.height + 8, 0);
      if (hasCollapsed) rightHeight += 30;
      if (hasSpans) rightHeight += 28;
    }

    const cardHeight = Math.max(82, rightHeight + 28);
    return {
      ...day,
      measuredItems,
      spanLabels,
      cardHeight,
    };
  });

  // Pre-measure polished overall_note section
  let overallNoteLines: string[] = [];
  let overallNoteHeight = 0;
  if (isPolished && polishedReport?.overall_note?.trim()) {
    mctx.font = `500 15px ${FONT_FAMILY}`;
    overallNoteLines = wrapParagraphs(mctx, polishedReport.overall_note, CONTENT_W - 44, 6);
    if (overallNoteLines.length > 0) {
      overallNoteHeight = 48 + overallNoteLines.length * 23 + 18;
    }
  }

  // Pre-measure optional AI Digest section
  let digestLines: string[] = [];
  let digestHeight = 0;
  if (includeDigestInImage && data.weekly_digest?.summary_text) {
    mctx.font = `400 14.5px ${FONT_FAMILY}`;
    digestLines = wrapParagraphs(mctx, data.weekly_digest.summary_text, CONTENT_W - 44, 16);
    if (digestLines.length > 0) {
      digestHeight = 56 + digestLines.length * 22 + 20;
    }
  }

  // Compute total height
  const HEADER_H = 148;
  const PROJECT_SEC_H =
    projectList.length > 0 ? 52 + chipRows.length * 34 + 16 : 0;
  const DAYS_TOTAL_H = measuredDays.reduce((sum, d) => sum + d.cardHeight + 12, 0);
  const FOOTER_H = 56;
  const TOTAL_H =
    HEADER_H +
    (PROJECT_SEC_H > 0 ? PROJECT_SEC_H + 16 : 0) +
    DAYS_TOTAL_H +
    (overallNoteHeight > 0 ? overallNoteHeight + 16 : 0) +
    (digestHeight > 0 ? digestHeight + 18 : 0) +
    FOOTER_H +
    24;

  // Create real render canvas
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = TOTAL_H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available.');
  ctx.scale(SCALE, SCALE);

  // Background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, TOTAL_H);

  // Top gradient accent bar
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#4F46E5');
  grad.addColorStop(0.5, '#2563EB');
  grad.addColorStop(1, '#0EA5E9');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 8);

  // Header container
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 8, W, HEADER_H - 8);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, HEADER_H, W, 1);

  // Title & Date Range
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 28px ${FONT_FAMILY}`;
  ctx.fillText('สรุปภาพรวมการทำงานประจำสัปดาห์', PAD_X, 58);

  const rangeText = formatThaiRangeTitle(data.week_start, data.week_end);
  const filterSuffix = projectFilterName ? `  •  เฉพาะ: ${projectFilterName}` : '';
  ctx.fillStyle = '#475569';
  ctx.font = `500 16px ${FONT_FAMILY}`;
  ctx.fillText(`ช่วงวันที่ ${rangeText}${filterSuffix}`, PAD_X, 90);

  // Mode tag or AI headline (width-aware so it never overlaps KPI pills)
  const kpiBlockW = 122 * 3 + 12 * 2;
  const maxHeaderLeftW = W - PAD_X * 2 - kpiBlockW - 24;
  if (isPolished && polishedReport?.headline) {
    ctx.fillStyle = '#4338CA';
    ctx.font = `600 13.5px ${FONT_FAMILY}`;
    const clippedHeadline = clipTextToWidth(ctx, `✨ ${polishedReport.headline}`, maxHeaderLeftW);
    ctx.fillText(clippedHeadline, PAD_X, 118);
  } else {
    const subInfoParts = [
      data.include_sunday ? 'จันทร์–อาทิตย์' : 'จันทร์–เสาร์',
      isPolished ? 'ฉบับสรุปด้วย AI' : compactMode ? 'โหมดกระชับ' : 'แสดงครบทุกรายการ',
    ];
    ctx.fillStyle = '#64748B';
    ctx.font = `400 13px ${FONT_FAMILY}`;
    ctx.fillText(subInfoParts.join('  •  '), PAD_X, 118);
  }

  // 3 KPI Pills on the right of Header
  const kpiCards = [
    { label: 'งานทั้งหมด', value: `${totalCount}`, accent: '#4F46E5', bg: '#EEF2FF' },
    { label: 'วันที่ลงงาน', value: `${activeDaysCount}/${preparedDays.length}`, accent: '#0284C7', bg: '#F0F9FF' },
    { label: 'ระบบที่ดูแล', value: `${projectList.length}`, accent: '#059669', bg: '#ECFDF5' },
  ];
  const KPI_W = 122;
  const KPI_H = 74;
  const KPI_GAP = 12;
  let kpiX = W - PAD_X - (KPI_W * 3 + KPI_GAP * 2);
  const kpiY = 38;

  for (const k of kpiCards) {
    roundRectPath(ctx, kpiX, kpiY, KPI_W, KPI_H, 12);
    ctx.fillStyle = k.bg;
    ctx.fill();

    ctx.fillStyle = k.accent;
    ctx.font = `700 24px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText(k.value, kpiX + KPI_W / 2, kpiY + 38);

    ctx.fillStyle = '#475569';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText(k.label, kpiX + KPI_W / 2, kpiY + 60);
    ctx.textAlign = 'left';

    kpiX += KPI_W + KPI_GAP;
  }

  let curY = HEADER_H + 22;

  // Project Breakdown Card
  if (projectList.length > 0) {
    roundRectPath(ctx, PAD_X, curY, CONTENT_W, PROJECT_SEC_H, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Stacked Proportion Bar
    const barX = PAD_X + 20;
    const barY = curY + 18;
    const barW = CONTENT_W - 40;
    const barH = 12;

    ctx.save();
    roundRectPath(ctx, barX, barY, barW, barH, 6);
    ctx.clip();
    let segX = barX;
    for (const p of projectList) {
      const segW = totalCount > 0 ? (p.count / totalCount) * barW : 0;
      ctx.fillStyle = p.color || '#64748B';
      ctx.fillRect(segX, barY, Math.max(segW, 2), barH);
      segX += segW;
    }
    ctx.restore();

    // Legend Chips
    let chipY = barY + barH + 14;
    for (const row of chipRows) {
      let chipX = barX;
      for (const chip of row) {
        roundRectPath(ctx, chipX, chipY, chip.width, 26, 13);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Color dot
        ctx.beginPath();
        ctx.arc(chipX + 12, chipY + 13, 5, 0, Math.PI * 2);
        ctx.fillStyle = chip.color || '#64748B';
        ctx.fill();

        ctx.fillStyle = '#1E293B';
        ctx.font = `600 13px ${FONT_FAMILY}`;
        ctx.fillText(`${chip.name} (${chip.count} · ${chip.pct}%)`, chipX + 23, chipY + 17.5);
        chipX += chip.width + 8;
      }
      chipY += 34;
    }

    curY += PROJECT_SEC_H + 16;
  }

  // Day-by-Day Vertical Rows
  for (const day of measuredDays) {
    const dt = parseIso(day.date);
    const dayFull = THAI_DAYS_FULL[dt.getDay()];
    const dayDateShort = formatThaiShortDate(day.date);
    const hasWork = day.measuredItems.length > 0 || day.spanLabels.length > 0;

    // Row Card
    roundRectPath(ctx, PAD_X, curY, CONTENT_W, day.cardHeight, 14);
    ctx.fillStyle = hasWork ? '#FFFFFF' : '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = hasWork ? '#E2E8F0' : '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Left Day Accent Strip
    ctx.save();
    roundRectPath(ctx, PAD_X, curY, CONTENT_W, day.cardHeight, 14);
    ctx.clip();
    ctx.fillStyle = hasWork ? '#4F46E5' : '#CBD5E1';
    ctx.fillRect(PAD_X, curY, 5, day.cardHeight);
    ctx.restore();

    // Left Column: Day Name + Date + Count
    const leftX = PAD_X + 22;
    ctx.fillStyle = hasWork ? '#1E293B' : '#94A3B8';
    ctx.font = `700 16px ${FONT_FAMILY}`;
    ctx.fillText(dayFull, leftX, curY + 32);

    ctx.fillStyle = '#64748B';
    ctx.font = `500 14px ${FONT_FAMILY}`;
    ctx.fillText(dayDateShort, leftX, curY + 54);

    const badgeCount = isPolished ? day.measuredItems.length : day.exactVisible.length;
    if (badgeCount > 0) {
      const cntLabel = isPolished ? `${badgeCount} ประเด็น` : `${badgeCount} รายการ`;
      ctx.font = `600 12px ${FONT_FAMILY}`;
      const cntW = Math.ceil(ctx.measureText(cntLabel).width) + 16;
      roundRectPath(ctx, leftX, curY + 64, cntW, 22, 11);
      ctx.fillStyle = '#EEF2FF';
      ctx.fill();
      ctx.fillStyle = '#4338CA';
      ctx.fillText(cntLabel, leftX + 8, curY + 79);
    }

    // Vertical divider
    const divX = PAD_X + LEFT_COL_W;
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(divX, curY + 14, 1, day.cardHeight - 28);

    // Right Column: Work Items
    const rightX = divX + 20;
    let itemY = curY + 16;

    if (!hasWork) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = `400 14px ${FONT_FAMILY}`;
      ctx.fillText('— ไม่มีรายการบันทึกงานในวันนี้ —', rightX, curY + day.cardHeight / 2 + 5);
    } else {
      for (const m of day.measuredItems) {
        // Subtle item row card
        roundRectPath(ctx, rightX, itemY, RIGHT_COL_W - 16, m.height, 10);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();

        // Project Badge
        let tagX = rightX + 12;
        const tagY = itemY + 8;
        roundRectPath(ctx, tagX, tagY, m.badgeW, 20, 6);
        ctx.fillStyle = m.item?.project_color || m.polishedColor || '#475569';
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `600 11.5px ${FONT_FAMILY}`;
        const clippedBadge =
          m.badgeText.length > 26 ? `${m.badgeText.slice(0, 25)}…` : m.badgeText;
        ctx.fillText(clippedBadge, tagX + 10, tagY + 14);
        tagX += m.badgeW + 8;

        if (m.item) {
          // Category pill
          if (m.catText) {
            roundRectPath(ctx, tagX, tagY, m.catW, 20, 6);
            ctx.fillStyle = '#E2E8F0';
            ctx.fill();
            ctx.fillStyle = '#334155';
            ctx.font = `500 11.5px ${FONT_FAMILY}`;
            ctx.fillText(m.catText, tagX + 8, tagY + 14);
            tagX += m.catW + 8;
          }

          // Source pill (Manual vs Git)
          const srcLabel = m.item.source_type === 'git' ? 'Git' : 'Manual';
          ctx.font = `500 11px ${FONT_FAMILY}`;
          const srcW = Math.ceil(ctx.measureText(srcLabel).width) + 14;
          roundRectPath(ctx, tagX, tagY, srcW, 20, 6);
          ctx.fillStyle = m.item.source_type === 'git' ? '#ECFDF5' : '#EFF6FF';
          ctx.fill();
          ctx.fillStyle = m.item.source_type === 'git' ? '#047857' : '#1D4ED8';
          ctx.fillText(srcLabel, tagX + 7, tagY + 14);
          tagX += srcW + 8;

          // Multi-day duration pill if item spans > 1 working day
          if (m.item.working_days_count && m.item.working_days_count > 1) {
            const spanPillText = `ต่อเนื่อง ${m.item.working_days_count} วัน`;
            ctx.font = `500 11px ${FONT_FAMILY}`;
            const spanPillW = Math.ceil(ctx.measureText(spanPillText).width) + 14;
            roundRectPath(ctx, tagX, tagY, spanPillW, 20, 6);
            ctx.fillStyle = '#EEF2FF';
            ctx.fill();
            ctx.fillStyle = '#4338CA';
            ctx.fillText(spanPillText, tagX + 7, tagY + 14);
            tagX += spanPillW + 8;
          }

          // Blocker badge if blocked
          if (m.item.status === 'blocker') {
            const blkText = 'ติดปัญหา';
            const blkW = Math.ceil(ctx.measureText(blkText).width) + 14;
            roundRectPath(ctx, tagX, tagY, blkW, 20, 6);
            ctx.fillStyle = '#FFE4E6';
            ctx.fill();
            ctx.fillStyle = '#BE123C';
            ctx.fillText(blkText, tagX + 7, tagY + 14);
          }
        }

        // Title lines
        ctx.fillStyle = '#0F172A';
        ctx.font = `500 15.5px ${FONT_FAMILY}`;
        let lineY = itemY + 46;
        for (const line of m.titleLines) {
          ctx.fillText(line, rightX + 12, lineY);
          lineY += 23;
        }

        itemY += m.height + 8;
      }

      // Collapsed count note in compact mode
      if (!isPolished && day.collapsedCount > 0) {
        const projHint =
          day.collapsedProjects.length > 0
            ? ` (${day.collapsedProjects.slice(0, 3).join(', ')})`
            : '';
        ctx.fillStyle = '#64748B';
        ctx.font = `500 13px ${FONT_FAMILY}`;
        ctx.fillText(`+ อีก ${day.collapsedCount} รายการย่อย${projHint}`, rightX + 8, itemY + 16);
        itemY += 28;
      }

      // Ongoing span items note (works in both Raw and AI Polished modes)
      if (day.spanLabels.length > 0) {
        const spanSummary = day.spanLabels.slice(0, 2).join(' • ');
        const extraSpan = day.spanLabels.length > 2 ? ` (+${day.spanLabels.length - 2})` : '';
        ctx.fillStyle = '#4F46E5';
        ctx.font = `500 12.5px ${FONT_FAMILY}`;
        const fullSpanLine = `↳ ดำเนินการต่อเนื่อง: ${spanSummary}${extraSpan}`;
        const clippedSpan = clipTextToWidth(ctx, fullSpanLine, RIGHT_COL_W - 24);
        ctx.fillText(clippedSpan, rightX + 8, itemY + 16);
      }
    }

    curY += day.cardHeight + 12;
  }

  // Polished Overall Note Card
  if (overallNoteHeight > 0 && overallNoteLines.length > 0) {
    curY += 4;
    roundRectPath(ctx, PAD_X, curY, CONTENT_W, overallNoteHeight, 14);
    ctx.fillStyle = '#F0F9FF';
    ctx.fill();
    ctx.strokeStyle = '#BAE6FD';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#0369A1';
    ctx.font = `700 14.5px ${FONT_FAMILY}`;
    ctx.fillText('สรุปภาพรวมประจำสัปดาห์', PAD_X + 22, curY + 30);

    ctx.fillStyle = '#0F172A';
    ctx.font = `500 15px ${FONT_FAMILY}`;
    let ny = curY + 56;
    for (const line of overallNoteLines) {
      ctx.fillText(line, PAD_X + 22, ny);
      ny += 23;
    }
    curY += overallNoteHeight + 12;
  }

  // Optional AI Weekly Digest Footer Card
  if (digestHeight > 0 && digestLines.length > 0) {
    curY += 6;
    roundRectPath(ctx, PAD_X, curY, CONTENT_W, digestHeight, 14);
    ctx.fillStyle = '#EEF2FF';
    ctx.fill();
    ctx.strokeStyle = '#C7D2FE';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#3730A3';
    ctx.font = `700 15px ${FONT_FAMILY}`;
    ctx.fillText('สรุปความคืบหน้าประจำสัปดาห์ (AI Weekly Digest)', PAD_X + 22, curY + 32);

    ctx.fillStyle = '#1E293B';
    ctx.font = `400 14.5px ${FONT_FAMILY}`;
    let dy = curY + 58;
    for (const line of digestLines) {
      ctx.fillText(line, PAD_X + 22, dy);
      dy += 22;
    }
    curY += digestHeight + 12;
  }

  // Footer
  ctx.fillStyle = '#94A3B8';
  ctx.font = `400 12.5px ${FONT_FAMILY}`;
  ctx.fillText(`Worklog Hub • สร้างภาพรายงานเมื่อ ${formatGeneratedTimestamp()}`, PAD_X, TOTAL_H - 24);
  ctx.textAlign = 'right';
  ctx.fillText('Weekly Overview Report', W - PAD_X, TOTAL_H - 24);
  ctx.textAlign = 'left';

  // Export as PNG file download
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
  );
  if (!blob) throw new Error('ไม่สามารถสร้างไฟล์รูปภาพ PNG ได้');

  const filename = `worklog-weekly-${data.week_start}_to_${data.week_end}.png`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
