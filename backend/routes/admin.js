const express=require('express');
const fs=require('node:fs');
const path=require('node:path');
const db=require('../database/db');
const {auth,admin}=require('../middleware/auth');
const socketHub=require('../sockets/io');
const {saveMarketSnapshot}=require('../services/marketSnapshot');const {configured:telegramBackupConfigured,runTelegramBackup}=require('../services/telegramBackup');
const router=express.Router();
router.use(auth,admin);

const audit=(adminId,action,targetType,targetId,details='')=>db.prepare('INSERT INTO admin_audit(admin_id,action,target_type,target_id,details) VALUES(?,?,?,?,?)').run(adminId,action,targetType,String(targetId??''),details);
const adminUpdate=(type)=>socketHub.io?.to('admin').emit('admin:update',{type});
const int=(value,fallback,min,max)=>{const n=Number(value);return Number.isSafeInteger(n)?Math.min(max,Math.max(min,n)):fallback};
const cleanLike=value=>String(value||'').trim().slice(0,100);
const validId=value=>/^\d+$/.test(String(value))?Number(value):0;
const timestamp=value=>{if(typeof value==='number')return value;const s=String(value||'');if(!s)return 0;const n=Date.parse(s.includes('T')?s:s.replace(' ','T')+'Z');return Number.isFinite(n)?n:0};

function dashboard(period){
 const allowed=['24H','7D','30D','ALL'];if(!allowed.includes(period))period='24H';
 const now=Date.now(),width=period==='24H'?3600000:period==='ALL'?2592000000:86400000,count=period==='24H'?24:period==='7D'?7:period==='30D'?30:12,start=Math.floor(now/width)*width-(count-1)*width;
 const buckets=Array.from({length:count},(_,i)=>({ts:start+i*width,value:0}));
 const add=(rows,key,mode)=>{for(const row of rows){const t=timestamp(row[key]);if(!t||t<start)continue;const ix=Math.floor((t-start)/width);if(ix>=0&&ix<count){if(mode==='last')buckets[ix].value=Number(row.market_cap||0);else if(mode==='volume')buckets[ix].value+=Number(row.price||0)*Number(row.quantity||0);else buckets[ix].value+=1}}return buckets.map(b=>({time:b.ts,label:period==='24H'?new Date(b.ts).toISOString().slice(11,16):period==='ALL'?new Date(b.ts).toISOString().slice(0,7):new Date(b.ts).toISOString().slice(0,10),value:b.value}))};
 const minDate=new Date(start).toISOString().slice(0,19).replace('T',' ');
 const registrations=db.prepare('SELECT created_at FROM users WHERE created_at>=?').all(minDate);
 const trades=db.prepare('SELECT created_at,price,quantity FROM trades WHERE created_at>=?').all(minDate);
 const activity=db.prepare('SELECT ua.ts FROM user_activity ua JOIN users u ON u.id=ua.user_id WHERE ua.ts>=? AND u.blocked=0').all(start);
 const previousCap=db.prepare('SELECT market_cap FROM market_snapshots WHERE ts<? ORDER BY ts DESC LIMIT 1').get(start)?.market_cap||0;
 const caps=db.prepare('SELECT ts,market_cap FROM market_snapshots WHERE ts>=? ORDER BY ts').all(start);
 const registrationSeries=add(registrations,'created_at','count');
 const volumeSeries=add(trades,'created_at','volume');
 const activitySeries=add(activity,'ts','count');
 let lastCap=Number(previousCap),capIndex=0;const capitalizationSeries=buckets.map(bucket=>{while(capIndex<caps.length&&caps[capIndex].ts<bucket.ts+width){lastCap=Number(caps[capIndex].market_cap);capIndex++}return{time:bucket.ts,label:period==='24H'?new Date(bucket.ts).toISOString().slice(11,16):period==='ALL'?new Date(bucket.ts).toISOString().slice(0,7):new Date(bucket.ts).toISOString().slice(0,10),value:lastCap}});
 const stats={totalUsers:db.prepare('SELECT COUNT(*) n FROM users').get().n,activeUsers:db.prepare("SELECT COUNT(*) n FROM users WHERE blocked=0 AND last_seen_at>=datetime('now','-24 hours')").get().n,totalTokens:db.prepare('SELECT COUNT(*) n FROM assets').get().n,listedTokens:db.prepare('SELECT COUNT(*) n FROM assets WHERE hidden=0').get().n,totalTrades:db.prepare('SELECT COUNT(*) n FROM trades').get().n,tradingVolume:db.prepare('SELECT COALESCE(SUM(price*quantity),0) n FROM trades').get().n,marketCap:db.prepare('SELECT COALESCE(SUM(current_price*supply),0) n FROM assets WHERE hidden=0').get().n,newUsersToday:db.prepare("SELECT COUNT(*) n FROM users WHERE created_at>=date('now')").get().n,suspendedUsers:db.prepare('SELECT COUNT(*) n FROM users WHERE blocked=1').get().n};
 const latestTrades=db.prepare('SELECT t.id,t.price,t.quantity,t.fee,t.created_at,a.ticker,a.name,b.username buyer,s.username seller FROM trades t JOIN assets a ON a.id=t.asset_id JOIN users b ON b.id=t.buyer_id JOIN users s ON s.id=t.seller_id ORDER BY t.id DESC LIMIT 10').all();
 const latestUsers=db.prepare('SELECT id,username,email,created_at,blocked FROM users ORDER BY id DESC LIMIT 10').all();
 const popularTokens=db.prepare("SELECT a.id,a.name,a.ticker,a.image,a.current_price,a.supply,COALESCE((SELECT SUM(t.price*t.quantity) FROM trades t WHERE t.asset_id=a.id AND t.created_at>=datetime('now','-7 days')),0) volume,(SELECT COUNT(*) FROM holdings h WHERE h.asset_id=a.id AND h.quantity>0) holders FROM assets a WHERE a.hidden=0 ORDER BY volume DESC,a.id DESC LIMIT 8").all();
 return{period,stats,charts:{registrations:registrationSeries,tradingVolume:volumeSeries,activity:activitySeries,marketCap:capitalizationSeries},latestTrades,latestUsers,popularTokens};
}

