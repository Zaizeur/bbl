# Réimporter une page modifiée

But : « Vérifier les changements » sur une page ou un dépôt déjà importé, sans perdre l'acquis ni dupliquer les savoirs.

- Uniquement sur clic. Page identique : aucun appel à Claude. Sinon le texte est remplacé, les affirmations gardent leur identifiant
  (cours, quiz, révisions et compétences intacts) et seules les citations nouvelles sont ajoutées (chemin déjà utilisé par les fils X).
- Une affirmation dont la citation a disparu est comparée par le Juge aux nouvelles du même contenu :
  « même » : l'ancienne reste et prend la nouvelle citation ; contradiction : l'ancienne devient obsolète (éditeur officiel du produit)
  ou seulement contestée (autre source). Sans rien qui la contredise, elle reste telle quelle.
- Refus : page déplacée, texte réduit de plus de moitié, analyse en cours, PDF, texte collé, image, post X.
- Fichiers : import-source.ts, relations/apply.ts, classer (classer, runtime, InboxView), SourcesView. Aucun contrat, migration ni prompt modifié.
- Tests : import (inchangée, changée, refus), Juge (même, officielle, autre source), app (bout en bout).
