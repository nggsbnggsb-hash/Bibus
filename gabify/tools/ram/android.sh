#!/bin/bash
P=com.gabibbus.bibus; D=/sdcard/Android/data/$P/files/Music; mkdir -p esito
foto() { adb exec-out screencap -p > esito/android-$1.png; }
apri() { adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; }
suona() { adb shell dumpsys media_session | grep -A25 $P | grep -m1 -oE "state=[A-Z]+\([0-9]\)|state=[0-9]+"; }
misura() { echo "stato: $(suona)"; local m=$(adb shell dumpsys meminfo $P); local a=$(echo "$m" | grep -oE "TOTAL PSS: +[0-9]+" | grep -oE "[0-9]+"); local w=$(adb shell dumpsys meminfo | grep -E "sandboxed_process" | head -1 | tr -d ',' | grep -oE "[0-9]+K" | head -1 | tr -d K); adb shell dumpsys meminfo | grep -iE "webview|bibus" | head -4; echo "RAM android | $1 | $(( (a + ${w:-0}) / 1024 )) MB | app=$((a / 1024)) pagina=$(( ${w:-0} / 1024 ))"; echo "$m" | grep -E "Java Heap:|Native Heap:|Code:|Graphics:|Private Other:|System:" | tr -s ' ' | tr '\n' ';'; echo; }
adb root; sleep 5; adb shell settings put global hide_error_dialogs 1; adb install -r "$1" || exit 1; adb shell pm grant $P android.permission.POST_NOTIFICATIONS
apri; sleep 20; adb shell mkdir -p $D; adb push brani/. $D/ >/dev/null; adb shell ls $D | wc -l; adb shell am force-stop $P
S=$(adb shell find /data/data/$P -name settings.json | head -1); echo "impostazioni: $S"
for tema in viola angel; do
  adb shell am force-stop $P; sleep 1; [ -z "$S" ] && S=/data/data/$P/settings.json
  U=$(adb shell stat -c %u /data/data/$P); python3 -c "import json;d=json.load(open('tools/ram/$tema.json'));d['folders']=['/storage/emulated/0/Android/data/$P/files/Music'];json.dump(d,open('s.json','w'))"
  adb push s.json $S >/dev/null; adb shell chown $U:$U $S; adb shell restorecon $S
  apri; sleep 30; foto $tema-1; misura "$tema aperta"
  adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null; for k in 1 2 3; do adb shell input tap 420 890; sleep 10; adb shell dumpsys media_session | grep -A25 $P | grep -q 'state=PLAYING' && break; done; sleep 25; foto $tema-2; misura "$tema suona"
  adb shell dumpsys media_session | grep -A25 $P | grep -m1 "state="
  if [ $tema = viola ]; then sleep 270; misura "viola suona da 5 minuti"; adb shell input keyevent 3; sleep 60; misura "viola in background, suona"; adb shell input keyevent 26; sleep 60; misura "viola schermo spento, suona"; adb shell dumpsys media_session | grep -A25 $P | grep -m1 "state="; adb shell input keyevent 26; adb shell wm dismiss-keyguard; fi
done