router.get('/dashboard',(req,res)=>res.json(dashboard(String(req.query.period||'24H').toUpperCase())));
router.get('/stats',(req,res)=>res.json(dashboard('24H').stats));

router.get('/users',(req,res)=>{
 const search=cleanLike(req.query.search),status=['active','blocked'].includes(req.query.status)?req.query.status:'';
 const limit=int(req.query.limit,50,1,200),offset=int(req.query.offset,0,0,10000000),where=[],args=[];
 if(search){where.push("(username LIKE ? ESCAPE '\\' COLLATE NOCASE OR email LIKE ? ESCAPE '\\' COLLATE NOCASE)");args.push('%'+search+'%','%'+search+'%')}
 if(status)where.push(status==='blocked'?'blocked=1':'blocked=0');
 const clause=where.length?' WHERE '+where.join(' AND '):'';
 const rows=db.prepare(`SELECT u.id,u.username,u.email,u.role,u.blocked,u.credits,u.reserved_credits,u.created_at,u.last_seen_at,COALESCE((SELECT SUM(h.quantity*a.current_price) FROM holdings h JOIN assets a ON a.id=h.asset_id WHERE h.user_id=u.id),0)+u.credits portfolio_value,(SELECT COUNT(*) FROM trades t WHERE t.buyer_id=u.id OR t.seller_id=u.id) trade_count FROM users u${clause} ORDER BY u.id DESC LIMIT ? OFFSET ?`).all(...args,limit,offset);
 const total=db.prepare('SELECT COUNT(*) n FROM users u'+clause).get(...args).n;res.json({rows,total,limit,offset});
});
router.get('/users/:id',(req,res)=>{
 const id=validId(req.params.id),user=db.prepare('SELECT id,username,email,avatar,role,blocked,credits,reserved_credits,created_at,last_seen_at FROM users WHERE id=?').get(id);if(!user)return res.status(404).json({error:'User not found'});
 const positions=db.prepare('SELECT a.name,a.ticker,a.current_price,h.quantity,h.reserved,h.avg_cost FROM holdings h JOIN assets a ON a.id=h.asset_id WHERE h.user_id=? AND h.quantity>0').all(id);
 const trades=db.prepare('SELECT t.*,a.ticker,a.name FROM trades t JOIN assets a ON a.id=t.asset_id WHERE t.buyer_id=? OR t.seller_id=? ORDER BY t.id DESC LIMIT 100').all(id,id);
 const transactions=db.prepare('SELECT t.*,a.ticker FROM transactions t LEFT JOIN assets a ON a.id=t.asset_id WHERE t.user_id=? ORDER BY t.id DESC LIMIT 100').all(id);
 res.json({user,positions,trades,transactions});
});
router.patch('/users/:id',(req,res)=>{
 const id=validId(req.params.id);if(!id)return res.status(400).json({error:'Invalid user id'});if(typeof req.body?.blocked!=='boolean')return res.status(400).json({error:'blocked must be true or false'});
 const target=db.prepare('SELECT id,role FROM users WHERE id=?').get(id);if(!target)return res.status(404).json({error:'User not found'});if(id===req.user.id&&req.body.blocked)return res.status(400).json({error:'You cannot suspend your own admin account'});if(target.role==='admin'&&req.body.blocked)return res.status(400).json({error:'Admin accounts cannot be suspended here'});
 db.transaction(()=>{if(req.body.blocked){const feeBps=Number(db.prepare("SELECT value FROM settings WHERE key='fee_bps'").get().value);for(const order of db.prepare("SELECT * FROM orders WHERE user_id=? AND status='open'").all(id)){if(order.side==='buy'){const reserve=order.price*order.remaining+Math.ceil(order.price*order.remaining*feeBps/10000);db.prepare('UPDATE users SET credits=credits+?,reserved_credits=reserved_credits-? WHERE id=?').run(reserve,reserve,id)}else db.prepare('UPDATE holdings SET reserved=reserved-? WHERE user_id=? AND asset_id=?').run(order.remaining,id,order.asset_id);db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(order.id);audit(req.user.id,'order.cancel_by_suspension','order',order.id,'Account suspended: '+id)}}db.prepare('UPDATE users SET blocked=? WHERE id=?').run(req.body.blocked?1:0,id);audit(req.user.id,req.body.blocked?'user.suspend':'user.restore','user',id,'');})();if(req.body.blocked)socketHub.io?.to('user:'+id).disconnectSockets(true);adminUpdate('user');res.json({ok:true});
});

