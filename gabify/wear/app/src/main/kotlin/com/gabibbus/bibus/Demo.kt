package com.gabibbus.bibus

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/** Un finto telefono, solo nella build di prova: nella versione vera R8 lo elimina. */
object Demo {
    private val T = listOf("Notte chiara" to "Lena Corvi", "Vetro" to "Marea", "Un titolo decisamente troppo lungo per lo schermo" to "Studio Nord", "Largo Est" to "Lena Corvi", "Mezzo tono" to "Marea", "Sabato" to "Fine turno")
    private var i = 2; private var play = true; private var vol = 40; private var liked = false; private var mix = false

    fun start(ctx: Context, intent: Intent) {
        val mode = intent.getStringExtra("stato") ?: ""
        if (mode == "vero") return
        Phone.fake = { o ->
            Log.i("PROVA", o.toString())
            when (o.getString("c")) {
                "toggle" -> play = !play
                "next" -> i = (i + 1) % T.size
                "prev" -> i = (i + T.size - 1) % T.size
                "jump" -> i = o.getInt("v")
                "like" -> liked = !liked
                "shuffle" -> mix = !mix
                "vol" -> vol = o.getInt("v")
                "pausa" -> play = false
                "porta" -> { i = o.getInt("i"); play = true }
                "suona" -> { i = o.optString("id").drop(1).toIntOrNull() ?: 0; play = true }
                "lista" -> Phone.list(JSONObject().put("l", o.getString("l")).put("items", JSONArray(
                    if (o.getString("l") == "radice") listOf(JSONArray(listOf("preferiti", "", 42)), JSONArray(listOf("libreria", "", -1)), JSONArray(listOf("playlist/Viaggio", "Viaggio", 18)), JSONArray(listOf("playlist/Palestra", "Palestra", 7)))
                    else T.mapIndexed { n, t -> JSONArray(listOf("d$n", t.first, t.second, 20, "y")) })).toString())
            }
            push()
        }
        Store.fake = { song(it) }
        push()
        Phone.queueText(JSONObject().put("from", 0).put("items", JSONArray(T.mapIndexed { n, t -> JSONArray(listOf("d$n", t.first, t.second, 20, "y")) })).toString())
        Phone.want("radice")
    }

    private fun push() {
        Phone.state(JSONObject().put("id", "d$i").put("title", T[i].first).put("artist", T[i].second).put("playing", play).put("moving", play).put("position", 71_000).put("at", System.currentTimeMillis())
            .put("duration", 214_000).put("index", i).put("count", T.size).put("liked", liked).put("shuffle", mix).put("volume", vol).put("lang", "it").toString())
        val b = Bitmap.createBitmap(466, 466, Bitmap.Config.ARGB_8888); val c = Canvas(b); val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val hue = i * 67f
        p.shader = LinearGradient(0f, 0f, 466f, 466f, android.graphics.Color.HSVToColor(floatArrayOf(hue, .8f, .95f)), android.graphics.Color.HSVToColor(floatArrayOf((hue + 90) % 360, .9f, .3f)), Shader.TileMode.CLAMP)
        c.drawPaint(p); p.shader = null; p.color = android.graphics.Color.HSVToColor(floatArrayOf((hue + 200) % 360, .5f, 1f)); c.drawCircle(190f, 210f, 110f, p)
        Phone.picture("d$i", b)
    }

    /** Quello che manderebbe il telefono: intestazione, copertina, un tono di 20 secondi. */
    fun song(v: Voice): java.io.InputStream {
        val out = java.io.PipedOutputStream(); val into = java.io.PipedInputStream(out, 64 * 1024)
        kotlin.concurrent.thread {
            try {
                val rate = 44100; val n = rate * 20; val bytes = n * 2; val d = java.io.DataOutputStream(out)
                val c = java.io.ByteArrayOutputStream().also { o -> Bitmap.createBitmap(300, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(android.graphics.Color.HSVToColor(floatArrayOf((v.id.hashCode() and 255) * 1.4f, .8f, .8f))) }.compress(Bitmap.CompressFormat.JPEG, 80, o) }.toByteArray()
                val h = JSONObject().put("size", 44 + bytes).put("cover", c.size).put("title", v.title).put("artist", v.sub).put("duration", 20).toString().toByteArray()
                d.writeInt(h.size); d.write(h); d.write(c)
                val w = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN)
                w.put("RIFF".toByteArray()).putInt(36 + bytes).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(bytes)
                d.write(w.array())
                val b = java.nio.ByteBuffer.allocate(rate / 5 * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN); var k = 0
                while (k < n) { b.clear(); while (b.hasRemaining()) { b.putShort((kotlin.math.sin(k * 440.0 * 6.283 / rate) * 6000).toInt().toShort()); k++ }; d.write(b.array()); Thread.sleep(60) }
                d.close()
            } catch (_: Throwable) { try { out.close() } catch (_: Throwable) {} }
        }
        return into
    }
}
