package __PACKAGE__

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.net.HttpURLConnection
import java.net.URL

class BibusMediaService : Service() {
    companion object {
        @Volatile var instance: BibusMediaService? = null
        private const val CHANNEL = "bibus_playback"
        private const val ID = 4242
        private val ACTIONS = listOf("prev", "toggle", "next")
    }

    private lateinit var session: MediaSession
    private lateinit var nm: NotificationManager
    private val main = Handler(Looper.getMainLooper())
    private var art: Bitmap? = null
    private var artUrl = ""
    private var foreground = false
    private var lastKey = ""

    private fun tr(it: String, en: String) = if (BibusMedia.state.optString("lang") == "en") en else it

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, tr("Riproduzione", "Playback"), NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            })
        }
        session = MediaSession(this, "Bibus").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = BibusMedia.sendAction("play")
                override fun onPause() = BibusMedia.sendAction("pause")
                override fun onSkipToNext() = BibusMedia.sendAction("next")
                override fun onSkipToPrevious() = BibusMedia.sendAction("prev")
                override fun onSeekTo(pos: Long) = BibusMedia.sendAction("seek:" + (pos / 1000.0))
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val a = intent?.action
        if (a != null && a in ACTIONS) BibusMedia.sendAction(a)
        refresh()
        return START_NOT_STICKY
    }

    private fun pi(action: String, code: Int): PendingIntent {
        val i = Intent(this, BibusMediaService::class.java).setAction(action)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
        return PendingIntent.getService(this, code, i, flags)
    }

    private fun loadArt(url: String) {
        if (url == artUrl) return
        artUrl = url
        art = null
        if (url.isEmpty()) return
        Thread {
            try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000
                val raw = c.inputStream.use { BitmapFactory.decodeStream(it) } ?: return@Thread
                val s = 512f / maxOf(raw.width, raw.height)
                val bmp = if (s < 1f) Bitmap.createScaledBitmap(raw, (raw.width * s).toInt(), (raw.height * s).toInt(), true) else raw
                if (url == artUrl) { art = bmp; main.post { refresh() } }
            } catch (_: Throwable) {}
        }.start()
    }

    fun refresh() {
        val st = BibusMedia.state
        val title = st.optString("title").ifEmpty { "Bibus" }
        val artist = st.optString("artist")
        val playing = st.optBoolean("playing")
        val pos = (st.optDouble("position", 0.0) * 1000).toLong()
        val dur = (st.optDouble("duration", 0.0) * 1000).toLong()
        loadArt(st.optString("art"))

        session.setMetadata(MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, st.optString("album"))
            .putLong(MediaMetadata.METADATA_KEY_DURATION, dur)
            .apply { art?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
            .build())
        session.setPlaybackState(PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
            .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, pos, if (playing) 1f else 0f)
            .build())

        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
        val prev = pi("prev", 1); val toggle = pi("toggle", 2); val next = pi("next", 3)
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        b.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title).setContentText(artist)
            .setLargeIcon(art)
            .setContentIntent(open)
            .setOngoing(playing).setShowWhen(false).setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_previous), tr("Precedente", "Previous"), prev).build())
            .addAction(Notification.Action.Builder(
                Icon.createWithResource(this, if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play),
                if (playing) tr("Pausa", "Pause") else "Play", toggle).build())
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, android.R.drawable.ic_media_next), tr("Successivo", "Next"), next).build())
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
        // Niente extra "miui.focus": HyperOS crea da solo l'isola musicale dalla MediaSession,
        // e un layout personalizzato sopra al suo lasciava un riquadro nero.
        val n = b.build()
        // ripubblico solo se cambia qualcosa di visibile: evita aggiornamenti inutili dell'isola
        val key = "${st.optString("lang")}|$title|$artist|$playing|${art?.hashCode()}"
        if (foreground && key == lastKey) return
        lastKey = key
        if (!foreground) {
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
                else startForeground(ID, n)
                foreground = true
            } catch (_: Throwable) { stopSelf() }
        } else {
            nm.notify(ID, n)
        }
    }

    fun shutdown() {
        main.post {
            try { if (Build.VERSION.SDK_INT >= 24) stopForeground(Service.STOP_FOREGROUND_REMOVE) else stopForeground(true) } catch (_: Throwable) {}
            foreground = false
            stopSelf()
        }
    }

    override fun onDestroy() {
        instance = null
        try { session.release() } catch (_: Throwable) {}
        super.onDestroy()
    }
}
