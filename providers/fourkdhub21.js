// 4KHDHub v1.2.5 — exact title gate v3 (2026-11-25): the search match was
// v1.2.5: FAST PATH (slow-provider audit 2026-12-17). getBaseUrl /
// getHubCloudBase / loadTokenFile pre-warmed at t0; alias walk stops
// starting searches past ~14s; items ordered distinct-heights first,
// HubCloud-direct before HubDrive, larger first within height (none
// dropped); item walk in waves of 3 with early stop + start-deadlines
// (20s with rows / 16s empty) instead of an unbounded burst; Pixel
// liveness skipped when slow (>22s) and deduped by id; HubCloud
// fallback-host retry only while elapsed <18s; subtitle addon
// pre-warmed in parallel (Wyzie keys now passed in cfg), applied only
// if already resolved. Exact gate, formatter and prefix unchanged.
// a fuzzy Levenshtein distance (< 5) taking matchingCards[0], so a
// wrong-but-similar title could win. Now only an EXACT normalized-title
// match counts, with TMDB /alternative_titles recall (Latin-script only,
// shortest first, cap 4) through the same exact gate. Year: movies ±1,
// series ±2. No match = honest 0 streams, never a guess.
// __SELF_HEALING__ v1 (2026-12-08): HubCloud host resolved live from
// urls.json ("hubcloud" key, currently https://hubcloud.mov) with baked
// .mov then .ist fallback; PixelDrain API falls back .dev -> .com when
// the .dev liveness check fails. Only endpoint-finding changed — the
// rows returned for working titles are unchanged.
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



const cheerio = require('cheerio-without-node-native');

// Constants
// __DYNAMIC_DOMAIN__ v1 (from the .cs3, phisher98 v41): the site's domain
// rotates. Resolve it from phisher98's live domains.json ("4khdhub" key,
// currently https://4khdhub.one), cached for the session. Fall back to the
// last known domain when the fetch fails. The .cs3 does the same lookup.
var DOMAINS_URL = 'https://raw.githubusercontent.com/phisher98/TVVVV/main/domains.json';
var FALLBACK_BASE_URL = 'https://4khdhub.fans';
var _baseUrl = null;
var _baseUrlPromise = null;
function getBaseUrl() {
  if (_baseUrl) return Promise.resolve(_baseUrl);
  if (_baseUrlPromise) return _baseUrlPromise;
  _baseUrlPromise = fetch(DOMAINS_URL).then(function (r) {
    if (!r.ok) return FALLBACK_BASE_URL;
    return r.json();
  }).then(function (j) {
    var u = (j && j['4khdhub']) || '';
    if (typeof u === 'string' && u.indexOf('http') === 0) _baseUrl = u.replace(/\/$/, '');
    else _baseUrl = FALLBACK_BASE_URL;
    return _baseUrl;
  }).catch(function () { _baseUrl = FALLBACK_BASE_URL; return _baseUrl; });
  return _baseUrlPromise;
}
const TMDB_API_KEY = "5f39fd16e987a9e3fce30d55cf09b438";

// __SELF_HEALING__ v1 (2026-12-08, fourkdhub16.js): the HubCloud host
// moves — hubcloud.ist now redirects to hubcloud.mov, and urls.json says
// hubcloud.mov. Resolve the host live from urls.json ("hubcloud" key),
// cached for the session, baked .mov first then .ist as fallback. The
// drive URL itself still comes live from the page; only its host is
// normalized to the live one (a stale host that stopped redirecting
// would otherwise kill every row), and a failed drive fetch retries
// once against the baked fallback host. Row URLs themselves never change.
var URLS_JSON = 'https://raw.githubusercontent.com/SaurabhKaperwan/Utils/refs/heads/main/urls.json';
var HUBCLOUD_BASE = 'https://hubcloud.mov';
var HUBCLOUD_FALLBACK = 'https://hubcloud.ist';
var _hubCloudBase = null;
var _hubCloudPromise = null;
function getHubCloudBase() {
  if (_hubCloudBase) return Promise.resolve(_hubCloudBase);
  if (_hubCloudPromise) return _hubCloudPromise;
  _hubCloudPromise = fetch(URLS_JSON).then(function (r) {
    if (!r.ok) return HUBCLOUD_BASE;
    return r.json();
  }).then(function (j) {
    var h = (j && j.hubcloud) || '';
    if (typeof h === 'string' && h.indexOf('http') === 0) _hubCloudBase = h.replace(/\/$/, '');
    else _hubCloudBase = HUBCLOUD_BASE;
    return _hubCloudBase;
  }).catch(function () { _hubCloudBase = HUBCLOUD_BASE; return _hubCloudBase; });
  return _hubCloudPromise;
}
function hubCloudHostOf(url) {
  try {
    var m = String(url || '').match(/^https?:\/\/([^\/]+)/);
    return m ? m[1].toLowerCase() : '';
  } catch (e) { return ''; }
}
function swapHost(url, base) {
  // Replace only the scheme+host of url with base's scheme+host.
  var b = String(base || '').match(/^(https?:\/\/[^\/]+)/);
  if (!b) return url;
  return String(url || '').replace(/^https?:\/\/[^\/]+/, b[1]);
}

