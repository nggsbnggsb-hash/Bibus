package com.gabibbus.bibus

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONArray
import java.io.IOException
import java.io.RandomAccessFile
import kotlin.math.roundToInt

/** La musica che esce dall'orologio (altoparlante o cuffie Bluetooth). */
@OptIn(UnstableApi::class)
object Here {
    var now by mutableStateOf<Now?>(null)
    var cover by mutableStateOf<ImageBitmap?>(null)
    var accent by mutableStateOf(Color(0xFFC9D6F2))
    var queue by mutableStateOf<List<Voice>>(emptyList())
    var trouble by mutableStateOf("")
    private lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private var made: ExoPlayer? = null
    private var link: ListenableFuture<MediaController>? = null
    private var pictured = ""
    private var asked = ""
    private var failures = 0
    private val known = HashMap<String, Voice>()
    private val audio get() = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    fun open(ctx: Context) { if (!::app.isInitialized) app = ctx.applicationContext }

    /** Legge il file del brano man mano che arriva dal telefono. */
    private class Source : BaseDataSource(true) {
        private var f: RandomAccessFile? = null; private var l: Live? = null; private var at = 0L; private var left = 0L; private var uri: Uri? = null
        override fun open(spec: DataSpec): Long {
            uri = spec.uri; transferInitializing(spec)
            val s = synchronized(known) { known[spec.uri.lastPathSegment] } ?: throw IOException("brano sconosciuto")
            val live = Store.get(s, playing(s.id)); l = live
            live.wait(spec.position + 1)
            at = spec.position
            f = try { RandomAccessFile(Store.source(live), "r") } catch (_: IOException) { RandomAccessFile(live.file, "r") } // finito proprio adesso
            f!!.seek(at)
            left = if (spec.length != C.LENGTH_UNSET.toLong()) spec.length else if (live.total > 0) live.total - at else C.LENGTH_UNSET.toLong()
            transferStarted(spec)
            return left
        }
        override fun read(b: ByteArray, off: Int, n: Int): Int {
            if (n == 0) return 0
            if (left == 0L) return C.RESULT_END_OF_INPUT
            val live = l!!
            if (live.written <= at) { live.wait(at + 1); if (live.written <= at) return C.RESULT_END_OF_INPUT }
            var m = minOf(n.toLong(), live.written - at); if (left > 0) m = minOf(m, left)
            val r = f!!.read(b, off, m.toInt()); if (r < 0) return C.RESULT_END_OF_INPUT
            at += r; if (left > 0) left -= r; bytesTransferred(r); return r
        }
        override fun getUri() = uri
        override fun close() { val had = f != null; f?.close(); f = null; l = null; if (had) transferEnded() }
    }

    val player: ExoPlayer get() = made ?: ExoPlayer.Builder(app)
        .setMediaSourceFactory(DefaultMediaSourceFactory(DataSource.Factory { Source() }))
        .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
        .setHandleAudioBecomingNoisy(true).setWakeMode(C.WAKE_MODE_LOCAL)
        .build().also { made = it; it.addListener(events) }

    private val events = object : Player.Listener {
        override fun onEvents(p: Player, e: Player.Events) = push()
        override fun onMediaItemTransition(m: MediaItem?, reason: Int) { more(); val p = player; if (p.hasNextMediaItem()) prepareNext(p.currentMediaItemIndex + 1) }
        override fun onTimelineChanged(t: androidx.media3.common.Timeline, reason: Int) { val p = player; queue = (0 until p.mediaItemCount).mapNotNull { synchronized(known) { known[p.getMediaItemAt(it).mediaId] } } }
        override fun onPlaybackStateChanged(s: Int) { if (s == Player.STATE_READY) { failures = 0; trouble = "" } }
        override fun onPlayerError(e: PlaybackException) {
            var c: Throwable = e; while (c.cause != null) c = c.cause!!
            Log.w("Bibus", "lettore: ${e.errorCodeName} $c")
            val p = player
            if (++failures < 3 && c.message == "rimandato") { p.prepare(); return }
            trouble = c.message ?: e.errorCodeName
            if (failures < 3 && p.hasNextMediaItem()) { p.seekToNextMediaItem(); p.prepare(); p.play() }
        }
    }

