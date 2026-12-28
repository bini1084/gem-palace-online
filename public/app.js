const COLORS=['white','blue','green','red','black'];
const ALL=[...COLORS,'gold'];
const NAME={white:'다이아',blue:'사파이어',green:'에메랄드',red:'루비',black:'오닉스',gold:'황금'};
const app=document.querySelector('#app');
const music=new Audio('/palace-theme.ogg');
music.loop=true;
music.volume=0.24;
let musicOn=localStorage.getItem('gp-music')==='1';
let ws, state=null, modal=null, selected=[], discard={}, goldUse={}, name=localStorage.getItem('gp-name')||'', session=null, connected=false;
let prevState=null, pendingBuy=null, boardFx={newCards:new Set(), pulsePlayers:new Set()}, lastCountdownSec=null;
let audioCtx=null;

try{session=JSON.parse(sessionStorage.getItem('gp-session')||'null');}catch{}
const roomFromUrl=new URLSearchParams(location.search).get('room')||'';

function escape(s){return String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));}
function send(data){ if(ws?.readyState===1) ws.send(JSON.stringify(data)); }
function notify(msg){ const t=document.querySelector('#toast'); if(!t) return; t.textContent=msg; t.classList.add('show'); clearTimeout(window._toast); window._toast=setTimeout(()=>t.classList.remove('show'),2200); }
function syncMusic(){ if(musicOn){ music.play().catch(()=>{}); } else { music.pause(); } }
function ensureAudio(){ if(!audioCtx) audioCtx=new (window.AudioContext||window.webkitAudioContext)(); if(audioCtx.state==='suspended') audioCtx.resume(); }
function tone(freq=440,dur=.12,type='sine',gain=.04,start=0){ if(!audioCtx) return; const t=audioCtx.currentTime+start; const o=audioCtx.createOscillator(); const g=audioCtx.createGain(); o.type=type; o.frequency.setValueAtTime(freq,t); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(gain,t+.01); g.gain.exponentialRampToValueAtTime(0.0001,t+dur); o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t+dur+.03); }
function playSfx(name){ try{ensureAudio();}catch{return;} const map={
  purchase:()=>{tone(392,.08,'triangle',.05);tone(523,.12,'triangle',.06,.06);tone(659,.16,'triangle',.05,.14);},
  refill:()=>{tone(720,.05,'square',.025);tone(980,.08,'square',.02,.05);},
  noble:()=>{tone(523,.12,'triangle',.05);tone(659,.14,'triangle',.05,.09);tone(784,.18,'triangle',.055,.18);},
  turn:()=>{tone(330,.06,'sine',.03);tone(494,.08,'sine',.04,.06);},
  tick:()=>{tone(820,.04,'square',.018);},
  finaltick:()=>{tone(980,.06,'square',.03);},
  buywhoosh:()=>{tone(260,.08,'sawtooth',.025);tone(190,.1,'sawtooth',.02,.05);}
}; (map[name]||(()=>{}))(); }
function toggleMusic(){ ensureAudio(); musicOn=!musicOn; localStorage.setItem('gp-music', musicOn?'1':'0'); if(musicOn){ music.play().catch(()=>{ musicOn=false; localStorage.setItem('gp-music','0'); render(); notify('브라우저가 자동 재생을 막았어요. 다시 눌러주세요.'); }); } else music.pause(); render(); }
function dot(c,size=16){ return `<span class="dot gemdot ${c}" style="width:${size}px;height:${size}px" title="${NAME[c]}${c==='gold'?' · 와일드 보석':''}"><span class="gem-core"></span>${c==='gold'?'<span class="gold-insignia" aria-hidden="true">✦</span>':''}</span>`; }
function sumTokens(p){ return ALL.reduce((a,c)=>a+(p?.tokens?.[c]||0),0); }
function my(){ return state?.players.find(p=>p.id===state.me); }
function turn(){ return !!(state?.game && state.players[state.game.turn]?.id===state.me); }
function canAct(){ return state?.phase==='playing' && turn() && !state.game.pendingDiscard && !state.game.pendingNobles; }
function discount(p,c){ return p?.discounts?.[c]||0; }
function payable(card,p){ let missing=0; for(const c of COLORS){ missing+=Math.max(0,(card.cost[c]||0)-discount(p,c)-(p.tokens[c]||0)); } return missing<=(p.tokens.gold||0); }
function paymentPlan(card,p){
  if(!card||!p)return {valid:false,rows:[],usedGold:0,message:'구매할 카드를 찾지 못했어요.'};
  const rows=COLORS.map(c=>{
    const required=Math.max(0,(card.cost[c]||0)-discount(p,c));
    const gold=goldUse[c]||0;
    const normal=required-gold;
    return {color:c,required,gold,normal,owned:p.tokens[c]||0,short:Math.max(0,normal-(p.tokens[c]||0))};
  }).filter(x=>x.required>0);
  const usedGold=rows.reduce((sum,r)=>sum+r.gold,0);
  const short=rows.filter(r=>r.short>0);
  const valid=!short.length && usedGold<=(p.tokens.gold||0) && rows.every(r=>r.gold>=0&&r.gold<=r.required);
  const message=short.length?`${short.map(r=>NAME[r.color]+' '+r.short+'개').join(', ')} 부족: 황금 보석을 직접 선택하세요.`:(usedGold>(p.tokens.gold||0)?'황금 보석 수량을 초과했어요.':'선택한 보석으로 구매할 수 있어요.');
  return {valid,rows,usedGold,message};
}

