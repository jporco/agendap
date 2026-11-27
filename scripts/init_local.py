"""Create private local secrets once; never replace existing configuration."""

import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parent.parent
path = root / ".env"
if not path.exists():
    content = (
        (root / ".env.example")
        .read_text()
        .replace("generate-with-secrets-token-url-safe", secrets.token_urlsafe(60))
        .replace("generate-a-random-password", secrets.token_urlsafe(32))
    )
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as file:
        file.write(content)
    print("Configuração local criada com segredos aleatórios.")
else:
    print("Configuração existente preservada.")
