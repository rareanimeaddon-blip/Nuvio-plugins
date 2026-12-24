/* __FETCH_RETRY_PRELUDE__ v5 (webOS TV): the TV plugin fetch service
   intermittently returns status-0 transport failures, sometimes in
   host-specific dead windows lasting tens of seconds. Wrap the global
   fetch: retry a rejection or status-0 up to 4 attempts with SHORT
   spin pauses (0.3/0.9/2s, ~3.2s span, no timers exist in the guest).
   Longer window-spanning is left to the chain-retry postlude, which
   re-runs the whole provider chain seconds later. v3's ~31s ladder
   blew the per-provider budget on long chains; v4's instant retries
   all landed inside dead windows and regressed medium chains. */
(function () {
  try {
    var cur = (typeof fetch !== "undefined") ? fetch : null;
    if (!cur || cur.__nuvioRetry) return;
    var raw = cur;
    var PAUSES = [300, 900, 2000];
    function spin(ms) { var t = Date.now(); while (Date.now() - t < ms) {} }
    var wrapped = function (url, opts) {
      var tries = 0;
      var attempt = function () {
        tries++;
        return raw(url, opts).then(function (r) {
          if (r && r.status === 0 && tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          return r;
        }, function (e) {
          if (tries < 4) { spin(PAUSES[tries - 1]); return attempt(); }
          throw e;
        });
      };
      return attempt();
    };
    wrapped.__nuvioRetry = true;
    try { fetch = wrapped; } catch (e) {}
    if (typeof globalThis !== "undefined") { try { globalThis.fetch = wrapped; } catch (e) {} }
  } catch (e) {}
})();



// HDHub4U scraper for Nuvio
// v1.1.11: skip degenerate empty hub* links (hubcdn.wiki/file/ with no id)
// in resolveHblinks — see note there. Found in 2026-12-18 20:00 healthcheck
// (The Matrix zeroed twice; Jawan/PHM fine).
// v1.1.6: self-healing — HubCloud host resolved live from urls.json
// ("hubcloud" key; baked https://hubcloud.mov, then .ist as fallback) and
// sent as Referer on HubCloud drive-page fetches; PixelDrain API gains a
// .dev fallback after .com. Row URLs themselves never change: HubCloud
// links already come live from the post pages, and the site domain is
// still resolved live from phisher98 domains.json (HDHUB4u key) as before.
// v1.1.5: exact title gate v3 — Dice 0.4 threshold removed; only an exact
// normalized-title match (TMDB title or TMDB alternative title) with a year
// check (movies ±1, series ±2) is accepted. No match = honest 0 streams.
// Standalone, sandbox-compatible (no Node APIs, no external deps).
// Source: HDHub4U provider — Typesense search + multi-host resolver chain
// (HubCloud/HubDrive/PixelDrain/HUBCDN/HdStream4u/StreamTape/FileMoon/StreamWish).
//
// NOTE: set TMDB_API_KEY below (free key from themoviedb.org) — used to turn
// the TMDB ID Nuvio passes in into a title for searching.


// Pure-JS crypto block for Nuvio providers (TV-compat).
// The NuvioTVSmart (webOS) QuickJS guest has NO WebCrypto and no
// TextEncoder/TextDecoder. Everything here is dependency-free ES5-ish JS.
// Contents: UTF-8 codec shims (install only if missing), AES (128/192/256)
// block encrypt+decrypt with key expansion, CBC decrypt (PKCS#7), SHA-256,
// AES-GCM decrypt (12-byte IV, 128-bit tag, no AAD).

// ---------- UTF-8 shims ----------
if (typeof TextEncoder === "undefined") {
  globalThis.TextEncoder = function TextEncoder() {};
  globalThis.TextEncoder.prototype.encode = function (str) {
    str = String(str == null ? "" : str);
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var cp = str.codePointAt(i);
      if (cp > 0xffff) i++;
      if (cp < 0x80) out.push(cp);
      else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return new Uint8Array(out);
  };
}
if (typeof TextDecoder === "undefined") {
  globalThis.TextDecoder = function TextDecoder() {};
  globalThis.TextDecoder.prototype.decode = function (bytes) {
    if (!bytes) return "";
    var out = "", i = 0;
    while (i < bytes.length) {
      var b = bytes[i];
      if (b < 0x80) { out += String.fromCharCode(b); i++; }
      else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) { out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f)); i += 2; }
      else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) { out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f)); i += 3; }
      else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        var cp = ((b & 0x07) << 18) | ((bytes[i + 1] & 0x3f) << 12) | ((bytes[i + 2] & 0x3f) << 6) | (bytes[i + 3] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); i += 4;
      } else i++;
    }
    return out;
  };
}

// ---------- AES core (tables generated at load) ----------
function _gfMul(a, b) {
  var p = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}
var _SBOX = [], _INV_SBOX = [], _M9 = [], _M11 = [], _M13 = [], _M14 = [];
(function _buildAesTables() {
  var inv = new Array(256).fill(0), a, b, i;
  for (a = 1; a < 256; a++) for (b = 1; b < 256; b++) if (_gfMul(a, b) === 1) { inv[a] = b; break; }
  function rotl(x, n) { return ((x << n) | (x >> (8 - n))) & 0xff; }
  for (i = 0; i < 256; i++) {
    var s = inv[i] ^ rotl(inv[i], 1) ^ rotl(inv[i], 2) ^ rotl(inv[i], 3) ^ rotl(inv[i], 4) ^ 0x63;
    _SBOX[i] = s; _INV_SBOX[s] = i;
    _M9[i] = _gfMul(i, 9); _M11[i] = _gfMul(i, 11); _M13[i] = _gfMul(i, 13); _M14[i] = _gfMul(i, 14);
  }
})();
function _expandKey(keyBytes) {
  var Nk = keyBytes.length / 4, Nr = Nk + 6, w = [], i;
  for (i = 0; i < keyBytes.length; i++) w[i] = keyBytes[i];
  var rcon = 1;
  for (var j = Nk; j < 4 * (Nr + 1); j++) {
    var temp = [w[4 * (j - 1)], w[4 * (j - 1) + 1], w[4 * (j - 1) + 2], w[4 * (j - 1) + 3]];
    if (j % Nk === 0) {
      temp = [_SBOX[temp[1]] ^ rcon, _SBOX[temp[2]], _SBOX[temp[3]], _SBOX[temp[0]]];
      rcon = _gfMul(rcon, 2);
    } else if (Nk > 6 && j % Nk === 4) {
      temp = [_SBOX[temp[0]], _SBOX[temp[1]], _SBOX[temp[2]], _SBOX[temp[3]]];
    }
    for (var t = 0; t < 4; t++) w[4 * j + t] = w[4 * (j - Nk) + t] ^ temp[t];
  }
  return { w: w, Nr: Nr };
}
function _encBlock(rk, input, offset) {
  var w = rk.w, Nr = rk.Nr, s = new Array(16), i, r, c;
  for (i = 0; i < 16; i++) s[i] = input[offset + i] ^ w[i];
  for (r = 1; r < Nr; r++) {
    var t = new Array(16);
    for (c = 0; c < 4; c++) for (var row = 0; row < 4; row++) t[c * 4 + row] = _SBOX[s[((c + row) % 4) * 4 + row]];
    for (c = 0; c < 4; c++) {
      var a0 = t[c * 4], a1 = t[c * 4 + 1], a2 = t[c * 4 + 2], a3 = t[c * 4 + 3];
      s[c * 4] = _gfMul(a0, 2) ^ _gfMul(a1, 3) ^ a2 ^ a3 ^ w[16 * r + c * 4];
      s[c * 4 + 1] = a0 ^ _gfMul(a1, 2) ^ _gfMul(a2, 3) ^ a3 ^ w[16 * r + c * 4 + 1];
      s[c * 4 + 2] = a0 ^ a1 ^ _gfMul(a2, 2) ^ _gfMul(a3, 3) ^ w[16 * r + c * 4 + 2];
      s[c * 4 + 3] = _gfMul(a0, 3) ^ a1 ^ a2 ^ _gfMul(a3, 2) ^ w[16 * r + c * 4 + 3];
    }
  }
  var out = new Array(16);
  for (c = 0; c < 4; c++) for (var row2 = 0; row2 < 4; row2++) out[c * 4 + row2] = _SBOX[s[((c + row2) % 4) * 4 + row2]] ^ w[16 * Nr + c * 4 + row2];
  return out;
}
function _decBlock(rk, input, offset) {
  var w = rk.w, Nr = rk.Nr, s = new Array(16), i, r, c;
  for (i = 0; i < 16; i++) s[i] = input[offset + i] ^ w[16 * Nr + i];
  for (r = Nr - 1; r >= 1; r--) {
    var t = new Array(16);
    for (c = 0; c < 4; c++) for (var row = 0; row < 4; row++) t[c * 4 + row] = _INV_SBOX[s[((c - row + 4) % 4) * 4 + row]];
    for (i = 0; i < 16; i++) s[i] = t[i] ^ w[16 * r + i];
    for (c = 0; c < 4; c++) {
      var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
      s[c * 4] = _M14[a0] ^ _M11[a1] ^ _M13[a2] ^ _M9[a3];
      s[c * 4 + 1] = _M9[a0] ^ _M14[a1] ^ _M11[a2] ^ _M13[a3];
      s[c * 4 + 2] = _M13[a0] ^ _M9[a1] ^ _M14[a2] ^ _M11[a3];
      s[c * 4 + 3] = _M11[a0] ^ _M13[a1] ^ _M9[a2] ^ _M14[a3];
    }
  }
  var out = new Array(16);
  for (c = 0; c < 4; c++) for (var row2 = 0; row2 < 4; row2++) out[c * 4 + row2] = _INV_SBOX[s[((c - row2 + 4) % 4) * 4 + row2]] ^ w[c * 4 + row2];
  return out;
}
function _toArr(u8) { var a = []; for (var i = 0; i < u8.length; i++) a.push(u8[i]); return a; }
function _toU8(arr) { return new Uint8Array(arr); }
// AES-CBC decrypt (PKCS#7 unpad). keyBytes/ivBytes/cipherBytes: Uint8Array. Returns Uint8Array.
function aesCbcDecryptBytes(keyBytes, ivBytes, cipherBytes) {
  var rk = _expandKey(_toArr(keyBytes));
  var out = [], prev = _toArr(ivBytes), i, k;
  for (var off = 0; off + 16 <= cipherBytes.length; off += 16) {
    var block = _decBlock(rk, cipherBytes, off);
    for (k = 0; k < 16; k++) out.push(block[k] ^ prev[k]);
    prev = _toArr(cipherBytes.subarray ? cipherBytes.subarray(off, off + 16) : cipherBytes.slice(off, off + 16));
  }
  if (out.length) {
    var pad = out[out.length - 1];
    if (pad >= 1 && pad <= 16) out = out.slice(0, out.length - pad);
  }
  return _toU8(out);
}

