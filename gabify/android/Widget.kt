package __PACKAGE__

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import androidx.media3.common.util.UnstableApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * I widget della schermata Home. Android non permette di scorrere un widget di lato, quindi le schede si cambiano con due frecce.
 * Si disegna fuori dal thread principale e solo se un widget c'e' davvero.
 */
@UnstableApi
object Widgets {
    private val line = Executors.newSingleThreadExecutor()
    private lateinit var app: Context
    private var sign = ""
    private val redraw = Runnable { line.execute { try { all() } catch (e: Throwable) { android.util.Log.w("Bibus", "widget", e) } } }
    val CARDS = listOf("now", "list", "recent", "top", "artists")

    fun init(ctx: Context) { app = ctx.applicationContext }
    fun ids(ctx: Context, c: Class<*>): IntArray = AppWidgetManager.getInstance(ctx)?.getAppWidgetIds(ComponentName(ctx, c)) ?: IntArray(0)
    private fun any() = ::app.isInitialized && try { ids(app, BibusWidget::class.java).isNotEmpty() || ids(app, BibusDiscWidget::class.java).isNotEmpty() } catch (_: Throwable) { false }

    /** Novita' dal motore: conta solo se cambia brano o si ferma/riparte. Dal thread principale. */
    fun player(id: String, playing: Boolean) {
        val s = "$id|$playing"
        if (s == sign) return
        sign = s; touch()
    }
    fun touch() {
        Engine.main.removeCallbacks(redraw)
        if (any()) Engine.main.postDelayed(redraw, 250)
    }

    /** Lavoro chiesto dal sistema: finche' non e' finito il processo resta vivo. */
    fun later(r: android.content.BroadcastReceiver.PendingResult?, job: () -> Unit) = line.execute {
        try { job() } catch (e: Throwable) { android.util.Log.w("Bibus", "widget", e) } finally { try { r?.finish() } catch (_: Throwable) {} }
    }

    fun tr(it: String, en: String) = if (BibusMedia.language(app) == "en") en else it
    fun prefs(): android.content.SharedPreferences = app.getSharedPreferences("widget", Context.MODE_PRIVATE)

    private fun all() { for (id in ids(app, BibusWidget::class.java)) main(id); for (id in ids(app, BibusDiscWidget::class.java)) disc(id) }

    // ---------- immagini ----------
    // nominate una per una: cercandole per nome, la build definitiva le crederebbe inutilizzate e le butterebbe via
    private val DESIGNS = linkedMapOf("olo" to R.drawable.disco_olo, "angelo" to R.drawable.disco_angelo, "ali" to R.drawable.disco_ali, "sagoma" to R.drawable.disco_sagoma, "cromo" to R.drawable.disco_cromo,
        "eclissi" to R.drawable.disco_eclissi, "farfalla" to R.drawable.disco_farfalla, "tribale" to R.drawable.disco_tribale, "rosa" to R.drawable.disco_rosa, "onde" to R.drawable.disco_onde)
    private fun res(id: Int): Bitmap? = BitmapFactory.decodeResource(app.resources, id, BitmapFactory.Options().apply { inScaled = false })
    private fun own(hash: String): Bitmap? = if (!Regex("[0-9a-f]{24}").matches(hash)) null else BitmapFactory.decodeFile(File(app.dataDir, "dischi/$hash").path)
    fun cover(t: JSONObject): Bitmap? = try { Engine.art(t)?.let { u -> app.contentResolver.openInputStream(u)!!.use { BitmapFactory.decodeStream(it) } } } catch (_: Throwable) { null }
    fun web(url: String): Bitmap? = if (!url.startsWith("https://")) null else try { app.contentResolver.openInputStream(BibusArt.uri(app, Engine.hd(url)))!!.use { BitmapFactory.decodeStream(it) } } catch (_: Throwable) { null }

