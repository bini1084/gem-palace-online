const COLORS=['white','blue','green','red','black'];
const ALL=[...COLORS,'gold'];
const NAME={white:'진주',blue:'사파이어',green:'에메랄드',red:'루비',black:'오닉스',gold:'황금'};
const HEX={white:'#d9d6ce',blue:'#3694ff',green:'#31c28b',red:'#ff6676',black:'#424756',gold:'#f0c35d'};
const app=document.querySelector('#app');
const music=new Audio('/palace-theme.ogg');
music.loop=true;
music.volume=0.24;
let musicOn=localStorage.getItem('gp-music')==='1';
let ws, state=null, modal=null, selected=[], discard={}, name=localStorage.getItem('gp-name')||'', session=null, connected=false;

try{session=JSON.parse(sessionStorage.getItem('gp-session')||'null');}catch{}
const roomFromUrl=new URLSearchParams(location.search).get('room')||'';

function escape(s){return String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));}
function send(data){ if(ws?.readyState===1) ws.send(JSON.stringify(data)); }
function notify(msg){ const t=document.querySelector('#toast'); if(!t) return; t.textContent=msg; t.classList.add('show'); clearTimeout(window._toast); window._toast=setTimeout(()=>t.classList.remove('show'),2200); }
function syncMusic(){ if(musicOn){ music.play().catch(()=>{}); } else { music.pause(); } }
function toggleMusic(){ musicOn=!musicOn; localStorage.setItem('gp-music', musicOn?'1':'0'); if(musicOn){ music.play().catch(()=>{ musicOn=false; localStorage.setItem('gp-music','0'); render(); notify('브라우저가 자동 재생을 막았어요. 다시 눌러주세요.'); }); } else music.pause(); render(); }
function dot(c,size=16){ return `<span class="dot ${c}" style="width:${size}px;height:${size}px" title="${NAME[c]}"></span>`; }
function chip(c,n,cls=''){ return `<span class="res ${cls}">${dot(c, cls==='big' ? 20 : 16)}<b>${n}</b><small>${NAME[c]}</small></span>`; }
function sumTokens(p){ return ALL.reduce((a,c)=>a+(p?.tokens?.[c]||0),0); }
function my(){ return state?.players.find(p=>p.id===state.me); }
function turn(){ return !!(state?.game && state.players[state.game.turn]?.id===state.me); }
function canAct(){ return state?.phase==='playing' && turn() && !state.game.pendingDiscard && !state.game.pendingNobles; }
function discount(p,c){ return p?.discounts?.[c]||0; }
function payable(card,p){ let missing=0; for(const c of COLORS){ missing+=Math.max(0,(card.cost[c]||0)-discount(p,c)-(p.tokens[c]||0)); } return missing<=(p.tokens.gold||0); }
function affordableAfterDiscount(card,p,c){ return Math.max(0,(card.cost[c]||0)-discount(p,c)); }
function remainingSec(){ if(!state?.game?.turnEndsAt || state.phase!=='playing') return 0; return Math.max(0, Math.ceil((state.game.turnEndsAt-Date.now())/1000)); }
function mmss(sec){ const m=Math.floor(sec/60); const s=sec%60; return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`; }
function activePlayer(){ return state?.players?.[state?.game?.turn||0]; }

function connect(){
  const proto=location.protocol==='https:'?'wss':'ws';
  ws=new WebSocket(`${proto}://${location.host}`);
  ws.onopen=()=>{
    connected=true;
    if(session) send({type:'reconnect',...session,name});
    else render();
  };
  ws.onmessage=e=>{
    let m;
    try{m=JSON.parse(e.data);}catch{return;}
    if(m.type==='session'){
      session=JSON.parse(m.message);
      sessionStorage.setItem('gp-session',JSON.stringify(session));
      history.replaceState({},'',`?room=${session.code}`);
    } else if(m.type==='state'){
      state=m.state;
      if(state?.phase==='playing'&&state?.game?.pendingDiscard&&turn()) modal={kind:'discard'};
      else if(state?.phase==='playing'&&state?.game?.pendingNobles?.length&&turn()) modal={kind:'noble'};
      else if(modal?.kind==='discard'||modal?.kind==='noble') modal=null;
      render();
    } else if(m.type==='error'){
      notify(m.message);
      if(m.message.includes('만료')||m.message.includes('찾을 수 없')){
        session=null; state=null; sessionStorage.removeItem('gp-session'); history.replaceState({},'',location.pathname); render();
      }
    } else if(m.type==='left'){
      session=null; state=null; sessionStorage.removeItem('gp-session'); history.replaceState({},'',location.pathname); render();
    }
  };
  ws.onclose=()=>{ connected=false; render(); setTimeout(connect,2200); };
  ws.onerror=()=>{};
}

