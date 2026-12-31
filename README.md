# Rendormi

Rendormi est le journal de sommeil qu'une consultante partage avec les familles qu'elle suit. Elle l'installe elle-même sur son propre compte Cloudflare : l'app, l'adresse et les données sont à elle.

Prototype. À n'utiliser qu'avec des données inventées, voir [Ce qui manque](#ce-qui-manque).

## Essayer

Il faut [Bun](https://bun.sh). Rien d'autre à créer ni à configurer.

```bash
bun install
bun run installe
```

Ouvrez `http://localhost:4600`, écrivez un nom de cabinet, cochez la case des conditions de Cloudflare, puis « Essayer une heure, sans compte ». Environ deux minutes plus tard, la page donne le bouton qui ouvre l'app. Cloudflare efface tout au bout d'une heure.

Pour travailler sur l'app sans Cloudflare, `bun run dev` la lance sur l'ordinateur. Le lien d'ouverture attend alors une empreinte dans `CLAIM`, comme le fait [`test/server.ts`](test/server.ts).

## Ce que fait l'app

- La consultante a une page avec toutes ses familles. Elle en ajoute une avec le prénom de l'enfant et ceux des parents, et reçoit un lien par parent à leur envoyer.
- Chaque famille a son journal : nuits, siestes, réveils, repas, consignes, documents, messages, notes vocales. Il s'installe sur l'écran d'accueil et marche sans réseau.
- Une famille d'exemple, inventée, permet de montrer l'app sans rien dévoiler.
- La consultante peut refaire un lien perdu, effacer une famille avec tout son journal, ouvrir l'app sur un autre appareil, et déconnecter d'un coup un téléphone perdu.
- Une nouvelle version s'installe à la même adresse, sans perdre les journaux ni déconnecter personne. Si elle ne démarre pas, l'ancienne revient.

## Comment c'est fait

```mermaid
flowchart LR
  page["Page d'installation"] -->|"installe, puis met à jour"| app
  subgraph compte["Compte Cloudflare de la consultante"]
    app["Un Worker et ses fichiers"] --> cabinet["Cabinet : appareils, liste des familles"]
    app --> f1["Famille 1 : journal et documents"]
    app --> f2["Famille 2 : journal et documents"]
  end
  parents["Téléphones des parents"] --> app
  coach["Téléphone de la consultante"] --> app
```

| Dossier | Contenu |
|---|---|
| `src/app` | L'app dans le téléphone (Preact). `practice.tsx` est la page de la consultante. |
| `src/worker` | Le serveur. `practice.ts` tient le cabinet, `family.ts` une famille. |
| `src/installer` | La page d'installation et ce qui travaille derrière. |
| `src/shared` | Les règles communes au téléphone et au serveur. |
| `migrations` | Les étapes de la base. Chaque famille les passe à sa première ouverture. |

Trois choix à connaître avant de modifier :

- **Une base par famille.** Chaque famille est un Durable Object SQLite à part, verrouillé dans l'Union européenne. Aucune requête ne peut en lire deux. L'adresse, le cookie et la mémoire du téléphone sont aussi séparés, par `/f/<id>/`.
- **Aucun secret à installer.** L'installation et chaque mise à jour donnent un lien d'ouverture à usage unique. L'app n'en reçoit que l'empreinte. C'est aussi le chemin de retour après un téléphone perdu.
- **La page d'installation ne garde rien.** Elle ne voit aucune famille, et l'autorisation de Cloudflare est rendue à la fin. Si elle disparaît, les apps installées continuent.

## Installation sur un vrai compte

Le bouton « Installer sur mon compte » s'allume quand la page est enregistrée auprès de Cloudflare comme client OAuth public, ce qui demande un nom de domaine vérifié. Elle lit alors :

| Variable | Rôle |
|---|---|
| `CLOUDFLARE_OAUTH_ID` | Le numéro du client. Absent : seul l'essai est proposé. |
| `CLOUDFLARE_OAUTH_SECRET` | Son secret, si Cloudflare en donne un. |
| `CLOUDFLARE_OAUTH_SCOPES` | Les droits demandés, séparés par des espaces. |
| `ORIGIN` | L'adresse publique de la page. Les apps y cherchent leurs nouvelles versions. |
| `PORT` | 4600 par défaut. |

`ENGINES`, lue par `bun run build`, est l'adresse des modèles de transcription. Absente : l'app ne propose pas la transcription des notes vocales.

## Vérifier

```bash
bunx playwright install chromium webkit   # la première fois
bun run check                    # types, puis toutes les suites
bun run essai                    # sur un vrai compte prêté par Cloudflare
```

`bun run essai` installe, fait noter un parent, met à jour, puis envoie exprès une version cassée. Le lancer revient à accepter les conditions de Cloudflare, qui n'accorde que peu de ces comptes par heure : tant qu'il vit, le même est réutilisé.

## Limites du compte gratuit

- 100 000 requêtes par jour, 5 Go de journaux et de documents.
- Un journal ouvert demande des nouvelles toutes les 3 secondes. À 80 minutes d'écran par famille et par jour, cela permet environ 20 familles. C'est un calcul, pas une mesure.
- L'adresse en `workers.dev` convient à un essai. Cloudflare conseille un nom de domaine pour un usage professionnel, et en changer oblige les familles à réinstaller l'app.

## Ce qui manque

Avant une première vraie famille :

- l'information des parents et le recueil de leur accord ;
- l'effacement définitif d'un texte isolé, aujourd'hui seulement masqué ;
- l'export et la sauvegarde d'un journal.

Avant une première vente :

- le nom de domaine, l'enregistrement auprès de Cloudflare et un hébergement pour la page d'installation ;
- le paiement et la licence ;
- une adresse publique pour les modèles de transcription.
