/* app.js — Shared state, tab routing, modal/toast, persistence coordinator.
 * Owner: Lead. Loaded last. Depends on ScheduleApp.utils, .scheduler, .storage.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;
  var ScheduleApp = root.ScheduleApp = root.ScheduleApp || {};
  var TABS = ['manage', 'register', 'strategies', 'timetable'];
  var DEFAULT_TAB = 'manage';

  var state = {
    subjects: [],
    classes: [],
    registrations: {},
    activeTab: DEFAULT_TAB,
    dataRevision: 0
  };

  var dom = {
    tabButtons: [],
    panels: {},
    headerSummary: null,
    modalRoot: null,
    toastRegion: null
  };
  var initialized = false;
  var activeModal = null;
  var tabNavEl = null;

  function utils() {
    return ScheduleApp.utils || {};
  }
  function esc(value) {
    if (typeof utils().escapeHtml === 'function') return utils().escapeHtml(value);
    return String(value == null ? '' : value);
  }
  function byId(id) {
    return document.getElementById(id);
  }

  /* ------------------------------------------------------------------ */
  /* State helpers                                                       */
  /* ------------------------------------------------------------------ */

  function getState() { return state; }
  function getSubjects() { return state.subjects; }
  function getClasses() { return state.classes; }
  function getRegistrations() { return state.registrations; }
  function getSubjectById(id) {
    for (var i = 0; i < state.subjects.length; i += 1) {
      if (state.subjects[i].id === id) return state.subjects[i];
    }
    return null;
  }
  function getClassById(id) {
    for (var i = 0; i < state.classes.length; i += 1) {
      if (state.classes[i].id === id) return state.classes[i];
    }
    return null;
  }
  /**
   * Resolve one stored registration value into a selection
   * { classSection, practiceGroupId } or null when stale/invalid.
   */
  function resolveRegistrationSelection(subjectId, raw) {
    var classId = '';
    var groupId = null;
    if (typeof raw === 'string') {
      classId = raw;
    } else if (raw && typeof raw === 'object') {
      classId = typeof raw.classId === 'string' ? raw.classId : '';
      if (typeof raw.practiceGroupId === 'string' && raw.practiceGroupId !== '') groupId = raw.practiceGroupId;
    }
    if (!classId) return null;
    var cls = getClassById(classId);
    if (!cls || cls.subjectId !== subjectId) return null;
    var groups = Array.isArray(cls.practiceGroups) ? cls.practiceGroups : [];
    if (groups.length === 0) {
      if (groupId !== null) return null;
    } else if (!groupId || !groups.some(function (g) { return g && g.id === groupId; })) {
      return null;
    }
    return { classSection: cls, practiceGroupId: groupId };
  }

  function getRegisteredSelections() {
    var result = [];
    for (var i = 0; i < state.subjects.length; i += 1) {
      var subject = state.subjects[i];
      var selection = resolveRegistrationSelection(subject.id, state.registrations[subject.id]);
      if (selection) result.push(selection);
    }
    return result;
  }

  function getRegisteredClasses() {
    return getRegisteredSelections().map(function (selection) { return selection.classSection; });
  }

  /* ------------------------------------------------------------------ */
  /* Rendering coordination                                              */
  /* ------------------------------------------------------------------ */

  function renderTab(tabId) {
    var panel = dom.panels[tabId];
    if (!panel) return;
    var ui = ScheduleApp.ui || {};
    var module = ui[tabId];
    if (!module || typeof module.render !== 'function') {
      panel.innerHTML = '<div class="empty-state"><div class="empty-state__title">Tab chưa sẵn sàng</div>' +
        '<div class="empty-state__desc">Không tìm thấy trình hiển thị cho tab này.</div></div>';
      return;
    }
    try {
      module.render(panel, app);
    } catch (err) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[ScheduleApp] Lỗi render tab "' + tabId + '":', err);
      }
      panel.innerHTML = '<div class="notice notice--danger">Đã xảy ra lỗi khi hiển thị tab này. ' +
        'Vui lòng tải lại trang hoặc kiểm tra dữ liệu đã lưu.</div>';
    }
  }

  function renderActiveTab() {
    renderTab(state.activeTab);
  }

  function updateHeader() {
    if (!dom.headerSummary) return;
    while (dom.headerSummary.firstChild) dom.headerSummary.removeChild(dom.headerSummary.firstChild);
    var chips = [
      { text: state.subjects.length + ' môn học', cls: 'summary-chip' },
      { text: state.classes.length + ' lớp mở', cls: 'summary-chip' },
      { text: 'Đã ĐK ' + getRegisteredSelections().length + ' môn', cls: 'summary-chip summary-chip--accent' }
    ];
    for (var i = 0; i < chips.length; i += 1) {
      var span = document.createElement('span');
      span.className = chips[i].cls;
      span.textContent = chips[i].text;
      dom.headerSummary.appendChild(span);
    }
  }

  function syncTabs() {
    for (var i = 0; i < dom.tabButtons.length; i += 1) {
      var btn = dom.tabButtons[i];
      var active = btn.getAttribute('data-tab') === state.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.setAttribute('tabindex', active ? '0' : '-1');
    }
    for (var j = 0; j < TABS.length; j += 1) {
      var id = TABS[j];
      var panel = dom.panels[id];
      if (!panel) continue;
      var isActive = id === state.activeTab;
      panel.classList.toggle('is-active', isActive);
      panel.hidden = !isActive;
    }
  }

  function switchTab(tabId) {
    if (TABS.indexOf(tabId) === -1) return;
    state.activeTab = tabId;
    syncTabs();
    updateHeader();
    renderActiveTab();
  }

  function refresh() {
    updateHeader();
    renderActiveTab();
  }

  function commit(options) {
    var opts = options || {};
    if (opts.dataChanged !== false) state.dataRevision += 1;
    var result = { ok: true, errors: [] };
    var storage = ScheduleApp.storage;
    if (storage && typeof storage.saveState === 'function') {
      try {
        result = storage.saveState({
          subjects: state.subjects,
          classes: state.classes,
          registrations: state.registrations
        }) || { ok: true, errors: [] };
      } catch (err) {
        result = { ok: false, errors: [String(err && err.message ? err.message : err)] };
      }
    }
    if (!result.ok) {
      toast('Không thể lưu dữ liệu vào localStorage. Dữ liệu vẫn được giữ trong phiên làm việc này.', 'error');
    }
    updateHeader();
    renderActiveTab();
    return result;
  }

  function replaceData(data) {
    var storage = ScheduleApp.storage;
    if (!storage || typeof storage.validateState !== 'function') {
      return { ok: false, errors: ['Không thể kiểm tra dữ liệu (storage chưa sẵn sàng).'] };
    }
    var checked;
    try {
      checked = storage.validateState(data);
    } catch (err) {
      return { ok: false, errors: [String(err && err.message ? err.message : err)] };
    }
    if (!checked || !checked.ok || !checked.state) {
      return { ok: false, errors: (checked && checked.errors) || ['Dữ liệu không hợp lệ.'] };
    }
    state.subjects = checked.state.subjects;
    state.classes = checked.state.classes;
    state.registrations = checked.state.registrations;
    var saved = commit({ dataChanged: true });
    return { ok: true, errors: [], saved: saved.ok };
  }

  function applyStrategy(strategy) {
    var picks = null;
    if (Array.isArray(strategy)) picks = strategy;
    else if (strategy && Array.isArray(strategy.picks)) picks = strategy.picks;
    if (!picks || picks.length === 0) {
      return { ok: false, errors: ['Chiến lược không hợp lệ hoặc không có lớp nào.'] };
    }
    var errors = [];
    var newRegs = {};
    var chosen = [];
    for (var i = 0; i < picks.length; i += 1) {
      var pick = picks[i];
      if (!pick || typeof pick.subjectId !== 'string' || typeof pick.classId !== 'string') {
        errors.push('Dữ liệu chiến lược không hợp lệ.');
        continue;
      }
      var subject = getSubjectById(pick.subjectId);
      var cls = getClassById(pick.classId);
      if (!subject) {
        errors.push('Không tìm thấy môn học: ' + pick.subjectId);
        continue;
      }
      if (!cls) {
        errors.push('Không tìm thấy lớp học: ' + pick.classId);
        continue;
      }
      if (cls.subjectId !== pick.subjectId) {
        errors.push('Lớp "' + cls.className + '" không thuộc môn "' + subject.name + '".');
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(newRegs, pick.subjectId)) {
        errors.push('Môn "' + subject.name + '" xuất hiện nhiều hơn một lớp trong chiến lược.');
        continue;
      }
      var groups = Array.isArray(cls.practiceGroups) ? cls.practiceGroups : [];
      var groupId = null;
      if (pick.practiceGroupId !== undefined && pick.practiceGroupId !== null && pick.practiceGroupId !== '') {
        if (typeof pick.practiceGroupId !== 'string' || !groups.some(function (g) { return g && g.id === pick.practiceGroupId; })) {
          errors.push('Tổ thực hành "' + String(pick.practiceGroupId) + '" không tồn tại trong lớp "' + cls.className + '".');
          continue;
        }
        groupId = pick.practiceGroupId;
      }
      if (groups.length > 0 && groupId === null) {
        errors.push('Lớp "' + cls.className + '" có tổ thực hành, chiến lược phải chọn một tổ.');
        continue;
      }
      if (groups.length === 0 && groupId !== null) {
        errors.push('Lớp "' + cls.className + '" không có tổ thực hành.');
        continue;
      }
      newRegs[pick.subjectId] = { classId: pick.classId, practiceGroupId: groupId };
      chosen.push({ classSection: cls, practiceGroupId: groupId });
    }
    if (errors.length === 0 && chosen.length !== picks.length) {
      errors.push('Chiến lược chứa môn/lớp không hợp lệ.');
    }
    if (errors.length === 0) {
      // Defensive re-check: a strategy must never register two conflicting classes.
      var scheduler = ScheduleApp.scheduler;
      if (scheduler && typeof scheduler.findSelectionConflicts === 'function') {
        for (var a = 0; a < chosen.length && errors.length === 0; a += 1) {
          for (var b = a + 1; b < chosen.length; b += 1) {
            var conflicts = scheduler.findSelectionConflicts(chosen[a], [chosen[b]]);
            if (conflicts && conflicts.length > 0) {
              errors.push('Các lớp trong chiến lược bị trùng lịch. Hãy tìm lại chiến lược.');
              break;
            }
          }
        }
      }
    }
    if (errors.length > 0) return { ok: false, errors: errors };
    state.registrations = newRegs;
    commit({ dataChanged: false });
    return { ok: true, errors: [] };
  }

  /* ------------------------------------------------------------------ */
  /* Toast                                                               */
  /* ------------------------------------------------------------------ */

  function toast(message, tone) {
    if (!dom.toastRegion) return;
    var allowed = { info: true, success: true, warning: true, error: true };
    var safeTone = allowed[tone] ? tone : 'info';
    var el = document.createElement('div');
    el.className = 'toast toast--' + safeTone;
    el.setAttribute('role', safeTone === 'error' ? 'alert' : 'status');
    el.textContent = message == null ? '' : String(message);
    dom.toastRegion.appendChild(el);
    while (dom.toastRegion.children.length > 4) {
      dom.toastRegion.removeChild(dom.toastRegion.firstElementChild);
    }
    var lifetime = safeTone === 'error' ? 5200 : 3600;
    window.setTimeout(function () {
      el.classList.add('is-leaving');
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 220);
    }, lifetime);
  }

  /* ------------------------------------------------------------------ */
  /* Modal infrastructure                                                */
  /* ------------------------------------------------------------------ */

  function buildModalShell(options) {
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('data-modal-backdrop', '');

    var modal = document.createElement('div');
    modal.className = 'modal ' + (options.size === 'lg' ? 'modal--lg' : 'modal--md');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'modal-title');
    modal.setAttribute('tabindex', '-1');

    var header = document.createElement('div');
    header.className = 'modal__header';

    var title = document.createElement('h2');
    title.className = 'modal__title';
    title.id = 'modal-title';
    title.textContent = options.title || '';
    header.appendChild(title);

    if (options.dismissible !== false) {
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'modal__close btn btn--ghost btn--icon';
      closeBtn.setAttribute('data-modal-close', '');
      closeBtn.setAttribute('aria-label', 'Đóng');
      closeBtn.textContent = '×';
      header.appendChild(closeBtn);
    }

    var body = document.createElement('div');
    body.className = 'modal__body';
    if (options.bodyNode) body.appendChild(options.bodyNode);
    else body.innerHTML = options.bodyHtml || '';

    var footer = document.createElement('div');
    footer.className = 'modal__footer';
    if (options.footerNode) {
      footer.appendChild(options.footerNode);
    } else if (options.footerHtml) {
      footer.innerHTML = options.footerHtml;
    } else {
      var defaultClose = document.createElement('button');
      defaultClose.type = 'button';
      defaultClose.className = 'btn btn--secondary';
      defaultClose.setAttribute('data-modal-close', '');
      defaultClose.textContent = 'Đóng';
      footer.appendChild(defaultClose);
    }

    modal.appendChild(header);
    modal.appendChild(body);
    modal.appendChild(footer);
    backdrop.appendChild(modal);

    return { backdrop: backdrop, modal: modal, body: body, footer: footer };
  }

  function teardownModal() {
    var current = activeModal;
    if (!current) return null;
    activeModal = null;
    if (dom.modalRoot) {
      dom.modalRoot.innerHTML = '';
      dom.modalRoot.hidden = true;
    }
    if (dom.modalRoot && current.previousBodyOverflow !== undefined) {
      document.body.style.overflow = current.previousBodyOverflow;
    }
    if (current.previousFocus && document.contains(current.previousFocus) &&
        typeof current.previousFocus.focus === 'function') {
      try { current.previousFocus.focus({ preventScroll: true }); } catch (err) { /* focus is best-effort */ }
    }
    return current;
  }

  function closeModal() {
    var current = activeModal;
    if (!current) return;
    var wasUnsettledConfirm = current.kind === 'confirm' && !current.settled;
    if (current.kind === 'confirm') current.settled = true;
    teardownModal();
    if (wasUnsettledConfirm && typeof current.onAction === 'function') current.onAction(false);
    if (typeof current.onClose === 'function') {
      try { current.onClose(); } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[ScheduleApp] Lỗi onClose modal:', err);
      }
    }
  }

  function finishConfirm(value) {
    var current = activeModal;
    if (!current || current.kind !== 'confirm' || current.settled) return;
    current.settled = true;
    teardownModal();
    if (typeof current.onAction === 'function') current.onAction(value);
    if (typeof current.onClose === 'function') {
      try { current.onClose(); } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[ScheduleApp] Lỗi onClose modal:', err);
      }
    }
  }

  function mountModal(options, kind, onAction) {
    if (!dom.modalRoot) return null;
    if (activeModal) closeModal();
    if (!dom.modalRoot) return null;
    if (typeof options.title !== 'string') options.title = options.title == null ? '' : String(options.title);
    var dismissible = options.dismissible !== false;
    var shell = buildModalShell({
      title: options.title,
      size: options.size,
      dismissible: dismissible,
      bodyNode: options.bodyNode,
      bodyHtml: options.bodyHtml,
      footerNode: options.footerNode,
      footerHtml: options.footerHtml
    });
    var previousFocus = document.activeElement;
    var previousBodyOverflow = document.body.style.overflow;
    dom.modalRoot.innerHTML = '';
    dom.modalRoot.appendChild(shell.backdrop);
    dom.modalRoot.hidden = false;
    document.body.style.overflow = 'hidden';
    activeModal = {
      kind: kind,
      dismissible: dismissible,
      onAction: onAction,
      onClose: options.onClose,
      modal: shell.modal,
      body: shell.body,
      footer: shell.footer,
      previousFocus: previousFocus,
      previousBodyOverflow: previousBodyOverflow,
      settled: false
    };
    var focusTarget = options.initialFocus || shell.modal;
    try { focusTarget.focus({ preventScroll: true }); } catch (err) { /* best-effort */ }
    if (typeof options.onMount === 'function') {
      try {
        options.onMount(shell.modal);
      } catch (err) {
        if (typeof console !== 'undefined' && console.error) console.error('[ScheduleApp] Lỗi onMount modal:', err);
      }
    }
    return shell.modal;
  }

  function openModal(options) {
    var opts = options || {};
    return mountModal(opts, 'custom', null);
  }

  function confirmDialog(options) {
    var opts = options || {};
    if (!dom.modalRoot || !dom.modalRoot.parentNode) {
      return Promise.resolve(false);
    }
    var title = opts.title || 'Xác nhận';
    var message = opts.message == null ? '' : String(opts.message);
    var confirmLabel = opts.confirmLabel || 'Xác nhận';
    var cancelLabel = opts.cancelLabel || 'Hủy';
    var tone = opts.tone === 'danger' ? 'danger' : 'primary';

    var body = document.createElement('div');
    var msg = document.createElement('p');
    msg.className = 'confirm-message';
    msg.style.whiteSpace = 'pre-line';
    msg.style.margin = '0';
    msg.textContent = message;
    body.appendChild(msg);

    var footer = document.createElement('div');
    footer.className = 'modal__footer-actions';

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn--secondary';
    cancelBtn.setAttribute('data-confirm', 'false');
    cancelBtn.textContent = cancelLabel;

    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn ' + (tone === 'danger' ? 'btn--danger' : 'btn--primary');
    confirmBtn.setAttribute('data-confirm', 'true');
    confirmBtn.textContent = confirmLabel;

    footer.appendChild(cancelBtn);
    footer.appendChild(confirmBtn);

    return new Promise(function (resolve) {
      mountModal({
        title: title,
        size: 'md',
        dismissible: true,
        bodyNode: body,
        footerNode: footer,
        initialFocus: tone === 'danger' ? cancelBtn : confirmBtn,
        onClose: null
      }, 'confirm', function (value) {
        resolve(!!value);
      });
    });
  }

  function handleModalClick(event) {
    if (!activeModal) return;
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    var confirmBtn = target.closest('[data-confirm]');
    if (confirmBtn && activeModal.kind === 'confirm') {
      event.preventDefault();
      finishConfirm(confirmBtn.getAttribute('data-confirm') === 'true');
      return;
    }
    var closeTrigger = target.closest('[data-modal-close]');
    if (closeTrigger) {
      event.preventDefault();
      closeModal();
      return;
    }
    if (target.matches && target.matches('[data-modal-backdrop]') && activeModal.dismissible !== false) {
      event.preventDefault();
      closeModal();
    }
  }

  function getFocusable(container) {
    var selector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
      'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    var nodes = container.querySelectorAll(selector);
    var result = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (node.getClientRects && node.getClientRects().length > 0) result.push(node);
    }
    return result;
  }

  function trapFocus(event) {
    if (!activeModal || !activeModal.modal) return;
    var focusables = getFocusable(activeModal.modal);
    if (focusables.length === 0) {
      event.preventDefault();
      activeModal.modal.focus();
      return;
    }
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    var current = document.activeElement;
    if (event.shiftKey) {
      if (current === first || !activeModal.modal.contains(current)) {
        event.preventDefault();
        last.focus();
      }
    } else if (current === last || !activeModal.modal.contains(current)) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleGlobalKeydown(event) {
    if (!activeModal) return;
    if (event.key === 'Escape' || event.key === 'Esc') {
      if (activeModal.dismissible !== false) {
        event.preventDefault();
        closeModal();
      }
      return;
    }
    if (event.key === 'Tab') trapFocus(event);
  }

  /* ------------------------------------------------------------------ */
  /* Initialization                                                      */
  /* ------------------------------------------------------------------ */

  function collectDom() {
    dom.tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab-btn[data-tab]'));
    tabNavEl = document.querySelector('.tab-nav');
    for (var i = 0; i < TABS.length; i += 1) {
      dom.panels[TABS[i]] = byId('tab-' + TABS[i]) || null;
    }
    dom.headerSummary = byId('header-summary');
    dom.modalRoot = byId('modal-root');
    dom.toastRegion = byId('toast-region');
  }

  function bindEvents() {
    for (var i = 0; i < dom.tabButtons.length; i += 1) {
      (function (btn) {
        btn.addEventListener('click', function () {
          switchTab(btn.getAttribute('data-tab'));
        });
        btn.addEventListener('keydown', function (event) {
          var key = event.key;
          if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
          event.preventDefault();
          var index = dom.tabButtons.indexOf(btn);
          var nextIndex = index;
          if (key === 'ArrowLeft') nextIndex = (index - 1 + dom.tabButtons.length) % dom.tabButtons.length;
          else if (key === 'ArrowRight') nextIndex = (index + 1) % dom.tabButtons.length;
          else if (key === 'Home') nextIndex = 0;
          else if (key === 'End') nextIndex = dom.tabButtons.length - 1;
          var next = dom.tabButtons[nextIndex];
          if (next) {
            switchTab(next.getAttribute('data-tab'));
            next.focus();
          }
        });
      }(dom.tabButtons[i]));
    }
    if (dom.modalRoot) dom.modalRoot.addEventListener('click', handleModalClick);
    document.addEventListener('keydown', handleGlobalKeydown);
  }

  function showLoadError(errors) {
    var listHtml = '';
    for (var i = 0; i < errors.length; i += 1) {
      listHtml += '<li>' + esc(errors[i]) + '</li>';
    }
    var bodyHtml = '<div class="notice notice--warning">' +
      '<strong>Không thể đọc dữ liệu đã lưu trong localStorage.</strong> ' +
      'Ứng dụng đang chạy với dữ liệu trống. Dữ liệu cũ chưa bị xóa; bạn có thể ' +
      'Nạp dữ liệu mẫu, Nhập JSON hoặc Xóa hết để ghi đè.</div>' +
      '<ul class="load-error-list">' + listHtml + '</ul>';
    openModal({
      title: 'Không đọc được dữ liệu đã lưu',
      size: 'md',
      bodyHtml: bodyHtml,
      footerHtml: '<button type="button" class="btn btn--primary" data-modal-close>Đã hiểu</button>'
    });
  }

  function init() {
    if (initialized) return;
    if (typeof document === 'undefined') return;
    initialized = true;

    collectDom();
    bindEvents();

    var loadErrors = [];
    var loaded = null;
    var storage = ScheduleApp.storage;
    if (!storage || typeof storage.loadState !== 'function') {
      loadErrors.push('Không tìm thấy mô-đun lưu trữ (storage.js).');
    } else {
      try {
        loaded = storage.loadState();
      } catch (err) {
        loadErrors.push(String(err && err.message ? err.message : err));
      }
    }

    if (loaded && loaded.ok && loaded.state) {
      state.subjects = Array.isArray(loaded.state.subjects) ? loaded.state.subjects : [];
      state.classes = Array.isArray(loaded.state.classes) ? loaded.state.classes : [];
      state.registrations = loaded.state.registrations && typeof loaded.state.registrations === 'object'
        ? loaded.state.registrations : {};
    } else if (loaded && !loaded.ok) {
      loadErrors = loadErrors.concat(loaded.errors || ['Dữ liệu đã lưu không hợp lệ.']);
    }

    state.activeTab = DEFAULT_TAB;
    syncTabs();
    updateHeader();
    renderActiveTab();

    if (loadErrors.length > 0) showLoadError(loadErrors);
  }

  /* ------------------------------------------------------------------ */
  /* Public API                                                          */
  /* ------------------------------------------------------------------ */

  var app = {
    state: state,
    getState: getState,
    getSubjects: getSubjects,
    getClasses: getClasses,
    getRegistrations: getRegistrations,
    getSubjectById: getSubjectById,
    getClassById: getClassById,
    getRegisteredClasses: getRegisteredClasses,
    getRegisteredSelections: getRegisteredSelections,
    commit: commit,
    refresh: refresh,
    replaceData: replaceData,
    applyStrategy: applyStrategy,
    switchTab: switchTab,
    openModal: openModal,
    closeModal: closeModal,
    confirmDialog: confirmDialog,
    toast: toast
  };

  ScheduleApp.app = app;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
}());
