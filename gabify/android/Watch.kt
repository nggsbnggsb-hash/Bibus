package __PACKAGE__

import android.content.ComponentName
import android.content.Context
import android.database.ContentObserver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * L'altra meta' dell'app per l'orologio (cartella wear/). Stato, copertina e coda viaggiano come dati, che l'orologio ritrova
 * anche se il telefono si allontana; i comandi arrivano come messaggi. Senza un orologio con Bibus non si spedisce nulla.
 */
@UnstableApi
object Watch {
    private const val STATE = "/bibus/stato"
    private const val QUEUE = "/bibus/coda"
    const val LIST = "/bibus/lista"
    const val COMMAND = "/bibus/cmd"
    private const val WATCH_APP = "bibus_orologio"

    private lateinit var app: Context
    @Volatile var near = false; private set
    private var last = ""
    private var lastAt = 0L
    private var lastPos = 0L
    private var lastQueue = ""
    private var coverOf = ""
    @Volatile private var cover: ByteArray? = null
    private var link: ListenableFuture<MediaController>? = null
    private val audio get() = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    /** Solo per la build di prova: vede cio' che partirebbe verso l'orologio. */
    var spy: ((String, String) -> Unit)? = null

    fun init(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        try {
            val c = Wearable.getCapabilityClient(app)
            c.addListener({ found(it) }, WATCH_APP)
            c.addLocalCapability("bibus_telefono") // gia' dichiarata nelle risorse: qui si va sul sicuro
            c.getCapability(WATCH_APP, CapabilityClient.FILTER_ALL).addOnSuccessListener { found(it) }
            call()
        } catch (_: Throwable) {} // telefono senza i servizi Google
        app.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, object : ContentObserver(Engine.main) {
            override fun onChange(self: Boolean) { if (near) changed() }
        })
    }

    /** Fine della prova: torna a tacere. */
    fun quiet() { near = false }

    /** Nome dell'orologio collegato, anche se Bibus la' non risponde. */
    @Volatile var name = ""; private set

    /** Chiama gli orologi collegati: se Bibus e' aperto la' risponde, e da quel momento ci si parla. */
    fun call() {
        try {
            Wearable.getNodeClient(app).connectedNodes.addOnSuccessListener { all ->
                name = all.firstOrNull()?.displayName ?: ""
                for (n in all) Wearable.getMessageClient(app).sendMessage(n.id, "/bibus/chiamo", ByteArray(0))
            }
        } catch (_: Throwable) {}
    }

    private fun found(i: CapabilityInfo) { if (i.nodes.isNotEmpty()) { near = true; changed(); BibusMedia.send("watch") } }

    // ---------- verso l'orologio ----------
    private val publish = Runnable { try { send() } catch (_: Throwable) {} }

    /** Chiamata a ogni novita' del motore; piu' novita' vicine diventano un solo invio. */
    fun changed(now: Boolean = false) {
        if (!near && spy == null) return
        if (now) last = ""
        Engine.main.removeCallbacks(publish)
        Engine.main.postDelayed(publish, if (now) 0 else 180)
    }

    private fun volume(): Int {
        val a = audio
        return (a.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / a.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)).roundToInt()
    }

    private fun send() {
        val p = Engine.player
        val s = JSONObject(Engine.state())
        val t = Engine.track(p.currentMediaItem)
        val id = t?.optString("id") ?: ""
        val moving = p.isPlaying
        val pos = p.currentPosition
        val o = JSONObject()
            .put("id", id).put("title", t?.optString("title") ?: "").put("artist", t?.optString("artist") ?: "")
            .put("playing", s.optBoolean("playing")).put("moving", moving)
            .put("duration", s.optLong("duration")).put("index", p.currentMediaItemIndex).put("count", p.mediaItemCount)
            .put("liked", id in Engine.likes).put("shuffle", p.shuffleModeEnabled).put("repeat", p.repeatMode)
            .put("volume", volume()).put("lang", BibusMedia.language(app))
        val art = t?.let { Engine.art(it) }
        if (id != coverOf) {
            coverOf = id; cover = null
            if (art != null) Engine.work.execute {
                val b = try { square(app.contentResolver.openInputStream(art)!!.use { it.readBytes() }) } catch (_: Throwable) { null }
                if (b != null) Engine.main.post { if (coverOf == id) { cover = b; changed() } }
            }
        }
        val pic = cover
        o.put("cover", if (pic != null) id else "")
        // la posizione l'orologio la calcola da solo: si rispedisce solo se fa un salto
        val expected = lastPos + if (moving) SystemClock.elapsedRealtime() - lastAt else 0
        val sign = o.toString()
        if (sign != last || abs(pos - expected) > 1500) {
            last = sign; lastPos = pos; lastAt = SystemClock.elapsedRealtime()
            o.put("position", pos).put("at", System.currentTimeMillis())
            spy?.invoke(STATE, o.toString() + " copertina=" + (pic?.size ?: 0))
            put(STATE) { putString("s", o.toString()); if (pic != null) putAsset("c", Asset.createFromBytes(pic)) }
        }
        val from = (p.currentMediaItemIndex - 40).coerceAtLeast(0)
        val names = JSONArray()
        for (i in from until minOf(p.mediaItemCount, from + 160)) {
            val q = p.getMediaItemAt(i).mediaMetadata
            names.put(JSONArray().put(q.title?.toString() ?: "").put(q.artist?.toString() ?: ""))
        }
        val q = JSONObject().put("from", from).put("items", names).toString()
        if (q != lastQueue) { lastQueue = q; spy?.invoke(QUEUE, q); put(QUEUE) { putString("s", q) } }
    }

    private fun put(path: String, fill: com.google.android.gms.wearable.DataMap.() -> Unit) {
        if (!near) return
        val r = PutDataMapRequest.create(path)
        r.dataMap.fill(); r.dataMap.putLong("n", System.currentTimeMillis())
        Wearable.getDataClient(app).putDataItem(r.asPutDataRequest().setUrgent())
    }

    /** Quadrata, grande quanto lo schermo dell'orologio, senza le bande dei video. */
    private fun square(b: ByteArray): ByteArray? {
        val src = BitmapFactory.decodeByteArray(b, 0, b.size) ?: return null
        val n = minOf(src.width, src.height)
        val cut = Bitmap.createBitmap(src, (src.width - n) / 2, (src.height - n) / 2, n, n)
        val out = if (n > 466) Bitmap.createScaledBitmap(cut, 466, 466, true) else cut
        return ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 84, it) }.toByteArray()
    }

    // ---------- dall'orologio ----------
    /** Il servizio va tenuto collegato mentre si comanda: cosi' passa in primo piano quando la musica parte. */
    private fun withService(job: () -> Unit) {
        val f = link ?: MediaController.Builder(app, SessionToken(app, ComponentName(app, BibusMediaService::class.java))).buildAsync().also { link = it }
        f.addListener({ try { f.get(); job() } catch (_: Throwable) { link = null } }, { Engine.main.post(it) })
        Engine.main.removeCallbacks(leave)
        Engine.main.postDelayed(leave, 60_000)
    }
    private val leave = object : Runnable {
        override fun run() {
            if (Engine.player.isPlaying) { Engine.main.postDelayed(this, 60_000); return }
            link?.let { MediaController.releaseFuture(it) }; link = null
        }
    }

    fun command(from: String, text: String) {
        val o = try { JSONObject(text) } catch (_: Throwable) { return }
        if (!near) { near = true; BibusMedia.send("watch") }
        Engine.main.post {
            val p = Engine.player
            when (o.optString("c")) {
                "ciao" -> { lastQueue = ""; changed(true); Engine.work.execute { answer(from, "radice") } }
                "toggle" -> withService { if (p.playWhenReady && p.playbackState != androidx.media3.common.Player.STATE_IDLE && p.playbackState != androidx.media3.common.Player.STATE_ENDED) p.pause() else resume() }
                "next" -> withService { p.seekToNext(); Engine.start() }
                "prev" -> withService { p.seekToPrevious(); Engine.start() }
                "seek" -> p.seekTo(o.optLong("v").coerceAtLeast(0))
                "jump" -> withService { Engine.jump(o.optInt("v", -1)) }
                "like" -> Engine.toggleLike()
                "shuffle" -> { p.shuffleModeEnabled = !p.shuffleModeEnabled; BibusMedia.send("mode", "{\"shuffle\":${p.shuffleModeEnabled}}") }
                "vol" -> {
                    val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                    try { audio.setStreamVolume(AudioManager.STREAM_MUSIC, (o.optInt("v").coerceIn(0, 100) * max / 100f).roundToInt(), 0) } catch (_: Throwable) {}
                    changed()
                }
                "lista" -> Engine.work.execute { answer(from, o.optString("l")) }
                "suona" -> Engine.work.execute {
                    val all = try { tracks(o.optString("l")) } catch (_: Throwable) { emptyList() }
                    if (all.isEmpty()) return@execute
                    val mix = o.optBoolean("mix")
                    val i = all.indexOfFirst { it.optString("id") == o.optString("id") }.let { if (it >= 0) it else 0 }
                    Engine.main.post { withService { Engine.load(if (mix) all.shuffled() else all, if (mix) 0 else i, 0, true); Engine.rev++ } }
                }
            }
        }
    }

    private fun resume() {
        if (Engine.player.mediaItemCount == 0) Engine.remembered()?.let { Engine.load(it.first, it.second, it.third, true); Engine.rev++; return }
        Engine.start()
    }

    private fun lists() = Core.settings().optJSONObject("playlists") ?: JSONObject()
    private fun tracks(l: String): List<JSONObject> = when {
        l == "libreria" -> Core.tracks("library")
        l == "preferiti" -> Core.list(lists().optJSONArray("Preferiti")).asReversed()
        l.startsWith("playlist/") -> Core.list(lists().optJSONArray(l.removePrefix("playlist/")))
        else -> emptyList()
    }

    /** Elenchi per l'orologio: `radice` da' le raccolte, le altre i brani (un messaggio sta sotto i 100 KB). */
    private fun answer(node: String, l: String) {
        val items = JSONArray()
        try {
            if (l == "radice") {
                val all = lists()
                items.put(JSONArray().put("preferiti").put("").put(all.optJSONArray("Preferiti")?.length() ?: 0))
                items.put(JSONArray().put("libreria").put("").put(-1))
                all.keys().asSequence().filter { it != "Preferiti" }.sortedBy { it.lowercase() }.take(80).forEach { items.put(JSONArray().put("playlist/$it").put(it).put(all.optJSONArray(it)?.length() ?: 0)) }
            } else tracks(l).take(300).forEach { items.put(JSONArray().put(it.optString("id")).put(it.optString("title").take(80)).put(it.optString("artist").take(60))) }
        } catch (_: Throwable) {}
        val text = JSONObject().put("l", l).put("items", items).toString()
        spy?.invoke(LIST, text)
        try { Wearable.getMessageClient(app).sendMessage(node, LIST, text.toByteArray()) } catch (_: Throwable) {}
    }

    /** Per avviare la musica dal polso a Bibus chiuso, Android vuole che l'app non sia limitata dal risparmio energetico. */
    fun free(ctx: Context) = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)
}

/** Sveglia Bibus quando l'orologio manda un comando. */
@UnstableApi
class BibusWatchService : WearableListenerService() {
    override fun onMessageReceived(e: MessageEvent) {
        if (e.path != Watch.COMMAND) return
        Engine.init(applicationContext)
        Watch.command(e.sourceNodeId, String(e.data))
    }
}
