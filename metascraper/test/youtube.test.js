'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');

const {
  parseYouTubeVideoId,
  youtubeDomain,
  youtubeThumbnailUrls,
  readMetaContent,
  readJsonString,
  usableText
} = require('../youtube');

const ID = 'jE0Q8zIrXwU';

describe('youtube video ids', () => {
  test('reads a watch url', () => {
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube.com/watch?v=${ID}`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube.com/watch?v=${ID}&t=42s&list=PL123`), ID);
  });

  test('reads short hosts and mobile paths', () => {
    assert.strictEqual(parseYouTubeVideoId(`https://youtu.be/${ID}?t=12`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://m.youtube.com/watch?v=${ID}`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://music.youtube.com/watch?v=${ID}`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube.com/shorts/${ID}?feature=share`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube.com/embed/${ID}`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube.com/live/${ID}`), ID);
    assert.strictEqual(parseYouTubeVideoId(`https://www.youtube-nocookie.com/embed/${ID}`), ID);
  });

  test('reads an attribution link', () => {
    const url = `https://www.youtube.com/attribution_link?a=abc&u=${encodeURIComponent(`/watch?v=${ID}&feature=share`)}`;
    assert.strictEqual(parseYouTubeVideoId(url), ID);
  });

  test('ignores pages that are not a video', () => {
    assert.strictEqual(parseYouTubeVideoId('https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'), null);
    assert.strictEqual(parseYouTubeVideoId('https://www.youtube.com/@DailyDoseOfInternet'), null);
    assert.strictEqual(parseYouTubeVideoId('https://www.youtube.com/watch?v=short'), null);
    assert.strictEqual(parseYouTubeVideoId(`https://example.com/watch?v=${ID}`), null);
    assert.strictEqual(parseYouTubeVideoId('not a url'), null);
  });
});

describe('youtube preview fields', () => {
  test('normalizes the domain to the public site', () => {
    assert.strictEqual(youtubeDomain(`https://www.youtube.com/watch?v=${ID}`), 'youtube.com');
    assert.strictEqual(youtubeDomain(`https://m.youtube.com/shorts/${ID}`), 'youtube.com');
    assert.strictEqual(youtubeDomain(`https://youtu.be/${ID}`), 'youtube.com');
    assert.strictEqual(youtubeDomain(`https://www.youtube-nocookie.com/embed/${ID}`), 'youtube.com');
    assert.strictEqual(youtubeDomain('https://example.com/watch?v=jE0Q8zIrXwU'), null);
  });

  test('asks for the largest thumbnail first', () => {
    assert.deepStrictEqual(youtubeThumbnailUrls(ID), [
      `https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${ID}/sddefault.jpg`,
      `https://i.ytimg.com/vi/${ID}/hqdefault.jpg`,
      `https://i.ytimg.com/vi/${ID}/mqdefault.jpg`
    ]);
    assert.deepStrictEqual(youtubeThumbnailUrls('nope'), []);
  });

  test('reads open graph tags and json strings', () => {
    const html = '<meta property="og:title" content="The Silence Was So Loud">'
      + '<meta property="og:description" content="A &amp; B &#39;quote&#39;">';
    assert.strictEqual(readMetaContent(html, 'og:title'), 'The Silence Was So Loud');
    assert.strictEqual(readMetaContent(html, 'og:description'), "A & B 'quote'");
    assert.strictEqual(
      readJsonString('{"shortDescription":"line\\nnext \\"bit\\"","x":1}', 'shortDescription'),
      'line\nnext "bit"'
    );
  });

  test('drops consent and placeholder titles', () => {
    assert.strictEqual(usableText('Before you continue to YouTube'), null);
    assert.strictEqual(usableText('Bevor du zu YouTube weitergehst'), null);
    assert.strictEqual(usableText('YouTube'), null);
    assert.strictEqual(usableText('  The Silence Was So Loud  '), 'The Silence Was So Loud');
  });
});
