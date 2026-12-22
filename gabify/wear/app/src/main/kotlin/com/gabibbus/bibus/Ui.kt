package com.gabibbus.bibus

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.BasicSwipeToDismissBox
import androidx.wear.compose.foundation.edgeSwipeToDismiss
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.itemsIndexed
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.foundation.rememberSwipeToDismissBoxState
import androidx.wear.compose.foundation.rotary.RotaryScrollableDefaults
import androidx.wear.compose.foundation.rotary.rotaryScrollable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val White = Color(0xFFF4F5FA)
private val Dim = Color(0xFFB4B8C6)
private val Panel = Color(0xFF1B1D25)

private fun icon(path: String): ImageVector = ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
    .addPath(addPathNodes(path), fill = SolidColor(Color.White)).build()

private object Icons {
    val play = icon("M8,5.2v13.6c0,0.8 0.9,1.3 1.6,0.8l10.2,-6.8c0.6,-0.4 0.6,-1.2 0,-1.6L9.600,4.400C8.900,3.900 8,4.400 8,5.200z")
    val pause = icon("M8,5h2a1,1 0,0 1,1 1v12a1,1 0,0 1,-1 1H8a1,1 0,0 1,-1 -1V6a1,1 0,0 1,1 -1zM14,5h2a1,1 0,0 1,1 1v12a1,1 0,0 1,-1 1h-2a1,1 0,0 1,-1 -1V6a1,1 0,0 1,1 -1z")
    val next = icon("M6,6.300v11.400c0,0.800 0.900,1.300 1.600,0.800l8,-5.700c0.600,-0.400 0.600,-1.200 0,-1.600l-8,-5.700C6.900,5 6,5.500 6,6.300zM17,5.500h2v13h-2z")
    val prev = icon("M18,6.300v11.400c0,0.800 -0.900,1.300 -1.600,0.800l-8,-5.700c-0.600,-0.400 -0.600,-1.200 0,-1.600l8,-5.700C17.100,5 18,5.500 18,6.300zM5,5.500h2v13H5z")
    val heart = icon("M12,21.350l-1.450,-1.320C5.400,15.360 2,12.280 2,8.500 2,5.420 4.420,3 7.500,3c1.740,0 3.410,0.810 4.500,2.090C13.090,3.810 14.760,3 16.500,3 19.580,3 22,5.420 22,8.500c0,3.780 -3.400,6.860 -8.550,11.540z")
    val heartOff = icon("M16.500,3c-1.740,0 -3.410,0.810 -4.500,2.090C10.910,3.810 9.240,3 7.500,3 4.420,3 2,5.420 2,8.500c0,3.780 3.400,6.860 8.550,11.540L12,21.350l1.450,-1.320C18.600,15.360 22,12.280 22,8.500 22,5.420 19.580,3 16.500,3zM12.100,18.550l-0.100,0.100 -0.100,-0.100C7.140,14.240 4,11.390 4,8.500 4,6.500 5.500,5 7.500,5c1.540,0 3.040,0.990 3.570,2.360h1.870C13.460,5.990 14.960,5 16.500,5c2,0 3.500,1.500 3.500,3.500 0,2.890 -3.140,5.740 -7.900,10.050z")
    val list = icon("M3,6h12v2H3zM3,10h12v2H3zM3,14h8v2H3zM17,6v8.180A3,3 0,1 0,19 17V8h3V6z")
    val down = icon("M5,20h14v-2H5zM19,9h-4V3H9v6H5l7,7z")
    val volume = icon("M3,9v6h4l5,5V4L7,9zM16.500,12c0,-1.770 -1.020,-3.290 -2.500,-4.030v8.050c1.480,-0.730 2.500,-2.250 2.500,-4.020zM14,3.230v2.060c2.890,0.860 5,3.540 5,6.710s-2.110,5.850 -5,6.710v2.060c4.010,-0.910 7,-4.490 7,-8.770s-2.990,-7.860 -7,-8.770z")
    val less = icon("M5,11h14v2H5z")
    val more = icon("M19,13h-6v6h-2v-6H5v-2h6V5h2v6h6z")
    val mix = icon("M10.590,9.170L5.410,4 4,5.410l5.170,5.170zM14.500,4l2.040,2.040L4,18.590 5.410,20 17.960,7.460 20,9.500V4zM14.830,13.410l-1.410,1.410 3.130,3.130L14.500,20H20v-5.500l-2.040,2.040z")
}

