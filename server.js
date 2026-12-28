import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from './ws-lite.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT || 3000);
const COLORS = ['white','blue','green','red','black'];
const ALL = [...COLORS, 'gold'];
const ROOMS = new Map();
const TURN_DURATION_MS = 60_000;
const DRAW_RESULT_MS = 4000;

const rand = n => crypto.randomInt(n);
const shuffle = a => { for(let i=a.length-1;i>0;i--){ const j=rand(i+1); [a[i],a[j]]=[a[j],a[i]]; } return a; };
const tokenSet = n => Object.fromEntries(ALL.map(k=>[k,k==='gold'?5:(n===2?4:n===3?5:7)]));
const zero = () => Object.fromEntries(ALL.map(k=>[k,0]));
const discounts = p => COLORS.reduce((acc,c)=>({...acc,[c]:p.bought.filter(x=>x.color===c).length}),{});

function makeDeck(tier) {
  const count = [40,30,20][tier-1];
  const deck=[];
  for(let i=0;i<count;i++) {
    const color=COLORS[(i+Math.floor(i/5))%5];
    const other=shuffle(COLORS.filter(x=>x!==color));
    let cost=Object.fromEntries(COLORS.map(c=>[c,0]));
    let points=0;
    if(tier===1){
      const mode=i%10;
      if(mode===0){cost[other[0]]=1;cost[other[1]]=1;cost[other[2]]=1;}
      else if(mode===1){cost[other[0]]=2;cost[other[1]]=1;}
      else if(mode===2){cost[other[0]]=2;cost[other[1]]=1;cost[other[2]]=1;}
      else if(mode===3){cost[other[0]]=2;cost[other[1]]=2;}
      else if(mode===4){cost[other[0]]=1;cost[other[1]]=1;cost[other[2]]=1;cost[other[3]]=1;}
      else if(mode===5){cost[other[0]]=3;cost[other[1]]=1;}
      else if(mode===6){cost[other[0]]=2;cost[other[1]]=2;cost[other[2]]=1;}
      else if(mode===7){cost[other[0]]=3;cost[other[1]]=2;points=1;}
      else if(mode===8){cost[other[0]]=4;cost[other[1]]=1;points=1;}
      else {cost[other[0]]=3;cost[other[1]]=2;cost[other[2]]=1;points=1;}
    } else if(tier===2){
      const mode=i%6;
      if(mode===0){cost[other[0]]=5;cost[other[1]]=3;points=3;}
      else if(mode===1){cost[other[0]]=5;points=2;}
      else if(mode===2){cost[other[0]]=3;cost[other[1]]=2;cost[other[2]]=2;points=1;}
      else if(mode===3){cost[other[0]]=4;cost[other[1]]=2;points=2;}
      else {cost[other[0]]=2;cost[other[1]]=3;cost[other[2]]=2;points=1;}
    } else {
      const mode=i%5;
      if(mode===0){cost[other[0]]=7;points=4;}
      else if(mode===1){cost[other[0]]=7;cost[other[1]]=3;points=5;}
      else if(mode===2){cost[other[0]]=6;cost[other[1]]=3;points=4;}
      else if(mode===3){cost[other[0]]=5;cost[other[1]]=3;cost[other[2]]=3;points=4;}
      else {cost[other[0]]=3;cost[other[1]]=3;cost[other[2]]=3;cost[other[3]]=3;points=3;}
    }
    deck.push({id:`${tier}-${i}`,tier,color,cost,points});
  }
  return shuffle(deck);
}

function makeNobles(count){
  const result=[];
  for(let i=0;i<Math.max(10,count);i++) {
    const req=Object.fromEntries(COLORS.map(c=>[c,0]));
    const chosen=shuffle([...COLORS]);
    if(i%2===0){chosen.slice(0,3).forEach(c=>req[c]=3);}
    else {chosen.slice(0,2).forEach(c=>req[c]=4);}
    result.push({id:`n-${i}`,points:3,req});
  }
  return shuffle(result).slice(0,count);
}

