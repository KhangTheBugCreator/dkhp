# Project Context — Course Registration Scheduler

- **Cập nhật lúc:** 2026-12-22 10:12 (Asia/Saigon)
- **Giai đoạn hiện tại:** Wave 3 — **Hoàn tất** (đã tích hợp, kiểm thử, rà soát; sẵn sàng bàn giao)
- **Tech stack:** HTML/CSS/JS thuần (`window.ScheduleApp`, không ES module, không framework/CDN, chạy offline qua `file://index.html`)

## 1. File đã khóa & Contract
- `CONTRACT.md`: **Có** — bản 1.0 (schema, API utils/scheduler/storage/seed/app, giao thức render UI, CSS contract, hành vi 4 tab, tiêu chí test, quyết định/giả định). Đã sửa 1 chi tiết seed: `cls-tp-02 × cls-ds-02` chỉ có **1** cặp trùng LT–LT (Thứ 2 sáng 1–4), không có cặp TH–LT.
- Các quyết định kỹ thuật đã chốt:
  - Namespace `window.ScheduleApp`; thứ tự script: utils → scheduler → storage → seed → ui-manage → ui-register → ui-strategies → ui-timetable → app.
  - `localStorage` key `dkhp.scheduleApp.v1`, `schemaVersion: 1`, envelope `{app:'dkhp-schedule', schemaVersion, savedAt, subjects, classes, registrations}`.
  - Ngày nghiệp vụ dùng số ngày UTC; `todayDateString()` dùng ngày local; tuần Thứ 2 → Chủ nhật; ô ngày dùng `<input type="date">` (hiển thị theo locale trình duyệt).
  - Solver: MRV backtracking + incremental pruning; `maxResults=200`, `maxVisitedNodes=100000`; `truncated` chỉ true khi thực sự còn chiến lược thứ 201 hoặc chạm node limit.
  - `applyStrategy` **thay thế toàn bộ** registrations; `findAlternativeClasses` loại candidate + lớp đang đăng ký cùng môn + lớp trùng môn khác.
  - Tự trùng nội bộ lớp: `validateClassInternal` tách `errors` (cấu trúc) khỏi `conflicts`; UI confirm “Vẫn lưu / Quay lại sửa”; storage/import **không từ chối** lớp tự trùng.
  - Lớp phải có ≥1 timeline (có thể chỉ LT hoặc chỉ TH); `labGroup` optional → `''`.
  - TKB: mỗi period slot **64px**; tuần/tổng quan; tổng quan gộp cùng `weekday|periodStart|periodEnd` và xếp chồng dọc; lane ngang cho khoảng tiết giao nhau không trùng khít.
  - In: `@page A4 landscape`, `zoom: 0.88`, chỉ `#tab-timetable`; đã kiểm PDF 1 trang cho cả tuần và tổng quan.
  - Runtime subagent: **capacity = 1**; các lần gọi `core-engine` (2 lần), `core-engine-b`, `probe` đều lỗi **TRANSPORT** trước khi tạo file; `qa-review` kết thúc với báo cáo rỗng `{}`. **Lead đã trực tiếp triển khai toàn bộ file** theo contract và tự QA; task board đã cập nhật owner `lead` + completed.

## 2. Trạng thái file & subagent
| File | Phụ trách dự kiến → thực tế | Trạng thái | Ghi chú |
|---|---|---|---|
| `CONTRACT.md` | Lead | Done | Contract 1.0 + sửa note seed |
| `js/utils.js` | A (`core-engine`) → Lead fallback | Done | UTC date math, constants, escape, uid |
| `js/scheduler.js` | A → Lead fallback | Done | validate, conflict, alternatives, MRV solver |
| `js/storage.js` | B (`data-persistence`) → Lead fallback | Done | schema v1, validate/import/export, localStorage an toàn |
| `js/seed.js` | B → Lead fallback | Done | 4 môn / 9 lớp / 2 registration |
| `tests/test-scheduler.js` | D (`qa-tests`) → Lead fallback | Done | 69 test cases; zero deps |
| `index.html` | C (`layout-css`) → Lead fallback | Done | shell 4 tab, script order đúng |
| `css/styles.css` | C → Lead fallback | Done | toàn bộ UI, responsive, print |
| `js/app.js` | Lead | Done | state, tabs, modal/confirm/toast, commit, applyStrategy |
| `js/ui-manage.js` | E (`ui-manage-register`) → Lead fallback | Done | CRUD môn/lớp, timeline động, seed/import/export |
| `js/ui-register.js` | E → Lead fallback | Done | filter, đăng ký, conflict modal + alternatives |
| `js/ui-strategies.js` | F (`ui-strategies-timetable`) → Lead fallback | Done | checklist, ghim/loại trừ, solver UI, phân trang, apply |
| `js/ui-timetable.js` | F → Lead fallback | Done | tuần/tổng quan, xếp chồng, popup, in |
| `tests/e2e-smoke.js` | Lead | Done | 49 checks E2E headless Chrome/Edge |
| `tests/e2e-harness.js` | Lead | Done | CDP harness zero npm |
| `README.md` | Lead | Done | hướng dẫn dùng, kiến trúc, giả định, test |
| `CONTEXT.md` | Lead | Done | snapshot này |

