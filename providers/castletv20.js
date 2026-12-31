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



// CastleTV scraper for Nuvio
// v1.1.10 (2027-01-01): device zero + sandbox inBlacklist:true from
// getVideo2 (search/details fine). The real app sends per-install
// deviceId/guid + version/nonce/timestamp headers on every request and
// rotates through a host pool; this provider sent NO device identity
// and burst up to tracks x resolutions x chain-retries getVideo POSTs
// (duplicate jobs for non-individual tracks). Now: fresh identity per
// getStreams, identity headers + body deviceId, getVideo2 v2.0.7,
// probe-first with one identity rotation + host-pool fallback on
// inBlacklist (fast [] instead of a burst when still blacklisted),
// one shared job per resolution for non-individual tracks, only
// resolutions the episode actually lists. Gate/formatter/VIP unlock
// unchanged.
// v1.1.5: Infinite Subtitles addon-only attach (osAttachSubtitles);
// own captions kept, addon subtitle overwrites on a release-fit hit.
// Standalone, sandbox-compatible (WebCrypto for AES-128-CBC, no Node APIs).
// Source: CastleTV provider — hits api.hlowb.com, decrypts AES-128-CBC
// responses (key = base64(secKey) ++ "T!BgJB", padded/trimmed to 16 bytes,
// IV = key), searches by title, navigates seasons/episodes.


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

var CASTLE_BASE = "https://api.hlowb.com";
var PKG = "com.external.castle";
var CHANNEL = "IndiaA";
var CLIENT = "1";
var LANG = "en-US";
var TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";

var API_HEADERS = {
  "User-Agent": "okhttp/4.9.3",
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: CASTLE_BASE,
};

function fetchWithTimeout(url, options, timeoutMs) {
  // Timer-free (webOS TV QuickJS has no setTimeout): plain fetch;
  // the platform service bounds each request.
  return fetch(url, options || {});
}

function base64ToBytes(b64) {
  var bin = atob(String(b64).replace(/-/g, "+").replace(/_/g, "/"));
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  return bytes;
}

// --- AES-128-CBC via WebCrypto ---
function deriveKey(securityKey) {
  var keyBytes = base64ToBytes(securityKey);
  var suffix = new TextEncoder().encode("T!BgJB");
  var out = new Uint8Array(16); // zero-filled
  var kLen = Math.min(keyBytes.length, 16);
  out.set(keyBytes.subarray(0, kLen), 0);
  var sLen = Math.min(suffix.length, 16 - kLen);
  out.set(suffix.subarray(0, sLen), kLen);
  return out;
}

function decryptCastle(cipherText, securityKey) {
  var keyBytes = deriveKey(securityKey);
  var cipherBytes = base64ToBytes(cipherText);
  var pt = aesCbcDecryptBytes(keyBytes, keyBytes, cipherBytes);
  return Promise.resolve(new TextDecoder().decode(pt));
}

