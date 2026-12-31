#!/bin/bash
# incrocio.sh APK MASCOTTE INTRO VETRO: animazioni accese, app avviata con quelle impostazioni, mascotte aperta.
P=com.gabibbus.bibus; mkdir -p esito
foto() { timeout 25 adb exec-out screencap -p > esito/$1.png; echo "FOTO:$1:$(convert esito/$1.png -resize 300x -quality 45 jpg:- 2>/dev/null | base64 -w0)"; }
vivo() { timeout 10 adb shell pidof $P >/dev/null && echo "VIVO $1" || { echo "MORTO $1"; exit 1; }; }
adb install -r "$1" || exit 1; adb shell pm grant $P android.permission.POST_NOTIFICATIONS; adb shell settings put global hide_error_dialogs 1
echo "{\"ui\":{\"lang\":\"en\",\"intro\":\"$3\",\"glass\":${4:-true},\"buddy\":{\"on\":true,\"name\":\"Bibo\",\"vibe\":false,\"look\":\"$2\"}}}" > s.json; adb push s.json /data/local/tmp/s.json >/dev/null; adb shell chmod 644 /data/local/tmp/s.json
adb root >/dev/null; sleep 3; adb wait-for-device; D=/data/data/$P; U=$(adb shell stat -c %u $D); adb shell "cp /data/local/tmp/s.json $D/settings.json; chown $U:$U $D/settings.json; restorecon $D/settings.json"
adb logcat -c
( for i in $(seq 60); do E=$(pgrep -f qemu-system | head -1); [ -n "$E" ] || { echo "EMU sparito $(date +%T)"; sudo dmesg | tail -4; break; }; echo "EMU $(date +%T) $(ps -o rss=,pcpu=,nlwp= -p $E) libera $(free -m | awk '/Mem/{print $7}')"; sleep 2; done ) &
date +"avvio %T"; timeout 20 adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 20; foto a-avvio; echo "scritto: $(adb shell cat $D/settings.json | head -c 60)"; adb shell "ls $D"; sleep 20; vivo avvio
adb shell dumpsys gfxinfo $P reset | grep -E "Total frames|50th|90th"; timeout 10 adb shell input tap 943 201; sleep 4; foto b-aperta; sleep 6; foto c-dopo; vivo aperta
adb shell dumpsys gfxinfo $P | grep -E "Total frames|50th|90th"; adb logcat -d | grep -iE "Console|chromium" | tail -6 | cut -c1-240; adb shell "grep -o 'look[^,}]*' $D/settings.json" | head -1; echo FINITO
