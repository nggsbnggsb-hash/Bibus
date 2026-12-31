#!/bin/bash
# Prova veloce delle mascotte: avvio, apertura, scelta in Personalizza. Parte con [mascotte] nel messaggio del commit.
P=com.gabibbus.bibus; O=esito; mkdir -p $O
vivo() { timeout 10 adb shell pidof $P >/dev/null && echo "vivo: $1" || { echo "MORTO: $1"; exit 1; }; }
foto() { timeout 20 adb exec-out screencap -p > $O/$1.png; echo "FOTO:$1:$(convert $O/$1.png -resize 300x -quality 45 jpg:- | base64 -w0)"; }
tocca() { timeout 10 adb shell input tap $(($1*1080/300)) $(($2*2400/667)); }
adb shell settings put global hide_error_dialogs 1; adb install -r "$1" || exit 1; adb shell pm grant $P android.permission.POST_NOTIFICATIONS; adb logcat -c
timeout 20 adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 25; foto E0-avvio; sleep 30; vivo avvio
tocca 262 56; sleep 3; foto E1-cherubino; sleep 8; foto E1b; vivo cherubino; adb shell dumpsys gfxinfo $P | grep -E "Total frames|Janky frames:|50th|90th" | head -4
tocca 60 620; sleep 2; tocca 271 640; sleep 4
for k in Mercury Skull "Black cat" Drop; do
  for n in 1 2 3 4 5 6; do adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; B=$(adb shell cat /sdcard/u.xml | tr '>' '\n' | grep "text=\"$k\"" | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tail -1 | tr -c '0-9' ' '); set -- $B
    if [ -n "$4" ] && [ "$4" -lt 1900 ]; then break; fi; adb shell input swipe 540 1700 540 1000 900; sleep 1; done
  [ -n "$4" ] && adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)) || echo "NON TROVATO $k"
  sleep 4; foto "E2-${k// /-}"; sleep 6; vivo "$k"; timeout 10 adb shell input keyevent 4; sleep 2
done
adb logcat -d | grep -iE "Console|FATAL|chromium.*(ERROR|crash)" | tail -8 | cut -c1-240; echo FINITO
