import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeasonGroups, isLikelySeriesItem } from './seasons';
import type { MediaItem } from '../types';

const baseItem: MediaItem = {
  id: 'm1',
  sourceId: 's1',
  sourceName: 'Source',
  kind: 'video',
  title: 'Example Title',
  thumbnail: '/thumb.jpg',
  mediaUrl: 'https://example.com/series/example-show/',
  pageUrl: 'https://example.com/series/example-show/',
  downloadable: false,
  extractedAt: Date.now(),
};

test('buildSeasonGroups sorts seasons ascending with Specials last and sorts episodes', () => {
  const groups = buildSeasonGroups(
    [
      {
        seasonNumber: 0,
        label: 'Specials',
        episodes: [{ id: 'sp1', title: 'OVA', number: 1, pageUrl: 'https://e.test/sp1' }],
      },
      {
        seasonNumber: 2,
        label: 'Season 2',
        episodes: [
          { id: 's2e2', title: 'Ep 2', number: 2, pageUrl: 'https://e.test/s2e2' },
          { id: 's2e1', title: 'Ep 1', number: 1, pageUrl: 'https://e.test/s2e1' },
        ],
      },
      {
        seasonNumber: 1,
        label: 'Season 1',
        episodes: [{ id: 's1e1', title: 'Ep 1', number: 1, pageUrl: 'https://e.test/s1e1' }],
      },
    ],
    []
  );

  assert.deepEqual(
    groups.map((g) => g.seasonNumber),
    [1, 2, 0]
  );
  assert.deepEqual(
    groups[1].episodes.map((e) => e.number),
    [1, 2]
  );
});

test('buildSeasonGroups falls back to Season 1 for flat episode lists', () => {
  const groups = buildSeasonGroups(undefined, [
    { id: 'e2', title: 'Ep 2', number: 2, pageUrl: 'https://e.test/2' },
    { id: 'e1', title: 'Ep 1', number: 1, pageUrl: 'https://e.test/1' },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, 'Season 1');
  assert.deepEqual(
    groups[0].episodes.map((e) => e.number),
    [1, 2]
  );
});

test('isLikelySeriesItem distinguishes series pages from single videos and episodes', () => {
  assert.equal(isLikelySeriesItem(baseItem), true);
  assert.equal(
    isLikelySeriesItem({
      ...baseItem,
      pageUrl: 'https://example.com/episode/show-ep-1',
      mediaUrl: 'https://example.com/episode/show-ep-1',
    }),
    false
  );
  assert.equal(
    isLikelySeriesItem({
      ...baseItem,
      mediaUrl: 'https://example.com/video/movie.mp4',
      pageUrl: 'https://example.com/series/movie',
    }),
    false
  );
  assert.equal(
    isLikelySeriesItem({
      ...baseItem,
      kind: 'photo',
    }),
    false
  );
  assert.equal(
    isLikelySeriesItem({
      ...baseItem,
      mediaUrl: '/media/sample.mp4',
      isLocalSample: true,
      seasons: [{ seasonNumber: 1, label: 'Season 1', episodes: [{ id: '1', title: 'Ep 1', pageUrl: '/media/sample.mp4' }] }],
    }),
    true
  );
});

import { formatEpisodeBoxLabel, buildForYouItems } from './seasons';

test('formatEpisodeBoxLabel pads single digits to two digits', () => {
  assert.equal(formatEpisodeBoxLabel(1, 0), '01');
  assert.equal(formatEpisodeBoxLabel(9, 8), '09');
  assert.equal(formatEpisodeBoxLabel(12, 11), '12');
  assert.equal(formatEpisodeBoxLabel(undefined, 2), '03');
});

test('buildForYouItems prefers related items, falls back to source videos, and dedupes', () => {
  const sourceVideos: MediaItem[] = [
    baseItem,
    {
      ...baseItem,
      id: 'm2',
      title: 'Second Show',
      pageUrl: 'https://example.com/watch/second',
      mediaUrl: 'https://example.com/watch/second.mp4',
    },
    {
      ...baseItem,
      id: 'm3',
      title: 'Second Show Duplicate',
      pageUrl: 'https://example.com/watch/second',
      mediaUrl: 'https://example.com/watch/second.mp4',
    },
  ];

  // Fallback to source videos excluding current id & dupes
  const fallback = buildForYouItems(['m1'], ['https://example.com/series/example-show/'], [], sourceVideos);
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].id, 'm2');

  // Prefer related videos from the page
  const preferred = buildForYouItems(
    ['m1'],
    ['https://example.com/series/example-show/'],
    [
      { id: 'r1', title: 'Related One', thumbnail: '/r1.jpg', pageUrl: 'https://example.com/watch/r1' },
      { id: 'm1', title: 'Self', thumbnail: '/s.jpg', pageUrl: 'https://example.com/series/example-show/' },
    ],
    sourceVideos
  );
  assert.equal(preferred.length, 1);
  assert.equal(preferred[0].id, 'r1');
});

