import { useEffect, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { NewerDatabaseError, openAppDb } from "./app-db";

/** Sur tous les écrans : une base plus récente que l'app ne s'ouvre pas, et voici quoi faire. */
export function DatabaseNotice({ open = openAppDb }: { open?: () => Promise<unknown> }) {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    // Les autres pannes sont dites par l'écran qui les rencontre.
    void Promise.resolve().then(open).catch((e: unknown) => {
      if (e instanceof NewerDatabaseError) setMessage(e.message);
    });
  }, []);
  return message ? <GlassPanel><p role="alert" className="text-sm">{message}</p></GlassPanel> : null;
}
