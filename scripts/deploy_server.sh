#!/bin/sh
# Copia o codigo local para o servidor.
# Nao apaga banco, agenda, .env, media nem o volume do PostgreSQL.
# Uso: scripts/deploy_server.sh --plano
#      scripts/deploy_server.sh --confirmar
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
HOST=${DEPLOY_HOST:-root@10.1.1.6}
DEST=/opt/pontocomagendalj
MODE=${1:-}

if [ "$MODE" != "--plano" ] && [ "$MODE" != "--confirmar" ]; then
  echo "deploy: fail. uso --plano ou --confirmar"
  exit 2
fi

counts() {
  ssh -o BatchMode=yes "$HOST" "cd $DEST && sudo -u pontocomagenda .venv/bin/python -c \"
import os
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
import django
django.setup()
from django.contrib.auth import get_user_model
from core.models import Appointment, Client
print(get_user_model().objects.count(), Client.objects.count(), Appointment.objects.count())
\""
}

BEFORE=$(counts)
echo "deploy: antes usuarios clientes atendimentos = $BEFORE"

# Retenção de .runtime/backups (agenda-*.dump / evidencias-*.tar.gz). Default 2.
BACKUP_KEEP=${BACKUP_KEEP:-2}

if [ "$MODE" = "--plano" ]; then
  echo "deploy: plano backup (retenção BACKUP_KEEP=$BACKUP_KEEP), build local, rsync sem .env/media/banco, migrate, reload graceful da agenda"
  echo "deploy: nao executado"
  exit 0
fi

echo "deploy: backup"
ssh -o BatchMode=yes "$HOST" "cd $DEST && BACKUP_KEEP=$BACKUP_KEEP .venv/bin/python scripts/backup.py"

echo "deploy: build"
npm --prefix "$ROOT/frontend" run build

echo "deploy: sync"
rsync -a --delete \
  --exclude '.venv/' \
  --exclude 'frontend/node_modules/' \
  --exclude '__pycache__/' \
  --exclude '.ruff_cache/' \
  --exclude '.env' \
  --exclude '.env.before-*' \
  --exclude 'media/' \
  --exclude 'backups/' \
  --exclude '.runtime/' \
  --exclude '.git/' \
  --exclude 'docs/Agenda-Ponto-Com-resumo.docx' \
  -e 'ssh -o BatchMode=yes' \
  "$ROOT/" "$HOST:$DEST/"

echo "deploy: migrate"
ssh -o BatchMode=yes "$HOST" "cd $DEST && sudo -u pontocomagenda .venv/bin/python manage.py migrate --noinput"

echo "deploy: reload"
ssh -o BatchMode=yes "$HOST" '
set -eu
unit=pontocomagendalj.service
install -m 644 '"$DEST"'/deploy/systemd/pontocomagendalj.service /etc/systemd/system/pontocomagendalj.service
systemctl daemon-reload
if systemctl show -p CanReload --value "$unit" | grep -qx yes; then
  if systemctl reload "$unit"; then
    echo "deploy: reload ok"
  else
    echo "deploy: reload fail; restart"
    systemctl restart "$unit"
  fi
else
  echo "deploy: reload unsupported; restart"
  systemctl restart "$unit"
fi
systemctl is-active pontocomagendalj.service pontocomagendalj-db.service
'

AFTER=$(counts)
echo "deploy: depois usuarios clientes atendimentos = $AFTER"

python3 - "$BEFORE" "$AFTER" << 'PY'
import sys
before = [int(n) for n in sys.argv[1].split()]
after = [int(n) for n in sys.argv[2].split()]
labels = ("usuarios", "clientes", "atendimentos")
for name, old, new in zip(labels, before, after):
    if new < old:
        print(f"deploy: fail {name} {old} -> {new}")
        sys.exit(1)
print("deploy: ok")
PY
