(function (root) {
  "use strict";

  var forceAuthForm = false;
  var forceMainRunForm = false;
  var modalConfirmHandler = null;
  var currentState = null;
  var autoScrollEnabled = true;

  function byId(id) {
    return document.getElementById(id);
  }

  function sendRuntimeMessage(msg) {
    return new Promise(function (resolve) {
      if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false });
        return;
      }
      chrome.runtime.sendMessage(msg, function (resp) {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(resp || { ok: false });
      });
    });
  }

  function parseEmailCount(rawText) {
    var lines = String(rawText || "").split(/\r?\n/);
    var seen = Object.create(null);
    var count = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === "#") continue;
      var m = line.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (m) {
        var key = m[0].toLowerCase();
        if (!seen[key]) {
          seen[key] = true;
          count += 1;
        }
      }
    }
    return count;
  }

  function createBulkFieldBlock(prefix) {
    var wrapper = document.createElement("div");
    wrapper.id = prefix + "-bulk-wrapper";

    var head = document.createElement("div");
    head.style.display = "flex";
    head.style.alignItems = "center";
    head.style.justifyContent = "space-between";
    head.style.marginBottom = "6px";

    var label = document.createElement("label");
    label.setAttribute("for", prefix + "-bulk-emails");
    label.className = "field-label";
    label.style.marginBottom = "0";
    label.textContent = "Bulk Emails (one per line)";

    var rightGroup = document.createElement("div");
    rightGroup.style.display = "flex";
    rightGroup.style.alignItems = "center";
    rightGroup.style.gap = "6px";

    var badge = document.createElement("span");
    badge.id = prefix + "-bulk-count";
    badge.style.fontSize = "11px";
    badge.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace";
    badge.style.color = "#475569";
    badge.textContent = "0 emails";

    var uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.textContent = "Load .txt";
    uploadBtn.style.border = "1px solid #cbd5e1";
    uploadBtn.style.background = "#ffffff";
    uploadBtn.style.color = "#334155";
    uploadBtn.style.borderRadius = "6px";
    uploadBtn.style.padding = "2px 7px";
    uploadBtn.style.fontSize = "11px";
    uploadBtn.style.fontWeight = "600";
    uploadBtn.style.cursor = "pointer";

    var fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".txt,.csv,text/plain";
    fileInput.style.display = "none";

    uploadBtn.addEventListener("click", function () {
      fileInput.click();
    });

    fileInput.addEventListener("change", function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var content = String(reader.result || "");
        syncBulkValue(content, true);
      };
      reader.readAsText(file);
      fileInput.value = "";
    });

    rightGroup.appendChild(badge);
    rightGroup.appendChild(uploadBtn);
    rightGroup.appendChild(fileInput);
    head.appendChild(label);
    head.appendChild(rightGroup);

    var textarea = document.createElement("textarea");
    textarea.id = prefix + "-bulk-emails";
    textarea.className = "input";
    textarea.placeholder = "user1@mailto.plus\nuser2@mailto.plus|12025550199";
    textarea.style.height = "84px";
    textarea.style.minHeight = "68px";
    textarea.style.padding = "8px 10px";
    textarea.style.resize = "vertical";
    textarea.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, monospace";
    textarea.style.fontSize = "11.5px";
    textarea.style.lineHeight = "1.4";

    textarea.addEventListener("input", function () {
      syncBulkValue(textarea.value, true);
    });

    wrapper.appendChild(head);
    wrapper.appendChild(textarea);
    return wrapper;
  }

  function injectBulkInputs() {
    var authFields = byId("auth-form-fields");
    var authStartBtn = byId("auth-start-btn");
    if (authFields && authStartBtn && !byId("auth-bulk-wrapper")) {
      authFields.insertBefore(createBulkFieldBlock("auth"), authStartBtn);
    }

    var mainFields = byId("main-run-fields");
    var controls = mainFields ? mainFields.querySelector(".controls") : null;
    if (mainFields && controls && !byId("main-bulk-wrapper")) {
      mainFields.insertBefore(createBulkFieldBlock("main"), controls);
    }
  }

  function syncBulkValue(value, persist) {
    var val = String(value || "");
    var count = parseEmailCount(val);
    var authArea = byId("auth-bulk-emails");
    var mainArea = byId("main-bulk-emails");
    var authCount = byId("auth-bulk-count");
    var mainCount = byId("main-bulk-count");

    if (authArea && authArea.value !== val) authArea.value = val;
    if (mainArea && mainArea.value !== val) mainArea.value = val;
    var countLabel = count + (count === 1 ? " email" : " emails");
    if (authCount) authCount.textContent = countLabel;
    if (mainCount) mainCount.textContent = countLabel;

    if (persist) {
      sendRuntimeMessage({ type: "SAVE_CONFIG", bulkText: val });
    }
  }

  function showModal(options) {
    var overlay = byId("modal-overlay");
    var titleEl = byId("modal-title");
    var msgEl = byId("modal-message");
    var cancelBtn = byId("modal-cancel-btn");
    var confirmBtn = byId("modal-confirm-btn");
    if (!overlay) return;

    titleEl.textContent = options.title || "Confirm";
    msgEl.textContent = options.message || "";
    confirmBtn.textContent = options.confirmText || "Confirm";
    cancelBtn.textContent = options.cancelText || "Cancel";
    cancelBtn.classList.toggle("hidden", Boolean(options.hideCancel));

    confirmBtn.className = "modal-btn " + (options.variant === "green" ? "modal-btn-confirm-green" : "modal-btn-confirm-danger");
    modalConfirmHandler = typeof options.onConfirm === "function" ? options.onConfirm : null;
    overlay.classList.remove("hidden");
  }

  function hideModal() {
    var overlay = byId("modal-overlay");
    if (overlay) overlay.classList.add("hidden");
    modalConfirmHandler = null;
  }

  function appendFormattedLogMessage(msgSpan, rawText) {
    var text = String(rawText || "");
    var tagMatch = text.match(/^(\[(DETECT|INPUT|ACTION|VERIFY|RETRY|WAIT|GUARD|SUCCESS|ERROR)\])\s*([\s\S]*)$/);
    if (!tagMatch) {
      msgSpan.textContent = text;
      return;
    }

    var tagSpan = document.createElement("span");
    var tagKey = tagMatch[2].toLowerCase();
    tagSpan.className = "log-tag log-tag-" + tagKey;
    tagSpan.textContent = tagMatch[1];

    var restNode = document.createTextNode(" " + tagMatch[3]);
    msgSpan.appendChild(tagSpan);
    msgSpan.appendChild(restNode);
  }

  function renderLogs(logs) {
    var logArea = byId("log-area");
    var countPill = byId("log-count-pill");
    if (!logArea) return;

    var list = Array.isArray(logs) ? logs : [];
    if (countPill) {
      countPill.textContent = String(list.length);
    }

    var wasNearBottom = logArea.scrollHeight - logArea.scrollTop - logArea.clientHeight < 48;
    var previousScrollTop = logArea.scrollTop;

    logArea.textContent = "";

    if (!list.length) {
      var empty = document.createElement("div");
      empty.className = "log-empty";
      empty.textContent = "Waiting for logs...";
      logArea.appendChild(empty);
      return;
    }

    var frag = document.createDocumentFragment();
    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      var level = item.level || "info";
      if (level !== "success" && level !== "warn" && level !== "error") {
        level = "info";
      }

      var row = document.createElement("div");
      row.className = "log-entry level-" + level;

      var timeSpan = document.createElement("span");
      timeSpan.className = "log-time";
      timeSpan.textContent = "[" + (item.time || "--:--:--") + "]";

      var msgSpan = document.createElement("span");
      msgSpan.className = "log-msg text-" + level;
      appendFormattedLogMessage(msgSpan, item.text || "");

      row.appendChild(timeSpan);
      row.appendChild(msgSpan);
      frag.appendChild(row);
    }
    logArea.appendChild(frag);

    if (autoScrollEnabled || wasNearBottom) {
      logArea.scrollTop = logArea.scrollHeight;
    } else {
      logArea.scrollTop = previousScrollTop;
    }
  }

  function renderState(state) {
    if (!state) return;
    currentState = state;

    var vaultCount = Array.isArray(state.vault) ? state.vault.length : 0;
    var hasPassword = Boolean(state.password);

    var authScreen = byId("auth-screen");
    var mainScreen = byId("main-screen");
    var headerStatus = byId("header-status");

    var authSuccessPanel = byId("auth-success-panel");
    var authFormFields = byId("auth-form-fields");
    var mainSuccessPanel = byId("main-success-panel");
    var mainRunFields = byId("main-run-fields");

    var countrySelect = byId("country-select");
    var mainCountrySelect = byId("main-country-select");
    if (countrySelect && state.country) countrySelect.value = state.country;
    if (mainCountrySelect && state.country) mainCountrySelect.value = state.country;

    if (state.bulkText !== undefined) {
      var authArea = byId("auth-bulk-emails");
      var mainArea = byId("main-bulk-emails");
      var activeEl = document.activeElement;
      if (activeEl !== authArea && activeEl !== mainArea) {
        syncBulkValue(state.bulkText, false);
      }
    }

    var dlText = "Download XLSX (" + vaultCount + ")";
    var savedText = vaultCount + " Saved";

    if (byId("auth-success-count")) byId("auth-success-count").textContent = savedText;
    if (byId("auth-success-download-btn")) {
      byId("auth-success-download-btn").textContent = dlText;
      byId("auth-success-download-btn").disabled = vaultCount === 0;
    }
    if (byId("auth-success-delete-btn")) byId("auth-success-delete-btn").disabled = vaultCount === 0;

    if (byId("main-success-count")) byId("main-success-count").textContent = savedText;
    if (byId("main-success-download-btn")) {
      byId("main-success-download-btn").textContent = dlText;
      byId("main-success-download-btn").disabled = vaultCount === 0;
    }
    if (byId("main-success-delete-btn")) byId("main-success-delete-btn").disabled = vaultCount === 0;

    if (byId("download-credentials-btn")) {
      byId("download-credentials-btn").textContent = dlText;
      byId("download-credentials-btn").disabled = vaultCount === 0;
    }
    if (byId("delete-credentials-btn")) {
      byId("delete-credentials-btn").disabled = vaultCount === 0 || state.isRunning;
    }

    if (!hasPassword) {
      authScreen.classList.remove("hidden");
      mainScreen.classList.add("hidden");
      headerStatus.textContent = "Locked";
      headerStatus.className = "header-status";

      var showAuthSuccess = vaultCount > 0 && !forceAuthForm;
      authSuccessPanel.classList.toggle("hidden", !showAuthSuccess);
      authFormFields.classList.toggle("hidden", showAuthSuccess);
    } else {
      authScreen.classList.add("hidden");
      mainScreen.classList.remove("hidden");

      if (state.isRunning) {
        headerStatus.textContent = "Running";
        headerStatus.className = "header-status status-running";
      } else if (state.currentStep === "completed") {
        headerStatus.textContent = "Completed";
        headerStatus.className = "header-status status-completed";
      } else if (state.currentStep === "stopped") {
        headerStatus.textContent = "Stopped";
        headerStatus.className = "header-status status-stopped";
      } else {
        headerStatus.textContent = "Ready";
        headerStatus.className = "header-status";
      }

      if (byId("task-count")) {
        byId("task-count").textContent = "Completed: " + (state.completedCount || 0);
      }
      if (byId("current-step")) {
        byId("current-step").textContent = state.currentStep || "idle";
        byId("current-step").title = state.currentStep || "idle";
      }

      var startBtn = byId("start-btn");
      var stopBtn = byId("stop-btn");
      if (startBtn) startBtn.disabled = Boolean(state.isRunning);
      if (stopBtn) stopBtn.disabled = !state.isRunning;

      var showMainSuccess = !state.isRunning && state.currentStep === "completed" && vaultCount > 0 && !forceMainRunForm;
      mainSuccessPanel.classList.toggle("hidden", !showMainSuccess);
      mainRunFields.classList.toggle("hidden", showMainSuccess);
    }

    renderLogs(state.logs);
  }

  function exportVaultToXlsx(vault) {
    if (!Array.isArray(vault) || !vault.length) {
      showModal({
        title: "No Saved Records",
        message: "Complete at least one account task before exporting XLSX.",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
      return;
    }

    var headerOrder = [
      "email",
      "password",
      "country",
      "phone",
      "totpSecret",
      "twoFAStatus",
      "emailDeletedStatus",
      "status",
      "timestamp"
    ];

    var rows = vault.map(function (item) {
      return {
        email: item.email || "",
        password: item.password || "",
        country: item.country || "",
        phone: item.phone || "",
        totpSecret: item.totpSecret || "",
        twoFAStatus: item.twoFAStatus || "",
        emailDeletedStatus: item.emailDeletedStatus || "",
        status: item.status || "",
        timestamp: item.timestamp || ""
      };
    });

    var wb = root.XLSX.utils.book_new();
    var ws = root.XLSX.utils.json_to_sheet(rows, { header: headerOrder });
    root.XLSX.utils.book_append_sheet(wb, ws, "Accounts");
    var stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    root.XLSX.writeFile(wb, "meta_ai_accounts_" + stamp + ".xlsx");
  }

  function confirmDeleteVault() {
    var count = currentState && Array.isArray(currentState.vault) ? currentState.vault.length : 0;
    showModal({
      title: "Delete Vault Records",
      message: "Are you sure you want to delete all " + count + " saved account record(s)?",
      confirmText: "Delete",
      cancelText: "Cancel",
      variant: "danger",
      onConfirm: async function () {
        var resp = await sendRuntimeMessage({ type: "CLEAR_VAULT" });
        if (resp && resp.state) renderState(resp.state);
      }
    });
  }

  async function handleStartFromAuth() {
    var pwd = String((byId("password-input") && byId("password-input").value) || "").trim();
    var country = (byId("country-select") && byId("country-select").value) || "US";
    var bulkText = (byId("auth-bulk-emails") && byId("auth-bulk-emails").value) || "";

    if (!pwd) {
      showModal({
        title: "Account Password Required",
        message: "Please enter the Account Password before starting.",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
      return;
    }

    if (parseEmailCount(bulkText) === 0) {
      showModal({
        title: "Bulk Emails Required",
        message: "Please paste at least one pre-created email in Bulk Emails (no random emails are generated).",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
      return;
    }

    forceAuthForm = false;
    forceMainRunForm = true;
    autoScrollEnabled = true;
    var resp = await sendRuntimeMessage({
      type: "START_RUN",
      password: pwd,
      country: country,
      bulkText: bulkText
    });

    if (resp && resp.ok && resp.state) {
      renderState(resp.state);
    } else {
      showModal({
        title: "Unable to Start",
        message: (resp && resp.error) || "Check password and bulk email list.",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
    }
  }

  async function handleStartFromMain() {
    var country = (byId("main-country-select") && byId("main-country-select").value) || "US";
    var bulkText = (byId("main-bulk-emails") && byId("main-bulk-emails").value) || "";

    if (parseEmailCount(bulkText) === 0) {
      showModal({
        title: "Bulk Emails Required",
        message: "Please paste at least one pre-created email in Bulk Emails.",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
      return;
    }

    forceMainRunForm = true;
    autoScrollEnabled = true;
    var resp = await sendRuntimeMessage({
      type: "START_RUN",
      country: country,
      bulkText: bulkText
    });

    if (resp && resp.ok && resp.state) {
      renderState(resp.state);
    } else {
      showModal({
        title: "Unable to Start",
        message: (resp && resp.error) || "Could not start run.",
        confirmText: "OK",
        hideCancel: true,
        variant: "green"
      });
    }
  }

  function bindEvents() {
    var logArea = byId("log-area");
    if (logArea) {
      logArea.addEventListener("scroll", function () {
        var nearBottom = logArea.scrollHeight - logArea.scrollTop - logArea.clientHeight < 36;
        autoScrollEnabled = nearBottom;
      });
    }

    if (byId("scroll-bottom-btn")) {
      byId("scroll-bottom-btn").addEventListener("click", function () {
        autoScrollEnabled = true;
        var area = byId("log-area");
        if (area) area.scrollTop = area.scrollHeight;
      });
    }

    if (byId("clear-logs-btn")) {
      byId("clear-logs-btn").addEventListener("click", async function () {
        autoScrollEnabled = true;
        var resp = await sendRuntimeMessage({ type: "CLEAR_LOGS" });
        if (resp && resp.state) renderState(resp.state);
      });
    }

    if (byId("auth-show-form-btn")) {
      byId("auth-show-form-btn").addEventListener("click", function () {
        forceAuthForm = true;
        renderState(currentState);
      });
    }

    if (byId("main-show-run-btn")) {
      byId("main-show-run-btn").addEventListener("click", function () {
        forceMainRunForm = true;
        renderState(currentState);
      });
    }

    if (byId("auth-start-btn")) {
      byId("auth-start-btn").addEventListener("click", handleStartFromAuth);
    }

    if (byId("start-btn")) {
      byId("start-btn").addEventListener("click", handleStartFromMain);
    }

    if (byId("stop-btn")) {
      byId("stop-btn").addEventListener("click", async function () {
        var resp = await sendRuntimeMessage({ type: "STOP_RUN" });
        if (resp && resp.state) renderState(resp.state);
      });
    }

    if (byId("country-select")) {
      byId("country-select").addEventListener("change", function (ev) {
        var val = ev.target.value;
        if (byId("main-country-select")) byId("main-country-select").value = val;
        sendRuntimeMessage({ type: "SAVE_CONFIG", country: val });
      });
    }

    if (byId("main-country-select")) {
      byId("main-country-select").addEventListener("change", function (ev) {
        var val = ev.target.value;
        if (byId("country-select")) byId("country-select").value = val;
        sendRuntimeMessage({ type: "SAVE_CONFIG", country: val });
      });
    }

    if (byId("change-password-btn")) {
      byId("change-password-btn").addEventListener("click", async function () {
        forceAuthForm = true;
        var resp = await sendRuntimeMessage({ type: "CLEAR_PASSWORD" });
        if (byId("password-input")) byId("password-input").value = "";
        if (resp && resp.state) renderState(resp.state);
      });
    }

    ["auth-success-download-btn", "main-success-download-btn", "download-credentials-btn"].forEach(function (id) {
      var btn = byId(id);
      if (btn) {
        btn.addEventListener("click", function () {
          exportVaultToXlsx(currentState ? currentState.vault : []);
        });
      }
    });

    ["auth-success-delete-btn", "main-success-delete-btn", "delete-credentials-btn"].forEach(function (id) {
      var btn = byId(id);
      if (btn) {
        btn.addEventListener("click", confirmDeleteVault);
      }
    });

    if (byId("modal-cancel-btn")) {
      byId("modal-cancel-btn").addEventListener("click", hideModal);
    }

    if (byId("modal-confirm-btn")) {
      byId("modal-confirm-btn").addEventListener("click", async function () {
        var fn = modalConfirmHandler;
        hideModal();
        if (fn) await fn();
      });
    }

    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (msg) {
        if (msg && msg.type === "STATE_UPDATED" && msg.state) {
          renderState(msg.state);
        }
      });
    }

    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === "local" && changes.metaTaskState && changes.metaTaskState.newValue) {
          renderState(changes.metaTaskState.newValue);
        }
      });
    }
  }

  async function initPopup() {
    injectBulkInputs();
    bindEvents();
    var resp = await sendRuntimeMessage({ type: "GET_STATE" });
    if (resp && resp.state) {
      renderState(resp.state);
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initPopup);
    } else {
      initPopup();
    }
  }

  var exported = {
    parseEmailCount: parseEmailCount,
    injectBulkInputs: injectBulkInputs,
    renderState: renderState,
    exportVaultToXlsx: exportVaultToXlsx
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.MetaPopupController = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
