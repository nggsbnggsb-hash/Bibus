#!/bin/bash
# 100 brani da 3 minuti con copertina 1200x1200, tutte diverse
mkdir -p "$1"; for i in $(seq 100); do
  ffmpeg -v error -f lavfi -i "testsrc2=s=1200x1200,hue=h=$((i * 3)),noise=alls=12:all_seed=$i" -frames:v 1 -q:v 4 -y c.jpg
  ffmpeg -v error -f lavfi -i "anoisesrc=a=0.1:seed=$i" -i c.jpg -map 0 -map 1 -t 180 -ac 2 -c:a libmp3lame -b:a 128k -c:v copy -disposition:v attached_pic -metadata title="Brano $i" -metadata artist="Artista $((i % 20))" -y "$1/$i.mp3"
done; ls "$1" | wc -l; du -sh "$1"
