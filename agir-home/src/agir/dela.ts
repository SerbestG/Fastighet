/** Delar upp en mening i flera kommandon. Ren funktion, testas utan webbläsare. */

/** Verb som gör en del av meningen till ett eget kommando. */
const VERB = /\b(tänd|släck|lås|larma|avlarma|stäng|öppna|sätt|starta|spela|pausa|höj|sänk|dra|väck|ladda|godnatt|god natt|gör)\b/;

/** Delar "tänd i köket och lås dörren" i två kommandon – men inte "tänd i köket och sovrummet". */
export function dela(input: string): string[] {
  const delar = input.split(/\s*(?:,|\boch sen\b|\bsedan\b|\boch\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  if (delar.length < 2 || !delar.every((d) => VERB.test(d.toLowerCase()))) return [input];
  return delar;
}
