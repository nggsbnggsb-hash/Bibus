package com.gabibbus.bibus

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.wear.ambient.AmbientLifecycleObserver

class MainActivity : ComponentActivity() {
    private var ambient by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // a polso abbassato lo schermo resta acceso in versione minima
        lifecycle.addObserver(AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { ambient = true }
            override fun onExitAmbient() { ambient = false; Phone.find() }
        }))
        Store.open(this); Here.open(this); Deck.open(this)
        if (BuildConfig.BUILD_TYPE == "prova") Demo.start(this, intent)
        setContent { Bibus(ambient, close = { finish() }) }
    }

    override fun onStart() { super.onStart(); Phone.open(this); Store.go() }
    override fun onStop() {
        super.onStop()
        // se la musica esce da qui, o stanno arrivando brani, il telefono serve anche a schermo spento
        if (!(Deck.here && Here.now?.playing == true) && Store.waiting() == 0) Phone.close()
    }
}
