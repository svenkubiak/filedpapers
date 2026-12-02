'use strict';

const { safeAxios } = require('./ssrf-guard');

// Watch, shorts and embed responses carry headers that vary by user agent and often
// exceed Node's default 16KB cap, so the HTML fetch fails on some attempts and
// succeeds on others. oEmbed and the thumbnail hosts stay small and stable.
const USER_AGENT = 'Mozilla/5.0 (compatible; LinkPreviewBot/1.0; +http://example.com/bot)';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PATH_MARKERS = new Set(['shorts', 'embed', 'live', 'v', 'e']);
const THUMBNAIL_NAMES = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'];
const DESCRIPTION_LIMIT = 300;

const clean = (text) => (text ? String(text).trim().replace(/\s+/g, ' ') : null);

const decodeEntities = (value) => value
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch (e) {
    return '';
  }
};

const isYouTubeHost = (hostname) => {
  const host = hostname.replace(/^www\./, '').toLowerCase();
  return host === 'youtu.be'
    || host.endsWith('.youtu.be')
    || host === 'youtube.com'
    || host.endsWith('.youtube.com')
    || host === 'youtube-nocookie.com'
    || host.endsWith('.youtube-nocookie.com');
};

const usableText = (text) => {
  const value = clean(text);
  if (!value) return null;
  const lower = value.toLowerCase();
  if (lower === 'youtube' || lower === '- youtube') return null;
  if (
    lower.includes('before you continue')
    || lower.includes('bevor du zu youtube')
    || lower.includes('bevor sie zu youtube')
  ) {
    return null;
  }
  return value;
};

const clip = (text) => {
  if (!text || text.length <= DESCRIPTION_LIMIT) return text;
  return `${text.slice(0, DESCRIPTION_LIMIT - 3)}...`;
};

const languageCode = (language) => {
  const match = /^([A-Za-z]{2,3})/.exec(language || '');
  return match ? match[1].toLowerCase() : 'en';
};

const parseYouTubeVideoId = (url, depth = 0) => {
  if (depth > 1) return null;

  try {
    const parsed = new URL(url);
    if (!isYouTubeHost(parsed.hostname)) return null;

    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return VIDEO_ID.test(id || '') ? id : null;
    }

    const fromQuery = parsed.searchParams.get('v');
    if (VIDEO_ID.test(fromQuery || '')) return fromQuery;

    const parts = parsed.pathname.split('/').filter(Boolean);
    for (let i = 0; i < parts.length - 1; i++) {
      if (PATH_MARKERS.has(parts[i].toLowerCase()) && VIDEO_ID.test(parts[i + 1])) {
        return parts[i + 1];
      }
    }

    const embedded = parsed.searchParams.get('u');
    if (!embedded) return null;

    const nested = embedded.startsWith('http://') || embedded.startsWith('https://')
      ? embedded
      : new URL(embedded, 'https://www.youtube.com').href;
    return parseYouTubeVideoId(nested, depth + 1);
  } catch (e) {
    return null;
  }
};

const youtubeDomain = (url) => {
  const host = hostOf(url);
  if (!isYouTubeHost(host)) return null;
  return 'youtube.com';
};

const youtubeThumbnailUrls = (id) => {
  if (!VIDEO_ID.test(id || '')) return [];
  return THUMBNAIL_NAMES.map((name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`);
};

const readMetaContent = (html, key) => {
  if (!html) return null;
  const wanted = key.toLowerCase();
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const name = tag.match(/(?:property|name)=["']([^"']+)["']/i);
    if (!name || name[1].toLowerCase() !== wanted) continue;
    const content = tag.match(/\bcontent=["']([^"']*)["']/i);
    if (content) return decodeEntities(content[1]);
  }

  return null;
};

const readJsonString = (html, key) => {
  if (!html) return null;
  const token = `"${key}":"`;
  const start = html.indexOf(token);
  if (start < 0) return null;

  let raw = '"';
  for (let i = start + token.length; i < html.length; i++) {
    const ch = html[i];
    raw += ch;
    if (ch === '\\') {
      raw += html[i + 1] || '';
      i++;
      continue;
    }
    if (ch === '"') break;
  }

  try {
    const value = JSON.parse(raw);
    return typeof value === 'string' ? value : null;
  } catch (e) {
    return null;
  }
};

const fetchOembed = async (id) => {
  const target = `https://www.youtube.com/watch?v=${id}`;
  const response = await safeAxios.get('https://www.youtube.com/oembed', {
    params: { format: 'json', url: target },
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json'
    },
    timeout: 15000
  });

  const data = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
  return {
    title: usableText(data?.title),
    author: usableText(data?.author_name),
    thumbnail: typeof data?.thumbnail_url === 'string' ? data.thumbnail_url : null
  };
};

const fetchWatchDetails = async (id, language) => {
  const response = await safeAxios.get('https://www.youtube.com/watch', {
    params: { v: id, hl: languageCode(language) },
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': `${languageCode(language)},en;q=0.8`
    },
    timeout: 15000,
    maxRedirects: 5
  });

  const finalUrl = response.request?.res?.responseUrl || response.request?.responseURL || '';
  if (String(finalUrl).includes('consent.youtube.com')) return null;

  const html = typeof response.data === 'string' ? response.data : '';
  return {
    title: usableText(readMetaContent(html, 'og:title')),
    description: clip(usableText(readJsonString(html, 'shortDescription'))
      || usableText(readMetaContent(html, 'og:description')))
  };
};

const pickImage = async (id, fallbackUrl, pageUrl, validateImageUrl) => {
  const candidates = [...new Set([...youtubeThumbnailUrls(id), fallbackUrl].filter(Boolean))];
  if (!validateImageUrl) return candidates[0] || null;

  for (const candidate of candidates) {
    const image = await validateImageUrl(candidate, pageUrl);
    if (image) return image;
  }

  return null;
};

const fetchYouTubeMetadata = async (url, validateImageUrl, language) => {
  const id = parseYouTubeVideoId(url);
  if (!id) return null;

  const [oembedResult, watchResult] = await Promise.all([
    fetchOembed(id).catch((error) => {
      console.log(`YouTube oEmbed failed for ${url}: ${error.message}`);
      return null;
    }),
    fetchWatchDetails(id, language).catch((error) => {
      console.log(`YouTube watch fetch failed for ${url}: ${error.message}`);
      return null;
    })
  ]);

  const title = oembedResult?.title || watchResult?.title || null;
  if (!title) return null;

  const description = watchResult?.description || oembedResult?.author || null;
  const image = await pickImage(id, oembedResult?.thumbnail, url, validateImageUrl);

  return {
    title,
    description,
    image,
    domain: youtubeDomain(url)
  };
};

module.exports = {
  parseYouTubeVideoId,
  youtubeDomain,
  youtubeThumbnailUrls,
  readMetaContent,
  readJsonString,
  usableText,
  fetchYouTubeMetadata
};
