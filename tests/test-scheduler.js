#!/usr/bin/env node
/* tests/test-scheduler.js — Zero-dependency test suite for utils, scheduler, storage & seed.
 * Run: node tests/test-scheduler.js
 */
'use strict';

const assert = require('assert');
const utils = require('../js/utils.js');
const scheduler = require('../js/scheduler.js');
const storage = require('../js/storage.js');
const seed = require('../js/seed.js');
const tvuImport = require('../js/tvu-import.js');
require('../js/app.js');
require('../js/ui-register.js');
require('../js/ui-strategies.js');
require('../js/ui-timetable.js');
const ScheduleApp = globalThis.ScheduleApp;
const app = ScheduleApp.app;

let passed = 0;
const failed = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failed.push({ name: name, error: err });
  }
}

function eq(actual, expected, message) {
  assert.deepStrictEqual(actual, expected, message || 'giá trị không khớp');
}
function ok(value, message) {
  assert.ok(value, message || 'mong đợi giá trị truthy');
}
function includes(haystack, needle, message) {
  assert.ok(String(haystack).includes(needle), message || ('mong đợi chuỗi chứa "' + needle + '", nhận: ' + haystack));
  return true;
}

/* ==================================================================== */
/* Helpers                                                              */
/* ==================================================================== */

const RANGE_START = '2027-01-04'; // Monday
const RANGE_END = '2027-06-27';   // Sunday

function tl(overrides) {
  return Object.assign({
    id: 'tl-default',
    stage: 'theory',
    startDate: '2027-01-05',
    endDate: '2027-03-30',
    weekday: 2,
    session: 'morning',
    periodStart: 1,
    periodEnd: 4
  }, overrides || {});
}

function simpleTimeline(id, weekday, periodStart, periodEnd, session, stage, startDate, endDate) {
  return {
    id: id,
    stage: stage || 'theory',
    startDate: startDate || RANGE_START,
    endDate: endDate || RANGE_END,
    weekday: weekday,
    session: session || 'morning',
    periodStart: periodStart,
    periodEnd: periodEnd
  };
}

function makeGroup(id, name, gv, timelines) {
  const group = { id: id, name: name, timelines: timelines || [] };
  if (gv) group.gv = gv;
  return group;
}

function makeClass(id, subjectId, theory, groups, overrides) {
  return Object.assign({
    id: id,
    subjectId: subjectId,
    lecturer: 'GV ' + id,
    group: '01',
    className: 'LOP-' + id,
    theoryTimelines: theory || [],
    practiceGroups: groups || []
  }, overrides || {});
}

function selection(cls, groupId) {
  return { classSection: cls, practiceGroupId: groupId || null };
}

/** Theory-only class with one timeline (no practice groups). */
function simpleClass(id, subjectId, weekday, periodStart, periodEnd, overrides) {
  const o = overrides || {};
  return makeClass(id, subjectId, [
    simpleTimeline(id + '-tl', weekday, periodStart, periodEnd, o.session || 'morning', o.stage || 'theory')
  ], o.groups || [], {
    lecturer: o.lecturer || ('GV ' + id)
  });
}

function bruteForceStrategyIds(subjectIds, allClasses) {
  const domains = subjectIds.map(function (sid) {
    const result = [];
    allClasses.forEach(function (cls) {
      if (cls.subjectId !== sid) return;
      scheduler.listClassSelections(cls).forEach(function (sel) { result.push(sel); });
    });
    return result;
  });
  const result = [];
  function rec(index, chosen) {
    if (index === domains.length) {
      result.push(chosen.map(function (sel) { return scheduler.selectionKeyOf(sel); }).sort().join('|'));
      return;
    }
    const options = domains[index];
    for (let i = 0; i < options.length; i += 1) {
      const sel = options[i];
      let compatible = true;
      for (let j = 0; j < chosen.length; j += 1) {
        if (scheduler.findSelectionConflicts(sel, [chosen[j]]).length > 0) {
          compatible = false;
          break;
        }
      }
      if (compatible) rec(index + 1, chosen.concat([sel]));
    }
  }
  rec(0, []);
  return result;
}

function getSeedClass(data, id) {
  return data.classes.find(function (c) { return c.id === id; });
}

function seedSelection(data, classId, groupId) {
  return selection(getSeedClass(data, classId), groupId);
}

function selectionKeys(selections) {
  return selections.map(function (s) { return scheduler.selectionKeyOf(s); });
}

/* ==================================================================== */
/* 1. Utils — constants, dates, labels, escaping                        */
/* ==================================================================== */

test('utils: period rules chung LT/TH đúng 1–5 / 1–5 / 6–10 / 6–10', function () {
  eq(utils.PERIOD_RULES.theory.morning, { min: 1, max: 5 });
  eq(utils.PERIOD_RULES.practice.morning, { min: 1, max: 5 });
  eq(utils.PERIOD_RULES.theory.afternoon, { min: 6, max: 10 });
  eq(utils.PERIOD_RULES.practice.afternoon, { min: 6, max: 10 });
  eq(utils.getPeriodsFor('theory', 'morning'), { min: 1, max: 5 });
  eq(utils.getPeriodsFor('practice', 'morning'), { min: 1, max: 5 });
  eq(utils.getPeriodsFor('theory', 'afternoon'), { min: 6, max: 10 });
  eq(utils.getPeriodsFor('practice', 'afternoon'), { min: 6, max: 10 });
  eq(utils.getPeriodsFor('nope', 'morning'), null);
});

test('utils: WEEKDAYS index theo JS weekday, WEEKDAY_ORDER Thứ 2 → CN', function () {
  eq(utils.WEEKDAYS.length, 7);
  eq(utils.WEEKDAYS[0].label, 'Chủ nhật');
  eq(utils.WEEKDAYS[1].label, 'Thứ 2');
  eq(utils.WEEKDAYS[2].label, 'Thứ 3');
  eq(utils.WEEKDAYS[6].label, 'Thứ 7');
  eq(utils.WEEKDAY_ORDER, [1, 2, 3, 4, 5, 6, 0]);
  eq(utils.getWeekdayLabel(0), 'Chủ nhật');
  eq(utils.getWeekdayLabel(1), 'Thứ 2');
  eq(utils.getWeekdayLabel(2, true), 'T3');
  eq(utils.getWeekdayLabel(0, true), 'CN');
  eq(utils.getWeekdayLabel(7), '');
  eq(utils.getWeekdayLabel('2'), 'Thứ 3');
  eq(utils.getSessionLabel('morning'), 'Sáng');
  eq(utils.getSessionLabel('afternoon'), 'Chiều');
  eq(utils.getStageLabel('theory'), 'Lý thuyết');
  eq(utils.getStageLabel('practice'), 'Thực hành');
});

test('utils: parseDateParts kiểm tra ngày thực (nhuận, tháng, định dạng)', function () {
  eq(utils.parseDateParts('2028-02-29'), { y: 2028, m: 2, d: 29 });
  eq(utils.parseDateParts('2027-02-29'), null);
  eq(utils.parseDateParts('2026-04-31'), null);
  eq(utils.parseDateParts('2026-13-01'), null);
  eq(utils.parseDateParts('2026-00-10'), null);
  eq(utils.parseDateParts('2026-1-5'), null);
  eq(utils.parseDateParts('2026-01-05T00:00:00'), null);
  eq(utils.parseDateParts('2026-01-05 '), null);
  eq(utils.parseDateParts(''), null);
  eq(utils.parseDateParts(null), null);
  eq(utils.isValidDateString('2026-12-31'), true);
  eq(utils.isValidDateString('2026-12-32'), false);
});

test('utils: dayOfWeek đúng cho các mốc đã biết (UTC, không lệch múi giờ)', function () {
  eq(utils.dayOfWeek('2026-12-22'), 2); // Thứ 3
  eq(utils.dayOfWeek('2026-12-23'), 3);
  eq(utils.dayOfWeek('2026-12-25'), 5);
  eq(utils.dayOfWeek('2026-12-27'), 0); // Chủ nhật
  eq(utils.dayOfWeek('2027-01-01'), 5); // Thứ 6
  eq(utils.dayOfWeek('2027-02-22'), 1); // Thứ 2
  eq(utils.dayOfWeek('2027-02-23'), 2);
  eq(utils.dayOfWeek('2027-04-02'), 5);
  eq(utils.dayOfWeek('2028-02-29'), 2); // Thứ 3 năm nhuận
  eq(utils.dayOfWeek('1970-01-01'), 4);
  eq(utils.dayOfWeek('2026-13-01'), null);
});

test('utils: toDayNumber/fromDayNumber roundtrip và mốc 1970-01-01', function () {
  eq(utils.toDayNumber('1970-01-01'), 0);
  eq(utils.fromDayNumber(0), '1970-01-01');
  const dates = ['2026-12-22', '2026-12-31', '2027-01-01', '2027-02-22', '2028-02-29', '2026-12-31'];
  dates.forEach(function (d) {
    eq(utils.fromDayNumber(utils.toDayNumber(d)), d);
  });
  eq(utils.toDayNumber('2026-12-31') + 1, utils.toDayNumber('2027-01-01'));
  eq(utils.toDayNumber('bad'), null);
  eq(utils.fromDayNumber(NaN), null);
  eq(utils.fromDayNumber('0'), null);
  eq(utils.dayOfWeekFromDayNumber(utils.toDayNumber('2026-12-22')), 2);
});

test('utils: addDays/diffDays/getWeekStart xử lý cuối tháng, năm nhuận, giao thừa', function () {
  eq(utils.addDays('2026-12-31', 1), '2027-01-01');
  eq(utils.addDays('2026-12-22', 0), '2026-12-22');
  eq(utils.addDays('2026-03-01', -1), '2026-02-28');
  eq(utils.addDays('2028-03-01', -1), '2028-02-29');
  eq(utils.addDays('2027-01-01', -1), '2026-12-31');
  eq(utils.addDays('2026-12-31', 31), '2027-01-31');
  eq(utils.addDays('bad', 1), null);
  eq(utils.addDays('2026-12-31', 1.5), null);
  eq(utils.diffDays('2026-12-31', '2027-01-01'), 1);
  eq(utils.diffDays('2027-01-01', '2026-12-31'), -1);
  eq(utils.diffDays('bad', '2027-01-01'), null);
  eq(utils.getWeekStart('2026-12-21'), '2026-12-21'); // Thứ 2
  eq(utils.getWeekStart('2026-12-22'), '2026-12-21'); // Thứ 3
  eq(utils.getWeekStart('2026-12-27'), '2026-12-21'); // Chủ nhật
  eq(utils.getWeekStart('2027-01-01'), '2026-12-28'); // Thứ 6 → Thứ 2 tuần đó
  eq(utils.getWeekStart('2027-01-04'), '2027-01-04');
  eq(utils.getWeekStart('bad'), null);
});

test('utils: todayDateString dùng ngày local, không lệch UTC', function () {
  eq(utils.todayDateString(new Date(2026, 11, 22, 23, 59, 0)), '2026-12-22');
  eq(utils.todayDateString(new Date(2026, 0, 1, 0, 0, 0)), '2026-01-01');
  eq(utils.todayDateString(new Date(2028, 1, 29, 12, 0, 0)), '2028-02-29');
  eq(/^\d{4}-\d{2}-\d{2}$/.test(utils.todayDateString()), true);
});

test('utils: format ngày/thứ/khoảng ngày', function () {
  eq(utils.formatDateVN('2026-12-22'), '22/12/2026');
  eq(utils.formatDateVN('2027-02-23'), '23/02/2027');
  eq(utils.formatDateVN('2028-02-29'), '29/02/2028');
  eq(utils.formatDateVN('bad'), '');
  eq(utils.formatDateRangeShort('2026-12-22', '2027-02-22'), '22/12–22/02');
  eq(utils.formatDateRangeShort('2027-01-06', '2027-01-06'), '06/01');
  eq(utils.formatDateRangeFull('2026-12-22', '2027-02-22'), '22/12/2026 – 22/02/2027');
  eq(utils.formatDateRangeFull('2027-01-06', '2027-01-06'), '06/01/2027');
  eq(utils.formatDateRangeFull('bad', '2027-01-06'), '');
  eq(utils.getWeekdayLabel(1), 'Thứ 2');
  eq(utils.getWeekdayLabel(0), 'Chủ nhật');
});

test('utils: normalizeName / normalizeForSearch / escapeHtml', function () {
  eq(utils.normalizeName('  Tích Phân A1  '), utils.normalizeName('tích phân a1'));
  eq(utils.normalizeName('Tích Phân A1'), 'tích phân a1');
  eq(utils.normalizeForSearch('  Tích Phân A1  '), 'tich phan a1');
  eq(utils.normalizeForSearch('Đại số tuyến tính'), 'dai so tuyen tinh');
  eq(utils.normalizeForSearch('  Nguyễn   Văn A  '), 'nguyen van a');
  const escaped = utils.escapeHtml('<img src=x onerror="alert(1)">& \'x\' `y`');
  ok(escaped.indexOf('<') === -1, 'không còn dấu < thô');
  ok(escaped.indexOf('>') === -1, 'không còn dấu > thô');
  includes(escaped, '&lt;img');
  includes(escaped, '&quot;');
  includes(escaped, '&#39;');
  eq(utils.escapeHtml(null), '');
  eq(utils.escapeHtml(undefined), '');
  eq(utils.escapeHtml('a & b'), 'a &amp; b');
});

test('utils: uid duy nhất, đúng prefix; deepClone độc lập', function () {
  const a = utils.uid('cls');
  const b = utils.uid('cls');
  ok(a.indexOf('cls-') === 0);
  ok(b.indexOf('cls-') === 0);
  ok(a !== b, 'uid phải khác nhau');
  ok(utils.uid('').indexOf('id-') === 0);
  const original = { a: [1, 2], b: { c: 3 } };
  const clone = utils.deepClone(original);
  clone.a.push(9);
  clone.b.c = 99;
  eq(original.a, [1, 2]);
  eq(original.b.c, 3);
});

