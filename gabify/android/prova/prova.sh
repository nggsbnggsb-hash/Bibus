#!/bin/bash
# Gira dentro l'emulatore di GitHub Actions (vedi .github/workflows/prova.yml)
P=com.gabibbus.bibus; O=esito; mkdir -p $O
adb install -r "$1" || exit 1
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
D=/sdcard/Android/data/$P/files/Music
adb logcat -c
foto() { adb exec-out screencap -p > $O/$1.png; echo "FOTO:$1:$(convert $O/$1.png -resize 300x -quality 45 jpg:- | base64 -w0)"; }
stato() { adb shell dumpsys media_session | grep -A25 "$P" | grep -E "state=|metadata|active=|queueTitle" | head -8; }
# primo avvio: crea le cartelle, poi arrivano i brani
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 9; foto 1-avvio
adb shell mkdir -p $D; for f in brani/*; do adb push "$f" $D/ >/dev/null; done; adb shell ls $D
echo "== catalogo con interfaccia chiusa (come da auto)"; adb shell am force-stop $P; sleep 1
adb shell am broadcast -n $P/.Prova --es cerca "Daft Punk" >/dev/null
for i in $(seq 40); do sleep 2; adb logcat -d -s PROVA:I | grep -q FINE && break; done
adb logcat -d -s PROVA | tee $O/prova.txt; stato; adb shell dumpsys activity services $P | grep -E "isForeground|foregroundServiceType" | head
adb shell cmd statusbar expand-notifications; sleep 2; foto 2-notifica; adb shell cmd statusbar collapse
echo "== interfaccia mentre suona"; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 9; foto 3-app-mentre-suona
adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb pull /sdcard/u.xml $O/ >/dev/null; grep -oE 'text="[^"]+"' $O/u.xml | head -20 | tr '\n' ' '; echo
tocca() { python3 - "$1" <<'PY'
import re,sys,subprocess
x=open('esito/u.xml').read()
for m in re.finditer(r'<node [^>]*>',x):
    n=m.group(0)
    if re.search(r'(text|content-desc)="[^"]*'+re.escape(sys.argv[1]),n):
        a,b,c,d=map(int,re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',n).groups())
        subprocess.run(['adb','shell','input','tap',str((a+c)//2),str((b+d)//2)]); print('tocco',sys.argv[1]); break
else: print('non trovato',sys.argv[1])
PY
}
tocca "Brano 2"; sleep 5; foto 4-brano-toccato; stato
echo "== pausa e ripresa da tasto multimediale"; adb shell cmd media_session dispatch pause; sleep 1; stato | head -2; adb shell cmd media_session dispatch play; sleep 2; stato | head -2
echo "== schermo spento"; adb shell input keyevent 26; sleep 14; stato | head -2; adb shell input keyevent 26; adb shell wm dismiss-keyguard; sleep 1
echo "== indietro e chiusura"; adb shell input keyevent 3; sleep 4; stato | head -2
adb logcat -d > $O/tutto.txt; echo "== errori"; grep -vE "D AndroidRuntime|I AndroidRuntime" $O/tutto.txt | grep -E "FATAL|AndroidRuntime|panicked|F DEBUG|F libc|Fatal signal|ExoPlayerImplInternal|AudioTrack.*(rror|fail)|am_kill|Killing.*bibus|ForegroundServ|Bibus   :|UnsatisfiedLink|ANR in $P" | cut -c1-260 | head -60
adb shell pidof $P >/dev/null && echo "processo vivo" || echo "PROCESSO MORTO"
