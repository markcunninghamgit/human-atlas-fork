#!/usr/bin/env node
/** Extract a deep-layer muscle overlay from an OpenSim FBLS model into atlas space.
Usage: node scripts/extract-opensim.mjs /path/to/FBLSmodel.osim /path/to/Geometry
The .osim is the Full-Body Lumbar Spine model (https://simtk.org/projects/fullbodylumbar);
the Geometry directory must contain lumbar1.vtp..lumbar5.vtp used by that model.
Reads public/models/atlas.json and its binary chunks, fits a rigid transform
(scale + rotation + translation) between the two models using lumbar vertebral
mesh centroids and femoral-head sphere centres, then emits
public/models/overlay-muscles.json with every trunk muscle fascicle in atlas
coordinates. Muscles the atlas already models as meshes keep covered=true.
*/
import {readFile, writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {existsSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const osimPath=process.argv[2];
const geometryDir=process.argv[3];
if(!osimPath||!existsSync(osimPath)){console.error('Pass the path to FBLSmodel.osim (and optionally the Geometry directory).');process.exit(1);}
const xml=readFileSync(osimPath,'utf8');
const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const last=p=>p.trim().split('/').pop();

const framesOf=block=>{
  const out={};
  for(const m of block.matchAll(/<PhysicalOffsetFrame name="([^"]+)">([\s\S]*?)<\/PhysicalOffsetFrame>/g)){
    const parent=last(m[2].match(/<socket_parent>([^<]+)<\/socket_parent>/)[1]);
    const t=m[2].match(/<translation>([^<]+)<\/translation>/)[1].trim().split(/\s+/).map(Number);
    out[m[1]]={parent,t};
  }
  return out;
};
const joints=[];
for(const m of xml.matchAll(/<[A-Za-z]+Joint name="([^"]+)">([\s\S]*?)<\/[A-Za-z]+Joint>/g)){
  const pf=m[2].match(/<socket_parent_frame>([^<]+)<\/socket_parent_frame>/);
  const cf=m[2].match(/<socket_child_frame>([^<]+)<\/socket_child_frame>/);
  if(!pf||!cf)continue;
  joints.push({parentFrame:last(pf[1]),childFrame:last(cf[1]),frames:framesOf(m[2])});
}
const pose={};
for(let pass=0;pass<joints.length+2;pass++){
  for(const j of joints){
    const pf=j.frames[j.parentFrame],cf=j.frames[j.childFrame];
    if(!pf||!cf)continue;
    const base=pf.parent==='ground'?pf.t:pose[pf.parent]!==undefined?add(pose[pf.parent],pf.t):undefined;
    if(base===undefined)continue;
    if(pose[cf.parent]===undefined)pose[cf.parent]=sub(base,cf.t);
  }
}

const vtpPoints=path=>{
  const text=readFileSync(path,'utf8');
  const points=text.match(/<Points>([\s\S]*?)<\/Points>/)[1];
  const da=points.match(/<DataArray[^>]*NumberOfComponents="3"[^>]*>([\s\S]*?)<\/DataArray>/);
  const raw=da[1].trim();
  if(da[0].includes('format="ascii"')){
    const vals=raw.split(/\s+/).filter(Boolean).map(Number);
    const pts=[];for(let i=0;i+2<vals.length;i+=3)pts.push([vals[i],vals[i+1],vals[i+2]]);
    return pts;
  }
  const bytes=Buffer.from(raw.replace(/\s+/g,''),'base64');
  const data=bytes[0]===0x80?bytes.subarray(5):bytes;
  const n=data.length/4|0;
  const pts=[];
  for(let i=0;i+2<n;i+=3)pts.push([data.readFloatLE(i*4),data.readFloatLE((i+1)*4),data.readFloatLE((i+2)*4)]);
  return pts;
};

