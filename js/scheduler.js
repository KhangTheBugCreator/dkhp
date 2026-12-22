/* scheduler.js — Pure validation, conflict detection, alternatives and strategy solver.
 * Owner: core-engine. No DOM, no storage. Runs in browser (ScheduleApp.scheduler) and Node.
 *
 * Data model (v2):
 *   ClassSection = { id, subjectId, lecturer, group, className,
 *                    theoryTimelines: Timeline[],
 *                    practiceGroups: [{ id, name, gv?, timelines: Timeline[] }] }
 * A registration/conflict/solver unit is a "selection":
 *   { classSection, practiceGroupId: string | null }
 * Its schedule is theoryTimelines (shared by the whole class) plus the timelines of
 * the selected practice group (if any). practiceGroupId === null means theory only.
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

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }
  function isInteger(value) {
    return isFiniteNumber(value) && Math.floor(value) === value;
  }
  function stringList(value) {
    return Array.isArray(value) ? value : [];
  }
  function trimString(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /* ================================================================== */
  /* Practice groups & selections                                        */
  /* ================================================================== */

  function getPracticeGroups(classSection) {
    if (!isObject(classSection) || !Array.isArray(classSection.practiceGroups)) return [];
    var groups = [];
    for (var i = 0; i < classSection.practiceGroups.length; i += 1) {
      var group = classSection.practiceGroups[i];
      if (isObject(group) && typeof group.id === 'string' && group.id.trim() !== '') {
        groups.push(group);
      }
    }
    return groups;
  }

  function getPracticeGroup(classSection, groupId) {
    if (typeof groupId !== 'string' || groupId === '') return null;
    var groups = getPracticeGroups(classSection);
    for (var i = 0; i < groups.length; i += 1) {
      if (groups[i].id === groupId) return groups[i];
    }
    return null;
  }

  function getPracticeGroupName(classSection, groupId) {
    var group = getPracticeGroup(classSection, groupId);
    return group ? (trimString(group.name) || group.id) : '';
  }

  /** All valid selections offered by one class (one per group; theory-only if no groups). */
  function listClassSelections(classSection) {
    if (!isObject(classSection)) return [];
    var groups = getPracticeGroups(classSection);
    if (groups.length === 0) {
      return [{ classSection: classSection, practiceGroupId: null }];
    }
    return groups.map(function (group) {
      return { classSection: classSection, practiceGroupId: group.id };
    });
  }

  function normalizeSelection(selection) {
    if (!isObject(selection)) return null;
    var cls = selection.classSection;
    if (!isObject(cls)) cls = selection.cls;
    if (!isObject(cls)) cls = selection.class;
    if (!isObject(cls)) return null;
    var groupId = selection.practiceGroupId;
    if (typeof groupId !== 'string' || groupId.trim() === '') groupId = null;
    return { classSection: cls, practiceGroupId: groupId };
  }

  function selectionKey(classId, practiceGroupId) {
    return String(classId || '') + '|' + (typeof practiceGroupId === 'string' && practiceGroupId !== '' ? practiceGroupId : '');
  }

  function selectionKeyOf(selection) {
    var normalized = normalizeSelection(selection);
    if (!normalized) return '';
    return selectionKey(normalized.classSection.id, normalized.practiceGroupId);
  }

  function getSelectionTimelines(classSection, practiceGroupId) {
    var result = [];
    if (!isObject(classSection)) return result;
    if (Array.isArray(classSection.theoryTimelines)) {
      result = result.concat(classSection.theoryTimelines);
    }
    var group = getPracticeGroup(classSection, practiceGroupId);
    if (group && Array.isArray(group.timelines)) {
      result = result.concat(group.timelines);
    }
    return result;
  }

  /* ================================================================== */
  /* Validation                                                          */
  /* ================================================================== */

  function validateSubject(subject, existingSubjects) {
    var errors = [];
    if (!isObject(subject)) {
      return { valid: false, errors: [{ field: 'subject', message: 'Dữ liệu môn học không hợp lệ.' }] };
    }
    var id = trimString(subject.id);
    var name = trimString(subject.name);
    if (!id) errors.push({ field: 'id', message: 'Mã môn học là bắt buộc.' });
    if (!name) errors.push({ field: 'name', message: 'Tên môn học là bắt buộc.' });
    if (subject.code !== undefined && subject.code !== null && typeof subject.code !== 'string') {
      errors.push({ field: 'code', message: 'Mã môn học không hợp lệ.' });
    }
    if (name) {
      var key = utils.normalizeName(name);
      var list = stringList(existingSubjects);
      for (var i = 0; i < list.length; i += 1) {
        var other = list[i];
        if (!isObject(other)) continue;
        if (id && other.id === id) continue;
        if (utils.normalizeName(other.name) === key) {
          errors.push({ field: 'name', message: 'Tên môn học đã tồn tại (không phân biệt hoa/thường).' });
          break;
        }
      }
    }
    return { valid: errors.length === 0, errors: errors };
  }

  function validateTimeline(entry) {
    var errors = [];
    if (!isObject(entry)) {
      return { valid: false, errors: [{ field: 'timeline', message: 'Khoảng lịch không hợp lệ.' }] };
    }
    var timelineId = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id : undefined;
    var stageValid = entry.stage === 'theory' || entry.stage === 'practice';

    if (!timelineId) errors.push({ field: 'id', message: 'Mã khoảng lịch là bắt buộc.' });
    if (!stageValid) errors.push({ field: 'stage', message: 'Giai đoạn phải là "theory" hoặc "practice".' });

    var startOk = utils.isValidDateString(entry.startDate);
    var endOk = utils.isValidDateString(entry.endDate);
    if (!startOk) errors.push({ field: 'startDate', message: 'Ngày bắt đầu không hợp lệ (định dạng YYYY-MM-DD).' });
    if (!endOk) errors.push({ field: 'endDate', message: 'Ngày kết thúc không hợp lệ (định dạng YYYY-MM-DD).' });
    if (startOk && endOk && entry.startDate > entry.endDate) {
      errors.push({ field: 'endDate', message: 'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.' });
    }

    if (!isInteger(entry.weekday) || entry.weekday < 0 || entry.weekday > 6) {
      errors.push({ field: 'weekday', message: 'Thứ học không hợp lệ (0 = Chủ nhật … 6 = Thứ 7).' });
    }

    var sessionValid = entry.session === 'morning' || entry.session === 'afternoon';
    if (!sessionValid) errors.push({ field: 'session', message: 'Buổi học không hợp lệ (morning/afternoon).' });

    var startInt = isInteger(entry.periodStart);
    var endInt = isInteger(entry.periodEnd);
    if (!startInt) errors.push({ field: 'periodStart', message: 'Tiết bắt đầu phải là số nguyên.' });
    if (!endInt) errors.push({ field: 'periodEnd', message: 'Tiết kết thúc phải là số nguyên.' });
    if (startInt && endInt && entry.periodStart > entry.periodEnd) {
      errors.push({ field: 'periodStart', message: 'Tiết bắt đầu phải nhỏ hơn hoặc bằng tiết kết thúc.' });
    }

    if (stageValid && sessionValid && startInt && endInt) {
      var range = utils.getPeriodsFor(entry.stage, entry.session);
      if (range) {
        var label = utils.getStageLabel(entry.stage) + ' buổi ' + utils.getSessionLabel(entry.session).toLowerCase();
        var message = label + ' chỉ cho phép tiết ' + range.min + '–' + range.max + '.';
        if (entry.periodStart < range.min || entry.periodStart > range.max) {
          errors.push({ field: 'periodStart', message: message });
        }
        if (entry.periodEnd < range.min || entry.periodEnd > range.max) {
          errors.push({ field: 'periodEnd', message: message });
        }
      }
    }

    for (var i = 0; i < errors.length; i += 1) {
      if (timelineId) errors[i].timelineId = timelineId;
      if (stageValid) errors[i].timelineStage = entry.stage;
    }
    return { valid: errors.length === 0, errors: errors };
  }

  function validateClassInternal(classSection) {
    var errors = [];
    var conflicts = [];
    if (!isObject(classSection)) {
      return {
        valid: false,
        errors: [{ field: 'class', message: 'Dữ liệu lớp học không hợp lệ.' }],
        conflicts: []
      };
    }

    if (!trimString(classSection.id)) {
      errors.push({ field: 'id', message: 'Mã lớp học là bắt buộc.' });
    }
    if (!trimString(classSection.subjectId)) {
      errors.push({ field: 'subjectId', message: 'Lớp học phải thuộc một môn học.' });
    }
    if (!trimString(classSection.lecturer)) {
      errors.push({ field: 'lecturer', message: 'Tên giảng viên là bắt buộc.' });
    }
    if (!trimString(classSection.group)) {
      errors.push({ field: 'group', message: 'Nhóm học là bắt buộc.' });
    }
    if (!trimString(classSection.className)) {
      errors.push({ field: 'className', message: 'Tên lớp mở là bắt buộc.' });
    }

    var hasTheoryArray = Array.isArray(classSection.theoryTimelines);
    if (!hasTheoryArray) {
      errors.push({ field: 'theoryTimelines', message: 'Danh sách lịch lý thuyết phải là mảng.' });
    }
    var theory = hasTheoryArray ? classSection.theoryTimelines : [];

    var hasGroupsArray = Array.isArray(classSection.practiceGroups);
    if (!hasGroupsArray) {
      errors.push({ field: 'practiceGroups', message: 'Danh sách tổ thực hành phải là mảng.' });
    }
    var rawGroups = hasGroupsArray ? classSection.practiceGroups : [];

    var seenTimelineIds = {};
    var seenGroupIds = {};

    function addGroupMeta(target, groupInfo) {
      if (!groupInfo) return;
      if (typeof groupInfo.groupIndex === 'number') target.groupIndex = groupInfo.groupIndex;
      if (groupInfo.groupId) target.groupId = groupInfo.groupId;
      if (groupInfo.groupName) target.groupName = groupInfo.groupName;
    }

    function processList(list, expectedStage, groupInfo) {
      for (var i = 0; i < list.length; i += 1) {
        var entry = list[i];
        var entryObj = isObject(entry) ? entry : null;
        var entryId = entryObj && typeof entryObj.id === 'string' && entryObj.id.trim() !== ''
          ? entryObj.id : undefined;

        var result = validateTimeline(entry);
        for (var e = 0; e < result.errors.length; e += 1) {
          var issue = result.errors[e];
          var normalized = {
            field: issue.field,
            message: issue.message,
            timelineStage: expectedStage,
            timelineIndex: i
          };
          if (entryId) normalized.timelineId = entryId;
          addGroupMeta(normalized, groupInfo);
          errors.push(normalized);
        }

        if (entryObj) {
          if (entryObj.stage !== expectedStage) {
            var mismatch = {
              field: 'stage',
              message: 'Khoảng lịch trong mục ' + utils.getStageLabel(expectedStage) +
                ' phải có giai đoạn "' + expectedStage + '".',
              timelineStage: expectedStage,
              timelineIndex: i
            };
            if (entryId) mismatch.timelineId = entryId;
            addGroupMeta(mismatch, groupInfo);
            errors.push(mismatch);
          }
          if (entryId) {
            if (Object.prototype.hasOwnProperty.call(seenTimelineIds, entryId)) {
              var duplicate = {
                field: 'timelines',
                message: 'Mã khoảng lịch bị trùng trong lớp học: "' + entryId + '".',
                timelineId: entryId,
                timelineStage: expectedStage,
                timelineIndex: i
              };
              addGroupMeta(duplicate, groupInfo);
              errors.push(duplicate);
            } else {
              seenTimelineIds[entryId] = true;
            }
          }
        }
      }
    }

    processList(theory, 'theory', null);

    var groupLists = [];
    for (var gi = 0; gi < rawGroups.length; gi += 1) {
      var rawGroup = rawGroups[gi];
      var groupInfo = { groupIndex: gi };
      if (!isObject(rawGroup)) {
        errors.push({
          field: 'practiceGroups',
          message: 'Tổ thực hành phải là một đối tượng.',
          groupIndex: gi
        });
        groupLists.push({ groupInfo: groupInfo, timelines: [] });
        continue;
      }
      var gid = trimString(rawGroup.id);
      var gname = trimString(rawGroup.name);
      groupInfo.groupId = gid;
      groupInfo.groupName = gname;
      if (!gid) {
        errors.push({
          field: 'practiceGroups',
          message: 'Mã tổ thực hành là bắt buộc.',
          groupIndex: gi
        });
      } else if (Object.prototype.hasOwnProperty.call(seenGroupIds, gid)) {
        errors.push({
          field: 'practiceGroups',
          message: 'Mã tổ thực hành bị trùng trong lớp học: "' + gid + '".',
          groupIndex: gi,
          groupId: gid,
          groupName: gname
        });
      } else {
        seenGroupIds[gid] = true;
      }
      if (!gname) {
        errors.push({
          field: 'practiceGroups',
          message: 'Tên tổ thực hành là bắt buộc.',
          groupIndex: gi,
          groupId: gid
        });
      }
      if (rawGroup.gv !== undefined && rawGroup.gv !== null && typeof rawGroup.gv !== 'string') {
        errors.push({
          field: 'practiceGroups',
          message: 'Giảng viên tổ thực hành không hợp lệ.',
          groupIndex: gi,
          groupId: gid,
          groupName: gname
        });
      }
      var groupTimelines = Array.isArray(rawGroup.timelines) ? rawGroup.timelines : null;
      if (!groupTimelines) {
        errors.push({
          field: 'practiceGroups',
          message: 'Danh sách khoảng lịch của tổ thực hành phải là mảng.',
          groupIndex: gi,
          groupId: gid,
          groupName: gname
        });
        groupTimelines = [];
      }
      processList(groupTimelines, 'practice', groupInfo);
      groupLists.push({
        groupInfo: groupInfo,
        groupId: gid || null,
        groupName: gname || '',
        timelines: groupTimelines
      });
    }

    var allTimelineCount = theory.length;
    for (var g = 0; g < groupLists.length; g += 1) {
      allTimelineCount += groupLists[g].timelines.length;
    }
    if (allTimelineCount === 0) {
      errors.push({
        field: 'timelines',
        message: 'Lớp học phải có ít nhất một khoảng lịch lý thuyết hoặc thực hành.'
      });
    }

    function pushConflict(entryA, entryB) {
      var conflict = checkTimelineConflict(entryA.timeline, entryB.timeline);
      if (!conflict) return;
      conflict.aGroupId = entryA.groupId || null;
      conflict.aGroupName = entryA.groupName || '';
      conflict.bGroupId = entryB.groupId || null;
      conflict.bGroupName = entryB.groupName || '';
      conflicts.push(conflict);
    }

    // LT–LT (theory is shared by the whole class).
    var theoryEntries = theory.map(function (t) {
      return { timeline: t, groupId: null, groupName: '' };
    });
    for (var i = 0; i < theoryEntries.length; i += 1) {
      for (var j = i + 1; j < theoryEntries.length; j += 1) {
        pushConflict(theoryEntries[i], theoryEntries[j]);
      }
    }
    // Inside each group: group–group. Then LT–each group.
    // Groups are deliberately NOT compared with one another: they are alternatives.
    for (var li = 0; li < groupLists.length; li += 1) {
      var list = groupLists[li];
      var groupEntries = list.timelines.map(function (t) {
        return { timeline: t, groupId: list.groupId, groupName: list.groupName };
      });
      for (var a = 0; a < groupEntries.length; a += 1) {
        for (var b = a + 1; b < groupEntries.length; b += 1) {
          pushConflict(groupEntries[a], groupEntries[b]);
        }
      }
      for (var ti = 0; ti < theoryEntries.length; ti += 1) {
        for (var gi2 = 0; gi2 < groupEntries.length; gi2 += 1) {
          pushConflict(theoryEntries[ti], groupEntries[gi2]);
        }
      }
    }

    return {
      valid: errors.length === 0 && conflicts.length === 0,
      errors: errors,
      conflicts: conflicts
    };
  }

  /* ================================================================== */
  /* Conflict detection                                                  */
  /* ================================================================== */

  function checkTimelineConflict(a, b) {
    if (!isObject(a) || !isObject(b)) return null;

    var weekdaysValid = isInteger(a.weekday) && isInteger(b.weekday) &&
      a.weekday >= 0 && a.weekday <= 6 && b.weekday >= 0 && b.weekday <= 6;
    if (!weekdaysValid) return null;
    if (a.weekday !== b.weekday) return null;

    if (!isFiniteNumber(a.periodStart) || !isFiniteNumber(a.periodEnd) ||
        !isFiniteNumber(b.periodStart) || !isFiniteNumber(b.periodEnd)) {
      return null;
    }
    var periodStart = Math.max(a.periodStart, b.periodStart);
    var periodEnd = Math.min(a.periodEnd, b.periodEnd);
    if (periodStart > periodEnd) return null;

    var aStart = utils.toDayNumber(a.startDate);
    var aEnd = utils.toDayNumber(a.endDate);
    var bStart = utils.toDayNumber(b.startDate);
    var bEnd = utils.toDayNumber(b.endDate);
    if (aStart === null || aEnd === null || bStart === null || bEnd === null) return null;

    var overlapStartDay = Math.max(aStart, bStart);
    var overlapEndDay = Math.min(aEnd, bEnd);
    if (overlapStartDay > overlapEndDay) return null;

    var startWeekday = utils.dayOfWeekFromDayNumber(overlapStartDay);
    var delta = ((a.weekday - startWeekday) + 7) % 7;
    var firstHitDay = overlapStartDay + delta;
    if (firstHitDay > overlapEndDay) return null;

    var occurrenceCount = Math.floor((overlapEndDay - firstHitDay) / 7) + 1;
    var lastHitDay = firstHitDay + 7 * (occurrenceCount - 1);

    return {
      weekday: a.weekday,
      weekdayLabel: utils.getWeekdayLabel(a.weekday),
      session: a.session,
      sessionLabel: utils.getSessionLabel(a.session),
      periodStart: periodStart,
      periodEnd: periodEnd,
      overlapStart: utils.fromDayNumber(overlapStartDay),
      overlapEnd: utils.fromDayNumber(overlapEndDay),
      firstHit: utils.fromDayNumber(firstHitDay),
      lastHit: utils.fromDayNumber(lastHitDay),
      occurrenceCount: occurrenceCount,
      a: a,
      b: b
    };
  }

  /** Cross product of two selections' effective timelines. */
  function findSelectionConflicts(candidateSelection, existingSelections) {
    var conflicts = [];
    var candidate = normalizeSelection(candidateSelection);
    if (!candidate) return conflicts;
    var existing = Array.isArray(existingSelections) ? existingSelections : [];
    var candidateTimelines = getSelectionTimelines(candidate.classSection, candidate.practiceGroupId);

    for (var i = 0; i < existing.length; i += 1) {
      var other = normalizeSelection(existing[i]);
      if (!other) continue;
      var otherTimelines = getSelectionTimelines(other.classSection, other.practiceGroupId);
      for (var ci = 0; ci < candidateTimelines.length; ci += 1) {
        for (var oi = 0; oi < otherTimelines.length; oi += 1) {
          var detail = checkTimelineConflict(candidateTimelines[ci], otherTimelines[oi]);
          if (detail) {
            conflicts.push({
              candidateSelection: candidate,
              existingSelection: other,
              candidateClass: candidate.classSection,
              existingClass: other.classSection,
              candidateGroupId: candidate.practiceGroupId,
              existingGroupId: other.practiceGroupId,
              candidateGroupName: getPracticeGroupName(candidate.classSection, candidate.practiceGroupId),
              existingGroupName: getPracticeGroupName(other.classSection, other.practiceGroupId),
              candidateTimeline: candidateTimelines[ci],
              existingTimeline: otherTimelines[oi],
              detail: detail
            });
          }
        }
      }
    }
    return conflicts;
  }

  function findScheduleConflictsForCandidate(candidateSelection, registeredSelections) {
    var candidate = normalizeSelection(candidateSelection);
    if (!candidate) return [];
    var registered = Array.isArray(registeredSelections) ? registeredSelections : [];
    var others = [];
    for (var i = 0; i < registered.length; i += 1) {
      var other = normalizeSelection(registered[i]);
      if (!other) continue;
      if (candidate.classSection.id && other.classSection.id === candidate.classSection.id) continue;
      if (candidate.classSection.subjectId && other.classSection.subjectId === candidate.classSection.subjectId) continue;
      others.push(other);
    }
    return findSelectionConflicts(candidate, others);
  }

  /**
   * Suggest alternative (class, group) selections for the same subject that do not
   * conflict with other registered subjects. Includes sibling groups of the same class
   * (e.g. Tổ 1 conflicts → Tổ 2 suggested when free).
   */
  function findAlternativeSelections(subjectId, candidateSelection, registeredSelections, allClasses) {
    var result = [];
    if (typeof subjectId !== 'string' || subjectId === '') return result;
    var registered = Array.isArray(registeredSelections) ? registeredSelections : [];
    var all = Array.isArray(allClasses) ? allClasses : [];
    var candidate = normalizeSelection(candidateSelection);
    var candidateKey = candidate ? selectionKeyOf(candidate) : '';
    var excludedKeys = {};
    if (candidateKey) excludedKeys[candidateKey] = true;
    var otherRegistered = [];

    for (var i = 0; i < registered.length; i += 1) {
      var reg = normalizeSelection(registered[i]);
      if (!reg) continue;
      if (reg.classSection.subjectId === subjectId) {
        // Exclude the exact selection already registered for this subject, but keep
        // sibling groups of the same class eligible as alternatives.
        excludedKeys[selectionKeyOf(reg)] = true;
      } else {
        otherRegistered.push(reg);
      }
    }

    for (var j = 0; j < all.length; j += 1) {
      var cls = all[j];
      if (!isObject(cls) || cls.subjectId !== subjectId) continue;
      var selections = listClassSelections(cls);
      for (var k = 0; k < selections.length; k += 1) {
        var selection = selections[k];
        if (excludedKeys[selectionKeyOf(selection)]) continue;
        if (findSelectionConflicts(selection, otherRegistered).length === 0) result.push(selection);
      }
    }
    return result;
  }

  /* ================================================================== */
  /* Strategy solver                                                     */
  /* ================================================================== */

  function normalizeCap(value, fallback) {
    if (typeof value === 'number' && isFinite(value) && Math.floor(value) === value && value >= 1) return value;
    return fallback;
  }

  function summarizeSelections(selections) {
    var weekdays = {};
    var mornings = {};
    var afternoons = {};
    for (var i = 0; i < selections.length; i += 1) {
      var selection = normalizeSelection(selections[i]);
      if (!selection) continue;
      var timelines = getSelectionTimelines(selection.classSection, selection.practiceGroupId);
      for (var j = 0; j < timelines.length; j += 1) {
        var t = timelines[j];
        if (!isObject(t)) continue;
        if (!isInteger(t.weekday) || t.weekday < 0 || t.weekday > 6) continue;
        weekdays[t.weekday] = true;
        if (t.session === 'morning') mornings[t.weekday] = true;
        else if (t.session === 'afternoon') afternoons[t.weekday] = true;
      }
    }
    return {
      weekdayCount: Object.keys(weekdays).length,
      morningCount: Object.keys(mornings).length,
      afternoonCount: Object.keys(afternoons).length
    };
  }

  function resolvePinSelection(subjectId, pinValue, allClasses) {
    var classId = '';
    var groupId = null;
    if (typeof pinValue === 'string') {
      var separator = pinValue.indexOf('|');
      if (separator === -1) {
        classId = pinValue;
      } else {
        classId = pinValue.slice(0, separator);
        groupId = pinValue.slice(separator + 1) || null;
      }
    }
    if (!classId) return { error: 'Lớp đã ghim cho môn "' + subjectId + '" không hợp lệ.' };
    var pinClass = null;
    for (var i = 0; i < allClasses.length; i += 1) {
      if (allClasses[i].id === classId) { pinClass = allClasses[i]; break; }
    }
    if (!pinClass) {
      return { error: 'Không tìm thấy lớp đã ghim "' + classId + '" cho môn "' + subjectId + '".' };
    }
    if (pinClass.subjectId !== subjectId) {
      return { error: 'Lớp đã ghim "' + classId + '" không thuộc môn "' + subjectId + '".' };
    }
    var groups = getPracticeGroups(pinClass);
    if (groups.length === 0) {
      if (groupId !== null) {
        return { error: 'Tổ thực hành đã ghim "' + String(groupId) + '" không tồn tại trong lớp "' + classId + '".' };
      }
    } else if (groupId === null || !getPracticeGroup(pinClass, groupId)) {
      return { error: 'Tổ thực hành đã ghim không hợp lệ cho lớp "' + classId + '".' };
    }
    return { selection: { classSection: pinClass, practiceGroupId: groupId } };
  }

  function findValidStrategies(options) {
    var opts = isObject(options) ? options : {};
    var errors = [];
    var subjectIds = [];
    var seenSubjects = {};
    var rawSubjectIds = stringList(opts.subjectIds);
    for (var s = 0; s < rawSubjectIds.length; s += 1) {
      var sid = rawSubjectIds[s];
      if (typeof sid !== 'string' || sid === '') continue;
      if (Object.prototype.hasOwnProperty.call(seenSubjects, sid)) continue;
      seenSubjects[sid] = true;
      subjectIds.push(sid);
    }

    if (subjectIds.length === 0) {
      return {
        strategies: [],
        truncated: false,
        stopReason: null,
        visitedNodes: 0,
        subjectIds: [],
        errors: ['Chưa chọn môn học nào.']
      };
    }

    if (!Array.isArray(opts.allClasses)) {
      return {
        strategies: [],
        truncated: false,
        stopReason: null,
        visitedNodes: 0,
        subjectIds: subjectIds,
        errors: ['Danh sách lớp học không hợp lệ.']
      };
    }

    var allClasses = opts.allClasses.filter(isObject);
    var maxResults = normalizeCap(opts.maxResults, utils.SOLVER_DEFAULTS.maxResults);
    var maxVisitedNodes = normalizeCap(opts.maxVisitedNodes, utils.SOLVER_DEFAULTS.maxVisitedNodes);

    var excludedClassSet = {};
    var excludedClassList = stringList(opts.excludedClassIds);
    for (var ec = 0; ec < excludedClassList.length; ec += 1) {
      if (typeof excludedClassList[ec] === 'string') excludedClassSet[excludedClassList[ec]] = true;
    }
    var excludedLecturerSet = {};
    var excludedLecturerList = stringList(opts.excludedLecturers);
    for (var el = 0; el < excludedLecturerList.length; el += 1) {
      if (typeof excludedLecturerList[el] === 'string') {
        excludedLecturerSet[utils.normalizeName(excludedLecturerList[el])] = true;
      }
    }
    var pins = isObject(opts.pinnedClassBySubject) ? opts.pinnedClassBySubject : {};

    var domains = [];

    for (var di = 0; di < subjectIds.length; di += 1) {
      var subjectId = subjectIds[di];
      var seenSelectionKeys = {};
      var subjectSelections = [];
      for (var ci = 0; ci < allClasses.length; ci += 1) {
        var candidateClass = allClasses[ci];
        if (candidateClass.subjectId !== subjectId) continue;
        var classSelections = listClassSelections(candidateClass);
        for (var csi = 0; csi < classSelections.length; csi += 1) {
          var classSelection = classSelections[csi];
          var key = selectionKeyOf(classSelection);
          if (Object.prototype.hasOwnProperty.call(seenSelectionKeys, key)) continue;
          seenSelectionKeys[key] = true;
          subjectSelections.push(classSelection);
        }
      }

      var hasPin = Object.prototype.hasOwnProperty.call(pins, subjectId) && pins[subjectId];
      var domainSelections = [];

      if (hasPin) {
        var resolved = resolvePinSelection(subjectId, pins[subjectId], allClasses);
        if (resolved.error) {
          errors.push(resolved.error);
          continue;
        }
        var pinSelection = resolved.selection;
        var pinClass = pinSelection.classSection;
        if (excludedClassSet[pinClass.id]) {
          errors.push('Lớp đã ghim "' + pinClass.id + '" đang bị loại trừ. Hãy bỏ loại trừ hoặc bỏ ghim.');
          continue;
        }
        if (excludedLecturerSet[utils.normalizeName(pinClass.lecturer)]) {
          errors.push('Giảng viên của lớp đã ghim "' + pinClass.id + '" đang bị loại trừ. Hãy bỏ loại trừ hoặc bỏ ghim.');
          continue;
        }
        domainSelections = [pinSelection];
      } else {
        for (var ai = 0; ai < subjectSelections.length; ai += 1) {
          var selection = subjectSelections[ai];
          var cls = selection.classSection;
          if (typeof cls.id === 'string' && excludedClassSet[cls.id]) continue;
          if (excludedLecturerSet[utils.normalizeName(cls.lecturer)]) continue;
          domainSelections.push(selection);
        }
        if (domainSelections.length === 0) {
          errors.push('Môn học "' + subjectId + '" không có lớp khả dụng sau khi áp dụng bộ lọc.');
        }
      }

      domains.push({ subjectId: subjectId, selections: domainSelections });
    }

    if (errors.length > 0) {
      return {
        strategies: [],
        truncated: false,
        stopReason: null,
        visitedNodes: 0,
        subjectIds: subjectIds,
        errors: errors
      };
    }

    var conflictCache = {};
    function selectionsConflict(a, b) {
      var aKey = selectionKeyOf(a);
      var bKey = selectionKeyOf(b);
      var key = null;
      if (aKey && bKey) key = aKey < bKey ? aKey + '|' + bKey : bKey + '|' + aKey;
      if (key && Object.prototype.hasOwnProperty.call(conflictCache, key)) return conflictCache[key];
      var result = findSelectionConflicts(a, [b]).length > 0;
      if (key) conflictCache[key] = result;
      return result;
    }

    var strategies = [];
    var chosen = [];
    var chosenMap = new Map();
    var visitedNodes = 0;
    var stopped = false;
    var stopReason = null;
    var subjectOrder = subjectIds.slice();

    function isCompatible(selection) {
      for (var i = 0; i < chosen.length; i += 1) {
        if (selectionsConflict(selection, chosen[i].selection)) return false;
      }
      return true;
    }

    function buildStrategy() {
      var picks = [];
      var classIds = [];
      var practiceGroupIds = [];
      var classes = [];
      var selections = [];
      for (var i = 0; i < subjectOrder.length; i += 1) {
        var sid = subjectOrder[i];
        var chosenEntry = chosenMap.get(sid);
        var selection = chosenEntry.selection;
        var cls = selection.classSection;
        picks.push({
          subjectId: sid,
          classId: cls.id,
          practiceGroupId: selection.practiceGroupId
        });
        classIds.push(cls.id);
        practiceGroupIds.push(selection.practiceGroupId);
        classes.push(cls);
        selections.push(selection);
      }
      var id = picks.map(function (p) {
        return p.subjectId + ':' + p.classId + ':' + (p.practiceGroupId || '');
      }).join('|');
      return {
        id: id,
        subjectIds: subjectOrder.slice(),
        classIds: classIds,
        practiceGroupIds: practiceGroupIds,
        picks: picks,
        classes: classes,
        selections: selections,
        summary: summarizeSelections(selections)
      };
    }

    function dfs() {
      if (stopped) return;
      if (visitedNodes >= maxVisitedNodes) {
        stopReason = 'maxVisitedNodes';
        stopped = true;
        return;
      }
      visitedNodes += 1;

      if (chosen.length === subjectOrder.length) {
        if (strategies.length >= maxResults) {
          stopReason = 'maxResults';
          stopped = true;
          return;
        }
        strategies.push(buildStrategy());
        return;
      }

      // MRV: choose the unassigned subject with the fewest feasible selections.
      var best = null;
      for (var i = 0; i < domains.length; i += 1) {
        var domain = domains[i];
        if (chosenMap.has(domain.subjectId)) continue;
        var feasible = [];
        for (var j = 0; j < domain.selections.length; j += 1) {
          if (isCompatible(domain.selections[j])) feasible.push(domain.selections[j]);
        }
        if (feasible.length === 0) return; // dead branch (incremental pruning)
        if (!best || feasible.length < best.feasible.length) {
          best = { subjectId: domain.subjectId, feasible: feasible };
        }
      }
      if (!best) return;

      for (var k = 0; k < best.feasible.length; k += 1) {
        if (stopped) break;
        var candidate = best.feasible[k];
        chosen.push({ subjectId: best.subjectId, selection: candidate });
        chosenMap.set(best.subjectId, { selection: candidate });
        dfs();
        chosen.pop();
        chosenMap.delete(best.subjectId);
      }
    }

    dfs();

    return {
      strategies: strategies,
      truncated: stopReason !== null,
      stopReason: stopReason,
      visitedNodes: visitedNodes,
      subjectIds: subjectIds,
      errors: []
    };
  }

  /* ================================================================== */
  /* Exports                                                             */
  /* ================================================================== */

  var scheduler = {
    validateSubject: validateSubject,
    validateTimeline: validateTimeline,
    validateClassInternal: validateClassInternal,
    checkTimelineConflict: checkTimelineConflict,
    getPracticeGroups: getPracticeGroups,
    getPracticeGroup: getPracticeGroup,
    getPracticeGroupName: getPracticeGroupName,
    listClassSelections: listClassSelections,
    getSelectionTimelines: getSelectionTimelines,
    selectionKey: selectionKey,
    selectionKeyOf: selectionKeyOf,
    findSelectionConflicts: findSelectionConflicts,
    findScheduleConflictsForCandidate: findScheduleConflictsForCandidate,
    findAlternativeSelections: findAlternativeSelections,
    findValidStrategies: findValidStrategies,
    summarizeSelections: summarizeSelections
  };

  ScheduleApp.scheduler = scheduler;
  if (typeof module !== 'undefined' && module.exports) module.exports = scheduler;
}());