// ---------- SHA-256 (returns Uint8Array(32)) ----------
function sha256BytesPure(inputBytes) {
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  function rr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
  var msg = Array.prototype.slice.call(inputBytes);
  var bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  // 64-bit length (inputs here are small; high 32 bits handled properly anyway)
  var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
           (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  var w = new Array(64);
  for (var off = 0; off < msg.length; off += 64) {
    var t;
    for (t = 0; t < 16; t++) w[t] = ((msg[off + 4 * t] << 24) | (msg[off + 4 * t + 1] << 16) | (msg[off + 4 * t + 2] << 8) | msg[off + 4 * t + 3]) >>> 0;
    for (t = 16; t < 64; t++) {
      var s0 = (rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
      var s1 = (rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) >>> 0;
      var ch = ((e & f) ^ (~e & g)) >>> 0;
      var temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      var S0 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  var out = new Uint8Array(32);
  for (var i = 0; i < 8; i++) {
    out[4 * i] = (H[i] >>> 24) & 255; out[4 * i + 1] = (H[i] >>> 16) & 255;
    out[4 * i + 2] = (H[i] >>> 8) & 255; out[4 * i + 3] = H[i] & 255;
  }
  return out;
}

// ---------- AES-GCM decrypt (12-byte IV, tag appended or separate, no AAD) ----------
// encrypted: Uint8Array = ciphertext || tag(16). Returns Uint8Array plaintext. Throws on bad tag.
function _ghashMul(x, y) {
  var z = new Array(16).fill(0), v = Array.prototype.slice.call(y), i, j;
  for (i = 0; i < 16; i++) {
    for (j = 7; j >= 0; j--) {
      if ((x[i] >> j) & 1) { for (var k = 0; k < 16; k++) z[k] ^= v[k]; }
      var lsb = v[15] & 1;
      for (var m = 15; m > 0; m--) v[m] = ((v[m] >>> 1) | ((v[m - 1] & 1) << 7)) & 0xff;
      v[0] = (v[0] >>> 1) & 0xff;
      if (lsb) v[0] ^= 0xe1;
    }
  }
  return z;
}
function _ghash(H, data) {
  var y = new Array(16).fill(0);
  for (var off = 0; off < data.length; off += 16) {
    for (var i = 0; i < 16; i++) y[i] ^= (data[off + i] || 0);
    y = _ghashMul(y, H);
  }
  return y;
}
function aesGcmDecryptBytes(keyBytes, ivBytes, ctAndTag) {
  if (ctAndTag.length < 16) throw new Error("gcm: too short");
  var ct = ctAndTag.subarray(0, ctAndTag.length - 16);
  var tag = ctAndTag.subarray(ctAndTag.length - 16);
  var rk = _expandKey(_toArr(keyBytes));
  var H = _encBlock(rk, new Array(16).fill(0), 0);
  var J0 = _toArr(ivBytes).concat([0, 0, 0, 1]);
  // GHASH over ciphertext + length block (AAD empty)
  var ghInput = _toArr(ct);
  while (ghInput.length % 16 !== 0) ghInput.push(0);
  var bitLen = ct.length * 8;
  var lenBlock = new Array(16).fill(0);
  lenBlock[11] = (bitLen >>> 24) & 255; lenBlock[12] = (bitLen >>> 16) & 255;
  lenBlock[13] = (bitLen >>> 8) & 255; lenBlock[14] = 0; lenBlock[15] = bitLen & 255;
  // length block: high 64 bits = AAD bits (0), low 64 bits = C bits
  lenBlock = new Array(16).fill(0);
  lenBlock[8] = 0; lenBlock[9] = 0; lenBlock[10] = 0; lenBlock[11] = 0;
  lenBlock[12] = (bitLen >>> 24) & 255; lenBlock[13] = (bitLen >>> 16) & 255;
  lenBlock[14] = (bitLen >>> 8) & 255; lenBlock[15] = bitLen & 255;
  var S = _ghash(H, ghInput.concat(lenBlock));
  var EJ0 = _encBlock(rk, J0, 0);
  for (var i = 0; i < 16; i++) {
    if ((S[i] ^ EJ0[i]) !== tag[i]) throw new Error("gcm: invalid tag");
  }
  // CTR decryption starting at inc32(J0)
  var counter = J0.slice();
  var out = new Uint8Array(ct.length);
  for (var off = 0; off < ct.length; off += 16) {
    // inc32
    var n = ((counter[12] << 24) | (counter[13] << 16) | (counter[14] << 8) | counter[15]) >>> 0;
    n = (n + 1) >>> 0;
    counter[12] = (n >>> 24) & 255; counter[13] = (n >>> 16) & 255; counter[14] = (n >>> 8) & 255; counter[15] = n & 255;
    var ks = _encBlock(rk, counter, 0);
    for (var j = 0; j < 16 && off + j < ct.length; j++) out[off + j] = ct[off + j] ^ ks[j];
  }
  return out;
}

var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";

var FALLBACK_DOMAIN = "https://hdhub4u.glass";
var DOMAINS_URL = "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json";
// __SELF_HEALING__ v1 (2026-12-08, hdhub4u16.js): the HubCloud host moves —
// hubcloud.ist now redirects to hubcloud.mov, and both live domain lists
// say hubcloud.mov. Resolve it live from urls.json ("hubcloud" key) the
// same way the site domain is resolved from domains.json: live value
// first, baked .mov as fallback (the old .ist host redirects to .mov).
// Used as the Referer on HubCloud drive-page fetches below; the drive URLs themselves already
// come live from the post pages, so row URLs never change.
var URLS_JSON = "https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json";
var HUBCLOUD_BASE = "https://hubcloud.mov";
var hubCloudCache = null;
var hubCloudPromise = null;
function resolveHubCloudHost() {
  if (hubCloudCache) return Promise.resolve(hubCloudCache);
  if (hubCloudPromise) return hubCloudPromise;
  hubCloudPromise = getJson(URLS_JSON, 8000).then(function (j) {
    var h = j && j.hubcloud;
    if (h && typeof h === "string" && h.indexOf("http") === 0) HUBCLOUD_BASE = h.replace(/\/+$/, "");
    hubCloudCache = HUBCLOUD_BASE;
    return hubCloudCache;
  }).catch(function () {
    hubCloudCache = HUBCLOUD_BASE;
    return hubCloudCache;
  });
  return hubCloudPromise;
}

var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
var HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.5",
  Cookie: "xla=s4t",
};

var domainCache = null;

// ---------- helpers ----------

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function getText(url, timeoutMs, extraHeaders) {
  var headers = Object.assign({}, HEADERS, extraHeaders || {});
  return fetchWithTimeout(url, { headers: headers }, timeoutMs || 15000).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.text();
  });
}

function getJson(url, timeoutMs, extraHeaders) {
  var headers = Object.assign({}, HEADERS, extraHeaders || {});
  return fetchWithTimeout(url, { headers: headers }, timeoutMs || 15000).then(function (res) {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  });
}

// robust base64 decode (handles missing padding)
function b64decode(s) {
  s = String(s).replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  var bin = atob(s);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function b64ToStr(s) {
  return new TextDecoder().decode(b64decode(s));
}

function rot13(str) {
  return String(str).replace(/[a-zA-Z]/g, function (ch) {
    var base = ch <= "Z" ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function hexToBytes(hex) {
  hex = String(hex).replace(/\s/g, "");
  var out = new Uint8Array(hex.length / 2);
  for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function aesCbcDecryptHex(hexStr, keyStr, ivStr) {
  var keyBytes = new TextEncoder().encode(keyStr);
  var ivBytes = new TextEncoder().encode(ivStr);
  var dataBytes = hexToBytes(hexStr);
  var pt = aesCbcDecryptBytes(keyBytes, ivBytes, dataBytes);
  return Promise.resolve(new TextDecoder().decode(pt));
}

// v1.1.5 note: cleanTitle MUST strip every non-title token the site puts
// in post titles (bare audio channels "2.0"/"5.1"/"7.1", "DD", the
// "| TVSeries" category tag) — the exact gate compares the cleaned title,
// so any leftover token breaks the match (e.g. "Breaking Bad 2.0 5.1
// TVSeries" never equals "Breaking Bad"). The old Dice gate tolerated
// leftovers; the exact gate cannot. v1.1.5 adds the cut phrases
// ("Extended Cut", "Director's Cut", "Theatrical Cut"): "Jawan (2023)
// ... [Extended Cut]" cleaned to "Jawan Cut" and failed the gate.
function cleanTitle(raw) {
  return String(raw || "")
    .replace(/\s+details\s*$/i, "")
    .replace(/\b(720p|1080p|2160p|480p|4k|ds4k|hd|fhd|uhd|webrip|web-dl|webdl|bluray|blu-ray|hdtc|hdcam|hevc|x265|x264|avc|10bit|hdr10?|sdr|dv|dolby|atmos|dts|truehd|opus|dd[0-9.]+|dd|2\.0|5\.1|7\.1|aac|mp3|flac|ac3|hindi|english|dual|multi|audio|tamil|telugu|punjabi|malayalam|kannada|bengali|marathi|season\s*\d+|s\d{2}|e\d{2}|full\s*(?:movie|series)|all\s*episodes?|remux|dubbed|extended\s*cut|director'?s\s*cut|theatrical\s*cut|extended|theatrical|unrated|remastered|restored|imax|cam|ts|dvdrip|dvdscr|bdrip|brrip|hdrip|hdts|predvd|digital|hq|esubs|org|v\d+|nf|amzn|netflix|hotstar|jio|zee5|sony|primevideo|voot|proper|retail|final|web\s*series|tv\s*series|bonus\s*episodes?|series)\b/gi, "")
    .replace(/[([–-]\s*(?:19[5-9]\d|20[0-2]\d)\s*[\])]?/g, " ")
    .replace(/\b(?:19[5-9]\d|20[0-2]\d)\b/g, "")
    .replace(/[|&/\\[\]()]+/g, " ")
    .replace(/[-_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractYear(text) {
  var m = /\b(19[5-9]\d|20[0-2]\d)\b/.exec(String(text || ""));
  return m ? m[1] : undefined;
}

function extractQuality(text) {
  text = String(text || "");
  if (/2160p|4k/i.test(text)) return "2160p";
  if (/1080p/i.test(text)) return "1080p";
  if (/720p/i.test(text)) return "720p";
  if (/480p/i.test(text)) return "480p";
  return "HD";
}

// __EXACT_TITLE_GATE__ v3 (2026-11-25): the old pickBest used a Dice
// score with a 0.4 threshold — 40% word overlap accepted, so a
// wrong-but-similar title could win (e.g. "The Matrix Reloaded" for
// "The Matrix"), and the pick call passed no year, so the year penalty
// never applied. The gate is now exact: a post is accepted ONLY when
// its normalized title EQUALS the TMDB title (or a TMDB alternative
// title). No substring, no prefix, no score threshold, no best-of-fuzzy
// fallback — a title the site does not carry returns [] (honest 0).
// Normalization: lowercase, & -> and, non-alphanumerics -> space,
// collapse spaces, strip a leading the/a/an. A post that carries a year
// must match the TMDB year within 1 for movies, within 2 for series
// (multi-year runs); a post with no year is not year-checked.
function normTitle(s) {
  var t = String(s || "").toLowerCase();
  t = t.replace(/&amp;/g, "and").replace(/&/g, "and");
  t = t.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  t = t.replace(/^(the|a|an)\s+/, "");
  return t;
}
function titlesEqual(a, b) {
  var na = normTitle(a), nb = normTitle(b);
  return !!na && !!nb && na === nb;
}
function rowYear(row) {
  var y = row.year || row.releaseYear || row.release_year || null;
  if (y) { var m = /(\d{4})/.exec(String(y)); if (m) return parseInt(m[1], 10); }
  var d = row.releaseDate || row.release_date || row.firstAirDate || "";
  if (d) { var m2 = /(\d{4})/.exec(String(d)); if (m2) return parseInt(m2[1], 10); }
  return null;
}
// Gate-safe alias recall: TMDB /alternative_titles, Latin-script only,
// shortest first, cap 4, each tried through the SAME exact gate.
function tmdbAltTitles(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY,
    {}, 10000
  ).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return [];
      var list = j.titles || j.results || [];
      var out = [], seen = {};
      for (var i = 0; i < list.length; i++) {
        var t = String((list[i] && (list[i].title || list[i].name)) || "").trim();
        if (!t || seen[t]) continue;
        // Latin-script only: reject CJK / Cyrillic / Arabic / Hebrew ranges.
        if (/[\u0400-\u04FF\u4E00-\u9FFF\u0600-\u06FF\u0590-\u05FF\u0E00-\u0E7F\u3040-\u30FF]/.test(t)) continue;
        if (!/[a-zA-Z]/.test(t)) continue;
        seen[t] = true; out.push(t);
      }
      out.sort(function (a, b) { return a.length - b.length; });
      return out.slice(0, 4);
    })
    .catch(function () { return []; });
}
// One search through the exact gate for a single candidate name.
// Series: the pool is narrowed to the requested season first (see
// seasonMatchesItem), so a same-title post for another season can never
// win. Returns the matching post or null.
function findExactMatch(name, meta, mediaType, seasonNum, _t0) {
  return searchSite(name, _t0).then(function (items) {
    if (!items.length) return null;
    var pool = items;
    if (mediaType === "tv" && seasonNum != null) {
      var seasonPool = items.filter(function (it) { return seasonMatchesItem(it, seasonNum); });
      if (!seasonPool.length) return null;
      pool = seasonPool;
    }
    var tol = mediaType === "tv" ? 2 : 1;
    for (var i = 0; i < pool.length; i++) {
      var it = pool[i];
      if (!titlesEqual(it.title, name)) continue;
      if (meta.year) {
        var ry = rowYear(it);
        if (ry && Math.abs(ry - meta.year) > tol) continue;
      }
      return it;
    }
    return null;
  }).catch(function () { return null; });
}

// ---------- TMDB ----------

function tmdbMeta(tmdbId, mediaType) {
  if (!TMDB_API_KEY || TMDB_API_KEY === "<redacted>") return Promise.resolve(null);
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout(
    "https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=external_ids",
    {}, 12000
  ).then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j || !(j.title || j.name)) return null;
      var d = j.release_date || j.first_air_date || "";
      var meta = {
        title: j.title || j.name,
        year: d ? parseInt(d.slice(0, 4), 10) : null,
        imdbId: (j.external_ids && j.external_ids.imdb_id) || ""
      };
      // Alternative titles are only needed if the canonical search
      // misses: start them as a floating promise (it overlaps the
      // canonical search) instead of awaiting them on every title.
      meta.aliases = [];
      meta.aliasesP = tmdbAltTitles(tmdbId, mediaType);
      return meta;
    })
    .catch(function () { return null; });
}

// ---------- domain ----------

function getActiveDomain() {
  if (domainCache) return Promise.resolve(domainCache);
  return getJson(DOMAINS_URL, 8000).then(function (d) {
    var domain = d && d.HDHUB4u ? String(d.HDHUB4u).trim() : "";
    domainCache = (domain && domain.indexOf("http") === 0) ? domain : FALLBACK_DOMAIN;
    return domainCache;
  }).catch(function () {
    domainCache = FALLBACK_DOMAIN;
    return domainCache;
  });
}

function rebaseUrl(url, activeDomain) {
  var base = activeDomain.replace(/\/+$/, "");
  if (url.indexOf("http") !== 0) return base + "/" + url.replace(/^\/+/, "");
  try {
    var u = new URL(url);
    if (/hdhub4u/i.test(u.hostname)) return base + u.pathname + u.search + u.hash;
  } catch (e) {}
  return url;
}

// ---------- search ----------
// Primary: Typesense JSON API. Fallback: HTML search page (regex-parsed).

function searchSiteHtml(query, activeDomain) {
  var url = activeDomain.replace(/\/+$/, "") + "/?s=" + encodeURIComponent(query);
  return getText(url, 15000).then(function (html) {
    if (!html) return [];
    var items = [], seen = {};
    // <li class="thumb ..."><figure><a href="/slug/" aria-label="Title"...>
    var re = /<li[^>]*class="[^"]*thumb[^"]*"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*?(?:aria-label="([^"]+)"|title="([^"]+)")/gi, m;
    while ((m = re.exec(html)) !== null) {
      var href = m[1], rawTitle = (m[2] || m[3] || "").replace(/&#0?38;/g, "&");
      if (!href || href === "#" || seen[href]) continue;
      if (/^\/category\/|^\/page\//i.test(href)) continue;
      seen[href] = 1;
      var fullUrl = href.indexOf("http") === 0 ? href : activeDomain.replace(/\/+$/, "") + href;
      var slug = fullUrl.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
      if (!slug) continue;
      items.push({ slug: slug, title: cleanTitle(rawTitle), year: extractYear(rawTitle + " " + slug), url: fullUrl });
      if (items.length >= 20) break;
    }
    return items;
  }).catch(function () { return []; });
}

function searchSite(query, _t0) {
  return getActiveDomain().then(function (activeDomain) {
    var apiUrl =
      "https://search.pingora.fyi/collections/post/documents/search" +
      "?q=" + encodeURIComponent(query) +
      "&query_by=post_title,category&query_by_weights=4,2" +
      "&sort_by=sort_by_date:desc&limit=20&highlight_fields=none&use_cache=true&page=1";
    return getJson(apiUrl, 10000, { Referer: FALLBACK_DOMAIN }).then(function (data) {
      var items = [];
      var hits = (data && data.hits) || [];
      hits.forEach(function (hit) {
        var doc = hit.document || {};
        if (!doc.permalink || !doc.post_title) return;
        var fullUrl = rebaseUrl(doc.permalink, activeDomain);
        var slug = fullUrl.replace(/^https?:\/\/[^/]+\//, "").replace(/\/$/, "");
        items.push({
          slug: slug,
          title: cleanTitle(doc.post_title),
          year: extractYear(doc.post_title),
          url: fullUrl,
        });
      });
      if (items.length > 0) return items;
      // Empty-path start-deadline, raised 15s -> 35s (v1.1.10 tune):
      // when Typesense misses, this fallback is the ONLY way to the
      // post, and skipping it at 15s returned [] after the chain-retry
      // window (<20s) had already closed — a deterministic zero the
      // postlude could never re-run. Only skip once so slow that the
      // extra hop cannot land inside the app budget anyway.
      if (_t0 && Date.now() - _t0 > 35000) return [];
      return searchSiteHtml(query, activeDomain);
    }).catch(function () {
      if (_t0 && Date.now() - _t0 > 35000) return [];
      return searchSiteHtml(query, activeDomain);
    });
  });
}

// ---------- redirect link decode (s('o','...') obfuscation) ----------

function decodeRedirectPayload(combined) {
  try {
    var step1 = b64ToStr(combined);
    var step2 = b64ToStr(step1);
    var step3 = rot13(step2);
    var jsonStr = b64ToStr(step3);
    var json = JSON.parse(jsonStr);
    if (json.o) {
      var u = b64ToStr(json.o).trim();
      if (u.indexOf("http") === 0) return u;
    }
    return null;
  } catch (e) { return null; }
}

function getRedirectLinks(pageHtml) {
  var regex = /s\('o','([A-Za-z0-9+/=]+)'|ck\('_wp_http_\d+','([^']+)'/g;
  var combined = "", m;
  while ((m = regex.exec(pageHtml)) !== null) { combined += (m[1] || m[2] || ""); }
  if (!combined) return Promise.resolve(null);
  return Promise.resolve(decodeRedirectPayload(combined));
}

// ---------- host resolvers ----------

function detectHost(url) {
  var u = String(url).toLowerCase();
  if (u.indexOf("pixeldrain.com") !== -1 || u.indexOf("pixeldrain.dev") !== -1) return "PixelDrain";
  if (u.indexOf("streamtape.") !== -1) return "StreamTape";
  if (u.indexOf("hubcloud.") !== -1) return "HubCloud";
  if (u.indexOf("hubdrive.") !== -1) return "HubDrive";
  if (u.indexOf("hblinks.") !== -1 || u.indexOf("hubstreamdad.") !== -1) return "Hblinks";
  if (u.indexOf("hdstream4u.") !== -1 || u.indexOf("hubstream.") !== -1) return "HdStream4u";
  if (u.indexOf("hubcdn.") !== -1) return "HUBCDN";
  if (u.indexOf("filemoon.") !== -1) return "FileMoon";
  if (u.indexOf("streamwish.") !== -1 || u.indexOf("wishfast.") !== -1) return "StreamWish";
  if (u.indexOf("doodstream") !== -1 || /dood\./.test(u)) return "DoodStream";
  return "Direct";
}

function isArchiveFile(url) {
  return /\.(zip|rar|7z)(?:["'?]|$)/i.test(String(url).split("?")[0]);
}

// Pixeldrain checks MUST NOT carry the provider HEADERS Cookie: that
// cookie makes pixeldrain.com stall the request indefinitely (verified:
// same info URL answers in ~1.5s without it, hangs 15s+ with it), which
// hangs the whole chain because the platform fetch has no timeout here.
var PD_HEADERS = { "User-Agent": UA, Accept: "application/json" };
// PixelDrain serves the same API on .com and .dev (audit 2026-12-07: both
// answer /info). Baked host is .com; on any transport/HTTP failure retry
// once on .dev. A positively-dead answer (success:false) is final — the
// file is gone on both hosts — so only a failed check retries.
var PD_HOSTS = ["https://pixeldrain.com", "https://pixeldrain.dev"];
function resolvePixelDrain(url) {
  var m = /\/(?:file|u)\/([a-zA-Z0-9]+)/.exec(url);
  if (!m) return Promise.resolve(null);
  var fileId = m[1];
  function tryHost(idx) {
    var host = PD_HOSTS[idx];
    return fetchWithTimeout(host + "/api/file/" + fileId + "/info", { headers: PD_HEADERS }, 7000).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    }).then(function (info) {
      if (info && info.success === true) return host + "/api/file/" + fileId + "?download";
      if (info && info.success === false) return null;
      throw new Error("pd: unknown");
    }).catch(function () {
      if (idx + 1 < PD_HOSTS.length) return tryHost(idx + 1);
      return null;
    });
  }
  return tryHost(0);
}

// extract all <a class="btn" href> links from html (regex, no cheerio).
// Attribute-order independent: hubcloud generation pages put href BEFORE
// class (e.g. <a href="..." class="btn ...">), which the old class-first
// regex missed entirely, zeroing every hubcloud-routed title.
function extractBtnLinks(html) {
  var out = [];
  var re = /<a\b[^>]*>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var tag = m[0];
    if (!/class="[^"]*btn/i.test(tag)) continue;
    var hm = /href="([^"]+)"/i.exec(tag);
    if (!hm) continue;
    var end = html.indexOf("</a>", re.lastIndex);
    var inner = end !== -1 ? html.substring(re.lastIndex, end) : "";
    out.push({ href: hm[1], label: inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase() });
  }
  return out;
}

// Tri-state pixeldrain liveness: true = alive, false = positively dead,
// null = unknown (check failed; fail-open, keep the link). Reads the info
// body even on 404 (getJson throws on !ok, which would mask success:false
// as unknown) and uses cookie-free headers (see PD_HEADERS note above).
function pdState(url) {
  // Returns { alive: true|false|null, download: <url|null> } — when the
  // info call proves the file alive it also yields the download URL, so
  // the caller never re-fetches the same /info to build it.
  var m = /\/(?:file|u)\/([a-zA-Z0-9]+)/.exec(url);
  if (!m) return Promise.resolve({ alive: null, download: null });
  var fileId = m[1];
  // Self-healing: same .com -> .dev fallback as resolvePixelDrain, but
  // only on a failed check (null/unknown). A positive answer on either
  // host is final: true = alive, false = positively dead on both.
  function tryHost(idx) {
    var host = PD_HOSTS[idx];
    return fetchWithTimeout(host + "/api/file/" + fileId + "/info", { headers: PD_HEADERS }, 7000).then(function (res) {
      return res.json();
    }).then(function (info) {
      if (!info) throw new Error("pd: empty");
      if (info.success === true) return { alive: true, download: host + "/api/file/" + fileId + "?download" };
      if (info.success === false) return { alive: false, download: null };
      throw new Error("pd: unknown");
    }).catch(function () {
      if (idx + 1 < PD_HOSTS.length) return tryHost(idx + 1);
      return { alive: null, download: null };
    });
  }
  return tryHost(0);
}

function resolveHubCloud(url, _t0) {
  var base = "";
  try { var u = new URL(url); base = u.protocol + "//" + u.host; } catch (e) {}
  function fetchPage(pageUrl, referer) {
    return getText(pageUrl, 15000, referer ? { Referer: referer } : null).catch(function () { return null; });
  }
  // Self-healing: the Referer comes from the live-resolved HubCloud host
  // (urls.json "hubcloud" key, baked .mov, then .ist), so a HubCloud move
  // stops breaking the drive-page fetches. The drive URL itself already
  // came live from the post page, so row URLs never change.
  return resolveHubCloudHost().then(function (host) {
    var referer = host + "/";
    return fetchPage(url, referer).then(function (html) {
    if (!html) return null;
    // #download element with x-href (base64) or href
    var dl = /<[^>]*id="download"[^>]*>/i.exec(html);
    var pageUrl = url;
    if (dl) {
      var tag = dl[0];
      var href = /href="([^"]+)"/i.exec(tag);
      var xhref = /x-href="([^"]+)"/i.exec(tag);
      var raw = href ? href[1] : (xhref ? b64ToStr(xhref[1]) : "");
      if (raw) pageUrl = raw.indexOf("http") === 0 ? raw : base + "/" + raw.replace(/^\//, "");
    }
    if (pageUrl !== url) return fetchPage(pageUrl, referer);
    return html;
  }).then(function (html) {
    if (!html) return null;
    var buttons = extractBtnLinks(html);
    // Drop positively-dead pixeldrain links before choosing, so a dead
    // mirror (e.g. negn6f, 404) can never shadow a live one. Fail-open:
    // unknown liveness keeps the link, and an all-dead list returns null
    // rather than serving a known-dead file. Checks run lazily in
    // button order only up to the first winning button (buttons after
    // the winner are never checked); once the chain is already slow,
    // checks are skipped entirely (same fail-open rule).
    function scan(i, firstLive) {
      if (i >= buttons.length) return firstLive;
      var b = buttons[i];
      var isPd = /pixeldra/i.test(b.href);
      var skipCheck = _t0 && Date.now() - _t0 > 19000;
      var checkP = (isPd && !skipCheck) ? pdState(b.href) : Promise.resolve(null);
      return checkP.then(function (pd) {
        if (pd && pd.alive === false) return scan(i + 1, firstLive);
        if (!firstLive && b.href.indexOf("http") === 0) firstLive = b.href;
        if (b.href.indexOf("http") !== 0 && b.href.indexOf("//") !== 0) return scan(i + 1, firstLive);
        var full = b.href.indexOf("//") === 0 ? "https:" + b.href : b.href;
        if (/fsl server|fslv2|s3 server|mega server|download file/.test(b.label)) return full;
        if (/pixeldra|pixel server|pixelserver/.test(b.label)) {
          if (pd && pd.download) return pd.download;
          if (isPd && skipCheck) return full;
          return resolvePixelDrain(full).then(function (pdUrl) { return pdUrl || full; });
        }
        return scan(i + 1, firstLive);
      });
    }
    return scan(0, null);
    });
  });
}

function resolveHubDrive(url, _t0) {
  return getText(url, 15000).then(function (html) {
    if (!html) return null;
    // primary hubcloud button
    var m = /class="[^"]*btn-primary[^"]*btn-success1[^"]*"[^>]*href="([^"]+)"/i.exec(html) ||
            /href="([^"]+)"[^>]*class="[^"]*btn-primary[^"]*btn-success1/i.exec(html);
    var href = m ? m[1] : null;
    if (!href) {
      var re = /href="(https?:\/\/[^"]*hubcloud[^"]*)"/gi, mm;
      while ((mm = re.exec(html)) !== null) { href = mm[1]; break; }
    }
    if (href && href.indexOf("http") === 0) {
      if (/hubcloud/i.test(href)) return resolveHubCloud(href, _t0);
      return resolveLink(href, "HD", _t0).then(function (r) { return r ? r.url : null; });
    }
    return null;
  }).catch(function () { return null; });
}

