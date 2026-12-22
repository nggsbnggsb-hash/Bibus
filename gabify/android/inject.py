"""Dopo `cargo tauri android init`: aggiunge notifica multimediale (HyperOS ne ricava l'isola) al progetto generato."""
import pathlib, re, sys

here = pathlib.Path(__file__).resolve().parent
gen = pathlib.Path("src-tauri/gen/android/app/src/main")
mains = list(gen.rglob("MainActivity.kt"))
if not mains:
    sys.exit("MainActivity.kt non trovato: android init e' andato a buon fine?")
main = mains[0]
pkg = re.search(r"^package\s+(\S+)", main.read_text(), re.M).group(1)
print("package:", pkg, "->", main.parent)

for name in ("BibusMedia", "BibusMediaService"):
    (main.parent / (name + ".kt")).write_text((here / (name + ".kt")).read_text().replace("__PACKAGE__", pkg))
main.write_text((here / "MainActivity.kt.tpl").read_text().replace("__PACKAGE__", pkg))

mf = gen / "AndroidManifest.xml"
x = mf.read_text()
perms = ""
for p in ("FOREGROUND_SERVICE", "FOREGROUND_SERVICE_MEDIA_PLAYBACK", "POST_NOTIFICATIONS"):
    if p not in x:
        perms += f'    <uses-permission android:name="android.permission.{p}" />\n'
x = x.replace('<uses-permission android:name="android.permission.INTERNET" />',
              '<uses-permission android:name="android.permission.INTERNET" />\n' + perms, 1)
if "BibusMediaService" not in x:
    svc = (f'        <service android:name="{pkg}.BibusMediaService" android:exported="false" '
           'android:foregroundServiceType="mediaPlayback" />\n')
    x = x.replace("</application>", svc + "    </application>", 1)
mf.write_text(x)
assert "BibusMediaService" in x and "FOREGROUND_SERVICE_MEDIA_PLAYBACK" in x
print("manifest ok")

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
if "BibusMedia" not in text:
    rules.write_text(text + f"\n-keep class {pkg}.BibusMedia** {{ *; }}\n-keepclassmembers class * {{ @android.webkit.JavascriptInterface <methods>; }}\n")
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
