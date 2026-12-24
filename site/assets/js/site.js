/*
 * xTab 独立官网公共脚本（纯 JS，无依赖）：
 * - 浅色/深色主题切换（默认浅色，选择写入 localStorage）；
 * - 导航滚动/移动菜单；
 * - 首屏在线预览按容器宽度等比缩放 1440×900 的 iframe，保持桌面端排版；
 * - 使用已核实的开发者安装包版本，避免旧发布接口覆盖当前下载信息。
 */
(function () {
  'use strict';

  var FALLBACK_VERSION = '0.2.39';
  var DOWNLOAD_BASE = 'https://www.ycwlsoft.com/downloads/xtab';
  // 同版本安装包重新发布时刷新下载缓存，确保与当前组件接口配套。
  var DOWNLOAD_REVISION = '20261224v239';

  // 安装步骤与版本说明与 home 原产品数据保持一致，{file}/{version} 由实际版本替换。
  var installGroups = [
    {
      browser: 'Chromium 系：Chrome / Edge / Opera / Brave / Vivaldi / Yandex / 360 / QQ / 搜狗',
      package: 'chromium',
      steps: [
        '下载并解压 {file}。',
        '打开浏览器扩展管理页（chrome://extensions 或 edge://extensions），开启开发者模式。',
        '选择“加载已解压的扩展程序”，选中解压后包含 manifest.json 的目录。',
      ],
    },
    {
      browser: 'Firefox 115+',
      package: 'firefox',
      steps: [
        '下载 {file}。',
        '打开 about:debugging → “此 Firefox” → “临时载入附加组件”。',
        '选择该 zip 或解压后的 manifest.json；Firefox 包为未签名构建。',
      ],
    },
  ];

  var notes = [
    '当前安装包 v{version}，提供 Chromium 系与 Firefox 115+ 两份 Manifest V3 包，Chromium 包最低 Chrome 120。',
    '浏览器商店暂未上架；离线包为未签名的开发者加载包，并非应用商店签名 CRX。包版本与设置页的应用版本独立。',
    '插件运行于独立沙箱 iframe，保存后仅作者可见，审核通过后公开展示；安装时校验来源，源码按需下载；失败时可手动重试，恢复联网后自动重试。',
    '插件审核通过后可在商城一键安装并添加到桌面；网页版受浏览器 CORS 限制，扩展环境内按站点权限访问网络。',
    'v0.2.37 起 AI 浏览器工具内置通用反调试、登录弹窗自动关闭与拟人化鼠标；扩展版支持在浏览器标签栏右键把当前网址「添加到」分组（Chrome 149+）。',
  ];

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

  /** 生成带版本的离线包文件名。 */
  function zipName(version, browser) {
    return 'xtab-' + version + '-' + browser + '-mv3.zip';
  }

  /** 生成官网托管目录的下载地址；本地文件缺失时由官网路由回退到 GitHub Release。 */
  function downloadUrl(version, browser) {
    return DOWNLOAD_BASE + '/' + zipName(version, browser) + '?v=' + DOWNLOAD_REVISION;
  }

  /** 主题键：仅保存 light/dark，默认浅色。 */
  var THEME_KEY = 'xtab-site-theme';

  /** 应用主题并同步按钮的无障碍文案与浏览器地址栏颜色。 */
  function applyTheme(theme) {
    var next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    var button = document.getElementById('theme-toggle');
    if (button) {
      var label = next === 'dark' ? '切换到浅色主题' : '切换到深色主题';
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#060a12' : '#ffffff');
  }

  /** 初始化主题：读取本地选择，默认浅色；点击按钮切换并持久化。 */
  function initTheme() {
    var saved = '';
    try {
      saved = localStorage.getItem(THEME_KEY) || '';
    } catch (error) {
      saved = '';
    }
    applyTheme(saved === 'dark' ? 'dark' : 'light');
    var button = document.getElementById('theme-toggle');
    if (!button) return;
    button.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (error) {
        // 浏览器禁用本地存储时仅当前页面生效，不阻断切换。
      }
    });
  }

  /** 顶部导航：滚动加白底、移动端菜单展开收起。 */
  function initNav() {
    var nav = document.getElementById('site-nav');
    var toggle = document.getElementById('menu-toggle');
    var menu = document.getElementById('mobile-menu');
    if (!nav) return;

    var onScroll = function () {
      nav.classList.toggle('scrolled', window.scrollY > 50);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    if (toggle && menu) {
      toggle.addEventListener('click', function () {
        var open = menu.style.display === 'block';
        menu.style.display = open ? 'none' : 'block';
        nav.classList.toggle('menu-open', !open);
        toggle.setAttribute('aria-expanded', String(!open));
      });
      var links = menu.querySelectorAll('a');
      Array.prototype.forEach.call(links, function (link) {
        link.addEventListener('click', function () {
          menu.style.display = 'none';
          nav.classList.remove('menu-open');
          toggle.setAttribute('aria-expanded', 'false');
        });
      });
    }
  }

  /** 首屏预览：按容器宽度等比缩放 1440×900 的 iframe，保持桌面端排版且可交互。 */
  function initPreview() {
    var wrap = document.getElementById('preview-body');
    var iframe = document.getElementById('preview-frame');
    if (!wrap || !iframe) return;

    var resize = function () {
      var width = wrap.clientWidth;
      if (width) iframe.style.transform = 'scale(' + width / 1440 + ')';
    };
    iframe.addEventListener('load', function () {
      wrap.classList.add('loaded');
      resize();
    });
    resize();
    if (window.ResizeObserver) {
      new ResizeObserver(resize).observe(wrap);
    } else {
      window.addEventListener('resize', resize);
    }
  }

  /** 用版本与下载地址填充页面上的占位元素。 */
  function applyRelease(release) {
    var version = release.version || FALLBACK_VERSION;
    Array.prototype.forEach.call(document.querySelectorAll('.js-version'), function (el) {
      el.textContent = version;
    });

    var chromium = release.downloadUrl || downloadUrl(version, 'chromium');
    var firefox = release.downloadUrlFirefox || downloadUrl(version, 'firefox');
    var links = [
      ['download-chromium', chromium],
      ['download-chromium-link', chromium],
      ['download-firefox', firefox],
      ['download-firefox-link', firefox],
    ];
    links.forEach(function (pair) {
      var el = document.getElementById(pair[0]);
      if (el) el.href = pair[1];
      var text = document.getElementById(pair[0].replace(/-link$/, '') + '-url');
      if (text) text.textContent = pair[1];
    });

    var installHost = document.getElementById('install-groups');
    if (installHost) {
      installHost.textContent = '';
      installGroups.forEach(function (group) {
        var col = document.createElement('div');
        var title = document.createElement('h4');
        title.textContent = group.browser;
        var list = document.createElement('ol');
        group.steps.forEach(function (step) {
          var li = document.createElement('li');
          var num = document.createElement('span');
          num.textContent = String(list.children.length + 1);
          var body = document.createElement('span');
          body.textContent = step.replaceAll('{file}', zipName(version, group.package));
          li.append(num, body);
          list.appendChild(li);
        });
        col.append(title, list);
        installHost.appendChild(col);
      });
    }

    var notesHost = document.getElementById('release-notes');
    if (notesHost) {
      notesHost.textContent = '';
      notes.forEach(function (note) {
        var li = document.createElement('li');
        li.appendChild(icon('check'));
        var text = document.createElement('span');
        text.textContent = note.replaceAll('{version}', version);
        li.appendChild(text);
        notesHost.appendChild(li);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    initTheme();
    initNav();
    initPreview();
    // 安装包版本取自 public/manifest.json；旧 latest-version 仍指向历史发布。
    applyRelease({ version: FALLBACK_VERSION });
  });
})();