const atlas=JSON.parse(await readFile(join(root,'public/models/atlas.json'),'utf8'));
const partsById=new Map(atlas.parts.map(p=>[p.id,p]));
const chunkCache={};
const chunkBuffer=chunk=>{
  if(!chunkCache[chunk])chunkCache[chunk]=readFileSync(join(root,'public/models',`body-${chunk}.bin`));
  return chunkCache[chunk];
};
const partVertices=part=>{
  const buf=chunkBuffer(part.chunk);
  const out=[];
  for(let i=0;i<part.vertexCount;i++){
    const o=part.positions+i*12;
    out.push([buf.readFloatLE(o),buf.readFloatLE(o+4),buf.readFloatLE(o+8)]);
  }
  return out;
};
const centroid=vs=>[0,1,2].map(k=>vs.reduce((n,v)=>n+v[k],0)/vs.length);
const sphereFit=vs=>{
  const mx=[0,1,2,3].map(()=>[0,0,0,0,0]);
  for(const v of vs){
    const row=[2*v[0],2*v[1],2*v[2],1];
    const b=v[0]*v[0]+v[1]*v[1]+v[2]*v[2];
    for(let i=0;i<4;i++){for(let j=0;j<4;j++)mx[i][j]+=row[i]*row[j];mx[i][4]+=row[i]*b;}
  }
  for(let i=0;i<4;i++){
    let piv=i;for(let r=i+1;r<4;r++)if(Math.abs(mx[r][i])>Math.abs(mx[piv][i]))piv=r;
    [mx[i],mx[piv]]=[mx[piv],mx[i]];
    for(let r=0;r<4;r++){
      if(r===i)continue;
      const f=mx[r][i]/mx[i][i];
      for(let c=i;c<5;c++)mx[r][c]-=f*mx[i][c];
    }
  }
  return mx.map((row,i)=>row[4]/row[i]).slice(0,3);
};

const LUMBAR_IDS={lumbar1:'FJ3157',lumbar2:'FJ3159',lumbar3:'FJ3162',lumbar4:'FJ3165',lumbar5:'FJ3168'};
const atlasLandmarks={};
for(const [name,id] of Object.entries(LUMBAR_IDS))atlasLandmarks[name]=centroid(partVertices(partsById.get(id)));
for(const [id,name] of [['FJ3259','hip_l'],['FJ3365','hip_r']]){
  const vs=partVertices(partsById.get(id));
  let center=[0.09*(id==='FJ3259'?1:-1),0.89,-0.02];
  for(let iter=0;iter<6;iter++){
    const near=vs.filter(v=>(v[0]-center[0])**2+(v[1]-center[1])**2+(v[2]-center[2])**2<0.035**2);
    if(near.length<10)break;
    center=sphereFit(near);
  }
  atlasLandmarks[name]=center;
}

const MESH_SCALE=0.93;
const osimLandmarks={};
if(geometryDir&&existsSync(geometryDir)){
  for(let i=1;i<=5;i++){
    const pts=vtpPoints(join(geometryDir,`lumbar${i}.vtp`));
    const c=centroid(pts);
    osimLandmarks[`lumbar${i}`]=add(pose[`lumbar${i}`],c.map(v=>v*MESH_SCALE));
  }
}else{
  for(let i=1;i<=5;i++)osimLandmarks[`lumbar${i}`]=pose[`lumbar${i}`];
}
osimLandmarks.hip_l=pose.femur_l;osimLandmarks.hip_r=pose.femur_r;

