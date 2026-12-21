import type { getDocument as GetDocument } from "pdfjs-dist";
import { cleanText, MIN_TEXT_CHARS, type Extracted } from "./extract";

/** Date PDF « D:AAAAMMJJhhmmss » → ISO, ou null. */
export function pdfDate(raw: unknown): string | null {
  const m = typeof raw === "string" ? /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(raw) : null;
  if (!m) return null;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", s = "00"] = m;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Nombre maximal de pages lues (un import reste un contenu, pas un livre). */
export const MAX_PDF_PAGES = 200;

/**
 * Extracteur PDF local (pdf.js). `getDocument` est injecté : build navigateur avec son worker dans l'app,
 * build « legacy » en test sous Node.
 */
export function pdfExtractor(getDocument: typeof GetDocument) {
  return async (data: Uint8Array, fileName: string): Promise<Extracted | null> => {
    const pdf = await getDocument({ data }).promise;
    try {
      const pages: string[] = [];
      for (let n = 1; n <= Math.min(pdf.numPages, MAX_PDF_PAGES); n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        pages.push(content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join(""));
      }
      const text = cleanText(pages.join("\n\n"));
      if (text.length < MIN_TEXT_CHARS) return null;
      const info = ((await pdf.getMetadata()).info ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        title: str(info.Title) ?? fileName.replace(/\.pdf$/i, ""),
        author: str(info.Author),
        publishedAt: pdfDate(info.CreationDate),
        text,
      };
    } finally {
      await pdf.destroy();
    }
  };
}
