/*
 * フィールド指定テキスト検索 - 共通ロジック
 * フィールド情報の整形と、キーワードから kintone クエリを組み立てる処理。
 * 設定画面・一覧画面の両方から利用する。
 */
(function (root) {
  'use strict';

  // like / not like で部分一致できるフィールド
  var TEXT_TYPES = ['SINGLE_LINE_TEXT', 'MULTI_LINE_TEXT', 'RICH_TEXT', 'LINK', 'FILE'];
  // 選択肢の中からキーワードに部分一致するものを in (...) で検索するフィールド
  var SELECT_TYPES = ['DROP_DOWN', 'RADIO_BUTTON', 'CHECK_BOX', 'MULTI_SELECT'];
  // キーワードが数値のときだけ = で完全一致検索するフィールド
  var NUMBER_TYPES = ['NUMBER', 'RECORD_NUMBER', 'CALC'];

  var TYPE_LABELS = {
    SINGLE_LINE_TEXT: '文字列(1行)',
    MULTI_LINE_TEXT: '文字列(複数行)',
    RICH_TEXT: 'リッチエディター',
    LINK: 'リンク',
    FILE: '添付ファイル',
    DROP_DOWN: 'ドロップダウン',
    RADIO_BUTTON: 'ラジオボタン',
    CHECK_BOX: 'チェックボックス',
    MULTI_SELECT: '複数選択',
    NUMBER: '数値',
    RECORD_NUMBER: 'レコード番号',
    CALC: '計算'
  };

  var MAX_TERMS = 10;

  function categoryOf(type) {
    if (TEXT_TYPES.indexOf(type) !== -1) return 'text';
    if (SELECT_TYPES.indexOf(type) !== -1) return 'select';
    if (NUMBER_TYPES.indexOf(type) !== -1) return 'number';
    return null;
  }

  function toMeta(prop, table) {
    var type = prop.type;
    // 計算フィールドは数値表示のものだけ対象（日付・時刻表示は除外）
    if (type === 'CALC' && prop.format && ['NUMBER', 'NUMBER_DIGIT'].indexOf(prop.format) === -1) return null;
    var cat = categoryOf(type);
    if (!cat) return null;
    var options = [];
    if (prop.options) {
      options = Object.keys(prop.options).map(function (k) { return prop.options[k]; })
        .sort(function (a, b) { return Number(a.index) - Number(b.index); })
        .map(function (o) { return o.label; });
    }
    return {
      code: prop.code,
      label: prop.label,
      type: type,
      typeLabel: TYPE_LABELS[type] || type,
      category: cat,
      options: options,
      table: table ? { code: table.code, label: table.label || table.code } : null
    };
  }

  /**
   * fields.json の properties を、検索に使えるフィールドだけの配列に変換する。
   * サブテーブル内のフィールドも展開する。
   */
  function flattenFields(properties) {
    var list = [];
    Object.keys(properties || {}).forEach(function (code) {
      var prop = properties[code];
      if (prop.type === 'SUBTABLE') {
        Object.keys(prop.fields || {}).forEach(function (c) {
          var m = toMeta(prop.fields[c], prop);
          if (m) list.push(m);
        });
        return;
      }
      var meta = toMeta(prop, null);
      if (meta) list.push(meta);
    });
    return list;
  }

  /**
   * 入力文字列を検索語に分解する。
   *  - 半角/全角スペース区切り
   *  - "語句" で空白を含むフレーズ
   *  - 先頭に - を付けると除外
   */
  function parseKeyword(input) {
    var s = String(input || '')
      .replace(/　/g, ' ')
      .replace(/[“”＂]/g, '"')
      .trim();
    var re = /(^|\s)([-－]?)"([^"]+)"|(\S+)/g;
    var terms = [];
    var seen = {};
    var m;
    while ((m = re.exec(s))) {
      var text, neg;
      if (m[3] !== undefined) {
        text = m[3].trim();
        neg = m[2] !== '';
      } else {
        text = m[4];
        neg = false;
        if (text.length > 1 && (text[0] === '-' || text[0] === '－')) {
          neg = true;
          text = text.slice(1);
        }
        text = text.replace(/^"+|"+$/g, '');
      }
      if (!text) continue;
      var key = (neg ? '-' : '+') + text.toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      terms.push({ text: text, neg: neg });
    }
    return terms;
  }

  function quote(v) {
    return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  }

  function numericValue(meta, text) {
    var t = text.replace(/[０-９．－]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/,/g, '');
    if (meta.type === 'RECORD_NUMBER') {
      // アプリコード付き（例: ABC-12）にも対応
      var rm = t.match(/^(?:[A-Za-z0-9_]+-)?(\d+)$/);
      return rm ? rm[1] : null;
    }
    return /^-?\d+(\.\d+)?$/.test(t) ? t : null;
  }

  function fieldCondition(meta, term) {
    var text = term.text;
    var neg = term.neg;
    if (meta.category === 'text') {
      return meta.code + (neg ? ' not like ' : ' like ') + quote(text);
    }
    if (meta.category === 'select') {
      var lower = text.toLowerCase();
      var hits = meta.options.filter(function (o) { return o.toLowerCase().indexOf(lower) !== -1; });
      if (!hits.length) return null;
      return meta.code + (neg ? ' not in (' : ' in (') + hits.map(quote).join(', ') + ')';
    }
    if (meta.category === 'number') {
      var n = numericValue(meta, text);
      if (n === null) return null;
      return meta.code + (neg ? ' != ' : ' = ') + quote(n);
    }
    return null;
  }

  // 該当フィールドが1つもない検索語は「0件」にするための条件
  var NO_MATCH = '$id = "0"';

  /**
   * キーワードと対象フィールドから kintone のクエリ条件を組み立てる。
   * @param {string} keyword
   * @param {Array} metas 対象フィールド（flattenFields の要素）
   * @param {'and'|'or'} mode 複数語の結合方法
   * @returns {{query: string, terms: Array, truncated: boolean}}
   */
  function buildQuery(keyword, metas, mode) {
    var terms = parseKeyword(keyword);
    var truncated = terms.length > MAX_TERMS;
    if (truncated) terms = terms.slice(0, MAX_TERMS);
    if (!terms.length || !metas.length) return { query: '', terms: terms, truncated: truncated };

    var positives = [];
    var negatives = [];
    terms.forEach(function (term) {
      var parts = metas.map(function (m) { return fieldCondition(m, term); }).filter(Boolean);
      if (term.neg) {
        if (parts.length) negatives.push('(' + parts.join(' and ') + ')');
      } else {
        positives.push(parts.length ? '(' + parts.join(' or ') + ')' : NO_MATCH);
      }
    });

    var groups = [];
    if (positives.length) {
      if (mode === 'or') {
        var useful = positives.filter(function (p) { return p !== NO_MATCH; });
        groups.push(useful.length ? '(' + useful.join(' or ') + ')' : NO_MATCH);
      } else {
        groups.push(positives.length > 1 ? '(' + positives.join(' and ') + ')' : positives[0]);
      }
    }
    groups = groups.concat(negatives);
    return { query: groups.join(' and '), terms: terms, truncated: truncated };
  }

  var api = {
    TEXT_TYPES: TEXT_TYPES,
    SELECT_TYPES: SELECT_TYPES,
    NUMBER_TYPES: NUMBER_TYPES,
    TYPE_LABELS: TYPE_LABELS,
    MAX_TERMS: MAX_TERMS,
    flattenFields: flattenFields,
    parseKeyword: parseKeyword,
    buildQuery: buildQuery,
    quote: quote
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.KFTS_Query = api;
})(typeof window !== 'undefined' ? window : this);
