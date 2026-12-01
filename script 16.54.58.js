/* catdash. Автономный Web Audio инструмент: состояние → звук → интерфейс. Настройки эффектов заданы эскизами. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const copy = value => JSON.parse(JSON.stringify(value));
  const noteNames = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const noteName = midi => `${noteNames[midi % 12]}${Math.floor(midi / 12) - 1}`;
  const scale = [0, 2, 3, 5, 7, 8, 10];
  const scaleNotes = Array.from({ length: 49 }, (_, n) => n + 36).filter(n => scale.includes(n % 12));
  const waveNames = { sine: 'Чистый', triangle: 'Мягкий', sawtooth: 'Яркий', square: 'Плотный' };
  const specs = {
    cutoff: { label: 'Тембр', min: 80, max: 14000, step: 1, log: true, format: v => `${Math.round(Math.log(v / 80) / Math.log(14000 / 80) * 100)}%` },
    delay: { label: 'Эхо', min: 0, max: .7, step: .01, format: v => `${Math.round(v / .7 * 100)}%` },
    volume: { label: 'Громкость', min: 0, max: 1, step: .01, format: v => `${Math.round(v * 100)}%` }
  };
  const sequence = (notes, active) => notes.map((note, i) => ({ note, on: active.includes(i) }));
  const baseTracks = [
    { wave: 'sawtooth', cutoff: 950, resonance: 2.8, attack: .01, decay: .24, sustain: .24, release: .16, drive: .18, delay: .12, volume: .65, pan: -.42, mute: false,
      steps: sequence([36, 36, 43, 36, 46, 36, 43, 39, 36, 36, 43, 46, 44, 43, 39, 43], [0, 3, 4, 6, 8, 10, 12, 14]) },
    { wave: 'triangle', cutoff: 4200, resonance: 1.6, attack: .015, decay: .3, sustain: .35, release: .48, drive: .06, delay: .32, volume: .52, pan: .42, mute: false,
      steps: sequence([60, 67, 63, 70, 67, 63, 72, 67, 68, 67, 63, 70, 67, 62, 63, 58], [0, 2, 3, 6, 7, 9, 11, 14]) }
  ];
  const presets = {
    orbit: { tempo: 108, swing: 0, master: 58, tracks: copy(baseTracks) },
    night: { tempo: 82, swing: 24, master: 58, tracks: baseTracks.map((track, i) => ({ ...copy(track), wave: i ? 'sine' : 'triangle', cutoff: i ? 2400 : 650, attack: i ? .18 : .025, release: i ? .9 : .3, delay: i ? .5 : .25, drive: .03,
      steps: sequence(i ? [60, 63, 67, 70, 74, 70, 67, 63, 68, 72, 75, 72, 67, 63, 62, 58] : [36, 36, 43, 36, 39, 43, 39, 36, 44, 44, 43, 44, 46, 43, 39, 43], i ? [0, 3, 6, 8, 11, 14] : [0, 4, 7, 8, 12, 15]) })) },
    pulse: { tempo: 132, swing: 10, master: 52, tracks: baseTracks.map((track, i) => ({ ...copy(track), wave: i ? 'sawtooth' : 'square', cutoff: i ? 3200 : 720, attack: .005, decay: .12, sustain: .08, release: .08, drive: i ? .2 : .38, delay: i ? .22 : .08,
      steps: sequence(i ? [72, 67, 63, 60, 72, 70, 67, 63, 75, 72, 68, 65, 74, 70, 67, 62] : [36, 36, 48, 36, 36, 43, 36, 48, 39, 39, 51, 39, 34, 34, 46, 34].map(n => Math.max(36, n)), i ? [1, 3, 5, 7, 9, 10, 13, 15] : [0, 2, 4, 6, 8, 10, 12, 14]) })) }
  };
  let state = copy(presets.orbit);
  let octave = 4;
  let toastTimer;
  function toast(message) {
    $('#toast').textContent = message;
    $('#toast').classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 2800);
  }

  // Каждый канал имеет собственные фильтр, перегруз, delay с feedback и панораму.
  // На общем выходе стоит компрессор. Сэмплы и внешние библиотеки не нужны.
  class AudioEngine {
    constructor() { this.ctx = null; this.channels = []; this.notes = new Set(); }
    async init() {
      if (!this.ctx) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) throw new Error('В этом браузере нет Web Audio. Открой инструмент в Chrome, Safari или Firefox.');
        this.ctx = new AudioContext();
        const ctx = this.ctx;
        this.master = ctx.createGain();
        this.compressor = ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = .003;
        this.compressor.release.value = .2;
        this.master.connect(this.compressor);
        this.compressor.connect(ctx.destination);
        this.splitter = ctx.createChannelSplitter(2);
        this.compressor.connect(this.splitter);
        this.analysers = [0, 1].map(i => {
          const node = ctx.createAnalyser();
          node.fftSize = 2048;
          this.splitter.connect(node, i);
          return node;
        });
        this.buffers = this.analysers.map(node => new Float32Array(node.fftSize));
        this.buildChannels();
        this.setMaster();
        ctx.addEventListener('statechange', () => {
          if (ctx.state === 'suspended' && clock.running) {
            clock.pause();
            toast('Аудио приостановлено браузером. Нажми «Играть», чтобы продолжить.');
          }
        });
      }
      if (this.ctx.state === 'suspended') await this.ctx.resume();
    }
    buildChannels() {
      this.channels.forEach(channel => channel.nodes.forEach(node => node.disconnect()));
      this.channels = state.tracks.map((track, i) => {
        const ctx = this.ctx;
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
        const drive = ctx.createWaveShaper(); drive.oversample = '2x';
        const level = ctx.createGain();
        const delay = ctx.createDelay(2);
        const feedback = ctx.createGain(); feedback.gain.value = .32;
        const wet = ctx.createGain();
        const pan = ctx.createStereoPanner();
        filter.connect(drive); drive.connect(level);
        level.connect(pan); level.connect(delay);
        delay.connect(feedback); feedback.connect(delay);
        delay.connect(wet); wet.connect(pan); pan.connect(this.master);
        const visual = ctx.createAnalyser(); visual.fftSize = 256;
        pan.connect(visual);
        const channel = { filter, drive, level, delay, feedback, wet, pan, visual, visualBuffer: new Float32Array(visual.fftSize), energy: 0, nodes: [filter, drive, level, delay, feedback, wet, pan, visual] };
        this.channels[i] = channel;
        this.updateChannel(i);
        return channel;
      });
    }
    updateChannel(i, key) {
      if (!this.ctx) return;
      const track = state.tracks[i], channel = this.channels[i], now = this.ctx.currentTime;
      const smooth = (param, value) => param.setTargetAtTime(value, now, .025);
      if (!key || key === 'cutoff') smooth(channel.filter.frequency, track.cutoff);
      if (!key || key === 'resonance') smooth(channel.filter.Q, track.resonance);
      if (!key || key === 'pan') smooth(channel.pan.pan, track.pan);
      if (!key || key === 'volume' || key === 'mute') smooth(channel.level.gain, track.mute ? 0 : track.volume * .55);
      if (!key || key === 'delay') smooth(channel.wet.gain, track.delay);
      if (!key || key === 'tempo') smooth(channel.delay.delayTime, 60 / state.tempo * .75);
      if (!key || key === 'drive') {
        const curve = new Float32Array(2048), strength = 1 + track.drive * 22;
        for (let j = 0; j < curve.length; j++) { const x = j * 2 / (curve.length - 1) - 1; curve[j] = Math.tanh(x * strength) / Math.tanh(strength); }
        channel.drive.curve = curve;
      }
    }
    setMaster() {
      if (this.ctx) this.master.gain.setTargetAtTime(state.master / 100 * .7, this.ctx.currentTime, .02);
    }
    note(channelIndex, midi, when = this.ctx.currentTime, duration = null) {
      const ctx = this.ctx, track = state.tracks[channelIndex];
      if (track.mute) return null;
      // Ограничиваем живую полифонию; очередь секвенсора занимает лишь несколько нот.
      if (this.notes.size >= 32) this.killNote(this.notes.values().next().value);
      const oscillator = ctx.createOscillator(), envelope = ctx.createGain();
      const start = Math.max(when, ctx.currentTime);
      oscillator.type = track.wave;
      oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
      const peak = .32;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(peak, start + track.attack);
      envelope.gain.exponentialRampToValueAtTime(Math.max(.0001, peak * track.sustain), start + track.attack + track.decay);
      oscillator.connect(envelope); envelope.connect(this.channels[channelIndex].filter);
      const note = { oscillator, envelope, release: track.release, released: false };
      this.notes.add(note);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); this.notes.delete(note); };
      oscillator.start(start);
      if (duration !== null) this.releaseNote(note, start + Math.max(duration, track.attack + .005));
      return note;
    }
    releaseNote(note, at = this.ctx?.currentTime) {
      if (!note || note.released || !this.ctx) return;
      note.released = true;
      const gain = note.envelope.gain;
      if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(at);
      else { gain.cancelScheduledValues(at); gain.setValueAtTime(Math.max(.0001, gain.value), at); }
      gain.setTargetAtTime(0, at, note.release / 5);
      note.oscillator.stop(at + note.release + .03);
    }
    killNote(note) {
      if (!note || !this.ctx) return;
      const now = this.ctx.currentTime;
      note.envelope.gain.cancelScheduledValues(now);
      note.envelope.gain.setValueAtTime(0, now);
      try { note.oscillator.stop(now + .005); } catch { /* Уже остановленный голос. */ }
      this.notes.delete(note);
    }
    silence(clearDelay = false) {
      [...this.notes].forEach(note => this.killNote(note));
      if (clearDelay && this.ctx) this.buildChannels();
    }
  }
  const engine = new AudioEngine();

  // Look-ahead clock: звук планируется по часам AudioContext, DOM — отдельно.
  const clock = {
    running: false, step: 0, nextTime: 0, timer: null, request: 0, paints: new Set(),
    async start() {
      const request = ++this.request;
      try { await engine.init(); } catch (error) { toast(error.message); return; }
      if (request !== this.request || this.running) return;
      this.running = true;
      this.nextTime = engine.ctx.currentTime + .06;
      this.tick();
      this.timer = setInterval(() => this.tick(), 25);
      updateTransport();
    },
    tick() {
      while (this.running && this.nextTime < engine.ctx.currentTime + .1) {
        const step = this.step, time = this.nextTime;
        const sixteenth = 60 / state.tempo / 4;
        const length = sixteenth * (step % 2 === 0 ? 1 + state.swing / 100 : 1 - state.swing / 100);
        state.tracks.forEach((track, i) => {
          if (track.steps[step].on) engine.note(i, track.steps[step].note, time, length * .65);
        });
        const paint = setTimeout(() => {
          this.paints.delete(paint);
          if (!this.running) return;
          $$('.step.current').forEach(el => el.classList.remove('current'));
          $$(`.step[data-step="${step}"]`).forEach(el => el.classList.add('current'));
          state.tracks.forEach((track, i) => {
            if (track.steps[step].on && !track.mute) $(`.voice[data-voice="${i}"] .portrait-note`).textContent = noteName(track.steps[step].note);
          });
          $('#step-counter').textContent = `${String(step + 1).padStart(2, '0')} — 16`;
        }, Math.max(0, (time - engine.ctx.currentTime) * 1000));
        this.paints.add(paint);
        this.nextTime += length;
        this.step = (step + 1) % 16;
      }
    },
    pause(reset = false, clearDelay = false) {
      this.request++;
      this.running = false;
      clearInterval(this.timer);
      this.paints.forEach(clearTimeout); this.paints.clear();
      releaseAllLive();
      engine.silence(clearDelay);
      $$('.step.current').forEach(el => el.classList.remove('current'));
      if (reset) { this.step = 0; $('#step-counter').textContent = '01 — 16'; }
      updateTransport();
    }
  };
  function updateTransport() {
    $('#play-label').textContent = clock.running ? 'Пауза' : 'Играть';
    $('#play-icon').textContent = clock.running ? 'Ⅱ' : '▶';
    $('#play').classList.toggle('is-playing', clock.running);
    $('#play').setAttribute('aria-label', clock.running ? 'Приостановить секвенсор' : 'Запустить секвенсор');
    $('#status-dot').classList.toggle('active', clock.running);
    $('#audio-status').textContent = clock.running ? 'Играет' : 'Готово к игре';
  }

  // UI контролов. Логарифмическая шкала фильтра даёт точность на низких частотах.
  function toSlider(key, value) {
    const spec = specs[key];
    return spec.log ? Math.log(value / spec.min) / Math.log(spec.max / spec.min) * 100 : value;
  }
  function fromSlider(key, value) {
    const spec = specs[key];
    return spec.log ? spec.min * (spec.max / spec.min) ** (value / 100) : value;
  }
  function dialAngle(key, value) {
    const spec = specs[key], min = spec.log ? 0 : spec.min, max = spec.log ? 100 : spec.max;
    return -135 + (toSlider(key, value) - min) / (max - min) * 270;
  }
  function param(i, key) {
    const spec = specs[key], value = state.tracks[i][key];
    const angle = dialAngle(key, value);
    return `<label class="param param-${key}" style="--dial-angle:${angle}deg"><span class="param-top"><span>${spec.label}</span><output data-output="${key}">${spec.format(value)}</output></span><span class="dial-shell" aria-hidden="true" title="Потяни влево или вправо"><span class="dial-body"><i class="dial-marker"></i></span><img class="dial-paw" src="assets/paw.svg" width="19" height="19" alt="" draggable="false"></span><input type="range" data-param="${key}" min="${spec.log ? 0 : spec.min}" max="${spec.log ? 100 : spec.max}" step="${spec.log ? .1 : spec.step}" value="${toSlider(key, value)}" aria-label="Голос ${i + 1}: ${spec.label}"></label>`;
  }
  function renderVoices() {
    $('#voices').innerHTML = state.tracks.map((track, i) => `<section class="voice" data-voice="${i}" aria-label="Голос ${i + 1}">
      <header class="voice-head"><span class="voice-number">0${i + 1}</span><h2>${i ? 'Сигнал' : 'Основа'}</h2><select class="wave-select" data-param="wave" aria-label="Звук голоса ${i + 1}">${Object.entries(waveNames).map(([key, title]) => `<option value="${key}" ${key === track.wave ? 'selected' : ''}>${title}</option>`).join('')}</select><button class="mute" aria-label="${track.mute ? 'Включить' : 'Выключить'} голос ${i + 1}" aria-pressed="${track.mute}">${track.mute ? 'Выкл' : 'Вкл'}</button></header>
      <div class="voice-body"><button class="voice-portrait" aria-label="Прослушать голос ${i + 1}" title="Нажми, чтобы услышать голос"><svg class="portrait-chart" viewBox="0 0 360 260" fill="none" aria-hidden="true"><circle cx="180" cy="130" r="100"/><circle cx="180" cy="130" r="115" stroke-dasharray="1 8"/><path d="M50 130h260M180 8v244M93 43l174 174M93 217 267 43"/><path d="M176 14h8m-8 232h8M64 126v8m232-8v8"/></svg><span class="portrait-tag portrait-tag-top" aria-hidden="true"><span class="glitch-word" data-text="${i ? '( meow )' : '{ purr }'}">${i ? '( meow )' : '{ purr }'}</span></span><span class="portrait-tag portrait-tag-bottom" aria-hidden="true"><span class="glitch-word" data-text="#${i ? 'soft' : 'bass'}">#${i ? 'soft' : 'bass'}</span></span><span class="portrait-glyph portrait-glyph-left" aria-hidden="true"><span class="glitch-word" data-text="${i ? '[' : '{'}">${i ? '[' : '{'}</span></span><span class="portrait-glyph portrait-glyph-right" aria-hidden="true"><span class="glitch-word" data-text="${i ? ']' : '}'}">${i ? ']' : '}'}</span></span><span class="portrait-glyph portrait-glyph-tail" aria-hidden="true"><span class="glitch-word" data-text="${i ? '&#92; | / ?' : '( [ ] )'}">${i ? '&#92; | / ?' : '( [ ] )'}</span></span><span class="portrait-echo" aria-hidden="true"></span><span class="portrait-motion" aria-hidden="true"><img class="portrait-image" src="${i ? 'assets/cat-black.png' : 'assets/cat-portrait.png'}" width="1280" height="1280" alt="" draggable="false"></span><span class="portrait-note" aria-hidden="true">${i ? 'C4' : 'C2'}</span></button><div class="voice-controls">${['cutoff', 'delay', 'volume'].map(key => param(i, key)).join('')}</div>
      <div class="sequence-top"><h3>[ шаги ]</h3><button class="random-button" aria-label="Случайная секвенция голоса ${i + 1}">⤨ Случайно</button></div>
      <div class="steps">${track.steps.map((step, n) => `<div class="step" data-step="${n}"><button class="step-toggle" aria-pressed="${step.on}" aria-label="Голос ${i + 1}, шаг ${n + 1}: включить или выключить"><span>${String(n + 1).padStart(2, '0')}</span><span class="step-light"></span></button><select class="step-note" aria-label="Нота шага ${n + 1} голоса ${i + 1}">${scaleNotes.map(note => `<option value="${note}" ${step.note === note ? 'selected' : ''}>${noteName(note)}</option>`).join('')}</select></div>`).join('')}</div></div></section>`).join('');
  }
  function syncPortrait(i) {
    const voice = $(`.voice[data-voice="${i}"]`), track = state.tracks[i];
    const tone = toSlider('cutoff', track.cutoff) / 100;
    voice.style.setProperty('--portrait-sx', (.72 + tone * .42).toFixed(3));
    voice.style.setProperty('--portrait-sy', (1.13 - tone * .2).toFixed(3));
    voice.style.setProperty('--portrait-turn', `${(i ? 7 : -9) + (tone - .5) * 17}deg`);
    voice.style.setProperty('--echo-size', `${154 + track.delay / .7 * 54}px`);
    voice.style.setProperty('--echo-opacity', (.08 + track.delay / .7 * .35).toFixed(3));
    voice.classList.toggle('is-muted', track.mute);
  }
  function updateParam(i, key, value) {
    state.tracks[i][key] = value;
    const voice = $(`.voice[data-voice="${i}"]`);
    const output = $(`[data-output="${key}"]`, voice);
    if (output) {
      output.textContent = specs[key].format(value);
      output.closest('.param').style.setProperty('--dial-angle', `${dialAngle(key, value)}deg`);
    }
    engine.updateChannel(i, key);
    syncPortrait(i);
  }
  $('#voices').addEventListener('input', event => {
    const input = event.target, voice = input.closest('.voice');
    if (!voice) return;
    const i = Number(voice.dataset.voice);
    if (input.matches('.step-note')) state.tracks[i].steps[Number(input.closest('.step').dataset.step)].note = Number(input.value);
    else if (input.dataset.param) {
      const key = input.dataset.param;
      updateParam(i, key, key === 'wave' ? input.value : fromSlider(key, Number(input.value)));
    }
  });
  // Круглая ручка и ползунок управляют одним параметром; с клавиатуры доступен нативный range.
  let dialDrag = null;
  $('#voices').addEventListener('pointerdown', event => {
    const dial = event.target.closest('.dial-shell');
    if (!dial || event.button !== 0) return;
    event.preventDefault();
    const input = dial.closest('.param').querySelector('input');
    input.focus({ preventScroll: true });
    dial.setPointerCapture(event.pointerId);
    dialDrag = { pointerId: event.pointerId, dial, input, x: event.clientX, y: event.clientY, value: Number(input.value) };
  });
  $('#voices').addEventListener('pointermove', event => {
    if (!dialDrag || dialDrag.pointerId !== event.pointerId) return;
    const { input, x, y, value } = dialDrag;
    const min = Number(input.min), max = Number(input.max), step = Number(input.step);
    const delta = (event.clientX - x + y - event.clientY) / 140 * (max - min);
    input.value = clamp(Math.round((value + delta - min) / step) * step + min, min, max);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) $('#voices').addEventListener(type, event => {
    if (dialDrag?.pointerId === event.pointerId) dialDrag = null;
  });
  $('#voices').addEventListener('click', event => {
    const button = event.target.closest('button'), voice = event.target.closest('.voice');
    if (!button || !voice) return;
    const i = Number(voice.dataset.voice), track = state.tracks[i];
    if (button.matches('.voice-portrait')) {
      const request = clock.request;
      engine.init().then(() => {
        if (request === clock.request) engine.note(i, i ? 60 : 36, engine.ctx.currentTime, .35);
      }).catch(error => toast(error.message));
    } else if (button.matches('.step-toggle')) {
      const step = track.steps[Number(button.closest('.step').dataset.step)];
      step.on = !step.on; button.setAttribute('aria-pressed', step.on);
    } else if (button.matches('.mute')) {
      track.mute = !track.mute; button.setAttribute('aria-pressed', track.mute);
      button.setAttribute('aria-label', `${track.mute ? 'Включить' : 'Выключить'} голос ${i + 1}`);
      button.textContent = track.mute ? 'Выкл' : 'Вкл'; engine.updateChannel(i, 'mute'); syncPortrait(i);
    } else if (button.matches('.random-button')) {
      const pool = scaleNotes.filter(note => i ? note >= 58 && note <= 75 : note <= 48);
      track.steps = track.steps.map(() => ({ note: pool[Math.floor(Math.random() * pool.length)], on: Math.random() > (i ? .45 : .35) }));
      track.steps[0].on = true;
      $$('.step', voice).forEach((el, n) => {
        $('.step-toggle', el).setAttribute('aria-pressed', track.steps[n].on);
        $('.step-note', el).value = track.steps[n].note;
      });
      toast(`Новая секвенция: ${i ? 'Сигнал' : 'Основа'}`);
    }
  });

  function syncMaster() {
    $('#master').value = state.master;
    $('#master-value').textContent = `${state.master}%`;
    engine.setMaster();
  }
  function syncControls() {
    $('#tempo').value = state.tempo;
    syncMaster(); renderVoices();
    state.tracks.forEach((_, i) => syncPortrait(i));
  }
  $('#play').addEventListener('click', () => clock.running ? clock.pause() : clock.start());
  $('#stop').addEventListener('click', () => clock.pause(true, true));
  $('#tempo').addEventListener('input', event => {
    const value = Number(event.target.value);
    if (value >= 40 && value <= 200) { state.tempo = value; engine.channels.forEach((_, i) => engine.updateChannel(i, 'tempo')); }
  });
  $('#tempo').addEventListener('change', event => {
    state.tempo = Math.round(clamp(Number(event.target.value) || 108, 40, 200));
    event.target.value = state.tempo;
    engine.channels.forEach((_, i) => engine.updateChannel(i, 'tempo'));
  });
  $('#master').addEventListener('input', event => { state.master = Number(event.target.value); syncMaster(); });
  function loadState(next) {
    const resume = clock.running;
    clock.pause(true, true);
    state = copy(next);
    engine.channels.forEach((_, i) => engine.updateChannel(i));
    syncControls();
    if (resume) clock.start();
  }
  $('#preset').addEventListener('change', event => loadState(presets[event.target.value]));
  // Живая клавиатура: физические KeyboardEvent.code сохраняют русскую раскладку.
  const keyCodes = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK'];
  const whites = [0, 2, 4, 5, 7, 9, 11, 12];
  const blackPositions = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
  const live = new Map();
  function renderKeyboard() {
    $('#keyboard').innerHTML = Array.from({ length: 13 }, (_, n) => {
      const black = !whites.includes(n);
      return `<button class="piano-key ${black ? 'black' : 'white'}" data-semitone="${n}" ${black ? `style="left:calc(${blackPositions[n] / 8 * 100}% - 4%)"` : ''} aria-label="${noteName((octave + 1) * 12 + n)} — ${keyCodes[n].slice(3)}"><span>${keyCodes[n].slice(3)}</span><small>${noteName((octave + 1) * 12 + n)}</small></button>`;
    }).join('');
    $('#octave').textContent = octave;
    $('#octave-down').disabled = octave <= 2; $('#octave-up').disabled = octave >= 6;
  }
  function highlightLive() {
    $$('.piano-key').forEach(key => key.classList.toggle('active', [...live.values()].some(entry => entry.n === Number(key.dataset.semitone))));
  }
  async function liveOn(token, n) {
    if (live.has(token)) return;
    const entry = { n, note: null, channel: Number($('#live-voice').value), midi: (octave + 1) * 12 + n };
    live.set(token, entry); highlightLive();
    try {
      await engine.init();
      if (live.get(token) !== entry) return;
      entry.note = engine.note(entry.channel, entry.midi);
    } catch (error) { live.delete(token); highlightLive(); toast(error.message); }
  }
  function liveOff(token) {
    const entry = live.get(token);
    if (!entry) return;
    engine.releaseNote(entry.note); live.delete(token); highlightLive();
  }
  function releaseAllLive() { [...live.keys()].forEach(liveOff); }
  $('#keyboard').addEventListener('pointerdown', event => {
    const key = event.target.closest('.piano-key');
    if (!key) return;
    event.preventDefault(); key.setPointerCapture(event.pointerId);
    liveOn(`pointer-${event.pointerId}`, Number(key.dataset.semitone));
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => $('#keyboard').addEventListener(type, event => liveOff(`pointer-${event.pointerId}`)));
  // Enter/Space на сфокусированной музыкальной кнопке тоже дают ноту.
  $('#keyboard').addEventListener('keydown', event => {
    if (['Enter', 'Space'].includes(event.code) && event.target.matches('.piano-key')) {
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) liveOn(`accessible-${event.code}`, Number(event.target.dataset.semitone));
    }
  });
  $('#keyboard').addEventListener('keyup', event => {
    if (['Enter', 'Space'].includes(event.code)) { event.stopPropagation(); liveOff(`accessible-${event.code}`); }
  });
  function shiftOctave(delta) { releaseAllLive(); octave = clamp(octave + delta, 2, 6); renderKeyboard(); }
  $('#octave-down').addEventListener('click', () => shiftOctave(-1));
  $('#octave-up').addEventListener('click', () => shiftOctave(1));
  document.addEventListener('keydown', event => {
    if (event.code === 'Escape') { clock.pause(true, true); return; }
    if ($('#help').open || event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input,select,textarea,[contenteditable="true"],dialog,[role="slider"]')) return;
    if (event.code === 'Space' && !event.target.closest('button,a')) { event.preventDefault(); if (!event.repeat) clock.running ? clock.pause() : clock.start(); }
    const n = keyCodes.indexOf(event.code);
    if (n >= 0) { event.preventDefault(); if (!event.repeat) liveOn(event.code, n); }
    if (!event.repeat && event.code === 'KeyZ') shiftOctave(-1);
    if (!event.repeat && event.code === 'KeyX') shiftOctave(1);
  });
  document.addEventListener('keyup', event => { liveOff(event.code); liveOff(`accessible-${event.code}`); });
  window.addEventListener('blur', releaseAllLive);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllLive(); });

  $('#live-voice').addEventListener('change', releaseAllLive);
  $('#help-open').addEventListener('click', () => { releaseAllLive(); $('#help').showModal(); });
  $('#help-close').addEventListener('click', () => $('#help').close());
  $('#help').addEventListener('click', event => { if (event.target === $('#help')) { const r = event.target.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) event.target.close(); } });

  // Реальные осциллограммы левого и правого каналов. До старта — линия покоя.
  const canvas = $('#scope'), context = canvas.getContext('2d');
  let width = 0, height = 0, frame = 0;
  function resizeScope() {
    const rect = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width; height = rect.height;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  new ResizeObserver(resizeScope).observe(canvas);
  function draw() {
    requestAnimationFrame(draw);
    if (document.hidden || ++frame % 2) return;
    context.clearRect(0, 0, width, height);
    const colors = ['#555765', '#b69ba7'];
    for (let channel = 0; channel < 2; channel++) {
      const data = engine.buffers?.[channel];
      if (data) engine.analysers[channel].getFloatTimeDomainData(data);
      context.strokeStyle = colors[channel]; context.lineWidth = channel ? 1 : 1.4; context.globalAlpha = channel ? .65 : .9;
      context.beginPath();
      const length = data ? 1024 : 256;
      // Начало в ближайшем восходящем переходе нуля стабилизирует волну.
      let offset = 0;
      if (data) for (let j = 1; j < 512; j++) if (data[j - 1] <= 0 && data[j] > 0) { offset = j; break; }
      for (let j = 0; j < length; j++) {
        const x = j / (length - 1) * width;
        const y = height / 2 + (data ? data[j + offset] : 0) * height * 1.6 + (channel ? 2 : -2);
        j ? context.lineTo(x, y) : context.moveTo(x, y);
      }
      context.stroke();
    }
    context.globalAlpha = 1;
    engine.channels.forEach((channel, i) => {
      channel.visual.getFloatTimeDomainData(channel.visualBuffer);
      let sum = 0;
      for (const sample of channel.visualBuffer) sum += sample * sample;
      const amplitude = Math.sqrt(sum / channel.visualBuffer.length) * state.master / 100;
      const target = state.tracks[i].mute ? 0 : Math.sqrt(Math.min(amplitude * 20, 1));
      const rise = Math.max(0, target - (channel.lastTarget || 0));
      const now = engine.ctx.currentTime;
      // Резкая атака меняет направление растяжения; в тишине случайного движения нет.
      if (rise > .1 && now - (channel.lastKickTime || -1) > .09) {
        channel.motionDirection = -(channel.motionDirection || (i ? 1 : -1));
        channel.lastKickTime = now;
      }
      channel.lastTarget = target;
      channel.motionKick = Math.max((channel.motionKick || 0) * .5, Math.min(rise * 2, 1));
      channel.energy += (target - channel.energy) * (target > channel.energy ? .88 : .22);
      const portrait = $(`.voice[data-voice="${i}"] .portrait-motion`);
      if (portrait) {
        const energy = channel.energy, kick = channel.motionKick, side = i ? 1 : -1;
        const direction = channel.motionDirection || side;
        const stretch = direction * (energy * .45 + kick * .2);
        let sx = clamp(1 + stretch, .55, 1.65), sy = clamp(1 - stretch * .75, .55, 1.45);
        const turn = direction * side * (energy * 14 + kick * 19);
        // Вмещаем деформированный портрет в его поле, включая поворот и форму от тембра.
        const tone = toSlider('cutoff', state.tracks[i].cutoff) / 100;
        const innerX = .72 + tone * .42, innerY = 1.13 - tone * .2;
        const innerTurn = ((i ? 7 : -9) + (tone - .5) * 17) * Math.PI / 180;
        const outerTurn = turn * Math.PI / 180;
        const c = Math.cos(outerTurn), n = Math.sin(outerTurn), a = Math.cos(innerTurn), b = Math.sin(innerTurn);
        const size = portrait.offsetWidth, field = portrait.parentElement;
        const boxWidth = size * (Math.abs(c * sx * a * innerX - n * sy * b * innerX) + Math.abs(-c * sx * b * innerY - n * sy * a * innerY));
        const boxHeight = size * (Math.abs(n * sx * a * innerX + c * sy * b * innerX) + Math.abs(-n * sx * b * innerY + c * sy * a * innerY));
        const fit = Math.min(1, (field.clientWidth - 12) / boxWidth, (field.clientHeight - 24) / boxHeight);
        sx *= fit; sy *= fit;
        const maxX = Math.max(0, (field.clientWidth - boxWidth * fit) / 2 - 6);
        const maxY = Math.max(0, (field.clientHeight - boxHeight * fit) / 2 - 12);
        portrait.style.setProperty('--pulse-y', `${clamp(-energy * 40 - kick * 15, -maxY, maxY)}px`);
        portrait.style.setProperty('--pulse-x', `${clamp(direction * (energy * 14 + kick * 12), -maxX, maxX)}px`);
        portrait.style.setProperty('--pulse-turn', `${turn}deg`);
        portrait.style.setProperty('--pulse-sx', sx.toFixed(3));
        portrait.style.setProperty('--pulse-sy', sy.toFixed(3));
      }
    });
  }
  syncControls(); renderKeyboard(); resizeScope(); draw();
})();