function action(a){ selected=[]; send({type:'action',action:a}); }

function costs(card,field='cost',large=false){
  const arr=COLORS.filter(c=>card[field]?.[c]>0);
  return `<div class="costs ${large?'large':''}">${arr.map(c=>`<span class="cost ${large?'large':''}">${dot(c,large?16:13)}<b>${card[field][c]}</b></span>`).join('')||'<span class="micro">비용 없음</span>'}</div>`;
}

function overlayCosts(card){
  return COLORS.filter(c=>card.cost?.[c]>0).map(c=>`<div class="need-item ${payable(card,my()) || (my().tokens[c]||0)+(discount(my(),c)||0)>0 ? '' : ''}"><b>${card.cost[c]}</b>${dot(c,15)}</div>`).join('');
}

function header(){
  return `<header class="top">
    <div class="brandwrap">
      <div class="logo">✦</div>
      <div>
        <div class="brand">보석의 궁전</div>
        <div class="subbrand">온라인 전략 카드 게임</div>
      </div>
    </div>
    <div class="topright">
      <button class="pillbtn musicbtn" data-click="music" aria-pressed="${musicOn}">${musicOn?'♫ 음악 끄기':'♫ 음악 켜기'}</button>${state?`<span class="pill strong">방 코드 ${state.code}</span><button class="pillbtn" data-click="copy">초대 링크</button><button class="pillbtn" data-click="leave">나가기</button>`:`<span class="pill">실시간 2~4인 플레이</span>`}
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
    <p>2~4명이 모이면 게임을 시작할 수 있어요. 시작 시 선 정하기 카드 추첨 후 순서가 자동 결정돼요.</p>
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
      return `<button class="draw-card ${owner?'revealed':''} ${owner?.pid===state.me?'mine':''}" data-click="draw" data-slot="${c.slot}" ${myChoice||owner?'disabled':''}>
        ${owner?`<span class="draw-value">${owner.value}</span><span class="draw-owner">${escape(player?.name||'플레이어')}</span>`:'<span class="draw-symbol">✦</span><span class="draw-back">카드 뽑기</span>'}
      </button>`;
    }).join('')}</div>
    <div class="draw-waiting">${myChoice?`내 카드 <b>${myChoice.value}</b> 확인 완료 · 다른 플레이어 ${remaining}명 대기 중`:'원하는 카드를 한 장 클릭하세요.'}</div>
    <div class="draw-results">${state.players.map(p=>{
      const card=d.choices.find(c=>c.pid===p.id);
      return `<div><span>${escape(p.name)}</span><b>${card?`카드 ${card.value}`:'선택 대기'}</b></div>`;
    }).join('')}</div>
  </div>`;
}

function fitBoard(){
  const el=document.querySelector('#board-stage');
  if(!el)return;
  const w=1440,h=900;
  const scale=Math.min(window.innerWidth/w,window.innerHeight/h);
  el.style.transform=`scale(${scale})`;
  el.style.left=`${Math.max(0,(window.innerWidth-w*scale)/2)}px`;
  el.style.top=`${Math.max(0,(window.innerHeight-h*scale)/2)}px`;
}

function timerBadge(active){
  if(!active || state?.phase!=='playing') return '';
  const sec=remainingSec();
  return `<div class="turn-clock ${sec<=10?'danger':''}">⏱ ${mmss(sec)}</div>`;
}

