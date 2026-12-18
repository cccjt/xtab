// ==UserScript==
// @name 看电影
// @description 看电影：内置资源站 API，实时获取影片，支持分类/搜索/筛选/在线播放，资源站可增删改
// @version 1.2.6
// @author CCC
// @require vue3
// ==/UserScript==

/* global Vue, root, GM_info, GM_addStyle, GM_openDetail, GM_closeDetail, GM_onBeforeDetailClose, GM_setDetailOptions, GM_onViewChange, GM_onLayoutChange, GM_onDispose, GM_fetch, GM_cloudStorage, GM_openURL, GM_createMedia */

const EXTERNAL_PLAYER = 'https://m3u8-player.com/#';

const DEFAULT_SITES = [
  { id: 'yyzy', name: 'YY资源', base: 'https://api.yyzy-tv.vip/inc/apijson.php' },
  { id: 'wwzy', name: 'WW资源', base: 'https://api.wlzy.tv/inc/apijson.php' },
];

// 新增偏好保持旧版默认值；窗口尺寸优先使用视口百分比。
const DEFAULT_PREFERENCES = { fullscreen: false, width: '90%', height: '88%', theme: 'dark' };
function normalizeDimension(value, label, min, max) {
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?%$/.test(text)) {
    const number = Number(text.slice(0, -1));
    if (number > 0 && number <= 100) return number + '%';
  } else if (/^\d+(?:\.\d+)?(?:px)?$/.test(text)) {
    const number = Number(text.replace(/px$/, ''));
    if (number >= min && number <= max) return number;
  }
  throw Error(label + '请输入 0% 至 100%（不含 0），或 ' + min + '–' + max + ' 像素');
}
function normalizePreferences(value) {
  const next = { ...DEFAULT_PREFERENCES, ...(value || {}) };
  if (typeof next.fullscreen !== 'boolean' || !['dark', 'light'].includes(next.theme)) throw Error('窗口或外观设置格式无效');
  return { fullscreen: next.fullscreen, width: normalizeDimension(next.width, '宽度', 240, 1920), height: normalizeDimension(next.height, '高度', 160, 1440), theme: next.theme };
}

// 旧像素设置按宿主视口换算为百分比草稿，拖动时统一以百分比保存。
function createPreferenceDraft(value) {
  const draft = { ...value };
  for (const key of ['width', 'height']) {
    const size = draft[key];
    const viewport = GM_info.viewport?.[key];
    const percent = typeof size === 'number' ? (viewport > 0 ? size / viewport * 100 : parseFloat(DEFAULT_PREFERENCES[key])) : parseFloat(size);
    draft[key] = Math.min(100, Math.max(1, Math.round(percent))) + '%';
  }
  return draft;
}

const SORTS = [
  { id: '', name: '最新' },
  { id: 'hits', name: '热门' },
  { id: 'score', name: '评分' },
];

function normalizeBase(input) {
  let base = String(input || '').trim();
  try {
    const u = new URL(base);
    if (!/^https?:$/.test(u.protocol)) throw Error('仅支持 http/https');
    base = u.href;
  } catch (e) {
    throw Error('资源站地址无效：' + e.message);
  }
  return base;
}

function apiUrl(base, params) {
  const u = new URL(base);
  Object.keys(params || {}).forEach((k) => {
    const v = params[k];
    if (v !== '' && v !== undefined && v !== null) u.searchParams.set(k, v);
  });
  return u.href;
}

function parseLines(vod) {
  const froms = String(vod.vod_play_from || '').split('$$$').filter(Boolean);
  const urlBlocks = String(vod.vod_play_url || '').split('$$$');
  return froms.map((name, i) => {
    const eps = urlBlocks[i] || '';
    const list = eps.split('#').map((seg) => {
      const at = seg.indexOf('$');
      if (at < 0) return null;
      return { name: seg.slice(0, at), url: seg.slice(at + 1) };
    }).filter(Boolean);
    return { name, episodes: list };
  }).filter((l) => l.episodes.length);
}