// Polyfills & Helpers
// -----------------------------------------------------------------------------

// atob Polyfill
const atob = (input) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let str = String(input).replace(/=+$/, '');
  if (str.length % 4 === 1) throw new Error("'atob' failed: The string to be decoded is not correctly encoded.");
  let output = '';
  for (
    let bc = 0, bs, buffer, i = 0;
    (buffer = str.charAt(i++));
    ~buffer && ((bs = bc % 4 ? bs * 64 + buffer : buffer), bc++ % 4)
      ? (output += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6))))
      : 0
  ) {
    buffer = chars.indexOf(buffer);
  }
  return output;
};

// Rot13 Cipher
const rot13Cipher = (str) => {
  return str.replace(/[a-zA-Z]/g, function (c) {
    return String.fromCharCode((c <= 'Z' ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26);
  });
};

// __EXACT_TITLE_GATE__ v3 (2026-11-25): the search match was a fuzzy
// Levenshtein distance (< 5) taking matchingCards[0], so a wrong-but-
// similar title could win. A card is accepted ONLY when its normalized
// title EQUALS the TMDB title (or a TMDB alternative title). No substring,
// no prefix, no fuzzy distance, no first-card fallback — a title the site
// does not carry returns null (honest 0). Normalization: lowercase,
// & -> and, non-alphanumerics -> space, collapse spaces, strip a leading
// the/a/an. Year: movies ±1, series ±2 (a series' card year is its
// first-air year; later seasons air later).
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
// Gate-safe alias recall: TMDB /alternative_titles, Latin-script only,
// shortest first, cap 4, each tried through the SAME exact gate.
function tmdbAltTitles(tmdbId, type) {
  var isSeries = type === 'series' || type === 'tv';
  var kind = isSeries ? 'tv' : 'movie';
  return fetch('https://api.themoviedb.org/3/' + kind + '/' + tmdbId + '/alternative_titles?api_key=' + TMDB_API_KEY)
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

// Bytes Parser/Formatter
const bytes = {
  parse: function (val) {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    var match = val.match(/^([0-9.]+)\s*([a-zA-Z]+)$/);
    if (!match) return 0;
    var num = parseFloat(match[1]);
    var unit = match[2].toLowerCase();
    var multiplier = 1;
    if (unit.indexOf('k') === 0) multiplier = 1024;
    else if (unit.indexOf('m') === 0) multiplier = 1024 * 1024;
    else if (unit.indexOf('g') === 0) multiplier = 1024 * 1024 * 1024;
    else if (unit.indexOf('t') === 0) multiplier = 1024 * 1024 * 1024 * 1024;
    return num * multiplier;
  },
  format: function (val) {
    if (val === 0) return '0 B';
    var k = 1024;
    var sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    var i = Math.floor(Math.log(val) / Math.log(k));
    if (i < 0) i = 0;
    return parseFloat((val / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }
};

// Fetch Helper
function fetchText(url, options) {
  options = options || {};
  return fetch(url, {
    headers: Object.assign({
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    }, options.headers || {})
  })
    .then(function (res) {
      return res.text();
    })
    .catch(function (err) {
      console.log('[4KHDHub] Request failed for ' + url + ': ' + err.message);
      return null;
    });
}

// -----------------------------------------------------------------------------
// Core Logic
// -----------------------------------------------------------------------------

function getTmdbDetails(tmdbId, type) {
  var isSeries = type === 'series' || type === 'tv';
  var url = 'https://api.themoviedb.org/3/' + (isSeries ? 'tv' : 'movie') + '/' + tmdbId + '?api_key=' + TMDB_API_KEY;
  console.log('[4KHDHub] Fetching TMDB details from: ' + url);
  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (data) {
      if (isSeries) {
        return {
          title: data.name,
          year: data.first_air_date ? parseInt(data.first_air_date.split('-')[0]) : 0,
          imdb_id: data.imdb_id || null
        };
      } else {
        return {
          title: data.title,
          year: data.release_date ? parseInt(data.release_date.split('-')[0]) : 0,
          imdb_id: data.imdb_id || null
        };
      }
    })
    .catch(function (error) {
      console.log('[4KHDHub] TMDB request failed: ' + error.message);
      return null;
    });
}

function fetchPageUrl(name, year, isSeries) {
  return getBaseUrl().then(function (baseUrl) {
  var searchUrl = baseUrl + '/?s=' + encodeURIComponent(name + ' ' + year);
  return fetchText(searchUrl).then(function (html) {
    if (!html) return null;
    var $ = cheerio.load(html);
    var targetType = isSeries ? 'Series' : 'Movies';
    var yearTol = isSeries ? 2 : 1;

    var matchingCards = $('.movie-card')
      .filter(function (_i, el) {
        var hasFormat = $(el).find('.movie-card-format:contains("' + targetType + '")').length > 0;
        return hasFormat;
      })
      .filter(function (_i, el) {
        var metaText = $(el).find('.movie-card-meta').text();
        var movieCardYear = parseInt(metaText);
        return !isNaN(movieCardYear) && Math.abs(movieCardYear - year) <= yearTol;
      })
      .filter(function (_i, el) {
        var movieCardTitle = $(el).find('.movie-card-title')
          .text()
          .replace(/\[.*?]/g, '')
          .trim();
        return titlesEqual(movieCardTitle, name);
      })
      .map(function (_i, el) {
        var href = $(el).attr('href');
        if (href && href.indexOf('http') !== 0) {
          href = baseUrl + (href.indexOf('/') === 0 ? '' : '/') + href;
        }
        return href;
      })
      .get();

    // First EXACT match only — no fallback to a non-matching card.
    return matchingCards.length > 0 ? matchingCards[0] : null;
  });
  });
}

function resolveRedirectUrl(redirectUrl) {
  return fetchText(redirectUrl).then(function (redirectHtml) {
    if (!redirectHtml) return null;

    try {
      var redirectDataMatch = redirectHtml.match(/'o','(.*?)'/);
      if (!redirectDataMatch) return null;

      var step1 = atob(redirectDataMatch[1]);
      var step2 = atob(step1);
      var step3 = rot13Cipher(step2);
      var step4 = atob(step3);
      var redirectData = JSON.parse(step4);

      if (redirectData && redirectData.o) {
        return atob(redirectData.o);
      }
    } catch (e) {
      console.log('[4KHDHub] Error resolving redirect: ' + e.message);
    }
    return null;
  });
}

// v1.2.5: synchronous item parse hoisted out of extractSourceResults
// so items can be ORDERED (height / link type / size) before any
// fetching. Parse logic is byte-for-byte the original.
function parseSourceItem($, el) {
  var localHtml = $(el).html();
  var sizeMatch = localHtml.match(/([\d.]+ ?[GM]B)/);
  var heightMatch = localHtml.match(/\d{3,}p/);

  var title = $(el).find('.file-title, .episode-file-title').text().trim();

  if (!heightMatch) {
    heightMatch = title.match(/(\d{3,4})p/i);
  }

  var height = heightMatch ? parseInt(heightMatch[0]) : 0;
  if (height === 0 && (title.indexOf('4K') !== -1 || title.indexOf('4k') !== -1 || localHtml.indexOf('4K') !== -1 || localHtml.indexOf('4k') !== -1)) {
    height = 2160;
  }

  var meta = {
    bytes: sizeMatch ? bytes.parse(sizeMatch[1]) : 0,
    height: height,
    title: title
  };

  var hubCloudLink = $(el).find('a')
    .filter(function (_i, a) { return $(a).text().indexOf('HubCloud') !== -1; })
    .attr('href');

  var hubDriveLink = null;
  if (!hubCloudLink) {
    hubDriveLink = $(el).find('a')
      .filter(function (_i, a) { return $(a).text().indexOf('HubDrive') !== -1; })
      .attr('href');
  }

  return { meta: meta, hubCloudLink: hubCloudLink || null, hubDriveLink: hubDriveLink || null };
}

function extractSourceResults($, el, pre) {
  // This function returns a Promise resolving to { url, meta } or null
  var parsed = pre || parseSourceItem($, el);
  var meta = parsed.meta;
  var hubCloudLink = parsed.hubCloudLink;

  if (hubCloudLink) {
    return resolveRedirectUrl(hubCloudLink).then(function (resolved) {
      return { url: resolved, meta: meta };
    });
  }

  var hubDriveLink = parsed.hubDriveLink;

  if (hubDriveLink) {
    return resolveRedirectUrl(hubDriveLink).then(function (resolvedDrive) {
      if (resolvedDrive) {
        return fetchText(resolvedDrive).then(function (hubDriveHtml) {
          if (hubDriveHtml) {
            var $2 = cheerio.load(hubDriveHtml);
            var innerCloudLink = $2('a:contains("HubCloud")').attr('href');
            if (innerCloudLink) {
              return { url: innerCloudLink, meta: meta };
            }
          }
          return null;
        });
      }
      return null;
    });
  }

  return Promise.resolve(null);
}

// NOTE on CloudStream's "10Gbps" button (NOT ported): CloudStream resolves
// it by following redirects (pixel.hubcloud.mov -> workers.dev ->
// cryptonewz.online/dl.php?link=<direct googleusercontent URL>) and taking
// the `link=` parameter. That is plain fetch+parse and it DOES work — the
// googleusercontent file is the same 3.89 GB REMUX, HEAD 200 video/mkv.
// But the redirect chain takes 20-144 s from this sandbox (HEAD chain ~20 s,
// GET ~144 s), which would push the provider past the TV's 60 s budget and
// delay every other row. The pixeldrain HTML scan below already yields the
// same file, so the 10Gbps path is omitted deliberately. If the redirect
// hosts ever get fast, re-add it via resolveFinalUrl (HEAD, 7 hops max).
// __SELF_HEALING__ v1 (2026-12-08): the drive URL comes live from the
// page, but its host is normalized to the live HubCloud host (urls.json)
// and a failed drive fetch retries once against the baked fallback host.
// extractHubCloudOnce does one attempt and reports whether the drive
// page itself was fetched (ok:false = host-level failure, retryable);
// a fetched page with no FSL/PixelServer links is a legit empty, not a
// failure, and is NOT retried.
// v1.2.5: pixeldrain liveness verdicts cached by id (module-level),
// so the same id named by several items/pages is checked once.
// Verdict: { dead: bool, com: bool } — com means .dev failed but
// .com answered live, so the row's host is rewritten to .com.
var _pixelCheckCache = {};
function pixelCheck(id) {
  if (_pixelCheckCache[id]) return _pixelCheckCache[id];
  var p = fetchText('https://pixeldrain.dev/api/file/' + id + '/info').then(function (txt) {
    if (txt) {
      try {
        var j = JSON.parse(txt);
        if (j && j.success === false) return { dead: true, com: false };
      } catch (e) {}
      return { dead: false, com: false };
    }
    return fetchText('https://pixeldrain.com/api/file/' + id + '/info').then(function (txt2) {
      try {
        var j2 = JSON.parse(txt2 || '{}');
        if (j2 && j2.success === false) return { dead: true, com: false };
        if (j2 && j2.success === true) return { dead: false, com: true };
      } catch (e) {}
      return { dead: false, com: false };
    }).catch(function () { return { dead: false, com: false }; });
  }).catch(function () { return { dead: false, com: false }; });
  _pixelCheckCache[id] = p;
  return p;
}
function extractHubCloud(hubCloudUrl, baseMeta, t0) {
  if (!hubCloudUrl) return Promise.resolve([]);
  return getHubCloudBase().then(function (liveBase) {
    var url = hubCloudUrl;
    var host = hubCloudHostOf(url);
    var isHubCloud = host && host.indexOf('hubcloud.') === 0;
    if (isHubCloud) {
      var liveHost = hubCloudHostOf(liveBase);
      if (liveHost && host !== liveHost) url = swapHost(url, liveBase);
    }
    return extractHubCloudOnce(url, baseMeta, t0).then(function (attempt) {
      if (attempt.ok || attempt.rows.length) return attempt.rows;
      // Drive page never fetched — retry once against the baked
      // fallback host, but only while still fast (v1.2.5): under
      // burst-throttling every item failing this way would double
      // its hubcloud load late in the walk.
      if (isHubCloud && hubCloudHostOf(HUBCLOUD_FALLBACK) !== hubCloudHostOf(url) &&
          (!t0 || Date.now() - t0 < 18000)) {
        return extractHubCloudOnce(swapHost(hubCloudUrl, HUBCLOUD_FALLBACK), baseMeta, t0).then(function (retry) {
          return retry.rows;
        });
      }
      return attempt.rows;
    });
  });
}
function extractHubCloudOnce(hubCloudUrl, baseMeta, t0) {
  // Referer: hubCloudUrl
  return fetchText(hubCloudUrl, { headers: { Referer: hubCloudUrl } }).then(function (redirectHtml) {
    if (!redirectHtml) return { rows: [], ok: false };

    var redirectUrlMatch = redirectHtml.match(/var url ?= ?'(.*?)'/);
    if (!redirectUrlMatch) return { rows: [], ok: true };

    var finalLinksUrl = redirectUrlMatch[1];
    return fetchText(finalLinksUrl, { headers: { Referer: hubCloudUrl } }).then(function (linksHtml) {
      if (!linksHtml) return { rows: [], ok: true };

      var $ = cheerio.load(linksHtml);
      var results = [];
      var sizeText = $('#size').text();
      var titleText = $('title').text().trim();

      var currentMeta = Object.assign({}, baseMeta, {
        bytes: bytes.parse(sizeText) || baseMeta.bytes,
        title: titleText || baseMeta.title
      });

      $('a').each(function (_i, el) {
        var text = $(el).text();
        var href = $(el).attr('href');
        if (!href) return;

        if (text.indexOf('FSL') !== -1 || text.indexOf('Download File') !== -1) {
          results.push({
            source: 'FSL',
            url: href,
            meta: currentMeta,
            referer: hubCloudUrl
          });
        }
        else if (text.indexOf('PixelServer') !== -1) {
          var pixelUrl = href.replace('/u/', '/api/file/');
          results.push({
            source: 'PixelServer',
            url: pixelUrl,
            meta: currentMeta,
            referer: hubCloudUrl
          });
        }
      });
      // Pixeldrain HTML scan (CloudStream HubCloud pixeldrain branch):
      // the "Download [PixelServer: N]" button links ONE pixeldrain id,
      // which may be deleted, while the page HTML names other live ids
      // (e.g. C9sjCnPc for Young Sheldon S01E01). Scan the page for
      // pixeldrain /u/<id> ids and add each as a PixelServer row; the
      // liveness check below drops dead ones.
      var seenPixel = {};
      results.forEach(function (r) {
        if (r.source === 'PixelServer') {
          var pid0 = r.url.split('/api/file/')[1];
          if (pid0) seenPixel[pid0.split('/')[0].split('?')[0]] = 1;
        }
      });
      var pixRe = /https?:\/\/pixeldrain\.[a-z]+\/u\/([a-zA-Z0-9]+)/g, pm;
      while ((pm = pixRe.exec(linksHtml)) !== null) {
        var pid2 = pm[1];
        if (!pid2 || seenPixel[pid2]) continue;
        seenPixel[pid2] = 1;
        results.push({
          source: 'PixelServer',
          url: 'https://pixeldrain.dev/api/file/' + pid2,
          meta: currentMeta,
          referer: hubCloudUrl
        });
      }
      // PixelServer liveness: pixeldrain /api/file/<id>/info answers
      // success:false (404) for deleted files — those can never play, so drop
      // them. Any check error keeps the row (fail open).
      // __SELF_HEALING__ v1 (2026-12-08): if the .dev info check fails
      // outright (fetch error / empty body), try the .com mirror before
      // keeping the row: a live .com answer rewrites the row's host to
      // .com, a success:false on .com drops the row, and a .com failure
      // keeps the .dev row (fail open, as before). While .dev answers,
      // rows are byte-identical to before.
      // v1.2.5: liveness is optional verification, already fail-open.
      // On a slow walk (>22s elapsed) keep Pixel rows unchecked
      // rather than spend more hops; otherwise check each id once
      // (pixelCheck cache) and apply the verdict per row.
      if (t0 && Date.now() - t0 > 22000) {
        return { rows: results, ok: true };
      }
      var checks = results.map(function (r) {
        if (r.source !== 'PixelServer') return Promise.resolve(r);
        var id = r.url.split('/api/file/')[1];
        id = id ? id.split('/')[0].split('?')[0] : '';
        if (!id) return Promise.resolve(r);
        return pixelCheck(id).then(function (v) {
          if (v && v.dead) return null;
          if (v && v.com) r.url = r.url.replace('://pixeldrain.dev/', '://pixeldrain.com/');
          return r;
        }).catch(function () { return r; });
      });
      return Promise.all(checks).then(function (checked) {
        return { rows: checked.filter(function (r) { return !!r; }), ok: true };
      });
    });
  });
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
  // Synchronous apply of already-fetched addon subtitles (v1.2.5
  // split): the fetch is pre-warmed in parallel with search/items
  // and NEVER awaited at the end — if it has not resolved, rows
  // return bare. Subtitles come ONLY from the Infinite Subtitles
  // addon; the best subtitle for each row's own release is attached.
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
      if (hit) rows[i].subtitles = [{ id: String(hit.id), url: hit.url, lang: 'en' }];
    }
    return cleanup();
  } catch (e) {
    try { for (var c2 = 0; c2 < rows.length; c2++) { delete rows[c2]._rel; delete rows[c2]._releaseTitle; } } catch (e2) {}
    return rows;
  }
}
function osAttachSubtitles(rows, imdbId, isSeries, season, episode, cfg) {
  // Fetch-then-apply wrapper kept for compatibility; getStreams now
  // pre-warms addonSubs itself and calls osApplySubtitles directly.
  try {
    if (cfg && cfg.osSubtitles === false) return Promise.resolve(rows);
    if (!imdbId || !rows || !rows.length) return Promise.resolve(rows);
    return addonSubs(imdbId, isSeries, season, episode, cfg).then(function (adSubs) {
      return osApplySubtitles(rows, adSubs);
    }).catch(function () { return osApplySubtitles(rows, []); });
  } catch (e) { return Promise.resolve(rows); }
}

// Quality rank (v1.2.4, 2026-12-12): rows sort highest first —
// 4K/2160p, 1080p, 720p, 480p, 360p. "HD" counts as 720p, "SD" as
// 480p, anything unrecognized ranks last (0). The sort is stable:
// equal qualities keep their original order.
function fourkdhubQualityRank(q) {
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
function fourkdhubStickTier(r) {
  var q = fourkdhubQualityRank(r && r.quality);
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
function fourkdhubStickSize(r) {
  var m = String((r && r.size) || "").match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i);
  if (!m) return 1e9;
  var n = parseFloat(m[1]);
  return /gb/i.test(m[2]) ? n * 1024 : n;
}
function fourkdhubSortByQuality(rows) {
  var __sorted = rows.map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
    var d = fourkdhubStickTier(a.r) - fourkdhubStickTier(b.r);
    if (d !== 0) return d;
    d = fourkdhubStickSize(a.r) - fourkdhubStickSize(b.r);
    return d !== 0 ? d : a.i - b.i;
  }).map(function (x) { return x.r; });
  for (var __k = 0; __k < __sorted.length; __k++) { if (fourkdhubStickTier(__sorted[__k]) <= 3) { var __r = __sorted[__k]; if (__r && typeof __r.size === "string" && __r.size.indexOf("Fire Stick pick") === -1) __r.size += "\n\uD83D\uDCFA Fire Stick pick"; break; } }
  return __sorted;
}
// The Nuvio phone app re-sorts each provider's rows alphabetically by
// description text (quality first), which flips highest-first into
// lowest-first. Prefixing the quality label with invisible spaces —
// more spaces for higher quality — makes that alphabetical sort land
// highest-first again. Labels still read normally; the TV app keeps
// provider order and is unaffected.
function fourkdhubPrefixQuality(rows) {
  (rows || []).forEach(function (r) {
    if (!r || r.quality == null || String(r.quality) === "") return;
    var rank = fourkdhubQualityRank(r.quality);
    var n = rank > 2160 ? 7 : rank >= 2160 ? 6 : rank >= 1080 ? 5
      : rank >= 720 ? 4 : rank >= 480 ? 3 : rank >= 360 ? 2 : rank > 0 ? 1 : 0;
    var pad = "";
    for (var i = 0; i < n; i++) pad += " ";
    r.quality = pad + r.quality;
  });
  return rows;
}

