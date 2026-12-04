/*
 * フィールド指定テキスト検索 - 設定画面
 */
(function (PLUGIN_ID) {
  'use strict';

  var Q = window.KFTS_Query;
  var appId = kintone.app.getId();
  var raw = kintone.plugin.app.getConfig(PLUGIN_ID) || {};

  function parseJSON(s, def) {
    try { return s ? JSON.parse(s) : def; } catch (e) { return def; }
  }
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  var state = {
    fields: [],          // 検索可能なフィールド（フォーム順）
    byCode: {},
    selected: parseJSON(raw.fields, []),
    visible: [],         // 左ペインに表示中のコード
    anchor: null         // Shift 範囲選択の起点
  };

  // ---------- 取得 ----------
  function api(path, params) {
    return kintone.api(kintone.api.url(path, true), 'GET', params);
  }

  // レイアウトからフォーム上の並び順を得る
  function layoutOrder(layout) {
    var order = [];
    function walkRows(rows) {
      (rows || []).forEach(function (row) {
        if (row.type === 'GROUP') { walkRows(row.layout); return; }
        (row.fields || []).forEach(function (f) { if (f.code) order.push(f.code); });
      });
    }
    walkRows(layout);
    return order;
  }

  function loadAll() {
    return kintone.Promise.all([
      api('/k/v1/preview/app/form/fields.json', { app: appId }),
      api('/k/v1/preview/app/form/layout.json', { app: appId }).catch(function () { return { layout: [] }; }),
      api('/k/v1/preview/app/views.json', { app: appId }).catch(function () { return { views: {} }; })
    ]);
  }

  // ---------- 左ペイン ----------
  function matchesFilter(m) {
    var q = $('kc-filter').value.trim().toLowerCase();
    var type = $('kc-type-filter').value;
    if (type === 'table' && !m.table) return false;
    if (type && type !== 'table' && m.category !== type) return false;
    if (!q) return true;
    var hay = [m.label, m.code, m.typeLabel, m.table ? m.table.label : ''].join(' ').toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) !== -1; });
  }

  function isSelected(code) { return state.selected.indexOf(code) !== -1; }

  function setSelected(code, on) {
    var i = state.selected.indexOf(code);
    if (on && i === -1) state.selected.push(code);
    if (!on && i !== -1) state.selected.splice(i, 1);
  }

  function fieldLabel(m) {
    var wrap = el('span', 'kc-item__name');
    if (m.table) wrap.appendChild(el('span', 'kc-item__table', m.table.label + ' >'));
    wrap.appendChild(document.createTextNode(m.label));
    return wrap;
  }

  function renderAvailable() {
    var list = $('kc-available');
    list.innerHTML = '';
    state.visible = [];
    state.fields.forEach(function (m) {
      if (!matchesFilter(m)) return;
      state.visible.push(m.code);
      var on = isSelected(m.code);
      var li = el('li', 'kc-item' + (on ? ' is-selected' : ''));
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', on ? 'true' : 'false');
      li.setAttribute('tabindex', '0');
      li.dataset.code = m.code;

      var box = el('span', 'kc-checkbox');
      box.setAttribute('aria-hidden', 'true');
      li.appendChild(box);
      li.appendChild(fieldLabel(m));
      li.appendChild(el('span', 'kc-item__code', m.code));
      li.appendChild(el('span', 'kc-badge kc-badge--' + m.category, m.typeLabel));
      list.appendChild(li);
    });
    if (!state.visible.length) {
      list.appendChild(el('li', 'kc-list__empty', state.fields.length ? '条件に合うフィールドがありません' : '検索に使えるフィールドがありません'));
    }
    var selCount = state.fields.filter(function (m) { return isSelected(m.code); }).length;
    $('kc-available-count').textContent = state.visible.length + ' 件表示 / ' + selCount + ' 件選択';
  }

  function onAvailableClick(e) {
    var li = e.target.closest('.kc-item');
    if (!li) return;
    var code = li.dataset.code;
    var turnOn = !isSelected(code);
    if (e.shiftKey && state.anchor && state.visible.indexOf(state.anchor) !== -1) {
      var a = state.visible.indexOf(state.anchor);
      var b = state.visible.indexOf(code);
      var from = Math.min(a, b), to = Math.max(a, b);
      // 起点の状態に合わせて範囲をそろえる
      turnOn = isSelected(state.anchor);
      for (var i = from; i <= to; i++) setSelected(state.visible[i], turnOn);
    } else {
      setSelected(code, turnOn);
      state.anchor = code;
    }
    refresh();
    var again = $('kc-available').querySelector('[data-code="' + cssEscape(code) + '"]');
    if (again) again.focus();
  }

  function cssEscape(s) {
    return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/"/g, '\\"');
  }

  function onAvailableKey(e) {
    var li = e.target.closest('.kc-item');
    if (!li) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onAvailableClick({ target: li, shiftKey: e.shiftKey });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      var next = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      if (next && next.classList.contains('kc-item')) next.focus();
    }
  }

  // ---------- 右ペイン（並び替え） ----------
  var dragCode = null;

  function renderSelected() {
    var list = $('kc-selected');
    list.innerHTML = '';
    var items = state.selected.filter(function (c) { return state.byCode[c]; });
    items.forEach(function (code, idx) {
      var m = state.byCode[code];
      var li = el('li', 'kc-sel');
      li.draggable = true;
      li.dataset.code = code;

      var handle = el('span', 'kc-sel__handle', '⋮⋮');
      handle.setAttribute('aria-hidden', 'true');
      li.appendChild(handle);
      li.appendChild(el('span', 'kc-sel__num', String(idx + 1)));
      li.appendChild(fieldLabel(m));
      li.appendChild(el('span', 'kc-badge kc-badge--' + m.category, m.typeLabel));

      var up = el('button', 'kc-icon-btn', '↑');
      up.type = 'button'; up.title = '上へ'; up.disabled = idx === 0;
      up.addEventListener('click', function () { move(code, -1); });
      var down = el('button', 'kc-icon-btn', '↓');
      down.type = 'button'; down.title = '下へ'; down.disabled = idx === items.length - 1;
      down.addEventListener('click', function () { move(code, 1); });
      var rm = el('button', 'kc-icon-btn kc-icon-btn--rm', '×');
      rm.type = 'button'; rm.title = '選択を解除';
      rm.addEventListener('click', function () { setSelected(code, false); refresh(); });
      li.appendChild(up); li.appendChild(down); li.appendChild(rm);

      li.addEventListener('dragstart', function (e) {
        dragCode = code;
        li.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', code); } catch (err) { /* IE */ }
      });
      li.addEventListener('dragend', function () {
        dragCode = null;
        li.classList.remove('is-dragging');
        clearDropMarks();
      });
      li.addEventListener('dragover', function (e) {
        if (!dragCode || dragCode === code) return;
        e.preventDefault();
        var rect = li.getBoundingClientRect();
        var after = e.clientY > rect.top + rect.height / 2;
        clearDropMarks();
        li.classList.add(after ? 'drop-after' : 'drop-before');
      });
      li.addEventListener('drop', function (e) {
        if (!dragCode || dragCode === code) return;
        e.preventDefault();
        var after = li.classList.contains('drop-after');
        var from = state.selected.indexOf(dragCode);
        state.selected.splice(from, 1);
        var to = state.selected.indexOf(code) + (after ? 1 : 0);
        state.selected.splice(to, 0, dragCode);
        refresh();
      });
      list.appendChild(li);
    });
    $('kc-selected-empty').hidden = items.length > 0;
    $('kc-selected-count').textContent = items.length + ' 件';
  }

  function clearDropMarks() {
    Array.prototype.forEach.call(document.querySelectorAll('.kc-sel'), function (n) {
      n.classList.remove('drop-before', 'drop-after');
    });
  }

  function move(code, delta) {
    var i = state.selected.indexOf(code);
    var j = i + delta;
    if (j < 0 || j >= state.selected.length) return;
    state.selected.splice(i, 1);
    state.selected.splice(j, 0, code);
    refresh();
  }

  function refresh() {
    renderAvailable();
    renderSelected();
    $('kc-error').textContent = '';
  }

  // ---------- 一覧の選択 ----------
  function renderViews(viewsResp) {
    var box = $('kc-views');
    var saved = parseJSON(raw.views, []);
    var views = Object.keys(viewsResp.views || {}).map(function (k) { return viewsResp.views[k]; })
      .sort(function (a, b) { return Number(a.index) - Number(b.index); });
    if (!views.length) {
      box.appendChild(el('p', 'kc-note', '一覧がありません（「すべて」の一覧のみ）'));
    }
    var typeLabel = { LIST: '表形式', CALENDAR: 'カレンダー', CUSTOM: 'カスタマイズ' };
    views.forEach(function (v) {
      var label = el('label', 'kc-check');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = String(v.id);
      cb.checked = saved.indexOf(String(v.id)) !== -1;
      label.appendChild(cb);
      label.appendChild(document.createTextNode(' ' + v.name + ' '));
      label.appendChild(el('span', 'kc-note', '（' + (typeLabel[v.type] || v.type) + '）'));
      box.appendChild(label);
    });
    if (saved.length) {
      document.querySelector('input[name="kc-view-scope"][value="some"]').checked = true;
      box.hidden = false;
    }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="kc-view-scope"]'), function (r) {
      r.addEventListener('change', function () { box.hidden = r.value !== 'some' || !r.checked; });
    });
  }

  // ---------- 保存 ----------
  function collect() {
    var fields = state.selected.filter(function (c) { return state.byCode[c]; });
    if (!fields.length) return { error: '検索対象フィールドを1つ以上選択してください。' };

    var views = [];
    if (document.querySelector('input[name="kc-view-scope"]:checked').value === 'some') {
      views = Array.prototype.map.call($('kc-views').querySelectorAll('input:checked'), function (c) { return c.value; });
      if (!views.length) return { error: '表示する一覧を1つ以上選択するか、「すべての一覧」を選んでください。' };
    }
    var history = Math.min(50, Math.max(0, parseInt($('kc-history').value, 10) || 0));
    return {
      config: {
        fields: JSON.stringify(fields),
        mode: document.querySelector('input[name="kc-mode"]:checked').value,
        allowModeSwitch: String($('kc-allow-mode').checked),
        showChips: String($('kc-show-chips').checked),
        highlight: String($('kc-highlight').checked),
        showCount: String($('kc-show-count').checked),
        historySize: String(history),
        placeholder: $('kc-placeholder').value.trim(),
        views: JSON.stringify(views)
      }
    };
  }

  function restoreOptions() {
    var mode = raw.mode === 'or' ? 'or' : 'and';
    document.querySelector('input[name="kc-mode"][value="' + mode + '"]').checked = true;
    $('kc-allow-mode').checked = raw.allowModeSwitch !== 'false';
    $('kc-show-chips').checked = raw.showChips !== 'false';
    $('kc-highlight').checked = raw.highlight !== 'false';
    $('kc-show-count').checked = raw.showCount !== 'false';
    if (raw.historySize !== undefined) $('kc-history').value = raw.historySize;
    $('kc-placeholder').value = raw.placeholder || '';
  }

  function bind() {
    var filterTimer = null;
    $('kc-filter').addEventListener('input', function () {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(renderAvailable, 80);
    });
    $('kc-type-filter').addEventListener('change', renderAvailable);
    $('kc-available').addEventListener('click', onAvailableClick);
    $('kc-available').addEventListener('keydown', onAvailableKey);
    // Shift+クリックでの文字選択を防ぐ
    $('kc-available').addEventListener('mousedown', function (e) { if (e.shiftKey) e.preventDefault(); });

    $('kc-select-visible').addEventListener('click', function () {
      state.visible.forEach(function (c) { setSelected(c, true); });
      refresh();
    });
    $('kc-deselect-visible').addEventListener('click', function () {
      state.visible.forEach(function (c) { setSelected(c, false); });
      refresh();
    });
    $('kc-select-text').addEventListener('click', function () {
      state.fields.forEach(function (m) { if (m.category === 'text') setSelected(m.code, true); });
      refresh();
    });
    $('kc-clear').addEventListener('click', function () {
      if (!state.selected.length) return;
      if (window.confirm('選択済みのフィールドをすべて解除しますか？')) {
        state.selected = [];
        refresh();
      }
    });

    $('kc-save').addEventListener('click', function () {
      var r = collect();
      if (r.error) { $('kc-error').textContent = r.error; return; }
      kintone.plugin.app.setConfig(r.config, function () {
        window.alert('設定を保存しました。アプリを更新すると反映されます。');
        window.location.href = '../../flow?app=' + appId;
      });
    });
    $('kc-cancel').addEventListener('click', function () {
      window.location.href = '../../' + appId + '/plugin/';
    });
  }

  function init() {
    restoreOptions();
    bind();
    loadAll().then(function (res) {
      var metas = Q.flattenFields(res[0].properties);
      var order = layoutOrder(res[1].layout);
      var rank = {};
      order.forEach(function (c, i) { rank[c] = i; });
      // テーブル内フィールドはテーブルの位置に並べる
      function pos(m) {
        var key = m.table ? m.table.code : m.code;
        return rank[key] !== undefined ? rank[key] : 9999;
      }
      metas.forEach(function (m, i) { m._i = i; });
      metas.sort(function (a, b) { return (pos(a) - pos(b)) || (a._i - b._i); });
      state.fields = metas;
      metas.forEach(function (m) { state.byCode[m.code] = m; });

      var missing = state.selected.filter(function (c) { return !state.byCode[c]; });
      state.selected = state.selected.filter(function (c) { return state.byCode[c]; });
      if (missing.length) {
        $('kc-error').textContent = '削除または種類が変更されたフィールドを選択から外しました: ' + missing.join(', ');
      }
      renderAvailable();
      renderSelected();
      renderViews(res[2]);
    }).catch(function (err) {
      console.error(err);
      $('kc-error').textContent = 'フィールド情報を取得できませんでした: ' + (err && err.message ? err.message : err);
    });
  }

  init();
})(kintone.$PLUGIN_ID);
