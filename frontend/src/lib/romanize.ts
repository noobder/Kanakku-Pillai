// Tamil written in English letters, so an Indian English voice can read it aloud.

const pairs = (letters: string, latin: string): Record<string, string> => {
  const values = latin.split(" ");
  return Object.fromEntries([...letters].map((letter, i) => [letter, values[i]]));
};

const CONSONANTS = pairs("கஙசஞடணதநபமயரலவழளறனஜஷஸஹ", "k ng s nj t n th n p m y r l v zh l r n j sh s h");
const VOWELS = pairs("அஆஇஈஉஊஎஏஐஒஓஔ", "a aa i ee u oo e e ai o o au");
const SIGNS = pairs("ாிீுூெேைொோௌ", "aa i ee u oo e e ai o o au");
const VIRAMA = "்";

export function romanizeTamil(text: string): string {
  const chars = [...text.normalize("NFC")];
  return chars
    .map((char, i) => {
      if (char in CONSONANTS) {
        const next = chars[i + 1] ?? "";
        return CONSONANTS[char] + (next in SIGNS || next === VIRAMA ? "" : "a");
      }
      if (char === VIRAMA || char === "ஃ") return "";
      return VOWELS[char] ?? SIGNS[char] ?? char;
    })
    .join("");
}
