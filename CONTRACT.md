# CONTRACT — Quản lý chiến lược đăng ký học phần & phát hiện trùng lịch

> **Phiên bản:** 1.0 — Wave 0 (Lead khóa kiến trúc). Mọi subagent phải tuân thủ chính xác file này.
> **Nguyên tắc bất di bất dịch:** HTML/CSS/JS thuần, **không** framework, **không** CDN/network, **không** ES module.
> Mọi file chạy trên trình duyệt dùng `<script src="...">` cổ điển; mọi module gắn vào **một namespace duy nhất** `window.ScheduleApp`.
> `js/utils.js` và `js/scheduler.js` phải chạy được cả trình duyệt và Node (CommonJS) để test.

---

## 1. Cấu trúc file & quyền sở hữu

```text
index.html                 — Subagent C
css/styles.css             — Subagent C
js/utils.js                — Subagent A
js/scheduler.js            — Subagent A
js/storage.js              — Subagent B
js/seed.js                 — Subagent B
js/ui-manage.js            — Subagent E
js/ui-register.js          — Subagent E
js/ui-strategies.js        — Subagent F
js/ui-timetable.js         — Subagent F
js/app.js                  — Lead (Wave 1/2)
tests/test-scheduler.js    — Subagent D
CONTRACT.md                — Lead ONLY
CONTEXT.md                 — Lead ONLY
```

Thứ tự nạp script bắt buộc trong `index.html` (cuối `<body>`):

```html
<script src="js/utils.js"></script>
<script src="js/scheduler.js"></script>
<script src="js/storage.js"></script>
<script src="js/seed.js"></script>
<script src="js/ui-manage.js"></script>
<script src="js/ui-register.js"></script>
<script src="js/ui-strategies.js"></script>
<script src="js/ui-timetable.js"></script>
<script src="js/app.js"></script>
```

Không subagent nào được sửa file ngoài quyền sở hữu của mình. Không sửa `CONTRACT.md`/`CONTEXT.md`.

---

## 2. Data Schema & hằng số

### 2.1. Entity

```js
// Subject
{
  id: string,          // bắt buộc, duy nhất, non-empty
  code: string,        // tùy chọn; thiếu/null -> ''; luôn được trim
  name: string         // bắt buộc; duy nhất theo normalizeName (trim + lowercase, NFC)
}

// ClassSection
{
  id: string,
  subjectId: string,
  lecturer: string,          // bắt buộc
  group: string,             // bắt buộc, giữ nguyên chuỗi (VD "01", "N1")
  labGroup: string,          // optional; thiếu/null -> ''; không bắt buộc
  className: string,         // bắt buộc
  theoryTimelines: TimelineEntry[],   // có thể rỗng nếu chỉ có thực hành
  practiceTimelines: TimelineEntry[]  // có thể rỗng nếu chỉ có lý thuyết
}
// Quy ước: một lớp phải có ÍT NHẤT 1 timeline trên tổng hai mảng (không chấp nhận lớp vô lịch).

// TimelineEntry
{
  id: string,
  stage: 'theory' | 'practice',
  startDate: 'YYYY-MM-DD',
  endDate: 'YYYY-MM-DD',
  weekday: 0..6,             // 0 = Chủ nhật, 1 = Thứ 2, ..., 6 = Thứ 7 (chuẩn JS getUTCDay)
  session: 'morning' | 'afternoon',
  periodStart: number,       // số nguyên
  periodEnd: number          // số nguyên, periodStart <= periodEnd
}
```

Trong `theoryTimelines`, mọi entry phải có `stage === 'theory'`; trong `practiceTimelines`, mọi entry phải có `stage === 'practice'`.

### 2.2. Quy tắc tiết (KHÓA CỨNG)

```js
PERIOD_RULES = {
  theory:   { morning: { min: 1, max: 4 }, afternoon: { min: 6, max: 9 } },
  practice: { morning: { min: 1, max: 5 }, afternoon: { min: 6, max: 10 } }
}
```

- Sáng LT: 1–4; Sáng TH: 1–5; Chiều LT: 6–9; Chiều TH: 6–10.
- Mặc định khi chọn `Buổi` + loại giai đoạn: điền full khung (VD Sáng + TH → 1–5). Cho phép thu hẹp trong khung (VD 1–2, 3–4).
- Không hợp lệ: ngoài khung, không phải số nguyên, `periodStart > periodEnd`.

### 2.3. Hằng số & nhãn

```js
STAGES = ['theory', 'practice'];
SESSIONS = ['morning', 'afternoon'];
STAGE_LABELS = { theory: 'Lý thuyết', practice: 'Thực hành' };
STAGE_SHORT_LABELS = { theory: 'LT', practice: 'TH' };
SESSION_LABELS = { morning: 'Sáng', afternoon: 'Chiều' };

// Mảng INDEX THEO GIÁ TRỊ JS WEEKDAY (0..6)
WEEKDAYS = [
  { value: 0, label: 'Chủ nhật', short: 'CN' },
  { value: 1, label: 'Thứ 2', short: 'T2' },
  { value: 2, label: 'Thứ 3', short: 'T3' },
  { value: 3, label: 'Thứ 4', short: 'T4' },
  { value: 4, label: 'Thứ 5', short: 'T5' },
  { value: 5, label: 'Thứ 6', short: 'T6' },
  { value: 6, label: 'Thứ 7', short: 'T7' }
];
WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // thứ tự hiển thị: Thứ 2 -> Chủ nhật

SOLVER_DEFAULTS = { maxResults: 200, maxVisitedNodes: 100000 };
```

### 2.4. Ngày tháng — quy ước UTC

- **KHÔNG** dùng `new Date('YYYY-MM-DD')` hay `Date.parse('YYYY-MM-DD')` cho nghiệp vụ.
- Parse chuỗi `YYYY-MM-DD` thành bộ `{y,m,d}`; kiểm tra ngày thực tồn tại (năm nhuận, tháng 1–12, ngày hợp lệ); đổi sang **số ngày UTC** bằng mốc UTC midnight cố định (`Date.UTC(y, m-1, d) / 86400000`, xử lý an toàn cho năm < 100 bằng `setUTCFullYear`).
- `dayOfWeek` từ số ngày: mốc `1970-01-01` là Thứ 5 (JS weekday 4) → `((dayNumber + 4) % 7 + 7) % 7`.
- Mọi phép cộng/trừ ngày làm trên số ngày UTC; format lại bằng UTC getters, không dùng local getters.
- `todayDateString()` là ngoại lệ: lấy ngày **local** hiện tại của người dùng (để "tuần hiện tại" đúng theo lịch người dùng), format tay bằng local getters, không qua ISO UTC.

---

## 3. `js/utils.js` — API public (`ScheduleApp.utils`)

Gắn vào `window.ScheduleApp.utils`; cuối file:
```js
if (typeof module !== 'undefined' && module.exports) module.exports = ScheduleApp.utils;
```
(Cần đảm bảo `ScheduleApp` tồn tại cả trong Node: `const root = typeof window !== 'undefined' ? window : globalThis; const ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};`)

### 3.1. Hằng số
Export đúng các hằng ở mục 2.2–2.3: `PERIOD_RULES`, `STAGES`, `SESSIONS`, `STAGE_LABELS`, `STAGE_SHORT_LABELS`, `SESSION_LABELS`, `WEEKDAYS`, `WEEKDAY_ORDER`, `SOLVER_DEFAULTS`.

### 3.2. Hàm ngày tháng
| Hàm | Mô tả / return |
|---|---|
| `parseDateParts(str)` | `{y,m,d}` nếu chuỗi đúng `YYYY-MM-DD` và là ngày có thật; ngược lại `null`. Năm 4 chữ số. Không nhận rác. |
| `isValidDateString(str)` | boolean = `parseDateParts(str) !== null`. |
| `toDayNumber(dateStr)` | số nguyên ngày UTC kể từ 1970-01-01 (có thể âm), hoặc `null` nếu invalid. |
| `fromDayNumber(dayNumber)` | `'YYYY-MM-DD'` (UTC), hoặc `null` nếu input không phải số hữu hạn. |
| `dayOfWeekFromDayNumber(dayNumber)` | `0..6` (0 = CN). |
| `dayOfWeek(dateStr)` | `0..6` hoặc `null` nếu invalid. |
| `addDays(dateStr, days)` | `'YYYY-MM-DD'` sau khi cộng `days` (số nguyên, có thể âm), hoặc `null` nếu invalid. |
| `diffDays(fromDateStr, toDateStr)` | `toDayNumber(to) - toDayNumber(from)`; `null` nếu invalid. |
| `getWeekStart(dateStr)` | Thứ 2 của tuần chứa `dateStr` (tuần Thứ 2 → Chủ nhật). Chủ nhật lùi về Thứ 2 trước đó 6 ngày. `null` nếu invalid. |
| `todayDateString(now?)` | Ngày local hôm nay `'YYYY-MM-DD'`. Tham số `now` (Date) tùy chọn để test. |
| `formatDateVN(dateStr)` | `'DD/MM/YYYY'`; `''` nếu invalid. |
| `formatDateRangeFull(start, end)` | Nếu `start === end`: `'DD/MM/YYYY'`; ngược lại `'DD/MM/YYYY – DD/MM/YYYY'` (dấu en dash, có khoảng trắng). `''` nếu invalid. |
| `formatDateRangeShort(start, end)` | Nếu `start === end`: `'DD/MM'`; ngược lại `'DD/MM–DD/MM'` (en dash, không khoảng trắng, đúng ví dụ `22/12–22/02`). `''` nếu invalid. |

### 3.3. Nhãn & tiện ích
| Hàm | Mô tả |
|---|---|
| `getWeekdayLabel(weekday, short?)` | `'Thứ 2'`…`'Chủ nhật'`; `short` → `'T2'`…`'CN'`; invalid → `''`. |
| `getSessionLabel(session)` | `'Sáng'`/`'Chiều'`; invalid → `''`. |
| `getStageLabel(stage)` | `'Lý thuyết'`/`'Thực hành'`; invalid → `''`. |
| `getPeriodsFor(stage, session)` | `{min, max}` từ `PERIOD_RULES`; invalid → `null`. |
| `normalizeName(str)` | `String(str ?? '').normalize('NFC').trim().toLowerCase()` — dùng để so trùng tên môn. |
| `normalizeForSearch(str)` | lowercase, bỏ dấu tiếng Việt (NFD + strip combining marks), `đ`→`d`, gộp khoảng trắng, trim. Dùng cho ô tìm kiếm. |
| `escapeHtml(value)` | Escape `& < > " '` (và backtick nếu muốn); `null/undefined` → `''`. An toàn cho cả nội dung và thuộc tính HTML. |
| `uid(prefix)` | Sinh ID duy nhất dạng `${prefix}-...` (prefix mặc định `'id'`). Dùng `Date.now`, bộ đếm tăng dần và random; không bao giờ trả chuỗi rỗng. |
| `deepClone(value)` | Clone sâu bằng JSON (dữ liệu thuần JSON); có thể dùng cho seed. |