/* ==================================================================== */
/* 2. validateSubject / validateTimeline / validateClassInternal        */
/* ==================================================================== */

test('validateSubject: bắt buộc tên/id, trùng tên sau trim+lowercase, sửa cùng id', function () {
  const existing = [
    { id: 's1', code: 'M1', name: 'Tích phân A1' },
    { id: 's2', code: '', name: 'Đại số tuyến tính' }
  ];
  eq(scheduler.validateSubject({ id: 's3', code: 'M3', name: 'Vật lý' }, existing).valid, true);
  const dup = scheduler.validateSubject({ id: 's3', name: '  tích phân a1 ' }, existing);
  eq(dup.valid, false);
  ok(dup.errors.some(function (e) { return e.field === 'name'; }));
  eq(scheduler.validateSubject({ id: 's1', name: 'Tích phân A1' }, existing).valid, true, 'sửa cùng id không tự trùng');
  eq(scheduler.validateSubject({ id: 's3', name: '   ' }, existing).valid, false);
  eq(scheduler.validateSubject({ id: '', name: 'Môn mới' }, existing).valid, false);
  eq(scheduler.validateSubject({ id: 's3', name: 'Môn mới', code: 123 }, existing).valid, false);
  eq(scheduler.validateSubject(null, existing).valid, false);
});

test('validateTimeline: chấp nhận đúng khung tiết và thu hẹp', function () {
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 4 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 5 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'practice', session: 'morning', periodStart: 1, periodEnd: 5 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'afternoon', periodStart: 6, periodEnd: 9 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'afternoon', periodStart: 6, periodEnd: 10 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'practice', session: 'afternoon', periodStart: 6, periodEnd: 10 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 2 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'practice', session: 'morning', periodStart: 3, periodEnd: 4 })).valid, true);
  eq(scheduler.validateTimeline(tl({ stage: 'theory', session: 'afternoon', periodStart: 8, periodEnd: 9 })).valid, true);
});

test('validateTimeline: LT sáng tiết 5 và LT chiều tiết 10 pass như TH; vẫn chặn vượt khung', function () {
  const ltMorning5 = scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 5 }));
  eq(ltMorning5.valid, true);
  const thMorning5 = scheduler.validateTimeline(tl({ stage: 'practice', session: 'morning', periodStart: 1, periodEnd: 5 }));
  eq(thMorning5.valid, true);
  const ltAfternoon10 = scheduler.validateTimeline(tl({ stage: 'theory', session: 'afternoon', periodStart: 6, periodEnd: 10 }));
  eq(ltAfternoon10.valid, true);
  const thAfternoon10 = scheduler.validateTimeline(tl({ stage: 'practice', session: 'afternoon', periodStart: 6, periodEnd: 10 }));
  eq(thAfternoon10.valid, true);

  const ltMorning6 = scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 6 }));
  eq(ltMorning6.valid, false);
  ok(ltMorning6.errors.some(function (e) { return includes(e.message, 'Lý thuyết buổi sáng chỉ cho phép tiết 1–5.'); }));
  const thMorning6 = scheduler.validateTimeline(tl({ stage: 'practice', session: 'morning', periodStart: 1, periodEnd: 6 }));
  eq(thMorning6.valid, false);
  const ltAfternoon5 = scheduler.validateTimeline(tl({ stage: 'theory', session: 'afternoon', periodStart: 5, periodEnd: 10 }));
  eq(ltAfternoon5.valid, false);
  const thAfternoon11 = scheduler.validateTimeline(tl({ stage: 'practice', session: 'afternoon', periodStart: 6, periodEnd: 11 }));
  eq(thAfternoon11.valid, false);
  const reversed = scheduler.validateTimeline(tl({ stage: 'theory', session: 'morning', periodStart: 4, periodEnd: 2 }));
  eq(reversed.valid, false);
});

test('validateTimeline: reject startDate > endDate với thông báo rõ', function () {
  const res = scheduler.validateTimeline(tl({ startDate: '2027-02-23', endDate: '2027-02-04' }));
  eq(res.valid, false);
  const issue = res.errors.find(function (e) { return e.message === 'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.'; });
  ok(issue, 'phải có thông báo ngày ngược');
  eq(issue.field, 'endDate');
  eq(issue.timelineId, 'tl-default');
});

test('validateTimeline: reject ngày/giờ/thứ/buổi/tiết sai định dạng', function () {
  const cases = [
    tl({ startDate: '2027-02-30' }),
    tl({ endDate: '' }),
    tl({ weekday: 7 }),
    tl({ weekday: -1 }),
    tl({ weekday: '2' }),
    tl({ weekday: 2.5 }),
    tl({ session: 'evening' }),
    tl({ stage: 'lab' }),
    tl({ periodStart: '1' }),
    tl({ periodEnd: 4.5 }),
    tl({ periodStart: 4, periodEnd: 2 }),
    tl({ periodStart: 0, periodEnd: 4 }),
    tl({ id: '' })
  ];
  cases.forEach(function (entry, index) {
    eq(scheduler.validateTimeline(entry).valid, false, 'case #' + index + ' phải invalid');
  });
  const periodOrder = scheduler.validateTimeline(tl({ periodStart: 4, periodEnd: 2 }));
  ok(periodOrder.errors.some(function (e) { return e.message === 'Tiết bắt đầu phải nhỏ hơn hoặc bằng tiết kết thúc.'; }));
  const nonObject = scheduler.validateTimeline(null);
  eq(nonObject.valid, false);
  eq(nonObject.errors.length, 1);
});

test('validateTimeline: lỗi có metadata timelineId/timelineStage', function () {
  const res = scheduler.validateTimeline(tl({ id: 'x1', stage: 'practice', session: 'morning', periodStart: 1, periodEnd: 6 }));
  eq(res.valid, false);
  res.errors.forEach(function (e) {
    eq(e.timelineId, 'x1');
    eq(e.timelineStage, 'practice');
  });
});

test('validateClassInternal: lớp hợp lệ với 0, 1 hoặc nhiều tổ và gv tùy chọn', function () {
  const theoryOnly = makeClass('c0', 's1', [tl({ id: 't1', stage: 'theory' })], []);
  eq(scheduler.validateClassInternal(theoryOnly).valid, true);

  const oneGroup = makeClass('c1', 's1', [tl({ id: 't1', stage: 'theory' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice', weekday: 4, periodStart: 1, periodEnd: 5 })])
  ]);
  eq(scheduler.validateClassInternal(oneGroup).valid, true);

  const twoGroups = makeClass('c2', 's1', [tl({ id: 't1', stage: 'theory' })], [
    makeGroup('g1', 'Tổ 1', 'GV Tổ 1', [tl({ id: 'p1', stage: 'practice', weekday: 4, periodStart: 1, periodEnd: 5 })]),
    makeGroup('g2', 'Tổ 2', '', [tl({ id: 'p2', stage: 'practice', weekday: 5, periodStart: 6, periodEnd: 10, session: 'afternoon' })])
  ]);
  eq(scheduler.validateClassInternal(twoGroups).valid, true);
  eq(scheduler.validateClassInternal(twoGroups).errors, []);
  eq(scheduler.validateClassInternal(twoGroups).conflicts, []);

  const practiceOnly = makeClass('c3', 's1', [], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice', periodStart: 1, periodEnd: 5 })])
  ]);
  eq(scheduler.validateClassInternal(practiceOnly).valid, true);
});

test('validateClassInternal: lớp không lịch, thiếu trường bắt buộc, practiceGroups sai kiểu bị reject', function () {
  const empty = makeClass('c1', 's1', [], []);
  const emptyRes = scheduler.validateClassInternal(empty);
  eq(emptyRes.valid, false);
  ok(emptyRes.errors.some(function (e) { return e.message === 'Lớp học phải có ít nhất một khoảng lịch lý thuyết hoặc thực hành.'; }));

  const noLecturer = makeClass('c2', 's1', [tl({ id: 't1' })], [], { lecturer: '  ' });
  eq(scheduler.validateClassInternal(noLecturer).valid, false);
  ok(scheduler.validateClassInternal(noLecturer).errors.some(function (e) { return e.field === 'lecturer'; }));

  eq(scheduler.validateClassInternal(makeClass('c3', 's1', [tl({ id: 't1' })], [], { group: '' })).valid, false);
  eq(scheduler.validateClassInternal(makeClass('c4', 's1', [tl({ id: 't1' })], [], { className: '' })).valid, false);
  eq(scheduler.validateClassInternal(makeClass('c5', 's1', [tl({ id: 't1' })], [], { subjectId: '' })).valid, false);

  const missingGroups = makeClass('c6', 's1', [tl({ id: 't1' })], []);
  delete missingGroups.practiceGroups;
  const missingRes = scheduler.validateClassInternal(missingGroups);
  eq(missingRes.valid, false);
  ok(missingRes.errors.some(function (e) { return e.field === 'practiceGroups'; }));

  const badGroups = makeClass('c7', 's1', [tl({ id: 't1' })], 'not-array');
  eq(scheduler.validateClassInternal(badGroups).valid, false);

  const groupNoId = makeClass('c8', 's1', [tl({ id: 't1' })], [
    makeGroup('', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice' })])
  ]);
  const noIdRes = scheduler.validateClassInternal(groupNoId);
  eq(noIdRes.valid, false);
  ok(noIdRes.errors.some(function (e) { return includes(e.message, 'Mã tổ thực hành là bắt buộc'); }));

  const groupNoName = makeClass('c9', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', '  ', '', [tl({ id: 'p1', stage: 'practice' })])
  ]);
  ok(scheduler.validateClassInternal(groupNoName).errors.some(function (e) { return includes(e.message, 'Tên tổ thực hành là bắt buộc'); }));

  const groupNoTimelines = makeClass('c10', 's1', [tl({ id: 't1' })], [
    { id: 'g1', name: 'Tổ 1' }
  ]);
  eq(scheduler.validateClassInternal(groupNoTimelines).valid, false);
  ok(scheduler.validateClassInternal(groupNoTimelines).errors.some(function (e) { return includes(e.message, 'phải là mảng'); }));

  const badGv = makeClass('c11', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', 123, [tl({ id: 'p1', stage: 'practice' })])
  ]);
  ok(scheduler.validateClassInternal(badGv).errors.some(function (e) { return includes(e.message, 'Giảng viên tổ thực hành không hợp lệ'); }));
});

test('validateClassInternal: tự trùng LT–LT, trong cùng tổ, LT–tổ; bỏ qua Tổ 1 vs Tổ 2', function () {
  // LT: t1 + t2 trùng nhau (Thứ 3). Tổ 1: g1a + g1b trùng nhau (Thứ 5), và g1c trùng LT t1 (Thứ 3).
  // Tổ 2: g2a trùng cả t1 (Thứ 3) và trùng g1a (Thứ 5) — nhưng g1/g2 là lựa chọn thay thế nên bỏ qua.
  const cls = makeClass('self', 's1', [
    tl({ id: 't1', stage: 'theory', weekday: 2, session: 'morning', periodStart: 1, periodEnd: 4 }),
    tl({ id: 't2', stage: 'theory', weekday: 2, session: 'morning', periodStart: 3, periodEnd: 4 })
  ], [
    makeGroup('g1', 'Tổ 1', '', [
      tl({ id: 'g1a', stage: 'practice', weekday: 4, session: 'morning', periodStart: 1, periodEnd: 3 }),
      tl({ id: 'g1b', stage: 'practice', weekday: 4, session: 'morning', periodStart: 2, periodEnd: 3 }),
      tl({ id: 'g1c', stage: 'practice', weekday: 2, session: 'afternoon', periodStart: 6, periodEnd: 8 })
    ]),
    makeGroup('g2', 'Tổ 2', '', [
      tl({ id: 'g2a', stage: 'practice', weekday: 4, session: 'morning', periodStart: 1, periodEnd: 3 }),
      tl({ id: 'g2b', stage: 'practice', weekday: 2, session: 'morning', periodStart: 1, periodEnd: 3 })
    ])
  ]);
  const res = scheduler.validateClassInternal(cls);
  eq(res.valid, false);
  eq(res.errors, []);
  // LT–LT (t1×t2), in-group (g1a×g1b), LT×g2 (t1×g2b, t2×g2b) = 4; g1a×g2a ignored.
  const pairs = res.conflicts.map(function (c) { return c.a.id + '×' + c.b.id; }).sort();
  eq(pairs, ['g1a×g1b', 't1×g2b', 't1×t2', 't2×g2b'].sort());
  // No pair may connect a Tổ 1 timeline with a Tổ 2 timeline.
  res.conflicts.forEach(function (c) {
    ok(!(c.aGroupId && c.bGroupId && c.aGroupId !== c.bGroupId), 'không được so sánh hai tổ khác nhau');
  });
  const groupNames = res.conflicts.filter(function (c) { return c.bGroupId === 'g2'; })
    .map(function (c) { return c.bGroupName; });
  eq(groupNames, ['Tổ 2', 'Tổ 2']);
});

test('validateClassInternal: trùng id timeline/tổ, sai stage, metadata lỗi theo tổ', function () {
  const dupTimeline = makeClass('dupT', 's1', [tl({ id: 'same' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'same', stage: 'practice' })])
  ]);
  const dupTRes = scheduler.validateClassInternal(dupTimeline);
  eq(dupTRes.valid, false);
  ok(dupTRes.errors.some(function (e) { return e.field === 'timelines' && e.timelineId === 'same'; }));

  const dupGroup = makeClass('dupG', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice' })]),
    makeGroup('g1', 'Tổ 2', '', [tl({ id: 'p2', stage: 'practice' })])
  ]);
  const dupGRes = scheduler.validateClassInternal(dupGroup);
  eq(dupGRes.valid, false);
  ok(dupGRes.errors.some(function (e) { return includes(e.message, 'Mã tổ thực hành bị trùng'); }));

  const wrongStage = makeClass('wrong', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'theory', weekday: 4 })])
  ]);
  const wrongRes = scheduler.validateClassInternal(wrongStage);
  eq(wrongRes.valid, false);
  ok(wrongRes.errors.some(function (e) { return e.field === 'stage' && e.timelineId === 'p1'; }));

  const badTimeline = makeClass('badTl', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'bad', stage: 'practice', startDate: '2027-02-23', endDate: '2027-02-04' })])
  ]);
  const badRes = scheduler.validateClassInternal(badTimeline);
  ok(badRes.errors.some(function (e) {
    return e.timelineId === 'bad' && e.groupIndex === 0 && e.groupId === 'g1' && e.groupName === 'Tổ 1';
  }));
});

