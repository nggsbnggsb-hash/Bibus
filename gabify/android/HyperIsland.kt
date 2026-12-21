package __PACKAGE__

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

/**
 * Isola dinamica di HyperOS (notifiche "focus"). Si usa solo se il sistema dice che questa app
 * puo' mostrarla; in caso contrario resta la normale notifica multimediale.
 */
object HyperIsland {
    private const val PIC = "miui.focus.pic_"
    private const val ACT = "miui.focus.action_"

    private fun sysProp(key: String): String = try {
        val c = Class.forName("android.os.SystemProperties")
        c.getMethod("get", String::class.java, String::class.java).invoke(null, key, "") as String
    } catch (_: Throwable) { "" }

    fun protocol(ctx: Context): Int = try {
        android.provider.Settings.System.getInt(ctx.contentResolver, "notification_focus_protocol", 0)
    } catch (_: Throwable) { 0 }

    fun canShow(ctx: Context): Boolean {
        if (protocol(ctx) < 3 && sysProp("persist.sys.feature.island") != "true") return false
        return try {
            val extras = Bundle().apply { putString("package", ctx.packageName) }
            val r = ctx.contentResolver.call(Uri.parse("content://miui.statusbar.notification.public"), "canShowFocus", null, extras)
            r?.getBoolean("canShowFocus", false) ?: false
        } catch (_: Throwable) { false }
    }

    fun describe(ctx: Context): String {
        val p = protocol(ctx)
        val prop = sysProp("persist.sys.feature.island")
        val ok = canShow(ctx)
        return JSONObject().put("protocol", p).put("island", prop).put("allowed", ok).toString()
    }

    private fun pic(key: String) = JSONObject().put("type", 1).put("pic", PIC + key)

    /** Aggiunge alla notifica i dati dell'isola. Non solleva mai eccezioni. */
    fun decorate(
        b: Notification.Builder, ctx: Context, title: String, artist: String, art: Bitmap?, playing: Boolean,
        prev: PendingIntent, toggle: PendingIntent, next: PendingIntent, appIcon: Icon, accent: String,
    ) {
        try {
            val artIcon = if (art != null) Icon.createWithBitmap(art) else appIcon
            val pics = Bundle().apply {
                putParcelable(PIC + "art", artIcon)
                putParcelable(PIC + "app", appIcon)
            }
            fun act(name: String, label: String, pi: PendingIntent) =
                Notification.Action.Builder(Icon.createWithResource(ctx, android.R.drawable.ic_media_play), label, pi).build()
            val acts = Bundle().apply {
                putParcelable(ACT + "prev", act("prev", "Prec.", prev))
                putParcelable(ACT + "toggle", act("toggle", if (playing) "Pausa" else "Play", toggle))
                putParcelable(ACT + "next", act("next", "Succ.", next))
            }
            fun btn(name: String, label: String) = JSONObject()
                .put("type", 2).put("action", ACT + name).put("actionIntentType", 3)
                .put("actionTitle", label).put("actionBgColor", "#33FFFFFF").put("actionTitleColor", "#FFFFFF")
            val chat = JSONObject()
                .put("type", 1).put("title", title).put("content", artist)
                .put("picProfile", PIC + "art").put("appIconPkg", ctx.packageName)
                .put("colorTitle", "#FFFFFF").put("colorContent", "#CCFFFFFF")
                .put("actions", JSONArray()
                    .put(btn("prev", "⏮")).put(btn("toggle", if (playing) "⏸" else "▶")).put(btn("next", "⏭")))
            val big = JSONObject().put("imageTextInfoLeft", JSONObject()
                .put("type", 1).put("picInfo", pic("art"))
                .put("textInfo", JSONObject().put("title", title).put("content", artist)))
            val island = JSONObject()
                .put("islandProperty", 1).put("islandPriority", 2)
                .put("dismissIsland", false).put("needCloseAnimation", false)
                .put("expandedTime", 2)
                .put("highlightColor", accent)
                .put("bigIslandArea", big)
                .put("smallIslandArea", JSONObject().put("picInfo", pic("art")))
            val v2 = JSONObject()
                .put("protocol", 3).put("business", "gabify_music").put("updatable", true)
                .put("ticker", "$title - $artist").put("enableFloat", false).put("isShowNotification", true)
                .put("islandFirstFloat", false).put("showSmallIcon", true).put("hideDeco", true).put("reopen", true)
                .put("param_island", island).put("chatInfo", chat)
                .put("bgInfo", JSONObject().put("type", 1).put("colorBg", "#1A1A23"))
            val extras = Bundle().apply {
                putString("miui.focus.param", JSONObject().put("param_v2", v2).toString())
                putBundle("miui.focus.pics", pics)
                putBundle("miui.focus.actions", acts)
            }
            b.addExtras(extras)
        } catch (_: Throwable) { /* resta la notifica normale */ }
    }
}
