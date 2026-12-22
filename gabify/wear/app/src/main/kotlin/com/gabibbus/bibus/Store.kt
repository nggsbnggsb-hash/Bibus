package com.gabibbus.bibus

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/** Un brano sull'orologio. `keep`: scaricato apposta; gli altri sono ascolti recenti e fanno posto da soli. */
data class Kept(val song: Voice, val bytes: Long, val keep: Boolean, val used: Long)

/** Il file di un brano, anche mentre sta ancora arrivando: chi legge aspetta i byte che mancano. */
class Live(val file: File) {
    @Volatile var total = -1L
    @Volatile var written = 0L
    @Volatile var done = false
    @Volatile var error: String? = null
    val lock = Object()
    fun tell(change: Live.() -> Unit) = synchronized(lock) { change(); lock.notifyAll() }
    /** Aspetta che ci siano almeno `want` byte (o la fine). */
    fun wait(want: Long, ms: Long = 45_000) {
        val end = System.currentTimeMillis() + ms
        synchronized(lock) {
            while (!done && error == null && (total < 0 || written < want)) {
                val left = end - System.currentTimeMillis(); if (left <= 0) throw IOException("il telefono non manda più dati")
                lock.wait(left)
            }
        }
        error?.let { throw IOException(it) }
    }
}

/** I brani tenuti sull'orologio e la fila di quelli da farsi mandare. */
object Store {
    var songs by mutableStateOf<Map<String, Kept>>(emptyMap()); private set
    /** Brani in arrivo o in fila: da 0 a 1, -1 se aspettano il turno. */
    val coming = mutableStateMapOf<String, Float>()
    var trouble by mutableStateOf("")
    private const val ROOM = 300L * 1024 * 1024 // ascolti recenti
    private lateinit var app: Context
    private lateinit var dir: File
    private val main = Handler(Looper.getMainLooper())
    private val lock = Object()
    private data class Job(val song: Voice, var keep: Boolean, var tries: Int = 0)
    private val line = ArrayDeque<Job>()
    private var current: Job? = null
    @Volatile private var token = 0L
    @Volatile private var drop = false
    private val live = HashMap<String, Live>()
    private var worker: Thread? = null
    /** Le prove automatiche mettono qui il flusso che manderebbe il telefono. */
    var fake: ((Voice) -> InputStream)? = null

    fun open(ctx: Context) {
        if (::app.isInitialized) return
        app = ctx.applicationContext
        dir = File(app.filesDir, "brani").apply { mkdirs() }
        dir.listFiles { f -> f.name.endsWith(".parte") }?.forEach { it.delete() }
        songs = try {
            val a = JSONArray(File(dir, "indice.json").readText())
            (0 until a.length()).map { a.getJSONObject(it) }.map { Kept(Voice.of(it.getJSONArray("t")), it.getLong("b"), it.getBoolean("k"), it.getLong("u")) }.filter { audio(it.song.id).exists() }.associateBy { it.song.id }
        } catch (_: Throwable) { emptyMap() }
        try { // scaricamenti interrotti: si riprende appena il telefono torna
            val a = JSONArray(File(dir, "fila.json").readText())
            for (i in 0 until a.length()) { val s = Voice.of(a.getJSONArray(i)); line.add(Job(s, true)); coming[s.id] = -1f }
        } catch (_: Throwable) {}
    }

    private fun name(id: String) = MessageDigest.getInstance("SHA-1").digest(id.toByteArray()).joinToString("") { "%02x".format(it) }
    private fun audio(id: String) = File(dir, name(id))
    private fun pic(id: String) = File(dir, name(id) + ".jpg")
    fun cover(id: String): Bitmap? = try { BitmapFactory.decodeFile(pic(id).path) } catch (_: Throwable) { null }
    fun has(id: String) = id in songs
    val kept get() = songs.values.filter { it.keep }.sortedBy { it.song.title.lowercase() }
    val size get() = songs.values.filter { it.keep }.sumOf { it.bytes }

    private fun save(next: Map<String, Kept>) {
        songs = next
        val a = JSONArray(); next.values.forEach { a.put(JSONObject().put("t", it.song.json()).put("b", it.bytes).put("k", it.keep).put("u", it.used)) }
        write("indice.json", a.toString())
    }
    private fun saveLine() { val a = JSONArray(); synchronized(lock) { (listOfNotNull(current) + line).filter { it.keep }.forEach { a.put(it.song.json()) } }; write("fila.json", a.toString()) }
    private fun write(n: String, t: String) = thread { synchronized(dir) { try { val f = File(dir, "$n.nuovo"); f.writeText(t); f.renameTo(File(dir, n)) } catch (_: Throwable) {} } }

    /** Da tenere: scaricati a mano. */
    fun download(all: List<Voice>) {
        trouble = ""
        for (s in all) {
            songs[s.id]?.let { if (!it.keep) save(songs + (s.id to it.copy(keep = true))) } ?: synchronized(lock) {
                val j = line.firstOrNull { it.song.id == s.id } ?: current?.takeIf { it.song.id == s.id }
                if (j != null) j.keep = true else { line.add(Job(s, true)); coming[s.id] = -1f }
            }
        }
        saveLine(); go()
    }