test('validateClassInternal: lỗi timeline có index và không mutate input', function () {
  const cls = makeClass('c1', 's1', [
    tl({ id: 'bad1', stage: 'theory', startDate: '2027-02-23', endDate: '2027-02-04' }),
    tl({ id: 'bad2', stage: 'theory', weekday: 9 })
  ], [], {});
  const snapshot = JSON.stringify(cls);
  const res = scheduler.validateClassInternal(cls);
  eq(res.valid, false);
  ok(res.errors.some(function (e) { return e.timelineId === 'bad1' && e.timelineIndex === 0; }));
  ok(res.errors.some(function (e) { return e.timelineId === 'bad2' && e.timelineIndex === 1; }));
  eq(JSON.stringify(cls), snapshot);

  const withGroup = makeClass('c2', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice', weekday: 9 })])
  ]);
  const groupSnapshot = JSON.stringify(withGroup);
  const groupRes = scheduler.validateClassInternal(withGroup);
  ok(groupRes.errors.some(function (e) { return e.timelineId === 'p1' && e.groupIndex === 0; }));
  eq(JSON.stringify(withGroup), groupSnapshot);
});

/* ==================================================================== */
/* 3. Selection helpers                                                 */
/* ==================================================================== */

test('selection: getSelectionTimelines ghép LT chung + đúng tổ; null chỉ có LT', function () {
  const cls = makeClass('c1', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice' })]),
    makeGroup('g2', 'Tổ 2', '', [tl({ id: 'p2', stage: 'practice', weekday: 4 })])
  ]);
  eq(scheduler.getSelectionTimelines(cls, null).map(function (t) { return t.id; }), ['t1']);
  eq(scheduler.getSelectionTimelines(cls, 'g1').map(function (t) { return t.id; }), ['t1', 'p1']);
  eq(scheduler.getSelectionTimelines(cls, 'g2').map(function (t) { return t.id; }), ['t1', 'p2']);
  eq(scheduler.getSelectionTimelines(cls, 'missing').map(function (t) { return t.id; }), ['t1']);
  eq(scheduler.getSelectionTimelines(null, 'g1'), []);
});

test('selection: listClassSelections 0/1/2 tổ; selectionKey', function () {
  const noGroup = makeClass('c0', 's1', [tl({ id: 't1' })], []);
  const selections0 = scheduler.listClassSelections(noGroup);
  eq(selections0.length, 1);
  eq(selections0[0].practiceGroupId, null);

  const oneGroup = makeClass('c1', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice' })])
  ]);
  eq(scheduler.listClassSelections(oneGroup).map(function (s) { return s.practiceGroupId; }), ['g1']);

  const twoGroups = makeClass('c2', 's1', [tl({ id: 't1' })], [
    makeGroup('g1', 'Tổ 1', '', [tl({ id: 'p1', stage: 'practice' })]),
    makeGroup('g2', 'Tổ 2', '', [tl({ id: 'p2', stage: 'practice' })])
  ]);
  eq(scheduler.listClassSelections(twoGroups).map(function (s) { return s.practiceGroupId; }), ['g1', 'g2']);

  eq(scheduler.selectionKey('c1', 'g1'), 'c1|g1');
  eq(scheduler.selectionKey('c1', null), 'c1|');
  eq(scheduler.selectionKeyOf(selection(oneGroup, 'g1')), 'c1|g1');
  eq(scheduler.selectionKeyOf(selection(noGroup, null)), 'c0|');
});

/* ==================================================================== */
/* 4. checkTimelineConflict                                             */
/* ==================================================================== */

test('checkTimelineConflict: trùng cùng thứ/tiết/ngày, đếm firstHit/lastHit/occurrenceCount', function () {
  const a = tl({ id: 'a', startDate: '2026-12-22', endDate: '2027-02-22', weekday: 2, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', startDate: '2026-12-22', endDate: '2027-02-22', weekday: 2, periodStart: 1, periodEnd: 4 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.weekday, 2);
  eq(c.weekdayLabel, 'Thứ 3');
  eq(c.session, 'morning');
  eq(c.sessionLabel, 'Sáng');
  eq(c.periodStart, 1);
  eq(c.periodEnd, 4);
  eq(c.overlapStart, '2026-12-22');
  eq(c.overlapEnd, '2027-02-22');
  eq(c.firstHit, '2026-12-22');
  eq(c.lastHit, '2027-02-16');
  eq(c.occurrenceCount, 9);
  eq(c.a, a);
  eq(c.b, b);
});

test('checkTimelineConflict: khác thứ → không trùng', function () {
  const a = tl({ id: 'a', weekday: 2, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', weekday: 3, periodStart: 1, periodEnd: 4 });
  eq(scheduler.checkTimelineConflict(a, b), null);
});

test('checkTimelineConflict: không trùng giả khi giao ngày không chứa thứ học', function () {
  const a = tl({ id: 'a', startDate: '2026-12-22', endDate: '2026-12-25', weekday: 2, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', startDate: '2026-12-23', endDate: '2027-01-05', weekday: 2, periodStart: 1, periodEnd: 4 });
  eq(scheduler.checkTimelineConflict(a, b), null, 'giao 23–25/12 không có Thứ 3');
});

test('checkTimelineConflict: giao đúng 1 ngày cuối/đầu rơi đúng thứ → count 1', function () {
  const a = tl({ id: 'a', startDate: '2026-12-22', endDate: '2026-12-29', weekday: 2, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', startDate: '2026-12-29', endDate: '2027-01-10', weekday: 2, periodStart: 1, periodEnd: 4 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.firstHit, '2026-12-29');
  eq(c.lastHit, '2026-12-29');
  eq(c.occurrenceCount, 1);
  eq(c.overlapStart, '2026-12-29');
  eq(c.overlapEnd, '2026-12-29');
});

test('checkTimelineConflict: khoảng ngày chỉ chạm nhau (end < start) → không trùng', function () {
  const a = tl({ id: 'a', startDate: '2026-12-22', endDate: '2026-12-29', weekday: 2 });
  const b = tl({ id: 'b', startDate: '2026-12-30', endDate: '2027-01-12', weekday: 2 });
  eq(scheduler.checkTimelineConflict(a, b), null);
});

test('checkTimelineConflict: trùng chéo Lý thuyết × Thực hành (cùng thứ/tiết/ngày)', function () {
  const a = tl({ id: 'a', stage: 'theory', weekday: 4, session: 'morning', periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', stage: 'practice', weekday: 4, session: 'morning', periodStart: 3, periodEnd: 5 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.periodStart, 3);
  eq(c.periodEnd, 4);
  eq(c.a.stage, 'theory');
  eq(c.b.stage, 'practice');

  const c2 = scheduler.checkTimelineConflict(b, a);
  ok(c2);
  eq(c2.a.stage, 'practice');
  eq(c2.b.stage, 'theory');
  eq(c2.periodStart, 3);
});

test('checkTimelineConflict: tiết 5 (sáng) và tiết 6 (chiều) không trùng cả LT lẫn TH', function () {
  const a = tl({ id: 'a', stage: 'practice', session: 'morning', periodStart: 1, periodEnd: 5, weekday: 2 });
  const b = tl({ id: 'b', stage: 'theory', session: 'afternoon', periodStart: 6, periodEnd: 9, weekday: 2 });
  eq(scheduler.checkTimelineConflict(a, b), null);
  const ltMorning5 = tl({ id: 'lt5', stage: 'theory', session: 'morning', periodStart: 1, periodEnd: 5, weekday: 3 });
  const ltAfternoon6 = tl({ id: 'lt6', stage: 'theory', session: 'afternoon', periodStart: 6, periodEnd: 10, weekday: 3 });
  eq(scheduler.checkTimelineConflict(ltMorning5, ltAfternoon6), null);
});

test('checkTimelineConflict: chỉ giao đúng 1 tiết biên (1–4 vs 4–5) vẫn trùng', function () {
  const a = tl({ id: 'a', session: 'morning', periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', stage: 'practice', session: 'morning', periodStart: 4, periodEnd: 5 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.periodStart, 4);
  eq(c.periodEnd, 4);
});

test('checkTimelineConflict: giao thừa 2026-12-31 → 2027-01-01 và năm nhuận', function () {
  const a = tl({ id: 'a', startDate: '2026-12-31', endDate: '2027-01-14', weekday: 4, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', startDate: '2027-01-01', endDate: '2027-01-07', weekday: 4, periodStart: 1, periodEnd: 4 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.overlapStart, '2027-01-01');
  eq(c.overlapEnd, '2027-01-07');
  eq(c.firstHit, '2027-01-07');
  eq(c.lastHit, '2027-01-07');
  eq(c.occurrenceCount, 1);

  const c1 = tl({ id: 'c1', startDate: '2026-12-30', endDate: '2027-01-01', weekday: 4, periodStart: 1, periodEnd: 4 });
  const c2 = tl({ id: 'c2', startDate: '2027-01-01', endDate: '2027-01-07', weekday: 4, periodStart: 1, periodEnd: 4 });
  eq(scheduler.checkTimelineConflict(c1, c2), null);

  const l1 = tl({ id: 'l1', startDate: '2028-02-22', endDate: '2028-03-07', weekday: 2, periodStart: 1, periodEnd: 4 });
  const l2 = tl({ id: 'l2', startDate: '2028-02-22', endDate: '2028-03-07', weekday: 2, periodStart: 1, periodEnd: 4 });
  const lc = scheduler.checkTimelineConflict(l1, l2);
  ok(lc);
  eq(lc.firstHit, '2028-02-22');
  eq(lc.lastHit, '2028-03-07');
  eq(lc.occurrenceCount, 3);
});

test('checkTimelineConflict: Chủ nhật (weekday 0) hoạt động đúng', function () {
  const a = tl({ id: 'a', startDate: '2026-12-27', endDate: '2027-01-10', weekday: 0, periodStart: 1, periodEnd: 4 });
  const b = tl({ id: 'b', startDate: '2026-12-27', endDate: '2027-01-10', weekday: 0, periodStart: 2, periodEnd: 4 });
  const c = scheduler.checkTimelineConflict(a, b);
  ok(c);
  eq(c.weekdayLabel, 'Chủ nhật');
  eq(c.firstHit, '2026-12-27');
  eq(c.lastHit, '2027-01-10');
  eq(c.occurrenceCount, 3);
});

test('checkTimelineConflict: input thiếu/sai trả null, không throw', function () {
  eq(scheduler.checkTimelineConflict(null, tl()), null);
  eq(scheduler.checkTimelineConflict(tl(), null), null);
  eq(scheduler.checkTimelineConflict(tl({ startDate: 'bad' }), tl()), null);
  eq(scheduler.checkTimelineConflict(tl({ weekday: 9 }), tl({ weekday: 9 })), null);
  eq(scheduler.checkTimelineConflict(tl({ periodStart: NaN }), tl()), null);
  eq(scheduler.checkTimelineConflict({}, {}), null);
});

/* ==================================================================== */
/* 5. Selection conflicts / registration conflicts / alternatives       */
/* ==================================================================== */

test('findSelectionConflicts: ghép LT chung + đúng tổ, không dùng tổ khác', function () {
  const a = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 4 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 5 })])
  ]);
  const b = makeClass('b', 's2', [tl({ id: 'b-lt', weekday: 3 })], [
    makeGroup('b-g1', 'Tổ 1', '', [tl({ id: 'b-p1', stage: 'practice', weekday: 4 })])
  ]);
  const a1 = selection(a, 'a-g1');
  const a2 = selection(a, 'a-g2');
  const b1 = selection(b, 'b-g1');
  eq(scheduler.findSelectionConflicts(a1, [b1]).map(function (c) { return c.candidateTimeline.id + '×' + c.existingTimeline.id; }), ['a-p1×b-p1']);
  eq(scheduler.findSelectionConflicts(a2, [b1]), []);
  eq(scheduler.findSelectionConflicts(selection(a, null), [b1]), []);
  const both = scheduler.findSelectionConflicts(a1, [b1]);
  eq(both.length, 1);
  eq(both[0].candidateGroupId, 'a-g1');
  eq(both[0].existingGroupId, 'b-g1');
  eq(both[0].candidateGroupName, 'Tổ 1');
  eq(both[0].existingGroupName, 'Tổ 1');
  eq(both[0].candidateClass, a);
  eq(both[0].existingClass, b);
});

test('findScheduleConflictsForCandidate: bỏ qua cùng lớp/cùng môn, báo tổ lớp khác', function () {
  const a = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 4 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 5 })])
  ]);
  const b = makeClass('b', 's2', [tl({ id: 'b-lt', weekday: 2 })], []);
  const a1 = selection(a, 'a-g1');
  const a2 = selection(a, 'a-g2');
  // Same class, different group is skipped.
  eq(scheduler.findScheduleConflictsForCandidate(a2, [a1]), []);
  // Another subject's theory overlaps a's theory → conflict regardless of group.
  eq(scheduler.findScheduleConflictsForCandidate(a1, [selection(b, null)]).length, 1);
  // Same class id (same subject) skipped even if group differs.
  eq(scheduler.findScheduleConflictsForCandidate(a1, [a1]), []);
  eq(scheduler.findScheduleConflictsForCandidate(null, [selection(b, null)]), []);
});

test('findScheduleConflictsForCandidate: đổi Tổ 1 → Tổ 2 cùng lớp không bị báo trùng với Tổ 1', function () {
  const a = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 4 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 5 })])
  ]);
  const b = makeClass('b', 's2', [tl({ id: 'b-lt', weekday: 6 })], []);
  const a1 = selection(a, 'a-g1');
  const a2 = selection(a, 'a-g2');
  eq(scheduler.findScheduleConflictsForCandidate(a2, [a1, selection(b, null)]), []);
  eq(scheduler.findScheduleConflictsForCandidate(a1, [a2, selection(b, null)]), []);
});

