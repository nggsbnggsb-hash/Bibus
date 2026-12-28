#!/bin/bash
export LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 NO_AT_BRIDGE=1
C=~/.config/com.gabibbus.bibus; mkdir -p $C esito
misura() { local t=0 r=""; for p in $(pgrep -f "Bibus-linux|WebKit"); do n=$(cat /proc/$p/comm 2>/dev/null); k=$(sudo awk '/^Pss:/{print $2}' /proc/$p/smaps_rollup 2>/dev/null); [ -z "$k" ] && continue; [[ "$n" =~ xvfb|bash|dbus|timeout|sudo ]] && continue; t=$((t + k)); r="$r $n=$((k / 1024))"; done; echo "RAM linux | $1 | $((t / 1024)) MB |$r"; }
pactl load-module module-null-sink >/dev/null 2>&1
for tema in viola; do
  python3 -c "import json;d=json.load(open('gabify/tools/ram/$tema.json'));d['folders']=['$PWD/brani'];json.dump(d,open('$C/settings.json','w'))"
  ./Bibus-linux >app.log 2>&1 & sleep 30; import -window root esito/linux-$tema-1.png; misura "$tema aperta"
  xdotool mousemove 500 180 click 1; sleep 30; import -window root esito/linux-$tema-2.png; misura "$tema suona"
  [ $tema = viola ] && { for m in 5 10 15 20 25 30 35; do sleep 300; misura "$tema suona da $m minuti"; done; }
  pkill -f Bibus-linux; sleep 4
done
