# Choix de hub-cli

## 2026-11-30 : passer par les CLI officielles, pas par les jetons du compte
- **Choix** : pour utiliser ses abonnements (Claude, ChatGPT), hub-cli lance les CLI officielles (`claude -p`, `codex exec`, `opencode run`), déjà connectées à son compte.
- **Raison** : un abonnement ne donne pas de clé API. Copier les jetons de connexion d'une CLI pour les rejouer ailleurs est contraire aux conditions d'Anthropic et d'OpenAI, et peut faire bloquer le compte.
- **Refusé** : lire `~\.claude` ou `~\.codex` pour réutiliser les jetons.

## 2026-11-30 : Node sans dépendance
- **Choix** : JavaScript ESM, Node 24, aucun paquet, aucun build.
- **Raison** : rien à recompiler ni à mettre à jour ; installation avec `npm link`.

## 2026-11-30 : nom et alias
- `hub-cli` (choix de Ferreol) et l'alias court `hub`.

## 2026-11-30 : un dossier par session
- Chaque session a son dossier (`%APPDATA%\hub-cli\sessions\AAAA-MM-JJ-HHMM-…`) avec `CLAUDE.md` et `AGENTS.md` qui renvoient vers `C:\brain\AGENTS.md`, comme dans Claude Code.
- `ask` (question rapide) tourne dans un dossier vide, sans lecture du Brain, pour rester rapide.

## 2026-11-30 : l'abonnement Claude est en défaut de paiement
- `claude -p` répond « payment is past due ». Rien n'a été touché côté facturation. Tant que ce n'est pas réglé, `claude/*` échoue : utiliser `codex/*`, `oc/*` ou une clé Anthropic.

## 2026-11-30 : lecture seule vraiment testée
- Une première version de `--readonly` laissait OpenCode écrire (le fichier a été créé). Corrigé avec l'agent `plan` d'OpenCode ; testé avec l'édition ET le shell, et avec Codex (sandbox `read-only`). Claude (`--permission-mode plan`) n'est pas testé : abonnement bloqué.
- Règle : une promesse de sécurité n'est vraie que si un test essaie de la casser.

## 2026-11-30 : graphify ne touche pas au CLAUDE.md global
- `graphify install` ajoute un bloc dans `~\.claude\CLAUDE.md`, qui est le pointeur vers le Brain (règle : n'y rien ajouter). Fichier restauré à l'identique depuis une sauvegarde. Le skill reste dans `~\.claude\skills\graphify` et se déclenche par sa description.
- Refusé : `graphify claude install --project` (écrit des hooks dans un projet) tant que Ferreol ne le demande pas.

## 2026-11-30 : économie de tokens
- **Choix** : chargement différé des outils MCP, « code mode », raccourcissement des anciens résultats, résumé automatique, cache de prompt Anthropic.
- « God mode » : fonction que je ne connais pas dans Claude ; Ferreol doit préciser ce qu'il veut dire avant qu'on l'ajoute.

## 2026-11-30 : recherche web
- DuckDuckGo renvoie un défi anti-robot (code 202) : jamais contourné. Recherche web par API avec clé gratuite (Brave ou Tavily), sinon `web_fetch` sur une URL précise.

## 2026-11-30 : MCP
- Blender : le Python de Codex (`Documents\Codex\tools\python`) n'existe plus, le serveur Blender de Codex est donc cassé. hub-cli utilise `uvx --python 3.12 mcp-for-blender` (paquet officiel, dépôt `ahujasid/mcp-for-blender`, MIT).
- Obsidian : serveur « filesystem » officiel limité au coffre, pas le plugin Local REST API (pas de clé à gérer).
- `mcp sync` ne copie pas vers OpenCode les serveurs qui ont un en-tête d'accès (treg, motion-ia-studio) sans `--all`.
- `desktop-commander` (échec npm) et `node_repl` (interne à l'appli Codex) désactivés.
- Les connecteurs du compte claude.ai (Gmail, Notion, Drive, Cloudflare…) ne sont pas sur le PC : impossibles à reprendre dans hub-cli.
