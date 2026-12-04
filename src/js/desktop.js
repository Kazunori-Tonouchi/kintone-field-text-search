/*
 * フィールド指定テキスト検索 - 一覧画面
 */
(function (PLUGIN_ID) {
  'use strict';

  var Q = window.KFTS_Query;
  var raw = kintone.plugin.app.getConfig(PLUGIN_ID) || {};

  function parseJSON(s, def) {
    try { return s ? JSON.parse(s) : def; } catch (e) { return def; }
  }

  var conf = {
    fields: parseJSON(raw.fields, []),
    mode: raw.mode === 'or' ? 'or' : 'and',
    showChips: raw.showChips !== 'false',
    allowModeSwitch: raw.allowModeSwitch !== 'false',
    highlight: raw.highlight !== 'false',
    showCount: raw.showCount !== 'false',
    historySize: Math.max(0, parseInt(raw.historySize || '10', 10) || 0),
    placeholder: raw.placeholder || '',
    views: parseJSON(raw.views, [])
  };
  if (!conf.fields.length) return;

  var appId = kintone.app.getId();
  var PREFIX = 'kfts.' + appId + '.';
  var ROOT_ID = 'kfts-root';

  // ---------- ストレージ（プライベートウィンドウ等で失敗しても動くように） ----------
  function load(storage, key, def) {
    try {
      var v = window[storage].getItem(PREFIX + key);
      return v ? JSON.parse(v) : def;
    } catch (e) { return def; }
  }
  function save(storage, key, value) {
    try {
      if (value === null) window[storage].removeItem(PREFIX + key);
      else window[storage].setItem(PREFIX + key, JSON.stringify(value));
    } catch (e) { /* noop */ }
  }

  // ---------- ユーティリティ ----------
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) {
      if (c) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function getUrlParam(name) {
    try { return new URLSearchParams(location.search).get(name); } catch (e) { return null; }
  }

  // ---------- フィールド情報 ----------
  var metaPromise = null;
  function loadMetas() {
    if (!metaPromise) {
      metaPromise = kintone.api(kintone.api.url('/k/v1/app/form/fields.json', true), 'GET', { app: appId })
        .then(function (resp) {
          var all = Q.flattenFields(resp.properties);
          var byCode = {};
          all.forEach(function (m) { byCode[m.code] = m; });
          // 設定画面で指定した順序で、現存するフィールドだけ
          return conf.fields.map(function (c) { return byCode[c]; }).filter(Boolean);
        });
    }
    return metaPromise;
  }

  // ---------- 検索状態 ----------
  // session: { query, keyword, fields, mode, pending, cond }
  function currentState() {
    var st = load('sessionStorage', 'state', null);
    if (!st || !st.query) return null;
    var urlQuery = getUrlParam('query');
    var cond = '';
    try { cond = kintone.app.getQueryCondition() || ''; } catch (e) { /* noop */ }
    if (st.pending) {
      // 検索直後の表示。kintone 側で正規化された条件を覚えておく
      st.pending = false;
      st.cond = cond;
      save('sessionStorage', 'state', st);
      return st;
    }
    if (urlQuery && urlQuery === st.query) return st;
    if (st.cond && cond === st.cond) return st;
    return null;
  }

  function navigate(query, viewId) {
    var params = [];
    if (viewId) params.push('view=' + encodeURIComponent(viewId));
    if (query) params.push('query=' + encodeURIComponent(query));
    location.href = location.pathname + (params.length ? '?' + params.join('&') : '');
  }

  function pushHistory(keyword) {
    if (!conf.historySize) return;
    var list = load('localStorage', 'history', []).filter(function (k) { return k !== keyword; });
    list.unshift(keyword);
    save('localStorage', 'history', list.slice(0, conf.historySize));
  }

  // ---------- ハイライト ----------
  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function highlightCells(metas, terms) {
    var words = terms.filter(function (t) { return !t.neg; }).map(function (t) { return t.text; });
    if (!words.length) return;
    words.sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp('(' + words.map(escapeRegExp).join('|') + ')', 'gi');
    metas.forEach(function (m) {
      if (m.table) return; // テーブル内フィールドは一覧に表示されない
      var cells;
      try { cells = kintone.app.getFieldElements(m.code); } catch (e) { cells = null; }
      (cells || []).forEach(function (cell) { markText(cell, re); });
    });
  }

  function markText(root, re) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue;
      re.lastIndex = 0;
      if (!text || !re.test(text)) return;
      if (node.parentNode && node.parentNode.classList && node.parentNode.classList.contains('kfts-mark')) return;
      var frag = document.createDocumentFragment();
      var last = 0;
      text.replace(re, function (match, _g, offset) {
        if (offset > last) frag.appendChild(document.createTextNode(text.slice(last, offset)));
        frag.appendChild(el('mark', { class: 'kfts-mark', text: match }));
        last = offset + match.length;
        return match;
      });
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  // ---------- 件数 ----------
  function fetchCount() {
    var cond = '';
    try { cond = kintone.app.getQueryCondition() || ''; } catch (e) { /* noop */ }
    return kintone.api(kintone.api.url('/k/v1/records.json', true), 'GET', {
      app: appId,
      query: (cond ? cond + ' ' : '') + 'limit 1',
      fields: ['$id'],
      totalCount: true
    }).then(function (resp) { return Number(resp.totalCount); });
  }

  // ---------- 画面 ----------
  function render(space, metas, event) {
    var old = document.getElementById(ROOT_ID);
    if (old) old.parentNode.removeChild(old);

    var state = currentState();
    var pref = load('localStorage', 'pref', {});
    var allCodes = metas.map(function (m) { return m.code; });

    var selected = (state && state.fields) || pref.fields || allCodes;
    selected = selected.filter(function (c) { return allCodes.indexOf(c) !== -1; });
    if (!selected.length) selected = allCodes.slice();
    var mode = conf.allowModeSwitch ? ((state && state.mode) || pref.mode || conf.mode) : conf.mode;

    // 検索ボックス
    var listId = 'kfts-history-' + appId;
    var input = el('input', {
      type: 'search',
      class: 'kfts-input',
      placeholder: conf.placeholder || 'キーワード検索（スペースで複数語）',
      list: conf.historySize ? listId : null,
      autocomplete: 'off',
      'aria-label': '検索キーワード'
    });
    input.value = state ? state.keyword : '';

    var datalist = el('datalist', { id: listId });
    load('localStorage', 'history', []).forEach(function (k) {
      datalist.appendChild(el('option', { value: k }));
    });

    var status = el('span', { class: 'kfts-status', 'aria-live': 'polite' });

    function setStatus(text, kind) {
      status.textContent = text || '';
      status.className = 'kfts-status' + (kind ? ' kfts-status--' + kind : '');
    }

    function selectedMetas() {
      return metas.filter(function (m) { return selected.indexOf(m.code) !== -1; });
    }

    function doSearch() {
      var keyword = input.value.trim();
      if (!keyword) { doClear(); return; }
      var targets = selectedMetas();
      if (!targets.length) { setStatus('検索対象のフィールドを1つ以上選んでください', 'error'); return; }
      var built = Q.buildQuery(keyword, targets, mode);
      if (!built.query) { setStatus('検索語を入力してください', 'error'); return; }
      pushHistory(keyword);
      save('sessionStorage', 'state', {
        query: built.query, keyword: keyword, fields: selected.slice(), mode: mode, pending: true
      });
      navigate(built.query, event.viewId);
    }

    function doClear() {
      save('sessionStorage', 'state', null);
      if (state) navigate('', event.viewId);
      else { input.value = ''; setStatus(''); }
    }

    function savePref() { save('localStorage', 'pref', { fields: selected.slice(), mode: mode }); }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); doSearch(); }
      if (e.key === 'Escape') { e.preventDefault(); if (input.value) input.value = ''; else doClear(); }
    });

    var searchBtn = el('button', { type: 'button', class: 'kfts-btn kfts-btn--primary', onclick: doSearch }, ['検索']);
    var clearBtn = el('button', {
      type: 'button', class: 'kfts-btn', onclick: doClear, title: '検索条件を解除（Esc）'
    }, ['クリア']);

    // AND / OR 切替
    var modeSwitch = null;
    if (conf.allowModeSwitch) {
      modeSwitch = el('div', { class: 'kfts-seg', role: 'radiogroup', 'aria-label': '複数語の扱い' });
      [['and', 'すべて含む', 'AND'], ['or', 'いずれか含む', 'OR']].forEach(function (d) {
        var b = el('button', {
          type: 'button', class: 'kfts-seg__btn', role: 'radio', title: d[1], 'data-mode': d[0]
        }, [d[2]]);
        b.addEventListener('click', function () {
          mode = d[0];
          syncMode();
          savePref();
        });
        modeSwitch.appendChild(b);
      });
    }
    function syncMode() {
      if (!modeSwitch) return;
      Array.prototype.forEach.call(modeSwitch.children, function (b) {
        var on = b.getAttribute('data-mode') === mode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    }
    syncMode();

    // ヘルプ
    var help = el('details', { class: 'kfts-help' }, [
      el('summary', { title: '検索のヒント', 'aria-label': '検索のヒント' }, ['?']),
      el('div', { class: 'kfts-help__body' }, [
        el('div', { class: 'kfts-help__title', text: '検索のヒント' }),
        el('ul', {}, [
          el('li', {}, [el('code', { text: '東京 営業' }), ' … スペース区切りで複数語（AND / OR 切替）']),
          el('li', {}, [el('code', { text: '"株式会社 山田"' }), ' … 空白を含む語句']),
          el('li', {}, [el('code', { text: '-解約' }), ' … その語を含むレコードを除外']),
          el('li', {}, ['選択肢フィールドは、語を含む選択肢で検索']),
          el('li', {}, ['数値・レコード番号は、数値を入力したときだけ一致検索']),
          el('li', {}, [el('kbd', { text: '/' }), ' で検索欄へ移動、', el('kbd', { text: 'Esc' }), ' でクリア'])
        ])
      ])
    ]);

    var row1 = el('div', { class: 'kfts-row' }, [
      el('div', { class: 'kfts-inputwrap' }, [
        el('span', { class: 'kfts-icon', 'aria-hidden': 'true' }),
        input
      ]),
      datalist, searchBtn, clearBtn, modeSwitch, help, status
    ]);

    // 対象フィールドのチップ
    var row2 = null;
    if (conf.showChips && metas.length > 1) {
      var chips = [];
      var allChip = el('button', { type: 'button', class: 'kfts-chip kfts-chip--all' }, ['すべて']);
      allChip.addEventListener('click', function () {
        selected = selected.length === metas.length ? [] : allCodes.slice();
        syncChips();
        savePref();
      });
      metas.forEach(function (m) {
        var chip = el('button', {
          type: 'button', class: 'kfts-chip', 'data-code': m.code,
          title: (m.table ? m.table.label + ' > ' : '') + m.label + '（' + m.typeLabel + '）'
        }, [(m.table ? m.table.label + ' > ' : '') + m.label]);
        chip.addEventListener('click', function (e) {
          var i = selected.indexOf(m.code);
          if (e.altKey) {
            // Alt+クリックでそのフィールドだけに絞る
            selected = [m.code];
          } else if (i === -1) {
            selected.push(m.code);
          } else {
            selected.splice(i, 1);
          }
          selected = allCodes.filter(function (c) { return selected.indexOf(c) !== -1; });
          syncChips();
          savePref();
        });
        chips.push(chip);
      });
      var counter = el('span', { class: 'kfts-counter' });
      function syncChips() {
        chips.forEach(function (c) {
          var on = selected.indexOf(c.getAttribute('data-code')) !== -1;
          c.classList.toggle('is-active', on);
          c.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        var all = selected.length === metas.length;
        allChip.classList.toggle('is-active', all);
        allChip.setAttribute('aria-pressed', all ? 'true' : 'false');
        counter.textContent = selected.length + ' / ' + metas.length;
        counter.classList.toggle('is-warn', selected.length === 0);
      }
      row2 = el('div', { class: 'kfts-row kfts-chips' }, [
        el('span', { class: 'kfts-label', text: '検索対象', title: 'Alt+クリックでそのフィールドだけを選択' }),
        allChip
      ].concat(chips).concat([counter]));
      syncChips();
    }

    var root = el('div', { id: ROOT_ID, class: 'kfts' + (state ? ' is-searching' : '') }, [row1, row2]);
    space.appendChild(root);

    if (state) {
      var terms = Q.parseKeyword(state.keyword);
      var active = metas.filter(function (m) { return state.fields.indexOf(m.code) !== -1; });
      if (conf.highlight) {
        try { highlightCells(active, terms); } catch (e) { /* 表示崩れを避けるため無視 */ }
      }
      if (conf.showCount) {
        setStatus('検索中…');
        fetchCount().then(function (n) {
          setStatus('検索結果 ' + n.toLocaleString() + ' 件', n ? 'ok' : 'empty');
        }).catch(function () { setStatus(''); });
      } else {
        setStatus('絞り込み中', 'ok');
      }
    }
  }

  // 「/」キーで検索欄へフォーカス
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    var tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    var input = document.querySelector('#' + ROOT_ID + ' .kfts-input');
    if (input) { e.preventDefault(); input.focus(); input.select(); }
  });

  kintone.events.on('app.record.index.show', function (event) {
    if (conf.views.length && conf.views.indexOf(String(event.viewId)) === -1) {
      var old = document.getElementById(ROOT_ID);
      if (old) old.parentNode.removeChild(old);
      return event;
    }
    var space = kintone.app.getHeaderMenuSpaceElement();
    if (!space) return event;
    loadMetas().then(function (metas) {
      if (metas.length) render(space, metas, event);
    }).catch(function (err) {
      console.error('[フィールド指定テキスト検索]', err);
    });
    return event;
  });
})(kintone.$PLUGIN_ID);
