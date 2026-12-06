import { getDb } from '../db/index.js';

const DEFAULT_MAX_SPAN_DAYS = 7;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, delta) {
  const d = parseDate(iso);
  d.setDate(d.getDate() + delta);
  return formatDate(d);
}

function isWeekendIso(iso) {
  const day = parseDate(iso).getDay();
  return day === 0 || day === 6;
}

/**
 * Compute working days list between startIso and endIso (inclusive).
 * Skips weekends unless the day is the exact start or end date.
 */
function expandSpanDates(startIso, endIso, { skipWeekends = true } = {}) {
  const dates = [];
  let cur = startIso;
  let guard = 0;
  while (cur <= endIso && guard < 400) {
    if (!skipWeekends || !isWeekendIso(cur) || cur === endIso || cur === startIso) {
      dates.push(cur);
    }
    cur = addDays(cur, 1);
    guard += 1;
  }
  return dates;
}

/**
 * Hybrid Option C Span Resolver:
 * 1. If item.started_date is explicitly set -> span from started_date..work_date (mode = 'explicit')
 * 2. Else if autoSpan is enabled -> walk back working days (skipping Sat/Sun) from work_date
 *    until hitting the previous activity date across the whole system (Git + Manual),
 *    capped at maxSpanDays working days (default 7).
 * 3. Else -> exact single day (mode = 'exact').
 */
export function resolveItemSpan(item, sortedAllWorkDates, { autoSpan = true, maxSpanDays = DEFAULT_MAX_SPAN_DAYS } = {}) {
  const endDate = item.work_date;

  if (item.started_date && /^\d{4}-\d{2}-\d{2}$/.test(item.started_date) && item.started_date <= endDate) {
    const dates = expandSpanDates(item.started_date, endDate, { skipWeekends: true });
    return {
      effective_start: item.started_date,
      effective_end: endDate,
      span_mode: item.started_date === endDate ? 'exact' : 'explicit',
      span_dates: dates,
      working_days_count: dates.length,
    };
  }

  if (!autoSpan) {
    return {
      effective_start: endDate,
      effective_end: endDate,
      span_mode: 'exact',
      span_dates: [endDate],
      working_days_count: 1,
    };
  }

  // Find the most recent work date strictly before endDate across ALL items in the system
  let prevWorkDate = null;
  for (let i = sortedAllWorkDates.length - 1; i >= 0; i -= 1) {
    if (sortedAllWorkDates[i] < endDate) {
      prevWorkDate = sortedAllWorkDates[i];
      break;
    }
  }

  if (!prevWorkDate) {
    return {
      effective_start: endDate,
      effective_end: endDate,
      span_mode: 'exact',
      span_dates: [endDate],
      working_days_count: 1,
    };
  }

  // Walk backwards from endDate collecting working days strictly after prevWorkDate, capped at maxSpanDays
  const spanDates = [endDate];
  let cursor = addDays(endDate, -1);
  let workingCollected = isWeekendIso(endDate) ? 0 : 1;
  let safety = 0;

  while (cursor > prevWorkDate && workingCollected < maxSpanDays && safety < 30) {
    if (!isWeekendIso(cursor)) {
      spanDates.push(cursor);
      workingCollected += 1;
    }
    cursor = addDays(cursor, -1);
    safety += 1;
  }

  spanDates.sort();
  const effectiveStart = spanDates[0];

  return {
    effective_start: effectiveStart,
    effective_end: endDate,
    span_mode: effectiveStart === endDate ? 'exact' : 'estimated',
    span_dates: spanDates,
    working_days_count: spanDates.length,
  };
}

