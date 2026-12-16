const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = readFileSync(require('node:path').join(__dirname, '../screeps-mobile.user.js'), 'utf8');
function section(from, to) {
  const a = source.indexOf(from), b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'userscript section exists');
  return source.slice(a, b);
}

function harness(hash = '#!/map/shardX', config = {}) {
  const events = [], zoom = [], roomClicks = [], moves = [], handlers = {};
  const store = new Map();
  let down = false, previous = null, moved = false, reloads = 0;
  let now = 0, nextTimer = 1, hoverRoom = null, hoverCount = 0, tooltipRoom = null, shown = false;
  const timers = new Map(), frames = [];
  function schedule(fn, ms) { const id = nextTimer++; timers.set(id, {fn, at: now + ms}); return id; }
  function advance(ms, runTimers = true) {
    const end = now + ms;
    while (runTimers) {
      const next = [...timers].sort((a,b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].fn();
    }
    now = end;
  }
  const renderer = {
    size: { width: 100, height: 100 },
    zoomAt(ratio, point) { zoom.push([ratio, Array.from(point)]); }
  };
  const host = {
    isConnected: true,
    '@screeps/map': renderer,
    closest(selector) { return selector === 'app-world-map-map' ? host : null; },
    getBoundingClientRect() { return { left: 20, top: 40, width: 800, height: 600 }; },
    // Mirrors the Dec 2026 renderer's down$ / up$ / pairwise movement$
    // contract: a second mousemove cancels click and produces a delta.
    dispatchEvent(e) {
      events.push([e.type, e.clientX, e.clientY]);
      // Native map hover deduplicates identical rooms, and MapComponent
      // skips its first roomOver emission.
      if (e.type === 'mousemove') {
        const room = Math.floor((e.clientX - 20) / 50) + ',' + Math.floor((e.clientY - 40) / 50);
        if (room !== hoverRoom) {
          hoverRoom = room;
          if (++hoverCount > 1) tooltipRoom = room;
        }
      }
      if (e.type === 'mouseover') shown = true;
      if (e.type === 'mouseout') shown = false;
      if (e.type === 'mousedown') { down = true; previous = null; moved = false; }
      if (e.type === 'mousemove' && down) {
        if (previous) {
          const delta = [e.clientX - previous.clientX, e.clientY - previous.clientY];
          if (delta[0] || delta[1]) { moved = true; moves.push(delta); }
        }
        previous = e;
      }
      if (e.type === 'mouseup' && down) {
        if (!moved) roomClicks.push([e.clientX, e.clientY]);
        down = false;
      }
    }
  };
  const ctx = vm.createContext({
    CONFIG: { newMapGestures: true, newMapPinchRatio: 1.05, newMapLongPressMs: 500, newMapInspectSlop: 12, worldMapPanThreshold: 5, invertPinch: false, ...config },
    pickerInfo: {}, window: {},
    setTimeout: schedule, clearTimeout: id => timers.delete(id), requestAnimationFrame: fn => frames.push(fn),
    document: { addEventListener: (type, callback) => { handlers[type] = callback; } },
    MouseEvent: class { constructor(type, init) { Object.assign(this, init, {type}); } },
    touchDist: (a,b) => Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) },
    location: { hash, reload() { reloads++; }, replace(next) { this.hash = next; } }
  });
  vm.runInContext(section('  var NEW_MAP_SEL =', '  function buildSettings()'), ctx);
  vm.runInContext(section('  var LEGACY_MAP_KEY =', '  buildSettings();'), ctx);
  const point = (x, y) => ({clientX:x, clientY:y});
  function touch(type, touches, changedTouches = [], target = host) {
    const e = {type, target, touches, changedTouches, cancelable:true, timeStamp:now,
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }};
    handlers[type](e);
    return e;
  }
  return {events, zoom, roomClicks, moves, point, host, renderer, touch, ctx, store, handlers,
    reloads: () => reloads, isDown: () => down, advance, flushFrame: () => frames.splice(0).forEach(fn => fn()),
    tooltip: () => ({shown, room:tooltipRoom}), pendingTimers: () => timers.size};
}

