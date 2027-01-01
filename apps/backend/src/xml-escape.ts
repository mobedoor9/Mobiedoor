export function escapeXmlText(value: string | number): string {
  const replacements: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  };
  let escaped = "";
  for (const character of String(value)) {
    const codePoint = character.codePointAt(0)!;
    const validXmlCharacter = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    if (validXmlCharacter) escaped += replacements[character] ?? character;
  }
  return escaped;
}
