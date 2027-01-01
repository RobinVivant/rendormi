# Contribuer

Merci de votre aide. Un mot sur un défaut ou une idée compte autant que du code.

## Signaler un défaut, proposer une idée

[Ouvrez un ticket](https://github.com/RobinVivant/rendormi/issues) et dites ce que vous faisiez, ce que vous attendiez et ce que vous avez vu. Ajoutez le téléphone et la version, écrite en bas de « Mon app ».

Les tickets sont publics. N'y mettez ni prénom, ni capture, ni export d'une vraie famille : refaites le cas avec la famille d'exemple. Pour une faille de sécurité, suivez plutôt [SECURITY.md](SECURITY.md).

## Modifier le code

Il faut [Bun](https://bun.sh), dans la version écrite dans `package.json`, et Google Chrome.

```bash
bun install
bunx playwright install chromium webkit
bun run dev     # l'app seule, sur cet ordinateur
bun run check   # les types, puis tous les tests
```

Le [README](README.md#comment-cest-fait) dit où se trouve chaque chose, et les trois choix à connaître avant de commencer. Pour un gros changement, parlez-en d'abord dans un ticket.

- **Un changement par demande de fusion**, avec le problème qu'il règle et ce que vous avez vérifié.
- **Un test** pour tout comportement nouveau ou réparé. Une image pour tout ce qui se voit.
- **La langue** : français pour ce que les gens lisent, anglais pour les noms et les commentaires du code. L'app dit « tu » à la conseillère, le site dit « vous ».
- **Les données** : tout est inventé dans les tests et les images.
- **Les mots de l'app** : elle range ce que les parents notent. Elle ne prédit rien, ne conseille rien et ne pose aucun diagnostic.

En proposant du code, vous acceptez qu'il soit publié sous la licence du projet, [AGPL 3.0 ou ultérieure](LICENSE).