for (const hash of ['#!/map/shardX', '#!/map2/shardSeason']) {
  test('tap uses new map host, independent of route: ' + hash, () => {
    const h = harness(hash), p = h.point(100, 130);
    assert.ok(h.touch('touchstart', [p]).prevented);
    assert.deepEqual(h.events, []);
    h.touch('touchend', [], [p]);
    assert.deepEqual(h.roomClicks, [[100,130]]);
    assert.equal(h.isDown(), false);
  });
}

test('drag applies first delta, then incremental deltas, without a room click', () => {
  const h = harness(), a = h.point(100, 120), b = h.point(110, 135), c = h.point(125, 130);
  h.touch('touchstart', [a]);
  h.touch('touchmove', [h.point(102, 121)]);
  assert.deepEqual(h.events, []);
  h.touch('touchmove', [b]);
  h.touch('touchmove', [c]);
  h.touch('touchend', [], [c]);
  assert.deepEqual(h.moves, [[10,15],[15,-5]]);
  assert.deepEqual(h.roomClicks, []);
  assert.equal(h.isDown(), false);
});

test('pinch goes through zoomAt ratio and map-relative cursor, not slider scale', () => {
  const h = harness(), a = h.point(100, 100), b = h.point(200, 100);
  h.touch('touchstart', [a]);
  h.touch('touchstart', [a,b], [b]);
  h.touch('touchmove', [h.point(98,100), h.point(202,100)]); // below threshold
  assert.deepEqual(h.zoom, []);
  h.touch('touchmove', [h.point(90,100), h.point(210,100)]);
  h.touch('touchmove', [a,b]);
  assert.deepEqual(h.zoom, [[1.2,[130,60]],[100/120,[130,60]]]);
  h.touch('touchend', [a], [b]);
  h.touch('touchmove', [h.point(110,100)]);
  h.touch('touchend', [], [a]);
  assert.deepEqual(h.roomClicks, []);
  assert.deepEqual(h.events, []);
});

test('pan to pinch releases drag and prevents any new tap', () => {
  const h = harness(), a = h.point(100,100), b = h.point(120,100), c = h.point(200,100);
  h.touch('touchstart', [a]);
  h.touch('touchmove', [b]);
  h.touch('touchstart', [b,c], [c]);
  assert.equal(h.isDown(), false);
  h.touch('touchmove', [a,c]);
  h.touch('touchend', [a], [c]);
  h.touch('touchend', [], [a]);
  assert.deepEqual(h.roomClicks, []);
  assert.equal(h.zoom.length, 1);
});

test('touchcancel never opens a room and releases drag', () => {
  const h = harness(), a = h.point(100,100), b = h.point(120,100);
  h.touch('touchstart', [a]);
  h.touch('touchcancel', [], [a]);
  h.touch('touchstart', [a]);
  h.touch('touchmove', [b]);
  h.touch('touchcancel', [], [b]);
  assert.deepEqual(h.roomClicks, []);
  assert.equal(h.isDown(), false);
});

test('three-finger gesture cannot open a room or pan after release', () => {
  const h = harness(), a = h.point(100,100), b = h.point(120,100), c = h.point(140,100);
  h.touch('touchstart', [a]);
  h.touch('touchstart', [a,b], [b]);
  h.touch('touchstart', [a,b,c], [c]);
  h.touch('touchend', [a,b], [c]);
  h.touch('touchend', [a], [b]);
  h.touch('touchend', [], [a]);
  assert.deepEqual(h.events, []);
});

test('unready renderer, classic map and overlay controls are left alone', () => {
  const h = harness(), a = h.point(100,100), other = {closest: () => null};
  assert.equal(h.touch('touchstart', [a], [], other).prevented, undefined);
  h.renderer.size = null;
  assert.equal(h.touch('touchstart', [a]).prevented, undefined);
  assert.deepEqual(h.events, []);
});

test('map replacement invalidates an in-flight gesture', () => {
  const h = harness(), a = h.point(100,100);
  h.touch('touchstart', [a]);
  h.host.isConnected = false;
  h.touch('touchend', [], [a]);
  assert.deepEqual(h.events, []);
});

test('inverted pinch follows configuration', () => {
  const h = harness('#!/map/shardX', {invertPinch:true}), a = h.point(100,100), b = h.point(200,100);
  h.touch('touchstart', [a,b]);
  h.touch('touchmove',[a,h.point(225,100)]);
  assert.deepEqual(h.zoom, [[0.8,[142.5,60]]]);
});

