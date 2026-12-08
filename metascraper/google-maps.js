'use strict';

// Google's link preview for Maps is a static map. Two of those previews are
// useless: center=0,0 is an empty ocean tile, and a normal browser gets a map
// centered on the IP of the request instead of the place. A static map stays
// when its center is near coordinates in the page URL. Without coordinates it
// stays only when the center is a real place, so the caller can still replace
// an ocean tile with a search preview.

const COORD_MATCH_KM = 50;
const NULL_ISLAND_DEGREES = 1;
const PLACE_PHOTO_SCORE = 100;
const MATCHED_STATIC_MAP_SCORE = 40;
const UNVERIFIED_STATIC_MAP_SCORE = 10;

const cleanText = (text) => (text ? String(text).trim().replace(/\s+/g, ' ') : null);

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch (e) {
    return '';
  }
};

const isGoogleMapsUrl = (url) => {
  try {
    const urlObj = new URL(url);
    const host = urlObj.hostname.replace(/^www\./, '').toLowerCase();
    if (host.startsWith('maps.google.')) return true;
    return host.includes('google.') && urlObj.pathname.includes('/maps');
  } catch (e) {
    return false;
  }
};

const isGoogleMapsShortUrl = (url) => {
  try {
    const parsed = new URL(url);
    const host = hostOf(url);
    if (host === 'maps.app.goo.gl') return true;
    return host === 'goo.gl' && parsed.pathname.toLowerCase().includes('/maps');
  } catch (e) {
    return false;
  }
};

const parseCoordinatePair = (latText, lngText) => {
  if (latText == null || lngText == null) return null;
  const lat = Number(String(latText).trim());
  const lng = Number(String(lngText).trim());
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
};

const isNullIsland = (point) => {
  return Math.abs(point.lat) < NULL_ISLAND_DEGREES && Math.abs(point.lng) < NULL_ISLAND_DEGREES;
};