// BigInt-safe JSON: quote bare integers with 16+ digits before parsing.
function castleSafeParse(text) {
  var safe = text.replace(/([:{[,]\s*)(\d{16,})/g, '$1"$2"');
  return JSON.parse(safe);
}

var CASTLE_IDENTITY = null;
function castleHex(nBytes) {
  var out = "";
  for (var i = 0; i < nBytes; i++) {
    var b = Math.floor(Math.random() * 256);
    out += (b < 16 ? "0" : "") + b.toString(16);
  }
  return out;
}
function castleIdentity(rotate) {
  if (!CASTLE_IDENTITY || rotate) {
    CASTLE_IDENTITY = { deviceId: castleHex(16), guid: castleHex(16) };
  }
  return CASTLE_IDENTITY;
}
function castleRequest(url, options) {
  var opts = Object.assign({}, options);
  var idn = castleIdentity(false);
  opts.headers = Object.assign({}, API_HEADERS, {
    version: "2.1.5", clientType: CLIENT, channel: CHANNEL,
    deviceId: idn.deviceId, guid: idn.guid,
    timestamp: String(Date.now()), nonce: castleHex(16),
  }, (options && options.headers) || {});
  return fetchWithTimeout(url, opts, 12000).then(function (res) {
    if (!res.ok) throw new Error("[CastleTV] HTTP " + res.status);
    return res;
  });
}

function extractCipher(res) {
  return res.text().then(function (text) {
    var trimmed = text.trim();
    if (!trimmed) throw new Error("[CastleTV] Empty response body");
    try {
      var parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.data === "string") return parsed.data.trim();
    } catch (e) { /* raw cipher */ }
    return trimmed;
  });
}

function unwrap(obj) {
  if (obj && obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) return obj.data;
  return obj;
}

function getSecurityKey() {
  var url = CASTLE_BASE + "/v0.1/system/getSecurityKey/1?channel=" + CHANNEL + "&clientType=" + CLIENT + "&lang=" + LANG;
  return castleRequest(url).then(function (res) { return res.json(); }).then(function (json) {
    if (!json || json.code !== 200 || !json.data) throw new Error("[CastleTV] Security key error");
    return json.data;
  });
}

function searchCastle(secKey, keyword) {
  var qs = "channel=" + CHANNEL + "&clientType=" + CLIENT +
    "&keyword=" + encodeURIComponent(keyword) + "&lang=" + LANG +
    "&mode=1&packageName=" + PKG + "&page=1&size=30";
  return castleRequest(CASTLE_BASE + "/film-api/v1.1.0/movie/searchByKeyword?" + qs)
    .then(extractCipher)
    .then(function (cipher) { return decryptCastle(cipher, secKey); })
    .then(castleSafeParse);
}

function getDetails(secKey, movieId) {
  var url = CASTLE_BASE + "/film-api/v1.9.9/movie?channel=" + CHANNEL + "&clientType=" + CLIENT +
    "&lang=" + LANG + "&movieId=" + encodeURIComponent(movieId) + "&packageName=" + PKG;
  return castleRequest(url)
    .then(extractCipher)
    .then(function (cipher) { return decryptCastle(cipher, secKey); })
    .then(castleSafeParse);
}

function getVideo(secKey, movieId, episodeId, languageId, resolution, base) {
  var body = {
    mode: "1", appMarket: "GuanWang", clientType: CLIENT, woolUser: "false",
    apkSignKey: "ED0955EB04E67A1D9F3305B95454FED485261475",
    androidVersion: "13", movieId: movieId, episodeId: episodeId,
    isNewUser: "true", resolution: String(resolution), packageName: PKG,
    deviceId: castleIdentity(false).deviceId,
    isp: "Android", useVipCdn: "false", networkType: "NETWORK_WIFI",
  };
  if (languageId) body.languageId = languageId;
  var url = (base || CASTLE_BASE) + "/film-api/v2.0.7/movie/getVideo2?clientType=" + CLIENT +
    "&packageName=" + PKG + "&channel=" + CHANNEL + "&lang=" + LANG;
  return castleRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
    .then(extractCipher)
    .then(function (cipher) { return decryptCastle(cipher, secKey); })
    .then(castleSafeParse);
}

function resolutionLabel(res) {
  return res === 1 ? "480p" : res === 2 ? "720p" : res === 3 ? "1080p" : res === 4 ? "1440p" : res + "p";
}

function tmdbMeta(tmdbId, mediaType) {
  var kind = mediaType === "tv" ? "tv" : "movie";
  return fetchWithTimeout("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=external_ids", {}, 10000)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (!j) return null;
      var title = j.title || j.name || null;
      var date = j.release_date || j.first_air_date || "";
      var year = /(\d{4})/.exec(date) ? /(\d{4})/.exec(date)[1] : null;
      return title ? { title: title, year: year, imdbId: (j.external_ids && j.external_ids.imdb_id) || "" } : null;
    })
    .catch(function () { return null; });
}