export function getAnalyticsOverview({
  start_date = null,
  end_date = null,
  project_id = null,
  heatmap_days = 180,
} = {}) {
  const db = getDb();
  const today = formatDate(new Date());
  const rangeEnd = end_date || today;
  const rangeStart = start_date || addDays(rangeEnd, -89);

  const where = ['wi.work_date >= ?', 'wi.work_date <= ?'];
  const params = [rangeStart, rangeEnd];

  if (project_id) {
    where.push('wi.project_id = ?');
    params.push(Number(project_id));
  }

  const rows = db
    .prepare(
      `SELECT
         wi.id, wi.project_id, wi.work_date, wi.started_date, wi.source_type,
         wi.category_id, c.name AS category_name, wi.status, wi.is_pinned,
         p.name AS project_name, p.color AS project_color
       FROM work_items wi
       JOIN categories c ON c.id = wi.category_id
       LEFT JOIN projects p ON p.id = wi.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY wi.work_date DESC`
    )
    .all(...params);

  let gitCount = 0;
  let manualCount = 0;
  let pinnedCount = 0;
  const statusCounts = { done: 0, in_progress: 0, blocker: 0 };
  const activeDateSet = new Set();
  const projectMap = new Map();
  const categoryMap = new Map();

  for (const r of rows) {
    if (r.source_type === 'git') gitCount += 1;
    else manualCount += 1;
    if (r.is_pinned) pinnedCount += 1;
    if (statusCounts[r.status] !== undefined) statusCounts[r.status] += 1;
    activeDateSet.add(r.work_date);

    const pKey = r.project_id ?? 'general';
    if (!projectMap.has(pKey)) {
      projectMap.set(pKey, {
        project_id: r.project_id,
        project_name: r.project_name || 'งานทั่วไป',
        project_color: r.project_color || '#64748B',
        count: 0,
        git_count: 0,
        manual_count: 0,
      });
    }
    const pAgg = projectMap.get(pKey);
    pAgg.count += 1;
    if (r.source_type === 'git') pAgg.git_count += 1;
    else pAgg.manual_count += 1;

    if (!categoryMap.has(r.category_id)) {
      categoryMap.set(r.category_id, {
        category_id: r.category_id,
        category_name: r.category_name,
        count: 0,
      });
    }
    categoryMap.get(r.category_id).count += 1;
  }

  const totalItems = rows.length;
  const byProject = Array.from(projectMap.values())
    .sort((a, b) => b.count - a.count)
    .map((p) => ({
      ...p,
      percentage: totalItems > 0 ? Math.round((p.count / totalItems) * 100) : 0,
    }));

  const byCategory = Array.from(categoryMap.values())
    .sort((a, b) => b.count - a.count)
    .map((c) => ({
      ...c,
      percentage: totalItems > 0 ? Math.round((c.count / totalItems) * 100) : 0,
    }));

  // Heatmap data (daily counts over last N days)
  const safeHeatmapDays = Math.min(Math.max(30, Number(heatmap_days) || 180), 365);
  const heatStart = addDays(today, -(safeHeatmapDays - 1));
  const heatWhere = ['work_date >= ?', 'work_date <= ?'];
  const heatParams = [heatStart, today];
  if (project_id) {
    heatWhere.push('project_id = ?');
    heatParams.push(Number(project_id));
  }

  const heatRows = db
    .prepare(
      `SELECT
         work_date AS date,
         COUNT(*) AS count,
         SUM(CASE WHEN source_type = 'git' THEN 1 ELSE 0 END) AS git_count,
         SUM(CASE WHEN source_type = 'manual' THEN 1 ELSE 0 END) AS manual_count
       FROM work_items
       WHERE ${heatWhere.join(' AND ')}
       GROUP BY work_date
       ORDER BY work_date ASC`
    )
    .all(...heatParams);

  const heatMapByDate = new Map(heatRows.map((h) => [h.date, h]));
  const maxDaily = heatRows.reduce((m, h) => Math.max(m, h.count), 0);

  const heatmap = [];
  for (let i = 0; i < safeHeatmapDays; i += 1) {
    const date = addDays(heatStart, i);
    const rec = heatMapByDate.get(date);
    const count = rec ? rec.count : 0;
    let level = 0;
    if (count > 0) {
      if (maxDaily <= 3) level = Math.min(count, 4);
      else {
        const ratio = count / maxDaily;
        level = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
      }
    }
    heatmap.push({
      date,
      count,
      git_count: rec ? rec.git_count : 0,
      manual_count: rec ? rec.manual_count : 0,
      level,
    });
  }

  return {
    range: { start_date: rangeStart, end_date: rangeEnd },
    kpis: {
      total_items: totalItems,
      git_count: gitCount,
      manual_count: manualCount,
      active_days: activeDateSet.size,
      pinned_count: pinnedCount,
      blocker_count: statusCounts.blocker,
      top_project: byProject[0] ? byProject[0].project_name : null,
    },
    status_counts: statusCounts,
    by_project: byProject,
    by_category: byCategory,
    heatmap,
  };
}

