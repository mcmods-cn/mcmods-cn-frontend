type CatalogLineError = { file: string; line: number };

export class InvalidCatalogLine extends Error {
  location: CatalogLineError;
  constructor(file: string, line: number) {
    super(file + ", line " + line);
    this.location = { file, line };
  }
}

// Keep one unfinished record across chunks. Nested JSON strings may contain
// commas, brackets and escaped quotes, including across UTF-8 chunk boundaries.
function catalogParser(file: string, append: (row: string) => void) {
  let mode: "detect" | "lines" | "array" | "done" = "detect";
  let line = 1;
  let pending = "";
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let afterComma = false;
  let nonJSONIndentation = false;

  function writeRow(text: string) {
    try {
      JSON.parse(text);
    } catch {
      throw new InvalidCatalogLine(file, line);
    }
    // A JSON string cannot contain raw LF/CR. Preserve numeric lexemes,
    // escapes and whitespace inside strings, even beyond IEEE-754 range.
    append(text.replace(/"(?:[^"\\]|\\.)*"|[ \r\n\t]+/g, part => part.startsWith('"') ? part : ""));
  }

  function consume(text: string) {
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (mode === "detect") {
        if (/\s/.test(char)) {
          if (char === "\n") {
            line++;
            nonJSONIndentation = false;
          } else if (char !== " " && char !== "\t" && char !== "\r") {
            nonJSONIndentation = true;
          }
          start = i + 1;
          continue;
        }
        if (char === "[") {
          mode = "array";
          start = i + 1;
          continue;
        }
        if (nonJSONIndentation) throw new InvalidCatalogLine(file, line);
        mode = "lines";
      }
      if (mode === "done") {
        if (!/[\u0020\t\r\n]/.test(char)) throw new InvalidCatalogLine(file, line);
        start = i + 1;
      } else if (mode === "lines") {
        const newline = text.indexOf("\n", i);
        if (newline === -1) break;
        const row = pending + text.slice(start, newline);
        if (row.trim()) writeRow(row);
        pending = "";
        i = newline;
        start = i + 1;
        line++;
        continue;
      } else if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') {
        quoted = true;
      } else if (depth === 0 && (char === "," || char === "]")) {
        const row = pending + text.slice(start, i);
        if (!/^[\u0020\t\r\n]*$/.test(row) || afterComma || char === ",") writeRow(row);
        pending = "";
        start = i + 1;
        afterComma = char === ",";
        if (char === "]") mode = "done";
      } else if (char === "[" || char === "{") {
        depth++;
      } else if (char === "]" || char === "}") {
        depth--;
        if (depth < 0) throw new InvalidCatalogLine(file, line);
      }
      if (char === "\n") line++;
    }
    pending += text.slice(start);
  }

  function finish() {
    if (mode === "array") throw new InvalidCatalogLine(file, line);
    if (mode === "lines" && pending.trim()) writeRow(pending);
  }
  return { consume, finish };
}

export async function streamCatalogFiles(files: readonly File[], signal: AbortSignal) {
  const chunks: Blob[] = [];
  let batch = "";
  let hasRows = false;
  for (const file of files) {
    signal.throwIfAborted();
    const parser = catalogParser(file.name, (row) => {
      batch += (hasRows ? "\n" : "") + row;
      hasRows = true;
      if (batch.length >= 64 * 1024) {
        chunks.push(new Blob([batch]));
        batch = "";
      }
    });
    const reader = file.stream().getReader();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener("abort", cancel, { once: true });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let tail = new Uint8Array();
    const decode = (chunk?: Uint8Array) => {
      try {
        const text = decoder.decode(chunk, { stream: Boolean(chunk) });
        if (chunk) {
          bytes += chunk.length;
          tail = chunk.length >= 3 ? chunk.slice(-3) : Uint8Array.from([...tail, ...chunk]).slice(-3);
        }
        return text;
      } catch {
        // Re-scan just this chunk, including a split lead byte, for an exact byte offset.
        const probe = new TextDecoder("utf-8", { fatal: true });
        const data = [...tail, ...(chunk ?? [])];
        let i = 0;
        while (i < tail.length && (data[i] & 0xc0) === 0x80) i++;
        let lead = i;
        try {
          for (; i < data.length; i++) {
            if ((data[i] & 0xc0) !== 0x80) lead = i;
            probe.decode(Uint8Array.of(data[i]), { stream: true });
          }
          probe.decode();
        } catch {
          if (i === data.length) i = lead;
        }
        throw new Error(`${file.name} · byte ${bytes - tail.length + i + 1} · Invalid UTF-8. Convert the file to UTF-8.`);
      }
    };
    let processed = 0;
    try {
      signal.throwIfAborted();
      for (;;) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        for (let offset = 0; offset < value.length; offset += 64 * 1024) {
          const chunk = value.subarray(offset, offset + 64 * 1024);
          parser.consume(decode(chunk));
          processed += chunk.length;
          if (processed >= 512 * 1024) {
            processed = 0;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            signal.throwIfAborted();
          }
        }
      }
      parser.consume(decode());
      parser.finish();
    } finally {
      signal.removeEventListener("abort", cancel);
      cancel();
      reader.releaseLock();
    }
  }
  if (batch) chunks.push(new Blob([batch]));
  return new Blob(chunks, { type: "application/x-ndjson" });
}

export type CatalogWorkerResult =
  | { blob: Blob }
  | { invalid: CatalogLineError }
  | { error: string };
