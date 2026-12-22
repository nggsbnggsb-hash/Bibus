#!/bin/bash
# Gira in un orologio virtuale (vedi .github/workflows/orologio.yml): il telefono e' finto, le schermate finiscono nel registro.
P=com.gabibbus.bibus; O=esito-orologio; mkdir -p $O
adb install -r "$1" || exit 1
foto() { adb exec-out screencap -p > $O/$1.png; echo "FOTO:$1:$(convert $O/$1.png -resize 300x -quality 60 jpg:- | base64 -w0)"; }
avvia() { adb shell am force-stop $P; adb shell am start -n $P/.MainActivity "$@" >/dev/null; sleep 7; }
echo "== schermo $(adb shell wm size) $(adb shell wm density)"; adb logcat -c
adb shell settings put system screen_off_timeout 600000; adb shell input keyevent 224; sleep 2
for i in $(seq 40); do adb shell dumpsys window | grep -E "mCurrentFocus" | grep -qE "launcher|Launcher|sysui|home|wearable" && break; sleep 5; done; sleep 30
avvia; for i in $(seq 20); do adb shell dumpsys window | grep mCurrentFocus | grep -q $P && break; sleep 3; done; sleep 5; foto 1-lettore
adb shell input rotaryencoder scroll --axis SCROLL,4 || adb shell input rotaryencoder scroll 4; sleep 1; foto 2-volume; sleep 3
adb shell input tap 340 235; sleep 2; foto 3-avanti
adb shell input tap 227 235; sleep 1; adb shell input tap 170 385; sleep 1; foto 4-pausa-cuore
adb shell input swipe 380 200 60 200 200; sleep 3; foto 5-coda
adb shell input swipe 380 200 60 200 200; sleep 2; foto 6-raccolta
adb shell input tap 227 200; sleep 2; foto 7-brani; adb shell input swipe 227 330 227 130 300; sleep 2; foto 8-brani-giu
adb shell input tap 227 230; sleep 2; foto 9-scelto
echo "== a riposo"; adb shell input keyevent 223; sleep 4; foto a-riposo; adb shell input keyevent 224; sleep 2
echo "== senza telefono"; avvia --es stato vero; sleep 3; foto b-senza
echo "== comandi"; adb logcat -d -s PROVA | grep -o '{.*' ; echo "== errori"; adb logcat -d | grep -E "FATAL|AndroidRuntime: |ANR in $P" | grep -v " [DI] " | head -30 | cut -c1-240
adb shell pidof $P >/dev/null && echo "processo vivo" || echo "PROCESSO MORTO"
