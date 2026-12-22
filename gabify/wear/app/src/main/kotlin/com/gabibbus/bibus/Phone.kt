package com.gabibbus.bibus

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color as AColor
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

data class Now(
    val id: String = "", val title: String = "", val artist: String = "", val playing: Boolean = false, val moving: Boolean = false,
    val position: Long = 0, val at: Long = 0, val duration: Long = 0, val index: Int = 0, val count: Int = 0,
    val liked: Boolean = false, val shuffle: Boolean = false, val volume: Int = 50, val lang: String = "", val coverId: String = "",
) {
    fun positionNow(): Long {
        val gone = if (moving) (System.currentTimeMillis() - at).coerceIn(0, 6 * 3_600_000L) else 0
        return (position + gone).coerceAtMost(if (duration > 0) duration else Long.MAX_VALUE)
    }
}
/** Una riga: brano (con durata e provenienza: y YouTube, l file del telefono) o raccolta. */
data class Voice(val id: String, val title: String, val sub: String, val seconds: Int = 0, val from: String = "") {
    fun json(): JSONArray = JSONArray().put(id).put(title).put(sub).put(seconds).put(from)
    companion object { fun of(r: JSONArray) = Voice(r.optString(0), r.optString(1), r.optString(2), r.optInt(3), r.optString(4)) }
}
enum class Line { SEARCHING, OK, NO_PHONE, NO_APP }

/** Tutto cio' che si sa del telefono (l'altra meta' e' android/Watch.kt). Si legge e si scrive dal thread principale. */
object Phone : DataClient.OnDataChangedListener, MessageClient.OnMessageReceivedListener, CapabilityClient.OnCapabilityChangedListener {
    var now by mutableStateOf<Now?>(null)
    var cover by mutableStateOf<ImageBitmap?>(null)
    var accent by mutableStateOf(Color(0xFFC9D6F2))
    var queue by mutableStateOf<List<Voice>>(emptyList())
    var queueFrom by mutableStateOf(0)
    var line by mutableStateOf(Line.SEARCHING)
    var likes by mutableStateOf<Set<String>>(emptySet())
    val lists = androidx.compose.runtime.mutableStateMapOf<String, List<Voice>>()

    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newSingleThreadExecutor()
    var app: Context? = null; private set
    @Volatile var node: String? = null; private set
    private var coverId = ""
    private var opened = false
    /** Le prove automatiche mettono qui un finto telefono. */
    var fake: ((JSONObject) -> Unit)? = null

    fun open(ctx: Context) {
        app = ctx.applicationContext
        if (fake != null || opened) return
        opened = true
        try {
            Wearable.getDataClient(ctx).addListener(this)
            Wearable.getMessageClient(ctx).addListener(this)
            Wearable.getCapabilityClient(ctx).addListener(this, "bibus_telefono")
            // l'ultimo stato e' gia' sull'orologio: si vede subito, poi si aggiorna
            Wearable.getDataClient(ctx).dataItems.addOnSuccessListener { b -> b.forEach { if (it.uri.path?.startsWith("/bibus/") == true) read(it.freeze()) }; b.release() }
        } catch (_: Throwable) {}
        find()
    }

    fun close() {
        val c = app ?: return
        if (fake != null || !opened) return
        opened = false
        try {
            Wearable.getDataClient(c).removeListener(this); Wearable.getMessageClient(c).removeListener(this); Wearable.getCapabilityClient(c).removeListener(this)
        } catch (_: Throwable) {}
    }

    /** Cosa si e' trovato, da leggere a schermo quando non ci si parla. */
    var report by mutableStateOf("")
    private var heard = 0L

    /** Il telefono ha parlato: da qui in poi si sa con chi. */
    private fun hear(from: String) {
        heard = System.currentTimeMillis()
        main.post {
            node = from
            if (line != Line.OK) { line = Line.OK; Store.go(); if (lists["radice"] == null) { want("radice"); want("preferiti") } }
        }
    }

    fun find() {
        val c = app ?: return
        if (fake != null) { line = Line.OK; return }
        work.execute {
            val r = try {
                try { Tasks.await(Wearable.getCapabilityClient(c).addLocalCapability("bibus_orologio")) } catch (_: Throwable) {} // gia' dichiarata
                val with = Tasks.await(Wearable.getCapabilityClient(c).getCapability("bibus_telefono", CapabilityClient.FILTER_REACHABLE)).nodes
                val best = with.firstOrNull { it.isNearby } ?: with.firstOrNull()
                if (best != null) { node = best.id; report = ""; Line.OK } else {
                    // l'elenco delle app dell'altro dispositivo puo' essere in ritardo o mancare: si chiama lo stesso, e se risponde e' lui
                    val near = Tasks.await(Wearable.getNodeClient(c).connectedNodes)
                    var note = ""
                    for (n in near) note = try { Tasks.await(Wearable.getMessageClient(c).sendMessage(n.id, "/bibus/cmd", "{\"c\":\"ciao\"}".toByteArray())); n.displayName + ": chiamato" } catch (e: Throwable) { n.displayName + ": " + (e.cause?.message ?: e.message ?: "errore").take(60) }
                    if (near.isNotEmpty()) Thread.sleep(1500)
                    report = note
                    if (near.isEmpty()) Line.NO_PHONE else if (System.currentTimeMillis() - heard < 6000) Line.OK else Line.NO_APP
                }
            } catch (e: Throwable) { report = (e.cause?.message ?: e.message ?: "").take(80); Line.NO_PHONE }
            main.post { line = r; if (r == Line.OK) { Store.go(); ask("ciao"); want("preferiti"); if (lists["radice"] == null) want("radice") } }
        }
    }