### 3.4. Test bắt buộc cho utils
- `dayOfWeek('2026-12-22') === 2` (Thứ 3); `dayOfWeek('2027-01-01') === 5` (Thứ 6); Chủ nhật → 0.
- `2028-02-29` hợp lệ; `2027-02-29` không hợp lệ; `2026-04-31` không hợp lệ; `2026-13-01` không hợp lệ.
- `addDays('2026-12-31', 1) === '2027-01-01'`; `addDays('2026-03-01', -1) === '2026-02-28'`; `addDays('2028-03-01', -1) === '2028-02-29'`.
- `getWeekStart('2026-12-22') === '2026-12-21'`; `getWeekStart('2026-12-27') === '2026-12-21'` (CN); `getWeekStart('2026-12-21') === '2026-12-21'`.
- Kết quả không phụ thuộc múi giờ máy (chạy test với `TZ=Asia/Saigon` và `TZ=America/Los_Angeles` nếu có thể).
- `escapeHtml('<img src=x onerror="a">')` không còn thẻ/attribute thô.
- `normalizeName('  Tích Phân A1  ')` khớp `normalizeName('tích phân a1')`.

---

## 4. `js/scheduler.js` — API public (`ScheduleApp.scheduler`)

Thuần logic, **KHÔNG DOM**, **KHÔNG localStorage**. Gắn vào `ScheduleApp.scheduler`; export CommonJS tương tự utils. Có thể dùng `ScheduleApp.utils` (trong Node, `require('./utils.js')`; trong browser, `ScheduleApp.utils`). Không phụ thuộc file UI.

### 4.1. Kiểu kết quả validate

```js
ValidationIssue = {
  field: string,             // 'name' | 'startDate' | 'endDate' | 'weekday' | 'session' | 'periodStart' | 'periodEnd' | 'stage' | 'id' | 'lecturer' | 'group' | 'className' | 'labGroup' | 'subjectId' | 'timelines' | ...
  message: string,           // tiếng Việt, rõ nghĩa
  timelineId?: string,       // chỉ có với lỗi thuộc timeline
  timelineStage?: 'theory'|'practice',
  timelineIndex?: number     // 0-based trong mảng tương ứng
}
ValidationResult = { valid: boolean, errors: ValidationIssue[] };
```

### 4.2. `validateSubject(subject, existingSubjects = [])`
- Kiểm tra `id` non-empty; `name` non-empty; `code` nếu có phải là string (null/undefined coi như `''`).
- `name` duy nhất theo `normalizeName` so với `existingSubjects`, **bỏ qua** subject có cùng `id` (phục vụ sửa).
- Trả `ValidationResult`.
- Messages: `'Tên môn học là bắt buộc.'`; `'Tên môn học đã tồn tại (không phân biệt hoa/thường).'`; `'Mã môn học không hợp lệ.'`.

### 4.3. `validateTimeline(entry)`
Kiểm tra theo thứ tự logic, gom mọi lỗi có thể:
1. `entry` phải là object; `id` non-empty; `stage` ∈ `theory|practice`; `weekday` là số nguyên 0..6; `session` ∈ `morning|afternoon`.
2. `startDate`, `endDate` phải là ngày hợp lệ `YYYY-MM-DD`; nếu cả hai hợp lệ và `startDate > endDate` → lỗi rõ:
   `'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.'` (field `endDate`, vẫn gắn `timelineId`/`timelineStage` nếu xác định được).
   Ngày thiếu/sai: `'Ngày bắt đầu không hợp lệ (định dạng YYYY-MM-DD).'` / `'Ngày kết thúc không hợp lệ (định dạng YYYY-MM-DD).'`.
3. `periodStart`, `periodEnd` phải là số nguyên; nếu `periodStart > periodEnd` → `'Tiết bắt đầu phải nhỏ hơn hoặc bằng tiết kết thúc.'`.
4. Nếu `stage` + `session` hợp lệ: mọi tiết phải nằm trong `[min,max]` tương ứng; ngoài khung → lỗi rõ, VD:
   `'Lý thuyết buổi sáng chỉ cho phép tiết 1–4.'`, `'Thực hành buổi sáng chỉ cho phép tiết 1–5.'`,
   `'Lý thuyết buổi chiều chỉ cho phép tiết 6–9.'`, `'Thực hành buổi chiều chỉ cho phép tiết 6–10.'`.
5. Trả `ValidationResult`; mọi issue có `timelineId` (nếu entry có `id`) và `timelineStage` (nếu stage hợp lệ).

**Hợp lệ:** Sáng LT 1–4; Sáng TH 1–5; Chiều LT 6–9; Chiều TH 6–10; thu hẹp bên trong (1–2, 3–4, 6–8…).
**Không hợp lệ:** Sáng LT có tiết 5; Chiều LT có tiết 10; ngoài khung; start > end; thiếu ngày; weekday ngoài 0..6; weekday không nguyên.

### 4.4. `validateClassInternal(classSection)`
Trả:

```js
{
  valid: boolean,                    // errors.length === 0 && conflicts.length === 0
  errors: ValidationIssue[],         // lỗi cấu trúc/dữ liệu (KHÔNG gồm overlap nội bộ)
  conflicts: ConflictDetail[]        // các cặp timeline tự trùng bên trong lớp
}
```

- Lỗi cấu trúc: `id` non-empty; `subjectId` non-empty; `lecturer`, `group`, `className` non-empty sau trim; `labGroup` nếu có phải string (rỗng hợp lệ); `theoryTimelines`/`practiceTimelines` phải là mảng; ít nhất 1 timeline tổng cộng; timeline phải là object; mỗi entry phải qua `validateTimeline`; stage phải khớp mảng chứa nó; `timeline.id` không trùng trong cùng lớp (báo lỗi field `timelines`).
- Lỗi timeline phải kèm `timelineId`, `timelineStage`, `timelineIndex` để UI gắn lỗi vào đúng dòng.
- `conflicts`: so sánh **mọi cặp** timeline trong lớp (LT–LT, TH–TH, LT–TH) bằng `checkTimelineConflict`; mỗi cặp trùng push 1 `ConflictDetail`. Thứ tự: i<j theo thứ tự `theoryTimelines` rồi `practiceTimelines`.
- Lớp chỉ có LT **hoặc** chỉ có TH (mảng kia rỗng) vẫn hợp lệ. Cả hai rỗng → lỗi `'Lớp học phải có ít nhất một khoảng lịch lý thuyết hoặc thực hành.'` (field `timelines`).
- **QUAN TRỌNG:** `conflicts` không nằm trong `errors`, để UI phân biệt: lỗi cấu trúc → chặn lưu; tự trùng nội bộ → cảnh báo, cho phép xác nhận vẫn lưu.
- Hàm thuần, không mutate input.

### 4.5. `checkTimelineConflict(a, b)` → `ConflictDetail | null`

Điều kiện trùng (áp dụng cho mọi cặp stage, kể cả LT–TH):
1. `a.weekday === b.weekday`.
2. Giao tiết: `Math.max(a.periodStart, b.periodStart) <= Math.min(a.periodEnd, b.periodEnd)`.
3. Giao ngày: `overlapStart = max(a.startDate, b.startDate)`, `overlapEnd = min(a.endDate, b.endDate)`; cần `overlapStart <= overlapEnd`.
4. Tìm buổi thực sự rơi vào thứ học:
   ```js
   delta = (a.weekday - dayOfWeekFromDayNumber(overlapStart) + 7) % 7;
   firstHit = overlapStart + delta;
   if (firstHit > overlapEnd) return null; // KHÔNG trùng giả
   lastHit = firstHit + 7 * Math.floor((overlapEnd - firstHit) / 7);
   occurrenceCount = Math.floor((overlapEnd - firstHit) / 7) + 1;
   ```
5. Chỉ trả conflict khi `firstHit <= overlapEnd`. Input thiếu/sai ngày, weekday, tiết → trả `null` (không throw).

```js
ConflictDetail = {
  weekday: number,
  weekdayLabel: string,          // 'Thứ 3', 'Chủ nhật'...
  session: 'morning'|'afternoon',// = a.session (với dữ liệu hợp lệ, trùng tiết => cùng buổi)
  sessionLabel: string,          // 'Sáng' | 'Chiều'
  periodStart: number,           // giao tiết: max starts
  periodEnd: number,             // giao tiết: min ends
  overlapStart: 'YYYY-MM-DD',    // giao khoảng ngày (trước khi lọc thứ)
  overlapEnd: 'YYYY-MM-DD',
  firstHit: 'YYYY-MM-DD',        // buổi trùng đầu tiên
  lastHit: 'YYYY-MM-DD',         // buổi trùng cuối cùng
  occurrenceCount: number,       // số buổi trùng thực tế (>= 1)
  a: TimelineEntry,              // tham chiếu input a
  b: TimelineEntry               // tham chiếu input b
};
```

- Kiểm tra chéo: LT A × TH B, TH A × LT B đều phải phát hiện.
- Tiết 5 (TH sáng) vs tiết 6 (LT chiều): không giao tiết → `null`.
- Hai lớp cùng tiết, khoảng ngày giao nhau nhưng giao điểm không chứa thứ học → `null`.
- Giao đúng 1 ngày rơi đúng thứ → `firstHit === lastHit`, `occurrenceCount === 1`.
- `a`/`b` giữ nguyên tham chiếu; `a` là "candidate/first", `b` là "other/second" theo ngữ cảnh gọi.

### 4.6. `findClassConflicts(candidateClass, existingClasses)` → `ClassConflict[]`

So sánh **mọi** timeline của `candidateClass` với **mọi** timeline của từng lớp trong `existingClasses` (KHÔNG tự lọc cùng môn — việc lọc thuộc hàm cấp đăng ký). Không mutate input.

```js
ClassConflict = {
  candidateClass: ClassSection,
  existingClass: ClassSection,
  candidateTimeline: TimelineEntry,
  existingTimeline: TimelineEntry,
  detail: ConflictDetail   // detail.a === candidateTimeline, detail.b === existingTimeline
};
```

- Thứ tự ổn định: duyệt `existingClasses` theo thứ tự; với mỗi lớp, duyệt timeline candidate theo `theoryTimelines` rồi `practiceTimelines`; mỗi timeline candidate duyệt timeline existing theo `theoryTimelines` rồi `practiceTimelines`.
- Một cặp lớp có thể sinh nhiều phần tử (nhiều cặp timeline trùng). Không có trùng → `[]`.
- Input thiếu mảng timeline → coi như rỗng; không throw.

### 4.7. `findScheduleConflictsForCandidate(candidateClass, registeredClasses)` → `ClassConflict[]`

- Dùng cho luồng đăng ký: **bỏ qua** mọi lớp trong `registeredClasses` có `id === candidateClass.id` hoặc `subjectId === candidateClass.subjectId` (đổi lớp cùng môn không tính là tự trùng với lớp cũ).
- Gọi `findClassConflicts(candidateClass, còn lại)` và trả kết quả.
- Nếu candidate không có subjectId/id hợp lệ, vẫn lọc theo id; không throw.

### 4.8. `findAlternativeClasses(subjectId, candidateClassId, registeredClasses, allClasses)` → `ClassSection[]`

