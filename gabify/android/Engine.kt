package __PACKAGE__

import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Il motore audio: la coda vive qui, non nella pagina. Continua a suonare anche se l'interfaccia viene chiusa
 * e la usano allo stesso modo l'app, la notifica, le cuffie e Android Auto. Si tocca solo dal thread principale.
 */
@UnstableApi
object Engine {
    val main = Handler(Looper.getMainLooper())
    val work = Executors.newFixedThreadPool(3)
    private lateinit var app: Context
    private var made: ExoPlayer? = null
    var onLikes: (() -> Unit)? = null

    /** Cresce a ogni modifica della coda fatta da qui: la pagina capisce che deve rileggerla. */
    @Volatile var rev = 0
    /** Il disco del widget tondo che ha riempito la coda, finche' non la cambia qualcun altro. */
    @Volatile var from = ""
    @Volatile private var snapshot = "{}"
    @Volatile private var queueText = "[]"
    @Volatile var likes: Set<String> = emptySet()
    private val labels = ConcurrentHashMap<String, String>()
    private val again: MutableSet<String> = ConcurrentHashMap.newKeySet()
    private val retried = HashSet<String>()
    private var failures = 0
    private var autoRadio = true
    private var askedRadio = ""
    private var error: JSONObject? = null

    fun init(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        Core.attach(app); Widgets.init(app)
        main.post { try { Watch.init(app) } catch (_: Throwable) {} }
        work.execute { try { Core.base; readLikes(); readOptions() } catch (_: Throwable) {} }
    }

    // ---------- brani ----------
    fun hd(url: String) = url.replace(Regex("=w\\d+-h\\d+[^/]*$"), "=w544-h544-l90-rj").replace(Regex("=s\\d+[^/]*$"), "=s544")

    fun art(t: JSONObject): Uri? {
        val c = t.optString("cover")
        return when {
            t.optString("source") == "local" -> BibusArt.uri(app, "file:" + t.optString("id"))
            c.startsWith("https://") -> BibusArt.uri(app, hd(c))
            else -> null
        }
    }

    fun item(t: JSONObject, mediaId: String = t.optString("id")): MediaItem {
        val id = t.optString("id")
        val uri = if (t.optString("source") == "local") Uri.fromFile(File(id)) else "bibus://yt/$id".toUri()
        return MediaItem.Builder().setMediaId(mediaId).setUri(uri).setMediaMetadata(
            MediaMetadata.Builder()
                .setTitle(t.optString("title")).setArtist(t.optString("artist")).setAlbumTitle(t.optString("album"))
                .setArtworkUri(art(t)).setIsPlayable(true).setIsBrowsable(false).setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                .setExtras(Bundle().apply { putString("track", t.toString()) })
                .build()
        ).build()
    }

    fun track(m: MediaItem?): JSONObject? = m?.mediaMetadata?.extras?.getString("track")?.let { try { JSONObject(it) } catch (_: Throwable) { null } }

    // ---------- lettore ----------
    val player: ExoPlayer get() = made ?: build().also { made = it }

