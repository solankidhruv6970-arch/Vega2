import { load } from 'cheerio';
import type { ExtractedEpisode, ExtractedItem, ExtractedPage } from './extractor.ts';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildProxyThumbUrl(rawThumb: string, referer?: string): string {
  if (!rawThumb) return '';
  if (/(no[-_]?image|noimage|placeholder|default[-_]?thumb|missing[-_]?poster)/i.test(rawThumb)) {
    return '';
  }
  if (!/^https?:\/\//i.test(rawThumb)) return rawThumb;
  const params = new URLSearchParams({ url: rawThumb });
  if (referer && /^https?:\/\//i.test(referer)) {
    params.set('ref', referer);
  }
  return `/api/proxy?${params.toString()}`;
}

function renderBlockedPage(reason: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; padding: 0; background: #0A0A0C; color: #F5F5F7; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
  .box { max-width: 420px; margin: 24px; padding: 28px 24px; border-radius: 22px; background: #141418; border: 1px solid rgba(255,255,255,0.08); text-align: center; }
  h2 { margin: 0 0 10px; font-size: 17px; font-weight: 600; color: #F5F5F7; }
  p { margin: 0; font-size: 13.5px; line-height: 1.55; color: #9B9CA6; }
</style>
</head>
<body>
  <div class="box">
    <h2>Videos could not be loaded</h2>
    <p>${escapeHtml(reason)}</p>
  </div>
</body>
</html>`;
}

function toSafeVideoPayload(item: ExtractedItem, fallbackPageUrl: string) {
  return {
    id: item.id,
    kind: 'video' as const,
    title: item.title || 'Video',
    thumbnail: item.thumbnail || '',
    mediaUrl: item.mediaUrl || item.embedUrl || item.pageUrl || fallbackPageUrl,
    embedUrl: item.embedUrl,
    pageUrl: item.pageUrl || fallbackPageUrl,
    description: item.description,
    duration: item.duration,
    downloadable: Boolean(item.downloadable),
    isHls: Boolean(item.isHls),
    needsResolve: Boolean(item.needsResolve),
    referer: item.referer,
  };
}

function toSafeEpisodePayload(ep: ExtractedEpisode, fallbackThumb: string, referer: string) {
  return {
    id: ep.id,
    kind: 'video' as const,
    title: ep.title || (ep.number ? `Episode ${ep.number}` : 'Episode'),
    thumbnail: ep.thumbnail || fallbackThumb || '',
    mediaUrl: ep.mediaUrl || ep.embedUrl || ep.pageUrl,
    embedUrl: ep.embedUrl,
    pageUrl: ep.pageUrl,
    duration: ep.duration,
    downloadable: Boolean(ep.mediaUrl && !ep.embedUrl),
    isHls: Boolean(ep.mediaUrl && /\.m3u8(\?|#|$)/i.test(ep.mediaUrl)),
    needsResolve: !ep.mediaUrl && !ep.embedUrl,
    referer,
  };
}

function renderVideosOnlyGrid(
  extracted: ExtractedPage,
  finalUrl: string,
  videoItems: ExtractedItem[]
): string {
  let originReferer = finalUrl;
  try {
    originReferer = `${new URL(finalUrl).origin}/`;
  } catch {
    // keep finalUrl
  }

  const videoPayloads = videoItems.map((v) => toSafeVideoPayload(v, finalUrl));
  const episodePayloads = (extracted.episodes ?? []).map((ep) =>
    toSafeEpisodePayload(ep, videoItems[0]?.thumbnail ?? '', originReferer)
  );

  // If the page is a single series page with episodes, lead with episodes; otherwise show all videos
  const renderList = videoPayloads.length > 0 ? videoPayloads : episodePayloads;
  const showEpisodesSection = videoPayloads.length > 0 && episodePayloads.length > 0;

  const renderCardHtml = (
    payload: ReturnType<typeof toSafeVideoPayload> | ReturnType<typeof toSafeEpisodePayload>,
    index: number,
    collection: 'videos' | 'episodes'
  ) => {
    const thumbSrc = buildProxyThumbUrl(payload.thumbnail, payload.referer ?? originReferer);
    const hasThumb = Boolean(thumbSrc);
    const durBadge = payload.duration
      ? `<span class="badge-dur">${escapeHtml(payload.duration)}</span>`
      : '';
    return `
    <article class="card" data-group="${collection}" data-idx="${index}" role="button" tabindex="0" aria-label="Play ${escapeHtml(payload.title)}">
      <div class="thumb">
        ${
          hasThumb
            ? `<img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(payload.title)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';this.parentElement.classList.add('no-thumb');">`
            : ''
        }
        <div class="thumb-fallback" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="6 4 20 12 6 20 6 4"/></svg>
        </div>
        <div class="overlay-play" aria-hidden="true">
          <div class="play-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 5 19 12 7 19 7 5"/></svg>
          </div>
        </div>
        <div class="badges">
          <span class="badge-video">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="2" y="4" width="20" height="16" rx="3"/><polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>
            Video
          </span>
          ${durBadge}
        </div>
      </div>
      <div class="meta">
        <h3 class="title">${escapeHtml(payload.title)}</h3>
      </div>
    </article>`;
  };

  const mainCardsHtml = renderList.map((p, i) => renderCardHtml(p, i, videoPayloads.length > 0 ? 'videos' : 'episodes')).join('');
  const episodeCardsHtml = showEpisodesSection
    ? `
      <section class="ep-section">
        <div class="section-head">Episodes <span>${episodePayloads.length}</span></div>
        <div class="grid">
          ${episodePayloads.map((p, i) => renderCardHtml(p, i, 'episodes')).join('')}
        </div>
      </section>`
    : '';

  const nextBtnHtml = extracted.nextPageUrl
    ? `<div class="pager"><button type="button" id="next-page-btn" class="next-btn">Load next page</button></div>`
    : '';

  const safeDataJson = JSON.stringify({
    videos: videoPayloads,
    episodes: episodePayloads,
    nextPageUrl: extracted.nextPageUrl,
    scanItems: videoItems.map((v) => ({
      title: v.title,
      thumbnail: v.thumbnail,
      mediaUrl: v.mediaUrl || v.pageUrl || finalUrl,
      pageUrl: v.pageUrl || finalUrl,
      isHls: Boolean(v.isHls),
      downloadable: Boolean(v.downloadable),
    })),
  }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(extracted.siteTitle || 'Videos')}</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #0A0A0C;
    color: #F5F5F7;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  main {
    padding: 16px;
    max-width: 1400px;
    margin: 0 auto;
  }
  .section-head {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    color: #E5E6EC;
    margin: 4px 2px 12px;
  }
  .section-head span {
    font-size: 12px;
    font-weight: 500;
    color: #9B9CA6;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  @media (min-width: 640px) {
    main { padding: 18px; }
    .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
  }
  @media (min-width: 1024px) {
    .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
  }
  .card {
    background: #141418;
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 18px;
    overflow: hidden;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease;
    outline: none;
  }
  .card:hover, .card:focus-visible {
    border-color: rgba(122, 184, 255, 0.45);
    background: #18181E;
    transform: translateY(-2px);
  }
  .card:active { transform: scale(0.985); }
  .thumb {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: #1B1B22;
    overflow: hidden;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: transform 0.28s ease;
  }
  .card:hover .thumb img { transform: scale(1.04); }
  .thumb-fallback {
    position: absolute;
    inset: 0;
    display: none;
    align-items: center;
    justify-content: center;
    color: #7AB8FF;
    background: linear-gradient(135deg, #16171E 0%, #0E0F14 100%);
  }
  .thumb.no-thumb .thumb-fallback, .thumb:not(:has(img)) .thumb-fallback {
    display: flex;
  }
  .overlay-play {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.18);
    opacity: 0;
    transition: opacity 0.18s ease;
  }
  .card:hover .overlay-play { opacity: 1; }
  .play-btn {
    width: 44px;
    height: 44px;
    border-radius: 999px;
    background: #FFFFFF;
    color: #0A0A0C;
    display: flex;
    align-items: center;
    justify-content: center;
    padding-left: 2px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
  .badges {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    pointer-events: none;
  }
  .badge-video, .badge-dur {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }
  .badge-video {
    background: rgba(10, 10, 12, 0.72);
    color: #9DCBFF;
    border: 1px solid rgba(122, 184, 255, 0.25);
  }
  .badge-dur {
    background: rgba(10, 10, 12, 0.78);
    color: #F5F5F7;
    font-variant-numeric: tabular-nums;
  }
  .meta {
    padding: 10px 12px 12px;
  }
  .title {
    margin: 0;
    font-size: 13px;
    line-height: 1.35;
    font-weight: 500;
    color: #F5F5F7;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .ep-section { margin-top: 24px; }
  .pager {
    display: flex;
    justify-content: center;
    padding: 22px 0 12px;
  }
  .next-btn {
    height: 42px;
    padding: 0 24px;
    border-radius: 14px;
    border: 0;
    background: #FFFFFF;
    color: #0A0A0C;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.16s ease;
  }
  .next-btn:hover { opacity: 0.9; }
</style>
</head>
<body>
  <main>
    <div class="section-head">${videoPayloads.length > 0 ? 'Videos' : 'Episodes'} <span>${renderList.length}</span></div>
    <div class="grid">${mainCardsHtml}</div>
    ${episodeCardsHtml}
    ${nextBtnHtml}
  </main>
  <script>
    (function () {
      var DATA = ${safeDataJson};
      if (DATA.scanItems && DATA.scanItems.length > 0) {
        try {
          window.parent.postMessage({ type: 'vega:media-scan', items: DATA.scanItems }, '*');
        } catch (e) {}
      }
      function openCard(card) {
        if (!card) return;
        var group = card.getAttribute('data-group');
        var idx = Number(card.getAttribute('data-idx'));
        var list = group === 'episodes' ? DATA.episodes : DATA.videos;
        var item = list && list[idx];
        if (!item) return;
        window.parent.postMessage({ type: 'vega:open-video', item: item }, '*');
      }
      document.addEventListener('click', function (ev) {
        var card = ev.target && ev.target.closest ? ev.target.closest('.card') : null;
        if (card) {
          ev.preventDefault();
          openCard(card);
        }
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          var card = ev.target && ev.target.closest ? ev.target.closest('.card') : null;
          if (card) {
            ev.preventDefault();
            openCard(card);
          }
        }
      });
      var nextBtn = document.getElementById('next-page-btn');
      if (nextBtn && DATA.nextPageUrl) {
        nextBtn.addEventListener('click', function () {
          window.parent.postMessage({ type: 'vega:navigate', url: DATA.nextPageUrl }, '*');
        });
      }
    })();
  </script>
</body>
</html>`;
}

function renderJsFilteredBrowserHtml(rawHtml: string, finalUrl: string): string {
  const $ = load(rawHtml);
  $('meta[http-equiv="Content-Security-Policy"]').remove();
  $('meta[http-equiv="content-security-policy"]').remove();
  $('meta[http-equiv="refresh"]').remove();
  $('base').remove();

  const safeBase = escapeHtml(finalUrl);
  const head = $('head');
  const filterHead = `<base href="${safeBase}">
<style id="vega-videos-only-style">
  html, body { background: #0A0A0C !important; color: #F5F5F7 !important; }
  header, nav, footer, aside, form,
  [role="banner"], [role="navigation"], [role="search"] {
    display: none !important;
  }
  #vega-live-overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    background: #0A0A0C;
    color: #F5F5F7;
    overflow-y: auto;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  #vega-live-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 12px;
    max-width: 1400px;
    margin: 0 auto;
  }
  .vega-v-card {
    background: #141418;
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 16px;
    overflow: hidden;
    cursor: pointer;
  }
  .vega-v-thumb {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    background: #1B1B22;
    overflow: hidden;
  }
  .vega-v-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .vega-v-title { padding: 9px 11px; font-size: 13px; line-height: 1.35; color: #F5F5F7; }
  #vega-live-empty {
    max-width: 420px;
    margin: 18vh auto 0;
    text-align: center;
    padding: 24px;
    border-radius: 20px;
    background: #141418;
    border: 1px solid rgba(255,255,255,0.08);
  }
  #vega-live-empty h3 { margin: 0 0 8px; font-size: 16px; color: #F5F5F7; }
  #vega-live-empty p { margin: 0; font-size: 13px; color: #9B9CA6; line-height: 1.5; }
</style>`;

  const bridgeScript = `
<script>
(function () {
  var BASE = ${JSON.stringify(finalUrl).replace(/</g, '\\u003c')};
  function absUrl(raw) {
    try {
      if (!raw) return '';
      var u = new URL(raw, BASE);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.toString();
    } catch (e) { return ''; }
  }
  function isIcon(src) {
    return /favicon|logo|sprite|pixel|1x1|\\.svg(\\?|$)/i.test(src || '');
  }
  function scanLive() {
    var found = [];
    var seen = {};
    document.querySelectorAll('video').forEach(function (v) {
      var src = v.currentSrc || v.getAttribute('src') || v.getAttribute('data-src') || '';
      if (!src) {
        var sEl = v.querySelector('source[src]');
        if (sEl) src = sEl.getAttribute('src') || '';
      }
      var mediaUrl = absUrl(src);
      if (!mediaUrl || seen[mediaUrl]) return;
      seen[mediaUrl] = true;
      found.push({
        kind: 'video',
        title: (v.getAttribute('title') || document.title || 'Video').slice(0, 90),
        thumbnail: absUrl(v.getAttribute('poster') || ''),
        mediaUrl: mediaUrl,
        pageUrl: BASE,
        isHls: /\\.m3u8(\\?|#|$)/i.test(mediaUrl),
        downloadable: !/\\.m3u8(\\?|#|$)/i.test(mediaUrl),
        needsResolve: false
      });
    });
    document.querySelectorAll('a[href]').forEach(function (a) {
      if (a.closest && a.closest('header, nav, footer, #vega-live-overlay')) return;
      var img = a.querySelector('img');
      if (!img) return;
      var thumb = absUrl(img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || img.getAttribute('src') || '');
      if (!thumb || isIcon(thumb)) return;
      var href = absUrl(a.getAttribute('href'));
      if (!href || seen[href]) return;
      seen[href] = true;
      var title = (a.getAttribute('title') || img.getAttribute('alt') || (a.textContent || '').trim() || 'Video').slice(0, 90);
      found.push({
        kind: 'video',
        title: title,
        thumbnail: thumb,
        mediaUrl: href,
        pageUrl: href,
        isHls: /\\.m3u8(\\?|#|$)/i.test(href),
        downloadable: /\\.(mp4|webm|m4v)(\\?|$)/i.test(href),
        needsResolve: !/\\.(mp4|webm|m4v|m3u8)(\\?|$)/i.test(href)
      });
    });
    return found;
  }

  var lastCount = -1;
  var settled = false;
  function renderOverlay(items) {
    var overlay = document.getElementById('vega-live-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'vega-live-overlay';
      (document.body || document.documentElement).appendChild(overlay);
    }
    if (!items.length) {
      overlay.innerHTML = settled
        ? '<div id="vega-live-empty"><h3>No videos found on this page</h3><p>This website may load videos only after signing in, passing verification, or using DRM protection.</p></div>'
        : '<div id="vega-live-empty"><h3>Scanning page for videos...</h3><p>Please wait a moment while videos load.</p></div>';
      return;
    }
    overlay.innerHTML = '';
    var grid = document.createElement('div');
    grid.id = 'vega-live-grid';
    items.slice(0, 80).forEach(function (item) {
      var card = document.createElement('div');
      card.className = 'vega-v-card';
      var thumbBox = document.createElement('div');
      thumbBox.className = 'vega-v-thumb';
      if (item.thumbnail) {
        var im = document.createElement('img');
        im.src = item.thumbnail;
        im.alt = item.title;
        im.referrerPolicy = 'no-referrer';
        thumbBox.appendChild(im);
      }
      var title = document.createElement('div');
      title.className = 'vega-v-title';
      title.textContent = item.title;
      card.appendChild(thumbBox);
      card.appendChild(title);
      card.addEventListener('click', function () {
        window.parent.postMessage({ type: 'vega:open-video', item: item }, '*');
      });
      grid.appendChild(card);
    });
    overlay.appendChild(grid);
  }

  function tick() {
    try {
      var items = scanLive();
      if (items.length !== lastCount) {
        lastCount = items.length;
        renderOverlay(items);
        if (items.length > 0) {
          window.parent.postMessage({ type: 'vega:media-scan', items: items.slice(0, 60) }, '*');
        }
      }
    } catch (e) {}
  }

  document.addEventListener('click', function (ev) {
    if (ev.target && ev.target.closest && ev.target.closest('#vega-live-overlay')) return;
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var href = absUrl(a.getAttribute('href'));
    if (!href) return;
    ev.preventDefault();
    ev.stopPropagation();
    window.parent.postMessage({ type: 'vega:navigate', url: href }, '*');
  }, true);

  setTimeout(tick, 350);
  setTimeout(tick, 1200);
  setTimeout(function () { settled = true; lastCount = -1; tick(); }, 2200);
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    var mo = new MutationObserver(tick);
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
</script>`;

  if (head.length) {
    head.prepend(filterHead);
  } else {
    $.root().prepend(`<head>${filterHead}</head>`);
  }
  const body = $('body');
  if (body.length) {
    body.append(bridgeScript);
  } else {
    $.root().append(bridgeScript);
  }
  return $.html();
}

/**
 * Generates Vega's clean Videos-Only Browser view HTML for any fetched page.
 * Strips all original website headers, navbars, menus, sidebars, search bars, and ads.
 */
export function renderVideosOnlyBrowserHtml(
  extracted: ExtractedPage,
  finalUrl: string,
  rawHtml: string
): string {
  if (extracted.blocked) {
    return renderBlockedPage(
      extracted.reason || 'This website blocked access or requires signing in.'
    );
  }

  const videoItems = extracted.items.filter((item) => item.kind === 'video');
  if (videoItems.length > 0 || (extracted.episodes && extracted.episodes.length > 0)) {
    return renderVideosOnlyGrid(extracted, finalUrl, videoItems);
  }

  // Fallback for JS-rendered SPAs: keep JS execution isolated in sandbox, hide all chrome, and render a live Videos-Only overlay
  return renderJsFilteredBrowserHtml(rawHtml, finalUrl);
}
