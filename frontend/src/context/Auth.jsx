import {createContext,useContext,useEffect,useState,useCallback} from 'react';
import {api} from '../services/api';
const Auth=createContext(null);
export function AuthProvider({children}) {
  const [session,setSession]=useState(null), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const refresh=useCallback(async()=>{const data=await api('/session');setSession(data);setError('');return data;},[]);
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[refresh]);
  const mutate=async(path,body={})=>{
    const result=await api(path,{body,csrf:session?.csrf});
    if(['/login','/register','/logout'].includes(path)) await refresh();
    setNotice(result.message||'');return result;
  };
  return <Auth.Provider value={{session,me:session?.me,refresh,mutate,error,notice,setNotice}}>{children}</Auth.Provider>;
}
export const useAuth=()=>useContext(Auth);