function remainingSec(){ if(!state?.game?.turnEndsAt || state.phase!=='playing') return 0; return Math.max(0, Math.ceil((state.game.turnEndsAt-Date.now())/1000)); }
function mmss(sec){ const m=Math.floor(sec/60); const s=sec%60; return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`; }
function activePlayer(){ return state?.players?.[state?.game?.turn||0]; }
function flatMarketIds(s){ if(!s?.game?.market) return []; return [1,2,3].flatMap(t=>s.game.market[t].map(c=>c?.id).filter(Boolean)); }
function addFxCard(id){ if(!id) return; boardFx.newCards.add(id); setTimeout(()=>{ boardFx.newCards.delete(id); render(); },850); }
function pulsePlayer(id){ if(!id) return; boardFx.pulsePlayers.add(id); setTimeout(()=>{ boardFx.pulsePlayers.delete(id); render(); },900); }

function handleStateTransition(prev,next){
  if(!prev || !next) return;
  if(prev.phase==='drawing' && next.phase==='playing') playSfx('turn');
  if(prev.phase==='playing' && next.phase==='playing'){
    const prevIds=new Set(flatMarketIds(prev));
    const nextIds=flatMarketIds(next);
    let spawned=false;
    nextIds.forEach(id=>{ if(id && !prevIds.has(id)){ addFxCard(id); spawned=true; } });
    if(spawned) playSfx('refill');

    next.players.forEach(np=>{
      const pp=prev.players.find(x=>x.id===np.id);
      if(!pp) return;
      if((np.bought?.length||0)>(pp.bought?.length||0)){ playSfx('purchase'); pulsePlayer(np.id); }
    });

    if((next.game?.nobles?.length ?? 0) < (prev.game?.nobles?.length ?? 0)) playSfx('noble');
    if(prev.game?.turn !== next.game?.turn){
      if(next.players[next.game.turn]?.id===next.me) playSfx('turn');
      lastCountdownSec=null;
    }
  }
}

function connect(){
  const proto=location.protocol==='https:'?'wss':'ws';
  ws=new WebSocket(`${proto}://${location.host}`);
  ws.onopen=()=>{ connected=true; if(session) send({type:'reconnect',...session,name}); else render(); };
  ws.onmessage=e=>{
    let m; try{m=JSON.parse(e.data);}catch{return;}
    if(m.type==='session'){
      session=JSON.parse(m.message);
      sessionStorage.setItem('gp-session',JSON.stringify(session));
      history.replaceState({},'',`?room=${session.code}`);
    } else if(m.type==='state'){
      const old=state;
      state=m.state;
      handleStateTransition(old,state);
      prevState=old;
      if(state?.phase==='playing'&&state?.game?.pendingDiscard&&turn()) modal={kind:'discard'};
      else if(state?.phase==='playing'&&state?.game?.pendingNobles?.length&&turn()) modal={kind:'noble'};
      else if(modal?.kind==='discard'||modal?.kind==='noble') modal=null;
      pendingBuy=null;
      render();
    } else if(m.type==='error'){
      pendingBuy=null;
      notify(m.message);
      if(m.message.includes('만료')||m.message.includes('찾을 수 없')){ session=null; state=null; sessionStorage.removeItem('gp-session'); history.replaceState({},'',location.pathname); render(); }
    } else if(m.type==='left'){
      modal=null; discard={}; selected=[];
      session=null; state=null; sessionStorage.removeItem('gp-session'); history.replaceState({},'',location.pathname); render();
    }
  };
  ws.onclose=()=>{ connected=false; render(); setTimeout(connect,2200); };
  ws.onerror=()=>{};
}

function action(a){ selected=[]; send({type:'action',action:a}); }

function header(){
  const playing=state && (state.phase==='playing'||state.phase==='finished');
  return `<header class="top ${playing?'board-header':''}">
    <div class="brandwrap">
      <div class="logo">✦</div>
      <div><div class="brand">보석의 궁전</div><div class="subbrand">온라인 전략 카드 게임</div></div>
    </div>
    <div class="topright">
      <button class="pillbtn musicbtn" data-click="music" aria-pressed="${musicOn}">${musicOn?'♫ 음악 끄기':'♫ 음악 켜기'}</button>
      ${state?`<button class="pillbtn room-btn" data-click="copy" title="방 초대 링크 복사">방 ${state.code}</button><button class="pillbtn" data-click="copy">초대 링크</button><button class="pillbtn exit-btn" data-click="leave">나가기</button>`:`<span class="pill">실시간 2~4인 플레이</span>`}
    </div>
  </header>`;
}

