/*
 * xTab 组件开发文档页脚本（纯 JS）：
 * - 用 window.XTAB_WIDGET_DOC 数据渲染目录与正文，代码块用 textContent 写入避免 HTML 注入；
 * - 提供固定链接复制（剪贴板不可用时退回隐藏文本框）。
 */
(function () {
  'use strict';

  var PAGE_URL = 'https://xtab.ycwlsoft.com/site/widget-doc.html';
  var sections = window.XTAB_WIDGET_DOC || [];

  /** 创建带类名与文本的元素。 */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** 创建引用共享 SVG sprite 的图标元素。 */
  function icon(name) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', 'assets/icons/sprite.svg#' + name);
    svg.appendChild(use);
    return svg;
  }

  /** 渲染文档正文中的单个内容块。 */
  function renderBlock(block) {
    if (block.type === 'h3') return el('h3', '', block.text);

    if (block.type === 'p') return el('p', '', block.text);

    if (block.type === 'list') {
      var list = el(block.ordered ? 'ol' : 'ul');
      (block.items || []).forEach(function (item) {
        list.appendChild(el('li', '', item));
      });
      return list;
    }

    if (block.type === 'code') {
      var card = el('div', 'code-card');
      if (block.title) {
        var title = el('div', 'code-title');
        title.appendChild(icon('code'));
        title.appendChild(document.createTextNode(block.title));
        card.appendChild(title);
      }
      var pre = el('pre');
      pre.appendChild(el('code', '', block.text));
      card.appendChild(pre);
      return card;
    }

    if (block.type === 'table') {
      var wrap = el('div', 'table-wrap');
      var table = el('table', 'doc-table');
      var thead = el('thead');
      var headRow = el('tr');
      (block.head || []).forEach(function (head) {
        headRow.appendChild(el('th', '', head));
      });
      thead.appendChild(headRow);
      var tbody = el('tbody');
      (block.rows || []).forEach(function (row) {
        var tr = el('tr');
        row.forEach(function (cell) {
          tr.appendChild(el('td', '', cell));
        });
        tbody.appendChild(tr);
      });
      table.append(thead, tbody);
      wrap.appendChild(table);
      return wrap;
    }

    if (block.type === 'note') {
      var note = el('div', 'doc-note' + (block.tone === 'warning' ? ' warning' : ''));
      var label = block.title || (block.tone === 'warning' ? '注意' : '说明');
      note.appendChild(el('strong', '', label));
      note.appendChild(el('p', '', block.text));
      return note;
    }

    return document.createTextNode('');
  }

  /** 渲染目录链接。 */
  function renderToc(host) {
    if (!host) return;
    host.textContent = '';
    sections.forEach(function (section) {
      var link = el('a', '', section.title);
      link.href = '#' + section.id;
      host.appendChild(link);
    });
  }

  /** 渲染文档正文。 */
  function renderArticle() {
    var article = document.getElementById('doc-article');
    if (!article) return;
    article.textContent = '';
    sections.forEach(function (section) {
      var sec = el('section', 'doc-section');
      sec.id = section.id;
      sec.appendChild(el('h2', '', section.title));
      if (section.summary) sec.appendChild(el('p', 'summary', section.summary));
      var blocks = el('div', 'doc-blocks');
      (section.blocks || []).forEach(function (block) {
        blocks.appendChild(renderBlock(block));
      });
      sec.appendChild(blocks);
      article.appendChild(sec);
    });
  }

  /** 复制固定链接，剪贴板不可用时退回选中隐藏文本框。 */
  function copyPageUrl(button) {
    var done = function () {
      button.textContent = '已复制链接';
      window.setTimeout(function () {
        button.textContent = '复制本页链接';
      }, 2200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(PAGE_URL).then(done).catch(fallback);
    } else {
      fallback();
    }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = PAGE_URL;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { /* 浏览器禁用时保持原提示 */ }
      area.remove();
      done();
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    var urlCode = document.getElementById('page-url');
    if (urlCode) urlCode.textContent = PAGE_URL;
    var copyButton = document.getElementById('copy-url');
    if (copyButton) copyButton.addEventListener('click', function () { copyPageUrl(copyButton); });

    renderToc(document.getElementById('toc-desktop'));
    renderToc(document.getElementById('toc-mobile'));
    renderArticle();

    var count = document.getElementById('section-count');
    if (count) count.textContent = String(sections.length);
  });
})();
