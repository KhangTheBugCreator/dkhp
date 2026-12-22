# Quản lý đăng ký học phần — Phát hiện trùng lịch & Chiến lược

Web app **HTML / CSS / JavaScript thuần** giúp sinh viên quản lý môn học, lớp mở, phát hiện trùng lịch, gợi ý lớp thay thế, liệt kê các chiến lược đăng ký không trùng lịch và xem thời khóa biểu trực quan.

- **Không framework, không CDN, không cần build, không cần mạng.**
- Chạy trực tiếp bằng cách mở `index.html` (giao thức `file://`).
- Dữ liệu được lưu tự động vào `localStorage`; có xuất/nhập JSON để sao lưu hoặc chuyển máy.

---

## 1. Mở và dùng ngay

1. Mở **`index.html`** bằng Chrome / Edge / Firefox (nhấp đúp hoặc kéo thả vào trình duyệt).
2. Ở tab **Nhập môn & lớp**, bấm **“Nạp dữ liệu mẫu”** để có ngay 4 môn, 9 lớp và 2 lớp đã đăng ký sẵn.
3. Khám phá các tab:
   - **1. Nhập môn & lớp** — thêm/sửa/xóa môn, lớp; thêm nhiều khoảng lịch Lý thuyết (xanh) / Thực hành (đỏ) bằng nút **+ Thêm khoảng lịch**; nạp seed, xóa hết, xuất/nhập JSON.
   - **2. Danh sách & Đăng ký** — lọc theo môn/giảng viên/tìm kiếm; tick đăng ký; khi trùng lịch sẽ mở hộp cảnh báo chi tiết kèm **lớp thay thế**.
   - **3. Chiến lược không trùng lịch** — chọn môn, ghim lớp, loại trừ giảng viên/lớp; tìm tối đa 200 chiến lược; xem chi tiết và áp dụng.
   - **4. Thời khóa biểu** — xem theo tuần hoặc tổng quan toàn kỳ (xếp chồng các khoảng lịch khác ngày cùng thứ/tiết); bấm vào khối để xem chi tiết; in gọn.

> **Lưu ý:** Khi bấm **“Áp dụng chiến lược”**, toàn bộ danh sách đăng ký hiện tại sẽ được thay thế bằng các lớp trong chiến lược (để thời khóa biểu luôn khớp đúng chiến lược). Thao tác này không xóa dữ liệu môn/lớp.

### Dữ liệu mẫu có gì?

- 4 môn: Tích phân A1, Đại số tuyến tính, Xác suất thống kê, Vật lý đại cương; 9 lớp (2–3 lớp/môn).
- Nhiều lớp có **2 khoảng Lý thuyết + 1 khoảng Thực hành** (ví dụ `DA24TTA-TP1`, `DA24TTA-VL1`).
- Có lớp **không có tổ thực hành** (`labGroup` rỗng).
- Có các cặp **trùng lịch** (LT–LT, TH–TH, LT–TH) và một cặp **không trùng giả**:
  - `DA24TTA-VL1` học Thứ 7 sáng tiết 1–4 từ 14/12/2026 → 08/01/2027.
  - `DA24TTA-XS1` học Thứ 7 sáng tiết 1–4 từ 06/01/2027 → 01/04/2027.
  - Khoảng giao 06–08/01/2027 (Thứ 4 → Thứ 6) không chứa Thứ 7 → **không trùng**; hai lớp này cùng xuất hiện trong các chiến lược hợp lệ.
- Seed đăng ký sẵn `DA24TTA-TP1` + `DA24TTA-DS2` để thời khóa biểu có nội dung ngay.
- Với seed, chọn đủ 4 môn → solver tìm được **9 chiến lược** (5 + 4 qua 2 trang).

---

## 2. Cấu trúc file

