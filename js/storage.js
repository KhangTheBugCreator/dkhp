/* storage.js — localStorage persistence, schema validation, JSON export/import.
 * Owner: data-persistence. Safe in browsers and in Node (storage may be absent).
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};
  var utils = ScheduleApp.utils;
  if (!utils && typeof require === 'function') {
    utils = require('./utils.js');
    ScheduleApp.utils = utils;
  }
  var scheduler = ScheduleApp.scheduler;
  if (!scheduler && typeof require === 'function') {
    scheduler = require('./scheduler.js');
    ScheduleApp.scheduler = scheduler;
  }

  var STORAGE_KEY = 'dkhp.scheduleApp.v1';
  var SCHEMA_VERSION = 1;
  var APP_ID = 'dkhp-schedule';

  function createEmptyState() {
    return { subjects: [], classes: [], registrations: {} };
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function getStorage() {
    try {
      var candidate = root.localStorage;
      if (!candidate || typeof candidate.getItem !== 'function' || typeof candidate.setItem !== 'function') return null;
      return candidate;
    } catch (err) {
      return null;
    }
  }

  function trimString(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /**
   * Optional numeric metadata (sl_dk, sl_cp, sl_cl). Accepts numbers or numeric
   * strings; null/undefined/'' means "not present" and is omitted so the
   * normalized object keeps the same shape as the input when no metadata exists.
   */
  function normalizeOptionalNumber(raw, prefix, field, errors) {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw.trim() !== '' && isFinite(Number(raw))) return Number(raw);
    errors.push(prefix + ': "' + field + '" phải là số (hoặc bỏ trống).');
    return undefined;
  }

  function normalizeTimeline(raw) {
    if (!isPlainObject(raw)) return raw;
    return {
      id: typeof raw.id === 'string' ? raw.id.trim() : raw.id,
      stage: typeof raw.stage === 'string' ? raw.stage.trim() : raw.stage,
      startDate: typeof raw.startDate === 'string' ? raw.startDate.trim() : raw.startDate,
      endDate: typeof raw.endDate === 'string' ? raw.endDate.trim() : raw.endDate,
      weekday: raw.weekday,
      session: typeof raw.session === 'string' ? raw.session.trim() : raw.session,
      periodStart: raw.periodStart,
      periodEnd: raw.periodEnd
    };
  }

  function setOwn(target, key, value) {
    Object.defineProperty(target, key, {
      value: value,
      enumerable: true,
      configurable: true,
      writable: true
    });
  }

  /**
   * Validate and normalize imported/saved data.
   * Returns { ok, errors, state? }. Never throws, never mutates input.
   * Internal self-overlapping timelines inside one class are allowed (they may have
   * been saved after explicit user confirmation); only structural/data errors reject.
   * Note: sl_dk, sl_cp, sl_cl, gv, room are optional metadata fields.
   */
  function validateState(input) {
    var errors = [];
    if (!isPlainObject(input)) {
      return { ok: false, errors: ['Dữ liệu phải là một đối tượng JSON (không phải mảng hay giá trị đơn).'] };
    }
    if (input.schemaVersion !== undefined && input.schemaVersion !== SCHEMA_VERSION) {
      errors.push('Phiên bản dữ liệu không được hỗ trợ (schemaVersion phải là ' + SCHEMA_VERSION + ').');
    }
    if (input.app !== undefined && input.app !== APP_ID) {
      errors.push('Tệp JSON không phải dữ liệu của ứng dụng này.');
    }
    var subjectsIsArray = Array.isArray(input.subjects);
    var classesIsArray = Array.isArray(input.classes);
    var registrationsValid = input.registrations === undefined || isPlainObject(input.registrations);
    if (!subjectsIsArray) errors.push('Trường "subjects" phải là một mảng.');
    if (!classesIsArray) errors.push('Trường "classes" phải là một mảng.');
    if (!registrationsValid) errors.push('Trường "registrations" phải là một object (ánh xạ môn → lớp).');
    if (!subjectsIsArray || !classesIsArray || !registrationsValid) {
      return { ok: false, errors: errors };
    }

    /* ------------------------------ Subjects ------------------------------ */
    var subjects = [];
    var subjectIds = Object.create(null);
    var subjectNames = Object.create(null);

    for (var si = 0; si < input.subjects.length; si += 1) {
      var rawSubject = input.subjects[si];
      var sPrefix = 'subjects[' + si + ']';
      if (!isPlainObject(rawSubject)) {
        errors.push(sPrefix + ': mỗi môn học phải là một object.');
        continue;
      }
      var sId = trimString(rawSubject.id);
      var sName = trimString(rawSubject.name);
      var sCode = '';
      var sCodeOk = true;
      if (rawSubject.code !== undefined && rawSubject.code !== null) {
        if (typeof rawSubject.code === 'string') {
          sCode = rawSubject.code.trim();
        } else {
          sCodeOk = false;
          errors.push(sPrefix + ': "code" phải là chuỗi (hoặc bỏ trống).');
        }
      }
      var sSoTc = normalizeOptionalNumber(rawSubject.so_tc, sPrefix, 'so_tc', errors);
      if (!sId) errors.push(sPrefix + ': thiếu "id" của môn học.');
      if (!sName) errors.push(sPrefix + ': tên môn học là bắt buộc.');
      if (sId) {
        if (subjectIds[sId]) errors.push(sPrefix + ': id môn học "' + sId + '" bị trùng.');
        else subjectIds[sId] = true;
      }
      if (sName) {
        var sNameKey = utils.normalizeName(sName);
        if (subjectNames[sNameKey]) {
          errors.push(sPrefix + ': tên môn học "' + sName + '" bị trùng (không phân biệt hoa/thường).');
        } else {
          subjectNames[sNameKey] = true;
        }
      }
      if (sId && sName && sCodeOk) {
        var normalizedSubject = { id: sId, code: sCode, name: sName };
        if (sSoTc !== undefined) normalizedSubject.so_tc = sSoTc;
        subjects.push(normalizedSubject);
      }
    }

    /* ------------------------------ Classes ------------------------------- */
    var classes = [];
    var classIds = Object.create(null);
    var classById = Object.create(null);

    function validateTimelineList(list, expectedStage, prefix, classPrefix, seenTimelineIds) {
      var result = [];
      var stageLabel = utils.getStageLabel(expectedStage);
      for (var t = 0; t < list.length; t += 1) {
        var rawTimeline = normalizeTimeline(list[t]);
        var tPrefix = classPrefix + ': ' + stageLabel + ' dòng ' + (t + 1);
        if (!isPlainObject(rawTimeline)) {
          errors.push(tPrefix + ': khoảng lịch phải là một object.');
          result.push(rawTimeline);
          continue;
        }
        var check = scheduler.validateTimeline(rawTimeline);
        if (!check.valid) {
          for (var e = 0; e < check.errors.length; e += 1) {
            errors.push(tPrefix + ': ' + check.errors[e].message);
          }
        }
        if (rawTimeline.stage !== expectedStage) {
          errors.push(tPrefix + ': giai đoạn phải là "' + expectedStage + '" (đang là "' +
            String(rawTimeline.stage) + '").');
        }
        var tId = typeof rawTimeline.id === 'string' ? rawTimeline.id.trim() : '';
        if (tId) {
          if (seenTimelineIds[tId]) errors.push(tPrefix + ': mã khoảng lịch "' + tId + '" bị trùng trong lớp.');
          else seenTimelineIds[tId] = true;
        }
        result.push(rawTimeline);
      }
      return result;
    }

    for (var ci = 0; ci < input.classes.length; ci += 1) {
      var rawClass = input.classes[ci];
      var cPrefix = 'classes[' + ci + ']';
      if (!isPlainObject(rawClass)) {
        errors.push(cPrefix + ': mỗi lớp học phải là một object.');
        continue;
      }
      var cId = trimString(rawClass.id);
      var cSubjectId = trimString(rawClass.subjectId);
      var cLecturer = trimString(rawClass.lecturer);
      var cGroup = trimString(rawClass.group);
      var cClassName = trimString(rawClass.className);
      cPrefix = 'classes[' + ci + ']' + (cId ? ' (id "' + cId + '")' : '');

      if (!cId) errors.push(cPrefix + ': thiếu "id" của lớp học.');
      if (!cSubjectId) errors.push(cPrefix + ': thiếu "subjectId" (lớp phải thuộc một môn học).');
      else if (!subjectIds[cSubjectId]) errors.push(cPrefix + ': môn học "' + cSubjectId + '" không tồn tại.');
      if (!cLecturer) errors.push(cPrefix + ': tên giảng viên là bắt buộc.');
      if (!cGroup) errors.push(cPrefix + ': nhóm học là bắt buộc.');
      if (!cClassName) errors.push(cPrefix + ': tên lớp mở là bắt buộc.');

      if (cId) {
        if (classIds[cId]) errors.push(cPrefix + ': id lớp học "' + cId + '" bị trùng.');
        else classIds[cId] = true;
      }

      var theoryArray = Array.isArray(rawClass.theoryTimelines) ? rawClass.theoryTimelines : null;
      if (!theoryArray) errors.push(cPrefix + ': "theoryTimelines" phải là một mảng.');
      var groupsArray = Array.isArray(rawClass.practiceGroups) ? rawClass.practiceGroups : null;
      if (!groupsArray) errors.push(cPrefix + ': "practiceGroups" phải là một mảng.');

      var seenTimelineIds = Object.create(null);
      var theoryTimelines = theoryArray
        ? validateTimelineList(theoryArray, 'theory', cPrefix, cPrefix, seenTimelineIds) : [];
      var practiceGroups = [];
      var seenGroupIds = Object.create(null);
      var groupTimelineCount = 0;
      if (groupsArray) {
        for (var gi = 0; gi < groupsArray.length; gi += 1) {
          var rawGroup = groupsArray[gi];
          var gPrefix = cPrefix + ': tổ thực hành ' + (gi + 1);
          if (!isPlainObject(rawGroup)) {
            errors.push(gPrefix + ': tổ thực hành phải là một object.');
            continue;
          }
          var gId = trimString(rawGroup.id);
          var gName = trimString(rawGroup.name);
          var gGv = '';
          var gRoom = '';
          if (rawGroup.gv !== undefined && rawGroup.gv !== null) {
            if (typeof rawGroup.gv === 'string') gGv = rawGroup.gv.trim();
            else errors.push(gPrefix + ': "gv" phải là chuỗi (hoặc bỏ trống).');
          }
          if (rawGroup.room !== undefined && rawGroup.room !== null) {
            if (typeof rawGroup.room === 'string') gRoom = rawGroup.room.trim();
            else errors.push(gPrefix + ': "room" phải là chuỗi (hoặc bỏ trống).');
          }
          if (!gId) errors.push(gPrefix + ': thiếu "id" của tổ thực hành.');
          else if (seenGroupIds[gId]) errors.push(gPrefix + ': id tổ thực hành "' + gId + '" bị trùng trong lớp.');
          else seenGroupIds[gId] = true;
          if (!gName) errors.push(gPrefix + ': tên tổ thực hành là bắt buộc.');
          var groupTimelinesArray = Array.isArray(rawGroup.timelines) ? rawGroup.timelines : null;
          if (!groupTimelinesArray) errors.push(gPrefix + ': "timelines" phải là một mảng.');
          var groupTimelines = groupTimelinesArray
            ? validateTimelineList(groupTimelinesArray, 'practice', gPrefix, cPrefix, seenTimelineIds)
            : [];
          groupTimelineCount += groupTimelines.length;
          var normalizedGroup = { id: gId, name: gName, timelines: groupTimelines };
          if (gGv) normalizedGroup.gv = gGv;
          if (gRoom) normalizedGroup.room = gRoom;
          var gSlCl = normalizeOptionalNumber(rawGroup.sl_cl, gPrefix, 'sl_cl', errors);
          var gSlCp = normalizeOptionalNumber(rawGroup.sl_cp, gPrefix, 'sl_cp', errors);
          if (gSlCl !== undefined) normalizedGroup.sl_cl = gSlCl;
          if (gSlCp !== undefined) normalizedGroup.sl_cp = gSlCp;
          practiceGroups.push(normalizedGroup);
        }
      }

      if (theoryTimelines.length + groupTimelineCount === 0) {
        errors.push(cPrefix + ': lớp học phải có ít nhất một khoảng lịch lý thuyết hoặc thực hành.');
      }

      var normalizedClass = {
        id: cId,
        subjectId: cSubjectId,
        lecturer: cLecturer,
        group: cGroup,
        className: cClassName,
        theoryTimelines: theoryTimelines,
        practiceGroups: practiceGroups
      };
      var cSlDk = normalizeOptionalNumber(rawClass.sl_dk, cPrefix, 'sl_dk', errors);
      var cSlCp = normalizeOptionalNumber(rawClass.sl_cp, cPrefix, 'sl_cp', errors);
      var cSlCl = normalizeOptionalNumber(rawClass.sl_cl, cPrefix, 'sl_cl', errors);
      if (cSlDk !== undefined) normalizedClass.sl_dk = cSlDk;
      if (cSlCp !== undefined) normalizedClass.sl_cp = cSlCp;
      if (cSlCl !== undefined) normalizedClass.sl_cl = cSlCl;
      classes.push(normalizedClass);
      if (cId && !classById[cId]) classById[cId] = normalizedClass;
    }

    /* --------------------------- Registrations --------------------------- */
    var registrations = {};
    var rawRegistrations = input.registrations === undefined ? {} : input.registrations;
    var regKeys = Object.keys(rawRegistrations);
    for (var ri = 0; ri < regKeys.length; ri += 1) {
      var rawKey = regKeys[ri];
      var rawValue = rawRegistrations[rawKey];
      var rSubjectId = typeof rawKey === 'string' ? rawKey.trim() : '';
      var rClassId = '';
      var rGroupId = null;
      var rGroupValid = true;
      if (typeof rawValue === 'string') {
        rClassId = rawValue.trim();
      } else if (isPlainObject(rawValue)) {
        rClassId = trimString(rawValue.classId);
        if (rawValue.practiceGroupId !== undefined && rawValue.practiceGroupId !== null) {
          if (typeof rawValue.practiceGroupId === 'string') {
            rGroupId = rawValue.practiceGroupId.trim() || null;
          } else {
            rGroupValid = false;
            errors.push('registrations["' + rawKey + '"]: "practiceGroupId" phải là chuỗi hoặc null.');
          }
        }
      } else {
        errors.push('registrations["' + rawKey + '"]: giá trị phải là object {classId, practiceGroupId}.');
        continue;
      }
      if (!rSubjectId) {
        errors.push('registrations: có khóa môn học rỗng.');
        continue;
      }
      var rPrefix = 'registrations["' + rSubjectId + '"]';
      if (!subjectIds[rSubjectId]) {
        errors.push(rPrefix + ': môn học không tồn tại.');
      }
      if (!rClassId) {
        errors.push(rPrefix + ': id lớp học rỗng.');
        continue;
      }
      if (!classIds[rClassId]) {
        errors.push(rPrefix + ': lớp học "' + rClassId + '" không tồn tại.');
      } else {
        var registeredClass = classById[rClassId];
        if (registeredClass && registeredClass.subjectId !== rSubjectId) {
          errors.push(rPrefix + ': lớp "' + rClassId + '" không thuộc môn "' + rSubjectId + '".');
        }
        if (registeredClass && rGroupValid) {
          var regGroups = Array.isArray(registeredClass.practiceGroups) ? registeredClass.practiceGroups : [];
          if (regGroups.length === 0) {
            if (rGroupId !== null) {
              errors.push(rPrefix + ': lớp "' + rClassId + '" không có tổ thực hành nên "practiceGroupId" phải là null.');
            }
          } else if (rGroupId === null) {
            errors.push(rPrefix + ': lớp "' + rClassId + '" có tổ thực hành, phải chọn một "practiceGroupId".');
          } else if (!regGroups.some(function (g) { return g.id === rGroupId; })) {
            errors.push(rPrefix + ': tổ thực hành "' + rGroupId + '" không tồn tại trong lớp "' + rClassId + '".');
          }
        }
      }
      if (Object.prototype.hasOwnProperty.call(registrations, rSubjectId)) {
        errors.push(rPrefix + ': môn học bị đăng ký nhiều hơn một lớp.');
        continue;
      }
      setOwn(registrations, rSubjectId, { classId: rClassId, practiceGroupId: rGroupId });
    }

    if (errors.length > 0) return { ok: false, errors: errors };
    return {
      ok: true,
      errors: [],
      state: {
        subjects: subjects,
        classes: classes,
        registrations: registrations
      }
    };
  }

  function loadState() {
    var storage = getStorage();
    if (!storage) {
      return { ok: true, empty: true, state: createEmptyState(), errors: [] };
    }
    var raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch (err) {
      return { ok: true, empty: true, state: createEmptyState(), errors: [] };
    }
    if (raw === null || raw === undefined || raw === '') {
      return { ok: true, empty: true, state: createEmptyState(), errors: [] };
    }
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        empty: true,
        state: createEmptyState(),
        errors: ['Dữ liệu đã lưu trong localStorage không phải JSON hợp lệ: ' + (err && err.message ? err.message : err)]
      };
    }
    var checked = validateState(parsed);
    if (!checked.ok) {
      return { ok: false, empty: true, state: createEmptyState(), errors: checked.errors };
    }
    return { ok: true, empty: false, state: checked.state, errors: [] };
  }

  function buildEnvelope(state) {
    var safe = state && typeof state === 'object' ? state : {};
    return {
      app: APP_ID,
      schemaVersion: SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      subjects: Array.isArray(safe.subjects) ? safe.subjects : [],
      classes: Array.isArray(safe.classes) ? safe.classes : [],
      registrations: isPlainObject(safe.registrations) ? safe.registrations : {}
    };
  }

  function saveState(state) {
    var storage = getStorage();
    if (!storage) {
      return { ok: false, errors: ['localStorage không khả dụng trong trình duyệt này.'] };
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(buildEnvelope(state)));
      return { ok: true, errors: [] };
    } catch (err) {
      return {
        ok: false,
        errors: ['Không thể ghi vào localStorage: ' + (err && err.message ? err.message : err)]
      };
    }
  }

  function clearState() {
    var storage = getStorage();
    if (!storage) return { ok: true, errors: [] };
    try {
      storage.removeItem(STORAGE_KEY);
      return { ok: true, errors: [] };
    } catch (err) {
      return { ok: false, errors: [String(err && err.message ? err.message : err)] };
    }
  }

  function exportJSON(state) {
    return JSON.stringify(buildEnvelope(state), null, 2);
  }

  function parseImport(text) {
    if (typeof text !== 'string') {
      return { ok: false, errors: ['Nội dung tệp không hợp lệ (không phải chuỗi văn bản).'] };
    }
    var cleaned = text.replace(/^\uFEFF/, '').trim();
    if (!cleaned) {
      return { ok: false, errors: ['Tệp JSON rỗng.'] };
    }
    var parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch (err) {
      return { ok: false, errors: ['Không thể đọc tệp JSON: ' + (err && err.message ? err.message : err)] };
    }
    return validateState(parsed);
  }

  var storageApi = {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    createEmptyState: createEmptyState,
    validateState: validateState,
    loadState: loadState,
    saveState: saveState,
    clearState: clearState,
    exportJSON: exportJSON,
    parseImport: parseImport
  };

  ScheduleApp.storage = storageApi;
  if (typeof module !== 'undefined' && module.exports) module.exports = storageApi;
}());