function roomCode(){ let code; do{code=crypto.randomBytes(3).toString('hex').toUpperCase();}while(ROOMS.has(code)); return code; }
function createRoom(name, pid){ const code=roomCode();const room={code,host:pid,players:[newPlayer(name,pid)],phase:'lobby',game:null,lastActivity:Date.now(),sockets:new Set()};ROOMS.set(code,room);return room; }
function newPlayer(name,id){return {id,name:name.slice(0,18),tokens:zero(),bought:[],reserved:[],points:0,connected:true};}
function pushLog(room,text){room.game.log.unshift(text);room.game.log=room.game.log.slice(0,18);} 
function refill(game,tier,idx){game.market[tier].splice(idx,1);if(game.decks[tier].length)game.market[tier].splice(idx,0,game.decks[tier].pop());}
function resetTurnTimer(game){ game.turnEndsAt=Date.now()+(game.turnDurationMs||TURN_DURATION_MS); }
function canBuy(p,card){const d=discounts(p);let short=0;for(const c of COLORS)short+=Math.max(0,card.cost[c]-d[c]-p.tokens[c]);return short<=p.tokens.gold;}

function beginDraw(room){
  if(room.players.length<2 || room.players.length>4)throw Error('2~4명이 모여야 시작할 수 있어요.');
  const values=shuffle([1,2,3,4,5,6,7,8,9,10]);
  room.draw={cards:values.map((value,slot)=>({slot,value})), choices:[]};
  room.game=null;
  room.pendingUndo=null;
  room.drawResultEndsAt=null;
  room.phase='drawing';
}

function chooseOrderCard(room,p,slot){
  if(room.phase!=='drawing')throw Error('지금은 순서 카드 추첨 중이 아니에요.');
  if(!Number.isInteger(slot)||slot<0||slot>=10)throw Error('잘못된 카드예요.');
  if(room.draw.choices.some(x=>x.pid===p.id))throw Error('이미 카드를 선택했어요.');
  if(room.draw.choices.some(x=>x.slot===slot))throw Error('이미 다른 플레이어가 뽑은 카드예요.');
  const c=room.draw.cards[slot];
  room.draw.choices.push({pid:p.id,slot,value:c.value});
  if(room.draw.choices.length===room.players.length)startGameAfterDraw(room);
}

function startGameAfterDraw(room){
 const n=room.players.length;
 const choiceMap=new Map(room.draw.choices.map(c=>[c.pid,c]));
 room.players=[...room.players].sort((a,b)=>choiceMap.get(b.id).value-choiceMap.get(a.id).value);
 const sortedDraws=room.players.map(p=>({id:p.id,name:p.name,value:choiceMap.get(p.id).value}));
 const decks={1:makeDeck(1),2:makeDeck(2),3:makeDeck(3)};
 const market={1:[],2:[],3:[]};
 for(let tier=1;tier<=3;tier++) for(let j=0;j<4;j++) market[tier].push(decks[tier].pop());
 room.players.forEach(p=>{p.tokens=zero();p.bought=[];p.reserved=[];p.points=0;});
 room.game={
   supply:tokenSet(n),decks,market,nobles:makeNobles(n+1).map((n,i)=>({...n,portrait:['white','blue','green','red','black'][i]})),turn:0,round:0,finalRound:null,pendingDiscard:null,pendingNobles:null,
   log:['게임이 시작됐어요. 보석의 주인이 되어보세요!'],winner:null,
   orderDraws:sortedDraws,turnDurationMs:TURN_DURATION_MS,turnEndsAt:null
 };
 room.phase='draw-result';
 room.drawResultEndsAt=Date.now()+DRAW_RESULT_MS;
 pushLog(room,`선 정하기: ${sortedDraws.map((d,i)=>`${i+1}위 ${d.name}(${d.value})`).join(' · ')}`);
 pushLog(room,`${room.players[0].name}님이 선 플레이어입니다. 잠시 후 게임을 시작합니다.`);
}

