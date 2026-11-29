import type {HideScope} from './anatomy';
export interface OverlayPoint{b:string;p:[number,number,number];s?:string}
export interface OverlayMuscle{id:string;name:string;group:string;side:'left'|'right';covered:boolean;radius:number;force:number;pcsa:number;fiberLength:number;tendonSlack:number;points:OverlayPoint[]}
export interface OverlayData{version:string;source:string;muscles:OverlayMuscle[]}
export const OVERLAY_PREFIX='overlay:';
export const OVERLAY_COLORS:Record<string,string>={
 'multifidus':'#4c9c8f',
 'quadratus lumborum':'#c98a4b',
 'latissimus dorsi':'#8ba85c',
 'rectus abdominis':'#b06a5c',
 'external oblique':'#b5764f',
 'internal oblique':'#a86f5a',
 'longissimus lumborum':'#b59a55',
 'iliocostalis lumborum':'#b59a55',
 'longissimus thoracis':'#b59a55',
 'psoas major':'#a5656f',
};
export function overlayColor(group:string){return OVERLAY_COLORS[group]??'#a5836f';}
export function overlayName(id:string){return id.startsWith(OVERLAY_PREFIX)?id.slice(OVERLAY_PREFIX.length):id;}
export function attachments(muscle:OverlayMuscle){
 const first=muscle.points[0],last=muscle.points[muscle.points.length-1];
 return `${first.b} to ${last.b}`;
}
export function bellyProfile(t:number){
 if(t<.4){const x=t/.4;return x*x*(3-2*x);}
 const x=(t-.4)/.6;return 1-x*x*(3-2*x);
}
export function bellyRadius(t:number,rMax:number){return rMax*(.25+.75*bellyProfile(t));}
export function overlayScopeIds(overlay:OverlayData,baseId:string,scope:HideScope,eligible:string[],centers:Map<string,[number,number,number]>):string[]{
 const base=centers.get(baseId);
 if(scope==='body')return eligible;
 if(scope==='part'||!base)return [baseId];
 return eligible.filter(id=>{const c=centers.get(id);if(!c)return false;return Math.hypot(c[0]-base[0],c[1]-base[1],c[2]-base[2])<=.3;});
}