- Trả các lớp **cùng `subjectId`** trong `allClasses` (giữ thứ tự `allClasses`), thỏa:
  - không phải `candidateClassId` (nếu truyền),
  - không phải lớp đang được đăng ký của **cùng môn** (nếu có trong `registeredClasses`),
  - không trùng lịch với bất kỳ lớp nào đang đăng ký của **môn khác** (dùng `findScheduleConflictsForCandidate(alt, registeredClasses).length === 0`).
- Chỉ trả lớp của đúng môn đó; không trả lớp môn khác; không trả lớp hiện tại/candidate. Không mutate.
- Không có lựa chọn → `[]`.

### 4.9. `findValidStrategies(options)` → `StrategySearchResult`

```js
options = {
  subjectIds: string[],                    // bắt buộc; tự dedupe, giữ thứ tự xuất hiện đầu
  allClasses: ClassSection[],              // bắt buộc
  pinnedClassBySubject?: { [subjectId]: classId }, // tùy chọn; ghim cứng 1 lớp/môn
  excludedLecturers?: string[],            // tùy chọn; so khớp normalizeName(lecturer)
  excludedClassIds?: string[],             // tùy chọn
  maxResults?: number,                     // mặc định 200
  maxVisitedNodes?: number                 // mặc định 100000
};

StrategyResult = {
  id: string,                    // ổn định: subjectIds.map(s => s + ':' + classId).join('|')
  subjectIds: string[],          // cùng thứ tự subjectIds đầu vào
  classIds: string[],            // theo thứ tự subjectIds
  picks: Array<{ subjectId: string, classId: string }>, // theo thứ tự subjectIds
  classes: ClassSection[],       // tham chiếu lớp đã chọn, theo thứ tự subjectIds
  summary: {
    weekdayCount: number,        // số thứ khác nhau có ít nhất 1 timeline
    morningCount: number,        // số thứ khác nhau có ít nhất 1 timeline buổi sáng
    afternoonCount: number       // số thứ khác nhau có ít nhất 1 timeline buổi chiều
  }
};

StrategySearchResult = {
  strategies: StrategyResult[],
  truncated: boolean,            // true khi stopReason !== null
  stopReason: null | 'maxResults' | 'maxVisitedNodes',
  visitedNodes: number,
  subjectIds: string[],          // đã dedupe
  errors: string[]               // lỗi cấu hình/không có lớp khả dụng; lỗi tiếng Việt
};
```

Quy tắc thuật toán:
- **Backtracking + MRV + incremental pruning.** Tại mỗi độ sâu, với từng môn chưa gán, tính tập lớp khả thi (không trùng với các lớp đã chọn); chọn môn có ít lớp khả thi nhất (hòa → môn đứng trước trong `subjectIds`); nếu có môn 0 khả thi → nhánh chết, quay lui. Thử từng lớp khả thi, kiểm tra trùng tăng dần với các lớp đã chọn.
- Mỗi môn đúng 1 lớp; không cặp lớp nào trùng lịch (dùng `checkTimelineConflict` trên mọi cặp timeline; có thể cache theo cặp class id). Không có chiến lược nào chứa cặp trùng.
- **Bộ lọc:** loại lớp có `id` trong `excludedClassIds` hoặc có `normalizeName(lecturer)` trong `excludedLecturers` (so khớp không phân biệt hoa/thường, trim). Nếu ghim lớp: lớp ghim phải tồn tại, thuộc đúng môn, và không bị loại trừ; nếu không → `errors` và `strategies: []`.
- `pinnedClassBySubject` cho môn không được chọn: bỏ qua. Giá trị rỗng/falsy: coi như không ghim.
- Môn được chọn nhưng không còn lớp khả dụng sau lọc/ghim → thêm lỗi rõ (có `subjectId`) và trả `strategies: []`.
- Không chọn môn nào → `strategies: []`, `errors: ['Chưa chọn môn học nào.']`, `truncated: false`, `stopReason: null`, `visitedNodes: 0`.
- Vô nghiệm do xung đột (domains không rỗng) → `strategies: []`, `errors: []`, `truncated: false`, `stopReason: null`.
- `maxResults` / `maxVisitedNodes`: nếu truyền số nguyên dương thì dùng; nếu không, dùng mặc định. `maxResults` mặc định 200, `maxVisitedNodes` mặc định 100000.
- **Cơ chế `truncated`:** khi đã có đúng `maxResults` chiến lược, tiếp tục tìm thêm; nếu tìm thấy chiến lược thứ `maxResults + 1` → không thêm, dừng, `stopReason='maxResults'`, `truncated=true`. Nếu tìm hết mà không còn → `truncated=false`, `stopReason=null` (đúng nghĩa "chỉ truncated khi còn thêm"). Không bao giờ trả quá `maxResults` chiến lược.
- **Node limit:** đếm mỗi lần gọi DFS (kể cả node gốc và node lá) là 1 node; trước khi vượt `maxVisitedNodes` thì dừng, `stopReason='maxVisitedNodes'`, `truncated=true`. `visitedNodes <= maxVisitedNodes` luôn đúng. Không bao giờ treo với dữ liệu lớn.
- `stopReason` ưu tiên cái xảy ra trước; nếu `maxResults` đạt và cũng chạm node limit trong lúc tìm thêm thì báo `maxVisitedNodes` (vẫn `truncated=true`).
- Kết quả ổn định, không trùng lặp chiến lược. Không mutate input.

**Ví dụ tối thiểu:** 2 môn, mỗi môn 2 lớp; nếu 3/4 tổ hợp trùng và 1 hợp lệ → trả đúng 1 chiến lược; nếu mọi tổ hợp trùng → `[]`; nếu 5 chiến lược, `maxResults: 2` → 2 chiến lược, `truncated: true`, `stopReason: 'maxResults'`.

Test bắt buộc cho solver:
- Tập nghiệm đúng (đối chiếu brute-force với dữ liệu nhỏ), không chiến lược nào chứa cặp trùng.
- Vô nghiệm → `[]`.
- `maxResults` (VD 2) → đúng 2, `truncated: true`; trường hợp có đúng 2 chiến lược và `maxResults: 2` → `truncated: false` (nếu cài đặt đúng cơ chế tìm thêm).
- Ghim lớp được tôn trọng; loại trừ GV (case-insensitive/trim) và lớp được tôn trọng; ghim bị loại trừ → lỗi.
- `maxVisitedNodes` nhỏ (VD 10) → không treo, `visitedNodes <= 10`, `truncated: true`, `stopReason: 'maxVisitedNodes'` khi bị cắt.
- Kiểm tra chéo LT–TH, không trùng giả, occurrenceCount = 1, năm nhuận, giao thừa.

---

## 5. `js/storage.js` & `js/seed.js`

### 5.1. `storage.js` (`ScheduleApp.storage`)

```js
STORAGE_KEY = 'dkhp.scheduleApp.v1';
SCHEMA_VERSION = 1;
```

Envelope lưu/export:
```js
{
  app: 'dkhp-schedule',
  schemaVersion: 1,
  savedAt: 'ISO-8601',
  subjects: Subject[],
  classes: ClassSection[],
  registrations: { [subjectId]: classId }
}
```

State trong app: `{ subjects, classes, registrations }` (có thể chứa field khác; storage chỉ lưu 3 field trên).

| Hàm | Mô tả |
|---|---|
| `createEmptyState()` | `{ subjects: [], classes: [], registrations: {} }` (object mới). |
| `validateState(input)` | Validate + normalize dữ liệu import/load. Trả `{ ok, errors, state? }`. `state` chỉ có khi `ok: true`, gồm bản clone đã trim/chuẩn hóa. Không mutate input. |
| `loadState()` | Đọc `localStorage[STORAGE_KEY]`. Không có dữ liệu → `{ ok:true, empty:true, state:createEmptyState(), errors:[] }`. Có dữ liệu hợp lệ → `{ ok:true, empty:false, state, errors:[] }`. JSON hỏng/schema sai/validate fail → `{ ok:false, empty:true, state:createEmptyState(), errors:[...] }`; **không throw**, **không tự xóa** key. localStorage không khả dụng → `{ ok:true, empty:true, state:createEmptyState(), errors:[] }`. |
| `saveState(state)` | Ghi envelope với `savedAt = new Date().toISOString()`. Trả `{ ok:boolean, errors:string[] }`; bắt lỗi quota/security, không throw. |
| `clearState()` | Xóa key localStorage (bỏ qua lỗi); trả `{ ok, errors }`. |
| `exportJSON(state)` | Trả chuỗi JSON pretty (2 spaces) của envelope, dùng `savedAt` hiện tại. Không cần localStorage. |
| `parseImport(text)` | Parse chuỗi JSON + validate; trả `{ ok, errors, state? }`. JSON lỗi cú pháp → `ok:false`, errors rõ. Không throw. |

Validate/normalize (`validateState`) — chặt nhưng cho phép dữ liệu hợp lệ đã lưu:
- Root phải là object (không array/null). `schemaVersion` nếu có phải `=== 1`; nếu thiếu chấp nhận (coi như 1). `app` nếu có phải `'dkhp-schedule'` (không bắt buộc).
- `subjects`: mảng bắt buộc. Mỗi phần tử: object; `id` string non-empty (trim); `name` string non-empty sau trim; `code` string hoặc null/undefined → ''; trim. ID subject duy nhất; tên chuẩn hóa duy nhất. Lỗi ghi rõ `subjects[i]`.
- `classes`: mảng bắt buộc. Mỗi phần tử: object; `id` non-empty duy nhất; `subjectId` non-empty và phải trỏ tới subject tồn tại; `lecturer`, `group`, `className` string non-empty sau trim; `labGroup` string hoặc null/undefined → ''; `theoryTimelines`, `practiceTimelines` phải là mảng; ít nhất 1 timeline; từng timeline validate bằng `scheduler.validateTimeline`, stage khớp mảng, `id` timeline không trùng trong lớp; timeline được clone/trim; **KHÔNG từ chối** lớp có timeline tự trùng nội bộ (đã cho phép lưu sau cảnh báo) — giữ nguyên.
- `registrations`: object (không array); nếu thiếu → `{}`; nếu null/sai kiểu → lỗi. Mỗi key/value string; subject tồn tại; class tồn tại; `class.subjectId === subjectId`; key sau trim khớp subject.id; mỗi môn tối đa 1 lớp (map tự nhiên). Lỗi ghi rõ.
- Trả state chỉ gồm các field chuẩn: subjects (id, code, name), classes (đủ field schema, labGroup luôn string), timeline (đủ field), registrations map. Không giữ field lạ.
- Lỗi tiếng Việt, liệt kê tối đa hợp lý (có thể nhiều); không throw.
- Import chấp nhận cả envelope export lẫn raw state `{subjects, classes, registrations}`; từ chối schemaVersion khác 1; từ chối JSON không phải object.

### 5.2. `seed.js` (`ScheduleApp.seed`)

```js
createSeedData() -> { subjects, classes, registrations } // bản mới hoàn toàn mỗi lần gọi (deep clone)
```

Dataset mẫu cố định (dùng đúng dữ liệu dưới đây để Lead/QA kiểm tra; có thể thêm field mô tả không cần thiết — không thêm):

