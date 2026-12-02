# Choix de hub-cli

## 2026-12-02 : indicateur d’attente façon Claude Code
- **Demande de Ferreol** : un petit indicateur tournant en bas quand le modèle réfléchit, finalement « comme sur Claude Code ».
- **Choix** : symbole étoilé qui tourne/pulse toutes les 100 ms, durée du tour en secondes, « Réflexion… » en attente puis « Rédaction… » lorsque le fournisseur transmet du texte en streaming. Aucun pourcentage inventé.
- **Rendu** : le compositeur garde la main sur l’écran ; seule la ligne modifiée est repeinte. Pause lors d’un menu externe, arrêt à la fin du tour et à la fermeture. Mode ASCII conservé ; `HUB_NO_SPINNER` garde un symbole fixe.
- **Tests Windows** : exécuter `npm test` et `test/terminal-smoke.py` séparément : les deux manipulent le presse-papiers réel et ne sont donc pas indépendants.

## 2026-12-02 : publication GitHub
- **Choix confirmé par Ferreol** : rendre `ferreol23/hub-cli` public pour permettre le téléchargement.
- **Vérification** : visibilité `PUBLIC` retournée par GitHub et page du dépôt accessible sans authentification.

## 2026-12-02 : packs, souris et stabilité du terminal
- **Demande de Ferreol** : une entrée par famille (Anima, Adobe, Angular…), qui installe les spécialités manquantes. `/adobe demande` laisse ensuite l’agent choisir les spécialités utiles parmi celles installées.
- **Chargement** : descriptions et chemins proposés au modèle ; lecture des `SKILL.md` pertinents avec ses outils. Les corps de tous les skills ne sont pas injectés ensemble. Les skills individuels restent appelables.
- **Regroupement** : frontières de noms, produits connus et signatures d’éditeur. Anima et animation restent distincts ; les préfixes génériques ne sont pas fusionnés arbitrairement.
- **Souris** : clic dans la palette `/` ou `@`, les choix de modèles/efforts et les sessions après F2. Au repos, la sélection de texte reste disponible ; `HUB_MOUSE=always` rend les sessions directement cliquables, `off` désactive le suivi.
- **Terminal** : les interfaces secondaires rendent le clavier au chat dans un `finally`. Le compositeur réactive aussi explicitement son entrée ; Ctrl+C annule F2 et les confirmations sans fermer la conversation.
- **Incident Windows confirmé** : quitter le navigateur avec `setRawMode(false)`, puis `pause()`, puis la sortie d’écran alternatif provoquait `write EPIPE`. La fermeture suspend maintenant l’entrée, attend le prochain tick, quitte l’écran alternatif puis restaure le mode précédent. Sonde comparative : ancien ordre en échec 4/6 fois, nouvel ordre 0/6 ; parcours complet et 16 scénarios passent avec Node direct puis le lanceur PowerShell installé.
- **Tests sur le PC** : Ferreol demande des vérifications réelles, mais sans fenêtres de test qui surgissent au milieu de son écran. Utiliser le ConPTY caché ; les processus auxiliaires sont lancés avec `windowsHide`.
- **Vrai PowerShell demandé ensuite** : pilote `test/powershell-window.py`, fenêtre dédiée sur le côté, touches Win32 adressées uniquement à sa console, HOME temporaire et captures de cette seule fenêtre. 22 contrôles réussis sur PowerShell 5.1.26100.10068 ; la sortie du chat restaure désormais l’écran avant que readline repasse le clavier en mode normal. Une commande exécutée dans PowerShell après `/exit` prouve le retour effectif au shell.

## 2026-11-30 : une seule commande publique
- **Choix** : `hub-cli` est la seule commande installée ; l'ancien alias `hub` est retiré.
- **Raison** : Ferreol veut une entrée unique qui ouvre l'application interactive.

## 2026-12-01 : interface de chat, sessions façon OpenCode
- **Choix** : garder la saisie directe et les commandes slash suggérées, dans l'esprit Claude Code ; `/resume` et `/sessions` ouvrent un sélecteur filtrable par projet, avec reprise et création de session.
- **Raccourcis** : Entrée reprend, Ctrl+N démarre une conversation, Échap revient au chat.
- **Raison** : éviter un écran d'accueil séparé tout en rendant les sessions faciles à retrouver et à gérer.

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

