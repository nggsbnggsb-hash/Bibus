package __PACKAGE__

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/** Equalizzatore a 10 bande e "orecchio" per Vibing. Spenti entrambi, i campioni passano identici. */
@UnstableApi
object Sound : BaseAudioProcessor() {
    private val FREQ = doubleArrayOf(31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0)
    @Volatile private var gains = DoubleArray(10)
    @Volatile private var stamp = 0
    @Volatile var eqOn = false
    @Volatile var listening = false

    fun setGains(g: DoubleArray) { gains = g; stamp++ }

    private var built = -1
    private var rate = 48000
    private var channels = 2
    private var coeff = Array(0) { DoubleArray(5) }
    private var state = Array(0) { DoubleArray(4) }
    private var pre = 1.0

    // ultimo secondo e mezzo ascoltato, in mono
    private val ring = FloatArray(1 shl 16)
    private var head = 0
    @Volatile private var ringRate = 48000

    /** Stesse curve dell'equalizzatore del PC (formule RBJ, come WebAudio). */
    private fun design() {
        val g = gains
        built = stamp
        pre = 10.0.pow(-max(0.0, g.max()) / 20)
        coeff = Array(10) { i ->
            val a = 10.0.pow(g[i] / 40)
            val w = 2 * PI * minOf(FREQ[i], rate * 0.45) / rate
            val c = cos(w)
            val s = sin(w)
            val r: DoubleArray = if (i in 1..8) {
                val al = s / (2 * 1.1)
                doubleArrayOf(1 + al * a, -2 * c, 1 - al * a, 1 + al / a, -2 * c, 1 - al / a)
            } else {
                val al = s / 2 * sqrt(2.0) * sqrt(a) * 2
                val k = if (i == 0) 1 else -1
                doubleArrayOf(
                    a * ((a + 1) - k * (a - 1) * c + al), k * 2 * a * ((a - 1) - k * (a + 1) * c), a * ((a + 1) - k * (a - 1) * c - al),
                    (a + 1) + k * (a - 1) * c + al, -k * 2 * ((a - 1) + k * (a + 1) * c), (a + 1) + k * (a - 1) * c - al,
                )
            }
            doubleArrayOf(r[0] / r[3], r[1] / r[3], r[2] / r[3], r[4] / r[3], r[5] / r[3])
        }
        if (state.size != 10 * channels) state = Array(10 * channels) { DoubleArray(4) }
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) return AudioProcessor.AudioFormat.NOT_SET
        return inputAudioFormat
    }

    override fun onFlush() {
        rate = inputAudioFormat.sampleRate.coerceAtLeast(8000)
        channels = inputAudioFormat.channelCount.coerceAtLeast(1)
        ringRate = rate
        state = Array(10 * channels) { DoubleArray(4) }
        built = -1
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val size = inputBuffer.remaining()
        if (size == 0) return
        val out = replaceOutputBuffer(size)
        val eq = eqOn
        if (!eq && !listening) { out.put(inputBuffer); out.flip(); return }
        if (eq && built != stamp) design()
        val frames = size / (2 * channels)
        for (f in 0 until frames) {
            var mono = 0f
            for (ch in 0 until channels) {
                val raw = inputBuffer.short
                mono += raw
                if (!eq) { out.putShort(raw); continue }
                var x = raw * pre
                for (b in 0 until 10) {
                    val k = coeff[b]
                    val z = state[b * channels + ch]
                    val y = k[0] * x + k[1] * z[0] + k[2] * z[1] - k[3] * z[2] - k[4] * z[3]
                    z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y
                    x = y
                }
                out.putShort(Math.round(x.coerceIn(-32768.0, 32767.0)).toInt().toShort())
            }
            if (listening) { ring[head] = mono / channels / 32768f; head = (head + 1) and (ring.size - 1) }
        }
        out.flip()
    }

    /** Frequenza e 2048 campioni, presi un po' indietro: quelli appena arrivati non si sentono ancora. */
    fun recent(): ByteArray {
        val n = 2048
        val b = ByteBuffer.allocate(4 + n * 2)
        b.putInt(ringRate)
        val from = head - n - (ringRate * 0.35).toInt()
        for (i in 0 until n) b.putShort((ring[(from + i) and (ring.size - 1)] * 32767).toInt().toShort())
        return b.array()
    }
}
