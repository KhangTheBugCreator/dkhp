#!/usr/bin/env node
/* tests/e2e-smoke.js — Headless Chromium end-to-end smoke test (zero npm deps).
 * Uses Chrome/Edge DevTools Protocol via Node's built-in WebSocket/fetch.
 * Run: node tests/e2e-smoke.js
 */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PAGE_URL = pathToFileURL(path.join(PROJECT_ROOT, 'index.html')).href;
const ARTIFACT_DIR = path.join(os.tmpdir(), 'dkhp-e2e-artifacts');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);

function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Không tìm thấy Chrome/Edge để chạy E2E.');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs, label) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await sleep(120);
  }
  throw new Error('Timeout chờ ' + (label || 'điều kiện') + (lastError ? ': ' + lastError.message : ''));
}

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ws = null;
  }
  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(new Error('WebSocket error: ' + (err && err.message ? err.message : 'unknown'))));
      ws.addEventListener('message', (event) => this._onMessage(event.data));
      ws.addEventListener('close', () => {
        for (const item of this.pending.values()) item.reject(new Error('CDP socket closed'));
        this.pending.clear();
      });
    });
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
  _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (err) { return; }
    if (msg.id) {
      const item = this.pending.get(msg.id);
      if (!item) return;
      this.pending.delete(msg.id);
      if (msg.error) item.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else item.resolve(msg.result);
      return;
    }
    const list = this.handlers.get(msg.method);
    if (list) list.forEach((h) => { try { h(msg.params); } catch (err) { /* ignore handler errors */ } });
  }
  send(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      try {
        this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      } catch (err) {
        this.pending.delete(id);
        reject(err);
      }
    });
  }
  close() {
    try { this.ws.close(); } catch (err) { /* ignore */ }
  }
}

class Harness {
  constructor() {
    this.browser = null;
    this.cdp = null;
    this.port = 0;
    this.userDir = null;
    this.errors = [];
    this.externalRequests = [];
    this.passed = 0;
    this.failed = [];
    this.currentStep = 'khởi động';
    this.artifacts = [];
  }

  async start() {
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
    const browserPath = findBrowser();
    this.port = 9400 + Math.floor(Math.random() * 300);
    this.userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dkhp-e2e-'));
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--metrics-recording-only',
      '--mute-audio',
      '--hide-scrollbars',
      '--allow-file-access-from-files',
      '--remote-allow-origins=*',
      '--remote-debugging-port=' + this.port,
      '--user-data-dir=' + this.userDir,
      '--window-size=1440,1000',
      PAGE_URL
    ];
    this.browser = spawn(browserPath, args, { stdio: 'ignore' });
    await waitFor(async () => {
      const res = await fetch('http://127.0.0.1:' + this.port + '/json/list');
      if (!res.ok) return false;
      const list = await res.json();
      return list.find((t) => t.type === 'page' && t.url && t.url.indexOf('index.html') !== -1) || null;
    }, 15000, 'trình duyệt mở trang');

    const list = await (await fetch('http://127.0.0.1:' + this.port + '/json/list')).json();
    const page = list.find((t) => t.type === 'page' && t.url && t.url.indexOf('index.html') !== -1) || list.find((t) => t.type === 'page');
    if (!page) throw new Error('Không tìm thấy page target.');
    this.cdp = new CDP(page.webSocketDebuggerUrl);
    await this.cdp.connect();

