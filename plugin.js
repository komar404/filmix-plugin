(function () {
    'use strict';

    if (window.online_filmix_grid) return;
    window.online_filmix_grid = true;

    console.log('[FilmixGrid] plugin.js loaded');

    // ============================================================
    // 1. КОНСТАНТЫ И АВТОРИЗАЦИЯ
    // ============================================================
    var FX_PROXY_DEFAULT = 'https://cors.jacred.stream/';
    var REQUEST_TIMEOUT = 10000;
    var HOST_TIMEOUT = 4000;
    var API_HOSTS = ['http://filmixapp.cyou', 'http://fxapp.biz', 'http://filmixapp.vip'];
    var APK_DEFAULT = '2.2.13';

    var unic_id = Lampa.Storage.get('fxapi_uid', '');
    if (!unic_id) {
        unic_id = Lampa.Utils.uid(16);
        Lampa.Storage.set('fxapi_uid', unic_id);
    }

    function getToken() {
        return Lampa.Storage.get('fxapi_token', '');
    }

    function devToken(token) {
        token = typeof token === 'string' ? token : getToken();
        return 'app_lang=ru_RU&user_dev_apk=' + encodeURIComponent(Lampa.Storage.get('fxapi_apk', APK_DEFAULT)) +
            '&user_dev_id=' + unic_id +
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

    function apiGet(network, path, query, token, ok, fail) {
        var hosts = apiHosts();
        var i = 0;
        (function next() {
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

    // ============================================================
    // 2. УТИЛИТЫ РАЗБОРА
    // ============================================================
    function normalizeString(str) {
        return (str || '').toLowerCase().replace(/[^a-zа-я0-9]/g, '');
    }

    function isPlaylistMap(playlist) {
        return playlist && !Array.isArray(playlist) && Object.keys(playlist).length > 0;
    }

    function playlistSeasonKeys(playlist) {
        if (!isPlaylistMap(playlist)) return [];
        return Object.keys(playlist).sort(function (a, b) {
            return parseInt(a, 10) - parseInt(b, 10);
        });
    }

    function seasonLabel(key) {
        return key === '-1' ? '1' : key;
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

    function normalizeStreamQualities(list) {
        var cap = (window.fxapi && window.fxapi.max_qualitie) || 720;
        var seen = {};
        var out = [];
        (list || []).forEach(function (q) {
            q = parseInt(q, 10);
            if (q > 0 && q <= cap && !seen[q]) {
                seen[q] = true;
                out.push(q);
            }
        });
        return out.sort(function (a, b) { return b - a; });
    }

    function parseEpisodeNumbers(link, seasonNum, episodeId) {
        var episodeNum = parseInt(episodeId, 10);
        var season = seasonNum;
        var match = (link || '').slice(link.lastIndexOf('/') + 1).match(/s(\d+)e(\d+?)_\d+\.mp4/i);
        if (match) {
            season = parseInt(match[1], 10);
            episodeNum = parseInt(match[2], 10);
        } else if (isNaN(episodeNum)) {
            return null;
        }
        return { season: season, episode: episodeNum };
    }

    function buildCatalog(data) {
        var catalog = { type: 'empty', seasonKeys: [], voicesBySeason: {}, episodes: {}, movies: [] };
        var pl = data.player_links;

        if (isPlaylistMap(pl.playlist)) {
            catalog.type = 'series';
            catalog.seasonKeys = playlistSeasonKeys(pl.playlist);

            catalog.seasonKeys.forEach(function (seasonKey) {
                var voices = pl.playlist[seasonKey];
                var voiceNames = [];
                var voiceMap = {};

                for (var voiceName in voices) {
                    voiceNames.push(voiceName);
                    voiceMap[voiceName] = {};
                    var episodes = episodeMap(voices[voiceName]);

                    for (var episodeId in episodes) {
                        var file = episodes[episodeId];
                        if (!file || !file.link) continue;

                        var declared = normalizeStreamQualities(file.qualities);
                        if (!declared.length) continue;

                        var numbers = parseEpisodeNumbers(
                            file.link.replace('%s.mp4', declared[0] + '.mp4'),
                            parseInt(seasonKey === '-1' ? '1' : seasonKey, 10),
                            episodeId
                        );
                        if (!numbers) continue;

                        voiceMap[voiceName][numbers.episode] = {
                            seasonKey: seasonKey,
                            voiceName: voiceName,
                            season: numbers.season,
                            episode: numbers.episode,
                            linkTemplate: file.link,
                            qualities: declared
                        };
                    }
                }
                catalog.voicesBySeason[seasonKey] = voiceNames;
                catalog.episodes[seasonKey] = voiceMap;
            });
        } else if (pl.movie && pl.movie.length) {
            catalog.type = 'movie';
            pl.movie.forEach(function (movieFile) {
                if (!movieFile || !movieFile.link) return;
                if (movieFile.translation && /заблокировано/i.test(movieFile.translation)) return;

                var qMatch = movieFile.link.match(/\[([\d,\s]*)\]/);
                var qList = qMatch ? qMatch[1].split(',').map(function (q) { return parseInt(q, 10); }) : [];
                var qualities = normalizeStreamQualities(qList);
                if (!qualities.length) return;

                catalog.movies.push({
                    translation: movieFile.translation || 'Фильм',
                    linkTemplate: movieFile.link.replace(/_\[([\d,\s]*)\]\.mp4/i, '_%s.mp4'),
                    qualities: qualities
                });
            });
        }
        return catalog;
    }

    // ============================================================
    // 3. КОМПОНЕНТ
    // ============================================================
    function FilmixGridComponent(object) {
        var network = new Lampa.Reguest();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var files = new Lampa.Explorer(object);
        var filter = new Lampa.Filter(object);
        var catalog = null;
        var currentSeason = 0;
        var currentVoice = '';
        var lastFocused;

        this.create = function () { return this.render(); };

        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), files.render());
                    Lampa.Controller.collectionFocus(lastFocused || false, scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () { Navigator.move('down'); },
                right: function () {
                    if (Navigator.canmove('right')) Navigator.move('right');
                    else filter.show(Lampa.Lang.translate('title_filter'), 'filter');
                },
                left: function () {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                back: this.back
            });
            Lampa.Controller.toggle('content');
            this.search();
        };

        this.search = function () {
            var _this = this;
            this.activity.loader(true);
            var query = object.search || object.movie.original_title || object.movie.title;
            var year = parseInt(((object.movie.release_date || object.movie.first_air_date || '0000') + '').slice(0, 4));

            console.log('[FilmixGrid] searching:', query);

            apiGet(network, 'search', 'story=' + encodeURIComponent(query), undefined, function (json) {
                if (!json || !Array.isArray(json) || !json.length) {
                    _this.doesNotAnswer();
                    return;
                }
                var card = json.find(function (c) {
                    c.year = parseInt(c.year || (c.alt_name || '').split('-').pop());
                    return c.year === year && normalizeString(c.original_title) === normalizeString(object.movie.original_title);
                }) || json[0];
                if (card) _this.loadPost(card.id);
                else _this.doesNotAnswer();
            }, function () {
                _this.doesNotAnswer();
            });
        };

        this.loadPost = function (id) {
            var _this = this;
            console.log('[FilmixGrid] loading post:', id);
            apiGet(network, 'post/' + id, '', undefined, function (found) {
                var hasSeries = found && found.player_links && isPlaylistMap(found.player_links.playlist);
                var hasMovie = found && found.player_links && found.player_links.movie && found.player_links.movie.length;
                if (!hasSeries && !hasMovie) {
                    _this.doesNotAnswer();
                    return;
                }
                catalog = buildCatalog(found);
                console.log('[FilmixGrid] catalog built:', catalog.type, 'seasons:', catalog.seasonKeys.length, 'movies:', catalog.movies.length);
                _this.buildFilter();
                _this.renderGrid();
                _this.activity.loader(false);
                _this.activity.toggle();
            }, function () {
                _this.doesNotAnswer();
            });
        };

        this.buildFilter = function () {
            var _this = this;
            if (!catalog || catalog.type !== 'series') {
                filter.set('filter', []);
                return;
            }

            var seasonItems = catalog.seasonKeys.map(function (key, i) {
                return { title: Lampa.Lang.translate('torrent_serial_season') + ' ' + seasonLabel(key), index: i };
            });

            var voices = catalog.voicesBySeason[catalog.seasonKeys[currentSeason]] || [];
            var groups = {};
            voices.forEach(function (voice) {
                var kind = getVoiceKind(voice);
                if (!groups[kind]) groups[kind] = { title: getVoiceKindTitle(kind), items: [] };
                groups[kind].items.push({ title: voice, index: voices.indexOf(voice) });
            });

            var voiceItems = [];
            Object.keys(groups).forEach(function (kind) {
                voiceItems.push({ title: groups[kind].title, items: groups[kind].items });
            });
            if (!voiceItems.length) {
                voiceItems = voices.map(function (v, i) { return { title: v, index: i }; });
            }

            filter.set('filter', [
                {
                    title: Lampa.Lang.translate('torrent_serial_season'),
                    subtitle: seasonItems[currentSeason] ? seasonItems[currentSeason].title : '',
                    items: seasonItems,
                    stype: 'season'
                },
                {
                    title: Lampa.Lang.translate('torrent_parser_voice'),
                    subtitle: currentVoice || voices[0] || '',
                    items: voiceItems,
                    stype: 'voice'
                },
                { title: Lampa.Lang.translate('torrent_parser_reset'), reset: true }
            ]);

            filter.onSelect = function (type, a, b) {
                if (type !== 'filter') return;
                if (a.reset) {
                    currentSeason = 0;
                    currentVoice = '';
                } else if (a.stype === 'season') {
                    currentSeason = b.index;
                    var newVoices = catalog.voicesBySeason[catalog.seasonKeys[currentSeason]] || [];
                    currentVoice = newVoices[0] || '';
                } else if (a.stype === 'voice') {
                    currentVoice = a.items[b.index].title;
                }
                _this.buildFilter();
                _this.renderGrid();
            };
        };

        function getVoiceKind(name) {
            if (/дубляж|дублирован|\bdub\b/i.test(name)) return 'dub';
            if (/многоголос|\bmvo\b/i.test(name)) return 'mvo';
            if (/двухголос|\bdvo\b/i.test(name)) return 'dvo';
            if (/авторск|одноголос|\bavo\b/i.test(name)) return 'avo';
            if (/оригинал|original/i.test(name)) return 'orig';
            if (/субтитр|sub/i.test(name)) return 'sub';
            return 'other';
        }
        function getVoiceKindTitle(kind) {
            var map = { dub: 'Дубляж', mvo: 'Многоголосый', dvo: 'Двухголосый', avo: 'Авторский', orig: 'Оригинал', sub: 'Субтитры', other: 'Другие' };
            return map[kind] || 'Перевод';
        }

        this.renderGrid = function () {
            var _this = this;
            scroll.clear();
            if (!catalog) {
                this.doesNotAnswer();
                return;
            }

            // ----- Фильмы -----
            if (catalog.type === 'movie') {
                if (!catalog.movies.length) {
                    this.doesNotAnswer();
                    return;
                }
                var movieGrid = $('<div class="category-full mapping--grid cols--4"></div>');
                catalog.movies.forEach(function (movie) {
                    var maxQ = normalizeStreamQualities(movie.qualities)[0] || 0;
                    var html = '<div class="full-episode selector">' +
                        '<div class="full-episode__img"><div class="full-episode__num">&#9654;</div></div>' +
                        '<div class="full-episode__title">' + movie.translation + '</div>' +
                        '<div class="full-episode__quality">' + (maxQ ? maxQ + 'p' : '') + '</div>' +
                        '</div>';
                    var card = $(html);
                    card.on('hover:enter', function () { _this.playMovie(movie, maxQ); })
                        .on('hover:focus', function (e) { lastFocused = e.target; scroll.update($(e.target), true); });
                    movieGrid.append(card);
                });
                scroll.append(movieGrid);
                Lampa.Controller.enable('content');
                return;
            }

            // ----- Сериалы -----
            var seasonKey = catalog.seasonKeys[currentSeason];
            var voice = currentVoice || (catalog.voicesBySeason[seasonKey] || [])[0];
            var episodes = (catalog.episodes[seasonKey] && catalog.episodes[seasonKey][voice]) || {};

            if (!Object.keys(episodes).length) {
                this.doesNotAnswer();
                return;
            }

            var grid = $('<div class="category-full mapping--grid cols--6"></div>');
            Object.keys(episodes).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); }).forEach(function (epNum) {
                var ep = episodes[epNum];
                var maxQ = normalizeStreamQualities(ep.qualities)[0] || 0;
                var numStr = ('0' + ep.episode).slice(-2);
                var html = '<div class="full-episode selector">' +
                    '<div class="full-episode__img"><div class="full-episode__num">' + numStr + '</div></div>' +
                    '<div class="full-episode__title">Серия ' + ep.episode + '</div>' +
                    '<div class="full-episode__quality">' + (maxQ ? maxQ + 'p' : '') + '</div>' +
                    '</div>';
                var card = $(html);
                card.on('hover:enter', function () { _this.playEpisode(ep, maxQ); })
                    .on('hover:focus', function (e) { lastFocused = e.target; scroll.update($(e.target), true); });
                grid.append(card);
            });
            scroll.append(grid);
            Lampa.Controller.enable('content');
        };

        this.playEpisode = function (ep, quality) {
            var qualities = normalizeStreamQualities(ep.qualities);
            var playQuality = quality && qualities.indexOf(quality) !== -1 ? quality : qualities[0];
            if (!playQuality) {
                Lampa.Noty.show(Lampa.Lang.translate('online_nolink') || 'Нет ссылки');
                return;
            }
            var file = ep.linkTemplate.replace('%s.mp4', playQuality + '.mp4');
            Lampa.Player.play({ title: 'Серия ' + ep.episode, url: file, quality: playQuality });
        };

        this.playMovie = function (movie, quality) {
            var qualities = normalizeStreamQualities(movie.qualities);
            var playQuality = quality && qualities.indexOf(quality) !== -1 ? quality : qualities[0];
            if (!playQuality) {
                Lampa.Noty.show(Lampa.Lang.translate('online_nolink') || 'Нет ссылки');
                return;
            }
            var file = movie.linkTemplate.replace('%s.mp4', playQuality + '.mp4');
            Lampa.Player.play({ title: movie.translation, url: file, quality: playQuality });
        };

        this.doesNotAnswer = function () {
            scroll.clear();
            var html = Lampa.Template.get('online_does_not_answer', {});
            scroll.append(html);
            this.activity.loader(false);
            this.activity.toggle();
        };

        this.back = function () { Lampa.Activity.backward(); };
        this.pause = function () {};
        this.stop = function () {};
        this.destroy = function () {
            network.clear();
            files.destroy();
            scroll.destroy();
        };
        this.render = function () { return files.render(); };
    }

    // ============================================================
    // 4. ЗАПУСК
    // ============================================================
    function startPlugin() {
        console.log('[FilmixGrid] startPlugin()');

        window.fxapi = window.fxapi || { max_qualitie: 720, is_max_qualitie: false };

        // Переводы — до манифеста
        Lampa.Lang.add({
            online_watch: {
                ru: 'Смотреть онлайн',
                en: 'Watch online',
                uk: 'Дивитися онлайн'
            },
            online_nolink: {
                ru: 'Не удалось извлечь ссылку',
                en: 'Failed to fetch link'
            }
        });

        var manifest = {
            type: 'video',
            version: '1.0.2-grid',
            name: 'Filmix (Grid UI)',
            description: 'Filmix с сеткой серий и группировкой переводов',
            component: 'filmix_grid',
            onContextMenu: function (card) {
                return {
                    name: Lampa.Lang.translate('online_watch') || 'Смотреть онлайн',
                    description: ''
                };
            },
            onContextLauch: function (card) {
                console.log('[FilmixGrid] onContextLauch');
                Lampa.Component.add('filmix_grid', FilmixGridComponent);
                Lampa.Activity.push({
                    url: '',
                    title: Lampa.Lang.translate('online_watch') || 'Онлайн',
                    component: 'filmix_grid',
                    search: card.title,
                    movie: card,
                    page: 1
                });
            }
        };

        Lampa.Manifest.plugins = manifest;

        // CSS
        Lampa.Template.add('filmix_grid_css', '<style>' +
            '.mapping--grid.cols--6 { display: grid; grid-template-columns: repeat(6, 1fr); gap: 1em; }' +
            '.mapping--grid.cols--4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 1em; }' +
            '.full-episode { background: rgba(255,255,255,.08); border-radius: .5em; padding: .5em; cursor: pointer; }' +
            '.full-episode__img { height: 6em; background: rgba(0,0,0,.3); border-radius: .3em; display: flex; align-items: center; justify-content: center; }' +
            '.full-episode__num { font-size: 2em; font-weight: 600; }' +
            '.full-episode__title { margin-top: .5em; font-size: .9em; text-align: center; }' +
            '.full-episode__quality { font-size: .8em; opacity: .8; text-align: center; }' +
            '.full-episode.focus { outline: 2px solid #fff; }' +
            '</style>');
        $('body').append(Lampa.Template.get('filmix_grid_css', {}, true));

        console.log('[FilmixGrid] manifest registered, menu should appear');
    }

    // Загрузка после готовности приложения
    if (window.appready) {
        startPlugin();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') startPlugin();
        });
        // Резервный запуск на случай, если событие 'ready' не сработает
        setTimeout(function () {
            if (!window.online_filmix_grid_started) {
                window.online_filmix_grid_started = true;
                if (!window.Lampa.Manifest.plugins || !window.Lampa.Manifest.plugins.component) {
                    startPlugin();
                }
            }
        }, 5000);
    }
})();
