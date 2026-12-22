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
                val yt = r.value?.firstOrNull { it.mediaMetadata.extras == null || Engine.track(it)?.optString("source") == "youtube" }
                if (yt != null) {
                    ui { b.setMediaItem(MediaItem.Builder().setMediaId(yt.mediaId).build()); b.prepare(); b.play() }; Thread.sleep(15000)
                    log("youtube " + ui { "${b.isPlaying} pos=${b.currentPosition} titolo=${b.mediaMetadata.title} errore=${b.playerError?.errorCodeName}" } + " " + Engine.state())
                }
                // si torna ai brani locali: l'interfaccia, aprendosi, deve trovarli in riproduzione
                ui { b.setMediaItem(MediaItem.Builder().setMediaId(lib[1 % lib.size].mediaId).build()); b.prepare(); b.play() }; Thread.sleep(2000)
                log("di nuovo " + ui { "${b.isPlaying} titolo=${b.mediaMetadata.title}" })
            } catch (e: Throwable) { log("ERRORE $e"); Log.e("PROVA", "traccia", e) }
            log("FINE")
        }
    }
}
