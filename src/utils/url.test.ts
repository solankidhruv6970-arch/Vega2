import test from 'node:test';
import assert from 'node:assert/strict';
import {
  friendlySourceName,
  isLikelyRealEmbedUrl,
  looksLikeUrl,
  normalizeUrlInput,
  resolveMediaSrc,
  sanitizeDownloadFilename,
} from './url';

test('looksLikeUrl distinguishes links from site names', () => {
  assert.equal(looksLikeUrl('https://commons.wikimedia.org/wiki/Main_Page'), true);
  assert.equal(looksLikeUrl('images.nasa.gov'), true);
  assert.equal(looksLikeUrl('nasa photos'), false);
  assert.equal(looksLikeUrl('open cinema archive'), false);
  assert.equal(looksLikeUrl('javascript:alert(1)'), false);
});

test('normalizeUrlInput adds https scheme and rejects invalid inputs', () => {
  assert.equal(normalizeUrlInput('images.nasa.gov'), 'https://images.nasa.gov/');
  assert.equal(normalizeUrlInput('http://example.com/gallery'), 'http://example.com/gallery');
  assert.equal(normalizeUrlInput('not a link'), null);
  assert.equal(normalizeUrlInput('ftp://example.com/file'), null);
});

test('friendlySourceName never exposes full URL path or protocol', () => {
  const display = friendlySourceName('https://www.nasa-archive.org/gallery/page/2?sort=new');
  assert.equal(display, 'Nasa Archive');
  assert.equal(display.includes('http'), false);
  assert.equal(display.includes('/'), false);
});

test('resolveMediaSrc proxies external URLs and leaves local assets untouched', () => {
  assert.equal(resolveMediaSrc('/media/northern_lights.mp4'), '/media/northern_lights.mp4');
  const proxied = resolveMediaSrc('https://example.com/clip.mp4', true, 'clip.mp4');
  assert.ok(proxied.startsWith('/api/proxy?'));
  assert.ok(proxied.includes('download=1'));
  assert.equal(resolveMediaSrc('javascript:alert(1)'), '');
});

test('sanitizeDownloadFilename produces clean filenames with extensions', () => {
  assert.equal(
    sanitizeDownloadFilename('Aurora Over the Fjord!', '/media/northern_lights.mp4', 'video'),
    'aurora_over_the_fjord.mp4'
  );
  assert.equal(
    sanitizeDownloadFilename('Study #1', 'https://example.com/photo.webp?w=1200', 'photo'),
    'study_1.webp'
  );
  assert.equal(
    sanitizeDownloadFilename('Episode 1', 'https://cdn.example.com/ep1/master.m3u8', 'video'),
    'episode_1.ts'
  );
});

test('isLikelyRealEmbedUrl accepts dedicated video embeds and rejects ordinary webpages', () => {
  assert.equal(isLikelyRealEmbedUrl('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ'), true);
  assert.equal(isLikelyRealEmbedUrl('https://player.vimeo.com/video/76979871'), true);
  assert.equal(isLikelyRealEmbedUrl('https://streamtape.com/e/abc12345'), true);
  assert.equal(isLikelyRealEmbedUrl('https://vidlink.pro/movie/12345'), true);
  assert.equal(isLikelyRealEmbedUrl('https://cdn.example.com/embed-xyz123.html'), true);
  assert.equal(isLikelyRealEmbedUrl('https://site.example/watch/cool-movie'), false);
  assert.equal(isLikelyRealEmbedUrl('https://site.example/movie/some-film'), false);
  assert.equal(isLikelyRealEmbedUrl('https://site.example/tv/show-1'), false);
  assert.equal(isLikelyRealEmbedUrl('https://doubleclick.net/embed/ad123'), false);
  assert.equal(isLikelyRealEmbedUrl(undefined), false);
});

