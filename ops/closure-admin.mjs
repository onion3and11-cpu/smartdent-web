// 帳號註銷的後台處理（Firebase Admin SDK）。
// 只在團隊信任的電腦上，由 tools/close-accounts.mjs 呼叫；網站本身不會載入這個檔案。
// 流程與 07-驗證/設計/帳號註銷人工處理流程.md 相同，每一步都可以中斷後重跑。
import {FieldValue} from 'firebase-admin/firestore'

export const GRACE_DAYS=7
const DAY=86400000
const millis=t=>t?.toMillis?.()??NaN

// 列出所有申請與狀態。ready：等待期已滿、可以處理。
export async function listClosures(db,now=Date.now()){
 const snap=await db.collection('accountClosures').get()
 return snap.docs.map(d=>{
  const row=d.data(),requested=millis(row.updatedAt)
  const due=requested+GRACE_DAYS*DAY
  return {uid:d.id,state:row.state,requested,due,
   ready:row.state==='processing'||(row.state==='pending'&&Number.isFinite(due)&&due<=now)}
 }).sort((a,b)=>a.requested-b.requested)
}

const notFound=e=>e?.code==='auth/user-not-found'||e?.errorInfo?.code==='auth/user-not-found'

// 處理前給人核對的資料。只讀，不改任何東西。
export async function describeAccount(db,auth,uid){
 const [user,profile]=await Promise.all([db.doc('users/'+uid).get(),db.doc('profiles/'+uid).get()])
 const p=profile.data()||{},u=user.data()||{}
 const entries=(await db.collection('profiles/'+uid+'/entries').count().get()).data().count
 let email='',disabled=null
 if(auth){
  try{const r=await auth.getUser(uid);email=r.email||'';disabled=r.disabled}
  catch(e){if(!notFound(e))throw e;email='（登入帳號已不存在）'}
 }
 return {uid,email,disabled,name:p.name||'',serial:p.serial||'',children:(u.children||[]).length,entries}
}

// 處理一位申請人。回傳做了哪些事。
// 條件：申請是 pending 且已滿 7 天，或之前處理到一半（processing）；沒有代管中的孩子。
export async function closeAccount({db,auth,uid,now=Date.now(),log=()=>{}}){
 if(typeof uid!=='string'||!/^[A-Za-z0-9_-]{6,128}$/.test(uid))throw Error('UID 格式不符。')
 const ticket=db.doc('accountClosures/'+uid),done=[]
 // 1. 鎖定申請：改成 processing 之後，使用者就不能再撤回。
 const step=await db.runTransaction(async tx=>{
  const snap=await tx.get(ticket)
  if(!snap.exists)throw Error('找不到這位使用者的註銷申請。')
  const row=snap.data()
  if(row.state==='processing')return 'resume'
  if(row.state!=='pending')throw Error('申請已撤回或狀態不符（'+row.state+'），不處理。')
  if(!(millis(row.updatedAt)+GRACE_DAYS*DAY<=now))throw Error('等待期還沒滿 '+GRACE_DAYS+' 天，不處理。')
  const user=(await tx.get(db.doc('users/'+uid))).data()
  if(user?.children?.length)throw Error('仍在代管孩子檔案，需先讓孩子接手或轉給其他家長。')
  const managed=await tx.get(db.collection('profiles').where('guardian','==',uid).where('owner','==','').limit(1))
  if(!managed.empty)throw Error('仍有尚未接手的孩子檔案，需先交接。')
  tx.update(ticket,{state:'processing',processingAt:FieldValue.serverTimestamp()})
  return 'locked'
 })
 done.push(step==='resume'?'接續上次中斷的處理':'已鎖定申請（不能再撤回）');log(done.at(-1))

 // 2. 停用登入，並讓已登入的裝置失效。
 if(auth){
  try{await auth.updateUser(uid,{disabled:true});await auth.revokeRefreshTokens(uid);done.push('已停用登入')}
  catch(e){if(!notFound(e))throw e;done.push('登入帳號已不存在')}
  log(done.at(-1))
 }

 // 3. 牙刷：目前綁定的牙刷改成「等待實體重置」。
 const profile=(await db.doc('profiles/'+uid).get()).data()
 if(profile?.serial){
  const ref=db.doc('devices/'+profile.serial),dev=(await ref.get()).data()
  if(dev&&dev.profile===uid&&dev.status==='bound'){await ref.update({status:'pendingReset'});done.push('牙刷 '+profile.serial.slice(-4)+' 改為等待實體重置');log(done.at(-1))}
 }

 // 4. 家人分享：本人發出或接受的邀請一律停用。
 let invites=0
 for(const field of ['from','accepted']){
  const snap=await db.collection('invitations').where(field,'==',uid).get()
  for(const d of snap.docs)if(d.data().active!==false){await d.ref.update({active:false});invites++}
 }
 if(invites){done.push('停用 '+invites+' 個家庭邀請');log(done.at(-1))}

 // 5. 孩子已接手的檔案：解除本人的監護連結，孩子的資料不動。
 const kids=await db.collection('profiles').where('guardian','==',uid).get()
 for(const d of kids.docs){
  if(d.data().owner==='')throw Error('仍有尚未接手的孩子檔案，需先交接。')
  await d.ref.update({guardian:''});done.push('解除對已接手孩子檔案的監護連結');log(done.at(-1))
 }

 // 6. 刪除本人的資料。profiles 底下的子集合（entries、preferences、access）一起刪。
 await db.recursiveDelete(db.doc('profiles/'+uid))
 const batch=db.batch()
 batch.delete(db.doc('summaries/'+uid))
 batch.delete(db.doc('users/'+uid))
 await batch.commit()
 done.push('已刪除個人檔案、所有紀錄、每日摘要與帳號設定');log(done.at(-1))

 // 7. 刪除登入帳號。
 if(auth){
  try{await auth.deleteUser(uid);done.push('已刪除登入帳號')}
  catch(e){if(!notFound(e))throw e;done.push('登入帳號已不存在')}
  log(done.at(-1))
 }

 // 8. 最後才移除申請，中途失敗時可以重跑接續。
 await ticket.delete()
 done.push('已移除註銷申請，處理完成');log(done.at(-1))
 return done
}
