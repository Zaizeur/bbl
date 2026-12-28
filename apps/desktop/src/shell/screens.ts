import { BookOpen, FlaskConical, Home, Inbox, Library, Network, Settings, type LucideIcon } from "lucide-react";

export type ScreenId = "home" | "tree" | "lesson" | "workshop" | "inbox" | "sources" | "settings";

/** Écrans qui existent ; raccourci clavier Alt+1 à Alt+7. */
export const SCREENS: { id: ScreenId; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "home", label: "Accueil", icon: Home, hint: "Prochaines étapes, révisions dues, alertes et derniers imports." },
  { id: "tree", label: "Arbre", icon: Network, hint: "Tes compétences et leurs diodes." },
  { id: "lesson", label: "Leçon", icon: BookOpen, hint: "Cours, vidéo et quiz." },
  { id: "workshop", label: "Atelier", icon: FlaskConical, hint: "Projets pratiques et vérifications." },
  { id: "inbox", label: "Boîte de réception", icon: Inbox, hint: "Imports et arbitrages." },
  { id: "sources", label: "Sources", icon: Library, hint: "Catalogue de sources crédibles, importées à ta demande." },
  { id: "settings", label: "Réglages", icon: Settings, hint: "Mises à jour, profil, agents et sauvegarde." },
];