    fun playing(id: String): Boolean = now?.id == id || at == id
    @Volatile private var at = ""

    private fun push() {
        val p = made ?: return
        val id = p.currentMediaItem?.mediaId ?: ""; at = id
        val s = synchronized(known) { known[id] }
        val on = p.playWhenReady && p.playbackState != Player.STATE_ENDED && p.playbackState != Player.STATE_IDLE
        now = Now(id, s?.title ?: "", s?.sub ?: "", on, p.isPlaying, p.currentPosition, System.currentTimeMillis(),
            if (p.duration > 0) p.duration else (s?.seconds ?: 0) * 1000L, p.currentMediaItemIndex, p.mediaItemCount, volume = volume())
        if (id != pictured) { pictured = id; cover = null; pictureArrived(id) }
    }

    /** La copertina arriva col brano. */
    fun pictureArrived(id: String) {
        if (id != at || id.isEmpty()) return
        Thread { Store.cover(id)?.let { b -> val c = Phone.dominant(b); val i = b.asImageBitmap(); main.post { if (at == id) { cover = i; accent = c } } } }.start()
    }

    private fun prepareNext(i: Int) { val s = synchronized(known) { known[player.getMediaItemAt(i).mediaId] } ?: return; if (!Store.has(s.id)) Store.get(s, false) }

    /** Finita la lista, brani simili: li cerca il telefono. */
    private fun more() {
        val p = player; val s = synchronized(known) { known[p.currentMediaItem?.mediaId] } ?: return
        if (p.currentMediaItemIndex < p.mediaItemCount - 1 || s.from != "y" || asked == s.id || Phone.line != Line.OK) return
        asked = s.id; Phone.want("radio/" + s.id)
    }
    fun radio(of: String, all: List<Voice>) {
        if (of != asked || at != of) return
        val have = queue.map { it.id }.toSet(); player.addMediaItems(all.filter { it.id !in have }.take(25).map { item(it) })
        if (player.hasNextMediaItem()) prepareNext(player.currentMediaItemIndex + 1)
    }

    private fun item(s: Voice): MediaItem {
        synchronized(known) { known[s.id] = s }
        return MediaItem.Builder().setMediaId(s.id).setUri(Uri.Builder().scheme("bibus").authority("qui").appendPath(s.id).build())
            .setMediaMetadata(MediaMetadata.Builder().setTitle(s.title).setArtist(s.sub).build()).build()
    }

    /** Il servizio porta il lettore in primo piano: la musica continua a schermo spento. */
    private fun withService(job: () -> Unit) {
        val f = link ?: MediaController.Builder(app, SessionToken(app, ComponentName(app, HereService::class.java))).buildAsync().also { link = it }
        f.addListener({ try { f.get(); job() } catch (e: Throwable) { Log.w("Bibus", "servizio", e); link = null; job() } }, { main.post(it) })
    }

    fun load(all: List<Voice>, i: Int, position: Long = 0) {
        if (all.isEmpty()) return
        trouble = ""; failures = 0; asked = ""; at = all[i.coerceIn(all.indices)].id
        withService { val p = player; p.setMediaItems(all.map { item(it) }, i.coerceIn(all.indices), if (position > 0) position else C.TIME_UNSET); p.prepare(); p.play() }
    }
    fun pause() { made?.pause() }
    fun toggle() { val p = player; if (p.playWhenReady && p.playbackState != Player.STATE_IDLE && p.playbackState != Player.STATE_ENDED) p.pause() else withService { start() } }
    private fun start() { val p = player; if (p.mediaItemCount == 0) return; failures = 0; if (p.playbackState == Player.STATE_IDLE) p.prepare(); if (p.playbackState == Player.STATE_ENDED) p.seekToDefaultPosition(); p.play() }
    fun next() = withService { player.seekToNext(); start() }
    fun prev() = withService { player.seekToPrevious(); start() }
    fun jump(i: Int) = withService { if (i in 0 until player.mediaItemCount) { player.seekToDefaultPosition(i); start() } }
    fun position() = made?.currentPosition ?: 0

