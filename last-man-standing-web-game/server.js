const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.use(express.static("public"));
app.get("/health", (_, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
const rooms = new Map();
const MAX_PLAYERS = 8, NPC_COUNT = 40;
const MAP = { min: -24, max: 24 };

const rand = (a,b) => a + Math.random()*(b-a);
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const code = () => String(Math.floor(100000 + Math.random()*900000));
function makeNPC(id) {
  return {
    id, kind:"npc", x:rand(-20,20), z:rand(-20,20), yaw:rand(0,Math.PI*2),
    speed:rand(1.05,1.45), state:"walk", wait:rand(1,4), alive:true
  };
}
function makeRoom(hostId, name) {
  const room = {
    code: code(), hostId, status:"lobby", players:new Map(), npcs:[],
    beacons:[], startedAt:0, lastTick:Date.now(), winner:null
  };
  for(let i=0;i<NPC_COUNT;i++) room.npcs.push(makeNPC("npc-"+i));
  return room;
}
function publicState(room) {
  return {
    code:room.code, status:room.status, winner:room.winner,
    players:[...room.players.values()].map(p=>({
      id:p.id, name:p.name, x:p.x, z:p.z, yaw:p.yaw, alive:p.alive,
      crouch:p.crouch, slowUntil:p.slowUntil
    })),
    npcs:room.npcs.map(n=>({id:n.id,x:n.x,z:n.z,yaw:n.yaw,state:n.state})),
    beacons:room.beacons.map(b=>({id:b.id,x:b.x,z:b.z,active:b.active})),
    activeCount:[...room.players.values()].filter(p=>p.alive).length
  };
}
function emitState(room) { io.to(room.code).emit("state", publicState(room)); }
function spawnBeacon(room, index) {
  let x,z;
  do { x=rand(-19,19); z=rand(-19,19); }
  while(Math.hypot(x,z)<5);
  return {id:"beacon-"+index,x,z,active:false};
}
function startGame(room) {
  if(room.status==="playing") return;
  room.status="playing"; room.winner=null; room.startedAt=Date.now();
  room.beacons=[0,1,2,3].map(i=>spawnBeacon(room,i));
  for(const p of room.players.values()) {
    p.x=rand(-18,18); p.z=rand(-18,18); p.yaw=rand(0,Math.PI*2);
    p.alive=true; p.crouch=false; p.slowUntil=0; p.beacons=0;
  }
  room.npcs.forEach(n=>{n.x=rand(-21,21);n.z=rand(-21,21);n.yaw=rand(0,Math.PI*2);n.alive=true;n.state="walk";n.wait=rand(1,4);});
  emitState(room);
  io.to(room.code).emit("notice","게임 시작! 사람과 NPC를 구별해 보세요.");
}
function penalize(room,p,reason) {
  p.slowUntil=Date.now()+3500;
  io.to(room.code).emit("alarm",{x:p.x,z:p.z,reason});
  io.to(room.code).emit("notice",reason==="jump"?"누군가 점프했습니다!":"헛공격 경고! 누군가 정체를 드러냈습니다.");
}
function tick(room,dt) {
  if(room.status!=="playing") return;
  const now=Date.now();
  for(const n of room.npcs) {
    n.wait-=dt;
    if(n.state==="walk") {
      n.x+=Math.sin(n.yaw)*n.speed*dt;
      n.z+=Math.cos(n.yaw)*n.speed*dt;
      if(n.wait<=0 || Math.abs(n.x)>22 || Math.abs(n.z)>22) {
        n.state="pause"; n.wait=rand(.7,2.4);
      }
    } else if(n.wait<=0) {
      n.yaw=rand(0,Math.PI*2); n.state="walk"; n.wait=rand(2.5,7);
    }
    n.x=clamp(n.x,-22,22); n.z=clamp(n.z,-22,22);
  }
  for(const p of room.players.values()) {
    if(!p.alive) continue;
    p.x=clamp(p.x,-23,23); p.z=clamp(p.z,-23,23);
  }
  const alive=[...room.players.values()].filter(p=>p.alive);
  if(alive.length===1 && room.players.size>=2) {
    room.status="ended"; room.winner={type:"last",id:alive[0].id,name:alive[0].name};
    io.to(room.code).emit("notice",alive[0].name+" 생존! 최후의 1인 승리!");
  }
  emitState(room);
}
setInterval(()=>{
  const now=Date.now();
  for(const room of rooms.values()) {
    const dt=Math.min(.1,(now-room.lastTick)/1000); room.lastTick=now;
    tick(room,dt);
  }
},100);

io.on("connection", socket=>{
  socket.on("createRoom", ({name})=>{
    let room; do { room=makeRoom(socket.id,name); } while(rooms.has(room.code));
    rooms.set(room.code,room); join(socket,room,name);
  });
  socket.on("joinRoom", ({code:roomCode,name})=>{
    const room=rooms.get(String(roomCode||"").trim());
    if(!room) return socket.emit("errorMsg","방 코드를 찾을 수 없습니다.");
    if(room.status==="playing") return socket.emit("errorMsg","이미 게임이 시작된 방입니다.");
    if(room.players.size>=MAX_PLAYERS) return socket.emit("errorMsg","방이 가득 찼습니다.");
    join(socket,room,name);
  });
  socket.on("startGame",()=>{
    const room=findRoom(socket); if(!room) return;
    if(room.hostId!==socket.id) return socket.emit("errorMsg","방장만 시작할 수 있습니다.");
    if(room.players.size<2) return socket.emit("errorMsg","최소 2명이 모여야 시작할 수 있습니다.");
    startGame(room);
  });
  socket.on("move",data=>{
    const room=findRoom(socket); if(!room || room.status!=="playing") return;
    const p=room.players.get(socket.id); if(!p || !p.alive) return;
    const x=Number(data.x),z=Number(data.z),yaw=Number(data.yaw);
    if(![x,z,yaw].every(Number.isFinite)) return;
    // Server clamps accepted movement to the map. Client sends normalized, modest movement.
    p.x=clamp(x,-23,23); p.z=clamp(z,-23,23); p.yaw=yaw;
    p.crouch=!!data.crouch;
  });
  socket.on("jump",()=>{
    const room=findRoom(socket); const p=room?.players.get(socket.id);
    if(room?.status==="playing" && p?.alive) penalize(room,p,"jump");
  });
  socket.on("attack",()=>{
    const room=findRoom(socket); const p=room?.players.get(socket.id);
    if(!room || room.status!=="playing" || !p?.alive) return;
    let target=null, best=2.15;
    for(const other of room.players.values()) {
      if(other.id===p.id || !other.alive) continue;
      const d=Math.hypot(other.x-p.x,other.z-p.z);
      if(d<best) {best=d;target=other;}
    }
    if(target) {
      target.alive=false;
      io.to(room.code).emit("notice","정체가 발각된 플레이어가 제거되었습니다.");
    } else {
      penalize(room,p,"miss");
    }
    emitState(room);
  });
  socket.on("activateBeacon",({id})=>{
    const room=findRoom(socket); const p=room?.players.get(socket.id);
    if(!room || room.status!=="playing" || !p?.alive) return;
    const b=room.beacons.find(v=>v.id===id && !v.active);
    if(!b || Math.hypot(b.x-p.x,b.z-p.z)>2.6) return;
    b.active=true; p.beacons++;
    io.to(room.code).emit("beaconAlert",{x:p.x,z:p.z});
    io.to(room.code).emit("notice","빛기둥 활성화! 위치가 노출되었습니다. ("+p.beacons+"/4)");
    if(p.beacons===4) {
      room.status="ended"; room.winner={type:"beacon",id:p.id,name:p.name};
      io.to(room.code).emit("notice",p.name+" 님이 빛기둥 4개를 모두 활성화했습니다!");
    }
    emitState(room);
  });
  socket.on("disconnect",()=>{
    const room=findRoom(socket); if(!room) return;
    room.players.delete(socket.id);
    if(room.players.size===0) rooms.delete(room.code);
    else { if(room.hostId===socket.id) room.hostId=room.players.keys().next().value; emitState(room); }
  });
});
function findRoom(socket) {
  for(const room of rooms.values()) if(room.players.has(socket.id)) return room;
  return null;
}
function join(socket,room,name) {
  const clean=String(name||"Player").trim().slice(0,14)||"Player";
  socket.join(room.code);
  room.players.set(socket.id,{
    id:socket.id, name:clean, x:rand(-18,18),z:rand(-18,18),
    yaw:rand(0,Math.PI*2),alive:true,crouch:false,slowUntil:0,beacons:0
  });
  socket.emit("joined",{code:room.code,host:room.hostId===socket.id});
  emitState(room);
  io.to(room.code).emit("notice",clean+" 님이 참가했습니다.");
}
server.listen(PORT,()=>console.log("Last Man Standing listening on "+PORT));