function maybeStartAfterDrawResult(room){
  if(room.phase!=='draw-result' || !room.drawResultEndsAt || Date.now()<room.drawResultEndsAt) return false;
  room.phase='playing';
  room.drawResultEndsAt=null;
  resetTurnTimer(room.game);
  pushLog(room,`${room.players[0].name}님부터 시작합니다. 각 차례 제한 시간은 1분입니다.`);
  room.lastActivity=Date.now();
  return true;
}

function purchase(room,p,card,origin,idx,goldByColor){
 const g=room.game;
 if(!canBuy(p,card))throw Error('보석이 부족해 구매할 수 없어요.');
 // 황금 보석은 플레이어가 색상별로 지정한 수량만 사용한다.
 // 검증을 모두 마친 뒤에만 실제 토큰과 카드 상태를 갱신한다.
 if(goldByColor===null || typeof goldByColor!=='object' || Array.isArray(goldByColor))
   throw Error('황금 보석 사용 수량을 선택해주세요.');
 if(Object.keys(goldByColor).some(c=>!COLORS.includes(c)))
   throw Error('선택할 수 없는 보석 색상이에요.');
 const d=discounts(p),pay={},goldCost={};
 let goldTotal=0;
 for(const c of COLORS){
   const required=Math.max(0,card.cost[c]-d[c]);
   const useGold=goldByColor[c]??0;
   if(!Number.isInteger(useGold)||useGold<0||useGold>required)
     throw Error('황금 보석 사용 수량이 올바르지 않아요.');
   const normal=required-useGold;
   if(normal>p.tokens[c])
     throw Error(`${c==='white'?'다이아':c==='blue'?'사파이어':c==='green'?'에메랄드':c==='red'?'루비':'오닉스'} 보석이 부족해요. 황금 보석을 선택하거나 다른 카드를 골라주세요.`);
   pay[c]=normal;goldCost[c]=useGold;goldTotal+=useGold;
 }
 if(goldTotal>p.tokens.gold)throw Error('선택한 황금 보석이 보유 수량보다 많아요.');
 for(const c of COLORS){p.tokens[c]-=pay[c];g.supply[c]+=pay[c];}
 p.tokens.gold-=goldTotal;g.supply.gold+=goldTotal;
 p.bought.push(card);p.points+=card.points;
 if(origin==='market')refill(g,card.tier,idx);else p.reserved.splice(idx,1);
 pushLog(room,`${p.name}님이 ${card.tier}단계 카드(${card.points}점)를 구매했어요.${goldTotal?' (황금 보석 '+goldTotal+'개 사용)':''}`);
}

function claimNoble(room,p,id){
  const g=room.game;const index=g.nobles.findIndex(n=>n.id===id);if(index<0)throw Error('해당 귀족이 없어요.');
  const n=g.nobles.splice(index,1)[0];p.points+=n.points;g.pendingNobles=null;pushLog(room,`${p.name}님에게 귀족이 방문했어요! +3점`);
}

function finishTurn(room){
 room.pendingUndo=null;
 const g=room.game;const p=room.players[g.turn];
 if(p.points>=15&&g.finalRound===null){g.finalRound=g.round;pushLog(room,`${p.name}님이 15점에 도달! 이번 라운드가 끝나면 종료됩니다.`);}
 const wasLast=g.turn===room.players.length-1;
 g.turn=(g.turn+1)%room.players.length;
 if(wasLast)g.round++;
 if(g.finalRound!==null&&g.round>g.finalRound){
   const ranked=[...room.players].sort((a,b)=>b.points-a.points||a.bought.length-b.bought.length);
   const top=ranked[0];const winning=ranked.filter(x=>x.points===top.points&&x.bought.length===top.bought.length);
   g.winner=winning.map(x=>x.id);room.phase='finished';pushLog(room,`게임 종료! ${winning.map(x=>x.name).join(', ')}님 승리!`);
   g.turnEndsAt=null;
 } else {
   resetTurnTimer(g);
 }
}

