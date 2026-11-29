import {useEffect,useRef} from 'react';
import * as T from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {decodeModelResponse} from './model-download';
import {OVERLAY_PREFIX,bellyRadius,overlayColor,overlayScopeIds,type OverlayData} from './overlay';
import {PointerTap} from './pointer-tap';
import {SYSTEMS,scopeIds,type Atlas,type SceneState} from './anatomy';
interface Props {atlas:Atlas;overlay:OverlayData|null;state:SceneState;onSelect:(id:string)=>void;onHide:(ids:string[])=>void;onProgress:(n:number)=>void;onError:(s:string)=>void}
export default function AnatomyScene({atlas,overlay,state,onSelect,onHide,onProgress,onError}:Props){
 const host=useRef<HTMLDivElement>(null),latest=useRef(state),select=useRef(onSelect),hide=useRef(onHide),overlayRef=useRef(overlay);
 latest.current=state;select.current=onSelect;hide.current=onHide;overlayRef.current=overlay;
 useEffect(()=>{
  const el=host.current!;let disposed=false,frame=0,dirty=true,ready=false,amount=0,fitted=false;
  let lastState:SceneState|null=null;
  const abort=new AbortController();
  let renderer:T.WebGLRenderer;
  try{renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance'});}catch{onError('This browser could not start the 3D viewer. Please try a browser with WebGL enabled.');return;}
  renderer.setPixelRatio(Math.min(devicePixelRatio,innerWidth<768?1.5:2));renderer.setClearColor('#f2f3f3');renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;el.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label','Interactive human anatomy. Drag to orbit or look around, pinch or scroll to zoom or move, and tap a structure to inspect it.');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(34,1,.005,100),controls=new OrbitControls(camera,renderer.domElement);
  camera.position.set(1.4,1.05,3.6);controls.target.set(0,.85,0);controls.enableDamping=true;controls.dampingFactor=.085;controls.minDistance=.07;controls.maxDistance=40;controls.maxPolarAngle=Math.PI*.96;controls.addEventListener('change',()=>{dirty=true;});
  const eye=new T.Vector3(1.4,1.05,3.6),focus=new T.Vector3(0,.85,0),forward=new T.Vector3(),right=new T.Vector3(),ahead=new T.Vector3(),sEye=eye.clone();
  let fly=false,mouseWanted=false,yaw=0,pitch=0,sYaw=0,sPitch=0;
  const syncRig=()=>{camera.getWorldDirection(forward);yaw=Math.atan2(forward.x,forward.z);pitch=Math.asin(forward.y);sYaw=yaw;sPitch=pitch;eye.copy(camera.position);sEye.copy(eye);};
  const applyCamera=()=>{forward.set(Math.sin(sYaw)*Math.cos(sPitch),Math.sin(sPitch),Math.cos(sYaw)*Math.cos(sPitch));camera.position.copy(sEye);camera.lookAt(ahead.copy(sEye).add(forward));};
  const pmrem=new T.PMREMGenerator(renderer),room=new RoomEnvironment(),env=pmrem.fromScene(room,.04);scene.environment=env.texture;room.dispose();pmrem.dispose();
  scene.add(new T.HemisphereLight(0xffffff,0xa7acb2,1.05));
  const key=new T.DirectionalLight(0xfffaf4,2.3);key.position.set(-2,4,3);scene.add(key);
  const rim=new T.DirectionalLight(0xe9f0ff,1.8);rim.position.set(2,2,-3);scene.add(rim);
  const ground=new T.Mesh(new T.CircleGeometry(30,96),new T.MeshStandardMaterial({color:0xd5d9dc,roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-.019;scene.add(ground);
  const platform=new T.Mesh(new T.CylinderGeometry(.68,.7,.028,100),new T.MeshStandardMaterial({color:0xeeeeec,metalness:.12,roughness:.67}));platform.position.y=-.016;scene.add(platform);
  const ring=new T.Mesh(new T.RingGeometry(.63,.632,128),new T.MeshBasicMaterial({color:0x8c969f,transparent:true,opacity:.4,side:T.DoubleSide}));ring.rotation.x=-Math.PI/2;ring.position.y=.001;scene.add(ring);
  const innerRing=new T.Mesh(new T.RingGeometry(.55,.551,128),new T.MeshBasicMaterial({color:0xa4aeb8,transparent:true,opacity:.16,side:T.DoubleSide}));innerRing.rotation.x=-Math.PI/2;innerRing.position.y=.001;scene.add(innerRing);
  const width=T.MathUtils.ceilPowerOfTwo(atlas.parts.length),data=new Float32Array(width*4),partTexture=new T.DataTexture(data,width,1,T.RGBAFormat,T.FloatType);partTexture.needsUpdate=true;
  const selectedData=new Uint8Array(width*4),selectionTexture=new T.DataTexture(selectedData,width,1);selectionTexture.needsUpdate=true;
  const materials:T.Material[]=[],geometries:T.BufferGeometry[]=[],pickers:(T.Mesh|undefined)[]=[],centers=atlas.parts.map(p=>new T.Vector3().fromArray(p.bounds[0]).add(new T.Vector3().fromArray(p.bounds[1])).multiplyScalar(.5));
  const bounds=atlas.parts.map(p=>new T.Box3(new T.Vector3().fromArray(p.bounds[0]),new T.Vector3().fromArray(p.bounds[1])));
  const markerPositions=new Float32Array(atlas.parts.length*3),markerGeometry=new T.BufferGeometry();markerGeometry.setAttribute('position',new T.BufferAttribute(markerPositions,3));
  const markerMaterial=new T.PointsMaterial({color:0x64748b,size:5,sizeAttenuation:false,transparent:true,opacity:.72,depthTest:false});
  markerMaterial.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif (distance(gl_PointCoord, vec2(0.5)) > 0.5) discard;');};
  const markers=new T.Points(markerGeometry,markerMaterial);markers.frustumCulled=false;markers.renderOrder=10;markers.visible=false;scene.add(markers);
  const hover=document.createElement('div');hover.className='part-hover';hover.setAttribute('role','tooltip');hover.hidden=true;el.appendChild(hover);
  const overlayGroup=new T.Group();scene.add(overlayGroup);
  let builtOverlay:OverlayData|null=null;
  const overlayMeshes=new Map<string,T.Mesh>();
  const overlayLineMeshes=new Map<string,T.Mesh>();
  const overlayCenters=new Map<string,[number,number,number]>();
  const nearestPart=(p:[number,number,number])=>{
   let best=0,score=Infinity;
   centers.forEach((c,i)=>{const d=(c.x-p[0])**2+(c.y-p[1])**2+(c.z-p[2])**2;if(d<score){score=d;best=i;}});
   return best;
  };
  const buildBelly=(pts:[number,number,number][],rMax:number)=>{
   const curve=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(p[0],p[1],p[2])));
   const tubular=Math.max(20,Math.min(48,pts.length*14)),radial=10;
   const frames=curve.computeFrenetFrames(tubular,false);
   const positions:number[]=[],indices:number[]=[];
   for(let i=0;i<=tubular;i++){
    const t=i/tubular,point=curve.getPoint(t),r=bellyRadius(t,rMax),n=frames.normals[i],b=frames.binormals[i];
    for(let j=0;j<radial;j++){
     const a=j/radial*Math.PI*2,c=Math.cos(a),s=Math.sin(a);
     positions.push(point.x+r*(c*n.x+s*b.x),point.y+r*(c*n.y+s*b.y),point.z+r*(c*n.z+s*b.z));
    }
   }
   const first=curve.getPoint(0),last=curve.getPoint(1);
   positions.push(first.x,first.y,first.z,last.x,last.y,last.z);
   const capA=(tubular+1)*radial,capB=capA+1;
   for(let i=0;i<tubular;i++)for(let j=0;j<radial;j++){
    const a0=i*radial+j,b0=i*radial+(j+1)%radial,c0=(i+1)*radial+(j+1)%radial,d0=(i+1)*radial+j;
    indices.push(a0,d0,c0,a0,c0,b0);
   }
   for(let j=0;j<radial;j++)indices.push(capA,j,(j+1)%radial,capB,(tubular-1)*radial+(j+1)%radial,(tubular-1)*radial+j);
   const geometry=new T.BufferGeometry();
   geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
   geometry.setIndex(indices);geometry.computeVertexNormals();
   return geometry;
  };
  const rebuildOverlay=(data:OverlayData|null)=>{
   overlayGroup.children.slice().forEach(m=>{const mesh=m as T.Mesh;overlayGroup.remove(mesh);mesh.geometry.dispose();(mesh.material as T.Material).dispose();});
   overlayMeshes.clear();overlayLineMeshes.clear();overlayCenters.clear();
   if(!data)return;
   for(const m of data.muscles){
    if(m.covered)continue;
    const color=overlayColor(m.group);
    const geometry=buildBelly(m.points.map(pt=>pt.p),m.radius);
    const material=new T.MeshStandardMaterial({color,roughness:.55,metalness:.08,side:T.DoubleSide});
    const mesh=new T.Mesh(geometry,material);mesh.frustumCulled=false;mesh.matrixAutoUpdate=false;
    const lineGeometry=new T.TubeGeometry(new T.CatmullRomCurve3(m.points.map(pt=>new T.Vector3(pt.p[0],pt.p[1],pt.p[2]))),Math.max(20,Math.min(64,m.points.length*16)),.0006,6,false);
    const lineColor=new T.Color(color).lerp(new T.Color('#ffffff'),.45);
    const lineMesh=new T.Mesh(lineGeometry,new T.MeshBasicMaterial({color:lineColor}));lineMesh.frustumCulled=false;lineMesh.matrixAutoUpdate=false;lineMesh.visible=false;
    const a=m.points[0].p,b=m.points[m.points.length-1].p;
    const anchor={a0:new T.Vector3(a[0],a[1],a[2]),b0:new T.Vector3(b[0],b[1],b[2]),len0:Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]),ia:nearestPart(a),ib:nearestPart(b)};
    mesh.userData={overlayId:m.id,name:m.name,group:m.group,first:a,anchor};lineMesh.userData={anchor};
    overlayGroup.add(mesh);overlayGroup.add(lineMesh);
    overlayMeshes.set(m.id,mesh);overlayLineMeshes.set(m.id,lineMesh);
    overlayCenters.set(OVERLAY_PREFIX+m.id,[a[0],a[1],a[2]]);
   }
  };
  const frameBasis=(u:T.Vector3)=>{
   const y=Math.abs(u.y)>.9?new T.Vector3(1,0,0):new T.Vector3(0,1,0);
   const z=new T.Vector3().crossVectors(u,y).normalize();
   const yy=new T.Vector3().crossVectors(z,u).normalize();
   return new T.Matrix4().makeBasis(u.clone(),yy,z);
  };
  const overlayMatrix=(anchor:{a0:T.Vector3;b0:T.Vector3;len0:number},a2:T.Vector3,b2:T.Vector3,rho:number)=>{
   const chord=new T.Vector3().subVectors(b2,a2);
   const len1=chord.length();
   if(anchor.len0<1e-6||len1<1e-6)return new T.Matrix4().makeTranslation(a2.x-anchor.a0.x,a2.y-anchor.a0.y,a2.z-anchor.a0.z);
   const u0=new T.Vector3().subVectors(anchor.b0,anchor.a0).normalize(),u1=chord.normalize();
   const F0=frameBasis(u0),F1=frameBasis(u1);
   const stretch=new T.Matrix4().makeScale(Math.min(4,Math.max(.1,len1/anchor.len0)),rho,rho);
   const shape=F1.clone().multiply(stretch).multiply(F0.transpose());
   return new T.Matrix4().makeTranslation(a2.x,a2.y,a2.z).multiply(shape).multiply(new T.Matrix4().makeTranslation(-anchor.a0.x,-anchor.a0.y,-anchor.a0.z));
  };
  const updateOverlayTransforms=(amount:number)=>{
   overlayMeshes.forEach((mesh,id)=>{
    const anchor=mesh.userData.anchor as {a0:T.Vector3;b0:T.Vector3;len0:number;ia:number;ib:number};
    const a2=anchor.a0.clone().add(new T.Vector3(data[anchor.ia*4],data[anchor.ia*4+1],data[anchor.ia*4+2]));
    const b2=anchor.b0.clone().add(new T.Vector3(data[anchor.ib*4],data[anchor.ib*4+1],data[anchor.ib*4+2]));
    const mid=a2.clone().add(b2).multiplyScalar(.5);
    const rho=Math.min(2.6,Math.max(1,camera.position.distanceTo(mid)/2.2))*(1+1.6*amount);
    const m4=overlayMatrix(anchor,a2,b2,rho);
    mesh.matrix.copy(m4);mesh.matrixWorldNeedsUpdate=true;
    const line=overlayLineMeshes.get(id);if(line){line.matrix.copy(m4);line.matrixWorldNeedsUpdate=true;}
   });
  };
  const updateOverlayState=(s:SceneState)=>{
   const selected=new Set(s.selected),hidden=new Set(s.hidden),visible=new Set(s.visible);
   overlayMeshes.forEach((mesh,id)=>{
    const sel=selected.has(OVERLAY_PREFIX+id);
    const shown=!hidden.has(OVERLAY_PREFIX+id)&&(s.isolate?sel:visible.has('overlay')||sel);
    mesh.visible=shown;
    const material=mesh.material as T.MeshStandardMaterial;
    material.emissive.set(overlayColor(mesh.userData.group as string));
    material.emissiveIntensity=sel?.55:0;
    const lines=s.overlayLines&&shown;
    material.transparent=lines;material.opacity=lines?.32:1;material.depthWrite=!lines;material.needsUpdate=true;
    const line=overlayLineMeshes.get(id);if(line)line.visible=lines;
   });
  };
  type Target={index:number;x:number;y:number;left:number;right:number;top:number;bottom:number};let targets:Target[]=[];
  const projected=new T.Vector3();
  const findTarget=(x:number,y:number,radius:number)=>{
   let best=-1,score=Infinity;
   for(const t of targets){const dx=Math.max(t.left-x,0,x-t.right),dy=Math.max(t.top-y,0,y-t.bottom),distance=Math.hypot(dx,dy);if(distance>radius)continue;const candidate=distance+Math.hypot(t.x-x,t.y-y)*.025;if(candidate<score){score=candidate;best=t.index;}}
   return best;
  };
  const materialFor=(system:string)=>{
   const m=new T.MeshStandardMaterial({color:SYSTEMS.find(s=>s.id===system)?.color??'#aebbb8',metalness:.08,roughness:.53,side:T.DoubleSide,transparent:system==='integumentary',opacity:system==='integumentary'?.1:1,depthWrite:system!=='integumentary'});
   m.onBeforeCompile=shader=>{
    shader.uniforms.partState={value:partTexture};shader.uniforms.selectionState={value:selectionTexture};shader.uniforms.stateWidth={value:width};
    shader.vertexShader='attribute float partIndex; uniform sampler2D partState; uniform sampler2D selectionState; uniform float stateWidth; varying float partVisible; varying float partSelected;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvec2 stateUv = vec2((partIndex + 0.5) / stateWidth, 0.5); vec4 state = texture2D(partState, stateUv); transformed += state.xyz; partVisible = state.w; partSelected = texture2D(selectionState, stateUv).r;');
    shader.fragmentShader='varying float partVisible; varying float partSelected;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif (partVisible < 0.5) discard;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.85, 0.78), partSelected * 0.75);');
   };materials.push(m);return m;
  };
  const mats=new Map(SYSTEMS.map(s=>[s.id,materialFor(s.id)]));
  const asset=(p:string)=>`${import.meta.env.BASE_URL}${p.replace(/^\//,'')}`;
  let loaded=0;
  const loadChunk=async(ci:number)=>{
   const chunk=atlas.chunks[ci],compressed=!!chunk.gzip&&typeof DecompressionStream!=='undefined';const response=await fetch(asset(compressed?chunk.gzip!:chunk.url),{signal:abort.signal});const buffer=await decodeModelResponse(response,chunk.bytes,compressed);if(disposed)return;
   const groups=new Map<string,T.BufferGeometry[]>();
   atlas.parts.forEach((p,i)=>{
    if(p.chunk!==ci)return;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(new Float32Array(buffer,p.positions,p.vertexCount*3),3));
    // GPU normalized signed-short normals keep the complete atlas compact in memory.
    g.setAttribute('normal',new T.BufferAttribute(new Int16Array(buffer,p.normals,p.vertexCount*3),3,true));g.setIndex(new T.BufferAttribute(new Uint32Array(buffer,p.indices,p.indexCount),1));
    g.boundingBox=bounds[i].clone();g.computeBoundingSphere();const pick=new T.Mesh(g);pick.matrixAutoUpdate=false;pickers[i]=pick;geometries.push(g);
    g.setAttribute('partIndex',new T.BufferAttribute(new Float32Array(p.vertexCount).fill(i),1));
    const list=groups.get(p.system)??[];list.push(g);groups.set(p.system,list);
   });
   groups.forEach((gs,system)=>{const geometry=mergeGeometries(gs,false);if(!geometry)throw new Error('Could not assemble anatomy geometry.');geometries.push(geometry);const mesh=new T.Mesh(geometry,mats.get(system as never));mesh.frustumCulled=false;scene.add(mesh);});
   lastState=null;loaded++;onProgress(Math.round(loaded/atlas.chunks.length*100));dirty=true;
  };
  (async()=>{try{let cursor=0;await Promise.all(Array.from({length:3},async()=>{while(cursor<atlas.chunks.length){const i=cursor++;await loadChunk(i);}}));if(!disposed){ready=true;dirty=true;}}catch(e){if(!disposed)onError(e instanceof Error?e.message:'Could not load the anatomy.');}})();
  const fit=(view:string)=>{
   const direction=view==='front'?new T.Vector3(0,.02,1):view==='back'?new T.Vector3(0,.02,-1):view==='side'?new T.Vector3(1,.02,0):new T.Vector3(.35,.06,1).normalize();
   controls.target.copy(focus);camera.position.copy(focus).addScaledVector(direction,el.clientWidth<768?4.5:4);controls.update();syncRig();dirty=true;
  };
  const resize=()=>{renderer.setPixelRatio(Math.min(devicePixelRatio,el.clientWidth<768||el.clientHeight<600?1.5:2));camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();renderer.setSize(el.clientWidth,el.clientHeight);dirty=true;};const observer=new ResizeObserver(resize);observer.observe(el);
  const raycaster=new T.Raycaster(),pointer=new T.Vector2(),tap=new PointerTap(),worldBox=new T.Box3(),hitPoint=new T.Vector3();
  let pickDistance=Infinity;
  const pickAt=(clientX:number,clientY:number,touchRadius:number)=>{
   const rect=renderer.domElement.getBoundingClientRect();pointer.set((clientX-rect.left)/rect.width*2-1,-(clientY-rect.top)/rect.height*2+1);raycaster.setFromCamera(pointer,camera);
   let nearest=Infinity,found=-1;const hasSolid=atlas.parts.some((p,i)=>p.system!=='integumentary'&&data[i*4+3]>.5);
   pickers.forEach((mesh,i)=>{if(!mesh||data[i*4+3]<.5||(hasSolid&&atlas.parts[i].system==='integumentary'))return;worldBox.copy(bounds[i]).translate(mesh.position);if(!raycaster.ray.intersectBox(worldBox,hitPoint))return;const hits=raycaster.intersectObject(mesh,false);if(hits[0]&&hits[0].distance<nearest){nearest=hits[0].distance;found=i;}});
   if(found<0&&amount>.45)found=findTarget(clientX-rect.left,clientY-rect.top,touchRadius);
   pickDistance=found>=0?nearest:Infinity;
   return found;
  };
  const pickOverlay=(clientX:number,clientY:number)=>{
   if(!overlayMeshes.size)return null;
   const rect=renderer.domElement.getBoundingClientRect();pointer.set((clientX-rect.left)/rect.width*2-1,-(clientY-rect.top)/rect.height*2+1);raycaster.setFromCamera(pointer,camera);
   const hits=raycaster.intersectObjects([...overlayMeshes.values()].filter(m=>m.visible),false);
   return hits[0]?{id:OVERLAY_PREFIX+(hits[0].object.userData.overlayId as string),dist:hits[0].distance,name:hits[0].object.userData.name as string}:null;
  };
  const pickAny=(clientX:number,clientY:number,touchRadius:number)=>{
   const index=pickAt(clientX,clientY,touchRadius);
   const overlayHit=index<0?pickOverlay(clientX,clientY):null;
   if(index>=0&&(!overlayHit||pickDistance<overlayHit.dist))return {part:index};
   return overlayHit?{overlayId:overlayHit.id}:null;
  };
  let pressTimer:ReturnType<typeof setTimeout>|undefined,pressX=0,pressY=0,pressThreshold=5,pressFired=false;
  const clearPress=()=>{if(pressTimer){clearTimeout(pressTimer);pressTimer=undefined;}};
  const pointers=new Map<number,{x:number;y:number}>();
  const cutLine=document.createElement('div');cutLine.className='cut-line';cutLine.hidden=true;el.appendChild(cutLine);
  let cutting=false,cutStartX=0,cutStartY=0;
  const locked=()=>document.pointerLockElement===renderer.domElement;
  const hideAtScope=(baseId:string)=>{
   const s=latest.current;
   if(baseId.startsWith(OVERLAY_PREFIX)){
    const overlayEligible=[...overlayMeshes.values()].filter(m=>m.visible).map(m=>OVERLAY_PREFIX+(m.userData.overlayId as string));
    hide.current(builtOverlay?overlayScopeIds(builtOverlay,baseId,s.scope,overlayEligible,overlayCenters):[baseId]);
    return;
   }
   const eligible=atlas.parts.filter((_,i)=>data[i*4+3]>.5).map(p=>p.id);
   let ids=scopeIds(atlas,baseId,s.scope,eligible);
   if(s.scope!=='part'&&overlayMeshes.size){
    const c=centers[atlas.parts.findIndex(p=>p.id===baseId)];
    const overlayEligible=[...overlayMeshes.values()].filter(m=>m.visible).map(m=>OVERLAY_PREFIX+(m.userData.overlayId as string));
    ids=[...ids,...overlayEligible.filter(oid=>{if(s.scope==='body')return true;const oc=overlayCenters.get(oid)!;return Math.hypot(oc[0]-c.x,oc[1]-c.y,oc[2]-c.z)<=.3;})];
   }
   hide.current(ids);
  };
  const updateCutLine=(x1:number,y1:number,x2:number,y2:number)=>{const dx=x2-x1,dy=y2-y1;cutLine.style.left=`${x1}px`;cutLine.style.top=`${y1}px`;cutLine.style.width=`${Math.hypot(dx,dy)}px`;cutLine.style.transform=`rotate(${Math.atan2(dy,dx)}rad)`;};
  const finishCut=(x2:number,y2:number)=>{
   const rect=el.getBoundingClientRect(),sx=cutStartX-rect.left,sy=cutStartY-rect.top,ex=x2-rect.left,ey=y2-rect.top,dx=ex-sx,dy=ey-sy;
   if(Math.hypot(dx,dy)<6)return;
   const ids:string[]=[];
   atlas.parts.forEach((p,i)=>{if(data[i*4+3]<.5)return;projected.copy(centers[i]).add(new T.Vector3(data[i*4],data[i*4+1],data[i*4+2])).project(camera);if(projected.z<-1||projected.z>1)return;const px=(projected.x+1)*el.clientWidth/2,py=(1-projected.y)*el.clientHeight/2;if(dx*(py-sy)-dy*(px-sx)>0)ids.push(p.id);});
   overlayMeshes.forEach((mesh,id)=>{if(!mesh.visible)return;const f=mesh.userData.first as number[];projected.set(f[0],f[1],f[2]).applyMatrix4(mesh.matrix).project(camera);if(projected.z<-1||projected.z>1)return;const px=(projected.x+1)*el.clientWidth/2,py=(1-projected.y)*el.clientHeight/2;if(dx*(py-sy)-dy*(px-sx)>0)ids.push(OVERLAY_PREFIX+id);});
   if(ids.length)hide.current(ids);
  };
  const onLockChange=()=>{dirty=true;};
  const keys=new Set<string>();
  const isTyping=(e:KeyboardEvent)=>e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement;
  const keydown=(e:KeyboardEvent)=>{if(isTyping(e))return;if(fly&&['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE'].includes(e.code)){keys.add(e.code);dirty=true;}
   if(e.key==='Delete'||e.key==='Backspace'){const s=latest.current;if(s.selected.length){e.preventDefault();hideAtScope(s.selected[0]);}}};
  const keyup=(e:KeyboardEvent)=>{keys.delete(e.code);};
  window.addEventListener('keydown',keydown);window.addEventListener('keyup',keyup);
  document.addEventListener('pointerlockchange',onLockChange);
  const down=(e:PointerEvent)=>{
   if(locked())return;
   hover.hidden=true;pressFired=false;pressThreshold=e.pointerType==='touch'?12:5;pressX=e.clientX;pressY=e.clientY;cutStartX=e.clientX;cutStartY=e.clientY;
   pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});tap.down(e.pointerId,e.clientX,e.clientY,pressThreshold);clearPress();if(ready)pressTimer=setTimeout(()=>{pressTimer=undefined;const hit=pickAny(pressX,pressY,pressThreshold+12);if(hit){pressFired=true;hover.hidden=true;hideAtScope(hit.part!==undefined?atlas.parts[hit.part].id:hit.overlayId!);}},550);};
  const move=(e:PointerEvent)=>{
   if(locked()){yaw-=e.movementX*.0022;pitch=T.MathUtils.clamp(pitch-e.movementY*.0022,-1.45,1.45);dirty=true;return;}
   const cutNow=latest.current.cut;
   const p=(fly&&!cutNow)?pointers.get(e.pointerId):undefined;
   if(p){const ox=p.x,oy=p.y;p.x=e.clientX;p.y=e.clientY;
    if(pointers.size===1){yaw-=(p.x-ox)*.0032;pitch=T.MathUtils.clamp(pitch-(p.y-oy)*.0032,-1.45,1.45);dirty=true;}
    else if(pointers.size===2){const o=[...pointers.entries()].find(([id])=>id!==e.pointerId)![1];
     const prevD=Math.hypot(ox-o.x,oy-o.y),d=Math.hypot(p.x-o.x,p.y-o.y),prevMidX=(ox+o.x)/2,prevMidY=(oy+o.y)/2,midX=(p.x+o.x)/2,midY=(p.y+o.y)/2;
     forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));right.crossVectors(forward,camera.up).normalize();
     const speed=Math.max(.08,eye.distanceTo(focus))*.004;
     eye.addScaledVector(forward,(d-prevD)*speed*2);eye.addScaledVector(right,-(midX-prevMidX)*speed*2);eye.y+=(prevMidY-midY)*speed*2;dirty=true;}
   }
   if(cutNow&&pointers.has(e.pointerId)){
    if(pointers.size>1){cutting=false;cutLine.hidden=true;}
    else{
     if(!cutting&&Math.hypot(e.clientX-cutStartX,e.clientY-cutStartY)>4){cutting=true;cutLine.hidden=false;}
     if(cutting){clearPress();const rect=el.getBoundingClientRect();updateCutLine(cutStartX-rect.left,cutStartY-rect.top,e.clientX-rect.left,e.clientY-rect.top);}
    }
   }
   tap.move(e.pointerId,e.clientX,e.clientY);if(pressTimer&&Math.hypot(e.clientX-pressX,e.clientY-pressY)>pressThreshold)clearPress();if(e.buttons||amount<.5||e.pointerType==='touch'){hover.hidden=true;return;}const rect=el.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,index=findTarget(x,y,12);let name=index>=0?atlas.parts[index].name:null;if(index<0){const overlayHit=pickOverlay(e.clientX,e.clientY);name=overlayHit?overlayHit.name:null;}
   hover.hidden=name===null;renderer.domElement.style.cursor=name===null?'grab':'pointer';if(name){hover.textContent=name;hover.style.left=`${Math.max(8,Math.min(x+14,el.clientWidth-260))}px`;hover.style.top=`${Math.max(8,Math.min(y+18,el.clientHeight-55))}px`;}};
  const wheel=(e:WheelEvent)=>{if(!fly)return;e.preventDefault();forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));eye.addScaledVector(forward,-e.deltaY*T.MathUtils.clamp(eye.distanceTo(focus)*.002,.0008,.008));dirty=true;};
  const cancel=(e:PointerEvent)=>{clearPress();pointers.delete(e.pointerId);cutting=false;cutLine.hidden=true;tap.cancel(e.pointerId);};
  const up=(e:PointerEvent)=>{
   clearPress();pointers.delete(e.pointerId);
   if(cutting){finishCut(e.clientX,e.clientY);cutting=false;cutLine.hidden=true;}
   if(locked())return;
   const validTap=tap.up(e.pointerId,e.clientX,e.clientY);if(!validTap||!ready)return;if(pressFired){pressFired=false;return;}
   const hit=pickAny(e.clientX,e.clientY,e.pointerType==='touch'?24:16);
   if(hit){hover.hidden=true;select.current(hit.part!==undefined?atlas.parts[hit.part].id:hit.overlayId!);}
   if(fly&&latest.current.mouse){try{const r=renderer.domElement.requestPointerLock();if(r&&typeof r.catch==='function')r.catch(()=>{});}catch{}}
  };
  renderer.domElement.addEventListener('pointerdown',down);renderer.domElement.addEventListener('pointermove',move);renderer.domElement.addEventListener('pointerup',up);renderer.domElement.addEventListener('pointercancel',cancel);renderer.domElement.addEventListener('wheel',wheel,{passive:false});
  const clock=new T.Clock();
  const animate=()=>{
   if(disposed)return;frame=requestAnimationFrame(animate);const dt=Math.min(clock.getDelta(),.05),s=latest.current;
   const changed=lastState?.visible!==s.visible||lastState?.selected!==s.selected||lastState?.hidden!==s.hidden||lastState?.isolate!==s.isolate;
   const moving=Math.abs(amount-s.explode)>.0001;
   if(moving){amount=T.MathUtils.damp(amount,s.explode,8,dt);dirty=true;}
   if(overlayRef.current!==builtOverlay){builtOverlay=overlayRef.current;rebuildOverlay(builtOverlay);updateOverlayState(s);dirty=true;}
   if(changed||moving){
    const visible=new Set(s.visible),selection=new Set(s.selected),hidden=new Set(s.hidden);
    updateOverlayState(s);
    atlas.parts.forEach((p,i)=>{
     const c=centers[i],selected=selection.has(p.id),t=amount,r=Math.hypot(c.x,c.z);
     let dx=c.x*t*2.4,dy=(c.y-.85)*t*.22,dz=c.z*t*2.4;
     if(r<1e-4){const group=SYSTEMS.findIndex(sys=>sys.id===p.system),angle=group/SYSTEMS.length*Math.PI*2;dx=Math.sin(angle)*t*.08;dz=Math.cos(angle)*t*.08;}
     data.set([dx,dy,dz,(s.isolate?selected:!hidden.has(p.id)&&(visible.has(p.system)||selected))?1:0],i*4);selectedData[i*4]=selected?255:0;
     markerPositions.set(data[i*4+3]>.5?[c.x+dx,c.y+dy,c.z+dz]:[10000,10000,10000],i*3);const mesh=pickers[i];if(mesh){mesh.position.set(dx,dy,dz);mesh.updateMatrix();mesh.updateMatrixWorld(true);}
    });partTexture.needsUpdate=true;selectionTexture.needsUpdate=true;markerGeometry.attributes.position.needsUpdate=true;lastState=s;dirty=true;
   }
   updateOverlayTransforms(amount);
   if(!fitted&&ready){fit(s.view);fitted=true;}
   if(s.look!==fly){fly=s.look;
    if(fly){controls.enabled=false;syncRig();}
    else{if(locked())document.exitPointerLock();camera.getWorldDirection(forward);controls.target.copy(camera.position).addScaledVector(forward,2);controls.enabled=true;controls.update();}
    dirty=true;}
   if(s.mouse!==mouseWanted){mouseWanted=s.mouse;if(!mouseWanted&&locked())document.exitPointerLock();dirty=true;}
   if(fly){
    if(keys.size){forward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));right.crossVectors(forward,camera.up).normalize();const speed=T.MathUtils.clamp(eye.distanceTo(focus)*.45,.06,1.2)*dt;
     if(keys.has('KeyW'))eye.addScaledVector(forward,speed);if(keys.has('KeyS'))eye.addScaledVector(forward,-speed);
     if(keys.has('KeyD'))eye.addScaledVector(right,speed);if(keys.has('KeyA'))eye.addScaledVector(right,-speed);
     if(keys.has('KeyE'))eye.y+=speed;if(keys.has('KeyQ'))eye.y-=speed;dirty=true;}
    if(s.rotate&&!s.isolate&&amount<.4){yaw+=dt*.4;dirty=true;}
    sYaw=T.MathUtils.damp(sYaw,yaw,14,dt);sPitch=T.MathUtils.damp(sPitch,pitch,14,dt);sEye.lerp(eye,1-Math.exp(-14*dt));
    if(Math.abs(sYaw-yaw)+Math.abs(sPitch-pitch)>.0005||sEye.distanceTo(eye)>.0005)dirty=true;
    applyCamera();
   }else{
    controls.enableRotate=amount<.8&&!s.cut;controls.enablePan=!s.cut;controls.mouseButtons.LEFT=amount<.8?T.MOUSE.ROTATE:T.MOUSE.PAN;controls.touches.ONE=amount<.8?T.TOUCH.ROTATE:T.TOUCH.PAN;controls.autoRotate=s.rotate&&!s.isolate&&amount<.4;controls.autoRotateSpeed=.65;controls.update();if(controls.autoRotate)dirty=true;
   }
   ground.visible=platform.visible=ring.visible=innerRing.visible=amount<.5&&!s.isolate;markers.visible=amount>.75;
   if(dirty){renderer.render(scene,camera);targets=[];if(amount>.45){const hasSolid=atlas.parts.some((p,i)=>p.system!=='integumentary'&&data[i*4+3]>.5);atlas.parts.forEach((p,i)=>{if(data[i*4+3]<.5||(hasSolid&&p.system==='integumentary'))return;let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;for(let corner=0;corner<8;corner++){projected.set(p.bounds[(corner&1)?1:0][0]+data[i*4],p.bounds[(corner&2)?1:0][1]+data[i*4+1],p.bounds[(corner&4)?1:0][2]+data[i*4+2]).project(camera);const x=(projected.x+1)*el.clientWidth/2,y=(1-projected.y)*el.clientHeight/2;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}projected.copy(centers[i]).add(new T.Vector3(data[i*4],data[i*4+1],data[i*4+2])).project(camera);if(projected.z< -1||projected.z>1)return;targets.push({index:i,x:(projected.x+1)*el.clientWidth/2,y:(1-projected.y)*el.clientHeight/2,left,right,top,bottom});});}dirty=false;}

  };animate();
  const contextLost=(e:Event)=>{e.preventDefault();onError('The 3D session was paused by your device. Reload to continue.');};renderer.domElement.addEventListener('webglcontextlost',contextLost);
  return()=>{disposed=true;abort.abort();cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('keydown',keydown);window.removeEventListener('keyup',keyup);controls.dispose();geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());scene.traverse(o=>{if(o instanceof T.Mesh&&!geometries.includes(o.geometry)){o.geometry.dispose();const ms=Array.isArray(o.material)?o.material:[o.material];ms.forEach(m=>m.dispose());}});env.dispose();partTexture.dispose();selectionTexture.dispose();markerGeometry.dispose();markerMaterial.dispose();hover.remove();cutLine.remove();document.removeEventListener('pointerlockchange',onLockChange);renderer.dispose();renderer.domElement.remove();};
 },[atlas]);
 return <div className="scene" ref={host}/>;
}
