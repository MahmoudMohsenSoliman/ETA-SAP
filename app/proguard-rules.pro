# واجهات JavaScript المحقونة في WebView يجب ألا يُعاد تسميتها
-keepclassmembers class com.vtf1.capture.** {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keep class com.vtf1.capture.MainActivity$* { *; }
# حذف سجلات التصحيح في الإصدار
-assumenosideeffects class android.util.Log {
    public static *** d(...);
    public static *** v(...);
    public static *** i(...);
}