**Subjects**
| id | code | name |
|---|---|---|
| `sub-tp` | `MATH101` | Tích phân A1 |
| `sub-ds` | `MATH102` | Đại số tuyến tính |
| `sub-xs` | `MATH103` | Xác suất thống kê |
| `sub-vl` | `PHYS101` | Vật lý đại cương |

**Classes** (timeline ID quy ước `${classId}-lt1`, `${classId}-lt2`, `${classId}-th1`; thứ tự dòng như bảng)
| Class id | subjectId | lecturer | group | labGroup | className | Timelines (stage: start→end, weekday, session, periods) |
|---|---|---|---|---|---|---|
| `cls-tp-01` | `sub-tp` | Nguyễn Văn A | 01 | Tổ 1 | DA24TTA-TP1 | LT: 2026-12-22→2027-02-22, T3 (2), sáng, 1–4; LT: 2027-02-23→2027-04-02, T4 (3), chiều, 6–9; TH: 2026-12-24→2027-04-01, T5 (4), sáng, 1–3 |
| `cls-tp-02` | `sub-tp` | Trần Thị B | 02 | *(rỗng)* | DA24TTA-TP2 | LT: 2026-12-22→2027-02-22, T2 (1), sáng, 1–4; LT: 2027-02-23→2027-04-02, T3 (2), chiều, 6–9; TH: 2026-12-25→2027-04-02, T6 (5), sáng, 1–3 |
| `cls-ds-01` | `sub-ds` | Lê Minh C | 01 | Tổ 1 | DA24TTA-DS1 | LT: 2026-12-22→2027-02-22, T3 (2), sáng, 1–4; TH: 2026-12-23→2027-04-01, T4 (3), chiều, 6–8 |
| `cls-ds-02` | `sub-ds` | Phạm Thu D | 02 | *(rỗng)* | DA24TTA-DS2 | LT: 2026-12-22→2027-02-22, T2 (1), sáng, 1–4; TH: 2026-12-24→2027-04-01, T5 (4), chiều, 6–8 |
| `cls-ds-03` | `sub-ds` | Võ Hoàng E | 03 | Tổ 2 | DA24TTA-DS3 | LT: 2026-12-22→2027-02-22, T4 (3), sáng, 1–4; TH: 2026-12-25→2027-04-02, T6 (5), chiều, 6–8 |
| `cls-xs-01` | `sub-xs` | Đỗ Quốc F | 01 | Tổ 1 | DA24TTA-XS1 | LT: 2026-12-22→2027-02-22, T3 (2), chiều, 6–9; TH: 2027-01-06→2027-04-01, T7 (6), sáng, 1–4 |
| `cls-xs-02` | `sub-xs` | Ngô Thanh G | 02 | *(rỗng)* | DA24TTA-XS2 | LT: 2026-12-22→2027-02-22, T4 (3), sáng, 1–4; TH: 2026-12-24→2027-04-01, T5 (4), sáng, 1–3 |
| `cls-vl-01` | `sub-vl` | Bùi Quốc Huy | 01 | Tổ 1 | DA24TTA-VL1 | LT: 2026-12-14→2027-01-08, T7 (6), sáng, 1–4; LT: 2027-01-11→2027-04-02, T2 (1), chiều, 6–9; TH: 2026-12-24→2027-04-01, T5 (4), chiều, 6–8 |
| `cls-vl-02` | `sub-vl` | Nguyễn Thị Lan | 02 | Tổ 2 | DA24TTA-VL2 | LT: 2026-12-22→2027-02-22, T2 (1), chiều, 6–9; LT: 2027-02-23→2027-04-02, T4 (3), sáng, 1–4; TH: 2026-12-26→2027-04-02, T7 (6), chiều, 6–8 |

**Registrations mẫu:** `{ 'sub-tp': 'cls-tp-01', 'sub-ds': 'cls-ds-02' }` (2 lớp không trùng nhau; giúp Tab 2/Tab 4 có nội dung ngay).

**Các case seed phải phủ (QA sẽ kiểm):**
1. Multi-timeline: `cls-tp-01`, `cls-tp-02`, `cls-vl-01`, `cls-vl-02` có 2 LT + 1 TH; `cls-xs-01` có LT + TH lệch giai đoạn.
2. Trùng lịch: `cls-tp-01` × `cls-ds-01` (LT–LT T3 sáng 1–4, 22/12–22/02; còn 1 cặp chéo TH–LT T4 chiều 6–8 vs 6–9, 23/02–01/04); `cls-tp-01` × `cls-xs-02` (TH–TH T5 sáng 1–3); `cls-tp-02` × `cls-ds-02` (LT–LT T2 sáng 1–4); `cls-ds-02` × `cls-vl-01` (TH–TH T5 chiều 6–8); `cls-xs-02` × `cls-ds-03` (LT–LT T4 sáng 1–4).
3. **Không trùng giả:** `cls-vl-01` LT1 (T7 sáng 1–4, 2026-12-14→2027-01-08) × `cls-xs-01` TH1 (T7 sáng 1–4, 2027-01-06→2027-04-01): khoảng giao 2027-01-06→2027-01-08 (T4→T6) không chứa T7 → `checkTimelineConflict` phải trả `null`. Hai lớp này phải cùng xuất hiện trong ít nhất một chiến lược hợp lệ.
4. `labGroup` rỗng: `cls-tp-02`, `cls-ds-02`, `cls-xs-02`.
5. Mỗi môn 2–3 lớp, tổng 4 môn, 9 lớp.
6. Với seed + chọn đủ 4 môn (không ghim/loại trừ), solver kỳ vọng **9 chiến lược** (Lead/QA sẽ xác nhận lại trong Wave 3). Các chiến lược chứa cặp `cls-vl-01` + `cls-xs-01` chứng minh không trùng giả.

---

## 6. `js/app.js` — API & state (Lead sở hữu)

`ScheduleApp.app` được nạp **cuối cùng**, tự khởi động khi DOM sẵn sàng (`DOMContentLoaded` hoặc ngay nếu đã ready).

### 6.1. State

```js
ScheduleApp.app.state = {
  subjects: Subject[],
  classes: ClassSection[],
  registrations: { [subjectId]: classId },
  activeTab: 'manage' | 'register' | 'strategies' | 'timetable',
  dataRevision: number // tăng khi dữ liệu môn/lớp thay đổi (seed/import/CRUD); KHÔNG tăng khi chỉ đổi registrations
};
```

- UI được phép **đọc** `app.state` trực tiếp và **ghi** `subjects`, `classes`, `registrations` khi thực hiện nghiệp vụ của mình, sau đó **bắt buộc** gọi `app.commit()` / `app.commit({ dataChanged:false })` (hoặc dùng helper app cung cấp). Không tự đổi `activeTab`; dùng `app.switchTab`.
- App load dữ liệu qua `storage.loadState()` khi khởi động; nếu lỗi, hiển thị modal cảnh báo và chạy với state rỗng (không tự ghi đè key hỏng cho tới khi người dùng thay đổi).

### 6.2. Hàm public

| Hàm | Mô tả |
|---|---|
| `getState()` | Trả `app.state` (live). |
| `getSubjects()` / `getClasses()` / `getRegistrations()` | Trả mảng/map tương ứng trong state. |
| `getSubjectById(id)` / `getClassById(id)` | Tìm hoặc `null`. |
| `getRegisteredClasses()` | Mảng ClassSection của các môn đã đăng ký, theo thứ tự `subjects` (bỏ qua registration hỏng nếu có). |
| `commit(options?)` | `options = { dataChanged?: boolean }`, mặc định `dataChanged: true`. Tăng `dataRevision` nếu `dataChanged !== false`; lưu `storage.saveState`; cập nhật header; re-render tab đang active. Trả `{ ok, errors }` (ok của việc lưu; vẫn render kể cả khi lưu lỗi; app tự toast lỗi lưu). |
| `refresh()` | Không lưu, không tăng revision; cập nhật header + re-render tab active. Dùng để reset DOM checkbox sau khi hủy thao tác. |
| `replaceData(data)` | Dùng cho seed/import/xóa hết. Validate bằng `storage.validateState(data)`; nếu fail trả `{ ok:false, errors }`. Nếu ok: thay `state.subjects/classes/registrations`; gọi `commit({ dataChanged:true })`; trả `{ ok:true }`. Không đổi activeTab. |
| `applyStrategy(strategy)` | Dùng cho Tab 3. Nhận `StrategyResult` hoặc `{ picks }`. Kiểm tra mọi pick hợp lệ (subject tồn tại, class tồn tại, đúng subject); **thay thế toàn bộ** `state.registrations` bằng các pick của chiến lược; `commit({ dataChanged:false })`; trả `{ ok:true }` hoặc `{ ok:false, errors }`. |
| `switchTab(tabId)` | Đổi tab, cập nhật nav/aria/hidden, gọi render tab đích, cập nhật header. Không đổi dữ liệu. |
| `openModal(options)` | Xem 6.3. Trả về phần tử `.modal`. |
| `closeModal()` | Đóng modal hiện tại (nếu có), gọi `onClose`. |
| `confirmDialog(options)` | `Promise<boolean>`; xem 6.3. |
| `toast(message, tone?)` | `tone`: `'info'|'success'|'warning'|'error'` (mặc định `'info'`). Message là **plain text**, app dùng `textContent`; tự ẩn sau ~3.5s (error ~5s). |

### 6.3. Modal / confirm / toast — markup app tạo

`openModal({ title, bodyHtml, footerHtml?, size?, onMount?, onClose?, dismissible? })`:
- `title`: plain text (app tự escape / textContent).
- `bodyHtml`, `footerHtml`: HTML **đã được caller escape** (caller chịu trách nhiệm XSS). App chèn vào `.modal__body` / `.modal__footer`.
- `size`: `'md'` (mặc định) | `'lg'` → class `.modal--md` / `.modal--lg`.
- `onMount(modalEl)`: gọi sau khi modal được gắn DOM; caller bind sự kiện cho nút bên trong (VD nút "Chọn lớp thay thế này").
- `onClose()`: gọi khi modal đóng (kể cả do X/backdrop/Esc/nút `[data-modal-close]`).
- `dismissible`: mặc định `true`; nếu `false`, ẩn nút X và không đóng bằng backdrop/Esc.
- `footerHtml` rỗng/không truyền → app tự render nút `<button type="button" class="btn btn--secondary" data-modal-close>Đóng</button>`.
- App tự đóng khi click `[data-modal-close]` hoặc backdrop; Esc đóng nếu dismissible. Nội dung modal ở `#modal-root`; app khóa scroll nền nếu muốn.
- Markup app tạo (C cần style):
```html
<div class="modal-backdrop" data-modal-backdrop>
  <div class="modal modal--lg" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">
    <div class="modal__header">
      <h2 class="modal__title" id="modal-title">…</h2>
      <button type="button" class="modal__close btn btn--ghost btn--icon" data-modal-close aria-label="Đóng">×</button>
    </div>
    <div class="modal__body">…</div>
    <div class="modal__footer">…</div>
  </div>
</div>
```