private fun en(): Boolean { val l = Phone.now?.lang.orEmpty().ifEmpty { Locale.getDefault().language }; return l != "it" }
private fun tr(it: String, en: String) = if (en()) en else it

@Composable
private fun Label(text: String, size: TextUnit, modifier: Modifier = Modifier, color: Color = White, weight: FontWeight = FontWeight.Normal, lines: Int = 1, align: TextAlign = TextAlign.Center) =
    BasicText(text, modifier, TextStyle(color = color, fontSize = size, fontWeight = weight, textAlign = align, lineHeight = size * 1.2f), overflow = TextOverflow.Ellipsis, maxLines = lines)

@Composable
private fun Pic(v: ImageVector, size: Dp, tint: Color) =
    Image(rememberVectorPainter(v), null, Modifier.size(size), colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(tint))

/** Tutto cio' che si tocca: cede sotto il dito e da' un colpetto. */
@Composable
private fun Modifier.press(name: String, onClick: () -> Unit): Modifier {
    val source = remember { MutableInteractionSource() }
    val down by source.collectIsPressedAsState()
    val s by animateFloatAsState(if (down) .9f else 1f, spring(dampingRatio = .5f, stiffness = Spring.StiffnessMediumLow), label = "press")
    val touch = LocalHapticFeedback.current
    return this.scale(s).clickable(source, null, role = Role.Button) { touch.performHapticFeedback(HapticFeedbackType.TextHandleMove); onClick() }.semantics { contentDescription = name }
}

@Composable
private fun RoundButton(v: ImageVector, name: String, size: Dp, pic: Dp, tint: Color = White, back: Color = Color.Transparent, corner: Dp = size / 2, onClick: () -> Unit) =
    Box(Modifier.press(name, onClick).size(size).clip(RoundedCornerShape(corner)).background(back), Alignment.Center) { Pic(v, pic, tint) }

@Composable
private fun clock(): String {
    var t by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { t = System.currentTimeMillis(); delay(60_000 - t % 60_000 + 50) } }
    return remember(t / 60_000) { SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(t)) }
}

@Composable
fun Bibus(ambient: Boolean, close: () -> Unit) {
    val now = Phone.now
    var open by remember { mutableStateOf<Voice?>(null) }
    // se il telefono si allontana e poi torna, ci si riaggancia da soli
    LaunchedEffect(Phone.line) { while (Phone.line != Line.OK) { delay(4000); Phone.find() } }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        when {
            ambient -> Resting(now)
            Phone.line != Line.OK && (now == null || Phone.line != Line.SEARCHING) -> Lost(Phone.line, close)
            open != null -> { BackHandler { open = null }; Dismissable({ open = null }) { Songs(open!!) { open = null } } }
            else -> Pages(close) { open = it }
        }
    }
}

@Composable
private fun Dismissable(onDismissed: () -> Unit, content: @Composable BoxScope.() -> Unit) =
    BasicSwipeToDismissBox(onDismissed = onDismissed) { behind -> if (!behind) Box(Modifier.fillMaxSize().background(Color.Black), content = content) }

@Composable
private fun Pages(close: () -> Unit, open: (Voice) -> Unit) {
    val pages = rememberPagerState { 3 }
    val swipe = rememberSwipeToDismissBoxState()
    val go = rememberCoroutineScope()
    val focus = remember { List(3) { FocusRequester() } }
    LaunchedEffect(pages.settledPage) { try { focus[pages.settledPage].requestFocus() } catch (_: Throwable) {} }
    BackHandler(pages.currentPage > 0) { go.launch { pages.animateScrollToPage(0) } }
    BasicSwipeToDismissBox(onDismissed = close, state = swipe, userSwipeEnabled = pages.currentPage == 0) { behind ->
        if (!behind) Box(Modifier.fillMaxSize().background(Color.Black)) {
            HorizontalPager(pages, Modifier.fillMaxSize().edgeSwipeToDismiss(swipe), beyondViewportPageCount = 1) { p ->
                when (p) {
                    0 -> Player(focus[0]) { go.launch { pages.animateScrollToPage(2) } }
                    1 -> Queue(focus[1]) { go.launch { pages.animateScrollToPage(0) } }
                    else -> Library(focus[2], open)
                }
            }
            Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 9.dp), Arrangement.spacedBy(5.dp)) {
                repeat(3) { Box(Modifier.size(5.dp).clip(RoundedCornerShape(3.dp)).background(if (it == pages.currentPage) White else White.copy(alpha = .3f))) }
            }
        }
    }
}

