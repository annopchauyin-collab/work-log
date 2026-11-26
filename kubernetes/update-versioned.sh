#!/bin/bash
# ==================================================================
# Update worklog-hub Deployment (and optional CronJob) on Kubernetes (Versioned)
# ==================================================================
set -eo pipefail

GREEN='\033[0;32m'; CYAN='\033[0;36m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
info()    { echo -e "${CYAN}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]   ${NC} $*"; }
warn()    { echo -e "${YELLOW}[WARN] ${NC} $*"; }
error()   { echo -e "${RED}[ERR]  ${NC} $*" >&2; }

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCK_FILE="/tmp/worklog-hub-deploy.lock"
NAMESPACE="tj-apps"
DEPLOYMENT_NAME="worklog-hub"
CRONJOB_NAME="worklog-hub-weekly-digest"
ROLLOUT_TIMEOUT="3m"

if [ -f "$LOCK_FILE" ]; then
  error "Deploy already running (PID: $(cat "$LOCK_FILE")). Aborting."
  exit 1
fi
echo $$ > "$LOCK_FILE"

PREVIOUS_VERSION=""
cleanup() {
  local exit_code=$?
  rm -f "$LOCK_FILE"
  if [ $exit_code -ne 0 ]; then
    error "Deploy FAILED! Attempting auto-rollback..."
    if [ -n "$PREVIOUS_VERSION" ]; then
      kubectl rollout undo deployment/${DEPLOYMENT_NAME} -n ${NAMESPACE} || true
      error "Rolled back to previous version. Check pods manually."
    fi
  fi
}
trap cleanup EXIT

echo "=========================================="
echo "  🚀 Updating Worklog Hub on K3s"
echo "=========================================="

VERSION_TAG="v$(date +'%y%m%d-%H%M')"
info "Generated Version Tag: ${VERSION_TAG}"

PREVIOUS_VERSION=$(kubectl get deployment/${DEPLOYMENT_NAME} -n ${NAMESPACE} \
  -o jsonpath='{.spec.template.spec.containers[0].image}' 2>/dev/null || true)
info "Previous version: ${PREVIOUS_VERSION:-none}"

info "1. Building Docker image worklog-hub:${VERSION_TAG} and worklog-hub:latest..."
cd "$APP_DIR"
docker build -t "worklog-hub:${VERSION_TAG}" -t "worklog-hub:latest" "$APP_DIR"
success "Docker image built successfully"

if command -v k3s &>/dev/null; then
  info "2. Importing images to k3s containerd..."
  docker save "worklog-hub:${VERSION_TAG}" "worklog-hub:latest" | sudo k3s ctr -n k8s.io images import -
  success "Images imported to k3s containerd"

  info "2.1 Cleaning up old Docker images..."
  docker images worklog-hub --format "{{.Tag}}" \
    | grep -vE "^(${VERSION_TAG}|latest)$" \
    | xargs -r -I{} docker rmi worklog-hub:{} || true

  info "2.2 Pruning old k3s images (keeping latest 3)..."
  sudo k3s ctr -n k8s.io images ls -q \
    | grep -E "(^|/)worklog-hub:v" \
    | sort -r \
    | tail -n +4 \
    | xargs -r sudo k3s ctr -n k8s.io images rm || true
fi

if kubectl get deployment/${DEPLOYMENT_NAME} -n ${NAMESPACE} &>/dev/null; then
  info "3. Updating Deployment image to worklog-hub:${VERSION_TAG}..."
  kubectl set image deployment/${DEPLOYMENT_NAME} worklog-hub=worklog-hub:${VERSION_TAG} -n ${NAMESPACE}
  kubectl rollout status deployment/${DEPLOYMENT_NAME} -n ${NAMESPACE} --timeout=${ROLLOUT_TIMEOUT}
  success "Deployment updated successfully"
else
  warn "Deployment ${DEPLOYMENT_NAME} ยังไม่ถูก apply ใน namespace ${NAMESPACE}"
fi

if kubectl get cronjob/${CRONJOB_NAME} -n ${NAMESPACE} &>/dev/null; then
  info "4. Updating CronJob image to worklog-hub:${VERSION_TAG}..."
  kubectl set image cronjob/${CRONJOB_NAME} worklog-digest-runner=worklog-hub:${VERSION_TAG} -n ${NAMESPACE}
  success "CronJob image updated successfully"
fi

echo ""
success "✅ Worklog Hub [ worklog-hub:${VERSION_TAG} ] ready!"