`confirmDialog({ title='Xác nhận', message, confirmLabel='Xác nhận', cancelLabel='Hủy', tone='primary' })`:
- `message` là **plain text** (app dùng `textContent`, CSS `white-space: pre-line`); `tone`: `'primary'` | `'danger'`.
- Trả Promise: `true` khi bấm nút xác nhận; `false` khi Hủy / X / backdrop / Esc. Nút: `[data-confirm="true"]` (class `btn--primary` hoặc `btn--danger`) và `[data-confirm="false"]` (`btn--secondary`).
- Không dùng `window.confirm`/`window.alert`. Không lồng confirm khi đang mở modal khác.

`toast`: app render vào `#toast-region`:
```html
<div class="toast toast--success" role="status">…</div>
```

### 6.4. Giao thức render UI module

Mỗi module UI gắn:
```js
window.ScheduleApp.ui = window.ScheduleApp.ui || {};
ScheduleApp.ui.manage = { render(root, app) { /* ... */ } };
ScheduleApp.ui.register = { render(root, app) { /* ... */ } };
ScheduleApp.ui.strategies = { render(root, app) { /* ... */ } };
ScheduleApp.ui.timetable = { render(root, app) { /* ... */ } };
```

- `root` là chính section `#tab-<tên>` (`#tab-manage`, `#tab-register`, `#tab-strategies`, `#tab-timetable`). Module được toàn quyền `root.innerHTML = ...` (không đụng ngoài root, trừ gọi helper app). App gọi `render` khi: khởi động (tab active), chuyển tab, `commit()`, `refresh()` (tab active).
- Tab không active không được render lại cho tới khi được chọn. Vì vậy module phải giữ state UI riêng (filter, page, expanded, weekStart, editor…) trong closure; render lại phải dựng lại DOM từ state closure + `app.state`.
- **Chống trùng listener:** DOM bên trong root bị thay mỗi lần render. Không `root.addEventListener('click', ...)` lặp lại mỗi render (gây nhân đôi handler). Dùng một trong hai cách: (a) gán thuộc tính `root.onclick = ...` / `root.onchange = ...` / `root.oninput = ...` (ghi đè, không cộng dồn); hoặc (b) bind listener lên các phần tử con mới tạo sau khi set `innerHTML` (chúng bị hủy cùng DOM). Không dùng inline `onclick="..."`.
- **XSS:** mọi chuỗi có nguồn từ người dùng/import (tên môn, mã, GV, nhóm, tổ, tên lớp, ghi chú lỗi, chuỗi JSON…) khi đưa vào `innerHTML`/thuộc tính HTML phải qua `escapeHtml`; hoặc dùng `textContent`. Không nối chuỗi thô. Kiểm tra cả `title`, `aria-label`, `data-*`, `value`.
- **Không** dùng `fetch`, CDN, import/export, module bundler.
- Mọi thay đổi dữ liệu phải gọi `app.commit(...)` (hoặc `replaceData`/`applyStrategy`) để lưu + đồng bộ; thao tác hủy (không đổi dữ liệu) dùng `app.refresh()` nếu cần reset DOM.
- **`dataRevision`:** Tab 3 chụp `app.state.dataRevision` khi tìm chiến lược; khi render lại nếu revision khác → xóa kết quả cũ (tránh kết quả stale sau khi sửa dữ liệu). Khi `applyStrategy` (dataChanged:false) → revision giữ nguyên, kết quả được giữ.
- Tab 4 tự phát hiện registrations thay đổi (so sánh chữ ký danh sách lớp đã đăng ký) để reset tuần mặc định khi cần.

---

## 7. DOM shell & CSS contract

### 7.1. `index.html` (Subagent C) — ID/khung bắt buộc

```html
<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Quản lý đăng ký học phần — Phát hiện trùng lịch &amp; chiến lược</title>
  <link rel="stylesheet" href="css/styles.css">
</head>
<body>
  <div class="app-shell" id="app">
    <header class="app-header no-print">
      <div class="app-header__brand">… tiêu đề + phụ đề …</div>
      <div class="header-summary" id="header-summary" aria-live="polite"></div>
    </header>
    <nav class="tab-nav no-print" role="tablist" aria-label="Điều hướng chức năng">
      <button type="button" class="tab-btn is-active" id="tab-btn-manage" role="tab" aria-selected="true" aria-controls="tab-manage" data-tab="manage">…</button>
      <button type="button" class="tab-btn" id="tab-btn-register" role="tab" aria-selected="false" aria-controls="tab-register" data-tab="register">…</button>
      <button type="button" class="tab-btn" id="tab-btn-strategies" role="tab" aria-selected="false" aria-controls="tab-strategies" data-tab="strategies">…</button>
      <button type="button" class="tab-btn" id="tab-btn-timetable" role="tab" aria-selected="false" aria-controls="tab-timetable" data-tab="timetable">…</button>
    </nav>
    <main class="app-main">
      <section class="tab-panel is-active" id="tab-manage" role="tabpanel" aria-labelledby="tab-btn-manage"></section>
      <section class="tab-panel" id="tab-register" role="tabpanel" aria-labelledby="tab-btn-register" hidden></section>
      <section class="tab-panel" id="tab-strategies" role="tabpanel" aria-labelledby="tab-btn-strategies" hidden></section>
      <section class="tab-panel" id="tab-timetable" role="tabpanel" aria-labelledby="tab-btn-timetable" hidden></section>
    </main>
    <footer class="app-footer no-print">…</footer>
  </div>
  <div id="toast-region" class="toast-region" aria-live="polite" aria-atomic="false"></div>
  <div id="modal-root" class="modal-root" hidden></div>
  <!-- scripts đúng thứ tự mục 1 -->
</body>
</html>
```

- Tab labels hiển thị rõ 4 tab (có thể kèm số thứ tự 1–4):
  1. **Nhập môn & lớp** (hoặc "Nhập Môn & Lớp học")
  2. **Danh sách & Đăng ký**
  3. **Chiến lược không trùng lịch**
  4. **Thời khóa biểu**
- `index.html` **không** chứa nội dung động của 4 tab (để UI module render), chỉ khung + `noscript` + scripts. Không inline CSS/JS lớn; không URL ngoài.
- `meta name="color-scheme"` chỉ light; favicon có thể bỏ hoặc dùng data-URI đơn giản (không network).

### 7.2. Quy ước CSS chung (C định nghĩa, E/F dùng đúng class)

**Màu bắt buộc (không được lệch):**
- Lý thuyết: nền `#dbeafe`, viền trái `#2563eb`, chữ `#1e3a8a`.
- Thực hành: nền `#fee2e2`, viền trái `#dc2626`, chữ `#7f1d1d`.
- C định nghĩa biến `--theory-bg`, `--theory-border`, `--theory-text`, `--practice-bg`, `--practice-border`, `--practice-text` và dùng cho: `.schedule-line--theory/.schedule-line--practice`, `.stage-badge--theory/.stage-badge--practice`, `.tt-block--theory/.tt-block--practice`, swatch legend.

**Class nền tảng E/F sẽ dùng (C style đầy đủ):**
- Layout/tiện ích: `.card`, `.toolbar`, `.toolbar__group`, `.toolbar__actions`, `.section-heading`, `.section-heading__title`, `.section-heading__desc`, `.muted`, `.text-danger`, `.text-success`, `.no-print`, `.sr-only`, `.divider`, `.notice`, `.notice--info`, `.notice--warning`, `.notice--danger`, `.notice--success`.
- Nút: `.btn`, `.btn--primary`, `.btn--secondary`, `.btn--danger`, `.btn--ghost`, `.btn--sm`, `.btn--icon`, `.btn[disabled]`; nút `+` thêm timeline dùng `.timeline-add-btn` (C style nổi bật, có dấu `+`).
- Form: `.field`, `.field__label`, `.field__hint`, `.field__error`, `.input`, `.select`, `.textarea`, `.checkbox`, `.checkbox-item`, `.form-grid`, `.form-grid--2`, `.form-grid--3`, `.form-actions`, `.form-errors`.
- Badge/chip: `.badge`, `.badge--code`, `.badge--count`, `.badge--muted`, `.stage-badge`, `.stage-badge--theory`, `.stage-badge--practice`, `.chip`, `.chip--registered`, `.chip--warning`.
- Empty state: `.empty-state`, `.empty-state__title`, `.empty-state__desc`, `.empty-state__actions`.
- Modal/toast: markup ở 6.3; C style `.modal-root`, `.modal-backdrop`, `.modal`, `.modal--md`, `.modal--lg`, `.modal__header`, `.modal__title`, `.modal__close`, `.modal__body`, `.modal__footer`, `.toast-region`, `.toast`, `.toast--info`, `.toast--success`, `.toast--warning`, `.toast--error`; `.modal-root[hidden]{display:none}`.
- Header: `.header-summary`, `.summary-chip` (app tạo).

**Tab 1 (E dùng):** `.manage-toolbar`, `.manage-layout`, `.subject-form`, `.subject-list`, `.subject-card`, `.subject-card__header`, `.subject-card__title-row`, `.subject-card__title`, `.subject-card__meta`, `.subject-card__actions`, `.subject-card__body`, `.class-list`, `.class-row`, `.class-row__main`, `.class-row__title`, `.class-row__meta`, `.class-row__actions`, `.class-editor`, `.class-editor__header`, `.class-editor__title`, `.class-editor__body`, `.timeline-panels`, `.timeline-panel`, `.timeline-panel--theory`, `.timeline-panel--practice`, `.timeline-panel__header`, `.timeline-panel__title`, `.timeline-panel__hint`, `.timeline-rows`, `.timeline-row`, `.timeline-row__index`, `.timeline-row__fields`, `.timeline-row__remove`, `.timeline-row__errors`, `.timeline-empty`, `.timeline-add-btn`, `.form-errors`, `.field__error`, `.class-summary`, `.schedule-line`, `.schedule-line--theory`, `.schedule-line--practice`.

**Tab 2 (E dùng):** `.register-toolbar`, `.filter-bar`, `.filter-grid`, `.registered-summary`, `.registered-summary__header`, `.registered-chips`, `.registered-chip`, `.registered-chip__text`, `.registered-chip__remove`, `.subject-group`, `.subject-group__header`, `.subject-group__title`, `.subject-group__meta`, `.class-card-grid`, `.class-card`, `.class-card--registered`, `.class-card--conflict`, `.class-card__top`, `.class-card__check`, `.class-card__check-label`, `.class-card__title`, `.class-card__meta`, `.class-card__meta-item`, `.class-card__schedule`, `.class-card__footer`, `.conflict-hint`, `.register-empty`, `.conflict-modal`, `.conflict-summary`, `.conflict-group`, `.conflict-class`, `.conflict-class__title`, `.conflict-pair-list`, `.conflict-pair`, `.conflict-pair__title`, `.conflict-pair__detail`, `.alternatives-section`, `.alternatives-section__title`, `.alternative-list`, `.alternative-card`, `.alternative-card__main`, `.alternative-card__title`, `.alternative-card__meta`, `.alternative-card__schedule`, `.alternative-card__action`, `.modal-section-title`.

