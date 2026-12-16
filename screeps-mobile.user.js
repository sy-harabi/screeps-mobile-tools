// ==UserScript==
// @name         Screeps Mobile UX
// @namespace    harabi.screeps.mobile
// @version      0.10.2
// @description  Mobile UX fixes for screeps.com: room-edge navigation, map touch controls, visible navbar status, spaced room controls, touch resize, same-tile picker, larger UI.
// @author       sy-harabi
// @license      MIT
// @match        https://screeps.com/*
// @run-at       document-idle
// @grant        none
// @homepageURL  https://github.com/sy-harabi/screeps-mobile-tools
// @supportURL   https://github.com/sy-harabi/screeps-mobile-tools/issues
// @downloadURL  https://raw.githubusercontent.com/sy-harabi/screeps-mobile-tools/main/screeps-mobile.user.js
// @updateURL    https://raw.githubusercontent.com/sy-harabi/screeps-mobile-tools/main/screeps-mobile.meta.js
// ==/UserScript==

/*
 * Room/legacy UI: build.min.js (2026-07). World map: app2/main.js (2026-12).
 * Facts this script relies on (verified in the served bundle/templates):
 *  - Same-tile picker: `.view-popup` (ViewPopup controller) already lists all
 *    objects on a clicked tile when there is more than one; it is just too
 *    small on phones and can open off-screen. We restyle and clamp it.
 *  - Panel resize: `.editor-panel .resize-handle` + appResizePanelHandle
 *    directive, which listens to mousedown/mousemove/mouseup only. We bridge
 *    touch events to synthetic mouse events. Height persists to localStorage
 *    ("game.editor.height") via the client's own code.
 *  - Panel presets: the appResizePanel controller (on `.game-switch-container`)
 *    exposes setHeight()/toggle(); double-tapping the handle cycles presets.
 *  - Navbar: the resources, CPU, and profile indicators remain visible on
 *    touch devices so mobile users retain access to account status. The room
 *    view's `.left-controls` are offset by one 42px navbar row to clear it.
 */

