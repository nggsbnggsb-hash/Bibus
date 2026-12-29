"""Dopo `cargo tauri android init`: aggiunge notifica multimediale (HyperOS ne ricava l'isola) al progetto generato."""
import os, pathlib, re, sys

here = pathlib.Path(__file__).resolve().parent
gen = pathlib.Path("src-tauri/gen/android/app/src/main")
mains = list(gen.rglob("MainActivity.kt"))
if not mains:
    sys.exit("MainActivity.kt non trovato: android init e' andato a buon fine?")
main = mains[0]
pkg = re.search(r"^package\s+(\S+)", main.read_text(), re.M).group(1)
print("package:", pkg, "->", main.parent)

for name in ("BibusMedia", "BibusMediaService", "Engine", "Core", "Sound", "BibusArt", "Watch", "Widget"):
    (main.parent / (name + ".kt")).write_text((here / (name + ".kt")).read_text().replace("__PACKAGE__", pkg))
main.write_text((here / "MainActivity.kt.tpl").read_text().replace("__PACKAGE__", pkg))

mf = gen / "AndroidManifest.xml"
x = mf.read_text()
perms = ""
for p in ("FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "POST_NOTIFICATIONS", "WAKE_LOCK", "ACCESS_LOCAL_NETWORK", "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", "FOREGROUND_SERVICE_DATA_SYNC", "CAMERA", "REQUEST_INSTALL_PACKAGES"):
    if p not in x:
        perms += f'    <uses-permission android:name="android.permission.{p}" />\n'
x = x.replace('<uses-permission android:name="android.permission.INTERNET" />',
              '<uses-permission android:name="android.permission.INTERNET" />\n' + perms + '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />\n', 1)
if "BibusMediaService" not in x:
    svc = f"""        <service android:name="{pkg}.BibusMediaService" android:exported="true" android:foregroundServiceType="mediaPlayback">
            <intent-filter>
                <action android:name="androidx.media3.session.MediaLibraryService" />
                <action android:name="android.media.browse.MediaBrowserService" />
            </intent-filter>
        </service>
        <receiver android:name="androidx.media3.session.MediaButtonReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MEDIA_BUTTON" />
            </intent-filter>
        </receiver>
        <service android:name="{pkg}.BibusWatchService" android:exported="true">
            <intent-filter>
                <action android:name="com.google.android.gms.wearable.MESSAGE_RECEIVED" />
                <data android:scheme="wear" android:host="*" android:pathPrefix="/bibus/cmd" />
            </intent-filter>
        </service>
        <service android:name="{pkg}.BibusSendService" android:exported="false" android:foregroundServiceType="dataSync" />
        <receiver android:name="{pkg}.BibusWidget" android:exported="true" android:label="Bibus">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/bibus_widget" />
        </receiver>
        <receiver android:name="{pkg}.BibusDiscWidget" android:exported="true" android:label="@string/w_disco">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/bibus_disco" />
        </receiver>
        <activity android:name="{pkg}.BibusDiscPick" android:exported="true" android:excludeFromRecents="true" android:theme="@android:style/Theme.Translucent.NoTitleBar">
            <intent-filter><action android:name="android.appwidget.action.APPWIDGET_CONFIGURE" /></intent-filter>
        </activity>
        <provider android:name="{pkg}.BibusArt" android:authorities="{pkg}.art" android:exported="true" />
        <meta-data android:name="com.google.android.gms.car.application" android:resource="@xml/automotive_app_desc" />
"""
    x = x.replace("</application>", svc + "    </application>", 1)
mf.write_text(x)
assert "BibusMediaService" in x and "FOREGROUND_SERVICE_MEDIA_PLAYBACK" in x
# l'aggiornamento passa all'installazione di sistema da qui (BibusMedia.install)
assert ".fileprovider" in x and "cache-path" in (gen / "res/xml/file_paths.xml").read_text(), "manca il FileProvider di Tauri"
print("manifest ok")

# l'orologio riconosce il telefono da questa parola
(gen / "res/values").mkdir(parents=True, exist_ok=True)
(gen / "res/values/wear.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<resources><string-array name="android_wear_capabilities"><item>bibus_telefono</item></string-array></resources>\n')
(gen / "res/raw").mkdir(parents=True, exist_ok=True)
(gen / "res/raw/keep.xml").write_text((here.parent / "wear/app/src/main/res/raw/keep.xml").read_text())

# Android Auto e icone di notifica e catalogo
(gen / "res/xml").mkdir(parents=True, exist_ok=True)
(gen / "res/xml/automotive_app_desc.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<automotiveApp><uses name="media" /></automotiveApp>\n')
(gen / "res/drawable").mkdir(parents=True, exist_ok=True)
for name, path in {
    "note": "M12,3v10.55A4,4 0,1 0,14 17V7h4V3z",
    "heart": "M12,21.35l-1.45,-1.32C5.4,15.36 2,12.28 2,8.5 2,5.42 4.42,3 7.5,3c1.74,0 3.41,0.81 4.5,2.09C13.09,3.81 14.76,3 16.5,3 19.58,3 22,5.42 22,8.5c0,3.78 -3.4,6.86 -8.55,11.54z",
    "list": "M3,6h12v2H3zM3,10h12v2H3zM3,14h8v2H3zM17,6v8.18A3,3 0,1 0,19 17V8h3V6z",
    "down": "M5,20h14v-2H5zM19,9h-4V3H9v6H5l7,7z",
}.items():
    (gen / f"res/drawable/ic_bibus_{name}.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" '
        f'android:viewportWidth="24" android:viewportHeight="24"><path android:fillColor="#FFFFFFFF" android:pathData="{path}" /></vector>\n')
gradle = gen.parent.parent / "build.gradle.kts"
g = gradle.read_text()
if "media3" not in g:
    g = g.replace("dependencies {", 'dependencies {\n    implementation("androidx.media3:media3-exoplayer:1.8.0")\n    implementation("androidx.media3:media3-session:1.8.0")\n    implementation("com.google.android.gms:play-services-wearable:19.0.0")', 1)
    gradle.write_text(g)
assert "media3-session" in g
print("auto ok")

# sfondo scuro fin dal primo fotogramma, prima che parta la pagina
for theme in gen.glob("res/values*/themes.xml"):
    t = theme.read_text()
    if "android:windowBackground" not in t:
        t = re.sub(r"(<style [^>]*>)", r'\1\n        <item name="android:windowBackground">@color/bibus_bg</item>', t, count=1)
        theme.write_text(t)
(gen / "res/values/bibus.xml").write_text('<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="bibus_bg">#0b0b10</color></resources>\n')

# la build release riduce il codice Java/Kotlin: i metodi chiamati dalla pagina vanno tenuti
rules = gen.parent.parent / "proguard-rules.pro"
text = rules.read_text() if rules.exists() else ""
if "JavascriptInterface <methods>" not in text or pkg not in text:
    rules.write_text(text + f"\n-keep class {pkg}.** {{ *; }}\n-keepclassmembers class * {{ @android.webkit.JavascriptInterface <methods>; }}\n")
print("temi e regole ok")

# icone: una voce del launcher per ognuna, ne resta accesa una sola (BibusMedia.setIcon)
ICONS = {"scura": "#000000", "chiara": "#FFFFFF", "scura_wings": "#000000", "chiara_wings": "#FFFFFF", "ascii": "#000000"}
res = gen / "res"
for d in ("mipmap-xxxhdpi", "mipmap-anydpi-v26", "drawable-nodpi"):
    (res / d).mkdir(parents=True, exist_ok=True)
colors = ""
aliases = ""
for name, color in ICONS.items():
    ic = "ic_" + name
    (res / "mipmap-xxxhdpi" / (ic + ".webp")).write_bytes((here / "icons" / (ic + ".webp")).read_bytes())
    (res / "drawable-nodpi" / (ic + "_fg.webp")).write_bytes((here / "icons" / (ic + "_fg.webp")).read_bytes())
    (res / "mipmap-anydpi-v26" / (ic + ".xml")).write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">'
        f'<background android:drawable="@color/{ic}_bg" /><foreground android:drawable="@drawable/{ic}_fg" /></adaptive-icon>\n')
    colors += f'<color name="{ic}_bg">{color}</color>'
    aliases += f"""        <activity-alias android:name="{pkg}.Icona_{name}" android:targetActivity="{pkg}.MainActivity"
            android:enabled="{str(name == "scura").lower()}" android:exported="true" android:icon="@mipmap/{ic}" android:roundIcon="@mipmap/{ic}" android:label="@string/main_activity_title">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity-alias>
"""
(res / "values/bibus_icone.xml").write_text(f'<?xml version="1.0" encoding="utf-8"?>\n<resources>{colors}</resources>\n')
x = mf.read_text()
if "Icona_scura" not in x:
    # l'avvio passa dalle voci qui sopra: MainActivity da sola non deve comparire nel launcher
    x, n = re.subn(r"\s*<intent-filter>\s*<action android:name=\"android.intent.action.MAIN\" />.*?</intent-filter>", "", x, count=1, flags=re.S)
    assert n == 1, "filtro di avvio non trovato"
    x = x.replace('android:icon="@mipmap/ic_launcher"', 'android:icon="@mipmap/ic_scura"', 1)
    x = x.replace("</application>", aliases + "    </application>", 1)
    mf.write_text(x)
import xml.dom.minidom
xml.dom.minidom.parse(str(mf))
print("icone ok")

# widget: gli stessi dischi dell'app, piu' sfondi e anteprime
(res / "layout").mkdir(exist_ok=True)
for f in ("bibus_widget", "bibus_disco"):
    (res / "layout" / (f + ".xml")).write_text((here / "widget" / (f + ".xml")).read_text())
for f in (here.parent / "ui/discs").glob("*.webp"):
    (res / "drawable-nodpi" / ("disco_" + f.name)).write_bytes(f.read_bytes())
for f in (here / "widget").glob("*.webp"):
    (res / "drawable-nodpi" / f.name).write_bytes(f.read_bytes())
HEAD = '<?xml version="1.0" encoding="utf-8"?>\n'
NS = 'xmlns:android="http://schemas.android.com/apk/res/android"'
for name, path in {
    "left": "M15.400,5.400L14,4l-8,8 8,8 1.400,-1.400L8.800,12z", "right": "M8.600,5.400L10,4l8,8 -8,8 -1.400,-1.400L15.200,12z",
    "play": "M7,4.600v14.800L19.500,12z", "pause": "M6,5h4v14H6zM14,5h4v14h-4z",
    "prev": "M6,5h2.400v14H6zM20,5.200v13.600L9.300,12z", "next": "M15.600,5H18v14h-2.400zM4,5.200v13.600L14.700,12z",
}.items():
    (res / f"drawable/w_{name}.xml").write_text(HEAD + f'<vector {NS} android:width="26dp" android:height="26dp" android:viewportWidth="24" android:viewportHeight="24"><path android:fillColor="#FFFFFFFF" android:pathData="{path}" /></vector>\n')
(res / "drawable/w_pill.xml").write_text(HEAD + f'<shape {NS} android:shape="rectangle"><solid android:color="#40FFFFFF" /><corners android:radius="21dp" /></shape>\n')
for d, r in (("drawable", "22dp"), ("drawable-v31", "@android:dimen/system_app_widget_background_radius")):
    (res / d).mkdir(exist_ok=True)
    (res / d / "w_round.xml").write_text(HEAD + f'<shape {NS} android:shape="rectangle"><solid android:color="#00000000" /><corners android:radius="{r}" /></shape>\n')
(res / "values/bibus_widget.xml").write_text(HEAD + '<resources><style name="BibusOmbra"><item name="android:shadowColor">#CC000000</item><item name="android:shadowRadius">4</item><item name="android:shadowDy">1</item></style>'
    '<string name="w_disco">Bibus disc</string><string name="w_testo">Player, most played songs and playlists, artists</string><string name="w_testo_disco">An album or playlist: tap and it plays</string></resources>\n')
(res / "values-it").mkdir(exist_ok=True)
(res / "values-it/bibus_widget.xml").write_text(HEAD + '<resources><string name="w_disco">Disco Bibus</string><string name="w_testo">Lettore, brani e playlist più ascoltati, artisti</string><string name="w_testo_disco">Un album o una playlist: tocchi e suona</string></resources>\n')
info = lambda size, extra: HEAD + f'<appwidget-provider {NS} {size} android:resizeMode="horizontal|vertical" android:updatePeriodMillis="0" android:widgetCategory="home_screen" {extra} />\n'
(res / "xml/bibus_widget.xml").write_text(info('android:minWidth="250dp" android:minHeight="110dp" android:minResizeWidth="220dp" android:minResizeHeight="110dp" android:targetCellWidth="4" android:targetCellHeight="2"',
    'android:initialLayout="@layout/bibus_widget" android:previewImage="@drawable/widget_anteprima" android:description="@string/w_testo"'))
(res / "xml/bibus_disco.xml").write_text(info('android:minWidth="110dp" android:minHeight="110dp" android:minResizeWidth="50dp" android:minResizeHeight="50dp" android:targetCellWidth="2" android:targetCellHeight="2"',
    f'android:initialLayout="@layout/bibus_disco" android:previewImage="@drawable/disco_anteprima" android:description="@string/w_testo_disco" android:configure="{pkg}.BibusDiscPick" android:widgetFeatures="reconfigurable"'))
print("widget ok")

if os.environ.get("BIBUS_PROVA"):
    (main.parent / "Prova.kt").write_text((here / "prova/Prova.kt").read_text().replace("__PACKAGE__", pkg))
    mf.write_text(mf.read_text().replace("</application>", f'        <receiver android:name="{pkg}.Prova" android:exported="true" />\n        <activity android:name="{pkg}.ProvaHost" android:exported="true" />\n    </application>', 1))
    print("build di prova")