function resolveHblinks(url, _t0) {
  return getText(url, 15000).then(function (html) {
    if (!html) return null;
    // collect hub* links: prefer <h3>/<h5> anchors, fall back to any anchor
    var links = [];
    var re = /<h[35][^>]*>\s*<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi, m;
    while ((m = re.exec(html)) !== null) links.push(m[1]);
    if (!links.length) {
      var re2 = /<a[^>]*href="(https?:\/\/(?:hubcloud|hubdrive|hubcdn)[^"]+)"[^>]*>/gi;
      while ((m = re2.exec(html)) !== null) links.push(m[1]);
    }
    // v1.1.11: drop degenerate hub* links with no file id (the site now
    // posts an empty "Instant Download" https://hubcdn.wiki/file/ as the
    // FIRST h3 link on some posts, e.g. The Matrix). It 404s, and because
    // it consumed link slot 0, the real HubDrive/HubCloud links behind it
    // were then cut by the 34s start-deadline below on slow chains,
    // zeroing the title. Filtering it makes the first real link slot 0
    // (deadline-exempt) again.
    links = links.filter(function (href) {
      return !/hub(?:cdn|drive|cloud)\.[^\/]+\/(?:file|drive)\/?(?:[?#].*)?$/i.test(href);
    });
    var chain = Promise.resolve(null);
    links.forEach(function (href, linkIdx) {
      chain = chain.then(function (done) {
        if (done) return done;
        // Start-deadline between links, raised 15s -> 34s (v1.1.10
        // tune): the collector abandons this job as soon as enough
        // rows land elsewhere, so still running here means rows are
        // scarce and the next link may be the only live one. Cutting
        // it at 15s turned a slow-but-findable title into a zero.
        if (linkIdx > 0 && _t0 && Date.now() - _t0 > 34000) return null;
        var low = href.toLowerCase();
        if (low.indexOf("hubdrive") !== -1) return resolveHubDrive(href, _t0);
        if (low.indexOf("hubcloud") !== -1) return resolveHubCloud(href, _t0);
        if (low.indexOf("hubcdn") !== -1) return resolveHUBCDN(href);
        return resolveLink(href, "HD", _t0).then(function (r) { return r ? r.url : null; });
      });
    });
    return chain;
  }).catch(function () { return null; });
}

