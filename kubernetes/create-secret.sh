#!/bin/bash
# ==================================================================
# Create / Update Kubernetes Secret: worklog-hub-env in namespace tj-apps
# Usage:
#   ./create-secret.sh                   # ดึงจาก ../.env อัตโนมัติ
#   ./create-secret.sh /path/to/.env     # หรือระบุ path เอง
# ==================================================================
set -eo pipefail

GREEN='\033[0;32m'; CYAN='\033[0;36m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; NC='\033[0m'
info()    { echo -e "${CYAN}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]   ${NC} $*"; }
warn()    { echo -e "${YELLOW}[WARN] ${NC} $*"; }
error()   { echo -e "${RED}[ERR]  ${NC} $*" >&2; }

NAMESPACE="tj-apps"
SECRET_NAME="worklog-hub-env"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${1:-${SCRIPT_DIR}/../.env}"

if [ ! -f "$ENV_FILE" ]; then
  error "ไม่พบไฟล์ .env ที่: $ENV_FILE"
  echo "วิธีใช้: $0 [path-to-.env]"
  exit 1
fi

info "กำลังเตรียมสร้าง/อัปเดต Secret [ $SECRET_NAME ] ใน Namespace [ $NAMESPACE ]..."
info "จากไฟล์: $ENV_FILE"

if ! kubectl get namespace "$NAMESPACE" &>/dev/null; then
  warn "ไม่พบ Namespace $NAMESPACE กำลังสร้างใหม่..."
  kubectl create namespace "$NAMESPACE"
fi

TMP_ENV=$(mktemp)
trap 'rm -f "$TMP_ENV"' EXIT

awk -F= '
  /^[[:space:]]*#/ { next }
  /^[[:space:]]*$/ { next }
  NF >= 2 {
    key = $1
    sub(/^[[:space:]]+/, "", key)
    sub(/[[:space:]]+$/, "", key)
    val = substr($0, index($0, "=") + 1)
    sub(/^[[:space:]]+/, "", val)
    sub(/[[:space:]]+$/, "", val)
    if (val ~ /^".*"$/ || val ~ /^\x27.*\x27$/) {
      val = substr(val, 2, length(val) - 2)
    }
    gsub(/\./, "_", key)
    print key "=" val
  }
' "$ENV_FILE" > "$TMP_ENV"

if kubectl get secret "$SECRET_NAME" -n "$NAMESPACE" &>/dev/null; then
  kubectl create secret generic "$SECRET_NAME" \
    --from-env-file="$TMP_ENV" \
    -n "$NAMESPACE" \
    --dry-run=client -o yaml | kubectl replace -f -
else
  kubectl create secret generic "$SECRET_NAME" \
    --from-env-file="$TMP_ENV" \
    -n "$NAMESPACE"
fi

success "✅ Secret [ $SECRET_NAME ] ถูกบันทึก/อัปเดตลง Kubernetes เรียบร้อยแล้ว!"