test('findAlternativeSelections: gợi ý Tổ 2 cùng lớp khi Tổ 1 trùng; loại candidate', function () {
  const a = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 4 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 5 })])
  ]);
  const b = makeClass('b', 's1', [tl({ id: 'b-lt', weekday: 6 })], []);
  const other = makeClass('x', 's2', [tl({ id: 'x-lt', weekday: 4 })], []);
  const a1 = selection(a, 'a-g1');
  const a2 = selection(a, 'a-g2');
  const alts = scheduler.findAlternativeSelections('s1', a1, [selection(other, null)], [a, b, other]);
  const keys = selectionKeys(alts);
  ok(keys.indexOf('a|a-g2') !== -1, 'phải gợi ý Tổ 2 cùng lớp');
  ok(keys.indexOf('a|a-g1') === -1, 'không gợi ý lại candidate');
  ok(keys.indexOf('a|') === -1, 'lớp có tổ không có lựa chọn tổ null');
  eq(keys.indexOf('a|a-g2') < keys.indexOf('b|'), true, 'giữ thứ tự lớp');
  alts.forEach(function (sel) { eq(sel.classSection.subjectId, 's1'); });

  // Registered exact selection of same subject is excluded, sibling group remains eligible.
  const alts2 = scheduler.findAlternativeSelections('s1', null, [a1], [a, b]);
  const keys2 = selectionKeys(alts2);
  ok(keys2.indexOf('a|a-g1') === -1, 'loại lựa chọn đang ĐK cùng môn');
  ok(keys2.indexOf('a|a-g2') !== -1, 'tổ khác cùng lớp vẫn là thay thế');
});

test('findAlternativeSelections: seed TP1 Tổ 1 trùng VL1 Tổ 2 → gợi ý TP1 Tổ 2', function () {
  const data = seed.createSeedData();
  const tp1g1 = seedSelection(data, 'cls-tp-01', 'cls-tp-01-g1');
  const vl1g2 = seedSelection(data, 'cls-vl-01', 'cls-vl-01-g2');
  eq(scheduler.findSelectionConflicts(tp1g1, [vl1g2]).length, 1);
  eq(scheduler.findSelectionConflicts(seedSelection(data, 'cls-tp-01', 'cls-tp-01-g2'), [vl1g2]).length, 0);
  const alts = scheduler.findAlternativeSelections('sub-tp', tp1g1, [vl1g2], data.classes);
  eq(selectionKeys(alts), ['cls-tp-01|cls-tp-01-g2', 'cls-tp-02|cls-tp-02-g1']);
});

/* ==================================================================== */
/* 6. findValidStrategies                                               */
/* ==================================================================== */

function tinySolverData() {
  return {
    subjectIds: ['s1', 's2'],
    allClasses: [
      simpleClass('a1', 's1', 2, 1, 4, { lecturer: 'GV A' }),
      simpleClass('a2', 's1', 3, 1, 4, { lecturer: 'GV B' }),
      simpleClass('b1', 's2', 2, 1, 4, { lecturer: 'GV C' }),
      simpleClass('b2', 's2', 4, 1, 4, { lecturer: 'GV D' })
    ]
  };
}

function nineComboData() {
  return [
    simpleClass('n1-a', 'n1', 1, 1, 4),
    simpleClass('n1-b', 'n1', 2, 1, 4),
    simpleClass('n1-c', 'n1', 3, 1, 4),
    simpleClass('n2-a', 'n2', 4, 1, 4),
    simpleClass('n2-b', 'n2', 5, 1, 4),
    simpleClass('n2-c', 'n2', 6, 1, 4)
  ];
}

test('findValidStrategies: tập nghiệm đúng cho dữ liệu nhỏ (3/4 tổ hợp)', function () {
  const data = tinySolverData();
  const result = scheduler.findValidStrategies({ subjectIds: data.subjectIds, allClasses: data.allClasses });
  eq(result.errors, []);
  eq(result.truncated, false);
  eq(result.stopReason, null);
  eq(result.subjectIds, ['s1', 's2']);
  const actual = result.strategies.map(function (s) { return s.classIds.join('|'); }).sort();
  const expected = ['a1|b2', 'a2|b1', 'a2|b2'];
  eq(actual, expected);
  result.strategies.forEach(function (s) {
    eq(s.subjectIds, ['s1', 's2']);
    eq(s.picks.length, 2);
    eq(s.classIds.length, 2);
    eq(s.classes.length, 2);
    eq(s.selections.length, 2);
    eq(s.practiceGroupIds, [null, null]);
    s.picks.forEach(function (p) { eq(p.practiceGroupId, null); });
    eq(s.id, s.picks.map(function (p) { return p.subjectId + ':' + p.classId + ':'; }).join('|'));
    for (let i = 0; i < s.selections.length; i += 1) {
      for (let j = i + 1; j < s.selections.length; j += 1) {
        eq(scheduler.findSelectionConflicts(s.selections[i], [s.selections[j]]), [], 'không được có cặp trùng');
      }
    }
  });
});

test('findValidStrategies: backtracking theo (lớp, tổ) — Tổ 1/Tổ 2 là lựa chọn riêng', function () {
  // s1 has one class with Tổ 1 (Thứ 3) and Tổ 2 (Thứ 4); theory Thứ 2.
  // s2 has one theory-only class on Thứ 3 → only s1 Tổ 2 is compatible.
  const s1Class = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 3 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 4 })])
  ]);
  const s2Class = makeClass('b', 's2', [tl({ id: 'b-lt', weekday: 3 })], []);
  const result = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: [s1Class, s2Class]
  });
  eq(result.errors, []);
  eq(result.strategies.length, 1);
  const strategy = result.strategies[0];
  eq(strategy.classIds, ['a', 'b']);
  eq(strategy.practiceGroupIds, ['a-g2', null]);
  eq(strategy.picks, [
    { subjectId: 's1', classId: 'a', practiceGroupId: 'a-g2' },
    { subjectId: 's2', classId: 'b', practiceGroupId: null }
  ]);
  eq(strategy.id, 's1:a:a-g2|s2:b:');
});

test('findValidStrategies: đối chiếu brute-force trên seed (4 môn)', function () {
  const data = seed.createSeedData();
  const subjectIds = data.subjects.map(function (s) { return s.id; });
  const result = scheduler.findValidStrategies({ subjectIds: subjectIds, allClasses: data.classes });
  eq(result.errors, []);
  eq(result.truncated, false);
  eq(result.stopReason, null);
  eq(result.strategies.length, 25);

  const actual = result.strategies.map(function (s) {
    return selectionKeys(s.selections).sort().join('|');
  }).sort();
  const expected = bruteForceStrategyIds(subjectIds, data.classes).sort();
  eq(actual, expected);
  eq(actual.length, 25);

  result.strategies.forEach(function (s) {
    eq(s.picks.length, 4);
    eq(s.selections.length, 4);
    s.picks.forEach(function (p) { ok('practiceGroupId' in p); });
    for (let i = 0; i < s.selections.length; i += 1) {
      for (let j = i + 1; j < s.selections.length; j += 1) {
        eq(scheduler.findSelectionConflicts(s.selections[i], [s.selections[j]]), []);
      }
    }
  });
});

test('findValidStrategies: mỗi chiến lược chọn đúng 1 tổ của lớp có nhiều tổ', function () {
  const data = seed.createSeedData();
  const subjectIds = data.subjects.map(function (s) { return s.id; });
  const result = scheduler.findValidStrategies({ subjectIds: subjectIds, allClasses: data.classes });
  result.strategies.forEach(function (s) {
    const groupsByClass = {};
    s.picks.forEach(function (p) {
      if (!p.practiceGroupId) return;
      if (!groupsByClass[p.classId]) groupsByClass[p.classId] = [];
      groupsByClass[p.classId].push(p.practiceGroupId);
    });
    Object.keys(groupsByClass).forEach(function (classId) {
      eq(groupsByClass[classId].length, 1, 'chỉ chọn 1 tổ cho lớp ' + classId);
    });
  });
});

test('findValidStrategies: vô nghiệm do xung đột → [] errors rỗng, truncated false', function () {
  const allClasses = [
    simpleClass('c1', 's3', 2, 1, 4),
    simpleClass('c2', 's3', 2, 1, 4),
    simpleClass('d1', 's4', 2, 1, 4),
    simpleClass('d2', 's4', 2, 1, 4)
  ];
  const result = scheduler.findValidStrategies({ subjectIds: ['s3', 's4'], allClasses: allClasses });
  eq(result.strategies, []);
  eq(result.errors, []);
  eq(result.truncated, false);
  eq(result.stopReason, null);
  eq(result.visitedNodes > 0, true);
});

test('findValidStrategies: maxResults cắt đúng, truncated=true khi còn thêm', function () {
  const data = nineComboData();
  const r2 = scheduler.findValidStrategies({ subjectIds: ['n1', 'n2'], allClasses: data, maxResults: 2 });
  eq(r2.strategies.length, 2);
  eq(r2.truncated, true);
  eq(r2.stopReason, 'maxResults');
  eq(r2.visitedNodes > 0, true);
  r2.strategies.forEach(function (s) { eq(s.classIds.length, 2); });

  const r1 = scheduler.findValidStrategies({ subjectIds: ['n1', 'n2'], allClasses: data, maxResults: 1 });
  eq(r1.strategies.length, 1);
  eq(r1.truncated, true);
  eq(r1.stopReason, 'maxResults');
});

test('findValidStrategies: đúng maxResults và hết nghiệm → truncated=false', function () {
  const data = nineComboData();
  const r9 = scheduler.findValidStrategies({ subjectIds: ['n1', 'n2'], allClasses: data, maxResults: 9 });
  eq(r9.strategies.length, 9);
  eq(r9.truncated, false);
  eq(r9.stopReason, null);
  eq(new Set(r9.strategies.map(function (s) { return s.id; })).size, 9);
});

test('findValidStrategies: ghim lớp/tổ cứng được tôn trọng', function () {
  const data = tinySolverData();
  const r = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|', s2: 'b2|' }
  });
  eq(r.strategies.length, 1);
  eq(r.strategies[0].classIds, ['a1', 'b2']);
  const r2 = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|' }
  });
  eq(r2.strategies.length, 1, 'a1 chỉ đi với b2');
  eq(r2.strategies[0].classIds, ['a1', 'b2']);
  const r3 = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|', s2: 'b1|' }
  });
  eq(r3.strategies, []);
  eq(r3.errors, []);
  eq(r3.truncated, false);
});

test('findValidStrategies: ghim theo tổ của lớp nhiều tổ', function () {
  const s1Class = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 3 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 4 })])
  ]);
  const s2Class = makeClass('b', 's2', [tl({ id: 'b-lt', weekday: 6 })], []);
  const pinned = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: [s1Class, s2Class],
    pinnedClassBySubject: { s1: 'a|a-g2' }
  });
  eq(pinned.errors, []);
  eq(pinned.strategies.length, 1);
  eq(pinned.strategies[0].practiceGroupIds[0], 'a-g2');

  const badGroup = scheduler.findValidStrategies({
    subjectIds: ['s1'],
    allClasses: [s1Class, s2Class],
    pinnedClassBySubject: { s1: 'a|missing' }
  });
  eq(badGroup.strategies, []);
  ok(badGroup.errors.length === 1);
  includes(badGroup.errors[0], 'Tổ thực hành');
});

test('findValidStrategies: ghim cho môn không chọn bị bỏ qua; ghim sai bị lỗi', function () {
  const data = tinySolverData();
  const ignored = scheduler.findValidStrategies({
    subjectIds: ['s2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|' }
  });
  eq(ignored.errors, []);
  eq(ignored.strategies.length, 2);
  ignored.strategies.forEach(function (s) { eq(s.subjectIds, ['s2']); });

  const missing = scheduler.findValidStrategies({
    subjectIds: ['s1'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'khong-ton-tai|' }
  });
  eq(missing.strategies, []);
  ok(missing.errors.length === 1);
  includes(missing.errors[0], 'khong-ton-tai');

  const wrongSubject = scheduler.findValidStrategies({
    subjectIds: ['s1'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'b1|' }
  });
  eq(wrongSubject.strategies, []);
  ok(wrongSubject.errors.length === 1);
  includes(wrongSubject.errors[0], 'không thuộc môn');
});

test('findValidStrategies: loại trừ giảng viên (case-insensitive, trim) và lớp', function () {
  const data = tinySolverData();
  const byLecturer = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    excludedLecturers: ['  gv a ']
  });
  eq(byLecturer.errors, []);
  eq(byLecturer.strategies.map(function (s) { return s.classIds.join('|'); }).sort(), ['a2|b1', 'a2|b2']);

  const byClass = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    excludedClassIds: ['b1']
  });
  eq(byClass.strategies.map(function (s) { return s.classIds.join('|'); }).sort(), ['a1|b2', 'a2|b2']);

  const both = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    excludedLecturers: ['GV A'],
    excludedClassIds: ['b2']
  });
  eq(both.strategies.length, 1);
  eq(both.strategies[0].classIds, ['a2', 'b1']);
  eq(both.errors.length, 0);
});