function resolveHUBCDN(url) {
  return getText(url, 15000).then(function (html) {
    if (!html) return null;
    var m = /reurl\s*=\s*"([^"]+)"/.exec(html);
    if (!m) return null;
    var encoded = m[1].split("?r=")[1];
    if (!encoded) return null;
    var decoded = b64ToStr(encoded);
    var link = decoded.indexOf("link=") !== -1 ? decoded.split("link=").pop().trim() : decoded.trim();
    return link.indexOf("http") === 0 ? link : null;
  }).catch(function () { return null; });
}

function resolveHdStream4u(url) {
  var base = "";
  try { var u = new URL(url); base = u.protocol + "//" + u.host; } catch (e) { return Promise.resolve(null); }
  var hash = url.split("#").pop().split("/").pop() || "";
  if (!hash) return Promise.resolve(null);
  return getText(base + "/api/v1/video?id=" + encodeURIComponent(hash), 10000, {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:134.0) Gecko/20100101 Firefox/134.0",
  }).then(function (encoded) {
    encoded = (encoded || "").trim();
    if (!encoded) return null;
    var KEY = "kiemtienmua911ca";
    var IVS = ["1234567890oiuytr", "0123456789abcdef"];
    var chain = Promise.resolve(null);
    IVS.forEach(function (iv) {
      chain = chain.then(function (done) {
        if (done) return done;
        return aesCbcDecryptHex(encoded, KEY, iv).catch(function () { return null; });
      });
    });
    return chain;
  }).then(function (decrypted) {
    if (!decrypted) return null;
    var m = /"source"\s*:\s*"([^"]+)"/.exec(decrypted);
    if (m) return m[1].replace(/\\\//g, "/").replace(/^https/, "http");
    return null;
  }).catch(function () { return null; });
}