function landing(){
  return `<div class="landing">
    <section class="hero">
      <div class="eyebrow">REAL-TIME MULTIPLAYER</div>
      <h1>친구들과<br/>보석 수집 대결</h1>
      <p>보석을 모아 개발 카드를 구매하고, 귀족의 방문을 받아 가장 먼저 15점을 달성하세요.</p>
      <div class="gemshow">${COLORS.map(c=>dot(c,52)).join('')}${dot('gold',52)}</div>
    </section>
    <section class="panel">
      <h2>게임 시작</h2>
      <div class="field"><label>닉네임</label><input id="name" value="${escape(name)}" placeholder="이름 입력" maxlength="18"></div>
      <button class="btn primary wide" data-click="create">새 방 만들기</button>
      <div class="or">또는</div>
      <div class="field"><label>초대받은 방 코드</label><input id="room" value="${escape(roomFromUrl)}" placeholder="예: A1B2C3" maxlength="6"></div>
      <button class="btn wide" data-click="join">방 참가하기</button>
      <div class="instructions">친구에게 받은 링크로 들어오면 방 코드는 자동 입력돼요.</div>
    </section>
  </div>`;
}

function lobby(){
  const own=state.host===state.me;
  return `<div class="panel lobby">
    <div class="eyebrow">PRIVATE LOBBY</div>
    <h1>친구를 초대해 주세요</h1>
    <p>2~4명이 모이면 게임을 시작할 수 있어요. 시작 후에는 각자 직접 카드를 골라 순서를 정해요.</p>
    <div class="roomcode">${state.code}</div>
    <button class="btn wide" data-click="copy">초대 링크 복사</button>
    <div class="lobbygrid">
      ${state.players.map((p,i)=>`<div class="lobbyuser"><span class="avatar">${i+1}</span><div><div class="player-name">${escape(p.name)} ${p.id===state.host?'<span class="tag">방장</span>':''}</div><div class="micro">${p.connected?'● 접속 중':'○ 연결 끊김'}</div></div></div>`).join('')}
      ${Array.from({length:4-state.players.length},()=>'<div class="lobbyuser muted">＋ 참가자 대기 중</div>').join('')}
    </div>
    ${own?`<button class="btn primary wide" data-click="start" ${state.players.length<2?'disabled':''}>${state.players.length<2?'다른 플레이어를 기다리는 중…':'게임 시작하기'}</button>`:'<div class="waiting">방장이 게임을 시작하기를 기다리는 중…</div>'}
  </div>`;
}

function drawRoom(){
  const d=state.draw;
  const myChoice=d.choices.find(x=>x.pid===state.me);
  const remaining=state.players.length-d.choices.length;
  return `<div class="panel draw-room">
    <div class="eyebrow">FIRST PLAYER DRAW</div>
    <h1>운명의 카드 뽑기</h1>
    <p>각자 뒷면 카드 1장을 직접 선택하세요. <strong>높은 숫자를 뽑은 순서대로</strong> 게임을 시작해요.</p>
    <div class="draw-board">${d.cards.map(c=>{
      const owner=d.choices.find(x=>x.slot===c.slot);
      const player=owner?state.players.find(x=>x.id===owner.pid):null;
      return `<button class="draw-card ${owner?'revealed':''} ${owner?.pid===state.me?'mine':''}" data-click="draw" data-slot="${c.slot}" ${myChoice||owner?'disabled':''}>${owner?`<span class="draw-value">${owner.value}</span><span class="draw-owner">${escape(player?.name||'플레이어')}</span>`:'<span class="draw-symbol">✦</span><span class="draw-back">카드 뽑기</span>'}</button>`;
    }).join('')}</div>
    <div class="draw-waiting">${myChoice?`내 카드 <b>${myChoice.value}</b> 확인 완료 · 다른 플레이어 ${remaining}명 대기 중`:'원하는 카드를 한 장 클릭하세요.'}</div>
    <div class="draw-results">${state.players.map(p=>{ const card=d.choices.find(c=>c.pid===p.id); return `<div><span>${escape(p.name)}</span><b>${card?`카드 ${card.value}`:'선택 대기'}</b></div>`; }).join('')}</div>
  </div>`;
}


