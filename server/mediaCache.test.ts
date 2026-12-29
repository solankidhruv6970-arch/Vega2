import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMediaCaches,
  getCachedMediaChunk,
  getCachedResolve,
  getMediaCacheStats,
  setCachedMediaChunk,
  setCachedResolve,
  sliceCachedChunkForRange,
} from './mediaCache';

test('mediaCache stores resolved videos and normalizes hash fragments', () => {
  clearMediaCaches();
  setCachedResolve('https://example.com/watch/1#player', { ok: true, mediaUrl: 'https://cdn.example.com/1.mp4' });
  const hit = getCachedResolve<{ ok: boolean; mediaUrl: string }>('https://example.com/watch/1');
  assert.ok(hit);
  assert.equal(hit.mediaUrl, 'https://cdn.example.com/1.mp4');
  assert.equal(getMediaCacheStats().resolveEntries, 1);
});

test('sliceCachedChunkForRange serves open-ended and bounded prefix ranges from RAM', () => {
  clearMediaCaches();
  const payload = Buffer.from('0123456789abcdef');
  setCachedMediaChunk({
    url: 'https://cdn.example.com/video.mp4',
    referer: 'https://example.com/',
    contentType: 'video/mp4',
    bytes: payload,
    totalLength: 100,
    isComplete: false,
    isHlsPlaylist: false,
  });

  const cached = getCachedMediaChunk('https://cdn.example.com/video.mp4', 'https://example.com/');
  assert.ok(cached);

  // Full open-ended bytes=0- serves the warm 16-byte prefix immediately
  const open = sliceCachedChunkForRange(cached, 'bytes=0-');
  assert.ok(open);
  assert.equal(open.status, 206);
  assert.equal(open.slice.toString(), '0123456789abcdef');
  assert.equal(open.contentRange, 'bytes 0-15/100');

  // Bounded range inside cached prefix succeeds
  const sub = sliceCachedChunkForRange(cached, 'bytes=4-7');
  assert.ok(sub);
  assert.equal(sub.slice.toString(), '4567');
  assert.equal(sub.contentRange, 'bytes 4-7/100');

  // Range exceeding cached prefix returns null (falls back to upstream stream)
  assert.equal(sliceCachedChunkForRange(cached, 'bytes=10-40'), null);
  assert.equal(sliceCachedChunkForRange(cached, 'bytes=50-'), null);
  // Request without Range on incomplete prefix returns null
  assert.equal(sliceCachedChunkForRange(cached, null), null);
});

test('sliceCachedChunkForRange serves full response when complete', () => {
  clearMediaCaches();
  const payload = Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n');
  setCachedMediaChunk({
    url: 'https://cdn.example.com/master.m3u8',
    referer: null,
    contentType: 'application/vnd.apple.mpegurl',
    bytes: payload,
    totalLength: payload.byteLength,
    isComplete: true,
    isHlsPlaylist: true,
  });

  const cached = getCachedMediaChunk('https://cdn.example.com/master.m3u8', null);
  assert.ok(cached);
  const full = sliceCachedChunkForRange(cached, null);
  assert.ok(full);
  assert.equal(full.status, 200);
  assert.equal(full.slice.toString(), '#EXTM3U\n#EXT-X-VERSION:3\n');

  clearMediaCaches();
  assert.equal(getMediaCacheStats().totalBytes, 0);
});