test('findValidStrategies: loại trừ lớp sẽ loại mọi tổ của lớp đó', function () {
  const s1Class = makeClass('a', 's1', [tl({ id: 'a-lt', weekday: 2 })], [
    makeGroup('a-g1', 'Tổ 1', '', [tl({ id: 'a-p1', stage: 'practice', weekday: 3 })]),
    makeGroup('a-g2', 'Tổ 2', '', [tl({ id: 'a-p2', stage: 'practice', weekday: 4 })])
  ]);
  const other = makeClass('b', 's1', [tl({ id: 'b-lt', weekday: 5 })], []);
  const r = scheduler.findValidStrategies({
    subjectIds: ['s1'],
    allClasses: [s1Class, other],
    excludedClassIds: ['a']
  });
  eq(r.strategies.length, 1);
  eq(r.strategies[0].classIds, ['b']);
});

test('findValidStrategies: ghim bị loại trừ → errors, không có nghiệm', function () {
  const data = tinySolverData();
  const r = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|' },
    excludedLecturers: ['GV A']
  });
  eq(r.strategies, []);
  ok(r.errors.length > 0);
  includes(r.errors.join(' '), 'bị loại trừ');

  const r2 = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    pinnedClassBySubject: { s1: 'a1|' },
    excludedClassIds: ['a1']
  });
  eq(r2.strategies, []);
  ok(r2.errors.length > 0);
});

test('findValidStrategies: môn không có lớp khả dụng → errors + [], không chọn môn → lỗi', function () {
  const r = scheduler.findValidStrategies({
    subjectIds: ['s1', 'khong-co-lop'],
    allClasses: tinySolverData().allClasses
  });
  eq(r.strategies, []);
  ok(r.errors.some(function (e) { return includes(e, 'khong-co-lop'); }));

  const empty = scheduler.findValidStrategies({ subjectIds: [], allClasses: [] });
  eq(empty.strategies, []);
  eq(empty.errors, ['Chưa chọn môn học nào.']);
  eq(empty.truncated, false);
  eq(empty.stopReason, null);
  eq(empty.visitedNodes, 0);
});

test('findValidStrategies: loại trừ hết lớp của một môn → errors', function () {
  const data = tinySolverData();
  const r = scheduler.findValidStrategies({
    subjectIds: ['s1', 's2'],
    allClasses: data.allClasses,
    excludedClassIds: ['a1', 'a2']
  });
  eq(r.strategies, []);
  ok(r.errors.some(function (e) { return includes(e, 's1'); }));
});

test('findValidStrategies: subjectIds trùng được dedupe, thứ tự giữ nguyên', function () {
  const data = tinySolverData();
  const r = scheduler.findValidStrategies({ subjectIds: ['s2', 's1', 's2', 's1'], allClasses: data.allClasses });
  eq(r.subjectIds, ['s2', 's1']);
  eq(r.errors, []);
  eq(r.strategies.length, 3);
  r.strategies.forEach(function (s) {
    eq(s.subjectIds, ['s2', 's1']);
    eq(s.picks.map(function (p) { return p.subjectId; }), ['s2', 's1']);
    eq(s.classIds[0].charAt(0), 'b');
    eq(s.classIds[1].charAt(0), 'a');
  });
});

test('findValidStrategies: maxVisitedNodes chặn an toàn, visitedNodes <= giới hạn', function () {
  const allClasses = [];
  for (let s = 0; s < 6; s += 1) {
    const weekday = s + 1;
    for (let k = 0; k < 4; k += 1) {
      allClasses.push(simpleClass('c' + s + '-' + k, 'sub' + s, weekday, 1, 4));
    }
  }
  const subjectIds = ['sub0', 'sub1', 'sub2', 'sub3', 'sub4', 'sub5'];
  const r = scheduler.findValidStrategies({
    subjectIds: subjectIds,
    allClasses: allClasses,
    maxVisitedNodes: 10
  });
  ok(r.visitedNodes <= 10, 'visitedNodes=' + r.visitedNodes);
  eq(r.truncated, true);
  eq(r.stopReason, 'maxVisitedNodes');
  ok(r.strategies.length <= 200);
  r.strategies.forEach(function (s) { eq(s.classIds.length, 6); });
});

test('findValidStrategies: dữ liệu lớn 6 môn × 4 lớp vẫn chạy nhanh và cap 200', function () {
  const allClasses = [];
  for (let s = 0; s < 6; s += 1) {
    const weekday = s + 1;
    for (let k = 0; k < 4; k += 1) {
      allClasses.push(simpleClass('c' + s + '-' + k, 'sub' + s, weekday, 1, 4));
    }
  }
  const subjectIds = ['sub0', 'sub1', 'sub2', 'sub3', 'sub4', 'sub5'];
  const r = scheduler.findValidStrategies({ subjectIds: subjectIds, allClasses: allClasses });
  eq(r.strategies.length, 200);
  eq(r.truncated, true);
  eq(r.stopReason, 'maxResults');
  ok(r.visitedNodes <= 100000);
  const ids = new Set(r.strategies.map(function (s) { return s.id; }));
  eq(ids.size, 200);
});

test('findValidStrategies: summary weekday/morning/afternoon chính xác', function () {
  const allClasses = [
    makeClass('m1', 'm', [
      simpleTimeline('m1-lt', 1, 1, 4, 'morning', 'theory'),
      simpleTimeline('m1-lt2', 2, 6, 9, 'afternoon', 'theory')
    ], [
      makeGroup('m1-g1', 'Tổ 1', '', [simpleTimeline('m1-th', 3, 6, 8, 'afternoon', 'practice')])
    ]),
    makeClass('n1', 'n', [
      simpleTimeline('n1-lt', 2, 6, 9, 'afternoon', 'theory')
    ], [])
  ];
  const r = scheduler.findValidStrategies({ subjectIds: ['m', 'n'], allClasses: allClasses });
  // m1 Tổ 1 overlaps n1 theory on weekday 2 afternoon; m n has no practice.
  // m1 theory weekday2 afternoon conflicts with n1 → no strategy with n1.
  eq(r.strategies.length, 0);
  const r2 = scheduler.findValidStrategies({
    subjectIds: ['m'],
    allClasses: allClasses.slice(0, 1)
  });
  eq(r2.strategies.length, 1);
  eq(r2.strategies[0].summary, { weekdayCount: 3, morningCount: 1, afternoonCount: 2 });
});

test('findValidStrategies: object rỗng/không hợp lệ trả lỗi, không throw', function () {
  const r = scheduler.findValidStrategies({});
  eq(r.strategies, []);
  eq(r.errors, ['Chưa chọn môn học nào.']);
  const r2 = scheduler.findValidStrategies({ subjectIds: ['s1'], allClasses: null });
  eq(r2.strategies, []);
  ok(r2.errors.length === 1);
  eq(scheduler.findValidStrategies(null).strategies, []);
});

/* ==================================================================== */
/* 7. Seed dataset                                                      */
/* ==================================================================== */

test('seed: 4 môn, 9 lớp, 2 registration object; mọi lớp hợp lệ và không tự trùng', function () {
  const data = seed.createSeedData();
  eq(data.subjects.length, 4);
  eq(data.classes.length, 9);
  eq(data.registrations, {
    'sub-tp': { classId: 'cls-tp-01', practiceGroupId: 'cls-tp-01-g1' },
    'sub-ds': { classId: 'cls-ds-02', practiceGroupId: 'cls-ds-02-g1' }
  });
  eq(new Set(data.subjects.map(function (s) { return s.id; })).size, 4);
  eq(new Set(data.classes.map(function (c) { return c.id; })).size, 9);
  data.subjects.forEach(function (s) { eq(typeof s.name, 'string'); ok(s.name.length > 0); });
  data.classes.forEach(function (c) {
    const res = scheduler.validateClassInternal(c);
    eq(res.valid, true, c.id + ' phải hợp lệ: ' + JSON.stringify(res.errors));
    eq(res.errors, []);
    eq(res.conflicts, []);
    ok(!Object.prototype.hasOwnProperty.call(c, 'labGroup'), 'không còn labGroup');
    ok(!Object.prototype.hasOwnProperty.call(c, 'practiceTimelines'), 'không còn practiceTimelines');
  });
  const bySubject = {};
  data.classes.forEach(function (c) { bySubject[c.subjectId] = (bySubject[c.subjectId] || 0) + 1; });
  Object.keys(bySubject).forEach(function (sid) {
    ok(bySubject[sid] >= 2 && bySubject[sid] <= 3, 'mỗi môn 2–3 lớp');
  });
});

test('seed: createSeedData trả bản mới độc lập mỗi lần gọi', function () {
  const a = seed.createSeedData();
  const b = seed.createSeedData();
  ok(a !== b);
  a.subjects[0].name = 'Đã sửa';
  a.classes[0].theoryTimelines[0].weekday = 5;
  a.classes[0].practiceGroups[0].timelines[0].weekday = 6;
  a.registrations['sub-tp'].classId = 'changed';
  eq(b.subjects[0].name, 'Tích phân A1');
  eq(b.classes[0].theoryTimelines[0].weekday, 2);
  eq(b.classes[0].practiceGroups[0].timelines[0].weekday, 4);
  eq(b.registrations['sub-tp'].classId, 'cls-tp-01');
  eq(seed.createSeedData().subjects[0].name, 'Tích phân A1');
});

test('seed: có lớp 0, 1 và nhiều tổ; tổ có tên/gv; LT dùng chung', function () {
  const data = seed.createSeedData();
  const groupsOf = function (id) { return getSeedClass(data, id).practiceGroups; };
  eq(groupsOf('cls-xs-02').length, 0, 'lớp 0 tổ');
  eq(groupsOf('cls-tp-02').length, 1, 'lớp 1 tổ');
  eq(groupsOf('cls-tp-01').length, 2, 'lớp nhiều tổ');
  ok(getSeedClass(data, 'cls-tp-01').theoryTimelines.length === 2);
  eq(getSeedClass(data, 'cls-tp-01').practiceGroups[0].name, 'Tổ 1');
  eq(getSeedClass(data, 'cls-tp-01').practiceGroups[1].name, 'Tổ 2');
  eq(getSeedClass(data, 'cls-tp-01').practiceGroups[0].gv, 'Nguyễn Văn A');
  ok(typeof groupsOf('cls-tp-01')[0].timelines[0].id === 'string');
  eq(new Set(data.classes.map(function (c) { return c.id; })).size, 9);
});

test('seed: các cặp trùng/không trùng đặc trưng theo tổ', function () {
  const data = seed.createSeedData();
  const tp1g1 = seedSelection(data, 'cls-tp-01', 'cls-tp-01-g1');
  const tp1g2 = seedSelection(data, 'cls-tp-01', 'cls-tp-01-g2');
  const ds1g1 = seedSelection(data, 'cls-ds-01', 'cls-ds-01-g1');
  const vl1g2 = seedSelection(data, 'cls-vl-01', 'cls-vl-01-g2');

  const tp1Ds1 = scheduler.findSelectionConflicts(tp1g1, [ds1g1]);
  eq(tp1Ds1.length, 2);
  eq(tp1Ds1[0].candidateTimeline.id, 'cls-tp-01-lt1');
  eq(tp1Ds1[0].existingTimeline.id, 'cls-ds-01-lt1');
  eq(tp1Ds1[1].candidateTimeline.id, 'cls-tp-01-lt2');
  eq(tp1Ds1[1].existingTimeline.id, 'cls-ds-01-g1-tl1');

  eq(scheduler.findSelectionConflicts(tp1g1, [vl1g2]).length, 1);
  eq(scheduler.findSelectionConflicts(tp1g2, [vl1g2]), []);
  eq(scheduler.findSelectionConflicts(seedSelection(data, 'cls-tp-02', 'cls-tp-02-g1'),
    [seedSelection(data, 'cls-ds-02', 'cls-ds-02-g1')]).length, 1);
  eq(scheduler.findSelectionConflicts(seedSelection(data, 'cls-xs-02', null),
    [seedSelection(data, 'cls-ds-03', 'cls-ds-03-g1')]).length, 1);
  eq(scheduler.findSelectionConflicts(seedSelection(data, 'cls-vl-01', 'cls-vl-01-g1'),
    [seedSelection(data, 'cls-xs-01', 'cls-xs-01-g1')]), []);
});

test('seed: 2 lớp đăng ký mẫu không trùng nhau; validateState chấp nhận seed', function () {
  const data = seed.createSeedData();
  const tp1 = seedSelection(data, 'cls-tp-01', 'cls-tp-01-g1');
  const ds2 = seedSelection(data, 'cls-ds-02', 'cls-ds-02-g1');
  eq(scheduler.findSelectionConflicts(tp1, [ds2]), []);
  const check = storage.validateState(data);
  eq(check.ok, true);
  eq(check.errors, []);
  eq(storage.validateState(JSON.parse(storage.exportJSON(data))).ok, true);
});

/* ==================================================================== */
/* 8. Storage — validation, import/export, localStorage                 */
/* ==================================================================== */

test('storage: validateState chuẩn hóa seed và không mutate input', function () {
  const data = seed.createSeedData();
  const snapshot = JSON.stringify(data);
  const res = storage.validateState(data);
  eq(res.ok, true);
  eq(res.errors, []);
  eq(JSON.stringify(data), snapshot, 'không mutate input');
  eq(res.state.subjects, data.subjects);
  eq(res.state.classes, data.classes);
  eq(res.state.registrations, data.registrations);
  ok(res.state !== data);
  ok(res.state.subjects !== data.subjects);
});