    override fun onCapabilityChanged(info: CapabilityInfo) = find()
    override fun onDataChanged(events: com.google.android.gms.wearable.DataEventBuffer) { events.forEach { if (it.type == DataEvent.TYPE_CHANGED) it.dataItem.uri.host?.let { h -> hear(h) }; if (it.type == DataEvent.TYPE_CHANGED) read(it.dataItem.freeze()) } }
    override fun onMessageReceived(m: com.google.android.gms.wearable.MessageEvent) { hear(m.sourceNodeId); if (m.path == "/bibus/lista") list(String(m.data)) else if (m.path == "/bibus/chiamo") ask("ciao") }

    private fun read(item: DataItem) {
        val map = DataMapItem.fromDataItem(item).dataMap
        val text = map.getString("s") ?: return
        when (item.uri.path) {
            "/bibus/coda" -> main.post { queueText(text) }
            "/bibus/stato" -> {
                main.post { state(text) }
                val a = map.getAsset("c") ?: return
                val id = JSONObject(text).optString("id")
                val c = app ?: return
                work.execute {
                    if (id == coverId) return@execute
                    try {
                        val b = Tasks.await(Wearable.getDataClient(c).getFdForAsset(a)).inputStream.use { BitmapFactory.decodeStream(it) } ?: return@execute
                        picture(id, b)
                    } catch (_: Throwable) {}
                }
            }
        }
    }

    fun state(text: String) {
        val o = JSONObject(text)
        val old = now
        // appena si cambia brano la vecchia copertina non c'entra piu'
        if (old != null && old.id != o.optString("id") && o.optString("id") != coverId) { cover = null; coverId = "" }
        now = Now(
            o.optString("id"), o.optString("title"), o.optString("artist"), o.optBoolean("playing"), o.optBoolean("moving"),
            o.optLong("position"), o.optLong("at"), o.optLong("duration"), o.optInt("index"), o.optInt("count"),
            o.optBoolean("liked"), o.optBoolean("shuffle"), if (System.currentTimeMillis() < volumeHold) now?.volume ?: 50 else o.optInt("volume", 50), o.optString("lang"), o.optString("cover"),
        )
    }

    fun queueText(text: String) {
        val o = JSONObject(text); val a = o.getJSONArray("items")
        queueFrom = o.optInt("from")
        queue = List(a.length()) { Voice.of(a.getJSONArray(it)) }
    }

    fun list(text: String) {
        val o = JSONObject(text); val a = o.getJSONArray("items")
        val rows = List(a.length()) { Voice.of(a.getJSONArray(it)) }
        main.post { val l = o.getString("l"); lists[l] = rows; if (l == "preferiti") likes = rows.map { it.id }.toSet(); if (l.startsWith("radio/")) Here.radio(l.removePrefix("radio/"), rows) }
    }

    fun picture(id: String, b: Bitmap) {
        val c = dominant(b); val i = b.asImageBitmap()
        main.post { if (now == null || now?.id == id) { coverId = id; cover = i; accent = c } }
    }

    /** La tinta piu' viva della copertina, schiarita quanto basta per leggersi sul nero. */
    fun dominant(b: Bitmap): Color {
        val s = Bitmap.createScaledBitmap(b, 24, 24, true)
        val weight = FloatArray(12); val sum = Array(12) { FloatArray(3) }; val hsv = FloatArray(3)
        for (y in 0 until 24) for (x in 0 until 24) {
            AColor.colorToHSV(s.getPixel(x, y), hsv)
            val w = hsv[1] * hsv[1] * hsv[2]; val k = (hsv[0] / 30f).toInt() % 12
            weight[k] += w; sum[k][0] += hsv[0] * w; sum[k][1] += hsv[1] * w; sum[k][2] += hsv[2] * w
        }
        val k = weight.indices.maxBy { weight[it] }
        if (weight[k] < 6f) return Color(0xFFDDE3F0)
        return Color(AColor.HSVToColor(floatArrayOf(sum[k][0] / weight[k], (sum[k][1] / weight[k]).coerceIn(.28f, .46f), 1f)))
    }

    // ---------- comandi: l'orologio mostra subito l'effetto, poi arriva la conferma ----------
    private var volumeHold = 0L

    fun ask(c: String, fill: JSONObject.() -> Unit = {}) {
        val o = JSONObject().put("c", c).apply(fill)
        fake?.let { it(o); return }
        val n = node ?: return find()
        val ctx = app ?: return
        Wearable.getMessageClient(ctx).sendMessage(n, "/bibus/cmd", o.toString().toByteArray()).addOnFailureListener { node = null; find() }
    }

    fun toggle() { now = now?.let { val t = System.currentTimeMillis(); it.copy(playing = !it.playing, moving = !it.playing, position = it.positionNow(), at = t) }; ask("toggle") }
    fun like() { now = now?.let { it.copy(liked = !it.liked) }; ask("like") }
    fun shuffle() { now = now?.let { it.copy(shuffle = !it.shuffle) }; ask("shuffle") }
    fun jump(i: Int) { ask("jump") { put("v", i) } }
    fun want(l: String) { ask("lista") { put("l", l) } }
    fun play(l: String, id: String, mix: Boolean = false) { ask("suona") { put("l", l); put("id", id); put("mix", mix) } }

    private val sendVolume = Runnable { now?.let { n -> ask("vol") { put("v", n.volume) } } }
    private var volumeSent = 0L
    fun volume(v: Int) {
        now = now?.copy(volume = v.coerceIn(0, 100)); volumeHold = System.currentTimeMillis() + 1500
        main.removeCallbacks(sendVolume)
        val t = System.currentTimeMillis()
        if (t - volumeSent > 120) { volumeSent = t; sendVolume.run() } else main.postDelayed(sendVolume, 120)
    }
}
