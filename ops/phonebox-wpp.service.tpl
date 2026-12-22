[Unit]
Description=PhoneBox WhatsApp Web Bridge (Baileys v7)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=__REPO_DIR__
EnvironmentFile=-%E/phonebox-wpp/llm.env
ExecStart="__NODE_BIN__" "__REPO_DIR__/src/bridge.mjs"
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
