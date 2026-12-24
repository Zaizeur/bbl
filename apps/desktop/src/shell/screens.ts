import { BookOpen, FlaskConical, Home, Inbox, Network, Settings, type LucideIcon } from "lucide-react";

export type ScreenId = "home" | "tree" | "lesson" | "workshop" | "inbox" | "settings";

/** Écrans qui existent ; raccourci clavier Alt+1 à Alt+6. L'écran Sources reviendra avec son catalogue. */
export const SCREENS: { id: ScreenId; label: string; icon: LucideIcon; hint: string }[] = [
  { id: "home", label: "Accueil", icon: Home, hint: "Révisions dues, alertes et derniers imports." },
  { id: "tree", label: "Arbre", icon: Network, hint: "Tes compétences et leurs diodes." },
  { id: "lesson", label: "Leçon", icon: BookOpen, hint: "Cours, vidéo et quiz." },
  { id: "workshop", label: "Atelier", icon: FlaskConical, hint: "Projets pratiques et vérifications." },
  { id: "inbox", label: "Boîte de réception", icon: Inbox, hint: "Imports et arbitrages." },
  { id: "settings", label: "Réglages", icon: Settings, hint: "Mises à jour, profil et agents." },
];
