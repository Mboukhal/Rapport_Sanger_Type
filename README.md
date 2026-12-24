# Rapport Sanger

Remplit le modèle PDF **Rapport Sanger Type** (`resources/Rapport Sanger Type.pdf`)
et produit un rapport Sanger complet, prêt à enregistrer.

Pile technique : **Tauri 2** (Rust) + frontend statique **HTML/CSS/JS** avec
[Datastar](https://data-star.dev) (bundle local, `src/vendor/datastar.js`).
Aucun bundler, aucun `node_modules`, aucun `package.json`.

## Fonctionnement

1. Le modèle PDF est embarqué dans le binaire (`include_bytes!`) et chargé au
   démarrage : l'interface affiche tous les champs à remplir.
2. Saisir les informations patient ; les dates se choisissent dans un
   calendrier et s'impriment au format français `JJ-MM-AAAA`.
3. Remplir la section **ANALYSE** telle qu'elle apparaît dans le PDF
   (tableau Type de prélèvement / Indication / Variant(s) cible(s), puis les
   phrases RÉSULTAT et CONCLUSION avec les champs à la place des pointillés).
   Les champs soulignés de RÉSULTAT (`Le Variant …`, `NM_…`, `c.…`,
   échantillon) et de CONCLUSION (`La mutation c…`, `du gène …`) sont
   pré-remplis en direct depuis VARIANT(S) CIBLE(S) et le type de prélèvement
   (sans le préfixe `c.` pour `result_c`/`conclusion_c`) et restent
   modifiables à la main.
4. Choisir les illustrations **PNG ou JPEG** (électrophorégramme, séquence,
   primer) en cliquant directement sur la carte d'aperçu. Chaque aperçu occupe
   toute la largeur et conserve les proportions de son emplacement dans le
   rapport PDF. Choisir ensuite le résultat de validation (Validé / Non Validé).
5. Cliquer sur **Générer le rapport PDF** : une boîte de dialogue native propose
   un nom de fichier (`Rapport Sanger - <patient>.pdf`), puis le PDF rempli est
   écrit à l'emplacement choisi.

### Remplissage du modèle

Le PDF modèle est modifié directement, sans le reconstruire :

- les valeurs texte sont écrites à la position des champs, avec les polices
  standard PDF (Helvetica pour l'identité/analyse, Times pour le résultat et la
  conclusion) pour garantir tous les caractères accentués ; les textes trop
  longs sont réduits pour tenir dans leur case ;
- les blocs de remplacement du modèle (`……`, `C. ……`, phrase RÉSULTAT,
  phrase CONCLUSION) sont retirés uniquement lorsque la valeur correspondante
  est fournie ; la ligne de signature du modèle reste intacte ;
- les images sont intégrées dans les cadres prévus en respectant leurs
  proportions ;
- une croix est tracée dans la case du résultat de validation sélectionné ;
- le bandeau de logos d'en-tête du modèle est remplacé par une version haute
  résolution (1962×195, mêmes proportions) pour une impression nette ;
- le reste du modèle (titres, méthodologie, notes) est conservé tel quel.

Le PDF de sortie contient 3 pages.

## Hot reload

`make dev` (alias de `make run`) démarre `scripts/dev-server.py` : toute
modification dans `src/` recharge la fenêtre. Les valeurs saisies et le dernier
PDF généré sont conservés dans `sessionStorage` pendant le rechargement.

## Développement

Prérequis : Rust et les dépendances système de Tauri 2 (WebKitGTK sous Linux).

```bash
make dev        # application + rechargement à chaud du frontend
make test       # tests Rust
make build      # binaire Linux release (assets embarqués)
make bundle     # paquet Linux .deb/.AppImage (nécessite tauri-cli : make setup)
```

`make dev` démarre `scripts/dev-server.py` (port 1420) et l'application charge
cette URL (`build.devUrl`). Le binaire de production embarque les assets grâce
à la feature `custom-protocol`.

### WebKitGTK (`webkit2gtk-4.1`) sous Linux

Si les fichiers `pkg-config` de WebKitGTK ne sont pas installés sur le système,
le `Makefile` utilise automatiquement le sysroot local
`.toolchain/webkit2gtk-sysroot` (déjà ignoré par Git) en exportant
`PKG_CONFIG_PATH`. Il suffit que ce dossier contienne les fichiers
`usr/lib64/pkgconfig/*.pc` et les liens de bibliothèques correspondants ; les
bibliothèques d'exécution système (`/usr/lib64/libwebkit2gtk-4.1.so.0`, etc.)
sont réutilisées.

### Windows

```bash
make build-win    # exécutable Windows (cible MSVC, via cargo-xwin)
make bundle-win   # installateur NSIS (nécessite tauri-cli : make setup)
```

Résultat empaqueté dans `dist/rapport-sanger-windows-x64.zip`.

## Structure

```
src/
  index.html        interface (signaux Datastar)
  styles.css        thème inspiré du modèle PDF (vert, gris, cadres noirs)
  app.js            formulaire éditable, aperçus d'images, appels IPC
  datepicker.js     sélecteur de date (bouton + calendrier, mois/année)
  assets/header.png logo d'en-tête haute résolution (HUB + Fondation Mohammed VI)
  vendor/datastar.js
src-tauri/
  src/lib.rs        commandes Tauri : load_template, generate_report,
                    pick_image, open_path
  src/sanger.rs     remplissage du PDF modèle (texte, images, validation)
  src/model.rs      champs exposés à l'interface et assistants de dates
  src/main.rs
  tests/            tests du rapport, du contrat IPC et du parcours UI
  capabilities/
  icons/
resources/
  Rapport Sanger Type.pdf       modèle du rapport (embarqué dans le binaire)
  hub-mark.png                  logo HUB 512 px (source de l'icône)
scripts/
  make-icon.py                  génère les icônes (document + logo HUB en pastille)
  dev-server.py                 serveur statique avec live reload
  setup-windows-toolchain.sh    rustup + cargo-xwin + llvm-mingw
  package-windows.sh            dossier .exe + WebView2Loader.dll -> dist/
```

## Icône

L'icône de l'application est un document (rapport) sur fond turquoise, avec le
logo du **HUB de Médecine de Précision** en pastille qui déborde du coin
inférieur droit. Elle est générée par :

```bash
python3 scripts/make-icon.py
```

Les fichiers produits (`src-tauri/icons/*.png`, `icon.ico` multi-tailles 16→256,
`icon.icns`) sont ceux que Tauri embarque dans l'exécutable Windows.

## Notes

- Datastar évalue les expressions avec `new Function`, d'où `'unsafe-eval'`
  dans la CSP de `tauri.conf.json`.
- Les signaux sont mis à jour depuis `app.js` en émettant l'événement
  `datastar-sse` (canal utilisé par Datastar pour les réponses du backend).
- Le PDF modèle est embarqué dans le binaire (`include_bytes!`), aucun fichier
  externe n'est nécessaire à l'exécution.
- Les rapports générés s'appellent par défaut `Rapport Sanger - <patient>.pdf`.