    this.cdp.on('Runtime.exceptionThrown', (params) => {
      const d = params.exceptionDetails || {};
      const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'Unknown exception';
      this.errors.push('[exception] ' + text);
    });
    this.cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error' || params.type === 'assert') {
        const text = (params.args || []).map((a) => (a.value !== undefined ? String(a.value) : (a.description || a.type))).join(' ');
        this.errors.push('[console.error] ' + text);
      }
    });
    this.cdp.on('Log.entryAdded', (params) => {
      const e = params.entry || {};
      if (e.level === 'error') this.errors.push('[log] ' + e.text + (e.url ? ' @ ' + e.url : ''));
    });
    this.cdp.on('Network.requestWillBeSent', (params) => {
      const url = params.request && params.request.url;
      if (url && !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        this.externalRequests.push(url);
      }
    });

    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Page.enable');
    await this.cdp.send('Log.enable');
    await this.cdp.send('Network.enable');
    await this.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    await waitFor(async () => {
      try {
        return await this.eval('Boolean(window.ScheduleApp && window.ScheduleApp.app && document.querySelector("#tab-manage") && document.querySelector("#tab-manage").children.length > 0)');
      } catch (err) { return false; }
    }, 12000, 'app khởi động');
  }

  async eval(expression) {
    const res = await this.cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('Lỗi evaluate: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
    }
    return res.result ? res.result.value : undefined;
  }

  async screenshot(name, width, height) {
    if (width && height) {
      await this.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    }
    await sleep(180);
    const res = await this.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(ARTIFACT_DIR, name);
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    this.artifacts.push(file);
    return file;
  }

  async click(selector, textFilter) {
    const clicked = await this.eval(`(function(){
      var nodes = Array.prototype.slice.call(document.querySelectorAll(${JSON.stringify(selector)}));
      var target = nodes.filter(function(el){ return el.offsetParent !== null || el.getClientRects().length > 0; })
        .find(function(el){ return ${textFilter ? 'el.textContent.indexOf(' + JSON.stringify(textFilter) + ') !== -1' : 'true'}; });
      if (!target) return false;
      target.click();
      return true;
    })()`);
    if (!clicked) throw new Error('Không tìm thấy phần tử để click: ' + selector + (textFilter ? ' chứa "' + textFilter + '"' : ''));
    await sleep(120);
  }

  async clickIn(scopeSelector, selector, textFilter) {
    const clicked = await this.eval(`(function(){
      var scope = document.querySelector(${JSON.stringify(scopeSelector)});
      if (!scope) return false;
      var nodes = Array.prototype.slice.call(scope.querySelectorAll(${JSON.stringify(selector)}));
      var target = nodes.filter(function(el){ return el.offsetParent !== null || el.getClientRects().length > 0; })
        .find(function(el){ return ${textFilter ? 'el.textContent.indexOf(' + JSON.stringify(textFilter) + ') !== -1' : 'true'}; });
      if (!target) return false;
      target.click();
      return true;
    })()`);
    if (!clicked) throw new Error('Không tìm thấy phần tử trong ' + scopeSelector + ': ' + selector + (textFilter ? ' chứa "' + textFilter + '"' : ''));
    await sleep(120);
  }

  async clickAction(action, textFilter) {
    return this.click('[data-action="' + action + '"]', textFilter);
  }

  async clickModalButton(textFilter) {
    await this.wait('Boolean(document.querySelector(".modal"))', 4000, 'modal mở');
    const clicked = await this.eval(`(function(){
      var buttons = Array.prototype.slice.call(document.querySelectorAll('.modal button'));
      var target = buttons.find(function(el){ return el.textContent.indexOf(${JSON.stringify(textFilter)}) !== -1; });
      if (!target) return false;
      target.click();
      return true;
    })()`);
    if (!clicked) throw new Error('Không tìm thấy nút modal chứa "' + textFilter + '". Modal: ' + (await this.eval('document.querySelector(".modal") ? document.querySelector(".modal").innerText.slice(0,400) : ""')));
    await sleep(200);
  }

  async setValue(selector, value, eventType) {
    const type = eventType || 'input';
    const ok = await this.eval(`(function(){
      var el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.focus();
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!ok) throw new Error('Không tìm thấy input: ' + selector);
    await sleep(130);
  }

  async setSelect(selector, value) {
    return this.setValue(selector, value, 'change');
  }

  async wait(expression, timeoutMs, label) {
    return waitFor(() => this.eval(expression), timeoutMs || 6000, label || expression);
  }

  async waitText(text, timeoutMs) {
    return waitFor(async () => {
      const found = await this.eval('document.body.innerText.indexOf(' + JSON.stringify(text) + ') !== -1');
      return found;
    }, timeoutMs || 6000, 'văn bản "' + text + '"');
  }

  async reload() {
    await this.cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(async () => {
      try {
        return await this.eval('Boolean(window.ScheduleApp && window.ScheduleApp.app && document.querySelector("#tab-manage") && document.querySelector("#tab-manage").children.length > 0)');
      } catch (err) { return false; }
    }, 10000, 'app sau reload');
    await sleep(250);
  }

  async setFileInput(selector, filePath) {
    await this.cdp.send('DOM.enable');
    const doc = await this.cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const found = await this.cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
    if (!found || !found.nodeId) throw new Error('Không tìm thấy file input: ' + selector);
    await this.cdp.send('DOM.setFileInputFiles', { nodeId: found.nodeId, files: [filePath] });
    await sleep(300);
  }

  async enableDownloads(downloadPath) {
    fs.mkdirSync(downloadPath, { recursive: true });
    try {
      await this.cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath });
    } catch (err) {
      try {
        await this.cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath, eventsEnabled: true });
      } catch (err2) { /* downloads may be unavailable; caller can skip */ }
    }
  }

  check(name, fn) {
    this.currentStep = name;
    try {
      fn();
      this.passed += 1;
    } catch (err) {
      this.failed.push({ name, error: err });
    }
  }

  step(name) {
    this.currentStep = name;
  }

  async run(fn) {
    await this.start();
    try {
      await fn(this);
    } finally {
      await this.stop();
    }
  }

  async stop() {
    try { if (this.cdp) this.cdp.close(); } catch (err) { /* ignore */ }
    try { if (this.browser) this.browser.kill(); } catch (err) { /* ignore */ }
    await sleep(300);
    try { if (this.userDir) fs.rmSync(this.userDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch (err) { /* ignore */ }
  }
}

module.exports = { Harness, ARTIFACT_DIR, PAGE_URL };
