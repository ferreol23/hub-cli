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
| **Skills installés** | `/skills` : skills Claude, Codex et skills fournis par les plugins Claude. Les spécialités d’un produit sont regroupées : `/adobe ta demande`, `/anima ta demande`, etc. L’agent lit la spécialité pertinente parmi les skills installés du pack. |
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
# Prise en main du chat 0.7

Lance `hub-cli`, puis écris ton message. Tape `/` pour afficher les commandes : ↑↓ déplace la sélection, les lettres filtrent la liste, Entrée valide et Tab complète. Tape `@` pour les outils locaux et les serveurs MCP configurés. Les services externes gardent leurs propres prérequis de connexion.

| Action | Dans le chat |
|---|---|
| Choisir un modèle, puis son effort si disponible | `/model` ; Échap revient sans appliquer le choix inachevé |
| Reprendre ou renommer | `/sessions`, `/rename Nouveau titre` |
| Changer de projet ou afficher son chemin | `/cd "C:\mon projet"`, `/pwd` |
| Choisir un skill | `/adobe`, `/skills` ou `/<skill> ta demande` |
| Vérifier les droits ou la taille du contexte | `/permissions`, `/context` |
| Voir le résumé des modifications suivies par Git | `/diff` |
| Essayer une piste sans modifier la conversation d’origine | `/fork Autre piste` |
| Retrouver un passage, le fichier Markdown ou un diagnostic | `/find texte`, `/export`, `/doctor` |

La consommation affichée correspond aux compteurs effectivement reçus. Le contexte est une estimation ; le coût n’apparaît en dollars que si le fournisseur communique un montant. `/admin` ouvre une nouvelle session Windows en lecture seule après confirmation UAC ; les droits d’une session ordinaire ne changent pas.

### Packs de skills

Dans `/add skills`, une entrée de produit regroupe ses spécialités (par exemple Anima ou Adobe). Installer un pack installe les membres manquants ; chaque membre conserve son contrôle et son résultat d’installation. Les compétences locales After Effects et Premiere appartiennent aussi au pack Adobe. Un pack ne télécharge pas automatiquement les skills absents quand on l’appelle dans le chat.

Dans le chat, `/adobe anime mon logo` présente à l’agent les descriptions et les chemins des spécialités installées. Il choisit les fichiers `SKILL.md` utiles et les lit avant de travailler. Les consignes de toutes les spécialités ne sont pas chargées à chaque demande. Les commandes individuelles restent utilisables par leur nom exact.

### Souris et annulation

Clique sur une ligne dans les palettes `/` et `@`, les choix de modèle/effort, ou les sessions après F2. Au repos, le terminal garde la sélection de texte normale. `HUB_MOUSE=always` active aussi les clics directs sur les sessions ; `HUB_MOUSE=off` désactive les clics. Dans un menu qui capture la souris, Windows Terminal permet la sélection avec Shift+glisser.

Ctrl+C annule une confirmation d’outil ou la liste F2 ; Échap revient aussi à la saisie. `/exit` quitte le chat. Les tests Windows se lancent avec `python test/terminal-smoke.py` dans un pseudo-terminal caché et des données temporaires.

Pour une validation visuelle dans une vraie fenêtre Windows PowerShell : `python test/powershell-window.py` (Python avec Pillow et `hub-cli` installé via `npm link`). Ce test ouvre une fenêtre dédiée sur le côté, utilise des skills locaux de test et vérifie aussi le retour au shell après `/exit`. Captures et résultats restent dans `%LOCALAPPDATA%\Temp\opencode\hub-powershell-window-*`.

### API locale

`hub-cli serve` écoute uniquement `127.0.0.1`, port `4317` (`HUB_API_PORT` pour le changer). Fournis `HUB_API_TOKEN` via ton environnement (secret aléatoire d’au moins 32 caractères). Chaque requête exige `Authorization: Bearer <token>`. Le serveur n’est pas démarré par le chat.

| Route | Réponse |
|---|---|
| `GET /v1/models` | Modèles autorisés par `HUB_API_MODELS` (identifiants séparés par des virgules) |
| `GET /v1/sessions` | Identifiant, titre, dernière activité et modèle de chaque session locale |
| `POST /v1/chat` | JSON `{"model":"fournisseur/modèle","messages":[{"role":"user","content":"Bonjour"}]}` → texte et utilisation rapportée |

La liste de modèles HTTP est vide par défaut. Le choix d’un modèle facturé dans cette liste autorise des appels facturables à travers l’API. L’API ne donne pas accès au shell ni aux outils fichiers. Pour vérifier sans clé fournisseur : `npm test`. Pour le parcours clavier sous Windows avec Python : `python test/terminal-smoke.py`.
