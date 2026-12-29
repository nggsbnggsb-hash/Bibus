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
        for (i in from until minOf(p.mediaItemCount, from + 140)) {
            val q = p.getMediaItemAt(i).mediaMetadata
            Engine.track(p.getMediaItemAt(i))?.let { names.put(row(it)) } ?: names.put(JSONArray().put("").put(q.title?.toString() ?: "").put(q.artist?.toString() ?: ""))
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
    fun square(b: ByteArray): ByteArray? {
        val src = BitmapFactory.decodeByteArray(b, 0, b.size) ?: return null
        val n = minOf(src.width, src.height)
        val cut = Bitmap.createBitmap(src, (src.width - n) / 2, (src.height - n) / 2, n, n)
        val out = if (n > 466) Bitmap.createScaledBitmap(cut, 466, 466, true) else cut
        return ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 84, it) }.toByteArray()
    }

    // ---------- dall'orologio ----------
    /** Il servizio va tenuto collegato mentre si comanda: cosi' passa in primo piano quando la musica parte. */
    fun withService(job: () -> Unit) {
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
                "toggle" -> withService { toggle() }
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
                "manda" -> Sender.add(app, from, o)
                "pausa" -> p.pause()
                "cuore" -> Engine.work.execute { o.optJSONArray("t")?.let { full(it) }?.let { t -> try { Core.ask("like", "track" to t); Engine.readLikes(); BibusMedia.send("likes"); answer(from, "preferiti") } catch (_: Throwable) {} } }
                "porta" -> Engine.work.execute { // l'ascolto passa dall'orologio al telefono
                    val a = o.optJSONArray("t") ?: return@execute
                    val at = o.optInt("i"); val want = a.optJSONArray(at)?.optString(0)
                    val all = (0 until a.length()).mapNotNull { a.optJSONArray(it)?.let { r -> full(r) } }
                    val i = all.indexOfFirst { it.optString("id") == want }
                    if (i >= 0) Engine.main.post { withService { Engine.load(all, i, o.optLong("p"), true); Engine.rev++ } }
                }
                "lista" -> Engine.work.execute { answer(from, o.optString("l")) }
                "suona" -> Engine.work.execute {
                    val all = try { tracks(o.optString("l")) } catch (_: Throwable) { emptyList() }
                    if (all.isEmpty()) return@execute
                    if (o.optString("l").startsWith("cerca/")) { // un risultato di ricerca: quel brano, poi ci pensa la radio
                        val t = all.firstOrNull { it.optString("id") == o.optString("id") } ?: return@execute
                        Engine.main.post { withService { Engine.load(listOf(t), 0, 0, true); Engine.rev++ } }
                        return@execute
                    }
                    val mix = o.optBoolean("mix")
                    val i = all.indexOfFirst { it.optString("id") == o.optString("id") }.let { if (it >= 0) it else 0 }
                    Engine.main.post { withService { Engine.load(if (mix) all.shuffled() else all, if (mix) 0 else i, 0, true); Engine.rev++ } }
                }
            }
        }
    }

    fun toggle() {
        val p = Engine.player
        if (p.playWhenReady && p.playbackState != androidx.media3.common.Player.STATE_IDLE && p.playbackState != androidx.media3.common.Player.STATE_ENDED) p.pause() else resume()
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
        l.startsWith("cerca/") -> Core.tracks("search_all", "query" to l.removePrefix("cerca/"))
        l.startsWith("radio/") -> Core.tracks("radio", "id" to l.removePrefix("radio/"))
        else -> emptyList()
    }.also { all -> if (known.size > 3000) known.clear(); all.forEach { if (it.optString("source") == "youtube") known[it.optString("id")] = it } }

    /** Un brano come lo capisce l'orologio: id, titolo, artista, secondi, y (YouTube) o l (file del telefono). */
    private fun row(t: JSONObject) = JSONArray().put(t.optString("id")).put(t.optString("title").take(80)).put(t.optString("artist").take(60))
        .put(t.optInt("duration")).put(if (t.optString("source") == "local") "l" else "y")

    /** Da un brano dell'orologio a uno del telefono; i file si accettano solo se sono nella libreria. */
    fun full(a: JSONArray): JSONObject? {
        val id = a.optString(0)
        if (a.optString(4) == "l") return Core.tracks("library").firstOrNull { it.optString("id") == id }
        if (!Regex("[A-Za-z0-9_-]{11}").matches(id)) return null
        return known[id] ?: JSONObject().put("id", id).put("source", "youtube").put("title", a.optString(1)).put("artist", a.optString(2)).put("album", "").put("duration", a.optInt(3))
            .put("quality", "YouTube Music").put("cover", "https://i.ytimg.com/vi/$id/hqdefault.jpg")
    }

    /** I brani visti di recente, con copertina giusta e tutto il resto. */
    private val known = java.util.concurrent.ConcurrentHashMap<String, JSONObject>()

    /** Elenchi per l'orologio: `radice` da' le raccolte, le altre i brani (un messaggio sta sotto i 100 KB). */
    private fun answer(node: String, l: String) {
        val items = JSONArray()
        try {
            if (l == "radice") {
                val all = lists()
                items.put(JSONArray().put("preferiti").put("").put(all.optJSONArray("Preferiti")?.length() ?: 0))
                items.put(JSONArray().put("libreria").put("").put(-1))
                all.keys().asSequence().filter { it != "Preferiti" }.sortedBy { it.lowercase() }.take(80).forEach { items.put(JSONArray().put("playlist/$it").put(it).put(all.optJSONArray(it)?.length() ?: 0)) }
            } else tracks(l).take(300).forEach { items.put(row(it)) }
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

/**
 * Manda i brani all'orologio, uno alla volta: un'intestazione JSON, la copertina, poi l'audio cosi' com'e' (nessuna ricodifica).
 * L'orologio puo' iniziare a suonare mentre il resto arriva.
 */
@UnstableApi
object Sender {
    private val line = java.util.concurrent.Executors.newSingleThreadExecutor()
    val busy = java.util.concurrent.atomic.AtomicInteger()
    @Volatile var onIdle: (() -> Unit)? = null
    @Volatile private var newest = 0L

    fun add(app: Context, node: String, o: JSONObject) {
        val ask = o.optLong("n"); newest = ask // l'orologio chiede un brano per volta: una domanda nuova annulla la vecchia
        busy.incrementAndGet()
        try { androidx.core.content.ContextCompat.startForegroundService(app, android.content.Intent(app, BibusSendService::class.java)) } catch (_: Throwable) {}
        line.execute {
            try { if (ask == newest) send(app, node, ask, o.optJSONArray("t") ?: JSONArray()) } catch (e: Throwable) { android.util.Log.w("Bibus", "invio all'orologio", e) }
            finally { if (busy.decrementAndGet() == 0) onIdle?.invoke() }
        }
    }

    private fun send(app: Context, node: String, ask: Long, t: JSONArray) {
        val c = Wearable.getChannelClient(app)
        val ch = com.google.android.gms.tasks.Tasks.await(c.openChannel(node, "/bibus/brano/$ask"), 20, java.util.concurrent.TimeUnit.SECONDS)
        try {
            com.google.android.gms.tasks.Tasks.await(c.getOutputStream(ch), 20, java.util.concurrent.TimeUnit.SECONDS).use { write(app, t, it) { ask != newest } }
        } finally { try { c.close(ch) } catch (_: Throwable) {} }
    }

    fun write(app: Context, a: JSONArray, to: java.io.OutputStream, stop: () -> Boolean = { false }) {
        val out = java.io.DataOutputStream(to.buffered(32 * 1024))
        fun head(o: JSONObject) { val b = o.toString().toByteArray(); out.writeInt(b.size); out.write(b) }
        try {
            val t = Watch.full(a) ?: throw java.io.IOException("brano non trovato")
            val pic = try { Engine.art(t)?.let { u -> app.contentResolver.openInputStream(u)!!.use { Watch.square(it.readBytes()) } } } catch (_: Throwable) { null } ?: ByteArray(0)
            val file: java.io.File?; var http: java.net.HttpURLConnection? = null
            if (t.optString("source") == "local") file = java.io.File(t.optString("id")) else {
                val r = Core.ask("open", "id" to t.optString("id"), "again" to false) as JSONObject
                file = if (r.has("file")) java.io.File(r.getString("file")) else null
                if (file == null) http = (java.net.URL(r.getString("url")).openConnection() as java.net.HttpURLConnection).apply { connectTimeout = 10_000; readTimeout = 30_000 }
            }
            val size = file?.length() ?: http!!.let { if (it.responseCode !in 200..299) throw java.io.IOException("YouTube: risposta ${it.responseCode}"); it.contentLengthLong }
            (file?.inputStream() ?: http!!.inputStream).use { input ->
                head(JSONObject().put("size", size).put("cover", pic.size).put("title", t.optString("title")).put("artist", t.optString("artist")).put("duration", t.optInt("duration")))
                out.write(pic); out.flush()
                val buf = ByteArray(32 * 1024)
                while (!stop()) { val n = input.read(buf); if (n < 0) break; out.write(buf, 0, n) }
            }
        } catch (e: java.io.IOException) { try { head(JSONObject().put("err", e.message ?: "errore")) } catch (_: Throwable) {} }
        out.flush()
    }
}

/** Tiene sveglio Bibus mentre manda i brani. */
@UnstableApi
class BibusSendService : android.app.Service() {
    override fun onBind(i: android.content.Intent?) = null
    override fun onStartCommand(i: android.content.Intent?, flags: Int, id: Int): Int {
        val nm = getSystemService(android.app.NotificationManager::class.java)
        val it = BibusMedia.language(this) != "en"
        nm.createNotificationChannel(android.app.NotificationChannel("orologio", if (it) "Orologio" else "Watch", android.app.NotificationManager.IMPORTANCE_LOW))
        val n = androidx.core.app.NotificationCompat.Builder(this, "orologio").setSmallIcon(R.drawable.ic_bibus_note).setOngoing(true)
            .setContentTitle(if (it) "Mando la musica all’orologio" else "Sending music to your watch").build()
        try { androidx.core.app.ServiceCompat.startForeground(this, 41, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) } catch (_: Throwable) { stopSelf(); return START_NOT_STICKY }
        // un attimo di pazienza: tra un brano e l'altro la coda e' vuota solo per poco
        Sender.onIdle = { Engine.main.postDelayed({ if (Sender.busy.get() == 0) stopSelf() }, 8000) }
        if (Sender.busy.get() == 0) Sender.onIdle?.invoke()
        return START_NOT_STICKY
    }
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()
}
