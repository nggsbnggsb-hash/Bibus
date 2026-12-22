package __PACKAGE__

import android.content.Context
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject

/** Il nucleo Rust (src-tauri/src/android.rs). Le chiamate bloccano: mai dal thread principale. */
object Core {
    init { System.loadLibrary("bibus_lib") }

    @JvmStatic private external fun call(cmd: String, arg: String): String

    private lateinit var app: Context
    fun attach(ctx: Context) { app = ctx.applicationContext }

    @Synchronized private fun dirs(o: JSONObject) = o
        .put("data", app.dataDir.absolutePath)
        .put("cache", app.cacheDir.absolutePath)
        .put("music", app.getExternalFilesDir(Environment.DIRECTORY_MUSIC)?.absolutePath ?: "")

    /** Risposta grezza: oggetto, elenco, testo o booleano secondo il comando. */
    fun ask(cmd: String, vararg args: Pair<String, Any?>): Any {
        val o = JSONObject()
        for ((k, v) in args) o.put(k, v)
        val r = JSONObject(call(cmd, dirs(o).toString()))
        if (r.has("err")) throw java.io.IOException(r.getString("err"))
        return r.get("ok")
    }

    val base: JSONObject by lazy { ask("start") as JSONObject }
    fun settings() = ask("settings") as JSONObject
    fun tracks(cmd: String, vararg args: Pair<String, Any?>) = list(ask(cmd, *args) as JSONArray)

    fun list(a: JSONArray?): List<JSONObject> = if (a == null) emptyList() else (0 until a.length()).mapNotNull { a.optJSONObject(it) }
}
