package __PACKAGE__

import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.media3.common.util.UnstableApi

@androidx.annotation.OptIn(UnstableApi::class)
class MainActivity : TauriActivity() {
  /** Colore di sfondo dell'ultimo tema usato: cosi' l'avvio non lampeggia. */
  private fun background(): Int = try {
    Color.parseColor(getSharedPreferences("bibus", MODE_PRIVATE).getString("bg", null) ?: "#0b0b10")
  } catch (_: Throwable) { Color.BLACK }

  override fun onCreate(savedInstanceState: Bundle?) {
    window.setBackgroundDrawable(ColorDrawable(background()))
    // icone di sistema chiare sull'avvio scuro; poi le regola il tema
    enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
    super.onCreate(savedInstanceState)
    fastestDisplay()
    // il tasto indietro chiude il player a schermo intero (solo quando e' aperto)
    val back = object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() { BibusMedia.sendAction("collapse") }
    }
    onBackPressedDispatcher.addCallback(this, back)
    BibusMedia.onExpanded = { back.isEnabled = it }
    if (savedInstanceState == null) BibusMedia.open(intent)
  }

  /** Chiede la frequenza piu' alta dello schermo (90, 120, 144 Hz) alla risoluzione attuale. */
  private fun fastestDisplay() {
    try {
      @Suppress("DEPRECATION")
      val d = (if (Build.VERSION.SDK_INT >= 30) display else windowManager.defaultDisplay) ?: return
      val now = d.mode
      val best = d.supportedModes
        .filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight }
        .maxByOrNull { it.refreshRate } ?: return
      val a = window.attributes
      a.preferredDisplayModeId = best.modeId
      a.preferredRefreshRate = best.refreshRate
      window.attributes = a
    } catch (_: Throwable) {}
  }

  override fun onNewIntent(intent: android.content.Intent) {
    super.onNewIntent(intent)
    BibusMedia.open(intent)
  }

  override fun onResume() {
    super.onResume()
    fastestDisplay()
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == BibusMedia.LAN_REQUEST) BibusMedia.lanAnswer(this)
  }

  override fun onDestroy() {
    BibusMedia.detach(this)
    super.onDestroy()
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.setBackgroundColor(background())
    BibusMedia.attach(this, webView)
  }
}
