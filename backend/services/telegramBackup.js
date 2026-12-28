const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const db=require('../database/db');

const configured=()=>Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()&&process.env.TELEGRAM_CHAT_ID?.trim());

async function sendFile(file){
 const token=process.env.TELEGRAM_BOT_TOKEN?.trim(),chatId=process.env.TELEGRAM_CHAT_ID?.trim();
 if(!token||!chatId)throw Error('Telegram backup requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID');
 const stat=await fs.stat(file);if(stat.size>50*1024*1024)throw Error('Backup exceeds Telegram Bot API 50 MB document limit');
 const form=new FormData();form.append('chat_id',chatId);form.append('caption','SKINEX SQLite backup · '+new Date().toISOString());form.append('document',new Blob([await fs.readFile(file)],{type:'application/vnd.sqlite3'}),path.basename(file));
 let response;try{response=await fetch('https://api.telegram.org/bot'+token+'/sendDocument',{method:'POST',body:form,signal:AbortSignal.timeout(60000)})}catch{throw Error('Could not connect to Telegram Bot API')}
 let payload;try{payload=await response.json()}catch{throw Error('Telegram Bot API returned an invalid response')}
 if(!response.ok||!payload.ok)throw Error('Telegram rejected backup: '+String(payload.description||response.statusText||response.status).slice(0,200));
 return{messageId:payload.result?.message_id,fileName:path.basename(file),size:stat.size};
}

async function runTelegramBackup(){
 if(!configured())throw Error('Telegram backup is not configured');
 const file=path.join(os.tmpdir(),'skinex-'+Date.now()+'-'+Math.random().toString(36).slice(2)+'.sqlite');
 try{await db.backup(file);return await sendFile(file)}finally{await fs.rm(file,{force:true}).catch(()=>{})}
}

function scheduleTelegramBackups(){
 if(!configured()){console.info('Telegram backups disabled: missing server environment variables');return{stop(){}}}
 const hours=Math.min(168,Math.max(1,Number(process.env.BACKUP_INTERVAL_HOURS)||24));let running=false;
 const run=async()=>{if(running)return;running=true;try{const result=await runTelegramBackup();console.info('Telegram backup sent: '+result.fileName+' ('+result.size+' bytes)');db.prepare("INSERT INTO logs(level,message) VALUES('info',?)").run('Telegram backup sent: '+result.fileName+' ('+result.size+' bytes)')}catch(error){const message=String(error.message||'Backup failed').slice(0,400);console.error('Telegram backup failed: '+message);db.prepare("INSERT INTO logs(level,message) VALUES('error',?)").run('Telegram backup failed: '+message)}finally{running=false}};
 const initial=setTimeout(run,15000),interval=setInterval(run,hours*3600000);initial.unref?.();interval.unref?.();console.info('Telegram backups scheduled every '+hours+' hour(s)');return{stop(){clearTimeout(initial);clearInterval(interval)}};
}

module.exports={configured,sendFile,runTelegramBackup,scheduleTelegramBackups};
