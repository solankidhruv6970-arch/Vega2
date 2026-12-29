import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHlsPlaylistForDownload } from './hlsDownloader.ts';

test('parseHlsPlaylistForDownload selects highest-bandwidth variant from master playlist', () => {
  const master = `
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
high/index.m3u8
  `;
  const parsed = parseHlsPlaylistForDownload(master, 'https://cdn.example.com/show/master.m3u8');
  assert.equal(parsed.isMaster, true);
  assert.equal(parsed.variantUrls.length, 2);
  assert.equal(parsed.variantUrls[0].url, 'https://cdn.example.com/show/high/index.m3u8');
  assert.equal(parsed.encryptedMethod, null);
});

test('parseHlsPlaylistForDownload resolves fMP4 init segment and media segments', () => {
  const media = `
#EXTM3U
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
seg1.m4s
#EXTINF:4.0,
seg2.m4s
  `;
  const parsed = parseHlsPlaylistForDownload(media, 'https://cdn.example.com/v/index.m3u8');
  assert.equal(parsed.isMaster, false);
  assert.equal(parsed.initSegmentUrl, 'https://cdn.example.com/v/init.mp4');
  assert.deepEqual(parsed.segmentUrls, [
    'https://cdn.example.com/v/seg1.m4s',
    'https://cdn.example.com/v/seg2.m4s',
  ]);
  assert.equal(parsed.encryptedMethod, null);
});

test('parseHlsPlaylistForDownload flags encrypted playlists so DRM/AES-128 streams are rejected cleanly', () => {
  const encrypted = `
#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key.bin"
#EXTINF:4.0,
seg1.ts
  `;
  const parsed = parseHlsPlaylistForDownload(encrypted, 'https://cdn.example.com/v/enc.m3u8');
  assert.equal(parsed.encryptedMethod, 'AES-128');

  const clear = `
#EXTM3U
#EXT-X-KEY:METHOD=NONE
#EXTINF:4.0,
seg1.ts
  `;
  assert.equal(parseHlsPlaylistForDownload(clear, 'https://cdn.example.com/v/clear.m3u8').encryptedMethod, null);
});
