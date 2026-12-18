package __PACKAGE__

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/** Ponte tra la pagina web (JS) e le notifiche/isola di Android. */
object GabifyMedia {
    @Volatile var state: JSONObject = JSONObject()
    @Volatile var webView: WebView? = null
    @Volatile var activity: Activity? = null
    @Volatile var expanded = false
    var onExpanded: ((Boolean) -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())

    fun attach(act: Activity, view: WebView) {
        activity = act
        webView = view
        view.addJavascriptInterface(Bridge(act.applicationContext), "GabifyNative")
        if (Build.VERSION.SDK_INT >= 33 &&
            act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) act.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    /** Comando arrivato dalla notifica: lo passo alla pagina. */
    fun sendAction(action: String) {
        val v = webView ?: return
        val js = "window.gabifyAction && window.gabifyAction(" + JSONObject.quote(action) + ")"
        main.post { try { v.evaluateJavascript(js, null) } catch (_: Throwable) {} }
    }

    class Bridge(private val ctx: android.content.Context) {
        @JavascriptInterface
        fun update(json: String) {
            val s = try { JSONObject(json) } catch (_: Throwable) { return }
            state = s
            val running = GabifyMediaService.instance
            if (running != null) running.refresh()
            else if (s.optBoolean("playing")) {
                try {
                    val i = Intent(ctx, GabifyMediaService::class.java)
                    if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun stop() { GabifyMediaService.instance?.shutdown() }

        @JavascriptInterface
        fun setExpanded(on: Boolean) {
            expanded = on
            val act = activity ?: return
            act.runOnUiThread { onExpanded?.invoke(on) }
        }

        /** Diagnostica mostrata in Personalizza. */
        @JavascriptInterface
        fun status(): String = HyperIsland.describe(ctx)
    }
}
