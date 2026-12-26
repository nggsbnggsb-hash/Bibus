package __PACKAGE__

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaBrowser
import androidx.media3.session.SessionToken
import kotlin.concurrent.thread

/** Solo nella build di prova: usa il servizio come farebbe Android Auto e scrive l'esito nel registro. */
@UnstableApi
class Prova : BroadcastReceiver() {
    private fun log(s: String) { Log.i("PROVA", s) }
    override fun onReceive(ctx: Context, intent: Intent) {
        val app = ctx.applicationContext
        val query = intent.getStringExtra("cerca") ?: "brano"
        val f = MediaBrowser.Builder(app, SessionToken(app, ComponentName(app, BibusMediaService::class.java))).buildAsync()
        thread {
            fun <T> ui(j: () -> T): T { val r = java.util.concurrent.FutureTask(j); Engine.main.post(r); return r.get() }
            try {
                Engine.init(app)
                val b = f.get()
                val root = ui { b.getLibraryRoot(null) }.get().value!!
                log("radice ${root.mediaId}")
                for (m in ui { b.getChildren(root.mediaId, 0, 100, null) }.get().value!!) log("cartella ${m.mediaId} = ${m.mediaMetadata.title}")
                val lib = ui { b.getChildren("libreria", 0, 100, null) }.get().value!!
                log("libreria ${lib.size} " + lib.joinToString { it.mediaMetadata.title.toString() })
                if (lib.isNotEmpty()) {
                    lib[0].mediaMetadata.artworkUri?.let { u -> log("copertina " + (try { app.contentResolver.openInputStream(u)!!.readBytes().size } catch (e: Exception) { e.toString() })) }
                    // Auto manda solo l'identificativo: il servizio deve ricostruire tutta la coda
                    ui { b.setMediaItem(MediaItem.Builder().setMediaId(lib[1 % lib.size].mediaId).build()); b.prepare(); b.play() }
                    Thread.sleep(4000)
                    log("suona " + ui { "${b.isPlaying} pos=${b.currentPosition} coda=${b.mediaItemCount} indice=${b.currentMediaItemIndex} titolo=${b.mediaMetadata.title}" })
                    ui { b.seekToNextMediaItem() }; Thread.sleep(2500)
                    log("avanti " + ui { "${b.isPlaying} pos=${b.currentPosition} indice=${b.currentMediaItemIndex}" })
                    log("cuore " + ui { Engine.toggleLike(); "" } + run { Thread.sleep(800); Engine.likes.size })
                    log("preferiti " + ui { b.getChildren("preferiti", 0, 10, null) }.get().value!!.size)
                    ui { Engine.options(org.json.JSONObject("""{"eqOn":true,"listen":true,"eq":[6,0,0,0,0,0,0,0,0,0],"autoRadio":true}""")) }; Thread.sleep(2500)
                    log("equalizzatore " + ui { "${Engine.player.isPlaying} pos=${Engine.player.currentPosition}" } + " energia=" + Sound.recent().drop(4).count { it.toInt() != 0 })
                }
                ui { b.search(query, null) }.get(); Thread.sleep(12000)
                val r = ui { b.getSearchResult(query, 0, 30, null) }.get()
                log("ricerca ${r.value?.size} " + r.value?.take(3)?.joinToString { it.mediaMetadata.title.toString() })
                // un brano che sta solo tra i video: in auto deve uscire per primo
                ui { b.search("mosy tunnel", null) }.get(); Thread.sleep(8000)
                log("ricerca video " + ui { b.getSearchResult("mosy tunnel", 0, 5, null) }.get().value?.joinToString { it.mediaMetadata.title.toString() })
                val yt = r.value?.firstOrNull { it.mediaMetadata.extras == null || Engine.track(it)?.optString("source") == "youtube" }
                if (yt != null) {
                    ui { b.setMediaItem(MediaItem.Builder().setMediaId(yt.mediaId).build()); b.prepare(); b.play() }; Thread.sleep(15000)
                    log("youtube " + ui { "${b.isPlaying} pos=${b.currentPosition} titolo=${b.mediaMetadata.title} errore=${b.playerError?.errorCodeName}" } + " " + Engine.state())
                }
                // si torna ai brani locali: l'interfaccia, aprendosi, deve trovarli in riproduzione
                ui { b.setMediaItem(MediaItem.Builder().setMediaId(lib[1 % lib.size].mediaId).build()); b.prepare(); b.play() }; Thread.sleep(2000)
                log("di nuovo " + ui { "${b.isPlaying} titolo=${b.mediaMetadata.title}" })
                BibusMedia.appForTest = app; orologio { j -> ui(j) }
                qualita(app) { j -> ui(j) }
                ui { b.setMediaItem(MediaItem.Builder().setMediaId(lib[1 % lib.size].mediaId).build()); b.prepare(); b.play() }; Thread.sleep(1500)
            } catch (e: Throwable) { log("ERRORE $e"); Log.e("PROVA", "traccia", e) }
            log("FINE")
        }
    }

