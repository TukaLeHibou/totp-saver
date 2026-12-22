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
# Every setting can be given in advance as an environment variable (non-interactive):
#   CTID CT_HOSTNAME CORES RAM SWAP DISK STORAGE TEMPLATE_STORAGE BRIDGE IP GW DNS VLAN
#   PROXY_IP ADMIN_IP PORT SSH_KEY VERSION TARBALL (local release archive, skips the download)
#
# Only this host downloads anything: the Debian template and the release archive from GitHub.
# The container never talks to GitHub.
set -euo pipefail

REPO="TukaLeHibou/totp-saver"
VERSION="${VERSION:-v1.0.1}"

c_ok=$'\e[32m'; c_warn=$'\e[33m'; c_err=$'\e[31m'; c_dim=$'\e[2m'; c_off=$'\e[0m'
msg()  { echo "${c_ok}>${c_off} $*"; }
warn() { echo "${c_warn}!${c_off} $*"; }
die()  { echo "${c_err}x $*${c_off}" >&2; exit 1; }

# ask VAR "question" "default": keeps the environment value if set, otherwise asks (or takes the default).
ask() {
  local var=$1 question=$2 default=${3:-} answer
  if [ -n "${!var:-}" ]; then return; fi
  if [ -t 0 ]; then
    read -r -p "$question${default:+ [$default]}: " answer
    printf -v "$var" '%s' "${answer:-$default}"
  else
    printf -v "$var" '%s' "$default"
  fi
}

