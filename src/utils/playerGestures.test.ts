import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustBrightness,
  adjustVolume,
  clampSubtitleDelay,
  computeSeekTarget,
  cycleFitMode,
  formatVideoError,
  getCueTextAtTime,
  getDownloadStatus,
  getFitModeLabel,
  toPercentLabel,
} from './playerGestures';

test('adjustBrightness clamps between 0.2 and 1.0', () => {
  assert.equal(adjustBrightness(0.65, -200, 200), 1);
  assert.equal(adjustBrightness(0.65, 200, 200), 0.2);
  assert.ok(Math.abs(adjustBrightness(0.5, -44, 220) - 0.7) < 0.001);
});

test('adjustVolume clamps between 0 and 1', () => {
  assert.equal(adjustVolume(0.8, -100, 200), 1);
  assert.equal(adjustVolume(0.2, 200, 200), 0);
});

test('computeSeekTarget maps horizontal drag proportionally within bounds', () => {
  assert.equal(computeSeekTarget(10, 400, 300, 400), 100);
  assert.equal(computeSeekTarget(10, -400, 300, 400), 0);
  assert.equal(computeSeekTarget(50, 200, 60, 400), 60);
});

test('toPercentLabel rounds cleanly', () => {
  assert.equal(toPercentLabel(0.654), '65%');
  assert.equal(toPercentLabel(1.4), '100%');
  assert.equal(toPercentLabel(-0.2), '0%');
});

test('cycleFitMode cycles contain -> cover -> fill -> contain with matching labels', () => {
  assert.equal(cycleFitMode('contain'), 'cover');
  assert.equal(cycleFitMode('cover'), 'fill');
  assert.equal(cycleFitMode('fill'), 'contain');
  assert.equal(getFitModeLabel('contain'), 'Fit');
  assert.equal(getFitModeLabel('cover'), 'Crop');
  assert.equal(getFitModeLabel('fill'), 'Stretch');
});

test('clampSubtitleDelay snaps to 0.5s increments within [-5, 5]', () => {
  assert.equal(clampSubtitleDelay(1.2), 1);
  assert.equal(clampSubtitleDelay(1.4), 1.5);
  assert.equal(clampSubtitleDelay(9), 5);
  assert.equal(clampSubtitleDelay(-9), -5);
  assert.equal(clampSubtitleDelay(NaN), 0);
});

test('getCueTextAtTime applies subtitle delay and strips inline HTML tags', () => {
  const cues = [
    { startTime: 2, endTime: 5, text: '<i>Hello world</i>' },
    { startTime: 6, endTime: 8, text: 'Second line' },
  ];
  assert.equal(getCueTextAtTime(cues, 3, 0), 'Hello world');
  assert.equal(getCueTextAtTime(cues, 2.5, 1), '');
  assert.equal(getCueTextAtTime(cues, 3.5, 1), 'Hello world');
  assert.equal(getCueTextAtTime(cues, 5.5, -1), 'Second line');
});

test('getDownloadStatus allows direct video files and HLS while blocking embeds, blobs, and non-downloadable direct files', () => {
  assert.deepEqual(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/v.mp4', downloadable: true }, false),
    { canDownload: true, reason: null }
  );
  assert.deepEqual(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/v.webm', downloadable: true }, false),
    { canDownload: true, reason: null }
  );
  assert.equal(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/master.m3u8', isHls: true, downloadable: false }, false).canDownload,
    true
  );
  assert.equal(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/master.m3u8', isHls: true }, false).canDownload,
    true
  );
  assert.match(
    getDownloadStatus({ embedUrl: 'https://player.vimeo.com/video/123' }, true).reason ?? '',
    /Embedded/i
  );
  assert.match(
    getDownloadStatus({ mediaUrl: 'blob:http://localhost/abc' }, false).reason ?? '',
    /locally/i
  );
  assert.match(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/v.mp4', downloadable: false }, false).reason ?? '',
    /direct download/i
  );
  assert.deepEqual(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/v.mov', downloadable: true }, false),
    { canDownload: true, reason: null }
  );
  assert.deepEqual(
    getDownloadStatus({ mediaUrl: 'https://cdn.example.com/stream', downloadable: true }, false),
    { canDownload: true, reason: null }
  );
});

test('formatVideoError returns clear actionable messages for MediaError codes', () => {
  assert.match(formatVideoError(2), /Network/i);
  assert.match(formatVideoError(3), /decoded/i);
  assert.match(formatVideoError(4), /format|source/i);
  assert.match(formatVideoError(4, undefined, 'DEMUXER_ERROR_COULD_NOT_OPEN'), /Error 4.*DEMUXER_ERROR_COULD_NOT_OPEN/);
  assert.match(formatVideoError(undefined, 'Custom error'), /Custom error/);
});
