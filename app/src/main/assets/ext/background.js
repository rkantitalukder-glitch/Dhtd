(function (root) {
  "use strict";

  var STORAGE_KEY = "metaTaskState";
  var ALARM_WATCHDOG = "meta_task_watchdog";

  var URLS = {
    FORGOT_PASSWORD: "https://auth.meta.com/forgot_password/",
    MUSE_ACCESS: "https://muse.ai/access",
    TWO_FACTOR: "https://accountscenter.meta.com/password_and_security/two_factor",
    CONTACT_POINTS: "https://accountscenter.meta.com/youraccount/contact_points/"
  };

  var PHASES = {
    IDLE: "IDLE",
    FORGOT_PASSWORD: "FORGOT_PASSWORD",
    OTP_AND_NEW_PASSWORD: "OTP_AND_NEW_PASSWORD",
    MUSE_ACCESS: "MUSE_ACCESS",
    TWO_FACTOR_START: "TWO_FACTOR_START",
    CONTACT_POINTS_PHONE: "CONTACT_POINTS_PHONE",
    TWO_FACTOR_APP: "TWO_FACTOR_APP",
    CONTACT_POINTS_DELETE_EMAIL: "CONTACT_POINTS_DELETE_EMAIL"
  };

  var COUNTRY_META = {
    US: { code: "US", dialCode: "+1", name: "United States", areaCodes: ["202", "310", "415", "646", "917", "212", "305"] },
    CA: { code: "CA", dialCode: "+1", name: "Canada", areaCodes: ["416", "514", "604", "905", "403", "613"] },
    BD: { code: "BD", dialCode: "+880", name: "Bangladesh", prefixes: ["17", "18", "19", "16", "13"] },
    JP: { code: "JP", dialCode: "+81", name: "Japan", prefixes: ["90", "80", "70"] }
  };

  var PHASE_TIMEOUT_MS = 300000;
  var MAX_LOGS = 400;
  var stateLock = Promise.resolve();

  function withStateLock(fn) {
    var next = stateLock.then(fn, fn);
    stateLock = next.catch(function () {});
    return next;
  }

  function createDefaultState() {
    return {
      password: "",
      country: "US",
      bulkText: "",
      isRunning: false,
      stopRequested: false,
      activeTabId: null,
      queue: [],
      currentIndex: 0,
      completedCount: 0,
      currentStep: "idle",
      runId: "",
      currentTask: null,
      vault: [],
      logs: []
    };
  }

  function formatTime(date) {
    var d = date || new Date();
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  function appendLogToState(state, text, level) {
    if (!Array.isArray(state.logs)) state.logs = [];
    var msg = String(text || "");
    // Avoid back-to-back exact duplicate spam within 2 seconds
    var last = state.logs.length ? state.logs[state.logs.length - 1] : null;
    if (last && last.text === msg && last.level === (level || "info") && last.time === formatTime(new Date())) {
      return;
    }
    state.logs.push({
      time: formatTime(new Date()),
      text: msg,
      level: level || "info"
    });
    if (state.logs.length > MAX_LOGS) {
      state.logs = state.logs.slice(state.logs.length - MAX_LOGS);
    }
  }

  function parseBulkInput(rawText) {
    var lines = String(rawText || "").split(/\r?\n/);
    var seen = Object.create(null);
    var items = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === "#") continue;

      var parts = line.split(/[|,\t;]+|\s{2,}/);
      var emailCandidate = (parts[0] || "").trim();
      var phoneCandidate = (parts[1] || "").trim();

      if (!emailCandidate || emailCandidate.indexOf("@") === -1) {
        var emailMatch = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
        if (!emailMatch) continue;
        emailCandidate = emailMatch[0];
      }

      var lowerEmail = emailCandidate.toLowerCase();
      if (seen[lowerEmail]) continue;
      seen[lowerEmail] = true;

      items.push({
        email: emailCandidate,
        phone: phoneCandidate.replace(/[^\d+]/g, "")
      });
    }

    return items;
  }

  function randomDigits(len) {
    var out = "";
    for (var i = 0; i < len; i++) {
      out += String(Math.floor(Math.random() * 10));
    }
    return out;
  }

  function generatePhoneForCountry(countryCode, explicitPhone) {
    var cfg = COUNTRY_META[countryCode] || COUNTRY_META.US;
    if (explicitPhone) {
      var cleaned = String(explicitPhone).replace(/[^\d]/g, "");
      var dialDigits = cfg.dialCode.replace("+", "");
      if (cleaned.indexOf(dialDigits) === 0 && cleaned.length > dialDigits.length + 6) {
        cleaned = cleaned.slice(dialDigits.length);
      }
      if (countryCode === "BD" && cleaned.charAt(0) === "0" && cleaned.length === 11) {
        cleaned = cleaned.slice(1);
      }
      if (cleaned.length >= 7) {
        return {
          country: cfg.code,
          dialCode: cfg.dialCode,
          countryName: cfg.name,
          local: cleaned,
          e164: cfg.dialCode + cleaned
        };
      }
    }

    var local = "";
    if (cfg.code === "US" || cfg.code === "CA") {
      var area = cfg.areaCodes[Math.floor(Math.random() * cfg.areaCodes.length)];
      var nxxFirst = String(2 + Math.floor(Math.random() * 7));
      var nxxRest = String(10 + Math.floor(Math.random() * 89));
      if (nxxFirst + nxxRest === "555") nxxRest = "47";
      local = area + nxxFirst + nxxRest + randomDigits(4);
    } else if (cfg.code === "BD") {
      var bdPref = cfg.prefixes[Math.floor(Math.random() * cfg.prefixes.length)];
      local = bdPref + randomDigits(8);
    } else if (cfg.code === "JP") {
      var jpPref = cfg.prefixes[Math.floor(Math.random() * cfg.prefixes.length)];
      local = jpPref + randomDigits(8);
    } else {
      local = "202456" + randomDigits(4);
    }

    return {
      country: cfg.code,
      dialCode: cfg.dialCode,
      countryName: cfg.name,
      local: local,
      e164: cfg.dialCode + local
    };
  }

  function formatPhoneE164(dialCode, rawPhone) {
    var p = String(rawPhone || "").trim();
    if (!p) return "";
    if (p.charAt(0) === "+") return p;
    return String(dialCode || "") + p;
  }

  function stripHtmlToText(html) {
    return String(html || "")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#(\d+);/g, function (_, dec) {
        return String.fromCharCode(Number(dec));
      })
      .replace(/\s+/g, " ")
      .trim();
  }

  function extract8DigitOtp(mailObj) {
    if (!mailObj) return "";
    var candidates = [];
    if (mailObj.text) candidates.push(String(mailObj.text));
    if (mailObj.html) candidates.push(stripHtmlToText(mailObj.html));
    if (mailObj.subject) candidates.push(String(mailObj.subject));

    for (var i = 0; i < candidates.length; i++) {
      var body = candidates[i];
      var contextMatch = body.match(
        /(?:confirmation\s*code|verification\s*code|security\s*code|reset\s*code|confirm\s*your\s*account)[^0-9]{0,120}(?<!\d)(\d{8})(?!\d)/i
      );
      if (contextMatch && contextMatch[1]) {
        return contextMatch[1];
      }
      var genericMatch = body.match(/(?<!\d)(\d{8})(?!\d)/);
      if (genericMatch && genericMatch[1]) {
        return genericMatch[1];
      }
    }
    return "";
  }

  function isLikelyMetaMail(mailSummary) {
    if (!mailSummary) return false;
    var hay = [
      mailSummary.from_mail || "",
      mailSummary.from_name || "",
      mailSummary.subject || "",
      mailSummary.from || ""
    ].join(" ").toLowerCase();
    return (
      hay.indexOf("meta") !== -1 ||
      hay.indexOf("password reset") !== -1 ||
      hay.indexOf("confirmation") !== -1 ||
      hay.indexOf("security code") !== -1 ||
      hay.indexOf("facebook") !== -1
    );
  }

  async function fetchJsonWithTimeout(url, timeoutMs, fetchImpl) {
    var f = fetchImpl || fetch;
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller
      ? setTimeout(function () {
          try {
            controller.abort();
          } catch (_) {}
        }, timeoutMs || 10000)
      : null;

    try {
      var res = await f(url, {
        method: "GET",
        headers: {
          "Accept": "application/json, text/plain, */*"
        },
        signal: controller ? controller.signal : undefined
      });
      if (!res.ok) return null;
      var text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch (_) {
        return null;
      }
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchTempMailList(email, fetchImpl) {
    var encoded = encodeURIComponent(email);
    var urls = [
      "https://tempmail.plus/api/mails/?email=" + encoded + "&limit=20&epin=",
      "https://tempmail.plus/api/mails?email=" + encoded + "&limit=20&epin=",
      "https://tempmail.plus/en/?action=getMessages&email=" + encoded
    ];

    for (var i = 0; i < urls.length; i++) {
      var data = await fetchJsonWithTimeout(urls[i], 9000, fetchImpl);
      if (data && Array.isArray(data.mail_list)) {
        return data.mail_list;
      }
      if (Array.isArray(data)) {
        return data;
      }
      if (data && Array.isArray(data.messages)) {
        return data.messages;
      }
    }
    return [];
  }

  async function fetchTempMailDetail(email, mailId, fetchImpl) {
    var encodedEmail = encodeURIComponent(email);
    var encodedId = encodeURIComponent(String(mailId));
    var urls = [
      "https://tempmail.plus/api/mails/" + encodedId + "?email=" + encodedEmail + "&epin=",
      "https://tempmail.plus/en/?action=getMessage&mail_id=" + encodedId + "&email=" + encodedEmail,
      "https://tempmail.plus/en/?action=readMessage&mail_id=" + encodedId + "&email=" + encodedEmail
    ];

    for (var i = 0; i < urls.length; i++) {
      var data = await fetchJsonWithTimeout(urls[i], 9000, fetchImpl);
      if (data && (data.text || data.html || data.subject || data.result)) {
        return data;
      }
    }
    return null;
  }

  async function checkTempMailOtpOnce(options) {
    var email = options.email;
    var knownMailIds = Array.isArray(options.knownMailIds) ? options.knownMailIds : [];
    var usedOtps = Array.isArray(options.usedOtps) ? options.usedOtps : [];
    var allowFallbackToKnown = Boolean(options.allowFallbackToKnown);
    var fetchImpl = options.fetchImpl;

    var knownSet = Object.create(null);
    for (var i = 0; i < knownMailIds.length; i++) {
      knownSet[String(knownMailIds[i])] = true;
    }
    var usedSet = Object.create(null);
    for (var j = 0; j < usedOtps.length; j++) {
      usedSet[String(usedOtps[j])] = true;
    }

    var list = await fetchTempMailList(email, fetchImpl);
    if (!list || !list.length) {
      return { code: "", count: 0 };
    }

    var prioritized = list.slice().sort(function (a, b) {
      var aReset = String((a && a.subject) || "").toLowerCase().indexOf("password reset") !== -1 ? 2 : (isLikelyMetaMail(a) ? 1 : 0);
      var bReset = String((b && b.subject) || "").toLowerCase().indexOf("password reset") !== -1 ? 2 : (isLikelyMetaMail(b) ? 1 : 0);
      if (aReset !== bReset) return bReset - aReset;
      return Number(b.mail_id || b.id || 0) - Number(a.mail_id || a.id || 0);
    });

    for (var k = 0; k < prioritized.length; k++) {
      var item = prioritized[k];
      var mId = String(item.mail_id || item.id || "");
      if (!mId) continue;
      if (!allowFallbackToKnown && knownSet[mId]) continue;
      if (knownSet[mId] && !isLikelyMetaMail(item)) continue;

      var detail = await fetchTempMailDetail(email, mId, fetchImpl);
      var code = extract8DigitOtp(detail);
      if (code && !usedSet[code]) {
        return {
          code: code,
          mailId: mId,
          subject: (detail && detail.subject) || item.subject || "",
          count: list.length
        };
      }
    }
    return { code: "", count: list.length };
  }

  async function pollTempMailOtp(options) {
    var maxWaitMs = options.maxWaitMs || 70000;
    var intervalMs = options.intervalMs || 2500;
    var shouldAbort = options.shouldAbort;
    var start = Date.now();

    while (Date.now() - start < maxWaitMs) {
      if (shouldAbort && shouldAbort()) {
        return { aborted: true, code: "" };
      }

      var found = await checkTempMailOtpOnce({
        email: options.email,
        knownMailIds: options.knownMailIds,
        usedOtps: options.usedOtps,
        allowFallbackToKnown: Date.now() - start > 22000,
        fetchImpl: options.fetchImpl
      });
      if (found && found.code) {
        return Object.assign({ aborted: false }, found);
      }

      await new Promise(function (resolve) {
        setTimeout(resolve, intervalMs);
      });
    }

    return { aborted: false, code: "", timedOut: true };
  }

  function decodeBase32(input) {
    var clean = String(input || "")
      .toUpperCase()
      .replace(/^OTPAUTH:\/\/[^\s]+/i, function (uri) {
        var m = uri.match(/[?&]secret=([A-Z2-7=]+)/i);
        return m ? m[1] : uri;
      })
      .replace(/[^A-Z2-7]/g, "");

    var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    var bits = 0;
    var value = 0;
    var out = [];

    for (var i = 0; i < clean.length; i++) {
      var idx = alphabet.indexOf(clean.charAt(i));
      if (idx === -1) continue;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return new Uint8Array(out);
  }

  async function generateTotp(secretInput, timestampMs) {
    var keyBytes = decodeBase32(secretInput);
    if (!keyBytes.length) {
      throw new Error("Invalid Base32 TOTP secret");
    }

    var nowSec = Math.floor((timestampMs || Date.now()) / 1000);
    var counter = Math.floor(nowSec / 30);
    var remainingSec = 30 - (nowSec % 30);

    var counterBytes = new Uint8Array(8);
    var c = counter;
    for (var i = 7; i >= 0; i--) {
      counterBytes[i] = c & 0xff;
      c = Math.floor(c / 256);
    }

    var subtle = (typeof crypto !== "undefined" && crypto.subtle)
      ? crypto.subtle
      : (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle);

    if (!subtle) {
      throw new Error("WebCrypto SubtleCrypto unavailable");
    }

    var cryptoKey = await subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: { name: "SHA-1" } },
      false,
      ["sign"]
    );
    var sigBuffer = await subtle.sign("HMAC", cryptoKey, counterBytes);
    var hmac = new Uint8Array(sigBuffer);
    var offset = hmac[hmac.length - 1] & 0x0f;
    var binCode =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);
    var otp = String(binCode % 1000000).padStart(6, "0");
    return { code: otp, remainingSec: remainingSec, counter: counter };
  }

  async function getState() {
    var res = await chrome.storage.local.get(STORAGE_KEY);
    var saved = res && res[STORAGE_KEY];
    if (!saved || typeof saved !== "object") {
      return createDefaultState();
    }
    var base = createDefaultState();
    return Object.assign(base, saved);
  }

  async function setState(state) {
    await chrome.storage.local.set({ metaTaskState: state });
    broadcastState(state);
    return state;
  }

  function broadcastState(state) {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        var maybePromise = chrome.runtime.sendMessage({
          type: "STATE_UPDATED",
          state: state
        });
        if (maybePromise && typeof maybePromise.catch === "function") {
          maybePromise.catch(function () {});
        }
      }
    } catch (_) {}
  }

  function isBrowserErrorUrl(url) {
    var u = String(url || "").toLowerCase();
    return (
      u.indexOf("chrome-error://") === 0 ||
      u.indexOf("edge-error://") === 0 ||
      u.indexOf("about:neterror") === 0
    );
  }

  function getExpectedUrlForPhase(phase) {
    switch (phase) {
      case PHASES.FORGOT_PASSWORD:
      case PHASES.OTP_AND_NEW_PASSWORD:
        return URLS.FORGOT_PASSWORD;
      case PHASES.MUSE_ACCESS:
        return URLS.MUSE_ACCESS;
      case PHASES.TWO_FACTOR_START:
      case PHASES.TWO_FACTOR_APP:
        return URLS.TWO_FACTOR;
      case PHASES.CONTACT_POINTS_PHONE:
      case PHASES.CONTACT_POINTS_DELETE_EMAIL:
        return URLS.CONTACT_POINTS;
      default:
        return URLS.FORGOT_PASSWORD;
    }
  }

  // Strict path-level URL & Phase Sync Guard
  function isTabMatchingPhase(url, phase, task) {
    var u = String(url || "").toLowerCase();
    if (!u || isBrowserErrorUrl(u)) return false;

    switch (phase) {
      case PHASES.FORGOT_PASSWORD:
        return u.indexOf("auth.meta.com") !== -1;
      case PHASES.OTP_AND_NEW_PASSWORD:
        return u.indexOf("auth.meta.com") !== -1 || (u.indexOf("meta.com") !== -1 && u.indexOf("accountscenter.meta.com") === -1);
      case PHASES.MUSE_ACCESS:
        return u.indexOf("muse.ai") !== -1 || u.indexOf("auth.meta.com") !== -1;
      case PHASES.TWO_FACTOR_START:
      case PHASES.TWO_FACTOR_APP:
        if (u.indexOf("accountscenter.meta.com") === -1) return false;
        // Strictly block stale contact_points or /home pages from triggering 2FA phases
        if (u.indexOf("contact_points") !== -1) return false;
        if (u.indexOf("/home") !== -1) return false;
        return (
          u.indexOf("two_factor") !== -1 ||
          u.indexOf("password_and_security") !== -1 ||
          u.indexOf("login_and_security") !== -1 ||
          u.indexOf("checkpoint") !== -1 ||
          u.indexOf("challenge") !== -1
        );
      case PHASES.CONTACT_POINTS_PHONE:
        if (u.indexOf("accountscenter.meta.com") === -1) return false;
        if (u.indexOf("contact_points") !== -1) return true;
        if (task && task.stepStates && task.stepStates.cpPhoneSubmitted && u.indexOf("/home") !== -1) {
          return true;
        }
        return false;
      case PHASES.CONTACT_POINTS_DELETE_EMAIL:
        if (u.indexOf("accountscenter.meta.com") === -1) return false;
        if (u.indexOf("contact_points") !== -1) return true;
        if (
          task &&
          task.stepStates &&
          task.stepStates.deleteInitiated &&
          u.indexOf("/home") !== -1 &&
          u.indexOf("checkpoint") === -1 &&
          u.indexOf("challenge") === -1
        ) {
          return true;
        }
        return false;
      default:
        return false;
    }
  }

  function isPendingNavigationStale(task, currentUrl) {
    if (!task || !task.navigatingToUrl) return false;
    if (isTabMatchingPhase(currentUrl, task.phase, task)) {
      return false;
    }
    var elapsed = Date.now() - (task.navigatingSince || 0);
    return elapsed < 30000;
  }

  async function handleBrowserNetworkErrorTab(tabId, tabUrl) {
    return withStateLock(async function () {
      var state = await getState();
      if (!state.isRunning || !state.currentTask) return;
      if (state.activeTabId && state.activeTabId !== tabId) return;

      var task = state.currentTask;
      var now = Date.now();
      if (task.lastReloadAt && now - task.lastReloadAt < 5000) {
        return;
      }
      task.networkRetryCount = (task.networkRetryCount || 0) + 1;
      task.lastReloadAt = now;
      task.phaseStartedAt = now;
      state.currentStep = "network_retrying (" + task.networkRetryCount + ")";

      if (task.networkRetryCount > 12) {
        appendLogToState(
          state,
          "[ERROR] Network error persisted after 12 retries (" + tabUrl + ") -> skipping " + task.email,
          "error"
        );
        recordAccountResult(state, task, "Failed: Network error (" + tabUrl + ")");
        state.currentIndex += 1;
        await startNextAccountInState(state);
        return;
      }

      var targetUrl = getExpectedUrlForPhase(task.phase);
      task.navigatingToUrl = targetUrl;
      task.navigatingSince = now;
      appendLogToState(
        state,
        "[RETRY] Browser network error detected -> retrying " + targetUrl + " (attempt " + task.networkRetryCount + "/12).",
        "warn"
      );
      await setState(state);

      setTimeout(function () {
        getState().then(function (latest) {
          if (!latest.isRunning || !latest.currentTask) return;
          chrome.tabs.update(tabId, { url: targetUrl, active: true }).catch(function () {});
        });
      }, 3500);
    });
  }

  async function ensureContentScriptAndKick(tabId, state, attempt) {
    if (!tabId || !state || !state.isRunning || !state.currentTask) return;
    var retryCount = attempt || 0;
    try {
      var tab = await chrome.tabs.get(tabId);
      if (!tab || !tab.url) return;
      if (isBrowserErrorUrl(tab.url)) {
        await handleBrowserNetworkErrorTab(tabId, tab.url);
        return;
      }

      var task = state.currentTask;
      if (!isTabMatchingPhase(tab.url, task.phase, task)) {
        return;
      }

      if (tab.status === "loading" && retryCount === 0) {
        var savedRunId = state.runId;
        var savedSeq = task.phaseSeq;
        var loadTimer = setTimeout(function () {
          getState().then(function (latest) {
            if (!latest.isRunning || !latest.currentTask) return;
            if (latest.runId !== savedRunId || latest.currentTask.phaseSeq !== savedSeq) return;
            ensureContentScriptAndKick(tabId, latest, retryCount + 1);
          });
        }, 450);
        if (loadTimer && typeof loadTimer.unref === "function") loadTimer.unref();
        return;
      }

      var delivered = false;
      try {
        var resp = await chrome.tabs.sendMessage(tabId, {
          type: "EXECUTE_PHASE",
          runId: state.runId,
          password: state.password,
          country: state.country,
          task: state.currentTask
        });
        if (resp && resp.ack) delivered = true;
      } catch (_) {}

      if (!delivered) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: ["content.js"]
          });
          await chrome.tabs.sendMessage(tabId, {
            type: "EXECUTE_PHASE",
            runId: state.runId,
            password: state.password,
            country: state.country,
            task: state.currentTask
          });
        } catch (_) {}
      }
    } catch (_) {}
  }

  async function openOrReuseTab(state, targetUrl) {
    var tabId = state.activeTabId;
    if (tabId) {
      try {
        var existing = await chrome.tabs.get(tabId);
        if (existing && existing.id) {
          await chrome.tabs.update(tabId, { url: targetUrl, active: true });
          return existing.id;
        }
      } catch (_) {
        state.activeTabId = null;
      }
    }

    var created = await chrome.tabs.create({ url: targetUrl, active: true });
    state.activeTabId = created.id;
    return created.id;
  }

  function createTaskForItem(item, countryCode) {
    var phoneInfo = generatePhoneForCountry(countryCode, item.phone);
    return {
      email: item.email,
      phone: phoneInfo.local,
      phoneE164: phoneInfo.e164,
      dialCode: phoneInfo.dialCode,
      country: phoneInfo.country,
      countryName: phoneInfo.countryName,
      phase: PHASES.FORGOT_PASSWORD,
      phaseSeq: 1,
      phaseStartedAt: Date.now(),
      navigatingToUrl: URLS.FORGOT_PASSWORD,
      navigatingSince: Date.now(),
      knownMailIds: [],
      usedOtps: [],
      totpSecret: "",
      twoFAStatus: "Pending",
      emailDeletedStatus: "Pending",
      stepStates: {}
    };
  }

  function phaseToStepLabel(phase, email) {
    var shortEmail = email ? (" (" + email.split("@")[0] + ")") : "";
    switch (phase) {
      case PHASES.FORGOT_PASSWORD:
        return "forgot_password" + shortEmail;
      case PHASES.OTP_AND_NEW_PASSWORD:
        return "otp_new_password" + shortEmail;
      case PHASES.MUSE_ACCESS:
        return "muse_access" + shortEmail;
      case PHASES.TWO_FACTOR_START:
        return "2fa_sms_phone" + shortEmail;
      case PHASES.CONTACT_POINTS_PHONE:
        return "contact_add_phone" + shortEmail;
      case PHASES.TWO_FACTOR_APP:
        return "2fa_auth_app" + shortEmail;
      case PHASES.CONTACT_POINTS_DELETE_EMAIL:
        return "delete_email" + shortEmail;
      default:
        return "idle";
    }
  }

  async function startNextAccountInState(state) {
    if (state.stopRequested) {
      state.isRunning = false;
      state.stopRequested = false;
      state.currentTask = null;
      state.currentStep = "stopped";
      appendLogToState(state, "Automation stopped by user.", "warn");
      await setState(state);
      return;
    }

    if (state.currentIndex >= state.queue.length) {
      state.isRunning = false;
      state.stopRequested = false;
      state.currentTask = null;
      state.currentStep = "completed";
      appendLogToState(
        state,
        "[SUCCESS] All " + state.queue.length + " accounts finished. Completed: " + state.completedCount,
        "success"
      );
      await setState(state);
      return;
    }

    var item = state.queue[state.currentIndex];
    var task = createTaskForItem(item, state.country);

    try {
      var preMails = await fetchTempMailList(item.email);
      task.knownMailIds = preMails.map(function (m) {
        return String(m.mail_id || m.id || "");
      }).filter(Boolean);
    } catch (_) {
      task.knownMailIds = [];
    }

    state.currentTask = task;
    state.currentStep = phaseToStepLabel(task.phase, task.email);
    appendLogToState(
      state,
      "[" + (state.currentIndex + 1) + "/" + state.queue.length + "] Starting " +
        task.email + " | Country: " + task.country + " (" + task.dialCode + ") | Phone: " + task.phone,
      "info"
    );

    await openOrReuseTab(state, URLS.FORGOT_PASSWORD);
    await setState(state);
  }

  function recordAccountResult(state, task, statusText) {
    if (!Array.isArray(state.vault)) state.vault = [];
    state.vault.push({
      email: task.email,
      password: state.password,
      country: task.country + " (" + task.dialCode + ")",
      phone: task.phoneE164 || formatPhoneE164(task.dialCode, task.phone),
      totpSecret: task.totpSecret || "",
      twoFAStatus: task.twoFAStatus || "Failed",
      emailDeletedStatus: task.emailDeletedStatus || "Failed",
      status: statusText,
      timestamp: new Date().toISOString()
    });
  }

  async function handleStartRun(payload) {
    return withStateLock(async function () {
      var state = await getState();
      var password = String((payload && payload.password) || state.password || "").trim();
      var country = String((payload && payload.country) || state.country || "US");
      var bulkText = payload && payload.bulkText !== undefined ? String(payload.bulkText) : state.bulkText;

      if (!password) {
        return { ok: false, error: "Account Password is required." };
      }

      var queue = parseBulkInput(bulkText);
      if (!queue.length) {
        return { ok: false, error: "Please paste at least one valid email address in Bulk Emails." };
      }

      state.password = password;
      state.country = COUNTRY_META[country] ? country : "US";
      state.bulkText = bulkText;
      state.queue = queue;
      state.currentIndex = 0;
      state.isRunning = true;
      state.stopRequested = false;
      state.runId = "run_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      state.currentTask = null;

      appendLogToState(
        state,
        "Queue started: " + queue.length + " email(s), Country: " + state.country,
        "info"
      );

      if (typeof chrome !== "undefined" && chrome.alarms) {
        chrome.alarms.create(ALARM_WATCHDOG, { periodInMinutes: 0.5 });
      }

      await startNextAccountInState(state);
      return { ok: true, state: state };
    });
  }

  async function handleStopRun() {
    return withStateLock(async function () {
      var state = await getState();
      state.stopRequested = true;
      state.isRunning = false;
      state.currentTask = null;
      state.currentStep = "stopped";
      appendLogToState(state, "Stopped by user.", "warn");
      if (typeof chrome !== "undefined" && chrome.alarms) {
        chrome.alarms.clear(ALARM_WATCHDOG);
      }
      await setState(state);
      return { ok: true, state: state };
    });
  }

  async function handlePhaseComplete(msg, sender) {
    return withStateLock(async function () {
      var state = await getState();
      if (!state.isRunning || !state.currentTask) {
        return { ok: false, ignored: true };
      }
      if (msg.runId !== state.runId || msg.phaseSeq !== state.currentTask.phaseSeq) {
        return { ok: false, stale: true };
      }
      if (msg.phase && msg.phase !== state.currentTask.phase) {
        appendLogToState(
          state,
          "[GUARD] Blocked mismatched PHASE_COMPLETE (" + msg.phase + " !== " + state.currentTask.phase + ").",
          "warn"
        );
        await setState(state);
        return { ok: false, phaseMismatch: true };
      }

      var task = state.currentTask;
      var payload = msg.payload || {};

      // Completion Guards for critical phases
      if (task.phase === PHASES.TWO_FACTOR_START && !payload.smsStepConfirmed) {
        appendLogToState(
          state,
          "[GUARD] Blocked premature TWO_FACTOR_START completion before 2FA SMS/WhatsApp step confirmed.",
          "warn"
        );
        await setState(state);
        return { ok: false, guardBlocked: true };
      }
      if (task.phase === PHASES.TWO_FACTOR_APP && !payload.doneConfirmed) {
        appendLogToState(
          state,
          "[GUARD] Blocked TWO_FACTOR_APP completion without Done confirmation.",
          "warn"
        );
        await setState(state);
        return { ok: false, guardBlocked: true };
      }
      if (task.phase === PHASES.CONTACT_POINTS_DELETE_EMAIL && !payload.emailDeleteVerified) {
        appendLogToState(
          state,
          "[GUARD] Blocked CONTACT_POINTS_DELETE_EMAIL completion without removal verification.",
          "warn"
        );
        await setState(state);
        return { ok: false, guardBlocked: true };
      }

      if (payload.totpSecret) task.totpSecret = payload.totpSecret;
      if (payload.twoFAStatus) task.twoFAStatus = payload.twoFAStatus;
      if (payload.emailDeletedStatus) task.emailDeletedStatus = payload.emailDeletedStatus;
      if (payload.phone) {
        task.phone = payload.phone;
        task.phoneE164 = formatPhoneE164(task.dialCode, payload.phone);
      }

      var nextPhase = null;
      var nextUrl = null;

      switch (task.phase) {
        case PHASES.FORGOT_PASSWORD:
          nextPhase = PHASES.OTP_AND_NEW_PASSWORD;
          task.phase = nextPhase;
          task.phaseSeq += 1;
          task.phaseStartedAt = Date.now();
          task.navigatingToUrl = "";
          task.stepStates = Object.assign({}, task.stepStates, payload.stepStates || {});
          state.currentStep = phaseToStepLabel(nextPhase, task.email);
          appendLogToState(state, "[VERIFY] Forgot password submitted -> moving to OTP & new password.", "info");
          await setState(state);
          var tabIdSame = (sender && sender.tab && sender.tab.id) || state.activeTabId;
          setTimeout(function () {
            getState().then(function (latest) {
              ensureContentScriptAndKick(tabIdSame, latest);
            });
          }, 120);
          return {
            ok: true,
            nextPhase: nextPhase,
            executeSession: {
              runId: state.runId,
              password: state.password,
              country: state.country,
              task: state.currentTask
            }
          };

        case PHASES.OTP_AND_NEW_PASSWORD:
          nextPhase = PHASES.MUSE_ACCESS;
          nextUrl = URLS.MUSE_ACCESS;
          appendLogToState(state, "[SUCCESS] Password reset confirmed -> opening muse.ai/access.", "success");
          break;

        case PHASES.MUSE_ACCESS:
          nextPhase = PHASES.TWO_FACTOR_START;
          nextUrl = URLS.TWO_FACTOR;
          appendLogToState(state, "[SUCCESS] \"Join waitlist\" confirmed -> opening 2FA setup.", "success");
          break;

        case PHASES.TWO_FACTOR_START:
          nextPhase = PHASES.CONTACT_POINTS_PHONE;
          nextUrl = URLS.CONTACT_POINTS;
          appendLogToState(state, "[VERIFY] 2FA SMS/WhatsApp step completed -> opening Contact Points.", "info");
          break;

        case PHASES.CONTACT_POINTS_PHONE:
          nextPhase = PHASES.TWO_FACTOR_APP;
          nextUrl = URLS.TWO_FACTOR;
          appendLogToState(state, "[VERIFY] Contact Points phone added -> opening 2FA Auth App setup.", "info");
          break;

        case PHASES.TWO_FACTOR_APP:
          nextPhase = PHASES.CONTACT_POINTS_DELETE_EMAIL;
          nextUrl = URLS.CONTACT_POINTS;
          task.twoFAStatus = task.twoFAStatus === "Pending" ? "Enabled (OJANTHA)" : task.twoFAStatus;
          appendLogToState(state, "[SUCCESS] 2FA Auth App (OJANTHA) Done confirmed -> opening Contact Points to remove email.", "success");
          break;

        case PHASES.CONTACT_POINTS_DELETE_EMAIL:
          task.emailDeletedStatus = task.emailDeletedStatus === "Pending" ? "Deleted" : task.emailDeletedStatus;
          if (task.twoFAStatus === "Pending") task.twoFAStatus = "Enabled (OJANTHA)";
          state.completedCount += 1;
          recordAccountResult(state, task, "Completed");
          appendLogToState(
            state,
            "[SUCCESS] Account completed: " + task.email + " | 2FA: " + task.twoFAStatus + " | Email: " + task.emailDeletedStatus,
            "success"
          );
          state.currentIndex += 1;
          await startNextAccountInState(state);
          return { ok: true, accountCompleted: true };

        default:
          return { ok: false };
      }

      task.phase = nextPhase;
      task.phaseSeq += 1;
      task.phaseStartedAt = Date.now();
      task.navigatingToUrl = nextUrl || "";
      task.navigatingSince = nextUrl ? Date.now() : 0;
      task.networkRetryCount = 0;
      task.stepStates = {};
      state.currentStep = phaseToStepLabel(nextPhase, task.email);
      await setState(state);

      if (nextUrl) {
        var targetTabId = (sender && sender.tab && sender.tab.id) || state.activeTabId;
        if (targetTabId) {
          state.activeTabId = targetTabId;
          await chrome.tabs.update(targetTabId, { url: nextUrl, active: true });
        } else {
          await openOrReuseTab(state, nextUrl);
        }
        await setState(state);

        var kickRunId = state.runId;
        var kickSeq = task.phaseSeq;
        var kickTabId = state.activeTabId;
        if (kickTabId) {
          [450, 1200, 2500, 4200].forEach(function (delayMs) {
            var kickTimer = setTimeout(function () {
              getState().then(function (latest) {
                if (!latest.isRunning || !latest.currentTask) return;
                if (latest.runId !== kickRunId || latest.currentTask.phaseSeq !== kickSeq) return;
                ensureContentScriptAndKick(kickTabId, latest, 0);
              });
            }, delayMs);
            if (kickTimer && typeof kickTimer.unref === "function") kickTimer.unref();
          });
        }
      }

      return { ok: true, nextPhase: nextPhase, nextUrl: nextUrl };
    });
  }

  async function handlePhaseFailed(msg) {
    return withStateLock(async function () {
      var state = await getState();
      if (!state.isRunning || !state.currentTask) {
        return { ok: false, ignored: true };
      }
      if (msg.runId !== state.runId || msg.phaseSeq !== state.currentTask.phaseSeq) {
        return { ok: false, stale: true };
      }

      var task = state.currentTask;
      var reason = msg.reason || "Unknown error";
      appendLogToState(
        state,
        "[ERROR] Account failed [" + task.phase + "] (" + task.email + "): " + reason + " -> skipping to next email.",
        "error"
      );
      recordAccountResult(state, task, "Failed: " + reason);
      state.currentIndex += 1;
      await startNextAccountInState(state);
      return { ok: true };
    });
  }

  async function handleUpdateSubstate(msg) {
    return withStateLock(async function () {
      var state = await getState();
      if (!state.isRunning || !state.currentTask) return { ok: false };
      if (msg.runId !== state.runId || msg.phaseSeq !== state.currentTask.phaseSeq) {
        return { ok: false, stale: true };
      }

      var task = state.currentTask;
      if (msg.stepStates) {
        task.stepStates = Object.assign({}, task.stepStates, msg.stepStates);
      }
      if (msg.totpSecret) task.totpSecret = msg.totpSecret;
      if (msg.twoFAStatus) task.twoFAStatus = msg.twoFAStatus;
      if (msg.emailDeletedStatus) task.emailDeletedStatus = msg.emailDeletedStatus;
      if (msg.phone) {
        task.phone = msg.phone;
        task.phoneE164 = formatPhoneE164(task.dialCode, msg.phone);
      }
      if (msg.keepAlive) {
        task.networkExtendCount = (task.networkExtendCount || 0) + 1;
        if (task.networkExtendCount <= 12) {
          task.phaseStartedAt = Date.now();
        }
      }
      if (msg.usedOtp) {
        if (!Array.isArray(task.usedOtps)) task.usedOtps = [];
        if (task.usedOtps.indexOf(msg.usedOtp) === -1) {
          task.usedOtps.push(msg.usedOtp);
        }
      }
      if (msg.logText) {
        appendLogToState(state, msg.logText, msg.logLevel || "info");
      }
      if (msg.currentStep) {
        state.currentStep = msg.currentStep;
      }
      await setState(state);
      return { ok: true };
    });
  }

  async function handleRequestTabReload(msg, sender) {
    return withStateLock(async function () {
      var state = await getState();
      if (!state.isRunning || !state.currentTask) return { ok: false };
      if (msg.runId !== state.runId || msg.phaseSeq !== state.currentTask.phaseSeq) {
        return { ok: false, stale: true };
      }

      var task = state.currentTask;
      var now = Date.now();
      if (task.lastReloadAt && now - task.lastReloadAt < 8000) {
        return { ok: false, throttled: true };
      }
      task.networkRetryCount = (task.networkRetryCount || 0) + 1;
      if (task.networkRetryCount > 10) {
        return { ok: false, limitReached: true };
      }

      task.lastReloadAt = now;
      task.phaseStartedAt = now;
      var reason = msg.reason || "Network or loading stall";
      appendLogToState(
        state,
        "[RETRY] " + reason + " -> reloading current URL (" + task.networkRetryCount + "/10).",
        "warn"
      );
      state.currentStep = "reloading (" + task.networkRetryCount + "/10)";
      await setState(state);

      var tabId = (sender && sender.tab && sender.tab.id) || state.activeTabId;
      if (tabId && typeof chrome !== "undefined" && chrome.tabs) {
        try {
          var tab = await chrome.tabs.get(tabId);
          var expectedUrl = getExpectedUrlForPhase(task.phase);
          if (!tab || isBrowserErrorUrl(tab.url) || !isTabMatchingPhase(tab.url, task.phase, task)) {
            task.navigatingToUrl = expectedUrl;
            task.navigatingSince = now;
            await setState(state);
            await chrome.tabs.update(tabId, { url: expectedUrl, active: true });
          } else {
            await chrome.tabs.reload(tabId);
          }
        } catch (_) {}
      }
      return { ok: true };
    });
  }

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.tabs) {
    chrome.runtime.onInstalled.addListener(function () {
      getState().then(function (state) {
        if (state.isRunning) {
          state.isRunning = false;
          state.currentStep = "idle";
          setState(state);
        }
      });
    });

    chrome.tabs.onUpdated.addListener(function (tabId, changeInfo, tab) {
      if (changeInfo.status !== "complete" && !changeInfo.url) return;
      getState().then(function (state) {
        if (!state.isRunning || !state.currentTask) return;
        if (state.activeTabId && state.activeTabId !== tabId) return;
        var task = state.currentTask;
        var currentUrl = (tab && tab.url) || changeInfo.url || "";
        if (isBrowserErrorUrl(currentUrl)) {
          handleBrowserNetworkErrorTab(tabId, currentUrl);
          return;
        }
        var lowerUrl = String(currentUrl).toLowerCase();

        // Only allow Contact Points phone redirect completion when URL cleanly moved to /home/ (never checkpoint/two_factor)
        if (
          task.phase === PHASES.CONTACT_POINTS_PHONE &&
          task.stepStates &&
          task.stepStates.cpPhoneSubmitted &&
          lowerUrl.indexOf("accountscenter.meta.com") !== -1 &&
          lowerUrl.indexOf("/home") !== -1 &&
          lowerUrl.indexOf("checkpoint") === -1 &&
          lowerUrl.indexOf("challenge") === -1
        ) {
          handlePhaseComplete({
            runId: state.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq,
            payload: { phone: task.phone }
          }, { tab: { id: tabId } });
          return;
        }

        if (isTabMatchingPhase(currentUrl, task.phase, task)) {
          if (task.navigatingToUrl) {
            withStateLock(async function () {
              var latest = await getState();
              if (latest.isRunning && latest.currentTask && latest.currentTask.phaseSeq === task.phaseSeq) {
                latest.currentTask.navigatingToUrl = "";
                latest.currentTask.navigatingSince = 0;
                await setState(latest);
              }
            });
          }
          if (changeInfo.status === "complete" || changeInfo.url) {
            ensureContentScriptAndKick(tabId, state, changeInfo.status === "complete" ? 1 : 0);
          }
        }
      });
    });

    if (chrome.alarms) {
      chrome.alarms.onAlarm.addListener(function (alarm) {
        if (!alarm || alarm.name !== ALARM_WATCHDOG) return;
        withStateLock(async function () {
          var state = await getState();
          if (!state.isRunning || !state.currentTask) {
            chrome.alarms.clear(ALARM_WATCHDOG);
            return;
          }
          var task = state.currentTask;
          if (state.activeTabId) {
            try {
              var activeTab = await chrome.tabs.get(state.activeTabId);
              if (activeTab && isBrowserErrorUrl(activeTab.url)) {
                await handleBrowserNetworkErrorTab(state.activeTabId, activeTab.url);
                return;
              }
              if (activeTab && activeTab.status === "loading") {
                await ensureContentScriptAndKick(state.activeTabId, state, 1);
                var nowLoading = Date.now();
                if (!task.loadingWatchStart) task.loadingWatchStart = nowLoading;
                task.phaseStartedAt = nowLoading;
                if (nowLoading - task.loadingWatchStart > 50000) {
                  task.loadingWatchStart = nowLoading;
                  var expectedLoadingUrl = getExpectedUrlForPhase(task.phase);
                  task.navigatingToUrl = expectedLoadingUrl;
                  task.navigatingSince = nowLoading;
                  appendLogToState(state, "[RETRY] Tab loading >50s (" + task.phase + ") -> refreshing same URL.", "warn");
                  await setState(state);
                  await chrome.tabs.update(state.activeTabId, { url: expectedLoadingUrl, active: true }).catch(function () {});
                  return;
                }
                appendLogToState(state, "[WAIT] Browser tab still loading (" + task.phase + ") -> waiting patiently...", "info");
                await setState(state);
                return;
              }
              task.loadingWatchStart = 0;
              if (activeTab && activeTab.url && !isTabMatchingPhase(activeTab.url, task.phase, task)) {
                if (!isPendingNavigationStale(task, activeTab.url)) {
                  var expectedUrlForPhase = getExpectedUrlForPhase(task.phase);
                  task.phaseStartedAt = Date.now();
                  task.navigatingToUrl = expectedUrlForPhase;
                  task.navigatingSince = Date.now();
                  appendLogToState(
                    state,
                    "[GUARD] Tab URL mismatch for " + task.phase + " (" + activeTab.url + ") -> opening expected URL: " + expectedUrlForPhase,
                    "warn"
                  );
                  await setState(state);
                  await chrome.tabs.update(state.activeTabId, { url: expectedUrlForPhase, active: true }).catch(function () {});
                  return;
                }
              }
            } catch (_) {}
          }
          var elapsed = Date.now() - (task.phaseStartedAt || Date.now());
          if (elapsed > PHASE_TIMEOUT_MS) {
            appendLogToState(
              state,
              "[ERROR] Watchdog timeout in phase " + task.phase + " for " + task.email + " -> moving to next email.",
              "error"
            );
            recordAccountResult(state, task, "Timeout at " + task.phase);
            state.currentIndex += 1;
            await startNextAccountInState(state);
          } else if (state.activeTabId) {
            await ensureContentScriptAndKick(state.activeTabId, state, 1);
          }
        });
      });
    }

    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || !msg.type) return false;

      if (msg.type === "GET_STATE") {
        getState().then(function (state) {
          sendResponse({ ok: true, state: state });
        });
        return true;
      }

      if (msg.type === "SAVE_CONFIG") {
        withStateLock(async function () {
          var state = await getState();
          if (msg.password !== undefined) state.password = String(msg.password);
          if (msg.country !== undefined && COUNTRY_META[msg.country]) state.country = msg.country;
          if (msg.bulkText !== undefined) state.bulkText = String(msg.bulkText);
          await setState(state);
          return { ok: true, state: state };
        }).then(sendResponse);
        return true;
      }

      if (msg.type === "START_RUN") {
        handleStartRun(msg).then(sendResponse);
        return true;
      }

      if (msg.type === "STOP_RUN") {
        handleStopRun().then(sendResponse);
        return true;
      }

      if (msg.type === "CLEAR_VAULT") {
        withStateLock(async function () {
          var state = await getState();
          state.vault = [];
          state.completedCount = 0;
          appendLogToState(state, "Saved vault records cleared.", "warn");
          await setState(state);
          return { ok: true, state: state };
        }).then(sendResponse);
        return true;
      }

      if (msg.type === "CLEAR_LOGS") {
        withStateLock(async function () {
          var state = await getState();
          state.logs = [];
          await setState(state);
          return { ok: true, state: state };
        }).then(sendResponse);
        return true;
      }

      if (msg.type === "CLEAR_PASSWORD") {
        withStateLock(async function () {
          var state = await getState();
          state.password = "";
          await setState(state);
          return { ok: true, state: state };
        }).then(sendResponse);
        return true;
      }

      if (msg.type === "CONTENT_READY") {
        getState().then(function (state) {
          if (!state.isRunning || !state.currentTask) {
            sendResponse({ active: false, idle: true });
            return;
          }
          if (state.activeTabId && sender && sender.tab && sender.tab.id !== state.activeTabId) {
            sendResponse({ active: false, idle: true });
            return;
          }
          var senderUrl = (sender && sender.tab && sender.tab.url) || msg.url || "";
          if (senderUrl && !isTabMatchingPhase(senderUrl, state.currentTask.phase, state.currentTask)) {
            sendResponse({ active: false, wrongUrl: true });
            return;
          }
          sendResponse({
            active: true,
            runId: state.runId,
            password: state.password,
            country: state.country,
            task: state.currentTask
          });
        });
        return true;
      }

      if (msg.type === "CHECK_OTP_ONCE") {
        (async function () {
          var state = await getState();
          if (!state.isRunning || !state.currentTask || msg.runId !== state.runId) {
            sendResponse({ ok: false, aborted: true });
            return;
          }
          var found = await checkTempMailOtpOnce({
            email: msg.email || state.currentTask.email,
            knownMailIds: state.currentTask.knownMailIds || [],
            usedOtps: state.currentTask.usedOtps || [],
            allowFallbackToKnown: Boolean(msg.allowFallbackToKnown)
          });
          sendResponse(Object.assign({ ok: Boolean(found && found.code) }, found || {}));
        })();
        return true;
      }

      if (msg.type === "FETCH_OTP") {
        (async function () {
          var state = await getState();
          if (!state.isRunning || !state.currentTask || msg.runId !== state.runId) {
            sendResponse({ ok: false, aborted: true });
            return;
          }
          var targetRunId = state.runId;
          var targetPhaseSeq = state.currentTask.phaseSeq;
          var aborted = false;
          var stopCheckTimer = setInterval(function () {
            getState().then(function (latest) {
              if (!latest.isRunning || latest.runId !== targetRunId || !latest.currentTask || latest.currentTask.phaseSeq !== targetPhaseSeq) {
                aborted = true;
              }
            }).catch(function () {});
          }, 800);
          try {
            var res = await pollTempMailOtp({
              email: msg.email || state.currentTask.email,
              knownMailIds: state.currentTask.knownMailIds || [],
              usedOtps: state.currentTask.usedOtps || [],
              maxWaitMs: msg.maxWaitMs || 70000,
              intervalMs: 1100,
              shouldAbort: function () {
                return aborted;
              }
            });
            sendResponse(Object.assign({ ok: Boolean(res.code) }, res));
          } finally {
            clearInterval(stopCheckTimer);
          }
        })();
        return true;
      }

      if (msg.type === "GENERATE_TOTP") {
        generateTotp(msg.secret)
          .then(function (totp) {
            sendResponse({ ok: true, code: totp.code, remainingSec: totp.remainingSec });
          })
          .catch(function (err) {
            sendResponse({ ok: false, error: err && err.message ? err.message : "TOTP error" });
          });
        return true;
      }

      if (msg.type === "UPDATE_SUBSTATE") {
        handleUpdateSubstate(msg).then(sendResponse);
        return true;
      }

      if (msg.type === "REQUEST_TAB_RELOAD") {
        handleRequestTabReload(msg, sender).then(sendResponse);
        return true;
      }

      if (msg.type === "LOG_EVENT") {
        withStateLock(async function () {
          var state = await getState();
          appendLogToState(state, msg.text, msg.level || "info");
          await setState(state);
          return { ok: true };
        }).then(sendResponse);
        return true;
      }

      if (msg.type === "PHASE_COMPLETE") {
        handlePhaseComplete(msg, sender).then(sendResponse);
        return true;
      }

      if (msg.type === "PHASE_FAILED") {
        handlePhaseFailed(msg).then(sendResponse);
        return true;
      }

      return false;
    });
  }

  var exported = {
    URLS: URLS,
    PHASES: PHASES,
    COUNTRY_META: COUNTRY_META,
    createDefaultState: createDefaultState,
    parseBulkInput: parseBulkInput,
    generatePhoneForCountry: generatePhoneForCountry,
    stripHtmlToText: stripHtmlToText,
    extract8DigitOtp: extract8DigitOtp,
    isLikelyMetaMail: isLikelyMetaMail,
    fetchTempMailList: fetchTempMailList,
    fetchTempMailDetail: fetchTempMailDetail,
    checkTempMailOtpOnce: checkTempMailOtpOnce,
    pollTempMailOtp: pollTempMailOtp,
    decodeBase32: decodeBase32,
    generateTotp: generateTotp,
    createTaskForItem: createTaskForItem,
    phaseToStepLabel: phaseToStepLabel,
    isTabMatchingPhase: isTabMatchingPhase,
    handleStartRun: handleStartRun,
    handleStopRun: handleStopRun,
    handlePhaseComplete: handlePhaseComplete,
    handlePhaseFailed: handlePhaseFailed,
    handleUpdateSubstate: handleUpdateSubstate,
    handleRequestTabReload: handleRequestTabReload,
    ensureContentScriptAndKick: ensureContentScriptAndKick,
    isBrowserErrorUrl: isBrowserErrorUrl,
    getState: getState,
    setState: setState
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.MetaBgEngine = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
