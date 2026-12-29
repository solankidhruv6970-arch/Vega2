import test from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import {
  detectAccessBlock,
  extractFromHtml,
  extractSeasonsAndEpisodes,
  mergeSeasonGroups,
  pickBestSrcsetCandidate,
  resolveSafeUrl,
  resolveVideoFromHtml,
  toKnownEmbedUrl,
} from './extractor';
import { isBlockedIp } from './urlGuard';
import { renderVideosOnlyBrowserHtml } from './browserView';
import { isFramingBlocked } from './embedGuard';

test('isBlockedIp blocks loopback, private, link-local, and metadata addresses', () => {
  assert.equal(isBlockedIp('127.0.0.1'), true);
  assert.equal(isBlockedIp('10.0.0.5'), true);
  assert.equal(isBlockedIp('172.16.12.1'), true);
  assert.equal(isBlockedIp('192.168.1.20'), true);
  assert.equal(isBlockedIp('169.254.169.254'), true);
  assert.equal(isBlockedIp('::1'), true);
  assert.equal(isBlockedIp('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIp('93.184.216.34'), false);
});

test('resolveSafeUrl resolves relative URLs and blocks unsafe schemes', () => {
  assert.equal(
    resolveSafeUrl('/images/pic.jpg', 'https://example.com/gallery/index.html'),
    'https://example.com/images/pic.jpg'
  );
  assert.equal(resolveSafeUrl('javascript:void(0)', 'https://example.com'), null);
  assert.equal(resolveSafeUrl('data:image/svg+xml;base64,abc', 'https://example.com'), null);
});

test('pickBestSrcsetCandidate selects highest resolution asset', () => {
  const best = pickBestSrcsetCandidate(
    '/small.jpg 320w, /large.jpg 1280w, /medium.jpg 640w',
    'https://example.com/page'
  );
  assert.equal(best, 'https://example.com/large.jpg');
});

test('extractFromHtml resolves lazy-load images, videos, pagination, and search form while removing duplicates and tiny icons', () => {
  const html = `
    <html>
      <head>
        <title>Open Skies Gallery</title>
        <link rel="next" href="/page/2" />
      </head>
      <body>
        <form action="/search" method="GET">
          <input type="search" name="q" />
        </form>
        <img src="/icons/logo.svg" width="32" height="32" alt="logo" />
        <img src="/spacer.gif" width="1" height="1" alt="spacer" />
        <article>
          <h2>Mountain Ridge</h2>
          <img data-src="/photos/ridge.jpg" alt="Mountain Ridge at Dawn" />
        </article>
        <article>
          <img src="/photos/ridge.jpg" alt="Duplicate Mountain Ridge" />
        </article>
        <figure>
          <video poster="/posters/waves.jpg" title="Ocean Waves">
            <source src="/videos/waves.mp4" type="video/mp4" />
          </video>
        </figure>
      </body>
    </html>
  `;

  const result = extractFromHtml(html, 'https://openskies.example/page/1', 200);
  assert.equal(result.blocked, false);
  assert.equal(result.siteTitle, 'Open Skies Gallery');
  assert.equal(result.nextPageUrl, 'https://openskies.example/page/2');
  assert.equal(result.searchTemplate?.urlTemplate, 'https://openskies.example/search?q={query}');

  const videos = result.items.filter((i) => i.kind === 'video');
  const photos = result.items.filter((i) => i.kind === 'photo');
  assert.equal(videos.length, 1);
  assert.equal(videos[0].mediaUrl, 'https://openskies.example/videos/waves.mp4');
  assert.equal(videos[0].thumbnail, 'https://openskies.example/posters/waves.jpg');
  assert.equal(videos[0].downloadable, true);
  assert.equal(photos.length, 1);
  assert.equal(photos[0].mediaUrl, 'https://openskies.example/photos/ridge.jpg');
});

test('detectAccessBlock catches login walls and HTTP 401/403 blocks', () => {
  assert.equal(detectAccessBlock('', 401, 'Unauthorized').blocked, true);
  assert.equal(detectAccessBlock('', 403, 'Forbidden').blocked, true);
  assert.equal(
    detectAccessBlock('<form><input type="password" /></form>', 200, 'Sign In').blocked,
    true
  );
});

test('extractFromHtml captures JSON-LD VideoObject and video watch-page cards with durations', () => {
  const html = `
    <html>
      <head>
        <title>Cinema Hub</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "name": "Deep Space Timelapse",
            "duration": "PT2M15S",
            "thumbnailUrl": "/thumbs/space.jpg",
            "contentUrl": "https://cdn.example/space.mp4"
          }
        </script>
      </head>
      <body>
        <article class="video-card">
          <a href="/watch/sunset-coast-1042">
            <img src="/thumbs/sunset.jpg" alt="Sunset Coast Drive" />
            <span>04:32</span>
          </a>
        </article>
      </body>
    </html>
  `;

  const res = extractFromHtml(html, 'https://cinemahub.example/', 200);
  const videos = res.items.filter((i) => i.kind === 'video');
  assert.equal(videos.length, 2);

  const ldVideo = videos.find((v) => v.title === 'Deep Space Timelapse');
  assert.ok(ldVideo);
  assert.equal(ldVideo.duration, '2:15');
  assert.equal(ldVideo.mediaUrl, 'https://cdn.example/space.mp4');

  const cardVideo = videos.find((v) => v.title === 'Sunset Coast Drive');
  assert.ok(cardVideo);
  assert.equal(cardVideo.needsResolve, true);
  assert.equal(cardVideo.pageUrl, 'https://cinemahub.example/watch/sunset-coast-1042');
  assert.equal(cardVideo.duration, '04:32');
});

test('toKnownEmbedUrl converts YouTube, Vimeo, Dailymotion, and Archive links into embeddable players', () => {
  assert.ok(
    toKnownEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ')
  );
  assert.ok(
    toKnownEmbedUrl('https://youtu.be/abc12345')?.includes('youtube-nocookie.com/embed/abc12345')
  );
  assert.ok(
    toKnownEmbedUrl('https://vimeo.com/12345678')?.includes('player.vimeo.com/video/12345678')
  );
  assert.ok(
    toKnownEmbedUrl('https://archive.org/details/BigBuckBunny')?.includes('archive.org/embed/BigBuckBunny')
  );
});

test('resolveVideoFromHtml extracts HLS stream from inline script and subtitles from track tags', () => {
  const html = `
    <html>
      <head>
        <title>Coastal Walk</title>
        <meta property="og:image" content="/poster.jpg" />
      </head>
      <body>
        <video>
          <track kind="subtitles" srclang="en" label="English" src="/subs/en.vtt" />
        </video>
        <script>
          window.__PLAYER__ = { file: "https:\\/\\/stream.example\\/hls\\/master.m3u8?token=abc" };
        </script>
      </body>
    </html>
  `;

  const resolved = resolveVideoFromHtml(html, 'https://site.example/watch/coastal', 200);
  assert.equal(resolved.ok, true);
  assert.equal(resolved.isHls, true);
  assert.equal(resolved.mediaUrl, 'https://stream.example/hls/master.m3u8?token=abc');
  assert.equal(resolved.subtitles?.length, 1);
  assert.equal(resolved.subtitles?.[0].src, 'https://site.example/subs/en.vtt');
});

test('extractFromHtml classifies clean-slug thumbnail cards on video sites as videos instead of photos', () => {
  const html = `
    <html>
      <head>
        <title>Daily Clips & Videos</title>
      </head>
      <body>
        <div class="grid">
          <a href="/mountain-run">
            <img src="/cdn/thumb1.jpg" alt="Mountain Run" />
          </a>
          <a href="/river-kayak">
            <img src="/cdn/thumb2.jpg" alt="River Kayak" />
          </a>
        </div>
      </body>
    </html>
  `;

  const res = extractFromHtml(html, 'https://dailyclips.example/', 200);
  const videos = res.items.filter((i) => i.kind === 'video');
  const photos = res.items.filter((i) => i.kind === 'photo');
  assert.equal(videos.length, 2);
  assert.equal(photos.length, 0);
  assert.equal(videos[0].needsResolve, true);
});

test('extractFromHtml handles AnimeWorld-style trailing-slash series cards, skips logos, and renders Videos-Only Browser view', () => {
  const html = `
    <html>
      <head><title>AnimeWorld India - Watch Anime in Hindi</title></head>
      <body>
        <header>
          <a href="/"><img src="/assets/site-logo.png" class="logo" alt="AnimeWorld" /></a>
          <nav><form action="/search"><input name="s" /></form><a href="/contact/">Contact Us</a></nav>
        </header>
        <main>
          <article class="post">
            <a href="/series/naruto-shippuden/">
              <img data-lazy-src="https://cdn.anime.example/naruto.jpg" alt="Naruto Shippuden" />
              <h3>Naruto Shippuden</h3>
            </a>
          </article>
          <article class="post">
            <a href="/movies/your-name/" title="Your Name Movie">
              <div class="poster" data-bg="https://cdn.anime.example/your-name.jpg"></div>
              <h3>Your Name</h3>
            </a>
          </article>
          <article class="post">
            <a href="/episode/one-piece-ep-1000/">
              <img data-src="https://cdn.anime.example/op1000.jpg" alt="One Piece Episode 1000" />
              <span>23:40</span>
            </a>
          </article>
          <div class="pagination"><a class="next page-numbers" href="/page/2/">Next »</a></div>
        </main>
        <footer><p>Site Footer Menu</p></footer>
      </body>
    </html>
  `;

  const extracted = extractFromHtml(html, 'https://animeworld.example/', 200);
  const videos = extracted.items.filter((i) => i.kind === 'video');
  assert.equal(videos.length, 3);
  assert.equal(videos.some((v) => v.title.toLowerCase().includes('animeworld')), false);
  assert.equal(extracted.nextPageUrl, 'https://animeworld.example/page/2/');

  const browserHtml = renderVideosOnlyBrowserHtml(extracted, 'https://animeworld.example/', html);
  assert.equal(browserHtml.includes('Naruto Shippuden'), true);
  assert.equal(browserHtml.includes('Your Name'), true);
  assert.equal(browserHtml.includes('One Piece Episode 1000'), true);
  assert.equal(browserHtml.includes('Site Footer Menu'), false);
  assert.equal(browserHtml.includes('Contact Us'), false);
  assert.equal(browserHtml.includes('<form'), false);
  assert.equal(browserHtml.includes('vega:open-video'), true);
  assert.equal(browserHtml.includes('Load next page'), true);
});

test('resolveVideoFromHtml returns episodes on series pages and extracts server-switcher embeds', () => {
  const seriesHtml = `
    <html>
      <head><title>Naruto Series</title></head>
      <body>
        <ul class="episodelist">
          <li><a href="/episode/naruto-ep-1/" data-ep="1">Episode 1</a></li>
          <li><a href="/episode/naruto-ep-2/" data-ep="2">Episode 2</a></li>
        </ul>
      </body>
    </html>
  `;
  const seriesRes = resolveVideoFromHtml(seriesHtml, 'https://animeworld.example/series/naruto/', 200);
  assert.equal(seriesRes.ok, false);
  assert.equal(seriesRes.episodes?.length, 2);

  const episodeHtml = `
    <html>
      <head><title>Naruto Episode 1</title></head>
      <body>
        <button class="player-option" data-embed="https://filemoon.sx/e/abc123">Server 1</button>
      </body>
    </html>
  `;
  const epRes = resolveVideoFromHtml(episodeHtml, 'https://animeworld.example/episode/naruto-ep-1/', 200);
  assert.equal(epRes.ok, true);
  assert.equal(epRes.embedUrl, 'https://filemoon.sx/e/abc123');
});

test('isFramingBlocked detects X-Frame-Options and CSP frame-ancestors restrictions accurately', () => {
  const makeHeaders = (map: Record<string, string>) => ({
    get: (name: string) => map[name.toLowerCase()] ?? null,
  });

  assert.equal(isFramingBlocked(makeHeaders({ 'x-frame-options': 'SAMEORIGIN' })).blocked, true);
  assert.equal(isFramingBlocked(makeHeaders({ 'x-frame-options': 'DENY' })).blocked, true);
  assert.equal(
    isFramingBlocked(
      makeHeaders({
        'content-security-policy':
          "frame-ancestors 'self' https://watchanimeworld.ro https://animesalt.ro",
      }),
      'https://vega.example'
    ).blocked,
    true
  );
  assert.equal(
    isFramingBlocked(
      makeHeaders({ 'content-security-policy': "frame-ancestors 'none'" }),
      'https://vega.example'
    ).blocked,
    true
  );
  assert.equal(
    isFramingBlocked(
      makeHeaders({ 'content-security-policy': 'frame-ancestors *' }),
      'https://vega.example'
    ).blocked,
    false
  );
  assert.equal(
    isFramingBlocked(
      makeHeaders({ 'content-security-policy': 'frame-ancestors https://*.example' }),
      'https://vega.example'
    ).blocked,
    false
  );
  assert.equal(isFramingBlocked(makeHeaders({})).blocked, false);
});

test('extractSeasonsAndEpisodes parses multi-season [data-season] containers and linked season pages', () => {
  const html = `
    <html>
      <head><title>Starlight Saga</title></head>
      <body>
        <div class="season-tabs">
          <a href="/series/starlight/season-1">Season 1</a>
          <a href="/series/starlight/season-2">Season 2</a>
          <a href="/series/starlight/season-3">Season 3</a>
        </div>
        <section class="se-c" data-season="1">
          <h3>Season 1</h3>
          <ul class="episodes">
            <li><a href="/ep/starlight-s1e1"><img src="/t1.jpg" /><span>Episode 1 - Awakening</span></a></li>
            <li><a href="/ep/starlight-s1e2"><img src="/t2.jpg" /><span>Episode 2 - Drift</span></a></li>
          </ul>
        </section>
        <section class="se-c" data-season="2">
          <h3>Season 2</h3>
          <ul class="episodes">
            <li><a href="/ep/starlight-s2e1"><img src="/t3.jpg" /><span>Episode 1 - Return</span></a></li>
          </ul>
        </section>
      </body>
    </html>
  `;

  const res = extractSeasonsAndEpisodes(
    cheerio.load(html),
    'https://series.example/series/starlight/'
  );
  assert.equal(res.seasons.length, 2);
  assert.equal(res.seasons[0].seasonNumber, 1);
  assert.equal(res.seasons[0].label, 'Season 1');
  assert.equal(res.seasons[0].episodes.length, 2);
  assert.equal(res.seasons[1].seasonNumber, 2);
  assert.equal(res.seasons[1].episodes.length, 1);
  assert.equal(res.episodes.length, 3);
  assert.ok(res.seasonLinks.some((l) => l.seasonNumber === 3 && l.url.endsWith('/season-3')));

  const merged = mergeSeasonGroups([
    ...res.seasons,
    {
      seasonNumber: 3,
      label: 'Season 3',
      episodes: [
        {
          id: 's3e1',
          title: 'Episode 1 - Horizon',
          number: 1,
          season: 3,
          seasonLabel: 'Season 3',
          pageUrl: 'https://series.example/ep/starlight-s3e1',
        },
      ],
    },
  ]);
  assert.equal(merged.seasons.length, 3);
  assert.equal(merged.seasons[2].seasonNumber, 3);
  assert.equal(merged.seasons[2].episodes.length, 1);
});

test('extractSeasonsAndEpisodes parses SxxExx text and JSON-LD TVSeason episodes', () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "TVSeries",
            "name": "Orbital",
            "containsSeason": [
              {
                "@type": "TVSeason",
                "seasonNumber": 1,
                "name": "Season 1",
                "episode": [
                  { "@type": "TVEpisode", "episodeNumber": 1, "name": "Launch", "url": "/watch/s1e1" }
                ]
              },
              {
                "@type": "TVSeason",
                "seasonNumber": 2,
                "name": "Season 2",
                "episode": [
                  { "@type": "TVEpisode", "episodeNumber": 5, "name": "Reentry", "url": "/watch/s2e5" }
                ]
              }
            ]
          }
        </script>
      </head>
      <body>
        <ul class="episodelist">
          <li><a href="/watch/s02e06">Orbital S02E06 Docking</a></li>
        </ul>
      </body>
    </html>
  `;

  const res = extractSeasonsAndEpisodes(
    cheerio.load(html),
    'https://orbital.example/show/orbital'
  );
  assert.equal(res.seasons.length, 2);
  assert.equal(res.seasons[0].seasonNumber, 1);
  assert.equal(res.seasons[0].episodes[0].title, 'Launch');
  assert.equal(res.seasons[1].seasonNumber, 2);
  assert.equal(res.seasons[1].episodes.length, 2);
  assert.equal(res.seasons[1].episodes[1].number, 6);
});

test('extractSeasonsAndEpisodes falls back to Season 1 when episodes lack explicit season numbers', () => {
  const html = `
    <html>
      <body>
        <ul class="episodelist">
          <li><a href="/episode/demo-1">Episode 1</a></li>
          <li><a href="/episode/demo-2">Episode 2</a></li>
        </ul>
      </body>
    </html>
  `;

  const res = extractSeasonsAndEpisodes(
    cheerio.load(html),
    'https://demo.example/series/demo'
  );
  assert.equal(res.seasons.length, 1);
  assert.equal(res.seasons[0].seasonNumber, 1);
  assert.equal(res.seasons[0].label, 'Season 1');
  assert.equal(res.seasons[0].episodes.length, 2);
});

test('extractFromHtml extracts videos from __NEXT_DATA__ and window.__INITIAL_STATE__', () => {
  const html = `
    <html>
      <head><title>NextStream</title></head>
      <body>
        <script id="__NEXT_DATA__" type="application/json">
          {
            "props": {
              "pageProps": {
                "videos": [
                  {
                    "title": "Alpine Train",
                    "videoUrl": "https://cdn.next.example/alpine.mp4",
                    "thumbnailUrl": "https://cdn.next.example/alpine.jpg",
                    "duration": "03:45"
                  }
                ]
              }
            }
          }
        </script>
        <script>
          window.__INITIAL_STATE__ = { "featured": { "name": "City Night", "hlsUrl": "https://cdn.next.example/city/master.m3u8", "poster": "https://cdn.next.example/city.jpg" } };
        </script>
      </body>
    </html>
  `;

  const res = extractFromHtml(html, 'https://nextstream.example/', 200);
  const videos = res.items.filter((i) => i.kind === 'video');
  assert.equal(videos.length, 2);
  assert.ok(videos.some((v) => v.title === 'Alpine Train' && v.downloadable === true));
  assert.ok(videos.some((v) => v.title === 'City Night' && v.isHls === true && v.downloadable === true));
});

test('extractFromHtml reports emptyReason when page is JavaScript-only or has no videos', () => {
  const jsOnlyHtml = `
    <html>
      <head><title>SPA App</title></head>
      <body>
        <div id="__next"></div>
        <noscript>Please enable JavaScript to run this app.</noscript>
        <script src="/static/bundle.js"></script>
      </body>
    </html>
  `;
  const spaRes = extractFromHtml(jsOnlyHtml, 'https://spa.example/', 200);
  assert.equal(spaRes.items.length, 0);
  assert.ok(spaRes.emptyReason?.toLowerCase().includes('javascript'));

  const plainHtml = `
    <html>
      <head><title>Notes</title></head>
      <body><article><p>Just a short paragraph of text with no media at all.</p></article></body>
    </html>
  `;
  const plainRes = extractFromHtml(plainHtml, 'https://notes.example/', 200);
  assert.equal(plainRes.items.length, 0);
  assert.equal(plainRes.emptyReason, 'No playable videos were found on this page.');
});

test('resolveVideoFromHtml extracts __NEXT_DATA__ streams, escaped/relative HLS, and non-ad video iframes', () => {
  const html = `
    <html>
      <head><title>Watch Episode 1</title></head>
      <body>
        <iframe src="https://ads.doubleclick.net/pixel?id=1" width="1" height="1"></iframe>
        <iframe src="https://www.google.com/recaptcha/api2/anchor" width="300" height="78"></iframe>
        <iframe src="https://mycustomhost.example/frame/abc123" width="640" height="360"></iframe>
        <script id="__NEXT_DATA__" type="application/json">
          {"props":{"pageProps":{"item":{"title":"Ep 1","hlsUrl":"https://cdn.example.com/ep1/master.m3u8"}}}}
        </script>
        <script>
          var cfg = { src: "\\x2Fhls\\x2Falt\\x2Findex.m3u8" };
        </script>
      </body>
    </html>
  `;
  const res = resolveVideoFromHtml(html, 'https://watch.example/ep/1', 200);
  assert.equal(res.ok, true);
  assert.equal(res.isHls, true);
  assert.ok(res.mediaUrl?.includes('master.m3u8'));
  assert.ok(res.candidates?.some((c) => c.mediaUrl === 'https://watch.example/hls/alt/index.m3u8'));
  assert.ok(res.candidates?.some((c) => c.embedUrl === 'https://mycustomhost.example/frame/abc123'));
  assert.ok(!res.candidates?.some((c) => c.embedUrl?.includes('doubleclick')));
  assert.ok(!res.candidates?.some((c) => c.embedUrl?.includes('recaptcha')));
});

test('extractSeasonsAndEpisodes handles 1x2, 1×2, Season 1 Episode 2, and embedded JSON episodes', () => {
  const html = `
    <html>
      <body>
        <a href="/watch/ep-a">1x2 River Crossing</a>
        <a href="/watch/ep-b">2×3 Mountain Pass</a>
        <a href="/watch/ep-c">Season 2 Episode 4 Summit</a>
        <script id="__NEXT_DATA__" type="application/json">
          {
            "props": {
              "show": {
                "seasonNumber": 3,
                "episodes": [
                  { "episodeNumber": 1, "title": "Afterglow", "url": "/watch/s3e1" }
                ]
              }
            }
          }
        </script>
      </body>
    </html>
  `;
  const res = extractSeasonsAndEpisodes(cheerio.load(html), 'https://series.example/show');
  assert.equal(res.seasons.length, 3);
  assert.equal(res.seasons[0].seasonNumber, 1);
  assert.equal(res.seasons[0].episodes[0].number, 2);
  assert.equal(res.seasons[1].seasonNumber, 2);
  assert.deepEqual(
    res.seasons[1].episodes.map((e) => e.number),
    [3, 4]
  );
  assert.equal(res.seasons[2].seasonNumber, 3);
  assert.equal(res.seasons[2].episodes[0].title, 'Afterglow');
});

test('resolveVideoFromHtml extracts year, relatedItems, and episodesReason', () => {
  const html = `
    <html>
      <head>
        <title>Coastal Storm (2025)</title>
        <meta property="video:release_date" content="2025-02-14" />
        <meta property="og:image" content="https://cdn.example.com/storm.jpg" />
      </head>
      <body>
        <video src="https://cdn.example.com/storm.mp4"></video>
        <section class="related-videos">
          <a href="/watch/harbor-lights">
            <img src="https://cdn.example.com/harbor.jpg" alt="Harbor Lights" />
            <span>Harbor Lights</span>
          </a>
          <a href="/watch/harbor-lights">
            <img src="https://cdn.example.com/harbor.jpg" alt="Harbor Lights" />
          </a>
        </section>
      </body>
    </html>
  `;
  const res = resolveVideoFromHtml(html, 'https://media.example/watch/coastal-storm', 200);
  assert.equal(res.ok, true);
  assert.equal(res.year, '2025');
  assert.equal(res.relatedItems?.length, 1);
  assert.equal(res.relatedItems?.[0].title, 'Harbor Lights');
  assert.ok(res.episodesReason?.includes('single video'));
});

test('resolveVideoFromHtml handles uppercase application/x-mpegURL and .mkv video sources', () => {
  const hlsHtml = `
    <html>
      <head><title>UpperCase HLS</title></head>
      <body>
        <video>
          <source src="https://cdn.example.com/live/master.stream" type="application/x-mpegURL" />
        </video>
      </body>
    </html>
  `;
  const hlsRes = resolveVideoFromHtml(hlsHtml, 'https://media.example/watch/hls', 200);
  assert.equal(hlsRes.ok, true);
  assert.equal(hlsRes.isHls, true);
  assert.equal(hlsRes.mediaUrl, 'https://cdn.example.com/live/master.stream');

  const mkvHtml = `
    <html>
      <head><title>Sample MKV</title></head>
      <body>
        <video>
          <source src="https://cdn.example.com/clips/episode1.mkv" type="video/x-matroska" />
        </video>
      </body>
    </html>
  `;
  const mkvRes = resolveVideoFromHtml(mkvHtml, 'https://media.example/watch/mkv', 200);
  assert.equal(mkvRes.ok, true);
  assert.equal(mkvRes.mediaUrl, 'https://cdn.example.com/clips/episode1.mkv');
});

test('extractFromHtml emits playable embed card for YouTube/dai.ly/ok.ru URLs and resolveVideoFromHtml finds direct <a> video links', () => {
  const ytHtml = `
    <html>
      <head>
        <meta property="og:title" content="Demo Nature Film" />
        <meta property="og:image" content="https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg" />
      </head>
      <body><div id="app"></div></body>
    </html>
  `;
  const ytExtracted = extractFromHtml(ytHtml, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', 200);
  const ytVids = ytExtracted.items.filter((i) => i.kind === 'video');
  assert.equal(ytVids.length, 1);
  assert.ok(ytVids[0].embedUrl?.includes('youtube-nocookie.com/embed/aqz-KE-bpKQ'));
  assert.equal(ytVids[0].title, 'Demo Nature Film');

  const ytResolved = resolveVideoFromHtml(ytHtml, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', 200);
  assert.equal(ytResolved.ok, true);
  assert.equal(ytResolved.title, 'Demo Nature Film');

  assert.ok(toKnownEmbedUrl('https://dai.ly/x84sh87')?.includes('dailymotion.com/embed/video/x84sh87'));
  assert.ok(toKnownEmbedUrl('https://ok.ru/video/1234567')?.includes('ok.ru/videoembed/1234567'));

  const wikiHtml = `
    <html>
      <head><title>File:Big Buck Bunny 4K.webm</title></head>
      <body>
        <a href="/wiki/File:Big_Buck_Bunny_4K.webm">Page link</a>
        <a href="https://upload.wikimedia.org/wikipedia/commons/c/c0/Big_Buck_Bunny_4K.webm">Original file</a>
      </body>
    </html>
  `;
  const wikiRes = resolveVideoFromHtml(wikiHtml, 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm', 200);
  assert.equal(wikiRes.ok, true);
  assert.equal(wikiRes.mediaUrl, 'https://upload.wikimedia.org/wikipedia/commons/c/c0/Big_Buck_Bunny_4K.webm');
});

test('resolveVideoFromHtml decodes atob payloads, finds <a> known embeds, decodes base64 data-embed, and skips .mpd manifests', () => {
  const b64Hls = Buffer.from('https://cdn.deep.example/stream/master.m3u8', 'utf8').toString('base64');
  const b64Iframe = Buffer.from('<iframe src="https://player.vimeo.com/video/76979871"></iframe>', 'utf8').toString('base64');
  const html = `
    <html>
      <head><title>Deep Stream Page</title></head>
      <body>
        <script>
          const dashOnly = "https://cdn.deep.example/stream/manifest.mpd";
          const hls = atob("${b64Hls}");
        </script>
        <button class="server" data-embed="${b64Iframe}">Server 2</button>
      </body>
    </html>
  `;
  const deepRes = resolveVideoFromHtml(html, 'https://deep.example/watch/1', 200);
  assert.equal(deepRes.ok, true);
  assert.equal(deepRes.mediaUrl, 'https://cdn.deep.example/stream/master.m3u8');
  assert.equal(deepRes.isHls, true);
  assert.equal(deepRes.downloadable, true);
  assert.ok(deepRes.candidates?.some((c) => c.embedUrl?.includes('player.vimeo.com/video/76979871')));
  assert.ok(!deepRes.candidates?.some((c) => c.mediaUrl?.endsWith('.mpd')));

  const linkEmbedHtml = `
    <html>
      <head><title>Blender Movie Download</title></head>
      <body>
        <a href="https://vimeo.com/1084537">Streaming on Vimeo</a>
      </body>
    </html>
  `;
  const linkRes = resolveVideoFromHtml(linkEmbedHtml, 'https://peach.blender.org/download/', 200);
  assert.equal(linkRes.ok, true);
  assert.ok(linkRes.embedUrl?.includes('player.vimeo.com/video/1084537'));
});

test('never treats regular webpage URLs in data-url/data-link/data-video as iframe embedUrl', () => {
  const html = `
    <html>
      <head><title>Browse Videos</title></head>
      <body>
        <article class="card" data-video="https://other.example/watch/cool-movie">
          <img src="https://other.example/thumb.jpg" alt="Cool Movie" />
          <h3>Cool Movie</h3>
        </article>
        <button data-url="https://other.example/movie/second-film" data-link="https://other.example/tv/show-1">Open</button>
        <iframe src="https://other.example/watch/not-an-embed"></iframe>
      </body>
    </html>
  `;
  const extracted = extractFromHtml(html, 'https://site.example/', 200);
  const badCard = extracted.items.find((i) => i.title === 'Cool Movie');
  assert.ok(badCard);
  assert.equal(badCard?.embedUrl, undefined);
  assert.equal(badCard?.needsResolve, true);

  const resolved = resolveVideoFromHtml(html, 'https://site.example/page', 200);
  assert.equal(resolved.ok, false);
  assert.equal(resolved.embedUrl, undefined);
});

test('recognizes expanded video embed player hosts and /embed- paths', () => {
  const html = `
    <html>
      <head><title>Episode 1</title></head>
      <body>
        <iframe src="https://vidlink.pro/tv/1399/1/1"></iframe>
        <iframe src="https://host.example/embed-abc987.html"></iframe>
      </body>
    </html>
  `;
  const resolved = resolveVideoFromHtml(html, 'https://site.example/watch/ep-1', 200);
  assert.equal(resolved.ok, true);
  assert.equal(resolved.embedUrl, 'https://vidlink.pro/tv/1399/1/1');
  assert.ok(resolved.candidates?.some((c) => c.embedUrl === 'https://host.example/embed-abc987.html'));
});


