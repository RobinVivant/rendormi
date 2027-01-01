# Rendormi

Rendormi est le journal de sommeil qu'une conseillère partage avec les familles qu'elle suit. Elle l'installe elle-même sur son propre compte Cloudflare : l'app, l'adresse et les données sont à elle.

Le [site d'installation](https://rendormi.com) et les modèles de transcription sont en ligne, les ventes sont fermées. À n'utiliser qu'avec des données inventées, voir [Ce qui manque](#ce-qui-manque).

## Essayer

Il faut [Bun](https://bun.sh). Rien d'autre à créer ni à configurer.

```bash
bun install
bun run installe
```

Ouvrez `http://localhost:4600`, écrivez un nom de cabinet, cochez la case des conditions de Cloudflare, puis « Essayer une heure, sans compte ». Environ deux minutes plus tard, la page donne le bouton qui ouvre l'app. Cloudflare efface tout au bout d'une heure.

Pour travailler sur l'app sans Cloudflare, `bun run dev` la lance sur l'ordinateur. Le lien d'ouverture attend alors une empreinte dans `CLAIM`, comme le fait [`test/server.ts`](test/server.ts).

## Ce que fait l'app

- La conseillère a une page avec toutes ses familles. Elle en ajoute une avec le prénom de l'enfant et ceux des parents, et reçoit un lien par parent à leur envoyer.
- L'app parle de chaque enfant au féminin ou au masculin : « Elle s'endort », « Réveillée ». La conseillère le choisit en ajoutant la famille et peut le changer depuis sa fiche. Tout texte qui s'accorde passe par `src/shared/child.ts`.
- Chaque famille a son journal : nuits, siestes, réveils, repas, consignes, documents, messages, notes vocales. Il s'installe sur l'écran d'accueil et marche sans réseau.
- Une famille d'exemple, inventée, permet de montrer l'app sans rien dévoiler.
- La conseillère peut refaire un lien perdu, effacer une famille avec tout son journal, ouvrir l'app sur un autre appareil, et déconnecter d'un coup un téléphone perdu.
- Une nouvelle version s'installe à la même adresse, sans perdre les journaux ni déconnecter personne. Si elle ne démarre pas, l'ancienne revient. L'app en annonce la nouveauté principale, et la page de mise à jour montre tout ce qui a changé depuis la version installée.
- Le journal d'une famille s'exporte dans un fichier Excel lisible. La conseillère peut le corriger, puis l'importer.
- Un parent ou la conseillère écrit depuis l'app : un problème, une idée ou un avis. Le message arrive sur la page d'administration, sans rien du journal.

## Comment c'est fait

```mermaid
flowchart LR
  subgraph nous["Notre compte Cloudflare"]
    page["Site : achat, licence, installation"]
    modeles["Modèles de transcription"]
  end
  paypal["PayPal"] --> page
  page -->|"installe, puis met à jour"| app
  subgraph compte["Compte Cloudflare de la conseillère"]
    app["Un Worker et ses fichiers"] --> cabinet["Cabinet : appareils, liste des familles"]
    app --> f1["Famille 1 : journal et documents"]
    app --> f2["Famille 2 : journal et documents"]
  end
  parents["Téléphones des parents"] --> app
  coach["Téléphone de la conseillère"] --> app
  modeles -->|"téléchargés une fois"| parents
  modeles -->|"téléchargés une fois"| coach
```

| Dossier | Contenu |
|---|---|
| `src/app` | L'app dans le téléphone (Preact). `practice.tsx` est la page de la conseillère. |
| `src/worker` | Le serveur. `practice.ts` tient le cabinet, `family.ts` une famille. |
| `src/site`, `site` | Le site : la page, l'achat, les licences, et le suivi de chaque installation. |
| `src/demo`, `demo` | La démonstration : la vraie app et son vrai serveur, dans le navigateur du visiteur. |
| `src/installer` | Poser l'app sur un compte Cloudflare, vérifier qu'elle marche, revenir en arrière sinon. |
| `src/listen`, `modeles` | La transcription dans le téléphone, et l'adresse publique de ses modèles. |
| `src/shared` | Les règles communes au téléphone et au serveur. |
| `migrations` | Les étapes de la base. Chaque famille les passe à sa première ouverture. |

Trois choix à connaître avant de modifier :

- **Une base par famille.** Chaque famille est un Durable Object SQLite à part, verrouillé dans l'Union européenne. Aucune requête ne peut en lire deux. L'adresse, le cookie et la mémoire du téléphone sont aussi séparés, par `/f/<id>/`.
- **Aucun secret à installer.** L'installation et chaque mise à jour donnent un lien d'ouverture à usage unique. L'app n'en reçoit que l'empreinte. C'est aussi le chemin de retour après un téléphone perdu.
- **Le site ne voit aucune famille.** L'autorisation de Cloudflare est rendue dès que l'installation est finie, et le lien d'ouverture s'efface une heure après. S'il disparaît, les apps installées continuent.

## Se connecter

La conseillère n'a pas à retenir l'adresse de son app. Sur `rendormi.com`, « Se connecter » demande son visage, son empreinte ou le code de son appareil, puis ouvre son app.

C'est une clé d'accès (*passkey*). L'app et le site disent « ta clé » ou « votre clé ». Elle se crée à la fin de l'installation, ou depuis l'app avec « Créer ma clé ». Une mise à jour garde celle qui existe et n'en demande pas d'autre. Voici comment elle marche :

1. Le site fait créer la clé (`site/page/acces.js`). Elle contient l'adresse de l'app, en clair.
2. L'app reçoit la moitié publique avec un lien d'ouverture (`src/worker/practice.ts`).
3. À la connexion, l'appareil signe une question datée. Le site envoie la réponse à l'app, qui la vérifie seule (`src/worker/pass.ts`). Une réponse ne sert qu'une fois, dans les cinq minutes.

Le site conduit donc à l'app sans pouvoir l'ouvrir. Si tout est perdu, « Passer par Cloudflare » refait une mise à jour, qui donne un nouveau lien d'ouverture et propose une nouvelle clé.

Dans l'app, « Mes appareils » liste ceux où le cabinet est ouvert (`src/app/devices.tsx`). Le nom vient du navigateur (`src/shared/device.ts`) et sert seulement à s'y retrouver. Chacun se déconnecte seul. En cas de vol, une case supprime aussi les clés. « Ajouter un appareil » montre un carré à viser : c'est un lien à usage unique, valable 24 heures, dessiné par le serveur de la conseillère.

Quand le navigateur connaît déjà une app, ou que sa licence a déjà servi (`POST /licence`), l'accueil dit « Votre app est déjà installée » et l'ouvre, au lieu de proposer une installation.

Un navigateur ne garde qu'une identité par famille. Quand la conseillère y essaie le lien d'un parent, un bandeau lui rend sa vue, et sa liste de familles l'ouvre toujours à son nom.

## Le journal dans Excel

Les réglages d'une famille proposent « Exporter » aux parents et à la conseillère, et « Importer un fichier » à elle seule. Le fichier se fait et se lit sur l'appareil : il ne passe jamais par `rendormi.com`.

- `src/shared/xlsx.ts` écrit et relit le format `.xlsx`. `src/shared/book.ts` range le journal en feuilles, puis compare un fichier au journal.
- `GET /api/export` donne tout le journal. Les écrans, eux, s'arrêtent à 200 jours.
- `POST /api/import` refuse les parents. Il ajoute et corrige, n'efface rien et n'envoie aucune notification.
- La colonne « Référence » relie une ligne à sa saisie. Sans elle, l'app cherche une saisie du même genre à la même minute.
- Les photos, les PDF et les enregistrements n'y sont pas, seulement leur liste.

## Administration

`rendormi.com/admin` liste les conseillères, leurs licences et les paiements. On y offre, remplace, déplace ou arrête une licence, et on y efface une fiche. Elle s'ouvre avec une clé d'accès à part. La première se crée avec un lien à usage unique, valable un jour :

```bash
bun scripts/licence.ts acces
```

### Les messages reçus de l'app

« Écrire un message » se trouve dans les réglages d'une famille et dans « Mon app » chez la conseillère. Le message suit ce chemin :

1. L'app l'envoie à son propre serveur, qui ajoute le rôle de la personne et la version (`src/worker/letter.ts`).
2. Ce serveur le passe à `rendormi.com/message`, avec la clé `LETTER_KEY` que l'installateur lui a donnée. Chaque mise à jour la change.
3. Le site reconnaît l'app à cette clé, dont il garde seulement l'empreinte (`src/site/sales.ts`). Une app inconnue, ou dont la fiche est effacée, est refusée.

`src/shared/letter.ts` liste tout ce qui part. N'y ajoutez rien qui vienne d'un journal : la page de confidentialité le promet. Une app envoie quarante messages par jour au plus, et chacun s'efface au bout d'un an.

## Paiement et licences

L'achat se fait une fois, sur la page de PayPal. Le site ne charge rien de PayPal et ne voit ni carte ni compte.

1. « Acheter » crée une commande chez PayPal. La licence attend dans le navigateur de l'acheteuse.
2. Au retour, le site demande à PayPal si l'argent est là. La licence n'existe qu'à partir de ce moment.
3. La première installation attache la licence à un compte Cloudflare. Les mises à jour sur ce compte ne demandent plus rien.
4. Un remboursement complet arrête les installations et les mises à jour. L'app déjà installée continue.

Pour chaque vente, le site garde un numéro, un montant, la somme reçue, des dates, l'e-mail du compte PayPal et l'empreinte de la licence. Pour chaque app installée : le nom du cabinet, l'e-mail, l'adresse, la version et les dates. Rien sur les familles.

Le registre se tient sur la page d'administration, ou depuis notre ordinateur avec la clé de `~/.secrets/rendormi-registre` :

```bash
bun scripts/licence.ts                          # toutes les licences
bun scripts/licence.ts offre "Pilote"           # une licence offerte
bun scripts/licence.ts remplace RDM-2026-…      # une autre à la place d'une licence perdue
bun scripts/licence.ts deplace RDM-2026-…       # la même chose, pour un autre compte Cloudflare
bun scripts/licence.ts arrete RDM-2026-…        # plus d'installation ni de mise à jour
```

`SITE` indique le site à interroger, `https://rendormi.com` par défaut.

## Mettre en ligne

Trois Workers sur notre compte : `rendormi.com`, `demo.rendormi.com` et `modeles.rendormi.com`. Le domaine est loué chez Porkbun et géré chez Cloudflare. Ces commandes attendent `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID`.

**Les modèles**, 612 Mo en 26 morceaux. Ce sont des fichiers statiques : Cloudflare ne compte ni leurs requêtes ni leur volume.

```bash
bun scripts/modeles.ts recupere    # depuis la version « modeles » de ce dépôt
bun run modeles
```

**Le site**, qui transporte l'app, **et la démonstration**. La commande donne à l'app l'adresse des modèles, par `ENGINES`. Sans elle, l'app ne propose pas la transcription.

```bash
bun run enligne
```

Une nouvelle version de l'app commence par son numéro dans `package.json` et ses nouveautés en tête de [`site/nouveautes.json`](site/nouveautes.json). Sans elles, la commande s'arrête avant de publier. Les conseillères lisent ces textes dans l'app, qui dit « tu », et sur le site, qui dit « vous » :

- `title` : ce que la version apporte de mieux, en une ligne de 120 signes au plus. L'app l'affiche dans son bandeau.
- `points` : deux à quatre phrases courtes, sans « tu » ni « vous ».

Une petite correction peut se dire dans la version suivante : seule la dernière version doit y être.

| Variable | Rôle |
|---|---|
| `SALE` | `fermée`, `essai` (l'argent factice de PayPal) ou `ouverte`. |
| `SELLER` | Nom, statut, adresse et SIRET du vendeur. Sans elle, `ouverte` reste fermée. |
| `PRICE` | Le prix en euros, `149.00`. |
| `CONTACT` | L'adresse e-mail affichée. Cloudflare fait suivre `contact@rendormi.com` vers notre boîte. |
| `OAUTH_SCOPES` | Les droits demandés à Cloudflare : lire le nom du compte, écrire ses Workers. |
| `PAYPAL_ID`, `PAYPAL_SECRET` | Secrets. Le compte marchand. |
| `OAUTH_ID`, `OAUTH_SECRET` | Secrets. L'enregistrement du site auprès de Cloudflare. |
| `BOOK` | Secret. Ouvre le registre des licences. |
| `TRIAL` | Sur cet ordinateur seulement : l'essai d'une heure. |

Ne mettez jamais `SALE` à `essai` sur le site public : une licence payée en argent factice y serait valable. Pour répéter un achat, gardez le site sur l'ordinateur, avec les clés « sandbox » de PayPal dans `site/.dev.vars` :

```bash
bun run installe --var SALE:essai
```

L'acheteur factice se trouve dans « Sandbox Accounts », chez PayPal. Un remboursement fait là-bas arrête la licence à l'essai suivant.

L'essai d'une heure ne marche pas depuis le site en ligne : Cloudflare refuse que ses propres serveurs créent ces comptes. La démonstration le remplace. C'est l'app et son serveur, tels quels, avec une base SQLite dans la mémoire de la page. Le site qui la sert n'a que des fichiers : ce qu'un visiteur y écrit ne peut pas nous arriver, et disparaît avec la page.

La page d'accueil (`site/page/index.html`, `accueil.css`) raconte une nuit, de 3 h du matin au compte rendu. L'écran de nuit du haut s'essaie sur place (`nuit.js`). Les images de `site/images` viennent de la vraie app, avec une famille inventée. Quand l'app change d'allure, il faut les refaire, puis les regarder :

```bash
ENGINES=/moteurs bun scripts/build.ts && bun scripts/images.ts
```

L'installation est sur la même page, plus bas. `seul.js` cache le récit à qui revient de PayPal, de Cloudflare ou de son app pour finir une étape. L'écriture arrondie est celle d'Apple dans Safari, et Nunito ailleurs. Le site la sert lui-même : aucune page n'appelle un autre serveur pour s'afficher.

Le site et la démonstration ont un affichage clair et un sombre, dans `site/page/theme.css` et `theme.js`. L'appareil choisit, puis le bouton en haut de la page. Le site retient ce choix dans le navigateur. La démonstration, qui promet de ne rien garder, le porte seulement dans son adresse (`#clair`, `#sombre`). Ses deux écrans suivent aussi : `scripts/demo.ts` adapte pour cela la feuille de style de l'app, qui ailleurs suit le réglage du téléphone.

## Vérifier

```bash
bunx playwright install chromium webkit   # la première fois
bun run check                    # types, puis toutes les suites
bun run essai                    # sur un vrai compte prêté par Cloudflare
ENGINES=https://… bun run test:modeles   # les vrais modèles, dans Chrome et Safari
```

`bun run essai` installe, fait noter un parent, met à jour, puis envoie exprès une version cassée. Le lancer revient à accepter les conditions de Cloudflare, qui n'accorde que peu de ces comptes par heure : tant qu'il vit, le même est réutilisé.

## Limites du compte gratuit

- 100 000 requêtes par jour, 5 Go de journaux et de documents. Le quota vaut pour tout le compte Cloudflare, donc aussi pour le nôtre et tout ce qu'il héberge.
- Un journal ouvert demande des nouvelles toutes les 3 secondes. À 80 minutes d'écran par famille et par jour, cela fait 1 600 requêtes, donc environ 60 familles. La page de vente annonce ce nombre.
- La base accorde 5 millions de lignes lues par jour. Une demande sans nouveauté en lit 27, un journal entier de six semaines environ 500 (mesuré sur le serveur local). Soixante familles en lisent donc autour de 4 millions, si chacune relit son journal entier 40 fois par jour. Au-delà de 60, c'est l'une ou l'autre limite qui arrête tout jusqu'à minuit, heure universelle.
- L'adresse en `workers.dev` convient à un essai. Cloudflare conseille un nom de domaine pour un usage professionnel, et en changer oblige les familles à réinstaller l'app.

## Ce qui manque

Avant une première vraie famille :

- l'information des parents et le recueil de leur accord ;
- l'effacement définitif d'un texte isolé, aujourd'hui seulement masqué ;
- la sauvegarde automatique d'un journal : l'export Excel se fait à la main, famille par famille.

Avant une première vente :

- le SIRET, l'identité du vendeur et les conditions générales de vente ;
- un compte PayPal professionnel et ses vraies clés ;
- l'ouverture au public de l'enregistrement Cloudflare, qui est définitive : aujourd'hui, seul notre propre compte peut autoriser l'installation ;
- la recherche de la marque « Rendormi » à l'INPI.