const pairs=[['lumbar1',4],['lumbar2',4],['lumbar3',4],['lumbar4',4],['lumbar5',4],['hip_l',1],['hip_r',1]];
const matmul=(A,B)=>A.map((row,r)=>B[0].map((_,c)=>row.reduce((n,v,k)=>n+v*B[k][c],0)));
const Rz=a=>[[Math.cos(a),-Math.sin(a),0],[Math.sin(a),Math.cos(a),0],[0,0,1]];
const Ry=a=>[[Math.cos(a),0,Math.sin(a)],[0,1,0],[-Math.sin(a),0,Math.cos(a)]];
const Rx=a=>[[1,0,0],[0,Math.cos(a),-Math.sin(a)],[0,Math.sin(a),Math.cos(a)]];
const R0=[[0,0,-1],[0,1,0],[1,0,0]];
const rotOf=(a,b,c)=>matmul(matmul(Rz(c),matmul(Ry(b),Rx(a))),R0);
const apply=(R,p)=>[R[0][0]*p[0]+R[0][1]*p[1]+R[0][2]*p[2],R[1][0]*p[0]+R[1][1]*p[1]+R[1][2]*p[2],R[2][0]*p[0]+R[2][1]*p[1]+R[2][2]*p[2]];
const fitScaleTranslation=R=>{
  const SW=pairs.reduce((n,[,w])=>n+w,0);
  const rp=pairs.map(([k])=>apply(R,osimLandmarks[k]));
  const pbar=[0,1,2].map(i=>rp.reduce((n,p,j)=>n+pairs[j][1]*p[i],0)/SW);
  const qbar=[0,1,2].map(i=>pairs.reduce((n,[k,w])=>n+w*atlasLandmarks[k][i],0)/SW);
  let num=0,den=0;
  pairs.forEach(([k,w],j)=>{
    for(let i=0;i<3;i++){
      num+=w*(rp[j][i]-pbar[i])*(atlasLandmarks[k][i]-qbar[i]);
      den+=w*(rp[j][i]-pbar[i])**2;
    }
  });
  const s=num/den;
  return {s,t:qbar.map((q,i)=>q-s*pbar[i])};
};
const cost=(a,b,c)=>{
  const R=rotOf(a,b,c);const {s,t}=fitScaleTranslation(R);
  let tot=0;
  for(const [k,w] of pairs){
    const tp=apply(R,osimLandmarks[k]).map((v,i)=>s*v+t[i]);
    tot+=w*tp.reduce((n,v,i)=>n+(v-atlasLandmarks[k][i])**2,0);
  }
  return {tot,R,s,t};
};
let best=[0,0,0],bc=cost(0,0,0);
for(let step=0.15;step>1e-6;step/=2){
  let improved=false;
  for(let i=0;i<3;i++){
    for(const sg of [1,-1]){
      const cand=[...best];cand[i]+=sg*step;
      const c2=cost(cand[0],cand[1],cand[2]);
      if(c2.tot<bc.tot){best=cand;bc=c2;improved=true;}
    }
  }
  if(!improved)step/=2;
}
const {R,s,t}=bc;
console.log(`transform: scale=${s.toFixed(5)} rotation-corrections=[${best.map(v=>v.toFixed(4)).join(', ')}] translation=[${t.map(v=>v.toFixed(4)).join(', ')}]`);
for(const [k] of pairs){
  const tp=apply(R,osimLandmarks[k]).map((v,i)=>s*v+t[i]);
  const r=Math.hypot(...tp.map((v,i)=>v-atlasLandmarks[k][i]));
  console.log(`  ${k}: residual ${(r*1000).toFixed(1)}mm`);
}

