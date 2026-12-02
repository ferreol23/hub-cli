# Roadmap hub-cli

- [x] Étape 0 : squelette, `models`, `accounts`, `login`, stockage des clés
- [x] Étape 1 : `ask`, `chat`, `sessions`, `resume`, dossier par session
- [x] Étape 2 : `hub-cli run "tâche" -m codex` (déléguer une vraie tâche à un agent, avec outils)
- [ ] Étape 3 : `compare` avec temps de réponse et coût estimé
- [ ] Étape 4 : `hub img`, `hub video`, `hub audio` (Higgsfield, ElevenLabs) avec le prix d'abord
- [ ] Étape 5 : alias de modèles, historique, confort
- [ ] Ferreol : régler l'abonnement Claude (paiement en retard) ; reconnecter Claude avant le 05-08/12 (`claude auth login`)
- [ ] Ferreol : créer une clé Gemini gratuite (Google AI Studio) si il veut Google, puis `hub-cli login google`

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
- [x] Chercher les plus grandes bibliothèques de skills : 44 dépôts vérifiés, 9 619 skills uniques
- [x] Catalogue local classé par groupes, mis à jour par `hub-cli skills catalog sync`
- [x] `/add skills` et `hub-cli skills browse` : parcourir par groupe, cocher, installer
- [x] Un slash par skill : `/<nom-du-skill>` dans le chat, avec complétion par Tab
- [x] Skills perso ou achetés : `hub-cli skills add <dossier|zip|lien|owner/repo>`, `hub-cli skills new`, outils `skill_search` / `skill_install` pour l'agent
- [x] Contrôle de sécurité avant installation
- [x] Mode « slash seulement » par défaut pour ne pas gonfler les tokens
- [ ] Mise à jour des skills installés (`hub-cli skills update`) : comparer le SHA enregistré avec celui du dépôt
- [x] Navigateur `/add skills` : rendu inspecté dans conhost ; installation réelle de fixtures locales et retour au chat vérifiés dans ConPTY, y compris via le lanceur PowerShell installé.
- [x] Retour de bibliothèque après installation, annulation, refus et acceptation : plus de fermeture dans les scénarios ConPTY testés le 02/12.
- [ ] Plus de sources : ajouter des dépôts avec `hub-cli skills catalog add-source owner/repo`
- [ ] Plus de fonctions façon Claude Code : commandes slash perso (`~\.claude\commands`), `@fichier`, `!commande`, `/compact`, `/status`, `/cost`, `/init`, sous-agents, mode plan

## Interface et OpenCode (30/11/2026)
- [x] App interactive `hub-cli`, thème gris, barre de saisie et F pixelisé en relief
- [x] Sélecteur de sessions filtrable au clavier ; reprise et estimation de contexte sans fenêtre inventée
- [x] 94 skills compatibles déjà partagés dans OpenCode (`skills sync` : tous présents, chemin déclaré)
- [ ] Vérifier le rendu et les raccourcis dans Windows Terminal
- [ ] Examiner des plugins conçus pour OpenCode ; les plugins Claude ne sont pas importables tels quels

## 0.7 · Découverte au clavier
- [x] `/` et `@` filtrables au clavier, choix modèle → effort, sessions nommées et changement de projet.
- [x] Test ConPTY Windows isolé : navigation, sélection, reprise, redimensionnement, création et sortie sans appel de modèle.
- [x] API locale explicite et authentifiée ; tests du chat HTTP avec fournisseur simulé.

## Confort et stabilité (02/12/2026)
- [x] Indicateur d’attente façon Claude Code en bas : animation, secondes écoulées, état de streaming, pause et arrêt. 111 tests Node verts ; parcours ConPTY complet et 16 scénarios verts (exécutés séparément des tests de presse-papiers).
- [x] Packs par produit dans la bibliothèque et les skills installés ; routage `/adobe demande` vers les descriptions et chemins utiles.
- [x] Installation partielle et recherche d’un membre sans couper le pack au plafond de résultats.
- [x] Clics sur sessions après F2, palettes et choix ; vérifiés dans conhost avec messages souris Windows ciblés, captures conservées dans le dossier temporaire.
- [x] Reprise explicite de l’entrée au retour au compositeur ; Ctrl+C dans F2 ne quitte plus le chat.
- [x] Annuler une confirmation par Ctrl+C ou Échap refuse l’action sans fermer readline ; tests de la commande suivante.
- [x] Fenêtres auxiliaires masquées ; tests suivants dans un ConPTY caché, à la demande de Ferreol.
- [x] `write EPIPE` après la bibliothèque corrigé par l’ordre de restauration du terminal. 109 tests Node verts ; parcours Windows complet et 16 scénarios verts en lancement direct et PowerShell.
- [x] À la demande de Ferreol, nouveau passage dans une vraie fenêtre PowerShell 5.1 (hors ConPTY) : 22 contrôles, captures ciblées, installation de pack, refus/acceptation, erreurs et annulations. `/exit` rend la main à un PowerShell qui accepte la commande suivante. 110 tests Node verts après correction de l’ordre de fermeture du chat.
- [ ] Validation d’une demande `/adobe` avec un fournisseur réel : routage et lecture ciblée testés avec fournisseur simulé.
