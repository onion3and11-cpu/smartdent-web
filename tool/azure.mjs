// 用 Azure 語音錄製銀髮（曉臻）與一般（雲哲）台詞。金鑰只從環境變數讀取，不寫入檔案、不顯示。
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
const key=process.env.SD_AZURE_KEY?.trim(),region=process.env.SD_AZURE_REGION?.trim().toLowerCase().replace(/\s/g,'')
if(!key||!region){console.error('缺少 SD_AZURE_KEY 或 SD_AZURE_REGION。');process.exit(2)}
if(!/^[a-z0-9]+$/.test(region)){console.error('SD_AZURE_REGION 請填區域代號，例如 eastasia。');process.exit(2)}
// 口氣：銀髮慢一點；一般用原速。
const cast={hsiaochen:{name:'zh-TW-HsiaoChenNeural',rate:'-12%'},yunjhe:{name:'zh-TW-YunJheNeural',rate:'-3%'}}
const lines=JSON.parse(readFileSync(new URL('lines.json',import.meta.url),'utf8')),limit=Number(process.env.SD_LIMIT)||Infinity
const xml=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
let chars=0
for(const [id,{name,rate}] of Object.entries(cast)){
 mkdirSync('raw/'+id,{recursive:true})
 for(const [n,line] of lines[id].slice(0,limit).entries()){
  const file='raw/'+id+'/'+line.id+'.wav'
  if(existsSync(file)||existsSync('out/voice/'+id+'/'+line.id+'.mp3'))continue
  const body=`<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh-TW"><voice name="${name}"><prosody rate="${rate}">${xml(line.say)}</prosody></voice></speak>`
  for(let turn=1;;turn++){
   const r=await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,{method:'POST',headers:{'Ocp-Apim-Subscription-Key':key,'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'riff-48khz-16bit-mono-pcm','User-Agent':'SmartDent-voice'},body}).catch(e=>({ok:false,status:0,text:async()=>e.message}))
   if(r.ok){writeFileSync(file,Buffer.from(await r.arrayBuffer()));chars+=line.text.length;break}
   if([401,403].includes(r.status)){console.error('Azure 拒絕連線（'+r.status+'）：請檢查金鑰和區域是否同一個資源。');process.exit(3)}
   if(turn>=8){console.error('失敗',id,line.text,r.status);process.exit(4)}
   await pause(r.status===429?15000:2000*turn)
  }
  if(n%50===0)console.log(id,n+1,'/',lines[id].length)
  // 免費層每分鐘 20 次。
  await pause(Number(process.env.SD_GAP)||3050)
 }
}
console.log('完成，共',chars,'字')
