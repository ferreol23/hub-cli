---
status: active
updated: 2026-12-02
---

# hub-cli

Sa propre CLI (commande `hub-cli`, version 0.7.0) : un seul point d'entrée pour tous ses modèles, comptes, MCP et skills. Les améliorations récentes sont décrites dans le CHANGELOG.

## Key info
- Dépôt : `ferreol23/hub-cli` (public depuis le 02/12/2026, sur accord explicite de Ferreol), dossier de travail `C:\Users\jeffr\dev\hub-cli` (JavaScript, Node 24, zéro dépendance). Installé avec `npm link` : `hub-cli` marche dans tout PowerShell. Le Brain n'a qu'un index (`C:\brain\projects\hub-cli\ABOUT.md`).
- **Comptes sans clé API** : hub-cli lance les CLI officielles déjà connectées (`codex`, `claude`, `opencode`). Il ne lit ni ne copie jamais leurs jetons (voir CHOICES).
- **Clés API en option** (Anthropic, OpenAI, Google, xAI, OpenRouter, Brave, Tavily) : `hub-cli login <nom>`, rangées dans `%APPDATA%\hub-cli\secrets.json`, jamais dans le Brain.
- **Agents** : `hub-cli run "tâche" -m <modèle> --dir <dossier>`. Codex, Claude et OpenCode font le travail avec leurs vrais outils. Pour les modèles en clé API, hub-cli a sa propre boucle d'agent (lire, écrire, éditer, chercher, shell, web). `--readonly` = lecture seule (testé avec OpenCode et Codex), `--yolo` = tout autorisé. Sans option : écriture avec demande de confirmation.
- **Skills** : liste réelle avec `hub-cli skills`, familles regroupées en packs. `/adobe demande` fait choisir la spécialité utile ; `/<nom-du-skill> demande` reste disponible. `hub-cli skills sync` partage les skills compatibles avec OpenCode.
- **MCP** : `hub-cli mcp` (liste, tools, call, add, import, sync). Config partagée dans `%APPDATA%\hub-cli\mcp.json`. Serveurs : Blender, After Effects, Obsidian, graphify, Roblox, playwright, context7, treg, motion-ia-studio. À donner à OpenCode projet par projet avec `mcp sync --project <dossier> <serveur…>` (jamais en global : une copie complète des serveurs par session, plusieurs Go).
- **Économie de tokens** : outils MCP chargés à la demande (13 outils envoyés au modèle au lieu de ~140), « code mode » (`execute` : un script enchaîne plusieurs outils, seul le résultat revient), vieux résultats d'outils raccourcis, résumé automatique du contexte au-delà de 120 000 caractères, cache de prompt Anthropic.
- **Interface** (v0.4.0) : bannière avec logo en dégradé, ligne de séparation avec le nom du modèle, invite `❯`, animation d'attente, réponses en Markdown rendu (titres, puces, code encadré, citations), appels d'outils façon Claude (`●` outil, `⎿` résultat). Couleurs : `hub-cli theme` (8 thèmes : claude, grok, violet, ocean, sunset, rose, matrix, mono), `theme set <rôle> <couleur>` pour les tiennes (hex ou noms comme `orange`, `violet`), `/theme` dans le chat s'applique en direct. 7 rôles : accent, accent2, ok, warn, err, muted, text. `theme ascii on` pour un terminal sans caractères arrondis. Code dans `src/ui/`.
- **Historique** : un dossier par session dans `%APPDATA%\hub-cli\sessions\` (avec `CLAUDE.md` et `AGENTS.md` qui renvoient lire le Brain au 1er message), `hub-cli history [mot]` pour chercher, flèche haut dans le chat.
- **graphify** (0.9.124) installé avec `uv tool install graphifyy[mcp]` ; skill dans `~\.claude\skills\graphify` et `~\.codex\skills\graphify` ; serveur MCP branché. Commandes : `graphify update <dossier>`, `graphify query "..."`.
- **Blender 5.3** : add-on `mcp-for-blender` installé et activé, serveur MCP via `uvx --python 3.12 mcp-for-blender`. Il faut ouvrir Blender, panneau N, onglet « MCP for Blender », « Connect ».
- **After Effects** : serveur MCP `ae-bridge` qui enveloppe le pont existant `premiere-bridge/scripts/ae.mjs`.
- **Obsidian** : serveur MCP « filesystem » limité au coffre `Documents\Notes-Ferreol` (lire, écrire, chercher les notes).

## Current state
- Étapes 0 à 3 faites le 30/11/2026. Testé pour de vrai : modèles OpenCode et Codex, agents avec écriture, lecture seule, historique, code mode sur graphify + Obsidian, 9 serveurs MCP connectés.
- Le compte Claude avait un défaut de paiement constaté le 30/11 ; Ferreol utilise désormais sa clé Anthropic. Quand elle est enregistrée, les alias Claude passent par l’API.
- Pas encore testé en vrai : la boucle d'agent native avec une clé API (testée avec un faux serveur de modèle), After Effects ouvert, Blender ouvert avec l'add-on connecté.
- Recherche web des agents natifs : il faut une clé gratuite Brave (`hub-cli login brave`), DuckDuckGo bloque les robots.

## Where things are
- [CHOICES.md](CHOICES.md) : les choix et leurs raisons
- [ROADMAP.md](ROADMAP.md) : les tâches ouvertes
- [files/installer-le-profil.md](files/installer-le-profil.md) : la ligne à coller dans PowerShell pour la complétion par Tab
