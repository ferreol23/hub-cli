# hub-cli

Ma propre CLI d'agents IA : tous mes modèles, mes comptes, mes MCP et mes skills au même endroit.
Commandes `hub-cli` et `hub`. JavaScript, Node 20+, **zéro dépendance**.

## Installer

```powershell
git clone https://github.com/ferreol23/hub-cli.git
cd hub-cli
npm link          # crée les commandes hub et hub-cli
hub               # état des comptes
```

## Ce que ça fait

| | |
|---|---|
| **Comptes sans clé API** | lance les CLI officielles déjà connectées (`codex`, `claude`, `opencode`). Ne lit ni ne copie jamais leurs jetons. |
| **Clés API en option** | Anthropic, OpenAI, Google, xAI, OpenRouter, Brave, Tavily (`hub login <nom>`, saisie masquée). |
| **Chat** | `hub chat` : bannière, Markdown rendu, historique, `/aide`. Un dossier par session. |
| **Agents** | `hub run "tâche" --dir <dossier>` : lit, écrit, lance des commandes, cherche le web. `--readonly` (testé), `--yolo`. |
| **Comparer** | `hub ask "question" -m codex/default,oc/opencode/big-pickle` |
| **Skills installés** | `hub skills` : tous tes skills (Claude, Codex, plugins). `/<nom>` dans le chat (Tab complète) ou `@nom` dans un message. |
| **Bibliothèque de skills** | **9 619 skills uniques**, 15 groupes, 44 sources GitHub. `hub skills catalog sync` (une fois), puis `/add skills` ou `hub skills browse` : groupes → liste → cases à cocher → installer. `hub skills search seo`, `hub skills add <id\|dossier\|.zip\|lien\|owner/repo>`, `hub skills new`, `hub skills remove`. Contrôle de sécurité avant installation. |
| **MCP** | `hub mcp` : Blender, After Effects, Obsidian, graphify, Roblox, Playwright… `mcp sync --project <dossier>` les donne à OpenCode pour un projet (pas en global : OpenCode les relance à chaque session, voir `docs/CHOICES.md`). `mcp cleanup` si la mémoire se remplit. |
| **Économie de tokens** | outils MCP chargés à la demande, « code mode » (`execute`), anciens résultats raccourcis, résumé automatique, cache de prompt. |
| **Couleurs** | 8 thèmes + tes couleurs : `hub theme`, `hub theme set accent orange`, `/theme` en direct. |

`hub help` liste toutes les commandes.

## Où sont les données

Tout est dans `%APPDATA%\hub-cli\` (hors de ce dépôt) : `secrets.json` (clés, accès limité à ton compte Windows), `mcp.json`, `config.json`, `sessions/`.

## Sécurité

- Aucune clé dans ce dépôt. Les agents natifs refusent de lire `secrets.json`, `.env`, `.ssh`, `.aws`.
- Les écritures et commandes demandent une confirmation (sauf `--yolo`). `--readonly` bloque l'écriture, y compris par le shell.
- La recherche web passe par une API avec clé (Brave ou Tavily) : aucun contournement de protection anti-robot.

## Avancée

- [CHANGELOG.md](CHANGELOG.md) : ce qui a été fait, version par version
- [docs/ROADMAP.md](docs/ROADMAP.md) : ce qui reste
- [docs/CHOICES.md](docs/CHOICES.md) : les décisions et leurs raisons
- [docs/ABOUT.md](docs/ABOUT.md) : l'état actuel en détail