**Tab 3 (F dùng):** `.strategy-page`, `.strategy-controls`, `.strategy-controls__grid`, `.subject-checklist`, `.subject-checklist__item`, `.option-panel`, `.pin-list`, `.pin-row`, `.exclude-list`, `.exclude-list__items`, `.advanced-details`, `.strategy-actions`, `.strategy-results`, `.results-header`, `.results-warning`, `.strategy-card`, `.strategy-card__header`, `.strategy-card__title`, `.strategy-card__actions`, `.strategy-summary`, `.strategy-summary__item`, `.strategy-picks`, `.strategy-pick`, `.strategy-pick__subject`, `.strategy-pick__class`, `.strategy-detail`, `.strategy-detail__class`, `.strategy-empty`, `.pagination`, `.pagination__info`, `.pagination__controls`, `.page-btn`, `.page-btn.is-active`.

**Tab 4 (F dùng — quan trọng):**
- `.tt-page`, `.tt-toolbar`, `.tt-toolbar__left`, `.tt-toolbar__right`, `.tt-view-toggle`, `.tt-view-btn`, `.tt-view-btn.is-active`, `.tt-week-nav`, `.tt-week-label`, `.tt-date-control`, `.tt-legend`, `.tt-legend__item`, `.tt-legend__swatch`, `.tt-legend__swatch--theory`, `.tt-legend__swatch--practice`, `.tt-grid-wrap`, `.tt-grid`, `.tt-corner`, `.tt-day-head`, `.tt-day-head__name`, `.tt-day-head__date`, `.tt-day-head--today`, `.tt-period-labels`, `.tt-period-label`, `.tt-period-label--afternoon`, `.tt-day-col`, `.tt-period-slot`, `.tt-period-slot--morning`, `.tt-period-slot--afternoon`, `.tt-blocks-layer`, `.tt-slot`, `.tt-slot__cards`, `.tt-block`, `.tt-block--theory`, `.tt-block--practice`, `.tt-block__top`, `.tt-block__stage`, `.tt-block__subject`, `.tt-block__meta`, `.tt-block__lecturer`, `.tt-block__class`, `.tt-block__dates`, `.tt-empty-overlay`, `.tt-empty`, `.tt-print-heading`, `.tt-print-only`.
- **Chốt cứng layout TKB:** mỗi period slot cao **64px** (`--tt-row-h: 64px`), F tính `top = (periodStart-1)*64`, `height = (periodEnd-periodStart+1)*64`; C không đổi chiều cao này ở breakpoint/print (print có thể scale toàn bộ grid). `.tt-day-col` `position: relative`; `.tt-blocks-layer` absolute inset 0; `.tt-slot` absolute. C style `.tt-block` nhưng phải reset style cho `<button>` và giữ đúng màu xanh/đỏ.
- C phải style lưới đủ 7 ngày × 10 tiết; ranh giới sáng/chiều rõ; `.tt-grid-wrap` cuộn ngang khi hẹp; `.tt-block` có viền trái màu, nền màu, chữ màu tương ứng; block nhiều dòng gọn, tràn thì ellipsis/scroll hợp lý.
- Print: `@media print` ẩn header/nav/footer/toolbar/controls/modal/toast; chỉ in `#tab-timetable` (kể cả khi tab khác đang active → `#tab-timetable { display:block !important; }`, `.tab-panel:not(#tab-timetable){display:none !important;}`); nền trắng, bỏ shadow, `.tt-grid-wrap{overflow:visible}`, `.tt-grid{min-width:0; width:100%}`, cỡ chữ gọn, `@page { size: A4 landscape; margin: 10mm; }`. `.tt-print-heading` chỉ hiện khi in. Nút in gọi `window.print()`.
- `.tt-block` là `<button type="button">` (reset style) có `title` đầy đủ + mở modal khi click/Enter/Space.

> E/F được phép thêm class phụ nếu cần, nhưng phải dùng các class trên cho thành phần chính; nếu C chưa style class nào, Lead sẽ bổ sung ở Wave 3.

### 7.3. Copy/nhãn tiếng Việt bắt buộc

- Nút seed: **"Nạp dữ liệu mẫu"**; xóa: **"Xóa hết"**; export: **"Xuất JSON"**; import: **"Nhập JSON"**.
- Tab 2: **"Đã đăng ký"**; **"Xóa tất cả"**; checkbox **"Chỉ hiện lớp không trùng với lịch hiện tại"**; nút thay thế **"Chọn lớp thay thế này"**; thông báo không có thay thế phải chứa đúng câu:
  **"Không có lớp thay thế không trùng lịch; hãy thử đổi lớp của môn đang trùng hoặc dùng tab Chiến lược."**
- Tab 3: nút **"Tìm các chiến lược hợp lệ"**; mỗi chiến lược có **"Xem chi tiết"** và **"Áp dụng chiến lược"**.
- Tab 4: chế độ **"Theo tuần"** / **"Tổng quan toàn kỳ"**; nút **"Tuần trước"**, **"Tuần sau"**, **"Tuần hiện tại"**; nút in.
- Thông báo trùng lịch phải có: môn/lớp đang trùng (tên môn, lớp mở, nhóm, tổ TH, GV); chi tiết cặp giao nhau (LT/TH nào × LT/TH nào, thứ, tiết, ngày `firstHit → lastHit`, số buổi trùng); danh sách lớp thay thế hoặc câu thông báo trên.

---

## 8. Đặc tả hành vi UI (E & F)

### 8.1. Tab 1 — `ui-manage.js` (E)

- Toolbar: **Nạp dữ liệu mẫu**, **Xuất JSON**, **Nhập JSON**, **Xóa hết**; nêu rõ tự động lưu localStorage. Empty state khi chưa có môn: hướng dẫn + nút nạp seed.
- **Môn học:** thêm/sửa/xóa. Form inline hoặc modal; validate bằng `validateSubject`; hiển thị lỗi rõ (trùng tên không phân biệt hoa/thường, tên rỗng). Khi xóa môn: confirm (`confirmDialog`, tone danger) nêu rõ sẽ xóa các lớp + đăng ký liên quan; thực hiện cascade: xóa classes của môn, xóa `registrations[subjectId]`.
- **Lớp học:** thêm/sửa/nhân bản/xóa trong từng môn. Nút `+ Thêm lớp` trong subject card. Nhân bản: tạo bản nháp mới với id lớp/timeline mới, giữ nội dung; chưa ghi vào state cho tới khi lưu; className có thể thêm " (bản sao)".
- **Form lớp:**
  - Các trường: Giảng viên*, Nhóm học*, Tổ thực hành (tùy chọn), Tên lớp mở*.
  - Hai panel tách biệt: **Lý thuyết** (class `.timeline-panel--theory`, nhãn xanh) và **Thực hành** (`.timeline-panel--practice`, nhãn đỏ). Mỗi panel có nút `+` thêm dòng (`.timeline-add-btn`; dùng `+`), danh sách dòng; mỗi dòng: Từ ngày, Đến ngày, Thứ, Buổi, Tiết bắt đầu → kết thúc, nút xóa dòng. Không giới hạn số dòng. Panel có thể rỗng.
  - Thêm dòng: tạo timeline mới với id mới, `stage` theo panel, mặc định session `'morning'`, periods full buổi (LT sáng 1–4; TH sáng 1–5), weekday mặc định 1 (Thứ 2), ngày để trống (hoặc giá trị hợp lệ; không tự bịa ngày).
  - **Đổi Buổi** trong một dòng: tự điền lại full khung tiết theo stage + session (LT sáng 1–4, TH sáng 1–5, LT chiều 6–9, TH chiều 6–10). Cho phép thu hẹp tiết trong khung (select/input number có min/max); nếu người dùng chọn start > end thì tự điều chỉnh end = start hoặc báo lỗi; khi lưu vẫn validate bằng scheduler. Nếu dùng `<select>` cho tiết, các option phải nằm trong khung; khi đổi session cập nhật lại options + giá trị full.
  - Ngày: dùng `<input type="date">` (giá trị YYYY-MM-DD) hoặc input text có validate; nếu nhập ngược → hiển thị lỗi rõ **"Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc."**, không lưu. Nên hiển thị lỗi cạnh dòng + tóm tắt đầu form.
  - Khi bấm Lưu:
    1. Gom dữ liệu từ form, trim, tạo ClassSection nháp (id mới nếu thêm; giữ id nếu sửa; timeline id giữ/sinh mới).
    2. Gọi `validateClassInternal`. Nếu `errors.length > 0`: render lỗi, không lưu, không đóng form.
    3. Nếu `conflicts.length > 0`: gọi `app.confirmDialog` cảnh báo rõ các cặp tự trùng nội bộ (mô tả cặp LT/TH, thứ, tiết, ngày trùng/firstHit→lastHit/số buổi) với nút **"Vẫn lưu"** / **"Quay lại sửa"**. Nếu hủy: giữ form + hiển thị cảnh báo; nếu đồng ý: lưu.
    4. Lưu vào state (thêm mới hoặc thay thế lớp theo id; nhân bản thêm mới); `app.commit()`; toast; đóng form.
  - Hủy form: không thay đổi dữ liệu; đóng form; giữ state cũ.
  - Xóa lớp: confirm; nếu lớp đang được đăng ký → xóa registration của môn đó (chỉ khi đúng class id); commit; toast.
- **Seed:** nếu đang có dữ liệu → confirm thay thế; gọi `seed.createSeedData()`; `app.replaceData(data)`; reset editor; toast rõ đã nạp (kèm đăng ký mẫu). Nếu rỗng → nạp ngay (không cần confirm) hoặc vẫn confirm; chấp nhận cả hai, nhưng không được tự nạp khi mở app.
- **Xóa hết:** confirm danger; `app.replaceData({subjects:[],classes:[],registrations:{}})`; reset editor/filter; toast.
- **Xuất JSON:** `storage.exportJSON(app.state)`; download file `dang-ky-hoc-phan-YYYY-MM-DD.json` bằng Blob + `<a download>` + revokeObjectURL; toast. Không dùng URL ngoài.
- **Nhập JSON:** input file ẩn `.json`; đọc bằng FileReader; `storage.parseImport(text)`; nếu lỗi → modal/message liệt kê lỗi đã escape, không đổi dữ liệu; nếu ok → confirm thay thế dữ liệu hiện tại → `app.replaceData(parsed.state)`; reset editor; toast. Reset giá trị input file để có thể chọn lại cùng file.
- Tự động lưu: mọi thao tác ghi (thêm/sửa/xóa/seed/import/clear) gọi `app.commit`/`replaceData` → localStorage. Không cần lưu draft form.
- Escape toàn bộ dữ liệu người dùng khi render.

### 8.2. Tab 2 — `ui-register.js` (E)