function playerSummary(p,index,self=false){
  const active=state.phase==='playing' && state.game.turn===index;
  return `<div class="playerpanel ${self?'self':''} ${active?'active':''}">
    <div class="player-topline">
      <div class="player-ident"><span class="avatar">${self?'나':index+1}</span><div><div class="player-name">${escape(p.name)} ${self?'<span class="tag">ME</span>':''}</div><div class="player-meta">구매 ${p.bought.length}장 · 예약 ${p.reserved.length}장${!p.connected?' · 연결 끊김':''}</div></div></div>
      <div class="scorebadge"><span>SCORE</span><b>${p.points}</b></div>
    </div>
    <div class="player-substats">
      <div class="statbox"><span>보유 보석</span><b>${sumTokens(p)} / 10</b></div>
      <div class="statbox"><span>획득 카드</span><b>${p.bought.length}</b></div>
      ${timerBadge(active)}
    </div>
    <div class="resource-block"><div class="resource-title">보석</div><div class="resources bigrow">${ALL.map(c=>chip(c,p.tokens[c]||0,'big')).join('')}</div></div>
    <div class="resource-block"><div class="resource-title">보유 카드</div><div class="resources bigrow">${COLORS.map(c=>chip(c,p.discounts[c]||0,'big')).join('')}</div></div>
  </div>`;
}

function tierLabel(tier){ return ['','Ⅰ 초급 상인','Ⅱ 숙련 상인','Ⅲ 왕실 상인'][tier]; }
function tierTitle(tier){ return ['','수습 상인','숙련 상인','왕실 상인'][tier]; }

function cardHtml(card,source,index,tier,compact=false){
  if(!card) return '';
  const afford=payable(card,my());
  return `<button class="card newlook color-${card.color} tier-${tier} ${afford?'afford':''} ${compact?'compact':''}" data-click="card" data-source="${source}" data-index="${index}" data-tier="${tier}" ${!canAct()?'disabled':''}>
    <div class="card-scene"></div>
    <div class="card-shade"></div>
    <div class="card-score-overlay">${card.points||0}</div>
    <div class="card-bonus-overlay">${dot(card.color,14)}<span>${NAME[card.color]} 카드</span></div>
    <div class="card-nameblock">
      <div class="card-title">${tierTitle(tier)}</div>
      <div class="card-sub">${NAME[card.color]} 계열 카드</div>
    </div>
    <div class="need-stack">${overlayCosts(card)}</div>
    <div class="card-afford-inline ${afford?'ok':'need'}">${afford?'구매 가능':'보석 필요'}</div>
  </button>`;
}

function nobleHtml(n){
  return `<div class="noble">
    <div class="noble-scene"><span class="noble-avatar"></span><span class="crown">♛</span><div><div class="noble-title">귀족 방문</div><div class="micro light">조건 달성 시 +3점</div></div><b class="noble-points">3</b></div>
    ${costs(n,'req',true)}
  </div>`;
}

function tokenSupply(){
  const g=state.game;
  return `<section class="section">
    <div class="section-head shop-header"><span class="shop-title">💎 왕실 보석 상점</span><span class="micro">${selected.length}/3 선택</span></div>
    <div class="section-inner">
      <div class="supplygrid">${ALL.map(c=>`<button class="token-btn ${selected.includes(c)?'sel':''}" data-click="token" data-color="${c}" ${(!canAct()||c==='gold'||g.supply[c]===0)?'disabled':''}>${dot(c,36)}<b>${g.supply[c]}</b><span>${NAME[c]}</span>${selected.includes(c)?`<em>${selected.filter(x=>x===c).length}개</em>`:''}</button>`).join('')}</div>
      <div class="actions"><button class="btn smallbtn" data-click="clear" ${!selected.length?'disabled':''}>선택 초기화</button><button class="btn primary smallbtn" data-click="take" ${!selected.length?'disabled':''}>보석 가져오기</button></div>
      <p class="hint">서로 다른 색 3개 또는 같은 색 2개(해당 보석이 4개 이상 남아 있을 때)를 가져올 수 있어요.</p>
    </div>
  </section>`;
}

function rankingBoard(){
  return `<section class="section"><div class="section-head">점수 현황</div><div class="section-inner scorelist">${state.players.map((p,idx)=>`<div class="scorerow ${state.me===p.id?'me':''} ${state.phase==='playing'&&state.game.turn===idx?'turning':''}"><span>${idx+1}. ${escape(p.name)} ${state.me===p.id?'<span class="tag">나</span>':''}</span><b>${p.points}점</b></div>`).join('')}</div></section>`;
}

