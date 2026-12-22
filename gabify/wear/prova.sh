#!/bin/bash
# Gira in un orologio virtuale (vedi .github/workflows/orologio.yml): il telefono e' finto, le schermate finiscono nel registro.
P=com.gabibbus.bibus; O=esito-orologio; mkdir -p $O
adb install -r "$1" || exit 1
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
foto() { adb exec-out screencap -p > $O/$1.png; echo "FOTO:$1:$(convert $O/$1.png -resize 300x -quality 60 jpg:- | base64 -w0)"; }
avvia() { adb shell am force-stop $P; adb shell am start -n $P/.MainActivity "$@" >/dev/null; sleep 7; }
t() { adb shell input tap $1 $2; sleep ${3:-1}; }
sinistra() { adb shell input swipe 380 200 60 200 200; sleep 2; }
su() { adb shell input swipe 227 330 227 ${1:-130} 300; sleep 2; }
stato() { adb shell dumpsys media_session | grep -A14 "$P" | grep -oE "state=PlaybackState \{state=[A-Z_]*\(?[0-9]*\)?, position=[0-9]+" | head -1 | sed "s/^/$1: /"; }
adb shell settings put system screen_off_timeout 600000; adb shell input keyevent 224
for i in $(seq 40); do adb shell dumpsys window | grep -E "mCurrentFocus" | grep -qE "launcher|Launcher|sysui|home|wearable" && break; sleep 5; done; sleep 30; adb logcat -c
avvia; for i in $(seq 20); do adb shell dumpsys window | grep mCurrentFocus | grep -q $P && break; sleep 3; done; sleep 5; foto 1-lettore
adb shell input rotaryencoder scroll --axis SCROLL,4; sleep 1; foto 2-volume; sleep 3
sinistra; sinistra; foto 3-raccolta
su 250; su 200; foto 4-raccolta-giu; t 227 305 3; foto 5-elenco
echo "== scarica un brano, poi tutti"; su 230; foto 6-elenco-giu; t 380 292 2; foto 7-arriva; sleep 7; foto 8-arrivato
adb shell input swipe 227 130 227 400 200; adb shell input swipe 227 130 227 400 200; sleep 2; t 325 290 3; foto 8b-tutti; sleep 45; foto 8c-tutti-arrivati
adb shell input keyevent 4; sleep 2; foto 8d-raccolta
echo "== passa all'orologio"; adb shell input swipe 60 200 380 200 200; sleep 1; adb shell input swipe 60 200 380 200 200; sleep 2; foto 9-lettore; t 227 28 4; foto a-qui; stato qui; sleep 4; stato "qui, dopo"
t 340 235 5; foto b-avanti; stato avanti
adb shell input keyevent 223; sleep 6; stato "schermo spento"; foto c-riposo; adb shell input keyevent 224; sleep 2
adb shell input keyevent 3; sleep 4; stato "app chiusa"; adb shell am start -n $P/.MainActivity >/dev/null; sleep 4
echo "== torna al telefono"; t 227 28 3; foto d-telefono; stato "telefono"
sinistra; sinistra; foto e-raccolta; t 227 300 3; foto f-cerca; adb shell input keyevent 4; sleep 1
echo "== senza telefono"; avvia --es stato vero; sleep 3; foto g-senza; t 227 375 3; foto h-solo; sinistra; sinistra; foto i-raccolta-solo; t 227 385 3; foto l-scaricati; su 200; t 160 227 5; foto m-suona; stato "senza telefono"
echo "== comandi"; adb logcat -d -s PROVA | grep -o '{.*' | cut -c1-200; echo "== errori"; adb logcat -d | grep -E "FATAL|AndroidRuntime: |ANR in $P| Bibus  *:|AndroidRuntime:.*at " | grep -v " [DI] " | head -30 | cut -c1-240
adb shell run-as $P ls files/brani 2>/dev/null | head; adb shell pidof $P >/dev/null && echo "processo vivo" || echo "PROCESSO MORTO"