- **Tóm tắt đã đăng ký:** "Đã đăng ký (X môn)" + chips từng môn (tên môn, lớp, GV/nhóm) kèm nút bỏ đăng ký từng môn; nút "Xóa tất cả" (confirm danger) nếu > 0. Khi bỏ: xóa `registrations[subjectId]`, `app.commit({ dataChanged:false })`, toast.
- **Bộ lọc:**
  - Lọc theo Môn: `<select>` "Tất cả môn học" + các môn; lọc theo Giảng viên: "Tất cả giảng viên" + unique lecturers (từ classes); ô tìm kiếm nhanh theo tên lớp, nhóm, GV (có thể gồm cả tổ TH; dùng `normalizeForSearch`); checkbox "Chỉ hiện lớp không trùng với lịch hiện tại".
  - Filter state giữ trong closure, không reset khi commit cùng tab; nếu giá trị đã chọn không còn tồn tại sau khi dữ liệu đổi → tự reset về mặc định.
  - "Chỉ hiện lớp không trùng": giữ lớp đang đăng ký + lớp không trùng với các môn khác đã đăng ký (dùng `findScheduleConflictsForCandidate(cls, registeredClasses).length === 0`). Lưu ý lớp cùng môn với lớp đang đăng ký vẫn được đánh giá theo các môn khác (để làm lựa chọn thay thế).
  - Không có kết quả → empty state "Không có lớp phù hợp với bộ lọc." (có thể kèm nút xóa lọc).
- **Nhóm theo môn:** mỗi môn (theo thứ tự `subjects`) có header (tên, mã, số lớp hiển thị) và grid class cards. Nếu môn không có lớp hoặc bị lọc hết → ẩn section.
- **Class card:**
  - Checkbox đăng ký (checked nếu `registrations[subjectId] === cls.id`); nhãn rõ; class card `.class-card--registered` khi đang đăng ký.
  - Hiển thị: tên lớp mở, GV, nhóm học, tổ TH nếu có (nếu rỗng có thể ghi "Không có tổ TH" hoặc bỏ qua; không hiển thị "undefined"), tên môn; lịch: từng timeline thành dòng/chip: badge LT xanh / TH đỏ + thứ + buổi + tiết + khoảng ngày đầy đủ; có thể kèm `formatDateRangeShort`.
  - Có thể hiển thị cảnh báo nhỏ nếu lớp trùng với môn khác đang đăng ký (trừ khi đang đăng ký) — khuyến khích, không bắt buộc. Không tự chặn checkbox.
- **Luồng tick đăng ký:**
  1. Nếu đang tick lớp đã đăng ký → bỏ đăng ký (xóa registration), commit, toast.
  2. Nếu lớp khác cùng môn đang đăng ký → `confirmDialog` rõ: đang đăng ký lớp cũ nào, đổi sang lớp mới nào, lớp cũ sẽ bị thay thế. Hủy → `app.refresh()` (reset checkbox), dừng. Đồng ý → sang bước 3 với "các môn khác" (loại lớp cũ cùng môn khỏi kiểm tra).
  3. Tính `findScheduleConflictsForCandidate(candidate, registeredClasses)` (tự lọc cùng môn).
     - Có conflict → **không đổi registration** (nếu đang đổi lớp thì giữ lớp cũ); mở **conflict modal** (app.openModal size 'lg'). Sau khi đóng modal, `app.refresh()` nếu cần reset checkbox (modal mở sau commit/refresh).
     - Không conflict → gán `registrations[subjectId] = classId`; `app.commit({ dataChanged:false })`; toast "Đã đăng ký ...".
  - Nếu đang đổi lớp và bị conflict: lớp cũ vẫn giữ; modal nêu rõ điều này (khuyến khích).
- **Conflict modal:**
  - Tiêu đề rõ: "Trùng lịch — không thể đăng ký".
  - Phần 1: thông tin lớp muốn đăng ký: tên môn, tên lớp mở, nhóm, tổ TH (nếu có), GV.
  - Phần 2: danh sách lớp đang bị trùng (môn, lớp mở, nhóm, tổ TH, GV) + từng cặp giao nhau:
    - `Lý thuyết`/`Thực hành` của lớp muốn đăng ký × `Lý thuyết`/`Thực hành` của lớp đã đăng ký.
    - `Thứ X · tiết a–b · trùng {occurrenceCount} buổi: {firstHit} → {lastHit}` (dùng `formatDateVN`; có thể kèm khoảng giao `overlapStart–overlapEnd`).
  - Phần 3: **lớp thay thế** của môn muốn đăng ký: `scheduler.findAlternativeClasses(subjectId, candidate.id, registeredClasses, app.state.classes)`; mỗi lớp hiển thị đầy đủ GV, nhóm, tổ TH (nếu có), lớp mở, lịch LT/TH (màu xanh/đỏ, khoảng ngày); nút **"Chọn lớp thay thế này"** (`data-alt-class-id`). Bấm → đóng modal, gán registration môn đó = lớp thay thế (kiểm tra lại `findScheduleConflictsForCandidate` phòng stale; nếu conflict bất ngờ, mở lại modal), `app.commit({ dataChanged:false })`, toast.
  - Nếu không có thay thế: hiển thị đúng câu bắt buộc ở 7.3 (có thể kèm nút "Mở tab Chiến lược" gọi `app.closeModal(); app.switchTab('strategies')` — tùy chọn, nếu thêm phải hoạt động).
  - Nếu lớp muốn đăng ký trùng nhiều lớp: liệt kê tất cả; gom theo lớp đã đăng ký.
  - Nút đóng modal hoạt động; modal phải cuộn được khi dài.
  - Escape mọi tên môn/lớp/GV/nhóm/tổ.
- Events: checkbox `change`; filter `change`/`input`. Ô search nên giữ focus sau khi render lại (đặt lại focus + caret cuối); chấp nhận render lại nếu đặt lại focus.
- Khi đổi filters: render nội dung; giữ registered summary.

### 8.3. Tab 3 — `ui-strategies.js` (F)

- Empty state nếu không có môn nào có lớp.
- **Checklist môn:** chỉ các môn có ≥1 lớp; mặc định chọn tất cả (lần đầu). Có nút "Chọn tất cả"/"Bỏ chọn tất cả". Giữ lựa chọn trong closure; khi dữ liệu đổi, bỏ các ID không còn tồn tại; môn mới thêm: nếu trước đó người dùng chưa từng thay đổi (đang mặc định all) thì tự chọn; nếu đã tùy chỉnh thì để unselected. Đơn giản: khởi tạo `selectedSubjectIds = null` nghĩa là "mặc định tất cả môn có lớp"; khi người dùng toggle → set thành Set hiện tại; khi render: nếu null → lấy tất cả môn có lớp hiện tại.
- **Tùy chọn nâng cao:**
  - Ghim lớp bắt buộc: với mỗi môn đang chọn (có lớp), `<select>` "Không ghim" + các lớp (hiển thị className — GV — nhóm). Giữ map `pins` trong closure; nếu lớp ghim bị loại trừ/không còn → xóa pin.
  - Loại trừ giảng viên: danh sách checkbox unique lecturers (từ các lớp của môn đang chọn, hoặc toàn bộ — chọn toàn bộ để đơn giản). Giữ Set `excludedLecturers`; khi bỏ chọn môn, có thể giữ exclusion (vô hại).
  - Loại trừ lớp: danh sách checkbox theo môn/lớp; giữ Set `excludedClassIds`.
  - Có thể đặt trong `<details class="advanced-details">` hoặc panel rõ ràng; phải dễ thấy, không giấu quá sâu. Hiển thị số lượng đang loại trừ/ghim.
  - Khi thay đổi bất kỳ lựa chọn/tùy chọn nào → **xóa kết quả cũ**, reset page = 1.
  - Khi user loại trừ GV/lớp trùng với lớp đang ghim → tự bỏ ghim. Nếu solver trả `errors`, hiển thị chúng.
- **Tìm:** nút "Tìm các chiến lược hợp lệ" (primary). Gọi:
  ```js
  scheduler.findValidStrategies({
    subjectIds: [...selected],
    allClasses: app.state.classes,
    pinnedClassBySubject: {...},
    excludedLecturers: [...],
    excludedClassIds: [...]
  })
  ```
  Lưu kết quả + `resultDataRevision = app.state.dataRevision`; page = 1; render.
- **Kết quả:**
  - Số lượng: "Tìm thấy N chiến lược" (nếu truncated: nêu rõ "Đã đạt giới hạn 200 chiến lược, còn thể có thêm...").
  - Nếu `truncated`:
    - `stopReason === 'maxResults'`: cảnh báo vàng: đã chạm giới hạn `maxResults` (200), còn chiến lược khác chưa liệt kê; gợi ý ghim/loại trừ/thu hẹp môn.
    - `stopReason === 'maxVisitedNodes'`: cảnh báo: đã chạm giới hạn duyệt 100.000 nút để bảo vệ trình duyệt; kết quả có thể chưa đầy đủ.
  - Nếu `errors.length`: hiển thị notice lỗi (escape).
  - Nếu `strategies.length === 0` và không có lỗi: empty state "Không tìm thấy chiến lược không trùng lịch..." + gợi ý bỏ ghim/loại trừ, chọn ít môn hơn, thêm lớp.
  - **Phân trang:** `PAGE_SIZE = 5`; chỉ render chiến lược của trang hiện tại; pagination hiển thị "Trang X / Y", nút Trước/Sau, có thể số trang; disable khi đầu/cuối. Page state trong closure; reset khi tìm mới/đổi options.
  - **Strategy card:** tiêu đề `Chiến lược #N` (số thứ tự toàn cục 1-based); tóm tắt: `summary.weekdayCount` ngày/tuần, `morningCount` buổi sáng, `afternoonCount` buổi chiều; danh sách lớp được chọn: tên môn (resolve từ subjectId), tên lớp, GV, nhóm, tổ TH (nếu có), có thể kèm lịch gọn. Không cần hiển thị toàn bộ timeline ở tóm tắt (đã có "Xem chi tiết").
  - Nút **"Xem chi tiết"**: toggle vùng `.strategy-detail` hiển thị đầy đủ timeline của từng lớp (stage badge xanh/đỏ, thứ, buổi, tiết, khoảng ngày đầy đủ), môn/lớp/GV/nhóm/tổ. Nút đổi chữ "Thu gọn"; state `expandedStrategyId` trong closure.
  - Nút **"Áp dụng chiến lược"**: gọi `app.applyStrategy(strategy)`; nếu ok → toast "Đã áp dụng chiến lược #N — đã đăng ký X môn."; ghi nhớ `lastAppliedId` để hiển thị badge "Đang áp dụng" (tùy chọn); **giữ nguyên kết quả/trang** (dataRevision không đổi). Nếu lỗi → toast/notice lỗi. Ghi chú cạnh nút hoặc đầu kết quả: "Áp dụng chiến lược sẽ thay thế toàn bộ danh sách đăng ký hiện tại."
  - Khi render lại do `dataRevision` khác revision lúc tìm → xóa kết quả cũ (không hiển thị stale); giữ options. Khi render do quay lại tab mà revision không đổi → giữ kết quả + trang + expanded.
- Escape toàn bộ dữ liệu người dùng.

### 8.4. Tab 4 — `ui-timetable.js` (F)

