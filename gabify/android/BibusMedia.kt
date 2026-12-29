package __PACKAGE__

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject

/** Ponte tra la pagina web (JS) e il motore audio di Android. */
@UnstableApi
object BibusMedia {
    @Volatile var webView: WebView? = null
    @Volatile var activity: Activity? = null
    @Volatile var expanded = false
    /** Usato solo dalla build di prova. */
    var appForTest: Context? = null
    var onExpanded: ((Boolean) -> Unit)? = null
    @Volatile var wanted: String? = null
    fun open(i: android.content.Intent?) {
        val u = i?.data?.takeIf { it.scheme == "bibus" && it.authority == "artista" } ?: return
        wanted = JSONObject().put("id", u.getQueryParameter("id") ?: "").put("name", u.getQueryParameter("name") ?: return).toString()
        i.data = null
        send("open")
    }
    private val main = Handler(Looper.getMainLooper())
    private var link: ListenableFuture<MediaController>? = null

    /** Lingua scelta nell'app, per notifica e Android Auto. */
    fun language(ctx: Context): String = ctx.getSharedPreferences("bibus", Context.MODE_PRIVATE).getString("lang", null) ?: java.util.Locale.getDefault().language

    fun attach(act: Activity, view: WebView) {
        activity = act
        webView = view
        val app = act.applicationContext
        Engine.init(app)
        // finche' l'interfaccia e' aperta il servizio resta collegato: puo' cosi' andare in primo piano quando suona
        if (link == null) link = MediaController.Builder(app, SessionToken(app, ComponentName(app, BibusMediaService::class.java))).buildAsync()
        // la barra di Android compariva sopra l'animazione d'avvio: le liste hanno gia' la loro
        view.isVerticalScrollBarEnabled = false
        view.isHorizontalScrollBarEnabled = false
        view.addJavascriptInterface(Bridge(act.applicationContext), "BibusNative")
        if (Build.VERSION.SDK_INT >= 33 &&
            act.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) act.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    /** Da Android 17 parlare con gli altri dispositivi del Wi-Fi richiede un permesso: senza, le connessioni cadono nel silenzio. */
    private const val LAN = "android.permission.ACCESS_LOCAL_NETWORK"
    const val LAN_REQUEST = 8
    private fun lanOk(ctx: Context) = Build.VERSION.SDK_INT < 37 || ctx.checkSelfPermission(LAN) == PackageManager.PERMISSION_GRANTED
    fun lanAnswer(act: Activity) = send("lan", if (lanOk(act)) "true" else "false")

    fun detach(act: Activity) {
        if (activity !== act) return
        activity = null; webView = null
        link?.let { MediaController.releaseFuture(it) }
        link = null
    }

    /** Novita' dal motore: `state` con lo stato completo, `likes` quando cambiano i preferiti. */
    fun send(type: String, json: String = "null") {
        if (webView == null) return
        val js = "window.bibusEvent && window.bibusEvent('$type',$json)"
        main.post { try { webView?.evaluateJavascript(js, null) } catch (_: Throwable) {} }
    }

    /** Azione per la pagina (tasto indietro). */
    fun sendAction(action: String) {
        val v = webView ?: return
        val js = "window.bibusAction && window.bibusAction(" + JSONObject.quote(action) + ")"
        main.post { try { v.evaluateJavascript(js, null) } catch (_: Throwable) {} }
    }

    class Bridge(private val ctx: Context) {
        private fun go(f: () -> Unit) { Engine.main.post { try { f() } catch (e: Throwable) { android.util.Log.e("Bibus", "motore", e) } } }

        @JavascriptInterface fun load(queue: String, index: Int, at: Double, play: Boolean) = go { Engine.load(Core.list(JSONArray(queue)), index, at.toLong(), play) }
        @JavascriptInterface fun edit(queue: String, index: Int) = go { Engine.edit(Core.list(JSONArray(queue)), index) }
        @JavascriptInterface fun jump(index: Int) = go { Engine.jump(index) }
        @JavascriptInterface fun resume(play: Boolean) = Engine.resume(play)
        @JavascriptInterface fun play() = go { Engine.start() }
        @JavascriptInterface fun pause() = go { Engine.player.pause() }
        @JavascriptInterface fun next() = go { Engine.player.seekToNext(); Engine.start() }
        @JavascriptInterface fun prev() = go { Engine.player.seekToPrevious(); Engine.start() }
        @JavascriptInterface fun seek(ms: Double) = go { Engine.player.seekTo(ms.toLong()) }
        @JavascriptInterface fun state(): String = Engine.state()
        @JavascriptInterface fun queue(): String = Engine.queue()
        @JavascriptInterface fun likes() { Engine.work.execute { try { Engine.readLikes() } catch (_: Throwable) {}; Engine.main.post { Widgets.touch() } } }

        @JavascriptInterface
        fun options(json: String) = go {
            val o = JSONObject(json)
            ctx.getSharedPreferences("bibus", Context.MODE_PRIVATE).edit().putString("lang", o.optString("lang", "it")).apply()
            Engine.options(o)
        }

        /** Campioni per Vibing. */
        @JavascriptInterface fun samples(): String = android.util.Base64.encodeToString(Sound.recent(), android.util.Base64.NO_WRAP)

        /** Ricorda lo sfondo del tema per il prossimo avvio. */
        @JavascriptInterface
        fun background(color: String) {
            ctx.getSharedPreferences("bibus", Context.MODE_PRIVATE).edit().putString("bg", color).apply()
        }

        /** Come si presenta questo telefono agli altri dispositivi nel Sync. */
        @JavascriptInterface
        fun model(): String = android.provider.Settings.Global.getString(ctx.contentResolver, "device_name")?.takeIf { it.isNotBlank() } ?: Build.MODEL

        /** Vero se la rete locale e' gia' permessa; altrimenti chiede, e la risposta arriva alla pagina con l'evento `lan`. */
        @JavascriptInterface
        fun lan(): Boolean {
            if (lanOk(ctx)) return true
            go { activity?.requestPermissions(arrayOf(LAN), LAN_REQUEST) ?: send("lan", "false") }
            return false
        }

        /** Dopo un rifiuto Android non mostra piu' la domanda: resta la pagina dell'app nelle impostazioni. */
        @JavascriptInterface
        fun appSettings() = go {
            activity?.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", ctx.packageName, null)))
        }

        /** Apre l'installazione di sistema. "allow": prima va dato a Bibus il permesso di installare app. */
        @JavascriptInterface
        fun install(path: String): String {
            val pm = ctx.packageManager
            if (!pm.canRequestPackageInstalls()) {
                go { activity?.startActivity(android.content.Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, android.net.Uri.fromParts("package", ctx.packageName, null))) }
                return "allow"
            }
            go {
                val u = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".fileprovider", java.io.File(path))
                activity?.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive").addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION))
            }
            return "ok"
        }