    private val soft = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    /** Riempie il rettangolo tagliando cio' che avanza, senza deformare. */
    private fun Canvas.fill(b: Bitmap, r: RectF) {
        val k = maxOf(r.width() / b.width, r.height() / b.height)
        val w = (r.width() / k).toInt().coerceIn(1, b.width); val h = (r.height() / k).toInt().coerceIn(1, b.height)
        drawBitmap(b, Rect((b.width - w) / 2, (b.height - h) / 2, (b.width + w) / 2, (b.height + h) / 2), r, soft)
    }
    fun round(b: Bitmap?, n: Int, name: String = ""): Bitmap {
        val out = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888); val c = Canvas(out); val r = RectF(0f, 0f, n.toFloat(), n.toFloat())
        c.clipPath(Path().apply { addOval(r, Path.Direction.CW) })
        if (b != null) c.fill(b, r) else { c.drawColor(0xFF3A3D46.toInt()); val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = n * .42f; textAlign = Paint.Align.CENTER }; c.drawText(name.take(1).uppercase(), n / 2f, n * .65f, p) }
        return out
    }
    /** Il disco nella custodia, nelle stesse misure di ui/shelf.css. */
    fun cased(art: Bitmap?, n: Int = 380): Bitmap {
        val out = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888); val c = Canvas(out)
        val r = RectF(n * .0684f, n * .0586f, n * .9394f, n * .9296f)
        c.save(); c.clipPath(Path().apply { addOval(r, Path.Direction.CW) }); if (art != null) c.fill(art, r) else c.drawColor(0xFF15171D.toInt()); c.restore()
        res(R.drawable.disco_custodia)?.let { c.drawBitmap(it, null, RectF(0f, 0f, n.toFloat(), n.toFloat()), soft) }
        return out
    }
    fun vinyl(label: Bitmap?, n: Int = 420): Bitmap {
        val out = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888); val c = Canvas(out)
        val r = RectF(n * .33f, n * .33f, n * .67f, n * .67f)
        c.save(); c.clipPath(Path().apply { addOval(r, Path.Direction.CW) }); if (label != null) c.fill(label, r) else c.drawColor(0xFF9A9DA6.toInt()); c.restore()
        res(R.drawable.disco_vinile)?.let { c.drawBitmap(it, null, RectF(0f, 0f, n.toFloat(), n.toFloat()), soft) }
        return out
    }
    /** La copertina stampata su un CD, tonda e senza custodia. */
    fun printed(art: Bitmap?, n: Int = 420): Bitmap {
        val out = round(art, n); val c = Canvas(out); val m = n / 2f
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.color = 0x59FFFFFF; c.drawCircle(m, m, n * .165f, p)
        p.color = 0xFF0B0D12.toInt(); c.drawCircle(m, m, n * .125f, p)
        p.style = Paint.Style.STROKE; p.strokeWidth = n * .006f; p.color = 0xCCFFFFFF.toInt(); c.drawCircle(m, m, n * .125f, p); c.drawCircle(m, m, m - n * .004f, p)
        p.style = Paint.Style.FILL; p.xfermode = android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR); c.drawCircle(m, m, n * .055f, p)
        return out
    }
    /** Come Disc.chosen in ui/shelf.js: chi non ha scelto un disco ha sempre lo stesso. */
    fun design(ui: JSONObject, slot: String): Bitmap? {
        val v = ui.optJSONObject("discs")?.optString(slot) ?: ""
        if (v.startsWith("img:")) own(v.drop(4))?.let { return it }
        val name = v.takeIf { it in DESIGNS } ?: when (slot) { "fav" -> "angelo"; "recent" -> "olo"; "top" -> "eclissi"; else -> auto(slot.removePrefix("list:")) }
        return res(DESIGNS.getValue(name))
    }
    private fun auto(n: String): String { var h = 7L; var i = 0; while (i < n.length) { val c = n.codePointAt(i); h = (h * 31 + c) and 0xFFFFFFFFL; i += Character.charCount(c) }; return DESIGNS.keys.elementAt((h % DESIGNS.size).toInt()) }

    private fun background(ui: JSONObject, w: Int, h: Int): Bitmap {
        val v = ui.optJSONObject("widget")?.optString("bg") ?: ""
        val pic = if (v.startsWith("img:")) own(v.drop(4)) else if (v == "scuro") null else res(if (v == "astratto") R.drawable.widget_astratto else R.drawable.widget_angel)
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888); val c = Canvas(out); val r = RectF(0f, 0f, w.toFloat(), h.toFloat())
        // gli angoli li taglia gia' il sistema da Android 12; prima ci pensa il disegno
        c.clipPath(Path().apply { val q = 22 * app.resources.displayMetrics.density * w / width(w); addRoundRect(r, q, q, Path.Direction.CW) })
        c.drawColor(0xFF14161B.toInt())
        if (pic != null) { c.fill(pic, r); c.drawRect(r, Paint().apply { shader = LinearGradient(0f, 0f, 0f, r.height(), 0x73000000, 0x99000000.toInt(), Shader.TileMode.CLAMP) }) }
        return out
    }
    private var real = 0
    private fun width(w: Int) = if (real > 0) real else w

    // ---------- pulsanti ----------
    private fun act(cls: Class<*>, what: String, id: Int, vararg q: Pair<String, String>): PendingIntent {
        val u = Uri.Builder().scheme("bibus").authority("w").appendPath(what).appendQueryParameter("w", "$id").apply { q.forEach { appendQueryParameter(it.first, it.second) } }.build()
        return PendingIntent.getBroadcast(app, 0, Intent(app, cls).setAction("$what.bibus").setData(u).addFlags(Intent.FLAG_RECEIVER_FOREGROUND), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    private fun open(artist: JSONObject? = null): PendingIntent {
        val i = Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (artist != null) i.setData(Uri.Builder().scheme("bibus").authority("artista").appendQueryParameter("id", artist.optString("id")).appendQueryParameter("name", artist.optString("name")).build())
        return PendingIntent.getActivity(app, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    // ---------- widget grande ----------
    fun cards(ui: JSONObject): List<String> {
        val a = ui.optJSONObject("widget")?.optJSONArray("cards") ?: return CARDS
        return (0 until a.length()).map { a.optString(it) }.filter { it in CARDS }.distinct().ifEmpty { listOf("now") }
    }
    private fun <T> onMain(j: () -> T): T { val f = java.util.concurrent.FutureTask(j); Engine.main.post(f); return f.get(5, TimeUnit.SECONDS) }

    /** La playlist con piu' ascolti: i brani contano quanto sono stati sentiti. */
    private fun best(lists: JSONObject, plays: JSONObject): Pair<String, List<JSONObject>>? = lists.keys().asSequence().filter { it != "Preferiti" }
        .map { it to Core.list(lists.optJSONArray(it)) }.filter { it.second.isNotEmpty() }
        .maxByOrNull { (_, l) -> l.sumOf { t -> plays.optInt(videoId(t)) } }
    private fun videoId(t: JSONObject) = if (t.optString("source") == "youtube") t.optString("id") else Regex("\\[([\\w-]{11})]\\.\\w+$").find(t.optString("id"))?.groupValues?.get(1) ?: ""

    /** I brani di una scheda, nell'ordine in cui si vedono. */
    fun songs(card: String): List<JSONObject> = when (card) {
        "recent", "top" -> Core.list((Core.ask("heard_short") as JSONObject).optJSONArray(card))
        "list" -> best(Core.settings().optJSONObject("playlists") ?: JSONObject(), (Core.ask("heard_short") as JSONObject).optJSONObject("plays") ?: JSONObject())?.second ?: emptyList()
        else -> emptyList()
    }

    fun main(id: Int) {
        val man = AppWidgetManager.getInstance(app); val o = man.getAppWidgetOptions(id); val d = app.resources.displayMetrics.density
        val set = Core.settings(); val ui = set.optJSONObject("ui") ?: JSONObject()
        val cards = cards(ui); val at = Math.floorMod(prefs().getInt("card$id", 0), cards.size); val card = cards[at]
        val wDp = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0).takeIf { it > 0 } ?: 320
        val hDp = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0).takeIf { it > 0 } ?: 150
        real = (wDp * d).toInt()
        val k = minOf(1f, 900f / real); val v = RemoteViews(app.packageName, R.layout.bibus_widget); val me = BibusWidget::class.java
        v.setImageViewBitmap(R.id.w_bg, background(ui, (real * k).toInt().coerceAtLeast(1), (hDp * d * k).toInt().coerceIn(1, 1200)))
        val names = mapOf("now" to tr("In riproduzione", "Now playing"), "list" to tr("Playlist più ascoltata", "Most played playlist"), "recent" to tr("Ultimi ascoltati", "Recently played"), "top" to tr("Più ascoltati", "Most played"), "artists" to tr("Artisti", "Artists"))
        v.setTextViewText(R.id.w_name, names[card])
        val arrows = if (cards.size > 1) View.VISIBLE else View.INVISIBLE
        v.setViewVisibility(R.id.w_left, arrows); v.setViewVisibility(R.id.w_right, arrows)
        v.setOnClickPendingIntent(R.id.w_left, act(me, "scheda", id, "v" to "-1")); v.setOnClickPendingIntent(R.id.w_right, act(me, "scheda", id, "v" to "1"))
        v.setContentDescription(R.id.w_left, tr("Scheda precedente", "Previous card")); v.setContentDescription(R.id.w_right, tr("Scheda successiva", "Next card"))
        v.setOnClickPendingIntent(R.id.w_bg, open()); v.setOnClickPendingIntent(R.id.w_empty, open())
        for (x in intArrayOf(R.id.w_now, R.id.w_rows, R.id.w_people, R.id.w_empty)) v.setViewVisibility(x, View.GONE)
        fun disc(b: Bitmap?, p: PendingIntent?, text: String) { v.setViewVisibility(R.id.w_disc, View.VISIBLE); v.setImageViewBitmap(R.id.w_disc, cased(b)); v.setContentDescription(R.id.w_disc, text); if (p != null) v.setOnClickPendingIntent(R.id.w_disc, p) }
        fun empty(t: String) { v.setViewVisibility(R.id.w_empty, View.VISIBLE); v.setTextViewText(R.id.w_empty, t) }
        when (card) {
            "now" -> {
                val (t, on) = onMain { Engine.track(Engine.now()) to Engine.sounding() }
                val s = t ?: Engine.remembered()?.let { it.first[it.second] }
                disc(s?.let { cover(it) } ?: design(ui, "fav"), open(), tr("Apri Bibus", "Open Bibus"))
                if (s == null) empty(tr("Fai partire una canzone e la ritrovi qui.", "Play a song and you’ll find it here.")) else {
                    v.setViewVisibility(R.id.w_now, View.VISIBLE); v.setViewVisibility(R.id.w_prev, View.VISIBLE); v.setViewVisibility(R.id.w_next, View.VISIBLE)
                    v.setTextViewText(R.id.w_title, s.optString("title")); v.setTextViewText(R.id.w_artist, s.optString("artist"))
                    v.setImageViewResource(R.id.w_play, if (on) R.drawable.w_pause else R.drawable.w_play)
                    v.setContentDescription(R.id.w_play, if (on) tr("Pausa", "Pause") else "Play"); v.setContentDescription(R.id.w_prev, tr("Precedente", "Previous")); v.setContentDescription(R.id.w_next, tr("Successivo", "Next"))
                    v.setOnClickPendingIntent(R.id.w_play, act(me, "toggle", id)); v.setOnClickPendingIntent(R.id.w_prev, act(me, "prima", id)); v.setOnClickPendingIntent(R.id.w_next, act(me, "dopo", id))
                }
            }
            "list" -> {
                val plays = (Core.ask("heard_short") as JSONObject).optJSONObject("plays") ?: JSONObject()
                val b = best(set.optJSONObject("playlists") ?: JSONObject(), plays)
                val play = act(me, "suona", id, "c" to card)
                disc(design(ui, if (b == null) "fav" else "list:" + b.first), if (b == null) open() else play, b?.first ?: "Bibus")
                if (b == null) empty(tr("Crea una playlist e la ritrovi qui.", "Create a playlist and you’ll find it here.")) else {
                    v.setViewVisibility(R.id.w_now, View.VISIBLE); v.setViewVisibility(R.id.w_prev, View.GONE); v.setViewVisibility(R.id.w_next, View.GONE)
                    v.setTextViewText(R.id.w_title, b.first); v.setTextViewText(R.id.w_artist, if (b.second.size == 1) tr("1 brano", "1 track") else "${b.second.size} " + tr("brani", "tracks"))
                    v.setImageViewResource(R.id.w_play, R.drawable.w_play); v.setContentDescription(R.id.w_play, "Play"); v.setOnClickPendingIntent(R.id.w_play, play)
                }
            }
            "recent", "top" -> {
                val l = songs(card)
                disc(design(ui, card), if (l.isEmpty()) open() else act(me, "suona", id, "c" to card), names[card] ?: "")
                if (l.isEmpty()) empty(tr("Ascolta qualcosa e lo ritrovi qui.", "Play something and you’ll find it here.")) else {
                    v.setViewVisibility(R.id.w_rows, View.VISIBLE)
                    for ((i, r) in intArrayOf(R.id.w_r1, R.id.w_r2, R.id.w_r3).withIndex()) {
                        val t = l.getOrNull(i)
                        v.setTextViewText(r, t?.optString("title") ?: "")
                        if (t != null) v.setOnClickPendingIntent(r, act(me, "suona", id, "c" to card, "t" to t.optString("id")))
                    }
                }
            }
            "artists" -> {
                v.setViewVisibility(R.id.w_disc, View.GONE)
                val l = Core.list(ui.optJSONArray("artists")).take(4)
                if (l.isEmpty()) empty(tr("Segui un artista e lo ritrovi qui.", "Follow an artist and you’ll find them here.")) else {
                    v.setViewVisibility(R.id.w_people, View.VISIBLE)
                    val box = intArrayOf(R.id.w_a1, R.id.w_a2, R.id.w_a3, R.id.w_a4); val pic = intArrayOf(R.id.w_i1, R.id.w_i2, R.id.w_i3, R.id.w_i4); val txt = intArrayOf(R.id.w_t1, R.id.w_t2, R.id.w_t3, R.id.w_t4)
                    for (i in 0..3) {
                        val a = l.getOrNull(i)
                        v.setViewVisibility(box[i], if (a == null) View.GONE else View.VISIBLE)
                        if (a != null) { v.setImageViewBitmap(pic[i], round(web(a.optString("image")), 180, a.optString("name"))); v.setTextViewText(txt[i], a.optString("name")); v.setOnClickPendingIntent(box[i], open(a)) }
                    }
                }
            }
        }
        man.updateAppWidget(id, v)
    }

    // ---------- widget tondo ----------
    /** Cosa suona: {k: album|list|fav, id, title, cover}. */
    fun chosen(id: Int): JSONObject? = prefs().getString("disco$id", null)?.let { try { JSONObject(it) } catch (_: Throwable) { null } }
    fun disc(id: Int) {
        val c = chosen(id); val ui = Core.settings().optJSONObject("ui") ?: JSONObject(); val v = RemoteViews(app.packageName, R.layout.bibus_disco)
        val pic = when (c?.optString("k")) {
            "album" -> web(c.optString("cover")).let { if (ui.optString("albumArt") == "vinyl") vinyl(it) else printed(it) }
            "list" -> printed(design(ui, "list:" + c.optString("id"))); "fav" -> printed(design(ui, "fav"))
            else -> vinyl(null)
        }
        v.setImageViewBitmap(R.id.d_disc, pic); v.setContentDescription(R.id.d_disc, c?.optString("title") ?: "Bibus")
        v.setOnClickPendingIntent(R.id.d_disc, if (c == null) open() else act(BibusDiscWidget::class.java, "disco", id))
        AppWidgetManager.getInstance(app).updateAppWidget(id, v)
    }
    private fun kept(album: String) = File(app.filesDir, "album-" + album.filter { it.isLetterOrDigit() || it == '_' || it == '-' } + ".json")
    /** I brani dell'album si tengono da parte: al tocco la musica parte senza aspettare la rete. */
    fun albumSongs(album: String, fresh: Boolean = false): List<JSONObject> {
        val f = kept(album)
        if (!fresh) try { Core.list(JSONArray(f.readText())).takeIf { it.isNotEmpty() }?.let { return it } } catch (_: Throwable) {}
        val a = (Core.ask("album", "id" to album) as JSONObject).getJSONArray("tracks")
        if (a.length() > 0) f.writeText(a.toString())
        return Core.list(a)
    }
    fun discSongs(c: JSONObject): List<JSONObject> = when (c.optString("k")) {
        "album" -> albumSongs(c.optString("id"))
        "list" -> Core.list(Core.settings().optJSONObject("playlists")?.optJSONArray(c.optString("id")))
        else -> Core.list(Core.settings().optJSONObject("playlists")?.optJSONArray("Preferiti")).asReversed()
    }

    /** Fa partire un elenco passando dal servizio, come fa l'orologio: cosi' Android lo lascia suonare anche ad app chiusa. */
    fun play(l: List<JSONObject>, i: Int, from: String) {
        if (l.isEmpty()) return
        val ok = CountDownLatch(1)
        Engine.main.post { Watch.withService { Engine.load(l, i.coerceAtLeast(0), 0, true); Engine.from = from; Engine.rev++; ok.countDown() } }
        ok.await(8, TimeUnit.SECONDS)
    }
    fun command(job: () -> Unit) {
        val ok = CountDownLatch(1)
        Engine.main.post { Watch.withService { job(); ok.countDown() } }
        ok.await(8, TimeUnit.SECONDS)
    }
}

@UnstableApi
class BibusWidget : AppWidgetProvider() {
    override fun onReceive(ctx: Context, i: Intent) {
        Engine.init(ctx.applicationContext)
        val u = i.data
        if (u == null || i.action?.endsWith(".bibus") != true) return super.onReceive(ctx, i)
        val id = u.getQueryParameter("w")?.toIntOrNull() ?: return
        Widgets.later(goAsync()) {
            when (u.lastPathSegment) {
                "scheda" -> { val p = Widgets.prefs(); val n = Widgets.cards(Core.settings().optJSONObject("ui") ?: JSONObject()).size; p.edit().putInt("card$id", Math.floorMod(p.getInt("card$id", 0) + (u.getQueryParameter("v")?.toIntOrNull() ?: 1), n)).apply(); Widgets.main(id) }
                "toggle" -> Widgets.command { Watch.toggle() }
                "prima" -> Widgets.command { if (Engine.empty()) Watch.toggle() else { Engine.player.seekToPrevious(); Engine.start() } }
                "dopo" -> Widgets.command { if (Engine.empty()) Watch.toggle() else { Engine.player.seekToNext(); Engine.start() } }
                "suona" -> { val l = Widgets.songs(u.getQueryParameter("c") ?: ""); val t = u.getQueryParameter("t"); Widgets.play(l, l.indexOfFirst { it.optString("id") == t }, "") }
            }
        }
    }
    override fun onUpdate(ctx: Context, m: AppWidgetManager, ids: IntArray) = Widgets.later(goAsync()) { ids.forEach { Widgets.main(it) } }
    override fun onAppWidgetOptionsChanged(ctx: Context, m: AppWidgetManager, id: Int, o: Bundle) = Widgets.later(goAsync()) { Widgets.main(id) }
    override fun onDeleted(ctx: Context, ids: IntArray) { val e = Widgets.prefs().edit(); ids.forEach { e.remove("card$it") }; e.apply() }
}

@UnstableApi
class BibusDiscWidget : AppWidgetProvider() {
    override fun onReceive(ctx: Context, i: Intent) {
        Engine.init(ctx.applicationContext)
        val u = i.data
        if (u == null || i.action != "disco.bibus") return super.onReceive(ctx, i)
        val c = Widgets.chosen(u.getQueryParameter("w")?.toIntOrNull() ?: return) ?: return
        val from = c.optString("k") + ":" + c.optString("id")
        Widgets.later(goAsync()) {
            try {
                // un secondo tocco sullo stesso disco mette in pausa e riprende
                if (Engine.from == from) Widgets.command { Watch.toggle() }
                else Widgets.play(Widgets.discSongs(c), 0, from)
            } catch (_: java.io.IOException) {
                Engine.main.post { android.widget.Toast.makeText(ctx.applicationContext, Widgets.tr("Non riesco ad aprire l’album: controlla la connessione.", "Can’t open the album: check your connection."), android.widget.Toast.LENGTH_LONG).show() }
            }
        }
    }
    override fun onUpdate(ctx: Context, m: AppWidgetManager, ids: IntArray) = Widgets.later(goAsync()) { ids.forEach { Widgets.disc(it) } }
    override fun onDeleted(ctx: Context, ids: IntArray) { val e = Widgets.prefs().edit(); ids.forEach { e.remove("disco$it") }; e.apply() }
}

/** Aggiungendo il widget tondo si sceglie quale disco suona. */
@UnstableApi
class BibusDiscPick : Activity() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        setResult(RESULT_CANCELED)
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        if (id == 0) return finish()
        Engine.init(applicationContext)
        Engine.work.execute {
            val s = try { Core.settings() } catch (_: Throwable) { JSONObject() }
            val all = ArrayList<JSONObject>()
            Core.list(s.optJSONObject("ui")?.optJSONArray("albums")).forEach { all += JSONObject().put("k", "album").put("id", it.optString("id")).put("title", it.optString("title")).put("cover", it.optString("cover")).put("label", it.optString("title") + "\n" + it.optString("artist")) }
            all += JSONObject().put("k", "fav").put("id", "").put("title", Widgets.tr("Preferiti", "Favorites")).put("label", Widgets.tr("Preferiti", "Favorites"))
            s.optJSONObject("playlists")?.let { p -> p.keys().asSequence().filter { it != "Preferiti" }.forEach { n -> all += JSONObject().put("k", "list").put("id", n).put("title", n).put("label", "Playlist: $n") } }
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                android.app.AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert).setTitle(Widgets.tr("Quale disco?", "Which disc?"))
                    .setItems(all.map { it.optString("label") }.toTypedArray()) { _, n ->
                        val c = all[n]; c.remove("label")
                        Widgets.prefs().edit().putString("disco$id", c.toString()).commit()
                        Widgets.later(null) { Widgets.disc(id); if (c.optString("k") == "album") Widgets.albumSongs(c.optString("id"), true) }
                        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)); finish()
                    }
                    .setOnCancelListener { finish() }.show()
            }
        }
    }
}
