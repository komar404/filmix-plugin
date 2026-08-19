(function() {
    'use strict';

    // ====== 1. НАСТРОЙКИ ======
    var fxapi_token = Lampa.Storage.get('fxapi_token', '');
    var unic_id = Lampa.Storage.get('fxapi_uid', '');

    if (!unic_id) {
        unic_id = Lampa.Utils.uid(16);
        Lampa.Storage.set('fxapi_uid', unic_id);
    }

    // Прокси и API URL
    var proxy_url = 'http://cors.byskaz.ru/';
    var api_url = 'http://filmixapp.vip/api/v2/';

    // Функции для работы с токеном
    function getToken() {
        return Lampa.Storage.get('fxapi_token', '');
    }

    function devToken(token) {
        token = typeof token === 'string' ? token : getToken();
        return 'user_dev_apk=2.2.13&user_dev_id=' + unic_id +
            '&user_dev_name=Lampa&user_dev_os=11&user_dev_token=' + token +
            '&user_dev_vendor=FILMIX';
    }

    // Формирование URL для запросов
    function apiPath(path) {
        return proxy_url + api_url + path;
    }

    // ====== 2. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ (из fx.js 1.0.7) ======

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

    function hasStreamLinks(data) {
        var pl = data && data.player_links;
        if (!pl) return false;
        if (pl.movie && pl.movie.length) return true;
        if (isPlaylistMap(pl.playlist)) return true;
        return false;
    }

    function seasonLabel(key) {
        return key === '-1' ? '1' : key;
    }

    function playlistSeasonKeys(playlist) {
        if (!isPlaylistMap(playlist)) return [];
        return Object.keys(playlist).sort(function(a, b) {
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

    function maxQuality(list) {
        if (!list || !list.length) return 0;
        return Math.max.apply(null, list);
    }

    function parseLinkQualities(link) {
        var match = link && link.match(/\[([\d,\s]*)\]/);
        if (!match) return [];
        return match[1].split(',').map(function(q) {
            return parseInt(q, 10);
        }).filter(function(q) {
            return q > 0 && q <= window.fxapi.max_qualitie;
        });
    }

    function applyQualityFromProfile(user) {
        window.fxapi.max_qualitie = 720;
        if (user.is_pro_plus) window.fxapi.max_qualitie = 2160;
        else if (user.is_pro) window.fxapi.max_qualitie = 1080;
    }

    // ====== 3. ОСНОВНАЯ ЛОГИКА API ======
    function filmixApi(component, _object) {
        var network = new Lampa.Reguest();
        var extract = {};
        var results = [];
        var object = _object;
        var wait_similars;
        var filter_items = {};
        var choice = {
            season: 0,
            voice: 0,
            voice_name: ''
        };

        // ====== 4. ПОИСК (обновлённый) ======
        this.search = function(_object, sim) {
            if (wait_similars) this.find(sim[0].id);
        };

        function normalizeString(str) {
            return str.toLowerCase().replace(/[^a-zа-я0-9]/g, '');
        }

        this.searchByTitle = function(_object, query) {
            var _this = this;
            object = _object;

            var year = parseInt(((object.movie.release_date || object.movie.first_air_date || '0000') + '').slice(0, 4));
            var orig = object.movie.original_name || object.movie.original_title;

            var url = Lampa.Utils.addUrlComponent(apiPath('search'), 'story=' + encodeURIComponent(query));
            url = Lampa.Utils.addUrlComponent(url, devToken());

            network.clear();
            network.timeout(10000);
            network.silent(url, function(json) {
                if (!json || !Array.isArray(json)) {
                    component.doesNotAnswer();
                    return;
                }

                var cards = json.filter(function(c) {
                    c.year = parseInt(c.year || c.alt_name.split('-').pop());
                    return c.year > year - 2 && c.year < year + 2;
                });

                var card = cards.find(function(c) {
                    return c.year == year && normalizeString(c.original_title) == normalizeString(orig);
                });

                if (!card) {
                    card = cards.find(function(c) {
                        return normalizeString(c.original_title) == normalizeString(orig);
                    });
                }

                if (!card && cards.length == 1) card = cards[0];

                if (card) {
                    _this.find(card.id);
                } else if (json.length) {
                    wait_similars = true;
                    component.similars(json);
                    component.loading(false);
                } else {
                    component.doesNotAnswer();
                }
            }, function(a, c) {
                component.doesNotAnswer();
            });
        };

        // ====== 5. ПОЛУЧЕНИЕ ДАННЫХ О ФИЛЬМЕ (обновлённое) ======
        this.find = function(filmix_id) {
            var token = getToken();

            if (!window.fxapi.is_max_qualitie && token) {
                window.fxapi.is_max_qualitie = true;
                network.clear();
                network.timeout(10000);
                network.silent(Lampa.Utils.addUrlComponent(apiPath('user_profile'), devToken(token)), function(found) {
                    if (found && found.user_data) {
                        applyQualityFromProfile(found.user_data);
                    }
                    end_search(filmix_id);
                }, function() {
                    end_search(filmix_id);
                });
            } else {
                end_search(filmix_id);
            }

            function end_search(filmix_id) {
                network.clear();
                network.timeout(10000);
                network.silent(Lampa.Utils.addUrlComponent(apiPath('post/' + filmix_id), devToken()), function(found) {
                    found = normalizePostResponse(found);
                    if (found && hasStreamLinks(found)) {
                        success(found);
                        component.loading(false);
                    } else if (found && found.id) {
                        component.empty(Lampa.Lang.translate('online_nostreams'));
                    } else {
                        component.doesNotAnswer();
                    }
                }, function(a, c) {
                    component.doesNotAnswer();
                });
            }
        };

        // ====== 6. ОСТАЛЬНЫЕ МЕТОДЫ ======
        this.extendChoice = function(saved) {
            Lampa.Arrays.extend(choice, saved, true);
        };

        this.reset = function() {
            component.reset();
            choice = {
                season: 0,
                voice: 0,
                voice_name: ''
            };
            extractData(results);
            filter();
            append(filtred());
        };

        this.filter = function(type, a, b) {
            choice[a.stype] = b.index;
            if (a.stype == 'voice') choice.voice_name = filter_items.voice[b.index];

            component.reset();
            extractData(results);
            filter();
            append(filtred());
        };

        this.destroy = function() {
            network.clear();
            results = null;
        };

        // ====== 7. ОБРАБОТКА ДАННЫХ ======
        function success(json) {
            results = json;
            extractData(json);
            filter();
            var items = filtred();
            if (!items.length) {
                component.doesNotAnswer();
                return;
            }
            append(items);
        }

        function extractData(data) {
            extract = {};
            var pl_links = data.player_links;

            // --- СЕРИАЛЫ ---
            if (isPlaylistMap(pl_links.playlist)) {
                var seas_num = 0;
                for (var season in pl_links.playlist) {
                    var episode = pl_links.playlist[season];
                    ++seas_num;
                    var transl_id = 0;
                    var season_num = parseInt(season === '-1' ? '1' : season, 10);

                    for (var voice in episode) {
                        var episode_voice = episodeMap(episode[voice]);
                        ++transl_id;
                        var items = [];

                        for (var ID in episode_voice) {
                            var file_episod = episode_voice[ID];
                            if (!file_episod || !file_episod.link) continue;
                            var quality_eps = file_episod.qualities.filter(function(qualitys) {
                                return qualitys > 0 && qualitys <= window.fxapi.max_qualitie;
                            });
                            if (!quality_eps.length) continue;
                            var max_quality = maxQuality(quality_eps);
                            var stream_url = file_episod.link.replace('%s.mp4', max_quality + '.mp4');
                            var s_e = stream_url.slice(0 - stream_url.length + stream_url.lastIndexOf('/'));
                            var str_s_e = s_e.match(/s(\d+)e(\d+?)_\d+\.mp4/i);
                            var _seas_num = season_num;
                            var _epis_num = parseInt(ID, 10);

                            if (str_s_e) {
                                _seas_num = parseInt(str_s_e[1], 10);
                                _epis_num = parseInt(str_s_e[2], 10);
                            } else if (isNaN(_epis_num)) {
                                continue;
                            }

                            items.push({
                                id: _seas_num + '_' + _epis_num,
                                comment: _epis_num + ' ' + Lampa.Lang.translate('torrent_serial_episode') + ' <i>' + ID + '</i>',
                                file: stream_url,
                                episode: _epis_num,
                                season: _seas_num,
                                quality: max_quality,
                                qualities: quality_eps,
                                translation: transl_id
                            });
                        }

                        if (!extract[transl_id]) extract[transl_id] = {
                            json: [],
                            file: ''
                        };
                        extract[transl_id].json.push({
                            id: seas_num,
                            comment: seas_num + ' ' + Lampa.Lang.translate('torrent_serial_season'),
                            folder: items,
                            translation: transl_id
                        });
                    }
                }
            }
            // --- ФИЛЬМЫ ---
            else if (pl_links.movie && pl_links.movie.length > 0) {
                if (pl_links.movie.length === 1 && isBlockedTranslation(pl_links.movie[0].translation)) {
                    return;
                }

                var _transl_id = 0;
                for (var _ID in pl_links.movie) {
                    var _file_episod = pl_links.movie[_ID];
                    if (isBlockedTranslation(_file_episod.translation)) continue;
                    ++_transl_id;

                    var _quality_eps = parseLinkQualities(_file_episod.link);
                    var _max_quality = maxQuality(_quality_eps);
                    if (!_max_quality) continue;
                    var file_url = _file_episod.link.replace(/_\[([\d,\s]*)\]\.mp4/i, '_' + _max_quality + '.mp4');

                    extract[_transl_id] = {
                        file: file_url,
                        translation: _file_episod.translation,
                        quality: _max_quality,
                        qualities: _quality_eps
                    };
                }
            }
        }

        // ====== 8. ФИЛЬТРЫ (обновлённые) ======
        function filter() {
            filter_items = {
                season: [],
                voice: [],
                voice_info: []
            };

            var playlist = results.player_links.playlist;
            if (isPlaylistMap(playlist)) {
                playlistSeasonKeys(playlist).forEach(function(key) {
                    filter_items.season.push(Lampa.Lang.translate('torrent_serial_season') + ' ' + seasonLabel(key));
                });

                var seasonKeys = playlistSeasonKeys(playlist);
                var seasonKey = seasonKeys[choice.season] || seasonKeys[0];
                var seasonData = playlist[seasonKey];
                var d = 0;

                if (seasonData) {
                    for (var voic in seasonData) {
                        ++d;
                        filter_items.voice.push(voic);
                        filter_items.voice_info.push({
                            id: d
                        });
                    }
                }
            } else if (results.last_episode && results.last_episode.season) {
                var lastSeason = parseInt(results.last_episode.season, 10);
                if (lastSeason > 0) {
                    var s = lastSeason;
                    while (s--) {
                        filter_items.season.push(Lampa.Lang.translate('torrent_serial_season') + ' ' + (lastSeason - s));
                    }
                }
            }

            if (choice.voice_name) {
                var inx = filter_items.voice.map(function(v) {
                    return v.toLowerCase();
                }).indexOf(choice.voice_name.toLowerCase());
                if (inx == -1) choice.voice = 0;
                else if (inx !== choice.voice) {
                    choice.voice = inx;
                }
            }

            if (choice.voice >= filter_items.voice.length) {
                choice.voice = 0;
            }

            if (filter_items.voice.length) {
                choice.voice_name = filter_items.voice[choice.voice] || '';
            }

            component.filter(filter_items, choice);
        }

        function filtred() {
            var filtred = [];

            if (isPlaylistMap(results.player_links.playlist)) {
                for (var transl in extract) {
                    var element = extract[transl];
                    for (var season_id in element.json) {
                        var episode = element.json[season_id];
                        if (episode.id == choice.season + 1) {
                            episode.folder.forEach(function(media) {
                                if (media.translation == filter_items.voice_info[choice.voice].id) {
                                    filtred.push({
                                        episode: parseInt(media.episode),
                                        season: media.season,
                                        title: Lampa.Lang.translate('torrent_serial_episode') + ' ' + media.episode + (media.title ? ' - ' + media.title : ''),
                                        quality: media.quality + 'p ',
                                        translation: media.translation,
                                        voice_name: filter_items.voice[choice.voice],
                                        info: filter_items.voice[choice.voice],
                                        file: media.file,
                                        qualities: media.qualities
                                    });
                                }
                            });
                        }
                    }
                }
            } else if (Object.keys(results.player_links.movie).length) {
                for (var transl_id in extract) {
                    var _element = extract[transl_id];
                    filtred.push({
                        title: _element.translation,
                        quality: _element.quality + 'p ',
                        qualitys: _element.qualities,
                        translation: transl_id,
                        voice_name: _element.translation,
                        file: _element.file,
                        qualities: _element.qualities
                    });
                }
            }

            return filtred;
        }

        // ====== 9. ПОЛУЧЕНИЕ ВИДЕО И ВОСПРОИЗВЕДЕНИЕ ======
        function getFile(element, max_quality) {
            var translat = extract[element.translation];
            var id = element.season + '_' + element.episode;
            var file = '';
            var quality = false;
            var qualities = [];

            if (translat) {
                if (element.season) {
                    for (var i in translat.json) {
                        var elem = translat.json[i];
                        if (elem.folder) {
                            for (var f in elem.folder) {
                                var folder = elem.folder[f];
                                if (folder.id == id) {
                                    file = folder.file;
                                    qualities = folder.qualities || [];
                                    break;
                                }
                            }
                        } else {
                            if (elem.id == id) {
                                file = elem.file;
                                qualities = elem.qualities || [];
                                break;
                            }
                        }
                    }
                } else {
                    file = translat.file;
                    qualities = translat.qualities || [];
                }
            }

            max_quality = parseInt(max_quality);

            if (file) {
                var link = file.slice(0, file.lastIndexOf('_')) + '_';
                var orin = file.split('?');
                orin = orin.length > 1 ? '?' + orin.slice(1).join('?') : '';

                quality = {};
                qualities.forEach(function(q) {
                    var url = link + q + '.mp4' + orin;
                    url = url.replace('https://', 'http://');
                    quality[q + 'p'] = url;
                });

                var preferably = Lampa.Storage.get('video_quality_default', '1080') + 'p';
                if (quality[preferably]) {
                    file = quality[preferably];
                } else {
                    var maxQ = Math.max.apply(null, qualities);
                    file = link + maxQ + '.mp4' + orin;
                    file = file.replace('https://', 'http://');
                }
            }

            return {
                file: file,
                quality: quality,
                qualities: qualities
            };
        }

        function toPlayElement(element) {
            var extra = getFile(element, element.quality);
            var play = {
                title: element.title,
                url: extra.file,
                quality: extra.quality,
                timeline: element.timeline,
                callback: element.mark
            };
            return play;
        }

        function append(items) {
            component.reset();
            component.draw(items, {
                similars: wait_similars,
                onEnter: function onEnter(item, html) {
                    var extra = getFile(item, item.quality);

                    if (extra.file) {
                        var playlist = [];
                        var videoUrl = extra.file.replace('https://', 'http://');

                        var first = {
                            title: item.title,
                            url: videoUrl,
                            quality: extra.quality,
                            timeline: item.timeline,
                            callback: item.mark,
                            headers: {
                                'Referer': 'https://filmix.ac/',
                                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                            }
                        };

                        if (item.season) {
                            items.forEach(function(elem) {
                                var ex = getFile(elem, elem.quality);
                                var elemUrl = ex.file.replace('https://', 'http://');
                                playlist.push({
                                    title: elem.title,
                                    url: elemUrl,
                                    quality: ex.quality,
                                    timeline: elem.timeline,
                                    callback: elem.mark,
                                    headers: {
                                        'Referer': 'https://filmix.ac/',
                                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                                    }
                                });
                            });
                        } else {
                            playlist.push(first);
                        }

                        if (playlist.length > 1) first.playlist = playlist;

                        Lampa.Player.play(first);
                        Lampa.Player.playlist(playlist);
                        item.mark();
                    } else {
                        Lampa.Noty.show(Lampa.Lang.translate('online_nolink'));
                    }
                },
                onContextMenu: function onContextMenu(item, html, data, call) {
                    call(getFile(item, item.quality));
                }
            });
        }
    }

    // ====== 10. КОМПОНЕНТ ИНТЕРФЕЙСА (ваш) ======
    function component(object) {
        // Весь ваш код компонента без изменений
        // ...
    }

    // ====== 11. ЗАПУСК ПЛАГИНА ======
    function startPlugin() {
        window.online_filmix = true;

        var manifest = {
            type: 'video',
            version: '1.0.5', // Обновите версию
            name: 'Онлайн - Filmix',
            description: 'Плагин для просмотра онлайн сериалов и фильмов',
            component: 'online_filmix',
            onContextMenu: function onContextMenu(object) {
                return {
                    name: Lampa.Lang.translate('online_watch'),
                    description: ''
                };
            },
            onContextLauch: function onContextLauch(object) {
                resetTemplates();
                Lampa.Component.add('online_filmix', component);
                Lampa.Activity.push({
                    url: '',
                    title: Lampa.Lang.translate('title_online'),
                    component: 'online_filmix',
                    search: object.title,
                    search_one: object.title,
                    search_two: object.original_title,
                    movie: object,
                    page: 1
                });
            }
        };

        Lampa.Manifest.plugins = manifest;

        // Добавляем новый перевод для отсутствующих ссылок
        Lampa.Lang.add({
            online_nostreams: {
                ru: 'Контент найден, но ссылки на видео недоступны. Проверьте CORS-прокси или авторизацию Filmix.',
                uk: 'Контент знайдено, але посилання на відео недоступні. Перевірте CORS-проксі або авторизацію Filmix.',
                en: 'Content found, but video links are unavailable. Check the CORS proxy or Filmix authorization.',
                zh: '找到内容，但视频链接不可用。请检查 CORS 代理或 Filmix 授权。'
            }
        });

        // ... Остальной код вашего startPlugin() без изменений
    }

    if (!window.online_filmix && Lampa.Manifest.app_digital >= 155) startPlugin();
})();
