package __PACKAGE__

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.AudioProcessorChain
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Equalizzatore a 10 bande e "orecchio" per Vibing. Riceve qualsiasi PCM ed esce in virgola mobile a 32 bit: a tutto spento
 * il valore di ogni campione (16 o 24 bit) resta esattamente quello del file, e l'equalizzatore non arrotonda ne' taglia.
 */
@UnstableApi
object Sound {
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
    /** Solo per la build di prova: riceve ogni blocco che va all'uscita audio. */
    @Volatile var tap: ((ByteBuffer, Int, Int) -> Unit)? = null

    /** Stesse curve dell'equalizzatore del PC (formule RBJ, come WebAudio). */
    private fun design() {
        val g = gains
        built = stamp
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
        pre = 10.0.pow(-peak() / 20)
        if (state.size != 10 * channels) state = Array(10 * channels) { DoubleArray(4) }
    }

    /** Il punto piu' alto della curva, in dB: bande vicine si sommano, e abbassando di tanto non si distorce mai. */
    private fun peak(): Double {
        var top = 0.0
        for (n in 0..240) {
            val w = 2 * PI * minOf(20.0 * 10.0.pow(n / 80.0), rate * 0.499) / rate
            var db = 0.0
            for (k in coeff) {
                fun power(b0: Double, b1: Double, b2: Double) = b0 * b0 + b1 * b1 + b2 * b2 + 2 * (b0 * b1 + b1 * b2) * cos(w) + 2 * b0 * b2 * cos(2 * w)
                db += 10 * log10(power(k[0], k[1], k[2]) / power(1.0, k[3], k[4]))
            }
            top = max(top, db)
        }
        return top
    }

    fun reset(newRate: Int, newChannels: Int) {
        rate = newRate.coerceAtLeast(8000)
        channels = newChannels.coerceAtLeast(1)
        ringRate = rate
        state = Array(10 * channels) { DoubleArray(4) }
        built = -1
    }

    fun bytes(encoding: Int) = when (encoding) {
        C.ENCODING_PCM_16BIT -> 2
        C.ENCODING_PCM_24BIT -> 3
        C.ENCODING_PCM_32BIT, C.ENCODING_PCM_FLOAT -> 4
        else -> 0
    }

    /** Consuma `input` (little endian) e scrive in `out` altrettanti campioni float. */
    fun process(input: ByteBuffer, encoding: Int, out: ByteBuffer) {
        val start = out.position()
        val eq = eqOn; val ear = listening
        if (eq && built != stamp) design()
        val frames = input.remaining() / (bytes(encoding) * channels)
        for (f in 0 until frames) {
            var mono = 0f
            for (ch in 0 until channels) {
                val raw: Float = when (encoding) {
                    C.ENCODING_PCM_16BIT -> input.short / 32768f
                    C.ENCODING_PCM_24BIT -> { val lo = input.get().toInt() and 255; val mid = input.get().toInt() and 255; ((input.get().toInt() shl 16) or (mid shl 8) or lo) / 8388608f }
                    C.ENCODING_PCM_32BIT -> (input.int / 2147483648.0).toFloat()
                    else -> input.float
                }
                mono += raw
                if (!eq) { out.putFloat(raw); continue }
                var x = raw * pre
                for (b in 0 until 10) {
                    val k = coeff[b]
                    val z = state[b * channels + ch]
                    val y = k[0] * x + k[1] * z[0] + k[2] * z[1] - k[3] * z[2] - k[4] * z[3]
                    z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y
                    x = y
                }
                out.putFloat(x.toFloat())
            }
            if (ear) { ring[head] = mono / channels; head = (head + 1) and (ring.size - 1) }
        }
        tap?.let { t -> val v = out.duplicate().order(out.order()); v.flip(); v.position(start); t(v, rate, channels) }
    }