function nextTurn(room){
 const g=room.game,p=room.players[g.turn];
 const d=discounts(p);const qualified=g.nobles.filter(n=>COLORS.every(c=>d[c]>=n.req[c]));
 if(qualified.length){g.pendingNobles=qualified.map(n=>n.id);if(qualified.length===1){claimNoble(room,p,qualified[0].id);}else return;}
 finishTurn(room);
}

// Transaction snapshots stay on the room, never in the client-facing game state.
// If a token action exceeds the 10-token limit, it may be rolled back before discard.
function saveUndoState(room,p){
 const g=room.game;
 return {
   playerId:p.id,
   tokens:{...p.tokens},
   reserved:[...p.reserved],
   supply:{...g.supply},
   decks:Object.fromEntries([1,2,3].map(t=>[t,[...g.decks[t]]])),
   market:Object.fromEntries([1,2,3].map(t=>[t,[...g.market[t]]])),
   log:[...g.log]
 };
}
function cancelPendingAction(room,p){
 const g=room.game,undo=room.pendingUndo;
 if(!g.pendingDiscard||!undo||undo.playerId!==p.id)throw Error('취소할 보석 가져오기 행동이 없어요.');
 p.tokens={...undo.tokens};
 p.reserved=[...undo.reserved];
 g.supply={...undo.supply};
 g.decks=Object.fromEntries([1,2,3].map(t=>[t,[...undo.decks[t]]]));
 g.market=Object.fromEntries([1,2,3].map(t=>[t,[...undo.market[t]]]));
 g.log=[...undo.log];
 g.pendingDiscard=null;
 room.pendingUndo=null;
 pushLog(room,`${p.name}님이 보석 가져오기 행동을 취소했어요.`);
 // The turn remains active; the player may buy, reserve, or take again.
}

function autoDiscard(room,p){
  const g=room.game;
  let excess=ALL.reduce((s,c)=>s+p.tokens[c],0)-10;
  if(excess<=0){g.pendingDiscard=null;return;}
  const removed={};
  const order=['gold',...[...COLORS].sort((a,b)=>p.tokens[b]-p.tokens[a])];
  for(const c of order){
    if(excess<=0) break;
    const take=Math.min(excess,p.tokens[c]);
    if(take>0){p.tokens[c]-=take;g.supply[c]+=take;removed[c]=take;excess-=take;}
  }
  g.pendingDiscard=null;
  room.pendingUndo=null;
  pushLog(room,`${p.name}님이 시간 초과로 보석을 자동 반납했어요.`);
}

function handleTurnTimeout(room){
  const g=room.game;
  if(room.phase!=='playing' || !g?.turnEndsAt || Date.now()<g.turnEndsAt) return false;
  const p=room.players[g.turn];
  if(!p) return false;
  if(g.pendingDiscard){
    autoDiscard(room,p);
    nextTurn(room);
  } else if(g.pendingNobles){
    const choice=g.pendingNobles[0];
    pushLog(room,`${p.name}님의 시간이 초과되어 귀족이 자동 선택되었어요.`);
    claimNoble(room,p,choice);
    finishTurn(room);
  } else {
    pushLog(room,`${p.name}님의 1분 시간이 종료되어 턴이 넘어갔어요.`);
    finishTurn(room);
  }
  room.lastActivity=Date.now();
  return true;
}

