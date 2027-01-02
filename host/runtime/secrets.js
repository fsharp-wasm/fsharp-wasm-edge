// Secrets kept sealed (fsharp-wasm-core, docs/sealing.md): AES-256-GCM of Web Crypto under keys that the module never sees.
//   s1.<key id>.<iv>.<cipher and tag>   base64url; associated data "fw-secret/1\n<key id>\n<name>"
// The same format as FSharp.Wasm.Secrets' .NET cipher.  Keys: "k2:<base64 of 32 bytes>,k1:<…>"; the first seals, every one opens.
const utf8 = new TextEncoder();
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const KEY = /^([A-Za-z0-9_-]{1,32}):([A-Za-z0-9+/]{43}=)$/;
const SEALED = /^s1\.([A-Za-z0-9_-]{1,32})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,})$/;
const encode = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const decode = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

// what cannot be written as UTF-8 is refused, never replaced
const bytesOf = (text) => {
  if (!text.isWellFormed()) throw new Error("the secret is not text");
  return utf8.encode(text);
};
const gcm = (id, name, iv) => ({ name: "AES-GCM", iv, additionalData: bytesOf(`fw-secret/1\n${id}\n${name}`) });

async function imported(spec) {
  const entries = spec.split(",").map((entry) => KEY.exec(entry.trim()));
  if (!entries.every(Boolean) || new Set(entries.map((e) => e[1])).size !== entries.length)
    throw new Error(spec === "" ? "no secret keys are configured" : 'the secret keys are "id:<base64 of 32 bytes>", separated by commas, each id once');
  return new Map(await Promise.all(entries.map(async ([, id, key]) => [id, await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["encrypt", "decrypt"])])));
}

/** `seal(name, plain)` and `open(name, sealed)` under the keys of `spec`; the keys are read on first use, and what fails says why without saying a value. */
export function sealer(spec = "") {
  let ring;
  const keys = () => (ring ??= imported(spec));
  return {
    async seal(name, plain) {
      const [[id, key]] = await keys();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(gcm(id, name, iv), key, bytesOf(plain));
      return `s1.${id}.${encode(iv)}.${encode(new Uint8Array(cipher))}`;
    },
    async open(name, sealed) {
      const ring = await keys();
      const [, id, iv, cipher] = SEALED.exec(sealed) ?? [];
      if (id && !ring.has(id)) throw new Error(`no secret key ${id}`);
      try {
        return strict.decode(await crypto.subtle.decrypt(gcm(id, name, decode(iv)), ring.get(id), decode(cipher)));
      } catch {
        throw new Error("the secret does not open");
      }
    },
  };
}
