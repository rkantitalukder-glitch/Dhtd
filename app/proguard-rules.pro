# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Preserve WebView JavascriptInterface bridges used by the extension engine.
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.example.engine.ExtensionBridgeHost$BgJsBridge { *; }
-keep class com.example.engine.TabWebViewPool$FallbackJsBridge { *; }

# Keep AndroidX WebKit reply proxies & model classes safe under R8.
-keepattributes Signature,InnerClasses,EnclosingMethod
-keep class com.example.model.** { *; }