        /** Con i testi aperti e la musica che va lo schermo resta acceso. */
        @JavascriptInterface
        fun awake(on: Boolean) = go {
            val f = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            activity?.window?.let { if (on) it.addFlags(f) else it.clearFlags(f) }
        }

        /** Orologio: "muto:nome" se e' collegato ma Bibus la' non risponde, "" se non ce n'e' uno con Bibus, "limitata" se Android puo' bloccare l'avvio dal polso, "ok" altrimenti. */
        @JavascriptInterface
        fun watch(): String = if (!Watch.near) { if (Watch.name.isEmpty()) "" else "muto:" + Watch.name } else if (Watch.free(ctx)) "ok" else "limitata"

        /** Exportify nel browser del telefono. */
        @JavascriptInterface
        fun exportify() = go {
            activity?.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse("https://exportify.net")))
        }

        /** Manda un testo con l'app che si preferisce. */
        @JavascriptInterface
        fun share(text: String) = go {
            val i = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text)
            activity?.startActivity(android.content.Intent.createChooser(i, null))
        }

        /** Un file preparato dal nucleo (backup o CSV) finisce tra i Download, dove si trova con qualunque app. */
        @JavascriptInterface
        fun saveFile(path: String, name: String): Boolean = try {
            val f = java.io.File(path)
            if (Build.VERSION.SDK_INT < 29 || !f.canonicalPath.startsWith(ctx.cacheDir.canonicalPath + "/")) false else {
                val v = android.content.ContentValues().apply {
                    put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name)
                    put(android.provider.MediaStore.Downloads.MIME_TYPE, if (name.endsWith(".csv")) "text/csv" else "application/json")
                }
                val u = ctx.contentResolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!
                ctx.contentResolver.openOutputStream(u)!!.use { o -> f.inputStream().use { it.copyTo(o) } }
                f.delete(); true
            }
        } catch (e: Throwable) { android.util.Log.w("Bibus", "salvataggio", e); false }

        /** Cambiato qualcosa che i widget mostrano. */
        @JavascriptInterface fun widget() = go { Widgets.touch() }

        /** Artista toccato su un widget: la pagina lo ritira quando e' pronta. */
        @JavascriptInterface fun wanted(): String { val w = wanted; wanted = null; return w ?: "null" }

        @JavascriptInterface
        fun callWatch() = go { Watch.call() }

        @JavascriptInterface
        fun freeWatch() = go {
            activity?.startActivity(android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.fromParts("package", ctx.packageName, null)))
        }

        /** Orologio e icone di sistema leggibili sullo sfondo del tema, anche se il telefono e' in modalita' chiara. */
        @JavascriptInterface
        fun bars(dark: Boolean) = go {
            activity?.window?.let { w -> androidx.core.view.WindowCompat.getInsetsController(w, w.decorView).apply { isAppearanceLightStatusBars = dark; isAppearanceLightNavigationBars = dark } }
        }

        private val icons = listOf("scura", "chiara", "scura_wings", "chiara_wings", "ascii")
        private fun alias(name: String) = ComponentName(ctx.packageName, BibusMedia::class.java.name.substringBeforeLast('.') + ".Icona_" + name)

        /** Icona attiva nel launcher. */
        @JavascriptInterface
        fun icon(): String = icons.firstOrNull {
            ctx.packageManager.getComponentEnabledSetting(alias(it)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } ?: "scura"

        /** Prima si accende la nuova e poi si spengono le altre, cosi' l'app non resta mai senza icona. */
        @JavascriptInterface
        fun setIcon(name: String) {
            if (name !in icons) return
            val pm = ctx.packageManager
            pm.setComponentEnabledSetting(alias(name), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
            for (other in icons) if (other != name) {
                pm.setComponentEnabledSetting(alias(other), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
            }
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