function drawResultRoom(){
  const draws=state.game?.orderDraws||[];
  const first=draws[0];
  const remain=Math.max(0, Math.ceil(((state.drawResultEndsAt||Date.now())-Date.now())/1000));
  return `<div class="panel draw-room result-room"><div class="eyebrow">ORDER REVEALED</div><h1>선 플레이어 공개</h1><p><strong>${escape(first?.name||'')}</strong>님이 선 플레이어예요. 잠시 후 게임이 시작됩니다.</p><div class="result-cards">${draws.map((d,i)=>`<div class="result-card ${i===0?'first':''} ${d.id===state.me?'me':''}"><span class="rank">${i+1}순서</span><b>${escape(d.name)}</b><div class="result-value">${d.value}</div><small>${i===0?'선 플레이어':''}</small></div>`).join('')}</div><div class="draw-waiting">${remain}초 후 자동으로 게임이 시작돼요.</div></div>`;
}

function fitBoard(){
  const wrap=document.querySelector('.fit-viewport');
  const el=document.querySelector('#board-stage');
  if(!wrap||!el)return;
  const w=1440,h=900;
  const scale=Math.min(window.innerWidth/w,window.innerHeight/h);
  el.style.transform=`scale(${scale})`;
  el.style.width=`${w}px`;
  el.style.height=`${h}px`;
  wrap.style.height='100vh';
  wrap.style.display='flex';
  wrap.style.alignItems='center';
  wrap.style.justifyContent='center';
}

function timerBadge(active){ if(!active || state?.phase!=='playing') return ''; const sec=remainingSec(); return `<div class="turn-clock ${sec<=10?'danger':''}">⏱ ${mmss(sec)}</div>`; }

function resourceMatrix(p){
  return `<div class="resource-matrix">
    <div class="rm-row"><div class="rm-label">보석</div>${ALL.map(c=>`<div class="rm-cell">${dot(c,18)}<b>${p.tokens[c]||0}</b></div>`).join('')}</div>
    <div class="rm-row"><div class="rm-label">보유 카드</div>${COLORS.map(c=>`<div class="rm-cell">${dot(c,18)}<b>${p.discounts[c]||0}</b></div>`).join('')}<div class="rm-cell empty-slot"></div></div>
  </div>`;
}

function playerSummary(p,index,self=false){
  const active=state.phase==='playing' && state.game.turn===index;
  const pulsed=boardFx.pulsePlayers.has(p.id);
  const turnText=self?'내 차례':'현재 차례';
  const hiddenReserved=!self ? (p.reserved||[]).map(c=>reserveHiddenHtml(c?.tier||1)).join('') : '';
  const emptyReserved=!self ? Array.from({length:Math.max(0,3-(p.reserved?.length||0))},()=>'<div class="mini-empty">빈 슬롯</div>').join('') : '';
  return `<div class="playerpanel ${self?'self':''} ${active?'active':''} ${pulsed?'gainfx':''} ${!self?'with-reserved':''}">
    <div class="player-topline">
      <div class="player-ident"><span class="avatar">${self?'나':index+1}</span><div><div class="player-name">${escape(p.name)} ${self?'<span class="tag">ME</span>':''}</div><div class="player-meta">구매 ${p.bought.length}장 · 예약 ${p.reserved.length}장${!p.connected?' · 접속 종료':''}</div></div></div>
      <div class="scorebadge"><span>SCORE</span><b>${p.points}</b></div>
      ${active?`<div class="turn-pill"><span>● ${turnText}</span>${timerBadge(true)}</div>`:''}
    </div>
    ${resourceMatrix(p)}
    ${!self?`<div class="opp-reserved"><div class="opp-reserved-title">예약 카드</div><div class="opp-reserved-list">${hiddenReserved}${emptyReserved}</div></div>`:''}
  </div>`;
}

function tierLabel(tier){ return ['','Ⅰ 초급 상인','Ⅱ 숙련 상인','Ⅲ 왕실 상인'][tier]; }
function tierTitle(tier){ return ['','수습 상인','숙련 상인','왕실 상인'][tier]; }

function overlayCosts(card){
  return COLORS.filter(c=>card.cost?.[c]>0).map(c=>`<span class="gem-cost" role="img" aria-label="${NAME[c]} ${card.cost[c]}개">${dot(c,29)}<b>${card.cost[c]}</b></span>`).join('');
}


function reserveHiddenHtml(tier){
  const ROMAN={1:'I',2:'II',3:'III'};
  return `<div class="reserve-back game-card-back tier-${tier||1}" title="${tier||1}단계 비공개 예약 카드"><span class="back-motif"></span><strong>${ROMAN[tier]||'?'}</strong><small>예약 카드</small></div>`;
}