const assetSelect=`SELECT a.*,u.username creator,(SELECT COUNT(*) FROM holdings h WHERE h.asset_id=a.id AND h.quantity>0) holders,COALESCE((SELECT SUM(t.price*t.quantity) FROM trades t WHERE t.asset_id=a.id),0) volume,(SELECT COUNT(*) FROM trades t WHERE t.asset_id=a.id) trade_count FROM assets a JOIN users u ON u.id=a.creator_id`;
function hideAsset(id,adminId){const asset=db.prepare('SELECT id,hidden FROM assets WHERE id=?').get(id);if(!asset)return false;db.transaction(()=>{if(!asset.hidden){const feeBps=Number(db.prepare("SELECT value FROM settings WHERE key='fee_bps'").get().value);for(const order of db.prepare("SELECT * FROM orders WHERE asset_id=? AND status='open'").all(id)){if(order.side==='buy'){const reserve=order.price*order.remaining+Math.ceil(order.price*order.remaining*feeBps/10000);db.prepare('UPDATE users SET credits=credits+?,reserved_credits=reserved_credits-? WHERE id=?').run(reserve,reserve,order.user_id)}else db.prepare('UPDATE holdings SET reserved=reserved-? WHERE user_id=? AND asset_id=?').run(order.remaining,order.user_id,id);db.prepare("UPDATE orders SET status='cancelled' WHERE id=?").run(order.id);audit(adminId,'order.cancel_by_moderation','order',order.id,'Token hidden: '+id)}db.prepare('UPDATE assets SET hidden=1 WHERE id=?').run(id);audit(adminId,'asset.hide','asset',id,'Open orders cancelled and reserves returned')}})();return true}
router.get('/assets',(req,res)=>{
 const search=cleanLike(req.query.search),status=['visible','hidden'].includes(req.query.status)?req.query.status:'',where=[],args=[];
 if(search){where.push('(a.name LIKE ? ESCAPE \'\\\' COLLATE NOCASE OR a.ticker LIKE ? ESCAPE \'\\\' COLLATE NOCASE OR u.username LIKE ? ESCAPE \'\\\' COLLATE NOCASE)');args.push('%'+search+'%','%'+search+'%','%'+search+'%')}
 if(status)where.push(status==='hidden'?'a.hidden=1':'a.hidden=0');const clause=where.length?' WHERE '+where.join(' AND '):'';
 const rows=db.prepare(assetSelect+clause+' ORDER BY a.id DESC LIMIT ? OFFSET ?').all(...args,int(req.query.limit,100,1,200),int(req.query.offset,0,0,10000000));const total=db.prepare('SELECT COUNT(*) n FROM assets a JOIN users u ON u.id=a.creator_id'+clause).get(...args).n;res.json({rows,total});
});
router.get('/assets/:id',(req,res)=>{const id=validId(req.params.id),asset=db.prepare(assetSelect+' WHERE a.id=?').get(id);if(!asset)return res.status(404).json({error:'Token not found'});const trades=db.prepare('SELECT t.*,b.username buyer,s.username seller FROM trades t JOIN users b ON b.id=t.buyer_id JOIN users s ON s.id=t.seller_id WHERE t.asset_id=? ORDER BY t.id DESC LIMIT 100').all(id);res.json({asset,trades})});
router.patch('/assets/:id',(req,res)=>{
 const id=validId(req.params.id),asset=db.prepare('SELECT id,image,hidden,description FROM assets WHERE id=?').get(id);if(!asset)return res.status(404).json({error:'Token not found'});
 const body=req.body||{};if(body.hidden!==undefined&&typeof body.hidden!=='boolean')return res.status(400).json({error:'hidden must be true or false'});if(body.description!==undefined&&(typeof body.description!=='string'||body.description.length>1000))return res.status(400).json({error:'Invalid description'});if(body.clearImage!==undefined&&typeof body.clearImage!=='boolean')return res.status(400).json({error:'clearImage must be true or false'});
 const updates=[],values=[],actions=[];let didHide=false;if(body.hidden===true){didHide=hideAsset(id,req.user.id);if(!didHide)return res.status(404).json({error:'Token not found'})}else if(body.hidden===false){updates.push('hidden=0');actions.push('asset.restore')}if(body.description!==undefined){updates.push('description=?');values.push(body.description);actions.push(body.description?'asset.description.update':'asset.description.clear')}if(body.clearImage){updates.push('image=NULL');actions.push('asset.image.clear')}
 if(!updates.length&&!didHide)return res.status(400).json({error:'No moderation action provided'});if(updates.length){values.push(id);db.transaction(()=>{db.prepare('UPDATE assets SET '+updates.join(',')+' WHERE id=?').run(...values);for(const action of actions)audit(req.user.id,action,'asset',id,'')})()}
 if(body.clearImage&&asset.image?.startsWith('/uploads/')){const dir=path.resolve(process.env.UPLOADS_DIR||path.join(__dirname,'../uploads')),file=path.resolve(dir,path.basename(asset.image));if(file.startsWith(dir+path.sep)&&fs.existsSync(file))fs.unlinkSync(file)}
 saveMarketSnapshot();adminUpdate('asset');const result=db.prepare(assetSelect+' WHERE a.id=?').get(id);res.json(result);
});
router.delete('/assets/:id',(req,res)=>{const id=validId(req.params.id);if(!hideAsset(id,req.user.id))return res.status(404).json({error:'Token not found'});saveMarketSnapshot();adminUpdate('asset');res.json({ok:true})});