function getStreams(tmdbId, type, season, episode) {
  var _fhT0 = Date.now();
  // v1.2.5: pre-warm the cached config fetches at t0, in parallel
  // with TMDB — all are cached-promise singletons, so this just
  // moves their latency off the critical path.
  try { getBaseUrl(); } catch (e) {}
  try { getHubCloudBase(); } catch (e) {}
  try { loadTokenFile(); } catch (e) {}
  return getTmdbDetails(tmdbId, type).then(function (tmdbDetails) {
    if (!tmdbDetails) return [];

    var title = tmdbDetails.title;
    var year = tmdbDetails.year;
    var imdbId = tmdbDetails.imdb_id;
    console.log('[4KHDHub] Search: ' + title + ' (' + year + ')');

    var isSeries = type === 'series' || type === 'tv';
    // v1.2.5: pre-warm the subtitle addon fetch NOW (imdbId known),
    // in parallel with search/page/items; applied at the end only
    // if already resolved (done-flag), never awaited. Wyzie keys
    // are passed in cfg too (previously omitted, forcing the gist
    // path inside getWyzieKeys).
    var osCfg = {
      osSubtitles: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.osSubtitles : undefined,
      subdlApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey : undefined,
      subdlApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.subdlApiKey2 : undefined,
      wyzieApiKey: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.wyzieApiKey : undefined,
      wyzieApiKey2: (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS.wyzieApiKey2 : undefined,
      year: year
    };
    var subState = { done: false, subs: null };
    if (imdbId && osCfg.osSubtitles !== false) {
      try {
        addonSubs(imdbId, isSeries, season, episode, osCfg).then(function (subs) {
          subState.done = true; subState.subs = subs;
        }, function () { subState.done = true; subState.subs = []; });
      } catch (e) { subState.done = true; subState.subs = []; }
    }
    return fetchPageUrl(title, year, isSeries).then(function (pageUrl) {
      if (pageUrl) return pageUrl;
      // Gate-safe alias recall: canonical title not found exactly —
      // try TMDB alternative titles through the SAME exact gate.
      // v1.2.5: don't START another alias search past ~14s elapsed
      // (honest empty; chain-retry may re-run with warm caches).
      // Same aliases, same exact match — gate unchanged.
      return tmdbAltTitles(tmdbId, type).then(function (aliases) {
        var chain = Promise.resolve(null);
        aliases.forEach(function (alias) {
          chain = chain.then(function (found) {
            if (found) return found;
            if (Date.now() - _fhT0 > 14000) return null;
            return fetchPageUrl(alias, year, isSeries);
          });
        });
        return chain;
      });
    }).then(function (pageUrl) {
      if (!pageUrl) {
        console.log('[4KHDHub] Page not found');
        return [];
      }
      console.log('[4KHDHub] Found page: ' + pageUrl);

      return fetchText(pageUrl).then(function (html) {
        if (!html) return [];
        var $ = cheerio.load(html);

        var itemsToProcess = [];

        if (isSeries && season && episode) {
          // Find specific season and episode
          var seasonStr = 'S' + String(season).padStart(2, '0');
          var episodeStr = 'Episode-' + String(episode).padStart(2, '0');

          $('.episode-item').each(function (_i, el) {
            if ($('.episode-title', el).text().indexOf(seasonStr) !== -1) {
              var downloadItems = $('.episode-download-item', el)
                .filter(function (_j, item) { return $(item).text().indexOf(episodeStr) !== -1; });

              downloadItems.each(function (_k, item) {
                itemsToProcess.push(item);
              });
            }
          });
        } else {
          // Movies
          $('.download-item').each(function (_i, el) {
            itemsToProcess.push(el);
          });
        }

        console.log('[4KHDHub] Processing ' + itemsToProcess.length + ' items');

        // v1.2.5: order items before fetching — first item of each
        // distinct height first (2160/1080/720/480 coverage), then
        // the rest; within that, HubCloud-direct before HubDrive
        // (one less hop), larger size first within height. No item
        // dropped; a fast page still processes every item.
        var decorated = itemsToProcess.map(function (item, i) {
          var parsed = null;
          try { parsed = parseSourceItem($, item); } catch (e) { parsed = null; }
          return { el: item, i: i, parsed: parsed };
        });
        var itemRank = function (d) {
          if (!d.parsed) return 2;
          return d.parsed.hubCloudLink ? 0 : (d.parsed.hubDriveLink ? 1 : 2);
        };
        decorated.sort(function (a, b) {
          var ha = a.parsed ? a.parsed.meta.height : 0;
          var hb = b.parsed ? b.parsed.meta.height : 0;
          if (hb !== ha) return hb - ha;
          var ra = itemRank(a), rb = itemRank(b);
          if (ra !== rb) return ra - rb;
          var ba = a.parsed ? a.parsed.meta.bytes : 0;
          var bb = b.parsed ? b.parsed.meta.bytes : 0;
          if (bb !== ba) return bb - ba;
          return a.i - b.i;
        });
        var ordered = [];
        var seenHeight = {};
        decorated.forEach(function (d) {
          var h = d.parsed ? d.parsed.meta.height : 0;
          if (h > 0 && !seenHeight[h]) { seenHeight[h] = true; ordered.push(d); }
        });
        decorated.forEach(function (d) {
          if (ordered.indexOf(d) === -1) ordered.push(d);
        });

        var processItem = function (d) {
          if (!d.parsed) return Promise.resolve([]);
          return extractSourceResults($, d.el, d.parsed)
            .then(function (sourceResult) {
              if (sourceResult && sourceResult.url) {
                console.log('[4KHDHub] Extracting from HubCloud: ' + sourceResult.url);
                return extractHubCloud(sourceResult.url, sourceResult.meta, _fhT0).then(function (extractedLinks) {
                  return extractedLinks.map(function (link) {
                    var streamSize = formatStreamSize({
                      audio: audioLangsFrom(link.meta && link.meta.title) || audioLangsFrom(sourceResult.meta && sourceResult.meta.title),
                      source: '4KHDHub', title: title, year: year,
                      quality: sourceResult.meta.height ? sourceResult.meta.height + 'p' : undefined,
                      season: isSeries ? season : undefined, episode: isSeries ? episode : undefined,
                      size: link.meta.bytes ? bytes.format(link.meta.bytes) : undefined,
                      server: link.source, url: link.url
                    });
                    var hdrs = {
                      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
                    };
                    // Worker file hosts gate on UA + Referer together (header-gate
                    // test 2026-11-18, PHM DarQ row): bare -> 403, UA-only ->
                    // 403, Referer-only -> 403, UA+Referer -> 206. The
                    // Referer must be the HubCloud DRIVE url (hubcloud.mov/
                    // drive/<id>) — the resolved gamerxyt.com page url 403s
                    // then 206s (flaky) and the bare site domains 403. Plain
                    // `headers` alone did NOT reach the player (device 403 on
                    // phone + Fire TV), so deliver the same pair through
                    // behaviorHints.proxyHeaders too (MovieBox pattern).
                    if (link.referer) hdrs.Referer = link.referer;
                    return {
                      name: '4KHDHub',
                      title: '4KHDHub',
                      size: streamSize,
                      url: link.url,
                      quality: sourceResult.meta.height ? sourceResult.meta.height + 'p' : undefined,
                      headers: hdrs,
                      behaviorHints: {
                        bingeGroup: '4khdhub-' + link.source,
                        proxyHeaders: { request: hdrs }
                      },
                      // Temp only: the file's release title, for subtitle
                      // matching. Removed before the rows are returned.
                      _releaseTitle: (link.meta && link.meta.title) || (sourceResult.meta && sourceResult.meta.title) || ''
                    };
                  });
                });
              }
              return [];
            })
            .catch(function (err) {
              console.log('[4KHDHub] Item processing error: ' + err.message);
              return [];
            });
        };

        // v1.2.5 wave walk: concurrency 3 items per wave, waves
        // sequential (was every item at once: ~2N hubcloud fetches
        // on a throttling host, wall = slowest item). Between waves:
        // stop once enough rows/heights are in hand on a slow walk,
        // and never START a wave past 20s elapsed with rows / 16s
        // while empty (inside the chain-retry gate). A fast page
        // still processes every item and returns the full list.
        var rows = [];
        var itemIdx = 0;
        var distinctHeights = function () {
          var seenH = {}, n = 0;
          rows.forEach(function (r) {
            var q = String(r.quality || '');
            if (q && !seenH[q]) { seenH[q] = true; n++; }
          });
          return n;
        };
        var walkItems = function () {
          if (itemIdx >= ordered.length) return Promise.resolve(rows);
          var elapsed = Date.now() - _fhT0;
          if (rows.length >= 10 && elapsed > 10000) return Promise.resolve(rows);
          if (rows.length >= 6 && distinctHeights() >= 3 && elapsed > 10000) return Promise.resolve(rows);
          if (rows.length > 0 && elapsed > 20000) return Promise.resolve(rows);
          if (rows.length === 0 && elapsed > 16000) return Promise.resolve(rows);
          var wave = ordered.slice(itemIdx, itemIdx + 3);
          itemIdx += wave.length;
          return Promise.all(wave.map(processItem)).then(function (results) {
            results.forEach(function (arr) { rows = rows.concat(arr || []); });
            return walkItems();
          });
        };

        return walkItems().then(function (allRows) {
          var sorted = fourkdhubSortByQuality(allRows);
          // Subtitles were pre-warmed in parallel (see above);
          // apply only if already resolved, never await. Temp
          // _releaseTitle is removed either way.
          if (subState.done) osApplySubtitles(sorted, subState.subs);
          else sorted.forEach(function (r) { delete r._rel; delete r._releaseTitle; });
          return fourkdhubPrefixQuality(sorted);
        });
      });
    });
  });
}

// Export for React Native compatibility
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { getStreams };
} else {
  global.getStreams = getStreams;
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
