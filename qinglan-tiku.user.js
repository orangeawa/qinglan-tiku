// ==UserScript==
// @name         清览题库自动答题脚本
// @namespace    https://github.com/orangeawa/qinglan-tiku
// @version      2.2.1
// @description  清览题库自动答题脚本 — 教材习题自动作答（支持任意教材）
// @match        https://app.qingline.net/student-book/practice*
// @grant        none
// @connect      api.qingline.net
// @run-at       document-idle
// @supportURL   https://github.com/orangeawa/qinglan-tiku/issues
// @updateURL    https://raw.githubusercontent.com/orangeawa/qinglan-tiku/main/qinglan-tiku.user.js
// @downloadURL  https://raw.githubusercontent.com/orangeawa/qinglan-tiku/main/qinglan-tiku.user.js
// ==/UserScript==
(function () {
  'use strict';
  if (window.__qls) return; window.__qls = 1;
  var API = 'https://api.qingline.net/api', KEY = 'qlsolver_v2';
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var tk = function () {
    var keys = ['auth._token.weixin', 'auth._token.local', 'auth._token.sso', 'auth._token.custom'];
    var i, v;
    for (i = 0; i < keys.length; i++) { v = localStorage.getItem(keys[i]); if (v && v !== 'false') return v; }
    try { for (i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf('auth._token.') === 0) { v = localStorage.getItem(k); if (v && v !== 'false') return v; } } } catch (e) {}
    return null;
  };
  var norm = function (s) { return String(s == null ? '' : s).replace(/\s+/g, ''); };
  var nm = function (s) { return String(s == null ? '' : s).replace(/[^0-9A-Za-z\u4e00-\u9fa5]/g, ''); };
  var badge = null;
  function ui(msg) {
    if (!badge || !document.documentElement.contains(badge)) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;z-index:2147483647;right:12px;bottom:12px;background:#111;color:#0f0;font:12px/1.6 monospace;padding:8px 12px;border-radius:8px;max-width:400px;white-space:pre-wrap;opacity:.93';
      document.documentElement.appendChild(badge);
    }
    badge.textContent = '[清览题库] ' + msg;
    document.title = '[S] ' + String(msg).slice(0, 56);
  }
  function ensureBtn() {
    if (document.getElementById('qls-btn')) return;
    var b = document.createElement('button');
    b.id = 'qls-btn';
    b.textContent = '⏸';
    b.title = '清览题库：暂停 / 继续';
    b.style.cssText = 'position:fixed;z-index:2147483647;right:12px;bottom:58px;width:34px;height:34px;border-radius:50%;border:none;background:#222;color:#0f0;font-size:15px;cursor:pointer;opacity:.9';
    b.onclick = function () { window.__qlsPause = !window.__qlsPause; b.textContent = window.__qlsPause ? '▶' : '⏸'; };
    document.documentElement.appendChild(b);
  }
  function st(k, d) { var s = {}; try { s = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch (e) { s = {}; } if (d === undefined) return s[k] || 0; s[k] = (s[k] || 0) + d; sessionStorage.setItem(KEY, JSON.stringify(s)); return s[k]; }
  function skipped() { try { return JSON.parse(sessionStorage.getItem(KEY + '_skip') || '{}'); } catch (e) { return {}; } }
  function skip(qid) { var s = skipped(); s[qid] = 1; sessionStorage.setItem(KEY + '_skip', JSON.stringify(s)); }
  async function api(path) {
    var r = await fetch(API + path, { headers: { Authorization: tk() } });
    var j = await r.json();
    if (j.code !== 0) throw new Error('api ' + j.code);
    return j.data;
  }
  async function bookInfo(book) { return await api('/textbook/practices-detail/' + book); }
  async function chapters(lib) {
    var out = [], p, d;
    for (p = 1; p <= 6; p++) {
      d = await api('/library/' + lib + '/chapter/practice-list?page=' + p + '&pageSize=20');
      out = out.concat(d.items || []);
      if (!d.items || !d.items.length || out.length >= (d.total || 0)) break;
    }
    return out;
  }
  async function qlist(lib, chid) {
    var all = [], p = 1, t = Infinity, d;
    while (all.length < t && p < 20) {
      d = await api('/library/' + lib + '/practices?page=' + p + '&pageSize=30&chapter_ids[]=' + chid + '&private_level=2');
      t = d.total || 0; all = all.concat(d.items || []); p++;
      if (!d.items || !d.items.length) break;
    }
    return all;
  }
  async function allQuestions(lib) {
    var all = [], p = 1, t = Infinity, d;
    while (all.length < t && p < 30) {
      d = await api('/library/' + lib + '/practices?page=' + p + '&pageSize=30&private_level=2');
      t = d.total || 0; all = all.concat(d.items || []); p++;
      if (!d.items || !d.items.length) break;
    }
    return all;
  }
  async function waitFor(fn, ms, label) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) { try { var v = await fn(); if (v) return v; } catch (e) {} await sleep(150); }
    throw new Error('timeout ' + (label || ''));
  }
  function btn(txt) {
    var bs = [].slice.call(document.querySelectorAll('button')), i;
    for (i = 0; i < bs.length; i++) { if (norm(bs[i].innerText).indexOf(txt) >= 0) return bs[i]; }
    return null;
  }
  function setVal(el, v) {
    var P = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(P, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function ctx() {
    var u = new URL(location.href);
    return { book: u.searchParams.get('book_id'), lib: u.searchParams.get('library_id'), ch: u.searchParams.get('chapter_id'), q: u.searchParams.get('question_id') };
  }
  async function ensureLib(c) {
    if (c.lib) return c.lib;
    var info = await bookInfo(c.book);
    c.lib = String(info.library_id);
    return c.lib;
  }
  async function solve(qid, lib) {
    var d = await api('/library/' + lib + '/practices/question/' + qid);
    var marker = nm(d.stem).slice(0, 12);
    try { await waitFor(function () { return nm(document.body.innerText).indexOf(marker) >= 0; }, 20000, 'render'); } catch (e0) {}
    var R = (d.right_answer || []).filter(function (x) { return Number(x.is_right_answer) === 1; });
    if (!R.length) throw new Error('no-answer');
    var i, e, j;
    if (d.type === 1 || d.type === 3) {
      var v = d.type === 1 ? String(R[0].id) : String(R[0].content).trim();
      e = await waitFor(function () { return document.querySelector('input[type=radio][value="' + v + '"]'); }, 25000, 'radio');
      e.click(); await sleep(450);
    } else if (d.type === 2) {
      for (j = 0; j < R.length; j++) {
        e = await waitFor((function (idc) { return function () { return document.querySelector('input[type=checkbox][value="' + idc + '"]'); }; })(R[j].id), 25000, 'cb');
        if (!e.checked) { e.click(); await sleep(500); }
      }
      await sleep(350);
    } else if (d.type === 4) {
      var ins = [].slice.call(document.querySelectorAll('input[placeholder*="请输入空"]'));
      if (!ins.length) throw new Error('no-blank');
      ins.sort(function (a, b) {
        var ma = (a.placeholder.match(/空(\d+)/) || [0, 0])[1], mb = (b.placeholder.match(/空(\d+)/) || [0, 0])[1];
        return Number(ma) - Number(mb);
      });
      var ra = R.slice().sort(function (a, b) { return (a.order_number || 0) - (b.order_number || 0); });
      for (i = 0; i < ins.length; i++) { setVal(ins[i], ra[i] ? ra[i].content : ''); await sleep(200); }
      await sleep(400);
    } else if (d.type === 5) {
      var ta = await waitFor(function () {
        return [].slice.call(document.querySelectorAll('textarea')).filter(function (t) { return (t.placeholder || '').indexOf('请输入你的答案') >= 0; })[0];
      }, 25000, 'ta');
      setVal(ta, R[0].content); await sleep(450);
    } else if (d.type === 6) {
      var rb = await waitFor(function () { return btn('运行代码'); }, 35000, 'runbtn');
      await waitFor(function () { return typeof monaco !== 'undefined' && monaco.editor.getModels().length > 0; }, 35000, 'monaco');
      monaco.editor.getModels().forEach(function (m) { try { m.setValue(R[0].content); } catch (e5) {} });
      await sleep(500);
      rb = btn('运行代码');
      if (!rb) throw new Error('no-run');
      rb.click();
      await waitFor(function () { return /全部用例通过|答案未通过|运行完成/.test(document.body.innerText); }, 35000, 'run');
      if (document.body.innerText.indexOf('全部用例通过') < 0) throw new Error('run-failed');
      await sleep(400);
    } else { throw new Error('type' + d.type); }
    var cb = btn('检查答案');
    if (!cb) throw new Error('no-check');
    cb.click();
    var t1 = Date.now(), s2 = null, li, cur;
    while (Date.now() - t1 < 30000) {
      await sleep(700);
      try { li = await qlist(lib, d.chapter_id); } catch (e2) { li = null; }
      if (li) { cur = li.filter(function (x) { return Number(x.id) === Number(qid); })[0]; s2 = cur ? Number(cur.answer_status) : null; }
      if (s2 === 2 || s2 === 0) break;
    }
    if (s2 !== 2) throw new Error('status=' + s2);
  }
  async function goNext() {
    var b = btn('下一题');
    if (!b || b.disabled) return false;
    var old = location.href;
    b.click();
    try { await waitFor(function () { return location.href !== old; }, 8000, 'next'); } catch (e) { return false; }
    return true;
  }
  async function jumpTo(o) {
    var u = new URL('https://app.qingline.net/student-book/practice/detail');
    u.searchParams.set('book_id', o.book);
    u.searchParams.set('library_id', o.lib);
    u.searchParams.set('chapter_id', String(o.ch));
    u.searchParams.set('chapter_name', o.name || '');
    u.searchParams.set('question_id', String(o.q));
    u.searchParams.set('private_level', '2');
    location.href = u.href;
  }
  async function pickNext(c) {
    var lib = await ensureLib(c);
    var sk = skipped();
    var chs = await chapters(lib), i, ch, li, first;
    for (i = 0; i < chs.length; i++) {
      ch = chs[i];
      if (!(ch.statistic && Number(ch.statistic.homework_na) > 0)) continue;
      li = await qlist(lib, ch.id);
      first = li.filter(function (x) { return Number(x.answer_status) !== 2 && !sk[x.id]; })[0];
      if (first) return { book: c.book, lib: lib, ch: ch.id, name: ch.name, q: first.id };
    }
    var all = await allQuestions(lib);
    var rest = all.filter(function (x) { return Number(x.answer_status) !== 2 && !sk[x.id]; });
    if (rest.length) {
      var d = await api('/library/' + lib + '/practices/question/' + rest[0].id);
      return { book: c.book, lib: lib, ch: d.chapter_id, name: '', q: rest[0].id };
    }
    return null;
  }
  var busy = false, curKey = null, fails = {};
  async function tick() {
    if (window.__qlsPause) return;
    if (busy) return;
    if (!tk()) { ui('未登录'); return; }
    var c = ctx();
    var key = location.pathname + location.search;
    if (key === curKey) return;
    busy = true; curKey = key;
    try {
      if (c.q) {
        var lib = await ensureLib(c);
        ui('作答 ' + c.q);
        await solve(c.q, lib);
        st('ok', 1);
        ui('已完成 ' + st('ok') + ' 题，失败 ' + st('fail'));
        await sleep(250);
        if (await goNext()) return;
        ui('本章完成，查找下一章…');
        var t = await pickNext(c);
        if (!t) { ui('全部完成 🎉'); curKey = 'DONE'; return; }
        await jumpTo(t);
      } else {
        ui('查找未完成章节…');
        var t2 = await pickNext(c);
        if (!t2) { ui('全部完成 🎉'); curKey = 'DONE'; return; }
        await jumpTo(t2);
      }
    } catch (e) {
      var m = (e && e.message) ? e.message : String(e);
      if (c.q) fails[c.q] = (fails[c.q] || 0) + 1;
      st('fail', 1);
      ui('出错：' + m + (c.q ? '（题' + c.q + ' 第' + (fails[c.q] || 1) + '次）' : ''));
      if (c.q && fails[c.q] >= 2) {
        skip(c.q);
        try { if (await goNext()) return; } catch (e3) {}
        try { var t3 = await pickNext(ctx()); if (t3) { await jumpTo(t3); return; } } catch (e4) {}
        ui('已跳过 题' + c.q + '：' + m);
      } else { curKey = null; await sleep(2500); }
    } finally { busy = false; }
  }
  ensureBtn();
  setInterval(tick, 1200);
  setTimeout(tick, 900);
})();
