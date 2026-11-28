import {
  type DetectedMediaItem,
  type PlatformId,
  normalizePlatformMediaUrl,
} from './platformMedia.ts';
import type { PlatformRichOverride } from './platformResolvers.ts';

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const X_PUBLIC_BEARER =
  'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

const X_SYSTEM_PATHS = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'i',
  'search',
  'settings',
  'compose',
  'intent',
  'hashtag',
  'login',
  'signup',
  'tos',
  'privacy',
  'about',
  'download',
  'jobs',
]);

const PINTEREST_SYSTEM_PATHS = new Set([
  'pin',
  'search',
  'ideas',
  'today',
  'explore',
  'settings',
  'business',
  'resource',
  '_',
  'login',
  'signup',
  'homefeed',
  'following',
  'categories',
]);

export type ChannelTarget =
  | { platform: 'x'; handle: string }
  | { platform: 'youtube'; canonicalUrl: string; subTab: 'videos' | 'shorts' | 'default' }
  | { platform: 'youtube-playlist'; playlistId: string }
  | { platform: 'tiktok'; handle: string }
  | { platform: 'pinterest'; username: string; boardSlug?: string };

export function detectChannelTarget(urlStr: string, platform: PlatformId): ChannelTarget | null {
  try {
    const parsed = new URL(urlStr);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';

    if (platform === 'x') {
      if (pathname.includes('/status/')) return null;
      const m = pathname.match(/^\/([a-zA-Z0-9_]{1,20})(?:\/(media|with_replies|likes|highlights))?$/i);
      if (m && !X_SYSTEM_PATHS.has(m[1].toLowerCase())) {
        return { platform: 'x', handle: m[1] };
      }
      return null;
    }

    if (platform === 'youtube') {
      if (pathname.startsWith('/playlist')) {
        const listId = parsed.searchParams.get('list');
        if (listId) {
          return { platform: 'youtube-playlist', playlistId: listId };
        }
        return null;
      }
      if (
        pathname === '/' ||
        pathname.startsWith('/watch') ||
        pathname.startsWith('/shorts/') ||
        pathname.startsWith('/embed/') ||
        pathname.startsWith('/results') ||
        pathname.startsWith('/feed')
      ) {
        return null;
      }
      const handleMatch = pathname.match(/^\/(@[^/]+)(?:\/(videos|shorts|streams|featured))?$/i);
      if (handleMatch) {
        const sub = (handleMatch[2]?.toLowerCase() as 'videos' | 'shorts' | undefined) || 'default';
        return {
          platform: 'youtube',
          canonicalUrl: `https://www.youtube.com/${handleMatch[1]}`,
          subTab: sub === 'shorts' ? 'shorts' : sub === 'videos' ? 'videos' : 'default',
        };
      }
      const channelMatch = pathname.match(/^\/(channel|c|user)\/([^/]+)(?:\/(videos|shorts|streams|featured))?$/i);
      if (channelMatch) {
        const sub = (channelMatch[3]?.toLowerCase() as 'videos' | 'shorts' | undefined) || 'default';
        return {
          platform: 'youtube',
          canonicalUrl: `https://www.youtube.com/${channelMatch[1]}/${channelMatch[2]}`,
          subTab: sub === 'shorts' ? 'shorts' : sub === 'videos' ? 'videos' : 'default',
        };
      }
      return null;
    }

    if (platform === 'tiktok') {
      if (pathname.includes('/video/') || pathname.includes('/photo/')) return null;
      const m = pathname.match(/^\/@([a-zA-Z0-9_.]{1,40})$/);
      if (m) {
        return { platform: 'tiktok', handle: m[1] };
      }
      return null;
    }

    if (platform === 'pinterest') {
      const parts = pathname.split('/').filter(Boolean);
      if (parts.length === 0) return null;
      if (PINTEREST_SYSTEM_PATHS.has(parts[0].toLowerCase())) return null;
      if (parts.length === 1) {
        return { platform: 'pinterest', username: parts[0] };
      }
      if (parts.length === 2 && !parts[1].startsWith('_')) {
        return { platform: 'pinterest', username: parts[0], boardSlug: parts[1] };
      }
      if (parts.length === 2 && (parts[1] === '_saved' || parts[1] === '_created')) {
        return { platform: 'pinterest', username: parts[0] };
      }
      return null;
    }

    return null;
  } catch {
    return null;
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeServerCookieHeader(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/[\r\n\0]+/g, ' ').trim();
}

function stripSurroundingQuotes(val: string): string {
  const t = val.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

function buildGalleryHtml(params: {
  heading: string;
  subtitle: string;
  items: DetectedMediaItem[];
  pageUrl: string;
}): string {
  const previewSlice = params.items.slice(0, 60);
  const cards = previewSlice.map((item) => {
    const thumb = item.previewUrl || `/api/image-proxy?url=${encodeURIComponent(item.url)}&referer=${encodeURIComponent(params.pageUrl)}`;
    const caption = escapeHtml(item.title.slice(0, 80));
    if (item.type === 'video') {
      return `<figure><video controls playsinline preload="metadata" ${item.previewUrl ? `poster="${escapeHtml(item.previewUrl)}"` : ''} src="/api/video-proxy?url=${encodeURIComponent(item.url)}&referer=${encodeURIComponent(params.pageUrl)}" style="width:100%;max-height:460px;border-radius:12px;"></video><figcaption>${caption}</figcaption></figure>`;
    }
    return `<figure><img src="${escapeHtml(thumb)}" data-original-src="${escapeHtml(item.url)}" alt="${caption}" loading="lazy" /><figcaption>${caption}</figcaption></figure>`;
  });

  const moreNote =
    params.items.length > previewSlice.length
      ? `<p>Đang hiển thị ${previewSlice.length}/${params.items.length} media đầu tiên trên trang. Mở bảng <strong>Media</strong> để xem và tải toàn bộ ${params.items.length} tệp.</p>`
      : '';

  return `<article><p><strong>${escapeHtml(params.heading)}</strong> · ${escapeHtml(params.subtitle)}</p>${moreNote}${cards.join('\n')}</article>`;
}

// ============================================================================
// 1. X (Twitter) Channel Crawler via FxTwitter User Lookup + X Guest GraphQL
// ============================================================================
interface XMediaVariant {
  bitrate?: number;
  content_type?: string;
  url?: string;
}

interface XLegacyMedia {
  media_url_https?: string;
  type?: string;
  video_info?: {
    variants?: XMediaVariant[];
  };
}

interface XTweetResultLike {
  rest_id?: string;
  tweet?: XTweetResultLike;
  quoted_status_result?: { result?: XTweetResultLike };
  legacy?: {
    id_str?: string;
    full_text?: string;
    extended_entities?: { media?: XLegacyMedia[] };
    entities?: { media?: XLegacyMedia[] };
    retweeted_status_result?: { result?: XTweetResultLike };
  };
}

function unwrapXTweet(node: XTweetResultLike | undefined): XTweetResultLike | undefined {
  if (!node) return undefined;
  return node.tweet || node;
}

async function resolveXChannel(
  handle: string,
  finalUrl: string,
  cookie?: string,
  hasUserCookie = false
): Promise<PlatformRichOverride | null> {
  let userId = '';
  let displayName = `@${handle}`;
  let bio = '';
  let followers = 0;

  const cleanCookie = sanitizeServerCookieHeader(cookie);
  const rawCt0 = cleanCookie.match(/(?:^|;\s*)ct0=([^;]+)/i)?.[1] || '';
  const rawAuthToken = cleanCookie.match(/(?:^|;\s*)auth_token=([^;]+)/i)?.[1] || '';
  const ct0 = stripSurroundingQuotes(rawCt0);
  const authToken = stripSurroundingQuotes(rawAuthToken);
  const hasAuthCookie = Boolean(authToken && ct0);

  let guestToken = '';
  const ensureGuestToken = async () => {
    if (guestToken) return guestToken;
    try {
      const gResp = await fetch('https://api.x.com/1.1/guest/activate.json', {
        method: 'POST',
        headers: {
          Authorization: X_PUBLIC_BEARER,
          'User-Agent': DESKTOP_UA,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (gResp.ok) {
        const gJson = (await gResp.json()) as { guest_token?: string };
        guestToken = gJson.guest_token || '';
      }
    } catch {
      // ignore
    }
    return guestToken;
  };

  const buildAuthHeaders = (): Record<string, string> => ({
    Authorization: X_PUBLIC_BEARER,
    Cookie: cleanCookie,
    'x-csrf-token': ct0,
    'x-twitter-auth-type': 'OAuth2Session',
    'x-twitter-active-user': 'yes',
    'User-Agent': DESKTOP_UA,
  });

  const buildGuestHeaders = async (): Promise<Record<string, string> | null> => {
    const gt = await ensureGuestToken();
    if (!gt) return null;
    return {
      Authorization: X_PUBLIC_BEARER,
      'x-guest-token': gt,
      'User-Agent': DESKTOP_UA,
    };
  };

  // Run fxtwitter lookup (fast 2.5s cap) in parallel with guest token activation when needed
  const [fxResult, initialGuestHeaders] = await Promise.all([
    (async () => {
      try {
        const fxResp = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(handle)}`, {
          headers: { 'User-Agent': 'LocalClipBrowser/1.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (fxResp.ok) {
          return (await fxResp.json()) as {
            code?: number;
            user?: {
              id?: string;
              name?: string;
              screen_name?: string;
              description?: string;
              followers?: number;
            };
          };
        }
      } catch {
        // fallback to GraphQL UserByScreenName
      }
      return null;
    })(),
    hasAuthCookie ? Promise.resolve(null) : buildGuestHeaders(),
  ]);

  if (fxResult?.user?.id) {
    userId = fxResult.user.id;
    displayName = fxResult.user.name
      ? `${fxResult.user.name} (@${fxResult.user.screen_name || handle})`
      : `@${handle}`;
    bio = fxResult.user.description || '';
    followers = fxResult.user.followers || 0;
  }

  let activeHeaders: Record<string, string> | null = hasAuthCookie
    ? buildAuthHeaders()
    : initialGuestHeaders;
  let usingAuth = hasAuthCookie;
  let authDiagnosticNote =
    hasUserCookie && !hasAuthCookie
      ? ' · Cookie X thiếu auth_token hoặc ct0 (đang tạm quét ở chế độ khách)'
      : '';

  const lookupUserByScreenName = async (hdrs: Record<string, string>) => {
    const ubVars = JSON.stringify({ screen_name: handle, withSafetyModeUserFields: true });
    const ubFeats = JSON.stringify({
      hidden_profile_subscriptions_enabled: true,
      rweb_tipjar_consumption_enabled: true,
      responsive_web_graphql_exclude_directive_enabled: true,
      verified_phone_label_enabled: false,
      subscriptions_verification_info_is_identity_verified_enabled: true,
      subscriptions_verification_info_verified_since_enabled: true,
      highlights_tweets_tab_ui_enabled: true,
      responsive_web_twitter_article_notes_tab_enabled: true,
      subscriptions_feature_can_gift_premium: true,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      responsive_web_graphql_timeline_navigation_enabled: true,
    });
    const ubResp = await fetch(
      `https://api.x.com/graphql/G3KGOASz96M-Qu0nwmGXNg/UserByScreenName?variables=${encodeURIComponent(
        ubVars
      )}&features=${encodeURIComponent(ubFeats)}`,
      { headers: hdrs, signal: AbortSignal.timeout(6500) }
    );
    if (!ubResp.ok) {
      return { ok: false as const, status: ubResp.status };
    }
    const ubJson = (await ubResp.json()) as {
      data?: {
        user?: {
          result?: {
            rest_id?: string;
            legacy?: {
              name?: string;
              screen_name?: string;
              description?: string;
              followers_count?: number;
            };
          };
        };
      };
    };
    const uRes = ubJson.data?.user?.result;
    if (uRes?.rest_id) {
      userId = uRes.rest_id;
      displayName = uRes.legacy?.name
        ? `${uRes.legacy.name} (@${uRes.legacy.screen_name || handle})`
        : `@${handle}`;
      bio = uRes.legacy?.description || '';
      followers = uRes.legacy?.followers_count || 0;
      return { ok: true as const };
    }
    return { ok: false as const, status: 200 };
  };

  if (!userId && activeHeaders) {
    try {
      const r = await lookupUserByScreenName(activeHeaders);
      if (!r.ok && usingAuth) {
        const guestHdrs = await buildGuestHeaders();
        if (guestHdrs) {
          usingAuth = false;
          activeHeaders = guestHdrs;
          authDiagnosticNote = ` · Cookie X không xác thực được (HTTP ${r.status} — auth_token/ct0 hết hạn hoặc sai), đang tạm quét ở chế độ khách`;
          await lookupUserByScreenName(guestHdrs);
        }
      }
    } catch {
      // ignore
    }
  }

  if (!userId) return null;

  const mediaItems: DetectedMediaItem[] = [];
  const seenUrls = new Set<string>();

  const crawlTweetsWithHeaders = async (
    hdrs: Record<string, string>,
    isAuthPass: boolean
  ): Promise<{ failedStatus: number | null }> => {
    const features = JSON.stringify({
      rweb_tipjar_consumption_enabled: true,
      responsive_web_graphql_exclude_directive_enabled: true,
      verified_phone_label_enabled: false,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      tweet_awards_web_tipping_enabled: false,
      creator_subscriptions_quote_tweet_preview_api_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_rule_enabled: true,
      rweb_video_timestamps_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      responsive_web_enhance_cards_enabled: false,
    });

    const maxPages = isAuthPass ? 8 : 2;
    const startedAt = Date.now();
    let cursor: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      if (Date.now() - startedAt > 14000) break;
      const vars = JSON.stringify({
        userId,
        count: isAuthPass ? 60 : 100,
        ...(cursor ? { cursor } : {}),
        includePromotedContent: false,
        withQuickPromoteEligibilityTweetFields: true,
        withVoice: true,
        withV2Timeline: true,
      });

      const gqlUrl = `https://api.x.com/graphql/V7H0Ap3_Hh2FyS75OCDO3Q/UserTweets?variables=${encodeURIComponent(vars)}&features=${encodeURIComponent(features)}`;
      try {
        const resp = await fetch(gqlUrl, {
          headers: hdrs,
          signal: AbortSignal.timeout(9000),
        });
        if (!resp.ok) {
          return { failedStatus: page === 0 ? resp.status : null };
        }
        const json = (await resp.json()) as {
          errors?: Array<{ message?: string; code?: number }>;
          data?: {
            user?: {
              result?: {
                timeline_v2?: {
                  timeline?: {
                    instructions?: Array<{
                      type?: string;
                      entry?: { entryId?: string; content?: Record<string, unknown> };
                      entries?: Array<{ entryId?: string; content?: Record<string, unknown> }>;
                    }>;
                  };
                };
              };
            };
          };
        };

        const instructions = json.data?.user?.result?.timeline_v2?.timeline?.instructions || [];
        if (page === 0 && instructions.length === 0 && json.errors?.length) {
          return { failedStatus: 403 };
        }

        const entries: Array<{ entryId?: string; content?: Record<string, unknown> }> = [];
        for (const inst of instructions) {
          if (inst.type === 'TimelineAddEntries' && Array.isArray(inst.entries)) {
            entries.push(...inst.entries);
          } else if (inst.type === 'TimelinePinEntry' && inst.entry) {
            entries.push(inst.entry);
          }
        }

        let nextCursor: string | undefined;
        let addedThisPage = 0;

        const collectTweetMedia = (rawNode: XTweetResultLike | undefined) => {
          const tweet = unwrapXTweet(rawNode);
          const legacy = tweet?.legacy;
          if (!legacy) return;

          const targets: XTweetResultLike[] = [tweet];
          const rtTweet = unwrapXTweet(legacy.retweeted_status_result?.result);
          if (rtTweet?.legacy) targets.push(rtTweet);
          const qtTweet = unwrapXTweet(tweet.quoted_status_result?.result);
          if (qtTweet?.legacy) targets.push(qtTweet);

          for (const targetTw of targets) {
            const tLegacy = targetTw.legacy;
            if (!tLegacy) continue;
            const tweetId = tLegacy.id_str || targetTw.rest_id || '';
            const cleanText = (tLegacy.full_text || '')
              .replace(/https?:\/\/t\.co\/\S+/g, '')
              .trim();
            const titleBase = cleanText ? cleanText.slice(0, 64) : `Bài đăng @${handle}`;
            const mediaList = tLegacy.extended_entities?.media || tLegacy.entities?.media || [];

            mediaList.forEach((m, idx) => {
              if (m.type === 'photo' && m.media_url_https) {
                const { normalizedUrl } = normalizePlatformMediaUrl(m.media_url_https);
                if (seenUrls.has(normalizedUrl)) return;
                seenUrls.add(normalizedUrl);
                addedThisPage += 1;

                const thumbUrl = m.media_url_https.includes('?')
                  ? m.media_url_https
                  : `${m.media_url_https}?format=jpg&name=small`;
                mediaItems.push({
                  id: `x_ch_img_${tweetId || mediaItems.length}_${idx + 1}`,
                  platform: 'x',
                  type: 'image',
                  url: normalizedUrl,
                  originalUrl: m.media_url_https,
                  previewUrl: `/api/image-proxy?url=${encodeURIComponent(thumbUrl)}&referer=${encodeURIComponent(finalUrl)}`,
                  title: mediaList.length > 1 ? `${titleBase} (${idx + 1})` : titleBase,
                  format: normalizedUrl.includes('format=png') ? 'png' : 'jpg',
                  note: 'Ảnh gốc ?name=orig từ tài khoản X',
                });
              } else if ((m.type === 'video' || m.type === 'animated_gif') && m.video_info?.variants) {
                const mp4s = m.video_info.variants
                  .filter((v) => v.content_type === 'video/mp4' && v.url)
                  .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
                const best = mp4s[0];
                if (!best?.url || seenUrls.has(best.url)) return;
                seenUrls.add(best.url);
                addedThisPage += 1;

                const poster = m.media_url_https
                  ? `/api/image-proxy?url=${encodeURIComponent(m.media_url_https)}&referer=${encodeURIComponent(finalUrl)}`
                  : '';
                mediaItems.push({
                  id: `x_ch_vid_${tweetId || mediaItems.length}_${idx + 1}`,
                  platform: 'x',
                  type: 'video',
                  url: best.url,
                  originalUrl: best.url,
                  previewUrl: poster,
                  title: `${titleBase} (Video)`,
                  format: 'mp4',
                  note: 'Video MP4 bitrate cao nhất từ tài khoản X',
                });
              }
            });
          }
        };

        for (const entry of entries) {
          const content = entry.content as
            | {
                cursorType?: string;
                value?: string;
                itemContent?: { tweet_results?: { result?: XTweetResultLike } };
                items?: Array<{
                  item?: { itemContent?: { tweet_results?: { result?: XTweetResultLike } } };
                }>;
              }
            | undefined;

          if (content?.cursorType === 'Bottom' && content.value) {
            nextCursor = content.value;
            continue;
          }

          if (content?.itemContent?.tweet_results?.result) {
            collectTweetMedia(content.itemContent.tweet_results.result);
          } else if (Array.isArray(content?.items)) {
            for (const sub of content.items) {
              collectTweetMedia(sub?.item?.itemContent?.tweet_results?.result);
            }
          }
        }

        if (!nextCursor || nextCursor === cursor || addedThisPage === 0) break;
        cursor = nextCursor;
      } catch {
        break;
      }
    }

    return { failedStatus: null };
  };

  if (activeHeaders) {
    const firstPass = await crawlTweetsWithHeaders(activeHeaders, usingAuth);
    if (usingAuth && (firstPass.failedStatus !== null || mediaItems.length === 0)) {
      const guestHdrs = await buildGuestHeaders();
      if (guestHdrs) {
        usingAuth = false;
        authDiagnosticNote = firstPass.failedStatus
          ? ` · Cookie X bị từ chối (HTTP ${firstPass.failedStatus} — auth_token/ct0 hết hạn hoặc không hợp lệ), đang hiển thị chế độ khách`
          : ' · Cookie X không trả về bài mới, đã tự bổ sung từ chế độ khách';
        await crawlTweetsWithHeaders(guestHdrs, false);
      }
    }
  }

  const videoCount = mediaItems.filter((i) => i.type === 'video').length;
  const imageCount = mediaItems.filter((i) => i.type === 'image').length;
  const authStatusText = usingAuth
    ? ' · Đã xác thực bằng Cookie X'
    : authDiagnosticNote ||
      ' · Chế độ khách của X chỉ hiển thị bài ghim + ~100 bài nhiều tim nhất (thêm Cookie X trong Cài đặt để quét đủ video mới nhất)';
  const subtitle = `${followers.toLocaleString('en-US')} người theo dõi · Phát hiện ${videoCount} video & ${imageCount} ảnh${authStatusText}`;

  return {
    title: `Kênh X: ${displayName}`,
    byline: `@${handle}`,
    siteName: 'X (Twitter)',
    excerpt: bio ? `${bio} (${videoCount} video · ${imageCount} ảnh)` : subtitle,
    isProfileOrCollection: true,
    richArticleHtml:
      mediaItems.length > 0
        ? buildGalleryHtml({ heading: displayName, subtitle, items: mediaItems, pageUrl: finalUrl })
        : `<article><p><strong>${escapeHtml(displayName)}</strong></p><p>${escapeHtml(bio)}</p><p>Không trích xuất được bài đăng media công khai từ tài khoản này${authDiagnosticNote || ' ở chế độ khách'}.</p></article>`,
    richMediaItems: mediaItems,
  };
}

// ============================================================================
// 2. YouTube Channel Crawler (ytInitialData lockupViewModel / videoRenderer / RSS)
// ============================================================================
function walkObjectForYouTubeVideos(
  node: unknown,
  out: Array<{ videoId: string; title: string; subtitle?: string }>,
  seen: Set<string>
): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkObjectForYouTubeVideos(item, out, seen);
    return;
  }
  const obj = node as Record<string, unknown>;

  // Modern 2025/2026 lockupViewModel
  if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
    const lvm = obj.lockupViewModel as {
      contentId?: string;
      contentType?: string;
      metadata?: {
        lockupMetadataViewModel?: {
          title?: { content?: string };
        };
      };
    };
    const vid = lvm.contentId;
    if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
      seen.add(vid);
      out.push({
        videoId: vid,
        title: lvm.metadata?.lockupMetadataViewModel?.title?.content || `YouTube Video (${vid})`,
      });
    }
  }

  // Shorts lockupViewModel
  if (obj.shortsLockupViewModel && typeof obj.shortsLockupViewModel === 'object') {
    const svm = obj.shortsLockupViewModel as {
      entityId?: string;
      onTap?: { innertubeCommand?: { reelWatchEndpoint?: { videoId?: string } } };
      overlayMetadata?: { primaryText?: { content?: string } };
    };
    const vid =
      svm.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
      svm.entityId?.replace(/^shorts-shelf-item-/, '');
    if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid) && !seen.has(vid)) {
      seen.add(vid);
      out.push({
        videoId: vid,
        title: svm.overlayMetadata?.primaryText?.content || `YouTube Short (${vid})`,
        subtitle: 'YouTube Shorts',
      });
    }
  }

  // Classic videoRenderer
  if (typeof obj.videoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(obj.videoId) && obj.title) {
    const tObj = obj.title as { runs?: Array<{ text?: string }>; simpleText?: string };
    const titleText = tObj.runs?.[0]?.text || tObj.simpleText;
    if (titleText && !seen.has(obj.videoId)) {
      seen.add(obj.videoId);
      out.push({
        videoId: obj.videoId,
        title: titleText,
      });
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      walkObjectForYouTubeVideos(val, out, seen);
    }
  }
}

