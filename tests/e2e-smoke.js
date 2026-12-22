#!/usr/bin/env node
/* tests/e2e-smoke.js — Headless Chrome/Edge end-to-end smoke test for the app.
 * Zero npm dependencies: uses the harness + built-in WebSocket/fetch.
 * Run: node tests/e2e-smoke.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Harness, ARTIFACT_DIR } = require('./e2e-harness.js');

const h = new Harness();
const summary = { passed: 0, failed: [] };

async function check(name, fn) {
  h.currentStep = name;
  try {
    await fn();
    summary.passed += 1;
    console.log('  ✓ ' + name);
  } catch (err) {
    summary.failed.push({ name, error: err });
    console.error('  ✗ ' + name + ' — ' + (err && err.message ? err.message : err));
  }
}

function state() {
  return h.eval('JSON.parse(JSON.stringify(ScheduleApp.app.state))');
}
function bodyText() {
  return h.eval('document.body.innerText');
}
function modalText() {
  return h.eval('document.querySelector(".modal") ? document.querySelector(".modal").innerText : ""');
}
function modalOpen() {
  return h.eval('Boolean(document.querySelector(".modal"))');
}
async function noModal() {
  await h.wait('!document.querySelector(".modal")', 4000, 'modal đóng');
}
function classCardsText() {
  return h.eval('Array.from(document.querySelectorAll(".class-card__title")).map(function(e){return e.textContent.trim();})');
}
async function clickSelector(selector) {
  const ok = await h.eval(`(function(){ var el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error('Không tìm thấy selector: ' + selector);
  await new Promise((r) => setTimeout(r, 150));
}

async function main() {
  console.log('\n== E2E: khởi động trình duyệt headless ==');
  await h.start();
  console.log('  Artifacts:', ARTIFACT_DIR);

  /* ================================================================== */
  /* 1. Trang ban đầu                                                    */
  /* ================================================================== */
  console.log('\n[1] Trang ban đầu');
  await check('4 tab hiển thị, mặc định tab Nhập môn & lớp', async () => {
    assert.strictEqual(await h.eval('document.querySelectorAll(".tab-btn").length'), 4);
    assert.strictEqual(await h.eval('document.querySelector("#tab-manage").classList.contains("is-active")'), true);
    assert.strictEqual(await h.eval('!document.querySelector("#tab-register").hidden'), false);
  });
  await check('Trạng thái rỗng ban đầu + empty state + tổng quan header', async () => {
    const s = await state();
    assert.strictEqual(s.subjects.length, 0);
    assert.strictEqual(s.classes.length, 0);
    assert.strictEqual(await h.eval('document.body.innerText.indexOf("Chưa có môn học nào") !== -1'), true);
    const summaryText = await h.eval('document.querySelector("#header-summary").innerText');
    assert.ok(summaryText.includes('0 môn học'));
    assert.ok(summaryText.includes('0 lớp mở'));
    assert.ok(summaryText.includes('0 môn'));
  });
  await check('Không có lỗi console và không có request mạng ngoài', async () => {
    assert.deepStrictEqual(h.errors, []);
    assert.deepStrictEqual(h.externalRequests, []);
  });
  await h.screenshot('01-initial.png');
  await check('Các tab khác có empty state rõ ràng khi chưa có dữ liệu', async () => {
    await h.click('.tab-btn', 'Danh sách & Đăng ký');
    await h.waitText('Chưa có lớp học nào để đăng ký');
    assert.ok((await bodyText()).includes('Đã đăng ký (0 môn)'));
    await h.click('.tab-btn', 'Chiến lược không trùng lịch');
    await h.waitText('Chưa có môn học nào có lớp');
    await h.click('.tab-btn', 'Thời khóa biểu');
    await h.waitText('Chưa có lớp nào được đăng ký');
    await h.click('.tab-btn', 'Nhập môn & lớp');
    await h.wait('document.querySelector("#tab-manage").classList.contains("is-active")', 3000, 'back to manage');
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 2. Seed data                                                        */
  /* ================================================================== */
  console.log('\n[2] Nạp dữ liệu mẫu');
  await h.click('button', 'Nạp dữ liệu mẫu');
  await h.wait('ScheduleApp.app.state.subjects.length === 4 && ScheduleApp.app.state.classes.length === 9', 5000, 'seed');
  await check('Seed nạp 4 môn / 9 lớp / 2 registration mẫu', async () => {
    const s = await state();
    assert.strictEqual(s.subjects.length, 4);
    assert.strictEqual(s.classes.length, 9);
    assert.deepStrictEqual(s.registrations, { 'sub-tp': 'cls-tp-01', 'sub-ds': 'cls-ds-02' });
    assert.strictEqual(await h.eval('document.querySelectorAll(".subject-card").length'), 4);
    assert.strictEqual(await h.eval('document.querySelectorAll(".class-row").length'), 9);
    assert.strictEqual(await h.eval('document.querySelectorAll(".schedule-line--theory").length > 0'), true);
    assert.strictEqual(await h.eval('document.querySelectorAll(".schedule-line--practice").length > 0'), true);
    const summaryText = await h.eval('document.querySelector("#header-summary").innerText');
    assert.ok(summaryText.includes('4 môn học'));
    assert.ok(summaryText.includes('9 lớp mở'));
    assert.ok(summaryText.includes('2 môn'));
  });
  await check('Seed được lưu vào localStorage', async () => {
    const raw = await h.eval('localStorage.getItem("dkhp.scheduleApp.v1")');
    assert.ok(raw && raw.length > 100);
    const env = JSON.parse(raw);
    assert.strictEqual(env.schemaVersion, 1);
    assert.strictEqual(env.subjects.length, 4);
    assert.strictEqual(env.classes.length, 9);
  });
  await check('Không lỗi console sau seed', async () => {
    assert.deepStrictEqual(h.errors, []);
  });
  await h.screenshot('02-manage-seed.png');

  /* ================================================================== */
  /* 3. Tab 2 — bộ lọc, cảnh báo trùng lịch, lớp thay thế               */
  /* ================================================================== */
  console.log('\n[3] Tab Danh sách & Đăng ký');
  await h.click('.tab-btn', 'Danh sách & Đăng ký');
  await h.wait('document.querySelectorAll(".class-card").length === 9', 4000, 'register tab');
  await check('Hiển thị 9 lớp theo 4 môn, tóm tắt đã đăng ký 2 môn', async () => {
    assert.strictEqual(await h.eval('document.querySelectorAll(".subject-group").length'), 4);
    assert.strictEqual(await h.eval('document.querySelectorAll(".class-card").length'), 9);
    const text = await bodyText();
    assert.ok(text.includes('Đã đăng ký (2 môn)'));
    assert.ok(text.includes('DA24TTA-TP1'));
    assert.ok(text.includes('DA24TTA-DS2'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".registered-chip").length'), 2);
    assert.strictEqual(await h.eval('document.querySelectorAll(".class-card--registered").length'), 2);
  });

  await check('Lọc theo môn (Vật lý đại cương → 2 lớp)', async () => {
    await h.setSelect('#filter-subject', 'sub-vl');
    await h.wait('document.querySelectorAll(".class-card").length === 2', 3000, 'filter subject');
    const titles = await classCardsText();
    assert.deepStrictEqual(titles.sort(), ['DA24TTA-VL1', 'DA24TTA-VL2']);
    assert.strictEqual(await h.eval('document.querySelectorAll(".subject-group").length'), 1);
  });
  await check('Lọc theo giảng viên (Nguyễn Văn A → 1 lớp)', async () => {
    await h.setSelect('#filter-subject', '');
    await h.setSelect('#filter-lecturer', 'Nguyễn Văn A');
    await h.wait('document.querySelectorAll(".class-card").length === 1', 3000, 'filter lecturer');
    assert.deepStrictEqual(await classCardsText(), ['DA24TTA-TP1']);
  });
  await check('Tìm kiếm nhanh không dấu, theo tên lớp/nhóm/GV', async () => {
    await h.setSelect('#filter-lecturer', '');
    await h.eval('document.querySelector("#filter-query").focus()');
    await h.setValue('#filter-query', 'nguyen van a');
    await h.wait('document.querySelectorAll(".class-card").length === 1', 3000, 'search accented');
    assert.deepStrictEqual(await classCardsText(), ['DA24TTA-TP1']);
    await h.setValue('#filter-query', 'xs1');
    await h.wait('document.querySelectorAll(".class-card").length === 1', 3000, 'search class name');
    assert.deepStrictEqual(await classCardsText(), ['DA24TTA-XS1']);
    await h.setValue('#filter-query', 'to 1');
    // "Tổ 1" (labGroup) không dấu → "to 1": TP1, DS1, XS1, VL1.
    await h.wait('document.querySelectorAll(".class-card").length === 4', 3000, 'search group/labGroup');
    await h.setValue('#filter-query', 'khong-co-gi');
    await h.wait('document.body.innerText.indexOf("Không có lớp phù hợp với bộ lọc") !== -1', 3000, 'empty filter');
    await h.clickAction('clear-filters');
    await h.wait('document.querySelectorAll(".class-card").length === 9', 3000, 'clear filters');
  });
  await check('Checkbox "Chỉ hiện lớp không trùng" còn 5 lớp phù hợp', async () => {
    await h.click('[data-filter="only-nonconflicting"]');
    await h.wait('document.querySelectorAll(".class-card").length === 5', 3000, 'only nonconflicting');
    const titles = (await classCardsText()).sort();
    assert.deepStrictEqual(titles, ['DA24TTA-DS2', 'DA24TTA-DS3', 'DA24TTA-TP1', 'DA24TTA-VL2', 'DA24TTA-XS1']);
    await h.click('[data-filter="only-nonconflicting"]');
    await h.wait('document.querySelectorAll(".class-card").length === 9', 3000, 'show all again');
  });

  await check('Tick lớp khác cùng môn (TP1 → TP2): hỏi xác nhận, Hủy giữ nguyên lớp cũ', async () => {
    await h.click('[data-register-class][data-class-id="cls-tp-02"]');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'switch confirm');
    const mt = await modalText();
    assert.ok(mt.includes('Đổi lớp học phần?'));
    assert.ok(mt.includes('DA24TTA-TP1'));
    assert.ok(mt.includes('DA24TTA-TP2'));
    assert.ok(mt.includes('Lớp cũ sẽ được thay thế'));
    await h.clickModalButton('Giữ lớp cũ');
    await noModal();
    const s = await state();
    assert.strictEqual(s.registrations['sub-tp'], 'cls-tp-01');
    assert.strictEqual(await h.eval('document.querySelector(\'[data-register-class][data-class-id="cls-tp-02"]\').checked'), false);
    assert.strictEqual(await h.eval('document.querySelector(\'[data-register-class][data-class-id="cls-tp-01"]\').checked'), true);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('TP2 sau khi xác nhận đổi lớp bị trùng DS2 và không có lớp thay thế', async () => {
    await h.click('[data-register-class][data-class-id="cls-tp-02"]');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'switch confirm again');
    await h.clickModalButton('Đổi lớp');
    await h.wait('document.querySelector(".modal__title") && document.querySelector(".modal__title").textContent.indexOf("Trùng lịch") !== -1', 4000, 'conflict modal');
    const mt = await modalText();
    assert.ok(mt.includes('DA24TTA-TP2'), 'candidate');
    assert.ok(mt.includes('DA24TTA-DS2'), 'conflicting class');
    assert.ok(mt.includes('Lý thuyết (lớp muốn đăng ký) × Lý thuyết (lớp đã đăng ký)'));
    assert.ok(mt.includes('Thứ 2'));
    assert.ok(mt.includes('Tiết 1–4'));
    assert.ok(mt.includes('Trùng 9 buổi'));
    assert.ok(mt.includes('28/12/2026 → 22/02/2027'));
    assert.ok(mt.includes('Lớp hiện tại DA24TTA-TP1 của môn vẫn được giữ nguyên'));
    assert.ok(mt.includes('Không có lớp thay thế không trùng lịch; hãy thử đổi lớp của môn đang trùng hoặc dùng tab Chiến lược.'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".alternative-card").length'), 0);
    const s = await state();
    assert.strictEqual(s.registrations['sub-tp'], 'cls-tp-01', 'lớp cũ vẫn giữ');
    assert.strictEqual(s.registrations['sub-ds'], 'cls-ds-02');
    await h.screenshot('06-conflict-no-alternative.png');
    await h.clickModalButton('Đóng');
    await noModal();
    assert.strictEqual(await h.eval('document.querySelector(\'[data-register-class][data-class-id="cls-tp-02"]\').checked'), false);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('DS1 trùng TP1: modal chi tiết đầy đủ + gợi ý DS3; chọn thay thế DS3 thành công', async () => {
    await h.click('[data-register-class][data-class-id="cls-ds-01"]');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'switch confirm DS');
    await h.clickModalButton('Đổi lớp');
    await h.wait('document.querySelector(".modal__title") && document.querySelector(".modal__title").textContent.indexOf("Trùng lịch") !== -1', 4000, 'conflict modal DS');
    const mt = await modalText();
    assert.ok(mt.includes('DA24TTA-DS1'));
    assert.ok(mt.includes('DA24TTA-TP1'));
    assert.ok(mt.includes('Lý thuyết (lớp muốn đăng ký) × Lý thuyết (lớp đã đăng ký)'));
    assert.ok(mt.includes('Thực hành (lớp muốn đăng ký) × Lý thuyết (lớp đã đăng ký)'));
    assert.ok(mt.includes('Trùng 9 buổi'));
    assert.ok(mt.includes('22/12/2026 → 16/02/2027'));
    assert.ok(mt.includes('Trùng 6 buổi'));
    assert.ok(mt.includes('24/02/2027 → 31/03/2027'));
    assert.ok(mt.includes('DA24TTA-DS3'), 'lớp thay thế DS3');
    assert.ok(mt.includes('Chọn lớp thay thế này'));
    assert.ok(mt.includes('Lớp hiện tại DA24TTA-DS2 của môn vẫn được giữ nguyên'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".alternative-card").length'), 1);
    // DS2 cũ vẫn còn đăng ký trong lúc modal mở
    let s = await state();
    assert.strictEqual(s.registrations['sub-ds'], 'cls-ds-02');
    await h.screenshot('07-conflict-with-alternative.png');
    await h.clickModalButton('Chọn lớp thay thế này');
    await noModal();
    await h.wait('ScheduleApp.app.state.registrations["sub-ds"] === "cls-ds-03"', 3000, 'DS3 applied');
    s = await state();
    assert.strictEqual(s.registrations['sub-tp'], 'cls-tp-01');
    assert.strictEqual(s.registrations['sub-ds'], 'cls-ds-03');
    assert.strictEqual(await h.eval('document.querySelectorAll(".class-card--registered").length'), 2);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('XS2 trùng TP1: gợi ý XS1; chọn thay thế XS1 thành công', async () => {
    await h.click('[data-register-class][data-class-id="cls-xs-02"]');
    await h.wait('document.querySelector(".modal__title") && document.querySelector(".modal__title").textContent.indexOf("Trùng lịch") !== -1', 4000, 'conflict modal XS');
    const mt = await modalText();
    assert.ok(mt.includes('DA24TTA-XS2'));
    assert.ok(mt.includes('DA24TTA-TP1'));
    assert.ok(mt.includes('Thực hành (lớp muốn đăng ký) × Thực hành (lớp đã đăng ký)'));
    assert.ok(mt.includes('Trùng 15 buổi'));
    assert.ok(mt.includes('24/12/2026 → 01/04/2027'));
    assert.ok(mt.includes('DA24TTA-XS1'));
    assert.ok(mt.includes('Chọn lớp thay thế này'));
    await h.clickModalButton('Chọn lớp thay thế này');
    await noModal();
    await h.wait('ScheduleApp.app.state.registrations["sub-xs"] === "cls-xs-01"', 3000, 'XS1 applied');
    const s = await state();
    assert.strictEqual(s.registrations['sub-xs'], 'cls-xs-01');
    assert.strictEqual(s.registrations['sub-tp'], 'cls-tp-01');
    assert.strictEqual(s.registrations['sub-ds'], 'cls-ds-03');
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Đăng ký VL1 không trùng; bỏ chip XS1 rồi đăng ký lại XS1', async () => {
    await h.click('[data-register-class][data-class-id="cls-vl-01"]');
    await h.wait('ScheduleApp.app.state.registrations["sub-vl"] === "cls-vl-01"', 3000, 'VL1 registered');
    assert.strictEqual(await modalOpen(), false);
    await h.click('.registered-chip__remove[data-subject-id="sub-xs"]');
    await h.wait('!ScheduleApp.app.state.registrations["sub-xs"]', 3000, 'XS unregistered');
    assert.strictEqual(await h.eval('document.querySelectorAll(".registered-chip").length'), 3);
    await h.click('[data-register-class][data-class-id="cls-xs-01"]');
    await h.wait('ScheduleApp.app.state.registrations["sub-xs"] === "cls-xs-01"', 3000, 'XS1 re-registered');
    const s = await state();
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-01',
      'sub-ds': 'cls-ds-03',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    const conflictPairs = await h.eval(`(function(){
      var regs = ScheduleApp.app.getRegisteredClasses();
      var sched = ScheduleApp.scheduler;
      var bad = [];
      for (var i = 0; i < regs.length; i++) for (var j = i + 1; j < regs.length; j++) {
        if (sched.findClassConflicts(regs[i], [regs[j]]).length > 0) bad.push(regs[i].id + ' x ' + regs[j].id);
      }
      return bad;
    })()`);
    assert.deepStrictEqual(conflictPairs, []);
    assert.strictEqual(await h.eval('document.querySelectorAll(".class-card--registered").length'), 4);
    await h.screenshot('08-register-final.png');
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 4. Reload giữ dữ liệu                                               */
  /* ================================================================== */
  console.log('\n[4] Tải lại trang & localStorage');
  await h.reload();
  await check('Reload giữ nguyên dữ liệu và đăng ký', async () => {
    const s = await state();
    assert.strictEqual(s.subjects.length, 4);
    assert.strictEqual(s.classes.length, 9);
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-01',
      'sub-ds': 'cls-ds-03',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    assert.strictEqual(await h.eval('document.querySelector("#tab-manage").classList.contains("is-active")'), true);
    assert.ok((await h.eval('document.querySelector("#header-summary").innerText')).includes('4 môn'));
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 5. Tab 3 — chiến lược                                               */
  /* ================================================================== */
  console.log('\n[5] Tab Chiến lược không trùng lịch');
  await h.click('.tab-btn', 'Chiến lược không trùng lịch');
  await h.wait('document.querySelectorAll("[data-strategy-subject]").length === 4', 4000, 'strategy tab');
  await check('Mặc định chọn tất cả 4 môn; có ghim lớp, loại trừ GV và lớp', async () => {
    assert.strictEqual(await h.eval('document.querySelectorAll("[data-strategy-subject]:checked").length'), 4);
    assert.strictEqual(await h.eval('document.querySelectorAll("[data-pin-subject]").length'), 4);
    assert.strictEqual(await h.eval('document.querySelectorAll("[data-excluded-lecturer]").length'), 9);
    assert.strictEqual(await h.eval('document.querySelectorAll("[data-excluded-class]").length'), 9);
  });

  await check('Tìm 9 chiến lược, phân trang 5 + 4, tóm tắt đúng', async () => {
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 5000, 'solver results');
    const text = await bodyText();
    assert.ok(text.includes('Tìm thấy 9 chiến lược'));
    assert.ok(text.includes('Trang 1 / 2'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".strategy-card").length'), 5);
    const summaryText = await h.eval('document.querySelector(".strategy-card .strategy-summary").innerText');
    assert.ok(summaryText.includes('ngày học/tuần'));
    assert.ok(summaryText.includes('buổi sáng'));
    assert.ok(summaryText.includes('buổi chiều'));
    assert.ok((await h.eval('document.querySelector(".strategy-card .strategy-picks").innerText')).includes('DA24TTA'));
  });
  await check('Xem chi tiết / Thu gọn hoạt động', async () => {
    await h.click('[data-action="toggle-strategy-detail"]');
    await h.wait('Boolean(document.querySelector(".strategy-detail"))', 3000, 'detail open');
    assert.ok((await h.eval('document.querySelector(".strategy-detail").innerText')).includes('Chi tiết lịch học'));
    assert.strictEqual(await h.eval('document.querySelector(\'[data-action="toggle-strategy-detail"]\').textContent.trim()'), 'Thu gọn');
    await h.click('[data-action="toggle-strategy-detail"]');
    await h.wait('!document.querySelector(".strategy-detail")', 3000, 'detail closed');
  });
  await check('Phân trang: trang 2 có 4 chiến lược, quay lại trang 1', async () => {
    await h.clickAction('page-next');
    await h.wait('document.querySelectorAll(".strategy-card").length === 4', 3000, 'page 2');
    assert.ok((await bodyText()).includes('Trang 2 / 2'));
    const titles = await h.eval('Array.from(document.querySelectorAll(".strategy-card__title")).map(function(e){return e.textContent.trim();})');
    assert.deepStrictEqual(titles, ['Chiến lược #6', 'Chiến lược #7', 'Chiến lược #8', 'Chiến lược #9']);
    await h.clickAction('page-prev');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 3000, 'page 1');
    await h.screenshot('09-strategies-results.png');
  });

  await check('Bỏ chọn tất cả môn → báo lỗi chưa chọn môn; Chọn tất cả hoạt động', async () => {
    await h.clickAction('clear-all-subjects');
    await h.wait('document.querySelectorAll("[data-strategy-subject]:checked").length === 0', 3000, 'clear subjects');
    await h.clickAction('run-solver');
    await h.waitText('Chưa chọn môn học nào.');
    assert.ok((await bodyText()).includes('Không thể tìm chiến lược'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".strategy-card").length'), 0);
    await h.clickAction('select-all-subjects');
    await h.wait('document.querySelectorAll("[data-strategy-subject]:checked").length === 4', 3000, 'select all subjects');
    assert.strictEqual(await h.eval('document.querySelector(".strategy-card") === null'), true);
  });

  await check('Ghim TP2 → còn 6 chiến lược, tất cả đều có TP2', async () => {
    await h.setSelect('select[data-pin-subject="sub-tp"]', 'cls-tp-02');
    await h.wait('!document.querySelector(".strategy-card")', 3000, 'results cleared after option change');
    assert.ok((await bodyText()).includes('Sẵn sàng tìm chiến lược'));
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 5000, 'pin solver');
    assert.ok((await bodyText()).includes('Tìm thấy 6 chiến lược'));
    const allHaveTP2 = await h.eval(`Array.from(document.querySelectorAll('.strategy-card')).every(function(c){ return c.innerText.indexOf('DA24TTA-TP2') !== -1; })`);
    assert.strictEqual(allHaveTP2, true);
    assert.strictEqual(await h.eval('document.querySelectorAll(".strategy-card").length'), 5);
  });

  await check('Ghim TP1 rồi loại trừ GV Nguyễn Văn A → tự bỏ ghim; còn 6 chiến lược', async () => {
    await h.setSelect('select[data-pin-subject="sub-tp"]', 'cls-tp-01');
    await h.wait('!document.querySelector(".strategy-card")', 3000, 'cleared for pin TP1');
    await h.click('[data-excluded-lecturer][value="Nguyễn Văn A"]');
    await h.wait('!document.querySelector(".strategy-card")', 3000, 'cleared after exclude');
    assert.strictEqual(await h.eval('document.querySelector(\'select[data-pin-subject="sub-tp"]\').value'), '');
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 5000, 'exclude lecturer solver');
    assert.ok((await bodyText()).includes('Tìm thấy 6 chiến lược'));
    const hasTP1 = await h.eval(`Array.from(document.querySelectorAll('.strategy-card')).some(function(c){ return c.innerText.indexOf('DA24TTA-TP1') !== -1; })`);
    assert.strictEqual(hasTP1, false);
  });

  await check('Đặt lại lựa chọn; loại trừ lớp VL1 → còn 5 chiến lược, không có VL1', async () => {
    await h.clickAction('reset-options');
    await h.wait('document.querySelectorAll("[data-strategy-subject]:checked").length === 4', 3000, 'options reset');
    await h.click('[data-excluded-class][value="cls-vl-01"]');
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 5000, 'exclude class solver');
    assert.ok((await bodyText()).includes('Tìm thấy 5 chiến lược'));
    const hasVL1 = await h.eval(`Array.from(document.querySelectorAll('.strategy-card')).some(function(c){ return c.innerText.indexOf('DA24TTA-VL1') !== -1; })`);
    assert.strictEqual(hasVL1, false);
  });

  await check('Đặt lại; tìm lại 9 chiến lược; áp dụng chiến lược TP2 + DS1 + XS1 + VL1', async () => {
    await h.clickAction('reset-options');
    await h.wait('document.querySelectorAll("[data-strategy-subject]:checked").length === 4', 3000, 'options reset 2');
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 5000, 'solver again');
    // Tìm chiến lược chứa đủ 4 lớp, có thể ở trang 1 hoặc trang 2.
    let clickedId = null;
    for (let attempt = 0; attempt < 2 && !clickedId; attempt += 1) {
      clickedId = await h.eval(`(function(){
        var wanted = ['DA24TTA-TP2', 'DA24TTA-DS1', 'DA24TTA-XS1', 'DA24TTA-VL1'];
        var target = Array.from(document.querySelectorAll('.strategy-card')).find(function(card){
          return wanted.every(function(name){ return card.innerText.indexOf(name) !== -1; });
        });
        if (!target) return null;
        target.querySelector('[data-action="apply-strategy"]').click();
        return target.getAttribute('data-strategy-card');
      })()`);
      if (!clickedId) {
        await h.clickAction('page-next');
        await h.wait('document.querySelectorAll(".strategy-card").length === 4', 3000, 'page 2 for apply');
      }
    }
    assert.ok(clickedId, 'phải tìm thấy chiến lược TP2+DS1+XS1+VL1');
    await h.wait('ScheduleApp.app.state.registrations["sub-tp"] === "cls-tp-02" && ScheduleApp.app.state.registrations["sub-ds"] === "cls-ds-01"', 4000, 'strategy applied');
    const s = await state();
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-02',
      'sub-ds': 'cls-ds-01',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    assert.strictEqual(await h.eval('document.querySelectorAll(".strategy-card").length > 0'), true);
    assert.strictEqual(await h.eval('document.querySelectorAll(".strategy-card--applied").length'), 1);
    assert.ok((await bodyText()).includes('Đang áp dụng'));
    await h.screenshot('10-strategies-applied.png');
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 6. Tab 4 — thời khóa biểu                                           */
  /* ================================================================== */
  console.log('\n[6] Tab Thời khóa biểu');
  await h.click('.tab-btn', 'Thời khóa biểu');
  await h.wait('Boolean(document.querySelector(".tt-grid"))', 5000, 'timetable');
  await check('Lưới 7 ngày × 10 tiết, chế độ tuần, chọn ngày 21/12/2026', async () => {
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-day-head").length'), 7);
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-period-label").length'), 10);
    await h.setValue('[data-tt-date]', '2026-12-21', 'change');
    await h.wait('document.querySelector(".tt-week-label") && document.querySelector(".tt-week-label").innerText.indexOf("21/12/2026") !== -1', 3000, 'week label 21/12');
    assert.strictEqual(await h.eval('document.querySelector(".tt-week-label").innerText'), 'Tuần 21/12/2026 – 27/12/2026');
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-block").length'), 6);
    assert.strictEqual(await h.eval('document.querySelector(".tt-view-btn.is-active").innerText.trim()'), 'Theo tuần');
    assert.ok((await bodyText()).includes('Lý thuyết'));
    assert.ok((await bodyText()).includes('Thực hành'));
  });
  await check('Khối học phần có màu xanh LT / đỏ TH, phủ đúng khoảng tiết', async () => {
    const style = await h.eval(`(function(){
      var lt = document.querySelector('.tt-block--theory');
      var th = document.querySelector('.tt-block--practice');
      var slot = document.querySelector('.tt-day-col[data-weekday="2"] .tt-slot');
      var block = slot ? slot.querySelector('.tt-block') : null;
      return {
        ltBg: lt ? getComputedStyle(lt).backgroundColor : null,
        ltColor: lt ? getComputedStyle(lt).color : null,
        ltBorder: lt ? getComputedStyle(lt).borderLeftColor : null,
        thBg: th ? getComputedStyle(th).backgroundColor : null,
        thColor: th ? getComputedStyle(th).color : null,
        thBorder: th ? getComputedStyle(th).borderLeftColor : null,
        slotHeight: slot ? slot.getBoundingClientRect().height : 0,
        blockHeight: block ? block.getBoundingClientRect().height : 0
      };
    })()`);
    assert.strictEqual(style.ltBg, 'rgb(219, 234, 254)');
    assert.strictEqual(style.ltColor, 'rgb(30, 58, 138)');
    assert.strictEqual(style.ltBorder, 'rgb(37, 99, 235)');
    assert.strictEqual(style.thBg, 'rgb(254, 226, 226)');
    assert.strictEqual(style.thColor, 'rgb(127, 29, 29)');
    assert.strictEqual(style.thBorder, 'rgb(220, 38, 38)');
    // DS1 LT (Thứ 3, tiết 1–4): slot 4*64-6 = 250; block phải phủ gần hết slot.
    assert.ok(Math.abs(style.slotHeight - 250) <= 2, 'slot height=' + style.slotHeight);
    assert.ok(Math.abs(style.blockHeight - style.slotHeight) <= 2, 'block phải phủ slot: ' + style.blockHeight + ' vs ' + style.slotHeight);
    const title = await h.eval('document.querySelector(".tt-block").getAttribute("title")');
    assert.ok(title && title.includes('Thứ') && title.includes('tiết'), 'block phải có title hover đầy đủ: ' + title);
  });
  await check('Tuần trước / Tuần sau / Tuần hiện tại hoạt động', async () => {
    await h.clickAction('tt-next');
    await h.wait('document.querySelector(".tt-week-label").innerText.indexOf("28/12/2026") !== -1', 3000, 'next week');
    assert.strictEqual(await h.eval('document.querySelector(".tt-week-label").innerText'), 'Tuần 28/12/2026 – 03/01/2027');
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-block").length'), 7);
    await h.clickAction('tt-prev');
    await h.wait('document.querySelector(".tt-week-label").innerText.indexOf("21/12/2026") !== -1', 3000, 'prev week');
    await h.clickAction('tt-current');
    await h.wait('document.querySelector(".tt-week-label").innerText.indexOf("21/12/2026") !== -1', 3000, 'current week (2026-12-22)');
    assert.strictEqual(await h.eval('document.querySelector(".tt-week-label").innerText'), 'Tuần 21/12/2026 – 27/12/2026');
  });
  await check('Click khối mở popup chi tiết đầy đủ', async () => {
    const clicked = await h.eval(`(function(){
      var block = Array.from(document.querySelectorAll('.tt-block')).find(function(b){ return b.innerText.indexOf('DA24TTA-DS1') !== -1; });
      if (!block) return false;
      block.click();
      return true;
    })()`);
    assert.strictEqual(clicked, true);
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'detail modal');
    const mt = await modalText();
    assert.ok(mt.includes('Chi tiết buổi học'));
    assert.ok(mt.includes('Đại số tuyến tính'));
    assert.ok(mt.includes('DA24TTA-DS1'));
    assert.ok(mt.includes('Lê Minh C'));
    assert.ok(mt.includes('Nhóm học') && mt.includes('01'));
    assert.ok(mt.includes('Thứ 3'));
    assert.ok(mt.includes('Sáng'));
    assert.ok(mt.includes('Tiết 1–4'));
    assert.ok(mt.includes('22/12/2026 – 22/02/2027'));
    assert.ok(mt.includes('Ngày học trong tuần'));
    await h.clickModalButton('Đóng');
    await noModal();
  });
  await check('Tổng quan toàn kỳ: 10 timeline, xếp chồng TP2 + XS1 cùng Thứ 3 tiết 6–9', async () => {
    await h.click('.tt-view-btn', 'Tổng quan toàn kỳ');
    await h.wait('!document.querySelector(".tt-week-nav")', 3000, 'overview mode');
    assert.strictEqual(await h.eval('document.querySelector(".tt-view-btn.is-active").innerText.trim()'), 'Tổng quan toàn kỳ');
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-block").length'), 10);
    const stacked = await h.eval(`(function(){
      var slots = Array.from(document.querySelectorAll('.tt-day-col[data-weekday="2"] .tt-slot'));
      var info = slots.map(function(s){
        var blocks = Array.from(s.querySelectorAll('.tt-block'));
        return { count: blocks.length, text: s.innerText, top: blocks[0] ? blocks[0].offsetTop : -1, top2: blocks[1] ? blocks[1].offsetTop : -1, height: s.getBoundingClientRect().height };
      });
      return info;
    })()`);
    const pairSlot = stacked.find((s) => s.count === 2 && s.text.includes('DA24TTA-TP2') && s.text.includes('DA24TTA-XS1'));
    assert.ok(pairSlot, 'phải có slot xếp chồng TP2 + XS1: ' + JSON.stringify(stacked));
    assert.ok(Math.abs(pairSlot.height - 250) <= 2, 'slot Thứ 3 tiết 6–9 cao 250px');
    assert.ok(pairSlot.top2 > pairSlot.top, '2 block phải xếp dọc, không đè nhau');
    await h.screenshot('11-timetable-overview.png');
  });
  await check('In: nút gọi window.print(); @media print ẩn chrome, chỉ còn TKB', async () => {
    await h.eval('window.__printCalled = 0; window.print = function(){ window.__printCalled += 1; };');
    await h.clickAction('tt-print');
    assert.strictEqual(await h.eval('window.__printCalled'), 1);
    await h.cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    await new Promise((r) => setTimeout(r, 250));
    const printStyles = await h.eval(`(function(){
      function d(sel, prop){ var el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : 'missing'; }
      return {
        header: d('.app-header', 'display'),
        nav: d('.tab-nav', 'display'),
        toolbar: d('.tt-toolbar', 'display'),
        legend: d('.tt-legend', 'display'),
        timetable: d('#tab-timetable', 'display'),
        printHeading: d('.tt-print-heading', 'display')
      };
    })()`);
    assert.strictEqual(printStyles.header, 'none');
    assert.strictEqual(printStyles.nav, 'none');
    assert.strictEqual(printStyles.toolbar, 'none');
    assert.strictEqual(printStyles.legend, 'none');
    assert.strictEqual(printStyles.timetable, 'block');
    assert.strictEqual(printStyles.printHeading, 'block');
    await h.screenshot('12-print-preview.png');
    await h.cdp.send('Emulation.setEmulatedMedia', { media: '' });
    await new Promise((r) => setTimeout(r, 200));
  });
  await check('Quay lại chế độ tuần; chụp TKB tuần', async () => {
    await h.click('.tt-view-btn', 'Theo tuần');
    await h.wait('Boolean(document.querySelector(".tt-week-nav"))', 3000, 'week mode again');
    assert.strictEqual(await h.eval('document.querySelectorAll(".tt-block").length'), 6);
    await h.screenshot('13-timetable-week.png');
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 7. Tab 1 — CRUD môn/lớp, validation, tự trùng, XSS                  */
  /* ================================================================== */
  console.log('\n[7] Tab Nhập môn & lớp — CRUD, kiểm tra dữ liệu, XSS');
  await h.click('.tab-btn', 'Nhập môn & lớp');
  await h.wait('document.querySelectorAll(".subject-card").length === 4', 4000, 'manage tab');

  async function subjectIdByName(name) {
    return h.eval(`(function(){ var s = ScheduleApp.app.state.subjects.find(function(x){ return x.name === ${JSON.stringify(name)}; }); return s ? s.id : null; })()`);
  }
  async function clickSubjectAction(subjectId, action) {
    const ok = await h.eval(`(function(){
      var card = Array.from(document.querySelectorAll('[data-subject-card]')).find(function(c){ return c.getAttribute('data-subject-id') === ${JSON.stringify(subjectId)}; });
      if (!card) return false;
      var btn = card.querySelector('[data-action="${action}"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!ok) throw new Error('Không click được ' + action + ' cho môn ' + subjectId);
    await new Promise((r) => setTimeout(r, 180));
  }
  async function clickClassAction(classId, action) {
    const ok = await h.eval(`(function(){
      var row = Array.from(document.querySelectorAll('[data-class-row]')).find(function(c){ return c.getAttribute('data-class-id') === ${JSON.stringify(classId)}; });
      if (!row) return false;
      var btn = row.querySelector('[data-action="${action}"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    if (!ok) throw new Error('Không click được ' + action + ' cho lớp ' + classId);
    await new Promise((r) => setTimeout(r, 180));
  }
  async function rowValue(panel, field) {
    return h.eval(`(function(){ var el = document.querySelector('[data-timeline-panel="${panel}"] [data-tl="${field}"]'); return el ? el.value : null; })()`);
  }
  async function clickSubmit(selector) {
    return clickSelector(selector);
  }

  await check('Thêm môn học có ký tự HTML: render an toàn, không XSS', async () => {
    const xssName = 'Môn <img src=x onerror="window.__xss=1"> & "test"';
    const xssCode = '<b>XSS</b>';
    await h.clickAction('add-subject');
    await h.wait('Boolean(document.querySelector("[data-subject-form]"))', 3000, 'subject form');
    await h.setValue('[data-subject-field="name"]', xssName);
    await h.setValue('[data-subject-field="code"]', xssCode);
    await clickSubmit('[data-subject-form] button[type="submit"]');
    await h.wait('ScheduleApp.app.state.subjects.length === 5', 3000, 'xss subject saved');
    const s = await state();
    const created = s.subjects.find((x) => x.name === xssName);
    assert.ok(created, 'subject phải được lưu nguyên chuỗi');
    assert.strictEqual(created.code, xssCode);
    assert.strictEqual(await h.eval('window.__xss'), undefined);
    assert.strictEqual(await h.eval('document.querySelectorAll("#tab-manage img").length'), 0);
    const titleText = await h.eval(`(function(){ var card = Array.from(document.querySelectorAll('[data-subject-card]')).find(function(c){ return c.getAttribute('data-subject-id') === ${JSON.stringify(created.id)}; }); return card ? card.querySelector('.subject-card__title').textContent : null; })()`);
    assert.strictEqual(titleText, xssName);
    assert.strictEqual(await h.eval('document.querySelector("[data-subject-form]") === null'), true);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Chặn tên môn trùng sau trim/lowercase; Hủy form không lưu', async () => {
    await h.clickAction('add-subject');
    await h.wait('Boolean(document.querySelector("[data-subject-form]"))', 3000, 'subject form dup');
    await h.setValue('[data-subject-field="name"]', '  tích phân a1  ');
    await clickSubmit('[data-subject-form] button[type="submit"]');
    await h.wait('Boolean(document.querySelector("[data-subject-form] .form-errors"))', 3000, 'duplicate error');
    const text = await h.eval('document.querySelector("[data-subject-form]").innerText');
    assert.ok(text.includes('Tên môn học đã tồn tại (không phân biệt hoa/thường).'));
    assert.strictEqual((await state()).subjects.length, 5);
    await h.clickIn('[data-subject-form]', '[data-action="cancel-subject-editor"]');
    await h.wait('!document.querySelector("[data-subject-form]")', 3000, 'subject form closed');
    assert.strictEqual((await state()).subjects.length, 5);
  });

  await check('Thêm + sửa môn "Môn kiểm thử"', async () => {
    await h.clickAction('add-subject');
    await h.wait('Boolean(document.querySelector("[data-subject-form]"))', 3000, 'subject form new');
    await h.setValue('[data-subject-field="name"]', 'Môn kiểm thử');
    await h.setValue('[data-subject-field="code"]', 'TEST101');
    await clickSubmit('[data-subject-form] button[type="submit"]');
    await h.wait('ScheduleApp.app.state.subjects.length === 6', 3000, 'test subject saved');
    const id = await subjectIdByName('Môn kiểm thử');
    assert.ok(id);
    await clickSubjectAction(id, 'edit-subject');
    await h.wait('Boolean(document.querySelector("[data-subject-form]"))', 3000, 'edit subject form');
    assert.strictEqual(await h.eval('document.querySelector(\'[data-subject-field="name"]\').value'), 'Môn kiểm thử');
    await h.setValue('[data-subject-field="name"]', 'Môn kiểm thử (đã sửa)');
    await clickSubmit('[data-subject-form] button[type="submit"]');
    await h.wait('ScheduleApp.app.state.subjects.some(function(x){ return x.name === "Môn kiểm thử (đã sửa)"; })', 3000, 'subject updated');
    assert.strictEqual(await h.eval('document.querySelectorAll(".subject-card").length'), 6);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Form lớp: 2 panel LT/TH, nút + thêm dòng, mặc định tiết theo buổi, xóa dòng', async () => {
    const testSubjectId = await subjectIdByName('Môn kiểm thử (đã sửa)');
    await clickSubjectAction(testSubjectId, 'add-class');
    await h.wait('Boolean(document.querySelector(".class-editor"))', 3000, 'class editor');
    assert.strictEqual(await h.eval('document.querySelectorAll(".timeline-panel").length'), 2);
    assert.ok((await h.eval('document.querySelector(".timeline-panel--theory").innerText')).includes('Lý thuyết'));
    assert.ok((await h.eval('document.querySelector(".timeline-panel--practice").innerText')).includes('Thực hành'));
    assert.strictEqual(await h.eval('document.querySelectorAll(".timeline-panel--theory .timeline-add-btn").length'), 1);
    assert.strictEqual(await h.eval('document.querySelectorAll(".timeline-panel--practice .timeline-add-btn").length'), 1);

    // Thêm dòng LT — mặc định Thứ 2, sáng, tiết 1–4.
    await h.click('[data-add-timeline="theory"]');
    await h.wait('document.querySelectorAll("[data-timeline-panel=\'theory\'] [data-timeline-row]").length === 1', 3000, 'theory row');
    assert.strictEqual(await rowValue('theory', 'weekday'), '1');
    assert.strictEqual(await rowValue('theory', 'session'), 'morning');
    assert.strictEqual(await rowValue('theory', 'periodStart'), '1');
    assert.strictEqual(await rowValue('theory', 'periodEnd'), '4');

    // Đổi buổi LT sang chiều → tự full 6–9; đổi lại sáng → 1–4.
    await h.setSelect('[data-timeline-panel="theory"] [data-tl="session"]', 'afternoon');
    await h.wait('document.querySelector(\'[data-timeline-panel="theory"] [data-tl="periodStart"]\').value === "6"', 3000, 'theory afternoon default');
    assert.strictEqual(await rowValue('theory', 'periodEnd'), '9');
    await h.setSelect('[data-timeline-panel="theory"] [data-tl="session"]', 'morning');
    await h.wait('document.querySelector(\'[data-timeline-panel="theory"] [data-tl="periodStart"]\').value === "1"', 3000, 'theory morning default');
    assert.strictEqual(await rowValue('theory', 'periodEnd'), '4');

    // Thêm dòng LT thứ 2 rồi xóa để kiểm tra nút xóa; dữ liệu đã nhập phải được giữ.
    await h.setValue('[data-class-field="lecturer"]', 'GV Kiểm Thử');
    await h.setValue('[data-class-field="group"]', 'N1');
    await h.setValue('[data-class-field="className"]', 'TEST-CLS1');
    await h.click('[data-add-timeline="theory"]');
    await h.wait('document.querySelectorAll("[data-timeline-panel=\'theory\'] [data-timeline-row]").length === 2', 3000, 'second theory row');
    assert.strictEqual(await h.eval('document.querySelector(\'[data-class-field="lecturer"]\').value'), 'GV Kiểm Thử');
    await h.eval('(function(){ var btns = document.querySelectorAll("[data-timeline-panel=\'theory\'] [data-remove-timeline]"); btns[btns.length - 1].click(); })()');
    await h.wait('document.querySelectorAll("[data-timeline-panel=\'theory\'] [data-timeline-row]").length === 1', 3000, 'theory row removed');
    assert.strictEqual(await h.eval('document.querySelector(\'[data-class-field="lecturer"]\').value'), 'GV Kiểm Thử');

    // Thêm dòng TH — mặc định sáng 1–5; đổi chiều → 6–10.
    await h.click('[data-add-timeline="practice"]');
    await h.wait('document.querySelectorAll("[data-timeline-panel=\'practice\'] [data-timeline-row]").length === 1', 3000, 'practice row');
    assert.strictEqual(await rowValue('practice', 'session'), 'morning');
    assert.strictEqual(await rowValue('practice', 'periodStart'), '1');
    assert.strictEqual(await rowValue('practice', 'periodEnd'), '5');
    await h.setSelect('[data-timeline-panel="practice"] [data-tl="session"]', 'afternoon');
    await h.wait('document.querySelector(\'[data-timeline-panel="practice"] [data-tl="periodStart"]\').value === "6"', 3000, 'practice afternoon default');
    assert.strictEqual(await rowValue('practice', 'periodEnd'), '10');
  });

  await check('Ngày ngược bị chặn, báo lỗi rõ, không lưu; sửa lại thì lưu thành công', async () => {
    // Dữ liệu LT: 2027-03-01 → 2027-02-01 (ngược), Thứ 2, sáng 1–4.
    await h.setValue('[data-timeline-panel="theory"] [data-tl="startDate"]', '2027-03-01');
    await h.setValue('[data-timeline-panel="theory"] [data-tl="endDate"]', '2027-02-01');
    // Dữ liệu TH: Thứ 4, chiều 6–8, 2027-03-03 → 2027-03-26.
    await h.setValue('[data-timeline-panel="practice"] [data-tl="weekday"]', '3');
    await h.setValue('[data-timeline-panel="practice"] [data-tl="periodEnd"]', '8');
    await h.setValue('[data-timeline-panel="practice"] [data-tl="startDate"]', '2027-03-03');
    await h.setValue('[data-timeline-panel="practice"] [data-tl="endDate"]', '2027-03-26');
    await clickSubmit('.class-editor button[type="submit"]');
    await h.wait('Boolean(document.querySelector(".class-editor .form-errors"))', 3000, 'validation errors');
    const errorText = await h.eval('document.querySelector(".class-editor").innerText');
    assert.ok(errorText.includes('Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.'));
    assert.ok((await h.eval('document.querySelectorAll(".timeline-row__errors").length')) >= 1);
    assert.strictEqual((await state()).classes.length, 9, 'không được lưu lớp lỗi');
    assert.strictEqual(await h.eval('Boolean(document.querySelector(".class-editor"))'), true);
    assert.strictEqual(await h.eval('document.querySelector(\'[data-timeline-panel="practice"] [data-tl="periodEnd"]\').value'), '8');
    await h.screenshot('14-manage-validation.png');

    // Sửa ngày LT hợp lệ rồi lưu.
    await h.setValue('[data-timeline-panel="theory"] [data-tl="endDate"]', '2027-03-26');
    await clickSubmit('.class-editor button[type="submit"]');
    await h.wait('ScheduleApp.app.state.classes.length === 10', 4000, 'class saved');
    assert.strictEqual(await h.eval('Boolean(document.querySelector(".class-editor"))'), false);
    const s = await state();
    const newClass = s.classes.find((c) => c.className === 'TEST-CLS1');
    assert.ok(newClass, 'phải có lớp TEST-CLS1');
    assert.strictEqual(newClass.subjectId, await subjectIdByName('Môn kiểm thử (đã sửa)'));
    assert.strictEqual(newClass.lecturer, 'GV Kiểm Thử');
    assert.strictEqual(newClass.group, 'N1');
    assert.strictEqual(newClass.labGroup, '');
    assert.strictEqual(newClass.theoryTimelines.length, 1);
    assert.strictEqual(newClass.theoryTimelines[0].weekday, 1);
    assert.strictEqual(newClass.theoryTimelines[0].session, 'morning');
    assert.strictEqual(newClass.theoryTimelines[0].periodStart, 1);
    assert.strictEqual(newClass.theoryTimelines[0].periodEnd, 4);
    assert.strictEqual(newClass.theoryTimelines[0].startDate, '2027-03-01');
    assert.strictEqual(newClass.theoryTimelines[0].endDate, '2027-03-26');
    assert.strictEqual(newClass.practiceTimelines.length, 1);
    assert.strictEqual(newClass.practiceTimelines[0].weekday, 3);
    assert.strictEqual(newClass.practiceTimelines[0].session, 'afternoon');
    assert.strictEqual(newClass.practiceTimelines[0].periodStart, 6);
    assert.strictEqual(newClass.practiceTimelines[0].periodEnd, 8);
    assert.ok((await h.eval('document.querySelector("[data-class-row][data-class-id=\'' + newClass.id + '\']").innerText')).includes('TEST-CLS1'));
    await h.screenshot('15-manage-class-added.png');
    assert.deepStrictEqual(h.errors, []);
  });

  let testClassId = null;
  await check('Tự trùng nội bộ: cảnh báo trước khi lưu; Hủy giữ form, xác nhận "Vẫn lưu" mới lưu', async () => {
    const s0 = await state();
    const cls = s0.classes.find((c) => c.className === 'TEST-CLS1');
    testClassId = cls.id;
    await clickClassAction(testClassId, 'edit-class');
    await h.wait('Boolean(document.querySelector(".class-editor"))', 3000, 'edit class');
    // Thêm LT trùng đúng Thứ 4 chiều 6–8 với TH đang có.
    await h.click('[data-add-timeline="theory"]');
    await h.wait('document.querySelectorAll("[data-timeline-panel=\'theory\'] [data-timeline-row]").length === 2', 3000, 'overlap row added');
    await h.setSelect('[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="session"]', 'afternoon');
    await h.wait('document.querySelector("[data-timeline-panel=\'theory\'] [data-timeline-row]:last-child [data-tl=\'periodStart\']").value === "6"', 3000, 'overlap session');
    await h.setValue('[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="periodEnd"]', '8');
    await h.setValue('[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="weekday"]', '3');
    await h.setValue('[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="startDate"]', '2027-03-03');
    await h.setValue('[data-timeline-panel="theory"] [data-timeline-row]:last-child [data-tl="endDate"]', '2027-03-26');
    await clickSubmit('.class-editor button[type="submit"]');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'self-overlap confirm');
    const mt = await modalText();
    assert.ok(mt.includes('Cảnh báo tự trùng lịch trong lớp học'));
    assert.ok(mt.includes('Lý thuyết') && mt.includes('Thực hành'));
    assert.ok(mt.includes('Vẫn lưu') && mt.includes('Quay lại sửa'));
    assert.ok(mt.includes('Thứ 4'));
    assert.ok(mt.includes('24/02/2027') || mt.includes('03/03/2027'), 'có ngày trùng cụ thể: ' + mt.slice(0, 500));
    await h.screenshot('16-self-overlap-confirm.png');
    await h.clickModalButton('Quay lại sửa');
    await noModal();
    assert.strictEqual(await h.eval('Boolean(document.querySelector(".class-editor"))'), true);
    assert.ok((await h.eval('document.querySelector(".class-editor").innerText')).includes('Lớp chưa được lưu vì có khoảng lịch tự trùng'));
    let s = await state();
    assert.strictEqual(s.classes.find((c) => c.id === testClassId).theoryTimelines.length, 1, 'chưa lưu khi hủy');
    await clickSubmit('.class-editor button[type="submit"]');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'self-overlap confirm again');
    await h.clickModalButton('Vẫn lưu');
    await h.wait('ScheduleApp.app.state.classes.find(function(c){ return c.id === ' + JSON.stringify(testClassId) + '; }).theoryTimelines.length === 2', 4000, 'self-overlap saved');
    s = await state();
    const saved = s.classes.find((c) => c.id === testClassId);
    assert.strictEqual(saved.theoryTimelines.length, 2);
    assert.strictEqual(saved.practiceTimelines.length, 1);
    assert.strictEqual(await h.eval('Boolean(document.querySelector(".class-editor"))'), false);
    assert.strictEqual(s.classes.length, 10);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Nhân bản lớp (id/timeline mới) rồi xóa bản sao', async () => {
    await clickClassAction(testClassId, 'duplicate-class');
    await h.wait('Boolean(document.querySelector(".class-editor"))', 3000, 'duplicate editor');
    const dupName = await h.eval('document.querySelector(\'[data-class-field="className"]\').value');
    assert.ok(dupName.endsWith(' (bản sao)'));
    await clickSubmit('.class-editor button[type="submit"]');
    // Bản sao giữ nguyên cặp timeline tự trùng của lớp gốc → phải xác nhận cảnh báo.
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'duplicate self-overlap confirm');
    assert.ok((await modalText()).includes('Cảnh báo tự trùng lịch trong lớp học'));
    await h.clickModalButton('Vẫn lưu');
    await h.wait('ScheduleApp.app.state.classes.length === 11', 4000, 'duplicate saved');
    const s = await state();
    const original = s.classes.find((c) => c.id === testClassId);
    const duplicate = s.classes.find((c) => c.className === dupName);
    assert.ok(duplicate);
    assert.notStrictEqual(duplicate.id, testClassId);
    assert.strictEqual(duplicate.theoryTimelines.length, 2);
    assert.notStrictEqual(duplicate.theoryTimelines[0].id, original.theoryTimelines[0].id);
    await clickClassAction(duplicate.id, 'delete-class');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'delete class confirm');
    assert.ok((await modalText()).includes('Xóa lớp học?'));
    await h.clickModalButton('Xóa lớp học');
    await h.wait('ScheduleApp.app.state.classes.length === 10', 4000, 'duplicate deleted');
    assert.strictEqual(await h.eval('Boolean(document.querySelector(".class-editor"))'), false);
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Xóa môn kiểm thử (cascade lớp) và xóa môn XSS; dữ liệu gốc còn nguyên', async () => {
    const testSubjectId = await subjectIdByName('Môn kiểm thử (đã sửa)');
    await clickSubjectAction(testSubjectId, 'delete-subject');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'delete subject confirm');
    const mt = await modalText();
    assert.ok(mt.includes('Xóa môn học?'));
    assert.ok(mt.includes('Môn kiểm thử (đã sửa)'));
    await h.clickModalButton('Xóa môn học');
    await h.wait('ScheduleApp.app.state.subjects.length === 5 && ScheduleApp.app.state.classes.length === 9', 4000, 'test subject deleted');
    const xssId = await subjectIdByName('Môn <img src=x onerror="window.__xss=1"> & "test"');
    await clickSubjectAction(xssId, 'delete-subject');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'delete xss subject confirm');
    await h.clickModalButton('Xóa môn học');
    await h.wait('ScheduleApp.app.state.subjects.length === 4', 4000, 'xss subject deleted');
    const s = await state();
    assert.strictEqual(s.classes.length, 9);
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-02',
      'sub-ds': 'cls-ds-01',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    assert.strictEqual(await h.eval('window.__xss'), undefined);
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 8. Xuất / Xóa hết / Nhập JSON                                       */
  /* ================================================================== */
  console.log('\n[8] Xuất / Nhập JSON & Xóa hết');
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkhp-downloads-'));
  await h.enableDownloads(downloadDir);
  let exportedPath = null;
  let exportedName = null;

  await check('Xuất JSON tải tệp đúng dữ liệu hiện tại', async () => {
    const today = await h.eval('ScheduleApp.utils.todayDateString()');
    exportedName = 'dang-ky-hoc-phan-' + today + '.json';
    await h.clickAction('export-json');
    const deadline = Date.now() + 6000;
    let files = [];
    while (Date.now() < deadline) {
      files = fs.readdirSync(downloadDir).filter((f) => f.endsWith('.json'));
      if (files.length > 0) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(files.length > 0, 'phải tải được tệp JSON; thư mục: ' + JSON.stringify(fs.readdirSync(downloadDir)) + '; toast: ' + (await h.eval('document.querySelector("#toast-region").innerText')));
    const match = files.find((f) => f === exportedName) || files[0];
    exportedPath = path.join(downloadDir, match);
    await new Promise((r) => setTimeout(r, 250));
    const env = JSON.parse(fs.readFileSync(exportedPath, 'utf8'));
    assert.strictEqual(env.app, 'dkhp-schedule');
    assert.strictEqual(env.schemaVersion, 1);
    assert.strictEqual(env.subjects.length, 4);
    assert.strictEqual(env.classes.length, 9);
    assert.deepStrictEqual(env.registrations, {
      'sub-tp': 'cls-tp-02',
      'sub-ds': 'cls-ds-01',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
  });

  await check('Xóa hết: xác nhận, về trạng thái rỗng, lưu localStorage rỗng', async () => {
    await h.clickAction('clear-all');
    await h.wait('Boolean(document.querySelector(".modal"))', 3000, 'clear confirm');
    assert.ok((await modalText()).includes('Xóa toàn bộ dữ liệu?'));
    await h.clickModalButton('Xóa hết');
    await h.wait('ScheduleApp.app.state.subjects.length === 0 && ScheduleApp.app.state.classes.length === 0', 4000, 'cleared');
    assert.strictEqual(await h.eval('Object.keys(ScheduleApp.app.state.registrations).length'), 0);
    assert.ok((await bodyText()).includes('Chưa có môn học nào'));
    const env = JSON.parse(await h.eval('localStorage.getItem("dkhp.scheduleApp.v1")'));
    assert.strictEqual(env.subjects.length, 0);
    assert.strictEqual(env.classes.length, 0);
    assert.deepStrictEqual(env.registrations, {});
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Nhập JSON hợp lệ: xác nhận thay thế, khôi phục đủ 4 môn/9 lớp/4 đăng ký', async () => {
    await h.setFileInput('[data-import-input]', exportedPath);
    await h.wait('Boolean(document.querySelector(".modal"))', 4000, 'import confirm');
    const mt = await modalText();
    assert.ok(mt.includes('Nhập dữ liệu từ tệp JSON?'));
    assert.ok(mt.includes('4 môn, 9 lớp, 4 môn đã đăng ký'));
    await h.clickModalButton('Nhập và thay thế');
    await h.wait('ScheduleApp.app.state.subjects.length === 4 && ScheduleApp.app.state.classes.length === 9', 5000, 'imported');
    const s = await state();
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-02',
      'sub-ds': 'cls-ds-01',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    assert.ok((await h.eval('document.querySelector("#header-summary").innerText')).includes('Đã ĐK 4 môn'));
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Nhập JSON hỏng: báo lỗi chi tiết, không thay đổi dữ liệu', async () => {
    const bad = {
      schemaVersion: 1,
      subjects: [
        { id: 's1', name: 'Môn A' },
        { id: 's2', name: '  môn a  ' }
      ],
      classes: [
        {
          id: 'c1', subjectId: 's1', lecturer: 'GV', group: '01', className: 'C1',
          theoryTimelines: [{
            id: 't1', stage: 'theory', startDate: '2027-02-01', endDate: '2027-01-01',
            weekday: 2, session: 'morning', periodStart: 1, periodEnd: 5
          }],
          practiceTimelines: []
        }
      ],
      registrations: { s1: 'c1' }
    };
    const badPath = path.join(downloadDir, 'bad-import.json');
    fs.writeFileSync(badPath, JSON.stringify(bad, null, 2), 'utf8');
    await h.setFileInput('[data-import-input]', badPath);
    await h.wait('document.querySelector(".modal__title") && document.querySelector(".modal__title").textContent.indexOf("Không thể nhập") !== -1', 4000, 'import error modal');
    const mt = await modalText();
    assert.ok(mt.includes('Tệp JSON không hợp lệ'));
    assert.ok(mt.includes('tên môn học') && mt.includes('bị trùng'));
    assert.ok(mt.includes('Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.'));
    assert.ok(mt.includes('Lý thuyết buổi sáng chỉ cho phép tiết 1–4.'));
    assert.strictEqual(await h.eval('ScheduleApp.app.state.subjects.length'), 4, 'dữ liệu cũ phải còn nguyên');
    await h.clickModalButton('Đã hiểu');
    await noModal();
    assert.deepStrictEqual(h.errors, []);
  });

  await check('Reload sau nhập: dữ liệu nhập được giữ trong localStorage', async () => {
    await h.reload();
    const s = await state();
    assert.strictEqual(s.subjects.length, 4);
    assert.strictEqual(s.classes.length, 9);
    assert.deepStrictEqual(s.registrations, {
      'sub-tp': 'cls-tp-02',
      'sub-ds': 'cls-ds-01',
      'sub-xs': 'cls-xs-01',
      'sub-vl': 'cls-vl-01'
    });
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 9. UI cảnh báo truncated khi > maxResults                           */
  /* ================================================================== */
  console.log('\n[9] UI cảnh báo giới hạn 200 chiến lược');
  await check('Dữ liệu lớn (6 môn × 4 lớp): cảnh báo maxResults, 200 chiến lược, 40 trang', async () => {
    const replaced = await h.eval(`(function(){
      var subjects = [], classes = [];
      for (var i = 0; i < 6; i++) {
        var sid = 'syn-s' + i;
        subjects.push({ id: sid, code: 'SYN' + i, name: 'Môn tổng hợp ' + i });
        for (var k = 0; k < 4; k++) {
          classes.push({
            id: 'syn-c-' + i + '-' + k, subjectId: sid, lecturer: 'GV ' + i + ' ' + k,
            group: '0' + (k + 1), labGroup: '', className: 'SYN-' + i + '-' + k,
            theoryTimelines: [{
              id: 'syn-t-' + i + '-' + k, stage: 'theory', startDate: '2027-01-04', endDate: '2027-06-27',
              weekday: i + 1, session: 'morning', periodStart: 1, periodEnd: 4
            }],
            practiceTimelines: []
          });
        }
      }
      return ScheduleApp.app.replaceData({ subjects: subjects, classes: classes, registrations: {} });
    })()`);
    assert.strictEqual(replaced.ok, true);
    await h.wait('ScheduleApp.app.state.subjects.length === 6', 4000, 'synthetic data');
    await h.click('.tab-btn', 'Chiến lược không trùng lịch');
    await h.wait('document.querySelectorAll("[data-strategy-subject]").length === 6', 4000, 'synthetic strategy tab');
    assert.strictEqual(await h.eval('document.querySelectorAll("[data-strategy-subject]:checked").length'), 6);
    await h.clickAction('run-solver');
    await h.wait('document.querySelectorAll(".strategy-card").length === 5', 6000, 'truncated solver');
    const text = await bodyText();
    assert.ok(text.includes('Tìm thấy 200 chiến lược'));
    assert.ok(text.includes('Đã đạt giới hạn 200 chiến lược'));
    assert.ok(text.includes('Trang 1 / 40'));
    assert.ok((await h.eval('document.querySelector(".results-warning").innerText')).includes('200 chiến lược'));
    await h.screenshot('17-truncated-warning.png');
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 10. localStorage hỏng khi khởi động                                 */
  /* ================================================================== */
  console.log('\n[10] localStorage hỏng khi khởi động');
  await check('Dữ liệu localStorage hỏng: cảnh báo rõ, không tự xóa, chạy với state rỗng', async () => {
    await h.eval('localStorage.setItem("dkhp.scheduleApp.v1", "{broken-json")');
    await h.reload();
    await h.wait('Boolean(document.querySelector(".modal"))', 5000, 'load error modal');
    const mt = await modalText();
    assert.ok(mt.includes('Không đọc được dữ liệu đã lưu'));
    assert.ok(mt.includes('JSON'));
    assert.ok(mt.includes('Dữ liệu cũ chưa bị xóa'));
    const s = await state();
    assert.strictEqual(s.subjects.length, 0);
    assert.strictEqual(s.classes.length, 0);
    assert.strictEqual(await h.eval('localStorage.getItem("dkhp.scheduleApp.v1")'), '{broken-json');
    await h.screenshot('18-load-error.png');
    await h.clickModalButton('Đã hiểu');
    await noModal();
    assert.ok((await bodyText()).includes('Chưa có môn học nào'));
    assert.deepStrictEqual(h.errors, []);
  });

  /* ================================================================== */
  /* 11. Tổng kết                                                        */
  /* ================================================================== */
  console.log('\n== Tổng kết E2E ==');
  console.log('  Passed: ' + summary.passed + ' / ' + (summary.passed + summary.failed.length));
  if (h.errors.length > 0) {
    console.error('  Console errors:');
    h.errors.forEach((e) => console.error('   - ' + e));
  }
  if (h.externalRequests.length > 0) {
    console.error('  External requests: ' + JSON.stringify(h.externalRequests));
  }
  if (summary.failed.length > 0) {
    summary.failed.forEach((f, i) => {
      console.error('\n  [' + (i + 1) + '] FAIL: ' + f.name);
      console.error('      ' + (f.error && f.error.stack ? f.error.stack.split('\n').slice(0, 4).join('\n      ') : f.error));
    });
    console.error('\n  Artifacts: ' + ARTIFACT_DIR);
    process.exitCode = 1;
  } else if (h.errors.length > 0 || h.externalRequests.length > 0) {
    console.error('\n  Artifacts: ' + ARTIFACT_DIR);
    process.exitCode = 1;
  } else {
    console.log('  Tất cả E2E checks PASS. Artifacts: ' + ARTIFACT_DIR);
  }
}

main()
  .catch(async (err) => {
    console.error('\nE2E crashed:', err && err.stack ? err.stack : err);
    if (h.errors.length) console.error('Console errors:', h.errors);
    process.exitCode = 1;
  })
  .finally(async () => {
    await h.stop();
  });