## 2026-11-30 : la bibliothèque de skills
- **Format** : `SKILL.md` est un standard ouvert (agentskills.io, repris par 26 à 46 outils dont Claude Code, Codex, Cursor, Gemini CLI, Copilot, OpenCode). Un skill installé une fois sert à tous.
- **Sources** : 44 dépôts GitHub vérifiés (existence, licence, nombre réel de `SKILL.md`) dans `catalog/sources.json`, ordre = priorité à la fusion (officiels d'abord). Chiffres réels, pas ceux du marketing : les registres annoncent de 425 000 à 4 millions de skills, mais ils comptent des dépôts avec forks et copies. Exemple mesuré : `antigravity-awesome-skills` a 10 154 fichiers `SKILL.md` mais 3 177 skills uniques.
- **Déduplication par nom** (le meilleur chemin gagne, les copies `plugins/`, `bundles/`, `.claude/`… perdent). Total : 9 619 uniques.
- **Méthode** : clone Git partiel (`--filter=blob:none` + sparse-checkout `**/SKILL.md`) pour l'index (88 Mo au lieu de 511 pour le plus gros dépôt), puis le dossier complet d'un skill seulement à l'installation.
- **Classement** : par mots-clés pondérés par leur rareté. Première version : 63 % des skills tombaient dans « agents » (les mots « agent », « skill », « workflow » sont partout). Corrigé : exactitude 21/22 sur des cas connus, « autres » à 9 %.
- **Refusé** : l'API de skills.sh (exige un jeton de projet Vercel) ; SkillsMP (pas d'API publique documentée). Leurs skills restent installables, car ce sont des dépôts GitHub : `hub-cli skills add owner/repo`.
- **Mode « slash seulement » par défaut** : Claude Code et OpenCode annoncent la description de TOUS les skills installés à chaque message. Installer des centaines de skills en mode automatique coûterait des milliers de tokens par tour. On ajoute `disable-model-invocation: true` : le skill reste appelable par `/nom`.
- **Sécurité** : un skill peut contenir des scripts et des consignes cachées. Contrôle avant installation (motifs connus) ; élevé = refusé, moyen = confirmation. Ce n'est pas un antivirus : relire un skill inconnu reste la vraie protection.
- **Jamais écraser un skill qui n'est pas à hub-cli** (reconnu par `.hub-skill.json`), jamais supprimer autre chose que ce qu'il a installé.
- **Licences** : hub-cli ne redistribue rien, il télécharge depuis GitHub à la demande. Certaines sources n'ont pas de licence déclarée ou sont en copyleft (GPL-3.0, CC-BY-SA) : la licence est affichée dans `skills info`.

## 2026-11-30 : les serveurs MCP ne vont plus dans la config globale d'OpenCode
- **Incident** : après avoir synchronisé 7 serveurs MCP dans `~\.config\opencode\opencode.json`, le PC s'est retrouvé avec 198 processus MCP et 6,9 Go de RAM utilisés sur 16 Go (il restait 1,9 Go libre).
- **Cause** : le service d'OpenCode lance **tous** les serveurs MCP de sa config pour **chaque session ouverte** (chaque dossier où j'ai lancé `opencode run`) et ne les ferme jamais : 12 sessions = 12 exemplaires de chaque serveur. Un rechargement (`opencode reload`) en relance un jeu de plus. Mon hypothèse de départ (« ce sont les sondes de `opencode mcp list` ») n'expliquait qu'une partie.
- **Fausse piste corrigée** : j'ai d'abord fermé « tous les exemplaires sauf le plus récent » : c'était faux (le plus récent n'est pas celui qui est connecté) et ça a coupé les connexions. Seule méthode sûre : tout fermer, puis un seul rechargement.
- **Décision** : `hub mcp sync` refuse sans option. `--project <dossier>` écrit dans `<dossier>\.opencode\opencode.json` (seuls les serveurs utiles à ce projet, un seul fichier écrit = un seul rechargement). `--global` reste possible mais déconseillé. `hub mcp unsync` retire (avec sauvegarde). `hub mcp cleanup` ferme tout ce qu'OpenCode a lancé puis recharge une fois.
- **Résultat** : retirer les serveurs de la config globale a suffi à ce qu'OpenCode ferme tout lui-même (198 processus → 1).
- hub-cli garde tous les serveurs dans son propre `mcp.json` : son agent natif en lance un exemplaire par tâche et le ferme (arbre de processus entier fermé avec `taskkill /T`).
- **Refusé** : `opencode mcp add` / `mcp list` pour synchroniser (chacun lance en plus un jeu de serveurs de test). On écrit le JSON directement.
