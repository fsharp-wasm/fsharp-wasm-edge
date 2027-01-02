// Secrets kept sealed (fsharp-wasm-core, docs/sealing.md): AES-256-GCM of Web Crypto under keys that the module never sees.
//   s1.<key id>.<iv>.<cipher and tag>   base64url; associated data "fw-secret/1\n<key id>\n<name>"
// The same format as FSharp.Wasm.Secrets' .NET cipher.  Keys: "k2:<base64 of 32 bytes>,k1:<…>"; the first seals, every one opens.
//
// What a secret may be used for is part of its name, which the sealed text is bound to: a module can neither open nor relabel such a value.
//   use:send:<origin>|…   the host puts it into a header of a request to that origin
//   use:sign|…            the host makes and checks HMAC-SHA-256 signatures with it
// Every other name opens.  No reason given here holds anything of a value.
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
const FOR_HOST = "use:";
const FOR_SIGNING = "use:sign|";
const FOR_SENDING = /^use:send:([^|]+)\|/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const gcm = (id, name, iv) => ({ name: "AES-GCM", iv, additionalData: bytesOf(`fw-secret/1\n${id}\n${name}`) });

async function imported(spec) {
  const entries = spec.split(",").map((entry) => KEY.exec(entry.trim()));
  if (!entries.every(Boolean) || new Set(entries.map((e) => e[1])).size !== entries.length)
    throw new Error(spec === "" ? "no secret keys are configured" : 'the secret keys are "id:<base64 of 32 bytes>", separated by commas, each id once');
  return new Map(await Promise.all(entries.map(async ([, id, key]) => [id, await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["encrypt", "decrypt"])])));
}

/**
 * The host's side of secrets under the keys of `spec`, read on first use: `seal` and `open` for the module; `headers`, `sign` and `verify` use a value
 * without giving it to the module.
 */
export function sealer(spec = "") {
  let ring;
  const keys = () => (ring ??= imported(spec));

  async function unsealed(name, sealed) {
    const ring = await keys();
    const [, id, iv, cipher] = SEALED.exec(sealed) ?? [];
    if (id && !ring.has(id)) throw new Error(`no secret key ${id}`);
    try {
      return strict.decode(await crypto.subtle.decrypt(gcm(id, name, decode(iv)), ring.get(id), decode(cipher)));
    } catch {
      throw new Error("the secret does not open");
    }
  }

  async function signingKey(name, sealed) {
    if (!name.startsWith(FOR_SIGNING)) throw new Error("the secret is not one for signing");
    const bytes = bytesOf(await unsealed(name, sealed));
    if (bytes.length < 32) throw new Error("a signing key has at least 32 bytes");      // RFC 7518, 3.2
    return crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  }

  async function header(url, [name, prefix, secretName, sealed]) {
    const origin = FOR_SENDING.exec(secretName)?.[1];
    if (!origin) throw new Error("the secret is not one for sending");
    if (url.origin !== origin) throw new Error("the secret goes to another origin");
    if (url.protocol !== "https:" && !LOOPBACK.has(url.hostname)) throw new Error("a secret is sent over https only");
    const value = prefix + (await unsealed(secretName, sealed));
    if (/[\r\n\0]/.test(value)) throw new Error("the secret cannot stand in a header");
    return [name, value];
  }

  return {
    async seal(name, plain) {
      const [[id, key]] = await keys();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(gcm(id, name, iv), key, bytesOf(plain));
      return `s1.${id}.${encode(iv)}.${encode(new Uint8Array(cipher))}`;
    },
    async open(name, sealed) {
      if (name.startsWith(FOR_HOST)) throw new Error("the secret is for the host's use and does not open");
      return unsealed(name, sealed);
    },
    /** The headers for a request to `url` (a URL), of "header\nprefix\nname\nsealed" once per secret. */
    async headers(url, packed) {
      const lines = packed === "" ? [] : packed.split("\n");
      return Promise.all(Array.from({ length: lines.length >> 2 }, (_, i) => header(url, lines.slice(4 * i, 4 * i + 4))));
    },
    /** HMAC-SHA-256 of `signed`, base64url. */
    async sign(name, sealed, signed) {
      return encode(new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(name, sealed), utf8.encode(signed))));
    },
    /** Whether `signature` (base64url) is that of `signed`; compared by Web Crypto, not by text. */
    async verify(name, sealed, signed, signature) {
      const key = await signingKey(name, sealed);
      return /^[A-Za-z0-9_-]{43}$/.test(signature) && crypto.subtle.verify("HMAC", key, decode(signature), utf8.encode(signed));
    },
  };
}
