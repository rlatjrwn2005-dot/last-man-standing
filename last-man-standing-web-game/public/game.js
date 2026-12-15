import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

const socket=io();
const $=id=>document.getElementById(id);
let myId=null,roomCode="",isHost=false,gameState=null,scene,camera,renderer,clock;
let local={x:0,z:0,yaw:0,crouch:false,keys:{},lastSend:0,beacons:0};
const actors=new Map(), beaconMeshes=new Map();
let noticeTimer=null, lastState=null;
const lobby=$("lobby"), game=$("game");
function showError(s){$("lobbyError").textContent=s}
$("create").onclick=()=>{showError("");socket.emit("createRoom",{name:$("nickname").value})};
$("join").onclick=()=>{showError("");socket.emit("joinRoom",{code:$("roomcode").value,name:$("nickname").value})};
$("start").onclick=()=>socket.emit("startGame");
$("copyCode").onclick=async()=>{try{await navigator.clipboard.writeText(roomCode);toast("방 코드가 복사되었습니다.");}catch{toast("방 코드: "+roomCode)}};
socket.on("connect",()=>myId=socket.id);
socket.on("errorMsg",showError);
socket.on("joined",d=>{
 roomCode=d.code;isHost=d.host;lobby.classList.add("hidden");game.classList.remove("hidden");
 $("roomLabel").textContent="ROOM "+roomCode;$("bigCode").textContent=roomCode;
 $("start").style.display=isHost?"block":"none";$("waitHint").textContent=isHost?"2명 이상 모이면 시작할 수 있습니다.":"방장이 게임을 시작할 때까지 기다리세요.";
 init3D();
});
socket.on("state",s=>{
 gameState=s; renderState(s);
 if(s.status==="playing") $("lobbyWait").classList.add("hidden");
 if(s.status==="ended"&&s.winner){
   $("endbox").classList.remove("hidden");
   $("endTitle").textContent=s.winner.id===myId?"승리!":"게임 종료";
   $("endText").textContent=s.winner.name+" 님이 승리했습니다.";
 }
});
socket.on("notice",toast);
socket.on("alarm",d=>{toast("종소리! 누군가 수상한 행동을 했습니다.");});
socket.on("beaconAlert",d=>{toast("빛기둥 활성화 위치가 노출되었습니다!");});
function toast(msg){const el=$("notice");el.textContent=msg;el.classList.add("show");clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>el.classList.remove("show"),2600)}
function init3D(){
 scene=new THREE.Scene();scene.background=new THREE.Color(0x9bb3a0);scene.fog=new THREE.Fog(0x9bb3a0,35,85);
 camera=new THREE.PerspectiveCamera(62,innerWidth/innerHeight,.1,150);
 renderer=new THREE.WebGLRenderer({canvas:$("world"),antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(innerWidth,innerHeight);
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 scene.add(new THREE.HemisphereLight(0xe9f2d9,0x52614a,2));
 const sun=new THREE.DirectionalLight(0xffedc7,2.1);sun.position.set(-15,28,12);sun.castShadow=true;scene.add(sun);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(60,60),new THREE.MeshStandardMaterial({color:0x667b58}));ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
 // plaza paths
 const pathMat=new THREE.MeshStandardMaterial({color:0xb7aa87});
 for(let i=-2;i<=2;i++){const p=new THREE.Mesh(new THREE.BoxGeometry(60,.035,2.1),pathMat);p.position.set(0,.02,i*7);scene.add(p);const q=new THREE.Mesh(new THREE.BoxGeometry(2.1,.04,60),pathMat);q.position.set(i*7,.025,0);scene.add(q);}
 // village houses around edges
 for(let i=0;i<18;i++){
  const a=i/18*Math.PI*2,r=rand(20,25),x=Math.cos(a)*r,z=Math.sin(a)*r;
  const w=rand(3.4,5),h=rand(3,4.5),d=rand(3.2,4.5);
  const body=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color:[0x9b7958,0x8b6952,0xb49a70][i%3]}));
  body.position.set(x,h/2,z);body.castShadow=true;body.receiveShadow=true;scene.add(body);
  const roof=new THREE.Mesh(new THREE.ConeGeometry(w*.78,2.2,4),new THREE.MeshStandardMaterial({color:0x59483b}));roof.position.set(x,h+1,z);roof.rotation.y=Math.PI/4;roof.castShadow=true;scene.add(roof);
  const door=new THREE.Mesh(new THREE.BoxGeometry(.8,1.7,.08),new THREE.MeshStandardMaterial({color:0x493629}));door.position.set(x,h*.35,z+d/2+.045);scene.add(door);
 }
 // trees and lamps
 for(let i=0;i<34;i++){const x=rand(-22,22),z=rand(-22,22);if(Math.abs(x)<5&&Math.abs(z)<5)continue;
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.18,.25,1.5,6),new THREE.MeshStandardMaterial({color:0x60452d}));trunk.position.set(x,.75,z);scene.add(trunk);
  const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(rand(1,1.6),1),new THREE.MeshStandardMaterial({color:0x385b3d}));crown.position.set(x,2,z);crown.castShadow=true;scene.add(crown);
 }
 clock=new THREE.Clock();window.addEventListener("resize",resize);window.addEventListener("keydown",e=>{local.keys[e.code]=true;if(e.code==="Space"){e.preventDefault();socket.emit("jump")}if(e.code==="KeyE")tryActivate()});
 window.addEventListener("keyup",e=>local.keys[e.code]=false);
 $("world").addEventListener("contextmenu",e=>e.preventDefault());
 $("world").addEventListener("mousedown",e=>{if(e.button===0)socket.emit("attack");if(e.button===2)local.crouch=true});
 window.addEventListener("mouseup",e=>{if(e.button===2)local.crouch=false});
 animate();
}
function rand(a,b){return a+Math.random()*(b-a)}
function makeActor(){
 const g=new THREE.Group();
 const cloth=new THREE.MeshStandardMaterial({color:0x394b43,roughness:1});
 const skin=new THREE.MeshStandardMaterial({color:0xc99c78});
 const body=new THREE.Mesh(new THREE.CylinderGeometry(.34,.42,1.05,8),cloth);body.position.y=1.05;body.castShadow=true;g.add(body);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.29,10,8),skin);head.position.y=1.78;head.castShadow=true;g.add(head);
 const cap=new THREE.Mesh(new THREE.SphereGeometry(.31,10,6,0,Math.PI*2,0,Math.PI/2),new THREE.MeshStandardMaterial({color:0x28372f}));cap.position.y=1.94;g.add(cap);
 for(const side of [-1,1]){const leg=new THREE.Mesh(new THREE.BoxGeometry(.19,.65,.22),cloth);leg.position.set(side*.16,.35,0);g.add(leg);const arm=new THREE.Mesh(new THREE.BoxGeometry(.16,.65,.18),cloth);arm.position.set(side*.43,1.08,0);arm.rotation.z=side*.12;g.add(arm);}
 return g;
}
function renderState(s){
 const all=[...s.players,...s.npcs];
 for(const a of all){
  let obj=actors.get(a.id);if(!obj){obj=makeActor();scene.add(obj);actors.set(a.id,obj);}
  obj.visible=a.alive!==false;obj.position.set(a.x,0,a.z);obj.rotation.y=a.yaw||0;
  if(a.id===myId){local.x=a.x;local.z=a.z;local.yaw=a.yaw||0;}
 }
 for(const [id,obj] of actors)if(!all.some(a=>a.id===id)){scene.remove(obj);actors.delete(id);}
 for(const b of s.beacons){
  let m=beaconMeshes.get(b.id);
  if(!m){const group=new THREE.Group();const core=new THREE.Mesh(new THREE.CylinderGeometry(.12,.3,2.4,8),new THREE.MeshBasicMaterial({color:0xffd928}));core.position.y=1.2;group.add(core);const glow=new THREE.PointLight(0xffd52a,3,9);glow.position.y=1.5;group.add(glow);const ring=new THREE.Mesh(new THREE.TorusGeometry(.7,.06,8,24),new THREE.MeshBasicMaterial({color:0xffe35a}));ring.rotation.x=Math.PI/2;ring.position.y=.1;group.add(ring);scene.add(group);m=group;beaconMeshes.set(b.id,m);}
  m.position.set(b.x,0,b.z);m.visible=!b.active;
 }
 const alive=s.players.filter(p=>p.alive);
 $("playersList").innerHTML=`플레이어 ${alive.length} / ${s.players.length}<br>AI NPC ${s.npcs.length}<br><br>`+s.players.map(p=>`${p.id===myId?"▶ ":""}${escapeHtml(p.name)} ${p.alive?"●":"×"}`).join("<br>");
 const me=s.players.find(p=>p.id===myId);if(me)$("beaconCount").textContent="빛기둥 "+s.beacons.filter(b=>b.active).length+" / 4";
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function tryActivate(){
 if(!gameState||gameState.status!=="playing")return;
 let best=null,dmin=2.7;for(const b of gameState.beacons){if(b.active)continue;const d=Math.hypot(b.x-local.x,b.z-local.z);if(d<dmin){dmin=d;best=b;}}
 if(best)socket.emit("activateBeacon",{id:best.id});else toast("빛기둥 가까이에서 E를 누르세요.");
}
function animate(){
 requestAnimationFrame(animate);if(!renderer)return;
 const dt=Math.min(clock.getDelta(),.05);
 if(gameState?.status==="playing"){
  const f=(local.keys.KeyW?1:0)-(local.keys.KeyS?1:0),s=(local.keys.KeyD?1:0)-(local.keys.KeyA?1:0);
  if(f||s){
   const len=Math.hypot(f,s),speed=local.crouch?1.5:3.3;
   const dx=(Math.sin(local.yaw)*f+Math.cos(local.yaw)*s)/len*speed*dt;
   const dz=(Math.cos(local.yaw)*f-Math.sin(local.yaw)*s)/len*speed*dt;
   local.x=Math.max(-23,Math.min(23,local.x+dx));local.z=Math.max(-23,Math.min(23,local.z+dz));
  }
  const me=actors.get(myId);if(me){me.position.set(local.x,0,local.z);me.rotation.y=local.yaw;}
  if(Date.now()-local.lastSend>50){socket.emit("move",{x:local.x,z:local.z,yaw:local.yaw,crouch:local.crouch});local.lastSend=Date.now();}
 }
 const target=actors.get(myId);
 if(target){const desired=new THREE.Vector3(local.x,5.5,local.z+8);camera.position.lerp(desired,.12);camera.lookAt(local.x,1,local.z);}
 renderer.render(scene,camera);
}
function resize(){if(!camera||!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
