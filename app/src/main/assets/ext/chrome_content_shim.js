(function (root) {
  "use strict";

  var host = "";
  try {
    host = (root.location && root.location.hostname ? root.location.hostname : "").toLowerCase();
  } catch (_) {}

  var isMetaHost = host === "meta.com" || host.endsWith(".meta.com") || host === "muse.ai";
  if (!isMetaHost) {
    return;
  }

  if (root.__META_CONTENT_SHIM_INSTALLED__) {
    return;
  }
  root.__META_CONTENT_SHIM_INSTALLED__ = true;

  var msgCounter = 0;
  var pendingCallbacks = Object.create(null);
  var messageListeners = [];

  function dispatchReply(msgId, resp) {
    var entry = pendingCallbacks[msgId];
    if (!entry) return;
    delete pendingCallbacks[msgId];
    if (entry.callback) {
      try {
        entry.callback(resp || {});
      } catch (_) {}
    }
    if (entry.resolve) {
      entry.resolve(resp || {});
    }
  }

  function dispatchIncoming(msg) {
    for (var i = 0; i < messageListeners.length; i++) {
      try {
        messageListeners[i](msg, {}, function () {});
      } catch (_) {}
    }
  }

  if (root.MetaNativeChannel) {
    root.MetaNativeChannel.onmessage = function (event) {
      try {
        var data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (!data || !data.kind) return;
        if (data.kind === "MSG_REPLY") {
          dispatchReply(data.msgId, data.resp);
        } else if (data.kind === "TO_CONTENT") {
          dispatchIncoming(data.msg);
        }
      } catch (_) {}
    };
  }

  root.__metaReceiveNativeReply = function (msgId, respJson) {
    try {
      dispatchReply(msgId, JSON.parse(respJson || "{}"));
    } catch (_) {
      dispatchReply(msgId, {});
    }
  };

  root.__metaReceiveFromBackground = function (msgJson) {
    try {
      dispatchIncoming(JSON.parse(msgJson || "{}"));
    } catch (_) {}
  };

  if (!root.chrome) root.chrome = {};
  root.chrome.runtime = {
    lastError: null,
    onMessage: {
      addListener: function (fn) {
        if (typeof fn === "function") {
          messageListeners.push(fn);
        }
      }
    },
    sendMessage: function (payload, callback) {
      var msgId = "c_" + (++msgCounter) + "_" + Math.random().toString(36).slice(2, 7);
      var currentUrl = "";
      try {
        currentUrl = root.location ? String(root.location.href || "") : "";
      } catch (_) {}

      return new Promise(function (resolve) {
        pendingCallbacks[msgId] = {
          callback: typeof callback === "function" ? callback : null,
          resolve: resolve
        };

        var packet = JSON.stringify({
          kind: "CONTENT_MSG",
          msgId: msgId,
          url: currentUrl,
          payload: payload || {}
        });

        try {
          if (root.MetaNativeChannel && typeof root.MetaNativeChannel.postMessage === "function") {
            root.MetaNativeChannel.postMessage(packet);
          } else if (root.MetaTabBridge && typeof root.MetaTabBridge.postFromContent === "function") {
            root.MetaTabBridge.postFromContent(packet);
          } else {
            dispatchReply(msgId, {});
          }
        } catch (_) {
          dispatchReply(msgId, {});
        }
      });
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
