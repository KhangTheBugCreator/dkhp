/* ui-timetable.js — Tab 4: weekly & overview timetable grid (7 days × 10 periods),
 * blue theory / red practice, stacked overview slots, details popup and print.
 * Owner: ui-strategies-timetable.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};
  var utils = ScheduleApp.utils;
  var scheduler = ScheduleApp.scheduler;
  var ui = ScheduleApp.ui = ScheduleApp.ui || {};

  var esc = utils.escapeHtml;
  var STAGE_SHORT = utils.STAGE_SHORT_LABELS;
  var ROW_H = 64; // Must match CSS --tt-row-h: 64px

  var viewMode = 'week'; // 'week' | 'overview'
  var weekStart = null;  // Monday of the viewed week (ISO)
  var lastRegistrationSignature = null;

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  function subjectName(app, subjectId) {
    var subject = app.getSubjectById(subjectId);
    return subject ? subject.name : '(Môn không xác định)';
  }

  function registrationSignature(registeredSelections) {
    return registeredSelections.map(function (s) {
      return scheduler.selectionKeyOf(s);
    }).sort().join('|');
  }

  function weekDayOffset(weekday) {
    return weekday === 0 ? 6 : weekday - 1;
  }

  function occurrenceInWeek(timeline, ws) {
    if (!timeline || !ws) return null;
    var weekday = Number(timeline.weekday);
    if (!isFinite(weekday) || Math.floor(weekday) !== weekday || weekday < 0 || weekday > 6) return null;
    var date = utils.addDays(ws, weekDayOffset(weekday));
    if (!date) return null;
    var d = utils.toDayNumber(date);
    var s = utils.toDayNumber(timeline.startDate);
    var e = utils.toDayNumber(timeline.endDate);
    if (d === null || s === null || e === null) return null;
    return (d >= s && d <= e) ? date : null;
  }

  function defaultWeekStart(registeredSelections, today) {
    var currentWeek = utils.getWeekStart(today) || today;
    var i;
    var j;
    // 1) If the current week has any session, open it.
    for (i = 0; i < registeredSelections.length; i += 1) {
      var selection = registeredSelections[i];
      var timelines = scheduler.getSelectionTimelines(selection.classSection, selection.practiceGroupId);
      for (j = 0; j < timelines.length; j += 1) {
        if (occurrenceInWeek(timelines[j], currentWeek)) return currentWeek;
      }
    }
    // 2) Otherwise open the week containing the earliest actual occurrence.
    var earliest = null;
    for (i = 0; i < registeredSelections.length; i += 1) {
      var sel = registeredSelections[i];
      var tls = scheduler.getSelectionTimelines(sel.classSection, sel.practiceGroupId);
      for (j = 0; j < tls.length; j += 1) {
        var t = tls[j];
        var weekday = Number(t.weekday);
        if (!isFinite(weekday) || Math.floor(weekday) !== weekday || weekday < 0 || weekday > 6) continue;
        var s = utils.toDayNumber(t.startDate);
        var e = utils.toDayNumber(t.endDate);
        if (s === null || e === null || s > e) continue;
        var delta = ((weekday - utils.dayOfWeekFromDayNumber(s)) + 7) % 7;
        var first = s + delta;
        if (first > e) continue;
        if (earliest === null || first < earliest) earliest = first;
      }
    }
    if (earliest !== null) {
      var firstDate = utils.fromDayNumber(earliest);
      var ws = firstDate ? utils.getWeekStart(firstDate) : null;
      if (ws) return ws;
    }
    return currentWeek;
  }

  function collectWeekItems(registeredSelections, ws) {
    var items = [];
    for (var i = 0; i < registeredSelections.length; i += 1) {
      var selection = registeredSelections[i];
      var cls = selection.classSection;
      var groupId = selection.practiceGroupId;
      var timelines = scheduler.getSelectionTimelines(cls, groupId);
      for (var j = 0; j < timelines.length; j += 1) {
        var tl = timelines[j];
        var occurrenceDate = occurrenceInWeek(tl, ws);
        if (occurrenceDate) {
          items.push({ cls: cls, groupId: groupId, groupName: scheduler.getPracticeGroupName(cls, groupId), tl: tl, occurrenceDate: occurrenceDate });
        }
      }
    }
    return items;
  }

  function collectOverviewItems(registeredSelections) {
    var items = [];
    for (var i = 0; i < registeredSelections.length; i += 1) {
      var selection = registeredSelections[i];
      var cls = selection.classSection;
      var groupId = selection.practiceGroupId;
      var timelines = scheduler.getSelectionTimelines(cls, groupId);
      for (var j = 0; j < timelines.length; j += 1) {
        items.push({
          cls: cls,
          groupId: groupId,
          groupName: scheduler.getPracticeGroupName(cls, groupId),
          tl: timelines[j],
          occurrenceDate: null
        });
      }
    }
    return items;
  }

  /**
   * Group items that share the exact same (weekday, periodStart, periodEnd) so
   * they stack vertically inside one cell. Partially overlapping groups are
   * placed in separate horizontal lanes so nothing is hidden.
   */
  function groupDayItems(items) {
    var groupsByKey = {};
    var groups = [];
    items.forEach(function (item) {
      var tl = item.tl;
      var key = tl.periodStart + '|' + tl.periodEnd;
      if (!groupsByKey[key]) {
        groupsByKey[key] = { periodStart: tl.periodStart, periodEnd: tl.periodEnd, items: [] };
        groups.push(groupsByKey[key]);
      }
      groupsByKey[key].items.push(item);
    });
    groups.sort(function (a, b) {
      return (a.periodStart - b.periodStart) || (a.periodEnd - b.periodEnd);
    });
    var lanes = [];
    groups.forEach(function (group) {
      var placed = false;
      for (var l = 0; l < lanes.length; l += 1) {
        var laneOk = lanes[l].every(function (other) {
          return group.periodStart > other.periodEnd || group.periodEnd < other.periodStart;
        });
        if (laneOk) {
          lanes[l].push(group);
          group.lane = l;
          placed = true;
          break;
        }
      }
      if (!placed) {
        group.lane = lanes.length;
        lanes.push([group]);
      }
    });
    return { groups: groups, laneCount: Math.max(1, lanes.length) };
  }

  function buildBlockTitle(app, item) {
    var cls = item.cls;
    var tl = item.tl;
    var subject = subjectName(app, cls.subjectId);
    var text = subject + ' — ' + utils.getStageLabel(tl.stage) + ' — ' + cls.className +
      ' — GV ' + cls.lecturer + ' — Nhóm ' + cls.group + (item.groupName ? ', ' + item.groupName : '') +
      ' — ' + utils.getWeekdayLabel(tl.weekday) + ', ' + utils.getSessionLabel(tl.session) +
      ', tiết ' + tl.periodStart + '–' + tl.periodEnd +
      ' — ' + utils.formatDateRangeFull(tl.startDate, tl.endDate);
    if (item.occurrenceDate) text += ' — Buổi học: ' + utils.formatDateVN(item.occurrenceDate);
    return text;
  }

  function renderBlock(app, item) {
    var cls = item.cls;
    var tl = item.tl;
    var stage = tl.stage === 'practice' ? 'practice' : 'theory';
    var compact = (Number(tl.periodEnd) - Number(tl.periodStart) + 1) <= 1;
    return '<button type="button" class="tt-block tt-block--' + stage + (compact ? ' tt-block--compact' : '') + '" data-tt-block' +
      ' data-class-id="' + esc(cls.id) + '" data-timeline-id="' + esc(tl.id) + '"' +
      ' data-practice-group-id="' + esc(item.groupId || '') + '"' +
      ' data-occurrence-date="' + esc(item.occurrenceDate || '') + '"' +
      ' title="' + esc(buildBlockTitle(app, item)) + '">' +
      '<span class="tt-block__top">' +
        '<span class="tt-block__stage">' + esc(STAGE_SHORT[stage]) + '</span>' +
        '<span class="tt-block__subject">' + esc(subjectName(app, cls.subjectId)) + '</span>' +
      '</span>' +
      '<span class="tt-block__meta">Nhóm ' + esc(cls.group) + (item.groupName ? ' · ' + esc(item.groupName) : '') + '</span>' +
      '<span class="tt-block__lecturer">GV ' + esc(cls.lecturer) + '</span>' +
      '<span class="tt-block__class">' + esc(cls.className) + '</span>' +
      '<span class="tt-block__dates">' + esc(utils.formatDateRangeShort(tl.startDate, tl.endDate)) + '</span>' +
      '</button>';
  }

  function renderDayColumn(app, day, items, weekMode, ws, today) {
    var grouped = groupDayItems(items);
    var slotsHtml = '';
    grouped.groups.forEach(function (group) {
      var top = (group.periodStart - 1) * ROW_H + 3;
      var height = (group.periodEnd - group.periodStart + 1) * ROW_H - 6;
      var left;
      var width;
      if (grouped.laneCount === 1) {
        left = '4px';
        width = 'calc(100% - 8px)';
      } else {
        left = 'calc(' + ((group.lane * 100) / grouped.laneCount) + '% + 3px)';
        width = 'calc(' + (100 / grouped.laneCount) + '% - 6px)';
      }
      var cards = group.items.map(function (item) { return renderBlock(app, item); }).join('');
      slotsHtml += '<div class="tt-slot" style="top:' + top + 'px;height:' + height + 'px;left:' + left + ';width:' + width + ';">' +
        '<div class="tt-slot__cards">' + cards + '</div>' +
        '</div>';
    });

    var bg = '';
    for (var p = 1; p <= 10; p += 1) {
      bg += '<div class="tt-period-slot ' + (p >= 6 ? 'tt-period-slot--afternoon' : 'tt-period-slot--morning') + '"></div>';
    }

    return '<div class="tt-day-col" data-weekday="' + day + '">' + bg +
      '<div class="tt-blocks-layer">' + slotsHtml + '</div>' +
      '</div>';
  }

  function renderGrid(app, registeredSelections, weekMode, ws, today) {
    var items = weekMode ? collectWeekItems(registeredSelections, ws) : collectOverviewItems(registeredSelections);
    var byDay = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    items.forEach(function (item) {
      var wd = Number(item.tl.weekday);
      if (isFinite(wd) && byDay[wd]) byDay[wd].push(item);
    });

    var headerHtml = '<div class="tt-corner">Tiết</div>';
    utils.WEEKDAY_ORDER.forEach(function (day) {
      var isToday = false;
      var dateText = 'Toàn kỳ';
      if (weekMode) {
        var date = utils.addDays(ws, weekDayOffset(day));
        if (date) {
          dateText = utils.formatDateRangeShort(date, date);
          isToday = date === today;
        }
      }
      headerHtml += '<div class="tt-day-head' + (isToday ? ' tt-day-head--today' : '') + '" data-weekday="' + day + '">' +
        '<span class="tt-day-head__name">' + esc(utils.getWeekdayLabel(day)) + '</span>' +
        '<span class="tt-day-head__date">' + esc(dateText) + '</span>' +
        '</div>';
    });

    var labelsHtml = '<div class="tt-period-labels">';
    for (var p = 1; p <= 10; p += 1) {
      labelsHtml += '<div class="tt-period-label' + (p >= 6 ? ' tt-period-label--afternoon' : '') + '">' +
        '<span class="tt-period-label__num">Tiết ' + p + '</span>' +
        (p === 1 ? '<span class="tt-session-mini">Sáng</span>' : '') +
        (p === 6 ? '<span class="tt-session-mini">Chiều</span>' : '') +
        '</div>';
    }
    labelsHtml += '</div>';

    var colsHtml = '';
    utils.WEEKDAY_ORDER.forEach(function (day) {
      colsHtml += renderDayColumn(app, day, byDay[day] || [], weekMode, ws, today);
    });

    var overlay = '';
    if (weekMode && items.length === 0) {
      overlay = '<div class="tt-empty-overlay" role="status">Không có buổi học nào trong tuần này.</div>';
    }

    return '<div class="tt-grid-wrap">' +
      '<div class="tt-grid" aria-label="Thời khóa biểu">' +
        headerHtml + labelsHtml + colsHtml +
      '</div>' +
      overlay +
      '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Detail modal                                                        */
  /* ------------------------------------------------------------------ */

  function openBlockDetail(app, classId, timelineId, occurrenceDate, groupId) {
    var cls = app.getClassById(classId);
    if (!cls) return;
    var timelines = scheduler.getSelectionTimelines(cls, groupId || null);
    var tl = timelines.find(function (t) { return t.id === timelineId; });
    if (!tl) return;
    var subject = subjectName(app, cls.subjectId);
    var stage = tl.stage === 'practice' ? 'practice' : 'theory';
    var stageLabel = utils.getStageLabel(stage);
    var groupName = scheduler.getPracticeGroupName(cls, groupId || null);

    var html = '<div class="tt-detail">' +
      '<div class="tt-detail__title">' + esc(subject) + ' — ' + esc(cls.className) + '</div>' +
      '<div class="tt-detail__badge-row">' +
        '<span class="stage-badge stage-badge--' + stage + '">' + esc(STAGE_SHORT[stage]) + '</span>' +
        '<span class="tt-detail__stage">' + esc(stageLabel) + '</span>' +
        (occurrenceDate ? '<span class="chip chip--registered">Buổi học: ' + esc(utils.formatDateVN(occurrenceDate)) + '</span>' : '') +
      '</div>' +
      '<div class="tt-detail__grid">' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Môn học</span><span class="tt-detail__value">' + esc(subject) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Lớp mở</span><span class="tt-detail__value">' + esc(cls.className) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Giảng viên</span><span class="tt-detail__value">' + esc(cls.lecturer) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Nhóm học</span><span class="tt-detail__value">' + esc(cls.group) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Tổ thực hành</span><span class="tt-detail__value">' + esc(groupName || 'Không có') + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Thứ</span><span class="tt-detail__value">' + esc(utils.getWeekdayLabel(tl.weekday)) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Buổi</span><span class="tt-detail__value">' + esc(utils.getSessionLabel(tl.session)) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Tiết</span><span class="tt-detail__value">Tiết ' + esc(String(tl.periodStart)) + '–' + esc(String(tl.periodEnd)) + '</span></div>' +
        '<div class="tt-detail__row"><span class="tt-detail__label">Khoảng ngày</span><span class="tt-detail__value">' + esc(utils.formatDateRangeFull(tl.startDate, tl.endDate)) + '</span></div>' +
        (occurrenceDate ? '<div class="tt-detail__row"><span class="tt-detail__label">Ngày học trong tuần</span><span class="tt-detail__value">' + esc(utils.formatDateVN(occurrenceDate)) + '</span></div>' : '') +
      '</div>' +
      '<div class="class-card__schedule">' +
        '<div class="schedule-line schedule-line--' + stage + '">' +
          '<span class="stage-badge stage-badge--' + stage + '">' + esc(STAGE_SHORT[stage]) + '</span>' +
          '<span class="schedule-line__text">' + esc(utils.getWeekdayLabel(tl.weekday)) + ' · ' + esc(utils.getSessionLabel(tl.session)) + ' · Tiết ' + esc(String(tl.periodStart)) + '–' + esc(String(tl.periodEnd)) + '</span>' +
          '<span class="schedule-line__dates">' + esc(utils.formatDateRangeFull(tl.startDate, tl.endDate)) + '</span>' +
        '</div>' +
      '</div>' +
      '</div>';

    app.openModal({
      title: 'Chi tiết buổi học',
      size: 'md',
      bodyHtml: html
    });
  }

  /* ------------------------------------------------------------------ */
  /* Toolbar / main render                                               */
  /* ------------------------------------------------------------------ */

  function renderToolbar(app, weekMode, ws, today) {
    var wsSafe = ws || utils.getWeekStart(today) || today;
    var weekEnd = utils.addDays(wsSafe, 6) || wsSafe;
    var weekLabel = 'Tuần ' + utils.formatDateRangeFull(wsSafe, weekEnd);

    var weekNav = '';
    if (weekMode) {
      weekNav = '<div class="tt-week-nav">' +
        '<button type="button" class="btn btn--sm btn--secondary" data-action="tt-prev">Tuần trước</button>' +
        '<span class="tt-week-label">' + esc(weekLabel) + '</span>' +
        '<button type="button" class="btn btn--sm btn--secondary" data-action="tt-next">Tuần sau</button>' +
        '<label class="tt-date-control"><span class="tt-date-control__label">Chọn ngày</span>' +
          '<input type="date" class="input" data-tt-date value="' + esc(wsSafe) + '" aria-label="Chọn ngày để xem tuần"></label>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-action="tt-current">Tuần hiện tại</button>' +
        '</div>';
    }

    return '<div class="tt-toolbar card no-print">' +
      '<div class="tt-toolbar__left">' +
        '<div class="tt-view-toggle" role="group" aria-label="Chế độ xem thời khóa biểu">' +
          '<button type="button" class="tt-view-btn' + (weekMode ? ' is-active' : '') + '" data-action="tt-mode" data-mode="week" aria-pressed="' + (weekMode ? 'true' : 'false') + '">Theo tuần</button>' +
          '<button type="button" class="tt-view-btn' + (!weekMode ? ' is-active' : '') + '" data-action="tt-mode" data-mode="overview" aria-pressed="' + (!weekMode ? 'true' : 'false') + '">Tổng quan toàn kỳ</button>' +
        '</div>' +
        weekNav +
      '</div>' +
      '<div class="tt-toolbar__right">' +
        '<button type="button" class="btn btn--secondary" data-action="tt-print">In thời khóa biểu</button>' +
      '</div>' +
      '</div>';
  }

  function renderLegend() {
    return '<div class="tt-legend">' +
      '<span class="tt-legend__item"><span class="tt-legend__swatch tt-legend__swatch--theory"></span>Lý thuyết</span>' +
      '<span class="tt-legend__item"><span class="tt-legend__swatch tt-legend__swatch--practice"></span>Thực hành</span>' +
      '<span class="tt-legend__note">Sáng: tiết 1–5 · Chiều: tiết 6–10 · Nhấn vào một khối để xem chi tiết</span>' +
      '</div>';
  }

  function renderEmptyRegistrations(app) {
    return '<div class="tt-page">' +
      '<div class="card empty-state tt-empty">' +
        '<div class="empty-state__title">Chưa có lớp nào được đăng ký</div>' +
        '<div class="empty-state__desc">Hãy đăng ký lớp ở tab Danh sách &amp; Đăng ký, hoặc tìm và áp dụng một chiến lược ở tab Chiến lược. Thời khóa biểu sẽ hiển thị ngay khi bạn đăng ký lớp.</div>' +
        '<div class="empty-state__actions">' +
          '<button type="button" class="btn btn--primary" data-action="go-register">Đến tab Danh sách &amp; Đăng ký</button>' +
          '<button type="button" class="btn btn--secondary" data-action="go-strategies">Đến tab Chiến lược</button>' +
        '</div>' +
      '</div>' +
      '</div>';
  }

  function assignHandlers(rootEl, app) {
    rootEl.onclick = function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      var actionEl = target.closest('[data-action]');
      if (actionEl) {
        var action = actionEl.getAttribute('data-action');
        if (action === 'go-register') {
          event.preventDefault();
          app.switchTab('register');
          return;
        }
        if (action === 'go-strategies') {
          event.preventDefault();
          app.switchTab('strategies');
          return;
        }
        if (action === 'tt-mode') {
          event.preventDefault();
          var mode = actionEl.getAttribute('data-mode');
          if (mode === 'week' || mode === 'overview') {
            viewMode = mode;
            render(rootEl, app);
          }
          return;
        }
        if (action === 'tt-prev' || action === 'tt-next') {
          event.preventDefault();
          var today = utils.todayDateString();
          var base = weekStart || utils.getWeekStart(today) || today;
          weekStart = utils.addDays(base, action === 'tt-prev' ? -7 : 7);
          render(rootEl, app);
          return;
        }
        if (action === 'tt-current') {
          event.preventDefault();
          weekStart = utils.getWeekStart(utils.todayDateString()) || utils.todayDateString();
          render(rootEl, app);
          return;
        }
        if (action === 'tt-print') {
          event.preventDefault();
          window.print();
          return;
        }
      }

      var block = target.closest('[data-tt-block]');
      if (block) {
        event.preventDefault();
        openBlockDetail(
          app,
          block.getAttribute('data-class-id'),
          block.getAttribute('data-timeline-id'),
          block.getAttribute('data-occurrence-date') || '',
          block.getAttribute('data-practice-group-id') || null
        );
      }
    };

    rootEl.onchange = function (event) {
      var target = event.target;
      if (!target || !target.matches) return;
      if (target.matches('[data-tt-date]')) {
        var value = target.value;
        if (!value || !utils.isValidDateString(value)) return;
        weekStart = utils.getWeekStart(value);
        if (weekStart) render(rootEl, app);
      }
    };
  }

  function render(rootEl, app) {
    var registeredSelections = app.getRegisteredSelections();
    var signature = registrationSignature(registeredSelections);
    if (lastRegistrationSignature === null) {
      lastRegistrationSignature = signature;
    } else if (lastRegistrationSignature !== signature) {
      lastRegistrationSignature = signature;
      weekStart = null;
    }
    if (registeredSelections.length === 0) {
      weekStart = null;
      lastRegistrationSignature = '';
      rootEl.innerHTML = renderEmptyRegistrations(app);
      assignHandlers(rootEl, app);
      return;
    }

    var today = utils.todayDateString();
    var currentWeek = utils.getWeekStart(today) || today;

    if (viewMode === 'week') {
      if (!weekStart || !utils.isValidDateString(weekStart) || utils.getWeekStart(weekStart) !== weekStart) {
        weekStart = defaultWeekStart(registeredSelections, today);
      }
    }

    var weekMode = viewMode === 'week';
    var ws = weekMode ? (weekStart || currentWeek) : (weekStart || null);
    var weekEnd = ws ? (utils.addDays(ws, 6) || ws) : '';
    var printModeText = weekMode
      ? 'Tuần ' + utils.formatDateRangeFull(ws, weekEnd)
      : 'Tổng quan toàn kỳ';

    var html = '<div class="tt-page">' +
      '<div class="tt-print-heading tt-print-only">' +
        '<h2>Thời khóa biểu</h2>' +
        '<p>' + esc(printModeText) + ' · ' + registeredSelections.length + ' môn đã đăng ký</p>' +
      '</div>' +
      renderToolbar(app, weekMode, ws, today) +
      renderLegend() +
      renderGrid(app, registeredSelections, weekMode, ws, today) +
      '</div>';

    rootEl.innerHTML = html;
    assignHandlers(rootEl, app);
  }

  ui.timetable = { render: render };
}());
