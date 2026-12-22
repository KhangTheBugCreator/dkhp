/* ui-manage.js — Tab 1: Subject & Class CRUD, dynamic theory/practice timelines, seed/import/export.
 * Owner: ui-manage-register. Depends on utils, scheduler, storage, seed and app helpers.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};
  var utils = ScheduleApp.utils;
  var scheduler = ScheduleApp.scheduler;
  var storage = ScheduleApp.storage;
  var seed = ScheduleApp.seed;
  var ui = ScheduleApp.ui = ScheduleApp.ui || {};

  var esc = utils.escapeHtml;
  var STAGE_SHORT = utils.STAGE_SHORT_LABELS;

  var uiState = {
    subjectEditor: null,
    classEditor: null,
    focus: null
  };

  /* ------------------------------------------------------------------ */
  /* Small rendering helpers                                             */
  /* ------------------------------------------------------------------ */

  function formatTimelineLine(t, options) {
    var opts = options || {};
    var stage = t.stage === 'practice' ? 'practice' : 'theory';
    var weekdayLabel = utils.getWeekdayLabel(t.weekday);
    var sessionLabel = utils.getSessionLabel(t.session);
    var dateText = opts.fullDates === false
      ? utils.formatDateRangeShort(t.startDate, t.endDate)
      : utils.formatDateRangeFull(t.startDate, t.endDate);
    return '<div class="schedule-line schedule-line--' + stage + '">' +
      '<span class="stage-badge stage-badge--' + stage + '">' + esc(STAGE_SHORT[stage]) + '</span>' +
      '<span class="schedule-line__text"><strong>' + esc(weekdayLabel) + '</strong> · ' + esc(sessionLabel) +
      ' · Tiết ' + esc(String(t.periodStart)) + '–' + esc(String(t.periodEnd)) + '</span>' +
      '<span class="schedule-line__dates">' + esc(dateText) + '</span>' +
      '</div>';
  }

  function renderTimelineLines(timelines, options) {
    var list = Array.isArray(timelines) ? timelines : [];
    if (list.length === 0) return '';
    return list.map(function (t) { return formatTimelineLine(t, options); }).join('');
  }

  function renderClassSchedule(cls, options) {
    var html = '';
    var theory = Array.isArray(cls.theoryTimelines) ? cls.theoryTimelines : [];
    if (theory.length > 0) {
      html += '<div class="class-summary__group">' +
        '<div class="class-summary__group-title"><span class="stage-badge stage-badge--theory">' +
        esc(STAGE_SHORT.theory) + '</span> Lý thuyết (cả lớp)</div>' +
        renderTimelineLines(theory, options) + '</div>';
    }
    var groups = scheduler.getPracticeGroups(cls);
    for (var i = 0; i < groups.length; i += 1) {
      var group = groups[i];
      var timelines = Array.isArray(group.timelines) ? group.timelines : [];
      html += '<div class="class-summary__group" data-practice-group-label="' + esc(group.id) + '">' +
        '<div class="class-summary__group-title"><span class="stage-badge stage-badge--practice">' +
        esc(STAGE_SHORT.practice) + '</span> ' + esc(group.name || group.id) +
        (group.gv ? ' <span class="muted">· GV ' + esc(group.gv) + '</span>' : '') +
        (group.room ? ' <span class="muted">· Phòng ' + esc(group.room) + '</span>' : '') +
        (typeof group.sl_cl === 'number'
          ? ' <span class="muted">· SL còn ' + esc(String(group.sl_cl)) +
            (typeof group.sl_cp === 'number' ? '/' + esc(String(group.sl_cp)) : '') + '</span>'
          : '') +
        (typeof group.sl_cl === 'number' && group.sl_cl <= 0 ? ' <span class="badge badge--warning">Hết chỗ</span>' : '') +
        '</div>' +
        (timelines.length > 0
          ? renderTimelineLines(timelines, options)
          : '<div class="muted">Tổ này chưa có khoảng lịch thực hành.</div>') +
        '</div>';
    }
    if (!html) return '<div class="muted">Chưa có khoảng lịch.</div>';
    return html;
  }

  function renderErrorList(errors, formatter) {
    if (!errors || errors.length === 0) return '';
    var items = errors.map(function (err) {
      return '<li>' + esc(formatter ? formatter(err) : (err && err.message ? err.message : String(err))) + '</li>';
    }).join('');
    return '<div class="form-errors" role="alert">' +
      '<div class="form-errors__title">Vui lòng kiểm tra lại thông tin:</div>' +
      '<ul>' + items + '</ul></div>';
  }

  function formatClassError(err) {
    if (!err) return '';
    var groupPrefix = '';
    if (typeof err.groupIndex === 'number') {
      groupPrefix = 'Tổ ' + (err.groupName || ('#' + (err.groupIndex + 1))) + ' – ';
    }
    if (err.timelineStage && typeof err.timelineIndex === 'number') {
      return groupPrefix + utils.getStageLabel(err.timelineStage) + ' – dòng ' +
        (err.timelineIndex + 1) + ': ' + err.message;
    }
    return groupPrefix + (err.message || String(err));
  }

  function describeInternalConflict(conflict) {
    var a = conflict.a || {};
    var b = conflict.b || {};
    var aLabel = utils.getStageLabel(a.stage);
    var bLabel = utils.getStageLabel(b.stage);
    if (conflict.aGroupName) aLabel += ' ' + conflict.aGroupName;
    if (conflict.bGroupName) bLabel += ' ' + conflict.bGroupName;
    return aLabel + ' (tiết ' + a.periodStart + '–' + a.periodEnd + ') × ' + bLabel +
      ' (tiết ' + b.periodStart + '–' + b.periodEnd + '): ' + conflict.weekdayLabel +
      ', trùng ' + conflict.occurrenceCount + ' buổi (' +
      utils.formatDateVN(conflict.firstHit) + ' → ' + utils.formatDateVN(conflict.lastHit) + ').';
  }

  function describeInternalConflicts(conflicts) {
    var lines = conflicts.map(function (c, i) { return (i + 1) + '. ' + describeInternalConflict(c); });
    return 'Lớp học có các khoảng lịch tự trùng nhau:\n' + lines.join('\n') +
      '\n\nBạn vẫn muốn lưu lớp này không?';
  }

  function fieldErrorClass(errors, field) {
    if (!errors || !errors.length) return '';
    return errors.some(function (e) { return e.field === field; }) ? ' is-invalid' : '';
  }

  function getSubject(app, id) {
    return app.state.subjects.find(function (s) { return s.id === id; }) || null;
  }

  function getClass(app, id) {
    return app.state.classes.find(function (c) { return c.id === id; }) || null;
  }

  function emptyClassDraft(subjectId) {
    return {
      id: utils.uid('cls'),
      subjectId: subjectId,
      lecturer: '',
      group: '',
      className: '',
      theoryTimelines: [],
      practiceGroups: []
    };
  }

  function cloneClassForEdit(cls) {
    var copy = utils.deepClone(cls);
    copy.theoryTimelines = Array.isArray(copy.theoryTimelines) ? copy.theoryTimelines : [];
    copy.practiceGroups = Array.isArray(copy.practiceGroups) ? copy.practiceGroups : [];
    copy.practiceGroups.forEach(function (group) {
      if (!group || typeof group !== 'object') return;
      group.timelines = Array.isArray(group.timelines) ? group.timelines : [];
    });
    // Preserve optional metadata
    copy.sl_dk = copy.sl_dk;
    copy.sl_cp = copy.sl_cp;
    copy.sl_cl = copy.sl_cl;
    copy.room = copy.room;
    copy.gv = copy.gv;
    return copy;
  }

  function cloneClassForDuplicate(cls) {
    var copy = cloneClassForEdit(cls);
    copy.id = utils.uid('cls');
    copy.className = (copy.className || '') + ' (bản sao)';
    copy.sl_dk = copy.sl_dk;
    copy.sl_cp = copy.sl_cp;
    copy.sl_cl = copy.sl_cl;
    copy.room = copy.room;
    copy.gv = copy.gv;
    copy.theoryTimelines = copy.theoryTimelines.map(function (t) {
      var copyT = Object.assign({}, t);
      copyT.id = utils.uid('tl');
      return copyT;
    });
    copy.practiceGroups = copy.practiceGroups.map(function (group) {
      var copyGroup = Object.assign({}, group);
      copyGroup.id = utils.uid('pg');
      copyGroup.timelines = (Array.isArray(group.timelines) ? group.timelines : []).map(function (t) {
        var copyT = Object.assign({}, t);
        copyT.id = utils.uid('tl');
        return copyT;
      });
      // Preserve optional group metadata
      copyGroup.gv = group.gv;
      copyGroup.room = group.room;
      return copyGroup;
    });
    return copy;
  }

  /* ------------------------------------------------------------------ */
  /* Form syncing                                                        */
  /* ------------------------------------------------------------------ */

  function readTimelineRows(panel, stage) {
    var rows = panel ? panel.querySelectorAll('[data-timeline-row]') : [];
    var out = [];
    for (var i = 0; i < rows.length; i += 1) {
      var row = rows[i];
      function val(field) {
        var el = row.querySelector('[data-tl="' + field + '"]');
        return el ? el.value : '';
      }
      out.push({
        id: row.getAttribute('data-timeline-id') || utils.uid('tl'),
        stage: stage,
        startDate: val('startDate') || '',
        endDate: val('endDate') || '',
        weekday: Number(val('weekday')),
        session: val('session') || 'morning',
        periodStart: Number(val('periodStart')),
        periodEnd: Number(val('periodEnd'))
      });
    }
    return out;
  }

  function syncClassForm(rootEl) {
    var editor = uiState.classEditor;
    if (!editor) return;
    ['lecturer', 'group', 'className'].forEach(function (field) {
      var el = rootEl.querySelector('[data-class-field="' + field + '"]');
      if (el) editor.draft[field] = el.value;
    });
    // Preserve optional metadata: sl_dk, sl_cp, sl_cl
    if (editor.draft.sl_dk === undefined) {
      var slDkEl = rootEl.querySelector('[data-class-field="sl_dk"]');
      if (slDkEl) editor.draft.sl_dk = slDkEl ? Number(slDkEl.value) : undefined;
    }
    if (editor.draft.sl_cp === undefined) {
      var slCpEl = rootEl.querySelector('[data-class-field="sl_cp"]');
      if (slCpEl) editor.draft.sl_cp = slCpEl ? Number(slCpEl.value) : undefined;
    }
    if (editor.draft.sl_cl === undefined) {
      var slClEl = rootEl.querySelector('[data-class-field="sl_cl"]');
      if (slClEl) editor.draft.sl_cl = slClEl ? Number(slClEl.value) : undefined;
    }
    var theoryPanel = rootEl.querySelector('[data-timeline-panel="theory"]');
    editor.draft.theoryTimelines = readTimelineRows(theoryPanel, 'theory');
    var previousGroups = {};
    (editor.draft.practiceGroups || []).forEach(function (g) {
      if (g && g.id) previousGroups[g.id] = g;
    });
    var groupEls = rootEl.querySelectorAll('[data-practice-group]');
    var groups = [];
    for (var i = 0; i < groupEls.length; i += 1) {
      var groupEl = groupEls[i];
      var nameEl = groupEl.querySelector('[data-group-field="name"]');
      var gvEl = groupEl.querySelector('[data-group-field="gv"]');
      var roomEl = groupEl.querySelector('[data-group-field="room"]');
      var groupId = groupEl.getAttribute('data-practice-group') || utils.uid('pg');
      var previous = previousGroups[groupId] || {};
      var groupDraft = {
        id: groupId,
        name: nameEl ? nameEl.value : '',
        gv: gvEl ? gvEl.value : '',
        room: roomEl ? roomEl.value : '',
        timelines: readTimelineRows(groupEl.querySelector('[data-practice-group-timelines]'), 'practice')
      };
      if (previous.sl_cl !== undefined) groupDraft.sl_cl = previous.sl_cl;
      if (previous.sl_cp !== undefined) groupDraft.sl_cp = previous.sl_cp;
      groups.push(groupDraft);
    }
    editor.draft.practiceGroups = groups;
    editor.draft.subjectId = editor.subjectId;
  }

  function buildCandidateFromDraft(editor) {
    function cleanTimelines(list, stage) {
      return (list || []).map(function (t) {
        return {
          id: typeof t.id === 'string' ? t.id.trim() : t.id,
          stage: stage,
          startDate: typeof t.startDate === 'string' ? t.startDate.trim() : t.startDate,
          endDate: typeof t.endDate === 'string' ? t.endDate.trim() : t.endDate,
          weekday: Number(t.weekday),
          session: t.session,
          periodStart: Number(t.periodStart),
          periodEnd: Number(t.periodEnd)
        };
      });
    }
    var groups = (editor.draft.practiceGroups || []).map(function (group) {
      var cleaned = {
        id: typeof group.id === 'string' ? group.id.trim() : group.id,
        name: String(group.name || '').trim(),
        timelines: cleanTimelines(group.timelines, 'practice')
      };
      var gv = String(group.gv || '').trim();
      if (gv) cleaned.gv = gv;
      var room = String(group.room || '').trim();
      if (room) cleaned.room = room;
      if (typeof group.sl_cl === 'number' && isFinite(group.sl_cl)) cleaned.sl_cl = group.sl_cl;
      if (typeof group.sl_cp === 'number' && isFinite(group.sl_cp)) cleaned.sl_cp = group.sl_cp;
      return cleaned;
    });
    var candidate = {
      id: typeof editor.draft.id === 'string' ? editor.draft.id.trim() : editor.draft.id,
      subjectId: editor.subjectId,
      lecturer: String(editor.draft.lecturer || '').trim(),
      group: String(editor.draft.group || '').trim(),
      className: String(editor.draft.className || '').trim(),
      theoryTimelines: cleanTimelines(editor.draft.theoryTimelines, 'theory'),
      practiceGroups: groups
    };
    if (typeof editor.draft.sl_dk === 'number' && isFinite(editor.draft.sl_dk)) candidate.sl_dk = editor.draft.sl_dk;
    if (typeof editor.draft.sl_cp === 'number' && isFinite(editor.draft.sl_cp)) candidate.sl_cp = editor.draft.sl_cp;
    if (typeof editor.draft.sl_cl === 'number' && isFinite(editor.draft.sl_cl)) candidate.sl_cl = editor.draft.sl_cl;
    return candidate;
  }

  /* ------------------------------------------------------------------ */
  /* Class editor rendering                                              */
  /* ------------------------------------------------------------------ */

  function periodOptions(range, selected) {
    var options = [];
    for (var p = range.min; p <= range.max; p += 1) {
      options.push('<option value="' + p + '"' + (Number(selected) === p ? ' selected' : '') + '>' + p + '</option>');
    }
    return options.join('');
  }

  function renderTimelineRow(stage, t, index, editor, groupId, groupIndex) {
    var range = utils.getPeriodsFor(stage, t.session) || utils.getPeriodsFor(stage, 'morning');
    var weekdayOptions = utils.WEEKDAY_ORDER.map(function (w) {
      return '<option value="' + w + '"' + (Number(t.weekday) === w ? ' selected' : '') + '>' +
        esc(utils.getWeekdayLabel(w)) + '</option>';
    }).join('');
    var sessionOptions = ['morning', 'afternoon'].map(function (s) {
      return '<option value="' + s + '"' + (t.session === s ? ' selected' : '') + '>' +
        esc(utils.getSessionLabel(s)) + '</option>';
    }).join('');
    var rowErrors = (editor.errors || []).filter(function (e) {
      if (e.timelineStage !== stage || e.timelineIndex !== index) return false;
      if (typeof groupIndex === 'number') return e.groupIndex === groupIndex;
      return e.groupIndex === undefined;
    });
    var errorHtml = rowErrors.length
      ? '<div class="timeline-row__errors">' + rowErrors.map(function (e) {
          return '<div class="field__error">' + esc(e.message) + '</div>';
        }).join('') + '</div>'
      : '';

    return '<div class="timeline-row" data-timeline-row data-timeline-id="' + esc(t.id) + '">' +
      '<div class="timeline-row__index" aria-hidden="true">' + (index + 1) + '</div>' +
      '<div class="timeline-row__fields">' +
        '<label class="timeline-field"><span>Từ ngày <em>*</em></span>' +
          '<input class="input" type="date" data-tl="startDate" value="' + esc(t.startDate || '') + '"></label>' +
        '<label class="timeline-field"><span>Đến ngày <em>*</em></span>' +
          '<input class="input" type="date" data-tl="endDate" value="' + esc(t.endDate || '') + '"></label>' +
        '<label class="timeline-field"><span>Thứ</span>' +
          '<select class="select" data-tl="weekday">' + weekdayOptions + '</select></label>' +
        '<label class="timeline-field"><span>Buổi</span>' +
          '<select class="select" data-tl="session">' + sessionOptions + '</select></label>' +
        '<label class="timeline-field"><span>Tiết bắt đầu</span>' +
          '<select class="select" data-tl="periodStart">' + periodOptions(range, t.periodStart) + '</select></label>' +
        '<label class="timeline-field"><span>Tiết kết thúc</span>' +
          '<select class="select" data-tl="periodEnd">' + periodOptions(range, t.periodEnd) + '</select></label>' +
      '</div>' +
      '<button type="button" class="timeline-row__remove btn btn--ghost btn--icon" data-remove-timeline="' + stage +
        '"' + (groupId ? ' data-group-id="' + esc(groupId) + '"' : '') +
        ' data-index="' + index + '" title="Xóa khoảng lịch" aria-label="Xóa khoảng lịch ' + (index + 1) + '">×</button>' +
      errorHtml +
      '</div>';
  }

  function renderTimelinePanel(stage, draft, editor) {
    var label = utils.getStageLabel(stage);
    var rows = stage === 'theory' ? draft.theoryTimelines : [];
    var hint = 'Sáng: tiết 1–5 · Chiều: tiết 6–10';
    var short = STAGE_SHORT[stage];
    var rowsHtml = rows.length
      ? rows.map(function (t, i) { return renderTimelineRow(stage, t, i, editor); }).join('')
      : '<div class="timeline-empty">Chưa có khoảng lịch ' + esc(label.toLowerCase()) +
        '. Bấm nút <strong>+ Thêm khoảng lịch</strong> để thêm.</div>';

    return '<section class="timeline-panel timeline-panel--' + stage + '" data-timeline-panel="' + stage + '">' +
      '<div class="timeline-panel__header">' +
        '<div>' +
          '<h4 class="timeline-panel__title"><span class="stage-badge stage-badge--' + stage + '">' + esc(short) + '</span> ' + esc(label) + '</h4>' +
          '<p class="timeline-panel__hint">' + esc(hint) + ' · Mỗi dòng là một khoảng ngày học theo thứ hàng tuần. Có thể để trống nếu môn không có phần này.</p>' +
        '</div>' +
        '<button type="button" class="timeline-add-btn" data-add-timeline="' + stage + '" aria-label="Thêm khoảng lịch ' + esc(label) + '">' +
          '<span class="timeline-add-btn__plus" aria-hidden="true">+</span> Thêm khoảng lịch' +
        '</button>' +
      '</div>' +
      '<div class="timeline-rows">' + rowsHtml + '</div>' +
      '</section>';
  }

  function renderPracticeGroupPanel(group, groupIndex, editor) {
    var rows = Array.isArray(group.timelines) ? group.timelines : [];
    var groupErrors = (editor.errors || []).filter(function (e) {
      return e.groupIndex === groupIndex && !(e.timelineStage && typeof e.timelineIndex === 'number');
    });
    var errorHtml = groupErrors.length
      ? '<div class="form-errors" role="alert">' + groupErrors.map(function (e) {
          return '<div class="field__error">' + esc(e.message) + '</div>';
        }).join('') + '</div>'
      : '';
    var rowsHtml = rows.length
      ? rows.map(function (t, i) {
          return renderTimelineRow('practice', t, i, editor, group.id, groupIndex);
        }).join('')
      : '<div class="timeline-empty">Tổ này chưa có khoảng lịch thực hành. Bấm nút ' +
        '<strong>+ Thêm khoảng lịch</strong> để thêm.</div>';
    var slHtml = '';
    if (typeof group.sl_cl === 'number' || typeof group.sl_cp === 'number') {
      var slFull = typeof group.sl_cl === 'number' && group.sl_cl <= 0;
      slHtml = '<div class="practice-group__meta">' +
        '<span>SL còn: <strong>' + esc(String(group.sl_cl !== undefined ? group.sl_cl : '—')) + '</strong>' +
        (typeof group.sl_cp === 'number' ? ' / ' + esc(String(group.sl_cp)) : '') + '</span>' +
        (slFull ? ' <span class="badge badge--warning">Hết chỗ</span>' : '') +
        '</div>';
    }

    return '<div class="practice-group" data-practice-group="' + esc(group.id) + '">' +
      '<div class="practice-group__header">' +
        '<div class="form-grid form-grid--2">' +
          '<div class="field"><label class="field__label" for="group-name-' + esc(group.id) + '">Tên tổ <span class="required">*</span></label>' +
            '<input class="input" id="group-name-' + esc(group.id) + '" type="text" data-group-field="name" value="' + esc(group.name || '') + '" placeholder="VD: Tổ 1" autocomplete="off"></div>' +
          '<div class="field"><label class="field__label" for="group-gv-' + esc(group.id) + '">Giảng viên tổ <span class="field__optional">(tùy chọn)</span></label>' +
            '<input class="input" id="group-gv-' + esc(group.id) + '" type="text" data-group-field="gv" value="' + esc(group.gv || '') + '" placeholder="VD: Nguyễn Văn A" autocomplete="off"></div>' +
          '<div class="field"><label class="field__label" for="group-room-' + esc(group.id) + '">Phòng <span class="field__optional">(tùy chọn)</span></label>' +
            '<input class="input" id="group-room-' + esc(group.id) + '" type="text" data-group-field="room" value="' + esc(group.room || '') + '" placeholder="VD: D71.105" autocomplete="off"></div>' +
        '</div>' +
        '<button type="button" class="btn btn--sm btn--ghost btn--danger-text" data-action="remove-practice-group" data-group-id="' + esc(group.id) + '">Xóa tổ</button>' +
      '</div>' +
      slHtml +
      errorHtml +
      '<section class="timeline-panel timeline-panel--practice" data-practice-group-timelines>' +
        '<div class="timeline-panel__header">' +
          '<div>' +
            '<h4 class="timeline-panel__title"><span class="stage-badge stage-badge--practice">' + esc(STAGE_SHORT.practice) + '</span> Khoảng lịch của ' + esc(group.name || 'tổ') + '</h4>' +
            '<p class="timeline-panel__hint">Sáng: tiết 1–5 · Chiều: tiết 6–10 · Lịch lý thuyết học chung cả lớp; mỗi tổ có lịch thực hành riêng.</p>' +
          '</div>' +
          '<button type="button" class="timeline-add-btn" data-add-timeline="practice" data-group-id="' + esc(group.id) + '" aria-label="Thêm khoảng lịch thực hành cho ' + esc(group.name || 'tổ') + '">' +
            '<span class="timeline-add-btn__plus" aria-hidden="true">+</span> Thêm khoảng lịch' +
          '</button>' +
        '</div>' +
        '<div class="timeline-rows">' + rowsHtml + '</div>' +
      '</section>' +
      '</div>';
  }

  function renderClassEditor(app, subject) {
    var editor = uiState.classEditor;
    var draft = editor.draft;
    var title = editor.kind === 'edit' ? 'Sửa lớp học' : (editor.kind === 'duplicate' ? 'Nhân bản lớp học' : 'Thêm lớp học');
    var warningHtml = editor.warning
      ? '<div class="notice notice--warning" role="alert">' + esc(editor.warning) + '</div>'
      : '';

    return '<form class="class-editor" data-class-form novalidate>' +
      '<div class="class-editor__header">' +
        '<div>' +
          '<h3 class="class-editor__title">' + esc(title) + '</h3>' +
          '<p class="muted">Môn: <strong>' + esc(subject.name) + '</strong>' + (subject.code ? ' (' + esc(subject.code) + ')' : '') + '</p>' +
        '</div>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="cancel-class-editor">Hủy</button>' +
      '</div>' +
      '<div class="class-editor__body">' +
        renderErrorList(editor.errors || [], formatClassError) +
        warningHtml +
        '<div class="form-grid form-grid--2">' +
          '<div class="field"><label class="field__label" for="class-lecturer">Giảng viên <span class="required">*</span></label>' +
            '<input class="input' + fieldErrorClass(editor.errors, 'lecturer') + '" id="class-lecturer" type="text" data-class-field="lecturer" value="' + esc(draft.lecturer) + '" placeholder="VD: Nguyễn Văn A" autocomplete="off"></div>' +
          '<div class="field"><label class="field__label" for="class-group">Nhóm học <span class="required">*</span></label>' +
            '<input class="input' + fieldErrorClass(editor.errors, 'group') + '" id="class-group" type="text" data-class-field="group" value="' + esc(draft.group) + '" placeholder="VD: 01, N1" autocomplete="off"></div>' +
          '<div class="field"><label class="field__label" for="class-name">Tên lớp mở <span class="required">*</span></label>' +
            '<input class="input' + fieldErrorClass(editor.errors, 'className') + '" id="class-name" type="text" data-class-field="className" value="' + esc(draft.className) + '" placeholder="VD: DA24TTA-TP1" autocomplete="off"></div>' +
        '</div>' +
        '<div class="timeline-panels">' +
          renderTimelinePanel('theory', draft, editor) +
          '<section class="practice-groups">' +
            '<div class="practice-groups__header">' +
              '<div><h4 class="practice-groups__title">Tổ thực hành</h4>' +
              '<p class="timeline-panel__hint">Có thể không có tổ, một tổ hoặc nhiều tổ. Mỗi tổ có lịch thực hành riêng; trùng lịch giữa các tổ cùng lớp được bỏ qua.</p></div>' +
              '<button type="button" class="btn btn--sm btn--secondary" data-action="add-practice-group">+ Thêm tổ thực hành</button>' +
            '</div>' +
            ((draft.practiceGroups || []).length > 0
              ? draft.practiceGroups.map(function (group, gi) {
                  return renderPracticeGroupPanel(group, gi, editor);
                }).join('')
              : '<div class="timeline-empty">Lớp này chưa có tổ thực hành. Bấm <strong>+ Thêm tổ thực hành</strong> nếu lớp có phần thực hành.</div>') +
          '</section>' +
        '</div>' +
        '<div class="form-actions">' +
          '<button type="submit" class="btn btn--primary" data-class-save>Lưu lớp học</button>' +
          '<button type="button" class="btn btn--secondary" data-action="cancel-class-editor">Hủy</button>' +
          '<span class="form-actions__hint muted">Lớp phải có ít nhất một khoảng lịch Lý thuyết hoặc Thực hành (của một tổ).</span>' +
        '</div>' +
      '</div>' +
      '</form>';
  }

  function renderClassRow(app, cls) {
    var scheduleHtml = renderClassSchedule(cls);
    var groups = scheduler.getPracticeGroups(cls);
    var groupNames = groups.map(function (g) { return g.name || g.id; });
    var groupBadges = groups.map(function (g) {
      var slFull = typeof g.sl_cl === 'number' && g.sl_cl <= 0;
      var text = g.name || g.id;
      if (typeof g.sl_cl === 'number') {
        text += ' · SL ' + g.sl_cl + (typeof g.sl_cp === 'number' ? '/' + g.sl_cp : '');
      }
      if (slFull) text += ' · Hết chỗ';
      return '<span class="badge ' + (slFull ? 'badge--warning' : 'badge--muted') + '">' + esc(text) + '</span>';
    }).join('');
    var classSlFull = typeof cls.sl_cl === 'number' && cls.sl_cl <= 0;
    return '<div class="class-row" data-class-row data-class-id="' + esc(cls.id) + '">' +
      '<div class="class-row__main">' +
        '<div class="class-row__title">' +
          '<span class="class-row__class-name">' + esc(cls.className) + '</span>' +
          '<span class="badge badge--muted">Nhóm ' + esc(cls.group) + '</span>' +
          (groups.length > 0
            ? groupBadges
            : '<span class="badge badge--muted badge--empty">Không có tổ TH</span>') +
          (classSlFull ? '<span class="badge badge--warning">Hết chỗ</span>' : '') +
        '</div>' +
        '<div class="class-row__meta">' +
          '<span>GV: <strong>' + esc(cls.lecturer) + '</strong></span>' +
          '<span>Nhóm: ' + esc(cls.group) + '</span>' +
          '<span>Tổ TH: ' + esc(groupNames.length > 0 ? groupNames.join(', ') : 'Không có') + '</span>' +
          (typeof cls.sl_dk === 'number' ? '<span>SL ĐK: ' + esc(String(cls.sl_dk)) + '</span>' : '') +
          (typeof cls.sl_cl === 'number'
            ? '<span>SL còn: ' + esc(String(cls.sl_cl)) +
              (typeof cls.sl_cp === 'number' ? '/' + esc(String(cls.sl_cp)) : '') + '</span>'
            : '') +
        '</div>' +
        '<div class="class-summary">' + scheduleHtml + '</div>' +
      '</div>' +
      '<div class="class-row__actions">' +
        '<button type="button" class="btn btn--sm btn--secondary" data-action="edit-class" data-class-id="' + esc(cls.id) + '">Sửa</button>' +
        '<button type="button" class="btn btn--sm btn--ghost" data-action="duplicate-class" data-class-id="' + esc(cls.id) + '">Nhân bản</button>' +
        '<button type="button" class="btn btn--sm btn--ghost btn--danger-text" data-action="delete-class" data-class-id="' + esc(cls.id) + '">Xóa</button>' +
      '</div>' +
      '</div>';
  }

  function renderSubjectEditor() {
    var editor = uiState.subjectEditor;
    var title = editor.mode === 'edit' ? 'Sửa môn học' : 'Thêm môn học';
    return '<form class="subject-form card" data-subject-form novalidate>' +
      '<div class="section-heading section-heading--compact">' +
        '<div><h2 class="section-heading__title">' + esc(title) + '</h2>' +
        '<p class="section-heading__desc">Tên môn học là duy nhất (không phân biệt hoa/thường). Mã môn là tùy chọn.</p></div>' +
      '</div>' +
      renderErrorList(editor.errors) +
      '<div class="form-grid form-grid--2">' +
        '<div class="field"><label class="field__label" for="subject-name">Tên môn học <span class="required">*</span></label>' +
          '<input class="input' + fieldErrorClass(editor.errors, 'name') + '" id="subject-name" type="text" data-subject-field="name" value="' + esc(editor.name) + '" placeholder="VD: Tích phân A1" autocomplete="off"></div>' +
        '<div class="field"><label class="field__label" for="subject-code">Mã môn học <span class="field__optional">(tùy chọn)</span></label>' +
          '<input class="input' + fieldErrorClass(editor.errors, 'code') + '" id="subject-code" type="text" data-subject-field="code" value="' + esc(editor.code) + '" placeholder="VD: MATH101" autocomplete="off"></div>' +
      '</div>' +
      '<div class="form-actions">' +
        '<button type="submit" class="btn btn--primary">Lưu môn học</button>' +
        '<button type="button" class="btn btn--secondary" data-action="cancel-subject-editor">Hủy</button>' +
      '</div>' +
      '</form>';
  }

  /* ------------------------------------------------------------------ */
  /* Main render                                                         */
  /* ------------------------------------------------------------------ */

  function render(rootEl, app) {
    var state = app.state;

    // Reconcile editor references with current data.
    if (uiState.subjectEditor && uiState.subjectEditor.mode === 'edit' &&
        !getSubject(app, uiState.subjectEditor.id)) {
      uiState.subjectEditor = null;
    }
    if (uiState.classEditor) {
      var editorSubject = getSubject(app, uiState.classEditor.subjectId);
      var editorClass = uiState.classEditor.isNew ? true : getClass(app, uiState.classEditor.draft.id);
      if (!editorSubject || !editorClass) uiState.classEditor = null;
    }

    var hasAnyData = state.subjects.length > 0 || state.classes.length > 0;
    var registeredCount = app.getRegisteredClasses().length;

    var html = '';
    html += '<div class="manage-toolbar card toolbar">' +
      '<div class="toolbar__group">' +
        '<h2 class="section-heading__title">Môn học &amp; lớp học phần</h2>' +
        '<p class="section-heading__desc">Thêm môn, lớp và các khoảng lịch Lý thuyết / Thực hành. Mọi thay đổi được lưu tự động vào trình duyệt.</p>' +
      '</div>' +
      '<div class="toolbar__actions">' +
        '<button type="button" class="btn btn--primary" data-action="seed">Nạp dữ liệu mẫu</button>' +
        '<button type="button" class="btn btn--secondary" data-action="export-json"' + (hasAnyData ? '' : ' disabled') + '>Xuất JSON</button>' +
        '<button type="button" class="btn btn--secondary" data-action="import-tvu-json">Import TVU</button>' +
        '<button type="button" class="btn btn--secondary" data-action="import-raw-tvu">Dán bảng thô TVU</button>' +
        '<button type="button" class="btn btn--secondary" data-action="import-json">Nhập JSON</button>' +
        '<button type="button" class="btn btn--danger" data-action="clear-all"' + (hasAnyData || registeredCount > 0 ? '' : ' disabled') + '>Xóa hết</button>' +
        '<input type="file" accept=".json,application/json" data-import-input hidden aria-hidden="true" tabindex="-1">' +
      '</div>' +
    '</div>';

    if (uiState.subjectEditor) html += renderSubjectEditor();

    html += '<div class="section-heading manage-heading">' +
      '<div>' +
        '<h2 class="section-heading__title">Danh sách môn học</h2>' +
        '<p class="section-heading__desc">' + state.subjects.length + ' môn học · ' + state.classes.length + ' lớp mở' +
          (registeredCount > 0 ? ' · đã đăng ký ' + registeredCount + ' môn' : '') + '</p>' +
      '</div>' +
      '<div class="toolbar__actions">' +
        '<button type="button" class="btn btn--primary" data-action="add-subject">+ Thêm môn học</button>' +
      '</div>' +
    '</div>';

    if (state.subjects.length === 0) {
      html += '<div class="card empty-state">' +
        '<div class="empty-state__title">Chưa có môn học nào</div>' +
        '<div class="empty-state__desc">Bắt đầu bằng cách nạp dữ liệu mẫu để xem đầy đủ các tình huống trùng lịch, hoặc tự thêm môn học và lớp học phần đầu tiên.</div>' +
        '<div class="empty-state__actions">' +
          '<button type="button" class="btn btn--primary" data-action="seed">Nạp dữ liệu mẫu</button>' +
          '<button type="button" class="btn btn--secondary" data-action="add-subject">+ Thêm môn học</button>' +
        '</div>' +
      '</div>';
    } else {
      html += '<div class="subject-list">';
      state.subjects.forEach(function (subject) {
        var classes = state.classes.filter(function (c) { return c.subjectId === subject.id; });
        var registration = state.registrations[subject.id];
        var registeredClassId = registration && typeof registration === 'object' ? registration.classId : registration;
        var registeredClass = registeredClassId ? getClass(app, registeredClassId) : null;
        var registeredGroupName = registeredClass
          ? scheduler.getPracticeGroupName(registeredClass, registration && registration.practiceGroupId)
          : '';
        var isEditingSubject = uiState.subjectEditor && uiState.subjectEditor.mode === 'edit' && uiState.subjectEditor.id === subject.id;
        html += '<article class="subject-card card" data-subject-card data-subject-id="' + esc(subject.id) + '">' +
          '<div class="subject-card__header">' +
            '<div class="subject-card__heading">' +
              '<div class="subject-card__title-row">' +
                '<h3 class="subject-card__title">' + esc(subject.name) + '</h3>' +
                (subject.code ? '<span class="badge badge--code">' + esc(subject.code) + '</span>' : '') +
                '<span class="badge badge--count">' + classes.length + ' lớp</span>' +
                (registeredClass ? '<span class="chip chip--registered">Đã ĐK: ' + esc(registeredClass.className) +
                  (registeredGroupName ? ' — ' + esc(registeredGroupName) : '') + '</span>' : '') +
              '</div>' +
              '<div class="subject-card__meta">' +
                '<span>Mã môn: ' + esc(subject.code || '—') + '</span>' +
                (typeof subject.so_tc === 'number' ? '<span>Số TC: ' + esc(String(subject.so_tc)) + '</span>' : '') +
                '<span>' + classes.length + ' lớp mở</span>' +
                (isEditingSubject ? '<span class="text-muted">Đang sửa môn học</span>' : '') +
              '</div>' +
            '</div>' +
            '<div class="subject-card__actions">' +
              '<button type="button" class="btn btn--sm btn--primary" data-action="add-class" data-subject-id="' + esc(subject.id) + '">+ Thêm lớp</button>' +
              '<button type="button" class="btn btn--sm btn--ghost" data-action="edit-subject" data-subject-id="' + esc(subject.id) + '">Sửa môn</button>' +
              '<button type="button" class="btn btn--sm btn--ghost btn--danger-text" data-action="delete-subject" data-subject-id="' + esc(subject.id) + '">Xóa môn</button>' +
            '</div>' +
          '</div>' +
          '<div class="subject-card__body">' +
            (uiState.classEditor && uiState.classEditor.subjectId === subject.id ? renderClassEditor(app, subject) : '') +
            (classes.length > 0
              ? '<div class="class-list">' + classes.map(function (cls) { return renderClassRow(app, cls); }).join('') + '</div>'
              : '<div class="empty-inline">Môn này chưa có lớp học nào. Bấm <strong>+ Thêm lớp</strong> để tạo lớp đầu tiên.</div>') +
          '</div>' +
        '</article>';
      });
      html += '</div>';
    }

    rootEl.innerHTML = html;

    // Delegated handlers for this tab (assigned, not accumulated).
    rootEl.onclick = function (event) {
      handleClick(event, rootEl, app);
    };
    rootEl.onchange = function (event) {
      handleChange(event, rootEl, app);
    };
    rootEl.onsubmit = function (event) {
      handleSubmit(event, rootEl, app);
    };

    if (uiState.focus) {
      var focusSelector = uiState.focus;
      uiState.focus = null;
      var target = rootEl.querySelector(focusSelector);
      if (target && typeof target.focus === 'function') {
        try { target.focus({ preventScroll: false }); } catch (err) { target.focus(); }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */

  function handleClick(event, rootEl, app) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    var removeTl = target.closest('[data-remove-timeline]');
    if (removeTl) {
      event.preventDefault();
      syncClassForm(rootEl);
      var editor = uiState.classEditor;
      if (!editor) return;
      var stage = removeTl.getAttribute('data-remove-timeline');
      var removeGroupId = removeTl.getAttribute('data-group-id');
      var index = Number(removeTl.getAttribute('data-index'));
      var list = stage === 'theory' ? editor.draft.theoryTimelines : null;
      if (stage !== 'theory' && removeGroupId) {
        var removeGroup = (editor.draft.practiceGroups || []).find(function (g) { return g.id === removeGroupId; });
        if (removeGroup) list = removeGroup.timelines;
      }
      if (!list) return;
      if (index >= 0 && index < list.length) list.splice(index, 1);
      editor.errors = [];
      editor.warning = '';
      render(rootEl, app);
      return;
    }

    var addTl = target.closest('[data-add-timeline]');
    if (addTl) {
      event.preventDefault();
      syncClassForm(rootEl);
      var ed = uiState.classEditor;
      if (!ed) return;
      var stageAdd = addTl.getAttribute('data-add-timeline');
      var addGroupId = addTl.getAttribute('data-group-id');
      var range = utils.getPeriodsFor(stageAdd, 'morning');
      var newTimeline = {
        id: utils.uid('tl'),
        stage: stageAdd,
        startDate: '',
        endDate: '',
        weekday: 1,
        session: 'morning',
        periodStart: range.min,
        periodEnd: range.max
      };
      if (stageAdd === 'theory') {
        ed.draft.theoryTimelines.push(newTimeline);
      } else {
        var group = null;
        if (addGroupId) {
          group = (ed.draft.practiceGroups || []).find(function (g) { return g.id === addGroupId; });
        } else if ((ed.draft.practiceGroups || []).length === 1) {
          group = ed.draft.practiceGroups[0];
        }
        if (!group) return;
        group.timelines.push(newTimeline);
      }
      ed.errors = [];
      ed.warning = '';
      uiState.focus = stageAdd === 'theory'
        ? '[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="startDate"]'
        : '[data-practice-group="' + (addGroupId || (ed.draft.practiceGroups[0] && ed.draft.practiceGroups[0].id)) +
          '"] [data-timeline-row]:last-child [data-tl="startDate"]';
      render(rootEl, app);
      return;
    }

    var actionEl = target.closest('[data-action]');
    if (!actionEl) return;
    var action = actionEl.getAttribute('data-action');

    if (action === 'add-subject') {
      event.preventDefault();
      uiState.subjectEditor = { mode: 'new', id: null, name: '', code: '', errors: [] };
      uiState.focus = '[data-subject-field="name"]';
      render(rootEl, app);
      return;
    }
    if (action === 'edit-subject') {
      event.preventDefault();
      var editId = actionEl.getAttribute('data-subject-id');
      var subject = getSubject(app, editId);
      if (!subject) return;
      uiState.subjectEditor = { mode: 'edit', id: subject.id, name: subject.name, code: subject.code || '', errors: [] };
      uiState.focus = '[data-subject-field="name"]';
      render(rootEl, app);
      return;
    }
    if (action === 'cancel-subject-editor') {
      event.preventDefault();
      uiState.subjectEditor = null;
      render(rootEl, app);
      return;
    }
    if (action === 'add-class') {
      event.preventDefault();
      var addSubjectId = actionEl.getAttribute('data-subject-id');
      if (!getSubject(app, addSubjectId)) return;
      uiState.classEditor = {
        kind: 'new',
        isNew: true,
        subjectId: addSubjectId,
        draft: emptyClassDraft(addSubjectId),
        errors: [],
        conflicts: [],
        warning: ''
      };
      uiState.focus = '[data-class-field="lecturer"]';
      render(rootEl, app);
      return;
    }
    if (action === 'edit-class') {
      event.preventDefault();
      var classId = actionEl.getAttribute('data-class-id');
      var cls = getClass(app, classId);
      if (!cls) return;
      uiState.classEditor = {
        kind: 'edit',
        isNew: false,
        subjectId: cls.subjectId,
        draft: cloneClassForEdit(cls),
        errors: [],
        conflicts: [],
        warning: ''
      };
      uiState.focus = '[data-class-field="lecturer"]';
      render(rootEl, app);
      return;
    }
    if (action === 'duplicate-class') {
      event.preventDefault();
      var dupId = actionEl.getAttribute('data-class-id');
      var dup = getClass(app, dupId);
      if (!dup) return;
      uiState.classEditor = {
        kind: 'duplicate',
        isNew: true,
        subjectId: dup.subjectId,
        draft: cloneClassForDuplicate(dup),
        errors: [],
        conflicts: [],
        warning: ''
      };
      uiState.focus = '[data-class-field="lecturer"]';
      render(rootEl, app);
      return;
    }
    if (action === 'cancel-class-editor') {
      event.preventDefault();
      uiState.classEditor = null;
      render(rootEl, app);
      return;
    }
    if (action === 'add-practice-group') {
      event.preventDefault();
      syncClassForm(rootEl);
      var groupEditor = uiState.classEditor;
      if (!groupEditor) return;
      var existingGroups = groupEditor.draft.practiceGroups || [];
      var nextIndex = existingGroups.length + 1;
      groupEditor.draft.practiceGroups.push({
        id: utils.uid('pg'),
        name: 'Tổ ' + nextIndex,
        gv: '',
        timelines: []
      });
      groupEditor.errors = [];
      groupEditor.warning = '';
      uiState.focus = '[data-practice-group]:last-child [data-group-field="name"]';
      render(rootEl, app);
      return;
    }
    if (action === 'remove-practice-group') {
      event.preventDefault();
      syncClassForm(rootEl);
      var removeEditor = uiState.classEditor;
      if (!removeEditor) return;
      var removeGroupId2 = actionEl.getAttribute('data-group-id');
      removeEditor.draft.practiceGroups = (removeEditor.draft.practiceGroups || []).filter(function (g) {
        return g.id !== removeGroupId2;
      });
      removeEditor.errors = [];
      removeEditor.warning = '';
      render(rootEl, app);
      return;
    }
    if (action === 'delete-class') {
      event.preventDefault();
      var delId = actionEl.getAttribute('data-class-id');
      deleteClass(app, rootEl, delId);
      return;
    }
    if (action === 'delete-subject') {
      event.preventDefault();
      var delSubjectId = actionEl.getAttribute('data-subject-id');
      deleteSubject(app, rootEl, delSubjectId);
      return;
    }
    if (action === 'seed') {
      event.preventDefault();
      loadSeed(app, rootEl);
      return;
    }
    if (action === 'clear-all') {
      event.preventDefault();
      clearAll(app, rootEl);
      return;
    }
    if (action === 'export-json') {
      event.preventDefault();
      exportJson(app);
      return;
    }
    if (action === 'import-json') {
      event.preventDefault();
      var input = rootEl.querySelector('[data-import-input]');
      if (input) input.click();
      return;
    }
    if (action === 'import-tvu-json') {
      event.preventDefault();
      openImportTvuPopup(app);
      return;
    }
    if (action === 'import-raw-tvu') {
      event.preventDefault();
      openImportRawTvuPopup(app);
      return;
    }
  }

  function handleChange(event, rootEl, app) {
    var target = event.target;
    if (!target) return;

    if (target.matches && target.matches('[data-import-input]')) {
      handleImportFile(target, rootEl, app);
      return;
    }

    if (target.matches && target.matches('[data-tl="session"]')) {
      syncClassForm(rootEl);
      var editor = uiState.classEditor;
      if (!editor) return;
      var row = target.closest('[data-timeline-row]');
      var theoryPanel = target.closest('[data-timeline-panel="theory"]');
      var practiceGroupEl = target.closest('[data-practice-group]');
      if (!row || (!theoryPanel && !practiceGroupEl)) return;
      var stage = theoryPanel ? 'theory' : 'practice';
      var groupId = practiceGroupEl ? practiceGroupEl.getAttribute('data-practice-group') : null;
      var panel = theoryPanel || practiceGroupEl.querySelector('[data-practice-group-timelines]');
      if (!panel) return;
      var rows = Array.prototype.slice.call(panel.querySelectorAll('[data-timeline-row]'));
      var index = rows.indexOf(row);
      var list = stage === 'theory' ? editor.draft.theoryTimelines : null;
      if (stage !== 'theory' && groupId) {
        var group = (editor.draft.practiceGroups || []).find(function (g) { return g.id === groupId; });
        if (group) list = group.timelines;
      }
      if (!list) return;
      var session = target.value === 'afternoon' ? 'afternoon' : 'morning';
      if (index >= 0 && list[index]) {
        list[index].session = session;
        var range = utils.getPeriodsFor(stage, session);
        list[index].periodStart = range.min;
        list[index].periodEnd = range.max;
      }
      editor.errors = [];
      editor.warning = '';
      render(rootEl, app);
    }
  }

  function handleSubmit(event, rootEl, app) {
    var form = event.target;
    if (!form) return;
    if (form.matches && form.matches('[data-subject-form]')) {
      event.preventDefault();
      submitSubject(rootEl, app);
      return;
    }
    if (form.matches && form.matches('[data-class-form]')) {
      event.preventDefault();
      submitClass(rootEl, app);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Subject CRUD                                                        */
  /* ------------------------------------------------------------------ */

  function submitSubject(rootEl, app) {
    var editor = uiState.subjectEditor;
    if (!editor) return;
    var nameEl = rootEl.querySelector('[data-subject-field="name"]');
    var codeEl = rootEl.querySelector('[data-subject-field="code"]');
    var rawName = nameEl ? nameEl.value : '';
    var rawCode = codeEl ? codeEl.value : '';
    var candidate = {
      id: editor.mode === 'edit' ? editor.id : utils.uid('sub'),
      name: rawName.trim(),
      code: rawCode.trim()
    };
    var result = scheduler.validateSubject(candidate, app.state.subjects);
    if (!result.valid) {
      editor.name = rawName;
      editor.code = rawCode;
      editor.errors = result.errors;
      render(rootEl, app);
      return;
    }
    if (editor.mode === 'edit') {
      var found = getSubject(app, editor.id);
      if (found) {
        found.name = candidate.name;
        found.code = candidate.code;
      }
      uiState.subjectEditor = null;
      app.commit();
      app.toast('Đã cập nhật môn học "' + candidate.name + '".', 'success');
    } else {
      app.state.subjects.push(candidate);
      uiState.subjectEditor = null;
      app.commit();
      app.toast('Đã thêm môn học "' + candidate.name + '".', 'success');
    }
  }

  function deleteSubject(app, rootEl, subjectId) {
    var subject = getSubject(app, subjectId);
    if (!subject) return;
    var classes = app.state.classes.filter(function (c) { return c.subjectId === subjectId; });
    var hasRegistration = Object.prototype.hasOwnProperty.call(app.state.registrations, subjectId);
    var message = 'Xóa môn học "' + subject.name + '"?\n';
    if (classes.length > 0 || hasRegistration) {
      message += 'Toàn bộ ' + classes.length + ' lớp học' + (hasRegistration ? ' và đăng ký của môn này' : '') + ' cũng sẽ bị xóa. ';
    }
    message += 'Hành động này không thể hoàn tác.';
    app.confirmDialog({
      title: 'Xóa môn học?',
      message: message,
      confirmLabel: 'Xóa môn học',
      cancelLabel: 'Hủy',
      tone: 'danger'
    }).then(function (confirmed) {
      if (!confirmed) return;
      app.state.classes = app.state.classes.filter(function (c) { return c.subjectId !== subjectId; });
      app.state.subjects = app.state.subjects.filter(function (s) { return s.id !== subjectId; });
      if (Object.prototype.hasOwnProperty.call(app.state.registrations, subjectId)) {
        delete app.state.registrations[subjectId];
      }
      if (uiState.subjectEditor && uiState.subjectEditor.id === subjectId) uiState.subjectEditor = null;
      if (uiState.classEditor && uiState.classEditor.subjectId === subjectId) uiState.classEditor = null;
      app.commit();
      app.toast('Đã xóa môn học "' + subject.name + '".', 'success');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Class CRUD                                                          */
  /* ------------------------------------------------------------------ */

  async function submitClass(rootEl, app) {
    if (!uiState.classEditor) return;
    syncClassForm(rootEl);
    var editor = uiState.classEditor;
    var candidate = buildCandidateFromDraft(editor);
    editor.draft = candidate;

    var result = scheduler.validateClassInternal(candidate);
    if (result.errors.length > 0) {
      editor.errors = result.errors;
      editor.conflicts = [];
      editor.warning = '';
      render(rootEl, app);
      return;
    }

    editor.errors = [];
    editor.conflicts = result.conflicts;
    editor.warning = '';

    if (result.conflicts.length > 0) {
      var confirmed = await app.confirmDialog({
        title: 'Cảnh báo tự trùng lịch trong lớp học',
        message: describeInternalConflicts(result.conflicts),
        confirmLabel: 'Vẫn lưu',
        cancelLabel: 'Quay lại sửa',
        tone: 'primary'
      });
      if (!confirmed) {
        editor.warning = 'Lớp chưa được lưu vì có khoảng lịch tự trùng. Hãy sửa lịch hoặc bấm Lưu và chọn "Vẫn lưu" nếu vẫn muốn giữ.';
        render(rootEl, app);
        return;
      }
      if (uiState.classEditor !== editor) return;
      // Re-sync in case the user edited something while the dialog was open (normally impossible).
      syncClassForm(rootEl);
      candidate = buildCandidateFromDraft(editor);
      editor.draft = candidate;
      var second = scheduler.validateClassInternal(candidate);
      if (second.errors.length > 0 || second.conflicts.length === 0) {
        editor.errors = second.errors;
        editor.conflicts = second.conflicts;
        render(rootEl, app);
        return;
      }
    }

    if (editor.isNew) {
      app.state.classes.push(candidate);
      uiState.classEditor = null;
      app.commit();
      app.toast(editor.kind === 'duplicate' ? 'Đã nhân bản lớp học "' + candidate.className + '".' : 'Đã thêm lớp học "' + candidate.className + '".', 'success');
    } else {
      var index = app.state.classes.findIndex(function (c) { return c.id === candidate.id; });
      if (index >= 0) app.state.classes[index] = candidate;
      else app.state.classes.push(candidate);
      reconcileClassRegistration(app, candidate);
      uiState.classEditor = null;
      app.commit();
      app.toast('Đã cập nhật lớp học "' + candidate.className + '".', 'success');
    }
  }

  function reconcileClassRegistration(app, cls) {
    var subjectId = cls.subjectId;
    var entry = app.state.registrations[subjectId];
    if (!entry || typeof entry !== 'object' || entry.classId !== cls.id) return;
    var groups = scheduler.getPracticeGroups(cls);
    if (groups.length === 0) {
      entry.practiceGroupId = null;
      return;
    }
    var valid = entry.practiceGroupId && groups.some(function (g) { return g.id === entry.practiceGroupId; });
    if (!valid) delete app.state.registrations[subjectId];
  }

  function deleteClass(app, rootEl, classId) {
    var cls = getClass(app, classId);
    if (!cls) return;
    var subject = getSubject(app, cls.subjectId);
    var regEntry = app.state.registrations[cls.subjectId];
    var isRegistered = !!(regEntry && typeof regEntry === 'object' && regEntry.classId === classId);
    var message = 'Xóa lớp "' + cls.className + '" (GV ' + cls.lecturer + ', nhóm ' + cls.group + ') của môn "' +
      (subject ? subject.name : '') + '"?\n' + (isRegistered ? 'Lớp này đang được đăng ký; đăng ký của môn cũng sẽ bị bỏ. ' : '') +
      'Hành động này không thể hoàn tác.';
    app.confirmDialog({
      title: 'Xóa lớp học?',
      message: message,
      confirmLabel: 'Xóa lớp học',
      cancelLabel: 'Hủy',
      tone: 'danger'
    }).then(function (confirmed) {
      if (!confirmed) return;
      app.state.classes = app.state.classes.filter(function (c) { return c.id !== classId; });
      if (isRegistered) delete app.state.registrations[cls.subjectId];
      if (uiState.classEditor && !uiState.classEditor.isNew && uiState.classEditor.draft.id === classId) {
        uiState.classEditor = null;
      }
      app.commit();
      app.toast('Đã xóa lớp học "' + cls.className + '".', 'success');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Seed / clear / export / import                                      */
  /* ------------------------------------------------------------------ */

  function loadSeed(app, rootEl) {
    var hasData = app.state.subjects.length > 0 || app.state.classes.length > 0 ||
      Object.keys(app.state.registrations).length > 0;
    var proceed = hasData
      ? app.confirmDialog({
          title: 'Nạp dữ liệu mẫu?',
          message: 'Nạp dữ liệu mẫu sẽ thay thế toàn bộ dữ liệu hiện tại (' + app.state.subjects.length + ' môn, ' +
            app.state.classes.length + ' lớp) bằng bộ dữ liệu mẫu 4 môn / 9 lớp, kèm 2 lớp đã đăng ký sẵn.\nTiếp tục?',
          confirmLabel: 'Nạp dữ liệu mẫu',
          cancelLabel: 'Hủy',
          tone: 'primary'
        })
      : Promise.resolve(true);

    proceed.then(function (confirmed) {
      if (!confirmed) return;
      var data;
      try {
        data = seed.createSeedData();
      } catch (err) {
        app.toast('Không thể tạo dữ liệu mẫu.', 'error');
        return;
      }
      uiState.subjectEditor = null;
      uiState.classEditor = null;
      var result = app.replaceData(data);
      if (result && result.ok) {
        app.toast('Đã nạp dữ liệu mẫu: 4 môn, 9 lớp và 2 lớp đã đăng ký sẵn.', 'success');
      } else {
        app.toast('Không thể nạp dữ liệu mẫu: ' + (result && result.errors && result.errors[0] ? result.errors[0] : 'lỗi không xác định'), 'error');
      }
    });
  }

  function clearAll(app, rootEl) {
    app.confirmDialog({
      title: 'Xóa toàn bộ dữ liệu?',
      message: 'Toàn bộ môn học, lớp học và danh sách đăng ký sẽ bị xóa khỏi trình duyệt. Hành động này không thể hoàn tác.',
      confirmLabel: 'Xóa hết',
      cancelLabel: 'Hủy',
      tone: 'danger'
    }).then(function (confirmed) {
      if (!confirmed) return;
      uiState.subjectEditor = null;
      uiState.classEditor = null;
      var result = app.replaceData({ subjects: [], classes: [], registrations: {} });
      if (result && result.ok) app.toast('Đã xóa toàn bộ dữ liệu.', 'success');
      else app.toast('Không thể xóa dữ liệu: ' + (result && result.errors ? result.errors[0] : 'lỗi không xác định'), 'error');
    });
  }

  function exportJson(app) {
    try {
      var text = storage.exportJSON(app.state);
      var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'dang-ky-hoc-phan-' + utils.todayDateString() + '.json';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      app.toast('Đã xuất tệp JSON sao lưu.', 'success');
    } catch (err) {
      app.toast('Không thể xuất JSON: ' + (err && err.message ? err.message : 'lỗi không xác định'), 'error');
    }
  }

  function showImportErrors(app, errors) {
    var shown = errors.slice(0, 30);
    var listHtml = shown.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('');
    var more = errors.length > shown.length ? '<p class="muted">… và ' + (errors.length - shown.length) + ' lỗi khác.</p>' : '';
    app.openModal({
      title: 'Không thể nhập tệp JSON',
      size: 'md',
      bodyHtml: '<div class="notice notice--danger"><strong>Tệp JSON không hợp lệ.</strong> Dữ liệu hiện tại chưa bị thay đổi.</div>' +
        '<ul class="import-error-list">' + listHtml + '</ul>' + more,
      footerHtml: '<button type="button" class="btn btn--primary" data-modal-close>Đã hiểu</button>'
    });
  }

  function handleImportFile(input, rootEl, app) {
    var file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    var reader = new FileReader();
    reader.onerror = function () {
      app.toast('Không thể đọc tệp đã chọn.', 'error');
    };
    reader.onload = function () {
      var text = typeof reader.result === 'string' ? reader.result : '';
      var parsed;
      try {
        parsed = storage.parseImport(text);
      } catch (err) {
        showImportErrors(app, [String(err && err.message ? err.message : err)]);
        return;
      }
      if (!parsed || !parsed.ok) {
        showImportErrors(app, (parsed && parsed.errors) || ['Dữ liệu không hợp lệ.']);
        return;
      }
      var data = parsed.state;
      var regCount = Object.keys(data.registrations || {}).length;
      app.confirmDialog({
        title: 'Nhập dữ liệu từ tệp JSON?',
        message: 'Dữ liệu hiện tại sẽ được thay thế bằng dữ liệu trong tệp: ' + data.subjects.length + ' môn, ' +
          data.classes.length + ' lớp, ' + regCount + ' môn đã đăng ký.\nTiếp tục?',
        confirmLabel: 'Nhập và thay thế',
        cancelLabel: 'Hủy',
        tone: 'primary'
      }).then(function (confirmed) {
        if (!confirmed) return;
        uiState.subjectEditor = null;
        uiState.classEditor = null;
        var result = app.replaceData(data);
        if (result && result.ok) app.toast('Đã nhập dữ liệu từ tệp JSON.', 'success');
        else app.toast('Không thể nhập dữ liệu: ' + (result && result.errors ? result.errors[0] : 'lỗi không xác định'), 'error');
      });
    };
    reader.readAsText(file, 'utf-8');
  }

﻿  /* ------------------------------------------------------------------ */
  /* Import TVU (w-locdsnhomto)                                         */
  /* ------------------------------------------------------------------ */

  function formatTvuError(err) {
    if (!err) return '';
    var parts = [];
    if (typeof err.pageIndex === 'number') parts.push('trang ' + (err.pageIndex + 1));
    if (typeof err.lineIndex === 'number') parts.push('dòng ' + (err.lineIndex + 1));
    if (err.id_to_hoc) parts.push('id ' + err.id_to_hoc);
    if (err.ma_mon) parts.push(err.ma_mon);
    if (err.nhom_to || err.nhom) parts.push('nhóm ' + (err.nhom_to || err.nhom));
    if (err.to) parts.push('tổ ' + err.to);
    if (err.lop) parts.push(err.lop);
    var prefix = parts.length ? '[' + parts.join(' · ') + '] ' : '';
    var message = err.message || err.error || 'Lỗi không xác định';
    return prefix + message + (err.segment ? ' — "' + err.segment + '"' : '');
  }

  function openImportTvuPopup(app) {
    var tvuImport = ScheduleApp.tvuImport;
    if (!tvuImport) {
      app.toast('Mô-đun Import TVU chưa sẵn sàng.', 'error');
      return;
    }

    var session = {
      payloads: [],
      manualErrors: [],
      extracted: { rows: [], subjectNames: {}, errors: [], pageCount: 0 },
      applied: false
    };

    var bodyHtml = '<div class="tvu-import">' +
      '<div class="notice notice--info">' +
        'Dán JSON hoặc chọn một/nhiều file <strong>.json</strong> từ API TVU <strong>w-locdsnhomto</strong>. ' +
        'Có thể nạp nhiều trang trong cùng popup; các dòng trùng <code>id_to_hoc</code> được gộp tự động.' +
      '</div>' +
      '<div class="field">' +
        '<label class="field__label" for="tvu-json-text">Dán JSON TVU</label>' +
        '<textarea id="tvu-json-text" class="textarea" rows="7" data-tvu-text placeholder="Dán JSON TVU w-locdsnhomto vào đây..."></textarea>' +
        '<div class="form-actions">' +
          '<button type="button" class="btn btn--sm btn--secondary" data-tvu-load-pasted>Nạp JSON đã dán</button>' +
          '<input type="file" id="tvu-file-input" accept=".json,application/json" multiple hidden data-tvu-file>' +
          '<label for="tvu-file-input" class="btn btn--sm btn--secondary">Chọn file JSON (1–nhiều file)</label>' +
        '</div>' +
      '</div>' +
      '<div class="form-grid form-grid--2">' +
        '<div class="field">' +
          '<label class="field__label" for="tvu-filter">Lọc nhanh (mã môn hoặc tên lớp)</label>' +
          '<input id="tvu-filter" class="input" type="search" data-tvu-filter placeholder="VD: DA24TTA hoặc MATH101, PHY101" autocomplete="off">' +
        '</div>' +
        '<div class="field">' +
          '<label class="checkbox-item"><input type="checkbox" data-tvu-skip-full checked> Bỏ qua tổ có <strong>sl_cl ≤ 0</strong></label>' +
          '<label class="checkbox-item"><input type="checkbox" data-tvu-merge checked> Gộp thêm vào dữ liệu hiện có</label>' +
          '<p class="muted" style="margin:2px 0 0;font-size:11.5px;">Bỏ chọn “Gộp thêm” sẽ thay thế toàn bộ dữ liệu hiện có (kể cả đăng ký).</p>' +
        '</div>' +
      '</div>' +
      '<div class="muted" data-tvu-pages style="font-size:12px;"></div>' +
      '<div data-tvu-summary></div>' +
      '<div data-tvu-errors></div>' +
      '</div>';

    var footerHtml = '<button type="button" class="btn btn--primary" data-tvu-apply>Nhập vào dữ liệu</button>' +
      '<button type="button" class="btn btn--secondary" data-modal-close>Đóng</button>';

    app.openModal({
      title: 'Import TVU (w-locdsnhomto)',
      size: 'lg',
      bodyHtml: bodyHtml,
      footerHtml: footerHtml,
      onMount: function (modalEl) {
        var textEl = modalEl.querySelector('[data-tvu-text]');
        var fileInput = modalEl.querySelector('[data-tvu-file]');
        var filterEl = modalEl.querySelector('[data-tvu-filter]');
        var skipEl = modalEl.querySelector('[data-tvu-skip-full]');
        var mergeEl = modalEl.querySelector('[data-tvu-merge]');
        var pagesEl = modalEl.querySelector('[data-tvu-pages]');
        var summaryEl = modalEl.querySelector('[data-tvu-summary]');
        var errorsEl = modalEl.querySelector('[data-tvu-errors]');
        var applyBtn = modalEl.querySelector('[data-tvu-apply]');
        var loadPastedBtn = modalEl.querySelector('[data-tvu-load-pasted]');

        function refreshExtracted() {
          var extracted;
          try {
            extracted = tvuImport.extractPages(session.payloads);
          } catch (err) {
            extracted = { ok: false, rows: [], subjectNames: {}, errors: [{ message: String(err && err.message ? err.message : err) }], pageCount: session.payloads.length };
          }
          if (!Array.isArray(extracted.errors)) extracted.errors = [];
          if (session.manualErrors.length > 0) {
            extracted.errors = extracted.errors.concat(session.manualErrors);
          }
          session.extracted = extracted;
        }

        function currentPreview() {
          return tvuImport.buildDataset(session.extracted, {
            filterText: filterEl ? filterEl.value : '',
            skipFullGroups: !!(skipEl && skipEl.checked)
          });
        }

        function renderStatus(dataset, extraNotice) {
          var extracted = session.extracted || {};
          if (pagesEl) {
            pagesEl.textContent = 'Đã nạp ' + (extracted.pageCount || 0) + ' trang · ' +
              (extracted.rows ? extracted.rows.length : 0) + ' dòng (sau dedupe id_to_hoc).';
          }
          if (summaryEl) {
            var stats = dataset.stats || {};
            var html = extraNotice || '';
            html += '<div class="notice notice--info"><strong>Tóm tắt:</strong> ' +
              esc(String(stats.subjects || 0)) + ' môn · ' +
              esc(String(stats.classes || 0)) + ' lớp · ' +
              esc(String(stats.practiceGroups || 0)) + ' tổ TH · ' +
              esc(String(stats.theoryTimelines || 0)) + ' khoảng LT · ' +
              esc(String(stats.practiceTimelines || 0)) + ' khoảng TH' +
              (stats.skippedFullGroups ? ' · bỏ qua ' + esc(String(stats.skippedFullGroups)) + ' tổ sl_cl ≤ 0' : '') +
              (stats.skippedByFilter ? ' · lọc bỏ ' + esc(String(stats.skippedByFilter)) + ' dòng' : '') +
              '</div>';
            if (mergeEl && !mergeEl.checked) {
              html += '<div class="notice notice--warning">Bỏ chọn “Gộp thêm” sẽ THAY THẾ toàn bộ dữ liệu hiện có.</div>';
            }
            summaryEl.innerHTML = html;
          }
          if (errorsEl) {
            var errors = dataset.errors || [];
            if (errors.length === 0) {
              errorsEl.innerHTML = '';
              return;
            }
            var shown = errors.slice(0, 30);
            var items = shown.map(function (err) { return '<li>' + esc(formatTvuError(err)) + '</li>'; }).join('');
            var more = errors.length > shown.length
              ? '<p class="muted">… và ' + esc(String(errors.length - shown.length)) + ' lỗi khác.</p>'
              : '';
            errorsEl.innerHTML = '<div class="notice notice--warning"><strong>Đoạn TKB lỗi parse (' +
              esc(String(errors.length)) + '):</strong><ul>' + items + '</ul>' + more + '</div>';
          }
        }

        function updatePreview() {
          var dataset;
          try {
            dataset = currentPreview();
          } catch (err) {
            dataset = { subjects: [], classes: [], stats: {}, errors: [{ message: 'Không thể đọc dữ liệu TVU: ' + String(err && err.message ? err.message : err) }] };
          }
          session.preview = dataset;
          renderStatus(dataset, session.applied
            ? '<div class="notice notice--success"><strong>Đã nhập dữ liệu TVU.</strong> Có thể nạp thêm trang rồi bấm nhập tiếp (Gộp thêm).</div>'
            : '');
        }

        function addPayloadTexts(texts) {
          var added = 0;
          var pageErrors = [];
          for (var i = 0; i < texts.length; i += 1) {
            var text = String(texts[i] == null ? '' : texts[i]);
            if (!text.trim()) {
              pageErrors.push({ pageIndex: session.payloads.length + added, message: 'Nội dung JSON rỗng.' });
              continue;
            }
            var check;
            try {
              check = tvuImport.extractPages([text]);
            } catch (err) {
              check = { rows: [], errors: [{ message: 'Không thể đọc JSON: ' + String(err && err.message ? err.message : err) }] };
            }
            if (!check.rows || check.rows.length === 0) {
              var errs = Array.isArray(check.errors) && check.errors.length > 0
                ? check.errors
                : [{ message: 'Không tìm thấy mảng lớp (ma_mon + tkb) trong JSON.' }];
              for (var j = 0; j < errs.length; j += 1) pageErrors.push(errs[j]);
              continue;
            }
            session.payloads.push(text);
            added += 1;
          }
          if (pageErrors.length > 0) {
            session.manualErrors = pageErrors;
          }
          refreshExtracted();
          updatePreview();
          return added;
        }

        if (loadPastedBtn) {
          loadPastedBtn.addEventListener('click', function () {
            if (!textEl || !textEl.value.trim()) {
              app.toast('Vui lòng dán nội dung JSON TVU.', 'warning');
              return;
            }
            session.manualErrors = [];
            session.applied = false;
            var added = addPayloadTexts([textEl.value]);
            if (added > 0) {
              textEl.value = '';
              app.toast('Đã nạp 1 trang TVU.', 'success');
            } else {
              app.toast('Không đọc được JSON TVU đã dán. Xem chi tiết lỗi bên dưới.', 'error');
            }
          });
        }

        if (fileInput) {
          fileInput.addEventListener('change', function () {
            var files = Array.prototype.slice.call(fileInput.files || []);
            if (files.length === 0) return;
            fileInput.value = '';
            session.manualErrors = [];
            session.applied = false;
            var texts = new Array(files.length);
            var remaining = files.length;

            function finishFiles() {
              var added = addPayloadTexts(texts);
              if (added > 0) app.toast('Đã nạp ' + added + ' trang TVU.', 'success');
              else app.toast('Không đọc được file JSON TVU.', 'error');
            }

            files.forEach(function (file, index) {
              var reader = new FileReader();
              reader.onload = function () {
                texts[index] = String(reader.result || '');
                remaining -= 1;
                if (remaining === 0) finishFiles();
              };
              reader.onerror = function () {
                texts[index] = '';
                remaining -= 1;
                if (remaining === 0) finishFiles();
              };
              reader.readAsText(file, 'utf-8');
            });
          });
        }

        function bindPreviewRefresh(el, eventName) {
          if (!el) return;
          el.addEventListener(eventName, function () {
            session.applied = false;
            updatePreview();
          });
        }
        bindPreviewRefresh(filterEl, 'input');
        bindPreviewRefresh(skipEl, 'change');
        bindPreviewRefresh(mergeEl, 'change');

        if (applyBtn) {
          applyBtn.addEventListener('click', function () {
            if (textEl && textEl.value.trim()) {
              session.manualErrors = [];
              session.applied = false;
              var added = addPayloadTexts([textEl.value]);
              if (added > 0) textEl.value = '';
            }
            if (!session.extracted.rows || session.extracted.rows.length === 0) {
              app.toast('Chưa có dữ liệu TVU. Hãy dán JSON hoặc chọn file.', 'warning');
              return;
            }
            var dataset = currentPreview();
            if (!dataset.stats || !dataset.stats.classes) {
              app.toast('Không có lớp/tổ nào khớp bộ lọc hiện tại.', 'warning');
              return;
            }
            var importedState = { subjects: dataset.subjects, classes: dataset.classes, registrations: {} };
            var targetState = (mergeEl && mergeEl.checked)
              ? tvuImport.mergeState(app.state, importedState)
              : importedState;
            var result;
            try {
              result = app.replaceData(targetState);
            } catch (err) {
              result = { ok: false, errors: [String(err && err.message ? err.message : err)] };
            }
            if (!result || !result.ok) {
              var message = result && result.errors && result.errors.length
                ? result.errors.slice(0, 3).join('; ')
                : 'lỗi không xác định';
              app.toast('Không thể nhập dữ liệu TVU: ' + message, 'error');
              renderStatus(dataset, '<div class="notice notice--danger"><strong>Không thể nhập:</strong> ' + esc(message) + '</div>');
              return;
            }
            session.applied = true;
            updatePreview();
            app.toast('Đã nhập TVU: ' + dataset.stats.subjects + ' môn, ' + dataset.stats.classes +
              ' lớp, ' + dataset.stats.practiceGroups + ' tổ TH.', 'success');
          });
        }

        try { if (textEl) textEl.focus(); } catch (err) { /* focus is optional */ }
        updatePreview();
      }
    });
  }

  function openImportRawTvuPopup(app) {
    var tvuImport = ScheduleApp.tvuImport;
    if (!tvuImport) {
      app.toast('Mô-đun Import TVU chưa sẵn sàng.', 'error');
      return;
    }

    var bodyHtml = '<div class="tvu-import">' +
      '<div class="notice notice--info">' +
        'Dán nhiều môn nối tiếp. Dòng đầu mỗi tổ có 9 cột cách bằng TAB: ' +
        '<strong>ma_mon, ten_mon, nhom, to, so_tc, lop, sl_cp, sl_cl, dòng lịch đầu</strong>. ' +
        'Các dòng kế tiếp là lịch còn lại của tổ. Dữ liệu mới luôn được gộp vào dữ liệu hiện có, không xóa môn/lớp cũ.' +
      '</div>' +
      '<div class="field">' +
        '<label class="field__label" for="raw-tvu-text">Bảng thô TVU</label>' +
        '<textarea id="raw-tvu-text" class="textarea" rows="12" data-raw-tvu-text ' +
          'placeholder="ma_mon TAB ten_mon TAB nhom TAB to TAB so_tc TAB lop TAB sl_cp TAB sl_cl TAB dòng lịch đầu&#10;dòng lịch tiếp theo..."></textarea>' +
      '</div>' +
      '<label class="checkbox-item"><input type="checkbox" data-raw-tvu-skip checked> ' +
        'Bỏ qua tổ hết chỗ (sl_cl ≤ 0)</label>' +
      '<div data-raw-tvu-summary></div>' +
      '<div data-raw-tvu-errors></div>' +
      '</div>';

    var footerHtml = '<button type="button" class="btn btn--primary" data-raw-tvu-apply>Phân tích &amp; Nhập</button>' +
      '<button type="button" class="btn btn--secondary" data-modal-close>Đóng</button>';

    app.openModal({
      title: 'Dán bảng thô TVU',
      size: 'lg',
      bodyHtml: bodyHtml,
      footerHtml: footerHtml,
      onMount: function (modalEl) {
        var textEl = modalEl.querySelector('[data-raw-tvu-text]');
        var skipEl = modalEl.querySelector('[data-raw-tvu-skip]');
        var summaryEl = modalEl.querySelector('[data-raw-tvu-summary]');
        var errorsEl = modalEl.querySelector('[data-raw-tvu-errors]');
        var applyBtn = modalEl.querySelector('[data-raw-tvu-apply]');

        function renderRawErrors(errors) {
          if (!errorsEl) return;
          if (!errors || errors.length === 0) {
            errorsEl.innerHTML = '';
            return;
          }
          var shown = errors.slice(0, 50);
          var items = shown.map(function (err) {
            return '<li>' + esc(formatTvuError(err)) + '</li>';
          }).join('');
          var more = errors.length > shown.length
            ? '<p class="muted">… và ' + esc(String(errors.length - shown.length)) + ' dòng lỗi khác.</p>'
            : '';
          errorsEl.innerHTML = '<div class="notice notice--warning"><strong>Dòng lỗi parse (' +
            esc(String(errors.length)) + '):</strong><ul>' + items + '</ul>' + more + '</div>';
        }

        function renderRawSummary(dataset, noticeHtml) {
          if (!summaryEl) return;
          var stats = dataset.stats || {};
          var html = noticeHtml || '';
          html += '<div class="notice notice--info"><strong>Tóm tắt:</strong> ' +
            esc(String(stats.subjects || 0)) + ' môn · ' +
            esc(String(stats.classes || 0)) + ' lớp · ' +
            esc(String(stats.practiceGroups || 0)) + ' tổ TH' +
            (stats.skippedFullGroups
              ? ' · bỏ qua ' + esc(String(stats.skippedFullGroups)) + ' tổ sl_cl ≤ 0'
              : '') +
            '</div>';
          summaryEl.innerHTML = html;
        }

        if (applyBtn) {
          applyBtn.addEventListener('click', function () {
            var text = textEl ? textEl.value : '';
            if (!text.trim()) {
              app.toast('Vui lòng dán bảng thô TVU.', 'warning');
              return;
            }
            var extracted;
            try {
              extracted = tvuImport.extractRawTable(text);
            } catch (err) {
              extracted = {
                rows: [],
                errors: [{ message: 'Không thể đọc bảng thô: ' + String(err && err.message ? err.message : err) }]
              };
            }
            if (!extracted.rows || extracted.rows.length === 0) {
              if (summaryEl) {
                summaryEl.innerHTML = '<div class="notice notice--warning">Không có tổ nào được đọc từ bảng thô.</div>';
              }
              renderRawErrors(extracted.errors || []);
              app.toast('Không đọc được bảng thô TVU.', 'error');
              return;
            }

            var dataset = tvuImport.buildDataset(extracted, {
              skipFullGroups: !!(skipEl && skipEl.checked),
              skipFullPracticeOnly: true,
              sortTimelines: true
            });
            if (!dataset.stats || dataset.stats.classes === 0) {
              renderRawSummary(dataset, '<div class="notice notice--warning"><strong>Không có lớp/tổ hợp lệ để nhập.</strong>' +
                (skipEl && skipEl.checked ? ' Có thể tất cả tổ đều hết chỗ (sl_cl ≤ 0).' : '') + '</div>');
              renderRawErrors(dataset.errors || []);
              app.toast('Không có lớp/tổ hợp lệ để nhập từ bảng thô.', 'warning');
              return;
            }

            var importedState = { subjects: dataset.subjects, classes: dataset.classes, registrations: {} };
            var mergedState = tvuImport.mergeState(app.state, importedState);
            var result;
            try {
              result = app.replaceData(mergedState);
            } catch (err2) {
              result = { ok: false, errors: [String(err2 && err2.message ? err2.message : err2)] };
            }
            if (!result || !result.ok) {
              var message = result && result.errors && result.errors.length
                ? result.errors.slice(0, 3).join('; ')
                : 'lỗi không xác định';
              renderRawSummary(dataset, '<div class="notice notice--danger"><strong>Không thể nhập:</strong> ' +
                esc(message) + '</div>');
              renderRawErrors(dataset.errors || []);
              app.toast('Không thể nhập bảng thô TVU: ' + message, 'error');
              return;
            }

            renderRawSummary(dataset, '<div class="notice notice--success">' +
              '<strong>Đã phân tích &amp; nhập bảng thô TVU (gộp vào dữ liệu hiện có).</strong></div>');
            renderRawErrors(dataset.errors || []);
            app.toast('Đã nhập bảng thô TVU: ' + dataset.stats.subjects + ' môn, ' +
              dataset.stats.classes + ' lớp, ' + dataset.stats.practiceGroups + ' tổ TH.', 'success');
          });
        }

        try { if (textEl) textEl.focus(); } catch (err) { /* focus is optional */ }
      }
    });
  }

  ui.manage = { render: render };
}());
