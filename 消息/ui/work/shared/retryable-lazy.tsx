import { Component, lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
class LoadBoundary extends Component<{children:ReactNode;retry():void}, {error: boolean}> {
  state = {error:false}; static getDerivedStateFromError(){return {error:true};}
  render(){ return this.state.error ? <div role="alert" className="m-auto flex flex-col gap-2 p-4 text-sm">界面加载失败<Button variant="outline" onClick={()=>{this.setState({error:false});this.props.retry();}}>重试</Button></div> : this.props.children; }
}
export function retryableLazy<P extends object>(title:string, load:()=>Promise<{default:ComponentType<P>}>){
  return function View(props:P & {loadingFallback?:ReactNode;onLoadErrorClose?:()=>void}){
    const [View, setView] = useState(()=>lazy(load));
    return <LoadBoundary retry={()=>setView(()=>lazy(load))}><Suspense fallback={props.loadingFallback ?? <p role="status" className="m-auto p-4 text-xs">正在打开{title}…</p>}><View {...props}/></Suspense></LoadBoundary>;
  };
}
export const retryableDialog = <P extends object>(title:string, load:()=>Promise<{default:ComponentType<P>}>, _close:(props:P)=>void)=>retryableLazy(title,load);