function resolveGenericPlayer(url) {
  return getText(url, 15000, { Referer: url }).then(function (html) {
    if (!html) return null;
    var patterns = [
      /file\s*:\s*['"]([^'"]+\.(?:mp4|mkv|m3u8)[^'"]*)['"]/i,
      /"sources"\s*:\s*\[.*?"file"\s*:\s*"([^"]+)"/s,
      /<source[^>]+src=['"]([^'"]+\.(?:mp4|m3u8)[^'"]*)['"]/i,
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i].exec(html);
      if (m && m[1] && m[1].indexOf("http") === 0) return m[1];
    }
    return null;
  }).catch(function () { return null; });
}

function resolveLink(url, qualityHint, _t0) {
  if (!url || url.indexOf("http") !== 0) return Promise.resolve(null);
  var host = detectHost(url);
  var p;
  switch (host) {
    case "PixelDrain": p = resolvePixelDrain(url); break;
    case "HubCloud": p = resolveHubCloud(url, _t0); break;
    case "HubDrive": p = resolveHubDrive(url, _t0); break;
    case "Hblinks": p = resolveHblinks(url, _t0); break;
    case "HdStream4u": p = resolveHdStream4u(url); break;
    case "HUBCDN": p = resolveHUBCDN(url); break;
    case "StreamTape":
    case "FileMoon":
    case "StreamWish":
    case "DoodStream": p = resolveGenericPlayer(url); break;
    case "Direct":
      p = Promise.resolve(/\.(mp4|mkv|avi|m3u8)/i.test(url) ? url : null);
      break;
    default: p = Promise.resolve(url);
  }
  return p.then(function (resolved) {
    if (!resolved) return null;
    return { url: resolved, quality: qualityHint || "HD", host: host };
  });
}

// ---------- extract streams from a content page ----------

var ALLOWED_DOMAINS_RE = /https?:\/\/(?:.*\.)?(hubcloud|hubdrive|hubstream|hdstream4u|hblinks|pixeldrain|pixeldrain\.dev|streamtape|filemoon|streamwish|wishfast|doodstream|dood\.|upstream|mixdrop|1fichier|mp4upload|gofile)\./i;

function extractAnchors(html, qualityFilter) {
  // returns [{url, text}] for <a href> anchors
  var out = [];
  var re = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
  while ((m = re.exec(html)) !== null) {
    var text = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (qualityFilter && !/480|720|1080|2160|4K/i.test(text)) continue;
    out.push({ url: m[1], text: text });
  }
  return out;
}

function extractStreams(pageUrl, season, episode, expectedImdbId, _t0) {
  return getText(pageUrl, 20000).then(function (html) {
    if (!html) return [];
    if (expectedImdbId) {
      var im = /imdb\.com\/title\/(tt\d{7,8})/i.exec(html);
      if (im && im[1] !== expectedImdbId) return [];
    }
    var isSeries = season != null && episode != null;
    var rawLinks = [];
    var seen = {};

    function push(url, ctx) {
      if (!url || url.indexOf("http") !== 0 || seen[url]) return;
      seen[url] = 1;
      rawLinks.push({ url: url, context: ctx || "" });
    }

    if (!isSeries) {
      // h3/h4 links with quality text
      var re = /<h[34][^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, m;
      while ((m = re.exec(html)) !== null) {
        if (/480|720|1080|2160|4K/i.test(m[2])) push(m[1], m[2].replace(/<[^>]+>/g, " "));
      }
      if (rawLinks.length === 0) {
        extractAnchors(html, false).forEach(function (a) {
          if (ALLOWED_DOMAINS_RE.test(a.url)) push(a.url, a.text);
        });
      }
    } else {
      // series: walk the h3/h4 blocks IN ORDER. An episode heading sets the
      // current episode; the link blocks that follow belong to it until the
      // next episode heading. Two layouts exist on the site:
      //  A: "<h4><a>E01</a> | <a>Watch</a></h4>" — number + links in one
      //     block (two ?id= redirect links).
      //  B: "<h4>EPiSODE 1</h4>" then "<h4>720p – Drive | Instant</h4>" —
      //     the heading carries no links; the links live in the following
      //     blocks. The old code only took links from inside the episode
      //     block itself, so layout A never matched ("E01" is not
      //     "EPISODE 1") and layout B's heading had no links — epMap was
      //     always empty and every series fell through to the
      //     allowed-domain fallback (first 10 anchors, usually whole-season
      //     pack links that resolve slowly or not at all).
      // Pack links before the first episode heading belong to no episode
      // and are ignored. Match "Episode N", "EP N", "E N", "EN" (E01, E1);
      // the alternation tries long forms first.
      var epMap = {};
      var hre = /<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi, hm;
      var blocks = [];
      while ((hm = hre.exec(html)) !== null) blocks.push(hm[1]);
      var currentEp = null;
      blocks.forEach(function (block) {
        var text = block.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        var epM = /(?:EPISODE|EP|E)\s*0*(\d+)\b/i.exec(text);
        if (epM) currentEp = parseInt(epM[1], 10);
        if (currentEp == null) return;
        var are = /href="(https?:\/\/[^"]+)"/gi, am;
        while ((am = are.exec(block)) !== null) {
          (epMap[currentEp] = epMap[currentEp] || []).push(am[1]);
        }
      });
      var epLinks = epMap[episode] || [];
      if (epLinks.length === 0) {
        extractAnchors(html, false).forEach(function (a) {
          if (ALLOWED_DOMAINS_RE.test(a.url)) push(a.url, a.text);
        });
      } else {
        epLinks.forEach(function (u) { push(u, ""); });
      }
    }

    if (rawLinks.length === 0) return [];

    // Same capped job set (first 10 links), ordered best-first by the
    // quality in each link's context (stable), resolved through a
    // pipelined pool of 4 instead of one 10-job burst of deep
    // sub-chains (v1.1.10 tune of the v1.1.9 waves-of-3: PHM 5 rows
    // in 50.8s, Matrix 0 in 36s). Waves waited for the slowest job
    // before starting the next three or even checking "enough", and
    // the 15s empty gate stopped starting jobs altogether when the
    // first wave came back dead — later links that could have
    // produced rows were never tried, and the empty return landed
    // past the chain-retry window, so it was a final zero. The pool
    // starts the next job the moment a slot frees, checks the
    // early-stop tiers on EVERY completion, and while still empty
    // keeps starting jobs up to 40s: a slow title gets its whole
    // link set tried in one attempt instead of a truncated zero.
    // A fast title runs every job (identical rows); the tiers only
    // abandon pending/unstarted jobs once the chain is already slow
    // and rows are in hand.
    var ordered = rawLinks.slice(0, 10).map(function (link, idx) {
      return { link: link, idx: idx, rank: hdhub4uQualityRank(extractQuality(link.context)) };
    }).sort(function (a, b) {
      var d = b.rank - a.rank;
      return d !== 0 ? d : a.idx - b.idx;
    }).map(function (x) { return x.link; });
    function runJob(link) {
      var finalUrl = link.url;
      var p = Promise.resolve(finalUrl);
      if (finalUrl.indexOf("?id=") !== -1) {
        p = getText(finalUrl, 15000).then(getRedirectLinks).then(function (d) { return d || finalUrl; }).catch(function () { return finalUrl; });
      }
      return p.then(function (fu) {
        var ctx = link.context + " " + pageUrl;
        var q = extractQuality(ctx);
        var sizeM = /[\[(]?(\d+\.?\d*\s*(?:GB|MB))[\])]?/i.exec(link.context);
        return resolveLink(fu, q, _t0).then(function (r) {
          if (!r || isArchiveFile(r.url)) return null;
          return {
            url: r.url,
            quality: r.quality,
            context: link.context || "",
            label: r.quality + " [" + r.host + "]",
            size: sizeM ? sizeM[1].replace(/\s+/, " ") : undefined,
          };
        });
      }).catch(function () { return null; });
    }
    var out = [];
    function enoughRows() {
      if (out.length >= 4) return true;
      if (out.length < 3) return false;
      var has1080 = false, has720 = false;
      out.forEach(function (r) {
        var rank = hdhub4uQualityRank(r.quality);
        if (rank >= 1080) has1080 = true;
        if (rank >= 720 && rank < 1080) has720 = true;
      });
      return has1080 && has720;
    }
    function hasAtLeast(rank) {
      for (var i = 0; i < out.length; i++) {
        if (hdhub4uQualityRank(out[i].quality) >= rank) return true;
      }
      return false;
    }
    // Timer-less collector: no clock can interrupt a hung fetch, so
    // every gate is re-checked when a job completes (and before
    // starting one). Early-stop tiers trade only surplus rows on an
    // already-slow chain — never the first rows, and never while the
    // chain is fast (<=15s runs the full job set, identical rows).
    return new Promise(function (resolve) {
      var next = 0, active = 0, settled = false;
      function elapsed() { return _t0 != null ? Date.now() - _t0 : 0; }
      function finish() {
        if (settled) return;
        settled = true;
        resolve(out);
      }
      function shouldStop() {
        var e = elapsed();
        if (e > 15000 && enoughRows()) return true;
        if (e > 24000 && out.length >= 3 && hasAtLeast(720)) return true;
        if (e > 32000 && out.length >= 2) return true;
        if (e > 38000 && out.length >= 1) return true;
        return false;
      }
      // May another job START? While empty, yes up to 40s — remaining
      // links are the only hope of any row, and a zero returned past
      // 20s gets no chain-retry, so thoroughness beats earliness.
      // With rows in hand, stop starting past 34s and let the jobs
      // already running finish the set.
      function mayStart() {
        var e = elapsed();
        if (next === 0) return true;
        if (!out.length) return e <= 40000;
        return e <= 34000;
      }
      function pump() {
        if (settled) return;
        if (shouldStop()) return finish();
        while (active < 4 && next < ordered.length && mayStart()) {
          var link = ordered[next++];
          active++;
          runJob(link).then(function (r) { done(r); }, function () { done(null); });
        }
        if (!active && (next >= ordered.length || !mayStart())) finish();
      }
      function done(r) {
        active--;
        if (settled) return;
        if (r) out.push(r);
        pump();
      }
      pump();
    });
  }).catch(function () { return []; });
}

// ---------- main ----------