function initiativeStrip(){
  const draws=state.game.orderDraws||[];
  if(!draws.length) return '';
  return `<section class="section"><div class="section-head">순서 추첨</div><div class="section-inner initiative-strip">${draws.map((d,i)=>`<div class="draw-chip ${i===0?'first':''}"><span>${i+1}순서</span><b>${escape(d.name)}</b><small>카드 ${d.value}</small></div>`).join('')}</div></section>`;
}

function marketBoard(){
  const g=state.game, p=my();
  return [3,2,1].map(tier=>`<div class="market-tier">
      <div class="boardlabel">${tierLabel(tier)}</div>
      <div class="market-row">
        <button class="deck t${tier}" data-click="blind" data-tier="${tier}" ${!canAct()||!g.decks[tier]||p.reserved.length>=3?'disabled':''}>
          <div class="diamond">✦</div><b>${tier}단계 덱</b><small>${g.decks[tier]}장 남음</small><small>비공개 예약</small>
        </button>
        ${g.market[tier].map((card,i)=>cardHtml(card,'market',i,tier)).join('')}
        ${Array.from({length:4-g.market[tier].length},()=>'<div class="deck emptydeck"></div>').join('')}
      </div>
    </div>`).join('');
}

function selfZone(){
  const p=my();
  const idx=state.players.findIndex(x=>x.id===p.id);
  const active=state.phase==='playing' && state.game.turn===idx;
  return `<section class="section self-zone ${active?'active-turn-zone':''}">
    <div class="section-head">내 플레이 영역 <span class="tag">TABLE POSITION</span>${active?`<span class="turn-emphasis">● 지금 내 차례</span>`:''}</div>
    <div class="section-inner">
      ${playerSummary(p,idx,true)}
      <div class="self-columns">
        <div>
          <div class="boardlabel">예약 카드 (${p.reserved.length}/3)</div>
          <div class="reserved-list">${p.reserved.map((c,i)=>cardHtml(c,'reserved',i,c.tier,true)).join('')}${Array.from({length:3-p.reserved.length},()=>'<div class="empty">예약 슬롯</div>').join('')}</div>
        </div>
        <div>
          <div class="boardlabel">플레이 도움말</div>
          <div class="guidebox">
            <div>• 카드 왼쪽의 보석 개수가 구매 비용입니다.</div>
            <div>• 보유 카드는 다음 카드 구매 비용을 줄여줍니다.</div>
            <div>• 선 플레이어는 시작 시 카드 추첨으로 정해집니다.</div>
            <div>• 차례 제한 시간은 1분입니다.</div>
          </div>
        </div>
      </div>
    </div>
  </section>`;
}

function logsBox(){
  return `<section class="section"><div class="section-head">게임 기록</div><div class="section-inner">${state.game.log.slice(0,8).map(x=>`<div class="logentry">${escape(x)}</div>`).join('')}</div></section>`;
}

function board(){
  const g=state.game;
  const pending=g.pendingDiscard?'보석이 10개를 넘었어요. 반납 후 턴을 마치세요.':g.pendingNobles?'방문할 귀족을 선택하세요.':turn()?'✨ 내 차례입니다.':'⏳ 상대 차례입니다.';
  const opponents=state.players.filter(p=>p.id!==state.me);
  const current=activePlayer();
  return `<div class="table-page">
    <section class="opponent-zone section">
      <div class="section-head">상대 플레이어 <span class="micro">위쪽에 상대, 아래쪽에 나</span></div>
      <div class="section-inner opponent-grid opponents-${opponents.length}">${opponents.map(p=>playerSummary(p,state.players.findIndex(x=>x.id===p.id),false)).join('')}</div>
    </section>

    <div class="statusbar ${turn()?'myturn':''}">
      <div><b>${pending}</b></div>
      <div class="statusright">현재 차례: ${escape(current?.name||'')} · 남은 시간 <span class="status-timer ${remainingSec()<=10?'danger':''}">${mmss(remainingSec())}</span> · 라운드 ${g.round+1}${g.finalRound!==null?' · 마지막 라운드':''}</div>
    </div>

    <div class="center-grid">
      <aside class="rail left">${tokenSupply()}${logsBox()}</aside>
      <main class="mainboard">
        ${initiativeStrip()}
        ${rankingBoard()}
        <section class="section">
          <div class="section-head">귀족 카드 <span class="micro">조건 만족 시 +3점</span></div>
          <div class="section-inner noble-grid">${g.nobles.map(nobleHtml).join('')||'<div class="empty">모든 귀족이 방문했습니다.</div>'}</div>
        </section>
        ${marketBoard()}
      </main>
    </div>

    ${selfZone()}
  </div>`;
}

