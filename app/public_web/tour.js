(() => {
  'use strict';
  const art = document.querySelector('.tour-art');
  const scene = art.parentElement;
  const backdrop = document.querySelector('.stage-bg');
  const cue = document.querySelector('.tour-cue');
  const bridge = document.querySelector('.tour-bridge');
  const chapters = [...document.querySelectorAll('.chapter')];
  const index = document.querySelector('.tour-index');
  const dots = [...index.children];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 861px) and (min-height: 640px) and (aspect-ratio > 1/1) and (prefers-reduced-motion: no-preference)');
  const stage = document.querySelector('.stage');
  const hero = stage.querySelector('.hero');
  const masthead = stage.querySelector('.masthead');
  const dock = stage.querySelector('.track-dock');
  const dockGlass = dock.querySelector('.track-dock-glass');
  const dockBlur = dock.querySelector('.track-dock-blur');
  let dockMetrics = null;
  let renderBoard, boardWidth, loading = false;
  let tourPaused = false;
  // Extract the bright valley mesh once at compact 640x360 (6.25x faster, GPU-scaled smoothly).
  const mesh = document.createElement('canvas');
  function traceValley() {
    if (mesh.isConnected || !desktop.matches) return;
    const poster = new Image();
    poster.onload = () => {
      const mw = 640, mh = 360;
      mesh.width = mw;
      mesh.height = mh;
      const ctx = mesh.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(poster, 0, 0, mw, mh);
      const frame = ctx.getImageData(0, 0, mw, mh);
      const rgba = frame.data;
      const row = mw * 4;
      const blue = new Uint8Array(mw * mh);
      for (let j = 0; j < blue.length; j++) blue[j] = rgba[j * 4 + 2];
      const stride = mw * 2;
      for (let j = stride; j < blue.length - stride; j++) {
        const edge = blue[j] - (blue[j - stride] + blue[j + stride] + blue[j - 1] + blue[j + 1]) * .25;
        const i = j * 4;
        rgba[i] = 88;
        rgba[i + 1] = 196;
        rgba[i + 2] = 255;
        rgba[i + 3] = (edge - 8) * 4.5 * clamp((i / row - 132) / 42);
      }
      ctx.putImageData(frame, 0, 0);
      backdrop.append(mesh);
    };
    const siteRoot = document.documentElement.dataset.siteRoot || '/';
    poster.src = new URL('assets/portal-4k.webp', new URL(siteRoot, location.href)).href;
  }
  function prepareBoard() {
    if (loading || !desktop.matches) return;
    loading = true;
    traceValley();
    import('./tour-board.js').then(({createBoard}) => {
      renderBoard = createBoard(art);
      if (boardWidth) renderBoard(.16, boardWidth);
      schedule();
    }).catch(() => art.classList.remove('is-3d'));
  }
  const clamp = n => Math.max(0, Math.min(n, 1));
  const ease = n => n * n * (3 - 2 * n);
  const series = (count, draw) => Array.from({length: count}, (_, i) => draw(i)).join('');
  const point = (x, y, r, a) => [x + r * Math.cos(a), y + r * Math.sin(a) * .51]
    .map(n => n.toFixed(1)).join(',');
  const node = (x, y, color, r = 13) => `
    <g transform="translate(${x} ${y}) scale(1 .51)">
      <circle r="${r * 4}" fill="url(#${color}-halo)"/>
      <circle r="${r * 1.75}" fill="none" stroke="var(--${color})" stroke-width="2"/>
      <circle r="${r * .65}" fill="white"/>
    </g>`;

  // Artwork is generated once. Only whole plates move during scroll.
  const contours = [[215,155,185],[482,236,160],[520,66,110]].map(([x,y,size]) =>
    series(17, i => {
      const r = size * (i + 1) / 17;
      const points = series(96, j => {
        const a = j * Math.PI / 48;
        const d = r * (1 + .14*Math.sin(3*a+r*.008) + .09*Math.cos(5*a) + .06*Math.sin(9*a+r*.01));
        return point(x,y,d,a) + ' ';
      });
      return `<polygon points="${points}" stroke-opacity="${i%4 === 0 ? .77 : .38}"/>`;
    })).join('');
  const terrain = contours + node(215,155,'red',18) + node(482,236,'blue',20);
  const grid = series(32, i => `<path d="M${i*44-340} 0l694 342 M${i*44-340} 0l-694 342" opacity=".2"/>`);
  const branches = grid + `
    <g stroke-width="3" stroke-linejoin="round">
      <path d="M176 218L287 164 269 105 358 61 M287 164L386 214 482 168 568 211 M386 214L398 278" opacity=".68"/>
      <path d="M176 218L287 164 386 116 482 168 573 123" stroke="white"/>
    </g>` + [[176,218],[287,164],[269,105],[358,61],[386,214],[482,168],[568,211],[398,278],[386,116],[573,123]]
      .map(([x,y],i) => node(x,y,'red',i===9?19:10)).join('');
  const hex = radii => radii.map((r,i) => point(370,171,r,Math.PI*i/3)).join(' ');
  const profile = series(6,i => `<polygon points="${hex(Array(6).fill(40*(i+1)))}" opacity=".45"/>
    <path d="M370 171L${point(370,171,240,i*Math.PI/3)}" opacity=".6"/>`) +
    `<polygon points="${hex([196,132,226,179,146,218])}" fill="#50ffd1" fill-opacity=".28" stroke="#dcfffb" stroke-width="3"/>` +
    [196,132,226,179,146,218].map((r,i) => node(...point(370,171,r,i*Math.PI/3).split(','),'green',10)).join('');
  const outline = 'M349 12 Q370 2 391 12 L693 160 Q715 171 693 182 L391 330 Q370 340 349 330 L47 182 Q25 171 47 160Z';
  const plates = [
    ['blue','#132b68','#268adc','#a8eaff',terrain],
    ['red','#4a132b','#cf4b39','#ffc8af',branches],
    ['green','#063b44','#109e89','#aeffea',profile],
  ];
  art.innerHTML = plates.map(([id, dark, mid, light, drawing]) => `
    <svg viewBox="0 0 740 350" fill="none">
      <defs>
        <clipPath id="${id}-cut"><path d="${outline}"/></clipPath>
        <radialGradient id="${id}-halo"><stop stop-color="${light}" stop-opacity=".96"/><stop offset="1" stop-color="${mid}" stop-opacity="0"/></radialGradient>
        <linearGradient id="${id}-face" x2=".75" y2="1">
          <stop stop-color="${mid}"/><stop offset=".52" stop-color="${dark}"/>
          <stop offset=".87" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/>
        </linearGradient>
        <linearGradient id="${id}-edge">
          <stop stop-color="white"/><stop offset=".09" stop-color="${mid}"/>
          <stop offset=".46" stop-color="${dark}"/><stop offset=".5" stop-color="${light}"/>
          <stop offset=".54" stop-color="${mid}"/><stop offset=".89" stop-color="${dark}"/>
          <stop offset="1" stop-color="white"/>
        </linearGradient>
      </defs>
      <ellipse cx="370" cy="196" rx="460" ry="270" fill="url(#${id}-halo)" opacity=".33"/>
      <path d="${outline}" transform="translate(0 13)" fill="url(#${id}-face)" stroke="${mid}" stroke-width="2"/>
      <path d="M36 171Q36 177 47 182L349 330Q370 340 391 330L693 182Q704 177 704 171V184Q704 190 693 195L391 343Q370 353 349 343L47 195Q36 190 36 184Z" fill="url(#${id}-edge)"/>
      <path d="${outline}" fill="url(#${id}-face)" stroke="${light}" stroke-width="1.7"/>
      <g clip-path="url(#${id}-cut)" stroke="${light}" stroke-width="1.25">${drawing}</g>
      <path d="${outline}" stroke="url(#${id}-edge)" stroke-width="2"/>
    </svg>`).join('');

  const layers = [...art.children];
  const sceneBg = document.createElement('div');
  sceneBg.className = 'tour-scene-bg';
  scene.insertBefore(sceneBg, art);
  const pools = chapters.map((_, i) => {
    const pool = document.createElement('div');
    pool.className = 'tour-pool tour-pool-' + (i + 1);
    scene.insertBefore(pool, art);
    return pool;
  });
  let stops, pending, current = -1;
  let scrollIdleTimer = 0;
  function pauseBgForScroll() {
    if (!window.__portalBg) return;
    window.__portalBg.setPaused('scroll', true);
    clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(() => {
      if (window.__portalBg) window.__portalBg.setPaused('scroll', false);
    }, 120);
  }
  function measure() {
    boardWidth = art.clientWidth;
    if (dockGlass && dockBlur) {
      dockMetrics = {
        stageW: stage.clientWidth,
        stageH: stage.clientHeight,
        x: dock.offsetLeft + dockGlass.clientLeft,
        y: dock.offsetTop + dockGlass.clientTop,
      };
      dockBlur.style.width = `${dockMetrics.stageW}px`;
      dockBlur.style.height = `${dockMetrics.stageH}px`;
    }
    // Match the artwork to each chapter as its center passes the viewport center.
    stops = [0, ...chapters.map(section => {
      const {top, height} = section.getBoundingClientRect();
      return scrollY + top + (height - innerHeight) / 2;
    })];
    schedule();
  }
  function draw() {
    pending = 0;
    // Track scrollY 1:1 on the frame so wheel ticks and scrollbar drags never rubber-band
    // against a lagging JS lerp loop (browser handles smooth wheel easing natively).
    const y = scrollY;
    const step = y >= stops[2] ? 2 : y >= stops[1] ? 1 : 0;
    const progress = clamp((y - stops[step]) / (stops[step+1] - stops[step]));
    // Give the featured plate a short still interval while the text passes
    // the center. The same scroll position always produces the same frame.
    const phase = step === 0 || reduce.matches ? progress : clamp((progress - .1) / .8);
    const p = step + phase;
    const active = Math.round(step + progress);
    if (current !== active) {
      current = active;
      dots.forEach((link,i) => {
        if (i === active) link.setAttribute('aria-current','step');
        else link.removeAttribute('aria-current');
      });
      index.style.visibility = active ? 'visible' : 'hidden';
    }
    const cinematic = desktop.matches;
    const ramp = (start,end) => ease(clamp((p-start)/(end-start)));
    const exit = cinematic ? ramp(0,.34) : 0;
    const lift = ramp(.22,.88);
    const enter = cinematic ? ramp(.20,.64) : ease(clamp(p));
    const sweep = cinematic ? ramp(.05,.58) : 0;
    const away = cinematic && p >= .28;
    if (stage.inert !== away) stage.inert = away;
    // Pause WebGL background shader immediately once leaving the hero
    if (window.__portalBg) {
      if (cinematic && p >= .03 && !tourPaused) {
        tourPaused = true;
        window.__portalBg.setPaused('tour', true);
      } else if ((!cinematic || p < .015) && tourPaused) {
        tourPaused = false;
        window.__portalBg.setPaused('tour', false);
      }
    }
    const bgScale = cinematic ? (1.003 + .16 * ramp(0, .82)) : 1.003;
    const dockTyVh = cinematic && exit > 0 ? exit * 5 : 0;
    mesh.style.opacity = cinematic ? .36*ramp(.05,.28)*(1-ramp(.34,.62)) : 0;
    hero.style.opacity = masthead.style.opacity = 1-exit;
    hero.style.transform = cinematic ? `translate3d(0,${(-exit*7).toFixed(2)}vh,0)` : '';
    dock.style.opacity = exit > 0 ? 1-ramp(.01,.28)*Number(cinematic) : '';
    dock.style.transform = dockTyVh ? `translate3d(0,${dockTyVh.toFixed(2)}vh,0)` : '';
    cue.style.opacity = 1-ramp(0,.16);
    bridge.style.opacity = 1.1*sweep*(1-sweep);
    bridge.style.transform = `translate3d(0,${-44*sweep}vh,0) scaleX(${.3+1.1*sweep})`;
    backdrop.style.transform = cinematic ? `scale(${bgScale.toFixed(4)})` : '';
    if (dockBlur && dockMetrics) {
      const dockTyPx = dockTyVh * innerHeight / 100;
      const tx = (dockMetrics.stageW / 2) * (1 - bgScale) - dockMetrics.x;
      const ty = (dockMetrics.stageH / 2) * (1 - bgScale) - dockMetrics.y - dockTyPx;
      dockBlur.style.transform = `translate3d(${tx.toFixed(2)}px,${ty.toFixed(2)}px,0) scale(${bgScale.toFixed(4)})`;
    }
    backdrop.style.visibility = cinematic && p >= .62 ? 'hidden' : '';
    const sceneAlpha = cinematic ? ramp(.06,.60) : ramp(.28,.92);
    scene.classList.toggle('is-visible', sceneAlpha > .005);
    sceneBg.style.opacity = sceneAlpha;
    art.style.transform = cinematic
      ? `translate3d(calc(-50% - ${(11*(1-lift)).toFixed(2)}vw), calc(-50% + ${(6*(1-lift)).toFixed(2)}vh), 0) scale(${(1+.20*(1-lift)).toFixed(4)})`
      : '';
    art.style.opacity = cinematic ? ramp(.22,.54) : 1;
    if (cinematic && renderBoard && p > .18) renderBoard(p,boardWidth);
    if (!cinematic) art.classList.remove('is-3d');
    layers.forEach((layer,i) => {
      const distance = i + 1 - p;
      const weight = ease(clamp(1 - Math.abs(distance)));
      const offset = 135 + 146 * Math.sign(distance) * ease(clamp(Math.abs(distance))) +
        67 * Math.max(0, Math.abs(distance)-1) * Math.sign(distance);
      if (!art.classList.contains('is-3d')) {
        layer.style.transform = reduce.matches
          ? 'translateY(38.57%)'
          : `translate3d(0,${offset * enter / 3.5}%,0) scale(${.87 + weight*.13})`;
        layer.style.opacity = reduce.matches ? weight : enter * (.19 + weight*.81);
      }
      pools[i].style.opacity = weight * sceneAlpha;
      pools[i].classList.toggle('is-lit', weight * sceneAlpha > 0);
    });
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(draw);
  }
  new ResizeObserver(measure).observe(document.querySelector('.tour'));
  window.addEventListener('resize',measure);
  window.addEventListener('scroll',() => { pauseBgForScroll(); schedule(); },{passive:true});
  reduce.addEventListener('change',schedule);
  desktop.addEventListener('change', () => { prepareBoard(); measure(); });
  measure();
  if (scrollY > 10) prepareBoard();
  else if ('requestIdleCallback' in window) requestIdleCallback(prepareBoard, { timeout: 400 });
  else setTimeout(prepareBoard, 120);
})();