// Series season gate: the site posts ONE page per season ("Breaking Bad
// (Season 1)", "... (Season 5)", ...), and the search returns them all with
// near-identical cleaned titles, so without this gate an S1E1 request could
// pick Season 5's post (date desc) and serve the WRONG season's Episode 1.
// For a series request, keep only posts whose title/slug names the requested
// season (a range "Season 1-5" counts; a post with no season marker at all,
// e.g. a complete-series post, is allowed through). If nothing names the
// season, the caller returns [] rather than a wrong season. The exact title
// gate (findExactMatch) and the IMDb check still apply on top of this.
function seasonMatchesItem(it, seasonNum) {
  if (seasonNum == null) return true;
  var text = (" " + (it.title || "") + " " + (it.slug || "") + " ").toLowerCase();
  var range = /season\s*(\d+)\s*[-–]\s*(\d+)/.exec(text);
  if (range) {
    var a = parseInt(range[1], 10), b = parseInt(range[2], 10);
    return seasonNum >= a && seasonNum <= b;
  }
  var found = false, hit = false, m;
  var re = /season[\s-]*(\d+)/g;
  while ((m = re.exec(text)) !== null) {
    found = true;
    if (parseInt(m[1], 10) === seasonNum) hit = true;
  }
  if (found) return hit;
  var re2 = /\bs0*(\d{1,2})(?:e\d+)?\b/g, m2;
  found = false; hit = false;
  while ((m2 = re2.exec(text)) !== null) {
    found = true;
    if (parseInt(m2[1], 10) === seasonNum) hit = true;
  }
  if (found) return hit;
  return true;
}

// Audio labels (2026-12-22): every language tag in the release
// filename/title already in hand, in filename order, deduped (111477
// pilot pattern). No tags = no label, never invented; Dual/Multi
// labelled as written only when the text says so. A language named
// only for subtitles ("English Subs") is not an audio track and is
// stripped before parsing. Zero extra fetches; label-only.
function audioLangsFrom(text) {
  var s = String(text || "");
  try { s = decodeURIComponent(s); } catch (e) {}
  s = s.replace(/\b(?:hindi|english|tamil|telugu|malayalam|kannada|bengali|punjabi|marathi|urdu|spanish|french|german|japanese|korean|chinese|arabic|russian)[ ._-]?(?:sub|subs|subtitle|subtitles|esub|esubs)\b/gi, " ");
  var langDefs = [["Hindi", /\bhindi\b/i], ["English", /\benglish\b/i], ["Tamil", /\btamil\b/i], ["Telugu", /\btelugu\b/i], ["Malayalam", /\bmalayalam\b/i], ["Kannada", /\bkannada\b/i], ["Bengali", /\bbengali\b/i], ["Punjabi", /\bpunjabi\b/i], ["Marathi", /\bmarathi\b/i], ["Urdu", /\burdu\b/i], ["Spanish", /\bspanish\b/i], ["French", /\bfrench\b/i], ["German", /\bgerman\b/i], ["Japanese", /\bjapanese\b/i], ["Korean", /\bkorean\b/i], ["Chinese", /\bchinese\b/i], ["Arabic", /\barabic\b/i], ["Russian", /\brussian\b/i]];
  var hits = [];
  langDefs.forEach(function (d) { var m = d[1].exec(s); if (m) hits.push({ name: d[0], at: m.index }); });
  hits.sort(function (a, b) { return a.at - b.at; });
  var langs = hits.map(function (h) { return h.name; });
  if (!langs.length && /\bdual[ ._-]audio\b/i.test(s)) langs = ["Dual Audio"];
  else if (!langs.length && /\bdual\b/i.test(s)) langs = ["Dual"];
  if (!langs.length && /\bmulti[ ._-]audio\b/i.test(s)) langs = ["Multi Audio"];
  else if (!langs.length && /\bmulti\b/i.test(s)) langs = ["Multi"];
  return langs.length ? langs : undefined;
}

// __STREAM_LABEL_FORMATTER__ v2: one-line emoji label for every stream.
// Movie:  🎬 <Title> • 📺 <Quality> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Series: 🎬 <Title> • 📺 <Quality> • 📂 Season <N> • 🎞️ Episode <N> • 🔊 <Audio> • 💬 <Subs> • 🖥️ <Provider> • 🗄️ <Server>
// Segments with no data are omitted, except Quality (always shown, "Unknown" fallback).
// Server = explicit server label when the provider knows one, else the stream URL's hostname.
// Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamLabel(o) {
  try {
    o = o || {};
    var parts = [];
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", spa: "Spanish", fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German",
        it: "Italian", ita: "Italian", pt: "Portuguese", por: "Portuguese", ru: "Russian", rus: "Russian",
        ar: "Arabic", ara: "Arabic", bn: "Bengali", ben: "Bengali", zh: "Chinese", chi: "Chinese", zho: "Chinese",
        ja: "Japanese", jpn: "Japanese", ko: "Korean", kor: "Korean", ta: "Tamil", tam: "Tamil", te: "Telugu", tel: "Telugu",
        ml: "Malayalam", mal: "Malayalam", mr: "Marathi", mar: "Marathi", pa: "Punjabi", pan: "Punjabi",
        ur: "Urdu", urd: "Urdu", id: "Indonesian", ind: "Indonesian", ms: "Malay", msa: "Malay", vi: "Vietnamese",
        vie: "Vietnamese", th: "Thai", tha: "Thai", tl: "Filipino", fil: "Filipino", nl: "Dutch", nld: "Dutch",
        sv: "Swedish", swe: "Swedish", da: "Danish", dan: "Danish", fi: "Finnish", fin: "Finnish",
        no: "Norwegian", nor: "Norwegian", pl: "Polish", pol: "Polish", tr: "Turkish", tur: "Turkish",
        uk: "Ukrainian", ukr: "Ukrainian", cs: "Czech", ces: "Czech", cze: "Czech", el: "Greek", ell: "Greek",
        he: "Hebrew", heb: "Hebrew", ro: "Romanian", ron: "Romanian", rum: "Romanian", hu: "Hungarian", hun: "Hungarian", arabic: "Arabic", bengali: "Bengali", chinese: "Chinese", filipino: "Filipino", indonesian: "Indonesian", portuguese: "Portuguese", russian: "Russian", urdu: "Urdu", spanish: "Spanish", french: "French", german: "German", italian: "Italian", japanese: "Japanese", korean: "Korean", tamil: "Tamil", telugu: "Telugu", malayalam: "Malayalam", marathi: "Marathi", punjabi: "Punjabi", vietnamese: "Vietnamese", thai: "Thai", dutch: "Dutch", swedish: "Swedish", danish: "Danish", finnish: "Finnish", norwegian: "Norwegian", polish: "Polish", turkish: "Turkish", ukrainian: "Ukrainian", czech: "Czech", greek: "Greek", hebrew: "Hebrew", romanian: "Romanian", malay: "Malay" };
      if (map[k]) return map[k];
      return str(v);
    }
    var title = str(o.title);
    if (title) parts.push("🎬 " + title);
    var q = str(o.quality);
    if (!q || q.toLowerCase() === "unknown") q = "Unknown";
    parts.push("📺 " + q);
    if (o.season !== undefined && o.season !== null && String(o.season) !== "") parts.push("📂 Season " + o.season);
    if (o.episode !== undefined && o.episode !== null && String(o.episode) !== "") parts.push("🎞️ Episode " + o.episode);
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") parts.push("🔊 " + audio);
    var subs = o.subtitles;
    var langs = [];
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var lg = (subs[i] && typeof subs[i] === "object") ? (subs[i].language || subs[i].name) : subs[i];
        lg = langName(lg);
        if (lg && langs.indexOf(lg) === -1) langs.push(lg);
      }
    } else if (typeof subs === "string" && str(subs)) { langs = [langName(subs)]; }
    if (langs.length) {
      var shown = langs.slice(0, 3).join(", ");
      if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
      parts.push("💬 " + shown);
    }
    var size = str(o.size);
    if (size) parts.push("📦 " + size);
    var extra = str(o.extra);
    if (extra) parts.push(extra);
    var src = str(o.source) || str(o.provider);
    if (src) parts.push("🖥️ " + src);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) parts.push("🗄️ " + server);
    return parts.join(" • ");
  } catch (e) {
    try { return (o && (o.source || o.provider) ? String(o.source || o.provider) : "Stream") + " • " + (o && o.quality ? String(o.quality) : "Unknown"); } catch (e2) { return "Stream"; }
  }
}

// __STREAM_LABEL_FORMATTER__ v4 (size): user-spec body — heading is the provider name (in `name`), body is the essential info.
// Body lines: 🎬 Title [(Year)] | 📂 Season N • 🎞️ Episode N (series only) | 💎 Quality | ⏱️ Runtime | 🔊 Audio | 💾 File size | 🗄️ Server | 💬 Subtitles.
// Only lines with data are shown. Pure string work, no timers, no TextEncoder, no fetch. Never throws.
function formatStreamSize(o) {
  try {
    o = o || {};
    function str(v) { return (v === undefined || v === null) ? "" : String(v).trim(); }
    function langName(v) {
      var k = str(v).toLowerCase();
      var map = { en: "English", eng: "English", english: "English", hi: "Hindi", hin: "Hindi", hindi: "Hindi",
        es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", ru: "Russian",
        ar: "Arabic", bn: "Bengali", zh: "Chinese", ja: "Japanese", ko: "Korean", ta: "Tamil", te: "Telugu",
        ml: "Malayalam", mr: "Marathi", pa: "Punjabi", ur: "Urdu", id: "Indonesian", ms: "Malay",
        vi: "Vietnamese", th: "Thai", tl: "Filipino", nl: "Dutch", sv: "Swedish", da: "Danish",
        fi: "Finnish", no: "Norwegian", pl: "Polish", tr: "Turkish", uk: "Ukrainian", cs: "Czech",
        el: "Greek", he: "Hebrew", ro: "Romanian", hu: "Hungarian" };
      if (map[k]) return map[k];
      return str(v);
    }
    var lines = [];
    var title = str(o.title);
    if (title) {
      var t = "🎬 " + title;
      var year = str(o.year);
      if (year) t += " (" + year + ")";
      lines.push(t);
    }
    if (o.season !== undefined && o.season !== null && String(o.season) !== "" &&
        o.episode !== undefined && o.episode !== null && String(o.episode) !== "")
      lines.push("📂 Season " + o.season + " • 🎞️ Episode " + o.episode);
    var q = str(o.quality);
    if (q && q.toLowerCase() !== "unknown") lines.push("💎 " + q);
    var rt = o.runtime;
    var rtMin = 0;
    if (typeof rt === "number" && rt > 0) rtMin = Math.round(rt);
    else if (typeof rt === "string" && /^\d+$/.test(rt.trim())) rtMin = parseInt(rt.trim(), 10);
    if (rtMin > 0) {
      var rh = Math.floor(rtMin / 60), rm = rtMin % 60;
      lines.push("⏱️ " + (rh > 0 ? rh + "h " + (rm < 10 ? "0" : "") + rm + "m" : rm + "m"));
    }
    var audio = o.audio;
    if (Array.isArray(audio)) audio = audio.filter(function (a) { return str(a); }).join(" / ");
    audio = str(audio);
    if (audio && audio.toLowerCase() !== "unknown") lines.push("🔊 " + audio);
    var size = str(o.size);
    if (size) lines.push("💾 " + size);
    var server = str(o.server);
    if (!server && str(o.url)) {
      var h = str(o.url).split("/")[2] || "";
      server = h.replace(/^www\./, "");
    }
    if (server) lines.push("🗄️ " + server);
    var subs = o.subtitles;
    var langs = [];
    if (Array.isArray(subs)) {
      for (var i = 0; i < subs.length; i++) {
        var lg = (subs[i] && typeof subs[i] === "object") ? (subs[i].language || subs[i].name) : subs[i];
        lg = langName(lg);
        if (lg && langs.indexOf(lg) === -1) langs.push(lg);
      }
    } else if (typeof subs === "string" && str(subs)) { langs = [langName(subs)]; }
    if (langs.length) {
      var shown = langs.slice(0, 3).join(", ");
      if (langs.length > 3) shown += " +" + (langs.length - 3) + " more";
      lines.push("💬 " + shown);
    }
    return lines.join("\n");
  } catch (e) { return ""; }
}


