package __PACKAGE__

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.CommandButton
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.SettableFuture
import org.json.JSONObject

/** Notifica, isola di HyperOS, cuffie, orologio e Android Auto passano tutti da questa sessione. */
@UnstableApi
class BibusMediaService : MediaLibraryService() {
    private var session: MediaLibrarySession? = null
    private val like = SessionCommand("bibus.like", Bundle.EMPTY)
    private var lists = HashMap<String, List<JSONObject>>()

    override fun onCreate() {
        super.onCreate()
        Engine.init(this)
        setMediaNotificationProvider(DefaultMediaNotificationProvider.Builder(this).build().apply { setSmallIcon(R.drawable.ic_bibus_note) })
        val b = MediaLibrarySession.Builder(this, Engine.player, Callback())
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            b.setSessionActivity(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }
        session = b.build()
        Engine.onReplaced = { session?.player = it; it.addListener(heart) }
        Engine.onLikes = { buttons() }
        Engine.player.addListener(heart)
        buttons()
    }

    private val heart = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) = buttons()
    }

    private fun buttons() {
        val id = Engine.track(Engine.player.currentMediaItem)?.optString("id")
        val on = id != null && id in Engine.likes
        session?.setMediaButtonPreferences(ImmutableList.of(
            CommandButton.Builder(if (on) CommandButton.ICON_HEART_FILLED else CommandButton.ICON_HEART_UNFILLED)
                .setDisplayName(tr("Preferito", "Favorite")).setSessionCommand(like).build()
        ))
    }

    private fun tr(it: String, en: String) = if (BibusMedia.language(this) == "en") en else it

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        Engine.remember()
        if (!isPlaybackOngoing) pauseAllPlayersAndStopSelf()
    }

    override fun onDestroy() {
        Engine.remember()
        Engine.onReplaced = null; Engine.onLikes = null
        Engine.player.removeListener(heart)
        session?.release(); session = null
        super.onDestroy()
    }

    // ---------- catalogo ----------
    private fun <T> later(job: () -> T): ListenableFuture<T> {
        val f = SettableFuture.create<T>()
        Engine.work.execute { try { f.set(job()) } catch (e: Throwable) { f.setException(e) } }
        return f
    }

    private fun folder(id: String, title: String, type: Int, icon: Int? = null) = MediaItem.Builder().setMediaId(id).setMediaMetadata(
        MediaMetadata.Builder().setTitle(title).setIsBrowsable(true).setIsPlayable(false).setMediaType(type)
            .setArtworkUri(icon?.let { Uri.parse("android.resource://$packageName/$it") }).build()
    ).build()

    private fun playlists() = Core.settings().optJSONObject("playlists") ?: JSONObject()

    private fun tracks(parent: String): List<JSONObject> = when {
        parent == "libreria" -> Core.tracks("library")
        parent == "preferiti" -> Core.list(playlists().optJSONArray("Preferiti")).asReversed()
        parent.startsWith("playlist/") -> Core.list(playlists().optJSONArray(parent.removePrefix("playlist/")))
        parent.startsWith("cerca/") -> find(parent.removePrefix("cerca/"))
        else -> emptyList()
    }

    /** Prima i brani tuoi, poi YouTube Music. */
    private fun find(q: String): List<JSONObject> {
        val words = q.lowercase().split(' ').filter { it.isNotBlank() }
        val mine = try { Core.tracks("library").filter { t -> val s = (t.optString("title") + " " + t.optString("artist")).lowercase(); words.isNotEmpty() && words.all { it in s } } } catch (_: Throwable) { emptyList() }
        return mine + (try { Core.tracks("search", "query" to q) } catch (e: Throwable) { if (mine.isEmpty()) throw e else emptyList() })
    }

    private fun page(all: List<MediaItem>, page: Int, size: Int) = ImmutableList.copyOf(all.drop((page.toLong() * size).coerceAtMost(all.size.toLong()).toInt()).take(size))

    private fun children(parent: String): List<MediaItem> = when (parent) {
        "radice" -> listOf(
            folder("preferiti", tr("Preferiti", "Favorites"), MediaMetadata.MEDIA_TYPE_PLAYLIST, R.drawable.ic_bibus_heart),
            folder("playlist", "Playlist", MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS, R.drawable.ic_bibus_list),
            folder("libreria", tr("Scaricati", "Downloaded"), MediaMetadata.MEDIA_TYPE_FOLDER_MIXED, R.drawable.ic_bibus_down),
        )
        "playlist" -> playlists().keys().asSequence().filter { it != "Preferiti" }.map { folder("playlist/$it", it, MediaMetadata.MEDIA_TYPE_PLAYLIST) }.toList()
        // l'identificativo ricorda l'elenco: scegliendo un brano si mette in coda tutto il resto
        else -> tracks(parent).also { synchronized(lists) { lists[parent] = it } }.mapIndexed { i, t -> Engine.item(t, "$parent\n$i\n${t.optString("id")}") }
    }

    private fun expand(items: List<MediaItem>, start: Int, at: Long): MediaSession.MediaItemsWithStartPosition {
        val one = items.singleOrNull()
        val said = one?.requestMetadata?.searchQuery
        if (one != null && said != null) { // "Ok Google, metti … su Bibus"
            val r = if (said.isBlank()) tracks("preferiti").ifEmpty { tracks("libreria") } else find(said)
            return MediaSession.MediaItemsWithStartPosition(r.map { Engine.item(it) }, 0, C.TIME_UNSET)
        }
        val key = one?.mediaId?.split('\n')
        if (key?.size == 3) {
            val all = synchronized(lists) { lists[key[0]] } ?: tracks(key[0])
            val i = all.indexOfFirst { it.optString("id") == key[2] }
            if (i >= 0) return MediaSession.MediaItemsWithStartPosition(all.map { Engine.item(it) }, i, at)
        }
        // i brani gia' completi passano cosi' come sono
        return MediaSession.MediaItemsWithStartPosition(items.map { m -> Engine.track(m)?.let { Engine.item(it) } ?: m }, start, at)
    }

    private val known = setOf("com.google.android.projection.gearhead", "com.google.android.googlequicksearchbox", "com.google.android.wearable.app", "com.android.systemui", "com.miui.systemAdSolution", "miui.systemui.plugin")

    private inner class Callback : MediaLibrarySession.Callback {
        override fun onConnect(session: MediaSession, controller: MediaSession.ControllerInfo): MediaSession.ConnectionResult {
            // libreria e coda sono personali: solo il sistema, l'auto, l'orologio e noi stessi
            if (!(controller.isTrusted || controller.packageName == packageName || controller.packageName in known || session.isMediaNotificationController(controller))) return MediaSession.ConnectionResult.reject()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon().add(like).build()).build()
        }

        override fun onCustomCommand(session: MediaSession, controller: MediaSession.ControllerInfo, customCommand: SessionCommand, args: Bundle): ListenableFuture<SessionResult> {
            if (customCommand.customAction != like.customAction) return Futures.immediateFuture(SessionResult(SessionError.ERROR_NOT_SUPPORTED))
            Engine.toggleLike()
            return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
        }

        override fun onGetLibraryRoot(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?): ListenableFuture<LibraryResult<MediaItem>> =
            Futures.immediateFuture(LibraryResult.ofItem(folder("radice", "Bibus", MediaMetadata.MEDIA_TYPE_FOLDER_MIXED), params))

        override fun onGetChildren(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String, page: Int, pageSize: Int, params: LibraryParams?): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> =
            later { LibraryResult.ofItemList(page(children(parentId), page, pageSize), params) }

        override fun onGetItem(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String): ListenableFuture<LibraryResult<MediaItem>> = later {
            val key = mediaId.split('\n')
            val t = if (key.size == 3) tracks(key[0]).firstOrNull { it.optString("id") == key[2] } else null
            if (t != null) LibraryResult.ofItem(Engine.item(t, mediaId), null) else LibraryResult.ofError(SessionError.ERROR_BAD_VALUE)
        }

        override fun onSearch(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, params: LibraryParams?): ListenableFuture<LibraryResult<Void>> {
            Engine.work.execute {
                val n = try { children("cerca/$query").size } catch (_: Throwable) { 0 }
                Engine.main.post { session.notifySearchResultChanged(browser, query, n, params) }
            }
            return Futures.immediateFuture(LibraryResult.ofVoid(params))
        }

        override fun onGetSearchResult(session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, page: Int, pageSize: Int, params: LibraryParams?): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = later {
            val p = "cerca/$query"
            val all = synchronized(lists) { lists[p] }?.mapIndexed { i, t -> Engine.item(t, "$p\n$i\n${t.optString("id")}") } ?: children(p)
            LibraryResult.ofItemList(page(all, page, pageSize), params)
        }

        override fun onSetMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: List<MediaItem>, startIndex: Int, startPositionMs: Long): ListenableFuture<MediaSession.MediaItemsWithStartPosition> =
            later { expand(mediaItems, startIndex, startPositionMs) }.also { it.addListener({ Engine.rev++ }, Engine.work) }

        override fun onAddMediaItems(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: List<MediaItem>): ListenableFuture<List<MediaItem>> =
            later { Engine.rev++; expand(mediaItems, 0, C.TIME_UNSET).mediaItems }

        override fun onPlaybackResumption(mediaSession: MediaSession, controller: MediaSession.ControllerInfo, isForPlayback: Boolean): ListenableFuture<MediaSession.MediaItemsWithStartPosition> = later {
            val r = Engine.remembered() ?: throw UnsupportedOperationException("nessuna coda da riprendere")
            Engine.rev++
            MediaSession.MediaItemsWithStartPosition(r.first.map { Engine.item(it) }, r.second, r.third)
        }
    }
}
