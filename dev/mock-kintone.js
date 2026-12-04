// kintone API の簡易モック（動作確認用。プラグインには含めない）
(function () {
  var F = {
    レコード番号: { type: 'RECORD_NUMBER', code: 'レコード番号', label: 'レコード番号' },
    会社名: { type: 'SINGLE_LINE_TEXT', code: '会社名', label: '会社名' },
    担当者: { type: 'SINGLE_LINE_TEXT', code: '担当者', label: '担当者名' },
    住所: { type: 'MULTI_LINE_TEXT', code: '住所', label: '住所' },
    メモ: { type: 'RICH_TEXT', code: 'メモ', label: '商談メモ' },
    URL: { type: 'LINK', code: 'URL', label: 'Webサイト' },
    ランク: { type: 'DROP_DOWN', code: 'ランク', label: '顧客ランク', options: { 'Aランク': { label: 'Aランク', index: '0' }, 'Bランク': { label: 'Bランク', index: '1' }, 'Cランク': { label: 'Cランク', index: '2' } } },
    業種: { type: 'CHECK_BOX', code: '業種', label: '業種', options: { '製造業': { label: '製造業', index: '0' }, 'IT・通信': { label: 'IT・通信', index: '1' }, '小売業': { label: '小売業', index: '2' } } },
    売上: { type: 'NUMBER', code: '売上', label: '年間売上' },
    契約日: { type: 'DATE', code: '契約日', label: '契約日' },
    明細: { type: 'SUBTABLE', code: '明細', label: '商談明細', fields: {
      商品名: { type: 'SINGLE_LINE_TEXT', code: '商品名', label: '商品名' },
      数量: { type: 'NUMBER', code: '数量', label: '数量' } } }
  };
  var layout = [
    { type: 'ROW', fields: [{ code: 'レコード番号' }, { code: '会社名' }, { code: '担当者' }] },
    { type: 'GROUP', layout: [{ type: 'ROW', fields: [{ code: 'ランク' }, { code: '業種' }, { code: '売上' }] }] },
    { type: 'ROW', fields: [{ code: '住所' }, { code: 'URL' }, { code: '契約日' }] },
    { type: 'SUBTABLE', code: '明細', fields: [{ code: '商品名' }, { code: '数量' }] },
    { type: 'ROW', fields: [{ code: 'メモ' }] }
  ];
  var views = { 一覧A: { id: '101', name: '全件', type: 'LIST', index: '0' }, 一覧B: { id: '102', name: '今月の商談', type: 'LIST', index: '1' }, 一覧C: { id: '103', name: 'カレンダー', type: 'CALENDAR', index: '2' } };

  function q() { return new URLSearchParams(location.search).get('query') || ''; }
  window.alert = function (m) { console.log('[alert]', m); };
  window.kintone = {
    $PLUGIN_ID: 'mock',
    Promise: Promise,
    app: {
      getId: function () { return 1; },
      getHeaderMenuSpaceElement: function () { return document.getElementById('header-space'); },
      getQueryCondition: function () { return q(); },
      getFieldElements: function (code) {
        var cells = document.querySelectorAll('td[data-code="' + code + '"]');
        return cells.length ? Array.prototype.slice.call(cells) : null;
      }
    },
    plugin: { app: {
      getConfig: function () { try { return JSON.parse(localStorage.getItem('mockconf')) || {}; } catch (e) { return {}; } },
      setConfig: function (c, cb) { localStorage.setItem('mockconf', JSON.stringify(c)); console.log('[setConfig]', c); window.__saved = c; }
    } },
    api: function (path, method, params) {
      if (/form\/fields/.test(path)) return Promise.resolve({ properties: F });
      if (/form\/layout/.test(path)) return Promise.resolve({ layout: layout });
      if (/views/.test(path)) return Promise.resolve({ views: views });
      if (/records/.test(path)) return Promise.resolve({ records: [], totalCount: String(document.querySelectorAll('tbody tr').length) });
      return Promise.reject(new Error('unknown ' + path));
    },
    events: { on: function (type, h) { window.__handlers = window.__handlers || {}; window.__handlers[type] = h; } }
  };
  kintone.api.url = function (p) { return p; };
})();
