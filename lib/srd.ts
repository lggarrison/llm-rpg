import type { Reference } from "./world";
export const srdURL = "https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf";
let pages: Promise<string[]> | undefined;
let expires = 0;
async function load() {
  const res = await fetch(srdURL, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("Rule source unavailable");
  const { extractText } = await import("unpdf");
  const { text } = await extractText(new Uint8Array(await res.arrayBuffer()));
  if (!text[0]?.includes("5.2.1")) throw new Error("Unexpected rules version");
  return text.map((s) => s.replace(/-\s+([a-z])/g, "$1").replace(/\s+/g, " "));
}
export function matchSource(text: string[], topic: string): Reference | null {
  const clean = topic.trim().replace(/\s+/g, " ");
  if (clean.length < 3 || clean.length > 80) return null;
  const word = clean.toLowerCase();
  let best = -1,
    hit: Reference | null = null;
  for (let i = 0; i < text.length; i++) {
    const page = text[i],
      lower = page.toLowerCase();
    if (/\.{4,}/.test(page) && i < 6) continue;
    let pos = lower.indexOf(word);
    while (pos !== -1) {
      const next = pos + word.length;
      if (!/[a-z]/.test(lower[pos - 1] ?? "") && !/[a-z]/.test(lower[next] ?? "")) {
        const score =
          Number(/[A-Z]/.test(page[pos])) +
          Number(/^[ .:]*[A-Z(]/.test(page.slice(next))) * 2 +
          Number(/[.!?] $/.test(page.slice(0, pos)));
        if (score > best) {
          const excerpt = page.slice(Math.max(0, pos - 75), pos + 1050);
          hit = { topic: clean, page: i + 1, excerpt };
          best = score;
        }
      }
      pos = lower.indexOf(word, next);
    }
  }
  return hit;
}
export async function lookupSRD(
  topic: string,
  read: (topic: string) => Promise<Reference | null>,
  write: (key: string, entry: Reference) => Promise<unknown>,
  source?: () => Promise<string[]>,
): Promise<Reference> {
  const key = topic.toLowerCase().trim().replace(/\s+/g, " ");
  if (key.length < 3 || key.length > 80) return { topic };
  const prior = await read(key);
  if (prior && !prior.stale) return prior;
  try {
    if (!source && (!pages || expires <= Date.now())) {
      expires = Date.now() + 3600000;
      pages = load().catch((e) => {
        pages = undefined;
        throw e;
      });
    }
    const entry = matchSource(await (source ? source() : pages!), topic);
    if (entry) {
      await write(key, entry);
      return entry;
    }
  } catch {
    /* A failed check must never replace a previously verified excerpt. */
  }
  return prior ?? { topic };
}