export function getWorkCalendar({
  month = null,
  project_id = null,
  auto_span = true,
  max_span_days = DEFAULT_MAX_SPAN_DAYS,
} = {}) {
  const db = getDb();
  const now = new Date();
  const targetMonth =
    month && /^\d{4}-\d{2}$/.test(month)
      ? month
      : `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;

  const [yearNum, monthNum] = targetMonth.split('-').map(Number);
  const monthStart = `${yearNum}-${pad2(monthNum)}-01`;
  const lastDayOfMonth = new Date(yearNum, monthNum, 0).getDate();
  const monthEnd = `${yearNum}-${pad2(monthNum)}-${pad2(lastDayOfMonth)}`;

  // Lookback buffer for global prev_work_date and cross-month spans
  const queryStart = addDays(monthStart, -30);
  const queryEnd = addDays(monthEnd, 14);

  // Global sorted distinct work dates across ALL projects (Git + Manual) for accurate gap-filling
  const globalDateRows = db
    .prepare(
      `SELECT DISTINCT work_date
       FROM work_items
       WHERE work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`
    )
    .all(addDays(queryStart, -30), queryEnd);
  const sortedAllWorkDates = globalDateRows.map((r) => r.work_date);

  const where = ['wi.work_date >= ?', 'wi.work_date <= ?'];
  const params = [queryStart, queryEnd];
  if (project_id) {
    where.push('wi.project_id = ?');
    params.push(Number(project_id));
  }

  const items = db
    .prepare(
      `SELECT
         wi.id, wi.project_id, wi.work_date, wi.started_date, wi.work_time,
         wi.source_type, wi.source_ref, wi.category_id, c.name AS category_name,
         c.name AS category, wi.title, wi.summary, wi.technical_detail,
         wi.status, wi.is_pinned, wi.created_at, wi.updated_at,
         p.name AS project_name, p.slug AS project_slug, p.color AS project_color
       FROM work_items wi
       JOIN categories c ON c.id = wi.category_id
       LEFT JOIN projects p ON p.id = wi.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY wi.work_date ASC, wi.is_pinned DESC, wi.id ASC`
    )
    .all(...params)
    .map((r) => ({ ...r, is_pinned: Boolean(r.is_pinned) }));

  const safeCap = Math.min(Math.max(1, Number(max_span_days) || DEFAULT_MAX_SPAN_DAYS), 30);

  // Initialize every day of the month
  const daysMap = new Map();
  for (let day = 1; day <= lastDayOfMonth; day += 1) {
    const iso = `${yearNum}-${pad2(monthNum)}-${pad2(day)}`;
    daysMap.set(iso, {
      date: iso,
      is_weekend: isWeekendIso(iso),
      exact_items: [],
      span_items: [],
    });
  }

  const calendarItems = [];
  for (const item of items) {
    const span = resolveItemSpan(item, sortedAllWorkDates, {
      autoSpan: Boolean(auto_span),
      maxSpanDays: safeCap,
    });

    // Keep only items that intersect the target month
    if (span.effective_end < monthStart || span.effective_start > monthEnd) {
      continue;
    }

    const enriched = {
      ...item,
      effective_start: span.effective_start,
      effective_end: span.effective_end,
      span_mode: span.span_mode,
      working_days_count: span.working_days_count,
    };
    calendarItems.push(enriched);

    for (const dIso of span.span_dates) {
      const bucket = daysMap.get(dIso);
      if (!bucket) continue;
      if (dIso === item.work_date) {
        bucket.exact_items.push(enriched);
      } else {
        bucket.span_items.push(enriched);
      }
    }
  }

  return {
    month: targetMonth,
    month_start: monthStart,
    month_end: monthEnd,
    auto_span: Boolean(auto_span),
    max_span_days: safeCap,
    days: Array.from(daysMap.values()),
    items: calendarItems,
  };
}


export function getMondayIso(dateStr = null) {
  const base =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? parseDate(dateStr)
      : (() => {
          const now = new Date();
          return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
        })();
  const dow = base.getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  base.setDate(base.getDate() + diffToMonday);
  return formatDate(base);
}

export function getWeeklyOverview({
  week_start = null,
  include_sunday = false,
  project_id = null,
  auto_span = true,
  max_span_days = DEFAULT_MAX_SPAN_DAYS,
} = {}) {
  const db = getDb();
  const mondayIso = getMondayIso(week_start);
  const saturdayIso = addDays(mondayIso, 5);
  const sundayIso = addDays(mondayIso, 6);
  const weekEnd = include_sunday ? sundayIso : saturdayIso;

  // Lookback buffer for global prev_work_date and cross-month spans
  const queryStart = addDays(mondayIso, -30);
  const queryEnd = addDays(sundayIso, 14);

  const globalDateRows = db
    .prepare(
      `SELECT DISTINCT work_date
       FROM work_items
       WHERE work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`
    )
    .all(addDays(queryStart, -30), queryEnd);
  const sortedAllWorkDates = globalDateRows.map((r) => r.work_date);

  const where = ['wi.work_date >= ?', 'wi.work_date <= ?'];
  const params = [queryStart, queryEnd];
  if (project_id) {
    where.push('wi.project_id = ?');
    params.push(Number(project_id));
  }

  const items = db
    .prepare(
      `SELECT
         wi.id, wi.project_id, wi.work_date, wi.started_date, wi.work_time,
         wi.source_type, wi.source_ref, wi.category_id, c.name AS category_name,
         c.name AS category, wi.title, wi.summary, wi.technical_detail,
         wi.status, wi.is_pinned, wi.created_at, wi.updated_at,
         p.name AS project_name, p.slug AS project_slug, p.color AS project_color
       FROM work_items wi
       JOIN categories c ON c.id = wi.category_id
       LEFT JOIN projects p ON p.id = wi.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY wi.work_date ASC, wi.is_pinned DESC, wi.id ASC`
    )
    .all(...params)
    .map((r) => ({ ...r, is_pinned: Boolean(r.is_pinned) }));

  const safeCap = Math.min(Math.max(1, Number(max_span_days) || DEFAULT_MAX_SPAN_DAYS), 30);

  // Build Mon..Sun buckets first so we can detect has_sunday_items accurately
  const fullDaysMap = new Map();
  for (let offset = 0; offset <= 6; offset += 1) {
    const iso = addDays(mondayIso, offset);
    fullDaysMap.set(iso, {
      date: iso,
      is_weekend: isWeekendIso(iso),
      exact_items: [],
      span_items: [],
    });
  }

  const weekItems = [];
  for (const item of items) {
    const span = resolveItemSpan(item, sortedAllWorkDates, {
      autoSpan: Boolean(auto_span),
      maxSpanDays: safeCap,
    });

    if (span.effective_end < mondayIso || span.effective_start > sundayIso) {
      continue;
    }

    const enriched = {
      ...item,
      effective_start: span.effective_start,
      effective_end: span.effective_end,
      span_mode: span.span_mode,
      working_days_count: span.working_days_count,
    };

    for (const dIso of span.span_dates) {
      const bucket = fullDaysMap.get(dIso);
      if (!bucket) continue;
      if (dIso === item.work_date) {
        bucket.exact_items.push(enriched);
      } else {
        bucket.span_items.push(enriched);
      }
    }

    // Include item in summary KPIs if its actual work_date falls within the displayed week [mondayIso..weekEnd]
    if (item.work_date >= mondayIso && item.work_date <= weekEnd) {
      weekItems.push(enriched);
    }
  }

  const sundayBucket = fullDaysMap.get(sundayIso);
  const hasSundayItems = Boolean(
    sundayBucket && (sundayBucket.exact_items.length > 0 || sundayBucket.span_items.length > 0)
  );

  const visibleDays = Array.from(fullDaysMap.values()).filter((d) => d.date <= weekEnd);

  // Compute KPIs & Project Breakdown from exact items within [mondayIso..weekEnd]
  const activeDatesSet = new Set();
  const projectMap = new Map();
  let gitCount = 0;
  let manualCount = 0;
  let pinnedCount = 0;
  let blockerCount = 0;

  for (const it of weekItems) {
    activeDatesSet.add(it.work_date);
    if (it.source_type === 'git') gitCount += 1;
    else manualCount += 1;
    if (it.is_pinned) pinnedCount += 1;
    if (it.status === 'blocked' || it.status === 'blocker') blockerCount += 1;

    const pKey = it.project_id ? String(it.project_id) : 'unassigned';
    const existing = projectMap.get(pKey) || {
      project_id: it.project_id || null,
      project_name: it.project_name || 'ไม่ระบุโปรเจกต์',
      project_color: it.project_color || '#64748B',
      count: 0,
    };
    existing.count += 1;
    projectMap.set(pKey, existing);
  }

  const totalItems = weekItems.length;
  const byProject = Array.from(projectMap.values())
    .sort((a, b) => b.count - a.count)
    .map((p) => ({
      ...p,
      pct: totalItems > 0 ? Math.round((p.count / totalItems) * 100) : 0,
    }));

  // Find matching weekly digest saved by the Saturday cronjob for this week
  let weeklyDigest = null;
  try {
    weeklyDigest =
      db
        .prepare(
          `SELECT id, digest_date, start_date, end_date, summary_text, item_count, model_used, created_at
           FROM weekly_digests
           WHERE (digest_date >= ? AND digest_date <= ?)
              OR (end_date >= ? AND end_date <= ?)
           ORDER BY id DESC
           LIMIT 1`
        )
        .get(mondayIso, sundayIso, mondayIso, sundayIso) || null;
  } catch {
    weeklyDigest = null;
  }

  // Find saved AI-polished weekly report if available
  let polishedReport = null;
  try {
    const pid = project_id ? Number(project_id) : 0;
    const incSun = include_sunday ? 1 : 0;
    const row = db
      .prepare(
        `SELECT * FROM weekly_polished_reports
         WHERE week_start = ? AND project_id = ? AND include_sunday = ?`
      )
      .get(mondayIso, pid, incSun);
    if (row) {
      polishedReport = {
        id: row.id,
        week_start: row.week_start,
        week_end: row.week_end,
        project_id: row.project_id === 0 ? null : row.project_id,
        include_sunday: Boolean(row.include_sunday),
        source_hash: row.source_hash,
        selected_ids: JSON.parse(row.selected_ids_json || '[]'),
        headline: row.headline || '',
        days: JSON.parse(row.days_json || '[]'),
        overall_note: row.overall_note || '',
        model_used: row.model_used || null,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    }
  } catch {
    polishedReport = null;
  }

  return {
    week_start: mondayIso,
    week_end: weekEnd,
    include_sunday: Boolean(include_sunday),
    has_sunday_items: hasSundayItems,
    auto_span: Boolean(auto_span),
    max_span_days: safeCap,
    kpis: {
      total_items: totalItems,
      active_days: activeDatesSet.size,
      project_count: byProject.length,
      git_count: gitCount,
      manual_count: manualCount,
      pinned_count: pinnedCount,
      blocker_count: blockerCount,
    },
    by_project: byProject,
    days: visibleDays,
    items: weekItems,
    weekly_digest: weeklyDigest,
    polished_report: polishedReport,
  };
}
