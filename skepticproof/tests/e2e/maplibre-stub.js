// Минимальная заглушка MapLibre для e2e-тестов без доступа к CDN и тайлам.
// Реализует только используемый приложением API и рисует источники на canvas,
// чтобы на скриншотах было видно границу, зону и маркеры.
(function () {
  const handlers = (o) => (o._h || (o._h = {}));
  class Evented {
    on(type, layerOrFn, fn) {
      const key = fn ? `${type}:${layerOrFn}` : type;
      (handlers(this)[key] || (handlers(this)[key] = [])).push(fn || layerOrFn);
      return this;
    }
    once(type, fn) {
      const wrap = (...a) => { this.off(type, wrap); fn(...a); };
      return this.on(type, wrap);
    }
    off(type, fn) { const l = handlers(this)[type]; if (l) handlers(this)[type] = l.filter((f) => f !== fn); return this; }
    fire(key, e) { (handlers(this)[key] || []).slice().forEach((f) => f(e)); }
  }

  class Source {
    constructor(map, def) { this.map = map; this.def = def; this.data = def.data; }
    setData(d) { this.data = d; this.map._draw(); }
    async getClusterExpansionZoom() { return 16; }
  }

  class Map extends Evented {
    constructor(opts) {
      super();
      this.container = typeof opts.container === 'string' ? document.getElementById(opts.container) : opts.container;
      this.center = { lng: opts.center[0], lat: opts.center[1] };
      this.zoom = opts.zoom;
      this.sources = {};
      this.layers = {};
      this.canvas = document.createElement('canvas');
      this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;background:#eef0ec';
      this.container.appendChild(this.canvas);
      window.__stubMap = this;
      setTimeout(() => this._loadStyle(), 10);
      this.canvas.addEventListener('click', (ev) => {
        const r = this.canvas.getBoundingClientRect();
        const ll = this.unproject(ev.clientX - r.left, ev.clientY - r.top);
        const hit = this._hit(ev.clientX - r.left, ev.clientY - r.top);
        if (hit) { this.fire(`click:${hit.layer}`, { features: [{ properties: hit.f.properties, layer: { id: hit.layer }, geometry: hit.f.geometry }] }); return; }
        this.fire('click', { lngLat: ll, point: { x: 0, y: 0 } });
      });
    }
    _loadStyle() {
      this.sources = {}; this.layers = {};
      this.fire('style.load');
      if (!this._loaded) { this._loaded = true; this.fire('load'); }
      this.fire('idle');
      this._draw();
    }
    addControl() { return this; }
    addSource(id, def) { this.sources[id] = new Source(this, def); }
    getSource(id) { return this.sources[id]; }
    addLayer(def) { this.layers[def.id] = def; }
    getLayer(id) { return this.layers[id]; }
    setFilter(id, f) { if (this.layers[id]) this.layers[id].filter = f; this._draw(); }
    setLayoutProperty() {}
    setFeatureState() {}
    getStyle() { return { layers: [{ id: 'label', type: 'symbol', layout: { 'text-field': ['get', 'name'] } }] }; }
    setStyle() { setTimeout(() => this._loadStyle(), 10); }
    getCanvas() { return this.canvas; }
    triggerRepaint() { setTimeout(() => this.fire('render', {}), 0); }
    getZoom() { return this.zoom; }
    getCenter() { return this.center; }
    resize() {}
    queryRenderedFeatures() { return []; }
    scale() { return 2 ** this.zoom * 256 / 360; }
    project(lng, lat) {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight, s = this.scale();
      return [w / 2 + (lng - this.center.lng) * s, h / 2 - (lat - this.center.lat) * s * 1.37];
    }
    unproject(x, y) {
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight, s = this.scale();
      return { lng: this.center.lng + (x - w / 2) / s, lat: this.center.lat - (y - h / 2) / (s * 1.37) };
    }
    flyTo({ center, zoom }) { this.center = { lng: center[0], lat: center[1] }; if (zoom != null) this.zoom = zoom; this._draw(); }
    easeTo(o) { this.flyTo(o); }
    jumpTo(o) { this.flyTo(o); }
    fitBounds([[w, s], [e, n]]) {
      this.center = { lng: (w + e) / 2, lat: (s + n) / 2 };
      const span = Math.max(e - w, (n - s) * 1.37);
      this.zoom = Math.log2((this.canvas.clientWidth * 0.8 * 360) / (256 * span));
      this._draw();
    }
    getBounds() {
      const a = this.unproject(0, this.canvas.clientHeight), b = this.unproject(this.canvas.clientWidth, 0);
      return { getWest: () => a.lng, getSouth: () => a.lat, getEast: () => b.lng, getNorth: () => b.lat };
    }
    _feat(id) { return this.sources[id]?.data?.features || []; }
    _hit(x, y) {
      for (const layer of ['search-points', 'places-points']) {
        const src = layer === 'search-points' ? 'search' : 'places';
        for (const f of this._feat(src)) {
          const [px, py] = this.project(...f.geometry.coordinates);
          if (Math.hypot(px - x, py - y) < 8) return { layer, f };
        }
      }
      return null;
    }
    _draw() {
      const c = this.canvas; const dpr = 1;
      c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#eef0ec'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = '#dde1dc';
      for (let i = 0; i < c.width; i += 48) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, c.height); ctx.stroke(); }
      for (let i = 0; i < c.height; i += 48) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(c.width, i); ctx.stroke(); }
      const poly = (coords, stroke, fill, dash) => {
        ctx.beginPath();
        coords.forEach((ring) => ring.forEach(([x, y], i) => { const [px, py] = this.project(x, y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }));
        if (fill) { ctx.fillStyle = fill; ctx.fill('evenodd'); }
        ctx.setLineDash(dash || []); ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
      };
      this._feat('boundary').forEach((f) => f.geometry.coordinates.forEach((p) => poly(p, '#26302c', null, [6, 4])));
      this._feat('zone').forEach((f) => poly(f.geometry.coordinates, '#2747d4', 'rgba(39,71,212,.07)'));
      const colors = { competitors: '#c0392b', transport: '#1f6f8b', anchors: '#7a4bc4', construction: '#c2571a' };
      const filt = this.layers['places-points']?.filter;
      const allowed = filt ? filt[2][2][1] : null;
      this._feat('places').forEach((f) => {
        if (allowed && !allowed.includes(f.properties.group)) return;
        const [x, y] = this.project(...f.geometry.coordinates);
        ctx.beginPath(); ctx.arc(x, y, f.properties.group === 'transport' ? 4 : 6, 0, 7);
        ctx.fillStyle = colors[f.properties.group] || '#555'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
      });
      this._feat('search').forEach((f) => {
        const [x, y] = this.project(...f.geometry.coordinates);
        ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fillStyle = '#2747d4'; ctx.fill();
      });
      (this._markers || []).forEach((m) => m._place());
    }
  }

  class Marker extends Evented {
    constructor({ element }) { super(); this.el = element; this.el.style.position = 'absolute'; this.el.style.transform = 'translate(-50%,-100%)'; }
    setLngLat([lng, lat]) { this.ll = { lng, lat }; this._place(); return this; }
    getLngLat() { return this.ll; }
    setDraggable() { return this; }
    addTo(map) { this.map = map; map.container.appendChild(this.el); (map._markers || (map._markers = [])).push(this); this._place(); return this; }
    remove() { this.el.remove(); if (this.map) this.map._markers = this.map._markers.filter((m) => m !== this); }
    _place() { if (!this.map || !this.ll) return; const [x, y] = this.map.project(this.ll.lng, this.ll.lat); this.el.style.left = `${x}px`; this.el.style.top = `${y}px`; }
  }
  class Ctrl { constructor() {} }
  window.maplibregl = { Map, Marker, NavigationControl: Ctrl, AttributionControl: Ctrl, ScaleControl: Ctrl };
})();