function cardHtml(card,source,index,tier,compact=false){
  if(!card) return '';
  const afford=payable(card,my());
  const isNew=boardFx.newCards.has(card.id);
  const buying=pendingBuy && pendingBuy.source===source && pendingBuy.index===index && pendingBuy.tier===tier;
  const compactClass=compact?'compact reserved-face':'';
  return `<button class="card newlook color-${card.color} tier-${tier} ${afford?'afford':''} ${compactClass} ${isNew?'spawnfx':''} ${buying?'buying':''}" data-click="card" data-source="${source}" data-index="${index}" data-tier="${tier}" aria-label="${tierTitle(tier)} ${card.points||0}점, ${NAME[card.color]} 카드, 필요 비용 ${COLORS.filter(c=>card.cost[c]).map(c=>NAME[c]+card.cost[c]).join(' ')}" ${!canAct()?'disabled':''}>
    <div class="card-scene"></div>
    <div class="card-shade"></div>
    <div class="card-score-badge">${card.points||0}</div>
    <div class="card-bonus-corner" title="획득 카드: ${NAME[card.color]}">${dot(card.color,26)}</div>
    ${!compact?`<div class="card-nameblock"><div class="card-title">${tierTitle(tier)}</div></div>`:''}
    <div class="card-costbar">${overlayCosts(card)}</div>
  </button>`;
}

function costs(card,field='cost',large=false){ const arr=COLORS.filter(c=>card[field]?.[c]>0); return `<div class="costs ${large?'large':''}">${arr.map(c=>`<span class="cost ${large?'large':''}">${dot(c,large?16:13)}<b>${card[field][c]}</b></span>`).join('')||'<span class="micro">비용 없음</span>'}</div>`; }
function nobleHtml(n,i=0){
  const variants=['white','blue','green','red','black'];
  const variant=variants.includes(n.portrait)?n.portrait:variants[i%variants.length];
  return `<div class="noble-card noble-${variant}">
    <div class="noble-card-shade"></div>
    <div class="noble-top"><b class="noble-score">${n.points||3}</b><span>왕실 귀족</span></div>
    <div class="noble-bottom">${COLORS.filter(c=>n.req[c]>0).map(c=>`<span class="gem-cost noble-gem-cost" title="${NAME[c]} ${n.req[c]}장 필요">${dot(c,27)}<b>${n.req[c]}</b></span>`).join('')}</div>
  </div>`;
}

function tokenSupply(){
  const g=state.game;
  return `<section class="section">
    <div class="section-head shop-header"><span class="shop-title">💎 왕실 보석 상점</span><span class="micro">${selected.length}/3 선택</span></div>
    <div class="section-inner">
      <div class="supplygrid">${ALL.map(c=>`<button class="token-btn ${selected.includes(c)?'sel':''}" data-click="token" data-color="${c}" aria-label="${NAME[c]}${c==='gold'?' 와일드 보석':''}, 공급 ${g.supply[c]}개${selected.includes(c)?', 선택됨':''}" title="${NAME[c]}" ${(!canAct()||c==='gold'||g.supply[c]===0)?'disabled':''}><span class="shop-jewel">${dot(c,58)}</span><strong class="shop-count">${g.supply[c]}</strong>${selected.includes(c)?`<em>${selected.filter(x=>x===c).length}개 선택</em>`:''}</button>`).join('')}</div>
      <div class="actions"><button class="btn smallbtn" data-click="clear" ${!selected.length?'disabled':''}>선택 초기화</button><button class="btn primary smallbtn" data-click="take" ${!selected.length?'disabled':''}>보석 가져오기</button></div>
      <p class="hint">서로 다른 색 3개 / <strong>같은 색 두 번 클릭</strong>하면 2개 선택 (공급처 4개 이상).</p>
    </div>
  </section>`;
}

function rankingBoard(){ return `<section class="section"><div class="section-head">점수 현황</div><div class="section-inner scorelist">${state.players.map((p,idx)=>`<div class="scorerow ${state.me===p.id?'me':''} ${state.phase==='playing'&&state.game.turn===idx?'turning':''}"><span>${idx+1}. ${escape(p.name)} ${state.me===p.id?'<span class="tag">나</span>':''}</span><b>${p.points}점</b></div>`).join('')}</div></section>`; }
function initiativeStrip(){ const draws=state.game.orderDraws||[]; if(!draws.length) return ''; return `<section class="section"><div class="section-head">순서 추첨</div><div class="section-inner initiative-strip">${draws.map((d,i)=>`<div class="draw-chip ${i===0?'first':''}"><span>${i+1}순서</span><b>${escape(d.name)}</b><small>카드 ${d.value}</small></div>`).join('')}</div></section>`; }

function marketBoard(){
  const g=state.game, p=my();
  const ROMAN={1:'I',2:'II',3:'III'};
  return [3,2,1].map(tier=>`<div class="market-tier">
      <div class="boardlabel">${tierLabel(tier)}</div>
      <div class="market-row">
        <button class="deck game-card-back tier-${tier} t${tier}" data-click="blind" data-tier="${tier}" aria-label="${tier}단계 비공개 카드 예약, 덱 ${g.decks[tier]}장 남음" ${!canAct()||!g.decks[tier]||p.reserved.length>=3?'disabled':''}>
          <span class="back-motif"></span><strong class="deck-roman">${ROMAN[tier]}</strong><small class="deck-small">${g.decks[tier]}장 남음</small>
        </button>
        ${g.market[tier].map((card,i)=>cardHtml(card,'market',i,tier)).join('')}
        ${Array.from({length:4-g.market[tier].length},()=>'<div class="deck emptydeck"></div>').join('')}
      </div>
    </div>`).join('');
}