test('first long press shows the exact room, stays visible on release, and never clicks', () => {
  const h = harness(), p = h.point(120,140);
  h.touch('touchstart',[p]);
  h.advance(499);
  assert.deepEqual(h.events, []);
  h.advance(1);
  h.flushFrame();
  assert.deepEqual(h.tooltip(), {shown:true, room:'2,2'});
  assert.equal(h.pendingTimers(),0);
  h.touch('touchend',[],[p]);
  assert.deepEqual(h.tooltip(), {shown:true, room:'2,2'});
  assert.deepEqual(h.roomClicks, []);
  assert.ok(!h.events.some(e => e[0] === 'mousedown' || e[0] === 'mouseup'));
});

test('next touch dismisses inspection, then a short tap still enters the room', () => {
  const h = harness(), p = h.point(120,140), next = h.point(180,150);
  h.touch('touchstart',[p]); h.advance(500); h.touch('touchend',[],[p]);
  h.touch('touchstart',[next]);
  assert.equal(h.tooltip().shown,false);
  h.advance(50); h.touch('touchend',[],[next]); h.advance(1000); h.flushFrame();
  assert.deepEqual(h.roomClicks,[[180,150]]);
  assert.equal(h.tooltip().shown,false);
});

test('drag cancels the hold timer before the deadline', () => {
  const h = harness(), p = h.point(120,140), next = h.point(140,150);
  h.touch('touchstart',[p]); h.advance(200); h.touch('touchmove',[next]);
  h.advance(800); h.touch('touchend',[],[next]);
  assert.equal(h.tooltip().shown,false);
  assert.deepEqual(h.moves,[[20,10]]);
  assert.deepEqual(h.roomClicks,[]);
});

test('pinch cancels the hold timer before the deadline', () => {
  const h = harness(), p = h.point(120,140), q = h.point(220,140);
  h.touch('touchstart',[p]); h.advance(200); h.touch('touchstart',[p,q],[q]);
  h.advance(800); h.touch('touchend',[p],[q]); h.touch('touchend',[],[p]);
  assert.equal(h.tooltip().shown,false);
  assert.deepEqual(h.events,[]);
});

test('finger jitter after inspection keeps tooltip visible and map still', () => {
  const h = harness(), p = h.point(120,140), jitter = h.point(128,146);
  h.touch('touchstart',[p]); h.advance(500); h.flushFrame();
  const count = h.events.length;
  h.touch('touchmove',[jitter]);
  assert.deepEqual(h.tooltip(),{shown:true,room:'2,2'});
  assert.equal(h.events.length,count);
  h.touch('touchend',[],[jitter]);
  assert.equal(h.tooltip().shown,true);
  assert.deepEqual(h.moves,[]);
  assert.deepEqual(h.roomClicks,[]);
});

test('sliding during inspection updates the room without moving the map', () => {
  const h = harness(), p = h.point(120,140), next = h.point(180,150);
  h.touch('touchstart',[p]); h.advance(500);
  h.touch('touchmove',[next]); h.flushFrame();
  assert.deepEqual(h.tooltip(),{shown:true,room:'3,2'});
  h.touch('touchend',[],[next]);
  assert.deepEqual(h.tooltip(),{shown:true,room:'3,2'});
  assert.deepEqual(h.moves,[]);
  assert.deepEqual(h.roomClicks,[]);
  assert.ok(!h.events.some(e => e[0] === 'mousedown' || e[0] === 'mouseup'));
});

test('sliding outside map keeps the last room tooltip and never starts panning', () => {
  const h = harness(), p = h.point(120,140), outside = h.point(15,140);
  h.touch('touchstart',[p]); h.advance(500); h.flushFrame();
  h.touch('touchmove',[outside]); h.touch('touchend',[],[outside]);
  assert.deepEqual(h.tooltip(),{shown:true,room:'2,2'});
  assert.deepEqual(h.moves,[]);
});

