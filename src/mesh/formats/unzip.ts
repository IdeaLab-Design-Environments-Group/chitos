const END_SIGNATURE = 0x06054b50;
const END_BYTES = 22;
const ENTRY_SIGNATURE = 0x02014b50;
const ENTRY_BYTES = 46;
const LOCAL_HEADER_BYTES = 30;
const ZIP64_EXTRA = 1;
/** Fields too small for their value hold this and the value is in a zip64 record */
const IN_ZIP64 = 0xffffffff;
const ZIP64_LOCATOR_BYTES = 20;
const STORED = 0;
const DEFLATED = 8;

/** Reads the entries `want` accepts, by name */
export async function unzip(bytes: Uint8Array, want: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, Uint8Array>();
  let at = directoryStart(view);
  while (at + ENTRY_BYTES <= view.byteLength && view.getUint32(at, true) === ENTRY_SIGNATURE) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const name = new TextDecoder().decode(bytes.subarray(at + ENTRY_BYTES, at + ENTRY_BYTES + nameLength));
    if (want(name)) {
      const { size, start } = locate(view, at, at + ENTRY_BYTES + nameLength, extraLength);
      const data = start + LOCAL_HEADER_BYTES + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      files.set(name, await inflate(bytes.subarray(data, data + size), view.getUint16(at + 10, true)));
    }
    at += ENTRY_BYTES + nameLength + extraLength + view.getUint16(at + 32, true);
  }
  return files;
}

function directoryStart(view: DataView): number {
  const end = findEnd(view);
  const start = view.getUint32(end + 16, true);
  if (start !== IN_ZIP64) return start;
  const end64 = Number(view.getBigUint64(end - ZIP64_LOCATOR_BYTES + 8, true));
  return Number(view.getBigUint64(end64 + 48, true));
}

/** The end record is last, before an optional comment. */
function findEnd(view: DataView): number {
  for (let at = view.byteLength - END_BYTES; at >= 0; at--) {
    if (view.getUint32(at, true) === END_SIGNATURE) return at;
  }
  throw new Error("it is not a complete zip package");
}

/** Compressed size and local header offset, from the zip64 field when they do not fit the entry */
function locate(view: DataView, entry: number, extra: number, extraLength: number): { size: number; start: number } {
  let size = view.getUint32(entry + 20, true);
  let start = view.getUint32(entry + 42, true);
  for (let at = extra; at + 4 <= extra + extraLength; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) !== ZIP64_EXTRA) continue;
    let field = at + 4;
    const next = () => Number(view.getBigUint64((field += 8) - 8, true));
    if (view.getUint32(entry + 24, true) === IN_ZIP64) next();
    if (size === IN_ZIP64) size = next();
    if (start === IN_ZIP64) start = next();
  }
  return { size, start };
}

async function inflate(data: Uint8Array, method: number): Promise<Uint8Array> {
  if (method === STORED) return data;
  if (method !== DEFLATED) throw new Error(`zip compression method ${method} is not supported`);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