// Secret gist holding the user's tokens (same file the showbox/gramcinema
// tokens live in). SCRAPER_SETTINGS always wins; the gist is only read when
// a key is missing from settings. The keys are never in the repo.
var TOKEN_FILE_URL = 'https://gist.githubusercontent.com/rareanimeaddon-blip/6fc363ac74cb8921d61c07a2c6bb59d6/raw/gistfile1.txt';
var _fileTokens = null;
var _fileTokensPromise = null;
function loadTokenFile() {
  if (_fileTokens) return Promise.resolve(_fileTokens);
  if (_fileTokensPromise) return _fileTokensPromise;
  if (!TOKEN_FILE_URL) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  try {
    _fileTokensPromise = fetch(TOKEN_FILE_URL).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) { _fileTokens = j || {}; return _fileTokens; }).catch(function () { _fileTokens = {}; return _fileTokens; });
  } catch (e) { _fileTokens = {}; return Promise.resolve(_fileTokens); }
  return _fileTokensPromise;
}
function _setting(cfg, key) {
  try {
    if (cfg && cfg[key]) return String(cfg[key]).trim();
  } catch (e) {}
  return '';
}
function getSubdlKeys(cfg) {
  var k1 = _setting(cfg, 'subdlApiKey');
  var k2 = _setting(cfg, 'subdlApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.subdlApiKey) k1 = String(t.subdlApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.subdlApiKey2) k2 = String(t.subdlApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
function getWyzieKeys(cfg) {
  var k1 = _setting(cfg, 'wyzieApiKey');
  var k2 = _setting(cfg, 'wyzieApiKey2');
  if (k1 && k2) return Promise.resolve([k1, k2]);
  return loadTokenFile().then(function (t) {
    if (!k1) { try { if (t && t.wyzieApiKey) k1 = String(t.wyzieApiKey).trim(); } catch (e) {} }
    if (!k2) { try { if (t && t.wyzieApiKey2) k2 = String(t.wyzieApiKey2).trim(); } catch (e) {} }
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  }).catch(function () {
    var out = [];
    if (k1) out.push(k1);
    if (k2 && k2 !== k1) out.push(k2);
    return out;
  });
}
// ---- Subtitle addon (Infinite Streams Subtitles, Cloudflare Worker) ----
// The provider asks the addon for this title's subtitles instead of
// calling SubDL/Wyzie/mirror directly. The addon returns its ranked list
// (Sunsync pre-synced first, then SubDL, Wyzie, mirror); the provider
// picks the best match per row with the existing token scorer, so each
// stream carries the subtitle that fits its own release. The addon needs
// the user's keys in the URL config to return SubDL/Wyzie results —
// without them it returns Sunsync + mirror only. Pure-JS base64url
// (no Buffer/btoa in the TV guest); keys are ASCII so one char = one byte.
var ADDON_BASE = 'https://infinite-subtitles.teghvirsingh-work.workers.dev';
function b64urlEncodeAscii(str) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  for (var i = 0; i < str.length; i += 3) {
    var c1 = str.charCodeAt(i) & 255;
    var c2 = (i + 1 < str.length) ? str.charCodeAt(i + 1) & 255 : NaN;
    var c3 = (i + 2 < str.length) ? str.charCodeAt(i + 2) & 255 : NaN;
    var n = (c1 << 16) | ((isNaN(c2) ? 0 : c2) << 8) | (isNaN(c3) ? 0 : c3);
    out += chars[(n >>> 18) & 63] + chars[(n >>> 12) & 63] + (isNaN(c2) ? '=' : chars[(n >>> 6) & 63]) + (isNaN(c3) ? '=' : chars[n & 63]);
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function addonConfigStr(sdKeys, wzKeys) {
  var o = {};
  if (sdKeys && sdKeys[0]) o.s = sdKeys[0];
  if (sdKeys && sdKeys[1] && sdKeys[1] !== sdKeys[0]) o.s2 = sdKeys[1];
  if (wzKeys && wzKeys[0]) o.w = wzKeys[0];
  if (wzKeys && wzKeys[1] && wzKeys[1] !== wzKeys[0]) o.w2 = wzKeys[1];
  var has = o.s || o.s2 || o.w || o.w2;
  if (!has) return '';
  return b64urlEncodeAscii(JSON.stringify(o));
}
// One addon call per title; returns the addon's ranked English subtitles
// as {id, url, release} for the per-row matcher. [] on any failure.
function addonSubs(imdbId, isSeries, season, episode, cfg) {
  return Promise.all([getSubdlKeys(cfg), getWyzieKeys(cfg)]).then(function (ks) {
    var cfgStr = addonConfigStr(ks[0], ks[1]);
    var path = isSeries
      ? '/subtitles/series/' + imdbId + ':' + season + ':' + episode + '.json'
      : '/subtitles/movie/' + imdbId + '.json';
    var url = ADDON_BASE + (cfgStr ? '/' + cfgStr : '') + path;
    return fetch(url).then(function (r) {
      if (!r.ok) return [];
      return r.json();
    }).then(function (j) {
      var list = (j && j.subtitles) || [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i] || {};
        var lang = String(it.lang || '').toLowerCase();
        if (lang !== 'en' && lang !== 'eng') continue;
        var u2 = it.url || '';
        if (u2.indexOf('https://') !== 0) continue;
        var rel = it.movieReleaseName || it.subtitleFileName || '';
        if (!rel) continue;
        out.push({ id: it.id, url: u2, release: rel });
      }
      return out;
    }).catch(function () { return []; });
  }).catch(function () { return []; });
}
function osTokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (t) { return t.length > 0; });
}
function osGroup(name) {
  var s = String(name || '');
  // Last parenthesised chunk that is NOT just a year (e.g. "(2026)") — the
  // year is not a release group, and treating it as one makes every
  // same-year release "match" (+4). Skip pure years / pure numbers.
  var groups = s.match(/\(([^)]+)\)/g) || [];
  for (var gi = groups.length - 1; gi >= 0; gi--) {
    var g = groups[gi].replace(/[()]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s*4khdhub\s*$/, '').trim();
    if (!g) continue;
    if (/^\d{4}$/.test(g) || /^\d+$/.test(g)) continue;
    return g;
  }
  var m = s.match(/[-.]([A-Za-z][A-Za-z0-9]{1,})\s*$/);
  if (m) return m[1].toLowerCase();
  return '';
}
function osReleaseFeatures(name) {
  var toks = osTokens(name);
  var set = {};
  for (var i = 0; i < toks.length; i++) set[toks[i]] = true;
  var squashed = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  var source = '';
  if (squashed.indexOf('bluray') !== -1) source = 'bluray';
  else if (squashed.indexOf('webdl') !== -1) source = 'webdl';
  else if (squashed.indexOf('webrip') !== -1) source = 'webrip';
  else if (squashed.indexOf('hdtv') !== -1) source = 'hdtv';
  else if (squashed.indexOf('dvdrip') !== -1) source = 'dvdrip';
  else if (set['ts'] || set['telesync']) source = 'ts';
  return {
    group: osGroup(name),
    source: source,
    res: set['2160p'] ? '2160p' : set['1080p'] ? '1080p' : set['720p'] ? '720p' : set['480p'] ? '480p' : '',
    codec: (set['x265'] || set['hevc'] || squashed.indexOf('h265') !== -1) ? 'hevc' : (set['x264'] || set['avc'] || squashed.indexOf('h264') !== -1) ? 'avc' : '',
    imax: !!set['imax'],
    remux: !!set['remux']
  };
}
function osScore(fileF, subF) {
  var s = 0;
  if (fileF.group && subF.group && fileF.group === subF.group) s += 4;
  else if (fileF.group && subF.group) {
    var fg = fileF.group.split(' '), sg = subF.group.split(' ');
    for (var i = 0; i < fg.length; i++) { if (sg.indexOf(fg[i]) !== -1) { s += 2; break; } }
  }
  if (fileF.source && fileF.source === subF.source) s += 2;
  if (fileF.res && fileF.res === subF.res) s += 1;
  if (fileF.codec && fileF.codec === subF.codec) s += 1;
  if (fileF.imax && subF.imax) s += 1;
  if (fileF.remux && subF.remux) s += 1;
  return s;
}
function osBestMatch(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sc = osScore(ff, osReleaseFeatures(subs[k].release));
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  return (best && bestScore >= 4) ? best : null;
}
// Best subtitle by release fit, with no threshold — returns {sub, score}.
// Used as the fallback when osBestMatch finds nothing: the highest-scoring
// subtitle for this row's release (same resolution class at least) is
// far better than the addon's top-ranked one, which is ranked by source
// quality, not by how well it fits this row. A BluRay-synced subtitle on
// a CAM row scores 0 here and is never picked.
function osBestAny(releaseTitle, subs) {
  if (!releaseTitle || !subs || !subs.length) return null;
  var ff = osReleaseFeatures(releaseTitle);
  var best = null, bestScore = 0;
  for (var k = 0; k < subs.length; k++) {
    var sf = osReleaseFeatures(subs[k].release);
    var sc = osScore(ff, sf);
    if (sc > bestScore) { bestScore = sc; best = subs[k]; }
  }
  if (!best) return null;
  return { sub: best, score: bestScore };
}
function osApplySubtitles(rows, adSubs) {
  // Subtitles come ONLY from the Infinite Subtitles addon. One addon call
  // per title; the best subtitle for each row’s own release is attached
  // automatically. No direct SubDL/Wyzie/mirror calls from this provider.
  try {
    if (!rows || !rows.length) return rows;
    adSubs = adSubs || [];
    var cleanup = function () {
      for (var c = 0; c < rows.length; c++) { try { delete rows[c]._rel; delete rows[c]._releaseTitle; } catch (e) {} }
      return rows;
    };
    var prep = function () {
      for (var i = 0; i < rows.length; i++) {
        var rel = rows[i]._releaseTitle || '';
        if (!rel && rows[i].url) {
          try { rel = decodeURIComponent(String(rows[i].url).split('/').pop() || '').replace(/.[^.]+$/, ''); } catch (e) {}
        }
        rows[i]._rel = rel;
      }
    };
    prep();
    for (var i = 0; i < rows.length; i++) {
      var hit = osBestMatch(rows[i]._rel, adSubs);
      if (!hit) {
        var any = osBestAny(rows[i]._rel, adSubs);
        if (any && any.score >= 1) hit = any.sub;
      }
      if (!hit && adSubs.length) {
        // No release fit at all. The addon only returns subtitles for
        // THIS title, so the top-ranked non-Sunsync one is the right
        // movie — attach it, unless the row is a CAM/TS, where no
        // proper-release subtitle can match the recording's timing.
        var rl = (rows[i]._rel || '').toLowerCase();
        if (rl.indexOf('cam') === -1 && rl.indexOf('ts') === -1) {
          for (var k = 0; k < adSubs.length; k++) {
            var cand = adSubs[k];
            var cid = String(cand.id || '').toLowerCase();
            var crel = String(cand.release || '').toLowerCase();
            if (cid.indexOf('sunsync') === -1 && crel.indexOf('sunsync') === -1) { hit = cand; break; }
          }
        }
      }
      if (hit) rows[i].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
    }
    return cleanup();
  } catch (e) {
    try { for (var c2 = 0; c2 < rows.length; c2++) { delete rows[c2]._rel; delete rows[c2]._releaseTitle; } } catch (e2) {}
    return rows;
  }
}

