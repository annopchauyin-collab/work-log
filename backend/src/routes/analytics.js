import {
  getAnalyticsOverview,
  getWeeklyOverview,
  getWorkCalendar,
} from '../services/analyticsService.js';

export async function analyticsRoutes(fastify) {
  fastify.get('/api/analytics/overview', async (request) => {
    const q = request.query || {};
    return getAnalyticsOverview({
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      project_id: q.project_id ? Number(q.project_id) : null,
      heatmap_days: q.heatmap_days ? Number(q.heatmap_days) : 180,
    });
  });

  fastify.get('/api/analytics/calendar', async (request) => {
    const q = request.query || {};
    const autoSpan = q.auto_span !== 'false' && q.auto_span !== '0';
    return getWorkCalendar({
      month: q.month || null,
      project_id: q.project_id ? Number(q.project_id) : null,
      auto_span: autoSpan,
      max_span_days: q.max_span_days ? Number(q.max_span_days) : 7,
    });
  });

  fastify.get('/api/analytics/weekly', async (request) => {
    const q = request.query || {};
    const autoSpan = q.auto_span !== 'false' && q.auto_span !== '0';
    const includeSunday = q.include_sunday === 'true' || q.include_sunday === '1';
    return getWeeklyOverview({
      week_start: q.week_start || null,
      include_sunday: includeSunday,
      project_id: q.project_id ? Number(q.project_id) : null,
      auto_span: autoSpan,
      max_span_days: q.max_span_days ? Number(q.max_span_days) : 7,
    });
  });
}
