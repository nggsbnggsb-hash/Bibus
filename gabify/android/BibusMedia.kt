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
object BibusMedia {
    @Volatile var state: JSONObject = JSONObject()
    @Volatile var webView: WebView? = null
    @Volatile var activity: Activity? = null
    @Volatile var expanded = false
    var onExpanded: ((Boolean) -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())

    fun attach(act: Activity, view: WebView) {
        activity = act
        webView = view
        view.addJavascriptInterface(Bridge(act.applicationContext), "BibusNative")
        if (Build.VERSION.SDK_INT >= 33 &&
            act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) act.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    /** Comando arrivato dalla notifica: lo passo alla pagina. */
    fun sendAction(action: String) {
        val v = webView ?: return
        val js = "window.bibusAction && window.bibusAction(" + JSONObject.quote(action) + ")"
        main.post { try { v.evaluateJavascript(js, null) } catch (_: Throwable) {} }
    }

    class Bridge(private val ctx: android.content.Context) {
        @JavascriptInterface
        fun update(json: String) {
            val s = try { JSONObject(json) } catch (_: Throwable) { return }
            state = s
            val running = BibusMediaService.instance
            if (running != null) running.refresh()
            else if (s.optBoolean("playing")) {
                try {
                    val i = Intent(ctx, BibusMediaService::class.java)
                    if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
                } catch (_: Throwable) {}
            }
        }

        @JavascriptInterface
        fun stop() { BibusMediaService.instance?.shutdown() }

        /** Ricorda lo sfondo del tema per il prossimo avvio. */
        @JavascriptInterface
        fun background(color: String) {
            ctx.getSharedPreferences("bibus", android.content.Context.MODE_PRIVATE).edit().putString("bg", color).apply()
        }

        /** Frequenza attuale dello schermo, mostrata in Personalizza. */
        @JavascriptInterface
        fun hertz(): Int = try {
            @Suppress("DEPRECATION")
            Math.round(activity!!.windowManager.defaultDisplay.refreshRate)
        } catch (_: Throwable) { 0 }

        @JavascriptInterface
        fun setExpanded(on: Boolean) {
            expanded = on
            val act = activity ?: return
            act.runOnUiThread { onExpanded?.invoke(on) }
        }
    }
}