router.get('/orders',(req,res)=>{
 const where=[],args=[],search=cleanLike(req.query.search);
 if(search){where.push('(a.ticker LIKE ? COLLATE NOCASE OR u.username LIKE ? COLLATE NOCASE)');args.push('%'+search+'%','%'+search+'%')}
 if(req.query.ticker){where.push('a.ticker=? COLLATE NOCASE');args.push(String(req.query.ticker).slice(0,8))}
 if(req.query.user){where.push('u.username=? COLLATE NOCASE');args.push(String(req.query.user).slice(0,24))}
 if(['open','filled','cancelled'].includes(req.query.status)){where.push('o.status=?');args.push(req.query.status)}
 if(['buy','sell'].includes(req.query.side)){where.push('o.side=?');args.push(req.query.side)}
 if(['limit','market'].includes(req.query.type)){where.push('o.type=?');args.push(req.query.type)}
 if(req.query.from){where.push('o.created_at>=?');args.push(String(req.query.from).slice(0,30))}
 if(req.query.to){where.push('o.created_at<=?');args.push(String(req.query.to).slice(0,30))}
 const clause=where.length?' WHERE '+where.join(' AND '):'',limit=int(req.query.limit,100,1,500),offset=int(req.query.offset,0,0,10000000);
 const sql=`SELECT o.*,a.ticker,a.name,u.username FROM orders o JOIN assets a ON a.id=o.asset_id JOIN users u ON u.id=o.user_id${clause} ORDER BY o.id DESC LIMIT ? OFFSET ?`;
 const rows=db.prepare(sql).all(...args,limit,offset),total=db.prepare(`SELECT COUNT(*) n FROM orders o JOIN assets a ON a.id=o.asset_id JOIN users u ON u.id=o.user_id${clause}`).get(...args).n;res.json({rows,total,limit,offset});
});router.get('/trades',(req,res)=>{const search=cleanLike(req.query.search),where=[],args=[];if(search){where.push('(a.ticker LIKE ? ESCAPE \'\\\' COLLATE NOCASE OR b.username LIKE ? ESCAPE \'\\\' COLLATE NOCASE OR s.username LIKE ? ESCAPE \'\\\' COLLATE NOCASE)');args.push('%'+search+'%','%'+search+'%','%'+search+'%')}if(req.query.ticker){where.push('a.ticker=? COLLATE NOCASE');args.push(String(req.query.ticker).slice(0,8))}if(req.query.user){where.push('(b.username=? COLLATE NOCASE OR s.username=? COLLATE NOCASE)');args.push(String(req.query.user).slice(0,24),String(req.query.user).slice(0,24))}if(req.query.from){where.push('t.created_at>=?');args.push(String(req.query.from).slice(0,30))}if(req.query.to){where.push('t.created_at<=?');args.push(String(req.query.to).slice(0,30))}const clause=where.length?' WHERE '+where.join(' AND '):'',limit=int(req.query.limit,100,1,500),offset=int(req.query.offset,0,0,10000000);const rows=db.prepare(`SELECT t.*,a.ticker,a.name,b.username buyer,s.username seller FROM trades t JOIN assets a ON a.id=t.asset_id JOIN users b ON b.id=t.buyer_id JOIN users s ON s.id=t.seller_id${clause} ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...args,limit,offset);const total=db.prepare(`SELECT COUNT(*) n FROM trades t JOIN assets a ON a.id=t.asset_id JOIN users b ON b.id=t.buyer_id JOIN users s ON s.id=t.seller_id${clause}`).get(...args).n;res.json({rows,total,limit,offset})});
router.get('/audit',(req,res)=>{const limit=int(req.query.limit,200,1,500);const rows=db.prepare('SELECT aa.id,aa.action,aa.target_type,aa.target_id,aa.details,aa.created_at,u.username admin FROM admin_audit aa JOIN users u ON u.id=aa.admin_id ORDER BY aa.id DESC LIMIT ?').all(limit);const logs=db.prepare('SELECT id,level,message,created_at FROM logs ORDER BY id DESC LIMIT 100').all();res.json({actions:rows,errors:logs})});
router.get('/settings',(req,res)=>res.json({feeBps:Number(db.prepare("SELECT value FROM settings WHERE key='fee_bps'").get().value),registrationOpen:db.prepare("SELECT value FROM settings WHERE key='registration_open'").get().value==='true',telegramBackupConfigured:telegramBackupConfigured()}));
router.post('/backup',async(req,res)=>{try{const result=await runTelegramBackup();audit(req.user.id,'backup.telegram.send','backup',result.fileName,result.size+' bytes');adminUpdate('backup');res.json({ok:true,fileName:result.fileName,size:result.size,messageId:result.messageId})}catch(error){res.status(telegramBackupConfigured()?502:503).json({error:String(error.message||'Backup failed').slice(0,200)})}});
router.patch('/settings',(req,res)=>{const b=req.body||{};if(b.feeBps!==undefined&&(!Number.isInteger(Number(b.feeBps))||Number(b.feeBps)<0||Number(b.feeBps)>1000))return res.status(400).json({error:'Fee must be 0-1000 bps'});if(b.registrationOpen!==undefined&&typeof b.registrationOpen!=='boolean')return res.status(400).json({error:'registrationOpen must be true or false'});db.transaction(()=>{if(b.feeBps!==undefined)db.prepare("UPDATE settings SET value=? WHERE key='fee_bps'").run(String(Number(b.feeBps)));if(b.registrationOpen!==undefined)db.prepare("UPDATE settings SET value=? WHERE key='registration_open'").run(b.registrationOpen?'true':'false');audit(req.user.id,'settings.update','settings','exchange',JSON.stringify(b))})();adminUpdate('settings');res.json({ok:true})});

module.exports=router;
