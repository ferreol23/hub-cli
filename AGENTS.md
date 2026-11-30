# hub-cli : lis le Brain avant d'agir

Avant de commencer, lis `C:/brain/AGENTS.md`, puis `C:/brain/projects/hub-cli/ABOUT.md`, puis `docs/ROADMAP.md` de ce dépôt.

Règles : jamais de clé dans ce dépôt ni dans le Brain (les clés vivent dans `%APPDATA%\hub-cli\`). Les décisions sont dans `docs/CHOICES.md`, l'avancée dans `docs/ROADMAP.md` et `CHANGELOG.md`.
Ne modifie jamais un fichier de code avec `Get-Content`/`Set-Content` sous PowerShell 5.1 (il corrompt les accents) : utilise l'outil d'édition.
Commit et push automatiques autorisés par Ferreol, sans ligne `Co-Authored-By`, jamais de `--force`.
