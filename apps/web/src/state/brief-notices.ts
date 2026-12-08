import { platform } from '../platform';

export const isBriefQuiet=(device:string)=>platform.prefs.get('briefQuiet.'+device)==='true';
export const setBriefQuiet=(device:string,value:boolean)=>platform.prefs.set('briefQuiet.'+device,String(value));

export function viewingNotice(key:string) {
  if(typeof document==='undefined' || document.visibilityState!=='visible' || !document.hasFocus()) return false;
  return [...document.querySelectorAll<HTMLElement>('[data-notice]')].some(el=>{
    if(el.dataset.notice!==key) return false;
    const rect=el.getBoundingClientRect();
    return rect.width>0 && rect.bottom>0 && rect.top<window.innerHeight;
  });
}