test('storage: validateState chấp nhận raw state thiếu registrations, code/gv; chuẩn hóa string classId', function () {
  const raw = {
    subjects: [{ id: 's1', name: 'Môn 1' }],
    classes: [{
      id: 'c0', subjectId: 's1', lecturer: 'GV A', group: '01', className: 'L0',
      theoryTimelines: [{
        id: 't1', stage: 'theory', startDate: '2027-01-01', endDate: '2027-02-01',
        weekday: 5, session: 'morning', periodStart: 1, periodEnd: 4
      }],
      practiceGroups: []
    }, {
      id: 'c1', subjectId: 's1', lecturer: 'GV A', group: '02', className: 'L1',
      theoryTimelines: [{
        id: 't2', stage: 'theory', startDate: '2027-01-01', endDate: '2027-02-01',
        weekday: 6, session: 'morning', periodStart: 1, periodEnd: 4
      }],
      practiceGroups: [{
        id: 'g1', name: 'Tổ 1',
        timelines: [{
          id: 'p1', stage: 'practice', startDate: '2027-01-01', endDate: '2027-02-01',
          weekday: 4, session: 'morning', periodStart: 1, periodEnd: 4
        }]
      }]
    }]
  };
  const res = storage.validateState(raw);
  eq(res.ok, true);
  eq(res.state.subjects[0].code, '');
  eq(res.state.classes[0].practiceGroups, []);
  eq(res.state.classes[1].practiceGroups[0].name, 'Tổ 1');
  eq(Object.prototype.hasOwnProperty.call(res.state.classes[1].practiceGroups[0], 'gv'), false);
  eq(res.state.registrations, {});

  const rawReg = {
    subjects: [{ id: 's1', name: 'Môn 1' }],
    classes: [{
      id: 'c1', subjectId: 's1', lecturer: 'GV A', group: '01', className: 'L1',
      theoryTimelines: [{
        id: 't1', stage: 'theory', startDate: '2027-01-01', endDate: '2027-02-01',
        weekday: 5, session: 'morning', periodStart: 1, periodEnd: 4
      }],
      practiceGroups: []
    }],
    registrations: { s1: 'c1' }
  };
  const regRes = storage.validateState(rawReg);
  eq(regRes.ok, true);
  eq(regRes.state.registrations.s1, { classId: 'c1', practiceGroupId: null });
});

test('storage: validateState chấp nhận lớp có timeline tự trùng nội bộ (đã cho phép lưu)', function () {
  const data = seed.createSeedData();
  const tp1 = data.classes.find(function (c) { return c.id === 'cls-tp-01'; });
  tp1.practiceGroups[0].timelines.push({
    id: 'self-overlap', stage: 'practice', startDate: '2026-12-22', endDate: '2027-02-22',
    weekday: 2, session: 'morning', periodStart: 2, periodEnd: 4
  });
  data.registrations = {};
  const res = storage.validateState(data);
  eq(res.ok, true);
  eq(res.errors, []);
  const stored = res.state.classes.find(function (c) { return c.id === 'cls-tp-01'; });
  eq(stored.practiceGroups[0].timelines.length, 2);
});

test('storage: validateState từ chối dữ liệu hỏng với lỗi rõ ràng', function () {
  const data = seed.createSeedData();
  const cases = [];

  cases.push(['root array', [], /đối tượng JSON/]);
  cases.push(['schemaVersion 2', Object.assign({}, data, { schemaVersion: 2 }), /schemaVersion/]);
  cases.push(['app khác', Object.assign({}, data, { app: 'other-app' }), /không phải dữ liệu/]);
  cases.push(['subjects không phải mảng', { subjects: {}, classes: [] }, /"subjects"/]);
  cases.push(['classes không phải mảng', { subjects: [], classes: 'x' }, /"classes"/]);
  cases.push(['registrations sai kiểu', { subjects: [], classes: [], registrations: [] }, /"registrations"/]);

  const dupName = seed.createSeedData();
  dupName.subjects.push({ id: 'sub-dup', code: '', name: '  tích phân a1  ' });
  cases.push(['trùng tên môn', dupName, /bị trùng/]);

  const dupId = seed.createSeedData();
  dupId.subjects.push({ id: 'sub-tp', code: '', name: 'Môn khác' });
  cases.push(['trùng id môn', dupId, /bị trùng/]);

  const missingSubject = seed.createSeedData();
  missingSubject.classes[0].subjectId = 'sub-missing';
  cases.push(['lớp trỏ môn không tồn tại', missingSubject, /không tồn tại/]);

  const badDate = seed.createSeedData();
  badDate.classes[0].theoryTimelines[0].startDate = '2027-02-30';
  cases.push(['ngày sai', badDate, /Ngày bắt đầu không hợp lệ/]);

  const reversed = seed.createSeedData();
  reversed.classes[0].theoryTimelines[0].startDate = '2027-03-01';
  reversed.classes[0].theoryTimelines[0].endDate = '2027-02-01';
  cases.push(['ngày ngược', reversed, /Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc/]);

  const badPeriod = seed.createSeedData();
  badPeriod.classes[0].theoryTimelines[0].periodEnd = 6;
  cases.push(['vượt khung tiết', badPeriod, /Lý thuyết buổi sáng chỉ cho phép tiết 1–5/]);

  const emptyClass = seed.createSeedData();
  emptyClass.classes[0].theoryTimelines = [];
  emptyClass.classes[0].practiceGroups = [];
  cases.push(['lớp không có lịch', emptyClass, /ít nhất một khoảng lịch/]);

  const wrongStage = seed.createSeedData();
  wrongStage.classes[0].practiceGroups[0].timelines[0].stage = 'theory';
  cases.push(['stage sai mảng', wrongStage, /giai đoạn phải là "practice"/]);

  const missingGroups = seed.createSeedData();
  delete missingGroups.classes[0].practiceGroups;
  cases.push(['thiếu practiceGroups', missingGroups, /practiceGroups/]);

  const groupNoName = seed.createSeedData();
  groupNoName.classes[0].practiceGroups[0].name = '  ';
  cases.push(['tổ thiếu tên', groupNoName, /tên tổ thực hành là bắt buộc/]);

  const groupNoId = seed.createSeedData();
  groupNoId.classes[0].practiceGroups[0].id = '';
  cases.push(['tổ thiếu id', groupNoId, /thiếu "id" của tổ thực hành/]);

  const dupGroupId = seed.createSeedData();
  dupGroupId.classes[0].practiceGroups[1].id = dupGroupId.classes[0].practiceGroups[0].id;
  cases.push(['trùng id tổ', dupGroupId, /bị trùng trong lớp/]);

  const badGroupTimelines = seed.createSeedData();
  badGroupTimelines.classes[0].practiceGroups[0].timelines = 'x';
  cases.push(['timelines tổ không phải mảng', badGroupTimelines, /"timelines" phải là một mảng/]);

  const badRegSubject = seed.createSeedData();
  badRegSubject.registrations['sub-missing'] = { classId: 'cls-tp-01', practiceGroupId: 'cls-tp-01-g1' };
  cases.push(['registration môn không tồn tại', badRegSubject, /môn học không tồn tại/]);

  const badRegClass = seed.createSeedData();
  badRegClass.registrations['sub-tp'] = { classId: 'cls-khong-ton-tai', practiceGroupId: null };
  cases.push(['registration lớp không tồn tại', badRegClass, /không tồn tại/]);

  const badRegPair = seed.createSeedData();
  badRegPair.registrations['sub-tp'] = { classId: 'cls-ds-02', practiceGroupId: 'cls-ds-02-g1' };
  cases.push(['registration sai môn', badRegPair, /không thuộc môn/]);

  const missingGroupReg = seed.createSeedData();
  missingGroupReg.registrations['sub-tp'] = { classId: 'cls-tp-01', practiceGroupId: null };
  cases.push(['lớp có tổ nhưng registration null', missingGroupReg, /phải chọn một "practiceGroupId"/]);

  const badGroupReg = seed.createSeedData();
  badGroupReg.registrations['sub-tp'] = { classId: 'cls-tp-01', practiceGroupId: 'missing-group' };
  cases.push(['registration tổ không tồn tại', badGroupReg, /tổ thực hành "missing-group" không tồn tại/]);

  const extraGroupReg = seed.createSeedData();
  extraGroupReg.registrations['sub-xs'] = { classId: 'cls-xs-02', practiceGroupId: 'g1' };
  cases.push(['lớp không có tổ nhưng registration có tổ', extraGroupReg, /phải là null/]);

  cases.forEach(function (item) {
    const name = item[0];
    const input = item[1];
    const pattern = item[2];
    const res = storage.validateState(input);
    eq(res.ok, false, name + ' phải bị từ chối');
    ok(res.errors.length > 0, name + ' phải có errors');
    ok(res.errors.some(function (e) { return pattern.test(e); }), name + ' thiếu lỗi khớp ' + pattern + '; nhận: ' + JSON.stringify(res.errors));
  });
});

test('storage: exportJSON → parseImport roundtrip; BOM; JSON lỗi', function () {
  const data = seed.createSeedData();
  const exported = storage.exportJSON(data);
  const envelope = JSON.parse(exported);
  eq(envelope.app, 'dkhp-schedule');
  eq(envelope.schemaVersion, 1);
  eq(typeof envelope.savedAt, 'string');
  eq(envelope.subjects.length, 4);
  eq(envelope.classes.length, 9);
  eq(envelope.registrations, data.registrations);

  const imported = storage.parseImport(exported);
  eq(imported.ok, true);
  eq(imported.errors, []);
  eq(imported.state.subjects, data.subjects);
  eq(imported.state.classes, data.classes);
  eq(imported.state.registrations, data.registrations);

  const withBom = '\uFEFF' + exported;
  eq(storage.parseImport(withBom).ok, true);

  const badJson = storage.parseImport('{ not json');
  eq(badJson.ok, false);
  ok(badJson.errors.length > 0);
  eq(storage.parseImport('').ok, false);
  eq(storage.parseImport('[]').ok, false);
  eq(storage.parseImport(null).ok, false);
  eq(storage.parseImport('{"subjects":[],"classes":[]}').ok, true);
});

test('storage: localStorage save/load/clear roundtrip và dữ liệu hỏng không bị xóa', function () {
  const map = new Map();
  globalThis.localStorage = {
    getItem: function (k) { return map.has(k) ? map.get(k) : null; },
    setItem: function (k, v) { map.set(k, String(v)); },
    removeItem: function (k) { map.delete(k); }
  };
  try {
    const empty = storage.loadState();
    eq(empty.ok, true);
    eq(empty.empty, true);
    eq(empty.state, { subjects: [], classes: [], registrations: {} });

    const data = seed.createSeedData();
    const saved = storage.saveState(data);
    eq(saved.ok, true);
    ok(map.has(storage.STORAGE_KEY));
    const loaded = storage.loadState();
    eq(loaded.ok, true);
    eq(loaded.empty, false);
    eq(loaded.state.subjects.length, 4);
    eq(loaded.state.classes.length, 9);
    eq(loaded.state.registrations, data.registrations);

    map.set(storage.STORAGE_KEY, '{broken json');
    const corrupt = storage.loadState();
    eq(corrupt.ok, false);
    eq(corrupt.empty, true);
    eq(corrupt.state, { subjects: [], classes: [], registrations: {} });
    ok(corrupt.errors.length > 0);
    eq(map.get(storage.STORAGE_KEY), '{broken json', 'không tự xóa dữ liệu hỏng');

    map.set(storage.STORAGE_KEY, JSON.stringify({ schemaVersion: 99, subjects: [], classes: [] }));
    eq(storage.loadState().ok, false);

    map.set(storage.STORAGE_KEY, JSON.stringify(data));
    eq(storage.clearState().ok, true);
    eq(map.has(storage.STORAGE_KEY), false);

    globalThis.localStorage.setItem = function () { throw new Error('QuotaExceeded'); };
    const failSave = storage.saveState(data);
    eq(failSave.ok, false);
    ok(failSave.errors.length === 1);
    includes(failSave.errors[0], 'QuotaExceeded');
  } finally {
    delete globalThis.localStorage;
  }
});

﻿test('storage: không có localStorage → load rỗng, save báo lỗi (không throw)', function () {
  delete globalThis.localStorage;
  const loaded = storage.loadState();
  eq(loaded.ok, true);
  eq(loaded.empty, true);
  eq(loaded.state, { subjects: [], classes: [], registrations: {} });
  const saved = storage.saveState(seed.createSeedData());
  eq(saved.ok, false);
  ok(saved.errors.length > 0);
  eq(storage.clearState().ok, true);
});

