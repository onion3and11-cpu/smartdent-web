// SmartDent 帳號註銷：每天由 GitHub Actions 自動執行（.github/workflows/account-closures.yml）。
// 只處理「已滿 7 天、未撤回、沒有代管孩子」的申請，刪除後寄信通知本人。
// 執行紀錄是公開的：這裡只印遮蔽過的 UID 與筆數，不印信箱或暱稱。
import {listClosures,describeAccount,closeAccount} from './closure-admin.mjs'

export const MAX_PER_RUN=5
const mask=uid=>uid.length>8?uid.slice(0,4)+'…'+uid.slice(-4):'…'

export const mailText={
 subject:'SmartDent 帳號已刪除 / Your SmartDent account has been deleted',
 text:[
  '你好：',
  '',
  '你在 SmartDent 申請的帳號註銷已經完成。我們已刪除你的登入帳號、個人檔案、刷牙與口腔紀錄、每日摘要與家庭分享，綁定的牙刷也已解除。',
  '這些資料無法復原。如果你想再使用 SmartDent，可以用同一個信箱重新註冊。',
  '如果這不是你本人申請的，請回覆這封信告訴我們。',
  '',
  'SmartDent 團隊',
  '',
  '----',
  '',
  'Hello,',
  '',
  'Your SmartDent account deletion request is complete. We have deleted your sign-in account, profile, brushing and oral care records, daily summaries and family sharing, and unlinked your toothbrush.',
  'This cannot be undone. You can sign up again with the same email if you want to use SmartDent in the future.',
  'If you did not request this, please reply to this email.',
  '',
  'The SmartDent team'
 ].join('\n')
}

// send(email)：寄出通知；失敗時丟出錯誤。
export async function runAuto({db,auth,send,max=MAX_PER_RUN,now=Date.now(),log=console.log}){
 const ready=(await listClosures(db,now)).filter(c=>c.ready)
 log(`到期的申請：${ready.length} 筆`)
 if(ready.length>max){
  log(`超過每次上限 ${max} 筆，這次全部不處理。請人工確認後用 tools/close-accounts.mjs 處理。`)
  return {closed:0,skipped:ready.length,failed:0,mailFailed:0,overLimit:true}
 }
 let closed=0,skipped=0,failed=0,mailFailed=0
 for(const c of ready){
  const id=mask(c.uid)
  try{
   const a=await describeAccount(db,auth,c.uid)
   if(a.children){skipped++;log(`${id}：仍在代管孩子檔案，跳過`);continue}
   await closeAccount({db,auth,uid:c.uid,now})
   closed++;log(`${id}：已刪除`)
   if(a.email&&a.email.includes('@')){
    try{await send(a.email);log(`${id}：已寄出通知信`)}
    catch(e){mailFailed++;log(`${id}：通知信寄送失敗（${e.code||e.name||'錯誤'}）`)}
   }else log(`${id}：沒有信箱，未寄通知信`)
  }catch(e){failed++;log(`${id}：停止，${String(e.message).slice(0,120)}`)}
 }
 return {closed,skipped,failed,mailFailed,overLimit:false}
}

async function main(){
 const {initializeApp,cert}=await import('firebase-admin/app')
 const {getFirestore}=await import('firebase-admin/firestore')
 const {getAuth}=await import('firebase-admin/auth')
 const nodemailer=(await import('nodemailer')).default
 const need=k=>{const v=process.env[k];if(!v)throw Error('缺少 GitHub Secret：'+k);return v}
 let key
 try{key=JSON.parse(need('SD_ADMIN_KEY'))}
 catch(e){if(/缺少/.test(e.message))throw e;throw Error('SD_ADMIN_KEY 不是金鑰 JSON。請用記事本打開下載的 .json 檔，從第一個 { 到最後一個 } 整份貼上。')}
 if(key.project_id!=='smartdent-7a0c9')throw Error('金鑰不屬於 smartdent-7a0c9。')
 const from=need('SD_MAIL_USER'),pass=need('SD_MAIL_PASS')
 const mailer=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:from,pass}})
 await mailer.verify()
 const app=initializeApp({credential:cert(key),projectId:key.project_id})
 const db=getFirestore(app)
 try{
  const r=await runAuto({db,auth:getAuth(app),
   send:to=>mailer.sendMail({from:`SmartDent <${from}>`,to,replyTo:from,subject:mailText.subject,text:mailText.text})})
  console.log(`完成：刪除 ${r.closed} 筆，跳過 ${r.skipped} 筆，失敗 ${r.failed} 筆，通知信失敗 ${r.mailFailed} 筆`)
  // 有失敗或超過上限時讓這次執行顯示紅色，GitHub 會寄信提醒倉庫擁有者。
  if(r.failed||r.mailFailed||r.overLimit)process.exitCode=1
 }finally{await db.terminate();mailer.close()}
}
if(import.meta.url===`file://${process.argv[1]}`||process.argv[1]?.endsWith('auto-close.mjs'))await main()
