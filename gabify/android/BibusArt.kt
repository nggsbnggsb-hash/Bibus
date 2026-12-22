package __PACKAGE__

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest

/** Copertine per notifica e Android Auto, che accettano solo indirizzi content://. Solo lettura, solo copertine. */
class BibusArt : ContentProvider() {
    companion object {
        fun uri(ctx: Context, what: String): Uri = Uri.Builder().scheme("content").authority(ctx.packageName + ".art").appendPath("c").appendQueryParameter("u", what).build()
        private val HOSTS = listOf(".googleusercontent.com", ".ggpht.com", ".ytimg.com")
    }

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val ctx = context ?: throw FileNotFoundException()
        val what = uri.getQueryParameter("u") ?: throw FileNotFoundException()
        val name = MessageDigest.getInstance("SHA-1").digest(what.toByteArray()).joinToString("") { "%02x".format(it) }
        val dir = File(ctx.cacheDir, "copertine").apply { mkdirs() }
        val f = File(dir, name)
        if (!f.exists() || f.length() == 0L) {
            val from = if (what.startsWith("file:")) {
                // i permessi li controlla il server: serve solo brani delle cartelle musicali
                Core.attach(ctx)
                Core.base.getString("base") + "/cover?p=" + URLEncoder.encode(what.removePrefix("file:"), "UTF-8") + "&t=" + Core.base.getString("token")
            } else {
                val u = Uri.parse(what)
                if (u.scheme != "https" || HOSTS.none { (u.host ?: "").endsWith(it) }) throw FileNotFoundException("indirizzo non ammesso")
                what
            }
            val tmp = File.createTempFile("cop", null, dir)
            try {
                val c = URL(from).openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 12000; c.instanceFollowRedirects = false
                if (c.responseCode != 200) throw FileNotFoundException("risposta ${c.responseCode}")
                c.inputStream.use { i -> tmp.outputStream().use { i.copyTo(it) } }
                if (!tmp.renameTo(f)) throw FileNotFoundException()
            } catch (e: Exception) {
                throw FileNotFoundException(e.message)
            } finally { tmp.delete() }
            dir.listFiles()?.takeIf { it.size > 400 }?.sortedBy { it.lastModified() }?.take(100)?.forEach { it.delete() }
        }
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun getType(uri: Uri) = "image/*"
    override fun query(uri: Uri, p: Array<String>?, s: String?, a: Array<String>?, o: String?) = null
    override fun insert(uri: Uri, values: ContentValues?) = null
    override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<String>?) = 0
}
