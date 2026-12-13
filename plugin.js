/*
 * Lampa Online — Filmix + Z01 free sources (0.4.0)
 * Filmix remains the default and primary source. Additional sources are
 * discovered from the public Z01 free-source list and can be selected manually.
 * Z01 VIP endpoints, premium hosts, and subscription keys are intentionally
 * excluded. Z01 RCH requests are bridged without remote eval/evalrun execution.
 * Filmix API, account and playback core are retained from stable 0.2.2.
 */
(function () {
  'use strict';

  if (window.lampa_online_hybrid) return;
  window.lampa_online_hybrid = true;

  var LOG_TAG = 'Lampa Online';
  var FX_VERSION = '0.4.0';
  var FX_PROXY_DEFAULT = 'https://cors.jacred.stream/';
  var REQUEST_TIMEOUT = 10000;
  var HOST_TIMEOUT = 4000;
  var PROFILE_TIMEOUT = 8000;
  var SEASON_RX = /s(\d+)e(\d+?)_\d+\.mp4/i;

  var unic_id = Lampa.Storage.get('fxapi_uid', '');
  if (!unic_id) {
    unic_id = Lampa.Utils.uid(16);
    Lampa.Storage.set('fxapi_uid', unic_id);
  }

  // shortcut: fixed host list instead of ap.gnft.pro/server.json, switch to it if these hosts rotate.
  var API_HOSTS = ['http://filmixapp.cyou', 'http://fxapp.biz', 'http://filmixapp.vip'];
  var APK_DEFAULT = '2.2.13';
  var ping_auth;

  function getToken() {
    return Lampa.Storage.get('fxapi_token', '');
  }

  function devToken(token) {
    token = typeof token === 'string' ? token : getToken();
    return 'app_lang=ru_RU&user_dev_apk=' + encodeURIComponent(Lampa.Storage.get('fxapi_apk', APK_DEFAULT)) + '&user_dev_id=' + unic_id +
      '&user_dev_name=Xiaomi+24069PC21G&user_dev_os=12&user_dev_token=' + token +
      '&user_dev_vendor=Xiaomi';
  }

  function getProxyUrl() {
    var url = Lampa.Storage.get('fxapi_proxy', FX_PROXY_DEFAULT) || FX_PROXY_DEFAULT;

    if (url.charAt(url.length - 1) !== '/') url += '/';

    return url;
  }

  function apiHosts() {
    var last = Lampa.Storage.get('fxapi_host', '');
    var pinned = Lampa.Storage.get('fxapi_api', '');

    return API_HOSTS.slice().sort(function (a, b) {
      return ((b === pinned) - (a === pinned)) || ((b === last) - (a === last));
    });
  }

  function isTrue(v) {
    return v === true || v === 1 || v === '1' || ('' + v).toLowerCase() === 'true';
  }

  // GET api/v2/<path>?<query>&<device params>, tries every host until one answers; remembers the working one.
  function apiGet(network, path, query, token, ok, fail) {
    var hosts = apiHosts();
    var i = 0;

    (function next() {
      // dead host must not eat the whole request timeout: short attempt, the last host gets the full one
      network.timeout(i < hosts.length - 1 ? HOST_TIMEOUT : REQUEST_TIMEOUT);

      var url = getProxyUrl() + hosts[i] + '/api/v2/' + path;

      if (query) url = Lampa.Utils.addUrlComponent(url, query);
      url = Lampa.Utils.addUrlComponent(url, devToken(token));

      network.silent(url, function (json) {
        Lampa.Storage.set('fxapi_host', hosts[i]);
        ok(json);
      }, function (a, c) {
        if (++i < hosts.length) next();
        else if (fail) fail(a, c);
      });
    })();
  }

  // POST form data uses the last known-good/pinned host. Do not blindly replay
  // state-changing POST calls (for example toggle_fav) on another host after a
  // timeout: the first server may have applied the action before the response was lost.
  function apiPost(network, path, data, ok, fail) {
    var host = apiHosts()[0];
    var url = Lampa.Utils.addUrlComponent(getProxyUrl() + host + '/api/v2/' + path, devToken());

    network.silent(url, function (json) {
      if (ok) ok(json);
    }, function (a, c) {
      if (fail) fail(a, c);
    }, data);
  }

  function proxyPhotoUrl(url) {
    if (!url) return '';

    if (url.indexOf('//') === 0) url = 'https:' + url;
    else if (url.charAt(0) === '/') return getProxyUrl() + apiHosts()[0] + url;
    else if (url.indexOf('http://') === 0) url = 'https://' + url.substring(7);

    if (url.indexOf('filmix') > -1 || url.indexOf('thumbs.') > -1) {
      return getProxyUrl() + url;
    }

    return url;
  }

  function isPlaylistMap(playlist) {
    return playlist && !Array.isArray(playlist) && Object.keys(playlist).length > 0;
  }

  function normalizePostResponse(data) {
    if (!data || !data.player_links) return data;

    var pl = data.player_links;

    if (Array.isArray(pl.playlist) && !pl.playlist.length) {
      pl.playlist = null;
    }

    return data;
  }

  function seasonLabel(key) {
    return key === '-1' ? '1' : key;
  }

  function playlistSeasonKeys(playlist) {
    if (!isPlaylistMap(playlist)) return [];

    return Object.keys(playlist).sort(function (a, b) {
      return parseInt(a, 10) - parseInt(b, 10);
    });
  }

  function episodeMap(episode_voice) {
    if (!episode_voice) return {};

    if (Array.isArray(episode_voice)) {
      var mapped = {};

      for (var i = 0; i < episode_voice.length; i++) {
        mapped[String(i + 1)] = episode_voice[i];
      }

      return mapped;
    }

    return episode_voice;
  }

  function isBlockedTranslation(name) {
    return typeof name === 'string' && name.toLowerCase().indexOf('заблокировано ') === 0;
  }

  function hasStreamLinks(data) {
    var pl = data && data.player_links;
    if (!pl) return false;
    if (pl.movie && pl.movie.length) return true;
    if (isPlaylistMap(pl.playlist)) return true;
    return false;
  }

  function getProDaysLeft(proDate) {
    if (proDate == null || proDate === '') return null;

    if (typeof proDate === 'number') {
      var ms = proDate > 9999999999 ? proDate : proDate * 1000;
      return Math.max(0, Math.ceil((ms - Date.now()) / 86400000));
    }

    var str = ('' + proDate).trim();
    var match = str.match(/(\d{2})\.(\d{2})\.(\d{4})/);

    if (match) str = match[3] + '-' + match[2] + '-' + match[1];

    var ts = Date.parse(str);

    if (isNaN(ts)) return null;

    return Math.max(0, Math.ceil((ts - Date.now()) / 86400000));
  }

  function normalizeProfile(raw) {
    if (!raw || typeof raw !== 'object') return null;

    var user = raw.user_data || raw;

    if (!user || typeof user !== 'object') return null;

    var login = user.login || user.user_login || '';
    var name = user.display_name || user.name || user.username || login;

    if (!login && !name) return null;

    var photo = user.avatar || user.photo || user.avatar_url || user.user_photo || user.img || user.foto || user.image || user.avatarUrl || '';

    photo = proxyPhotoUrl(photo);

    var proDays = null;
    var directDays = user.pro_days != null ? user.pro_days : (user.days_left != null ? user.days_left : (user.days != null ? user.days : user.day_count));

    if (directDays != null && directDays !== '') {
      proDays = parseInt(directDays, 10);
      if (isNaN(proDays)) proDays = null;
    }

    if (proDays == null && user.pro_date) proDays = getProDaysLeft(user.pro_date);

    return {
      login: login,
      name: name,
      photo: photo,
      is_pro: isTrue(user.is_pro),
      is_pro_plus: isTrue(user.is_pro_plus),
      pro_date: user.pro_date || '',
      pro_days: proDays,
      quality: isTrue(user.is_pro_plus) ? 2160 : (isTrue(user.is_pro) ? 1080 : 720),
      videoserver: user.videoserver || '',
      email: user.email || user.mail || '',
      id: user.id || user.user_id || ''
    };
  }

  function applyQualityFromProfile(user) {
    window.fxapi.max_qualitie = 720;

    if (isTrue(user.is_pro_plus)) window.fxapi.max_qualitie = 2160;
    else if (isTrue(user.is_pro)) window.fxapi.max_qualitie = 1080;
  }

  function getSubscriptionLabel(profile) {
    if (!profile) return Lampa.Lang.translate('filmix_sub_free');

    if (profile.is_pro_plus) return 'PRO+';
    if (profile.is_pro) return 'PRO';

    return Lampa.Lang.translate('filmix_sub_free');
  }

  function renderFxProfile() {
    var box = $('[data-name="fxapi_profile"]');

    if (!box.length) return;

    var profile = normalizeProfile(Lampa.Storage.get('fxapi_status', {}));
    var html = '';

    if (!profile) {
      html = '<div class="fxapi-profile fxapi-profile--empty">' + Lampa.Lang.translate('filmix_nodevice') + '</div>';
    } else {
      var rows = [];
      var badge = getSubscriptionLabel(profile);

      rows.push('<div class="fxapi-profile__badge">' + badge + '</div>');

      if ((profile.is_pro || profile.is_pro_plus) && profile.pro_days != null) {
        rows.push(Lampa.Lang.translate('filmix_sub_days') + ': <b>' + profile.pro_days + '</b>');
      }

      if ((profile.is_pro || profile.is_pro_plus) && profile.pro_date) {
        rows.push(Lampa.Lang.translate('filmix_pro_until') + ' ' + profile.pro_date);
      }

      rows.push(Lampa.Lang.translate('filmix_max_quality') + ': <b>' + profile.quality + 'p</b>');

      if (profile.videoserver) {
        rows.push(Lampa.Lang.translate('filmix_video_server') + ': ' + profile.videoserver);
      }

      if (profile.email) {
        rows.push(profile.email);
      }

      var avatarLetter = (profile.name || profile.login).charAt(0).toUpperCase();
      var avatar = profile.photo
        ? '<img src="' + profile.photo + '" alt="">'
        : '<div class="fxapi-profile__placeholder">' + avatarLetter + '</div>';

      html = '<div class="fxapi-profile">' +
        '<div class="fxapi-profile__wrap">' +
        '<div class="fxapi-profile__avatar">' + avatar + '</div>' +
        '<div class="fxapi-profile__body">' +
        '<div class="fxapi-profile__title">' + (profile.name || profile.login) + '</div>' +
        (profile.login && profile.login !== profile.name ? '<div class="fxapi-profile__login">@' + profile.login + '</div>' : '') +
        '<div class="fxapi-profile__meta">' + rows.join('<br>') + '</div>' +
        '</div></div></div>';
    }

    box.html(html);

    box.find('img').on('error', function () {
      var letter = box.find('.fxapi-profile__title').text().charAt(0).toUpperCase() || '?';
      $(this).replaceWith('<div class="fxapi-profile__placeholder">' + letter + '</div>');
    });
  }

  function fetchUserProfile(token, callback, onError) {
    var network = new Lampa.Reguest();

    network.timeout(PROFILE_TIMEOUT);
    apiGet(network, 'user_profile', '', token, function (json) {
      if (json && json.user_data) {
        applyQualityFromProfile(json.user_data);
        Lampa.Storage.set('fxapi_status', json.user_data);

        var profile = normalizeProfile(json);

        if (callback) callback(profile, json.user_data);
      } else {
        Lampa.Storage.set('fxapi_status', {});
        window.fxapi.max_qualitie = 720;
        window.fxapi.is_max_qualitie = false;

        if (callback) callback(null);
      }

      renderFxProfile();
    }, function (a, c) {
      if (onError) onError(a, c);
      else Lampa.Noty.show(network.errorDecode(a, c));
    });
  }

  function maxAllowedQuality() {
    return window.fxapi.max_qualitie;
  }

  function filterAllowedQualities(qualities) {
    var cap = maxAllowedQuality();

    return (qualities || []).filter(function (q) {
      return q > 0 && q <= cap;
    });
  }

  function parseLinkQualities(link) {
    var match = link && link.match(/\[([\d,\s]*)\]/);
    if (!match) return [];

    return filterAllowedQualities(match[1].split(',').map(function (q) {
      return parseInt(q, 10);
    }));
  }

  function maxQuality(list) {
    if (!list || !list.length) return 0;
    return Math.max.apply(null, list);
  }

  function parseSeasonNumber(key) {
    return parseInt(key === '-1' ? '1' : key, 10);
  }

  function parseEpisodeNumbers(link, seasonNum, episodeId) {
    var episodeNum = parseInt(episodeId, 10);
    var season = seasonNum;
    var match = link.slice(link.lastIndexOf('/') + 1).match(SEASON_RX);

    if (match) {
      season = parseInt(match[1], 10);
      episodeNum = parseInt(match[2], 10);
    } else if (isNaN(episodeNum)) {
      return null;
    }

    return { season: season, episode: episodeNum };
  }

  function normalizeStreamQualities(list) {
    var cap = maxAllowedQuality();
    var seen = {};
    var out = [];

    (list || []).forEach(function (q) {
      q = parseInt(q, 10);
      if (q > 0 && q <= cap && !seen[q]) {
        seen[q] = true;
        out.push(q);
      }
    });

    return out.sort(function (a, b) {
      return b - a;
    });
  }

  function parsePlayQuality(playQuality, availableQualities) {
    var qualities = normalizeStreamQualities(availableQualities);

    if (!qualities.length) return 0;

    var quality = parseInt(playQuality, 10);

    if (!isNaN(quality) && qualities.indexOf(quality) !== -1) {
      return quality;
    }

    return qualities[0];
  }

  function streamUrl(linkTemplate, quality) {
    var query = streamQuery(linkTemplate);
    var path = linkTemplate.split('?')[0];

    return path.replace('%s.mp4', quality + '.mp4') + query;
  }

  function streamQuery(linkTemplate) {
    var parts = linkTemplate.split('?');

    return parts.length > 1 ? '?' + parts.slice(1).join('?') : '';
  }

  function buildQualityMap(linkTemplate, availableQualities, playQuality) {
    if (!linkTemplate) return { file: '', quality: false };

    var qualities = normalizeStreamQualities(availableQualities);
    if (!qualities.length) return { file: '', quality: false };

    var selected = parsePlayQuality(playQuality, qualities);
    var quality = {};

    qualities.forEach(function (q) {
      quality[q + 'p'] = streamUrl(linkTemplate, q);
    });

    return {
      file: quality[selected + 'p'] || streamUrl(linkTemplate, selected),
      quality: quality
    };
  }

  function syncChoiceVoice(choice, filter_items) {
    if (choice.voice_name) {
      var index = filter_items.voice.map(function (v) {
        return v.toLowerCase();
      }).indexOf(choice.voice_name.toLowerCase());

      if (index === -1) choice.voice = 0;
      else if (index !== choice.voice) choice.voice = index;
    }

    if (choice.voice >= filter_items.voice.length) choice.voice = 0;
    if (filter_items.voice.length) choice.voice_name = filter_items.voice[choice.voice] || '';
  }

  function emptyChoice() {
    return { season: 0, voice: 0, voice_name: '' };
  }

  function movieYear(movie) {
    return parseInt(((movie.release_date || movie.first_air_date || '0000') + '').slice(0, 4));
  }

  if (!window.fxapi) {
    window.fxapi = {
      max_qualitie: 720,
      is_max_qualitie: false
    };
  }

  /* ---------------------------------------------------------------------
   * Z01 FREE SOURCE DISCOVERY
   * Only the public lite/events + lifeevents API is used here. No premium
   * server, paid-provider credentials, VIP catalog entries, or subscription endpoints.
   * --------------------------------------------------------------------- */
  var Z01_FREE_HOSTS = ['s1.z01.online', 's2.z01.online', 's3.z01.online', 'z01.online'];
  var z01_free_cache = {};
  var z01_free_base = Lampa.Storage.get('lampa_online_z01_host', '');
  var z01_rch_state = null;

  function z01UrlHost(url) {
    var match = String(url || '').match(/^https?:\/\/([^/?#]+)/i);
    return match ? match[1].toLowerCase() : '';
  }

  // Retry only public Z01 mirrors. Keep the original URL (path, query and scheme)
  // and change only the known mirror hostname.
  function z01MirrorUrls(url) {
    url = String(url || '');
    var match = url.match(/^(https?:\/\/)([^/?#]+)([\s\S]*)$/i);
    if (!match) return [url];
    var originalHost = match[2].toLowerCase();
    if (Z01_FREE_HOSTS.indexOf(originalHost) < 0) return [url];
    var result = [url];
    Z01_FREE_HOSTS.forEach(function (host) {
      if (host !== originalHost) result.push(match[1] + host + match[3]);
    });
    return result;
  }

  function z01ErrorStatus(error) {
    if (typeof error === 'number') return error;
    if (typeof error === 'string') {
      var direct = parseInt(error, 10);
      if (!isNaN(direct)) return direct;
      var textMatch = error.match(/\b([45]\d\d)\b/);
      return textMatch ? parseInt(textMatch[1], 10) : 0;
    }
    if (!error || typeof error !== 'object') return 0;
    var values = [
      error.status,
      error.statusCode,
      error.status_code,
      error.responseCode,
      error.response && error.response.status,
      error.jqXHR && error.jqXHR.status,
      error.xhr && error.xhr.status
    ];
    for (var i = 0; i < values.length; i++) {
      var status = parseInt(values[i], 10);
      if (!isNaN(status) && status > 0) return status;
    }
    return 0;
  }

  // Do not retry client errors such as 401/403/404/429; retry server errors
  // and network failures where the transport did not provide an HTTP status.
  function z01ShouldRetryMirror(error, response) {
    var status = z01ErrorStatus(error) || z01ErrorStatus(response);
    return !status || status === 0 || status >= 500;
  }

  function z01DecodeResponse(response) {
    if (typeof response !== 'string') return response;
    var body = response.replace(/^\uFEFF/, '').trim();
    if (!body || (body.charAt(0) !== '{' && body.charAt(0) !== '[')) return response;
    try { return JSON.parse(body); } catch (e) { return response; }
  }

  function z01ProtocolList() {
    var protocol = Lampa.Utils && Lampa.Utils.protocol ? Lampa.Utils.protocol() : ((window.location && window.location.protocol === 'https:') ? 'https://' : 'http://');
    if (protocol !== 'https://' && protocol !== 'http://') protocol = 'http://';
    var bases = [];
    function add(proto, host) {
      var base = proto + host + '/';
      if (bases.indexOf(base) === -1) bases.push(base);
    }
    if (z01_free_base) bases.push(z01_free_base);
    Z01_FREE_HOSTS.forEach(function (host) { add(protocol, host); });
    if (protocol === 'https://') Z01_FREE_HOSTS.forEach(function (host) { add('http://', host); });
    return bases;
  }

  function z01ResolveUrl(url, base) {
    url = String(url || '');
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    var origin = String(base || z01_free_base || '').match(/^(https?:\/\/[^/]+)\//i);
    if (url.charAt(0) === '/' && origin) return origin[1] + url;
    if (base) return String(base).replace(/\/$/, '') + '/' + url.replace(/^\//, '');
    return url;
  }

  function z01AccountUrl(url) {
    url = String(url || '');
    var params = [];
    var email = Lampa.Storage.get('account_email', '');
    var uid = Lampa.Storage.get('lampac_unic_id', '');
    var state = z01_rch_state;
    var requestHost = z01UrlHost(url);
    var rchHost = state && z01UrlHost(state.nwsUrl);
    var nws = '';

    if (state && state.ready && state.connectionId && (!requestHost || !rchHost || requestHost === rchHost)) {
      nws = state.connectionId;
    } else if (!state) {
      // Preserve compatibility with a connection established by the original Z01 plugin.
      nws = Lampa.Storage.get('lampac_nws_id', '');
    }

    if (email && url.indexOf('account_email=') === -1) params.push('account_email=' + encodeURIComponent(email));
    if (uid && url.indexOf('uid=') === -1) params.push('uid=' + encodeURIComponent(uid));
    if (nws && url.indexOf('nws_id=') === -1) params.push('nws_id=' + encodeURIComponent(nws));
    if (!params.length) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + params.join('&');
  }

  // Z01's regular transport may use this shared AES header. No premium key is read or sent.
  function z01FreeHeaders() {
    var headers = {};
    var aesKey = Lampa.Storage.get('aesgcmkey', '');
    if (aesKey) headers['X-Kit-AesGcm'] = aesKey;
    return headers;
  }

  function z01MovieParams(url, movie, query, clarification, similar) {
    var params = [];
    var email = Lampa.Storage.get('account_email', '');
    params.push('id=' + encodeURIComponent(movie.id || ''));
    if (movie.imdb_id) params.push('imdb_id=' + encodeURIComponent(movie.imdb_id));
    if (movie.kinopoisk_id) params.push('kinopoisk_id=' + encodeURIComponent(movie.kinopoisk_id));
    if (movie.tmdb_id) params.push('tmdb_id=' + encodeURIComponent(movie.tmdb_id));
    params.push('title=' + encodeURIComponent(query || movie.title || movie.name || ''));
    params.push('original_title=' + encodeURIComponent(movie.original_title || movie.original_name || ''));
    params.push('serial=' + (movie.name ? '1' : '0'));
    params.push('original_language=' + encodeURIComponent(movie.original_language || ''));
    params.push('year=' + encodeURIComponent(String(movie.release_date || movie.first_air_date || '0000').slice(0, 4)));
    params.push('source=' + encodeURIComponent(movie.source || 'tmdb'));
    params.push('clarification=' + (clarification ? '1' : '0'));
    params.push('similar=' + (similar ? 'true' : 'false'));
    params.push('rchtype=' + (Lampa.Platform.is('android') ? 'apk' : (Lampa.Platform.is('tizen') ? 'cors' : 'web')));
    if (email) params.push('cub_id=' + Lampa.Utils.hash(email));
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + params.join('&');
  }

  function z01SourceKey(item) {
    var raw = item.balanser || String(item.name || '').split(' ')[0] || 'source';
    return 'z01_' + String(raw).toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
  }

  function z01IsFreeSource(item) {
    var name = String(item && item.name || '');
    var key = String(item && item.balanser || '');
    if (!item || !item.url || item.vip === true || item.premium === true) return false;
    if (/\bvip\b|premium|премиум|платн|подписк/i.test(name + ' ' + key)) return false;
    if (/prem(?:ium)?\d?\.z01\.online/i.test(String(item.url))) return false;
    return item.show !== false;
  }

  function z01NormalizeSources(list, base) {
    var out = [];
    var used = {};
    (list || []).forEach(function (item) {
      if (!z01IsFreeSource(item)) return;
      var key = z01SourceKey(item);
      if (used[key]) key += '_' + out.length;
      used[key] = true;
      out.push({
        key: key,
        name: String(item.name || item.balanser || 'Z01 источник'),
        url: z01ResolveUrl(item.url, base),
        base: base,
        show: true
      });
    });
    return out;
  }

  function z01DiscoverSources(movie, callback, onError, query, clarification) {
    var cacheKey = String(movie.id || '') + ':' + String(query || movie.original_title || movie.original_name || movie.title || '');
    var cached = z01_free_cache[cacheKey];
    if (cached && Date.now() - cached.time < 60000) {
      callback(cached.items.slice());
      return;
    }

    var bases = z01ProtocolList();
    var baseIndex = 0;
    var finished = false;

    function failAll(error) {
      if (finished) return;
      finished = true;
      if (onError) onError(error || 'Z01: не удалось получить список бесплатных источников');
    }

    function accept(list, base) {
      var normalized = z01NormalizeSources(list, base);
      if (!normalized.length) return false;
      z01_free_base = base;
      Lampa.Storage.set('lampa_online_z01_host', base);
      z01_free_cache[cacheKey] = { time: Date.now(), items: normalized };
      if (Lampa.Manifest && Lampa.Manifest.app_digital >= 177 && Lampa.Storage.sync) {
        normalized.forEach(function (info) { Lampa.Storage.sync('online_choice_' + info.key, 'object_object'); });
      }
      finished = true;
      callback(normalized.slice());
      return true;
    }

    function pollLife(base, memkey, attempt, accumulated) {
      if (finished) return;
      accumulated = accumulated || {};
      var net = new Lampa.Reguest();
      var pollUrl = z01MovieParams(base + 'lifeevents?memkey=' + encodeURIComponent(memkey || ''), movie, query || movie.title || movie.name || '', !!clarification, false);
      net.timeout(5000);
      net.silent(z01AccountUrl(pollUrl), function (json) {
        var online = json && Array.isArray(json.online) ? json.online : [];
        var normalized = z01NormalizeSources(online, base);
        normalized.forEach(function (item) { accumulated[item.key] = item; });
        var collected = Object.keys(accumulated).map(function (key) { return accumulated[key]; });

        // The life endpoint can reveal providers in batches. Collect a few rounds,
        // but finish immediately when the server declares the list ready.
        if (json && json.ready) {
          if (accept(collected, base)) return;
          return tryNextBase('Z01: бесплатные источники не найдены');
        }
        if (attempt >= 5 && collected.length) {
          if (accept(collected, base)) return;
        }
        if (attempt >= 14) {
          if (collected.length && accept(collected, base)) return;
          return tryNextBase('Z01: ожидание источников завершилось без результата');
        }
        setTimeout(function () { pollLife(base, memkey, attempt + 1, accumulated); }, 1000);
      }, function () {
        if (attempt >= 14) {
          var collected = Object.keys(accumulated).map(function (key) { return accumulated[key]; });
          if (collected.length && accept(collected, base)) return;
          return tryNextBase('Z01: сервер не ответил на lifeevents');
        }
        setTimeout(function () { pollLife(base, memkey, attempt + 1, accumulated); }, 1000);
      }, false, { dataType: 'json', headers: z01FreeHeaders() });
    }

    function tryNextBase(lastError) {
      if (finished) return;
      if (baseIndex >= bases.length) return failAll(lastError);
      var base = bases[baseIndex++];
      var net = new Lampa.Reguest();
      var url = z01MovieParams(base + 'lite/events?life=true', movie, query || movie.title || movie.name || '', !!clarification, false);
      net.timeout(15000);
      net.silent(z01AccountUrl(url), function (json) {
        if (Array.isArray(json)) {
          if (!accept(json, base)) tryNextBase('Z01: в ответе нет доступных бесплатных источников');
          return;
        }
        if (json && json.life) {
          pollLife(base, json.memkey || '', 0);
          return;
        }
        var list = json && Array.isArray(json.online) ? json.online : [];
        if (!accept(list, base)) tryNextBase('Z01: сервер вернул пустой список');
      }, function (error) {
        tryNextBase(error || 'Z01: ошибка подключения');
      }, false, { dataType: 'json', headers: z01FreeHeaders() });
    }

    tryNextBase('Z01: серверы недоступны');
  }

  function z01SendRchResult(client, rchId, uri, payload) {
    if (!client || !client.url || typeof $ === 'undefined' || !$.ajax) {
      if (client && client.invoke) client.invoke('RchResult', rchId, '');
      return;
    }
    var origin = client.url.replace(/^ws(s?):\/\/([^\/?#]+).*/, 'http$1://$2');
    function send(dataUri, data) {
      $.ajax({
        url: origin + '/rch/' + dataUri + '?id=' + encodeURIComponent(rchId),
        type: 'POST',
        data: data,
        async: true,
        cache: false,
        contentType: false,
        processData: false,
        error: function () { try { client.invoke('RchResult', rchId, ''); } catch (e) {} }
      });
    }
    payload = payload == null ? '' : String(payload);
    if (uri === 'result' && payload.length > 2000 && typeof CompressionStream !== 'undefined' && typeof TextEncoder !== 'undefined' && typeof ReadableStream !== 'undefined' && typeof Response !== 'undefined') {
      try {
        var encoder = new TextEncoder();
        var readable = new ReadableStream({
          start: function (controller) {
            controller.enqueue(encoder.encode(payload));
            controller.close();
          }
        });
        var compressedStream = readable.pipeThrough(new CompressionStream('gzip'));
        new Response(compressedStream).arrayBuffer().then(function (buffer) {
          var compressed = new Uint8Array(buffer);
          if (compressed.length && compressed.length < payload.length) send('gzresult', new Blob([compressed], { type: 'application/octet-stream' }));
          else send(uri, payload);
        }).catch(function () { send(uri, payload); });
        return;
      } catch (e) {}
    }
    send(uri, payload);
  }

  function z01CloseRchState(state) {
    if (!state) return;
    clearTimeout(state.timer);
    state.connecting = false;
    state.ready = false;
    try {
      if (state.client && state.client.socket && state.client.socket.close) state.client.socket.close();
      else if (state.client && state.client.close) state.client.close();
    } catch (e) {}
  }

  function z01EnsureRch(rchJson, callback, onError) {
    if (!rchJson || !rchJson.nws) {
      if (onError) onError('Z01: сервер вернул неполные данные RCH');
      return;
    }
    var requestedNws = String(rchJson.nws);
    if (z01_rch_state && z01_rch_state.ready && z01_rch_state.nwsUrl === requestedNws) {
      callback();
      return;
    }
    if (z01_rch_state && z01_rch_state.connecting) {
      if (z01_rch_state.nwsUrl === requestedNws) z01_rch_state.waiters.push({ done: callback, fail: onError });
      else if (onError) onError('Z01: уже устанавливается RCH-соединение с другим зеркалом');
      return;
    }
    if (z01_rch_state && !z01_rch_state.connecting) {
      z01CloseRchState(z01_rch_state);
      z01_rch_state = null;
    }

    var state = z01_rch_state = {
      connecting: true,
      ready: false,
      waiters: [{ done: callback, fail: onError }],
      connectionId: '',
      nwsUrl: requestedNws,
      wsUrl: String(rchJson.ws || ''),
      client: null
    };

    function failRch(message) {
      if (!state.connecting) return;
      clearTimeout(state.timer);
      state.connecting = false;
      state.ready = false;
      var waiters = state.waiters.splice(0);
      waiters.forEach(function (waiter) {
        if (waiter.fail) {
          try { waiter.fail(message); } catch (e) {}
        }
      });
    }

    state.timer = setTimeout(function () {
      failRch('Истекло время ожидания подключения Z01 RCH');
    }, 15000);

    function connect() {
      if (!state.connecting) return;
      if (typeof NativeWsClient === 'undefined') {
        if (document.getElementById('lampa-online-z01-rch-lib')) return;
        var script = document.createElement('script');
        script.id = 'lampa-online-z01-rch-lib';
        script.src = 'https://z01.online/js/nws-client-es5.js?v03022026';
        script.onload = function () {
          if (typeof NativeWsClient === 'undefined') failRch('Библиотека Z01 RCH загружена, но не предоставила транспорт');
          else connect();
        };
        script.onerror = function () { failRch('Не удалось загрузить транспорт Z01 RCH'); };
        document.head.appendChild(script);
        return;
      }

      try {
        var client = new NativeWsClient(rchJson.nws, { autoReconnect: false });
        state.client = client;
        client.on('Connected', function (connectionId) {
          if (!state.connecting) return;
          state.connectionId = connectionId || '';
          client.invoke('RchRegistry', {
            version: 154,
            host: window.location ? window.location.host : '',
            rchtype: Lampa.Platform.is('android') ? 'apk' : (Lampa.Platform.is('tizen') ? 'cors' : 'web'),
            apkVersion: 0,
            player: Lampa.Storage.field('player'),
            account_email: Lampa.Storage.get('account_email', ''),
            unic_id: Lampa.Storage.get('lampac_unic_id', ''),
            profile_id: Lampa.Storage.get('lampac_profile_id', ''),
            token: ''
          });
        });
        client.on('RchRegistry', function () {
          if (!state.connecting) return;
          clearTimeout(state.timer);
          state.ready = true;
          state.connecting = false;
          var waiters = state.waiters.splice(0);
          waiters.forEach(function (waiter) {
            if (waiter.done) { try { waiter.done(); } catch (e) {} }
          });
        });
        client.on('RchClient', function (rchId, url, data, headers, returnHeaders) {
          // Ping is harmless and part of the transport protocol.
          if (url === 'ping') {
            z01SendRchResult(client, rchId, 'result', 'pong');
            return;
          }
          // Never execute server-sent eval/evalrun commands. Proxy only ordinary HTTP(S) requests.
          if (url === 'eval' || url === 'evalrun' || !/^https?:\/\//i.test(String(url || ''))) {
            z01SendRchResult(client, rchId, 'result', '');
            return;
          }
          var net = new Lampa.Reguest();
          net.timeout(8000);
          var requestHeaders = z01FreeHeaders();
          Object.keys(headers || {}).forEach(function (key) { requestHeaders[key] = headers[key]; });
          net.native(url, function (result) {
            if (Lampa.Arrays.isObject(result) || Lampa.Arrays.isArray(result)) result = JSON.stringify(result);
            z01SendRchResult(client, rchId, 'result', result == null ? '' : String(result));
          }, function () {
            z01SendRchResult(client, rchId, 'result', '');
          }, data, { dataType: 'text', timeout: 8000, headers: requestHeaders, returnHeaders: returnHeaders });
        });
        client.on('Closed', function () {
          if (z01_rch_state === state) {
            state.ready = false;
            state.connectionId = '';
          }
          if (state.connecting) failRch('Соединение Z01 RCH закрыто до завершения подключения');
        });
        client.on('Error', function () {
          if (z01_rch_state === state) {
            state.ready = false;
            state.connectionId = '';
          }
          if (state.connecting) failRch('Ошибка соединения Z01 RCH');
        });
        client.connect();
      } catch (e) {
        failRch('Не удалось открыть соединение Z01 RCH');
      }
    }

    connect();
  }

  function fxapi(component, _object) {
    var network = new Lampa.Reguest();
    var catalog = null;
    var movies = [];
    var results = null;
    var object = _object;
    var wait_similars;
    var postId = '';
    var post = null;
    var filter_items = {};
    var choice = emptyChoice();

    this.search = function (_object, sim) {
      if (wait_similars) this.find(sim[0].id);
    };

    function normalizeString(str) {
      return str.toLowerCase().replace(/[^a-zа-я0-9]/g, '');
    }

    function currentSeasonKey() {
      if (!catalog || !catalog.seasonKeys.length) return '';

      return catalog.seasonKeys[choice.season] || catalog.seasonKeys[0];
    }

    function currentVoiceName() {
      return filter_items.voice[choice.voice] || '';
    }

    function refreshView(saveChoice) {
      filter();
      append(filtred());
      if (saveChoice !== false) component.saveChoice(choice);
    }

    this.searchByTitle = function (_object, query) {
      var _this = this;

      object = _object;
      var year = movieYear(object.movie);
      var orig = object.movie.original_name || object.movie.original_title;
      network.clear();
      network.timeout(REQUEST_TIMEOUT);
      apiGet(network, 'search', 'story=' + encodeURIComponent(query), undefined, function (json) {
        if (!json || !Array.isArray(json)) {
          component.doesNotAnswer();
          return;
        }

        var cards = json.filter(function (c) {
          c.year = parseInt(c.year || c.alt_name.split('-').pop());
          return c.year > year - 2 && c.year < year + 2;
        });
        var normOrig = normalizeString(orig);
        var card = cards.find(function (c) {
          return c.year == year && normalizeString(c.original_title) == normOrig;
        });

        if (!card) {
          card = cards.find(function (c) {
            return normalizeString(c.original_title) == normOrig;
          });
        }

        if (!card && cards.length == 1) card = cards[0];
        if (card) _this.find(card.id);
        else if (json.length) {
          wait_similars = true;
          component.similars(json);
          component.loading(false);
        } else component.doesNotAnswer();
      }, function () {
        component.doesNotAnswer();
      });
    };

    this.find = function (filmix_id) {
      var token = getToken();

      if (!window.fxapi.is_max_qualitie && token) {
        window.fxapi.is_max_qualitie = true;
        network.clear();
        network.timeout(REQUEST_TIMEOUT);
        apiGet(network, 'user_profile', '', token, function (found) {
          if (found && found.user_data) applyQualityFromProfile(found.user_data);
          loadPost(filmix_id);
        }, function () {
          loadPost(filmix_id);
        });
      } else {
        loadPost(filmix_id);
      }
    };

    function loadPost(filmix_id) {
      network.clear();
      network.timeout(REQUEST_TIMEOUT);
      apiGet(network, 'post/' + filmix_id, '', undefined, function (found) {
        found = normalizePostResponse(found);

        if (found && hasStreamLinks(found)) {
          postId = filmix_id;
          post = found;
          component.extraMenu = accountMenu;
          success(found);
          component.loading(false);
        } else if (found && found.id) component.empty(Lampa.Lang.translate('online_nostreams'));
        else component.doesNotAnswer();
      }, function () {
        component.doesNotAnswer();
      });
    }

    this.extendChoice = function (saved) {
      Lampa.Arrays.extend(choice, saved, true);
    };

    this.reset = function () {
      component.reset();
      choice = emptyChoice();
      refreshView();
    };

    this.filter = function (type, a, b) {
      choice[a.stype] = b.index;
      if (a.stype == 'voice') choice.voice_name = filter_items.voice[b.index];
      component.reset();
      refreshView();
    };

    this.destroy = function () {
      network.clear();
      results = null;
      catalog = null;
    };

    function success(json) {
      results = json;
      buildCatalog(json);
      refreshView(false);
    }

    function buildCatalog(data) {
      catalog = {
        type: 'empty',
        seasonKeys: [],
        voicesBySeason: {},
        episodes: {}
      };
      movies = [];

      var pl_links = data.player_links;

      if (isPlaylistMap(pl_links.playlist)) {
        catalog.type = 'series';
        catalog.seasonKeys = playlistSeasonKeys(pl_links.playlist);

        catalog.seasonKeys.forEach(function (seasonKey) {
          var voices = pl_links.playlist[seasonKey];
          var voiceNames = [];
          var voiceMap = {};

          for (var voiceName in voices) {
            voiceNames.push(voiceName);
            voiceMap[voiceName] = {};

            var episodes = episodeMap(voices[voiceName]);

            for (var episodeId in episodes) {
              var file_episod = episodes[episodeId];
              if (!file_episod || !file_episod.link) continue;

              var declared = normalizeStreamQualities(file_episod.qualities);
              if (!declared.length) continue;

              var numbers = parseEpisodeNumbers(
                streamUrl(file_episod.link, declared[0]),
                parseSeasonNumber(seasonKey),
                episodeId
              );

              if (!numbers) continue;

              voiceMap[voiceName][numbers.episode] = {
                seasonKey: seasonKey,
                voiceName: voiceName,
                season: numbers.season,
                episode: numbers.episode,
                linkTemplate: file_episod.link,
                qualities: declared
              };
            }
          }

          catalog.voicesBySeason[seasonKey] = voiceNames;
          catalog.episodes[seasonKey] = voiceMap;
        });
      } else if (pl_links.movie && pl_links.movie.length) {
        catalog.type = 'movie';

        for (var movieId in pl_links.movie) {
          var movieFile = pl_links.movie[movieId];
          if (isBlockedTranslation(movieFile.translation)) continue;

          var movieQualities = normalizeStreamQualities(parseLinkQualities(movieFile.link));
          if (!movieQualities.length) continue;

          movies.push({
            translation: movieFile.translation,
            linkTemplate: movieFile.link.replace(/_\[([\d,\s]*)\]\.mp4/i, '_%s.mp4'),
            qualities: movieQualities
          });
        }
      }
    }

    function getEpisodeEntry(element) {
      if (!element.season || !element.voice_name) return null;

      var seasonKey = currentSeasonKey();
      var voiceEpisodes = catalog &&
        catalog.episodes[seasonKey] &&
        catalog.episodes[seasonKey][element.voice_name];

      if (!voiceEpisodes || !voiceEpisodes[element.episode]) return null;

      var raw = voiceEpisodes[element.episode];
      var qualities = normalizeStreamQualities(raw.qualities);

      return {
        linkTemplate: raw.linkTemplate,
        qualities: qualities,
        max_quality: qualities.length ? qualities[0] : 0
      };
    }

    function getMovieEntry(element) {
      var movie = movies[element.translation - 1];
      if (!movie) return null;

      var qualities = normalizeStreamQualities(movie.qualities);

      return {
        linkTemplate: movie.linkTemplate,
        qualities: qualities,
        max_quality: qualities.length ? qualities[0] : 0,
        translation: movie.translation
      };
    }

    function getFile(element, playQuality) {
      var entry = element.season ? getEpisodeEntry(element) : getMovieEntry(element);

      if (!entry || !entry.linkTemplate || !entry.qualities.length) {
        return { file: '', quality: false };
      }

      if (playQuality == null || playQuality === '') {
        playQuality = element.max_quality || entry.max_quality;
      }

      return buildQualityMap(entry.linkTemplate, entry.qualities, playQuality);
    }

    function filter() {
      filter_items = { season: [], voice: [], voice_info: [] };

      if (!results) return;

      if (catalog && catalog.type === 'series') {
        var seasonPrefix = Lampa.Lang.translate('torrent_serial_season') + ' ';

        catalog.seasonKeys.forEach(function (key) {
          filter_items.season.push(seasonPrefix + seasonLabel(key));
        });

        var seasonKey = currentSeasonKey();
        var voiceNames = catalog.voicesBySeason[seasonKey] || [];

        voiceNames.forEach(function (voiceName, index) {
          filter_items.voice.push(voiceName);
          filter_items.voice_info.push({ id: index + 1 });
        });
      }

      syncChoiceVoice(choice, filter_items);
      component.filter(filter_items, choice);
    }

    function filtred() {
      var items = [];

      if (!catalog) return items;

      if (catalog.type === 'series') {
        var seasonKey = currentSeasonKey();
        var voiceName = currentVoiceName();
        var voiceEpisodes = catalog.episodes[seasonKey] && catalog.episodes[seasonKey][voiceName];

        if (!voiceEpisodes) return items;

        var episodeLabel = Lampa.Lang.translate('torrent_serial_episode');
        var voiceInfo = filter_items.voice_info[choice.voice];
        if (!voiceInfo) return items;

        Object.keys(voiceEpisodes).sort(function (a, b) {
          return parseInt(a, 10) - parseInt(b, 10);
        }).forEach(function (episodeNum) {
          var raw = voiceEpisodes[episodeNum];
          var qualities = normalizeStreamQualities(raw.qualities);
          var max_quality = qualities.length ? qualities[0] : 0;

          if (!max_quality) return;

          items.push({
            episode: parseInt(raw.episode, 10),
            season: raw.season,
            title: episodeLabel + ' ' + raw.episode,
            max_quality: max_quality,
            qualitys: qualities,
            quality: max_quality + 'p ',
            translation: voiceInfo.id,
            voice_name: voiceName,
            info: voiceName
          });
        });
      } else if (catalog.type === 'movie') {
        movies.forEach(function (movie, index) {
          var qualities = normalizeStreamQualities(movie.qualities);
          var max_quality = qualities.length ? qualities[0] : 0;
          if (!max_quality) return;

          items.push({
            title: movie.translation,
            max_quality: max_quality,
            quality: max_quality + 'p ',
            qualitys: qualities,
            translation: index + 1,
            voice_name: movie.translation
          });
        });
      }

      return items;
    }

    function toggleAccount(path, flag, onText, offText) {
      if (!getToken()) {
        Lampa.Noty.show(Lampa.Lang.translate('filmix_nodevice'));
        return;
      }

      apiGet(new Lampa.Reguest(), path + '/' + postId, '', undefined, function () {
        post[flag] = isTrue(post[flag]) ? 'False' : 'True';
        Lampa.Noty.show(Lampa.Lang.translate(isTrue(post[flag]) ? onText : offText));
      }, function () {
        Lampa.Noty.show(Lampa.Lang.translate('fxapi_sync_fail'));
      });
    }

    // Extra context-menu entries, only meaningful for a paired account.
    function accountMenu() {
      if (!getToken() || !post) return [];

      return [{
        title: Lampa.Lang.translate(isTrue(post.favorited) ? 'fxapi_fav_remove' : 'fxapi_fav_add'),
        onSelect: function () {
          toggleAccount('toggle_fav', 'favorited', 'fxapi_fav_added', 'fxapi_fav_removed');
        }
      }, {
        title: Lampa.Lang.translate(isTrue(post.watch_later) ? 'fxapi_wl_remove' : 'fxapi_wl_add'),
        onSelect: function () {
          toggleAccount('toggle_wl', 'watch_later', 'fxapi_wl_added', 'fxapi_wl_removed');
        }
      }];
    }

    // Report progress to the Filmix account (add_watched), at most once per 30s per element.
    function syncProgress(element) {
      var timeline = element.timeline;

      if (!timeline || timeline.fxapi || !getToken()) return;
      timeline.fxapi = true;

      var prev = timeline.handler;

      timeline.handler = function (percent, time, duration) {
        if (prev) prev(percent, time, duration);

        var now = Date.now();

        if (!(time > 0) || now - (element.push_at || 0) < 30000) return;
        element.push_at = now;

        apiPost(new Lampa.Reguest(), 'add_watched', {
          id: postId,
          translation: element.voice_name || '',
          season: element.season || '',
          episode: element.episode || '',
          time: Math.round(time),
          quality: element.max_quality || '',
          add_watched: 'true'
        });
      };
    }

    function toPlayElement(element) {
      syncProgress(element);
      var extra = getFile(element);

      return {
        title: element.title,
        url: extra.file,
        quality: extra.quality,
        timeline: element.timeline,
        callback: element.mark
      };
    }

    function append(items) {
      if (!items.length) {
        component.doesNotAnswer();
        return;
      }

      component.reset();
      component.draw(items, {
        similars: wait_similars,
        onEnter: function onEnter(item) {
          var extra = getFile(item);

          if (!extra.file) {
            Lampa.Noty.show(Lampa.Lang.translate('online_nolink'));
            return;
          }

          var playlist;
          if (item.season) {
            var currentIndex = -1;
            for (var episodeIndex = 0; episodeIndex < items.length; episodeIndex++) {
              if (items[episodeIndex] === item) {
                currentIndex = episodeIndex;
                break;
              }
            }
            if (currentIndex < 0) currentIndex = 0;
            playlist = items.slice(currentIndex).map(toPlayElement);
          } else {
            playlist = [toPlayElement(item)];
          }
          var first = playlist[0];

          if (playlist.length > 1) first.playlist = playlist;
          Lampa.Player.play(first);
          Lampa.Player.playlist(playlist);
          item.mark();
        },
        onContextMenu: function onContextMenu(item, html, data, call) {
          call(getFile(item));
        }
      });
    }
  }

  /* ---------------------------------------------------------------------
   * Z01 FREE PROVIDER ADAPTER
   * Adapts the public HTML response format into the same draw/play contract
   * used by Filmix. No premium headers or VIP resolution is included.
   * --------------------------------------------------------------------- */
  function z01FreeSource(component, _object, provider) {
    var network = new Lampa.Reguest();
    var object = _object;
    var choice = emptyChoice();
    var seasonOptions = [];
    var voiceOptions = [];
    var seasonPinned = false;
    var voicePinned = false;
    var currentItems = [];
    var currentRequest = '';
    var requestGeneration = 0;
    var requestTimer = null;
    var destroyed = false;
    var sourceName = provider && provider.name || 'Z01';

    function absolute(url, base) {
      return z01ResolveUrl(url, base || currentRequest || (provider && provider.url));
    }

    function parseData(node) {
      var raw = $(node).attr('data-json') || '{}';
      var data = {};
      try { data = JSON.parse(raw); } catch (e) { data = {}; }
      var season = $(node).attr('s');
      var episode = $(node).attr('e');
      if (season && data.season == null) data.season = parseInt(season, 10);
      if (episode && data.episode == null) data.episode = parseInt(episode, 10);
      var label = $.trim($(node).text() || '');
      if (label) data.text = label;
      if (!object.movie.name && label) {
        if (/\d+p/i.test(label)) {
          if (!data.quality) data.quality = {};
          if (!data.quality[label] && data.url) data.quality[label] = data.url;
          data.text = object.movie.title || object.movie.original_title || label;
        } else if (label === 'По умолчанию') {
          data.text = object.movie.title || object.movie.original_title || label;
        }
      }
      data.active = $(node).hasClass('active');
      if (data.url) data.url = absolute(data.url, currentRequest);
      if (data.stream) data.stream = absolute(data.stream, currentRequest);
      return data;
    }

    function parseQualityMap(item) {
      var map = item.z01QualityMap || item.quality;
      if (!map || typeof map !== 'object') return {};
      return map;
    }

    function highestQuality(map) {
      var values = [];
      Object.keys(map || {}).forEach(function (key) {
        var q = parseInt(String(key).replace(/[^0-9]/g, ''), 10);
        if (!isNaN(q)) values.push(q);
      });
      return values.length ? Math.max.apply(null, values) : 0;
    }

    function selectedQualityUrl(item) {
      var map = parseQualityMap(item);
      var keys = Object.keys(map);
      if (!keys.length) return item.stream || item.url || '';
      var wanted = parseInt(Lampa.Storage.field('video_quality_default'), 10);
      var chosen = '';
      keys.forEach(function (key) {
        var q = parseInt(String(key).replace(/[^0-9]/g, ''), 10);
        if (q === wanted) chosen = key;
      });
      if (!chosen) {
        keys.sort(function (a, b) {
          return parseInt(String(b).replace(/[^0-9]/g, ''), 10) - parseInt(String(a).replace(/[^0-9]/g, ''), 10);
        });
        chosen = keys[0];
      }
      return absolute(map[chosen], currentRequest) || item.url || '';
    }

    function mergeZ01Headers(itemHeaders, responseHeaders) {
      var headers = z01FreeHeaders();
      [itemHeaders, responseHeaders].forEach(function (source) {
        Object.keys(source || {}).forEach(function (key) {
          headers[key] = source[key];
        });
      });
      return headers;
    }

    function requestJson(url, done, failed, retried) {
      var mirrors = z01MirrorUrls(url);

      function attempt(index, rchRetried) {
        var target = mirrors[index] || url;
        var net = new Lampa.Reguest();
        net.timeout(10000);
        net.native(z01AccountUrl(target), function (response) {
          var decoded = z01DecodeResponse(response);
          if (decoded && typeof decoded === 'object' && decoded.rch) {
            if (rchRetried) {
              if (failed) failed('RCH повторно не разрешил ссылку');
              return;
            }
            z01EnsureRch(decoded, function () {
              attempt(index, true);
            }, failed);
            return;
          }

          if (typeof decoded === 'string') {
            var body = decoded.replace(/^\uFEFF/, '').trim();
            if (/^#EXTM3U(?:\r?\n|$)/i.test(body)) {
              done({
                url: target,
                __z01_request_url: target,
                headers: mergeZ01Headers(),
                direct_manifest: true
              });
              return;
            }
            try { decoded = JSON.parse(body); } catch (e) {
              decoded = { raw_text: body };
            }
          }
          if (decoded && typeof decoded === 'object') decoded.__z01_request_url = target;
          done(decoded || {});
        }, function (error, response) {
          if (index + 1 < mirrors.length && z01ShouldRetryMirror(error, response)) {
            attempt(index + 1, rchRetried);
          } else if (failed) failed(error);
        }, false, { dataType: 'text', headers: z01FreeHeaders() });
      }

      attempt(0, !!retried);
    }

    function resolveFile(item, done, retried) {
      if (item.method === 'play') {
        var playUrl = selectedQualityUrl(item);
        done(playUrl ? {
          url: playUrl,
          headers: mergeZ01Headers(item.headers),
          quality: parseQualityMap(item),
          subtitles: item.subtitles,
          segments: item.segments,
          hls_manifest_timeout: item.hls_manifest_timeout,
          subtitles_call: item.subtitles_call
        } : false);
        return;
      }
      if (item.method === 'call' && item.stream && (Lampa.Storage.field('player') !== 'inner' || Lampa.Platform.is('apple'))) {
        done({ url: absolute(item.stream, currentRequest), headers: mergeZ01Headers(item.headers), quality: parseQualityMap(item) });
        return;
      }
      if (!item.url) {
        done(false);
        return;
      }
      requestJson(item.url, function (json) {
        var resolvedUrl = json && (json.url || json.stream || json.hlsUrl);
        var sources = json && json.sources;
        var resolvedQuality = json && json.quality;

        // CdnVideoHub-style responses expose named quality URLs instead of `url`.
        if (!resolvedUrl && sources && typeof sources === 'object') {
          var wanted = parseInt(Lampa.Storage.field('video_quality_default'), 10) || 1080;
          var cvh = [
            { key: 'mpegFullHdUrl', quality: 1080 },
            { key: 'mpegHighUrl', quality: 720 },
            { key: 'mpegMediumUrl', quality: 480 },
            { key: 'mpegLowUrl', quality: 360 },
            { key: 'mpegLowestUrl', quality: 240 },
            { key: 'mpegTinyUrl', quality: 144 }
          ];
          var preferred = cvh.filter(function (entry) { return entry.quality <= wanted && sources[entry.key]; })[0];
          var fallback = cvh.filter(function (entry) { return !!sources[entry.key]; })[0];
          var selected = preferred || fallback;
          resolvedUrl = (selected && sources[selected.key]) || sources.hlsUrl || sources.dashUrl || '';
          if (selected) resolvedQuality = resolvedQuality || { [selected.quality + 'p']: resolvedUrl };
          else if (sources.hlsUrl) resolvedQuality = resolvedQuality || { 'HLS': sources.hlsUrl };
        }

        // If the resolver returned a raw manifest, requestJson has mapped its URL
        // back to the original endpoint and flagged it as a direct HLS stream.
        if (!resolvedUrl && json && json.direct_manifest) resolvedUrl = json.url;

        if (resolvedUrl) {
          done({
            url: absolute(resolvedUrl, (json && json.__z01_request_url) || item.url),
            headers: mergeZ01Headers(item.headers, json.headers),
            quality: resolvedQuality || parseQualityMap(item),
            subtitles: json.subtitles || item.subtitles,
            segments: json.segments || item.segments,
            hls_manifest_timeout: json.hls_manifest_timeout || item.hls_manifest_timeout,
            subtitles_call: json.subtitles_call || item.subtitles_call,
            vast: json.vast
          });
        } else done(false);
      }, function (error) { done(false, error); }, retried);
    }

    function playItem(item, resolved, allItems) {
      var playlist = [];
      var first = null;
      function makeEntry(entry, resolvedEntry) {
        var quality = resolvedEntry && resolvedEntry.quality ? resolvedEntry.quality : parseQualityMap(entry);
        var url = resolvedEntry && resolvedEntry.url ? resolvedEntry.url : selectedQualityUrl(entry);
        var play = {
          title: entry.title || entry.text || 'Видео',
          url: url,
          quality: quality,
          headers: mergeZ01Headers(entry.headers, resolvedEntry && resolvedEntry.headers),
          subtitles: resolvedEntry && resolvedEntry.subtitles ? resolvedEntry.subtitles : entry.subtitles,
          segments: resolvedEntry && resolvedEntry.segments ? resolvedEntry.segments : entry.segments,
          hls_manifest_timeout: resolvedEntry && resolvedEntry.hls_manifest_timeout,
          timeline: entry.timeline,
          callback: entry.mark,
          season: entry.season,
          episode: entry.episode,
          voice_name: entry.voice_name,
          thumbnail: entry.thumbnail,
          isonline: true
        };
        if (resolvedEntry && resolvedEntry.subtitles_call) play.subtitles_call = resolvedEntry.subtitles_call;
        if (resolvedEntry && resolvedEntry.vast && resolvedEntry.vast.url) {
          play.vast_url = resolvedEntry.vast.url;
          play.vast_msg = resolvedEntry.vast.msg;
        }
        return play;
      }

      allItems.forEach(function (entry) {
        if (entry === item) {
          first = makeEntry(entry, resolved);
          playlist.push(first);
        } else if (entry.method === 'call') {
          var cell = makeEntry(entry, entry.stream ? { url: absolute(entry.stream, currentRequest) } : false);
          if (!cell.url) {
            cell.url = function (next) {
              resolveFile(entry, function (file) {
                if (file && file.url) {
                  var replacement = makeEntry(entry, file);
                  Object.keys(replacement).forEach(function (key) { cell[key] = replacement[key]; });
                  if (entry.mark) entry.mark();
                } else cell.url = '';
                next();
              });
            };
          }
          playlist.push(cell);
        } else playlist.push(makeEntry(entry, false));
      });

      if (!first) first = makeEntry(item, resolved);
      if (!first.url) first.url = resolved.url;
      if (playlist.length > 1) first.playlist = playlist;
      if (!first.url) {
        Lampa.Noty.show('Z01: не удалось получить ссылку на видео');
        return;
      }
      Lampa.Player.play(first);
      if (Lampa.Player.playlist) Lampa.Player.playlist(playlist);
      if (resolved.subtitles_call) {
        var subNet = new Lampa.Reguest();
        subNet.silent(z01AccountUrl(resolved.subtitles_call), function (subs) { Lampa.Player.subtitles(subs); }, function () {}, false, { dataType: 'json', headers: z01FreeHeaders() });
      }
      if (item.mark) item.mark();
      Lampa.Storage.set('active_balanser', provider.key);
    }

    function makePlayable(raw, index) {
      var map = raw.quality && typeof raw.quality === 'object' ? raw.quality : {};
      var quality = highestQuality(map);
      var method = raw.method || (raw.stream ? 'play' : 'call');
      return {
        title: raw.text || raw.title || ('Серия ' + (raw.episode || index + 1)),
        text: raw.text || raw.title || '',
        url: absolute(raw.url || '', currentRequest),
        stream: absolute(raw.stream || '', currentRequest),
        method: method,
        season: raw.season ? parseInt(raw.season, 10) : undefined,
        episode: raw.episode ? parseInt(raw.episode, 10) : undefined,
        voice_name: choice.voice_name || (voiceOptions[choice.voice] && voiceOptions[choice.voice].text) || sourceName,
        quality: quality ? quality + 'p' : '',
        max_quality: quality,
        qualitys: map,
        z01QualityMap: map,
        headers: raw.headers || {},
        subtitles: raw.subtitles,
        segments: raw.segments,
        thumbnail: raw.thumbnail || raw.img,
        info: raw.info || choice.voice_name || sourceName,
        raw: raw
      };
    }

    function readHtml(html, requestUrl) {
      var root = $('<div></div>').html(String(html || ''));
      var rawItems = [];
      var rawButtons = [];
      root.find('.videos__item').each(function () { rawItems.push(parseData(this)); });
      root.find('.videos__button').each(function () { rawButtons.push(parseData(this)); });

      function isSeason(text) {
        return /(?:сезон|season|сез\.?\s*\d)/i.test(String(text || ''));
      }
      var seasons = rawButtons.filter(function (button) { return isSeason(button.text); });
      var voices = rawButtons.filter(function (button) { return !isSeason(button.text); });

      if (seasons.length > 1) {
        seasonOptions = seasons.map(function (entry) { return { text: entry.text, url: entry.url, active: entry.active }; });
        if (choice.season >= seasonOptions.length) choice.season = 0;
        var activeSeason = -1;
        for (var si = 0; si < seasons.length; si++) if (seasons[si].active) { activeSeason = si; break; }
        if (activeSeason >= 0) {
          choice.season = activeSeason;
          seasonPinned = true;
        } else if (!seasonPinned) {
          seasonPinned = true;
          if (seasonOptions[choice.season] && seasonOptions[choice.season].url) {
            component.filter({ season: seasonOptions.map(function (s) { return s.text; }), voice: [] }, choice);
            component.saveChoice(choice, provider.key);
            return request(seasonOptions[choice.season].url);
          }
        }
        component.filter({ season: seasonOptions.map(function (s) { return s.text; }), voice: [] }, choice);
      }

      if (voices.length) {
        voiceOptions = voices.map(function (entry) { return { text: entry.text, url: entry.url, active: entry.active }; });
        var wantedVoice = -1;
        if (choice.voice_name) {
          for (var vi = 0; vi < voiceOptions.length; vi++) if (voiceOptions[vi].text === choice.voice_name) { wantedVoice = vi; break; }
        }
        var activeVoice = -1;
        for (var ai = 0; ai < voices.length; ai++) if (voices[ai].active) { activeVoice = ai; break; }
        if (activeVoice >= 0) {
          wantedVoice = activeVoice;
          voicePinned = true;
        } else if (wantedVoice < 0) wantedVoice = Math.max(0, Math.min(choice.voice || 0, voiceOptions.length - 1));
        choice.voice = wantedVoice;
        choice.voice_name = voiceOptions[wantedVoice] ? voiceOptions[wantedVoice].text : '';
        component.filter({
          season: seasonOptions.map(function (s) { return s.text; }),
          voice: voiceOptions.map(function (v) { return v.text; })
        }, choice);
        if (!voicePinned && voiceOptions[wantedVoice] && voiceOptions[wantedVoice].url) {
          voicePinned = true;
          component.saveChoice(choice, provider.key);
          return request(voiceOptions[wantedVoice].url);
        }
      } else {
        voiceOptions = [];
        choice.voice = 0;
        choice.voice_name = '';
        component.filter({ season: seasonOptions.map(function (s) { return s.text; }), voice: [] }, choice);
      }

      var similars = rawItems.filter(function (entry) { return entry.similar; }).map(function (entry) {
        entry.title = entry.text || entry.title || 'Похожий вариант';
        entry.poster = entry.img || entry.poster || '';
        entry.year = entry.year || entry.start_date || '';
        entry.url = absolute(entry.url, currentRequest);
        return entry;
      });
      var links = rawItems.filter(function (entry) { return entry.method === 'link' && !entry.similar; });
      var videos = rawItems.filter(function (entry) { return entry.method === 'play' || entry.method === 'call'; });

      if (videos.length) {
        currentItems = videos.map(makePlayable);
        component.draw(currentItems, {
          onEnter: function (item) {
            resolveFile(item, function (resolved) {
              if (resolved && resolved.url) playItem(item, resolved, currentItems);
              else Lampa.Noty.show('Z01: не удалось разрешить ссылку этого источника. Проверьте доступность его CDN.');
            });
          },
          onContextMenu: function (item, html, data, call) {
            resolveFile(item, function (resolved) {
              if (resolved && resolved.url) call({ file: resolved.url, quality: resolved.quality || parseQualityMap(item) });
              else Lampa.Noty.show('Z01: ссылка недоступна');
            });
          }
        });
        // Unlike the Filmix adapter, the Z01 adapter used to leave the Activity
        // loader visible after a successful response. Hide it once the grid is
        // scheduled for rendering (the same contract used by Filmix success()).
        component.loading(false);
        return;
      }

      if (similars.length) {
        component.similars(similars);
        component.loading(false);
        return;
      }

      if (links.length === 1 && links[0].url) {
        return request(links[0].url);
      }
      if (links.length > 1) {
        seasonOptions = links.map(function (entry) { return { text: entry.text || entry.title || 'Вариант', url: absolute(entry.url, currentRequest), active: !!entry.active }; });
        if (choice.season >= seasonOptions.length) choice.season = 0;
        component.filter({ season: seasonOptions.map(function (entry) { return entry.text; }), voice: [] }, choice);
        var linkIndex = -1;
        for (var li = 0; li < seasonOptions.length; li++) {
          if (seasonOptions[li].active) { linkIndex = li; break; }
        }
        if (linkIndex < 0) linkIndex = choice.season;
        choice.season = linkIndex;
        if (seasonOptions[linkIndex] && seasonOptions[linkIndex].url) return request(seasonOptions[linkIndex].url);
      }
      component.empty();
    }

    function request(url) {
      if (destroyed) return;
      var initialUrl = absolute(url, provider.url);
      var mirrors = z01MirrorUrls(initialUrl);
      var gen = ++requestGeneration;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;
      network.clear();
      // Each mirror gets its own bounded network timeout. The overall timer keeps
      // the Activity recoverable if a transport never invokes either callback.
      requestTimer = setTimeout(function () {
        if (destroyed || gen !== requestGeneration) return;
        requestTimer = null;
        network.clear();
        Lampa.Noty.show('Z01: источник не ответил на доступных зеркалах');
        component.doesNotAnswer();
      }, 43000);

      function attempt(mirrorIndex) {
        if (destroyed || gen !== requestGeneration) return;
        var target = mirrors[mirrorIndex] || initialUrl;
        currentRequest = target;
        network.clear();
        network.timeout(10000);
        network.native(z01AccountUrl(target), function (response) {
          if (destroyed || gen !== requestGeneration) return;
          var decoded = z01DecodeResponse(response);
          if (decoded && typeof decoded === 'object' && decoded.rch) {
            if (requestTimer) clearTimeout(requestTimer);
            requestTimer = null;
            z01EnsureRch(decoded, function () { request(target); }, function (error) {
              if (destroyed || gen !== requestGeneration) return;
              Lampa.Noty.show(error || 'Z01: RCH недоступен');
              component.doesNotAnswer();
            });
            return;
          }
          if (requestTimer) clearTimeout(requestTimer);
          requestTimer = null;
          if (decoded && typeof decoded === 'object') {
            if (typeof decoded.html === 'string') decoded = decoded.html;
            else if (typeof decoded.content === 'string') decoded = decoded.content;
            else if (typeof decoded.data === 'string') decoded = decoded.data;
            else decoded = '';
          }
          readHtml(decoded, target);
        }, function (error, response) {
          if (destroyed || gen !== requestGeneration) return;
          if (mirrorIndex + 1 < mirrors.length && z01ShouldRetryMirror(error, response)) {
            attempt(mirrorIndex + 1);
            return;
          }
          if (requestTimer) clearTimeout(requestTimer);
          requestTimer = null;
          component.doesNotAnswer();
        }, false, { dataType: 'text', headers: z01FreeHeaders() });
      }

      attempt(0);
    }

    this.searchByTitle = function (_newObject, query) {
      object = _newObject;
      choice = component.getChoice(provider.key);
      if (!choice) choice = emptyChoice();
      var url = z01MovieParams(provider.url, object.movie, query, !!object.clarification, false);
      component.loading(true);
      request(url);
    };

    this.search = function (_newObject, similars) {
      if (similars && similars[0] && similars[0].url) request(similars[0].url);
    };

    this.extendChoice = function (saved) {
      if (saved) Lampa.Arrays.extend(choice, saved, true);
    };

    this.filter = function (type, a, b) {
      var kind = a && a.stype;
      if (kind === 'season') {
        seasonPinned = true;
        choice.season = b.index;
        component.saveChoice(choice, provider.key);
        if (seasonOptions[b.index] && seasonOptions[b.index].url) request(seasonOptions[b.index].url);
      } else if (kind === 'voice') {
        voicePinned = true;
        choice.voice = b.index;
        choice.voice_name = voiceOptions[b.index] ? voiceOptions[b.index].text : '';
        component.saveChoice(choice, provider.key);
        if (voiceOptions[b.index] && voiceOptions[b.index].url) request(voiceOptions[b.index].url);
      }
    };

    this.reset = function () {
      choice = emptyChoice();
      seasonOptions = [];
      voiceOptions = [];
      seasonPinned = false;
      voicePinned = false;
      currentItems = [];
      requestGeneration++;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;
      network.clear();
    };

    this.destroy = function () {
      destroyed = true;
      requestGeneration++;
      if (requestTimer) clearTimeout(requestTimer);
      requestTimer = null;
      network.clear();
      currentItems = [];
    };
  }

  // Shared setup extracted so the pattern is consistent across all three online plugins.
  // Explorer expects: object.movie, object.source (optional), object.params (optional).
  // Filter expects: object.search, object.movie, object.search_one, object.search_two — all
  // provided by the Activity.push() call that launches this component.
  function createOnlineComponents(object) {
    return {
      network: new Lampa.Reguest(),
      scroll: new Lampa.Scroll({ mask: true, over: true }),
      files: new Lampa.Explorer(object),
      filter: new Lampa.Filter(object)
    };
  }

  function component(object) {
    var _c = createOnlineComponents(object);
    var network = _c.network;
    var scroll = _c.scroll;
    var files = _c.files;
    var filter = _c.filter;
    var activeZ01Source = null;
    var z01AvailableSources = [];
    var sourceSelectHandler = function () {};
    var last;
    var extended;
    var selected_id;
    var source;
    var balanser = 'fxapi';
    var initialized;
    var balanser_timer;
    var images = [];
    var modernFilterItems = { season: [], voice: [] };
    var modernChoice = { season: 0, voice: 0 };
    var modernOpen = '';
    var modernFrame = null;
    var filter_translate = {
      season: Lampa.Lang.translate('torrent_serial_season'),
      voice: Lampa.Lang.translate('torrent_parser_voice'),
      source: Lampa.Lang.translate('settings_rest_source')
    };

    this.initialize = function () {
      var _this = this;

      source = this.createSource();
      sourceSelectHandler = function (provider) {
        if (!provider) return;
        var nextKey = provider.key || 'fxapi';
        if (nextKey === balanser) {
          modernOpen = '';
          if (modernFrame) modernFrame.options.hide().empty();
          return;
        }
        if (source && source.destroy) source.destroy();
        activeZ01Source = nextKey === 'fxapi' ? null : provider;
        selected_id = null;
        balanser = nextKey;
        modernOpen = '';
        _this.reset();
        source = _this.createSource();
        _this.extendChoice();
        _this.search();
      };

      filter.onSearch = function (value) {
        Lampa.Activity.replace({
          search: value,
          clarification: true
        });
      };

      filter.onBack = function () {
        _this.start();
      };

      filter.render().find('.selector').on('hover:enter', function () {
        clearInterval(balanser_timer);
      });

      filter.onSelect = function (type, a, b) {
        if (type == 'filter') {
          if (a.reset) {
            if (extended) source.reset();
            else _this.start();
          } else {
            source.filter(type, a, b);
          }
        } else if (type == 'sort') {
          Lampa.Select.close();
        }
      };

      if (filter.addButtonBack) filter.addButtonBack();
      filter.render().find('.filter--sort').remove();
      // Keep the Explorer header as a hidden layout anchor. Z01 uses it to
      // calculate the Scroll viewport height; removing it breaks auto-scroll
      // on long episode grids even when hover:focus handlers call scroll.update.
      scroll.body().addClass('torrent-list');
      files.appendFiles(scroll.render());
      files.appendHead(filter.render());
      scroll.minus(files.render().find('.explorer__files-head'));
      files.render().find('.explorer__files-head').addClass('lo-hidden-head').css('display', 'none');
      scroll.minus(files.render().find('.explorer__files-head'));
      this.search();
    };

    this.createSource = function () {
      if (balanser === 'fxapi' || !activeZ01Source) return new fxapi(this, object);
      return new z01FreeSource(this, object, activeZ01Source);
    };

    /**
     * Подготовка
     */


    this.create = function () {
      return this.render();
    };
    /**
     * Начать поиск
     */


    this.search = function () {
      this.activity.loader(true);
      this.find();
    };

    this.find = function () {
      if (source.searchByTitle) {
        this.extendChoice();
        source.searchByTitle(object, object.search || object.movie.original_title || object.movie.original_name || object.movie.title || object.movie.name);
      }
    };

    this.getChoice = function (for_balanser) {
      var data = Lampa.Storage.cache('online_choice_' + (for_balanser || balanser), 3000, {});
      var save = data[selected_id || object.movie.id] || {};
      Lampa.Arrays.extend(save, {
        season: 0,
        voice: 0,
        voice_name: '',
        voice_id: 0,
        episodes_view: {},
        movie_view: ''
      });
      return save;
    };

    this.extendChoice = function () {
      extended = true;
      source.extendChoice(this.getChoice());
    };

    this.saveChoice = function (choice, for_balanser) {
      var data = Lampa.Storage.cache('online_choice_' + (for_balanser || balanser), 3000, {});
      data[selected_id || object.movie.id] = choice;
      Lampa.Storage.set('online_choice_' + (for_balanser || balanser), data);
    };
    /**
     * Есть похожие карточки
     * @param {Object} json
     */


    this.similars = function (json) {
      var _this3 = this;

      json.forEach(function (elem) {
        var info = [];
        var year = ((elem.start_date || elem.year || '') + '').slice(0, 4);
        if (elem.rating && elem.rating !== 'null' && elem.filmId) info.push(Lampa.Template.get('online_prestige_rate', {
          rate: elem.rating
        }, true));
        if (year) info.push(year);

        if (elem.countries && elem.countries.length) {
          info.push((elem.filmId ? elem.countries.map(function (c) {
            return c.country;
          }) : elem.countries).join(', '));
        }

        if (elem.categories && elem.categories.length) {
          info.push(elem.categories.slice(0, 4).join(', '));
        }

        var name = elem.title || elem.ru_title || elem.en_title || elem.nameRu || elem.nameEn;
        var orig = elem.orig_title || elem.nameEn || '';
        elem.title = name + (orig && orig !== name ? ' / ' + orig : '');
        elem.time = elem.filmLength || '';
        elem.info = info.join('<span class="online-prestige-split">●</span>');
        var item = Lampa.Template.get('online_prestige_folder', elem);
        item.on('hover:enter', function () {
          _this3.activity.loader(true);

          _this3.reset();

          object.search_date = year;
          selected_id = elem.id;

          _this3.extendChoice();

          if (source.search) {
            source.search(object, [elem]);
          } else {
            _this3.doesNotAnswer();
          }
        }).on('hover:focus', function (e) {
          last = e.target;
          scroll.update($(e.target), true);
        });
        scroll.append(item);
      });
    };

    this.clearImages = function () {
      images.forEach(function (img) {
        img.onerror = function () { };
        img.onload = function () { };
        img.src = '';
      });
      images = [];
    };
    /**
     * Очистить список файлов
     */


    this.reset = function () {
      last = false;
      clearInterval(balanser_timer);
      network.clear();
      this.clearImages();
      scroll.render().find('.empty').remove();
      scroll.clear();
    };
    /**
     * Загрузка
     */


    this.loading = function (status) {
      if (status) this.activity.loader(true);
      else {
        this.activity.loader(false);
        this.activity.toggle();
      }
    };
    /**
     * Построить фильтр
     */


    this.filter = function (filter_items, choice) {
      var _this4 = this;

      modernFilterItems = filter_items || { season: [], voice: [] };
      modernChoice = choice || modernChoice;
      var select = [];

      var add = function add(type, title) {
        var need = _this4.getChoice();

        var items = filter_items[type];
        var subitems = [];
        var value = need[type];
        items.forEach(function (name, i) {
          subitems.push({
            title: name,
            selected: value == i,
            index: i
          });
        });
        select.push({
          title: title,
          subtitle: items[value],
          items: subitems,
          stype: type
        });
      };

      select.push({
        title: Lampa.Lang.translate('torrent_parser_reset'),
        reset: true
      });
      this.saveChoice(choice);
      if (filter_items.voice && filter_items.voice.length) add('voice', Lampa.Lang.translate('torrent_parser_voice'));
      if (filter_items.season && filter_items.season.length) add('season', Lampa.Lang.translate('torrent_serial_season'));
      filter.set('filter', select);
      this.selected(filter_items);
    };
    /**
     * Закрыть фильтр
     */


    this.closeFilter = function () {
      if ($('body').hasClass('selectbox--open')) Lampa.Select.close();
    };
    /**
     * Показать что выбрано в фильтре
     */


    this.selected = function (filter_items) {
      var need = this.getChoice(),
        select = [];

      for (var i in need) {
        if (filter_items[i] && filter_items[i].length) {
          if (i == 'voice') {
            select.push(filter_translate[i] + ': ' + filter_items[i][need[i]]);
          } else if (i !== 'source') {
            if (filter_items.season.length >= 1) {
              select.push(filter_translate.season + ': ' + filter_items[i][need[i]]);
            }
          }
        }
      }

      filter.chosen('filter', select);
      filter.chosen('sort', [balanser]);
    };

    this.getEpisodes = function (season, call) {
      var episodes = [];

      if (typeof object.movie.id == 'number' && object.movie.name) {
        var tmdburl = 'tv/' + object.movie.id + '/season/' + season + '?api_key=' + Lampa.TMDB.key() + '&language=' + Lampa.Storage.get('language', 'ru');
        var baseurl = Lampa.TMDB.api(tmdburl);
        network.timeout(1000 * 10);
        network["native"](baseurl, function (data) {
          episodes = data.episodes || [];
          call(episodes);
        }, function (a, c) {
          call(episodes);
        });
      } else call(episodes);
    };
    /**
     * Добавить элементы в список
     */


    this.append = function (item) {
      item.on('hover:focus', function (e) {
        last = e.target;
        scroll.update($(e.target), true);
      });
      scroll.append(item);
    };

    this.watched = function (set) {
      var file_id = Lampa.Utils.hash(object.movie.number_of_seasons ? object.movie.original_name : object.movie.original_title);
      var watched = Lampa.Storage.cache('online_watched_last', 5000, {});

      if (set) {
        if (!watched[file_id]) watched[file_id] = {};
        Lampa.Arrays.extend(watched[file_id], set, true);
        Lampa.Storage.set('online_watched_last', watched);
      } else {
        return watched[file_id];
      }
    };

    /**
     * Отрисовка файлов
     */


    this.draw = function (items) {
      var _this5 = this;

      var params = arguments.length > 1 && arguments[1] !== undefined ? arguments[1] : {};
      if (!items.length) return this.empty();
      this.getEpisodes(items[0].season, function (episodes) {
        var viewed = Lampa.Storage.cache('online_view', 5000, []);
        var serial = object.movie.name ? true : false;

        var choice = _this5.getChoice();

        var fully = window.innerWidth > 480;
        var scroll_to_element = false;
        var scroll_to_mark = false;
        items.forEach(function (element, index) {
          var episode = serial && episodes.length && !params.similars ? episodes.find(function (e) {
            return e.episode_number == element.episode;
          }) : false;
          var episode_num = element.episode || index + 1;
          var episode_last = choice.episodes_view[element.season];
          Lampa.Arrays.extend(element, {
            info: '',
            quality: element.max_quality ? element.max_quality + 'p' : '',
            time: Lampa.Utils.secondsToTime((episode ? episode.runtime : object.movie.runtime) * 60, true)
          });
          var hash_timeline = Lampa.Utils.hash(element.season ? [element.season, element.episode, object.movie.original_title].join('') : object.movie.original_title);
          var hash_behold = Lampa.Utils.hash(element.season ? [element.season, element.episode, object.movie.original_title, element.voice_name].join('') : object.movie.original_title + element.voice_name);
          var data = {
            hash_timeline: hash_timeline,
            hash_behold: hash_behold
          };
          var info = [];

          if (element.season) {
            element.translate_episode_end = _this5.getLastEpisode(items);
            element.translate_voice = element.voice_name;
          }

          element.timeline = Lampa.Timeline.view(hash_timeline);

          if (episode) {
            element.title = episode.name;
            if (element.info.length < 30 && episode.vote_average) info.push(Lampa.Template.get('online_prestige_rate', {
              rate: parseFloat(episode.vote_average + '').toFixed(1)
            }, true));
            if (episode.air_date && fully) info.push(Lampa.Utils.parseTime(episode.air_date).full);
          } else if (object.movie.release_date && fully) {
            info.push(Lampa.Utils.parseTime(object.movie.release_date).full);
          }

          if (!serial && object.movie.tagline && element.info.length < 30) info.push(object.movie.tagline);
          if (element.info) info.push(element.info);
          if (info.length) element.info = info.map(function (i) {
            return '<span>' + i + '</span>';
          }).join('<span class="online-prestige-split">●</span>');
          var html = Lampa.Template.get('online_prestige_full', element);
          var loader = html.find('.online-prestige__loader');
          var image = html.find('.online-prestige__img');

          if (!serial) {
            if (choice.movie_view == hash_behold) scroll_to_element = html;
          } else if (typeof episode_last !== 'undefined' && episode_last == episode_num) {
            scroll_to_element = html;
          }

          if (serial && !episode) {
            image.append('<div class="online-prestige__episode-number">' + ('0' + (element.episode || index + 1)).slice(-2) + '</div>');
            loader.remove();
          } else {
            var img = html.find('img')[0];

            img.onerror = function () {
              img.src = './img/img_broken.svg';
            };

            img.onload = function () {
              image.addClass('online-prestige__img--loaded');
              loader.remove();
              if (serial) image.append('<div class="online-prestige__episode-number">' + ('0' + (element.episode || index + 1)).slice(-2) + '</div>');
            };

            img.src = Lampa.TMDB.image('t/p/w300' + (episode ? episode.still_path : object.movie.backdrop_path));
            images.push(img);
          }

          html.find('.online-prestige__timeline').append(Lampa.Timeline.render(element.timeline));

          if (viewed.indexOf(hash_behold) !== -1) {
            scroll_to_mark = html;
            html.find('.online-prestige__img').append('<div class="online-prestige__viewed">' + Lampa.Template.get('icon_viewed', {}, true) + '</div>');
          }

          element.mark = function () {
            viewed = Lampa.Storage.cache('online_view', 5000, []);

            if (viewed.indexOf(hash_behold) == -1) {
              viewed.push(hash_behold);
              Lampa.Storage.set('online_view', viewed);

              if (html.find('.online-prestige__viewed').length == 0) {
                html.find('.online-prestige__img').append('<div class="online-prestige__viewed">' + Lampa.Template.get('icon_viewed', {}, true) + '</div>');
              }
            }

            choice = _this5.getChoice();

            if (!serial) {
              choice.movie_view = hash_behold;
            } else {
              choice.episodes_view[element.season] = episode_num;
            }

            _this5.saveChoice(choice);

            _this5.watched({
              balanser: balanser,
              balanser_name: Lampa.Utils.capitalizeFirstLetter(balanser),
              voice_id: choice.voice_id,
              voice_name: choice.voice_name || element.voice_name,
              episode: element.episode,
              season: element.season
            });
          };

          element.unmark = function () {
            viewed = Lampa.Storage.cache('online_view', 5000, []);

            if (viewed.indexOf(hash_behold) !== -1) {
              Lampa.Arrays.remove(viewed, hash_behold);
              Lampa.Storage.set('online_view', viewed);
              if (Lampa.Manifest.app_digital >= 177) Lampa.Storage.remove('online_view', hash_behold);
              html.find('.online-prestige__viewed').remove();
            }
          };

          element.timeclear = function () {
            element.timeline.percent = 0;
            element.timeline.time = 0;
            element.timeline.duration = 0;
            Lampa.Timeline.update(element.timeline);
          };

          html.on('hover:enter', function () {
            if (object.movie.id) Lampa.Favorite.add('history', object.movie, 100);
            if (params.onEnter) params.onEnter(element, html, data);
          }).on('hover:focus', function (e) {
            last = e.target;
            if (params.onFocus) params.onFocus(element, html, data);
            scroll.update($(e.target), true);
          });
          if (params.onRender) params.onRender(element, html, data);

          _this5.contextMenu({
            html: html,
            element: element,
            onFile: function onFile(call) {
              if (params.onContextMenu) params.onContextMenu(element, html, data, call);
            },
            onClearAllMark: function onClearAllMark() {
              items.forEach(function (elem) {
                elem.unmark();
              });
            },
            onClearAllTime: function onClearAllTime() {
              items.forEach(function (elem) {
                elem.timeclear();
              });
            }
          });

          scroll.append(html);
        });

        if (serial && episodes.length > items.length && !params.similars) {
          var left = episodes.slice(items.length);
          left.forEach(function (episode) {
            var info = [];
            if (episode.vote_average) info.push(Lampa.Template.get('online_prestige_rate', {
              rate: parseFloat(episode.vote_average + '').toFixed(1)
            }, true));
            if (episode.air_date) info.push(Lampa.Utils.parseTime(episode.air_date).full);
            var air = new Date((episode.air_date + '').replace(/-/g, '/'));
            var now = Date.now();
            var day = Math.round((air.getTime() - now) / (24 * 60 * 60 * 1000));
            var txt = Lampa.Lang.translate('full_episode_days_left') + ': ' + day;
            var html = Lampa.Template.get('online_prestige_full', {
              time: Lampa.Utils.secondsToTime((episode ? episode.runtime : object.movie.runtime) * 60, true),
              info: info.length ? info.map(function (i) {
                return '<span>' + i + '</span>';
              }).join('<span class="online-prestige-split">●</span>') : '',
              title: episode.name,
              quality: day > 0 ? txt : ''
            });
            var loader = html.find('.online-prestige__loader');
            var image = html.find('.online-prestige__img');
            var season = items[0] ? items[0].season : 1;
            html.find('.online-prestige__timeline').append(Lampa.Timeline.render(Lampa.Timeline.view(Lampa.Utils.hash([season, episode.episode_number, object.movie.original_title].join('')))));
            var img = html.find('img')[0];

            if (episode.still_path) {
              img.onerror = function () {
                img.src = './img/img_broken.svg';
              };

              img.onload = function () {
                image.addClass('online-prestige__img--loaded');
                loader.remove();
                image.append('<div class="online-prestige__episode-number">' + ('0' + episode.episode_number).slice(-2) + '</div>');
              };

              img.src = Lampa.TMDB.image('t/p/w300' + episode.still_path);
              images.push(img);
            } else {
              loader.remove();
              image.append('<div class="online-prestige__episode-number">' + ('0' + episode.episode_number).slice(-2) + '</div>');
            }

            html.on('hover:focus', function (e) {
              last = e.target;
              scroll.update($(e.target), true);
            });
            scroll.append(html);
          });
        }

        if (scroll_to_element) {
          last = scroll_to_element[0];
        } else if (scroll_to_mark) {
          last = scroll_to_mark[0];
        }

        Lampa.Controller.enable('content');
      });
    };
    /**
     * Меню
     */


    this.contextMenu = function (params) {
      var self = this;

      params.html.on('hover:long', function () {
        function show(extra) {
          var enabled = Lampa.Controller.enabled().name;
          var menu = [];

          if (Lampa.Platform.is('webos')) {
            menu.push({
              title: Lampa.Lang.translate('player_lauch') + ' - Webos',
              player: 'webos'
            });
          }

          if (Lampa.Platform.is('android')) {
            menu.push({
              title: Lampa.Lang.translate('player_lauch') + ' - Android',
              player: 'android'
            });
          }

          menu.push({
            title: Lampa.Lang.translate('player_lauch') + ' - Lampa',
            player: 'lampa'
          });
          menu.push({
            title: Lampa.Lang.translate('online_video'),
            separator: true
          });
          menu.push({
            title: Lampa.Lang.translate('torrent_parser_label_title'),
            mark: true
          });
          menu.push({
            title: Lampa.Lang.translate('torrent_parser_label_cancel_title'),
            unmark: true
          });
          menu.push({
            title: Lampa.Lang.translate('time_reset'),
            timeclear: true
          });

          if (extra) {
            menu.push({
              title: Lampa.Lang.translate('copy_link'),
              copylink: true
            });
          }

          menu.push({
            title: Lampa.Lang.translate('more'),
            separator: true
          });

          if (Lampa.Account && Lampa.Account.Permit && Lampa.Account.Permit.access &&
            params.element && typeof params.element.season !== 'undefined' && params.element.translate_voice) {
            menu.push({
              title: Lampa.Lang.translate('online_voice_subscribe'),
              subscribe: true
            });
          }

          (self.extraMenu ? self.extraMenu() : []).forEach(function (item) {
            menu.push({
              title: item.title,
              extra_select: item.onSelect
            });
          });
          menu.push({
            title: Lampa.Lang.translate('online_clear_all_marks'),
            clearallmark: true
          });
          menu.push({
            title: Lampa.Lang.translate('online_clear_all_timecodes'),
            timeclearall: true
          });
          Lampa.Select.show({
            title: Lampa.Lang.translate('title_action'),
            items: menu,
            onBack: function onBack() {
              Lampa.Controller.toggle(enabled);
            },
            onSelect: function onSelect(a) {
              if (a.extra_select) a.extra_select();
              if (a.mark) params.element.mark();
              if (a.unmark) params.element.unmark();
              if (a.timeclear) params.element.timeclear();
              if (a.clearallmark) params.onClearAllMark();
              if (a.timeclearall) params.onClearAllTime();
              Lampa.Controller.toggle(enabled);

              if (a.player) {
                Lampa.Player.runas(a.player);
                params.html.trigger('hover:enter');
              }

              if (a.copylink) {
                if (extra.quality) {
                  var qual = [];

                  for (var i in extra.quality) {
                    qual.push({
                      title: i,
                      file: extra.quality[i]
                    });
                  }

                  Lampa.Select.show({
                    title: Lampa.Lang.translate('settings_server_links'),
                    items: qual,
                    onBack: function onBack() {
                      Lampa.Controller.toggle(enabled);
                    },
                    onSelect: function onSelect(b) {
                      Lampa.Utils.copyTextToClipboard(b.file, function () {
                        Lampa.Noty.show(Lampa.Lang.translate('copy_secuses'));
                      }, function () {
                        Lampa.Noty.show(Lampa.Lang.translate('copy_error'));
                      });
                    }
                  });
                } else {
                  Lampa.Utils.copyTextToClipboard(extra.file, function () {
                    Lampa.Noty.show(Lampa.Lang.translate('copy_secuses'));
                  }, function () {
                    Lampa.Noty.show(Lampa.Lang.translate('copy_error'));
                  });
                }
              }

              if (a.subscribe) {
                Lampa.Account.subscribeToTranslation({
                  card: object.movie,
                  season: params.element.season,
                  episode: params.element.translate_episode_end,
                  voice: params.element.translate_voice
                }, function () {
                  Lampa.Noty.show(Lampa.Lang.translate('online_voice_success'));
                }, function () {
                  Lampa.Noty.show(Lampa.Lang.translate('online_voice_error'));
                });
              }
            }
          });
        }

        params.onFile(show);
      }).on('hover:focus', function () {
        if (Lampa.Helper) Lampa.Helper.show('online_file', Lampa.Lang.translate('helper_online_file'), params.html);
      });
    };
    /**
     * Показать пустой результат
     */


    this.empty = function (msg) {
      var html = Lampa.Template.get('online_does_not_answer', {});
      html.find('.online-empty__buttons').remove();
      html.find('.online-empty__title').text(Lampa.Lang.translate('empty_title_two'));
      scroll.append(html);
      this.loading(false);
    };

    this.doesNotAnswer = function () {
      var _this6 = this;

      this.reset();
      var html = Lampa.Template.get('online_does_not_answer', {
        balanser: balanser
      });

      scroll.append(html);
      this.loading(false);
    };

    this.getLastEpisode = function (items) {
      var last_episode = 0;
      items.forEach(function (e) {
        if (typeof e.episode !== 'undefined') last_episode = Math.max(last_episode, parseInt(e.episode));
      });
      return last_episode;
    };
    /**
     * Начать навигацию по файлам
     */



    /* ---------------------------------------------------------------------
     * Lampa Online interface
     * A standalone Z01-inspired presentation layer. Filmix network, account,
     * file resolution and playback remain handled by the existing FX adapter.
     * --------------------------------------------------------------------- */
    function installModernStyles() {
      if (document.getElementById('lampa-online-modern-style')) return;
      var css = [
        '.lo-ui{padding:0 .25em 3em;box-sizing:border-box;line-height:1.35}',
        '.lo-ui *{box-sizing:border-box}',
        '.lo-head{display:flex;align-items:center;padding:0 .15em .9em;min-height:5.7em}',
        '.lo-head__art{position:relative;flex:0 0 4.5em;width:4.5em;height:6.2em;margin-right:1em;border-radius:.42em;overflow:hidden;background:rgba(255,255,255,.08)}',
        '.lo-head__art img{width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}',
        '.lo-head__art--loaded img{opacity:1}',
        '.lo-head__body{flex:1;min-width:0}',
        '.lo-head__eyebrow{font-size:.76em;letter-spacing:.11em;text-transform:uppercase;opacity:.48;margin-bottom:.28em}',
        '.lo-head__title{font-size:1.65em;font-weight:600;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-head__sub{font-size:.94em;opacity:.54;margin-top:.25em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-head__status{font-size:.9em;opacity:.72;margin-left:1em;white-space:nowrap}',
        '.lo-progress{height:.22em;border-radius:1em;background:rgba(255,255,255,.12);margin:0 .15em 1.15em;overflow:hidden}',
        '.lo-progress__fill{height:100%;background:#7cc4ff}',
        '.lo-toolbar{display:flex;flex-wrap:wrap;align-items:stretch;margin:0 0 1.1em}',
        '.lo-chip{position:relative;min-width:9.5em;max-width:23em;padding:.55em 2em .58em .85em;margin:0 .65em .55em 0;border-radius:.38em;background:rgba(255,255,255,.085);overflow:hidden}',
        '.lo-chip__name{font-size:.72em;letter-spacing:.07em;text-transform:uppercase;opacity:.48}',
        '.lo-chip__value{font-size:1.05em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-chip__arrow{position:absolute;right:.8em;top:50%;width:.48em;height:.48em;border-right:.13em solid currentColor;border-bottom:.13em solid currentColor;transform:translateY(-70%) rotate(45deg);opacity:.55}',
        '.lo-chip--source{padding-left:2.1em}',
        '.lo-chip--source:before{content:"";position:absolute;left:.9em;top:50%;width:.55em;height:.55em;margin-top:-.28em;border-radius:50%;background:#7bd88f;box-shadow:0 0 .6em rgba(123,216,143,.45)}',
        '.lo-chip.focus{background:#fff;color:#111}',
        '.lo-chip.focus .lo-chip__name{opacity:.55}',
        '.lo-chip--open{background:rgba(124,196,255,.22)}',
        '.lo-options{display:flex;flex-wrap:wrap;margin:-.1em -.28em 1.05em}',
        '.lo-option{width:25%;padding:0 .28em .55em}',
        '.lo-option__in{min-height:2.9em;padding:.6em .75em;background:rgba(255,255,255,.07);border-radius:.38em;overflow:hidden}',
        '.lo-option__title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-option__note{font-size:.78em;opacity:.48;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-option.focus .lo-option__in{background:#fff;color:#111}',
        '.lo-option--active .lo-option__in{box-shadow:inset 0 0 0 .13em #7cc4ff}',
        '.lo-grid{display:flex;flex-wrap:wrap;margin:0 -.42em}',
        '.lo-tile{width:25%;padding:0 .42em 1.1em;min-width:0}',
        '.lo-tile__art{position:relative;padding-top:56.25%;border-radius:.43em;overflow:hidden;background:rgba(255,255,255,.075)}',
        '.lo-tile__art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .25s}',
        '.lo-tile__art--loaded img{opacity:1}',
        '.lo-tile__num{position:absolute;left:.5em;top:.45em;padding:.08em .43em;border-radius:.25em;background:rgba(0,0,0,.62);font-size:1.08em;font-weight:700}',
        '.lo-tile__quality{position:absolute;right:.5em;top:.45em;padding:.15em .42em;border-radius:.25em;background:rgba(0,0,0,.66);font-size:.73em;font-weight:700}',
        '.lo-tile__check{position:absolute;left:.5em;bottom:.5em;width:1.45em;height:1.45em;padding:.25em;border-radius:50%;background:#7bd88f;color:#102017;font-size:.8em;text-align:center;font-weight:700}',
        '.lo-tile__check:after{content:"✓"}',
        '.lo-tile__time{position:absolute;right:.5em;bottom:.5em;padding:.1em .4em;border-radius:.25em;background:rgba(0,0,0,.65);font-size:.75em}',
        '.lo-tile__line{position:absolute;left:0;right:0;bottom:0;height:.24em}',
        '.lo-tile__line .time-line{display:block!important;height:100%;margin:0;background:rgba(0,0,0,.45)}',
        '.lo-tile__line .time-line>div{background:#7cc4ff}',
        '.lo-tile__body{padding:.48em .12em 0}',
        '.lo-tile__title{font-size:1.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-tile__meta{font-size:.82em;opacity:.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:.1em}',
        '.lo-tile--seen .lo-tile__art img{opacity:.48}',
        '.lo-tile--seen .lo-tile__title{opacity:.6}',
        '.lo-tile--current .lo-tile__art{box-shadow:0 0 0 .16em #7cc4ff}',
        '.lo-tile.focus .lo-tile__art{box-shadow:0 0 0 .2em #fff}',
        '.lo-tile.focus.lo-tile--current .lo-tile__art{box-shadow:0 0 0 .2em #fff}',
        '.lo-tile--soon{opacity:.42}',
        '.lo-row{display:flex;align-items:center;padding:.65em .8em;margin:0 0 .48em;background:rgba(255,255,255,.065);border-radius:.4em;min-height:5em}',
        '.lo-row__art{position:relative;flex:0 0 4.1em;width:4.1em;height:4.1em;margin-right:.9em;border-radius:.32em;overflow:hidden;background:rgba(255,255,255,.08)}',
        '.lo-row__art img{width:100%;height:100%;object-fit:cover}',
        '.lo-row__body{flex:1;min-width:0}',
        '.lo-row__title{font-size:1.1em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-row__meta{font-size:.84em;opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-row__tag{padding:.22em .55em;margin-left:.7em;border-radius:.28em;background:rgba(255,255,255,.13);font-size:.8em;font-weight:700;white-space:nowrap}',
        '.lo-row.focus{background:#fff;color:#111}',
        '.lo-row.focus .lo-row__tag{background:rgba(0,0,0,.12)}',
        '.lo-results{display:flex;flex-wrap:wrap;margin:0 -.42em}',
        '.lo-result{width:20%;padding:0 .42em 1.1em}',
        '.lo-result__art{position:relative;padding-top:145%;border-radius:.4em;overflow:hidden;background:rgba(255,255,255,.08)}',
        '.lo-result__art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}',
        '.lo-result__body{padding:.45em .1em 0}',
        '.lo-result__title{font-size:1em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-result__meta{font-size:.82em;opacity:.5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
        '.lo-result.focus .lo-result__art{box-shadow:0 0 0 .2em #fff}',
        '.lo-message{padding:1.5em 1em;text-align:center;background:rgba(255,255,255,.045);border-radius:.45em;opacity:.8}',
        '.lo-message__title{font-size:1.25em;font-weight:600;margin-bottom:.35em}',
        '.lo-message__text{font-size:.92em;opacity:.65}',
        '@media(max-width:1100px){.lo-tile{width:33.333%}.lo-result{width:25%}}',
        '@media(max-width:700px){.lo-tile{width:50%}.lo-option{width:50%}.lo-result{width:33.333%}.lo-head__status{display:none}}',
        '@media(max-width:430px){.lo-result{width:50%}.lo-head__title{font-size:1.3em}.lo-head__art{width:3.7em;height:5.2em;flex-basis:3.7em}}'
      ].join('');
      var style = document.createElement('style');
      style.id = 'lampa-online-modern-style';
      style.type = 'text/css';
      style.appendChild(document.createTextNode(css));
      (document.head || document.getElementsByTagName('head')[0] || document.body).appendChild(style);
    }

    function makeModernFrame(eyebrow) {
      installModernStyles();
      scroll.clear();
      var root = $('<div class="lo-ui"></div>');
      var header = $('<div class="lo-head"><div class="lo-head__art"><img alt=""></div><div class="lo-head__body"><div class="lo-head__eyebrow"></div><div class="lo-head__title"></div><div class="lo-head__sub"></div></div><div class="lo-head__status"></div></div>');
      var toolbar = $('<div class="lo-toolbar"></div>');
      var options = $('<div class="lo-options" style="display:none"></div>');
      var list = $('<div class="lo-content"></div>');
      var title = object.movie.title || object.movie.name || object.movie.original_title || object.movie.original_name || 'Онлайн';
      var sub = object.movie.original_title || object.movie.original_name || '';
      var picture = object.movie.backdrop_path || object.movie.poster_path || '';
      var art = picture ? Lampa.TMDB.image('t/p/w300' + picture) : '';
      header.find('.lo-head__eyebrow').text(eyebrow || 'LAMPA ONLINE  •  ' + currentProviderLabel().toUpperCase());
      header.find('.lo-head__title').text(title);
      header.find('.lo-head__sub').text(sub && sub !== title ? sub : (object.movie.release_date || object.movie.first_air_date || ''));
      if (art) {
        var img = header.find('img')[0];
        img.onload = function () { header.find('.lo-head__art').addClass('lo-head__art--loaded'); };
        img.onerror = function () { img.style.display = 'none'; };
        img.src = art;
        images.push(img);
      } else header.find('.lo-head__art').hide();
      root.append(header).append(toolbar).append(options).append(list);
      scroll.append(root);
      modernFrame = { root: root, header: header, toolbar: toolbar, options: options, list: list };
      return modernFrame;
    }

    function currentProviderLabel() {
      return activeZ01Source ? activeZ01Source.name : 'Filmix · основной';
    }

    function renderModernSourceOptions(frame, chip) {
      frame.options.empty();
      function appendOption(info, note) {
        var option = $('<div class="lo-option selector"><div class="lo-option__in"><div class="lo-option__title"></div><div class="lo-option__note"></div></div></div>');
        option.find('.lo-option__title').text(info.name);
        option.find('.lo-option__note').text(note);
        if (info.key === balanser) option.addClass('lo-option--active');
        option.on('hover:enter', function () { sourceSelectHandler(info); }).on('hover:focus', function (e) {
          last = e.target;
          scroll.update($(e.target), true);
        });
        frame.options.append(option);
      }
      appendOption({ key: 'fxapi', name: 'Filmix · основной' }, 'Основной источник');
      if (!z01AvailableSources.length) {
        var loading = $('<div class="lo-message"><div class="lo-message__title">Загрузка бесплатных источников</div><div class="lo-message__text">Получаем список Z01…</div></div>');
        frame.options.append(loading);
        z01DiscoverSources(object.movie, function (list) {
          z01AvailableSources = list || [];
          if (modernFrame === frame && modernOpen === 'source') renderModernSourceOptions(frame, chip);
        }, function (error) {
          if (modernFrame === frame && modernOpen === 'source') {
            frame.options.empty().append($('<div class="lo-message"><div class="lo-message__title">Не удалось загрузить источники Z01</div><div class="lo-message__text"></div></div>'));
            frame.options.find('.lo-message__text').text(String(error || 'Проверь подключение и повтори попытку.'));
          }
        }, object.search || object.movie.title || object.movie.name || '', !!object.clarification);
      } else {
        z01AvailableSources.forEach(function (info) { appendOption(info, 'Бесплатный источник Z01'); });
      }
      frame.options.show();
      frame.toolbar.find('.lo-chip').removeClass('lo-chip--open');
      chip.addClass('lo-chip--open');
      Lampa.Controller.enable('content');
    }

    function addModernSourceChip(frame) {
      var chip = $('<div class="lo-chip lo-chip--source selector"><div class="lo-chip__name">Источник</div><div class="lo-chip__value"></div><div class="lo-chip__arrow"></div></div>');
      chip.find('.lo-chip__value').text(currentProviderLabel());
      chip.on('hover:enter', function () {
        modernOpen = modernOpen === 'source' ? '' : 'source';
        if (modernOpen) renderModernSourceOptions(frame, chip);
        else frame.options.hide().empty();
      }).on('hover:focus', function (e) {
        last = e.target;
        scroll.update($(e.target), true);
      });
      frame.toolbar.append(chip);
    }

    function openModernSearch() {
      var enabled = Lampa.Controller.enabled().name;
      if (Lampa.Input && Lampa.Input.edit) {
        Lampa.Input.edit({
          value: object.search || object.movie.original_title || object.movie.title || '',
          free: true,
          nosave: true,
          title: Lampa.Lang.translate('search')
        }, function (value) {
          Lampa.Controller.toggle(enabled);
          if (value && filter.onSearch) filter.onSearch(value);
        });
      } else if (filter.render) {
        filter.render().find('.filter--search').trigger('hover:enter');
      }
    }

    function addModernSearchChip(frame) {
      var chip = $('<div class="lo-chip selector"><div class="lo-chip__name">Поиск</div><div class="lo-chip__value">Изменить запрос</div><div class="lo-chip__arrow"></div></div>');
      chip.on('hover:enter', openModernSearch).on('hover:focus', function (e) {
        last = e.target;
        scroll.update($(e.target), true);
      });
      frame.toolbar.append(chip);
    }

    function addModernFilterChip(frame, type, label, value) {
      var chip = $('<div class="lo-chip selector"><div class="lo-chip__name"></div><div class="lo-chip__value"></div><div class="lo-chip__arrow"></div></div>');
      chip.find('.lo-chip__name').text(label);
      chip.find('.lo-chip__value').text(value || 'Не выбрано');
      if (modernOpen === type) chip.addClass('lo-chip--open');
      chip.on('hover:enter', function () {
        modernOpen = modernOpen === type ? '' : type;
        frame.options.empty();
        if (modernOpen) {
          var options = modernFilterItems[type] || [];
          options.forEach(function (name, index) {
            var option = $('<div class="lo-option selector"><div class="lo-option__in"><div class="lo-option__title"></div><div class="lo-option__note"></div></div></div>');
            option.find('.lo-option__title').text(name);
            option.find('.lo-option__note').text(type === 'voice' ? 'Озвучка' : 'Сезон');
            option.attr('data-lo-filter', type + ':' + index);
            if (index === parseInt(modernChoice[type] || 0, 10)) option.addClass('lo-option--active');
            option.on('hover:enter', function () {
              if (source && source.filter) source.filter('filter', { stype: type }, { index: index });
            }).on('hover:focus', function (e) {
              last = e.target;
              scroll.update($(e.target), true);
            });
            frame.options.append(option);
          });
          frame.options.show();
        } else frame.options.hide();
        frame.toolbar.find('.lo-chip').removeClass('lo-chip--open');
        if (modernOpen) chip.addClass('lo-chip--open');
        Lampa.Controller.enable('content');
      }).on('hover:focus', function (e) {
        last = e.target;
        scroll.update($(e.target), true);
      });
      frame.toolbar.append(chip);
    }

    function fillModernToolbar(frame) {
      addModernSourceChip(frame);
      addModernSearchChip(frame);
      var seasons = modernFilterItems.season || [];
      var voices = modernFilterItems.voice || [];
      var choice = modernChoice || {};
      if (seasons.length) {
        addModernFilterChip(frame, 'season', Lampa.Lang.translate('torrent_serial_season'), seasons[choice.season] || seasons[0]);
      }
      if (voices.length) {
        addModernFilterChip(frame, 'voice', Lampa.Lang.translate('torrent_parser_voice'), voices[choice.voice] || voices[0]);
      }
    }

    function modernItemImage(episode) {
      var path = episode && episode.still_path;
      if (!path) path = object.movie.backdrop_path || object.movie.poster_path || '';
      return path ? Lampa.TMDB.image('t/p/w300' + path) : '';
    }

    function modernMeta(element, episode, serial) {
      var values = [];
      if (episode && episode.air_date) values.push(Lampa.Utils.parseTime(episode.air_date).full);
      else if (!serial && object.movie.release_date) values.push(Lampa.Utils.parseTime(object.movie.release_date).full);
      if (element.voice_name) values.push(element.voice_name);
      if (element.time) values.push(element.time);
      return values.join(' · ');
    }

    this.similars = function (json) {
      var self = this;
      var frame = makeModernFrame('ВЫБЕРИТЕ ВАРИАНТ  •  ' + currentProviderLabel().toUpperCase());
      addModernSourceChip(frame);
      addModernSearchChip(frame);
      frame.list.append($('<div class="lo-message"><div class="lo-message__title">Найдено несколько вариантов</div><div class="lo-message__text">Выберите фильм или сериал из списка.</div></div>'));
      var grid = $('<div class="lo-results"></div>');
      (json || []).forEach(function (elem) {
        var name = elem.title || elem.ru_title || elem.en_title || elem.nameRu || elem.nameEn || 'Без названия';
        var orig = elem.orig_title || elem.nameEn || '';
        var year = ((elem.start_date || elem.year || '') + '').slice(0, 4);
        var poster = elem.poster || elem.poster_url || elem.image || elem.cover || elem.img || '';
        var card = $('<div class="lo-result selector"><div class="lo-result__art"><img alt=""></div><div class="lo-result__body"><div class="lo-result__title"></div><div class="lo-result__meta"></div></div></div>');
        card.find('.lo-result__title').text(name);
        card.find('.lo-result__meta').text([year, orig && orig !== name ? orig : ''].filter(Boolean).join(' · '));
        if (poster && /^https?:\/\//i.test(poster)) card.find('img').attr('src', poster);
        else card.find('img').remove();
        card.on('hover:enter', function () {
          self.activity.loader(true);
          self.reset();
          object.search_date = year;
          selected_id = elem.id;
          self.extendChoice();
          if (source && source.search) source.search(object, [elem]);
          else self.doesNotAnswer();
        }).on('hover:focus', function (e) {
          last = e.target;
          scroll.update($(e.target), true);
        });
        grid.append(card);
      });
      frame.list.append(grid);
      last = grid.find('.lo-result')[0] || false;
      Lampa.Controller.enable('content');
    };

    this.draw = function (items, params) {
      var self = this;
      params = params || {};
      if (!items || !items.length) return this.empty();
      var serial = !!object.movie.name;
      var drawItems = items.slice();
      this.getEpisodes(items[0].season, function (episodes) {
        var frame = makeModernFrame(serial ? 'СЕЗОНЫ И СЕРИИ  •  ' + currentProviderLabel().toUpperCase() : 'ВЫБОР ВЕРСИИ  •  ' + currentProviderLabel().toUpperCase());
        fillModernToolbar(frame);
        var viewed = Lampa.Storage.cache('online_view', 5000, []);
        var choice = self.getChoice();
        var grid = serial ? $('<div class="lo-grid"></div>') : $('<div class="lo-rows"></div>');
        var focusElement = false;
        var firstElement = false;
        var progressSeen = 0;
        var total = drawItems.length;
        var progressFill = null;
        var statusNode = frame.header.find('.lo-head__status');
        var seasonNo = items[0].season || 1;
        var watchedInSeason = choice.episodes_view && parseInt(choice.episodes_view[seasonNo], 10) || 0;

        // Keep the summary in sync with tile markers without forcing the user to reopen this screen.
        function updateViewedStatus() {
          if (!serial || !total) return;
          statusNode.text(progressSeen + ' / ' + total + ' просмотрено');
          if (progressFill) progressFill.css('width', Math.round(progressSeen / total * 100) + '%');
        }

        drawItems.forEach(function (element, index) {
          var episode = false;
          if (serial && episodes && episodes.length && !params.similars) {
            for (var ei = 0; ei < episodes.length; ei++) {
              if (episodes[ei].episode_number == element.episode) { episode = episodes[ei]; break; }
            }
          }
          var episodeNum = element.episode || index + 1;
          var title = episode && episode.name ? episode.name : (element.title || ('Серия ' + episodeNum));
          var hashTimeline = Lampa.Utils.hash(element.season ? [element.season, element.episode, object.movie.original_title].join('') : object.movie.original_title);
          var hashBehold = Lampa.Utils.hash(element.season ? [element.season, element.episode, object.movie.original_title, element.voice_name].join('') : object.movie.original_title + element.voice_name);
          var data = { hash_timeline: hashTimeline, hash_behold: hashBehold };
          element.title = title;
          element.time = Lampa.Utils.secondsToTime((episode ? episode.runtime : object.movie.runtime) * 60, true);
          if (element.season) {
            element.translate_episode_end = self.getLastEpisode(items);
            element.translate_voice = element.voice_name;
          }
          element.timeline = Lampa.Timeline.view(hashTimeline);
          var isSeen = viewed.indexOf(hashBehold) !== -1;
          if (isSeen) progressSeen++;
          var meta = modernMeta(element, episode, serial);
          var card;

          if (serial) {
            card = $('<div class="lo-tile selector"><div class="lo-tile__art"><img alt=""><div class="lo-tile__num"></div><div class="lo-tile__line"></div></div><div class="lo-tile__body"><div class="lo-tile__title"></div><div class="lo-tile__meta"></div></div></div>');
            card.find('.lo-tile__num').text(('0' + episodeNum).slice(-2));
            card.find('.lo-tile__title').text(title);
            card.find('.lo-tile__meta').text(meta);
            var quality = element.max_quality || parseInt(element.quality, 10) || 0;
            if (quality) card.find('.lo-tile__art').append($('<div class="lo-tile__quality"></div>').text(quality + 'p'));
            if (element.time) card.find('.lo-tile__art').append($('<div class="lo-tile__time"></div>').text(element.time));
            var art = modernItemImage(episode);
            if (art) {
              var img = card.find('img')[0];
              img.onload = function () { card.find('.lo-tile__art').addClass('lo-tile__art--loaded'); };
              img.onerror = function () { img.style.display = 'none'; };
              img.src = art;
              images.push(img);
            } else card.find('img').remove();
            card.find('.lo-tile__line').append(Lampa.Timeline.render(element.timeline));
            if (isSeen) {
              card.addClass('lo-tile--seen');
              card.find('.lo-tile__art').append('<div class="lo-tile__check"></div>');
            }
            if (watchedInSeason && parseInt(watchedInSeason, 10) === parseInt(episodeNum, 10)) {
              card.addClass('lo-tile--current');
              focusElement = card;
            }
          } else {
            card = $('<div class="lo-row selector"><div class="lo-row__art"><img alt=""></div><div class="lo-row__body"><div class="lo-row__title"></div><div class="lo-row__meta"></div></div><div class="lo-row__tag"></div></div>');
            card.find('.lo-row__title').text(element.voice_name || element.title || ('Вариант ' + (index + 1)));
            card.find('.lo-row__meta').text(meta || 'Фильм');
            card.find('.lo-row__tag').text((element.max_quality || parseInt(element.quality, 10) || '') + 'p');
            var movieArt = modernItemImage(null);
            if (movieArt) card.find('img').attr('src', movieArt); else card.find('img').remove();
            if (choice.movie_view === hashBehold) {
              card.addClass('lo-row--current');
              focusElement = card;
            }
          }

          if (!firstElement) firstElement = card;
          element.mark = function () {
            viewed = Lampa.Storage.cache('online_view', 5000, []);
            if (viewed.indexOf(hashBehold) === -1) {
              viewed.push(hashBehold);
              Lampa.Storage.set('online_view', viewed);
              if (serial) {
                progressSeen++;
                card.addClass('lo-tile--seen');
                if (!card.find('.lo-tile__check').length) card.find('.lo-tile__art').append('<div class="lo-tile__check"></div>');
                updateViewedStatus();
              }
            }
            var saved = self.getChoice();
            if (!serial) saved.movie_view = hashBehold;
            else saved.episodes_view[element.season] = episodeNum;
            self.saveChoice(saved);
            self.watched({
              balanser: balanser,
              balanser_name: Lampa.Utils.capitalizeFirstLetter(balanser),
              voice_id: saved.voice_id,
              voice_name: saved.voice_name || element.voice_name,
              episode: element.episode,
              season: element.season
            });
          };
          element.unmark = function () {
            viewed = Lampa.Storage.cache('online_view', 5000, []);
            if (viewed.indexOf(hashBehold) !== -1) {
              Lampa.Arrays.remove(viewed, hashBehold);
              Lampa.Storage.set('online_view', viewed);
              if (Lampa.Manifest.app_digital >= 177) Lampa.Storage.remove('online_view', hashBehold);
              if (serial) {
                progressSeen = Math.max(0, progressSeen - 1);
                updateViewedStatus();
              }
            }
            card.removeClass('lo-tile--seen').find('.lo-tile__check').remove();
          };
          element.timeclear = function () {
            element.timeline.percent = 0;
            element.timeline.time = 0;
            element.timeline.duration = 0;
            Lampa.Timeline.update(element.timeline);
          };
          card.on('hover:enter', function () {
            if (object.movie.id) Lampa.Favorite.add('history', object.movie, 100);
            if (params.onEnter) params.onEnter(element, card, data);
          }).on('hover:focus', function (e) {
            last = e.target;
            if (params.onFocus) params.onFocus(element, card, data);
            scroll.update($(e.target), true);
          });
          if (params.onRender) params.onRender(element, card, data);
          self.contextMenu({
            html: card,
            element: element,
            onFile: function (call) {
              if (params.onContextMenu) params.onContextMenu(element, card, data, call);
            },
            onClearAllMark: function () { drawItems.forEach(function (item) { if (item.unmark) item.unmark(); }); },
            onClearAllTime: function () { drawItems.forEach(function (item) { if (item.timeclear) item.timeclear(); }); }
          });
          grid.append(card);
        });

        frame.list.append(grid);
        if (serial && total) {
          var progress = $('<div class="lo-progress"><div class="lo-progress__fill"></div></div>');
          progressFill = progress.find('.lo-progress__fill');
          frame.header.after(progress);
          updateViewedStatus();
        } else statusNode.text(currentProviderLabel());

        last = focusElement ? focusElement[0] : (firstElement ? firstElement[0] : false);
        if (last) scroll.update($(last), true);
        Lampa.Controller.enable('content');
      });
    };

    this.empty = function () {
      var frame = makeModernFrame(currentProviderLabel().toUpperCase() + '  •  НЕТ ВИДЕО');
      addModernSourceChip(frame);
      addModernSearchChip(frame);
      frame.list.append('<div class="lo-message"><div class="lo-message__title">Видео не найдено</div><div class="lo-message__text">Выбранный источник не вернул доступных вариантов.</div></div>');
      last = frame.toolbar.find('.selector')[0] || false;
      this.loading(false);
    };

    this.doesNotAnswer = function () {
      this.reset();
      var frame = makeModernFrame(currentProviderLabel().toUpperCase() + '  •  НЕТ ОТВЕТА');
      addModernSourceChip(frame);
      addModernSearchChip(frame);
      frame.list.append('<div class="lo-message"><div class="lo-message__title">Источник не ответил</div><div class="lo-message__text">Проверь подключение или попробуй повторить поиск позже.</div></div>');
      last = frame.toolbar.find('.selector')[0] || false;
      this.loading(false);
    };

    this.start = function () {
      if (Lampa.Activity.active().activity !== this.activity) return;

      if (!initialized) {
        initialized = true;
        this.initialize();
      }

      Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(object.movie));
      Lampa.Controller.add('content', {
        toggle: function toggle() {
          Lampa.Controller.collectionSet(scroll.render(), files.render());
          Lampa.Controller.collectionFocus(last || false, scroll.render());
        },
        up: function up() {
          if (Navigator.canmove('up')) {
            Navigator.move('up');
          } else Lampa.Controller.toggle('head');
        },
        down: function down() {
          Navigator.move('down');
        },
        right: function right() {
          if (Navigator.canmove('right')) Navigator.move('right');
          else filter.show(Lampa.Lang.translate('title_filter'), 'filter');
        },
        left: function left() {
          if (Navigator.canmove('left')) Navigator.move('left');
          else Lampa.Controller.toggle('menu');
        },
        gone: function gone() {
          clearInterval(balanser_timer);
        },
        back: this.back
      });
      Lampa.Controller.toggle('content');
    };

    this.render = function () {
      return files.render();
    };

    this.back = function () {
      Lampa.Activity.backward();
    };

    this.pause = function () { };

    this.stop = function () { };

    this.destroy = function () {
      network.clear();
      this.clearImages();
      files.destroy();
      scroll.destroy();
      clearInterval(balanser_timer);
      if (source && source.destroy) source.destroy();
      clearInterval(ping_auth);
    };
  }

  function startPlugin() {
    console.log(LOG_TAG, 'v' + FX_VERSION);
    var manifest = {
      type: 'video',
      version: FX_VERSION,
      name: 'Lampa Online — Filmix + Z01 Free',
      description: 'Filmix по умолчанию и дополнительные бесплатные источники Z01. VIP-функции исключены.',
      component: 'online_fxapi',
      onContextMenu: function onContextMenu(object) {
        return {
          name: Lampa.Lang.translate('online_watch'),
          description: ''
        };
      },
      onContextLauch: function onContextLauch(object) {
        resetTemplates();
        Lampa.Component.add('online_fxapi', component);
        Lampa.Activity.push({
          url: '',
          title: Lampa.Lang.translate('title_online'),
          component: 'online_fxapi',
          search: object.title,
          search_one: object.title,
          search_two: object.original_title,
          movie: object,
          page: 1
        });
      }
    };
    Lampa.Manifest.plugins = manifest;
    Lampa.Lang.add({
      online_watch: {
        ru: 'Смотреть онлайн',
        en: 'Watch online',
        ua: 'Дивитися онлайн',
        zh: '在线观看'
      },
      online_video: {
        ru: 'Видео',
        en: 'Video',
        ua: 'Відео',
        zh: '视频'
      },
      online_nolink: {
        ru: 'Не удалось извлечь ссылку',
        uk: 'Неможливо отримати посилання',
        en: 'Failed to fetch link',
        zh: '获取链接失败'
      },
      helper_online_file: {
        ru: 'Удерживайте клавишу "ОК" для вызова контекстного меню',
        uk: 'Утримуйте клавішу "ОК" для виклику контекстного меню',
        en: 'Hold the "OK" key to bring up the context menu',
        zh: '按住“确定”键调出上下文菜单'
      },
      title_online: {
        ru: 'Онлайн',
        uk: 'Онлайн',
        en: 'Online',
        zh: '在线的'
      },
      modal_text: {
        ru: 'Введите код на странице https://filmix.my/consoles',
        uk: 'Введіть код на сторінці https://filmix.my/consoles',
        en: 'Enter the code on the page https://filmix.my/consoles',
        zh: '在您的授权帐户中的 https://filmix.my/consoles'
      },
      modal_wait: {
        ru: 'Ожидаем код',
        uk: 'Очікуємо код',
        en: 'Waiting for the code',
        zh: '我们正在等待代码'
      },
      copy_secuses: {
        ru: 'Код скопирован в буфер обмена',
        uk: 'Код скопійовано в буфер обміну',
        en: 'Code copied to clipboard',
        zh: '代码复制到剪贴板'
      },
      copy_fail: {
        ru: 'Ошибка при копировании',
        uk: 'Помилка при копіюванні',
        en: 'Copy error',
        zh: '复制错误'
      },
      title_status: {
        ru: 'Статус',
        uk: 'Статус',
        en: 'Status',
        zh: '地位'
      },
      online_voice_subscribe: {
        ru: 'Подписаться на перевод',
        uk: 'Підписатися на переклад',
        en: 'Subscribe to translation',
        zh: '订阅翻译'
      },
      online_voice_success: {
        ru: 'Вы успешно подписались',
        uk: 'Ви успішно підписалися',
        en: 'You have successfully subscribed',
        zh: '您已成功订阅'
      },
      online_voice_error: {
        ru: 'Возникла ошибка',
        uk: 'Виникла помилка',
        en: 'An error has occurred',
        zh: '发生了错误'
      },
      online_clear_all_marks: {
        ru: 'Очистить все метки',
        uk: 'Очистити всі мітки',
        en: 'Clear all labels',
        zh: '清除所有标签'
      },
      online_clear_all_timecodes: {
        ru: 'Очистить все тайм-коды',
        uk: 'Очистити всі тайм-коди',
        en: 'Clear all timecodes',
        zh: '清除所有时间代码'
      },
      online_balanser_dont_work: {
        ru: 'Поиск не дал результатов',
        uk: 'Пошук не дав результатів',
        en: 'The search did not return any results',
        zh: '平衡器 未响应请求。'
      },
      online_nostreams: {
        ru: 'Контент найден, но ссылки на видео недоступны. Проверьте CORS-прокси или авторизацию Filmix.',
        uk: 'Контент знайдено, але посилання на відео недоступні. Перевірте CORS-проксі або авторизацію Filmix.',
        en: 'Content found, but video links are unavailable. Check the CORS proxy or Filmix authorization.',
        zh: '找到内容，但视频链接不可用。请检查 CORS 代理或 Filmix 授权。'
      },
      fxapi_fav_add: { ru: 'Filmix: в избранное', uk: 'Filmix: в обране', en: 'Filmix: add to favourites', zh: 'Filmix: 加入收藏' },
      fxapi_fav_remove: { ru: 'Filmix: убрать из избранного', uk: 'Filmix: прибрати з обраного', en: 'Filmix: remove from favourites', zh: 'Filmix: 取消收藏' },
      fxapi_wl_add: { ru: 'Filmix: смотреть позже', uk: 'Filmix: дивитися пізніше', en: 'Filmix: watch later', zh: 'Filmix: 稍后观看' },
      fxapi_wl_remove: { ru: 'Filmix: убрать из «смотреть позже»', uk: 'Filmix: прибрати з «дивитися пізніше»', en: 'Filmix: remove from watch later', zh: 'Filmix: 移出稍后观看' },
      fxapi_fav_added: { ru: 'Добавлено в избранное Filmix', uk: 'Додано в обране Filmix', en: 'Added to Filmix favourites', zh: '已加入 Filmix 收藏' },
      fxapi_fav_removed: { ru: 'Убрано из избранного Filmix', uk: 'Прибрано з обраного Filmix', en: 'Removed from Filmix favourites', zh: '已移出 Filmix 收藏' },
      fxapi_wl_added: { ru: 'Добавлено в «смотреть позже»', uk: 'Додано в «дивитися пізніше»', en: 'Added to watch later', zh: '已加入稍后观看' },
      fxapi_wl_removed: { ru: 'Убрано из «смотреть позже»', uk: 'Прибрано з «дивитися пізніше»', en: 'Removed from watch later', zh: '已移出稍后观看' },
      fxapi_sync_fail: { ru: 'Не удалось связаться с Filmix', uk: 'Не вдалося зв’язатися з Filmix', en: 'Could not reach Filmix', zh: '无法连接 Filmix' },
      fxapi_api_title: {
        ru: 'API сервер Filmix',
        uk: 'API сервер Filmix',
        en: 'Filmix API server',
        zh: 'Filmix API 服务器'
      },
      fxapi_api_descr: {
        ru: 'При ошибке автоматически пробуются остальные серверы',
        uk: 'У разі помилки автоматично пробуються інші сервери',
        en: 'Other servers are tried automatically on failure',
        zh: '失败时自动尝试其他服务器'
      },
      fxapi_api_auto: {
        ru: 'Авто',
        uk: 'Авто',
        en: 'Auto',
        zh: '自动'
      },
      fxapi_proxy_title: {
        ru: 'CORS прокси Filmix',
        uk: 'CORS проксі Filmix',
        en: 'Filmix CORS proxy',
        zh: 'Filmix CORS 代理'
      },
      fxapi_proxy_descr: {
        ru: 'Прокси видит адреса запросов и токен Filmix. Используйте только доверенный HTTPS-прокси; не вставляйте токен в публичные чаты.',
        uk: 'Проксі бачить адреси запитів і токен Filmix. Використовуйте лише довірений HTTPS-проксі.',
        en: 'The proxy can see request URLs and your Filmix token. Use only a trusted HTTPS proxy.',
        zh: '代理可以看到请求地址和 Filmix 令牌。请仅使用可信的 HTTPS 代理。'
      },
      filmix_param_add_title: {
        ru: 'Добавить ТОКЕН от Filmix',
        uk: 'Додати ТОКЕН від Filmix',
        en: 'Add TOKEN from Filmix',
        zh: '从 Filmix 添加 TOKEN'
      },
      filmix_param_add_descr: {
        ru: 'Добавьте ТОКЕН для подключения подписки',
        uk: 'Додайте ТОКЕН для підключення передплати',
        en: 'Add a TOKEN to connect a subscription',
        zh: '添加 TOKEN 以连接订阅'
      },
      filmix_param_placeholder: {
        ru: 'Например: nxjekeb57385b..',
        uk: 'Наприклад: nxjekeb57385b..',
        en: 'For example: nxjekeb57385b..',
        zh: '例如：nxjekeb57385b..'
      },
      filmix_param_add_device: {
        ru: 'Добавить устройство на Filmix',
        uk: 'Додати пристрій на Filmix',
        en: 'Add Device to Filmix',
        zh: '将设备添加到 Filmix'
      },
      filmix_nodevice: {
        ru: 'Устройство не авторизовано',
        uk: 'Пристрій не авторизований',
        en: 'Device not authorized',
        zh: '设备未授权'
      },
      filmix_sub_free: {
        ru: 'Бесплатно',
        uk: 'Безкоштовно',
        en: 'Free',
        zh: '免费'
      },
      filmix_sub_days: {
        ru: 'Осталось дней',
        uk: 'Залишилось днів',
        en: 'Days left',
        zh: '剩余天数'
      },
      filmix_max_quality: {
        ru: 'Макс. качество',
        uk: 'Макс. якість',
        en: 'Max quality',
        zh: '最高画质'
      },
      filmix_video_server: {
        ru: 'Видео сервер',
        uk: 'Відео сервер',
        en: 'Video server',
        zh: '视频服务器'
      },
      fxapi_refresh_profile: {
        ru: 'Обновить профиль Filmix',
        uk: 'Оновити профіль Filmix',
        en: 'Refresh Filmix profile',
        zh: '刷新 Filmix 个人资料'
      },
      filmix_pro_until: {
        ru: 'Подписка до',
        uk: 'Підписка до',
        en: 'Subscription until',
        zh: '订阅至'
      },
      filmix_profile_updated: {
        ru: 'Профиль Filmix обновлён',
        uk: 'Профіль Filmix оновлено',
        en: 'Filmix profile updated',
        zh: 'Filmix 个人资料已更新'
      }
    });
    Lampa.Template.add('fxapi_profile_css', '<style>.fxapi-profile{margin:1em 0;padding:1em;background:rgba(255,255,255,.08);border-radius:.6em;line-height:1.35}.fxapi-profile--empty{opacity:.75;padding:1.2em 1em}.fxapi-profile__wrap{display:flex;gap:1em;align-items:center}.fxapi-profile__avatar{width:4.5em;height:4.5em;border-radius:50%;overflow:hidden;background:rgba(0,0,0,.35);flex-shrink:0;display:flex;align-items:center;justify-content:center}.fxapi-profile__avatar img{width:100%;height:100%;object-fit:cover}.fxapi-profile__placeholder{font-size:1.8em;font-weight:600;text-transform:uppercase}.fxapi-profile__title{font-size:1.25em;font-weight:600}.fxapi-profile__login{opacity:.75;font-size:.95em;margin-top:.15em}.fxapi-profile__meta{opacity:.85;font-size:.92em;margin-top:.45em}.fxapi-profile__badge{display:inline-block;margin-bottom:.35em;padding:.15em .55em;border-radius:.3em;background:rgba(255,255,255,.14);font-size:.88em;font-weight:600}</style>');
    $('body').append(Lampa.Template.get('fxapi_profile_css', {}, true));
    Lampa.Template.add('online_prestige_css', "\n        <style>\n        @charset 'UTF-8';.online-prestige{position:relative;-webkit-border-radius:.3em;-moz-border-radius:.3em;border-radius:.3em;background-color:rgba(0,0,0,0.3);display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;will-change:transform}.online-prestige__body{padding:1.2em;line-height:1.3;-webkit-box-flex:1;-webkit-flex-grow:1;-moz-box-flex:1;-ms-flex-positive:1;flex-grow:1;position:relative}@media screen and (max-width:480px){.online-prestige__body{padding:.8em 1.2em}}.online-prestige__img{position:relative;width:13em;-webkit-flex-shrink:0;-ms-flex-negative:0;flex-shrink:0;min-height:8.2em}.online-prestige__img>img{position:absolute;top:0;left:0;width:100%;height:100%;-o-object-fit:cover;object-fit:cover;-webkit-border-radius:.3em;-moz-border-radius:.3em;border-radius:.3em;opacity:0;-webkit-transition:opacity .3s;-o-transition:opacity .3s;-moz-transition:opacity .3s;transition:opacity .3s}.online-prestige__img--loaded>img{opacity:1}@media screen and (max-width:480px){.online-prestige__img{width:7em;min-height:6em}}.online-prestige__folder{padding:1em;-webkit-flex-shrink:0;-ms-flex-negative:0;flex-shrink:0}.online-prestige__folder>svg{width:4.4em !important;height:4.4em !important}.online-prestige__viewed{position:absolute;top:1em;left:1em;background:rgba(0,0,0,0.45);-webkit-border-radius:100%;-moz-border-radius:100%;border-radius:100%;padding:.25em;font-size:.76em}.online-prestige__viewed>svg{width:1.5em !important;height:1.5em !important}.online-prestige__episode-number{position:absolute;top:0;left:0;right:0;bottom:0;display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-box-align:center;-webkit-align-items:center;-moz-box-align:center;-ms-flex-align:center;align-items:center;-webkit-box-pack:center;-webkit-justify-content:center;-moz-box-pack:center;-ms-flex-pack:center;justify-content:center;font-size:2em}.online-prestige__loader{position:absolute;top:50%;left:50%;width:2em;height:2em;margin-left:-1em;margin-top:-1em;background:url(./img/loader.svg) no-repeat center center;-webkit-background-size:contain;-moz-background-size:contain;-o-background-size:contain;background-size:contain}.online-prestige__head,.online-prestige__footer{display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-box-pack:justify;-webkit-justify-content:space-between;-moz-box-pack:justify;-ms-flex-pack:justify;justify-content:space-between;-webkit-box-align:center;-webkit-align-items:center;-moz-box-align:center;-ms-flex-align:center;align-items:center}.online-prestige__timeline{margin:.8em 0}.online-prestige__timeline>.time-line{display:block !important}.online-prestige__title{font-size:1.7em;overflow:hidden;-o-text-overflow:ellipsis;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;line-clamp:1;-webkit-box-orient:vertical}@media screen and (max-width:480px){.online-prestige__title{font-size:1.4em}}.online-prestige__time{padding-left:2em}.online-prestige__info{display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-box-align:center;-webkit-align-items:center;-moz-box-align:center;-ms-flex-align:center;align-items:center}.online-prestige__info>*{overflow:hidden;-o-text-overflow:ellipsis;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:1;line-clamp:1;-webkit-box-orient:vertical}.online-prestige__quality{padding-left:1em;white-space:nowrap}.online-prestige__scan-file{position:absolute;bottom:0;left:0;right:0}.online-prestige__scan-file .broadcast__scan{margin:0}.online-prestige .online-prestige-split{font-size:.8em;margin:0 1em;-webkit-flex-shrink:0;-ms-flex-negative:0;flex-shrink:0}.online-prestige.focus::after{content:'';position:absolute;top:-0.6em;left:-0.6em;right:-0.6em;bottom:-0.6em;-webkit-border-radius:.7em;-moz-border-radius:.7em;border-radius:.7em;border:solid .3em #fff;z-index:-1;pointer-events:none}.online-prestige+.online-prestige{margin-top:1.5em}.online-prestige--folder .online-prestige__footer{margin-top:.8em}.online-prestige-watched{padding:1em}.online-prestige-watched__icon>svg{width:1.5em;height:1.5em}.online-prestige-watched__body{padding-left:1em;padding-top:.1em;display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-flex-wrap:wrap;-ms-flex-wrap:wrap;flex-wrap:wrap}.online-prestige-watched__body>span+span::before{content:' ● ';vertical-align:top;display:inline-block;margin:0 .5em}.online-prestige-rate{display:-webkit-inline-box;display:-webkit-inline-flex;display:-moz-inline-box;display:-ms-inline-flexbox;display:inline-flex;-webkit-box-align:center;-webkit-align-items:center;-moz-box-align:center;-ms-flex-align:center;align-items:center}.online-prestige-rate>svg{width:1.3em !important;height:1.3em !important}.online-prestige-rate>span{font-weight:600;font-size:1.1em;padding-left:.7em}.online-empty{line-height:1.4}.online-empty__title{font-size:2em;margin-bottom:.9em}.online-empty__time{font-size:1.2em;font-weight:300;margin-bottom:1.6em}.online-empty__buttons{display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex}.online-empty__buttons>*+*{margin-left:1em}.online-empty__button{background:rgba(0,0,0,0.3);font-size:1.2em;padding:.5em 1.2em;-webkit-border-radius:.2em;-moz-border-radius:.2em;border-radius:.2em;margin-bottom:2.4em}.online-empty__button.focus{background:#fff;color:black}.online-empty__templates .online-empty-template:nth-child(2){opacity:.5}.online-empty__templates .online-empty-template:nth-child(3){opacity:.2}.online-empty-template{background-color:rgba(255,255,255,0.3);padding:1em;display:-webkit-box;display:-webkit-flex;display:-moz-box;display:-ms-flexbox;display:flex;-webkit-box-align:center;-webkit-align-items:center;-moz-box-align:center;-ms-flex-align:center;align-items:center;-webkit-border-radius:.3em;-moz-border-radius:.3em;border-radius:.3em}.online-empty-template>*{background:rgba(0,0,0,0.3);-webkit-border-radius:.3em;-moz-border-radius:.3em;border-radius:.3em}.online-empty-template__ico{width:4em;height:4em;margin-right:2.4em}.online-empty-template__body{height:1.7em;width:70%}.online-empty-template+.online-empty-template{margin-top:1em}\n        </style>\n    ");
    $('body').append(Lampa.Template.get('online_prestige_css', {}, true));

    function resetTemplates() {
      Lampa.Template.add('online_prestige_full', "<div class=\"online-prestige online-prestige--full selector\">\n            <div class=\"online-prestige__img\">\n                <img alt=\"\">\n                <div class=\"online-prestige__loader\"></div>\n            </div>\n            <div class=\"online-prestige__body\">\n                <div class=\"online-prestige__head\">\n                    <div class=\"online-prestige__title\">{title}</div>\n                    <div class=\"online-prestige__time\">{time}</div>\n                </div>\n\n                <div class=\"online-prestige__timeline\"></div>\n\n                <div class=\"online-prestige__footer\">\n                    <div class=\"online-prestige__info\">{info}</div>\n                    <div class=\"online-prestige__quality\">{quality}</div>\n                </div>\n            </div>\n        </div>");
      Lampa.Template.add('online_does_not_answer', "<div class=\"online-empty\">\n            <div class=\"online-empty__title\" style=\"font-size: 2em; margin-bottom: .9em;\">\n                #{online_balanser_dont_work}\n            </div>\n          <div class=\"online-empty__templates\">\n                <div class=\"online-empty-template\">\n                    <div class=\"online-empty-template__ico\"></div>\n                    <div class=\"online-empty-template__body\"></div>\n                </div>\n                <div class=\"online-empty-template\">\n                    <div class=\"online-empty-template__ico\"></div>\n                    <div class=\"online-empty-template__body\"></div>\n                </div>\n                <div class=\"online-empty-template\">\n                    <div class=\"online-empty-template__ico\"></div>\n                    <div class=\"online-empty-template__body\"></div>\n                </div>\n            </div>\n        </div>");
      Lampa.Template.add('online_prestige_rate', "<div class=\"online-prestige-rate\">\n            <svg width=\"17\" height=\"16\" viewBox=\"0 0 17 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\">\n                <path d=\"M8.39409 0.192139L10.99 5.30994L16.7882 6.20387L12.5475 10.4277L13.5819 15.9311L8.39409 13.2425L3.20626 15.9311L4.24065 10.4277L0 6.20387L5.79819 5.30994L8.39409 0.192139Z\" fill=\"#fff\"></path>\n            </svg>\n            <span>{rate}</span>\n        </div>");
      Lampa.Template.add('online_prestige_folder', "<div class=\"online-prestige online-prestige--folder selector\">\n            <div class=\"online-prestige__folder\">\n                <svg viewBox=\"0 0 128 112\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\">\n                    <rect y=\"20\" width=\"128\" height=\"92\" rx=\"13\" fill=\"white\"></rect>\n                    <path d=\"M29.9963 8H98.0037C96.0446 3.3021 91.4079 0 86 0H42C36.5921 0 31.9555 3.3021 29.9963 8Z\" fill=\"white\" fill-opacity=\"0.23\"></path>\n                    <rect x=\"11\" y=\"8\" width=\"106\" height=\"76\" rx=\"13\" fill=\"white\" fill-opacity=\"0.51\"></rect>\n                </svg>\n            </div>\n            <div class=\"online-prestige__body\">\n                <div class=\"online-prestige__head\">\n                    <div class=\"online-prestige__title\">{title}</div>\n                    <div class=\"online-prestige__time\">{time}</div>\n                </div>\n\n                <div class=\"online-prestige__footer\">\n                    <div class=\"online-prestige__info\">{info}</div>\n                </div>\n            </div>\n        </div>");
    }

    var button = "<div class=\"full-start__button selector view--online\" data-subtitle=\"Lampa Online v".concat(manifest.version, "\">\n        <svg width=\"135\" height=\"147\" viewBox=\"0 0 135 147\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\">\n            <path d=\"M121.5 96.8823C139.5 86.49 139.5 60.5092 121.5 50.1169L41.25 3.78454C23.25 -6.60776 0.750004 6.38265 0.750001 27.1673L0.75 51.9742C4.70314 35.7475 23.6209 26.8138 39.0547 35.7701L94.8534 68.1505C110.252 77.0864 111.909 97.8693 99.8725 109.369L121.5 96.8823Z\" fill=\"currentColor\"/>\n            <path d=\"M63 84.9836C80.3333 94.991 80.3333 120.01 63 130.017L39.75 143.44C22.4167 153.448 0.749999 140.938 0.75 120.924L0.750001 94.0769C0.750002 74.0621 22.4167 61.5528 39.75 71.5602L63 84.9836Z\" fill=\"currentColor\"/>\n        </svg>\n\n        <span>#{title_online}</span>\n    </div>"); // нужна заглушка, а то при страте лампы говорит пусто

    Lampa.Component.add('online_fxapi', component); //то же самое

    resetTemplates();
    Lampa.Listener.follow('full', function (e) {
      if (e.type == 'complite') {
        var btn = $(Lampa.Lang.translate(button));
        btn.on('hover:enter', function () {
          resetTemplates();
          Lampa.Component.add('online_fxapi', component);
          Lampa.Activity.push({
            url: '',
            title: Lampa.Lang.translate('title_online'),
            component: 'online_fxapi',
            search: e.data.movie.title,
            search_one: e.data.movie.title,
            search_two: e.data.movie.original_title,
            movie: e.data.movie,
            page: 1
          });
        });
        e.object.activity.render().find('.view--torrent').after(btn);
      }
    });

    window.fxapi = {
      max_qualitie: 720,
      is_max_qualitie: false
    };

    function checkToken(token) {
      fetchUserProfile(token);
    }

    Lampa.Params.select('fxapi_token', '', '');
    Lampa.Params.select('fxapi_api', {
      '': '#{fxapi_api_auto}',
      'http://filmixapp.vip': 'filmixapp.vip',
      'http://filmixapp.cyou': 'filmixapp.cyou',
      'http://fxapp.biz': 'fxapp.biz'
    }, '');
    Lampa.Params.select('fxapi_proxy', FX_PROXY_DEFAULT, '');

    Lampa.SettingsApi.addComponent({
      component: 'fxapi',
      name: 'Lampa Online / Filmix',
      icon: '<svg height="57" viewBox="0 0 58 57" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 20.3735V45H26.8281V34.1262H36.724V26.9806H26.8281V24.3916C26.8281 21.5955 28.9062 19.835 31.1823 19.835H39V13H26.8281C23.6615 13 20 15.4854 20 20.3735Z" fill="white"/><rect x="2" y="2" width="54" height="53" rx="5" stroke="white" stroke-width="4"/></svg>'
    });

    Lampa.Template.add('settings_fxapi', '<div>\n        <div class="settings-param" data-name="fxapi_profile" data-static="true"></div>\n        <div class="settings-param selector" data-name="fxapi_refresh" data-static="true">\n            <div class="settings-param__name">#{fxapi_refresh_profile}</div>\n        </div>\n        <div class="settings-param selector" data-name="fxapi_proxy" data-type="input" placeholder="https://cors.example.com/">\n            <div class="settings-param__name">#{fxapi_proxy_title}</div>\n            <div class="settings-param__value"></div>\n            <div class="settings-param__descr">#{fxapi_proxy_descr}</div>\n        </div>\n        <div class="settings-param selector" data-name="fxapi_api" data-type="select">\n            <div class="settings-param__name">#{fxapi_api_title}</div>\n            <div class="settings-param__value"></div>\n            <div class="settings-param__descr">#{fxapi_api_descr}</div>\n        </div>\n        <div class="settings-param selector" data-name="fxapi_token" data-type="input" placeholder="#{filmix_param_placeholder}">\n            <div class="settings-param__name">#{filmix_param_add_title}</div>\n            <div class="settings-param__value"></div>\n            <div class="settings-param__descr">#{filmix_param_add_descr}</div>\n        </div>\n        <div class="settings-param selector" data-name="fxapi_add" data-static="true">\n            <div class="settings-param__name">#{filmix_param_add_device}</div>\n        </div>\n    </div>');

    Lampa.Storage.listener.follow('change', function (e) {
      if (e.name == 'fxapi_token') {
        window.fxapi.is_max_qualitie = false;
        if (e.value) checkToken(e.value);
        else {
          Lampa.Storage.set('fxapi_status', {});
          window.fxapi.max_qualitie = 720;
          renderFxProfile();
        }
      }
    });

    Lampa.Settings.listener.follow('open', function (e) {
      if (e.name != 'fxapi') return;

      renderFxProfile();

      var token = getToken();

      if (token) fetchUserProfile(token);

      e.body.find('[data-name="fxapi_refresh"]').unbind('hover:enter').on('hover:enter', function () {
        var refreshToken = getToken();

        if (!refreshToken) {
          Lampa.Noty.show(Lampa.Lang.translate('filmix_nodevice'));
          return;
        }

        fetchUserProfile(refreshToken, function (profile) {
          if (profile) Lampa.Noty.show(Lampa.Lang.translate('filmix_profile_updated'));
        });
      });

      e.body.find('[data-name="fxapi_add"]').unbind('hover:enter').on('hover:enter', function () {
        var network = new Lampa.Reguest();
        var user_code = '';
        var user_token = '';
        var modal = $('<div><div class="broadcast__text">' + Lampa.Lang.translate('modal_text') + '</div><div class="broadcast__device selector" style="text-align: center">' + Lampa.Lang.translate('modal_wait') + '...</div><br><div class="broadcast__scan"><div></div></div></div></div>');

        Lampa.Modal.open({
          title: '',
          html: modal,
          onBack: function () {
            Lampa.Modal.close();
            Lampa.Controller.toggle('settings_component');
            clearInterval(ping_auth);
          },
          onSelect: function () {
            Lampa.Utils.copyTextToClipboard(user_code, function () {
              Lampa.Noty.show(Lampa.Lang.translate('copy_secuses'));
            }, function () {
              Lampa.Noty.show(Lampa.Lang.translate('copy_fail'));
            });
          }
        });

        ping_auth = setInterval(function () {
          network.timeout(5000);
          if (!user_token) return;
          if (!document.body.contains(modal[0])) {
            clearInterval(ping_auth);
            return;
          }

          apiGet(network, 'user_profile', '', user_token, function (json) {
            if (json && json.user_data) {
              Lampa.Modal.close();
              clearInterval(ping_auth);
              Lampa.Storage.set('fxapi_token', user_token);
              e.body.find('[data-name="fxapi_token"] .settings-param__value').text(user_token);
              fetchUserProfile(user_token);
              Lampa.Controller.toggle('settings_component');
            }
          }, function () { });
        }, 2000);

        network.clear();
        network.timeout(REQUEST_TIMEOUT);
        apiGet(network, 'token_request', '', '', function (found) {
          if (found.status == 'ok') {
            user_token = found.code;
            user_code = found.user_code;
            modal.find('.selector').text(user_code);
          } else {
            Lampa.Noty.show(found);
          }
        }, function (a, c) {
          Lampa.Noty.show(network.errorDecode(a, c));
        });
      });
    });

    apiGet(new Lampa.Reguest(), 'check_update', '', '', function (json) {
      if (json && /^\d+(\.\d+){1,3}$/.test(json.version)) Lampa.Storage.set('fxapi_apk', json.version);
    });

    var token = getToken();
    if (token) checkToken(token);

    if (Lampa.Manifest.app_digital >= 177) {
      Lampa.Storage.sync('online_choice_fxapi', 'object_object');
    }
  }

  if (Lampa.Manifest.app_digital >= 155) {
    if (window.appready) startPlugin();
    else {
      Lampa.Listener.follow('app', function (e) {
        if (e.type === 'ready') startPlugin();
      });
    }
  }

})();
