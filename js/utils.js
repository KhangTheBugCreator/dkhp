/* utils.js — Constants, UTC-safe date helpers, labels, escaping, IDs.
 * Owner: core-engine. Pure logic; runs in browser (ScheduleApp.utils) and Node.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};
  var DAY_MS = 86400000;

  var PERIOD_RULES = {
    theory: {
      morning: { min: 1, max: 5 },
      afternoon: { min: 6, max: 10 }
    },
    practice: {
      morning: { min: 1, max: 5 },
      afternoon: { min: 6, max: 10 }
    }
  };

  var STAGES = ['theory', 'practice'];
  var SESSIONS = ['morning', 'afternoon'];
  var STAGE_LABELS = { theory: 'Lý thuyết', practice: 'Thực hành' };
  var STAGE_SHORT_LABELS = { theory: 'LT', practice: 'TH' };
  var SESSION_LABELS = { morning: 'Sáng', afternoon: 'Chiều' };

  // Indexed by JS weekday value: 0 = Chủ nhật, 1 = Thứ 2, ..., 6 = Thứ 7.
  var WEEKDAYS = [
    { value: 0, label: 'Chủ nhật', short: 'CN' },
    { value: 1, label: 'Thứ 2', short: 'T2' },
    { value: 2, label: 'Thứ 3', short: 'T3' },
    { value: 3, label: 'Thứ 4', short: 'T4' },
    { value: 4, label: 'Thứ 5', short: 'T5' },
    { value: 5, label: 'Thứ 6', short: 'T6' },
    { value: 6, label: 'Thứ 7', short: 'T7' }
  ];
  var WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
  var SOLVER_DEFAULTS = { maxResults: 200, maxVisitedNodes: 100000 };

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function pad4(n) {
    var s = String(Math.abs(n));
    while (s.length < 4) s = '0' + s;
    return (n < 0 ? '-' : '') + s;
  }

  /* ----------------------------- Dates ------------------------------ */

  /**
   * Strictly parse 'YYYY-MM-DD'. Returns {y,m,d} or null.
   * Never delegates to Date parsing of strings (avoids timezone drift).
   */
  function parseDateParts(str) {
    if (typeof str !== 'string') return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!match) return null;
    var y = Number(match[1]);
    var m = Number(match[2]);
    var d = Number(match[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    var dt = new Date(0);
    dt.setUTCHours(0, 0, 0, 0);
    dt.setUTCFullYear(y, m - 1, d);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return { y: y, m: m, d: d };
  }

  function isValidDateString(str) {
    return parseDateParts(str) !== null;
  }

  function toDayNumber(dateStr) {
    var parts = parseDateParts(dateStr);
    if (!parts) return null;
    var dt = new Date(0);
    dt.setUTCHours(0, 0, 0, 0);
    dt.setUTCFullYear(parts.y, parts.m - 1, parts.d);
    return Math.round(dt.getTime() / DAY_MS);
  }

  function fromDayNumber(dayNumber) {
    if (typeof dayNumber !== 'number' || !isFinite(dayNumber)) return null;
    var dt = new Date(Math.round(dayNumber) * DAY_MS);
    if (isNaN(dt.getTime())) return null;
    return pad4(dt.getUTCFullYear()) + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function dayOfWeekFromDayNumber(dayNumber) {
    if (typeof dayNumber !== 'number' || !isFinite(dayNumber)) return null;
    // 1970-01-01 (day 0) was a Thursday (JS weekday 4).
    return (((Math.round(dayNumber) + 4) % 7) + 7) % 7;
  }

  function dayOfWeek(dateStr) {
    var day = toDayNumber(dateStr);
    if (day === null) return null;
    return dayOfWeekFromDayNumber(day);
  }

  function addDays(dateStr, days) {
    if (typeof days !== 'number' || !isFinite(days) || Math.floor(days) !== days) return null;
    var day = toDayNumber(dateStr);
    if (day === null) return null;
    return fromDayNumber(day + days);
  }

  function diffDays(fromDateStr, toDateStr) {
    var from = toDayNumber(fromDateStr);
    var to = toDayNumber(toDateStr);
    if (from === null || to === null) return null;
    return to - from;
  }

  function getWeekStart(dateStr) {
    var weekday = dayOfWeek(dateStr);
    if (weekday === null) return null;
    var offset = weekday === 0 ? -6 : 1 - weekday;
    return addDays(dateStr, offset);
  }

  /** Local calendar date of the user's machine: 'YYYY-MM-DD'. */
  function todayDateString(now) {
    var date = now instanceof Date ? now : new Date();
    if (isNaN(date.getTime())) date = new Date();
    return pad4(date.getFullYear()) + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function formatDateVN(dateStr) {
    var parts = parseDateParts(dateStr);
    if (!parts) return '';
    return pad2(parts.d) + '/' + pad2(parts.m) + '/' + pad4(parts.y);
  }

  function formatDateRangeFull(start, end) {
    if (!isValidDateString(start) || !isValidDateString(end)) return '';
    if (start === end) return formatDateVN(start);
    return formatDateVN(start) + ' – ' + formatDateVN(end);
  }

  function formatDateRangeShort(start, end) {
    var a = parseDateParts(start);
    var b = parseDateParts(end);
    if (!a || !b) return '';
    if (start === end) return pad2(a.d) + '/' + pad2(a.m);
    return pad2(a.d) + '/' + pad2(a.m) + '–' + pad2(b.d) + '/' + pad2(b.m);
  }

  /* ----------------------------- Labels ----------------------------- */

  function getWeekdayLabel(weekday, short) {
    var n = Number(weekday);
    if (!isFinite(n) || Math.floor(n) !== n || n < 0 || n > 6) return '';
    return short ? WEEKDAYS[n].short : WEEKDAYS[n].label;
  }

  function getSessionLabel(session) {
    return SESSION_LABELS[session] || '';
  }

  function getStageLabel(stage) {
    return STAGE_LABELS[stage] || '';
  }

  function getPeriodsFor(stage, session) {
    var stageRules = PERIOD_RULES[stage];
    if (!stageRules) return null;
    var range = stageRules[session];
    if (!range) return null;
    return { min: range.min, max: range.max };
  }

  /* --------------------------- Text helpers ------------------------- */

  function normalizeName(str) {
    return String(str == null ? '' : str).normalize('NFC').trim().toLowerCase();
  }

  function normalizeForSearch(str) {
    var s = String(str == null ? '' : str).normalize('NFC').toLowerCase();
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    s = s.replace(/đ/g, 'd');
    return s.replace(/\s+/g, ' ').trim();
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/`/g, '&#96;');
  }

  var uidCounter = 0;
  function uid(prefix) {
    var p = prefix === null || prefix === undefined || String(prefix).trim() === '' ? 'id' : String(prefix).trim();
    uidCounter += 1;
    return p + '-' + Date.now().toString(36) + '-' + uidCounter.toString(36) + '-' +
      Math.random().toString(36).slice(2, 8);
  }

  function deepClone(value) {
    if (value === null || value === undefined) return value;
    return JSON.parse(JSON.stringify(value));
  }

  var utils = {
    PERIOD_RULES: PERIOD_RULES,
    STAGES: STAGES,
    SESSIONS: SESSIONS,
    STAGE_LABELS: STAGE_LABELS,
    STAGE_SHORT_LABELS: STAGE_SHORT_LABELS,
    SESSION_LABELS: SESSION_LABELS,
    WEEKDAYS: WEEKDAYS,
    WEEKDAY_ORDER: WEEKDAY_ORDER,
    SOLVER_DEFAULTS: SOLVER_DEFAULTS,
    parseDateParts: parseDateParts,
    isValidDateString: isValidDateString,
    toDayNumber: toDayNumber,
    fromDayNumber: fromDayNumber,
    dayOfWeekFromDayNumber: dayOfWeekFromDayNumber,
    dayOfWeek: dayOfWeek,
    addDays: addDays,
    diffDays: diffDays,
    getWeekStart: getWeekStart,
    todayDateString: todayDateString,
    formatDateVN: formatDateVN,
    formatDateRangeFull: formatDateRangeFull,
    formatDateRangeShort: formatDateRangeShort,
    getWeekdayLabel: getWeekdayLabel,
    getSessionLabel: getSessionLabel,
    getStageLabel: getStageLabel,
    getPeriodsFor: getPeriodsFor,
    normalizeName: normalizeName,
    normalizeForSearch: normalizeForSearch,
    escapeHtml: escapeHtml,
    uid: uid,
    deepClone: deepClone
  };

  ScheduleApp.utils = utils;
  if (typeof module !== 'undefined' && module.exports) module.exports = utils;
}());
