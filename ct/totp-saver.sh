#!/usr/bin/env bash
# TOTP Saver - Proxmox VE installer. Run it on the Proxmox host, as root:
#
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/TukaLeHibou/totp-saver/main/ct/totp-saver.sh)"
#
# Creates an unprivileged Debian 13 LXC (1 vCPU, 512 MB RAM, 2 GB disk by default), installs the
# release binary after checking its SHA-256, the hardened systemd service and the firewall
# (nothing goes out except Debian updates). Update an existing container:
#
#   bash totp-saver.sh update <CTID>
#
# Unattended install: set IP and PROXY_IP (and any of the others) as environment variables:
#   CTID CT_HOSTNAME CORES RAM SWAP DISK STORAGE TEMPLATE_STORAGE BRIDGE IP GW DNS VLAN
#   PROXY_IP ADMIN_IP PORT SSH_KEY VERSION TARBALL (local release archive, skips the download)
#
# Only this host downloads anything: the Debian template and the release archive from GitHub.
# The container never talks to GitHub.
set -euo pipefail

REPO="TukaLeHibou/totp-saver"
VERSION="${VERSION:-v1.0.1}"
APP="TOTP Saver"
BACKTITLE="Proxmox VE - $APP $VERSION"

GN=$'\e[1;92m'; YW=$'\e[33m'; RD=$'\e[01;31m'; BL=$'\e[36m'; DIM=$'\e[2m'; BOLD=$'\e[1m'; CL=$'\e[m'
CHECK="${GN}✔️ ${CL}"; CROSS="${RD}✖️ ${CL}"; WAIT="${YW}⏳${CL}"; WARN="${YW}⚠️ ${CL}"

WORK=$(mktemp -d)
LOG="$WORK/install.log"
trap 'rm -rf "$WORK"' EXIT

msg_info() { printf "  %s %s..." "$WAIT" "$1"; }
msg_ok()   { printf "\r\e[K  %s%s\n" "$CHECK" "$1"; }
msg_warn() { printf "  %s%s\n" "$WARN" "$1"; }
die()      { printf "\r\e[K  %s%s\n" "$CROSS" "$1" >&2; exit 1; }

# run "message" command...: shows ⏳ then ✔️, hides the output; on failure shows the end of the log.
run() {
  local text=$1; shift
  msg_info "$text"
  if "$@" >>"$LOG" 2>&1; then
    msg_ok "$text"
  else
    printf "\r\e[K  %s%s\n" "$CROSS" "$text" >&2
    echo "${DIM}--- last lines of the log ---${CL}" >&2
    tail -n 15 "$LOG" >&2
    exit 1
  fi
}

