#!/bin/bash
# Prova il Sync tra due "macchine" (spazi di rete separati) sulla stessa rete. Uso, da root: reti.sh <binario dei test> [firewall su: mostra scrivi]
T=$1; shift; D=$(mktemp -d); A=bm$$; B=bs$$
ip() { command ip "$@"; }
nsenter() { command nsenter "$@"; }
unshare -n sleep 90 & PA=$!; unshare -n sleep 90 & PB=$!; sleep .3
trap 'kill $PA $PB 2>/dev/null' EXIT
nsenter -t $PA -n ip link add eth0 type veth peer name eth0 netns $PB || exit 1
nsenter -t $PA -n sh -c "ip addr add 192.168.50.10/24 dev eth0; ip link set lo up; ip link set eth0 up"
nsenter -t $PB -n sh -c "ip addr add 192.168.50.77/24 dev eth0; ip link set lo up; ip link set eth0 up"
muro() { nsenter -t $1 -n iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT; nsenter -t $1 -n iptables -A INPUT -i eth0 -j DROP; }
for f in "$@"; do [ $f = mostra ] && muro $PA; [ $f = scrivi ] && muro $PB; done
sleep 1
export BIBUS_CODICE=$D/codice
BIBUS_RUOLO=mostra nsenter -t $PA -n "$T" --ignored --nocapture due_macchine > $D/a & 
BIBUS_RUOLO=scrivi nsenter -t $PB -n "$T" --ignored --nocapture due_macchine > $D/b; sleep .5
grep -hE "mostra:|scrivi:" $D/a $D/b
