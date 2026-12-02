# Changelog

Une entrée par version. Les dates sont celles de la création (tout a commencé le 30/11/2026).

## En cours : confort et stabilité (02/12/2026)
- Attente façon Claude Code : petit symbole animé en bas, durée écoulée et « Rédaction… » pendant la réponse en streaming. Seule la ligne d’activité est rafraîchie ; pause dans les menus et arrêt au retour à la saisie.
- Packs de skills par produit : installation de toutes les spécialités manquantes ; `/adobe demande` propose à l’agent les spécialités installées pour choisir les consignes utiles.
- Souris dans les palettes `/` et `@`, les menus de choix et la liste des sessions après F2.
- Correction des retours de bibliothèque et de saisie masquée : clavier restauré au chat, annulation des confirmations et de F2 sans quitter.
- Correction de `write EPIPE` sous Windows à la fermeture du navigateur de skills ; installation, annulation, refus et acceptation vérifiés dans un ConPTY caché avec le lanceur PowerShell installé.
- Fermeture du chat : l’écran principal est restauré avant le clavier de readline. Test dans une vraie fenêtre PowerShell 5.1 : 22 contrôles réussis, dont `/exit` puis une nouvelle commande PowerShell.
- Processus auxiliaires sans nouvelle fenêtre Windows.
- Sessions visibles en haut, messages horodatés, saisie multiligne, Ctrl+V et `/copy`.
- Noms des modèles sans doublon ; clé Anthropic prioritaire sur les alias Claude ; choix « actuel » distinct du curseur.

## 0.7.0 : choisir au clavier (01/12/2026)
- Saisie en bas, session nommée par projet, historique consultable avec Pg↑/Pg↓, F redessiné. `/` filtre les commandes et les skills ; `@` recherche les outils.
- `/model` ouvre les modèles du fournisseur actuel puis les efforts disponibles. Les autres fournisseurs restent accessibles depuis la liste. La session garde ses choix et les annonces de changement.
- `/cd`, `/pwd`, `/diff`, `/permissions`, `/rename` et domaines de skills. Le chat des fournisseurs avec appels d’outils peut lire et modifier les fichiers.
- Contexte estimé distinct des tokens API mesurés. Fenêtre connue pour les modèles décrits par les métadonnées ; aucun prix inventé.
- `hub-cli serve` expose une API JSON locale authentifiée. Le chat HTTP utilise uniquement les modèles API explicitement autorisés.

## 0.6.0 : l’espace de travail interactif (30/11/2026)
- `hub-cli` est la seule commande installée ; l’aide et les exemples utilisent le nom canonique.
- Interface grise avec barre de saisie, suggestions slash et icône F pixelisée en relief.
- L’aide en bas de la saisie explique les commandes et fichiers ; `/` affiche les suggestions au fil de la frappe.
- `/resume` et `/sessions` ouvrent le sélecteur de conversations du projet ; Entrée reprend, Ctrl+N crée une session, Échap revient.
- Le modèle et le dossier de travail du projet sont conservés à la reprise ; l’estimation de contexte ne prétend pas connaître la fenêtre du fournisseur.
- Modes `/plan`, confirmations et sous-agents ; dossier du projet conservé séparément du dossier de session.
- Suite de tests exécutable avec `npm test`.

## 0.5.0 : la bibliothèque de skills (30/11/2026)
- **Catalogue de 9 619 skills uniques** classés en 15 groupes (SEO, marketing, design, vidéo, code, DevOps, données, sécurité, documents, écriture, business, science, mobile & jeux, agents, autres), tirés de **44 dépôts GitHub vérifiés** : officiels (Anthropic, OpenAI, Microsoft, Stripe, Cloudflare, Hugging Face…), curatés et méga-collections. 21 374 fichiers lus, 11 755 doublons fusionnés.
- `hub skills catalog sync` (clones partiels : seuls les `SKILL.md`, ~3 min), `catalog` (statistiques par groupe), `catalog sources`, `catalog add-source owner/repo`, `catalog reindex`.
- `hub skills browse` et `/add skills` dans le chat : navigateur plein écran (groupes → liste filtrable → cases à cocher → installation en lot).
- `hub skills search`, `info`, `add`, `remove`, `installed`, `new`. `add` accepte un id du catalogue, un dossier, un `.zip`/`.tar.gz`, un lien (archive ou `SKILL.md`) ou `owner/repo[/chemin][@ref]` (donc aussi tout ce qu'on trouve sur skills.sh ou SkillsMP). Skills perso ou achetés : même commande.
- **Un slash par skill** : `/seo-audit …` dans le chat, complétion par Tab. Les skills installés sont en mode « slash seulement » (`disable-model-invocation`) : aucun token consommé tant qu'on ne les appelle pas ; `--auto` pour les laisser au modèle.
- **Contrôle de sécurité avant installation** : repère téléchargement-exécution, lecture de clés SSH/AWS, jetons envoyés dehors, consignes cachées, binaires, scripts. Risque élevé refusé (`--force-risky` pour passer outre), moyen demande confirmation (`--yes`).
- L'agent peut chercher et installer lui-même (`skill_search`, `skill_install`) ; le contrôle de sécurité ne peut pas être contourné par l'agent.
- Installation dans `~\.agents\skills\<id>` (lu par OpenCode) + lien vers Claude, et `--for codex,cursor`. Désinstallation par la corbeille, seulement pour ce que hub-cli a installé.
- Les listes acceptent virgules ou espaces (PowerShell transforme `a,b` en deux arguments).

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