function selfZone(){
  const p=my(); const idx=state.players.findIndex(x=>x.id===p.id);
  return `<section class="self-zone">
    <div class="self-row">
      ${playerSummary(p,idx,true)}
      <div class="reserved-space">
        <div class="reserved-heading">예약 카드 <span>(${p.reserved.length}/3)</span></div>
        <div class="reserved-list">${p.reserved.map((c,i)=>cardHtml(c,'reserved',i,c.tier,true)).join('')}${Array.from({length:3-p.reserved.length},()=>'<div class="empty">예약 슬롯</div>').join('')}</div>
      </div>
    </div>
  </section>`;
}

function logsBox(){ return `<section class="section"><div class="section-head">게임 기록</div><div class="section-inner">${state.game.log.slice(0,8).map(x=>`<div class="logentry">${escape(x)}</div>`).join('')}</div></section>`; }

function board(){
  const g=state.game;
  const opponents=state.players.filter(p=>p.id!==state.me);
  const nobles=g.nobles||[];
  const nobleSide=nobles.length<=4;
  return `<div class="table-page layout-v11">
    <div class="opponent-zone"><div class="opponent-grid opponents-${opponents.length}">${opponents.map(p=>playerSummary(p,state.players.findIndex(x=>x.id===p.id),false)).join('')}</div></div>
    <div class="center-grid">
      <aside class="rail left">${tokenSupply()}${logsBox()}</aside>
      <main class="mainboard game-market">
        <div class="noble-tier">
          <div class="boardlabel">♛ 귀족 카드</div>
          <div class="noble-row ${nobleSide?'n-with-cover':'n-five'}">
            ${nobleSide?'<div class="noble-cover">♛<small>왕실 귀족</small></div>':''}
            ${nobles.map((n,i)=>nobleHtml(n,i)).join('')}
          </div>
        </div>
        ${marketBoard()}
      </main>
    </div>
    ${selfZone()}
  </div>`;
}