// ---------- lettore ----------
@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun Player(focus: FocusRequester, library: () -> Unit) {
    val now = Phone.now
    val tint by animateColorAsState(Phone.accent, tween(500), label = "tinta")
    var shown by remember { mutableIntStateOf(0) } // cresce a ogni ritocco del volume
    var volume by remember { mutableStateOf(false) }
    var part by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(shown) { if (shown > 0) { delay(2600); volume = false } }
    fun turn(by: Int) { volume = true; shown++; now?.let { Phone.volume((Phone.now?.volume ?: it.volume) + by) } }

    Box(Modifier.fillMaxSize().onRotaryScrollEvent {
        part += it.verticalScrollPixels / 22f
        val whole = part.toInt(); if (whole != 0) { part -= whole; turn(whole) }
        true
    }.focusRequester(focus).focusable(), Alignment.Center) {
        Crossfade(Phone.cover, animationSpec = tween(450), label = "copertina") { c ->
            if (c != null) Image(c, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        // la copertina resta riconoscibile, le scritte si leggono anche su quelle chiare
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = .62f), .45f to Color.Black.copy(alpha = .58f), 1f to Color.Black.copy(alpha = .86f))))
        Ring(now, tint, volume)
        Label(clock(), 12.sp, Modifier.align(Alignment.TopCenter).padding(top = 14.dp), Dim, FontWeight.Medium)

        Column(Modifier.fillMaxWidth().align(Alignment.TopCenter).padding(top = 38.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Crossfade(volume, animationSpec = tween(160), label = "testa") { v ->
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (v) {
                        Label("Volume", 13.sp, color = Dim)
                        Label("${now?.volume ?: 0}", 24.sp, weight = FontWeight.Bold)
                    } else {
                        Label(now?.title?.ifEmpty { null } ?: tr("Niente in coda", "Nothing queued"), 18.sp, Modifier.padding(horizontal = 32.dp).fillMaxWidth().softEdges().basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 1800), weight = FontWeight.Bold)
                        Label(now?.artist?.ifEmpty { null } ?: tr("Scegli dalla raccolta", "Pick from your library"), 13.sp, Modifier.padding(horizontal = 40.dp).padding(top = 1.dp), Dim)
                    }
                }
            }
        }
        Row(Modifier.offset(y = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            RoundButton(Icons.prev, tr("Precedente", "Previous"), 50.dp, 28.dp) { Phone.ask("prev") }
            val on = now?.playing == true
            val corner by animateFloatAsState(if (on) 22f else 35f, spring(dampingRatio = .55f, stiffness = 380f), label = "forma")
            RoundButton(if (on) Icons.pause else Icons.play, if (on) tr("Pausa", "Pause") else "Play", 70.dp, 36.dp, Color(0xFF0B0C10), tint, corner.dp) { Phone.toggle() }
            RoundButton(Icons.next, tr("Successivo", "Next"), 50.dp, 28.dp) { Phone.ask("next") }
        }
        Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 22.dp), Arrangement.spacedBy(8.dp), Alignment.Bottom) {
            if (volume) {
                RoundButton(Icons.less, tr("Abbassa", "Lower"), 48.dp, 24.dp, back = White.copy(alpha = .14f)) { turn(-5) }
                RoundButton(Icons.more, tr("Alza", "Raise"), 48.dp, 24.dp, back = White.copy(alpha = .14f)) { turn(5) }
            } else {
                val liked = now?.liked == true
                RoundButton(if (liked) Icons.heart else Icons.heartOff, tr("Preferito", "Favorite"), 46.dp, 23.dp, if (liked) tint else White) { Phone.like() }
                Box(Modifier.offset(y = 6.dp)) { RoundButton(Icons.volume, "Volume", 46.dp, 23.dp) { volume = true; shown++ } }
                RoundButton(Icons.list, tr("Raccolta", "Library"), 46.dp, 23.dp, onClick = library)
            }
        }
    }
}