function act(room,p,action){
 const g=room.game;
 if(room.phase!=='playing')throw Error('진행 중인 게임이 아니에요.');
 if(room.players[g.turn].id!==p.id)throw Error('지금은 내 차례가 아니에요.');
 if(g.pendingDiscard){
  if(action.type==='cancel') { cancelPendingAction(room,p); return; }
  if(action.type!=='discard')throw Error('보석을 반납하거나 이번 행동을 취소해주세요.');
  const tok=action.tokens||{};let sum=0;for(const c of ALL){const q=tok[c]??0;if(!Number.isInteger(q)||q<0||q>p.tokens[c])throw Error('반납할 보석 수량이 올바르지 않아요.');sum+=q;}
  const excess=ALL.reduce((s,c)=>s+p.tokens[c],0)-10;if(sum!==excess)throw Error(`보석 ${excess}개를 반납해야 해요.`);
  for(const c of ALL){p.tokens[c]-=tok[c]||0;g.supply[c]+=tok[c]||0;}g.pendingDiscard=null;room.pendingUndo=null;nextTurn(room);return;
 }
 if(g.pendingNobles){
  if(action.type!=='noble'||!g.pendingNobles.includes(action.id))throw Error('방문할 귀족을 선택해주세요.');
  claimNoble(room,p,action.id);finishTurn(room);return;
 }
 const undoBeforeAction=['take','reserve'].includes(action.type)?saveUndoState(room,p):null;
 switch(action.type){
  case 'take': {
   const choices=action.colors;
   if(!Array.isArray(choices)||!choices.length||choices.length>3||choices.some(c=>!COLORS.includes(c)))throw Error('선택할 보석이 올바르지 않아요.');
   const counts=Object.fromEntries(COLORS.map(c=>[c,choices.filter(x=>x===c).length]));
   const doubles=Object.entries(counts).filter(([,n])=>n===2);
   if(doubles.length){if(choices.length!==2||doubles.length!==1||g.supply[doubles[0][0]]<4)throw Error('같은 색 2개는 공급처에 4개 이상 있을 때만 가능해요.');}
   else if(choices.length!==new Set(choices).size)throw Error('서로 다른 색만 골라주세요.');
   else {const available=COLORS.filter(c=>g.supply[c]>0).length;if(choices.length!==Math.min(3,available))throw Error('가능하면 서로 다른 색 보석 3개를 가져와야 해요.');}
   for(const c of choices)if(counts[c]>g.supply[c])throw Error('보석이 부족해요.');
   for(const c of choices){p.tokens[c]++;g.supply[c]--;}
   pushLog(room,`${p.name}님이 보석 ${choices.length}개를 가져갔어요.`);
   break;
  }
  case 'reserve':{
   if(p.reserved.length>=3)throw Error('예약 카드는 최대 3장입니다.');
   const tier=Number(action.tier);if(![1,2,3].includes(tier))throw Error('단계가 잘못됐어요.');
   let card;
   if(action.blind){if(!g.decks[tier].length)throw Error('덱에 카드가 없어요.');card=g.decks[tier].pop();}
   else {const idx=Number(action.index);if(!Number.isInteger(idx)||idx<0||idx>=g.market[tier].length)throw Error('카드를 찾을 수 없어요.');card=g.market[tier][idx];refill(g,tier,idx);}
   p.reserved.push(card);
   if(g.supply.gold){g.supply.gold--;p.tokens.gold++;}
   pushLog(room,`${p.name}님이 ${tier}단계 카드를 예약했어요.`);break;
  }
  case 'buy':{
   const idx=Number(action.index);let card;
   if(action.source==='reserved')card=p.reserved[idx];
   else if([1,2,3].includes(Number(action.tier)))card=g.market[Number(action.tier)][idx];
   if(!card||!Number.isInteger(idx))throw Error('카드를 찾을 수 없어요.');
   purchase(room,p,card,action.source==='reserved'?'reserved':'market',idx,action.goldByColor??{});break;
  }
  default:throw Error('알 수 없는 행동이에요.');
 }
 const total=ALL.reduce((s,c)=>s+p.tokens[c],0);
 if(total>10){g.pendingDiscard=true;room.pendingUndo=undoBeforeAction;return;}
 room.pendingUndo=null;
 nextTurn(room);
}

