import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Routes, Route, Link, Navigate, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { ArrowRight, ArrowLeft, Search, Plus, Minus, ShoppingBag, Clock3, ChefHat, Sparkles, Leaf, Flame, Utensils, CheckCircle2, RefreshCw, ImagePlus, Download, Printer, LayoutDashboard, Keyboard, ScanLine, Check, ReceiptText } from 'lucide-react';
import QRCode from 'qrcode';
import { listFood, listCategories, listTables, saveFood, removeFood, saveCategory, saveTable, uploadFoodImage } from './services/data';
import { createPaymentOrder, verifyPayment, listOrdersWithDetails, completeOrder } from './services/orders';
import { getAdminSession, loginAdmin, logoutAdmin } from './services/auth';
import { CartProvider, useCart } from './hooks/useCart.jsx';
import { CustomerLayout, AdminLayout } from './components/Layout';
import { readSession, writeSession } from './utils/sessionStorage';
import { tableLabel } from './utils/table';
import './styles/table-entry.css';
import './styles/checkout.css';
import './styles/admin-orders.css';
import './styles/image-fallbacks.css';

const money = n => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(n||0));
let razorpayScriptPromise;
function loadRazorpayCheckout() {
 if(window.Razorpay)return Promise.resolve();
 if(!razorpayScriptPromise){
  razorpayScriptPromise=new Promise((resolve,reject)=>{
   const script=document.createElement('script');
   script.src='https://checkout.razorpay.com/v1/checkout.js';
   script.async=true;
   script.onload=resolve;
   script.onerror=()=>reject(new Error('Could not load Razorpay Checkout. Check your internet connection and try again.'));
   document.body.appendChild(script);
  }).catch(error=>{razorpayScriptPromise=null;throw error});
 }
 return razorpayScriptPromise;
}
function openRazorpayCheckout(order,customer,tableNumber) {
 return new Promise((resolve,reject)=>{
  if(!window.Razorpay){reject(new Error('Razorpay Checkout did not initialize. Please try again.'));return}
  const checkout=new window.Razorpay({
   key:order.keyId,
   amount:order.amount,
   currency:order.currency,
   name:'SMART DINE',
   description:`Order for Table ${tableNumber}`,
   order_id:order.razorpayOrderId,
   prefill:{name:customer.name,contact:customer.phone,email:customer.email||undefined},
   theme:{color:'#e85d04'},
   handler:payment=>resolve({status:'success',payment}),
   modal:{ondismiss:()=>resolve({status:'dismissed'})}
  });
  checkout.on('payment.failed',response=>resolve({
   status:'failed',
   error:response.error?.description||'Razorpay could not complete the payment.'
  }));
  checkout.open();
 });
}
function useTable() { const [params] = useSearchParams(); return params.get('table') || readSession('smartdine_table'); }
function TableEntry() {
 const [mode,setMode]=useState(''); const [number,setNumber]=useState(''); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const navigate=useNavigate(); const readerId='table-qr-reader'; const acceptRef=useRef(null);
 const complete=(token,label)=>{const display=label||'Table selected';writeSession('smartdine_table',token);writeSession('smartdine_table_number',display);navigate(`/menu?table=${encodeURIComponent(token)}&tableNumber=${encodeURIComponent(display)}`,{replace:true})};
 acceptRef.current=async(decoded)=>{try{const url=new URL(decoded,window.location.origin);const token=url.searchParams.get('table')||decoded;let label=url.searchParams.get('tableNumber')||'';if(!token)throw new Error('The QR code does not contain a table.');if(!label){const tables=await listTables();label=tables.find(t=>t.Table_Number===token)?.Table_Number||''}complete(token,label)}catch(e){setError(e.message||'Could not read this table QR code.')}};
 useEffect(()=>{if(mode!=='scan')return;let cancelled=false;let scanner;import('html5-qrcode').then(({Html5Qrcode})=>{if(cancelled)return;scanner=new Html5Qrcode(readerId);return scanner.start({facingMode:'environment'},{fps:10,qrbox:{width:230,height:230}},async(decoded)=>{if(cancelled)return;await scanner.stop().catch(()=>{});acceptRef.current?.(decoded)},()=>{})}).catch(()=>setError('Camera access is unavailable. Allow camera access or enter your table number instead.'));return()=>{cancelled=true;if(scanner?.isScanning)scanner.stop().then(()=>scanner.clear()).catch(()=>{});else scanner?.clear().catch(()=>{})}},[mode]);
 const submit=async(event)=>{event.preventDefault();const value=number.trim();if(!value)return;setBusy(true);setError('');try{complete(`manual:${value}`,value)}finally{setBusy(false)}};
 return <main className="table-entry-page"><div className="table-entry-brand"><span className="brand-mark">S</span><span>smart<span className="orange">dine</span></span></div><section className="table-entry-card"><span className="eyebrow">WELCOME TO SMART DINE</span><h1>Choose your table</h1><p>Scan the QR code on your table, or enter its number to view the menu.</p>{!mode&&<div className="table-entry-options"><button className="table-entry-option" onClick={()=>{setError('');setMode('scan')}}><span><ScanLine size={23}/></span><b>Scan table QR</b><small>Use your phone camera</small></button><button className="table-entry-option" onClick={()=>{setError('');setMode('manual')}}><span><Keyboard size={23}/></span><b>Enter table number</b><small>Type the number shown on your table</small></button></div>}{mode==='manual'&&<form className="table-entry-form" onSubmit={submit}><label htmlFor="table-number">Table number</label><input id="table-number" autoFocus value={number} onChange={e=>setNumber(e.target.value)} placeholder="For example, 12" required/><button className="primary-btn full" disabled={busy}>{busy?'Checking table…':'Continue to menu'} <ArrowRight size={17}/></button><button type="button" className="table-entry-back" onClick={()=>setMode('')}>Choose another option</button></form>}{mode==='scan'&&<div className="table-scan-panel"><div id={readerId}/><p>Point your camera at the QR code on your table.</p><button className="table-entry-back" onClick={()=>setMode('')}>Use table number instead</button></div>}{error&&<p className="table-entry-error" role="alert">{error}</p>}</section><small className="table-entry-foot">A quick and easy way to order at your table.</small></main>
}
function ImageWithFallback({ src, alt, fallback = null }) {
 const [hasError,setHasError]=useState(false);
 useEffect(()=>setHasError(false),[src]);
 if(!src||hasError)return fallback;
 return <img src={src} alt={alt} onError={()=>setHasError(true)}/>;
}
function FoodCard({ food, onAdd, onOpen }) { const img = food.image || food.Image_URL; return <article className="food-card"><button className="food-photo" onClick={()=>onOpen(food)}><ImageWithFallback src={img} alt={food.Name} fallback={<div className="food-placeholder"><Utensils size={32}/></div>}/><span className={food.Food_Type==='Veg'?'food-tag veg':'food-tag nonveg'}>{food.Food_Type==='Veg'?'● Veg':'◆ Non-Veg'}</span></button><div className="food-info"><button className="food-name" onClick={()=>onOpen(food)}>{food.Name}</button><p>{food.Description}</p><div className="food-buy"><strong>{money(food.Price)}</strong><button className="add-btn" disabled={!food.Availability} onClick={()=>onAdd(food)}><Plus size={16}/> Add</button></div></div></article>; }
function CustomerHome() { const table=useTable(); const [food,setFood]=useState([]); const [cats,setCats]=useState([{ $id:'all',Category_Name:'All'}]); const [category,setCategory]=useState('all'); const [search,setSearch]=useState(''); const [type,setType]=useState('All'); const [loading,setLoading]=useState(true); const [menuError,setMenuError]=useState(''); const [selected,setSelected]=useState(null); const {add}=useCart();
 useEffect(()=>{if(table)writeSession('smartdine_table',table);const number=new URLSearchParams(window.location.search).get('tableNumber');if(number)writeSession('smartdine_table_number',number); (async()=>{try{const [f,c]=await Promise.all([listFood(),listCategories()]);setFood(f);setCats([{ $id:'all',Category_Name:'All'},...c]);}catch(error){setFood([]);setMenuError(`Could not load the menu: ${error.message}`)}finally{setLoading(false)}})()},[]);
 const visible = useMemo(
  () => food.filter(f =>
    f.Availability !== false &&
    (category === 'all' || String(f.Category_ID) === String(category)) &&
    String(f.Name || f.Food_Name || '').toLowerCase().includes(search.toLowerCase()) &&
    (type === 'All' || f.Food_Type === type)
  ),
  [food, category, search, type]
);
 if(!table)return <TableEntry/>;
 return <CustomerLayout table={table}><section className="hero"><div className="hero-copy"><span className="eyebrow"><Sparkles size={14}/> FRESHLY PREPARED, JUST FOR YOU</span><h1>Good food.<br/><em>Great moments.</em></h1><p>Discover your favourites and enjoy a delicious meal, served fresh at your table.</p><a href="#menu" className="hero-cta">Explore menu <ArrowRight size={17}/></a></div><div className="hero-art"><div className="hero-orbit"></div><ImageWithFallback src="https://images.unsplash.com/photo-1547592180-85f173990554?w=900" alt="Fresh restaurant meal" fallback={<div className="hero-art-fallback" aria-hidden="true"><Utensils size={64}/></div>}/></div><span className="hero-sticker">Made with<br/><b>love ♥</b></span></section>
 <div className="welcome-row"><div><span className="eyebrow">YOUR TABLE, YOUR MENU</span><h2>What are you craving?</h2></div><div className="table-note">Dining at <b>Table {tableLabel(table)}</b></div></div>
 <div className="search-box"><Search size={18}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search dishes, ingredients..."/></div>
 <section id="menu" className="menu-section"><div className="section-heading"><div><span className="eyebrow">EXPLORE OUR MENU</span><h2>Popular picks</h2></div><span className="muted">{visible.length} dishes</span></div><div className="category-row">{cats.map(c=><button key={c.$id} onClick={()=>setCategory(c.$id)} className={category===c.$id?'category-chip active':'category-chip'}>{c.Category_Name}</button>)}</div><div className="filter-row"><span>Filter:</span>{['All','Veg','Non-Veg'].map(t=><button key={t} onClick={()=>setType(t)} className={type===t?'filter-chip active':'filter-chip'}>{t}</button>)}</div>{loading?<div className="empty-state"><RefreshCw className="spin"/> Loading menu...</div>:menuError?<div className="empty-state" role="alert">{menuError}</div>:visible.length?<div className="food-grid">{visible.map(f=><FoodCard key={f.$id} food={f} onAdd={add} onOpen={setSelected}/>)}</div>:<div className="empty-state">No dishes found. Try another search.</div>}</section>
 {selected&&<div className="modal-backdrop" onClick={()=>setSelected(null)}><div className="food-modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setSelected(null)}>×</button><ImageWithFallback src={selected.image||selected.Image_URL} alt={selected.Name}/><span className="eyebrow">CHEF'S SELECTION</span><h2>{selected.Name}</h2><p>{selected.Description}</p><div className="food-buy"><strong>{money(selected.Price)}</strong><button className="primary-btn" onClick={()=>{add(selected);setSelected(null)}}><Plus size={17}/> Add to cart</button></div></div></div>}
 </CustomerLayout>;
}
function MenuPage(){return <CustomerHome/>}
function CartPage(){const table=useTable();const {items,change,total}=useCart();const nav=useNavigate();return <CustomerLayout table={table}><div className="page-title"><span className="eyebrow">YOUR SELECTION</span><h1>Your cart</h1><p>Review your delicious choices before checkout.</p></div>{!items.length?<div className="empty-card"><ShoppingBag size={38}/><h2>Your cart is waiting</h2><p>Add something delicious from our menu.</p><Link className="primary-btn" to="/menu">Browse menu</Link></div>:<div className="cart-layout"><div className="cart-list">{items.map(item=><div className="cart-item" key={item.$id}><div className="cart-thumb"><ImageWithFallback src={item.image||item.Image_URL} alt={item.Name} fallback={<Utensils/>}/></div><div className="cart-detail"><b>{item.Name}</b><span>{money(item.Price)} each</span><div className="qty-control"><button onClick={()=>change(item.$id,item.qty-1)}><Minus size={14}/></button><b>{item.qty}</b><button onClick={()=>change(item.$id,item.qty+1)}><Plus size={14}/></button></div></div><strong>{money(item.Price*item.qty)}</strong></div>)}</div><aside className="bill-card"><h3>Bill details</h3><div><span>Subtotal</span><b>{money(total)}</b></div><div><span>Taxes & charges</span><b>Calculated at checkout</b></div><div className="bill-total"><span>Total</span><strong>{money(total)}</strong></div><button className="primary-btn full" onClick={()=>nav('/checkout')}>Proceed to checkout <ArrowRight size={17}/></button><p className="secure-note">Secure checkout · Table {tableLabel(table)}</p></aside></div>}</CustomerLayout>}
function CheckoutPage(){
 const table=useTable();const {items,total,clear}=useCart();const nav=useNavigate();const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [pendingPayment,setPendingPayment]=useState(null);const [customerName,setCustomerName]=useState('');const [customerPhone,setCustomerPhone]=useState('');const [customerEmail,setCustomerEmail]=useState('');const [numberOfPeople,setNumberOfPeople]=useState(1);
 const finishOrder=saved=>{setPendingPayment(null);clear();nav(`/orders?receipt=${encodeURIComponent(saved.bookingId)}`)};
 const placeOrder=async()=>{if(!items.length)return nav('/cart');if(!table){setError('Select a registered table before placing your order.');return}if(!customerName.trim()){setError('Enter your name so the restaurant can identify this order.');return}if(!customerPhone.trim()){setError('Enter your phone number so the restaurant can identify this order.');return}setBusy(true);setError('');
  if(pendingPayment){try{finishOrder(await verifyPayment(pendingPayment))}catch(e){setError(`Payment confirmation could not be completed: ${e.message}. Retry confirmation; do not pay again.`);setBusy(false)}return}
  let paymentResponse;
  try{
   await loadRazorpayCheckout();
   const order=await createPaymentOrder({tableNumber:tableLabel(table),customerName,customerPhone,customerEmail,numberOfPeople,items:items.map(item=>({itemId:item.$id,quantity:item.qty}))});
   const result=await openRazorpayCheckout(order,{name:customerName,phone:customerPhone,email:customerEmail},tableLabel(table));
   if(result.status==='dismissed'){setError('Payment was cancelled. Your order has not been placed.');setBusy(false);return}
   if(result.status==='failed')throw new Error(result.error);
   paymentResponse=result.payment;
   setPendingPayment(paymentResponse);
   finishOrder(await verifyPayment(paymentResponse));
  }catch(e){
   setError(paymentResponse?`Payment was submitted, but order confirmation could not be completed: ${e.message}. Retry confirmation; do not pay again.`:`Payment could not be started: ${e.message}`);
   setBusy(false);
  }
 };
 return <CustomerLayout table={table}><div className="checkout-page">
   <Link className="checkout-back" to="/cart"><ArrowLeft size={15}/> Back to cart</Link>
   <div className="checkout-heading"><div><span className="eyebrow">PLACE YOUR ORDER</span><h1>One last step.</h1><p>Review your order and send it directly to the restaurant.</p></div><div className="checkout-steps"><span className="checkout-step done"><i><Check size={13}/></i>Cart</span><b/><span className="checkout-step current"><i>02</i>Details</span><b/><span className="checkout-step"><i>03</i>Done</span></div></div>
   <div className="checkout-grid"><div className="checkout-main">
     <section className="checkout-panel"><div className="checkout-panel-title"><div className="checkout-number">01</div><div><h2>Your order</h2><p>{items.length} {items.length===1?'item':'items'} · Table {tableLabel(table)}</p></div><Link to="/cart">Edit cart</Link></div>
       {items.length?<div className="checkout-items">{items.map(item=><div className="checkout-item" key={item.$id}><div className="checkout-item-image"><ImageWithFallback src={item.image||item.Image_URL} alt={item.Name} fallback={<Utensils size={20}/>}/></div><div className="checkout-item-copy"><b>{item.Name}</b><span>{money(item.Price)} each</span></div><span className="checkout-item-qty">× {item.qty}</span><strong>{money(item.Price*item.qty)}</strong></div>)}</div>:<div className="checkout-empty">Your cart is empty. <Link to="/menu">Explore the menu</Link></div>}
       <div className="checkout-table"><span className="checkout-table-icon"><Utensils size={17}/></span><span><small>DINING AT</small><b>Table {tableLabel(table)}</b></span><span className="checkout-table-status"><CheckCircle2 size={15}/> Selected</span></div>
     </section>
     <section className="checkout-panel customer-info-panel"><div className="checkout-panel-title"><div className="checkout-number">02</div><div><h2>Customer details</h2><p>Shown to the restaurant with your order</p></div></div><div className="customer-fields"><label>Your name<input autoComplete="name" value={customerName} onChange={e=>setCustomerName(e.target.value)} maxLength={50} placeholder="Name for the order" required/></label><label>Phone <span>(required)</span><input autoComplete="tel" type="tel" value={customerPhone} onChange={e=>setCustomerPhone(e.target.value)} maxLength={15} placeholder="Contact number" required/></label><label>Email <span>(optional)</span><input autoComplete="email" type="email" value={customerEmail} onChange={e=>setCustomerEmail(e.target.value)} maxLength={100} placeholder="Email address"/></label><label>Number of people<input type="number" min="1" value={numberOfPeople} onChange={e=>setNumberOfPeople(Number(e.target.value))} required/></label></div></section>
     <section className="checkout-panel payment-panel"><div className="checkout-panel-title"><div className="checkout-number">03</div><div><h2>Payment</h2><p>Your order is confirmed only after successful payment</p></div></div><div className="razorpay-choice"><span className="razorpay-symbol">R</span><div className="razorpay-copy"><b>Razorpay Checkout</b><small>Payment options are provided securely by Razorpay.</small></div><span className="selected-check"><Check size={13}/></span></div></section>
     {error&&<div className="checkout-error" role="alert">{error}</div>}
   </div><aside className="checkout-summary"><div className="summary-heading"><div><span className="eyebrow">YOUR TOTAL</span><h2>Order summary</h2></div><ReceiptText size={20}/></div><div className="summary-lines"><div><span>Subtotal</span><b>{money(total)}</b></div><div><span>Taxes & charges</span><b>₹0</b></div></div><div className="summary-total"><span>Total</span><strong>{money(total)}</strong></div><button className="checkout-pay-btn" disabled={!items.length||busy} onClick={placeOrder}>{busy?'Waiting for payment…':pendingPayment?'Retry confirmation':<>Pay securely with Razorpay <ArrowRight size={17}/></>}</button><div className="checkout-summary-foot"><ReceiptText size={16}/><span>Your order is placed only after Razorpay confirms payment success.</span></div><Link className="summary-back-link" to="/cart">Return to your cart</Link></aside></div>
   <div className="checkout-footer"><CheckCircle2 size={15}/> Review your order, then send it to restaurant staff.</div>
 </div></CustomerLayout>
}
function OrdersPage(){
 const table=useTable();const [params]=useSearchParams();const receipt=params.get('receipt');const saved=Boolean(receipt);
 return <CustomerLayout table={table}><div className="page-title"><span className="eyebrow">{saved?'ORDER RECEIVED':'YOUR ORDERS'}</span><h1>{saved?'Your order is in!':'Your orders'}</h1><p>{saved?'The restaurant has received your order.':'Order history is managed by the restaurant team.'}</p></div>{saved?<div className="success-card"><CheckCircle2 size={44}/><h2>Thanks for your order</h2><p>Order reference: <b>{receipt}</b></p><Link className="primary-btn" to="/">Back to menu</Link></div>:<div className="empty-card"><Clock3 size={36}/><h2>Order history</h2><p>Ask the restaurant team for an update on your table order.</p><Link to="/menu" className="primary-btn">Explore menu</Link></div>}</CustomerLayout>
}
function AdminFrame({page,admin,onLogout}){return <AdminLayout active={page} onLogout={onLogout}><div className="admin-top"><div><span className="eyebrow">SMART DINE / ADMIN</span><h1>{page}</h1></div><div className="admin-user"><span className="avatar">{admin.name.slice(0,1).toUpperCase()}</span><span>{admin.name}</span></div></div><AdminPage page={page}/></AdminLayout>}
function AdminPage({page}){
 const [food,setFood]=useState([]);
 const [cats,setCats]=useState([]);
 const [tables,setTables]=useState([]);
 const [orders,setOrders]=useState([]);
 const [error,setError]=useState('');
 const [refresh,setRefresh]=useState(0);
 const [editing,setEditing]=useState(null);
 const [form,setForm]=useState({Name:'',Description:'',Price:'',Category_ID:'',Food_Type:'Veg',Availability:true,Image_URL:''});
 const [catName,setCatName]=useState('');
 const [tableNo,setTableNo]=useState('');
 const [tableCapacity,setTableCapacity]=useState('4');

 useEffect(()=>{
  (async()=>{
   if(page==='Orders'){
    try{setOrders(await listOrdersWithDetails());setError('')}catch(e){setError(e.message)}
    return;
   }
   const [f,c,t,o]=await Promise.allSettled([listFood(),listCategories(),listTables(),listOrdersWithDetails()]);
   if(f.status==='fulfilled')setFood(f.value);
   if(c.status==='fulfilled')setCats(c.value);
   if(t.status==='fulfilled')setTables(t.value);
   if(o.status==='fulfilled')setOrders(o.value);
   const failures=[f,c,t].filter(result=>result.status==='rejected');
   setError(o.status==='rejected'?o.reason.message:failures[0]?.reason?.message||'');
  })();
 },[page,refresh]);

 useEffect(()=>{
  if(!['Dashboard','Orders'].includes(page))return;
  const timer=setInterval(()=>setRefresh(value=>value+1),10000);
  return()=>clearInterval(timer);
 },[page]);

 const submitFood=async event=>{
  event.preventDefault();
  try{
   await saveFood(form,editing?.$id);
   setEditing(null);
   setForm({Name:'',Description:'',Price:'',Category_ID:'',Food_Type:'Veg',Availability:true,Image_URL:''});
   setRefresh(value=>value+1);
  }catch(saveError){setError(saveError.message)}
 };
 const editFood=item=>{
  setEditing(item);
  setForm({Name:item.Name,Description:item.Description,Price:item.Price,Category_ID:item.Category_ID,Food_Type:item.Food_Type,Availability:item.Availability,Image_URL:item.Image_URL||''});
 };
 const upload=async event=>{
  const file=event.target.files?.[0];
  if(!file)return;
  try{
   const uploaded=await uploadFoodImage(file);
   setForm(current=>({...current,Image_URL:uploaded.url}));
  }catch(uploadError){setError(uploadError.message)}
 };
 const addCat=async event=>{
  event.preventDefault();
  try{await saveCategory(catName);setCatName('');setRefresh(value=>value+1)}
  catch(saveError){setError(saveError.message)}
 };
 const addTable=async event=>{
  event.preventDefault();
  try{
   await saveTable(tableNo,tableCapacity);
   setTableNo('');
   setTableCapacity('4');
   setRefresh(value=>value+1);
  }catch(saveError){setError(saveError.message)}
 };
 const activeOrders=orders.filter(order=>!['Completed','Cancelled'].includes(order.Order_Status));
 const stats=[['Food items',food.length],['Categories',cats.length],['Dining tables',tables.length],['Active orders',activeOrders.length],['Completed orders',orders.filter(order=>order.Order_Status==='Completed').length]];

 if(page==='Dashboard')return <>
  {error&&<div className="notice-error">{error}</div>}
  <div className="stats-grid">{stats.map(([name,value])=><div className="stat-card" key={name}><span>{name}</span><strong>{value}</strong><small>Current records</small></div>)}</div>
  <div className="admin-panel">
   <div className="panel-heading"><div><h2>Active orders</h2><p>Orders stay here until you mark them complete.</p></div><button className="outline-btn" onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={15}/> Refresh</button></div>
   <OrdersTable orders={activeOrders.slice(0,8)} onUpdated={()=>setRefresh(value=>value+1)}/>
   {!activeOrders.length&&<p className="muted">No active orders. New orders will appear here.</p>}
  </div>
 </>;

 return <>
  {error&&<div className="notice-error">{error}</div>}
  {page==='Food Management'&&<div className="admin-two-col">
   <section className="admin-panel">
    <h2>{editing?'Edit food item':'Add new food'}</h2>
    <form className="admin-form" onSubmit={submitFood}>
     <label>Food name<input required value={form.Name} onChange={event=>setForm({...form,Name:event.target.value})}/></label>
     <label>Description<textarea value={form.Description} onChange={event=>setForm({...form,Description:event.target.value})}/></label>
     <div className="form-pair">
      <label>Price (₹)<input type="number" min="0.01" step="0.01" required value={form.Price} onChange={event=>setForm({...form,Price:event.target.value})}/></label>
      <label>Category<select required value={form.Category_ID} onChange={event=>setForm({...form,Category_ID:event.target.value})}><option value="">Select category</option>{cats.map(category=><option value={category.$id} key={category.$id}>{category.Category_Name}</option>)}</select></label>
     </div>
     <label>Food type<select value={form.Food_Type} onChange={event=>setForm({...form,Food_Type:event.target.value})}><option>Veg</option><option>Non-Veg</option></select></label>
     <label className="upload-label"><ImagePlus size={18}/> Upload food image<input type="file" accept="image/*" onChange={upload}/></label>
     <label className="check-label"><input type="checkbox" checked={form.Availability} onChange={event=>setForm({...form,Availability:event.target.checked})}/> Available to customers</label>
     <button className="primary-btn full">{editing?'Update food':'Save food item'}</button>
     {editing&&<button type="button" className="outline-btn full" onClick={()=>setEditing(null)}>Cancel edit</button>}
    </form>
   </section>
   <section className="admin-panel">
    <div className="panel-heading"><div><h2>Food catalogue</h2><p>{food.length} items</p></div><button className="outline-btn" onClick={()=>setRefresh(value=>value+1)}>Refresh</button></div>
    <div className="admin-list">{food.map(item=><div className="admin-list-row" key={item.$id}><div><b>{item.Name}</b><small>{money(item.Price)} · {item.Food_Type} · {item.Availability?'Available':'Unavailable'}</small></div><div className="row-actions"><button onClick={()=>editFood(item)}>Edit</button><button onClick={async()=>{try{await removeFood(item.$id);setRefresh(value=>value+1)}catch(archiveError){setError(archiveError.message)}}}>Archive</button></div></div>)}</div>
   </section>
  </div>}
  {page==='Categories'&&<div className="admin-panel">
   <h2>Category management</h2>
   <form className="inline-form" onSubmit={addCat}><input value={catName} onChange={event=>setCatName(event.target.value)} required placeholder="New category name"/><button className="primary-btn">Add category</button></form>
   <div className="admin-list">{cats.map(category=><div className="admin-list-row" key={category.$id}><b>{category.Category_Name}</b><span className="muted">{food.filter(item=>item.Category_ID===category.$id).length} food items</span></div>)}</div>
  </div>}
  {page==='Tables & QR'&&<div className="admin-panel">
   <h2>Dining tables & QR codes</h2>
   <form className="inline-form" onSubmit={addTable}>
    <input type="number" min="1" value={tableNo} onChange={event=>setTableNo(event.target.value)} required placeholder="Table number"/>
    <input type="number" min="1" value={tableCapacity} onChange={event=>setTableCapacity(event.target.value)} required placeholder="Capacity"/>
    <button className="primary-btn">Create table</button>
   </form>
   <div className="qr-grid">{tables.map(table=><QRCard key={table.$id} table={table}/>)}</div>
  </div>}
  {page==='Orders'&&<div className="admin-panel">
   <div className="panel-heading"><div><h2>All orders</h2><p>Completed orders stay here with their timestamps and item details.</p></div><button className="outline-btn" onClick={()=>setRefresh(value=>value+1)}>Refresh</button></div>
   <OrdersTable orders={orders} onUpdated={()=>setRefresh(value=>value+1)}/>
   {!orders.length&&<p className="muted">No orders found yet.</p>}
  </div>}
 </>;
}
function OrdersTable({orders,onUpdated}){
 const [busy,setBusy]=useState('');
 const update=async(order)=>{setBusy(order.$id);try{await completeOrder(order.$id);onUpdated?.()}catch(e){alert('Could not update order: '+e.message)}finally{setBusy('')}};
 return <div className="table-scroll"><table className="orders-table"><thead><tr><th>Order</th><th>Table</th><th>Customer</th><th>Ordered</th><th>Items</th><th>Total</th><th>Status</th><th>Completed</th><th>Action</th></tr></thead><tbody>{orders.map(order=><tr key={order.$id}><td><code>{order.$id.slice(0,12)}</code></td><td>{order.Table_ID||'—'}</td><td><b>{order.Customer_Name||'Guest'}</b>{order.Customer_Phone&&<small>{order.Customer_Phone}</small>}</td><td>{order.Order_Date?new Date(order.Order_Date).toLocaleString():'—'}</td><td><details className="order-items-details"><summary>{order.items?.length||0} items</summary><ul>{(order.items||[]).map(item=><li key={item.$id}><span><b>{item.Item_Name}</b><small>{item.Quantity} × {money(item.Unit_Price)}</small></span><b>{money(item.Subtotal)}</b></li>)}</ul></details></td><td>{money(order.Total_Amount)}</td><td><span className={`order-status status-${String(order.Order_Status||'pending').toLowerCase()}`}>{order.Order_Status||'Pending'}</span></td><td>{order.Order_Status==='Completed'?(order.$updatedAt?new Date(order.$updatedAt).toLocaleString():'Saved'):'—'}</td><td>{order.Order_Status!=='Completed'&&order.Order_Status!=='Cancelled'&&<button className="complete-order-btn" disabled={busy===order.$id} onClick={()=>update(order)}>{busy===order.$id?'Saving…':'Complete order'}</button>}</td></tr>)}</tbody></table>{!orders.length&&<p className="muted">No orders found yet.</p>}</div>
}
function QRCard({table}){const [src,setSrc]=useState('');const [error,setError]=useState('');useEffect(()=>{let active=true;const url=`${location.origin}/?table=${encodeURIComponent(table.Table_Number)}&tableNumber=${encodeURIComponent(table.Table_Number)}`;QRCode.toDataURL(url,{width:300,margin:2,color:{dark:'#292524',light:'#ffffff'}}).then(data=>{if(active)setSrc(data)}).catch(()=>{if(active)setError('Could not generate this QR code.')});return()=>{active=false}},[table]);const download=()=>{if(!src)return;const link=document.createElement('a');link.href=src;link.download=`smart-dine-table-${table.Table_Number}.png`;link.click()};return <div className="qr-card"><div className="qr-image">{src&&<img src={src} alt={`QR for table ${table.Table_Number}`}/>}</div><b>Table {table.Table_Number} · {table.Capacity} seats</b><small>{error||table.Table_Status}</small><div className="row-actions"><button disabled={!src} onClick={download}><Download size={14}/> Download</button><button onClick={()=>window.print()}><Printer size={14}/> Print</button></div></div>}
function AdminLoginPage({onLogin}){
 const [email,setEmail]=useState('');
 const [password,setPassword]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const navigate=useNavigate();
 const submit=async event=>{
  event.preventDefault();
  setBusy(true);
  setError('');
  try{
   const result=await loginAdmin(email,password);
   onLogin(result.admin);
   navigate('/admin',{replace:true});
  }catch(loginError){setError(loginError.message)}
  finally{setBusy(false)}
 };
 return <main className="login-page">
  <section className="login-art"><span className="eyebrow">SMART DINE</span><h1>Restaurant<br/><span>workspace</span></h1><p>Sign in to manage your menu, tables, and orders.</p></section>
  <form className="login-card" onSubmit={submit}>
   <Link to="/" className="brand"><span className="brand-mark">S</span><span>smart<span className="orange">dine</span></span></Link>
   <h2>Admin sign in</h2>
   <p>Use your administrator account to continue.</p>
   {error&&<div className="notice-error" role="alert">{error}</div>}
   <label>Email<input type="email" autoComplete="username" value={email} onChange={event=>setEmail(event.target.value)} maxLength={100} required/></label>
   <label>Password<input type="password" autoComplete="current-password" value={password} onChange={event=>setPassword(event.target.value)} required/></label>
   <button className="primary-btn full" disabled={busy}>{busy?'Signing in…':'Sign in'}</button>
   <Link className="back-link" to="/">Back to menu</Link>
   <small className="muted">Create the first administrator in a terminal with <code>npm run create-admin</code>.</small>
  </form>
 </main>;
}

function AdminRouter(){
 const [admin,setAdmin]=useState(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 useEffect(()=>{
  getAdminSession()
   .then(setAdmin)
   .catch(sessionError=>setError(sessionError.message))
   .finally(()=>setLoading(false));
 },[]);
 const signOut=async()=>{
  try{await logoutAdmin()}
  catch(logoutError){setError(logoutError.message)}
  finally{setAdmin(null)}
 };
 if(loading)return <div className="loading-screen">Checking administrator session…</div>;
 if(error&&!admin)return <div className="login-card"><div className="notice-error">{error}</div><button className="outline-btn" onClick={()=>window.location.reload()}>Retry</button></div>;
 if(!admin)return <Routes><Route path="/admin/login" element={<AdminLoginPage onLogin={setAdmin}/>}/><Route path="*" element={<Navigate to="/admin/login" replace/>}/></Routes>;
 return <Routes>
  <Route path="/admin/login" element={<Navigate to="/admin" replace/>}/>
  <Route path="/admin" element={<AdminFrame page="Dashboard" admin={admin} onLogout={signOut}/>}/>
  <Route path="/admin/food" element={<AdminFrame page="Food Management" admin={admin} onLogout={signOut}/>}/>
  <Route path="/admin/categories" element={<AdminFrame page="Categories" admin={admin} onLogout={signOut}/>}/>
  <Route path="/admin/tables" element={<AdminFrame page="Tables & QR" admin={admin} onLogout={signOut}/>}/>
  <Route path="/admin/orders" element={<AdminFrame page="Orders" admin={admin} onLogout={signOut}/>}/>
  <Route path="*" element={<Navigate to="/admin" replace/>}/>
 </Routes>;
}
export default function App(){const location=useLocation();return <CartProvider>{location.pathname.startsWith('/admin')?<AdminRouter/>:<Routes><Route path="/" element={<CustomerHome/>}/><Route path="/menu" element={<CustomerHome/>}/><Route path="/cart" element={<CartPage/>}/><Route path="/checkout" element={<CheckoutPage/>}/><Route path="/orders" element={<OrdersPage/>}/><Route path="*" element={<CustomerHome/>}/></Routes>}</CartProvider>}
