(function (root) {
  "use strict";

  var params = new URLSearchParams(root.location ? root.location.search : "");
  var tabIndex = parseInt(params.get("tabIndex") || "0", 10) || 0;
  var bridge = (root.parent && root.parent.AndroidBgBridge) || root.AndroidBgBridge;

  var runtimeMessageListeners = [];
  var installedListeners = [];
  var tabUpdatedListeners = [];
  var alarmListeners = [];
  var alarmTimers = Object.create(null);

  var nativeFetch = root.fetch.bind(root);
  root.fetch = function (input, init) {
    try {
      var customBase = root.__META_FINAL_API_BASE__;
      if (customBase && customBase !== "https://tempmail.plus/api" && typeof input === "string") {
        var normalizedBase = String(customBase).replace(/\/+$/, "");
        if (input.indexOf("https://tempmail.plus/api") === 0) {
          input = normalizedBase + input.slice("https://tempmail.plus/api".length);
        }
      }
    } catch (_) {}
    return nativeFetch(input, init);
  };

  function safeParse(str, fallback) {
    if (!str) return fallback;
    try {
      return JSON.parse(str);
    } catch (_) {
      return fallback;
    }
  }

  root.chrome = {
    runtime: {
      lastError: null,
      onInstalled: {
        addListener: function (fn) {
          if (typeof fn === "function") installedListeners.push(fn);
        }
      },
      onMessage: {
        addListener: function (fn) {
          if (typeof fn === "function") runtimeMessageListeners.push(fn);
        }
      },
      sendMessage: function (msg, cb) {
        try {
          if (msg && msg.type === "STATE_UPDATED" && bridge && bridge.onStateUpdated) {
            bridge.onStateUpdated(tabIndex, JSON.stringify(msg.state || {}));
          }
        } catch (_) {}
        if (typeof cb === "function") {
          try { cb({}); } catch (_) {}
        }
        return Promise.resolve({});
      }
    },
    storage: {
      local: {
        get: function (key, cb) {
          var result = {};
          try {
            var raw = bridge ? bridge.storageGet(tabIndex, String(key || "")) : "";
            if (raw) {
              result[String(key)] = safeParse(raw, null);
            }
          } catch (_) {}
          if (typeof cb === "function") {
            try { cb(result); } catch (_) {}
          }
          return Promise.resolve(result);
        },
        set: function (obj, cb) {
          try {
            if (bridge && obj && typeof obj === "object") {
              var keys = Object.keys(obj);
              for (var i = 0; i < keys.length; i++) {
                var k = keys[i];
                bridge.storageSet(tabIndex, k, JSON.stringify(obj[k]));
                if (k === "metaTaskState" && bridge.onStateUpdated) {
                  bridge.onStateUpdated(tabIndex, JSON.stringify(obj[k] || {}));
                }
              }
            }
          } catch (_) {}
          if (typeof cb === "function") {
            try { cb(); } catch (_) {}
          }
          return Promise.resolve();
        }
      }
    },
    tabs: {
      get: function (tabId) {
        var url = bridge ? String(bridge.getTabUrl(tabIndex) || "") : "";
        var status = bridge ? String(bridge.getTabStatus(tabIndex) || "complete") : "complete";
        return Promise.resolve({
          id: tabIndex + 1,
          url: url,
          status: status,
          active: true
        });
      },
      create: function (props) {
        var url = (props && props.url) || "";
        if (bridge && url) {
          bridge.navigateTab(tabIndex, url);
        }
        return Promise.resolve({
          id: tabIndex + 1,
          url: url,
          status: "loading",
          active: true
        });
      },
      update: function (tabId, props) {
        var url = (props && props.url) || "";
        if (bridge && url) {
          bridge.navigateTab(tabIndex, url);
        }
        return Promise.resolve({
          id: tabIndex + 1,
          url: url,
          status: "loading",
          active: true
        });
      },
      reload: function () {
        if (bridge) {
          bridge.reloadTab(tabIndex);
        }
        return Promise.resolve();
      },
      sendMessage: function (tabId, msg) {
        if (bridge) {
          var ok = bridge.sendToTabContent(tabIndex, JSON.stringify(msg || {}));
          return Promise.resolve({ ack: Boolean(ok) });
        }
        return Promise.resolve({ ack: false });
      },
      onUpdated: {
        addListener: function (fn) {
          if (typeof fn === "function") tabUpdatedListeners.push(fn);
        }
      }
    },
    scripting: {
      executeScript: function () {
        if (bridge) {
          bridge.kickContentScript(tabIndex);
        }
        return Promise.resolve([]);
      }
    },
    alarms: {
      create: function (name, info) {
        var key = String(name || "default");
        if (alarmTimers[key]) {
          clearInterval(alarmTimers[key]);
        }
        var periodMs = Math.max(8000, Math.round(((info && info.periodInMinutes) || 0.5) * 60000));
        alarmTimers[key] = setInterval(function () {
          for (var i = 0; i < alarmListeners.length; i++) {
            try {
              alarmListeners[i]({ name: key });
            } catch (_) {}
          }
        }, periodMs);
      },
      clear: function (name) {
        var key = String(name || "default");
        if (alarmTimers[key]) {
          clearInterval(alarmTimers[key]);
          delete alarmTimers[key];
        }
        return Promise.resolve(true);
      },
      onAlarm: {
        addListener: function (fn) {
          if (typeof fn === "function") alarmListeners.push(fn);
        }
      }
    }
  };

  function dispatchRuntimeMessage(msg, sender, onReply) {
    var replied = false;
    function sendResponse(resp) {
      if (replied) return;
      replied = true;
      onReply(resp || {});
    }
    var keptAsync = false;
    for (var i = 0; i < runtimeMessageListeners.length; i++) {
      try {
        var res = runtimeMessageListeners[i](msg, sender, sendResponse);
        if (res === true) {
          keptAsync = true;
        }
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : "BG error" });
        return;
      }
    }
    if (!keptAsync && !replied) {
      sendResponse({});
    }
  }

  root.__extSetFinalApiBase = function (apiBase) {
    root.__META_FINAL_API_BASE__ = apiBase || "https://tempmail.plus/api";
  };

  root.__extDispatchFromContent = function (msgJson, callbackId, frameUrl) {
    var msg = safeParse(msgJson, {});
    var tabUrl = frameUrl || (bridge ? String(bridge.getTabUrl(tabIndex) || "") : "");
    var sender = {
      tab: {
        id: tabIndex + 1,
        url: tabUrl
      },
      url: tabUrl
    };
    dispatchRuntimeMessage(msg, sender, function (resp) {
      if (bridge && bridge.replyToContent) {
        bridge.replyToContent(tabIndex, String(callbackId || ""), JSON.stringify(resp || {}));
      }
    });
  };

  root.__extDispatchControl = function (msgJson, requestId) {
    var msg = safeParse(msgJson, {});
    var sender = {
      tab: {
        id: tabIndex + 1,
        url: bridge ? String(bridge.getTabUrl(tabIndex) || "") : ""
      }
    };
    dispatchRuntimeMessage(msg, sender, function (resp) {
      if (bridge && bridge.onControlReply) {
        bridge.onControlReply(tabIndex, String(requestId || ""), JSON.stringify(resp || {}));
      }
    });
  };

  root.__extNotifyTabUpdated = function (url, status) {
    var changeInfo = { status: status || "complete", url: url || "" };
    var tabObj = { id: tabIndex + 1, url: url || "", status: status || "complete", active: true };
    for (var i = 0; i < tabUpdatedListeners.length; i++) {
      try {
        tabUpdatedListeners[i](tabIndex + 1, changeInfo, tabObj);
      } catch (_) {}
    }
  };

  root.__extFireInstalled = function () {
    for (var i = 0; i < installedListeners.length; i++) {
      try {
        installedListeners[i]({ reason: "install" });
      } catch (_) {}
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
