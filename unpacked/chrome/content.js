(() => {
  'use strict';

  const NOTIFICATION_SELECTOR =
    'ytd-notification-renderer,ytd-comment-notification-renderer';
  const BELL_SELECTOR = 'ytd-notification-topbar-button-renderer';
  const BTN_CLASS = 'yt-nwl-btn';
  const ROW_CLASS = 'yt-nwl-row';
  const MENU_CLASS = 'yt-nwl-menu';
  const MENU_WRAP_CLASS = 'yt-nwl-menu-wrap';
  const PL_BAR_CLASS = 'yt-nwl-pl-bar';
  const PL_BAR_PAGE_CLASS = 'yt-nwl-pl-bar-page';
  const PL_ACTIONS_CLASS = 'yt-nwl-pl-actions';
  const PL_BTN_CLASS = 'yt-nwl-pl-btn';
  const LABEL_ADD = 'Add to Watch later';
  const LABEL_REMOVE = 'Remove from Watch later';
  const LABEL_CLEAR_WATCHED = 'Clear watched';
  const LABEL_CLEAR_ALL = 'Clear all';
  const WATCHED_THRESHOLD = 90;
  const BATCH_SIZE = 50;
  const MAX_BROWSE_PAGES = 50;
  const CONFIRM_TIMEOUT_MS = 4000;
  const FEEDBACK_TIMEOUT_MS = 2500;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CLOCK_PATH =
    'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18.5c-4.69 0-8.5-3.81-8.5-8.5S7.31 3.5 12 3.5s8.5 3.81 8.5 8.5-3.81 8.5-8.5 8.5zm.75-13.25h-1.5v5.36l4.46 2.68.77-1.28-3.73-2.21V7.25z';
  const CHECK_PATH = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';
  const WATCHED_CLEAR_PATH =
    'M18 7l-1.41-1.41-6.34 6.34 1.41 1.41L18 7zm4.24-1.41L11.66 16.17 7.48 12l-1.41 1.41L11.66 19l12-12-1.42-1.41zM.41 13.41 6 19l1.41-1.41L1.83 12 .41 13.41z';
  const TRASH_PATH =
    'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z';

  /**
   * Validates an 11-character YouTube video ID without RegExp allocations.
   * @param {unknown} id
   * @returns {boolean}
   */
  function isValidVideoId(id) {
    if (typeof id !== 'string' || id.length !== 11) return false;
    for (let i = 0; i < 11; i++) {
      const c = id.charCodeAt(i);
      const valid =
        (c >= 48 && c <= 57) || // 0-9
        (c >= 65 && c <= 90) || // A-Z
        (c >= 97 && c <= 122) || // a-z
        c === 45 || // -
        c === 95; // _
      if (!valid) return false;
    }
    return true;
  }

  /**
   * Validates a YouTube playlist ID character set without RegExp allocations.
   * @param {unknown} id
   * @returns {boolean}
   */
  function isValidPlaylistId(id) {
    if (typeof id !== 'string' || id.length < 2 || id.length > 100) return false;
    for (let i = 0; i < id.length; i++) {
      const c = id.charCodeAt(i);
      const valid =
        (c >= 48 && c <= 57) ||
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        c === 45 ||
        c === 95;
      if (!valid) return false;
    }
    return true;
  }

  /**
   * Fast filter excluding system/auto-generated playlists that cannot be edited
   * via edit_playlist (Mixes, Liked Videos, Albums, Channel Uploads, Queues).
   * Actual ownership of user playlists is still verified via DOM/data editability.
   * @param {string | null | undefined} id
   * @returns {boolean}
   */
  function isEligiblePlaylistId(id) {
    if (!isValidPlaylistId(id)) return false;
    if (id === 'WL') return true;
    if (id === 'LL' || id === 'LM') return false;
    const p2 = id.slice(0, 2);
    if (p2 === 'RD' || p2 === 'OL' || p2 === 'UU' || p2 === 'PU' || p2 === 'UL') {
      return false;
    }
    if (id.startsWith('TLPQ')) return false;
    return true;
  }

  /**
   * Extracts the `list=` playlist ID from a URL or query string using pure
   * indexOf scanning (zero URL/RegExp allocations).
   * @param {string | null | undefined} href
   * @returns {string | null}
   */
  function extractPlaylistIdFromUrl(href) {
    if (!href || typeof href !== 'string') return null;
    let idx = href.indexOf('?list=');
    if (idx === -1) idx = href.indexOf('&list=');
    if (idx === -1) return null;
    const start = idx + 6;
    let end = start;
    const len = href.length;
    while (end < len) {
      const c = href.charCodeAt(end);
      if (c === 38 || c === 35) break; // '&' or '#'
      end++;
    }
    const candidate = href.slice(start, end);
    return isValidPlaylistId(candidate) ? candidate : null;
  }

  /**
   * Extracts a YouTube video ID from a relative or absolute href using pure
   * indexOf scanning (zero URL/RegExp allocations).
   * Supports /watch?v=, /shorts/, and /live/ URLs.
   * @param {string | null | undefined} href
   * @returns {string | null}
   */
  function extractVideoIdFromHref(href) {
    if (!href || typeof href !== 'string') return null;

    // /watch?v=VIDEO_ID or /watch?...&v=VIDEO_ID
    let idx = href.indexOf('?v=');
    if (idx === -1) idx = href.indexOf('&v=');
    if (idx !== -1) {
      const start = idx + 3;
      const candidate = href.slice(start, start + 11);
      if (isValidVideoId(candidate)) {
        const next = href.charCodeAt(start + 11);
        // End of string (NaN), '&' (38), or '#' (35)
        if (next !== next || next === 38 || next === 35) return candidate;
      }
    }

    // /shorts/VIDEO_ID
    idx = href.indexOf('/shorts/');
    if (idx !== -1) {
      const start = idx + 8;
      const candidate = href.slice(start, start + 11);
      if (isValidVideoId(candidate)) {
        const next = href.charCodeAt(start + 11);
        // End of string (NaN), '?' (63), '/' (47), or '#' (35)
        if (next !== next || next === 63 || next === 47 || next === 35) {
          return candidate;
        }
      }
    }

    // /live/VIDEO_ID
    idx = href.indexOf('/live/');
    if (idx !== -1) {
      const start = idx + 6;
      const candidate = href.slice(start, start + 11);
      if (isValidVideoId(candidate)) {
        const next = href.charCodeAt(start + 11);
        if (next !== next || next === 63 || next === 47 || next === 35) {
          return candidate;
        }
      }
    }

    return null;
  }

  /**
   * Extracts the live video ID from a notification renderer element.
   * Checks the anchor href first (O(1) fast path), falling back to Polymer data.
   * @param {Element} node
   * @returns {string | null}
   */
  function extractVideoId(node) {
    if (!node) return null;

    const first = node.firstElementChild;
    const link =
      first && first.tagName === 'A' ? first : node.querySelector('a[href]');
    if (link) {
      const fromHref = extractVideoIdFromHref(link.getAttribute('href'));
      if (fromHref) return fromHref;
    }

    const data = node.data;
    if (data && data.navigationEndpoint) {
      const nav = data.navigationEndpoint;
      const fromData =
        (nav.watchEndpoint && nav.watchEndpoint.videoId) ||
        (nav.reelWatchEndpoint && nav.reelWatchEndpoint.videoId);
      if (isValidVideoId(fromData)) return fromData;
    }

    return null;
  }

  /**
   * Reads percentDurationWatched (0-100) from a playlist video renderer's data.
   * @param {any} data
   * @returns {number}
   */
  function getPercentWatchedFromData(data) {
    if (!data || !Array.isArray(data.thumbnailOverlays)) return 0;
    const overlays = data.thumbnailOverlays;
    for (let i = 0; i < overlays.length; i++) {
      const resume = overlays[i] && overlays[i].thumbnailOverlayResumePlaybackRenderer;
      if (resume && typeof resume.percentDurationWatched === 'number') {
        return resume.percentDurationWatched;
      }
    }
    return 0;
  }

  /**
   * Reads watched percentage from a rendered playlist video element (data first,
   * then DOM progress bar fallback).
   * @param {Element} el
   * @returns {number}
   */
  function getPercentWatchedFromElement(el) {
    if (!el) return 0;
    const fromData = getPercentWatchedFromData(el.data);
    if (fromData > 0) return fromData;

    const bar =
      el.querySelector('ytd-thumbnail-overlay-resume-playback-renderer #progress') ||
      el.querySelector('.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment') ||
      el.querySelector('.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegmentModern');
    if (bar && bar.style && bar.style.width) {
      const pct = parseFloat(bar.style.width);
      if (pct === pct && pct > 0) return pct;
    }
    return 0;
  }

  /**
   * Locates playlistVideoListRenderer inside a /browse response or browse.data.
   * @param {any} data
   * @returns {any}
   */
  function findPlaylistVideoListRenderer(data) {
    if (!data) return null;
    if (data.playlistVideoListRenderer) return data.playlistVideoListRenderer;
    const tabs =
      data.contents &&
      data.contents.twoColumnBrowseResultsRenderer &&
      data.contents.twoColumnBrowseResultsRenderer.tabs;
    if (!Array.isArray(tabs)) return null;
    for (let i = 0; i < tabs.length; i++) {
      const sections =
        tabs[i] &&
        tabs[i].tabRenderer &&
        tabs[i].tabRenderer.content &&
        tabs[i].tabRenderer.content.sectionListRenderer &&
        tabs[i].tabRenderer.content.sectionListRenderer.contents;
      if (!Array.isArray(sections)) continue;
      for (let j = 0; j < sections.length; j++) {
        const items =
          sections[j] &&
          sections[j].itemSectionRenderer &&
          sections[j].itemSectionRenderer.contents;
        if (!Array.isArray(items)) continue;
        for (let k = 0; k < items.length; k++) {
          if (items[k] && items[k].playlistVideoListRenderer) {
            return items[k].playlistVideoListRenderer;
          }
        }
      }
    }
    return null;
  }

  /**
   * Parses playlist video items & next continuation token from an InnerTube
   * /youtubei/v1/browse response (initial load or continuation page).
   * @param {any} data
   * @returns {{ items: Array<{videoId: string, setVideoId: string, percentWatched: number}>, continuation: string | null, isEditable: boolean | null }}
   */
  function extractBrowsePlaylistItems(data) {
    const items = [];
    let continuation = null;
    let isEditable = null;

    if (!data) return { items, continuation, isEditable };

    let rawList = null;
    const listRenderer = findPlaylistVideoListRenderer(data);
    if (listRenderer) {
      if (typeof listRenderer.isEditable === 'boolean') {
        isEditable = listRenderer.isEditable;
      }
      if (Array.isArray(listRenderer.contents)) {
        rawList = listRenderer.contents;
      }
    }

    if (!rawList && Array.isArray(data.onResponseReceivedActions)) {
      for (let i = 0; i < data.onResponseReceivedActions.length; i++) {
        const action = data.onResponseReceivedActions[i];
        const contItems =
          action &&
          action.appendContinuationItemsAction &&
          action.appendContinuationItemsAction.continuationItems;
        if (Array.isArray(contItems)) {
          rawList = contItems;
          break;
        }
      }
    }

    if (!rawList) return { items, continuation, isEditable };

    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i];
      if (!entry) continue;
      const vr = entry.playlistVideoRenderer || entry.playlistPanelVideoRenderer;
      if (vr) {
        const videoId = vr.videoId || '';
        const setVideoId = vr.setVideoId || vr.playlistSetVideoId || '';
        if (setVideoId || videoId) {
          items.push({
            videoId,
            setVideoId,
            percentWatched: getPercentWatchedFromData(vr),
          });
        }
        continue;
      }
      const cont = entry.continuationItemRenderer;
      if (cont && !continuation) {
        const token =
          cont.continuationEndpoint &&
          cont.continuationEndpoint.continuationCommand &&
          cont.continuationEndpoint.continuationCommand.token;
        if (typeof token === 'string' && token.length > 0) {
          continuation = token;
        }
      }
    }

    return { items, continuation, isEditable };
  }

  /**
   * Builds YouTube's native yt-service-request payload for Watch Later ("WL").
   * @param {string} videoId
   * @param {boolean} remove
   */
  function createWatchLaterPayload(videoId, remove) {
    return {
      clickTrackingParams: '',
      commandMetadata: {
        webCommandMetadata: {
          sendPost: true,
          apiUrl: '/youtubei/v1/browse/edit_playlist',
        },
      },
      playlistEditEndpoint: {
        playlistId: 'WL',
        actions: [
          remove
            ? {
                action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID',
                removedVideoId: videoId,
              }
            : {
                action: 'ACTION_ADD_VIDEO',
                addedVideoId: videoId,
              },
        ],
      },
    };
  }

  /**
   * Builds a batched /youtubei/v1/browse/edit_playlist action array for removing
   * multiple items from any owned playlist (Watch Later or custom playlist).
   * Prefers ACTION_REMOVE_VIDEO + setVideoId (exact slot removal, handles
   * duplicates & unavailable videos) and falls back to ACTION_REMOVE_VIDEO_BY_VIDEO_ID.
   * @param {string} playlistId
   * @param {Array<{videoId?: string, setVideoId?: string}>} items
   */
  function createBatchRemovePayload(playlistId, items) {
    const cleanId =
      playlistId && playlistId.startsWith('VL') ? playlistId.slice(2) : playlistId;
    const actions = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      if (item.setVideoId && item.setVideoId !== 'to_be_updated_by_client') {
        const act = {
          action: 'ACTION_REMOVE_VIDEO',
          setVideoId: item.setVideoId,
        };
        if (item.videoId) act.removedVideoId = item.videoId;
        actions.push(act);
      } else if (item.videoId) {
        actions.push({
          action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID',
          removedVideoId: item.videoId,
        });
      }
    }

    return {
      clickTrackingParams: '',
      commandMetadata: {
        webCommandMetadata: {
          sendPost: true,
          apiUrl: '/youtubei/v1/browse/edit_playlist',
        },
      },
      playlistEditEndpoint: {
        playlistId: cleanId,
        actions,
      },
    };
  }

  /**
   * Determines whether a watch-page playlist panel belongs to an owned/editable
   * playlist (Watch Later or any user-owned public/unlisted/private playlist).
   * @param {Element | null} panel
   * @param {string} playlistId
   * @returns {boolean}
   */
  function isWatchPanelEditable(panel, playlistId) {
    if (!panel || !isEligiblePlaylistId(playlistId)) return false;

    const data = panel.data;
    if (data) {
      if (data.playlistId && data.playlistId !== playlistId) return false;
      if (typeof data.isEditable === 'boolean') return data.isEditable;
    }

    if (playlistId === 'WL') return true;

    if (data && data.canReorder === true && Array.isArray(data.contents)) {
      for (let i = 0; i < data.contents.length; i++) {
        const vr = data.contents[i] && data.contents[i].playlistPanelVideoRenderer;
        const sid = vr && (vr.playlistSetVideoId || vr.setVideoId);
        if (sid && sid !== 'to_be_updated_by_client') return true;
      }
    }

    return false;
  }

  /**
   * Determines whether a /playlist?list=... page is owned/editable by the user.
   * @param {Element | null} browse
   * @param {string} playlistId
   * @returns {boolean}
   */
  function isPlaylistPageEditable(browse, playlistId) {
    if (!browse || !isEligiblePlaylistId(playlistId)) return false;
    if (playlistId === 'WL') return true;

    const data = browse.data;
    if (data) {
      const listRenderer = findPlaylistVideoListRenderer(data);
      if (listRenderer && typeof listRenderer.isEditable === 'boolean') {
        return listRenderer.isEditable;
      }
      const headerRenderer = data.header && data.header.playlistHeaderRenderer;
      if (headerRenderer && typeof headerRenderer.isEditable === 'boolean') {
        return headerRenderer.isEditable;
      }
    }

    const listEl = browse.querySelector('ytd-playlist-video-list-renderer');
    if (listEl && listEl.data && typeof listEl.data.isEditable === 'boolean') {
      return listEl.data.isEditable;
    }

    if (browse.querySelector('ytd-playlist-video-renderer[is-editable]')) {
      return true;
    }

    const legacyHeader = browse.querySelector('ytd-playlist-header-renderer');
    if (
      legacyHeader &&
      !legacyHeader.hidden &&
      !legacyHeader.hasAttribute('disable-upgrade') &&
      legacyHeader.querySelector('ytd-inline-form-renderer')
    ) {
      return true;
    }

    return false;
  }

  /**
   * Checks whether an element is a notification renderer node.
   * @param {Node} node
   * @returns {boolean}
   */
  function isNotificationNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = node.tagName;
    return (
      tag === 'YTD-NOTIFICATION-RENDERER' ||
      tag === 'YTD-COMMENT-NOTIFICATION-RENDERER'
    );
  }

  /**
   * Checks whether a tp-yt-iron-dropdown element is currently hidden/closed.
   * @param {Element | null} dropdown
   * @returns {boolean}
   */
  function isDropdownHidden(dropdown) {
    if (!dropdown || !dropdown.isConnected) return true;
    return (
      dropdown.getAttribute('aria-hidden') === 'true' ||
      (dropdown.style && dropdown.style.display === 'none')
    );
  }

  /**
   * Computes SHA-1 hex using Web Crypto (used on-demand only when clearing a playlist).
   * @param {Window} win
   * @param {string} input
   * @returns {Promise<string>}
   */
  async function sha1Hex(win, input) {
    const subtle = win.crypto && win.crypto.subtle;
    if (!subtle) throw new Error('Web Crypto unavailable');
    const buf = await subtle.digest('SHA-1', new TextEncoder().encode(input));
    const bytes = new Uint8Array(buf);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  /**
   * Builds authenticated YouTube InnerTube request headers from ytcfg + SAPISID cookies.
   * Called strictly on-demand when the user confirms a playlist clear.
   * @param {Document} doc
   * @param {Window} win
   */
  async function buildInnertubeAuth(doc, win) {
    const ytcfg = win.ytcfg;
    const getCfg = (k) =>
      ytcfg && typeof ytcfg.get === 'function'
        ? ytcfg.get(k)
        : ytcfg && ytcfg.data_
          ? ytcfg.data_[k]
          : undefined;

    const origin =
      (win.location && win.location.origin) || 'https://www.youtube.com';
    const context = getCfg('INNERTUBE_CONTEXT');
    const apiKey = getCfg('INNERTUBE_API_KEY') || '';
    const sessionIndex = getCfg('SESSION_INDEX');
    const pageId = getCfg('DELEGATED_SESSION_ID');
    const datasyncId = getCfg('DATASYNC_ID');

    const cookies = doc.cookie || '';
    const readCookie = (name) => {
      const prefix = name + '=';
      const parts = cookies.split(';');
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i].trim();
        if (part.startsWith(prefix)) return part.slice(prefix.length);
      }
      return '';
    };

    const sapisid = readCookie('SAPISID');
    const sapisid1p = readCookie('__Secure-1PAPISID');
    const sapisid3p = readCookie('__Secure-3PAPISID');
    const primarySid = sapisid || sapisid3p || sapisid1p;
    if (!primarySid || !context) return null;

    const ts = Math.floor(Date.now() / 1000);
    const authParts = [
      `SAPISIDHASH ${ts}_${await sha1Hex(win, `${ts} ${primarySid} ${origin}`)}`,
    ];
    if (sapisid1p) {
      authParts.push(
        `SAPISID1PHASH ${ts}_${await sha1Hex(win, `${ts} ${sapisid1p} ${origin}`)}`
      );
    }
    if (sapisid3p) {
      authParts.push(
        `SAPISID3PHASH ${ts}_${await sha1Hex(win, `${ts} ${sapisid3p} ${origin}`)}`
      );
    }

    const headers = {
      'Content-Type': 'application/json',
      Authorization: authParts.join(' '),
      'X-Origin': origin,
      'X-Goog-AuthUser': String(sessionIndex != null ? sessionIndex : 0),
    };

    let delegatedId = pageId || '';
    if (!delegatedId && typeof datasyncId === 'string') {
      const sep = datasyncId.indexOf('||');
      if (sep > 0 && sep + 2 < datasyncId.length) {
        delegatedId = datasyncId.slice(0, sep);
      }
    }
    if (delegatedId) headers['X-Goog-PageId'] = String(delegatedId);

    if (context.client && context.client.visitorData) {
      headers['X-Goog-Visitor-Id'] = context.client.visitorData;
    }

    return { origin, apiKey, context, headers };
  }

  /**
   * Initializes the extension with lazy, zero-idle-overhead observation.
   * @param {Document} doc
   * @param {Window} win
   */
  function initExtension(doc, win) {
    if (win.__ytNwlLoaded) return null;
    win.__ytNwlLoaded = 1;

    // -------------------------------------------------------------------------
    // Part 1: Notification menu Watch Later button (0 idle observers)
    // -------------------------------------------------------------------------
    const addedVideos = new Set();
    const btnByNode = new WeakMap();
    const pendingNodes = new Set();
    const retryNodes = new Set();

    let templateBtn = null;
    let ytdApp = null;
    let popupContainer = null;
    let listObserver = null;
    let dropdownObserver = null;
    let observedTarget = null;
    let observedDropdown = null;
    let dropdownWasVisible = false;
    let rafId = 0;
    let retryTimer = 0;
    let idleDisconnectTimer = 0;

    // -------------------------------------------------------------------------
    // Part 2: Playlist quick-clear controls (0 MutationObservers, SPA-driven)
    // -------------------------------------------------------------------------
    let playlistBar = null;
    let playlistWatchedBtn = null;
    let playlistAllBtn = null;
    let playlistWatchedLabel = null;
    let playlistAllLabel = null;
    let playlistActionsEl = null;
    let activePlaylistId = null;
    let activePlaylistScope = null; // panel or browse element
    let activePlaylistMode = null; // 'watch' | 'page'
    let confirmMode = null; // 'watched' | 'all' | null
    let confirmTimer = 0;
    let feedbackTimer = 0;
    let playlistRetryTimer = 0;
    let playlistRetryCount = 0;
    let playlistRafId = 0;
    let isClearing = false;

    const scheduleFrame =
      typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (fn) => win.setTimeout(fn, 0);
    const cancelFrame =
      typeof win.cancelAnimationFrame === 'function'
        ? win.cancelAnimationFrame.bind(win)
        : win.clearTimeout.bind(win);

    /**
     * Builds an SVG icon element via createElementNS (100% Trusted Types safe).
     * @param {string} cls
     * @param {string} pathData
     * @param {number} size
     */
    function createSvgIcon(cls, pathData, size) {
      const svg = doc.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', cls);
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('aria-hidden', 'true');
      const path = doc.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', pathData);
      svg.appendChild(path);
      return svg;
    }

    /**
     * Builds the reusable notification button template once using DOM APIs only.
     */
    function getTemplateButton() {
      if (templateBtn) return templateBtn;

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = BTN_CLASS;
      btn.setAttribute('aria-label', LABEL_ADD);
      btn.setAttribute('aria-pressed', 'false');
      btn.title = LABEL_ADD;
      btn.appendChild(createSvgIcon('yt-nwl-ico yt-nwl-ico-add', CLOCK_PATH, 20));
      btn.appendChild(createSvgIcon('yt-nwl-ico yt-nwl-ico-added', CHECK_PATH, 20));

      templateBtn = btn;
      return templateBtn;
    }

    /**
     * Updates notification button visual/ARIA state only when it changes.
     * @param {HTMLButtonElement} btn
     * @param {boolean} isAdded
     */
    function setButtonState(btn, isAdded) {
      const current = btn.dataset.added === '1';
      if (current === isAdded) return;
      if (isAdded) {
        btn.dataset.added = '1';
        btn.setAttribute('aria-pressed', 'true');
        btn.setAttribute('aria-label', LABEL_REMOVE);
        btn.title = LABEL_REMOVE;
      } else {
        delete btn.dataset.added;
        btn.setAttribute('aria-pressed', 'false');
        btn.setAttribute('aria-label', LABEL_ADD);
        btn.title = LABEL_ADD;
      }
    }

    /**
     * Applies or removes lightweight layout helper classes so the Watch Later
     * button stacks cleanly beneath the 3-dot overflow button with zero :has().
     */
    function setLayoutClasses(node, btn, active) {
      const parent = btn.parentElement;
      if (active) {
        node.classList.add(ROW_CLASS);
        if (parent && parent.tagName === 'YTD-MENU-RENDERER') {
          parent.classList.add(MENU_CLASS);
          const wrap = parent.parentElement;
          if (wrap && wrap !== node) wrap.classList.add(MENU_WRAP_CLASS);
        }
      } else {
        node.classList.remove(ROW_CLASS);
        if (parent && parent.tagName === 'YTD-MENU-RENDERER') {
          parent.classList.remove(MENU_CLASS);
          const wrap = parent.parentElement;
          if (wrap && wrap !== node) wrap.classList.remove(MENU_WRAP_CLASS);
        }
      }
    }

    function enhanceNotification(node, allowRetry) {
      if (!node || !node.isConnected) return;

      const videoId = extractVideoId(node);
      let btn = btnByNode.get(node);
      const attached = Boolean(btn && btn.isConnected && node.contains(btn));

      if (!videoId) {
        if (attached) {
          if (!btn.hidden) {
            btn.hidden = true;
            setLayoutClasses(node, btn, false);
          }
        } else if (allowRetry) {
          retryNodes.add(node);
          scheduleRetry();
        }
        return;
      }

      const isAdded = addedVideos.has(videoId);

      if (attached) {
        if (btn.hidden) {
          btn.hidden = false;
          setLayoutClasses(node, btn, true);
        }
        setButtonState(btn, isAdded);
        return;
      }

      btn = getTemplateButton().cloneNode(true);
      if (isAdded) setButtonState(btn, true);

      const last = node.lastElementChild;
      const menu =
        last && last.tagName === 'YTD-MENU-RENDERER'
          ? last
          : node.querySelector('ytd-menu-renderer');

      if (menu) {
        menu.appendChild(btn);
      } else {
        node.appendChild(btn);
      }

      setLayoutClasses(node, btn, true);
      btnByNode.set(node, btn);
    }

    function scheduleRetry() {
      if (retryTimer) return;
      retryTimer = win.setTimeout(() => {
        retryTimer = 0;
        if (!retryNodes.size) return;
        for (const node of retryNodes) {
          enhanceNotification(node, false);
        }
        retryNodes.clear();
      }, 150);
    }

    function flushPending() {
      rafId = 0;
      if (!pendingNodes.size) return;

      let sampleNode = null;
      for (const node of pendingNodes) {
        enhanceNotification(node, true);
        if (!sampleNode && node.isConnected) sampleNode = node;
      }
      pendingNodes.clear();

      if (sampleNode) {
        narrowObserverScope(sampleNode);
      }
    }

    function scheduleFlush() {
      if (rafId) return;
      rafId = scheduleFrame(flushPending);
    }

    function scanContainer(root) {
      if (!root) return;
      const nodes = root.querySelectorAll(NOTIFICATION_SELECTOR);
      for (let i = 0; i < nodes.length; i++) {
        pendingNodes.add(nodes[i]);
      }
      if (pendingNodes.size) scheduleFlush();
    }

    /**
     * Dispatches any YouTube yt-service-request payload via ytd-app.
     * @param {object} payload
     * @returns {boolean}
     */
    function dispatchServiceRequest(payload) {
      if (!ytdApp || !ytdApp.isConnected) {
        ytdApp = doc.querySelector('ytd-app');
      }
      if (!ytdApp) return false;

      ytdApp.dispatchEvent(
        new win.CustomEvent('yt-action', {
          bubbles: true,
          detail: {
            actionName: 'yt-service-request',
            args: [{ data: {} }, payload],
            optionalAction: false,
          },
        })
      );
      return true;
    }

    function dispatchWatchLater(videoId, remove) {
      return dispatchServiceRequest(createWatchLaterPayload(videoId, remove));
    }

    function syncButtonsForVideo(videoId, isAdded) {
      const scope = observedTarget || popupContainer;
      if (!scope) return;
      const nodes = scope.querySelectorAll(NOTIFICATION_SELECTOR);
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const btn = btnByNode.get(node);
        if (btn && !btn.hidden && extractVideoId(node) === videoId) {
          setButtonState(btn, isAdded);
        }
      }
    }

    function onPopupClick(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const btn = target.closest('.' + BTN_CLASS);
      if (!btn) return;

      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }

      const notification = btn.closest(NOTIFICATION_SELECTOR);
      const videoId = extractVideoId(notification);
      if (!videoId) return;

      const shouldRemove = addedVideos.has(videoId);
      if (!dispatchWatchLater(videoId, shouldRemove)) return;

      if (shouldRemove) {
        addedVideos.delete(videoId);
        setButtonState(btn, false);
        syncButtonsForVideo(videoId, false);
      } else {
        addedVideos.add(videoId);
        setButtonState(btn, true);
        syncButtonsForVideo(videoId, true);
      }
    }

    function ensurePopupContainer() {
      if (popupContainer && popupContainer.isConnected) return popupContainer;
      popupContainer = doc.querySelector('ytd-popup-container');
      if (popupContainer) {
        popupContainer.addEventListener('click', onPopupClick, true);
      }
      return popupContainer;
    }

    function deactivate() {
      if (listObserver) {
        listObserver.disconnect();
        listObserver = null;
      }
      if (dropdownObserver) {
        dropdownObserver.disconnect();
        dropdownObserver = null;
      }
      observedTarget = null;
      observedDropdown = null;
      dropdownWasVisible = false;
      if (idleDisconnectTimer) {
        win.clearTimeout(idleDisconnectTimer);
        idleDisconnectTimer = 0;
      }
      if (rafId) {
        cancelFrame(rafId);
        rafId = 0;
      }
      if (retryTimer) {
        win.clearTimeout(retryTimer);
        retryTimer = 0;
      }
      pendingNodes.clear();
      retryNodes.clear();
    }

    function narrowObserverScope(sampleNotification) {
      const dropdown = sampleNotification.closest('tp-yt-iron-dropdown');
      const menu =
        sampleNotification.closest('ytd-multi-page-menu-renderer') ||
        dropdown ||
        popupContainer;

      if (menu && listObserver && observedTarget !== menu) {
        listObserver.disconnect();
        listObserver.observe(menu, { childList: true, subtree: true });
        observedTarget = menu;
      }

      if (dropdown && observedDropdown !== dropdown) {
        if (dropdownObserver) dropdownObserver.disconnect();
        observedDropdown = dropdown;
        dropdownWasVisible = !isDropdownHidden(dropdown);

        if (dropdownWasVisible && idleDisconnectTimer) {
          win.clearTimeout(idleDisconnectTimer);
          idleDisconnectTimer = 0;
        }

        dropdownObserver = new win.MutationObserver(() => {
          const hidden = isDropdownHidden(dropdown);
          if (!hidden) {
            dropdownWasVisible = true;
            if (idleDisconnectTimer) {
              win.clearTimeout(idleDisconnectTimer);
              idleDisconnectTimer = 0;
            }
            scanContainer(observedTarget || dropdown);
          } else if (dropdownWasVisible) {
            deactivate();
          }
        });
        dropdownObserver.observe(dropdown, {
          attributes: true,
          attributeFilter: ['aria-hidden', 'style'],
        });
      }
    }

    function onMutations(mutations) {
      let found = false;
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (isNotificationNode(node)) {
            pendingNodes.add(node);
            found = true;
          } else if (node.nodeType === 1 && node.childElementCount > 0) {
            const nested = node.querySelectorAll(NOTIFICATION_SELECTOR);
            for (let k = 0; k < nested.length; k++) {
              pendingNodes.add(nested[k]);
              found = true;
            }
          }
        }
      }
      if (found) scheduleFlush();
    }

    function activate() {
      if (listObserver && observedDropdown && dropdownWasVisible) return;

      const container = ensurePopupContainer();
      if (!container) return;

      scanContainer(container);

      if (!listObserver) {
        listObserver = new win.MutationObserver(onMutations);
        observedTarget = container;
        listObserver.observe(container, { childList: true, subtree: true });
      }

      if (!dropdownWasVisible) {
        if (idleDisconnectTimer) win.clearTimeout(idleDisconnectTimer);
        idleDisconnectTimer = win.setTimeout(() => {
          idleDisconnectTimer = 0;
          if (!observedDropdown || isDropdownHidden(observedDropdown)) {
            deactivate();
          }
        }, 5000);
      }
    }

    function onDocumentClick(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (!target.closest(BELL_SELECTOR)) return;
      activate();
    }

    // -------------------------------------------------------------------------
    // Playlist Quick-Clear Bar (Watch Later & Owned Playlists)
    // -------------------------------------------------------------------------

    function resetPlaylistButtonStates() {
      if (confirmTimer) {
        win.clearTimeout(confirmTimer);
        confirmTimer = 0;
      }
      if (feedbackTimer) {
        win.clearTimeout(feedbackTimer);
        feedbackTimer = 0;
      }
      confirmMode = null;
      if (playlistWatchedBtn && playlistWatchedLabel) {
        delete playlistWatchedBtn.dataset.confirm;
        delete playlistWatchedBtn.dataset.done;
        playlistWatchedBtn.disabled = false;
        playlistWatchedLabel.textContent = LABEL_CLEAR_WATCHED;
      }
      if (playlistAllBtn && playlistAllLabel) {
        delete playlistAllBtn.dataset.confirm;
        delete playlistAllBtn.dataset.done;
        playlistAllBtn.disabled = false;
        playlistAllLabel.textContent = LABEL_CLEAR_ALL;
      }
    }

    function showPlaylistFeedback(mode, text, isDone) {
      const btn = mode === 'watched' ? playlistWatchedBtn : playlistAllBtn;
      const label = mode === 'watched' ? playlistWatchedLabel : playlistAllLabel;
      const otherBtn = mode === 'watched' ? playlistAllBtn : playlistWatchedBtn;

      if (feedbackTimer) win.clearTimeout(feedbackTimer);
      if (btn && label) {
        delete btn.dataset.confirm;
        if (isDone) btn.dataset.done = '1';
        else delete btn.dataset.done;
        btn.disabled = false;
        label.textContent = text;
      }
      if (otherBtn) otherBtn.disabled = false;

      feedbackTimer = win.setTimeout(() => {
        feedbackTimer = 0;
        if (!isClearing) resetPlaylistButtonStates();
      }, FEEDBACK_TIMEOUT_MS);
    }

    /**
     * Fallback collector reading playlist items directly from Polymer data & DOM.
     */
    function collectItemsFromDom(scope, mode) {
      const items = [];
      const seen = new Set();

      if (mode === 'watch' && scope && scope.data && Array.isArray(scope.data.contents)) {
        const list = scope.data.contents;
        for (let i = 0; i < list.length; i++) {
          const vr = list[i] && list[i].playlistPanelVideoRenderer;
          if (!vr) continue;
          const videoId = vr.videoId || '';
          const setVideoId = vr.playlistSetVideoId || vr.setVideoId || '';
          const key = setVideoId || videoId;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          items.push({
            videoId,
            setVideoId,
            percentWatched: getPercentWatchedFromData(vr),
          });
        }
      }

      if (scope) {
        const selector =
          mode === 'watch'
            ? 'ytd-playlist-panel-video-renderer'
            : 'ytd-playlist-video-renderer';
        const els = scope.querySelectorAll(selector);
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          const data = el.data;
          let videoId = (data && data.videoId) || '';
          if (!videoId) {
            const link = el.querySelector('a[href]');
            videoId = (link && extractVideoIdFromHref(link.getAttribute('href'))) || '';
          }
          const setVideoId =
            (data && (data.playlistSetVideoId || data.setVideoId)) || '';
          const pct = getPercentWatchedFromElement(el);
          const key = setVideoId || videoId;
          if (!key) continue;

          if (seen.has(key)) {
            // Merge higher DOM progress percentage if Polymer data lacked it
            for (let j = 0; j < items.length; j++) {
              if ((items[j].setVideoId || items[j].videoId) === key) {
                if (pct > items[j].percentWatched) items[j].percentWatched = pct;
                break;
              }
            }
          } else {
            seen.add(key);
            items.push({ videoId, setVideoId, percentWatched: pct });
          }
        }
      }

      return items;
    }

    /**
     * Fetches the complete playlist (all continuation pages) via InnerTube /browse.
     */
    async function fetchAllPlaylistItems(playlistId, auth) {
      const fetchFn = win.fetch;
      if (typeof fetchFn !== 'function' || !auth) return null;

      const browseId = playlistId.startsWith('VL') ? playlistId : 'VL' + playlistId;
      const baseUrl = auth.apiKey
        ? `${auth.origin}/youtubei/v1/browse?key=${encodeURIComponent(auth.apiKey)}&prettyPrint=false`
        : `${auth.origin}/youtubei/v1/browse?prettyPrint=false`;

      const allItems = [];
      let continuation = null;
      let pages = 0;

      while (pages < MAX_BROWSE_PAGES) {
        pages++;
        const body = continuation
          ? { context: auth.context, continuation }
          : { context: auth.context, browseId };

        const res = await fetchFn(baseUrl, {
          method: 'POST',
          credentials: 'include',
          headers: auth.headers,
          body: JSON.stringify(body),
        });
        if (!res.ok) return null;

        const json = await res.json();
        const parsed = extractBrowsePlaylistItems(json);
        if (pages === 1 && parsed.isEditable === false && playlistId !== 'WL') {
          return [];
        }
        for (let i = 0; i < parsed.items.length; i++) {
          allItems.push(parsed.items[i]);
        }
        if (!parsed.continuation) break;
        continuation = parsed.continuation;
      }

      return allItems;
    }

    /**
     * Sends a batched removal request via InnerTube /browse/edit_playlist,
     * falling back to YouTube's native yt-service-request if fetch fails.
     */
    async function sendBatchRemoval(playlistId, chunk, auth) {
      const payload = createBatchRemovePayload(playlistId, chunk);
      const actions = payload.playlistEditEndpoint.actions;
      if (!actions.length) return true;

      const fetchFn = win.fetch;
      if (typeof fetchFn === 'function' && auth) {
        try {
          const url = auth.apiKey
            ? `${auth.origin}/youtubei/v1/browse/edit_playlist?key=${encodeURIComponent(auth.apiKey)}&prettyPrint=false`
            : `${auth.origin}/youtubei/v1/browse/edit_playlist?prettyPrint=false`;
          const res = await fetchFn(url, {
            method: 'POST',
            credentials: 'include',
            headers: auth.headers,
            body: JSON.stringify({
              context: auth.context,
              playlistId: payload.playlistEditEndpoint.playlistId,
              actions,
            }),
          });
          if (res.ok) {
            const json = await res.json();
            if (!json || json.status !== 'STATUS_FAILED') return true;
          }
        } catch (_err) {
          // Fall through to native yt-service-request
        }
      }

      return dispatchServiceRequest(payload);
    }

    /**
     * Immediately prunes cleared video rows from the active panel or playlist DOM
     * so visual feedback is instant without interrupting playback.
     */
    function pruneClearedDomItems(scope, mode, removedItems) {
      if (!scope || !removedItems.length) return;
      const removedSetIds = new Set();
      const removedVidIds = new Set();
      for (let i = 0; i < removedItems.length; i++) {
        if (removedItems[i].setVideoId) removedSetIds.add(removedItems[i].setVideoId);
        if (removedItems[i].videoId) removedVidIds.add(removedItems[i].videoId);
      }

      const selector =
        mode === 'watch'
          ? 'ytd-playlist-panel-video-renderer'
          : 'ytd-playlist-video-renderer';
      const els = scope.querySelectorAll(selector);
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        const data = el.data;
        const sid = data && (data.playlistSetVideoId || data.setVideoId);
        let vid = (data && data.videoId) || '';
        if (!vid) {
          const link = el.querySelector('a[href]');
          vid = (link && extractVideoIdFromHref(link.getAttribute('href'))) || '';
        }
        const matched =
          (sid && removedSetIds.has(sid)) ||
          (!sid && vid && removedVidIds.has(vid)) ||
          (removedSetIds.size === 0 && vid && removedVidIds.has(vid));
        if (matched && typeof el.remove === 'function') {
          el.remove();
        }
      }
    }

    /**
     * Detects if the currently playing video on /watch is already >= 90% watched.
     */
    function getActiveCompletedVideoId() {
      const href = win.location ? win.location.href : '';
      const currentVid = extractVideoIdFromHref(href);
      if (!currentVid) return null;
      const video =
        doc.querySelector('video.html5-main-video') || doc.querySelector('video');
      if (
        video &&
        typeof video.duration === 'number' &&
        video.duration > 0 &&
        typeof video.currentTime === 'number' &&
        video.currentTime / video.duration >= WATCHED_THRESHOLD / 100
      ) {
        return currentVid;
      }
      return null;
    }

    /**
     * Executes Clear Watched or Clear All for the active owned playlist.
     * @param {'watched' | 'all'} mode
     */
    async function executePlaylistClear(mode) {
      if (isClearing || !activePlaylistId) return;
      const playlistId = activePlaylistId;
      const scope = activePlaylistScope;
      const pageMode = activePlaylistMode;
      const activeLabel =
        mode === 'watched' ? playlistWatchedLabel : playlistAllLabel;

      isClearing = true;
      if (confirmTimer) {
        win.clearTimeout(confirmTimer);
        confirmTimer = 0;
      }
      confirmMode = null;

      if (playlistWatchedBtn) {
        delete playlistWatchedBtn.dataset.confirm;
        playlistWatchedBtn.disabled = true;
      }
      if (playlistAllBtn) {
        delete playlistAllBtn.dataset.confirm;
        playlistAllBtn.disabled = true;
      }
      if (activeLabel) activeLabel.textContent = 'Loading…';

      try {
        let auth = null;
        try {
          auth = await buildInnertubeAuth(doc, win);
        } catch (_err) {
          auth = null;
        }

        let items = await fetchAllPlaylistItems(playlistId, auth);
        if (!items || items.length === 0) {
          const domItems = collectItemsFromDom(scope, pageMode);
          if (domItems.length > 0) items = domItems;
        }
        items = items || [];

        let targets = items;
        if (mode === 'watched') {
          const completedLiveVid =
            pageMode === 'watch' ? getActiveCompletedVideoId() : null;
          // Also merge DOM progress bars in case backend progress lags
          const domItems = collectItemsFromDom(scope, pageMode);
          const domPctByKey = new Map();
          for (let i = 0; i < domItems.length; i++) {
            const d = domItems[i];
            if (d.percentWatched > 0) {
              if (d.setVideoId) domPctByKey.set(d.setVideoId, d.percentWatched);
              if (d.videoId) domPctByKey.set(d.videoId, d.percentWatched);
            }
          }

          targets = items.filter((item) => {
            let pct = item.percentWatched || 0;
            const domPct =
              (item.setVideoId && domPctByKey.get(item.setVideoId)) ||
              (item.videoId && domPctByKey.get(item.videoId)) ||
              0;
            if (domPct > pct) pct = domPct;
            if (completedLiveVid && item.videoId === completedLiveVid) pct = 100;
            return pct >= WATCHED_THRESHOLD;
          });
        }

        if (targets.length === 0) {
          isClearing = false;
          showPlaylistFeedback(
            mode,
            mode === 'watched' ? 'No watched' : 'Already empty',
            false
          );
          return;
        }

        let removedCount = 0;
        const removedItems = [];
        for (let i = 0; i < targets.length; i += BATCH_SIZE) {
          const chunk = targets.slice(i, i + BATCH_SIZE);
          if (activeLabel) {
            activeLabel.textContent = `Clearing ${removedCount}/${targets.length}…`;
          }
          const ok = await sendBatchRemoval(playlistId, chunk, auth);
          if (!ok) break;
          removedCount += chunk.length;
          for (let j = 0; j < chunk.length; j++) removedItems.push(chunk[j]);
          if (i + BATCH_SIZE < targets.length) {
            await new Promise((resolve) => win.setTimeout(resolve, 120));
          }
        }

        pruneClearedDomItems(scope, pageMode, removedItems);
        isClearing = false;

        if (removedCount > 0) {
          showPlaylistFeedback(mode, `Cleared ${removedCount}`, true);
        } else {
          showPlaylistFeedback(mode, 'Failed', false);
        }
      } catch (_err) {
        isClearing = false;
        showPlaylistFeedback(mode, 'Failed', false);
      }
    }

    function onPlaylistBarClick(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const btn = target.closest('.' + PL_BTN_CLASS);
      if (!btn || btn.disabled || isClearing) return;

      event.preventDefault();
      event.stopPropagation();

      const mode = btn.dataset.mode;
      if (mode !== 'watched' && mode !== 'all') return;

      if (confirmMode === mode) {
        executePlaylistClear(mode);
        return;
      }

      // Arm inline 2-click confirmation
      resetPlaylistButtonStates();
      confirmMode = mode;
      btn.dataset.confirm = '1';
      const label = mode === 'watched' ? playlistWatchedLabel : playlistAllLabel;
      if (label) {
        label.textContent =
          mode === 'watched' ? 'Confirm watched?' : 'Confirm clear all?';
      }

      confirmTimer = win.setTimeout(() => {
        confirmTimer = 0;
        if (!isClearing) resetPlaylistButtonStates();
      }, CONFIRM_TIMEOUT_MS);
    }

    /**
     * Lazily creates the single reusable 2-button playlist toolbar using DOM APIs.
     */
    function getPlaylistBar() {
      if (playlistBar) return playlistBar;

      const bar = doc.createElement('div');
      bar.className = PL_BAR_CLASS;
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Playlist quick-clear actions');

      const watchedBtn = doc.createElement('button');
      watchedBtn.type = 'button';
      watchedBtn.className = PL_BTN_CLASS;
      watchedBtn.dataset.mode = 'watched';
      watchedBtn.title = 'Remove watched videos (>=90%) from this playlist';
      watchedBtn.setAttribute('aria-label', 'Clear watched videos from playlist');
      watchedBtn.appendChild(createSvgIcon('yt-nwl-pl-ico', WATCHED_CLEAR_PATH, 15));
      const watchedSpan = doc.createElement('span');
      watchedSpan.textContent = LABEL_CLEAR_WATCHED;
      watchedBtn.appendChild(watchedSpan);

      const allBtn = doc.createElement('button');
      allBtn.type = 'button';
      allBtn.className = PL_BTN_CLASS;
      allBtn.dataset.mode = 'all';
      allBtn.title = 'Remove all videos from this playlist';
      allBtn.setAttribute('aria-label', 'Clear all videos from playlist');
      allBtn.appendChild(createSvgIcon('yt-nwl-pl-ico', TRASH_PATH, 15));
      const allSpan = doc.createElement('span');
      allSpan.textContent = LABEL_CLEAR_ALL;
      allBtn.appendChild(allSpan);

      bar.appendChild(watchedBtn);
      bar.appendChild(allBtn);
      bar.addEventListener('click', onPlaylistBarClick);

      playlistBar = bar;
      playlistWatchedBtn = watchedBtn;
      playlistAllBtn = allBtn;
      playlistWatchedLabel = watchedSpan;
      playlistAllLabel = allSpan;
      return playlistBar;
    }

    function unmountPlaylistBar() {
      if (playlistRetryTimer) {
        win.clearTimeout(playlistRetryTimer);
        playlistRetryTimer = 0;
      }
      if (playlistRafId) {
        cancelFrame(playlistRafId);
        playlistRafId = 0;
      }
      if (playlistActionsEl) {
        playlistActionsEl.classList.remove(PL_ACTIONS_CLASS);
        playlistActionsEl = null;
      }
      if (playlistBar && playlistBar.parentNode) {
        playlistBar.remove();
      }
      if (!isClearing) resetPlaylistButtonStates();
      activePlaylistId = null;
      activePlaylistScope = null;
      activePlaylistMode = null;
    }

    function findActiveWatchPanel() {
      const panels = doc.querySelectorAll('ytd-playlist-panel-renderer');
      for (let i = 0; i < panels.length; i++) {
        const p = panels[i];
        if (p.hidden || p.hasAttribute('within-miniplayer')) continue;
        return p;
      }
      return null;
    }

    function findActivePlaylistBrowse() {
      const pages = doc.querySelectorAll('ytd-browse');
      for (let i = 0; i < pages.length; i++) {
        const b = pages[i];
        if (!b.hidden && b.getAttribute('page-subtype') === 'playlist') {
          return b;
        }
      }
      return null;
    }

    function findVisiblePlaylistHeader(browse) {
      const headers = browse.querySelectorAll(
        'yt-page-header-view-model,ytd-playlist-header-renderer'
      );
      for (let i = 0; i < headers.length; i++) {
        const h = headers[i];
        if (h.hidden || h.hasAttribute('disable-upgrade')) continue;
        return h;
      }
      return null;
    }

    /**
     * Mounts or updates the playlist quick-clear bar on /watch?list=... or
     * /playlist?list=... when the playlist is owned/editable.
     * Returns true if resolved (mounted or definitely not applicable), false to retry.
     */
    function tryMountPlaylistControls() {
      const loc = win.location;
      const href = loc ? loc.href : '';
      const pathname = loc ? loc.pathname : '';
      const listId = extractPlaylistIdFromUrl(href);

      if (!listId || !isEligiblePlaylistId(listId)) {
        unmountPlaylistBar();
        return true;
      }

      const isWatch = pathname.startsWith('/watch');
      const isPlaylistPage = pathname.startsWith('/playlist');
      if (!isWatch && !isPlaylistPage) {
        unmountPlaylistBar();
        return true;
      }

      if (isWatch) {
        const panel = findActiveWatchPanel();
        if (!panel) return false;

        if (!isWatchPanelEditable(panel, listId)) {
          // If panel data hasn't caught up to the new listId yet, retry shortly
          if (panel.data && panel.data.playlistId && panel.data.playlistId !== listId) {
            return false;
          }
          unmountPlaylistBar();
          return true;
        }

        const actions =
          panel.querySelector('#playlist-actions') ||
          panel.querySelector('#header-contents');
        if (!actions) return false;

        const bar = getPlaylistBar();
        bar.classList.remove(PL_BAR_PAGE_CLASS);

        if (activePlaylistId !== listId && !isClearing) {
          resetPlaylistButtonStates();
        }
        activePlaylistId = listId;
        activePlaylistScope = panel;
        activePlaylistMode = 'watch';

        if (playlistActionsEl && playlistActionsEl !== actions) {
          playlistActionsEl.classList.remove(PL_ACTIONS_CLASS);
        }
        playlistActionsEl = actions;
        actions.classList.add(PL_ACTIONS_CLASS);

        const endActions = actions.querySelector('#end-actions');
        if (bar.parentNode !== actions) {
          if (endActions && endActions.parentNode === actions) {
            actions.insertBefore(bar, endActions);
          } else {
            actions.appendChild(bar);
          }
        }
        return true;
      }

      // Full /playlist?list=... page
      const browse = findActivePlaylistBrowse();
      if (!browse) return false;

      if (!isPlaylistPageEditable(browse, listId)) {
        // Wait if header/list hasn't finished rendering yet
        const hasAnyList = browse.querySelector(
          'ytd-playlist-video-list-renderer,yt-page-header-view-model,ytd-playlist-header-renderer'
        );
        if (!hasAnyList) return false;
        unmountPlaylistBar();
        return true;
      }

      const header = findVisiblePlaylistHeader(browse);
      if (!header) return false;

      const bar = getPlaylistBar();
      bar.classList.add(PL_BAR_PAGE_CLASS);

      if (activePlaylistId !== listId && !isClearing) {
        resetPlaylistButtonStates();
      }
      activePlaylistId = listId;
      activePlaylistScope = browse;
      activePlaylistMode = 'page';

      if (playlistActionsEl) {
        playlistActionsEl.classList.remove(PL_ACTIONS_CLASS);
        playlistActionsEl = null;
      }

      let anchor = null;
      if (header.tagName === 'YT-PAGE-HEADER-VIEW-MODEL') {
        anchor = header.querySelector('yt-flexible-actions-view-model');
      } else {
        anchor =
          header.querySelector('.play-menu') ||
          header.querySelector('.metadata-buttons-wrapper');
      }

      if (anchor && anchor.parentNode) {
        if (bar.parentNode !== anchor.parentNode || bar.previousSibling !== anchor) {
          anchor.parentNode.insertBefore(bar, anchor.nextSibling);
        }
      } else if (bar.parentNode !== header) {
        header.appendChild(bar);
      }

      return true;
    }

    function schedulePlaylistSync() {
      if (playlistRetryTimer) {
        win.clearTimeout(playlistRetryTimer);
        playlistRetryTimer = 0;
      }
      if (playlistRafId) {
        cancelFrame(playlistRafId);
        playlistRafId = 0;
      }

      // Fast path: 0 DOM queries on non-playlist URLs
      const href = win.location ? win.location.href : '';
      if (href.indexOf('list=') === -1) {
        if (playlistBar && playlistBar.parentNode) unmountPlaylistBar();
        return;
      }

      playlistRetryCount = 0;
      const run = () => {
        playlistRafId = 0;
        const resolved = tryMountPlaylistControls();
        if (!resolved && playlistRetryCount < 3) {
          const delays = [250, 600, 1200];
          const delay = delays[playlistRetryCount++];
          playlistRetryTimer = win.setTimeout(() => {
            playlistRetryTimer = 0;
            run();
          }, delay);
        }
      };

      playlistRafId = scheduleFrame(run);
    }

    function onNavigateOrData() {
      schedulePlaylistSync();
    }

    // Attach minimal passive listeners
    doc.addEventListener('click', onDocumentClick, {
      capture: true,
      passive: true,
    });
    win.addEventListener('yt-navigate-finish', onNavigateOrData, { passive: true });
    win.addEventListener('yt-page-data-updated', onNavigateOrData, { passive: true });

    // Edge case: notification menu was already opened before document_idle.
    const existingNotification = doc.querySelector(
      'ytd-popup-container ytd-notification-renderer, ytd-popup-container ytd-comment-notification-renderer'
    );
    if (existingNotification) {
      const dd = existingNotification.closest('tp-yt-iron-dropdown');
      if (!dd || !isDropdownHidden(dd)) {
        activate();
      }
    }

    // Initial check if loaded directly on a playlist or watch-with-playlist URL
    schedulePlaylistSync();

    return {
      activate,
      deactivate,
      syncPlaylist: schedulePlaylistSync,
      isObserving: () => listObserver !== null,
      getObservedTarget: () => observedTarget,
      getAddedVideos: () => addedVideos,
      getPlaylistBar: () => playlistBar,
      destroy: () => {
        deactivate();
        unmountPlaylistBar();
        doc.removeEventListener('click', onDocumentClick, true);
        win.removeEventListener('yt-navigate-finish', onNavigateOrData);
        win.removeEventListener('yt-page-data-updated', onNavigateOrData);
        if (popupContainer) {
          popupContainer.removeEventListener('click', onPopupClick, true);
        }
        delete win.__ytNwlLoaded;
      },
    };
  }

  // Browser runtime entrypoint vs Node/Bun test export
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      isValidVideoId,
      isValidPlaylistId,
      isEligiblePlaylistId,
      extractPlaylistIdFromUrl,
      extractVideoIdFromHref,
      extractVideoId,
      getPercentWatchedFromData,
      getPercentWatchedFromElement,
      extractBrowsePlaylistItems,
      createWatchLaterPayload,
      createBatchRemovePayload,
      isWatchPanelEditable,
      isPlaylistPageEditable,
      isNotificationNode,
      isDropdownHidden,
      initExtension,
    };
  } else if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    initExtension(document, window);
  }
})();