function modalHtml(){
  if(state?.phase==='finished'){
    const winners=state.players.filter(p=>state.game.winner?.includes(p.id));
    return `<div class="overlay"><div class="modal"><div class="eyebrow">GAME OVER</div><div class="winner">🏆 ${winners.map(p=>escape(p.name)).join(', ')} 승리!</div><p style="text-align:center">최종 점수 ${winners[0]?.points||0}점</p>${state.host===state.me?'<button class="btn primary wide" data-click="start">같은 멤버로 다시 시작</button>':'<div class="waiting">방장이 다시 시작할 수 있어요.</div>'}<button class="btn wide" data-click="leave">게임 나가기</button></div></div>`;
  }
  if(!modal) return '';
  if(modal.kind==='card'){
    const {source,index,tier}=modal;
    const c=source==='reserved'?my().reserved[index]:state.game.market[tier][index];
    if(!c) return '';
    const afford=payable(c,my());
    return `<div class="overlay"><div class="modal large"><div class="eyebrow">CARD DETAIL</div><h2>${NAME[c.color]} 카드 ${c.points?`· ${c.points}점`:''}</h2><div class="modal-card-preview">${cardHtml(c,source,index,tier,true)}</div><div class="detail-grid">${COLORS.map(color=>c.cost[color]>0?`<div class="detail-row"><span>${dot(color,18)} ${NAME[color]}</span><span>필요 ${c.cost[color]} / 내 보석 ${(my().tokens[color]||0)} / 보유 카드 ${discount(my(),color)}</span></div>`:'').join('')}</div><p>구매하면 <b>${NAME[c.color]}</b> 카드가 1장 늘어나며, 이후 구매 비용 계산에 반영됩니다.</p><div class="modalfooter"><button class="btn ghost" data-click="close">닫기</button>${source==='market'?`<button class="btn" data-click="reserve" ${my().reserved.length>=3?'disabled':''}>예약 + 황금</button>`:''}<button class="btn primary" data-click="buy" ${!afford?'disabled':''}>${afford?'구매하기':'보석 부족'}</button></div></div></div>`;
  }
  if(modal.kind==='discard'){
    const p=my(); const excess=sumTokens(p)-10; const removed=ALL.reduce((a,c)=>a+(discard[c]||0),0);
    return `<div class="overlay"><div class="modal"><div class="eyebrow">TOKEN LIMIT</div><h2>보석 ${excess}개 반납</h2><p>보유 가능한 최대치는 10개입니다. 반납할 보석을 선택하세요.</p>${ALL.filter(c=>p.tokens[c]>0).map(c=>`<div class="row"><span>${dot(c,18)} ${NAME[c]} <span class="micro">보유 ${p.tokens[c]}</span></span><span class="stepper"><button data-click="dec" data-color="${c}" ${!discard[c]?'disabled':''}>−</button><b>${discard[c]||0}</b><button data-click="inc" data-color="${c}" ${(discard[c]||0)>=p.tokens[c]||removed>=excess?'disabled':''}>+</button></span></div>`).join('')}<div class="modalfooter"><button class="btn primary wide" data-click="discard" ${removed!==excess?'disabled':''}>${removed}/${excess}개 반납하고 종료</button></div></div></div>`;
  }
  if(modal.kind==='noble'){
    const opts=state.game.nobles.filter(n=>state.game.pendingNobles.includes(n.id));
    return `<div class="overlay"><div class="modal large"><h2>귀족을 선택하세요</h2><p>여러 귀족의 조건을 동시에 만족했습니다. 방문할 귀족 한 명을 선택하세요.</p><div class="noble-grid choose">${opts.map(n=>`<button class="noble choose" data-click="claim" data-id="${n.id}">${nobleHtml(n)}</button>`).join('')}</div></div></div>`;
  }
  return '';
}