valid_ip() { [[ $1 =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; }

[ "$(id -u)" = 0 ] || die "Run as root on the Proxmox host."
command -v pct >/dev/null || die "pct not found: this script runs on a Proxmox VE host."

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Downloads the release archive and checks it against SHA256SUMS (or takes TARBALL).
fetch_release() {
  local name="totp-saver-${VERSION}-linux-amd64.tar.gz"
  if [ -n "${TARBALL:-}" ]; then
    cp "$TARBALL" "$WORK/release.tar.gz"
    warn "Local archive $TARBALL used, no checksum check against GitHub."
  else
    msg "Downloading $name ($VERSION) from GitHub"
    curl -fsSL -o "$WORK/$name" "https://github.com/$REPO/releases/download/$VERSION/$name"
    curl -fsSL -o "$WORK/SHA256SUMS" "https://github.com/$REPO/releases/download/$VERSION/SHA256SUMS"
    (cd "$WORK" && grep " $name\$" SHA256SUMS | sha256sum -c --quiet -) || die "SHA-256 check failed for $name"
    msg "SHA-256 checked: $(grep " $name\$" "$WORK/SHA256SUMS" | cut -c1-16)…"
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
  [ -n "$CTID" ] || die "Usage: totp-saver.sh update <CTID>"
  pct status "$CTID" >/dev/null 2>&1 || die "Container $CTID not found."
  pct exec "$CTID" -- test -x /usr/local/bin/totp-saver || die "Container $CTID has no TOTP Saver."
  fetch_release
  msg "Updating container $CTID to $VERSION"
  pct push "$CTID" "$WORK/release/totp-saver" /usr/local/bin/totp-saver.new --perms 0755
  pct push "$CTID" "$WORK/release/totp-saver.service" /etc/systemd/system/totp-saver.service.new --perms 0644
  pct exec "$CTID" -- bash -c '
    set -e
    PORT=$(sed -n "s/^Environment=TOTP_SAVER_BIND=.*:\([0-9]*\)$/\1/p" /etc/systemd/system/totp-saver.service)
    sed -i "s/^\(Environment=TOTP_SAVER_BIND=.*:\)[0-9]*$/\1${PORT:-8080}/" /etc/systemd/system/totp-saver.service.new
    mv /etc/systemd/system/totp-saver.service.new /etc/systemd/system/totp-saver.service
    mv /usr/local/bin/totp-saver.new /usr/local/bin/totp-saver
    systemctl daemon-reload
    systemctl restart totp-saver
    sleep 1
    systemctl is-active --quiet totp-saver'
  msg "Done: container $CTID runs TOTP Saver $VERSION."
  exit 0
fi

# ---------- install ----------

echo "TOTP Saver $VERSION - self-hosted TOTP vault, nothing goes out"
echo "${c_dim}Unprivileged Debian 13 container. Empty answer = default.${c_off}"

DEFAULT_ID=$(pvesh get /cluster/nextid 2>/dev/null || echo 200)
ask CTID "Container ID" "$DEFAULT_ID"
pct status "$CTID" >/dev/null 2>&1 && die "Container $CTID already exists."
ask CT_HOSTNAME "Hostname" "totp-saver"
ask CORES "vCPU" "1"
ask RAM "RAM (MB)" "512"
ask SWAP "Swap (MB)" "256"
ask DISK "Disk (GB)" "2"
DEFAULT_STORAGE=$(pvesm status -content rootdir 2>/dev/null | awk 'NR>1 && $3=="active" {print $1; exit}')
ask STORAGE "Storage for the container disk" "${DEFAULT_STORAGE:-local-lvm}"
ask TEMPLATE_STORAGE "Storage for the Debian template" "local"
ask BRIDGE "Bridge" "vmbr0"
ask VLAN "VLAN tag (empty for none)" ""
echo "${c_dim}A fixed IP is required: the reverse proxy points to it, and the firewall blocks DHCP renewals.${c_off}"
ask IP "Container IP with mask (e.g. 192.168.1.50/24)" ""
[[ $IP =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || die "IP must look like 192.168.1.50/24"
ask GW "Gateway" ""
valid_ip "$GW" || die "Invalid gateway: $GW"
DEFAULT_DNS=$(awk '/^nameserver/ {print $2; exit}' /etc/resolv.conf)
ask DNS "DNS server (used by Debian updates only)" "${DEFAULT_DNS:-1.1.1.1}"
echo "${c_dim}Only the reverse proxy may reach the web port (HTTPS is required by the browser).${c_off}"
ask PROXY_IP "Reverse proxy IP (HAProxy, Nginx, Caddy...)" ""
valid_ip "$PROXY_IP" || die "Invalid reverse proxy IP: $PROXY_IP"
ask PORT "Web port" "8080"
[[ $PORT =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "Invalid port: $PORT"
ask ADMIN_IP "Admin IP allowed to SSH (empty: no SSH, use pct enter)" ""
[ -z "$ADMIN_IP" ] || valid_ip "$ADMIN_IP" || die "Invalid admin IP: $ADMIN_IP"
if [ -n "$ADMIN_IP" ]; then
  ask SSH_KEY "Public SSH key file for root" "$( [ -f /root/.ssh/authorized_keys ] && echo /root/.ssh/authorized_keys )"
fi

fetch_release

msg "Looking for the Debian 13 template"
TEMPLATE=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null | awk '/debian-13-standard/ {print $1}' | sort -V | tail -1)
if [ -z "$TEMPLATE" ]; then
  pveam update >/dev/null
  NAME=$(pveam available --section system | awk '/debian-13-standard/ {print $2}' | sort -V | tail -1)
  [ -n "$NAME" ] || die "No Debian 13 template available."
  msg "Downloading $NAME"
  pveam download "$TEMPLATE_STORAGE" "$NAME" >/dev/null
  TEMPLATE="$TEMPLATE_STORAGE:vztmpl/$NAME"
fi

NET="name=eth0,bridge=$BRIDGE,ip=$IP,gw=$GW,firewall=1"
[ -n "$VLAN" ] && NET="$NET,tag=$VLAN"
OPTS=(--hostname "$CT_HOSTNAME" --cores "$CORES" --memory "$RAM" --swap "$SWAP"
      --rootfs "$STORAGE:$DISK" --net0 "$NET" --nameserver "$DNS"
      --unprivileged 1 --features nesting=1 --onboot 1 --ostype debian
      --tags "totp-saver;security"
      --description "TOTP Saver $VERSION - https://github.com/$REPO")
[ -n "${SSH_KEY:-}" ] && [ -f "$SSH_KEY" ] && OPTS+=(--ssh-public-keys "$SSH_KEY")

msg "Creating container $CTID ($CORES vCPU, $RAM MB RAM, $DISK GB, $IP)"
pct create "$CTID" "$TEMPLATE" "${OPTS[@]}" >/dev/null
pct start "$CTID"
export LANG=C.UTF-8 LC_ALL=C.UTF-8   # the host locale may not exist in the container
for _ in $(seq 30); do pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 1; done

msg "Installing Debian packages (libsqlite3, nftables, unattended-upgrades)"
pct exec "$CTID" -- bash -c '
  set -e
  export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8
  apt-get update -qq
  apt-get full-upgrade -y -qq >/dev/null
  apt-get install -y -qq --no-install-recommends libsqlite3-0 nftables unattended-upgrades >/dev/null
  echo "unattended-upgrades unattended-upgrades/enable_auto_updates boolean true" | debconf-set-selections
  dpkg-reconfigure -f noninteractive unattended-upgrades
  useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin totp-saver'

msg "Installing TOTP Saver"
ADMIN_RULE=""
[ -n "$ADMIN_IP" ] && ADMIN_RULE="ip saddr $ADMIN_IP tcp dport 22 accept"
sed -i "s/^Environment=TOTP_SAVER_BIND=.*/Environment=TOTP_SAVER_BIND=0.0.0.0:$PORT/" "$WORK/release/totp-saver.service"
sed -e "s/@PROXY@/$PROXY_IP/" -e "s/@PORT@/$PORT/" -e "s/@ADMIN_RULE@/$ADMIN_RULE/" \
  "$WORK/release/nftables.conf.in" > "$WORK/nftables.conf"
pct push "$CTID" "$WORK/release/totp-saver" /usr/local/bin/totp-saver --perms 0755
pct push "$CTID" "$WORK/release/totp-saver.service" /etc/systemd/system/totp-saver.service --perms 0644
pct push "$CTID" "$WORK/nftables.conf" /etc/nftables.conf --perms 0644

msg "Starting the service and the firewall"
pct exec "$CTID" -- bash -c '
  set -e
  nft -c -f /etc/nftables.conf
  systemctl daemon-reload
  systemctl enable --now totp-saver >/dev/null 2>&1
  systemctl enable nftables >/dev/null 2>&1
  systemctl restart nftables
  nft list chain inet totp_saver output >/dev/null || { echo "firewall not active" >&2; exit 1; }
  for _ in $(seq 20); do [ -f /var/lib/totp-saver/setup-code ] && break; sleep 0.5; done
  systemctl is-active --quiet totp-saver'
SETUP=$(pct exec "$CTID" -- cat /var/lib/totp-saver/setup-code)
CT_IP=${IP%/*}

cat <<EOF

${c_ok}TOTP Saver is running in container $CTID.${c_off}

  Backend for your reverse proxy : http://$CT_IP:$PORT   (only $PROXY_IP may connect)
  Setup code (asked once, at vault creation) : ${c_warn}$SETUP${c_off}

Next steps:
  1. Point your reverse proxy to http://$CT_IP:$PORT with HTTPS (browsers refuse encryption over HTTP).
     HAProxy example:
       backend bk_totp
           server s1 $CT_IP:$PORT check
  2. Open the HTTPS address, enter the setup code and choose a long passphrase.
  3. Check that nothing ever goes out (the counter must stay at 0):
       pct exec $CTID -- nft list chain inet totp_saver output

Update later:  bash totp-saver.sh update $CTID
EOF
