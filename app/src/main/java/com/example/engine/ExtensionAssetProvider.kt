package com.example.engine

import android.content.Context

class ExtensionAssetProvider(private val context: Context) {

    private val cache = mutableMapOf<String, String>()

    fun readAsset(fileName: String): String {
        return cache.getOrPut(fileName) {
            context.assets.open("ext/$fileName").bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
    }

    val documentStartContentScript: String by lazy {
        val shim = readAsset("chrome_content_shim.js")
        val contentJs = readAsset("content.js")
        buildString {
            append(shim)
            append("\n;(function(){\n")
            append("  var h = '';\n")
            append("  try { h = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase(); } catch(_) {}\n")
            append("  if (h !== 'meta.com' && !h.endsWith('.meta.com') && h !== 'muse.ai') return;\n")
            append("  if (window.__META_CONTENT_ENGINE_LOADED__) return;\n")
            append("  window.__META_CONTENT_ENGINE_LOADED__ = true;\n")
            append("  function __bootMetaContent() {\n")
            append(contentJs)
            append("\n  }\n")
            append("  if (document.readyState === 'loading') {\n")
            append("    document.addEventListener('DOMContentLoaded', __bootMetaContent, { once: true });\n")
            append("  } else {\n")
            append("    __bootMetaContent();\n")
            append("  }\n")
            append("})();\n")
        }
    }
}
