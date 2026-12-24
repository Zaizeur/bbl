# Vérificateur pédagogique : seconde lecture des cours

- **But** : après l'Auteur et le contrôle en code, un appel séparé relit le cours et signale ce qui affirme plus que ses preuves ou reprend un point contesté, obsolète ou écarté, même reformulé.
- **Fichiers** : `apps/desktop/src/lesson/` (`verify.ts`, `prompt.ts`, `lessons.ts`, `course.ts`, `LessonView.tsx`), `quiz/quiz.ts`, `settings/agent-settings.ts`.
- **Contrat touché** : aucun (l'agent `pedagogy_verifier` existe déjà). Le JSON de `lesson.course` gagne `doubt` et `reviewed`, avec des valeurs par défaut.
- **Prompt** : nouveau, `verify_course@1`. Un cours = un appel de plus, sans le texte entier des sources.
- **Effets** : point interdit → retiré ; passage non confirmé → gardé, marqué « Non confirmé par tes sources », hors quiz ; schéma ou analogie fautifs → retirés ; plus d'un tiers retiré → cours refusé.
- **Pannes** : limite d'abonnement → la relecture attend, sans repayer l'Auteur (tant que l'app reste ouverte). Appel annulé → repris, rien n’est enregistré. Autre panne ou agent désactivé → cours gardé, annoncé « non relu ».
- **Hors périmètre** : clés des quiz, relecture des anciens cours, réécriture des passages.
- **Tests** : entrée, verdicts, refus, file (limite, panne, désactivé), écran, quiz.
- **Mesure** (24 déc., Sonnet 5.6 low) : 27 erreurs plantées sur 27 signalées (les 11 points interdits retirés), 14 signalements sur 383 éléments intacts. Haiku medium détecte autant. Limites : erreurs assez franches, écrites par l’auteur du prompt, un essai par cours.