    /** Frequenza e 2048 campioni, presi un po' indietro: quelli appena arrivati non si sentono ancora. */
    fun recent(): ByteArray {
        val n = 2048
        val b = ByteBuffer.allocate(4 + n * 2)
        b.putInt(ringRate)
        val from = head - n - (ringRate * 0.35).toInt()
        for (i in 0 until n) b.putShort((ring[(from + i) and (ring.size - 1)].coerceIn(-1f, 1f) * 32767).toInt().toShort())
        return b.array()
    }
}

/** Strada dei brani a 16 bit (YouTube, MP3, AAC, FLAC da CD): Media3 taglia prima i silenzi di codifica, poi passa di qui. */
@UnstableApi
class SoundProcessor : BaseAudioProcessor() {
    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat =
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) AudioProcessor.AudioFormat.NOT_SET
        else AudioProcessor.AudioFormat(inputAudioFormat.sampleRate, inputAudioFormat.channelCount, C.ENCODING_PCM_FLOAT)

    override fun onFlush() = Sound.reset(inputAudioFormat.sampleRate, inputAudioFormat.channelCount)

    override fun queueInput(inputBuffer: ByteBuffer) {
        if (!inputBuffer.hasRemaining()) return
        val out = replaceOutputBuffer(inputBuffer.remaining() * 2)
        Sound.process(inputBuffer, C.ENCODING_PCM_16BIT, out)
        out.flip()
    }
}

/** Solo il nostro elaboratore: niente cambio di velocita' ne' salto dei silenzi. */
@UnstableApi
class SoundChain : AudioProcessorChain {
    private val all = arrayOf<AudioProcessor>(SoundProcessor())
    override fun getAudioProcessors() = all
    override fun applyPlaybackParameters(playbackParameters: PlaybackParameters): PlaybackParameters = PlaybackParameters.DEFAULT
    override fun applySkipSilenceEnabled(skipSilenceEnabled: Boolean) = false
    override fun getMediaDuration(playoutDuration: Long) = playoutDuration
    override fun getSkippedOutputFrameCount() = 0L
}

/** Strada dell'alta risoluzione: Media3 non applica elaboratori oltre i 16 bit, quindi si lavora appena prima dell'uscita. */
@UnstableApi
class SoundSink(sink: AudioSink) : ForwardingAudioSink(sink) {
    private var encoding = 0 // 0: 16 bit o formato compresso, ci pensa SoundProcessor
    private var source: ByteBuffer? = null
    private var ready: ByteBuffer = ByteBuffer.allocateDirect(0)

    override fun configure(inputFormat: Format, specifiedBufferSize: Int, outputChannels: IntArray?) {
        val e = inputFormat.pcmEncoding
        encoding = if (inputFormat.sampleMimeType == MimeTypes.AUDIO_RAW && e != C.ENCODING_PCM_16BIT && Sound.bytes(e) > 0) e else 0
        if (encoding == 0) return super.configure(inputFormat, specifiedBufferSize, outputChannels)
        Sound.reset(inputFormat.sampleRate, inputFormat.channelCount)
        super.configure(inputFormat.buildUpon().setPcmEncoding(C.ENCODING_PCM_FLOAT).build(), specifiedBufferSize, outputChannels)
    }

    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        if (encoding == 0) return super.handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
        if (source !== buffer) { // un blocco nuovo; se l'uscita e' piena viene riproposto lo stesso, gia' elaborato
            val need = buffer.remaining() / Sound.bytes(encoding) * 4
            if (ready.capacity() < need) ready = ByteBuffer.allocateDirect(need)
            ready.clear(); ready.order(ByteOrder.nativeOrder())
            Sound.process(buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN), encoding, ready)
            ready.flip()
            source = buffer
        }
        val done = super.handleBuffer(ready, presentationTimeUs, encodedAccessUnitCount)
        if (done) { buffer.position(buffer.limit()); source = null }
        return done
    }

    override fun flush() { source = null; super.flush() }
    override fun reset() { source = null; super.reset() }
}
