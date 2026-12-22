#!/bin/bash
# Sync vero tra l'app in un emulatore Android 17 e il programma del PC (il runner): permesso di rete compreso.
P=com.gabibbus.bibus; O=esito; mkdir -p $O
echo "== Android $(adb shell getprop ro.build.version.release) API $(adb shell getprop ro.build.version.sdk) schermo $(adb shell wm size)"
# il sistema appena nato a volte riparte da capo: si aspetta che stia in piedi per un po'
fermo=0; for i in $(seq 40); do
  a=$(adb shell pidof system_server 2>/dev/null | tr -d '\r'); sleep 5; b=$(adb shell pidof system_server 2>/dev/null | tr -d '\r')
  if [ -n "$a" ] && [ "$a" = "$b" ] && adb shell pm path android 2>/dev/null | grep -q package: && [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; then fermo=$((fermo + 1)); else fermo=0; echo "sistema non pronto ($a/$b)"; fi
  [ $fermo -ge 6 ] && break
  [ $i = 6 ] && adb logcat -d -b crash 2>/dev/null | grep -E "Cmdline|signal|Abort|#0[0-9]|FATAL|Exception" | head -25 | cut -c1-200
done
for i in 1 2 3 4 5; do adb install -r --no-incremental "$1" && ok=1 && break; sleep 15; done
[ "$ok" = 1 ] || { adb logcat -d -b crash | tail -30; exit 1; }
adb shell input keyevent 82; adb shell wm dismiss-keyguard; adb shell settings put system screen_off_timeout 1800000
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
foto() { adb exec-out screencap -p > $O/s$1.png; echo "FOTO:s$1:$(convert $O/s$1.png -resize 300x -quality 45 jpg:- | base64 -w0)"; }
tocca() { adb shell input tap $(($1*1080/300)) $(($2*2400/667)); }
permesso() { adb shell dumpsys package $P | grep "ACCESS_LOCAL_NETWORK: granted" | head -1; }
export BIBUS_CODICE=$PWD/codice BIBUS_RUOLO=mostra BIBUS_IP=10.0.2.2
"$2" --ignored --nocapture due_macchine > $O/pc.txt 2>&1 & PC=$!
adb logcat -c; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 25; foto 1; permesso
tocca 127 640; sleep 3; tocca 119 132; sleep 3; foto 2
echo "codice $(cat codice)"; tocca 80 211; sleep 2; adb shell input text "$(cat codice)"; sleep 1; adb shell input keyevent 66; sleep 5; foto 3
adb shell uiautomator dump /sdcard/u.xml >/dev/null; adb pull /sdcard/u.xml $O/ >/dev/null
read X Y < <(grep -oE 'permission_allow_button"[^>]*bounds="[^"]+"' $O/u.xml | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tr '[],' '   ' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
echo "domanda di sistema: ${X:-assente} $Y"; [ -n "$X" ] && adb shell input tap $X $Y
sleep 12; foto 4; permesso; sleep 3; foto 5
echo "== esito PC"; cat $O/pc.txt | grep -E "mostra|panick"; kill $PC 2>/dev/null
adb logcat -d | grep -E "FATAL|F DEBUG|AndroidRuntime: |Bibus   :" | head
