import type { WidgetTheme } from '@galaxie/widgets';

/** Tema dos widgets nas telas da TV: carvão e creme, as cores das maquetes. */
export const TV_THEME: WidgetTheme = {
  primary: '#f2ece1',
  background: '#17191c',
  surface: '#202327',
  foreground: '#f2ece1',
  mutedForeground: '#bdb7ab',
  border: '#3b3e41',
  radius: 12,
  fontFamily: 'var(--font-sans), system-ui, sans-serif',
  density: 'comfortable',
  mode: 'dark',
};

/**
 * Desenho do app de TV. Tudo em `--u`, 1/1920 da largura (ou 1/1080 da altura, o que for menor): a mesma composição em
 * 1080p, 4K e nos WebViews que abrem a 960 px. Margem segura de 5% nos quatro lados.
 */
export const TV_CSS = `
html,body{background:#17191c}
.gs-tv-app{--u:min(calc(100vw / 1920),calc(100vh / 1080));--tv-bg:23,25,28;position:relative;height:100vh;overflow:hidden;color:var(--gs-foreground);font-size:calc(28*var(--u));line-height:1.35;font-variant-numeric:tabular-nums}
.gs-tv-app button{font:inherit;color:inherit;border:0;cursor:pointer;text-align:left}
.gs-tv-app :is(h1,h2,p,ul,ol){margin:0;padding:0;list-style:none}
.tv-row{display:flex;align-items:center}
.tv-mut{color:var(--gs-muted-foreground)}
.tv-cut{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tv-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}

.tv-back{position:absolute;inset:0;background-size:cover;background-position:center;opacity:0;transition:opacity .5s ease}
.tv-back[data-on]{opacity:1}
.tv-shade{position:absolute;inset:0}
.tv-shade[data-kind=home]{background:linear-gradient(90deg,rgba(var(--tv-bg),.94),rgba(var(--tv-bg),.72) 26%,rgba(var(--tv-bg),0) 62%),linear-gradient(0deg,rgb(var(--tv-bg)) 14%,rgba(var(--tv-bg),0) 52%),linear-gradient(180deg,rgba(var(--tv-bg),.96) 5%,rgba(var(--tv-bg),0) 24%)}
.tv-shade[data-kind=game]{background:linear-gradient(90deg,rgba(var(--tv-bg),.97) 32%,rgba(var(--tv-bg),0) 56%),linear-gradient(270deg,rgba(var(--tv-bg),.95) 25%,rgba(var(--tv-bg),0) 48%),linear-gradient(0deg,rgba(var(--tv-bg),.85),rgba(var(--tv-bg),0) 32%),linear-gradient(180deg,rgba(var(--tv-bg),.9),rgba(var(--tv-bg),0) 20%)}
.tv-shade[data-kind=list]{background:rgba(var(--tv-bg),.88)}

:is(.tv-rail,.tv-list,.tv-scroll)::-webkit-scrollbar{display:none}
.tv-safe{position:absolute;inset:0;padding:5vh 5vw;display:flex;flex-direction:column}
.tv-nav{display:flex;align-items:center;height:calc(60*var(--u));flex:none}
.tv-logo{height:calc(54*var(--u));width:auto;margin-right:calc(52*var(--u))}
.gs-tv-app .tv-nav-item{background:none;padding:calc(10*var(--u)) calc(26*var(--u));font-weight:500;color:#cfc9be}
.gs-tv-app .tv-nav-item[aria-current=page]{color:var(--gs-foreground);font-weight:600;box-shadow:inset 0 calc(-4*var(--u)) var(--gs-foreground)}
.tv-clock{margin-left:auto;font-weight:600}
.tv-main{flex:1;min-height:0;display:flex;flex-direction:column}
.tv-main>*{flex:1;min-height:0}

.tv-badge{--s:calc(78*var(--u));display:inline-grid;grid-template:100%/100%;place-items:center;flex:none;border-radius:50%;background:#f7f5f0;color:#17191c;width:var(--s);height:var(--s)}
.tv-badge img{width:68%;height:68%;object-fit:contain}
.tv-badge b{font-size:calc(var(--s)*.36);line-height:1}
.tv-badge[data-size=xs]{--s:calc(34*var(--u))}
.tv-badge[data-size=s]{--s:calc(46*var(--u))}
.tv-badge[data-size=t]{--s:calc(56*var(--u))}
.tv-badge[data-size=l]{--s:calc(112*var(--u))}
.tv-badge[data-size=xl]{--s:calc(140*var(--u))}

.gs-tv-app .tv-btn{font-size:calc(30*var(--u));font-weight:600;padding:calc(20*var(--u)) calc(40*var(--u));border-radius:calc(99*var(--u));background:#3a3c3e;white-space:nowrap}
.tv-actions{gap:calc(26*var(--u))}
/* foco do controle: o item vira creme e ganha o anel, visível do sofá */
.gs-root.gs-tv-app[data-gs-screen=tv] button:focus{outline:calc(5*var(--u)) solid var(--gs-foreground);outline-offset:calc(6*var(--u));transform:none;transition:background-color .12s,color .12s}
.gs-root.gs-tv-app[data-gs-screen=tv] :is(.tv-btn,.tv-tab,.tv-option,.tv-nav-item):focus{background:var(--gs-foreground);color:#17191c;box-shadow:none;border-radius:calc(99*var(--u))}

.tv-home{display:flex;flex-direction:column}
.tv-hero{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;max-width:calc(1240*var(--u))}
.tv-hero-top{gap:calc(20*var(--u));font-size:calc(32*var(--u))}
.tv-when{font-weight:600;margin-left:calc(10*var(--u))}
.tv-hero-score{font-size:calc(52*var(--u));line-height:1;margin-left:calc(10*var(--u))}
.tv-title{font-weight:600;line-height:1.02;letter-spacing:-.035em;text-wrap:balance}
.gs-tv-app .tv-hero .tv-title{margin:calc(26*var(--u)) 0 calc(20*var(--u))}
.tv-title[data-size=lg]{font-size:calc(104*var(--u))}
.tv-title[data-size=md]{font-size:calc(84*var(--u))}
.tv-title[data-size=sm]{font-size:calc(64*var(--u))}
.tv-lead{font-size:calc(31*var(--u));color:#d9d3c8;min-height:2.7em;max-width:calc(1080*var(--u))}
.tv-hero .tv-actions{margin-top:calc(30*var(--u))}

.tv-tabs{display:flex;flex:none;gap:calc(14*var(--u))}
.gs-tv-app .tv-tab{background:none;padding:calc(8*var(--u)) calc(22*var(--u));border-radius:calc(99*var(--u));font-size:calc(26*var(--u));font-weight:600;color:#bdb7ab}
.gs-tv-app .tv-tab[aria-selected=true]{background:#3a3c3e;color:var(--gs-foreground)}
.tv-rail{flex:none;display:flex;gap:calc(22*var(--u));margin:calc(4*var(--u)) -5vw 0;padding:calc(16*var(--u)) 5vw;overflow-x:auto;scroll-padding:0 5vw;scrollbar-width:none}
.tv-tile{flex:none;display:flex;flex-direction:column;width:calc(410*var(--u));height:calc(244*var(--u));border-radius:calc(18*var(--u));background:#24272a;overflow:hidden}
.tv-grid .tv-tile{width:auto}
.tv-tile-head{display:flex;align-items:center;gap:calc(12*var(--u));height:calc(54*var(--u));flex:none;padding:0 calc(20*var(--u));font-size:calc(23*var(--u));color:#cfc9be;white-space:nowrap}
.tv-tile-head b{color:var(--gs-foreground);font-size:calc(26*var(--u))}
.tv-tile-head b[data-live]{background:#c93a2b;color:#fff;border-radius:calc(8*var(--u));padding:calc(1*var(--u)) calc(12*var(--u))}
.tv-tile-teams{display:block}
.tv-team{position:relative;display:flex;align-items:center;gap:calc(16*var(--u));height:calc(70*var(--u));padding:0 calc(20*var(--u));overflow:hidden}
.tv-team+.tv-team{margin-top:calc(4*var(--u))}
.tv-team>*{position:relative}
.tv-team>i{position:absolute;top:0;bottom:0;left:0;right:0;background:#4a4e52;-webkit-mask-image:linear-gradient(90deg,#000 calc(62*var(--u)),rgba(0,0,0,.42) calc(110*var(--u)),transparent 78%);mask-image:linear-gradient(90deg,#000 calc(62*var(--u)),rgba(0,0,0,.42) calc(110*var(--u)),transparent 78%)}
.tv-team strong{font-size:calc(29*var(--u));font-weight:600;text-shadow:0 0 calc(10*var(--u)) rgba(23,25,28,.75)}
.tv-team small{font-size:calc(23*var(--u));color:#cfc9be}
.tv-team b{min-width:calc(36*var(--u));text-align:right;font-size:calc(38*var(--u));line-height:1}
.tv-team[data-lost] :is(strong,b){color:#bdb7ab;font-weight:500}
.tv-tile-solo{display:flex;align-items:center;gap:calc(20*var(--u));flex:1;min-height:0;padding:0 calc(20*var(--u))}
.tv-tile-solo strong{font-size:calc(31*var(--u));font-weight:600;line-height:1.15;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.tv-tile-foot{flex:none;margin-top:auto;height:calc(46*var(--u));line-height:calc(44*var(--u));padding:0 calc(20*var(--u));font-size:calc(22*var(--u));color:#bdb7ab}
.gs-root.gs-tv-app[data-gs-screen=tv] :is(.tv-tile,.tv-comp):focus{background:#3a3e42}
.tv-ghost{opacity:.5}

.tv-list{overflow-y:auto;scrollbar-width:none;margin:0 -5vw -5vh;padding:calc(44*var(--u)) 5vw 5vh;scroll-padding:calc(60*var(--u)) 0}
.tv-heading{font-size:calc(64*var(--u));font-weight:600;letter-spacing:-.03em;line-height:1.1}
.gs-tv-app .tv-list .tv-heading{margin-bottom:calc(36*var(--u))}
.tv-label{font-size:calc(27*var(--u));font-weight:600}
.tv-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:calc(24*var(--u))}
.tv-grid[data-cols="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}
.tv-comp{display:flex;align-items:center;gap:calc(22*var(--u));padding:calc(22*var(--u));border-radius:calc(18*var(--u));background:#292c2f;min-height:calc(156*var(--u))}
.tv-comp :is(strong,small){display:block}
.tv-comp strong{font-size:calc(29*var(--u));font-weight:600;line-height:1.2}
.tv-comp small{font-size:calc(25*var(--u));margin-top:.2em}
.tv-list>.tv-label{font-size:calc(32*var(--u))}
.tv-options{display:flex;flex-wrap:wrap;gap:calc(20*var(--u));margin:calc(20*var(--u)) 0 calc(36*var(--u))}
.gs-tv-app .tv-option{padding:calc(16*var(--u)) calc(32*var(--u));border-radius:calc(99*var(--u));background:#292c2f;font-weight:500}
.gs-tv-app .tv-option[aria-pressed=true]{box-shadow:inset 0 0 0 calc(4*var(--u)) var(--gs-foreground);font-weight:600}
.tv-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:calc(60*var(--u));align-items:start}
.gs-tv-app .tv-split .tv-label{margin-bottom:calc(20*var(--u))}
.tv-empty{display:flex;flex-direction:column;align-items:flex-start;gap:calc(34*var(--u));font-size:calc(40*var(--u));font-weight:500;max-width:calc(1000*var(--u))}

.tv-game{position:relative;display:grid;grid-template-columns:calc(660*var(--u)) calc(450*var(--u));justify-content:space-between;align-content:start;padding-top:calc(52*var(--u))}
.tv-score-row{justify-content:space-between;gap:calc(20*var(--u))}
.tv-score-main{font-size:calc(116*var(--u));font-weight:600;letter-spacing:-.045em;line-height:1;white-space:nowrap}
.tv-score-main[data-long]{font-size:calc(58*var(--u));letter-spacing:-.02em}
.tv-score>p{text-wrap:balance}
.gs-tv-app .tv-score>p{margin-top:calc(22*var(--u))}
.tv-score-state{margin-right:.6em;color:var(--gs-foreground)}
.gs-tv-app .tv-game-left>section{margin-top:calc(44*var(--u))}
.tv-h2h-bar{display:flex;gap:calc(8*var(--u));height:calc(20*var(--u));margin:calc(18*var(--u)) 0 calc(14*var(--u))}
.tv-h2h-bar i{border-radius:calc(10*var(--u));background:#f2ece1}
.tv-h2h-bar [data-part=draw]{background:#85817a}
.tv-h2h-bar [data-part=away]{background:#56667c}
.tv-h2h-sum{display:flex;justify-content:space-between;gap:1em;color:var(--gs-muted-foreground)}
.tv-h2h-sum b{color:var(--gs-foreground)}
.gs-tv-app .tv-meetings{margin-top:calc(22*var(--u))}
.tv-meetings li{display:grid;grid-template-columns:calc(190*var(--u)) minmax(0,1fr) calc(90*var(--u)) minmax(0,1fr);gap:calc(10*var(--u));padding:calc(12*var(--u)) 0;border-top:1px solid rgba(242,236,225,.16)}
.tv-meetings li>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tv-meetings li>b{text-align:center}
.tv-meetings li>:last-child{text-align:right}
.gs-tv-app .tv-table{margin-top:calc(12*var(--u))}
.tv-table li{display:flex;align-items:center;gap:calc(18*var(--u));padding:calc(10*var(--u)) calc(18*var(--u));margin:0 calc(-18*var(--u));border-radius:calc(12*var(--u))}
.tv-table li>:first-child{width:calc(36*var(--u))}
.tv-table [data-mine]{background:rgba(242,236,225,.15);font-weight:600}
.tv-game-actions{position:absolute;right:0;bottom:0}

.tv-details{display:grid;grid-template-columns:calc(660*var(--u)) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:calc(90*var(--u));padding-top:calc(52*var(--u))}
.tv-panel{min-width:0;min-height:0;display:flex;flex-direction:column;gap:calc(26*var(--u))}
.tv-scroll{min-height:0;overflow-y:auto;scrollbar-width:none;padding-bottom:calc(80*var(--u));-webkit-mask-image:linear-gradient(0deg,transparent,#000 calc(80*var(--u)));mask-image:linear-gradient(0deg,transparent,#000 calc(80*var(--u)))}
.tv-widgets{display:flex;flex-direction:column;gap:12px;font-size:var(--gs-font-size);min-width:0}
.tv-widgets .gs-card{background:rgba(32,35,39,.94);border-color:transparent}
.gs-root.gs-tv-app[data-gs-screen=tv] .gs-pager button{width:30px;height:26px;padding:0;border-radius:13px;background:#3a3c3e;text-align:center;opacity:1}
.gs-root.gs-tv-app[data-gs-screen=tv] .gs-pager button[aria-disabled=true]{background:none;color:#7d7a73}
.gs-root.gs-tv-app[data-gs-screen=tv] .tv-widgets button:focus{outline-width:2.5px;outline-offset:3px}
.gs-root.gs-tv-app[data-gs-screen=tv] .gs-pager button:focus{background:var(--gs-foreground);color:#17191c}
.gs-root.gs-tv-app[data-gs-screen=tv] .gs-pager button[aria-disabled=true]:focus{background:#3a3c3e;color:#bdb7ab}
.tv-widgets .gs-pill{color:#8fd6a5}
.tv-notice{position:absolute;right:5vw;bottom:5vh}
.gs-tv-app .tv-notice{background:var(--gs-foreground);color:#17191c;font-weight:600;border-radius:calc(16*var(--u));padding:calc(20*var(--u)) calc(32*var(--u))}
.gs-tv-app :is(.tv-when,.tv-score-state)[data-live]{color:#ff7a6b;font-weight:600}
@media (prefers-reduced-motion:reduce){.tv-back{transition:none}}
`;
