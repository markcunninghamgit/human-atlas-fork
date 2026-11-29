import type {HideScope} from './anatomy';
export interface OverlayPoint{b:string;p:[number,number,number]}
export interface OverlayMuscle{id:string;name:string;group:string;side:'left'|'right';covered:boolean;radius:number;points:OverlayPoint[]}
export interface OverlayData{version:string;source:string;muscles:OverlayMuscle[]}
export const OVERLAY_PREFIX='overlay:';
export const OVERLAY_COLORS:Record<string,string>={
 'multifidus':'#3fb8aa',
 'quadratus lumborum':'#e09048',
 'latissimus dorsi':'#8fb55e',
 'rectus abdominis':'#5d7fd6',
 'external oblique':'#a77bcf',
 'internal oblique':'#c89ad8',
 'longissimus lumborum':'#d8c25e',
};
export function overlayColor(group:string){return OVERLAY_COLORS[group]??'#5b8fa8';}
export function overlayName(id:string){return id.startsWith(OVERLAY_PREFIX)?id.slice(OVERLAY_PREFIX.length):id;}
export function attachments(muscle:OverlayMuscle){
 const first=muscle.points[0],last=muscle.points[muscle.points.length-1];
 return `${first.b} to ${last.b}`;
}
export function overlayScopeIds(overlay:OverlayData,baseId:string,scope:HideScope,eligible:string[],centers:Map<string,[number,number,number]>):string[]{
 const base=centers.get(baseId);
 if(scope==='body')return eligible;
 if(scope==='part'||!base)return [baseId];
 return eligible.filter(id=>{const c=centers.get(id);if(!c)return false;return Math.hypot(c[0]-base[0],c[1]-base[1],c[2]-base[2])<=.3;});
}
