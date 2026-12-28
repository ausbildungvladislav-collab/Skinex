const jwt=require('jsonwebtoken');
function attachSocketHandlers(io,db,secret){
 io.on('connection',socket=>{
  let userRoom=null,expiryTimer=null;
  socket.on('market:subscribe',ticker=>{if(typeof ticker==='string'&&/^[A-Z0-9]{2,8}$/i.test(ticker))socket.join('asset:'+ticker.toUpperCase())});
  socket.on('user:unsubscribe',()=>{if(userRoom)socket.leave(userRoom);socket.leave('admin');userRoom=null;if(expiryTimer)clearTimeout(expiryTimer)});
  socket.on('user:subscribe',(raw,ack)=>{
   if(userRoom)socket.leave(userRoom);socket.leave('admin');userRoom=null;if(expiryTimer)clearTimeout(expiryTimer);
   try{
    const payload=jwt.verify(raw,secret),account=db.prepare('SELECT id,role FROM users WHERE id=? AND blocked=0').get(payload.id);
    if(!account){ack?.({ok:false});return}
    userRoom='user:'+account.id;socket.join(userRoom);if(account.role==='admin')socket.join('admin');db.prepare('UPDATE users SET last_seen_at=CURRENT_TIMESTAMP WHERE id=?').run(account.id);db.prepare('INSERT INTO user_activity(user_id,ts) VALUES(?,?)').run(account.id,Date.now());ack?.({ok:true});
    expiryTimer=setTimeout(()=>{if(userRoom)socket.leave(userRoom);socket.leave('admin');userRoom=null},Math.max(0,payload.exp*1000-Date.now()));expiryTimer.unref?.();
   }catch{ack?.({ok:false});socket.emit('auth:expired')}
  });
  socket.on('disconnect',()=>{if(expiryTimer)clearTimeout(expiryTimer)});
 });
}
module.exports={attachSocketHandlers};
