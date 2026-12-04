import {useEffect,useState,useCallback} from 'react';
import {api} from '../services/api';
export function useData(path) {
  const [state,setState]=useState({path:null,data:null,error:null,loading:true});
  const [version,setVersion]=useState(0);
  const reload=useCallback(()=>setVersion(v=>v+1),[]);
  useEffect(()=>{
    const controller=new AbortController();
    setState(s=>({path,data:s.path===path?s.data:null,error:null,loading:true}));
    api(path,{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setState({path,data,error:null,loading:false});}).catch(error=>{if(!controller.signal.aborted)setState({path,data:null,error,loading:false});});
    return ()=>controller.abort();
  },[path,version]);
  return {...(state.path===path?state:{data:null,error:null,loading:true}),reload};
}
