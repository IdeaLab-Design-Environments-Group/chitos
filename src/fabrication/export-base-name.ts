/**
 * The name an export is saved under: the last path segment without query, fragment and extension, in ASCII
 * letters, digits, `.`, `-` and `_`, as some zip readers garble the rest. Turkish letters get their plain forms.
 */
const EXTENSION = /\.(fkld|fold|json|stl|obj)$/i;

export function exportBaseName(name: string, fallback = "kirigami"): string {
  const lastSegment = name.replace(/[?#].*$/, "").split(/[\\/]/).pop() ?? "";
  const stem = lastSegment.replace(EXTENSION, "");
  const plain = stem
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
  const clean = plain
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[.\-_]+/, "") // no leading dot or dash: that would hide the file or read as an option
    .replace(/[.\-_]+$/, "");
  return clean || fallback;
}
