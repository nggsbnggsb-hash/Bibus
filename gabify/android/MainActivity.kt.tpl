package __PACKAGE__

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // il tasto indietro chiude il player a schermo intero (solo quando e' aperto)
    val back = object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() { GabifyMedia.sendAction("collapse") }
    }
    onBackPressedDispatcher.addCallback(this, back)
    GabifyMedia.onExpanded = { back.isEnabled = it }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    GabifyMedia.attach(this, webView)
  }
}
