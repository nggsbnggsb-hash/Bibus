"""Dopo `cargo tauri android init`: aggiunge notifica multimediale + isola HyperOS al progetto generato."""
import pathlib, re, sys

here = pathlib.Path(__file__).resolve().parent
gen = pathlib.Path("src-tauri/gen/android/app/src/main")
mains = list(gen.rglob("MainActivity.kt"))
if not mains:
    sys.exit("MainActivity.kt non trovato: android init e' andato a buon fine?")
main = mains[0]
pkg = re.search(r"^package\s+(\S+)", main.read_text(), re.M).group(1)
print("package:", pkg, "->", main.parent)

for name in ("GabifyMedia", "GabifyMediaService", "HyperIsland"):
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
if "GabifyMediaService" not in x:
    svc = (f'        <service android:name="{pkg}.GabifyMediaService" android:exported="false" '
           'android:foregroundServiceType="mediaPlayback" />\n')
    x = x.replace("</application>", svc + "    </application>", 1)
mf.write_text(x)
assert "GabifyMediaService" in x and "FOREGROUND_SERVICE_MEDIA_PLAYBACK" in x
print("manifest ok")