test('pinch after held inspection still dismisses info and zooms; next drag works', () => {
  const h = harness(), a = h.point(120,140), b = h.point(220,140), c = h.point(240,140);
  h.touch('touchstart',[a]); h.advance(500); h.touch('touchstart',[a,b],[b]);
  h.touch('touchmove',[a,c]); h.touch('touchend',[a],[c]); h.touch('touchend',[],[a]);
  assert.equal(h.tooltip().shown,false); assert.equal(h.zoom.length,1);
  h.touch('touchstart',[a]); h.touch('touchmove',[b]); h.touch('touchend',[],[b]);
  assert.deepEqual(h.moves,[[100,0]]); assert.deepEqual(h.roomClicks,[]);
});

test('a canceled or detached hold cannot display a tooltip later', () => {
  const h = harness(), p = h.point(120,140);
  h.touch('touchstart',[p]); h.advance(300); h.touch('touchcancel',[],[p]); h.advance(300);
  assert.deepEqual(h.events,[]);
  h.touch('touchstart',[p]); h.host.isConnected = false; h.advance(500);
  assert.deepEqual(h.events,[]);
});

test('hold with delayed timer still inspects on finger release', () => {
  const h = harness(), p = h.point(120,140);
  h.touch('touchstart',[p]); h.advance(600,false); h.touch('touchend',[],[p]);
  assert.deepEqual(h.tooltip(),{shown:true,room:'2,2'});
  assert.deepEqual(h.roomClicks,[]);
  assert.equal(h.pendingTimers(),0);
});

test('touch on a map overlay dismisses pinned info without swallowing its event', () => {
  const h = harness(), p = h.point(120,140);
  h.touch('touchstart',[p]); h.advance(500); h.touch('touchend',[],[p]);
  const e = h.touch('touchstart',[p],[],{closest:()=>null});
  assert.equal(h.tooltip().shown,false);
  assert.equal(e.prevented,undefined);
});

test('native context menu is suppressed for ongoing touch inspection, not mouse input', () => {
  const h = harness(), p = h.point(120,140);
  h.touch('touchstart',[p]); h.advance(500);
  for (const pointerType of ['touch','mouse']) {
    const e = {target:h.host,pointerType,preventDefault(){this.prevented=true;}};
    h.handlers.contextmenu(e);
    assert.equal(!!e.prevented,pointerType==='touch');
  }
});

test('native preference is authoritative; stale userscript setting is ignored', () => {
  const h = harness();
  h.store.set('sm.defaultMap', 'map2');
  assert.equal(h.ctx.getWorldMapMode(), 'new');
  h.ctx.setWorldMapMode('new');
  assert.equal(h.reloads(), 0);
  h.ctx.setWorldMapMode('classic');
  assert.equal(h.store.get('USE_LEGACY_WORLD_MAP'), 'true');
  assert.equal(h.reloads(), 1);
  h.ctx.setWorldMapMode('new');
  assert.equal(h.store.has('USE_LEGACY_WORLD_MAP'), false);
  assert.equal(h.reloads(), 2);
});

test('explicit preference switch from alternate route keeps shard and position', () => {
  const h = harness('#!/map2/shardSeason?pos=-12.5,7.5');
  h.ctx.setWorldMapMode('classic');
  assert.equal(h.ctx.location.hash, '#!/map/shardSeason?pos=-12.5,7.5');
  assert.equal(h.reloads(), 1);
});

test('room-to-map links retain shard and all four coordinate quadrants', () => {
  const {ctx} = harness();
  for (const [room, pos] of [['E0S0','0.5,0.5'],['W0N0','-0.5,-0.5'],['W12S3','-12.5,3.5'],['E3N42','3.5,-42.5']]) {
    assert.equal(ctx.roomToWorldMapHash('#!/room/shardSeason/'+room), '#!/map/shardSeason?pos='+pos);
  }
  assert.equal(ctx.roomToWorldMapHash('#!/sim'), null);
  assert.equal(ctx.roomToWorldMapHash('#!/map/shardX'), null);
});

test('userscript metadata and runtime version are synchronized', () => {
  const meta = readFileSync(require('node:path').join(__dirname, '../screeps-mobile.meta.js'), 'utf8');
  const version = source.match(/@version\s+(\S+)/)[1];
  assert.equal(meta.match(/@version\s+(\S+)/)[1], version);
  assert.equal(source.match(/SM_VERSION = "(.*?)"/)[1], version);
});