    fun volume() = (audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100f / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)).roundToInt()
    private var exact = -1
    fun volume(v: Int) {
        // l'orologio ha pochi scalini: si ricorda il valore esatto, altrimenti la corona non si schioda
        exact = v.coerceIn(0, 100); now = (now ?: Now()).copy(volume = exact)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (exact * audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC) / 100f).roundToInt(), 0)
    }
    fun headphones() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in setOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER) }
}

@OptIn(UnstableApi::class)
class HereService : MediaSessionService() {
    private var session: MediaSession? = null
    override fun onCreate() {
        super.onCreate(); Store.open(this); Here.open(this)
        session = MediaSession.Builder(this, Here.player).setSessionActivity(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)).build()
    }
    override fun onGetSession(c: MediaSession.ControllerInfo) = session
    override fun onTaskRemoved(i: Intent?) { if (!isPlaybackOngoing) stopSelf() }
    override fun onDestroy() { session?.release(); session = null; super.onDestroy() }
}

/** Quello che l'interfaccia mostra e comanda: il telefono, oppure l'orologio stesso. */
object Deck {
    var here by mutableStateOf(false); private set
    private var app: Context? = null
    fun open(ctx: Context) { app = ctx.applicationContext; here = prefs().getBoolean("qui", false) }
    private fun prefs() = app!!.getSharedPreferences("bibus", Context.MODE_PRIVATE)

    val now get() = if (here) Here.now?.let { it.copy(liked = it.id in Phone.likes) } else Phone.now
    val cover get() = if (here) Here.cover else Phone.cover
    val accent get() = if (here) Here.accent else Phone.accent
    val queue get() = if (here) Here.queue else Phone.queue
    val queueFrom get() = if (here) 0 else Phone.queueFrom

    fun toggle() = if (here) Here.toggle() else Phone.toggle()
    fun next() = if (here) Here.next() else Phone.ask("next")
    fun prev() = if (here) Here.prev() else Phone.ask("prev")
    fun jump(i: Int) = if (here) Here.jump(i) else Phone.jump(i)
    fun volume(v: Int) = if (here) Here.volume(v) else Phone.volume(v)
    fun like() {
        if (!here) return Phone.like()
        val s = Here.queue.getOrNull(Here.now?.index ?: -1) ?: return
        Phone.likes = if (s.id in Phone.likes) Phone.likes - s.id else Phone.likes + s.id
        Phone.ask("cuore") { put("t", s.json()) }
    }

    /** Un brano di un elenco, o tutto l'elenco mescolato. */
    fun play(list: Voice, all: List<Voice>, id: String, mix: Boolean = false) {
        if (!here) return Phone.play(list.id, id, mix)
        Phone.now?.let { if (it.playing) Phone.ask("pausa") }
        val s = all.firstOrNull { it.id == id }
        if (list.id.startsWith("cerca/")) { s?.let { Here.load(listOf(it), 0) }; return }
        // senza telefono si possono suonare solo i brani gia' arrivati
        val can = if (Phone.line == Line.OK) all else all.filter { Store.has(it.id) }
        if (mix) Here.load(can.shuffled(), 0) else Here.load(can, can.indexOfFirst { it.id == id }.coerceAtLeast(0))
    }

    /** Sposta l'ascolto: stessa coda, stesso punto. */
    fun move(toHere: Boolean) {
        if (toHere == here) return
        if (toHere) {
            val n = Phone.now; val q = Phone.queue; val i = (n?.index ?: 0) - Phone.queueFrom
            choose(true)
            if (n != null && n.playing && q.getOrNull(i)?.id == n.id) { val at = n.positionNow(); Phone.ask("pausa"); Here.load(q, i, at) }
        } else {
            val n = Here.now; val q = Here.queue
            choose(false)
            if (n != null && n.playing) {
                val from = (n.index - 20).coerceAtLeast(0); val part = q.drop(from).take(120); val a = JSONArray(); part.forEach { a.put(it.json()) }
                Here.pause(); Phone.ask("porta") { put("t", a); put("i", n.index - from); put("p", Here.position()) }
            }
        }
    }
    fun choose(h: Boolean) { here = h; prefs().edit().putBoolean("qui", h).apply() }
}
