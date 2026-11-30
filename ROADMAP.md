# Roadmap hub-cli

- [x] Étape 0 : squelette, `models`, `accounts`, `login`, stockage des clés
- [x] Étape 1 : `ask`, `chat`, `sessions`, `resume`, dossier par session
- [ ] Étape 2 : `hub run "tâche" -m codex` (déléguer une vraie tâche à un agent, avec outils)
- [ ] Étape 3 : `compare` avec temps de réponse et coût estimé
- [ ] Étape 4 : `hub img`, `hub video`, `hub audio` (Higgsfield, ElevenLabs) avec le prix d'abord
- [ ] Étape 5 : alias de modèles, historique, confort
- [ ] Ferreol : régler l'abonnement Claude (paiement en retard) ; reconnecter Claude avant le 05-08/12 (`claude auth login`)
- [ ] Ferreol : créer une clé Gemini gratuite (Google AI Studio) si il veut Google, puis `hub login google`

## Ajouté le 30/11/2026
- [x] `hub-cli run` (agents), `history`, `skills` (+ `sync` vers OpenCode), `mcp`, code mode, économies de tokens
- [x] graphify installé, Blender / After Effects / Obsidian branchés en MCP
- [ ] Ferreol : coller la ligne de `files/installer-le-profil.md` dans PowerShell (complétion par Tab)
- [ ] Ferreol : `hub-cli login brave` (clé gratuite) pour la recherche web des agents natifs
- [ ] Ferreol : ouvrir Blender, panneau N, « MCP for Blender », « Connect », puis tester `hub-cli mcp call blender get_scene_info`
- [ ] Ferreol : préciser ce qu'il veut dire par « god mode »
- [ ] Tester la boucle native avec une vraie clé API (Anthropic ou OpenAI)
- [ ] Chat en mode agent (`/agent`) pour garder le contexte d'une tâche sur plusieurs messages
- [ ] Google Gemini dans la boucle d'agent (pas encore d'appel d'outils pour `google`)
- [ ] Étape 3 : `compare` avec temps et coût ; étape 4 : `hub img/video/audio` (Higgsfield, ElevenLabs)
- [ ] Passer `graphify update` en tâche régulière sur le Brain si utile