    fun remove(id: String) {
        synchronized(lock) { line.removeAll { it.song.id == id }; if (current?.song?.id == id) drop = true }
        coming.remove(id); saveLine()
        if (id in songs && Here.playing(id)) { save(songs + (id to songs.getValue(id).copy(keep = false))); return } // sta suonando: se ne va dopo
        audio(id).delete(); pic(id).delete(); synchronized(lock) { live.remove(id) }; save(songs - id)
    }

    fun cancelAll() { synchronized(lock) { line.forEach { coming.remove(it.song.id) }; line.clear(); drop = true }; saveLine() }

    /** Per il lettore: il file, fatto arrivare subito se manca. `soon` = serve adesso, passa davanti a tutti. */
    fun get(s: Voice, soon: Boolean): Live {
        val r = synchronized(lock) {
            live[s.id]?.takeIf { it.error == null && it.file.exists() || it.error == null && !it.done }?.let { l ->
                if (soon && current?.song?.id != s.id && !l.done) { line.firstOrNull { it.song.id == s.id }?.let { line.remove(it); line.addFirst(it) }; pass() }
                return l
            }
            val l = Live(audio(s.id)); live[s.id] = l
            if (s.id in songs) { l.total = songs.getValue(s.id).bytes; l.written = l.total; l.done = true }
            else {
                val j = line.firstOrNull { it.song.id == s.id }?.also { line.remove(it) } ?: Job(s, false)
                if (soon) { line.addFirst(j); pass() } else line.add(j)
            }
            l
        }
        if (!r.done) { main.post { if (s.id !in songs) coming.putIfAbsent(s.id, -1f); go() } }
        else main.post { songs[s.id]?.let { save(songs + (s.id to it.copy(used = System.currentTimeMillis()))) } }
        return r
    }
    /** Il brano da suonare adesso non aspetta che finisca un download: quello torna in fila. */
    private fun pass() { val c = current; if (c != null && line.firstOrNull()?.song?.id != c.song.id) { line.add(1.coerceAtMost(line.size), c.copy(tries = 0)); drop = true } }

    fun queued(): List<Voice> = synchronized(lock) { (listOfNotNull(current) + line).filter { it.keep && it.song.id !in songs }.map { it.song } }
    fun waiting() = synchronized(lock) { line.size + if (current != null) 1 else 0 }

    /** Avvia la fila, se c'e' qualcosa da fare e il telefono a cui chiederlo. */
    fun go() {
        if (!::app.isInitialized) return
        synchronized(lock) {
            if (worker?.isAlive == true || line.isEmpty() || (fake == null && Phone.node == null)) return
            worker = thread(name = "bibus-arrivi") { work() }
        }
        try { androidx.core.content.ContextCompat.startForegroundService(app, Intent(app, FetchService::class.java)) } catch (_: Throwable) {}
    }