    /** Registra i campioni che vanno davvero all'uscita audio: poi confronto.py li mette accanto agli originali. */
    private fun qualita(app: Context, ui: (() -> Unit) -> Unit) {
        val dir = app.getExternalFilesDir("Music")!!; val to = app.getExternalFilesDir("q")!!
        fun giro(name: String, eq: String, vararg files: String) {
            val out = java.io.File(to, "$name.f32").outputStream().buffered(1 shl 20)
            ui { Engine.player.stop(); Engine.options(org.json.JSONObject(eq)) }
            Sound.tap = { v, rate, ch -> val a = ByteArray(v.remaining()); v.get(a); out.write(a) }
            ui { Engine.load(files.map { org.json.JSONObject().put("id", java.io.File(dir, it).path).put("source", "local").put("title", it) }, 0, 0, true) }
            var end = false; var n = 0
            while (!end && n++ < 80) { Thread.sleep(500); ui { end = Engine.player.playbackState == androidx.media3.common.Player.STATE_ENDED } }
            Sound.tap = null; Thread.sleep(200); out.close(); log("qualita $name finito=$end")
        }
        val piatto = """{"eqOn":false,"listen":true}"""
        giro("a", piatto, "qa1.flac", "qa2.flac")
        giro("b", piatto, "qb.flac")
        giro("c", piatto, "qc.webm")
        giro("d", piatto, "qd.m4a")
        giro("f", piatto, "qf.opus")
        giro("e", """{"eqOn":true,"listen":false,"eq":[0,0,0,0,0,6,0,0,0,0]}""", "qb.flac")
        ui { Engine.options(org.json.JSONObject(piatto)) }
    }

    /** Comandi come se arrivassero dall'orologio, e cio' che gli verrebbe risposto. */
    private fun orologio(ui: (() -> Unit) -> Unit) {
        Watch.spy = { p, t -> log("orologio $p ${t.take(330)}") }
        fun dico(c: String) { log("> $c"); Watch.command("finto", c); Thread.sleep(1800) }
        dico("""{"c":"ciao"}"""); dico("""{"c":"toggle"}"""); dico("""{"c":"toggle"}"""); dico("""{"c":"next"}"""); dico("""{"c":"like"}""")
        dico("""{"c":"vol","v":60}"""); dico("""{"c":"seek","v":20000}"""); dico("""{"c":"lista","l":"radice"}"""); dico("""{"c":"lista","l":"libreria"}""")
        dico("""{"c":"suona","l":"libreria","id":"","mix":true}"""); dico("""{"c":"jump","v":0}""")
        ui { log("orologio fine suona=${Engine.player.isPlaying} indice=${Engine.player.currentMediaItemIndex} coda=${Engine.player.mediaItemCount}") }
        ui { Engine.player.shuffleModeEnabled = false }
        val b = java.io.ByteArrayOutputStream()
        val t = Core.tracks("library").first { it.optString("title") == "Brano 2" }
        Sender.write(BibusMedia.appForTest!!, org.json.JSONArray().put(t.optString("id")).put("").put("").put(60).put("l"), b)
        val d = java.io.DataInputStream(b.toByteArray().inputStream()); val h = ByteArray(d.readInt()); d.readFully(h); val o = org.json.JSONObject(String(h))
        log("invio $o resto=${d.available()} giusto=${d.available() == o.getInt("size") + o.getInt("cover")} file=${java.io.File(t.optString("id")).length()}")
        val x = java.io.ByteArrayOutputStream(); Sender.write(BibusMedia.appForTest!!, org.json.JSONArray().put("/data/data/altro").put("").put("").put(1).put("l"), x); log("invio vietato: " + String(x.toByteArray()).drop(4))
        Watch.spy = null; Watch.quiet()
    }
}