```text
index.html                 Khung ứng dụng 4 tab (không chứa nội dung động)
css/styles.css             Toàn bộ giao diện, responsive, @media print
js/utils.js                Hằng số tiết/thứ, ngày UTC an toàn, escapeHtml, uid, nhãn
js/scheduler.js            Thuần logic: validate, conflict, alternatives, solver MRV
js/storage.js              localStorage, schema v1, validate/import/export JSON
js/seed.js                 Dữ liệu mẫu (bản mới mỗi lần gọi)
js/ui-manage.js            Tab 1 — CRUD môn/lớp, timeline động, seed/import/export
js/ui-register.js          Tab 2 — bộ lọc, đăng ký, cảnh báo trùng + lớp thay thế
js/ui-strategies.js        Tab 3 — checklist, ghim/loại trừ, solver, phân trang, apply
js/ui-timetable.js         Tab 4 — lưới tuần/tổng quan, xếp chồng, popup, in
js/app.js                  State dùng chung, tab routing, modal/confirm/toast, commit
tests/test-scheduler.js    Unit test thuần Node (zero dependency)
tests/e2e-smoke.js         E2E headless Chrome/Edge (CDP, zero npm dependency)
tests/e2e-harness.js       Harness CDP dùng bởi e2e-smoke.js
CONTRACT.md                Hợp đồng kiến trúc/API/UI đã khóa
CONTEXT.md                 Snapshot trạng thái dự án cho việc ngắt/nối session
```

Thứ tự nạp script trong `index.html`:
`utils → scheduler → storage → seed → ui-manage → ui-register → ui-strategies → ui-timetable → app`.
Mọi module gắn vào một namespace duy nhất `window.ScheduleApp`; không dùng ES module.

---

## 3. Quy tắc nghiệp vụ cốt lõi

### 3.1. Tiết học

| Giai đoạn | Buổi sáng | Buổi chiều |
|---|---|---|
| Lý thuyết | tiết 1–4 | tiết 6–9 |
| Thực hành | tiết 1–5 | tiết 6–10 |

- Chọn **Buổi** → tự điền full khung tiết; có thể thu hẹp trong khung.
- `periodStart > periodEnd`, vượt khung, ngày ngược, thiếu ngày… đều bị chặn khi lưu.
- Một lớp phải có **ít nhất 1 khoảng lịch** (có thể chỉ Lý thuyết hoặc chỉ Thực hành; `labGroup` tùy chọn).

### 3.2. Phát hiện trùng lịch

Hai khoảng timeline trùng khi **đồng thời**:
1. Cùng thứ (`weekday`).
2. Giao tiết: `max(start) <= min(end)`.
3. Giao ngày: `max(startDate) <= min(endDate)`.
4. Trong khoảng giao ngày **thực sự có** ngày rơi đúng thứ học:
   `delta = (weekday - dayOf(overlapStart) + 7) % 7`, `firstHit = overlapStart + delta`; chỉ trùng nếu `firstHit <= overlapEnd`.
   Khi trùng, tính `lastHit`, `occurrenceCount` (số buổi trùng thực tế).

Áp dụng cho mọi cặp: LT–LT, TH–TH, **LT–TH**. Ngày tháng được xử lý bằng **số ngày UTC** (không `new Date('YYYY-MM-DD')`) nên không lệch múi giờ.

### 3.3. Tự trùng nội bộ

Nếu hai timeline **trong cùng một lớp** trùng nhau, khi lưu sẽ có hộp cảnh báo liệt kê cặp trùng, thứ, tiết, số buổi và khoảng ngày; người dùng có thể **Quay lại sửa** hoặc **Vẫn lưu**. Dữ liệu đã lưu (kể cả khi nhập JSON) được giữ nguyên, không bị từ chối.

### 3.4. Solver chiến lược

