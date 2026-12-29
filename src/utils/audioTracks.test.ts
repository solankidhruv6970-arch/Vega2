import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAudioLanguageOptions,
  isSeparateAudioFileUrl,
  normalizeLangCode,
  shouldShowAudioMenu,
} from './audioTracks';

test('isSeparateAudioFileUrl detects standalone audio formats and ignores video files', () => {
  assert.equal(isSeparateAudioFileUrl('https://cdn.example.com/ep1_hi.mp3'), true);
  assert.equal(isSeparateAudioFileUrl('https://cdn.example.com/ep1_en.m4a?token=abc'), true);
  assert.equal(isSeparateAudioFileUrl('https://cdn.example.com/ep1_jp.opus'), true);
  assert.equal(isSeparateAudioFileUrl('https://cdn.example.com/ep1_hi.mp4'), false);
  assert.equal(isSeparateAudioFileUrl('https://cdn.example.com/ep1.m3u8'), false);
  assert.equal(isSeparateAudioFileUrl('blob:http://localhost:3000/123', 'audio/mpeg'), true);
});

test('buildAudioLanguageOptions hides menu when fewer than 2 languages exist', () => {
  assert.deepEqual(
    buildAudioLanguageOptions({ hlsTracks: [], customTracks: [] }),
    []
  );
  assert.deepEqual(
    buildAudioLanguageOptions({
      hlsTracks: [{ index: 0, label: 'English', lang: 'en' }],
      customTracks: [],
    }),
    []
  );
  assert.equal(shouldShowAudioMenu([]), false);
});

test('buildAudioLanguageOptions exposes HLS tracks when 2 or more exist', () => {
  const opts = buildAudioLanguageOptions({
    hlsTracks: [
      { index: 0, label: 'English', lang: 'en' },
      { index: 1, label: 'Hindi', lang: 'hi' },
    ],
    customTracks: [],
  });
  assert.equal(opts.length, 2);
  assert.equal(shouldShowAudioMenu(opts), true);
  assert.equal(opts[0].kind, 'hls');
  assert.equal(opts[1].label, 'Hindi');
});

test('buildAudioLanguageOptions pairs Original with user-added separate audio or dubbed video files', () => {
  const opts = buildAudioLanguageOptions({
    hlsTracks: [],
    customTracks: [
      { id: 't1', label: 'Hindi', lang: 'hi', src: 'https://cdn.example.com/ep1_hi.mp3' },
      { id: 't2', label: 'Japanese', lang: 'ja', src: 'https://cdn.example.com/ep1_ja.mp4' },
    ],
  });
  assert.equal(opts.length, 3);
  assert.equal(opts[0].kind, 'original');
  assert.equal(opts[1].kind, 'file-audio');
  assert.equal(opts[2].kind, 'file-video');
  assert.equal(normalizeLangCode('Hindi'), 'hindi');
});
