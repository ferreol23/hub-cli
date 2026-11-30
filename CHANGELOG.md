# Changelog

Une entrée par version. Les dates sont celles de la création (tout a commencé le 30/11/2026).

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
