# hub-cli

Ma propre CLI d'agents IA : tous mes modèles, mes comptes, mes MCP et mes skills au même endroit.
Commande unique `hub-cli`. JavaScript, Node 20+, **zéro dépendance**.

## Installer

```powershell
git clone https://github.com/ferreol23/hub-cli.git
cd hub-cli
npm link          # installe la commande hub-cli
hub-cli           # ouvre l’app interactive
```

## Ce que ça fait

| | |
|---|---|
| **Comptes sans clé API** | lance les CLI officielles déjà connectées (`codex`, `claude`, `opencode`). Ne lit ni ne copie jamais leurs jetons. |
| **Fournisseurs utilisés** | ChatGPT via le compte Codex, Anthropic et Google via leurs clés API. |
| **Clés API en option** | Les clés sont saisies de façon masquée avec `hub-cli login <nom>`. |
| **App interactive** | `hub-cli` ouvre l’espace de travail. `/hub-cli` affiche l’aide ; modèles, comptes, skills, MCP, agents et sessions se pilotent depuis la saisie. `/sessions` ouvre le sélecteur au clavier. |
| **Agents** | `/run <tâche>` : lit, écrit, lance des commandes, cherche le web. `/run --readonly` ou `/run --yolo`. |
| **Comparer** | `/ask <question> -m codex/default,oc/opencode/big-pickle` |
| **Skills installés** | `/skills` : skills Claude, Codex et skills fournis par les plugins Claude. `/<nom>` dans le chat (Tab complète) ou `@nom` dans un message. |
| **Bibliothèque de skills** | **9 619 skills uniques**, 15 groupes, 44 sources GitHub. `/add skills` ouvre la bibliothèque. `/skills search seo`, `/skills add <id\|dossier\|.zip\|lien\|owner/repo>`, `/skills new`, `/skills remove`. Contrôle de sécurité avant installation. |
| **MCP** | `/mcp` : Blender, After Effects, Obsidian, graphify, Roblox, Playwright… `/mcp sync --project <dossier>` les donne à OpenCode pour un projet (pas en global : OpenCode les relance à chaque session, voir `docs/CHOICES.md`). |
| **OpenCode** | `hub-cli skills sync` rend les skills compatibles accessibles à OpenCode. Les plugins Claude ne sont pas des plugins OpenCode : seuls leurs dossiers de skills sont partageables automatiquement. |
| **Économie de tokens** | outils MCP chargés à la demande, « code mode » (`execute`), anciens résultats raccourcis, résumé automatique, cache de prompt. |
| **Couleurs** | Thème gris neutre par défaut, 8 thèmes + tes couleurs : `/theme` dans l’app. |

Dans l’app, tape `/hub-cli` pour voir les commandes disponibles.

## Où sont les données

Tout est dans `%APPDATA%\hub-cli\` (hors de ce dépôt) : `secrets.json` (clés, accès limité à ton compte Windows), `mcp.json`, `config.json`, `sessions/`.

## Sécurité

- Aucune clé dans ce dépôt. Les agents natifs refusent de lire `secrets.json`, `.env`, `.ssh`, `.aws`.
- Les écritures et commandes demandent une confirmation (sauf `--yolo`). `--readonly` bloque l'écriture, y compris par le shell.
- La recherche web passe par une API avec clé (Brave ou Tavily) : aucun contournement de protection anti-robot.
- Les plugins OpenCode exécutent du code : ils ne sont ni copiés ni activés automatiquement depuis les plugins Claude.

## Avancée

- [CHANGELOG.md](CHANGELOG.md) : ce qui a été fait, version par version
- [docs/ROADMAP.md](docs/ROADMAP.md) : ce qui reste
- [docs/CHOICES.md](docs/CHOICES.md) : les décisions et leurs raisons
- [docs/ABOUT.md](docs/ABOUT.md) : l'état actuel en détail
