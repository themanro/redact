#!/bin/bash
# Double-click this to launch the REDACT panel.
cd "$(dirname "$0")"
echo "Starting REDACT panel…"
node server.js &
SRV=$!
sleep 1
open "http://localhost:8787"
wait $SRV