function modalHtml(){
  if(state?.phase==='finished'){
    const winners=state.players.filter(p=>state.game.winner?.includes(p.id));
    return `<div class="overlay"><div class="modal"><div class="eyebrow">GAME OVER</div><div class="winner">🏆 ${winners.map(p=>escape(p.name)).join(', ')} 승리!</div><p style="text-align:center">${state.game.endingReason==='forfeit'?'다른 플레이어가 퇴장하여 자동 승리했어요! 🎉':`최종 점수 ${winners[0]?.points||0}점`}</p>${state.host===state.me?(state.players.length>=2?'<button class="btn primary wide" data-click="start">새 게임 시작</button>':'<div class="waiting">친구를 초대해 2명 이상 모이면 다시 시작할 수 있어요.</div>'):'<div class="waiting">방장이 다시 시작할 수 있어요.</div>'}<button class="btn wide" data-click="leave">게임 나가기</button></div></div>`;
  }
  if(!modal) return '';
  if(modal.kind==='card'){
    const {source,index,tier}=modal;
    const c=source==='reserved'?my().reserved[index]:state.game.market[tier][index];
    if(!c) return '';
    const afford=payable(c,my());
    const plan=paymentPlan(c,my());
    const goldOwned=my().tokens.gold||0;
    return `<div class="overlay"><div class="modal large payment-modal">
      <div class="eyebrow">CARD PURCHASE</div>
      <h2>${NAME[c.color]} 카드 ${c.points?`· ${c.points}점`:''}</h2>
      <div class="modal-card-preview">${cardHtml(c,source,index,tier,true)}</div>
      <div class="payment-heading"><b>구매 보석 선택</b><span>${dot('gold',24)} 황금 보석 <strong>${goldOwned}개 보유</strong></span></div>
      <p class="payment-info">황금 보석은 <b>자동 사용되지 않아요.</b> 각 색상에서 ＋ 버튼을 눌러 사용할 수량을 직접 선택하세요.</p>
      <div class="payment-grid">${plan.rows.map(r=>`<div class="payment-row">
        <span class="payment-color">${dot(r.color,25)} <b>${NAME[r.color]}</b></span>
        <span class="payment-required">비용 ${r.required} · 일반 ${r.owned}개</span>
        <span class="payment-gold-stepper">
          <button data-click="gold-dec" data-color="${r.color}" aria-label="${NAME[r.color]} 황금 사용 감소" ${r.gold===0?'disabled':''}>−</button>
          <span>${dot('gold',20)} <b>${r.gold}</b></span>
          <button data-click="gold-inc" data-color="${r.color}" aria-label="${NAME[r.color]} 황금 사용 증가" ${r.gold>=r.required||plan.usedGold>=goldOwned?'disabled':''}>＋</button>
        </span>
        <span class="payment-spend ${r.short?'not-enough':''}">일반 ${r.normal}개${r.short?' (부족 '+r.short+')':''}</span>
      </div>`).join('')||'<div class="payment-empty">보유 카드 효과로 비용이 모두 면제됩니다.</div>'}</div>
      <div class="payment-total"><span>황금 사용 <b>${plan.usedGold}</b>개 / 보유 <b>${goldOwned}</b>개</span><span>구매 후 황금 <b>${goldOwned-plan.usedGold}</b>개</span></div>
      <p class="payment-message ${plan.valid?'is-valid':'is-invalid'}">${plan.message}</p>
      <div class="modalfooter"><button class="btn ghost" data-click="close">닫기</button>${source==='market'?`<button class="btn" data-click="reserve" ${my().reserved.length>=3?'disabled':''}>예약 + 황금</button>`:''}<button class="btn primary" data-click="buy" data-source="${source}" data-index="${index}" data-tier="${tier}" ${!afford||!plan.valid?'disabled':''}>${afford?(plan.valid?'선택한 보석으로 구매':'황금 사용 선택 필요'):'보석 부족'}</button></div>
    </div></div>`;
  }
  if(modal.kind==='discard'){
    const p=my(); const excess=sumTokens(p)-10; const removed=ALL.reduce((a,c)=>a+(discard[c]||0),0);
    return `<div class="overlay"><div class="modal"><div class="eyebrow">TOKEN LIMIT</div><h2>보석 ${excess}개 반납</h2><p>보유 가능한 최대치는 10개입니다. 반납할 보석을 선택하세요.</p>${ALL.filter(c=>p.tokens[c]>0).map(c=>`<div class="row"><span>${dot(c,18)} ${NAME[c]} <span class="micro">보유 ${p.tokens[c]}</span></span><span class="stepper"><button data-click="dec" data-color="${c}" ${!discard[c]?'disabled':''}>−</button><b>${discard[c]||0}</b><button data-click="inc" data-color="${c}" ${(discard[c]||0)>=p.tokens[c]||removed>=excess?'disabled':''}>+</button></span></div>`).join('')}<div class="modalfooter discard-footer"><button class="btn ghost" data-click="cancel-take">↩ 이번 행동 취소</button><button class="btn primary" data-click="discard" ${removed!==excess?'disabled':''}>${removed}/${excess}개 반납하고 종료</button></div><p class="discard-tip">취소하면 방금 가져온 보석이 상점으로 돌아가고, 차례는 유지돼요. 다른 카드를 구매하거나 행동을 다시 선택할 수 있어요.</p></div></div>`;
  }
  if(modal.kind==='noble'){
    const opts=state.game.nobles.filter(n=>state.game.pendingNobles.includes(n.id));
    return `<div class="overlay"><div class="modal large"><h2>귀족을 선택하세요</h2><p>여러 귀족의 조건을 동시에 만족했습니다. 방문할 귀족 한 명을 선택하세요.</p><div class="noble-grid choose">${opts.map((n,i)=>`<button class="noble-pick" data-click="claim" data-id="${n.id}">${nobleHtml(n,i)}</button>`).join('')}</div></div></div>`;
  }
  return '';
}

function render(){
  const isBoard=state?.phase==='playing'||state?.phase==='finished'||state?.phase==='draw-result';
  const content=`${header()}${!state?landing():state.phase==='lobby'?lobby():state.phase==='drawing'?drawRoom():state.phase==='draw-result'?drawResultRoom():board()}${modalHtml()}<div class="copyright">보석의 궁전은 독립 제작된 웹게임입니다. ${!connected?'서버 재연결 중…':''}</div>`;
  app.innerHTML=isBoard?`<div class="fit-viewport"><div class="shell board-shell" id="board-stage">${content}</div></div>`:`<div class="shell">${content}</div>`;
  fitBoard();
}

function refreshTimers(){
  if(state?.phase==='draw-result'){
    const el=document.querySelector('.draw-waiting');
    if(el){ const remain=Math.max(0, Math.ceil(((state.drawResultEndsAt||Date.now())-Date.now())/1000)); el.textContent=`${remain}초 후 자동으로 게임이 시작돼요.`; }
    return;
  }
  if(state?.phase!=='playing') return;
  const sec=remainingSec(); const text=mmss(sec);
  document.querySelectorAll('.turn-clock,.status-timer').forEach(el=>{ el.textContent=el.classList.contains('turn-clock')?`⏱ ${text}`:text; el.classList.toggle('danger',sec<=10); });
  if(turn() && sec<=10 && sec!==lastCountdownSec){ playSfx(sec===10||sec<=3?'finaltick':'tick'); lastCountdownSec=sec; }
}

