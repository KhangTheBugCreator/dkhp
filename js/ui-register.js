/* ui-register.js — Tab 2: filters, subject-grouped class list, registration flow by
 * (class, practice group), conflict warning with alternative suggestions.
 * Owner: ui-manage-register.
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

  var filterState = {
    subjectId: '',
    lecturer: '',
    query: '',
    onlyNonConflicting: false
  };
  var focusSearch = false;

  /* ------------------------------------------------------------------ */
  /* Rendering helpers                                                   */
  /* ------------------------------------------------------------------ */

  function formatTimelineLine(t) {
    var stage = t.stage === 'practice' ? 'practice' : 'theory';
    return '<div class="schedule-line schedule-line--' + stage + '">' +
      '<span class="stage-badge stage-badge--' + stage + '">' + esc(STAGE_SHORT[stage]) + '</span>' +
      '<span class="schedule-line__text"><strong>' + esc(utils.getWeekdayLabel(t.weekday)) + '</strong> · ' +
        esc(utils.getSessionLabel(t.session)) + ' · Tiết ' + esc(String(t.periodStart)) + '–' + esc(String(t.periodEnd)) + '</span>' +
      '<span class="schedule-line__dates">' + esc(utils.formatDateRangeFull(t.startDate, t.endDate)) + '</span>' +
      '</div>';
  }

  function renderTimelineLines(timelines) {
    var list = Array.isArray(timelines) ? timelines : [];
    if (list.length === 0) return '';
    return list.map(formatTimelineLine).join('');
  }

  function renderSelectionSchedule(cls, groupId) {
    var timelines = scheduler.getSelectionTimelines(cls, groupId);
    if (timelines.length === 0) return '<div class="muted">Chưa có khoảng lịch.</div>';
    return renderTimelineLines(timelines);
  }

  function subjectName(app, subjectId) {
    var subject = app.getSubjectById(subjectId);
    return subject ? subject.name : '(Môn không xác định)';
  }

  function groupLabel(cls, groupId) {
    if (groupId) return scheduler.getPracticeGroupName(cls, groupId) || groupId;
    return scheduler.getPracticeGroups(cls).length > 0 ? '' : 'Không có tổ TH';
  }

  function selectionLabel(selection) {
    if (!selection) return '';
    var cls = selection.classSection;
    var label = groupLabel(cls, selection.practiceGroupId);
    return label ? cls.className + ' — ' + label : cls.className;
  }

  function classMetaHtml(cls, app, groupId) {
    var label = groupLabel(cls, groupId);
    var group = scheduler.getPracticeGroup(cls, groupId);
    var html = '<div class="class-card__meta">' +
      '<span class="class-card__meta-item"><strong>Giảng viên:</strong> ' + esc(cls.lecturer) + '</span>' +
      '<span class="class-card__meta-item"><strong>Nhóm:</strong> ' + esc(cls.group) + '</span>' +
      '<span class="class-card__meta-item"><strong>Tổ TH:</strong> ' + esc(label || 'Không có') + '</span>';
    if (group && group.gv) {
      html += '<span class="class-card__meta-item"><strong>GV tổ:</strong> ' + esc(group.gv) + '</span>';
    }
    if (group && group.room) {
      html += '<span class="class-card__meta-item"><strong>Phòng:</strong> ' + esc(group.room) + '</span>';
    }
    var slCl = group && typeof group.sl_cl === 'number'
      ? group.sl_cl : (typeof cls.sl_cl === 'number' ? cls.sl_cl : null);
    var slCp = group && typeof group.sl_cp === 'number'
      ? group.sl_cp : (typeof cls.sl_cp === 'number' ? cls.sl_cp : null);
    if (slCl !== null) {
      var full = slCl <= 0;
      html += '<span class="class-card__meta-item' + (full ? ' badge badge--warning' : '') + '">' +
        '<strong>SL còn:</strong> ' + esc(String(slCl)) + (slCp !== null ? '/' + esc(String(slCp)) : '') +
        (full ? ' (hết chỗ)' : '') + '</span>';
    }
    return html + '</div>';
  }

  function conflictHintText(conflicts) {
    var names = [];
    var seen = {};
    conflicts.forEach(function (cf) {
      var selection = cf.existingSelection;
      if (!selection) return;
      var key = scheduler.selectionKeyOf(selection);
      if (!seen[key]) {
        seen[key] = true;
        names.push(selectionLabel(selection));
      }
    });
    return 'Trùng lịch với ' + names.length + ' lựa chọn đã đăng ký: ' + names.join(', ');
  }

  function describePair(pair) {
    var d = pair.detail;
    var candStage = utils.getStageLabel(pair.candidateTimeline.stage);
    var existStage = utils.getStageLabel(pair.existingTimeline.stage);
    var candGroup = pair.candidateGroupName ? ' (' + pair.candidateGroupName + ')' : '';
    var existGroup = pair.existingGroupName ? ' (' + pair.existingGroupName + ')' : '';
    return '<div class="conflict-pair">' +
      '<div class="conflict-pair__title">' + esc(candStage + candGroup) + ' (lớp muốn đăng ký) × ' +
        esc(existStage + existGroup) + ' (lớp đã đăng ký)</div>' +
      '<div class="conflict-pair__detail">' +
        esc(d.weekdayLabel) + ' · Tiết ' + esc(String(d.periodStart)) + '–' + esc(String(d.periodEnd)) +
        ' · Trùng <strong>' + esc(String(d.occurrenceCount)) + ' buổi</strong>: ' +
        esc(utils.formatDateVN(d.firstHit)) + ' → ' + esc(utils.formatDateVN(d.lastHit)) +
        ' <span class="muted">(khoảng giao ' + esc(utils.formatDateVN(d.overlapStart)) + ' – ' + esc(utils.formatDateVN(d.overlapEnd)) + ')</span>' +
      '</div>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ */
  /* Conflict modal                                                      */
  /* ------------------------------------------------------------------ */

  function openConflictModal(app, candidateSelection, conflicts, registeredSelections, options) {
    var opts = options || {};
    var oldSelection = opts.oldSelection || null;
    var candidate = candidateSelection.classSection;
    var candidateSubjectId = candidate.subjectId;
    var candidateSubjectName = subjectName(app, candidateSubjectId);
    var groups = [];
    var byKey = {};
    conflicts.forEach(function (cf) {
      var selection = cf.existingSelection;
      var key = scheduler.selectionKeyOf(selection);
      if (!byKey[key]) {
        byKey[key] = { selection: selection, pairs: [] };
        groups.push(byKey[key]);
      }
      byKey[key].pairs.push(cf);
    });

    var alternatives = scheduler.findAlternativeSelections(
      candidateSubjectId,
      candidateSelection,
      registeredSelections,
      app.state.classes
    );

    var candidateLabel = selectionLabel(candidateSelection);
    var html = '<div class="conflict-modal">';
    html += '<div class="notice notice--danger">' +
      '<strong>Không thể đăng ký lựa chọn này vì trùng lịch.</strong> Hệ thống chưa đăng ký lựa chọn bạn vừa chọn.' +
      (oldSelection ? ' Lựa chọn hiện tại <strong>' + esc(selectionLabel(oldSelection)) + '</strong> của môn vẫn được giữ nguyên.' : '') +
      '</div>';

    html += '<div class="conflict-summary">' +
      '<h3 class="modal-section-title">Lựa chọn muốn đăng ký</h3>' +
      '<div class="conflict-class">' +
        '<div class="conflict-class__title">' + esc(candidateSubjectName) + ' — ' + esc(candidateLabel) + '</div>' +
        classMetaHtml(candidate, app, candidateSelection.practiceGroupId) +
      '</div>' +
      '<div class="class-card__schedule">' + renderSelectionSchedule(candidate, candidateSelection.practiceGroupId) + '</div>' +
      '</div>';

    html += '<div class="modal-section-title">Chi tiết trùng lịch với lựa chọn đã đăng ký</div>';
    groups.forEach(function (group) {
      var cls = group.selection.classSection;
      var gid = group.selection.practiceGroupId;
      html += '<div class="conflict-group">' +
        '<div class="conflict-class">' +
          '<div class="conflict-class__title">' + esc(subjectName(app, cls.subjectId)) + ' — ' + esc(selectionLabel(group.selection)) + '</div>' +
          classMetaHtml(cls, app, gid) +
        '</div>' +
        '<div class="conflict-pair-list">' + group.pairs.map(describePair).join('') + '</div>' +
        '</div>';
    });

    html += '<section class="alternatives-section">' +
      '<h3 class="modal-section-title alternatives-section__title">Lựa chọn (lớp, tổ) thay thế khả thi của môn ' + esc(candidateSubjectName) + '</h3>';
    if (alternatives.length > 0) {
      html += '<p class="muted alternatives-section__desc">Các lựa chọn dưới đây không trùng với lịch đã đăng ký hiện tại, kể cả tổ khác của cùng lớp.</p>';
      html += '<div class="alternative-list">';
      alternatives.forEach(function (altSelection) {
        var alt = altSelection.classSection;
        var altGroupId = altSelection.practiceGroupId;
        var altGroupLabel = groupLabel(alt, altGroupId);
        html += '<div class="alternative-card" data-alt-card="' + esc(scheduler.selectionKeyOf(altSelection)) + '">' +
          '<div class="alternative-card__main">' +
            '<div class="alternative-card__title">' + esc(alt.className) +
              ' <span class="badge badge--muted">Nhóm ' + esc(alt.group) + '</span>' +
              (altGroupLabel
                ? ' <span class="badge badge--muted">' + esc(altGroupLabel) + '</span>'
                : ' <span class="badge badge--muted badge--empty">Không có tổ TH</span>') +
            '</div>' +
            '<div class="alternative-card__meta">GV: <strong>' + esc(alt.lecturer) + '</strong></div>' +
            '<div class="alternative-card__schedule">' + renderSelectionSchedule(alt, altGroupId) + '</div>' +
          '</div>' +
          '<div class="alternative-card__action">' +
            '<button type="button" class="btn btn--primary" data-alt-class-id="' + esc(alt.id) +
              '" data-alt-group-id="' + esc(altGroupId || '') + '">Chọn lựa chọn thay thế này</button>' +
          '</div>' +
          '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="notice notice--warning">Không có lựa chọn thay thế không trùng lịch; hãy thử đổi lựa chọn của môn đang trùng hoặc dùng tab Chiến lược.</div>';
    }
    html += '</section>';
    html += '</div>';

    var footerHtml = '<button type="button" class="btn btn--secondary" data-modal-close>Đóng</button>' +
      '<button type="button" class="btn btn--ghost" data-open-strategies>Mở tab Chiến lược</button>';

    app.openModal({
      title: 'Trùng lịch — không thể đăng ký',
      size: 'lg',
      bodyHtml: html,
      footerHtml: footerHtml,
      onMount: function (modal) {
        var altButtons = modal.querySelectorAll('[data-alt-class-id]');
        Array.prototype.forEach.call(altButtons, function (btn) {
          btn.addEventListener('click', function () {
            var altId = btn.getAttribute('data-alt-class-id');
            var altGroupId = btn.getAttribute('data-alt-group-id') || null;
            var alt = app.getClassById(altId);
            if (!alt || alt.subjectId !== candidateSubjectId) return;
            var altSelection = { classSection: alt, practiceGroupId: altGroupId };
            var recheck = scheduler.findScheduleConflictsForCandidate(altSelection, app.getRegisteredSelections());
            if (recheck.length > 0) {
              app.closeModal();
              app.refresh();
              app.toast('Lựa chọn thay thế không còn phù hợp với lịch hiện tại. Vui lòng thử lại.', 'error');
              return;
            }
            app.closeModal();
            app.state.registrations[candidateSubjectId] = { classId: alt.id, practiceGroupId: altGroupId };
            app.commit({ dataChanged: false });
            app.toast('Đã chọn lựa chọn thay thế "' + selectionLabel(altSelection) + '" cho môn ' + candidateSubjectName + '.', 'success');
          });
        });
        var strategiesBtn = modal.querySelector('[data-open-strategies]');
        if (strategiesBtn) {
          strategiesBtn.addEventListener('click', function () {
            app.closeModal();
            app.switchTab('strategies');
          });
        }
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Registration handlers                                               */
  /* ------------------------------------------------------------------ */

  function findRegisteredSelectionFor(app, subjectId) {
    var selections = app.getRegisteredSelections();
    for (var i = 0; i < selections.length; i += 1) {
      if (selections[i].classSection.subjectId === subjectId) return selections[i];
    }
    return null;
  }

  function sameSelection(selection, cls, groupId) {
    return !!selection && selection.classSection.id === cls.id &&
      (selection.practiceGroupId || null) === (groupId || null);
  }

  async function handleRegisterToggle(event, rootEl, app) {
    var target = event.target;
    if (!target || !target.matches || !target.matches('[data-register-class]')) return;
    var subjectId = target.getAttribute('data-subject-id');
    var classId = target.getAttribute('data-class-id');
    var groupId = target.getAttribute('data-practice-group-id') || null;
    var subject = app.getSubjectById(subjectId);
    var candidate = app.getClassById(classId);
    if (!subject || !candidate || candidate.subjectId !== subjectId) {
      app.refresh();
      return;
    }
    var groups = scheduler.getPracticeGroups(candidate);
    if (groups.length === 0) {
      if (groupId !== null) { app.refresh(); return; }
    } else if (!groupId || !groups.some(function (g) { return g.id === groupId; })) {
      app.refresh();
      return;
    }
    var candidateSelection = { classSection: candidate, practiceGroupId: groupId };
    var currentSelection = findRegisteredSelectionFor(app, subjectId);

    if (!target.checked) {
      if (sameSelection(currentSelection, candidate, groupId)) {
        delete app.state.registrations[subjectId];
        app.commit({ dataChanged: false });
        app.toast('Đã bỏ đăng ký "' + selectionLabel(candidateSelection) + '" của môn ' + subject.name + '.', 'info');
      } else {
        app.refresh();
      }
      return;
    }

    if (sameSelection(currentSelection, candidate, groupId)) {
      app.refresh();
      return;
    }

    var oldSelection = currentSelection;
    if (oldSelection) {
      var switchMessage = 'Bạn đang đăng ký "' + selectionLabel(oldSelection) + '" cho môn "' + subject.name + '".\n' +
        'Đổi sang "' + selectionLabel(candidateSelection) + '"?\n' +
        'Lựa chọn cũ sẽ được thay thế.';
      var confirmed = await app.confirmDialog({
        title: 'Đổi lớp hoặc tổ thực hành?',
        message: switchMessage,
        confirmLabel: 'Đổi lựa chọn',
        cancelLabel: 'Giữ lựa chọn cũ',
        tone: 'primary'
      });
      if (!confirmed) {
        app.refresh();
        return;
      }
      if (!app.getSubjectById(subjectId) || !app.getClassById(classId)) {
        app.refresh();
        return;
      }
      oldSelection = findRegisteredSelectionFor(app, subjectId);
    }

    var registeredSelections = app.getRegisteredSelections();
    var conflicts = scheduler.findScheduleConflictsForCandidate(candidateSelection, registeredSelections);
    if (conflicts.length > 0) {
      app.refresh(); // reset the checkbox before showing the warning
      openConflictModal(app, candidateSelection, conflicts, registeredSelections, { oldSelection: oldSelection });
      return;
    }

    app.state.registrations[subjectId] = { classId: classId, practiceGroupId: groupId };
    app.commit({ dataChanged: false });
    if (oldSelection) {
      app.toast('Đã đổi sang "' + selectionLabel(candidateSelection) + '" cho môn ' + subject.name + '.', 'success');
    } else {
      app.toast('Đã đăng ký "' + selectionLabel(candidateSelection) + '" cho môn ' + subject.name + '.', 'success');
    }
  }

  function unregisterSubject(app, subjectId) {
    var subject = app.getSubjectById(subjectId);
    if (!subject) return;
    var currentSelection = findRegisteredSelectionFor(app, subjectId);
    if (!currentSelection) return;
    delete app.state.registrations[subjectId];
    app.commit({ dataChanged: false });
    app.toast('Đã bỏ đăng ký môn ' + subject.name + ' (' + selectionLabel(currentSelection) + ').', 'info');
  }

  function clearRegistrations(app) {
    if (Object.keys(app.state.registrations).length === 0) return;
    app.confirmDialog({
      title: 'Bỏ tất cả đăng ký?',
      message: 'Toàn bộ các môn đã đăng ký sẽ bị bỏ khỏi danh sách và thời khóa biểu. Bạn có thể đăng ký lại sau.',
      confirmLabel: 'Bỏ tất cả',
      cancelLabel: 'Hủy',
      tone: 'danger'
    }).then(function (confirmed) {
      if (!confirmed) return;
      app.state.registrations = {};
      app.commit({ dataChanged: false });
      app.toast('Đã bỏ toàn bộ đăng ký.', 'info');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Main render                                                         */
  /* ------------------------------------------------------------------ */

  function render(rootEl, app) {
    var state = app.state;

    // Reconcile filter values with current data.
    if (filterState.subjectId && !app.getSubjectById(filterState.subjectId)) filterState.subjectId = '';
    if (filterState.lecturer && !state.classes.some(function (c) { return c.lecturer === filterState.lecturer; })) {
      filterState.lecturer = '';
    }

    var registeredSelections = app.getRegisteredSelections();
    var registeredCount = registeredSelections.length;

    var html = '';
    html += '<div class="register-toolbar card">' +
      '<div class="section-heading">' +
        '<div><h2 class="section-heading__title">Danh sách lớp &amp; đăng ký</h2>' +
        '<p class="section-heading__desc">Mỗi môn đăng ký một lựa chọn (lớp, tổ thực hành). Lý thuyết học chung cả lớp; phần thực hành chọn theo tổ. Hệ thống kiểm tra trùng lịch và gợi ý tổ khác cùng lớp khi cần.</p></div>' +
      '</div>' +
      '<div class="registered-summary">' +
        '<div class="registered-summary__header">' +
          '<h3 class="registered-summary__title">Đã đăng ký (' + registeredCount + ' môn)</h3>' +
          (registeredCount > 0
            ? '<button type="button" class="btn btn--sm btn--danger" data-action="clear-registrations">Xóa tất cả</button>'
            : '') +
        '</div>' +
        (registeredCount > 0
          ? '<div class="registered-chips">' + registeredSelections.map(function (selection) {
              var cls = selection.classSection;
              var subject = app.getSubjectById(cls.subjectId);
              return '<span class="registered-chip">' +
                '<span class="registered-chip__text"><strong>' + esc(subject ? subject.name : cls.subjectId) + '</strong> — ' +
                  esc(selectionLabel(selection)) + ' <span class="muted">(GV ' + esc(cls.lecturer) + ', nhóm ' + esc(cls.group) + ')</span></span>' +
                '<button type="button" class="registered-chip__remove" data-action="unregister-subject" data-subject-id="' + esc(cls.subjectId) + '" aria-label="Bỏ đăng ký môn ' + esc(subject ? subject.name : '') + '" title="Bỏ đăng ký môn này">×</button>' +
                '</span>';
            }).join('') + '</div>'
          : '<p class="muted registered-summary__empty">Chưa đăng ký môn nào. Hãy tick vào một lựa chọn lớp/tổ bên dưới để bắt đầu.</p>') +
      '</div>' +
      '</div>';

    if (state.classes.length === 0) {
      html += '<div class="card empty-state register-empty">' +
        '<div class="empty-state__title">Chưa có lớp học nào để đăng ký</div>' +
        '<div class="empty-state__desc">Hãy thêm môn học và lớp học phần ở tab Nhập môn &amp; lớp, hoặc nạp dữ liệu mẫu để bắt đầu ngay.</div>' +
        '<div class="empty-state__actions">' +
          '<button type="button" class="btn btn--primary" data-action="go-manage">Đến tab Nhập môn &amp; lớp</button>' +
        '</div>' +
      '</div>';
      rootEl.innerHTML = html;
      assignHandlers(rootEl, app);
      return;
    }

    // Filter bar
    var lecturerSet = {};
    state.classes.forEach(function (c) { lecturerSet[c.lecturer] = true; });
    var lecturers = Object.keys(lecturerSet).sort(function (a, b) { return a.localeCompare(b, 'vi'); });
    var hasActiveFilters = !!(filterState.subjectId || filterState.lecturer || filterState.query || filterState.onlyNonConflicting);

    html += '<div class="filter-bar card">' +
      '<div class="filter-grid">' +
        '<div class="field">' +
          '<label class="field__label" for="filter-subject">Lọc theo môn</label>' +
          '<select class="select" id="filter-subject" data-filter="subject">' +
            '<option value="">Tất cả môn học</option>' +
            state.subjects.map(function (s) {
              return '<option value="' + esc(s.id) + '"' + (filterState.subjectId === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field__label" for="filter-lecturer">Lọc theo giảng viên</label>' +
          '<select class="select" id="filter-lecturer" data-filter="lecturer">' +
            '<option value="">Tất cả giảng viên</option>' +
            lecturers.map(function (name) {
              return '<option value="' + esc(name) + '"' + (filterState.lecturer === name ? ' selected' : '') + '>' + esc(name) + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="field filter-grid__search">' +
          '<label class="field__label" for="filter-query">Tìm kiếm nhanh</label>' +
          '<input class="input" id="filter-query" type="search" data-filter="query" value="' + esc(filterState.query) + '" placeholder="Tên lớp, nhóm, tổ, giảng viên…" autocomplete="off">' +
        '</div>' +
        '<div class="field filter-grid__check">' +
          '<label class="checkbox-item filter-check-label">' +
            '<input class="checkbox" type="checkbox" data-filter="only-nonconflicting"' + (filterState.onlyNonConflicting ? ' checked' : '') + '>' +
            '<span>Chỉ hiện lựa chọn không trùng với lịch hiện tại</span>' +
          '</label>' +
        '</div>' +
      '</div>' +
      (hasActiveFilters
        ? '<div class="filter-bar__footer"><span class="muted">Đang áp dụng bộ lọc.</span><button type="button" class="btn btn--sm btn--ghost" data-action="clear-filters">Xóa bộ lọc</button></div>'
        : '') +
      '</div>';

    // Filtered selection list grouped by subject
    var queryKey = utils.normalizeForSearch(filterState.query);
    var visibleTotal = 0;
    var groupsHtml = '';
    state.subjects.forEach(function (subject) {
      if (filterState.subjectId && subject.id !== filterState.subjectId) return;
      var subjectClasses = state.classes.filter(function (c) { return c.subjectId === subject.id; });
      if (subjectClasses.length === 0) return;
      var filtered = [];
      subjectClasses.forEach(function (cls) {
        if (filterState.lecturer && cls.lecturer !== filterState.lecturer) return;
        scheduler.listClassSelections(cls).forEach(function (selection) {
          var groupId = selection.practiceGroupId;
          var group = scheduler.getPracticeGroup(cls, groupId);
          var groupText = group ? [group.name, group.gv || ''].join(' ') : '';
          if (queryKey) {
            var haystack = [cls.className, cls.group, cls.lecturer, groupText]
              .map(utils.normalizeForSearch).join(' ');
            if (haystack.indexOf(queryKey) === -1) return;
          }
          var isReg = sameSelection(
            registeredSelections.find(function (s) { return s.classSection.subjectId === subject.id; }) || null,
            cls,
            groupId
          );
          var conflicts = scheduler.findScheduleConflictsForCandidate(selection, registeredSelections);
          if (filterState.onlyNonConflicting && !isReg && conflicts.length > 0) return;
          filtered.push({ cls: cls, groupId: groupId, isReg: isReg, conflicts: conflicts });
        });
      });
      if (filtered.length === 0) return;
      visibleTotal += filtered.length;
      groupsHtml += '<section class="subject-group" data-subject-group="' + esc(subject.id) + '">' +
        '<div class="subject-group__header">' +
          '<div class="subject-group__title-row">' +
            '<h3 class="subject-group__title">' + esc(subject.name) + '</h3>' +
            (subject.code ? '<span class="badge badge--code">' + esc(subject.code) + '</span>' : '') +
          '</div>' +
          '<div class="subject-group__meta">' + filtered.length + ' lựa chọn (lớp, tổ)' +
            (typeof subject.so_tc === 'number' ? ' · ' + esc(String(subject.so_tc)) + ' TC' : '') +
            ' · Mỗi môn chỉ chọn 1 lựa chọn</div>' +
        '</div>' +
        '<div class="class-card-grid">' + filtered.map(function (entry) {
          var cls = entry.cls;
          var groupId = entry.groupId;
          var isReg = entry.isReg;
          var hasConflicts = !isReg && entry.conflicts.length > 0;
          var label = groupLabel(cls, groupId);
          return '<article class="class-card' + (isReg ? ' class-card--registered' : '') + (hasConflicts ? ' class-card--conflict' : '') + '" data-class-card="' + esc(cls.id) + '" data-practice-group-id="' + esc(groupId || '') + '">' +
            '<div class="class-card__top">' +
              '<label class="class-card__check checkbox-item">' +
                '<input class="checkbox" type="checkbox" data-register-class data-subject-id="' + esc(subject.id) + '" data-class-id="' + esc(cls.id) + '" data-practice-group-id="' + esc(groupId || '') + '"' + (isReg ? ' checked' : '') + ' aria-label="Đăng ký ' + esc(cls.className + (label ? ' — ' + label : '')) + '">' +
                '<span class="class-card__check-label">' + (isReg ? 'Đang đăng ký' : 'Đăng ký lựa chọn này') + '</span>' +
              '</label>' +
              (isReg ? '<span class="chip chip--registered">Đã đăng ký</span>' : '') +
              (hasConflicts ? '<span class="chip chip--warning">Có trùng lịch</span>' : '') +
            '</div>' +
            '<div class="class-card__title">' + esc(cls.className) +
              (label ? ' <span class="badge badge--muted">' + esc(label) + '</span>' : '') + '</div>' +
            classMetaHtml(cls, app, groupId) +
            '<div class="class-card__schedule">' + renderSelectionSchedule(cls, groupId) + '</div>' +
            (hasConflicts ? '<div class="conflict-hint">' + esc(conflictHintText(entry.conflicts)) + '</div>' : '') +
            '</article>';
        }).join('') + '</div>' +
        '</section>';
    });

    if (visibleTotal === 0) {
      html += '<div class="card empty-state register-empty">' +
        '<div class="empty-state__title">Không có lựa chọn phù hợp với bộ lọc</div>' +
        '<div class="empty-state__desc">Thử bỏ bớt điều kiện lọc hoặc xóa ô tìm kiếm để xem tất cả lớp học phần.</div>' +
        '<div class="empty-state__actions">' +
          '<button type="button" class="btn btn--primary" data-action="clear-filters">Xóa bộ lọc</button>' +
          '<button type="button" class="btn btn--secondary" data-action="go-manage">Đến tab Nhập môn &amp; lớp</button>' +
        '</div>' +
      '</div>';
    } else {
      html += groupsHtml;
    }

    rootEl.innerHTML = html;
    assignHandlers(rootEl, app);

    if (focusSearch) {
      focusSearch = false;
      var input = rootEl.querySelector('[data-filter="query"]');
      if (input && typeof input.focus === 'function') {
        input.focus();
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (err) { /* not all inputs support */ }
      }
    }
  }

  function assignHandlers(rootEl, app) {
    rootEl.onclick = function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      var actionEl = target.closest('[data-action]');
      if (!actionEl) return;
      var action = actionEl.getAttribute('data-action');
      if (action === 'unregister-subject') {
        event.preventDefault();
        unregisterSubject(app, actionEl.getAttribute('data-subject-id'));
        return;
      }
      if (action === 'clear-registrations') {
        event.preventDefault();
        clearRegistrations(app);
        return;
      }
      if (action === 'clear-filters') {
        event.preventDefault();
        filterState.subjectId = '';
        filterState.lecturer = '';
        filterState.query = '';
        filterState.onlyNonConflicting = false;
        render(rootEl, app);
        return;
      }
      if (action === 'go-manage') {
        event.preventDefault();
        app.switchTab('manage');
        return;
      }
      if (action === 'go-strategies') {
        event.preventDefault();
        app.switchTab('strategies');
      }
    };

    rootEl.onchange = function (event) {
      var target = event.target;
      if (!target || !target.matches) return;
      if (target.matches('[data-filter="subject"]')) {
        filterState.subjectId = target.value;
        render(rootEl, app);
        return;
      }
      if (target.matches('[data-filter="lecturer"]')) {
        filterState.lecturer = target.value;
        render(rootEl, app);
        return;
      }
      if (target.matches('[data-filter="only-nonconflicting"]')) {
        filterState.onlyNonConflicting = !!target.checked;
        render(rootEl, app);
        return;
      }
      if (target.matches('[data-register-class]')) {
        handleRegisterToggle(event, rootEl, app);
      }
    };

    rootEl.oninput = function (event) {
      var target = event.target;
      if (target && target.matches && target.matches('[data-filter="query"]')) {
        filterState.query = target.value;
        focusSearch = true;
        render(rootEl, app);
      }
    };
  }

  ui.register = { render: render };
}());
