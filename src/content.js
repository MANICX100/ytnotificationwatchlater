(() => {
  'use strict';

  const NOTIFICATION_SELECTOR =
    'ytd-notification-renderer,ytd-comment-notification-renderer';
  const BELL_SELECTOR = 'ytd-notification-topbar-button-renderer';
  const BTN_CLASS = 'yt-nwl-btn';
  const ROW_CLASS = 'yt-nwl-row';
  const MENU_CLASS = 'yt-nwl-menu';
  const MENU_WRAP_CLASS = 'yt-nwl-menu-wrap';
  const LABEL_ADD = 'Add to Watch later';
  const LABEL_REMOVE = 'Remove from Watch later';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CLOCK_PATH =
    'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18.5c-4.69 0-8.5-3.81-8.5-8.5S7.31 3.5 12 3.5s8.5 3.81 8.5 8.5-3.81 8.5-8.5 8.5zm.75-13.25h-1.5v5.36l4.46 2.68.77-1.28-3.73-2.21V7.25z';
  const CHECK_PATH = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';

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
   * Initializes the extension with lazy, zero-idle-overhead observation.
   * @param {Document} doc
   * @param {Window} win
   */
  function initExtension(doc, win) {
    if (win.__ytNwlLoaded) return null;
    win.__ytNwlLoaded = 1;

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

    const scheduleFrame =
      typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (fn) => win.setTimeout(fn, 0);
    const cancelFrame =
      typeof win.cancelAnimationFrame === 'function'
        ? win.cancelAnimationFrame.bind(win)
        : win.clearTimeout.bind(win);

    /**
     * Builds the reusable button template once using DOM APIs only
     * (100% Trusted Types safe, zero innerHTML).
     */
    function getTemplateButton() {
      if (templateBtn) return templateBtn;

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = BTN_CLASS;
      btn.setAttribute('aria-label', LABEL_ADD);
      btn.setAttribute('aria-pressed', 'false');
      btn.title = LABEL_ADD;

      const addSvg = doc.createElementNS(SVG_NS, 'svg');
      addSvg.setAttribute('class', 'yt-nwl-ico yt-nwl-ico-add');
      addSvg.setAttribute('viewBox', '0 0 24 24');
      addSvg.setAttribute('width', '20');
      addSvg.setAttribute('height', '20');
      addSvg.setAttribute('aria-hidden', 'true');
      const addPath = doc.createElementNS(SVG_NS, 'path');
      addPath.setAttribute('d', CLOCK_PATH);
      addSvg.appendChild(addPath);

      const addedSvg = doc.createElementNS(SVG_NS, 'svg');
      addedSvg.setAttribute('class', 'yt-nwl-ico yt-nwl-ico-added');
      addedSvg.setAttribute('viewBox', '0 0 24 24');
      addedSvg.setAttribute('width', '20');
      addedSvg.setAttribute('height', '20');
      addedSvg.setAttribute('aria-hidden', 'true');
      const addedPath = doc.createElementNS(SVG_NS, 'path');
      addedPath.setAttribute('d', CHECK_PATH);
      addedSvg.appendChild(addedPath);

      btn.appendChild(addSvg);
      btn.appendChild(addedSvg);

      templateBtn = btn;
      return templateBtn;
    }

    /**
     * Updates button visual/ARIA state only when it actually changes.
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
     * @param {Element} node
     * @param {Element} btn
     * @param {boolean} active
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

    /**
     * Injects or syncs the Watch Later button on a single notification node.
     * @param {Element} node
     * @param {boolean} allowRetry
     */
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

      // Narrow the MutationObserver from ytd-popup-container down to the
      // notification menu itself, and bind auto-disconnect on dropdown close.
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
     * Dispatches YouTube's native yt-service-request to add/remove Watch Later.
     * @param {string} videoId
     * @param {boolean} remove
     * @returns {boolean}
     */
    function dispatchWatchLater(videoId, remove) {
      if (!ytdApp || !ytdApp.isConnected) {
        ytdApp = doc.querySelector('ytd-app');
      }
      if (!ytdApp) return false;

      const payload = createWatchLaterPayload(videoId, remove);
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

    /**
     * Synchronizes any duplicate notification rows pointing to the same videoId.
     * @param {string} videoId
     * @param {boolean} isAdded
     */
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

    /**
     * Single delegated click handler on ytd-popup-container for all injected buttons.
     * Reads the live videoId from the enclosing notification row to stay immune to
     * Polymer element recycling.
     * @param {MouseEvent} event
     */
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

    /**
     * Disconnects all MutationObservers when the notification dropdown closes
     * so idle CPU usage during normal YouTube browsing is strictly 0.
     */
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

    /**
     * Narrows the active MutationObserver from ytd-popup-container down to the
     * notification menu itself, and watches its enclosing tp-yt-iron-dropdown
     * for close so we disconnect immediately upon dismissal.
     * @param {Element} sampleNotification
     */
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

    /**
     * Activates scoped observation when the user opens the notification drawer.
     */
    function activate() {
      // If already actively observing an open notification dropdown, let
      // dropdownObserver handle dismissal cleanly without resetting state.
      if (listObserver && observedDropdown && dropdownWasVisible) return;

      const container = ensurePopupContainer();
      if (!container) return;

      // Always scan existing notifications (re-syncs states if Polymer recycled items).
      scanContainer(container);

      if (!listObserver) {
        listObserver = new win.MutationObserver(onMutations);
        observedTarget = container;
        listObserver.observe(container, { childList: true, subtree: true });
      }

      // Safety timeout: if the bell click closed the drawer or no visible
      // notification dropdown appeared within 5s, auto-disconnect observers.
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

    /**
     * Single passive delegated listener on document — the ONLY listener active
     * during normal YouTube browsing.
     * @param {MouseEvent} event
     */
    function onDocumentClick(event) {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      if (!target.closest(BELL_SELECTOR)) return;
      activate();
    }

    doc.addEventListener('click', onDocumentClick, {
      capture: true,
      passive: true,
    });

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

    return {
      activate,
      deactivate,
      isObserving: () => listObserver !== null,
      getObservedTarget: () => observedTarget,
      getAddedVideos: () => addedVideos,
      destroy: () => {
        deactivate();
        doc.removeEventListener('click', onDocumentClick, true);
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
      extractVideoIdFromHref,
      extractVideoId,
      createWatchLaterPayload,
      isNotificationNode,
      isDropdownHidden,
      initExtension,
    };
  } else if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    initExtension(document, window);
  }
})();