function osCfg(year) {
  return {
    osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
    subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
    subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
    year: year || 0
  };
}
// Fast path (2026-12-17 slow audit): start the addon subtitle fetch as
// soon as the imdb id is known so it overlaps the resolve chain, and at
// the end apply it ONLY if it already resolved (done-flag). It is never
// awaited: optional data must not sit on the critical path. Rows keep
// any provider-own subtitles when the addon result is skipped.
function osPrewarmSubtitles(imdbId, isSeries, season, episode, cfg) {
  var st = { done: false, subs: null };
  if (!imdbId || (cfg && cfg.osSubtitles === false)) { st.done = true; st.subs = []; return st; }
  try {
    addonSubs(imdbId, isSeries, season, episode, cfg).then(function (subs) {
      st.done = true; st.subs = subs;
    }, function () { st.done = true; st.subs = []; });
  } catch (e) { st.done = true; st.subs = []; }
  return st;
}
function osFinishSubtitles(rows, subState) {
  if (subState && subState.done) return osApplySubtitles(rows, subState.subs);
  (rows || []).forEach(function (r) { try { delete r._rel; delete r._releaseTitle; } catch (e) {} });
  return rows;
}
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
  // Thin wrapper kept for compatibility; the fast path pre-warms via
  // osPrewarmSubtitles + osFinishSubtitles and never awaits this.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
      return osApplySubtitles(rows, adSubs);
    }).catch(function () { return osApplySubtitles(rows, []); });
  } catch (e) { return Promise.resolve(rows); }
}

// v1.1.10 (2026-12-18 tune of v1.1.9, which validated PHM 5 rows/50.8s
// but Matrix 0/36s): waves-of-3 replaced by a pipelined pool of 4 with
// completion-driven early-stop tiers (enough rows past 15s; >=3 with a
// 720p+ row past 24s; >=2 past 32s; >=1 past 38s), and the empty-path
// start-deadlines that made slow titles deterministically zero raised
// (job starts while empty 15s -> 40s, HTML search fallback 15s -> 35s,
// alias #3+ 15s -> 30s, hblinks next-link 15s -> 34s). Same job set,
// gate, formatter, prefix; a fast chain still runs every job.
//
// v1.1.9 (2026-12-17 slow audit): fast path — domain/HubCloud-host/
// token-file pre-warmed in parallel with TMDB, alternative titles no
// longer awaited before the canonical search (floating promise, awaited
// only on a canonical miss), subtitle addon pre-warmed (done-flag,
// never awaited), post links resolved in best-first waves of 3 with
// start-deadlines instead of one 10-job burst, pixeldrain buttons
// checked lazily in order up to the winner (and not re-fetched to build
// the download URL). Exact gate, formatter, space-prefix unchanged; a
// fast title runs every wave and returns the identical row set.
//
// Quality rank (v1.1.8, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function hdhub4uQualityRank(q) {
  var s = String(q || "").toLowerCase();
  if (/4k|2160|uhd/.test(s)) return 2160;
  var m = s.match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/hd/.test(s)) return 720;
  if (/sd/.test(s)) return 480;
  return 0;
}
// Fire Stick compat (2026-12-24): TV app keeps provider return order,
// phone re-sorts by quality prefix (highest first, unchanged). So return
// stick-playable rows first: 1080p/720p x264, then unknown-codec, then
// HEVC/AV1, 2160p/Original last; smaller file first inside a tier.
// First stick-safe row gets a visible pick label.
function hdhub4uStickTier(r) {
  var q = hdhub4uQualityRank(r && r.quality);
  var t = String((r && r.quality) || "") + " " + String((r && r.size) || "") + " " + String((r && r.title) || "") + " " + String((r && r.name) || "");
  var heavy = /hevc|x265|h\.?265|av1|10\s*-?bit/i.test(t);
  var light = /x264|h\.?264|\bavc\b/i.test(t);
  var __szm = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*GB/i); if (__szm && parseFloat(__szm[1]) > 10 && q >= 720) return 8;
  if (q >= 2160) return heavy ? 9 : 8;
  if (q >= 1080) return light ? 0 : heavy ? 4 : 2;
  if (q >= 720) return light ? 1 : heavy ? 5 : 3;
  if (q > 0) return 6;
  return 7;
}
function hdhub4uStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function hdhub4uSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = hdhub4uStickTier(a.r) - hdhub4uStickTier(b.r);
    if (d !== 0) return d;
    d = hdhub4uStickSize(a.r) - hdhub4uStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (hdhub4uStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function hdhub4uPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = hdhub4uQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  var _t0 = Date.now();
  try { loadTokenFile(); } catch (e) {}
  // Title-independent config hops, pre-warmed in parallel with TMDB
  // (all cached, so this is free after the first title).
  try { getActiveDomain().catch(function () {}); } catch (e) {}
  try { resolveHubCloudHost().catch(function () {}); } catch (e) {}
  return tmdbMeta(tmdbId, mediaType).then(function (meta) {
    if (!meta || !meta.title) return [];
    var title = meta.title;
    var imdbId = meta.imdbId;
    var subState = osPrewarmSubtitles(imdbId, mediaType === "tv", seasonNum, episodeNum, osCfg(0));
    // Canonical title first, then TMDB alternative titles — each through
    // the SAME exact gate (findExactMatch, which also enforces the season
    // gate for series and the year check). First exact hit wins; no hit
    // at all = honest 0, never a fuzzy guess.
    var chain = findExactMatch(title, meta, mediaType, seasonNum, _t0).then(function (found) {
      if (found) return found;
      return (meta.aliasesP || Promise.resolve(meta.aliases || [])).then(function (aliases) {
        var aliasChain = Promise.resolve(null);
        (aliases || []).forEach(function (alias, aliasIdx) {
          aliasChain = aliasChain.then(function (hit) {
            if (hit) return hit;
            // Raised 15s -> 30s (v1.1.10 tune): aliases are the only
            // remaining way to an exact post once the canonical name
            // misses; skipping them at 15s made the zero deterministic
            // (the retry re-runs the same truncated chain).
            if (aliasIdx >= 2 && Date.now() - _t0 > 30000) return null;
            return findExactMatch(alias, meta, mediaType, seasonNum, _t0);
          });
        });
        return aliasChain;
      });
    });
    return chain.then(function (best) {
      if (!best) return [];
      return extractStreams(best.url, seasonNum, episodeNum, imdbId, _t0).then(function (streams) {
        var rows = streams.map(function (s) {
          var hostM = /\[(.*?)\]/.exec(s.label || "");
          var streamBody = formatStreamSize({
            source: "HDHub4U", title: title,
            quality: /^\d+p$/.test(s.quality) ? s.quality : "Unknown",
            season: seasonNum, episode: episodeNum,
            audio: audioLangsFrom(((best && best.slug) || "") + " " + (s.context || "")),
            size: s.size, server: hostM ? hostM[1] : undefined, url: s.url
          });
          return {
            name: "HDHub4U",
            title: "HDHub4U",
            size: streamBody,
            url: s.url,
            quality: /^\d+p$/.test(s.quality) ? s.quality : "Unknown",
            type: "direct",
            _releaseTitle: (best && best.title) ? best.title : (title + " " + (s.quality || "")),
          };
        });
        return hdhub4uPrefixQuality(osFinishSubtitles(hdhub4uSortByQuality(rows), subState));
      });
    });
  }).catch(function () { return []; });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.HDHub4UScraperModule = { getStreams: getStreams };
}

/* __CHAIN_RETRY_POSTLUDE__ v2: in a full TV search, providers die when
   the fetch service drops a hop or sits in a dead window. If a chain
   comes back empty, re-run it - the re-run is naturally spaced by the
   first attempt's own duration, which spans the short windows. Up to
   3 attempts, gated on total elapsed (<20s for #2, <38s for #3) so a
   slow provider never overruns the app budget. */
(function () {
  try {
    var g = (typeof globalThis !== "undefined") ? globalThis : null;
    var orig = null;
    if (typeof module !== "undefined" && module.exports && typeof module.exports.getStreams === "function") orig = module.exports.getStreams;
    else if (g && typeof g.getStreams === "function") orig = g.getStreams;
    if (!orig || orig.__chainRetry) return;
    var wrapped = function () {
      var args = arguments;
      var t0 = Date.now();
      var tries = 0;
      var run = function () {
        tries++;
        return Promise.resolve().then(function () { return orig.apply(null, args); }).then(function (res) {
          var el = Date.now() - t0;
          if (Array.isArray(res) && res.length === 0 && ((tries === 1 && el < 20000) || (tries === 2 && el < 38000))) return run();
          return res;
        }, function () {
          var el = Date.now() - t0;
          if ((tries === 1 && el < 20000) || (tries === 2 && el < 38000)) return run();
          return [];
        });
      };
      return run();
    };
    wrapped.__chainRetry = true;
    if (typeof module !== "undefined" && module.exports) module.exports.getStreams = wrapped;
    if (g) { try { g.getStreams = wrapped; } catch (e) {} }
  } catch (e) {}
})();
