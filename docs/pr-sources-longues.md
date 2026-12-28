# Lire les sources très longues en entier

But : un texte de plus de 60 000 caractères était coupé à l'import ; les longs PDF, documentations et transcriptions perdaient la suite de leurs faits.

## PR 1 : contrat (migration 006)
- Table `item_part` : une ligne par partie lue, avec la réponse de Claude. Elle permet de reprendre après une fermeture ou une limite
  d'abonnement sans repayer, et de dire ce qui n'a pas été lu. Elle part avec son contenu.
- Fichiers : packages/contracts/migrations/006_item_part.sql, src-tauri/src/lib.rs. Rien ne l'utilise encore.
- Tests : application après les autres migrations, unicité, états, effacement en cascade.
