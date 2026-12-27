const COLORS=['white','blue','green','red','black'];
const ALL=[...COLORS,'gold'];
const NAME={white:'진주',blue:'사파이어',green:'에메랄드',red:'루비',black:'오닉스',gold:'황금'};
const HEX={white:'#aaa9a4',blue:'#2368a0',green:'#258466',red:'#ae4851',black:'#333644'};
const ICON={white:'◇',blue:'◆',green:'◆',red:'◆',black:'◆',gold:'★'};
const app=document.querySelector('#app');
// Original royalty-free loop composed for this game. Playback begins only on click.
const music=new Audio('/palace-theme.ogg');
music.loop=true;
music.volume=0.24;
let musicOn=false;
function toggleMusic(){
  musicOn=!musicOn;
  if(musicOn){music.play().catch(()=>{musicOn=false;render();notify('음악 재생이 차단됐어요. 다시 눌러주세요.');});}
  else music.pause();
  render();
}

let ws, state=null, modal=null, selected=[],discard={},name=localStorage.getItem('gp-name')||'',session=null,connected=false;
let roomFromUrl=new URLSearchParams(location.search).get('room')||'';
try{session=JSON.parse(sessionStorage.getItem('gp-session')||'null');}catch{}
function escape(s){return String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));}
const dot=(c,sz='')=>`<span class="dot ${c}" ${sz?`style="width:${sz}px;height:${sz}px"`:''} title="${NAME[c]}"></span>`;
const chip=(c,n)=>`<span class="res">${dot(c)}${n}</span>`;
const sumTokens=p=>ALL.reduce((a,c)=>a+(p.tokens[c]||0),0);
const my=()=>state?.players.find(p=>p.id===state.me);
const turn=()=>state?.game&&state.players[state.game.turn]?.id===state.me;
const canAct=()=>state?.phase==='playing'&&turn()&&!state.game.pendingDiscard&&!state.game.pendingNobles;
const discount=(p,c)=>p.discounts[c]||0;
function payable(card,p){let missing=0;for(const c of COLORS)missing+=Math.max(0,(card.cost[c]||0)-discount(p,c)-(p.tokens[c]||0));return missing<=(p.tokens.gold||0);}
function notify(msg){const t=document.querySelector('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(window._toast);window._toast=setTimeout(()=>t.classList.remove('show'),2800);}
function send(obj){if(ws?.readyState===1)ws.send(JSON.stringify(obj));else notify('서버 연결이 끊겼어요. 다시 연결 중입니다.');}
function connect(){if(ws&&(ws.readyState===0||ws.readyState===1))return;const url=(location.protocol==='https:'?'wss':'ws')+'://'+location.host;ws=new WebSocket(url);
 ws.onopen=()=>{connected=true;if(session)send({type:'reconnect',...session,name});else render();};
 ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch{return}if(m.type==='session'){session=JSON.parse(m.message);sessionStorage.setItem('gp-session',JSON.stringify(session));history.replaceState({},'',`?room=${session.code}`);}else if(m.type==='state'){state=m.state;if(state?.phase==='playing'&&state?.game?.pendingDiscard&&turn()){modal={kind:'discard'};}else if(state?.phase==='playing'&&state?.game?.pendingNobles?.length&&turn()){modal={kind:'noble'};}else if(modal?.kind==='discard'||modal?.kind==='noble'){modal=null;}render();}else if(m.type==='error'){notify(m.message);if(m.message.includes('만료')||m.message.includes('찾을 수 없')){session=null;sessionStorage.removeItem('gp-session');state=null;render();}}else if(m.type==='left'){session=null;state=null;sessionStorage.removeItem('gp-session');history.replaceState({},'',location.pathname);render();}};
 ws.onclose=()=>{connected=false;render();setTimeout(connect,2200)};ws.onerror=()=>{};
}
const header=()=>`<header class="top"><div class="brand"><span class="logo">💎</span><span>보석의 <span class="gold">궁전</span></span></div><div class="topright"><button class="btn ghost smallbtn music-toggle" data-click="music" aria-pressed="${musicOn}" title="배경음악 켜기/끄기">${musicOn?'♫ 음악 끄기':'♫ 음악 켜기'}</button>${state?`<span class="pill">방 코드 <b class="gold">${state.code}</b></span><button class="btn ghost smallbtn" data-click="copy">초대 링크</button><button class="btn ghost smallbtn danger" data-click="leave">나가기</button>`:`<span class="pill">2~4인 온라인 보드게임</span>`}</div></header>`;
function landing(){return `<div class="landing"><div class="hero"><div class="eyebrow">THE PALACE OF GEMS · ONLINE</div><h1>보석을 모으고,<br/><span>왕관을 차지하세요.</span></h1><p>단 한 번의 선택이 승부를 바꿉니다.<br/>친구들과 함께 보석을 수집하고, 상인을 영입하고, 귀족을 맞이해 가장 먼저 15점에 도달하세요.</p><div class="gemshow">💎 🔮 💚 ♦️ 🖤 👑</div></div><div class="panel"><h2>게임 시작하기</h2><p>게임을 만들거나 친구가 보내준 방 코드로 입장하세요. 가입 없이 바로 플레이할 수 있습니다.</p><div class="field"><label>플레이어 이름</label><input id="name" maxlength="18" placeholder="이름 입력" value="${escape(name)}"/></div><button class="btn primary wide" data-click="create">✦ 새 방 만들기</button><div class="or">또는 친구 방 입장</div><div class="field"><label>6자리 방 코드</label><input id="room" maxlength="6" value="${escape(roomFromUrl)}" placeholder="예: A1B2C3" style="text-transform:uppercase;letter-spacing:3px"/></div><button class="btn wide" data-click="join">방에 입장하기 →</button><div class="instructions">✦ 별도 계정 없이 무료로 플레이<br/>✦ 온라인 대전은 서버 배포 후 다른 장소에서도 접속 가능<br/>✦ 카드와 그래픽은 자체 제작 디자인입니다.</div></div></div>`;}
function lobby(){const own=state.host===state.me;return `<div class="panel lobby"><div class="eyebrow">PRIVATE GAME LOBBY</div><h1>친구를 초대해 주세요 ✦</h1><p>2~4명이 모이면 방장이 게임을 시작할 수 있어요.</p><div class="roomcode">${state.code}</div><button class="btn" data-click="copy">🔗 초대 링크 복사</button><div class="users">${state.players.map((p,i)=>`<div class="lobbyuser"><span class="avatar">${i+1}</span><span>${escape(p.name)}${p.id===state.host?' <span class="tag">방장</span>':''}<div class="micro">${p.connected?'● 접속 중':'○ 연결 끊김'}</div></span></div>`).join('')}${Array.from({length:4-state.players.length},()=>'<div class="lobbyuser muted">＋ 참가자 대기 중</div>').join('')}</div>${own?`<button class="btn primary wide" data-click="start" ${state.players.length<2?'disabled':''}>${state.players.length<2?'다른 플레이어를 기다리는 중…':'게임 시작하기 →'}</button>`:'<div class="waiting">방장이 게임을 시작하기를 기다리고 있어요.</div>'}<div class="instructions">방 링크를 친구에게 보내면 같은 방에서 플레이할 수 있습니다. 게임 도중 새로 참가하는 것은 제한됩니다.</div></div>`;}
function playerBox(p,index){let active=state.game.turn===index&&state.phase==='playing';return `<div class="player ${active?'active':''}"><div class="player-line"><span style="display:flex;align-items:center;gap:8px;min-width:0"><span class="avatar">${index+1}</span><span><div class="player-name">${escape(p.name)} ${p.id===state.me?'<span class="tag">나</span>':''}</div><div class="player-meta">카드 ${p.bought.length}장 · 예약 ${p.reserved.length}장 ${!p.connected?' · 연결 끊김':''}</div></span></span><b class="score">${p.points}<small style="font-size:10px">점</small></b></div><div class="resources">${ALL.map(c=>chip(c,p.tokens[c]||0)).join('')}</div><div class="resources">${COLORS.filter(c=>p.discounts[c]>0).map(c=>`<span class="res">${dot(c)}−${p.discounts[c]}</span>`).join('')||'<span class="micro">보유한 할인 카드 없음</span>'}</div></div>`;}
function costs(card,field='cost'){return `<div class="costs">${COLORS.filter(c=>card[field]?.[c]>0).map(c=>`<span class="cost">${dot(c)}${card[field][c]}</span>`).join('')}</div>`;}
function cardHtml(card,source,index,tier){if(!card)return '';const afford=payable(card,my());const color=HEX[card.color];return `<button class="card ${afford?'afford':''}" style="text-align:left;padding:0" data-click="card" data-source="${source}" data-index="${index}" data-tier="${tier}" ${!canAct()?'disabled':''}><div class="cardtop" style="--c:${color}"><span class="point">${card.points||''}</span><span class="stone">${ICON[card.color]}</span></div><div class="card-body"><div class="card-txt">${tier===1?'APPRENTICE':tier===2?'MERCHANT':'ROYAL'} · ${card.id}</div>${costs(card)}</div></button>`;}
function board(){const g=state.game,p=my();const active=turn();const pending=g.pendingDiscard?'보석이 10개를 넘었어요. 보석을 반납하세요.':g.pendingNobles?'방문할 귀족을 선택하세요.':active?'✨ 내 차례입니다! 행동을 선택하세요.':`⏳ ${escape(state.players[g.turn].name)}님의 차례입니다.`;
 return `<div class="game-grid"><aside class="side left"><div class="section"><div class="section-head">플레이어 <span class="micro">${state.players.length}명</span></div><div class="playersscroll" style="display:block">${state.players.map(playerBox).join('')}</div></div><div class="section"><div class="section-head">보석 공급처 <span class="micro">${selected.length}/3 선택</span></div><div class="section-inner"><div class="supply">${ALL.map(c=>`<button class="token-btn ${selected.includes(c)?'sel':''}" data-click="token" data-color="${c}" ${(!canAct()||c==='gold'||g.supply[c]===0)?'disabled':''}>${dot(c)}<b>${g.supply[c]}</b><span class="micro">${NAME[c]}</span>${selected.includes(c)?`<span class="selectedmark">${selected.filter(x=>x===c).length}✓</span>`:''}</button>`).join('')}</div><div class="actions"><button class="btn smallbtn" data-click="clear" ${!selected.length?'disabled':''}>초기화</button><button class="btn primary smallbtn" data-click="take" ${!selected.length?'disabled':''}>가져오기</button></div><p class="hint">서로 다른 색 3개 또는 같은 색 2개(공급처에 4개 이상). 금색 보석은 예약할 때 얻습니다.</p></div></div></aside><main class="board"><div class="status">${state.phase==='finished'?'🏆 게임이 종료됐어요!':pending} <span class="micro" style="float:right">라운드 ${g.round+1}${g.finalRound!==null?' · 마지막 라운드':''}</span></div><div class="section"><div class="section-head">귀족 방문 <span class="micro">조건을 만족하면 자동 방문 · +3점</span></div><div class="section-inner"><div class="nobles">${g.nobles.map((n,i)=>`<div class="noble"><div class="noble-top"><span>♛</span><b>3점</b></div>${costs(n,'req')}</div>`).join('')||'<span class="micro">모든 귀족이 방문했습니다.</span>'}</div></div></div>${[3,2,1].map(tier=>`<div class="boardlabel">${['','Ⅰ 초급 상인','Ⅱ 숙련 상인','Ⅲ 왕실 상인'][tier]}</div><div class="market-row"><button class="deck t${tier}" data-click="blind" data-tier="${tier}" ${!canAct()||!g.decks[tier]||p.reserved.length>=3?'disabled':''}><div class="diamond">✦</div><b>${tier}단계 덱</b><small>${g.decks[tier]}장 남음</small><small>덱 예약</small></button>${g.market[tier].map((card,i)=>cardHtml(card,'market',i,tier)).join('')}${Array.from({length:4-g.market[tier].length},()=>'<div class="deck" style="opacity:.2"></div>').join('')}</div>`).join('') }<div class="instructions">카드를 선택하여 구매하거나 예약할 수 있습니다. 구매한 카드는 영구적으로 할인 효과를 주며, 점수 15점 이상 도달 시 해당 라운드까지 진행합니다.</div></main><aside class="side right"><div class="section"><div class="section-head">내 보유 현황 <span class="tag">MY INVENTORY</span></div><div class="section-inner"><div class="selfscore"><div><div class="micro">현재 승점</div><b>${p.points} <small style="font-size:12px">/ 15점</small></b></div><div class="micro">보석 ${sumTokens(p)}/10개<br/>카드 ${p.bought.length}장</div></div><div class="micro" style="margin-bottom:8px">할인 보너스</div><div class="resources">${COLORS.map(c=>chip(c,p.discounts[c])).join('')}</div><div class="boardlabel">예약한 카드 (${p.reserved.length}/3)</div><div class="reserved-list">${p.reserved.map((c,i)=>cardHtml(c,'reserved',i,c.tier)).join('')}${Array.from({length:3-p.reserved.length},()=>'<div class="empty">＋</div>').join('')}</div></div></div><div class="section"><div class="section-head">게임 기록</div><div class="section-inner">${g.log.slice(0,8).map(x=>`<div class="logentry">${escape(x)}</div>`).join('')}</div></div></aside></div>`;}
function modalHtml(){if(state?.phase==='finished'){let win=state.players.filter(p=>state.game.winner?.includes(p.id));return `<div class="overlay"><div class="modal"><div class="eyebrow">GAME OVER</div><div class="winner">🏆<br/>${win.map(p=>escape(p.name)).join(', ')} 승리!</div><p style="text-align:center">${win[0]?.points||0}점 · 카드 ${win[0]?.bought.length||0}장<br/>동점일 경우 구매 카드가 더 적은 플레이어가 승리합니다.</p>${state.host===state.me?'<button class="btn primary wide" data-click="start">같은 멤버로 다시 하기</button>':'<div class="waiting">방장이 다시 시작할 수 있습니다.</div>'}<button class="btn wide" data-click="leave">게임 나가기</button></div></div>`;}
 if(!modal)return '';
 if(modal.kind==='card'){const {source,index,tier}=modal;const c=source==='reserved'?my().reserved[index]:state.game.market[tier][index];if(!c)return '';const afford=payable(c,my());return `<div class="overlay"><div class="modal"><div class="eyebrow">${tier}단계 개발 카드</div><h2>${NAME[c.color]} 상인 ${c.points?'· '+c.points+'점':''}</h2><p>이 카드를 구매하면 ${NAME[c.color]} 비용이 영구히 1개 할인됩니다.</p>${costs(c)}<div class="modalfooter"><button class="btn ghost" data-click="close">닫기</button>${source==='market'?`<button class="btn" data-click="reserve" ${my().reserved.length>=3?'disabled':''}>예약 + 🟡</button>`:''}<button class="btn primary" data-click="buy" ${!afford?'disabled':''}>${afford?'구매하기':'보석 부족'}</button></div></div></div>`;}
 if(modal.kind==='discard'){const p=my();const total=sumTokens(p),excess=total-10;const removed=ALL.reduce((a,c)=>a+(discard[c]||0),0);return `<div class="overlay"><div class="modal"><div class="eyebrow">TOKEN LIMIT</div><h2>보석 ${excess}개 반납</h2><p>보석은 최대 10개까지 보유할 수 있어요. 반환할 보석을 선택하세요.</p>${ALL.filter(c=>p.tokens[c]>0).map(c=>`<div class="row"><span>${dot(c)} ${NAME[c]} <span class="micro">보유 ${p.tokens[c]}</span></span><span class="stepper"><button data-click="dec" data-color="${c}" ${!discard[c]?'disabled':''}>−</button><b>${discard[c]||0}</b><button data-click="inc" data-color="${c}" ${(discard[c]||0)>=p.tokens[c]||removed>=excess?'disabled':''}>+</button></span></div>`).join('')}<div class="modalfooter"><button class="btn primary wide" data-click="discard" ${removed!==excess?'disabled':''}>${removed}/${excess}개 반납하고 턴 종료</button></div></div></div>`;}
 if(modal.kind==='noble'){const g=state.game;const opts=g.nobles.filter(n=>g.pendingNobles.includes(n.id));return `<div class="overlay"><div class="modal"><h2>👑 귀족을 선택하세요!</h2><p>여러 귀족의 조건을 만족했습니다. 방문할 귀족 한 명을 선택하세요.</p><div class="nobles">${opts.map(n=>`<button class="noble" data-click="claim" data-id="${n.id}" style="color:white;text-align:left"><div class="noble-top">♛ <b>+3점</b></div>${costs(n,'req')}</button>`).join('')}</div></div></div>`;}
 return '';
}
function render(){app.innerHTML=`<div class="shell">${header()}${!state?landing():state.phase==='lobby'?lobby():board()}${modalHtml()}<div class="copyright">보석의 궁전은 독립 제작된 웹게임입니다. 특정 보드게임의 공식 디지털 버전이 아닙니다. ${!connected?' · 서버 재연결 중…':''}</div></div>`;}
function action(a){selected=[];send({type:'action',action:a});}
app.addEventListener('input',e=>{if(e.target.id==='name'){name=e.target.value;localStorage.setItem('gp-name',name);}});
app.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id==='room')document.querySelector('[data-click="join"]')?.click();});
app.addEventListener('click',async e=>{const target=e.target.closest('[data-click]');if(!target||target.disabled)return;const type=target.dataset.click;
 switch(type){
 case 'music':toggleMusic();break;
 case 'create':case 'join':{
   name=document.querySelector('#name')?.value.trim()||'플레이어';localStorage.setItem('gp-name',name);
   const code=document.querySelector('#room')?.value.trim().toUpperCase()||'';if(type==='join'&&!/^[0-9A-F]{6}$/.test(code)){notify('6자리 방 코드를 입력해 주세요.');return;}
   session=null;sessionStorage.removeItem('gp-session');send({type,name,...(type==='join'?{code}:{})});break;
 }
 case 'start':modal=null;send({type:'start'});break;
 case 'leave':if(!confirm('방에서 나갈까요?'))return;send({type:'leave'});break;
 case 'copy':{const link=`${location.origin}${location.pathname}?room=${state.code}`;try{await navigator.clipboard.writeText(link);notify('초대 링크가 복사됐어요!');}catch{prompt('아래 링크를 복사해 주세요.',link);}break;}
 case 'token':{
   const c=target.dataset.color;const g=state.game;if(!canAct())return;
   const old=selected.filter(x=>x===c).length;
   if(old){selected=selected.filter(x=>x!==c);}else if(selected.length===0){selected=[c];}
   else if(selected.length===1&&selected[0]===c&&g.supply[c]>=4){selected.push(c);}
   else if(selected.length<3&&new Set(selected).size===selected.length){selected.push(c);}
   render();break;
 }
 case 'clear':selected=[];render();break;
 case 'take':action({type:'take',colors:selected});break;
 case 'card':if(canAct()){modal={kind:'card',source:target.dataset.source,index:Number(target.dataset.index),tier:Number(target.dataset.tier)};render();}break;
 case 'blind':if(canAct()&&confirm(`${target.dataset.tier}단계 덱 맨 위 카드를 비공개 예약할까요?`))action({type:'reserve',tier:Number(target.dataset.tier),blind:true});break;
 case 'close':modal=null;render();break;
 case 'reserve':{const m=modal;modal=null;action({type:'reserve',tier:m.tier,index:m.index});render();break;}
 case 'buy':{const m=modal;modal=null;action({type:'buy',source:m.source,tier:m.tier,index:m.index});render();break;}
 case 'inc':{const c=target.dataset.color;discard[c]=(discard[c]||0)+1;render();break;}
 case 'dec':{const c=target.dataset.color;discard[c]=Math.max(0,(discard[c]||0)-1);render();break;}
 case 'discard':{const tokens={...discard};discard={};modal=null;action({type:'discard',tokens});render();break;}
 case 'claim':{const id=target.dataset.id;modal=null;action({type:'noble',id});render();break;}
 }
});
render();connect();
