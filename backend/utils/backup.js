const Database=require('better-sqlite3');
const fs=require('node:fs');
const path=require('node:path');
require('dotenv').config({path:path.join(__dirname,'../../.env')});

async function createBackup(directory=path.resolve('backups')){
 fs.mkdirSync(directory,{recursive:true});
 const stamp=new Date().toISOString().replace(/[:.]/g,'-'),file=path.join(directory,'skinex-'+stamp+'.sqlite');
 const dbPath=process.env.DATABASE_PATH||path.join(__dirname,'../data/skinex.sqlite'),db=new Database(dbPath,{readonly:true,fileMustExist:true});
 try{await db.backup(file);return file}finally{db.close()}
}
async function main(){
 const file=await createBackup(path.resolve(process.argv[2]||'backups'));
 console.log('Consistent SQLite backup written: '+file);
 if(process.env.TELEGRAM_BOT_TOKEN&&process.env.TELEGRAM_CHAT_ID){const result=await require('../services/telegramBackup').sendFile(file);console.log('Backup delivered to Telegram channel: '+result.fileName)}
}
if(require.main===module)main().catch(error=>{console.error('Backup failed:',String(error.message||error).slice(0,400));process.exitCode=1});
module.exports={createBackup};
