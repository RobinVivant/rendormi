# Rendormi

Rendormi est le journal de sommeil qu'une conseillère partage avec les familles qu'elle suit. Elle l'installe elle-même sur son propre compte Cloudflare : l'app, l'adresse et les données sont à elle. L'app est gratuite et son code est libre.

[Le site](https://rendormi.com), pour l'installer · [La démonstration](https://demo.rendormi.com), sans rien installer · [Contribuer](CONTRIBUTING.md) · [Signaler une faille](SECURITY.md)

> **In English:** Rendormi is a free, open source sleep journal shared by a baby sleep consultant and the families she works with. Each consultant gets her own copy, installed in a few minutes on her own free Cloudflare account, with one separate database per family, kept in the European Union. The app and its documentation are in French, the code comments in English.

![Le journal d'une famille inventée, vu par la conseillère](site/images/bureau-clair.webp)

Toute conseillère peut [installer la sienne](https://rendormi.com/#ask) : comptez trois minutes, sur un compte Cloudflare gratuit. Avant d'y suivre une vraie famille, lisez [Ce qui reste à la conseillère](#ce-qui-reste-à-la-conseillère).

## Essayer

Le plus rapide est [la démonstration](https://demo.rendormi.com) : la vraie app, dans le navigateur.

Pour la poser pour de vrai pendant une heure, il faut [Bun](https://bun.sh), et rien d'autre à créer ni à configurer.

```bash
git clone https://github.com/RobinVivant/rendormi && cd rendormi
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

## Pourquoi c'est gratuit

D'habitude, l'éditeur d'une telle app réunit toutes ses clientes sur ses serveurs, les paie, et demande un abonnement. Ici, chaque conseillère reçoit sa propre copie, qui tient dans l'offre gratuite de Cloudflare. Personne n'a de serveur à payer, et personne ne détient les journaux de tout le monde.

## Vérifier une app installée

Le même code donne les mêmes fichiers, à l'octet près, sur Mac comme sous Linux. Chacun peut donc contrôler qu'une app installée vient bien d'ici. Prenez le code de sa version, puis donnez son adresse :

```bash
git checkout v0.8.0 && bun install
bun run compare https://rendormi.mon-cabinet.workers.dev
```

La commande compare tous les fichiers que l'app envoie aux téléphones. Le programme du serveur, lui, ne se voit pas de l'extérieur. La conseillère le compare aussi en ajoutant `CLOUDFLARE_ACCOUNT_ID` et un `CLOUDFLARE_API_TOKEN` qui a le droit de lire ses Workers. La comparaison commence à la version 0.6.1.

## Comment c'est fait

```mermaid
flowchart LR
  subgraph nous["Notre compte Cloudflare"]
    page["Site : installation, administration"]
    modeles["Modèles de transcription"]
  end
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
| `src/site`, `site` | Le site : la page, le registre des installations, et le suivi de chacune. |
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

Quand le navigateur connaît déjà une app, l'accueil dit « Votre app est déjà installée » et l'ouvre, au lieu de proposer une installation.

Un navigateur ne garde qu'une identité par famille. Quand la conseillère y essaie le lien d'un parent, un bandeau lui rend sa vue, et sa liste de familles l'ouvre toujours à son nom.

## Le journal dans Excel

Les réglages d'une famille proposent « Exporter » aux parents et à la conseillère, et « Importer un fichier » à elle seule. Le fichier se fait et se lit sur l'appareil : il ne passe jamais par `rendormi.com`.

- `src/shared/xlsx.ts` écrit et relit le format `.xlsx`. `src/shared/book.ts` range le journal en feuilles, puis compare un fichier au journal.
- `GET /api/export` donne tout le journal. Les écrans, eux, s'arrêtent à 200 jours.
- `POST /api/import` refuse les parents. Il ajoute et corrige, n'efface rien et n'envoie aucune notification.
- La colonne « Référence » relie une ligne à sa saisie. Sans elle, l'app cherche une saisie du même genre à la même minute.
- Les photos, les PDF et les enregistrements n'y sont pas, seulement leur liste.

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
- Un journal ouvert demande des nouvelles toutes les 3 secondes. À 80 minutes d'écran par famille et par jour, cela fait 1 600 requêtes, donc environ 60 familles. La page d'accueil annonce ce nombre.
- La base accorde 5 millions de lignes lues par jour. Une demande sans nouveauté en lit 27, un journal entier de six semaines environ 500 (mesuré sur le serveur local). Soixante familles en lisent donc autour de 4 millions, si chacune relit son journal entier 40 fois par jour. Au-delà de 60, c'est l'une ou l'autre limite qui arrête tout jusqu'à minuit, heure universelle.
- L'adresse en `workers.dev` convient à un essai. Cloudflare conseille un nom de domaine pour un usage professionnel, et en changer oblige les familles à réinstaller l'app.

## Déplacer une famille vers un autre compte

Depuis la fiche d'une famille, « Exporter la famille » fabrique un fichier `.rendormi`. « Importer une famille » le relit dans l'app d'un autre compte. Tout se fait dans le navigateur de la conseillère, sans passer par `rendormi.com`.

- **Contenu.** Toutes les tables de `MOVED` (`src/worker/move.ts`), puis les photos, les PDF et les enregistrements. N'y sont pas : les liens, les téléphones, les raccourcis et les copies de chaque jour. Le fichier n'est pas chiffré.
- **Format** (`src/shared/pack.ts`). `RENDORMI1` et un saut de ligne, la taille de la liste sur quatre octets (gros-boutiste), la liste en JSON compressé par gzip, puis les fichiers à la suite. Chacun a son empreinte SHA-256.
- **Import.** La famille reste fermée tant que tout n'est pas arrivé et compté. En cas d'arrêt, elle est effacée, ou signalée dans la liste.
- **Versions.** Un fichier plus ancien est posé sur les tables de son époque, qui passent ensuite les étapes suivantes. Un fichier plus récent est refusé. Une nouvelle table doit entrer dans `MOVED` : un test le rappelle.
- **Accord.** Si le cabinet ne porte pas le même nom, les parents donnent leur accord à nouveau.

La famille d'origine n'est pas touchée. À la conseillère de l'effacer une fois l'import vérifié.

## Accord, suppression et copies

- **Accord.** Un parent ne voit ni n'écrit rien avant d'avoir répondu à `src/app/consent.tsx`. Sa réponse passe par la même file d'attente que ses saisies : sans réseau, à 3 h du matin, un appui suffit. Chaque réponse est gardée avec sa date et la version du texte lu (`SAID`, dans `src/shared/consent.ts`). Augmentez `SAID` quand le sens du texte change : tout le monde est alors interrogé de nouveau. C'est l'app qui pose la question, le serveur ne bloque pas un parent qui n'a pas répondu. Un retrait coupe le raccourci et les notifications de ce parent, sans rien effacer.
- **Suppression.** Supprimer vide la ligne dans la même transaction : textes, versions, réponses, phrases de la nuit, fichiers. Seul l'identifiant reste, pour qu'un téléphone longtemps hors ligne ne ramène rien.
- **Copies.** Avant le premier changement de chaque jour, la famille garde son journal compressé (`src/worker/copies.ts`), pendant 14 jours. Une alarme l'efface à l'heure, même si personne n'ouvre l'app. La conseillère seule les lit. Remettre une ligne passe par la même comparaison que l'import Excel.
- **Chez Cloudflare.** Une base y garde un historique technique de 30 jours, que l'app ne peut pas effacer. Ce qui est supprimé peut donc y rester jusqu'à 44 jours après.

## Ce qui reste à la conseillère

- garder de temps en temps une copie hors de son compte Cloudflare, avec « Tout télécharger » : les copies de chaque jour disparaîtraient avec le compte ;
- effacer la famille à la fin du suivi, ou quand un parent le demande ;
- garder ailleurs les photos, les PDF et les enregistrements importants : ni les copies de chaque jour ni « Tout télécharger » ne les contiennent. « Exporter la famille » les contient.

## Contribuer

Une idée, un défaut, une question : [ouvrez un ticket](https://github.com/RobinVivant/rendormi/issues), sans aucune donnée d'une vraie famille. Pour modifier le code, lisez [CONTRIBUTING.md](CONTRIBUTING.md). Pour tenir un site d'installation comme `rendormi.com`, lisez [docs/exploitation.md](docs/exploitation.md).

## Licence

Copyright (C) 2026-2027 Robin Vivant.

Rendormi est un logiciel libre, sous licence [GNU AGPL 3.0](LICENSE) ou ultérieure. Chacun peut l'utiliser, l'étudier, le copier et le modifier. Qui en propose une version modifiée à d'autres, même à travers un site, doit leur en donner le code sous la même licence. Il est fourni sans aucune garantie.

Les logiciels, la police et les modèles de transcription sur lesquels il s'appuie gardent leurs licences, listées dans [public/licences.txt](public/licences.txt).
