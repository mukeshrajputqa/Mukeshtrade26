// High-DPI Interactive HTML5 Canvas Candlestick + Pattern Overlay Chart Engine
// Renders daily OHLCV candlesticks, volume histogram, EMA 9/20/50/200,
// pattern anchor trendlines & labels, Entry/Stop/Target dashed levels,
// and an interactive crosshair tooltip with zero external library dependencies.

export class TradingPatternChart {
  constructor(canvas, readoutEl) {
    this.canvas = canvas;
    this.readoutEl = readoutEl;
    this.ctx = canvas.getContext('2d');
    this.data = null;
    this.patterns = null;
    this.setupLevels = null;
    this.options = { ema9: true, ema20: true, ema50: true, sma200: false, overlays: true, barCount: 110 };
    this.hoverIdx = -1;

    this._bindEvents();
  }

  setOptions(partial) {
    this.options = { ...this.options, ...partial };
    this.render();
  }

  setData({ chart, patterns, setupLevels }) {
    this.data = chart;
    this.patterns = patterns;
    this.setupLevels = setupLevels;
    this.hoverIdx = -1;
    this.render();
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.render());
    this.canvas.addEventListener('mousemove', (e) => {
      if (!this.data || !this.data.bars.length) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const bars = this._visibleBars();
      const padL = 14, padR = 72;
      const plotW = rect.width - padL - padR;
      const idx = Math.floor(((x - padL) / plotW) * bars.length);
      this.hoverIdx = idx >= 0 && idx < bars.length ? idx : -1;
      this.render();
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hoverIdx = -1;
      this.render();
    });
  }

  _visibleSliceStart() {
    if (!this.data?.bars) return 0;
    return Math.max(0, this.data.bars.length - this.options.barCount);
  }

  _visibleBars() {
    if (!this.data?.bars) return [];
    return this.data.bars.slice(this._visibleSliceStart());
  }

  render() {
    const canvas = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = rect.width;
    const H = rect.height;
    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, W, H);

    const start = this._visibleSliceStart();
    const bars = this._visibleBars();
    if (!bars.length) {
      ctx.fillStyle = '#647aa0';
      ctx.font = '13px Inter, sans-serif';
      ctx.fillText('Select a ticker to load chart & pattern overlays', 24, 40);
      return;
    }

    const padL = 14, padR = 72, padT = 18, padB = 26;
    const volH = 62;
    const plotW = W - padL - padR;
    const priceH = H - padT - padB - volH - 12;

    // Price range including setup levels
    let minP = Infinity, maxP = -Infinity;
    for (const b of bars) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    }
    if (this.setupLevels) {
      if (this.setupLevels.invalidation_stop) minP = Math.min(minP, this.setupLevels.invalidation_stop * 0.985);
      if (this.setupLevels.measured_target) maxP = Math.max(maxP, this.setupLevels.measured_target * 1.015);
    }
    const padRange = (maxP - minP) * 0.08 || 0.2;
    minP -= padRange;
    maxP += padRange;

    const xOf = (i) => padL + ((i + 0.5) / bars.length) * plotW;
    const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
    const maxVol = Math.max(...bars.map((b) => b.volume), 1);

    // Grid lines & Y-axis labels
    ctx.strokeStyle = 'rgba(30, 45, 74, 0.65)';
    ctx.lineWidth = 1;
    ctx.font = '11px JetBrains Mono, monospace';
    ctx.fillStyle = '#7c93b8';
    const gridSteps = 6;
    for (let g = 0; g <= gridSteps; g++) {
      const p = maxP - ((maxP - minP) * g) / gridSteps;
      const y = Math.round(yOf(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(`$${p.toFixed(2)}`, W - padR + 8, y + 4);
    }

    // X-axis date / time ticks (HH:MM for 5m intraday, MM-DD for daily)
    const isIntraday = this.data.timeframe === '5m' || (bars[0]?.time || '').length > 10;
    const stepX = Math.max(1, Math.floor(bars.length / 6));
    for (let i = 0; i < bars.length; i += stepX) {
      const x = xOf(i);
      ctx.fillStyle = '#647aa0';
      const lbl = isIntraday ? bars[i].time.slice(11, 16) : bars[i].time.slice(5);
      ctx.fillText(lbl, x - 16, H - 7);
    }

    // Volume histogram
    const barW = Math.max(2, (plotW / bars.length) * 0.66);
    const volTop = padT + priceH + 10;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const vh = (b.volume / maxVol) * volH;
      ctx.fillStyle = b.close >= b.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(244, 63, 94, 0.28)';
      ctx.fillRect(xOf(i) - barW / 2, volTop + (volH - vh), barW, vh);
    }

    // Helper: draw moving average line
    const drawMA = (arr, color) => {
      if (!arr) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < bars.length; i++) {
        const val = arr[start + i];
        if (val == null || val < minP || val > maxP) { started = false; continue; }
        const x = xOf(i), y = yOf(val);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    if (this.options.ema9) drawMA(this.data.ema9, '#38bdf8');
    if (this.options.ema20) drawMA(this.data.ema20, '#fbbf24');
    if (this.options.ema50) drawMA(this.data.ema50, '#a78bfa');
    if (this.options.sma200) drawMA(this.data.sma200, '#f472b6');
    if (this.data.vwap) {
      ctx.save();
      drawMA(this.data.vwap, '#fb923c');
      ctx.restore();
    }

    // Candlesticks
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const x = xOf(i);
      const isUp = b.close >= b.open;
      const color = isUp ? '#10b981' : '#f43f5e';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.2;

      // Wick
      ctx.beginPath();
      ctx.moveTo(x, yOf(b.high));
      ctx.lineTo(x, yOf(b.low));
      ctx.stroke();

      // Body
      const yO = yOf(b.open), yC = yOf(b.close);
      const top = Math.min(yO, yC);
      const h = Math.max(1.5, Math.abs(yC - yO));
      ctx.fillRect(x - barW / 2, top, barW, h);
    }

    // Setup Levels: Entry Trigger, Invalidation Stop, Measured Target
    const drawLevel = (price, label, color) => {
      if (price == null) return;
      const y = yOf(price);
      if (y < padT || y > padT + priceH) return;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.restore();

      // Price tag box on right axis
      ctx.fillStyle = color;
      ctx.fillRect(W - padR + 2, y - 9, padR - 4, 18);
      ctx.fillStyle = '#04101d';
      ctx.font = 'bold 10.5px JetBrains Mono, monospace';
      ctx.fillText(`$${price.toFixed(2)}`, W - padR + 7, y + 3.5);

      // Left tag
      ctx.fillStyle = color;
      ctx.font = 'bold 10.5px Inter, sans-serif';
      ctx.fillText(label, padL + 6, y - 4);
    };

    if (this.setupLevels) {
      drawLevel(this.setupLevels.measured_target, 'TARGET', '#10b981');
      drawLevel(this.setupLevels.entry_trigger, 'ENTRY TRIGGER', '#38bdf8');
      drawLevel(this.setupLevels.invalidation_stop, 'INVALIDATION STOP', '#f43f5e');
    }

    // Pattern Overlay Geometry (anchor points & trendlines)
    if (this.options.overlays && this.patterns?.primary_pattern_obj?.overlay_points?.length) {
      const pts = this.patterns.primary_pattern_obj.overlay_points;
      const timeToIdx = new Map(bars.map((b, idx) => [b.time, idx]));
      const mapped = pts
        .map((pt) => ({ ...pt, idx: timeToIdx.get(pt.time) }))
        .filter((pt) => pt.idx != null);

      if (mapped.length >= 2) {
        const isBull = this.patterns.primary_pattern_obj.bias === 'BULLISH';
        const patColor = isBull ? '#fbbf24' : '#fb7185';
        ctx.save();
        ctx.strokeStyle = patColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        mapped.forEach((pt, i) => {
          const x = xOf(pt.idx), y = yOf(pt.price);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // Anchor dots & labels
        for (const pt of mapped) {
          const x = xOf(pt.idx), y = yOf(pt.price);
          ctx.fillStyle = patColor;
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#090f1d';
          ctx.beginPath();
          ctx.arc(x, y, 2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#fef3c7';
          ctx.font = 'bold 10px Inter, sans-serif';
          ctx.fillText(pt.label, x - 14, y - 9);
        }
        ctx.restore();
      }
    }

    // Hover Crosshair + Readout Update
    const activeIdx = this.hoverIdx >= 0 ? this.hoverIdx : bars.length - 1;
    const ab = bars[activeIdx];
    if (this.hoverIdx >= 0) {
      const hx = xOf(this.hoverIdx);
      const hy = yOf(ab.close);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + priceH + volH + 10);
      ctx.moveTo(padL, hy);
      ctx.lineTo(W - padR, hy);
      ctx.stroke();
      ctx.restore();
    }

    if (this.readoutEl && ab) {
      const e9 = this.data.ema9?.[start + activeIdx];
      const e20 = this.data.ema20?.[start + activeIdx];
      const e50 = this.data.ema50?.[start + activeIdx];
      const vwapVal = this.data.vwap?.[start + activeIdx];
      const chg = ab.open > 0 ? (((ab.close - ab.open) / ab.open) * 100).toFixed(2) : '0.00';
      const cls = ab.close >= ab.open ? 'chg-pos' : 'chg-neg';
      this.readoutEl.innerHTML = `
        <span><strong>${ab.time}</strong></span>
        <span>O: <strong>$${ab.open.toFixed(2)}</strong></span>
        <span>H: <strong>$${ab.high.toFixed(2)}</strong></span>
        <span>L: <strong>$${ab.low.toFixed(2)}</strong></span>
        <span>C: <strong class="${cls}">$${ab.close.toFixed(2)} (${Number(chg) >= 0 ? '+' : ''}${chg}%)</strong></span>
        <span>Vol: <strong>${ab.volume >= 1e6 ? (ab.volume / 1e6).toFixed(2) + 'M' : Math.round(ab.volume / 1e3) + 'K'}</strong></span>
        ${vwapVal != null ? `<span style="color:#fb923c"><strong>VWAP: $${vwapVal.toFixed(2)}</strong></span>` : ''}
        ${e9 != null ? `<span style="color:#38bdf8">EMA9: $${e9.toFixed(2)}</span>` : ''}
        ${e20 != null ? `<span style="color:#fbbf24">EMA20: $${e20.toFixed(2)}</span>` : ''}
        ${e50 != null ? `<span style="color:#a78bfa">EMA50: $${e50.toFixed(2)}</span>` : ''}
      `;
    }
  }
}