- **Backtracking + MRV** (chọn môn ít lớp khả thi nhất) + kiểm tra trùng tăng dần.
- Mỗi môn đúng 1 lớp; không cặp lớp nào trùng lịch.
- Tùy chọn: ghim cứng 1 lớp/môn (`pinnedClassBySubject`), loại trừ giảng viên (không phân biệt hoa/thường, trim), loại trừ lớp.
- Giới hạn an toàn: `maxResults = 200`, `maxVisitedNodes = 100000`.
  - `truncated = true` khi có thêm chiến lược vượt `maxResults` (tìm thấy chiến lược thứ 201) hoặc khi chạm giới hạn nút.
  - Giao diện cảnh báo riêng cho từng trường hợp.
- Giao diện phân trang 5 chiến lược/trang; “Xem chi tiết” mở rộng lịch từng lớp; “Áp dụng chiến lược” thay thế toàn bộ đăng ký.

### 3.5. Thời khóa biểu

- Lưới **Thứ 2 → Chủ nhật** × **Tiết 1 → 10**, ranh giới rõ Sáng (1–5) / Chiều (6–10).
- **Xanh** `#dbeafe` / viền `#2563eb` / chữ `#1e3a8a` = Lý thuyết.
- **Đỏ** `#fee2e2` / viền `#dc2626` / chữ `#7f1d1d` = Thực hành.
- **Theo tuần**: chỉ hiện timeline thực sự có buổi trong tuần đang xem (Thứ 2 → Chủ nhật); điều hướng Tuần trước/sau, chọn ngày nhanh, Tuần hiện tại. Tuần mặc định: tuần hiện tại nếu có buổi học, nếu không thì tuần của buổi sớm nhất.
- **Tổng quan toàn kỳ**: hiện mọi timeline kèm nhãn ngày `22/12–22/02`. Các timeline cùng thứ + cùng khoảng tiết được gom vào một ô và **xếp chồng dọc**; các khoảng tiết giao nhau nhưng không trùng khít được chia lane ngang.
- Hover khối → tooltip tóm tắt; click (hoặc Enter/Space) → popup chi tiết đầy đủ.
- Nút **In thời khóa biểu** gọi `window.print()`; `@media print` chỉ in TKB (A4 landscape, ẩn header/tab/nút).

---

## 4. Lưu trữ & JSON

- Key: `dkhp.scheduleApp.v1`; `schemaVersion: 1`.
- Envelope:
  ```json
  {
    "app": "dkhp-schedule",
    "schemaVersion": 1,
    "savedAt": "2026-12-22T02:00:00.000Z",
    "subjects": [{ "id": "sub-tp", "code": "MATH101", "name": "Tích phân A1" }],
    "classes": [{ "id": "cls-tp-01", "subjectId": "sub-tp", "lecturer": "Nguyễn Văn A", "group": "01", "labGroup": "Tổ 1", "className": "DA24TTA-TP1", "theoryTimelines": [], "practiceTimelines": [] }],
    "registrations": { "sub-tp": "cls-tp-01" }
  }
  ```
- **Xuất JSON**: tải tệp `dang-ky-hoc-phan-YYYY-MM-DD.json`.
- **Nhập JSON**: kiểm tra cấu trúc + ngày + tiết + tham chiếu + trùng tên môn + đăng ký; nếu lỗi sẽ liệt kê chi tiết và **không thay đổi dữ liệu hiện tại**; nếu hợp lệ sẽ hỏi xác nhận thay thế.
- Nếu `localStorage` hỏng: app cảnh báo, chạy với dữ liệu rỗng, **không tự xóa** key cũ (người dùng có thể nạp seed/nhập JSON/xóa hết để ghi đè).
- Import/export chấp nhận cả envelope đầy đủ lẫn raw state `{subjects, classes, registrations}`.

---

## 5. Kiểm thử

Yêu cầu: **Node.js** (đã thử với Node v24). Không cần `npm install`.

```powershell
# 1. Unit test logic thuần (utils, validation, conflict, alternatives, solver, storage, seed)
node tests/test-scheduler.js

# 2. E2E headless Chrome/Edge (tự mở file://index.html, thao tác thật, chụp screenshot)
node tests/e2e-smoke.js
```