Task board: `task-1` → `task-9` **completed** (owner `lead`; task-4/8 vốn của Lead). Không còn task mở.

## 3. Kết quả kiểm thử gần nhất
- **Lệnh đã chạy:**
  - `node tests/test-scheduler.js` (mặc định, `TZ=Asia/Saigon`, `TZ=America/Los_Angeles`) → **69/69 pass, 0 fail**.
  - `node tests/e2e-smoke.js` → **49/49 checks pass**, 0 console error, 0 request mạng ngoài; artifacts tại `%TEMP%\dkhp-e2e-artifacts`.
  - `node --check` toàn bộ JS (js/*.js + tests/*.js) → pass.
  - `Page.printToPDF` (sau khi áp dụng chiến lược 4 môn): tuần = **1 trang**, tổng quan = **1 trang**.
  - Kiểm tra thủ công bổ sung: nạp seed lần 2 (confirm Hủy), xóa lớp đang ĐK → bỏ registration, xóa môn đang ĐK, lọc “chỉ không trùng” sau khi bỏ ĐK, bỏ chọn 1 môn ở Tab 3 → đều đúng.
- **Bug thực tế đã bắt & sửa:**
  1. Khối TKB ban đầu chỉ cao bằng nội dung, không phủ khoảng tiết (`flex: 0 0 auto`) → sửa `.tt-block { flex: 1 1 0 }`, thêm `.tt-block--compact` cho khối 1 tiết; E2E xác nhận slot 4 tiết = 250px, block phủ slot.
  2. Meta môn học nằm lệch cạnh title trong subject card → bọc `.subject-card__heading`.
  3. Ở 1024px TKB tràn ngang làm khuất Chủ nhật; ở 768px tab thứ 4 bị cắt → thêm media query grid `min-width`/cột nhỏ hơn và cho tab nav wrap; xác nhận 1024px không overflow, 768px thấy đủ 4 tab.
  4. Contract seed ghi thừa cặp trùng `cls-tp-02 × cls-ds-02` → sửa còn 1 cặp LT–LT.
  5. Một số kỳ vọng test ban đầu sai (đếm lớp khớp “Tổ 1”, số giảng viên, data vô nghiệm, duplicate phải confirm tự trùng) → sửa test, không phải bug app.
- **Lỗi tồn đọng:** Không có lỗi đã biết. `qa-review` độc lập không trả về nội dung; Lead đã tự rà soát tĩnh (XSS, innerHTML, TODO, URL ngoài, alert/confirm native, ES module) và E2E.

## 4. Việc đang dở & Giả định
- Không còn việc dở. Toàn bộ yêu cầu bắt buộc đã triển khai và kiểm chứng.
- Giả định/giới hạn đã ghi trong `README.md` mục 6: áp dụng chiến lược thay thế toàn bộ đăng ký; tự trùng nội bộ cho lưu sau xác nhận; lớp cần ≥1 timeline; “tuần hiện tại” theo ngày local; dữ liệu chỉ ở localStorage + JSON; E2E dùng ngày hệ thống 2026-12-22 cho các assert tuần; không đồng bộ nhiều tab.
- Môi trường: Node v24.15.0; Chrome + Edge có sẵn; `npm` bị ExecutionPolicy chặn (không dùng); subagent runtime lỗi TRANSPORT (không khắc phục được trong phiên).

## 5. Next Step (Session mới bắt đầu từ đây)
1. Đọc `CONTEXT.md`, `CONTRACT.md`, `README.md`; mở `index.html` và bấm **Nạp dữ liệu mẫu** để kiểm tra nhanh.
2. Nếu cần bảo trì: chạy lại `node tests/test-scheduler.js` và `node tests/e2e-smoke.js`; mọi file đã `Done`, **không làm lại** trừ khi có yêu cầu thay đổi mới.
3. Tùy chọn tương lai (không bắt buộc): đồng bộ nhiều tab, popup hover tùy chỉnh thay tooltip native, xuất PDF trực tiếp thay vì `window.print()`, lưu nháp form.