    private fun work() {
        val wake = (app.getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bibus:arrivi")
        wake.acquire(60 * 60_000L)
        try {
            while (true) {
                val j = synchronized(lock) { drop = false; line.removeFirstOrNull().also { current = it; if (it == null) worker = null } } ?: break
                val l = synchronized(lock) { live[j.song.id]?.takeIf { !it.done && it.error == null } ?: Live(audio(j.song.id)).also { live[j.song.id] = it } }
                val e = try { fetch(j, l); null } catch (e: Throwable) { e }
                val gone = drop
                synchronized(lock) { current = null }
                if (e != null) {
                    Log.w("Bibus", "arrivo ${j.song.title}: $e")
                    File(dir, name(j.song.id) + ".parte").delete()
                    val back = synchronized(lock) { line.any { it.song.id == j.song.id } } // scavalcato, e' gia' in fila
                    when {
                        gone -> { l.tell { error = "rimandato" }; synchronized(lock) { live.remove(j.song.id) }; main.post { if (back) coming[j.song.id] = -1f else coming.remove(j.song.id) } }
                        fake == null && Phone.node == null -> { // telefono lontano: i download restano in fila
                            l.tell { error = "telefono non collegato" }
                            synchronized(lock) { live.remove(j.song.id); if (j.keep) line.addFirst(j); worker = null }
                            main.post { if (!j.keep) coming.remove(j.song.id) else coming[j.song.id] = -1f }
                            return
                        }
                        j.tries < 1 && l.written == 0L -> { j.tries++; Thread.sleep(1200); synchronized(lock) { line.addFirst(j) } }
                        else -> { val why = e.message ?: "errore"; l.tell { error = why }; synchronized(lock) { live.remove(j.song.id) }; main.post { coming.remove(j.song.id); trouble = why } }
                    }
                }
                saveLine()
            }
        } finally { try { wake.release() } catch (_: Throwable) {}; main.post { FetchService.over?.invoke() } }
    }

    private fun fetch(j: Job, l: Live) {
        val s = j.song
        main.post { coming[s.id] = 0f }
        val f = fake
        if (f != null) return f(s).use { receive(j, l, it) }
        val node = Phone.node ?: throw IOException("telefono non collegato")
        val c = Wearable.getChannelClient(app)
        val n = System.nanoTime(); token = n
        val came = java.util.concurrent.LinkedBlockingQueue<ChannelClient.Channel>()
        val ear = object : ChannelClient.ChannelCallback() { override fun onChannelOpened(ch: ChannelClient.Channel) { if (ch.path == "/bibus/brano/$n") came.offer(ch) } }
        Tasks.await(c.registerChannelCallback(ear), 10, TimeUnit.SECONDS)
        try {
            Tasks.await(Wearable.getMessageClient(app).sendMessage(node, "/bibus/cmd", JSONObject().put("c", "manda").put("n", n).put("t", s.json()).toString().toByteArray()), 10, TimeUnit.SECONDS)
            var ch: ChannelClient.Channel? = null
            for (i in 0 until 60) { ch = came.poll(500, TimeUnit.MILLISECONDS); if (ch != null || drop) break }
            if (drop) throw IOException("rimandato")
            if (ch == null) throw IOException("il telefono non risponde")
            try { Tasks.await(c.getInputStream(ch), 15, TimeUnit.SECONDS).use { receive(j, l, it) } } finally { c.close(ch) }
        } finally { c.unregisterChannelCallback(ear) }
    }

    /** Intestazione, copertina, audio: la stessa forma scritta da Sender in android/Watch.kt. */
    private fun receive(j: Job, l: Live, raw: InputStream) {
        val s = j.song
        val d = DataInputStream(raw.buffered(32 * 1024))
        val n = d.readInt(); if (n !in 2..100_000) throw IOException("risposta non valida")
        val h = JSONObject(String(ByteArray(n).also { d.readFully(it) }))
        if (h.has("err")) throw IOException(h.getString("err"))
        val size = h.getLong("size"); val c = h.getInt("cover"); if (c !in 0..2_000_000 || size > 1_000_000_000) throw IOException("risposta non valida")
        if (c > 0) pic(s.id).writeBytes(ByteArray(c).also { d.readFully(it) })
        if (size > 0 && dir.usableSpace < size + 100_000_000) throw IOException("Spazio finito sull’orologio")
        main.post { Here.pictureArrived(s.id) }
        val part = File(dir, name(s.id) + ".parte")
        RandomAccessFile(part, "rw").use { out ->
            out.setLength(0)
            l.tell { total = size }
            val buf = ByteArray(32 * 1024); var got = 0L; var shown = 0L
            while (true) {
                if (drop) throw IOException("rimandato")
                val r = d.read(buf); if (r < 0) break
                out.write(buf, 0, r); got += r
                l.tell { written = got }
                if (size > 0 && got - shown > size / 50) { shown = got; val p = got.toFloat() / size; main.post { if (s.id in coming) coming[s.id] = p.coerceIn(0f, 1f) } }
            }
            if (got == 0L || (size > 0 && got != size)) throw IOException("brano arrivato a metà")
        }
        // chi lo sta gia' leggendo tiene aperto il file: rinominarlo non lo disturba
        if (!part.renameTo(audio(s.id))) throw IOException("non riesco a salvare")
        val bytes = audio(s.id).length()
        l.tell { total = bytes; written = bytes; done = true }
        main.post {
            coming.remove(s.id)
            save(songs + (s.id to Kept(s.copy(seconds = if (s.seconds > 0) s.seconds else h.optInt("duration")), bytes, j.keep, System.currentTimeMillis())))
            tidy()
        }
    }
    /** Dove leggere mentre arriva: prima la parte, poi il file finito. */
    fun source(l: Live): File = File(l.file.path + ".parte").takeIf { !l.done && it.exists() } ?: l.file

    private fun tidy() {
        var over = songs.values.filter { !it.keep }.sumOf { it.bytes } - ROOM
        for (k in songs.values.filter { !it.keep && !Here.playing(it.song.id) }.sortedBy { it.used }) { if (over <= 0) break; over -= k.bytes; remove(k.song.id) }
    }
}

/** Tiene sveglio l'orologio mentre arrivano i brani. */
class FetchService : Service() {
    companion object { var over: (() -> Unit)? = null }
    override fun onBind(i: Intent?) = null
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("arrivi", "Download", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "arrivi").setSmallIcon(android.R.drawable.stat_sys_download).setContentTitle("Bibus").setContentText(tr("Ricevo i brani dal telefono", "Getting tracks from your phone")).setOngoing(true).build()
        try { startForeground(5, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) } catch (_: Throwable) { stopSelf(); return START_NOT_STICKY }
        over = { if (Store.waiting() == 0 || Phone.node == null) stopSelf() }
        if (Store.waiting() == 0) stopSelf()
        return START_NOT_STICKY
    }
}