test('lớp chỉ LT: practiceGroups=[] hợp lệ; đăng ký, gợi ý, solver, TKB xử lý (classId, null) sạch', function () {
  const ltOnly = simpleClass('lt-only', 's1', 2, 1, 5, { lecturer: 'GV LT' });
  const altLt = simpleClass('alt-lt', 's1', 4, 1, 5, { lecturer: 'GV ALT' });
  const other = simpleClass('other', 's2', 2, 1, 4, { lecturer: 'GV KHAC' });
  eq(ltOnly.practiceGroups, []);
  eq(scheduler.validateClassInternal(ltOnly).valid, true);
  eq(scheduler.validateClassInternal(altLt).valid, true);

  const stored = storage.validateState({
    subjects: [{ id: 's1', name: 'Chỉ LT' }, { id: 's2', name: 'Môn khác' }],
    classes: [ltOnly, altLt, other],
    registrations: { s1: { classId: 'lt-only', practiceGroupId: null } }
  });
  eq(stored.ok, true);
  eq(stored.state.registrations.s1, { classId: 'lt-only', practiceGroupId: null });

  app.state.subjects = [{ id: 's1', name: 'Chỉ LT' }, { id: 's2', name: 'Môn khác' }];
  app.state.classes = [ltOnly, altLt, other];
  app.state.registrations = { s1: { classId: 'lt-only', practiceGroupId: null } };
  const registered = app.getRegisteredSelections();
  eq(registered.length, 1);
  eq(registered[0].classSection.id, 'lt-only');
  eq(registered[0].practiceGroupId, null);
  eq(scheduler.getSelectionTimelines(registered[0].classSection, registered[0].practiceGroupId).map(function (t) { return t.id; }),
    ['lt-only-tl']);
  eq(scheduler.getPracticeGroupName(ltOnly, null), '');

  const ltSelection = selection(ltOnly, null);
  const otherSelection = selection(other, null);
  const conflicts = scheduler.findScheduleConflictsForCandidate(ltSelection, [otherSelection]);
  eq(conflicts.length, 1);
  eq(conflicts[0].candidateGroupId, null);
  eq(conflicts[0].candidateGroupName, '');
  eq(conflicts[0].existingGroupName, '');

  const alternatives = scheduler.findAlternativeSelections('s1', ltSelection, [otherSelection], [ltOnly, altLt, other]);
  eq(selectionKeys(alternatives), ['alt-lt|']);
  eq(alternatives[0].practiceGroupId, null);

  const solverSingle = scheduler.findValidStrategies({ subjectIds: ['s1'], allClasses: [ltOnly, altLt] });
  eq(solverSingle.errors, []);
  eq(solverSingle.strategies.map(function (s) { return s.id; }).sort(), ['s1:alt-lt:', 's1:lt-only:']);
  solverSingle.strategies.forEach(function (s) {
    eq(s.practiceGroupIds, [null]);
    eq(s.picks[0].practiceGroupId, null);
    eq(s.selections[0].practiceGroupId, null);
  });

  const solverBoth = scheduler.findValidStrategies({ subjectIds: ['s1', 's2'], allClasses: [ltOnly, altLt, other] });
  eq(solverBoth.errors, []);
  eq(solverBoth.strategies.length, 1);
  eq(solverBoth.strategies[0].id, 's1:alt-lt:|s2:other:');
  eq(app.applyStrategy(solverBoth.strategies[0]).ok, true);
  eq(app.state.registrations, {
    s1: { classId: 'alt-lt', practiceGroupId: null },
    s2: { classId: 'other', practiceGroupId: null }
  });

  app.state.registrations = { s1: { classId: 'lt-only', practiceGroupId: null } };
  const registerRoot = { innerHTML: '' };
  ScheduleApp.ui.register.render(registerRoot, app);
  includes(registerRoot.innerHTML, 'LOP-lt-only');
  ok(registerRoot.innerHTML.indexOf('null') === -1, 'UI đăng ký không được hiện nhãn null');
  ok(registerRoot.innerHTML.indexOf('undefined') === -1, 'UI đăng ký không được hiện nhãn undefined');

  const strategyRoot = { innerHTML: '' };
  ScheduleApp.ui.strategies.render(strategyRoot, app);
  includes(strategyRoot.innerHTML, 'LOP-lt-only');
  ok(strategyRoot.innerHTML.indexOf('null') === -1, 'UI gợi ý chiến lược không được hiện nhãn null');
  ok(strategyRoot.innerHTML.indexOf('undefined') === -1, 'UI gợi ý chiến lược không được hiện nhãn undefined');

  const timetableRoot = { innerHTML: '' };
  ScheduleApp.ui.timetable.render(timetableRoot, app);
  includes(timetableRoot.innerHTML, 'LOP-lt-only');
  includes(timetableRoot.innerHTML, 'Lý thuyết');
  ok(timetableRoot.innerHTML.indexOf('null') === -1, 'TKB không được hiện nhãn null');
  ok(timetableRoot.innerHTML.indexOf('undefined') === -1, 'TKB không được hiện nhãn undefined');
});

