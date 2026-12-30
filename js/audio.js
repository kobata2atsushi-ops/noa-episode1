/* =========================================================
   N.O.A. Shared Audio Engine (Web Audio + 44.1kHz WAV fallback)
   ========================================================= */
(() => {
  'use strict';

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  let _host = { getState: () => ({ step: 'title', bpm: 88 }), toast: () => {} };
  const _state = () => (_host.getState ? _host.getState() : { step: 'title', bpm: 88 });
  const toast = (msg, dur) => { if (_host.toast) _host.toast(msg, dur); };

  /* =========================================================
     Synthesized PCM WAV Data URI Generator (HTML5 <audio> fallback)
     Works even when AudioContext is suspended/restricted in WebViews
     ========================================================= */
  function buildWavUrl(samples, sampleRate = 44100) {
    const numSamples = samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    try {
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
      }
    } catch (_) {}
    let bin = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  function makeToneWav(notes, sr = 44100) {
    const totalDur = Math.max(...notes.map(n => n.start + n.dur));
    const len = Math.floor(totalDur * sr);
    const buf = new Float32Array(len);
    for (const n of notes) {
      const i0 = Math.floor(n.start * sr);
      const i1 = Math.min(len, Math.floor((n.start + n.dur) * sr));
      for (let i = i0; i < i1; i++) {
        const t = (i - i0) / sr;
        const p = t / n.dur;
        const freq = n.fEnd ? n.fStart * Math.pow(n.fEnd / n.fStart, p) : n.fStart;
        const env = Math.min(1, t / 0.008) * Math.exp(-t * (n.decay || 6));
        const val = n.noise ? (Math.random() * 2 - 1) : Math.sin(2 * Math.PI * freq * t);
        buf[i] += val * (n.gain || 0.4) * env;
      }
    }
    return buildWavUrl(buf, sr);
  }

  const WAV_BANK = {};
  const initWavBank = () => {
    try {
      const uris = {
        ping:    makeToneWav([{ start: 0, dur: 0.28, fStart: 740, gain: 0.55, decay: 7 }, { start: 0.09, dur: 0.36, fStart: 1110, gain: 0.5, decay: 6 }]),
        tap:     makeToneWav([{ start: 0, dur: 0.07, fStart: 360, fEnd: 160, gain: 0.45, decay: 22 }]),
        clue:    makeToneWav([{ start: 0, dur: 0.22, fStart: 523, gain: 0.45, decay: 8 }, { start: 0.08, dur: 0.28, fStart: 659, gain: 0.45, decay: 7 }]),
        metal:   makeToneWav([{ start: 0, dur: 0.3, fStart: 1320, gain: 0.4, decay: 9 }, { start: 0, dur: 0.25, fStart: 1980, gain: 0.25, decay: 11 }]),
        drop:    makeToneWav([{ start: 0, dur: 0.35, fStart: 460, fEnd: 75, gain: 0.45, decay: 5 }]),
        purify:  makeToneWav([{ start: 0, dur: 0.8, fStart: 392, gain: 0.32, decay: 3 }, { start: 0.1, dur: 0.8, fStart: 494, gain: 0.3, decay: 3 }, { start: 0.2, dur: 0.9, fStart: 587, gain: 0.3, decay: 3 }]),
        shutter: makeToneWav([{ start: 0, dur: 0.09, fStart: 0, noise: true, gain: 0.7, decay: 26 }, { start: 0.16, dur: 0.4, fStart: 1180, fEnd: 200, gain: 0.38, decay: 5 }]),
        heart:   makeToneWav([{ start: 0, dur: 0.14, fStart: 128, fEnd: 46, gain: 0.52, decay: 11 }, { start: 0.18, dur: 0.12, fStart: 102, fEnd: 42, gain: 0.36, decay: 12 }]),
      };
      for (const [k, uri] of Object.entries(uris)) {
        const a = new Audio();
        a.preload = 'auto';
        a.playsInline = true;
        a.src = uri;
        a.volume = 0.85;
        WAV_BANK[k] = a;
      }
    } catch (e) {
      console.warn('WAV bank err: ' + e.message);
    }
  };


  const AudioFX = {
    bindHost(h) { _host = { ..._host, ...(h || {}) }; },
    ctx: null,
    master: null,
    enabled: true,
    mode: 'auto', // 'auto' | 'wav' | 'webaudio'
    rainGain: null,
    rainLowFilter: null,
    rainHighFilter: null,
    humGain: null,
    humOsc1: null,
    humOsc2: null,
    ambienceProfile: 'rain_station',
    ambientDetailTimer: null,
    initialized: false,
    heartbeatTimer: null,
    currentRainMode: 'outside',
    lastDiag: '未初期化',

    unlock() {
      try {
        if (navigator.audioSession && 'type' in navigator.audioSession) {
          navigator.audioSession.type = 'playback';
        }
      } catch (_) {}

      if (!Object.keys(WAV_BANK).length) initWavBank();

      if (!this.initialized) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          try {
            this.ctx = new AC();
            this.master = this.ctx.createGain();
            this.master.gain.value = this.enabled ? 0.92 : 0;
            const comp = this.ctx.createDynamicsCompressor();
            comp.threshold.value = -16; comp.ratio.value = 4;
            this.master.connect(comp); comp.connect(this.ctx.destination);
            this.initialized = true;
            this.ctx.onstatechange = () => this.updateStatusUI();
            this._setupRain();
            this._startHeartbeatLoop();
          } catch (e) {
            this.lastDiag = 'WA-err:' + e.message;
          }
        } else {
          this.lastDiag = 'AudioContext非対応';
        }
      }
      if (this.ctx && this.ctx.state !== 'running') {
        this.ctx.resume().then(() => this.updateStatusUI()).catch(err => {
          this.lastDiag = 'WA-resume:' + err.name;
          this.updateStatusUI();
        });
      }
      this.updateStatusUI();
    },

    updateStatusUI() {
      const st = this.ctx ? this.ctx.state : 'none';
      const txt = `WA:${st} | 方式:${this.mode} | ${this.lastDiag}`;
      const el = document.getElementById('dbg-audio');
      if (el) el.textContent = txt;
      const tEl = document.getElementById('title-audio-diag');
      if (tEl) tEl.textContent = `音声状態: ${st === 'running' ? '稼働中' : st} (${this.lastDiag})`;
      const btn = document.getElementById('btn-sound');
      if (btn) {
        if (!this.enabled) { btn.textContent = '消音'; btn.classList.remove('active', 'warn'); }
        else if (st === 'running' || this.mode === 'wav') { btn.textContent = '音ON'; btn.classList.add('active'); btn.classList.remove('warn'); }
        else { btn.textContent = '音ON'; btn.classList.add('warn'); btn.classList.remove('active'); }
      }
    },

    setEnabled(flag) {
      this.enabled = flag;
      if (this.master && this.ctx) this.master.gain.setTargetAtTime(flag ? 0.92 : 0, this.ctx.currentTime, 0.08);
      this.updateStatusUI();
    },

    _playWav(key) {
      const a = WAV_BANK[key];
      if (!a) return;
      try {
        a.currentTime = 0;
        const p = a.play();
        if (p && p.then) {
          p.then(() => { this.lastDiag = `WAV(${key}):OK`; this.updateStatusUI(); })
           .catch(err => { this.lastDiag = `WAV(${key}):${err.name}`; this.updateStatusUI(); });
        }
      } catch (e) {
        this.lastDiag = `WAV-exc:${e.message}`;
        this.updateStatusUI();
      }
    },

    _play(key, waFn) {
      if (!this.enabled) return;
      if (this.mode === 'wav') {
        this._playWav(key);
        return;
      }
      if (this.ctx && waFn) {
        if (this.ctx.state === 'running') {
          try { waFn(); this.lastDiag = `WA(${key}):OK`; this.updateStatusUI(); } catch (_) {}
        } else {
          this.ctx.resume().then(() => {
            if (this.enabled && this.ctx.state === 'running') {
              try { waFn(); this.lastDiag = `WA(${key}):OK`; this.updateStatusUI(); } catch (_) {}
            } else if (this.mode === 'auto') {
              this._playWav(key);
            }
          }).catch(() => { if (this.mode === 'auto') this._playWav(key); });
        }
        return;
      }
      if (this.mode === 'auto') this._playWav(key);
    },

    _setupRain() {
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 2, sr);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < data.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.04;
        b1 = 0.985 * b1 + w * 0.08;
        b2 = 0.950 * b2 + w * 0.14;
        data[i] = clamp((b0 + b1 + b2 + w * 0.08) * 1.4, -1, 1);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      this.rainLowFilter = this.ctx.createBiquadFilter(); this.rainLowFilter.type = 'lowpass'; this.rainLowFilter.frequency.value = 900;
      this.rainHighFilter = this.ctx.createBiquadFilter(); this.rainHighFilter.type = 'highpass'; this.rainHighFilter.frequency.value = 200;
      this.rainGain = this.ctx.createGain(); this.rainGain.gain.value = 0.0001;
      src.connect(this.rainLowFilter); this.rainLowFilter.connect(this.rainHighFilter);
      this.rainHighFilter.connect(this.rainGain); this.rainGain.connect(this.master);
      src.start();
      this._setupHum();
      this._startAmbientDetailLoop();
    },

    _setupHum() {
      const humFilter = this.ctx.createBiquadFilter();
      humFilter.type = 'lowpass';
      humFilter.frequency.value = 240;
      this.humGain = this.ctx.createGain();
      this.humGain.gain.value = 0.0001;

      const osc1 = this.ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.value = 60;
      const osc2 = this.ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.value = 120.5;
      const g1 = this.ctx.createGain(); g1.gain.value = 0.65;
      const g2 = this.ctx.createGain(); g2.gain.value = 0.35;

      osc1.connect(g1); g1.connect(humFilter);
      osc2.connect(g2); g2.connect(humFilter);
      humFilter.connect(this.humGain);
      this.humGain.connect(this.master);
      osc1.start();
      osc2.start();
      this.humOsc1 = osc1;
      this.humOsc2 = osc2;
    },

    _startAmbientDetailLoop() {
      if (this.ambientDetailTimer) return;
      const tick = () => {
        const st = _state();
        const active = this.enabled && this.ctx && this.ctx.state === 'running' && this.mode !== 'wav';
        const isDeduce = st.step === 'deduce';
        const isTitle = st.step === 'title';
        const prof = this.ambienceProfile || 'rain_station';
        if (active && !isDeduce && !isTitle) {
          if (prof === 'hospital_hum') {
            // Subtle distant water-pipe drip or faint fluorescent buzz spike
            const t = this.ctx.currentTime;
            if (Math.random() < 0.72) {
              const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
              osc.type = 'sine';
              const f = 1480 + Math.random() * 520;
              osc.frequency.setValueAtTime(f, t);
              osc.frequency.exponentialRampToValueAtTime(f * 0.56, t + 0.08);
              g.gain.setValueAtTime(0.0001, t);
              g.gain.exponentialRampToValueAtTime(0.018, t + 0.008);
              g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
              osc.connect(g); g.connect(this.master);
              osc.start(t); osc.stop(t + 0.16);
            } else if (this.humGain) {
              this.humGain.gain.setValueAtTime(0.016, t);
              this.humGain.gain.exponentialRampToValueAtTime(0.007, t + 0.25);
            }
          } else if (prof === 'apartment_wind') {
            // Subtle muffled concrete wind gust swell
            if (this.rainGain && this.rainLowFilter) {
              const t = this.ctx.currentTime;
              this.rainLowFilter.frequency.setTargetAtTime(420 + Math.random() * 240, t, 0.8);
              this.rainLowFilter.frequency.setTargetAtTime(250, t + 1.8, 1.4);
            }
          } else if (prof === 'school_night') {
            // Faint distant night wind shimmer / gentle wooden building hush
            if (Math.random() < 0.45 && this.rainLowFilter) {
              const t = this.ctx.currentTime;
              this.rainLowFilter.frequency.setTargetAtTime(520 + Math.random() * 200, t, 1.2);
              this.rainLowFilter.frequency.setTargetAtTime(280, t + 2.4, 1.6);
            }
          }
        }
        const nextMs = prof === 'hospital_hum' ? (4200 + Math.random() * 4800) : (5200 + Math.random() * 5000);
        this.ambientDetailTimer = setTimeout(tick, nextMs);
      };
      this.ambientDetailTimer = setTimeout(tick, 3200);
    },

    setAmbienceProfile(profile) {
      this.ambienceProfile = profile || 'rain_station';
      this.setRainMode(this.currentRainMode || 'inside');
    },

    setRainMode(mode) {
      this.currentRainMode = mode;
      if (!this.ctx || !this.rainGain) return;
      const t = this.ctx.currentTime;
      const prof = this.ambienceProfile || 'rain_station';
      const isTitle = _state().step === 'title';

      const table = {
        rain_station: {
          outside:  { lvl: 0.036, lp: 2200, hp: 300, hum: 0.0 },
          inside:   { lvl: 0.014, lp: 640,  hp: 180, hum: 0.0 },
          platform: { lvl: 0.026, lp: 1500, hp: 250, hum: 0.0 },
          quiet:    { lvl: 0.008, lp: 500,  hp: 160, hum: 0.0 },
          deduce:   { lvl: 0.003, lp: 380,  hp: 160, hum: 0.0 },
        },
        school_night: {
          outside:  { lvl: 0.011, lp: 520,  hp: 140, hum: 0.0015 },
          inside:   { lvl: 0.006, lp: 340,  hp: 110, hum: 0.0020 },
          platform: { lvl: 0.009, lp: 460,  hp: 130, hum: 0.0010 },
          quiet:    { lvl: 0.003, lp: 260,  hp: 100, hum: 0.0025 },
          deduce:   { lvl: 0.0015,lp: 220,  hp: 100, hum: 0.0 },
        },
        hospital_hum: {
          outside:  { lvl: 0.005, lp: 280,  hp: 90,  hum: 0.009 },
          inside:   { lvl: 0.004, lp: 240,  hp: 80,  hum: 0.011 },
          platform: { lvl: 0.004, lp: 260,  hp: 85,  hum: 0.008 },
          quiet:    { lvl: 0.0025,lp: 190,  hp: 75,  hum: 0.007 },
          deduce:   { lvl: 0.001, lp: 160,  hp: 70,  hum: 0.002 },
        },
        apartment_wind: {
          outside:  { lvl: 0.018, lp: 560,  hp: 110, hum: 0.005 },
          inside:   { lvl: 0.007, lp: 300,  hp: 90,  hum: 0.006 },
          platform: { lvl: 0.012, lp: 420,  hp: 100, hum: 0.004 },
          quiet:    { lvl: 0.003, lp: 210,  hp: 80,  hum: 0.005 },
          deduce:   { lvl: 0.0015,lp: 180,  hp: 80,  hum: 0.0015 },
        },
      };
      const set = table[prof] || table.rain_station;
      const cfg = set[mode] || set.inside;
      const titleScale = isTitle ? 0.65 : 1.0;

      this.rainLowFilter.frequency.setTargetAtTime(cfg.lp, t, 0.35);
      this.rainHighFilter.frequency.setTargetAtTime(cfg.hp, t, 0.35);
      this.rainGain.gain.setTargetAtTime(this.enabled ? (cfg.lvl * titleScale) : 0, t, 0.35);
      if (this.humGain) {
        if (this.humOsc1 && this.humOsc2) {
          const baseF = prof === 'hospital_hum' ? 60 : (prof === 'apartment_wind' ? 50 : 55);
          this.humOsc1.frequency.setTargetAtTime(baseF, t, 0.3);
          this.humOsc2.frequency.setTargetAtTime(baseF * 2 + 0.5, t, 0.3);
        }
        this.humGain.gain.setTargetAtTime(this.enabled ? (cfg.hum * titleScale) : 0, t, 0.45);
      }
      if (this.setBgmMood) {
        const mood = _state().step === 'deduce' ? 'deduce' : mode;
        this.setBgmMood(mood);
      }
    },

    _startHeartbeatLoop() {
      const tick = () => {
        const bpm = clamp(_state().bpm, 60, 150);
        const interval = 60000 / bpm;
        if (this.enabled && _state().step !== 'title' && this.ctx && this.ctx.state === 'running' && this.mode !== 'wav') {
          const vol = _state().step === 'deduce' ? 0.05 : (bpm > 112 ? 0.34 : bpm > 96 ? 0.22 : 0.11);
          this._thump(vol, 132, 48);
          setTimeout(() => {
            if (this.enabled && this.ctx && this.ctx.state === 'running') this._thump(vol * 0.68, 108, 42);
          }, Math.min(210, interval * 0.25));
        }
        this.heartbeatTimer = setTimeout(tick, interval);
      };
      tick();
    },

    _thump(gainVal, fStart, fEnd) {
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fStart, t);
      osc.frequency.exponentialRampToValueAtTime(fEnd, t + 0.13);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gainVal, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
      osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.21);
    },

    noaPing() {
      this._play('ping', () => {
        const t = this.ctx.currentTime;
        [740, 1110].forEach((f, idx) => {
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t + idx * 0.09);
          g.gain.setValueAtTime(0.001, t + idx * 0.09);
          g.gain.exponentialRampToValueAtTime(0.24, t + idx * 0.09 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.09 + 0.45);
          osc.connect(g); g.connect(this.master); osc.start(t + idx * 0.09); osc.stop(t + idx * 0.09 + 0.48);
        });
      });
    },

    click() {
      this._play('tap', () => {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(580, t); osc.frequency.exponentialRampToValueAtTime(220, t + 0.055);
        g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
        osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.07);
      });
    },

    inspectTap(isClue) {
      this._play(isClue ? 'clue' : 'tap', () => {
        const t = this.ctx.currentTime;
        const freqs = isClue ? [523.25, 659.25] : [300];
        freqs.forEach((f, i) => {
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = isClue ? 'sine' : 'triangle';
          osc.frequency.setValueAtTime(f, t + i * 0.07);
          if (!isClue) osc.frequency.exponentialRampToValueAtTime(160, t + 0.08);
          g.gain.setValueAtTime(0.001, t + i * 0.07);
          g.gain.exponentialRampToValueAtTime(isClue ? 0.22 : 0.14, t + i * 0.07 + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + (isClue ? 0.34 : 0.09));
          osc.connect(g); g.connect(this.master); osc.start(t + i * 0.07); osc.stop(t + i * 0.07 + (isClue ? 0.36 : 0.1));
        });
      });
    },

    metalClink() {
      this._play('metal', () => {
        const t = this.ctx.currentTime;
        [1320, 1980, 2640].forEach((f, i) => {
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.18 / (i + 1), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28 + i * 0.06);
          osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.36);
        });
      });
    },

    sprayHiss() {
      this._play('tap', () => {
        const t = this.ctx.currentTime;
        const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * 0.15), this.ctx.sampleRate);
        const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource(); src.buffer = buf;
        const filt = this.ctx.createBiquadFilter(); filt.type = 'highpass'; filt.frequency.value = 2200;
        const g = this.ctx.createGain(); g.gain.setValueAtTime(0.22, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        src.connect(filt); filt.connect(g); g.connect(this.master); src.start(t);
      });
    },

    signalDrop() {
      this._play('drop', () => {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.type = 'sawtooth'; osc.frequency.setValueAtTime(480, t); osc.frequency.exponentialRampToValueAtTime(75, t + 0.38);
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
        g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        osc.connect(lp); lp.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.42);
      });
    },

    pianoNote(note) {
      const FREQ = {
        C4: 261.63, 'C#4': 277.18, D4: 293.66, 'D#4': 311.13, E4: 329.63,
        F4: 349.23, 'F#4': 369.99, G4: 392.00, 'G#4': 415.30, A4: 440.00,
        'A#4': 466.16, B4: 493.88, C5: 523.25
      };
      const f = FREQ[note] || 261.63;
      this._play('piano', () => {
        const t = this.ctx.currentTime;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(Math.min(3400, f * 7), t);
        lp.frequency.exponentialRampToValueAtTime(Math.max(520, f * 1.9), t + 1.15);
        lp.connect(this.master);
        [[1, 0.28, 'triangle'], [2, 0.11, 'sine'], [3, 0.045, 'sine']].forEach(([mult, amp, type]) => {
          const osc = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(f * mult, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(amp, t + 0.012);
          g.gain.exponentialRampToValueAtTime(amp * 0.32, t + 0.28);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
          osc.connect(g); g.connect(lp);
          osc.start(t); osc.stop(t + 1.38);
        });
      });
    },

    purifyChord() {
      this._play('purify', () => {
        const t = this.ctx.currentTime;
        [392.0, 493.88, 587.33, 783.99].forEach((f, idx) => {
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(f, t + idx * 0.12);
          g.gain.setValueAtTime(0.0001, t + idx * 0.12);
          g.gain.exponentialRampToValueAtTime(0.18, t + idx * 0.12 + 0.08);
          g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.12 + 1.6);
          osc.connect(g); g.connect(this.master); osc.start(t + idx * 0.12); osc.stop(t + idx * 0.12 + 1.7);
        });
      });
    },

    shutter() {
      this._play('shutter', () => {
        const t = this.ctx.currentTime;
        const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * 0.09), this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (d.length * 0.2));
        const src = this.ctx.createBufferSource(); src.buffer = buf;
        const g = this.ctx.createGain(); g.gain.setValueAtTime(0.42, t);
        src.connect(g); g.connect(this.master); src.start(t);
        setTimeout(() => {
          if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
          const t2 = this.ctx.currentTime;
          const osc = this.ctx.createOscillator(), g2 = this.ctx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(1180, t2); osc.frequency.exponentialRampToValueAtTime(190, t2 + 0.52);
          g2.gain.setValueAtTime(0.18, t2); g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.58);
          osc.connect(g2); g2.connect(this.master); osc.start(t2); osc.stop(t2 + 0.6);
        }, 160);
      });
    },

    breathe() {
      this._play('heart', () => {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.type = 'sine'; osc.frequency.setValueAtTime(280, t); osc.frequency.linearRampToValueAtTime(190, t + 0.5);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
        osc.connect(g); g.connect(this.master); osc.start(t); osc.stop(t + 0.58);
      });
    },

    _bgmTimer: null,
    _bgmMood: 'quiet',
    _bgmStep: 0,

    _bellNote(freq, startDelay = 0, dur = 1.4, peak = 0.16, wave = 'triangle', echo = true) {
      if (!this.ctx || this.ctx.state !== 'running' || !this.enabled) return;
      const playAt = (offset, vol) => {
        const t = this.ctx.currentTime + offset;
        const osc = this.ctx.createOscillator();
        const overtone = this.ctx.createOscillator();
        const lp = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, t);
        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(freq * 2.002, t);
        const og = this.ctx.createGain();
        og.gain.value = 0.22;
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2800, t);
        lp.frequency.exponentialRampToValueAtTime(680, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(lp);
        overtone.connect(og); og.connect(lp);
        lp.connect(g); g.connect(this.master);
        osc.start(t); overtone.start(t);
        osc.stop(t + dur + 0.05); overtone.stop(t + dur + 0.05);
      };
      playAt(startDelay, peak);
      if (echo) {
        playAt(startDelay + 0.21, peak * 0.34);
        playAt(startDelay + 0.45, peak * 0.14);
      }
    },

    _subSwell(freq, startDelay = 0, dur = 1.9, peak = 0.2) {
      if (!this.ctx || this.ctx.state !== 'running' || !this.enabled) return;
      const t = this.ctx.currentTime + startDelay;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      lp.type = 'lowpass'; lp.frequency.value = 260;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.18);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(lp); lp.connect(g); g.connect(this.master);
      osc.start(t); osc.stop(t + dur + 0.06);
    },

    itemGetJingle(accent = 'amber') {
      this._play('clue', () => {
        if (accent === 'cyan') {
          // Chilling ghostly half-diminished phrase
          this._subSwell(110.0, 0, 2.2, 0.16);
          const notes = [440.0, 622.25, 587.33, 523.25]; // A4 -> Eb5 -> D5 -> C5
          notes.forEach((f, i) => this._bellNote(f, i * 0.14, 1.55, 0.15, 'sine', true));
        } else {
          // Classic suspenseful mystery "ta-ra-ri-n!" (D minor dim-add9 shimmer)
          this._subSwell(73.42, 0, 2.1, 0.2); // D2
          const notes = [293.66, 349.23, 415.30, 659.25]; // D4 -> F4 -> Ab4 -> E5
          const delays = [0.0, 0.12, 0.24, 0.39];
          notes.forEach((f, i) => this._bellNote(f, delays[i], i === 3 ? 1.9 : 1.0, i === 3 ? 0.19 : 0.14, 'triangle', true));
        }
      });
    },

    nurseCall() {
      this._play('sfx', () => {
        // Two eerie, dry inpatient nurse-call double beeps
        [0.0, 0.22, 0.72, 0.94].forEach((delay, idx) => {
          const t = this.ctx.currentTime + delay;
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(idx % 2 === 0 ? 1174.66 : 987.77, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.11, t + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.18);
        });
      });
    },

    intercomChime() {
      this._play('sfx', () => {
        // Classic dull Japanese apartment "Pin-Poon..." intercom chime
        [{ f: 659.25, d: 0.0, len: 0.55 }, { f: 523.25, d: 0.42, len: 0.95 }].forEach(n => {
          this._bellNote(n.f, n.d, n.len, 0.14, 'triangle', true);
        });
      });
    },

    mailFlap() {
      this._play('sfx', () => {
        // Hollow metallic "clack" of a door mail slot closing
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(220, t);
        osc.frequency.exponentialRampToValueAtTime(75, t + 0.09);
        g.gain.setValueAtTime(0.18, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
        osc.connect(g); g.connect(this.master);
        osc.start(t); osc.stop(t + 0.12);
        const osc2 = this.ctx.createOscillator(), g2 = this.ctx.createGain();
        osc2.type = 'square';
        osc2.frequency.setValueAtTime(640, t + 0.04);
        osc2.frequency.exponentialRampToValueAtTime(190, t + 0.08);
        g2.gain.setValueAtTime(0.05, t + 0.04);
        g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        osc2.connect(g2); g2.connect(this.master);
        osc2.start(t + 0.04); osc2.stop(t + 0.10);
      });
    },

    revealSting() {
      this._play('drop', () => {
        this._subSwell(73.42, 0, 1.6, 0.28);
        this._subSwell(110.0, 0.02, 1.4, 0.18);
        // Eerie high minor-second string shimmer
        [622.25, 659.25].forEach(f => {
          const t = this.ctx.currentTime;
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 0.985, t + 1.2);
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 3;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.11, t + 0.06);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
          osc.connect(bp); bp.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 1.3);
        });
      });
    },

    endingTheme() {
      this._play('purify', () => {
        // Bittersweet music-box chord progression: Dm -> Bb -> Gm -> A
        const chords = [
          [293.66, 349.23, 440.0, 587.33],
          [233.08, 293.66, 349.23, 523.25],
          [196.0, 293.66, 349.23, 466.16],
          [220.0, 277.18, 329.63, 440.0],
        ];
        chords.forEach((ch, ci) => {
          const base = ci * 1.45;
          this._subSwell(ch[0] * 0.5, base, 1.8, 0.11);
          ch.forEach((f, ni) => this._bellNote(f, base + ni * 0.18, 2.1, 0.1, 'sine', true));
        });
      });
    },

    _clockTick(accent) {
      if (!this.ctx || !this.master) return;
      try {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(accent ? 2180 : 1620, t);
        osc.frequency.exponentialRampToValueAtTime(accent ? 860 : 620, t + 0.022);
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass'; hp.frequency.value = 950;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(accent ? 0.042 : 0.026, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
        osc.connect(hp); hp.connect(g); g.connect(this.master);
        osc.start(t); osc.stop(t + 0.035);
      } catch (_) {}
    },

    setBgmMood(mood) {
      const changed = this._bgmMood !== mood;
      this._bgmMood = mood;
      if (changed && this._bgmTimer) {
        clearTimeout(this._bgmTimer);
        this._bgmTimer = null;
        if (mood === 'deduce') this._deduceStep = 0;
      }
      if (this._bgmTimer) return;
      const profilePools = {
        rain_station: {
          outside: [293.66, 349.23, 329.63, 220.0, 415.30],
          inside:  [261.63, 311.13, 293.66, 196.0, 392.0],
          offline: [440.0, 415.30, 311.13, 220.0],
          platform:[293.66, 329.63, 440.0, 523.25],
          quiet:   [293.66, 440.0],
        },
        school_night: {
          outside: [329.63, 392.00, 440.00, 329.63, 261.63], // nostalgic A minor / C music box
          inside:  [329.63, 293.66, 261.63, 392.00, 440.00],
          offline: [261.63, 329.63, 392.00, 246.94],
          platform:[261.63, 329.63, 392.00, 523.25],
          quiet:   [329.63, 261.63, 392.00],
        },
        hospital_hum: {
          outside: [277.18, 293.66, 207.65, 220.00],         // cold eerie half-step suspense
          inside:  [246.94, 233.08, 185.00, 220.00],
          offline: [233.08, 220.00, 155.56],
          platform:[293.66, 329.63, 440.00],
          quiet:   [233.08, 220.00],
        },
        apartment_wind: {
          outside: [220.00, 233.08, 196.00, 174.61],         // claustrophobic minor-second drone
          inside:  [207.65, 196.00, 155.56, 220.00],
          offline: [196.00, 185.00, 146.83],
          platform:[261.63, 293.66, 392.00],
          quiet:   [207.65, 196.00],
        },
      };
      const pools = profilePools[this.ambienceProfile] || profilePools.rain_station;
      // Deduction mode: rhythmic intellectual mystery progression (Dm9 -> Bbmaj7 -> Gm9 -> A7sus4)
      const deduceChords = [
        { bass: 73.42,  arp: [293.66, 349.23, 440.00, 659.25, 523.25, 440.00, 349.23, 329.63] },
        { bass: 58.27,  arp: [233.08, 293.66, 349.23, 523.25, 440.00, 349.23, 293.66, 329.63] },
        { bass: 98.00,  arp: [196.00, 293.66, 349.23, 466.16, 440.00, 349.23, 293.66, 233.08] },
        { bass: 110.00, arp: [220.00, 293.66, 329.63, 440.00, 392.00, 329.63, 277.18, 220.00] },
      ];
      this._deduceStep = this._deduceStep || 0;
      const tick = () => {
        const isPlay = this.enabled && _state().step !== 'title' && this.ctx && this.ctx.state === 'running' && this.mode !== 'wav';
        if (this._bgmMood === 'deduce') {
          if (isPlay) {
            const st = this._deduceStep++;
            const ch = deduceChords[Math.floor(st / 8) % deduceChords.length];
            const pos = st % 8;
            // Subtle clockwork tick every beat
            if (pos % 2 === 0) this._clockTick(pos === 0 || pos === 4);
            // Crisp crystalline arpeggio
            const freq = ch.arp[pos];
            const vol = (pos === 0 || pos === 4) ? 0.068 : 0.046;
            this._bellNote(freq, 0, pos % 4 === 0 ? 1.15 : 0.72, vol, 'triangle', pos === 3 || pos === 7);
            // Deep thinking bass swell at chord start
            if (pos === 0) this._subSwell(ch.bass, 0.02, 2.5, 0.12);
            // Occasional high glistening insight overtone
            if (pos === 6) this._bellNote(freq * 2, 0.04, 0.9, 0.022, 'sine', true);
          }
          this._bgmTimer = setTimeout(tick, 310);
          return;
        }
        const waitMs = this._bgmMood === 'offline' ? 4600 : this._bgmMood === 'quiet' ? 5200 : 3200;
        if (isPlay) {
          const notes = pools[this._bgmMood] || pools.outside;
          const n = notes[this._bgmStep % notes.length];
          this._bgmStep++;
          this._bellNote(n, 0, 2.8, this._bgmMood === 'offline' ? 0.036 : 0.045, 'sine', true);
          if (this._bgmStep % 2 === 0 && this._bgmMood !== 'quiet') {
            this._subSwell(n * 0.25, 0.05, 3.4, 0.075);
          }
        }
        this._bgmTimer = setTimeout(tick, waitMs + Math.random() * 900);
      };
      tick();
    },

    ghostWhisper() {
      this._play('drop', () => {
        const t = this.ctx.currentTime;
        // Soft airy filtered noise breath
        const buf = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * 0.85), this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource(); src.buffer = buf;
        const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1400, t); bp.frequency.exponentialRampToValueAtTime(520, t + 0.8);
        bp.Q.value = 3.2;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.0001, t);
        ng.gain.exponentialRampToValueAtTime(0.09, t + 0.14);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.82);
        src.connect(bp); bp.connect(ng); ng.connect(this.master);
        src.start(t); src.stop(t + 0.85);
        // Subtle descending glassy harmonic
        const osc = this.ctx.createOscillator(), og = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(520, t);
        osc.frequency.exponentialRampToValueAtTime(370, t + 0.72);
        og.gain.setValueAtTime(0.0001, t);
        og.gain.exponentialRampToValueAtTime(0.045, t + 0.12);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.76);
        osc.connect(og); og.connect(this.master);
        osc.start(t); osc.stop(t + 0.78);
      });
    },

    memoryEcho() {
      this._play('purify', () => {
        // Emotional cold nostalgic chord (Dm add9 / suspended) with gentle echo
        const notes = [293.66, 440.0, 523.25, 659.25];
        this._subSwell(146.83, 0, 2.4, 0.1);
        notes.forEach((f, idx) => this._bellNote(f, 0.06 + idx * 0.14, 2.2, 0.085, 'sine', true));
      });
    },

    dtmfTone(digit) {
      if (!this.enabled) return;
      this.unlock();
      if (!this.ctx || this.ctx.state !== 'running' || this.mode === 'wav') return;
      const rows = { '1':697,'2':697,'3':697,'4':770,'5':770,'6':770,'7':852,'8':852,'9':852,'*':941,'0':941,'#':941 };
      const cols = { '1':1209,'4':1209,'7':1209,'*':1209,'2':1336,'5':1336,'8':1336,'0':1336,'3':1477,'6':1477,'9':1477,'#':1477 };
      const f1 = rows[digit], f2 = cols[digit];
      if (!f1 || !f2) return;
      try {
        const t = this.ctx.currentTime;
        [f1, f2].forEach(f => {
          const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.075, t + 0.008);
          g.gain.setValueAtTime(0.075, t + 0.09);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.125);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.13);
        });
      } catch (_) {}
    },

    phoneRing() {
      this._play('ping', () => {
        const t = this.ctx.currentTime;
        [0, 0.36].forEach(off => {
          const o1 = this.ctx.createOscillator(), o2 = this.ctx.createOscillator(), g = this.ctx.createGain();
          o1.type = 'sine'; o2.type = 'sine';
          o1.frequency.setValueAtTime(400, t + off); o2.frequency.setValueAtTime(440, t + off);
          g.gain.setValueAtTime(0.0001, t + off);
          g.gain.exponentialRampToValueAtTime(0.06, t + off + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.28);
          o1.connect(g); o2.connect(g); g.connect(this.master);
          o1.start(t + off); o2.start(t + off); o1.stop(t + off + 0.3); o2.stop(t + off + 0.3);
        });
      });
    },

    phoneBusy() {
      this._play('click', () => {
        const t = this.ctx.currentTime;
        [0, 0.24, 0.48].forEach(off => {
          const o = this.ctx.createOscillator(), g = this.ctx.createGain();
          o.type = 'sine'; o.frequency.setValueAtTime(400, t + off);
          g.gain.setValueAtTime(0.0001, t + off);
          g.gain.exponentialRampToValueAtTime(0.07, t + off + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.15);
          o.connect(g); g.connect(this.master);
          o.start(t + off); o.stop(t + off + 0.16);
        });
      });
    },

    lockClick(ok) {
      if (ok) {
        this._play('metal', () => {
          this._bellNote(523.25, 0.02, 0.4, 0.11, 'triangle', false);
          this._bellNote(783.99, 0.14, 0.85, 0.12, 'sine', true);
        });
      } else {
        this.click();
      }
    },

    _lastBlip: 0,
    textBlip(speaker, ch) {
      if (!this.enabled) return;
      // Skip whitespace & punctuation so rhythm feels natural like classic DQ / Undertale
      if (!ch || /[\s。、…！？」『』「（）()—―・,.:;\-─\n\r]/.test(ch)) return;
      const now = performance.now();
      const minGap = speaker === 'noa' || speaker === 'log' ? 52 : speaker === 'spirit' ? 78 : 58;
      if (now - this._lastBlip < minGap) return;
      this._lastBlip = now;

      if (!this.ctx || this.ctx.state !== 'running' || this.mode === 'wav') return;
      try {
        const t = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        const jitter = (Math.random() - 0.5);

        if (speaker === 'noa') {
          // Cold digital AI chirp
          const steps = [880, 960, 1040, 1120];
          const base = steps[Math.floor(Math.random() * steps.length)];
          osc.type = 'square';
          osc.frequency.setValueAtTime(base, t);
          osc.frequency.setValueAtTime(base * 0.92, t + 0.022);
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass'; lp.frequency.value = 1800;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.075, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.042);
          osc.connect(lp); lp.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.046);
        } else if (speaker === 'mio') {
          // Soft warm young-woman voice blip
          const f = 560 + jitter * 70;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 1.06, t + 0.032);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.11, t + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.048);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.052);
        } else if (speaker === 'aoi') {
          // Gentle soft nostalgic young-woman voice blip (Aoi)
          const f = 490 + jitter * 48;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 1.03, t + 0.048);
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass'; lp.frequency.value = 1650;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.11, t + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
          osc.connect(lp); lp.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.065);
        } else if (speaker === 'echo') {
          // Warm ghostly tape-like voice echo
          const f = 330 + jitter * 45;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 0.91, t + 0.065);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.095, t + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.072);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.078);
        } else if (speaker === 'spirit') {
          // Hollow eerie whisper-tone (Ritsu)
          const f = 275 + jitter * 40;
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 0.86, t + 0.068);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.1, t + 0.014);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.08);
        } else if (speaker === 'log') {
          // Crisp teletype terminal tick
          const f = 1320 + jitter * 140;
          osc.type = 'square';
          osc.frequency.setValueAtTime(f, t);
          const hp = this.ctx.createBiquadFilter();
          hp.type = 'highpass'; hp.frequency.value = 900;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.048, t + 0.002);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.022);
          osc.connect(hp); hp.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.025);
        } else if (speaker === 'clue') {
          // Bright discovery blip
          const f = 680 + jitter * 45;
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.095, t + 0.005);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
          osc.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.044);
        } else {
          // Classic Dragon Quest style soft wooden narration blip
          const f = 365 + jitter * 28;
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          osc.frequency.exponentialRampToValueAtTime(f * 0.94, t + 0.03);
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass'; lp.frequency.value = 950;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.11, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
          osc.connect(lp); lp.connect(g); g.connect(this.master);
          osc.start(t); osc.stop(t + 0.042);
        }
      } catch (_) {}
    },

    testBoth() {
      this.unlock();
      this.setEnabled(true);
      const fireWA = () => {
        if (!this.ctx) return;
        try {
          const t = this.ctx.currentTime;
          [740, 1110, 1480].forEach((f, idx) => {
            const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(f, t + idx * 0.09);
            g.gain.setValueAtTime(0.001, t + idx * 0.09);
            g.gain.exponentialRampToValueAtTime(0.28, t + idx * 0.09 + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, t + idx * 0.09 + 0.35);
            osc.connect(g); g.connect(this.master);
            osc.start(t + idx * 0.09); osc.stop(t + idx * 0.09 + 0.38);
          });
          this.lastDiag = 'WA(test):OK';
        } catch (e) {
          this.lastDiag = 'WA-err:' + e.name;
        }
        this.updateStatusUI();
      };
      if (this.ctx) {
        if (this.ctx.state === 'running') {
          fireWA();
        } else {
          this.ctx.resume().then(fireWA).catch(err => {
            this.lastDiag = 'WA-resume:' + err.name;
            this.updateStatusUI();
          });
        }
      }
      if (!this.ctx || this.mode === 'wav') {
        const probe = new Audio();
        const cap = probe.canPlayType ? probe.canPlayType('audio/wav') : 'no-api';
        this.lastDiag = `WA:なし | wavCap:${cap || 'none'} → 再生試行`;
        this._playWav('ping');
      }
      this.updateStatusUI();
      setTimeout(() => toast(`音テスト → ${this.lastDiag}`), 280);
    }
  };


  const globalUnlock = () => AudioFX.unlock();
  document.addEventListener('pointerdown', globalUnlock, { passive: true });
  document.addEventListener('touchend', globalUnlock, { passive: true });

  window.AudioFX = AudioFX;
})();
