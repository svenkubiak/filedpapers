'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');

const {
  isGoogleMapsUrl,
  isGoogleMapsShortUrl,
  extractGoogleMapsCoordinates,
  extractGoogleMapsPlaceNameFromUrl,
  extractGoogleMapsSearchQuery,
  googleMapsSearchUrl,
  getGoogleMapsImageScore,
  shouldReplaceGoogleMapsImage,
  hasSettledGoogleMapsImage
} = require('../google-maps');

const BERLIN = 'https://www.google.com/maps/place/Brandenburger+Tor/@52.5162746,13.3777041,17z';
const BERLIN_DATA = 'https://www.google.com/maps/place/Brandenburger+Tor/@52.5162746,13.377704,17z/data=!4m6!3m5!1s0x47a851c655f20989:0x26bbfb4e84674caa!8m2!3d52.5162746!4d13.377704';
const PLACE_ONLY = 'https://www.google.com/maps/place/Brandenburger+Tor';
const berlinMap = (center) => `https://maps.google.com/maps/api/staticmap?center=${center}&zoom=17&size=900x900`;
const GOOD = berlinMap('52.5162746,13.3777041');
const HERNE = berlinMap('51.5473408,7.2187904');
const OCEAN = berlinMap('0.0,0.0');
const PHOTO = 'https://lh3.googleusercontent.com/gps-cs-s/example-place';

describe('google maps urls', () => {
  test('recognizes maps pages and short links', () => {
    assert.strictEqual(isGoogleMapsUrl(BERLIN), true);
    assert.strictEqual(isGoogleMapsUrl('https://maps.google.de/maps?q=Louvre'), true);
    assert.strictEqual(isGoogleMapsUrl('https://maps.google.com/?q=Louvre+Paris'), true);
    assert.strictEqual(isGoogleMapsUrl('https://www.google.com/maps?cid=10222258334272907959'), true);
    assert.strictEqual(isGoogleMapsUrl('https://maps.app.goo.gl/abc'), false);
    assert.strictEqual(isGoogleMapsShortUrl('https://maps.app.goo.gl/abc'), true);
    assert.strictEqual(isGoogleMapsShortUrl('https://goo.gl/maps/abc'), true);
    assert.strictEqual(isGoogleMapsShortUrl('https://goo.gl/abc'), false);
    assert.strictEqual(isGoogleMapsUrl('https://example.com/maps/place/X'), false);
  });

  test('reads coordinates from the viewport and the place pin', () => {
    assert.deepStrictEqual(extractGoogleMapsCoordinates(BERLIN), [{ lat: 52.5162746, lng: 13.3777041 }]);
    const fromData = extractGoogleMapsCoordinates(BERLIN_DATA);
    assert.strictEqual(fromData.length, 2);
    assert.deepStrictEqual(fromData[1], { lat: 52.5162746, lng: 13.377704 });
    assert.deepStrictEqual(
      extractGoogleMapsCoordinates('https://www.google.com/maps?q=48.85837,2.294481'),
      [{ lat: 48.85837, lng: 2.294481 }]
    );
    assert.deepStrictEqual(extractGoogleMapsCoordinates(PLACE_ONLY), []);
  });

  test('builds a search from the place name', () => {
    assert.strictEqual(extractGoogleMapsPlaceNameFromUrl(PLACE_ONLY), 'Brandenburger Tor');
    assert.strictEqual(extractGoogleMapsSearchQuery(PLACE_ONLY), 'Brandenburger Tor');
    assert.strictEqual(
      extractGoogleMapsSearchQuery('https://www.google.com/maps/search/Eiffelturm'),
      'Eiffelturm'
    );
    assert.strictEqual(
      extractGoogleMapsSearchQuery('https://www.google.com/maps/search/?api=1&query=Reichstag+Berlin'),
      'Reichstag Berlin'
    );
    assert.strictEqual(
      extractGoogleMapsSearchQuery('https://maps.google.com/?q=52.52,13.40'),
      null
    );
    assert.strictEqual(
      googleMapsSearchUrl('Brandenburger Tor'),
      'https://www.google.com/maps/search/?api=1&query=Brandenburger%20Tor'
    );
  });
});

describe('google maps preview images', () => {
  test('keeps a static map only when it shows the place', () => {
    assert.strictEqual(getGoogleMapsImageScore(GOOD, BERLIN), 40);
    assert.strictEqual(getGoogleMapsImageScore(HERNE, BERLIN), 0);
    assert.strictEqual(getGoogleMapsImageScore(OCEAN, BERLIN), 0);
    assert.strictEqual(getGoogleMapsImageScore(OCEAN, PLACE_ONLY), 0);
    assert.strictEqual(getGoogleMapsImageScore(GOOD, PLACE_ONLY), 10);
    assert.strictEqual(getGoogleMapsImageScore(PHOTO, BERLIN), 100);
    assert.strictEqual(
      getGoogleMapsImageScore('https://lh3.googleusercontent.com/grass-cs/abc=w900-h900-p-k-no', BERLIN),
      100
    );
    assert.strictEqual(
      getGoogleMapsImageScore('https://lh3.googleusercontent.com/ogw/default-user', BERLIN),
      0
    );
    assert.strictEqual(getGoogleMapsImageScore('https://www.google.com/maps/about/images/icons/maps_512dp.png', BERLIN), 0);
    assert.strictEqual(getGoogleMapsImageScore(null, BERLIN), -1);
  });

  test('accepts a route overview that sits between the endpoints', () => {
    const route = 'https://www.google.com/maps/dir/Berlin/Hamburg/@52.52,13.405,7z/data=!3d52.5200066!4d13.404954!3d53.5488282!4d9.9871703';
    const overview = berlinMap('53.01550326,9.07777291');
    assert.strictEqual(getGoogleMapsImageScore(overview, route), 40);
    assert.strictEqual(getGoogleMapsImageScore(HERNE, route), 0);
  });

  test('decodes an html center before comparing it', () => {
    const encoded = 'https://maps.google.com/maps/api/staticmap?center=52.5162746%2C13.3777041&amp;zoom=17&amp;size=900x900';
    assert.strictEqual(getGoogleMapsImageScore(encoded, BERLIN), 40);
  });

  test('replaces an empty or mismatched map and then stops', () => {
    assert.strictEqual(shouldReplaceGoogleMapsImage(null, GOOD, BERLIN), true);
    assert.strictEqual(shouldReplaceGoogleMapsImage(null, OCEAN, PLACE_ONLY), false);
    assert.strictEqual(shouldReplaceGoogleMapsImage(null, HERNE, BERLIN), false);
    assert.strictEqual(shouldReplaceGoogleMapsImage(GOOD, HERNE, BERLIN), false);
    assert.strictEqual(shouldReplaceGoogleMapsImage(GOOD, PHOTO, BERLIN), true);
    assert.strictEqual(hasSettledGoogleMapsImage(GOOD, BERLIN), true);
    assert.strictEqual(hasSettledGoogleMapsImage(HERNE, BERLIN), false);
    assert.strictEqual(hasSettledGoogleMapsImage(OCEAN, PLACE_ONLY), false);
    assert.strictEqual(hasSettledGoogleMapsImage(GOOD, PLACE_ONLY), true);
  });
});