(function () {
  "use strict";

  var SM_VERSION = "0.10.2";

  var CONFIG = {
    touchOnly: true,
    heightPresets: [0.35, 0.6, 0.85],
    doubleTapMs: 400,
    autoViewport: true,
    viewportRatio: 1.4,
    viewportWidth: 570,
    uiScale: 1,
    lockZoom: true,
    pinchZoomMap: true,
    pinchStepPx: 28,
    wheelDelta: 100,
    invertPinch: false,
    popupPicker: true,
    coordPicker: false,
    roomTapThreshold: 12,
    worldMapPan: true,
    worldMapPanThreshold: 5,
    newMapGestures: true,
    newMapPinchRatio: 1.05,
    newMapLongPressMs: 500,
    newMapInspectSlop: 12,
    sizeControl: true,
    sizeControlRight: 52,
    sizeControlBottom: 8,
    mapDefaultToggle: true,
    roomEdgeNav: true,
    roomEdgeMargin: 4,
  };

  if (
    CONFIG.touchOnly &&
    window.matchMedia &&
    !window.matchMedia("(pointer: coarse)").matches
  ) {
    return;
  }

  var mq = CONFIG.touchOnly ? "@media (pointer: coarse)" : "@media all";
  var css =
    mq +
    " {\n" +
    "header.navbar .navbar-profile .username { display:inline-block;max-width:8em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle;}\n" +
    "section.room .left-controls, section.room .right-top-controls { margin-top:var(--sm-navbar-clearance,42px)!important;}\n" +
    "section.room .room-controls { box-sizing:border-box;padding-right:210px;margin-top:var(--sm-navbar-clearance,42px);}\n" +
    "section.room:has(> aside.collapsed) > .room-controls { padding-right:0;}\n" +
    "html.sm-room-touch-pending .view-popup, html.sm-room-touch-pending #sm-tile-picker { visibility:hidden!important;}\n" +
    ".view-popup { min-width:230px;z-index:100!important;}\n" +
    ".view-popup ul li { padding:14px 20px!important;font-size:20px!important;line-height:1.25;color:#ddd;}\n" +
    ".editor-panel .resize-handle::after { content:'⇕';position:absolute;top:1px;right:122px;width:40px;height:20px;line-height:20px;text-align:center;font-size:16px;color:rgba(255,255,255,.62);background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.22);border-radius:11px;pointer-events:none;}\n" +
    "section.room .left-controls .zoom-controls .md-button { width:40px;height:40px;line-height:40px;}\n" +
    (CONFIG.uiScale !== 1
      ? ".editor-panel .tab-content .tab-pane:not(:first-child), section.room aside .aside-content { zoom:" + CONFIG.uiScale + ";}\n"
      : "") +
    (CONFIG.newMapGestures
      ? "app-world-map-map,app-world-map-map canvas { touch-action:none!important;}\n"
      : "") +
    "}";

  var style = document.createElement("style");
  style.id = "screeps-mobile-ux-css";
  style.textContent = css;
  document.head.appendChild(style);

  var NAVBAR_CLEARANCE_VAR = "--sm-navbar-clearance";
  var NAVBAR_STATUS_SELECTORS = [".navbar-profile", ".navbar-resources", ".navbar-sysbar"];
  var smNavbarClearanceFrame = null;
  var smNavbarResizeObserver = null;

  function smNavbarClearanceForBottoms(roomTop, bottoms) {
    var top = Number(roomTop);
    if (!isFinite(top)) top = 42;
    var lowest = top;
    (bottoms || []).forEach(function (bottom) {
      var value = Number(bottom);
      if (isFinite(value) && value > lowest) lowest = value;
    });
    return Math.max(0, Math.ceil(lowest - top));
  }

  function smUpdateNavbarClearance() {
    smNavbarClearanceFrame = null;
    var room = document.querySelector("section.room");
    var header = document.querySelector("header.navbar");
    if (!room || !header) return;
    var bottoms = [];
    var headerRect = header.getBoundingClientRect();
    if (headerRect.width && headerRect.height) bottoms.push(headerRect.bottom);
    NAVBAR_STATUS_SELECTORS.forEach(function (selector) {
      var el = header.querySelector(selector);
      if (!el) return;
      var r = el.getBoundingClientRect();
      if (r.width && r.height) bottoms.push(r.bottom);
    });
    var roomTop = room.getBoundingClientRect().top;
    room.style.setProperty(NAVBAR_CLEARANCE_VAR, smNavbarClearanceForBottoms(roomTop, bottoms) + "px");
  }

  function smScheduleNavbarClearance() {
    if (smNavbarClearanceFrame != null) cancelAnimationFrame(smNavbarClearanceFrame);
    smNavbarClearanceFrame = requestAnimationFrame(smUpdateNavbarClearance);
  }

  function smObserveNavbarLayout() {
    if (smNavbarResizeObserver) smNavbarResizeObserver.disconnect();
    if (typeof ResizeObserver === "function") {
      smNavbarResizeObserver = new ResizeObserver(smScheduleNavbarClearance);
      var header = document.querySelector("header.navbar");
      if (header) {
        smNavbarResizeObserver.observe(header);
        NAVBAR_STATUS_SELECTORS.forEach(function (selector) {
          var el = header.querySelector(selector);
          if (el) smNavbarResizeObserver.observe(el);
        });
      }
    }
    smScheduleNavbarClearance();
  }

  window.addEventListener("resize", smScheduleNavbarClearance);
  window.addEventListener("orientationchange", smScheduleNavbarClearance);
  window.addEventListener("hashchange", smScheduleNavbarClearance);
  smObserveNavbarLayout();
  setTimeout(smObserveNavbarLayout, 500);

  var SIZE_LS_KEY = "sm.viewportWidth";
  function smClampWidth(w) { return Math.max(427, Math.min(1280, Math.round(w))); }
  function smAutoWidthForScreen(screenWidth, ratio, fallbackWidth) {
    var sw = Number(screenWidth), r = Number(ratio), fallback = Number(fallbackWidth);
    if (!isFinite(fallback) || fallback <= 0) fallback = 1280;
    if (!isFinite(sw) || sw <= 0 || !isFinite(r) || r <= 0) return smClampWidth(fallback);
    return smClampWidth(sw * r);
  }
  function smScreenWidth() {
    try {
      var w = Number(window.screen && window.screen.width);
      return isFinite(w) && w > 0 ? w : null;
    } catch (e) { return null; }
  }
  function smDefaultWidth() {
    var fallback = CONFIG.viewportWidth || 1280;
    return CONFIG.autoViewport ? smAutoWidthForScreen(smScreenWidth(), CONFIG.viewportRatio, fallback) : smClampWidth(fallback);
  }
  function smChooseWidth(savedWidth, defaultWidth) { return savedWidth != null ? savedWidth : defaultWidth; }
  function smSavedWidth() {
    try {
      var v = parseInt(localStorage.getItem(SIZE_LS_KEY), 10);
      if (v >= 427 && v <= 1280) return v;
    } catch (e) {}
    return null;
  }
  function smCurrentWidth() { return smChooseWidth(smSavedWidth(), smDefaultWidth()); }
  function smClearSavedWidth() { try { localStorage.removeItem(SIZE_LS_KEY); } catch (e) {} }
  function smResetViewport() { smClearSavedWidth(); smApplyViewport(smDefaultWidth(), false); }
  function smApplyViewport(width, persist) {
    var meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    meta.setAttribute("content", "width=" + width + (CONFIG.lockZoom ? ",user-scalable=no" : ""));
    if (persist) try { localStorage.setItem(SIZE_LS_KEY, String(width)); } catch (e) {}
    smRefreshSizeLabel();
    smScheduleNavbarClearance();
  }
  function smRefreshSizeLabel() {
    var label = document.getElementById("sm-size-label");
    if (label) label.textContent = (1280 / smCurrentWidth()).toFixed(1) + "×";
  }
  if (CONFIG.autoViewport || CONFIG.viewportWidth || smSavedWidth() != null) smApplyViewport(smCurrentWidth(), false);

  var smOrientationTimer = null;
  function smRefreshAutoViewport() {
    if (!CONFIG.autoViewport || smSavedWidth() != null) return;
    smApplyViewport(smDefaultWidth(), false);
  }
  function smScheduleAutoViewport() {
    if (smOrientationTimer != null) clearTimeout(smOrientationTimer);
    smOrientationTimer = setTimeout(smRefreshAutoViewport, 200);
  }
  window.addEventListener("orientationchange", smScheduleAutoViewport);
  if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
    window.screen.orientation.addEventListener("change", smScheduleAutoViewport);
  }

  var drag = null, lastTapTime = 0, presetIdx = -1;
  function fireMouse(type, target, touch) {
    target.dispatchEvent(new MouseEvent(type, { bubbles:true, cancelable:true, view:window, button:0, clientX:touch ? touch.clientX : 0, clientY:touch ? touch.clientY : 0 }));
  }
  document.addEventListener("touchstart", function (e) {
    var handle = e.target.closest && e.target.closest(".editor-panel .resize-handle");
    if (!handle || e.touches.length !== 1) return;
    e.preventDefault(); drag = { moved:false }; fireMouse("mousedown", handle, e.touches[0]);
  }, { passive:false, capture:true });
  document.addEventListener("touchmove", function (e) {
    if (!drag) return; e.preventDefault(); drag.moved = true; fireMouse("mousemove", document.documentElement, e.touches[0]);
  }, { passive:false, capture:true });
  function endDrag(e) {
    if (!drag) return;
    fireMouse("mouseup", document.documentElement, e.changedTouches[0]);
    var wasTap = !drag.moved; drag = null;
    if (wasTap) {
      var now = e.timeStamp;
      if (now - lastTapTime < CONFIG.doubleTapMs) { lastTapTime = 0; cyclePreset(); }
      else lastTapTime = now;
    }
  }
  document.addEventListener("touchend", endDrag, { passive:false, capture:true });
  document.addEventListener("touchcancel", endDrag, { passive:false, capture:true });

  function panelCtrl() {
    if (!window.angular) return null;
    var containers = document.querySelectorAll(".game-switch-container");
    for (var i = 0; i < containers.length; i++) {
      var ctrl = window.angular.element(containers[i]).controller("appResizePanel");
      if (ctrl) return { ctrl:ctrl, el:containers[i] };
    }
    return null;
  }
  function cyclePreset() {
    var found = panelCtrl(); if (!found) return;
    presetIdx = (presetIdx + 1) % CONFIG.heightPresets.length;
    var h = Math.round(window.innerHeight * CONFIG.heightPresets[presetIdx]);
    var scope = window.angular.element(found.el).scope();
    var apply = function () { found.ctrl.toggle(false); found.ctrl.setHeight(h); };
    if (scope && scope.$applyAsync) scope.$applyAsync(apply); else apply();
  }

  function clampIntoView(el) {
    requestAnimationFrame(function () {
      var r = el.getBoundingClientRect(); if (!r.width) return;
      var scaleX = el.offsetWidth ? r.width / el.offsetWidth : 1;
      var scaleY = el.offsetHeight ? r.height / el.offsetHeight : 1;
      var vv = window.visualViewport;
      var b = vv ? { left:vv.offsetLeft, top:vv.offsetTop, right:vv.offsetLeft + vv.width, bottom:vv.offsetTop + vv.height } : { left:0, top:0, right:window.innerWidth, bottom:window.innerHeight };
      var dx = 0, dy = 0;
      if (r.right > b.right) dx = b.right - r.right;
      if (r.left + dx < b.left) dx = b.left - r.left;
      if (r.bottom > b.bottom) dy = b.bottom - r.bottom;
      if (r.top + dy < b.top) dy = b.top - r.top;
      if (dx) el.style.marginLeft = dx / scaleX + "px";
      if (dy) el.style.marginTop = dy / scaleY + "px";
    });
  }

  var pickerInfo = { lastTile:"-", lastStack:-1 };
  var roomTap = null;
  var ROOM_TOUCH_PENDING_CLASS = "sm-room-touch-pending";
  var activePopup = null;

  function getRoomScope() {
    var el = document.querySelector("section.room");
    var s = el && window.angular && window.angular.element(el).scope();
    return s && s.Room ? s : null;
  }
  function sameSelectedObject(a, b) {
    if (a === b) return true;
    return !!(a && b && a._id && b._id && a._id === b._id);
  }
  function setRoomSelection(scope, obj) {
    if (!scope || !scope.Room) return;
    var selected = obj || null;
    scope.Room.selectedObject = selected;
    if (scope.$root && scope.$root.$broadcast) {
      if (scope.$root.$$phase) scope.$root.$broadcast("roomObjectSelected", selected);
      else if (scope.$root.$evalAsync) scope.$root.$evalAsync(function () { scope.$root.$broadcast("roomObjectSelected", selected); });
    }
  }

  function installRoomSelectionGate(tap, scope) {
    if (!tap || !scope || !scope.Room) return false;
    var room = scope.Room, descriptor = null;
    try {
      descriptor = Object.getOwnPropertyDescriptor(room, "selectedObject") || null;
      if (descriptor && descriptor.configurable === false) return false;
    } catch (e) { return false; }
    var root = scope.$root || null;
    var gate = { room:room, descriptor:descriptor, hadOwn:!!descriptor, previous:tap.previousSelected, root:root, originalBroadcast:root && typeof root.$broadcast === "function" ? root.$broadcast : null, broadcastWrapper:null };
    try {
      Object.defineProperty(room, "selectedObject", {
        configurable:true,
        enumerable:descriptor ? descriptor.enumerable : true,
        get:function () { return gate.previous; },
        set:function (value) { tap.candidateSelected = value || null; tap.hasCandidate = true; },
      });
    } catch (e) { return false; }
    if (gate.originalBroadcast) {
      gate.broadcastWrapper = function (name) {
        if (roomTap === tap && name === "roomObjectSelected") {
          if (arguments.length > 1) { tap.candidateSelected = arguments[1] || null; tap.hasCandidate = true; }
          return { name:name, targetScope:root, currentScope:null, defaultPrevented:false, preventDefault:function () { this.defaultPrevented = true; } };
        }
        return gate.originalBroadcast.apply(this, arguments);
      };
      try { root.$broadcast = gate.broadcastWrapper; } catch (e) { gate.broadcastWrapper = null; }
    }
    tap.selectionGate = gate;
    return true;
  }

  function releaseRoomSelectionGate(tap, commit) {
    var gate = tap && tap.selectionGate; if (!gate) return false;
    tap.selectionGate = null;
    if (gate.root && gate.broadcastWrapper && gate.root.$broadcast === gate.broadcastWrapper) {
      try { gate.root.$broadcast = gate.originalBroadcast; } catch (e) {}
    }
    try {
      if (gate.hadOwn) Object.defineProperty(gate.room, "selectedObject", gate.descriptor);
      else delete gate.room.selectedObject;
    } catch (e) {
      try { Object.defineProperty(gate.room, "selectedObject", { configurable:true, enumerable:true, writable:true, value:tap.previousSelected }); } catch (ignored) {}
    }
    var scope = getRoomScope();
    if (!scope || scope.Room !== gate.room) return true;
    if (commit && tap.hasCandidate) setRoomSelection(scope, tap.candidateSelected);
    else if (!sameSelectedObject(scope.Room.selectedObject, tap.previousSelected)) setRoomSelection(scope, tap.previousSelected);
    return true;
  }

  function sampleNativeRoomSelection(tap) {
    if (!tap || roomTap !== tap || tap.cancelled || tap.selectionGate) return;
    var scope = getRoomScope(); if (!scope) return;
    var current = scope.Room.selectedObject || null;
    if (sameSelectedObject(current, tap.previousSelected)) return;
    tap.candidateSelected = current; tap.hasCandidate = true;
    setRoomSelection(scope, tap.previousSelected);
  }

  function hideSheet() {
    var el = document.getElementById("sm-tile-picker");
    if (el) el.remove();
  }
  function dismissPopup() {
    hideSheet();
    if (activePopup && activePopup.parentNode) activePopup.remove();
    activePopup = null;
  }
  function popupLis(pop) { return Array.prototype.slice.call(pop.querySelectorAll("ul li")); }
  function clickLi(li) {
    ["mousedown", "mouseup", "click"].forEach(function (type) {
      li.dispatchEvent(new MouseEvent(type, { bubbles:true, cancelable:true, view:window, button:0 }));
    });
  }
  function mirrorPopupToSheet(pop) {
    var tries = 0;
    (function attempt() {
      var items = popupLis(pop);
      pickerInfo.lastStack = items.length;
      if (items.length >= 2) {
        activePopup = pop;
        pop.style.visibility = "hidden";
        renderSheetFromLis(items);
      } else if (items.length === 0 && tries++ < 3 && pop.parentNode) requestAnimationFrame(attempt);
    })();
  }

  function scheduleNativePopupCheck(tap) {
    var previousPopup = tap && tap.previousPopup;
    var tries = 0;
    function finish(pop) {
      if (pop) {
        if (previousPopup && previousPopup !== pop && previousPopup.parentNode) previousPopup.remove();
        clampIntoView(pop);
        if (CONFIG.popupPicker) mirrorPopupToSheet(pop);
        return;
      }
      var scope = getRoomScope();
      var unchanged = scope && sameSelectedObject(scope.Room.selectedObject, tap.previousSelected);
      if (previousPopup && previousPopup.parentNode && unchanged) {
        clampIntoView(previousPopup);
        if (CONFIG.popupPicker) mirrorPopupToSheet(previousPopup);
      } else {
        if (previousPopup && previousPopup.parentNode) previousPopup.remove();
        if (activePopup === previousPopup) activePopup = null;
        hideSheet();
      }
    }
    function check() {
      var pops = document.querySelectorAll(".view-popup");
      var fresh = null;
      for (var i = 0; i < pops.length; i++) {
        if (pops[i] !== previousPopup) { fresh = pops[i]; break; }
      }
      if (fresh) { finish(fresh); return; }
      if (tries++ < 3) requestAnimationFrame(check);
      else finish(null);
    }
    requestAnimationFrame(check);
  }

  function cancelRoomSelection(tap, reason) {
    if (!tap) return;
    tap.moved = true; tap.cancelled = true; pickerInfo.lastRoomTap = reason || "cancel";
    if (!tap.selectionGate) {
      var scope = getRoomScope();
      if (scope && !sameSelectedObject(scope.Room.selectedObject, tap.previousSelected)) setRoomSelection(scope, tap.previousSelected);
    }
    dismissPopup();
  }

  function scheduleRoomTouchFinalize(tap, commit) {
    if (!tap || tap.finalizeScheduled) return;
    tap.finalizeScheduled = true;
    var finish = function () {
      if (roomTap !== tap) return;
      if (!tap.selectionGate && !tap.cancelled) sampleNativeRoomSelection(tap);
      roomTap = null;
      document.documentElement.classList.remove(ROOM_TOUCH_PENDING_CLASS);
      if (tap.selectionGate) releaseRoomSelectionGate(tap, commit);
      else if (commit) {
        var scopeCommit = getRoomScope();
        if (scopeCommit && tap.hasCandidate) setRoomSelection(scopeCommit, tap.candidateSelected);
      } else {
        var scopeCancelled = getRoomScope();
        if (scopeCancelled && !sameSelectedObject(scopeCancelled.Room.selectedObject, tap.previousSelected)) setRoomSelection(scopeCancelled, tap.previousSelected);
      }
      if (commit) scheduleNativePopupCheck(tap); else dismissPopup();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(finish);
    else if (typeof Promise === "function") Promise.resolve().then(finish);
    else setTimeout(finish, 0);
  }

  function objectsAt(scope, x, y) {
    var Room = scope.Room;
    return [].concat(Room.objects || [], Room.flags || []).filter(function (o) {
      return o && !o.temp && o.x === x && o.y === y && !(o.type === "creep" && o.spawning) && o.type !== "wall" && o.type !== "swamp" && o.type !== "exit";
    });
  }

  document.addEventListener("touchstart", function (e) {
    if (e.touches.length !== 1) { if (roomTap) cancelRoomSelection(roomTap, "multitouch"); return; }
    if (!(e.target.closest && e.target.closest(".cursor-layer"))) return;
    var scope = getRoomScope(); if (!scope) return;
    var action = scope.Room.selectedAction && scope.Room.selectedAction.action;
    if (action && action !== "view") return;

    var previousPopup = activePopup && activePopup.parentNode ? activePopup : document.querySelector(".view-popup");
    hideSheet();
    if (previousPopup) previousPopup.style.visibility = "hidden";

    var t = e.touches[0];
    var tap = {
      x:t.clientX, y:t.clientY, moved:false, cancelled:false,
      previousSelected:scope.Room.selectedObject || null,
      candidateSelected:null, hasCandidate:false, selectionGate:null,
      finalizeScheduled:false, previousPopup:previousPopup || null,
    };
    roomTap = tap;
    document.documentElement.classList.add(ROOM_TOUCH_PENDING_CLASS);
    if (!installRoomSelectionGate(tap, scope)) {
      var sample = function () { sampleNativeRoomSelection(tap); };
      if (typeof queueMicrotask === "function") queueMicrotask(sample);
      else if (typeof Promise === "function") Promise.resolve().then(sample);
      else setTimeout(sample, 0);
      requestAnimationFrame(sample);
    }
  }, { passive:true, capture:true });

  document.addEventListener("touchmove", function (e) {
    if (!roomTap) return;
    if (e.touches.length !== 1) { cancelRoomSelection(roomTap, "pinch"); return; }
    var t = e.touches[0];
    if (Math.abs(t.clientX - roomTap.x) > CONFIG.roomTapThreshold || Math.abs(t.clientY - roomTap.y) > CONFIG.roomTapThreshold) cancelRoomSelection(roomTap, "pan");
  }, { passive:true, capture:true });

  document.addEventListener("touchend", function (e) {
    var tap = roomTap; if (!tap) return;
    if (!tap.selectionGate && !tap.cancelled) sampleNativeRoomSelection(tap);
    if (tap.cancelled && e.touches && e.touches.length > 0) return;
    var wasTap = !tap.moved && !tap.cancelled && e.changedTouches.length === 1 && (!e.touches || e.touches.length === 0);
    pickerInfo.lastRoomTap = wasTap ? "tap" : pickerInfo.lastRoomTap || "cancel";
    scheduleRoomTouchFinalize(tap, wasTap);
    if (!wasTap || !CONFIG.coordPicker) return;
    var layer = e.target.closest && e.target.closest(".cursor-layer");
    var scope = getRoomScope(); if (!layer || !scope) return;
    var action = scope.Room.selectedAction && scope.Room.selectedAction.action;
    if (action && action !== "view") return;
    var r = layer.getBoundingClientRect(); if (!r.width || !r.height) return;
    var t = e.changedTouches[0];
    var tx = Math.floor(((t.clientX - r.left) / r.width) * 50);
    var ty = Math.floor(((t.clientY - r.top) / r.height) * 50);
    if (tx < 0 || tx > 49 || ty < 0 || ty > 49) return;
    setTimeout(function () { maybeShowSheet(tx, ty); }, 150);
  }, { passive:true, capture:true });

  document.addEventListener("touchcancel", function (e) {
    var tap = roomTap; if (!tap) return;
    cancelRoomSelection(tap, "touchcancel");
    if (e.touches && e.touches.length > 0) return;
    scheduleRoomTouchFinalize(tap, false);
  }, { passive:true, capture:true });

  function maybeShowSheet(x, y) {
    var scope = getRoomScope(); pickerInfo.lastTile = x + "," + y;
    if (!scope) { pickerInfo.lastStack = -1; hideSheet(); return; }
    var objs = objectsAt(scope, x, y); pickerInfo.lastStack = objs.length;
    if (objs.length < 2) { hideSheet(); return; }
    renderSheet(scope, objs, x, y);
  }
  function objLabel(o) {
    var label = o.type === "energy" ? "resource" : o.type;
    if (o.name && o.type !== "controller") {
      var name = String(o.name); if (name.length > 14) name = name.slice(0, 13) + "…";
      label += " " + name;
    }
    return label;
  }
  function renderSheet(scope, objs, x, y) {
    hideSheet();
    var vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    var fs = Math.max(14, Math.round(vw / 34));
    var wrap = document.createElement("div"); wrap.id = "sm-tile-picker";
    wrap.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:9998;display:flex;align-items:stretch;gap:8px;padding:10px;background:rgba(22,22,22,.96);border-top:1px solid #555;overflow-x:auto;-webkit-overflow-scrolling:touch;font-size:" + fs + "px;";
    var title = document.createElement("div"); title.textContent = x + "," + y; title.style.cssText = "flex:0 0 auto;align-self:center;color:#888;padding:0 4px;font-size:.75em;"; wrap.appendChild(title);
    var selectedId = scope.Room.selectedObject && scope.Room.selectedObject._id;
    objs.forEach(function (o) {
      var btn = document.createElement("button"); btn.textContent = objLabel(o);
      var active = o._id && o._id === selectedId;
      btn.style.cssText = "flex:0 0 auto;padding:.55em .9em;font-size:1em;color:#eee;border-radius:6px;white-space:nowrap;" + (active ? "background:#2e3550;border:1px solid #6374d0;" : "background:#3a3a3a;border:1px solid #666;");
      btn.addEventListener("click", function () {
        scope.$applyAsync(function () { scope.Room.selectedObject = o; if (scope.$root) scope.$root.$broadcast("roomObjectSelected", o); });
        renderSheet(scope, objs, x, y);
      });
      wrap.appendChild(btn);
    });
    var close = document.createElement("button"); close.textContent = "✕"; close.style.cssText = "flex:0 0 auto;padding:.55em .9em;font-size:1em;color:#aaa;background:transparent;border:1px solid #555;border-radius:6px;margin-left:auto;"; close.addEventListener("click", hideSheet); wrap.appendChild(close);
    document.body.appendChild(wrap); pinToVisualBottom(wrap);
  }

  function renderSheetFromLis(items) {
    hideSheet();
    var vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    var fs = Math.max(14, Math.round(vw / 34));
    var wrap = document.createElement("div"); wrap.id = "sm-tile-picker";
    wrap.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:9998;display:flex;align-items:stretch;gap:8px;padding:10px;background:rgba(22,22,22,.96);border-top:1px solid #555;overflow-x:auto;-webkit-overflow-scrolling:touch;font-size:" + fs + "px;";
    items.forEach(function (li) {
      var label = (li.textContent || "").replace(/\s+/g, " ").trim() || "object";
      var btn = document.createElement("button"); btn.textContent = label;
      btn.style.cssText = "flex:0 0 auto;padding:.55em .9em;font-size:1em;color:#eee;border-radius:6px;white-space:nowrap;background:#3a3a3a;border:1px solid #666;";
      btn.addEventListener("click", function () { clickLi(li); dismissPopup(); });
      wrap.appendChild(btn);
    });
    var close = document.createElement("button"); close.textContent = "✕"; close.style.cssText = "flex:0 0 auto;padding:.55em .9em;font-size:1em;color:#aaa;background:transparent;border:1px solid #555;border-radius:6px;margin-left:auto;"; close.addEventListener("click", dismissPopup); wrap.appendChild(close);
    document.body.appendChild(wrap); pinToVisualBottom(wrap);
  }

  function zoomFactor() { var vv = window.visualViewport; return vv ? window.innerWidth / vv.width : 1; }
  function pinToVisualBottom(el) {
    var vv = window.visualViewport; if (!vv) return;
    el.style.left = vv.offsetLeft + "px"; el.style.right = "auto"; el.style.width = vv.width + "px"; el.style.bottom = "auto"; el.style.top = vv.offsetTop + vv.height - el.offsetHeight + "px";
  }
  if (window.visualViewport) {
    var onVvChange = function () { var sheet = document.getElementById("sm-tile-picker"); if (sheet) pinToVisualBottom(sheet); };
    window.visualViewport.addEventListener("scroll", onVvChange);
    window.visualViewport.addEventListener("resize", onVvChange);
  }

  var MAP_ZOOM_SEL = "section.room .game-field-container, section.world-map .map-container";
  var pinch = null; pickerInfo.lastPinch = "-";
  function touchDist(a, b) { return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); }
  function fireWheel(x, y, deltaY) {
    var target = document.elementFromPoint(x, y) || document.querySelector(MAP_ZOOM_SEL); if (!target) return;
    target.dispatchEvent(new WheelEvent("wheel", { bubbles:true, cancelable:true, view:window, clientX:x, clientY:y, deltaX:0, deltaY:deltaY, deltaMode:0 }));
  }
  document.addEventListener("touchstart", function (e) {
    if (!CONFIG.pinchZoomMap) return;
    if (e.touches.length !== 2) { pinch = null; return; }
    if (!(e.target.closest && e.target.closest(MAP_ZOOM_SEL))) return;
    pinch = { d:touchDist(e.touches[0], e.touches[1]), accum:0 }; e.preventDefault(); e.stopPropagation();
  }, { capture:true, passive:false });
  document.addEventListener("touchmove", function (e) {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault(); e.stopPropagation();
    var a=e.touches[0], b=e.touches[1], nd=touchDist(a,b), cx=(a.clientX+b.clientX)/2, cy=(a.clientY+b.clientY)/2;
    pinch.accum += nd - pinch.d; pinch.d = nd; pickerInfo.lastPinch = Math.round(nd) + "px acc=" + Math.round(pinch.accum);
    var step = CONFIG.pinchStepPx;
    while (Math.abs(pinch.accum) >= step) {
      var zoomIn = pinch.accum > 0; pinch.accum += zoomIn ? -step : step;
      var dir = zoomIn ? -1 : 1; if (CONFIG.invertPinch) dir = -dir;
      fireWheel(cx, cy, dir * CONFIG.wheelDelta);
    }
  }, { capture:true, passive:false });
  function endPinch(e) { if (!pinch) return; if (!e.touches || e.touches.length < 2) pinch = null; }
  document.addEventListener("touchend", endPinch, { capture:true, passive:true });
  document.addEventListener("touchcancel", endPinch, { capture:true, passive:true });

  var WORLD_MAP_SEL = "section.world-map .map-container";
  var wmPan = null;
  function worldMapMouseTarget(touch, fallback) {
    if (!touch) return fallback;
    var hit = document.elementFromPoint(touch.clientX, touch.clientY);
    return hit && hit.closest && hit.closest(WORLD_MAP_SEL) ? hit : fallback;
  }
  function worldMapTargetDesc(el) {
    if (!el) return "(none)";
    var cls = typeof el.className === "string" && el.className.trim()
      ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".")
      : "";
    return el.tagName.toLowerCase() + cls;
  }
  document.addEventListener("touchstart", function (e) {
    if (!CONFIG.worldMapPan) return;
    if (e.touches.length !== 1) { if (wmPan) { fireMouse("mouseup", wmPan.target, e.touches[0] || wmPan.last); wmPan = null; } return; }
    if (!(e.target.closest && e.target.closest(WORLD_MAP_SEL))) return;
    var t=e.touches[0], target=worldMapMouseTarget(t,e.target);
    wmPan={target:target,x:t.clientX,y:t.clientY,moved:false,last:t};
    e.preventDefault();
    fireMouse("mousemove", target, t);
    fireMouse("mousedown", target, t);
  }, { capture:true, passive:false });
  document.addEventListener("touchmove", function (e) {
    if (!wmPan || e.touches.length !== 1) return;
    var t=e.touches[0]; wmPan.last=t;
    if (Math.abs(t.clientX-wmPan.x)>CONFIG.worldMapPanThreshold || Math.abs(t.clientY-wmPan.y)>CONFIG.worldMapPanThreshold) wmPan.moved=true;
    e.preventDefault(); fireMouse("mousemove", wmPan.target, t);
  }, { capture:true, passive:false });
  function endWmPan(e) {
    if (!wmPan) return;
    var t=e.changedTouches&&e.changedTouches[0], point=t||wmPan.last;
    if (wmPan.moved || e.type === "touchcancel") {
      fireMouse("mouseup", wmPan.target, point);
      pickerInfo.lastWmPan = e.type === "touchcancel" ? "cancel" : "drag";
    } else {
      var target=worldMapMouseTarget(point,wmPan.target);
      fireMouse("mousemove", target, point);
      fireMouse("mouseup", target, point);
      fireMouse("click", target, point);
      pickerInfo.lastWmPan = "tap at="+Math.round(point.clientX)+","+Math.round(point.clientY)+" target="+worldMapTargetDesc(target);
    }
    wmPan=null;
  }
  document.addEventListener("touchend", endWmPan, {capture:true,passive:true});
  document.addEventListener("touchcancel", endWmPan, {capture:true,passive:true});

  // The released WebGL map is normally #!/map (the two route names swap
  // when USE_LEGACY_WORLD_MAP is set). Detect the actual map surface instead.
  // The renderer exposes its container on the host under @screeps/map.
  var NEW_MAP_SEL = "app-world-map-map";
  var NEW_MAP_RENDERER_KEY = "@screeps/map";
  var newMapGesture = null;
  var newMapTooltip = null;
  var newMapHoverPrimed = new WeakSet();
  pickerInfo.lastNewMap = "-";

  function newMapRenderer(host) {
    var renderer = host && host[NEW_MAP_RENDERER_KEY];
    return renderer && renderer.size && typeof renderer.zoomAt === "function" ? renderer : null;
  }

  function newMapHost(target) {
    var host = target && target.closest && target.closest(NEW_MAP_SEL);
    return newMapRenderer(host) ? host : null;
  }

  function consumeMapTouch(e) {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
  }

  function newMapGestureValid(g) {
    return g.host.isConnected && newMapRenderer(g.host) === g.renderer;
  }

  // Use the renderer's mouse path for taps and drags. It already handles
  // scale-dependent movement, room hit-testing, bounds and redraws. Delay
  // mousedown until a drag or tap is confirmed so a pinch cannot open a room.
  function newMapMouse(g, type, point) {
    g.host.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window, button: 0,
      buttons: type === "mousedown" || type === "mousemove" && g.mode === "pan" ? 1 : 0,
      clientX: point.clientX, clientY: point.clientY
    }));
  }

  function cancelNewMapHold(g) {
    if (g.holdTimer != null) {
      clearTimeout(g.holdTimer);
      g.holdTimer = null;
    }
  }

  function dismissNewMapInfo() {
    var g = newMapTooltip;
    newMapTooltip = null;
    if (g && newMapGestureValid(g)) newMapMouse(g, "mouseout", g.last);
  }

  function showNewMapInfo(g) {
    if (!newMapGestureValid(g)) return;
    cancelNewMapHold(g);
    g.mode = "hold";
    newMapTooltip = g;
    var point = g.last;
    // MapComponent drops the first roomOver emission, and the renderer
    // deduplicates identical rooms. Seed one distinct room before the first
    // hover so even the first long press after loading shows the right data.
    // The native maximum room width is 250px (50 * 5).
    if (!newMapHoverPrimed.has(g.renderer)) {
      newMapHoverPrimed.add(g.renderer);
      var rect = g.host.getBoundingClientRect();
      var edge = point.clientX - rect.left > rect.width / 2 ? rect.left : rect.left + rect.width - 1;
      if (Math.abs(edge - point.clientX) <= 250) edge = point.clientX + 256;
      newMapMouse(g, "mousemove", {clientX: edge, clientY: point.clientY});
    }
    newMapMouse(g, "mousemove", point); // native room hit-test and stats
    newMapMouse(g, "mouseover", point); // native tooltip visibility
    // Recalculate the native tooltip position after its contents have rendered.
    requestAnimationFrame(function () {
      if (newMapTooltip === g && newMapGestureValid(g)) newMapMouse(g, "mousemove", g.last);
    });
    pickerInfo.lastNewMap = "long press";
  }

  function scheduleNewMapHold(g) {
    g.holdTimer = setTimeout(function () {
      g.holdTimer = null;
      if (newMapGesture === g && g.mode === "pending") showNewMapInfo(g);
    }, CONFIG.newMapLongPressMs);
  }

  function finishNewMapDrag(g) {
    if (g.mode === "pan" && newMapGestureValid(g)) {
      newMapMouse(g, "mouseup", g.last);
    }
  }

  function beginNewMapPinch(g, touches) {
    cancelNewMapHold(g);
    dismissNewMapInfo();
    finishNewMapDrag(g);
    g.mode = touches.length === 2 ? "pinch" : "blocked";
    g.distance = g.mode === "pinch" ? touchDist(touches[0], touches[1]) : 0;
    pickerInfo.lastNewMap = g.mode + " start";
  }

  function startNewMapTouch(e) {
    if (!CONFIG.newMapGestures) return;
    var g = newMapGesture;
    if (g && !newMapGestureValid(g)) { cancelNewMapHold(g); newMapGesture = g = null; }
    if (!g) {
      dismissNewMapInfo();
      var host = newMapHost(e.target);
      if (!host || !e.touches.length) return;
      g = newMapGesture = {
        host: host, renderer: newMapRenderer(host), mode: "pending",
        start: e.touches[0], last: e.touches[0], startedAt: e.timeStamp, holdTimer: null
      };
      if (e.touches.length === 1) scheduleNewMapHold(g);
    }
    consumeMapTouch(e);
    if (e.touches.length > 1) beginNewMapPinch(g, e.touches);
  }

  function moveNewMapTouch(e) {
    var g = newMapGesture;
    if (!g) return;
    if (!newMapGestureValid(g)) { cancelNewMapHold(g); newMapGesture = null; return; }
    consumeMapTouch(e);
    if (g.mode === "blocked") return;
    if (e.touches.length !== 1 && g.mode !== "pinch") beginNewMapPinch(g, e.touches);

    if (g.mode === "pinch") {
      if (e.touches.length !== 2) return;
      var a = e.touches[0], b = e.touches[1], distance = touchDist(a, b);
      if (!(distance > 0)) return;
      if (!(g.distance > 0)) { g.distance = distance; return; }
      var ratio = distance / g.distance;
      if (Math.abs(Math.log(ratio)) < Math.log(CONFIG.newMapPinchRatio)) return;
      var rect = g.host.getBoundingClientRect();
      var cursor = [(a.clientX + b.clientX) / 2 - rect.left, (a.clientY + b.clientY) / 2 - rect.top];
      // zoomAt accepts a multiplicative zoom ratio, not the 0–100 slider value.
      // It applies native zoom limits, animation and cursor anchoring.
      g.renderer.zoomAt(CONFIG.invertPinch ? 1 / ratio : ratio, cursor);
      g.distance = distance;
      pickerInfo.lastNewMap = "pinch ratio=" + ratio.toFixed(3);
      return;
    }

    if (e.touches.length !== 1) return;
    var t = e.touches[0];
    // A confirmed hold is an inspection gesture until the finger is lifted.
    // Do not reinterpret finger jitter as a drag. Sliding farther updates
    // the native hover target without moving the map or hiding the tooltip.
    if (g.mode === "hold") {
      if (Math.hypot(t.clientX - g.last.clientX, t.clientY - g.last.clientY) <= CONFIG.newMapInspectSlop) return;
      var bounds = g.host.getBoundingClientRect();
      if (t.clientX < bounds.left || t.clientY < bounds.top ||
          t.clientX >= bounds.left + bounds.width || t.clientY >= bounds.top + bounds.height) return;
      g.last = t;
      newMapMouse(g, "mousemove", t);
      pickerInfo.lastNewMap = "inspect slide";
      return;
    }
    if (g.mode === "pending") {
      if (Math.hypot(t.clientX - g.start.clientX, t.clientY - g.start.clientY) <= CONFIG.worldMapPanThreshold) {
        g.last = t;
        return;
      }
      cancelNewMapHold(g);
      dismissNewMapInfo();
      g.mode = "pan";
      newMapMouse(g, "mousedown", g.start);
      // Native drag tracking is pairwise: seed the first move at the start point.
      newMapMouse(g, "mousemove", g.start);
    }
    newMapMouse(g, "mousemove", t);
    g.last = t;
    pickerInfo.lastNewMap = "pan";
  }

  function endNewMapTouch(e) {
    var g = newMapGesture;
    if (!g) return;
    if (!newMapGestureValid(g)) { cancelNewMapHold(g); newMapGesture = null; return; }
    consumeMapTouch(e);
    cancelNewMapHold(g);
    if (e.type === "touchcancel" || e.touches.length) {
      dismissNewMapInfo();
      finishNewMapDrag(g);
      g.mode = "blocked"; // never turn a remaining pinch finger into a tap
      if (e.touches.length === 0) newMapGesture = null;
      pickerInfo.lastNewMap = "cancel/multitouch end";
      return;
    }
    newMapGesture = null;
    if (g.mode === "pending" && e.changedTouches.length === 1) {
      var t = e.changedTouches[0];
      if (Math.hypot(t.clientX - g.start.clientX, t.clientY - g.start.clientY) <= CONFIG.worldMapPanThreshold) {
        if (e.timeStamp - g.startedAt >= CONFIG.newMapLongPressMs) {
          g.last = t;
          showNewMapInfo(g);
        } else {
          newMapMouse(g, "mousedown", t);
          newMapMouse(g, "mouseup", t);
          pickerInfo.lastNewMap = "tap";
        }
      }
    } else {
      finishNewMapDrag(g);
    }
  }

  document.addEventListener("touchstart", startNewMapTouch, {capture:true, passive:false});
  document.addEventListener("touchmove", moveNewMapTouch, {capture:true, passive:false});
  document.addEventListener("touchend", endNewMapTouch, {capture:true, passive:false});
  document.addEventListener("touchcancel", endNewMapTouch, {capture:true, passive:false});
  document.addEventListener("contextmenu", function (e) {
    var g = newMapGesture || newMapTooltip;
    if (g && newMapGestureValid(g) && newMapHost(e.target) === g.host &&
        e.pointerType !== "mouse") e.preventDefault();
  }, true);

  function buildSettings(){
    var showSize=CONFIG.sizeControl,showMap=CONFIG.mapDefaultToggle;if(!showSize&&!showMap)return;if(!document.body||document.getElementById("sm-settings"))return;
    function mkBtn(txt,big){var b=document.createElement("button");b.textContent=txt;b.style.cssText="min-width:34px;height:34px;padding:0 8px;color:#eee;background:#3a3a3a;border:1px solid #666;border-radius:6px;font:"+(big?"18px":"13px")+"/1 sans-serif;";return b;}
    function mkRow(labelText){var row=document.createElement("div");row.style.cssText="display:flex;align-items:center;gap:6px;";var l=document.createElement("span");l.textContent=labelText;l.style.cssText="min-width:40px;color:#9bd;font:12px/1 sans-serif;";row.appendChild(l);return row;}
    var wrap=document.createElement("div");wrap.id="sm-settings";wrap.style.cssText="position:fixed;right:"+CONFIG.sizeControlRight+"px;bottom:"+CONFIG.sizeControlBottom+"px;z-index:99990;display:flex;flex-direction:column;align-items:flex-end;gap:6px;";
    var panel=document.createElement("div");panel.style.cssText="display:none;flex-direction:column;gap:8px;padding:8px 10px;background:rgba(22,22,22,.96);border:1px solid #666;border-radius:10px;";
    if (showMap) {
      var mapRow = mkRow("Map");
      ["new", "classic"].forEach(function (mode) {
        var btn = mkBtn(mode, false);
        var active = getWorldMapMode() === mode;
        btn.style.background = active ? "#2d6cdf" : "#3a3a3a";
        btn.style.borderColor = active ? "#5a8ff0" : "#666";
        btn.addEventListener("click", function () { setWorldMapMode(mode); });
        mapRow.appendChild(btn);
      });
      panel.appendChild(mapRow);
    }
    if(showSize){var sizeRow=mkRow("Size"),minus=mkBtn("A−",true),label=document.createElement("span");label.id="sm-size-label";label.style.cssText="min-width:44px;text-align:center;color:#ddd;font:15px/1 sans-serif;";var plus=mkBtn("A＋",true),reset=mkBtn("↺",true),refresh=function(){smRefreshSizeLabel();},step=function(deltaScale){var s=1280/smCurrentWidth();s=Math.max(1,Math.min(3,Math.round((s+deltaScale)*10)/10));smApplyViewport(smClampWidth(1280/s),true);refresh();};minus.addEventListener("click",function(){step(-.1);});plus.addEventListener("click",function(){step(.1);});reset.addEventListener("click",function(){smResetViewport();refresh();});refresh();sizeRow.appendChild(minus);sizeRow.appendChild(label);sizeRow.appendChild(plus);sizeRow.appendChild(reset);panel.appendChild(sizeRow);}
    var toggle=mkBtn("⚙",true);toggle.style.borderRadius="50%";toggle.style.opacity=".85";toggle.addEventListener("click",function(){var open=panel.style.display!=="none";panel.style.display=open?"none":"flex";});wrap.appendChild(panel);wrap.appendChild(toggle);document.body.appendChild(wrap);
  }

  // Match the client's own "Switch to the old/new map" actions. Route
  // registration happens at boot, so switching the renderer requires reload.
  // Ignore sm.defaultMap from older userscripts: it encoded obsolete URLs.
  var LEGACY_MAP_KEY = "USE_LEGACY_WORLD_MAP";
  function getWorldMapMode() {
    try { return localStorage.getItem(LEGACY_MAP_KEY) ? "classic" : "new"; }
    catch (e) { return null; }
  }
  function setWorldMapMode(mode) {
    if (mode !== "new" && mode !== "classic") return;
    var changed = getWorldMapMode() !== mode;
    var canonical = location.hash.replace(/^#!\/map2(?=$|[/?])/, "#!/map");
    if (!changed && canonical === location.hash) return;
    try {
      if (mode === "classic") localStorage.setItem(LEGACY_MAP_KEY, "true");
      else localStorage.removeItem(LEGACY_MAP_KEY);
    } catch (e) { return; }
    // The alternate route is not the default renderer, regardless of the flag.
    if (canonical !== location.hash) location.replace(canonical);
    if (changed) location.reload();
  }

  // The legacy room controller still builds its back-to-map URL from the
  // legacy route segment, which is now /map2 when the new map is preferred.
  // Use the canonical /map route and retain the room's center and shard.
  function roomToWorldMapHash(hash) {
    var match = (hash || "").match(/^#!\/room\/([^/?#]+)\/([WE])(\d+)([NS])(\d+)(?:[/?#]|$)/i);
    if (!match) return null;
    var x = (match[2].toUpperCase() === "E" ? 1 : -1) * (parseInt(match[3], 10) + .5);
    var y = (match[4].toUpperCase() === "S" ? 1 : -1) * (parseInt(match[5], 10) + .5);
    return "#!/map/" + match[1] + "?pos=" + x + "," + y;
  }
  document.addEventListener("click", function (e) {
    var target = e.target.closest && e.target.closest("[ng-click]");
    if (!target || !/\bgoToMap\b/.test(target.getAttribute("ng-click") || "")) return;
    var hash = roomToWorldMapHash(location.hash);
    if (!hash) return;
    e.preventDefault();
    e.stopPropagation();
    location.hash = hash;
  }, true);
  buildSettings();

  var ROOM_FIELD_SEL="section.room .game-field-container",edgeTap=null;pickerInfo.lastEdgeNav="-";
  function exitAtPoint(x,y,margin){var exits=document.querySelectorAll("section.room .exit"),best=null,bestD=Infinity;for(var i=0;i<exits.length;i++){var r=exits[i].getBoundingClientRect();if(!r.width||!r.height)continue;if(x>=r.left-margin&&x<=r.right+margin&&y>=r.top-margin&&y<=r.bottom+margin){var dx=x-(r.left+r.right)/2,dy=y-(r.top+r.bottom)/2,d=dx*dx+dy*dy;if(d<bestD){bestD=d;best=exits[i];}}}return best;}
  document.addEventListener("touchstart",function(e){if(!CONFIG.roomEdgeNav||e.touches.length!==1){edgeTap=null;return;}if(!(e.target.closest&&e.target.closest(ROOM_FIELD_SEL)))return;var t=e.touches[0];edgeTap={x:t.clientX,y:t.clientY,moved:false};},{capture:true,passive:true});
  document.addEventListener("touchmove",function(e){if(!edgeTap||e.touches.length!==1)return;var t=e.touches[0];if(Math.abs(t.clientX-edgeTap.x)>10||Math.abs(t.clientY-edgeTap.y)>10)edgeTap.moved=true;},{capture:true,passive:true});
  document.addEventListener("touchend",function(e){var info=edgeTap;edgeTap=null;if(!CONFIG.roomEdgeNav||!info||info.moved)return;if(e.changedTouches.length!==1)return;var t=e.changedTouches[0],ex=exitAtPoint(t.clientX,t.clientY,CONFIG.roomEdgeMargin);if(!ex)return;e.preventDefault();pickerInfo.lastEdgeNav=typeof ex.className==="string"?"."+ex.className.trim().split(/\s+/).slice(0,3).join("."):"exit";["mousedown","mouseup","click"].forEach(function(type){ex.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window,button:0}));});},{capture:true,passive:false});

  function dump(){
    var lines=[];lines.push("screeps-mobile-ux "+SM_VERSION);lines.push("uiSize: width="+smCurrentWidth()+" scale="+(1280/smCurrentWidth()).toFixed(2)+"x saved="+(smSavedWidth()!=null?smSavedWidth():"no"));lines.push("zoomFactor: "+zoomFactor().toFixed(2));lines.push("ua: "+navigator.userAgent);lines.push("inner: "+window.innerWidth+"x"+window.innerHeight+(window.visualViewport?" | visual: "+Math.round(window.visualViewport.width)+"x"+Math.round(window.visualViewport.height)+" scale "+window.visualViewport.scale.toFixed(2):""));var vp=document.querySelector('meta[name="viewport"]');lines.push("viewport meta: "+(vp?vp.getAttribute("content"):"(none)"));
    var sels=["header.navbar",".navbar-brand",".navbar-profile",".navbar-resources",".navbar-sysbar","section.room .left-controls","section.room .room-controls","section.room .right-top-controls",".editor-panel",".editor-panel .resize-handle",".view-popup",".game-switch-container"];
    sels.forEach(function(s){var el=document.querySelector(s);if(!el){lines.push(s+": (none)");return;}var r=el.getBoundingClientRect();lines.push(s+": x="+Math.round(r.x)+" y="+Math.round(r.y)+" w="+Math.round(r.width)+" h="+Math.round(r.height));});
    function desc(el){var cls=el&&typeof el.className==="string"&&el.className.trim()?"."+el.className.trim().split(/\s+/).slice(0,3).join("."):"";return el?el.tagName.toLowerCase()+cls:"(none)";}
    lines.push("hash: "+location.hash);lines.push("map mode: "+(getWorldMapMode()||"unknown"));var sections=Array.prototype.slice.call(document.querySelectorAll("section"));lines.push("sections: "+(sections.map(desc).join(", ")||"(none)"));
    var cx=Math.round(window.innerWidth/2),cy=Math.round(window.innerHeight/2);lines.push("at-center("+cx+","+cy+"): "+document.elementsFromPoint(cx,cy).slice(0,6).map(desc).join(" | "));
    var canv=document.querySelector("section canvas")||document.querySelector("canvas");if(canv){var chain=[],n=canv,guard=0;while(n&&n!==document.body&&guard++<8){chain.push(desc(n));n=n.parentElement;}lines.push("canvas chain: "+chain.join(" < "));}else lines.push("canvas: (none)");
    [[30,21],[120,21],[30,70],[30,120]].forEach(function(p){var stack=document.elementsFromPoint(p[0],p[1]).slice(0,5).map(function(el){var cls=typeof el.className==="string"&&el.className.trim()?"."+el.className.trim().split(/\s+/).slice(0,3).join("."):"";return el.tagName.toLowerCase()+cls;});lines.push("at("+p[0]+","+p[1]+"): "+stack.join(" | "));});
    var roomEl=document.querySelector("section.room"),scope=window.angular&&roomEl&&window.angular.element(roomEl).scope();lines.push("room scope: "+(scope&&scope.Room?"ok, objects="+((scope.Room.objects&&scope.Room.objects.length)||0)+", selected="+(scope.Room.selectedObject?scope.Room.selectedObject.type:"null"):"none"));lines.push("selectedAction: "+(scope&&scope.Room&&scope.Room.selectedAction?scope.Room.selectedAction.action:"n/a"));lines.push("picker: lastTile="+pickerInfo.lastTile+" stack="+pickerInfo.lastStack+" sheet="+(document.getElementById("sm-tile-picker")?"visible":"hidden"));lines.push("roomTap: "+(pickerInfo.lastRoomTap||"-"));lines.push("pinch: "+pickerInfo.lastPinch);lines.push("wmPan: "+(pickerInfo.lastWmPan||"-")+" container="+(document.querySelector(WORLD_MAP_SEL)?"yes":"no"));lines.push("new map: "+pickerInfo.lastNewMap);lines.push("edgeNav: "+(pickerInfo.lastEdgeNav||"-")+" exits="+document.querySelectorAll("section.room .exit").length);var ctrl=panelCtrl();lines.push("resize panel ctrl: "+(ctrl?"ok, height="+ctrl.ctrl.getHeight():"none"));
    try { lines.push(""); lines.push(newMapProbe()); } catch (err) { lines.push("new map probe ERROR: "+(err&&err.message)); }
    return lines.join("\n");
  }
  function newMapProbe() {
    var host = document.querySelector(NEW_MAP_SEL);
    var renderer = newMapRenderer(host);
    var lines = ["=== world map probe ===", "mode: " + getWorldMapMode(), "hash: " + location.hash,
      "host: " + (host ? "yes" : "no") + " | renderer: " + (renderer ? "ready" : "not ready")];
    if (renderer) {
      lines.push("center: " + JSON.stringify(renderer.getCenter ? renderer.getCenter() : null));
      lines.push("scale: " + (renderer._scaleSbj ? renderer._scaleSbj.getValue() : "unknown"));
      lines.push("bound: " + JSON.stringify(renderer.bound));
    }
    return lines.join("\n");
  }
  window.__smDump=function(){var out=dump();console.log(out);return out;};
  var brandTaps=[];
  document.addEventListener("touchend",function(e){if(!(e.target.closest&&e.target.closest(".navbar-brand")))return;var now=e.timeStamp;brandTaps=brandTaps.filter(function(t){return now-t<1200;});brandTaps.push(now);if(brandTaps.length>=3){brandTaps=[];e.preventDefault();showDumpOverlay();}},{passive:false,capture:true});
  function showDumpOverlay(){var old=document.getElementById("screeps-mobile-ux-dump");if(old)old.remove();var wrap=document.createElement("div");wrap.id="screeps-mobile-ux-dump";wrap.style.cssText="position:fixed;z-index:99999;left:4%;top:6%;width:92%;height:80%;background:#222;border:1px solid #666;border-radius:6px;padding:10px;display:flex;flex-direction:column;gap:8px;";var ta=document.createElement("textarea");ta.style.cssText="flex:1;background:#111;color:#cfc;border:none;font:14px/1.4 monospace;white-space:pre;resize:none;";ta.readOnly=true;ta.value=dump();var row=document.createElement("div");row.style.cssText="display:flex;gap:8px;";var btnCopy=document.createElement("button");btnCopy.textContent="Copy";var btnClose=document.createElement("button");btnClose.textContent="Close";[btnCopy,btnClose].forEach(function(b){b.style.cssText="flex:1;padding:12px;font-size:16px;background:#444;color:#eee;border:1px solid #666;border-radius:4px;";});btnCopy.addEventListener("click",function(){ta.select();if(navigator.clipboard)navigator.clipboard.writeText(ta.value);else document.execCommand("copy");btnCopy.textContent="Copied";});btnClose.addEventListener("click",function(){wrap.remove();});row.appendChild(btnCopy);row.appendChild(btnClose);wrap.appendChild(ta);wrap.appendChild(row);document.body.appendChild(wrap);}
})();