test('tvu-import: cột to rỗng và không có dòng (TH) → practiceGroups=[]; có (TH) → tổ TH', function () {
  const T = '\t';
  const lt = 'Thứ 3,tiết 1->4,Ph A42.213,GV Nguyễn Bảo Ân,12/01/27 đến 26/01/27';
  const th = 'Thứ 2,tiết 1->5,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27 (TH)';
  const theoryOnlyRaw = ['220055', 'Vật lý đại cương', '01', '', '3', 'DA24TTA-VL1', '30', '10', ''].join(T) +
    '\n' + lt;
  const theoryOnly = tvuImport.buildDataset(tvuImport.extractRawTable(theoryOnlyRaw), {
    skipFullGroups: false,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(theoryOnly.stats.classes, 1);
  eq(theoryOnly.classes[0].practiceGroups, []);
  eq(theoryOnly.classes[0].theoryTimelines.length, 1);

  const withPracticeRaw = ['220055', 'Vật lý đại cương', '01', '', '3', 'DA24TTA-VL1', '30', '10', th].join(T) +
    '\n' + lt;
  const withPractice = tvuImport.buildDataset(tvuImport.extractRawTable(withPracticeRaw), {
    skipFullGroups: false,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(withPractice.stats.classes, 1);
  eq(withPractice.classes[0].practiceGroups.map(function (g) { return g.name; }), ['TH']);
  eq(withPractice.classes[0].practiceGroups[0].timelines[0].stage, 'practice');
});

/* ==================================================================== */
/* TVU Import (w-locdsnhomto) tests                                     */
/* ==================================================================== */

test('tvu-import: parse mẫu tkb (TH) có/không khoảng trắng, nhiều ngày và 1 ngày', function () {
  const a = tvuImport.parseTkbSegment('Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)');
  ok(a.ok);
  eq(a.timeline.stage, 'practice');
  eq(a.timeline.weekday, 1);
  eq(a.timeline.session, 'morning');
  eq(a.timeline.periodStart, 1);
  eq(a.timeline.periodEnd, 4);
  eq(a.timeline.startDate, '2027-03-22');
  eq(a.timeline.endDate, '2027-05-03');
  eq(a.timeline.room, 'D71.105');
  eq(a.timeline.gv, 'Phạm Minh Đương');

  const b = tvuImport.parseTkbSegment('Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,10/05/27 (TH)');
  ok(b.ok);
  eq(b.timeline.stage, 'practice');
  eq(b.timeline.startDate, '2027-05-10');
  eq(b.timeline.endDate, '2027-05-10');
  eq(b.timeline.room, 'D71.105');
  eq(b.timeline.gv, 'Phạm Minh Đương');

  const c = tvuImport.parseTkbSegment('Thứ 3,tiết 1->4,Ph D31.101,GV Phạm Minh Đương,12/01/27 đến 26/01/27');
  ok(c.ok);
  eq(c.timeline.stage, 'theory');
  eq(c.timeline.weekday, 2);
  eq(c.timeline.session, 'morning');
  eq(c.timeline.periodStart, 1);
  eq(c.timeline.periodEnd, 4);
  eq(c.timeline.startDate, '2027-01-12');
  eq(c.timeline.endDate, '2027-01-26');
  eq(c.timeline.room, 'D31.101');
  eq(c.timeline.gv, 'Phạm Minh Đương');
});

test('tvu-import: parseTkbText tách <hr>, Chủ nhật/CN, tiết đơn, ngày dd/mm/yyyy, lỗi parse', function () {
  const mixed = tvuImport.parseTkbText(
    'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)<hr />' +
    'Thứ 3,tiết 1->4,Ph D31.101,GV Phạm Minh Đương,12/01/27 đến 26/01/27'
  );
  eq(mixed.timelines.length, 2);
  eq(mixed.errors, []);
  eq(mixed.timelines[0].stage, 'practice');
  eq(mixed.timelines[1].stage, 'theory');

  const cn = tvuImport.parseTkbSegment('Chủ nhật,tiết 6,Ph A1,GV X,01/02/2028');
  ok(cn.ok);
  eq(cn.timeline.weekday, 0);
  eq(cn.timeline.session, 'afternoon');
  eq(cn.timeline.periodStart, 6);
  eq(cn.timeline.periodEnd, 6);
  eq(cn.timeline.startDate, '2028-02-01');
  eq(cn.timeline.endDate, '2028-02-01');

  const cnShort = tvuImport.parseTkbSegment('CN,tiết 6->9,GV Y,05/02/28 đến 19/02/28');
  ok(cnShort.ok);
  eq(cnShort.timeline.weekday, 0);
  eq(cnShort.timeline.periodStart, 6);
  eq(cnShort.timeline.periodEnd, 9);
  eq(cnShort.timeline.startDate, '2028-02-05');
  eq(cnShort.timeline.endDate, '2028-02-19');

  ok(!tvuImport.parseTkbSegment('Thứ 2,Ph X,GV Y,22/03/27').ok, 'thiếu tiết phải lỗi');
  ok(!tvuImport.parseTkbSegment('Thứ 2,tiết 1->4,Ph X,GV Y,32/13/27').ok, 'ngày sai phải lỗi');
  const withError = tvuImport.parseTkbText('Thứ 2,tiết 1->4,Ph X,GV Y,22/03/27<hr>Thứ 2 sai');
  eq(withError.timelines.length, 1);
  eq(withError.errors.length, 1);
  includes(withError.errors[0].segment, 'Thứ 2 sai');
});

test('tvu-import: map payload, bảng tên môn, gom lớp, Tổ 01/02, dedupe LT, metadata', function () {
  const lt = 'Thứ 3,tiết 1->4,Ph D31.101,GV Phạm Minh Đương,12/01/27 đến 26/01/27';
  const th1 = 'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)';
  const th2 = 'Thứ 2,tiết 1->4,Ph D71.105,GV Trần Văn Khác,10/05/27 (TH)';
  const payload = {
    data: {
      ds_mon: [
        { ma_mon: 'MATH101', ten_mon: 'Tích phân A1' }
      ],
      ds_nhom_to: [
        {
          id_to_hoc: 101, ma_mon: 'MATH101', nhom_to: '01', to: '01', lop: 'DA24TTA-TP1',
          sl_dk: 10, sl_cp: 20, sl_cl: 10, tkb: lt + '<hr>' + th1
        },
        {
          id_to_hoc: 102, ma_mon: 'MATH101', nhom_to: '01', to: '02', lop: 'DA24TTA-TP1',
          sl_dk: 5, sl_cp: 15, sl_cl: 15, tkb: lt + '<hr>' + th2
        }
      ]
    }
  };
  const result = tvuImport.createImport([payload], { skipFullGroups: false });
  ok(result.ok);
  eq(result.stats.pages, 1);
  eq(result.stats.rowsLoaded, 2);
  eq(result.stats.subjects, 1);
  eq(result.stats.classes, 1);
  eq(result.stats.practiceGroups, 2);
  eq(result.stats.theoryTimelines, 1);
  eq(result.stats.practiceTimelines, 2);

  const subject = result.subjects[0];
  eq(subject.code, 'MATH101');
  eq(subject.name, 'Tích phân A1');
  ok(subject.id.indexOf('tvu-sub-') === 0);

  const cls = result.classes[0];
  eq(cls.subjectId, subject.id);
  eq(cls.lecturer, 'Phạm Minh Đương');
  eq(cls.group, '01');
  eq(cls.className, 'DA24TTA-TP1');
  eq(cls.theoryTimelines.length, 1);
  eq(cls.theoryTimelines[0].weekday, 2);
  eq(cls.theoryTimelines[0].stage, 'theory');
  eq(cls.sl_dk, 15);
  eq(cls.sl_cp, 35);
  eq(cls.sl_cl, 25);
  eq(cls.practiceGroups.map(function (g) { return g.name; }), ['Tổ 01', 'Tổ 02']);

  const g1 = cls.practiceGroups[0];
  const g2 = cls.practiceGroups[1];
  eq(g1.room, 'D71.105');
  eq(g1.sl_cl, 10);
  eq(g1.sl_cp, 20);
  eq(g1.gv, undefined, 'GV tổ trùng GV lớp thì không lưu group.gv');
  eq(g2.gv, 'Trần Văn Khác');
  eq(g2.room, 'D71.105');
  eq(g2.sl_cl, 15);
  eq(g2.sl_cp, 15);
  eq(g2.timelines[0].stage, 'practice');

  const checked = storage.validateState(result);
  eq(checked.ok, true);
  eq(checked.state.classes[0].sl_cl, 25);
  eq(checked.state.classes[0].practiceGroups[1].sl_cl, 15);
  eq(checked.state.classes[0].practiceGroups[1].room, 'D71.105');
});

test('tvu-import: fallback tên môn ten_mon / ten_mon_eg / ma_mon', function () {
  const tkb = 'Thứ 2,tiết 1->2,Ph X,GV A,01/02/27';
  const payload = {
    data: [
      { id_to_hoc: 1, ma_mon: 'MATH101', nhom_to: '01', to: '', lop: 'L1', ten_mon: 'Giải tích', ten_mon_eg: 'Calculus', tkb: tkb },
      { id_to_hoc: 2, ma_mon: 'PHY101', nhom_to: '01', to: '', lop: 'L1', ten_mon: '', ten_mon_eg: 'Physics', tkb: tkb },
      { id_to_hoc: 3, ma_mon: 'CHE101', nhom_to: '01', to: '', lop: 'L1', tkb: tkb }
    ]
  };
  const result = tvuImport.createImport([payload], { skipFullGroups: false });
  ok(result.ok);
  const names = {};
  result.subjects.forEach(function (s) { names[s.code] = s.name; });
  eq(names.MATH101, 'Giải tích');
  eq(names.PHY101, 'Physics');
  eq(names.CHE101, 'CHE101');
});

test('tvu-import: dedupe id_to_hoc khi gộp nhiều trang', function () {
  const tkb = 'Thứ 2,tiết 1->2,Ph X,GV A,01/02/27';
  const practiceTkb = tkb + '<hr>' + 'Thứ 2,tiết 1->2,Ph X,GV A,01/02/27(TH)';
  const row1 = { id_to_hoc: 1, ma_mon: 'MATH101', nhom_to: '01', to: '01', lop: 'L1', sl_cl: 10, tkb: practiceTkb };
  const row2 = { id_to_hoc: 2, ma_mon: 'MATH101', nhom_to: '01', to: '02', lop: 'L1', sl_cl: 10, tkb: practiceTkb };
  const row3 = { id_to_hoc: 3, ma_mon: 'PHY101', nhom_to: '01', to: '', lop: 'L2', sl_cl: 10, tkb: tkb };
  const p1 = { data: [row1, row2] };
  const p2 = { data: [row1, row3] };
  const extracted = tvuImport.extractPages([p1, p2]);
  eq(extracted.pageCount, 2);
  eq(extracted.rows.map(function (r) { return r.id_to_hoc; }), ['1', '2', '3']);
  const dataset = tvuImport.buildDataset(extracted, { skipFullGroups: false });
  eq(dataset.stats.rowsLoaded, 3);
  eq(dataset.stats.classes, 2);
  eq(dataset.stats.practiceGroups, 2);
});

test('tvu-import: filter theo ma_mon/tên lớp (nhiều token OR) và skip sl_cl <= 0', function () {
  const tkb = 'Thứ 2,tiết 1->2,Ph X,GV A,01/02/27';
  const payload = {
    data: [
      { id_to_hoc: 1, ma_mon: 'MATH101', nhom_to: '01', to: '', lop: 'DA24TTA', sl_cl: 10, tkb: tkb },
      { id_to_hoc: 2, ma_mon: 'PHY101', nhom_to: '01', to: '', lop: 'DA24TTA', sl_cl: 0, tkb: tkb },
      { id_to_hoc: 3, ma_mon: 'CHE101', nhom_to: '02', to: '', lop: 'DA25TTA', sl_cl: 5, tkb: tkb }
    ]
  };
  const extracted = tvuImport.extractPages([payload]);

  const byClass = tvuImport.filterRows(extracted.rows, { filterText: 'DA24TTA', skipFullGroups: true });
  eq(byClass.rows.map(function (r) { return r.id_to_hoc; }), ['1']);
  eq(byClass.stats.skippedByFilter, 1);
  eq(byClass.stats.skippedFullGroups, 1);

  const byCodes = tvuImport.filterRows(extracted.rows, { filterText: 'MATH101, PHY101', skipFullGroups: false });
  eq(byCodes.rows.map(function (r) { return r.id_to_hoc; }), ['1', '2']);

  const dataset = tvuImport.buildDataset(extracted, { filterText: 'DA24TTA', skipFullGroups: true });
  eq(dataset.stats.rowsUsed, 1);
  eq(dataset.stats.classes, 1);
  eq(dataset.stats.subjects, 1);
  eq(dataset.stats.skippedFullGroups, 1);
});

test('tvu-import: merge state nhiều trang, giữ registrations và gộp subject theo code', function () {
  const lt = 'Thứ 3,tiết 1->4,Ph D31.101,GV Phạm Minh Đương,12/01/27 đến 26/01/27';
  const th1 = 'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)';
  const th2 = 'Thứ 2,tiết 1->4,Ph D71.105,GV Trần Văn Khác,10/05/27 (TH)';
  const p1 = {
    data: [{
      id_to_hoc: 1, ma_mon: 'MATH101', nhom_to: '01', to: '01', lop: 'DA24TTA-TP1',
      ten_mon: 'Tích phân A1', sl_cl: 10, tkb: lt + '<hr>' + th1
    }]
  };
  const p2 = {
    data: [{
      id_to_hoc: 2, ma_mon: 'MATH101', nhom_to: '01', to: '02', lop: 'DA24TTA-TP1',
      ten_mon: 'Tích phân A1', sl_cl: 15, tkb: lt + '<hr>' + th2
    }]
  };

  const first = tvuImport.createImport([p1], { skipFullGroups: false });
  const existing = {
    subjects: first.subjects,
    classes: first.classes,
    registrations: {
      'tvu-sub-MATH101': { classId: first.classes[0].id, practiceGroupId: first.classes[0].practiceGroups[0].id }
    }
  };
  const second = tvuImport.createImport([p2], { skipFullGroups: false });
  const merged = tvuImport.mergeState(existing, second);
  eq(merged.subjects.length, 1);
  eq(merged.classes.length, 1);
  eq(merged.classes[0].theoryTimelines.length, 1, 'LT trùng giữa 2 trang phải dedupe');
  eq(merged.classes[0].practiceGroups.map(function (g) { return g.name; }), ['Tổ 01', 'Tổ 02']);
  eq(merged.registrations, existing.registrations, 'phải giữ registrations hiện có');

  const customSubjectState = {
    subjects: [{ id: 's1', code: 'MATH101', name: 'Tên cũ' }],
    classes: [],
    registrations: {}
  };
  const mergedCustom = tvuImport.mergeState(customSubjectState, first);
  eq(mergedCustom.subjects.length, 1);
  eq(mergedCustom.subjects[0].id, 's1');
  eq(mergedCustom.subjects[0].name, 'Tích phân A1');
  eq(mergedCustom.classes[0].subjectId, 's1');
});

test('tvu-import: tkb lỗi parse được liệt kê kèm ngữ cảnh; lớp không có lịch bị bỏ', function () {
  const payload = {
    data: [
      {
        id_to_hoc: 'bad', ma_mon: 'MATH101', nhom_to: '01', to: '01', lop: 'L1',
        tkb: 'Thứ 2,tiết abc,Ph X,GV A,22/03/27'
      },
      {
        id_to_hoc: 'mixed', ma_mon: 'MATH101', nhom_to: '01', to: '02', lop: 'L1',
        tkb: 'Thứ 3,tiết 1->4,Ph X,GV A,12/01/27 đến 26/01/27<hr>Thứ 2 sai'
      }
    ]
  };
  const result = tvuImport.createImport([payload], { skipFullGroups: false });
  ok(result.ok);
  eq(result.stats.classes, 1, 'chỉ lớp mixed có timeline hợp lệ');
  ok(result.errors.length >= 2);
  ok(result.errors.some(function (e) {
    return e.id_to_hoc === 'bad' && e.ma_mon === 'MATH101' && e.segment && e.segment.indexOf('tiết abc') !== -1;
  }));
  ok(result.errors.some(function (e) {
    return e.id_to_hoc === 'mixed' && e.segment === 'Thứ 2 sai';
  }));
});

test('tvu-import: parse bảng thô 220055 — (TH) trước LT, ngày đơn, dedupe LT, sort', function () {
  const T = '\t';
  function raw(ma, ten, nhom, to, soTc, lop, slCp, slCl, tkb) {
    return [ma, ten, nhom, to, soTc, lop, slCp, slCl, tkb].join(T);
  }
  const lt1 = 'Thứ 3,tiết 1->4,Ph A42.213,GV Nguyễn Bảo Ân,12/01/27 đến 26/01/27';
  const lt2 = 'Thứ 5,tiết 6->8,Ph A42.213,GV Nguyễn Bảo Ân,20/04/27 đến 10/05/27';
  const th1 = 'Thứ 7,tiết 1->5,Ph C71.204,GV Nguyễn Bảo Ân,24/04/27 (TH)';
  const th2 = 'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)';
  const text = [
    raw('220055', 'Vật lý đại cương', '01', '01', '3', 'DA24TTA-VL1', '30', '10', th1),
    lt1,
    lt2,
    raw('220055', 'Vật lý đại cương', '01', '02', '3', 'DA24TTA-VL1', '30', '15', th2),
    lt1,
    lt2
  ].join('\r\n');

  const extracted = tvuImport.extractRawTable(text);
  eq(extracted.rows.length, 2);
  eq(extracted.errors, []);
  eq(extracted.rows[0].parseErrors, []);

  const dataset = tvuImport.buildDataset(extracted, {
    skipFullGroups: false,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(dataset.stats.subjects, 1);
  eq(dataset.stats.classes, 1);
  eq(dataset.stats.practiceGroups, 2);
  eq(dataset.stats.theoryTimelines, 2, 'LT lặp giữa Tổ 01/02 phải dedupe');
  eq(dataset.stats.practiceTimelines, 2);
  eq(dataset.stats.parseErrors, 0);

  const subject = dataset.subjects[0];
  eq(subject.code, '220055');
  eq(subject.name, 'Vật lý đại cương');
  eq(subject.so_tc, 3);

  const cls = dataset.classes[0];
  eq(cls.group, '01');
  eq(cls.className, 'DA24TTA-VL1');
  eq(cls.lecturer, 'Nguyễn Bảo Ân');
  eq(cls.theoryTimelines.map(function (t) { return t.startDate; }), ['2027-01-12', '2027-04-20']);
  eq(cls.theoryTimelines[0].stage, 'theory');
  eq(cls.practiceGroups.map(function (g) { return g.name; }), ['Tổ 01', 'Tổ 02']);

  const g1 = cls.practiceGroups[0];
  const g2 = cls.practiceGroups[1];
  eq(g1.timelines.length, 1);
  eq(g1.timelines[0].stage, 'practice');
  eq(g1.timelines[0].startDate, '2027-04-24');
  eq(g1.timelines[0].endDate, '2027-04-24');
  eq(g1.timelines[0].weekday, 6);
  eq(g1.timelines[0].session, 'morning');
  eq(g1.timelines[0].periodStart, 1);
  eq(g1.timelines[0].periodEnd, 5);
  eq(g1.room, 'C71.204');
  eq(g1.gv, undefined, 'GV tổ trùng GV lớp thì không lưu group.gv');
  eq(g1.sl_cl, 10);
  eq(g1.sl_cp, 30);

  eq(g2.timelines[0].weekday, 1);
  eq(g2.timelines[0].startDate, '2027-03-22');
  eq(g2.timelines[0].endDate, '2027-05-03');
  eq(g2.gv, 'Phạm Minh Đương');
  eq(g2.room, 'D71.105');
  eq(g2.sl_cl, 15);
  eq(g2.sl_cp, 30);

  eq(cls.sl_cl, 25);
  eq(cls.sl_cp, 60);

  const checked = storage.validateState(dataset);
  eq(checked.ok, true);
  eq(checked.state.subjects[0].so_tc, 3);
});

test('tvu-import: bảng thô skip sl_cl<=0 vẫn giữ LT nếu còn tổ khác; fallback 8 cột', function () {
  const T = '\t';
  function raw(ma, ten, nhom, to, soTc, lop, slCp, slCl, tkb) {
    return [ma, ten, nhom, to, soTc, lop, slCp, slCl, tkb].join(T);
  }
  const lt = 'Thứ 3,tiết 1->4,Ph A42.213,GV Nguyễn Bảo Ân,12/01/27 đến 26/01/27';
  const th = 'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)';

  const text = [
    raw('220055', 'Vật lý đại cương', '01', '01', '3', 'DA24TTA-VL1', '30', '0', th),
    lt,
    raw('220055', 'Vật lý đại cương', '01', '02', '3', 'DA24TTA-VL1', '30', '15', th),
    lt
  ].join('\n');
  const extracted = tvuImport.extractRawTable(text);
  const dataset = tvuImport.buildDataset(extracted, {
    skipFullGroups: true,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(dataset.stats.classes, 1);
  eq(dataset.stats.theoryTimelines, 1, 'LT dùng chung vẫn được giữ khi còn tổ khác còn chỗ');
  eq(dataset.stats.practiceGroups, 1);
  eq(dataset.stats.skippedFullGroups, 1);
  eq(dataset.classes[0].practiceGroups.map(function (g) { return g.name; }), ['Tổ 02']);

  const allFull = [
    raw('220055', 'Vật lý đại cương', '01', '01', '3', 'DA24TTA-VL1', '30', '0', th),
    lt
  ].join('\n');
  const allFullDataset = tvuImport.buildDataset(tvuImport.extractRawTable(allFull), {
    skipFullGroups: true,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(allFullDataset.stats.classes, 0, 'không còn tổ nào còn chỗ thì bỏ lớp');

  // Header 8 cột (thiếu cột "to") → to rỗng, tổ thực hành tên "TH".
  const eightColumns = ['220056', 'Môn 8 cột', '02', '2', 'DA24TTA-X1', '40', '20', th].join(T);
  const extracted8 = tvuImport.extractRawTable(eightColumns + '\n' + lt);
  eq(extracted8.rows.length, 1);
  eq(extracted8.rows[0].to, '');
  const dataset8 = tvuImport.buildDataset(extracted8, {
    skipFullGroups: false,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  eq(dataset8.stats.classes, 1);
  eq(dataset8.classes[0].group, '02');
  eq(dataset8.classes[0].practiceGroups[0].name, 'TH');
});

test('tvu-import: bảng thô gộp vào dữ liệu cũ theo tên môn trùng, không mất môn/lớp cũ', function () {
  const T = '\t';
  const lt = 'Thứ 3,tiết 1->4,Ph A42.213,GV Nguyễn Bảo Ân,12/01/27 đến 26/01/27';
  const th = 'Thứ 2,tiết 1->4,Ph D71.105,GV Phạm Minh Đương,22/03/27 đến 03/05/27(TH)';
  const raw = ['220055', 'Vật lý đại cương', '01', '01', '3', 'DA24TTA-VL1', '30', '10', th].join(T) +
    '\n' + lt;
  const dataset = tvuImport.buildDataset(tvuImport.extractRawTable(raw), {
    skipFullGroups: true,
    skipFullPracticeOnly: true,
    sortTimelines: true
  });
  const existing = seed.createSeedData();
  const merged = tvuImport.mergeState(existing, {
    subjects: dataset.subjects,
    classes: dataset.classes,
    registrations: {}
  });
  eq(merged.subjects.length, existing.subjects.length, 'không mất môn cũ');
  eq(merged.classes.length, existing.classes.length + 1, 'thêm lớp mới, giữ lớp cũ');
  const subject = merged.subjects.find(function (s) { return s.name === 'Vật lý đại cương'; });
  ok(subject);
  eq(subject.id, 'sub-vl');
  eq(subject.so_tc, 3);
  const importedClass = merged.classes.find(function (c) { return c.id === dataset.classes[0].id; });
  ok(importedClass);
  eq(importedClass.subjectId, 'sub-vl');
  eq(storage.validateState(merged).ok, true);
});

/* ==================================================================== */
/* Summary                                                              */
/* ==================================================================== */

const total = passed + failed.length;
console.log('');
console.log('============================================================');
console.log('  KẾT QUẢ TEST: ' + passed + '/' + total + ' pass, ' + failed.length + ' fail');
console.log('============================================================');
if (failed.length > 0) {
  failed.forEach(function (item, index) {
    console.error('\n[' + (index + 1) + '] FAIL: ' + item.name);
    console.error('    ' + (item.error && item.error.message ? item.error.message : item.error));
    if (item.error && item.error.stack) {
      const stackLines = item.error.stack.split('\n').slice(1, 4);
      stackLines.forEach(function (line) { console.error('    ' + line.trim()); });
    }
  });
  process.exitCode = 1;
} else {
  console.log('  Tất cả test đều PASS.');
}