const SPECIFIC_TENSION_N_PER_CM2=30;
const GROUPS=[
  {prefix:'MF_',group:'multifidus',covered:false,belly:[.007,.012],label:'Multifidus'},
  {prefix:'QL_',group:'quadratus lumborum',covered:false,belly:[.009,.014],label:'Quadratus lumborum'},
  {prefix:'LD_',group:'latissimus dorsi',covered:false,belly:[.010,.016],label:'Latissimus dorsi'},
  {prefix:'Ps_',group:'psoas major',covered:true,belly:[.008,.014],label:'Psoas major'},
  {prefix:'EO',group:'external oblique',covered:false,belly:[.010,.016],label:'External oblique'},
  {prefix:'IO',group:'internal oblique',covered:false,belly:[.009,.014],label:'Internal oblique'},
  {prefix:'rect_abd',group:'rectus abdominis',covered:false,belly:[.009,.014],label:'Rectus abdominis'},
  {prefix:'IL_',group:'iliocostalis lumborum',covered:true,belly:[.004,.008],label:'Iliocostalis lumborum'},
  {prefix:'LTpL_',group:'longissimus lumborum',covered:false,belly:[.004,.009],label:'Longissimus lumborum'},
  {prefix:'LTpT_',group:'longissimus thoracis',covered:true,belly:[.004,.008],label:'Longissimus thoracis'},
];
const BULGE_DIR={
 'multifidus':[0,0,-1],
 'quadratus lumborum':[1,0,-.35],
 'latissimus dorsi':[.5,0,-1],
 'psoas major':[.3,0,1],
 'external oblique':[1,0,.3],
 'internal oblique':[1,0,.3],
 'rectus abdominis':[0,0,1],
 'iliocostalis lumborum':[1,0,-.6],
 'longissimus lumborum':[.4,0,-1],
 'longissimus thoracis':[.4,0,-1],
};
const toAtlas=p=>apply(R,p).map((v,i)=>s*v+t[i]);
const muscles=[];
for(const m of xml.matchAll(/<Thelen2003Muscle name="([^"]+)">([\s\S]*?)<\/Thelen2003Muscle>/g)){
  const name=m[1],block=m[2];
  const def=GROUPS.find(g=>name.startsWith(g.prefix));
  if(!def)continue;
  const side=name.endsWith('_l')?'left':name.endsWith('_r')?'right':undefined;
  const points=[];
  let ok=true;
  for(const pm of block.matchAll(/<PathPoint name="[^"]*">([\s\S]*?)<\/PathPoint>/g)){
    const body=last(pm[1].match(/<socket_parent_frame>([^<]+)<\/socket_parent_frame>/)[1]);
    const loc=pm[1].match(/<location>([^<]+)<\/location>/)[1].trim().split(/\s+/).map(Number);
    if(pose[body]===undefined){ok=false;break;}
    points.push({b:body,p:toAtlas(add(pose[body],loc.map(v=>v*MESH_SCALE)))});
  }
  if(!ok||points.length<2)continue;
  const force=Number(block.match(/<max_isometric_force>([^<]+)<\/max_isometric_force>/)[1]);
  const fiberLength=Number(block.match(/<optimal_fiber_length>([^<]+)<\/optimal_fiber_length>/)[1]);
  const tendonSlack=Number(block.match(/<tendon_slack_length>([^<]+)<\/tendon_slack_length>/)[1]);
  const tag=name.slice(def.prefix.length).replace(/_[lr]$/,'');
  muscles.push({id:name,name:`${def.label} ${tag}`.trim(),group:def.group,side,covered:def.covered,force,fiberLength,tendonSlack,points});
}
for(const m of muscles){
  m.pcsa=m.force/SPECIFIC_TENSION_N_PER_CM2;
  const [min,max]=GROUPS.find(g=>g.group===m.group).belly;
  m.radius=Math.min(max,Math.max(min,Math.sqrt(m.pcsa/Math.PI)/100));
}
const trunkBones=atlas.parts.filter(p=>p.system==='skeletal'&&p.bounds[0][1]>.55&&p.bounds[1][1]<1.65&&Math.max(Math.abs(p.bounds[0][0]),Math.abs(p.bounds[1][0]))<.45&&Math.max(Math.abs(p.bounds[0][2]),Math.abs(p.bounds[1][2]))<.45).flatMap(p=>partVertices(p));
console.log(`trunk bone atlas vertices for bulge repair: ${trunkBones.length}`);
const nearestBone=p=>{
  let best=null,score=Infinity;
  for(const v of trunkBones){
    const d=(v[0]-p[0])**2+(v[1]-p[1])**2+(v[2]-p[2])**2;
    if(d<score){score=d;best=v;}
  }
  return {vertex:best,distance:Math.sqrt(score)};
};
let authored=0;
for(const m of muscles){
  m.points.forEach(pt=>{pt.s='measured';});
  if(m.points.length!==2)continue;
  const [a,b]=m.points.map(pt=>pt.p);
  const g=BULGE_DIR[m.group];
  const gx=m.side==='left'?g[0]:m.side==='right'?-g[0]:g[0];
  const bulge=[gx,g[1],g[2]];
  const margin=m.radius+.004;
  const added=[];
  for(const t of [.25,.5,.75]){
    const p=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
    const {vertex,distance}=nearestBone(p);
    let d=[p[0]-vertex[0],p[1]-vertex[1],p[2]-vertex[2]];
    const norm=Math.hypot(...d)||1;
    d=d.map(v=>v/norm);
    if(d[0]*bulge[0]+d[1]*bulge[1]+d[2]*bulge[2]<0)d=d.map(v=>-v);
    const push=Math.min(.03,Math.max(0,margin-distance)+Math.sin(Math.PI*t)*.004);
    added.push({b:m.points[0].b,s:'authored bulge',p:p.map((v,i)=>v+d[i]*push)});
  }
  m.points=[m.points[0],...added,m.points[1]];
  authored++;
}
console.log(`authored bulge points on ${authored} two-point fascicles`);
const byGroup={};
for(const m of muscles){
  byGroup[m.group]??={rendered:0,total:0};
  byGroup[m.group].total++;
  if(!m.covered)byGroup[m.group].rendered++;
}
console.log(`fascicles: ${muscles.length} total`);
for(const [g,n] of Object.entries(byGroup))console.log(`  ${g}: ${n.rendered} rendered of ${n.total}`);

