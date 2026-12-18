(function (root) {
  "use strict";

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

  var COUNTRY_LABELS = {
    US: { names: ["united states (+1)", "united states", "usa", "us (+1)"], dial: "+1" },
    CA: { names: ["canada (+1)", "canada", "ca (+1)"], dial: "+1" },
    BD: { names: ["bangladesh (+880)", "bangladesh", "bd (+880)"], dial: "+880" },
    JP: { names: ["japan (+81)", "japan", "jp (+81)"], dial: "+81" }
  };

  var TWO_FA_SETUP_DONE_PHRASES = [
    "your two-factor authentication is set up",
    "two-factor authentication is set up",
    "your two-factor authentication has been set up",
    "two-factor authentication has been turned on",
    "from now on, you'll use this every time you log in"
  ];

  var TWO_FA_ON_TOAST_PHRASES = [
    "the authentication app security method is on"
  ];

  var EMAIL_DELETED_PHRASES = [
    "email address deleted",
    "email address removed",
    "deleted email address",
    "you deleted",
    "email deleted",
    "mail deleted",
    "email address has been deleted",
    "email has been deleted",
    "contact deleted",
    "you've deleted",
    "deleted your email"
  ];

  var activeController = null;
  var lastHandledKey = "";
  var lastTaskKey = "";
  var highestSeenSeq = 0;
  var completedSeqKeys = Object.create(null);

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function norm(text) {
    return String(text || "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  }

  function normLower(text) {
    return norm(text).toLowerCase();
  }

  function hasHiddenAncestor(el) {
    var cur = el ? el.parentNode : null;
    while (cur && cur.tagName && cur.tagName !== "BODY" && cur.tagName !== "HTML") {
      if (cur.getAttribute && cur.getAttribute("aria-hidden") === "true") {
        return true;
      }
      var style = typeof getComputedStyle === "function" ? getComputedStyle(cur) : null;
      if (style) {
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
          return true;
        }
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function hasNonZeroBox(el) {
    if (typeof el.getBoundingClientRect !== "function") return true;
    var rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return true;
    var st = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    if (st && (st.display === "contents" || st.display === "inline") && el.children) {
      for (var i = 0; i < el.children.length; i++) {
        if (hasNonZeroBox(el.children[i])) return true;
      }
    }
    return false;
  }

  function isInteractiveTagOrRole(node) {
    if (!node || !node.tagName) return false;
    var tag = node.tagName;
    if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "LABEL") {
      return true;
    }
    var r = node.getAttribute ? node.getAttribute("role") : "";
    return (
      r === "button" ||
      r === "link" ||
      r === "menuitem" ||
      r === "menuitemradio" ||
      r === "menuitemcheckbox" ||
      r === "radio" ||
      r === "option"
    );
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    if (el.closest) {
      var disabledAnc = el.closest('[aria-disabled="true"]');
      if (disabledAnc && isInteractiveTagOrRole(disabledAnc)) return false;
    }
    var style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    if (style) {
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
        return false;
      }
    }
    if (hasHiddenAncestor(el)) return false;
    if (!hasNonZeroBox(el)) return false;
    return true;
  }

  function isElementDisplayedOnly(el) {
    if (!el || !el.isConnected) return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    var style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    if (style && (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0)) {
      return false;
    }
    if (hasHiddenAncestor(el)) return false;
    if (!hasNonZeroBox(el)) return false;
    return true;
  }

  function isSrOnlySpinner(el) {
    if (!el) return false;
    var style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    if (style) {
      if (style.clipPath === "inset(50%)" || (style.clip && style.clip.indexOf("rect(0") === 0)) {
        return true;
      }
      if (typeof el.getBoundingClientRect === "function") {
        var r = el.getBoundingClientRect();
        if (r.width <= 2 && r.height <= 2 && style.overflow === "hidden") {
          return true;
        }
      }
    }
    return false;
  }

  function getVisibleDialog(doc) {
    var d = doc || document;
    if (!d.querySelectorAll) return null;
    var rawDialogs = Array.prototype.slice.call(d.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
    var dialogs = rawDialogs.filter(function (dlg) {
      if (!isElementDisplayedOnly(dlg)) return false;
      var hasTxt = norm(dlg.innerText || dlg.textContent || "").length > 0;
      var hasUi = Boolean(dlg.querySelector && dlg.querySelector('input, button, [role="button"], [role="progressbar"], [data-visualcompletion="loading-state"]'));
      return hasTxt || hasUi;
    });
    return dialogs.length ? dialogs[dialogs.length - 1] : null;
  }

  function getDialogsAndRoot(doc) {
    return getVisibleDialog(doc) || (doc || document);
  }

  function hasActiveSpinner(doc) {
    var d = doc || document;
    var scope = getDialogsAndRoot(d) || d;
    var spinners = scope.querySelectorAll(
      '[role="progressbar"], [aria-busy="true"], [data-visualcompletion="loading-state"], [aria-label*="loading" i]'
    );
    for (var i = 0; i < spinners.length; i++) {
      if (isElementDisplayedOnly(spinners[i]) && !isSrOnlySpinner(spinners[i])) return true;
    }
    var statusNodes = scope.querySelectorAll('[role="status"]');
    for (var j = 0; j < statusNodes.length; j++) {
      if (!isElementDisplayedOnly(statusNodes[j]) || isSrOnlySpinner(statusNodes[j])) continue;
      var stTxt = normLower(statusNodes[j].innerText || statusNodes[j].textContent || "");
      if (stTxt.indexOf("loading") !== -1 || stTxt.indexOf("please wait") !== -1) {
        return true;
      }
    }
    return false;
  }

  function detectLoadingState(doc) {
    var d = doc || document;
    if (d.readyState === "loading") {
      return { loading: true, reason: "Document is still loading" };
    }
    if (hasActiveSpinner(d)) {
      return { loading: true, reason: "Page spinner or skeleton is loading" };
    }
    return { loading: false, reason: "" };
  }

  function isPageSettled(doc) {
    return !detectLoadingState(doc).loading;
  }

  function getBodyText(doc) {
    var d = doc || document;
    return norm(d.body ? (d.body.innerText || d.body.textContent || "") : "");
  }

  function getContainerText(container) {
    if (!container) return getBodyText(document);
    if (container === document) return getBodyText(document);
    return norm(container.innerText || container.textContent || "");
  }

  function textHasAny(haystackLower, patterns) {
    if (!haystackLower || !patterns || !patterns.length) return false;
    for (var i = 0; i < patterns.length; i++) {
      if (haystackLower.indexOf(String(patterns[i]).toLowerCase()) !== -1) return true;
    }
    return false;
  }

  function pageHasAnyText(patterns, doc) {
    var txt = getBodyText(doc).toLowerCase();
    return textHasAny(txt, patterns);
  }

  function containerHasAnyText(container, patterns) {
    var txt = getContainerText(container).toLowerCase();
    return textHasAny(txt, patterns);
  }

  function detectNetworkIssue(doc) {
    var d = doc || document;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return {
        hasIssue: true,
        reason: "Browser is offline (no internet connection)",
        needsTabReload: false,
        canRetryButton: false
      };
    }

    var href = "";
    try {
      href = typeof window !== "undefined" && window.location ? String(window.location.href || "").toLowerCase() : "";
    } catch (_) {}
    if (
      href.indexOf("chrome-error://") === 0 ||
      href.indexOf("edge-error://") === 0 ||
      href.indexOf("about:neterror") === 0
    ) {
      return {
        hasIssue: true,
        reason: "Browser network error page (" + href + ")",
        needsTabReload: true,
        canRetryButton: true
      };
    }

    var txt = getBodyText(d).toLowerCase();
    if (!txt) return { hasIssue: false };

    if (
      txt.indexOf("err_internet_disconnected") !== -1 ||
      txt.indexOf("err_name_not_resolved") !== -1 ||
      txt.indexOf("err_connection_timed_out") !== -1 ||
      txt.indexOf("err_connection_reset") !== -1 ||
      txt.indexOf("err_connection_refused") !== -1 ||
      txt.indexOf("err_network_changed") !== -1 ||
      txt.indexOf("err_timed_out") !== -1 ||
      txt.indexOf("err_ssl") !== -1 ||
      txt.indexOf("err_proxy") !== -1 ||
      txt.indexOf("err_tunnel") !== -1 ||
      txt.indexOf("err_aborted") !== -1 ||
      txt.indexOf("err_failed") !== -1 ||
      txt.indexOf("dns_probe") !== -1 ||
      txt.indexOf("this site can't be reached") !== -1 ||
      txt.indexOf("this page isn't working") !== -1 ||
      txt.indexOf("page isn't working") !== -1 ||
      txt.indexOf("no internet") !== -1 ||
      txt.indexOf("check your internet connection") !== -1 ||
      txt.indexOf("please check your internet") !== -1 ||
      txt.indexOf("you are offline") !== -1 ||
      txt.indexOf("unable to connect") !== -1 ||
      txt.indexOf("couldn't connect") !== -1 ||
      txt.indexOf("502 bad gateway") !== -1 ||
      txt.indexOf("503 service") !== -1 ||
      txt.indexOf("504 gateway") !== -1
    ) {
      return {
        hasIssue: true,
        reason: "Browser connection error detected",
        needsTabReload: true,
        canRetryButton: true
      };
    }

    if (
      txt.indexOf("no account found") !== -1 ||
      txt.indexOf("couldn't find your account") !== -1 ||
      txt.indexOf("account has been disabled") !== -1 ||
      txt.indexOf("you're temporarily blocked") !== -1 ||
      txt.indexOf("code you entered is incorrect") !== -1 ||
      txt.indexOf("this code isn't right") !== -1 ||
      txt.indexOf("enter a valid phone") !== -1 ||
      txt.indexOf("invalid phone") !== -1
    ) {
      return { hasIssue: false };
    }

    var hasTransientErrorText =
      txt.indexOf("network error") !== -1 ||
      txt.indexOf("connection lost") !== -1 ||
      txt.indexOf("slow connection") !== -1 ||
      txt.indexOf("request timed out") !== -1 ||
      txt.indexOf("timed out") !== -1 ||
      txt.indexOf("failed to fetch") !== -1 ||
      txt.indexOf("couldn't load") !== -1 ||
      txt.indexOf("unable to load") !== -1 ||
      txt.indexOf("check your network") !== -1 ||
      txt.indexOf("check your connection") !== -1;

    var hasSomethingWrong =
      txt.indexOf("something went wrong") !== -1 ||
      txt.indexOf("there was a problem") !== -1;

    if (hasTransientErrorText || hasSomethingWrong) {
      var retryBtn = findClickableByTexts(["Try again", "Retry", "Reload", "Refresh"], d, { ignoreNavNoise: true });
      if (hasTransientErrorText || retryBtn) {
        return {
          hasIssue: true,
          reason: hasTransientErrorText ? "Network/load error detected on page" : "Temporary page error with retry option",
          needsTabReload: !retryBtn,
          canRetryButton: Boolean(retryBtn)
        };
      }
    }

    return { hasIssue: false };
  }

  function createPhaseLogger(session) {
    var lastScreenKey = "";
    var lastScreenAt = 0;
    var lastWaitMsg = "";
    var lastWaitAt = 0;

    function emit(text, level, stepName) {
      sendMsg({
        type: "UPDATE_SUBSTATE",
        runId: session.runId,
        phaseSeq: session.task.phaseSeq,
        currentStep: stepName || undefined,
        logText: text,
        logLevel: level || "info"
      });
    }

    return {
      detect: function (screenInfo, extraDetail) {
        var now = Date.now();
        var key = screenInfo.screenId + "|" + (extraDetail || "");
        if (key === lastScreenKey && now - lastScreenAt < 8500) {
          return;
        }
        lastScreenKey = key;
        lastScreenAt = now;
        var dlgTag = screenInfo.hasDialog ? " [Dialog]" : "";
        var headingTag = screenInfo.heading ? (" \"" + screenInfo.heading.slice(0, 48) + "\"") : "";
        var extraTag = extraDetail ? (" — " + extraDetail) : "";
        emit("[DETECT] " + screenInfo.screenId + dlgTag + headingTag + extraTag, "info");
      },
      wait: function (reason, stepName) {
        var now = Date.now();
        if (reason === lastWaitMsg && now - lastWaitAt < 6500) return;
        lastWaitMsg = reason;
        lastWaitAt = now;
        emit("[WAIT] " + reason, "warn", stepName);
      },
      input: function (msg) {
        emit("[INPUT] " + msg, "info");
      },
      action: function (msg) {
        emit("[ACTION] " + msg, "info");
      },
      verify: function (msg) {
        emit("[VERIFY] " + msg, "success");
      },
      retry: function (msg) {
        emit("[RETRY] " + msg, "warn");
      },
      guard: function (msg) {
        emit("[GUARD] " + msg, "warn");
      },
      error: function (msg) {
        emit("[ERROR] " + msg, "error");
      }
    };
  }

  async function waitUntilReadyAndHandleNetwork(session, signal, tracker) {
    if (signal && signal.aborted) return { ready: false, aborted: true };
    var now = Date.now();
    if (!tracker.lastHeartbeatAt || now - tracker.lastHeartbeatAt > 15000) {
      tracker.lastHeartbeatAt = now;
      sendMsg({
        type: "UPDATE_SUBSTATE",
        runId: session.runId,
        phaseSeq: session.task.phaseSeq,
        keepAlive: true
      });
    }

    var net = detectNetworkIssue(document);
    if (net.hasIssue) {
      if (!tracker.lastNetLogAt || now - tracker.lastNetLogAt > 5000) {
        tracker.lastNetLogAt = now;
        await sendMsg({
          type: "UPDATE_SUBSTATE",
          runId: session.runId,
          phaseSeq: session.task.phaseSeq,
          keepAlive: true,
          currentStep: "network_waiting",
          logText: "[WARN] " + net.reason + " -> waiting & retrying without leaving page.",
          logLevel: "warn"
        });
      }
      if (net.canRetryButton && (!tracker.lastRetryClickAt || now - tracker.lastRetryClickAt > 3500) && (tracker.retryClicks || 0) < 4) {
        var retryBtn = findClickableByTexts(["Try again", "Retry", "Reload", "Refresh"], document, { ignoreNavNoise: true });
        if (retryBtn) {
          tracker.lastRetryClickAt = now;
          tracker.retryClicks = (tracker.retryClicks || 0) + 1;
          robustClick(retryBtn);
          await sleep(800);
          return { ready: false, networkIssue: true };
        }
      }
      if (net.needsTabReload && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        if (!tracker.lastReloadReqAt || now - tracker.lastReloadReqAt > 9000) {
          tracker.lastReloadReqAt = now;
          await sendMsg({
            type: "REQUEST_TAB_RELOAD",
            runId: session.runId,
            phaseSeq: session.task.phaseSeq,
            reason: net.reason
          });
        }
      }
      await sleep(900);
      return { ready: false, networkIssue: true };
    }

    var loadState = detectLoadingState(document);
    if (loadState.loading) {
      tracker.blankSince = 0;
      if (!tracker.loadingSince) {
        tracker.loadingSince = now;
      }
      var loadElapsed = now - tracker.loadingSince;
      if (loadElapsed > 8000 && (!tracker.lastLoadLogAt || now - tracker.lastLoadLogAt > 8000)) {
        tracker.lastLoadLogAt = now;
        await sendMsg({
          type: "UPDATE_SUBSTATE",
          runId: session.runId,
          phaseSeq: session.task.phaseSeq,
          keepAlive: true,
          currentStep: "browser_loading",
          logText: "[WAIT] " + loadState.reason + " (" + Math.round(loadElapsed / 1000) + "s) -> waiting...",
          logLevel: "warn"
        });
      }
      if (loadElapsed > 40000 && (!tracker.lastReloadReqAt || now - tracker.lastReloadReqAt > 15000)) {
        tracker.lastReloadReqAt = now;
        tracker.loadingSince = now;
        await sendMsg({
          type: "REQUEST_TAB_RELOAD",
          runId: session.runId,
          phaseSeq: session.task.phaseSeq,
          reason: "Browser loading stalled (>40s)"
        });
      }
      return { ready: false, loading: true };
    }

    var bodyTxtNow = getBodyText(document);
    if (!bodyTxtNow) {
      if (!tracker.blankSince) tracker.blankSince = now;
      if (now - tracker.blankSince > 20000 && (!tracker.lastReloadReqAt || now - tracker.lastReloadReqAt > 15000)) {
        tracker.lastReloadReqAt = now;
        tracker.blankSince = now;
        await sendMsg({
          type: "REQUEST_TAB_RELOAD",
          runId: session.runId,
          phaseSeq: session.task.phaseSeq,
          reason: "Blank page stall (>20s)"
        });
      }
      return { ready: false, loading: true };
    }

    tracker.blankSince = 0;
    tracker.loadingSince = 0;
    tracker.retryClicks = 0;
    return { ready: true };
  }

  function findVisibleInputs(selector, container) {
    var rootNode = container || document;
    var list = Array.prototype.slice.call(rootNode.querySelectorAll(selector));
    return list.filter(function (el) {
      return isVisible(el) && !el.readOnly;
    });
  }

  function findSmartInput(opts, container) {
    var rootNode = container || document;
    var selectors = (opts && opts.selectors) || [];
    for (var s = 0; s < selectors.length; s++) {
      var found = findVisibleInputs(selectors[s], rootNode);
      if (found.length) return found[0];
    }

    var allEditable = findVisibleInputs("input", rootNode).filter(function (el) {
      var t = String(el.type || "text").toLowerCase();
      if (t === "hidden" || t === "checkbox" || t === "radio" || t === "submit" || t === "button") return false;
      if (!opts.allowPassword && t === "password") return false;
      return true;
    });

    var labelTexts = (opts && opts.labelTexts) || [];
    if (labelTexts.length && allEditable.length) {
      for (var i = 0; i < allEditable.length; i++) {
        var inp = allEditable[i];
        var metaText = normLower(
          (inp.getAttribute("aria-label") || "") + " " +
          (inp.placeholder || "") + " " +
          (inp.name || "") + " " +
          (inp.id || "")
        );
        if (inp.id && rootNode.querySelectorAll) {
          var labels = Array.prototype.slice.call(rootNode.querySelectorAll("label"));
          for (var l = 0; l < labels.length; l++) {
            if (labels[l].getAttribute("for") === inp.id || (labels[l].htmlFor && labels[l].htmlFor === inp.id)) {
              metaText += " " + normLower(labels[l].innerText || labels[l].textContent || "");
            }
          }
        }
        var labelledBy = inp.getAttribute("aria-labelledby");
        if (labelledBy && typeof document !== "undefined" && document.getElementById) {
          var refIds = labelledBy.split(/\s+/);
          for (var r = 0; r < refIds.length; r++) {
            var refEl = refIds[r] ? document.getElementById(refIds[r]) : null;
            if (refEl) {
              metaText += " " + normLower(refEl.innerText || refEl.textContent || "");
            }
          }
        }
        if (inp.closest) {
          var wrapLabel = inp.closest("label");
          if (wrapLabel) {
            metaText += " " + normLower(wrapLabel.innerText || wrapLabel.textContent || "");
          }
        }
        var p = inp.parentNode;
        for (var depth = 0; depth < 3 && p; depth++) {
          var pText = normLower(p.innerText || p.textContent || "");
          if (pText && pText.length < 120) {
            metaText += " " + pText;
            break;
          }
          p = p.parentNode;
        }
        for (var lt = 0; lt < labelTexts.length; lt++) {
          if (metaText.indexOf(String(labelTexts[lt]).toLowerCase()) !== -1) {
            return inp;
          }
        }
      }
    }

    if (opts && opts.fallbackAnyEditable && allEditable.length) {
      return allEditable[0];
    }
    return null;
  }

  function isActualOtpCodeScreen(textLower) {
    var txt = normLower(textLower || "");
    if (!txt) return false;
    if (
      txt.indexOf("add phone number") !== -1 ||
      txt.indexOf("add a phone number") !== -1 ||
      txt.indexOf("add mobile number") !== -1 ||
      txt.indexOf("add a mobile number") !== -1 ||
      txt.indexOf("enter your phone number") !== -1 ||
      txt.indexOf("enter your mobile number") !== -1 ||
      txt.indexOf("send you a confirmation code") !== -1 ||
      txt.indexOf("we'll send you a confirmation code") !== -1
    ) {
      return false;
    }
    return (
      txt.indexOf("enter confirmation code") !== -1 ||
      txt.indexOf("enter the confirmation code") !== -1 ||
      txt.indexOf("confirm your mobile number") !== -1 ||
      txt.indexOf("confirm your phone number") !== -1 ||
      txt.indexOf("confirm your number") !== -1 ||
      txt.indexOf("enter the 6-digit code") !== -1 ||
      txt.indexOf("6-digit code we sent") !== -1 ||
      txt.indexOf("change phone number") !== -1 ||
      txt.indexOf("change mobile number") !== -1 ||
      txt.indexOf("resend code") !== -1
    );
  }

  function findPhoneInput(container) {
    var rootNode = container || document;
    var activeText = normLower(rootNode.innerText || rootNode.textContent || getBodyText(document));
    if (isActualOtpCodeScreen(activeText)) {
      return null;
    }
    var isPhoneScreen =
      activeText.indexOf("phone number") !== -1 ||
      activeText.indexOf("mobile number") !== -1 ||
      activeText.indexOf("enter your phone") !== -1 ||
      activeText.indexOf("add a mobile") !== -1 ||
      activeText.indexOf("add mobile number") !== -1 ||
      activeText.indexOf("add phone") !== -1 ||
      activeText.indexOf("add a phone") !== -1;
    var candidate = findSmartInput({
      selectors: [
        'input[type="tel"]',
        'input[inputmode="tel"]',
        'input[placeholder*="phone" i]',
        'input[aria-label*="phone" i]',
        'input[placeholder*="mobile" i]',
        'input[aria-label*="mobile" i]',
        'input[placeholder*="number" i]',
        'input[aria-label*="number" i]',
        'input[name*="phone" i]'
      ],
      labelTexts: ["phone", "mobile", "number"],
      fallbackAnyEditable: isPhoneScreen
    }, rootNode);
    if (candidate) {
      var cType = String(candidate.type || "").toLowerCase();
      var cMode = String(candidate.getAttribute("inputmode") || "").toLowerCase();
      var cMeta = normLower(
        (candidate.placeholder || "") + " " +
        (candidate.getAttribute("aria-label") || "") + " " +
        (candidate.name || "")
      );
      var explicitlyPhone = cType === "tel" || cMode === "tel" || cMeta.indexOf("phone") !== -1 || cMeta.indexOf("mobile") !== -1;
      if (!explicitlyPhone && (/\bcode\b/.test(cMeta) || cMeta.indexOf("otp") !== -1)) {
        return null;
      }
    }
    return candidate;
  }

  function setReactInput(el, value) {
    if (!el) return false;
    var strVal = String(value);
    try {
      el.focus();
    } catch (_) {}

    var proto = el.tagName === "TEXTAREA"
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    var descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, strVal);
    } else {
      el.value = strVal;
    }

    if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
      try {
        el._valueTracker.setValue("");
      } catch (_) {}
    }

    try {
      el.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, data: strVal, inputType: "insertText" }));
    } catch (_) {}
    try {
      el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, data: strVal, inputType: "insertText" }));
    } catch (_) {
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "a" }));
    return el.value === strVal;
  }

  function queryAllDeep(selector, rootNode) {
    var rootEl = rootNode || document;
    var results = Array.prototype.slice.call(rootEl.querySelectorAll(selector));
    try {
      var all = rootEl.querySelectorAll("*");
      for (var i = 0; i < all.length; i++) {
        if (all[i] && all[i].shadowRoot) {
          results = results.concat(queryAllDeep(selector, all[i].shadowRoot));
        }
      }
    } catch (_) {}
    return results;
  }

  function getSemanticClickRank(node) {
    if (!node || !node.tagName) return 0;
    var tag = node.tagName;
    var role = node.getAttribute ? node.getAttribute("role") : "";
    var hasPopup = node.getAttribute ? node.getAttribute("aria-haspopup") : null;
    if (
      tag === "BUTTON" ||
      (tag === "A" && node.getAttribute && node.getAttribute("href")) ||
      (tag === "INPUT" && (node.type === "submit" || node.type === "button")) ||
      role === "button" ||
      role === "link" ||
      role === "menuitem" ||
      role === "menuitemradio" ||
      role === "menuitemcheckbox" ||
      role === "radio" ||
      role === "option" ||
      Boolean(hasPopup)
    ) {
      return 4;
    }
    if (tag === "LABEL" || tag === "A" || (node.getAttribute && node.getAttribute("tabindex") === "0")) {
      return 3;
    }
    if (role === "listitem") {
      return 2;
    }
    if (node.getAttribute && node.getAttribute("tabindex") === "-1") {
      return 1;
    }
    return 0;
  }

  function resolveInteractiveTarget(el, skipClosest) {
    if (!el) return null;
    var target = el;
    if (!skipClosest) {
      if (getSemanticClickRank(el) <= 2 && el.querySelectorAll) {
        var innerBtns = Array.prototype.slice.call(
          el.querySelectorAll('button, [role="button"], [aria-haspopup], a[href], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="radio"], [role="option"]')
        ).filter(isVisible);
        if (innerBtns.length === 1) {
          var elTxt = normLower(el.innerText || el.textContent || "");
          var innerTxt = normLower(innerBtns[0].innerText || innerBtns[0].textContent || innerBtns[0].getAttribute("aria-label") || "");
          if (!elTxt || !innerTxt || elTxt === innerTxt || elTxt.indexOf(innerTxt) !== -1 || innerTxt.indexOf(elTxt) !== -1) {
            return innerBtns[0];
          }
        }
      }
      if (el.closest) {
        var primaryClosest = el.closest('button, [role="button"], [aria-haspopup], [role="link"], a[href], [role="radio"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], label, [tabindex="0"]');
        var closestTarget = primaryClosest || el.closest('[role="listitem"], [tabindex="-1"]');
        if (closestTarget && closestTarget !== el) {
          var cRole = closestTarget.getAttribute("role");
          var isDlg = cRole === "dialog" || cRole === "menu" || closestTarget.getAttribute("aria-modal") === "true";
          var clsTxtLen = normLower(closestTarget.innerText || closestTarget.textContent || "").length;
          if (!isDlg && clsTxtLen <= 240) {
            target = closestTarget;
          }
        }
      }
    }
    return target;
  }

  function findDeepestTextChild(el) {
    if (!el || !el.children || !el.children.length) return el;
    var baseTxt = normLower(el.innerText || el.textContent || "");
    if (!baseTxt) return el;
    var cur = el;
    for (var depth = 0; depth < 8; depth++) {
      var next = null;
      if (!cur.children || !cur.children.length) break;
      for (var i = 0; i < cur.children.length; i++) {
        var ch = cur.children[i];
        if (!isElementDisplayedOnly(ch)) continue;
        var chTxt = normLower(ch.innerText || ch.textContent || "");
        if (chTxt === baseTxt) {
          next = ch;
          break;
        }
      }
      if (!next) break;
      cur = next;
    }
    return cur;
  }

  function getElementCenter(el) {
    var cx = 0;
    var cy = 0;
    if (el && typeof el.getBoundingClientRect === "function") {
      try {
        var r = el.getBoundingClientRect();
        cx = Math.round(r.left + r.width / 2) || 0;
        cy = Math.round(r.top + r.height / 2) || 0;
      } catch (_) {}
    }
    return { x: cx, y: cy };
  }

  function robustClick(el, skipClosest) {
    if (!el) return false;
    var target = resolveInteractiveTarget(el, skipClosest) || el;

    try {
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    } catch (_) {}

    var inMenu = Boolean(target.closest && target.closest('[role="menu"], [role="listbox"]'));
    var tRole = target.getAttribute ? target.getAttribute("role") : "";
    if (!inMenu && tRole !== "menuitem" && tRole !== "menuitemradio" && tRole !== "menuitemcheckbox") {
      try {
        if (typeof target.focus === "function") {
          target.focus();
        }
      } catch (_) {}
    }

    var pt = getElementCenter(target);
    var cx = pt.x;
    var cy = pt.y;

    var pointerSteps = ["pointerover", "pointerdown", "mousedown", "pointerup", "mouseup"];
    for (var i = 0; i < pointerSteps.length; i++) {
      try {
        var evtOpts = {
          bubbles: true,
          cancelable: true,
          clientX: cx,
          clientY: cy,
          button: 0,
          buttons: (pointerSteps[i].indexOf("down") !== -1) ? 1 : 0,
          detail: 1,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          view: typeof window !== "undefined" ? window : undefined
        };
        var evt = pointerSteps[i].indexOf("pointer") === 0 && typeof PointerEvent !== "undefined"
          ? new PointerEvent(pointerSteps[i], evtOpts)
          : new MouseEvent(pointerSteps[i], evtOpts);
        target.dispatchEvent(evt);
      } catch (_) {}
    }
    try {
      if (typeof target.click === "function") {
        target.click();
      } else {
        target.dispatchEvent(new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: cx,
          clientY: cy,
          button: 0,
          detail: 1,
          view: typeof window !== "undefined" ? window : undefined
        }));
      }
    } catch (_) {}
    return true;
  }

  function smartTapElement(el, strategyIndex) {
    if (!el) return false;
    var mode = (strategyIndex || 0) % 4;
    var target = resolveInteractiveTarget(el, false) || el;

    if (mode === 0) {
      return robustClick(target, true);
    }

    try {
      if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    } catch (_) {}

    if (mode === 1) {
      try {
        if (typeof target.click === "function") {
          target.click();
        } else {
          target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
        }
      } catch (_) {}
      return true;
    }

    if (mode === 2) {
      var leaf = findDeepestTextChild(target) || target;
      var pt = getElementCenter(leaf);
      var hitTarget = leaf;
      try {
        if (typeof document !== "undefined" && typeof document.elementFromPoint === "function" && (pt.x > 0 || pt.y > 0)) {
          var atPt = document.elementFromPoint(pt.x, pt.y);
          if (atPt && (target.contains ? (target === atPt || target.contains(atPt)) : true)) {
            hitTarget = atPt;
          }
        }
      } catch (_) {}
      var touchSteps = ["pointerdown", "pointerup", "mousedown", "mouseup"];
      for (var i = 0; i < touchSteps.length; i++) {
        try {
          var tOpts = {
            bubbles: true,
            cancelable: true,
            clientX: pt.x,
            clientY: pt.y,
            button: 0,
            buttons: (touchSteps[i].indexOf("down") !== -1) ? 1 : 0,
            detail: 1,
            pointerId: 1,
            pointerType: touchSteps[i].indexOf("pointer") === 0 ? "touch" : "mouse",
            isPrimary: true,
            view: typeof window !== "undefined" ? window : undefined
          };
          var tEvt = touchSteps[i].indexOf("pointer") === 0 && typeof PointerEvent !== "undefined"
            ? new PointerEvent(touchSteps[i], tOpts)
            : new MouseEvent(touchSteps[i], tOpts);
          hitTarget.dispatchEvent(tEvt);
        } catch (_) {}
      }
      try {
        if (typeof hitTarget.click === "function") {
          hitTarget.click();
        } else {
          hitTarget.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y, button: 0, detail: 1 }));
        }
      } catch (_) {}
      return true;
    }

    try {
      if (typeof target.focus === "function") target.focus();
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", code: "Enter", keyCode: 13, which: 13 }));
      target.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, key: "Enter", code: "Enter", keyCode: 13, which: 13 }));
    } catch (_) {}
    return true;
  }

  var NAV_NOISE_TEXTS = [
    "password and security",
    "personal details",
    "your information",
    "connected experiences",
    "ad preferences",
    "meta pay",
    "account settings",
    "privacy policy",
    "learn more",
    "help center",
    "create new account",
    "use another account",
    "delete account",
    "delete profile",
    "deactivate"
  ];

  function isExcludedClickable(txt, aria, extraExcludes, ignoreNavNoise) {
    var hay = (txt + " " + aria).trim();
    if (!hay) return true;
    if (extraExcludes && extraExcludes.length) {
      for (var i = 0; i < extraExcludes.length; i++) {
        if (hay.indexOf(String(extraExcludes[i]).toLowerCase()) !== -1) return true;
      }
    }
    if (ignoreNavNoise) {
      for (var j = 0; j < NAV_NOISE_TEXTS.length; j++) {
        if (hay.indexOf(NAV_NOISE_TEXTS[j]) !== -1) return true;
      }
    }
    return false;
  }

  function findClickableByTexts(textList, container, opts) {
    var rootNode = container || document;
    var allowDisabled = opts && opts.allowDisabled;
    var excludeTexts = opts && opts.excludeTexts;
    var ignoreNavNoise = opts && opts.ignoreNavNoise;
    var selectors = 'button, [role="button"], [aria-haspopup], [role="link"], input[type="submit"], input[type="button"], a, label, [role="radio"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="listitem"], [tabindex="0"], [tabindex="-1"]';
    var nodes = queryAllDeep(selectors, rootNode);

    var candidates = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var nodeRole = node.getAttribute("role");
      if (nodeRole === "dialog" || node.getAttribute("aria-modal") === "true") continue;
      if (allowDisabled ? !isElementDisplayedOnly(node) : !isVisible(node)) continue;
      var txt = normLower(node.innerText || node.textContent || node.value || node.getAttribute("aria-label") || "");
      var aria = normLower(node.getAttribute("aria-label") || "");
      if (!txt) continue;
      if (isExcludedClickable(txt, aria, excludeTexts, ignoreNavNoise)) continue;

      for (var t = 0; t < textList.length; t++) {
        var needle = String(textList[t]).toLowerCase();
        if (txt === needle) {
          candidates.push({ node: node, score: 100 - t, len: txt.length, rank: getSemanticClickRank(node) });
          break;
        } else if (txt.indexOf(needle) !== -1) {
          candidates.push({ node: node, score: 50 - t, len: txt.length, rank: getSemanticClickRank(node) });
          break;
        }
      }
    }

    if (!candidates.length) {
      var fallbackNodes = Array.prototype.slice.call(rootNode.querySelectorAll('span, div, p'));
      for (var j = 0; j < fallbackNodes.length; j++) {
        var fb = fallbackNodes[j];
        if (allowDisabled ? !isElementDisplayedOnly(fb) : !isVisible(fb)) continue;
        var fbTxt = normLower(fb.innerText || fb.textContent || "");
        if (!fbTxt || fbTxt.length > 90) continue;
        if (isExcludedClickable(fbTxt, "", excludeTexts, ignoreNavNoise)) continue;
        for (var ft = 0; ft < textList.length; ft++) {
          var fNeedle = String(textList[ft]).toLowerCase();
          if (fbTxt === fNeedle || (fbTxt.indexOf(fNeedle) !== -1 && fbTxt.length <= fNeedle.length + 18)) {
            candidates.push({ node: fb, score: (fbTxt === fNeedle ? 40 : 20) - ft, len: fbTxt.length, rank: 0 });
            break;
          }
        }
      }
    }

    if (!candidates.length) return null;
    candidates.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (a.len !== b.len) return a.len - b.len;
      if (b.rank !== a.rank) return b.rank - a.rank;
      if (a.node && b.node) {
        if (typeof a.node.contains === "function" && a.node.contains(b.node)) return 1;
        if (typeof b.node.contains === "function" && b.node.contains(a.node)) return -1;
      }
      return 0;
    });
    return candidates[0].node;
  }

  function inspectButtonState(textList, container, opts) {
    var rootNode = container || document;
    var enabledBtn = findClickableByTexts(textList, rootNode, opts);
    var disabledBtn = null;
    if (!enabledBtn) {
      disabledBtn = findClickableByTexts(textList, rootNode, Object.assign({}, opts || {}, { allowDisabled: true }));
    }
    var target = enabledBtn || disabledBtn;
    return {
      exists: Boolean(target),
      isEnabled: Boolean(enabledBtn),
      isDisabled: Boolean(!enabledBtn && disabledBtn),
      btn: enabledBtn,
      disabledBtn: disabledBtn,
      label: target ? norm(target.innerText || target.textContent || target.value || target.getAttribute("aria-label") || "") : ""
    };
  }

  function findClickableContainingEmail(email, container, opts) {
    var rootNode = container || document;
    var targetLower = String(email || "").toLowerCase().replace(/\s+/g, "");
    if (!targetLower) return null;
    var atIdx = targetLower.indexOf("@");
    var localPart = atIdx > 0 ? targetLower.slice(0, atIdx) : "";
    var allowPartial = Boolean(opts && opts.allowPartial && localPart.length >= 4);
    var partialToken = localPart ? (localPart + "@") : "";

    var prioritySelectors = 'button, [role="button"], a, [role="link"], [role="listitem"], [tabindex="0"], label, div, span, p, b, strong';
    var nodes = queryAllDeep(prioritySelectors, rootNode);
    var matches = [];

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!isVisible(el) || !hasNonZeroBox(el)) continue;

      var txt = normLower(el.innerText || el.textContent || "");
      var aria = normLower(el.getAttribute("aria-label") || "");
      var compactHay = (txt + " " + aria).replace(/\s+/g, "");
      var hasExactMatch = compactHay.indexOf(targetLower) !== -1;
      var hasPartialMatch = !hasExactMatch && allowPartial && compactHay.indexOf(partialToken) !== -1;
      if (!hasExactMatch && !hasPartialMatch) continue;

      if (txt.indexOf("create new account") !== -1 || txt.indexOf("use another account") !== -1) continue;
      if (txt.indexOf("add new contact") !== -1 || txt.indexOf("see notification") !== -1 || txt.indexOf("use this info to log in") !== -1) continue;
      if (aria === "remove" || aria === "close" || aria === "dismiss" || aria.indexOf("remove account") !== -1) continue;
      if (txt === "×" || txt === "x") continue;

      var style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      var clickableAncestor = el.closest
        ? el.closest('button, [role="button"], a, [role="link"], [role="listitem"], [tabindex="0"], label')
        : null;
      if (style && style.pointerEvents === "none" && !clickableAncestor) continue;
      if (clickableAncestor) {
        var cAria = normLower(clickableAncestor.getAttribute("aria-label") || "");
        var cTxt = normLower(clickableAncestor.innerText || clickableAncestor.textContent || "");
        if (cAria === "remove" || cAria === "close" || cAria === "dismiss" || cAria.indexOf("remove account") !== -1) {
          continue;
        }
        if (cTxt.indexOf("add new contact") !== -1 || cTxt.indexOf("see notification") !== -1) {
          clickableAncestor = null;
        }
      }

      var chosen = el;
      var isExplicit = Boolean(clickableAncestor || getSemanticClickRank(el) >= 3);
      if (clickableAncestor && isVisible(clickableAncestor) && hasNonZeroBox(clickableAncestor)) {
        var ancLen = norm(clickableAncestor.innerText || clickableAncestor.textContent || "").length;
        if (ancLen <= 220) {
          var innerInteractive = clickableAncestor.querySelector
            ? Array.prototype.slice.call(clickableAncestor.querySelectorAll('button, [role="button"], a[href], [role="link"]')).filter(isVisible)
            : [];
          if (innerInteractive.length === 1) {
            var iiTxt = normLower(innerInteractive[0].innerText || innerInteractive[0].textContent || "");
            if (iiTxt.indexOf(targetLower) !== -1 || (partialToken && iiTxt.indexOf(partialToken) !== -1)) {
              chosen = innerInteractive[0];
              isExplicit = true;
            }
          } else if (!innerInteractive.length) {
            chosen = clickableAncestor;
            isExplicit = true;
          }
        }
      }

      if (!isVisible(chosen) || !hasNonZeroBox(chosen)) continue;
      var chosenStyle = typeof getComputedStyle === "function" ? getComputedStyle(chosen) : null;
      if (chosenStyle && chosenStyle.pointerEvents === "none") continue;

      var chosenTextLen = norm(chosen.innerText || chosen.textContent || "").length;
      if (chosenTextLen > 240) continue;
      matches.push({
        node: chosen,
        exact: hasExactMatch,
        isExplicit: isExplicit,
        rank: getSemanticClickRank(chosen),
        len: chosenTextLen
      });
    }

    if (!matches.length) return null;
    matches.sort(function (a, b) {
      if (a.exact !== b.exact) return a.exact ? -1 : 1;
      if (a.isExplicit !== b.isExplicit) return a.isExplicit ? -1 : 1;
      if (b.rank !== a.rank) return b.rank - a.rank;
      return a.len - b.len;
    });
    return matches[0].node;
  }

  function getVisibleHeadings(container) {
    var rootNode = container || document;
    if (!rootNode.querySelectorAll) return "";
    var hs = Array.prototype.slice.call(rootNode.querySelectorAll('h1, h2, h3, [role="heading"]')).filter(isElementDisplayedOnly);
    var out = [];
    for (var i = 0; i < hs.length; i++) {
      var t = norm(hs[i].innerText || hs[i].textContent || "");
      if (t && out.indexOf(t) === -1) out.push(t);
    }
    return out.join(" | ");
  }

  // Smart Screen & State Detector: URL + Heading/Body + Dialog/Modal + Inputs & Buttons + Errors/Spinner
  function detectScreenState(session) {
    var task = session && session.task ? session.task : {};
    var url = "";
    try {
      url = typeof window !== "undefined" && window.location ? String(window.location.href || "") : "";
    } catch (_) {}
    var urlLower = url.toLowerCase();

    var dialog = getVisibleDialog(document);
    var activeRoot = dialog || document;
    var hasDialog = Boolean(dialog);
    var heading = getVisibleHeadings(activeRoot);
    var rootText = getContainerText(activeRoot);
    var rootLower = rootText.toLowerCase();
    var bodyText = getBodyText(document);
    var bodyLower = bodyText.toLowerCase();
    var loading = detectLoadingState(document);
    var network = detectNetworkIssue(document);

    var editableInputs = findVisibleInputs("input", activeRoot).filter(function (el) {
      var t = String(el.type || "text").toLowerCase();
      return t !== "hidden" && t !== "checkbox" && t !== "radio" && t !== "submit" && t !== "button";
    });
    var passwordInputs = findVisibleInputs('input[type="password"]', activeRoot);
    var phoneInput = findPhoneInput(activeRoot);

    var screenId = "UNKNOWN";

    if (network.hasIssue) {
      screenId = "NETWORK_ERROR";
    } else if (loading.loading && !rootLower) {
      screenId = "LOADING";
    } else if (passwordInputs.length > 0 && !textHasAny(rootLower, ["create a new password"])) {
      screenId = "PASSWORD_REAUTH_MODAL";
    } else if (textHasAny(rootLower, ["save your login info"])) {
      screenId = "SAVE_LOGIN_INFO_MODAL";
    } else if (isCountryPickerScreenOpen(activeRoot) && !phoneInput) {
      screenId = "COUNTRY_PICKER_MODAL";
    } else if (urlLower.indexOf("auth.meta.com/language") !== -1) {
      screenId = "META_LANGUAGE_PAGE";
    } else if (urlLower.indexOf("muse.ai") !== -1) {
      if (textHasAny(bodyLower, ["join waitlist", "join the waitlist", "you're on the waitlist"])) {
        screenId = "MUSE_WAITLIST";
      } else if (
        textHasAny(bodyLower, ["confirm your age"]) &&
        textHasAny(bodyLower, ["choose a secure way to confirm your age", "take a video selfie", "upload id photos", "use a credit card", "add an instagram profile"])
      ) {
        screenId = "MUSE_CONFIRM_AGE";
      } else if (task.email && findClickableContainingEmail(task.email, document)) {
        screenId = "MUSE_EMAIL_SELECT";
      }
    } else if (urlLower.indexOf("auth.meta.com") !== -1) {
      if (
        textHasAny(bodyLower, ["confirm your age"]) &&
        textHasAny(bodyLower, ["choose a secure way to confirm your age", "take a video selfie", "upload id photos", "use a credit card", "add an instagram profile"])
      ) {
        screenId = "MUSE_CONFIRM_AGE";
      } else if (textHasAny(rootLower, ["create a new password"]) || (passwordInputs.length > 0 && textHasAny(bodyLower, ["create a new password"]))) {
        screenId = "CREATE_NEW_PASSWORD";
      } else if (textHasAny(rootLower, ["confirm your account", "enter that code", "we sent a code"])) {
        screenId = "FORGOT_PASSWORD_OTP";
      } else if (textHasAny(rootLower, ["choose a way to log in", "get code via email"])) {
        screenId = "FORGOT_PASSWORD_CHOOSE_WAY";
      } else if (textHasAny(rootLower, ["forgotten password", "forgot password"]) || editableInputs.length > 0) {
        screenId = "FORGOT_PASSWORD_EMAIL";
      }
    } else if (urlLower.indexOf("accountscenter.meta.com") !== -1) {
      if (textHasAny(rootLower, TWO_FA_SETUP_DONE_PHRASES)) {
        screenId = "TWO_FACTOR_SETUP_COMPLETE";
      } else if (textHasAny(rootLower, EMAIL_DELETED_PHRASES)) {
        screenId = "CONTACT_POINTS_DELETED_CONFIRM";
      } else if (textHasAny(rootLower, ["delete email?", "are you sure", "you'll no longer"])) {
        screenId = "CONTACT_POINTS_DELETE_CONFIRM";
      } else if (isActualOtpCodeScreen(rootLower)) {
        screenId = "TWO_FACTOR_PHONE_OTP";
      } else if (phoneInput) {
        screenId = urlLower.indexOf("contact_points") !== -1 ? "CONTACT_POINTS_ADD_PHONE" : "TWO_FACTOR_ADD_PHONE";
      } else if (textHasAny(rootLower, ["connect device", "device name"])) {
        screenId = "TWO_FACTOR_CONNECT_DEVICE";
      } else if (textHasAny(rootLower, ["get your code", "authentication app code"]) || (editableInputs.length > 0 && textHasAny(rootLower, ["6-digit", "authentication app", "authenticator"]))) {
        screenId = "TWO_FACTOR_APP_CODE";
      } else if (textHasAny(rootLower, ["instructions for setup", "scan this barcode", "scan the qr", "scan this qr", "copy the key"]) || Boolean(findClickableByTexts(["Enter code", "Copy key"], activeRoot, { allowDisabled: true }))) {
        screenId = "TWO_FACTOR_QR_SETUP";
      } else if (textHasAny(rootLower, ["choose how you want to receive", "help protect your account", "authentication app", "sms or whatsapp", "text message (sms)"])) {
        screenId = "TWO_FACTOR_METHOD_SELECT";
      } else if (findClickableByTexts(["Get started"], activeRoot, { allowDisabled: true })) {
        screenId = "TWO_FACTOR_GET_STARTED";
      } else if (findClickableByTexts(["Delete email", "Delete contact", "Remove email"], activeRoot, { excludeTexts: ["delete account", "delete profile"], ignoreNavNoise: true })) {
        screenId = "CONTACT_POINTS_EMAIL_DETAIL";
      } else if (findClickableByTexts(["Add mobile number", "Add a mobile number", "Add phone number", "Add a phone number"], document, { excludeTexts: ["email", "add new contact", "change phone"], ignoreNavNoise: true })) {
        screenId = "CONTACT_POINTS_ADD_TYPE_MENU";
      } else if (urlLower.indexOf("contact_points") !== -1 && textHasAny(bodyLower, ["contact info", "contact information", "add new contact"])) {
        screenId = "CONTACT_POINTS_LIST";
      } else if (textHasAny(rootLower, ["choose an account", "select an account", "select a profile", "choose a profile", "choose accounts", "select accounts"])) {
        screenId = "ACCOUNT_PICKER_SCREEN";
      } else if (textHasAny(bodyLower, ["login and security", "two-factor authentication"])) {
        screenId = "TWO_FACTOR_SETTINGS_MENU";
      }
    } else if (
      textHasAny(bodyLower, ["login and security"]) &&
      textHasAny(bodyLower, ["two-factor authentication"])
    ) {
      screenId = "TWO_FACTOR_SETTINGS_MENU";
    }

    return {
      screenId: screenId,
      url: url,
      urlLower: urlLower,
      hasDialog: hasDialog,
      activeRoot: activeRoot,
      heading: heading,
      rootText: rootText,
      rootLower: rootLower,
      bodyText: bodyText,
      bodyLower: bodyLower,
      loading: loading,
      network: network,
      editableInputs: editableInputs,
      passwordInputs: passwordInputs,
      phoneInput: phoneInput
    };
  }

  async function clickAndVerifyTransition(btn, label, session, logger, opts) {
    if (!btn) return { transitioned: false, reason: "Button missing" };
    var options = opts || {};
    var timeoutMs = options.timeoutMs || 1100;
    var strategy = options.strategy || 0;

    var beforeState = detectScreenState(session);
    var beforeScreen = beforeState.screenId;
    var beforeUrl = beforeState.urlLower;
    var beforeDialog = beforeState.hasDialog;
    var beforeTextLen = beforeState.rootText.length;

    logger.action("Clicked \"" + (label || norm(btn.innerText || btn.getAttribute("aria-label") || "button")) + "\"");
    smartTapElement(btn, strategy);

    var res = await waitForCondition(function () {
      if (!btn.isConnected || !isVisible(btn)) return "BTN_CHANGED";
      if (hasActiveSpinner(document)) return "SPINNER_ACTIVE";
      var nowState = detectScreenState(session);
      if (nowState.screenId !== beforeScreen) return "SCREEN_CHANGED";
      if (nowState.urlLower !== beforeUrl) return "URL_CHANGED";
      if (nowState.hasDialog !== beforeDialog) return "DIALOG_CHANGED";
      if (Math.abs(nowState.rootText.length - beforeTextLen) > 25) return "DOM_CHANGED";
      return false;
    }, timeoutMs, 75, options.signal);

    var transitioned = Boolean(res && res.ok);
    if (!transitioned) {
      logger.retry("Click on \"" + (label || "button") + "\" did not change screen yet");
    }
    return {
      transitioned: transitioned,
      changeReason: res && res.value ? res.value : "NO_CHANGE",
      afterState: detectScreenState(session)
    };
  }

  function stripTrailingUiGroup(groups) {
    var uiWords = { COPY: true, NEXT: true, CODE: true, DONE: true, BACK: true, SAVE: true, SCAN: true, HELP: true, META: true };
    var out = groups.slice();
    while (out.length > 4 && uiWords[out[out.length - 1]]) {
      out.pop();
    }
    return out;
  }

  function extractTotpSecretFromPage(doc) {
    var d = doc || document;
    var uriMatch = (d.body ? d.body.innerHTML : "").match(/otpauth:\/\/totp\/[^"'<\s]+secret=([A-Z2-7=]+)/i);
    if (uriMatch && uriMatch[1]) {
      return uriMatch[1].replace(/[^A-Z2-7]/gi, "").toUpperCase();
    }

    var els = queryAllDeep('code, pre, strong, span, div, p, input[readonly], textarea[readonly], [data-testid]', d);
    var best = "";
    var bestScore = -1;

    function considerCandidate(candidate, score) {
      if (!candidate || candidate.length < 10 || candidate.length > 64) return;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!isElementDisplayedOnly(el)) continue;
      var raw = el.value !== undefined && el.tagName === "INPUT"
        ? el.value
        : norm(el.innerText || el.textContent || "");
      if (!raw || raw.length > 260) continue;

      var isCodeOrReadonly = el.tagName === "CODE" || el.tagName === "PRE" || el.readOnly;
      var spacedMatch = raw.match(/\b([A-Z2-7]{4}(?:[\s-][A-Z2-7]{4}){3,15})\b/);
      if (!spacedMatch && isCodeOrReadonly) {
        var lowerSpaced = raw.match(/\b([a-z2-7]{4}(?:[\s-][a-z2-7]{4}){3,15})\b/);
        if (lowerSpaced) spacedMatch = lowerSpaced;
      }
      if (spacedMatch && spacedMatch[1]) {
        var rawMatched = spacedMatch[1].trim();
        var rawGroups = rawMatched.toUpperCase().split(/[\s-]+/).filter(Boolean);
        var cleanGroups = raw.trim() === rawMatched ? rawGroups : stripTrailingUiGroup(rawGroups);
        var cleanedSpaced = cleanGroups.join("");
        if (cleanedSpaced.length >= 16 && cleanedSpaced.length <= 64) {
          var isExactLeaf = raw.trim() === rawMatched;
          var hasSpacedDigit = /[2-7]/.test(cleanedSpaced);
          var isStdLen = cleanedSpaced.length === 16 || cleanedSpaced.length === 26 || cleanedSpaced.length === 32 || cleanedSpaced.length === 52 || cleanedSpaced.length === 64;
          var spScore = 200 + (isExactLeaf ? 120 : 0) + (isStdLen ? 40 : 0) + (hasSpacedDigit ? 30 : 0) + (isCodeOrReadonly ? 20 : 0) - Math.min(raw.length, 120);
          considerCandidate(cleanedSpaced, spScore);
        }
      }

      var compactMatch = raw.match(/\b([A-Z2-7]{10,64}={0,6})(?=\s|$)/);
      if (!compactMatch && isCodeOrReadonly) {
        var lowerCompact = raw.match(/\b([a-z2-7]{10,64}={0,6})(?=\s|$)/);
        if (lowerCompact) compactMatch = lowerCompact;
      }
      if (compactMatch && compactMatch[1]) {
        var rawCompact = compactMatch[1];
        var candidate = rawCompact.replace(/=/g, "").toUpperCase();
        var hasDigit = /[2-7]/.test(candidate);
        var hasPadding = rawCompact.indexOf("=") !== -1;
        var isStandalone = raw.trim() === rawCompact;
        var isStdCompactLen = candidate.length === 16 || candidate.length === 26 || candidate.length === 32 || candidate.length === 52 || candidate.length === 64;
        if (candidate.length >= 16 || ((isCodeOrReadonly || hasPadding) && candidate.length >= 10)) {
          var score = 50 + candidate.length + (hasDigit ? 25 : 0) + (isCodeOrReadonly ? 20 : 0) + (hasPadding ? 20 : 0) + (isStandalone ? 60 : 0) + (isStdCompactLen ? 25 : 0);
          if (hasDigit || hasPadding || isCodeOrReadonly || isStandalone) {
            considerCandidate(candidate, score);
          }
        }
      }
    }
    if (!best) {
      var fullText = norm(d.innerText || d.textContent || getBodyText(document));
      var fullSpaced = fullText.match(/\b([A-Z2-7]{4}(?:[\s-][A-Z2-7]{4}){3,15})\b/);
      if (fullSpaced && fullSpaced[1]) {
        var cleanFullGroups = stripTrailingUiGroup(fullSpaced[1].toUpperCase().split(/[\s-]+/).filter(Boolean));
        var cleanFull = cleanFullGroups.join("");
        if (cleanFull.length >= 16 && cleanFull.length <= 64) {
          return cleanFull;
        }
      }
    }
    return best;
  }

  function textMatchesCountry(textLower, cfg, countryCode) {
    if (!textLower) return false;
    var nameMatch = cfg.names.some(function (n) {
      return textLower.indexOf(n) !== -1;
    });
    if (nameMatch) return true;
    if (countryCode !== "US" && countryCode !== "CA" && textLower.indexOf(cfg.dial) !== -1) {
      return true;
    }
    return false;
  }

  function isCountryPickerScreenOpen(container) {
    var rootNode = container || getDialogsAndRoot(document);
    var txt = normLower(rootNode.innerText || rootNode.textContent || getBodyText(document));
    return (
      txt.indexOf("select your country") !== -1 ||
      txt.indexOf("select a country") !== -1 ||
      txt.indexOf("select country") !== -1 ||
      txt.indexOf("country code") !== -1 ||
      txt.indexOf("choose a country") !== -1
    );
  }

  function isCountryCorrectOnPhoneScreen(container, countryCode) {
    var rootNode = container || getDialogsAndRoot(document);
    var cfg = COUNTRY_LABELS[countryCode] || COUNTRY_LABELS.US;

    var selects = Array.prototype.slice.call(rootNode.querySelectorAll("select")).filter(isVisible);
    if (selects.length) {
      for (var i = 0; i < selects.length; i++) {
        var sel = selects[i];
        var chosenOpt = sel.options && sel.options[sel.selectedIndex];
        if (chosenOpt) {
          var chosenText = normLower(chosenOpt.textContent || chosenOpt.value || "");
          if (textMatchesCountry(chosenText, cfg, countryCode) || (chosenText.indexOf(cfg.dial) !== -1 && chosenText.indexOf(countryCode.toLowerCase()) !== -1)) {
            return true;
          }
          return false;
        }
      }
    }

    var rootLower = normLower(rootNode.innerText || rootNode.textContent || "");
    var dialBadgeMatch = rootLower.match(/([a-z][a-z\s.&'-]{1,40})\(\+\d{1,4}\)/);
    if (dialBadgeMatch) {
      return textMatchesCountry(dialBadgeMatch[0], cfg, countryCode);
    }

    if (/\(\+\d{1,4}\)/.test(rootLower)) {
      return textMatchesCountry(rootLower, cfg, countryCode);
    }

    return true;
  }

  async function pickCountryOptionAndSave(countryCode, pickerContainer, signal) {
    var cfg = COUNTRY_LABELS[countryCode] || COUNTRY_LABELS.US;
    var pickerRoot = pickerContainer || getDialogsAndRoot(document);
    var lookupList = (countryCode === "US" || countryCode === "CA") ? cfg.names : cfg.names.concat([cfg.dial]);
    var excludeList = ["select your country", "select a country", "select country", "country code", "choose a country", "search"];
    if (countryCode === "US") {
      excludeList.push("minor outlying", "virgin islands");
    }

    await waitForCondition(function () {
      var cur = getDialogsAndRoot(document);
      if (findSmartInput({
        selectors: ['input[type="search"]', 'input[placeholder*="search" i]', 'input[aria-label*="search" i]', 'input[placeholder*="country" i]', 'input[aria-label*="country" i]'],
        labelTexts: ["search", "country"],
        fallbackAnyEditable: false
      }, cur)) return true;
      return Boolean(findClickableByTexts(lookupList, cur, { ignoreNavNoise: true, excludeTexts: excludeList }));
    }, 2500, 100, signal);

    pickerRoot = getDialogsAndRoot(document);
    var searchInp = findSmartInput({
      selectors: [
        'input[type="search"]',
        'input[placeholder*="search" i]',
        'input[aria-label*="search" i]',
        'input[placeholder*="country" i]',
        'input[aria-label*="country" i]'
      ],
      labelTexts: ["search", "country"],
      fallbackAnyEditable: isCountryPickerScreenOpen(pickerRoot)
    }, pickerRoot);

    if (searchInp) {
      setReactInput(searchInp, countryCode === "US" ? "United States" : cfg.names[1] || cfg.names[0]);
      await sleep(360);
    }

    var optionTarget = findClickableByTexts(lookupList, pickerRoot, { ignoreNavNoise: true, excludeTexts: excludeList }) ||
      findClickableByTexts(lookupList, document, { ignoreNavNoise: true, excludeTexts: excludeList });

    if (optionTarget) {
      robustClick(optionTarget);
      await sleep(120);

      var scanNode = optionTarget.closest
        ? (optionTarget.closest('label, [role="radio"], [role="listitem"], [role="button"]') || optionTarget)
        : optionTarget;
      for (var depth = 0; depth < 3 && scanNode; depth++) {
        if (scanNode.querySelectorAll) {
          var radiosInRow = scanNode.querySelectorAll('input[type="radio"], [role="radio"]');
          if (radiosInRow.length === 1) {
            var radioEl = radiosInRow[0];
            if (radioEl && radioEl !== optionTarget) {
              var isChecked = radioEl.checked || radioEl.getAttribute("aria-checked") === "true";
              if (!isChecked) {
                robustClick(radioEl, true);
              }
            }
            break;
          }
          if (radiosInRow.length > 1) {
            break;
          }
        }
        scanNode = scanNode.parentNode;
      }

      await waitForCondition(function () {
        var curRoot = getDialogsAndRoot(document);
        if (!isCountryPickerScreenOpen(curRoot) && findPhoneInput(curRoot)) return true;
        return Boolean(
          findClickableByTexts(["Save", "Confirm", "Done", "Apply"], curRoot, { ignoreNavNoise: true }) ||
          findClickableByTexts(["Save", "Confirm", "Done", "Apply"], document, { ignoreNavNoise: true })
        );
      }, 2200, 100, signal);

      var postRoot = getDialogsAndRoot(document);
      if (isCountryPickerScreenOpen(postRoot) || !findPhoneInput(postRoot)) {
        var saveCountryBtn = findClickableByTexts(["Save", "Confirm", "Done", "Apply"], postRoot, { ignoreNavNoise: true }) ||
          findClickableByTexts(["Save", "Confirm", "Done", "Apply"], document, { ignoreNavNoise: true });
        if (saveCountryBtn) {
          robustClick(saveCountryBtn);
          await waitForCondition(function () {
            var afterRoot = getDialogsAndRoot(document);
            return !isCountryPickerScreenOpen(afterRoot) && Boolean(findPhoneInput(afterRoot));
          }, 3500, 100, signal);
        }
      }
      return true;
    }
    return false;
  }

  async function selectCountryInUI(countryCode, container, signal) {
    var cfg = COUNTRY_LABELS[countryCode] || COUNTRY_LABELS.US;
    var rootNode = container || document;

    if (isCountryPickerScreenOpen(rootNode) && !findPhoneInput(rootNode)) {
      return pickCountryOptionAndSave(countryCode, rootNode, signal);
    }

    var selects = Array.prototype.slice.call(rootNode.querySelectorAll("select")).filter(isVisible);
    for (var i = 0; i < selects.length; i++) {
      var sel = selects[i];
      for (var o = 0; o < sel.options.length; o++) {
        var optText = normLower(sel.options[o].textContent || sel.options[o].value);
        if (textMatchesCountry(optText, cfg, countryCode) || (optText.indexOf(cfg.dial) !== -1 && optText.indexOf(countryCode.toLowerCase()) !== -1)) {
          sel.selectedIndex = o;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }
      }
    }

    if (isCountryCorrectOnPhoneScreen(rootNode, countryCode)) {
      return true;
    }

    var rootLower = normLower(rootNode.innerText || rootNode.textContent || "");
    var pickerBtn = null;
    if (/\(\+\d{1,4}\)/.test(rootLower)) {
      var changeBtn = findClickableByTexts(
        ["Change", "Change country", "Change country code"],
        rootNode,
        { excludeTexts: ["change phone", "change email", "change password"], ignoreNavNoise: true }
      );
      if (changeBtn) {
        pickerBtn = changeBtn;
      }
    }

    if (!pickerBtn) {
      var dialBtns = Array.prototype.slice.call(rootNode.querySelectorAll('button, [role="button"], [role="combobox"], a')).filter(isVisible);
      for (var b = 0; b < dialBtns.length; b++) {
        var bText = normLower(dialBtns[b].innerText || dialBtns[b].textContent || dialBtns[b].getAttribute("aria-label") || "");
        if (/\+\d{1,3}/.test(bText) || bText.indexOf("country") !== -1 || bText.indexOf("region") !== -1) {
          if (textMatchesCountry(bText, cfg, countryCode)) {
            return true;
          }
          pickerBtn = dialBtns[b];
          break;
        }
      }
    }

    if (!pickerBtn) {
      return isCountryCorrectOnPhoneScreen(rootNode, countryCode);
    }

    robustClick(pickerBtn);

    await waitForCondition(function () {
      var curRoot = getDialogsAndRoot(document);
      return isCountryPickerScreenOpen(curRoot);
    }, 4500, 100, signal);

    return pickCountryOptionAndSave(countryCode, getDialogsAndRoot(document), signal);
  }

  async function waitForCondition(predicateFn, timeoutMs, intervalMs, signal) {
    var start = Date.now();
    var stepMs = intervalMs || 150;

    return new Promise(function (resolve) {
      var settled = false;
      var observer = null;
      var timer = null;
      var poller = null;

      function finish(val) {
        if (settled) return;
        settled = true;
        if (observer) try { observer.disconnect(); } catch (_) {}
        if (timer) clearTimeout(timer);
        if (poller) clearInterval(poller);
        resolve(val);
      }

      function check() {
        if (signal && signal.aborted) {
          finish({ aborted: true });
          return;
        }
        try {
          var res = predicateFn();
          if (res) {
            finish({ ok: true, value: res });
            return;
          }
        } catch (_) {}
        if (Date.now() - start >= (timeoutMs || 30000)) {
          finish({ ok: false, timedOut: true });
        }
      }

      if (typeof MutationObserver !== "undefined" && document.documentElement) {
        observer = new MutationObserver(check);
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true
        });
      }

      poller = setInterval(check, stepMs);
      timer = setTimeout(check, (timeoutMs || 30000) + 20);
      check();
    });
  }

  function sendMsg(payload) {
    if (payload && (payload.type === "PHASE_COMPLETE" || payload.type === "PHASE_FAILED") && payload.runId && payload.phaseSeq) {
      var doneTaskKey = payload.email ? (payload.runId + ":" + payload.email) : lastTaskKey;
      if (doneTaskKey && doneTaskKey.indexOf(payload.runId + ":") === 0) {
        completedSeqKeys[doneTaskKey + ":" + payload.phaseSeq] = true;
      }
    }
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(payload, function (resp) {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({});
            return;
          }
          resolve(resp || {});
        });
      } catch (_) {
        resolve({});
      }
    });
  }

  async function handlePasswordReauthIfPresent(session, signal, logger) {
    if (signal && signal.aborted) return false;
    var activeContainer = getDialogsAndRoot(document);
    var pwdInputs = findVisibleInputs('input[type="password"]', activeContainer);
    if (!pwdInputs.length) {
      pwdInputs = findVisibleInputs('input[type="password"]', document);
      if (pwdInputs.length) activeContainer = document;
    }
    if (!pwdInputs.length) return false;

    var bodyLower = normLower(activeContainer.innerText || activeContainer.textContent || getBodyText(document));
    if (bodyLower.indexOf("create a new password") !== -1) return false;

    if (logger) logger.detect(detectScreenState(session), "Password re-authentication requested");
    var pwdInput = pwdInputs[0];
    if (pwdInput.value !== session.password) {
      setReactInput(pwdInput, session.password);
      if (logger) logger.input("Auto-entered Account Password for re-auth");
      await sleep(120);
    }

    await waitForCondition(function () {
      var cur = getDialogsAndRoot(document);
      return Boolean(
        findClickableByTexts(["Continue", "Confirm", "Submit", "Delete", "Next", "Log in"], cur) ||
        findClickableByTexts(["Continue", "Confirm", "Submit", "Delete", "Next", "Log in"], document)
      );
    }, 2500, 80, signal);

    var submitBtn = findClickableByTexts(
      ["Continue", "Confirm", "Submit", "Delete", "Next", "Log in"],
      getDialogsAndRoot(document)
    ) || findClickableByTexts(
      ["Continue", "Confirm", "Submit", "Delete", "Next", "Log in"],
      document
    );
    if (submitBtn) {
      if (logger) logger.action("Clicked \"" + norm(submitBtn.innerText || "Continue") + "\" for password re-auth");
      robustClick(submitBtn);
      await waitForCondition(function () {
        return !hasActiveSpinner(document) && (!pwdInput.isConnected || !isVisible(pwdInput));
      }, 15000, 110, signal);
      await sleep(180);
      return true;
    }
    return false;
  }

  async function runForgotPasswordPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var netState = {};

    while (!signal.aborted) {
      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (!readyCheck.ready) {
        await sleep(100);
        continue;
      }
      var sc = detectScreenState(session);
      logger.detect(sc);
      if (
        sc.screenId === "FORGOT_PASSWORD_CHOOSE_WAY" ||
        sc.screenId === "FORGOT_PASSWORD_OTP" ||
        sc.screenId === "CREATE_NEW_PASSWORD" ||
        pageHasAnyText(["choose a way to log in", "confirm your account", "create a new password"])
      ) {
        break;
      }
      var readyEmailInput = findSmartInput({
        selectors: ['input[placeholder*="email" i]', 'input[aria-label*="email" i]', 'input[placeholder*="mobile" i]', 'input[aria-label*="mobile" i]', 'input[name*="email" i]', 'input[type="email"]', 'input[type="text"]'],
        labelTexts: ["email", "mobile"],
        fallbackAnyEditable: true
      }, document);
      if (readyEmailInput) break;
      await sleep(100);
    }

    if (signal.aborted) return;

    if (pageHasAnyText(["choose a way to log in", "get code via email", "confirm your account", "create a new password"])) {
      logger.verify("Already past Forgot Password entry screen -> moving to OTP/Password phase");
      var skipResp = await sendMsg({
        type: "PHASE_COMPLETE",
        runId: session.runId,
        phase: task.phase,
        phaseSeq: task.phaseSeq
      });
      if (skipResp && skipResp.executeSession && skipResp.executeSession.task) {
        setTimeout(function () {
          executePhase(skipResp.executeSession);
        }, 25);
      }
      return;
    }

    var emailInput = findSmartInput({
      selectors: ['input[placeholder*="email" i]', 'input[aria-label*="email" i]', 'input[placeholder*="mobile" i]', 'input[aria-label*="mobile" i]', 'input[name*="email" i]', 'input[type="email"]', 'input[type="text"]'],
      labelTexts: ["email", "mobile"],
      fallbackAnyEditable: true
    }, document);
    if (!emailInput) {
      logger.error("Forgot password email input not found");
      await sendMsg({
        type: "PHASE_FAILED",
        runId: session.runId,
        phaseSeq: task.phaseSeq,
        reason: "Forgot password email input not found"
      });
      return;
    }

    setReactInput(emailInput, task.email);
    logger.input("Entered recovery email: " + task.email);
    await sleep(120);

    var btnState = inspectButtonState(["Find account", "Forget", "Search", "Continue", "Next", "Submit"], document);
    if (!btnState.isEnabled) {
      await waitForCondition(function () {
        return inspectButtonState(["Find account", "Forget", "Search", "Continue", "Next", "Submit"], document).isEnabled;
      }, 2500, 90, signal);
      btnState = inspectButtonState(["Find account", "Forget", "Search", "Continue", "Next", "Submit"], document);
    }
    if (!btnState.btn) {
      logger.error("Find account / Continue button not found or remained disabled");
      await sendMsg({
        type: "PHASE_FAILED",
        runId: session.runId,
        phaseSeq: task.phaseSeq,
        reason: "Find account / Continue button not found"
      });
      return;
    }

    await clickAndVerifyTransition(btnState.btn, btnState.label, session, logger, { signal: signal, timeoutMs: 1200 });

    var transition = await waitForCondition(function () {
      if (detectNetworkIssue(document).hasIssue) return "NETWORK";
      if (pageHasAnyText(["no account found", "couldn't find your account", "try again later", "account has been disabled"])) {
        return "ERROR";
      }
      if (pageHasAnyText(["choose a way to log in", "get code via email", "try another way", "confirm your account", "enter code", "create a new password"])) {
        return "NEXT";
      }
      if (window.location.href.toLowerCase().indexOf("/forgot_password") === -1 && isPageSettled(document)) {
        return "NEXT";
      }
      return false;
    }, 25000, 90, signal);

    if (signal.aborted) return;

    if (transition.ok && transition.value === "NETWORK") {
      while (!signal.aborted) {
        var recoverCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
        if (recoverCheck.ready) {
          if (pageHasAnyText(["choose a way to log in", "get code via email", "try another way", "confirm your account", "enter code", "create a new password"])) {
            transition = { ok: true, value: "NEXT" };
            break;
          }
          if (findClickableByTexts(["Find account", "Forget", "Search", "Continue", "Next", "Submit"], document)) {
            return runForgotPasswordPhase(session, signal);
          }
        }
        await sleep(300);
      }
    }

    if (signal.aborted) return;

    if (!transition.ok || transition.value === "ERROR") {
      var failReason = transition.value === "ERROR" ? "Meta reported account not found or blocked" : "Forgot password submit timed out";
      logger.error(failReason);
      await sendMsg({
        type: "PHASE_FAILED",
        runId: session.runId,
        phaseSeq: task.phaseSeq,
        reason: failReason
      });
      return;
    }

    logger.verify("Transitioned from Forgot Password to next recovery step");
    var doneResp = await sendMsg({
      type: "PHASE_COMPLETE",
      runId: session.runId,
      phase: task.phase,
      phaseSeq: task.phaseSeq
    });
    if (doneResp && doneResp.executeSession && doneResp.executeSession.task) {
      setTimeout(function () {
        executePhase(doneResp.executeSession);
      }, 25);
    }
  }

  async function runOtpAndNewPasswordPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var otpFetchedForScreen = false;
    var resendTried = false;
    var passwordSubmitted = Boolean(task.stepStates && task.stepStates.passwordSubmitted);
    var chooseWayClicked = false;
    var savePromptSeenAt = 0;
    var netState = {};

    while (!signal.aborted) {
      await sleep(110);
      if (signal.aborted) return;

      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      var sc = detectScreenState(session);

      if (pageHasAnyText(["save your login info"])) {
        logger.detect(sc, "Save your login info modal");
        var saveDialogRoot = getDialogsAndRoot(document);
        if (!hasActiveSpinner(saveDialogRoot)) {
          var notNowBtn =
            findClickableByTexts(["Not now"], saveDialogRoot, { excludeTexts: ["save your login info"] }) ||
            findClickableByTexts(["Not now"], document, { excludeTexts: ["save your login info"] });
          if (notNowBtn) {
            await clickAndVerifyTransition(notNowBtn, "Not now", session, logger, { signal: signal });
            await sleep(220);
            continue;
          }
          if (!savePromptSeenAt) savePromptSeenAt = Date.now();
          if (Date.now() - savePromptSeenAt > 2400) {
            var saveFallbackBtn =
              findClickableByTexts(["Save"], saveDialogRoot, { excludeTexts: ["save your login info"] }) ||
              findClickableByTexts(["Save"], document, { excludeTexts: ["save your login info"] });
            if (saveFallbackBtn) {
              await clickAndVerifyTransition(saveFallbackBtn, "Save", session, logger, { signal: signal });
              await sleep(220);
              continue;
            }
          }
        }
      } else {
        savePromptSeenAt = 0;
      }

      if (!readyCheck.ready) continue;

      logger.detect(sc);

      if (pageHasAnyText(["no account found", "couldn't find your account", "you're temporarily blocked", "try again later"])) {
        logger.error("Meta blocked or rejected recovery");
        await sendMsg({
          type: "PHASE_FAILED",
          runId: session.runId,
          phaseSeq: task.phaseSeq,
          reason: "Meta blocked or rejected recovery"
        });
        return;
      }

      var onLangPage = String((window.location && window.location.href) || "").toLowerCase().indexOf("auth.meta.com/language") !== -1;

      if (passwordSubmitted) {
        var stillOnReset = pageHasAnyText(["create a new password", "new password", "save your login info", "confirm your account"]);
        if (!stillOnReset && !detectNetworkIssue(document).hasIssue && (onLangPage || isPageSettled(document))) {
          logger.verify("Password reset complete (" + (onLangPage ? "auth.meta.com/language" : "settled") + ")");
          await sendMsg({
            type: "PHASE_COMPLETE",
            runId: session.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq
          });
          return;
        }
        await sleep(120);
        continue;
      }

      var newPwdInput = findSmartInput({
        selectors: ['input[placeholder*="New password" i]', 'input[aria-label*="New password" i]', 'input[type="password"]'],
        labelTexts: ["new password", "password"],
        allowPassword: true,
        fallbackAnyEditable: pageHasAnyText(["create a new password"])
      }, document);
      if (pageHasAnyText(["create a new password"]) || newPwdInput) {
        if (newPwdInput) {
          setReactInput(newPwdInput, session.password);
          logger.input("Entered new Account Password on Create a new password screen");
          await sleep(120);
          var pwdBtnState = inspectButtonState(["Continue", "Save", "Submit", "Next"], document);
          if (!pwdBtnState.isEnabled) {
            await waitForCondition(function () {
              return inspectButtonState(["Continue", "Save", "Submit", "Next"], document).isEnabled;
            }, 2500, 80, signal);
            pwdBtnState = inspectButtonState(["Continue", "Save", "Submit", "Next"], document);
          }
          if (pwdBtnState.btn) {
            await clickAndVerifyTransition(pwdBtnState.btn, pwdBtnState.label, session, logger, { signal: signal });
            passwordSubmitted = true;
            await sendMsg({
              type: "UPDATE_SUBSTATE",
              runId: session.runId,
              phaseSeq: task.phaseSeq,
              stepStates: { passwordSubmitted: true },
              currentStep: "saving_new_password"
            });
            await sleep(260);
            continue;
          }
        }
      }

      if (pageHasAnyText(["choose a way to log in", "get code via email"]) && !pageHasAnyText(["confirm your account"])) {
        if (!chooseWayClicked) {
          var emailOption = findClickableByTexts(["Get code via email", task.email], document);
          if (emailOption) {
            robustClick(emailOption);
            logger.action("Selected \"Get code via email\"");
            await sleep(120);
          }
          var contBtn = findClickableByTexts(["Continue", "Next", "Send code"], document);
          if (contBtn) {
            await clickAndVerifyTransition(contBtn, norm(contBtn.innerText || "Continue"), session, logger, { signal: signal });
            chooseWayClicked = true;
            await sleep(240);
            continue;
          }
          var tryAnother = findClickableByTexts(["Try another way"], document);
          if (tryAnother) {
            await clickAndVerifyTransition(tryAnother, "Try another way", session, logger, { signal: signal });
            await sleep(240);
            continue;
          }
        }
      } else if (pageHasAnyText(["try another way"]) && !pageHasAnyText(["confirm your account", "enter that code", "we sent a code"])) {
        var tryWayBtn = findClickableByTexts(["Try another way"], document);
        if (tryWayBtn) {
          await clickAndVerifyTransition(tryWayBtn, "Try another way", session, logger, { signal: signal });
          await sleep(240);
          continue;
        }
      }

      var isConfirmScreen = pageHasAnyText(["confirm your account", "enter that code", "we sent a code"]);
      var codeInput = findSmartInput({
        selectors: [
          'input[aria-label*="Code" i]',
          'input[placeholder*="Code" i]',
          'input[name*="code" i]',
          'input[autocomplete="one-time-code"]',
          'input[inputmode="numeric"]'
        ],
        labelTexts: ["code"],
        fallbackAnyEditable: isConfirmScreen
      }, document);

      if (isConfirmScreen || codeInput) {
        if (pageHasAnyText(["code you entered is incorrect", "invalid code", "doesn't match"]) && otpFetchedForScreen) {
          logger.retry("OTP rejected by Meta -> requesting fresh OTP / Resend code");
          otpFetchedForScreen = false;
          if (!resendTried) {
            var resendBtn = findClickableByTexts(["Resend code"], document);
            if (resendBtn) {
              robustClick(resendBtn);
              resendTried = true;
              await sleep(600);
            }
          }
        }

        if (!otpFetchedForScreen && codeInput) {
          logger.wait("Polling tempmail.plus for 8-digit OTP (" + task.email + ")", "polling_tempmail_otp");

          var otpCode = "";
          var pollStart = Date.now();
          while (!signal.aborted && Date.now() - pollStart < 65000) {
            var checkResp = await sendMsg({
              type: "CHECK_OTP_ONCE",
              runId: session.runId,
              email: task.email,
              allowFallbackToKnown: Date.now() - pollStart > 15000
            });
            if (signal.aborted) return;
            if (checkResp && checkResp.aborted) return;
            if (checkResp && checkResp.code) {
              otpCode = checkResp.code;
              break;
            }
            await sleep(1000);
          }

          if (signal.aborted) return;

          if (!otpCode) {
            if (!resendTried) {
              var resendBtn2 = findClickableByTexts(["Resend code"], document);
              if (resendBtn2) {
                logger.retry("No OTP yet -> clicking Resend code");
                robustClick(resendBtn2);
                resendTried = true;
                await sleep(800);
                continue;
              }
            }
            logger.error("8-digit OTP not received on tempmail.plus");
            await sendMsg({
              type: "PHASE_FAILED",
              runId: session.runId,
              phaseSeq: task.phaseSeq,
              reason: "8-digit OTP not received on tempmail.plus"
            });
            return;
          }

          otpFetchedForScreen = true;
          var freshCodeInput = findSmartInput({
            selectors: [
              'input[aria-label*="Code" i]',
              'input[placeholder*="Code" i]',
              'input[name*="code" i]',
              'input[autocomplete="one-time-code"]',
              'input[inputmode="numeric"]'
            ],
            labelTexts: ["code"],
            fallbackAnyEditable: true
          }, document);

          if (freshCodeInput) {
            setReactInput(freshCodeInput, otpCode);
            if (freshCodeInput.value !== otpCode) {
              await sleep(80);
              setReactInput(freshCodeInput, otpCode);
            }
            logger.input("Entered 8-digit OTP: " + otpCode);
            await sendMsg({
              type: "UPDATE_SUBSTATE",
              runId: session.runId,
              phaseSeq: task.phaseSeq,
              usedOtp: otpCode
            });
            await sleep(110);
            var codeBtnState = inspectButtonState(["Continue", "Confirm", "Next", "Submit"], document);
            if (!codeBtnState.isEnabled) {
              await waitForCondition(function () {
                return inspectButtonState(["Continue", "Confirm", "Next", "Submit"], document).isEnabled;
              }, 2000, 80, signal);
              codeBtnState = inspectButtonState(["Continue", "Confirm", "Next", "Submit"], document);
            }
            if (codeBtnState.btn) {
              await clickAndVerifyTransition(codeBtnState.btn, codeBtnState.label, session, logger, { signal: signal });
              await sleep(280);
              continue;
            }
          }
        }
      }

      if (onLangPage && !detectNetworkIssue(document).hasIssue && (isPageSettled(document) || document.readyState !== "loading")) {
        logger.verify("Landed on auth.meta.com/language -> password reset verified");
        await sendMsg({
          type: "PHASE_COMPLETE",
          runId: session.runId,
          phase: task.phase,
          phaseSeq: task.phaseSeq
        });
        return;
      }
    }
  }

  async function runMuseAccessPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var lastEmailClickAt = 0;
    var clickAttempts = 0;
    var netState = {};
    var phaseStart = Date.now();

    while (!signal.aborted) {
      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (signal.aborted) return;

      var sc = detectScreenState(session);
      logger.detect(sc);

      var isWaitlistReady =
        pageHasAnyText(["join waitlist", "join the waitlist", "you're on the waitlist"]) &&
        (Boolean(findClickableByTexts(["Join waitlist"], document)) || pageHasAnyText(["you're on the waitlist"]));
      var isConfirmAgeReady =
        pageHasAnyText(["confirm your age"]) &&
        pageHasAnyText(["choose a secure way to confirm your age", "take a video selfie", "upload id photos", "use a credit card", "add an instagram profile"]);

      if (
        readyCheck.ready &&
        !readyCheck.networkIssue &&
        document.readyState === "complete" &&
        isPageSettled(document) &&
        (isWaitlistReady || isConfirmAgeReady)
      ) {
        logger.verify(
          isConfirmAgeReady
            ? "Confirm your age screen settled on muse.ai -> opening 2FA URL"
            : "Waitlist screen settled on muse.ai/access -> opening 2FA URL"
        );
        await sendMsg({
          type: "PHASE_COMPLETE",
          runId: session.runId,
          phase: task.phase,
          phaseSeq: task.phaseSeq
        });
        return;
      }

      if (!readyCheck.networkIssue) {
        var now = Date.now();
        var busyNow = hasActiveSpinner(document);
        var readyToClick = document.readyState !== "loading" && clickAttempts < 12 &&
          (clickAttempts === 0 || (!busyNow && now - lastEmailClickAt > 2800));
        if (readyToClick) {
          var emailCard = findClickableContainingEmail(task.email, document);
          if (emailCard) {
            lastEmailClickAt = now;
            clickAttempts += 1;
            await clickAndVerifyTransition(emailCard, task.email + " card (#" + clickAttempts + ")", session, logger, {
              strategy: clickAttempts % 2,
              signal: signal,
              timeoutMs: 1100
            });
          }
        }
      }

      if (Date.now() - phaseStart > 50000 && !netState.loadingSince && !detectNetworkIssue(document).hasIssue) {
        phaseStart = Date.now();
        logger.retry("Waiting >50s for Join waitlist on muse.ai -> refreshing");
        await sendMsg({
          type: "REQUEST_TAB_RELOAD",
          runId: session.runId,
          phaseSeq: task.phaseSeq,
          reason: "Waiting for Join waitlist on muse.ai -> refreshing"
        });
        await sleep(1200);
        continue;
      }

      await sleep(80);
    }
  }

  function hasStrictTwoFactorAlreadyOnText(textLower) {
    var txt = normLower(textLower || "");
    if (!txt) return false;
    var sanitized = txt
      .replace(/\b(?:when|if|once)\s+two-factor authentication is on\b/g, " ")
      .replace(/\btwo-factor authentication is on(?:e|ly)\b/g, " ");
    return /\b(?:two-factor authentication is on|2fa is on|your two-factor authentication has been set up)\b/.test(sanitized);
  }

  async function runTwoFactorStartPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var phoneSubmitted = Boolean(task.stepStates && task.stepStates.phoneSubmitted);
    var phoneSubmittedAt = phoneSubmitted ? Date.now() : 0;
    var phoneRetryCount = 0;
    var currentPhone = task.phone;
    var alreadyOnSince = 0;
    var twoFaMenuClickAttempts = 0;
    var lastTwoFaMenuClickAt = 0;
    var lastProgressAt = Date.now();
    var netState = {};

    while (!signal.aborted) {
      await sleep(110);
      if (signal.aborted) return;

      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (!readyCheck.ready) {
        alreadyOnSince = 0;
        var quickStartRoot = getDialogsAndRoot(document);
        var quickStartLower = normLower(quickStartRoot.innerText || quickStartRoot.textContent || getBodyText(document));
        var canActStartDespiteSpinner = Boolean(
          readyCheck.loading && (
            (phoneSubmitted && isActualOtpCodeScreen(quickStartLower)) ||
            (
              netState.loadingSince &&
              Date.now() - netState.loadingSince > 900 &&
              (
                findPhoneInput(quickStartRoot) ||
                findClickableByTexts(["Get started", "SMS or WhatsApp", "Text message (SMS)", "Two-factor authentication"], quickStartRoot, { ignoreNavNoise: true })
              )
            )
          )
        );
        if (!canActStartDespiteSpinner) {
          if (readyCheck.loading) {
            logger.wait("2FA page loading/skeleton active -> holding on 2FA URL", "waiting_2fa_load");
          }
          continue;
        }
      }

      if (await handlePasswordReauthIfPresent(session, signal, logger)) {
        alreadyOnSince = 0;
        continue;
      }

      var sc = detectScreenState(session);
      logger.detect(sc);

      var activeRoot = sc.activeRoot;
      var activeLower = sc.rootLower;
      var currentPhoneInput = sc.phoneInput;
      var otpPromptShown = isActualOtpCodeScreen(activeLower);
      var twoFAAlreadyOn = hasStrictTwoFactorAlreadyOnText(activeLower);
      var hasSetupControls = Boolean(
        findClickableByTexts(
          ["Get started", "SMS or WhatsApp", "Text message (SMS)", "Authentication app", "Authenticator app", "Add another method", "Additional methods"],
          activeRoot,
          { ignoreNavNoise: true }
        ) ||
        textHasAny(activeLower, ["choose an account", "select an account", "select a profile", "choose a profile", "help protect your account", "set up extra protection", "choose how you want to receive"])
      );

      // Guard: Never auto-skip TWO_FACTOR_START on a skeleton/loading/partially-hydrated page!
      if (!phoneSubmitted && !currentPhoneInput && !isCountryPickerScreenOpen(activeRoot)) {
        if (twoFAAlreadyOn && !hasSetupControls && isPageSettled(document) && document.readyState === "complete") {
          if (!alreadyOnSince) {
            alreadyOnSince = Date.now();
            logger.wait("Verifying 2FA active state before leaving 2FA page (4s stability check)...", "verifying_2fa_on");
          } else if (Date.now() - alreadyOnSince >= 4000) {
            logger.verify("Confirmed 2FA already active on settled 2FA page");
            await sendMsg({
              type: "PHASE_COMPLETE",
              runId: session.runId,
              phase: task.phase,
              phaseSeq: task.phaseSeq,
              payload: { phone: currentPhone, smsStepConfirmed: true }
            });
            return;
          }
          continue;
        } else {
          alreadyOnSince = 0;
        }
      } else {
        alreadyOnSince = 0;
      }

      if (phoneSubmitted) {
        var stillOnPhoneInput = Boolean(findPhoneInput(activeRoot));
        var hasPhoneError = pageHasAnyText(["enter a valid phone", "invalid phone", "couldn't send", "unable to send", "already registered"]);
        if (hasPhoneError && phoneRetryCount < 2) {
          phoneRetryCount += 1;
          phoneSubmitted = false;
          currentPhone = currentPhone.slice(0, -2) + String(10 + Math.floor(Math.random() * 89));
          logger.retry("Phone rejected by Meta -> retrying with adjusted number: " + currentPhone);
          await sleep(180);
          continue;
        }
        if (stillOnPhoneInput && Date.now() - phoneSubmittedAt > 4500) {
          var retryNextBtn = findClickableByTexts(["Next", "Continue", "Submit", "Send code"], activeRoot);
          if (retryNextBtn) {
            await clickAndVerifyTransition(retryNextBtn, "Retry Next", session, logger, { signal: signal });
            phoneSubmittedAt = Date.now();
            await sleep(280);
          }
          continue;
        }
        if (!stillOnPhoneInput && !isCountryPickerScreenOpen(activeRoot) && (otpPromptShown || (twoFAAlreadyOn && isPageSettled(document))) && (isPageSettled(document) || Date.now() - phoneSubmittedAt > 300)) {
          logger.verify("SMS/WhatsApp confirmation code screen reached -> moving to Contact Points");
          await sendMsg({
            type: "PHASE_COMPLETE",
            runId: session.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq,
            payload: { phone: currentPhone, smsStepConfirmed: true }
          });
          return;
        }
        continue;
      }

      if (isCountryPickerScreenOpen(activeRoot) && !currentPhoneInput) {
        lastProgressAt = Date.now();
        logger.action("Selecting country " + session.country + " in country picker");
        await pickCountryOptionAndSave(session.country, activeRoot, signal);
        await sleep(180);
        continue;
      }

      if (currentPhoneInput) {
        lastProgressAt = Date.now();
        if (!isCountryCorrectOnPhoneScreen(activeRoot, session.country)) {
          logger.action("Opening country picker to switch to " + session.country);
          await selectCountryInUI(session.country, activeRoot, signal);
          await sleep(150);
          continue;
        }

        var refreshedRoot = getDialogsAndRoot(document);
        if (!isCountryCorrectOnPhoneScreen(refreshedRoot, session.country) || isCountryPickerScreenOpen(refreshedRoot)) {
          await sleep(150);
          continue;
        }

        var refreshedPhoneInput = findPhoneInput(refreshedRoot);
        if (refreshedPhoneInput) {
          setReactInput(refreshedPhoneInput, currentPhone);
          if (refreshedPhoneInput.value !== currentPhone) {
            await sleep(80);
            setReactInput(refreshedPhoneInput, currentPhone);
          }
          logger.input("Entered 2FA SMS/WhatsApp number (" + session.country + "): " + currentPhone);
          await sleep(120);

          await waitForCondition(function () {
            return inspectButtonState(["Next", "Continue", "Submit", "Send code"], getDialogsAndRoot(document)).isEnabled;
          }, 2200, 80, signal);

          var nextBtnState = inspectButtonState(["Next", "Continue", "Submit", "Send code"], getDialogsAndRoot(document));
          if (nextBtnState.btn) {
            await clickAndVerifyTransition(nextBtnState.btn, nextBtnState.label, session, logger, { signal: signal });
            phoneSubmitted = true;
            phoneSubmittedAt = Date.now();
            await sendMsg({
              type: "UPDATE_SUBSTATE",
              runId: session.runId,
              phaseSeq: task.phaseSeq,
              phone: currentPhone,
              stepStates: { phoneSubmitted: true }
            });
            await sleep(240);
            continue;
          }
        }
      }

      var smsOption = findClickableByTexts(["SMS or WhatsApp", "Text message (SMS)", "Text message", "SMS", "WhatsApp"], activeRoot, { ignoreNavNoise: true });
      if (smsOption) {
        lastProgressAt = Date.now();
        var nestedRadio = smsOption.querySelector ? smsOption.querySelector('input[type="radio"], [role="radio"]') : null;
        robustClick(smsOption);
        logger.action("Selected SMS or WhatsApp option");
        if (nestedRadio && nestedRadio !== smsOption) {
          await sleep(60);
          var alreadyChecked = nestedRadio.checked || nestedRadio.getAttribute("aria-checked") === "true";
          if (!alreadyChecked) {
            robustClick(nestedRadio, true);
          }
        }
        await sleep(160);
        var hasPhoneFieldNow = Boolean(findPhoneInput(getDialogsAndRoot(document)));
        if (!hasPhoneFieldNow && smsOption.isConnected && isVisible(smsOption)) {
          var methodNext = findClickableByTexts(["Next", "Continue"], getDialogsAndRoot(document)) ||
            findClickableByTexts(["Next", "Continue"], document);
          if (methodNext) {
            await clickAndVerifyTransition(methodNext, norm(methodNext.innerText || "Continue"), session, logger, { signal: signal });
          }
        }
        await sleep(220);
        continue;
      }

      var getStartedBtn = findClickableByTexts(["Get started"], activeRoot) || findClickableByTexts(["Get started"], document);
      if (getStartedBtn) {
        lastProgressAt = Date.now();
        await clickAndVerifyTransition(getStartedBtn, "Get started", session, logger, { signal: signal });
        await sleep(220);
        continue;
      }

      var isAccountSelect = pageHasAnyText(["choose an account", "select an account", "select a profile", "choose a profile", "pick an account"]);
      if (isAccountSelect && !pageHasAnyText(["authentication app", "text message (sms)", "sms or whatsapp", "whatsapp", "how you want to receive"])) {
        var profileBtn = findClickableContainingEmail(task.email, activeRoot) ||
          findClickableByTexts(["Meta Account", "Facebook", "Instagram"], activeRoot, { ignoreNavNoise: true });
        if (!profileBtn) {
          var listItems = Array.prototype.slice.call(activeRoot.querySelectorAll('[role="button"], [role="listitem"], [role="radio"], button')).filter(isVisible);
          for (var i = 0; i < listItems.length; i++) {
            var t = normLower(listItems[i].innerText || listItems[i].getAttribute("aria-label") || "");
            if (isExcludedClickable(t, normLower(listItems[i].getAttribute("aria-label") || ""), ["close", "back", "cancel", "menu", "help", "settings", "add account"], true)) continue;
            profileBtn = listItems[i];
            break;
          }
        }
        if (profileBtn) {
          lastProgressAt = Date.now();
          await clickAndVerifyTransition(profileBtn, "Account profile", session, logger, { signal: signal });
          if (profileBtn.isConnected && isVisible(profileBtn)) {
            var contProfile = findClickableByTexts(["Next", "Continue"], activeRoot) ||
              findClickableByTexts(["Next", "Continue"], document);
            if (contProfile) {
              await clickAndVerifyTransition(contProfile, "Continue", session, logger, { signal: signal });
            }
          }
          await sleep(220);
          continue;
        }
      }

      // Handle Accounts Center "Login and security" menu -> click "Two-factor authentication"
      if (
        !sc.hasDialog &&
        !currentPhoneInput &&
        !otpPromptShown &&
        textHasAny(sc.bodyLower, ["login and security", "login & recovery", "two-factor authentication"])
      ) {
        var twoFaMenuBtn = findClickableByTexts(["Two-factor authentication"], document, {
          excludeTexts: ["turn on", "turn off", "is on", "is set up", "learn more"],
          ignoreNavNoise: true
        });
        if (twoFaMenuBtn && Date.now() - lastTwoFaMenuClickAt > 2000 && twoFaMenuClickAttempts < 8) {
          twoFaMenuClickAttempts += 1;
          lastTwoFaMenuClickAt = Date.now();
          lastProgressAt = Date.now();
          logger.action("Opening Two-factor authentication from Login and security menu (#" + twoFaMenuClickAttempts + ")");
          await clickAndVerifyTransition(twoFaMenuBtn, "Two-factor authentication", session, logger, {
            strategy: (twoFaMenuClickAttempts - 1) % 3,
            signal: signal,
            timeoutMs: 1400
          });
          await sleep(260);
          continue;
        }
      }

      if (Date.now() - lastProgressAt > 30000 && !netState.loadingSince && !detectNetworkIssue(document).hasIssue) {
        lastProgressAt = Date.now();
        logger.retry("2FA start screen stalled >30s -> reloading current 2FA URL");
        await sendMsg({
          type: "REQUEST_TAB_RELOAD",
          runId: session.runId,
          phaseSeq: task.phaseSeq,
          reason: "2FA start screen stalled -> refreshing"
        });
        await sleep(1200);
        continue;
      }
    }
  }

  function pageHasPhoneDigits(phoneStr, doc) {
    var digits = String(phoneStr || "").replace(/\D/g, "");
    if (digits.length < 7) return false;
    var tail = digits.slice(-7);
    var bodyDigits = getBodyText(doc).replace(/\D/g, "");
    return bodyDigits.indexOf(tail) !== -1;
  }

  async function runContactPointsPhonePhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var submittedPhone = Boolean(task.stepStates && task.stepStates.cpPhoneSubmitted);
    var submittedAt = submittedPhone ? Date.now() : 0;
    var phoneRetryCount = 0;
    var currentPhone = task.phone;
    var lastAddNewClickAt = 0;
    var addNewAttempts = 0;
    var lastAddMobileClickAt = 0;
    var addMobileAttempts = 0;
    var netState = {};

    function isRedirectedToHomeAfterPhone() {
      var curHrefLower = String((window.location && window.location.href) || "").toLowerCase();
      if (
        curHrefLower.indexOf("accountscenter.meta.com") !== -1 &&
        curHrefLower.indexOf("/home") !== -1
      ) {
        return true;
      }
      return pageHasAnyText([
        "manage your settings across your profiles",
        "meta security checkup",
        "more from meta"
      ]);
    }

    while (!signal.aborted) {
      await sleep(100);
      if (signal.aborted) return;

      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (!readyCheck.ready) {
        var quickRoot = getDialogsAndRoot(document);
        var quickTextLower = normLower(quickRoot.innerText || quickRoot.textContent || getBodyText(document));
        var canActDespiteSpinner = Boolean(
          readyCheck.loading && (
            (submittedPhone && (
              isActualOtpCodeScreen(quickTextLower) ||
              isRedirectedToHomeAfterPhone() ||
              Boolean(findClickableByTexts(["Done", "Finish", "OK"], quickRoot))
            )) ||
            (
              netState.loadingSince &&
              Date.now() - netState.loadingSince > 600 &&
              (
                findPhoneInput(quickRoot) ||
                findClickableByTexts(
                  ["Add mobile number", "Add a mobile number", "Add phone number", "Add a phone number"],
                  document,
                  { excludeTexts: ["email", "add new contact", "change phone"], ignoreNavNoise: true }
                ) ||
                findClickableByTexts(["Add new contact info", "Add new contact"], document, { ignoreNavNoise: true })
              )
            )
          )
        );
        if (!canActDespiteSpinner) continue;
      }

      if (await handlePasswordReauthIfPresent(session, signal, logger)) continue;

      var sc = detectScreenState(session);
      logger.detect(sc);

      var activeRoot = sc.activeRoot;
      var activeLower = sc.rootLower;
      var cpPhoneInput = sc.phoneInput;

      if (submittedPhone) {
        var phoneStillOpen = Boolean(cpPhoneInput);
        if (phoneStillOpen && pageHasAnyText(["already added to your account", "already associated with your"])) {
          logger.verify("Phone already linked to account -> moving to Auth App setup");
          await sendMsg({
            type: "PHASE_COMPLETE",
            runId: session.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq,
            payload: { phone: currentPhone }
          });
          return;
        }
        var hasCpPhoneError = phoneStillOpen && pageHasAnyText(["enter a valid phone", "invalid phone", "already", "couldn't send", "unable to send"]);
        if (hasCpPhoneError && phoneRetryCount < 2) {
          phoneRetryCount += 1;
          submittedPhone = false;
          currentPhone = currentPhone.slice(0, -2) + String(10 + Math.floor(Math.random() * 89));
          logger.retry("Contact Points phone error -> retrying with adjusted number: " + currentPhone);
          await sleep(180);
          continue;
        }
        if (phoneStillOpen && Date.now() - submittedAt > 4500) {
          var retryCpNext = findClickableByTexts(["Next", "Continue", "Save", "Confirm", "Add"], activeRoot);
          if (retryCpNext) {
            await clickAndVerifyTransition(retryCpNext, "Retry Next", session, logger, { signal: signal });
            submittedAt = Date.now();
            await sleep(240);
          }
          continue;
        }
        if (!phoneStillOpen && !isCountryPickerScreenOpen(activeRoot)) {
          if (pageHasAnyText(["choose an account", "select an account", "choose accounts", "select accounts"])) {
            var postSubAccts = Array.prototype.slice.call(
              activeRoot.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="radio"]')
            ).filter(function (el) {
              return isVisible(el) || (el.parentNode && isElementDisplayedOnly(el.parentNode));
            });
            for (var psa = 0; psa < postSubAccts.length; psa++) {
              var pacb = postSubAccts[psa];
              if (!(pacb.checked || pacb.getAttribute("aria-checked") === "true")) {
                robustClick(pacb);
                await sleep(80);
              }
            }
            var postSubNext = findClickableByTexts(["Next", "Continue", "Save", "Confirm"], activeRoot) ||
              findClickableByTexts(["Next", "Continue", "Save", "Confirm"], document);
            if (postSubNext) {
              await clickAndVerifyTransition(postSubNext, norm(postSubNext.innerText || "Next"), session, logger, { signal: signal });
              submittedAt = Date.now();
              await sleep(220);
              continue;
            }
          }
          var doneBtn = findClickableByTexts(["Done", "Finish", "OK"], activeRoot) ||
            findClickableByTexts(["Done", "Finish", "OK"], document);
          var redirectedHomeAfterPhone = isRedirectedToHomeAfterPhone();
          var phoneAddedConfirmed =
            redirectedHomeAfterPhone ||
            isActualOtpCodeScreen(activeLower) ||
            pageHasAnyText(["mobile number added", "phone number added", "you added", "number has been added", "added your number"]) ||
            Boolean(doneBtn) ||
            (pageHasAnyText(["contact info", "contact information", "add new contact"]) && pageHasPhoneDigits(currentPhone, document));

          var settledOrFast = isPageSettled(document) ||
            redirectedHomeAfterPhone ||
            (phoneAddedConfirmed && Date.now() - submittedAt > 250);
          if (phoneAddedConfirmed && settledOrFast) {
            if (doneBtn) {
              await clickAndVerifyTransition(doneBtn, norm(doneBtn.innerText || "Done"), session, logger, { signal: signal });
              await sleep(120);
            }
            logger.verify("Contact Points phone step confirmed");
            await sendMsg({
              type: "PHASE_COMPLETE",
              runId: session.runId,
              phase: task.phase,
              phaseSeq: task.phaseSeq,
              payload: { phone: currentPhone }
            });
            return;
          }
        }
        continue;
      }

      if (!findVisibleInputs('input', activeRoot).length && !getVisibleDialog(document) && pageHasPhoneDigits(currentPhone, document)) {
        logger.verify("Phone already present on Contact Points -> moving to Auth App setup");
        await sendMsg({
          type: "PHASE_COMPLETE",
          runId: session.runId,
          phase: task.phase,
          phaseSeq: task.phaseSeq,
          payload: { phone: currentPhone }
        });
        return;
      }

      if (isCountryPickerScreenOpen(activeRoot) && !cpPhoneInput) {
        logger.action("Selecting country " + session.country + " on Contact Points");
        await pickCountryOptionAndSave(session.country, activeRoot, signal);
        await sleep(180);
        continue;
      }

      if (cpPhoneInput) {
        if (!isCountryCorrectOnPhoneScreen(activeRoot, session.country)) {
          logger.action("Switching Contact Points country to " + session.country);
          await selectCountryInUI(session.country, activeRoot, signal);
          await sleep(150);
          continue;
        }

        var refreshedCpRoot = getDialogsAndRoot(document);
        if (!isCountryCorrectOnPhoneScreen(refreshedCpRoot, session.country) || isCountryPickerScreenOpen(refreshedCpRoot)) {
          await sleep(150);
          continue;
        }

        var refreshedCpInput = findPhoneInput(refreshedCpRoot);
        if (refreshedCpInput) {
          setReactInput(refreshedCpInput, currentPhone);
          if (refreshedCpInput.value !== currentPhone) {
            await sleep(80);
            setReactInput(refreshedCpInput, currentPhone);
          }
          logger.input("Entered Contact Points phone (" + session.country + "): " + currentPhone);
          await sleep(110);

          var checkboxes = Array.prototype.slice.call(
            getDialogsAndRoot(document).querySelectorAll('input[type="checkbox"], [role="checkbox"]')
          ).filter(function (cb) {
            if (isVisible(cb)) return true;
            if (cb.tagName === "INPUT" && cb.closest) {
              var wrap = cb.closest('label, [role="checkbox"], [role="listitem"], div');
              if (wrap && isElementDisplayedOnly(wrap)) return true;
            }
            return cb.tagName === "INPUT" && cb.parentNode && isElementDisplayedOnly(cb.parentNode);
          });
          for (var c = 0; c < checkboxes.length; c++) {
            var cbEl = checkboxes[c];
            var checked = cbEl.checked || cbEl.getAttribute("aria-checked") === "true";
            if (!checked) {
              robustClick(cbEl);
              await sleep(70);
              if (!(cbEl.checked || cbEl.getAttribute("aria-checked") === "true") && cbEl.closest) {
                var cbWrap = cbEl.closest('label, [role="checkbox"], [role="listitem"], [role="button"], div');
                if (cbWrap && cbWrap !== cbEl) {
                  robustClick(cbWrap, true);
                  await sleep(70);
                }
              }
            }
          }

          await waitForCondition(function () {
            return inspectButtonState(["Next", "Continue", "Save", "Confirm", "Add"], getDialogsAndRoot(document)).isEnabled;
          }, 2200, 80, signal);

          var nextBtnState = inspectButtonState(["Next", "Continue", "Save", "Confirm", "Add"], getDialogsAndRoot(document));
          if (nextBtnState.btn) {
            await clickAndVerifyTransition(nextBtnState.btn, nextBtnState.label, session, logger, { signal: signal });
            submittedPhone = true;
            submittedAt = Date.now();
            await sendMsg({
              type: "UPDATE_SUBSTATE",
              runId: session.runId,
              phaseSeq: task.phaseSeq,
              phone: currentPhone,
              stepStates: { cpPhoneSubmitted: true }
            });
            await sleep(160);
            continue;
          }
        }
      }

      var addMobileBtn =
        findClickableByTexts(
          ["Add mobile number", "Add a mobile number", "Add phone number", "Add a phone number"],
          activeRoot,
          { excludeTexts: ["email", "add new contact", "change phone"], ignoreNavNoise: true }
        ) ||
        findClickableByTexts(
          ["Add mobile number", "Add a mobile number", "Add phone number", "Add a phone number"],
          document,
          { excludeTexts: ["email", "add new contact", "change phone"], ignoreNavNoise: true }
        );
      if (addMobileBtn) {
        if (!lastAddMobileClickAt || Date.now() - lastAddMobileClickAt > 950) {
          await clickAndVerifyTransition(addMobileBtn, "Add mobile number", session, logger, {
            strategy: addMobileAttempts,
            signal: signal,
            timeoutMs: 1100
          });
          addMobileAttempts += 1;
          lastAddMobileClickAt = Date.now();
        }
        continue;
      }

      if (!lastAddNewClickAt || Date.now() - lastAddNewClickAt > 850) {
        var addNewBtn = findClickableByTexts(["Add new contact info", "Add new contact"], activeRoot, { ignoreNavNoise: true }) ||
          findClickableByTexts(["Add new contact info", "Add new contact"], document, { ignoreNavNoise: true });
        if (addNewBtn) {
          await clickAndVerifyTransition(addNewBtn, "Add new contact info", session, logger, {
            strategy: addNewAttempts,
            signal: signal,
            timeoutMs: 1000
          });
          addNewAttempts += 1;
          lastAddNewClickAt = Date.now();
          continue;
        }
      }

      if (pageHasAnyText(["choose an account", "select an account", "choose accounts", "select accounts"])) {
        var cpAccountCb = Array.prototype.slice.call(
          activeRoot.querySelectorAll('input[type="checkbox"], [role="checkbox"], [role="radio"]')
        ).filter(function (el) {
          return isVisible(el) || (el.parentNode && isElementDisplayedOnly(el.parentNode));
        });
        for (var ca = 0; ca < cpAccountCb.length; ca++) {
          var acb = cpAccountCb[ca];
          if (!(acb.checked || acb.getAttribute("aria-checked") === "true")) {
            robustClick(acb);
            await sleep(80);
          }
        }
        var cpAcctNext = findClickableByTexts(["Next", "Continue"], activeRoot) ||
          findClickableByTexts(["Next", "Continue"], document);
        if (cpAcctNext) {
          await clickAndVerifyTransition(cpAcctNext, "Continue", session, logger, { signal: signal });
          await sleep(220);
          continue;
        }
      }
    }
  }

  // Step 1 Completion Guard: Strictly ensures 6-digit code -> Next -> "Your two-factor authentication is set up" -> Done clicked & dismissed
  async function runTwoFactorAppPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var extractedSecret = task.totpSecret || "";
    var deviceNamed = false;
    var totpSubmitted = false;
    var totpSubmittedAt = 0;
    var totpClickAttempts = 0;
    var enterCodeClicked = false;
    var enterCodeClickedAt = 0;
    var qrScreenFirstSeenAt = 0;
    var copyKeyClicked = false;
    var authAppAttempts = 0;
    var getStartedAttempts = 0;
    var doneClicked = false;
    var doneClickAttempts = 0;
    var doneClickedAt = 0;
    var netState = {};

    while (!signal.aborted) {
      await sleep(110);
      if (signal.aborted) return;

      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (!readyCheck.ready) {
        var quick2faRoot = getDialogsAndRoot(document);
        var quick2faLower = normLower(getContainerText(quick2faRoot));
        var canAct2faDespiteSpinner = Boolean(
          readyCheck.loading && (
            textHasAny(quick2faLower, TWO_FA_SETUP_DONE_PHRASES) ||
            (totpSubmitted && Boolean(findClickableByTexts(["Done", "Finish"], quick2faRoot))) ||
            (
              netState.loadingSince &&
              Date.now() - netState.loadingSince > 750 &&
              (
                findVisibleInputs("input", quick2faRoot).length > 0 ||
                Boolean(extractTotpSecretFromPage(quick2faRoot)) ||
                findClickableByTexts(
                  ["Authentication app", "Authenticator app", "Enter code", "Done", "Get started", "Two-factor authentication"],
                  quick2faRoot,
                  { excludeTexts: ["download an authentication", "in the authentication app", "generate a 6-digit", "copyright"], ignoreNavNoise: true }
                )
              )
            )
          )
        );
        if (!canAct2faDespiteSpinner) continue;
      }

      if (await handlePasswordReauthIfPresent(session, signal, logger)) continue;

      var sc = detectScreenState(session);
      logger.detect(sc);

      var activeRoot = sc.activeRoot;
      var activeLower = sc.rootLower;
      var visibleInputs = sc.editableInputs;

      var hasSetupDoneText = textHasAny(activeLower, TWO_FA_SETUP_DONE_PHRASES);
      var hasOnToast = textHasAny(sc.bodyLower, TWO_FA_ON_TOAST_PHRASES);
      var onLoginSecurityMenu = !sc.hasDialog && textHasAny(sc.bodyLower, ["login and security", "login & recovery", "two-factor authentication"]);
      var hasTotpErrorText = textHasAny(activeLower, ["this code isn't right", "code isn't right", "code you entered is incorrect", "incorrect code", "invalid code", "doesn't match"]);
      var doneBtnState = inspectButtonState(["Done", "Finish"], activeRoot);
      if (!doneBtnState.exists) {
        doneBtnState = inspectButtonState(["Done", "Finish"], document);
      }

      // 1) If Done was clicked earlier, verify confirmation modal/Done button actually closed before advancing!
      if (doneClicked) {
        var confirmStillOpen = hasSetupDoneText || doneBtnState.exists;
        var readyToAdvanceAfterDone =
          !confirmStillOpen &&
          (isPageSettled(document) || onLoginSecurityMenu || hasOnToast || Date.now() - doneClickedAt > 1200);
        if (readyToAdvanceAfterDone) {
          logger.verify("2FA Done confirmed & setup screen closed -> advancing to Contact Points");
          await sendMsg({
            type: "PHASE_COMPLETE",
            runId: session.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq,
            payload: {
              totpSecret: extractedSecret,
              twoFAStatus: "Enabled (OJANTHA)",
              doneConfirmed: true
            }
          });
          return;
        }
        if (doneBtnState.isEnabled && Date.now() - doneClickedAt > 1100 && doneClickAttempts < 5) {
          doneClickAttempts += 1;
          doneClickedAt = Date.now();
          logger.retry("Done button still visible -> retrying Done click (#" + doneClickAttempts + ")");
          await clickAndVerifyTransition(doneBtnState.btn, "Done", session, logger, {
            strategy: doneClickAttempts,
            signal: signal,
            timeoutMs: 1200
          });
        } else {
          logger.wait("Waiting for 2FA confirmation screen to close after Done...", "waiting_done_close");
        }
        continue;
      }

      // 2) Confirmation screen ("Your two-factor authentication is set up" + Done button)
      var isConfirmationScreen = hasSetupDoneText || (totpSubmitted && visibleInputs.length === 0 && !hasTotpErrorText && doneBtnState.exists);
      if (isConfirmationScreen) {
        logger.detect(sc, "2FA setup confirmation screen ready");
        if (doneBtnState.isDisabled) {
          logger.wait("Done button visible but disabled -> waiting to become enabled", "waiting_done_enabled");
          continue;
        }
        if (doneBtnState.btn) {
          doneClickAttempts += 1;
          doneClicked = true;
          doneClickedAt = Date.now();
          await clickAndVerifyTransition(doneBtnState.btn, doneBtnState.label || "Done", session, logger, {
            strategy: 0,
            signal: signal,
            timeoutMs: 1500
          });
          // Re-check immediately in next loop tick whether confirmation screen actually closed
          continue;
        }
        logger.wait("Setup confirmation text visible -> waiting for Done button", "waiting_done_button");
        continue;
      }

      // 3) Only allow skipping if 2FA was ALREADY enabled before entering flow (no dialog open, no setup flow, explicit 2FA on page)
      if (!totpSubmitted && !sc.hasDialog && textHasAny(sc.bodyLower, ["two-factor authentication is on", "2fa is on"]) && !findClickableByTexts(["Get started", "Authentication app", "Authenticator app", "Add another method", "Additional methods"], document, { excludeTexts: ["download an authentication"], ignoreNavNoise: true })) {
        logger.verify("2FA already enabled on account settings");
        await sendMsg({
          type: "PHASE_COMPLETE",
          runId: session.runId,
          phase: task.phase,
          phaseSeq: task.phaseSeq,
          payload: {
            totpSecret: extractedSecret,
            twoFAStatus: "Already Enabled",
            doneConfirmed: true
          }
        });
        return;
      }

      // 4) Handle TOTP error after submission
      if (totpSubmitted && hasTotpErrorText) {
        logger.error("TOTP code rejected (\"This code isn't right\") -> resetting to enter fresh TOTP code");
        totpSubmitted = false;
        totpSubmittedAt = 0;
        totpClickAttempts = 0;
        await sleep(1400);
        continue;
      }

      // 5) Capture TOTP Secret Key from DOM if not yet extracted
      if (!extractedSecret) {
        var maybeSecret = extractTotpSecretFromPage(activeRoot) || extractTotpSecretFromPage(document);
        if (maybeSecret) {
          extractedSecret = maybeSecret;
          logger.verify("Captured 2FA Auth App Secret Key: " + extractedSecret);
          await sendMsg({
            type: "UPDATE_SUBSTATE",
            runId: session.runId,
            phaseSeq: task.phaseSeq,
            totpSecret: extractedSecret
          });
        }
      }

      // 6) If 6-digit code was submitted, wait for confirmation screen (DO NOT exit early!)
      if (totpSubmitted) {
        if (visibleInputs.length > 0 && Date.now() - totpSubmittedAt > 3500) {
          var retryBtnState = inspectButtonState(["Next", "Continue", "Confirm"], activeRoot);
          if (!retryBtnState.exists) retryBtnState = inspectButtonState(["Next", "Continue", "Confirm"], document);
          if (retryBtnState.isEnabled && totpClickAttempts < 4) {
            totpClickAttempts += 1;
            totpSubmittedAt = Date.now();
            logger.retry("Still on 6-digit code input -> retrying Next click (#" + totpClickAttempts + ")");
            await clickAndVerifyTransition(retryBtnState.btn, retryBtnState.label, session, logger, {
              strategy: totpClickAttempts,
              signal: signal,
              timeoutMs: 1200
            });
            continue;
          }
        }
        logger.wait("Waiting for \"Your two-factor authentication is set up\" confirmation screen & Done button...", "waiting_2fa_done");
        continue;
      }

      // 7) Device name or 6-digit TOTP input screens
      if (visibleInputs.length > 0) {
        var targetInput = visibleInputs[0];
        var placeholderLower = normLower(targetInput.placeholder || targetInput.getAttribute("aria-label") || "");

        var isDeviceScreen =
          visibleInputs.length === 1 &&
          placeholderLower.indexOf("code") === -1 &&
          targetInput.maxLength !== 6 &&
          (
            activeLower.indexOf("connect device") !== -1 ||
            activeLower.indexOf("device name") !== -1 ||
            placeholderLower.indexOf("device") !== -1 ||
            placeholderLower.indexOf("connect") !== -1 ||
            placeholderLower.indexOf("name") !== -1 ||
            norm(targetInput.value).toUpperCase() === "OJANTHA"
          );

        if (isDeviceScreen) {
          if (!deviceNamed || targetInput.value !== "OJANTHA") {
            setReactInput(targetInput, "OJANTHA");
            deviceNamed = true;
            logger.input("Entered Connect device name: OJANTHA");
            await sleep(120);
          }
          await waitForCondition(function () {
            var st = inspectButtonState(["Next", "Continue"], getDialogsAndRoot(document));
            return st.isEnabled || inspectButtonState(["Next", "Continue"], document).isEnabled;
          }, 2500, 80, signal);
          var nextDeviceState = inspectButtonState(["Next", "Continue"], getDialogsAndRoot(document));
          if (!nextDeviceState.isEnabled) nextDeviceState = inspectButtonState(["Next", "Continue"], document);
          if (nextDeviceState.btn) {
            await clickAndVerifyTransition(nextDeviceState.btn, nextDeviceState.label, session, logger, { signal: signal });
            await sleep(240);
          }
          continue;
        }

        if (visibleInputs.length > 1 && !deviceNamed) {
          setReactInput(targetInput, "OJANTHA");
          deviceNamed = true;
          logger.input("Entered Connect device name: OJANTHA");
          await sleep(100);
        }

        var codeInput = visibleInputs.length > 1 ? visibleInputs[1] : visibleInputs[0];
        var codePhLower = normLower(codeInput.placeholder || codeInput.getAttribute("aria-label") || "");
        var isCodeScreen =
          visibleInputs.length > 1 ||
          activeLower.indexOf("get your code") !== -1 ||
          activeLower.indexOf("authentication app code") !== -1 ||
          activeLower.indexOf("authentication app") !== -1 ||
          activeLower.indexOf("authenticator") !== -1 ||
          activeLower.indexOf("6-digit") !== -1 ||
          activeLower.indexOf("enter the code") !== -1 ||
          activeLower.indexOf("enter code") !== -1 ||
          activeLower.indexOf("confirmation code") !== -1 ||
          codePhLower.indexOf("code") !== -1 ||
          codeInput.maxLength === 6;

        if (isCodeScreen && extractedSecret) {
          var totpRes = await sendMsg({ type: "GENERATE_TOTP", secret: extractedSecret });
          if (totpRes && totpRes.ok && totpRes.code) {
            // Wait if code expires in <=4s so it remains valid through Meta's 4-5s Next-button validation spinner
            if (totpRes.remainingSec <= 4) {
              logger.wait("TOTP code expiring in " + totpRes.remainingSec + "s -> waiting for fresh 30s window", "waiting_fresh_totp");
              await sleep((totpRes.remainingSec + 1) * 1000);
              totpRes = await sendMsg({ type: "GENERATE_TOTP", secret: extractedSecret });
            }
            setReactInput(codeInput, totpRes.code);
            if (codeInput.value !== totpRes.code) {
              await sleep(90);
              setReactInput(codeInput, totpRes.code);
            }
            logger.input("Entered 6-digit TOTP code: " + totpRes.code + " (" + totpRes.remainingSec + "s left)");
            await sleep(150);

            // Wait up to 9s for Meta's input validation spinner to finish and Next button to become ENABLED
            var nextWait = await waitForCondition(function () {
              var cur = getDialogsAndRoot(document);
              var s1 = inspectButtonState(["Next", "Continue", "Confirm"], cur);
              if (s1.isEnabled) return s1;
              var s2 = inspectButtonState(["Next", "Continue", "Confirm"], document);
              if (s2.isEnabled) return s2;
              return false;
            }, 9000, 110, signal);

            var submitState = (nextWait && nextWait.ok && nextWait.value)
              ? nextWait.value
              : inspectButtonState(["Next", "Continue", "Confirm"], getDialogsAndRoot(document));
            if (!submitState.isEnabled) {
              submitState = inspectButtonState(["Next", "Continue", "Confirm"], document);
            }

            if (submitState.btn) {
              var tapRes = await clickAndVerifyTransition(submitState.btn, submitState.label || "Next", session, logger, {
                strategy: 0,
                signal: signal,
                timeoutMs: 1400
              });
              totpSubmitted = true;
              totpSubmittedAt = Date.now();
              totpClickAttempts = 1;
              if (!tapRes.transitioned) {
                logger.wait("Next clicked; waiting for Meta confirmation response...", "waiting_totp_submit");
              }
              await sleep(220);
              continue;
            } else {
              logger.retry("Next button remained disabled after entering TOTP code -> re-triggering input & retrying");
              setReactInput(codeInput, "");
              await sleep(120);
              continue;
            }
          }
        }
      }

      // 8) QR / Copy Key / Enter code screen
      var onSetupQrScreen = Boolean(
        findClickableByTexts(["Enter code", "Copy key"], activeRoot) ||
        textHasAny(activeLower, [
          "instructions for setup",
          "scan this barcode",
          "scan the qr",
          "scan this qr",
          "qr code",
          "copy the key",
          "set up third-party",
          "can't scan"
        ])
      );
      var onDeviceOrCodeScreen = Boolean(
        visibleInputs.length > 0 ||
        textHasAny(activeLower, ["connect device", "get your code", "authentication app code"])
      );

      if (enterCodeClicked && onSetupQrScreen && !onDeviceOrCodeScreen && enterCodeClickedAt && Date.now() - enterCodeClickedAt > 2000) {
        enterCodeClicked = false;
      }

      if (onSetupQrScreen && !enterCodeClicked) {
        if (!qrScreenFirstSeenAt) qrScreenFirstSeenAt = Date.now();
        if (!extractedSecret) {
          var qrStillLoading = pageHasAnyText(["loading..."]) || hasActiveSpinner(activeRoot);
          if (!qrStillLoading && Date.now() - qrScreenFirstSeenAt > 1600 && !copyKeyClicked) {
            var earlyCopyBtn = findClickableByTexts(["Copy key", "Copy"], activeRoot, { excludeTexts: ["copyright"], ignoreNavNoise: true });
            if (earlyCopyBtn) {
              robustClick(earlyCopyBtn);
              copyKeyClicked = true;
              logger.action("Clicked Copy key fallback to capture TOTP secret");
              await sleep(180);
              try {
                if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.readText === "function") {
                  var clipTxt = await navigator.clipboard.readText();
                  var cleanClip = String(clipTxt || "").replace(/[^A-Z2-7]/gi, "").toUpperCase();
                  if (cleanClip.length >= 16 && cleanClip.length <= 64) {
                    extractedSecret = cleanClip;
                    logger.verify("Captured 2FA Secret Key from clipboard");
                    await sendMsg({
                      type: "UPDATE_SUBSTATE",
                      runId: session.runId,
                      phaseSeq: task.phaseSeq,
                      totpSecret: extractedSecret
                    });
                  }
                }
              } catch (_) {}
            }
          }
          if (!extractedSecret) {
            logger.wait("Waiting for QR code & secret key to finish loading...");
            await sleep(140);
            continue;
          }
        }
        try {
          if (extractedSecret && typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(extractedSecret).catch(function () {});
          }
        } catch (_) {}
        var enterCodeBtn = findClickableByTexts(["Enter code"], getDialogsAndRoot(document)) ||
          findClickableByTexts(["Next", "Continue"], getDialogsAndRoot(document));
        if (enterCodeBtn) {
          await clickAndVerifyTransition(enterCodeBtn, norm(enterCodeBtn.innerText || "Enter code"), session, logger, { signal: signal });
          enterCodeClicked = true;
          enterCodeClickedAt = Date.now();
          await sleep(220);
          continue;
        }
      }

      // 9) Method selection / Get started / Account picker
      if (!onSetupQrScreen && !onDeviceOrCodeScreen) {
        var authAppOption = findClickableByTexts(
          ["Authentication app", "Authenticator app", "Set up authentication app", "Set up an authentication app", "Add another method", "Additional methods"],
          activeRoot,
          { excludeTexts: ["download an authentication", "in the authentication app", "generate a 6-digit"], ignoreNavNoise: true }
        );
        if (authAppOption) {
          smartTapElement(authAppOption, authAppAttempts);
          authAppAttempts += 1;
          logger.action("Selected Authentication app option");
          var scanAuthNode = authAppOption;
          for (var ad = 0; ad < 3 && scanAuthNode; ad++) {
            if (scanAuthNode.querySelectorAll) {
              var authRadios = scanAuthNode.querySelectorAll('input[type="radio"], [role="radio"]');
              if (authRadios.length === 1) {
                var aRadio = authRadios[0];
                if (aRadio && !(aRadio.checked || aRadio.getAttribute("aria-checked") === "true")) {
                  robustClick(aRadio, true);
                }
                break;
              }
              if (authRadios.length > 1) break;
            }
            scanAuthNode = scanAuthNode.parentNode;
          }
          await sleep(150);
          var hasEnterCodeNow = Boolean(findClickableByTexts(["Enter code", "Copy key"], getDialogsAndRoot(document)));
          if (!hasEnterCodeNow && authAppOption.isConnected && isVisible(authAppOption)) {
            var nextAppBtn = findClickableByTexts(["Next", "Continue"], getDialogsAndRoot(document)) ||
              findClickableByTexts(["Next", "Continue"], document);
            if (nextAppBtn) {
              await clickAndVerifyTransition(nextAppBtn, norm(nextAppBtn.innerText || "Continue"), session, logger, { signal: signal });
            }
          }
          await sleep(240);
          continue;
        }

        var getStartedBtn = findClickableByTexts(["Get started"], activeRoot) || findClickableByTexts(["Get started"], document);
        if (getStartedBtn) {
          await clickAndVerifyTransition(getStartedBtn, "Get started", session, logger, {
            strategy: getStartedAttempts,
            signal: signal
          });
          getStartedAttempts += 1;
          await sleep(220);
          continue;
        }
      }

      if (pageHasAnyText(["choose an account", "select an account", "select a profile", "choose a profile"])) {
        var profileBtn = findClickableContainingEmail(task.email, activeRoot) ||
          findClickableByTexts(["Meta Account", "Facebook", "Instagram"], activeRoot, { ignoreNavNoise: true });
        if (!profileBtn) {
          var items = Array.prototype.slice.call(activeRoot.querySelectorAll('[role="button"], [role="listitem"], [role="radio"], button')).filter(isVisible);
          for (var k = 0; k < items.length; k++) {
            var itemTxt = normLower(items[k].innerText || items[k].getAttribute("aria-label") || "");
            if (isExcludedClickable(itemTxt, normLower(items[k].getAttribute("aria-label") || ""), ["close", "back", "cancel", "menu", "help", "settings", "add account"], true)) continue;
            profileBtn = items[k];
            break;
          }
        }
        if (profileBtn) {
          await clickAndVerifyTransition(profileBtn, "Account profile", session, logger, { signal: signal });
          if (profileBtn.isConnected && isVisible(profileBtn)) {
            var contBtn = findClickableByTexts(["Next", "Continue"], activeRoot) ||
              findClickableByTexts(["Next", "Continue"], document);
            if (contBtn) {
              await clickAndVerifyTransition(contBtn, "Continue", session, logger, { signal: signal });
            }
          }
          await sleep(220);
          continue;
        }
      }

      // Handle Accounts Center "Login and security" menu during 2FA App setup
      if (
        !sc.hasDialog &&
        visibleInputs.length === 0 &&
        !onSetupQrScreen &&
        !totpSubmitted &&
        textHasAny(sc.bodyLower, ["login and security", "login & recovery", "two-factor authentication"])
      ) {
        var twoFaAppMenuBtn = findClickableByTexts(["Two-factor authentication"], document, {
          excludeTexts: ["turn on", "turn off", "is on", "is set up", "learn more"],
          ignoreNavNoise: true
        });
        if (twoFaAppMenuBtn && Date.now() - (window.__META_LAST_2FA_MENU_TAP__ || 0) > 2000) {
          window.__META_LAST_2FA_MENU_TAP__ = Date.now();
          logger.action("Opening Two-factor authentication from Login and security menu (2FA App)");
          await clickAndVerifyTransition(twoFaAppMenuBtn, "Two-factor authentication", session, logger, {
            strategy: 0,
            signal: signal,
            timeoutMs: 1400
          });
          await sleep(260);
          continue;
        }
      }
    }
  }

  // Step 2 Completion Guard: Strictly verifies Contact Info item removal + >=3000ms missingEmailSince guard
  async function runDeleteEmailPhase(session, signal) {
    var task = session.task;
    var logger = createPhaseLogger(session);
    var deleteInitiated = Boolean(task.stepStates && task.stepStates.deleteInitiated);
    var finalDeleteClicked = false;
    var verifiedAbsentSince = 0;
    var missingEmailSince = 0;
    var emailRowAttempts = 0;
    var netState = {};
    var targetEmailLower = String(task.email || "").toLowerCase();

    while (!signal.aborted) {
      await sleep(120);
      if (signal.aborted) return;

      var readyCheck = await waitUntilReadyAndHandleNetwork(session, signal, netState);
      if (!readyCheck.ready) {
        verifiedAbsentSince = 0;
        missingEmailSince = 0;
        var canActDelDespiteSpinner = Boolean(
          readyCheck.loading && (
            pageHasAnyText(EMAIL_DELETED_PHRASES) ||
            containerHasAnyText(getDialogsAndRoot(document), EMAIL_DELETED_PHRASES) ||
            (
              netState.loadingSince &&
              Date.now() - netState.loadingSince > 750 &&
              (
                findVisibleInputs('input[type="password"]', getDialogsAndRoot(document)).length > 0 ||
                findClickableContainingEmail(task.email, getDialogsAndRoot(document), { allowPartial: true }) ||
                findClickableContainingEmail(task.email, document, { allowPartial: true }) ||
                findClickableByTexts(
                  ["Delete email", "Delete contact", "Remove email", "Delete", "Remove", "Done", "Close", "OK"],
                  getDialogsAndRoot(document),
                  { excludeTexts: ["delete account", "delete profile", "delete history", "delete your account", "delete your profile", "remove account", "cancel"], ignoreNavNoise: true }
                )
              )
            )
          )
        );
        if (!canActDelDespiteSpinner) continue;
      }

      if (await handlePasswordReauthIfPresent(session, signal, logger)) {
        deleteInitiated = true;
        finalDeleteClicked = true;
        verifiedAbsentSince = 0;
        await sendMsg({
          type: "UPDATE_SUBSTATE",
          runId: session.runId,
          phaseSeq: task.phaseSeq,
          stepStates: { deleteInitiated: true }
        });
        continue;
      }

      var sc = detectScreenState(session);
      logger.detect(sc);
      var activeRoot = sc.activeRoot;

      // 1) Explicit deletion confirmation ("Email address deleted", "You deleted...", etc.) -> immediately save success & move to next account
      if (containerHasAnyText(activeRoot, EMAIL_DELETED_PHRASES) || pageHasAnyText(EMAIL_DELETED_PHRASES)) {
        logger.verify("Deletion confirmation message detected on screen -> saving success for " + task.email);
        await sendMsg({
          type: "PHASE_COMPLETE",
          runId: session.runId,
          phase: task.phase,
          phaseSeq: task.phaseSeq,
          payload: { emailDeletedStatus: "Deleted", emailDeleteVerified: true }
        });
        return;
      }

      // 2) Delete / Remove button inside email detail view or confirmation modal
      var confirmDeleteBtn = findClickableByTexts(
        ["Delete email", "Delete contact", "Remove email", "Remove contact", "Delete", "Remove"],
        activeRoot,
        { excludeTexts: ["delete account", "delete profile", "delete history", "delete your account", "delete your profile", "remove account", "cancel"], ignoreNavNoise: true }
      );
      if (confirmDeleteBtn) {
        verifiedAbsentSince = 0;
        missingEmailSince = 0;
        var btnTextLower = normLower(confirmDeleteBtn.innerText || confirmDeleteBtn.textContent || "");
        var isModalConfirm = btnTextLower === "delete" || btnTextLower === "remove" ||
          containerHasAnyText(activeRoot, ["delete email?", "remove email?", "are you sure", "you'll no longer"]);
        if (!deleteInitiated) {
          deleteInitiated = true;
          await sendMsg({
            type: "UPDATE_SUBSTATE",
            runId: session.runId,
            phaseSeq: task.phaseSeq,
            stepStates: { deleteInitiated: true }
          });
        }
        if (isModalConfirm) {
          finalDeleteClicked = true;
        }
        await clickAndVerifyTransition(confirmDeleteBtn, norm(confirmDeleteBtn.innerText || "Delete"), session, logger, {
          signal: signal,
          timeoutMs: 1300
        });
        await sleep(220);
        continue;
      }

      // Distinguish Contact Info list (even when rendered inside a [role="dialog"] card!) from Email Detail / Confirm dialogs
      var isEmailDetailOrConfirmDialog = Boolean(
        confirmDeleteBtn ||
        textHasAny(sc.rootLower, [
          "accounts with this contact",
          "delete email?",
          "remove email?",
          "are you sure",
          "you'll no longer",
          "cannot be deleted",
          "enter your password",
          "re-enter your password"
        ])
      );
      var isContactInfoList =
        !isEmailDetailOrConfirmDialog &&
        (
          textHasAny(sc.rootLower, ["add new contact", "see notification preferences"]) ||
          (!sc.hasDialog && textHasAny(sc.bodyLower, ["add new contact"]) && textHasAny(sc.bodyLower, ["contact info", "contact information"]))
        );

      // Search inside activeRoot first (supports Contact Info rendered inside [role="dialog"]!), then document fallback
      var emailSearchRoot = isContactInfoList ? (sc.hasDialog ? activeRoot : document) : null;
      var emailRow = emailSearchRoot
        ? (findClickableContainingEmail(task.email, emailSearchRoot, { allowPartial: true }) || findClickableContainingEmail(task.email, document, { allowPartial: true }))
        : null;
      var emailStillInBody = textHasAny(isContactInfoList ? sc.rootLower : sc.bodyLower, [targetEmailLower]);

      // 3) 100% Removal Verification after finalDeleteClicked
      if (finalDeleteClicked) {
        if (isContactInfoList && isPageSettled(document) && !emailStillInBody && !emailRow) {
          if (!verifiedAbsentSince) {
            verifiedAbsentSince = Date.now();
            logger.wait("Verifying email removal on settled Contact info list...", "verifying_email_removal");
          } else if (Date.now() - verifiedAbsentSince >= 1500) {
            logger.verify("100% verified: " + task.email + " removed from Contact info list");
            await sendMsg({
              type: "PHASE_COMPLETE",
              runId: session.runId,
              phase: task.phase,
              phaseSeq: task.phaseSeq,
              payload: { emailDeletedStatus: "Deleted", emailDeleteVerified: true }
            });
            return;
          }
          continue;
        } else {
          verifiedAbsentSince = 0;
        }
      }

      // 4) Target email row visible & clickable on Contact Info list -> click it & verify Email Detail opens
      if (emailRow && isContactInfoList) {
        missingEmailSince = 0;
        verifiedAbsentSince = 0;
        emailRowAttempts += 1;
        var rowTapRes = await clickAndVerifyTransition(emailRow, "Email row (" + task.email + ", #" + emailRowAttempts + ")", session, logger, {
          strategy: (emailRowAttempts - 1) % 4,
          signal: signal,
          timeoutMs: 1300
        });
        var postClickRoot = getDialogsAndRoot(document);
        var postClickBtn = findClickableByTexts(
          ["Delete email", "Delete contact", "Remove email", "Remove contact", "Delete", "Remove"],
          postClickRoot,
          { excludeTexts: ["delete account", "delete profile", "delete history", "delete your account", "delete your profile", "remove account", "cancel"], ignoreNavNoise: true }
        );
        if (postClickBtn || containerHasAnyText(postClickRoot, ["accounts with this contact", "delete email"])) {
          logger.verify("Opened Email Detail view for " + task.email);
        } else if (!rowTapRes.transitioned) {
          logger.retry("Email Detail view not yet open after clicking row -> retrying tap strategy");
        }
        await sleep(220);
        continue;
      }

      // 5) False-Positive Early-Skip Guard (>=3500ms continuous absence on settled Contact Info list)
      if (
        !deleteInitiated &&
        isContactInfoList &&
        isPageSettled(document) &&
        textHasAny(sc.rootLower, ["add new contact"]) &&
        textHasAny(sc.bodyLower, ["contact info", "contact information"]) &&
        !emailStillInBody &&
        !emailRow
      ) {
        if (!missingEmailSince) {
          missingEmailSince = Date.now();
          logger.wait("Email not yet visible on Contact info -> waiting 3.5s before confirming Already Removed...", "verifying_absent_email");
        } else if (Date.now() - missingEmailSince >= 3500) {
          logger.verify("Confirmed " + task.email + " is absent from settled Contact info after 3.5s -> Already Removed");
          await sendMsg({
            type: "PHASE_COMPLETE",
            runId: session.runId,
            phase: task.phase,
            phaseSeq: task.phaseSeq,
            payload: { emailDeletedStatus: "Already Removed", emailDeleteVerified: true }
          });
          return;
        }
      } else {
        missingEmailSince = 0;
      }
    }
  }

  function isCurrentUrlValidForPhase(phase, task) {
    var href = "";
    try {
      href = typeof window !== "undefined" && window.location ? String(window.location.href || "").toLowerCase() : "";
    } catch (_) {}
    if (!href || href.indexOf("http") !== 0) return true;
    switch (phase) {
      case PHASES.FORGOT_PASSWORD:
        return href.indexOf("auth.meta.com") !== -1;
      case PHASES.OTP_AND_NEW_PASSWORD:
        return href.indexOf("auth.meta.com") !== -1 || (href.indexOf("meta.com") !== -1 && href.indexOf("accountscenter.meta.com") === -1);
      case PHASES.MUSE_ACCESS:
        return href.indexOf("muse.ai") !== -1 || href.indexOf("auth.meta.com") !== -1;
      case PHASES.TWO_FACTOR_START:
      case PHASES.TWO_FACTOR_APP:
        if (href.indexOf("accountscenter.meta.com") === -1) return false;
        if (href.indexOf("contact_points") !== -1 || href.indexOf("/home") !== -1) return false;
        return (
          href.indexOf("two_factor") !== -1 ||
          href.indexOf("password_and_security") !== -1 ||
          href.indexOf("login_and_security") !== -1 ||
          href.indexOf("checkpoint") !== -1 ||
          href.indexOf("challenge") !== -1
        );
      case PHASES.CONTACT_POINTS_PHONE:
        return href.indexOf("accountscenter.meta.com") !== -1 && (href.indexOf("contact_points") !== -1 || href.indexOf("/home") !== -1);
      case PHASES.CONTACT_POINTS_DELETE_EMAIL:
        if (href.indexOf("accountscenter.meta.com") === -1) return false;
        if (href.indexOf("contact_points") !== -1) return true;
        return Boolean(task && task.stepStates && task.stepStates.deleteInitiated && href.indexOf("/home") !== -1);
      default:
        return true;
    }
  }

  async function executePhase(session) {
    if (!session || !session.task) return;
    if (!isCurrentUrlValidForPhase(session.task.phase, session.task)) {
      return;
    }
    var taskKey = session.runId + ":" + (session.task.email || "");
    var seqKey = taskKey + ":" + session.task.phaseSeq;
    var key = taskKey + ":" + session.task.phase + ":" + session.task.phaseSeq;
    if (completedSeqKeys[seqKey]) {
      return;
    }
    if (taskKey === lastTaskKey && session.task.phaseSeq < highestSeenSeq) {
      return;
    }
    if (key === lastHandledKey && activeController && !activeController.signal.aborted) {
      return;
    }

    if (taskKey !== lastTaskKey) {
      lastTaskKey = taskKey;
      highestSeenSeq = session.task.phaseSeq || 0;
    } else if ((session.task.phaseSeq || 0) > highestSeenSeq) {
      highestSeenSeq = session.task.phaseSeq;
    }

    if (activeController) {
      activeController.abort();
    }
    var controller = new AbortController();
    activeController = controller;
    lastHandledKey = key;

    try {
      switch (session.task.phase) {
        case PHASES.FORGOT_PASSWORD:
          await runForgotPasswordPhase(session, controller.signal);
          break;
        case PHASES.OTP_AND_NEW_PASSWORD:
          await runOtpAndNewPasswordPhase(session, controller.signal);
          break;
        case PHASES.MUSE_ACCESS:
          await runMuseAccessPhase(session, controller.signal);
          break;
        case PHASES.TWO_FACTOR_START:
          await runTwoFactorStartPhase(session, controller.signal);
          break;
        case PHASES.CONTACT_POINTS_PHONE:
          await runContactPointsPhonePhase(session, controller.signal);
          break;
        case PHASES.TWO_FACTOR_APP:
          await runTwoFactorAppPhase(session, controller.signal);
          break;
        case PHASES.CONTACT_POINTS_DELETE_EMAIL:
          await runDeleteEmailPhase(session, controller.signal);
          break;
        default:
          break;
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        await sendMsg({
          type: "PHASE_FAILED",
          runId: session.runId,
          phaseSeq: session.task.phaseSeq,
          reason: err && err.message ? err.message : "Content script exception"
        });
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  }

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || !msg.type) return false;
      if (msg.type === "EXECUTE_PHASE") {
        sendResponse({ ack: true });
        executePhase(msg);
        return true;
      }
      return false;
    });

    var readyRetryTimer = null;
    function requestContentReadyWithRetry(maxAttempts, attemptIndex) {
      var attempt = attemptIndex || 0;
      if (readyRetryTimer) {
        clearTimeout(readyRetryTimer);
        readyRetryTimer = null;
      }
      if (activeController && !activeController.signal.aborted) {
        return;
      }
      var curHref = "";
      try {
        curHref = typeof window !== "undefined" && window.location ? String(window.location.href || "") : "";
      } catch (_) {}
      sendMsg({ type: "CONTENT_READY", url: curHref }).then(function (resp) {
        if (resp && resp.active && resp.task) {
          executePhase(resp);
          return;
        }
        if (resp && (resp.idle || resp.wrongUrl)) {
          return;
        }
        if (attempt + 1 < (maxAttempts || 6)) {
          readyRetryTimer = setTimeout(function () {
            requestContentReadyWithRetry(maxAttempts || 6, attempt + 1);
          }, 900);
          if (readyRetryTimer && typeof readyRetryTimer.unref === "function") {
            readyRetryTimer.unref();
          }
        }
      });
    }

    requestContentReadyWithRetry(6, 0);
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("pageshow", function () {
        if (!activeController || activeController.signal.aborted) {
          requestContentReadyWithRetry(4, 0);
        }
      });
    }
  }

  var exported = {
    PHASES: PHASES,
    isVisible: isVisible,
    isPageSettled: isPageSettled,
    detectLoadingState: detectLoadingState,
    detectNetworkIssue: detectNetworkIssue,
    detectScreenState: detectScreenState,
    inspectButtonState: inspectButtonState,
    isActualOtpCodeScreen: isActualOtpCodeScreen,
    isCountryCorrectOnPhoneScreen: isCountryCorrectOnPhoneScreen,
    isCurrentUrlValidForPhase: isCurrentUrlValidForPhase,
    setReactInput: setReactInput,
    robustClick: robustClick,
    findClickableByTexts: findClickableByTexts,
    findClickableContainingEmail: findClickableContainingEmail,
    extractTotpSecretFromPage: extractTotpSecretFromPage,
    selectCountryInUI: selectCountryInUI,
    executePhase: executePhase
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.MetaContentEngine = exported;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