GM_addStyle(`
  #root{container-type:size;width:100%;height:100%;box-sizing:border-box;overflow:hidden}
  .mv{width:100%;height:100%;box-sizing:border-box;overflow:hidden;display:flex;flex-direction:column;
    background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;
    font-size:clamp(11px,min(1.45cqw,2cqh),14px)}
  .mv button,.mv input,.mv select{font:inherit;color:inherit}
  .mv button{cursor:pointer}
  .mv a{color:inherit;text-decoration:none}
  .mv .ell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

  /* ---------- 卡片视图 ---------- */
  .launch{width:100%;height:100%;box-sizing:border-box;border:0;background:linear-gradient(135deg,#ff6b00,#ff3d00);
    color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5em;position:relative}
  .launch:hover{filter:brightness(1.08)}.launch:focus-visible{outline:3px solid #fff;outline-offset:-6px}
  .launch svg{width:clamp(40px,min(38cqw,42cqh),80px);height:clamp(40px,min(38cqw,42cqh),80px)}
  .launch .t{font-weight:700;font-size:clamp(14px,min(7cqw,9cqh),24px);letter-spacing:.05em}
  .launch .s{opacity:.85;font-size:clamp(10px,min(3.4cqw,4.5cqh),14px)}

  /* ---------- 详情外壳 ---------- */
  .shell{flex:1;min-height:0;display:flex;overflow:hidden}
  .side{width:clamp(96px,14%,160px);flex-shrink:0;background:var(--side);border-right:1px solid var(--line);
    display:flex;flex-direction:column;overflow:auto;padding:.8em .5em;gap:.35em}
  .side .logo{font-weight:800;color:#ff7a1a;font-size:1.25em;padding:.2em .5em .7em;letter-spacing:.04em}
  .side .nav{border:0;background:transparent;text-align:left;padding:.55em .7em;border-radius:.5em;color:var(--muted)}
  .side .nav:hover{background:var(--hover);color:var(--text)}
  .side .nav.on{background:#ff6b00;color:#fff;font-weight:600}
  .side .foot{margin-top:auto;padding-top:.6em;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:.3em}
  .side .foot button{border:1px solid var(--border);background:var(--field);border-radius:.5em;padding:.45em .6em;color:var(--text);text-align:left}
  .side .foot button:hover{border-color:#ff6b00;color:var(--text)}

  .main{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}
  .topbar{flex-shrink:0;min-height:54px;box-sizing:border-box;display:flex;align-items:center;gap:12px;padding:8px 104px 8px 16px;border-bottom:1px solid var(--line)}
  .search{display:flex;flex:1;min-width:0;max-width:340px;border:1px solid var(--border);border-radius:2em;overflow:hidden;background:var(--field)}
  .search input{flex:1;min-width:0;border:0;background:transparent;padding:.6em 1em;outline:0}
  .search button{border:0;background:#ff6b00;color:#fff;padding:0 1.2em;font-weight:600}
  .stats{margin-left:auto;flex-shrink:0;white-space:nowrap;color:var(--muted);font-size:.9em;display:flex;gap:1em}
  .stats b{color:var(--accent-text)}
  .filters{flex-shrink:0;display:flex;gap:1.2em;padding:.5em clamp(.6em,2%,1.2em);border-bottom:1px solid var(--field);flex-wrap:wrap}
  .filters .grp{display:flex;align-items:center;gap:.4em}
  .filters .grp span{color:var(--muted);margin-right:.2em}
  .chip{border:1px solid transparent;background:transparent;color:var(--muted);padding:.3em .7em;border-radius:1em}
  .chip:hover{color:var(--text)}.chip.on{background:var(--line);color:var(--text);border-color:var(--border)}

  .scroll{flex:1;min-height:0;overflow:auto;padding:clamp(.6em,2%,1.2em)}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(clamp(110px,12cqw,180px),1fr));gap:clamp(.6em,1.2cqw,1.1em)}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:.55em;overflow:hidden;text-align:left;padding:0;display:flex;flex-direction:column;transition:transform .15s,border-color .15s}
  .card:hover{transform:translateY(-3px);border-color:#ff6b00}
  .card:focus-visible{outline:2px solid #ff6b00}
  .poster{aspect-ratio:2/3;width:100%;background:var(--field);object-fit:cover;display:block}
  .card .meta{padding:.5em .6em;display:flex;flex-direction:column;gap:.2em}
  .card .nm{font-weight:600;font-size:.95em}
  .card .rm{color:var(--accent-text);font-size:.8em}
  .card .tm{color:var(--muted);font-size:.75em}
  .state{padding:2em;text-align:center;color:var(--muted)}
  .pager{display:flex;justify-content:center;align-items:center;gap:.5em;padding:1.2em 0;flex-wrap:wrap}
  .pager button{border:1px solid var(--border);background:var(--field);border-radius:.4em;padding:.4em .8em}
  .pager button:hover:not(:disabled){border-color:#ff6b00;color:var(--text)}
  .pager button:disabled{opacity:.4;cursor:default}
  .pager .pg{border:1px solid var(--border);background:var(--field);border-radius:.4em;padding:.4em .75em}
  .pager .pg.on{background:#ff6b00;border-color:#ff6b00;color:#fff}

  /* 窗口操作始终固定右上角，搜索与播放器为它预留空间。 */
  .window-actions{position:absolute;right:12px;top:9px;z-index:12;display:flex;gap:6px}
  .window-actions button{display:grid;place-items:center;width:34px;height:34px;padding:0;border:1px solid var(--border);border-radius:8px;background:var(--field);color:var(--muted)}
  .window-actions button:hover{background:var(--hover);color:var(--text);border-color:#627089}
  .window-actions button:focus-visible{outline:2px solid #ff8a3d;outline-offset:2px}
  .window-actions .window-close:hover{background:#b3323b;border-color:#db4a54;color:#fff}
  .window-actions button:disabled{opacity:.5;cursor:wait}
  .window-actions svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
  @container (max-width:620px){.stats{display:none}.topbar{padding-left:10px;gap:8px}.search button{padding:0 .7em}.search input{padding:.6em .7em}}

  /* ---------- 播放层 ---------- */
  .player{position:absolute;inset:0;background:var(--bg);display:flex;flex-direction:column;z-index:5}
  .phead{display:flex;align-items:center;gap:.7em;min-height:54px;box-sizing:border-box;padding:8px 104px 8px 16px;border-bottom:1px solid var(--line);flex-shrink:0}
  .phead .back{border:1px solid var(--border);background:var(--field);border-radius:.4em;padding:.35em .8em}
  .phead .ttl{font-weight:700;font-size:1.05em}
  .pbody{flex:1;min-height:0;display:flex;overflow:hidden}
  .stage{flex:1;min-width:0;display:flex;flex-direction:column;padding:clamp(.6em,1.5%,1.2em);gap:.7em;overflow:auto}
  .video{width:100%;aspect-ratio:16/9;background:#000;border-radius:.4em;overflow:hidden}
  .video video{width:100%;height:100%;display:block}
  .vph{width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);flex-direction:column;gap:.5em}
  .desc{color:var(--muted);line-height:1.6;font-size:.9em}
  .desc h3{margin:0 0 .4em;color:var(--text)}
  .eps{width:clamp(200px,26%,340px);flex-shrink:0;border-left:1px solid var(--line);display:flex;flex-direction:column;overflow:hidden;background:var(--side)}
  .eps .h{padding:.7em .9em;border-bottom:1px solid var(--line);font-weight:600}
  .linebar{display:flex;gap:.4em;padding:.6em .8em;flex-wrap:wrap;border-bottom:1px solid var(--field)}
  .linebar button{border:1px solid var(--border);background:var(--field);border-radius:.4em;padding:.3em .7em;font-size:.85em}
  .linebar button.on{background:#ff6b00;border-color:#ff6b00;color:#fff}
  .epgrid{flex:1;min-height:0;overflow:auto;padding:.6em .8em;display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));grid-auto-rows:max-content;gap:.45em;align-content:start}
  .epgrid button{border:1px solid var(--border);background:var(--field);border-radius:.35em;padding:.5em .3em;font-size:.82em;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .eps{width:var(--eps-width,clamp(200px,26%,340px))}
  .player-resizer{flex:0 0 12px;margin:0 -6px;position:relative;z-index:6;cursor:col-resize;touch-action:none;background:transparent;outline:none}
  .player-resizer::before{content:'';position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:2px;height:42px;border-radius:2px;background:var(--border);opacity:.8;transition:background .12s,height .12s}
  .player-resizer:hover::before,.player-resizer.dragging::before,.player-resizer:focus-visible::before{background:#ff8a3d;height:64px;opacity:1}
  .player-resizer:focus-visible{outline:2px solid #ff8a3d;outline-offset:-2px;border-radius:4px}
  .epgrid button:hover{border-color:#ff6b00}
  .epgrid button.on{background:#ff6b00;border-color:#ff6b00;color:#fff;font-weight:600}

  /* ---------- 站点管理 ---------- */
  .settings{position:absolute;inset:0;background:var(--bg);z-index:9;overflow:auto;padding:64px clamp(1em,4%,2.4em) 24px}
  .settings .box{max-width:760px;margin:0 auto;background:var(--panel);border:1px solid var(--line);border-radius:.7em;padding:1.4em}
  .settings h2{margin:0 0 .2em}
  .settings .hint{color:var(--muted);font-size:.85em;margin-bottom:1.2em}
  .settings .close{float:right;border:1px solid var(--border);background:var(--field);border-radius:.4em;padding:.35em .8em}
  .slist{display:flex;flex-direction:column;gap:.6em;margin-bottom:1.4em}
  .sitem{display:flex;align-items:center;gap:.6em;border:1px solid var(--line);border-radius:.5em;padding:.6em .8em;background:var(--field)}
  .sitem .info{flex:1;min-width:0}
  .sitem .nm{font-weight:600}
  .sitem .u{color:var(--muted);font-size:.78em}
  .sitem button{border:1px solid var(--border);background:var(--hover);border-radius:.4em;padding:.35em .6em}
  .sitem button.del{color:var(--danger)}
  .addrow{display:flex;gap:.5em;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:1.2em}
  .addrow input{border:1px solid var(--border);background:var(--input);border-radius:.4em;padding:.55em .7em;flex:1;min-width:180px}
  .addrow button{border:0;background:#ff6b00;color:#fff;border-radius:.4em;padding:.55em 1.1em;font-weight:600}
  .ferr{color:var(--danger);font-size:.85em;min-height:1em}

  /* 橙色主操作配合两套中性色，所有可编辑区保持一致的对比度。 */
  .mv{--bg:#0f1115;--side:#151922;--panel:#151a24;--field:#1b2130;--input:#0f131b;--hover:#242c3a;--line:#2a3242;--border:#3d485c;--text:#e8e8ea;--muted:#a1aabc;--danger:#ff8f95;--accent-text:#ffa566;color-scheme:dark}
  .mv.theme-light{--bg:#f5f6f8;--side:#fff;--panel:#fff;--field:#edf0f5;--input:#fff;--hover:#e3e8ef;--line:#dfe3e9;--border:#c3ccd8;--text:#202a3b;--muted:#5d6a7e;--danger:#b32335;--accent-text:#ac4600;color-scheme:light}
  .mv button:disabled{cursor:wait;opacity:.5}.mv button:focus-visible,.mv input:focus-visible{outline:2px solid #ff7a1a;outline-offset:3px}
  .launch:disabled{cursor:wait}.launch .s{max-width:90%;text-align:center}
  .side .foot button{display:flex;align-items:center;gap:8px;padding:10px 12px}.side .foot svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.5;flex:none}
  .settings{box-sizing:border-box;padding:64px 24px 24px;font-size:14px}
  .settings .box{box-sizing:border-box;width:var(--settings-width);max-width:none;padding:28px 32px;border-radius:16px;box-shadow:0 16px 50px #00000012}
  .settings-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.settings-heading .eyebrow{font-size:10px;letter-spacing:.12em;color:var(--muted)}.settings h2{font-size:26px;line-height:1.4;margin:4px 0 0}.settings .close{float:none;padding:8px 16px}
  .storage-status{font-size:12px;color:var(--muted);padding-bottom:20px;margin:10px 0 0;border-bottom:1px solid var(--line)}
  .settings-section{padding:24px 0;border-bottom:1px solid var(--line)}.settings-section.window-settings{padding-top:0}.settings-section h3{font-size:16px;margin:0 0 6px}.settings .hint{font-size:12px;line-height:1.6;margin:6px 0 18px}
  .settings fieldset{border:0;padding:0;margin:0;min-width:0}.settings input[type=text],.settings input[type=url]{width:100%;min-width:0;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--input);outline-offset:2px}
  .setting-toggle{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:14px 16px;background:var(--field);border:1px solid var(--line);border-radius:10px;margin:16px 0}.setting-toggle b{font-weight:600}.setting-toggle small{display:block;color:var(--muted);font-size:12px;margin-top:5px}.setting-toggle input{width:20px;height:20px;accent-color:#f06400;flex:none}
  .dimension-grid,.site-fields{display:grid;grid-template-columns:1fr 1fr;gap:16px}.dimension-grid label,.site-fields label{display:flex;flex-direction:column;gap:8px;font-size:12px;color:var(--muted)}
  .theme-heading{font-size:12px;color:var(--muted);margin-bottom:10px}.theme-options{display:grid;grid-template-columns:1fr 1fr;gap:12px}.theme-options label{position:relative;display:grid;grid-template-columns:1fr auto;gap:8px;padding:12px;border:1px solid var(--border);border-radius:10px;cursor:pointer}.theme-options label.selected{border:2px solid #f47720;padding:11px}.theme-options input{position:absolute;right:12px;bottom:13px;accent-color:#f06400}.theme-options b,.theme-options small{grid-column:1}.theme-options small{font-size:11px;color:var(--muted)}
  .theme-preview{grid-column:1 / -1;height:48px;border-radius:5px;padding:8px 8px 8px 22%;box-sizing:border-box;display:flex;gap:6px;border-left:12px solid #d4dbe4}.theme-preview i{display:block;flex:1;border-radius:3px;background:#fff}.light-preview{background:#e9edf3}.dark-preview{background:#101622;border-left-color:#252d3d}.dark-preview i{background:#333f54}
  .section-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.settings button{border:1px solid var(--border);background:var(--field);border-radius:7px;padding:8px 12px;white-space:nowrap}.settings .primary{background:#db5400;border-color:#db5400;color:#fff;font-weight:600}.settings .primary:hover{background:#bf4900}
  .slist{margin:18px 0}.sitem{padding:12px;gap:12px}.sitem.editing{border-color:#f47720}.sitem .nm{line-height:1.6}.sitem .u{margin-top:3px;font-size:11px}.site-actions{display:flex;gap:6px;flex:none}.sitem button{padding:6px 9px;font-size:12px}.current-badge{display:inline-block;font-size:10px;font-weight:500;padding:1px 6px;border-radius:4px;background:var(--hover);color:var(--accent-text);margin-left:6px}
  .site-form{padding:16px;background:var(--field);border-radius:10px}.site-form h4{margin:0 0 14px;font-size:13px}.site-fields{grid-template-columns:minmax(0,1fr) minmax(0,2fr)}.ferr{margin-top:14px;line-height:1.5}
  .settings.is-compact{padding:58px 12px 16px}.settings.is-compact .box{padding:18px 16px}.settings.is-compact .sitem{align-items:flex-start;flex-wrap:wrap}.settings.is-compact .sitem .info{flex-basis:100%}.settings.is-compact .site-actions{margin-left:auto}.settings.is-compact .site-fields{grid-template-columns:1fr}.settings.is-compact .settings-section{padding:20px 0}
  .settings.is-narrow .dimension-grid{grid-template-columns:1fr}.settings.is-narrow{padding-left:6px;padding-right:6px}.settings.is-narrow .box{padding:14px 12px}
  /* 设置宽度与断点在打开时固定；缩窄窗口只滚动，不重新排版。 */
  .settings .settings-close{position:sticky;right:0;display:grid;place-items:center;flex:none;width:36px;height:36px;padding:0;color:var(--muted)}.settings-close:hover{background:var(--hover);color:var(--text)}.settings-close svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round}

  /* 拖拽条沿用主题色，数值与标签分列，原生 range 保留键盘操作。 */
  .dimension-grid .dimension-slider{gap:10px;padding:14px 16px;border:1px solid var(--border);border-radius:10px;background:var(--input)}
  .dimension-slider>span{display:flex;align-items:center;justify-content:space-between;gap:12px}.dimension-slider output{font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--accent-text)}
  .dimension-slider input[type=range]{width:100%;height:24px;margin:0;accent-color:#f47720;cursor:ew-resize;touch-action:none;min-width:0}.dimension-slider input:disabled{cursor:wait}
  /* 分类独立滚动；换源弹层随可用高度收缩，极矮窗口内整体滚动以保留所有操作。 */
  .side{overflow:hidden}.nav-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:.35em}.side .foot{flex:none;margin-top:8px}
  .side .foot .source-toggle{padding:9px 10px;gap:5px}.source-label{min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}.source-label small{font-size:10px;color:var(--muted)}.source-label b{font-size:12px;font-weight:600}.source-toggle svg{transition:transform .15s}.source-toggle svg.expanded{transform:rotate(180deg)}
  .source-backdrop{position:absolute;inset:0;z-index:13;background:transparent}.source-picker{position:absolute;left:12px;--source-bottom:clamp(12px,calc(100% - 240px),120px);bottom:var(--source-bottom);z-index:14;width:min(310px,calc(100% - 24px));max-height:calc(100% - var(--source-bottom) - 12px);overflow:auto;overscroll-behavior:contain;box-sizing:border-box;display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--border);border-radius:14px;box-shadow:0 14px 48px #0005;padding:16px;font-size:13px}
  .source-picker header{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;flex:none}.source-picker h3{margin:0;font-size:15px}.source-picker header p{font-size:11px;color:var(--muted);margin:6px 0 14px}.source-dismiss{border:0;background:transparent;color:var(--muted);font-size:22px!important;line-height:1;padding:0 3px}
  .source-options{flex-shrink:0;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px}.source-options button{display:flex;align-items:center;gap:12px;justify-content:space-between;width:100%;text-align:left;border:1px solid transparent;background:var(--field);border-radius:8px;padding:11px 12px}.source-options button:hover{border-color:var(--border)}.source-options button.selected{border-color:#e16b19;background:var(--hover)}.source-options small{font-size:10px;white-space:nowrap;color:var(--muted)}.source-options button.selected small{color:var(--accent-text)}
  .source-message{font-size:12px;color:var(--muted);line-height:1.5;margin:10px 0 0}.source-message.error{color:var(--danger)}.source-manage{flex:none;margin-top:12px;padding:10px 0 0;border:0;border-top:1px solid var(--line);background:transparent;text-align:left;color:var(--muted)!important;font-size:12px!important}
`);