const lumbarBounds=Object.values(LUMBAR_IDS).map(id=>partsById.get(id).bounds);
const posteriorZ=Math.min(...lumbarBounds.map(b=>b[0][2]));
const anteriorZ=Math.max(...lumbarBounds.map(b=>b[1][2]));
let failures=0;
const check=(label,ok)=>{if(!ok){failures++;console.error(`  FAILED: ${label}`);}};
for(const m of muscles.filter(x=>!x.covered)){
  const pts=m.points.map(x=>x.p);
  if(m.group==='multifidus'){
    check(`${m.id} within posterior lamina band`,pts.every(p=>p[2]>posteriorZ-.035&&p[2]<anteriorZ));
    check(`${m.id} near midline`,pts.every(p=>Math.abs(p[0])<.06));
  }
  if(m.group==='quadratus lumborum')check(`${m.id} within lumbar band`,pts.every(p=>Math.abs(p[0])<.09));
  if(m.group==='psoas major')check(`${m.id} anterior to column`,pts.every(p=>p[2]>posteriorZ));
}
const qlPoints=muscles.filter(m=>m.group==='quadratus lumborum'&&!m.covered).flatMap(m=>m.points.map(x=>x.p));
check('quadratus lumborum lateral to L2-L5',qlPoints.filter(p=>Math.abs(p[0])>.03).length>qlPoints.length*.3);
if(failures){console.error(`${failures} registration checks failed`);process.exit(1);}
console.log('registration checks passed');

const out={
  version:'overlay-muscles 1.1',
  source:'OpenSim Full-Body Lumbar Spine (FBLS) model 1.0, Raabe & Chaudhari, https://simtk.org/projects/fullbodylumbar',
  transform:{scale:s,rotation:R.flat(),translation:t,frame:'atlas (BodyParts3D metres, Y-up)'},
  specificTensionNPerCm2:SPECIFIC_TENSION_N_PER_CM2,
  muscles,
};
await writeFile(join(root,'public/models/overlay-muscles.json'),JSON.stringify(out));
console.log(`wrote public/models/overlay-muscles.json (${muscles.length} fascicles, ${muscles.filter(m=>m.covered).length} behind covered flag)`);
