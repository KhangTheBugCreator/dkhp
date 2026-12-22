/* tvu-import.js — Parse API TVU (w-locdsnhomto), map to Subject/ClassSection,
 * filter rows, and merge an imported dataset into the current app state.
 * Pure logic: no DOM dependency. Runs in browser (ScheduleApp.tvuImport) and Node.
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

  function toStr(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function optionalNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    var n = typeof value === 'number' ? value : Number(String(value).trim());
    return isFinite(n) ? n : null;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function safeAscii(value) {
    var s = toStr(value).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'x';
  }

  function shortHash(str) {
    var h = 2166136261;
    var text = String(str == null ? '' : str);
    for (var i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function timelineScheduleKey(tl) {
    return [tl.weekday, tl.periodStart, tl.periodEnd, tl.startDate, tl.endDate].join('|');
  }

  /* ================================================================== */
  /* TKB parsing                                                         */
  /* ================================================================== */

  function normalizeVnDate(token) {
    var m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(token);
    if (!m) return null;
    var d = Number(m[1]);
    var mo = Number(m[2]);
    var y = Number(m[3]);
    if (y < 100) y = 2000 + y;
    var date = String(y) + '-' + pad2(mo) + '-' + pad2(d);
    return utils.isValidDateString(date) ? date : null;
  }

  function parseTkbSegment(rawSegment) {
    var rawText = String(rawSegment == null ? '' : rawSegment).replace(/&nbsp;/gi, ' ');
    var isPractice = /\(\s*TH\s*\)/i.test(rawText);
    var cleaned = rawText.replace(/\(\s*TH\s*\)/gi, ' ').replace(/\s+/g, ' ').trim();

    var weekday = null;
    var wd = cleaned.match(/Thứ\s*([2-7])/i);
    if (wd) {
      weekday = Number(wd[1]) - 1; // Thứ 2 -> JS 1, ..., Thứ 7 -> JS 6
    } else if (/Chủ\s*nhật/i.test(cleaned) || /(?:^|[\s,])CN(?:$|[\s,])/i.test(cleaned)) {
      weekday = 0;
    }

    var periodStart = null;
    var periodEnd = null;
    var pm = cleaned.match(/tiết\s*(\d+)\s*(?:->|→|-|–)\s*(\d+)/i);
    if (pm) {
      periodStart = Number(pm[1]);
      periodEnd = Number(pm[2]);
    } else {
      var single = cleaned.match(/tiết\s*(\d+)/i);
      if (single) {
        periodStart = Number(single[1]);
        periodEnd = periodStart;
      }
    }

    var room = '';
    var rm = cleaned.match(/(?:^|,)\s*Ph\s*:?\s*([^,]+)/i);
    if (rm) room = rm[1].trim();

    var gv = '';
    var gm = cleaned.match(/(?:^|,)\s*GV\s*:?\s*([^,]+)/i);
    if (gm) gv = gm[1].trim();

    var dateTokens = [];
    var dateRe = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/g;
    var dm;
    while ((dm = dateRe.exec(cleaned)) !== null) {
      dateTokens.push(dm[0]);
    }
    var dates = [];
    for (var i = 0; i < dateTokens.length; i += 1) {
      var normalized = normalizeVnDate(dateTokens[i]);
      if (!normalized) {
        return { ok: false, error: 'Ngày không hợp lệ: ' + dateTokens[i] };
      }
      dates.push(normalized);
    }

    if (weekday === null) return { ok: false, error: 'Không đọc được thứ học.' };
    if (periodStart === null || periodEnd === null) return { ok: false, error: 'Không đọc được tiết học.' };
    if (dates.length === 0) return { ok: false, error: 'Không đọc được ngày học.' };

    var startDate = dates[0];
    var endDate = dates.length > 1 ? dates[1] : dates[0];
    if (startDate > endDate) return { ok: false, error: 'Ngày kết thúc trước ngày bắt đầu.' };

    var session = periodStart >= 6 ? 'afternoon' : 'morning';
    return {
      ok: true,
      timeline: {
        stage: isPractice ? 'practice' : 'theory',
        startDate: startDate,
        endDate: endDate,
        weekday: weekday,
        session: session,
        periodStart: periodStart,
        periodEnd: periodEnd,
        room: room,
        gv: gv
      }
    };
  }

  function parseTkbText(tkb) {
    var text = tkb === null || tkb === undefined ? '' : String(tkb);
    var parts = text.split(/<hr\s*\/?>/i);
    var timelines = [];
    var errors = [];
    for (var i = 0; i < parts.length; i += 1) {
      var segment = parts[i].trim();
      if (!segment) continue;
      var parsed = parseTkbSegment(segment);
      if (parsed.ok) timelines.push(parsed.timeline);
      else errors.push({ segment: segment, message: parsed.error });
    }
    return { timelines: timelines, errors: errors };
  }

  /* ================================================================== */
  /* Raw tab-separated table (paste) parsing                             */
  /* ================================================================== */

  function countTabs(line) {
    var count = 0;
    for (var i = 0; i < line.length; i += 1) {
      if (line.charAt(i) === '\t') count += 1;
    }
    return count;
  }

  function parseRawHeaderLine(line) {
    var fields = line.split('\t');
    if (fields.length >= 9) {
      return {
        ma_mon: toStr(fields[0]),
        ten_mon: toStr(fields[1]),
        nhom: toStr(fields[2]),
        to: toStr(fields[3]),
        so_tc: toStr(fields[4]),
        lop: toStr(fields[5]),
        sl_cp: toStr(fields[6]),
        sl_cl: toStr(fields[7]),
        tkbFirst: fields.slice(8).join('\t')
      };
    }
    if (fields.length === 8) {
      // Fallback when the "to" column is missing.
      return {
        ma_mon: toStr(fields[0]),
        ten_mon: toStr(fields[1]),
        nhom: toStr(fields[2]),
        to: '',
        so_tc: toStr(fields[3]),
        lop: toStr(fields[4]),
        sl_cp: toStr(fields[5]),
        sl_cl: toStr(fields[6]),
        tkbFirst: fields[7]
      };
    }
    return null;
  }

  function looksLikeRawHeader(line) {
    var tabs = countTabs(line);
    if (tabs >= 8) return true;
    if (tabs !== 7) return false;
    var fields = line.split('\t');
    if (fields.length !== 8) return false;
    var first = toStr(fields[0]);
    var second = toStr(fields[1]);
    if (!first || !second) return false;
    if (/^\s*(Thứ|CN|Chủ\s*nhật)/i.test(first)) return false;
    var numeric = 0;
    [fields[3], fields[5], fields[6]].forEach(function (value) {
      var text = toStr(value);
      if (text !== '' && isFinite(Number(text))) numeric += 1;
    });
    return numeric >= 2;
  }

  function extractRawTable(text) {
    var normalized = String(text === null || text === undefined ? '' : text)
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n');
    var lines = normalized.split('\n');
    var records = [];
    var current = null;
    var errors = [];

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (line.trim() === '') continue;
      if (looksLikeRawHeader(line)) {
        var header = parseRawHeaderLine(line);
        if (!header || !header.ma_mon) {
          errors.push({
            lineIndex: i,
            line: line,
            message: 'Dòng đầu tổ không hợp lệ (thiếu ma_mon hoặc không đủ cột).'
          });
          current = null;
          continue;
        }
        current = { header: header, lines: [], headerLine: line, lineIndex: i };
        records.push(current);
        var firstTkb = toStr(header.tkbFirst);
        if (firstTkb) current.lines.push({ text: firstTkb, lineIndex: i });
        continue;
      }
      if (!current) {
        errors.push({
          lineIndex: i,
          line: line,
          message: 'Dòng lịch không thuộc tổ nào (thiếu dòng đầu 9 cột).'
        });
        continue;
      }
      current.lines.push({ text: line.trim(), lineIndex: i });
    }

    var rows = [];
    for (var r = 0; r < records.length; r += 1) {
      var record = records[r];
      var h = record.header;
      var maMon = toStr(h.ma_mon);
      var tenMon = toStr(h.ten_mon);
      var nhom = toStr(h.nhom);
      var to = toStr(h.to);
      var lop = toStr(h.lop);
      var soTc = optionalNumber(h.so_tc);
      var slCp = optionalNumber(h.sl_cp);
      var slCl = optionalNumber(h.sl_cl);
      var timelines = [];
      var parseErrors = [];

      if (record.lines.length === 0) {
        parseErrors.push({
          lineIndex: record.lineIndex,
          line: record.headerLine,
          ma_mon: maMon,
          ten_mon: tenMon,
          nhom: nhom,
          nhom_to: nhom,
          to: to,
          lop: lop,
          segment: record.headerLine,
          message: 'Tổ không có dòng lịch.'
        });
      }

      for (var l = 0; l < record.lines.length; l += 1) {
        var lineObj = record.lines[l];
        var parsed = parseTkbText(lineObj.text);
        for (var t = 0; t < parsed.timelines.length; t += 1) {
          timelines.push(parsed.timelines[t]);
        }
        for (var e = 0; e < parsed.errors.length; e += 1) {
          parseErrors.push({
            lineIndex: lineObj.lineIndex,
            line: lineObj.text,
            ma_mon: maMon,
            ten_mon: tenMon,
            nhom: nhom,
            nhom_to: nhom,
            to: to,
            lop: lop,
            segment: parsed.errors[e].segment,
            message: parsed.errors[e].message
          });
        }
      }

      rows.push({
        id_to_hoc: '',
        ma_mon: maMon,
        nhom: nhom,
        nhom_to: nhom,
        to: to,
        lop: lop,
        sl_dk: null,
        sl_cp: slCp,
        sl_cl: slCl,
        so_tc: soTc,
        tkb: record.lines.map(function (entry) { return entry.text; }).join('\n'),
        timelines: timelines,
        parseErrors: parseErrors,
        ten_mon: tenMon,
        ten_mon_eg: '',
        lecturerFallback: ''
      });
    }

    return {
      ok: rows.length > 0,
      rows: rows,
      subjectNames: {},
      errors: errors,
      pageCount: 1
    };
  }

  /* ================================================================== */
  /* Payload extraction: rows + subject-name table                       */
  /* ================================================================== */

  function extractPages(payloads) {
    var list = Array.isArray(payloads) ? payloads : [payloads];
    var rows = [];
    var rowKeys = Object.create(null);
    var subjectNames = Object.create(null);
    var errors = [];
    var pageCount = 0;

    for (var p = 0; p < list.length; p += 1) {
      var payload = list[p];
      if (typeof payload === 'string') {
        var cleanedText = payload.replace(/^\uFEFF/, '').trim();
        if (!cleanedText) {
          errors.push({ pageIndex: p, message: 'Nội dung JSON rỗng.' });
          continue;
        }
        try {
          payload = JSON.parse(cleanedText);
        } catch (err) {
          errors.push({ pageIndex: p, message: 'JSON không hợp lệ: ' + (err && err.message ? err.message : String(err)) });
          continue;
        }
      }
      if (payload === null || typeof payload !== 'object') {
        errors.push({ pageIndex: p, message: 'Dữ liệu trang không phải JSON object.' });
        continue;
      }
      pageCount += 1;

      var rootNode = hasOwn(payload, 'data') ? payload.data : payload;
      if (typeof rootNode === 'string') {
        try {
          rootNode = JSON.parse(rootNode);
        } catch (err2) {
          errors.push({ pageIndex: p, message: 'Trường "data" không phải JSON hợp lệ.' });
          continue;
        }
      }

      var foundClassRows = 0;
      var processed = new Set();
      var stack = [rootNode];

      function considerObject(obj) {
        if (!isObject(obj) || processed.has(obj)) return;
        processed.add(obj);
        if (!hasOwn(obj, 'ma_mon')) return;
        if (hasOwn(obj, 'tkb')) {
          foundClassRows += 1;
          addRow(obj, p);
          return;
        }
        if (typeof obj.ten_mon === 'string' && obj.ten_mon.trim() !== '') {
          var ma = toStr(obj.ma_mon);
          if (ma && !subjectNames[ma]) subjectNames[ma] = obj.ten_mon.trim();
        }
      }

      function addRow(raw, pageIndex) {
        var maMon = toStr(raw.ma_mon);
        if (!maMon) return;
        var idToHoc = toStr(raw.id_to_hoc);
        var nhomTo = toStr(raw.nhom_to) || toStr(raw.nhom);
        var to = toStr(raw.to);
        var lop = toStr(raw.lop);
        var tkb = raw.tkb === null || raw.tkb === undefined ? '' : String(raw.tkb);
        var rowKey = idToHoc ? 'id:' + idToHoc : 'row:' + [maMon, nhomTo, to, lop, tkb].join('|');
        if (rowKeys[rowKey]) return;
        rowKeys[rowKey] = true;

        var parsed = parseTkbText(tkb);
        var parseErrors = parsed.errors.map(function (entry) {
          return {
            pageIndex: pageIndex,
            id_to_hoc: idToHoc,
            ma_mon: maMon,
            nhom_to: nhomTo,
            to: to,
            lop: lop,
            segment: entry.segment,
            message: entry.message
          };
        });

        rows.push({
          id_to_hoc: idToHoc,
          ma_mon: maMon,
          nhom_to: nhomTo,
          to: to,
          lop: lop,
          sl_dk: optionalNumber(raw.sl_dk),
          sl_cp: optionalNumber(raw.sl_cp),
          sl_cl: optionalNumber(raw.sl_cl),
          so_tc: optionalNumber(raw.so_tc),
          tkb: tkb,
          timelines: parsed.timelines,
          parseErrors: parseErrors,
          ten_mon: toStr(raw.ten_mon),
          ten_mon_eg: toStr(raw.ten_mon_eg),
          lecturerFallback: toStr(raw.ten_gv) || toStr(raw.giang_vien) || toStr(raw.gv) || toStr(raw.gv_chinh)
        });
      }

      while (stack.length > 0) {
        var node = stack.pop();
        if (node === null || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          for (var i = node.length - 1; i >= 0; i -= 1) {
            var element = node[i];
            if (element !== null && typeof element === 'object') {
              stack.push(element);
            }
          }
        } else {
          considerObject(node);
          for (var key in node) {
            if (!hasOwn(node, key)) continue;
            var value = node[key];
            if (value !== null && typeof value === 'object') stack.push(value);
          }
        }
      }

      if (foundClassRows === 0) {
        errors.push({ pageIndex: p, message: 'Không tìm thấy mảng lớp (ma_mon + tkb) trong trang.' });
      }
    }

    return {
      ok: rows.length > 0,
      rows: rows,
      subjectNames: subjectNames,
      errors: errors,
      pageCount: pageCount
    };
  }

  /* ================================================================== */
  /* Filtering                                                           */
  /* ================================================================== */

  function filterRows(rows, options) {
    var opts = options || {};
    var list = Array.isArray(rows) ? rows : [];
    var tokens = [];
    if (opts.filterText) {
      tokens = String(opts.filterText).split(/[\s,;]+/)
        .map(function (token) { return utils.normalizeForSearch(token); })
        .filter(function (token) { return token.length > 0; });
    }

    var result = [];
    var skippedFilter = 0;
    var skippedFull = 0;
    for (var i = 0; i < list.length; i += 1) {
      var row = list[i];
      if (!isObject(row)) continue;
      if (tokens.length > 0) {
        var haystack = utils.normalizeForSearch(row.ma_mon + ' ' + row.lop);
        var matched = false;
        for (var t = 0; t < tokens.length; t += 1) {
          if (haystack.indexOf(tokens[t]) !== -1) { matched = true; break; }
        }
        if (!matched) { skippedFilter += 1; continue; }
      }
      if (opts.skipFullGroups && row.sl_cl !== null && row.sl_cl !== undefined && row.sl_cl <= 0) {
        skippedFull += 1;
        continue;
      }
      result.push(row);
    }

    return {
      rows: result,
      stats: {
        rowsIn: list.length,
        rowsUsed: result.length,
        skippedByFilter: skippedFilter,
        skippedFullGroups: skippedFull
      }
    };
  }

  /* ================================================================== */
  /* Dataset building                                                    */
  /* ================================================================== */

  function resolveSubjectName(row, subjectNames) {
    return subjectNames[row.ma_mon] || row.ten_mon || row.ten_mon_eg || row.ma_mon;
  }

  function makeTimeline(tl, classId, groupKey) {
    var scheduleKey = timelineScheduleKey(tl);
    return {
      id: 'tvu-tl-' + shortHash(classId + '|' + tl.stage + '|' + groupKey + '|' + scheduleKey),
      stage: tl.stage,
      startDate: tl.startDate,
      endDate: tl.endDate,
      weekday: tl.weekday,
      session: tl.session,
      periodStart: tl.periodStart,
      periodEnd: tl.periodEnd
    };
  }

  function compareTimeline(a, b) {
    if (a.startDate < b.startDate) return -1;
    if (a.startDate > b.startDate) return 1;
    if (a.endDate < b.endDate) return -1;
    if (a.endDate > b.endDate) return 1;
    if (a.weekday !== b.weekday) return a.weekday - b.weekday;
    return a.periodStart - b.periodStart;
  }

  function buildDataset(extracted, options) {
    var opts = options || {};
    var source = isObject(extracted) ? extracted : {};
    var rows = Array.isArray(source.rows) ? source.rows : [];
    var subjectNames = isObject(source.subjectNames) ? source.subjectNames : {};
    var usePracticeSkip = !!opts.skipFullPracticeOnly;
    var filterOpts = { filterText: opts.filterText };
    if (!usePracticeSkip) filterOpts.skipFullGroups = opts.skipFullGroups;
    var filter = filterRows(rows, filterOpts);
    var usedRows = filter.rows;
    var skippedFullCount = 0;

    var classGroups = Object.create(null);
    var classOrder = [];

    for (var r = 0; r < usedRows.length; r += 1) {
      var row = usedRows[r];
      var classKey = row.ma_mon + '|' + row.nhom_to + '|' + row.lop;
      var group = classGroups[classKey];
      if (!group) {
        group = {
          classKey: classKey,
          maMon: row.ma_mon,
          nhomTo: row.nhom_to,
          lop: row.lop,
          name: resolveSubjectName(row, subjectNames),
          theory: [],
          theoryKeys: Object.create(null),
          groupMap: Object.create(null),
          groupOrder: [],
          gvTheory: '',
          gvPractice: '',
          gvFallback: '',
          slDk: null,
          slCp: null,
          slCl: null,
          soTc: row.so_tc !== undefined && row.so_tc !== null ? row.so_tc : null,
          hadPracticeRows: false,
          hasAvailableRow: false
        };
        classGroups[classKey] = group;
        classOrder.push(group);
      }

      var rowFull = usePracticeSkip && opts.skipFullGroups &&
        row.sl_cl !== null && row.sl_cl !== undefined && row.sl_cl <= 0;
      if (rowFull) skippedFullCount += 1;
      else group.hasAvailableRow = true;
      if ((group.soTc === null || group.soTc === undefined) && row.so_tc !== null && row.so_tc !== undefined) {
        group.soTc = row.so_tc;
      }
      if (!rowFull) {
        if (row.sl_dk !== null && row.sl_dk !== undefined) group.slDk = (group.slDk || 0) + row.sl_dk;
        if (row.sl_cp !== null && row.sl_cp !== undefined) group.slCp = (group.slCp || 0) + row.sl_cp;
        if (row.sl_cl !== null && row.sl_cl !== undefined) group.slCl = (group.slCl || 0) + row.sl_cl;
      }
      if (!group.gvFallback && row.lecturerFallback) group.gvFallback = row.lecturerFallback;

      var hasPracticeForRow = false;
      for (var t = 0; t < row.timelines.length; t += 1) {
        var tl = row.timelines[t];
        if (tl.stage === 'theory') {
          if (!group.gvTheory && tl.gv) group.gvTheory = tl.gv;
          var theoryKey = timelineScheduleKey(tl);
          if (!group.theoryKeys[theoryKey]) {
            group.theoryKeys[theoryKey] = true;
            group.theory.push(tl);
          }
        } else if (tl.stage === 'practice') {
          hasPracticeForRow = true;
          group.hadPracticeRows = true;
          if (rowFull) continue;
          var toKey = row.to || '';
          var practiceGroup = group.groupMap[toKey];
          if (!practiceGroup) {
            practiceGroup = {
              toKey: toKey,
              name: toKey ? ('Tổ ' + toKey) : 'TH',
              timelines: [],
              timelineKeys: Object.create(null),
              gv: '',
              room: '',
              slCl: null,
              slCp: null
            };
            group.groupMap[toKey] = practiceGroup;
            group.groupOrder.push(practiceGroup);
          }
          if (!practiceGroup.gv && tl.gv) practiceGroup.gv = tl.gv;
          if (!practiceGroup.room && tl.room) practiceGroup.room = tl.room;
          var practiceKey = timelineScheduleKey(tl);
          if (!practiceGroup.timelineKeys[practiceKey]) {
            practiceGroup.timelineKeys[practiceKey] = true;
            practiceGroup.timelines.push(tl);
          }
          if (!group.gvPractice && tl.gv) group.gvPractice = tl.gv;
        }
      }

      if (hasPracticeForRow && !rowFull) {
        var pg = group.groupMap[row.to || ''];
        if (pg) {
          if (row.sl_cl !== null && row.sl_cl !== undefined) pg.slCl = (pg.slCl || 0) + row.sl_cl;
          if (row.sl_cp !== null && row.sl_cp !== undefined) pg.slCp = (pg.slCp || 0) + row.sl_cp;
        }
      }
    }

    var subjects = [];
    var subjectById = Object.create(null);
    var classes = [];
    var totalPracticeGroups = 0;
    var totalTheoryTimelines = 0;
    var totalPracticeTimelines = 0;

    for (var g = 0; g < classOrder.length; g += 1) {
      var clsGroup = classOrder[g];
      var classId = 'tvu-cls-' + safeAscii(clsGroup.maMon) + '-' + safeAscii(clsGroup.nhomTo) + '-' +
        safeAscii(clsGroup.lop) + '-' + shortHash(clsGroup.classKey);
      var lecturer = clsGroup.gvTheory || clsGroup.gvPractice || clsGroup.gvFallback || 'Chưa rõ';

      var theoryTimelines = clsGroup.theory.map(function (tl) {
        return makeTimeline(tl, classId, 'lt');
      });
      if (opts.sortTimelines) theoryTimelines.sort(compareTimeline);

      var practiceGroups = [];
      for (var gi = 0; gi < clsGroup.groupOrder.length; gi += 1) {
        var pgSrc = clsGroup.groupOrder[gi];
        if (pgSrc.timelines.length === 0) continue;
        var timelines = pgSrc.timelines.map(function (tl) {
          return makeTimeline(tl, classId, 'th:' + pgSrc.toKey);
        });
        if (opts.sortTimelines) timelines.sort(compareTimeline);
        var groupId = classId + '-g-' + safeAscii(pgSrc.toKey || 'th') + '-' + shortHash(pgSrc.toKey || 'th');
        var groupObj = {
          id: groupId,
          name: pgSrc.name,
          timelines: timelines
        };
        if (pgSrc.gv && pgSrc.gv !== lecturer) groupObj.gv = pgSrc.gv;
        if (pgSrc.room) groupObj.room = pgSrc.room;
        if (pgSrc.slCl !== null) groupObj.sl_cl = pgSrc.slCl;
        if (pgSrc.slCp !== null) groupObj.sl_cp = pgSrc.slCp;
        practiceGroups.push(groupObj);
        totalPracticeGroups += 1;
        totalPracticeTimelines += timelines.length;
      }
      if (usePracticeSkip && opts.skipFullGroups) {
        if (!clsGroup.hasAvailableRow) continue;
        if (clsGroup.hadPracticeRows && practiceGroups.length === 0) continue;
      }
      totalTheoryTimelines += theoryTimelines.length;

      if (theoryTimelines.length === 0 && practiceGroups.length === 0) continue;

      var subjectId = 'tvu-sub-' + safeAscii(clsGroup.maMon);
      if (!subjectById[subjectId]) {
        var subject = { id: subjectId, code: clsGroup.maMon, name: clsGroup.name };
        if (clsGroup.soTc !== null && clsGroup.soTc !== undefined) subject.so_tc = clsGroup.soTc;
        subjectById[subjectId] = subject;
        subjects.push(subject);
      } else if ((subjectById[subjectId].so_tc === undefined || subjectById[subjectId].so_tc === null) &&
        clsGroup.soTc !== null && clsGroup.soTc !== undefined) {
        subjectById[subjectId].so_tc = clsGroup.soTc;
      }

      var classObj = {
        id: classId,
        subjectId: subjectId,
        lecturer: lecturer,
        group: clsGroup.nhomTo || '—',
        className: clsGroup.lop || clsGroup.maMon,
        theoryTimelines: theoryTimelines,
        practiceGroups: practiceGroups
      };
      if (clsGroup.slDk !== null) classObj.sl_dk = clsGroup.slDk;
      if (clsGroup.slCp !== null) classObj.sl_cp = clsGroup.slCp;
      if (clsGroup.slCl !== null) classObj.sl_cl = clsGroup.slCl;
      classes.push(classObj);
    }

    var errors = Array.isArray(source.errors) ? source.errors.slice() : [];
    for (var u = 0; u < usedRows.length; u += 1) {
      var rowErrors = usedRows[u].parseErrors;
      if (Array.isArray(rowErrors)) {
        for (var pe = 0; pe < rowErrors.length; pe += 1) errors.push(rowErrors[pe]);
      }
    }

    var stats = {
      pages: source.pageCount || 0,
      rowsLoaded: rows.length,
      rowsIn: filter.stats.rowsIn,
      rowsUsed: filter.stats.rowsUsed,
      skippedByFilter: filter.stats.skippedByFilter,
      skippedFullGroups: usePracticeSkip ? skippedFullCount : filter.stats.skippedFullGroups,
      subjects: subjects.length,
      classes: classes.length,
      practiceGroups: totalPracticeGroups,
      theoryTimelines: totalTheoryTimelines,
      practiceTimelines: totalPracticeTimelines,
      parseErrors: errors.length
    };

    return {
      ok: true,
      subjects: subjects,
      classes: classes,
      registrations: {},
      stats: stats,
      errors: errors
    };
  }

  function createImport(payloads, options) {
    var extracted = extractPages(payloads);
    var dataset = buildDataset(extracted, options);
    return {
      ok: dataset.stats.classes > 0,
      extracted: extracted,
      subjects: dataset.subjects,
      classes: dataset.classes,
      registrations: {},
      stats: dataset.stats,
      errors: dataset.errors
    };
  }

  /* ================================================================== */
  /* Merging into an existing state                                      */
  /* ================================================================== */

  function mergeTimelineList(existing, incoming) {
    var result = Array.isArray(existing) ? existing.slice() : [];
    var keys = Object.create(null);
    for (var i = 0; i < result.length; i += 1) {
      if (isObject(result[i])) keys[timelineScheduleKey(result[i])] = true;
    }
    var list = Array.isArray(incoming) ? incoming : [];
    for (var j = 0; j < list.length; j += 1) {
      var tl = list[j];
      if (!isObject(tl)) continue;
      var key = timelineScheduleKey(tl);
      if (!keys[key]) {
        keys[key] = true;
        result.push(utils.deepClone(tl));
      }
    }
    result.sort(compareTimeline);
    return result;
  }

  function mergeGroup(targetGroups, incomingGroup) {
    var list = Array.isArray(targetGroups) ? targetGroups : [];
    var target = null;
    for (var i = 0; i < list.length; i += 1) {
      if (isObject(list[i]) && list[i].id === incomingGroup.id) { target = list[i]; break; }
    }
    if (!target) {
      var nameKey = utils.normalizeName(incomingGroup.name);
      for (var j = 0; j < list.length; j += 1) {
        if (isObject(list[j]) && utils.normalizeName(list[j].name) === nameKey) { target = list[j]; break; }
      }
    }
    if (!target) {
      list.push(utils.deepClone(incomingGroup));
      return list;
    }
    target.timelines = mergeTimelineList(target.timelines, incomingGroup.timelines);
    if (incomingGroup.gv !== undefined && incomingGroup.gv !== null && String(incomingGroup.gv).trim() !== '') {
      target.gv = incomingGroup.gv;
    }
    if (incomingGroup.room !== undefined && incomingGroup.room !== null && String(incomingGroup.room).trim() !== '') {
      target.room = incomingGroup.room;
    }
    if (typeof incomingGroup.sl_cl === 'number') target.sl_cl = incomingGroup.sl_cl;
    if (typeof incomingGroup.sl_cp === 'number') target.sl_cp = incomingGroup.sl_cp;
    return list;
  }

  function mergeClass(target, incoming) {
    if (incoming.subjectId) target.subjectId = incoming.subjectId;
    if (incoming.lecturer) target.lecturer = incoming.lecturer;
    if (incoming.group) target.group = incoming.group;
    if (incoming.className) target.className = incoming.className;
    if (typeof incoming.sl_dk === 'number') target.sl_dk = incoming.sl_dk;
    if (typeof incoming.sl_cp === 'number') target.sl_cp = incoming.sl_cp;
    if (typeof incoming.sl_cl === 'number') target.sl_cl = incoming.sl_cl;

    target.theoryTimelines = mergeTimelineList(target.theoryTimelines, incoming.theoryTimelines);
    var groups = Array.isArray(target.practiceGroups) ? target.practiceGroups : [];
    var incomingGroups = Array.isArray(incoming.practiceGroups) ? incoming.practiceGroups : [];
    for (var i = 0; i < incomingGroups.length; i += 1) {
      if (!isObject(incomingGroups[i])) continue;
      groups = mergeGroup(groups, incomingGroups[i]);
    }
    target.practiceGroups = groups;
    return target;
  }

  function mergeState(existingState, importedState) {
    var existing = isObject(existingState) ? existingState : { subjects: [], classes: [], registrations: {} };
    var imported = isObject(importedState) ? importedState : { subjects: [], classes: [], registrations: {} };
    var state = {
      subjects: utils.deepClone(Array.isArray(existing.subjects) ? existing.subjects : []),
      classes: utils.deepClone(Array.isArray(existing.classes) ? existing.classes : []),
      registrations: utils.deepClone(isObject(existing.registrations) ? existing.registrations : {})
    };

    var byId = Object.create(null);
    var byCode = Object.create(null);
    var byName = Object.create(null);
    for (var s = 0; s < state.subjects.length; s += 1) {
      var existingSubject = state.subjects[s];
      if (!isObject(existingSubject)) continue;
      if (existingSubject.id) byId[existingSubject.id] = existingSubject;
      if (existingSubject.code) byCode[utils.normalizeName(existingSubject.code)] = existingSubject;
      if (existingSubject.name) byName[utils.normalizeName(existingSubject.name)] = existingSubject;
    }

    var idMap = Object.create(null);
    var importedSubjects = Array.isArray(imported.subjects) ? imported.subjects : [];
    for (var i = 0; i < importedSubjects.length; i += 1) {
      var incomingSubject = importedSubjects[i];
      if (!isObject(incomingSubject)) continue;
      var codeKey = incomingSubject.code ? utils.normalizeName(incomingSubject.code) : '';
      var nameKey = incomingSubject.name ? utils.normalizeName(incomingSubject.name) : '';
      var targetSubject = (codeKey && byCode[codeKey]) ||
        (incomingSubject.id && byId[incomingSubject.id]) ||
        (nameKey && byName[nameKey]) ||
        null;
      if (targetSubject) {
        if (incomingSubject.name && String(incomingSubject.name).trim()) {
          targetSubject.name = String(incomingSubject.name).trim();
          if (nameKey) byName[nameKey] = targetSubject;
        }
        if (!targetSubject.code && incomingSubject.code) targetSubject.code = incomingSubject.code;
        if (typeof incomingSubject.so_tc === 'number') targetSubject.so_tc = incomingSubject.so_tc;
        if (incomingSubject.id) idMap[incomingSubject.id] = targetSubject.id;
      } else {
        var copySubject = utils.deepClone(incomingSubject);
        state.subjects.push(copySubject);
        if (copySubject.id) {
          idMap[copySubject.id] = copySubject.id;
          byId[copySubject.id] = copySubject;
        }
        if (copySubject.code) byCode[utils.normalizeName(copySubject.code)] = copySubject;
        if (copySubject.name) byName[utils.normalizeName(copySubject.name)] = copySubject;
      }
    }

    var classById = Object.create(null);
    for (var c = 0; c < state.classes.length; c += 1) {
      if (isObject(state.classes[c]) && state.classes[c].id) classById[state.classes[c].id] = state.classes[c];
    }
    var importedClasses = Array.isArray(imported.classes) ? imported.classes : [];
    for (var k = 0; k < importedClasses.length; k += 1) {
      if (!isObject(importedClasses[k]) || !importedClasses[k].id) continue;
      var incomingClass = utils.deepClone(importedClasses[k]);
      if (incomingClass.subjectId && idMap[incomingClass.subjectId]) {
        incomingClass.subjectId = idMap[incomingClass.subjectId];
      }
      var targetClass = classById[incomingClass.id];
      if (targetClass) {
        mergeClass(targetClass, incomingClass);
      } else {
        state.classes.push(incomingClass);
        classById[incomingClass.id] = incomingClass;
      }
    }

    return state;
  }

  /* ================================================================== */
  /* Exports                                                             */
  /* ================================================================== */

  var tvuImport = {
    parseTkbSegment: parseTkbSegment,
    parseTkbText: parseTkbText,
    parseTkb: parseTkbText,
    extractPages: extractPages,
    extractRawTable: extractRawTable,
    filterRows: filterRows,
    buildDataset: buildDataset,
    createImport: createImport,
    mergeState: mergeState,
    timelineScheduleKey: timelineScheduleKey
  };

  ScheduleApp.tvuImport = tvuImport;
  if (typeof module !== 'undefined' && module.exports) module.exports = tvuImport;
}());
