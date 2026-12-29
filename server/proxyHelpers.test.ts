import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectBinaryMediaMime,
  formatUpstreamErrorMessage,
  getOriginSafe,
  inferMediaContentType,
  isAllowedProxyContentType,
  isHlsUrlOrType,
  isHtmlHeadBytes,
  parseRangeHeader,
} from './proxyHelpers.ts';

test('inferMediaContentType maps generic octet-stream by extension', () => {
  assert.equal(
    inferMediaContentType('application/octet-stream', 'https://cdn.example.com/movie.mp4?token=1'),
    'video/mp4'
  );
  assert.equal(
    inferMediaContentType('binary/octet-stream', 'https://cdn.example.com/clip.webm'),
    'video/webm'
  );
  assert.equal(
    inferMediaContentType('text/plain; charset=utf-8', 'https://cdn.example.com/index.m3u8'),
    'application/vnd.apple.mpegurl'
  );
  assert.equal(
    inferMediaContentType('video/mp4; codecs="avc1"', 'https://cdn.example.com/stream'),
    'video/mp4'
  );
});

test('isAllowedProxyContentType permits media and HLS playlists/segments while blocking HTML', () => {
  assert.equal(isAllowedProxyContentType('video/mp4', 'https://cdn.example.com/a.mp4'), true);
  assert.equal(isAllowedProxyContentType('video/mp2t', 'https://cdn.example.com/seg1.ts'), true);
  assert.equal(isAllowedProxyContentType('text/plain', 'https://cdn.example.com/master.m3u8'), true);
  assert.equal(isAllowedProxyContentType('text/plain', 'https://cdn.example.com/seg1.m4s'), true);
  assert.equal(isAllowedProxyContentType('text/plain', 'https://cdn.example.com/chunk/123', false), false);
  assert.equal(isAllowedProxyContentType('text/plain', 'https://cdn.example.com/chunk/123', true), true);
  assert.equal(isAllowedProxyContentType('text/javascript', 'https://cdn.example.com/chunk/123', true), true);
  assert.equal(isAllowedProxyContentType('text/html', 'https://cdn.example.com/page.html', true), false);
});

test('detectBinaryMediaMime and isHtmlHeadBytes distinguish real media from HTML', () => {
  const tsBytes = new Uint8Array(200);
  tsBytes[0] = 0x47;
  tsBytes[188] = 0x47;
  assert.equal(detectBinaryMediaMime(tsBytes), 'video/mp2t');

  const mp4Bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  assert.equal(detectBinaryMediaMime(mp4Bytes), 'video/mp4');

  const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]);
  assert.equal(detectBinaryMediaMime(webmBytes), 'video/webm');

  const htmlBytes = Buffer.from('<!DOCTYPE html><html><body>blocked</body></html>');
  assert.equal(isHtmlHeadBytes(htmlBytes), true);
  assert.equal(isHtmlHeadBytes(tsBytes), false);
  assert.equal(detectBinaryMediaMime(htmlBytes), null);
});

test('parseRangeHeader allows valid single byte ranges and rejects invalid values', () => {
  assert.equal(parseRangeHeader('bytes=0-1023'), 'bytes=0-1023');
  assert.equal(parseRangeHeader(' bytes=500- '), 'bytes=500-');
  assert.equal(parseRangeHeader('bytes=-500'), 'bytes=-500');
  assert.equal(parseRangeHeader('bytes=-'), null);
  assert.equal(parseRangeHeader('items=0-5'), null);
  assert.equal(parseRangeHeader(undefined), null);
});

test('getOriginSafe extracts http/https origin only', () => {
  assert.equal(getOriginSafe('https://example.com/watch/123'), 'https://example.com');
  assert.equal(getOriginSafe('javascript:alert(1)'), undefined);
  assert.equal(getOriginSafe('not-a-url'), undefined);
});

test('isHlsUrlOrType detects m3u8 urls and mpegurl types', () => {
  assert.equal(isHlsUrlOrType('application/vnd.apple.mpegurl', 'https://cdn.example.com/stream'), true);
  assert.equal(isHlsUrlOrType('video/mp4', 'https://cdn.example.com/master.m3u8?exp=1'), true);
  assert.equal(isHlsUrlOrType('video/mp4', 'https://cdn.example.com/video.mp4'), false);
});

test('formatUpstreamErrorMessage provides clear human reasons', () => {
  assert.match(formatUpstreamErrorMessage(403), /403/);
  assert.match(formatUpstreamErrorMessage(404), /404/);
  assert.match(formatUpstreamErrorMessage(502), /502/);
});
