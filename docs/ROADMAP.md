# Roadmap hub-cli

- [x] Étape 0 : squelette, `models`, `accounts`, `login`, stockage des clés
- [x] Étape 1 : `ask`, `chat`, `sessions`, `resume`, dossier par session
- [x] Étape 2 : `hub run "tâche" -m codex` (déléguer une vraie tâche à un agent, avec outils)
- [ ] Étape 3 : `compare` avec temps de réponse et coût estimé
- [ ] Étape 4 : `hub img`, `hub video`, `hub audio` (Higgsfield, ElevenLabs) avec le prix d'abord
- [ ] Étape 5 : alias de modèles, historique, confort
- [ ] Ferreol : régler l'abonnement Claude (paiement en retard) ; reconnecter Claude avant le 05-08/12 (`claude auth login`)
- [ ] Ferreol : créer une clé Gemini gratuite (Google AI Studio) si il veut Google, puis `hub login google`

## Ajouté le 30/11/2026
- [x] `hub-cli run` (agents), `history`, `skills` (+ `sync` vers OpenCode), `mcp`, code mode, économies de tokens
- [x] graphify installé, Blender / After Effects / Obsidian branchés en MCP
- [ ] Ferreol : coller la ligne de `docs/files/installer-le-profil.md` dans PowerShell (complétion par Tab)
- [ ] Ferreol : `hub-cli login brave` (clé gratuite) pour la recherche web des agents natifs
- [ ] Ferreol : ouvrir Blender, panneau N, « MCP for Blender », « Connect », puis tester `hub-cli mcp call blender get_scene_info`
- [ ] Ferreol : préciser ce qu'il veut dire par « god mode »
- [ ] Tester la boucle native avec une vraie clé API (Anthropic ou OpenAI)
- [ ] Chat en mode agent (`/agent`) pour garder le contexte d'une tâche sur plusieurs messages
- [ ] Google Gemini dans la boucle d'agent (pas encore d'appel d'outils pour `google`)
- [ ] Étape 3 : `compare` avec temps et coût ; étape 4 : `hub img/video/audio` (Higgsfield, ElevenLabs)
- [ ] Passer `graphify update` en tâche régulière sur le Brain si utile

## Prochain chantier (demandé le 30/11/2026) : la grande bibliothèque de skills
- [ ] Chercher les plus grandes bibliothèques de skills (Claude, Codex, Cursor, autres) : sources, tailles, licences
- [ ] Catalogue local classé par groupes (SEO, design, vidéo, code, marketing…), mis à jour par `hub skills catalog sync`
- [ ] `/add skills` (et `hub skills add`) : parcourir par groupe, sélectionner plusieurs skills, installer
- [ ] Un slash par skill : `/<nom-du-skill>` dans le chat, avec complétion par Tab
- [ ] Skills perso ou achetés : `hub skills add <dossier|zip|lien|owner/repo>`, `hub skills new`, et un outil pour que l'agent les télécharge lui-même
- [ ] Contrôle de sécurité avant installation (scripts, appels réseau, commandes dangereuses)
- [ ] Plus de fonctions façon Claude Code : commandes slash perso, `@fichier`, `!commande`, `/compact`, `/status`, `/cost`, `/init`, sous-agents, mode plan
- [ ] Attention mémoire : les skills installés sont listés à chaque tour par Claude/OpenCode ; installer par sélection, pas en bloc