app.addEventListener('input',e=>{ if(e.target.id==='name'){ name=e.target.value; localStorage.setItem('gp-name',name); } });
app.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.id==='room') document.querySelector('[data-click="join"]')?.click(); });
app.addEventListener('click',async e=>{
  ensureAudio();
  const target=e.target.closest('[data-click]'); if(!target||target.disabled) return; const type=target.dataset.click;
  switch(type){
    case 'music': toggleMusic(); break;
    case 'create':
    case 'join': {
      name=document.querySelector('#name')?.value.trim()||'플레이어'; localStorage.setItem('gp-name',name); const code=document.querySelector('#room')?.value.trim().toUpperCase()||'';
      if(type==='join'&&!/^[0-9A-F]{6}$/.test(code)){ notify('6자리 방 코드를 입력해 주세요.'); return; }
      session=null; sessionStorage.removeItem('gp-session'); send({type,name,...(type==='join'?{code}:{})}); break;
    }
    case 'start': modal=null; send({type:'start'}); break;
    case 'draw': send({type:'draw',slot:Number(target.dataset.slot)}); break;
    case 'leave': if(!confirm(state?.phase==='playing'?'게임 중 나가면 기권 처리됩니다. 한 명만 남으면 자동 승리로 게임이 종료돼요. 정말 나갈까요?':'방에서 나갈까요?')) return; send({type:'leave'}); break;
    case 'copy': { const link=`${location.origin}${location.pathname}?room=${state.code}`; try{ await navigator.clipboard.writeText(link); notify('초대 링크가 복사됐어요!'); } catch{ prompt('아래 링크를 복사해 주세요.',link); } break; }
    case 'token': {
      const c=target.dataset.color; const g=state.game; if(!canAct()) return;
      const count=selected.filter(x=>x===c).length;
      // 같은 색을 두 번째 누르면, 공급처에 4개 이상일 때 2개를 선택한다.
      if(selected.length===1 && selected[0]===c && g.supply[c]>=4){ selected=[c,c]; }
      else if(count){ selected=selected.filter(x=>x!==c); }
      else if(selected.length===0){ selected=[c]; }
      else if(selected.length<3 && !selected.includes(c) && !(selected.length===2 && selected[0]===selected[1])){ selected.push(c); }
      render(); break;
    }
    case 'clear': selected=[]; render(); break;
    case 'take': action({type:'take',colors:selected}); break;
    case 'card': if(canAct()){ goldUse={}; modal={kind:'card',source:target.dataset.source,index:Number(target.dataset.index),tier:Number(target.dataset.tier)}; render(); } break;
    case 'blind': if(canAct()&&confirm(`${target.dataset.tier}단계 덱 맨 위 카드를 비공개 예약할까요?`)) action({type:'reserve',tier:Number(target.dataset.tier),blind:true}); break;
    case 'close': modal=null; goldUse={}; render(); break;
    case 'reserve': { const m=modal; modal=null; action({type:'reserve',tier:m.tier,index:m.index}); render(); break; }
    case 'gold-inc': {
      if(modal?.kind!=='card') break;
      const c=target.dataset.color;
      const card=modal.source==='reserved'?my().reserved[modal.index]:state.game.market[modal.tier][modal.index];
      const plan=paymentPlan(card,my());
      const row=plan.rows.find(r=>r.color===c);
      if(row && row.gold<row.required && plan.usedGold<(my().tokens.gold||0)) goldUse[c]=(goldUse[c]||0)+1;
      render(); break;
    }
    case 'gold-dec': {
      if(modal?.kind!=='card') break;
      const c=target.dataset.color;
      goldUse[c]=Math.max(0,(goldUse[c]||0)-1);
      render(); break;
    }
    case 'buy': {
      if(modal?.kind!=='card') break;
      const paymentCard=modal.source==='reserved'?my().reserved[modal.index]:state.game.market[modal.tier][modal.index];
      if(!paymentPlan(paymentCard,my()).valid) { notify('황금 보석 사용 수량을 확인해주세요.'); break; }
      const chosenGold={...goldUse};
      const source=target.dataset.source || modal?.source; const index=Number(target.dataset.index ?? modal?.index); const tier=Number(target.dataset.tier ?? modal?.tier);
      pendingBuy={source,index,tier}; modal=null; playSfx('buywhoosh'); render();
      goldUse={}; setTimeout(()=>action({type:'buy',source,tier,index,goldByColor:chosenGold}),220); break;
    }
    case 'inc': { const c=target.dataset.color; discard[c]=(discard[c]||0)+1; render(); break; }
    case 'dec': { const c=target.dataset.color; discard[c]=Math.max(0,(discard[c]||0)-1); render(); break; }
    case 'discard': { const tokens={...discard}; discard={}; modal=null; action({type:'discard',tokens}); render(); break; }
    case 'cancel-take': { discard={}; modal=null; action({type:'cancel'}); render(); break; }
    case 'claim': { const id=target.dataset.id; modal=null; action({type:'noble',id}); render(); break; }
  }
});

setInterval(refreshTimers,200);
window.addEventListener('resize',fitBoard);
render();
syncMusic();
connect();
