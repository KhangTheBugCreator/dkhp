/* ui-strategies.js — Tab 3: subject selection, pin/exclude options, MRV solver results,
 * pagination, details and applying a strategy.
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
  var PAGE_SIZE = 5;

  var selectedIds = null;          // null = default "all subjects with classes"
  var pins = {};                   // subjectId -> classId
  var excludedLecturers = new Set();
  var excludedClassIds = new Set();
  var result = null;               // StrategySearchResult | null
  var resultDataRevision = -1;
  var page = 1;
  var expandedId = null;
  var lastAppliedId = null;

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  function allSubjectsWithClasses(app) {
    return app.state.subjects.filter(function (s) {
      return app.state.classes.some(function (c) { return c.subjectId === s.id; });
    });
  }

  function effectiveSelected(app) {
    var allIds = allSubjectsWithClasses(app).map(function (s) { return s.id; });
    if (selectedIds === null) return allIds;
    return allIds.filter(function (id) { return selectedIds.has(id); });
  }

  function parseSummaryNumber(n) {
    return typeof n === 'number' && isFinite(n) ? n : 0;
  }

  function formatTimelineLine(t) {
    var stage = t.stage === 'practice' ? 'practice' : 'theory';
    return '<div class="schedule-line schedule-line--' + stage + '">' +
      '<span class="stage-badge stage-badge--' + stage + '">' + esc(STAGE_SHORT[stage]) + '</span>' +
      '<span class="schedule-line__text"><strong>' + esc(utils.getWeekdayLabel(t.weekday)) + '</strong> · ' +
        esc(utils.getSessionLabel(t.session)) + ' · Tiết ' + esc(String(t.periodStart)) + '–' + esc(String(t.periodEnd)) + '</span>' +
      '<span class="schedule-line__dates">' + esc(utils.formatDateRangeFull(t.startDate, t.endDate)) + '</span>' +
      '</div>';
  }

  function renderSelectionSchedule(cls, groupId) {
    var timelines = scheduler.getSelectionTimelines(cls, groupId);
    if (timelines.length === 0) return '<div class="muted">Chưa có khoảng lịch.</div>';
    return timelines.map(formatTimelineLine).join('');
  }

  function groupLabel(cls, groupId) {
    if (groupId) return scheduler.getPracticeGroupName(cls, groupId) || groupId;
    return scheduler.getPracticeGroups(cls).length > 0 ? '' : 'Không có tổ TH';
  }

  function selectionKeyFor(cls, groupId) {
    return scheduler.selectionKey(cls.id, groupId || null);
  }

  function parseSelectionKey(key) {
    var separator = key.indexOf('|');
    if (separator === -1) return { classId: key, groupId: null };
    return {
      classId: key.slice(0, separator),
      groupId: key.slice(separator + 1) || null
    };
  }

  function resolveSelection(app, key) {
    if (!key) return null;
    var parsed = parseSelectionKey(key);
    var cls = app.getClassById(parsed.classId);
    if (!cls) return null;
    var groups = scheduler.getPracticeGroups(cls);
    if (groups.length === 0) {
      if (parsed.groupId !== null) return null;
    } else if (!parsed.groupId || !scheduler.getPracticeGroup(cls, parsed.groupId)) {
      return null;
    }
    return { classSection: cls, practiceGroupId: parsed.groupId };
  }

  function clearResults() {
    result = null;
    resultDataRevision = -1;
    page = 1;
    expandedId = null;
    lastAppliedId = null;
  }

  function pruneOptions(app) {
    var validLecturers = new Set();
    var validClassIds = new Set();
    var classById = {};
    app.state.classes.forEach(function (c) {
      validLecturers.add(c.lecturer);
      validClassIds.add(c.id);
      classById[c.id] = c;
    });
    Array.from(excludedLecturers).forEach(function (name) {
      if (!validLecturers.has(name)) excludedLecturers.delete(name);
    });
    Array.from(excludedClassIds).forEach(function (id) {
      if (!validClassIds.has(id)) excludedClassIds.delete(id);
    });
    Object.keys(pins).forEach(function (sid) {
      var selection = resolveSelection(app, pins[sid]);
      if (!selection || selection.classSection.subjectId !== sid ||
          excludedClassIds.has(selection.classSection.id) ||
          excludedLecturers.has(selection.classSection.lecturer)) {
        delete pins[sid];
      }
    });
  }

  function findStrategyById(id) {
    if (!result) return null;
    for (var i = 0; i < result.strategies.length; i += 1) {
      if (result.strategies[i].id === id) return result.strategies[i];
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Page sections                                                       */
  /* ------------------------------------------------------------------ */

  function renderEmpty() {
    return '<div class="card empty-state strategy-empty">' +
      '<div class="empty-state__title">Chưa có môn học nào có lớp</div>' +
      '<div class="empty-state__desc">Hãy thêm môn học và ít nhất một lớp học phần ở tab Nhập môn &amp; lớp, hoặc nạp dữ liệu mẫu để bắt đầu tìm chiến lược.</div>' +
      '<div class="empty-state__actions"><button type="button" class="btn btn--primary" data-action="go-manage">Đến tab Nhập môn &amp; lớp</button></div>' +
      '</div>';
  }

  function renderControls(app, selected, subjectsWithClasses) {
    var allIds = subjectsWithClasses.map(function (s) { return s.id; });
    var selectedSet = new Set(selected);
    var lecturerSet = {};
    app.state.classes.forEach(function (c) { lecturerSet[c.lecturer] = true; });
    var lecturers = Object.keys(lecturerSet).sort(function (a, b) { return a.localeCompare(b, 'vi'); });

    var subjectItems = subjectsWithClasses.map(function (s) {
      var count = app.state.classes.filter(function (c) { return c.subjectId === s.id; }).length;
      return '<label class="subject-checklist__item checkbox-item">' +
        '<input class="checkbox" type="checkbox" data-strategy-subject value="' + esc(s.id) + '"' + (selectedSet.has(s.id) ? ' checked' : '') + '>' +
        '<span class="subject-checklist__label"><strong>' + esc(s.name) + '</strong>' +
          (s.code ? ' <span class="badge badge--code">' + esc(s.code) + '</span>' : '') +
          ' <span class="muted">· ' + count + ' lớp</span></span>' +
        '</label>';
    }).join('');

    var pinRows = selected.map(function (sid) {
      var subject = app.getSubjectById(sid);
      if (!subject) return '';
      var classes = app.state.classes.filter(function (c) { return c.subjectId === sid; });
      var optionHtml = '<option value="">Không ghim lớp/tổ nào</option>';
      classes.forEach(function (c) {
        scheduler.listClassSelections(c).forEach(function (selection) {
          var key = scheduler.selectionKeyOf(selection);
          var label = groupLabel(c, selection.practiceGroupId);
          optionHtml += '<option value="' + esc(key) + '"' + (pins[sid] === key ? ' selected' : '') + '>' +
            esc(c.className) + ' — ' + esc(label || 'Không có tổ TH') +
            ' — ' + esc(c.lecturer) + ' — nhóm ' + esc(c.group) + '</option>';
        });
      });
      return '<div class="pin-row">' +
        '<label class="pin-row__label" for="pin-' + esc(sid) + '">' + esc(subject.name) + '</label>' +
        '<select class="select" id="pin-' + esc(sid) + '" data-pin-subject="' + esc(sid) + '">' + optionHtml + '</select>' +
        '</div>';
    }).join('');
    if (!pinRows) {
      pinRows = '<p class="muted">Chọn ít nhất một môn ở cột bên trái để có thể ghim lớp bắt buộc.</p>';
    }

    var lecturerItems = lecturers.map(function (name) {
      return '<label class="checkbox-item exclude-item">' +
        '<input class="checkbox" type="checkbox" data-excluded-lecturer value="' + esc(name) + '"' +
          (excludedLecturers.has(name) ? ' checked' : '') + '>' +
        '<span>' + esc(name) + '</span></label>';
    }).join('');

    var classItems = app.state.classes.map(function (cls) {
      var subject = app.getSubjectById(cls.subjectId);
      var groupNames = scheduler.getPracticeGroups(cls).map(function (g) { return g.name || g.id; });
      var label = (subject ? subject.name : cls.subjectId) + ' — ' + cls.className +
        ' (' + cls.lecturer + ', nhóm ' + cls.group +
        (groupNames.length > 0 ? ', tổ: ' + groupNames.join('/') : ', không có tổ TH') + ')';
      return '<label class="checkbox-item exclude-item">' +
        '<input class="checkbox" type="checkbox" data-excluded-class value="' + esc(cls.id) + '"' +
          (excludedClassIds.has(cls.id) ? ' checked' : '') + '>' +
        '<span>' + esc(label) + '</span></label>';
    }).join('');

    var lecturerExcludedCount = excludedLecturers.size;
    var classExcludedCount = excludedClassIds.size;
    var pinCount = Object.keys(pins).filter(function (sid) { return selectedSet.has(sid); }).length;

    return '<div class="strategy-controls card">' +
      '<div class="section-heading">' +
        '<div><h2 class="section-heading__title">Tìm chiến lược đăng ký không trùng lịch</h2>' +
        '<p class="section-heading__desc">Chọn các môn cần xếp lịch, có thể ghim lớp bắt buộc hoặc loại trừ giảng viên/lớp. Hệ thống dùng backtracking + MRV để liệt kê các tổ hợp không trùng.</p></div>' +
      '</div>' +
      '<div class="strategy-controls__grid">' +
        '<section class="subject-checklist">' +
          '<div class="option-panel__header">' +
            '<h3 class="option-panel__title">1. Chọn môn học</h3>' +
            '<div class="option-panel__actions">' +
              '<button type="button" class="btn btn--sm btn--ghost" data-action="select-all-subjects">Chọn tất cả</button>' +
              '<button type="button" class="btn btn--sm btn--ghost" data-action="clear-all-subjects">Bỏ chọn tất cả</button>' +
            '</div>' +
          '</div>' +
          '<p class="muted option-panel__hint">Mặc định chọn tất cả môn đang có ít nhất 1 lớp.</p>' +
          '<div class="subject-checklist__items">' + subjectItems + '</div>' +
          '<div class="option-panel__count muted">Đang chọn ' + selected.length + ' / ' + allIds.length + ' môn</div>' +
        '</section>' +
        '<section class="option-panel">' +
          '<div class="option-panel__header">' +
            '<h3 class="option-panel__title">2. Tùy chọn nâng cao</h3>' +
            '<span class="badge badge--count">' + (pinCount + lecturerExcludedCount + classExcludedCount) + ' tùy chọn</span>' +
          '</div>' +
          '<div class="option-panel__group">' +
            '<h4 class="option-panel__subtitle">Ghim lớp bắt buộc</h4>' +
            '<div class="pin-list">' + pinRows + '</div>' +
          '</div>' +
          '<details class="advanced-details" open>' +
            '<summary>Loại trừ giảng viên <span class="badge badge--count">' + lecturerExcludedCount + '</span></summary>' +
            '<div class="exclude-list"><div class="exclude-list__items">' + (lecturerItems || '<span class="muted">Chưa có giảng viên.</span>') + '</div></div>' +
          '</details>' +
          '<details class="advanced-details" open>' +
            '<summary>Loại trừ lớp học <span class="badge badge--count">' + classExcludedCount + '</span></summary>' +
            '<div class="exclude-list"><div class="exclude-list__items">' + (classItems || '<span class="muted">Chưa có lớp học.</span>') + '</div></div>' +
          '</details>' +
        '</section>' +
      '</div>' +
      '<div class="strategy-actions">' +
        '<button type="button" class="btn btn--primary" data-action="run-solver">Tìm các chiến lược hợp lệ</button>' +
        '<button type="button" class="btn btn--ghost" data-action="reset-options">Đặt lại lựa chọn</button>' +
        '<span class="muted strategy-actions__hint">Giới hạn an toàn: tối đa 200 chiến lược và 100.000 nút duyệt.</span>' +
      '</div>' +
      '</div>';
  }

  function renderStrategyCard(app, strategy, globalIndex, expanded) {
    var summary = strategy.summary || { weekdayCount: 0, morningCount: 0, afternoonCount: 0 };
    var picksHtml = strategy.picks.map(function (pick, index) {
      var cls = strategy.classes[index] || app.getClassById(pick.classId);
      var subject = app.getSubjectById(pick.subjectId);
      if (!cls) return '';
      var label = groupLabel(cls, pick.practiceGroupId);
      return '<div class="strategy-pick">' +
        '<div class="strategy-pick__subject">' + esc(subject ? subject.name : pick.subjectId) +
          (subject && subject.code ? ' <span class="badge badge--code">' + esc(subject.code) + '</span>' : '') +
        '</div>' +
        '<div class="strategy-pick__class">' +
          '<strong>' + esc(cls.className) + '</strong> · GV ' + esc(cls.lecturer) + ' · Nhóm ' + esc(cls.group) +
          (label ? ' · ' + esc(label) : '') +
        '</div>' +
        '</div>';
    }).join('');

    var detailHtml = '';
    if (expanded) {
      detailHtml = '<div class="strategy-detail">' +
        '<h4 class="strategy-detail__title">Chi tiết lịch học của các lớp được chọn</h4>' +
        strategy.picks.map(function (pick, index) {
          var cls = strategy.classes[index] || app.getClassById(pick.classId);
          var subject = app.getSubjectById(pick.subjectId);
          if (!cls) return '';
          var groupName = groupLabel(cls, pick.practiceGroupId);
          return '<div class="strategy-detail__class">' +
            '<div class="strategy-detail__class-head"><strong>' + esc(subject ? subject.name : pick.subjectId) + '</strong> — ' +
              esc(cls.className) + ' <span class="muted">(GV ' + esc(cls.lecturer) + ', nhóm ' + esc(cls.group) +
              (groupName ? ', ' + esc(groupName) : '') + ')</span></div>' +
            '<div class="class-card__schedule">' + renderSelectionSchedule(cls, pick.practiceGroupId) + '</div>' +
            '</div>';
        }).join('') +
        '</div>';
    }

    return '<article class="strategy-card card' + (lastAppliedId === strategy.id ? ' strategy-card--applied' : '') + '" data-strategy-card="' + esc(strategy.id) + '">' +
      '<div class="strategy-card__header">' +
        '<div class="strategy-card__title-row">' +
          '<h3 class="strategy-card__title">Chiến lược #' + globalIndex + '</h3>' +
          (lastAppliedId === strategy.id ? '<span class="chip chip--registered">Đang áp dụng</span>' : '') +
        '</div>' +
        '<div class="strategy-card__actions">' +
          '<button type="button" class="btn btn--sm btn--secondary" data-action="toggle-strategy-detail" data-strategy-id="' + esc(strategy.id) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
            (expanded ? 'Thu gọn' : 'Xem chi tiết') + '</button>' +
          '<button type="button" class="btn btn--sm btn--primary" data-action="apply-strategy" data-strategy-id="' + esc(strategy.id) + '">Áp dụng chiến lược</button>' +
        '</div>' +
      '</div>' +
      '<div class="strategy-summary">' +
        '<span class="strategy-summary__item"><strong>' + esc(String(parseSummaryNumber(summary.weekdayCount))) + '</strong> ngày học/tuần</span>' +
        '<span class="strategy-summary__item"><strong>' + esc(String(parseSummaryNumber(summary.morningCount))) + '</strong> buổi sáng</span>' +
        '<span class="strategy-summary__item"><strong>' + esc(String(parseSummaryNumber(summary.afternoonCount))) + '</strong> buổi chiều</span>' +
        '<span class="strategy-summary__item strategy-summary__item--muted">' + strategy.picks.length + ' môn</span>' +
      '</div>' +
      '<div class="strategy-picks">' + picksHtml + '</div>' +
      detailHtml +
      '</article>';
  }

  function pageWindow(current, totalPages) {
    var start = Math.max(1, current - 2);
    var end = Math.min(totalPages, start + 4);
    start = Math.max(1, end - 4);
    return { start: start, end: end };
  }

  function renderResults(app, rootEl) {
    if (!result) {
      return '<div class="card strategy-empty">' +
        '<div class="empty-state__title">Sẵn sàng tìm chiến lược</div>' +
        '<div class="empty-state__desc">Chọn các môn muốn đăng ký ở trên (mặc định chọn tất cả), thêm tùy chọn ghim / loại trừ nếu cần, rồi bấm <strong>Tìm các chiến lược hợp lệ</strong>.</div>' +
        '</div>';
    }

    var total = result.strategies.length;
    var totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;

    var html = '<div class="strategy-results">';
    html += '<div class="results-header">' +
      '<div><h2 class="results-header__title">Kết quả tìm chiến lược</h2>' +
      '<p class="results-header__meta muted">' +
        (total > 0 ? 'Tìm thấy ' + total + ' chiến lược' + (result.truncated ? ' (chưa đầy đủ)' : '') : 'Chưa có chiến lược nào') +
        ' · Đã duyệt ' + esc(String(result.visitedNodes || 0)) + ' nút' +
      '</p></div>' +
      '</div>';

    if (result.errors && result.errors.length > 0) {
      html += '<div class="notice notice--danger" role="alert"><strong>Không thể tìm chiến lược:</strong><ul>' +
        result.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') +
        '</ul></div>';
    }

    if (result.truncated) {
      var warningText;
      if (result.stopReason === 'maxResults') {
        warningText = 'Đã đạt giới hạn 200 chiến lược. Vẫn còn chiến lược khác chưa được liệt kê; hãy ghim lớp, loại trừ bớt hoặc chọn ít môn hơn để thu hẹp kết quả.';
      } else if (result.stopReason === 'maxVisitedNodes') {
        warningText = 'Đã chạm giới hạn duyệt 100.000 nút để bảo vệ trình duyệt. Kết quả có thể chưa đầy đủ; hãy thu hẹp lựa chọn (ghim lớp, loại trừ, bớt môn) rồi tìm lại.';
      } else {
        warningText = 'Kết quả có thể chưa đầy đủ do đã chạm giới hạn an toàn.';
      }
      html += '<div class="notice notice--warning results-warning" role="status"><strong>Cảnh báo:</strong> ' + esc(warningText) + '</div>';
    }

    if (total === 0) {
      if (!result.errors || result.errors.length === 0) {
        html += '<div class="strategy-empty">' +
          '<div class="empty-state__title">Không tìm thấy chiến lược không trùng lịch</div>' +
          '<div class="empty-state__desc">Thử bỏ ghim lớp, bỏ loại trừ giảng viên/lớp, chọn ít môn hơn hoặc thêm lớp học phần cho các môn đang bị thiếu lựa chọn.</div>' +
          '</div>';
      }
      html += '</div>';
      return html;
    }

    html += '<div class="notice notice--info">Áp dụng chiến lược sẽ thay thế toàn bộ danh sách đăng ký hiện tại bằng các lớp trong chiến lược.</div>';

    var startIndex = (page - 1) * PAGE_SIZE;
    var endIndex = Math.min(total, startIndex + PAGE_SIZE);
    var cards = '';
    for (var i = startIndex; i < endIndex; i += 1) {
      var strategy = result.strategies[i];
      cards += renderStrategyCard(app, strategy, i + 1, expandedId === strategy.id);
    }
    html += cards;

    var win = pageWindow(page, totalPages);
    var pageButtons = '';
    for (var p = win.start; p <= win.end; p += 1) {
      pageButtons += '<button type="button" class="page-btn' + (p === page ? ' is-active' : '') + '" data-action="go-page" data-page="' + p + '"' +
        (p === page ? ' aria-current="page"' : '') + '>' + p + '</button>';
    }
    html += '<nav class="pagination" aria-label="Phân trang chiến lược">' +
      '<div class="pagination__info">Trang ' + page + ' / ' + totalPages + ' · Hiển thị ' +
        (startIndex + 1) + '–' + endIndex + ' / ' + total + ' chiến lược</div>' +
      '<div class="pagination__controls">' +
        '<button type="button" class="page-btn page-btn--nav" data-action="page-prev"' + (page <= 1 ? ' disabled' : '') + '>« Trước</button>' +
        pageButtons +
        '<button type="button" class="page-btn page-btn--nav" data-action="page-next"' + (page >= totalPages ? ' disabled' : '') + '>Sau »</button>' +
      '</div>' +
      '</nav>';

    html += '</div>';
    return html;
  }

  /* ------------------------------------------------------------------ */
  /* Solver actions                                                      */
  /* ------------------------------------------------------------------ */

  function runSolver(app, rootEl) {
    var selected = effectiveSelected(app);
    selectedIds = selectedIds === null ? null : new Set(selected);
    var pinsForSelected = {};
    selected.forEach(function (sid) {
      if (pins[sid]) pinsForSelected[sid] = pins[sid];
    });
    var search = scheduler.findValidStrategies({
      subjectIds: selected,
      allClasses: app.state.classes,
      pinnedClassBySubject: pinsForSelected,
      excludedLecturers: Array.from(excludedLecturers),
      excludedClassIds: Array.from(excludedClassIds)
    });
    result = search;
    resultDataRevision = app.state.dataRevision;
    page = 1;
    expandedId = null;
    lastAppliedId = null;
    render(rootEl, app);
    var resultsEl = rootEl.querySelector('.strategy-results');
    if (resultsEl && typeof resultsEl.scrollIntoView === 'function') {
      try { resultsEl.scrollIntoView({ block: 'start' }); } catch (err) { /* scroll is optional */ }
    }
  }

  function applyStrategyById(app, strategyId) {
    if (!result) return;
    var strategy = findStrategyById(strategyId);
    if (!strategy) return;
    var index = result.strategies.indexOf(strategy) + 1;
    var previous = lastAppliedId;
    lastAppliedId = strategy.id;
    var applyResult = app.applyStrategy(strategy);
    if (!applyResult || !applyResult.ok) {
      lastAppliedId = previous;
      app.toast('Không thể áp dụng chiến lược: ' +
        (applyResult && applyResult.errors && applyResult.errors[0] ? applyResult.errors[0] : 'lỗi không xác định'), 'error');
      return;
    }
    app.toast('Đã áp dụng chiến lược #' + index + ' — đã đăng ký ' + strategy.classIds.length + ' môn. Xem tab Thời khóa biểu để kiểm tra.', 'success');
  }

  /* ------------------------------------------------------------------ */
  /* Main render                                                         */
  /* ------------------------------------------------------------------ */

  function render(rootEl, app) {
    pruneOptions(app);

    // Drop results that were computed from older class/subject data.
    if (result && resultDataRevision !== app.state.dataRevision) {
      clearResults();
    }

    var subjectsWithClasses = allSubjectsWithClasses(app);
    if (subjectsWithClasses.length === 0) {
      clearResults();
      rootEl.innerHTML = renderEmpty();
      rootEl.onclick = function (event) {
        var target = event.target;
        if (!target || typeof target.closest !== 'function') return;
        var actionEl = target.closest('[data-action]');
        if (actionEl && actionEl.getAttribute('data-action') === 'go-manage') {
          event.preventDefault();
          app.switchTab('manage');
        }
      };
      rootEl.onchange = null;
      return;
    }

    var selected = effectiveSelected(app);
    if (selectedIds !== null) selectedIds = new Set(selected);
    var selectedSet = new Set(selected);

    var html = '<div class="strategy-page">' +
      renderControls(app, selected, subjectsWithClasses) +
      renderResults(app, rootEl) +
      '</div>';

    rootEl.innerHTML = html;
    assignHandlers(rootEl, app);
  }

  function assignHandlers(rootEl, app) {
    rootEl.onclick = function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      var actionEl = target.closest('[data-action]');
      if (!actionEl) return;
      var action = actionEl.getAttribute('data-action');
      if (action === 'run-solver') {
        event.preventDefault();
        runSolver(app, rootEl);
        return;
      }
      if (action === 'reset-options') {
        event.preventDefault();
        selectedIds = null;
        pins = {};
        excludedLecturers = new Set();
        excludedClassIds = new Set();
        clearResults();
        render(rootEl, app);
        return;
      }
      if (action === 'select-all-subjects') {
        event.preventDefault();
        selectedIds = null;
        clearResults();
        render(rootEl, app);
        return;
      }
      if (action === 'clear-all-subjects') {
        event.preventDefault();
        selectedIds = new Set();
        pins = {};
        clearResults();
        render(rootEl, app);
        return;
      }
      if (action === 'toggle-strategy-detail') {
        event.preventDefault();
        var detailId = actionEl.getAttribute('data-strategy-id');
        expandedId = expandedId === detailId ? null : detailId;
        render(rootEl, app);
        return;
      }
      if (action === 'apply-strategy') {
        event.preventDefault();
        applyStrategyById(app, actionEl.getAttribute('data-strategy-id'));
        return;
      }
      if (action === 'page-prev') {
        event.preventDefault();
        if (page > 1) { page -= 1; expandedId = null; render(rootEl, app); }
        return;
      }
      if (action === 'page-next') {
        event.preventDefault();
        if (result) {
          var totalPages = Math.max(1, Math.ceil(result.strategies.length / PAGE_SIZE));
          if (page < totalPages) { page += 1; expandedId = null; render(rootEl, app); }
        }
        return;
      }
      if (action === 'go-page') {
        event.preventDefault();
        var newPage = Number(actionEl.getAttribute('data-page'));
        if (isFinite(newPage) && newPage >= 1) {
          page = Math.floor(newPage);
          expandedId = null;
          render(rootEl, app);
        }
      }
    };

    rootEl.onchange = function (event) {
      var target = event.target;
      if (!target || !target.matches) return;

      if (target.matches('[data-strategy-subject]')) {
        var current = effectiveSelected(app);
        var id = target.value;
        var next = new Set(current);
        if (target.checked) next.add(id);
        else {
          next.delete(id);
          delete pins[id];
        }
        selectedIds = next;
        clearResults();
        render(rootEl, app);
        return;
      }

      if (target.matches('[data-pin-subject]')) {
        var sid = target.getAttribute('data-pin-subject');
        var pinKey = target.value;
        if (pinKey) {
          var pinSelection = resolveSelection(app, pinKey);
          if (pinSelection && pinSelection.classSection.subjectId === sid) {
            var pinClass = pinSelection.classSection;
            if (excludedClassIds.has(pinClass.id)) excludedClassIds.delete(pinClass.id);
            if (excludedLecturers.has(pinClass.lecturer)) excludedLecturers.delete(pinClass.lecturer);
            pins[sid] = pinKey;
          }
        } else {
          delete pins[sid];
        }
        clearResults();
        render(rootEl, app);
        return;
      }

      if (target.matches('[data-excluded-lecturer]')) {
        var lecturer = target.getAttribute('value');
        if (target.checked) {
          excludedLecturers.add(lecturer);
          Object.keys(pins).forEach(function (pinSid) {
            var pinnedSelection = resolveSelection(app, pins[pinSid]);
            if (pinnedSelection && pinnedSelection.classSection.lecturer === lecturer) delete pins[pinSid];
          });
        } else {
          excludedLecturers.delete(lecturer);
        }
        clearResults();
        render(rootEl, app);
        return;
      }

      if (target.matches('[data-excluded-class]')) {
        var classId = target.getAttribute('value');
        if (target.checked) {
          excludedClassIds.add(classId);
          Object.keys(pins).forEach(function (pinSid) {
            var pinnedSelection = resolveSelection(app, pins[pinSid]);
            if (pinnedSelection && pinnedSelection.classSection.id === classId) delete pins[pinSid];
          });
        } else {
          excludedClassIds.delete(classId);
        }
        clearResults();
        render(rootEl, app);
      }
    };
  }

  ui.strategies = { render: render };
}());