/** Il titolo che scorre svanisce ai lati invece di essere tagliato. */
private fun Modifier.softEdges() = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(Brush.horizontalGradient(0f to Color.Transparent, .09f to Color.Black, .91f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
}

/** Il bordo tondo: avanzamento del brano, o volume mentre lo si cambia. */
@Composable
private fun Ring(now: Now?, tint: Color, volume: Boolean) {
    var t by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(now, volume) {
        while (true) {
            t = when { now == null -> 0f; volume -> now.volume / 100f; now.duration <= 0 -> 0f; else -> now.positionNow().toFloat() / now.duration }
            if (volume || now?.moving != true) break
            delay(500)
        }
    }
    val v by animateFloatAsState(t.coerceIn(0f, 1f), tween(if (volume) 90 else 500), label = "anello")
    Canvas(Modifier.fillMaxSize().padding(4.dp)) {
        val w = 5.dp.toPx(); val o = Offset(w / 2, w / 2); val s = Size(size.width - w, size.height - w)
        drawArc(White.copy(alpha = .16f), 0f, 360f, false, o, s, style = Stroke(w))
        if (v > .001f) drawArc(if (volume) White else tint, -90f, 360f * v, false, o, s, style = Stroke(w, cap = StrokeCap.Round))
    }
}

// ---------- elenchi ----------
@Composable
private fun Rows(focus: FocusRequester, title: String, start: Int = 0, content: ScalingLazyListScope.() -> Unit) {
    val state = rememberScalingLazyListState(initialCenterItemIndex = start)
    LaunchedEffect(start) { if (start > 0) try { state.scrollToItem(start) } catch (_: Throwable) {} }
    ScalingLazyColumn(
        Modifier.fillMaxSize().rotaryScrollable(RotaryScrollableDefaults.behavior(state), focus), state,
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 30.dp), verticalArrangement = Arrangement.spacedBy(5.dp), rotaryScrollableBehavior = null,
    ) {
        item { Label(title, 16.sp, Modifier.padding(bottom = 4.dp, start = 24.dp, end = 24.dp), weight = FontWeight.Bold) }
        content()
    }
}

