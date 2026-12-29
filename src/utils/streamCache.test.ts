import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStreamCacheForTests,
  evictCachedStream,
  getCachedStream,
  setCachedStream,
} from './streamCache';

test('streamCache stores, normalizes hash fragments, retrieves, and evicts entries', () => {
  clearStreamCacheForTests();
  const url = 'https://example.com/watch/123#player';

  assert.equal(getCachedStream(url), null);

  setCachedStream(url, {
    ok: true,
    mediaUrl: 'https://cdn.example/video.m3u8',
    isHls: true,
    cachedAt: Date.now(),
  });

  const hit = getCachedStream('https://example.com/watch/123');
  assert.ok(hit);
  assert.equal(hit.mediaUrl, 'https://cdn.example/video.m3u8');

  evictCachedStream(url);
  assert.equal(getCachedStream(url), null);
});

test('streamCache skips local:// URLs, failed entries, and expired entries', () => {
  clearStreamCacheForTests();

  setCachedStream('local://sample', {
    ok: true,
    mediaUrl: '/media/sample.mp4',
    cachedAt: Date.now(),
  });
  assert.equal(getCachedStream('local://sample'), null);

  setCachedStream('https://example.com/failed', {
    ok: false,
    reason: 'Unavailable',
    cachedAt: Date.now(),
  });
  assert.equal(getCachedStream('https://example.com/failed'), null);

  setCachedStream('https://example.com/expired', {
    ok: true,
    mediaUrl: 'https://cdn.example/old.mp4',
    cachedAt: Date.now() - 25 * 60 * 1000,
  });
  assert.equal(getCachedStream('https://example.com/expired'), null);
});
