# Vidéo explicative, 1 sur 2 : format des scènes et lecteur (PR18 de la Spec v2)

- **But** : jouer dans l'app une vidéo décrite en données, avec une voix française et des éléments qui apparaissent au rythme de la voix. La PR suivante fera écrire ces données par l'Auteur, depuis le cours.
- **Fichiers** : `apps/desktop/src/video/` (`script.ts` format, `speech.ts` voix, `SceneView.tsx` dessin, `VideoPlayer.tsx` lecteur) ; `lesson/FigureView.tsx` sait révéler un schéma élément par élément.
- **Contrat touché** : aucun. Le JSON ira dans la colonne `lesson.video_scenes`, qui existe déjà.
- **Une vidéo** = des scènes de théorie puis de préparation à la pratique. 8 gabarits : titre, analogie, schéma (celui du cours, déjà prouvé), points, avant / après, exemple, alerte, étapes. Le modèle remplit des champs, il n'écrit ni image ni code.
- **Synchronisation** : une scène est une suite de répliques d'une ou deux phrases. Chaque réplique désigne l'élément qu'elle fait apparaître. La réplique suivante part quand la voix a fini : aucun minutage à calculer.
- **Voix** : celle de Windows, par la webview (`speechSynthesis`), au lieu de Piper prévu par la Spec v2. Rien à télécharger ni à embarquer, et pas de composant sous licence GPL (espeak-ng) à livrer. Seules les voix installées sur la machine sont utilisées : le texte ne part jamais chez un service en ligne. Sans voix française, la vidéo défile avec ses sous-titres. L'interface `Speaker` permet de brancher une autre voix plus tard.
- **Lecteur** : lecture, pause, scène précédente et suivante, chapitres, vitesse, voix coupée, plein écran, clavier (espace, flèches), sous-titres toujours visibles. Une pause reprend au début de la réplique. `prefers-reduced-motion` retire les animations.
- **Hors périmètre** : écriture par le modèle (PR suivante), export MP4 (V3), habillage.
- **Tests** : apparition des éléments, choix de la voix, enchaînement, pause, clavier, repli sans voix, chaque gabarit.