@Composable
private fun Entry(title: String, sub: String, on: Boolean = false, pic: ImageVector? = null, onClick: () -> Unit) {
    val back = if (on) Phone.accent.copy(alpha = .26f) else Panel
    Row(
        Modifier.press(title, onClick).fillMaxWidth().heightIn(min = 52.dp).clip(RoundedCornerShape(26.dp)).background(back).padding(horizontal = 18.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (pic != null) { Pic(pic, 21.dp, Phone.accent); Spacer(Modifier.width(12.dp)) }
        Column {
            Label(title, 15.sp, color = if (on) Phone.accent else White, weight = FontWeight.SemiBold, align = TextAlign.Start)
            if (sub.isNotEmpty()) Label(sub, 12.sp, color = Dim, align = TextAlign.Start)
        }
    }
}

@Composable
private fun Hint(text: String) = Label(text, 14.sp, Modifier.padding(horizontal = 18.dp, vertical = 10.dp), Dim, lines = 4)

@Composable
private fun Queue(focus: FocusRequester, back: () -> Unit) {
    val at = (Phone.now?.index ?: 0) - Phone.queueFrom
    Rows(focus, tr("Coda", "Queue"), if (at > 0) at + 1 else 0) {
        if (Phone.queue.isEmpty()) item { Hint(tr("La coda è vuota. Scegli qualcosa dalla raccolta.", "The queue is empty. Pick something from your library.")) }
        itemsIndexed(Phone.queue) { i, r -> Entry(r.title, r.sub, i == at) { Phone.jump(Phone.queueFrom + i); back() } }
    }
}

@Composable
private fun Library(focus: FocusRequester, open: (Voice) -> Unit) {
    val all = Phone.lists["radice"]
    LaunchedEffect(Unit) { if (all == null) Phone.want("radice") }
    Rows(focus, tr("Raccolta", "Library")) {
        if (all == null) item { Hint(tr("Carico…", "Loading…")) }
        itemsIndexed(all.orEmpty()) { _, r ->
            val name = when (r.id) { "preferiti" -> tr("Preferiti", "Favorites"); "libreria" -> tr("Scaricati", "Downloaded"); else -> r.title }
            val n = r.sub.toIntOrNull() ?: -1
            Entry(name, if (n < 0) "" else if (n == 1) tr("1 brano", "1 track") else "$n " + tr("brani", "tracks"), pic = when (r.id) { "preferiti" -> Icons.heart; "libreria" -> Icons.down; else -> Icons.list }) { open(Voice(r.id, name, "")) }
        }
    }
}

@Composable
private fun Songs(list: Voice, close: () -> Unit) {
    val focus = remember { FocusRequester() }
    val all = Phone.lists[list.id]
    LaunchedEffect(list.id) { Phone.want(list.id); try { focus.requestFocus() } catch (_: Throwable) {} }
    Rows(focus, list.title) {
        if (all == null) item { Hint(tr("Carico…", "Loading…")) }
        else if (all.isEmpty()) item { Hint(tr("Qui non c’è ancora nulla.", "Nothing here yet.")) }
        else item {
            Row(Modifier.press(tr("Casuale", "Shuffle")) { Phone.play(list.id, "", true); close() }.heightIn(min = 48.dp).clip(RoundedCornerShape(24.dp)).background(Phone.accent).padding(horizontal = 22.dp), Arrangement.Center, Alignment.CenterVertically) {
                Pic(Icons.mix, 20.dp, Color(0xFF0B0C10)); Spacer(Modifier.width(8.dp)); Label(tr("Casuale", "Shuffle"), 15.sp, color = Color(0xFF0B0C10), weight = FontWeight.Bold)
            }
        }
        itemsIndexed(all.orEmpty()) { _, r -> Entry(r.title, r.sub, r.id == Phone.now?.id) { Phone.play(list.id, r.id); close() } }
    }
}

// ---------- senza telefono, e a polso abbassato ----------
@Composable
private fun Lost(line: Line, close: () -> Unit) = Dismissable(close) {
    Column(Modifier.fillMaxSize().padding(horizontal = 26.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Image(painterResource(R.drawable.ic_bibus_fg), null, Modifier.size(84.dp))
        when (line) {
            Line.SEARCHING -> Label(tr("Cerco il telefono…", "Looking for your phone…"), 15.sp)
            Line.NO_APP -> { Label(tr("Bibus non risponde", "Bibus isn’t answering"), 16.sp, weight = FontWeight.Bold, lines = 2); Label(tr("Apri Bibus sul telefono: mi collego da solo", "Open Bibus on your phone: I’ll connect on my own"), 13.sp, Modifier.padding(top = 4.dp), Dim, lines = 2); if (Phone.report.isNotEmpty()) Label(Phone.report, 11.sp, Modifier.padding(top = 6.dp), Color(0xFF777B88), lines = 2) }
            else -> { Label(tr("Telefono non collegato", "Phone not connected"), 16.sp, weight = FontWeight.Bold, lines = 2); Label(tr("Controlla il Bluetooth: mi ricollego da solo", "Check Bluetooth: I’ll reconnect on my own"), 13.sp, Modifier.padding(top = 4.dp), Dim, lines = 3) }
        }
    }
}

/** Poca luce e niente aree piene, per non consumare ne' segnare lo schermo. */
@Composable
private fun Resting(now: Now?) = Box(Modifier.fillMaxSize(), Alignment.Center) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Label(clock(), 44.sp, color = Color(0xFFBFC3CE), weight = FontWeight.Light)
        if (now != null && now.title.isNotEmpty()) {
            Label(now.title, 15.sp, Modifier.padding(horizontal = 34.dp).padding(top = 6.dp), Color(0xFF9A9EAB), FontWeight.Medium)
            Label(now.artist, 12.sp, Modifier.padding(horizontal = 40.dp), Color(0xFF777B88))
        }
    }
}