function finishByLastPlayer(room,departedName){
 const survivor=room.players[0];
 if(!survivor)return;
 // The initial order draw has no game board yet; build a minimal finished view.
 if(!room.game){
   room.game={supply:tokenSet(2),decks:{1:[],2:[],3:[]},market:{1:[],2:[],3:[]},nobles:[],turn:0,round:0,finalRound:null,pendingDiscard:null,pendingNobles:null,log:[],winner:null,orderDraws:[],turnDurationMs:TURN_DURATION_MS,turnEndsAt:null};
 }
 room.game.winner=[survivor.id];
 room.game.endingReason='forfeit';
 room.game.turn=0;
 room.game.turnEndsAt=null;
 room.game.pendingDiscard=null;
 room.game.pendingNobles=null;
 room.drawResultEndsAt=null;
 room.pendingUndo=null;
 room.phase='finished';
 pushLog(room,`${departedName}님이 퇴장해 ${survivor.name}님이 자동 승리했습니다!`);
}
function removePlayer(room,p){
 const wasPlaying=['playing','draw-result','drawing'].includes(room.phase);
 const before=room.players.length;
 const index=room.players.findIndex(x=>x.id===p.id);
 if(index<0)return;
 const g=room.game;
 const wasTurn=g && room.phase==='playing' && g.turn===index;
 if(g && room.phase==='playing'){
   for(const c of ALL){g.supply[c]+=p.tokens[c]||0;}
 }
 room.players.splice(index,1);
 if(room.host===p.id)room.host=room.players[0]?.id;
 room.pendingUndo=null;
 if(room.phase==='drawing')room.draw.choices=room.draw.choices.filter(choice=>choice.pid!==p.id);
 if(!room.players.length){ROOMS.delete(room.code);return;}
 if(wasPlaying && before>1 && room.players.length===1){finishByLastPlayer(room,p.name);return;}
 if(g && room.phase==='playing'){
   if(index<g.turn)g.turn--;
   else if(wasTurn){
     g.turn=g.turn%room.players.length;
     g.pendingDiscard=null;
     g.pendingNobles=null;
     resetTurnTimer(g);
   }
   pushLog(room,`${p.name}님이 퇴장했습니다. 남은 ${room.players.length}명이 게임을 계속합니다.`);
 }
 if(room.phase==='drawing' && room.players.length>1 && room.draw.choices.length===room.players.length){startGameAfterDraw(room);}
}

function view(room,pid){
  const g=room.game;
  return {
    code:room.code,host:room.host,phase:room.phase,me:pid,
    draw:room.phase==='drawing'?{cards:room.draw.cards.map(c=>({slot:c.slot,taken:room.draw.choices.some(x=>x.slot===c.slot)})),choices:room.draw.choices.map(x=>({pid:x.pid,slot:x.slot,value:x.value}))}:null,
    drawResultEndsAt: room.phase==='draw-result' ? room.drawResultEndsAt : null,
    players:room.players.map(p=>({...p,reserved:p.id===pid||room.phase==='finished'?p.reserved:p.reserved.map(c=>({hidden:true,tier:c.tier})),discounts:discounts(p)})),
    game:g?{...g,decks:Object.fromEntries([1,2,3].map(n=>[n,g.decks[n].length])),pendingNobles:g.pendingNobles,log:g.log}:null
  };
}
function send(ws,data){if(ws.readyState===1)ws.send(JSON.stringify(data));}
function broadcast(room){for(const ws of room.sockets)send(ws,{type:'state',state:view(room,ws.pid)});} 

const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.ogg':'audio/ogg'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');const pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);const file=path.resolve(ROOT,'.'+pathname);
 if(!file.startsWith(ROOT+path.sep)){res.writeHead(403);res.end();return;}
 fs.readFile(file,(err,data)=>{if(err){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(data);});
});
const wss=new WebSocketServer({server});

