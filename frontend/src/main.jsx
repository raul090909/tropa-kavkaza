import React,{useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,Navigate,useLocation} from 'react-router-dom';
import {AuthProvider,useAuth} from './context/Auth';
import {Layout,ErrorPanel} from './components/Common';
import Catalog from './pages/Catalog';
import Tour from './pages/Tour';
import AuthPage from './pages/AuthPage';
import Requests from './pages/Requests';
import {Operator,Editor} from './pages/Operator';
import Report from './pages/Report';
import Admin from './pages/Admin';
import './styles/style.css';
function Protected({role,children}){const {me,session}=useAuth();if(!session)return null;if(!me)return <Navigate to="/login" replace/>;if(me.role_code!==role)return <ErrorPanel error={{status:403,message:'Для этой страницы требуется другая роль.'}}/>;return children;}
function App(){const {session,error,refresh}=useAuth();const location=useLocation();useEffect(()=>{if(location.hash){requestAnimationFrame(()=>document.getElementById(location.hash.slice(1))?.scrollIntoView());}else window.scrollTo(0,0);},[location.pathname,location.hash]);if(error&&!session)return <ErrorPanel error={new Error(error)} retry={()=>refresh().catch(()=>{})}/>;if(!session)return <div className="wrap section" role="status">Подключение к сайту…</div>;return <Layout><Routes><Route path="/" element={<Catalog/>}/><Route path="/tour/:id" element={<Tour/>}/><Route path="/login" element={<AuthPage key="login"/>}/><Route path="/register" element={<AuthPage key="register" register/>}/><Route path="/cabinet" element={<Protected role="buyer"><Requests key="buyer"/></Protected>}/><Route path="/consultant" element={<Protected role="consultant"><Requests key="consultant" consultant/></Protected>}/><Route path="/operator" element={<Protected role="operator"><Operator/></Protected>}/><Route path="/operator/new" element={<Protected role="operator"><Editor/></Protected>}/><Route path="/operator/:id" element={<Protected role="operator"><Editor/></Protected>}/><Route path="/report" element={<Protected role="accountant"><Report/></Protected>}/><Route path="/admin" element={<Protected role="admin"><Admin/></Protected>}/><Route path="*" element={<ErrorPanel error={{status:404,message:'Страница не найдена.'}}/>}/></Routes></Layout>}
createRoot(document.getElementById('root')).render(<BrowserRouter><AuthProvider><App/></AuthProvider></BrowserRouter>);