const { createApp, ref, computed, onMounted } = Vue;

const app = createApp({
  setup() {
    const view = ref(GM_info.view);
    const sites = ref([]);
    const siteId = ref('');
    const showSettings = ref(false);
    const settingsLayout = ref({ width: 820, compact: false, narrow: false });
    const preferences = ref({ ...DEFAULT_PREFERENCES });
    const preferenceDraft = ref({ ...DEFAULT_PREFERENCES });
    const opening = ref(false);
    const err = ref('');

    const categories = ref([{ id: '', name: '全部' }]);
    const categoryTypeMap = {};
    const sorts = SORTS;
    const category = ref('');
    const sort = ref('');
    const keyword = ref('');
    const page = ref(1);
    const pagecount = ref(1);
    const total = ref(0);
    const movies = ref([]);
    const loading = ref(false);
    const listError = ref('');
    const playerError = ref('');
    const showSourcePicker = ref(false);
    const sourceError = ref('');
    // 三类异步任务独立失效，返回、换源和销毁后不接受过期回调。
    let listRequest = 0, movieRequest = 0, playbackSession = 0;

    const detail = ref(null);
    const lines = computed(() => (detail.value ? parseLines(detail.value) : []));
    const lineIndex = ref(0);
    const epIndex = ref(0);
    const inPlayer = ref(false);
    const playUrl = ref('');
    const videoBox = ref(null);
    const epsWidth = ref(null);
    const playerResizing = ref(false);
    let mediaPlayer = null;
    let playerResize = null;
    let rectFrame = 0;

    const site = computed(() => sites.value.find((s) => s.id === siteId.value) || null);
    const pages = computed(() => {
      const cur = page.value, pc = pagecount.value;
      if (pc <= 7) return Array.from({ length: pc }, (_, i) => i + 1);
      const set = new Set([1, pc, cur - 1, cur, cur + 1]);
      [...set].filter((n) => n >= 1 && n <= pc).sort((a, b) => a - b);
      const out = [];
      let last = 0;
      [1, cur - 1, cur, cur + 1, pc].filter((n) => n >= 1 && n <= pc).sort((a, b) => a - b).forEach((n) => {
        if (last && n - last > 1) out.push('...' + n);
        else out.push(n);
        last = n;
      });
      return out;
    });

    const unwatch = GM_onViewChange((v) => { view.value = v; });

    function toastError(e) { err.value = e && e.message ? e.message : String(e || '出错了'); }

    const settingsReady = ref(false);
    const settingsBusy = ref(false);
    const storageInfo = ref('正在读取设置…');
    const settingsDirty = ref(false);
    let savedConfig = '', flushTask = null, settingsRevision = 0;
    // 先读完整设置，兼容旧版两键；读取失败不以默认值覆盖已有本地数据。
    async function loadSites() {
      const revision = ++settingsRevision;
      settingsReady.value = false;
      formError.value = '';
      storageInfo.value = '正在读取设置…';
      try {
        const config = await GM_cloudStorage.getItem('movie:settings');
        let savedSites, savedId;
        if (config !== null) {
          if (config?.version !== 1 || !Array.isArray(config.sites) || !config.sites.length) throw Error('保存的资源站设置格式无效');
          savedSites = config.sites; savedId = config.siteId;
        } else {
          savedSites = await GM_cloudStorage.getItem('movie:sites');
          savedId = await GM_cloudStorage.getItem('movie:siteId');
          if (savedSites !== null && !Array.isArray(savedSites)) throw Error('旧版资源站设置格式无效');
        }
        const loaded = Array.isArray(savedSites) && savedSites.length ? savedSites : DEFAULT_SITES;
        if (loaded.some(item => !item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.base !== 'string')) throw Error('资源站配置不完整');
        const loadedPreferences = normalizePreferences(config?.preferences);
        if (revision !== settingsRevision || dimensionDisposed) return false;
        sites.value = JSON.parse(JSON.stringify(loaded));
        preferences.value = loadedPreferences; preferenceDraft.value = createPreferenceDraft(loadedPreferences);
        siteId.value = sites.value.some(item => item.id === savedId) ? savedId : sites.value[0].id;
        settingsReady.value = true;
        savedConfig = JSON.stringify(currentConfig()); settingsDirty.value = false;
        storageInfo.value = '已读取本地设置';
        return true;
      } catch (error) {
        if (revision !== settingsRevision || dimensionDisposed) return false;
        formError.value = '读取设置失败：' + (error.message || error);
        storageInfo.value = '读取失败，暂不能修改；请重试';
        return false;
      }
    }

    // 用户修改即时应用并保存本地；关闭前只重试未保存的修改。
    function currentConfig() {
      return JSON.parse(JSON.stringify({ version: 1, sites: sites.value, siteId: siteId.value, preferences: normalizePreferences(preferences.value) }));
    }
    function markSettingsChanged() {
      settingsDirty.value = JSON.stringify(currentConfig()) !== savedConfig;
      storageInfo.value = settingsDirty.value ? '修改已生效，等待本地保存' : '设置未更改';
      if (settingsDirty.value) void flushSettings().catch(() => {});
    }
    async function saveSites(nextSites, nextId, nextPreferences = preferences.value) {
      if (!settingsReady.value || settingsBusy.value) return false;
      const next = normalizePreferences(nextPreferences);
      sites.value = JSON.parse(JSON.stringify(nextSites)); siteId.value = nextId; preferences.value = next;
      formError.value = ''; markSettingsChanged();
      try { await flushSettings(); return true; } catch { return false; }
    }
    // 关闭前保持沙箱存活，等待写入确认；失败保留本次修改和窗口供重试。
    function flushSettings() {
      if (flushTask) return flushTask;
      if (!settingsReady.value || !settingsDirty.value) return Promise.resolve();
      settingsBusy.value = true; storageInfo.value = '正在保存设置…';
      flushTask = (async () => {
        try {
          while (settingsDirty.value) {
            const config = currentConfig();
            await GM_cloudStorage.setItem('movie:settings', config);
            savedConfig = JSON.stringify(config);
            settingsDirty.value = JSON.stringify(currentConfig()) !== savedConfig;
          }
          storageInfo.value = '已保存到本机';
        } catch (error) {
          openSettings();
          formError.value = '保存失败：' + (error.message || error);
          storageInfo.value = '保存失败，修改仍保留，请再次关闭窗口重试';
          throw error;
        } finally { settingsBusy.value = false; flushTask = null; }
      })();
      return flushTask;
    }
    async function retrySettings() { if (settingsBusy.value) return; if (await loadSites()) { preferenceDraft.value = createPreferenceDraft(preferences.value); if (view.value === 'detail') await loadList(); } }
    GM_onDispose(GM_cloudStorage.onChange(event => {
      if (event.key != null && !['movie:settings','movie:sites','movie:siteId'].includes(event.key) || settingsDirty.value || settingsBusy.value || dimensionDisposed) return;
      void retrySettings();
    }));

    const dimensionError = ref('');
    let pendingSize = null, dimensionTask = null, dimensionDisposed = false;
    let dimensionDrag = null;
    // 详情居中，补回 iframe 左侧偏移，得到不随弹窗宽度变化的页面坐标。
    function dimensionPointerX(event) {
      const viewport = GM_info.viewport?.width || window.innerWidth;
      return event.clientX + (viewport - window.innerWidth) / 2;
    }
    // 固定本次滑轨长度并捕获指针，避免原生 range 随自身容器缩放反复换算。
    function startDimensionDrag(key, event) {
      if (event.button !== 0 || dimensionDrag || dimensionDisposed || settingsBusy.value || !settingsReady.value) return;
      const target = event.currentTarget, rect = target.getBoundingClientRect();
      if (rect.width <= 16) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
      try { target.setPointerCapture(event.pointerId); } catch { return; }
      const travel = rect.width - 16, current = parseFloat(preferenceDraft.value[key]);
      const thumb = rect.left + 8 + travel * (current - 1) / 99;
      const value = Math.abs(event.clientX - thumb) <= 12 ? current : Math.min(100, Math.max(1, Math.round(1 + (event.clientX - rect.left - 8) / travel * 99)));
      dimensionDrag = { target, pointerId: event.pointerId, key, x: dimensionPointerX(event), value, travel };
      previewDimension(key, value);
    }
    function moveDimensionDrag(event) {
      const drag = dimensionDrag;
      if (!drag || event.pointerId !== drag.pointerId) return;
      event.preventDefault();
      const value = Math.min(100, Math.max(1, Math.round(drag.value + (dimensionPointerX(event) - drag.x) / drag.travel * 99)));
      if (value !== parseFloat(preferenceDraft.value[drag.key])) previewDimension(drag.key, value);
    }
    // 取消、释放或销毁都结束捕获；后续键盘操作继续使用原生 range 的 input。
    function endDimensionDrag(event) {
      const drag = dimensionDrag;
      if (!drag || event && event.pointerId !== drag.pointerId) return;
      dimensionDrag = null;
      try { drag.target.releasePointerCapture(drag.pointerId); } catch {}
    }
    function onDimensionInput(key, event) {
      if (dimensionDrag) { event.target.value = parseFloat(preferenceDraft.value[key]); return; }
      return previewDimension(key, event.target.value);
    }
    GM_onDispose(() => endDimensionDrag());
    // 拖动直接更新当前窗口；串行合并最新尺寸，避免旧请求覆盖新输入。
    function previewDimension(key, value) {
      if (dimensionDisposed || settingsBusy.value || !settingsReady.value || view.value !== 'detail' || !['width', 'height'].includes(key)) return;
      const percent = Number(value);
      if (!Number.isFinite(percent)) return;
      preferenceDraft.value[key] = Math.min(100, Math.max(1, Math.round(percent))) + '%';
      preferences.value = normalizePreferences({ ...preferences.value, [key]: preferenceDraft.value[key] });
      markSettingsChanged();
      return queueDetailOptions({ width: preferences.value.width, height: preferences.value.height, fullscreen: false });
    }
    // 风格无需保存按钮；默认全屏开关同时调整当前窗口，尺寸保留为还原值。
    function updatePreference(key, value) {
      if (dimensionDisposed || settingsBusy.value || !settingsReady.value || !['theme', 'fullscreen'].includes(key)) return;
      preferences.value = normalizePreferences({ ...preferences.value, [key]: value });
      preferenceDraft.value[key] = preferences.value[key]; markSettingsChanged();
      if (key === 'fullscreen') return queueDetailOptions({ fullscreen: preferences.value.fullscreen });
    }
    function queueDetailOptions(options) {
      pendingSize = { ...pendingSize, ...options };
      dimensionError.value = '';
      if (dimensionTask) return dimensionTask;
      dimensionTask = (async () => {
        try {
          while (pendingSize && !dimensionDisposed) {
            const options = pendingSize;
            pendingSize = null;
            try {
              await GM_setDetailOptions(options);
              if (!dimensionDisposed) maximized.value = options.fullscreen;
            } catch (error) {
              if (!dimensionDisposed && !pendingSize) dimensionError.value = '调整窗口失败：' + (error.message || error);
            }
          }
        } finally { dimensionTask = null; }
      })();
      return dimensionTask;
    }
    GM_onDispose(() => { dimensionDisposed = true; pendingSize = null; });

    // 设置直接读取当前生效值，收起设置不会丢失本次修改。
    function openSettings() {
      // 每次新打开才采集尺寸，实时缩放与错误提示不改变当前设置布局。
      if (!showSettings.value) {
        const width = window.innerWidth;
        const compact = width <= 620, narrow = width <= 380;
        const gutter = narrow ? 6 : compact ? 12 : 24;
        settingsLayout.value = { width: Math.min(820, Math.max(200, width - gutter * 2 - 16)), compact, narrow };
      }
      showSourcePicker.value = false;
      preferenceDraft.value = createPreferenceDraft(preferences.value);
      formError.value = '';
      showSettings.value = true;
    }
    function buildParams() {
      const p = { ac: 'videolist', pg: page.value };
      if (keyword.value) p.wd = keyword.value;
      if (category.value) p.t = category.value;
      return p;
    }

    async function loadList() {
      if (!site.value) return;
      const request = ++listRequest;
      loading.value = true;
      listError.value = '';
      try {
        const url = apiUrl(site.value.base, buildParams());
        const res = await GM_fetch(url, { timeout: 20000 });
        if (!res.ok) throw Error('HTTP ' + res.status);
        let data;
        try { data = await res.json(); } catch { throw Error('资源站未返回有效影片数据，请切换资源站或检查接口地址'); }
        if (request !== listRequest) return;
        if (!data || !Array.isArray(data.list)) throw Error('返回数据格式无效');
        let list = data.list;
        if (sort.value === 'hits') list = list.slice().sort((a, b) => (Number(b.vod_hits) || 0) - (Number(a.vod_hits) || 0));
        if (sort.value === 'score') list = list.slice().sort((a, b) => (Number(b.vod_score) || 0) - (Number(a.vod_score) || 0));
        // 无搜索词时，用当前页数据聚合分类（type_id -> type_name），供分类栏使用
        if (!keyword.value) {
          data.list.forEach((v) => { if (v.type_id) categoryTypeMap[v.type_id] = v.type_name; });
          const ids = Object.keys(categoryTypeMap);
          if (ids.length) {
            categories.value = [{ id: '', name: '全部' }].concat(
              ids.sort((a, b) => Number(a) - Number(b)).map((id) => ({ id, name: categoryTypeMap[id] }))
            );
          }
        }
        movies.value = list;
        page.value = Number(data.page) || 1;
        pagecount.value = Number(data.pagecount) || 1;
        total.value = Number(data.total) || 0;
      } catch (e) {
        if (request !== listRequest) return;
        listError.value = '加载失败：' + (e.message || e);
        movies.value = [];
      } finally {
        if (request === listRequest) loading.value = false;
      }
    }

    // 沙箱不允许原生表单提交，按钮和输入框回车直接调用组件动作。
    function onInputEnter(event, action) {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.repeat || event.target?.tagName !== 'INPUT' || !['text', 'search', 'url', 'number'].includes(event.target.type)) return;
      event.preventDefault(); action();
    }
    function doSearch() { page.value = 1; loadList(); }
    function pickCategory(id) { category.value = id; page.value = 1; loadList(); }
    function pickSort(id) { sort.value = id; page.value = 1; loadList(); }
    function goPage(n) {
      if (n === '...' || n === page.value || n < 1 || n > pagecount.value) return;
      page.value = n;
      loadList();
      const sc = root.querySelector('.scroll');
      if (sc) sc.scrollTop = 0;
    }
    // 快捷换源保留本地保存确认语义；失败留在原站点，成功后立即请求新列表。
    function toggleSources() { sourceError.value = ''; showSourcePicker.value = !showSourcePicker.value; }
    function closeSources() {
      showSourcePicker.value = false;
      Vue.nextTick(() => root.querySelector('.source-toggle')?.focus());
    }
    function onSourceEscape(event) {
      if (!showSourcePicker.value) return;
      event.preventDefault(); event.stopPropagation(); closeSources();
    }
    async function switchSite(id) {
      if (settingsBusy.value || !settingsReady.value || !sites.value.some(item => item.id === id)) return;
      sourceError.value = '';
      if (id === siteId.value) { closeSources(); return; }
      if (!await saveSites(sites.value, id)) { sourceError.value = formError.value || '切换失败，请重试'; return; }
      backToList(); closeSources(); clearCategory();
      movies.value = []; total.value = 0; pagecount.value = 1;
      await loadList();
    }

    async function openMovie(vod) {
      stopPlay();
      const request = ++movieRequest;
      playerError.value = '';
      detail.value = vod; lineIndex.value = 0; epIndex.value = 0;
      playUrl.value = ''; inPlayer.value = true;
      try {
        // 详情请求期间允许返回；回包只作用于仍然打开的同一影片。
        if (!vod.vod_play_url || !vod.vod_play_from) {
          const url = apiUrl(site.value.base, { ac: 'detail', ids: vod.vod_id });
          const res = await GM_fetch(url, { timeout: 20000 });
          if (!res.ok) throw Error('HTTP ' + res.status);
          const data = await res.json();
          if (request !== movieRequest || !inPlayer.value) return;
          if (data && Array.isArray(data.list) && data.list[0]) detail.value = data.list[0];
        }
        if (request !== movieRequest || !inPlayer.value) return;
        const ls = lines.value;
        if (ls.length && ls[0].episodes.length) await playEpisode(0, 0);
      } catch (e) {
        if (request === movieRequest && inPlayer.value) playerError.value = '影片加载失败：' + (e.message || e);
      }
    }

    function backToList() {
      ++movieRequest; inPlayer.value = false;
      stopPlay(); playerError.value = ''; playUrl.value = ''; detail.value = null;
    }

    function closeMedia() {
      const current = mediaPlayer;
      mediaPlayer = null;
      if (current) { try { current.close().catch(() => {}); } catch (e) { /* 忽略 */ } }
    }

    function stopPlay() {
      ++playbackSession;
      closeMedia();
    }

    function syncMediaRect() {
      if (!mediaPlayer || rectFrame) return;
      const run = () => {
        rectFrame = 0;
        const player = mediaPlayer;
        const el = videoBox.value;
        if (!player || !el || !inPlayer.value) return;
        const r = el.getBoundingClientRect();
        try { Promise.resolve(player.setRect({ x: r.left, y: r.top, width: r.width, height: r.height })).catch(() => {}); } catch (e) { /* 忽略 */ }
      };
      if (typeof requestAnimationFrame === 'function') rectFrame = requestAnimationFrame(run);
      else rectFrame = setTimeout(run, 16);
    }

    const unwatchLayout = typeof GM_onLayoutChange === 'function' ? GM_onLayoutChange(() => syncMediaRect()) : () => {};

    function epsBounds() {
      const total = root?.querySelector?.('.pbody')?.clientWidth || 0;
      if (!total) return { min: 180, max: 720 };
      const min = Math.min(200, Math.max(160, Math.round(total * 0.28)));
      const max = Math.max(min, Math.min(720, total - 300));
      return { min, max };
    }

    function clampEpsWidth(value) {
      const { min, max } = epsBounds();
      if (!Number.isFinite(value)) return null;
      return Math.round(Math.max(min, Math.min(max, value)));
    }

    function handlePlayerWindowResize() {
      if (epsWidth.value != null) {
        const next = clampEpsWidth(epsWidth.value);
        if (next != null && next !== epsWidth.value) epsWidth.value = next;
      }
      syncMediaRect();
    }

    function setEpsWidth(value) {
      const next = clampEpsWidth(value);
      if (next == null || next === epsWidth.value) return;
      epsWidth.value = next;
      syncMediaRect();
    }

    function setMediaInteractive(value) {
      const player = mediaPlayer;
      if (!player || typeof player.setInteractive !== 'function') return;
      try {
        const task = player.setInteractive(value);
        if (task && typeof task.catch === 'function') task.catch(() => {});
      } catch (e) { /* 忽略 */ }
    }

    function startPlayerResize(event) {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      if (playerResize) endPlayerResize();
      const eps = root?.querySelector?.('.eps');
      if (!eps) return;
      event.preventDefault();
      event.stopPropagation();
      playerResize = { pointerId: event.pointerId, startX: event.clientX, startWidth: eps.getBoundingClientRect().width, target: event.currentTarget };
      playerResizing.value = true;
      // 拖动期间让宿主视频层鼠标穿透，鼠标移入视频区域时仍能持续收到指针事件。
      setMediaInteractive(false);
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (e) { /* 忽略 */ }
    }

    function movePlayerResize(event) {
      if (!playerResize || event.pointerId !== playerResize.pointerId) return;
      event.preventDefault();
      // 分隔条右移：播放窗口变宽、选集栏变窄；左移相反。
      setEpsWidth(playerResize.startWidth + (playerResize.startX - event.clientX));
    }

    function endPlayerResize(event) {
      if (!playerResize) return;
      if (event && event.pointerId !== playerResize.pointerId) return;
      const session = playerResize;
      playerResize = null;
      playerResizing.value = false;
      try { session.target.releasePointerCapture(session.pointerId); } catch (e) { /* 忽略 */ }
      setMediaInteractive(true);
      syncMediaRect();
    }

    function playerResizeKey(event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const eps = root?.querySelector?.('.eps');
      const base = epsWidth.value != null ? epsWidth.value : (eps ? eps.getBoundingClientRect().width : 273);
      const step = event.shiftKey ? 40 : 16;
      setEpsWidth(base + (event.key === 'ArrowLeft' ? step : -step));
    }

    async function playEpisode(li, ei) {
      const ls = lines.value;
      if (!ls[li] || !ls[li].episodes[ei]) return;
      lineIndex.value = li;
      epIndex.value = ei;
      playUrl.value = ls[li].episodes[ei].url;
      stopPlay();
      const session = playbackSession;
      const active = () => session === playbackSession && inPlayer.value;
      playerError.value = '';
      const src = playUrl.value;
      if (!src || !/^https?:\/\//i.test(src)) {
        if (active()) playerError.value = '播放地址无效，请切换线路或集数';
        return;
      }
      if (typeof GM_createMedia !== 'function') {
        try {
          const params = new URLSearchParams({ url: src, title: (detail.value && detail.value.vod_name) || '', autoplay: '1', muted: '1' });
          if (typeof GM_openURL === 'function') {
            GM_openURL(EXTERNAL_PLAYER + params.toString(), { newTab: true });
            if (active()) playerError.value = '已在新标签页打开播放器（默认静音，点播放器音量可开启声音）';
          } else if (active()) {
            playerError.value = '当前宿主不支持组件内播放';
          }
        } catch (e) { if (active()) playerError.value = '打开播放器失败：' + (e && e.message ? e.message : e); }
        return;
      }
      await Vue.nextTick();
      if (!active()) return;
      const el = videoBox.value;
      if (!el) return;
      const r = el.getBoundingClientRect();
      try {
        const player = await GM_createMedia({
          url: src,
          type: 'auto',
          title: (detail.value && detail.value.vod_name) || '',
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          controls: true,
          autoplay: true,
          muted: false,
          loop: false,
          radius: 6,
        });
        if (!active()) { try { player.close(); } catch (e) { /* 忽略 */ } return; }
        mediaPlayer = player;
        player.on('error', (data) => {
          if (active() && mediaPlayer === player) {
            playerError.value = '播放失败：' + ((data && data.message) || '线路不可用') + '，请切换线路或集数';
          }
        });
        player.on('playing', () => { if (active() && mediaPlayer === player) playerError.value = ''; });
        player.on('loadedmetadata', () => { if (active()) syncMediaRect(); });
        syncMediaRect();
      } catch (e) { if (active()) playerError.value = '播放加载失败：' + (e && e.message ? e.message : e); }
    }

    /* ---- 站点管理 ---- */
    const newName = ref('');
    const newBase = ref('');
    const formError = ref('');
    const editingId = ref('');
    // 编辑保留站点 ID 和当前选择，应用后立即保存本地。
    function editSite(item) {
      if (settingsBusy.value || !settingsReady.value) return;
      editingId.value = item.id; newName.value = item.name; newBase.value = item.base; formError.value = '';
      Vue.nextTick(() => { const input = root.querySelector('.site-form input'); const panel = root.querySelector('.settings'); if (input && panel) panel.scrollTop += input.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 2; input?.focus({ preventScroll: true }); });
    }
    function cancelEdit() { editingId.value = ''; newName.value = ''; newBase.value = ''; }

    async function addSite() {
      if (!settingsReady.value || settingsBusy.value) return;
      formError.value = '';
      try {
        const base = normalizeBase(newBase.value);
        const name = String(newName.value || '').trim();
        if (!name) throw Error('请输入资源站名称');
        const id = editingId.value || 's' + Date.now().toString(36);
        if (editingId.value && !sites.value.some(item => item.id === id)) throw Error('该资源站已不存在，请取消后重试');
        const next = editingId.value ? sites.value.map(item => item.id === id ? { ...item, name, base } : item) : [...sites.value, { id, name, base }];
        const refresh = editingId.value === siteId.value;
        if (await saveSites(next, siteId.value)) { cancelEdit(); if (refresh) { clearCategory(); await loadList(); } }
      } catch (error) { formError.value = error.message; }
    }
    async function removeSite(id) {
      if (!settingsReady.value || settingsBusy.value) return;
      if (sites.value.length <= 1) { formError.value = '至少保留一个资源站'; return; }
      const next = sites.value.filter(item => item.id !== id);
      const activeRemoved = siteId.value === id;
      if (await saveSites(next, activeRemoved ? next[0].id : siteId.value)) { if (editingId.value === id) cancelEdit(); if (activeRemoved) { clearCategory(); await loadList(); } }
    }
    // 换源或修改当前接口后重置分类与页码，避免沿用旧资源站参数。
    function clearCategory() {
      Object.keys(categoryTypeMap).forEach(key => delete categoryTypeMap[key]);
      categories.value = [{ id: '', name: '全部' }]; category.value = ''; keyword.value = ''; page.value = 1;
    }
    async function resetSites() {
      const next = JSON.parse(JSON.stringify(DEFAULT_SITES));
      if (!await saveSites(next, next[0].id)) return;
      cancelEdit(); clearCategory(); loadList();
    }
    // 收起设置只释放拖拽并返回列表，修改仍在关闭电影窗口时统一保存。
    function closeSettings() { endDimensionDrag(); showSettings.value = false; }

    // 动态内容优先使用百分比视口尺寸，允许右下角拖拽，隐藏宿主默认标题栏。
    // 卡片与详情为独立沙箱，每次点击重读偏好，设置保存后无需刷新桌面。
    async function openDetail() {
      if (opening.value) return;
      opening.value = true; err.value = '';
      try {
        if (!await loadSites()) throw Error(formError.value);
        const { fullscreen, width, height } = preferences.value;
        await GM_openDetail({ header: false, fullscreen, width, height, resizable: true });
      } catch (error) { toastError(error); }
      finally { opening.value = false; }
    }
    function closeDetail() { GM_closeDetail().catch(toastError); }
    // 所有正常关闭入口都由宿主触发，不能在 GM_onDispose 中异步保存。
    if (view.value === 'detail') GM_onBeforeDetailClose(async () => { if (dimensionTask) await dimensionTask; await flushSettings(); });

    // 用页面宽度识别最大化，避免浏览器调试提示条改变高度后误判。
    const maximized = ref(false);
    const windowBusy = ref(false);
    function syncWindowState() {
      const viewport = GM_info.viewport;
      if (view.value === 'detail' && viewport) {
        maximized.value = Math.abs(window.innerWidth - viewport.width) <= 2;
      }
    }
    async function toggleWindow() {
      if (windowBusy.value) return;
      windowBusy.value = true;
      try {
        const next = !maximized.value;
        await GM_setDetailOptions({ fullscreen: next });
        maximized.value = next;
      } catch (error) { toastError(error); }
      finally { windowBusy.value = false; }
    }
    window.addEventListener('resize', syncWindowState);
    syncWindowState();
    GM_onDispose(() => window.removeEventListener('resize', syncWindowState));

    onMounted(async () => {
      window.addEventListener('resize', handlePlayerWindowResize);
      if (root && typeof root.addEventListener === 'function') root.addEventListener('scroll', syncMediaRect, true);
      if (view.value === 'detail' && await loadSites()) await loadList();
    });

    GM_onDispose(() => {
      ++listRequest; ++movieRequest; inPlayer.value = false;
      if (playerResize) endPlayerResize();
      stopPlay();
      if (rectFrame) {
        try { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rectFrame); else clearTimeout(rectFrame); } catch (e) { /* 忽略 */ }
        rectFrame = 0;
      }
      window.removeEventListener('resize', handlePlayerWindowResize);
      if (root && typeof root.removeEventListener === 'function') root.removeEventListener('scroll', syncMediaRect, true);
      unwatchLayout();
      unwatch();
      app.unmount();
    });

    return {
      view, opening, settingsLayout, preferences, preferenceDraft, previewDimension, startDimensionDrag, moveDimensionDrag, endDimensionDrag, onDimensionInput, updatePreference, dimensionError, openSettings, settingsDirty, editingId, editSite, cancelEdit, openDetail, closeDetail, maximized, windowBusy, toggleWindow, sites, siteId, site, switchSite, showSettings, err,
      categories, sorts, category, sort, keyword, page, pagecount, total,
      movies, loading, listError, playerError, showSourcePicker, sourceError, toggleSources, closeSources, onSourceEscape, pages, onInputEnter, doSearch, pickCategory, pickSort, goPage,
      detail, lines, lineIndex, epIndex, inPlayer, playUrl, videoBox, epsWidth, playerResizing,
      startPlayerResize, movePlayerResize, endPlayerResize, playerResizeKey,
      openMovie, backToList, playEpisode,
      settingsReady, settingsBusy, storageInfo, retrySettings, newName, newBase, formError, addSite, removeSite, resetSites, closeSettings,
    };
  },
  template: `
    <div v-if="view === 'card'" class="launch-wrap" style="width:100%;height:100%">
      <button class="launch" type="button" :disabled="opening" @click="openDetail" title="打开看电影">
        <svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <rect x="2" y="2" width="60" height="60" rx="14" fill="rgba(0,0,0,.15)"/>
          <path d="M24 18l24 14-24 14z" fill="#fff"/>
        </svg>
        <span class="t">看电影</span>
        <span class="s" role="status">{{ opening ? '正在打开…' : err || '发现精彩影片' }}</span>
      </button>
    </div>

    <div v-else class="mv" :class="'theme-' + preferences.theme" style="position:relative" @keydown.esc="onSourceEscape">
      <div class="window-actions" role="group" aria-label="窗口操作">
        <button type="button" :disabled="windowBusy" :title="maximized ? '还原窗口' : '最大化'" :aria-label="maximized ? '还原窗口' : '最大化'" :aria-pressed="maximized" @click="toggleWindow">
          <svg v-if="maximized" viewBox="0 0 20 20" aria-hidden="true"><path d="M7 6V3h10v10h-3"/><rect x="3" y="7" width="10" height="10" rx="1"/></svg>
          <svg v-else viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="1"/></svg>
        </button>
        <button class="window-close" type="button" title="关闭" aria-label="关闭详情" @click="closeDetail"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
      </div>
      <div class="shell">
        <aside class="side">
          <div class="logo">看电影</div>
          <div class="nav-list"><button v-for="c in categories" :key="c.id" class="nav" :class="{on:category===c.id}" type="button" @click="pickCategory(c.id)">{{ c.name }}</button></div>
          <div class="foot">
            <button class="source-toggle" type="button" :disabled="!settingsReady" :aria-expanded="showSourcePicker" aria-controls="movie-source-picker" aria-haspopup="dialog" @click="toggleSources"><span class="source-label"><small>资源站</small><b class="ell">{{ site ? site.name : '正在读取…' }}</b></span><svg viewBox="0 0 20 20" aria-hidden="true" :class="{expanded:showSourcePicker}"><path d="m5 12 5-5 5 5"/></svg></button>
            <button type="button" @click="openSettings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 3-.6 2.3-2 .9-2.1-.6-2 3.4 1.6 1.7v2.6L2.3 15l2 3.4 2.1-.6 2 .9L9 21h4l.6-2.3 2-.9 2.1.6 2-3.4-1.6-1.7v-2.6l1.6-1.7-2-3.4-2.1.6-2-.9L13 3z"/><circle cx="11" cy="12" r="3"/></svg>设置</button>
          </div>
        </aside>

        <main class="main">
          <div class="topbar">
            <div class="search" role="search" @keydown="onInputEnter($event, doSearch)">
              <input v-model="keyword" type="search" placeholder="搜索电影、剧集…" aria-label="搜索影片" />
              <button type="button" @click="doSearch">搜索</button>
            </div>
            <div class="stats"><span>总数：<b>{{ total }}</b></span><span>共 {{ pagecount }} 页</span></div>
          </div>

          <div class="filters">
            <div class="grp"><span>分类</span>
              <button v-for="c in categories" :key="c.id" class="chip" :class="{on:category===c.id}" type="button" @click="pickCategory(c.id)">{{ c.name }}</button>
            </div>
            <div class="grp"><span>排序</span>
              <button v-for="s in sorts" :key="s.id" class="chip" :class="{on:sort===s.id}" type="button" @click="pickSort(s.id)">{{ s.name }}</button>
            </div>
          </div>

          <div class="scroll">
            <div v-if="loading" class="state">加载中…</div>
            <div v-else-if="listError" class="state" style="color:var(--danger)">{{ listError }}</div>
            <div v-else-if="!movies.length" class="state">没有找到影片</div>
            <template v-else>
              <div class="grid">
                <button v-for="m in movies" :key="m.vod_id" class="card" type="button" @click="openMovie(m)">
                  <img class="poster" :src="m.vod_pic" :alt="m.vod_name" loading="lazy" referrerpolicy="no-referrer" />
                  <div class="meta">
                    <span class="nm ell">{{ m.vod_name }}</span>
                    <span v-if="m.vod_remarks" class="rm ell">{{ m.vod_remarks }}</span>
                    <span class="tm ell">{{ m.type_name }} · {{ m.vod_time }}</span>
                  </div>
                </button>
              </div>
              <div class="pager">
                <button type="button" :disabled="page<=1" @click="goPage(page-1)">上一页</button>
                <template v-for="p in pages">
                  <span v-if="typeof p === 'string'" :key="p" class="ell" style="color:#727b8d">…</span>
                  <button v-else :key="p" class="pg" :class="{on:p===page}" type="button" @click="goPage(p)">{{ p }}</button>
                </template>
                <button type="button" :disabled="page>=pagecount" @click="goPage(page+1)">下一页</button>
              </div>
            </template>
          </div>
        </main>
      </div>

      <!-- 快捷资源站展开窗独立于侧栏滚动区，避免被裁切。 -->
      <template v-if="showSourcePicker">
        <div class="source-backdrop" @click="closeSources" aria-hidden="true"></div>
        <section id="movie-source-picker" class="source-picker" role="dialog" aria-labelledby="source-picker-title">
          <header><div><h3 id="source-picker-title">切换资源站</h3><p>选择后立即刷新影片列表</p></div><button type="button" class="source-dismiss" aria-label="关闭资源站选择" @click="closeSources">×</button></header>
          <div class="source-options" :aria-busy="settingsBusy"><button v-for="s in sites" :key="s.id" type="button" :class="{selected:s.id===siteId}" :disabled="settingsBusy" :aria-pressed="s.id===siteId" @click="switchSite(s.id)"><span class="ell">{{ s.name }}</span><small>{{ s.id===siteId ? '使用中' : '切换' }}</small></button></div>
          <p v-if="settingsBusy" class="source-message" role="status">正在保存设置…</p><p v-if="sourceError" class="source-message error" role="alert">{{ sourceError }}</p>
          <button class="source-manage" type="button" @click="openSettings">管理资源站</button>
        </section>
      </template>

      <!-- 播放层 -->
      <div v-if="inPlayer && detail" class="player">
        <div class="phead">
          <button class="back" type="button" @click="backToList">← 返回列表</button>
          <span class="ttl ell">{{ detail.vod_name }}</span>
        </div>
        <div class="pbody" :style="epsWidth ? { '--eps-width': epsWidth + 'px' } : null">
          <section class="stage">
            <div class="video" ref="videoBox">
              <div v-if="!playUrl" class="vph"><span>暂无可播放线路</span></div>
              <div v-else class="vph"><span>视频加载中…</span></div>
            </div>
            <div v-if="playerError" class="desc" role="alert" style="color:var(--danger)">{{ playerError }}</div>
            <div class="desc">
              <h3>{{ detail.vod_name }}</h3>
              <div>类型：{{ detail.type_name }} · 年份：{{ detail.vod_year }} · 地区：{{ detail.vod_area }} · 语言：{{ detail.vod_lang }}</div>
              <div v-if="detail.vod_actor">主演：{{ detail.vod_actor }}</div>
              <div v-if="detail.vod_content" style="margin-top:.5em">{{ detail.vod_content }}</div>
            </div>
          </section>
          <div class="player-resizer" :class="{ dragging: playerResizing }" role="separator" aria-orientation="vertical" aria-label="左右拖动调整播放窗口与选集宽度" :aria-valuenow="epsWidth ? Math.round(epsWidth) : null" aria-valuemin="160" aria-valuemax="720" tabindex="0" title="左右拖动调整播放窗口大小" @pointerdown="startPlayerResize" @pointermove="movePlayerResize" @pointerup="endPlayerResize" @pointercancel="endPlayerResize" @lostpointercapture="endPlayerResize" @keydown="playerResizeKey"></div>
          <aside class="eps">
            <div class="h">选集</div>
            <div class="linebar">
              <button v-for="(l,i) in lines" :key="i" :class="{on:i===lineIndex}" type="button" @click="playEpisode(i,0)">{{ l.name }}</button>
            </div>
            <div class="epgrid">
              <button v-for="(e,i) in (lines[lineIndex] ? lines[lineIndex].episodes : [])" :key="i"
                :class="{on:i===epIndex && lineIndex===lineIndex}" type="button" @click="playEpisode(lineIndex,i)">{{ e.name }}</button>
            </div>
          </aside>
        </div>
      </div>

      <!-- 统一设置：外观即时应用，窗口偏好在下次打开时应用。 -->
      <section v-if="showSettings" class="settings" :class="{ 'is-compact': settingsLayout.compact, 'is-narrow': settingsLayout.narrow }" :style="{ '--settings-width': settingsLayout.width + 'px' }" aria-label="看电影设置">
        <div class="box">
          <header class="settings-heading"><div><span class="eyebrow">看电影 · PREFERENCES</span><h2>设置</h2></div><button type="button" class="settings-close" aria-label="关闭设置" title="关闭设置" @click="closeSettings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
          <p v-if="!settingsReady" class="storage-status" role="status" aria-live="polite">{{ storageInfo }} <button v-if="!settingsReady" type="button" @click="retrySettings">重试读取</button></p>
          <div v-if="formError" class="ferr" role="alert">{{ formError }}</div>
          <!-- 常规状态直接显示设置项，读取失败仍保留重试入口。 -->
          <section class="settings-section window-settings">
            <div role="group" aria-label="窗口与外观设置">
              <fieldset :disabled="settingsBusy || !settingsReady">
                <label class="setting-toggle"><span><b>默认全屏打开</b><small>立即切换全屏，并作为下次打开的默认方式</small></span><input type="checkbox" role="switch" :checked="preferenceDraft.fullscreen" @change="updatePreference('fullscreen', $event.target.checked)" /></label>
                <div class="dimension-grid">
                  <label class="dimension-slider"><span>窗口宽度<output>{{ preferenceDraft.width }}</output></span><input type="range" min="1" max="100" step="1" :value="parseFloat(preferenceDraft.width)" @input="onDimensionInput('width', $event)" @pointerdown="startDimensionDrag('width', $event)" @pointermove="moveDimensionDrag" @pointerup="endDimensionDrag" @pointercancel="endDimensionDrag" @lostpointercapture="endDimensionDrag" :aria-valuetext="preferenceDraft.width" aria-label="窗口宽度" aria-describedby="dimension-hint" /></label>
                  <label class="dimension-slider"><span>窗口高度<output>{{ preferenceDraft.height }}</output></span><input type="range" min="1" max="100" step="1" :value="parseFloat(preferenceDraft.height)" @input="onDimensionInput('height', $event)" @pointerdown="startDimensionDrag('height', $event)" @pointermove="moveDimensionDrag" @pointerup="endDimensionDrag" @pointercancel="endDimensionDrag" @lostpointercapture="endDimensionDrag" :aria-valuetext="preferenceDraft.height" aria-label="窗口高度" aria-describedby="dimension-hint" /></label>
                </div>
                <p class="hint" id="dimension-hint">拖动实时调整窗口占页面的比例（1%–100%）；全屏时自动还原以预览尺寸。修改后立即保存设置。</p>
                <p v-if="dimensionError" class="ferr" role="alert">{{ dimensionError }}</p>
                <div class="theme-heading">默认风格</div><div class="theme-options" role="radiogroup" aria-label="默认风格">
                  <label :class="{selected:preferenceDraft.theme==='light'}"><input type="radio" value="light" :checked="preferenceDraft.theme==='light'" @change="updatePreference('theme', 'light')" name="movie-theme" /><span class="theme-preview light-preview"><i></i><i></i><i></i></span><b>亮色</b><small>清爽明亮</small></label>
                  <label :class="{selected:preferenceDraft.theme==='dark'}"><input type="radio" value="dark" :checked="preferenceDraft.theme==='dark'" @change="updatePreference('theme', 'dark')" name="movie-theme" /><span class="theme-preview dark-preview"><i></i><i></i><i></i></span><b>暗色</b><small>沉浸观影</small></label>
                </div>
              </fieldset>
            </div>
          </section>

          <section class="settings-section">
            <h3>资源站</h3><p class="hint">添加支持 MacCMS 的影片接口，修改后保存在本机。</p>
            <div class="slist" :aria-busy="settingsBusy">
              <div v-for="s in sites" :key="s.id" class="sitem" :class="{editing:editingId===s.id}">
                <div class="info"><div class="nm">{{ s.name }} <span v-if="s.id===siteId" class="current-badge">使用中</span></div><div class="u ell" :title="s.base">{{ s.base }}</div></div>
                <div class="site-actions"><button v-if="s.id!==siteId" type="button" :disabled="settingsBusy || !settingsReady" @click="switchSite(s.id)">启用</button><button type="button" :disabled="settingsBusy || !settingsReady" @click="editSite(s)">编辑</button><button class="del" type="button" :disabled="settingsBusy || !settingsReady" @click="removeSite(s.id)">删除</button></div>
              </div>
            </div>
            <div class="site-form" role="group" aria-label="资源站编辑" @keydown="onInputEnter($event, addSite)"><h4>{{ editingId ? '编辑资源站' : '添加资源站' }}</h4>
              <fieldset :disabled="settingsBusy || !settingsReady"><div class="site-fields"><label>名称<input v-model="newName" type="text" placeholder="资源站名称" maxlength="80" /></label><label>接口地址<input v-model="newBase" type="url" placeholder="https://example.com/api.php" /></label></div>
              <div class="section-actions"><button class="primary" type="button" @click="addSite">{{ settingsBusy ? '保存中…' : editingId ? '应用修改' : '添加资源站' }}</button><button v-if="editingId" type="button" @click="cancelEdit">取消编辑</button><button v-else type="button" @click="resetSites">恢复默认站点</button></div></fieldset>
            </div>
          </section>

        </div>
      </section>

      <div v-if="err" style="position:absolute;left:1em;bottom:1em;z-index:20;background:#5a1a1a;padding:.5em .9em;border-radius:.4em">{{ err }}</div>
    </div>
  `,
});

app.mount(root);