async function resolveYouTubeChannel(
  canonicalUrl: string,
  subTab: 'videos' | 'shorts' | 'default'
): Promise<PlatformRichOverride | null> {
  const targetUrl =
    subTab === 'shorts'
      ? `${canonicalUrl}/shorts`
      : `${canonicalUrl}/videos`;

  let html = '';
  try {
    const resp = await fetch(targetUrl, {
      headers: {
        'User-Agent': DESKTOP_UA,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (resp.ok) html = await resp.text();
  } catch {
    return null;
  }

  if (!html) return null;

  let channelTitle = canonicalUrl.split('/').pop() || 'Kênh YouTube';
  const videos: Array<{ videoId: string; title: string; subtitle?: string }> = [];
  const seenVids = new Set<string>();

  const initMatch = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (initMatch?.[1]) {
    try {
      const yj = JSON.parse(initMatch[1]) as {
        metadata?: { channelMetadataRenderer?: { title?: string; description?: string; externalId?: string } };
      };
      if (yj.metadata?.channelMetadataRenderer?.title) {
        channelTitle = yj.metadata.channelMetadataRenderer.title;
      }
      walkObjectForYouTubeVideos(yj, videos, seenVids);
    } catch {
      // ignore parse failure
    }
  }

  // Fallback RSS if grid parse yielded nothing
  if (videos.length === 0) {
    const cidMatch = html.match(/"externalId":"(UC[a-zA-Z0-9_-]{20,})"/);
    if (cidMatch?.[1]) {
      try {
        const rssResp = await fetch(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cidMatch[1])}`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (rssResp.ok) {
          const xml = await rssResp.text();
          const entryRegex = /<entry>[\s\S]*?<yt:videoId>([^<]+)<\/yt:videoId>[\s\S]*?<title>([^<]+)<\/title>[\s\S]*?<\/entry>/g;
          let m: RegExpExecArray | null;
          while ((m = entryRegex.exec(xml)) !== null) {
            const vid = m[1].trim();
            if (!seenVids.has(vid)) {
              seenVids.add(vid);
              videos.push({ videoId: vid, title: m[2].trim() });
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const capped = videos.slice(0, 50);
  const mediaItems: DetectedMediaItem[] = [];

  for (const v of capped) {
    const hqThumb = `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
    const maxThumb = `https://i.ytimg.com/vi/${v.videoId}/maxresdefault.jpg`;
    const thumbProxy = `/api/image-proxy?url=${encodeURIComponent(hqThumb)}`;

    mediaItems.push({
      id: `yt_ch_stream_${v.videoId}`,
      platform: 'youtube',
      type: 'stream',
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      originalUrl: `https://www.youtube.com/watch?v=${v.videoId}`,
      previewUrl: thumbProxy,
      title: v.title,
      format: 'mp4',
      note: v.subtitle ? `${v.subtitle} · Tải MP4 độ phân giải cao nhất` : 'Tải MP4 độ phân giải cao nhất (FFmpeg)',
    });

    mediaItems.push({
      id: `yt_ch_thumb_${v.videoId}`,
      platform: 'youtube',
      type: 'image',
      url: maxThumb,
      originalUrl: hqThumb,
      previewUrl: thumbProxy,
      title: `${v.title} (Ảnh bìa HD)`,
      format: 'jpg',
      note: 'Ảnh bìa maxresdefault.jpg',
    });
  }

  const subtitle = `${capped.length} video phát hiện trên kênh · Hỗ trợ tải tất cả MP4 hoặc ảnh bìa HD`;
  return {
    title: `Kênh YouTube: ${channelTitle}`,
    byline: channelTitle,
    siteName: 'YouTube',
    excerpt: subtitle,
    isProfileOrCollection: true,
    richArticleHtml:
      mediaItems.length > 0
        ? buildGalleryHtml({
            heading: channelTitle,
            subtitle,
            items: mediaItems.filter((i) => i.type === 'image'),
            pageUrl: targetUrl,
          })
        : `<article><p>Không tìm thấy video công khai trên kênh ${escapeHtml(channelTitle)}.</p></article>`,
    richMediaItems: mediaItems,
  };
}

async function resolveYouTubePlaylist(
  playlistId: string,
  finalUrl: string,
  rawHtml: string
): Promise<PlatformRichOverride | null> {
  const targetUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;
  let html = rawHtml;
  if (!html || !html.includes('ytInitialData')) {
    try {
      const resp = await fetch(targetUrl, {
        headers: {
          'User-Agent': DESKTOP_UA,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (resp.ok) html = await resp.text();
    } catch {
      // continue to RSS fallback
    }
  }

  let playlistTitle = `Danh sách phát YouTube (${playlistId})`;
  const videos: Array<{ videoId: string; title: string; subtitle?: string }> = [];
  const seenVids = new Set<string>();

  if (html) {
    const initMatch = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (initMatch?.[1]) {
      try {
        const yj = JSON.parse(initMatch[1]) as {
          contents?: unknown;
          metadata?: { playlistMetadataRenderer?: { title?: string } };
          microformat?: { microformatDataRenderer?: { title?: string } };
        };
        const titleCandidate =
          yj.metadata?.playlistMetadataRenderer?.title ||
          yj.microformat?.microformatDataRenderer?.title;
        if (titleCandidate) playlistTitle = titleCandidate;
        walkObjectForYouTubeVideos(yj.contents || yj, videos, seenVids);
      } catch {
        // ignore parse failure
      }
    }
  }

  // Fallback RSS for playlist if HTML parse returned empty
  if (videos.length === 0) {
    try {
      const rssResp = await fetch(
        `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (rssResp.ok) {
        const xml = await rssResp.text();
        const feedTitle = xml.match(/<feed[^>]*>[\s\S]*?<title>([^<]+)<\/title>/)?.[1]?.trim();
        if (feedTitle) playlistTitle = feedTitle;
        const entryRegex =
          /<entry>[\s\S]*?<yt:videoId>([^<]+)<\/yt:videoId>[\s\S]*?<title>([^<]+)<\/title>[\s\S]*?<\/entry>/g;
        let m: RegExpExecArray | null;
        while ((m = entryRegex.exec(xml)) !== null) {
          const vid = m[1].trim();
          if (!seenVids.has(vid)) {
            seenVids.add(vid);
            videos.push({ videoId: vid, title: m[2].trim() });
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const capped = videos.slice(0, 100);
  const mediaItems: DetectedMediaItem[] = [];

  for (const v of capped) {
    const hqThumb = `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
    const maxThumb = `https://i.ytimg.com/vi/${v.videoId}/maxresdefault.jpg`;
    const thumbProxy = `/api/image-proxy?url=${encodeURIComponent(hqThumb)}`;

    mediaItems.push({
      id: `yt_pl_stream_${v.videoId}`,
      platform: 'youtube',
      type: 'stream',
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      originalUrl: `https://www.youtube.com/watch?v=${v.videoId}`,
      previewUrl: thumbProxy,
      title: v.title,
      format: 'mp4',
      note: 'Tải MP4 độ phân giải cao nhất (FFmpeg)',
    });

    mediaItems.push({
      id: `yt_pl_thumb_${v.videoId}`,
      platform: 'youtube',
      type: 'image',
      url: maxThumb,
      originalUrl: hqThumb,
      previewUrl: thumbProxy,
      title: `${v.title} (Ảnh bìa HD)`,
      format: 'jpg',
      note: 'Ảnh bìa maxresdefault.jpg',
    });
  }

  const subtitle = `${capped.length} video trong playlist · Hỗ trợ tải tất cả MP4 hoặc ảnh bìa HD`;
  return {
    title: `Playlist YouTube: ${playlistTitle}`,
    byline: 'YouTube Playlist',
    siteName: 'YouTube',
    excerpt: subtitle,
    isProfileOrCollection: true,
    richArticleHtml:
      mediaItems.length > 0
        ? buildGalleryHtml({
            heading: playlistTitle,
            subtitle,
            items: mediaItems.filter((i) => i.type === 'image'),
            pageUrl: finalUrl || targetUrl,
          })
        : `<article><p>Không tìm thấy video công khai trong playlist này (playlist có thể ở chế độ riêng tư).</p></article>`,
    richMediaItems: mediaItems,
  };
}

// ============================================================================
// 3. TikTok Profile Crawler (Official Embed Frontity JSON + optional tikwm HD)
// ============================================================================
async function resolveTikTokChannel(handle: string, finalUrl: string): Promise<PlatformRichOverride | null> {
  let embedHtml = '';
  try {
    const resp = await fetch(`https://www.tiktok.com/embed/@${encodeURIComponent(handle)}`, {
      headers: { 'User-Agent': MOBILE_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (resp.ok) embedHtml = await resp.text();
  } catch {
    return null;
  }

  const frontityMatch = embedHtml.match(/<script id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/);
  if (!frontityMatch?.[1]) return null;

  let creatorData: {
    userInfo?: {
      nickname?: string;
      uniqueId?: string;
      signature?: string;
      followerCount?: number;
    };
    videoList?: Array<{
      id?: string;
      desc?: string;
      coverUrl?: string;
      originCoverUrl?: string;
      playAddr?: string;
      authorUniqueId?: string;
    }>;
  } | undefined;

  try {
    const fj = JSON.parse(frontityMatch[1]) as {
      source?: { data?: Record<string, typeof creatorData> };
    };
    const dataMap = fj.source?.data || {};
    const key = Object.keys(dataMap).find((k) => k.includes('@'));
    if (key) creatorData = dataMap[key];
  } catch {
    return null;
  }

  if (!creatorData) return null;

  const nickname = creatorData.userInfo?.nickname || `@${handle}`;
  const uniqueId = creatorData.userInfo?.uniqueId || handle;
  const videoList = creatorData.videoList || [];
  const mediaItems: DetectedMediaItem[] = [];

  for (const v of videoList) {
    if (!v.id) continue;
    const title = v.desc?.trim() || `TikTok @${uniqueId} #${v.id}`;
    const cover = v.originCoverUrl || v.coverUrl || '';
    const coverProxy = cover
      ? `/api/image-proxy?url=${encodeURIComponent(cover)}&referer=${encodeURIComponent(finalUrl)}`
      : '';

    if (v.playAddr) {
      mediaItems.push({
        id: `tt_ch_vid_${v.id}`,
        platform: 'tiktok',
        type: 'video',
        url: v.playAddr,
        originalUrl: `https://www.tiktok.com/@${uniqueId}/video/${v.id}`,
        previewUrl: coverProxy,
        title: title.slice(0, 80),
        format: 'mp4',
        note: `Video TikTok từ @${uniqueId}`,
      });
    }

    if (cover) {
      mediaItems.push({
        id: `tt_ch_img_${v.id}`,
        platform: 'tiktok',
        type: 'image',
        url: cover,
        originalUrl: cover,
        previewUrl: coverProxy,
        title: `${title.slice(0, 60)} (Ảnh bìa)`,
        format: 'jpg',
        note: 'Ảnh bìa video TikTok',
      });
    }
  }

  const subtitle = `${videoList.length} video mới nhất từ @${uniqueId}`;
  return {
    title: `Kênh TikTok: ${nickname} (@${uniqueId})`,
    byline: `@${uniqueId}`,
    siteName: 'TikTok',
    excerpt: creatorData.userInfo?.signature || subtitle,
    isProfileOrCollection: true,
    richArticleHtml:
      mediaItems.length > 0
        ? buildGalleryHtml({
            heading: `${nickname} (@${uniqueId})`,
            subtitle,
            items: mediaItems.filter((i) => i.type === 'video'),
            pageUrl: finalUrl,
          })
        : `<article><p>Không tìm thấy video công khai trên kênh @${escapeHtml(uniqueId)}.</p></article>`,
    richMediaItems: mediaItems,
  };
}

// ============================================================================
// 4. Pinterest Profile / Board Crawler (__PWS_INITIAL_PROPS__ + feed.rss fallback)
// ============================================================================
interface PinterestPinLike {
  id?: string;
  title?: string;
  description?: string;
  grid_title?: string;
  images?: {
    orig?: { url?: string };
    '736x'?: { url?: string };
    '564x'?: { url?: string };
  };
  videos?: {
    video_list?: Record<string, { url?: string; width?: number; height?: number }>;
  };
}

interface PinterestPaginationMeta {
  resourceName: 'UserPinsResource' | 'BoardFeedResource';
  options: Record<string, unknown>;
  nextBookmark?: string;
}

function parsePinterestResourceOptions(resKey: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(resKey);
    if (Array.isArray(parsed)) {
      const opts: Record<string, unknown> = {};
      for (const entry of parsed) {
        if (Array.isArray(entry) && entry.length >= 2 && typeof entry[0] === 'string') {
          opts[entry[0]] = entry[1];
        }
      }
      return opts;
    }
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed resource key
  }
  return {};
}

function extractPinsFromPwsJson(rawHtml: string): {
  profileName?: string;
  totalPinCount?: number;
  pins: PinterestPinLike[];
  paginationMeta?: PinterestPaginationMeta;
} {
  const pwsMatch = rawHtml.match(/<script id="__PWS_INITIAL_PROPS__"[^>]*>([\s\S]*?)<\/script>/);
  if (!pwsMatch?.[1]) return { pins: [] };

  try {
    const pws = JSON.parse(pwsMatch[1]) as {
      initialReduxState?: {
        resources?: Record<
          string,
          Record<
            string,
            {
              data?: unknown;
              nextBookmark?: string;
              bookmarks?: string[];
            }
          >
        >;
      };
    };
    const resources = pws.initialReduxState?.resources || {};
    const pins: PinterestPinLike[] = [];
    let profileName: string | undefined;
    let totalPinCount: number | undefined;
    let paginationMeta: PinterestPaginationMeta | undefined;

    for (const [resName, entries] of Object.entries(resources)) {
      if (!entries || typeof entries !== 'object') continue;
      for (const [resKey, bucket] of Object.entries(entries)) {
        const data = bucket?.data;
        if (!data) continue;
        if (resName === 'UserResource' && typeof data === 'object' && !Array.isArray(data)) {
          const u = data as { full_name?: string; username?: string; pin_count?: number };
          if (u.full_name || u.username) profileName = u.full_name || u.username;
          if (typeof u.pin_count === 'number' && u.pin_count > 0) totalPinCount = u.pin_count;
        }
        if (resName === 'BoardResource' && typeof data === 'object' && !Array.isArray(data)) {
          const b = data as { name?: string; pin_count?: number };
          if (b.name) profileName = b.name;
          if (typeof b.pin_count === 'number' && b.pin_count > 0) totalPinCount = b.pin_count;
        }
        if (
          (resName === 'UserPinsResource' || resName === 'BoardFeedResource' || resName === 'PinResource') &&
          Array.isArray(data)
        ) {
          for (const item of data) {
            if (item && typeof item === 'object') {
              pins.push(item as PinterestPinLike);
            }
          }
          if (
            (resName === 'UserPinsResource' || resName === 'BoardFeedResource') &&
            !paginationMeta
          ) {
            const nextBookmark = bucket.nextBookmark || bucket.bookmarks?.[0];
            if (nextBookmark && nextBookmark !== '-end-') {
              paginationMeta = {
                resourceName: resName,
                options: parsePinterestResourceOptions(resKey),
                nextBookmark,
              };
            }
          }
        }
      }
    }

    return { profileName, totalPinCount, pins, paginationMeta };
  } catch {
    return { pins: [] };
  }
}

async function fetchPinterestPaginatedPins(params: {
  finalUrl: string;
  boardSlug?: string;
  paginationMeta: PinterestPaginationMeta;
  initialCookie?: string;
  existingPinIds: Set<string>;
}): Promise<{ pins: PinterestPinLike[]; rejectedStatus?: number }> {
  const collected: PinterestPinLike[] = [];
  let cookieHeader = sanitizeServerCookieHeader(params.initialCookie);
  let rejectedStatus: number | undefined;

  // Ensure csrftoken exists so /resource/*/get/ does not return 403/400
  if (!/csrftoken=([^;\s]+)/i.test(cookieHeader)) {
    try {
      const seedResp = await fetch(params.finalUrl, {
        headers: {
          'User-Agent': DESKTOP_UA,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        signal: AbortSignal.timeout(4500),
      });
      const setCookies = seedResp.headers.getSetCookie?.() || [];
      const pairs = setCookies.map((c) => c.split(';')[0]?.trim()).filter(Boolean);
      if (pairs.length > 0) {
        cookieHeader = cookieHeader ? `${cookieHeader}; ${pairs.join('; ')}` : pairs.join('; ');
      }
    } catch {
      // proceed without extra seed
    }
  }

  const csrfToken = stripSurroundingQuotes(cookieHeader.match(/csrftoken=([^;\s]+)/i)?.[1] || '');
  const sourcePath = (() => {
    try {
      return new URL(params.finalUrl).pathname || '/';
    } catch {
      return '/';
    }
  })();
  const pwsHandler = params.boardSlug ? 'www/[username]/[slug].js' : 'www/[username].js';

  let bookmark: string | undefined = params.paginationMeta.nextBookmark;
  const startedAt = Date.now();
  const MAX_PAGES = 16;
  const MAX_DURATION_MS = 12000;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    if (!bookmark || bookmark === '-end-') break;
    if (Date.now() - startedAt > MAX_DURATION_MS) break;

    const reqOptions: Record<string, unknown> = {
      ...params.paginationMeta.options,
      bookmarks: [bookmark],
      page_size: 250,
    };
    const dataParam = JSON.stringify({ options: reqOptions, context: {} });
    const apiUrl = `https://www.pinterest.com/resource/${params.paginationMeta.resourceName}/get/?source_url=${encodeURIComponent(
      sourcePath
    )}&data=${encodeURIComponent(dataParam)}`;

    try {
      const resp = await fetch(apiUrl, {
        headers: {
          'User-Agent': DESKTOP_UA,
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
          'X-Pinterest-AppState': 'active',
          'X-Pinterest-Source-Url': sourcePath,
          'X-Pinterest-PWS-Handler': pwsHandler,
          Referer: params.finalUrl,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!resp.ok) {
        if (resp.status === 401 || resp.status === 403) {
          rejectedStatus = resp.status;
        }
        break;
      }
      const json = (await resp.json()) as {
        resource?: { options?: { bookmarks?: string[] } };
        resource_response?: {
          data?: unknown;
          bookmark?: string;
        };
      };

      const rows = Array.isArray(json.resource_response?.data)
        ? (json.resource_response?.data as PinterestPinLike[])
        : [];
      let addedThisPage = 0;
      for (const pin of rows) {
        if (!pin || typeof pin !== 'object') continue;
        const pid = pin.id ? String(pin.id) : '';
        if (pid) {
          if (params.existingPinIds.has(pid)) continue;
          params.existingPinIds.add(pid);
        }
        collected.push(pin);
        addedThisPage += 1;
      }

      const nextBm =
        json.resource_response?.bookmark || json.resource?.options?.bookmarks?.[0];
      if (addedThisPage === 0 || !nextBm || nextBm === '-end-' || nextBm === bookmark) {
        break;
      }
      bookmark = nextBm;
    } catch {
      break;
    }
  }

  return { pins: collected, rejectedStatus };
}

async function resolvePinterestChannel(
  username: string,
  boardSlug: string | undefined,
  finalUrl: string,
  rawHtml: string,
  cookie?: string,
  hasUserCookie = false
): Promise<PlatformRichOverride | null> {
  const cleanCookie = sanitizeServerCookieHeader(cookie);
  const hasPinterestSessionCookie =
    hasUserCookie &&
    (/(?:^|;\s*)_pinterest_sess=[^;\s]+/i.test(cleanCookie) ||
      /(?:^|;\s*)_auth=(?!0(?:;|$))[^;\s]+/i.test(cleanCookie));
  const parsedPws = extractPinsFromPwsJson(rawHtml);
  const { profileName, totalPinCount, paginationMeta } = parsedPws;
  const allPins: PinterestPinLike[] = [...parsedPws.pins];

  const seenPinIds = new Set<string>();
  for (const pin of allPins) {
    if (pin.id) seenPinIds.add(String(pin.id));
  }

  let rejectedStatus: number | undefined;
  if (paginationMeta?.nextBookmark) {
    const paged = await fetchPinterestPaginatedPins({
      finalUrl,
      boardSlug,
      paginationMeta,
      initialCookie: cleanCookie,
      existingPinIds: seenPinIds,
    });
    allPins.push(...paged.pins);
    rejectedStatus = paged.rejectedStatus;
  }

  const mediaItems: DetectedMediaItem[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < allPins.length; i += 1) {
    const pin = allPins[i];
    const title = (pin.grid_title || pin.title || pin.description || `Ghim Pinterest #${i + 1}`).trim().slice(0, 80);

    // Video pins
    const videoEntries = Object.values(pin.videos?.video_list || {})
      .filter((v) => v?.url && v.url.includes('.mp4'))
      .sort((a, b) => (b.width || 0) - (a.width || 0));
    const bestVid = videoEntries[0];

    const rawImg = pin.images?.orig?.url || pin.images?.['736x']?.url || pin.images?.['564x']?.url;
    const imgThumbProxy = rawImg
      ? `/api/image-proxy?url=${encodeURIComponent(rawImg)}&referer=${encodeURIComponent(finalUrl)}`
      : '';

    if (bestVid?.url && !seenUrls.has(bestVid.url)) {
      seenUrls.add(bestVid.url);
      mediaItems.push({
        id: `pin_ch_vid_${pin.id || i + 1}`,
        platform: 'pinterest',
        type: 'video',
        url: bestVid.url,
        originalUrl: bestVid.url,
        previewUrl: imgThumbProxy,
        title: `${title} (Video)`,
        format: 'mp4',
        note: 'Video Pinterest gốc từ bảng/tài khoản',
      });
    }

    if (rawImg) {
      const { normalizedUrl } = normalizePlatformMediaUrl(rawImg);
      if (!seenUrls.has(normalizedUrl)) {
        seenUrls.add(normalizedUrl);
        const fmt = normalizedUrl.match(/\.(png|webp|gif)(?:\?|$)/i)?.[1]?.toLowerCase() || 'jpg';
        mediaItems.push({
          id: `pin_ch_img_${pin.id || i + 1}`,
          platform: 'pinterest',
          type: 'image',
          url: normalizedUrl,
          originalUrl: rawImg,
          previewUrl: imgThumbProxy,
          title,
          format: fmt,
          note: 'Ảnh gốc /originals/ Pinterest',
        });
      }
    }
  }

  // Fallback RSS if __PWS_INITIAL_PROPS__ yielded few or no pins
  if (mediaItems.length === 0) {
    const rssUrl = boardSlug
      ? `https://www.pinterest.com/${encodeURIComponent(username)}/${encodeURIComponent(boardSlug)}.rss`
      : `https://www.pinterest.com/${encodeURIComponent(username)}/feed.rss`;
    try {
      const rssResp = await fetch(rssUrl, {
        headers: { 'User-Agent': DESKTOP_UA },
        signal: AbortSignal.timeout(8000),
      });
      if (rssResp.ok) {
        const rssXml = await rssResp.text();
        const imgs = rssXml.match(/https:\/\/i\.pinimg\.com\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp|gif)/gi) || [];
        imgs.forEach((rawUrl, idx) => {
          const { normalizedUrl } = normalizePlatformMediaUrl(rawUrl);
          if (seenUrls.has(normalizedUrl)) return;
          seenUrls.add(normalizedUrl);
          mediaItems.push({
            id: `pin_rss_img_${idx + 1}`,
            platform: 'pinterest',
            type: 'image',
            url: normalizedUrl,
            originalUrl: rawUrl,
            previewUrl: `/api/image-proxy?url=${encodeURIComponent(rawUrl)}&referer=${encodeURIComponent(finalUrl)}`,
            title: `Ghim Pinterest #${idx + 1}`,
            format: normalizedUrl.match(/\.(png|webp|gif)(?:\?|$)/i)?.[1]?.toLowerCase() || 'jpg',
            note: 'Ảnh gốc /originals/ từ feed Pinterest',
          });
        });
      }
    } catch {
      // ignore
    }
  }

  const label = boardSlug
    ? `${profileName || username} / ${boardSlug}`
    : profileName || `@${username}`;
  const pinCookieNote =
    hasUserCookie && !hasPinterestSessionCookie
      ? ' · Cookie thiếu khóa _pinterest_sess (HttpOnly) nên Pinterest vẫn chạy ở chế độ khách'
      : rejectedStatus
        ? ` · Cookie Pinterest bị từ chối (HTTP ${rejectedStatus} — phiên hết hạn), đang chạy chế độ khách`
        : hasUserCookie && totalPinCount && totalPinCount > 350 && mediaItems.length <= 340
          ? ' · Pinterest vẫn giới hạn ~325 ghim (kiểm tra lại _pinterest_sess còn hạn đăng nhập)'
          : '';
  const isAuthPinterest = hasUserCookie && hasPinterestSessionCookie && !rejectedStatus && !pinCookieNote;
  const subtitle =
    totalPinCount && totalPinCount > mediaItems.length
      ? isAuthPinterest
        ? `Đã tải ${mediaItems.length}/${totalPinCount.toLocaleString('vi-VN')} ghim · Đã xác thực Cookie Pinterest`
        : `Đã tải ${mediaItems.length}/${totalPinCount.toLocaleString('vi-VN')} ghim${
            pinCookieNote ||
            ' · Pinterest giới hạn chế độ khách tối đa ~325 ghim (thêm Cookie Pinterest trong Cài đặt để quét nhiều hơn)'
          }`
      : `Phát hiện ${mediaItems.length} ảnh/video gốc từ Pinterest${pinCookieNote}`;

  return {
    title: `Pinterest: ${label}`,
    byline: `@${username}`,
    siteName: 'Pinterest',
    excerpt: subtitle,
    isProfileOrCollection: true,
    richArticleHtml:
      mediaItems.length > 0
        ? buildGalleryHtml({ heading: label, subtitle, items: mediaItems, pageUrl: finalUrl })
        : `<article><p>Không tìm thấy ghim công khai từ ${escapeHtml(label)}.</p></article>`,
    richMediaItems: mediaItems,
  };
}

export async function resolvePlatformChannelContent(
  finalUrl: string,
  rawHtml: string,
  platform: PlatformId,
  cookie?: string,
  hasUserCookie = false
): Promise<PlatformRichOverride | null> {
  const target = detectChannelTarget(finalUrl, platform);
  if (!target) return null;

  if (target.platform === 'x') {
    return resolveXChannel(target.handle, finalUrl, cookie, hasUserCookie);
  }
  if (target.platform === 'youtube') {
    return resolveYouTubeChannel(target.canonicalUrl, target.subTab);
  }
  if (target.platform === 'youtube-playlist') {
    return resolveYouTubePlaylist(target.playlistId, finalUrl, rawHtml);
  }
  if (target.platform === 'tiktok') {
    return resolveTikTokChannel(target.handle, finalUrl);
  }
  if (target.platform === 'pinterest') {
    return resolvePinterestChannel(
      target.username,
      target.boardSlug,
      finalUrl,
      rawHtml,
      cookie,
      hasUserCookie
    );
  }

  return null;
}
