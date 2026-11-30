# Changelog

Une entrée par version. Les dates sont celles de la création (tout a commencé le 30/11/2026).

## 0.4.1 : dépôt dédié et MCP maîtrisés (30/11/2026)
- Dépôt dédié `ferreol23/hub-cli` (privé), avec l'historique des 3 premiers commits ; le Brain ne garde qu'un index.
- `hub mcp sync` : refuse sans option, `--project <dossier> [serveur…]` écrit la config d'un projet, `--global` possible mais déconseillé. Écrit le JSON directement (plus d'appel à `opencode mcp add/list`).
- Nouveau : `hub mcp unsync` (retire avec sauvegarde) et `hub mcp cleanup` (ferme tout ce qu'OpenCode a lancé, puis recharge une fois ; `--dry`, `--no-reload`).
- Correction : le client MCP ferme maintenant tout l'arbre de processus sous Windows (le Python de graphify restait en mémoire).
- Cause de l'incident (198 processus, 6,9 Go) expliquée dans `docs/CHOICES.md`.

## 0.4.0 : l'interface (30/11/2026)
- Bannière avec logo en dégradé, ligne de séparation avec le nom du modèle, invite `❯`, animation d'attente.
- Réponses rendues en Markdown (titres, puces, gras, code encadré, citations).
- Appels d'outils des agents façon Claude (`●` outil, `⎿` résultat), confirmation annoncée avant la question.
- 8 thèmes (claude, grok, violet, ocean, sunset, rose, matrix, mono), couleurs personnalisables (`theme set`), `/theme` en direct, mode ASCII.

## 0.3.0 : MCP, économie de tokens, outils (30/11/2026)
- Client MCP (stdio + HTTP), config partagée, import depuis Claude et Codex, `mcp sync` vers OpenCode.
- Serveur MCP After Effects (enveloppe le pont `ae.mjs`), Blender (`mcp-for-blender`), Obsidian, graphify.
- Chargement différé des outils MCP, « code mode » (`execute`), compaction du contexte, cache de prompt Anthropic.
- `hub run` (agents, 3 niveaux de permission), `hub history`. `--readonly` testé avec OpenCode et Codex.

## 0.2.0 : skills (30/11/2026)
- 207 skills (Claude + Codex + plugins), `@id` pour les charger, `skills sync` vers OpenCode.

## 0.1.0 : les bases (30/11/2026)
- `models`, `accounts`, `login`, `ask`, `chat`, `sessions`, `resume`. Comptes via `codex`, `claude`, `opencode`. Clés API en option.
- Un dossier par session avec `CLAUDE.md` et `AGENTS.md` qui renvoient lire le Brain.
