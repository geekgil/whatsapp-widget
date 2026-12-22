#!/usr/bin/env bash
set -euo pipefail

OPS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${OPS_DIR}/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[install.sh] ERRO: executável 'node' não encontrado no PATH (requer Node.js >= 20)." >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
NODE_MAJOR="$("${NODE_BIN}" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [[ ! "${NODE_MAJOR}" =~ ^[0-9]+$ ]] || (( NODE_MAJOR < 20 )); then
  echo "[install.sh] ERRO: Node.js >= 20 é obrigatório (encontrado: ${NODE_BIN}, major=${NODE_MAJOR})." >&2
  exit 1
fi

STATE_ROOT="${XDG_STATE_HOME:-${HOME}/.local/state}"
CONFIG_ROOT="${XDG_CONFIG_HOME:-${HOME}/.config}"

STATE_DIR="${STATE_ROOT}/phonebox-wpp"
AUTH_DIR="${STATE_DIR}/auth"
APP_CONFIG_DIR="${CONFIG_ROOT}/phonebox-wpp"
SYSTEMD_USER_DIR="${CONFIG_ROOT}/systemd/user"
UNIT_FILE="${SYSTEMD_USER_DIR}/phonebox-wpp.service"

mkdir -p "${STATE_DIR}" "${AUTH_DIR}" "${APP_CONFIG_DIR}" "${SYSTEMD_USER_DIR}"
chmod 0700 "${STATE_DIR}" "${AUTH_DIR}" "${APP_CONFIG_DIR}"

if [[ -n "${XDG_RUNTIME_DIR:-}" && -d "${XDG_RUNTIME_DIR}" ]]; then
  RUNTIME_APP_DIR="${XDG_RUNTIME_DIR}/phonebox-wpp"
  mkdir -p "${RUNTIME_APP_DIR}"
  chmod 0700 "${RUNTIME_APP_DIR}"
fi

if ! command -v xdg-open >/dev/null 2>&1; then
  echo "[install.sh] AVISO: 'xdg-open' não encontrado no PATH. A ação 'abrir-wpp' requer xdg-utils." >&2
fi

if [[ -z "${DISPLAY:-}" && -z "${WAYLAND_DISPLAY:-}" ]]; then
  echo "[install.sh] AVISO: DISPLAY e WAYLAND_DISPLAY estão ausentes no ambiente atual." >&2
  echo "[install.sh] AVISO: Garanta que o PhoneBox Agent rode na sessão gráfica (ou exporte com dbus-update-activation-environment --systemd DISPLAY WAYLAND_DISPLAY)." >&2
fi

render_template() {
  local tpl_file="$1"
  local mode="${2:-raw}"
  "${NODE_BIN}" --input-type=module -e '
    import fs from "node:fs";
    const [tplPath, renderMode, nodeBin, repoDir] = process.argv.slice(1);
    const encode = (val) =>
      renderMode === "json" ? JSON.stringify(val).slice(1, -1) : val;
    const tpl = fs.readFileSync(tplPath, "utf8");
    const rendered = tpl
      .replaceAll("__NODE_BIN__", encode(nodeBin))
      .replaceAll("__REPO_DIR__", encode(repoDir));
    process.stdout.write(rendered);
  ' "${tpl_file}" "${mode}" "${NODE_BIN}" "${REPO_DIR}"
}

TMP_UNIT="${UNIT_FILE}.tmp.$$"
TMP_SHORTCUTS=""
trap 'rm -f "${TMP_UNIT:-}" "${TMP_SHORTCUTS:-}"' EXIT
render_template "${OPS_DIR}/phonebox-wpp.service.tpl" raw > "${TMP_UNIT}"
chmod 0644 "${TMP_UNIT}"
mv -f "${TMP_UNIT}" "${UNIT_FILE}"

RENDERED_SHORTCUTS="${APP_CONFIG_DIR}/phonebox-shortcuts.json"
TMP_SHORTCUTS="${RENDERED_SHORTCUTS}.tmp.$$"
render_template "${OPS_DIR}/phonebox-shortcuts.json" json > "${TMP_SHORTCUTS}"
chmod 0600 "${TMP_SHORTCUTS}"
mv -f "${TMP_SHORTCUTS}" "${RENDERED_SHORTCUTS}"

cat <<EOF
[install.sh] Instalação concluída com sucesso (nenhum config.json do PhoneBox foi alterado).
  - Node resolvido: ${NODE_BIN}
  - Diretório de estado (0700): ${STATE_DIR}
  - Unit systemd --user: ${UNIT_FILE}
  - Snippet de shortcuts gerado: ${RENDERED_SHORTCUTS}

Próximos passos manuais:
  1. Primeiro pareamento QR no terminal:
     cd "${REPO_DIR}" && "${NODE_BIN}" src/bridge.mjs
     (Escaneie o QR Code no WhatsApp e encerre com Ctrl+C após conectar.)

  2. Adicione os shortcuts abaixo em ~/.config/PhoneBox/config.json e cole widget/widget_wpp.html em um widget Custom HTML:
$(cat "${RENDERED_SHORTCUTS}")

  3. Ative o serviço em segundo plano:
     systemctl --user daemon-reload
     systemctl --user enable --now phonebox-wpp.service
EOF
