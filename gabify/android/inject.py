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
