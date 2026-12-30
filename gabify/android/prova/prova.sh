#!/bin/bash
adb shell settings put global hide_error_dialogs 1
# Gira dentro l'emulatore di GitHub Actions (vedi .github/workflows/prova.yml)
P=com.gabibbus.bibus; O=esito; mkdir -p $O
adb install -r "$1" || exit 1
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
D=/sdcard/Android/data/$P/files/Music
adb logcat -c
foto() { adb exec-out screencap -p > $O/$1.png; echo "FOTO:$1:$(convert $O/$1.png -resize 300x -quality 45 jpg:- | base64 -w0)"; }
stato() { adb shell dumpsys media_session | grep -A25 "$P" | grep -E "state=|metadata|active=|queueTitle" | head -8; }
# primo avvio: crea le cartelle, poi arrivano i brani
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 9; sleep 6; foto 1-avvio
adb shell mkdir -p $D; for f in brani/*; do adb push "$f" $D/ >/dev/null; done; adb shell ls $D
echo "== catalogo con interfaccia chiusa (come da auto)"; adb shell am force-stop $P; sleep 1
adb shell am broadcast -n $P/.Prova --es cerca "Daft Punk" >/dev/null
for i in $(seq 110); do sleep 2; adb logcat -d -s PROVA:I | grep -q FINE && break; done
adb logcat -d -s PROVA | tee $O/prova.txt; stato; adb shell dumpsys activity services $P | grep -E "isForeground|foregroundServiceType" | head
echo "== qualita"; adb pull /sdcard/Android/data/$P/files/q q >/dev/null; python3 android/prova/confronto.py q
adb shell cmd statusbar expand-notifications; sleep 2; foto 2-notifica; adb shell cmd statusbar collapse
echo "== interfaccia mentre suona"; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 9; sleep 5
stato
tocca() { adb shell input tap $(($1*1080/300)) $(($2*2400/667)); }   # coordinate sulle foto larghe 300
foto 4-app; tocca 110 565; sleep 3; foto 5-grande
adb shell input keyevent 4; sleep 2; foto 6-dopo-indietro
tocca 127 640; sleep 2; tocca 119 132; sleep 2; foto 6b-sync
echo "== scanner QR"
testo() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; local b=$(adb shell cat /sdcard/u.xml | tr '>' '\n' | grep -iE "text=\"($1)\"" | grep -oE '\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]' | tail -1 | tr -c '0-9' ' '); set -- $b; [ -n "$4" ] && adb shell input tap $((($1+$3)/2)) $((($2+$4)/2)) && echo "toccato $b" || echo "NON TROVATO"; }
camera() { adb shell dumpsys media.camera | grep -iE "Camera ID:.*open|Client Package Name|Device .* is (open|closed)|Client package|Current client" | sort -u | head -4; }
tocca 168 222; sleep 4; foto 6s1-permesso; testo "While using the app"; sleep 1; adb shell dumpsys window | grep -m1 mCurrentFocus; if adb shell dumpsys window | grep mCurrentFocus | grep -qi permission; then adb shell input keyevent 61; adb shell input keyevent 66; fi; sleep 6; foto 6s2-scanner; echo "camera aperta: $(camera)"
[ -n "$(adb shell dumpsys window | grep mCurrentFocus | grep $P)" ] && adb shell input keyevent 4; sleep 3; foto 6s3-indietro; echo "camera dopo: $(camera)"; adb shell dumpsys package $P | grep "CAMERA: granted"
tocca 75 222; sleep 2; foto 6c-codice; sleep 5; foto 6d-codice; adb logcat -d | grep -iE "Console|chromium" | tail -5 | cut -c1-300; tocca 25 640; sleep 1
echo "== testi"; adb shell settings put global hide_error_dialogs 1; adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null; if adb shell dumpsys window | grep mCurrentFocus | grep -q "Not Responding"; then tocca 100 378; sleep 3; fi; acceso() { adb shell dumpsys window windows | grep -A25 "$P/" | grep -c "KEEP_SCREEN_ON"; }
tocca 110 566; sleep 3; foto 6t1-grande; tocca 274 40; sleep 4; foto 6t2-testo; sleep 1; foto 6t3-testo; echo "schermo tenuto acceso: $(acceso)"
adb shell dumpsys gfxinfo $P reset >/dev/null; sleep 8; adb shell dumpsys gfxinfo $P | grep -E "Total frames|Janky frames:|50th|90th" | head -4
tocca 90 330; sleep 2; foto 6t4-tocco-riga; stato | head -1
adb shell input keyevent 4; sleep 2; foto 6t5-indietro; echo "dopo: $(acceso)"; adb shell input keyevent 4; sleep 2; foto 6t6-mini
adb shell cat /proc/net/tcp /proc/net/tcp6 | grep -i ":BACF" | head -2 | sed "s/^/ascolto sync: /"
echo "== pausa e ripresa da tasto multimediale"; adb shell cmd media_session dispatch pause; sleep 1; stato | head -2; adb shell cmd media_session dispatch play; sleep 2; stato | head -2
echo "== schermo spento"; adb shell input keyevent 26; sleep 14; stato | head -2; adb shell input keyevent 26; adb shell wm dismiss-keyguard; sleep 1
adb shell cmd statusbar expand-notifications; sleep 2; foto 7-notifica-dopo; adb shell cmd statusbar collapse; echo "== indietro e chiusura"; adb shell input keyevent 3; sleep 4; stato | head -2
echo "== chiusa di colpo e riaperta"; adb shell am force-stop $P; sleep 2; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 14; foto 8a-riaperta; stato | head -2; adb shell run-as $P cat files/coda.json 2>/dev/null | grep -oE '"index":[0-9]+|"position":[0-9]+' | tr '\n' ' '; echo
tocca 236 580; sleep 6; foto 8b-ripresa; echo "dopo play:"; stato | head -2
echo "== aggiornamento"; mkdir -p finto; cp prova.apk finto/Bibus-android.apk
echo "{\"tag_name\":\"v99.0.0\",\"assets\":[{\"name\":\"Bibus-android.apk\",\"size\":$(stat -c%s prova.apk),\"digest\":\"sha256:$(sha256sum prova.apk | cut -d' ' -f1)\",\"browser_download_url\":\"http://10.0.2.2:8099/Bibus-android.apk\"}]}" > finto/latest.json
python3 -m http.server 8099 --directory finto </dev/null >/dev/null 2>&1 & FINTO=$!; trap "kill $FINTO" EXIT
quando() { adb shell dumpsys package $P | grep -m1 lastUpdateTime; }
quando; adb shell appops set $P REQUEST_INSTALL_PACKAGES deny; tocca 271 640; sleep 3; foto Aa-versione
tocca 105 93; sleep 9; foto Ab-permesso; adb shell dumpsys window | grep -m1 mCurrentFocus
adb shell appops set $P REQUEST_INSTALL_PACKAGES allow; adb shell input keyevent 4; sleep 3; foto Ac-pronta
tocca 35 142; sleep 6; foto Ad-sistema; adb shell dumpsys window | grep -m1 mCurrentFocus
testo "Update|Install|Aggiorna|Installa"; sleep 20; foto Ae-fatto; quando
adb shell am force-stop $P; adb shell input keyevent 3; sleep 1; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 14
echo "== playlist condivisa"; tocca 179 640; sleep 2; foto 9a-playlist; tocca 60 165; sleep 2; foto 9b-entra
tocca 110 280; sleep 2; C=$(printf '%012d' "${GITHUB_RUN_ID:-0}"); for k in 0 4 8; do adb shell input text "${C:$k:4}"; sleep 3; done; foto 9c-codice; adb shell input keyevent 66; sleep 5; foto 9d-cerco; sleep 30; foto 9e-entrato
tocca 106 132; sleep 3; foto 9f-aggiorno; sleep 25; foto 9g-aggiornata
echo "== selezione ed eliminazione"; adb shell am force-stop $P; sleep 1; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 16; tocca 25 640; sleep 2; foto B1-libreria; echo "prima: $(adb shell ls $D | tr '\n' ' ')"
scorri() { adb shell input swipe $(($1*36/10)) $(($2*36/10)) $(($3*36/10)) $(($4*36/10)) ${5:-900}; }
scorri 250 248 25 248 300; sleep 2; foto B1b-raccolte; tocca 225 248; sleep 2; foto B1c-scaricati
scorri 110 359 110 359; sleep 2; foto B2-premuto; tocca 110 520; sleep 2; foto B3-due
tocca 128 166; sleep 1; foto B4-conferma; tocca 128 166; sleep 3; foto B5-eliminati; echo "dopo: $(adb shell ls $D | tr '\n' ' ')"; stato | head -1
echo "== widget"; adb shell am force-stop $P; sleep 1; adb shell am broadcast -n $P/.Prova --es prepara si >/dev/null; sleep 4; adb logcat -d -s PROVA | grep preparato; adb shell am force-stop $P
adb shell appwidget grantbind --package $P --user 0; adb shell am start -n $P/.ProvaHost >/dev/null; sleep 14; foto C1-widget; adb logcat -d -s PROVA | grep collegato
tocca 198 178; sleep 5; foto C2-suona; stato | head -2; tocca 198 178; sleep 3; stato | head -1; foto C2b-pausa
for k in 3-playlist 4-ultimi 5-piu 6-artisti; do tocca 258 113; sleep 4; foto C$k; done
tocca 62 161; sleep 18; foto C7-profilo; scorri 150 480 150 150 1200; sleep 5; foto C7b-album; tocca 75 215; sleep 10; foto C7c-aperto; adb shell input keyevent 4; sleep 2; foto C7d-indietro
adb shell am start -n $P/.ProvaHost >/dev/null; sleep 5; tocca 258 113; sleep 3; tocca 71 291; sleep 9; foto C8-disco; stato | head -3; adb shell dumpsys activity services $P | grep isForeground | head -2
echo "== novita' 13"; adb shell am force-stop $P; sleep 1; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 14; foto D1-libreria; scorri 150 480 150 260 1200; sleep 2; foto D2-raccolte
tocca 271 640; sleep 3; tocca 67 270; sleep 4; foto D3-wrapped; adb shell input keyevent 4; sleep 2; scorri 150 480 150 280 1500; sleep 2; foto D4-backup; tocca 62 379; sleep 3; foto D5-salvato; adb shell ls -la /sdcard/Download
echo "== mascotte"; adb shell am force-stop $P; sleep 1; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 14; tocca 262 56; sleep 3; foto E1-cherubino; tocca 60 620; sleep 2
tocca 271 640; sleep 3; for k in 1 2 3 4 5 6; do scorri 150 480 150 260 900; sleep 1; testo "Mercury|Mercurio" | tee $O/trovato; grep -q toccato $O/trovato && break; done; sleep 4; foto E2-mercurio; sleep 1; foto E3-mercurio; adb logcat -d | grep -iE "Console" | tail -3 | cut -c1-240
adb logcat -d > $O/tutto.txt; echo "== copertine"; grep -iE "BibusArt|BitmapLoad|Failed to load bitmap|NotificationProvider|decodeStream" $O/tutto.txt | head; echo "== errori"; grep -vE "D AndroidRuntime|I AndroidRuntime" $O/tutto.txt | grep -E "FATAL|AndroidRuntime|panicked|F DEBUG|F libc|Fatal signal|ExoPlayerImplInternal|AudioTrack.*(rror|fail)|am_kill|Killing.*bibus|Bibus   :|UnsatisfiedLink|ANR in $P" | cut -c1-260 | head -60
adb shell pidof $P >/dev/null && echo "processo vivo" || echo "PROCESSO MORTO"