wss.on('connection',ws=>{
 ws.on('message',data=>{let msg;try{msg=JSON.parse(data.toString());if(!msg||typeof msg!=='object')return;
 const reply=(type,message)=>send(ws,{type,message});
 if(msg.type==='create'||msg.type==='join'||msg.type==='reconnect'){
  const name=String(msg.name||'플레이어').trim().slice(0,18)||'플레이어';let pid=String(msg.pid||'');let room;
  if(msg.type==='create'){pid=crypto.randomUUID();room=createRoom(name,pid);}
  else {room=ROOMS.get(String(msg.code||'').trim().toUpperCase());if(!room)throw Error('방을 찾을 수 없어요. 서버가 재시작됐을 수 있어요.');
   let existing=room.players.find(p=>p.id===pid);
   if(existing){existing.connected=true; existing.name=name || existing.name;}
   else {if(msg.type==='reconnect')throw Error('참가 정보가 만료됐어요.');if(room.phase!=='lobby'&&room.phase!=='finished')throw Error('이미 게임이 시작된 방이에요.');if(room.players.length>=4)throw Error('방이 가득 찼어요.');pid=crypto.randomUUID();room.players.push(newPlayer(name,pid));}
  }
  if(ws.room){ws.room.sockets.delete(ws);} ws.room=room;ws.pid=pid;room.sockets.add(ws);room.lastActivity=Date.now();
  reply('session',JSON.stringify({code:room.code,pid}));broadcast(room);return;
 }
 const room=ws.room;if(!room||!ws.pid)throw Error('먼저 방에 참가해주세요.');
 room.lastActivity=Date.now();const p=room.players.find(x=>x.id===ws.pid);if(!p)throw Error('참가자가 아닙니다.');
 if(msg.type==='start'){if(room.host!==ws.pid)throw Error('방장만 시작할 수 있어요.');if(room.phase!=='lobby'&&room.phase!=='finished')throw Error('이미 진행 중입니다.');beginDraw(room);}
 else if(msg.type==='draw'){chooseOrderCard(room,p,Number(msg.slot));}
 else if(msg.type==='action'){if(maybeStartAfterDrawResult(room)) throw Error('순서 공개가 끝나고 게임이 시작되었어요.'); if(handleTurnTimeout(room))throw Error('시간이 종료되어 다음 턴으로 넘어갔어요.');act(room,p,msg.action||{});}
 else if(msg.type==='leave'){
   // Explicit leave forfeits the current match. A transient WebSocket close does not.
   for(const client of [...room.sockets]){
     if(client.pid===p.id){room.sockets.delete(client);client.room=null;send(client,{type:'left',message:''});}
   }
   removePlayer(room,p);
   broadcast(room);
   return;
  }
 else if(msg.type==='ping'){reply('pong','');return;}
 else throw Error('알 수 없는 요청이에요.');
 broadcast(room);
 }catch(e){send(ws,{type:'error',message:e.message||'처리 중 오류가 발생했어요.'});}});
 ws.on('close',()=>{const room=ws.room;if(!room)return;room.sockets.delete(ws);const p=room.players.find(x=>x.id===ws.pid);if(p)p.connected=[...room.sockets].some(s=>s.pid===ws.pid);broadcast(room);});
});

setInterval(()=>{
  const now=Date.now();
  for(const [code,r] of ROOMS){
    if(now-r.lastActivity>1000*60*60*6){for(const ws of r.sockets)ws.close();ROOMS.delete(code);continue;}
    if(r.phase==='draw-result' && maybeStartAfterDrawResult(r)) { broadcast(r); continue; }
    if(r.phase==='playing' && handleTurnTimeout(r)) broadcast(r);
  }
},1000).unref();

server.listen(PORT,'0.0.0.0',()=>console.log(`Gem Palace running on http://localhost:${PORT}`));
