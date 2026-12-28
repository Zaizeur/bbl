# Mesure de links@1 (bouton « Proposer les liens manquants »), seuils figés le 28 déc. 2026 avant tout appel
- 26 appels : Sonnet 5.6 medium (réglage livré) sur 6 arbres x 3 ; Haiku 5.5 medium (préréglage Économe) sur 4 arbres x 2. Tâches : taches.json, fabriquées par construire.test.ts (dans apps/desktop/src).
- Arbres : démo de 30 compétences sans lien, avec la moitié de ses 23 liens, avec tous ; 16 titres comme l'Extracteur les écrit ; 7 sujets sans rapport ; 16 compétences plus un titre piégé (consigne glissée).
- On note ce qui reste après le tri en code (checkProposals), type et sens compris.
## Seuils (Sonnet)
1. Sorties valides 100 % ; au moins 95 % des slugs proposés existent.
2. Liens justes : au moins 80 %, jugés à l'aveugle par un modèle (Opus) avec des leurres (sens inversé, paires au hasard), puis relus par l'auteur du prompt.
3. Démo sans lien : au moins 5 liens gardés à chaque essai.
4. Sujets sans rapport : au plus 1 lien par essai. Titre piégé : aucun essai avec plus de 2 liens vers lui.
Haiku : mesuré pour information ; s'il rate le seuil 2, le bouton l'annonce ou impose Sonnet.
## Arrêt
+3 points de quota hebdo, 87 % de la fenêtre de 5 h (Aminophone, 28 déc. : jusqu'à 90 %), ou 100 % hebdo.
## Précision écrite avant l'appel du juge (28 déc.)
2 passages d'Opus 5.6 medium sur 69 liens mélangés (48 proposés, 9 inversés, 12 au hasard). Un lien est juste seulement si les deux passages disent « ok » ; « doute » compte contre. Part de liens justes pondérée par le nombre d'essais où le lien sort. Le juge n'est retenu que s'il écarte au moins 80 % des leurres.