    private fun build(): ExoPlayer {
        val http = DefaultHttpDataSource.Factory().setConnectTimeoutMs(10_000).setReadTimeoutMs(30_000)
        val source = ResolvingDataSource.Factory(DefaultDataSource.Factory(app, http)) { spec ->
            if (spec.uri.scheme != "bibus") spec else {
                val id = spec.uri.lastPathSegment ?: ""
                val r = Core.ask("open", "id" to id, "again" to again.remove(id)) as JSONObject
                r.optString("label").takeIf { it.isNotEmpty() }?.let { labels[id] = it; main.post { push() } }
                if (r.has("file")) spec.withUri(Uri.fromFile(File(r.getString("file")))) else spec.withUri(r.getString("url").toUri())
            }
        }
        val renderers = object : DefaultRenderersFactory(app) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParameters: Boolean): AudioSink =
                SoundSink(DefaultAudioSink.Builder(context).setEnableFloatOutput(true).setAudioProcessorChain(SoundChain()).build())
        }
        return ExoPlayer.Builder(app, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(source))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build().apply { addListener(events) }
    }

    /** Mentre suona si segna il punto ogni dieci secondi: se il sistema chiude l'app si riparte da li'. */
    private val beat = object : Runnable { override fun run() { remember(); listened(); if (due > 0 || unsent > 60_000) report(); main.postDelayed(this, 10_000) } }

    private val events = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) { heard(mediaItem); error = null; retried.clear(); radio() }
        override fun onTimelineChanged(timeline: androidx.media3.common.Timeline, reason: Int) {
            if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) writeQueue()
        }
        override fun onPlaybackStateChanged(state: Int) { if (state == Player.STATE_READY) { failures = 0; error = null } }
        override fun onIsPlayingChanged(isPlaying: Boolean) { if (isPlaying) since = SystemClock.elapsedRealtime() else { listened(); report() }; remember(); main.removeCallbacks(beat); if (isPlaying) main.postDelayed(beat, 10_000) }
        override fun onEvents(p: Player, e: Player.Events) = push()
        override fun onPlayerError(e: PlaybackException) = failed(e)
    }

    // ---------- ascolti ----------
    // vale dopo 30 secondi, o meta' brano se e' piu' corto; la stessa regola e' in ui/heard.js per il PC
    private var song: JSONObject? = null
    private var since = 0L
    private var unsent = 0L
    private var whole = 0L
    private var due = 0
    private var counted = false

    private fun listened() {
        if (since == 0L) return
        val now = SystemClock.elapsedRealtime(); val d = now - since
        since = if (made?.isPlaying == true) now else 0
        unsent += d; whole += d
        val long = (song?.optLong("duration") ?: 0) * 1000
        if (!counted && whole >= if (long > 0) minOf(30_000, long / 2) else 30_000) { counted = true; due = 1 }
    }
    private fun report() {
        val t = song ?: return; val secs = unsent / 1000; val plays = due
        if (secs == 0L && plays == 0) return
        unsent -= secs * 1000; due = 0
        val month = java.text.SimpleDateFormat("yyyy-MM", java.util.Locale.ROOT).format(java.util.Date())
        work.execute { try { Core.ask("heard", "track" to t, "plays" to plays, "secs" to secs, "month" to month); if (plays > 0) Widgets.touch() } catch (_: Throwable) {} }
    }
    /** Cambia il brano, o lo stesso ricomincia da capo. */
    private fun heard(next: MediaItem?) {
        listened(); report()
        song = track(next); unsent = 0; whole = 0; due = 0; counted = false
        since = if (made?.isPlaying == true) SystemClock.elapsedRealtime() else 0
    }
    fun now(): MediaItem? = made?.currentMediaItem
    fun empty() = (made?.mediaItemCount ?: 0) == 0
    fun sounding() = made?.let { it.playWhenReady && it.playbackState != Player.STATE_ENDED && it.playbackState != Player.STATE_IDLE } ?: false

    private fun failed(e: PlaybackException) {
        val p = player
        val id = p.currentMediaItem?.localConfiguration?.uri?.takeIf { it.scheme == "bibus" }?.lastPathSegment
        if (id != null && retried.add(id)) { // l'indirizzo puo' essere scaduto: se ne chiede uno nuovo
            again.add(id)
            p.prepare()
            return
        }
        val at = p.currentMediaItem?.mediaId
        work.execute {
            val why = try { Core.ask("diagnose").toString() } catch (_: Throwable) { "" }
            main.post {
                error = JSONObject().put("code", e.errorCodeName).put("detail", why.ifEmpty { e.cause?.message ?: "" }).put("n", System.nanoTime())
                push()
                // in auto nessuno guarda lo schermo: dopo un errore si passa oltre, ma non all'infinito
                if (player.currentMediaItem?.mediaId == at && player.hasNextMediaItem() && ++failures < 3) { player.seekToNextMediaItem(); player.prepare(); player.play() }
            }
        }
    }

    /** Arrivati all'ultimo brano, la radio aggiunge i simili prima che finisca. */
    private fun radio() {
        val p = player
        if (!autoRadio || p.shuffleModeEnabled || p.repeatMode != Player.REPEAT_MODE_OFF || p.mediaItemCount == 0 || p.currentMediaItemIndex < p.mediaItemCount - 1) return
        val last = track(p.currentMediaItem) ?: return
        val id = last.optString("id")
        if (last.optString("source") != "youtube" || askedRadio == id) return
        askedRadio = id
        work.execute {
            val more = try { Core.tracks("radio", "id" to id) } catch (_: Throwable) { emptyList() }
            main.post {
                val q = player
                if (track(q.currentMediaItem)?.optString("id") != id) return@post
                val have = (0 until q.mediaItemCount).mapNotNull { track(q.getMediaItemAt(it))?.optString("id") }.toHashSet()
                val add = more.filter { have.add(it.optString("id")) }.map { item(it) }
                if (add.isNotEmpty()) { rev++; q.addMediaItems(add) }
            }
        }
    }

    // ---------- comandi della pagina ----------
    fun load(tracks: List<JSONObject>, index: Int, at: Long, play: Boolean) {
        if (tracks.isEmpty()) return
        askedRadio = ""; failures = 0; error = null; from = ""
        val p = player
        p.setMediaItems(tracks.map { item(it) }, index.coerceIn(tracks.indices), if (at > 0) at else C.TIME_UNSET)
        p.prepare(); p.playWhenReady = play
    }

    /** Cambia la coda attorno al brano in corso, che non si interrompe. */
    fun edit(tracks: List<JSONObject>, index: Int) {
        val p = player
        val now = p.currentMediaItemIndex
        if (p.mediaItemCount == 0 || index !in tracks.indices || track(p.currentMediaItem)?.optString("id") != tracks[index].optString("id")) return load(tracks, index, 0, p.playWhenReady)
        p.removeMediaItems(now + 1, p.mediaItemCount)
        p.removeMediaItems(0, now)
        if (index + 1 < tracks.size) p.addMediaItems(tracks.subList(index + 1, tracks.size).map { item(it) })
        if (index > 0) p.addMediaItems(0, tracks.subList(0, index).map { item(it) })
    }

    fun jump(i: Int) { val p = player; if (i in 0 until p.mediaItemCount) { p.seekToDefaultPosition(i); start() } }
    fun start() { val p = player; if (p.playbackState == Player.STATE_IDLE || p.playerError != null) p.prepare(); if (p.playbackState == Player.STATE_ENDED) p.seekToDefaultPosition(); p.play() }

    fun options(o: JSONObject) {
        autoRadio = o.optBoolean("autoRadio", true)
        val g = o.optJSONArray("eq")
        Sound.setGains(DoubleArray(10) { g?.optDouble(it, 0.0) ?: 0.0 })
        Sound.eqOn = o.optBoolean("eqOn")
        Sound.listening = o.optBoolean("listen")
        val p = player
        p.shuffleModeEnabled = o.optBoolean("shuffle")
        p.repeatMode = when (o.optString("repeat")) { "one" -> Player.REPEAT_MODE_ONE; "all" -> Player.REPEAT_MODE_ALL; else -> Player.REPEAT_MODE_OFF }
        radio()
    }

    /** All'avvio da Android Auto la pagina non c'e': le preferenze si leggono dal file. */
    private fun readOptions() {
        val ui = Core.settings().optJSONObject("ui") ?: return
        val buddy = ui.optJSONObject("buddy")
        ui.put("listen", buddy != null && buddy.optBoolean("vibe") && buddy.optBoolean("on", true))
        main.post { if (BibusMedia.webView == null) options(ui) }
    }

    fun readLikes() {
        likes = Core.list(Core.settings().optJSONObject("playlists")?.optJSONArray("Preferiti")).map { it.optString("id") }.toSet()
        main.post { onLikes?.invoke(); Watch.changed() }
    }

    fun toggleLike() {
        val t = track(player.currentMediaItem) ?: return
        work.execute {
            try { Core.ask("like", "track" to t); readLikes(); BibusMedia.send("likes") } catch (_: Throwable) {}
        }
    }

    // ---------- stato per la pagina ----------
    private fun push() {
        val p = made ?: return
        val t = track(p.currentMediaItem)
        val id = t?.optString("id") ?: ""
        snapshot = JSONObject()
            .put("rev", rev).put("index", p.currentMediaItemIndex).put("count", p.mediaItemCount).put("id", id)
            .put("playing", p.playWhenReady && p.playbackState != Player.STATE_ENDED && p.playbackState != Player.STATE_IDLE)
            .put("moving", p.isPlaying).put("buffering", p.playbackState == Player.STATE_BUFFERING)
            .put("position", p.currentPosition).put("duration", if (p.duration == C.TIME_UNSET) 0 else p.duration)
            .put("at", System.currentTimeMillis()).put("label", labels[id] ?: "")
            .put("shuffle", p.shuffleModeEnabled).put("repeat", p.repeatMode)
            .put("error", error ?: JSONObject.NULL).toString()
        BibusMedia.send("state", snapshot)
        Watch.changed(); Widgets.player(id, sounding())
    }
    fun state() = snapshot
    fun queue() = queueText

    private fun writeQueue() {
        val p = made ?: return
        val a = JSONArray()
        for (i in 0 until p.mediaItemCount) track(p.getMediaItemAt(i))?.let { a.put(it) }
        queueText = a.toString()
        remember()
    }

    private val file = Any()
    private var saved = 0
    private var written = 0

    /** Ultima coda, per riprendere da auto, cuffie o notifica dopo un riavvio. */
    fun remember() {
        val p = made ?: return
        if (p.mediaItemCount == 0) return
        val s = JSONObject().put("queue", JSONArray(queueText)).put("index", p.currentMediaItemIndex).put("position", p.currentPosition).toString()
        val n = ++saved
        work.execute {
            synchronized(file) {
                if (n < written) return@execute // ne e' gia' arrivata una piu' nuova
                written = n
                try { val t = File(app.filesDir, "coda.tmp"); t.writeText(s); t.renameTo(File(app.filesDir, "coda.json")) } catch (_: Throwable) {}
            }
        }
    }
    /** La pagina si apre e non suona niente: rimette l'ultima coda, ferma dov'era (o gia' in moto se l'utente lo vuole). */
    fun resume(play: Boolean) = work.execute {
        val r = remembered() ?: return@execute
        main.post {
            val p = player
            if (p.mediaItemCount > 0) return@post
            val long = r.first[r.second].optLong("duration") * 1000
            val at = if (long > 0 && r.third > long - 4000) 0 else r.third
            // da ferma non si prepara: niente rete e niente notifica finche' non si preme play
            p.setMediaItems(r.first.map { item(it) }, r.second, at)
            if (play) { p.prepare(); p.play() }
            rev++; push()
        }
    }
    fun remembered(): Triple<List<JSONObject>, Int, Long>? = try {
        val s = JSONObject(File(app.filesDir, "coda.json").readText())
        Core.list(s.getJSONArray("queue")).takeIf { it.isNotEmpty() }?.let { Triple(it, s.optInt("index").coerceIn(it.indices), s.optLong("position")) }
    } catch (_: Throwable) { null }
}
