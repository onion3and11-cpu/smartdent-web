// 評審展示帳號：在指定帳號（本人與代管的孩子）放入最近 7 天的示範紀錄。
// 由 GitHub Actions 手動執行（.github/workflows/seed-demo.yml）。可以重跑：會先刪掉上次放的示範紀錄，再依今天日期重建。
// 安全限制：只接受暱稱以「示範」開頭的帳號，避免誤寫到真實使用者。
const DAY=86400000
const tw=ms=>new Date(ms+8*3600000).toISOString()
export const twDate=ms=>tw(ms).slice(0,10)
const at=(date,hhmm)=>Date.parse(`${date}T${hhmm}:00+08:00`)
export const SEED='seed'

// 固定亂數：同一天重跑結果相同。
function random(seed){let x=seed>>>0||1;return()=>((x=Math.imul(x^x>>>15,2246822507)^Math.imul(x^x>>>13,3266489909),(x^=x>>>16)>>>0)/4294967296)}

// 一次六區計時：每區目標 20 秒，依 order 換區，weak 區常常刷不滿。
function session(rand,{total,weak}){
 const goals=[20,20,20,20,20,20]
 const zones=goals.map((g,i)=>{
  const base=total/6
  const v=i===weak?base*(0.35+rand()*0.35):base*(0.9+rand()*0.35)
  return Math.max(0,Math.min(60,Math.round(v)))
 })
 return {zones,goals,seconds:zones.reduce((a,b)=>a+b,0)}
}

// kid：孩子的紀錄比較短、偶爾漏刷。回傳 [{id,data}]，data 的 at 是毫秒。
export function demoEntries({now=Date.now(),kid=false,order=[0,1,2,3,4,5],seed=7}={}){
 const rand=random(seed+(kid?99:0)),out=[],today=twDate(now)
 const plan=kid?{am:[0.9,1,0.6,1,1,0.8,1],pm:[1,0.85,1,1,0.7,1,1]}:{am:[1,1,1,0.75,1,1,1],pm:[1,1,0.85,1,1,1,1]}
 for(let d=6;d>=0;d--){
  const date=twDate(now-d*DAY),i=6-d
  for(const period of ['am','pm']){
   if(rand()>plan[period][i])continue
   const hhmm=period==='am'?`07:${String(5+Math.floor(rand()*40)).padStart(2,'0')}`:`21:${String(Math.floor(rand()*50)).padStart(2,'0')}`
   const when=at(date,hhmm)
   if(when>now)continue
   // 越到後面刷得越久：呈現「這週有進步」。
   const total=(kid?78:96)+i*(kid?5:4)+Math.round(rand()*14)
   const weak=kid?4:5
   const s=session(rand,{total,weak})
   out.push({id:`guided_${SEED}_${date}_${period}`,data:{at:when,type:'刷牙紀錄',detail:'',period,seconds:s.seconds,source:'tapped',
    zones:s.zones,goals:s.goals,order:[...order],zoneMode:'tapped'}})
  }
 }
 // 手動紀錄與口腔註記。
 const d3=twDate(now-3*DAY),d5=twDate(now-5*DAY),d1=twDate(now-1*DAY)
 out.push({id:`manual_${SEED}_note46`,data:{at:at(d3,'21:40'),type:'牙位註記',detail:kid?'[85] 刷到這裡會說有點酸':'[46] 冰的東西碰到會有點酸',period:'',seconds:0,source:'manual'}})
 out.push({id:`manual_${SEED}_obs`,data:{at:at(d1,'21:50'),type:'口腔觀察',detail:kid?'下排門牙後面比較常刷不到，今天有提醒。':'右下後牙內側常刷得比較短，牙圖提醒後有改善。',period:'',seconds:0,source:'manual'}})
 if(!kid)out.push({id:`manual_${SEED}_visit`,data:{at:at(d5,'15:30'),type:'就診紀錄',detail:'定期洗牙，牙醫提醒右下後牙內側多刷幾秒。',period:'',seconds:0,source:'manual'}})
 return out.filter(e=>e.data.at<=now).sort((a,b)=>b.data.at-a.data.at)
}

export function summaryOf(entries,name,now=Date.now()){
 const today=twDate(now)
 const list=entries.filter(e=>e.data.type==='刷牙紀錄'&&twDate(e.data.at)===today)
 return {name,date:today,am:list.some(e=>e.data.period==='am'),pm:list.some(e=>e.data.period==='pm'),
  total:list.reduce((n,e)=>n+e.data.seconds,0),count:list.length}
}

async function main(){
 const {initializeApp,cert}=await import('firebase-admin/app')
 const {getFirestore,Timestamp}=await import('firebase-admin/firestore')
 const {getAuth}=await import('firebase-admin/auth')
 const key=JSON.parse(process.env.SD_ADMIN_KEY||'{}')
 if(key.project_id!=='smartdent-7a0c9')throw Error('SD_ADMIN_KEY 不正確。')
 const email=(process.env.SD_DEMO_EMAIL||'').trim().toLowerCase()
 if(!/^[^@\s]+@[^@\s]+$/.test(email))throw Error('請輸入展示帳號的信箱。')
 const app=initializeApp({credential:cert(key),projectId:key.project_id})
 const db=getFirestore(app),auth=getAuth(app)
 try{
  const user=await auth.getUserByEmail(email)
  const uid=user.uid,account=(await db.doc('users/'+uid).get()).data()
  if(!account)throw Error('這個帳號還沒完成註冊（沒有個人檔案）。')
  const pids=[account.primary,...(account.children||[])]
  const now=Date.now()
  for(const [n,pid] of pids.entries()){
   const ref=db.doc('profiles/'+pid),p=(await ref.get()).data()
   if(!p)throw Error('找不到檔案。')
   if(!String(p.name).startsWith('示範'))throw Error('為了安全，只寫入暱稱以「示範」開頭的檔案。請先把暱稱改成例如「示範家長」「示範孩子」。')
   const kid=n>0
   const intake=(await ref.collection('preferences').doc('intake').get()).data()
   const order=[0,1,2,3,4,5]
   // 刪掉上次放的示範紀錄（只刪 seed 開頭的，不動使用者自己新增的紀錄）。
   const old=await ref.collection('entries').get()
   const batch=db.batch()
   let removed=0
   for(const d of old.docs)if(d.id.startsWith('guided_'+SEED+'_')||d.id.startsWith('manual_'+SEED+'_')){batch.delete(d.ref);removed++}
   const entries=demoEntries({now,kid,order,seed:7+n})
   for(const e of entries)batch.set(ref.collection('entries').doc(e.id),{...e.data,at:Timestamp.fromMillis(e.data.at)})
   batch.set(db.doc('summaries/'+pid),summaryOf(entries,p.name,now))
   batch.set(ref.collection('preferences').doc('care'),{lessons:kid?[0]:[0,1],reminder:kid?'20:30':'21:30'},{merge:true})
   await batch.commit()
   console.log(`檔案 ${n+1}：移除舊示範 ${removed} 筆，新增 ${entries.length} 筆（${kid?'孩子':'本人'}）${intake?'':'，此檔案尚未填問卷'}`)
  }
  console.log('完成。')
 }finally{await db.terminate()}
}
if(process.argv[1]?.endsWith('seed-demo.mjs'))await main()
