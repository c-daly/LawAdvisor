#!/usr/bin/env bash
set -euo pipefail

# Configurable inputs with sensible defaults. Override via environment variables.
RESOURCE_GROUP=${AZURE_RESOURCE_GROUP:-lawadvisor-rg}
LOCATION=${AZURE_LOCATION:-eastus}
PLAN_NAME=${AZURE_PLAN_NAME:-lawadvisor-plan}
ZIP_PATH=${AZURE_ZIP_PATH:-deploy.zip}
NODE_VERSION=${AZURE_NODE_VERSION:-20-lts}

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PROJECT_ROOT=$(cd "${SCRIPT_DIR}/.." && pwd)
STATE_DIR="${PROJECT_ROOT}/.azure"
WEBAPP_STATE_FILE="${STATE_DIR}/webapp-name"
STAGING_DIR="${STATE_DIR}/deploy"

mkdir -p "${STATE_DIR}"

if [[ -n "${AZURE_WEBAPP_NAME:-}" ]]; then
  WEBAPP_NAME="${AZURE_WEBAPP_NAME}"
elif [[ -f "${WEBAPP_STATE_FILE}" ]]; then
  WEBAPP_NAME="$(<"${WEBAPP_STATE_FILE}")"
else
  WEBAPP_NAME="lawadvisor-${RANDOM}"
fi

printf '%s' "${WEBAPP_NAME}" >"${WEBAPP_STATE_FILE}"

if [[ "${ZIP_PATH}" != /* ]]; then
  ZIP_PATH="${PROJECT_ROOT}/${ZIP_PATH}"
fi

cd "${PROJECT_ROOT}"

log() {
  printf '\033[1;34m==> %s\033[0m\n' "$1"
}

error() {
  printf '\033[1;31mError: %s\033[0m\n' "$1" >&2
  exit 1
}

command -v az >/dev/null || error "Azure CLI (az) is required."
az account show >/dev/null || error "Please run 'az login' before executing this script."

command -v zip >/dev/null || error "zip utility is required."

if [[ -z "${OPENSTATES_API_KEY:-}" ]] && [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

if [[ -z "${OPENSTATES_API_KEY:-}" ]]; then
  error "OPENSTATES_API_KEY environment variable must be set to configure the OpenStates API key."
fi

log "Installing dependencies"
npm install

log "Building TypeScript sources"
npm run build

log "Preparing deployment staging directory"
rm -rf "${STAGING_DIR}"
mkdir -p "${STAGING_DIR}"

cp package.json package-lock.json "${STAGING_DIR}/"
cp tsconfig.json tsconfig.build.json "${STAGING_DIR}/"
cp -R dist src "${STAGING_DIR}/"
if [[ -d public ]]; then
  cp -R public "${STAGING_DIR}/"
fi

log "Installing production dependencies in staging directory"
npm ci --omit=dev --prefix "${STAGING_DIR}"

# Ensure TypeScript bin is executable in environments where symlinks may not survive packaging
if [[ -f "${STAGING_DIR}/node_modules/typescript/bin/tsc" ]] && [[ ! -x "${STAGING_DIR}/node_modules/typescript/bin/tsc" ]]; then
  chmod +x "${STAGING_DIR}/node_modules/typescript/bin/tsc"
fi

log "Packaging deployment artifact"
rm -f "$ZIP_PATH"
(
  cd "${STAGING_DIR}"
  zip -q -r -y "$ZIP_PATH" .
)

log "Cleaning deployment staging directory"
rm -rf "${STAGING_DIR}"

log "Ensuring resource group '$RESOURCE_GROUP' exists"
if ! az group show --name "$RESOURCE_GROUP" &>/dev/null; then
  az group create --name "$RESOURCE_GROUP" --location "$LOCATION" --only-show-errors >/dev/null
fi

log "Ensuring App Service plan '$PLAN_NAME' exists"
if ! az appservice plan show --name "$PLAN_NAME" --resource-group "$RESOURCE_GROUP" &>/dev/null; then
  az appservice plan create --name "$PLAN_NAME" --resource-group "$RESOURCE_GROUP" \
    --location "$LOCATION" --sku B1 --is-linux --only-show-errors >/dev/null
fi

log "Ensuring Web App '$WEBAPP_NAME' exists"
if ! az webapp show --name "$WEBAPP_NAME" --resource-group "$RESOURCE_GROUP" &>/dev/null; then
  az webapp create --name "$WEBAPP_NAME" --resource-group "$RESOURCE_GROUP" \
    --plan "$PLAN_NAME" --runtime "NODE:${NODE_VERSION}" --only-show-errors >/dev/null
fi

log "Configuring application settings"
az webapp config appsettings set --name "$WEBAPP_NAME" --resource-group "$RESOURCE_GROUP" \
  --settings OPENSTATES_API_KEY="$OPENSTATES_API_KEY" NODE_ENV=production PORT=3000 WEBSITES_PORT=3000 \
  --only-show-errors >/dev/null

log "Deploying ZIP package"
az webapp deploy --name "$WEBAPP_NAME" --resource-group "$RESOURCE_GROUP" \
  --src-path "$ZIP_PATH" --type zip --only-show-errors >/dev/null

DEFAULT_HOSTNAME=$(az webapp show --name "$WEBAPP_NAME" --resource-group "$RESOURCE_GROUP" --query defaultHostName -o tsv)
APP_URL="https://${DEFAULT_HOSTNAME}"

log "Deployment complete: ${APP_URL}"