header() {
  [ -t 1 ] && clear
  cat <<'EOF'
  _____ ___ _____ ___   ___
 |_   _/ _ \_   _| _ \ / __| __ ___ _____ _ _
   | || (_) || | |  _/ \__ \/ _` \ V / -_) '_|
   |_| \___/ |_| |_|   |___/\__,_|\_/\___|_|

EOF
  echo "  ${DIM}Self-hosted TOTP vault, encrypted in your browser, never online.${CL}"
  echo
}

valid_ip()      { [[ $1 =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; }
valid_cidr()    { [[ $1 =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]]; }
valid_opt_ip()  { [ -z "$1" ] || valid_ip "$1"; }
valid_num()     { [[ $1 =~ ^[1-9][0-9]*$ ]]; }
valid_opt_num() { [ -z "$1" ] || valid_num "$1"; }
valid_port()    { valid_num "$1" && [ "$1" -le 65535 ]; }
valid_name()    { [[ $1 =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]]; }
valid_ctid()    { [[ $1 =~ ^[1-9][0-9]{2,8}$ ]] && ! pct status "$1" >/dev/null 2>&1; }
valid_bridge()  { [ -n "$1" ] && ip link show "$1" >/dev/null 2>&1; }
valid_any()     { true; }

abort() { clear 2>/dev/null || true; echo "  ${CROSS}Cancelled, nothing was created."; exit 0; }

# wt_ask VAR validator "title" "text" "default": input box, asked again until the value is valid.
wt_ask() {
  local var=$1 check=$2 title=$3 text=$4 val=${5:-}
  while :; do
    val=$(whiptail --backtitle "$BACKTITLE" --title "$title" --inputbox "$text" 12 72 "$val" 3>&1 1>&2 2>&3) || abort
    if $check "$val"; then printf -v "$var" '%s' "$val"; return; fi
    whiptail --backtitle "$BACKTITLE" --title "$title" --msgbox "Invalid value: ${val:-(empty)}" 8 60
  done
}

# pick_storage VAR content "text": radio list of the active storages holding that content.
pick_storage() {
  local var=$1 content=$2 text=$3 items=() state=ON name type avail val
  [ -n "${!var:-}" ] && return
  while read -r name type _ _ _ avail _; do
    items+=("$name" "$type - $((avail / 1024 / 1024)) GB free" "$state"); state=OFF
  done < <(pvesm status -content "$content" 2>/dev/null | awk 'NR>1 && $3=="active"')
  [ ${#items[@]} -gt 0 ] || die "No active storage can hold $content."
  if [ ${#items[@]} -eq 3 ] || [ "$INTERACTIVE" = 0 ]; then printf -v "$var" '%s' "${items[0]}"; return; fi
  val=$(whiptail --backtitle "$BACKTITLE" --title "Storage" --radiolist "$text" 16 72 6 "${items[@]}" 3>&1 1>&2 2>&3) || abort
  printf -v "$var" '%s' "$val"
}

[ "$(id -u)" = 0 ] || die "Run as root on the Proxmox host."
command -v pct >/dev/null || die "pct not found: this script runs on a Proxmox VE host."

# Downloads the release archive and checks it against SHA256SUMS (or takes TARBALL).
fetch_release() {
  local name="totp-saver-${VERSION}-linux-amd64.tar.gz" url="https://github.com/$REPO/releases/download/$VERSION"
  if [ -n "${TARBALL:-}" ]; then
    cp "$TARBALL" "$WORK/release.tar.gz"
    msg_warn "Local archive $TARBALL used, no checksum check against GitHub"
  else
    run "Downloading $APP $VERSION" curl -fsSL -o "$WORK/$name" "$url/$name"
    run "Downloading SHA256SUMS" curl -fsSL -o "$WORK/SHA256SUMS" "$url/SHA256SUMS"
    (cd "$WORK" && grep " $name\$" SHA256SUMS | sha256sum -c --quiet - >>"$LOG" 2>&1) || die "SHA-256 check failed for $name"
    msg_ok "SHA-256 checked ($(grep " $name\$" "$WORK/SHA256SUMS" | cut -c1-16)...)"
    mv "$WORK/$name" "$WORK/release.tar.gz"
  fi
  mkdir -p "$WORK/release"
  tar -xzf "$WORK/release.tar.gz" -C "$WORK/release" --no-same-owner
  for f in totp-saver totp-saver.service nftables.conf.in; do
    [ -f "$WORK/release/$f" ] || die "$f missing from the release archive"
  done
}

# ---------- update ----------

if [ "${1:-}" = "update" ]; then
  CTID=${2:-}
  header
  [ -n "$CTID" ] || die "Usage: totp-saver.sh update <CTID>"
  pct status "$CTID" >/dev/null 2>&1 || die "Container $CTID not found."
  pct exec "$CTID" -- test -x /usr/local/bin/totp-saver || die "Container $CTID has no $APP."
  fetch_release
  run "Copying the new version into container $CTID" bash -c "
    pct push $CTID '$WORK/release/totp-saver' /usr/local/bin/totp-saver.new --perms 0755 &&
    pct push $CTID '$WORK/release/totp-saver.service' /etc/systemd/system/totp-saver.service.new --perms 0644"
  run "Restarting $APP" pct exec "$CTID" -- bash -c '
    set -e
    PORT=$(sed -n "s/^Environment=TOTP_SAVER_BIND=.*:\([0-9]*\)$/\1/p" /etc/systemd/system/totp-saver.service)
    sed -i "s/^\(Environment=TOTP_SAVER_BIND=.*:\)[0-9]*$/\1${PORT:-8080}/" /etc/systemd/system/totp-saver.service.new
    mv /etc/systemd/system/totp-saver.service.new /etc/systemd/system/totp-saver.service
    mv /usr/local/bin/totp-saver.new /usr/local/bin/totp-saver
    systemctl daemon-reload
    systemctl restart totp-saver
    sleep 1
    systemctl is-active --quiet totp-saver'
  echo
  echo "  ${GN}Container $CTID runs $APP $VERSION.${CL}"
  exit 0
fi

# ---------- settings ----------

INTERACTIVE=0
if [ -t 0 ] && [ -t 1 ] && command -v whiptail >/dev/null && [ -z "${IP:-}" ]; then INTERACTIVE=1; fi

HOST_GW=$(ip route 2>/dev/null | awk '/^default/ {print $3; exit}')
HOST_DNS=$(awk '/^nameserver/ {print $2; exit}' /etc/resolv.conf)
ADMIN_GUESS=${SSH_CLIENT:-}; ADMIN_GUESS=${ADMIN_GUESS%% *}
KEYS=$( [ -f /root/.ssh/authorized_keys ] && echo /root/.ssh/authorized_keys || true )

CTID=${CTID:-$(pvesh get /cluster/nextid 2>/dev/null || echo 200)}
CT_HOSTNAME=${CT_HOSTNAME:-totp-saver}
CORES=${CORES:-1}; RAM=${RAM:-512}; SWAP=${SWAP:-256}; DISK=${DISK:-2}
BRIDGE=${BRIDGE:-vmbr0}; VLAN=${VLAN:-}; PORT=${PORT:-8080}
DNS=${DNS:-${HOST_DNS:-1.1.1.1}}
GW=${GW:-}; PROXY_IP=${PROXY_IP:-}; ADMIN_IP=${ADMIN_IP:-}; SSH_KEY=${SSH_KEY:-}

header

if [ "$INTERACTIVE" = 1 ]; then
  whiptail --backtitle "$BACKTITLE" --title "$APP" --yesno \
    "This will create a new $APP LXC.\n\nUnprivileged Debian 13, $CORES vCPU, $RAM MB RAM.\nNothing but Debian updates will ever leave the container.\n\nProceed?" 13 64 || abort

  MODE=$(whiptail --backtitle "$BACKTITLE" --title "Settings" --menu "Choose an option:" 12 60 2 \
    "1" "Default settings" \
    "2" "Advanced settings" 3>&1 1>&2 2>&3) || abort

  if [ "$MODE" = 2 ]; then
    wt_ask CTID valid_ctid "Container ID" "Container ID (unused, 100 or more):" "$CTID"
    wt_ask CT_HOSTNAME valid_name "Hostname" "Container hostname:" "$CT_HOSTNAME"
    wt_ask CORES valid_num "CPU" "Number of vCPU:" "$CORES"
    wt_ask RAM valid_num "Memory" "RAM in MB:" "$RAM"
    wt_ask SWAP valid_num "Swap" "Swap in MB:" "$SWAP"
    wt_ask DISK valid_num "Disk" "Disk size in GB:" "$DISK"
    wt_ask BRIDGE valid_bridge "Network" "Bridge:" "$BRIDGE"
    wt_ask VLAN valid_opt_num "Network" "VLAN tag (leave empty for none):" "$VLAN"
  fi
  pick_storage STORAGE rootdir "Storage for the container disk:"
  pick_storage TEMPLATE_STORAGE vztmpl "Storage for the Debian 13 template:"

  wt_ask IP valid_cidr "Network" "Container IP with mask, e.g. 192.168.1.50/24\n\nA fixed IP is required: your reverse proxy points to it." "${IP:-}"
  wt_ask GW valid_ip "Network" "Gateway:" "${GW:-$HOST_GW}"
  [ "$MODE" = 2 ] && wt_ask DNS valid_ip "Network" "DNS server (used by Debian updates only):" "$DNS"
  wt_ask PROXY_IP valid_ip "Reverse proxy" "IP of your reverse proxy (HAProxy, Nginx, Caddy, Traefik...)\n\nOnly this IP may reach the web page. Serve it over HTTPS: browsers block encryption on plain HTTP." "$PROXY_IP"
  [ "$MODE" = 2 ] && wt_ask PORT valid_port "Reverse proxy" "Web port:" "$PORT"
  wt_ask ADMIN_IP valid_opt_ip "SSH" "Admin IP allowed to SSH into the container.\n\nLeave empty for no SSH (use 'pct enter $CTID')." "${ADMIN_IP:-$ADMIN_GUESS}"
  if [ -n "$ADMIN_IP" ]; then
    if [ "$MODE" = 2 ]; then
      wt_ask SSH_KEY valid_any "SSH" "Public key file for root (empty for none):" "${SSH_KEY:-$KEYS}"
    else
      SSH_KEY=${SSH_KEY:-$KEYS}
    fi
  fi

  whiptail --backtitle "$BACKTITLE" --title "Summary" --yesno "Create $APP with these settings?

  Container ID   $CTID ($CT_HOSTNAME)
  Resources      $CORES vCPU, $RAM MB RAM, $SWAP MB swap, $DISK GB on $STORAGE
  Network        $IP via $GW on $BRIDGE${VLAN:+ (VLAN $VLAN)}
  Web            port $PORT, reachable from $PROXY_IP only
  SSH            ${ADMIN_IP:-disabled}" 16 76 || abort
  header
else
  pick_storage STORAGE rootdir ""
  pick_storage TEMPLATE_STORAGE vztmpl ""
  GW=${GW:-$HOST_GW}
  valid_ctid "$CTID" || die "Invalid or used container ID: $CTID"
  valid_cidr "${IP:-}" || die "Set IP, e.g. IP=192.168.1.50/24"
  valid_ip "$GW" || die "Invalid gateway: $GW"
  valid_ip "$PROXY_IP" || die "Set PROXY_IP, the IP of your reverse proxy"
  valid_port "$PORT" || die "Invalid port: $PORT"
  valid_opt_ip "$ADMIN_IP" || die "Invalid admin IP: $ADMIN_IP"
fi

echo "  🆔 ${BOLD}Container ID:${CL} ${BL}$CTID${CL}  🏠 ${BOLD}Hostname:${CL} ${BL}$CT_HOSTNAME${CL}"
echo "  🧠 ${BOLD}CPU / RAM:${CL} ${BL}$CORES vCPU, $RAM MB${CL}  💾 ${BOLD}Disk:${CL} ${BL}$DISK GB on $STORAGE${CL}"
echo "  🌐 ${BOLD}IP:${CL} ${BL}$IP${CL}  🔀 ${BOLD}Reverse proxy:${CL} ${BL}$PROXY_IP -> :$PORT${CL}  🔑 ${BOLD}SSH:${CL} ${BL}${ADMIN_IP:-disabled}${CL}"
echo

# ---------- install ----------

fetch_release

TEMPLATE=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null | awk '/debian-13-standard/ {print $1}' | sort -V | tail -1)
if [ -z "$TEMPLATE" ]; then
  run "Updating the template list" pveam update
  NAME=$(pveam available --section system | awk '/debian-13-standard/ {print $2}' | sort -V | tail -1)
  [ -n "$NAME" ] || die "No Debian 13 template available."
  run "Downloading $NAME" pveam download "$TEMPLATE_STORAGE" "$NAME"
  TEMPLATE="$TEMPLATE_STORAGE:vztmpl/$NAME"
fi
msg_ok "Debian 13 template: ${TEMPLATE#*:vztmpl/}"

NET="name=eth0,bridge=$BRIDGE,ip=$IP,gw=$GW,firewall=1"
[ -n "$VLAN" ] && NET="$NET,tag=$VLAN"
OPTS=(--hostname "$CT_HOSTNAME" --cores "$CORES" --memory "$RAM" --swap "$SWAP"
      --rootfs "$STORAGE:$DISK" --net0 "$NET" --nameserver "$DNS"
      --unprivileged 1 --features nesting=1 --onboot 1 --ostype debian
      --tags "totp-saver;security"
      --description "$APP $VERSION - https://github.com/$REPO")
[ -n "$SSH_KEY" ] && [ -f "$SSH_KEY" ] && OPTS+=(--ssh-public-keys "$SSH_KEY")

run "Creating LXC container $CTID" pct create "$CTID" "$TEMPLATE" "${OPTS[@]}"
run "Starting the container" pct start "$CTID"
export LANG=C.UTF-8 LC_ALL=C.UTF-8   # the host locale may not exist in the container
msg_info "Waiting for the network"
for _ in $(seq 30); do pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 1; done
pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 || die "The container cannot resolve deb.debian.org (check gateway and DNS)."
msg_ok "Network is up"

run "Updating Debian" pct exec "$CTID" -- bash -c '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq && apt-get full-upgrade -y -qq'
run "Installing libsqlite3, nftables, unattended-upgrades" pct exec "$CTID" -- bash -c '
  set -e
  export DEBIAN_FRONTEND=noninteractive
  apt-get install -y -qq --no-install-recommends libsqlite3-0 nftables unattended-upgrades
  echo "unattended-upgrades unattended-upgrades/enable_auto_updates boolean true" | debconf-set-selections
  dpkg-reconfigure -f noninteractive unattended-upgrades
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin totp-saver'

ADMIN_RULE=""
[ -n "$ADMIN_IP" ] && ADMIN_RULE="ip saddr $ADMIN_IP tcp dport 22 accept"
sed -i "s/^Environment=TOTP_SAVER_BIND=.*/Environment=TOTP_SAVER_BIND=0.0.0.0:$PORT/" "$WORK/release/totp-saver.service"
sed -e "s/@PROXY@/$PROXY_IP/" -e "s/@PORT@/$PORT/" -e "s/@ADMIN_RULE@/$ADMIN_RULE/" \
  "$WORK/release/nftables.conf.in" > "$WORK/nftables.conf"
run "Installing $APP" bash -c "
  pct push $CTID '$WORK/release/totp-saver' /usr/local/bin/totp-saver --perms 0755 &&
  pct push $CTID '$WORK/release/totp-saver.service' /etc/systemd/system/totp-saver.service --perms 0644 &&
  pct push $CTID '$WORK/nftables.conf' /etc/nftables.conf --perms 0644"

run "Starting $APP" pct exec "$CTID" -- bash -c '
  set -e
  systemctl daemon-reload
  systemctl enable --now totp-saver
  for _ in $(seq 20); do [ -f /var/lib/totp-saver/setup-code ] && break; sleep 0.5; done
  systemctl is-active --quiet totp-saver'
run "Enabling the firewall (nothing goes out but Debian updates)" pct exec "$CTID" -- bash -c '
  set -e
  nft -c -f /etc/nftables.conf
  systemctl enable nftables
  systemctl restart nftables
  nft list chain inet totp_saver output >/dev/null'

SETUP=$(pct exec "$CTID" -- cat /var/lib/totp-saver/setup-code)
CT_IP=${IP%/*}

cat <<EOF

  ${GN}🚀 $APP is running in container $CTID.${CL}

  🔀 Backend for your reverse proxy: ${BL}http://$CT_IP:$PORT${CL}  ${DIM}(only $PROXY_IP may connect)${CL}
  🔑 Setup code, asked once at vault creation: ${YW}${BOLD}$SETUP${CL}

  Next steps:
    1. Point your reverse proxy to ${BL}http://$CT_IP:$PORT${CL} over HTTPS.
       ${DIM}HAProxy:  backend bk_totp
                 server s1 $CT_IP:$PORT check${CL}
    2. Open the HTTPS address, enter the setup code, choose a long passphrase.
    3. Check that nothing goes out (must stay at 0):
       ${DIM}pct exec $CTID -- nft list chain inet totp_saver output${CL}

  Update later: ${DIM}bash -c "\$(curl -fsSL https://raw.githubusercontent.com/$REPO/main/ct/totp-saver.sh)" -- update $CTID${CL}

EOF