function render(){
  const isBoard=state?.phase==='playing'||state?.phase==='finished';
  const content=`${header()}${!state?landing():state.phase==='lobby'?lobby():state.phase==='drawing'?drawRoom():board()}${modalHtml()}<div class="copyright">보석의 궁전은 독립 제작된 웹게임입니다. ${!connected?'서버 재연결 중…':''}</div>`;
  app.innerHTML=isBoard?`<div class="fit-viewport"><div class="shell board-shell" id="board-stage">${content}</div></div>`:`<div class="shell">${content}</div>`;
  fitBoard();
}

function refreshTimers(){
  if(state?.phase!=='playing')return;
  const sec=remainingSec();
  const text=mmss(sec);
  document.querySelectorAll('.turn-clock,.status-timer').forEach(el=>{
    el.textContent=el.classList.contains('turn-clock')?`⏱ ${text}`:text;
    el.classList.toggle('danger',sec<=10);
  });
}

app.addEventListener('input',e=>{ if(e.target.id==='name'){ name=e.target.value; localStorage.setItem('gp-name',name); } });
app.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.id==='room') document.querySelector('[data-click="join"]')?.click(); });
app.addEventListener('click',async e=>{
  const target=e.target.closest('[data-click]');
  if(!target||target.disabled) return;
  const type=target.dataset.click;
  switch(type){
    case 'music': toggleMusic(); break;
    case 'create':
    case 'join': {
      name=document.querySelector('#name')?.value.trim()||'플레이어';
      localStorage.setItem('gp-name',name);
      const code=document.querySelector('#room')?.value.trim().toUpperCase()||'';
      if(type==='join'&&!/^[0-9A-F]{6}$/.test(code)){ notify('6자리 방 코드를 입력해 주세요.'); return; }
      session=null; sessionStorage.removeItem('gp-session');
      send({type,name,...(type==='join'?{code}:{})});
      break;
    }
    case 'start': modal=null; send({type:'start'}); break;
    case 'draw': send({type:'draw',slot:Number(target.dataset.slot)}); break;
    case 'leave': if(!confirm('방에서 나갈까요?')) return; send({type:'leave'}); break;
    case 'copy': {
      const link=`${location.origin}${location.pathname}?room=${state.code}`;
      try{ await navigator.clipboard.writeText(link); notify('초대 링크가 복사됐어요!'); }
      catch{ prompt('아래 링크를 복사해 주세요.',link); }
      break;
    }
    case 'token': {
      const c=target.dataset.color;
      const g=state.game;
      if(!canAct()) return;
      const old=selected.filter(x=>x===c).length;
      if(old){ selected=selected.filter(x=>x!==c); }
      else if(selected.length===0){ selected=[c]; }
      else if(selected.length===1 && selected[0]===c && g.supply[c]>=4){ selected.push(c); }
      else if(selected.length<3 && !selected.includes(c)){ selected.push(c); }
      render();
      break;
    }
    case 'clear': selected=[]; render(); break;
    case 'take': action({type:'take',colors:selected}); break;
    case 'card': if(canAct()){ modal={kind:'card',source:target.dataset.source,index:Number(target.dataset.index),tier:Number(target.dataset.tier)}; render(); } break;
    case 'blind': if(canAct()&&confirm(`${target.dataset.tier}단계 덱 맨 위 카드를 비공개 예약할까요?`)) action({type:'reserve',tier:Number(target.dataset.tier),blind:true}); break;
    case 'close': modal=null; render(); break;
    case 'reserve': { const m=modal; modal=null; action({type:'reserve',tier:m.tier,index:m.index}); render(); break; }
    case 'buy': { const m=modal; modal=null; action({type:'buy',source:m.source,tier:m.tier,index:m.index}); render(); break; }
    case 'inc': { const c=target.dataset.color; discard[c]=(discard[c]||0)+1; render(); break; }
    case 'dec': { const c=target.dataset.color; discard[c]=Math.max(0,(discard[c]||0)-1); render(); break; }
    case 'discard': { const tokens={...discard}; discard={}; modal=null; action({type:'discard',tokens}); render(); break; }
    case 'claim': { const id=target.dataset.id; modal=null; action({type:'noble',id}); render(); break; }
  }
});

setInterval(refreshTimers,200);
window.addEventListener('resize',fitBoard);
render();
syncMusic();
connect();