- Unit test: **69/69 PASS** (chạy ổn định dưới `TZ=Asia/Saigon` và `TZ=America/Los_Angeles`).
- E2E: **49/49 checks PASS**; ảnh chụp được lưu tại thư mục tạm `%TEMP%\dkhp-e2e-artifacts` (đường dẫn in cuối lần chạy).
- E2E bao phủ: empty states → seed → bộ lọc → đổi lớp/trùng lịch/lớp thay thế → reload → solver/pin/exclude/áp dụng → TKB tuần/tổng quan/xếp chồng/in → CRUD môn/lớp, nút `+`, ngày ngược, tự trùng nội bộ, nhân bản → xuất/nhập JSON (hợp lệ + hỏng) → Xóa hết → cảnh báo 200 chiến lược → localStorage hỏng → kiểm tra XSS.
- E2E cần Chrome hoặc Edge cài sẵn; có thể chỉ định đường dẫn bằng biến môi trường `CHROME_PATH`.

---

## 6. Giả định & giới hạn thiết kế

1. **Lớp phải có ít nhất 1 timeline** (LT hoặc TH); không chấp nhận lớp vô lịch. Panel LT/TH riêng vẫn có thể rỗng.
2. **Tự trùng nội bộ** được phép lưu sau khi xác nhận; solver chỉ kiểm tra trùng giữa các lớp khác nhau.
3. **Áp dụng chiến lược thay thế toàn bộ danh sách đăng ký** (không giữ các môn ngoài chiến lược). Giao diện có ghi chú rõ.
4. **Ghim lớp** là ràng buộc cứng; nếu lớp bị loại trừ/không tồn tại → không có nghiệm + lỗi. UI tự bỏ ghim khi người dùng loại trừ lớp/giảng viên đó.
5. **Mỗi môn tối đa 1 lớp đăng ký** (map `subjectId → classId`); đổi lớp = thay map, không tính tự trùng với lớp cũ cùng môn.
6. **Không có backend / đồng bộ đám mây**; dữ liệu chỉ nằm trong trình duyệt và tệp JSON xuất ra. Xóa dữ liệu trình duyệt sẽ mất dữ liệu chưa backup.
7. **`localStorage` trên `file://`** hoạt động bình thường trong Chrome/Edge; nếu trình duyệt chặn, app vẫn chạy trong bộ nhớ nhưng không tự lưu (có toast cảnh báo khi lưu thất bại).
8. **Ô ngày dùng `<input type="date">`** — định dạng hiển thị theo locale trình duyệt (vi-VN: DD/MM/YYYY); giá trị lưu luôn là `YYYY-MM-DD`.
9. **“Tuần hiện tại”** theo ngày local của máy người dùng; các phép tính ngày khác dùng UTC để tránh lệch múi giờ.
10. **Giới hạn solver**: 200 chiến lược / 100.000 nút duyệt; dữ liệu rất lớn có thể dừng sớm và cảnh báo. Đây là giới hạn an toàn có chủ đích.
11. **Không dùng thư viện ngoài**; icon là ký tự/CSS thuần. Không hỗ trợ đồng bộ nhiều tab cùng lúc (mở 2 tab sẽ ghi đè theo lần lưu sau).
12. **Hover popup**: dùng tooltip gốc của trình duyệt (`title`) khi hover; click mở modal chi tiết đầy đủ.

---

## 7. Ghi chú vận hành & kiểm chứng

- Trạng thái thực tế của dự án (đã làm gì, test nào đã chạy) được ghi trong **`CONTEXT.md`**; hợp đồng kỹ thuật chi tiết trong **`CONTRACT.md`**.
- Trong phiên xây dựng này, runtime subagent gặp lỗi `TRANSPORT` liên tục (kể cả với tác vụ probe tối giản), nên Lead đã trực tiếp hoàn thiện các file theo đúng phân công dự kiến; chi tiết được ghi trong `CONTEXT.md` và báo cáo bàn giao.
