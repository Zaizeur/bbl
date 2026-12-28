import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { App } from "./App";
import { openAppDb } from "./db/app-db";
import { hydrateSettings } from "./db/settings-store";
import "./index.css";

// Les réglages sont lus avant le premier rendu : l'accueil en dépend.
void hydrateSettings(openAppDb).finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