- Nguồn dữ liệu: `app.getRegisteredClasses()` + `app.state.subjects` (map tên môn), `app.state.registrations`; chỉ hiển thị các lớp đã đăng ký. Không hiển thị lớp chưa đăng ký.
- **Thanh công cụ:** chuyển chế độ "Theo tuần" / "Tổng quan toàn kỳ" (2 nút toggle `.tt-view-btn`, active); ở chế độ tuần: nút "Tuần trước", nhãn tuần (VD `Tuần 21/12/2026 – 27/12/2026`), nút "Tuần sau", input chọn ngày nhanh (`type=date`, label "Chọn ngày"), nút "Tuần hiện tại"; legend LT xanh/TH đỏ; nút "In thời khóa biểu" → `window.print()`.
- **Chế độ tuần:**
  - `weekStart` = Thứ 2 của tuần đang xem; 7 ngày Thứ 2 → Chủ nhật; header mỗi ngày có tên thứ + ngày `DD/MM` (đánh dấu hôm nay nếu trùng ngày local hiện tại).
  - Với mỗi timeline của lớp đã đăng ký: xác định ngày của thứ đó trong tuần (`date = weekStart + offset`, offset: T2=0, T3=1, …, T7=5, CN=6); chỉ hiển thị nếu `startDate <= date <= endDate`. Đây là điều kiện chính xác cho tuần cụ thể; không dùng `checkTimelineConflict`.
  - Mỗi block đặt tại đúng thứ + khoảng tiết. Trong tuần, các lớp đã đăng ký không trùng lịch nên không có 2 block chồng nhau cùng thứ/tiết (nếu dữ liệu bẩn/registration lỗi, vẫn xếp lane để không đè).
  - Tuần mặc định: nếu có buổi học trong tuần hiện tại → tuần hiện tại; ngược lại → tuần của buổi học sớm nhất trong các lớp đã đăng ký; nếu chưa đăng ký lớp nào → tuần hiện tại. Reset tuần mặc định khi danh sách lớp đã đăng ký thay đổi (so sánh chữ ký); giữ tuần người dùng đang xem nếu chỉ re-render không đổi registration. Không reset khi chỉ đổi chế độ xem.
  - Nếu tuần đang xem không có buổi nào: vẫn hiện lưới + thông báo overlay/nhẹ "Không có buổi học nào trong tuần này." (không làm mất lưới).
- **Chế độ tổng quan:**
  - Hiển thị **mọi timeline** của các lớp đã đăng ký (không lọc theo tuần), kèm nhãn khoảng ngày `formatDateRangeShort` (VD `22/12–22/02`) trên block; header ngày chỉ tên thứ (không cần ngày tuần).
  - **Xếp chồng:** nếu nhiều timeline cùng thứ + cùng khoảng tiết (kể cả khác khoảng ngày), chúng phải nằm trong cùng một ô/slot và xếp chồng dọc bên trong (không đè khuất nhau). Các khoảng tiết giao nhau nhưng không trùng khít → dùng lane để không đè nhau. Khuyến nghị: gom theo khóa `weekday|periodStart|periodEnd`; mỗi nhóm là một `.tt-slot` định vị `top = (periodStart-1)*64`, `height = (periodEnd-periodStart+1)*64`; bên trong `.tt-slot__cards` xếp dọc các `.tt-block`; nếu nhiều nhóm giao tiết nhau, chia lane ngang; `overflow-y:auto` cho slot khi nhiều block. Đảm bảo seed: `cls-xs-01` LT (T3 chiều 6–9, 22/12–22/02) và `cls-tp-02` LT (T3 chiều 6–9, 23/02–02/04) khi cùng chiến lược sẽ xếp chồng trong cùng ô.
  - Vẫn giữ ranh giới sáng/chiều.
- **Lưới:** cột tiết 1..10, 7 cột ngày Thứ 2 → Chủ nhật. Mỗi period slot cao cố định **64px** (khớp CSS `--tt-row-h: 64px`); F tính `top`/`height` theo 64. Header ngày; cột tiết có nhãn "Tiết 1".."Tiết 10" + đánh dấu ranh giới sáng (1–5)/chiều (6–10). Có thể thêm nhãn "SÁNG"/"CHIỀU".
- **Block hiển thị:** tên môn, badge LT/TH, nhóm (+ tổ TH nếu có), tên GV, tên lớp mở, khoảng ngày áp dụng (week: đầy đủ hoặc short; overview: short bắt buộc). Dùng `title` đầy đủ để hover xem nhanh; click (hoặc Enter/Space) mở modal chi tiết qua `app.openModal` gồm: môn, lớp, GV, nhóm, tổ TH, loại (LT/TH), thứ, buổi, tiết, khoảng ngày đầy đủ, và (ở chế độ tuần) ngày học cụ thể trong tuần. Nút đóng hoạt động.
- **Legend:** Lý thuyết (xanh), Thực hành (đỏ); giải thích màu.
- **In:** nút gọi `window.print()`; thêm `.tt-print-heading` (chỉ in) với tiêu đề + chế độ + khoảng tuần (nếu tuần). Các controls mang `.no-print`. C's @media print lo phần còn lại.
- Empty state nếu chưa đăng ký lớp nào: hướng dẫn + nút tới tab "Danh sách & Đăng ký" (`app.switchTab('register')`) và/hoặc tab "Chiến lược". Vẫn hiển thị legend? Có thể hiện empty state thay lưới.
- Escape mọi dữ liệu người dùng.

---

## 9. Tiêu chí nghiệm thu & test

### 9.1. Bắt buộc pass 100% test tự động (`node tests/test-scheduler.js`)

Phải bao phủ tối thiểu:
1. `startDate > endDate` bị reject (`validateTimeline`, `validateClassInternal`).
2. LT sáng tiết 5 bị reject; TH sáng tiết 5 hợp lệ; LT chiều tiết 10 bị reject; TH chiều tiết 10 hợp lệ; tiết 5 (TH sáng) vs tiết 6 (LT chiều) **không** trùng.
3. Trùng khoảng ngày + cùng tiết nhưng khác thứ → không trùng.
4. Trùng thứ + tiết, khoảng ngày giao nhau nhưng giao điểm không chứa thứ đó (VD giao `2026-12-23`→`2026-12-25`, học Thứ 3) → không trùng.
5. Giao đúng 1 ngày cuối/đầu rơi đúng thứ (`firstHit === lastHit`) → trùng, `occurrenceCount === 1`.
6. Trùng chéo LT môn A × TH môn B → trùng.
7. Đổi lớp cùng môn không bị báo tự trùng với lớp cũ (`findScheduleConflictsForCandidate`).
8. `findAlternativeClasses`: chỉ lớp cùng môn, không trùng với môn khác đang đăng ký, loại trừ lớp hiện tại/lớp đang đăng ký cùng môn; không có → `[]`.
9. `findValidStrategies`: tập nghiệm đúng (đối chiếu brute-force), không chiến lược nào chứa cặp trùng, vô nghiệm → `[]`, `truncated: true` khi vượt `maxResults`, `truncated: false` khi đúng `maxResults` và hết; ghim/loại trừ; node limit.
10. Ngày đầu/cuối tháng, năm nhuận, giao thừa `2026-12-31 → 2027-01-01`; `occurrenceCount`/`firstHit`/`lastHit` đúng.
11. `validateClassInternal`: tự trùng nội bộ LT–TH → `errors` rỗng/không chứa overlap, `conflicts` có phần tử, `valid=false`; cấu trúc lỗi → `errors` có phần tử. Lớp chỉ LT hoặc chỉ TH hợp lệ; cả hai rỗng bị reject; `labGroup` rỗng hợp lệ.
12. `validateSubject`: tên trùng sau trim/lowercase bị reject; sửa cùng id không tự trùng; tên rỗng bị reject.
13. Utils: ngày/giờ, format, escapeHtml, normalize.
14. Seed (nếu có thể): kiểm tra 4 môn, 9 lớp, `labGroup` rỗng, cặp không trùng giả `cls-vl-01`/`cls-xs-01`, và với seed + all subjects solver trả 9 chiến lược không trùng (báo Lead nếu lệch).

### 9.2. Kiểm tra tích hợp (Lead, Wave 3)
- `node --check` toàn bộ JS; chạy test dưới ít nhất 2 múi giờ (`TZ=Asia/Saigon`, `TZ=America/Los_Angeles`).
- Mở `index.html` trực tiếp bằng `file://` (Chrome/Edge headless hoặc tay): không lỗi console, không request mạng, không lỗi CORS.
- Luồng seed → 4 tab; thêm/sửa/xóa môn, lớp; nút `+` thêm nhiều dòng LT/TH; ngày ngược báo lỗi; tự trùng nội bộ cảnh báo; tick trùng mở conflict modal với đủ chi tiết + lớp thay thế; chọn thay thế hoạt động; chiến lược tìm/áp dụng; TKB tuần/tổng quan; in; xuất/nhập JSON; localStorage reload giữ dữ liệu.
- Không còn `TODO`, `FIXME`, placeholder, `console.log` debug; không `innerHTML` thô với dữ liệu người dùng; không URL ngoài.
- Thứ tự `<script>` đúng; `window.ScheduleApp.*` khớp contract.

### 9.3. Báo cáo cuối (Lead)
Theo đúng 4 mục yêu cầu: sơ đồ subagent/file/wave; danh sách file & cách mở; kết quả test + bug đã sửa; giả định/giới hạn.

---

## 10. Quyết định & giả định đã chốt

1. **Một lớp có thể có 0 LT hoặc 0 TH, nhưng không được rỗng cả hai.** Lý do: lớp vô lịch không có giá trị nghiệp vụ; UI cho phép panel rỗng.
2. **Tự trùng nội bộ:** lưu sau khi người dùng xác nhận; import/load không từ chối các lớp đó (bảo toàn backup). Solver coi mỗi lớp là một đơn vị; chỉ kiểm tra trùng giữa các lớp khác nhau.
3. **Áp dụng chiến lược thay thế toàn bộ danh sách đăng ký hiện tại** (để TKB/đăng ký luôn khớp đúng chiến lược, không phát sinh trùng với môn ngoài tập đã chọn). UI ghi chú rõ điều này.
4. **Ghim lớp thắng lựa chọn môn?** Không: ghim là ràng buộc cứng trong môn được chọn; nếu lớp ghim bị loại trừ/không hợp lệ → không có nghiệm + lỗi. UI tự bỏ ghim khi người dùng loại trừ chính lớp/GV đó.
5. **`truncated` = search bị dừng vì `maxResults` hoặc `maxVisitedNodes`.** Khi maxResults, chỉ bật nếu thực sự còn chiến lược thứ 201. Khi node limit, bật vì kết quả có thể chưa đầy đủ.
6. **`findValidStrategies` không nhận subject names**; lỗi không có lớp khả dụng sẽ chứa `subjectId`; UI có thể resolve tên hoặc hiển thị trực tiếp.
7. **TKB tuần** dùng định nghĩa tuần Thứ 2 → Chủ nhật; "tuần hiện tại" theo ngày local của máy người dùng.
8. **"Đã đăng ký" lưu theo map subjectId→classId**, nên mỗi môn tối đa 1 lớp; đổi lớp = thay map.
9. **Không có backend/đồng bộ đám mây**; dữ liệu chỉ ở localStorage + file JSON export/import.
10. **Không dùng thư viện ngoài**; toàn bộ icon/copy dùng text/CSS thuần. Có thể dùng ký tự Unicode (+, ×, →, –).

---

*Hết contract. Mọi thay đổi contract phải do Lead thực hiện và ghi vào `CONTEXT.md`.*