function qualityFromUrl(url, fallback) {
  var m = /\/(\d{3,4})\//.exec(url || "");
  return m ? m[1] + "p" : fallback;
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

// __EXACT_TITLE_GATE__ v3 (2026-11-20): CastleTV's search is fuzzy —
// a query returns 30 keyword matches, and the old code took the FIRST
// row when nothing matched (rows[0] fallback) plus substring matching.
// That returned a completely different show: "Malcolm in the Middle"
// S1E1 came back as "Stuck in the Middle" S3E1. The gate is now exact:
// a row is accepted ONLY when its normalized title EQUALS the TMDB
// title (or a TMDB alternative title). No substring, no first-row
// fallback — a title CastleTV does not carry returns [] (honest 0).
// Normalization: lowercase, & -> and, non-alphanumerics -> space,
// collapse spaces, strip a leading the/a/an. For movies, a row that
// carries a year must match the TMDB year within 1 (same-title remakes).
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
  return fetchWithTimeout("https://api.themoviedb.org/3/" + kind + "/" + tmdbId + "/alternative_titles?api_key=" + TMDB_API_KEY, {}, 10000)
    .then(function (r) { return r.ok ? r.json() : null; })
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
function findExactMatch(secKey, keyword, matchTitle, meta, type) {
  return searchCastle(secKey, keyword).then(function (searchResult) {
    var rows = unwrap(searchResult).rows || [];
    for (var i = 0; i < rows.length; i++) {
      var name = String(rows[i].title || rows[i].name || "");
      if (!titlesEqual(name, matchTitle)) continue;
      if (type === "movie" && meta.year) {
        var ry = rowYear(rows[i]);
        if (ry && Math.abs(ry - parseInt(meta.year, 10)) > 1) continue;
      }
      return rows[i];
    }
    return null;
  }).catch(function () { return null; });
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
        // No release fit at all (e.g. a 480p row when the addon only has
        // 1080p subtitles). The addon only returns subtitles for THIS
        // title, so the top-ranked non-Sunsync one is the right movie —
        // attach it, unless the row is a CAM/TS, where no proper-release
        // subtitle can match the recording's timing.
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

// v1.1.8 (2026-12-17 slow audit): fast path — security key fetched in
// parallel with TMDB, token file + subtitle addon pre-warmed (done-flag,
// never awaited), getVideo jobs run in ordered waves of 6 (1080p+720p
// for the first tracks first, 480p last) with start-deadlines instead
// of one unbounded tracks x resolutions burst. Exact gate, VIP-preview
// unlock, formatter and space-prefix unchanged; a fast title runs every
// wave and returns the identical row set.
//
// Quality rank (v1.1.7, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function castletvQualityRank(q) {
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
function castletvStickTier(r) {
  var q = castletvQualityRank(r && r.quality);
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
function castletvStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function castletvSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = castletvStickTier(a.r) - castletvStickTier(b.r);
    if (d !== 0) return d;
    d = castletvStickSize(a.r) - castletvStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (castletvStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function castletvPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = castletvQualityRank(r.quality);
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
  castleIdentity(true);
  try { loadTokenFile(); } catch (e) {}
  var type = mediaType === "tv" ? "series" : "movie";
  var season = seasonNum || 1, episode = episodeNum || 1;
  // The security key needs no title: fetch it in parallel with TMDB
  // instead of serially after it.
  return Promise.all([tmdbMeta(tmdbId, mediaType), getSecurityKey()]).then(function (front) {
    var meta = front[0], secKey = front[1];
    if (!meta) return [];
    var subState = osPrewarmSubtitles(meta.imdbId || "", type === "series", season, episode, osCfg(meta.year || 0));
    var titleLine = type === "series"
      ? meta.title + " S" + String(season).padStart(2, "0") + "E" + String(episode).padStart(2, "0") + (meta.year ? " (" + meta.year + ")" : "")
      : meta.title + (meta.year ? " (" + meta.year + ")" : "");
    return Promise.resolve(secKey).then(function (secKey) {
      var keyword = meta.year ? meta.title + " " + meta.year : meta.title;
      return findExactMatch(secKey, keyword, meta.title, meta, type).then(function (match) {
        if (match) return match;
        // Gate-safe alias recall: canonical title not found exactly —
        // try TMDB alternative titles through the SAME exact gate.
        return tmdbAltTitles(tmdbId, mediaType).then(function (aliases) {
          var chain = Promise.resolve(null);
          aliases.forEach(function (alias, aliasIdx) {
            chain = chain.then(function (found) {
              if (found) return found;
              // Empty-path start-deadline: aliases 3+ only start while
              // the chain is still fast enough to land an empty return
              // inside the chain-retry gate.
              if (aliasIdx >= 2 && Date.now() - _t0 > 15000) return null;
              var kw = meta.year ? alias + " " + meta.year : alias;
              return findExactMatch(secKey, kw, alias, meta, type);
            });
          });
          return chain;
        });
      }).then(function (match) {
        if (!match) return [];
        var castleId = String(match.id || match.redirectId || match.redirectIdStr || "");
        if (!castleId) return [];
        return getDetails(secKey, castleId).then(function (details) {
          var activeId = castleId;
          if (type === "series") {
            var seasons = unwrap(details).seasons || [];
            for (var s = 0; s < seasons.length; s++) {
              if (seasons[s].number === season && seasons[s].movieId &&
                  String(seasons[s].movieId) !== castleId) {
                activeId = String(seasons[s].movieId);
                return getDetails(secKey, activeId).then(function (d2) {
                  return collectStreams(secKey, d2, activeId, meta, titleLine, type, episode, season, _t0, subState);
                });
              }
            }
          }
          return collectStreams(secKey, details, activeId, meta, titleLine, type, episode, season, _t0, subState);
        });
      });
    });
  }).catch(function () { return []; });
}

function collectStreams(secKey, details, activeId, meta, titleLine, type, episode, season, _t0, subState) {
  var episodes = unwrap(details).episodes || [];
  var episodeId = null, epEntry = null;
  if (type === "series") {
    for (var i = 0; i < episodes.length; i++) {
      if (episodes[i].number === episode) { epEntry = episodes[i]; break; }
    }
  } else {
    epEntry = episodes[0];
  }
  if (!epEntry || !epEntry.id) return Promise.resolve([]);
  episodeId = String(epEntry.id);
  var allTracks = epEntry.tracks || [];

  var streams = [];
  var seen = {};
  function pushStream(url, qual, langLabel, subs) {
    if (!url || seen[url]) return;
    seen[url] = true;
    var label = formatStreamSize({ source: "CastleTV", title: meta.title, year: meta.year, quality: qual,
      season: type === "series" ? season : undefined, episode: type === "series" ? episode : undefined,
      audio: langLabel ? langLabel.replace(/[\[\]]/g, "") : undefined, subtitles: subs, url: url });
    var row = {
      name: "CastleTV",
      title: "CastleTV",
      size: label,
      url: url,
      quality: /^\d{3,4}p$/.test(qual) ? qual : "Unknown",
      type: "direct",
      _releaseTitle: meta.title + " " + qual,
    };
    if (subs && subs.length) row.subtitles = subs;
    streams.push(row);
  }
  // VIP preview unlock: for VIP-gated titles the API returns a 10-min
  // preview playlist on the SIGNED host (img1.hscow.com,
  // index_preview_<N>.m3u8). The FULL playlist for the same title is
  // served UNSIGNED on img.hscow.com at the same path minus "_preview"
  // (verified: Hanuman S1E7 preview 99 seg / 10.0 min, full 222 seg /
  // 22.2 min, both 480p and 720p). Transform preview -> full.
  // VIP preview unlock: for VIP-gated titles the API returns a 10-min
  // preview playlist on the SIGNED host (img1.hscow.com,
  // index_preview_<N>.m3u8). The FULL playlist for the same title is
  // served UNSIGNED on img.hscow.com at the same path minus "_preview"
  // (verified: Hanuman S1E7 preview 99 seg / 10.0 min, full 222 seg /
  // 22.2 min, both 480p and 720p). Transform preview -> full.
  // NOTE: no runtime verification fetch here. v1.0.7 verified the full
  // playlist with a fetch before use, but the app's fetch to
  // img.hscow.com can fail on device and fall back to the preview —
  // which is exactly the 10-min bug reported on 1.2.152. The transform
  // is verified server-side; return the full URL directly.
  function unlockPreviewUrl(url) {
    if (!url || url.indexOf("index_preview_") === -1) return url;
    var u = url.split("?")[0];
    u = u.replace("://img1.", "://img.");
    u = u.replace("index_preview_", "index_");
    return u;
  }
  function videosFrom(raw, resolution, langLabel) {
    var data = unwrap(raw);
    var vids = data.videos || [];
    var defQual = resolutionLabel(resolution);
    // The getVideo2 response carries data.subtitles[] with real
    // subtitle files ({languageId, abbreviate, title, url, isDefault})
    // — read them and attach in the app's SubtitleDto shape
    // {id, url, lang}. `language` is kept so formatStreamSize still
    // shows the language in the row label.
    var subs = [];
    if (Array.isArray(data.subtitles)) {
      for (var i = 0; i < data.subtitles.length; i++) {
        var sb = data.subtitles[i];
        if (!sb || typeof sb.url !== "string" || !sb.url) continue;
        var abbr = String(sb.abbreviate || "en").toLowerCase();
        subs.push({ id: "castletv-" + abbr + "-" + i, url: sb.url, lang: abbr, label: sb.title || sb.abbreviate || "Subtitle", language: abbr });
      }
    }
    var urls = [];
    if (vids.length) {
      vids.forEach(function (v) {
        var url = v.url || data.videoUrl;
        if (url) urls.push(url);
      });
    } else if (data.videoUrl) {
      urls.push(data.videoUrl);
    }
    if (Array.isArray(data.videoUrls)) {
      data.videoUrls.forEach(function (u) { if (u) urls.push(u); });
    }
    urls.forEach(function (url) {
      var full = unlockPreviewUrl(url);
      pushStream(full, qualityFromUrl(full, defQual), langLabel, subs);
    });
  }

  // Job set (2027-01-01 burst cut): tracks with existIndividualVideo
  // get their own job per resolution; the rest share ONE video, so
  // they get a single shared job per resolution (combined audio
  // label) instead of one duplicate POST per language. Only
  // resolutions the episode lists are requested.
  var separateTracks = allTracks.filter(function (t) {
    return t.existIndividualVideo === true && t.languageId;
  });
  var mainTracks = allTracks.filter(function (t) {
    return separateTracks.indexOf(t) === -1;
  });
  var resolutions = [];
  (epEntry.videos || []).forEach(function (v) {
    var r = parseInt(v && v.resolution, 10);
    if (r >= 1 && r <= 4 && resolutions.indexOf(r) === -1) resolutions.push(r);
  });
  if (!resolutions.length) resolutions = [3, 2, 1];
  resolutions.sort(function (a, b) { return b - a; });
  var mainLabel = "[" + mainTracks.map(function (t) {
    return t.languageName || t.abbreviate || "Unknown";
  }).join(", ") + "]";
  var jobSpecs = [];
  resolutions.forEach(function (resolution) {
    separateTracks.forEach(function (track) {
      jobSpecs.push({
        languageId: String(track.languageId), resolution: resolution,
        langLabel: "[" + (track.languageName || track.abbreviate || "Unknown") + "]",
      });
    });
    if (mainTracks.length || !separateTracks.length) {
      jobSpecs.push({
        languageId: mainTracks.length ? String(mainTracks[0].languageId || "") : "",
        resolution: resolution,
        langLabel: mainTracks.length ? mainLabel : "",
      });
    }
  });
  function runJobRaw(spec, base) {
    return getVideo(secKey, activeId, episodeId, spec.languageId, spec.resolution, base)
      .then(function (raw) { return raw; })
      .catch(function () { return null; });
  }
  function isBlacklisted(raw) {
    return !!(raw && unwrap(raw) && unwrap(raw).inBlacklist === true);
  }
  function enoughRows() {
    if (streams.length < 4) return false;
    var has1080 = false, has720 = false;
    streams.forEach(function (r) {
      var rank = castletvQualityRank(r.quality);
      if (rank >= 1080) has1080 = true;
      if (rank >= 720 && rank < 1080) has720 = true;
    });
    return has1080 && has720;
  }
  function runWave(i, base) {
    if (i >= jobSpecs.length) return Promise.resolve();
    var elapsed = Date.now() - _t0;
    if (enoughRows() && elapsed > 19000) return Promise.resolve();
    if (elapsed > 30000) return Promise.resolve();
    return Promise.all(jobSpecs.slice(i, i + 6).map(function (spec) {
      return runJobRaw(spec, base).then(function (raw) {
        if (raw && !isBlacklisted(raw)) videosFrom(raw, spec.resolution, spec.langLabel);
      });
    })).then(function () { return runWave(i + 6, base); });
  }
  // Probe-first: one getVideo before any burst. On inBlacklist, rotate
  // the device identity once and retry, then fall through the app's
  // host pool the same way. Still blacklisted everywhere -> fast []
  // (a burst would only deepen an IP/device ban).
  var probeBases = [CASTLE_BASE, "https://api.hwnou.com", "https://api.fstcy.com"];
  function probe() {
    return runJobRaw(jobSpecs[0], probeBases[0]).then(function (raw) {
      if (!isBlacklisted(raw)) {
        return { base: probeBases[0], raw: raw, blacklisted: false };
      }
      // Blacklisted: rotate identity and probe the whole host pool in
      // parallel (one round, not six sequential hops).
      castleIdentity(true);
      return Promise.all(probeBases.map(function (base) {
        return runJobRaw(jobSpecs[0], base).then(function (r) {
          return { base: base, raw: r, blacklisted: isBlacklisted(r) };
        });
      })).then(function (results) {
        for (var i = 0; i < results.length; i++) {
          if (results[i].raw && !results[i].blacklisted) return results[i];
        }
        var anyRaw = results.some(function (r) { return !!r.raw; });
        return { base: probeBases[0], raw: null, blacklisted: anyRaw };
      });
    });
  }
  return probe().then(function (p) {
    if (p.blacklisted) return [];
    if (p.raw) videosFrom(p.raw, jobSpecs[0].resolution, jobSpecs[0].langLabel);
    return runWave(1, p.base).then(function () { return streams; });
  }).then(function (rows) {
    return castletvPrefixQuality(osFinishSubtitles(castletvSortByQuality(rows), subState));
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { getStreams: getStreams };
} else {
  global.CastleTVScraperModule = { getStreams: getStreams };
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