const distanceKm = (a, b) => {
  const toRad = (degrees) => degrees * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

const addCoordinate = (points, latText, lngText) => {
  const point = parseCoordinatePair(latText, lngText);
  if (!point || isNullIsland(point)) return;
  points.push(point);
};

const extractGoogleMapsCoordinates = (url) => {
  if (!url) return [];

  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch (e) {
    decoded = url;
  }

  const points = [];
  for (const match of decoded.matchAll(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) {
    addCoordinate(points, match[1], match[2]);
  }
  for (const match of decoded.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g)) {
    addCoordinate(points, match[1], match[2]);
  }

  try {
    const parsed = new URL(url);
    for (const key of ['ll', 'sll', 'center', 'q', 'query']) {
      const value = parsed.searchParams.get(key);
      if (!value) continue;
      const [lat, lng] = value.split(',');
      addCoordinate(points, lat, lng);
    }
  } catch (e) {
  }

  return points;
};

const centerWithinPoints = (center, points) => {
  if (points.some((point) => distanceKm(center, point) <= COORD_MATCH_KM)) return true;
  if (points.length < 2) return false;

  // A route preview is centered between the endpoints, sometimes just outside
  // the straight line because the map frame includes the whole path.
  const lats = points.map((point) => point.lat);
  const lngs = points.map((point) => point.lng);
  const midLat = lats.reduce((sum, lat) => sum + lat, 0) / lats.length;
  const frameKm = COORD_MATCH_KM * 2;
  const latPad = frameKm / 111;
  const lngPad = frameKm / (111 * Math.max(0.2, Math.cos(midLat * Math.PI / 180)));
  return center.lat >= Math.min(...lats) - latPad
    && center.lat <= Math.max(...lats) + latPad
    && center.lng >= Math.min(...lngs) - lngPad
    && center.lng <= Math.max(...lngs) + lngPad;
};

const staticMapCenter = (imageUrl) => {
  if (!imageUrl) return null;
  try {
    const parsed = new URL(String(imageUrl).replace(/&amp;/g, '&'));
    const center = parsed.searchParams.get('center');
    if (!center) return null;
    const [lat, lng] = center.split(',');
    return parseCoordinatePair(lat, lng);
  } catch (e) {
    return null;
  }
};

const isGenericGoogleMapsImage = (imageUrl) => {
  return Boolean(imageUrl) && (
    imageUrl.includes('maps/about/images/icons/maps_')
    || imageUrl.includes('googleusercontent.com/ogw/')
  );
};

const isGoogleMapsStaticMapImage = (imageUrl) => {
  return Boolean(imageUrl) && imageUrl.includes('/maps/api/staticmap');
};

const staticMapMatchesPage = (imageUrl, pageUrl) => {
  const center = staticMapCenter(imageUrl);
  const points = extractGoogleMapsCoordinates(pageUrl);
  if (!center || isNullIsland(center) || points.length === 0) return false;
  return centerWithinPoints(center, points);
};

const getGoogleMapsImageScore = (imageUrl, pageUrl) => {
  if (!imageUrl) return -1;
  if (isGenericGoogleMapsImage(imageUrl)) return 0;
  // Place photos use several path prefixes (gps-cs-s, grass-cs, p/, ...).
  // Profile avatars live under /ogw/ and are not a preview of the place.
  if (/googleusercontent\.com\/(?!ogw\/)/.test(imageUrl)) return PLACE_PHOTO_SCORE;
  if (!isGoogleMapsStaticMapImage(imageUrl)) return 20;

  const center = staticMapCenter(imageUrl);
  if (!center || isNullIsland(center)) return 0;
  if (extractGoogleMapsCoordinates(pageUrl).length === 0) return UNVERIFIED_STATIC_MAP_SCORE;
  return staticMapMatchesPage(imageUrl, pageUrl) ? MATCHED_STATIC_MAP_SCORE : 0;
};

const shouldReplaceGoogleMapsImage = (currentImage, nextImage, pageUrl) => {
  if (!nextImage || isGenericGoogleMapsImage(nextImage)) return false;
  const nextScore = getGoogleMapsImageScore(nextImage, pageUrl);
  if (nextScore < UNVERIFIED_STATIC_MAP_SCORE) return false;
  return nextScore > getGoogleMapsImageScore(currentImage, pageUrl);
};

const hasSettledGoogleMapsImage = (imageUrl, pageUrl) => {
  return getGoogleMapsImageScore(imageUrl, pageUrl) >= UNVERIFIED_STATIC_MAP_SCORE;
};

const extractGoogleMapsPlaceNameFromUrl = (url) => {
  try {
    const match = decodeURIComponent(url).match(/\/maps\/place\/([^/@?]+)/);
    if (match) {
      return cleanText(match[1].replace(/\+/g, ' '));
    }
  } catch (e) {
  }
  return null;
};

const coordinateQuery = (value) => {
  if (!value) return null;
  const [lat, lng] = value.split(',');
  return parseCoordinatePair(lat, lng);
};

const extractGoogleMapsSearchQuery = (url) => {
  try {
    const parsed = new URL(url);
    for (const key of ['query', 'q']) {
      const raw = parsed.searchParams.get(key);
      if (!raw || coordinateQuery(raw)) continue;
      const text = cleanText(raw.replace(/\+/g, ' '));
      if (text && text.length >= 2) return text;
    }
  } catch (e) {
  }

  const placeName = extractGoogleMapsPlaceNameFromUrl(url);
  if (placeName) return placeName;

  try {
    const match = decodeURIComponent(url).match(/\/maps\/search\/([^/@?]+)/);
    if (match) {
      const text = cleanText(match[1].replace(/\+/g, ' '));
      if (text && text.length >= 2) return text;
    }
  } catch (e) {
  }

  return null;
};

const googleMapsSearchUrl = (query) => {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
};

module.exports = {
  isGoogleMapsUrl,
  isGoogleMapsShortUrl,
  extractGoogleMapsCoordinates,
  extractGoogleMapsPlaceNameFromUrl,
  extractGoogleMapsSearchQuery,
  googleMapsSearchUrl,
  staticMapCenter,
  getGoogleMapsImageScore,
  shouldReplaceGoogleMapsImage,
  isGenericGoogleMapsImage,
  hasSettledGoogleMapsImage,
  UNVERIFIED_STATIC_MAP_SCORE,
  MATCHED_STATIC_MAP_SCORE
};
